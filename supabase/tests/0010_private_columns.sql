-- pgTAP for 0020 — the pages stay readable, the account ids do not.
begin;
select plan(14);

select ok(not has_column_privilege('anon', 'public.site_sections', 'updated_by', 'select')
      and not has_column_privilege('authenticated', 'public.site_sections', 'updated_by', 'select'),
  'no browser may read who changed a section');

select ok(not has_column_privilege('anon', 'public.certification_state', 'reviewer_one', 'select')
      and not has_column_privilege('anon', 'public.certification_state', 'reviewer_two', 'select')
      and not has_column_privilege('authenticated', 'public.certification_state', 'reviewer_one', 'select')
      and not has_column_privilege('authenticated', 'public.certification_state', 'reviewer_two', 'select'),
  'no browser may read who the reviewers are');

select ok(has_column_privilege('service_role', 'public.certification_state', 'reviewer_one', 'select'),
  'the server side still can');

set local role anon;
select throws_ok($$select updated_by from public.site_sections$$, '42501', null,
  'a visitor asking who changed a section is refused');
select throws_ok($$select reviewer_one from public.certification_state$$, '42501', null,
  'a visitor asking for a reviewer is refused');
select throws_ok($$select * from public.certification_state$$, '42501', null,
  'asking for everything is refused too, not quietly trimmed');
select lives_ok($$select key, label, group_name, needs_safeguarding, state, updated_at from public.site_sections$$,
  'a visitor can still read the sections, in the columns /admin/sections asks for');
select lives_ok($$select module_id, issuing, human_review, rubric_published, sample_agreement, guardian_path_tested, copy_corrected, note, updated_at from public.certification_state$$,
  'a visitor can still read why certification is closed');
select is((select count(*)::int from public.section_states()), 11, 'the public section list still answers');
select ok(not public.certification_open('e7'), 'the certification gate still answers');
reset role;

set local role authenticated;
select throws_ok($$select updated_by from public.site_sections$$, '42501', null,
  'signing in does not reveal who changed a section');
select throws_ok($$select reviewer_two from public.certification_state$$, '42501', null,
  'signing in does not reveal a reviewer');
select lives_ok($$select key, state from public.site_sections$$, 'a signed-in person can read the sections');
select lives_ok($$select module_id, issuing from public.certification_state$$, 'a signed-in person can read the gate');
reset role;

select * from finish();
rollback;
