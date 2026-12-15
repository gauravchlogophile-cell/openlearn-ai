import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import controls from '../../security/controls.json';

/** /admin/security: the live view of the security layer.
 *
 *  Reads one function (admin_security_overview) that refuses anyone who is not an admin or an owner; the
 *  page is a courtesy, the database is the lock. What it shows holds no personal data by design: classes, routes,
 *  countries and counts. Acting from here (acknowledge, change the mode) goes through functions that re-check the
 *  caller and write to the audit log.
 *
 *  The controls summary is compiled in from security/controls.json (the same file the matrix is written from),
 *  so the "waiting on you" list cannot drift from the matrix.
 */
type Overview = {
  hours: number;
  mode: { mode: 'normal' | 'elevated' | 'lockdown'; until: string | null; reason: string | null; set_at: string };
  by_class: { class: string; events: number; clients: number }[];
  by_route: { route: string; events: number }[];
  by_country: { country: string; events: number }[];
  by_hour: { hour: string; events: number }[];
  incidents: { id: number; opened_at: string; last_seen: string; class: string; severity: string; status: string; title: string; diagnosis: any; event_count: number; note: string | null }[];
  recent: { at: string; class: string; severity: string; route: string; method: string; country: string; rule: string; count: number }[];
};

const fmt = (s?: string | null) => (s ? new Date(s).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '');
const SEV: Record<string, string> = { critical: 'var(--c-alert)', high: 'var(--c-alert)', medium: 'var(--c-reward)', low: 'var(--c-ink-soft)', info: 'var(--c-ink-soft)' };
const th: React.CSSProperties = { textAlign: 'left', padding: 'var(--sp-2) var(--sp-3)', fontSize: 'var(--fs-100)', color: 'var(--c-ink-soft)', borderBottom: '1px solid var(--c-border)' };
const td: React.CSSProperties = { padding: 'var(--sp-2) var(--sp-3)', borderTop: '1px solid var(--c-border)', verticalAlign: 'top' };

