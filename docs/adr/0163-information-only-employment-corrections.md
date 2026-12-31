# ADR-0163 — Information-only employment corrections

- Date: 2026-10-30
- Status: implementation candidate for approved feedback 8550b282; not release acceptance.

The five corrected facts remain owned by employment (company, group/join dates, grade) and assignment (employment type). A dedicated command validates the resulting record, checks fresh Workforce maintain access and HR administration of source/destination companies, locks the employment and uses optimistic preview fingerprints. It does not invoke operational movement, entitlement, payroll or document writers.

Assignment changes start on the business day of correction; prior versions and intentional movements remain intact. A company correction is permitted only when retained organisation dimensions are usable by the destination; otherwise the operational transfer workflow is required. Country changes are operational changes. Original hire events remain immutable. Each correction appends an employment.information.corrected event with full preimage, postimage, display values, reason, actor and method. The original values are retained even when a correction is later corrected again.

Before the first change, metadata read by existing persisted payroll outputs is preserved in an append-only snapshot per payslip. The snapshot is the verified pre-correction rendering baseline, not a reconstruction of unknown original documents. It never replaces a payroll transaction. Payroll detail, review and register readers use this snapshot for the retained document profile; statutory dated readers use the correction preimage for periods preceding the correction. Legacy payslips with intervening master changes and no independently reconciled original snapshot refuse correction; the current master must never be stamped as an original issued value. Missing or ambiguous current assignments, gaps in entity history, inconsistent lifecycle/organisation records or inaccessible payroll evidence refuse the correction. Retained document artifacts are never regenerated. A bounded security-definer document projection authorizes the actual paying company (or the released self-service owner), without widening current employee or Workforce RLS. It reads monetary amounts from the canonical payslip as exact decimal strings; only nonmonetary document fields are retained. Register rows use the same financial derivation after merging retained documents. Statutory report readers supplement only RLS-hidden historical rows through a fixed, principal-checked paying-company/period projection. Current visible rows remain authoritative. The projection exposes only the identity, dated service, statutory declaration and assignment fields those financial reports already use; all other employment/profile fields stay absent. Payslip and declaration amounts remain canonical, and the existing report arithmetic, line routing and PDF owners are unchanged. Annual report scope is the authorized company/year, without the interactive payslip list’s row limit. The employer switcher’s current flag still comes only from the actual current employment, never the historical projection. The existing signatory owner permits a retained paying-company document while retaining its effective-source/year and self-service checks. The SQL employment-status derivation has one pure database owner shared with normal SQL readers and tested against the TypeScript derivation. Independently verified legacy reconciliation uses scripts/reconcile-information-snapshots.ts, dry-run by default, with atomic permission/binding checks and immutable evidence references; see docs/INFORMATION-CORRECTION-RECONCILIATION.md. Current employee reports show corrected master information; finalized payroll outputs retain their baseline. Future calculations use corrected master information and dated assignment facts. No historical recalculation is scheduled. Correction reviews and writes join the existing leave dependency lock. The year-open, earned-accrual and entitlement-reprojection owners refuse historical processing dates before an information correction in the selected cohort, before writing any ledger entries. A current/future dated run remains available; a prior-period repair requires independent review rather than silently reinterpreting corrected master data.

Excel imports use the same command. The original source and server-built preview are immutable shared import attempts of kind information_correction. The browser confirms an attempt/hash, never authoritative changes. Blank cells mean unchanged. All rows are checked first. Each employee has one transaction containing both mutation and import outcome, serialized by the attempt lock; committed items are reused on retry. Invalid rows are retained as errors. Final confirmation counts include failed and unchanged rows. There is no destructive revert; a further reasoned correction restores a value.

Historical report readers, scheduled leave consumers, RLS visibility after company correction, populated upgrades, document before/after and native concurrency checks are required acceptance evidence. The journal allocation and installation remain separate from source implementation.

## Amendment — further employment details through their owners (approved feedback ccd3a65c, 2026-11-10)

Status: implementation candidate; not release acceptance.

The Excel correction template (version 2, detected by its exact header row) also corrects Business Unit, Department, Position, Division, Branch, Region, Line, Section, Team, Base, Category, Probation Period, Extended Probation Period, Confirmation Date, Notice Before Confirmation, Notice After Confirmation and Direct Superior. A version 1 file keeps its original behaviour, including ignoring a trailing Business Unit or Parent company column. The single-employee correction keeps its five facts; the command refuses the further details outside the template.

