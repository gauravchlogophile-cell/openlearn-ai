-- pgTAP: the signed-in security test.
--
-- Everything a signed-in person can send to the database, they can send without using a Lrnon page.
-- So these run as real database roles with real identities and try it: an ordinary learner, a
-- volunteer, an administrator, an owner, and an administrator whose role has ended.
begin;
select no_plan();

-- ------------------------------------------------------------------ the people
insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data, is_super_admin)
select '00000000-0000-0000-0000-000000000000', u.id::uuid, 'authenticated', 'authenticated', u.email, '',
       now(), now(), now(), '{}'::jsonb, '{}'::jsonb, false
  from (values
    ('00000000-0000-0000-0000-00000000a001', 'learner@fixture.lrnon.invalid'),
    ('00000000-0000-0000-0000-00000000b002', 'other@fixture.lrnon.invalid'),
    ('00000000-0000-0000-0000-00000000c003', 'volunteer@fixture.lrnon.invalid'),
    ('00000000-0000-0000-0000-00000000d004', 'admin@fixture.lrnon.invalid'),
    ('00000000-0000-0000-0000-00000000e005', 'owner@fixture.lrnon.invalid'),
    ('00000000-0000-0000-0000-00000000f006', 'former@fixture.lrnon.invalid')) as u(id, email);

insert into public.user_roles (user_id, role, function, expires_at) values
  ('00000000-0000-0000-0000-00000000c003', 'translator', 'Hindi review', now() + interval '30 days'),
  ('00000000-0000-0000-0000-00000000d004', 'admin', 'everything', null),
  ('00000000-0000-0000-0000-00000000e005', 'super_admin', null, null),
  ('00000000-0000-0000-0000-00000000f006', 'admin', 'ended', now() - interval '1 day');

-- ------------------------------------------------ the other learner's private things
insert into public.lesson_progress (user_id, lesson_slug, content_hash, status)
  values ('00000000-0000-0000-0000-00000000b002', 'explorer/e1/l1-x', 'h', 'completed');
insert into public.reward_events (user_id, kind, amount, reason, ref_slug)
  values ('00000000-0000-0000-0000-00000000b002', 'xp', 10, 'lesson_complete', 'explorer/e1/l1-x');
insert into public.reward_balances (user_id, xp) values ('00000000-0000-0000-0000-00000000b002', 10);
insert into public.login_events (user_id, provider, device) values ('00000000-0000-0000-0000-00000000b002', 'email', 'mobile');
insert into public.certificate_names (learner_id, display_name, name_initials, name_confirmed_by)
  values ('00000000-0000-0000-0000-00000000b002', 'Test Person', 'T P', 'self');
insert into public.credentials (code, tier, learner_id, module_id)
  values ('TEST-AAA-BBB', 'record', '00000000-0000-0000-0000-00000000b002', 'e1');
insert into public.guardian_consents (subject_user, scope, guardian_email, policy_version)
  values ('00000000-0000-0000-0000-00000000b002', 'account', 'guardian@fixture.lrnon.invalid', 'test');
insert into public.admin_audit (actor, action, target)
  values ('00000000-0000-0000-0000-00000000d004', 'test_action', '00000000-0000-0000-0000-00000000b002');
insert into public.security_events (class, route) values ('probe', '/x');
insert into public.site_hits (day, path, device, country, hits) values (current_date, '/x', 'mobile', 'IN', 1);
insert into public.decisions (id, kind, title) values (900001, 'stays', 'A test decision');

/* Runs a statement as whoever is calling and says how many rows it touched or saw; a refusal counts as none. */
create function pg_temp.reach(q text) returns bigint language plpgsql as $$
declare n bigint;
begin
  execute q;
  get diagnostics n = row_count;
  return n;
exception when insufficient_privilege then
  return 0;
end $$;
grant execute on function pg_temp.reach(text) to anon, authenticated;

-- The private things exist, so "sees nothing" below means something.
select ok(pg_temp.reach(format('select 1 from public.%I', t)) > 0, 'there is something to hide in ' || t)
  from unnest(array['lesson_progress','reward_events','reward_balances','login_events','certificate_names',
    'credentials','guardian_consents','admin_audit','security_events','security_state','site_hits','decisions']) as t;

-- ================================================================ an ordinary learner
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000a001","role":"authenticated"}', true);

