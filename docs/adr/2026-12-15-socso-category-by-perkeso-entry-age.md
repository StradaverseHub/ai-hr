# Auto SOCSO category for foreign workers follows their PERKESO entry age (amends #156 and item a7271737)

Status: accepted. The reporter approved plan revision 1 of board item f9b437f4 on 15 December 2026. Built on branch
`claude/socso-foreign-f9b437f4`. Release state is recorded on the board and in release records, not here.

Amended by revision 3 of the same item (approved by the reporter on 15 December 2026, built on branch
`claude/socso-eis-nationality-f9b437f4-r3`): SOCSO and EIS on Auto decide Malaysian or non-Malaysian from the
**Nationality**, not from EPF citizenship. See "Amendment: revision 3" below; where it conflicts with the text above,
the amendment governs.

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

## Amendment: revision 3 — SOCSO and EIS residency follows the Nationality (15 Dec 2026)

### Context

Revision 1 read EPF citizenship (`employee_statutory_my.epf_citizenship`) to decide who is a non-citizen for SOCSO
and EIS. EPF citizenship answers an EPF question: which Third Schedule part applies, and whether the employee is a
citizen, a permanent resident or a non-citizen **for EPF**. Customers set it for EPF reasons. A Singaporean recorded as
an EPF citizen (for example, an elected contribution) was therefore charged EIS and placed in the Malaysian SOCSO
rules, which PERKESO does not apply to a foreign worker. The reporter ruled that SOCSO and EIS follow the person's
Nationality.

### Decision

1. **Two facts, one owner each.** By the reporter's ruling, EPF category and SOCSO/EIS residency are separate facts.
   - EPF: `employee_statutory_my.epf_citizenship`, owned by the statutory setter. Unchanged, and read only by EPF.
   - SOCSO and EIS: `person.nationality` (owned by the Profile), plus the new statutory fact "Malaysian Permanent
     Resident" (`employee_statutory_my.socso_eis_permanent_resident`, boolean, NOT NULL, default false, migration
     9580, owned by the statutory setter). Nothing on the SOCSO/EIS Auto path reads `epf_citizenship`.
2. **The rule** is the pure pack leaf `socsoEisResidencyMY` (`localization/my/socso-category.ts`), reached by the
   kernel through `pack.payroll.socsoEisResidency`, by the multi-cycle worksheet directly, and by the client card
   through `CountryPackClient.statutory.socsoEisAuto`. It returns a residency and the basis it used:
   - Nationality blank: `malaysian`, basis `nationality_blank` (calculated as today, so a blank record never changes
     anyone's figures by itself);
   - Nationality Malaysian (`isMalaysianNationality`): `malaysian`, basis `nationality`;
   - any other Nationality with the Permanent Resident tick: `permanent_resident`, basis `pr_tick`, calculated
     exactly as a Malaysian;
   - any other Nationality: `foreign`, basis `nationality`.
3. **What a foreign worker gets on Auto.** EIS employee and employer RM0.00, with no EIS line (one exported
   `eisAutoEligibleMY` / `eisAutoReasonMY`, reason `non_citizen` kept as the trace code). SOCSO follows Decision 2
   above (entry age), with the `residency` input in place of citizenship. SKBBK stays employee-only. Manual SOCSO and
   EIS categories still win. No rate or table changes; money still comes only from the PERKESO and EIS band tables.
4. **The trace records the residency and its basis** (`socsoEisResidency: { residency, basis }`, optional, written by
   the pack's `statutory()`), and the statutory explanation shows them. A trace from before revision 3 has no such
   field and keeps showing the EPF citizenship it was actually calculated from.
5. **Backfill.** Migration 9580 ticks Permanent Resident, once and idempotently, for every row whose EPF citizenship
   is `pr` and whose Nationality is filled in and not Malaysian, so permanent residents keep their Malaysian SOCSO and
   EIS. A blank-Nationality `pr` row needs no tick: blank is calculated as Malaysian.
6. **Payroll check.** `nationality-not-recorded` (warning, can be marked as expected) lists a payslip whose Nationality
   is blank, whose EPF citizenship is `non_citizen` or `pr`, and whose SOCSO or EIS category is on Auto. The check
   `citizenship-nationality-mismatch` keeps its logic; its copy now says EPF follows the citizenship status while
   SOCSO and EIS follow the Nationality.
7. **Reprocessing.** `socsoEisPermanentResident` is a statutory recalculation field. A change of Nationality, by any
   writer of the Profile (Personnel, the approved self-service change, imports, Draft Employee activation), marks the
   person's unclosed processed runs Reprocess Required through `markRunsAffectedByEmploymentChangeTx`. Closed runs
   never change, and EIS already charged on a closed run is not refunded.

### Consequences

- From the next processing of an open run, a non-Malaysian on Auto whose EPF citizenship said citizen or permanent
  resident (without the tick) stops paying EIS and is placed by entry age for SOCSO. A Malaysian whose EPF
  citizenship said non-citizen is charged Malaysian SOCSO and EIS. EPF figures do not change for anyone.
- The SOCSO & EIS card (Personnel and Create Employee) shows one "Auto: ..." line under each category from the same
  leaf the payroll reads, shows the Permanent Resident tick only while the Nationality is filled in and not
  Malaysian, and shows "Date first registered with PERKESO" only for a non-Malaysian.
- The tick is maintained on that card, in Draft Employee and in the Bank & Statutory import (optional column
  `socso_eis_permanent_resident`; a file without it keeps the stored value, a new row has No). It is visible,
  read-only, on My Profile.
