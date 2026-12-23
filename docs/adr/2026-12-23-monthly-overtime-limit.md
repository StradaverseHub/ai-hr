# A monthly limit on working-day overtime, split where Payroll posts it (board e51a0471)

Date: 23 December 2026. Status: built on branch `claude/overtime-limit-e51a0471` for review, on the batch 28 candidate. Not
merged, installed or accepted. No migration. This record grants no deployment authority.

## Context

A company may pay an employee's working-day overtime under its normal pay item only up to a number of hours in one month
(104 in the request) and the hours above it under another pay item. The only limit before this was the Payroll Policy's monthly
hour cap, which cuts the money in proportion and names no hour. The 104-hour warning on the overtime pages only warns.

## Decisions

1. **The rule is part of the Schedule Group's Overtime Setting**: `overtime.monthlyLimit` `{maximumMinutes, excessPayItemId}` in
   the dated group policy (`lib/attendance-group-policy.ts`), saved with the rest of the section by the same administrators.
   Absent means off; a save without the tick writes no key, so a policy without a limit is byte for byte what it was. Hours are
   typed with up to two decimals and kept as minutes, exactly.
2. **The rule of a cut-off period is the one in force on the first day counted in it**: the first day of the employee's own
   overtime cut-off window, or their first day at the company if later, for the Schedule Group they had then. A change of the
   setting or of the group inside a period waits for the next one. The group comes from the first recorded day that tells it; a
   rest day, off day or holiday recorded only under the Standard group is passed over.
3. **The split happens in the payroll posting, before anything is priced** (`packs/payroll/overtime-limit.ts`). Recorded lines are
   counted in date order in exact fractions. The line that crosses becomes two, which add up to the recorded minutes. The part
   within keeps its item, with its quantity or money in proportion; the part above is priced by the chosen item, by its rate or
   once per employee by its formula. Attendance records are never written.
4. **Only approved working-day overtime counts**, dated on its own day: after midnight it belongs to the day it falls on. Off days,
   rest days and holidays are listed on the split as not counted. Replacement credit is not paid, so it does not count. Manual
   creates no attendance overtime, so a limit saved with it waits until the setting is Auto.
5. **What an earlier run of the same company has already taken from the period counts first.** Closed payslips never change. Closing
   compares the split with the one each payslip recorded, and refuses by name when an earlier run changed in between.
6. **One owner says which pay items may take the hours** (`packs/payroll/overtime-excess-pay-items.ts`): they price hours or days, or
   are an available Overtime Formula ID; they apply to the company; and their statutory settings are those of the country's
   overtime item, the test every overtime item already had to pass. The list, the save and the posting ask it. An item that stops
   fitting is refused by name on the draft run, when processing and when closing. An item that a limit names cannot be deleted.
7. **The legal minimum of a day covers both of its lines.**
8. **Where a limit governs an employee, the Payroll Policy's hour cap is not applied as well.** Its day types, multiplier and money
   cap stay.
9. **The payslip keeps the evidence** (`overtimePatternCash.monthlyLimit`): the rule, the window, the totals, each day and what was
   not counted. The draft run, the individual payslip and the Transaction View read that one record. Each overtime line of an
   employee under a limit shows its hours, unless a policy paid only part of the item.

## Consequences

- A company without a limit pays one extra statement for each payroll read. With one, the statements do not grow with employees,
  days or lines.
- A company that still holds its own calculation rules (version 1, board 94b2edd0) cannot save a limit until it is switched over.
- Overtime paid by an Attendance Formula, and overtime typed in Payroll, is neither counted nor split.
- A transfer starts a new count: each company counts from the employee's first day there, under its own setting.
- After a transfer, the former company's open run cannot price overtime by the hour or day for that employee: that pricing accepts only
  the employment's current company, with or without a limit. Hours above a limit are priced that way, so they are refused there too,
  never paid wrongly.
- The previous release refuses a group policy that has the new key. After the first limit is saved, fix forward; a code rollback
  would leave that Schedule Group's overtime unreadable until the release returns. The import worker is upgraded with the
  application, because it processes payroll.

## Verification

`test/overtime-limit-split-e51a0471.test.ts` and `.dom.test.tsx` (the exact split, the screens in six languages);
`test/overtime-limit-pay-`, `-items-`, `-periods-` and `-setting-e51a0471-db.test.ts` (from the clock to the payslip, pay items and the
legal minimum, periods and earlier runs, who may save); `test/overtime-limit-off-e51a0471-db.test.ts` (without a limit, the same
payslips, entries and export as the code before it); `test/overtime-limit-read-budget-e51a0471-db.test.ts` (1,000 employees).
