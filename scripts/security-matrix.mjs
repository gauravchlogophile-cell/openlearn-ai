#!/usr/bin/env node
/** Holds the security controls matrix to the repository.
 *
 *    node scripts/security-matrix.mjs          check the evidence and write docs/security/controls-matrix.md
 *    node scripts/security-matrix.mjs --check  check the evidence and fail if the written matrix is out of date
 *
 *  A control marked "implemented" must point at evidence this script can find: a file that
 *  exists and contains a pattern, or a directory in which a forbidden pattern is absent. A control
 *  that cannot show its evidence fails the build, so the matrix cannot say something the code does
 *  not do. "owner-action", "partial", "planned" and "platform" are allowed to be honest about what is
 *  not in the repository, but if they cite evidence, that evidence is checked too.
 */
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const data = JSON.parse(readFileSync(join(ROOT, 'security/controls.json'), 'utf8'));
const STATUSES = ['implemented', 'platform', 'owner-action', 'partial', 'planned'];
const KINDS = ['preventive', 'detective', 'responsive', 'governance'];
const errors = [];
const slash = (p) => p.split('\\').join('/');

const walk = (dir, exts) => {
  const full = join(ROOT, dir);
  if (!existsSync(full)) return [];
  const out = [];
  for (const n of readdirSync(full)) {
    const p = join(dir, n);
    if (statSync(join(ROOT, p)).isDirectory()) out.push(...walk(p, exts));
    else if (!exts || exts.some((e) => p.endsWith(e))) out.push(p);
  }
  return out;
};

const ids = new Set();
for (const c of data.controls) {
  if (ids.has(c.id)) errors.push(`${c.id}: duplicate id`);
  ids.add(c.id);
  if (!STATUSES.includes(c.status)) errors.push(`${c.id}: status "${c.status}" is not one of ${STATUSES.join(', ')}`);
  if (!KINDS.includes(c.kind)) errors.push(`${c.id}: kind "${c.kind}" is not one of ${KINDS.join(', ')}`);
  for (const k of ['title', 'what', 'domain', 'layer']) if (!c[k]) errors.push(`${c.id}: missing ${k}`);
  if (c.status === 'implemented' && !(c.evidence?.length)) errors.push(`${c.id}: marked implemented with no evidence`);
  if (['owner-action', 'partial'].includes(c.status) && !c.evidence?.length && !c.note) errors.push(`${c.id}: ${c.status} needs a note or evidence saying what is missing`);
  for (const ev of c.evidence ?? []) {
    try {
      if (ev.file) {
        const f = join(ROOT, ev.file);
        if (!existsSync(f)) { errors.push(`${c.id}: evidence file ${ev.file} does not exist`); continue; }
        if (!new RegExp(ev.pattern, 'm').test(readFileSync(f, 'utf8'))) errors.push(`${c.id}: ${ev.file} does not contain /${ev.pattern}/`);
      } else if (ev.absent) {
        const re = new RegExp(ev.absent);
        const hits = walk(ev.dir, ev.ext).filter((p) => !/test|\.d\.ts$/.test(p) && re.test(readFileSync(join(ROOT, p), 'utf8')));
        if (hits.length) errors.push(`${c.id}: /${ev.absent}/ must be absent from ${ev.dir}/ but appears in ${hits.slice(0, 3).join(', ')}`);
      } else errors.push(`${c.id}: an evidence entry needs "file" or "absent"`);
    } catch (e) { errors.push(`${c.id}: bad evidence pattern (${e.message})`); }
  }
}
for (const t of data.threats) {
  for (const k of ['prevent', 'detect', 'respond']) {
    if (!t[k]?.length) errors.push(`${t.id}: no ${k} control`);
    for (const id of t[k] ?? []) if (!ids.has(id)) errors.push(`${t.id}: ${k} cites ${id}, which is not a control`);
  }
  if (!['low', 'medium', 'high'].includes(t.residual)) errors.push(`${t.id}: residual must be low, medium or high`);
}

/* ---------------------------------------------------------------- the written matrix */
const byId = Object.fromEntries(data.controls.map((c) => [c.id, c]));
const label = { implemented: 'Implemented', platform: 'Platform', 'owner-action': 'Owner action', partial: 'Partial', planned: 'Planned' };
const count = (s) => data.controls.filter((c) => c.status === s).length;
const total = data.controls.length;
const domains = [...new Set(data.controls.map((c) => c.domain))];

let md = `# Security controls matrix

Generated from \`security/controls.json\` by \`scripts/security-matrix.mjs\`. Do not edit by hand: change the data, run
\`node scripts/security-matrix.mjs\`, and commit both. The build fails if they disagree, and fails if a control marked
"Implemented" cannot show its evidence in the repository.

**${total} controls.** ${count('implemented')} implemented and checked, ${count('platform')} provided by the platform,
${count('partial')} partial, ${count('owner-action')} waiting on a setting only the account owner can change, ${count('planned')} planned.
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
`;
for (const t of data.threats) {
  const cell = (list) => list.map((id) => `${id}${byId[id]?.status === 'owner-action' ? '*' : ''}`).join(', ');
  md += `| ${t.id} ${t.threat} | ${cell(t.prevent)} | ${cell(t.detect)} | ${cell(t.respond)} | **${t.residual}**${t.note ? `: ${t.note}` : ''} |\n`;
}
md += `\n\\* depends on an owner action that is not yet confirmed.\n`;

md += `\n## Controls by domain\n`;
for (const d of domains) {
  md += `\n### ${d}\n\n| ID | Control | Kind | Layer | Status | OWASP | NIST | ASVS |\n|---|---|---|---|---|---|---|---|\n`;
  for (const c of data.controls.filter((x) => x.domain === d)) {
    md += `| ${c.id} | **${c.title}.** ${c.what}${c.note ? ` _${c.note}_` : ''} | ${c.kind} | ${c.layer} | ${label[c.status]} | ${c.maps?.owasp ?? ''} | ${c.maps?.nist ?? ''} | ${c.maps?.asvs ?? ''} |\n`;
  }
}
md += `\n## Coverage by layer of defence\n\n| Layer | Controls |\n|---|---|\n`;
for (const k of KINDS) md += `| ${k[0].toUpperCase() + k.slice(1)} | ${data.controls.filter((c) => c.kind === k).map((c) => c.id).join(', ')} |\n`;
md += `\n## Evidence\n\nFor each implemented control, the file and the pattern that was found:\n\n`;
for (const c of data.controls.filter((x) => x.status === 'implemented')) {
  md += `- **${c.id}**: ${(c.evidence ?? []).map((e) => (e.file ? `\`${e.file}\` has \`${e.pattern}\`` : `\`${e.dir}/\` has no \`${e.absent}\``)).join('; ')}\n`;
}

const out = join(ROOT, 'docs/security/controls-matrix.md');
const norm = (s) => s.replace(/\r\n/g, '\n').trim();
if (process.argv.includes('--check')) {
  if (!existsSync(out) || norm(readFileSync(out, 'utf8')) !== norm(md)) errors.push('docs/security/controls-matrix.md is out of date: run node scripts/security-matrix.mjs and commit it');
} else {
  writeFileSync(out, md);
}

if (errors.length) { console.error(`security matrix: ${errors.length} problem(s)\n  ` + errors.join('\n  ')); process.exit(1); }
console.log(`security matrix: ${total} controls (${count('implemented')} implemented and verified, ${count('platform')} platform, ${count('partial')} partial, ${count('owner-action')} owner action, ${count('planned')} planned); ${data.threats.length} threats covered`);
