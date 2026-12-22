# A shift's overtime windows end on a date HR chooses, after a check of closed payroll (board cd72cebb, stage 1)

Date: 22 December 2026. Status: built on branch `claude/shift-step04-retire-cd72cebb` for review, on top of stage 2
([Auto Pre-Planned Overtime](2026-12-22-auto-preplanned-overtime.md)). Not merged, installed or accepted. One migration,
`10470_shift_ot_window_retirement` (PROVISIONAL number). Owner decisions of 22 December 2026: D1 (the shift premium stays,
unchanged, in a section of its own) and D2 (the windows are retired only through a comparison). This record grants no
deployment authority.

## Context

Section 4 of the shift page, "Overtime and pay for this shift", held two settings that exist nowhere else. The shift premium
is what payroll fills the Shift differential pay item from. The overtime windows (`shift_ot_window`, migration 0418) are clock
times that decide which minutes of a working day count as overtime. The step is being removed, but a window is an active pay
rule: dropping it changes overtime on every shift that has one.

## Decisions

1. **The premium keeps its storage, its save and its reader.** Only the section's name and the form around it change. Payroll's
   prefill of Shift differential is not touched.
2. **The windows leave the screen only once a shift has been checked.** A shift that has them and no end date yet keeps the
   editor, as its last section with a save of its own (`replaceShiftOtWindows`), with the link to the check. They keep deciding
   overtime exactly as before, and an edit makes the check out of date. With an end date they are shown read-only. A shift
   without windows gets no editor, and the server refuses both to give it windows and to save a grid without any: that would
   retire the windows without the check.
3. **The end is a date on the row, not a delete** (`shift_ot_window.retired_from`: the first date on which the window no longer
   applies). The engine leaves a window out from that date on; earlier dates read it as before, whenever they are worked out
   again. From the date, a working day on the shift is worked out as on any shift without windows. Every window of a shift
   gets the same date. A dated row can be neither changed nor removed on its own; the database refuses it.
4. **The check is a background job on the bulk-job kernel** (`shift_ot_window_comparison`, default lane, one at a time per
   customer), only for the shift asked about. For each employee with a worked working day on the shift it takes the days that
   closed runs paid in the last three closed payroll months of each company (its own months, and only its own employees' attendance
   over them), asks the day's own calculation owner twice, with
   the schedules as they are and with the same schedules minus the windows, and stores the differences by employee, company and
   month. It writes its own report and nothing else, and takes no exclusive lock. The report row exists from the moment the
   check is started, because a background job is visible only to the person who started it: the windows cannot be ended while
   anybody's check of the shift is running. The database marks the report as stopped in the statement that ends its job without a
   result, or removes it (a trigger on `bulk_job` for this kind only, which runs as the queue's owner). A report the worker would
   have had to close itself stayed running for ever when the worker was down as the job ended.
5. **What cannot be proved equal is a difference.** A day whose minutes today's settings no longer reproduce, a day that cannot
   be worked out without the windows, and a day whose minutes move to another date or kind of day are all listed. A day that
   paid no overtime and cannot be worked out with the windows either (an unfinished clocking, an undecided request, no result
   from the overtime settings) is **not compared**: it is stored and shown with its reason, counted apart from the compared
   days, and holds nothing.
6. **Too little closed payroll is not "no difference".** The report keeps, per company, its closed months (at most three) and
   its employees who were or can be on the shift: by shift, roster or rotation, or by a recorded day. A closed month is one that
   a regular run made here closed, as in 94b2edd0: imported payroll history, a bonus run and an adjustment run show nothing about
   how attendance was counted, and pay none of the days compared. A company with such employees must be accepted with a reason
   when it has fewer than three closed months, and also when not one of its days was compared, however many months it has.
7. **HR ends the windows on a future date** (tomorrow to 366 days ahead). The server refuses while any check of the shift is
   running, and unless the latest finished one leaves no difference and no company of decision 6 without a reason, covers every company
   with employees on the shift now, and its digest still matches the shift, its windows, the Schedule Groups and their dated
   settings, the Overtime Patterns of companies whose calculation rules come from them (94b2edd0), the clocking rules, the
   company attendance policies and the closed months. The digest is compared under the configuration locks every shift save takes. A trigger asks the authority, the date, a running check, the open differences
   and the open companies again.
8. **Who.** A shift is shared by every company of the customer, so only a group-wide HR administrator who may also manage the
   payroll of every company checks, accepts and ends. The database refuses an AI agent. Other administrators change the
   windows while they have no end date, as they change the rest of the shift, and read them afterwards. Nobody can change or
   cancel an end date. The saves open with `requireAdmin()`, and the services refuse before their transaction: the window save and
   the premium with the rule of the audit of 20 December 2026 (`core/admin-delete-guard.ts`), because leaving a window out
   deletes it and row security does not ask who deletes; the rest with the narrower rule above.
9. **The database checks what a report receives once per statement**, over the rows the statement adds, never once per row: a
   check or an acceptance of hundreds of employees reads the protected tables once. One row that does not fit refuses the whole
   statement.
10. **Nothing is recalculated.** Setting the date changes no attendance day and no payroll run.

The overtime-rules switch of board item 94b2edd0 uses the same shape (a stored report of the last three closed months, a
settings digest, reasons per employee, a future date) for another setting. Both place a day in the pay month whose overtime
cut-off holds it (`core/payroll-closed-runs.ts`, `cutOff: 'overtime'`). Beyond that the two share no code: its day
comparison covers only days worked out by a Schedule Group's own overtime setting, and this one must also cover the others.
One owner for "work this day out again with one setting changed" is worth making.

## Consequences

- A shift with no windows is not affected, and cannot be given any. A shift that has them can still be changed, also with more
  windows, until they have an end date. Copying a shift copies its windows with their end date.
- The end date cannot be taken back or moved. To count overtime by clock time again, use the Schedule Group's overtime rules.
- A rolled-back application of the previous release ignores the date, so a window that has already ended would apply again under
  it until the new release returns. It cannot change a dated window: the database refuses the save.
- The import worker must be upgraded with the application (a new job kind). The check waits in the queue until it is.
- A shift with no employees gives an empty report and can be ended. One whose employees' company has closed nothing yet, or went
  live with imported payroll months, compares nothing, and waits for a reason.
- A company whose first employee comes onto the shift after the check makes the check out of date.
- Nobody can stop another administrator's check. Ending waits until it finishes or its job ends.

## Verification

`test/shift-ot-window-comparison-cd72cebb.test.ts` (the engine before and from the date, the check and what it lists, days
worked out by both owners, days not compared, companies with too few closed months, that nothing else is written),
`test/shift-ot-window-retirement-cd72cebb.test.ts` (the page and its actions, the save of the windows, forged posts, refusals,
another administrator's running check, the database's own rules once per statement, read budgets), `test/shift-ot-window.test.ts`
(the save and what it refuses), `test/tier-a-delete-admin-checks.test.ts` (who may save the premium and the windows, and end them),
`test/shift-ot-window-retirement-10470-timing.test.ts` (rules at group scale), `test/shift-premium-cd72cebb.test.ts` (the premium
and payroll's Shift differential).
