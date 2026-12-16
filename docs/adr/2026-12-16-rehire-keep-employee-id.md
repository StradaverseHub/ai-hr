# Rehired may keep the previous Employee ID: one person per Employee ID (board a1412a3d)

Date: 16 December 2026. Status: built on branch `claude/rehire-keep-id-a1412a3d` for review. Not merged, installed or
accepted. Migration: `9690_employee_code_one_person` (journal index 13090, timestamp 1795495009690, allocated by the
staging release coordinator; see docs/MIGRATION-ALLOCATION.md). The approved plan on board item a1412a3d (revision 1)
is the requirement. This record grants no deployment authority.

Supersedes the Consequences line "Keeping the old Employee ID ... not built" and the "new Employee ID" part of decisions
2 and 4 of [ADR 2026-11-15 Rehired](2026-11-15-rehired-movement.md). Everything else in that record stands: Rehired is
still a new EMPLOYMENT of the same PERSON, the previous period is never written, and Roll Back voids only the new period.

## Context

Rehired gave the returning employee a new Employee ID because `employment_employee_code_uq` (0003) allowed one
employment per ID, and every import finds the employee by Employee ID. HR asked to keep the old staff number, which is
usually what staff and payroll expect. Keeping it means an Employee ID can name several periods of one person, so
every place that turns an Employee ID into an employment has to choose a period, deterministically.

## Decisions

1. **One PERSON per Employee ID.** `employment_employee_code_uq` is replaced by
   `employment_employee_code_person_ex`: `EXCLUDE USING gist (tenant_id WITH =, employee_code WITH =, person_id WITH <>)`.
   The same person's periods may share an ID; two different people never can, even through a direct insert (23P01).
   NULL codes never conflict, as before. A btree `employment_employee_code_idx (tenant_id, employee_code)` keeps every
   equality lookup on the access path it had. `lib/public-error.ts` gives this 23P01 the duplicate sentence, not the
   date-overlap one; `core/workforce-code.ts` reports it as "already in use".
2. **The claim knows the person.** `app.employee_code_claim` gains an optional fifth parameter `p_same_person`. With
   it, that person's ENDED periods (the earliest of resignation date, last working day and termination date on or
   before today's HR date) do not claim the code; their open period, every other person and every draft reservation
   still do. Without it the answer is exactly today's, so every existing caller (hire, drafts, import, Employee ID
   correction, the assistant) is unchanged. Only Rehired Keep passes it. Correcting an Employee ID on the detail page
   therefore still refuses the same person's other period: Keep is the one way to share an ID.
3. **Rehired: Keep (default) or Use new.** `employeeIdMode: 'keep'` takes the previous period's stored code and
   re-checks the claim with the person inside the transaction (`core/rehire.ts rehireEmployeeCodeTx`); a draft
   reservation or an open period refuses it (`employee_code_taken`). A previous period without an Employee ID refuses
   Keep with the new `employee_code_missing_on_previous`, and the form does not offer it. A legacy code that is not in
   the canonical form cannot be carried as the same ID (`employee_code_invalid`). Use new keeps the Create Employee rule
   (`resolveEmployeeIdMode`): required when typed, refused when held by anyone (including the person's own previous ID,
   which is Keep's) or reserved by a draft; read-only next number where the numbering forbids manual entry. The Rehired
   event payload records `employeeIdChoice` (`keep` or `new`). Roll Back is unchanged: it voids the new employment,
   which releases only that row's code (0676 void columns); the previous period keeps its ID and Keep works again.
4. **One shared resolver.** `lib/employee-code-period.ts` (pure) and `core/employee-code-subject.ts` (SQL period
   columns, `choosePeriodRowsTx`) are the only place that chooses a period for an Employee ID:
   - a dated row goes to the first period, in time order, whose end is on or after the date; an undated row goes to the
     newest period; a month or range goes to the one period that overlaps it (two overlapping periods refuse);
   - a period's end is the earliest of resignation date, last working day and termination date. Start dates are not
     used to order periods (an earlier Group Join Date moves `hired_on`; a transfer moves `join_date`);
   - candidates of two different people (a case-folded key), or two OPEN periods of one person, are ambiguous: the row
     is refused with the caller's own message, never silently picked;
   - the rule is for Employee ID matches only. Email and IC matches can find a person's concurrent employments and keep
     their "more than one" refusal.
   It resolves among the rows the caller read, under the caller's visibility (row security, company scope). It is
   set-based: one read per import, then per-row resolution in memory (one extra statement for the bank section's keys
   held by more than one row).
5. **Matchers routed through it.** Section imports and bank subjects (`core/import-sections.ts`), leave (Employee ID
   level), leave history (leave start date), leave B/F (1 January of the B/F year), clocking (Employee ID level, the
   clocking day), payroll history (the payroll month), payroll transactions (newest), movement import (every row's
   effective date must name the same period), information correction (Effective Date), cost allocation (effective date
   within the proven company), roster, attendance card, personnel register (newest), the employee import's Direct
   Superior (the row's hire date), OneHR reminders and panel administration (the cycle's participant), the OneHR KPI
   import (the cycle's participant, the active matrix manager), and `app.probation_form_import` (newest period;
   distinct people for the case-insensitive fallback). The company-correction duplicate check ignores the same
   person's earlier period.
6. **A shrink-only ratchet.** `test/employee-code-resolver-ratchet.test.ts` finds Employee ID lookup sites in app,
   components, core, lib and packs (Drizzle filters on an employment's `employeeCode`, SQL filters on `employee_code`,
   `...ByCode` maps and functions, find/filter comparisons of `employeeCode`) and requires a reviewed entry with an
   exact count and a reason in `test/fixtures/employee-code-matchers.json`. Entries record whether the file is routed
   through the resolver. Growth, stale entries and empty reasons fail.
7. **Form.** The Rehired form's Employee ID section is a radio pair (Keep, default, with the previous ID read-only; Use
   new, with the "Enter new Employee ID" box, required), a "The new employment period will use {code}" line, and
   per-field errors under the box. The choice and the typed value live in state and survive a refused save. Strings in
   all six locales with `[[legalEntity.*]]` tokens; the people guide's movement paragraph explains the choice.

