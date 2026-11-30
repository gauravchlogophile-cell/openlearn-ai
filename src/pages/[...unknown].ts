import type { APIRoute } from 'astro';
import { workerEnv } from '../lib/worker-env';

export const prerender = false;

/** Every address that is not a page or a file.
 *
 *  This route exists so the security layer can SEE them. Without it the adapter answered an
 *  unknown address with the ready-made "page not found" without running the middleware, so a
 *  scanner could ask for /.env or /wp-login.php all day without a single strike or record
 *  (found by the security test of 30 November 2026). It changes nothing for a person: the
 *  same "page not found" page, with a 404.
 */
export const ALL: APIRoute = async ({ request }) => {
  const assets = (await workerEnv()).ASSETS;
  const headers = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' };
  if (assets) {
    try {
      const page = await assets.fetch(new URL('/404', request.url));
      if (page.ok) {
        const h = new Headers(page.headers);
        h.set('cache-control', 'no-store');
        return new Response(request.method === 'HEAD' ? null : page.body, { status: 404, headers: h });
      }
    } catch { /* fall through to the plain answer */ }
  }
  return new Response('Not found', { status: 404, headers });
};
