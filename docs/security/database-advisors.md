# Database advisors: what Supabase's checker said, and what was decided

Supabase runs its own checker over the database (Dashboard, Advisors). On **7 December 2026** it reported the items below.
Each was either fixed, or accepted on purpose with a reason. An item left unexplained is a risk nobody has looked at,
so this page is the record. It is reviewed when the database passes 100,000 rows, when the plan changes, and each quarter.

## Fixed (migration 0022)

| Check | Was | Now |
|---|---|---|
| Auth RLS initialization plan (15 policies) | `auth.uid()` was asked once for every row examined | `(select auth.uid())`: asked once per query. The rule is identical; a test (`0012_advisor_fixes.sql`) fails if a bare call returns. |
| Extension in public (`citext`) | The case-insensitive text type and its operators sat in the public schema, where they could be called as `/rest/v1/rpc/...` | Moved to the `extensions` schema. Columns, indexes and functions are unchanged. **Later migrations must write `extensions.citext`.** |

## Accepted on purpose

| Check | Why it is acceptable | What keeps it so |
|---|---|---|
| Public can execute SECURITY DEFINER function (6): `certification_open`, `has_role`, `report_post`, `rooms_open`, `section_states`, `security_mode` | Each returns a yes/no or a state the public pages show, or (`report_post`) lets anyone, including a child with no account, report a post. `has_role` must stay callable: the row rules for public tables evaluate it for visitors. | A test fails if a seventh function becomes callable by a visitor. `report_post` has its own ceilings (migration 0019). |
| Signed-in users can execute SECURITY DEFINER function (57) | The design is that browsers never write to a table: every change goes through a function that checks who is calling, inside the function. Those checks are what the functions are for. | `0011_signed_in.sql` calls the staff functions as a learner, a volunteer, an administrator, a former administrator and an owner, and expects each refusal. `0021` closed the three that trusted what they were told. |
| Leaked password protection disabled | Lrnon has no passwords: sign-in is Google, GitHub, or a one-time link by email (`AccountPanel.tsx`). The check has nothing to protect. It is also a paid-plan feature. | If a password sign-in is ever added, enable it first (Pro plan). |
| Unindexed foreign keys (32) | Information level. The database is 15 MB; every one of these tables holds a few hundred rows at most. An index on each would slow every write for no gain. | Revisit at 100,000 rows in any table, starting with `posts`, `reports`, `attempts`, `admin_audit`. |
| Unused indexes (17) | Information level, and the database has had little traffic: an index is "unused" before anyone has asked the question it answers. Dropping them now would be guessing. | Revisit after 90 days of real traffic. |
| `sky_gate_stats()` is readable by any signed-in person | It returns five aggregate counts about the review of Sky's answers and no personal data. The admin screen needs it as a signed-in administrator. | Low. Gate it when the Sky review passes 100 reviews. |

## Not Supabase's checker, but found with it

- The Free plan has **no automatic backups**, and pauses a project after a week of low activity. See
  [owner-checklist.md](owner-checklist.md), section 4, and `scripts/backup-supabase.mjs`.
- The site's own **cross-site request** record now keeps the site a refused request claimed to come from, and a coarse
  kind of client (crawler, headless browser, script, ordinary browser), never an address. `/admin/security` shows
  the counts; the details are in `security_events.detail`.
