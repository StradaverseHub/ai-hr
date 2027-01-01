import { manualEpfPercentageRates } from './epf-election';
import type { EpfRateRounding } from './epf-rounding';
import type { SocsoCategoryBasisV1, SocsoEisResidencyV1 } from './socso-category';
import {type SavedTaxCircumstance,readSavedTaxCircumstance} from './tax-circumstance';
import { readPcbNonCash, type NonCashAmounts } from '../noncash-benefits';
import { bandFrom, belowFirstBand } from '../contribution-band';
/**
 * Malaysia statutory payroll calculators (MY localization pack, ADR-0008).
 *
 * Figures come from localization/my/statutory-tables.ts (each sourced + dated + verify-flagged).
 * Provenance and the human sign-off checklist: docs/architecture/STATUTORY-SOURCES.md.
 *
 * Accuracy posture:
 *  - PCB/MTD  — the FULL official LHDN 2026 computerised method for a RESIDENT employee, with
 *               prior-month accumulators (∑(Y−K), K, X) and the (n+1) spread, incl. additional
 *               remuneration Steps 1–5 and the §E rounding rules (truncate 2dp, 5-sen round-up,
 *               RM10 floor). Verified against the spec's Exhibit 5 worked example (Jan–Apr).
 *               TP1 deductions (LP₁) and zakat are captured per employee per batch and
 *               accumulate into ∑LP / Z through the payslip replay.
 *  - EPF      — statutory % with round-up to the next ringgit (Third Schedule convention; exact
 *               RM20 low-wage banding still flagged — KWSP PDF pending, see sources doc).
 *  - SOCSO    — exact Act 4 schedule amounts, verified to the RM6,000 ceiling (2026.1).
 *  - EIS      — exact Act 800 Second Schedule amounts, verified to the RM6,000 ceiling (2026.1).
 */
import {
  builtInPcbFor,
  DEFAULT_MY_STATUTORY,
  EPF_NO_CONTRIB_AGE,
  EPF_SCHEDULE_MAX,
  EPF_SENIOR_AGE,
  MY_EPF_THIRD_SCHEDULE_PART_A,
  MY_EPF_THIRD_SCHEDULE_PART_E,
  MY_HRDF,
  MY_PCB_INCENTIVE,
  MY_OT_WAGE_CEILING,
  type ContribBand,
  type SocsoBand,
  type HrdfStatus,
  type PcbBand,
  type StatutoryRuleset,
  type TaxCategory,
} from './statutory-tables';
// 04b88724 — the ONE child-relief derivation (the count, the money and the working). Kept in its own
// db-free leaf because the Identification & Tax card calls the same function through the CLIENT seam, and
// this module must not be dragged into a browser bundle to make that possible.
import { ChildReliefConfigurationError } from '../child-qualification';
import { assertChildReliefConfigurationMY, childReliefAllowed, childReliefFor, childReliefPrices } from './child-relief';

const round2 = (n: number) => Math.round(n * 100) / 100;
/** Round a contribution up to the next whole ringgit (KWSP Third Schedule convention). */
const ceilRinggit = (n: number) => Math.ceil(n);

/** A malformed ruleset reached a calculator (e.g. an empty band table). Named so the payroll kernel's
 *  transaction can identify a malformed-ruleset abort and roll the batch back (ADR-0020 §7). */
export class StatutoryRulesetMalformedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StatutoryRulesetMalformedError';
  }
}

export type PcbCalculationScheme = 'resident' | 'non_resident' | 'rep' | 'knowledge_worker' | 'c_suite' | 'custom_fixed' | 'custom_rate';
/** ADR 0183 — the `pcbMeta` stamp of a custom PCB payslip: the method, the number HR saved, and the remuneration. */
export type CustomPcbMeta = {
  calculationScheme: 'custom_fixed' | 'custom_rate';
  customPcb: { amount: number } | { rate: number };
  trace: { remuneration: number; additional: number; amount: number } | { remuneration: number; additional: number; rate: number };
  taxCircumstance?: SavedTaxCircumstance;
  taxSelectionId?: string;
  taxSelectionVersion?: number;
  taxSelectionSource?: 'income_tax_resident';
};
/** Resolve the explicit HR declaration; legacy residency is consulted only when no scheme is saved. */
export function resolvePcbCalculationScheme(value: string | null | undefined, resident = true): PcbCalculationScheme {
  const scheme = value ?? (resident ? 'resident' : 'non_resident');
  if (!['resident', 'non_resident', 'rep', 'knowledge_worker', 'c_suite', 'custom_fixed', 'custom_rate'].includes(scheme)) {
    throw new StatutoryRulesetMalformedError('Unknown PCB calculation scheme');
  }
  return scheme as PcbCalculationScheme;
}

export type TaxProfile = {
  category?: TaxCategory;
  children?: number;
  /** d64d0df4 — the employee is a registered disabled individual (OKU), which entitles them to a FURTHER
   *  annual deduction on top of D. Undefined/false ⇒ exactly today's projection of P, so every employee
   *  who has not been flagged computes byte-identically. */
  disabled?: boolean;
  /** d64d0df4 — the employee's SPOUSE is a registered disabled individual (OKU), which entitles the
   *  employee to a FURTHER annual deduction on top of the spouse deduction. Like the spouse deduction
   *  itself this is claimable ONLY by category 2 (married, spouse not working); for categories 1 and 3
   *  it is stored and displayed but adds nothing. Undefined/false ⇒ exactly today's projection of P. */
  disabledSpouse?: boolean;
  /** d64d0df4 — the TOTAL child deduction in RM, already worked out category by category (and halved
   *  for any child recorded at the 50% share) by the caller. Supplied ONLY for an employee in
   *  'auto_table' child-relief mode. When supplied it REPLACES `children × perChild` in the relief sum;
   *  when absent (every 'manual' and 'auto' employee) the arithmetic below is untouched to the cent. */
  childReliefAmount?: number;
  /** Exact C supplied by the same country owner as the child relief amount. */
  childReliefCount?: number;
  /** Forward-only evidence from the same country-pack derivation used by payroll. */
  childWorking?: {
    mode: 'auto_table' | 'manual';
    table: Record<string, { full?: unknown; half?: unknown } | undefined> | null;
    rows: Array<{ category: string; sharePercent: number; children: number; units: number; amountRM: number }>;
    headCount: number;
    categoryUnits: Record<string, number>;
  };
};

/**
 * Per-employee EPF contribution mode (Wave 2B, statutory-aligned). The only above-statutory
 * mechanism KWSP recognises is i-Topup (Form 17A/18A (AHL)) — a RATE election, never a fixed RM
 * amount — and it can only raise the rate, never lower it below the Third Schedule (EPF Act s.43).
 *  - 'auto'             — statutory rates both sides (default).
 *  - 'voluntary_excess' — i-Topup: an elected rate AT OR ABOVE statutory, per side. A null elected
 *                         rate on a side keeps that side statutory (this is the "semi-auto" case).
 *  - 'exempt'           — no contribution, for legitimately-exempt employees ONLY (never a way to
 *                         drop a mandatory employee below the floor).
 *  - 'manual_amount'     — item 70b14723: an exact RINGGIT FIGURE per side, typed on the employee's own
 *                         record and used by every Process and Reprocess. A null side is NOT a zero: it
 *                         keeps that side on the rule this function would otherwise apply, which is the
 *                         same "a blank side stays statutory" rule the elected rates follow. That is what
 *                         makes the ticket's three categories — employee only, employer only, both — the
 *                         three combinations of two nullable amounts rather than three modes.
 *
 * ⚠️ 'manual_amount' REVERSES A DEFERRAL, TWICE MADE. ADR-0035 §4 and ADR-0046 both refused it, and
 * ADR-0046's words were "no KWSP fixed-amount election". RETIRED, NOT DELETED, and the reasoning is in
 * docs/adr/0087-epf-manual-amount-categories.md: the old claim is true of what KWSP's FORMS offer and
 * false as a statement about what a lawful contribution can be. docs/architecture/STATUTORY-SOURCES.md §2
 * records the case, in its own words: "pre-1998 legacy (5.5% / 6-6.5%) is NOT auto-applied (rare - flag if
 * any such grandfathered member exists)". Those legacy figures ARE rates, and the rate election still cannot
 * carry them: `voluntary_excess` is max(elected, statutory) by design, so i-Topup can only RAISE. No table
 * produces 5.5% and no election expresses it. So this mode does NOT floor at statutory; it is the one EPF
 * mode that can go down, and it is the only affordance the system has for that member.
 */
/** 5e204d56: manual_percentage is an explicit operator election, 0–100% on both sides (1058ced1),
 * independent of schedule floors and age/citizenship branches. Legacy modes retain their behavior.
 *
 * b6dbadc5: 'topup_percentage' is Top-up (existing percentage election) as an ADDITIVE top-up: each stored
 * rate is an INCREMENT added to the statutory rate of whichever rule applies that month (Part A with its
 * wage-banded employer rate, Part E, the non-citizen flat rate), so the statutory minimum is always kept
 * and the top-up never replaces it. A null side adds nothing. The combined rate is capped at 100%
 * (`resolveEpfElection` refuses more at save time; `topupRate` clamps defensively). `voluntary_excess`
 * keeps its total-rate max(elected, statutory) meaning for legacy rows with an employer election. */
export type EpfMode = 'auto' | 'voluntary_excess' | 'exempt' | 'manual_amount' | 'manual_percentage' | 'topup_percentage';
export type EpfElection = {
  mode: EpfMode;
  employeeRate?: number | null;
  employerRate?: number | null;
  /** Item 70b14723 — the typed monthly employee share in RM. Read ONLY when `mode === 'manual_amount'`;
   *  null ⇒ that side keeps the rule. */
  employeeAmount?: number | null;
  /** Item 70b14723 — the typed monthly employer share in RM. Same reading as `employeeAmount`. */
  employerAmount?: number | null;
  /** Board e742b5d2 — the company's EPF Contribution Rounding Method (company_statutory_my.epf_rate_rounding).
   *  Read ONLY where a share comes from an entered percentage: Manual (by percentage) both sides, Top-up any
   *  side with a top-up rate, Semi-Auto the employee side, and an unconverted legacy voluntary_excess side
   *  with an elected rate. Auto (statutory), Exempt and Manual amount never read it. Undefined/null ⇒ 'table'.
   *  See `epfElectedWageCents` and the ADR-0158 addendum (2026-11-30). */
  rounding?: EpfRateRounding | null;
};

// Board e742b5d2 — Round by Table ('table') or Round to Next Ringgit ('next_ringgit'); see ./epf-rounding.
export type { EpfRateRounding } from './epf-rounding';

/** The rounding method an election is charged under. Anything but an explicit 'next_ringgit' is the table. */
function epfElectedRounding(election?: EpfElection): EpfRateRounding {
  return election?.rounding === 'next_ringgit' ? 'next_ringgit' : 'table';
}

/** The KWSP wage step for a month's wage in integer cents: RM20 up to RM5,000, RM100 up to RM20,000, RM1 above. */
function epfWageIncrement(cents: number): 20 | 100 | 1 {
  return cents <= 500000 ? 20 : cents <= 2000000 ? 100 : 1;
}

/**
 * Board e742b5d2 — THE ONE PLACE THE ROUNDING METHOD DECIDES WHICH WAGE AN ENTERED PERCENTAGE IS APPLIED TO.
 * 'table' returns the wage rounded UP to its KWSP step (the band ceiling); 'next_ringgit' returns the actual
 * wage unchanged. Integer cents in and out, so the step is exact. The contribution itself is then always
 * rounded up to the next RM1 by the caller; the setting never rounds the salary or the EPF wage itself.
 */
function epfElectedWageCents(actualCents: number, rounding: EpfRateRounding): number {
  if (rounding === 'next_ringgit') return actualCents;
  const step = epfWageIncrement(actualCents) * 100;
  const rounded = Math.ceil(actualCents / step) * step;
  if (!Number.isSafeInteger(rounded)) throw new Error('EPF percentage wage exceeds supported precision.');
  return rounded;
}

/**
 * ══ ITEM 70b14723 — THE TYPED AMOUNT, SUBSTITUTED PER SIDE. THE ONE PLACE IT HAPPENS. ══
 *
 * Applied INSIDE the EPF computation, on the figures the rule produced, and NOT after the kernel has
 * composed a payslip from them. Three consequences follow from the placement alone, and only the first is
 * obvious:
 *
 *  1. A MONTHLY AMOUNT IS CHARGED ONCE ACROSS A REGULAR + BONUS PAIR. `deltaStat` (core/payroll.ts) takes
 *     the month WITH and WITHOUT this run's additional remuneration. For a constant M both sides are M, so
 *     an additional run charges `max(0, M − M) = 0` and a restating regular run charges `M − 0 = M`. Any
 *     order, charged once, with no `isAdditionalRun` special case anywhere. Applying it after `stCore`
 *     instead would slap the whole monthly amount onto the bonus run too — the mis-application ADR-0046
 *     predicted, and the reason that objection is answered by WHERE this sits rather than by an exception.
 *  2. K₁ + Kₜ STILL EQUALS THE EMPLOYEE EPF, EXACTLY. Kₜ is not a rate times a bonus (ADR-0046's other
 *     objection): `epfContribution` defines it as the month's lookup MINUS the same lookup on the normal
 *     wage alone. Both are M here, through the SAME function, so Kₜ = 0 by construction and K₁ = M.
 *  3. SAME-MONTH PCB IS COMPUTED ON THE REAL EPF. `statutory()` hands `pcbMonth` the employee EPF as the
 *     relief leg. After-the-fact substitution would leave month N's PCB on the schedule figure while month
 *     N+1's accumulator replay folded the typed one, and would make the PCB 2(II) cross-employer report
 *     (localization/my/reports.ts) manufacture a divergence against the filed PCB.
 *
 * NO ROUND-UP TO THE RINGGIT. Every computed EPF figure here is `ceilRinggit`'d because the KWSP Third
 * Schedule prescribes it; a typed figure is not a schedule reading, and rounding somebody's 500.50 up to
 * 501 would silently file a number they did not type. `Math.max(0, …)` is defence only — `resolveEpfElection`
 * refuses a negative at SAVE time, which is where it has to be refused because
 * `lib/kwsp-borang-a-file.ts`'s `cents()` only throws on one when the submission file is being written.
 *
 * NO STATUTORY FLOOR, DELIBERATELY. See the note on `EpfMode` above and the ADR.
 */
function manualEpfSide(election: EpfElection | undefined, side: 'employeeAmount' | 'employerAmount'): number | null {
  if ((election?.mode ?? 'auto') !== 'manual_amount') return null;
  const v = election?.[side];
  if (v == null || Number.isNaN(Number(v))) return null;
  return Math.max(0, round2(Number(v)));
}

/** b6dbadc5 — the additive top-up on one side: statutory + increment, capped at 100%. A null or non-finite
 *  increment adds nothing (the side stays statutory). */
function topupRate(statutory: number, increment: number | null | undefined): number {
  const add = increment == null || !Number.isFinite(Number(increment)) ? 0 : Math.max(0, Number(increment));
  // Basis points, so 0.11 + 0.01 is exactly 0.12 rather than 0.12000000000000001 before the round-up.
  return Math.min(10000, Math.round(statutory * 10000) + Math.round(add * 10000)) / 10000;
}

/**
 * Effective EPF rates for a wage given an election, enforcing the statutory FLOOR: an elected rate
 * is `max(elected, statutory)` so i-Topup can only raise it. b6dbadc5: a 'topup_percentage' side is
 * statutory + increment (see `topupRate`). 'exempt' is 0/0. The statutory employer
 * rate is wage-banded (13% ≤ threshold, else 12%).
 *
 * `wage` is whatever base the caller is charging: since bdf7d248 `epf()` passes the COMBINED month
 * (normal wage + additional remuneration), because the schedule row it reads carries that same step.
 */
export function resolveEpfRates(
  wage: number,
  cfg: StatutoryRuleset['epf'] = DEFAULT_MY_STATUTORY.epf,
  election?: EpfElection,
): { employeeRate: number; employerRate: number } {
  const statutoryEmployer = wage <= cfg.employerThreshold ? cfg.employerRateLow : cfg.employerRateHigh;
  const mode = election?.mode ?? 'auto';
  if (mode === 'exempt') return { employeeRate: 0, employerRate: 0 };
  if (mode === 'manual_percentage') return manualEpfPercentageRates(election?.employeeRate, election?.employerRate);
  const semiAutoRate = epfSemiAutoEmployeeRate(election);
  if (semiAutoRate != null) return { employeeRate: semiAutoRate, employerRate: statutoryEmployer };
  if (mode === 'topup_percentage')
    return { employeeRate: topupRate(cfg.employeeRate, election?.employeeRate), employerRate: topupRate(statutoryEmployer, election?.employerRate) };
  const elect = (elected: number | null | undefined, floor: number) =>
    mode === 'voluntary_excess' && elected != null ? Math.max(elected, floor) : floor;
  return {
    employeeRate: elect(election?.employeeRate, cfg.employeeRate),
    employerRate: elect(election?.employerRate, statutoryEmployer),
  };
}

/**
 * EPF. **The month is ONE Third Schedule lookup** (bdf7d248, r210). The normal monthly wage and the
 * month's additional remuneration (`additional` — a bonus) are ADDED FIRST, and that combined base is
 * what the EPF Act 1991 **Third Schedule Part A** band is read for (≤ RM20,000; #95) — or, where the
 * schedule ends above RM20,000, what the exact percentage is applied to, rounded up to RM1 ONCE
 * (employee 11%, employer 12%). The employer 13%/12% step therefore resolves on the COMBINED base too:
 * it is a step baked into the Part A rows, so reading the row for the month's whole pay is the same act
 * as resolving the rate on it.
 *
 * ONE EXCEPTION, ON THE EMPLOYER SIDE ONLY (item 7f5cc653, 2026-11-16; ADR-0024 addendum): when the normal
 * wage is at or below RM5,000 and the EPF Bonus 2012 stream takes the month above it, the Third Schedule's
 * Part A bonus note fixes the employer at 13% of the month's actual wages, rounded up to RM1
 * (`partABonusRetainedEmployer`). bdf7d248's own case (normal RM7,413) is above RM5,000 and is unaffected.
 *
 * WHAT THIS REPLACED, and why it is not a rounding crumb. Until r210 the band was read on the NORMAL
 * wage alone and `ceil(bonus × rate)` was added beside it. On the reporter's own month — RM7,413.00
 * salary + RM1,650.71 bonus — that gave employee RM1,007 / employer RM1,099, while the single lookup on
 * RM9,063.71 (the RM9,100 row) gives RM1,001 / RM1,092. Two readings of one schedule, six and seven
 * ringgit apart, and the schedule only ever describes a month. Feeding the combined base also makes the
 * per-run increment method in `core/payroll.ts` (`deltaStat`) land on the reporter's figures: the bonus
 * run contributes 1,001 − 825 = RM176 employee and 1,092 − 900 = RM192 employer.
 *
 * An `election` can RAISE a side above the statutory floor (i-Topup) or `exempt` the employee (0/0);
 * the raise is measured on the same combined base, so it can still only ever raise.
 *
 * The employee EPF attributable to the bonus alone (the PCB relief leg Kₜ) is NOT computed here — it is
 * `epfContribution`'s difference between this lookup and the same lookup on the normal wage alone, so
 * the two legs always add back up to exactly this number.
 */
