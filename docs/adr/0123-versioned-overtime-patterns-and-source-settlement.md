# ADR-0123: Versioned Overtime Patterns and source settlement

> Decision record at its recorded date; implementation/status observations are historical. Verify current source and later amendments. [Branch/release policy](../REPOSITORY-AND-ENVIRONMENTS.md) governs operations.

**Status:** Accepted direction; implementation and verification pending  
**Date:** 2026-10-16  
**Deciders:** Reporter-approved fcc2ea42 plan; integration architect for the implementation decisions below

## Context

FACT (source inspection): Schedule Group currently owns the working week, ordinary absence, lateness, exceptions and legacy OT bands. `attendance.otMinutes` is already shaped by eligibility, rounding, manual rows and approved decisions. Payroll prefills classified days into one aggregate and also consumes generated individual transactions. TOIL-first exclusion exists; that aggregate cannot prove which day was paid in the cash-first ordering.

The approved request requires selectable conditions and formulas, assignments, immutable history, mapped approved payments, duplicate protection and cash/TOIL exclusivity. A second schedule resolver, re-deducting final legacy minutes, or producing transactions that Payroll does not actually consume would violate that request.

## Decision

### One configuration selection and bounded calculation owner

New formula patterns are independent of Schedule Group. A dated assignment selects one immutable activated version at the OT stage. The existing schedule resolver continues to own ordinary work, absence and lateness. Individual assignment ranks above group assignment; within that rank, the higher required integer priority wins. Equal winning priority is a conflict. An unknown candidate refuses when it could change or tie the winner; a lower-ranked candidate cannot displace a proven individual winner. Only a proven no-match permits the existing resolved legacy rule as fallback.

The one client-safe typed engine owns AST validation, dimensional checking, exact rational arithmetic, conditions, assignment precedence and evaluation. Storage and UI consume it. No arbitrary code, dynamic SQL, binary-floating money calculation or ID/order tie breaker is accepted. Finite limits bound definitions, tree depth/nodes, candidates, sessions/segments, arithmetic size and operations. Explicit currency accompanies money literals and earning mappings; mixed currencies refuse.

New formula raw input is canonical recorded worked duration before legacy OT shaping, with actual/required/late measurements separately available. An explicit eligible-duration expression defines which of those minutes qualify. The engine does not invent an employer formula or rate. A required day/session eligibility basis prevents subtracting daily normal work once per session. Null eligible expression uses the supplied candidate duration, which the editor and trace must identify. Raw, eligible, approved and payable quantities stay separate. An independently evidenced approval bound limits payable duration. Pending, rejected or unknown approval cannot transfer; the existing approval owner determines whether approval is required.

The stage order is named base transformation/cap; eligible duration; independent approval bound; minute deductions and zero floor; explicit duration rounding and approval re-bound; rates/tiers; targeted money deductions and zero floor; configured payment cap; explicit money rounding. A deduction resource cannot be consumed again through another rule ID, session, or unit. Flat charges have an explicit day/session/tier/slice basis and stable identity. All positive payable slices need an unambiguous configured rate/mapping.

Qualifying counts do not by themselves locate overtime on a recorded interval. A required, explicit earliest/latest allocation policy attributes eligible, approved, deducted and rounded counts across recorded partitions and time bands. For example, 600 worked minutes less 480 required minutes can attribute 120 qualifying minutes to the beginning or end according to that chosen policy; the backend chooses neither. Trace distinguishes policy attribution from physically approved intervals. Clock eligibility compares original recorded work boundaries, with gaps excluded from duration, rather than pretending those boundaries are derived overtime endpoints.

The same internal duration stage serves cash calculation and a separate immutable duration outcome. Missing salary used only in pricing can refuse cash while retaining proven payable duration for the canonical TOIL owner. Salary required by eligibility or duration remains necessary. Duration metadata contains no salary or payment amount; complete evidence remains separately financially scoped. TOIL must still establish freshness, its own policy, consent and source exclusivity before banking credit.

Payroll policy and jurisdiction remain subsequent canonical owners. A configurable wage-base cap is not the statutory wage-eligibility gate. Rate, hour and amount policy caps, mapped-item statutory character and actual cycle routing must be evidenced in the final payment.

