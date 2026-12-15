# Security architecture

Written 21 October 2026, after the owner asked for a security control architecture and rate limiters so that bots, hacking,
malware, cyber attacks and AI-generated actions are prevented, and so that debugging starts immediately and by itself.

The database checker's findings, and what was decided about each, are in [database-advisors.md](database-advisors.md).

## What can honestly be promised

Nothing can be promised to prevent every attack, all the time, from anywhere. What this architecture does is:

1. **Remove most of what there is to attack.** Lrnon holds no passwords, no cookies, no private messages and no stored addresses. Lessons are static files. There is no upload feature and no third-party script. An attack on something that is not there fails by construction.
2. **Refuse the common and the automated at the first door**, before any route runs, cheaply, and ban repeat offenders automatically.
3. **Make the dangerous routes (money, identity, children's data) fail closed**, so a fault in the guard denies service rather than granting access.
4. **Notice, diagnose and respond without waiting for a person**: events are recorded, incidents open themselves with a diagnosis, the guard raises itself for a limited time, and a webhook tells a human.
5. **Be honest about what it does not cover**: [owner-checklist.md](owner-checklist.md) lists the settings that only the account owner can change, and the [controls matrix](controls-matrix.md) shows each as *owner action* until confirmed.

## The layers

```
 visitor, bot, scanner or AI agent
            |
 [1] Cloudflare edge          DDoS absorption, WAF managed rules, edge rate limits, Bot Fight Mode,
            |                 TLS, HSTS.  Sees every request, static pages included.  (owner-checklist step 3)
            |
   static file?  ---- yes --->  served from the edge with strict security headers (CSP, HSTS, framing, sniffing)
            |
            no  (an /api route, or a path that is not a file)
            |
 [2] Worker middleware        src/middleware.ts   in this order:
            |                   a) banned client?        turned away (shared ban list)
            |                   b) lockdown?             API paused except health and admin
            |                   c) request guard         probes, injection payloads, attack tools, oversize, cross-origin
            |                   d) rate limiter          per client, per route: exact window + Cloudflare's shared counter
            |                   e) route runs
            |                 every refusal = a strike toward an automatic ban + a security event (no address in it)
            |
 [3] Route                    its own checks: shape validation, audience (Sky), token verification (admin)
            |
 [4] Database                 row-level security on every table; functions re-check the caller; spend caps under a row lock
            |
 [5] Observation              security_events -> thresholds -> security_incidents (with diagnosis) -> auto mode / webhook
                              /admin/security  |  /api/health  |  scheduled watch workflow -> one GitHub issue
```

## Where each part lives

| Part | File |
|---|---|
| Every number (limits, caps, bans, thresholds) | `src/lib/security/policy.js` |
| Request inspection | `src/lib/security/guard.js` |
| Rate limiting and bans | `src/lib/security/limiter.js` |
| Events, hashing, redaction, coalescing | `src/lib/security/events.js` |
| Incident playbooks and thresholds | `src/lib/security/incident.js` |
| Reporting, auto-mitigation, alerts, config report | `src/lib/security/runtime.ts` |
| Orchestration | `src/middleware.ts` |
| Health and CSP-report routes | `src/pages/api/health.ts`, `src/pages/api/csp-report.ts` |
| Event log, incidents, mode | `supabase/migrations/0019_security_layer.sql` |
| Console | `src/pages/admin/security.astro`, `src/components/AdminSecurity.tsx` |
| Controls and threats as data | `security/controls.json`, written out as [controls-matrix.md](controls-matrix.md) |
| Outside tests | `scripts/probe-security.mjs`, `scripts/scan-secrets.mjs`, `.github/workflows/security-watch.yml`, `codeql.yml`, `dependabot.yml` |

## Rate limits

Per client, per route, per minute (`policy.js`; halved in elevated mode):

| Route | Limit | If the limiter itself fails |
|---|---|---|
| `/api/hit` (page counter) | 90 | carry on |
| `/api/health` | 20 | carry on |
| `/api/csp-report` | 20 | carry on |
| `/api/sky` (costs money) | 12, plus 60 an hour per client in the route and a daily spend cap in Postgres | **refuse** |
| `/api/verify` (certificates) | 10 | **refuse** |
| `/api/admin-user` (admin) | 20 | **refuse** |
| any other `/api` route | 40 | carry on |

Three violations in ten minutes: a 5-minute ban; repeat offenders get an hour, then a day. The limiter is honest about its limits: the exact window
is per Worker instance, Cloudflare's shared counter is approximate, and neither sees static pages. That is why the edge rules in the owner checklist
are listed as a control rather than assumed.

## What is stored about a client, and for how long

A keyed one-way hash of the network address, rotated every UTC day (needs `SECURITY_SALT`), the route, the method, the country Cloudflare supplies, the rule
that fired and a short redacted detail. **Never** an address, cookie, token, User-Agent, query string or body. Events are deleted after 30 days; incidents resolved
more than a year ago are deleted. Bans live in Workers KV and expire by themselves. `/privacy` says this in plain words.

## Automatic debugging

When events of one class cross a threshold in ten minutes (`policy.js`), an incident opens with: what is probably happening, why that reading, the exact first
checks and where to run them, what to do if the first guess is wrong, what the system has already done, and a link to the runbook. For high-severity classes the guard
raises itself to *elevated* for 30 minutes. It goes no further by itself: lockdown turns real learners away and is an owner's decision. The scheduled workflow probes
production every six hours and files a GitHub issue if a defence has stopped working. The playbooks are code (`incident.js`), so each is covered by a test.

## Expected advisor warnings (Supabase)

The security advisor lists SECURITY DEFINER functions callable by signed-in users. These are intended: each is a controlled gateway that re-checks its caller. A new
warning that is not a function named in a migration is worth reading.

## Changing a control

Edit the code, then edit `security/controls.json` in the same commit, run `node scripts/security-matrix.mjs`, and commit the regenerated matrix. The build fails if an
"implemented" control cannot show its evidence, or if the written matrix is stale. If a control becomes weaker, change its status: the matrix is only useful if it is true.

## Not covered, on purpose

Static pages are not inspected by the Worker (they never reach it). Sign-in is Supabase's, not ours. The Worker cannot see an attacker who is slow and careful and
looks like a learner; the controls for that are the small amount of data held and row-level security, not detection.