select is(pg_temp.reach(q), 0::bigint, 'a learner cannot read: ' || what)
  from (values
    ('another profile',            $$select 1 from public.profiles where id = '00000000-0000-0000-0000-00000000b002'$$),
    ('another''s roles',           $$select 1 from public.user_roles$$),
    ('another''s lessons',         $$select 1 from public.lesson_progress$$),
    ('another''s point events',    $$select 1 from public.reward_events$$),
    ('another''s balance',         $$select 1 from public.reward_balances$$),
    ('another''s sign-ins',        $$select 1 from public.login_events$$),
    ('another''s certificate name',$$select 1 from public.certificate_names$$),
    ('another''s credential',      $$select 1 from public.credentials$$),
    ('guardian consents',          $$select 1 from public.guardian_consents$$),
    ('the staff audit',            $$select 1 from public.admin_audit$$),
    ('security events',            $$select 1 from public.security_events$$),
    ('the security mode record',   $$select 1 from public.security_state$$),
    ('visitor counts',             $$select 1 from public.site_hits$$),
    ('the decision queue',         $$select 1 from public.decisions$$)) as r(what, q);

select is(pg_temp.reach(q), 0::bigint, 'a learner cannot: ' || what)
  from (values
    ('make themselves an admin',        $$insert into public.user_roles (user_id, role) values ('00000000-0000-0000-0000-00000000a001', 'admin')$$),
    ('change any role',                 $$update public.user_roles set role = 'super_admin'$$),
    ('remove any role',                 $$delete from public.user_roles$$),
    ('give themselves points directly', $$insert into public.reward_events (user_id, kind, amount, reason) values ('00000000-0000-0000-0000-00000000a001', 'xp', 1000, 'gift')$$),
    ('edit a balance',                  $$update public.reward_balances set xp = 999999$$),
    ('write a credential',              $$insert into public.credentials (code, tier, learner_id, module_id) values ('FAKE-AAA-AAA', 'record', '00000000-0000-0000-0000-00000000a001', 'e1')$$),
    ('open a section',                  $$update public.site_sections set state = 'open'$$),
    ('open certification',              $$update public.certification_state set issuing = 'everyone'$$),
    ('lock the site down',              $$update public.security_state set mode = 'lockdown'$$),
    ('erase security events',           $$delete from public.security_events$$),
    ('erase the audit',                 $$delete from public.admin_audit$$),
    ('edit another profile',            $$update public.profiles set display_name = 'x' where id = '00000000-0000-0000-0000-00000000b002'$$),
    ('delete another profile',          $$delete from public.profiles where id = '00000000-0000-0000-0000-00000000b002'$$),
    ('write progress for another',      $$insert into public.lesson_progress (user_id, lesson_slug, content_hash) values ('00000000-0000-0000-0000-00000000b002', 'x/y', 'h')$$),
    ('change another''s progress',      $$update public.lesson_progress set status = 'started'$$),
    ('delete another''s progress',      $$delete from public.lesson_progress$$)) as r(what, q);

select throws_like($$update public.profiles set handle = 'lrnon_admin' where id = '00000000-0000-0000-0000-00000000a001'$$,
  '%cannot be changed%', 'a learner cannot choose their own public handle');

-- Every staff action says no.
select throws_like(q, '%only%', 'a learner is refused: ' || split_part(split_part(q, 'public.', 2), '(', 1))
  from unnest(array[
    $$select * from public.admin_users()$$,
    $$select public.admin_user_detail('00000000-0000-0000-0000-00000000b002')$$,
    $$select * from public.admin_activity()$$,
    $$select public.admin_analytics()$$,
    $$select public.admin_security_overview()$$,
    $$select public.security_set_mode('lockdown', 60, 'x')$$,
    $$select public.security_incident_update(1, 'resolved')$$,
    $$select public.set_section_state('blog', 'open')$$,
    $$select public.close_all_forums()$$,
    $$select public.grant_role('00000000-0000-0000-0000-00000000a001', 'admin', 'x')$$,
    $$select public.revoke_role('00000000-0000-0000-0000-00000000d004', 'admin')$$,
    $$select public.grant_volunteer_role('00000000-0000-0000-0000-00000000b002', 'editor', 'x', now() + interval '10 days')$$,
    $$select public.revoke_volunteer_role('00000000-0000-0000-0000-00000000c003', 'translator')$$,
    $$select public.propose_owner('00000000-0000-0000-0000-00000000a001')$$,
    $$select public.confirm_owner(1)$$,
    $$select public.user_id_for_email('other@fixture.lrnon.invalid')$$,
    $$select * from public.seed_test_fixtures()$$,
    $$select * from public.delete_test_fixtures()$$,
    $$select public.decide(900001, 'approved')$$,
    $$select public.raise_decision('stays', 'A learner decision')$$,
    $$select public.set_sky_mode('off', null, true)$$,
    $$select public.record_sky_review('good')$$,
    $$select public.moderate_post(1, 'removed')$$,
    $$select public.record_review(1, array['secure','secure','secure','secure'], null)$$,
    $$select public.propose_revocation('TEST-AAA-BBB', 'x')$$,
    $$select public.execute_revocation(1)$$,
    $$select public.purge_old_logins()$$,
    $$select public.record_guardian_consent('account', 'g@fixture.lrnon.invalid', 'test', '00000000-0000-0000-0000-00000000a001')$$,
    $$select public.withdraw_guardian_consent(1)$$]) as q;

