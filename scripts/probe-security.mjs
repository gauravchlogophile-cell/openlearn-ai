#!/usr/bin/env node
/** Tests the live site's defences from the outside, the way an attacker would first look.
 *
 *    node scripts/probe-security.mjs [https://lrnon.org] [--stress]
 *
 *  Every check is a request a stranger could send. It sends nothing harmful: the "attack" strings are
 *  inert text that the guard is expected to refuse, and none of them reaches a route that acts on it.
 *
 *  Running it gets your own address refused by the server features for a few minutes (longer if repeated), which is
 *  the automatic ban working. Lessons stay readable.
 *
 *  FAIL means a defence is missing or broken. WARN means a defence is present but weaker than it should
 *  be (for example HSTS absent). The exit code is 1 on any FAIL. By default it makes about a dozen
 *  requests; --stress adds a short burst at the health route to prove the rate limiter answers 429, which
 *  also records a harmless "flood" event, so it is left out of the scheduled run.
 *
 *  A refusal by Cloudflare's own firewall in front of the Worker (a 403 or a challenge page) counts as
 *  a pass: the request was stopped, which is the point.
 */
const base = (process.argv.find((a) => /^https?:\/\//.test(a)) ?? 'https://lrnon.org').replace(/\/$/, '');
const stress = process.argv.includes('--stress');
const results = [];
const add = (level, name, detail = '') => { results.push({ level, name, detail }); };
const UA = 'Mozilla/5.0 (compatible; LrnonSecurityProbe/1.0; +https://github.com/gauravchlogophile-cell/openlearn-ai)';

async function go(path, init = {}) {
  try { return await fetch(base + path, { redirect: 'manual', ...init, headers: { 'user-agent': UA, ...(init.headers ?? {}) }, signal: AbortSignal.timeout(15000) }); }
  catch (e) { return { status: 0, headers: new Headers(), text: async () => '', error: e }; }
}
const blocked = (r) => [400, 403, 404, 405, 406, 413, 414, 429].includes(r.status);

/* 1. Headers on a page */
const home = await go('/');
if (home.status !== 200) add('FAIL', 'the home page loads', `status ${home.status}`);
else {
  const h = (k) => home.headers.get(k) ?? '';
  const csp = h('content-security-policy');
  csp ? add('PASS', 'a Content-Security-Policy is sent') : add('FAIL', 'a Content-Security-Policy is sent');
  /script-src[^;]*'unsafe-inline'/.test(csp) ? add('FAIL', "script-src does not allow 'unsafe-inline'") : add('PASS', "script-src does not allow 'unsafe-inline'");
  /script-src[^;]*'unsafe-eval'/.test(csp) ? add('FAIL', "script-src does not allow 'unsafe-eval'") : add('PASS', "script-src does not allow 'unsafe-eval'");
  /frame-ancestors 'none'/.test(csp) ? add('PASS', 'the site cannot be framed') : add('FAIL', 'the site cannot be framed');
  /object-src 'none'/.test(csp) ? add('PASS', 'plugins are forbidden') : add('FAIL', 'plugins are forbidden');
  /report-uri/.test(csp) ? add('PASS', 'CSP violations are reported') : add('WARN', 'CSP violations are reported');
  /nosniff/i.test(h('x-content-type-options')) ? add('PASS', 'content-type sniffing is off') : add('FAIL', 'content-type sniffing is off');
  h('referrer-policy') ? add('PASS', 'a Referrer-Policy is sent') : add('WARN', 'a Referrer-Policy is sent');
  /max-age=\d{6,}/.test(h('strict-transport-security')) ? add('PASS', 'HSTS is on') : add('WARN', 'HSTS is on', 'not present on this response; the header file may not be served yet');
  h('permissions-policy') ? add('PASS', 'a Permissions-Policy is sent') : add('WARN', 'a Permissions-Policy is sent');
  /cloudflare/i.test(h('server')) ? add('PASS', 'served through Cloudflare') : add('WARN', 'served through Cloudflare', h('server'));
}

/* 2. Health first: the checks below get this client banned, and a banned client cannot ask. */
const hh = await go('/api/health');
if (hh.status === 200) {
  try {
    const j = await hh.json();
    j.ok === true ? add('PASS', 'the health check reports ok') : add('WARN', 'the health check reports ok', 'status "degraded": a layer is weakened. Read it with the health token, or in /admin/security.');
  } catch { add('WARN', 'the health check returns JSON'); }
} else add('FAIL', 'the health check answers', `status ${hh.status}`);

/* 3. Three attacks while this client is still unbanned, so each answer comes from the rule itself. The first two use
      the tricks that once got through: a doubled slash, and a large body (30 November 2026). */
const hit = { method: 'POST', body: '{"path":"/","device":"desktop"}' };
const foreign = await go('//api/hit', { ...hit, headers: { 'content-type': 'application/json', origin: 'https://evil.example' } });
blocked(foreign) ? add('PASS', 'a POST from another origin is refused, even oddly spelled', `status ${foreign.status}`) : add('FAIL', 'a POST from another origin is refused, even oddly spelled', `status ${foreign.status}`);
const big = await go('/api/verify', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ code: 'x'.repeat(200000) }) });
blocked(big) ? add('PASS', 'an oversized body is refused', `status ${big.status}`) : add('FAIL', 'an oversized body is refused', `status ${big.status}`);
const inj = await go("/api/health?q=' or 1=1--");
blocked(inj) ? add('PASS', 'an injection payload in the query is refused', `status ${inj.status}`) : add('FAIL', 'an injection payload in the query is refused', `status ${inj.status}`);

