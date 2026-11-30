/** The security policy, in one place.
 *
 *  Every number a control uses (how many requests a minute, how big a body, how long a ban)
 *  is here, so a reviewer can read the whole posture in one file and a test can hold it to
 *  what docs/security/ says. Plain JavaScript so the same code runs in the Worker and in
 *  scripts/test-security.mjs.
 *
 *  Design stance: fail OPEN for availability on controls that only shape traffic (a broken
 *  limiter should not take a free learning site down), and fail CLOSED on anything that
 *  guards money, identity or a child's data (the admin route, certificate reveal, Sky's
 *  spend). Each route below says which it is.
 */

/** Per-client request ceilings. `window` is seconds. `closed` means a limiter error refuses. */
export const RATE_POLICIES = Object.freeze({
  hit:     { limit: 90,  window: 60, bind: 'RL_GENERAL', closed: false, label: 'page counter' },
  health:  { limit: 20,  window: 60, bind: 'RL_GENERAL', closed: false, label: 'health check' },
  csp:     { limit: 20,  window: 60, bind: 'RL_GENERAL', closed: false, label: 'CSP reports' },
  sky:     { limit: 12,  window: 60, bind: 'RL_STRICT',  closed: true,  label: 'Sky questions' },
  verify:  { limit: 10,  window: 60, bind: 'RL_STRICT',  closed: true,  label: 'certificate checks' },
  admin:   { limit: 20,  window: 60, bind: 'RL_STRICT',  closed: true,  label: 'admin actions' },
  default: { limit: 40,  window: 60, bind: 'RL_GENERAL', closed: false, label: 'other API' },
});

/** The path as the router will understand it. The router decodes percent-encoding and ignores a doubled
 *  slash, so `//api/hit` and `/%61pi/hit` both reach the page counter. A guard that read the raw text did
 *  not recognise them as API calls and let them past the origin check and the rate limiter (found by the
 *  security test of 30 November 2026). Every decision about WHICH route this is goes through here. */
export function canonicalPath(pathname) {
  let p = String(pathname);
  for (let i = 0; i < 3; i++) {
    let next = p;
    try { next = decodeURIComponent(p); } catch { next = p.replace(/%([0-9a-f]{2})/gi, (_m, h) => String.fromCharCode(parseInt(h, 16))); }
    if (next === p) break;
    p = next;
  }
  p = p.replace(/\\/g, '/').replace(/\/{2,}/g, '/').replace(/\/\.(?=\/|$)/g, '');
  return p.toLowerCase() || '/';
}

/** Which policy a path falls under. */
export function policyNameFor(pathname) {
  const p = canonicalPath(pathname);
  if (p.startsWith('/api/hit')) return 'hit';
  if (p.startsWith('/api/health')) return 'health';
  if (p.startsWith('/api/csp-report')) return 'csp';
  if (p.startsWith('/api/sky')) return 'sky';
  if (p.startsWith('/api/verify')) return 'verify';
  if (p.startsWith('/api/admin')) return 'admin';
  return 'default';
}

/** Largest request body, in bytes, a route will read. Anything bigger is refused before it is parsed. */
export const BODY_LIMITS = Object.freeze({ hit: 1024, health: 0, csp: 16384, sky: 8192, verify: 1024, admin: 4096, default: 8192 });

/** Longest a request URL may be (path and query), in characters. */
export const MAX_URL_LENGTH = 2048;

/** Methods any route accepts. Everything else is a probe or a mistake. */
export const ALLOWED_METHODS = Object.freeze(['GET', 'HEAD', 'POST', 'OPTIONS']);

/** After this many violations inside STRIKE_WINDOW_S a client is banned, for a longer time each time. */
export const STRIKES_BEFORE_BAN = 3;
export const STRIKE_WINDOW_S = 600;
export const BAN_LADDER_S = Object.freeze([300, 3600, 86400]);       // 5 minutes, 1 hour, 24 hours
export const BAN_MEMORY_S = 86400;                                   // how long repeat offences are remembered

/** Security modes. `elevated` halves every limit and shortens strike windows; `lockdown` refuses
 *  all API traffic except the health check and the admin route (which still needs an admin token). */
export const MODES = Object.freeze(['normal', 'elevated', 'lockdown']);
export const MODE_FACTOR = Object.freeze({ normal: 1, elevated: 0.5, lockdown: 0 });
export const LOCKDOWN_ALLOWS = Object.freeze(['health', 'admin']);

/** Incident thresholds: this many events of a class inside WINDOW_S opens an incident. */
export const INCIDENT_WINDOW_S = 600;
export const INCIDENT_THRESHOLDS = Object.freeze({
  probe: 8, injection: 3, flood: 5, bad_origin: 10, oversize: 10, tool: 3, csp: 5, auth: 8, ban: 4, config: 1,
});

/** What the Worker sends to the database, at most, so a flood cannot become a write flood. */
export const EVENT_COALESCE_S = 10;
export const EVENT_BUDGET_PER_MINUTE = 60;

/** How long a security event is kept. Enforced by security_record() in the database. */
export const EVENT_RETENTION_DAYS = 30;
