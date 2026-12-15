import type { APIRoute } from 'astro';
import { configReport, currentMode, databaseAnswers } from '../../lib/security/runtime';
import { workerEnv } from '../../lib/worker-env';

export const prerender = false;

/**
 * GET /api/health: whether the site and its security layer are working, and what is degraded.
 *
 * Called every six hours by .github/workflows/security-watch.yml, so a layer that quietly stopped
 * working (a missing secret, an absent binding, an unreachable database) is found by a machine,
 * not by the next attack. It answers with names and states only: no keys, no values, no addresses.
 *
 * It is deliberately boring and cheap: one tiny database call, with a short timeout. It never
 * returns more than "ok" or "degraded" to a caller who is not looking at the detail, and is
 * rate-limited by the same middleware as everything else.
 */
export const GET: APIRoute = async ({ request }) => {
  const env = await workerEnv();
  const cfg = configReport(env);
  let db = 'unknown';
  let securityMode = 'unknown';
  try {
    const t = Date.now();
    if (!(await databaseAnswers(env))) throw new Error('no answer');
    securityMode = await currentMode(env);
    db = `reachable (${Date.now() - t} ms)`;
  } catch { db = 'UNREACHABLE'; }

  const degraded = Object.values(cfg).some((v) => /MISSING|DEFAULT/.test(String(v))) || db === 'UNREACHABLE';
  /* Anyone may ask whether the site is well. Only a caller holding HEALTH_TOKEN (a Worker secret, also kept as a
     GitHub secret for the watch workflow) is told WHICH layer is weak: a public list of "salt: default" would be a
     map of where to push. */
  const token = env?.HEALTH_TOKEN;
  const detailed = Boolean(token) && request.headers.get('authorization') === `Bearer ${token}`;
  return new Response(JSON.stringify({
    ok: !degraded,
    status: degraded ? 'degraded' : 'ok',
    ...(detailed ? { build: env?.CF_VERSION?.id ? String(env.CF_VERSION.id).slice(0, 8) : 'unknown', security_mode: securityMode, database: db, layers: cfg } : {}),
  }), { status: 200, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
};