export function epf(
  wage: number,
  additional = 0,
  cfg: StatutoryRuleset['epf'] = DEFAULT_MY_STATUTORY.epf,
  election?: EpfElection,
  /** Item 69d6ed3c — statutory trace v1. When given, records WHICH lookup this call made (the row, or the
   *  formula) from the same statements that produce the amounts. Never read by the arithmetic. */
  sink?: EpfLookupSink & { employerBonusRule?: EpfEmployerBonusRule },
) {
  if (election?.mode === 'exempt') {
    if (sink) sink.lookup = { method: 'exempt', base: round2(Math.max(0, wage) + Math.max(0, additional)), scheduleEmployee: 0, scheduleEmployer: 0 };
    return { employee: 0, employer: 0 };
  }
  if (election?.mode === 'topup_percentage') {
    const { employee, employer, actualWage } = epfTopupWorking(wage, additional, cfg, election);
    if (sink) sink.lookup = { method: 'election_working', base: actualWage, scheduleEmployee: employee.amount, scheduleEmployer: employer.amount };
    return { employee: employee.amount, employer: employer.amount };
  }

  const partA = cfg.partA ?? MY_EPF_THIRD_SCHEDULE_PART_A;
  const scheduleMax = cfg.scheduleMax ?? EPF_SCHEDULE_MAX;
  // The month's EPF base: normal wage + additional remuneration, formed BEFORE any lookup. The `round2`
  // is the same guard `statutory()` puts on every other base it builds, and it matters more here than
  // anywhere else because this base is looked up in a table whose rows are RM20/RM100 wide: a base
  // arriving as 9063.710000000001 instead of 9063.71 reads the next row up and moves the contribution
  // by a whole ringgit. (A search over 3M random cent-accurate pairs found 641k whose raw sum differs
  // from `round2` in the last bits and none that crossed a band edge — so this is a guard against a
  // narrow case, not a demonstrated bug, and it costs one multiplication.)
  const base = round2(Math.max(0, wage) + Math.max(0, additional));
  const working = epfEnteredRateWorking(wage, additional, cfg, election);
  if (working) {
    if (sink) sink.lookup = { method: 'election_working', base: working.actualWage, scheduleEmployee: working.employee.amount, scheduleEmployer: working.employer.amount };
    return { employee: working.employee.amount, employer: working.employer.amount };
  }
  const statEmployerRate = base <= cfg.employerThreshold ? cfg.employerRateLow : cfg.employerRateHigh;

  // Statutory floor: exact Third Schedule band (incl. the NIL first band), or the percentage rounded
  // up where the schedule ends (> RM20,000).
  // Board db78f269 — a month with no EPF wages is below the first row (RM0.01), so it reads no row at all: the
  // formula on RM0 is 0 / 0, whatever amount a company has saved on its first row.
  const noWage = belowFirstBand(base);
  const banded = !noWage && base <= scheduleMax ? bandWithRow(partA, base) : null;
  const band = banded ? banded.row : null;
  let employee = band ? band.employee : ceilRinggit(base * cfg.employeeRate);
  let employer = band ? band.employer : ceilRinggit(base * statEmployerRate);
  // Item 7f5cc653 — the Part A bonus note. When normal wages are at or below the employer threshold and the
  // EPF Bonus 2012 stream takes the month above it, the EMPLOYER statutory figure is 13% of the month's
  // actual wages rounded up to RM1 — replacing both the row's 12% figure and the above-RM20,000 formula.
  // The employee side keeps the row / formula above. Everything below (the voluntary-excess raise and the
  // typed amount) then runs on this floor exactly as it did on the row.
  const bonusRule = partABonusRetainedEmployer(wage, additional, cfg);
  if (bonusRule) employer = bonusRule.amount;
  if (sink) {
    sink.lookup = noWage
      ? { method: 'no_contribution', base, scheduleEmployee: employee, scheduleEmployer: employer }
      : banded
      ? { method: 'schedule_row', base, band: banded.band, scheduleEmployee: employee, scheduleEmployer: employer }
      : { method: 'schedule_formula', base, employeeRate: cfg.employeeRate, employerRate: bonusRule ? bonusRule.rate : statEmployerRate, scheduleEmployee: employee, scheduleEmployer: employer };
    if (bonusRule) sink.employerBonusRule = bonusRule;
  }

  // i-Topup / voluntary excess can only RAISE a side above the statutory floor. `resolveEpfRates`
  // floors the elected rate at statutory, and the schedule amount is itself ≥ the statutory percentage
  // of the base, so `max` here is what makes an under-floor election a no-op rather than a reduction.
  //
  // Board e742b5d2 — an unconverted legacy Top-up row (voluntary_excess with an employer rate) is an entered
  // percentage, so the company's rounding method decides the wage its ELECTED rate is applied to. Today's raise
  // stays on the actual base exactly as before, so under 'next_ringgit' this is today's arithmetic to the sen
  // (ceil is monotone: max(ceil(b·e), ceil(b·max(e,f))) = ceil(b·max(e,f))), and under 'table' an election below
  // the floor still changes nothing (the row is already ≥ the floor rate on the band ceiling). Auto never
  // enters this block.
  if (election?.mode === 'voluntary_excess') {
    const { employeeRate, employerRate } = resolveEpfRates(base, cfg, election);
    const rounding = epfElectedRounding(election);
    const electedBase = rounding === 'next_ringgit' ? base : epfElectedWageCents(Math.round(base * 100), rounding) / 100;
    // `resolved` is resolveEpfRates' max(elected, statutory) on the actual base — today's raise, unchanged.
    const raise = (current: number, elected: number, resolved: number) =>
      Math.max(current, ceilRinggit(base * resolved), ceilRinggit(electedBase * elected));
    if (election?.employeeRate != null) employee = raise(employee, election.employeeRate, employeeRate);
    if (election?.employerRate != null) employer = raise(employer, election.employerRate, employerRate);
    if (sink?.lookup && (employee !== sink.lookup.scheduleEmployee || employer !== sink.lookup.scheduleEmployer)) {
      sink.lookup.raisedByElection = true;
    }
  }

  // Item 70b14723 — THE TYPED AMOUNT REPLACES THE SCHEDULE READING, per side, last. `max` is deliberately
  // NOT used: this is the one EPF mode that can go BELOW the Third Schedule, which is the whole point of
  // it (the pre-1998 grandfathered member). Read `manualEpfSide`'s block for why the substitution lives
  // here and not after `stComputed` — it is what makes a monthly amount charge once across a bonus pair
  // and what keeps Kₜ = 0 by construction rather than by a special case. Null on a side ⇒ that side keeps
  // whatever the lines above produced.
  const mEmployee = manualEpfSide(election, 'employeeAmount');
  const mEmployer = manualEpfSide(election, 'employerAmount');
  if (mEmployee != null) employee = mEmployee;
  if (mEmployer != null) employer = mEmployer;

  return { employee, employer };
}

export type EpfCitizenship = 'citizen' | 'pr' | 'non_citizen';

// ══ Item 69d6ed3c — STATUTORY TRACE v1: THE WORKING, RECORDED BY THE CALCULATION THAT PRODUCED IT ══
//
// The request: "the explanation must be generated from the actual statutory calculation results — do not
// independently calculate a different explanation amount". So nothing below is a second calculation. Each
// calculator that looks a figure up (`epf`, `epfContributionByRule`, `socsoLookup`, `eisLookup`) is handed
// an OPTIONAL sink and writes into it, from the very statements that produce its amounts, which table row
// (or which formula) it used. No sink ⇒ the calculators behave exactly as before, which is how every
// existing caller and golden test stays byte-identical. `statutory()` builds the trace only when the
// kernel asks for it (`opts.trace`), so the result of every other caller has no new key.
//
// The trace is display evidence. It is not a DELTA_KEY, not a STATUTORY_LINE_KEY, and no money is ever
// read back out of it except the two per-run figures the kernel stamps for later same-month runs.

/** One schedule row as the lookup used it. `from` is the row below's ceiling plus one sen, and RM0.01 for the
 *  first row (board db78f269; traces written before it recorded 0 there and keep it). `aboveTable` marks a wage
 *  past the last row, which the schedule charges at that last row. */
export type StatutoryTraceBand = { from: number; upTo: number; aboveTable?: true };

export type EpfTraceMethod =
  | 'schedule_row'       // a Third Schedule row (Part A, or Part E on the normal wage)
  | 'schedule_formula'   // past the end of the schedule (> RM20,000): the percentage, rounded up to RM1
  | 'flat_rate'          // non-citizen / PR 60+: the flat percentage on each stream, rounded up to RM1
  | 'no_contribution'    // age 75+, or no wages to look up (board db78f269)
  | 'exempt'             // the employee's EPF category is Exempt
  | 'election_working';  // an entered-rate / i-Topup category: the full working is `epfWorking`

export type EpfLookupTrace = {
  method: EpfTraceMethod;
  /** The wage the lookup was made on. */
  base: number;
  band?: StatutoryTraceBand;
  employeeRate?: number;
  employerRate?: number;
  /** What the rule produced on this lookup, before any election raise or typed amount. */
  scheduleEmployee: number;
  scheduleEmployer: number;
  /** A voluntary-excess election raised a side above the schedule figure. */
  raisedByElection?: true;
};
type EpfLookupSink = { lookup?: EpfLookupTrace };
type EpfRuleSink = EpfLookupSink & {
  part?: 'A' | 'E' | null;
  normalOnly?: EpfLookupTrace;
  /** Part E: the bonus is charged its own employer percentage beside the normal-wage row. */
  bonusEmployer?: { rate: number; amount: number };
  /** Item 7f5cc653 — Part A: the employer figure came from the bonus note (13% of the month's actual wages,
   *  rounded up to RM1), not from the row. Absent on every other month and on every trace written before. */
  employerBonusRule?: EpfEmployerBonusRule;
  /** Flat rate: each stream is rounded separately, so both legs are recorded. */
  flatLegs?: { normal: { employee: number; employer: number }; bonus: { employee: number; employer: number } };
  /** `no_wage` (board db78f269): the month has no EPF wages, so no row was read and nothing was charged. */
  notApplicable?: 'age_75_plus' | 'exempt' | 'no_wage';
  manualEmployee?: true;
  manualEmployer?: true;
};

export type EpfTraceV1 = EpfLookupTrace & Omit<EpfRuleSink, 'lookup'> & {
  mode: EpfMode;
  age: number | null;
  citizenship: EpfCitizenship;
  /** The normal-wage stream and the additional (bonus) stream the EPF call received. */
  normalWage: number;
  bonusWage: number;
  /** The final figures — exactly `epfEmployee` / `epfEmployer` of the same result. */
  employee: number;
  employer: number;
  /** Kₜ, the employee EPF attributable to the bonus stream (the PCB relief split). */
  employeeOnBonus: number;
};
// `no_wage` (board db78f269) is the pack's own reason: the employee is subject, but the month has no wages for it.
export type SocsoNotApplicableReason = 'not_subject' | 'category_none' | 'no_wage';
export type SkbbkNotApplicableReason = 'not_subject' | 'not_in_ruleset' | 'no_wage';
export type EisNotApplicableReason = 'age_60_plus' | 'non_citizen' | 'category_none' | 'not_eligible' | 'no_wage';
export type ScheduleTraceV1<R extends string> = {
  wage: number;
  /** Absent when not applicable: a wage range the employee was not charged on would mislead. */
  band?: StatutoryTraceBand;
  scheduleEmployee?: number;
  scheduleEmployer?: number;
  employee: number;
  employer: number;
  notApplicable?: R;
};
export type StatutoryTraceV1 = {
  version: 1;
  rulesetVersion: string;
  epf: EpfTraceV1;
  /** `categoryBasis` (board f9b437f4): present for a non-citizen on Auto only — the entry age that chose the category
   *  and where the entry date came from. Read by the payroll checks and the explanation, never by arithmetic. */
  socso: ScheduleTraceV1<SocsoNotApplicableReason> & { category: 1 | 2; categoryBasis?: SocsoCategoryBasisV1 };
  skbbk: ScheduleTraceV1<SkbbkNotApplicableReason>;
  /** `notApplicable: 'non_citizen'` keeps its code for every trace already written; from revision 3 it means "foreign
   *  for SOCSO and EIS" (`socsoEisResidency` below), no longer EPF citizenship. */
  eis: ScheduleTraceV1<EisNotApplicableReason>;
  /** Board f9b437f4 revision 3 — who SOCSO and EIS treated as Malaysian, and why (the Nationality, a blank Nationality
   *  calculated as Malaysian, or the Permanent Resident tick). Absent on traces written before revision 3, which
   *  followed EPF citizenship. Read by the explanation, never by arithmetic; carries no nationality text. */
  socsoEisResidency?: SocsoEisResidencyV1;
};
/** What the kernel passes to ask for the trace: the not-applicable reasons only it can name, derived once
 *  from the same expressions that set `subjectToSocso` / `eisEligible`. */
export type StatutoryTraceRequest = {
  socsoNotApplicable?: SocsoNotApplicableReason;
  eisNotApplicable?: EisNotApplicableReason;
  /** Board f9b437f4 — how Auto chose a foreign worker's SOCSO category (`autoSocsoCategoryMY`'s basis); absent otherwise. */
  socsoCategoryBasis?: SocsoCategoryBasisV1;
  /** Board f9b437f4 revision 3 — the SOCSO and EIS residency the kernel used (`socsoEisResidencyMY`). */
  socsoEisResidency?: SocsoEisResidencyV1;
};

type EpfSelection = { age?: number | null; citizenship?: EpfCitizenship; wageMonth?: string };
type EpfWorkingSide =
  | { method: 'entered_rate'; rate: number; amount: number }
  | { method: 'schedule_row'; schedulePart: string; bandFrom: number; bandUpTo?: number; amount: number }
  | { method: 'schedule_formula'; schedulePart: string; rate: number; amount: number }
  | { method: 'no_contribution'; amount: number };

function epfSemiAutoEmployeeRate(election?: EpfElection): number | null {
  return election?.mode === 'voluntary_excess' && election.employerRate == null
    ? election.employeeRate ?? null
    : null;
}

function epfContributionAtRate(cents: number, rate: number): number {
  return Number((BigInt(cents) * BigInt(Math.round(rate * 10000)) + BigInt(999999)) / BigInt(1000000));
}

/** Item 7f5cc653 — the Part A bonus note, as the trace records it. */
export type EpfEmployerBonusRule = {
  /** The month's normal EPF wages (EPF Bonus 2012 excluded) — the wage the employer rate was decided on. */
  normalWage: number;
  /** The employer threshold (RM5,000) the normal wage was at or below. */
  threshold: number;
  /** The low-wage employer rate (13%) the note keeps. */
  rate: number;
  /** The month's total EPF wages (normal + EPF Bonus 2012) the rate is applied to. */
  base: number;
  /** `base × rate` to the sen, for display only; `amount` is what is charged. */
  exact: number;
  /** `base × rate` rounded UP to the next whole ringgit — the employer contribution. */
  amount: number;
};

/**
 * Item 7f5cc653 — KWSP Third Schedule Part A bonus note: "Where the employer pays bonus to an employee who
 * receives monthly wages of RM5,000.00 and below, and upon receiving the said bonus renders the wages
 * received for that month to exceed RM5,000.00, the employer's contribution shall be calculated at the rate
 * of 13% of the amount of wages for the month." (sources and the open primary-text confirmation:
 * docs/architecture/STATUTORY-SOURCES.md; ADR-0024 addendum 2026-11-16.)
 *
 * THE ONE PLACE THIS RULE IS DECIDED, shared by `epf()` (Auto and voluntary excess), the statutory side of
 * `epfTopupWorking` and `semiAutoEmployer`'s Part A branch, so the categories cannot disagree. Part A only;
 * Part C keeps its own handling in `semiAutoEmployer`. `bonus` is the EPF bonus stream — since 2026-11-13
 * only items ticked EPF Bonus 2012 feed it. The rate and threshold come from the ruleset (`cfg`), never a
 * literal here. The amount is the actual month's wages in integer cents × the rate, rounded UP to RM1
 * (`epfContributionAtRate`), not a table row: the table has no 13% rows above RM5,000.
 *
 * Returns null when the note does not apply — no bonus, normal wages above the threshold, or a month that
 * stays at or below it — and the caller keeps its ordinary Third Schedule reading. The employee share is
 * never touched: the note names only the employer's contribution.
 */
function partABonusRetainedEmployer(
  normal: number, bonus: number, cfg: StatutoryRuleset['epf'],
): EpfEmployerBonusRule | null {
  const normalWage = round2(Math.max(0, normal));
  const bonusWage = round2(Math.max(0, bonus));
  const base = round2(normalWage + bonusWage);
  const threshold = cfg.employerThreshold;
  if (!(bonusWage > 0) || normalWage > threshold || base <= threshold) return null;
  const rate = cfg.employerRateLow;
  const cents = Math.round(base * 100);
  const exactSen = (BigInt(cents) * BigInt(Math.round(rate * 10000)) + BigInt(5000)) / BigInt(10000);
  return { normalWage, threshold, rate, base, exact: Number(exactSen) / 100, amount: epfContributionAtRate(cents, rate) };
}

export const EPF_PART_C_EMPLOYEE_RATE = 0.055;
export const epfPartCEmployerRate = (wage: number) => wage <= 5000 ? 0.065 : 0.06;

type EpfTopupSide = {
  savedRate: number | null;
  amount: number;
  statutoryAmount: number;
  rate?: number;
  formulaAmount?: number;
  parts?: { wage: number; amount: number }[];
};

