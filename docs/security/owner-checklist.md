# Owner checklist: what only the account owner can switch on

Everything in the code is done. These are the settings that live in other companies' dashboards and need the
person who owns the account. Each is marked in the [controls matrix](controls-matrix.md) as **owner action**, and none is
counted as protecting the site until it is ticked here and confirmed. Do them in this order: the first three matter most.

Take your time and do one a day if you need to. Nothing here changes how Lrnon looks or works for a learner.

**Do these first.** The `SECURITY_SALT` secret (step 6), two-step sign-in (step 1), the SPF and DMARC email records
(step 5), and the database changes `supabase/migrations/0020` and `0021` (Supabase, SQL Editor). Each takes a few
minutes. Encrypted connections were switched on and confirmed from outside on 30 November 2026.

## 1. Two-step verification on every account that can change the site (IA-08)

Most attacks on a small site are an attack on a person's account, and this is the one control that stops almost all of them.
Switch on **Two-step verification** with an authenticator app or a security key (not SMS if you can avoid it) on:

- [ ] the Google account that owns lrnon.org@gmail.com and the owner account
- [ ] GitHub (Settings, Password and authentication)
- [ ] Supabase (Account preferences)
- [ ] Cloudflare (My Profile, Authentication)
- [ ] the domain registrar
- [ ] Save the recovery codes somewhere that is not the same account.

## 2. GitHub repository settings (SC-04, SC-05, T08, T09, T16)

In the repository, Settings:

- [x] **Secret scanning** and **push protection**: confirmed on, 30 November 2026.
- [x] **Private vulnerability reporting**: confirmed on, 30 November 2026.
- [x] **Dependabot alerts**: switched on, 30 November 2026.
- [ ] **Dependabot security updates**: leave off until the framework upgrade is merged, then switch on.
- [ ] **Branches**: add a rule for `main`. **Branch protection**: require a pull request, require the CI checks
  (Content, Unit tests, Build) to pass, block force pushes. If you are the only person pushing, you can still approve your own
  pull request; the point is that CI must pass first.
- [ ] **Actions**: General, Workflow permissions: "Read repository contents" by default.
- [ ] Add the repository secret `HEALTH_TOKEN` (see step 6) if you want the watch workflow to read the detailed health report.

## 3. Cloudflare edge protection (NE-02, NE-03, NE-04, NE-05, T01, T03)

In the Cloudflare dashboard for lrnon.org. Static pages never reach our code, so this is the only protection they have.

- [x] **SSL/TLS, Edge Certificates**: Always Use HTTPS on and Minimum TLS version 1.2 (confirmed from outside, 30 November 2026).
- [ ] **SSL/TLS**: encryption mode **Full (strict)**; Automatic HTTPS Rewrites on.
- [ ] **Security, WAF, Managed rules**: switch on the **Cloudflare Managed Ruleset** (free) and the OWASP ruleset if offered. Start in log mode for a day if you are nervous, then block.
- [ ] **Security, WAF, Rate limiting rules**: add a **Rate limiting rule** for the path starting with `/api/`: 60 requests per 10 seconds per IP, action Block for 10 minutes.
  If your plan allows only one rule, use this one. A second, if allowed: the whole site at 300 per minute per IP, action Managed Challenge.
- [ ] **Security, Bots**: switch on **Bot Fight Mode** (free). Leave verified good bots allowed so search engines still find you.
- [ ] **Security, Settings**: Security level Medium; Browser Integrity Check on.
- [ ] **Analytics & Logs, Web Analytics**: switch it **off** for lrnon.org. It adds a script to pages that the site's own policy blocks, and Lrnon already counts pages itself.
- [ ] Know where **Under Attack mode** is (Security, Settings). It is the manual escalation if /admin/security shows a wide attack. Turn it off afterwards: it slows real learners.
- [ ] The Worker's rate counters (RL_GENERAL, RL_STRICT) are declared in `wrangler.jsonc` and need no dashboard step. After the next deploy, `/api/health` (with the token) says "bound".

## 4. Supabase settings (IA-10, IA-11, DP-05, T02, T17, T18)

In the Supabase dashboard for the project.

- [ ] **Authentication, Rate Limits**: lower the limits for sign-ups, sign-ins and emails per hour to the smallest numbers that still suit real use.
- [ ] **Authentication, Attack Protection**: switch on **CAPTCHA** protection (Cloudflare Turnstile is free and private) and paste the Turnstile keys when it asks.
  Sign-in does not go through our Worker, so this is the only way to slow scripted sign-ups.
