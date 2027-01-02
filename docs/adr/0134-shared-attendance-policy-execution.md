# ADR-0134: Execute dated attendance policies under one overtime source

> Decision record at its recorded date; implementation/status observations are historical. Verify current source and later amendments. [Branch/release policy](../REPOSITORY-AND-ENVIRONMENTS.md) governs operations.

**Status:** Accepted implementation direction; implementation and acceptance remain incomplete
**Date:** 2026-10-21
**Deciders:** Codex for implementation within the reporter-approved Schedule Group and central Overtime plans

## Context

The approved items `7500c083-13f3-47a1-9199-634f73463fe6` and
`dc2fee3a-3155-43d6-9dad-6f5195c2b253` require one dated policy for clock pairing,
grace, overtime eligibility, approval method, rounding and five day-specific central formula references.
Enabled midnight splitting uses the actual calendar classification of each portion of one source.
This is not permission to change recorded attendance, pending approval routes or settled money.

FACT: the current calculation header holds one formula version and one real central assignment.
`resolveOvertimePatternTx` restores those identities from recorded calculations.
`core/payroll-overtime-pattern.ts` independently checks recorded inputs against fresh canonical inputs,
replays the exact formula, checks every persisted line, and verifies duration, currency, mappings,
country/policy floors, run scope and cutoffs. It currently accepts only the existing raw-input shape.
An active settlement is unique by `attendance_overtime_source.id` across cash and TOIL.

FACT: the prepared policy history and interval/clock helpers are not yet connected to that execution
path. Their focused checks do not establish that the new settings govern attendance or pay.
The policy UI and its activation must not be released as a complete replacement while that is true.

## Decision

Retain Attendance's existing parent source and settlement identity. Add an explicitly discriminated
policy-execution evidence contract, with immutable dated calculation parts beneath that parent.
The policy history owns group choices; central Overtime versions own formulas; canonical Attendance
owns actual evidence and final-effect authority; Payroll and the jurisdiction pack retain money and
floor checks. Parts are derived evidence, not independently payable attendance sources.

1. Expose the existing group-policy owner through `packs/attendance/service`, alongside the existing
   Attendance calculation owner. Its implementation may remain in its current core module under
   ADR-0080's existing pack boundary. Runtime readers must use this same owner, rather than copying
   the policy query into another calculator. A physical move is not required to establish ownership.
2. An uncovered historical date stays in the existing legacy path. A new explicitly scheduled policy
   records the execution contract, effective date, enabling actor and reason. Schema version and
   calculation-contract version are separate concepts. Do not add behavioural defaults to old groups.
3. The canonical reader establishes the subject, dated employer, resolved Schedule Group, timezone,
   raw punches, boundaries, breaks and calendar provenance. Forms cannot supply these as trusted
   facts. Keep raw and unmatched/duplicate/close evidence. Missing required proof is a refusal, not
   a zero or an invented clock boundary.
4. Derive eligible interval coverage through the existing schedule/break owners. Apply any configured
   late offset once, select the approved policy method using evidenced planned intervals, then apply
   minimum, rounding and maximum in the approved order. Do not apply legacy duration rounding again.
   Central money rounding stays with the formula owner. Duration-only legacy evidence remains on its
   existing path; it cannot manufacture positioned intervals for a new intersection or split rule.
5. With splitting enabled, partition the evidenced parent timeline into local calendar-date parts.
   Resolve each part's Normal/Off/Rest/PH/Replacement-PH provenance through existing owners. Retain
   the approved distinction between Off and Rest without changing Off's legacy money classification.
   Unknown replacement-holiday designation refuses a differentiated binding. Each part references
   the exact immutable policy and permitted central formula version used for its classification.
6. A policy binding is not a normal central-pattern assignment. Never put a policy revision UUID in
   `assignment_id`, create an invented employee assignment, or weaken the existing foreign keys to
   make that substitution pass. The new evidence discriminator must distinguish both binding kinds
   explicitly, with typed readers and database-enforced identity/reference checks.
7. Replay each part with the same central formula engine. Store its input, formula identity, ordered
   duration trace, exact results and stable parent-relative line identities. The parent records the
   common source/revision/digests and complete ordered part set. No part can be omitted merely because
   it failed; an incomplete comparison of input coverage cannot become transferable money.
8. Extend the existing canonical Payroll binding check to re-read policy inputs, validate the whole
   recorded partition and replay each part before accepting their exact aggregate. Preserve current
   grants, currency/mapping checks, country rest/holiday base-day legs, policy floors/caps, regular-run
   scope, cutoffs, closed-run protection and stale-input refusal. Do not route these amounts through
   ad-hoc individual transactions or introduce another money ledger.
9. Reserve or release cash/TOIL through the existing parent settlement owner. Daily and monthly
   presentation consume the same immutable contributions and cannot reserve another claim. Extend
   coverage checks in that owner where needed to reject a rival parent's overlapping interval claim;
   one unique parent settlement alone does not prove cross-source interval coverage is unique.
10. Existing submitted/pending workflows keep their frozen method and route. New deterministic Auto
    outcomes require a canonical receipt bound to the enabled policy, actual evidence and source
    revision, integrated with ADR-0121 final effects. They are not synthetic human approvals.
    An unclocked exception still needs the approved scoped HR attestation and immutable worked-period
    proof; an ordinary request, an Auto setting or a preview cannot supply that attestation.

The parent retains its canonical payroll attribution and cutoff identity. Calendar splitting does not
itself authorize moving a source into a different payroll run, employer or month. A conflict with the
existing cutoff/ownership proof must refuse explicitly until canonical evidence supports the operation.

## Options considered

| Option | Complexity | Integrity and replay | Decision |
| --- | --- | --- | --- |
| Override the selected formula ID in today's single-assignment input | Low apparent cost | Cannot represent several dated versions; breaks the assignment FK and replay contract | Reject |
| Generate hidden assignments or copy all chosen formulas into a synthetic composite pattern | Medium/high | Adds configuration projections that must remain synchronized and hides which real binding authorized each portion | Reject |
| Create a new source and settlement for each midnight child | Medium | Competes with the parent's cash/TOIL identity and can duplicate next-day claims | Reject |
| Immutable calculation parts below the existing source and settlement | Higher implementation cost | Makes each binding and partition explicit while preserving one financial owner | Select |