/** Calculate and record the same i-Topup decision on the actual monthly wage. */
function epfTopupWorking(
  wage: number, additional: number, cfg: StatutoryRuleset['epf'], election: EpfElection, sel?: EpfSelection,
) {
  const normal = Math.max(0, wage);
  const bonus = Math.max(0, additional);
  const actualWage = round2(normal + bonus);
  const cents = Math.round(actualWage * 100);
  const age = sel?.age ?? 0;
  const citizenship = sel?.citizenship ?? 'citizen';
  const senior = age >= EPF_SENIOR_AGE;
  const part = citizenship === 'non_citizen' ? 'F' : !senior ? 'A' : citizenship === 'pr' ? 'C' : 'E';
  const legacyForeign = part === 'F' && sel?.wageMonth != null && sel.wageMonth < EPF_PART_F_START;
  const employeeRate = part === 'F' ? cfg.nonCitizenEmployeeRate ?? 0.02
    : part === 'C' ? EPF_PART_C_EMPLOYEE_RATE : part === 'E' ? 0 : cfg.employeeRate;
  // Item 7f5cc653 — the statutory employer side under an i-Topup is the same Part A floor `epf()` charges:
  // the bonus note keeps 13% of the actual month (rounded up to RM1) where the row would give 12%, and the
  // top-up increment is added to that corrected statutory rate (b6dbadc5's "statutory + increment"). The
  // approved plan: "the same corrected statutory minimum underneath their extra contribution".
  const bonusRule = part === 'A' ? partABonusRetainedEmployer(normal, bonus, cfg) : null;
  const employerRate = part === 'F' ? cfg.nonCitizenEmployerRate ?? 0.02
    : part === 'E' ? cfg.seniorEmployerRate ?? 0.04
    : part === 'C' ? epfPartCEmployerRate(actualWage)
    : bonusRule ? bonusRule.rate
    : actualWage <= cfg.employerThreshold ? cfg.employerRateLow : cfg.employerRateHigh;
  const bands = part === 'C' ? EPF_PART_C : part === 'A' ? cfg.partA ?? MY_EPF_THIRD_SCHEDULE_PART_A
    : part === 'E' ? cfg.partE ?? MY_EPF_THIRD_SCHEDULE_PART_E : null;
  const scheduleMax = part === 'C' ? EPF_SCHEDULE_MAX : cfg.scheduleMax ?? EPF_SCHEDULE_MAX;
  const band = bands && actualWage <= scheduleMax ? bandFor(bands, actualWage) : null;
  const eligible = actualWage > 0 && age < EPF_NO_CONTRIB_AGE;

  // Board e742b5d2 — the company's rounding method decides the wage the top-up RATE is applied to: the band
  // ceiling under 'table', the actual wage under 'next_ringgit' (today's arithmetic). The statutory floor is the
  // same table amount (or the statutory percentage on the actual wage) under both, and max(floor, formula) stays.
  const rounding = epfElectedRounding(election);
  const bases = legacyForeign && normal > 0 && bonus > 0 ? [normal, bonus] : [actualWage];
  const electedBases = bases.map(base => epfElectedWageCents(Math.round(base * 100), rounding));
  const side = (savedRate: number | null | undefined, statRate: number, bandAmount?: number): EpfTopupSide => {
    const statutoryAmount = !eligible ? 0
      : bandAmount ?? bases.reduce((sum, base) => sum + epfContributionAtRate(Math.round(base * 100), statRate), 0);
    const trace = { savedRate: savedRate ?? null, statutoryAmount };
    if (!(savedRate != null && savedRate > 0) || !eligible) {
      return { ...trace, amount: statutoryAmount };
    }
    const rate = topupRate(statRate, savedRate);
    const parts = electedBases.map((electedCents, i) => ({
      // The wage the rate was applied to: the stream itself under 'next_ringgit' (as before), its band ceiling under 'table'.
      wage: rounding === 'next_ringgit' ? bases[i] : electedCents / 100,
      amount: epfContributionAtRate(electedCents, rate),
    }));
    const formulaAmount = parts.reduce((sum, part) => sum + part.amount, 0);
    return { ...trace, rate, formulaAmount, amount: Math.max(statutoryAmount, formulaAmount), ...(parts.length > 1 ? { parts } : {}) };
  };
  const single = bases.length === 1;
  return {
    category: 'topup_percentage' as const,
    actualWage,
    rounding,
    // The rounded wage and its step are recorded for Round by Table only, and only on a single wage stream; a
    // pre-Part-F split month records each rounded stream on its `parts` instead.
    ...(rounding === 'table' && single && eligible
      ? { roundedWage: electedBases[0] / 100, increment: epfWageIncrement(cents) }
      : {}),
    employee: side(election.employeeRate, employeeRate, band?.employee),
    employer: side(election.employerRate, employerRate, bonusRule ? bonusRule.amount : band?.employer),
    schedulePart: legacyForeign ? undefined : part,
    scheduleEffectiveFrom: !legacyForeign && sel?.wageMonth && sel.wageMonth >= '2022-07'
      ? sel.wageMonth >= EPF_PART_F_START ? '2025-10-01' : '2022-07-01'
      : undefined,
  };
}

// KWSP Part C shares the A/E wage bands and uses 5.5% employee and 6.5% / 6% employer
// on the band ceiling. The first wage band is NIL on both sides.
const EPF_PART_C = MY_EPF_THIRD_SCHEDULE_PART_A.map(({ upTo }) => ({
  upTo,
  employee: upTo <= 10 ? 0 : epfContributionAtRate(upTo * 100, EPF_PART_C_EMPLOYEE_RATE),
  employer: upTo <= 10 ? 0 : epfContributionAtRate(upTo * 100, epfPartCEmployerRate(upTo)),
}));

const EPF_PART_F_START = '2025-10';

function semiAutoEmployer(
  wage: number, additional: number, cfg: StatutoryRuleset['epf'], sel?: EpfSelection,
): EpfWorkingSide {
  const base = round2(Math.max(0, wage) + Math.max(0, additional));
  const senior = sel?.age != null && sel.age >= EPF_SENIOR_AGE;
  const foreign = sel?.citizenship === 'non_citizen';
  if (base === 0 || (sel?.age != null && sel.age >= EPF_NO_CONTRIB_AGE)) {
    return { method: 'no_contribution', amount: 0 };
  }
  if (foreign && sel?.wageMonth && sel.wageMonth < EPF_PART_F_START) {
    // Before Part F, a non-PR employee with an election in the supported
    // post-1998 category had a fixed RM5 employer share above the NIL band.
    const schedulePart = senior ? 'D' : 'B';
    return base <= 10
      ? { method: 'schedule_row', schedulePart, bandFrom: 0.01, bandUpTo: 10, amount: 0 }
      : { method: 'schedule_row', schedulePart, bandFrom: 10.01, amount: 5 };
  }
  const part = foreign ? 'F' : !senior ? 'A' : sel?.citizenship === 'pr' ? 'C' : 'E';
  const lowRate = part === 'C' ? 0.065 : cfg.employerRateLow;
  const highRate = part === 'C' ? 0.06 : cfg.employerRateHigh;
  const threshold = part === 'C' ? 5000 : cfg.employerThreshold;
  const scheduleMax = part === 'C' ? EPF_SCHEDULE_MAX : cfg.scheduleMax ?? EPF_SCHEDULE_MAX;
  // Parts A and C retain the low-wage employer rate when a bonus takes the month above RM5,000. Part A is
  // decided by the shared helper (item 7f5cc653) so the elected category and Auto cannot disagree; Part C
  // keeps its own 6.5% reading here (its note is unverified — docs/architecture/STATUTORY-SOURCES.md).
  if (part === 'A') {
    const bonusRule = partABonusRetainedEmployer(wage, additional, cfg);
    if (bonusRule) return { method: 'schedule_formula', schedulePart: part, rate: bonusRule.rate, amount: bonusRule.amount };
  }
  const crossesWithBonus = part === 'C' && base > threshold &&
    round2(base - Math.max(0, additional)) <= threshold;
  const rate = part === 'F' ? cfg.nonCitizenEmployerRate ?? 0.02
    : part === 'E' ? cfg.seniorEmployerRate ?? 0.04
    : base <= threshold || crossesWithBonus ? lowRate : highRate;
  if (part === 'F' || base > scheduleMax || crossesWithBonus) {
    return { method: 'schedule_formula', schedulePart: part, rate, amount: epfContributionAtRate(Math.round(base * 100), rate) };
  }
  const bands = part === 'C' ? EPF_PART_C : part === 'E' ? cfg.partE ?? MY_EPF_THIRD_SCHEDULE_PART_E : cfg.partA ?? MY_EPF_THIRD_SCHEDULE_PART_A;
  const row = bandFor(bands, base);
  const previous = bands[bands.indexOf(row) - 1];
  return {
    method: 'schedule_row', schedulePart: part, amount: row.employer,
    bandFrom: round2((previous?.upTo ?? 0) + 0.01), bandUpTo: row.upTo,
  };
}

function epfEnteredRateWorking(
  wage: number, additional: number, cfg: StatutoryRuleset['epf'], election?: EpfElection, sel?: EpfSelection,
) {
  const manual = election?.mode === 'manual_percentage'
    ? manualEpfPercentageRates(election.employeeRate, election.employerRate)
    : null;
  const employeeRate = manual?.employeeRate ?? epfSemiAutoEmployeeRate(election);
  if (employeeRate == null) return undefined;
  const actualWage = round2(Math.max(0, wage) + Math.max(0, additional));
  const cents = Math.round(actualWage * 100);
  // Board e742b5d2 — Round by Table applies the rate to the wage's RM20 / RM100 / RM1 step (today's behaviour
  // for Manual and Semi-Auto); Round to Next Ringgit applies it to the actual wage. Both round the contribution
  // up to the next RM1.
  const rounding = epfElectedRounding(election);
  const electedCents = epfElectedWageCents(cents, rounding);
  const entered = (rate: number) => ({
    method: 'entered_rate' as const, rate, amount: epfContributionAtRate(electedCents, rate),
  });
  const employer = manual ? entered(manual.employerRate) : semiAutoEmployer(wage, additional, cfg, sel);
  // Semi-Auto under Round to Next Ringgit never falls below the legal minimum: the statutory employee amount of
  // the same Part A / C / E / F selection its employer share uses. Not applied under Round by Table, so a legacy
  // below-11% Semi-Auto row keeps its figure. Manual has no floor (ADR-0158).
  const formula = entered(employeeRate);
  const statutoryEmployee = !manual && rounding === 'next_ringgit' ? semiAutoStatutoryEmployee(wage, additional, cfg, sel) : null;
  const employee = statutoryEmployee == null ? formula
    : { ...formula, formulaAmount: formula.amount, statutoryAmount: statutoryEmployee, amount: Math.max(formula.amount, statutoryEmployee) };
  return {
    actualWage, rounding, roundedWage: electedCents / 100,
    ...(rounding === 'table' ? { increment: epfWageIncrement(cents) } : {}),
    employee, employer,
    ...('schedulePart' in employer && (!sel?.wageMonth || sel.wageMonth >= '2022-07')
      ? { scheduleEffectiveFrom: !sel?.wageMonth || sel.wageMonth >= EPF_PART_F_START ? '2025-10-01' : '2022-07-01' }
      : {}),
  };
}

/**
 * Board e742b5d2 — the statutory EMPLOYEE amount for a Semi-Auto employee, from the same Part selection
 * `semiAutoEmployer` makes for the employer share, so the two shares stand on one rule. The floor Round to
 * Next Ringgit keeps under a Semi-Auto employee rate. Part A (and pre-Part-F Part B): the published Part A
 * employee column, or 11% of the wage above RM20,000; Part C (and pre-Part-F Part D): the Part C 5.5% column,
 * or 5.5% above RM20,000; Part E: 0%; Part F: 2% of the month's wage; age 75 and over or no wage: nothing.
 * Every percentage is applied in integer cents and rounded up to RM1.
 */
function semiAutoStatutoryEmployee(
  wage: number, additional: number, cfg: StatutoryRuleset['epf'], sel?: EpfSelection,
): number {
  const base = round2(Math.max(0, wage) + Math.max(0, additional));
  if (base === 0 || (sel?.age != null && sel.age >= EPF_NO_CONTRIB_AGE)) return 0;
  const senior = sel?.age != null && sel.age >= EPF_SENIOR_AGE;
  const foreign = sel?.citizenship === 'non_citizen';
  const preF = foreign && !!sel?.wageMonth && sel.wageMonth < EPF_PART_F_START;
  const cents = Math.round(base * 100);
  if (foreign && !preF) return epfContributionAtRate(cents, cfg.nonCitizenEmployeeRate ?? 0.02);
  if (senior && !foreign && sel?.citizenship !== 'pr') return 0; // Part E
  const partC = senior; // Part C (PR 60+) or, before Part F, Part D (non-citizen 60+)
  const scheduleMax = partC ? EPF_SCHEDULE_MAX : cfg.scheduleMax ?? EPF_SCHEDULE_MAX;
  if (base > scheduleMax) return epfContributionAtRate(cents, partC ? EPF_PART_C_EMPLOYEE_RATE : cfg.employeeRate);
  return bandFor(partC ? EPF_PART_C : cfg.partA ?? MY_EPF_THIRD_SCHEDULE_PART_A, base).employee;
}

/** Flat-rate EPF side (non-citizen 2%/2%), round up to RM1; respects exempt / i-Topup excess and the
 *  b6dbadc5 additive top-up (2% + increment). */
/** Item 69d6ed3c — returns the rate it applied beside the amount, so the trace names the rate the amount
 *  actually came from (this was `epfFlatSide`, which returned the amount alone). */
/** Board e742b5d2 — `rounding` is read only for a legacy voluntary_excess side with an elected rate: the elected
 *  rate is applied to the wage that method gives (`epfElectedWageCents`) beside today's figure on the actual
 *  base, so 'next_ringgit' is byte-identical to before and Auto / exempt never read it. */
function epfFlatSideRate(base: number, statRate: number, electedRate: number | null | undefined, mode: string, rounding: EpfRateRounding = 'table') {
  if (mode === 'exempt' || statRate === 0 || base <= 0) return { amount: 0, rate: mode === 'exempt' ? 0 : statRate };
  const elected = mode === 'voluntary_excess' && electedRate != null ? electedRate : null;
  const rate = elected != null ? Math.max(elected, statRate) : statRate;
  const amount = ceilRinggit(base * rate);
  if (elected == null || rounding === 'next_ringgit') return { amount, rate };
  const electedBase = epfElectedWageCents(Math.round(base * 100), rounding) / 100;
  return { amount: Math.max(amount, ceilRinggit(electedBase * elected)), rate };
}

/**
 * EPF contribution by employee age + citizenship (Third Schedule rule selection; #95 follow-on):
 *  - citizen / PR, age < 60        → Part A (`epf()`)
 *  - Malaysian citizen 60–<75      → Part E (employee 0%, employer 4% banded)
 *  - age ≥ 75                      → no mandatory EPF
 *  - non-citizen (and PR aged 60+) → flat 2% / 2% (post-1998 mandatory, eff 1 Oct 2025)
 * Returns the month total plus the employee EPF attributable to the bonus (for the PCB relief split Kₜ).
 * Source: KWSP Jadual Ketiga (1 Oct 2025) + YiWei Law statutory deck (10 Jun 2026, slides 7–9).
 */
export function epfContribution(
  wage: number,
  additional = 0,
  cfg: StatutoryRuleset['epf'] = DEFAULT_MY_STATUTORY.epf,
  election?: EpfElection,
  sel?: EpfSelection,
): { employee: number; employer: number; employeeOnBonus: number } {
  return epfContributionWithWorking(wage, additional, cfg, election, sel).contribution;
}

function epfContributionWithWorking(
  wage: number, additional: number, cfg: StatutoryRuleset['epf'], election?: EpfElection, sel?: EpfSelection,
  sink?: EpfRuleSink,
) {
  if (election?.mode === 'topup_percentage') {
    const working = epfTopupWorking(wage, additional, cfg, election, sel);
    const normal = additional > 0 ? epfTopupWorking(wage, 0, cfg, election, sel) : working;
    if (sink) {
      sink.part = working.schedulePart === 'A' || working.schedulePart === 'E' ? working.schedulePart : null;
      sink.lookup = { method: 'election_working', base: working.actualWage, scheduleEmployee: working.employee.amount, scheduleEmployer: working.employer.amount };
    }
    return {
      working,
      contribution: {
        employee: working.employee.amount, employer: working.employer.amount,
        employeeOnBonus: Math.max(0, working.employee.amount - normal.employee.amount),
      },
    };
  }
  const working = epfEnteredRateWorking(wage, additional, cfg, election, sel);
  if (working) {
    const normal = additional > 0 ? epfEnteredRateWorking(wage, 0, cfg, election, sel)! : working;
    if (sink) {
      const part = 'schedulePart' in working.employer ? working.employer.schedulePart : null;
      sink.part = part === 'A' || part === 'E' ? part : null;
      sink.lookup = { method: 'election_working', base: working.actualWage, scheduleEmployee: working.employee.amount, scheduleEmployer: working.employer.amount };
    }
    return {
      working,
      contribution: {
        employee: working.employee.amount, employer: working.employer.amount,
        employeeOnBonus: Math.max(0, working.employee.amount - normal.employee.amount),
      },
    };
  }
  const byRule = epfContributionByRule(wage, additional, cfg, election, sel, sink);
  // ── Item 70b14723 — THE TYPED AMOUNT, APPLIED ACROSS EVERY RULE BRANCH ──────────────────────────────
  // `epf()` already substitutes for the Part A path (citizen/PR under 60), which is why the Kₜ difference
  // below comes out at 0 through the SAME function rather than by a rule written here. This covers the
  // three branches that never reach `epf()` at all — the non-citizen flat 2%/2%, the citizen 60–<75
  // Part E, and the age ≥ 75 no-contribution short-circuit. Leaving them out would have made the feature
  // silently inert for exactly the employees a hand-set figure is most often agreed for, and the
  // substitution is idempotent, so applying it twice on the Part A path changes nothing.
  //
  // ⚠️ IT OVERRIDES THE AGE ≥ 75 ZERO TOO, and that is a decision rather than an oversight. The mode says
  // "this employee's EPF is this figure"; an admin who typed one for a 76-year-old meant it, and silently
  // paying 0 against a typed 500 is the half-built-feature failure. The mode is never reached by accident
  // — it requires a category, an amount and a written reason.
  const mEmployee = manualEpfSide(election, 'employeeAmount');
  const mEmployer = manualEpfSide(election, 'employerAmount');
  if (mEmployee == null && mEmployer == null) return { contribution: byRule };
  if (sink && mEmployee != null) sink.manualEmployee = true;
  if (sink && mEmployer != null) sink.manualEmployer = true;
  return { contribution: {
    employee: mEmployee ?? byRule.employee,
    employer: mEmployer ?? byRule.employer,
    // Kₜ, the employee EPF attributable to the bonus, is "the month's figure minus the same figure on the
    // normal wage alone". For a CONSTANT M those are the same number, so this is 0 — not a convention, the
    // subtraction. Which also means K₁ = M: the whole typed amount is claimed as the month's normal-wage
    // EPF relief in PCB, once, and `employee − employeeOnBonus` still equals it exactly.
    employeeOnBonus: mEmployee != null ? 0 : byRule.employeeOnBonus,
  } };
}

/** The contribution the RULE produces — Third Schedule Part A / Part E / the non-citizen flat rate — with
 *  no typed-amount substitution. Split out of `epfContribution` by item 70b14723 so the typed amount is
 *  applied in ONE place across all four branches; this is the function `epfContribution` was before it. */
