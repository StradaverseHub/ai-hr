# Historical income-tax basis corrections

Status: approved feedback929ea296 plan revision1; implementation candidate awaiting verification and human review. No release or statutory certification is implied.

The correction owner appends tax-basis revisions over exact saved payroll sources. Original transaction amounts, closed batch totals, issued payslips, PCB paid, payments, import provenance and prior statutory artifacts remain immutable. Latest reviewed item IDs, flags and classification values are retained alongside year-rule source/version and exemption-table evidence; a hash alone is not provenance.

An authorized payroll administrator selects original employers, an assessment year, an inclusive January-through-month prefix and eligible employment IDs. A multi-company operation queues the existing per-employer previews and binds confirmation to those saved preview IDs and hashes. Progress and retry are checkpointed through the bulk worker and the existing per-employer audit batches. Dedicated configurable view/recalculate permissions and current principal/company checks govern every service and administrative SQL boundary. Narrow grant carriers never borrow broader roles. Historical company authority derives from original payroll batches, including transferred or departed employments. Tax-input readers retain the original payslip readership boundary so denying the administrative correction log cannot hide an effective basis from a permitted payroll calculation or own annual report.

The country pack reconciles exact original line amounts and deterministically replays month/cycle/run ownership. Missing source/mapping, unsupported noncash or LP provenance, unknown assessment-year rules, and unresolved later cap allocation refuse the whole employee. Exact capped replay prefers original year-bound TP3 opening evidence, including a saved zero. Reviewed imported history may use the documented missing-TP3 rule below. An unknown opening skips the employee-year prefix and preserves its saved values and dependent later allocations. Explicitly requested employments without history for the selected period are skipped. Exact results for other employments continue. Today's profile or a cleared TP3 is not that evidence. Uncapped changes do not import current TP3 values. Original salary and tax-category owners remain separate.

Previews expire before initial confirmation and reject changed sources, rules or settings. Each employee's full prefix, revisions and audit outcome commit atomically under history-before-access locks. Confirmations are idempotent. Bounded continuation rechecks authority, terminal state, any prior outcome and exact inputs under the same lock. Interrupted batches preserve successes and require an explicitly authorized review before fresh-preview retry; recovery never bypasses revoked access. Limits and detailed recovery behavior are documented in architecture/HISTORICAL-TAX-BASIS-CORRECTIONS.md.

Consumers are future payroll YTD/exemption accumulation, tax-only same-month normal/additional inputs, the separate corrected-basis worksheet audit view, and supported newly generated EA/CP8D/EA-derived reports. Original historical working remains original. EA routing still requires its complete original evidence; imported display lines do not create that evidence. Existing artifact bytes and filing statuses are unchanged. EPF/SOCSO/EIS wages do not receive tax-only overrides. Every new calculation/report records its exact correction references. The actual PCB-detail and multi-cycle worksheet pages disclose original working plus correction references; EA review and the statutory report panel disclose applied references. The metadata-only notice owner never overlays or validates original arithmetic, and grants a batch link only with current scoped log-view permission; otherwise it displays the full UUID-derived unique reference as plain text.

A changed source invalidates the overlay. Replacement supersedes only the exact payslip or its validated immutable import-record lineage, never another cycle in the same month. Repetition with identical consumer-relevant values is a no-op; previous-treatment display evidence does not create a new correction. The canonical withTenant boundary declares reader capability1 transaction-locally in its existing session statement. A restrictive payslip policy calls a recursion-safe definer over revision/batch context and refuses an absent/older reader on any corrected employer/employment/month. This also protects a replaced source whose older revision is hidden by history RLS; input revision visibility follows the current source context rather than only the obsolete payslip ID. Rollback must preserve this guard, readable correction provenance and a compatible effective-basis reader; reverting to uncorrected tax inputs silently is prohibited. Migration reservation, hosted verification, human staging review and separately authorized production deployment remain distinct.

## Approved imported-history evidence boundary (18 November 2026)

