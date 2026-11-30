-- 0019 · The security layer's database half.
--
-- What the Worker cannot do alone: remember across instances, and give a person one place to see
-- what is happening. This adds an append-only event log (no addresses, no tokens, no bodies: see
-- src/lib/security/events.js), incidents opened automatically with a diagnosis, a security mode
-- that raises itself and lowers itself, and the hardening found by auditing what the public
-- Data API could reach.
--
-- Found by that audit, fixed here:
--   · reveal_credential() was callable by anyone, with a caller-chosen address hash, so the
--     per-code cooldown could be dodged and a code could be griefed from outside the Worker.
--     It and verify_credential() now answer only to the Worker (service role).
--   · report_post() let anyone, with no account, file unlimited reports, and an "urgent" report
--     hides a post at once: one script could remove every post. It now has flood limits.
--   · a trigger function (profiles_lock_handle) was executable through the API. Revoked.
--   · tables carried table-level privileges (INSERT, UPDATE, DELETE, TRUNCATE) for anon that no
--     flow uses. Row-level security already blocked them; removing the privilege means a future
--     policy mistake cannot re-open them.

-- ------------------------------------------------------------- the event log
create table if not exists public.security_events (
  id       bigserial primary key,
  at       timestamptz not null default now(),
  class    text not null,
  severity text not null default 'low' check (severity in ('info','low','medium','high','critical')),
  route    text not null default '',
  method   text not null default '',
  client   text not null default 'unknown',     -- a keyed one-way hash, rotated daily; never an address
  country  text not null default '',
  rule     text not null default '',
  count    int  not null default 1,
  detail   jsonb not null default '{}'
);
create index if not exists security_events_at on public.security_events (at desc);
create index if not exists security_events_class_at on public.security_events (class, at desc);
alter table public.security_events enable row level security;
create policy "security_events: staff read" on public.security_events
  for select using (public.is_owner() or public.has_role('admin'));
revoke insert, update, delete, truncate on public.security_events from anon, authenticated;

-- --------------------------------------------------------------- incidents
create table if not exists public.security_incidents (
  id            bigserial primary key,
  opened_at     timestamptz not null default now(),
  last_seen     timestamptz not null default now(),
  class         text not null,
  severity      text not null check (severity in ('low','medium','high','critical')),
  status        text not null default 'open' check (status in ('open','acknowledged','resolved')),
  dedupe_key    text not null unique,
  title         text not null,
  diagnosis     jsonb not null default '{}',
  event_count   int  not null default 0,
  handled_by    uuid references public.profiles(id) on delete set null,
  handled_at    timestamptz,
  note          text
);
create index if not exists security_incidents_status on public.security_incidents (status, opened_at desc);
alter table public.security_incidents enable row level security;
create policy "security_incidents: staff read" on public.security_incidents
  for select using (public.is_owner() or public.has_role('admin'));
revoke insert, update, delete, truncate on public.security_incidents from anon, authenticated;

-- ---------------------------------------------------------------- the mode
create table if not exists public.security_state (
  id      int primary key check (id = 1),
  mode    text not null default 'normal' check (mode in ('normal','elevated','lockdown')),
  until   timestamptz,
  reason  text,
  set_by  uuid references public.profiles(id) on delete set null,
  set_at  timestamptz not null default now()
);
insert into public.security_state (id) values (1) on conflict do nothing;
alter table public.security_state enable row level security;
create policy "security_state: staff read" on public.security_state
  for select using (public.is_owner() or public.has_role('admin'));
revoke insert, update, delete, truncate on public.security_state from anon, authenticated;

/** The mode that applies right now: a raised mode that has timed out is "normal" again by itself. */
create or replace function public.security_mode()
returns text language sql stable security definer set search_path = public as $$
  select case when s.mode <> 'normal' and s.until is not null and s.until < now() then 'normal' else s.mode end
    from public.security_state s where s.id = 1;
$$;

