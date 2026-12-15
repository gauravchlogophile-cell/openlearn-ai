import { defineMiddleware } from 'astro:middleware';
import { inspect } from './lib/security/guard.js';
import { checkRate, isBanned, addStrike } from './lib/security/limiter.js';
import { clientKey, createBuffer } from './lib/security/events.js';
import { policyNameFor, canonicalPath, LOCKDOWN_ALLOWS, RATE_POLICIES, BODY_LIMITS } from './lib/security/policy.js';
import { bodyExceeds } from './lib/security/body.js';
import { currentMode, flush } from './lib/security/runtime';
import { workerEnv } from './lib/worker-env';

/** The front door for everything that is not a static file.
 *
 *  Order, cheapest and most decisive first:
 *    1. a banned client is turned away before anything else is read
 *    2. lockdown refuses the API (except health and admin) for everyone
 *    3. the request's shape is inspected (guard.js): probes, injection, attack tools, oversize, cross-origin
 *    4. the rate limiter (limiter.js): per client, per route, halved in elevated mode
 *    5. only then does the route run
 *  Every refusal is counted as a strike toward an automatic ban, recorded as an event with no address in it,
 *  and may open an incident. Everything after the decision happens in ctx.waitUntil.
 *
 *  Static pages never come through here (Cloudflare serves them directly), so they are protected at the edge:
 *  docs/security/owner-checklist.md lists the rules to switch on there.
 *
 *  Failure policy: if this layer itself breaks, ordinary routes still work (a learning site should not go down
 *  because its guard did), but the admin and verification routes refuse. See policy.js.
 */
const buffer = createBuffer();

const refuse = (status: number, body: string, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify({ error: body }), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...extra } });

function harden(res: Response, isApi: boolean): Response {
  try {
    const h = new Headers(res.headers);
    h.set('x-content-type-options', 'nosniff');
    h.set('cross-origin-resource-policy', 'same-origin');
    if (isApi) h.set('cache-control', 'no-store');
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
  } catch { return res; }
}

export const onRequest = defineMiddleware(async (context, next) => {
  if (context.isPrerendered) return next();
  const { request, locals } = context;
  const env = await workerEnv();
  const ctx = (locals as any)?.cfContext;
  const url = new URL(request.url);
  const pathname = url.pathname;
  /* Which route is this really? What the router matched is the truth; the canonical path covers anything
     it did not match. Reading the raw address alone let encoded and doubled-slash spellings slip past. */
  const matched = String((context as any).routePattern ?? '');
  const route = matched.startsWith('/api/') ? matched.toLowerCase() : canonicalPath(pathname);
  const isApi = route.startsWith('/api/');
  const policy = policyNameFor(route);
  const failClosed = RATE_POLICIES[policy as keyof typeof RATE_POLICIES]?.closed === true;

  let client = 'unknown';
  let mode = 'normal' as 'normal' | 'elevated' | 'lockdown';
  const country = request.headers.get('cf-ipcountry') ?? '';
  const note = (e: Record<string, unknown>) => buffer.add({ route: pathname, method: request.method, client, country, ...e });
  const settle = () => { if (env) { const out = buffer.drain(); if (out.length) { const p = flush(env, out); ctx?.waitUntil ? ctx.waitUntil(p) : void p; } } };

  try {
    const salt = env?.SECURITY_SALT ?? env?.VERIFY_IP_SALT ?? 'lrnon-default-salt';
    client = await clientKey(request.headers.get('cf-connecting-ip') ?? context.clientAddress, salt);
    (locals as any).security = { client, country, record: note };

    const ban = await isBanned(client, env);
    if (ban.banned) return refuse(429, 'slow_down', { 'retry-after': String(Math.max(1, Math.ceil((ban.until - Date.now()) / 1000))) });

    mode = (env ? await currentMode(env) : 'normal') as typeof mode;
    if (isApi && mode === 'lockdown' && !LOCKDOWN_ALLOWS.includes(policy)) return refuse(503, 'paused');

    const verdict = inspect({ method: request.method, pathname, search: url.search, route, headers: request.headers });
    if (verdict.action === 'block') {
      note({ class: verdict.class, severity: verdict.severity, rule: verdict.rule, ...(verdict.detail ? { detail: verdict.detail } : {}) });
      if (verdict.strike) {
        const s = await addStrike(client, env, Date.now(), mode);
        if (s.banned) note({ class: 'ban', severity: 'medium', rule: `ban_${s.seconds}s` });
      }
      settle();
      // A probe is told nothing: it gets the same plain 404 a missing page would.
      return verdict.status === 404 ? new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } }) : refuse(verdict.status ?? 400, 'blocked');
    }

    if (isApi) {
      const r = await checkRate(policy, client, mode, env);
      if (!r.ok) {
        note({ class: 'flood', severity: 'medium', rule: policy });
        const s = await addStrike(client, env, Date.now(), mode);
        if (s.banned) note({ class: 'ban', severity: 'medium', rule: `ban_${s.seconds}s` });
        settle();
        return refuse(429, 'rate_limited', { 'retry-after': String(Math.max(1, r.retryAfter || 30)) });
      }
      if (r.degraded && failClosed && r.layer === 'platform-error') return refuse(503, 'try_again');

      // The size limit, measured and not merely declared: a body sent in pieces declares nothing.
      if (request.method === 'POST' && await bodyExceeds(request, (BODY_LIMITS as Record<string, number>)[policy] ?? BODY_LIMITS.default)) {
        note({ class: 'oversize', severity: 'low', rule: 'body_size' });
        const s = await addStrike(client, env, Date.now(), mode);
        if (s.banned) note({ class: 'ban', severity: 'medium', rule: `ban_${s.seconds}s` });
        settle();
        return refuse(413, 'blocked');
      }
    }
  } catch (e) {
    console.error('[security] guard error', String((e as Error)?.message ?? e).slice(0, 120));
    try { note({ class: 'config', severity: 'medium', rule: 'guard_error' }); settle(); } catch { /* nothing more to do */ }
    if (failClosed) return refuse(503, 'try_again');
  }

  const res = await next();
  settle();
  return harden(res, isApi);
});
