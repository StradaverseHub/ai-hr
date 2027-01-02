# The minutes of a break are taken off a day's overtime once, where the minutes are worked out

Date: 2 January 2027. Status: built on branch `claude/overtime-minutes-deduction-67038202` for review (board 67038202, approved
plan, decisions D1 to D7). No migration. Not installed. This record grants no deployment authority.

It extends [ADR-0134](0134-shared-attendance-policy-execution.md) (Calculation Rules of an Overtime Pattern) and keeps
[the legal minimum of overtime](2027-01-01-pay-item-rounding-once.md) (decision 6 there) as it is.

## Context

Employees take a break during longer overtime and do not clock out for it. HR wants 30 minutes taken off a day's overtime, for
days up to a limit or for every day. Step 3 of an Overtime Pattern, "Calculation Rules", also started empty, behind an Add button.

## Decisions

1. **Nothing changes for a pattern without the setting (D1).** The key `calculationRules.minuteDeduction` is absent when it is
   off, never null or false. A stored definition keeps its bytes and digest, and a stored day its evidence. A version that was
   switched on without Calculation Rules keeps having none; the form with its starting values is shown for drafts only and is
   stored with Save draft.
2. **Once a day, from the day's total (D2).** Overtime before and after the shift and both sides of midnight are one total. A day
   that is split at midnight gives the minutes up from its earliest date first, and every date keeps its own share.
3. **The order (D3):** approved limit, minimum, maximum, deduction, range, one rounding, Payroll. The limit of the first
   condition is compared with the minutes after the maximum and includes its own minute: 180 pays 150, 181 pays 181. The result
   is never below zero.
4. **A break is taken off once (D4).** Minutes the overtime already lost count towards the deduction: an unpaid break of the shift
   that lies in the overtime, and time clocked out between two pieces of work. On a day that is not a working day the time
   clocked out inside the scheduled hours counts as well, except during the scheduled unpaid break: that is the lunch of the shift,
   not the break of the overtime. Time outside the hours in which overtime can be earned never counts. Replacement Credit reads the
   same minutes, and its own "Break" setting takes only what is still missing.
5. **HR states that the minutes are a break (D5).** Overtime that is worked must be paid (Employment Act 1955, section 60A). The
   stored setting needs `breakConfirmed: true`; the service refuses it otherwise, for a draft as well, whoever posts it. If
   someone works through the break, HR adds the minutes as overtime in Payroll, which adds to the overtime of a pattern.
6. **Every day type the pattern includes (D6)**, and only Schedule Groups that take their rules from Overtime Patterns, from the
   Applies from date of the version (D7). A group with its own rules, a group on Manual and a day before that date are unchanged.
7. **One owner.** `overtimeMinutesToDeduct` in `lib/overtime-minute-deduction.ts` is the only sum and
   `packs/attendance/policy-duration.ts` the only place that applies it to a day. The figures are recorded with the day's
   duration and on its mark (`calc_trace.overtimePattern.minuteDeduction`). Overtime Records, approvals, Attendance Breakdown,
   its export and Payroll's details read those figures. The example in the editor uses the same sum for a day without another break.
   The figures keep the minutes really worked as well (`actual`, shown as Actual overtime), because a day of a switched-over group
   has none in `attendance.ot_minutes`. Such a day without the deduction has no figures and still shows a dash there.
8. **Payroll's legal minimum is not touched.** It is checked for the minutes that are left. A Pay Item that pays too little for
   them is refused as before.
9. **The older duration deductions of a pattern** (`deductions`) and this setting cannot be used together: two owners would take
   minutes off the same day.

10. **`actual` differs from `attendance.ot_minutes` in two places, on purpose.** `actual` is before the limits and the rounding, so
   that an approval or a maximum never changes the minutes worked; `ot_minutes` of an older day is after them. And an older Schedule
   Group without a clock setting counts from the first clock-in to the last clock-out, while `actual` leaves out the time clocked
   out. Do not repair either: the reason for the difference is beside the payable minutes. Everywhere else the two are the same number
   (test/overtime-minute-deduction-67038202-db.test.ts).

## Consequences

- Attendance Breakdown read "Not recorded" for Eligible and Approved overtime on days of a switched-over group, because it looked
  at the older evidence. It now reads the recorded steps of the day, and the pattern's name with them.
- The check before a switch-over uses the same owner. A day where the deduction takes minutes off says so beside the difference.
- Entered overtime is refused beside overtime of a pattern when the employee's Payroll Policy has a maximum of overtime hours
  (`unknownHours`, unchanged). A monthly limit in the Schedule Group takes the place of that maximum, and entered overtime is then
  accepted. The guide says so.

## Rollback

Code from before this record refuses a definition with `minuteDeduction`. A pattern that uses it then holds the overtime of its
days for review instead of paying a wrong amount. Use the setting only once the release is settled. Before a rollback, check that
no Overtime Pattern version has the key; if one does, correct the fault with a new release.
