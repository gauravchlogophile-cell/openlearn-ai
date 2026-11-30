/** The Worker-side half of the security layer: reporting events to the database, opening incidents,
 *  raising the guard automatically, and alerting a person. Everything here runs after the response
 *  has been decided, inside ctx.waitUntil, so no security bookkeeping ever delays a learner.
 *
 *  No Supabase client is bundled: three small fetches to PostgREST, authenticated with the service
 *  role that is already a runtime secret. If any of them fails the request that caused it is
 *  unaffected, and the failure is itself noted (config incident) rather than hidden.
 */
import { diagnose, AUTO_ELEVATE_MINUTES } from './incident.js';
import { MODES } from './policy.js';

type Env = Record<string, any>;

/* The public address and key may exist only at build time on this deployment (the other routes fall back the same
   way). Reading only the runtime environment would silently stop events being stored. */
const publicUrl = (env: Env): string | undefined => env?.PUBLIC_SUPABASE_URL ?? import.meta.env.PUBLIC_SUPABASE_URL;
const publicKey = (env: Env): string | undefined => env?.PUBLIC_SUPABASE_ANON_KEY ?? import.meta.env.PUBLIC_SUPABASE_ANON_KEY;

const rpc = async (env: Env, fn: string, body: unknown, key: string | undefined): Promise<any> => {
  const url = publicUrl(env);
  if (!url || !key) throw new Error('not configured');
  const res = await fetch(`${url}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', apikey: key, authorization: `Bearer ${key}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(4000),
  });
  if (!res.ok) throw new Error(`${fn} ${res.status}`);
  return res.status === 204 ? null : res.json();
};

let modeCache: { mode: string; at: number } = { mode: 'normal', at: 0 };

/** The current security mode, cached for 20 seconds per instance so it is not a database read per request.
 *  An unreachable database leaves the last known mode in force. */
export async function currentMode(env: Env, now = Date.now()): Promise<string> {
  if (now - modeCache.at < 20000) return modeCache.mode;
  const key = publicKey(env);
  try {
    const m = await rpc(env, 'security_mode', {}, key);
    modeCache = { mode: MODES.includes(m) ? m : 'normal', at: now };
  } catch { modeCache = { ...modeCache, at: now - 10000 }; }          // try again in ten seconds
  return modeCache.mode;
}

/** Does the database answer right now? currentMode() deliberately hides a failure (it keeps the last mode), so the
 *  health check asks directly. */
export async function databaseAnswers(env: Env): Promise<boolean> {
  try { await rpc(env, 'security_mode', {}, publicKey(env)); return true; } catch { return false; }
}

let lastFlush = 0;

/** Write buffered events, look at the counts, and open incidents and raise the guard if a threshold was crossed. */
export async function flush(env: Env, events: any[], now = Date.now()): Promise<void> {
  if (!events.length) return;
  const key = env?.SUPABASE_SERVICE_ROLE_KEY;
  if (!key || now - lastFlush < 2000) return;                          // at most one write burst every two seconds
  lastFlush = now;
  try {
    const r = await rpc(env, 'security_record', { p_events: events }, key);
    const incidents = diagnose(r?.counts ?? {}, r?.mode ?? 'normal', new Date(now));
    for (const inc of incidents) {
      const o = await rpc(env, 'security_open_incident', {
        p_class: inc.class, p_severity: inc.severity, p_title: inc.title, p_diagnosis: inc.diagnosis, p_dedupe: inc.dedupe, p_count: r?.counts?.[inc.class] ?? 0,
      }, key);
      if (o?.opened) {
        if (inc.escalate) { await rpc(env, 'security_auto_mode', { p_minutes: AUTO_ELEVATE_MINUTES, p_reason: `Automatic: ${inc.title}` }, key); modeCache.at = 0; }
        await alert(env, inc);
      }
    }
  } catch (e) {
    // The layer could not report. That is worth knowing, and cannot be reported through itself, so it goes to the Worker log.
    console.error('[security] report failed', String((e as Error)?.message ?? e).slice(0, 120));
  }
}

/** A webhook, if the owner has set ALERT_WEBHOOK_URL (a Slack, Discord or email-gateway URL). The message names the
 *  incident and where to look; it carries no client data. */
async function alert(env: Env, inc: { title: string; severity: string; class: string; diagnosis: any }): Promise<void> {
  const hook = env?.ALERT_WEBHOOK_URL;
  if (!hook || !/^https:\/\//.test(hook)) return;
  const text = `Lrnon security (${inc.severity}): ${inc.title}\n${inc.diagnosis?.seen ?? ''}\nOpen https://lrnon.org/admin/security\nRunbook: ${inc.diagnosis?.runbook ?? ''}`;
  try { await fetch(hook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, content: text }), signal: AbortSignal.timeout(4000) }); } catch { /* an alert that cannot be sent is not an outage */ }
}

/** What the health check can honestly say about the layer's own configuration. */
export function configReport(env: Env) {
  return {
    salt: env?.SECURITY_SALT ? 'set' : env?.VERIFY_IP_SALT ? 'shared-with-verify' : 'DEFAULT (weak: set SECURITY_SALT)',
    service_key: env?.SUPABASE_SERVICE_ROLE_KEY ? 'set' : 'MISSING (events cannot be stored)',
    platform_limiter_general: env?.RL_GENERAL?.limit ? 'bound' : 'absent (instance limiter only)',
    platform_limiter_strict: env?.RL_STRICT?.limit ? 'bound' : 'absent (instance limiter only)',
    shared_ban_store: env?.SESSION?.get ? 'bound' : 'absent (bans last on one instance only)',
    alert_webhook: env?.ALERT_WEBHOOK_URL ? 'set' : 'not set (incidents appear in /admin/security only)',
  };
}