The import snapshot now retains `importedTaxBasis`: ordered source row/code bindings, exact canonical Pay Item identity, complete applied PCB flags/classification, settings and assessment-year rule evidence, and either the canonical wage-input projection or named missing evidence. This is part of the existing immutable import snapshot/revision owner, not a second wage ledger. A replacement/revert selects one accepted snapshot through the original import-record lineage; a source hash is never relabelled onto another snapshot. File statutory amounts remain original. Supported BIK/VOLA lines have explicit noncash ownership, outside cash gross; unclassified benefits are held, never guessed into earnings.

Uncapped wage reconstruction does not need prior-employer exemption usage and does not assert that it was zero. A capped prefix requires saved same-year evidence or the reviewed imported-history default documented below (from 23 November 2026, the accepted TP3 or RM0 opening documented below). Reusing a later native opening requires recorded employer/employment/year and exact source-prefix hashes covering every otherwise missing historical source. Conflicting, wrong-year or unbound openings remain unavailable. Current TP3 values never replace saved historical amounts. A held preview retains source item amounts, current classifications and named affected figures; it cannot be confirmed and leaves the affected capped totals unavailable.

(Superseded on 23 November 2026, see the accepted TP3 opening section.) On 20 November 2026 the owner approved a zero opening for reviewed imported history when the assessment year has no saved TP3 or applied TP3 opening visible to an authorized reader of both sources. An employee's affirmative previous-employer answer, saved historical usage, conflicting evidence, or insufficient access keeps the hold. The preview and saved revision identify the default. The country pack applies the latest Pay Item classification and the assessment year's verified exemption limits to the original amounts. This default is scoped to explicit historical review and does not create a TP3 form or alter original paid PCB.

## Accepted TP3 opening for historical recalculation (23 November 2026)

Supersedes the 18 November rule that a capped prefix needs saved same-year evidence or the reviewed imported-history default, and the 20 November rule that an existing TP3 or projection, or an affirmative previous-employer answer, keeps the hold. On 23 November 2026 the owner decided, after the reporter of board item 0af23331 answered "Use TP3" and asked that only accepted TP3 submissions be included:

1. The employee's accepted TP3 for the assessment year is valid prior-employer exemption opening evidence for historical recalculation. The canonical `employee_tp3` record supplies the per-code usage through the same `core/tp3.ts` mapping that derives the payroll projection (`deriveAccumulatorSeed`, the capped Section C2 sub-lines). Without that record, the `employee_statutory_my` projection whose `tp3_year` is the assessment year supplies it, filtered as live payroll filters it. `employee_tp3_draft` is private staging and is never read.
2. No accepted TP3 means a RM0 opening, even when `payroll_tp3_previous_employer_answer` says yes. The preview, the saved revision and the screen name the source ("RM0 - no accepted TP3 on file") and show a previous-employer-declared warning. The owner chose this knowingly over keeping the hold; an employee whose previous employer used part of a limit can be under-taxed until the TP3 is accepted and the recalculation runs again.

Order of resolution: year-bound saved payslip opening evidence that resolves as known still wins; conflicting saved evidence, or a nonzero saved year opening without matching lineage, still holds; a caller who cannot see the person, the employment and the employer's payroll still holds, because hidden rows are not absence. The rule applies to any missing opening in the explicit recalculation (imported history and older native history alike), not only to imported history. The owner also confirmed on 23 November 2026 that the same resolution applies to live selective reprocessing of an open run whose earlier months changed (`replayChangedPayrollHistoryTx`): where it previously refused because the opening was unknown, it now proceeds with the accepted TP3 or RM0 opening, which is consistent with the TP3 seed normal monthly PCB already applies. Conflicting saved evidence and insufficient access still refuse there. One set-based statement reads the openings for a selection (`core/payroll-tax-opening.ts`). The TP3 identity and revision, the projection, and the latest answer are in the confirmation digest, and the opening provenance is in each employee's reviewed result, so a TP3 that changes or is accepted after a preview forces a fresh preview.

