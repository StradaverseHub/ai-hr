# Leave can follow a benefit effective date of its own (board 7ee0135e, revision 3)

Date: 26 December 2026; stage 2 added 27 December 2026. Status: stage 1 (dates up to today) on branch
`claude/leave-benefit-date-7ee0135e` and stage 2 (dates still to come) on `claude/leave-benefit-date-future-7ee0135e`, for review.
One migration, `10700_leave_benefit_date`; stage 2 needs none. The approved plan's decisions are used as written. This record
grants no deployment authority.

Amended 28 December 2026 by [Any benefit effective date, for every current employee](2026-12-28-leave-benefit-date-any-date.md) (board
52307561): decision 14 and the consequence "The rule needs the earlier grade" no longer hold, and decision 7 no longer asks that the date
is not before the corrected start.

## Context

`employment.grade_id` has no dates, and eligibility rules are matched with today's grade. So when an employee moves to another
Job Grade, the new grade's entitlement table counts for the whole leave year, whatever the day of the move. HR has cases where
the letter says that the benefits of the new grade start later. No setting could say so.

The grade itself is not wrong in these cases, and neither is its start date. What is missing is a second date, for leave only.

## Decisions

1. **The date means "the day the current grade's leave table starts to count", and it counts only when HR ticks a box** for that
   employee. Years of service are still counted from the Group Join Date.
2. **The unticked rule is unchanged.** Without a counting date every engine and every reader takes its old path with its old
   figure. The only addition is one read per batch that finds no row. The golden figures of every earning method
   (`test/leave-earning-golden-2e1666ba.test.ts`) are untouched, and `test/leave-benefit-date-unchanged-7ee0135e.test.ts` compares
   employees without a counting date with one who has one in the same batch.
3. **Annual Leave is split across the two tables; it does not move as a whole on the date.** Moving the whole year on the date would
   give no difference for any past date, which is most of what HR needs. The split is one formula for every earning method:
   the unticked figure, less what today's table gives for the days before the date, plus what the kept table gives for the same
   days. The part before the date is asked of the arithmetic the engines already use (`earnedToDateFor`,
   `a2cFirstYearEntitledToDate`, or a twelfth per whole month for leave given up front), so no earning rule is written twice and two
   equal tables give the unticked figure by construction. Whole-month methods put the month of the date on the new table; leave
   earned daily uses the exact day. Leave given in full, such as Medical Leave, steps from one table to the other on the date.
   `splitEntitlement` in `core/leave.ts` is the only place this is written.
4. **The legal minimum holds, by the role of the leave type.** The split never takes Annual, Medical or Hospitalisation Leave below
   what a table holding exactly the country's minimum would give on the same day, nor below the unticked figure where that is lower
   already. A type a customer coded AL is Annual Leave by its role. For leave earned through the year the minimum is therefore in
   proportion to the time passed, like the entitlement itself. The minimum never lifts a figure above the unticked one.
5. **One table of decisions, `employment_leave_benefit_date`.** At most one live row per employment (partial unique index). A changed
   date ends the old row and inserts a new one; rows are not edited, and there is no DELETE grant. The reason is on the event only
   (`employment.leave_benefit_date.set` and `.ended`), because the row is readable wherever the employee's own leave is worked out.
6. **A row counts only while the employee's current grade is the row's grade.** The reader compares, so a writer of the grade that
   nobody thought of cannot leave an old date deciding somebody's leave. Every known writer also ends the row in its own
   transaction, so that returning to a grade does not revive its old date: `setEmploymentGrade` (movements, their rollback, the
   movement import, Rewards, the workforce command), the information correction and its withdrawal, and the hire correction.
7. **A corrected start date keeps the date when it still fits.** Employment History corrects it by stepping back and recording the
   movement again. When the employee ends in the same grade and the date is not before the corrected start, a new row carries the
   date on, in the same transaction. Otherwise it stays ended, and the save says so. A correction of the original hire is judged
   the same way, so a corrected Job Grade at hire becomes the grade whose table is kept. A movement recorded late, before the
   current grade began, leaves the date in use. A movement import that first removes all existing movements ends it.
8. **The comparison and the save are the same planning function.** `readEntitlementPlanTx` is the planning half of
   `reprojectEntitlementForEmployment`. The preview runs it for both ways in a read-only snapshot, the save runs it again under the
   locks, and a different fingerprint is refused with the new figures. The browser never works out a day.
