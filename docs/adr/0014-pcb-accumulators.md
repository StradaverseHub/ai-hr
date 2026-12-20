# ADR-0014 — PCB accumulators: derived from payslip history, seeded by TP3 opening balances

> Decision record at its recorded date; implementation/status observations are historical. Verify current source and later amendments. [Branch/release policy](../REPOSITORY-AND-ENVIRONMENTS.md) governs operations.

Status: **Accepted** (implemented) · Date: 2026-06-11

## Context

PCB/MTD originally used the steady-state model (annual tax ÷ 12) — correct only for constant
income with no year-to-date history, and disclosed as a simplification on every batch page. The
official LHDN computerised method is accumulative: each month's MTD depends on the year's
accumulated net remuneration ∑(Y−K), EPF claimed toward the RM4,000 relief cap (K), and MTD
already paid (X), spread over the remaining months (n+1). Implementing it raises one architectural
question: **where does the accumulator state live?**

## Decision

1. **No mutable accumulator table.** The accumulators are **derived by replaying the tax year's
   prior payslips** (per employment, in pay-period order, applying the cumulative EPF relief cap)
   inside `generatePayslips`. The payslip history *is* the ledger — consistent with the
   event-sourced posture (ADR-0006): no second copy of state to drift, and a re-run derives the
   same figures.
2. **TP3 / opening balances seed the replay.** Per the spec (§E.10), a mid-year joiner's
   previous-employment figures (Form TP3) enter the formula as (Y−K), X, Z — and never appear on
   payslips or the EA. Four nullable fields on `employee_statutory_my` (`tp3_year`,
   `tp3_net_remuneration`, `tp3_epf_claimed`, `tp3_pcb_paid`, + zakat), applied **only when
   `tp3_year` matches the pay-period year**. The same fields solve **mid-year system adoption**
   (months run on a previous payroll system before migrating here).
3. **Every payslip stamps its `pcbMeta` snapshot** (∑(Y−K), K, X, n, P₁/P₂) into the statutory
   jsonb — any historical PCB figure is explainable from the row alone.
4. **Scope: per employment, not per person.** An employee concurrently employed across group
   companies (ADR-0009) accumulates separately per employment. Cross-employer PCB correctness is
   the gap ADR-0010 already flags; this ADR records that the accumulators inherit it.
   **Amended 26 November 2026 (board 4ce2c481):** the replay stays per employment and per run company, but the owner decided on 26 November 2026 ("Automatic group TP3", board item 4ce2c481) that earlier months of the same assessment year that OTHER companies of the tenant paid the same person, imported or processed, feed the current company's PCB/MTD as an automatic previous-employer opening, the role Form TP3 plays. No formula or rate changes. EA/CP8A, CP39 and Form E stay per company. A TP3 entry for the same group company is replaced, never added on top. A contributing month without a usable tax basis holds the employee with the month named. The run company's payroll administrator sees the other company's totals only, never its payslip lines (`app.payroll_group_tax_opening`, migration 7550; core/payroll-group-tax-opening.ts). The group months are folded beside the company's own months in pay-period order through the same pack fold (`foldPriorSlipIntoAccumulators`), so a transferred employee's PCB equals the single-employer equivalent; concurrent employments still accumulate separately.

The calculator (`pcbMonth`, MY pack) implements the spec verbatim — including the K₂ projection
(`min((cap − K − K₁ [− Kₜ])/n, K₁)`, truncated), additional-remuneration Steps 1–5, and the §E
rounding rules (truncate 2 dp; round MTD up to 5 sen; RM10 floor) — and is golden-tested against
the spec's Exhibit 5 worked example to the sen (Jan/Feb RM110.00, Mar RM108.20, Apr RM833.70).

## Consequences

- A first-ever batch in month *m* now means "income starts in month *m*" — correct per the spec,
  but different from the old steady-state for late-year first runs. Real onboarding mid-year must
  enter TP3/opening balances, or early-month PCB will be understated; the readable TP3 section on
  the statutory card is therefore part of payroll correctness, not an optional nicety.
- Deleting/regenerating a historical batch changes later months' derived accumulators — already
  prevented by closed-batch immutability; draft re-runs of the *current* month are safe (prior
  months only are replayed).