FACT (existing source): the country owner identifies its modelled statutory entitlement, while the current Payroll owner permits deliberate manual contractual/ex-gratia OT above that threshold. A false statutory-eligibility result therefore establishes no modelled statutory floor; it does not prohibit an explicitly activated contractual formula payment. When the country minimum applies, retain it and any established assigned-policy minimum. Do not invent worker exceptions or imply legal entitlement from this configuration.

Mixed-source composition preserves the existing policy owner's all-worked-OT-hours denominator. Day-type filtering removes cash; excluded day hours must affect the common cap consistently whether their source is legacy or formula. Formula prices are not multiplied again as if they were legacy statutory prices. Allocate capped cents deterministically within each original positive earning-line capacity; a zero-valued mapping cannot receive rounding residue. Unknown manual/transaction hours cannot be guessed when an hours cap needs them.

### Honest historical evidence

Facts are Known with recorded/effective-dated provenance, or Unknown with a finite reason. Mutable current Personnel axes cannot establish a past grade, division, branch, region, line, section, team, base or category. Capture prospective context at the actual current-day attendance boundary and retain it through corrections; never backfill history with today's profile. Dated company/assignment/compensation readers retain their existing authority.

Recorded net duration does not establish its clock placement. A flexible/scalar break or duration aggregate may provide an exact count but no exact interval. A day aggregate is not a physical session and refuses session-based eligibility, accumulation, flat charges or deductions. Such a count can support a day-duration formula; a time-band calculation requiring missing placement refuses. Precise recorded intervals are partitioned at midnight using supplied offset/date evidence. Day type comes from the recorded Attendance owner, never a current holiday lookup masquerading as history.

Legacy compatibility has a closed discriminator retaining the original tenant-owned rule, permission, tenant-wide availability and future-company behavior. It cannot fabricate a creation company or become a client-selected authority bypass. Compatibility versions capture the original OT definition at cutover and future deliberate edits. Existing historical traces stay as recorded; no current compatibility version is attached retrospectively. Final-legacy input forbids further duration shaping or deductions.

### Scope, lifecycle and persistence

New formula identity has immutable tenant/code/creation-company ownership. Each version declares a nonempty affected-company set. Changing it requires authority over creation and every affected company; being allowed to use a shared definition grants no editing authority over another company.

Draft saves use expected revision. Activation revalidates the typed tree, references, companies, grants and reader capabilities under a persistent tenant coordination epoch. Activated definition, labels, references and digest are immutable; editing forks a Draft. Effective stop/archive actions retain history. Assignments bind an exact version and half-open date interval, with audited closure rather than identity retargeting. Static-provable conflicts refuse; unresolved dynamic intersections remain explicit runtime checks.

Pack-owned storage uses tenant-bearing same-tenant references, scope-first bounded selectors, RLS/FORCE where required, explicit grants, immutable activated/calculation rows and complete DomainEvents. The migration is centrally reserved `0551_overtime_patterns`, idx551, when1791900000031. Journal union belongs to integration; applied hashes are immutable. This migration is outside the AI release and cannot ship ahead of actually deployed Auth0543 and Board0544–0550.

A bound canonical input reader supplies an opaque transaction/principal-bound handle. Recording freshly re-reads its digests, resolves the stored assignment/version and invokes the one evaluator. Client sample facts, calculated amounts, claimed permissions or serialized handles cannot create actual source revisions. Preview is always nontransferable and writes neither final Attendance nor Payroll.

### Calculation publication and independent financial verification

Actual action publication trusts the server-bound canonical reader and its opaque transaction/principal handle; no action accepts caller-supplied calculated results. SQL constraints/RLS enforce subject and lifecycle relationships, but do not attest that arbitrary JavaScript ran. A principal with raw app-role SQL can publish structurally consistent source revisions; neither a caller GUC nor a hash is a signature of trusted computation.

Before transfer, generation or close, Payroll normalizes the complete recorded inputs and requires equality with freshly read canonical inputs using the recorded version/assignment IDs. The shared deterministic engine independently evaluates that exact immutable recorded definition and matched input; the complete evaluation and persisted earning lines must agree. Mismatch refuses consumption without replacing amounts, selecting today's policy, or rewriting historical evidence. The retained assignment must independently match the canonical employee/company facts and date through the shared pure assignment resolver.

