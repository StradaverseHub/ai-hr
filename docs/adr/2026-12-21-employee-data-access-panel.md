# Employee data access is shown, not configured, in Security Center; one sweep proves it (board 0bf0b3f9)

Date: 21 December 2026. Status: built on branch `claude/employee-data-access-0bf0b3f9` for review. Not merged,
installed or accepted. One migration, `10360_person_statutory_admin_scope` (PROVISIONAL number), fixes the leak the
sweep found (owner "Fix the leak", 21 December 2026, D3). The approved plan on board item 0bf0b3f9 (revision 1) is the requirement, with
the owner decisions D1–D3 taken as the plan recommended. This record grants no deployment authority.

Amends nothing. It records how [ADR-0135](0135-configurable-access-enforcement.md) (configurable access) and
[ADR-0052](0052-hierarchy-visibility-and-delegation.md) (reporting-line visibility) are presented to administrators.

## Context

The reporter asked that the Employee role give every employee their own records in every module and nobody else's
unless separately authorised. That is already the enforced rule: `app.can_see_employment` admits a row when the login's
person owns the employment, when the caller administers its company, or through the administrative-manager and
head-of-department branches of ADR-0052. Own-record access is the login's link to its person, not a Security Center
capability. Security Center's tick grid lists only capabilities, so for the Employee role it looked empty, as if an
employee could see nothing, and nothing in the product said what the role actually sees.

## Decisions

1. **Presentation only.** Each Role / User Group page shows a read-only "Employee data access" panel above the tick
   grid, the same in view and edit modes, with no input, no command, no catalogue entry and no new query. It is fed by
   the grants the page already loads.
2. **Own record is not a tick (D2).** It reads "Always on". Switching it off would break self-service, leave and
   payslips. Hiding or locking individual fields stays in People › Settings › Profile Requests, which the panel links.
3. **Reporting line is separately authorised (D1).** Line managers and heads of department see their reports through
   the organisation structure, not through a role. The panel says so; nothing changes what managers see.
4. **Company.** The panel lists the role's own saved grants with their company scope (`roleCompanyGrants` in
   `lib/access-role-matrix.ts`, which excludes the protected recovery authority as the matrix does), or "None".
5. **One sweep, generated from the registries.** `test/employee-own-data-sweep.test.ts` signs in as an ordinary
   employee on real fixtures (restricted runtime role, no mocked RLS) and (a) counts, in every table the application
   role can read that names an employment or person, the rows of people the actor must not see; (b) calls the reader
   of every Function Access screen reached by every role, every mobile v2 GET endpoint, every assistant tool and every
   pack read contract, for the employee's own record and naming a colleague's. Its case list is
   `test/helpers/employee-own-data-sweep-cases.ts`; `test/employee-own-data-sweep-registry.test.ts` fails when a
   scopedSession screen or a mobile v2 GET route has no case.
6. **A leak found by the sweep is fixed before release (D3)**, in the owning module with its own test, and reported.

## Consequences

- Function Access gains the scope notes for Org Chart and Employee Master Reports.
- New wording in all six locales; the non-English translations need translation review.
- A new screen reached by every signed-in role, or a new phone endpoint, needs a sweep case before the build passes.

## Sweep findings (21 December 2026)

