import {ACCESS_CONFIGURATION_LOCK_WAIT_MS, acquireBoundedAdvisoryLockTx} from './access-configuration-lock';
import {lockPayComponentCatalogTx} from './pay-component-catalog-lock';
import {lockNativePayrollPeriodsTx} from './payroll-period-lock';
/**
 * Back Pay (Arrears) — item 2ef69d1e, pass 1.
 *
 * ══════════════════════════════════════════════════════════════════════════════════════════════════════
 * THE ONE RULE: A CLOSED PAYSLIP IS NEVER RECOMPUTED.
 * ══════════════════════════════════════════════════════════════════════════════════════════════════════
 *
 * Back pay is a NEW payable difference that rides the CURRENT run — not an edit to history. Nothing in
 * this file writes `payslip`, reopens a batch, or asks `generatePayslips` for a preview: its
 * `reprocessSubset` path REPLACES payslips and the golden tests demand byte-identical payroll output, so
 * borrowing it would rewrite months employees have already seen. What this file does instead is a
 * READ-ONLY difference engine, and the only employee-visible write the whole feature performs is ordinary
 * `payroll_individual_txn` rows on the TARGET (current) period — which is also why the arrears attract
 * EPF/SOCSO/PCB in the month they are actually paid.
 *
 * ── HOW DETECTION WORKS, AND WHY THE OBVIOUS QUERY IS WRONG ───────────────────────────────────────────
 *
 * The obvious query is "a compensation row whose valid_from precedes the last payslip". On production
 * that returns 41 rows across 36 employees, and it is WRONG: it is just a restatement of "everyone has a
 * salary", because every open salary record predates the payroll that paid it.
 *
 * The question is not when the revision TAKES EFFECT, it is when it was KEYED. `compensation.recorded_at`
 * against `payslip.created_at` answers exactly that: a row recorded AFTER the run that should have used
 * it is a row the run could not possibly have seen. Measured on production 2026-08-06 that is **26
 * compensation rows across 22 employees and 3 periods**, 9 of them carrying a real salary difference —
 * which is the number this detector is calibrated against.
 *
 * Detection watches the COMPENSATION ROW, not the Movement module, because a movement is only one of five
 * writers (`setCompensationAction` on the Basic Salary card, `core/movement.ts`, merit enactment in
 * `core/performance.ts`, hire via `core/employee-draft.ts`, and `core/import.ts`). Keying detection to
 * Movement would miss four of the five paths.
 *
 * ── HOW THE DIFFERENCE IS COMPUTED, AND WHY THE PAYSLIP IS THE ANCHOR ─────────────────────────────────
 *
 * The stored payslip keeps TOTALS, not a breakdown: basic_salary, allowance, overtime_pay, bonus,
 * days_worked, gross, statutory, net. Item-level originals exist only for typed items in
 * `payroll_batch_component`. So the engine never claims a breakdown it does not have — it anchors on the
 * figure that was actually paid:
 *
 *   oldBasic  = the monthly basic of the compensation row the run could SEE (recorded_at <= the payslip's
 *               created_at, greatest valid_from — the row that was open then, which is what the kernel
 *               reads: `validTo IS NULL AND supersededAt IS NULL`).
 *   paidBasic = payslip.basic_salary — what the run actually paid. Authoritative; never re-derived.
 *   factor    = paidBasic / oldBasic. This reproduces WHATEVER the run did to the monthly figure (the
 *               EA-1955 join/resign tenure factor, a working-day divisor, a cut-off window) without
 *               re-deriving any of it. That is the whole trick, and it is why this engine cannot drift
 *               from the kernel's proration rules: it never computes them.
 *   newBasic  = the day-weighted average monthly basic actually in force across the period under the
 *               CURRENT history. Day-weighted so a rise effective the 15th pays 17/31 of the increase,
 *               and weighted over the days a salary record COVERS (not over days-in-month), so a
 *               mid-month hire is not prorated twice — `factor` already carries the tenure part.
 *
 * Every pay item then follows for free, because `resolvePayRule` / `resolvePayComponentSet`
 * (core/pay-rule.ts) are PURE and their scope is { basic, daysWorked, hours, components }. "Any item you
 * have set up as a calculation off basic salary follows the new figure automatically" is therefore a
 * difference of two calls to the SAME evaluator the payroll run uses — no second formula engine, and no
 * chance of the two disagreeing. Transitive dependencies and the `fixed_allowances` aggregate come along
 * because it is the whole SET that is resolved twice, not one rule at a time. Both results become money the way payroll
 * does it now: each row once, by its item's Rounding, from the calculated amount and the exact part of the month
 * (lib/pay-item-rounding.ts). So the difference is the salary change alone, however the paid month was rounded.
 *
 * ── ONE PAID MONTH IS WORKED OUT ONCE, HOWEVER MANY CHANGES REACH IT ──────────────────────────────────
 *
 * The month owes what it should have paid, less what was paid for it so far: by its payslip, and by every live (not
 * cancelled) back pay. So two changes keyed together, two changes ticked in separate runs, and a change keyed after an
 * earlier back pay all end at the same total, in any order.
 *  - A change HR LEFT OUT is not counted: its days keep the salary in force without it (salaryWithout). It stays on the
 *    list, and the run that takes it later pays what is then left.
 *  - EVERY TICKED CHANGE GETS A LINE, because `source_compensation_id` is the guard against paying it again. Basic Salary
 *    has one line for each change: `old_amount` and `new_amount` are the month's, `difference` is that change's share,
 *    and the shares add up to new − old. A month or an item that needs review has one line for each change too, without a
 *    figure. Any other item has one line, on the last change.
 *
 * ── WHAT THIS ENGINE HONESTLY CANNOT DO, AND SAYS SO ──────────────────────────────────────────────────
 *
 * A needs-review line carries a stable reason code, asserts NO figure, and is EXCLUDED from the posted
 * total. Each reason names the STORED FACT that forces it:
 *  - `manualOvertime`   — `payroll_input.overtime_amount` is RM, "not hours" (db/schema.ts). Only a money
 *                         amount was ever kept, so there is nothing to re-price at the new wage basis.
 *  - `overtimeDeferred` — attendance-sourced OT IS re-priceable, but the approved plan sequences overtime
 *                         arrears into pass 2, after the Attendance Calculation Engine item that changes
 *                         how OT is categorised. Computing it now would mean verifying it twice.
 *  - `hoursNotStored`   — a pay item whose rule reads `hours` and the salary. days_worked is on the payslip; hours are
 *                         not. An item that reads hours and not the salary does not move with it and is not listed.
 *  - `blendedOriginal`  — more than one salary record was visible to the run for that period (the kernel's
 *                         mid-period increment blend), so `paidBasic / oldBasic` is not a proration factor
 *                         and the anchor does not hold. Refusing beats guessing.
 *  - `nonMonthlyPayMode`— a daily/hourly employee is paid rate × days/hours, so a basic-salary revision is
 *                         not what moved their pay. Out of scope for pass 1 rather than silently wrong.
 *  - `nonPayableItem`   — a BIK/record-only item. The kernel records it and never pays it, so a difference
 *                         on it is not money.
 *  - `unpaidLeaveInPeriod` — THE MONTH IS REFUSED WHOLE. The kernel's unpaid-leave deduction is
 *                         `basicRaw / unpaidDivisor × unpaidDays`, a SEPARATE figure that is not netted
 *                         into `payslip.basic_salary`, so a backdated rise raises it too. Reworking only
 *                         the basic would OVERPAY such a month. Pass 2 owns unpaid-leave arrears; pass 1
 *                         will not guess, and under-paying with an explanation beats overpaying quietly.
 *  - `formulaNotReadBack` — an item worked out by a saved formula (Pay Formula Builder), or from such an item, whose
 *                         calculation that month cannot be repeated exactly. See paidMonthFormulasTx.
 *
 * ── SIGN ──────────────────────────────────────────────────────────────────────────────────────────────
 *
 * `difference` is SIGNED and money moves BOTH ways: production carries a 6000 → 5500 revision. A positive
 * total posts as an `earning`, a negative one as a `deduction` — `payroll_individual_txn` amounts are
 * MAGNITUDES and the `kind` carries the sign (createIndividualTxn* rejects a non-positive amount). Any
 * test that assumes arrears are owed to the employee is wrong about this data.
 */
