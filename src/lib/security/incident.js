/** Automatic diagnosis: from a count of events to an incident a person can act on in a minute.
 *
 *  "Debugging could be initiated immediately automatically" is done here in three steps that
 *  need no human to start them:
 *    1. THRESHOLDS. When events of one class cross a count inside a window, an incident opens.
 *    2. DIAGNOSIS. The incident is born with what is probably happening, why that is
 *       the likely reading, what to check first (with the exact places to look), what the
 *       system has already done on its own, and what to do if the first guess is wrong.
 *    3. MITIGATION. For high-severity classes the system raises its own guard (elevated mode,
 *       halved limits, shorter strike windows) for a limited time, and says so in the incident.
 *       It never goes beyond "elevated" on its own: lockdown refuses real learners too, and is
 *       an owner's decision.
 *
 *  Pure functions, so every playbook is covered by a test and none can silently stop working.
 */
import { INCIDENT_THRESHOLDS, INCIDENT_WINDOW_S } from './policy.js';

const REPO = 'https://github.com/gauravchlogophile-cell/openlearn-ai';

/** One playbook per class of event. The wording is for the person who is woken up by it. */
export const PLAYBOOKS = Object.freeze({
  probe: {
    title: 'A scanner is looking for files this site does not have',
    severity: 'low', mitigate: false,
    likely: ['Automated scanning for common admin pages, config files and CMS paths (wp-login, .env, phpmyadmin).', 'Almost always harmless to a static site: there is nothing there to find.'],
    check: ['Open /admin/security and look at the routes and countries.', 'Confirm the paths named in the events do not exist: they should all be refused.', 'If it is one client, the automatic ban has already handled it.'],
    ifWrong: ['If a real page is being refused, a probe rule in src/lib/security/guard.js is too broad: fix the pattern and add a test.'],
    runbook: 'docs/security/runbooks.md#scanner',
  },
  injection: {
    title: 'Requests carrying injection or script payloads',
    severity: 'high', mitigate: true,
    likely: ['Someone is testing SQL injection, script injection, template or path-traversal payloads against the API.', 'Lrnon passes no request text into SQL or HTML unescaped (RPCs take typed parameters, React escapes output), so these should all fail, but a pattern of them is how real attacks begin.'],
    check: ['Look at the rule field: sql, xss, template, command or traversal.', 'Check whether the same client later sent valid-looking requests (the ban list shows this).', 'Review the routes named: any that build text from user input deserve a second look.', `Run: node scripts/probe-security.mjs https://lrnon.org to confirm the guards still hold.`],
    ifWrong: ['If a legitimate request was refused, the rule matched ordinary text: narrow the pattern in guard.js.', 'If an attack got through (a 200 on an injection request), treat it as a breach: set lockdown, preserve the logs, and follow docs/security/runbooks.md#breach.'],
    runbook: 'docs/security/runbooks.md#injection',
  },
  flood: {
    title: 'A client is sending requests faster than any person could',
    severity: 'medium', mitigate: true,
    likely: ['A script or bot hammering one route, or a burst from a shared network (a school).', 'Possibly an AI agent or scraper ignoring robots.txt.'],
    check: ['Which route? /api/sky is the one that costs money; the daily spend cap in the database bounds that whatever happens here.', 'One client or many? Many clients at once suggests a distributed attack: consider Cloudflare Under Attack mode.', 'A shared school network can trip limits: check the country and whether the counts stop on their own.'],
    ifWrong: ['If real learners are being limited, raise the policy in src/lib/security/policy.js, or ask Cloudflare to rate-limit at the edge instead.'],
    runbook: 'docs/security/runbooks.md#flood',
  },
  bad_origin: {
    title: 'Cross-site requests to the API',
    severity: 'medium', mitigate: false,
    likely: ['A page on another site, or a script, is calling Lrnon’s API without the browser attaching Lrnon’s origin: cross-site request forgery attempts or an open-proxy hunt.'],
    check: ['Check the routes: only same-origin POSTs are valid.', 'Confirm nobody legitimate embeds Lrnon (the CSP forbids framing).'],
    ifWrong: ['If a legitimate client is refused, it is missing an Origin header: add it, do not weaken the check.'],
    runbook: 'docs/security/runbooks.md#origin',
  },
  oversize: {
    title: 'Oversized requests',
    severity: 'low', mitigate: false,
    likely: ['Probing for a parser or memory weakness with very long URLs or bodies.'],
    check: ['Look at the route and the rule (url_length or body_size).'],
    ifWrong: ['If a real request is too large, raise the cap for that route in policy.js deliberately.'],
    runbook: 'docs/security/runbooks.md#oversize',
  },
  tool: {
    title: 'A known attack tool, or a client with no identity, is calling the API',
    severity: 'high', mitigate: true,
    likely: ['A security scanner (sqlmap, nikto, nuclei and similar) is running against the site.', 'Or a very crude script that sends no User-Agent.'],
    check: ['Confirm it is not your own scan or an authorised test.', 'Check for injection events from the same client in the same window.'],
    ifWrong: ['If you ran the scan, resolve the incident with a note. Authorised testers should tell the owner first.'],
    runbook: 'docs/security/runbooks.md#tool',
  },
  csp: {
    title: 'Browsers are reporting blocked scripts or resources',
    severity: 'high', mitigate: false,
    likely: ['Either something is trying to inject a script into a page (the policy blocked it), or a recent change added a resource the policy does not allow, which is a bug in Lrnon.', 'A browser extension can also cause a few of these: it is only a concern in volume.'],
    check: ['Look at the blocked-uri and violated-directive in the events.', 'If it follows a deploy, it is likely ours: open the page, read the console, fix the page or deliberately extend the policy in scripts/generate-headers.mjs.', 'If the blocked source is an unfamiliar domain on many pages, treat it as an injection attempt.'],
    ifWrong: ['If it is only extensions, resolve with a note.'],
    runbook: 'docs/security/runbooks.md#csp',
  },
  auth: {
    title: 'Repeated failed or abusive sign-in and admin attempts',
    severity: 'high', mitigate: true,
    likely: ['Credential stuffing or guessing against an admin or learner account, or someone probing /api/admin-user with bad tokens.'],
    check: ['Check /admin/users activity and sign-in history for the account.', 'Make sure every admin account has two-step verification on at the sign-in provider.', 'Suspend an account that shows an unfamiliar pattern.'],
    ifWrong: ['A learner who forgot how they signed in can look like this: check before suspending.'],
    runbook: 'docs/security/runbooks.md#auth',
  },
  ban: {
    title: 'Several clients have been banned in a short time',
    severity: 'medium', mitigate: true,
    likely: ['A wider campaign: many sources, each tripping the guards.'],
    check: ['See which classes the bans came from.', 'If it is many different countries and one route, consider Cloudflare Under Attack mode or a custom rule.'],
    ifWrong: ['If bans are catching ordinary learners (a school sharing an address), raise STRIKES_BEFORE_BAN.'],
    runbook: 'docs/security/runbooks.md#campaign',
  },
  config: {
    title: 'The security layer is running with a weakened configuration',
    severity: 'medium', mitigate: false,
    likely: ['A secret is missing (SECURITY_SALT) or a binding (RL_GENERAL, RL_STRICT, SESSION) is absent, so a layer is degraded.'],
    check: ['Open /api/health: it names exactly which part is missing.', 'Add the secret or binding; no code change is needed.'],
    ifWrong: ['If the health check is clean, the event came from an old deploy: resolve it.'],
    runbook: 'docs/security/runbooks.md#config',
  },
});

