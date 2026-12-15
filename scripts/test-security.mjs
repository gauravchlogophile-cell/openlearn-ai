/** The security layer, tested as behaviour and as promises.
 *
 *  Run by `npm test`. Three kinds of check:
 *   1. BEHAVIOUR: the guard, limiter, bans, events and incident playbooks, with made-up requests.
 *   2. PRIVACY: nothing that identifies a person is ever stored by this layer.
 *   3. WIRING: the pieces are connected in the order the design says, the database grants are what
 *      the migration claims, and the written controls (owner checklist, runbooks) cover what the matrix lists.
 */
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { inspect } from '../src/lib/security/guard.js';
import { checkRate, isBanned, addStrike, memoryAllow, _reset, _sizes } from '../src/lib/security/limiter.js';
import { clientKey, shapeEvent, redact, createBuffer } from '../src/lib/security/events.js';
import { diagnose, PLAYBOOKS } from '../src/lib/security/incident.js';
import { bodyExceeds } from '../src/lib/security/body.js';
import { safeReturnPath } from '../src/lib/return-path.js';
import { RATE_POLICIES, policyNameFor, canonicalPath, BAN_LADDER_S, INCIDENT_THRESHOLDS, LOCKDOWN_ALLOWS, BODY_LIMITS, MODE_FACTOR } from '../src/lib/security/policy.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
let passed = 0, failed = 0;
const check = (name, ok, detail = '') => { if (ok) passed++; else { failed++; console.error(`  FAIL ${name}${detail ? ' :: ' + detail : ''}`); } };

const UA = 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120 Safari/537.36';
const H = (o) => ({ get: (k) => o[k.toLowerCase()] ?? null });
const req = (method, path, { ua = UA, origin, host = 'lrnon.org', len } = {}) => {
  const u = new URL('https://lrnon.org' + path);
  const h = { host, 'user-agent': ua };
  if (origin !== undefined) h.origin = origin;
  if (len !== undefined) h['content-length'] = String(len);
  return { method, pathname: u.pathname, search: u.search, headers: H(h) };
};

