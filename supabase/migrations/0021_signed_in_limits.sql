-- 0021 · What a signed-in person may ask the database for.
--
-- Found by the signed-in security test of 30 November 2026. Each function below checked WHO was
-- calling and then believed WHAT they said. Anyone can call these straight at the database with
-- their own sign-in, so the page's good behaviour was the only limit.

-- ------------------------------------------------ 1 · Module Records
-- issue_module_record() took the number of lessons in the module from the caller, and the module's
-- name too. With one self-written progress row, any signed-in person could mint a code that
-- /api/verify answers "found" to, for any module name they typed. No page calls it, so it is
-- closed to browsers. The fixture seeder calls it as its definer and still works.
-- Before certification opens, issuing needs to happen where the lesson list is known (the Worker,
-- with the service role), not on the caller's word.
revoke execute on function public.issue_module_record(text, int) from public, anon, authenticated;
grant  execute on function public.issue_module_record(text, int) to service_role;

comment on function public.issue_module_record(text, int) is
  'Not callable from a browser since 0021: it trusts the lesson total it is given.';

-- ------------------------------------------------ 2 · Points
-- award() accepted any reason and up to 1000 points a call, as often as the reason text changed, so
-- anyone could put themselves at the top of the board. It now accepts only what the site itself
-- awards (src/lib/progress-core.js), once for each thing, with a ceiling per day. The ceiling is high
-- enough for a learner who studied before signing in to bring all of it across; anything over it is
-- sent again by the next sync. Points are still reported by the learner's own device: this stops
-- absurd totals, not a patient cheat.
create or replace function public.award(
  p_kind text, p_amount int, p_reason text,
  p_ref_slug text default null, p_client_event_id uuid default null
) returns public.reward_balances
language plpgsql security definer set search_path = public as $$
declare
  v_user  uuid := auth.uid();
  v_bal   public.reward_balances;
  v_ref   text := coalesce(p_ref_slug, '');
  v_fixed int;
  v_shape text;
  v_day   bigint;
begin
  if v_user is null then raise exception 'award: not authenticated'; end if;
  if p_kind is distinct from 'xp' then raise exception 'award: bad kind'; end if;

  -- Keep in step with src/lib/progress-core.js; scripts/test-progress.mjs fails if they drift.
  select r.points, r.shape into v_fixed, v_shape
    from (values
      ('lesson_complete',  10, '^[a-z0-9][a-z0-9/_-]{2,119}$'),
      ('module_quiz_pass', 30, '^[a-z][0-9]{1,2}$'),
      ('review_session',    5, '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
      ('quick_quiz',        5, '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
      ('bonus_star',        2, '^[0-9]{4}-[0-9]{2}-[0-9]{2}#[1-3]$')
    ) as r(reason, points, shape)
   where r.reason = p_reason;
  if v_fixed is null then raise exception 'award: unknown reason'; end if;
  if p_amount is distinct from v_fixed then raise exception 'award: bad amount'; end if;
  if v_ref !~ v_shape then raise exception 'award: bad reference'; end if;

  -- One request at a time for one person, so two at once cannot both slip under the checks.
  perform pg_advisory_xact_lock(hashtext('award:' || v_user::text));

  if exists (select 1 from reward_events
              where user_id = v_user and reason = p_reason and coalesce(ref_slug, '') = v_ref) then
    select * into v_bal from reward_balances where user_id = v_user;
    return v_bal;                                             -- already counted
  end if;

  select coalesce(sum(amount), 0) into v_day from reward_events
   where user_id = v_user and kind = 'xp' and amount > 0 and created_at > now() - interval '24 hours';
  if v_day + p_amount > 4000 then raise exception 'award: daily limit reached'; end if;

  insert into reward_events (user_id, kind, amount, reason, ref_slug, client_event_id)
  values (v_user, 'xp', p_amount, p_reason, v_ref, p_client_event_id)
  on conflict (client_event_id) do nothing;
  if not found then
    select * into v_bal from reward_balances where user_id = v_user;
    return v_bal;
  end if;

  insert into reward_balances (user_id, xp, coins, level)
  values (v_user, p_amount, 0, public.level_for_xp(p_amount::bigint))
  on conflict (user_id) do update set
    xp = reward_balances.xp + p_amount,
    level = public.level_for_xp((reward_balances.xp + p_amount)::bigint),
    updated_at = now();
  select * into v_bal from reward_balances where user_id = v_user;
  return v_bal;
end $$;

revoke execute on function public.award(text, int, text, text, uuid) from public, anon;
grant  execute on function public.award(text, int, text, text, uuid) to authenticated;

-- ------------------------------------------------ 3 · Sky's stop switch
-- An administrator may always stop Sky; only an owner may widen it. The stop path was chosen by the
-- p_kill flag alone, and the newest row's MODE is what Sky obeys, so an administrator could send
-- ('everyone', kill = true) and widen Sky. A kill now has to say "off".
create or replace function public.set_sky_mode(
  p_mode text, p_reason text default null, p_kill boolean default false
) returns void
language plpgsql security definer set search_path = public as $$
declare v_actor uuid := auth.uid();
begin
  if p_kill and p_mode is distinct from 'off' then
    raise exception 'set_sky_mode: a kill switch can only turn Sky off';
  end if;
  if p_mode = 'off' then
    -- Anyone with an admin surface may pull the cord, immediately.
    if not (public.is_owner() or public.has_role('admin')) then
      raise exception 'set_sky_mode: administrators only';
    end if;
  elsif not public.is_owner() then
    raise exception 'set_sky_mode: super_admin only';
  end if;

  insert into sky_rollout_log (actor, mode, reason, kill_switch)
  values (v_actor, p_mode, p_reason, coalesce(p_kill, false));
  insert into admin_audit (actor, action, detail, reason)
  values (v_actor, 'set_sky_mode', jsonb_build_object('mode', p_mode, 'kill', p_kill), p_reason);
end $$;

revoke execute on function public.set_sky_mode(text, text, boolean) from public, anon;
grant  execute on function public.set_sky_mode(text, text, boolean) to authenticated;
