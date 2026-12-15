# Security controls matrix

Generated from `security/controls.json` by `scripts/security-matrix.mjs`. Do not edit by hand: change the data, run
`node scripts/security-matrix.mjs`, and commit both. The build fails if they disagree, and fails if a control marked
"Implemented" cannot show its evidence in the repository.

**87 controls.** 63 implemented and checked, 2 provided by the platform,
7 partial, 12 waiting on a setting only the account owner can change, 3 planned.
Mappings are to OWASP Top 10 (2021), NIST CSF 2.0 and OWASP ASVS 4.0. They show coverage; they are not a certification.

| Status | Meaning |
|---|---|
| Implemented | In the repository, with evidence the script checks |
| Platform | Provided by Cloudflare, Supabase or GitHub; relied on, nothing for us to do |
| Partial | Part is built; the note says what is not |
| Owner action | A setting only the account owner can change; **not confirmed** (see [owner-checklist.md](owner-checklist.md)) |
| Planned | Not built, listed so it is visible |

## Threat coverage

Each threat against what prevents it, what detects it and what responds to it, with the risk that remains.
"Residual" is a judgement, written so it can be argued with.

| Threat | Prevent | Detect | Respond | Residual risk |
|---|---|---|---|---|
| T01 Bots and scrapers hammering the site or API | NE-03*, NE-04*, NE-05*, NE-07, AP-12 | MR-01, MR-02 | NE-08, NE-09 | **medium**: Static pages are protected only by the edge rules, which are owner actions until switched on. |
| T02 Credential stuffing and account takeover | IA-08*, IA-09, IA-10*, IA-11* | MR-02, IA-05 | IA-07 | **medium**: No passwords exist to stuff; the exposure is the email, Google and GitHub accounts, hence two-step verification. |
| T03 Denial of service | NE-06, NE-04*, RS-01 | MR-05, MR-01 | NE-09, RS-03 | **low**: Static-first means reading survives; only the API can be starved. |
| T04 SQL injection | AP-07, AP-08, IA-02, AP-04 | MR-01, MR-02 | MR-08 | **low** |
| T05 Cross-site scripting and script injection | AP-01, AP-06, AP-14 | AP-02 | MR-02, MR-08 | **low** |
| T06 Cross-site request forgery and open-proxy abuse | AP-03, AP-13 | MR-01 | NE-08 | **low** |
| T07 Privilege escalation and insider or volunteer misuse | IA-01, IA-03, IA-04, IA-06, GV-06 | IA-05 | IA-07 | **low**: The two-owner rule needs a second owner to be real. |
| T08 Compromised dependency or build pipeline | SC-01, SC-03, SC-05, SC-06, SC-07, SC-10 | SC-02, MR-09 | RS-05 | **medium**: Branch protection and a clean lockfile install are the open items. |
| T09 Leaked secret or key | DP-06, AP-09, SC-04 | SC-04, MR-09 | MR-08 | **low**: Push protection is on and the history is clean (30 November 2026). |
| T10 AI abuse: prompt injection, cost drain, jailbreak | AP-11, AP-12, AI-01, AI-02, RS-04 | MR-02 | RS-03 | **low**: Staff-only today; the gates stay in force before it widens. |
| T11 Malware delivery or malicious uploads | AP-14, AP-01 | AP-02 | MR-08 | **low**: There is no upload feature and no third-party script, which is the control. Adding either needs a new review. |
| T12 Data exfiltration or privacy breach | DP-01, DP-02, IA-02, DP-10 | MR-01 | MR-08 | **low**: There is little to take: no addresses, no passwords, no messages. |
| T13 Child-safety abuse of community features | DP-07 | MR-01 | RS-03 | **low**: Rooms are closed; opening them needs a named safeguarding owner and deputy, enforced in the database. |
| T14 Domain or DNS hijack, or forged email from lrnon.org | NE-10*, IA-08*, NE-12* | MR-05 | MR-08 | **high**: SPF, DMARC and DNSSEC are missing (tested 30 November 2026). |
| T15 Certificate forgery or enumeration | DP-08, NE-07 | MR-01 | NE-08 | **low**: No certificate has been issued yet. |
| T16 Defacement or unauthorised deploy | SC-05, IA-08*, SC-07 | MR-09 | RS-05 | **medium**: Needs branch protection and two-step verification on GitHub and Cloudflare. |
| T17 Mass sign-up and spam | IA-11*, NE-05* | MR-01 | IA-07 | **medium**: Sign-up happens at Supabase, outside the Worker, so its own limits and CAPTCHA are the control. |
| T18 Loss of the backend | RS-01, RS-02 | MR-05 | DP-05*, RS-06 | **low**: Backups and a restore drill are owner and process items. |