-- ----------------------------------------------- called by the Worker only
create or replace function public.security_record(p_events jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare e jsonb; v_counts jsonb;
begin
  for e in select * from jsonb_array_elements(coalesce(p_events, '[]'::jsonb)) limit 50 loop
    insert into public.security_events (class, severity, route, method, client, country, rule, count, detail)
    values (left(coalesce(e->>'class','unknown'), 24),
            case when (e->>'severity') in ('info','low','medium','high','critical') then e->>'severity' else 'low' end,
            left(coalesce(e->>'route',''), 80), left(coalesce(e->>'method',''), 8), left(coalesce(e->>'client','unknown'), 24),
            left(coalesce(e->>'country',''), 2), left(coalesce(e->>'rule',''), 40),
            greatest(1, least(100000, coalesce((e->>'count')::int, 1))),
            coalesce(e->'detail', '{}'::jsonb));
  end loop;
  -- Retention, done opportunistically so no scheduler is needed: a small batch, on a fraction of calls.
  if random() < 0.03 then
    delete from public.security_events where ctid in (select ctid from public.security_events where at < now() - interval '30 days' limit 500);
    delete from public.security_incidents where status = 'resolved' and handled_at < now() - interval '365 days';
  end if;
  select coalesce(jsonb_object_agg(class, n), '{}'::jsonb) into v_counts
    from (select class, sum(count)::int as n from public.security_events where at > now() - interval '10 minutes' group by class) x;
  return jsonb_build_object('counts', v_counts, 'mode', public.security_mode());
end $$;

create or replace function public.security_open_incident(p_class text, p_severity text, p_title text, p_diagnosis jsonb, p_dedupe text, p_count int default 0)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id bigint; v_new boolean := false;
begin
  insert into public.security_incidents (class, severity, title, diagnosis, dedupe_key, event_count)
  values (left(p_class, 24), p_severity, left(p_title, 160), coalesce(p_diagnosis, '{}'::jsonb), left(p_dedupe, 80), greatest(0, p_count))
  on conflict (dedupe_key) do update set last_seen = now(), event_count = greatest(public.security_incidents.event_count, excluded.event_count),
       severity = case when excluded.severity = 'critical' then 'critical' else public.security_incidents.severity end
  returning id, (xmax = 0) into v_id, v_new;
  return jsonb_build_object('id', v_id, 'opened', v_new);
end $$;

/** The system raising its own guard. Upward only, and only as far as "elevated": lockdown
 *  turns real learners away and is an owner's decision. Always for a limited time. */
create or replace function public.security_auto_mode(p_minutes int, p_reason text)
returns text language plpgsql security definer set search_path = public as $$
declare v_now text := public.security_mode();
begin
  if v_now = 'normal' then
    update public.security_state set mode = 'elevated', until = now() + make_interval(mins => greatest(5, least(120, p_minutes))),
           reason = left(p_reason, 200), set_by = null, set_at = now() where id = 1;
    insert into public.admin_audit (actor, action, detail, reason)
    values (null, 'security_auto_mode', jsonb_build_object('mode', 'elevated', 'minutes', p_minutes), left(p_reason, 200));
    return 'elevated';
  end if;
  return v_now;
end $$;

-- ------------------------------------------------------ called by staff
create or replace function public.security_set_mode(p_mode text, p_minutes int, p_reason text)
returns text language plpgsql security definer set search_path = public as $$
declare v_actor uuid := auth.uid();
begin
  if v_actor is null or not (public.is_owner() or public.has_role('admin')) then raise exception 'security_set_mode: an admin or an owner only'; end if;
  if p_mode not in ('normal','elevated','lockdown') then raise exception 'security_set_mode: normal, elevated or lockdown'; end if;
  if p_mode = 'lockdown' and not public.is_owner() then raise exception 'security_set_mode: only an owner may lock the site down'; end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'security_set_mode: say why, so the record explains it'; end if;
  update public.security_state set mode = p_mode,
         until = case when p_mode = 'normal' then null else now() + make_interval(mins => greatest(5, least(1440, coalesce(p_minutes, 60)))) end,
         reason = left(p_reason, 200), set_by = v_actor, set_at = now() where id = 1;
  insert into public.admin_audit (actor, action, detail, reason)
  values (v_actor, 'security_set_mode', jsonb_build_object('mode', p_mode, 'minutes', p_minutes), left(p_reason, 200));
  return p_mode;
end $$;

create or replace function public.security_incident_update(p_id bigint, p_status text, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_actor uuid := auth.uid();
begin
  if v_actor is null or not (public.is_owner() or public.has_role('admin')) then raise exception 'security_incident_update: an admin or an owner only'; end if;
  if p_status not in ('open','acknowledged','resolved') then raise exception 'security_incident_update: open, acknowledged or resolved'; end if;
  update public.security_incidents set status = p_status, handled_by = v_actor, handled_at = now(), note = left(coalesce(p_note, note), 500) where id = p_id;
  insert into public.admin_audit (actor, action, detail, reason)
  values (v_actor, 'security_incident_update', jsonb_build_object('incident', p_id, 'status', p_status), left(p_note, 200));
end $$;

create or replace function public.admin_security_overview(p_hours int default 24)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_h int := greatest(1, least(720, coalesce(p_hours, 24)));
begin
  if not (public.is_owner() or public.has_role('admin')) then raise exception 'admin_security_overview: an admin or an owner only'; end if;
  return jsonb_build_object(
    'hours', v_h,
    'mode', (select jsonb_build_object('mode', public.security_mode(), 'until', s.until, 'reason', s.reason, 'set_at', s.set_at) from public.security_state s where s.id = 1),
    'by_class', coalesce((select jsonb_agg(jsonb_build_object('class', class, 'events', n, 'clients', c) order by n desc)
                            from (select class, sum(count)::int n, count(distinct client)::int c from public.security_events where at > now() - make_interval(hours => v_h) group by class) x), '[]'::jsonb),
    'by_route', coalesce((select jsonb_agg(jsonb_build_object('route', route, 'events', n) order by n desc)
                            from (select route, sum(count)::int n from public.security_events where at > now() - make_interval(hours => v_h) group by route order by 2 desc limit 8) x), '[]'::jsonb),
    'by_country', coalesce((select jsonb_agg(jsonb_build_object('country', country, 'events', n) order by n desc)
                            from (select country, sum(count)::int n from public.security_events where at > now() - make_interval(hours => v_h) and country <> '' group by country order by 2 desc limit 8) x), '[]'::jsonb),
    'by_hour', coalesce((select jsonb_agg(jsonb_build_object('hour', h, 'events', n) order by h)
                            from (select date_trunc('hour', at) h, sum(count)::int n from public.security_events where at > now() - make_interval(hours => v_h) group by 1) x), '[]'::jsonb),
    'incidents', coalesce((select jsonb_agg(to_jsonb(i) order by (i.status = 'resolved'), i.opened_at desc)
                            from (select id, opened_at, last_seen, class, severity, status, title, diagnosis, event_count, note from public.security_incidents order by opened_at desc limit 30) i), '[]'::jsonb),
    'recent', coalesce((select jsonb_agg(to_jsonb(e) order by e.at desc)
                            from (select at, class, severity, route, method, country, rule, count from public.security_events order by at desc limit 40) e), '[]'::jsonb));
end $$;

-- --------------------------------------------- who may call what (default is PUBLIC)
revoke execute on function public.security_mode() from public, anon;
grant  execute on function public.security_mode() to anon, authenticated, service_role;     -- the Worker reads it with the anon key; it reveals only a word
revoke execute on function public.security_record(jsonb) from public, anon, authenticated;
revoke execute on function public.security_open_incident(text, text, text, jsonb, text, int) from public, anon, authenticated;
revoke execute on function public.security_auto_mode(int, text) from public, anon, authenticated;
grant  execute on function public.security_record(jsonb) to service_role;
grant  execute on function public.security_open_incident(text, text, text, jsonb, text, int) to service_role;
grant  execute on function public.security_auto_mode(int, text) to service_role;
revoke execute on function public.security_set_mode(text, int, text) from public, anon;
revoke execute on function public.security_incident_update(bigint, text, text) from public, anon;
revoke execute on function public.admin_security_overview(int) from public, anon;
grant  execute on function public.security_set_mode(text, int, text) to authenticated;
grant  execute on function public.security_incident_update(bigint, text, text) to authenticated;
grant  execute on function public.admin_security_overview(int) to authenticated;

-- ------------------------------------------------ hardening found by the audit
revoke execute on function public.reveal_credential(text, text, text) from public, anon, authenticated;
revoke execute on function public.verify_credential(text) from public, anon, authenticated;
grant  execute on function public.reveal_credential(text, text, text) to service_role;
grant  execute on function public.verify_credential(text) to service_role;

revoke execute on function public.profiles_lock_handle() from public, anon, authenticated;

-- Reports stay open to people without an account (a child must be able to report), but a script
-- cannot use them to empty the board: a ceiling on reports overall, on urgent ones, and on one post.
create or replace function public.report_post(p_post bigint, p_reason text, p_detail text default null, p_urgent boolean default false)
returns void language plpgsql security definer set search_path = public as $$
begin
  if length(coalesce(p_reason, '')) = 0 or length(p_reason) > 80 or length(coalesce(p_detail, '')) > 1000 then
    raise exception 'report_post: reason up to 80 characters, detail up to 1000';
  end if;
  if (select count(*) from reports where created_at > now() - interval '1 minute') >= 30 then
    raise exception 'report_post: too many reports just now. If a child is at risk, use the contact on /safeguarding.';
  end if;
  if (select count(*) from reports where post = p_post and created_at > now() - interval '1 hour') >= 10 then
    raise exception 'report_post: this post has already been reported many times and is waiting for a person';
  end if;
  insert into reports (post, reporter, reason, detail, severity)
  values (p_post, auth.uid(), p_reason, p_detail, case when p_urgent then 'urgent' else 'normal' end);
  -- An urgent report hides a post at once, so it is the one a script would abuse. A post is hidden
  -- by urgent reports from at most a handful in an hour; past that it waits for a moderator.
  if p_urgent and (select count(*) from reports where severity = 'urgent' and created_at > now() - interval '1 hour') <= 20 then
    update posts set status = 'removed' where id = p_post and status = 'published';
  end if;
end $$;

-- Table privileges the Data API never needs. Row-level security already blocked these; this is the second lock.
revoke insert, update, delete, truncate, references, trigger on all tables in schema public from anon;
revoke truncate, references, trigger on all tables in schema public from authenticated;