## Consequences and limits

This is a financial-owner change and requires the classifier's full verification path, fresh migration
checks, populated restricted-owner rehearsal and actual app journeys before release. It does not make
the existing policy prototype complete. New execution storage belongs to reserved, still-unapplied
0590; the original 0581 policy-history migration is frozen and remains unchanged. Home owns 0582. The original unshipped
0576/0577 feature allocations were moved so Feedback Automation can release independently: Security
owns the standalone shared current-principal proof in 0576, followed by its 0578–0580 reservations.
Attendance and Home consume that one helper definition; they do not recreate it.

## Execution storage staging and migration order

Feedback Automation centrally reserved 0590 at `1791900000070`. To preserve the user's deployment order
(Feedback Automation, Board 1, Board 2), Board 2 retired its unregistered/unapplied 0587–0589 reservations
and moved those three drafts to 0591–0593. No retired entry belongs in the journal. Board 1 must not ship
unfinished Board 2 SQL merely to cross its watermark. The eventual ascending union is the deployed
Security prefix, Board 1's 0581–0586 and 0590, then Board 2's later release. 0590 remains unregistered and
unapplied while this implementation is incomplete.

The first storage stage adds an explicit binding discriminator and immutable date/class/version parts
under the existing calculation and source. Existing calculations receive the unambiguous assignment
discriminator; the original 0551 identity check, evidence guard and settlement remain intact. Policy
headers are deliberately constrained to refused, non-transferable outcomes at this stage. A prepared
proposal cannot become cash or TOIL by asserting an approval field. This is an implementation boundary,
not completion of the approved execution/Payroll scope; it must be replaced by the complete canonical
receipt and independent financial replay contract before those outcomes can be enabled.

Each part retains parent-relative whole-minute intervals, calendar references and the exact central
version selected by that policy day classification. Part counts are declared by the header, checked
at commit for a contiguous complete set, and checked for overlapping parent intervals. A rounded count
without physical allocation remains in the proposal's class-level evidence; it is not given a fictional
part/date or added to a part's positioned allocation. Database constraints establish storage structure,
not the truth of calendar-reference strings or final-effect authority. Canonical readers and receipt
writers must still establish and freeze those facts; actual DB probes, migrations and app journeys are
unrun while the shared resource reservation remains with Feedback Automation.

UNKNOWN pending implementation investigation: complete planned-window placement for existing request
types; exact cross-source coverage representation for ordinary and Full Flexi evidence; provenance
available for designated replacement holidays; final-effect receipt extensions needed by each frozen
workflow. Existing canonical owners must settle those facts. Do not invent missing historical evidence
or weaken their guards to get a successful calculation.

## Persisted standard starting entries

The workspace initializes missing standard entries through an authenticated POST after mount, under
the shared Access/profile barrier, verified current principal, existing configuration lock and current
company authority. A rendering GET or link prefetch does
not write configuration. Each tenant/company/starter tuple has a stable namespaced UUID and code.
Repeated visits and concurrent tabs create the same four identities; subsequent edits and archival
are retained. A collision refuses atomically rather than adopting or rewriting an existing pattern.

The initial version stores an exact, explicitly tagged starting-draft document, **not** an executable
formula with guessed accumulation, attribution, currency, eligibility or divisor. The editor asks HR
for both duration choices before constructing the normal typed draft, then saves that definition
through the existing draft owner with the original identity and expected revision. Existing activation
validation rejects the starting document. No activation, assignment, policy binding, attendance, pay
or historical version is created by initialization. Each new draft and its actual actor are audited
in the same transaction. Database/lifecycle and actual-app verification remain required.

## Shared duration proposal sequencing

The central workspace now consumes the same policy-history owner for an explicitly selected, scoped
company and Schedule Group. It reviews clocking choices, saved approval/rounding controls and all five
day-specific version references without writing configuration. Formula labels come only from versions
bound to that employer, and a missing readable binding stays unavailable. Current, future and earlier
versions remain distinct; a missing group or failed read is not labelled legacy. This read surface does
not complete the new execution path or replace the existing editors. Its database, DOM and actual-app
verification remain outstanding while Feedback Automation owns the shared resources.

The dated policy mutation also joins the shared Access/profile barrier before checking current scope
and taking the overtime configuration lock. A queued edit must re-prove authority after a preceding
revocation. This uses the same canonical helper as starter initialization; it does not define another
authority lock or alter the frozen SQL. The prepared concurrent grant-revocation test remains unrun
until the shared resource handover.

`packs/attendance/policy-duration.ts` coordinates the existing interval, partition and duration owners.
It receives canonical worked coverage, already selected actual/plan eligibility, positioned unpaid breaks,
net measured lateness placement, the resolved calendar and the selected central versions' explicit
count-allocation directions. It never reconstructs positions from scalar approvals or clock labels.
The caller must first prove complete clock evidence or the separate HR-attested exception, approval
receipt, frozen method, source identities and current authority. The function itself grants none of these.

Breaks are unioned and removed once. Measured late placement excludes the same unpaid minutes before
its offset is consumed from earliest candidate eligibility. Actual and Intersect use actual candidate
coverage; Intersect then restricts that offset coverage to the approved planned windows. Pre-Approved
uses evidenced plan eligibility on a separately established worked day and consumes its one offset on
that candidate basis. A manual proposal needs an approved receipt and explicit frozen method; Auto
needs the policy-auto receipt branch and the method in the selected version. Missing evidence refuses.
These are arithmetic inputs, not new receipt authorities; the existing final-effect owner must prove them.

Partition the selected coverage through the existing calendar owner. Finalize minimum/maximum/rounding
once across each business-day classification total, with the applicable approved-plan ceiling. Allocate
counts inside proved coverage using the selected central version's explicit direction. Any rounded
count beyond physical coverage stays explicitly unplaced. It does not extend a clock span or acquire a
calendar date, rate, cash claim or TOIL claim by inference. Canonical count attribution and Payroll replay
must still account for it before transfer. The proposal is deliberately distinct from a ready financial
result. Runtime writers, receipts, storage, financial replay and actual-app verification remain incomplete.

## Clock precision adapter

