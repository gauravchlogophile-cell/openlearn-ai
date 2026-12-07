#!/usr/bin/env node
/** Tests scripts/backup-supabase.mjs against a pretend Supabase running on this computer: no real key, no real data.
 *  The point is that a backup which quietly skips rows is worse than none. */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const script = path.join(root, 'scripts', 'backup-supabase.mjs');
const big = Array.from({ length: 2300 }, (_, i) => ({ id: i + 1 }));
const tables = { alpha: [{ a: 1 }, { a: 2 }], bigtable: big, empty: [] };
const users = Array.from({ length: 450 }, (_, i) => ({ id: 'u' + i, email: `u${i}@example.invalid` }));
let keyedRequests = 0;
let lie = false; // when true the database reports more rows than it returns

const srv = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (req.headers.apikey === 'test-key' && req.headers.authorization === 'Bearer test-key') keyedRequests++;
  const send = (code, body, extra = {}) => { res.writeHead(code, { 'content-type': 'application/json', ...extra }); res.end(JSON.stringify(body)); };
  if (u.pathname === '/rest/v1/') return send(200, { definitions: { alpha: {}, bigtable: {}, empty: {}, '../escape': {}, 'a/b': {} } });
  const t = u.pathname.match(/^\/rest\/v1\/(\w+)$/)?.[1];
  if (t && tables[t]) {
    const [a, b] = (req.headers.range ?? '0-999').split('-').map(Number);
    const part = tables[t].slice(a, b + 1);
    return send(200, part, { 'content-range': `${a}-${a + part.length - 1}/${tables[t].length + (lie && t === 'alpha' ? 5 : 0)}` });
  }
  if (u.pathname === '/auth/v1/admin/users') { const p = Number(u.searchParams.get('page')), n = Number(u.searchParams.get('per_page')); return send(200, { users: users.slice((p - 1) * n, p * n) }); }
  send(404, {});
}).listen(0, '127.0.0.1');
await new Promise((r) => srv.once('listening', r));
const port = srv.address().port;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lrnon-backup-test-'));

const run = (env) => new Promise((res) => {
  const c = spawn(process.execPath, [script], { env: { ...process.env, ...env } });
  let o = '', e = '';
  c.stdout.on('data', (d) => (o += d)); c.stderr.on('data', (d) => (e += d));
  c.on('close', (status) => res({ status, stdout: o, stderr: e }));
});
const target = { SUPABASE_URL: `http://127.0.0.1:${port}`, SUPABASE_SERVICE_ROLE_KEY: 'test-key', LRNON_BACKUP_DIR: dir };
let failed = 0;
const check = (c, msg) => { if (!c) { failed++; console.log('FAIL ' + msg); } };

let r = await run(target);
const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
check(r.status === 0, 'a good run exits 0');
check(m.tables.bigtable === 2300 && m.tables.alpha === 2 && m.tables.empty === 0 && m.tables['auth.users'] === 450, 'every row of every table, and every account across pages, is saved');
check(JSON.parse(fs.readFileSync(path.join(dir, 'public.bigtable.json'), 'utf8')).length === 2300, 'the file holds all 2300 rows');
check(m.problems.length === 0, 'a good run reports no problems');
check(!fs.readdirSync(dir).some((f) => /escape|a\/b/.test(f)) && !fs.existsSync(path.join(path.dirname(dir), 'escape.json')) && Object.keys(m.tables).length === 4, 'a table name that is not a plain name is ignored, not turned into a path');
check(![r.stdout, r.stderr, JSON.stringify(m)].some((t) => t.includes('test-key')), 'the key is never printed or saved');
check(keyedRequests > 5, 'the key is sent as both headers');

lie = true;
r = await run({ ...target, LRNON_BACKUP_DIR: path.join(dir, 'second') });
check(r.status === 1 && /alpha: read 2 rows but the database reports 7/.test(r.stderr), 'a table that comes back short is reported, and the run fails');
lie = false;

r = await run({ ...target, SUPABASE_SERVICE_ROLE_KEY: '' });
check(r.status === 2, 'it refuses to run without a key');
r = await run({ ...target, LRNON_BACKUP_DIR: path.join(root, 'backup-test-should-not-exist') });
check(r.status === 2 && !fs.existsSync(path.join(root, 'backup-test-should-not-exist')), 'it refuses to write inside the repository');

srv.close();
fs.rmSync(dir, { recursive: true, force: true });
if (failed) { console.log(`${failed} backup check(s) failed`); process.exit(1); }
console.log('backup script: all assertions passed ✓');