- **Leak, fixed in 10360 (D3; owner "Fix the leak", 21 December 2026): a company-scoped HR administrator read other
  companies' people and statutory identifiers.** An HR administrator scoped to company C1 read `person` and
  `employee_statutory_my` rows (IC/passport, EPF, SOCSO, tax and bank numbers) of an employee of company C2 in the same
  group. Both rules admitted any caller for whom `app.is_admin()` is true, which (0016) is any `hr_admin` grant of any
  company; 0492 had scoped the payroll arm of the statutory rule and kept this one.
  `db/migrations/10360_person_statutory_admin_scope.sql` replaces only that arm in both rules:
  - the group administrator (`app.is_group_admin()`: a group-wide `hr_admin` or a `super_admin`, exactly the grants for
    which `app.is_admin_for` is true for every company) sees every row, as before;
  - a company-scoped HR administrator sees the people with an employment in a company they administer (descendant
    companies included, as `app.is_admin_for` answers), whatever its status, and persons with no employment at all.
    For `person` the first part is the existing `app.visible_person_ids()` arm; for statutory it is an employment in
    `app.admin_company_ids()`. A person employed in both C1 and C2 stays visible to the C1 administrator.
  - Every other arm, WITH CHECK, the roles and the commands are unchanged. `person_rls` keeps being assembled from its
    7460 read-switch pieces (piece 1 rewritten), so the 7910 `person_admin_companies` step still switches.
- **Who relied on the removed arm** (reviewed before the change):
  - Persons with no employment: login-only persons (0612) and a hire's person between `INSERT … RETURNING` and its
    employment (`core/org.ts` `hireEmployee`). Kept visible to every HR administrator of the tenant through
    `NOT (id IN employed_person_ids())`: a definer read once per statement (so a hidden other-company employment still
    counts) and phrased so a row the statement is inserting passes. Import (`core/employee-import-set.ts`) inserts persons
    without RETURNING and statutory rows after their employments, and its staged rows are hidden by their own
    import-pending rules either way.
  - Terminated people and people transferred or rehired across companies stay visible through any employment in the
    administrator's companies (the admin arm of `app.visible_employment_ids()` has no status filter). Rehire already
    requires Workforce maintain on the previous period. An administrator of C1 alone no longer reads a C2-only person.
  - Readers that already run as `SECURITY DEFINER` bypass row security and are unaffected. The payroll and performance and
    compensation arms were already company-scoped and are unchanged.
  - Visible consequence: names of people outside the administrator's companies read through `person` alone (for example
    the creator of a payroll run who is employed only in another company) are now blank for a company-scoped
    administrator, as they already were for every non-administrator. Joins through `employment` were already scoped by
    `employment_rls`.
- **Read cost:** no per-row function with a row column is added; the new pieces are InitPlans and one hashed sub-plan per
  statement, reached only by a company-scoped HR administrator. `test/person-statutory-admin-scope-10360-timing.test.ts`
  times old and new text on the 71-company scale fixture. The arm reads `app.admin_company_ids()`, the once-per-statement
  `is_admin_for` set, so it benefits from the access-primitive sweep's `is_admin_for` fast path (ADR 2026-12-14, Part 1.2)
  without depending on it. Measured on Actions (run 50834021976, 1,000 employments): the group, all-companies and
  employee readers are unchanged; a one-company administrator's person read went from 0.6 ms to 177 ms, statutory from
  4 ms to 192 ms, and employment joined to person from 161 ms to 326 ms. Their old person reads were cheap only through
  the leaked arm; rows outside their companies now take the 7910 person_admin_companies step, which in legacy mode is
  evaluated per employment row. Switching that step to precomputed is the existing remedy and needs its own operator
  decision. Recorded as a known cost, not hidden.
- **Read cost, durable fix (10450, 22 December 2026, number assigned by the staging orchestrator):** the batch26 gate then timed out
  (`test/workforce-employment-access-set.test.ts`): under stale statistics the employment/person join nested-looped
  person per employment, and every person row outside a one-company administrator's companies ran the linear
  `= ANY (visible persons)` and the correlated EXISTS (CI: 16,001 ms against 645.8 ms before 10360). PR 639 rewrote one
  reader. `10450_person_rls_scoped_admin_cost` restates `person_rls` with the same rows for every reader: a company-scoped
  HR administrator is decided by the employment-less set, the visible-person set and the administration term's
  employment set, each hashed once per statement, and never reaches the per-row arms; everybody else keeps 10360's arms.
  The employment set is a second piece of the 7910 `person_admin_companies` step, so both modes and the operator
  comparison cover it. `test/person-rls-scoped-admin-cost-10450.test.ts` proves row equivalence per persona in both step
  modes and times old and new text at 3,100 employments under stale and analyzed statistics.