import { readPayrollSalaryBasis } from './comp';
import { and, eq, gte, inArray, isNotNull, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { type SessionContext, type Tx } from '../db/client';
// ADR-0077 D3 SERVICE GATE (r294, closing r292's stated gap). `withTenant` here is
// `withPayrollTenant`: detect / calculate / verify / approve-and-post / cancel all refuse a tenant
// without the Payroll module. `approveAndPostBackPay` WRITES MONEY into a draft batch, and a POST to it
// passes through no layout.
//
// Safe to bind because this file has NO consumer outside `app/payroll/back-pay/**` and the pack facade:
// an AST sweep of every import, export-from, dynamic import and require in the repo found its exported
// symbols used nowhere else — no core screen, no kernel service, no sweep script, no report dataset.
// See core/module-gate.ts.
import { withPayrollTenant as withTenant } from './module-gate';
import { actorOf, appendEvent } from '../db/events';
import { assertPayComponentReady } from '../lib/pay-component-contract';
import { payFormulaRowInputs } from '../lib/pay-formula-input';
import { payItemAmountBeforeSingleRounding, roundPayItemAmount, type PayItemProration } from '../lib/pay-item-rounding';
import { divideFormulaDecimal, PayFormulaError as FormulaLanguageError } from '../lib/pay-formula-language';
import { PayFormulaError } from '../lib/pay-formula-model';
import {
  backPayLine,
  backPayRun,
  company,
  compensation,
  employment,
  employmentPayComponent,
  payComponent,
  payrollBatch,
  payrollBatchComponent,
  payrollIndividualTxn,
  payrollInput,
  payslip,
  person,
  type PayRule,
} from '../db/schema';
import {
  BASIC_PAY_CODE,
  orpTotalClosure,
  payRuleDependencies,
  PayRuleEvalError,
  payRuleOrpTotals,
  payRuleReadsOperand,
  planOrpTotals,
  resolvePayComponentSet,
  type PayRuleFormulaRuntime,
  type PayRuleScope,
  type ResolvablePayComponent,
} from './pay-rule';
import { payrollComponentRows, preparePayFormulaRuntimeTx } from './pay-formula-runtime';
import { readPayrollIndividualLedgerTx } from './payroll-formula-inputs';
import { unpaidDaysByEmployment } from './payroll';
import { insertIndividualTxnsTx } from './payroll-individual-txn';
import { seededPayItemAiSensitive } from './ai-sensitive-names';
import { actorDisplayNamesTx } from './actor-display-names';

const round2 = (n: number) => Math.round(n * 100) / 100;
const money = (n: number): string => n.toFixed(2);

/** Pay codes seeded on first use so a posting is labelled on the payslip rather than arriving as an
 *  unnamed one-off. Two, not one: a NEGATIVE run posts as a deduction and a deduction row must name a
 *  `deduction`-kind item (core/payroll-individual-txn.ts COMPONENT_KIND_TO_TXN_KIND). */
export const BACK_PAY_EARNING_CODE = 'BACKPAY';
export const BACK_PAY_DEDUCTION_CODE = 'BACKPAY_RECOVERY';

export const BACK_PAY_STATUSES = ['draft', 'verified', 'posted', 'cancelled'] as const;
export type BackPayStatus = (typeof BACK_PAY_STATUSES)[number];

/** Stable reason codes — the UI maps these to localised strings; no raw English leaves this module. */
export const BACK_PAY_REVIEW_REASONS = [
  'manualOvertime',
  'overtimeDeferred',
  'hoursNotStored',
  'blendedOriginal',
  'nonMonthlyPayMode',
  'nonPayableItem',
  'noBaselineSalary',
  'unpaidLeaveInPeriod',
  'formulaNotReadBack',
] as const;
export type BackPayReviewReason = (typeof BACK_PAY_REVIEW_REASONS)[number];

export class BackPayRunNotFoundError extends Error {
  constructor() {
    super('back-pay-run-not-found');
    this.name = 'BackPayRunNotFoundError';
  }
}
/** Thrown when a transition is asked of a run that is not in the state it needs to be in. */
export class BackPayStatusError extends Error {
  constructor(public readonly status: string, public readonly wanted: string) {
    super(`back-pay-status:${status}:${wanted}`);
    this.name = 'BackPayStatusError';
  }
}
/** Thrown when the TARGET period's payroll run is already processed or closed. Posting into it would
 *  make its figures disagree with its inputs, and cancelling out of it would silently unpay somebody. */
export class BackPayTargetRunNotDraftError extends Error {
  constructor(public readonly status: string) {
    super(`back-pay-target-run-not-draft:${status}`);
    this.name = 'BackPayTargetRunNotDraftError';
  }
}
/** Thrown when calculate finds nothing to pay — a run with no lines is not a run. */
export class BackPayNothingToCalculateError extends Error {
  constructor() {
    super('back-pay-nothing-to-calculate');
    this.name = 'BackPayNothingToCalculateError';
  }
}

// ───────────────────────────────── period arithmetic ─────────────────────────────────

const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
export const isBackPayPeriod = (v: unknown): v is string => typeof v === 'string' && PERIOD_RE.test(v);

const daysInMonth = (y: number, m1: number): number => new Date(Date.UTC(y, m1, 0)).getUTCDate();

/** [first day, last day] of a 'YYYY-MM' period, as ISO date strings. */
export function periodBounds(period: string): { start: string; end: string; dim: number } {
  const [y, m] = period.split('-').map(Number);
  const dim = daysInMonth(y, m);
  return { start: `${period}-01`, end: `${period}-${String(dim).padStart(2, '0')}`, dim };
}

/** Day index within the month, 1-based, clamped into [1, dim]. */
const dayOf = (iso: string): number => Number(iso.slice(8, 10));

// ───────────────────────────────── detection ─────────────────────────────────

/** One backdated salary revision that a closed payroll never saw. */
export type ArrearsCandidate = {
  compensationId: string;
  employmentId: string;
  employeeName: string;
  employeeCode: string | null;
  /** The revision's effective date and the salary it sets. */
  validFrom: string;
  newBasic: number;
  recordedAt: Date;
  /** 'YYYY-MM' periods already paid that this revision should have affected, oldest first. */
  affectedPeriods: string[];
};

/**
 * Every OPEN, non-superseded compensation row that was RECORDED AFTER a processed/closed payroll it
 * should have affected — minus any already carried by a live (non-cancelled) back pay run.
 *
 * The `recorded_at > payslip.created_at` clause is the whole detector. See the file header for why the
 * effective-date form of this query is wrong.
 */
export function detectArrears(ctx: SessionContext, p: { companyId: string }): Promise<ArrearsCandidate[]> {
  return withTenant(ctx, (tx) => detectArrearsTx(tx, p));
}

/**
 * The tx-level detector. `calculateBackPay` calls THIS rather than `detectArrears` so that detection, computation and the
 * saved run share one transaction, under `lockBackPayTx`. The transaction alone does not keep a revision from being paid
 * twice: a run that another request is still saving cannot be seen here.
 */
async function detectArrearsTx(tx: Tx, p: { companyId: string }): Promise<ArrearsCandidate[]> {
  const rows = await tx
    .select({
      compensationId: compensation.id,
      employmentId: compensation.employmentId,
      employeeName: person.fullName,
      employeeCode: employment.employeeCode,
      validFrom: compensation.validFrom,
      basicSalary: compensation.basicSalary,
      recordedAt: compensation.recordedAt,
      payPeriod: payrollBatch.payPeriod,
    })
    .from(compensation)
    .innerJoin(employment, eq(employment.id, compensation.employmentId))
    .innerJoin(person, eq(person.id, employment.personId))
    .innerJoin(payslip, eq(payslip.employmentId, compensation.employmentId))
    .innerJoin(payrollBatch, eq(payrollBatch.id, payslip.batchId))
    .where(
      and(
        eq(employment.companyId, p.companyId),
        isNull(compensation.supersededAt),
        inArray(payrollBatch.status, ['processed', 'closed']),
        // The revision should have affected that month: it takes effect on or before its last day.
        sql`${compensation.validFrom} < ((${payrollBatch.payPeriod} || '-01')::date + interval '1 month')`,
        // …but the run could not see it. THIS is the detector; the clause above alone is just
        // "everyone has a salary" (41/36 on production, versus the true 26/22).
        sql`${compensation.recordedAt} > ${payslip.createdAt}`,
        // The duplicate guard: a revision already carried by a live run is not detectable again until
        // that run is cancelled.
        sql`not exists (
          select 1 from ${backPayLine} bl
          join ${backPayRun} br on br.id = bl.run_id
          where bl.source_compensation_id = ${compensation.id} and br.status <> 'cancelled'
        )`,
      ),
    );

  const byComp = new Map<string, ArrearsCandidate>();
  for (const r of rows) {
    const hit = byComp.get(r.compensationId);
    if (hit) {
      if (!hit.affectedPeriods.includes(r.payPeriod)) hit.affectedPeriods.push(r.payPeriod);
      continue;
    }
    byComp.set(r.compensationId, {
      compensationId: r.compensationId,
      employmentId: r.employmentId,
      employeeName: r.employeeName,
      employeeCode: r.employeeCode,
      validFrom: r.validFrom,
      newBasic: Number(r.basicSalary),
      recordedAt: r.recordedAt,
      affectedPeriods: [r.payPeriod],
    });
  }
  const out = [...byComp.values()];
  for (const c of out) c.affectedPeriods.sort();
  out.sort((a, b) => a.employeeName.localeCompare(b.employeeName) || a.validFrom.localeCompare(b.validFrom));
  return out;
}

// ───────────────────────────────── the difference engine ─────────────────────────────────

/** One computed line, before it is persisted. */
type ComputedLine = {
  employmentId: string;
  sourceCompensationId: string;
  affectedPeriod: string;
  payCode: string;
  payItemName: string;
  oldAmount: number;
  newAmount: number | null;
  difference: number;
  needsReview: boolean;
  reviewReason: BackPayReviewReason | null;
};

type CompRowLite = { basic: number; validFrom: string; validTo: string | null; recordedAt: Date; payMode: string };
type SalaryRecord = CompRowLite & { id: string };

/**
 * The salary history of a paid month as if the changes in `left` had never been keyed. Their days keep the salary in force
 * without them: the last change before them that does count, or the salary the month was paid at.
 */
function salaryWithout(history: readonly SalaryRecord[], left: ReadonlySet<string>, paid: { at: Date; basic: number }): CompRowLite[] {
  let inForce = paid.basic;
  return [...history]
    .sort((a, b) => a.validFrom.localeCompare(b.validFrom) || a.recordedAt.getTime() - b.recordedAt.getTime())
    .map((r) => {
      if (left.has(r.id)) return { ...r, basic: inForce };
      if (r.recordedAt.getTime() > paid.at.getTime()) inForce = r.basic;
      return r;
    });
}

/**
 * The day-weighted average monthly basic in force across [start, end], over the rows given.
 *
 * Weighted by the days each record COVERS within the period and divided by the covered day count — NOT
 * by days-in-month. That distinction is load-bearing: dividing by days-in-month would prorate a
 * mid-month hire a second time, on top of the `factor` this figure is later multiplied by. Returns null
 * when no record covers any day of the period.
 */
export function weightedMonthlyBasic(rows: readonly CompRowLite[], period: string): number | null {
  const { start, end, dim } = periodBounds(period);
  let weighted = 0;
  let covered = 0;
  for (const r of rows) {
    const from = r.validFrom > start ? r.validFrom : start;
    const to = r.validTo != null && r.validTo <= end ? r.validTo : null; // validTo is EXCLUSIVE on compensation
    const lastDay = to != null ? dayOf(to) - 1 : dim;
    const firstDay = dayOf(from);
    if (r.validFrom > end) continue;
    if (r.validTo != null && r.validTo <= start) continue;
    const days = Math.min(lastDay, dim) - firstDay + 1;
    if (days <= 0) continue;
    weighted += r.basic * days;
    covered += days;
  }
  return covered > 0 ? weighted / covered : null;
}

/** Does this rule read `hours`, directly or through another pay item? Hours are not stored on a payslip,
 *  so anything that reads them cannot be reworked and must say so instead of quietly reading 0. */
export function ruleReadsHours(
  code: string,
  byCode: ReadonlyMap<string, PayRule | null>,
  seen = new Set<string>(),
): boolean {
  const key = code.trim().toUpperCase();
  if (seen.has(key)) return false; // a cycle is impossible (planResolutionOrder refuses them); be safe anyway
  seen.add(key);
  const rule = byCode.get(key) ?? null;
  if (rule == null) return false;
  if (rule.kind === 'per_hour') return true;
  if (rule.kind === 'formula') {
    const operands = [rule.start, ...(Array.isArray(rule.terms) ? rule.terms.map((t) => t?.operand) : [])];
    if (operands.some((o) => o != null && o.ref === 'hours')) return true;
  }
  return payRuleDependencies(rule).some((dep) => ruleReadsHours(dep, byCode, seen));
}

/** Does this rule read the salary itself? A saved formula does not say so, except for the ORP totals it reads. */
const ruleReadsSalary = (rule: PayRule | null | undefined): boolean =>
  (rule?.kind === 'percent_of' && rule.base === 'basic')
  || payRuleReadsOperand(rule, 'basic') || payRuleReadsOperand(rule, 'prorated_basic') || payRuleOrpTotals(rule).length > 0;

/** What the payslip itself says it paid for one pay item: a processed run's lines, or an imported month's. */
function paidOnPayslip(statutory: unknown, code: string): number {
  const saved = (statutory ?? {}) as { componentLines?: unknown; importedLines?: unknown };
  const lines = [saved.componentLines, saved.importedLines].flatMap((l) => (Array.isArray(l) ? (l as { code?: unknown; amount?: unknown }[]) : []));
  return round2(lines.reduce((sum, l) => (String(l.code ?? '').trim().toUpperCase() === code ? sum + (Number(l.amount) || 0) : sum), 0));
}

/** One value a formula read while it was calculated: what it asked for, and the answer. */
type FormulaRead = { code: string; args: { type: string; value: unknown }[]; value: { type: string; value: unknown } };
type FormulaCalculation = Pick<Awaited<ReturnType<typeof preparePayFormulaRuntimeTx>>, 'runtime' | 'applied' | 'nearestCent' | 'evaluations'>;
const readKey = (r: FormulaRead) => JSON.stringify([r.code, ...r.args.map((a) => [a.type, a.value])]);
/** Everything one calculation of an item stands on: the formula revision, each value it read, and the amount. */
type FormulaProof = { revisionId: string; amount: string; reads: FormulaRead[] };
const calculationProof = (c: FormulaProof) =>
  JSON.stringify([c.revisionId, c.amount, c.reads.map((r) => [readKey(r), r.value.type, r.value.value])]);
/** The formula runtime's own "I cannot answer that". Anything else, a database error above all, is a real failure. */
const isFormulaRefusal = (error: unknown) =>
  error instanceof PayFormulaError || error instanceof FormulaLanguageError || error instanceof PayRuleEvalError;

/**
 * THE PAY ITEMS A SAVED FORMULA WORKS OUT (Pay Formula Builder), for one payslip at the old and the new salary.
 *
 * Both calculations use the payroll run's own formula runtime, prepared once from the sources of the paid month. The
 * formula, the employee's record and the month's entries may all have changed since, so nothing is taken on trust: the run
 * saved each calculation (`pay_formula_evaluation`) with the formula revision, every value it read and the amount, and
 *  1. the calculation at the OLD salary must give back exactly that, and
 *  2. the calculation at the NEW salary may read only what the old one read. A salary that takes another branch of the
 *     formula would otherwise read a value nobody can show that month had. Nor may it read the result of a month this
 *     back pay changes too ({#AnotherPayItems}): that payslip still holds the amount before the change.
 * An item that fails either, or that the run saved nothing for, is in `notReadBack`, and the caller lists it for review
 * without a figure. Its amount stands at 0 inside the calculation only so that the other items can still be worked out.
 *
 * Read-only, like the rest of this engine: these calculations are never saved as payroll evidence.
 */
async function paidMonthFormulasTx(
  tx: Tx,
  ctx: SessionContext,
  p: {
    slip: { id: string; batchId: string; statutory: unknown };
    employmentId: string;
    period: string;
    /** The part of the month the payslip paid (paidPart). */
    ratio: PayItemProration;
    /** The earliest month this back pay changes for the employee. */
    changedFrom: string;
    rows: readonly ResolvablePayComponent[];
    oldScope: PayRuleScope;
    newScope: PayRuleScope;
  },
) {
  const keyOf = (code: string) => code.trim().toUpperCase();
  // A run that was processed again keeps the earlier calculations too. The payslip's own were written with it.
  const saved = await tx.execute<{
    code: string; companyId: string; revisionId: string; amount: string; reads: FormulaRead[]; cycleId: string; asOf: string;
    factor: string | null; rowProration: { numerator: number; denominator: number } | null;
  }>(sql`select e.component_code as code, e.company_id as "companyId", e.revision_id as "revisionId", e.amount, e.payload->'reads' as reads,
      e.payload->'sources'->'context'->>'cycleId' as "cycleId", e.payload->'sources'->'context'->>'asOf' as "asOf",
      e.payload->'sources'->>'factor' as factor, e.payload->'sources'->'rowProration' as "rowProration"
    from payslip p join pay_formula_evaluation e on e.tenant_id = p.tenant_id and e.batch_id = p.batch_id and e.employment_id = p.employment_id
    where p.id = ${p.slip.id}::uuid and p.tenant_id = ${ctx.tenantId}::uuid
      and (e.created_at = p.created_at
        or coalesce(p.statutory->'formulaEvaluations', '[]'::jsonb) @> jsonb_build_array(jsonb_build_object('evaluationId', e.id::text)))
    order by e.id`);
  const savedOf = (code: string) => saved.filter((s) => keyOf(s.code) === code);

  const byFormula = p.rows.filter((r) => r.rule?.kind === 'formula_builder');
  const codes = new Set(byFormula.map((r) => keyOf(r.code)));
  // 5bca6164 — an item whose own dates cut into the month was prorated by its own days, and the run saved them.
  for (const code of codes) {
    const rows = byFormula.filter((r) => keyOf(r.code) === code);
    const own = savedOf(code);
    if (rows.length === 1 && own.length === 1 && own[0].rowProration) rows[0].prorationRatio = own[0].rowProration;
  }

  let atOld: FormulaCalculation | null = null;
  let atNew: FormulaCalculation | null = null;
  if (saved.length > 0) {
    const { companyId, cycleId, asOf } = saved[0];
    const basic = String(p.oldScope.basic), proratedBasic = String(p.oldScope.proratedBasic);
    try {
      const prepared = await preparePayFormulaRuntimeTx(
        tx, ctx,
        { companyId, employmentId: p.employmentId, period: p.period, cycleId, asOf, currentCode: '', input: '0' },
        {
          components: p.rows, scope: p.oldScope, basic, proratedBasic, batchId: p.slip.batchId,
          ratio: p.ratio,
          // The factor as the run saved it with every row it prorated. Without one, no formula row used a factor.
          factor: saved.find((s) => s.factor != null && !s.rowProration)?.factor ?? divideFormulaDecimal(proratedBasic, basic),
        },
      );
      atNew = prepared.atBasic({ basic: p.newScope.basic, proratedBasic: p.newScope.proratedBasic ?? 0, scope: p.newScope });
      atOld = prepared;
    } catch (error) {
      if (!isFormulaRefusal(error)) throw error;
    }
  }

  const refused = new Set<string>();
  const runtimeOf = (calculation: FormulaCalculation | null): PayRuleFormulaRuntime => ({
    resolve(rule, component, orpTotal) {
      try {
        if (calculation) return calculation.runtime.resolve(rule, component, orpTotal);
      } catch (error) {
        if (!isFormulaRefusal(error)) throw error;
      }
      refused.add(keyOf(component.code));
      return '0';
    },
    publish(code, components) {
      try {
        calculation?.runtime.publish(code, components);
      } catch (error) {
        if (!isFormulaRefusal(error)) throw error;
        refused.add(keyOf(code));
      }
    },
  });
  const calculated = (calculation: FormulaCalculation | null, code: string) =>
    (calculation?.evaluations ?? []).filter((e) => keyOf(e.componentCode) === code)
      .map((e) => ({ revisionId: e.formula.revisionId, amount: e.amount, nearestCent: e.nearestCent, reads: e.reads as FormulaRead[] }));
  const proven = (code: string) => {
    const before = calculated(atOld, code);
    const known = new Set(before.flatMap((c) => c.reads.map(readKey)));
    const stands = (r: FormulaRead) =>
      r.code === 'Basic' || (known.has(readKey(r)) && !(r.code === 'AnotherPayItems' && String(r.args[1]?.value) >= p.changedFrom));
    const proofs = (list: FormulaProof[]) => list.map(calculationProof).sort().join('\n');
    // 80728604 — a month processed before an amount was rounded once saved it to the nearest sen and then by the item's
    // method, so the same calculation may have saved a sen (or a ringgit) more. It is still the same calculation.
    const rounding = byFormula.find((r) => keyOf(r.code) === code)?.rounding;
    const beforeSingleRounding = before.map((c) => ({ ...c, amount: payItemAmountBeforeSingleRounding(c.nearestCent, rounding) }));
    const own = proofs(savedOf(code));
    return before.length > 0 && (proofs(before) === own || proofs(beforeSingleRounding) === own)
      && calculated(atNew, code).every((c) => c.reads.every(stands));
  };
  return {
    atOld: runtimeOf(atOld),
    atNew: runtimeOf(atNew),
    /** Ask only after both calculations: the pay codes no figure can be given for. */
    notReadBack: () => new Set([...refused, ...[...codes].filter((code) => !proven(code))]),
    /** What the runtime pays for one formula row, proration and rounding included, and the same to the nearest sen;
     *  undefined for any other row. */
    amounts: (row: ResolvablePayComponent) => {
      const at = (calculation: FormulaCalculation | null) => {
        const amount = calculation?.applied.get(row), nearestCent = calculation?.nearestCent.get(row);
        return amount === undefined || nearestCent === undefined ? null : { amount, nearestCent };
      };
      const old = at(atOld), reworked = at(atNew);
      return old && reworked ? { old, new: reworked } : undefined;
    },
  };
}

/**
 * Compute every arrears line for one company, for the given compensation revisions. `leftOut` are the detected ones that
 * are not part of this run.
 *
 * Read-only: it opens no batch, writes no payslip and touches nothing the payroll engine owns.
 */
async function computeLinesTx(tx: Tx, ctx: SessionContext, p: { candidates: ArrearsCandidate[]; leftOut: ArrearsCandidate[] }): Promise<ComputedLine[]> {
  const out: ComputedLine[] = [];
  const empIds = [...new Set(p.candidates.map((c) => c.employmentId))];
  if (empIds.length === 0) return out;

  // The whole (non-superseded) salary history of every affected employee, once.
  const histRows = await tx
    .select({
      id: compensation.id,
      employmentId: compensation.employmentId,
      basic: compensation.basicSalary,
      validFrom: compensation.validFrom,
      validTo: compensation.validTo,
      recordedAt: compensation.recordedAt,
      payMode: compensation.payMode,
    })
    .from(compensation)
    .where(and(inArray(compensation.employmentId, empIds), isNull(compensation.supersededAt)));
  const historyByEmp = new Map<string, SalaryRecord[]>();
  for (const r of histRows) {
    const list = historyByEmp.get(r.employmentId) ?? [];
    list.push({ id: r.id, basic: Number(r.basic), validFrom: r.validFrom, validTo: r.validTo, recordedAt: r.recordedAt, payMode: r.payMode });
    historyByEmp.set(r.employmentId, list);
  }

  // What earlier back pay already paid for these employees, by month and pay item, once. A run that is not cancelled counts
  // whether or not it is posted yet: cancelling it releases its changes again.
  const earlierKey = (employmentId: string, period: string, payCode: string) => `${employmentId}|${period}|${payCode.trim().toUpperCase()}`;
  const earlierRows = await tx
    .select({
      employmentId: backPayLine.employmentId,
      period: backPayLine.affectedPeriod,
      payCode: backPayLine.payCode,
      amount: sql<string>`sum(${backPayLine.difference})`,
    })
    .from(backPayLine)
    .innerJoin(backPayRun, eq(backPayRun.id, backPayLine.runId))
    .where(and(inArray(backPayLine.employmentId, empIds), ne(backPayRun.status, 'cancelled'), eq(backPayLine.needsReview, false)))
    .groupBy(backPayLine.employmentId, backPayLine.affectedPeriod, backPayLine.payCode);
  const paidEarlier = new Map(earlierRows.map((r) => [earlierKey(r.employmentId, r.period, r.payCode), Number(r.amount)]));

  // The catalog, once — rule + rank + flags, exactly the columns the kernel reads.
  const catalog = await tx
    .select({
      id: payComponent.id,
      code: payComponent.code,
      name: payComponent.name,
      kind: payComponent.kind,
      rule: payComponent.rule,
      pendingInputKind: payComponent.pendingInputKind,
      resolutionOrder: payComponent.resolutionOrder,
      prorates: payComponent.prorates,
      rounding: payComponent.roundingMethod,
      nonPayable: payComponent.isNonPayable,
      orpOvertime: payComponent.orpOvertime,
      orpUnpaidLeave: payComponent.orpUnpaidLeave,
    })
    .from(payComponent);
  // db45b286 — the items of the two ORP totals (core/pay-rule.ts), for a pay item worked out from one.
  const { members: orpMembers } = planOrpTotals(catalog);
  const ruleByCode = new Map<string, PayRule | null>(catalog.map((c) => [c.code.trim().toUpperCase(), c.rule]));
  const catalogById = new Map(catalog.map((c) => [c.id, c]));
  // Everything an item is worked out from, itself included. One worked out from an ORP total also reads whatever the items
  // of that total read.
  const closures = new Map<string, string[]>();
  const readsOf = (code: string): string[] => {
    const known = closures.get(code) ?? [...orpTotalClosure(catalog, { codes: [code] }).codes];
    closures.set(code, known);
    return known;
  };

  const byEmployee = (list: readonly ArrearsCandidate[]) => {
    const own = new Map<string, ArrearsCandidate[]>();
    for (const c of list) own.set(c.employmentId, [...(own.get(c.employmentId) ?? []), c]);
    return own;
  };
  const oldestFirst = [...p.candidates].sort((a, b) => a.validFrom.localeCompare(b.validFrom) || a.recordedAt.getTime() - b.recordedAt.getTime());
  const changesOf = byEmployee(oldestFirst);
  const leftOutOf = byEmployee(p.leftOut);

  for (const [employmentId, ownChanges] of changesOf) {
    const history = historyByEmp.get(employmentId) ?? [];
    const periods = [...new Set(ownChanges.flatMap((c) => c.affectedPeriods))].sort();
    for (const period of periods) {
      // Every change of this run that reaches the month, oldest first, and the ones HR left out of it.
      const changes = ownChanges.filter((c) => c.affectedPeriods.includes(period));
      const leftOut = (leftOutOf.get(employmentId) ?? []).filter((c) => c.affectedPeriods.includes(period));
      const earlier = (payCode: string) => paidEarlier.get(earlierKey(employmentId, period, payCode)) ?? 0;
      const { start: periodStart, end: periodEnd, dim } = periodBounds(period);
      // The payslip that PAID this period for this employee. Newest first: a period can carry more than
      // one run (an additional-remuneration run), and the REGULAR run is the one that paid basic.
      const slips = await tx
        .select({
          id: payslip.id,
          batchId: payslip.batchId,
          basicSalary: payslip.basicSalary,
          statutory: payslip.statutory,
          daysWorked: payslip.daysWorked,
          createdAt: payslip.createdAt,
          runType: payrollBatch.runType,
        })
        .from(payslip)
        .innerJoin(payrollBatch, eq(payrollBatch.id, payslip.batchId))
        .where(
          and(
            eq(payslip.employmentId, employmentId),
            eq(payrollBatch.payPeriod, period),
            inArray(payrollBatch.status, ['processed', 'closed']),
          ),
        );
      const slip = slips.find((s) => s.runType === 'regular') ?? slips[0];
      if (!slip) continue;

      type LineOf = Partial<ComputedLine> & Pick<ComputedLine, 'payCode' | 'payItemName'>;
      const line = (over: LineOf, change = changes[changes.length - 1]): ComputedLine => ({
        employmentId,
        sourceCompensationId: change.compensationId,
        affectedPeriod: period,
        oldAmount: 0,
        newAmount: null,
        difference: 0,
        needsReview: false,
        reviewReason: null,
        ...over,
      });
      /** Listed without a figure, once for each change, so that each stays behind the duplicate guard. */
      const review = (reviewReason: BackPayReviewReason, over: LineOf) => {
        for (const change of changes) out.push(line({ ...over, needsReview: true, reviewReason }, change));
      };

      // What the run could SEE. `recorded_at <= the payslip's created_at` is the same test detection uses,
      // read the other way round.
      const visible = history.filter((h) => h.recordedAt.getTime() <= slip.createdAt.getTime());
      const overlapping = visible.filter(
        (h) => h.validFrom <= periodEnd && (h.validTo == null || h.validTo > periodStart),
      );
      const saved = slip.statutory as Record<string, unknown> | null;
      const stamped = saved != null && Object.prototype.hasOwnProperty.call(saved, 'salaryBasis');
      const salaryBasis = stamped ? readPayrollSalaryBasis(saved!.salaryBasis, periodEnd) : null;
      // ABSENT keeps legacy reconstruction only when its visible baseline starts no later than the paid period end.
      // A future-starting legacy denominator cannot establish what the paid run actually used.
      // A malformed new stamp must not silently change contract by falling back to legacy history.
      const legacyBaseline = [...visible].sort((a, b) => b.validFrom.localeCompare(a.validFrom))[0];
      const baseline = stamped
        ? salaryBasis ? { basic: Number(salaryBasis.basicSalary), payMode: salaryBasis.payMode } : null
        : legacyBaseline && legacyBaseline.validFrom <= periodEnd ? legacyBaseline : null;

      if (!baseline) {
        review('noBaselineSalary', { payCode: BASIC_PAY_CODE, payItemName: 'Basic Salary' });
        continue;
      }
      if (baseline.payMode !== 'monthly' && baseline.payMode !== 'custom_period') {
        review('nonMonthlyPayMode', { payCode: BASIC_PAY_CODE, payItemName: 'Basic Salary' });
        continue;
      }
      // ── UNPAID LEAVE IN THE MONTH ⇒ REFUSE THE MONTH ──────────────────────────────────────────────
      // The kernel deducts unpaid leave as `basicRaw / unpaidDivisor × unpaidDays`, a SEPARATE figure
      // that is NOT netted into `payslip.basic_salary`. So a backdated rise raises that deduction too,
      // and arrears that reworked only the basic would OVERPAY this month by
      // `(newBasic − oldBasic) / divisor × unpaidDays`. Recomputing the divisor here would mean
      // re-deriving proration settings, cut-off windows and working-day bases — exactly the drift the
      // payslip-as-anchor design exists to avoid — and the approved plan sequences unpaid-leave arrears
      // into pass 2 regardless. So the month is REFUSED with its reason rather than silently overpaid.
      const unpaid = await unpaidDaysByEmployment(tx, periodStart, periodEnd, [employmentId]);
      if ((unpaid.get(employmentId) ?? 0) > 0) {
        review('unpaidLeaveInPeriod', { payCode: 'UNPAID', payItemName: 'Unpaid leave' });
        continue;
      }
      if (overlapping.length > 1) {
        // The run blended two straddling records itself, so paidBasic / oldBasic is not a proration
        // factor and the anchor does not hold. Refuse rather than guess.
        review('blendedOriginal', { payCode: BASIC_PAY_CODE, payItemName: 'Basic Salary' });
        continue;
      }

      const oldBasic = baseline.basic;
      const paidBasic = Number(slip.basicSalary);
      if (!(oldBasic > 0)) {
        review('noBaselineSalary', { payCode: BASIC_PAY_CODE, payItemName: 'Basic Salary' });
        continue;
      }
      // See the file header: this reproduces whatever the run did to the monthly figure without
      // re-deriving any of it.
      const factor = paidBasic / oldBasic;
      const ratio = paidPart(slip.statutory, { paidBasic, oldBasic, dim });
      /** The month's basic with only the first `count` changes of this run counted. */
      const basicAfter = (count: number) => weightedMonthlyBasic(
        salaryWithout(history, new Set([...leftOut, ...changes.slice(count)].map((c) => c.compensationId)), { at: slip.createdAt, basic: oldBasic }),
        period,
      );
      const newBasic = basicAfter(changes.length);
      if (newBasic == null) continue;

      const reworkedBasic = round2(newBasic * factor);
      const basicSoFar = round2(paidBasic + earlier(BASIC_PAY_CODE));
      const salaryMoved = Math.abs(reworkedBasic - basicSoFar) >= 0.01;
      if (salaryMoved) {
        let reached = basicSoFar;
        for (const [i, change] of changes.entries()) {
          const next = round2((basicAfter(i + 1) ?? newBasic) * factor);
          out.push(
            line(
              {
                payCode: BASIC_PAY_CODE,
                payItemName: 'Basic Salary',
                oldAmount: basicSoFar,
                newAmount: reworkedBasic,
                difference: round2(next - reached),
              },
              change,
            ),
          );
          reached = next;
        }
      }

      // ── Every pay item calculated off basic salary, for free ──────────────────────────────────────
      // The recurring items in force in this period (the SAME window the kernel filters on) plus the
      // one-offs actually recorded on that batch, resolved TWICE through the kernel's own evaluator.
      const recurring = await tx
        .select({
          componentId: employmentPayComponent.componentId,
          amount: employmentPayComponent.amount,
          prorateOverride: employmentPayComponent.prorateOverride,
        })
        .from(employmentPayComponent)
        .where(
          and(
            eq(employmentPayComponent.employmentId, employmentId),
            lte(employmentPayComponent.validFrom, periodEnd),
            or(isNull(employmentPayComponent.validTo), gte(employmentPayComponent.validTo, periodStart)),
            isNull(employmentPayComponent.supersededAt),
          ),
        );
      const batchComps = await tx
        .select({ componentId: payrollBatchComponent.componentId, amount: payrollBatchComponent.amount })
        .from(payrollBatchComponent)
        .where(
          and(
            eq(payrollBatchComponent.batchId, slip.batchId),
            eq(payrollBatchComponent.employmentId, employmentId),
          ),
        );

      type Entry = ResolvablePayComponent & {
        name: string;
        catalogKind: string;
        prorate: boolean;
        rounding: string;
        isNonPayable: boolean;
      };
      const entries: Entry[] = [];
      for (const r of recurring) {
        const c = catalogById.get(r.componentId);
        if (!c) continue;
        assertPayComponentReady(c);
        entries.push({
          code: c.code,
          name: c.name,
          rule: c.rule,
          amount: Number(r.amount),
          resolutionOrder: c.resolutionOrder,
          kind: c.kind,
          catalogKind: c.kind,
          nonPayable: c.nonPayable,
          isNonPayable: c.nonPayable,
          prorate: r.prorateOverride ?? c.prorates,
          prorates: c.prorates,
          prorateOverride: r.prorateOverride,
          rounding: c.rounding,
          ...payFormulaRowInputs({ amount: r.amount }),
        });
      }
      for (const r of batchComps) {
        const c = catalogById.get(r.componentId);
        if (!c) continue;
        assertPayComponentReady(c);
        entries.push({
          code: c.code,
          name: c.name,
          rule: c.rule,
          amount: Number(r.amount),
          resolutionOrder: c.resolutionOrder,
          kind: c.kind,
          catalogKind: c.kind,
          nonPayable: c.nonPayable,
          isNonPayable: c.nonPayable,
          // r168 — a BATCH row is a one-off and must NOT count towards the fixed_allowances aggregate.
          oneOff: true,
          prorate: c.prorates,
          prorates: c.prorates,
          rounding: c.rounding,
          ...payFormulaRowInputs({ amount: r.amount }),
        });
      }

      if (entries.length > 0) {
        // days_worked is stored; hours are not (see the header) — so `hours: 0` here is only ever read by
        // rules that are flagged needs-review below and whose figures are therefore never used.
        const daysWorked = slip.daysWorked != null ? Number(slip.daysWorked) : dim;
        // e318eaec — `calendarDays` is the month's own length, which this recompute already has as `dim`;
        // it is NOT `daysWorked` (that one carries the tenure factor). Supplying it matters even though no
        // rule here is new: an absent scope input reads as 0, and 0 as a divisor would make an arrears line
        // silently pay nothing rather than reproduce what the run did.
        const base = { daysWorked, hours: 0, calendarDays: dim } as const;
        // `paidBasic` and `reworkedBasic` ARE basic × the run's own factor — the same quantity the kernel
        // calls basicGross and exposes as `prorated_basic` — so the two recomputes read the figure this
        // batch actually paid, and the one it would now pay, rather than a second derivation of either.
        // db45b286 — an ORP total also adds the month's one-off entries, at the amount that run paid, and a saved formula can
        // read one. They are read only when an item of this month needs them; none is an arrears line itself.
        const needsOneOffs = entries.some((e) => e.rule?.kind === 'formula_builder')
          || orpTotalClosure(catalog, { codes: entries.map((e) => e.code), withoutMembers: true }).totals.size > 0;
        const oneOffs: ResolvablePayComponent[] = !needsOneOffs ? []
          : payrollComponentRows({ recurring: [], batch: [], ledger: await readPayrollIndividualLedgerTx(tx, { batchId: slip.batchId, employmentIds: [employmentId] }) });
        const paid = [...entries, ...oneOffs];
        const scopeAt = (basic: number, proratedBasic: number): PayRuleScope => ({
          ...base, basic, proratedBasic, components: { [BASIC_PAY_CODE]: basic }, orpTotals: { basic, members: orpMembers },
        });
        const oldScope = scopeAt(oldBasic, paidBasic);
        const newScope = scopeAt(newBasic, reworkedBasic);
        // An item worked out by a saved formula needs the sources the payroll run gave the same evaluator.
        const formulas = paid.some((c) => c.rule?.kind === 'formula_builder')
          ? await paidMonthFormulasTx(tx, ctx, {
            slip, employmentId, period, ratio, changedFrom: periods[0], rows: paid, oldScope, newScope,
          })
          : null;
        const oldResolved = resolvePayComponentSet(paid, { ...oldScope, formulaBuilder: formulas?.atOld });
        const newResolved = resolvePayComponentSet(paid, { ...newScope, formulaBuilder: formulas?.atNew });
        const notReadBack = formulas?.notReadBack() ?? new Set<string>();
        // Hours are not on the payslip. An item the run paid nothing for, that one hour would have paid, had no hours that
        // month, so there is nothing to rework. Worked out only when asked; a saved formula cannot be asked, and answers 0.
        let atOneHour: number[] | null = null;
        const hadNoHours = (code: string, rows: readonly number[]) => {
          if (!Array.isArray((slip.statutory as { componentLines?: unknown } | null)?.componentLines) || paidOnPayslip(slip.statutory, code) !== 0) return false;
          const paidForOne = (atOneHour ??= resolvePayComponentSet(paid.map((c) => (c.rule?.kind === 'formula_builder' ? { ...c, rule: null, amount: 0 } : c)), { ...oldScope, hours: 1 }));
          return rows.every((i) => paidForOne[i] > 0);
        };

        // One pay item can have more than one row in a month; the month has one figure for it.
        const rowsOf = new Map<string, number[]>();
        for (const [i, e] of entries.entries()) {
          const code = e.code.trim().toUpperCase();
          if (code === BASIC_PAY_CODE) continue; // inert in the kernel; already paid above
          rowsOf.set(code, [...(rowsOf.get(code) ?? []), i]);
        }
        for (const [code, rows] of rowsOf) {
          const e = entries[rows[0]];
          const reads = readsOf(code);
          const readsHours = reads.some((c) => ruleReadsHours(c, ruleByCode));
          // No figure of a listed item can be stood behind, so its line shows what the payslip paid and claims nothing.
          const asPaid = { payCode: e.code, payItemName: e.name, oldAmount: paidOnPayslip(slip.statutory, code) };
          if (reads.some((c) => notReadBack.has(c))) {
            review(readsHours ? 'hoursNotStored' : e.isNonPayable ? 'nonPayableItem' : 'formulaNotReadBack', asPaid);
            continue;
          }
          // Both calculations below read 0 hours, so the difference they would show is not the item's. A saved formula that
          // came this far gave back what the run saved, hours included.
          if (salaryMoved && readsHours && e.rule?.kind !== 'formula_builder'
            && reads.some((c) => c === BASIC_PAY_CODE || ruleReadsSalary(ruleByCode.get(c))) && !hadNoHours(code, rows)) {
            review('hoursNotStored', asPaid);
            continue;
          }
          // Each row is rounded on its own, as the payslip paid it, and then they are added. Both the old and the new amount
          // are worked out as payroll does now (80728604), from the calculated amount and the exact part of the month, so
          // their difference is the salary change alone. The old one is not read as an earlier payroll rounded it: an item
          // that does not follow the salary would then show a sen of its own. `asBefore` only recognises what was paid.
          const amountOf = (which: 'old' | 'new', asBefore = false) => round2(rows.reduce((sum, i) => {
            const row = entries[i], byFormula = formulas?.amounts(row)?.[which];
            const resolved = (which === 'old' ? oldResolved : newResolved)[i], part = row.prorate ? ratio : null;
            return sum + Number(asBefore
              ? payItemAmountBeforeSingleRounding(byFormula?.nearestCent ?? resolved, row.rounding, byFormula ? null : part)
              : byFormula?.amount ?? roundPayItemAmount(resolved, row.rounding, part));
          }, 0));
          // A deduction that grows takes MORE pay away, so its arrears sign is inverted.
          const sign = e.catalogKind === 'deduction' ? -1 : 1;
          const paidSince = sign * earlier(code);
          const oldVal = round2(amountOf('old') + paidSince);
          const newVal = amountOf('new');
          if (round2(newVal - oldVal) === 0) continue; // this item does not follow basic — nothing to pay
          // A back pay from before the single rounding can have paid a sen (or a ringgit) more or less than today's figure. A
          // change that moves the salary settles that with it. One that leaves the salary where it is gets no line for it.
          if (!salaryMoved && paidSince !== 0 && round2(amountOf('old', true) + paidSince) === amountOf('new', true)) continue;
          if (readsHours) review('hoursNotStored', asPaid);
          else if (e.isNonPayable) review('nonPayableItem', { payCode: e.code, payItemName: e.name, oldAmount: oldVal });
          else out.push(line({ payCode: e.code, payItemName: e.name, oldAmount: oldVal, newAmount: newVal, difference: round2(sign * (newVal - oldVal)) }));
        }
      }

      // ── Overtime: surfaced, never guessed ─────────────────────────────────────────────────────────
      const [input] = await tx
        .select({ overtimeAmount: payrollInput.overtimeAmount, otSource: payrollInput.otSource })
        .from(payrollInput)
        .where(and(eq(payrollInput.batchId, slip.batchId), eq(payrollInput.employmentId, employmentId)))
        .limit(1);
      const ot = input ? Number(input.overtimeAmount) : 0;
      if (ot > 0) {
        // Manual OT can NEVER be reworked (only RM was kept). Attendance OT can, but the plan
        // sequences it after the Attendance Calculation Engine item — a different, honest reason.
        review(input?.otSource === 'manual' ? 'manualOvertime' : 'overtimeDeferred', { payCode: 'OVERTIME', payItemName: 'Overtime', oldAmount: ot });
      }
    }
  }
  return out;
}

/**
 * The part of the month a payslip paid, as exactly as it is still known. `paidBasic / oldBasic` alone is not exact: the
 * Basic Salary it divides was already rounded, and an amount that is CUT to the sen would lose one to that.
 * First the run's own saved factor; then, for a payslip from before it was saved, the calendar days that give the Basic
 * Salary it paid; else the two salaries. The first two are used only when they give back exactly that Basic Salary.
 */
function paidPart(statutory: unknown, p: { paidBasic: number; oldBasic: number; dim: number }): PayItemProration {
  const saved = (statutory as { reportContext?: { proration?: { factor?: unknown } } } | null)?.reportContext?.proration?.factor;
  if (typeof saved === 'number' && round2(p.oldBasic * saved) === round2(p.paidBasic)) return { numerator: saved, denominator: 1 };
  const days = Math.round((p.paidBasic / p.oldBasic) * p.dim);
  return round2((p.oldBasic * days) / p.dim) === round2(p.paidBasic)
    ? { numerator: days, denominator: p.dim }
    : { numerator: p.paidBasic, denominator: p.oldBasic };
}

// ───────────────────────────────── run lifecycle ─────────────────────────────────

/**
 * ONE COMPANY'S BACK PAY DOES ONE THING AT A TIME. Calculate, Verify, Approve and Cancel all decide from what the other runs
 * say: which changes are carried, what was paid so far, and the status of the run. Each takes this lock before it reads any
 * of that, so the second of two requests starts when the first one is saved, and sees it.
 *
 * Take it BEFORE the Access lock, never after. An approval takes the Access lock exclusively, and must not hold it while it
 * waits for a Calculate here: that would stop everybody else. The wait has a limit, like the Access lock's, and ends with the
 * same retryable 55P03.
 */
async function lockBackPayTx(tx: Tx, ctx: SessionContext, companyId: string): Promise<void> {
  await acquireBoundedAdvisoryLockTx(tx, `back-pay:${ctx.tenantId}:${companyId.toLowerCase()}`, false);
}

export type BackPayRunSummary = {
  id: string;
  companyId: string;
  companyName: string;
  targetPayPeriod: string;
  status: BackPayStatus;
  employeeCount: number;
  periodCount: number;
  total: number;
  needsReviewCount: number;
  createdByName: string | null;
  createdAt: Date;
  approvedByName: string | null;
  approvedAt: Date | null;
  postedAt: Date | null;
  cancelledAt: Date | null;
};

/**
 * Calculate a DRAFT run: detect, compute, persist the evidence. Writes nothing but `back_pay_run` /
 * `back_pay_line`, and pays nothing — Approve and Post is the only thing that moves money.
 */
export function calculateBackPay(
  ctx: SessionContext,
  p: { companyId: string; targetPayPeriod: string; compensationIds?: string[]; remarks?: string },
): Promise<{ runId: string; lineCount: number; total: number }> {
  if (!isBackPayPeriod(p.targetPayPeriod)) throw new Error('back-pay-invalid-period');
  return withTenant(ctx, async (tx) => {
    await lockBackPayTx(tx, ctx, p.companyId);
    const candidates = await detectArrearsTx(tx, { companyId: p.companyId });
    const wanted = p.compensationIds && p.compensationIds.length > 0 ? new Set(p.compensationIds) : null;
    const selected = wanted ? candidates.filter((c) => wanted.has(c.compensationId)) : candidates;
    const lines = await computeLinesTx(tx, ctx, { candidates: selected, leftOut: candidates.filter((c) => !selected.includes(c)) });
    if (lines.length === 0) throw new BackPayNothingToCalculateError();

    const [run] = await tx
      .insert(backPayRun)
      .values({
        tenantId: ctx.tenantId,
        companyId: p.companyId,
        targetPayPeriod: p.targetPayPeriod,
        status: 'draft',
        createdByUserId: ctx.userId ?? null,
        remarks: p.remarks ?? null,
      })
      .returning({ id: backPayRun.id });

    for (const l of lines) {
      await tx.insert(backPayLine).values({
        tenantId: ctx.tenantId,
        runId: run.id,
        employmentId: l.employmentId,
        sourceCompensationId: l.sourceCompensationId,
        affectedPeriod: l.affectedPeriod,
        payCode: l.payCode,
        payItemName: l.payItemName,
        oldAmount: money(l.oldAmount),
        newAmount: l.newAmount == null ? null : money(l.newAmount),
        difference: money(l.difference),
        needsReview: l.needsReview,
        reviewReason: l.reviewReason,
      });
    }
    const total = round2(lines.reduce((s, l) => s + (l.needsReview ? 0 : l.difference), 0));
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'back-pay-run',
      aggregateId: run.id,
      eventType: 'back-pay.calculated',
      actor: actorOf(ctx),
      // ADR-0030 redact-to-reference: counts and references, never a salary difference in the
      // append-only log. The amounts live on back_pay_line, which is RLS-gated to admins.
      payload: {
        companyId: p.companyId,
        targetPayPeriod: p.targetPayPeriod,
        lines: lines.length,
        employees: new Set(lines.map((l) => l.employmentId)).size,
        needsReview: lines.filter((l) => l.needsReview).length,
      },
    });
    return { runId: run.id, lineCount: lines.length, total };
  });
}