New second-bearing policy evidence validates close events and pairing with exact integer seconds before
projecting onto Attendance's existing whole-minute boundary arithmetic. The seconds and minutes adapters
share one closed-pair/flag processor. The source owner still proves absolute subject/day placement; this
adapter cannot infer a date from a clock label. A 59-second gap across a minute boundary remains too
close under a one-minute rule. Distinct seconds in the same minute are not duplicate events. Complete
sub-minute pairs remain in the exact evidence while contributing no invented minute interval. The old
Full Flexi processor and existing minute adapter retain their established treatment.
The captured-clock entry point derives worked coverage from this evidence and intersects it with the
canonical schedule's eligibility windows before calling the shared duration coordinator. Flagged,
unmatched or missing clock placement cannot be replaced by a posted worked envelope. Enabling the
unclocked setting alone does not attest missing work. This remains proposal arithmetic; source writes,
new approval receipts, immutable evidence and Payroll acceptance are still separate unfinished work.

## Temporary execution routing fence

The actual raw-day refresh now detects a dated policy using the saved Attendance Schedule Group and
Personnel's proven employer for that date. A policy from another employer cannot opt this subject in.
Missing employer or schedule evidence cannot establish legacy absence when a visible dated policy may
own the day. Detection rechecks the actual principal rather than accepting a claimed role or form ID.
The canonical Attendance reader freezes the exact selected policy into its transaction-bound input
snapshot. The existing calculation factory now records that policy identity and snapshot beneath its
original single source, with an explicit refused/non-transferable header and no payable lines or parts.
The policy participates in preparation/re-read freshness and the reference digest. This bypasses old
assignment selection rather than pricing the new policy through unrelated legacy arithmetic. Independent
Payroll and TOIL input readers continue to refuse this staged policy until execution, immutable approval
receipts and financial replay are complete. Existing legacy snapshots and reference digests stay unchanged.

The existing durable refusal marker remains even when the policy identity is recorded: preserving a
refused immutable header is not proof of completed execution. Raw punches remain intact and unresolved
Payroll coverage continues to refuse the day. Already applied scalar plan reassertions must also refresh this marker; both clock-out
and terminal import otherwise skip the usual refresh after that branch. A scalar plan is not an exact
policy-work approval receipt. This is a safety staging boundary, not completed disabled-policy behaviour,
policy arithmetic, acceptance evidence or permission to release the four items. Actual policy writers,
zero and payable outcomes, immutable parts, approvals and independent financial replay remain required.
The prepared routing regressions remain unrun while Feedback Automation owns the shared resources.

## Retained physical capture source

A dated-policy input snapshot reads the existing capture receipt for every effective punch and binds
its tenant, employment, attendance day, direction and saved clock label. It retains the actual server
instant and absolute milliseconds on the already established HR-local source timeline, with a three-day
bound. It does not infer an overnight date from a label, creation order or `created_at`. Manual/imported
clocks without these receipts remain explicitly unavailable here until their own canonical positioned
proof branch is implemented. Their raw records remain unchanged.

These source-only facts participate in the same input digest, preparation/re-read freshness and immutable
calculation evidence. They contain no photo, location, private message or salary content. Milliseconds
are preserved for minimum-gap checking; the existing integer-seconds adapter cannot be fed a prematurely
rounded instant. A millisecond adapter now checks close/duplicate/pair evidence before minute projection. The canonical
snapshot retains this proposal review only for an explicitly recorded fixed-clock/elapsed-envelope owner;
Full Flexi, duration-only and unproved owner kinds are not passed through that generic pairing branch.
A 59.950-second gap across midnight remains close even where flooring both instants to seconds would
make it appear to be 60 seconds. Actual worked-result writes, Full Flexi owner integration, grace,
positioned breaks, approval, policy parts and financial replay still remain unfinished. Retaining capture provenance establishes no payable effect.

## Retained execution context

The canonical policy snapshot now consumes the existing Attendance execution-context reader for dated
schedule facts, resolved shift/group grace and all bounded actual-date calendar classifications. The
same selected revision, employer, group, source, shift, cutoff, normal/break minutes, start/end and
midnight mode must match the stored raw calculation. A changed or missing recorded schedule yields an
unavailable context rather than borrowing current windows to explain old work. The complete source
context participates in input freshness and immutable evidence; it cannot approve an effect. The
identity/measure comparison does not prove historical break-window or grace inputs absent from the old
trace; the execution writer must derive and retain those complete inputs before using them for a result.

The millisecond review also requires the resolved context to identify an ordinary fixed-clock owner.
Full Flexi/duration-only work remains explicitly excluded from that generic branch. Stored legacy
snapshots are unchanged. Positioned break/eligibility execution, immutable approvals, part production
and independent financial replay still remain required before release.

## Required implementation and evidence

- [x] Map each approved control to its stored owner, execution consumer, preview and immutable trace.
  (2f803985 round 2: Schedule Group Overtime Setting section → dated revisions → shared duration owner.)
- [x] Add the policy-execution discriminator, part/reference constraints, explicit app grants and RLS;
  preserve the original single-pattern contract and all recorded rows. (0590.)
- [x] Connect pairing/grace, eligibility, approval receipts and the ordered interval/duration pipeline.
  (Order revised by 2f803985: method before lateness offset, rounding last.)
- [x] Connect per-date bindings, formula replay, parent aggregate and overlapping-coverage refusal.
- [x] Verify Payroll/TOIL settlement, floor/base-day semantics, cutoffs, concurrency, retry and both
  presentation modes with the same underlying contributions. (Focused CI: policy storage/settlement suites
  and test/overtime-setting-2f803985-payroll.test.ts; the full gate is still the release authority.)
- [ ] Demonstrate unchanged legacy results, frozen manual workflows, all new boundaries, financial
  denials and unknown-evidence refusals; finish six-locale/mobile/keyboard/light/dark app journeys.
- [ ] Finish migration rehearsals, strict TypeScript, the required authentic gate, official release and
  production arrival/health checks before marking either board item deployed.

## Positioned source inputs

The canonical execution-context reader now supplies a positioned schedule projection through the same
clock anchor used by Attendance. The existing OT-window owner exposes its own window bounds; its legacy
count arithmetic is unchanged. Fixed unpaid break windows must account exactly for the recorded break
count. A scalar or flexible allowance is not given fictional clock placement, and adjusted/capped shift
windows remain unavailable until their separate count-attribution contract is implemented.

