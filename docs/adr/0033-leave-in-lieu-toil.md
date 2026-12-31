# ADR-0033 — Leave-in-lieu (Time Off In Lieu / compensatory replacement leave)

> Decision record at its recorded date; implementation/status observations are historical. Verify current source and later amendments. [Branch/release policy](../REPOSITORY-AND-ENVIRONMENTS.md) governs operations.

- **Status:** Proposed (design only — no code; gated `TOIL_ENABLED`, off by default)
- **Date:** 2026-06-21
- **Builds on:** ADR-0011 (attendance time engine), ADR-0032 (Phase C shift rosters — `rosterVariance` `rest_worked` + day-typed `otMinutes`), ADR-0019/0025 (OT pay pack + typed pay components), ADR-0006 (domain-event substrate)
- **Pull-through:** motivates ADR-0034 (notification engine) as its first cross-module consumer

## 1. Context

Phase C made the time engine roster-aware: every worked day now carries a `dayType` (`workday` / `rest_day` / `holiday`) and `otMinutes`, and `rosterVariance` flags `rest_worked`. Today those minutes have exactly one downstream path — **`prefillOvertimeFromAttendance`**, which monetises them at the EA-1955 statutory premiums (workday 1.5×, rest-day ½/1-day + 2×, holiday +2 days' ORP + 3×) behind the First Schedule **RM4,000** eligibility gate (`localization/my/payroll.ts`, sourced in `STATUTORY-SOURCES.md`).

For a deskless, shift-based anchor (Chin Hin, ~4,500 staff working rest days and holidays), many employers prefer to **bank replacement time off** instead of paying the OT premium in cash. That is "time off in lieu" (TOIL) / compensatory leave. It is the natural second consumer of the same `otMinutes` the OT-pay path already reads.

The leave side is ready to receive it: `leaveLedger` is a signed day-denominated ledger (`balance = Σ days`), credits are plain inserts (see `core/org.ts` entitlement grant, `core/leave.ts` carry-forward), and takes debit negatively. A TOIL credit is structurally identical to a grant.

## 2. The statutory boundary (the load-bearing constraint)

**TOIL is contractual, not statutory, and it must never silently displace a statutory pay entitlement.** Sourced position:

- The EA-1955 premiums for work on a **rest day** (s.60(3)), **overtime** (s.60A, 1.5×), and **public holiday** (s.60D — 2 days' wages + 3× for OT) are statutory minimums for First-Schedule employees (wages **≤ RM4,000/month**). They cannot be contracted below.
- Substituting a **paid day off for the cash premium** is permissible **only by prior mutual agreement with the employee** ([aJobThing — compensatory leave](https://www.ajobthing.com/resources/blog/compensatory-leave-malaysia-what-employers-need-know), [aJobThing — substitute holidays vs replacement leave](https://www.ajobthing.com/resources/blog/substitute-holidays-vs-replacement-leave-malaysia)). It is not a default the employer may impose unilaterally.
- For employees **> RM4,000** (not First-Schedule), there is no statutory OT entitlement ([JustLogin — MY payroll](https://support.justlogin.com/hc/en-us/articles/51929884395673-Malaysia-Labor-and-Payroll-Common-Questions)), so rest-day/holiday/OT compensation — cash or TOIL — is **entirely contractual**.

Therefore the system's job is **not** to decide whether TOIL is lawful in a given case (that is the customer's employment-counsel call). Its job is to make the choice **explicit, agreement-gated, audited, mutually exclusive with pay, and fail-safe toward the statutory floor.** This mirrors the Phase C shift-differential discipline ("configurable/contractual, never override statute, fail-safe to the statutory path").

Concretely, three invariants the engine enforces:

1. **No double compensation.** The same worked `(employment, date, dayType)` OT is compensated as cash **xor** TOIL — never both. `prefillOvertimeFromAttendance` skips days claimed in the TOIL register; TOIL accrual refuses days already monetised in an open batch.
2. **Statutory floor is the default and is never extinguished.** For First-Schedule-eligible (≤ RM4,000) employees, cash is the default; electing TOIL raises a **compliance warning** and unused TOIL **converts to pay on expiry — it never lapses**, so the statutory value is never silently lost. For non-eligible (> RM4,000) employees, TOIL-vs-cash is a free choice and unused TOIL may lapse if policy says so.
3. **Prior agreement is explicit.** TOIL accrual is an **elected + approved** action (or a pre-accepted standing policy), recorded with an actor and a domain event — not an implicit conversion.

### Out of scope (v1, distinct concerns)
- **s.60D(1A) substitute public holiday** (moving *which calendar day* is the gazetted paid holiday) — a holiday-calendar concern, not a leave-ledger credit. Future, separate.
- **Auto-accrual without election**, **hourly-granularity TOIL** (v1 is day-denominated, fractional days allowed), and **§60C averaging** (already deferred in ADR-0032).

## 3. Decision

Add a **gated, contractual TOIL engine** that turns elected-and-approved rest-day/holiday/OT work into a `REPLACEMENT`-type leave credit, mutually exclusive with OT pay, with a statutory-safe expiry policy. Off by default (`TOIL_ENABLED`); when off the system is byte-identical to today.

### 3.1 Data model
- **`REPLACEMENT` leave type** (new MY-pack type: paid, `counting = working_days`) — TOIL is taken as a normal leave request against this type, so balance/booking reuse the whole leave stack unchanged.
- **`leaveEntryType` enum** gains `in_lieu_accrual` (the credit entry) so TOIL credits are distinguishable in the ledger from entitlement grants / carry-forward / takes (audit + reporting).
- **`toil_policy`** (one row per company, gated): `enabled`, `accrualBasis` (`hours_worked` 1:1 | `premium_equivalent` at the statutory multiplier), `expiryDays`, `onExpiry` (`convert_to_pay` | `lapse`), `allowFirstScheduleEligible` (default false ⇒ warn). RLS: company-admin write / tenant read (like `attendance_policy`).
- **`toil_accrual`** (the register, the source of truth for mutual-exclusion + expiry): `employmentId`, `workedDate`, `dayType`, `otMinutes`, `daysCredited`, `accrualBasis`, `expiresOn`, `status` (`active` | `taken` | `converted_to_pay` | `lapsed`), `policyId`, `ledgerEntryId`. RLS: `can_see / can_admin_employment` (like `roster_assignment`).

Each accrual writes **both** a `toil_accrual` row **and** a `leaveLedger { entry_type: 'in_lieu_accrual', leave_type: REPLACEMENT, days: +daysCredited, effective_on: workedDate }` credit, so the existing `leaveBalance` sum just works.

### 3.2 Accrual math
`daysCredited` from `otMinutes`:
- `hours_worked` (default, conservative): `otMinutes / scheduledMinutesPerDay` (e.g. 8h day ⇒ 480; a full rest-day shift ⇒ ~1.0 day), fractional to 2 dp.
- `premium_equivalent`: `hours_worked × statutory multiplier` for the `dayType` (rest-day/holiday richer) — banks the premium's worth of time. Configurable; not the default.

### 3.3 Workflow (reuses existing substrates)
- **Source:** Phase C `rosterVariance.rest_worked` + attendance `otMinutes` by `dayType`.
- **Elect:** employee or manager elects TOIL for an eligible worked day → **approval** (reuses `assertCanDecide` + the approvals inbox) = the explicit prior agreement. On approve: write `toil_accrual` + ledger credit + `toil.accrued` event.
- **Take:** a normal leave request against `REPLACEMENT` (debits the ledger; marks the consumed accrual `taken`).
- **Expire:** a scheduled sweep flips `active` accruals past `expiresOn` to `converted_to_pay` (emits a payroll input/typed component at ORP) or `lapsed`, per policy — **convert is forced for First-Schedule-eligible employees regardless of policy.** This sweep is where the **job scheduler + notification engine (ADR-0034)** are first needed (expiry-approaching + converted alerts); v1 ships a manual admin "run expiry" action, with the cron pull-through tracked as 33-7.
- **Mutual exclusion:** `prefillOvertimeFromAttendance` excludes `(employment, date)` present in `toil_accrual (status != lapsed)`; accrual refuses a day already monetised in an open batch.

### 3.4 Gating & substrate
- `TOIL_ENABLED` env flag (default off ⇒ no schema reads, no leave type seeded behaviour change, byte-identical). Mirrors `TYPED_PAY_COMPONENTS_ENABLED` / Phase C discipline.
- Every state change appends a `DomainEvent` (`toil.accrued`, `toil.expired`, `toil.converted`; takes ride on `leave.requested`/`leave.decided`).

## 4. Slice plan
- **33-1** — this ADR.
- **33-2** — schema: `toil_policy` + `toil_accrual` + `REPLACEMENT` leave type + `leaveEntryType += in_lieu_accrual`; migration + RLS (gated, backfill-safe). No behaviour when flag off.
- **33-3** — core `core/toil.ts`: `setToilPolicy`, `accrueToil` (election+approve, eligibility/compliance guard, ledger credit + register row + events), and the OT-pay mutual-exclusion guard in `core/payroll.ts`. Gated.
- **33-4** — expiry: `runToilExpiry` (convert-to-pay | lapse; forced convert for eligible) as a manual admin action; cron pull-through flagged for ADR-0034.
- **33-5** — UI: elect-TOIL from the roster-variance / attendance surface; `REPLACEMENT` balance on `/me`; `toil_policy` admin page; i18n ×6.
- **33-6** — tests: accrual math (1:1 + premium), mutual exclusion vs OT pay, eligible-employee forced convert-on-expiry, gated no-op; browser-verify.
- **33-7 → ADR-0034** — notification engine consumes TOIL events (accrued / expiring / converted) over in-app + email + WhatsApp.

## 5. Consequences
- **Positive:** closes the attendance→leave loop with the highest synergy on the board; a real deskless need; safe-by-construction against the statutory floor; reuses leave ledger + approvals + events wholesale; gives ADR-0034 a concrete driver.
- **Negative / risks:** TOIL's lawfulness for First-Schedule employees is genuinely contested — mitigated by warn + forced-convert-on-expiry + counsel deferral, never an assertion by the system. Mutual-exclusion with OT pay adds a cross-check both code paths must honour (covered by 33-6). `premium_equivalent` accrual interacts with ORP and is opt-in, not default.
- **Reversible:** flag-gated; off ⇒ byte-identical; the register is additive.

## 6. Resolved — `allowFirstScheduleEligible` is a per-company toggle (decision 2026-06-21)
The customer asked for **both paths, switchable**, rather than a hard-coded stance. So `toil_policy.allowFirstScheduleEligible` is an admin-facing per-company toggle:

- **OFF (default):** First-Schedule-eligible (≤ RM4,000) staff **cannot elect TOIL** — statutory cash OT only; `accrueToil` refuses with a clear reason. Employees > RM4,000 are always eligible.
- **ON:** ≤ RM4,000 staff **may elect TOIL**, but the statutory-floor protections stay welded on — a compliance warning is surfaced at election, and unused TOIL **force-converts to pay on expiry, never lapses** (regardless of `onExpiry`). Employees > RM4,000: free choice, lapse permitted.

The toggle governs *eligibility to elect* only; it never disables the floor protections (no-double-pay, forced-convert-for-eligible, explicit agreement). This keeps the conservative posture as the default while letting a customer whose counsel permits it opt in per company.

## 7. Addendum — RL Control & Validation Engine (migration `0113`)
A follow-up sprint hardened replacement-leave validation and closed the consumption/year-end gaps. Decisions recorded:

- **(a) Consumption now decrements `toil_accrual` (the register is authoritative).** Approving a `REPLACEMENT` leave request calls `consumeReplacementLeaveTx` (in `core/toil.ts`, wired into `finalizeLeaveApproval`), allocating the consumed days FIFO by `expiresOn` then `workedDate` over `status='active'` rows. **Partial consumption is modelled with a signed per-accrual `days_taken numeric(6,2)` tally, not by splitting rows** — an accrual flips to `'taken'` (and records `takenByRequestId`, finally written) only when `days_taken >= days_credited`. The active bucket = `Σ(days_credited − days_taken)` over `status='active'`. This preserves the one-row-per-worked-day unique index and the payroll join. A positive ledger balance with no active rows (legacy/ghost credit) allocates what exists and logs `toil.consumption.shortfall` instead of throwing — the `finalizeLeaveApproval` balance check already gates the request. Each affected accrual appends `toil.consumed`.

- **(b) RL restricted to `rest_day` / `holiday`.** `accrueToilTx` rejects a plain `workday` with `ToilNotEligibleError` ("only RL for Rest Day/PH"); the existing `!dayType || otMinutes<=0` guard is the "block if no eligible attendance" requirement. `attendance.dayType` is the approved value (a correction amends it only via `decideAttendanceCorrection`), so no new approval concept was needed.

- **(c) `autoAccrueOnApproval` — opt-in, default false.** This reverses the v1 "auto-accrual without election: out of scope" line *as an opt-in only*. It is triggered **solely** by `decideAttendanceCorrection` (the only reviewed-decision attendance path) — **never `checkOut`** (an employee self-punch with no `assertCanDecide`, which would self-grant). `accrueToil`'s body was refactored into `accrueToilTx(tx, ctx, { …, requireDecideAuth })`: the manual election passes `requireDecideAuth:true` (runs `assertCanDecide`); the auto path passes `false` because the correction approver already passed `assertCanDecide` inside `decideAttendanceCorrection` (re-checking on the SYSTEM-less ctx would hard-throw). Auto-accrual swallows `ToilNotEligibleError`/`ToilAlreadyAccruedError`/`ToilNoOvertimeError`/`ToilDisabledError` so it never blocks an approval, and tags `payload.viaAutoApproval`. **Acknowledged limitation:** a plain rest-day worked via check-in/out (no dispute → no correction) has no approval event to hook, so it still requires the manual roster election. A deliberate v1 boundary.

- **(d) Active/expired/taken split sourced from the register.** `replacementLeaveLedger(ctx, employmentId)` and the company-scoped `replacementLeaveSummary` read `toil_accrual`: `active = Σ(days_credited − days_taken)` (status active), `taken = Σ days_taken`, `expired = lapsed`, `convertedToPay = converted_to_pay`. Tests assert reconciliation to the netted `leaveBalances` REPLACEMENT figure.

- **(e) Year-end rollover = expire-unless-configured.** `closeReplacementLeaveYear(ctx, { asOf })` (gated; kept OUT of `openLeaveYear`, matching the earned-leave precedent) sweeps `status='active'` rows whose **frozen** `carry_forward_at_year_end` is false, debiting only the **remaining** `days_credited − days_taken` (so the net REPLACEMENT ledger reaches exactly 0 — no double-debit of spent days). The boundary is **not** a calendar constant: `asOf` is the close date for `calendar` tenants; for `anniversary` tenants each employment's boundary is computed from `earnedCycleStart`. `carry_forward_at_year_end` is **frozen onto each accrual at accrual time** (mirroring `expiry_action`'s 0077 freeze), so a mid-year policy flip cannot retroactively change a banked entitlement's fate. The shared `expireAccrualsTx` executor is reused by both `runToilExpiry` and the close pass (only their SELECT differs), avoiding a drifting copy of the convert/lapse/event logic.

- **(f) Convert-to-pay ORP valued at close-run wages, with `asOf` noted, no auto-disbursement.** `expireAccrualsTx` values convert-to-pay from current wages; the `toil.converted` payload carries `asOf` + a `valuationNote` so the admin reconciles against the correct pay period (the final-pay discipline — the ORP-owed *event* is the system of record, nothing is silently paid).

- **(g) Payroll predicate for `converted_to_pay`.** The OT-cash prefill keeps excluding any day with a `status <> 'lapsed'` accrual, so a `converted_to_pay` day stays excluded — the ORP-owed event is the payout instruction, not a second cash OT. A test asserts the convert path produces exactly one owed signal and the prefill does not also pay cash. (If product later wants converted days to fall back to cash prefill, change the predicate to `status not in ('lapsed','converted_to_pay')` — the explicit decision point.)

- **(h) Coordination with `runToilExpiry` + idempotency.** `closeReplacementLeaveYear` must run **before** `openLeaveYear` for a boundary. Idempotency goes **beyond "no active rows left"**: a `replacement-leave-year.closed` marker event (matched on `payload->>'asOf'`) makes a re-fire — or a race against `runToilExpiry` — a true no-op. One summary marker is appended; per-accrual `toil.converted`/`toil.lapsed` rows are the audit (mirrors `leave-year.opened`).

- **(i) Cron deliberately deferred.** Year-end close is a supervised admin button on `/admin/toil` next to "Run expiry" (`closeReplacementLeaveYearAction`). No `scripts/`, `package.json` script, or crontab — ADR-0033 already deferred cron to 33-7, and a once-a-year supervised click is safer for an action with ORP-money implications.

- **i18n:** the new admin strings (the two toggles, the active/expired/taken panel, the close button + banners) are added to all 6 locales. Service-thrown errors keep their existing surface (the elect button maps the message); `ToilNotEligibleError` reuses the established pattern.

## 8. Addendum — TOIL OT-floor guard + safer First-Schedule default (Phase-B #14, 2026-06-28, migration `0123`)

A hardening pass on the *already-gated* TOIL path (not a new feature). The §2 statutory boundary is restated as the invariant: for a **First-Schedule** employee (wages ≤ the pack's OT wage ceiling, RM4,000) the EA s.60(3) rest-day / s.60D(3) holiday / s.60A overtime cash premiums are **non-waivable minimums**; substituting paid time-off for that cash is lawful **only by prior mutual agreement**, never a unilateral default (EA s.19 — wages within 7 days of period end). The §6 per-company `allowFirstScheduleEligible` toggle, on its own, risked becoming exactly such an imposed default. Three decisions close that gap; **employees > RM4,000 (non-First-Schedule) are entirely unaffected** — their rest-day/holiday/OT comp is contractual.

- **(a) Safer default — per-election consent, not just the company toggle.** `accrueToilTx` now blocks a First-Schedule-eligible accrual unless the company toggle is **on** *and* an explicit per-election `firstScheduleConsent` is supplied. Without consent it throws the new `ToilFirstScheduleConsentRequiredError` (a subtype of `ToilNotEligibleError`, so existing not-eligible handling — auto-accrual swallowing, the elect-button surface — keeps working, while the roster action detects it specifically and prompts the user to record the employee's agreement before retrying). The consent is **frozen onto the accrual** in a new additive/nullable `toil_accrual.first_schedule_consent boolean` (`true` for an eligible election; `NULL` for > ceiling staff, who need no statutory-floor substitution agreement, or a legacy row). Auto-accrual (`autoAccrueOnApproval`) therefore never silently banks a First-Schedule credit — the consent refusal is among the swallowed eligibility refusals, so an attendance-correction approval falls back to cash, never an unconsented TOIL.

- **(b) Exact-quantum convert-to-pay.** `expireAccrualsTx` previously valued every convert-to-pay at the generic `remaining_days × (wages/26)` (ORP × banked-days). For a **First-Schedule** employee that under/over-pays the statutory entitlement — most visibly under `premium_equivalent` banking, where a full normal-hours rest day banks **2 days** but the s.60(3)(b) cash is **1 day's ORP**. The sweep now reconciles a First-Schedule convert to the **exact s.60(3)/s.60D(3) cash for the original worked day-type**, reusing `localization/my/payroll.ts` `overtimePay` (the same engine the OT-pay prefill uses) keyed by the accrual's frozen `dayType` + `otMinutes`. Above the ceiling the generic ORP × banked-days basis is preserved (contractual, no statutory floor). The `toil.converted` event records `valuationBasis` (`statutory_exact` | `generic_orp`) + `dayType` alongside the existing `valuationNote`; valuation stays at close-run wages with `asOf` noted (no auto-disbursement — the owed-ORP event is still the system of record).

- **(c) premium_equivalent warning for First-Schedule.** `premium_equivalent` uplifts banked time by the day-type multiplier, which does **not** reproduce the s.60(3) ½/1-day split-rule cash. So: `accrueToilTx` returns a `premiumEquivalentWarning` (and stamps `premiumEquivalentWarning:true` on `toil.accrued`) when a First-Schedule employee banks under that basis; `setToilPolicy` returns the same warning at save time when `accrualBasis='premium_equivalent'` **and** `allowFirstScheduleEligible` are both set (surfaced as a `?warning=` banner on `/admin/toil`). Not a hard block — the feature is consent-gated — but the divergence-from-statutory-cash risk is made visible. The convert-to-pay path in (b) still pays the exact statutory figure, so the banked-credit display and the cash owed can differ; the warning explains why.

- **Tests (red-first):** `test/toil-floor-guard.test.ts` — First-Schedule accrual blocked without consent (toggle on); allowed with consent; > RM4,000 unaffected; a `premium_equivalent`-banked First-Schedule rest day converts to exactly 1 day's ORP (`115.38` at RM3,000), not 2×; a > RM4,000 employee still converts at the generic basis; the accrual + policy-save warnings fire only for the First-Schedule + premium_equivalent combination. The pre-existing TOIL tests that elected a First-Schedule employee under the toggle were updated to pass `firstScheduleConsent:true` (the stricter, correct contract).

- **Migration:** `0123_toil_first_schedule_consent.sql` — additive, nullable, backfill-safe; covered by the existing `toil_accrual` RLS policies and `ai_hr_app` grants by inheritance (a column add needs no new policy/grant). Journal appended.

- **i18n:** one new roster string (`bankInLieuConsentPrompt`, the consent confirmation) added to all 6 locales. The new service warnings/errors reuse the established surfacing (the elect button maps the message; the policy-save banner reads `?warning=`).

## 9. Addendum — one place for the credit rules, on the screen and in the approval (board 75bdb706 and 29246f3d, 22 December 2026)

- **(a) Where the policy is edited.** The per-company policy form is **Leave > Settings > Replacement Credit Configuration** (`/admin/leave-config/leave-credit/rules`, the address it already had). Leave > HR > Replacement Credit is the list of credits. The Settings card is hidden without the `toil` module by the same check the sidebar uses; the page and `setToilPolicy` refuse on their own.
- **(b) Two expiry counts, one box.** The form shows the count of the chosen unit. The other count is posted from a hidden input exactly as stored, because the form is absolute-set. `resolveExpiry` remains the only reader of the unit and the two counts, and a credit's `expires_on` is still frozen when it is granted.
- **(c) One source for the tiers.** `extendedHoursPolicyForCompanyTx` (`core/toil.ts`) is the only read of the half-day, full-day, break and grace figures. The request form's credit per row, its total, the rule sentence under the total, the submission and the approval all use what it returns, through `leaveCreditWindowCredit`. A future Replacement Leave configuration replaces that one function; the form, the approval and this sentence follow it.

## 10. Addendum — an employee's request takes its times from attendance (board 29246f3d Point 2, 22 December 2026)

**This narrows the r353 / cbfa8b0b decision** that the window an employee types is the claim. It holds now only where a person who decides the credit types it: HR's Add Replacement Credit. An employee's own request reads its window from attendance and has nothing to type. The reason r353 gave (an attendance row is routinely missing or wrong, and a silent "no credit" is worse than asking a human) is met another way: the date is refused in words, and the correction is made in Attendance, where it is approved and recorded.

Owner decisions of 22 December 2026:

- **D4, "Correct attendance first".** A date with no clock-in or no clock-out cannot be claimed until an attendance correction is approved. The refusal names every such date and applies to the whole request.
- **D5.** HR's Add Replacement Credit keeps its typed times, with the attendance record shown beside them. The approver-only check described in `lib/extended-hours.ts` still applies there.
- **D6.** On an ordinary working day the window starts at the scheduled shift end.

What follows from them:

- **(a) One window.** `attendanceClaimWindow` (`lib/extended-hours.ts`) is the only place a day's clocks become a claim: clock-in to clock-out on a rest day, off day or public holiday; shift end to clock-out on an ordinary working day, or clock-in to clock-out for someone who only clocked in after the shift had ended. Without an assigned shift the company's standard end of work is the shift end. A working day with no end at all (a full flexi shift) is refused, and HR can add the credit. Someone who left before the shift ended has an empty window: clocks are placed on the shift's own timeline first, so an end before the start is not read as the next day.
- **(b) The server derives it; the read-only cells are not the control.** Submission, the approver's queue and the approval each read attendance through the same function (`attendanceLineTx`, `core/replacement-request.ts`). The web action does not read a posted start or end, and the service ignores times, days and hours handed to it by any other caller, the phone included.
- **(c) Corrected before the approval, the credit follows; after it, nothing moves.** The approval reads attendance again, banks what it shows and stores that on the line. If a clock has since been cleared, the day's kind has changed or too little time is left, the approval is refused and the request stays pending. A banked credit is never recalculated from a later correction.
- **(d) A request sent before the change keeps its typed times through its approval.** Every request sent after it appends `replacement-leave-request.times-from-attendance` in the transaction that writes the request; the approval looks for that event. The two are never told apart by a date. The marker is an event of its own because `replacement-leave-request.submitted` allows no extra key (migration 0622), and no migration was needed.
- **(e) Overtime Patterns still set the ceiling.** On a day whose overtime is worked out by the new patterns, clocked hours over the proven overtime are credited at the proven overtime. A typed claim over it is refused, because its author can lower it; an attendance window has no author to ask.

`scripts/report-replacement-credit-attendance-times-29246f3d.ts` is the read-only before/after for HR to sign off before release.

## 11. Addendum: no carry forward (26 December 2026, board 29246f3d revision 3)

Section 7 (e) described a company choice. It is gone: a credit granted from this release on is always frozen with
`carry_forward_at_year_end = true` and ends on its own expiry date only. The year-end close stays for the credits that were
granted with the flag off. See `docs/adr/2026-12-23-replacement-credit-configuration.md`, the addendum of the same day.

## 12. Addendum: HR enters the credited days (board 08baa4ba, 30 December 2026)

**This supersedes section 10, D5.** HR's Add Replacement Credit no longer turns typed times into a credit: HR types the number of
days for each date, and attendance is shown beside it for reference. `replacementCreditDaysFrom()` (`core/leave-credit-declared.ts`)
is the one place that says which of the two HR gets, for the page, the save and the assistant. It answers with the typed times unless
an operator lists the customer in the server setting `AIHR_REPLACEMENT_CREDIT_HR_DAYS_TENANTS`: staging only (owner, 31 December 2026)
until the owner decides about production after the employment-law review, and not on a screen, because HR could then switch it on before.

- **(a) The days are HR's.** Half a day at a time, from 0.5 to 31 for one date. They travel as the text HR typed and are taken as they
  are or refused (`creditedDaysFrom`), never rounded, filled in or changed. More than one day is allowed, with a note on the row.
- **(b) Attendance decides nothing.** No attendance, one clock time missing and attendance that cannot be read are said on the row, each
  in its own words, and stop nothing. The credit's event says when attendance could not be read.
- **(c) What still refuses.** Everything that is not about attendance: the HR role, one's own record, the company's switch, service
  dates, a future date, the roster's day type, a date that is credited, claimed or requested already, First Schedule consent, a missing
  salary, and an ordinary working day where the company credits none. The hour steps and the hours after a shift no longer apply.
- **(d) The credit takes the place of that date's overtime pay, whatever its size.** It is refused when that overtime is reserved for
  pay, and when payroll for the month has started and the date has overtime or its overtime is not known.
- **(e) It reserves no overtime.** A reservation (`overtime_source_settlement`) takes the calculation's own minutes, and the database
  refuses more than the calculation proved, so HR's days cannot be written as one. The credit itself bars the pay: payroll leaves out a
  day with a live credit, the transfer refuses it, and the database refuses to reserve it for pay (0551).
- **(f) `ot_minutes` is days × 480 and is not time worked.** The column must hold minutes. The event says so (`hrGrant.declaredDays`,
  `conversionRule.days = 'declared'`), and `daysEnteredByHr` (`db/toil-accrual-sql.ts`) is how a reader tells. Details and My Leave show
  days and "Entered by HR", never hours. Declared days do not come from a conversion table.
- **(g) A day HR entered days for does not hold a payroll run.** A day whose overtime cannot be worked out holds the run for a person to
  correct. With such a credit it pays no overtime and its attendance cannot be corrected, so holding the run would leave nothing to do.
  A day with any other credit holds the run as it did.

Credits given before this stay as they are, and so do these when the setting is taken away: every reader understands both kinds. An employee's own request is unchanged: its times
come from attendance (section 10).
