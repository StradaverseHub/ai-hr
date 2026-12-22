# Auto Pre-Planned Overtime: a shift files ordinary Self Overtime plans in the background (board cd72cebb, stage 2)

Date: 22 December 2026. Status: built on branch `claude/preplanned-overtime-cd72cebb` for review. Not merged, installed or
accepted. One migration, `10430_shift_auto_overtime` (PROVISIONAL number). The approved plan on board item cd72cebb is the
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
   the attendance schedule owner; there is no second roster resolver.
5. **It acts as a named administrator.** Bulk jobs run under a person's freshly resolved access. A save runs as the
   administrator who saved; the nightly run acts as the administrator with the most recent save who still manages the whole
   group. When nobody qualifies nothing is planned, the nightly log says so and the shift page asks for the setting to be
   saved again. The plan's stored reason and the Source label say it was made automatically.
6. **"Nobody has acted on it" is decided under the row lock.** The job withdraws only its own pending plan with no recorded
   decision or reassignment, after locking the row, so an approver who acts at the same moment wins and nothing approved is
   ever withdrawn by the job.
7. **A date is planned again only after the job's own withdrawal.** A plan a person withdrew, cancelled or rejected is never
   filed again for that date, and an employee's own plan (rejected included) keeps the date.
8. **The database has the last word.** A partial unique index over auto rows allows one live auto plan per employee and date.

## Consequences

- A pending auto plan holds its date like any pending application: the employee withdraws it before filing their own plan or a
  clock correction for that date (`attendance_correction_one_pending_uq`).
- A shift change, a new holiday or an approved leave is reflected at the next nightly run or setting save, not at once.
- Plans the ordinary submission would refuse (no Self Overtime approval workflow, closed payroll) are not made; the run lists
  them on the shift page and tries again every night.
- Notifications are unchanged: one bell notice per plan to its approver, and an email per plan only where the customer switched
  attendance emails on and the approver opted in. Combining them into one message is an open owner decision.
- Stage 1 (removing step 4 of the shift page) is separate work.