Each detail keeps its existing owner and is written untagged inside the correction transaction, so no Employment History row is projected and the existing event order is unchanged:

- Business Unit, Department and Position join the dated assignment version the correction already writes for company and employment type, effective on the confirmation day. Values must be usable by the resulting company. Business Unit is refused where the Group structure derives it.
- The eight organisation labels, the period value/unit pairs and Confirmation Date go through `setEmploymentInfo`, which keeps catalog checks with legacy tolerance, date order, final-confirmation derivation and the closed-payroll gate on the probation threshold. A period value without its unit, or the reverse, is refused.
- Direct Superior goes through `setReportingLine` (administrative, from the confirmation day): maintain on the subject, view on the superior, same company, active, not a test record, no self or reporting loop. A superior the user cannot view reads like an unknown Employee ID.

The command takes the owners' Access and leave-configuration locks before the employment's own locks. Excel previews of these details rehearse the owners' writes and roll back, so a refusal the save would meet is a row error naming the template column. The `employment.information.corrected` event keeps the full before/after for all fields, the batch and actor; the owners' own events are appended in the same transaction. The open Direct Superior line is part of the reviewed fingerprint. Rollback of an earlier movement is refused when a later correction changed Department, Position, Business Unit or Direct Superior that the movement set. History-row decoration stays limited to the original five facts: the further details apply from the correction day and never repaint earlier rows.

Historical leave processing is blocked only by corrections of fields leave processing reads (company, service dates, grade, employment type, organisation dimensions and labels, Confirmation Date). Notice-period, probation-length and Direct Superior corrections do not block it.

Excluded, with the template and import screen pointing to the owner: Basic Salary (dated compensation, ADR-0164 decision 3) and Tender Resignation, Resignation and Last Working Dates (movement-only exit-date authority) are corrected with the Movement import, Action "Update" (ADR-0164 slice C). Payment Method stays in the Bank and Statutory import, which carries the bank details a transfer requires. This template does not clear values, and terminated employees are still refused.

Import History lists every attempt and every section run (Profile, Family, Qualifications, Emergency Contacts) with Total, Successful and Failed, from a nullable `employee_import_run.import_section` (migration 4500; runs recorded earlier show "Not recorded"). Section runs are filtered read-side by the viewer's company access; their RLS is unchanged. The Information-Only Correction Import Log shows every row of the file, including rows refused at the check, limited to companies the viewer can view or to the uploader.

## Superseded in part (board 4604dccc, 2026-11-15)

"Assignment changes start on the business day of correction" is superseded by [dated information-only corrections](2026-11-15-dated-information-corrections.md): a correction applies from its Effective Date until each field's next recorded change.

## Amendment — Edit and Delete of a correction (approved feedback f3d30999, plan revision 2, 2026)

Status: implementation candidate; not merged, installed or accepted.

"There is no destructive revert; a further reasoned correction restores a value" is amended. There is still no
destructive revert: no correction event, assignment version or reporting line is updated in place or deleted. A
correction can now also be withdrawn by a compensating operation, matching the movement delete of
[ADR 2026-11-17](2026-11-17-comprehensive-movement-workflow.md):

- **Delete** (Employment History, on an Information corrected line or on the correction history of a movement line)
  needs the company-scoped movement delete permission (`workforce.movement.delete`, `assertMovementDeleteTx`) besides
  the correction's own maintain and HR-administration checks, and a reason. It appends
  `employment.information.correction-withdrawn` naming the withdrawn correction and the earlier versions it edited
  (`withdrawnSequences`, `withdrawnEventIds`), with the reason, the values before and after, the earlier corrections
  that apply again, the closed payroll in the changed period and the payslip snapshot count. The original event,
  reason, actor and time stay in the audit trail and the correction history, marked deleted.
- A withdrawn correction leaves the set of controlling corrections. The values it set are written again from what the
  remaining corrections and recorded movements give from its Effective Date, through the owners a correction uses
  (dated assignment writer, `setEmploymentInfo`, the employment row, the reporting line, organisation tags), after
  `app.preserve_information_payroll`. See the dated-corrections ADR, revision 5, for the rule.
- Closed payroll is a notice, as for a movement delete, and is never recalculated; issued payslips keep their preserved
  snapshot. A closed month in the restored company period paid under another company refuses the delete.