- TP1 optional deductions (LP₁) and zakat are captured per employee per batch (payroll inputs),
  offset per spec §E.5, stamped on each payslip, and replayed into ∑LP / Z (STATUTORY-SOURCES §1).

## Alternatives rejected

- **A mutable per-employee accumulator table** updated on each run: a second source of truth that
  drifts on regenerate/amend and needs its own repair tooling. Rejected.
- **Steady-state retained with a "variable pay" warning**: leaves bonuses, raises and mid-year
  joiners mis-deducted against the law we claim to implement. Rejected.

## Amendment, 27 November 2026: one meaning for a prior month's PCB base (board d9ded29c)

Y accumulates `bases.pcb`, the figure PCB was charged on, less the benefits other runs of the month own
(`foldPriorSlipIntoAccumulators`). Live payroll stamps that base as cash remuneration plus the month's cumulative taxable
BIK/VOLA. A month read through a saved historical tax basis (an Income Tax Correction revision or an accepted imported
payroll-history projection, ADR-0167) records its base as cash only, with the benefits beside it in `pcbNonCash`; read
as the whole base, it silently dropped those benefits from Y, from Σ(Y−K) and therefore from later PCB. From this
amendment the canonical effective-basis reader (`core/payroll-tax-basis-read.ts`, `effectiveTaxBasisPcb`) and the group
opening definer (migration 7590) read such a month's base as its saved cash base plus the cumulative taxable BIK/VOLA of
the snapshot it is read with, so each taxable benefit enters Y once, in the month and run that owns it. An imported or
reviewed month with no benefit snapshot is a known zero for the accumulated BIK/VOLA disclosure; a native slip written
before the snapshot existed stays "not recorded". No formula, rate, table, exemption limit, stored payslip, revision or
import changes; payroll that runs after the release catches up any under-deduction through the normal monthly formula.

## Amendment, 4 December 2026: Step 4 subtracts accumulated zakat, and 5-sen rounding is applied once (board 84c6bd0d)

The owner signed off both changes on 4 December 2026, after a customer compared AIHR with the LHDN PCB calculation slip for a November 2026 bonus month. AIHR deducted RM4,380.00 for the bonus; LHDN gives RM380.00. The difference is twice the RM2,000.00 of zakat paid earlier in the year.

1. **Step 4 is `MTD(C) = CS − [MTD(B) + Z]`.** Since this ADR's first implementation the engine computed `CS − MTD(B) + Z`. The 2026 specification's prose for Step 4 ("total tax − total MTD + zakat which has been paid") was read literally, but the specification's own worked example brackets it (`RM2,011.50 − [RM1,284.00 + RM0.00]`), and the LHDN slip prints `CS − [MTD(B) + Accumulated Zakat]`. MTD(B) already has Z removed through [C], so the bracket reading makes the additional MTD exactly the tax the additional remuneration adds. The old reading over-deducted 2 × Z in every month with additional remuneration and accumulated zakat, including zakat carried in by TP3 or the automatic group opening. The golden fixture's Z is zero, which is why it never failed.
2. **[C] stays at two decimals; the 5-sen round-up is applied once, to the amount deducted.** As on the LHDN slip, [C] is truncated to two decimals and carried unrounded into MTD(B) and the current-month zakat offset. The RM10 rule (§E.3) is still judged on each leg as it would be deducted, so a month with no additional remuneration and no current-month zakat deducts exactly what it did before. The reported normal leg is rounded up on its own and the additional leg takes the rest, so the two still add up to the total. The zakat `percent_of_pcb` election keeps multiplying the rounded normal MTD.

Payslips calculated from this release carry `trace.roundingVersion: 2` and `trace.mtdBeforeRounding`. Earlier payslips keep their recorded working and their notes on the PCB detail page. No issued payslip is recalculated or rewritten. Later months already take the PCB actually paid into X, and HR receives a read-only list of the affected months (`scripts/pcb-step4-affected.sql`) to decide on refunds or amendments. Implementation: `localization/my/payroll.ts` (`pcbMonth`, `zakatOffsetWorkingExact`); tests `test/pcb-step4-zakat-84c6bd0d.test.ts`.
