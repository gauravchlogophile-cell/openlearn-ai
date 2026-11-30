/** Security events: what is recorded, what is never recorded, and how a flood is kept from
 *  becoming a write flood.
 *
 *  The privacy rule, which the tests hold to: a security event never contains a network address,
 *  a cookie, a token, a User-Agent string, a request body, or a query string. It holds a keyed
 *  one-way hash of the address (so repeat behaviour can be seen without knowing who), the route,
 *  the method, the country (which Cloudflare already supplies), the rule that fired, and a
 *  short redacted detail. Events are deleted after EVENT_RETENTION_DAYS.
 */
import { EVENT_COALESCE_S, EVENT_BUDGET_PER_MINUTE } from './policy.js';

/** A stable, non-reversible handle for one client for one day. The salt is a Worker secret
 *  (SECURITY_SALT); without it the hash could be reversed by trying every IPv4 address, which
 *  /api/health reports as "salt: default". The day rotates it, so a handle cannot follow a
 *  person from one day to the next.
 *  @param {string|undefined|null} address @param {string} salt @param {Date} [now] */
export async function clientKey(address, salt, now = new Date()) {
  if (!address) return 'unknown';
  const day = now.toISOString().slice(0, 10);
  const bytes = new TextEncoder().encode(`${salt}|${day}|${address}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].slice(0, 10).map((b) => b.toString(16).padStart(2, '0')).join('');
}

const SECRETISH = /(bearer\s+[\w.~+/=-]{8,}|eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{5,}|sk-[\w-]{12,}|[\w.+-]+@[\w-]+\.[\w.]+|\b\d{1,3}(?:\.\d{1,3}){3}\b|\b[0-9a-f:]{15,}\b)/gi;

/** Remove anything that looks like a secret, an email or an address from a string before it is stored. */
export function redact(s, max = 120) {
  return String(s ?? '').replace(SECRETISH, '[redacted]').replace(/[\r\n\t]+/g, ' ').slice(0, max);
}

/** Only these keys ever leave this module in an event. Anything else is dropped, so a future
 *  change cannot leak a field by adding it to the object. */
const ALLOWED = ['class', 'severity', 'route', 'method', 'client', 'country', 'rule', 'detail', 'count'];

/** @param {Record<string,any>} e */
export function shapeEvent(e) {
  const out = {};
  for (const k of ALLOWED) if (e[k] !== undefined) out[k] = e[k];
  out.class = String(out.class ?? 'unknown').slice(0, 24);
  out.severity = ['info', 'low', 'medium', 'high', 'critical'].includes(out.severity) ? out.severity : 'low';
  out.route = redact(String(out.route ?? '').split('?')[0], 80);
  out.method = String(out.method ?? '').toUpperCase().slice(0, 8);
  out.client = String(out.client ?? 'unknown').slice(0, 24);
  out.country = String(out.country ?? '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 2);
  out.rule = redact(out.rule ?? '', 40);
  out.detail = typeof out.detail === 'object' && out.detail ? Object.fromEntries(Object.entries(out.detail).slice(0, 6).map(([k, v]) => [String(k).slice(0, 24), redact(v, 60)])) : {};
  out.count = Math.max(1, Math.min(100000, Number(out.count) || 1));
  return out;
}

/** Coalesces repeated events from one client into rows with a count, and caps the total written
 *  per minute. The first event of a kind goes out at once (a Worker instance can be recycled at any
 *  moment, so waiting would lose it); repeats inside the next EVENT_COALESCE_S seconds are counted
 *  and sent together. A flood of ten thousand identical probes becomes a handful of rows that say
 *  "ten thousand". */
export function createBuffer() {
  const seen = new Map();            // `class|client|rule|route` -> { sentAt, extra, event }
  let ready = [];
  let minuteStart = 0, written = 0, dropped = 0;
  const MAX = 2000;
  return {
    add(ev, now = Date.now()) {
      const e = shapeEvent(ev);
      const k = `${e.class}|${e.client}|${e.rule}|${e.route}`;
      const cur = seen.get(k);
      if (!cur || now - cur.sentAt >= EVENT_COALESCE_S * 1000) {
        if (cur && cur.extra > 0) ready.push({ ...cur.event, count: cur.extra });
        seen.set(k, { sentAt: now, extra: 0, event: e });
        ready.push(e);
        if (seen.size > MAX) { for (const key of seen.keys()) { seen.delete(key); if (seen.size <= MAX * 0.8) break; } }
      } else cur.extra += e.count;
    },
    /** Events to write now, and removal from the buffer. */
    drain(now = Date.now()) {
      for (const cur of seen.values()) {
        if (cur.extra > 0 && now - cur.sentAt >= EVENT_COALESCE_S * 1000) { ready.push({ ...cur.event, count: cur.extra }); cur.extra = 0; cur.sentAt = now; }
      }
      if (now - minuteStart > 60000) { minuteStart = now; written = 0; }
      const out = [];
      for (const e of ready) {
        if (written >= EVENT_BUDGET_PER_MINUTE) { dropped += e.count; continue; }
        written += 1; out.push(e);
      }
      ready = [];
      return out;
    },
    stats: () => ({ tracked: seen.size, dropped, written }),
  };
}