Each reviewed result and saved revision also carries an additive `exemptionLedger` (per capped exemption code and Pay Item: limit, use before, eligible, exempt, taxable excess and remaining, in replay order) and `openingExemption` provenance. Both are excluded from the comparison that decides whether a revision is new, as is the 20 November `no_tp3_default_zero` label, which compares equal to `no_accepted_tp3`; unchanged employees create no new revision. A still-held employee gets review-only ranges from the country pack (`boundTaxBasis`: exact uncapped items, "exempt up to" and "taxable at least" for capped items, and the excess that is taxable whatever the previous employer used). Ranges are never saved and never confirmable, and held totals stay unavailable. No LHDN table, rate, relief, exemption category, Pay Item setting, PCB method, paid amount, payslip or closed period changes, and no migration is involved.

A newly imported held or changed-settings input cannot fall back to gross in an eligible future calculation. The canonical effective-basis reader requires a reviewed exact-source correction or the unchanged accepted import projection. A separate transaction-local import-reader capability and restrictive payslip policy preserve this boundary across application rollback. Existing historical source/artifact bytes, statutory rules and calculation methods are not migrated or recalculated. Any existing-data correction remains report-first and separately authorized.

The source projection is opt-in for eligible calculations and historical review. Original artifact/report readers continue to read original imported statutory and cash amounts; a current-settings hold cannot erase or reinterpret their saved working. Set-paged historical subject metadata and a read-only original-batch-employer policy preserve authority after transfer without granting current-employment writes or another employer's history. The import revision metadata helper returns only the current source revision to an authorized original employer or self reader, so their canonical source hashes agree without import-file access.

Noncash review and eligible reads compose the same canonical owned-source prefix: current-cycle ownership, earlier cycles in the month and prior-month annual accumulation remain separate. Imported benefits retain deterministic source-row ownership receipts; native benefits keep their saved source identity. Missing/orphaned or duplicated monthly owners block reconstruction. Display-name edits do not invalidate tax input evidence, while changed classification/rule receipts require a fresh review even after an earlier correction; original artifact reads remain independent of these eligible-calculation holds. Legacy imported sources without supported receipts are also held for eligible calculations rather than falling back to gross.

Annual-capped cash remuneration (normal or additional) or optional-deduction usage cannot establish the original recurring/one-off split from the six-column history file: a later calculation in the same month is held with that named missing evidence. Later-month YTD can use the reviewed annual usage. No recurring source or optional deduction is invented, and no statutory formula or rate is changed.

An imported noncash row receipt identifies the saved transaction, not its historical recurring/one-off cadence. A later same-month native run therefore also requires original cadence and regular-run baseline evidence; without it, calculation is held. The owned saved amount remains usable for later-month YTD and review without manufacturing that cadence.

## Approved payroll-history maintenance boundary (18 November 2026)

Versioned maintenance uses the existing immutable import record, snapshot, revision and audit owners. A full replacement replaces the effective breakdown; an update sets the exact total of each listed canonical Pay Item, combining repeated aliases once and retaining unlisted owners and statutory amounts. Item edits/removals bind the exact previous revision and a reason. Removing an upload prunes that upload at every contribution depth, preserving later edits, explicit zeroes and removal tombstones; it cannot resurrect an upload previously removed. Legacy whole-record history must reconcile to its accepted source and every retained active revision before the first partial-ownership revision is admitted. Unavailable or ambiguous original item provenance remains a named hold.

Payroll status and previously produced outputs are impact information for this maintenance confirmation, not status-based refusals. Current principal, granular import/removal permission, original employer, exact employment/month/cycle identity, code ownership, calendar evidence, amounts and stale-source checks remain mandatory. Previewing records no payroll changes; saving a preview retains its immutable review receipt. Applying it uses the existing checkpointed bulk-job and staged atomic release owner. No issued artifact, original statutory result, bank payment, approval or closed native run is rewritten, and no calculation is automatically approved, reopened, processed or paid.

