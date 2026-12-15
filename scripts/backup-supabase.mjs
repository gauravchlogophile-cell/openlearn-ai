#!/usr/bin/env node
/** A local copy of everything in Lrnon's database, for when the plan has no automatic backups (the Free plan has none).
 *
 *    $env:SUPABASE_SERVICE_ROLE_KEY = (Get-Clipboard)     # copy the service_role key from the Supabase dashboard first
 *    node scripts/backup-supabase.mjs
 *
 *  It reads every table in the public schema and every account, and writes them as JSON files into a new folder under
 *  your home directory (lrnon-backups). It only reads: nothing in the database is changed. The key is used here and
 *  never printed or saved.
 *
 *  THE FILES CONTAIN PERSONAL DATA (accounts, guardians' email addresses, learners' written answers). Keep them private:
 *  never commit them, never upload them to a public place. The script refuses to write inside the repository.
 *
 *  Restoring from these files is manual work. Their value is that the data exists somewhere, which a Free project
 *  otherwise cannot promise. Take one before any change to the database, and about weekly.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const base = (process.env.SUPABASE_URL ?? 'https://ertmoznjrjrveidnhonj.supabase.co').replace(/\/$/, '');
const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-');
const out = path.resolve(process.env.LRNON_BACKUP_DIR ?? path.join(os.homedir(), 'lrnon-backups', `lrnon-${stamp}`));
const PAGE = 1000;

const refuse = (msg) => { console.error(msg); process.exitCode = 2; };
const refusal = !key ? 'Set SUPABASE_SERVICE_ROLE_KEY first (copy it from the Supabase dashboard, then: $env:SUPABASE_SERVICE_ROLE_KEY = (Get-Clipboard)).'
  : (out === root || out.startsWith(root + path.sep)) ? 'Refusing to write personal data inside the repository. Choose another folder with LRNON_BACKUP_DIR.' : '';

const headers = { apikey: key, authorization: `Bearer ${key}`, accept: 'application/json' };
const get = async (url, extra = {}) => {
  const r = await fetch(url, { headers: { ...headers, ...extra }, signal: AbortSignal.timeout(60000) });
  if (!r.ok) throw new Error(`${r.status} for ${url.replace(base, '')}`);
  return r;
};

/** A table name becomes part of a file name, and it comes from the network: only letters, digits and underscores. */
const plainName = (n) => /^[a-z_][a-z0-9_]{0,62}$/i.test(String(n));

/** The tables: ask the database, and if it will not say, read them from the migrations in this repository. */
async function tableNames() {
  try {
    const spec = await (await get(`${base}/rest/v1/`)).json();
    const names = Object.keys(spec.definitions ?? {}).filter(plainName);
    if (names.length) return names.sort();
  } catch { /* falls through */ }
  const dir = path.join(root, 'supabase', 'migrations');
  const names = new Set();
  for (const f of fs.readdirSync(dir)) for (const m of fs.readFileSync(path.join(dir, f), 'utf8').matchAll(/create table (?:if not exists )?(?:public\.)?([a-z_]+)\s*\(/gi)) names.add(m[1]);
  return [...names].sort();
}

async function readTable(name) {
  const rows = []; let total = null;
  for (let from = 0; ; from += PAGE) {
    const r = await get(`${base}/rest/v1/${encodeURIComponent(name)}?select=*`, { 'range-unit': 'items', range: `${from}-${from + PAGE - 1}`, prefer: 'count=exact' });
    const part = await r.json();
    total ??= Number(String(r.headers.get('content-range') ?? '').split('/')[1]);
    rows.push(...part);
    if (part.length < PAGE) break;
  }
  return { rows, total: Number.isFinite(total) ? total : null };
}

async function readUsers() {
  const users = [];
  for (let page = 1; ; page++) {
    const j = await (await get(`${base}/auth/v1/admin/users?page=${page}&per_page=200`)).json();
    const part = j.users ?? [];
    users.push(...part);
    if (part.length < 200) break;
  }
  return users;
}

async function main() {
fs.mkdirSync(out, { recursive: true });
const manifest = { taken_at: new Date().toISOString(), project: base, tables: {}, problems: [] };
for (const name of await tableNames()) {
  try {
    const { rows, total } = await readTable(name);
    fs.writeFileSync(path.join(out, `public.${name}.json`), JSON.stringify(rows));
    manifest.tables[name] = rows.length;
    if (total !== null && total !== rows.length) manifest.problems.push(`${name}: read ${rows.length} rows but the database reports ${total}`);
  } catch (e) { manifest.problems.push(`${name}: ${e.message}`); }
}
try {
  const users = await readUsers();
  fs.writeFileSync(path.join(out, 'auth.users.json'), JSON.stringify(users));
  manifest.tables['auth.users'] = users.length;
} catch (e) { manifest.problems.push(`auth.users: ${e.message}`); }

fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2));
fs.writeFileSync(path.join(out, 'READ-ME.txt'), 'Lrnon database copy. Contains personal data: keep it private, never commit or publish it.\nSee scripts/backup-supabase.mjs for what is in it.\n');
const count = Object.values(manifest.tables).reduce((a, b) => a + b, 0);
console.log(`Saved ${Object.keys(manifest.tables).length} tables, ${count} rows, to ${out}`);
if (manifest.problems.length) { console.error('Problems:\n  ' + manifest.problems.join('\n  ')); process.exitCode = 1; }
}

/* process.exitCode, not process.exit(): exiting at once can cut a message short when output goes to a pipe. */
if (refusal) refuse(refusal);
else await main();