function epfContributionByRule(
  wage: number,
  additional = 0,
  cfg: StatutoryRuleset['epf'] = DEFAULT_MY_STATUTORY.epf,
  election?: EpfElection,
  sel?: { age?: number | null; citizenship?: EpfCitizenship },
  sink?: EpfRuleSink,
): { employee: number; employer: number; employeeOnBonus: number } {
  const age = sel?.age ?? null;
  const citizenship = sel?.citizenship ?? 'citizen';
  const mode = election?.mode ?? 'auto';
  const bonus = Math.max(0, additional);

  // b6dbadc5 — no top-up here either: from 75 there is no EPF contribution to add a top-up to.
  if (age != null && age >= EPF_NO_CONTRIB_AGE) {
    if (sink) {
      sink.part = null;
      sink.notApplicable = 'age_75_plus';
      sink.lookup = { method: 'no_contribution', base: round2(Math.max(0, wage) + bonus), scheduleEmployee: 0, scheduleEmployer: 0 };
    }
    return { employee: 0, employer: 0, employeeOnBonus: 0 };
  }
  const senior = age != null && age >= EPF_SENIOR_AGE;

  // Non-citizen (and PR aged 60+): flat 2% / 2%, round up to RM1, on wage and bonus alike.
  if (citizenship === 'non_citizen' || (citizenship === 'pr' && senior)) {
    const eeRate = cfg.nonCitizenEmployeeRate ?? 0.02;
    const erRate = cfg.nonCitizenEmployerRate ?? 0.02;
    const rounding = epfElectedRounding(election);
    const eeNormal = epfFlatSideRate(wage, eeRate, election?.employeeRate, mode, rounding);
    const eeBonus = epfFlatSideRate(bonus, eeRate, election?.employeeRate, mode, rounding);
    const erNormal = epfFlatSideRate(wage, erRate, election?.employerRate, mode, rounding);
    const erBonus = epfFlatSideRate(bonus, erRate, election?.employerRate, mode, rounding);
    const employeeOnBonus = eeBonus.amount;
    const out = {
      employee: eeNormal.amount + employeeOnBonus,
      employer: erNormal.amount + erBonus.amount,
      employeeOnBonus,
    };
    if (sink) {
      sink.part = null;
      if (mode === 'exempt') sink.notApplicable = 'exempt';
      sink.lookup = mode === 'exempt'
        ? { method: 'exempt', base: round2(Math.max(0, wage) + bonus), scheduleEmployee: 0, scheduleEmployer: 0 }
        : { method: 'flat_rate', base: round2(Math.max(0, wage) + bonus), employeeRate: eeNormal.rate, employerRate: erNormal.rate, scheduleEmployee: out.employee, scheduleEmployer: out.employer };
      sink.flatLegs = { normal: { employee: eeNormal.amount, employer: erNormal.amount }, bonus: { employee: eeBonus.amount, employer: erBonus.amount } };
    }
    return out;
  }

  // Malaysian citizen 60–<75: Part E (employee 0%, employer 4% banded; bonus employer 4%).
  if (citizenship === 'citizen' && senior) {
    if (mode === 'exempt') {
      if (sink) {
        sink.part = 'E';
        sink.notApplicable = 'exempt';
        sink.lookup = { method: 'exempt', base: round2(Math.max(0, wage) + bonus), scheduleEmployee: 0, scheduleEmployer: 0 };
      }
      return { employee: 0, employer: 0, employeeOnBonus: 0 };
    }
    const partE = cfg.partE ?? MY_EPF_THIRD_SCHEDULE_PART_E;
    const scheduleMax = cfg.scheduleMax ?? EPF_SCHEDULE_MAX;
    const erRate = cfg.seniorEmployerRate ?? 0.04;
    // Board db78f269 — no normal wages read no Part E row; a bonus keeps its own 4% below, as before.
    const noWage = belowFirstBand(wage);
    const banded = !noWage && wage <= scheduleMax ? bandWithRow(partE, wage) : null;
    const band = banded ? banded.row : null;
    const wageEmployer = noWage ? 0 : band ? band.employer : ceilRinggit(wage * erRate);
    const bonusEmployer = bonus > 0 ? ceilRinggit(bonus * erRate) : 0;
    if (sink) {
      sink.part = 'E';
      sink.lookup = noWage
        ? { method: 'no_contribution', base: Math.max(0, wage), scheduleEmployee: 0, scheduleEmployer: 0 }
        : banded
        ? { method: 'schedule_row', base: wage, band: banded.band, scheduleEmployee: 0, scheduleEmployer: wageEmployer }
        : { method: 'schedule_formula', base: wage, employeeRate: 0, employerRate: erRate, scheduleEmployee: 0, scheduleEmployer: wageEmployer };
      if (bonus > 0) sink.bonusEmployer = { rate: erRate, amount: bonusEmployer };
    }
    return {
      employee: 0,
      employer: wageEmployer + bonusEmployer,
      employeeOnBonus: 0,
    };
  }

  // Citizen / PR < 60: standard Part A — ONE combined-month lookup (bdf7d248).
  if (sink) sink.part = 'A';
  const combinedSink: (EpfLookupSink & { employerBonusRule?: EpfEmployerBonusRule }) | undefined = sink ? {} : undefined;
  const e = epf(wage, bonus, cfg, election, combinedSink);
  // Kₜ, the employee EPF attributable to the additional remuneration, for the PCB relief split. Under
  // the combined lookup there is no separate "percentage of the bonus" to report: the bonus leg is the
  // DIFFERENCE between the month's lookup and the same lookup on the normal wage alone. Derived from
  // the SAME function so `employee − employeeOnBonus` is exactly the normal-wage schedule amount that
  // `statutory()` hands `pcbMonth` as K₁ — the two legs cannot drift apart or double-count against the
  // annual EPF relief cap. `max(0, …)` is defence only: the Part A employee column is monotonic in the
  // base, so a larger base never yields a smaller employee amount. (The EMPLOYER column is NOT
  // monotonic — it steps DOWN from 13% to 12% at RM5,000 — but the employer side has no Kₜ leg.)
  const normalSink: EpfLookupSink | undefined = sink && bonus > 0 ? {} : undefined;
  const wageOnly = bonus > 0 ? epf(wage, 0, cfg, election, normalSink) : e;
  if (sink) {
    sink.lookup = combinedSink?.lookup;
    if (combinedSink?.employerBonusRule) sink.employerBonusRule = combinedSink.employerBonusRule;
    if (normalSink?.lookup) sink.normalOnly = normalSink.lookup;
    if (combinedSink?.lookup?.method === 'exempt') sink.notApplicable = 'exempt';
  }
  return {
    employee: e.employee,
    employer: e.employer,
    employeeOnBonus: bonus > 0 ? Math.max(0, e.employee - wageOnly.employee) : 0,
  };
}

/**
 * HRD Corp levy (employer-only) on the HRDF wage base. `base` is basic + fixed allowances net of
 * unpaid leave (the kernel builds it — it is NOT the EPF/SOCSO wage; bonus/commission/overtime are
 * excluded). Rate by the employer's registration band: mandatory 1% (10+ Malaysian employees),
 * optional 0.5% (5–9). Not registered → 0. No employee deduction, no wage cap (PSMB Act 2001 s.14/15).
 * The levy carries sen — HRD Corp prescribes no round-up-to-ringgit (unlike KWSP), so round to 2dp.
 */
export function hrdfLevy(
  base: number,
  status: HrdfStatus,
  cfg: { mandatoryRate: number; optionalRate: number } = MY_HRDF,
): number {
  if (status === 'not_registered' || base <= 0) return 0;
  return round2(Math.max(0, base) * hrdfRate(status, cfg));
}

/**
 * Feedback c2ea9567 — THE RATE `hrdfLevy` APPLIES, exposed so the kernel can STAMP it beside the HRDF
 * wages on the payslip instead of a screen deriving it later as `levy ÷ base` (a quotient that stops being
 * the rate the moment the levy is rounded to the sen or typed by hand). `hrdfLevy` calls this, so the
 * stamped rate and the charged levy come from one expression and cannot disagree. Registration band →
 * rate from the resolved ruleset (`rules.hrdf`, which carries any dated override) or the built-in MY_HRDF;
 * not registered → 0.
 */
export function hrdfRate(
  status: HrdfStatus,
  cfg: { mandatoryRate: number; optionalRate: number } = MY_HRDF,
): number {
  if (status === 'not_registered') return 0;
  return status === 'mandatory' ? cfg.mandatoryRate : cfg.optionalRate;
}

/**
 * Feedback 0df0c635 — effective per-employee HRDF subjectivity (the "Subject to HRDF" checkbox on the
 * Others Statutory card). Tri-state stored value resolved against the employer's registration band:
 *   • explicit false → the employee's base is excluded from the levy entirely;
 *   • explicit true  → included (the registration band still sets the rate — not_registered stays 0);
 *   • null (untouched) → follow the company default: registered (mandatory/optional) ⇒ subject,
 *     not_registered ⇒ not — exactly the pre-flag behaviour, so a null row is byte-identical.
 * Exposed on the pack (D6 vocabulary pattern) so the kernel consumes it via `pack.payroll` without a
 * direct core→localization/my import (ADR-0080 ratchet).
 */
export function hrdfSubject(subjectToHrdf: boolean | null | undefined, status: HrdfStatus): boolean {
  if (subjectToHrdf != null) return subjectToHrdf;
  return status !== 'not_registered';
}

/** Exact schedule lookup: first band the wage fits in; wages above the table contribute at the
 *  top band (both Act 4 and Act 800 prescribe this for wages exceeding RM6,000 — their row 65). */
function bandFor(bands: ContribBand[], wage: number): ContribBand {
  if (!bands || bands.length === 0) throw new StatutoryRulesetMalformedError('Statutory contribution band table is empty');
  return bands.find((b) => wage <= b.upTo) ?? bands[bands.length - 1];
}

/** Item 69d6ed3c — `bandFor`, plus the row it returned described as a wage range for the trace. The row IS
 *  `bandFor`'s answer; the range is read off the table around it, never derived from the amounts. */
function bandWithRow<B extends ContribBand>(bands: B[], wage: number): { row: B; band: StatutoryTraceBand } {
  const row = bandFor(bands, wage) as B;
  const i = bands.indexOf(row);
  const from = i > 0 ? bandFrom(bands[i - 1].upTo) : bandFrom();
  return { row, band: { from, upTo: row.upTo, ...(wage > row.upTo ? { aboveTable: true as const } : {}) } };
}

/** SOCSO — exact Act 4 schedule amounts (verified to the RM6,000 ceiling). Category 1 =
 *  Employment Injury + Invalidity (< 60); Category 2 = Employment Injury only, employer-only
 *  (age 60+). */
export function socso(wage: number, category: 1 | 2 = 1, cfg: StatutoryRuleset['socso'] = DEFAULT_MY_STATUTORY.socso) {
  const { employer, employee, skbbk } = socsoLookup(wage, category, cfg);
  return { employer, employee, skbbk };
}
/** `socso()` with the row it read (item 69d6ed3c). `socso()` is this function minus the trace fields.
 *
 *  Board db78f269 — THE TABLE STARTS AT RM0.01. No wages for the month match no row, so SOCSO and SKBBK are
 *  nothing and `range` is null. The guard sits here rather than at the call sites so no caller can charge the
 *  first row for a month without wages. (Act 4 s.9: contributions are due for a month in which wages are payable.) */
function socsoLookup(wage: number, category: 1 | 2, cfg: StatutoryRuleset['socso']) {
  const { row, band: range } = bandWithRow(category === 2 ? cfg.category2 : cfg.category1, wage);
  const band = row as SocsoBand;
  if (belowFirstBand(wage)) return { employer: 0, employee: 0, skbbk: 0, skbbkInRuleset: band.skbbk != null, range: null };
  // SKBBK (Lindung 24 Jam, eff 1 Jun 2026) — employee-paid leg on top of the standard SOCSO; 0 for any
  // pre-2026.3 ruleset/DB override that lacks the column.
  return { employer: band.employer, employee: band.employee, skbbk: band.skbbk ?? 0, skbbkInRuleset: band.skbbk != null, range };
}

/** EIS — exact Act 800 Second Schedule amounts (verified to the RM6,000 ceiling). */
export function eis(wage: number, cfg: StatutoryRuleset['eis'] = DEFAULT_MY_STATUTORY.eis) {
  const { employer, employee } = eisLookup(wage, cfg);
  return { employer, employee };
}
/** `eis()` with the row it read (item 69d6ed3c). No wages match no row (board db78f269), as in `socsoLookup`. */
function eisLookup(wage: number, cfg: StatutoryRuleset['eis']) {
  const { row, band: range } = bandWithRow(cfg.bands, wage);
  if (belowFirstBand(wage)) return { employer: 0, employee: 0, range: null };
  return { employer: row.employer, employee: row.employee, range };
}

/** Annual tax on chargeable income P: the (M, R, B) band that contains P; category selects B.
 *  Negative B encodes the RM400/RM800 rebate; tax floors at 0 (spec: P ≤ 5,000 → no tax).
 *
 *  45df860a — IT NOW RETURNS THE BAND IT USED, not just the tax. M, R and B are the three figures a
 *  reader needs to check the MTD formula by hand ("which bracket was I in, and at what rate?"), and this
 *  function was computing all three and returning only their product. The arithmetic is UNCHANGED — the
 *  `tax` member is byte-for-byte the number this used to return, including the P ≤ 5,000 short-circuit
 *  that deliberately runs BEFORE the empty-table check. For that short-circuit the band is Table 1's own
 *  first row (M = 0, R = 0, B = 0), which is what the spec says applies there — not "unknown".
 *
 *  84c6bd0d — EXPORTED, UNCHANGED, so the PCB detail page can name the Table 1 row for P₂ with the SAME
 *  function and the SAME ruleset the run used (`pcbAnnualTaxBand` on the pack surface). The engine stores
 *  M, R and B for P only; the reader verifies the looked-up row reproduces the recorded CS to the sen. */
export function annualTaxFor(
  P: number,
  category: TaxCategory,
  bands: PcbBand[],
): { tax: number; M: number; R: number; B: number } {
  if (P <= 5000) return { tax: 0, M: 0, R: 0, B: 0 };
  if (!bands || bands.length === 0) throw new StatutoryRulesetMalformedError('Statutory PCB band table is empty');
  const band = bands.find((b) => P <= b.upTo) ?? bands[bands.length - 1];
  const B = category === 2 ? band.bCat2 : band.bCat13;
  return { tax: Math.max(0, (P - band.M) * band.R + B), M: band.M, R: band.R, B };
}

// ── PCB / MTD — LHDN 2026 computerised method WITH prior-month accumulators ──
// Source (verbatim): "Amendment to: Specification for MTD Calculations Using Computerized
// Calculation for 2026" (LHDN, updated 01 Jan 2026) §D.1 (normal), §D.2 Steps 1–5 (additional),
// §E Terms & Conditions (truncation, 5-sen round-up, RM10 floor), Exhibit 5 (worked example).
//   MTD = [(P − M) × R + B − (Z + X)] / (n + 1)
//   P   = ∑(Y−K) + (Y₁−K₁) + (Y₂−K₂)·n [+ (Yₜ−Kₜ)] − [D + S + QC + (∑LP + LP₁)]
// Accumulators (∑(Y−K), K, X, Z) come from the year's prior payslips + TP3 opening balances
// (ADR-0014); the EPF relief cap is enforced CUMULATIVELY across K, K₁, K₂, Kₜ.

export type PcbAccumulators = {
  /** ∑(Y−K): accumulated net remuneration paid in prior months this year (incl. previous employer / TP3). */
  netRemuneration: number;
  /** K: EPF already CLAIMED toward the annual relief cap (≤ RM4,000). */
  epfClaimed: number;
  /** X: accumulated MTD paid in prior months this year (normal + additional; excl. CP38). */
  pcbPaid: number;
  /** Z: accumulated zakat paid via salary deduction in prior months (replayed from payslips). */
  zakatPaid?: number;
  /** ∑LP: accumulated TP1 optional deductions claimed in prior months (replayed from payslips). */
  lpAccumulated?: number;
  /** 4011903e — Y: accumulated remuneration FOR MTD PURPOSES in prior months, before EPF.
   *  `netRemuneration` is this less `epfClaimed`; the caller derives both from ONE list over ONE figure
   *  so the pair cannot disagree. Optional: a caller that omits it simply gets no Y row, which is what
   *  every caller had before this item — LHDN's Y was never stored and the worksheet said so. */
  grossRemuneration?: number;
  /** 4011903e — prior payslips carrying no `bases.pcb` stamp, which fell back to `gross_pay`. Non-zero
   *  means Y and Σ(Y−K) include a month measured a different way; the explanation discloses it rather
   *  than printing a figure nobody can reconcile. */
  legacyBaseSlips?: number;
};

export const PCB_ZERO_ACC: PcbAccumulators = { netRemuneration: 0, epfClaimed: 0, pcbPaid: 0 };

/**
 * A TP3 Section C/D declaration, as both replays read it: the five stored columns and the year they
 * belong to. `year` is compared with the payroll year by the caller's own rule, so this takes the
 * already-decided `applies`.
 */
export type Tp3OpeningBalances = {
  netRemuneration: number;
  epfClaimed: number;
  pcbPaid: number;
  zakatPaid: number;
  lpAccumulated: number;
};

/**
 * ═══ THE YEAR'S OPENING BALANCES FROM A PREVIOUS EMPLOYER'S TP3 (r356) ═══════════════════════════
 *
 * The twin of `foldPriorSlipIntoAccumulators`, and separated out for the same reason: the kernel and
 * the multicycle worksheet each built this, and the worksheet's copy was already behind. It seeds
 * `lpAccumulated` from nothing at all — a hard 0 — where the kernel seeds it from `tp3_lp`; that is item
 * 20837372's defect verbatim, still live in the second copy. The specification's printed p.22 names ∑LP
 * as one of the FOUR variables a TP3 feeds ("(Y–K*), X, Z and ∑LP"), and ∑LP is SUBTRACTED inside P, so
 * a zero makes P too high and over-deducts every new joiner who handed in a Section D.
 *
 * ONE CAPPED EPF FIGURE FEEDS BOTH SEEDS (4011903e). `tp3_epf_claimed` holds what the employee CLAIMED;
 * core/tp3.ts subtracted `min(claimed, cap)` when it computed `tp3_net`. Seeding Y from the uncapped
 * figure would break the invariant Y − K = Σ(Y−K) for anyone over the cap, silently, on the one screen
 * that exists to reconcile the two.
 *
 * Y IS RECONSTRUCTED, NOT STORED A THIRD TIME. core/tp3.ts computes `netRemuneration = gross +
 * excessTotal − epfAllowable`, so the remuneration before EPF is that figure plus the allowable EPF it
 * subtracted. Derived from the two stored columns, so a TP3 correction moves all of them together.
 */
export function openingAccumulatorsFromTp3(
  tp3: Tp3OpeningBalances | null,
  epfReliefCap: number,
): Required<PcbAccumulators> {
  if (!tp3) {
    return {
      netRemuneration: 0,
      epfClaimed: 0,
      pcbPaid: 0,
      zakatPaid: 0,
      lpAccumulated: 0,
      grossRemuneration: 0,
      legacyBaseSlips: 0,
    };
  }
  const epfAllowed = Math.min(Number(tp3.epfClaimed ?? 0), epfReliefCap);
  return {
    netRemuneration: Number(tp3.netRemuneration ?? 0),
    epfClaimed: epfAllowed,
    pcbPaid: Number(tp3.pcbPaid ?? 0),
    zakatPaid: Number(tp3.zakatPaid ?? 0),
    lpAccumulated: Number(tp3.lpAccumulated ?? 0),
    grossRemuneration: round2(Number(tp3.netRemuneration ?? 0) + epfAllowed),
    legacyBaseSlips: 0,
  };
}

/** One prior payslip, as both replays read it: the gross the row stored, and its statutory blob. */
export type PriorSlipForAccumulators = {
  gross: number | string;
  statutory: unknown;
};

