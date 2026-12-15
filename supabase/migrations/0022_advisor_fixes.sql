-- 0022 · What Supabase's own checker asked for, and what was decided about the rest (7 December 2026).
-- The decisions, with reasons, are in docs/security/database-advisors.md.

-- ------------------------------------------------ 1 · Row rules ask who is signed in once, not once per row
-- Supabase's "auth_rls_initplan" check: a bare auth.uid() inside a policy is evaluated for every row examined.
-- Written as (select auth.uid()) it is evaluated once for the whole query. The meaning is identical.
alter policy "audit: owners read all, others read own" on public.admin_audit
  using (public.is_owner() or target = (select auth.uid()) or actor = (select auth.uid()));

alter policy "attempts: own only" on public.attempts
  using (learner_id = (select auth.uid()));

alter policy "names: own only" on public.certificate_names
  using (learner_id = (select auth.uid()));

alter policy "credentials: own only" on public.credentials
  using (learner_id = (select auth.uid()));

alter policy "lesson_progress: read own" on public.lesson_progress
  using (user_id = (select auth.uid()));

alter policy "lesson_progress: update own" on public.lesson_progress
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

alter policy "lesson_progress: upsert own" on public.lesson_progress
  with check (user_id = (select auth.uid()));

alter policy "login_events: read own or staff" on public.login_events
  using (user_id = (select auth.uid()) or public.has_role('admin') or public.is_owner());

alter policy "posts: published only, and only when open" on public.posts
  using ((public.rooms_open() and status = 'published') or author = (select auth.uid())
         or public.is_owner() or public.has_role('moderator'));

alter policy "profiles: read own or public" on public.profiles
  using (id = (select auth.uid()) or profile_public or public.has_role('admin') or public.is_owner());

alter policy "profiles: update own" on public.profiles
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

alter policy "reviews: reviewer or owner" on public.reviews
  using (reviewer_id = (select auth.uid()) or public.is_owner());

alter policy "reward_balances: read own" on public.reward_balances
  using (user_id = (select auth.uid()) or public.has_role('admin') or public.is_owner());

alter policy "reward_events: read own" on public.reward_events
  using (user_id = (select auth.uid()) or public.has_role('admin') or public.is_owner());

alter policy "roles: read own" on public.user_roles
  using (user_id = (select auth.uid()) or public.has_role('admin') or public.is_owner());

-- ------------------------------------------------ 2 · The case-insensitive text type out of the public schema
-- Supabase's "extension_in_public" check. citext holds the handle and the guardian's email. Moving the extension
-- keeps every column, index and function as it is (they point at the type, not its schema); only the type's
-- operators leave the public schema, which is the point: they were reachable as /rest/v1/rpc calls.
-- Later migrations must write extensions.citext, not citext.
alter extension citext set schema extensions;