select is(pg_temp.reach(q), 0::bigint, 'a learner gets nothing from ' || split_part(split_part(q, 'public.', 2), '(', 1))
  from unnest(array[
    $$select * from public.list_test_fixtures()$$,
    $$select * from public.fixture_attempts()$$,
    $$select * from public.fixture_result(1)$$,
    $$select * from public.review_queue()$$,
    $$select * from public.sky_spend_summary()$$,
    $$select * from public.sky_failures()$$]) as q;

-- ------------------------------------------------ 0021: no self-issued records
select throws_ok($$select public.issue_module_record('e1', 1)$$, '42501', null,
  'a learner cannot mint a Module Record for themselves');
select throws_ok($$select public.issue_from_attempt(1)$$, '42501', null, 'nor a certificate');

-- ------------------------------------------------ 0021: points
select throws_like($$select public.award('xp', 1000, 'a gift to myself', 'x')$$, '%unknown reason%', 'an invented reason earns nothing');
select throws_like($$select public.award('xp', 1000, 'lesson_complete', 'explorer/e1/l1-x')$$, '%bad amount%', 'a real reason earns only its own amount');
select throws_like($$select public.award('xp', -10, 'lesson_complete', 'explorer/e1/l1-x')$$, '%bad amount%', 'nor a negative one');
select throws_like($$select public.award('coin', 10, 'lesson_complete', 'explorer/e1/l1-x')$$, '%bad kind%', 'coins are not awarded from a browser');
select throws_like($$select public.award('xp', 10, 'lesson_complete', 'Not A Lesson!')$$, '%bad reference%', 'the thing earned for must look like a lesson');
select throws_like($$select public.award('xp', 10, 'lesson_complete', null)$$, '%bad reference%', 'and must be named');

select lives_ok($$select public.award('xp', 10, 'lesson_complete', 'explorer/e1/l1-ai-in-your-daily-life', gen_random_uuid())$$, 'a lesson counts');
select lives_ok($$select public.award('xp', 30, 'module_quiz_pass', 'e1', gen_random_uuid())$$, 'a module quiz counts');
select lives_ok($$select public.award('xp', 5, 'review_session', '2026-11-30', gen_random_uuid())$$, 'a review session counts');
select lives_ok($$select public.award('xp', 5, 'quick_quiz', '2026-11-30', gen_random_uuid())$$, 'a quick quiz counts');
select lives_ok($$select public.award('xp', 2, 'bonus_star', '2026-11-30#3', gen_random_uuid())$$, 'a bonus star counts');
select throws_like($$select public.award('xp', 2, 'bonus_star', '2026-11-30#4', gen_random_uuid())$$, '%bad reference%', 'a fourth star in a day does not');
select is((select xp from public.reward_balances), 52::bigint, 'the balance is exactly what was earned');
select lives_ok($$select public.award('xp', 10, 'lesson_complete', 'explorer/e1/l1-ai-in-your-daily-life', gen_random_uuid())$$, 'sending a lesson again is accepted');
select is((select xp from public.reward_balances), 52::bigint, 'and counted once');

reset role;
insert into public.reward_events (user_id, kind, amount, reason, ref_slug)
  select '00000000-0000-0000-0000-00000000a001', 'xp', 987, 'earlier', n::text from generate_series(1, 4) n;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000a001","role":"authenticated"}', true);
select throws_like($$select public.award('xp', 5, 'quick_quiz', '2026-11-29', gen_random_uuid())$$, '%daily limit%', 'a day has a ceiling');

