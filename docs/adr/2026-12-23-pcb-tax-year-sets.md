# PCB figures are a dated set per tax year, and a source supplies PCB only for its own year (board 07fa93d7)

Date: 23 December 2026. Status: Stage 1 built on branch `claude/pcb-2027-07fa93d7` for review. Migration: none. Not
installed. The approved plan on board item 07fa93d7 is the requirement. This record grants no deployment authority.
It extends the resolution order of [ADR-0020](0020-statutory-data-pack-distribution.md) §6 and the per-body overlay of
[ADR-0037](0037-per-body-statutory-versioning.md) for the PCB body only.

## Context

The code held one built-in ruleset (2026). LHDN re-issues the PCB table and reliefs for every tax year; EPF, SOCSO, EIS,
overtime and HRD Corp have no tax year. The resolver picked the newest stored source dated on or before the pay month,
so any company with a ruleset, a PCB override or a vendor pack dated in 2026 would have kept the 2026 PCB table for
January 2027, silently, even with a 2027 built-in set present. Several readers also took a table without saying for
which month.

## Decisions

1. **One dated list.** `MY_TAX_YEAR_SETS` (`localization/my/statutory-tables.ts`) holds a complete ruleset per tax year.
   The next year is one more entry. The oldest set has no start date and also serves earlier months. The newest set
   serves later dates until its successor ships: a stale table is visible and correctable, no table stops payroll.
   The 2026 object is not changed in any byte; the 2027 set shares every other body with it by reference.

2. **A source supplies PCB only inside its own tax year.** From the start of a dated set, a source with an earlier
   effective date does not supply the PCB body. This holds for a company ruleset, a PCB component and a vendor pack
   alike (`suppliesPcb`). The next source in the existing order that qualifies does, else the built-in set of the year.
   Every other body still comes from the first source in the order, as before. Up to 31 December 2026 nothing changes.

3. **Stored figures may state their year** (`pcb.taxYear`). Figures that state another year never supply this one. Figures
   that state none, which is everything saved before this change, are judged by their date.

4. **The version names both tables.** When PCB comes from another source than the rest, the ruleset version is
   `<pcb version>+<version of the rest>` and the payslip also stores the version of each body. A payslip whose bodies
   all come from one source is stored exactly as before.

5. **The pay month decides, never today.** A reader asks for a ruleset, or for the built-in yearly figures
   (`payroll.taxYearFigures(date)` on the country pack), with the period it is about. The pack contract no longer offers
   a copy of a yearly figure without a date. A reader that spans months resolves them all from one set of reads
   (`getActiveStatutoryManyMY`).

6. **A save cannot cross years.** PCB figures of one year dated in another are refused by the service, for a ruleset and
   for a PCB component. An editor that did not show PCB (the EPF, SOCSO or EIS page) and is dated in another year stores
   the PCB in force on that date; the PCB editor stores the other bodies in force on its date. A post that does not say
   what it showed gets the strict answer.

## Consequences

- A company that maintains its own PCB figures has to save them again for each tax year. The settings page and the guide
  say so. Its EPF, SOCSO, EIS and overtime figures carry on without action.
- A row already dated on or after 1 January 2027 that states no year supplies 2027 PCB, even if somebody copied the 2026
  table into it. Count such rows in an installation before installing this.
- Runs processed for 2027 months before this change was installed used the 2026 table and have to be recalculated.
- Stage 2 (the TP1 and TP3 lines and limits of 2027) joins `taxYearFigures`; it does not need another resolution rule.
- The next tax year: add one set, its source entry and its golden test. No resolver, page or reader changes.