/**
 * ═══ FOLD ONE PRIOR PAYSLIP INTO THE PCB ACCUMULATORS. ONE DERIVATION, TWO CALLERS ═══════════════
 *
 * WHY THIS EXISTS (r356). There were two implementations of this replay: `core/payroll.ts`, which feeds
 * the month being paid, and `localization/my/multicycle-worksheet.ts` `loadPriorAccumulators`, which
 * feeds the worksheet's model of an already-paid month. The second was a copy, and it drifted from the
 * first TWICE inside two rounds:
 *
 *   · r352 (72d1a390) stamped `zakatRebateTp1` beside `zakat` and added it to Z in the kernel. The
 *     worksheet kept summing `zakat` alone, so an employee who claimed a TP1 zakat rebate carried a
 *     short Z into every later month of the worksheet.
 *   · r354 (4011903e) moved Σ(Y−K) off `payslip.gross_pay` and onto the stamped `bases.pcb`, because
 *     PCB is charged on that and the difference is real money (tax-exempt allowances, unpaid leave, any
 *     pay item deducted before tax). The worksheet kept folding `gross_pay`.
 *
 * Neither drift is cosmetic: the worksheet MODELS the month from these accumulators and compares the
 * model against what the payslips actually paid. A wrong Σ(Y−K) moves the modelled PCB, the comparison
 * fails under BOTH readings, and a correctly-computed month is reported as `unexplained` on the
 * document an accountant is being asked to sign — or, worse, a month that really does differ is given
 * the wrong delta. The figures were right; the second opinion about them was wrong.
 *
 * So the fold lives HERE, beside `PcbAccumulators`, which is the pack's own type. The kernel reaches it
 * through the pack seam (`pack.payroll.foldPriorSlipIntoAccumulators`) like every other statutory
 * derivation; the worksheet is in this pack and imports it directly.
 *
 * MUTATES `acc`, because both callers hold one accumulator per employee and walk their slips in order.
 * `epfReliefCap` is passed in rather than read from a ruleset here: the kernel has the year's cap in
 * hand and the worksheet takes it from `rules.pcb.reliefs.epfReliefCap` — one figure, no second lookup.
 *
 * WHAT IT DELIBERATELY DOES NOT DO: the caller's side-maps. `lpFedByEmp`, `rebateFedByEmp` and
 * `exemptionUsed` answer different questions (what THIS employer has fed, versus what the year holds)
 * and only the kernel asks them. Folding them in here would hand the worksheet balances it must not use.
 */
export function foldPriorSlipIntoAccumulators(
  acc: PcbAccumulators,
  slip: PriorSlipForAccumulators,
  epfReliefCap: number,
): void {
  const st = (slip.statutory ?? {}) as {
    epfEmployee?: number;
    pcb?: number;
    lp?: number;
    zakat?: number;
    zakatRebateTp1?: number;
    bases?: { pcb?: number };
  };
  const claimed = Math.min(Number(st.epfEmployee ?? 0), Math.max(0, epfReliefCap - acc.epfClaimed));
  // ── Σ(Y−K) ACCUMULATES WHAT THE ENGINE CHARGED, NOT WHAT THE PAYSLIP PAID (4011903e) ──────────────
  // `bases.pcb` is the figure PCB was charged on; `gross_pay` is the figure the employee was paid. They
  // differ by every ringgit that is exempt, deducted before tax, or docked as unpaid leave — spec rule 9,
  // printed p.20: "All the tax exemption … shall be EXCLUDED FROM THE REMUNERATION for MTD purposes."
  // A slip predating the r187 stamp has no base and falls back to gross: a DIFFERENT figure, not a
  // rounding difference, so it is COUNTED and disclosed rather than absorbed.
  const stampedBase = st.bases?.pcb;
  const nc = readPcbNonCash((slip.statutory as {pcbNonCash?:unknown}|null)?.pcbNonCash);
  if ((slip.statutory as {pcbNonCash?:unknown}|null)?.pcbNonCash !== undefined && !nc) throw new StatutoryRulesetMalformedError('Saved PCB non-cash ownership is malformed');
  // bases.pcb describes the cumulative month's computation; accumulate only this run's owned benefits.
  const y = stampedBase == null ? Number(slip.gross) : round2(Number(stampedBase) - (nc ? nc.cumulative.bik + nc.cumulative.vola - nc.owned.bik - nc.owned.vola : 0));
  if (stampedBase == null) acc.legacyBaseSlips = (acc.legacyBaseSlips ?? 0) + 1;
  acc.grossRemuneration = round2((acc.grossRemuneration ?? 0) + y);
  acc.netRemuneration = round2(acc.netRemuneration + y - claimed);
  acc.epfClaimed = round2(acc.epfClaimed + claimed);
  acc.pcbPaid = round2(acc.pcbPaid + Number(st.pcb ?? 0));
  // §E.5 / rule 5: the FULL amount accrues to Z, spent or not — the spec's column (d) equals its column
  // (b) in every printed row. 72d1a390: column (b) is "Zakat AND DEPARTURE LEVY for current month", so
  // the TP1-claimed rebate accrues here too. It is stamped separately because rule 15 keeps it off the
  // payslip's zakat line; Z is an accumulator, not a disclosure, so both belong in it.
  acc.zakatPaid = round2((acc.zakatPaid ?? 0) + Number(st.zakat ?? 0) + Number(st.zakatRebateTp1 ?? 0));
  acc.lpAccumulated = round2((acc.lpAccumulated ?? 0) + Number(st.lp ?? 0));
}

/** Spec §E.1: calculations are limited to two decimals — TRUNCATE, do not round. */
const trunc2 = (n: number) => Math.trunc(n * 100 + (n >= 0 ? 1e-7 : -1e-7)) / 100;
/** Spec §E.2: the MTD amount rounds UP to the next 5 sen (287.02 → 287.05, 152.06 → 152.10). */
// `+ 0` turns the −0 that Math.ceil gives for an exact zero into +0 (84c6bd0d rounds totals of 0 here).
const ceil5sen = (n: number) => Math.ceil(n * 20 - 1e-7) / 20 + 0;
/** Spec §E.3/4: an MTD amount below RM10 is not deducted. */
const rm10Floor = (n: number) => (n < 10 ? 0 : n);

/**
 * Spec §E.5 (verbatim tables): the month's zakat offsets the NORMAL MTD first (floor 0); any
 * remainder offsets the additional-remuneration MTD; the FULL zakat amount still accrues to Z.
 * The RM10 floor applies to each component BEFORE offsetting (table (ii) rows a–b).
 *
 * ═══ 72d1a390 (r352) — THE SPECIFICATION IS NOW IN THE REPO, AND IT SETTLES TWO THINGS ═══
 *
 * docs/forms/pcb-spec-2026-computerised-calculation.pdf, printed p.19, rule 5, transcribed verbatim into
 * docs/forms/pcb-spec-2026-extracts.txt. (The /media/arvlrzh5/ URL this repo used to cite is dead; the
 * live path is /wp-content/uploads/. STATUTORY-SOURCES.md records the retrieval.)
 *
 * 1. THE COLUMN IS "ZAKAT AND DEPARTURE LEVY", NOT ZAKAT ALONE. Rule 5 is headed "Zakat and departure
 *    levy shall be treated as follows", and its table's column (b) is "Zakat and departure levy for
 *    current month (RM)". So the Umrah / religious-travel departure levy is offset by THIS function, on
 *    the same footing as zakat. We capture it on Form TP1 D1(b) and it currently reaches nothing —
 *    that is the over-deduction 72d1a390 reports, and the reporter's "single column" reading is correct.
 *
 * 2. THERE IS NO UNUSED-BALANCE CARRY-FORWARD, AND OUR OWN TICKET SAID THERE WAS. Column (d) is headed
 *    "Zakat and departure levy carried forward to the following month (value of Z)" — which reads like a
 *    carry-forward of the UNUSED part, and is not. Read the rows: (c) MTD 15.00, zakat 8.00, net 7.00,
 *    column (d) = 8.00; (d) MTD 120.00, zakat 100.00, net 20.00, column (d) = 100.00. Column (d) equals
 *    column (b) in every row, spent or not. It is the Z ACCUMULATOR taking the FULL amount — exactly what
 *    core/payroll.ts already does ("§E.5: full zakat accrues to Z"). Anything left after the additional
 *    leg is dropped, and dropping it is correct. Do not build a residual ledger.
 *
 * Rule 15 (printed p.35) governs what may be SHOWN: zakat deducted from remuneration "should appear in
 * the payslip and EA Form", while zakat claimed through Form TP1 "should not appear in the payslip and
 * EA Form due to employee himself paid directly to Pusat Zakat" and "is treated as zakat for current
 * month in the month claimed by the employee". So a TP1-sourced amount enters THIS offset and the Z
 * accumulator, and must NOT be folded into the payslip's zakat line or the EA — the two are different
 * money with the same effect on the month's tax.
 *
 * 45df860a — THE WORKING, not just the two answers. Between `mtdNormalCalc` and the figure on the
 * payslip sit FOUR steps that a reader cannot see and cannot infer: the §E.3 RM10 rule on each leg, and
 * then two zero-clamped subtractions. A screen that printed "normal + additional − zakat" would be
 * stating an expression that does not evaluate to the number beside it whenever either leg falls under
 * RM10 or the zakat exceeds the normal leg — so the intermediate legs are returned and recorded, and the
 * screen substitutes THESE.
 *
 * `applyZakatOffset` below keeps its exact two-member shape: the golden suite asserts it with `toEqual`,
 * and widening a return type to serve a screen is how a contract quietly acquires members nobody checks.
 */
export function zakatOffsetWorking(
  normalCalc: number,
  additionalCalc: number,
  zakatCurrent: number,
): {
  /** A — the normal leg after the §E.3 RM10 rule (below RM10 is not deducted at all). */
  flooredNormal: number;
  /** E — the additional leg after the same rule. */
  flooredAdditional: number;
  /** What is left of this month's zakat once the normal leg has absorbed all it can; it reduces E. */
  zakatLeftover: number;
  normal: number;
  additional: number;
} {
  const A = rm10Floor(normalCalc);
  const E = rm10Floor(additionalCalc);
  const z = Math.max(0, zakatCurrent);
  const normal = Math.max(0, round2(A - z));
  const leftover = Math.max(0, round2(z - A));
  const additional = Math.max(0, round2(E - leftover));
  return { flooredNormal: A, flooredAdditional: E, zakatLeftover: leftover, normal, additional };
}

/** The two answers alone — the shape the kernel and the golden tests have always seen. */
/**
 * 84c6bd0d — the §E.3 / §E.5 working on UNROUNDED legs, for the round-once-at-the-end order (owner sign-off
 * 2026-12-04). The RM10 rule is judged on each leg as it would be deducted (rounded up to 5 sen), so a leg
 * deducted before is deducted now and a leg below RM10 is still dropped; the leg itself stays at two
 * decimals. Identical to `zakatOffsetWorking` in every other respect.
 */
export function zakatOffsetWorkingExact(
  normalCalc: number,
  additionalCalc: number,
  zakatCurrent: number,
): ReturnType<typeof zakatOffsetWorking> {
  const A = ceil5sen(normalCalc) < 10 ? 0 : normalCalc;
  const E = ceil5sen(additionalCalc) < 10 ? 0 : additionalCalc;
  const z = Math.max(0, zakatCurrent);
  const normal = Math.max(0, round2(A - z));
  const leftover = Math.max(0, round2(z - A));
  const additional = Math.max(0, round2(E - leftover));
  return { flooredNormal: A, flooredAdditional: E, zakatLeftover: leftover, normal, additional };
}

export function applyZakatOffset(
  normalCalc: number,
  additionalCalc: number,
  zakatCurrent: number,
): { normal: number; additional: number } {
  const { normal, additional } = zakatOffsetWorking(normalCalc, additionalCalc, zakatCurrent);
  return { normal, additional };
}

export type PcbMonthResult = {
  /** MTD on normal remuneration for the month (post rounding + RM10 rule). */
  normal: number;
  /** MTD on additional remuneration (bonus) for the month (post rounding + RM10 rule). */
  additional: number;
  /** Amount to deduct this month. */
  total: number;
  /** 1.2.4 Zakat — the NORMAL-remuneration MTD BEFORE any zakat offset, post §E.2 ceil5sen, pre §E.3
   *  RM10-floor (the `mtdNormalCalc` value). The zakat 'percent_of_pcb' election multiplies this so the
   *  zakat figure tracks ordinary monthly tax only (bonus-month additional MTD excluded). Additive — does
   *  not change any other output. */
  normalPreZakat: number;
  /** Audit snapshot stamped into the payslip (reproducibility, ADR-0006). */
  snapshot: {
    calculationScheme?: PcbCalculationScheme | string;
    taxSchemeDeclarationId?: string;
    taxSelectionId?: string;
    taxSelectionVersion?: number;
    taxSelectionSource?: 'income_tax_resident';
    month: number;
    n: number;
    ytdNet: number;
    /** 4011903e — Y: accumulated remuneration for MTD purposes, before EPF. Absent on a slip stamped
     *  before this item, which is why every reader treats it as optional. */
    ytdGross?: number;
    /** 4011903e — prior months that fell back to `gross_pay` for want of a `bases.pcb` stamp. */
    ytdLegacyBaseSlips?: number;
    epfClaimed: number;
    pcbPaid: number;
    P1: number;
    P2?: number;
    /**
     * 169e3c24 — the RELIEF working behind P, recorded so a payslip can explain its own tax figure.
     *
     * Purely ADDITIVE keys inside the snapshot that is already stored on every payslip: no DDL, no
     * existing payslip rewritten, and every equality assertion over the other keys still holds because
     * both sides of a comparison gain the same fields.
     *
     * WHY IT MATTERS that this is stored rather than re-derived: an employee who marries or has a child
     * changes `category` / `children`, and a tax panel that re-derived the reliefs would then explain a
     * CLOSED payslip with a relief position that did not exist when it was calculated. Runs from this
     * change onward explain themselves exactly as they were computed; earlier ones fall back to the
     * employee's current position, and the panel must SAY which of the two it is showing.
     */
    reliefs: {
      individual: number;
      spouse: number;
      children: number;
      disabledIndividual: number;
      disabledSpouse: number;
      total: number;
      /** The optional-deduction / TP1 total (Σ LP) already netted off P beside the reliefs. */
      lp: number;
    };
    /**
     * 45df860a — THE REST OF THE WORKING. Same posture and the same reasons as `reliefs` above: purely
     * ADDITIVE keys inside a snapshot that is already stored on every payslip, so no DDL, no existing
     * payslip rewritten, and no equality assertion over the other keys disturbed.
     *
     * Every figure below was an in-scope local of `pcbMonth` that the function then threw away. Recording
     * them is what lets a screen restate the LHDN formula with THIS run's numbers substituted rather than
     * an approximation of them — the reader's complaint was that the stored working stopped short of the
     * bracket and the EPF legs, so the formula could not be closed.
     *
     * FORWARD-ONLY, AND THE ABSENCE MUST BE SAID OUT LOUD. A payslip processed before this shipped has a
     * snapshot with no `trace`, and there is no honest way to reconstruct one: back-deriving M/R/B from a
     * stored P would be a SECOND calculation, and the whole point of the snapshot is that there is only
     * ever one. `core/pcb-explain.ts` therefore reports a missing trace as "not recorded for this run"
     * and the screen prints that sentence — it never renders the missing legs as zeroes.
     */
    trace?: {
      schemeVersion?: 1;
      T?: number;
      T2?: number;
      /** LHDN Table 1 row that P₁ fell into, and the annual tax it yields. `B` is already the
       *  category-selected column (negative B encodes the RM400/RM800 rebate). */
      M: number;
      R: number;
      B: number;
      taxOnP1: number;
      /**
       * The s.48 category the B column was read from, and THE SPEC'S OWN Q AND C.
       *
       * ⚠️ r359 fda53352 — `childCount` WAS `num_children`, THE COUNT OF CHILD RECORDS, AND THAT IS NOT
       * WHAT C MEANS. LHDN's specification, printed p.10, defines the two letters of the QC term:
       * "Q  Deduction for qualifying children" and "C  Number of qualifying children"; printed p.27
       * decides C under the heading "Relief to be given AS IF THE EMPLOYEE HAS THIS NUMBER OF CHILDREN"
       * (4 / 4 / 4 / 8). So C is the WEIGHTED figure. The slip printed Q as the RM total and C as the
       * record count, and the two did not multiply to the relief on the same slip — for a disabled child
       * in higher education plus a child under 18 it read Q RM18,000 and C 2, whose product is RM36,000.
       *
       * THE MONEY DID NOT MOVE AND DOES NOT MOVE HERE. `reliefs.children` is and was the relief that was
       * netted off P; these two are what the slip CALLS it, and they now satisfy `q * c === reliefs
       * .children` by construction rather than by coincidence.
       */
      category: TaxCategory;
      /** C — the number of qualifying children in the spec's weighted sense. Fractional where a child's
       *  relief is shared 50/50, because `childReliefFor` halves such a child and the product must still
       *  reach the relief. The spec has no half child; a shared claim settles at the annual assessment. */
      childCount: number;
      /** Version 1 records exact qualifying C rather than the former monetary 2dp projection. */
      childCountVersion?: 1;
      /** Q — the deduction FOR ONE qualifying child, straight off the ruleset. */
      childDeductionPerChild: number;
      childWorking?: NonNullable<TaxProfile['childWorking']> & {
        disabledIndividual: boolean;
        disabledSpouse: boolean;
      };
      /** The remuneration legs exactly as they entered P₁. Y₂ IS Y₁ by construction — the projection
       *  assumes each remaining month repeats the current one — and is stored rather than left implied,
       *  because a reader checking `(Y₂−K₂)·n` cannot otherwise tell which figure was projected. */
      Y1: number;
      K1: number;
      Y2: number;
      K2: number;
      /** The additional-remuneration legs (Yₜ, Kₜ) and the estimated-EPF leg recomputed alongside them.
       *  All three are 0 for a month that paid no additional remuneration — which is the answer, not a
       *  gap: LHDN §D.2 does not run at all in that month. */
      Yt: number;
      Kt: number;
      K2t: number;
      /** Accumulators the snapshot did not already carry: Z (zakat paid via salary in PRIOR months),
       *  Σ LP and LP₁ split out of the combined `reliefs.lp`, and this month's own zakat (the §E.5
       *  offset). ∑(Y−K) is `ytdNet`, K is `epfClaimed` and X is `pcbPaid`, all above. */
      Z: number;
      lpAccumulated: number;
      lpCurrent: number;
      zakatCurrent: number;
      /** §D.2 Step 3 and Step 1[E]. Present ONLY when additional remuneration was paid, because those
       *  two steps only run then — an absent key means "this month had no additional remuneration",
       *  which is a different statement from "zero". */
      totalTaxYear?: number;
      totalMtdYear?: number;
      /** The two MTD legs as the formula produced them: post §E.1 truncation, BEFORE the §E.3 RM10 floor
       *  and the §E.5 zakat offset. With `roundingVersion: 2` (84c6bd0d) they are unrounded and the 5-sen
       *  round-up is applied once to `mtdBeforeRounding`; without it (every earlier payslip) each leg was
       *  already rounded up to 5 sen here. */
      mtdNormalCalc: number;
      mtdAdditionalCalc: number;
      /** …and the SAME two legs after the §E.3 RM10 rule (A and E in the spec's own tables), plus the
       *  zakat left over once the normal leg absorbed what it could. Without these three the last line
       *  of the working — legs → RM10 rule → zakat offset → the deducted figure — cannot be written as
       *  an expression that evaluates to the deducted figure, which is the only kind worth printing. */
      mtdNormalFloored: number;
      mtdAdditionalFloored: number;
      zakatLeftover: number;
      /** 84c6bd0d — present from the round-once order on; see `mtdNormalCalc`. */
      roundingVersion?: 2;
      /** 84c6bd0d — net normal + net additional before the single 5-sen round-up to the deducted total. */
      mtdBeforeRounding?: number;
    };
  };
};