The server publication boundary remains the authority for the original winning selection and historical precedence. Membership verification of one retained assignment is not proof that it beat every other historical candidate. No database signature, arbitrary-JavaScript attestation or direct-SQL publication denial is claimed. A compromised server/SQL principal requires a distinct trust-boundary design; this change adds no secret, privileged credential or SQL AST evaluator.

Raw-input guards may prove source absence without app context only when their effective reader is genuinely SUPERUSER/BYPASSRLS and its full matching-source lookup returns none. Existing protected sources still require context and all claim guards. Under FORCE RLS, a NOBYPASS owner cannot infer absence from hidden rows and must supply authorized context. Authorized ordinary legacy writes without a source return before the private overtime Payroll work; existing Attendance/Payroll protections remain responsible for legacy behavior. Only OT-bearing corrections and their workflow decisions enter the formula approval digest and this additional guard. Non-OT request/rejection rows remain filable; applying their clock changes still passes the protected Attendance/punch owners.

### One day identity through Payroll and TOIL

A canonical source is tenant + employment + attendance date, with exact attendance ID and proven company. Version, revision and tier IDs describe that source; they never create another payout identity. Append-only calculation revisions retain complete inputs, approval digest, rule version, lines and evidence. Controlled replacement switches the current revision with compare-and-set and audit.

Cash and TOIL coordinate through the existing tenant/employment Attendance advisory lock before source or financial rows. Lock order must include canonical Payroll batch/run and TOIL owners. A settlement references those actual owners and contains no second money or leave ledger. Cash-first and TOIL-first both refuse a conflicting claim. Reversal releases a source only after the actual owner completes its permitted reversal; closed Payroll is never rewritten.

Attendance mutations lock the existing Attendance day, then source, before a Payroll batch. Direct row-trigger writes follow that same order; the pre-batch seam must not acquire source and later wait on Attendance. Transfer and TOIL claim paths hold employment then source and never acquire an Attendance row lock afterwards. Payroll generation/close holds its batch and reads source evidence through MVCC, without a later employment/source lock. Actual lock/concurrency execution remains required evidence.

Actual Payroll consumption must validate approved current source, earning mapping, company/currency, period/cycle and jurisdiction/policy. Covered days are suppressed from legacy prefill and weekly-cycle reads for exactly those facts. Unassigned legacy days and independent manual amounts remain under existing owners. Retries reproduce one contribution; changed tier counts/mappings replace all current source lines before finalization. A disabled generated-transaction feature cannot turn an apparently successful transfer into record-only integration.

### Amendment — b31981c0 editor simplification (10 November 2026)

The reporter-approved b31981c0 plan hides, for one phase, the editor controls for owning/applicable companies, currency and precision, eligibility evaluation scope, payable-count allocation, rates/advanced calculation and the validate/activate/fork/stop/archive lifecycle. Storage, the evaluator, policy binding, Payroll and TOIL readers are unchanged, and the pack lifecycle services remain for the next phase; only their editor server-action wrappers were removed so no hidden endpoint remains.

The editor save action derives every hidden value on the server and never from the browser: an existing draft keeps its saved creation company, affected companies and every definition field except eligibility; a new draft belongs to the single company in the server-side company selection (otherwise it is refused without a write), takes that company's currency and canonical precision, and stores the existing editor defaults `eligibilityBasis: 'day'` and `durationAllocation: 'earliest'`. This is a temporary departure from "the backend chooses neither": the editor currently exposes no activation, and any future activation path must re-establish an explicit earliest/latest and day/session choice (or record an owner decision) before a draft carrying these defaults can be activated.

### Amendment — 4197534a one Pattern Code for many companies (27 November 2026; owner to confirm)

Recorded from the reporter-approved plan of board item 4197534a (Attendance > Settings > Overtime Patterns, revision 1,
approved on the feedback board; built 27 November 2026). This closes the b31981c0 note above that a future activation
path must re-establish the duration choices or record an owner decision. **The owner should confirm this addendum**:
the decision below is taken from the approved plan text, not from a separate owner ruling.

- Patterns built in the editor's Overtime Settings table are activated with `eligibilityBasis: 'day'` (overtime is
  counted once per working day) and `durationAllocation: 'earliest'`. No time-of-day bands are offered, so the
  allocation cannot change an amount. The starting templates (OT 1.5, OT 2.0, OT 3.0, OT 0.0) keep these defaults.