export default function AdminSecurity() {
  const [hours, setHours] = useState(24);
  const [d, setD] = useState<Overview | null>(null);
  const [owner, setOwner] = useState(false);
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await supabase().rpc('admin_security_overview', { p_hours: hours });
    if (error) { setErr(error.message.replace(/^admin_security_overview: /, '')); return; }
    setErr(''); setD(data as Overview);
  }, [hours]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { supabase().rpc('is_owner').then(({ data }) => setOwner(Boolean(data))); }, []);
  useEffect(() => { const t = setInterval(load, 30000); return () => clearInterval(t); }, [load]);

  async function setMode(mode: string, minutes: number) {
    setBusy(true); setErr(''); setOk('');
    const { error } = await supabase().rpc('security_set_mode', { p_mode: mode, p_minutes: minutes, p_reason: reason.trim() });
    setBusy(false);
    if (error) { setErr(error.message.replace(/^security_set_mode: /, '')); return; }
    setOk(mode === 'normal' ? 'Back to normal.' : `Mode is now ${mode}${minutes ? ` for ${minutes} minutes` : ''}. It lowers itself.`);
    setReason(''); load();
  }
  async function mark(id: number, status: string) {
    setBusy(true); setErr(''); setOk('');
    const { error } = await supabase().rpc('security_incident_update', { p_id: id, p_status: status, p_note: reason.trim() || null });
    setBusy(false);
    if (error) { setErr(error.message.replace(/^security_incident_update: /, '')); return; }
    setOk(status === 'resolved' ? 'Resolved.' : 'Acknowledged.'); setReason(''); load();
  }

  const list = (controls as any).controls as { id: string; title: string; status: string; note?: string; what: string }[];
  const count = (s: string) => list.filter((c) => c.status === s).length;
  const waiting = list.filter((c) => c.status === 'owner-action');
  const max = Math.max(1, ...(d?.by_hour ?? []).map((h) => h.events));

  return (
    <div style={{ display: 'grid', gap: 'var(--sp-6)' }}>
      {err && <p className="note note--try" role="alert">{err}</p>}
      {ok && <p className="note note--ok" role="status">{ok}</p>}

      <section aria-label="Mode" className="card">
        <h2 style={{ marginTop: 0, fontSize: 'var(--fs-400)' }}>
          Mode: <span style={{ color: d?.mode.mode === 'normal' ? 'var(--c-progress)' : 'var(--c-alert)' }}>{d ? d.mode.mode : '…'}</span>
        </h2>
        <p style={{ color: 'var(--c-ink-soft)', marginTop: 0 }}>
          {d?.mode.mode === 'normal' && 'Normal limits. The guard raises itself to elevated for 30 minutes on a serious incident, and lowers itself.'}
          {d?.mode.mode === 'elevated' && `Every limit is halved and strike windows doubled${d.mode.until ? ` until ${fmt(d.mode.until)}` : ''}. ${d.mode.reason ?? ''}`}
          {d?.mode.mode === 'lockdown' && `The API is paused except health and admin${d.mode.until ? ` until ${fmt(d.mode.until)}` : ''}. Lessons can still be read. ${d.mode.reason ?? ''}`}
        </p>
        <label htmlFor="sec-why" style={{ fontWeight: 600 }}>Reason or note (recorded with your name)</label>
        <input id="sec-why" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} style={{ width: '100%', margin: 'var(--sp-2) 0 var(--sp-3)' }} />
        <div style={{ display: 'flex', gap: 'var(--sp-2)', flexWrap: 'wrap' }}>
          <button type="button" className="btn btn--ghost" disabled={busy || !reason.trim()} onClick={() => setMode('normal', 0)}>Back to normal</button>
          <button type="button" className="btn" disabled={busy || !reason.trim()} onClick={() => setMode('elevated', 60)}>Elevate for 1 hour</button>
          <button type="button" className="btn btn--ghost" disabled={busy || !reason.trim() || !owner} onClick={() => confirm('Lockdown pauses the whole API, including for real learners. Lessons stay readable. Continue?') && setMode('lockdown', 60)}
            title={owner ? '' : 'Only an owner can lock the site down'}>Lock down for 1 hour (owner)</button>
        </div>
      </section>

      <div role="group" aria-label="Period" style={{ display: 'flex', gap: 'var(--sp-2)', flexWrap: 'wrap' }}>
        {[24, 72, 168].map((n) => <button key={n} type="button" className={n === hours ? 'btn' : 'btn btn--ghost'} aria-pressed={n === hours} onClick={() => setHours(n)}>{n === 24 ? 'Last 24 hours' : n === 72 ? 'Last 3 days' : 'Last 7 days'}</button>)}
      </div>

      <section aria-label="Incidents">
        <h2 style={{ fontSize: 'var(--fs-400)' }}>Incidents <span style={{ fontSize: 'var(--fs-100)', fontWeight: 400, color: 'var(--c-ink-soft)' }}>opened automatically, with a diagnosis</span></h2>
        {!d ? <p role="status">Loading…</p> : d.incidents.length === 0 ? <p style={{ color: 'var(--c-ink-soft)' }}>None. Nothing has crossed a threshold.</p> : (
          <ul style={{ listStyle: 'none', padding: 0, display: 'grid', gap: 'var(--sp-3)' }}>
            {d.incidents.map((i) => (
              <li key={i.id} className="card" style={{ opacity: i.status === 'resolved' ? 0.65 : 1 }}>
                <p style={{ margin: 0 }}>
                  <strong style={{ color: SEV[i.severity] }}>{i.severity.toUpperCase()}</strong> · {i.status} · {fmt(i.opened_at)} · {i.event_count} events
                </p>
                <h3 style={{ margin: 'var(--sp-1) 0', fontSize: 'var(--fs-300)' }}>{i.title}</h3>
                <p style={{ margin: 0, color: 'var(--c-ink-soft)' }}>{i.diagnosis?.seen}</p>
                <details style={{ marginTop: 'var(--sp-2)' }}>
                  <summary style={{ cursor: 'pointer', fontWeight: 600 }}>What is probably happening, and what to check first</summary>
                  <h4>Probably</h4><ul>{(i.diagnosis?.likely ?? []).map((x: string) => <li key={x}>{x}</li>)}</ul>
                  <h4>Check first</h4><ol>{(i.diagnosis?.firstChecks ?? []).map((x: string) => <li key={x}>{x}</li>)}</ol>
                  <h4>If that is wrong</h4><ul>{(i.diagnosis?.ifWrong ?? []).map((x: string) => <li key={x}>{x}</li>)}</ul>
                  <h4>The system already did</h4><ul>{(i.diagnosis?.automatic ?? []).map((x: string) => <li key={x}>{x}</li>)}</ul>
                  {/* Only a web address becomes a link: this text comes from the database, and a "javascript:" one must not. */}
                  {/^https:\/\//i.test(i.diagnosis?.runbook ?? '') && <p><a href={i.diagnosis.runbook}>Open the runbook</a></p>}
                </details>
                {i.note && <p style={{ margin: 'var(--sp-2) 0 0' }}><em>Note: {i.note}</em></p>}
                {i.status !== 'resolved' && (
                  <p style={{ display: 'flex', gap: 'var(--sp-2)', flexWrap: 'wrap', margin: 'var(--sp-3) 0 0' }}>
                    {i.status === 'open' && <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => mark(i.id, 'acknowledged')}>Acknowledge</button>}
                    <button type="button" className="btn btn--ghost" disabled={busy || !reason.trim()} onClick={() => mark(i.id, 'resolved')} title="Write a note above first">Resolve with the note above</button>
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {d && (
        <section aria-label="Events">
          <h2 style={{ fontSize: 'var(--fs-400)' }}>Events <span style={{ fontSize: 'var(--fs-100)', fontWeight: 400, color: 'var(--c-ink-soft)' }}>no addresses, tokens or request text</span></h2>
          <div role="img" aria-label={`Events per hour: ${d.by_hour.map((h) => `${fmt(h.hour)} ${h.events}`).join(', ') || 'none'}`} style={{ display: 'flex', alignItems: 'flex-end', gap: 2, height: 80 }}>
            {d.by_hour.length === 0 ? <span style={{ color: 'var(--c-ink-soft)' }}>No events in this period.</span> : d.by_hour.map((h) => <div key={h.hour} title={`${fmt(h.hour)}: ${h.events}`} style={{ flex: 1, minWidth: 3, height: `${Math.max(4, (h.events / max) * 100)}%`, background: 'var(--c-primary)', borderRadius: '2px 2px 0 0' }} />)}
          </div>
          <div style={{ display: 'grid', gap: 'var(--sp-6)', gridTemplateColumns: 'repeat(auto-fit,minmax(240px,1fr))', marginTop: 'var(--sp-4)' }}>
            <div><h3 style={{ fontSize: 'var(--fs-300)' }}>By kind</h3><table style={{ width: '100%' }}><tbody>{d.by_class.map((r) => <tr key={r.class}><td style={td}>{r.class}</td><td style={{ ...td, textAlign: 'right' }}>{r.events} <span style={{ color: 'var(--c-ink-soft)' }}>({r.clients} clients)</span></td></tr>)}{d.by_class.length === 0 && <tr><td style={td}>None</td></tr>}</tbody></table></div>
            <div><h3 style={{ fontSize: 'var(--fs-300)' }}>By route</h3><table style={{ width: '100%' }}><tbody>{d.by_route.map((r) => <tr key={r.route}><td style={{ ...td, wordBreak: 'break-all' }}>{r.route || '(none)'}</td><td style={{ ...td, textAlign: 'right' }}>{r.events}</td></tr>)}{d.by_route.length === 0 && <tr><td style={td}>None</td></tr>}</tbody></table></div>
            <div><h3 style={{ fontSize: 'var(--fs-300)' }}>By country</h3><table style={{ width: '100%' }}><tbody>{d.by_country.map((r) => <tr key={r.country}><td style={td}>{r.country}</td><td style={{ ...td, textAlign: 'right' }}>{r.events}</td></tr>)}{d.by_country.length === 0 && <tr><td style={td}>None</td></tr>}</tbody></table></div>
          </div>
          <h3 style={{ fontSize: 'var(--fs-300)' }}>Latest</h3>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr>{['When', 'Kind', 'Severity', 'Route', 'Rule', 'Country', 'Count'].map((h) => <th key={h} scope="col" style={th}>{h}</th>)}</tr></thead>
              <tbody>{d.recent.map((e, i) => <tr key={i}><td style={td}>{fmt(e.at)}</td><td style={td}>{e.class}</td><td style={{ ...td, color: SEV[e.severity] }}>{e.severity}</td><td style={{ ...td, wordBreak: 'break-all' }}>{e.method} {e.route}</td><td style={td}>{e.rule}</td><td style={td}>{e.country}</td><td style={td}>{e.count}</td></tr>)}
                {d.recent.length === 0 && <tr><td style={td} colSpan={7}>Nothing recorded yet.</td></tr>}</tbody>
            </table>
          </div>
        </section>
      )}

      <section aria-label="Controls" className="card">
        <h2 style={{ marginTop: 0, fontSize: 'var(--fs-400)' }}>Controls</h2>
        <p style={{ margin: 0 }}>
          {list.length} controls: <strong>{count('implemented')}</strong> implemented and checked against the code, {count('platform')} provided by the platform,
          {' '}{count('partial')} partial, <strong>{count('owner-action')}</strong> waiting on a setting only you can change, {count('planned')} planned.
          The full matrix, with every threat and its residual risk, is <a href="https://github.com/gauravchlogophile-cell/openlearn-ai/blob/main/docs/security/controls-matrix.md">controls-matrix.md</a>.
        </p>
        <h3 style={{ fontSize: 'var(--fs-300)' }}>Waiting on you</h3>
        <ul>{waiting.map((c) => <li key={c.id}><strong>{c.id}</strong> {c.title}. <span style={{ color: 'var(--c-ink-soft)' }}>{c.note ?? c.what}</span></li>)}</ul>
        <p><a href="https://github.com/gauravchlogophile-cell/openlearn-ai/blob/main/docs/security/owner-checklist.md">Open the owner checklist</a></p>
      </section>
    </div>
  );
}
