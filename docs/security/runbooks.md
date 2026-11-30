# Security runbooks

For whoever is looking at an incident, at any hour. Each section starts with what to do in the first ten minutes.
The incident itself (in /admin/security) names the section that applies and says what the system has already done.

The system acts first and a person decides second: offenders are banned automatically, the guard raises itself to
**elevated** for 30 minutes on a serious incident, and everything is recorded. A person's job is to confirm it is what
it looks like, decide whether to go further, and fix the cause.

**Going further, in order of how disruptive it is:**
1. *Acknowledge* the incident in /admin/security so others know it is being looked at.
2. *Elevated* mode (halves every limit, doubles strike windows). The system does this itself; you can extend it.
3. Cloudflare **Under Attack mode** (owner-checklist). Real learners get a short check first.
4. *Lockdown* (owner only, /admin/security): the whole API pauses except health and admin. Reading lessons still works.
5. Turn Sky off (/admin/sky), close the forums (/admin/sections). Neither needs a deploy.

## Scanner

A scanner is probing for files like `.env` or `wp-login.php`. There is nothing to find on a static site. Check that the
paths in the events really are refused (`node scripts/probe-security.mjs`). Resolve with a note. If a real page was refused,
a pattern in `src/lib/security/guard.js` is too broad: fix it and add a test.

## Injection

1. Look at the **rule** in the events: sql, xss, template, command, traversal.
2. Confirm the guard is holding: `node scripts/probe-security.mjs https://lrnon.org` must show every injection check passing.
3. Check whether the same client later sent *valid-looking* requests to an account or admin route (/admin/users, sign-in history).
4. If any injection request returned a normal answer (a 200 where a refusal was expected) this is a breach: go to [Breach](#breach).
5. Otherwise resolve with a note. The attempt failed, which is what the controls are for.

## Flood

1. Which route? `/api/sky` costs money, but the daily spend cap in the database bounds it whatever happens here: check /admin/sky for the day's spend.
2. One client or many? Many clients at once is a distributed attack: switch on Cloudflare Under Attack mode.
3. A burst from one school's network can look like a flood. If the country is plausible and the burst ends, resolve it.
4. If real learners were limited, raise the policy in `src/lib/security/policy.js` deliberately, with a test, rather than turning the limiter off.

## Origin

Cross-site POSTs to the API. Nothing legitimate does this: Lrnon cannot be framed and does not accept cross-origin calls. Confirm no new
embedding or integration was added recently. Resolve with a note. Do not weaken the origin check to make a client work: give the client an Origin.

## Oversize

Very long URLs or bodies, usually probing. Check the route and the rule. If a real request was too large, raise the cap for that one route in policy.js.

## Tool

A known attack tool (sqlmap, nikto, nuclei and similar) or a client with no identity. Confirm it is not your own scan or an authorised test. If it is not,
look for injection events from the same client in the same hour. The ban has already been applied.

## CSP

Browsers reported something the Content-Security-Policy blocked.
1. If it started right after a deploy, it is almost certainly ours: open the page named in the event, read the browser console, then either fix the page or deliberately extend the policy in `scripts/generate-headers.mjs` (and say why in the commit).
2. If the blocked host is unfamiliar and appears on many pages, treat it as an injection attempt: look at recent commits and dependency changes, and at /admin/people for unexpected roles.
3. A trickle from browser extensions is ignored automatically. Many of them is not.

## Auth

Repeated failed sign-in or admin-route attempts.
1. Open /admin/users, find the account, read its sign-in history and the activity log.
2. Suspend an account that shows an unfamiliar pattern (this signs it out everywhere), then contact the person through a channel you already trust.
3. Confirm two-step verification is on for every privileged account (owner-checklist step 1).
4. Sign-in itself happens at Supabase: check its Auth logs and rate-limit settings as well.

## Campaign

Several clients banned in a short time. Check which classes the bans came from. Many countries and one route suggests a coordinated attempt: Under Attack mode, and keep elevated mode on until the events stop.

## Config

The layer itself is running weakened. Open `/api/health` with the token (or read /admin/security): it names the missing secret or binding. Fix it in Cloudflare; no code change is needed.

## Secret

A key or token was committed or pasted somewhere it should not be.
1. **Rotate it first.** Deleting it from git does not make it safe: assume it was read. Supabase service-role key: Supabase, Settings, API, regenerate, then update the Worker secret. Other keys: the provider's dashboard.
2. Check the provider's logs for use you do not recognise since the time it was exposed.
3. Remove it from the repository history only after it is rotated (the old value is harmless by then).
4. Add a rule to `scripts/scan-secrets.mjs` if its shape was not caught.

## Breach

Something was read or changed that should not have been.
1. **Contain**: set lockdown (owner), suspend any account involved, rotate the service-role key and any secret that might be involved (see [Secret](#secret)).
2. **Preserve**: do not delete anything. Export the security events and the admin audit log. Note the time you first knew.
3. **Understand**: which route, which data, which period? The audit log shows every admin action; the events show every refusal.
4. **Tell**: if personal data was exposed, the people affected must be told in plain words, and a data-protection authority may need to be told within 72 hours (an accountant or lawyer can say whether Lrnon's situation requires it; the owner should find out before it happens, not during). If the data concerns children, tell the safeguarding owner as well.
5. **Fix, test, publish**: fix the cause, add a test that would have caught it, add a line to What's new in plain words.
6. **Review**: see below.

## Roll back

A bad deploy is a commit. Revert it (`git revert <commit>` and push), or in Cloudflare, Workers & Pages, openlearn-ai, Deployments: roll back to the previous version. The database is separate: migrations are not undone by a rollback of the site, so a database change needs its own reversing migration. Lockdown buys time while you do either.

## After every real incident

Within a week, write four lines in the incident's note in /admin/security: what happened, how it was noticed, what stopped it, and what will change. A change is a new test, a tighter limit, a clearer playbook in `src/lib/security/incident.js`, or a new control in `security/controls.json`. An incident that changes nothing was either not real or has not been understood.