-- A learner can still reach what is theirs.
select ok(pg_temp.reach($$select 1 from public.profiles where id = '00000000-0000-0000-0000-00000000a001'$$) = 1, 'a learner reads their own profile');
select lives_ok($$insert into public.lesson_progress (user_id, lesson_slug, content_hash, status) values ('00000000-0000-0000-0000-00000000a001', 'explorer/e1/l1-x', 'h', 'completed')$$, 'and saves their own progress');
reset role;

select is((select count(*)::int from public.user_roles where user_id = '00000000-0000-0000-0000-00000000a001'), 0, 'after all that the learner holds no role');
select is((select status from public.lesson_progress where user_id = '00000000-0000-0000-0000-00000000b002'), 'completed', 'and the other learner''s progress is untouched');

-- ================================================================ a volunteer
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000c003","role":"authenticated"}', true);
select throws_like($$select * from public.admin_users()$$, '%only%', 'a volunteer cannot list people');
select throws_like($$select public.grant_volunteer_role('00000000-0000-0000-0000-00000000a001', 'editor', 'x', now() + interval '10 days')$$, '%only%', 'nor hand out roles');
select is(pg_temp.reach($$select 1 from public.login_events$$), 0::bigint, 'nor see anyone''s sign-ins');

-- ================================================================ an administrator whose role ended
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000f006","role":"authenticated"}', true);
select ok(not public.has_role('admin'), 'an ended role is no role');
select throws_like($$select * from public.admin_users()$$, '%only%', 'and opens nothing');

-- ================================================================ an administrator
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000d004","role":"authenticated"}', true);
select lives_ok($$select * from public.admin_users()$$, 'an administrator can list people');
select is((select count(*)::int from public.admin_users() where email is not null), 0, 'without seeing anyone''s email');
select throws_like(q, '%only%', 'owner only: ' || split_part(split_part(q, 'public.', 2), '(', 1))
  from unnest(array[
    $$select public.grant_role('00000000-0000-0000-0000-00000000d004', 'editor')$$,
    $$select public.propose_owner('00000000-0000-0000-0000-00000000d004')$$,
    $$select public.user_id_for_email('other@fixture.lrnon.invalid')$$,
    $$select * from public.seed_test_fixtures()$$,
    $$select public.purge_old_logins()$$,
    $$select public.execute_revocation(1)$$,
    $$select public.security_set_mode('lockdown', 60, 'x')$$,
    $$select public.set_section_state('blog', 'closed')$$,
    $$select public.set_sky_mode('everyone')$$,
    $$select public.set_sky_mode('staff')$$]) as q;
select throws_like($$select public.set_sky_mode('everyone', null, true)$$, '%only turn Sky off%',
  'an administrator cannot widen Sky by calling it a kill switch');
select lives_ok($$select public.set_sky_mode('off', 'kill switch', true)$$, 'but can always stop it');
select throws_like($$select public.grant_volunteer_role('00000000-0000-0000-0000-00000000d004', 'editor', 'x', now() + interval '10 days')$$,
  '%yourself%', 'an administrator cannot give themselves a role');
select throws_like($$select public.grant_volunteer_role('00000000-0000-0000-0000-00000000a001', 'admin', 'x', now() + interval '10 days')$$,
  '%volunteer roles only%', 'nor make another administrator');
select is(pg_temp.reach($$update public.user_roles set role = 'super_admin'$$), 0::bigint, 'nor edit roles directly');

-- ================================================================ an owner
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000e005","role":"authenticated"}', true);
select lives_ok($$select public.set_sky_mode('staff')$$, 'an owner can still set Sky''s stage');
select is(pg_temp.reach($$delete from public.admin_audit$$), 0::bigint, 'even an owner cannot erase the audit from a browser');
reset role;

-- ================================================================ nobody signed in
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok(q, '42501', null, 'a visitor may not even call ' || split_part(split_part(q, 'public.', 2), '(', 1))
  from unnest(array[
    $$select * from public.admin_users()$$,
    $$select public.award('xp', 10, 'lesson_complete', 'explorer/e1/l1-x')$$,
    $$select public.issue_module_record('e1', 1)$$,
    $$select public.set_sky_mode('off')$$,
    $$select public.grant_role('00000000-0000-0000-0000-00000000a001', 'admin', 'x')$$]) as q;
reset role;

select * from finish();
rollback;
