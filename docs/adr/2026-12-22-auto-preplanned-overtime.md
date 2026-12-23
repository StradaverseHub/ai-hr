# Auto Pre-Planned Overtime: a shift files ordinary Self Overtime plans in the background (board cd72cebb, stage 2)

Date: 22 December 2026. Status: built on branch `claude/preplanned-overtime-cd72cebb` for review. Not merged, installed or
accepted. One migration, `10460_shift_auto_overtime` (PROVISIONAL number). The approved plan on board item cd72cebb is the
requirement, with owner decisions D3 (auto plans go through approval like any filed plan), D4 (plans are created 14 days
ahead) and D5 (a changed time replaces upcoming plans nobody has acted on; switching the setting off keeps plans that exist).
This record grants no deployment authority.

## Context

Some shifts always carry the same extra hours. HR asked for a tick box on the shift, "Auto Pre-Planned Overtime", with a
start and an end time, instead of every employee filing the same Self Overtime plan each day. A plan is only a request: what
is paid is decided by clocking and the Schedule Group's overtime rules, and that must not change.

## Decisions

1. **The setting is a dated, append-only record per shift** (`shift_auto_overtime`). Each save adds a revision with the date
   it applies from (today or later). The setting on a date is the highest revision that has started by then, so the last
   saved change wins from its start date and earlier dates keep what applied. A shift is shared by every company of the
   customer, so only a group-wide HR administrator may save it; the service and row security both check.
2. **The plan is an ordinary Self Overtime application.** It is filed through the one submission writer
   (`core/attendance.ts` `insertAttendanceCorrectionRequestTx`), so routing, freezing of the approval workflow, locks, guards,
   events and notifications are those of a plan the employee files. No overtime calculation reads the new marker.
3. **The marker is the shift's id, not a yes/no** (`attendance_correction.auto_preplanned_shift_id`). It says which shift made
   the plan, which "the shift for this date changed" needs. It is written at insert, only by the job, and never accepted from
   a request.
4. **One background job on the bulk-job kernel** (`auto_preplanned_overtime`, default lane, one run at a time per customer). It
   works out the whole window (today and the next 14 days) every time and brings each employee's auto plans in line with their
   own schedule, so a missed night, a repeated run and two overlapping runs end in the same place. Shift and day type come from
   the attendance schedule owner; there is no second roster resolver. It looks at employees 32 at a time without a lock, and
   then works on one employee and date in each transaction: a filing holds the company's policy epoch row (0590) until it
   commits, so an Overtime Setting save waits for one filing at most, never for an employee's whole window.
5. **It acts as a named administrator.** Bulk jobs run under a person's freshly resolved access. A save of the shift's setting
   runs as the administrator who saved; the nightly run, and the run after an Overtime Setting was saved (often by an
   administrator of a few companies), act as the administrator with the most recent save who still manages the whole
   group. When nobody qualifies nothing is planned, the nightly log says so and the shift page asks for the setting to be
   saved again. The plan's stored reason and the Source label say it was made automatically.
6. **"Nobody has acted on it" is decided under the row lock.** The job withdraws only its own pending plan with no recorded
   decision or reassignment, after locking the row, so an approver who acts at the same moment wins and nothing approved is
   ever withdrawn by the job.
7. **A date is planned again only after the job's own withdrawal, or when HR had to clear a plan that was out of date.** A plan a
   person withdrew, cancelled or rejected is never filed again for that date, and an employee's own plan (rejected included) keeps
   the date. The one exception is an approved plan that no longer matched the rules of its date at the moment a person withdrew it
   (decision 11): while its start is still ahead, the job files the date again. That fact is worked out under the row lock from the
   plan's recorded contract and kept in the withdrawal's own event (`outdatedPlan`); the job's own withdrawal is told by its event
   too (`autoPreplannedShiftId`). The reason a person typed is never read.
8. **The database has the last word.** A partial unique index over auto rows allows one live auto plan per employee and date.
9. **An undecided auto plan never blocks the employee.** It is not their request, so it may wait beside their clock correction,
   clocking removal or Replacement Credit claim for the same date (`mayWaitSideBySide`). Everything a person files keeps the
   rule of one waiting request per date, and two requests for overtime never wait together. `attendance_correction_one_pending_uq`
   therefore covers what people file, and `attendance_correction_one_pending_ot_uq` covers overtime requests, whoever filed them.
10. **A claim and an auto plan may wait together but are never both approved.** Approving a claim whose date still has an
    undecided auto plan is refused, naming the date and saying to decide the auto plan first, and so is approving an auto plan while the date has a waiting or approved
    claim or a banked credit. Rejecting either lets the other through. The approval cannot withdraw the plan by itself: the
    database lets only the applicant or a scoped HR administrator cancel an application (0592), and a claim's approver is often neither.
11. **A waiting plan never outlives the rules it was filed under.** When it is filed, a plan is bound to the employer and the
    dated Overtime Setting of its date (0590). Payroll refuses an approved plan bound to other rules, and a plan older than a
    Schedule Group's first setting keeps its date on the older calculation. The job therefore compares every plan with the rules
    of its date and files a waiting one again when they differ (`settingChanged`, `companyChanged`). A save of a Schedule Group's
    Overtime Setting, and the switch-over of a company's overtime rules to Overtime Patterns (94b2edd0), start a run as soon as
    they have committed (`packs/attendance/schedule-overtime-save.ts`); if that start fails, the nightly run does the same work. A plan an
    approver has acted on is left as it is and listed on the shift page, each with a link to its application, where HR withdraws
    it, one at a time for now. A date still ahead is then filed again at once (decision 7). A date that has passed is not: its
    overtime is paid only after a new overtime request is approved, which the shift page and the application say before HR
    withdraws. An outdated approved plan of a date that has passed stays on the list until the payroll month that pays its overtime
    is closed (at most 366 days), with the total when there are more than the page shows.
