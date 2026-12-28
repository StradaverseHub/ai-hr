# Movement import "Remove all existing Movement events": roll back, correct the hire, fold; never delete (board 0fa3eb53 step 1)

The option is called **Overwrite All Existing Movement Records** since the amendment of 28 December 2026 below.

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

## Amendment, 18 December 2026 (board 0eb763ed): Direct Superior keeps its own dates

Owner-approved plan 0eb763ed. The Direct Superior is maintained independently by its own Effective Date:

- `movementReplacementPlanTx` no longer rolls back a standalone Direct Superior change (a "Changed Direct Superior"
  event that changed only the administrative reporting line: an Employment-tab change, or an earlier import's own Direct
  Superior row; a pending one stays pending). It is kept with its original Effective Date. The file's Direct Superior
  value replaces the superior from that row's date; a blank cell, or one repeating the superior in force, is no change
  and writes no Direct Superior event. A Direct Superior set as one leg of another movement (a Transfer with a superior)
  is still rolled back with that movement. The ledger cannot tell an Employment-tab change from an earlier import's
  standalone Direct Superior row without an unindexed Import History read, so both are kept.
- `laterReplayPlanTx` (Roll Back, edit, and the import's rollbacks alike) treats a standalone Direct Superior change
  dated before the corrected date as independent: writeDirectSuperiorTx bounds it by the next line and never
  re-applies later movements, so it no longer refuses with "falls after the later reportingLineChange event".
- Rolling back a movement whose own leg set the Direct Superior restores the superior in force just before its date
  from the dated reporting lines (the line ending on its date inside the recorded predecessor's former period), not
  only the recorded predecessor id, which a later-entered earlier-dated change splits. If that cannot be done exactly
  the rollback refuses, naming both dates.
- The import judges a Direct Superior on the row's Effective Date, the Employment tab's rule: viewable by the importer
  (otherwise "unknown", revealing nothing), employed on that date, in the employee's company on that date (the
  destination on an Entity Transfer row), and no reporting loop. A former employee may be named by Employee ID on a row
  dated while they were employed.
- The check shows the Direct Superior in force on each row's date ("kept, since …" or "from this row"); Employment
  History shows it under each event that did not itself change the superior. The two records are never merged.

## Amendment, 28 December 2026 (board af21d85f stage 1): Overwrite All Existing Movement Records

Owner-approved plan af21d85f, revision 1. The option is renamed **Overwrite All Existing Movement Records** and now does
what the reported migration correction needs. It is the same option, the same writer and the same sealed plan; nothing is
erased (D1). Migration: `10770_movement_replace_postings` (journal index 14170), one reader function and no table change.
Every rule below applies in replace mode only, taken from the sealed plan; an ordinary import keeps its rules.

1. **The file is the complete history.** Each employee has exactly one First Hired row (`movement_replace_hire_required`)
   and no row before it (`movement_replace_before_hire`). This replaces "without a Hired row the hire is kept" in
   decision 4. A First Hired row without a Group Join Date is dated by its own Effective Date.
2. **Each row is judged on its own date.** A Confirmation or Probation Extension is compared with the rows before it in the
   file, not with today. A confirmation before the probation end is a warning (`movement_confirmation_early`); a probation
   end must be later than the end the rebuilt rows give. A confirmation date that came with the original employee import is
   no movement, so the removal leaves it: it is cleared when the file states the confirmation itself, otherwise kept and
   shown as kept.
3. **The employee ends where they are today.** If the rebuilt history ends in another company, the employee is left out
   (`finalCompany`); an import never moves an employee between companies as a side effect of an incomplete file. The payroll
   policy and the cost sharing, which a hire company correction and an Entity Transfer both clear, are put back through
   their own owners; an employee for whom that is impossible is left out (`settings`).
4. **What First Hired leaves blank must fit its company.** A blank cell keeps the recorded value, as before. When First
   Hired names another company, a recorded Department, Position, Business Group or Work Location that company cannot use is
   refused by name (`movement_replace_hire_detail`), and so is a Cost Centre (`movement_replace_hire_cost_center`), for
   which the file has no column. The database refused these only at commit, when the check had already passed. Where
   Business Groups follow the company, the rebuilt first period takes its own company's Business Group.
5. **Waiting decisions.** A pending Personnel Posting, or a future movement scheduled by an approved Offboarding posting,
   leaves the employee out (`waitingDecision`). Postings are visible to their approvers only, so
   `app.movement_replace_postings(employment)` returns source, type, status and movement id, and nothing of the proposal, to
   a caller who may maintain that employee. It refuses anyone else.
6. **Present pay and status.** The check compares today's details before and after. An employee whose Basic Salary, Pay
   Mode, Rate or Employee Status would change is valid but not ticked: ticking is the decision. The details after the import
   are part of the reviewed fingerprint, so a save that would give another result is refused as stale.
7. **Permissions (D3).** No new permission. The caller must maintain every company of the employee's history, before and
   after, otherwise the employee is left out whole (`companies`).
8. **What is kept (audit).** The attempt's per-employee item keeps a copy of the replaced records: type, date, who recorded
   it, the values it set, and references to the salary records. It repeats no pay figure. The check, Import History and the
   Excel file read the figures by reference and show them only under the reader's own pay permission for every company of
   that history. Import History shows the previous and the imported records side by side in a fixed number of reads. Items
   saved before this change say that the previous records were not kept.
9. **The way back.** Revert is unchanged (decision 7). **Download previous records (Excel)** fills the one-row template from
   the kept copy, with Information Corrected on a second sheet for reference. It is released like the original file, and only
   for employees the reader may maintain. Importing it with the option goes through the same check. A restore that skips the
   check is still not offered.
   The template has no Increment Amount, so in an overwrite an Increment row gives the new Basic Salary (2026-12-28). Every
   other import keeps asking for the amount.
   Owner decision, 28 December 2026: an overwrite also accepts what New Event accepts. A Salary Adjustment, Demotion, Join Date
   Change or Group Join Date Correction may have no Remarks, and a Promotion or Demotion no position or grade. This applies to
   every overwrite, including a file typed by hand. Ordinary imports keep asking. A row dated before a Direct Superior change
   that is kept still needs Remarks.
   In that file First Hired gives the Group Join Date after every Group Join Date Correction, and the Join Date those
   corrections moved with it, so importing it back leaves both dates as they were.
10. **Payroll.** Closed payroll, payslips and the salary closed months used stay as they are. Processed, open runs are marked
    Reprocess Required by the existing owner. No arrears are created.

Limits stay at 50 employees and 200 rows per file; raising them is stage 2 (D5).