An open native payslip stays a mutable artifact of its original run. Maintenance captures a detached immutable copy under the existing history snapshot owner, with exact native source batch/payslip/version, SQL-owned source fingerprint and canonical value commitment. The mutable original is never adopted or referenced by the snapshot foreign key. Effective history suppresses only the proven original run/employment while a published historical source is effective; later independent runs remain visible. Narrow physical artifact portals retain the native run's original permissions, constraints and reset/regeneration/delete behavior. Withdrawal restores the retained copy, never a later regenerated live row. (Superseded on 22 December 2026 for a run that can still hold the employee: see the amendment of that date at the end.) The copy keeps its original native cash, noncash and source-cadence evidence; its storage in a history batch does not classify it as an imported six-column source.

Merged imported sources retain exact canonical effective item ownership in the same snapshot and reviewed plan. Historical tax review binds that item set and the full statutory source to the accepted revision, then uses the same imported-tax adapter and current flags. Noncash still requires its exact original source receipt, and imported recurring/one-off or regular-run cadence is never inferred. Missing cadence remains a named same-month calculation hold. Eligible open later calculations are marked for review through the existing payroll owner; closed sources, their artifacts and the statutory engine/rates remain unchanged.

## Selective reprocessing after a changed source

The open native run may recompute with the standard country-pack calculator when
the currently locked payslip or its inputs changed after a correction. Exact
corrections and validated lineage still apply where the original inputs match.
A fresh replacement records the actual before and after hashes, the prior
correction ID and the immutable payroll result history checkpoint. It preserves
the original correction, including its source hash.

For stale historical inputs the selected employee calculation may reconstruct
tax inputs from the exact, visible employer and assessment-year payroll prefix.
It uses the same reconstruction as Income Tax Correction and records the
replayed source identities in the new open result. Historical source rows and
correction records are read-only. Genuine missing evidence, invalid lineage and
unprovable annual allocation produce a named employee outcome, rolling back that
employee's calculation and retaining their previous result while the job
continues. Other consumers keep the strict original source policy.

## Amendment, 23 November 2026: hold the employee, not the company (board 016276b7)

The reporter approved a plan that isolates historical tax holds to the affected
employee during payroll processing. Each processing chunk asks the canonical
historical tax-basis reader which of its employees it cannot read, using the same
options and source rows as the chunk's own calculation. Those employees are held
for income tax review: no payslip, nothing of theirs calculated, and their loan
reservations and reserved claims stay on the run. Everyone else is processed. The
run's `payroll-batch.processed` event records each held employee, the month and
the reader's reason. The live list is that record intersected with the employees
who still have no payslip on the run and were not removed from it.

The hold criteria, the reader, the statutory engine and every other refusal are
unchanged. Any other error still fails and discards the whole run. Held employees
keep a regular run's Close shut, as any payslip-less eligible employee already
did, and now also keep an additional run's Close shut. They join the same run
through the existing selective reprocess add path once their history is
corrected. Without the multi-cycle module, that path admits exactly the run's
outstanding held employees and nothing else.

## Amendment, 26 November 2026: automatic group TP3 (board 4ce2c481)

The owner decided on 26 November 2026 ("Automatic group TP3") that live PCB/MTD at a company takes the same person's
earlier months of the assessment year at the tenant's OTHER companies (imported or processed) as an automatic
previous-employer opening, the role Form TP3 plays. The canonical effective tax basis of each contributing payslip is
used (latest correction revision, otherwise an accepted ready import projection, otherwise the native stamp); a month
with none holds the employee with the month named, through the same processing hold, draft readiness and reprocess
readiness paths as an unreadable own history. A TP3 listing a contributing group company is replaced by that history;
a TP3 listing such a company together with an outside employer holds, because its single total cannot be split. TP3s
for employers outside the group, and the 23 November accepted-TP3-or-RM0 rule for them, are unchanged.

Historical correction authority is unchanged: Recalculate Income Tax Value still corrects only the selected original
employer's own months and its opening resolution is as above. Its preview gains a read-only "Year to date from other
group companies" section (per contributing company: months, source, taxable pay, PCB, EPF, exemption use and remaining
limit, missing months), attached outside the preview hash. Totals cross companies only through the definer
`app.payroll_group_tax_opening` (migration 7550), gated by payroll administration of the selected or run company; no
payslip line leaves it. Payrolls already processed are not changed by themselves; reprocessing the affected month
applies the opening. EA/CP8A, CP39 and Form E stay per company.