// ───────────────────────────────── the verification read model ─────────────────────────────────

export type BackPayGridRow = {
  employmentId: string;
  employeeName: string;
  employeeCode: string | null;
  payCode: string;
  payItemName: string;
  /** period → { old, new, diff } — the "one line per pay item, one column per affected month" grid. */
  byPeriod: Record<string, { old: number; new: number | null; diff: number; needsReview: boolean }>;
  /** The months that could be calculated. A month that needs review adds nothing, here or to what posts. */
  total: number;
  /** At least one month of this item needs review. */
  needsReview: boolean;
  /** At least one month was calculated, so `total` is a figure and not an empty sum. */
  hasFigure: boolean;
  reviewReason: BackPayReviewReason | null;
};

export type BackPayRunDetail = {
  run: BackPayRunSummary;
  /** Every affected month, oldest first — the grid's columns. */
  periods: string[];
  rows: BackPayGridRow[];
  /** Signed per-employee totals, which is what actually posts. */
  perEmployee: Array<{ employmentId: string; employeeName: string; employeeCode: string | null; total: number }>;
  total: number;
  /** True while the target period's run is still writable (draft, or not created yet). */
  targetWritable: boolean;
  targetRunStatus: string | null;
};

export function backPayRunDetail(ctx: SessionContext, runId: string): Promise<BackPayRunDetail | null> {
  return withTenant(ctx, async (tx) => {
    const [run] = await tx
      .select({
        id: backPayRun.id,
        companyId: backPayRun.companyId,
        companyName: company.legalName,
        targetPayPeriod: backPayRun.targetPayPeriod,
        status: backPayRun.status,
        createdAt: backPayRun.createdAt,
        approvedAt: backPayRun.approvedAt,
        postedAt: backPayRun.postedAt,
        cancelledAt: backPayRun.cancelledAt,
        createdByUserId: backPayRun.createdByUserId,
        approvedByUserId: backPayRun.approvedByUserId,
      })
      .from(backPayRun)
      .innerJoin(company, eq(company.id, backPayRun.companyId))
      .where(eq(backPayRun.id, runId))
      .limit(1);
    if (!run) return null;

    const lines = await tx
      .select({
        employmentId: backPayLine.employmentId,
        employeeName: person.fullName,
        employeeCode: employment.employeeCode,
        affectedPeriod: backPayLine.affectedPeriod,
        payCode: backPayLine.payCode,
        payItemName: backPayLine.payItemName,
        oldAmount: backPayLine.oldAmount,
        newAmount: backPayLine.newAmount,
        difference: backPayLine.difference,
        needsReview: backPayLine.needsReview,
        reviewReason: backPayLine.reviewReason,
      })
      .from(backPayLine)
      .innerJoin(employment, eq(employment.id, backPayLine.employmentId))
      .innerJoin(person, eq(person.id, employment.personId))
      .where(eq(backPayLine.runId, runId));

    const periods = [...new Set(lines.map((l) => l.affectedPeriod))].sort();
    const rowByKey = new Map<string, BackPayGridRow>();
    for (const l of lines) {
      const key = `${l.employmentId}|${l.payCode}`;
      const row =
        rowByKey.get(key) ??
        ({
          employmentId: l.employmentId,
          employeeName: l.employeeName,
          employeeCode: l.employeeCode,
          payCode: l.payCode,
          payItemName: l.payItemName,
          byPeriod: {},
          total: 0,
          needsReview: false,
          hasFigure: false,
          reviewReason: null,
        } satisfies BackPayGridRow);
      // Basic Salary has a line for each change that reached the month: the cell adds their shares, as the total does.
      const cell = row.byPeriod[l.affectedPeriod];
      if (!cell || cell.needsReview) {
        row.byPeriod[l.affectedPeriod] = {
          old: Number(l.oldAmount),
          new: l.newAmount == null ? null : Number(l.newAmount),
          diff: Number(l.difference),
          needsReview: l.needsReview,
        };
      } else {
        cell.diff = round2(cell.diff + Number(l.difference));
      }
      row.total = round2(row.total + Number(l.difference));
      if (l.needsReview) {
        row.needsReview = true;
        row.reviewReason = (l.reviewReason as BackPayReviewReason | null) ?? row.reviewReason;
      } else {
        row.hasFigure = true;
      }
      rowByKey.set(key, row);
    }
    const rows = [...rowByKey.values()].sort(
      (a, b) => a.employeeName.localeCompare(b.employeeName) || a.payCode.localeCompare(b.payCode),
    );

    const perEmpMap = new Map<string, { employmentId: string; employeeName: string; employeeCode: string | null; total: number }>();
    for (const r of rows) {
      if (!r.hasFigure) continue; // asserts no figure — excluded from what posts
      const hit = perEmpMap.get(r.employmentId) ?? {
        employmentId: r.employmentId,
        employeeName: r.employeeName,
        employeeCode: r.employeeCode,
        total: 0,
      };
      hit.total = round2(hit.total + r.total);
      perEmpMap.set(r.employmentId, hit);
    }
    const perEmployee = [...perEmpMap.values()].sort((a, b) => a.employeeName.localeCompare(b.employeeName));
    const total = round2(perEmployee.reduce((s, e) => s + e.total, 0));

    const [targetBatch] = await tx
      .select({ status: payrollBatch.status })
      .from(payrollBatch)
      .where(
        and(
          eq(payrollBatch.companyId, run.companyId),
          eq(payrollBatch.payPeriod, run.targetPayPeriod),
          eq(payrollBatch.runType, 'regular'),
        ),
      )
      .limit(1);

    const names = await actorNames(tx, [run.createdByUserId, run.approvedByUserId]);
    return {
      run: {
        id: run.id,
        companyId: run.companyId,
        companyName: run.companyName,
        targetPayPeriod: run.targetPayPeriod,
        status: run.status as BackPayStatus,
        employeeCount: new Set(lines.map((l) => l.employmentId)).size,
        periodCount: periods.length,
        total,
        needsReviewCount: rows.filter((r) => r.needsReview).length,
        createdByName: names.get(run.createdByUserId ?? '') ?? null,
        createdAt: run.createdAt,
        approvedByName: names.get(run.approvedByUserId ?? '') ?? null,
        approvedAt: run.approvedAt,
        postedAt: run.postedAt,
        cancelledAt: run.cancelledAt,
      },
      periods,
      rows,
      perEmployee,
      total,
      targetWritable: targetBatch == null || targetBatch.status === 'draft',
      targetRunStatus: targetBatch?.status ?? null,
    };
  });
}

