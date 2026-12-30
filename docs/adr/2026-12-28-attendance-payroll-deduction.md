# Payroll deductions for Late In, Early Out and Absent, from attendance (board 9f9e4adb, plan revision 1)

Date: 28 December 2026. Status: on branch `claude/attendance-payroll-deduction-9f9e4adb`, for review. One migration,
`10890_attendance_payroll_deduction`. Nothing is switched on for any company. This record grants no deployment authority.

**HR should have these deductions checked against employment law before switching them on.** The settings page, the guide and the pull
request say so. This record does not say what the law is.

## Context

Attendance recorded Late In, Early Out and Absent days, and payroll used only one of them: a Payroll Policy may deduct absence days.
HR added up late minutes by hand and entered one-off transactions. The "minutes recorded" table of a Schedule Group never reached pay.

## Decisions

1. **A Schedule Group says what it deducts, from a day.** `attendance_deduction_revision` is append only: a Pay Item and a method for Late
   In and Early Out, a Pay Item for Absent, and one "Applies from" date, today or later. The most recent save that has started on a date
   decides that date; a save replaces an earlier one that had not started by then. So a month processed again uses the setting in force on
   each day, and saving a setting changes no payroll.
2. **One owner per fact.** The group of a date comes from the chain the schedule uses (`scheduleGroupLookupTx`). Late In and Early Out are the
   minutes attendance recorded after the group's grace. An absent day is a day the Payroll Policy's own count finds
   (`core/absence-days.ts`, which now also gives the dates). Approved leave comes from the Leave pack, overtime offset from the overtime
   calculation of the day, exemption from Exception Setting, and the amount from the Pay Item, once on the total of the month.
3. **The line is a payroll transaction with source `attendance`.** A regular run writes it for the employees it calculates, inside its own
   transaction, before anything reads the ledger. It makes the lines equal to what attendance says now, so processing again gives the same
   line; it deletes a line whose minutes are gone or whose Pay Item changed, and never changes a line HR entered. A Pay Item's formula may name
   another item: it reads what HR entered, at the amount this run pays, and no other line from attendance, so the first processing and
   the tenth price the same.
4. **Nobody is charged twice.** Minutes that approved leave covers are left out. No minute inside an approved half counts, as late or as
   early: a first half moves the time the employee was due to its end, and Early Out is counted from that end when they left before it; a
   second half moves the time they could leave to its start, and Late In is counted to that start when they first came after it. Hourly leave
   has no place in the day, so it covers Late In first and then Early Out. The group's grace applies, once, to what remains.
   A half is measured as half of a full day, as the allowances measure it, so on a half working day either half covers the whole day.
   Late minutes already taken from overtime are left out, counted from what leave did not cover. Where overtime must be approved, a
   request that still waits may take them later, so the run stops; a rejected or withdrawn request, and a day nobody asked overtime for,
   took none. Overtime by Actual Hours needs no request. Exempted employees count nothing. Somebody paid by the hour gets no line.
   Somebody paid by the day, or whose Payroll Policy already deducts absence days, gets no Absent line. A date that another month's
   line has charged is not counted again.
5. **The database says it too.** One counted date per employee and kind (`payroll_attendance_deduction_day_once_uq`) and one line per
   employee, company, month, kind and Pay Item (`payroll_individual_txn_attendance_line_uq`). The second is built after the migration on a
   large table; no version that writes such a line runs before it exists, and the first already stands then.
6. **It fails closed.** A Pay Item that is archived, not available to the company or cannot work out an amount; leave that does not say
   how much of the day it covers; overtime that is not settled; and leave the payroll user may not read each stop the run, with a sentence
   that names the employee and the item or the date. Nothing of that run is kept. The result page reads the refusal through
   `app.payroll_run_review`, which returns only the fields it lists, so migration 10890 adds this one. It adds `overtimeLimit` too: the
   refusal of the monthly overtime limit (e51a0471) was recorded and asked for, but never returned, so HR read no pay item there.
7. **The lines are corrected in attendance.** Update, delete, import reversal and bulk creation refuse them in the service. The screen shows
   where they came from and the dates behind them: minutes and reasons, never how an amount was made. A line goes with the payslip it was
   made for: a reset, a deleted draft run, an employee taken off a run and a discarded processing job delete it with its dates, and the next
   processing writes it again. Left behind, nobody could change it and its dates would stay charged.
8. **Leave decided after payroll was processed.** Approving leave on a date that was charged, or cancelling leave that had reduced one, marks
   the processed run for recalculation. In a closed month approval opens the existing leave follow-up, because the date was already deducted
   there and unpaid leave would charge it once more. Whoever decides leave has no payroll rights, so `app.leave_attendance_deduction_days`
   answers with dates only. The question is asked only where a setting exists.
9. **Nothing is promised that will not happen.** The lines reach a payslip only where `payroll.individual_txn_pay_enabled` and Typed Pay Items
   are on. Without them the run writes no line, a deduction cannot be switched on, and the page says why.
10. **Without a setting nothing changes.** The run asks one more `exists` in a statement it already sends. Payslips, totals, lists and
    statement counts are the same.

## Consequences

- An absent day counts through yesterday, late and early minutes through today. Days after the run are included when the month is processed
  again; an ordinary clock-in after processing does not ask for that.
- The attendance cut-off window decides the dates, and the Payroll Policy's own absence count uses the leave window. A company with two
  different cut-off days sees two different periods.
- A half working day without clocking is one absent day, as in the Payroll Policy's count. What a day of leave costs there, 0.5 or 1 day
  (c3d7050f), changes neither the absent days nor the minutes: the leave covers the day either way.
- A break inside the time somebody missed is part of their Late In or Early Out, as attendance records them for everybody. After a morning
  off that ends before the break, leaving at once is therefore counted as the afternoon and its break.
- Schedule Group membership has no dates: an employee who changes group today is counted by the new group for the whole period.
- Overtime that is asked for and approved after the month was closed still gives up its late minutes, although that month deducted them.
  The overtime owner cannot see it yet; HR has to look at such a request. An owner decision, reported with the change.
- An employee who left, or moved to another company, before the month a late day falls in gets no line for that day.
- The previous web version would treat the lines as ordinary transactions. After a code rollback, process the open months again before
  closing them.
- `docs/SCALE-AND-RELEASE-RULES.md`: the days are read for all employees of a group at once, in a fixed number of statements; pricing is once a
  line, like every other calculated line. `test/attendance-deduction-10890-timing.test.ts` times the new access rules.
