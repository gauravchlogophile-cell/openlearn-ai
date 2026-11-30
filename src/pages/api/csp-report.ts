import type { APIRoute } from 'astro';

export const prerender = false;

/**
 * POST /api/csp-report: browsers tell us when the Content-Security-Policy blocked something.
 *
 * Lrnon's policy allows scripts only from itself, so a block means one of two things: an attempt to
 * inject a script (which the policy stopped), or a change of ours that added something the policy does
 * not allow (a bug). Either deserves to be known about within minutes, so each report becomes a
 * security event of class "csp", and enough of them open an incident with a diagnosis.
 *
 * What is kept: the directive that was violated and the HOST of the blocked resource. Not the page's
 * query string, not the sample of script text a browser may include, not the address of the reader.
 * Browser extensions cause a trickle of harmless reports; they are recognised and ignored.
 */
const NOISE = /^(chrome-extension|moz-extension|safari-extension|safari-web-extension|webkit-masked-url|about|data):/i;
/* Cloudflare adds its analytics script to pages at the edge when "Web Analytics" is on; the policy blocks it on
   purpose (no third-party scripts). Reporting it would raise a false alarm on nearly every visit. The cure is to
   switch the setting off (docs/security/owner-checklist.md). */
const EXPECTED = /^https:\/\/static\.cloudflareinsights\.com\//i;

export const POST: APIRoute = async ({ request, locals }) => {
  const done = () => new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
  try {
    const raw = await request.text();
    if (raw.length > 16384) return done();
    const j = JSON.parse(raw);
    const list = Array.isArray(j) ? j.map((r) => r?.body ?? r) : [j?.['csp-report'] ?? j];
    for (const r of list.slice(0, 5)) {
      const blocked = String(r?.['blocked-uri'] ?? r?.blockedURL ?? r?.blockedUri ?? '');
      if (NOISE.test(blocked) || EXPECTED.test(blocked)) continue;
      const directive = String(r?.['violated-directive'] ?? r?.effectiveDirective ?? r?.['effective-directive'] ?? '').split(' ')[0].slice(0, 30);
      let host = blocked || 'inline';
      try { host = new URL(blocked).host || blocked.slice(0, 30); } catch { /* inline, eval, or a keyword */ }
      let page = '';
      try { page = new URL(String(r?.['document-uri'] ?? r?.documentURL ?? '')).pathname; } catch { /* unknown page */ }
      (locals as any).security?.record?.({ class: 'csp', severity: /^(inline|eval|data)$/.test(host) ? 'medium' : 'high', rule: directive || 'csp', route: page || '/api/csp-report', detail: { blocked: host } });
    }
  } catch { /* a malformed report is not worth a response */ }
  return done();
};

export const GET: APIRoute = () => new Response(JSON.stringify({ error: 'method_not_allowed' }), { status: 405, headers: { 'content-type': 'application/json' } });
