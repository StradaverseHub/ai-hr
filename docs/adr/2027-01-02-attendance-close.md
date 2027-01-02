# Closing attendance stores the results and locks the dates in the database, and nobody who clocks waits for it

Date: 2 January 2027. Status: step 2 of board 77cc26d7 (tables, lock, services, background job, screens), built on branch
`claude/attendance-close-77cc26d7` for review. Migration 11230. Not installed. This record grants no deployment authority.

## Context

Attendance stayed open for ever: a clock time, a request or an overtime decision could change after HR had checked the month and after
Payroll had used it. HR now closes attendance for chosen employees and dates; the results are kept and the dates are locked; an
administrator can unlock them with a reason. What is stored is what step 1 shows
([one reader of what attendance gives to Payroll](2027-01-02-attendance-payroll-results-one-reader.md)).

## Decisions

1. **The closed thing is one employee on one date.** A date is closed once it is over (an overnight shift when it ends, never today; the
   database refuses today as well). `attendance_close` holds the state now; each close writes a new revision of `attendance_close_result` with
   its `attendance_close_line` rows, which never change. A closed date with nothing to pay is still a full answer: it has a result and no lines.
2. **Overtime is stored before the monthly maximum**, because that split belongs to the whole cut-off period and is made while Payroll is
   processed. An allowance belongs to a period: it is stored when the last date of its month, week or day is closed, and leaves the current
   revision when one of those dates is unlocked.
3. **What HR checked is what is stored, or nothing.** HR runs a check first; it reads the results through step 1's reader. Once the dates are
   marked and nobody is writing any more, closing asks the same check again for exactly those dates and compares the whole answer: days,
   lines, allowances and open items. Where it is equal, the checked result is stored. Where it is not, the employee stays open, with the
   reason: the attendance changed, or a setting did (a rule, a shift, a group, a holiday, a Pay Item, an allowance policy). A digest of the
   recorded rows tells the two apart. It names its columns, and a test asks for a decision on every column a later release adds. A date
   closed earlier still counts towards an allowance unless leave changed after its current close. A figure that its owner refuses, a request
   that waits, a missing clocking or a shift that is not over is an open item, never a zero. HR can accept a missing clocking with a remark.
4. **The lock is in the database, once for each statement.** Triggers on the eight tables that hold what was recorded (attendance, clockings,
   requests, day corrections, overtime, roster, dated shift, Replacement Credit) refuse a write that changes a closed date, whatever wrote it. The
   services refuse earlier, in words, through the same question (`app.attendance_closed_days`).
5. **Writers never wait for a close, and a close does not wait for ever.** The close (a) marks its dates and commits, so that every new
   write is refused; (b) lists the transactions that had already written; (c) waits until those have ended, without holding a lock; (d) asks
   the check again and stores. Its locks make no clocking wait: marking and storing hold a key share lock on the employment rows (foreign
   key), which only a transaction that locks such a row for update refuses, and then the close waits; a leave note holds one on the closed
   date, which closing and unlocking leave room for. So there is no circle to wait in. The price: a close waits for every transaction that is
   writing attendance at that moment, also another customer's long import. After 15 minutes it gives up, stores nothing more, opens its dates
   again and says so; HR can close again from the same check.
6. **Unlocking is one transaction**: the payroll runs first, then the closed dates in key order. A date that a closed payroll covers is refused,
   with the run to unlock first. A processed run is marked Reprocess Required for those employees. The answer says how
   many of the chosen employees had nothing to unlock.
7. **Leave may still be approved or cancelled on a closed date** (owner decision D3). The date keeps its stored result and is marked; the
   list shows that it has to be unlocked and closed again. Leave history that is imported is noted as well, also when the opening balances
   already have it: the day is a day of leave either way. Approved Sick Leave that takes a date out of approved Annual Leave
   (`docs/adr/2027-01-02-approved-sick-leave-replaces-annual-leave.md`) marks the date once, as one change, and its history names both leave
   types. The mark is never left out because the employee was on leave before and after: an allowance rule can count the days or the times of
   one leave type (`leaveDays`, `leaveCount`), so an allowance stored from the date can be wrong although the day looks the same.
8. **Settings do not move a closed date**: a rule, a shift, a holiday, a pay item or a transfer can change, and the stored result stays. The
   employee's own dated shift decides each date, so it is refused for a closed one. Saving the same entry again writes nothing. Saving
   another one without an effective date would replace the entry from its own start, so HR is asked for a date after the closed ones.
9. **Two permissions for each company**: `attendance.close` (HR Admin, Super Admin) and `attendance.unlock` (Super Admin), together with an HR
   administrator role in that company. Payroll administrators of the company read what was stored. Everybody who sees an employee can be told
   that a date is closed, and nothing else.