- **Edit** opens the same correction form on the correction's Effective Date and saves an ordinary correction that
  names the one it edits (`editsSequence`). An edit keeps the Effective Date; another date is a delete plus a new
  correction. Employment History shows the chain as one line (the latest version) with the earlier versions under View;
  deleting that line withdraws the whole chain. Corrections recorded by another owner (Direct Superior amendment,
  Organisation Hire Correction) and Group Join Date corrections (which align every dated record) are not edited or
  deleted here.

## Amendment — deleted corrections and the missing-action note (boards 43b22d5e and 63a82cd0, December 2026)

Status: implementation candidate; not merged, installed or accepted.

- A deleted (withdrawn) correction no longer decides any date or company: "statutory dated readers use the correction
  preimage for periods preceding the correction" now reads only ACTIVE corrections. See the dated-corrections ADR,
  revision 6 (migration 8160).
- An Information corrected line that cannot offer Edit or Delete says why under a "Why no Edit or Delete" disclosure:
  recorded through Correct hire details (change it on the Hired line) or the Direct Superior screen (its section on
  the Employment tab) or an older process; a Group Join Date correction (correct the date again); a later edit replaced
  it; the employee has left; for Edit only, it changed details corrected through the Excel import; or the viewer's role
  lacks recording/changing events or the movement delete permission. The correction history on a movement line shows
  the same note. View shows the reason HR gave, for the line and each earlier version. Permissions are unchanged.

## Amendment — every Information corrected event is edited and deleted (board 87938611, December 2026)

Status: implementation candidate; not merged, installed or accepted.

The exclusion of Group Join Date corrections from Edit and Delete (amendment f3d30999) and the "Group Join Date
correction (correct the date again)" note (amendment 63a82cd0) are withdrawn:

- A correction is a Group Join Date correction only when it changed the Group Join Date (`hiredOn` in its fields).
  Lining the dated history up to an unchanged Group Join Date (`alignedStart` alone) does not make one; such a
  correction is edited and deleted like any other, and its delete reverses only its own fields and keeps the
  alignment, which matches the Group Join Date it leaves in place.
- A Group Join Date correction is edited (the edit's own review lines the history up to the new date) and deleted.
  Delete puts back, in one transaction with the withdrawal event, the Group Join Date before the correction chain, the
  Join Date while it still holds the corrected value, and the start of the dated history where it was before the chain
  (`alignedStart.from` of the oldest Group Join Date change in the chain), through the same owners a correction uses
  (`alignHistoryStartTx`, which keeps a salary record a closed payroll was paid under, and the employment row). The
  Delete review shows Group Join Date, Join Date and "History starts" now and after. The withdrawal event records
  `groupJoinDate`, `historyStart` and the alignment's replacements.
- A record that would fall before the restored start, or that builds on the correction, is never overwritten: the
  delete is refused with that record named and linked (`InformationWithdrawalDependentError`): a recorded movement, a
  correction dated before the restored start or one that changed the Group Join Date again, a later salary record,
  closed payroll for a month ending before the restored start (it stays as issued), or an employment date before the
  restored Group Join Date. If the Group Join Date was changed by another route after the correction, the delete is
  refused and the date is corrected again instead.
- A movement refused because of an active correction (`CorrectionCompanyConflictError`) links straight to that
  correction's Edit and Delete (its latest version), each only when the correction allows it and the viewer holds the
  permission. A correction recorded through Correct hire details or the Direct Superior screen stays changed there; its
  note now links to that screen. Corrections of a former employee are unchanged. Permissions are unchanged.

## Amendment — a correction leaves one employee out of Generate Entitlement, not everybody (board fed8129b, 30 December 2026)

Status: built on branch `claude/generate-entitlement-never-blocks-fed8129b`; not merged, installed or accepted. Approved plan,
revision 1.

The boundary is unchanged: a correction of a field leave processing reads, dated after the start of the period, still asks for HR's
review before that employee's leave is worked out for it. What changes is whom it stops in Generate Entitlement. The whole run was
refused; now the corrected employee is left out, before the engine is asked and again when the run is released, and the others are
processed. The employee is shown as Needs Review with the corrected fields and the date, in the preview, the result, the records and the
log. HR checks the days and can add them in Leave Adjustments (D1).

`assertInformationLeavePeriodTx` stays in the year-open, the earned accrual and every other caller, with the same scope as before. The
other whole-run callers (Run Earned Accrual, the entitlement recalculation and the Leave Year Type correction) still refuse as they did.
How a run leaves an employee out is in [the leave bulk jobs record](2026-11-10-leave-family-bulk-jobs.md).
