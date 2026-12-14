# Auto SOCSO category for foreign workers follows their PERKESO entry age (amends #156 and item a7271737)

Status: accepted. The reporter approved plan revision 1 of board item f9b437f4 on 15 December 2026. Built on branch
`claude/socso-foreign-f9b437f4`. Release state is recorded on the board and in release records, not here.

## Context

PERKESO has two contribution categories. The First Category covers Employment Injury and Invalidity, and both the
employer and the employee contribute. The Second Category covers Employment Injury only, and only the employer
contributes. SKBBK (Lindung 24 Jam, Akta A1788) is a separate leg that the employee pays on top, in either category.

Under #156 and item a7271737, the "Auto" SOCSO category gave:

- the Second Category from age 60;
- the Second Category for every non-citizen, at any age.

Manual First, Second and No contribution override Auto.

That rule for non-citizens was an approximation, and `docs/architecture/STATUTORY-SOURCES.md` §3, sign-off item (2),
already named it as one. PERKESO decides a foreign worker's category by their age when they **first entered** the
scheme:

- first entered before age 55: First Category;
- first entered at 55 or older, or now 60 or older: Second Category.

So a foreign worker who joined at 30 was underpaid in the Invalidity scheme for every month. The reporter asked for
the rule to be corrected.

## Decision

1. **Citizens and permanent residents are unchanged, byte for byte.** They are on the First Category, and on the
   Second Category from age 60 at the end of the period.
2. **Non-citizens on Auto are judged by their entry age.**
   - The entry date is the new statutory fact "Date first registered with PERKESO"
     (`employee_statutory_my.perkeso_first_registered_on`, nullable, person-owned, migration 9210).
   - When that date is blank, the entry date is the run employment's own Group Join Date (`employment.hired_on`, the
     employee's first day anywhere in the group). It is already on the run row, so no extra read is needed.
   - It is deliberately not the earliest `hired_on` across the person's employments. That minimum would be read under
     the processing session's company scope, so a company-scoped operator and a group administrator could produce
     different SOCSO amounts for the same authorized run. Payroll figures must not depend on who processes the run.
   - The entry age is the number of full years from date of birth to the entry date (`fullYearsBetween` in
     `lib/hr-date.ts`).
   - The worker is on the First Category when the entry age is under 55 and their current age is under 60. Otherwise
     they are on the Second Category.
   - With no date of birth, the entry age cannot be stated. The Second Category is kept, which is what Auto did for
     every non-citizen before this change.
3. **The rule lives in the country pack.** It is the pure leaf `localization/my/socso-category.ts`. The kernel reaches
   it only through `pack.payroll.autoSocsoCategory`.
   - Money still comes only from the PERKESO band tables (`MY_SOCSO_CATEGORY1` and `MY_SOCSO_CATEGORY2`, with the SKBBK
     overlay). No contribution is computed from a percentage.
   - EIS stays off for non-citizens.
   - SKBBK stays an employee-only leg, governed by its own switch.
   - No Phase 2 or Phase 3 SKBBK values are added.
4. **The basis is recorded, never recomputed.** For a non-citizen on Auto, the statutory trace stores
   `socso.categoryBasis`, which holds:
   - the rule;
   - the entry source: `recorded`, `estimated_from_hire` or `unknown`;
   - the entry date;
   - the entry age.

   No arithmetic reads it. Manual selections, citizens and PRs carry no basis.
5. **Payroll checks.** Three checks use the existing mechanism. They depend on the data, and a reviewer can mark each
   one as expected.
   - `socso-entry-date-estimated`: the category rests on the Group Join Date estimate.
   - `socso-entry-age-unknown`: there is no date of birth.
   - `citizenship-nationality-mismatch`: the nationality is not Malaysian, but EPF citizenship is set to citizen.
6. **Reprocessing.**
   - `epfCitizenship` and `perkesoFirstRegisteredOn` are statutory recalculation fields.
   - A change to the date of birth marks affected open runs through `markRunsAffectedByEmploymentChangeTx`.
   - Closed runs are never changed. The new category applies from the next processing of an open run.

## Consequences

- When an open run is processed after release, a foreign worker on Auto who joined PERKESO before 55 moves to the
  First Category. Their payslip then shows the employee Invalidity share, and the employer pays the First Category
  amount. This correction is intended.
- When the entry date is blank, the category rests on an estimate. The payroll check lists those employees until HR
  records the date or marks the check as expected.
- The date is maintained in the following places:
  - the SOCSO & EIS details (Personnel card and Create Employee wizard);
  - Draft Employee;
  - the Bank & Statutory section import and the "Everything — new employees" import, as column
    `perkeso_first_registered_on`.
- The date is visible, read-only, on My Profile.

## Not decided here

- The `subject_to_skbbk` default for new records. The column defaults to false. Records created without ticking
  "Subject to SKBBK", and without a pack creation default, may carry no SKBBK. SKBBK has been mandatory since
  1 June 2026. This item reports the finding but does not change it.