9. **Saving posts one signed adjustment per balance and never edits one.** Earlier leave years, leave taken, payslips and balances
   frozen for an encashment are left alone. A later leave year that was already opened is planned as at its own first day. A balance
   that would go below zero must be confirmed. Recalculation reasons: `benefit_date_set`, `benefit_date_cleared`,
   `benefit_date_reached`.
10. **Only an administrator who may maintain the employee may use it**, checked in the services for the comparison as for the save.
    No AI tool and no import column sets it.

## Consequences

- The Benefit Effective table and its "Edit start date" pop-up are gone from Profile > Leave. The table's rows open from View
  history, together with every benefit effective date. The start date of a grade is corrected in Employment History, which already
  did that with the same checks. Benefit period snapshots (10330) are still recorded.
- After a promotion, ticking gives the same or fewer days than not ticking, even with the grade's own start date. After a move to a
  lower table it gives the same or more.
- The rule needs the earlier grade. Where the history does not hold it, the box is off and says why. Records imported for reference
  only are no evidence of an earlier grade (see the 24 December record on historical movements).
- Two foreign keys are left out on purpose, to the employment and to the grades, as for `benefit_period_snapshot`: the record
  outlives the catalogue. The tenant key cascades.
- Read cost: one statement per batch, and one more match of the rules when the batch holds a live row, whatever its size
  (`test/leave-benefit-date-10700-timing.test.ts`). The profile page reads one indexed row; the grade periods moved to View history.
  (Since [revision 2 of the record on any date](2026-12-28-leave-benefit-date-any-date.md), 29 December 2026, the page also reads since
  when the employee is in their Job Grade, and the card no longer starts with a date.)

## Stage 2: a date still to come

11. **"Which table applies" is a question about a day, and the resolver answers it.** `bandFor` and `winnerFor` name the kept table
    until the day before the date and today's grade's table from it, for the day the caller builds the resolver for. This is the
    default, so a reader cannot name the wrong table by forgetting to ask. Only the hire and import paths say `'none'`, because a new
    employee cannot have a date. The engines that split a leave year need both tables whatever the day, and ask `gradeBandFor` and
    `keptBandFor`. A reader that reads the employees anyway takes the date with them (`withLeaveBenefitDate`), so the look-up of one
    employee, the carry comparison and the carry report send no statement more. Employee Coverage answers in one statement of its own, held to the resolver's answer by
    `test/entitlement-coverage-benefit-date-7ee0135e.test.ts`.
12. **What is carried into a leave year follows the table in force on the day the year opened** (`carryPolicyInForceOnOpening`), also when
    the days of that year are split over two tables.
13. **One nightly step gives the days on the date** (`core/leave-benefit-date-reached.ts`, in `scripts/review-sweep.ts` after the
    movements). Leave given in full steps from one table to the other. Annual Leave is left out: its split year was corrected when HR
    saved, and what is earned through the year comes from the accrual run. A live date that has come and has no
    `employment.leave_benefit_date.reached` event is due, so a missed night is caught up and a second run finds nothing. The event is
    written in the transaction that posts the correction. A failure rolls that employee back whole, is counted (the job then exits 1)
    and is due again the next night.
14. **The last date that may be entered is the end of the next leave year.** Leave years are opened at most one ahead, and a date further
    away than that is a note for later and not an instruction the engines can act on.

What the nightly step does in the cases that are easy to get wrong:

- It corrects the leave year of the night it runs and never one that has ended. A date missed across the turn of the year leaves the old
  year as it was, and the new year was opened on today's grade's table.
- Payroll is never read or written. A closed payroll month does not stop the correction and is not reopened by it.
- A leave year that was not opened gets nothing; opening it later gives the table in force on that day. A year opened ahead is corrected
  when its date comes. A balance frozen for an encashment is skipped.
- When the next leave year was opened early, what this year did not carry was taken off then and is not worked out again. Days a save or
  the nightly step adds to or takes off this year afterwards therefore end in next year's balance. Every recalculation already
  behaves so; the card shows both years' balances before HR saves.
- A new Job Grade on or before the date has ended the row. An employee whose last day is before the date is not reached, and is if the
  leaving is withdrawn.
- A move to a lower table takes days off on the date and may leave a balance below zero, as the ordinary rule does. The card says how
  many days before HR saves.
- Between midnight and the nightly run the entitlement shown is already the new table's while the balance still holds the old days.