\* depends on an owner action that is not yet confirmed.

## Controls by domain

### Identity and access

| ID | Control | Kind | Layer | Status | OWASP | NIST | ASVS |
|---|---|---|---|---|---|---|---|
| IA-01 | **Role model with least privilege.** Owner, admin, sub-admin and volunteer roles, each scoped to a named function; an admin proposes deletions and only an owner executes them. | preventive | database | Implemented | A01 | PR.AA | V4 |
| IA-02 | **Row-level security on every table.** Every table in the public schema has row-level security on; the browser's key can read only what a policy allows, and writes go through functions that re-check the caller. | preventive | database | Implemented | A01 | PR.AA | V4 |
| IA-03 | **Time-boxed grants.** A role can carry an end date and stops working on it by itself; volunteer roles must end within a year. | preventive | database | Implemented | A01 | PR.AA | V4 |
| IA-04 | **Two-owner rule.** A single owner cannot appoint another; a second owner must confirm, and the last owner cannot be removed. _Only one owner exists today, so the rule cannot yet be exercised. See owner-checklist._ | preventive | database | Implemented | A04 | GV.RR | V4 |
| IA-05 | **Append-only audit log.** Every role change and admin action is recorded with the actor and a reason, and nobody, an owner included, can edit or delete a row. | detective | database | Implemented | A09 | DE.CM | V7 |
| IA-06 | **No self-promotion; narrow volunteer grants.** Nobody can give a role to themselves, and an admin can give only the four volunteer roles, with a stated purpose. | preventive | database | Implemented | A01 | PR.AA | V4 |
| IA-07 | **Account suspension and global sign-out.** An admin can suspend an account, which also signs it out everywhere; owners cannot be suspended and admins only by an owner. | responsive | application | Implemented | A07 | RS.MI | V3 |
| IA-08 | **Two-step verification on every privileged account.** Two-step verification on the Google, GitHub, Supabase and Cloudflare accounts that can change the site, using an authenticator app or a security key. _The strongest single control against account takeover, and one only the account holder can switch on. Not confirmed._ | preventive | accounts | Owner action | A07 | PR.AA | V2 |
| IA-09 | **No passwords held.** Sign-in is by an emailed link or a Google or GitHub account, so there is no Lrnon password to steal or reuse. | preventive | application | Implemented | A07 | PR.AA | V2 |
| IA-10 | **Short sessions and refresh-token rotation.** Supabase's JWT expiry, refresh-token rotation and re-use detection set to strict values. | preventive | platform | Owner action | A07 | PR.AA | V3 |
| IA-11 | **Auth-endpoint abuse limits and CAPTCHA.** Supabase Auth's own rate limits tightened and CAPTCHA protection switched on, so scripted sign-ups and email floods are stopped where the sign-in happens. _Sign-in does not pass through Lrnon's Worker, so only Supabase's settings can limit it._ | preventive | platform | Owner action | A07 | PR.AA | V2 |

### Application

