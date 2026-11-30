#!/usr/bin/env node
/** Proves a visual change did not change content or links.
 *
 *    node scripts/snapshot-content.mjs save <file.json>     record every built page's words and links
 *    node scripts/snapshot-content.mjs compare <file.json>  compare the current build with a recording
 *
 *  For every HTML page under dist/client/ it records the visible text (scripts, styles and
 *  attributes removed, whitespace collapsed) and every href, src and form action. A
 *  redesign changes class names, CSS and layout, none of which appear here, so a
 *  clean comparison means the words and the links are exactly as they were.
 *
 *  Hashed build file names (/_astro/Name.abc123.js) are normalised, since they change with
 *  any code change and are not links a reader follows.
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIST = fileURLToPath(new URL('../dist/client', import.meta.url));
const walk = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : p.endsWith('.html') ? [p] : []; });

function decode(s) {
  return s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(+n));
}
function snap(html) {
  const links = [...html.matchAll(/\s(?:href|src|action)="([^"]*)"/g)].map((m) => m[1].replace(/(\/_astro\/[^."]+)\.[A-Za-z0-9_-]{6,}\.(js|css)/, '$1.$2').replace(/&amp;|&#38;/g, '&')).filter((l) => !/^data:/.test(l)).sort();
  let t = html.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<astro-island[^>]*props="[^"]*"/g, '<astro-island').replace(/<[^>]+>/g, ' ');
  t = decode(t).replace(/\s+/g, ' ').trim();
  return { links, text: t };
}

const [, , cmd, file] = process.argv;
if (!file || !['save', 'compare'].includes(cmd)) { console.error('usage: snapshot-content.mjs save|compare <file.json>'); process.exit(2); }

const now = {};
for (const f of walk(DIST)) now[relative(DIST, f).split('\\').join('/')] = snap(readFileSync(f, 'utf8'));

if (cmd === 'save') {
  writeFileSync(file, JSON.stringify(now));
  console.log(`recorded ${Object.keys(now).length} pages`);
  process.exit(0);
}

const then = JSON.parse(readFileSync(file, 'utf8'));
const allowed = (process.env.ALLOW_TEXT ?? '').split('|').filter(Boolean);
let bad = 0;
const say = (m) => { bad++; if (bad <= 40) console.error('  ' + m); };
for (const p of Object.keys(then)) {
  if (!now[p]) { say(`page missing: ${p}`); continue; }
  const a = then[p], b = now[p];
  // Style, script and font files are how a page is drawn, not places a reader goes; they change with any redesign.
  const asset = (l) => /\.(css|js|woff2)(\?.*)?$/.test(l);
  const missing = a.links.filter((l) => !asset(l) && !b.links.includes(l));
  const added = b.links.filter((l) => !asset(l) && !a.links.includes(l));
  if (missing.length) say(`${p}: link(s) gone: ${[...new Set(missing)].slice(0, 4).join(', ')}`);
  if (added.length) say(`${p}: link(s) added: ${[...new Set(added)].slice(0, 4).join(', ')}`);
  let tb = b.text;
  for (const s of allowed) tb = tb.split(s).join('').replace(/\s+/g, ' ').trim();
  if (a.text !== tb) {
    // find the first difference to show where
    let i = 0; while (i < a.text.length && a.text[i] === tb[i]) i++;
    say(`${p}: text differs near "${a.text.slice(Math.max(0, i - 30), i + 40)}" -> "${tb.slice(Math.max(0, i - 30), i + 40)}"`);
  }
}
for (const p of Object.keys(now)) if (!then[p]) say(`new page: ${p}`);
if (bad) { console.error(`\nsnapshot: ${bad} difference(s)`); process.exit(1); }
console.log(`snapshot: ${Object.keys(then).length} pages, words and links identical`);