/** Given counts of recent events by class, which incidents should exist?
 *  @param {Record<string, number>} counts  events of each class inside INCIDENT_WINDOW_S
 *  @param {string} mode the current security mode
 *  @param {Date} now
 *  @returns {{class:string, severity:string, title:string, dedupe:string, diagnosis:object, escalate:boolean}[]} */
export function diagnose(counts, mode = 'normal', now = new Date()) {
  const hour = now.toISOString().slice(0, 13);
  const out = [];
  for (const [cls, n] of Object.entries(counts ?? {})) {
    const need = INCIDENT_THRESHOLDS[cls];
    const book = PLAYBOOKS[cls];
    if (!need || !book || n < need) continue;
    // A bigger count than the threshold by a wide margin is worse than the playbook's baseline.
    const severity = n >= need * 10 && book.severity !== 'high' ? 'high' : n >= need * 10 && book.severity === 'high' ? 'critical' : book.severity;
    const escalate = book.mitigate && mode === 'normal' && (severity === 'high' || severity === 'critical');
    out.push({
      class: cls, severity, title: book.title, dedupe: `${cls}:${hour}`, escalate,
      diagnosis: {
        what: book.title,
        seen: `${n} event(s) of class "${cls}" in the last ${Math.round(INCIDENT_WINDOW_S / 60)} minutes (threshold ${need}).`,
        likely: book.likely, firstChecks: book.check, ifWrong: book.ifWrong,
        automatic: [
          'Offending clients were refused at once and counted toward an automatic ban (5 minutes, then 1 hour, then 24 hours).',
          escalate ? 'The security mode was raised to ELEVATED for 30 minutes: every rate limit is halved and strike windows doubled. It lowers itself.' : 'No change of mode was needed.',
        ],
        runbook: `${REPO}/blob/main/${book.runbook}`,
        where: ['/admin/security (live incidents and events)', `${REPO}/actions/workflows/security-watch.yml`],
      },
    });
  }
  return out;
}

/** Which class an automatic mode change applies to, and for how long (minutes). */
export const AUTO_ELEVATE_MINUTES = 30;