- The hourly basis is the recorded calculation base (basic salary plus fixed monthly allowance) divided by the monthly
  hours HR enters in Overtime Settings (for example 208). The system never chooses that number; a pattern cannot be
  activated without it and a payroll item.
- The table maps to three rates, one per kind of day (working day; off and rest day; public holiday), each with the same
  marginal hour rows and per-row rounding; a blank rest/off day or PH rate uses the OT Rate
  (`lib/overtime-pattern-settings.ts`). A saved definition the table cannot express is shown read-only and kept
  byte-for-byte.
- One pattern holds many companies: the company set is chosen in Eligibility (one currency per pattern), and the
  creation company is only a hidden permission anchor. Eligibility (criteria, optional named employees, Applies from,
  priority) is kept on the draft (`overtime_pattern_version.planned_eligibility`, migration 7620) and becomes ordinary
  assignment rows on activation; named employees outrank groups and an equal-priority overlap is refused. Preview uses
  the same pure resolver as the calculation. Delete archives (refused while assignments or a Schedule Group Overtime
  Setting use the pattern) and frees the code; history is retained.
- Schedule Group Overtime Settings (`attendance_group_policy_revision`) keep precedence over assignments for their
  employees in this phase.

### Addendum — 948d1662 The Payroll Pay Item owns quantity pricing (8 December 2026; owner confirmed 10 December 2026)

Recorded from the reporter-approved plan of board item 948d1662 (Attendance > Settings > Overtime Patterns, Improve
Overtime Settings Configuration). It replaces, for patterns saved from the editor's table from now on, the 4197534a
rate table above (OT Rate, rest/off day rate, PH rate, monthly hours and the single "Paid in Payroll as" item).
**The owner should confirm this addendum**: it is taken from the approved plan text.

- The table is a list of contiguous ranges of a day's overtime minutes (whole minutes; the first starts at 0; each
  starts one minute after the previous ends; only the last may be open-ended). Each day's overtime falls into exactly
  one range (bracket, not marginal: tier mode `whole`), and that range's rounding (none, down or up to a step in
  minutes, with the existing semantics that rounding never exceeds the actual minutes) decides the payable minutes.
  The same ranges apply to every ticked day type; a day type that is not ticked is not paid by the pattern.
- Each range has a Convert unit (minutes, hours or days; days divide by the minutes in one day HR enters on the
  pattern, never chosen by the system), a Pay Item and an optional remark. The Overtime Pattern no longer prices
  money for these ranges: the calculation records an exact rational **quantity** on the overtime line
  (`attendance_overtime_line.quantity_unit/_numerator/_denominator`, migration 8910, renumbered from 8650) with an amount of zero, and the
  range's rounding is applied in the duration stage so payable minutes and the settled duration stay equal.
- **The Payroll Pay Item owns quantity pricing.** At payroll transfer the lines are grouped by employment, Pay Item
  and run; the exact quantities are summed and priced once through the Pay Item's own quantity pricing
  (`deriveIndividualTxnAmountTx`: per hour, per day, or a formula reading hours or days), and the cents are allocated
  back to the lines by largest remainder in a stable order. The existing statutory floor and caps then run unchanged.
  A Pay Item that is archived, non-payable, a deduction, priced by a formula builder, does not price the range's unit
  or does not apply to the company is refused with `mapping`, both at activation and at transfer. LLMs never take
  part in the amount.
- Activated earlier versions (the three-rate table, or any other definition) keep paying exactly as before; a saved
  draft of the earlier table is shown as ranges with its rounding kept and the unit and (unless it pays by hours)
  Pay Item to choose again. Closed payroll is not changed.
- A pattern using quantity ranges is refused (`invalid`) when selected through a Schedule Group Overtime Setting,
  because that policy owns its own duration and rounding; an owner decision is needed before that path is opened.
  **Decided on 22 December 2026** for a setting that takes its rules from Overtime Patterns: see the 94b2edd0 addendum
  below. A setting that still holds its own rules keeps refusing it.
- Permissions are unchanged: the Attendance module and company administration for the editor, and the Payroll
  financial scope at transfer.

### Addendum — b6acf424 Pay Items are chosen by Payroll Category; the unit is converted, not filtered (17 December 2026)

Recorded from the reporter-approved plan of board item b6acf424. It amends the 948d1662 addendum above.

