# Old movement records are imported as records only (board 8753bcbc)

Date: 24 December 2026. Status: built on branch `claude/movement-history-import-8753bcbc` for review. Not merged, installed or
accepted. One migration, `10680_movement_historical_records` (PROVISIONAL number). The approved plan's decisions D1 to D8 are
used as written. This record grants no deployment authority.

## Context

A customer who moves from another system has years of old movements: a type and a date, and often nothing else. The Movement
import refused most of them. It applies each row to the employee, so it needs the fields the type changes, the right order, an
open payroll month and a matching probation state, and one bad row stops all of an employee's rows. None of those rules has a
purpose for a record that only says that something happened.

## Decisions

1. **The import asks what the file is.** "Movements" is the import as it was. "Historical records only" (a *historical
   record*) adds each row to Employment History and changes nothing else. Only Employee ID, Effective Date and Movement Type are
   needed, from the same one-row-per-movement template.
2. **A historical record is one `employment.movement.recorded` event** with `recordOnly: true` and `historicalImport`
   (`{attemptId, row}`), for every type. It never runs the owner that a normal movement of that type runs, so a historical
   Termination, Blacklist or Entity Transfer ends, blocks and moves nobody. No assignment, pay, reporting line, date, leave,
   payroll mark, access or letter is written, on import, on delete or on revert.
3. **It has its own check and its own writer** (`core/movement-import-historical.ts`, `recordHistoricalMovementTx`). The rules of
   a normal import got no exception. What the two share is who may import for whom, the Employee ID resolver, the attempt with
   its sealed plan, and the background jobs.
4. **Each row stands alone.** A row is left out when the Employee ID is not found in the companies the user may import for, the
   type is missing, unknown or switched off, or the date is missing, not real, after today or before the Group Join Date (a
   Historical Hire may be earlier). The employee's other rows are recorded. An Employee ID of another company gets the same
   message as one that does not exist. Rehired and Contract Renewal have a process of their own and cannot be imported this way.
5. **The same type and date is recorded once.** A row whose type and effective date are already on the employee's record, or
   earlier in the file, is skipped, so importing a file again adds nothing. A First Hired row is skipped: the hire is on record.
   The commit decides every row again under the employee's lock. A row that can no longer be recorded is reported as failed,
   under the employee and company the user reviewed, even when the employee has since moved to another company.
6. **The other cells are kept as written and used by nothing.** They are shown on the View page. A cell the type does not use is
   ignored, and the check says so. A blank stays blank.
7. **Pay figures go only to the protected pay store** (`movement_history_pay_evidence`), whose row security already answers for
   every reader. They are never in the event, the import item, a label, a log or the Error Log. A user without payroll access for
   the company imports the row without them and is told so. Migration 10680 widens the store's insert rule by this one kind of
   event; the rule for a history movement is unchanged.
8. **View and delete, no edit.** Deleting one record needs the movement delete permission, as for every movement. Revert in
   Import History removes all the import's records in one step; a record that was already deleted on its own does not stop it.
   "Overwrite All Existing Movement Records" (until 28 December 2026 "Remove all existing movements before import") is not offered with historical records (the two together are refused), but a
   normal import that removes the existing movements removes historical records too.
9. **The mode is stated by whoever did the work.** The browser sends the choice once, with the file. The check states it in its
   result and in the attempt's sealed plan, which the save follows; the save never takes it from the browser. A check worker of an
   earlier release does not know the choice and would check an ordinary import, so the job of such a check carries the file name
   with an ending that only this release removes. Every earlier worker accepts a name ending in .xlsx or .csv only: it refuses the
   file as one it cannot read, the attempt says so, and an attempt with a refused file can never be saved. (The job's own input
   cannot answer this later: it is removed when the job ends.) An earlier apply worker reads the file as an ordinary import, whose
   input hash is not the plan's, and refuses it as changed since the check.

## Readers of movement lines

A historical record is never evidence of the employee's details. Every reader of Employment History lines was checked:

| Reader | A historical record |
| --- | --- |
| `core/movement.ts` `projectMovementHistoryTx`, `projectMovementDetailTx` | shown with its label; no placement, pay, Before or After |
| `latestAppliedMovementForCorrectionDateTx`, `recordedMovementChangesTx`, `personnelCorrectionViewTx` (Information corrections) | left out |
| `movementReportFactsTx` (Benefit Effective, benefit period snapshots, pay formula grade facts, payroll comparison) | left out |
| `movementAutomationFactsTx` (automatic letters) | left out: no letter |
| `lastAppliedPromotionOnTx` (Talent, last promotion) | counted: a past promotion is exactly what it asks for |
| `movementCorrectionBaseTx` (benefit start date, Direct Superior periods) | no editable input, so both leave it alone |
| `correctabilityOf`, `changedMovementFields`, `movementDateConflicts`, `laterReplayPlanTx`, `movementReplacementPlanTx` | can be deleted, not edited; states no field, so it is in nobody's way and nothing is replayed |
| `latestStateChangingSpanEnd`, `inPlaceCorrectionReader`, `companyIdAtSequence`, `hasDatedCompanyHistory`, `reportingReferencesByEvent` | not a state change; not read |
| `core/employee-master-projection.ts`, `core/entitlement-scheme-view.ts`, `lib/movement-latest-applicable.ts`, `core/personnel-salary-recording.ts` | left out |
| `core/movement-import-history.ts` (correction blockers, Import History revert) | left out as a later movement; reverted as its own item |
| `core/movement-import.ts` (a normal import's Update or Delete row that names one) | refused, with how to remove it |
| `core/profile-view.ts` (My Profile) | listed; no Before and After to open |
| `lib/movement-export.ts` (Employment History Excel) | listed, with the label beside its type |
| `core/hire-correction.ts`, `core/hire-employment-information.ts`, `core/rehire.ts`, `core/assignment-record-source.ts`, `core/leave.ts`, `core/payroll-audit/capture.ts`, `core/loops/payroll-freshness.ts`, `core/location.ts` | read other events or tagged rows; not affected |
| Database: `app.catalogue_codes_in_history` | counts its Movement Type as used, so the type cannot be removed |

## What was considered

- **Using the normal rehearsal with its rules turned off.** Every rule would have needed an exception, and a type added later would
  have changed employees by default. A separate path can only write the one event.
- **A table of its own.** Employment History is one projection over the ledger. A second store would have needed its own order,
  delete, revert, access and audit rules.
- **Letting the file's details fill gaps in the employee's record.** Refused by D1. A detail from a file nobody checked would
  become the employee's department or pay on a past date.