- **Not changed, follow-ups for the owner:** WITH CHECK of both rules still accepts any HR administrator
  (`app.is_admin()`), so a company-scoped administrator could insert a statutory row for a person of another company who
  has none (an UPDATE needs the row to be visible, which it no longer is). Other read rules on employee or person data
  that still have an unscoped `app.is_admin()` arm are printed by `test/person-statutory-admin-scope-10360.test.ts`
  (`[10360 follow-ups]`). On 21 Dec 2026 that list was nine rules: `employee_tp3_rls`, `tp1_relief_rls`,
  `employee_dependent_rls`, `person_emergency_contact_rls`, `person_photo_rls` (unscoped administrator arm beside the
  visible-person set); `domain_event_read` and `overtime_assignment_employment_read` (beside the visible-employment set);
  `payroll_employee_result_history_rls` and `pii_key_rls` (administrator only, any company). Each needs the same scoping
  as a separate owner-approved change.
- **By design, recorded in the sweep:** the tenant's login directory (`app_user`, tenant_isolation 0016) is readable by
  every login of the same tenant; a line manager is the derived head of department of everyone in their department
  (0109/0121, D1), so sees their employment, leave, attendance and claims, never their payslip, statutory or pay rows.
- **Readers:** no screen reader, phone endpoint, assistant tool or pack read contract returned a colleague, another
  company or another tenant to an ordinary employee, and each returned the employee's own record where it has one.

## Who did this: actor names (owner 22 December 2026, option A "Show name only")

With 10360 a company-scoped administrator no longer reads the person row of an actor outside their companies, so
history screens that joined `app_user` to `person` under the reader's row security showed a raw login id or a blank.
10360 therefore also adds `app.actor_display_names(uuid[])`: login id to the person's current full name, nothing else.

- **Who may call it:** any signed-in user of the tenant (EXECUTE to `ai_hr_app` only, never PUBLIC). The function only
  maps login ids of the caller's tenant to names; it grants no row. Each screen keeps its own authorization and decides
  which history rows, and so which actor ids, a reader sees, so a name is shown only beside a row the reader is
  already allowed to see. Names are not treated as private between companies of one group: the tenant's login
  directory is already readable by every login (sweep, by design).
- **Bounds:** 2,000 distinct ids per call (one page, `lib/pagination.ts` ALL_ROW_CEILING), more refused; one
  set-based statement; voided persons stay unnamed; other tenants' ids return nothing; it does not depend on, and does
  not open, the caller's view of the person row.
- **Ratchets:** it calls no per-row access function, so the function-authority ratchet needs no entry and no owner
  exception; it reads no policy.
- **Readers switched (one call per page through `core/actor-display-names.ts`):** payroll tax-basis batches, history
  and notices, and queued group runs; the job architecture and job document reviewer pickers; the Audit Trail lists;
  back pay runs; earned-leave (TOIL) credit history; attendance application history; compensation history. The other
  readers that join `app_user` to `person` for a name are listed in the build report as remaining.
- **Audit Trail cost:** the Audit Trail page keeps its budget of one page statement plus its count. The name is an
  output expression of the page statement (evaluated only for the rows returned, one id per call), and the User
  filter names its actors in the same statement, in parts of at most 2000 ids, so the dropdown and the rows agree.

## Plan notes

- Stage 3 needed one migration after all; the plan assumed none. It is the D3 fix above, with its own focused test
  (`test/person-statutory-admin-scope-10360.test.ts`) and timing evidence, and the sweep now passes with no
  acknowledgement for it.
- Release: 10360 changes who can read person and statutory rows on every installation; company-scoped HR administrators
  will stop seeing other companies' people. It needs the usual staging acceptance before any production install.