- The range's Pay Item list is every active, payable earning Pay Item whose Payroll Category
  (`pay_component.display_category`, presentation only) is `overtime` and that applies to the pattern's companies.
  The Convert unit no longer hides an item; each option states how Payroll prices it (per hour, per day, no rate set).
  Other categories are not offered. A saved mapping to an item outside the category is kept, shown flagged, and still
  activates and posts.
- A range whose unit differs from the Pay Item's pricing unit is **converted when posted**, not refused: Payroll turns
  the recorded quantity into the Pay Item's unit with the exact recorded version's minutes in one day
  (hours = days x day minutes / 60; days = minutes / day minutes), as an exact rational with no new rounding; the Pay
  Item's own pricing rounds once, as before. Same-unit ranges post exactly the quantity they posted before. The
  recorded calculation (line unit and quantity) is unchanged. The hours in one day become required when a Minutes or
  Hours range posts to an item priced by the day (a Days range already required them).
- A Pay Item that cannot price a quantity (no rule, a fixed amount; a Formula ID item until c6abbfa9 below) may be chosen and saved, but
  activation refuses it with a named problem, and transfer still refuses it with `mapping`, so overtime is never paid
  at zero unnoticed. Already-activated versions are not re-validated.
- No Rounding has no interval: the Round To field is blank and disabled, and nothing is saved for it (unchanged
  storage; Round Up or Down without an interval remains an activation problem).
- No migration; the definition shape is unchanged. Permissions are unchanged.

### Addendum — c6abbfa9 Formula ID Pay Items receive the range's Convert Unit (17 December 2026)

Recorded from the reporter-approved plan of board item c6abbfa9 (Overtime Patterns — support Pay Items using Pay
Formula Builder, Convert Unit for payroll posting). It amends the 948d1662 and b6acf424 addenda above; it builds on
board 0f4f9b77 (Minutes as an Individual Transaction input type and Formula Builder quantity unit).

- A Pay Formula Builder (Formula ID) Pay Item can now price a range. It qualifies when it is an active, payable earning
  item with no pending input kind, its Payroll Category is `overtime`, it applies to the pattern's companies, and its
  saved formula is available to Payroll (`app.pay_formula_saved`: saved, not deleted, current evaluator and registry).
  One owner decides this for activation, the screen and posting: `overtimePayItemPricing` in
  core/overtime-pattern-pay-item.ts returns `{kind:'rate',unit:'hours'|'days'}`, `{kind:'formula_builder'}` or null.
  Rate items qualify exactly as before. The screen labels the item "calculated by formula".
- **The Convert Unit is the unit the formula receives.** A Formula ID item is posted the range's recorded quantity in
  the range's own unit (Minute as minutes, Hours as hours, Days as days), never converted; Days still use the pattern's
  hours in one day to work out the days from the minutes, as before. A formula that needs hours from minutes divides
  by 60 itself; AI-HR does not guess the conversion. Rate items keep the b6acf424 conversion unchanged.
