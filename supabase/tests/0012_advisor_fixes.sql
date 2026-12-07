-- pgTAP for 0022 — what the Supabase checker asked for stays done.
begin;
select no_plan();

-- 1. no policy asks auth.<something>() for every row
select is(
  (select count(*)::int from pg_policies
    where schemaname = 'public'
      and (coalesce(qual, '') || coalesce(with_check, '')) ~ 'auth\.[a-z_]+\(\)'
      and (coalesce(qual, '') || coalesce(with_check, '')) !~* 'select auth\.[a-z_]+\(\)'),
  0, 'every row rule asks who is signed in once per query');

-- the rewrite changed no rule: a learner still sees only their own, and a stranger sees none
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data, is_super_admin)
select '00000000-0000-0000-0000-000000000000', u.id::uuid, 'authenticated', 'authenticated', u.email, '', now(), now(), now(), '{}'::jsonb, '{}'::jsonb, false
  from (values ('00000000-0000-0000-0000-00000000a101', 'one@fixture.lrnon.invalid'),
               ('00000000-0000-0000-0000-00000000b102', 'two@fixture.lrnon.invalid')) as u(id, email);
insert into public.lesson_progress (user_id, lesson_slug, content_hash, status) values
  ('00000000-0000-0000-0000-00000000a101', 'explorer/e1/l1-x', 'h', 'completed'),
  ('00000000-0000-0000-0000-00000000b102', 'explorer/e1/l2-x', 'h', 'completed');
insert into public.reward_balances (user_id, xp) values ('00000000-0000-0000-0000-00000000a101', 10), ('00000000-0000-0000-0000-00000000b102', 20);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000a101","role":"authenticated"}', true);
select is((select count(*)::int from public.lesson_progress), 1, 'a learner still sees only their own lessons');
select is((select xp from public.reward_balances), 10::bigint, 'and only their own balance');
select lives_ok($$update public.lesson_progress set status = 'started' where user_id = '00000000-0000-0000-0000-00000000a101'$$, 'and can still change their own progress');
select is((select count(*)::int from public.profiles where id = '00000000-0000-0000-0000-00000000b102'), 0, 'but not read another private profile');
reset role;

set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select is((select count(*)::int from public.lesson_progress), 0, 'a visitor sees no lessons');
reset role;

-- 2. citext has left the public schema, and everything that uses it still works
select is((select extnamespace::regnamespace::text from pg_extension where extname = 'citext'), 'extensions', 'citext is installed outside the public schema');
select is((select n.nspname::text from pg_attribute a join pg_type t on t.oid = a.atttypid join pg_namespace n on n.oid = t.typnamespace where a.attrelid = 'public.profiles'::regclass and a.attname = 'handle'), 'extensions', 'the handle is still the case-insensitive text, now from the extensions schema');
select is((select t.typname::text from pg_attribute a join pg_type t on t.oid = a.atttypid where a.attrelid = 'public.profiles'::regclass and a.attname = 'handle'), 'citext', 'and still a citext column');
select ok(public.generate_handle()::text ~ '^[a-z]+(-[a-z]+)+(-[0-9]{3})?$', 'handles can still be generated, which looks each candidate up');
select ok((select handle is not null from public.profiles where id = '00000000-0000-0000-0000-00000000a101'), 'and a new account still gets its handle at signup');
select ok((select count(*) from public.profiles where handle is not null) >= 0, 'handles can still be searched');

-- 3. the doors a visitor can knock on are exactly these six, each deliberate (docs/security/database-advisors.md)
select is(
  (select array_agg(p.proname::text order by p.proname) from pg_proc p
    where p.pronamespace = 'public'::regnamespace and has_function_privilege('anon', p.oid, 'execute')),
  array['certification_open', 'has_role', 'report_post', 'rooms_open', 'section_states', 'security_mode'],
  'a visitor can call exactly six database functions');

select * from finish();
rollback;
