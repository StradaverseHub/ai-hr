# ADR-0186 — Import Payroll History over closed months

- Date: 2026-12-01
- Status: implementation candidate for approved feedback 6a93d02e (plan revision 1, approved 1 December 2026 15:43 MYT). Not merged, installed or accepted.
- Amends: the planner refusal "This workbook row matches a closed payroll result. Closed payroll records cannot be replaced through Import Payroll History" (Import Payroll History only). Builds on [ADR-0164](0164-movement-corrections-behind-closed-payroll.md) (closed payroll stays as issued) and the 16 November 2026 owner decision for board 8cff7fef (a read-only notice, never an automatic change to closed figures).
- Migration: `7870_payroll_history_closed_issued_artifact` (number confirmed by the staging coordinator on 1 December 2026; see docs/MIGRATION-ALLOCATION.md).

## Context

Import Payroll History already offered both treatments the request asked for ("Replace selected complete records" and
"Update listed Pay Item totals"), an all-or-nothing confirm, a preview, re-upload idempotence, revert, and an audit trail.
It already accepted a month whose AIHR run was processed but not closed (a detached baseline, ADR 6690-6699). It refused
a month whose run was CLOSED in Payroll. HR needs to correct or migrate figures for those months too.

## Decision

1. **A closed run is no longer a reason to refuse an otherwise valid row.** The closed run's payslip enters history as
   the record's adopted first revision through the existing ordinary-adoption route (0660: snapshot id = payslip id). The
   database already freezes that payslip (`payroll_history_adopted_payslip_frozen`). The imported payslip becomes the
   effective month, so year-to-date, PCB of later months, EA/CP8D and reports read the imported figures. All other row
   validations (company, Pay Cycle, Employee ID, period, Pay Item Code, amounts, earlier-import provenance) stay.
2. **The closed run stays as issued.** It is not reopened, recalculated or written. Migration 7870 lets the run's payroll
   administrators keep seeing the issued payslip in the run register, payslip print and header totals (native artifact
   view and batch-header override only; effective reads are unchanged). The employee keeps the issued copy as before.
3. **Explicit human confirmation.** Confirming any applied row over a closed month requires a reason and the tick
   "I understand this changes a closed month". The server refuses without them on both the single-transaction and the
   background-job confirm. The reason and each changed closed run are recorded on the import's `confirmed` history event
   and `payroll-history-import.committed` audit event. A later import of the same month (its first revision adopted a
   closed payslip) needs the same confirmation.
4. **Read-only notice.** Each changed closed run receives a `payroll-batch.history-import-changed` event (attempt, count,
   reason); the run screen shows "Figures for N employees changed by Import Payroll History on <date>" with a link to the
   import log, and whether that import was later reverted. Open or processed runs later in the same year are marked
   "Reprocess required" as before (`markHistoryAffectedPayrollTx`); closed runs never are.
5. **Statutory files are not resent.** The preview names the statutory files already recorded for the closed month
   (PCB/CP39, EPF, SOCSO and EIS, EA/CP8D) and says HR must arrange any amendment with the authority.
6. **Several runs for one employee-month.** With maintenance treatments, a run of exactly the row's Pay Cycle is matched
   first, otherwise a run recorded without a Pay Cycle. When still more than one matches, the row is refused naming the
   runs (run type, sequence and Pay Cycle) and asking for the Pay Cycle column, instead of a general message.
7. **Counts.** The preview and the result count Pay Items (updated, added, removed, unchanged) as well as rows, and the
   number of failed rows; each failed row keeps its row number and reason.
8. **Revert** of an import over a closed month restores the adopted issued payslip as the effective record (existing
   revert path; adopted restores are not blocked by later processing).

## Consequences

- After such an import, later months' PCB, EA and year-to-date use the imported figures for the closed month. Statutory
  submissions already made are not regenerated or resent.
- A closed run with an adopted payslip cannot be unlocked and regenerated for that employee until the import is
  reverted (existing frozen-payslip guard).
- A record whose processed run was imported over while open (detached baseline) and closed later is not flagged as a
  closed month on a further import; its run already shows the issued payslip through its capture.

## Addendum, 5 December 2026 (board 02e2e6f6): combined display, scoped Revert, closed-run change log

