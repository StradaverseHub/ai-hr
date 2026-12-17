# Movement import "Remove all existing Movement events": roll back, correct the hire, fold; never delete (board 0fa3eb53 step 1)

Date: 16 December 2026. Status: built on branch `claude/movement-import-replace-step1-0fa3eb53` for review, stacked on
PR 545 (steps 2 and 3 of the same item) and PR 544, with PR 543 (five-digit migration numbering) merged in. Migration:
`10000_movement_check_replace_history` (journal index 13400). Not installed. The approved plan on board item 0fa3eb53
(revision 2) is the requirement. This record grants no deployment authority.

## Context

The reporter asked for a tick box on the Movement import page that removes every existing Movement event of the
employees in the file, Hired included, and then imports the file as their history. Revision 2 of the plan added the
Hired event: the original hires were entered with wrong dates and details.

Two facts constrain what "remove" can mean:

- `domain_event` is append-only (0001 revokes UPDATE, DELETE and TRUNCATE from the application role; 0074 chains the
  hashes). Employment History, payroll inputs, EA reporting and the audit trail are projections of it.
- Owner decision 9064cffb (option a) chose that a correction is recorded, not erased: "an employment history that can
  be silently emptied is no longer evidence". Roll Back (`employment.movement.reversed`) keeps the rolled-back row.

## Decisions

1. **"Remove" is Roll Back, never a delete.** For each employee in the file, inside that employee's import savepoint
   (all or nothing per employee), the import composes the existing owners only (`core/movement-import-replace.ts`):
   1. withdraws every Information Corrected record the 8160 withdrawal owner can withdraw
      (`withdrawInformationCorrectionTx`, the same rule and authority as Delete correction), newest first;
   2. rolls back every live Movement event after Hired, newest first, through the import's Roll Back owner
      (`reverseMovementForImportTx`: `correctabilityOf`, `reversalGuardTx`, closed-payroll authority), with the reason
      "Replaced by movement import {attempt}";
   3. corrects the hire from the file's Hired row through Correct hire details (`correctHireDetails` with the
      caller's transaction), reason "Movement import {attempt}" followed by the row's Reason; it appends
      `employment.hire.corrected` and never edits `employment.hired`;
   4. applies the file's other rows in effective-date order, as an ordinary import does;
   5. recalculates leave entitlement (`hire_corrected`) when the hire changed, as Correct hire details' own action does;
   6. appends one marker, `employment.movement.history-replaced` (attempt, counts, the rolled-back movement ids, the
      withdrawn correction ids, the hire correction event id, closed months).
   Corrections are withdrawn before the rollbacks (the plan listed them after): Roll Back refuses a movement that a
   later live correction protects, and a withdrawn correction protects nothing. The outcome is the one the plan
   describes.

2. **Which events.** `movementReplacementPlanTx` (core/movement.ts) reads the same projection and correctability rule
   Roll Back uses. An employee with a Rehired event, a Contract Personnel posting, or any row Roll Back refuses is
   excluded whole and left unchanged; Check file shows it as excluded with the reason. Corrections other owners
   recorded (Direct Superior periods, hire corrections of the original hire) are not withdrawn; when one protects a
   row, that row's Roll Back refusal is the employee's reason.

3. **The Hired row.** With the option, a file may hold one Hired movement per employee (Event Type Hired in the New
   events template, listed as "Hired (only with Remove all existing Movement events)"). Its Effective Date becomes the
   Group Join Date; its System Fields map to the Correct hire details input (company, Join Date, department, position,
   business unit, location, direct superior, grade, employment type, employment information fields, end dates, Basic
   Salary, Payment Method). A field Correct hire details does not correct is refused by name
   (`movement_hire_field_not_accepted`). Cost centre is not offered: the movement catalogue has no cost-centre list.
   Without the option a Hired row stays refused, pointing to Correct hire details. With the option, Update and Delete
   rows are refused (`movement_replace_no_corrections`): every existing event is about to be rolled back.

4. **Check file runs the same steps** in the check's always-rolled-back savepoint and shows, per employee: events to
   remove, corrections to withdraw, what Hired becomes (or "Hired kept: no Hired row in file"), new events, closed
   months, or the exclusion reason. The employee's reviewed fingerprint binds the replace mode.

5. **Confirmation.** The save of a replace attempt needs the typed word REPLACE, checked on the server before anything
   is queued, and the closed-payroll confirmation when a chosen employee's removal or hire correction reaches closed
   payroll (the hire correction's `payrollAdjustmentReview` periods). Closed payslips stay as issued. The dialog states
   that Revert will not bring back the removed events or the original hire.

6. **Deploy order.** The option travels only as the `movement_check` job's `replaceHistory` (migration 10000 adds the
   optional key; the kind's input shape refuses any other value). A check that understood it seals
   `replaceHistory: true` into the attempt's plan (covered by the preview hash) and into each employee's fingerprint;
   the commit takes it from the sealed plan alone, never from the request, and the `movement_import` job input is
   unchanged. An older worker ignores the key: its check seals no replace, its parser refuses Hired rows, and the screen
   says the check did not include the removal. A commit of such an attempt never replaces.

7. **Revert.** Reverting a replace attempt from Import History rolls back only the movements the import created. The
   rollbacks, withdrawals and hire correction stay (the attempt's per-employee "replace" item is kept and reported as
   kept). Putting the old history back is a manual Roll Back of the rollbacks' effects, by design: the evidence chain
   is never rewritten.

8. **Employment History folds the import's rows.** The rows one replace attempt rolled back (named by its marker) are
   drawn as one line under the table: "14 events replaced by movement import on 16-Dec-2026 · Show". Show draws them
   as every other rolled-back row, tagged "Replaced by import". The Hired row whose latest hire correction the import
   made is tagged "Corrected by import". Rows rolled back any other way display as before.

9. **Permissions.** The same as the actions composed: Movement import, Roll Back (movement maintain and delete
   correction), and Correct hire details (HR Admin or Super Admin, workforce maintain on the employee). A Basic Salary
   or company on the Hired row goes through Correct hire details, which keeps closed payroll as issued and records the
   closed months for payroll adjustment review, as the screen does. The import asks for the closed-payroll confirmation
   for those months and the rolled-back ones, at the check and again at save: a month that closed after the check
   fails that employee until it is confirmed. No new server action or route: the import route and its permission are
   unchanged.

## Consequences

- No data is ever deleted, so payroll, statutory reporting and the audit trail stay intact; Employment History stays
  readable through the fold.
- The import's audit trail is the owners' own events plus the marker, and Import History records one item per replaced
  employee (what was rolled back and withdrawn, the hire before and after).
- A later need to restore the pre-import history is a separate request.