- Each employment's Formula ID overtime for one Pay Item and one unit in a run is priced **once**, through the Formula
  Builder entry-pricing owner (`priceOvertimeFormulaQuantityTx`, packs/payroll/individual-calculation.ts), with
  `{#Input}` = the exact group quantity written to the formula language's twelve decimals (exact whenever it ends within
  them), the run's company, pay month and cycle, the pay month's end as the price date and the group's latest overtime
  date as the work date (which bounds a leaver's price). The formula's own rounding decides the cents, which are
  allocated to the dated lines by the existing largest remainder. An unavailable formula, a formula that cannot
  calculate (a zero divisor included) or a negative or unrounded amount refuses with `mapping`; a zero amount is
  allowed and the statutory floor decides it. The statutory floor and the Payroll policy caps run unchanged after
  pricing. LLMs never take part in the amount.
- Transfer takes the Pay Item catalogue reader lock (shared Access, then the shared catalogue key) first, as payroll
  generation and close take Access before the batch, because evaluating the saved formula reads under the shared Access
  lock.
- A line posted to a Formula ID item records what it posted (`posted`: unit, exact quantity, formula and revision) on the
  overtime cash line; its payslip line carries the quantity in that unit to two decimals ("90 minutes") while the whole
  priced amount is paid. Lines posted to rate items carry nothing new and stay byte-identical, so already-active
  patterns post exactly as before.
- The "no rate set" problem remains only for an item with neither an hourly or daily rate nor a usable Formula ID; its
  wording now says a Formula ID also works. The separate attendance formula-binding path
  (`readAttendanceFormulaOvertimeBindingTx`) is unchanged.
- No migration: the line evidence and payslip lines are JSON, and the unit words already exist. Permissions are
  unchanged: the formula runtime's own Payroll subject check applies when the formula is evaluated.

### Addendum — 94b2edd0 Ranges are paid under a Schedule Group, rounded once (22 December 2026)

Owner decision of 22 December 2026: "Approve paying overtime under Auto, rounded only once". It closes the question the
948d1662 addendum left open, for a Schedule Group Overtime Setting that takes its rules from Overtime Patterns (version 2,
ADR 0134). A setting that still holds its own rules (version 1) refuses a pattern with ranges as before, with the same result.

- **The order is: approved limit, minimum, maximum, range, one rounding.** The minutes left after the day's approved overtime,
  the minimum and the maximum choose exactly one range. This is the order the range calculation already has for a pattern
  assigned to an employee, so one day gives the same range and Pay Item on both paths. The range is never chosen again from
  the rounded minutes.
- **One rounding, decided per range.** A range that rounds down or up uses its own rounding, never above the minutes
  themselves, and the general Overtime Rounding of the Calculation Rules is skipped. A range with No Rounding uses the general
  Overtime Rounding, with the meaning it has under a Schedule Group: rounding up may add minutes, up to the maximum and
  the approved limit. Minutes rounded into another range stay in the range that was chosen.
- Examples. Ranges 0 to 120 (Item A) and 121 or more (Item B), 200 minutes worked, maximum 120: 120 minutes on Item A, and the
  same with 120 approved minutes and no maximum. Minimum 60, 40 minutes worked: nothing, and no range is chosen. Maximum 100
  and a range that rounds down to 30: 90 minutes; one that rounds up to 30: 100 minutes. No Rounding and a general rounding up
  to 15: 110 minutes become 120 and stay in the range that 110 chose.
- **One result.** The attendance duration owner (`finalizePolicyOvertimeDuration`) decides the range and the minutes. The
  recorded payable minutes, the quantity sent to Payroll and the Replacement Credit minutes all come from it. The pricing engine
  receives the range, checks it against its own range arithmetic and refuses a disagreement; it neither chooses nor rounds
  again. Minutes that lie in no range are refused, never paid at zero.
- Unchanged: the Pay Item prices the summed quantity once at transfer, the unit is converted with the minutes in one day of the
  pattern of that date (b6acf424), and the statutory floor, the caps, the day types and closed payroll stay as they are. No
  database change.

Evidence: `test/overtime-range-pay-94b2edd0.test.ts` (ranges, limits and rounding worked out by hand, both paths side by side) and
`test/overtime-range-pay-94b2edd0-db.test.ts` (from the clock to the payslip and to Replacement Credit).

## Options considered

| Option | Consequence |
| --- | --- |
| Extend the entire Schedule Group into a formula and assignment owner | Couples ordinary work/lateness to payment selection and makes two selectors compete. Rejected. |
| Apply another formula to final `attendance.otMinutes` and append transactions | Repeats deductions, loses source attribution and may duplicate aggregate Payroll or TOIL. Rejected. |
| Typed formula versions with one OT-stage selection and day-owned settlement | Adds lifecycle and attribution work, while preserving existing schedule/legal/financial owners. Selected. |

## Consequences and required evidence

The editor can share validation with server processing, and historical explanations can retain the actual version and source. Missing historical facts remain explicit refusals. Source attribution and controlled correction are required integration work, not deferred consequences of a storage table.

UNKNOWN until execution: production-data compatibility, restricted-owner migration rehearsal, complete historical reader coverage, final shared lock-order proof, actual cap composition and six-locale app journeys. Required verification includes every approved example/axis/section; exact financial boundaries and rounding; overlap/deduction controls; stale references/approval/grants; tenant/company/module denial; mixed legacy/formula days; actual mapped consumption with flags; retries/replacement/reversal; both cash/TOIL orders; closed runs; browser persistence/preview/activation; full financial/security gate, strict types, production build and fresh/live-baseline migration rehearsal. No runtime, test or release success is claimed by this ADR.
