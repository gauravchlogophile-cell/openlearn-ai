-- 0020 · Who did it is not public.
--
-- Two tables are public on purpose: the pages show whether a community section is open, and anyone
-- may see why certification is closed. Both also carried a person's account id, which nobody outside
-- the staff has any use for:
--
--   site_sections.updated_by                      the administrator who last flipped a section
--   certification_state.reviewer_one, _two        the two named reviewers
--
-- Row-level security decides which ROWS are visible, not which columns, so this is done with column
-- privileges: the table-wide read is withdrawn and the public columns are granted back one by one.
-- Revoking single columns would do nothing while the table-wide grant stood.
--
-- Nothing that reads these tables today asks for the withdrawn columns: /admin/sections names its
-- columns, and everything about certification goes through definer functions, which are unaffected.
-- A column added later is private until somebody grants it, which is the safe way round.

revoke select on table public.site_sections from public, anon, authenticated;
grant  select (key, label, group_name, needs_safeguarding, state, updated_at)
  on table public.site_sections to anon, authenticated;

revoke select on table public.certification_state from public, anon, authenticated;
grant  select (module_id, issuing, human_review, rubric_published, sample_agreement,
               guardian_path_tested, copy_corrected, note, updated_at)
  on table public.certification_state to anon, authenticated;
