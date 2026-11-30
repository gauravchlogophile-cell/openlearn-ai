/** Rate limiting and bans, with the honest limits of each layer stated.
 *
 *  Three layers, because no single one is both exact and global on this platform:
 *
 *   1. THE EDGE (Cloudflare rate-limiting rules, set in the dashboard: docs/security/owner-checklist.md).
 *      Sees every request, including static pages, before the Worker runs. The broad net.
 *   2. THE PLATFORM BINDING (env.RL_GENERAL / env.RL_STRICT, declared in wrangler.jsonc).
 *      Cloudflare's own counters, shared by every instance in a location. Approximate by design:
 *      "requests can exceed the limit while counts update in the background".
 *   3. THIS FILE'S MEMORY WINDOW. Exact for one Worker instance and free, but each instance
 *      has its own, so a client spread across instances gets more than the stated limit. It
 *      stops a single busy connection cold and costs nothing.
 *
 *  A request must pass every layer that is present. A missing binding is not an error: the
 *  layers that remain still run, and /api/health says which are active.
 *
 *  Memory is bounded. A flood of distinct keys must not become a memory problem, so the table
 *  is capped and the oldest entries are dropped first.
 */
import { RATE_POLICIES, MODE_FACTOR, BAN_LADDER_S, BAN_MEMORY_S, STRIKES_BEFORE_BAN, STRIKE_WINDOW_S } from './policy.js';

const MAX_KEYS = 5000;
const windows = new Map();           // key -> { count, resetAt }
const bans = new Map();              // key -> untilMs        (memory copy, KV is the shared one)
const strikes = new Map();           // key -> { n, resetAt }
const repeats = new Map();           // key -> { n, resetAt }  how many times banned lately

function evict(map) {
  if (map.size <= MAX_KEYS) return;
  const now = Date.now();
  for (const [k, v] of map) { const t = typeof v === 'number' ? v : v.resetAt; if (t < now) map.delete(k); if (map.size <= MAX_KEYS * 0.8) return; }
  for (const k of map.keys()) { map.delete(k); if (map.size <= MAX_KEYS * 0.8) break; }       // still full: drop oldest
}

/** The per-instance window. Returns true if the request may proceed. */
export function memoryAllow(key, limit, windowS, now = Date.now()) {
  const w = windows.get(key);
  if (!w || w.resetAt <= now) { windows.set(key, { count: 1, resetAt: now + windowS * 1000 }); evict(windows); return { ok: true, remaining: limit - 1, retryAfter: 0 }; }
  w.count += 1;
  const ok = w.count <= limit;
  return { ok, remaining: Math.max(0, limit - w.count), retryAfter: ok ? 0 : Math.ceil((w.resetAt - now) / 1000) };
}

/** Check one request against its policy, in every layer that exists.
 *  @param {string} policyName a key of RATE_POLICIES
 *  @param {string} client the hashed client key (never an address)
 *  @param {'normal'|'elevated'|'lockdown'} mode
 *  @param {any} env the Worker environment, for the platform binding
 *  @returns {Promise<{ok:boolean, retryAfter:number, layer:string, degraded:boolean}>} */
export async function checkRate(policyName, client, mode = 'normal', env = undefined, now = Date.now()) {
  const p = RATE_POLICIES[policyName] ?? RATE_POLICIES.default;
  const factor = MODE_FACTOR[mode] ?? 1;
  const limit = Math.max(1, Math.floor(p.limit * (factor || 1)));
  const key = `${policyName}:${client}`;

  const mem = memoryAllow(key, limit, p.window, now);
  if (!mem.ok) return { ok: false, retryAfter: mem.retryAfter, layer: 'instance', degraded: false };

  const binding = env?.[p.bind];
  if (binding && typeof binding.limit === 'function') {
    try {
      const { success } = await binding.limit({ key });
      if (!success) return { ok: false, retryAfter: p.window <= 10 ? p.window : 30, layer: 'platform', degraded: false };
    } catch {
      // The platform counter failed. For routes that guard money or identity, refuse; otherwise carry on.
      if (p.closed) return { ok: false, retryAfter: 5, layer: 'platform-error', degraded: true };
      return { ok: true, retryAfter: 0, layer: 'instance', degraded: true };
    }
  }
  return { ok: true, retryAfter: 0, layer: binding ? 'platform' : 'instance', degraded: !binding };
}

/* ------------------------------------------------------------------ bans */

/** Is this client banned right now? Memory first (free), then the shared store. */
export async function isBanned(client, env = undefined, now = Date.now()) {
  const m = bans.get(client);
  if (m && m > now) return { banned: true, until: m };
  if (m) bans.delete(client);
  const kv = env?.SESSION;
  if (kv?.get) {
    try {
      const v = await kv.get(`sec:ban:${client}`);
      if (v) { const until = Number(v); if (until > now) { bans.set(client, until); return { banned: true, until }; } }
    } catch { /* an unreadable store means "not banned": a ban list outage must not lock everyone out */ }
  }
  return { banned: false, until: 0 };
}

/** Record a violation. After STRIKES_BEFORE_BAN inside the window the client is banned, for longer each time.
 *  @returns {Promise<{banned:boolean, strikes:number, seconds:number}>} */
export async function addStrike(client, env = undefined, now = Date.now(), mode = 'normal') {
  const window = (mode === 'elevated' ? STRIKE_WINDOW_S * 2 : STRIKE_WINDOW_S) * 1000;
  const needed = mode === 'elevated' ? Math.max(2, STRIKES_BEFORE_BAN - 1) : STRIKES_BEFORE_BAN;
  const s = strikes.get(client);
  const cur = !s || s.resetAt <= now ? { n: 1, resetAt: now + window } : { n: s.n + 1, resetAt: s.resetAt };
  strikes.set(client, cur); evict(strikes);
  if (cur.n < needed) return { banned: false, strikes: cur.n, seconds: 0 };

  const r = repeats.get(client);
  const times = !r || r.resetAt <= now ? 0 : r.n;
  const seconds = BAN_LADDER_S[Math.min(times, BAN_LADDER_S.length - 1)];
  repeats.set(client, { n: times + 1, resetAt: now + BAN_MEMORY_S * 1000 }); evict(repeats);
  strikes.delete(client);
  const until = now + seconds * 1000;
  bans.set(client, until); evict(bans);
  const kv = env?.SESSION;
  if (kv?.put) { try { await kv.put(`sec:ban:${client}`, String(until), { expirationTtl: Math.max(60, seconds) }); } catch { /* the memory ban still holds on this instance */ } }
  return { banned: true, strikes: cur.n, seconds };
}

/** For tests: forget everything. */
export function _reset() { windows.clear(); bans.clear(); strikes.clear(); repeats.clear(); }
export const _sizes = () => ({ windows: windows.size, bans: bans.size, strikes: strikes.size });