## Release

`ADD CONSTRAINT ... EXCLUDE` and `DROP INDEX` take ACCESS EXCLUSIVE on `employment`, which almost every page reads. An
exclusion constraint cannot be built CONCURRENTLY or attached from a prebuilt index, and drizzle-kit applies a release's
migrations in one transaction, so the lock is held from the gist build until that transaction commits. The migration
puts these statements last, after the function changes, and 9690 is the highest number reserved. The btree build runs
just before them under SHARE (writes wait, reads continue); the gist build is the work done under ACCESS EXCLUSIVE.

Measured by `test/employee-code-one-person-migration.test.ts` on the CI PostgreSQL (Actions run 49800791351, 16
December 2026; one tenant of 30,000 employments with 500 shared IDs, plus a second tenant of 500: 30,500 rows): btree
build 54 ms, exclusion (gist) build 1,705 ms. The gist build is roughly proportional to the row count, so staging's
3,029 employments (16 December 2026) would hold the lock for about 0.2 s. The production row count has not been read
for this change. With the constraint in place an Employee ID lookup was planned on the gist index
(`employment_employee_code_person_ex`), not a sequential scan; the btree index stays as the cheaper equality path for
the planner to choose. `lock_timeout` 5 s bounds the WAIT for the lock: a long transaction already holding `employment`
makes the migration fail and roll back whole, rather than queueing every reader behind it.

Therefore the lock is short at staging scale but NOT negligible at larger scale: about 1.7 s per 30,000 employments,
during which every request that reads `employment` waits (no error, a pause), plus whatever the rest of the release's
migration transaction takes after it. Release guidance:

- staging: the ordinary staging window is enough;
- production: read the installation's employment count before scheduling. Up to about 10,000 employments (well under a
  second) the ordinary release is acceptable; above that, plan the release for a quiet window and expect a pause of
  roughly 1.7 s per 30,000 rows;
- do not combine 9690 in one release with a slow migration: the lock is held until the whole migration transaction
  commits.

## Consequences and limits

- Personnel lists, searches and exports show both periods of a kept ID, as they show any rehired employee's periods.
- Pasted Employee ID lists (`lib/employment-selection.ts`) report a key held by two rows of the caller's list as
  unrecognised; the picker reaches the period meant. Resolving same-person keys there is left as remaining work.
- The resolver chooses among the rows the caller can see: an administrator who sees only one period gets that one.
- A OneHR panel or reminder row whose ID names two periods both in the cycle is refused with a message.
- The card guard (0574) refuses a Keep when the previous period's card ID equals the code and that period has no
  termination date: the same identifier cannot be an open period's card and another open period's Employee ID.
- Leave B/F resolves the period as of 1 January of the B/F year (the file carries a year, not a date). For an
  anniversary leave cycle that is an approximation: a B/F row for the year of the rehire lands on the period current
  on 1 January, which may be the previous one.
- New translations in all six locales need translation review.