/**
 * Item d64d0df4 — one employee's keyed child-relief GRID → the total child deduction in RM.
 *
 * The grid is `{ <s.48 category>: { full: n, half: n } }`, exactly as stored on
 * employee_statutory_my.child_relief_table. `full` is the count of children claimed at 100%, `half` the
 * count claimed at 50% (LHDN: 100% to one parent, or 50% each when parents split the claim), so a half
 * child is worth exactly half the category's amount — no rounding is applied here, because the
 * projection of P is truncated once, downstream, exactly as it is today.
 *
 * WHERE THE AMOUNTS COME FROM: the RULESET (`pcb.reliefs.childByCategory`), falling back to the pack's
 * built-in map when the resolved ruleset predates 2026.7 — the same optional-with-fallback shape
 * `hrdfLevy` uses. A category present in the grid but absent from BOTH maps contributes nothing rather
 * than throwing: an unknown key is a data error, not a reason to fail a payroll run, and the setter
 * already drops unknown keys on write.
 *
 * This is a PURE function on the pack surface (`pack.payroll.childReliefAmountFor`) so the kernel never
 * names a Malaysian relief figure; it hands the grid + the resolved reliefs back to the pack.
 */
export function childReliefAmountFor(
  table: unknown,
  reliefs?: StatutoryRuleset['pcb']['reliefs'],
): number {
  // 04b88724 (r340 fix pass) — THE WALK MOVED, THE ANSWER DID NOT. This is now one field of
  // `childReliefFor`'s return value, which also carries the qualifying-children COUNT and the per-line
  // working. Before the move, three places multiplied category counts by category prices — here,
  // core/dependents.ts and the Identification & Tax card — and the card's copy under-stated the relief it
  // printed on screen. One derivation, in ./child-relief.ts; the money and the count are two fields of one
  // value and cannot come apart. Every input this returned a figure for returns the identical figure.
  return childReliefFor({ from: 'table', table, prices: childReliefPrices(reliefs) }).amountRM;
}

/**
 * One month's PCB under the full computerised method. `monthlyWage` is Y₁ (taxable cash, incl.
 * OT, prorated actual); `epfMonthly` the actual employee EPF on it; `additional`/`epfOnAdditional`
 * the bonus (Yₜ/Kₜ). `month` is the calendar month of the pay period (1–12).
 */
export function pcbMonth(p: {
  calculationScheme?: Exclude<PcbCalculationScheme, 'non_resident'>;
  taxSchemeDeclarationId?: string;
    taxSelectionId?: string;
    taxSelectionVersion?: number;
    taxSelectionSource?: 'income_tax_resident';
  monthlyWage: number;
  epfMonthly: number;
  month: number;
  profile?: TaxProfile;
  acc?: PcbAccumulators;
  additional?: number;
  epfOnAdditional?: number;
  /** LP₁ — current-month TP1 optional deductions. */
  lpCurrent?: number;
  /** Zakat paid via salary deduction this month — offsets the MTD per §E.5. */
  zakatCurrent?: number;
  /** PCB bands + reliefs (ADR-0019); defaults to the verified built-in set. */
  pcb?: StatutoryRuleset['pcb'];
}): PcbMonthResult {
  const scheme = p.calculationScheme ?? 'resident';
  if (!['resident', 'rep', 'knowledge_worker', 'c_suite'].includes(scheme)) throw new StatutoryRulesetMalformedError('Invalid resident PCB scheme');
  const category: TaxCategory = p.profile?.category ?? 1;
  if (scheme !== 'resident' && ![1,2,3].includes(category)) throw new StatutoryRulesetMalformedError('Invalid incentive PCB tax category');
  const children = p.profile?.children ?? 0;
  const acc = p.acc ?? PCB_ZERO_ACC;
  const month = Math.min(12, Math.max(1, Math.trunc(p.month)));
  const n = 12 - month; // balance of months AFTER the current one
  const pcb = p.pcb ?? DEFAULT_MY_STATUTORY.pcb;
  // 07fa93d7 — an optional figure this body omits falls back to the built-in set of the body's OWN tax year.
  const builtIn = builtInPcbFor(pcb);
  const cap = pcb.reliefs.epfReliefCap;
  // d64d0df4 — the further OKU deduction. Read from the RULESET (the pack / an admin override), falling
  // back to the verified built-in when the ruleset predates 2026.6 — the same shape `hrdfLevy` uses for
  // rules.hrdf, so a relief amount is never an inline constant in the calculation. Applied ONLY when this
  // employee is flagged, so an unflagged employee's P is arithmetically identical to before.
  const disabledRelief = p.profile?.disabled
    ? (pcb.reliefs.disabledIndividual ?? builtIn.reliefs.disabledIndividual ?? 0)
    : 0;
  // d64d0df4 — the further deduction for a DISABLED SPOUSE. Read from the RULESET with the same
  // optional-with-fallback shape as `disabledIndividual` above, and GATED TO CATEGORY 2 exactly as the
  // `spouse` deduction beside it is: a single (cat 1) or spouse-working/divorced/widowed (cat 3)
  // employee has no spouse deduction to add to, so the flag is stored and shown but moves nothing.
  const disabledSpouseRelief =
    p.profile?.disabledSpouse && category === 2
      ? (pcb.reliefs.disabledSpouse ?? builtIn.reliefs.disabledSpouse ?? 0)
      : 0;
  // d64d0df4 — the child leg. `childReliefAmount` is supplied ONLY for an employee in 'auto_table'
  // child-relief mode, where the caller has already worked the total out category by category from the
  // ruleset's `childByCategory` map (halving any 50%-share child). For every other employee it is
  // undefined and this is `children * perChild` — the identical expression that was here before.
  assertChildReliefConfigurationMY(pcb.reliefs, builtIn.reliefs);
  const childRelief = childReliefAllowed(category)
    ? (p.profile?.childReliefAmount ?? children * pcb.reliefs.perChild)
    : 0;
  // With Q zero, a weighted declaration's C cannot be recovered from its zero money. Require the
  // exact owner result rather than inventing the physical head count for a category-priced claim.
  if (childReliefAllowed(category) && pcb.reliefs.perChild === 0 && p.profile?.childReliefAmount != null && p.profile.childReliefCount == null)
    throw new ChildReliefConfigurationError();
  const childCount = !childReliefAllowed(category) ? 0 : p.profile?.childReliefCount ??
    (pcb.reliefs.perChild > 0 ? childRelief / pcb.reliefs.perChild : children);
  if (!Number.isFinite(childCount) || childCount < 0 || Math.abs(childCount * pcb.reliefs.perChild - childRelief) > 0.0000001)
    throw new ChildReliefConfigurationError();
  const reliefs =
    pcb.reliefs.individual +
    (category === 2 ? pcb.reliefs.spouse : 0) +
    childRelief +
    disabledRelief +
    disabledSpouseRelief;
  const lp = (acc.lpAccumulated ?? 0) + (p.lpCurrent ?? 0);
  const Z = acc.zakatPaid ?? 0;
  const X = acc.pcbPaid;
  const Y1 = p.monthlyWage;
  const K = Math.min(acc.epfClaimed, cap);
  const K1 = Math.min(p.epfMonthly, Math.max(0, cap - K));

  // Step 1 — MTD on net NORMAL remuneration (additional remuneration excluded).
  const K2n = n > 0 ? trunc2(Math.min((cap - K - K1) / n, K1)) : 0;
  const P1 = trunc2(acc.netRemuneration + (Y1 - K1) + (Y1 - K2n) * n - reliefs - lp);
  // 45df860a — the bracket is now KEPT rather than consumed inline. `bracket.tax` is the exact number
  // `annualTaxFor` used to return, so this line is arithmetically identical to the one it replaces.
  // The P/history/EPF/TP1 owner is shared. Only the annual tax map differs by approved scheme.
  // §D.2 and the incentive-section Yt footnote retain the normal/additional five-step split.
  const incentive = pcb.incentive ?? builtIn.incentive ?? MY_PCB_INCENTIVE;
  if (scheme !== 'resident' && (['rate', 'rebateThreshold', 'rebateCat13', 'rebateCat2'] as const).some(k => typeof incentive[k] !== 'number' || !Number.isFinite(incentive[k]) || incentive[k] < 0) || (scheme !== 'resident' && incentive.rate > 1)) {
    throw new StatutoryRulesetMalformedError('Invalid incentive PCB table');
  }
  const rebateFor = (P: number) => scheme === 'c_suite' || P > incentive.rebateThreshold
    ? 0 : category === 2 ? incentive.rebateCat2 : incentive.rebateCat13;
  const annualFor = (P: number) => scheme === 'resident' ? annualTaxFor(P, category, pcb.bands)
    : { M: 0, R: incentive.rate, B: -rebateFor(P), tax: Math.max(0, P * incentive.rate - rebateFor(P)) };
  const bracket = annualFor(P1);
  // 84c6bd0d (owner sign-off 2026-12-04, ADR-0014 addendum) — [C] IS KEPT AT TWO DECIMALS, NOT ROUNDED HERE.
  // The LHDN calculation slip carries C unrounded through Step 1[E] (MTD(B)) and the current-month zakat, and
  // rounds up to 5 sen once, on the amount deducted. Rounding C here first put up to 4 sen × (n + 1) into
  // MTD(B) and left an odd-sen zakat month off a 5-sen multiple. `mtdNormalRounded` is the old figure, kept
  // only for the 'percent_of_pcb' zakat election (`normalPreZakat`), whose meaning does not change.
  const mtdNormalCalc = trunc2(Math.max(0, (bracket.tax - (Z + X)) / (n + 1)));
  const mtdNormalRounded = ceil5sen(mtdNormalCalc);

  // Steps 2–4 — additional remuneration via the year-total difference.
  const Yt = Math.max(0, p.additional ?? 0);
  let additionalCalc = 0;
  let P2: number | undefined;
  // 45df860a — hoisted out of the branch so the snapshot can record them. They stay 0/undefined for a
  // month with no additional remuneration, which is exactly what the branch not running means.
  let Kt = 0;
  let K2a = 0;
  let totalTaxYear: number | undefined;
  let totalMtdYear: number | undefined;
  if (Yt > 0) {
    Kt = Math.min(p.epfOnAdditional ?? 0, Math.max(0, cap - K - K1));
    K2a = n > 0 ? trunc2(Math.min((cap - K - K1 - Kt) / n, K1)) : 0;
    P2 = trunc2(acc.netRemuneration + (Y1 - K1) + (Y1 - K2a) * n + (Yt - Kt) - reliefs - lp);
    totalTaxYear = annualFor(P2).tax; // Step 3
    totalMtdYear = trunc2(X + mtdNormalCalc * (n + 1)); // Step 1[E] — MTD(B)
    // Step 4 — MTD(C) = CS − [MTD(B) + Z]. 84c6bd0d: this read `CS − MTD(B) + Z` from ADR-0014 until
    // 2026-12-04. The spec's prose ("total tax − total MTD + zakat which has been paid") was taken literally;
    // its own worked example brackets it (RM2,011.50 − [RM1,284.00 + RM0.00]) and the LHDN slip prints
    // CS − [MTD(B) + Accumulated Zakat]. MTD(B) already has Z taken out through [C], so adding Z back over-
    // deducted twice the year's accumulated zakat in every additional-remuneration month.
    additionalCalc = trunc2(Math.max(0, totalTaxYear - (totalMtdYear + Z)));
  }

  // §E.5: current-month zakat offsets normal first, remainder offsets additional. The WORKING form is
  // called (identical arithmetic — `applyZakatOffset` is now a two-member view of it) so the RM10-floored
  // legs and the zakat remainder can be recorded instead of thrown away with everything else.
  const offset = zakatOffsetWorkingExact(mtdNormalCalc, additionalCalc, p.zakatCurrent ?? 0);
  // §E.2 — rounded up to the next 5 sen ONCE, on what is deducted (84c6bd0d). The two reported legs still sum
  // to the total: the normal leg is rounded up on its own and the additional leg takes the rest, so a month
  // with no additional remuneration reports exactly the normal figure it always did.
  const total = ceil5sen(round2(offset.normal + offset.additional));
  const normal = Math.min(total, ceil5sen(offset.normal));
  const additional = round2(total - normal);
  return {
    normal,
    additional,
    total,
    // 1.2.4 Zakat — the pre-offset normal MTD rounded up to 5 sen, exactly as before 84c6bd0d, so the
    // percent-of-PCB election multiplies the same figure it always has.
    normalPreZakat: mtdNormalRounded,
    snapshot: {
      calculationScheme: scheme,
      ...(p.taxSchemeDeclarationId ? {taxSchemeDeclarationId:p.taxSchemeDeclarationId} : {}),
      ...(p.taxSelectionId ? {taxSelectionId:p.taxSelectionId,taxSelectionVersion:p.taxSelectionVersion,taxSelectionSource:p.taxSelectionSource} : {}),
      month,
      n,
      ytdNet: round2(acc.netRemuneration),
      // 4011903e — Y, STORED rather than reconstructed. core/pcb-explain.ts printed a labelled
      // "not recorded separately" row because adding `ytdNet + epfClaimed` back together would have been
      // correct arithmetic producing a figure this system never wrote down, and a guard in
      // test/7f251381-pcb-lhdn-worksheet.test.ts refuses exactly that sum. It is written down now, by the
      // same replay that produced ytdNet, so the row can print a figure instead of an apology.
      // Undefined when the caller did not supply it — the old row still renders in that case.
      ...(acc.grossRemuneration == null ? {} : { ytdGross: round2(acc.grossRemuneration) }),
      ...(acc.legacyBaseSlips ? { ytdLegacyBaseSlips: acc.legacyBaseSlips } : {}),
      epfClaimed: round2(K),
      pcbPaid: round2(X),
      P1,
      ...(P2 !== undefined ? { P2 } : {}),
      // 169e3c24 — the relief legs exactly as they entered `reliefs` above, so the tax panel restates the
      // arithmetic that ran rather than an approximation of it.
      reliefs: {
        individual: pcb.reliefs.individual,
        spouse: category === 2 ? pcb.reliefs.spouse : 0,
        children: round2(childRelief),
        disabledIndividual: disabledRelief,
        disabledSpouse: disabledSpouseRelief,
        total: round2(reliefs),
        lp: round2(lp),
      },
      // 45df860a — the rest of the working. Every member was already computed above; none of them is
      // derived here, and none of them is rounded differently from the value that entered the formula.
      trace: {
        ...(scheme === 'resident' ? {} : { schemeVersion: 1 as const, ...(scheme === 'c_suite' ? {} : { T: rebateFor(P1), ...(P2 === undefined ? {} : { T2: rebateFor(P2) }) }) }),
        M: bracket.M,
        R: bracket.R,
        B: bracket.B,
        taxOnP1: round2(bracket.tax),
        category,
        // r359 — C from the money, not from `children` (which is `num_children`, the record count).
        // `childRelief` is what was actually deducted, weighted by the s.48 grid where one applies, so
        // dividing by the per-child figure gives the spec's C and keeps Q x C === the relief exactly.
        childCount,
        childCountVersion: 1,
        childDeductionPerChild: pcb.reliefs.perChild,
        ...(p.profile?.childWorking ? {
          childWorking: {
            ...structuredClone(p.profile.childWorking),
            // A supplied declaration is preserved, but its contributions must match the actual C.
            ...(!childReliefAllowed(category) ? {
              rows: p.profile.childWorking.rows.map(row => ({ ...row, units: 0, amountRM: 0 })),
              categoryUnits: Object.fromEntries(Object.keys(p.profile.childWorking.categoryUnits).map(key => [key, 0])),
            } : {}),
            disabledIndividual: p.profile.disabled ?? false,
            disabledSpouse: p.profile.disabledSpouse ?? false,
          },
        } : {}),
        Y1,
        K1: round2(K1),
        // Y₂ = Y₁: the projection repeats the current month across the balance of the year.
        Y2: Y1,
        K2: K2n,
        Yt,
        Kt: round2(Kt),
        K2t: K2a,
        Z: round2(Z),
        lpAccumulated: round2(acc.lpAccumulated ?? 0),
        lpCurrent: round2(p.lpCurrent ?? 0),
        zakatCurrent: round2(Math.max(0, p.zakatCurrent ?? 0)),
        ...(totalTaxYear !== undefined ? { totalTaxYear: round2(totalTaxYear) } : {}),
        ...(totalMtdYear !== undefined ? { totalMtdYear: round2(totalMtdYear) } : {}),
        mtdNormalCalc,
        mtdAdditionalCalc: additionalCalc,
        mtdNormalFloored: offset.flooredNormal,
        mtdAdditionalFloored: offset.flooredAdditional,
        zakatLeftover: offset.zakatLeftover,
        // 84c6bd0d — marks a working whose C, MTD(B), A and E are unrounded and whose 5-sen round-up is the
        // last step (`mtdBeforeRounding` → the deducted total). Absent on every earlier payslip, whose legs
        // were rounded first; the detail page reads its notes from this marker.
        roundingVersion: 2 as const,
        mtdBeforeRounding: round2(offset.normal + offset.additional),
      },
    },
  };
}

/**
 * ADR-0029 group-PCB allocation. When one person holds concurrent employments across the group's
 * companies, their month is taxed ONCE on the combined remuneration (a single `pcbMonth`), then the
 * resulting `total` / `additional` MTD is split back across the employments pro-rata to each one's
 * taxable share (normal: Y₁−K₁; bonus: Yₜ). §E rounding is already applied to the person total by
 * `pcbMonth`; here each slice is rounded to 2dp and the **residual is pinned to the largest-share
 * employment** so the slices sum to the combined total to the sen. Pure + golden-tested; the kernel calls
 * this only when `pcb_aggregation_mode = 'group_coordinated'` (gated, default off — Slice 2 wires it).
 */
