# Employee data access is shown, not configured, in Security Center; one sweep proves it (board 0bf0b3f9)

Date: 21 December 2026. Status: built on branch `claude/employee-data-access-0bf0b3f9` for review. Not merged,
installed or accepted. No migration. The approved plan on board item 0bf0b3f9 (revision 1) is the requirement, with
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
