# Closing attendance stores the results and locks the dates in the database, and nobody who clocks waits for it

Date: 2 January 2027. Status: step 2 of board 77cc26d7, part A (tables, lock, services, background job), built on branch
`claude/attendance-close-77cc26d7` for review. Migration 11230. No screens yet. Not installed. This record grants no deployment authority.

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
3. **Closing calculates nothing again.** HR runs a check first; it reads the results through step 1's reader and takes a digest of the rows
   each date comes from. Closing stores the checked result only if the digest is still the same; otherwise the employee stays open and is
   named. A figure that its owner refuses, a request that waits, a missing clocking or a shift that is not over is an open item, never a
   zero. HR can accept a missing clocking with a remark.
4. **The lock is in the database, once for each statement.** Triggers on the eight tables that hold what was recorded (attendance, clockings,
   requests, day corrections, overtime, roster, dated shift, Replacement Credit) refuse a write that changes a closed date, whatever wrote it. The
   services refuse earlier, in words, through the same question (`app.attendance_closed_days`).
5. **Writers never wait for a close.** The close (a) marks its dates and commits, so that every new write is refused; (b) lists the
   transactions that had already written; (c) waits until those have ended, without holding a lock; (d) reads the digests again and stores.
   The close takes no lock of an employee, and a writer takes no lock of a closed date, so there is no circle to wait in. The price: a close
   waits for every transaction that is writing attendance at that moment, also another customer's long import.
6. **Unlocking is one transaction**: the payroll runs first, then the closed dates in key order. A date that a closed payroll covers is refused,
   with the run to unlock first. A processed run is marked Reprocess Required for those employees.
7. **Leave may still be approved or cancelled on a closed date** (owner decision D3). The date keeps its stored result and is marked; the
   list shows that it has to be unlocked and closed again.
8. **Settings do not move a closed date**: a rule, a shift, a holiday, a pay item or a transfer can change, and the stored result stays.
9. **Two permissions for each company**: `attendance.close` (HR Admin, Super Admin) and `attendance.unlock` (Super Admin), together with an HR
   administrator role in that company. Payroll administrators of the company read what was stored. Everybody who sees an employee can be told
   that a date is closed, and nothing else.
10. **The row rule of `attendance_overtime_source` is asked once for a statement.** The same people see the same rows, including a record
    that has no attendance row; only the time changes.

## Consequences

- A company that never closes keeps exactly what it had: no row, no trigger hit, no changed answer.
- After a rollback of the program the dates stay locked in the database. To lift the lock, set them to `unlocked` first.
- What changed between two closes is derived from the two stored revisions when the history is read, and is not stored a third time.
- Retrieving closed results into a payroll is step 3.

## Rejected

- **Locking each employee while closing.** The employee's lock is the one a clocking takes: a close of thousands would make people wait at the
  gate.
- **Only a check in the services.** More than twenty paths write attendance; one that forgets would change a closed date silently.
- **Calculating at the moment of closing.** HR would close figures that nobody has seen.
- **Copying the settings into the closed date.** The stored lines already carry what the settings gave.

Evidence: `test/attendance-close-result-77cc26d7-db.test.ts` (what is stored, unlocking, history), `test/attendance-close-paths-77cc26d7-db.test.ts`
(every way attendance is written), `test/attendance-close-race-77cc26d7.test.ts` (the same moment), `test/attendance-close-access-77cc26d7-db.test.ts`
(who may), `test/attendance-close-row-rule-77cc26d7.test.ts` and `test/attendance-close-11230-timing.test.ts` (the row rule),
`test/attendance-close-11230-upgrade.test.ts` (the migration over existing data) and `test/attendance-close-scale-77cc26d7.test.ts` (5,000
employees and 31 days, and what the lock costs a clocking).