async function actorNames(tx: Tx, ids: Array<string | null>): Promise<Map<string, string>> {
  const real = [...new Set(ids.filter((v): v is string => !!v))];
  if (real.length === 0) return new Map();
  // 0bf0b3f9 D3 option A: names through app.actor_display_names, not the reader's own person rows.
  return actorDisplayNamesTx(tx, real);
}

/** Every run for a company, newest first — the screen's history list. */
export function listBackPayRuns(ctx: SessionContext, p: { companyIds: string[] }): Promise<BackPayRunSummary[]> {
  return withTenant(ctx, async (tx) => {
    if (p.companyIds.length === 0) return [];
    const runs = await tx
      .select({
        id: backPayRun.id,
        companyId: backPayRun.companyId,
        companyName: company.legalName,
        targetPayPeriod: backPayRun.targetPayPeriod,
        status: backPayRun.status,
        createdAt: backPayRun.createdAt,
        approvedAt: backPayRun.approvedAt,
        postedAt: backPayRun.postedAt,
        cancelledAt: backPayRun.cancelledAt,
        createdByUserId: backPayRun.createdByUserId,
        approvedByUserId: backPayRun.approvedByUserId,
      })
      .from(backPayRun)
      .innerJoin(company, eq(company.id, backPayRun.companyId))
      .where(inArray(backPayRun.companyId, p.companyIds));
    if (runs.length === 0) return [];
    const lines = await tx
      .select({
        runId: backPayLine.runId,
        employmentId: backPayLine.employmentId,
        affectedPeriod: backPayLine.affectedPeriod,
        difference: backPayLine.difference,
        needsReview: backPayLine.needsReview,
      })
      .from(backPayLine)
      .where(inArray(backPayLine.runId, runs.map((r) => r.id)));
    const agg = new Map<string, { emps: Set<string>; periods: Set<string>; total: number; review: number }>();
    for (const l of lines) {
      const a = agg.get(l.runId) ?? { emps: new Set<string>(), periods: new Set<string>(), total: 0, review: 0 };
      a.emps.add(l.employmentId);
      a.periods.add(l.affectedPeriod);
      if (l.needsReview) a.review += 1;
      else a.total = round2(a.total + Number(l.difference));
      agg.set(l.runId, a);
    }
    const names = await actorNames(tx, runs.flatMap((r) => [r.createdByUserId, r.approvedByUserId]));
    return runs
      .map((r) => {
        const a = agg.get(r.id);
        return {
          id: r.id,
          companyId: r.companyId,
          companyName: r.companyName,
          targetPayPeriod: r.targetPayPeriod,
          status: r.status as BackPayStatus,
          employeeCount: a?.emps.size ?? 0,
          periodCount: a?.periods.size ?? 0,
          total: a?.total ?? 0,
          needsReviewCount: a?.review ?? 0,
          createdByName: names.get(r.createdByUserId ?? '') ?? null,
          createdAt: r.createdAt,
          approvedByName: names.get(r.approvedByUserId ?? '') ?? null,
          approvedAt: r.approvedAt,
          postedAt: r.postedAt,
          cancelledAt: r.cancelledAt,
        };
      })
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  });
}