export function allocatePcb(
  total: number,
  additional: number,
  shares: { employmentId: string; normalShare: number; bonusShare: number }[],
): Map<string, { pcb: number; pcbBonus: number }> {
  const split = (amount: number, weightOf: (s: (typeof shares)[number]) => number): Map<string, number> => {
    const out = new Map<string, number>();
    if (shares.length === 0) return out;
    const weights = shares.map((s) => ({ id: s.employmentId, w: Math.max(0, weightOf(s)) }));
    const totalW = weights.reduce((a, b) => a + b.w, 0);
    // The employment carrying the rounding residual: largest weight (first, when all weights are 0).
    let residualId = weights[0].id;
    let maxW = -1;
    for (const x of weights) if (x.w > maxW) { maxW = x.w; residualId = x.id; }
    let assigned = 0;
    for (const x of weights) {
      if (x.id === residualId) { out.set(x.id, 0); continue; }
      const v = totalW > 0 ? round2((amount * x.w) / totalW) : 0;
      out.set(x.id, v);
      assigned = round2(assigned + v);
    }
    out.set(residualId, round2(amount - assigned));
    return out;
  };
  const pcbBy = split(total, (s) => s.normalShare);
  const bonusBy = split(additional, (s) => s.bonusShare);
  const result = new Map<string, { pcb: number; pcbBonus: number }>();
  for (const s of shares) {
    result.set(s.employmentId, { pcb: pcbBy.get(s.employmentId) ?? 0, pcbBonus: bonusBy.get(s.employmentId) ?? 0 });
  }
  return result;
}

/**
 * ADR-0029 group coordinator (gated, default off — the kernel calls this only under the coordination flag;
 * the in-kernel peer-slip read + fail-closed wiring is the integration slice). Tax a person's month ONCE
 * on the COMBINED remuneration across their concurrent employments (one `pcbMonth`), then allocate the
 * resulting MTD back per employment (`allocatePcb`). The combined MTD is ≥ the sum of the per-employment
 * MTDs (progressive tax), so per-employer filing UNDER-deducts — this returns the correct combined-month
 * figure, split so the slices sum to it. The EPF relief K is capped ONCE on the combined inputs inside
 * `pcbMonth`. EPF/SOCSO/EIS are NOT coordinated (correctly per-employer); only `pcb`/`pcbBonus` change.
 */
export function coordinatedPcbForPerson(
  employments: {
    employmentId: string;
    monthlyWage: number;
    epfMonthly: number;
    additional?: number;
    epfOnAdditional?: number;
    acc?: PcbAccumulators;
    lpCurrent?: number;
    zakatCurrent?: number;
  }[],
  shared: { month: number; profile?: TaxProfile; pcb?: StatutoryRuleset['pcb'];taxApplicable?:boolean },
): {
  combinedMtd: number;
  combinedAdditional: number;
  byEmployment: Map<string, { pcb: number; pcbBonus: number }>;
  /** 45df860a — the PRE-SPLIT person-level working. The coordinator taxes the month ONCE on the combined
   *  remuneration, so the formula, the bracket and every leg belong to the PERSON, not to any one
   *  employment: a trace per slice would restate a calculation that never ran. Returned rather than
   *  discarded so the kernel slice that wires coordination has one snapshot to stamp on the slips it
   *  splits. Additive — the three existing members are unchanged. */
  snapshot: PcbMonthResult['snapshot']|null;
} {
  if(shared.taxApplicable===false)return {combinedMtd:0,combinedAdditional:0,byEmployment:new Map(employments.map(e=>[e.employmentId,{pcb:0,pcbBonus:0}])),snapshot:null};
  const sum = (f: (e: (typeof employments)[number]) => number | undefined) =>
    employments.reduce((a, e) => a + (f(e) ?? 0), 0);
  const combinedAcc: PcbAccumulators = {
    netRemuneration: sum((e) => e.acc?.netRemuneration),
    epfClaimed: sum((e) => e.acc?.epfClaimed), // K capped ONCE at the annual relief inside pcbMonth
    pcbPaid: sum((e) => e.acc?.pcbPaid),
    zakatPaid: sum((e) => e.acc?.zakatPaid),
    lpAccumulated: sum((e) => e.acc?.lpAccumulated),
  };
  const m = pcbMonth({
    monthlyWage: sum((e) => e.monthlyWage),
    epfMonthly: sum((e) => e.epfMonthly),
    month: shared.month,
    profile: shared.profile,
    acc: combinedAcc,
    additional: sum((e) => e.additional),
    epfOnAdditional: sum((e) => e.epfOnAdditional),
    lpCurrent: sum((e) => e.lpCurrent),
    zakatCurrent: sum((e) => e.zakatCurrent),
    pcb: shared.pcb,
  });
  const shares = employments.map((e) => ({
    employmentId: e.employmentId,
    normalShare: Math.max(0, e.monthlyWage - e.epfMonthly),
    bonusShare: Math.max(0, e.additional ?? 0),
  }));
  return {
    combinedMtd: m.total,
    combinedAdditional: m.additional,
    byEmployment: allocatePcb(m.total, m.additional, shares),
    snapshot: m.snapshot,
  };
}

/**
 * All statutory contributions for a monthly wage. `profile` defaults to Category 1 (single).
 * `additional` is a bonus / additional remuneration paid this month: subject to EPF (rate by the
 * normal wage) and PCB (difference method), but EXCLUDED from SOCSO and EIS.
 *
 * `overtime` is the month's OT pay. Agency bases differ (STATUTORY-SOURCES.md §6):
 * EPF EXCLUDES overtime (KWSP non-liable list); SOCSO and EIS INCLUDE it (PERKESO wages
 * definition); PCB taxes all cash remuneration. `wage` must therefore be EX-overtime.
 */
export function statutory(
  wage: number,
  profile?: TaxProfile,
  additional = 0,
  overtime = 0,
  /** PCB context: pay-period month (1–12), the year's accumulators (ADR-0014), and this
   *  month's TP1 deduction / zakat inputs. Defaults to January-with-no-priors. */
  pcbCtx?: { month?: number; acc?: PcbAccumulators; lpCurrent?: number; zakatCurrent?: number },
  /** Employee attributes the engine derives: SOCSO category (2 = age 60+, employer-only),
   *  EIS eligibility (false at 60+, or the profile flag), residency (non-residents: flat 30%),
   *  and the EPF contribution-mode election (Wave 2B; i-Topup / exempt). */
  opts?: {
    socsoCategory?: 1 | 2;
    eisEligible?: boolean;
    /** Item 5a461b99 — "Subject to SOCSO" / "Subject to SKBBK". Unchecked ⇒ that scheme is not contributed
     *  (zero employer + employee legs). Both default TRUE so existing callers/golden tests are byte-identical
     *  (SOCSO + the mandatory SKBBK leg stay on). Gated here so the REPORTED figure is zero when exempt. */
    subjectToSocso?: boolean;
    subjectToSkbbk?: boolean;
    resident?: boolean;
    taxCircumstance?: SavedTaxCircumstance;
    /** Legacy non-resident 30% option. Approved incentives require calculationScheme. */
    flatTaxRate?: number | null;
    calculationScheme?: PcbCalculationScheme | string;
    taxSchemeDeclarationId?: string;
    taxSelectionId?: string;
    taxSelectionVersion?: number;
    taxSelectionSource?: 'income_tax_resident';
    /** ADR 0183 — the HR-entered number of a custom PCB scheme, from the employer-scoped selection: `amount`
     *  (RM) for custom_fixed, `rate` (percent) for custom_rate. Required by those two schemes, read by no other. */
    customPcb?: { amount: number | null; rate: number | null };
    epfElection?: EpfElection;
    /** Employee age + citizenship select the EPF rule (Part A / Part E senior / non-citizen 2%/2%). */
    epfAge?: number | null;
    epfCitizenship?: EpfCitizenship;
    epfWageMonth?: string;
    // ── Feedback 017d9c25 (r187) — PER-AGENCY BASE CARVE-OUTS ──────────────────────────────────────
    // `wage` / `additional` / `overtime` keep their meanings EXACTLY (the whole golden suite is pinned
    // to them). These four numbers say how much of that money a specific agency's base must NOT (or
    // must ALSO) see, because the pay item carrying it is ticked in/out of that agency.
    //
    // WHY THEY EXIST. Before r187 a pay item's `pcb_remuneration_type` decided which statutory pot the
    // amount fell into and the EPF / SOCSO-EIS ticks were not read at all once it was declared. An
    // allowance ticked "not subject to EPF" but classified 'normal' still landed in the EPF wage; an
    // overtime code ticked "not EPF, yes SOCSO" but classified 'additional' was charged EPF AND left
    // out of SOCSO — backwards in both directions. The kernel now routes by the declaration (which is
    // a PCB question: Y1 vs Yt) and carves the bases by the ticks (which is the agency question).
    //
    // ALL DEFAULT 0 ⇒ byte-identical for every existing caller and every golden test.
    /** Money inside `wage` that is NOT EPF-liable (a 'normal'-stream item ticked not-subject-to-EPF). */
    epfWageExcluded?: number;
    /** Money inside `additional` that is NOT EPF-liable (an 'additional'-stream item ticked not-subject-to-EPF). */
    epfAdditionalExcluded?: number;
    /** Money inside `wage` that is NOT SOCSO/EIS-liable (a 'normal'-stream item ticked not-subject-to-SOCSO/EIS). */
    socsoWageExcluded?: number;
    /** Money inside `additional` that IS SOCSO/EIS-liable (an 'additional'-stream item ticked subject-to-SOCSO/EIS —
     *  the overtime-classified-as-additional case). The only carve-out that ADDS a contribution. */
    socsoWageExtra?: number;
    // ── 2026-11-13 owner decisions A/B — THE EPF STREAM IS DECIDED BY THE EPF TICKS ALONE ─────────────
    // The PCB remuneration type ('normal' | 'additional') is a PCB-only classification (Y1 vs Yt). EPF has
    // normal wages only, except money on an item ticked "EPF Bonus 2012". And a pay item's PCB exemption
    // (pcb_exemption_code) is an INCOME-TAX exemption only: the exempt slice is paid outside `wage` and
    // `additional` (the kernel's untaxed cash bucket) but EPF / SOCSO / EIS / SKBBK still follow the item's
    // own ticks on the WHOLE amount. These four numbers carry that money into the agency bases WITHOUT
    // touching `pcbWage` / `pcbAdditional`. ALL DEFAULT 0 ⇒ byte-identical for every existing caller.
    /** Money inside `additional` that IS EPF NORMAL wages (an 'additional'-classified item ticked EPF and not
     *  EPF Bonus 2012). The kernel also lists it in `epfAdditionalExcluded`, so it moves streams, never doubles. */
    epfWageExtra?: number;
    /** PCB-exempt money (in neither `wage` nor `additional`) that IS EPF normal wages (ticked EPF, not EPF Bonus 2012). */
    exemptEpfWage?: number;
    /** PCB-exempt money that IS EPF bonus wages (ticked EPF Bonus 2012). */
    exemptEpfAdditional?: number;
    /** PCB-exempt money that IS SOCSO/EIS/SKBBK wages (ticked SOCSO/EIS, not EPF Bonus 2012). */
    exemptSocsoWage?: number;
    // ── Feedback 2333b7fb (r193) — DEDUCTION-SIDE BASE REDUCTIONS ─────────────────────────────────────
    // The r187 carve-outs above all describe money that is INSIDE `wage`/`additional` and must be taken
    // back out of one agency's base. These four describe money that is NOT inside `wage` at all: a
    // kind='deduction' pay item (unpaid leave, absence, short notice) whose amount was subtracted from
    // take-home AFTER every contribution was computed, while its own EPF / SOCSO / PCB / HRDF boxes were
    // read by nothing. Ticked, the item now reduces each base whose box it carries — judged separately,
    // one box per agency, exactly as the operator set them.
    //
    // ⚠️ PCB IS CARVED HERE AND IS NOT AN OVERSIGHT — it is a DELIBERATE ASYMMETRY WITH r187, and the
    // next reader will otherwise "fix" it back to match the comment above. For an EARNING the money is
    // still taxable remuneration, so r187 correctly leaves the PCB base alone: the ticks there answer
    // "which agency is liable", never "was this earned". For a DEDUCTION the money WAS NEVER EARNED —
    // an unpaid-leave day is pay that did not happen — so the remuneration LHDN taxes legitimately
    // falls with it. Removing `pcbWageDeduction` would tax an employee on wages they never received.
    //
    // ALL DEFAULT 0 ⇒ byte-identical for every existing caller and every golden test.
    /** Deduction money to take OUT of the EPF wage base (item ticked "subject to EPF"). */
    epfWageDeduction?: number;
    /** Deduction money to take OUT of the SOCSO/EIS/SKBBK base (item ticked "subject to SOCSO/EIS"). */
    socsoWageDeduction?: number;
    /** Deduction money to take OUT of the PCB remuneration base (item ticked "subject to PCB"). */
    pcbWageDeduction?: number;
    /** Explicit reviewed history basis; affects PCB alone, never cash/EPF/SOCSO/EIS/HRDF. */
    pcbCashNormalOverride?: number;
    pcbAdditionalOverride?: number;
    /** PCB-only taxable normal remuneration; never an agency/cash wage. */
    pcbNonCashNormal?: NonCashAmounts;
    /** Board 8edeef41 (2026-11-25 amendment of ADR-0090) — PCB-only taxable BIK/VOLA on the ADDITIONAL stream. It
     *  joins Yt (`pcbAdditional`, the section D.2 P2 path) and nothing else: it is not in `additional`, so it adds no
     *  EPF, SOCSO, EIS or SKBBK, and therefore nothing to Kt. Absent ⇒ byte-identical for every existing caller. */
    pcbNonCashAdditional?: NonCashAmounts;
    /** Item 69d6ed3c — ask for `statutoryTrace` v1 on the result. Absent ⇒ no trace key at all, so every
     *  caller that does not ask gets a byte-identical result. Read by no arithmetic. */
    trace?: StatutoryTraceRequest;
  },
  /** The active statutory ruleset (ADR-0019); defaults to the verified built-in set. */
  rules: StatutoryRuleset = DEFAULT_MY_STATUTORY,
) {
  const cashWage = round2(wage + Math.max(0, overtime)); // wages incl. OT (SOCSO/EIS/PCB base)
  // Feedback 017d9c25 — the agency bases after the EARNING-side pay-item ticks are honoured. PCB is
  // deliberately NOT carved by those: every one of those items is still taxable remuneration (their
  // ticks are about EPF/PERKESO liability, not about tax), so `epfWageExcluded` / `socsoWageExcluded` /
  // `socsoWageExtra` never touch `pcbWage` below.
  // Feedback 2333b7fb — …and the DEDUCTION-side reductions, subtracted at the same points and clamped
  // the same way. `pcbWageDeduction` IS applied to `pcbWage`, and that asymmetry with r187 is the whole
  // point: an earning is remuneration that WAS received, a ticked deduction is wage that was NOT. Read
  // the opts doc block before changing either half.
  // 2026-11-13 — the EPF-stream and PCB-exemption extras (see the opts block) join the agency bases here and
  // NOWHERE ELSE: `pcbWage` / `pcbAdditional` below never read them, so PCB and the Y1/Yt split are unchanged.
  const epfWage = Math.max(
    0,
    round2(
      wage -
        Math.max(0, opts?.epfWageExcluded ?? 0) -
        Math.max(0, opts?.epfWageDeduction ?? 0) +
        Math.max(0, opts?.epfWageExtra ?? 0) +
        Math.max(0, opts?.exemptEpfWage ?? 0),
    ),
  );
  const epfAdditional = Math.max(
    0,
    round2(additional - Math.max(0, opts?.epfAdditionalExcluded ?? 0) + Math.max(0, opts?.exemptEpfAdditional ?? 0)),
  );
  const socsoWage = Math.max(
    0,
    round2(
      cashWage -
        Math.max(0, opts?.socsoWageExcluded ?? 0) +
        Math.max(0, opts?.socsoWageExtra ?? 0) +
        Math.max(0, opts?.exemptSocsoWage ?? 0) -
        Math.max(0, opts?.socsoWageDeduction ?? 0),
    ),
  );
  /** The cash remuneration PCB is charged on. Identical to `cashWage` unless a ticked deduction says
   *  some of that wage was never earned this month (unpaid leave / absence / short notice). */
  for (const override of [opts?.pcbCashNormalOverride,opts?.pcbAdditionalOverride])
    if (override!==undefined && (!Number.isFinite(override)||override<0)) throw new StatutoryRulesetMalformedError('Invalid reviewed PCB remuneration basis');
  const pcbCashWage = opts?.pcbCashNormalOverride ?? Math.max(0, round2(cashWage - Math.max(0, opts?.pcbWageDeduction ?? 0)));
  const benefit = opts?.pcbNonCashNormal;
  if (benefit && (![benefit.bik,benefit.vola].every(n=>Number.isFinite(n)&&n>=0))) throw new StatutoryRulesetMalformedError('Invalid PCB non-cash normal remuneration');
  const additionalBenefit = opts?.pcbNonCashAdditional;
  if (additionalBenefit && (![additionalBenefit.bik,additionalBenefit.vola].every(n=>Number.isFinite(n)&&n>=0))) throw new StatutoryRulesetMalformedError('Invalid PCB non-cash additional remuneration');
  // Yt: the cash additional remuneration (or its reviewed override) plus any additional-stream benefit. The benefit
  // never reaches `epfAdditional` above, so `epfOnBonus` (Kt) below is the EPF on the cash bonus alone.
  const pcbAdditional = additionalBenefit
    ? round2((opts?.pcbAdditionalOverride ?? additional) + additionalBenefit.bik + additionalBenefit.vola)
    : opts?.pcbAdditionalOverride ?? additional;
  const pcbWage = round2(pcbCashWage + (benefit?.bik ?? 0) + (benefit?.vola ?? 0));
  // EPF by age + citizenship (Part A / Part E senior / non-citizen 2%/2%; #95). Bonus IS subject to
  // EPF; overtime is NOT.
  const epfSink: EpfRuleSink | undefined = opts?.trace ? {} : undefined;
  const { contribution: eC, working } = epfContributionWithWorking(epfWage, epfAdditional, rules.epf, opts?.epfElection, {
    age: opts?.epfAge,
    citizenship: opts?.epfCitizenship,
    wageMonth: opts?.epfWageMonth,
  }, epfSink);
  const epfTrace = working ? { epfWorking: working } : {};
  const e = { employee: eC.employee, employer: eC.employer };
  const socsoCategory = opts?.socsoCategory ?? 1;
  const sRaw = socsoLookup(socsoWage, socsoCategory, rules.socso); // bonus excluded; overtime included
  // Item 5a461b99 — "Subject to SOCSO" gates the SOCSO Injury/Invalidity legs; "Subject to SKBBK" gates the
  // (independent) SKBBK leg. Both default on so existing behaviour is byte-identical. Unchecked ⇒ 0 in the
  // reported figure (the employee is exempt), not merely undeducted (that is the separate employer-bears case).
  const socsoOn = opts?.subjectToSocso ?? true;
  const skbbkOn = opts?.subjectToSkbbk ?? true;
  const s = {
    employee: socsoOn ? sRaw.employee : 0,
    employer: socsoOn ? sRaw.employer : 0,
    skbbk: skbbkOn ? sRaw.skbbk : 0,
  };
  const eisOn = opts?.eisEligible ?? true;
  const eisRow = eisOn ? eisLookup(socsoWage, rules.eis) : null;
  const i = eisRow ? { employer: eisRow.employer, employee: eisRow.employee } : { employer: 0, employee: 0 }; // bonus excluded; OT included
  // EPF relief split: the employee share on the bonus (Kₜ). 0 for seniors (Part E, no employee share);
  // the flat rate on the bonus for a non-citizen; and for citizens < 60 (bdf7d248) the DIFFERENCE
  // between the combined-month Third Schedule lookup and the same lookup on the normal wage alone, so
  // `e.employee − epfOnBonus` below is exactly the normal-wage schedule amount K₁ is taken from.
  const epfOnBonus = eC.employeeOnBonus;
  // Item 69d6ed3c — the trace, assembled from the figures above and the rows their lookups recorded. Every
  // amount in it is a variable this function already returns; nothing here looks anything up again.
  const { lookup: epfLookup, ...epfRuleTrace } = epfSink ?? {};
  // Board db78f269 — `no_wage` names a month without EPF wages. A more specific reason (age 75+, Exempt) and a typed
  // EPF amount, which is charged whatever the wage, both keep their own explanation.
  const epfNoWage = belowFirstBand(round2(epfWage + epfAdditional)) && !epfRuleTrace.notApplicable
    && !epfRuleTrace.manualEmployee && !epfRuleTrace.manualEmployer;
  const traceOut: { statutoryTrace?: StatutoryTraceV1 } = opts?.trace && epfLookup ? { statutoryTrace: {
    version: 1,
    rulesetVersion: rules.version,
    epf: {
      ...epfLookup,
      ...epfRuleTrace,
      ...(epfNoWage ? { notApplicable: 'no_wage' as const } : {}),
      part: epfRuleTrace.part ?? null,
      mode: opts.epfElection?.mode ?? 'auto',
      age: opts.epfAge ?? null,
      citizenship: opts.epfCitizenship ?? 'citizen',
      normalWage: epfWage,
      bonusWage: epfAdditional,
      employee: e.employee,
      employer: e.employer,
      employeeOnBonus: epfOnBonus,
    },
    socso: {
      ...(socsoOn && sRaw.range
        ? { category: socsoCategory, wage: socsoWage, band: sRaw.range, scheduleEmployee: sRaw.employee, scheduleEmployer: sRaw.employer, employee: s.employee, employer: s.employer }
        : { category: socsoCategory, wage: socsoWage, employee: 0, employer: 0, notApplicable: socsoOn ? 'no_wage' as const : opts.trace.socsoNotApplicable ?? 'not_subject' }),
      // Board f9b437f4 — only a non-citizen on Auto carries it, so every other trace is unchanged.
      ...(opts.trace.socsoCategoryBasis ? { categoryBasis: { ...opts.trace.socsoCategoryBasis } } : {}),
    },
    skbbk: skbbkOn && sRaw.skbbkInRuleset && sRaw.range
      ? { wage: socsoWage, band: sRaw.range, scheduleEmployee: sRaw.skbbk, scheduleEmployer: 0, employee: s.skbbk, employer: 0 }
      : { wage: socsoWage, employee: 0, employer: 0, notApplicable: !skbbkOn ? 'not_subject' : !sRaw.skbbkInRuleset ? 'not_in_ruleset' : 'no_wage' },
    eis: eisRow?.range
      ? { wage: socsoWage, band: eisRow.range, scheduleEmployee: eisRow.employee, scheduleEmployer: eisRow.employer, employee: i.employee, employer: i.employer }
      : { wage: socsoWage, employee: 0, employer: 0, notApplicable: eisRow ? 'no_wage' : opts.trace.eisNotApplicable ?? 'not_eligible' },
    // Board f9b437f4 revision 3 — recorded whenever the kernel named it (every run from revision 3 on).
    ...(opts.trace.socsoEisResidency ? { socsoEisResidency: { residency: opts.trace.socsoEisResidency.residency, basis: opts.trace.socsoEisResidency.basis } } : {}),
  } } : {};
  // None is explicit non-applicability, not a tax rate or a fourth mathematical category.
  if(opts?.taxCircumstance && !readSavedTaxCircumstance(opts.taxCircumstance))throw new StatutoryRulesetMalformedError('Invalid tax circumstance snapshot');
  if(opts?.taxCircumstance?.applicable===false)return {
    ...epfTrace,
    ...traceOut,
    epfEmployee:e.employee,epfEmployer:e.employer,socsoEmployee:s.employee,socsoEmployer:s.employer,
    socsoSkbbk:s.skbbk,eisEmployee:i.employee,eisEmployer:i.employer,
    pcb:0,pcbBonus:0,pcbNormalPreZakat:0,
    pcbMeta:{notSubjectToIncomeTax:true,taxCircumstance:opts.taxCircumstance},version:rules.version,
  };
  const scheme = resolvePcbCalculationScheme(opts?.calculationScheme, opts?.resident ?? true);
  // Only the legacy 30% non-resident option remains valid. 15% alone cannot identify an approved scheme.
  if (opts?.flatTaxRate != null && opts.flatTaxRate !== 0.3) {
    throw new StatutoryRulesetMalformedError('Select an explicit approved PCB scheme instead of a flat incentive rate');
  }
  // ── ADR 0183 (board d8dc0a8c) — THE TWO HR-CHOSEN CUSTOM PCB METHODS ──────────────────────────────
  // custom_fixed: the month's PCB IS the HR-entered amount. No table, relief, TP1/TP3, rebate, zakat offset or
  //   RM10 floor touches it. It is the same figure for the month however many runs pay it, so the kernel's
  //   additional-run delta charges it once: the regular run carries it and a bonus run's increment is 0.
  // custom_rate: the Non-Resident working (taxable remuneration × rate, the same truncation, 5-sen round-up and
  //   RM10 floor), with the HR-entered percentage in place of 30%.
  // Both refuse rather than fall back when the number is missing: a missing number must never become the
  // standard formula. pcbNormalPreZakat is 0, as for Non-Resident: zakat via salary is not offset here.
  // ONE NAMED META TYPE AND THE NON-RESIDENT RETURN STATEMENT, ON PURPOSE. A separate return statement adds a
  // new shape to this function's inferred result, and every spread of that result elsewhere ({...blob, ...})
  // multiplies against it; the test type check then ran past 30 minutes. Sharing the flat branch's return keeps the
  // result's shapes as they were and adds one member to `pcbMeta` only.
  let custom: { pcb: number; pcbBonus: number; meta: CustomPcbMeta } | null = null;
  if (scheme === 'custom_fixed' || scheme === 'custom_rate') {
    const amount = opts?.customPcb?.amount, ratePercent = opts?.customPcb?.rate;
    const fixedOk = amount != null && Number.isFinite(amount) && amount > 0 && round2(amount) === amount;
    const rateOk = ratePercent != null && Number.isFinite(ratePercent) && ratePercent > 0 && ratePercent <= 100 && round2(ratePercent) === ratePercent;
    if (scheme === 'custom_fixed' ? !fixedOk : !rateOk) {
      throw new StatutoryRulesetMalformedError('A custom PCB method needs its saved amount or rate');
    }
    const rate = scheme === 'custom_rate' ? round2(ratePercent!) / 100 : null;
    const pcbAll = rate == null ? amount! : rm10Floor(ceil5sen(trunc2((pcbWage + pcbAdditional) * rate)));
    const pcbBonusOnly = rate == null ? 0 : rm10Floor(ceil5sen(trunc2(pcbAdditional * rate)));
    const meta: CustomPcbMeta = {
      calculationScheme: scheme,
      // The number HR saved, as used by this run — the explanation reads it, never today's selection.
      customPcb: rate == null ? { amount: amount! } : { rate: round2(ratePercent!) },
      trace: rate == null ? { remuneration: pcbWage, additional: pcbAdditional, amount: amount! } : { remuneration: pcbWage, additional: pcbAdditional, rate },
    };
    if (opts?.taxCircumstance) meta.taxCircumstance = opts.taxCircumstance;
    if (opts?.taxSelectionId) Object.assign(meta, { taxSelectionId: opts.taxSelectionId, taxSelectionVersion: opts.taxSelectionVersion, taxSelectionSource: opts.taxSelectionSource });
    custom = { pcb: pcbAll, pcbBonus: Math.min(pcbBonusOnly, pcbAll), meta };
  }
  const flatRate = custom ? null : scheme === 'non_resident' || (opts?.calculationScheme == null && opts?.flatTaxRate === 0.3) ? 0.3 : null;
  if (custom || flatRate != null) {
    // Non-resident MTD, spec §D.a: taxable remuneration × 30%, without resident reliefs.
    const pcbAll = custom ? custom.pcb : rm10Floor(ceil5sen(trunc2((pcbWage + pcbAdditional) * flatRate!)));
    const pcbBonusOnly = custom ? custom.pcbBonus : rm10Floor(ceil5sen(trunc2(pcbAdditional * flatRate!)));
    return {
      ...epfTrace,
      ...traceOut,
      epfEmployee: e.employee,
      epfEmployer: e.employer,
      socsoEmployee: s.employee,
      socsoEmployer: s.employer,
      socsoSkbbk: s.skbbk,
      eisEmployee: i.employee,
      eisEmployer: i.employer,
      pcb: pcbAll,
      pcbBonus: Math.min(pcbBonusOnly, pcbAll),
      // 1.2.4 Zakat — undefined for flat-rate payees (zakat-via-salary % is undefined here): the
      // percent_of_pcb election yields 0 for them by construction.
      pcbNormalPreZakat: 0,
      // 45df860a — the flat working, which is two multiplications and no reliefs at all. It is recorded
      // for the same reason the MTD trace is: the detail screen must be able to say WHICH remuneration
      // the flat rate was applied to, and RM x % is not checkable without the x. Additive; the three
      // keys that were here are untouched.
      pcbMeta: custom ? custom.meta : {
        ...(opts?.taxCircumstance?{taxCircumstance:opts.taxCircumstance}:{}),
        calculationScheme: 'non_resident',
        ...(opts?.taxSelectionId?{taxSelectionId:opts.taxSelectionId,taxSelectionVersion:opts.taxSelectionVersion,taxSelectionSource:opts.taxSelectionSource}:{}),
        nonResident: flatRate === 0.3,
        flatRate,
        rate: flatRate,
        trace: { remuneration: pcbWage, additional:pcbAdditional, rate: flatRate },
      },
      version: rules.version,
    };
  }
  const m = pcbMonth({
    calculationScheme: scheme as Exclude<PcbCalculationScheme, 'non_resident'>,
    taxSchemeDeclarationId: opts?.taxSchemeDeclarationId,
    taxSelectionId: opts?.taxSelectionId,
    taxSelectionVersion: opts?.taxSelectionVersion,
    taxSelectionSource: opts?.taxSelectionSource,
    monthlyWage: pcbWage,
    epfMonthly: Math.max(0, e.employee - epfOnBonus),
    month: pcbCtx?.month ?? 1,
    profile,
    acc: pcbCtx?.acc,
    additional: pcbAdditional,
    epfOnAdditional: epfOnBonus,
    lpCurrent: pcbCtx?.lpCurrent,
    zakatCurrent: pcbCtx?.zakatCurrent,
    pcb: rules.pcb,
  });
  return {
    ...epfTrace,
    ...traceOut,
    epfEmployee: e.employee,
    epfEmployer: e.employer,
    socsoEmployee: s.employee,
    socsoEmployer: s.employer,
    socsoSkbbk: s.skbbk,
    eisEmployee: i.employee,
    eisEmployer: i.employer,
    pcb: m.total,
    /** PCB attributable to the bonus alone (audit / payslip breakdown). */
    pcbBonus: m.additional,
    /** 1.2.4 Zakat — the normal MTD before any zakat offset (mtdNormalCalc); the kernel multiplies this by
     *  the employee's zakatPercent for the 'percent_of_pcb' election. Additive. */
    pcbNormalPreZakat: m.normalPreZakat,
    /** Accumulator snapshot the PCB was computed from (audit / reproducibility, ADR-0014). */
    pcbMeta: {...m.snapshot,...(opts?.taxCircumstance?{taxCircumstance:opts.taxCircumstance}:{})},
    /** Statutory-table version that produced these figures (audit / reproducibility). */
    version: rules.version,
  };
}