The canonical snapshot consumes the exact millisecond clock review and this schedule projection to
retain closed worked coverage, selected before/after eligibility, unpaid windows and measured late/early
figures. The effective shift/group grace and the existing include-grace rules determine measured lateness
placement; the downstream duration owner still applies its single break-aware offset. The projection is
included in input freshness and immutable refused evidence. It never approves work, creates parts or
payment lines, or changes legacy raw attendance. Complete canonical execution, immutable final-effect
receipts, count attribution and independent Payroll/TOIL replay are still required before transfer.

The selected revision also retains its real enabling user, recorded time and reason from immutable
policy history. These join the canonical configuration/freshness snapshot. An Auto flag without this
source evidence cannot stand in for an enabled deterministic policy. This is activation provenance;
it does not turn the enabler into an approver or establish a final-effect receipt.

New policy approval freshness also retains exact ISO timestamps, frozen method/decision subject and
original Plan OT labels from the canonical application rows. Labels remain explicitly audit-only;
neither a digest nor an old scalar approval supplies approved physical placement. The same source
projection is retained in refused immutable evidence. Legacy approval digest serialization stays
unchanged so existing assignment obligations do not silently require recalculation.

The canonical reader re-proves the actual policy identity and reads each dated calendar binding through
the existing formula/company and earning-item owners. Exact definitions, activation state identity and
JSON-safe earning-reference stamps join configuration freshness and immutable refused evidence. Missing,
inactive, foreign, incompatible-currency and unavailable earning references stay explicit. This is a
source projection, not a replacement assignment, complete part set, independent replay or payment proof.

## Submission contract ownership

A company policy epoch is private owner state, serialized by one row lock shared by policy activation
and request submission. The draft 0590 appends an immutable receipt to every new Attendance application
through its parent INSERT trigger. The receipt binds the submitted employment/date, proven dated employer and observed epoch,
or explicit unavailable state. It contains no approval, amount, body text or invented physical interval.
Applications cannot write receipts, call the private epoch owner or read its private table.

The original effective approved request, or pending request in its absence, stays on the original
legacy approval/landing path only when no policy applicable to its actual group/date existed at its
recorded epoch. A later replacement cannot downgrade an already-new application. Client-settable
creation timestamps do not establish this branch. The row lock orders a concurrent policy save and
submission, including a submitter that had to wait for an uncommitted activation.

Requests already present when 0590 is installed have no receipt and use cutover epoch zero. Pre-existing
policy rows also receive zero and conservatively prevent legacy admission when applicable. A missing
receipt on a later ordinary application is prevented by the mandatory parent trigger and denied child
write/delete privileges. Unknown employer/principal receipts or a receipt whose frozen subject/date differs from its parent never authorize legacy processing.
Receipt erasure follows deletion of its actual parent; other updates/deletes remain refused. Existing
Attendance writers were reviewed: decision, landing, cancellation and day-adjustment writes update the
parent's effect fields and never edit this submission receipt. A submission receipt is not a final-effect
capability; execution, real approval/exception receipts and independent cash/TOIL replay remain required.


## Canonical source composition

The canonical snapshot now composes positioned work, selected policy and exact dated formula references
through the shared duration coordinator. The proposal and its used formula identities are retained in
the input digest and immutable refused evidence. Class allocation comes from those existing versions;
a missing used class direction refuses rather than defaulting to earliest. A missing unused calendar
or formula date does not invalidate otherwise complete used coverage. Every used part still requires
its exact dated class/version reference. Rounded count beyond recorded coverage remains unplaced.

Only the explicit Auto/Actual source branch currently reaches arithmetic preparation. A Manual policy
requires its new final-effect receipt, and Pre-Approved/Intersect require immutable positioned plan
proofs. Existing approval audit/scalar/labels cannot fill these gaps. Epoch-zero policy rows cannot
establish a new activation proof. This composition does not make a proposal payable: the SQL staging
fence, canonical record marker and independent Payroll/TOIL refusal remain until the receipt, complete
part writer and financial replay implementation and verification are finished.


The new policy approval-source projection retains the actual owner-issued submission receipt alongside
its original application and decision, including frozen tenant, subject/date, employer, epoch and exact
recorded instant. It reads only receipts for those RLS-visible applications. These receipt facts join
the new policy approval digest and immutable evidence; the legacy digest contract remains unchanged.
Missing, explicitly unavailable and identity-mismatched receipts remain distinct. None is converted to
legacy admission, a planned physical window or a final approval. The final-effect receipt is still a
separate unimplemented capability and policy payment remains refused.


## Incomplete boundary measurements

The canonical clock source now retains a separate boundary-measurement projection even when complete
worked coverage is unavailable. For positioned fixed schedules, incomplete skipping records suppressed
lateness and no offset interval, rather than asserting zero minutes. With skipping off, only a proved
first In can measure lateness; an out-first or mixed-direction first instant cannot make a later In
an arrival proof. A prior Out followed by an unmatched In cannot establish the final
departure, so early-out remains unavailable until the clocks are complete and unflagged. Non-workday
penalties remain non-applicable. Complete worked projection uses the same existing lateness/early-out
arithmetic and this shared measurement, including effective grace and include-grace choices.

These source facts join the input digest and immutable refused evidence. They do not yet change the
stored raw-day figures or apply wage deductions, establish a final-effect receipt, or authorize work or
pay. Positioned schedule/capture proofs, actual raw-writer integration and runtime verification remain
required. In particular scalar/flexible breaks and duration-only schedules are still unavailable in
this positioned source branch; the projection never infers their ownership.

New-policy formula input facts now consume net physical work from the captured/pair/break projection,
subtracting only proved unpaid overlap once. Missing work proof does not fall back to the stored legacy
outer-envelope total. Lateness uses the independently proved policy boundary measurement; suppressed,
non-applicable and unavailable measurements remain unknown facts rather than zero. Legacy assignment
facts retain their original input contract. This does not update raw-day figures or authorize approved
OT, money or TOIL; the policy calculation and financial fences remain until those owners are complete.