/** Mark a draft run verified — the operator has read the grid (and, usually, exported it for sign-off).
 *  A separate step from posting on purpose: "verified" is what a manager signs, "posted" is what pays. */
export function verifyBackPayRun(ctx: SessionContext, p: { runId: string }): Promise<{ runId: string }> {
  return withTenant(ctx, async (tx) => {
    const run = await lockRunTx(tx, ctx, p.runId);
    if (run.status !== 'draft') throw new BackPayStatusError(run.status, 'draft');
    await tx.update(backPayRun).set({ status: 'verified', updatedAt: new Date() }).where(eq(backPayRun.id, run.id));
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'back-pay-run',
      aggregateId: run.id,
      eventType: 'back-pay.verified',
      actor: actorOf(ctx),
      payload: { companyId: run.companyId, targetPayPeriod: run.targetPayPeriod },
    });
    return { runId: run.id };
  });
}

async function loadRunTx(tx: Tx, runId: string) {
  const [run] = await tx.select().from(backPayRun).where(eq(backPayRun.id, runId)).limit(1);
  if (!run) throw new BackPayRunNotFoundError();
  return run;
}

/** The run to change, read again once nothing else in its company's Back Pay is under way. Its company never changes. */
async function lockRunTx(tx: Tx, ctx: SessionContext, runId: string) {
  const { companyId } = await loadRunTx(tx, runId);
  await lockBackPayTx(tx, ctx, companyId);
  return loadRunTx(tx, runId);
}

