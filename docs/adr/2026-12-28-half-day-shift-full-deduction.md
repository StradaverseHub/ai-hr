# A half-day shift can deduct a full day per leave type, and each application keeps the rule it was charged under

Date: 28 December 2026. Status: built on branch `claude/half-shift-full-day-c3d7050f` for review (board c3d7050f, approved
revision 1, decisions D1 to D4). Migration 10850. Not installed. This record grants no deployment authority.

## Context

A full day of leave on a half-day shift deducts 0.5 day. The only way to deduct 1 day was the company setting
(`company.leave_half_day_full_deduction`, Special Setting > Half-day deduction), for every leave type at once. That setting was
also read again when an approved leave was cancelled, so changing it between the application and the cancellation gave back a
different number of days from the number charged.

## Decisions

1. **One checkbox per leave type.** "Allow Full-Day Deduction for Half-Day Shifts" in the Allowed Durations section of
   Application Rules, stored in `leave_type.half_shift_full_deduction`, off for every existing leave type. When it is ticked
   the full day is deducted automatically; the employee is not asked (D1).
2. **Either setting is enough** (D2). The company setting stays where it is and works as before (D3). Unticking the box does
   not switch the company setting off, so the section says how many of the administrator's companies have it on.
3. **Working-day leave types only.** A leave type that counts calendar days already deducts 1 day for every date. Its box is
   greyed out and not sent, so saving the section keeps what is stored.
4. **The application keeps its rule.** `leave_request.half_shift_full_deduction` records the rule in force when the days were
   counted (company setting or leave type), on submission and on an edit that counts them again. A cancellation, the parts
   it is split into, Leave Taken and the balance projection weigh the dates with it, so the days given back are the days
   charged. It is null for every application made before migration 10850, for calendar-day leave types, for imported records
   and for the unpaid part of an Emergency Leave; the company setting is then read, as before.
5. **Emergency Leave: each part follows the leave type it is taken from** (D4). A date can weigh 1 day as Annual Leave and
   0.5 as Sick Leave. `core/leave-emergency-split.ts` shares the span between them, and its figures are those of the single
   walk it replaces whenever both types weigh every date alike. The preview shows the span at Annual Leave's rule: which
   dates Sick Leave takes is known on submission. Emergency Leave's own box has no effect on days taken from other types.
6. **One place turns the rule into a weight.** `scheduleForLeave` adjusts the resolved work schedule; `dayWeight` is
   unchanged. An adjusted schedule is never cached or shared between leave types: a list weighs each application with its own
   rule and reads the schedule once.

## What does not change

First Half, Second Half and hourly leave, and a half day at the start or end of a leave, deduct what they did. A public holiday,
a rest day and an off day are counted by the day types the leave type includes, as before. No permission, approval rule,
statement count or AI tool changes, and no stored application is counted again.