The canonical schedule now supplies an independent fixed-clock boundary proof. A scalar/flexible
break or count-adjusted overtime window can keep worked/OT placement unavailable without suppressing
lateness measured from separately proved scheduled and captured boundaries. Complete placement reuses
the same boundary owner; an explicit boundary refusal cannot fall back past that refusal. Duration-only
schedules retain their separate owner. This remains source preparation, not raw-day execution or pay.

## Atomic proposal part materialization

The canonical raw writer now has a prospective input seam that resolves the actual dated schedule,
subject/company policy and existing frozen application contract without requiring a previously derived
trace. Recorded and prospective selection share the exact same legacy-application admission query.
The seam reads the complete bounded effective punch set and original captures, pairs at millisecond
precision and supplies the shared boundary/work projections. Missing captures remain unavailable;
it cannot write a trace, figures, approval or settlement. The raw writer must still integrate this
input under its existing Attendance/Payroll locks and configuration serialization. First-trace and
legacy contract runtime probes remain unrun; this source seam alone does not complete raw execution.

The existing transaction/principal-bound calculation owner can now persist a complete, non-payable
proposal part set below its original source/calculation. It recomputes the entire source proposal and
rejects changed identities, omitted dates, substituted versions or counts. It declares the exact part
count before writing every part in the same transaction, with parent-owned tenant/company/digest/ID.
Class-level rounded remainder stays on parent evidence; no extra physical interval or date is assigned.
Headers remain refused/non-transferable; no money line, settlement or final approval is produced.

Policy preparation holds a scoped read barrier on the existing central configuration epoch until transaction end and re-reads
canonical inputs after waiting. This does not grant configuration authority or increment its epoch.
The barrier independently checks current principal and Attendance subject visibility before and after
waiting, and requires a real dated policy/source binding before taking the epoch lock. The owner then
re-reads and validates the complete canonical snapshot after waiting. This contains concurrent formula stop/archive changes before the part
storage guards, instead of risking a late configuration SQL refusal in a raw clocking transaction.
The legacy preparation branch keeps its existing reads/locks. Runtime lock ordering, complete-set
storage and real-clock/approval/Payroll journeys still need verification after the resource handover.
The injected prepared-source writer fixture establishes only its stated structure, not capture truth
or final-effect authority. This is not the required payable part writer or independent financial replay.


The financially scoped immutable calculation reader now retrieves the entire declared ordered proposal
part set and recomputes it from its stored source evidence before returning a policy record. Every
parent/part identity, count, date, version, digest, interval, allocation and calendar/duration evidence
must agree. Missing, malformed or altered parts make the whole record unavailable; a digest alone is
insufficient. This historical proposal comparison does not prove current source freshness, final-effect
authority, money, TOIL or cross-parent settlement coverage. Those existing financial fences remain.
Legacy assignment records keep their existing reader shape and semantics. The new prepared runtime
reader/storage probes remain unrun until the explicit resource handover.


The staging boundary now refuses new policy settlement through both the canonical reservation owner
and an invoker-scoped SQL trigger. The existing cash guard already requires a ready calculation; the
legacy TOIL branch validated its matching accrual without inspecting the current policy header. That
branch must not admit a staged policy through a null TOIL calculation_id. The new guard looks up the
actual source's current header in either mode and refuses any staged policy claim. Missing visible
source/header proof also refuses. It grants no new table or function authority; controlled releases
retain the existing owner guard and legacy sources retain their current behavior. This temporary
boundary must be replaced by the complete verified execution/receipt/replay contract before policy
settlement is enabled. Prepared SQL/owner boundary and legacy consumer probes remain runtime-unrun.

## Owner decision, 11 November 2026: All Companies clock-policy audit reads

Asked "Should HR admins who manage group-wide clock policy see the audit history of 'All Companies'
clock-policy changes? Read-only, and only for people who can already make those changes.", the owner
answered yes. The unapplied migration 4342 therefore reads group-wide (company_id NULL) clock-policy
revisions and their `attendance-rule.clock-policy.scheduled` events under the group-wide writer's own
check from 4600: a current principal who is a group administrator (`app.is_group_admin()`). Company
revisions and events still require that company's administrator; employees and other tenants gain
nothing, and no write path changes. See [migration allocation](../MIGRATION-ALLOCATION.md).

## Board item 2f803985, 12 November 2026: Schedule Group Overtime Setting, first release

The approved plan ships in two releases. The first moves the Schedule Group overtime bands to Overtime
Patterns › 1. General Settings of the group's legacy pattern, with the same editor and writer
(`updateAttendanceRuleSection` 'overtimeFull', so the 0551 trigger keeps snapshotting each saved ladder). It also
extends the policy contract with the request's options, and these are still not exposed: the 45-minute rounding
step (5, 10 and 60 stay valid) and an optional `showLatenessExceptionAfterOffset`, which requires
`offsetLateness`. An absent value means off, so stored policies validate unchanged. The reporter's worked
examples are pinned in `test/overtime-setting-2f803985.test.ts`.

The Overtime Setting screen, its writer and "Manual means no payable attendance overtime" remain behind this
ADR's release gate. They ship only once policy execution, approval receipts and payroll/TOIL acceptance with
financial replay are complete. Until then the Schedule Group Overtime tab states that the setting is pending,
and every group's overtime keeps its current behaviour.

## Board item 2f803985, 12 November 2026 (round 2): Overtime Setting with execution and Payroll

The reporter refuted the first release (only a "pending" note; Monday–Sunday dropdowns beside the rotation).
Plan revision 2 ships the screen, the writer, the calculation order and the Payroll/TOIL link together.

- **Screen.** Add and Edit Schedule Group carry the full Overtime Setting section
  (`components/schedule-overtime-setting.tsx`): the four applicability ticks, Offset Overtime by Lateness with
  its dependent Show Lateness Exception After Offset (shown only with the offset), Manual/Auto with its
  dependent Auto Overtime Approval Method, Round Up/Down and 15/30/45 minutes, the companies (All companies by
  default) and the start date. Add Schedule lost the seven weekday dropdowns and the old bands; the first dated
  rotation is ticked by default and is the only Day Type + Shift setup. The complete legacy edit form keeps its
  band editor so it can never post an empty ladder.
