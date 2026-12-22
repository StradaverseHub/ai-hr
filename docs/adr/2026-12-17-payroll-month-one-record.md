# A payroll month is one record per company, period and cycle

- Date: 2026-12-17
- Status: implementation candidate for approved feedback 2c3ed4c6 (plan revision 1). Not merged, installed or accepted.
- Amends: the 02e2e6f6 addendum of [ADR-0186](0186-payroll-history-import-over-closed-months.md) (combined "By Import"
  row, scoped Revert) and the import's period close. Builds on ADR-0024 (one pay_period per company month, closed when
  every run of it is closed) and ADR 0181 (bounded, set-based reads).
- Migration: none. Migration 10050 was held provisionally and is not needed (see Consequences).

## Context

Payroll Process listed the AIHR run of a month ("Monthly") and the Payroll History imports of the same company, month
and pay cycle ("Monthly – By Import") as separate rows. A confirmed import also closed the whole company month
(`pay_period.status = 'closed'`), so AIHR refused to run payroll for the employees the file did not contain. Revert could
remove a whole import, or one company, month and pay cycle of it, but not one employee, and a whole-import Revert after
a partial one was refused.

## Decision

1. **One month record.** The list shows one row per company, payroll month and payroll cycle, whatever the source. The
   month's AIHR run and the imports it treats as already paid are one row: an import of a regular cycle counts against
   the month's regular run (which pays every regular cycle of the company), an import of any other cycle against the
   run of that cycle (`lib/payroll-month.ts`). Imports with no such run combine among themselves as 02e2e6f6 did. The
   AIHR run represents the row (its id, status and actions); an import-only row shows "Imported". Employees and net pay
   are added from `payroll_history_effective_batch` (each employee counted once, net in whole sen), in memory over the
   list's one read. Storage is unchanged: every run and import stays its own record.
2. **Month view.** View on a row holding imports opens `/payroll/month/[batchId]` (`payrollMonthView`): every employee
   of the month once (an imported result wins), with Payroll Source (System Processed or By Import), status (Processed,
   Reprocess Required, Closed, Imported, or Not yet processed for the regular run's population with no result while
   that run is not closed) and the run or file it came from. One keyset-paged read with the Source, Status and search
   filters in SQL; same access as the list (scopedAdmin, the company in scope). A row of an AIHR run alone still opens
   its run.
3. **Imports finalise employees, not months.** A confirmed import closes its own run and leaves the pay period as it
   was. The month closes the usual way, when its AIHR run is closed (closeBatch's cascade counts the closed import runs).
   An AIHR run leaves out every employee with an effective imported result for the month and a cycle it pays
   (`payrollImportedHistoryCoversPeriod`, part of the one population predicate) and lists them as skipped
   (`IMPORTED_HISTORY`, "By Import – skipped"). An import that corrected an AIHR payslip (an adopted record) does not
   take the employee off that run, so the existing reset and reprocess behaviour is unchanged.
4. **Revert down to the employee.** The Revert scope takes optional `employmentIds` (at most 500). The imports reverted
   are every confirmed import of that company, month and cycle still holding one of them; the removal is the existing
   reviewed, all-or-nothing `remove_batch`, limited to those employees' records. Each employee is reverted once per
   import and scope (`payroll-history-import.records-reverted`, with the employees, scope, reason and changes); when no
   record of an import is left in the scope, the scope is recorded as reverted, and the import as reverted when every
   scope is. A whole-import or month Revert after a partial one reverts the remainder instead of refusing. Import runs
   are never deleted; their counts and totals follow the effective view. Unlock stays for AIHR runs only.
5. **Already-used results need an acknowledgement.** When the review lists that the results were already used (a bank
   file exported, a statutory report generated, a later month calculated from them, an issued payslip), the
   confirmation refuses without `acknowledgeWarnings`, checked by the service, not only the screen.
6. **Months closed before this change.** A one-off owner-run data step
   (`scripts/reopen-import-closed-periods-2c3ed4c6.ts`, report-only by default) reopens months closed with no AIHR run
   through the `app.unlock_pay_period` escape hatch, with a `pay-period.reopened` event each. Months with an AIHR run are
   left; they reopen only through Unlock.

## Consequences

- No migration: the scope travels in the existing job input (migration 5055 already allows `acknowledgeWarnings`), the
  state binding (8300) does not inspect the scope, and every new fact is a domain event in an existing table.
- A reopened or new import-only month can be processed in AIHR for the employees the import did not contain; nobody is
  paid twice, because the run skips the imported employees.
- Revert removes imported results. It does not reverse bank payments or statutory submissions; the review lists them.
- The status filter still counts an import-only month as closed (its run is closed); only the pill says "Imported".
- The 02e2e6f6 grouped screen (`/payroll/history-import/group/[batchId]`) still works for old links but the list no
  longer links to it.

## Amendment, 22 December 2026: a reverted employee is System Processed again

An employee whose import over an open AIHR run is fully reverted returns to that run (ADR-0167, amendment of 22 December
2026). The month's row and view count them under System Processed, not By Import, and the run lists them under Reprocess
Required until HR reprocesses them.