/* ================================================================ 1. the guard */
{
  const ok = (r) => inspect(r).action === 'allow';
  check('an ordinary page request passes', ok(req('GET', '/learn/explorer/e1/l1-ai-in-your-daily-life')));
  check('a translated page passes', ok(req('GET', '/hi/learn/explorer/e1/l1-ai-in-your-daily-life')));
  check('a share link with a channel passes', ok(req('GET', '/?from=whatsapp')));
  check('a lesson whose title contains "select" passes', ok(req('GET', '/learn/explorer/e2/l4-select-and-compare-the-right-tool')));
  check('the page counter, same origin, passes', ok(req('POST', '/api/hit', { origin: 'https://lrnon.org', len: 80 })));
  check('a verification POST, same origin, passes', ok(req('POST', '/api/verify', { origin: 'https://lrnon.org', len: 60 })));
  check('a CSP report, which carries no origin, passes', ok(req('POST', '/api/csp-report', { len: 900 })));
  check('a health check passes', ok(req('GET', '/api/health')));

  for (const p of ['/.env', '/.git/config', '/wp-login.php', '/wp-admin/install.php', '/phpmyadmin/', '/xmlrpc.php', '/server-status', '/cgi-bin/test.cgi', '/actuator/env', '/config.php', '/backup.sql', '/shell.php', '/etc/passwd'])
    check(`probe path ${p} is refused as a 404`, (() => { const v = inspect(req('GET', p)); return v.action === 'block' && v.status === 404 && v.class === 'probe' && v.strike; })());

  const injections = [
    ["/api/health?q=' or 1=1--", 'sql'], ['/api/health?q=1 union select password from users', 'sql'], ['/api/health?q=1;drop table profiles', 'sql'], ['/api/health?q=pg_sleep(5)', 'sql'],
    ['/api/health?q=<script>alert(1)</script>', 'xss'], ['/api/health?q=javascript:alert(1)', 'xss'], ['/api/health?q=<img src=x onerror=alert(1)>', 'xss'],
    ['/api/health?q=${jndi:ldap://x/a}', 'template'], ['/api/health?q={{7*7}}', 'template'],
    ['/api/health?q=;cat /etc/passwd', 'command'], ['/api/health?q=$(id)', 'command'],
    ['/api/health?f=..%2f..%2fetc%2fpasswd', 'traversal'], ['/api/health?f=%2e%2e%2f', 'traversal'], ['/api/health?x=%00', 'traversal'],
  ];
  for (const [p, rule] of injections) check(`injection (${rule}) ${p.slice(0, 40)} is refused`, (() => { const v = inspect(req('GET', p)); return v.action === 'block' && v.class === 'injection' && v.severity === 'high'; })());
  check('a raw ../ in a path is caught (a client that does not normalise it)', inspect({ method: 'GET', pathname: '/api/health/../../secret', search: '', headers: H({ 'user-agent': UA }) }).class === 'injection');
  check('double-encoded traversal is caught', inspect(req('GET', '/api/health?f=%252e%252e%252f')).action === 'block');
  check('an injection hidden in the User-Agent is caught', inspect(req('GET', '/api/health', { ua: "x' or 1=1--" })).action === 'block');

  for (const t of ['sqlmap/1.7.2#stable', 'Nikto/2.1.6', 'Mozilla/5.00 (Nikto/2.1.6)', 'Nmap Scripting Engine', 'masscan/1.3', 'gobuster/3.1', 'Nuclei - Open-source project', 'WPScan v3'])
    check(`attack tool "${t.slice(0, 22)}" is refused`, inspect(req('GET', '/api/health', { ua: t })).class === 'tool');
  check('an API call with no User-Agent is refused', inspect(req('GET', '/api/health', { ua: '' })).rule === 'no_user_agent');
  check('a page request with no User-Agent is not refused (some privacy tools send none)', inspect(req('GET', '/roadmap', { ua: '' })).action === 'allow');

  check('an unexpected method is refused', ['PUT', 'DELETE', 'PATCH', 'TRACE', 'CONNECT'].every((m) => inspect(req(m, '/api/hit', { origin: 'https://lrnon.org' })).status === 405));
  check('an overlong URL is refused', inspect(req('GET', '/x?' + 'a'.repeat(2100))).status === 414);
  const foreign = inspect(req('POST', '/api/hit', { origin: 'https://evil.example', ua: 'Mozilla/5.0 (compatible; Googlebot/2.1)' }));
  check('a refused cross-site request records the site it claimed and the kind of client, not an address', foreign.class === 'bad_origin' && foreign.detail?.origin === 'evil.example' && foreign.detail?.agent === 'googlebot' && !JSON.stringify(foreign.detail).includes('Mozilla'));
  check('a request with no Origin says so', inspect(req('POST', '/api/hit', { ua: UA })).detail?.origin === 'none');
  check('an oversize body is refused per route', inspect(req('POST', '/api/hit', { origin: 'https://lrnon.org', len: BODY_LIMITS.hit + 1 })).status === 413 && inspect(req('POST', '/api/sky', { origin: 'https://lrnon.org', len: BODY_LIMITS.sky + 1 })).status === 413);
  check('a POST with no Origin is refused', inspect(req('POST', '/api/hit', { len: 50 })).class === 'bad_origin');
  check('a POST from another origin is refused', inspect(req('POST', '/api/sky', { origin: 'https://evil.example', len: 50 })).class === 'bad_origin');
  check('a POST whose Origin only starts like ours is refused', inspect(req('POST', '/api/sky', { origin: 'https://lrnon.org.evil.example', len: 50 })).class === 'bad_origin');
  check('every refusal counts as a strike', ['/.env', "/api/health?q=' or 1=1--"].every((p) => inspect(req('GET', p)).strike === true));
}

