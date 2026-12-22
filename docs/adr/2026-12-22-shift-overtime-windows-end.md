# A shift's overtime windows end on a date HR chooses, after a check of closed payroll (board cd72cebb, stage 1)

Date: 22 December 2026. Status: built on branch `claude/shift-step04-retire-cd72cebb` for review, on top of stage 2
([Auto Pre-Planned Overtime](2026-12-22-auto-preplanned-overtime.md)). Not merged, installed or accepted. One migration,
`10440_shift_ot_window_retirement` (PROVISIONAL number). Owner decisions of 22 December 2026: D1 (the shift premium stays,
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
2. **The windows can no longer be added or changed, and stay in view.** A shift that has them shows them read-only as its last
   section, with whether they apply and the link to the check. They keep deciding overtime exactly as before until they have
   an end date.
3. **The end is a date on the row, not a delete** (`shift_ot_window.retired_from`: the first date on which the window no longer
   applies). The engine leaves a window out from that date on; earlier dates read it as before, whenever they are worked out
   again. From the date, a working day on the shift is worked out as on any shift without windows. Every window of a shift
   gets the same date. A dated row can be neither changed nor removed on its own; the database refuses it.
4. **The check is a background job on the bulk-job kernel** (`shift_ot_window_comparison`, default lane, one at a time per
   customer), only for the shift asked about. For each employee with a worked working day on the shift it takes the days that
   closed runs paid in the last three closed payroll months of each company, asks the day's own calculation owner twice, with
   the schedules as they are and with the same schedules minus the windows, and stores the differences by employee and month.
   It writes its own report and nothing else, and takes no exclusive lock.
5. **What cannot be proved equal is a difference.** A day whose minutes today's settings no longer reproduce, a day that cannot
   be worked out without the windows, and a day whose minutes move to another date or kind of day are all listed. The one
   exception is a day that paid no overtime and cannot be worked out with the windows either, such as an unfinished clocking.
6. **HR ends the windows on a future date** (tomorrow to 366 days ahead), and the server refuses unless the latest finished
   check has no difference without a reason and its digest still matches the shift, its windows, the Schedule Groups and their
   dated settings, the clocking rules, the company attendance policies and the closed months. The digest is compared under
   the configuration locks every shift save takes. A trigger asks the authority, the date and the open differences again.
7. **Who.** A shift is shared by every company of the customer, so only a group-wide HR administrator who may also manage the
   payroll of every company checks, accepts and ends. The database refuses an AI agent. Other administrators read the windows.
8. **Nothing is recalculated.** Setting the date changes no attendance day and no payroll run.

The overtime-rules switch of board item 94b2edd0 uses the same shape (a stored report of the last three closed months, a
settings digest, reasons per employee, a future date) for another setting, on its own branch. The two share no code: its day
comparison covers only days worked out by a Schedule Group's own overtime setting, and this one must also cover the others.
If both ship, one owner for "work this day out again with one setting changed" is worth making.

## Consequences

- A shift with no windows is not affected, and no new windows can be created. Copying a shift copies its windows with their
  end date.
- The end date cannot be taken back or moved. To count overtime by clock time again, use the Schedule Group's overtime rules.
- A rolled-back application of the previous release ignores the date, so a window that has already ended would apply again under
  it until the new release returns. It cannot change a dated window: the database refuses the save.
- The import worker must be upgraded with the application (a new job kind). The check waits in the queue until it is.
- A shift nobody used in the closed months gives an empty report and can be ended.

## Verification

`test/shift-ot-window-comparison-cd72cebb.test.ts` (the engine before and from the date, the check and what it lists, days
worked out by both owners, that nothing else is written), `test/shift-ot-window-retirement-cd72cebb.test.ts` (the page and its
actions, forged posts, refusals, the database's own rules, read budgets),
`test/shift-ot-window-retirement-10440-timing.test.ts` (rules at group scale), `test/shift-premium-cd72cebb.test.ts` (the premium
and payroll's Shift differential).