- [ ] **Authentication, Sessions**: JWT expiry 3600 seconds or less; **refresh token** rotation on, re-use detection on; no "never expire".
- [ ] **Authentication, Providers**: only Email, Google and GitHub are on. Confirm "Allow new users to sign up" is what you want.
- [ ] **Database, Backups**: on a Pro plan, confirm daily backups and switch on **point-in-time** recovery. The Free plan has neither: see below.
- [ ] **Settings, API**: confirm the Data API's exposed schemas are only `public`.
- [ ] Run **Advisors** (security) after any database change. The warnings that remain are explained in `docs/security/database-advisors.md`.

**The Free plan (since the project moved to a Free organisation, December 2026)**

- [ ] **Take a copy of the data weekly, and before any database change.** The Free plan has no automatic backups, so nothing
  can be restored unless you hold a copy. Copy the `service_role` key from the Supabase dashboard (Project settings,
  API keys), then in PowerShell from the repository folder:
  ```powershell
  $env:SUPABASE_SERVICE_ROLE_KEY = (Get-Clipboard)
  node scripts/backup-supabase.mjs
  ```
  It saves every table and every account as files in `lrnon-backups` in your home folder. They contain personal data:
  keep them private. Delete copies older than a month.
- [ ] **Keep the database active.** A Free project is paused after a week of low activity; "a few requests a day" is enough.
  The six-hourly security watch (`.github/workflows/security-watch.yml`) asks the database a question each time, which does
  it. GitHub switches off scheduled workflows in a repository with no activity for 60 days, so if you stop working on
  Lrnon, open the project in the Supabase dashboard once a fortnight. If you get a "will be paused" email, visit the project.
- [ ] **Decide about Pro.** It is the only way to get daily backups and no pausing. It is a cost decision, not a security
  setting, so nothing here assumes either answer.

## 5. Domain and email protection (NE-10, NE-12, T14)

At the registrar and in Cloudflare DNS:

- [ ] **Registrar lock** on, auto-renew on, a payment method that will not expire, two-step verification on the registrar account.
- [ ] **DNSSEC** switched on in Cloudflare (DNS, Settings) and the DS record added at the registrar.
- [ ] A **CAA** record allowing only the certificate authorities Cloudflare uses.
- [ ] **Email forgery protection (NE-12).** In Cloudflare, DNS, add two TXT records. DKIM is already published.
  - Name `@`, content `v=spf1 include:_spf.google.com ~all` (if any other service sends mail as @lrnon.org, add its include before `~all`).
  - Name `_dmarc`, content `v=DMARC1; p=none; rua=mailto:dmarc@lrnon.org` (**DMARC**). The report address must be on lrnon.org itself: receivers do not send reports to an address on another domain (such as gmail.com) unless that domain agrees, and Gmail does not. Create `dmarc@lrnon.org` as an alias in Google Workspace first, or use any mailbox you read on lrnon.org. After two weeks of reports showing only your own mail, change `p=none` to `p=quarantine`, and later `p=reject`.
- [ ] Remove any DNS record you do not recognise.

## 6. Secrets the Worker should have (DP-02, MR-04, MR-05)

Cloudflare, Workers & Pages, openlearn-ai, Settings, Variables and Secrets. Add each as a **Secret** (encrypted). Never put one in the repository or paste one into a chat.

| Secret | What it is | Why |
|---|---|---|
| `SECURITY_SALT` | Any long random string (a password manager can make one) | Keys the one-way hash of each client so it cannot be reversed by trying every address. Until it is set, `/api/health` says the salt is the default. |
| `HEALTH_TOKEN` | Another long random string | Lets you, and the watch workflow, read which layer is weak. The public health check shows only ok or degraded. |
| `ALERT_WEBHOOK_URL` | A Slack or Discord incoming-webhook URL, or an email-to-chat gateway | Tells you within seconds of a new incident, with the diagnosis. Without it, incidents appear only in /admin/security and in the GitHub issue. |

`SUPABASE_SERVICE_ROLE_KEY` should already be there. Since 16 October 2026 certificate verification needs it, so confirm it is set.

## 7. Model provider terms for Sky (AI-04)

- [ ] Confirm which plan the provider account behind Sky is on and what its current terms say about using or reviewing what is sent. Record the plan and the date in `docs/brand/03-layered-positioning.md`. When it is confirmed, `/privacy` can state the fact instead of the caution.

## 8. Once a quarter (GV-03)

- [ ] Run `node scripts/probe-security.mjs` and read every WARN.
- [ ] Read the open and resolved incidents in /admin/security.
- [ ] Tick this list again item by item. A setting can be changed back without anyone telling you.
- [ ] Rotate `SECURITY_SALT`, `HEALTH_TOKEN` and the webhook.
- [ ] Look at who holds which role in /admin/users, and end any that are no longer needed.
- [ ] Restore a backup into a scratch Supabase project and open the site against it (RS-06).