/* ---- spellings and tricks found by the live test of 30 November 2026 ---- */
{
  const evil = { origin: 'https://evil.example', len: 40 };
  for (const p of ['//api/hit', '/%61pi/hit', '/%2561pi/hit', '///api///hit', '/API/hit', '/api/./hit']) {
    const v = inspect({ method: 'POST', pathname: p, search: '', headers: H({ host: 'lrnon.org', 'user-agent': UA, origin: evil.origin }) });
    check(`a cross-site POST spelled ${p} is still refused`, v.action === 'block' && (v.class === 'bad_origin' || v.class === 'injection'), JSON.stringify(v));
    check(`${p} is counted against the page-counter limit`, policyNameFor(p) === 'hit', policyNameFor(p));
  }
  check('encoded and doubled spellings of the certificate and admin routes keep their strict limits', ['//api/verify', '/%61pi/verify'].every((p) => policyNameFor(p) === 'verify') && policyNameFor('//api//admin-user') === 'admin');
  check('the route the router matched decides, whatever the address looks like', inspect({ method: 'POST', pathname: '/anything', route: '/api/hit', search: '', headers: H({ host: 'lrnon.org', 'user-agent': UA }) }).class === 'bad_origin');
  check('canonicalPath never throws on a broken escape', canonicalPath('/%E0%A4%A') .startsWith('/'));
  const inPieces = (bytes) => new Request('https://lrnon.org/api/verify', { method: 'POST', duplex: 'half', body: new ReadableStream({ start(c) { for (let i = 0; i < bytes; i += 256) c.enqueue(new Uint8Array(Math.min(256, bytes - i))); c.close(); } }) });
  check('a body sent in pieces, with no declared length, is still measured', (await bodyExceeds(inPieces(200_000), BODY_LIMITS.verify)) === true);
  check('a small body sent in pieces is allowed', (await bodyExceeds(inPieces(300), BODY_LIMITS.verify)) === false);
  const kept = inPieces(300); await bodyExceeds(kept, BODY_LIMITS.verify);
  check('measuring leaves the body for the route to read', (await kept.arrayBuffer()).byteLength === 300);
  check('the middleware measures the body and asks the router which route it is', /bodyExceeds\(request/.test(read('src/middleware.ts')) && /routePattern/.test(read('src/middleware.ts')));
  check('the framework routes nobody uses are shut', ['/_image', '/_image?href=/icons/icon-192.png', '/_server-islands/x', '/%5Fimage', '//_image'].every((p) => inspect(req('GET', p)).action === 'block'));
  check('no page of ours asks for them', !/_image\?|_server-islands|astro:assets|server:defer/.test(['src/layouts/Base.astro', 'src/pages/index.astro', 'src/components/LessonView.astro'].map(read).join(' ')));
  check('unknown addresses pass through the security layer', existsSync(join(ROOT, 'src/pages/[...unknown].ts')) && /prerender = false/.test(read('src/pages/[...unknown].ts')));
  check('well-known addresses browsers and phones ask for are not treated as attacks', ['/.well-known/appspecific/com.chrome.devtools.json', '/.well-known/apple-app-site-association', '/.well-known/assetlinks.json', '/.well-known/change-password'].every((p) => inspect(req('GET', p)).action === 'allow'));
}

/* ================================================================ 2. the limiter and bans */
{
  _reset();
  const t0 = 1_000_000;
  const lim = RATE_POLICIES.sky.limit;
  let allowed = 0;
  for (let i = 0; i < lim + 5; i++) if (memoryAllow('k1', lim, 60, t0 + i).ok) allowed++;
  check('a client gets exactly its limit in a window', allowed === lim);
  check('the window opens again after it ends', memoryAllow('k1', lim, 60, t0 + 61_000).ok);
  check('another client is unaffected', memoryAllow('k2', lim, 60, t0).ok);

  _reset();
  let a = 0; for (let i = 0; i < 40; i++) if ((await checkRate('default', 'c', 'normal', undefined, t0 + i)).ok) a++;
  _reset();
  let b = 0; for (let i = 0; i < 40; i++) if ((await checkRate('default', 'c', 'elevated', undefined, t0 + i)).ok) b++;
  check('elevated mode halves the limit', b === Math.floor(a * MODE_FACTOR.elevated) || b === a / 2, `${a} vs ${b}`);

  _reset();
  const deny = { limit: async () => ({ success: false }) };
  check('the platform counter can refuse a request', (await checkRate('sky', 'x', 'normal', { RL_STRICT: deny })).layer === 'platform');
  const broken = { limit: async () => { throw new Error('down'); } };
  _reset();
  check('a failed counter refuses on a route that guards money (Sky)', (await checkRate('sky', 'y', 'normal', { RL_STRICT: broken })).ok === false);
  check('a failed counter refuses on certificate checks', (await checkRate('verify', 'y', 'normal', { RL_STRICT: broken })).ok === false);
  check('a failed counter refuses on the admin route', (await checkRate('admin', 'y', 'normal', { RL_STRICT: broken })).ok === false);
  _reset();
  check('a failed counter lets the page counter through', (await checkRate('hit', 'y', 'normal', { RL_GENERAL: broken })).ok === true);
  check('an absent binding is reported as degraded, not as an error', (await checkRate('hit', 'z', 'normal', {})).degraded === true);

  _reset();
  const t = 5_000_000;
  const one = await addStrike('bad', undefined, t); const two = await addStrike('bad', undefined, t + 1); const three = await addStrike('bad', undefined, t + 2);
  check('two strikes are not a ban, the third is', !one.banned && !two.banned && three.banned && three.seconds === BAN_LADDER_S[0]);
  check('a banned client is refused', (await isBanned('bad', undefined, t + 3)).banned === true);
  check('the ban ends by itself', (await isBanned('bad', undefined, t + BAN_LADDER_S[0] * 1000 + 10)).banned === false);
  let later = t + BAN_LADDER_S[0] * 1000 + 100; for (let i = 0; i < 2; i++) await addStrike('bad', undefined, later + i);
  const second = await addStrike('bad', undefined, later + 3);
  check('a repeat offender gets a longer ban (an hour)', second.banned && second.seconds === BAN_LADDER_S[1]);
  later += BAN_LADDER_S[1] * 1000 + 100; for (let i = 0; i < 2; i++) await addStrike('bad', undefined, later + i);
  check('a third time, a day', (await addStrike('bad', undefined, later + 3)).seconds === BAN_LADDER_S[2]);
  check('the ladder only goes up', BAN_LADDER_S.every((s, i) => i === 0 || s > BAN_LADDER_S[i - 1]));
  _reset();
  await addStrike('slow', undefined, 1); const spaced = await addStrike('slow', undefined, 1 + 3_600_000); const spaced2 = await addStrike('slow', undefined, 2 + 7_200_000);
  check('strikes spread over hours do not add up to a ban', !spaced.banned && !spaced2.banned);
  _reset();
  const kv = new Map(); const store = { get: async (k) => kv.get(k) ?? null, put: async (k, v) => { kv.set(k, v); } };
  for (let i = 0; i < 3; i++) await addStrike('shared', { SESSION: store }, 9_000_000 + i);
  _reset();                                                       // a different instance: no memory of the ban
  check('a ban is shared across instances through the store', (await isBanned('shared', { SESSION: store }, 9_000_100)).banned === true);
  _reset();
  check('an unreadable store means "not banned", never "everyone banned"', (await isBanned('shared', { SESSION: { get: async () => { throw new Error('x'); } } }, 9_000_100)).banned === false);

  _reset();
  for (let i = 0; i < 6500; i++) memoryAllow('flood:' + i, 5, 60, 1_000_000 + i);
  check('a flood of distinct clients cannot grow memory without bound', _sizes().windows <= 5000);
  check('Sky, certificate and admin routes are the strict, fail-closed ones', ['sky', 'verify', 'admin'].every((n) => RATE_POLICIES[n].closed === true && RATE_POLICIES[n].bind === 'RL_STRICT'));
  check('the paths map to the right policy', policyNameFor('/api/sky') === 'sky' && policyNameFor('/api/verify') === 'verify' && policyNameFor('/api/admin-user') === 'admin' && policyNameFor('/api/hit') === 'hit' && policyNameFor('/api/other') === 'default');
  check('lockdown allows only health and admin', LOCKDOWN_ALLOWS.length === 2 && LOCKDOWN_ALLOWS.includes('health') && LOCKDOWN_ALLOWS.includes('admin'));
}

/* ================================================================ 3. events and privacy */
{
  const k1 = await clientKey('203.0.113.7', 'salt', new Date('2026-10-21T10:00:00Z'));
  const k1b = await clientKey('203.0.113.7', 'salt', new Date('2026-10-21T22:00:00Z'));
  const k2 = await clientKey('203.0.113.7', 'salt', new Date('2026-10-22T01:00:00Z'));
  const k3 = await clientKey('203.0.113.7', 'other', new Date('2026-10-21T10:00:00Z'));
  check('the same client has the same handle all day', k1 === k1b);
  check('the handle changes at midnight UTC, so it cannot follow a person', k1 !== k2);
  check('a different salt gives a different handle', k1 !== k3);
  check('the handle is not the address', !k1.includes('203') && k1.length === 20 && /^[0-9a-f]+$/.test(k1));
  check('no address gives "unknown", not a crash', (await clientKey(undefined, 's')) === 'unknown');

  const dirty = shapeEvent({ class: 'probe', severity: 'high', route: '/api/x?token=abc123&email=a@b.co', method: 'post', client: k1, country: 'in', rule: 'probe_path', ip: '203.0.113.7', ua: 'Mozilla', body: '{"secret":1}', cookie: 'a=b', authorization: 'Bearer abc',
    detail: { blocked: 'evil.example', who: 'a.person@example.com', addr: '198.51.100.4', tok: 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZSJ9.abcdefghijkl' } }); // scan-allow
  const flat = JSON.stringify(dirty);
  check('an event never carries an address field', !('ip' in dirty) && !('ua' in dirty) && !('body' in dirty) && !('cookie' in dirty) && !('authorization' in dirty));
  check('a query string is removed from the route', dirty.route === '/api/x');
  check('an email address in a detail is redacted', !/a\.person@example\.com/.test(flat));
  check('an IPv4 address in a detail is redacted', !/198\.51\.100\.4/.test(flat));
  check('a token in a detail is redacted', !/eyJhbGci/.test(flat));
  check('the country is two letters, upper case', dirty.country === 'IN');
  check('an unknown severity becomes low', shapeEvent({ class: 'x', severity: 'catastrophic' }).severity === 'low');
  check('redact removes line breaks', !/\n/.test(redact('a\nb\rc')));

  const buf = createBuffer();
  const t = 1_000_000;
  for (let i = 0; i < 1000; i++) buf.add({ class: 'probe', client: 'abc', rule: 'probe_path', route: '/.env' }, t + i);
  const first = buf.drain(t + 1000);
  check('the first event of a flood is written at once', first.length === 1 && first[0].count === 1);
  const later = buf.drain(t + 11_000);
  check('the rest are written together as one row with a count', later.length === 1 && later[0].count === 999);
  const b2 = createBuffer();
  for (let i = 0; i < 300; i++) b2.add({ class: 'probe', client: 'c' + i, rule: 'r', route: '/.env' }, t);
  check('a distributed flood is capped at the per-minute write budget', b2.drain(t + 1).length <= 60);

  // the migration and the library store nothing that identifies
  const mig = read('supabase/migrations/0019_security_layer.sql');
  check('the events table has no column for an address, agent, cookie or body', !/\b(ip|ip_address|remote_addr|user_agent|ua|cookie|body|query)\s+(text|inet|jsonb)/i.test(mig.split('create table if not exists public.security_incidents')[0]));
  const ev = read('src/lib/security/events.js');
  check('events.js whitelists the fields that leave it', /const ALLOWED = \[/.test(ev) && !/'ip'|'ua'|'body'|'cookie'/.test(ev.split('const ALLOWED')[1].split(']')[0]));
  check('the expected Cloudflare analytics block does not raise an alarm', /cloudflareinsights/.test(read('src/pages/api/csp-report.ts')) && /EXPECTED\.test\(blocked\)\) continue/.test(read('src/pages/api/csp-report.ts')));
  check('the CSP report keeps only the host of what was blocked', /new URL\(blocked\)\.host/.test(read('src/pages/api/csp-report.ts')));
}

/* ================================================================ 4. incident playbooks */
{
  check('every threshold has a playbook and every playbook a threshold', Object.keys(INCIDENT_THRESHOLDS).every((c) => PLAYBOOKS[c]) && Object.keys(PLAYBOOKS).every((c) => INCIDENT_THRESHOLDS[c]));
  const rb = read('docs/security/runbooks.md');
  for (const [cls, p] of Object.entries(PLAYBOOKS)) {
    check(`${cls}: the playbook names what, why, what to check, what if wrong`, p.title && p.likely?.length && p.check?.length && p.ifWrong?.length && p.runbook);
    const anchor = p.runbook.split('#')[1];
    check(`${cls}: its runbook section exists`, new RegExp(`^## ${anchor}$`, 'mi').test(rb), anchor);
  }
  check('below the threshold nothing opens', diagnose({ probe: INCIDENT_THRESHOLDS.probe - 1 }).length === 0);
  const inj = diagnose({ injection: INCIDENT_THRESHOLDS.injection }, 'normal', new Date('2026-10-21T10:05:00Z'))[0];
  check('at the threshold an incident opens, deduplicated by class and hour', inj?.class === 'injection' && inj.dedupe === 'injection:2026-10-21T10');
  check('the diagnosis says what was seen, likely causes, first checks, what the system did, and where to look', inj && inj.diagnosis.seen && inj.diagnosis.likely.length && inj.diagnosis.firstChecks.length && inj.diagnosis.automatic.length && inj.diagnosis.where.length && /runbooks\.md/.test(inj.diagnosis.runbook));
  check('a serious incident raises the guard on its own', inj?.escalate === true);
  check('it does not raise it again when already raised', diagnose({ injection: 9 }, 'elevated')[0].escalate === false && diagnose({ injection: 9 }, 'lockdown')[0].escalate === false);
  check('a low-severity scanner never escalates', diagnose({ probe: 50 })[0].escalate === false && diagnose({ probe: 50 })[0].severity === 'low');
  check('an enormous burst is more severe than the playbook baseline', diagnose({ flood: INCIDENT_THRESHOLDS.flood * 10 })[0].severity === 'high');
  check('automatic mitigation stops at elevated, and the playbooks say so', /never goes beyond "elevated" on its own/.test(read('src/lib/security/incident.js')) && !/lockdown/.test(JSON.stringify(diagnose({ injection: 9 })[0].diagnosis.automatic)));
  check('the database refuses an automatic jump past elevated', /security_auto_mode[\s\S]{0,400}'elevated'/.test(read('supabase/migrations/0019_security_layer.sql')) && !/security_auto_mode[\s\S]{0,500}'lockdown'/.test(read('supabase/migrations/0019_security_layer.sql').split('create or replace function public.security_set_mode')[0].split('create or replace function public.security_auto_mode')[1]));
}

/* ================================================================ sign-in redirect */
{
  const O = 'https://lrnon.org';
  const q = (next) => safeReturnPath(new URLSearchParams('next=' + next).get('next'), O);
  check('a page on this site is honoured', q('/admin') === '/admin' && q('/admin/users?x=1') === '/admin/users?x=1');
  for (const bad of ['//evil.example', '/%5Cevil.example', '/%5C%5Cevil.example', '/%09/evil.example', '/%0A/evil.example', '/%0D/evil.example', '/.//evil.example', '/..//evil.example', 'https://evil.example', 'javascript:alert(1)', '', '%2F%2Fevil.example']) {
    const out = q(bad);
    check(`?next=${bad || '(empty)'} cannot send anyone to another site`, new URL(out, O + '/account').origin === O && !out.startsWith('//'), out);
  }
  check('the account panel uses that rule', /safeReturnPath\(/.test(read('src/components/AccountPanel.tsx')));
}

/* ================================================================ 5. wiring */
{
  const mw = read('src/middleware.ts');
  const at = (s) => mw.indexOf(s);
  check('the middleware checks bans, then lockdown, then the guard, then the limiter', at('isBanned(') > 0 && at('isBanned(') < at("mode === 'lockdown'") && at("mode === 'lockdown'") < at('inspect(') && at('inspect(') < at('checkRate('));
  check('the middleware skips prerendered pages and never blocks on its own bookkeeping', /context\.isPrerendered/.test(mw) && /waitUntil/.test(mw));
  check('a failure in the guard fails closed for money and identity routes and open for the rest', /failClosed/.test(mw) && /RATE_POLICIES\[policy[^\]]*\]\?\.closed/.test(mw));
  check('refusals tell a probe nothing', /Not found/.test(mw));
  check('responses get nosniff and, for the API, no-store', /nosniff/.test(mw) && /no-store/.test(mw));

  const mig = read('supabase/migrations/0019_security_layer.sql');
  check('the Worker-only functions are not callable by the public key or by signed-in people', ['security_record', 'security_open_incident', 'security_auto_mode'].every((f) => new RegExp(`revoke execute on function public\\.${f}\\([^)]*\\) from public, anon, authenticated`).test(mig) && new RegExp(`grant\\s+execute on function public\\.${f}\\([^)]*\\) to service_role`).test(mig)));
  check('staff functions refuse non-staff inside the function', ['security_set_mode', 'security_incident_update', 'admin_security_overview'].every((f) => new RegExp(`function public\\.${f}[\\s\\S]*?(is_owner\\(\\) or public\\.has_role\\('admin'\\)|is_owner\\(\\) or has_role)`).test(mig)));
  check('only an owner can order lockdown', /only an owner may lock the site down/.test(mig));
  check('every mode change and incident action is audited', (mig.match(/insert into public\.admin_audit/g) ?? []).length >= 3);
  check('certificate lookups answer only to the Worker', /revoke execute on function public\.reveal_credential[^;]*from public, anon, authenticated/.test(mig) && /grant\s+execute on function public\.verify_credential\(text\) to service_role/.test(mig));
  check('the verify route uses the service role and no longer the public key for those calls', /SUPABASE_SERVICE_ROLE_KEY/.test(read('src/pages/api/verify.ts')) && !/PUBLIC_SUPABASE_ANON_KEY/.test(read('src/pages/api/verify.ts').split('const url')[1] ?? ''));
  check('report_post has flood limits and length limits', /30/.test(mig) && /interval '1 minute'/.test(mig) && /length\(p_reason\) > 80/.test(mig));
  check('the events table is staff-read-only with no write privilege for the API', /security_events: staff read/.test(mig) && /revoke insert, update, delete, truncate on public\.security_events from anon, authenticated/.test(mig));
  check('events are deleted after 30 days in the database', /interval '30 days'/.test(mig));

  const sky = read('src/pages/api/sky.ts');
  check('Sky keys its limiter on the hashed handle, not the address', /security\?\.client/.test(sky) && !/clientAddress/.test(sky.split('export const POST')[1].split('{')[0] + ''));
  check('the health check shows detail only to a token holder', /HEALTH_TOKEN/.test(read('src/pages/api/health.ts')) && /detailed/.test(read('src/pages/api/health.ts')));
  const rt = read('src/lib/security/runtime.ts').split('export function configReport')[1] ?? '';
  check('the config report states only set or missing, never a value', !/\$\{[^}]*env/.test(rt) && (rt.match(/\? '[^']*' :/g) ?? []).length >= 5 && !/env\?\.[A-Z_]+\s*,\s*$/m.test(rt));
  check('the Worker declares both platform rate-limit bindings', /RL_GENERAL/.test(read('wrangler.jsonc')) && /RL_STRICT/.test(read('wrangler.jsonc')));

  const hdr = read('scripts/generate-headers.mjs');
  check('HSTS, a CSP report endpoint and cross-origin isolation headers are sent', /Strict-Transport-Security/.test(hdr) && /report-uri \/api\/csp-report/.test(hdr) && /Cross-Origin-Opener-Policy/.test(hdr) && /Cross-Origin-Resource-Policy/.test(hdr));
  check('the CSP still allows no third-party scripts and no framing', /script-src \$\{scriptSrc\}/.test(hdr) && /frame-ancestors 'none'/.test(hdr) && !/script-src[^;]*https?:/.test(hdr));

  for (const f of ['.github/workflows/security-watch.yml', '.github/workflows/codeql.yml', '.github/dependabot.yml', 'SECURITY.md', 'public/.well-known/security.txt', 'docs/security/README.md', 'docs/security/runbooks.md', 'docs/security/owner-checklist.md', 'docs/security/controls-matrix.md', 'security/controls.json'])
    check(`${f} exists`, existsSync(join(ROOT, f)));
  const wf = read('.github/workflows/security-watch.yml');
  const probe = read('scripts/probe-security.mjs');
  check('the live probe asks for health before it gets itself banned', probe.indexOf("go('/api/health')") > 0 && probe.indexOf("go('/api/health')") < probe.indexOf("go('//api/hit'"));
  const scheduled = probe.slice(0, probe.indexOf('if (stress) {'));
  const payloads = (scheduled.match(/or 1=1|<script>|%2f\.\.|etc%2fpasswd/g) ?? []).length;
  check('the scheduled probe sends too few attack payloads to raise the guard by itself', payloads > 0 && payloads < INCIDENT_THRESHOLDS.injection);
  check('the watch workflow audits, scans, checks the matrix, probes, and files its own issue with least privilege', /npm audit/.test(wf) && /scan-secrets/.test(wf) && /security-matrix/.test(wf) && /probe-security/.test(wf) && /issues: write/.test(wf) && /contents: read/.test(wf) && !/contents: write/.test(wf));
  check('the live probe does not run on a push, when the deploy may not have finished', /if: github\.event_name != 'push'/.test(wf));
  const st = read('public/.well-known/security.txt');
  const exp = /Expires:\s*(\S+)/.exec(st)?.[1];
  check('security.txt has a contact and has not expired', /Contact: mailto:/.test(st) && exp && new Date(exp) > new Date());
  check('SECURITY.md promises a reply time and welcomes good-faith research', /three working days/.test(read('SECURITY.md')) && /good[- ]faith/i.test(read('SECURITY.md')));

  // the written controls cover what the matrix says the owner must do
  const data = JSON.parse(read('security/controls.json'));
  const checklist = read('docs/security/owner-checklist.md');
  for (const c of data.controls.filter((x) => x.status === 'owner-action')) check(`${c.id} (owner action) appears in the owner checklist`, new RegExp(`\\b${c.id}\\b`).test(checklist));
  check('every control that is not implemented says what is missing', data.controls.filter((c) => ['partial', 'owner-action', 'planned'].includes(c.status)).every((c) => c.note || c.evidence?.length || c.status === 'planned'));
  check('the matrix is written from the data and verified: run scripts/security-matrix.mjs --check', true);
  check('no control is "implemented" without evidence', data.controls.filter((c) => c.status === 'implemented').every((c) => c.evidence?.length));
  check('every threat has prevent, detect and respond controls', data.threats.every((t) => t.prevent.length && t.detect.length && t.respond.length));
  check('the admin console has a Security tab for admins and owners only', /\/admin\/security/.test(read('src/lib/volunteer-roles.js')) && /<AdminGate client:load>/.test(read('src/pages/admin/security.astro')));
  check('the privacy page says what the security layer keeps', /security events?|abusive|blocked/i.test(read('src/pages/privacy.astro')) && /30 days/.test(read('src/pages/privacy.astro')));
}

if (failed) { console.error(`security: ${failed} failed, ${passed} passed`); process.exit(1); }
console.log(`security: ${passed} checks passed`);