| ID | Control | Kind | Layer | Status | OWASP | NIST | ASVS |
|---|---|---|---|---|---|---|---|
| AP-01 | **Strict Content-Security-Policy.** Scripts may come only from Lrnon itself or a hash of a script Lrnon wrote; nothing else, including inline script, runs. | preventive | edge headers | Implemented | A03 | PR.PS | V14 |
| AP-02 | **CSP violation reports become security events.** A browser that blocks something under the policy reports it, and enough reports open an incident. | detective | application | Implemented | A09 | DE.AE | V7 |
| AP-03 | **Same-origin enforcement on state-changing requests.** A POST to the API is refused unless its Origin matches the host, so another website cannot make a visitor's browser act on Lrnon. | preventive | application | Implemented | A01 | PR.PS | V4 |
| AP-04 | **Request guard: probes, injection payloads, attack tools.** Requests for files Lrnon does not have, carrying SQL, script, template, command or traversal payloads, or sent by known attack tools are refused before a route runs, and count toward an automatic ban. | preventive | application | Implemented | A03 | PR.PS | V5 |
| AP-05 | **Body, URL and header size limits.** Each route reads only as many bytes as it needs; larger requests are refused before they are parsed. | preventive | application | Implemented | A04 | PR.PS | V13 |
| AP-06 | **Output encoded by the framework; no raw HTML injection.** The site never builds HTML from text: React and Astro escape output, and no code uses innerHTML, dangerouslySetInnerHTML or set:html. | preventive | application | Implemented | A03 | PR.PS | V5 |
| AP-07 | **Typed parameters; no SQL built from request text.** The browser reaches the database only through typed PostgREST calls and functions with typed parameters, never through a string of SQL assembled from input. | preventive | database | Implemented | A03 | PR.PS | V5 |
| AP-08 | **Definer functions pin their search path.** Every function that runs with elevated rights fixes its search path, which closes a classic privilege-escalation route. | preventive | database | Implemented | A01 | PR.PS | V4 |
| AP-09 | **Server secrets never reach the browser.** The service-role key is a Worker runtime secret used only by server routes; no component or client library mentions it. | preventive | application | Implemented | A02 | PR.DS | V6 |
| AP-10 | **Outbound requests limited to public hosts.** The Worker is configured so its fetch calls cannot reach private network addresses, which closes server-side request forgery. | preventive | platform | Implemented | A10 | PR.PS | V12 |
| AP-11 | **Prompt-injection defences on Sky.** Questions are screened and refused when out of scope or injecting, retrieved text is treated as data, and a standing corpus of attacks is run against the assembly. | preventive | application | Implemented | A03 | PR.PS | V5 |
| AP-12 | **Anti-automation on the route that costs money.** Sky has the tightest limit of any route, a per-address hourly cap, and a daily spend cap enforced in Postgres under a row lock. | preventive | application | Implemented | A04 | PR.PS | V11 |
| AP-13 | **Framing, sniffing, referrer and device-permission headers.** The site cannot be framed, browsers do not guess content types, referrers are trimmed, and camera, microphone, location and similar are denied. | preventive | edge headers | Implemented | A05 | PR.PS | V14 |
| AP-14 | **No third-party scripts.** No advertising network, analytics vendor or CDN script runs on the site; the policy forbids it and a test checks the source. | preventive | application | Implemented | A08 | PR.PS | V14 |
| AP-15 | **Generic errors.** Security refusals return a short, uniform answer and a probe gets a plain 404. Older routes still return field-specific errors in places, which is acceptable for validation but not for security decisions. | preventive | application | Partial | A05 | PR.PS | V7 |
| AP-16 | **Shape validation before work.** A route checks the shape of its input (for example a certificate code's alphabet) before any database call. | preventive | application | Implemented | A03 | PR.PS | V5 |
| AP-17 | **No open redirect on sign-in.** The page to return to after signing in must be on this site; tricks that browsers rewrite into another address are refused. | preventive | application | Implemented | A01 | PR.PS | V5 |

### Network and edge

| ID | Control | Kind | Layer | Status | OWASP | NIST | ASVS |
|---|---|---|---|---|---|---|---|
| NE-01 | **HTTP Strict Transport Security.** Browsers are told to use HTTPS only, for six months, so a downgrade or a hostile network cannot strip the encryption. | preventive | edge headers | Implemented | A02 | PR.DS | V9 |
| NE-02 | **TLS 1.2 minimum, Always Use HTTPS, automatic rewrites.** Cloudflare's SSL mode set to Full (strict), minimum TLS 1.2, Always Use HTTPS on. _Tested 30 November 2026: NOT yet on. The site answered over plain HTTP without redirecting, and accepted the old TLS 1.0 and 1.1._ | preventive | edge | Owner action | A02 | PR.DS | V9 |
| NE-03 | **Web application firewall with managed rules.** Cloudflare's managed rulesets and the free managed rules switched on, in block or challenge mode. _Tested 30 November 2026: attack-tool traffic is turned away at the edge, but injection text sent to a static page was not challenged (harmless there, as static pages run no code with it)._ | preventive | edge | Owner action | A05 | PR.PS | V1 |
| NE-04 | **Edge rate-limiting rules.** A Cloudflare rate-limiting rule on /api/* and a more generous one for the whole site, applied before the Worker runs. | preventive | edge | Owner action | A04 | PR.PS | V11 |
| NE-05 | **Bot Fight Mode and challenge for suspicious traffic.** Cloudflare's bot protection on, verified good bots allowed, and a managed challenge for the sign-in pages. | preventive | edge | Owner action | A07 | PR.PS | V11 |
| NE-06 | **Volumetric DDoS protection.** Cloudflare absorbs network and application floods automatically on every plan. _Relied on, not configured. Under Attack mode is the manual escalation (owner-checklist)._ | preventive | platform | Platform | A04 | PR.PS | V1 |
| NE-07 | **Three-layer rate limiting in the Worker.** Per-route limits per client, enforced by an exact per-instance window and Cloudflare's shared counter; routes that guard money or identity refuse when the counter fails. | preventive | application | Implemented | A04 | PR.PS | V11 |
| NE-08 | **Automatic bans that lengthen on repeat.** Three violations in ten minutes earn a five-minute ban; repeat offenders get an hour, then a day. Bans are shared across instances. | responsive | application | Implemented | A04 | RS.MI | V11 |
| NE-09 | **Security modes: normal, elevated, lockdown.** Elevated halves every limit; lockdown refuses the API except health and admin. The system raises itself to elevated for a limited time; only an owner can lock down. | responsive | application | Implemented | A04 | RS.MI | V1 |
| NE-10 | **Domain and DNS protection.** Registrar lock, DNSSEC, CAA records, and two-step verification on the registrar, so the domain cannot be moved or pointed elsewhere. | preventive | registrar | Owner action | A05 | PR.AA | V1 |
| NE-11 | **Crawler and AI-agent policy.** robots.txt keeps crawlers out of account and admin pages. Lrnon's lessons are open content (CC BY-SA), so reading them by machine is allowed; abuse of the API is limited whoever sends it. Whether to block named AI crawlers is a policy choice not yet made. | governance | edge | Partial | A04 | GV.PO | V11 |
| NE-12 | **Protection against forged email from lrnon.org (SPF, DKIM, DMARC).** DNS records that let other mail systems reject messages pretending to come from lrnon.org. _Tested 30 November 2026: DKIM is published; SPF and DMARC are missing, so a forged @lrnon.org email would not be rejected._ | preventive | registrar | Owner action | A07 | PR.PS | V1 |

### Data protection

| ID | Control | Kind | Layer | Status | OWASP | NIST | ASVS |
|---|---|---|---|---|---|---|---|
| DP-01 | **Data minimisation: no cookies, no stored addresses.** The site sets no cookies; page counts hold no identifier; security events hold a one-way hash, never an address, token, User-Agent, query string or body. | preventive | application | Implemented | A02 | PR.DS | V8 |
| DP-02 | **Keyed, daily-rotating client handles.** Repeat behaviour is tracked with a salted hash that changes every UTC day, so it cannot follow a person from one day to the next. _Needs the SECURITY_SALT secret; the health check reports when the default is in use._ | preventive | application | Implemented | A02 | PR.DS | V8 |
| DP-03 | **Retention enforced by deletion.** Security events are deleted after 30 days and sign-in records after 24 months, by the database and not by a promise. | preventive | database | Implemented | A02 | PR.DS | V8 |
| DP-04 | **Encryption in transit and at rest.** TLS between browser and Cloudflare and Supabase; Supabase encrypts the database and its backups at rest. _Relied on. The provider's attestations are the evidence._ | preventive | platform | Platform | A02 | PR.DS | V6 |
| DP-05 | **Backups and point-in-time recovery.** Daily backups confirmed on the Supabase plan, point-in-time recovery switched on if the plan allows, and a restore actually tried. | responsive | platform | Owner action | A05 | RC.RP | V1 |
| DP-06 | **Secrets kept out of the repository.** Keys are Cloudflare runtime secrets or GitHub secrets; environment files are ignored; a scanner runs in CI on every push and on a schedule. | preventive | process | Implemented | A02 | PR.DS | V6 |
| DP-07 | **Child-safety design.** Generated display names, no private messaging anywhere, guardian consent for under-18 accounts, rooms closed until a named safeguarding owner and deputy exist, and one-click reporting without an account. | preventive | design | Implemented | A04 | GV.OC | V8 |
| DP-08 | **Certificate lookup protected from enumeration.** Verification answers only through the guarded route, a name needs the holder's initials, three wrong tries cool a code, and the database functions are not callable directly. | preventive | database | Implemented | A01 | PR.AA | V4 |
| DP-09 | **Access, export and deletion on request.** Account deletion removes profile, progress and roles; export is handled on request, not by a button. | governance | process | Partial | A04 | GV.PO | V8 |
| DP-10 | **Public API surface audited and narrowed.** Functions and table privileges reachable by the public key were audited; those nobody needs (a trigger function, credential lookups, write and truncate rights) were revoked. | preventive | database | Implemented | A01 | PR.AA | V4 |

### Monitoring and response

| ID | Control | Kind | Layer | Status | OWASP | NIST | ASVS |
|---|---|---|---|---|---|---|---|
| MR-01 | **Security events with no personal data.** Every refusal, ban and violation is recorded with the route, rule, country and a hashed handle, coalesced so a flood cannot become a write flood. | detective | application | Implemented | A09 | DE.CM | V7 |
| MR-02 | **Incidents open themselves, with a diagnosis.** When events of a class cross a threshold, an incident is opened with what is probably happening, why, what to check first and where, and what the system already did. | detective | application | Implemented | A09 | DE.AE | V7 |
| MR-03 | **Automatic, time-limited mitigation.** On a high-severity incident the guard raises itself to elevated for 30 minutes and says so in the incident. It never goes further on its own. | responsive | application | Implemented | A09 | RS.MI | V7 |
| MR-04 | **Alert to a person.** A new incident posts to a webhook (Slack, Discord or an email gateway) when ALERT_WEBHOOK_URL is set. The code is built; the address is the owner's to provide. _Until it is set, incidents are visible only in /admin/security and in the GitHub issue the watch workflow keeps._ | responsive | application | Owner action | A09 | RS.CO | V7 |
| MR-05 | **Health endpoint probed on a schedule.** /api/health reports whether the site and its security layer are configured; a workflow calls it every six hours. | detective | application | Implemented | A09 | DE.CM | V7 |
| MR-06 | **Security console for staff.** /admin/security shows the mode, open incidents with their diagnosis, events by class, route and country, and lets an admin acknowledge an incident or change the mode. | detective | application | Implemented | A09 | DE.AE | V7 |
| MR-07 | **Platform request logs and traces.** Cloudflare Workers observability is on, so request logs and errors are available for investigation. | detective | platform | Implemented | A09 | DE.CM | V7 |
| MR-08 | **Incident runbooks.** A written first-hour procedure for each class of incident and for a suspected breach. | responsive | process | Implemented | A09 | RS.MA | V7 |
| MR-09 | **Scheduled security watch that files its own issue.** Every six hours and on every push to main: dependency audit, secret scan, header and guard probe of production, health check. A failure opens or refreshes one issue. | detective | process | Implemented | A06 | DE.CM | V14 |
| MR-10 | **Post-incident review.** Each resolved incident gets a note, and a real one gets a short written review that changes a control or a test. | governance | process | Implemented | A09 | RS.IM | V7 |

### Supply chain and development

| ID | Control | Kind | Layer | Status | OWASP | NIST | ASVS |
|---|---|---|---|---|---|---|---|
| SC-01 | **Automated dependency updates.** Dependabot proposes updates for npm packages and GitHub Actions, weekly, with security updates immediately. _Weekly update proposals are configured in the repository. GitHub Dependabot alerts and security updates were OFF when checked on 30 November 2026: an owner setting._ | preventive | ci | Partial | A06 | ID.RA | V14 |
| SC-02 | **Known-vulnerability audit of dependencies.** npm audit runs on every push and on a schedule and fails on high or critical findings in production dependencies. | detective | ci | Implemented | A06 | ID.RA | V14 |
| SC-03 | **Static analysis of the code (CodeQL).** GitHub's CodeQL scans the JavaScript and TypeScript on every push and weekly. | detective | ci | Implemented | A03 | ID.RA | V14 |
| SC-04 | **Secret scanning and push protection.** GitHub secret scanning and push protection stop a key before it is pushed; our own scanner runs in CI as a second net. _Both GitHub settings confirmed switched on, 30 November 2026. The full history (152 commits) was scanned that day: nothing found._ | preventive | ci | Implemented | A02 | PR.DS | V6 |
| SC-05 | **Tests gate every change.** CI runs the whole suite, typecheck and build on every push and pull request. Making that a required check, with review before merge, is a branch-protection setting for the owner. _Checked 30 November 2026: a ruleset blocks force-pushes and deletion of main, but does not require the CI checks or a review before a change reaches it._ | preventive | ci | Partial | A08 | PR.PS | V14 |
| SC-06 | **Reproducible installs.** A lockfile is committed. CI falls back to a plain install if the locked install fails, which can hide a drifted lockfile; the fallback should be removed once the lockfile is confirmed clean. | preventive | ci | Partial | A08 | PR.PS | V14 |
| SC-07 | **Least-privilege workflow tokens.** Each workflow declares the minimum permissions its token needs; the default is read-only. _Repository default workflow permission confirmed read-only, 30 November 2026._ | preventive | ci | Implemented | A08 | PR.PS | V14 |
| SC-08 | **Content integrity and freshness checks.** Lessons are linted on every build, and a weekly job watches vendor pages and cited sources so a stale or altered fact is noticed. | detective | ci | Implemented | A08 | DE.CM | V14 |
| SC-09 | **Translations reviewed before publication.** Machine-drafted translations never reach a page until a named person has reviewed them, and they come off if the English changes. | preventive | application | Implemented | A08 | PR.PS | V14 |
| SC-10 | **Framework kept on a supported, patched version.** The web framework and its Cloudflare adapter upgraded when advisories require it. _On 30 November 2026 the framework was upgraded from Astro 5 to 7 (Cloudflare adapter 12 to 14), and npm audit reported no known advisories that day, down from 11. The image and server-island routes stay shut. New advisories are found by the scheduled audit (SC-02)._ | preventive | application | Implemented | A06 | ID.RA | V14 |

### Resilience

| ID | Control | Kind | Layer | Status | OWASP | NIST | ASVS |
|---|---|---|---|---|---|---|---|
| RS-01 | **Static-first architecture.** Lessons are static files served from the edge; a database or Worker outage does not stop anyone reading or practising. | preventive | design | Implemented | A04 | PR.IR | V1 |
| RS-02 | **Offline operation.** A service worker keeps the shell and any pack a learner downloaded working with no connection. | preventive | application | Implemented | A04 | PR.IR | V1 |
| RS-03 | **Kill switches.** Sky can be turned off in one click, every forum closed in one click, and the whole API paused by lockdown, none needing a deploy. | responsive | application | Implemented | A04 | RS.MI | V1 |
| RS-04 | **Cost caps.** Sky's spend is capped per day in Postgres under a row lock, so an abusive client cannot run up a bill. | preventive | database | Implemented | A04 | PR.IR | V11 |
| RS-05 | **Rollback.** Every change is a git commit, and Cloudflare keeps previous Worker versions. A rehearsed rollback is not yet written down. | responsive | platform | Partial | A05 | RC.RP | V1 |
| RS-06 | **Restore drill.** Restore a backup into a scratch project once a quarter and confirm the site works against it. | responsive | process | Planned | A05 | RC.RP | V1 |

### Governance

| ID | Control | Kind | Layer | Status | OWASP | NIST | ASVS |
|---|---|---|---|---|---|---|---|
| GV-01 | **Disclosure policy and security.txt.** SECURITY.md and /.well-known/security.txt say how to report a vulnerability, what to expect, and that good-faith research is welcome. _GitHub private vulnerability reporting confirmed on, 30 November 2026._ | governance | process | Implemented | A09 | GV.PO | V1 |
| GV-02 | **Threat model.** The threat matrix in this file, with a residual-risk rating for each threat, is reviewed whenever a control changes. | governance | process | Implemented | A04 | ID.RA | V1 |
| GV-03 | **Quarterly security review.** Every quarter: re-run the probe, read the open incidents, check the owner checklist item by item, rotate the secrets, review who holds which role. | governance | process | Planned | A09 | GV.OV | V1 |
| GV-04 | **Policies matched to what the system does.** The privacy and safeguarding pages are changed in the same commit as the behaviour they describe, and a checker compares the brand guides with the code. | governance | process | Implemented | A09 | GV.PO | V1 |
| GV-05 | **Independent penetration test.** A third party tests the site and the database permissions before Sky opens to learners or rooms open. | governance | process | Planned | A09 | ID.IM | V1 |
| GV-06 | **Volunteers told what they can and cannot do.** Every role has a desk that says what it covers, what it does not, and points to the child-safety policy first. | governance | process | Implemented | A04 | PR.AT | V1 |

### AI-specific

| ID | Control | Kind | Layer | Status | OWASP | NIST | ASVS |
|---|---|---|---|---|---|---|---|
| AI-01 | **The assistant is staff-only until its gates are met.** Sky's question-answering is refused for everyone but staff, checked in the route, the page and the database, with a kill switch and a ceiling only a deploy can raise. | preventive | application | Implemented | A04 | GV.RM | V1 |
| AI-02 | **No uncited answer reaches a reader.** An answer without a source from Lrnon's own pages is discarded before anyone sees it, and out-of-scope questions get a handoff, not an answer. | preventive | application | Implemented | A04 | PR.PS | V1 |
| AI-03 | **Scripted and AI-agent clients are held to the same limits.** The guard and limiter judge behaviour, not who a client says it is: a script and an AI agent that call the API too fast, send no identity, or probe for paths are refused and banned exactly like any bot. | preventive | application | Implemented | A04 | PR.PS | V11 |
| AI-04 | **Model provider terms confirmed.** The provider plan behind Sky is confirmed and its data terms recorded, so the privacy page can state the fact instead of the caution. | governance | process | Owner action | A04 | GV.SC | V1 |
| AI-05 | **Generated text is reviewed before publication.** AI-assisted translations are published only after a named person reviews them; freshness proposals are never applied automatically. | preventive | process | Implemented | A08 | GV.RM | V1 |

## Coverage by layer of defence

| Layer | Controls |
|---|---|
| Preventive | IA-01, IA-02, IA-03, IA-04, IA-06, IA-08, IA-09, IA-10, IA-11, AP-01, AP-03, AP-04, AP-05, AP-06, AP-07, AP-08, AP-09, AP-10, AP-11, AP-12, AP-13, AP-14, AP-15, AP-16, AP-17, NE-01, NE-02, NE-03, NE-04, NE-05, NE-06, NE-07, NE-10, NE-12, DP-01, DP-02, DP-03, DP-04, DP-06, DP-07, DP-08, DP-10, SC-01, SC-04, SC-05, SC-06, SC-07, SC-09, SC-10, RS-01, RS-02, RS-04, AI-01, AI-02, AI-03, AI-05 |
| Detective | IA-05, AP-02, MR-01, MR-02, MR-05, MR-06, MR-07, MR-09, SC-02, SC-03, SC-08 |
| Responsive | IA-07, NE-08, NE-09, DP-05, MR-03, MR-04, MR-08, RS-03, RS-05, RS-06 |
| Governance | NE-11, DP-09, MR-10, GV-01, GV-02, GV-03, GV-04, GV-05, GV-06, AI-04 |

## Evidence

For each implemented control, the file and the pattern that was found:

- **IA-01**: `supabase/migrations/0004_admin_roles.sql` has `grant_role`; `supabase/migrations/0018_volunteer_desk.sql` has `volunteer roles only`
- **IA-02**: `supabase/migrations/0019_security_layer.sql` has `enable row level security`; `supabase/tests/0008_sections_logins_analytics.sql` has `relrowsecurity`
- **IA-03**: `supabase/migrations/0004_admin_roles.sql` has `expires_at`; `supabase/migrations/0018_volunteer_desk.sql` has `366 days`
- **IA-04**: `supabase/migrations/0004_admin_roles.sql` has `confirm_owner`
- **IA-05**: `supabase/migrations/0004_admin_roles.sql` has `revoke insert, update, delete on public.admin_audit`
- **IA-06**: `supabase/migrations/0018_volunteer_desk.sql` has `cannot give a role to yourself`
- **IA-07**: `src/pages/api/admin-user.ts` has `ban_duration`
- **IA-09**: `src/pages/privacy.astro` has `don't store passwords`
- **AP-01**: `scripts/generate-headers.mjs` has `script-src`
- **AP-02**: `src/pages/api/csp-report.ts` has `class: 'csp'`; `scripts/generate-headers.mjs` has `report-uri /api/csp-report`
- **AP-03**: `src/lib/security/guard.js` has `bad_origin`
- **AP-04**: `src/lib/security/guard.js` has `INJECTION`; `src/middleware.ts` has `inspect\(`
- **AP-05**: `src/lib/security/policy.js` has `BODY_LIMITS`
- **AP-06**: `src/` has no `dangerouslySetInnerHTML|set:html|\.innerHTML\s*=`
- **AP-07**: `src/` has no `\.query\(|sql`|execute\(\s*['"`]`
- **AP-08**: `supabase/migrations/0019_security_layer.sql` has `set search_path = public`
- **AP-09**: `src/components/` has no `SERVICE_ROLE`; `src/layouts/` has no `SERVICE_ROLE`
- **AP-10**: `wrangler.jsonc` has `global_fetch_strictly_public`
- **AP-11**: `src/lib/sky-guard.js` has `export`; `security/injection-corpus.json` has `.`; `scripts/test-sky-injection.mjs` has `corpus`
- **AP-12**: `src/lib/security/policy.js` has `sky:`; `supabase/migrations/0013_sky_budget.sql` has `sky_reserve`
- **AP-13**: `scripts/generate-headers.mjs` has `X-Frame-Options: DENY`; `scripts/generate-headers.mjs` has `Permissions-Policy`
- **AP-14**: `scripts/test-funding.mjs` has `advertising-network`
- **AP-16**: `src/pages/api/verify.ts` has `CODE_PATTERN`
- **AP-17**: `src/lib/return-path.js` has `safeReturnPath`; `src/components/AccountPanel.tsx` has `safeReturnPath\(`
- **NE-01**: `scripts/generate-headers.mjs` has `Strict-Transport-Security`
- **NE-07**: `src/lib/security/limiter.js` has `checkRate`; `wrangler.jsonc` has `RL_STRICT`
- **NE-08**: `src/lib/security/policy.js` has `BAN_LADDER_S`; `src/lib/security/limiter.js` has `addStrike`
- **NE-09**: `supabase/migrations/0019_security_layer.sql` has `security_auto_mode`; `src/middleware.ts` has `LOCKDOWN_ALLOWS`
- **DP-01**: `src/lib/security/events.js` has `ALLOWED`; `src/pages/api/hit.ts` has `does not read, hash or store the IP`
- **DP-02**: `src/lib/security/events.js` has `clientKey`
- **DP-03**: `supabase/migrations/0019_security_layer.sql` has `interval '30 days'`; `supabase/migrations/0017_sections_logins_analytics.sql` has `purge_old_logins`
- **DP-06**: `.gitignore` has `\.env`; `scripts/scan-secrets.mjs` has `eyJ`
- **DP-07**: `supabase/migrations/0007_rooms_and_doubts.sql` has `rooms_open`; `src/pages/safeguarding.astro` has `private`
- **DP-08**: `supabase/migrations/0019_security_layer.sql` has `revoke execute on function public.reveal_credential`
- **DP-10**: `supabase/migrations/0019_security_layer.sql` has `revoke insert, update, delete, truncate, references, trigger on all tables`
- **MR-01**: `supabase/migrations/0019_security_layer.sql` has `security_events`; `src/lib/security/events.js` has `createBuffer`
- **MR-02**: `src/lib/security/incident.js` has `PLAYBOOKS`; `src/lib/security/runtime.ts` has `security_open_incident`
- **MR-03**: `src/lib/security/runtime.ts` has `security_auto_mode`
- **MR-05**: `src/pages/api/health.ts` has `degraded`; `.github/workflows/security-watch.yml` has `api/health`
- **MR-06**: `src/components/AdminSecurity.tsx` has `admin_security_overview`
- **MR-07**: `wrangler.jsonc` has `observability`
- **MR-08**: `docs/security/runbooks.md` has `breach`
- **MR-09**: `.github/workflows/security-watch.yml` has `cron`; `scripts/probe-security.mjs` has `Content-Security-Policy`
- **MR-10**: `docs/security/runbooks.md` has `After every real incident`
- **SC-02**: `.github/workflows/security-watch.yml` has `npm audit`
- **SC-03**: `.github/workflows/codeql.yml` has `codeql`
- **SC-04**: `scripts/scan-secrets.mjs` has `scan`; `docs/security/owner-checklist.md` has `push protection`
- **SC-07**: `.github/workflows/ci.yml` has `permissions:`; `.github/workflows/security-watch.yml` has `permissions:`
- **SC-08**: `.github/workflows/content-freshness.yml` has `cron`
- **SC-09**: `src/i18n/locales.js` has `liveStatus`
- **SC-10**: `package.json` has `"astro": "\^7`; `package.json` has `"@astrojs/cloudflare": "\^14`
- **RS-01**: `docs/adr/0001-static-first-architecture.md` has `static`
- **RS-02**: `public/sw.js` has `ol-shell`
- **RS-03**: `supabase/migrations/0017_sections_logins_analytics.sql` has `close_all_forums`; `supabase/migrations/0019_security_layer.sql` has `lockdown`
- **RS-04**: `supabase/migrations/0013_sky_budget.sql` has `sky_reserve`
- **GV-01**: `SECURITY.md` has `report`; `public/.well-known/security.txt` has `Contact`
- **GV-02**: `security/controls.json` has `threats`
- **GV-04**: `scripts/check-brand-claims.mjs` has `claims`
- **GV-06**: `src/components/AdminDesk.tsx` has `You cannot`
- **AI-01**: `src/lib/sky-config.ts` has `SKY_MODE`; `src/lib/sky-audience.js` has `leastPermissive`
- **AI-02**: `src/pages/api/sky.ts` has `citesASource`
- **AI-03**: `src/lib/security/guard.js` has `no_user_agent`
- **AI-05**: `docs/handbook/translation-workflow.md` has `nothing machine-translated`