10. **The row rule of `attendance_overtime_source` is asked once for a statement.** The same people see the same rows, including a record
    that has no attendance row; only the time changes. A record of a company whose payroll the reader has needs nothing more; for any other
    record the attendance row is asked by its key (`OFFSET 0` keeps the planner from answering it from a hash of the whole attendance table).

11. **The Attendance Status of an employee is worked out when it is read**, for the dates the page shows: Open, Pending Closing, Closed or Unlocked.
    It is stored nowhere, so it cannot disagree with the dates. Only dates that are over count. The numbers above the list arrive after the
    list and keep their place, and the list never waits for them. The filter and the numbers work for up to 10,000 employees and 4 seconds;
    beyond that the page asks for a company or a department, and shows no number at all rather than a zero.
12. **Who meets a closed date reads what to do next, and no name.** An employee reads that HR has closed the date and that HR can help; HR and
    approvers read that an administrator has to unlock it. The services name the dates. When the database refuses, because the date was
    closed in the same moment, the same words are shown without the date. The app receives the sentence in its own language.
13. **The assistant gets no new data.** It can name the actions as things a person does on the page. Where its own tools meet a closed date they
    answer with a refusal they already have, which sends the person to the page.

## Consequences

- A company that never closes keeps exactly what it had: no row, no trigger hit, no changed answer.
- After a rollback of the program the dates stay locked in the database. To lift the lock, set them to `unlocked` first.
- What changed between two closes is derived from the two stored revisions when the history is read, and is not stored a third time.
- Retrieving closed results into a payroll is step 3.
- An installed app from before this release shows its general sentence for a closed date when its language is not English; an updated app
  prints the sentence of the server.

## Measured

5,000 employees and 31 days, on the runner of GitHub Actions (2 January 2027):

| What | Time |
|---|---|
| The check, 100 employees in a step | 39 to 41 s, the longest step 0.9 s |
| The close, 25 employees in a step | 149 to 171 s, the longest step 0.9 to 1.2 s |
| Unlocking 200 employees (6,200 dates) | 0.9 s |
| A clock-in, without the lock / with it / with all 155,000 dates closed | 0.38 s / 0.37 s / 0.38 s |
| An import of 200 clockings, the same three | 15.6 s / 15.3 s / 15.6 s |
| The lock alone, for one row / for 5,000 rows, all dates closed | 0.04 ms / 9.5 ms |
| Overtime records of 10 employees, before 11230 / with it, for HR of the whole customer | 1,292 ms / 0.7 ms |
| The same, for the HR Admin of one company | 1,655 ms / 13 ms |

The Attendance Status, 9,991 employees with half a month closed and two waiting items each (same runner, same day):

| What | Time |
|---|---|
| The four numbers above the list | 1.5 s, of which 1.1 s for the status |
| The same, without asking the list of visible people first (11130) | the status alone 3.7 s |
| A page of 50, filtered by a status / without the filter | 2.0 to 2.3 s / 0.8 s |
| A page of 200 | 1.2 s |

## Rejected

- **Locking each employee while closing.** The employee's lock is the one a clocking takes: a close of thousands would make people wait at the
  gate.
- **Only a check in the services.** More than twenty paths write attendance; one that forgets would change a closed date silently.
- **Storing what is worked out at the moment of closing.** HR would close figures that nobody has seen.
- **Comparing the recorded rows only.** A setting that changed after the check would be stored with the old figure, without a word.
- **Copying the settings into the closed date.** The stored lines already carry what the settings gave.

Evidence: `test/attendance-close-result-77cc26d7-db.test.ts` (what is stored, unlocking, history), `test/attendance-close-compare-77cc26d7.test.ts` (the
comparison), `test/attendance-close-digest-77cc26d7-db.test.ts` (the digest's columns), `test/attendance-close-payroll-77cc26d7-db.test.ts` (payroll
over closed dates), `test/attendance-close-paths-77cc26d7-db.test.ts`
(every way attendance is written), `test/attendance-close-replaced-leave-77cc26d7-db.test.ts` (Sick Leave that replaces Annual Leave), `test/attendance-close-race-77cc26d7.test.ts` (the same moment), `test/attendance-close-access-77cc26d7-db.test.ts`
(who may), `test/attendance-close-row-rule-77cc26d7.test.ts` and `test/attendance-close-11230-timing.test.ts` (the row rule),
`test/attendance-close-11230-upgrade.test.ts` (the migration over existing data) and `test/attendance-close-scale-77cc26d7.test.ts` (5,000
employees and 31 days, and what the lock costs a clocking).