> Amended 17 December 2026 by [a payroll month is one record per company, period and cycle](2026-12-17-payroll-month-one-record.md)
> (board 2c3ed4c6): the AIHR run and its imports are one Payroll Process row with one month view, imports no longer
> close the pay period, Revert scopes down to the employee, and a whole-import Revert after a partial one reverts the
> remainder instead of refusing.

1. **Combined display.** Payroll Process lists the imported runs of one company, payroll period, pay cycle and imported
   cycle name as one "By Import" row ("N imports combined"), grouped in memory from the list's one read
   (`groupImportRows`). Employees and net pay are added from `payroll_history_effective_batch`, which counts an employee
   only in the run holding their effective revision, so overlapping imports are not double counted. Storage is
   unchanged: every import remains its own attempt and run. View opens `/payroll/history-import/group/[batchId]`
   (`payrollHistoryImportGroup`): each import, and every employee once from the import holding their effective result.
2. **Scoped Revert.** `remove_batch` takes an optional scope `{companyId, period, cycleId}`. The review needs
   `payroll.history.revert` for that company only and covers only the import's records in that scope; the confirmation
   is the existing all-or-nothing job. Each scope is reverted once (`payroll-history-import.scope-reverted`, with the
   reason and the changes); the import's `reverted` event is written when every scope it holds has been reverted and
   every company in it is administered by the confirming session. A whole-import Revert (Log File) after a partial one
   is refused. The row's view may choose all of its imports or any of them (`alsoAttemptIds`, scoped only): their
   contributions are removed together as ONE reviewed removal (`removeHistoryAttempt` applied for each), confirmed by one
   job in one transaction; each chosen import is recorded exactly as if reverted alone, in the chosen order, so any
   once-only refusal rolls back the whole removal. An import already reverted for the scope is not offered and is
   refused by the review.
   Owner approval, 5 December 2026 ("Yes, widen it"): the database state binding
   (`app.payroll_history_maintenance_state_bind`, migration 6690) accepted one removed import per `remove_batch`
   removal; migration 8300 widens it to `attemptId` plus `alsoAttemptIds`. Every named import must be confirmed and none
   may be the removal itself, the record must hold a revision of at least one of them, and the new state must be the old
   state minus every named import's entries (or the retained native owner when no imported contribution remains). A
   revision for a record none of them holds is still refused, and every other check is unchanged. The once-only rule is
   checked for every chosen import with the confirmation's other checks, before anything is written.
3. **Later months.** A history correction or revert marks later processed runs as before (§4). Closed native runs of the
   corrected month or a later month of the year that paid the employee are now recorded in the closed-run change log
   (migration 8300), so a later Unlock marks those employees Reprocess Required, and they receive the same read-only
   closed-run notice (`payroll-batch.history-import-changed`, naming the maintenance attempt).
4. **Unlock and adopted payslips.** The Consequences' unlock guard (`app.payroll_history_batch_adopted`) is unchanged and
   shown on the Unlock screen. It reads the adopted snapshot, which a revert keeps. Releasing it after a revert, as the
   approved plan describes, is NOT built: the adopted payslip stays frozen (`payroll_history_adopted_payslip_frozen`)
   and is the history snapshot's own row (foreign key snapshot.id -> payslip.id), so a reopened run could not reprocess
   or reset that employee. Releasing it needs a decision on how a fully reverted adoption leaves payroll history. Until
   then the refusal says so: the run's payslips were replaced by imported payroll history, so the run cannot be unlocked,
   and reverting the import does not change this (the Consequences' "until the import is reverted" was not true).

## Addendum, 22 December 2026: reverting an import over an open run

Decided with the ADR-0167 amendment of the same date (migration 10400). An import over an OPEN run keeps a detached copy;
a full revert now returns the employee to that run instead of making the copy the month's figure. This holds too when the
run was closed in the meantime with a payslip for the employee: the payslip as issued counts again, and importing the
month once more is an import over a closed month, with its reason and confirmation. A closed run without a payslip for the
employee cannot hold them, so the copy counts.

Point 4 above is unchanged: a run that was already closed when its payslip was adopted has no detached copy (the adopted
payslip is the snapshot's own row), stays frozen, and cannot be unlocked after the revert.