- **Writer.** `saveScheduleGroupOvertimeSetting` (core/attendance-overtime-setting.ts) appends one future-dated
  revision per in-scope company in one transaction with set-based statements (one scope read, one history read
  with DISTINCT ON, one pattern check, one multi-row insert, one event batch), under the Access/profile barrier,
  overtime configuration lock and leave-dependency lock, with an optimistic token over every company's latest
  ordinal. Clock pairing/grace and day minimum/maximum carry forward per company. Mapping: Intersect =
  `intersect`, Actual Hours = `actual`, Approved Overtime = `preApproved`.
- **Formula binding (discrepancy with the plan's build note).** The note said an enabled policy's per-day
  `patternVersionId` defaults from the group's legacy-bound version. Policy parts accept only activated
  *formula* versions bound to the employer (0590 part guard), so a legacy-band version cannot price a policy
  part. Auto therefore asks for an activated Overtime Pattern per day type, offers only patterns active for every
  chosen company, and the writer refuses otherwise. Manual needs no pattern.
- **Manual.** Stored as a policy whose overtime is not enabled. The duration owner already returns zero for it;
  the financial duration contract records a complete `none` outcome (`manualApproval`) without clocks, plan or
  formula. The pre-existing manual-receipt workflow for `approval:'manual'` with `enabled:true` is untouched
  (no Schedule Group save writes that combination).
- **Known zero.** A new `none` state of the financial duration contract (also `noPayableOvertime`, when the
  evidenced Auto calculation selects zero) marks the day `recorded`, so Payroll treats it as covered with no
  attendance overtime instead of holding the run on `sourceUnavailable`. Intersect and Approved Overtime on a day
  with no overtime request (or only rejected/cancelled ones) use a known empty approved plan
  (`attendancePolicyPlanNotRequested`) with approval `notRequired`; a pending or approved request never takes
  that branch. Unknown evidence (incomplete clocks, missing receipts) still refuses.
- **Order.** For Auto: eligibility, the midnight split into per-date portions, the approval method, the
  lateness offset, then threshold/maximum/rounding last **per date** (`finalizePolicyOvertimeDuration` once per
  day class and calendar date). The method (a pointwise interval intersection) and the offset are computed on
  the source timeline before partitioning, which is equivalent to applying them per portion. The offset
  consumes the earliest selected minutes, which are the shift date's, so lateness reaches the next date's
  early overtime only once the shift-date portion is used up (then it continues from the next date's
  earliest minutes). This replaces point 4's offset-before-method order and the earlier "round once across
  each business-day classification" rule. Frozen Manual-receipt workflows keep their offset-before-method
  order. Duration class rows now carry `calendarDate`. The 0590 private count owner
  `app.attendance_policy_part_payable_count` required exactly one row per day class, so draft migration
  5150 (`5150_attendance_policy_dated_rounding`) replaces only that invoker function to match a part to its own
  date's row. Rows recorded without `calendarDate` keep the per-class reading, and a mixture refuses.
  Existing regressions changed accordingly. For example, Intersect 30 with 15 minutes late now pays 15, not 30,
  and a split 20 + 20 rounded up to 30 is now 30 + 30 per date.
- **Lateness exception.** With Show Lateness Exception After Offset on, the recorded day marker carries
  `latenessAfterOffset` and the employee exception list adds the remaining minutes beside the unchanged Late In.
- **Fast path.** The import no-op check's tenant-wide policy kill is narrowed to policies of the days' derived
  group (or any group when a day carries none), of any employer the employments have had, starting on or before
  the batch's last date.
- **Not recalculated.** Revisions are future-dated only; earlier days, clockings, lateness and past payroll
  are untouched. Policy-routed proposals recorded under the previous order (test data only; no installation
  had a Schedule Group writer) read back as stale rather than being rewritten.

Evidence: `test/overtime-setting-2f803985-calculation.test.ts` (every request example through the shared
duration owner, save/load per field, conditionals, known-zero outcomes), `test/overtime-setting-2f803985-payroll.test.ts`
(71-company writer; Auto split 10 PM–2 AM transferred as RM 36.00 on each date and paid RM 72.00; TOIL; Manual
pays no attendance overtime without holding Payroll; Intersect with no request), `test/schedule-overtime-setting.dom.test.tsx`
(six locales) and `test/r301-schedule-general.test.ts` (no weekday dropdowns, rotation ticked, setting on Add).

## Amendment — 24f1f0c9 Stage 1: calculation rules move to Overtime Patterns (18 Dec 2026)

Owner-approved plan (board 24f1f0c9, two stages). Stage 1 builds the new owner with nothing switched:

- **Pattern rules.** An Overtime Pattern version may carry `calculationRules` in its definition JSON
  (`lib/overtime-pattern-calculation-rules.ts`): Before/After Shift, Split at Midnight, Offset by Lateness, Show
  Lateness Exception After Offset and Overtime Rounding, with the group policy's meanings. Absent on every earlier
  definition (same bytes and digest). Edited on Step 3 Calculation Rules (Preview is now Step 4) through the existing
  draft owner, so the existing administrator, company-scope and revision checks apply. The order was
  recorded here as: these rules round the day's eligible minutes, then range rounding applies inside the chosen range.
  Replaced on 22 December 2026 (94b2edd0 below): a day's minutes are rounded only once.
- **Eligibility (held).** The plain Schedule Group Eligibility criterion is not offered in Stage 1 and the pack refuses
  it. The calculation's `facts.scheduleGroupId` is the attendance day's resolved schedule rule (the employment's group,
  else the shift's rule, else the tenant Standard; `core/attendance.ts`), and is unknown when no schedule was recorded,
  while Preview can only read the employment's group today. An unknown group also makes any activated pattern targeting a
  Schedule Group refuse for that employee's day. Stage 2 must give Preview and the calculation one set-based owner for
  the group and supply it for every day before offering the criterion. Selection by Schedule Group is still proven at
  the resolver with a Schedule Group target condition.
- **Policy version 2.** `AttendanceGroupPolicyV2` ("rules from pattern") keeps approval, the Auto method, the unclocked
  permission, backdate control and the per-day-type minimum/maximum minutes (HR question 5: they stay with the group);
  it has no moved rules and no per-day-type pattern. `attendancePolicyRules` is the one place the rules source is
  decided: version 1 is validated and used exactly as before (anything supplied for a pattern is ignored); version 2
  takes the rules of the pattern resolved for the day the work starts (HR question 1), and an enabled version 2 with no
  resolved rules refuses (`patternRulesUnavailable`). `packs/attendance/policy-pattern-rules.ts` resolves that pattern
  through Eligibility and Day Types Included with the shared resolver's rank/priority rules.
- **Nothing switches.** `validateAttendanceGroupPolicy`, used by every writer and stored reader, still accepts version 1
  only; no screen or service creates version 2. Stage 2 (read-only planner and comparison, HR-confirmed Switch on a
  future date, Schedule > Overtime simplification) is the only future writer and must also: load version 2 through
  `validateStoredAttendanceGroupPolicy`, resolve the pattern per day in the canonical reader, pass the resolved rules to
  the schedule-window, execution and manual-duration owners, and make the eligibility conflict check day-type aware
  (two patterns for one Schedule Group with disjoint day types at one priority are reported as a conflict today).

Evidence: `test/overtime-calculation-rules-24f1f0c9.test.ts` (version 1 byte-identical; version 2 with the same rules
equals version 1 for before/after shift, midnight split across day types, lateness offset with exception, every rounding
mode and step, and two groups sharing one pattern; a Schedule Group target picks today's per-day pattern; malformed
pattern rules refuse instead of throwing),
`test/overtime-calculation-rules-24f1f0c9-db.test.ts` (Step 3 save refused for non-admin, out-of-scope company, stale
revision and malformed rules; Remove drops saved rules; a posted Schedule Group criterion is refused) and `test/overtime-pattern-workspace.dom.test.tsx` (Step 3 in six locales).

## Amendment — 94b2edd0 Stage 2: version 2 is calculated (22 December 2026)

Owner-approved plan (board 94b2edd0). This part makes a version-2 Schedule Group calculable; nothing in the application
writes version 2 yet, so no company's figures change with it.

- **Two versions, one reader.** Every stored reader validates through `validateStoredAttendanceGroupPolicy` and uses the
  policy from `effectiveAttendanceGroupPolicy`. Version 1 is used exactly as stored and its evidence gains no key. Its
  minutes, dated parts and money were pinned on the unmodified code first, across the rule combinations, and the same
  pinned tests run after every change.
- **The pattern of the day.** For version 2 with overtime on, `packs/attendance/policy-pattern-source.ts` resolves the
  employee's Overtime Pattern for the attendance day in one statement, through Eligibility, Day Types Included and the
  shared rank and priority rules. Its Calculation Rules go to the schedule-window, execution and manual-duration owners in
  the shape version 1 has, so there is still one calculation. The evidence records the version, assignment and rules used.
- **Across midnight.** A block uses the rules of the pattern resolved for the day it **starts** (HR question 1). With Split
  at Midnight each later date is priced by the pattern resolved for that date.
- **Refusal, never a default.** No company, calendar, pattern, readable day types or Calculation Rules means
  `patternRulesUnavailable`: the clocks are recorded and the day's overtime is held. Old or default rules are never used.
  An Eligibility on a field captured with the day's first clock-in is unknown on a day without that capture and refuses.
- **Day-type aware conflicts.** Two patterns at one priority conflict only if some day type is included by both. The Eligibility
  preview, both savers and the database's own check (0551, restated in 10440) agree on this. The older calculation (no
  Overtime Setting) asks the same question, which can only turn an equal-priority refusal into the single pattern that
  includes the day.
- **Database (migration 10440).** The guards of 0581 and 0590 accepted version 1 only, so version 2 needs a migration. The
  version-1 branch of each guard is the applied text. A version-2 revision carries no calculation rule and no pattern choice; after a
  version-1 revision it needs the company's switch row (`overtime_rules_switch`) from the same or an earlier date; after it,
  version 1 is refused. The report tables of the switch-over check are added in the same migration and are unused until the
  Switch ships. All revisions stay future-dated and append-only, so past attendance and closed payroll are never recalculated.
- **What the switch itself needs, in the database.** `app.guard_overtime_rules_switch()` refuses the row unless the finished check
  holds every automatic Schedule Group of the company as it is now, every pattern such a group uses was active with Calculation
  Rules, every difference is accepted, and so is every group whose pattern has other rules and that had no compared day
  (`overtime_rules_comparison_group_acceptance`: who, when, why). A company with Manual groups only needs an empty check.
- **Asked once per statement.** The guards of the check's rows and of the settings' switch-over ask for all the rows a statement
  adds. Each read of these tables works out every company the signed-in person administers, so a question per row made 200
  accepted differences take seconds. One wrong row refuses the whole statement.
- **Which pay month a day's overtime belongs to.** `closedBatchesCoveringAttendanceDates` takes the attendance cut-off unless the
  caller asks for the overtime one, which is what Payroll pays overtime by. It reads only the payslips of the employees asked about.
- **Fix forward only.** Once any version-2 setting is stored, a release without this change cannot read it: its reader accepts
  version 1 only and throws, so the attendance days and the settings of that group fail. After the first switch, or the first Schedule Group saved in version
  2, a fault is repaired by a newer release, never by going back to older code. The import worker runs the same readers and the
  switch-over check, so it is upgraded in the same release.
- **Still held.** The plain Schedule Group Eligibility criterion remains refused, for the reason given in Stage 1.

Evidence: `test/overtime-rules-switch-94b2edd0-pinned.test.ts` and `-pinned-db.test.ts` (version 1, before and after),
`test/overtime-rules-switch-94b2edd0-v2.test.ts` and `-v2-db.test.ts` (each rule from the pattern, across midnight, every
rounding mode and step, refusals, the database guards), `test/overtime-rules-switch-10440-timing.test.ts`,
`test/overtime-rules-switch-10440-guard.test.ts` (one wrong row refuses the whole statement; the cost does not grow with the
rows).

### The switch-over and Schedule > Overtime

- **Who.** A Schedule Group administrator of the company (owner, 22 December 2026). One function decides it,
  `overtimeRulesAdministratorTx` in `core/overtime-rules-switch.ts`; the check, its report, accepting a difference or a group
  and the switch all call it, and the database asks the same rule again on each row. Amounts also need the payroll administrator's
  reading of the company, without which closed months would look empty rather than equal. An AI agent cannot accept or switch.
- **The check.** A background job (`overtime_rules_comparison`, default lane, one employee's month per step) over the last
  three pay months whose regular run was made here and is closed. An advance, a bonus or an imported run is not a month. A
  month holds the days Payroll pays overtime for in it, by the overtime cut-off, which can differ from the attendance
  cut-off. `packs/attendance/overtime-comparison.ts` works each paid day out again through the existing
  overtime owners with a proposed input and compares minutes and money with what was recorded; it knows nothing of the
  switch-over, so another settings change can reuse it with its own proposal. It writes its own report and nothing else. A
  day that cannot be worked out is a difference with its reason, never "no overtime". Differences that cancel out within a
  month still count.
- **Days that were not compared** are counted with their reason per employee and in the summary, and are never part of the
  compared days: before the Overtime Setting began, while the group was still on Manual, or not possible to work out. They
  need a reason only when something was paid for them, which includes overtime of the older calculation in those months.
- **Overtime priced by quantity.** A pattern can post minutes, hours or days to a Pay Item that Payroll prices when it runs.
  Payroll's own pricing takes one run's whole quantity per Pay Item at the rule of that moment, so a figure worked out here
  could be one that nobody was paid. The money of such a day is stored as unknown and both quantities are kept and shown;
  it is never zero and never "the same total". A setting that holds its own rules refuses the money of a pattern of ranges
  (ADR 0123, 948d1662), so what was recorded has minutes and no amount. With the pattern's rules the day has a quantity, and
  the check shows it beside a paid quantity that is not known. Such a day always waits for a reason.
- **Ranges are paid, rounded once** (owner, 22 December 2026: "Approve paying overtime under Auto, rounded only once"). Only for a
  setting that takes its rules from Overtime Patterns. The order is approved limit, minimum, maximum, range, one rounding;
  ADR 0123 (94b2edd0 addendum) has the rule and worked examples. The approval method, the lateness offset and the split at
  midnight keep their places before it. With the split, each date's portion chooses its range from the pattern of that
  date. If that range has No Rounding, the general Overtime Rounding of the pattern of the day the work STARTED applies, also
  when the second date uses another pattern, because all Calculation Rules come from that day (HR question 1). Without the
  split, the whole block belongs to the day the work started and chooses one range. The class row of the duration evidence
  records the range and the minutes that chose it, and the duration-only source keeps the range table without Pay Items or
  units, so Replacement Credit reads no money.
- **The switch.** Refused unless a finished check of that company, for that future date, still matches the settings (a digest
  over every group's latest revision, every pattern assignment and version state, and the closed months) and every
  difference is zero or accepted with a reason. Nothing to compare is not proof: each group on Auto needs, on the start date,
  an active pattern with Calculation Rules for every pattern it uses, and a group whose pattern has other rules and of which
  no day was compared must be accepted with a reason, stored with who and when. The database refuses the switch row on the
  same grounds. A company with Manual groups only switches with an empty check. It writes the switch row and one version-2 revision per group that still
  holds version 1, all from the same date, in one transaction. It cannot be undone, and no scheduled setting is passed over.
- **Schedule > Overtime.** The section writes version 2 only. It keeps the approval method, the Auto method, overtime
  without clocking, backdate control and the minimum and maximum minutes per day type. A save starts tomorrow for every
  company the person administers that uses the group. Revisions are append-only with strictly later dates, so a company with
  a change already scheduled keeps it and the screen names it; the next change can be saved once that one has started. A
  company uses a group through an employee's own group or shift, or through the roster alone from today on.
- **Saving Auto** is refused while a company that uses the group has no active, assigned pattern with Calculation Rules on
  the start date, because all its overtime would then be held; the refusal names the companies. For a group nobody uses yet,
  the companies that have such a pattern are written, the others are named as not covered, and with none it is refused.
- **Not switched yet.** Such a company's values are shown read-only, as saved, with a Switch over link. The writer refuses
  the moved fields and never writes such a company. A group with no saved setting has nothing to compare and starts in
  version 2.
- **Limits.** One check reads at most 2,000 Eligibility entries of the company's patterns and says so in plain words above
  that. A group with compared days is not asked separately about a day type that had none of them.
- **Release and rollback: fix forward only.** Code from before version 2 cannot read a version-2 setting. Once one exists
  (any save of Schedule > Overtime, or a switch), going back to such code would fail for the attendance of those companies.
  A fault is therefore corrected with a new release, never by restoring the previous code. The import worker runs the check
  and recalculates imported attendance, so it must be upgraded in the same release as the web application.

Evidence: `test/overtime-rules-switch-94b2edd0-check.test.ts`, `-check-db.test.ts` (equal and differing rules on closed
months, acceptance, stale checks, permissions and forged posts), `-proof-db.test.ts` (nothing compared, quantities, days not
compared, which months count, the overtime cut-off, rows read), `-panel.dom.test.tsx`, `test/overtime-range-pay-94b2edd0.test.ts`,
`test/overtime-range-pay-94b2edd0-db.test.ts` (ranges),
`test/overtime-setting-save-94b2edd0-db.test.ts`, `test/schedule-overtime-setting.dom.test.tsx` and
`test/overtime-rules-switch-read-budget-94b2edd0.test.ts` (71 companies, 200 employees, 12 groups).

## Amendment — 67038202: Overtime Minute Deduction (2 January 2027)

Calculation Rules can hold one more, optional key: `minuteDeduction`, the minutes of a break taken off a day's overtime. Absent when
off, so every stored definition, digest and day stays as it is. Only a setting that takes its rules from Overtime Patterns reads it.

- **Order:** approved limit, minimum, maximum, deduction, range, one rounding. It is decided once from the day's total, after the
  limits of each date, and recorded as a step of its own per date (`minuteDeduction`) and as figures of the day.
- **Input:** the break minutes the overtime already lost (`breakAlreadyOutMinutes`), from the placement and the work of the day,
  are passed only when the setting is on. The independent replay receives the same.
- **Step 3 shows the form from the start.** A draft without rules opens with the starting values and counts as not saved until
  Save draft; Add and Remove are gone. The service still accepts a draft without rules, and a version switched on without them keeps
  having none.

The decisions and the limits are in [their own record](2027-01-02-overtime-minute-deduction.md).