// ───────────────────── Overtime monetization (EA 1955) ─────────────────────
/**
 * Sources (verified 2026-06-10, STATUTORY-SOURCES.md §6):
 * - ORP (ordinary rate of pay) = monthly wages / 26 (s.60I(1A)); hourly = ORP / normal hours.
 * - Normal workday OT: 1.5× hourly (s.60A(3)(a)).
 * - Rest day, monthly-rated: work ≤ half normal hours = ½ day ORP; more (up to normal) =
 *   1 day ORP (s.60(3)(b)); hours beyond normal = 2× hourly (s.60(3)(c)).
 * - Public holiday: working it earns 2 extra days' ORP (s.60D(3)(a), on top of the paid
 *   holiday already in monthly wages); hours beyond normal = 3× hourly (s.60D(3)(aa)).
 * - First Schedule (Amendment Order 2022): employees with wages > RM4,000/month are not
 *   entitled to ss.60/60A(3)/60D(3) pay (the manual-worker exception is NOT modelled —
 *   such employees should be handled with a manual override; documented in §6).
 */
export { MY_OT_WAGE_CEILING };

export type OtDay = { dayType: 'workday' | 'rest_day' | 'holiday'; minutes: number };

/**
 * a96d320c — WHICH RULE PAID WHICH PART, AS QUANTITY × UNIT RATE.
 *
 * The board item asked for "the overtime rate and the hours behind it". `total` is one number; the five
 * legs below are what produced it, and each one is a genuine quantity times a genuine unit rate under the
 * EA sections cited above — not a reconstruction. They are RETURNED, not printed: the kernel stamps them
 * onto the payroll_input row the figure was written to, and the payslip reads them back (see
 * `prefillOvertimeFromAttendance`). Nothing here changes a figure: `total` is composed exactly as it was.
 *
 * `kind` is a STORED CONTRACT, like `EarningBucket` — a reader maps it to a localized label and must never
 * reinterpret it.
 *
 * WHY `rate` IS NOT ROUNDED TO THE SEN. A workday hour is paid at `1.5 × hourly`, which carries three
 * decimals whenever the hourly rate's cents are odd. Rounding it here would stop `qty × rate` reproducing
 * `amount`, and a payslip that prints a quantity, a rate and a product that do not multiply out is worse
 * than one that prints the total alone. The rate is stored exactly and the document prints it at the
 * precision it actually has.
 *
 * `qty` IS rounded to two places, because it is what a reader multiplies: the rounded quantity is the one
 * `amount` is computed from, so the arithmetic on the page is the arithmetic that happened. A day count
 * that rounding moved would make the legs stop summing to `total`, and the kernel refuses to stamp a
 * decomposition that does not sum — see `prefillOvertimeFromAttendance`.
 */
export type OvertimeLineKind = 'workday' | 'rest_day' | 'rest_day_excess' | 'holiday' | 'holiday_excess';
export type OvertimeLine = {
  kind: OvertimeLineKind;
  /** HOURS for the three hourly legs; DAYS of ordinary rate of pay for the two base-day legs. */
  qty: number;
  unit: 'hours' | 'days';
  /** What ONE unit was paid at. Exact, not rounded — see the type's header. */
  rate: number;
  /** `round2(qty × rate)`. */
  amount: number;
};

export type OvertimePayResult = {
  eligible: boolean;
  orp: number;
  hourly: number;
  workday: number;
  restDay: number;
  holiday: number;
  total: number;
  /** a96d320c — the legs behind `total`. Empty when the employee is not entitled (no OT was computed).
   *  ADDITIVE: every caller that only reads the totals is untouched. */
  lines: OvertimeLine[];
};

/** Monetize a month of classified OT minutes (one entry per day — the rest-day ½/1-day
 *  rule is per day, so aggregates would be wrong). `monthlyWages` is s.2 wages ex-OT/bonus. */
export function overtimePay(p: {
  monthlyWages: number;
  days: OtDay[];
  normalDailyHours?: number;
  /** Statutory OT entitlement ceiling (ADR-0019); defaults to the EA First Schedule RM4,000. */
  wageCeiling?: number;
  /** Rest-day EXCESS-hours factor (s.60(3)(c)); configurable via the ot ruleset. Default EA 2×. */
  restDayExcessMultiplier?: number;
  /** Public-holiday EXCESS-hours factor (s.60D(3)(aa)); configurable via the ot ruleset. Default EA 3×. */
  holidayExcessMultiplier?: number;
}): OvertimePayResult {
  const hoursPerDay = p.normalDailyHours ?? 8;
  const orp = round2(p.monthlyWages / 26);
  const hourly = round2(orp / hoursPerDay);
  const eligible = p.monthlyWages <= (p.wageCeiling ?? MY_OT_WAGE_CEILING);
  const out: OvertimePayResult = { eligible, orp, hourly, workday: 0, restDay: 0, holiday: 0, total: 0, lines: [] };
  if (!eligible) return out;
  // The two EXCESS-hours factors are HR-configurable (ADR-0019 ot ruleset); the workday 1.5× and the base-day
  // legs (rest-day ½/1-day ORP, holiday 2-days ORP) are EA-fixed and stay literal.
  const restExcess = p.restDayExcessMultiplier ?? 2;
  const holidayExcess = p.holidayExcessMultiplier ?? 3;
  const normalMin = hoursPerDay * 60;
  // a96d320c — the QUANTITIES, accumulated alongside the money they produce. Every `+=` below sits beside
  // the `out.*` line it belongs to, deliberately: an accumulator added anywhere else is how a quantity and
  // an amount start describing different days. Nothing here feeds `out.total`.
  let workdayHours = 0;
  let restOrpDays = 0;
  let restExcessHours = 0;
  let holidayOrpDays = 0;
  let holidayExcessHours = 0;
  for (const d of p.days) {
    const m = Math.max(0, d.minutes);
    if (m === 0) continue;
    if (d.dayType === 'workday') {
      out.workday += (m / 60) * 1.5 * hourly;
      workdayHours += m / 60;
    } else if (d.dayType === 'rest_day') {
      const within = Math.min(m, normalMin);
      out.restDay += within <= normalMin / 2 ? 0.5 * orp : orp;
      restOrpDays += within <= normalMin / 2 ? 0.5 : 1;
      out.restDay += (Math.max(0, m - normalMin) / 60) * restExcess * hourly;
      restExcessHours += Math.max(0, m - normalMin) / 60;
    } else {
      out.holiday += 2 * orp;
      holidayOrpDays += 2;
      out.holiday += (Math.max(0, m - normalMin) / 60) * holidayExcess * hourly;
      holidayExcessHours += Math.max(0, m - normalMin) / 60;
    }
  }
  out.workday = round2(out.workday);
  out.restDay = round2(out.restDay);
  out.holiday = round2(out.holiday);
  out.total = round2(out.workday + out.restDay + out.holiday);
  const leg = (kind: OvertimeLineKind, qty: number, unit: 'hours' | 'days', rate: number) => {
    const q = round2(qty);
    if (q <= 0) return;
    out.lines.push({ kind, qty: q, unit, rate, amount: round2(q * rate) });
  };
  leg('workday', workdayHours, 'hours', 1.5 * hourly);
  leg('rest_day', restOrpDays, 'days', orp);
  leg('rest_day_excess', restExcessHours, 'hours', restExcess * hourly);
  leg('holiday', holidayOrpDays, 'days', orp);
  leg('holiday_excess', holidayExcessHours, 'hours', holidayExcess * hourly);
  return out;
}