/**
 * APPROVE AND POST — the only thing here that moves money, and it moves it exactly one way: new one-off
 * transactions on the TARGET (current) period.
 *
 * The whole posting happens in ONE transaction. That matters more than it might look: 22 employees is a
 * realistic run, and `createIndividualTxnsBulk` cannot express "a different amount per employee" in a
 * single transaction (it writes the same grid to every payee), so looping it would open N transactions
 * with no cross-employee rollback and could leave a run half paid. `insertIndividualTxnsTx` is the same
 * insert + event, taking the caller's transaction.
 *
 * NETTED PER (employee, affected month) so the payslip carries one legible arrears line per covered
 * month. A positive net posts as an `earning`, a negative one as a `deduction` — amounts on
 * payroll_individual_txn are MAGNITUDES and the kind carries the sign.
 */
export function approveAndPostBackPay(
  ctx: SessionContext,
  p: { runId: string },
): Promise<{ runId: string; postedCount: number; total: number }> {
  p={...p};ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(g=>({...g}))};
  return withTenant(ctx, async (tx) => {
    const run = await lockRunTx(tx, ctx, p.runId);
    await lockPayComponentCatalogTx(tx,ctx);
    if (run.status !== 'draft' && run.status !== 'verified') throw new BackPayStatusError(run.status, 'verified');

    const [target] = await tx
      .select({ id: payrollBatch.id, status: payrollBatch.status })
      .from(payrollBatch)
      .where(
        and(
          eq(payrollBatch.companyId, run.companyId),
          eq(payrollBatch.payPeriod, run.targetPayPeriod),
          eq(payrollBatch.runType, 'regular'),
        ),
      )
      .limit(1);
    // Posting into a run that is already processed or closed would make its figures disagree with its
    // inputs. Refuse rather than mark it for recalculation behind the operator's back.
    if (target && target.status !== 'draft') throw new BackPayTargetRunNotDraftError(target.status);

    const lines = await tx
      .select({
        id: backPayLine.id,
        employmentId: backPayLine.employmentId,
        affectedPeriod: backPayLine.affectedPeriod,
        difference: backPayLine.difference,
        needsReview: backPayLine.needsReview,
      })
      .from(backPayLine)
      .where(and(eq(backPayLine.runId, run.id), eq(backPayLine.needsReview, false)));

    // Net per (employee, affected month).
    const netted = new Map<string, { employmentId: string; period: string; amount: number; lineIds: string[] }>();
    for (const l of lines) {
      const key = `${l.employmentId}|${l.affectedPeriod}`;
      const hit = netted.get(key) ?? { employmentId: l.employmentId, period: l.affectedPeriod, amount: 0, lineIds: [] };
      hit.amount = round2(hit.amount + Number(l.difference));
      hit.lineIds.push(l.id);
      netted.set(key, hit);
    }
    const payable = [...netted.values()].filter((n) => Math.abs(n.amount) >= 0.01);

    const earningId = await ensureBackPayComponentTx(tx, ctx, 'earning');
    const deductionId = await ensureBackPayComponentTx(tx, ctx, 'deduction');
    // The transaction date is the FIRST day of the target period: the arrears belong to the month they
    // are paid in. This automatic writer keeps its established date convention.
    const txnDate = `${run.targetPayPeriod}-01`;

    const rows = payable.map((n) => ({
      employmentId: n.employmentId,
      kind: (n.amount >= 0 ? 'earning' : 'deduction') as 'earning' | 'deduction',
      componentId: n.amount >= 0 ? earningId : deductionId,
      txnDate,
      amount: Math.abs(n.amount),
      notes: `Back pay ${n.period} (run ${run.id.slice(0, 8)})`,
    }));
    const ids = await insertIndividualTxnsTx(tx, ctx, {
      batchId: target?.id ?? null,
      companyId: run.companyId,
      payPeriod: run.targetPayPeriod,
      rows,
    });
    for (const [i, n] of payable.entries()) {
      await tx.update(backPayLine).set({ postedTxnId: ids[i] }).where(inArray(backPayLine.id, n.lineIds));
    }

    const now = new Date();
    await tx
      .update(backPayRun)
      .set({ status: 'posted', approvedByUserId: ctx.userId ?? null, approvedAt: now, postedAt: now, updatedAt: now })
      .where(eq(backPayRun.id, run.id));
    const total = round2(payable.reduce((s, n) => s + n.amount, 0));
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'back-pay-run',
      aggregateId: run.id,
      eventType: 'back-pay.posted',
      actor: actorOf(ctx),
      // Counts and references only — the amounts stay on the RLS-gated lines (ADR-0030 Layer 0).
      payload: {
        companyId: run.companyId,
        targetPayPeriod: run.targetPayPeriod,
        postings: ids.length,
        employees: new Set(payable.map((n) => n.employmentId)).size,
      },
    });
    return { runId: run.id, postedCount: ids.length, total };
  });
}