## Amendment, 27 November 2026: a saved basis's taxable benefits are part of its PCB base (board d9ded29c)

The reporter approved plan revision 1 of board item d9ded29c, which the owner asked to be built on 27 November 2026. A
saved basis (`TaxBasisValue` version 1: a correction revision, an accepted import projection, or a reprocess replay)
records `pcb` as cash normal plus additional remuneration, with the month's taxable BIK/VOLA in its `pcbNonCash`
snapshot. Live payroll's `bases.pcb` includes those benefits. Every consumer of the effective basis now reads one
meaning: the effective `bases.pcb` is the saved cash `pcb` plus the cumulative taxable BIK/VOLA of the snapshot the basis
is read with (after any owned-source recomposition across cycles), so the prior-month fold adds each record's own taxable
benefits to later-month YTD exactly once. This is what "the owned saved amount remains usable for later-month YTD" above
requires; before this amendment the benefits were dropped for imported, reviewed and group-company months. Exempt parts
and annual exemption limits are applied by the country pack exactly as before.

The stored representation does not change: `payroll_tax_basis_revision.basis` keeps its `version = 1` CHECK, no payslip,
revision or import byte is rewritten, and `EffectiveTaxBasis.basis` still returns the saved value. The approved plan
proposed a version 2 basis; it was not adopted because the revision table only admits version 1 and one read-time rule
covers saved and new values alike. The group-company opening definer applies the same rule (migration 7590, replacing
the 7550 body under a guard). Recalculate Income Tax Value compares and displays a month's taxable income in the same
meaning on both sides (cash plus the benefits the record owns), so a native month with a benefit no longer previews a
negative difference and an existing correction does not become "ready" because of the representation; the preview shows
the cash and benefit split. Payroll that runs after the release deducts more PCB for the affected employees, catching up
through the normal monthly formula. That consequence follows the report-first rule above: before release an operator
runs the read-only affected-employee report (`scripts/payroll-noncash-base-report.ts`) on the target installation and
hands the list to the owner and the reporter; deploying the change remains separately authorized.

## Amendment, 1 December 2026: EA reads corrections over totals-only originals

A corrected payslip with no saved Pay Item lines (imported history, some older processed payslips) is reversed on its
totals before the corrected items are added; payslips with lines keep the complete-evidence rule. CP8D reads every
corrected employee in one set-based read and flags, rather than fails on, an employee it still cannot read. See
[2026-12-01-ea-corrected-income-totals-only-originals.md](2026-12-01-ea-corrected-income-totals-only-originals.md).

## Amendment, 1 December 2026: Reset Payroll Process removes the run's corrections

On 1 December 2026 the owner decided ("Delete corrections on reset"), after a production reset of a processed run failed,
that resetting a processed run also removes the income-tax corrections and reprocess replacements recorded against that
run's payslips. A reset deletes those payslips, so the corrections describe sources that no longer exist; reprocessing the
month calculates it again from the current inputs. Before this amendment the payslip delete was refused by the
corrections' foreign keys and the administrator saw a generic "still used by other records" message; 25 processed
runs on production were in that state.

This is a narrow exception to the read-only rule above, and only inside a reset. Migration 7765 gives the two correction
tables their own immutability trigger (`app.payroll_tax_basis_immutable`), which refuses every UPDATE and DELETE as
before except a DELETE by the table owner of a row whose payslip belongs to the run named by the reset. The only caller
is `app.payroll_reset_remove_tax_corrections`, which the native reset (`resetProcessedBatchTx`) calls inside its
transaction before deleting the payslips: it requires the caller's tenant, a processed run, a current principal with
payroll administration of the company, and a reset in progress. It first copies every removed row into the append-only
`payroll_tax_basis_reset_removal` (complete revision rows; replacement rows with their exact hashes but without their two
source snapshots), keyed by the reset event, then removes the run's replacements and revisions as set statements. The
application has no privilege on the copy. The reset event and its status-history row keep their exact shape, so the
reviewed reset's proof is unchanged. Corrections on other runs, closed runs, issued artifacts, paid PCB and imported
history are untouched. One case keeps the original hold: a correction on a payslip that reviewed payroll history has
captured as its native baseline (`app.payroll_history_native_capture`) is that history's tax predecessor under the
maintenance boundary above, so the reset leaves it in place and stays refused until that history is withdrawn. Later runs that already consumed a removed correction keep their saved references, as they do
for any other later change to an earlier month.

