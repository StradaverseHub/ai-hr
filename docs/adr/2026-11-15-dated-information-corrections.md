# Dated information-only corrections

Status: implementation candidate for board item 4604dccc (plan approved by the reporter, 15 November 2026).
Not merged, installed or accepted.

Supersedes: ADR-0163 "Assignment changes start on the business day of correction", and the limitation in
[2026-11-13 backward movement history](2026-11-13-backward-movement-history.md) Consequences ("Correcting a later
Correct-information change that started the current record still requires reversing it first"). Decision 6 of that
ADR (company "from the join date") is generalised below.

## Context

After a migration HR loads an employee's latest details, corrects them, then imports the earlier history. A
correction always started today, so its assignment version blocked every earlier-dated movement ("The date … is
before the current assignment record"), and payroll history import looked only at the employee's company today.

## Decision

1. **Effective Date.** Information-Only Correction (screen and Excel) takes an Effective Date, default today, from the
   start of the dated history (the Group Join Date, which the history is aligned to) up to `todayInKualaLumpur()`.
   Future dates are refused. The `fromJoinDate` tickbox is removed: choosing the Group Join Date is the from-start case.
2. **Dated fields.** Company, Employment Type, Business Unit, Department and Position are written on `assignment`:
   the version covering the Effective Date ends on it (keeping its id, as every assignment writer and Roll Back do) and
   a corrected piece starts there; each corrected field is carried through later versions that merely inherited it
   and stops at the first version where it changes again. Carried versions are superseded and re-inserted with the
   replacements on the correction event (`assignment`, `inserted`). Nothing after a stop changes. `employment.company_id`
   changes only when the corrected company reaches the current record. Organisation labels (flat columns) and the
   Direct Superior (dated reporting line) apply from the Effective Date until their next recorded change; a label a
   later change owns today keeps its current value and the event records the dated correction (`labelsNotCurrent`).
3. **Conflicts.** When a field stops at a later movement (or history movement) whose recorded Before value differs
   from the corrected value, the correction is refused, naming the movement, its date and the field. Later rows are
   never rewritten. A later correction boundary is not a conflict: it owns its own period.
4. **Payroll.** Closed payroll overlapping the corrected period (Effective Date before today) requires an
   acknowledgement (the movement closed-payroll pattern; batch-level for the Excel import) and is never recalculated.
   A closed month in the corrected company period that was paid under another company refuses the correction. The 0698
   payslip snapshots and the ADR-0163 readiness, year-open, accrual and entitlement refusals are unchanged; they read
   the event's `effectiveOn`, which is now the chosen date.
5. **Corrections are dated boundaries for movements.** Before a comparison movement dated D writes placement legs,
   versions after D that start on an information correction's Effective Date and were not created by a movement,
   history movement or other assignment writer are merged back into the version covering D; the movement writes
   through its ordinary legs; then each boundary is split back in on its own date with the values it changed relative
   to the record before it. A boundary that no longer changes anything (an earlier correction already gave the period
   before it the same values) is not put back: a record corrected the old way (from today) and then from the join date
   must end in the company a later-imported transfer sets. `employment.company_id` follows the record with the latest
   Effective Date. The re-application is recorded as `employment.information.boundary.reapplied`.
   This sits in the comparison writer, so New Event, the Movement import's ordered sequence, the effective-order replay
   of later movements and an older event's correction all place movements before or after corrections by date.
   `AssignmentBeforeCurrentStartError` still guards every other writer and any version that is not a correction boundary.
6. **Hire correction.** It always corrects as at the hire date and shows that date as its Effective Date. A version an
   information correction created is a boundary like a movement's: the carry-forward passes through it for fields the
   correction did not set and stops for fields it set.
7. **Payroll history import.** An employee is found under the company their dated history places them in during the
   month (current company, or a live assignment version in the importing company), read in one statement for the file.
   A month in another company's period is refused, naming that company. Migration 5680 lets the 0602 record-binding
   trigger accept the company of the record's month by the same dated rule (it required today's company).
8. **Review.** The review lists the dated records in Effective Date order, flagged corrected, unchanged or conflict,
   with closed payroll to acknowledge. History shows the Effective Date.

## Consequences

- Job Grade has no dated owner (it is a flat column replayed from events), so it stays undated, with Group Join Date,
  Join Date, Category, probation, confirmation, notice and end dates.
- The single-company-admin payroll history case (an administrator of the earlier company only, for an employee now in
  another company) is not opened here: the employment row and payslip writes are fenced by the current company
  (`can_see_employment`, `can_admin_payroll_employment`). Opening it is a security decision for the owner.
- The dated fields' existing values in the review are the record on the Effective Date, so a correction compares with
  that record (the form reloads them when the date changes).
- Statutory readers that use a correction's before-image (ADR-0163) key on `effectiveOn`; a correction bounded by a
  later change still returns current master data after its stop.
- The SQL company-on-date owner `app.company_org_employment_company` and its set-based copies (personnel overview and
  search, onboarding, staged import, rewards) still answer a day from the "before" company of the earliest correction
  dated after it. Where that disagrees with the dated record, the organisation-tag owner would refuse a placement
  movement's write: the movement is refused with `movement_correction_company_record` (named, not a database error) and
  the correction records no organisation tag for that day. Moving those readers to the dated record is a follow-up
  migration across all of them.
- New translations need translation review.

## Revision 2 — correcting dates to earlier values (board 4604dccc, plan revision 2, 15 November 2026)

The reporter contested that the saved Group Join Date and Join Date blocked corrections to earlier, real dates.

1. **The limit is the corrected Group Join Date, never the saved one.** The Information-Only Correction form's
   earliest Effective Date follows the Group Join Date entered in the same form; the server check (the corrected
   `hiredOn`) is unchanged and remains the authority. Join Date is never a limit for the Effective Date.
2. **Group Join Date Correction aligns the dated records.** After the movement (and after its Roll Back) moves
   `employment.hired_on`, `alignHistoryToGroupJoinDateTx` (core/movement-history.ts) starts the first assignment
   version, salary revision and reporting lines on it, as Information-Only Correction already did (board 154511c4).
   Exception (owner, 16 November 2026: "Completed payroll stays unchanged and no historical recalculation will
   run"): a salary record that a closed payroll was paid under is never superseded to move its start. It keeps its
   own start date, the other dated records still align, the review says so (`salaryStartKept`) and the event
   records it under `salaryKept`. Before this, such a save failed in the closed-period guard (migration 0277) with a
   generic database message (staging DB-V-06E997).
   It records `employment.history.start.aligned` with `assignment` and `aligned` replacements, which
   `isAssignmentReplacementEvent` and the hire-correction ledger follow. Moving it later (including a Roll Back) is
   refused when a recorded change or closed payroll lies in the dropped period.
3. **Movement import:** a Group Join Date Correction row goes before the employee's other new rows (preview, commit
   and history use the same order), so they are checked against the corrected date.
4. **Refusals name the date:** `MovementBeforeGroupJoinDateError`, `event_before_hire:<date>` and
   `movement_before_join_date:<date>`. Older recorded codes without a date drop the bracketed date when shown.

Kept, by decision: nothing is dated before the corrected Group Join Date (no employment record covers it; leave
service bands read `hiredOn`); Join Date stays on or after Group Join Date; Historical Hire records an earlier
separate stint; Organisation Hire Correction gains no date inputs and anchors on the current Group Join Date.

## Revision 4 — the latest saved correction controls (board 4604dccc, plan revision 4, approved 16 November 2026)

The reporter contested that an older correction still won over a newer one saved for an earlier Effective Date
(corrected from 1 November, then corrected again from 1 March: the March correction stopped on 31 October and
reports used the older correction first).

1. **Rule.** For Information-Only Correction (screen and Excel version 3) and Organisation Hire Correction, the
   correction saved LAST (`domain_event.sequence`) controls each field it changes from its Effective Date onward. An
   earlier-saved correction no longer ends it or overrides it. A recorded movement (transfer, promotion,
   confirmation, history movement …, as `recordedMovementChangesTx` lists them) still owns its own date for the fields
   it changes. Events are read in Effective Date order for dates and in saved order only to decide which correction
   controls. Earlier corrections stay in the correction history and audit trail unchanged.
2. **Dated assignment fields.** `planDatedCorrection` / `writeDatedCorrectionTx` take `carry`: per corrected field,
   the later boundary dates that an earlier information correction (or its `employment.information.boundary.reapplied`
   re-application) created for that field and that no recorded movement owns for that field on the same date. The new
   correction is carried through them (those versions are superseded and re-inserted, never updated in place, with the
   replacements on the event as before) and stops only at a recorded movement or any other writer's boundary. A
   Company correction's boundary also carries its derived Business Unit. The conflict rule (decision 3) is unchanged.
3. **Labels and Direct Superior.** Only a later recorded movement that changes the field ends the correction
   (`until`, `labelsNotCurrent`); otherwise the newest correction's value is current. A later Direct Superior line an
   earlier correction wrote (its recorded `reportingLine`, or its Effective Date and superior) is superseded and the new
   line runs over it to the next other line, or open-ended.
4. **Readers.** `employmentInformationAt` (pay formula runtime, Borang A/8A, CP39, PCB2(II), CP21/EA readers in
   localization/my/reports.ts): the correction in force on a day is the latest saved one that changed the field and is
   dated on or before it; a before-image is read only from a correction saved after that one and dated after the day
   (earliest saved wins); else current master data. Corrections saved in Effective Date order give exactly the earlier
   answer (equivalence test).
5. **Organisation Hire Correction** is always saved after every existing information correction, so its walk passes
   through a version an information correction created for the fields that correction set (it stopped there before).
   Its reporting line at hire is unchanged (it still ends at the next line).
6. **Review.** `replacedCorrections` lists the earlier corrections dated on or after the new Effective Date and before
   the field's next recorded movement, for the fields both change (Effective Date, saved at, fields, actor). It is
   information, never a refusal, on the screen review and each Excel row. The event records `replacedCorrectionSequences`.
   The caption "Future processing uses these corrected details from {date}" (`effective`) is removed in all six
   locales; the correction history shows the Effective Date on its own line.
7. **Payroll** protection is unchanged from revision 3 (5690 snapshots, closed-payroll acknowledgement over the now
   longer corrected period, closed months under another company refused).

Consequences:

- Corrections already saved are re-read under the new rule. Saved in Effective Date order (or a single correction):
  nothing changes. Saved out of date order: `employmentInformationAt` answers by the new rule at once; the dated
  assignment records, labels and lines written by the earlier save stay as written until the next correction or
  movement rewrites them (no data repair runs).
- Migration `5696_information_correction_latest_saved` moves the SQL readers to the same rule:
  `app.company_org_employment_company` (2126) and its set-based copies `app._personnel_employment_tags`,
  `app.personnel_overview_facts`, `app.personnel_overview_filter_fields` (5121) and `app.personnel_overview_narrow_rows`
  (5010/5012) bound the company before-image read by the company correction in force on the day;
  `app.information_report_records` (0698) reads one before-image per field (company, Group Join Date, Join Date), each
  bounded the same way. Each is re-created from its installed definition after an owner and read-count check; no table,
  grant, policy or row changes. `companyRecordOnTx` mirrors the new organisation owner. Corrections saved in Effective
  Date order give the same answers as before (equivalence tests). The "earliest correction dated after the day" rule
  that the Consequences above record for these readers is superseded for the before-image choice; they still prefer
  the before-image over the dated record, as before.
- New and changed translations need translation review.

## Revision 5 — withdrawing a correction (board f3d30999, plan revision 2)

Delete of an Information-Only Correction is a compensating withdrawal (ADR-0163 amendment f3d30999). Under the
latest-saved rule of revision 4:

1. **Controlling set.** A withdrawn correction, and every earlier version it edited, leaves the set of controlling
   corrections. Every reader that decides which correction controls (`earlierCorrectionsTx` and so `correctionCarry`,
   `superiorCorrectionLines`, `replacedCorrectionsOf`; the Employment History projection, where a withdrawn correction
   is read under a projection-only type so company and grade replay, row decoration and the rollback guard skip it;
   the record-source resolver) leaves it out. Its `assignment` replacement chains are still followed.
2. **Recompute.** For each dated placement field it set, from its Effective Date to the field's next recorded movement:
   per span between the remaining corrections' Effective Dates, the latest saved remaining correction covering the
   span gives the value if it was saved before the withdrawn one (it applies again and the review names it); a span a
   later-saved correction controls is left alone; otherwise the value before the withdrawn chain, followed back through
   corrections withdrawn earlier. Each span is written by `writeDatedCorrectionTx` with an explicit end
   (`planDatedCorrection`'s `end`), and the boundary the correction created is merged back when it no longer changes
   anything and no other record owns its date. Undated facts, labels, periods and Confirmation Date go back to the value
   before the chain only while they still hold the withdrawn value and no later-saved correction set them. The Direct
   Superior line the correction wrote is replaced by the value before it (the earlier line is extended where it ended
   on that date) and the lines of earlier corrections it replaced are put back.
3. **Before-image readers.** `employmentInformationAt` and the SQL company-on-date owners (5696) read before-images,
   which a later-dated correction of the same fact would have taken while the withdrawn one applied. A Company, Join
   Date or derived Business Unit correction with a later-dated live correction of the same fact is therefore not
   deleted (correct it again instead); in every other case the withdrawn correction's before-image is exactly the
   restored value, so those readers stay right without a migration. Moving them to the dated record remains the
   follow-up noted in the Consequences above.
4. **Payroll** as revision 3: snapshots first, closed payroll stays as issued (a notice, as for a movement delete),
   open payroll uses the restored details from its next run.

New and changed translations need translation review.

## Revision 6 — a deleted correction decides nothing (boards 43b22d5e and 63a82cd0, plans approved by the reporter, December 2026)

Status: implementation candidate; not merged, installed or accepted.

Revision 5 item 3 assumed that a withdrawn correction's before-image always equals the restored value, so the
before-image readers could keep reading it. That fails once a placement movement is dated before it: an Entity
Transfer dated 1 April was refused because the organisation owner still answered that day from the "before" company
of a correction deleted on 2 December (dated 12 November). Revision 5 item 3 is replaced:

1. **Only active records decide.** A correction named by an `employment.information.correction-withdrawn` event of the
   same tenant and subject employment (its `withdrawnEventIds`) is neither the correction in force on a day nor a
   before-image, in every reader of the revision 4 rule: `employmentInformationAt`, `correctionCompanyRecordOnTx`
   (and so `companyRecordOnTx` and the movement company check), and the SQL owners `app.company_org_employment_company`,
   `app._personnel_employment_tags`, `app.personnel_overview_facts`, `app.personnel_overview_filter_fields`,
   `app.personnel_overview_narrow_rows` and `app.information_report_records` (migration
   `8160_movement_withdrawn_corrections`, re-created from their installed definitions with only that exclusion; no
   table, grant, policy or row change). The exclusion is one set-based NOT EXISTS over the subject's own events
   (`domain_event_subject_idx`), evaluated only for correction rows a reader already selected; with no withdrawal every
   answer is unchanged. The deleted correction and its withdrawal stay on record and in the history under Show.
2. **A real conflict is named.** A placement movement dated before an ACTIVE correction whose recorded "before"
   company differs from the company the movement records for that day is still refused, by
   `CorrectionCompanyConflictError` (a `MovementHistoryError` whose message stays the import code
   `movement_correction_company_record:<date>` for Movement import rows and receipts). New Event and Edit show a plain
   sentence in the viewer's language naming the event and its date, the correction's fields, date and recorded company,
   with "Go to this record" to the correction's Employment History line. Any other movement-history refusal reaching
   those screens is shown through the Movement import sentences, never as a code.
3. **Reviewed and unchanged:** `app.reward_review_plan_population` reads only corrections dated after today, which the
   owner never writes; the payslip-preservation owner and the Contract posting owners replay by save time or require
   the original evidence; the tenant-wide "any correction dated after the day" presence gates remain a superset; the
   historical leave guard (`assertInformationLeavePeriodTx`) and the boundary lift (`liftCorrectionBoundariesTx`) keep
   reading every correction, which only refuses more or lifts a date the withdrawal already merged.
4. The withdrawal guard of revision 5 (a Company, Join Date or derived Business Unit correction with a later-dated live
   correction of the same fact is not deleted) stays: that later correction's before-image still carries the value.

New translations need translation review.

## Revision 7 — withdrawing a Group Join Date correction (board 87938611, plan approved by the reporter, December 2026)

Status: implementation candidate; not merged, installed or accepted.

Revision 5 is extended to corrections that changed the Group Join Date (ADR-0163 amendment 87938611):

1. **Classification.** Only `hiredOn` in a correction's fields makes it a Group Join Date correction. A correction that
   merely lined the dated history up (`alignedStart` with an unchanged Group Join Date) is withdrawn under revision 5
   and keeps the alignment.
2. **Restore.** The Group Join Date before the withdrawn chain (followed back through corrections withdrawn earlier)
   is written back while the employee still has the value the chain set; the Join Date follows the revision 5 rule for
   undated facts. The dated history start returns to where it was before the chain: `alignedStart.from` of the oldest
   Group Join Date change in the chain, or that change's own date when it did not move the history. It is moved by
   `alignHistoryStartTx` (first assignment version, salary record unless a closed payroll was paid under it, first
   reporting lines), after the dated spans are restored and before the employment row is written, as a correction
   does.
3. **Dependants are named.** When the restored start is later than today's, a recorded movement, another live
   correction or a later salary record dated before it, or closed payroll for a month ending before it, refuses the
   delete, named and linked in the Delete review. So does an employment date before the restored Group Join Date, and
   a correction saved or dated later that changed the Group Join Date again (its before-image carries this
   correction's value). A remaining alignment refusal of `alignHistoryStartTx` (for example a reporting line or an
   organisation update before the restored start) is shown in the same words.
4. **Readers.** No reader changes: the before-image readers already leave withdrawn corrections out (revision 6,
   migration 8160, including `app.information_report_records`' Group Join Date and Join Date reads), and the movement
   date checks read the restored Group Join Date and history start, so a movement dated between the two dates is
   accepted once the correction is deleted.
5. **Conflict links.** `CorrectionCompanyConflictError` also carries the correction's latest version, its Effective
   Date and whether it allows Edit and Delete (`correctionRecordTargetTx`, the refusal path only); New Event and Edit
   link to that Edit (Employment History with the correction's Edit opened) and Delete review.

New translations need translation review.