/**
 * CANCEL — withdraw a run and, if it had posted, remove the one-off transactions it created.
 *
 * Only while the target run is still DRAFT. Once it is processed the money has been calculated into
 * somebody's payslip, and silently pulling it back out is exactly the kind of quiet edit this feature
 * exists to avoid. The run and its lines are KEPT: a cancelled run is the record of what was calculated
 * and withdrawn, and cancelling is what releases its salary revisions back to detection.
 *
 * "Still draft" must stay true until the money is out, so the month's payroll lock comes before the check: the one that
 * opening, processing and closing its run take, and every other writer of one-off transactions. An approval needs no such
 * step. It holds the Access lock exclusively, which each of them takes shared.
 */
export function cancelBackPayRun(ctx: SessionContext, p: { runId: string }): Promise<{ runId: string; removed: number }> {
  return withTenant(ctx, async (tx) => {
    const run = await lockRunTx(tx, ctx, p.runId);
    if (run.status === 'cancelled') throw new BackPayStatusError(run.status, 'draft|verified|posted');

    let removed = 0;
    if (run.status === 'posted') {
      // That lock waits without a limit of its own, and the company's other Back Pay requests wait for this one.
      await tx.execute(sql`select set_config('lock_timeout', ${`${ACCESS_CONFIGURATION_LOCK_WAIT_MS}ms`}, true)`);
      await lockNativePayrollPeriodsTx(tx, ctx, [{ companyId: run.companyId, payPeriod: run.targetPayPeriod }]);
      const [target] = await tx
        .select({ status: payrollBatch.status })
        .from(payrollBatch)
        .where(
          and(
            eq(payrollBatch.companyId, run.companyId),
            eq(payrollBatch.payPeriod, run.targetPayPeriod),
            eq(payrollBatch.runType, 'regular'),
          ),
        )
        .limit(1);
      if (target && target.status !== 'draft') throw new BackPayTargetRunNotDraftError(target.status);

      const posted = await tx
        .select({ txnId: backPayLine.postedTxnId })
        .from(backPayLine)
        .where(and(eq(backPayLine.runId, run.id), isNotNull(backPayLine.postedTxnId)));
      const txnIds = [...new Set(posted.map((r) => r.txnId).filter((v): v is string => v != null))];
      if (txnIds.length > 0) {
        await tx.update(backPayLine).set({ postedTxnId: null }).where(eq(backPayLine.runId, run.id));
        await tx.delete(payrollIndividualTxn).where(inArray(payrollIndividualTxn.id, txnIds));
        removed = txnIds.length;
      }
    }

    const now = new Date();
    await tx
      .update(backPayRun)
      .set({ status: 'cancelled', cancelledByUserId: ctx.userId ?? null, cancelledAt: now, updatedAt: now })
      .where(eq(backPayRun.id, run.id));
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'back-pay-run',
      aggregateId: run.id,
      eventType: 'back-pay.cancelled',
      actor: actorOf(ctx),
      payload: { companyId: run.companyId, targetPayPeriod: run.targetPayPeriod, removedPostings: removed },
    });
    return { runId: run.id, removed };
  });
}

