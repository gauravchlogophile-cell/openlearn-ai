#!/usr/bin/env node
/** Looks for secrets in every file git tracks, and fails if it finds one.
 *
 *  Not a replacement for GitHub's own secret scanning and push protection (which stop a secret BEFORE
 *  it is pushed, and are a setting only the repository owner can switch on: docs/security/owner-checklist.md).
 *  This is the second net, run in CI on every push and on a schedule, with no external service.
 *
 *  A Supabase anon key is a public JWT by design and is allowed; a JWT whose role is service_role is not.
 *  A line containing "scan-allow" is skipped, for the few fake examples in tests.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const files = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
const SKIP = /(^|\/)(package-lock\.json|node_modules\/)|\.(png|jpg|jpeg|webp|webm|woff2?|ico|svg|mp3|m4a|pdf|zip)$|^public\/i18n\//;

const RULES = [
  { name: 'private key block', re: /-----BEGIN (RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/ },
  { name: 'AWS access key id', re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { name: 'GitHub token', re: /\b(ghp|gho|ghu|ghs|ghr)_[0-9A-Za-z]{36,}\b|\bgithub_pat_[0-9A-Za-z_]{40,}\b/ },
  { name: 'Slack token', re: /\bxox[abprs]-[0-9A-Za-z-]{10,}\b/ },
  { name: 'Anthropic or OpenAI style key', re: /\bsk-(ant-)?[A-Za-z0-9_-]{24,}\b/ },
  { name: 'Supabase access token', re: /\bsbp_[0-9a-f]{40}\b/ },
  { name: 'Stripe live key', re: /\b(sk|rk)_live_[0-9A-Za-z]{20,}\b/ },
  { name: 'webhook URL with a secret path', re: /https:\/\/(hooks\.slack\.com\/services|discord(app)?\.com\/api\/webhooks)\/[\w/-]{20,}/ },
];
const JWT = /\beyJ[A-Za-z0-9_-]{10,}\.([A-Za-z0-9_-]{10,})\.[A-Za-z0-9_-]{10,}\b/g;

let found = 0;
for (const f of files) {
  if (SKIP.test(f)) continue;
  let text;
  try { if (statSync(join(ROOT, f)).size > 2_000_000) continue; text = readFileSync(join(ROOT, f), 'utf8'); } catch { continue; }
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    if (/scan-allow/.test(line)) return;
    for (const r of RULES) if (r.re.test(line)) { found++; console.error(`  ${f}:${i + 1}: looks like a ${r.name}`); }
    for (const m of line.matchAll(JWT)) {
      try {
        const payload = JSON.parse(Buffer.from(m[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
        if (payload.role === 'service_role') { found++; console.error(`  ${f}:${i + 1}: a Supabase service-role key`); }
      } catch { /* not a JWT after all */ }
    }
  });
}
if (found) { console.error(`\nsecret scan: ${found} possible secret(s). Rotate anything real, then remove it from history: docs/security/runbooks.md#secret`); process.exit(1); }
console.log(`secret scan: ${files.length} tracked files, nothing found`);