12. **A replacement is one transaction.** The old plan is withdrawn and the new one filed together. When the new one is refused, or a
    Replacement Credit claim holds the date, the old plan stays and the run reports it. The old plan goes without a new one only
    when the date is taken by something that replaces it: the employee's own overtime request, an approved plan, counted overtime or
    another run's plan. On the day itself, a new start that has already passed leaves the old plan for that date.
13. **Every run leaves a record** (`shift_auto_overtime_run`), because a bulk job is visible only to the person it ran as. Every
    administrator who may save the setting sees the last run that covered the shift.
14. **HR is told about a problem once.** A run nobody asked for sends its notice only when it found a problem that the last full
    run, and the shift saves since, had not: another employee, or another reason for the same one. Dates and references do not
    count, since the window moves every night. A save of the shift's setting always reports back.
15. **The warning names everything that pays the full approved plan.** Schedule Groups on the Approved Overtime method (those that
    use the shift, and those of employees rostered onto it from another group), and employers whose older attendance policy
    counts approved overtime as requested or as the greater figure, for employees no dated setting decides.
16. **A held payroll run says who.** A run refused because of undecided or incomplete overtime days names the first ten employees
    and dates and counts the rest. The run's result page reads them through `app.payroll_run_review` (7100), restated in 10460
    with that one field added, so the names reach only a reader who administers that company's payroll. Each day shown carries what
    frees it: decide the waiting request, withdraw the approved plan made under an earlier Overtime Setting or employer, or what a day
    without the employee's own complete clock times needs (`packs/attendance/held-overtime-remedies.ts`). A day clocked before a transfer with an earlier date was
    entered keeps its record under the former employer (0551), and every one of those steps is refused for it or changes nothing.
    Only the transfer frees it, so the text names that alone: change its Effective Date to a later day, or roll it back. A day no
    record explains is told the first two, and that saving the day counts it again when the clock times are the employee's own.
    A clock time that is missing, entered or corrected by HR, or imported: a dated Overtime Setting counts captured clockings only
    (ADR-0134), so adding, correcting or importing one leaves the day held, and the text does not advise it. It names what does free
    the day: a clock-out the employee still makes, their own complete clockings restored, or, without clock times, approved unclocked
    work. That last one needs a setting that pays Actual Hours and allows backdated overtime without clocking, a date still inside its
    backdate limit, and at least one minute of overtime. On Manual the box has no effect. Under Intersect and Approved Overtime the
    request is accepted and approved, but the day stays held: they count a planned time, and unclocked work cannot have one. A day
    without overtime, or under another setting, has no step. Whether clock times HR approved or imported should count is with the
    owner, as a separate item. `test/overtime-held-clock-cd72cebb.test.ts` follows each piece of advice until the day is free.
    A day longer than the last range of its Overtime Pattern (94b2edd0, `rangeNotCovered`, only where the rules come from patterns)
    is read from the calculation the Attendance owner already recorded. The text says to withdraw an approved overtime
    that is wrong and approve a new one, and to leave the last "To" blank for later days. It also says that a changed pattern starts today at
    the earliest and does not change an earlier day: activation, assignment and the database (0551) refuse a past start, and
    counting the day again uses the version of that day. When the times are right and overtime is paid on them, no step frees such a
    day; how it is paid is with the owner, and the text does not claim one.
17. **An overtime request that ends counts its day again.** Until now only a plan filed under an Auto setting that pays by
    approval did. Withdrawing any other approved request left the day refused, or on the older calculation; and a request that still
    waited on a day already worked made the day refused, which stayed so after the request was rejected or withdrawn. Either way the
    payroll run was held with nothing left to decide. The day is now counted again in the transaction that ends the request:
    withdrawing an approved request keeps the locks and refusals the Auto case already had (a closed payroll month, a settlement, a
    Replacement Credit), while ending a request that only waited never fails because of them, nor because the calculation itself is refused: the count
    runs in a savepoint of its own, and the day is then left as it is.
    This changes every overtime request, not only auto plans. Two days are not counted: one first counted for another employer, whose
    source never changes (0551), and one whose request is rejected by an approver who may not correct the employee's attendance,
    because a rejection opens no write authority (0592). HR counts the second by saving the day in Attendance Records; the held text
    says so whenever none of the remedies above fits.

## Consequences

- The employee files a clock correction or a Replacement Credit claim without withdrawing the auto plan first. To file their own
  overtime for the date they still withdraw it, or wait for its decision.
- The job files no new plan for a date that already carries a live Replacement Credit claim.
- A shift change, a change of employer, a new holiday or an approved leave is reflected at the next nightly run or setting save, not
  at once.
- Only today and the next 14 days are brought in line. A waiting plan of a day that has passed is named, with the employee and the
  date, when payroll is processed.
- After an Overtime Setting change or a switch-over the approvers receive the plans of its dates again, as new requests.
- Plans the ordinary submission would refuse (no Self Overtime approval workflow, closed payroll) are not made; the run lists
  them on the shift page and tries again every night.
- After an Overtime Setting change there can be many approved plans to withdraw. One action that files them all again would send one
  notice per plan, so it waits for the owner's decision on notices.
- Overtime Backdate Control has no exemption for a withdrawn outdated plan: a new request for a date older than the group's limit is
  refused. The application says so, with the earliest date, before HR withdraws.
- Notifications are unchanged: one bell notice per plan to its approver, and an email per plan only where the customer switched
  attendance emails on and the approver opted in. Combining them into one message is an open owner decision.
- Stage 1 (removing step 4 of the shift page) is separate work.