The same day the owner extended this ("Yes, extend it") to removing an employee from a processed run: the "Remove
employee from payroll" action and a reprocess that drops a leaver (both `removeEmployeePayrollTx`) hit the same
foreign-key refusal for a corrected employee. Migration 7775 adds `app.payroll_removal_remove_tax_corrections`, the
per-employee sibling of the reset definer, with the same checks and a removal in progress instead of a reset. It archives
and removes only the named employees' corrections and replacements on that run, under the removal event's id; the run
stays processed and every other employee's corrections are untouched; as for Reset, corrections on a captured native
history source stay in place. The removal event records `taxCorrectionsRemoved`
only when it is not zero, so earlier events keep their shape.

## Amendment — legacy BASIC Pay Item (board item c05796a3, 2 December 2026)

Payroll pays basic only from the Personnel Basic Salary record (feedback 64fb5e48) and never itemises it through a
company's BASIC Pay Item, so a native payslip's `componentLines` carry no BASIC line. The correction used to hold every
such payslip with basic whenever a company BASIC Pay Item existed ("the original basic Pay Item identity is
unavailable"). It now replays the saved paid basic under the built-in basic identity (`system-basic-salary`: normal
remuneration, counted for income tax), whatever the company item's settings, which is how processing taxed it. The
company item keeps the code BASIC for lines that do not name the built-in identity (imported history rows mapped to it,
legacy itemised BASIC lines). The built-in identity joins the replay settings only in that case, so earlier replays keep
identical settings and evidence. Holds for a missing or archived Pay Item now name the month and the item in plain words.

## Amendment, 4 December 2026: the confirmation recheck compares decision figures; out-of-date previews refresh (board d5dca0c1)

The reporter approved plan revision 1 of board item d5dca0c1. Since the 26 November group TP3 amendment (board 4ce2c481,
owner decision "Automatic group TP3"), the preview attaches the display-only "Year to date from other group companies"
section to each employee after the preview hash, and the saved preview keeps it. The per-employee recheck at
confirmation compared that saved employee, section included, with a fresh recomputation that never has it, so every
transferred employee with earlier months at another group company failed with "Employee history, rules or opening
balances changed" on every attempt. Nothing was saved by those attempts.

1. The per-employee recheck compares only the decision figures: the employee without the keys listed in
   `DISPLAY_ONLY_EMPLOYEE_KEYS` (`lib/payroll-tax-basis.ts`; today only `groupOpening`). Any key attached to a previewed
   employee after hashing must be listed there; a unit test pins the preview code against the list. The saved preview,
   its hash, the batch-level inputs digest and the batch-level refusal are unchanged, so previews saved earlier stay
   valid, and the completed result keeps the group section (companies and months counted).