/**
 * The Back Pay pay items, created on FIRST USE rather than at install: a tenant that never has arrears
 * should not carry two items it did not ask for. Required because a payable one-off row must name a
 * master item (core/payroll-individual-txn.ts ComponentRequiredError).
 *
 * Statutory treatment: arrears ARE wages. EPF/SOCSO/EIS and PCB all apply in the month of payment, which
 * is precisely why back pay rides the ordinary one-off path instead of rewriting a closed month. HR can
 * rename them and adjust the treatment afterwards — this only seeds a sane default, and re-running it
 * never overwrites an existing row's configuration.
 */
async function ensureBackPayComponentTx(tx: Tx, ctx: SessionContext, kind: 'earning' | 'deduction'): Promise<string> {
  const code = kind === 'earning' ? BACK_PAY_EARNING_CODE : BACK_PAY_DEDUCTION_CODE;
  const [existing] = await tx
    .select({ id: payComponent.id })
    .from(payComponent)
    .where(and(eq(payComponent.tenantId, ctx.tenantId), eq(payComponent.code, code)))
    .limit(1);
  if (existing) return existing.id;
  const name = kind === 'earning' ? 'Back Pay (Arrears)' : 'Back Pay Recovery';
  const [row] = await tx
    .insert(payComponent)
    .values({
      tenantId: ctx.tenantId,
      code,
      name,
      kind: kind === 'earning' ? 'allowance' : 'deduction',
      includedInEpf: true,
      includedInSocsoEis: true,
      includedInPcb: true,
      includedInHrdfBase: true,
      isNonPayable: false,
      // Arrears are a settled figure for months already worked — proration would scale a debt that has
      // already been sized. Never prorate.
      prorates: false,
      // ── WHY THE PCB CLASSIFICATION IS LEFT UNDECLARED, WHICH IS A DELIBERATE CHOICE ────────────────
      // The first draft declared `pcbRemunerationType: 'additional'` on the reasoning that an arrears
      // lump sum is additional remuneration under the LHDN computerised calculation. Tracing it through
      // the kernel showed that routes the amount into the BONUS bucket — and the kernel's own comment
      // there reads "Bonus is additional remuneration: EPF + PCB (difference method), EXCLUDED from
      // SOCSO/EIS". Arrears of WAGES are not excluded from SOCSO/EIS, and the approved plan promises in
      // as many words that the arrears "attract EPF, SOCSO and PCB in the month they are actually paid".
      // Leaving it null makes the kernel infer the stream from the flags exactly as it does for every
      // item the default catalog seeds (none of which declares one either): epf + socso ⇒ ordinary wage,
      // which is EPF, SOCSO, EIS and PCB. That is the promise, and it is the conservative reading. HR can
      // reclassify afterwards — the plan says so — but the default must not quietly drop two contributions.
      pcbRemunerationType: null,
      pcbExemptionCode: null,
      displayCategory: kind === 'earning' ? 'allowance' : 'deduction',
      // AI-native S6b: a standard item the product creates is marked by the frozen word-list rule (core/ai-sensitive-names.ts).
      aiSensitive: seededPayItemAiSensitive(name),
    })
    .returning({ id: payComponent.id });
  await appendEvent(tx, {
    tenantId: ctx.tenantId,
    aggregateType: 'pay-component',
    aggregateId: row.id,
    eventType: 'pay-component.created',
    actor: actorOf(ctx),
    payload: { code, reason: 'back-pay-first-use' },
  });
  return row.id;
}
