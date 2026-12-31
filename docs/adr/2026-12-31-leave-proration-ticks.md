# Two ticks on a leave type say who gets only a part of the year's leave

Date: 31 December 2026. Status: built on branch `claude/leave-proration-80f9d462` for review (board 80f9d462, approved revision 5, decisions
D1 to D8). Migration 11170, a provisional number. Not installed. This record grants no deployment authority.

It replaces the Annual Leave switch of r299 (board 3de1453a), and the place of the scheduler's card in the
[scheduler's record](2026-12-29-entitlement-scheduler.md): the card is on Leave Policy, beside Earning Method.

## Context

What a joiner got in the first year depended on the code of the leave type and on where it was worked out. A leave type with the code
`ANNUAL` gave a joiner whole months, or days with Anniversary to Calendar. Every other leave type gave the full year, also to somebody who
joined in December, and so did an Annual Leave with another code. Somebody who left kept the full year, except where Annual Leave was earned
over the year. HR could not see or choose any of this, and Generate Entitlement could still add Annual Leave after an employee's last day.

## Decisions

1. **Two ticks for each leave type: New Joiners and Resignees (D2, D3).** Ticked, a joiner gets the part of the year from the joining date
   to 31 December, and somebody who leaves keeps the part up to the last day. Not ticked, the full year. Both start on. "Resignees" is
   everybody whose employment ends, and the last day is payroll's (`core/payroll-employment-eligibility.ts`).
2. **One calculation, one owner.** The year's days, divided by 365, times the days employed in the year, never more than the year's days,
   then the leave type's Entitlement Rounding. `lib/leave-proration.ts` decides; `leaveYearShare` in `core/leave.ts` asks it for the hire
   grant, the year opening, the credit run, the recalculation, the benefit date and the screens. The divisor is 365 in a leap year too, as
   Anniversary to Calendar had it.
3. **Where a tick decides nothing it is grey, with the reason, and keeps what HR chose.** Anniversary Year (every leave year starts on the
   joining date), Event / Lifetime Quota (days for each event), Monthly and Daily Accrual (earned only while employed). With Yearly Accrual on
   the last day of the year only New Joiners counts: whoever left before then receives nothing, and the screens show no part of the
   year for them.
4. **A legal minimum is never cut (D1).** Medical, Hospitalization, Maternity and Paternity Leave, and a leave type that the placement rule of
   migration 10030 calls statutory by its name, except Annual Leave. It is asked once, when a leave type gets its first rule, and stored
   (`keeps_full_days`). No engine reads the name, the role or the category afterwards.
5. **A rule has a date, and nobody's days move by themselves (D6).** `leave_type_proration_rule` only grows. A joiner follows the rule in force
   on the hire date. A leaver follows the rule in force when the last day was recorded (`employment.end_recorded_at`), so a leaver whose
   date moves follows the rule of that day. A change of the Leave Cycle writes a rule that keeps the ticks.
6. **No rule means today's calculation, to the last digit.** The first rules count from the day after the installation. Whoever joined before,
   or had a last day recorded before, has no rule, and the engines take the path they had.
7. **The days are corrected in the save that records, moves or takes back the last day (D4).** The three functions of `core/org.ts` through
   which every last day is written call `correctLeaveForLastDayTx`, for the current leave year and each later one already opened. It posts what
   the recalculation after a profile change posts, so a second run posts nothing. The balance may go below zero, and payroll deducts nothing
   by itself (D5).
8. **A nightly pass covers what a save cannot do itself:** a movement applied on the owner's connection, a last day written by somebody who is
   not an administrator, and an employee held for review. It looks back 35 days, page by page, in `scripts/review-sweep.ts`. An installation where that
   job is off corrects such a case at the next recalculation or Generate Entitlement.
9. **The rules are written by the database where a person does not write them.** Six writers create leave types, the previous build among them,
   and a background job changes the Leave Cycle of Annual Leave. A trigger covers them all. The previous build ignores the table and the
   column, and gives what it gave.
10. **The rules ride in the statement that reads the leave type,** so no engine sends a statement more, and none can forget them.
11. **The scheduler never stops Save.** Turned on with no employee group, it is saved as off and a line says so.
12. **The Annual Leave switch leaves the screen (D7).** Which leave type is Annual Leave stays stored, and support changes it on request
    (`setLeaveTypeRules`). A page opened before the release saves the rest of what it posts.
13. **One sentence says when the leave is received,** under Earning Method and in Leave Details › View Details (`leaveReleaseOf`). An employee sees
    a next date only while the scheduler is on for them (D8).

## What stays as it is

- A leave year that has ended is never written again, as with every recalculation.
- A leave year that lies after the last day comes to nothing when Resignees is ticked.
- Days brought forward and days added by hand are not prorated.
- Leave that is encashed or taken in advance is worked out from the balance, which now holds the prorated days.

## Rejected

- **Two columns on `leave_type`.** A later tick would have changed the days of people who joined under the earlier one at the next
  recalculation, and nobody could say afterwards which rule a balance was worked out by.
- **Dividing by 366 in a leap year.** Anniversary to Calendar divides by 365 and says so on the employee's page. Two divisors would give two
  joiners of the same day different days.
- **Correcting leavers in a nightly job only.** HR prepares the last pay on the day the resignation is recorded.
- **Asking the name of the leave type at every calculation.** Renaming a leave type would then have changed balances.

## Before an installation

- List the leave types with `keeps_full_days`, so HR can confirm them.
- Count organisations whose Annual Leave is neither marked as such nor has the code `ANNUAL`: their joiners got the full year until now.
- Check that the nightly review job runs, or know that decision 8 waits for the next run.

Evidence: `test/leave-proration-80f9d462.test.ts` (the rule), `test/leave-proration-engines-80f9d462-db.test.ts` (every engine),
`test/leave-proration-save-80f9d462-db.test.ts`, `test/leave-allow-proration-80f9d462.dom.test.tsx`,
`test/leave-proration-11170-upgrade.test.ts` (populated database) and `test/leave-proration-11170-timing.test.ts` (71 companies).