2. An employee whose decision inputs really changed after the preview (history, prior-employer opening, other group
   company months, rules or Pay Item settings) is recorded as "Preview out of date", not Failed. The event kind stays
   `employee_failed` (migration 0874's CHECK; no migration) with `outcome: 'preview_outdated'` and the changes found
   (area, and the month and other company where they can be named). Readers count it separately from failures; a batch
   that finished with only out-of-date employees shows "Preview out of date". "Refresh preview" creates a new preview
   for those employees (with any failed ones) from the latest saved data. It is never applied automatically: corrections
   are still written only from a preview the user reviewed and confirmed.
3. A recomputation that cannot calculate the employee (held or blocked: a missing or archived Pay Item, unusable history,
   a group month without a usable tax basis) stays Failed with its own reason, which names the month, and for group
   holds the company.

Unchanged: the LHDN formula, the group opening rules (`core/payroll-group-tax-opening.ts`), the TP3 replacement rule,
correction authority per original employer (revisions only for the selected company), per-company EA/CP8A, and the
semantics of ADR-0009, ADR-0010 and ADR-0014.

## Amendment, 17 December 2026: a month without Pay Item lines (board 2431c098)

Status: plan revision 1 of board item 2431c098 approved by the reporter; implementation candidate. PCB review outcome:
pending. This is a statutory Malaysian PCB calculation change and needs a review by someone who knows Malaysian PCB before
release. No review result is recorded here.

Before: the country pack refused any month whose list of original Pay Item lines was empty ("original Pay Item lines are
unavailable"), and the whole employee was held, so no month of the year was recalculated. The evidence rule above
("missing values are not treated as zero") stays. This amendment adds one rule for Recalculate Income Tax (the preview and
its confirmation only; `keepUnitemised` in the replay input):

1. Zero month. A month with no Pay Item lines whose saved gross pay is 0.00 AND whose saved other deductions are 0.00 is
   replayed as an ordinary month with no lines: every figure is 0.00, and its relief, noncash ownership and reconciliation
   checks still apply. It is a verified zero, not an assumption, and carries no warning. Its revision records
   `provenance: 'zero_month'` (an additive key outside the comparison, so an unchanged month writes no new revision).
2. Kept as processed. A month with no Pay Item lines that paid something keeps its saved tax basis unchanged. The saved
   basis is, in this order: the month's current Income Tax Correction; else, for imported history, its accepted import
   projection (state ready, bound to the saved cash base); else, for a native payslip, the processing stamps live
   payroll's year to date already reads for it: `bases.pcb` (cash base = `bases.pcb` less the month's cumulative taxable
   benefits, board d9ded29c), `exemptionUsed` (processing stamps it only when a code was used, so an absent key means none
   used), `lp` (absent reads 0, as the year-to-date fold reads it) and `pcbNonCash`. The month's taxable income is that
   cash base plus the benefits it owns and its exempt income is its saved PCB_ exemption usage: the same figures the
   screen already shows as the month's earlier figure, so its difference is 0.00. Its saved exemption usage (PCB_ and LP_)
   is added to the year's running exemption ledger exactly as saved, with no cap applied again, and its benefit ownership
   continues the noncash accumulation, so the later months' annual limits see what was actually used. The other months are
   recalculated as before. No correction is written for a kept month: its payslip, PCB paid, issued payslips and effective
   tax basis are unchanged, and later payroll keeps reading it as processed. The employee is confirmable and shows
   "Completed with warning". The confirmation records each kept month (month, taxable and exempt figures used, and where
   they came from) in the employee's completed event and in the `payroll.tax-basis.corrected` event payload
   (`keptAsProcessed`), with the confirming user and time. Recalculation history shows them: the recalculation's detail
   page lists each kept month (employee, month, "Kept as processed", taxable and exempt income used, who confirmed it
   and when), read from that event, and the run's history row counts them (the count is kept on each batch's final
   event when it finishes). Every confirmed employee gets that event, whether or not any revision is written.
3. Still held, as before. A paid month whose saved basis is missing (for example a native payslip without a `bases.pcb`
   stamp, or a held import projection), does not validate, or has an earlier correction that no longer applies (its
   payslip changed after the correction) is refused with the unchanged message, and the employee stays on hold. A missing
   value is never replaced by zero.

Worked example (fictional). January to October 2026. Every month pays basic RM4,000.00 and a travel allowance RM500.00
except September, which paid RM4,200.00 but kept no Pay Item lines; payroll processed September with `bases.pcb`
4,200.00 and no exemption used. Today travel is set as exempt under an annual limit of RM6,000.00, and no earlier
employer used it. Recalculated months: taxable RM4,000.00 and exempt RM500.00 each (January to October less September:
9 × RM500.00 = RM4,500.00, within the limit). September is kept: taxable RM4,200.00, exempt RM0.00. Year to date to
October: taxable 9 × 4,000.00 + 4,200.00 = RM40,200.00, exempt RM4,500.00. Had September been read as RM0.00, the year's
taxable income would be RM36,000.00, RM4,200.00 lower than what was paid and reported. If September's stamps had recorded
RM300.00 of that travel exemption, October would see RM300.00 more of the limit used.

