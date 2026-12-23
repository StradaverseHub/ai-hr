# HR administrators read and write only their companies' people in the remaining person and payroll rules (board 0bf0b3f9 follow-up)

Date: 22 December 2026. Status: built on branch `claude/admin-scope-followup-0bf0b3f9` for review, stacked on
`claude/employee-data-access-0bf0b3f9`. Not merged, installed or accepted. One migration,
`10380_admin_scope_followup` (PROVISIONAL number). Owner request, 22 December 2026: "Fix the other nine access rules as
one follow-up". This record grants no deployment authority.

Follows [Employee data access panel](2026-12-21-employee-data-access-panel.md) ("Sweep findings", D3), which scoped
`person_rls` and `employee_statutory_my_rls` (10360) and listed nine further rules. Leaves
[ADR-0182](0182-audit-trail-company-scope.md) Phase 2 to its own approval.

## Context

`app.is_admin()` (0016) is true for an `hr_admin` grant of any company. A rule whose arm is a bare `app.is_admin()`
therefore lets an HR administrator scoped to company C1 read, and often write, rows of people of company C2 in the same
customer. 10360 fixed the person and statutory rules. The 10360 focused test lists the rest (`[10360 follow-ups]`), and
the WITH CHECK of the two 10360 rules still accepted any administrator.

## Decision

Each bare arm becomes `(SELECT app.is_group_admin()) OR ((SELECT app.is_admin()) AND <the row belongs to a company the
caller administers>)`, the same shape as 10360:

| Rule | Change | Company set |
|---|---|---|
| `employee_dependent_rls`, `person_emergency_contact_rls`, `person_photo_rls` | USING: group administrator, or a scoped administrator for persons with no employment (their own people already pass `visible_person_ids()`). WITH CHECK: group administrator, or a scoped administrator for a person employed in their companies or with no employment; contacts keep the employee's own `is_self_person` arm | `admin_company_ids()` |
| `employee_tp3_rls`, `tp1_relief_rls` | As above, USING and WITH CHECK. `tp1_relief`'s WITH CHECK (was per-row `can_see_person`) becomes the same text as its USING | `payroll_admin_company_ids()` (see reliance) |
| `overtime_assignment_employment_read` | The bare arm becomes the group administrator; visible-employment and payroll arms stay | n/a |
| `payroll_employee_result_history_rls`, `pii_key_rls` | USING and WITH CHECK: group administrator, or a scoped administrator for an employment of their companies | `admin_company_ids()` |
| `person_rls`, `employee_statutory_my_rls` | WITH CHECK only: group administrator, or a scoped administrator for a person of their companies or with no employment (`person_rls` keeps the person's own arm) | `admin_company_ids()` |
| `domain_event_read` | **Not changed: owner decision below** | |

A person employed in C1 and C2 stays visible to the C1 administrator through the C1 employment. Persons with no
employment (login-only persons, a hire's person row before its employment) stay visible and writable for every HR
administrator, as 10360 decided. The migration guards every replaced clause on its exact installed text (compared after
PostgreSQL's own rendering) and raises on any difference; it changes no other arm, role, command or policy.

## Reliance analysis

SECURITY DEFINER readers bypass these rules; only readers running as the signed-in user (`withTenant`) are affected.

- **Family, emergency contacts, photo.** Database readers (Information report 0698, assistant checks 0825/0827,
  `access_workforce_maintain_record` 5005, family relief sync 0683/5002, import release 5063, contract form sources
  6388–6411) are definers. Application readers (personnel page and list, directory, org chart, photo route, Home, `/me`,
  profile approvals, import, PDPA erasure) run as the user and show the person's name from `person` beside the row; after
  10360 a scoped administrator already cannot see another company's person, so the narrower rules hide nothing they
  could otherwise show. Photo approval requires HR of the subject's company (`profile_route_principal`, 0579). No screen
  shows a colleague's photo across companies through these rules (ADR-0135 keeps the photo route's own
  self/admin/directory check). Hires write these rows after the employment exists in the same transaction, so they pass.
  The native photo save already refuses another company's person exactly like an unknown person
  (`assertWorkforcePersonTx`), and the test pins that.
- **TP1 relief and TP3.** Group tax opening (7590) and the TP3 private drafts (5004) are definers. Payroll's TP1 prefill
  (`core/payroll.ts` `prefillTp1FromSelfRelief`, `generatePayslips`), PCB detail and the TP3 readiness check run as the
  user. A person who is HR administrator of C1 and Payroll partner of C2 reads C2's TP1/TP3 today only because
  `is_admin()` is true for them; scoping to `admin_company_ids()` would silently drop approved TP1 relief from the C2
  payroll they run. So the company set for these two rules is `payroll_admin_company_ids()` (8210), which for an HR
  administrator holds every company they administer plus their Payroll-partner companies: the flow is kept, and the
  test pins it.
- **Overtime assignment members.** No application code reads the table; the only reader under the user's rules is the
  invoker constraint trigger `app.check_overtime_assignment_final()` (0551), which counts members after an assignment
  insert or update. Assignment commands already require administering every version company, and
  `visible_employment_ids()` holds every employment of those companies, so the count matches. Edge case recorded: if a
  member later transfers to a company the administrator does not administer, closing or cancelling that assignment would
  fail with 23514 for that administrator (a group administrator or the new company's administrator can still do it).
- **Payroll result history.** Every reader and writer runs as the user behind `requireAdmin` pages or
  `assertPayrollPermission`; a batch belongs to one company; the 0951/7060 tax-basis trigger is a definer. The anchor is
  the employment's current company, the same anchor as `payslip_rls`, so an employee who transferred out disappears from
  the old company's administrator here exactly as their payslip already does. Known edge: deleting a draft whose history
  rows belong to an employee who has since transferred out would leave those rows for that administrator (the payslip
  rows already behave the same way).
- **PII keys.** Holds per-subject data keys wrapped under the application's secret; only `erasePersonPii` uses it in
  production (`shredSubjectInTx`), and its admission (`access_privacy_erasure_begin`, 0579) already requires
  administering the subject's company. Seal/unseal are used only by tests. Scoping it removes a cross-company
  administrator's ability to see whether another company's person was erased, or to mint or shred their keys, and breaks
  no flow. Keys whose subject employment is voided or removed stay visible to group administrators only.
- **Person and statutory WITH CHECK.** Hiring inserts the person before the employment; the new person has no employment
  and passes. Statutory setters already require `is_admin_for(company)` (10360's not-found refusal), so the narrower
  check only closes the raw-SQL insert for another company's person that 10360 reported.
- **Domain events (not changed).** `domain_event_read` is read as the user by about fifteen features: delete-safety
  checks (termination reasons, movement types), repeat-submit receipts (chat import, attendance workflow saves), payroll
  audit capture and controls, payroll run "processed at", catalogue "last updated", AI Centre, agent registry, last
  sign-in and the notifications cursor. About 700 of about 1,770 event writers record neither a company nor a subject,
  and every `INSERT … RETURNING` of an event (32 `returnId` callers, every AI Centre event) needs the new row to pass the
  SELECT rule. Scoping it like the others would break those writes for a company-scoped administrator. The 8040 audit
  anchors also pin a digest of every domain_event SELECT rule and would fall back to legacy, and their payload-company
  definer assumes this rule. ADR-0182 already makes narrowing it a separate, owner-approved Phase 2.

## Read cost

No per-row authority call is added (`test/read-cost-policy-authority.test.ts`); two leave WITH CHECK
(`tp1_relief_rls` and `employee_statutory_my_rls` lose `app.can_see_person`), and the allowlist shrinks by those two. The
new pieces are InitPlans, a hashed sub-plan over `employed_person_ids()` and, for a scoped administrator only, a
correlated `EXISTS` on `employment`. `test/admin-scope-followup-10380-timing.test.ts` times the old and new USING texts on
the 71-company / 1,000-employment fixture for the group, all-companies, one-company administrator and an employee; the
measured table is in the branch report (lines `POLICY_TIMING_10380`). Measured on Actions (run 50867038859): the group and
all-companies administrators read at the old cost or less (result history and PII keys got cheaper); the one-company
administrator's reads narrow to their company and mostly got cheaper (emergency contacts 165 to 12 ms, result history
136 to 14 ms). One known cost: an employee counting the whole photo table went from 0.6 to 45 ms at 1,003 photos,
because the restrictive `access_person_photo_current_read` clause (`app.principal_snapshot_current()`, 0579) now runs on
every photo row instead of only the employee's own. No screen reads photos that way; the one-person read (the photo route
and directory) is timed separately and keeps the old cost. That restrictive clause is also why the all-companies
administrator's whole-table photo count takes about 3.3 s under both the old and the new text: a pre-existing cost, not
changed here.

## Owner decisions

1. **`domain_event_read`.** Options: (a) leave it, recording the cross-company event visibility as accepted until
   Phase 2 (current state); (b) narrow only events whose subject employment is in another company, keeping subject-less
   events: `(SELECT is_group_admin()) OR (is_admin() AND (subject_employment_id IS NULL OR subject_employment_id =
   ANY(visible_employment_ids())))`. That hides other companies' per-employee events while keeping RETURNING writes,
   delete-safety, payroll audit and AI Centre, but needs the 8040 digest re-pinned, a review of the anchor set's
   payload-company arm, and acceptance that delete-safety no longer sees codes used only on other companies' employee
   events; (c) do ADR-0182 Phase 2 first (definers for the whole-ledger readers, a company on subject-less events), then
   narrow fully. Recommended: (b) as its own change after this one, or (c) if Phase 2 is already planned.
2. **Payroll partners on TP1/TP3 and result history (pre-existing, not changed here).** A Payroll partner who is not an
   HR administrator anywhere reads no TP1/TP3 rows of their payroll companies (the rules have no payroll arm), so their
   PCB runs appear to ignore approved TP1 relief and the TP3 readiness check; they also cannot read or write payroll
   result history. Adding a payroll arm (`payroll_admin_company_ids()`) would close that gap but widens access to TP1/TP3
   and before/after payslip snapshots: a behaviour change for the owner to approve.
3. **PII key custody.** Scoped here like the others. A stronger custody model (group administrator only, erasure through
   a definer) is possible but changes who may run an erasure.

## Consequences

- Company-scoped HR administrators stop seeing and writing other companies' TP1, TP3, family, emergency contacts,
  photos, overtime assignment members, payroll result history and PII keys on every installation that applies 10380.
  It needs the usual staging acceptance before any production install, together with 10360.
- `test/employee-own-data-sweep.test.ts` seeds an other-company employee's row in each of these tables and proves the
  scoped administrator reads none of them, with no acknowledgement.
