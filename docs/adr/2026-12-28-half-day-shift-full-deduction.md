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

## Amendment, 28 December 2026 (board a708233b): the company setting is in the same section

Special Setting is removed (approved plan, revision 3), so decision 2's "stays where it is" no longer holds for the place, only for
the rule. The company setting is a line under the checkbox, in Allowed Durations, with a Change button that opens the list of
companies. The line is there with no company switched on as well, and for a leave type that counts calendar days, because it is
the only place to switch the setting on.

It is still one setting for every leave type of a company, still `company.leave_half_day_full_deduction`, and still saved as a whole
set by `setLeaveHalfDayFullDeductionCompanies`: the companies ticked go on and every other one the administrator manages goes off. It
saves by itself, never with the leave type. An administrator of some companies is offered those companies only, by the same function
the save uses (`app.is_admin_for`), and the save cannot reach another one. The deduction, the audit entries and the stored values are
unchanged.

## Amendment, 29 December 2026 (board 54667f1a): the place is Leave Duration Calculation

Allowed Durations is gone: the minimum days per application decides the durations (`2026-12-29-leave-minimum-decides-durations.md`).
The checkbox and the company line stand in Leave Duration Calculation, beside the choice of days they depend on. While that choice
is still open and not saved, the checkbox follows what is chosen on the page. Names, defaults, stored values and rules are unchanged.

## Amendment, 31 December 2026 (board 54667f1a, revision 2): one tick for every company, and the company setting is retired

The approved plan leaves one setting: the tick on the leave type. It replaces decision 2 (D2 of c3d7050f, "either setting is enough")
and the amendment of board a708233b.

- **The tick counts in every company.** The company line, its Change button, the action and the service that saved the companies are
  removed. Nothing writes `company.leave_half_day_full_deduction` any more, and no screen or AI tool reads it.
- **A new application reads the leave type only.** The rule it is charged under is recorded on it, also when the rule is "0.5 day", so
  an application is empty in `leave_request.half_shift_full_deduction` only when it was made before migration 10850, counts calendar
  days, or is the unpaid part of an Emergency Leave. An imported record is stamped with the leave type's rule as well.
- **An application without a recorded rule still follows the company setting** when it is cancelled, split or listed (decision 4). That
  is the only reason the column stays: without it the days given back could differ from the days charged. An edit counts the
  days again under the leave type's rule of today, as every edit does, and the history of the application says so when that changes.
- **The tick is shown only while working days count**, with no help text beside it. Before, it was greyed out for calendar days with a
  sentence that explained why. Hidden, it is not sent, so the stored tick stays and is there again when the choice is changed back.
- **Before a release, count the companies that have the setting on**, on staging and, with the owner's yes, on production. Where one
  has, its leave types would deduct 0.5 day again for a full day on a half-day shift until HR ticks them. The count only reads:

  ```sql
  select count(*)::int as companies, count(distinct tenant_id)::int as accounts
  from public.company where leave_half_day_full_deduction;
  ```

  Zero asks for nothing more. Otherwise the release waits until HR has said which leave types to tick. No migration ticks them: the
  setting covered every leave type, also those that count calendar days, and which of them HR wants is HR's choice. Run it as a role
  that sees every account: under row security it counts one account only.