Unchanged: every other refusal (lines that do not reconcile to the saved totals, a missing or archived Pay Item, noncash
or relief ownership, rules, openings); the import projection, the open-run replay and the review bounds still refuse a
month without lines; the LHDN formula, rounding, PCB already paid, issued payslips, EA/CP8D rules and the semantics of
ADR-0009, ADR-0010 and ADR-0014. When the month's Pay Item detail is restored (reprocessing the payslip, or re-importing
the month with lines), the next recalculation recalculates it fully; nothing is locked.

## Amendment, 22 December 2026: a full revert returns the employee to the payroll run

**What was found (production, 22 December 2026, read-only).** One employee's October and November 2026 results had been
imported over open AIHR runs and reverted nine minutes later. The November run still said Reprocess Required, the
Reprocess page listed nobody, and the list still said 1 employee "By Import". Both came from the rule above: after the
withdrawal the retained copy stayed the month's figure and the run's own payslip stayed set aside. The mark therefore
named an employee the page, which lists only results that count, could not show, and Close refused the run for a mark
nobody could clear. Two October runs with live imports held 38 employees marked in the same way.

**Decision (owner, "Build the fix", 22 December 2026).** When the last imported contribution of a month is withdrawn, the
employee goes back to the AIHR run the copy was taken from: that run's payslip counts, as first processed or as
reprocessed since, and the copy is evidence only. The copy still becomes the month's figure when that run cannot hold the
employee at the moment of the withdrawal: the run was deleted, or it is closed without a payslip for them.

1. **One owner, decided once.** The database decides when the `revert` revision is written and records it in the
   owner-only `app.payroll_history_native_return` (migration 10400). Every withdrawal path writes that revision, so none
   can answer differently, and no caller states the answer. Later changes to the run (reset, processing again, removal of
   the employee, deletion of the draft) follow the run and never bring the copy back. A new import over the month
   supersedes the withdrawal as before. `app.payroll_history_effective_ids` and the stored filter
   (`app.payroll_history_ineffective_compute`, ADR 0181 P4) read the row; no other text of theirs changes.
2. **The mark means someone HR can reprocess.** The withdrawal marks the run as before, and the employee is now listed and
   can be reprocessed, including one whose payslip carries an income tax correction (it is recalculated in place). While
   an import is active its employees owe the run nothing: `settleImportHeldRecalcTx` (core/payroll.ts) takes them off the
   mark after a history change, when a run's outstanding answer refreshes, and before Close checks the mark. It removes
   only marked employees who have a payslip on the run that an active import replaces, and records who and why
   (`payroll-batch.recalc-cleared` when the mark empties, `payroll-batch.recalc-released` when others still wait, which
   keeps the reasons recorded for them).
3. **Reviews compare with the run as it is.** The withdrawal review shows the run's current figures and says when the run
   has none. Importing the month again compares with, and warns about, the run's payslip; the immutable item lineage still
   starts from the original copy. "Update listed totals" is refused when the run's figures changed since the copy, because
   the unlisted items would come from the copy: Replace states the whole month. The same month under another Pay Cycle is
   refused in words, because a run's payslip is captured once. The planned row names the run it returns to, so a run
   deleted or reprocessed after the review needs a new review.
4. **Existing withdrawals.** Migration 10400 records them for runs that still hold the employee and rebuilds those tenants'
   stored filter. No payslip, revision, snapshot, run or issued document changes.

**Not changed.** Issued artifacts; the tax-predecessor boundary: Reset of a whole run, and removing the employee from it,
stay refused while a captured payslip carries an income tax correction, also after a withdrawal (7765, 7775);
withdrawals of adopted closed runs (ADR-0186 addendum point 4). When the run was deleted before the withdrawal and a new
run of the month is processed later, both the copy and the new payslip can count, as before this amendment.
