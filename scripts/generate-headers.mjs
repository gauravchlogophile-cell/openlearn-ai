#!/usr/bin/env node
/** Generates dist/client/_headers with a hash-based CSP (Phase 8 §3 A03).
 *  dist/client is what Cloudflare serves as static files; the adapter's own _headers there (one cache
 *  line for /_astro/*, repeated below) is replaced.
 *  Scans every built HTML file for inline scripts (Astro's island hydration
 *  bootstrap), hashes them, and allows exactly those — nothing else inline.
 *  Runs as the final build step so hashes always match the shipped HTML. */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIST = fileURLToPath(new URL('../dist/client', import.meta.url));

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (p.endsWith('.html')) out.push(p);
  }
  return out;
}

const hashes = new Set();
const inlineRe = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g;
for (const file of walk(DIST)) {
  const html = readFileSync(file, 'utf8');
  /* This walk already reads every page, so it is also where a damaged one is caught: a NUL or a
     replacement character means a renderer split a letter in two. Better no deploy than broken words. */
  if (/[\u0000\uFFFD]/.test(html)) throw new Error(`damaged text (NUL or U+FFFD) in ${file}`);
  for (const m of html.matchAll(inlineRe)) {
    if (m[1].trim() === '') continue;
    hashes.add("'sha256-" + createHash('sha256').update(m[1]).digest('base64') + "'");
  }
}

const scriptSrc = ["'self'", ...hashes].join(' ');
const headers = `/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=(), magnetometer=(), gyroscope=(), accelerometer=(), interest-cohort=()
  X-Frame-Options: DENY
  Strict-Transport-Security: max-age=15552000
  Cross-Origin-Opener-Policy: same-origin-allow-popups
  Cross-Origin-Resource-Policy: same-origin
  X-Permitted-Cross-Domain-Policies: none
  X-DNS-Prefetch-Control: off
  Content-Security-Policy: default-src 'self'; script-src ${scriptSrc}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://*.supabase.co; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; upgrade-insecure-requests; report-uri /api/csp-report

/_astro/*
  Cache-Control: public, max-age=31536000, immutable

/icons/*
  Cache-Control: public, max-age=604800

/sky/*
  Cache-Control: public, max-age=86400, stale-while-revalidate=604800

/buddy/*
  Cache-Control: public, max-age=3600, stale-while-revalidate=86400

/buddy-index.json
  Cache-Control: public, max-age=3600, stale-while-revalidate=86400
`;
writeFileSync(join(DIST, '_headers'), headers);
console.log(`_headers written: script-src 'self' + ${hashes.size} inline hash(es).`);