/* 4. Three strikes: the client should now be banned. A warning only, because Cloudflare may answer the next request
      from a copy of the Worker that has not yet heard of the ban. */
const after = await go('/api/health');
after.status === 429 ? add('PASS', 'a repeat offender is banned', 'status 429') : add('WARN', 'a repeat offender is banned', `status ${after.status}`);

/* 5. The rest. A 429 here is the ban doing its work, so these confirm refusal, not which rule refused. */
const xss = await go('/api/health?q=<script>alert(1)</script>');
blocked(xss) ? add('PASS', 'a script payload in the query is refused', `status ${xss.status}`) : add('FAIL', 'a script payload in the query is refused', `status ${xss.status}`);
const tool = await go('/api/health', { headers: { 'user-agent': 'sqlmap/1.7' } });
blocked(tool) ? add('PASS', 'a known attack tool is refused', `status ${tool.status}`) : add('FAIL', 'a known attack tool is refused', `status ${tool.status}`);
const noOrigin = await go('/api/hit', { ...hit, headers: { 'content-type': 'application/json' } });
blocked(noOrigin) ? add('PASS', 'a POST with no Origin is refused', `status ${noOrigin.status}`) : add('FAIL', 'a POST with no Origin is refused', `status ${noOrigin.status}`);
const put = await go('/api/hit', { method: 'PUT' });
blocked(put) ? add('PASS', 'an unexpected method is refused', `status ${put.status}`) : add('FAIL', 'an unexpected method is refused', `status ${put.status}`);
const sky = await go('/api/sky');
blocked(sky) ? add('PASS', 'the assistant route refuses a plain GET', `status ${sky.status}`) : add('FAIL', 'the assistant route refuses a plain GET', `status ${sky.status}`);
const admin = await go('/api/admin-user', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: '{"user":"00000000-0000-0000-0000-000000000000","action":"sign_out"}' });
[401, 403, 429].includes(admin.status) ? add('PASS', 'the admin route refuses a caller with no token', `status ${admin.status}`) : add('FAIL', 'the admin route refuses a caller with no token', `status ${admin.status}`);
for (const p of ['/.env', '/.git/config', '/wp-login.php', '/phpmyadmin/', '/server-status']) {
  const r = await go(p);
  r.status === 200 ? add('FAIL', `${p} is not served`, 'returned 200') : add('PASS', `${p} is not served`, `status ${r.status}`);
}

/* 6. Optional burst */
if (stress) {
  /* A third injection payload reaches the incident threshold, so it is left out of the scheduled run. */
  const trav = await go('/api/health/..%2f..%2fetc%2fpasswd');
  blocked(trav) ? add('PASS', 'path traversal is refused', `status ${trav.status}`) : add('FAIL', 'path traversal is refused', `status ${trav.status}`);
  let limited = 0;
  for (let i = 0; i < 40; i++) { const r = await go('/api/health'); if (r.status === 429) limited++; }
  limited > 0 ? add('PASS', 'the rate limiter answers 429 under a burst', `${limited} of 40`) : add('WARN', 'the rate limiter answers 429 under a burst', 'none of 40 was limited');
}

const icon = { PASS: 'ok  ', WARN: 'warn', FAIL: 'FAIL' };
for (const r of results) console.log(`  ${icon[r.level]} ${r.name}${r.detail ? ` (${r.detail})` : ''}`);
const fails = results.filter((r) => r.level === 'FAIL').length, warns = results.filter((r) => r.level === 'WARN').length;
console.log(`\nprobe of ${base}: ${results.length - fails - warns} passed, ${warns} warning(s), ${fails} failure(s)`);
process.exit(fails ? 1 : 0);
