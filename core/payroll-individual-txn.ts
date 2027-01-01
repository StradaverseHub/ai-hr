import { isTxnUnit } from '../lib/payroll-transaction-units';
import {lockPayComponentCatalogReadTx} from './pay-component-catalog-lock';
import {individualTxnPricingMarkerTx,preloadIndividualTxnPricingTx,priceIndividualTxnInputTx,profileDailyRateEntryOf,type IndividualCalculationMethod} from '../packs/payroll/individual-calculation';
import { assertPayComponentCompaniesTx, PayComponentCompanyError } from './pay-component-company';
import { payComponentAppliesToCompany } from '../lib/pay-component-company';
import { deriveIndividualTxnAmountTx, isProfileDailyRateCandidate, preloadOrpTotalsTx, profileDailyRateDate, TxnQuantityRequiredError, type IndividualTxnEntryStyle } from './pay-components';
import type { OrpTotalsReader } from './payroll-orp-totals';
import { payRuleAcceptsMinutes, payRuleInputUnit, type PayRule } from './pay-rule';
import {payrollEmploymentEnd,payrollEmploymentPredicate,type PayrollEligibilityRun} from './payroll-employment-eligibility';
/**
 * 1.2.2 Individual Transaction (ADR-0056, amended by f1564110 Phase 2) — a pure dated one-off payroll
 * transaction ledger.
 *
 * Per-employee, non-recurring transactions of five kinds (earning / deduction / overtime / unpaid / leave),
 * each tied to a transaction date and belonging to exactly one (company, pay month). A row is EITHER
 * attached to a month+cycle batch (batchId set — the original shape) OR unattached (batchId NULL,
 * companyId + payPeriod set): keyed in BEFORE any payroll run exists for the month, then stamped onto a run
 * automatically inside generatePayslips (attach-on-generate, core/payroll.ts) — the month's REGULAR run for
 * a row that names no cycle, and since c11e81aa the run whose OWN cycle the row names when it names one
 * (`collectableCycleIds`). "The regular run collects everything" is no longer true and code that still
 * assumes it is stale, not merely imprecise. Deleting
 * a draft run DETACHES its rows back to unattached instead of destroying them (teardownDraftChildren).
 *
 * Scope: the LEDGER lives here; kernel consumption (f1564110 Phase 3) lives in core/payroll.ts behind
 * INDIVIDUAL_TXN_PAY_ENABLED (default OFF ⇒ the ledger stays record-only, byte-identical). Flag on, the
 * generate fold pays/deducts the batch's rows: earning/deduction rows ride the typed-pay-component fold
 * (component statutory flags; componentless legacy rows use conservative defaults), overtime adds to the OT
 * figure, unpaid adds to the unpaid deduction, leave stays record-only (v1). `quantity`/`unit` remain
 * descriptive. "No carry-forward" is keyed by `payPeriod`: a row belongs to a single month and nothing
 * copies it forward.
 *
 * Substrate discipline: every write appends a DomainEvent. Payloads are redaction-safe (reference ids + kind,
 * no cleartext amounts — ADR-0030 Layer-0 precedent, mirroring setEmploymentPayComponent).
 */
import { and, asc, desc, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { actorOf, appendEvent, appendEvents } from '../db/events';
import { assertPayComponentReady } from '../lib/pay-component-contract';
import {
  company,
  employment,
  payComponent,
  payrollBatch,
  payrollCycle,
  payrollIndividualTxn,
  person,
  type PayrollTxnKind,
} from '../db/schema';
import {
  BatchNotDraftError,
  PayrollPermissionDeniedError,
  daysInMonth,
  markBatchNeedsRecalc,
  resolveBatchScopeFilter,
  resolvePayrollPermission,
  type BatchScope,
} from './payroll';
import { companySegmentsForPeriodBulk, employedByCompanyDuring } from './employment-company';
import { PayrollExclusionCoversPeriodError, payrollExclusionCoversPeriodTx } from './payroll-exclusion';
import { settingEnabled } from './entitlements';
import { isTransactionEffectiveDate } from '../lib/transaction-effective-date';
import { collectingRun } from '../lib/payroll-collecting-run';
import {lockNativePayrollPeriodsTx,lockNativePayrollBatchPeriodTx} from './payroll-period-lock';
import {attendanceLineKind,AttendanceLineReadOnlyError} from '../lib/attendance-deduction';

const money = (v: number) => Number(v).toFixed(2);

/** The five transaction kinds (kept in sync with payrollTxnKindEnum). */
export const TXN_KINDS = ['earning', 'deduction', 'overtime', 'unpaid', 'leave'] as const;
export type TxnKind = (typeof TXN_KINDS)[number];
export const isTxnKind = (v: unknown): v is TxnKind => TXN_KINDS.includes(v as TxnKind);

/** The descriptive unit set for `quantity` (validated app-side; mirrors the ROUNDING_METHODS pattern). */
export { TXN_UNITS, isTxnUnit, type TxnUnit } from '../lib/payroll-transaction-units';

/**
 * 4e403268 (0432) — WHERE a ledger line came from. Same shape as TXN_UNITS above and for the same reason:
 * a text column validated by ONE literal set here, not a pg enum that costs a migration every time another
 * module learns to post into payroll.
 *
 * `manual` is first and is the DEFAULT MEANING OF NULL — see `txnSourceOf`. That is what makes this
 * column additive with no backfill: every row written before 0432 was keyed by hand, so reading null as
 * 'manual' states the truth about all of them.
 *
 * Nothing writes anything but 'manual' today. Attendance and Leave do not post into this ledger (the
 * request's points 13–15), and the Import / Sync button from the wireframe is deliberately not built —
 * it would be furniture with no behaviour behind it. The vocabulary and the uniqueness guard exist so
 * that work is a writer, not a schema change.
 */
export const TXN_SOURCES = ['manual', 'attendance', 'leave', 'import', 'system', 'submission'] as const;
export type TxnSource = (typeof TXN_SOURCES)[number];
export const isTxnSource = (v: unknown): v is TxnSource => TXN_SOURCES.includes(v as TxnSource);
/** A stored `source` as the application reads it. NULL means 'manual' — never "unknown". */
export const txnSourceOf = (v: string | null | undefined): TxnSource => (isTxnSource(v) ? v : 'manual');

/** Thrown when an individual-transaction row is absent (missing / already-deleted id). Distinct from
 *  `BatchNotDraftError`, which is reserved for the real non-draft batch case. */
export class TxnNotFoundError extends Error {
  constructor(public readonly id: string) {
    super(`Individual transaction ${id} was not found.`);
    this.name = 'TxnNotFoundError';
  }
}

/** Thrown when an entry's `kind` is not one of the five supported kinds. */
export class InvalidTxnKindError extends Error {
  constructor(public readonly kind: string) {
    super(`"${kind}" is not a valid individual-transaction kind.`);
    this.name = 'InvalidTxnKindError';
  }
}

/** Thrown when an entry's `unit` is not one of TXN_UNITS (lib/payroll-transaction-units.ts), or (0f4f9b77) is Minutes on
 *  a pay item whose own rule prices the quantity but reads no keyed hours or days (payRuleAcceptsMinutes). */
export class InvalidTxnUnitError extends Error {
  constructor(public readonly unit: string) {
    super(`"${unit}" is not a valid individual-transaction unit.`);
    this.name = 'InvalidTxnUnitError';
  }
}

/** 4e403268 — thrown when an entry's `source` is not one of TXN_SOURCES. Refused rather than coerced to
 *  'manual': a row whose provenance we cannot name must not be recorded as hand-keyed. */
export class InvalidTxnSourceError extends Error {
  constructor(public readonly source: string) {
    super(`"${source}" is not a valid individual-transaction source.`);
    this.name = 'InvalidTxnSourceError';
  }
}

/** The supplied work date is not a real ISO calendar date. */
export class InvalidTxnDateError extends Error {
  constructor(public readonly txnDate: string) {
    super('Enter a valid Effective Date in YYYY-MM-DD format.');
    this.name = 'InvalidTxnDateError';
  }
}

/**
 * ad6ed930 — the Effective Date is after the employee's last day (payrollEmploymentEnd: the earlier of termination
 * and resignation date, else the last working date — 7da649d3). The Individual Transaction window caps its date picker there for convenience;
 * this is the server's refusal, with the date, so the window can say "This employee left on …". `leftOn` is ISO.
 */
export class TxnAfterLeavingDateError extends Error {
  constructor(public readonly employmentId: string, public readonly txnDate: string, public readonly leftOn: string) {
    super(`This employee left on ${leftOn}. Choose an effective date on or before that day.`);
    this.name = 'TxnAfterLeavingDateError';
  }
}

/**
 * ad6ed930 — refuse any (employment, Effective Date) pair dated after that employment's last day. One set-based read
 * for the whole submission (no per-row query). Employments with no last day pass untouched.
 */
export async function assertTxnDatesWithinEmploymentTx(tx: Tx, employmentIds: readonly string[], txnDates: readonly string[]): Promise<void> {
  if (employmentIds.length === 0 || txnDates.length === 0) return;
  const latest = [...txnDates].sort()[txnDates.length - 1]!;
  const rows = await tx
    .select({ id: employment.id, leftOn: sql<string | null>`${payrollEmploymentEnd}::text` })
    .from(employment)
    .where(and(inArray(employment.id, [...employmentIds]), sql`${payrollEmploymentEnd} < ${latest}::date`));
  for (const r of rows) {
    if (!r.leftOn) continue;
    const after = txnDates.filter((d) => d > r.leftOn!).sort()[0];
    if (after) throw new TxnAfterLeavingDateError(r.id, after, r.leftOn);
  }
}

/** Thrown when a bulk row's `amount` is not strictly positive. Deductions are represented by
 *  kind='deduction' with a POSITIVE magnitude (the ledger stores amounts as magnitudes via money()),
 *  so zero/negative is never a legitimate value. Kept as a validation-key throw (not an exported class)
 *  per the actions.ts friendly-key pattern; surfaced as the 'amountNotPositive' key. */
export class AmountNotPositiveError extends Error {
  constructor(public readonly amount: number) {
    super(`Amount ${amount} must be greater than zero.`);
    this.name = 'AmountNotPositiveError';
  }
}

/** Thrown when the chosen employment does not belong to the batch's company. The employee-first flow can
 *  otherwise resolve a batch in the wrong company (createIndividualTxn does not cross-check), so the bulk
 *  wrapper is the defence-in-depth backstop behind the UI's company filter (C3). */
export class CompanyMismatchError extends Error {
  constructor(
    public readonly employmentCompanyId: string,
    public readonly batchCompanyId: string,
  ) {
    super(`Employment company ${employmentCompanyId} does not match batch company ${batchCompanyId}.`);
    this.name = 'CompanyMismatchError';
  }
}

/**
 * WHY A SCOPED RUN EXCLUDES SOMEBODY, as a token the screens turn into a sentence.
 *
 * 4b909202 — an operator reads "the run was set up for the Finance department" and "the run names its
 * own list of people" as two different situations with two different fixes, and the old refusal said
 * neither. `mixed` is a run that carries both dimensions at once, which is neither of those sentences
 * and must not be told as though it were one of them.
 */
export const BATCH_SCOPE_REASONS = ['departments', 'employees', 'mixed'] as const;
export type BatchScopeReason = (typeof BATCH_SCOPE_REASONS)[number];

/**
 * The facts a scope refusal has to be able to name. Built at the throw site (where the run and the
 * employee are both already resolved) rather than re-derived by whoever catches it, so the screen, the
 * import's downloadable error report and any future caller all say the same thing about one situation.
 *
 * `employeeName` is a person's own name, not a translated word — it is safe to carry through a service
 * boundary that must otherwise stay locale-free (see `txnImportReason`).
 *
 * `payPeriod` CROSSES AS THE RAW ISO MONTH, 'YYYY-MM', AND EVERY CATALOGUE INTERPOLATES IT VERBATIM —
 * no locale turns it into a month name today, so what the operator reads is "2026-05" in all six. (An
 * earlier version of this note claimed the catalogue formats it; it does not, and a reader who went
 * looking for that formatting step would not find one.) It crosses as DATA rather than as a built
 * string because that is what leaves the choice open: a locale that later wants "Mei 2026" can add the
 * date skeleton at its own key without this boundary — or any of its callers — changing.
 */
export type BatchScopeRefusalDetail = {
  /** The run's pay month, 'YYYY-MM'. */
  payPeriod: string;
  /** The excluded employee, as the operator knows them (full name, else employee code). */
  employeeName: string;
  reason: BatchScopeReason;
  /**
   * r255 — CAN THIS REFUSAL BE RESOLVED BY WIDENING THE RUN? True only when the employment is
   * period-active on the run's company (the dated window the reprocess ADD classification applies), i.e.
   * when `addEmploymentToBatchScope` would both succeed AND leave a run that can still be closed.
   *
   * r256 — THE SCREEN OFFERS **CONTINUE** ONLY WHEN THIS IS TRUE, and states the reason instead when it
   * is not. (r255 gated a separate "Add {employee} to this run" button on the same flag; the button is
   * gone, the flag and everything it protects are not.) Offering a way forward otherwise marks a
   * processed run for a recalculation nobody can perform — the added person has no payslip, so the
   * Reprocess screen never lists them, `reprocessSelectedEmployees` classifies them 'neither', and
   * `removeEmployeePayroll` has nothing to remove: the run cannot be closed again without a full reset.
   * A refusal with no way forward is what this round set out to remove; a PROMPT with no way forward
   * would have been worse than the refusal it replaced.
   *
   * It is advisory, never the enforcement. `createIndividualTxnsBulk` re-asks the same window inside the
   * widening transaction, so a Continue pressed on a stale prompt is refused rather than honoured.
   */
  canAddToRun: boolean;
};

/** Thrown when the batch's scope (departments / explicit employments) excludes the chosen employment.
 *  A scoped batch narrows generation to a subset; the ledger FK does not enforce membership, so an
 *  out-of-scope row would be silently ignored at generation — reject it here instead (C4).
 *
 *  4b909202 — IT CARRIES ITS DETAIL. This is the refusal the reporter quoted ("This employee is not
 *  included in the selected payroll run"), and the complaint was not that it fires: it is that it names
 *  nothing. It has never been about the run's STATUS — it fires identically on a draft — so a message
 *  that leaves the operator guessing sends them to look at the wrong thing entirely. `detail` is
 *  required rather than optional precisely so no future throw site can reintroduce the bare sentence. */
export class EmploymentNotInBatchScopeError extends Error {
  constructor(
    public readonly employmentId: string,
    public readonly batchId: string,
    public readonly detail: BatchScopeRefusalDetail,
  ) {
    super(`Employment ${employmentId} is not in the scope of batch ${batchId}.`);
    this.name = 'EmploymentNotInBatchScopeError';
  }
}

/**
 * r255 — Thrown when a run is asked to take on somebody who was NOT EMPLOYED during its pay month.
 *
 * WHY WIDENING HAS TO REFUSE THIS AND NOT MERELY DECLINE TO HELP. `addEmploymentToBatchScope` widens the
 * scope and, on a processed run, marks the employment for recalculation in the same transaction. The
 * mark is what Close refuses past — and the only things that can CLEAR it are a reprocess that writes
 * the person a payslip, a removal of a payslip they have, or a full reset of the run. All three of those
 * apply the dated window (`hiredOn <= period end`, `terminatedOn` null-or-`>= period start`, employed by
 * the company during the window), so an employment outside it can be marked and then never unmarked: the
 * operator is left holding a processed run they cannot close and cannot repair from any screen.
 *
 * So the window is tested BEFORE the widening, with the same three facts the reprocess ADD
 * classification reads, and the refusal names the run and the month rather than widening into a dead end.
 */
export class EmploymentNotActiveInPeriodError extends Error {
  constructor(
    public readonly employmentId: string,
    public readonly batchId: string,
    public readonly payPeriod: string,
  ) {
    super(`Employment ${employmentId} was not employed during ${payPeriod}, so batch ${batchId} cannot cover it.`);
    this.name = 'EmploymentNotActiveInPeriodError';
  }
}

/** Thrown when a multi-employee bulk save is called with an empty employee selection. The wizard now
 *  supports selecting one OR many employees; zero is never valid — a save must name at least one payee. */
export class EmptyEmployeeSelectionError extends Error {
  constructor() {
    super('At least one employee must be selected for a one-off transaction.');
    this.name = 'EmptyEmployeeSelectionError';
  }
}

/** Thrown when the submitted grid contains two IDENTICAL rows (same kind + date + amount + remarks). Two
 *  legitimate same-day claims always differ in amount or remarks; a byte-for-byte duplicate row is a keying
 *  mistake (a double paste / double-click), so we reject it before write rather than silently double-post the
 *  same allowance/deduction. Detection is scoped to WITHIN one submission — recording the same grid for many
 *  employees (the multi-employee cartesian) is expressly allowed and never treated as a duplicate. */
export class DuplicateTxnRowError extends Error {
  constructor(public readonly signature: string) {
    super(`Duplicate transaction row: ${signature}.`);
    this.name = 'DuplicateTxnRowError';
  }
}

/** Canonical signature of a grid row for duplicate detection (kind + component + date + normalised amount +
 *  remarks). The component id participates (Phase 3): two same-amount rows on DIFFERENT master items are two
 *  legitimate distinct entries, not a double paste. */
function txnRowSignature(r: { kind: string; txnDate: string; amount: number; notes?: string | null; componentId?: string | null }): string {
  return [r.kind, r.componentId ?? '', r.txnDate, money(r.amount), (r.notes ?? '').trim().toLowerCase()].join('|');
}

/** Thrown when a period-keyed (unattached) write carries a malformed pay period (must be 'YYYY-MM'). */
export class InvalidPayPeriodError extends Error {
  constructor(public readonly payPeriod: string) {
    super(`"${payPeriod}" is not a valid pay period (expected YYYY-MM).`);
    this.name = 'InvalidPayPeriodError';
  }
}

/** Thrown when a write names NEITHER a batch NOR a (company, pay period) pair — the row would be
 *  unaddressable (the 0175 CHECK enforces the same invariant at the DB layer). */
export class MissingTxnTargetError extends Error {
  constructor() {
    super('Either a batchId or a (companyId, payPeriod) pair is required.');
    this.name = 'MissingTxnTargetError';
  }
}

/** 'YYYY-MM' shape check for period-keyed writes (mirrors the 0175 format CHECK). */
export const isPayPeriod = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}$/.test(v);

// ───────────────────── f1564110 Phase 3 — component-carrying payable rows ─────────────────────

/** True when the payroll kernel consumes this ledger (INDIVIDUAL_TXN_PAY_ENABLED). Read per call, not at
 *  module load, so tests (and a restarted server) see the live env value — mirrors the kernel's own read. */
export const individualTxnPayEnabled = (ctx: SessionContext): boolean =>
  settingEnabled(ctx, 'payroll.individual_txn_pay_enabled');

/** The two payable ledger kinds — the only kinds that may (and, flag-on, must) carry a component. */
export const PAYABLE_TXN_KINDS: readonly TxnKind[] = ['earning', 'deduction'];

/** Thrown when a NEW payable (earning/deduction) row is keyed without a Payroll Item Master component while
 *  INDIVIDUAL_TXN_PAY_ENABLED is on. With the kernel consuming the ledger, the component supplies the
 *  statutory flags (EPF/SOCSO/PCB/HRDF) — requiring the pick prevents silently mis-taxed one-offs. Legacy
 *  componentless rows (keyed before the flag) still fold with conservative defaults; only NEW writes are
 *  gated. Create-paths only — an edit of a legacy row is not a new payable row. */
export class ComponentRequiredError extends Error {
  constructor(public readonly kind: string) {
    super(`A pay item (component) is required for a new "${kind}" transaction while individual-transaction pay is enabled.`);
    this.name = 'ComponentRequiredError';
  }
}

/** Thrown when a row's component pick is invalid: unknown/archived component, a component on a
 *  non-payable kind (overtime/unpaid/leave never carry one), or a catalog kind that does not match the
 *  row kind (an 'allowance' component belongs on an earning row; a 'deduction' component on a deduction). */
export class InvalidTxnComponentError extends Error {
  constructor(public readonly reason: 'not_found' | 'archived' | 'kind_mismatch' | 'not_payable_kind') {
    super(`Invalid pay-item component for this transaction (${reason}).`);
    this.name = 'InvalidTxnComponentError';
  }
}

/**
 * c11e81aa — thrown when the Pay Cycle named on a write cannot be honoured.
 *
 * Four reasons, and every one of them is a REFUSAL rather than a silent fallback, because the fallback is
 * what the whole change exists to remove: a row that names a cycle nobody can pay it under must not be
 * quietly written as "no cycle" and then collected by the regular run.
 *
 *  - `not_found`      — no such cycle row (or RLS hides it).
 *  - `archived`       — the cycle has been retired from the catalogue, so no run of it will be opened.
 *  - `company_mismatch` — the cycle belongs to another company; cycle ids are per company.
 *  - `run_mismatch`   — the write targets an EXISTING run that is not this cycle's run. This is the
 *                       "validate any change to the Pay Cycle before saving" case: moving a row between
 *                       runs is not something this ledger's edit path does, so naming a cycle that
 *                       disagrees with the run the row is on is refused rather than half-applied.
 *                       Compared by CYCLE ID against `payroll_batch.payroll_cycle_id` where the run has
 *                       one — three default cycles share run_type 'off_cycle', so a type comparison
 *                       would happily attach a "Mid-Month" row to the "Advance Salary" run and pay it
 *                       there, which is the very collision `intended_cycle_id` exists to prevent. A run
 *                       created before 0441 names no cycle, and there the run TYPE is all there is.
 */
export class InvalidTxnCycleError extends Error {
  constructor(public readonly reason: 'not_found' | 'archived' | 'company_mismatch' | 'run_mismatch') {
    super(`Invalid pay cycle for this transaction (${reason}).`);
    this.name = 'InvalidTxnCycleError';
  }
}

/**
 * c11e81aa — validate an intended Pay Cycle against the write's own target, and return the id to store.
 *
 * `undefined` means "the caller said nothing about the cycle" and leaves the stored value alone; `null`
 * means "no cycle", which is what every row on production carries today and what attach-on-generate reads
 * as "the regular run may collect me".
 *
 * The company is taken from the RESOLVED TARGET, never from the client: a cycle id from a company the
 * caller can see but this row does not belong to is exactly the cross-company write the scope fence
 * exists to stop, and it would otherwise route somebody else's money.
 */
async function resolveIntendedCycleId(
  tx: Tx,
  p: {
    intendedCycleId: string | null | undefined;
    companyId: string;
    /** The run the row is (or is becoming) attached to, when there is one — null for a period-keyed row. */
    batchRunType: string | null;
    /** That run's OWN cycle (`payroll_batch.payroll_cycle_id`), null on a run created before 0441. */
    batchCycleId: string | null;
  },
): Promise<string | null | undefined> {
  if (p.intendedCycleId === undefined) return undefined;
  if (p.intendedCycleId === null || p.intendedCycleId === '') return null;
  const [row] = await tx
    .select({
      id: payrollCycle.id,
      companyId: payrollCycle.companyId,
      runType: payrollCycle.runType,
      archivedAt: payrollCycle.archivedAt,
    })
    .from(payrollCycle)
    .where(eq(payrollCycle.id, p.intendedCycleId))
    .limit(1);
  if (!row) throw new InvalidTxnCycleError('not_found');
  if (row.companyId !== p.companyId) throw new InvalidTxnCycleError('company_mismatch');
  if (row.archivedAt != null) throw new InvalidTxnCycleError('archived');
  // IDENTITY FIRST, TYPE ONLY AS THE LEGACY FALLBACK. A row written straight onto an existing run is
  // never seen by attach-on-generate again, so the ONLY moment its cycle can be checked against the run
  // that will pay it is here. Comparing run types would let a "Mid-Month" row be keyed onto the "Advance
  // Salary" run and paid there — the same collision, reached through the attached path instead.
  if (p.batchCycleId != null) {
    if (row.id !== p.batchCycleId) throw new InvalidTxnCycleError('run_mismatch');
  } else if (p.batchRunType != null && row.runType !== p.batchRunType) {
    throw new InvalidTxnCycleError('run_mismatch');
  }
  return row.id;
}

/** Map a Payroll Item Master catalog kind onto the ledger txn kind it may attach to. 'non_payable' (BIK)
 *  components ride an earning row — the kernel folds them into an informational record line, never cash. */
const COMPONENT_KIND_TO_TXN_KIND: Record<string, TxnKind | undefined> = {
  allowance: 'earning',
  non_payable: 'earning',
  deduction: 'deduction',
};

/** Validate a batch of (componentId, txnKind) pairs in ONE query. Throws InvalidTxnComponentError /
 *  ComponentRequiredError per the Phase-3 rules; returns silently when every pair is valid.
 *
 *  0f4f9b77 — the same read refuses a Minutes row on a pay item that does not take Minutes (payRuleAcceptsMinutes): an
 *  item priced per hour or per day says which quantity it needs (TxnQuantityRequiredError, the refusal the screen and
 *  the import already give for a missing Hours or Days), and a "Calculated by Formula" item that reads no keyed
 *  quantity refuses the unit (InvalidTxnUnitError). Every write path reaches this check, so no ledger row is ever
 *  priced by a rule from minutes. */
async function assertTxnComponents(
  tx: Tx,
  rows: Array<{ kind: TxnKind; componentId?: string | null; unit?: string | null }>,
  // Create paths require a component on payable rows when the pay flag is on; the EDIT path passes false
  // (patching a legacy componentless row is not a NEW payable row — it keeps folding with defaults).
  // Was `= individualTxnPayEnabled()` — a DEFAULT ARGUMENT reading process.env. That cannot survive
  // the move to a per-tenant setting: a default is evaluated without the caller's session. Now
  // required, and computed at each call site where the ctx actually is.
  requireForPayable: boolean,
): Promise<void> {
  const requirePayableComponent = requireForPayable;
  for (const r of rows) {
    const payable = PAYABLE_TXN_KINDS.includes(r.kind);
    if (r.componentId != null && !payable) throw new InvalidTxnComponentError('not_payable_kind');
    if (r.componentId == null && payable && requirePayableComponent) throw new ComponentRequiredError(r.kind);
  }
  const ids = [...new Set(rows.map((r) => r.componentId).filter((v): v is string => v != null))];
  if (ids.length === 0) return;
  const comps = await tx
    .select({ id: payComponent.id, code: payComponent.code, kind: payComponent.kind, archivedAt: payComponent.archivedAt, pendingInputKind: payComponent.pendingInputKind, rule: payComponent.rule })
    .from(payComponent)
    .where(inArray(payComponent.id, ids));
  const byId = new Map(comps.map((c) => [c.id, c]));
  for (const r of rows) {
    if (r.componentId == null) continue;
    const c = byId.get(r.componentId);
    if (!c) throw new InvalidTxnComponentError('not_found');
    assertTxnComponentRow(r, c);
  }
}
/** What one row needs of its Pay Item: still in use, ready to calculate, of the row's kind, and taking its Input Type. */
function assertTxnComponentRow(r: { kind: TxnKind; unit?: string | null }, c: Parameters<typeof assertPayComponentReady>[0] & { kind: string; archivedAt: Date | string | null; rule: unknown }): void {
  if (c.archivedAt != null) throw new InvalidTxnComponentError('archived');
  assertPayComponentReady(c);
  if (COMPONENT_KIND_TO_TXN_KIND[c.kind] !== r.kind) throw new InvalidTxnComponentError('kind_mismatch');
  if (r.unit === 'minutes' && !payRuleAcceptsMinutes(c.rule as PayRule | null)) {
    const needs = payRuleInputUnit(c.rule as PayRule | null);
    throw needs ? new TxnQuantityRequiredError(needs) : new InvalidTxnUnitError(r.unit);
  }
}

/**
 * The write target of a create: EITHER an existing DRAFT batch (attached — the original flow) OR a
 * (company, pay month) pair (unattached — f1564110 Phase 2: entry before any run exists). Resolution
 * returns the uniform tuple every guard below consumes; `batchId` is null for the unattached case, and
 * `scope` is null too (an unattached row is month-wide — scope membership is applied at attach-on-generate,
 * which only stamps in-scope employments).
 */
export type TxnTarget = { batchId: string } | { companyId: string; payPeriod: string };

async function resolveTxnTarget(
  tx: Tx,
  ctx: SessionContext,
  p: { batchId?: string | null; companyId?: string | null; payPeriod?: string | null; intendedCycleId?: string | null },
): Promise<{
  batchId: string | null;
  companyId: string;
  payPeriod: string;
  scope: BatchScope | null;
  /** null for the unattached case — there is no run to be stale. */
  status: WritableBatchStatus | null;
  /** c11e81aa — the target run's type, null when the row is period-keyed (no run to disagree with). */
  runType: string | null;
  /** c11e81aa — the target run's own cycle; null when period-keyed OR when the run predates 0441. */
  payrollCycleId: string | null;
}> {
  if (p.batchId) {
    await lockNativePayrollBatchPeriodTx(tx,ctx,p.batchId);
    const { payPeriod, companyId, scope, status, runType, payrollCycleId } = await loadWritableBatch(tx, p.batchId);
    return { batchId: p.batchId, companyId, payPeriod, scope, status, runType, payrollCycleId };
  }
  if (!p.companyId || !p.payPeriod) throw new MissingTxnTargetError();
  if (!isPayPeriod(p.payPeriod)) throw new InvalidPayPeriodError(p.payPeriod);
  // The company must exist in-tenant (RLS also scopes it); fail loudly rather than insert a dangling FK.
  const [co] = await tx.select({ id: company.id }).from(company).where(eq(company.id, p.companyId)).limit(1);
  if (!co) throw new MissingTxnTargetError();
  await lockNativePayrollPeriodsTx(tx,ctx,[{companyId:p.companyId,payPeriod:p.payPeriod}]);
  // 124a979e — A MONTH WHOSE RUN IS ALREADY PROCESSED. A period-keyed row waits for attach-on-generate, which runs
  // when that month's run is generated (core/payroll.ts) and, after that, only for an employee ADDED to the run. Keyed
  // after the collecting run was processed, the row was therefore left waiting for nothing: neither marked nor paid
  // by a reprocess. It is now written ONTO that run exactly as a row keyed against the run is (scope check, widening
  // prompt and the recalculation mark included); a closed or still-processing run refuses the save
  // (BatchNotDraftError, "the run is closed") instead of parking the money. A draft run still collects the row when
  // it is generated, so a month with a draft (or no) run is unchanged. The period lock above is the same key the run
  // owners take, so the run cannot be processed between this read and the write.
  const collecting = await collectingRunForPeriodTx(tx, { companyId: p.companyId, payPeriod: p.payPeriod, intendedCycleId: p.intendedCycleId ?? null });
  if (collecting) return resolveTxnTarget(tx, ctx, { batchId: collecting });
  return {
    batchId: null,
    companyId: p.companyId,
    payPeriod: p.payPeriod,
    scope: null,
    status: null,
    runType: null,
    payrollCycleId: null,
  };
}

/**
 * 124a979e — the run that already took (or would take) a period-keyed row for this month, when it is past draft: the
 * one the row's cycle collects under `collectableCycleIds` (core/payroll.ts) — the REGULAR run for a row that names no
 * cycle or a regular-mapped one, else the run opened under the row's own cycle. Null when no such run exists or one
 * of them is still a draft (a draft collects the row when it is generated). One indexed read of the month's runs.
 */
async function collectingRunForPeriodTx(
  tx: Tx,
  p: { companyId: string; payPeriod: string; intendedCycleId: string | null },
): Promise<string | null> {
  const cycle = p.intendedCycleId && /^[0-9a-f-]{36}$/i.test(p.intendedCycleId) ? p.intendedCycleId.toLowerCase() : null;
  const runs = await tx
    .select({ id: payrollBatch.id, status: payrollBatch.status, runType: payrollBatch.runType, payrollCycleId: payrollBatch.payrollCycleId,
      cycleRegular: cycle
        ? sql<boolean>`exists(select 1 from ${payrollCycle} c where c.id=${cycle}::uuid and c.company_id=${p.companyId}::uuid and c.run_type='regular')`
        : sql<boolean>`false` })
    .from(payrollBatch)
    .where(and(eq(payrollBatch.companyId, p.companyId), eq(payrollBatch.payPeriod, p.payPeriod)))
    .orderBy(asc(payrollBatch.createdAt), asc(payrollBatch.id));
  // 6e7d2d2f — the choice itself is the shared rule (lib/payroll-collecting-run.ts), which Transaction Submission asks too.
  return collectingRun(runs, cycle ? { id: cycle, runType: runs[0]?.cycleRegular ? 'regular' : 'other' } : null)?.id ?? null;
}

export type IndividualTxnRow = {
  id: string;
  employmentId: string;
  name: string;
  employeeCode: string | null;
  kind: PayrollTxnKind;
  txnDate: string;
  amount: string;
  quantity: string | null;
  unit: string | null;
  calculationMethod?: IndividualCalculationMethod | null;
  notes: string | null;
};

/**
 * The batch statuses in which this ledger may still be WRITTEN.
 *
 * 49e7e0a2 WIDENED THIS FROM 'draft' ALONE, AND THE MEASUREMENT IS THE ARGUMENT. Every payroll run on
 * production sits at `processed` — not one draft and not one closed run exists — so a draft-only write
 * window is not a narrow inconvenience, it is a permanent freeze, and the only way to correct a one-off
 * transaction was to reset the whole run.
 *
 * `closed` is NOT here and never will be: it is trigger-frozen by 0011_payroll_immutability.sql, so an
 * app that appeared to permit it would be offering an edit the database rejects. A status this build does
 * not recognise is refused for the same reason `getIndividualTxn` reports it as not editable — the
 * mistake that matters is permitting a write onto figures that have been paid without saying so.
 */
export const WRITABLE_BATCH_STATUSES = ['draft', 'processed'] as const;
export type WritableBatchStatus = (typeof WRITABLE_BATCH_STATUSES)[number];

/**
 * Lock a batch before any ledger row mutation (or throw if closed / not found). This keeps
 * create, edit, delete and import reversal in the same batch-before-row order as payroll processing.
 * Returns period + company +
 * scope so the bulk wrapper can enforce the C3 (company match) and C4 (scope membership) correctness
 * guards, plus the STATUS, which the callers need for one reason: a write that lands on a `processed`
 * run has just made that run's payslips, statutory figures and totals disagree with their inputs, and
 * must mark it for recalculation in the same transaction.
 *
 * `BatchNotDraftError` is kept as the thrown type deliberately rather than renamed. It is caught by name
 * in the transaction actions and mapped to on-screen copy, it is asserted by tests across the suite, and
 * what it means — "this run is not in a state this write is allowed on" — has not changed. Only the set
 * of allowed states has. The copy behind it now says "closed", which is what it now means.
 */
export async function loadWritableBatch(
  tx: Tx,
  batchId: string,
): Promise<{
  payPeriod: string;
  companyId: string;
  scope: BatchScope | null;
  status: WritableBatchStatus;
  /** c11e81aa — the run's own type. Still needed: it is all a run created before 0441 records about the
   *  cycle that opened it, and it is what an intended cycle falls back to being checked against. */
  runType: string;
  /** c11e81aa — the run's own CONFIGURED cycle (`payroll_batch.payroll_cycle_id`); null before 0441. */
  payrollCycleId: string | null;
}> {
  const [batch] = await tx
    .select({
      status: payrollBatch.status,
      payPeriod: payrollBatch.payPeriod,
      companyId: payrollBatch.companyId,
      scope: payrollBatch.scope,
      runType: payrollBatch.runType,
      payrollCycleId: payrollBatch.payrollCycleId,
    })
    .from(payrollBatch)
    .where(eq(payrollBatch.id, batchId))
    .limit(1)
    .for('update');
  if (!batch) throw new BatchNotDraftError();
  if (!WRITABLE_BATCH_STATUSES.includes(batch.status as WritableBatchStatus)) throw new BatchNotDraftError();
  return {
    payPeriod: batch.payPeriod,
    companyId: batch.companyId,
    scope: (batch.scope as BatchScope | null) ?? null,
    status: batch.status as WritableBatchStatus,
    runType: batch.runType as string,
    payrollCycleId: batch.payrollCycleId ?? null,
  };
}

/** Every writer validates the work date without deriving or changing the processing month. */
export function assertTransactionDate(txnDate: string): void {
  if (!isTransactionEffectiveDate(txnDate)) throw new InvalidTxnDateError(txnDate);
}

/** List the individual transactions for a batch, joined to person name, ordered by txn date. Read-only. */
export function listIndividualTxns(ctx: SessionContext, p: { batchId: string }): Promise<IndividualTxnRow[]> {
  return withTenant(ctx, (tx) =>
    tx
      .select({
        id: payrollIndividualTxn.id,
        employmentId: payrollIndividualTxn.employmentId,
        name: person.fullName,
        employeeCode: employment.employeeCode, // Employee ID left-of-name (feedback 38668d9b)
        kind: payrollIndividualTxn.kind,
        txnDate: payrollIndividualTxn.txnDate,
        amount: payrollIndividualTxn.amount,
        quantity: payrollIndividualTxn.quantity,
        unit: payrollIndividualTxn.unit,
        calculationMethod: payrollIndividualTxn.calculationMethod,
        notes: payrollIndividualTxn.notes,
      })
      .from(payrollIndividualTxn)
      .innerJoin(employment, eq(employment.id, payrollIndividualTxn.employmentId))
      .innerJoin(person, eq(person.id, employment.personId))
      .where(eq(payrollIndividualTxn.batchId, p.batchId))
      .orderBy(asc(payrollIndividualTxn.txnDate), asc(payrollIndividualTxn.id)),
  );
}

/** One ledger row with everything an Edit or a Duplicate needs to reconstruct it — including the picked
 *  Payroll Item Master component, which the LISTING reads (listIndividualTxnsAcross) deliberately do not
 *  carry. `editable` is the service's own unattached-or-draft rule, resolved once here so the caller does
 *  not have to re-derive it (and cannot derive it differently). */
export type IndividualTxnDetail = {
  id: string;
  employmentId: string;
  companyId: string;
  payPeriod: string;
  batchId: string | null;
  kind: PayrollTxnKind;
  componentId: string | null;
  txnDate: string;
  amount: string;
  quantity: string | null;
  unit: string | null;
  calculationMethod?: IndividualCalculationMethod | null;
  /** 792053e5 pricing marker. Lets Edit tell a priced amount (quantity is the input) from a raw input; see
   *  lib/pay-formula-input.ts. */
  pricingSource?: string | null;
  /** 7fbcc1e0 (plan revision 2) — how the row was keyed, for the one thing it decides: the date a daily-paid employee's
   *  profile daily rate is read on when the row is edited. `daily` only for a row the profile rate priced as a Day by
   *  day line (its pricing marker says so); every other row is edited as a Lump Sum, the single form's own style. */
  entry?: IndividualTxnEntryStyle;
  notes: string | null;
  /** c11e81aa — the configured Pay Cycle this row was saved against, or null when it named none. The
   *  Edit form prefills its Pay Cycle from this; attach-on-generate routes the row by it. */
  intendedCycleId: string | null;
  /** True while `updateIndividualTxn` / `deleteIndividualTxn` would accept this row. */
  editable: boolean;
  /** 49e7e0a2 — the row sits on a run that is already PROCESSED, so changing it makes that run's payslips,
   *  statutory figures and totals stale and marks it for recalculation. */
  recalcOnEdit: boolean;
};

/** Narrow a stored batch status to one this ledger may write to. A null status is the unattached case and
 *  is handled by the callers (no batch ⇒ no batch gate), not here. */
export const isWritableBatchStatus = (v: string | null | undefined): v is WritableBatchStatus =>
  v != null && (WRITABLE_BATCH_STATUSES as readonly string[]).includes(v);

/**
 * 44129979 — read ONE ledger row by id, for the redesigned screen's Edit and Duplicate actions.
 *
 * WHY THIS EXISTS RATHER THAN A WIDER LISTING FIELD. The screen's right panel is `listIndividualTxnsAcross`
 * (core/payroll-view.ts) — the same read the Transaction View uses, deliberately reused rather than
 * reinvented. That row shape carries no `component_id`, and adding one would change a projection shared
 * with the History screen and its CSV export for the sake of two per-row buttons. A row is opened for edit
 * or copy one at a time, so this is one row by id, on demand — which is also what "review before you
 * change it" means in practice.
 *
 * Returns null for an absent id (RLS already fences the tenant; the caller fences the company scope).
 * Read-only: no write, no domain event.
 */
export function getIndividualTxn(ctx: SessionContext, p: { id: string }): Promise<IndividualTxnDetail | null> {
  return withTenant(ctx, async (tx) => {
    const [row] = await tx
      .select({
        id: payrollIndividualTxn.id,
        employmentId: payrollIndividualTxn.employmentId,
        companyId: payrollIndividualTxn.companyId,
        payPeriod: payrollIndividualTxn.payPeriod,
        batchId: payrollIndividualTxn.batchId,
        kind: payrollIndividualTxn.kind,
        componentId: payrollIndividualTxn.componentId,
        txnDate: payrollIndividualTxn.txnDate,
        amount: payrollIndividualTxn.amount,
        quantity: payrollIndividualTxn.quantity,
        unit: payrollIndividualTxn.unit,
        calculationMethod: payrollIndividualTxn.calculationMethod,
        pricingSource: payrollIndividualTxn.pricingSource,
        pricingRef: payrollIndividualTxn.pricingRef,
        notes: payrollIndividualTxn.notes,
        intendedCycleId: payrollIndividualTxn.intendedCycleId,
        source: payrollIndividualTxn.source,
        sourceRef: payrollIndividualTxn.sourceRef,
        batchStatus: payrollBatch.status,
      })
      .from(payrollIndividualTxn)
      .leftJoin(payrollBatch, eq(payrollBatch.id, payrollIndividualTxn.batchId))
      .where(eq(payrollIndividualTxn.id, p.id))
      .limit(1);
    if (!row) return null;
    // The reference itself (a rule hash or a formula revision) does not cross to the screen; only the entry style.
    const { batchStatus, pricingRef, source, sourceRef, ...rest } = row;
    return {
      ...rest,
      entry: (row.pricingSource === 'pay_item_rule' ? profileDailyRateEntryOf(pricingRef) : null) ?? 'lump',
      // The write guard is "unattached, or attached to a batch in WRITABLE_BATCH_STATUSES"
      // (loadWritableBatch throws otherwise). Anything else — a closed run, or a status this build does not
      // know — is reported as not editable, because the mistake that matters is offering an edit the
      // service will refuse.
      // 9f9e4adb — a line payroll wrote from attendance is never edited here, whatever its run.
      editable: attendanceLineKind({ source, sourceRef }) === null && (row.batchId == null || isWritableBatchStatus(batchStatus)),
      /** 49e7e0a2 — true when saving this edit will make a PROCESSED run's figures stale. The screen warns
       *  on it; the service marks the run for recalculation either way. */
      recalcOnEdit: batchStatus === 'processed',
      companyId: rest.companyId as string,
      payPeriod: rest.payPeriod as string,
    } satisfies IndividualTxnDetail;
  });
}

/**
 * Record a dated one-off transaction for one employee — EITHER on a draft batch (batchId; draft-only) OR
 * unattached against a (companyId, payPeriod) month when no run exists yet (f1564110 Phase 2). Date-in-period
 * validated against the resolved month either way. `amount` is the persisted money figure; `quantity`/`unit`
 * are descriptive (any qty×rate resolution is a UI/action concern, not stored semantics in this slice).
 */
export function createIndividualTxn(
  ctx: SessionContext,
  p: {
    batchId?: string;
    companyId?: string;
    payPeriod?: string;
    employmentId: string;
    kind: string;
    txnDate: string;
    amount: number;
    quantity?: number | null;
    unit?: string | null;
    notes?: string | null;
    componentId?: string | null;
  },
): Promise<{ id: string }> {
  return withTenant(ctx, async (tx) => {
    if (!isTxnKind(p.kind)) throw new InvalidTxnKindError(p.kind);
    if (p.unit != null && !isTxnUnit(p.unit)) throw new InvalidTxnUnitError(p.unit);
    // Phase 3 — component pick: validated (exists / not archived / kind match), and REQUIRED for a new
    // payable (earning/deduction) row while INDIVIDUAL_TXN_PAY_ENABLED is on.
    await assertTxnComponents(tx, [{ kind: p.kind, componentId: p.componentId, unit: p.unit }], individualTxnPayEnabled(ctx));
    const target = await resolveTxnTarget(tx, ctx, p);
    assertTransactionDate(p.txnDate);
    // C3 backstop on the unattached path too: the employment must belong to the target company (the batch
    // path's bulk wrapper enforces it; this single-row path now always does, both shapes).
    const [emp] = await tx
      .select({ companyId: employment.companyId })
      .from(employment)
      .where(eq(employment.id, p.employmentId))
      .limit(1);
    if (!emp || emp.companyId !== target.companyId) {
      throw new CompanyMismatchError(emp?.companyId ?? 'unknown', target.companyId);
    }
    // Board 6c833a14 — never keyed for a month the employee is excluded from payroll in full.
    if ((await payrollExclusionCoversPeriodTx(tx, { employmentIds: [p.employmentId], companyId: target.companyId, period: target.payPeriod })).size) {
      throw new PayrollExclusionCoversPeriodError(target.payPeriod);
    }
    await assertPayComponentCompaniesTx(tx, ctx, [{componentId:p.componentId, employmentId:p.employmentId, effectiveDate:p.txnDate}]);
    const [row] = await tx
      .insert(payrollIndividualTxn)
      .values({
        tenantId: ctx.tenantId,
        batchId: target.batchId,
        companyId: target.companyId,
        payPeriod: target.payPeriod,
        employmentId: p.employmentId,
        kind: p.kind,
        componentId: p.componentId ?? null,
        txnDate: p.txnDate,
        amount: money(p.amount),
        quantity: p.quantity != null ? money(p.quantity) : null,
        unit: p.unit ?? null,
        notes: p.notes ?? null,
      })
      .returning({ id: payrollIndividualTxn.id });
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'payroll-individual-txn',
      aggregateId: row.id,
      eventType: 'payroll.individual-txn.created',
      actor: actorOf(ctx),
      subjectEmploymentId: p.employmentId,
      // ADR-0030 Layer 0: amount lives on the aggregate row; payload carries references + kind, not cleartext.
      payload: {
        batchId: target.batchId,
        companyId: target.companyId,
        payPeriod: target.payPeriod,
        employmentId: p.employmentId,
        kind: p.kind,
        componentId: p.componentId ?? null,
        txnDate: p.txnDate,
      },
    });
    // 49e7e0a2 — a row added to an ALREADY-PROCESSED run is money the payslips on that run do not know
    // about. Mark it in the same transaction as the insert: an unmarked processed run is exactly the
    // silent drift this window would otherwise create.
    if (target.batchId != null && target.status === 'processed') {
      await markBatchNeedsRecalc(tx, ctx, { batchId: target.batchId, employmentIds: [p.employmentId] });
    }
    return { id: row.id };
  });
}

/** One editable grid row for the bulk save (Step 3 of the wizard). `componentId` (Phase 3) is the picked
 *  Payroll Item Master item — persisted so the kernel fold can apply its statutory flags. */
export type BulkTxnRow = {
  kind: string;
  txnDate: string;
  amount: number;
  quantity?: number | null;
  unit?: string | null;
  calculationMethod?: IndividualCalculationMethod;
  notes?: string | null;
  componentId?: string | null;
  /** 4e403268 — one of TXN_SOURCES. Omitted / null means hand-keyed (see `txnSourceOf`); the day-by-day
   *  grid leaves it null rather than writing the string 'manual', so a hand-keyed row written today is
   *  byte-identical to the 47 already on production and no backfill can ever be needed. */
  source?: string | null;
  /** The originating module's record id. Null for anything keyed by hand. */
  sourceRef?: string | null;
};

/**
 * r255 — WAS THIS EMPLOYMENT EMPLOYED BY THE RUN'S COMPANY DURING THE RUN'S MONTH?
 *
 * The dated window, read off the same three facts `reprocessSelectedEmployees` uses to classify a
 * payslip-less employment as ADDED (core/payroll.ts) and `listPayslipLessEligible` uses to decide who the
 * Reprocess screen may offer: employed by the company during the window (dated, not the column alone —
 * 3c88d593), hired on or before the period end, and not terminated before the period start.
 *
 * IT MUST STAY THE SAME WINDOW AS THOSE TWO. Widening a processed run marks the employment for
 * recalculation; only a reprocess can clear that mark, and a reprocess applies exactly this test. A
 * window that admitted anybody those two would reject would hand the operator a run that cannot be
 * closed and cannot be repaired. (Kept here rather than imported so this ledger owns its own guard;
 * `employedByCompanyDuring` — the one part that is genuinely subtle — IS shared.)
 */
async function isEmployedDuringPeriod(
  tx: Tx,
  p: PayrollEligibilityRun & { employmentId: string },
  enabled=false,
): Promise<boolean> {
  const [y, m] = p.payPeriod.split('-').map(Number);
  const periodStart = `${p.payPeriod}-01`;
  const periodEnd = `${p.payPeriod}-${String(daysInMonth(y, m)).padStart(2, '0')}`;
  const [row] = await tx
    .select({ id: employment.id })
    .from(employment)
    .where(
      and(
        eq(employment.id, p.employmentId),
        payrollEmploymentPredicate(p,enabled),
      ),
    )
    .limit(1);
  return row != null;
}

/**
 * 4b909202 — BUILD THE SCOPE REFUSAL, WITH THE FACTS IT HAS TO NAME.
 *
 * Reached only on the failing branch of C4, which is why it may afford a query: the excluded person's
 * own name is what makes the sentence readable, and paying for it on every successful save would be
 * paying for it a thousand times to use it once. C3 has already proved the employment row exists, so
 * the fallbacks below cover only the impossible.
 *
 * r255 — AND WHETHER THE OFFER THAT GOES WITH IT IS HONEST. `canAddToRun` is the dated window, asked
 * here so the screen decides whether to offer a way forward at all from the SERVICE's answer rather than
 * from a guess. Same failing branch, so the happy path still pays for nothing.
 *
 * r256 — the refusal is now what BUILDS THE PROMPT rather than what replaces it: on the save the operator
 * has not yet confirmed, these are the facts the confirmation asks its question with. The throw is
 * unchanged, and it is still what an unconfirmed save gets.
 */
async function batchScopeRefusal(
  tx: Tx,
  ctx: SessionContext,
  p: { employmentId: string; batchId: string; companyId: string; payPeriod: string; scope: BatchScope | null },
): Promise<EmploymentNotInBatchScopeError> {
  const [who] = await tx
    .select({ name: person.fullName, employeeCode: employment.employeeCode })
    .from(employment)
    .innerJoin(person, eq(person.id, employment.personId))
    .where(eq(employment.id, p.employmentId))
    .limit(1);
  const hasDepartments = (p.scope?.departmentIds ?? []).length > 0;
  const hasEmployments = (p.scope?.employmentIds ?? []).length > 0;
  const reason: BatchScopeReason = hasDepartments && hasEmployments ? 'mixed' : hasDepartments ? 'departments' : 'employees';
  return new EmploymentNotInBatchScopeError(p.employmentId, p.batchId, {
    payPeriod: p.payPeriod,
    employeeName: who?.name?.trim() || who?.employeeCode || p.employmentId,
    reason,
    canAddToRun: await isEmployedDuringPeriod(tx, {
      employmentId: p.employmentId,
      companyId: p.companyId,
      payPeriod: p.payPeriod,
      ...(await tx.select({id:payrollBatch.id,runType:payrollBatch.runType,payrollCycleId:payrollBatch.payrollCycleId}).from(payrollBatch).where(eq(payrollBatch.id,p.batchId)).limit(1))[0],
    },individualTxnPayEnabled(ctx)),
  });
}

/** What `addEmploymentToBatchScope` did. `added: false` means the run already covered this person —
 *  a whole-company run, or one whose list already names them — which is a no-op, never a failure. */
export type BatchScopeAddResult = {
  added: boolean;
  /**
   * True when the run was PROCESSED and now owes a recalculation for this employment.
   *
   * r256 — "owes", not "this call wrote the mark". `addEmploymentToBatchScopeTx` writes it when asked to
   * (`markForRecalc`), and the save path deliberately does not ask, because it marks once for its whole
   * submission at the end of the SAME transaction. Either way the transaction that widens the run is the
   * transaction that marks it, which is the invariant this flag reports.
   */
  markedForRecalc: boolean;
  payPeriod: string;
  status: WritableBatchStatus;
};

/**
 * 4b909202 — ADD ONE EMPLOYEE TO A RUN'S SCOPE, from Transaction Entry.
 *
 * WHY THIS EXISTS. The C4 refusal above is correct and stays: a run set up for two departments must not
 * quietly pay somebody outside them. What it lacked was a way forward — the operator was told "no" and
 * left with nothing but "reset the run" or "key it somewhere else". This is the way forward, and it is
 * the ONE genuinely new piece of 4b909202.
 *
 * AN EXPLICIT-EMPLOYMENT EXCEPTION, NOT A REWRITTEN DEPARTMENT CHOICE. A run scoped to "Finance" was
 * scoped that way on purpose, and the operator adding one person from Operations is not retracting that
 * decision — they are naming one exception to it. Appending to `scope.employmentIds` records exactly
 * that, keeps the departments intact, and survives the person later moving department (a department
 * scope resolves to its CURRENT assignees, so rewriting the choice would also drag in everybody else
 * who joined). It is byte-for-byte the same widening `generatePayslips` performs when the Reprocess
 * screen adds somebody to a processed run (fbcf706d work item 5, core/payroll.ts) — the same shape, the
 * same `payroll-batch.scope-widened` event — so one situation leaves one kind of trace in the run's
 * History whichever screen reached it.
 *
 * AND ON A PROCESSED RUN IT MARKS THE PERSON FOR RECALCULATION, in the same transaction. Widening the
 * scope alone would be worse than the refusal it replaces: the transaction would save, the run would say
 * nothing, and the newly added person would simply not be on the payslips — silent, and indistinguishable
 * from working. The mark is what puts them in front of the selective reprocess, which writes a FIRST
 * payslip for an employment that has none on the run (the ADDED classification, core/payroll.ts), and
 * which the run's own Close refuses to run past.
 *
 * REFUSALS IT KEEPS. `loadWritableBatch` throws `BatchNotDraftError` for a CLOSED run, which is the
 * request's own rule and 0011's trigger-level fact — a closed run is not widened by this or anything
 * else. The employment must belong to the run's company, tested with the SAME predicate C4's sibling
 * guard C3 uses (`employment.company_id`), deliberately: admitting somebody C3 would then reject would
 * hand the operator a "fixed" run that refuses the very save the fix was for.
 *
 * r255 — AND IT REFUSES SOMEBODY THE RUN'S MONTH DOES NOT COVER (`EmploymentNotActiveInPeriodError`).
 * This is the guard the first cut lacked, and its absence turned the way forward into a worse dead end
 * than the refusal it replaced: a leaver whose employment ended before the month, widened onto a
 * PROCESSED run, was marked for a recalculation that no screen could ever perform — not the Reprocess
 * screen (`listPayslipLessEligible` applies the dated window, so it never lists them), not
 * `reprocessSelectedEmployees` (it classifies them 'neither' and throws), not `removeEmployeePayroll`
 * (they have no payslip to remove) — leaving a run that could only be un-marked by resetting the whole
 * month to draft. `isEmployedDuringPeriod` is the same window all three of those apply, asked BEFORE the
 * widening, so what this admits is exactly what the reprocess can finish.
 *
 * PERMISSION. On a PROCESSED run this commits the operator to a reprocessing, which is exactly the
 * authority `payroll.reprocess.selective` gates on the Reprocess screen, so it is asserted here too. A
 * DRAFT run's scope has never been permission-gated beyond the screen's own company fence
 * (`updateBatchScope` asserts none), and this does not invent a gate that path has never had.
 *
 * r255 — CONCURRENCY. The scope is a READ-MODIFY-WRITE of one jsonb column, so the batch row is locked
 * FOR UPDATE and the scope re-read from the LOCKED row before anything is computed from it — exactly
 * what `markBatchNeedsRecalc` does, and for the same reason it does it: two admins confirming a save for
 * two different people on the same run within the same instant would otherwise both read the pre-add
 * scope and the second write would drop the first person. (The `loadWritableBatch` read above stays: it
 * is the company/period/status resolution, and its status is re-asserted from the locked row.)
 *
 * r256 — THIS IS NOW THE THIN ENTRY POINT, and the save path is the busy one. The body moved into
 * `addEmploymentToBatchScopeTx` below so `createIndividualTxnsBulk` can run it inside the transaction
 * that also writes the transaction row. This export stays because it is a whole decision on its own — one
 * transaction, its own mark — and because every guard above is asserted against it directly by the suite.
 */
export function addEmploymentToBatchScope(
  ctx: SessionContext,
  p: { batchId: string; employmentId: string },
): Promise<BatchScopeAddResult> {
  return withTenant(ctx, (tx) => addEmploymentToBatchScopeTx(tx, ctx, { ...p, markForRecalc: true }));
}

/**
 * r256 — THE WIDENING, INSIDE THE CALLER'S TRANSACTION.
 *
 * Everything `addEmploymentToBatchScope` does, minus the transaction. It exists because the two-step it
 * was built for is gone: the operator is now asked ONE question at the point of save, and Continue has
 * to widen the run AND write the transaction AND mark the recalculation as a single unit. The two-step
 * could not: `addEmployeeToRunAction` committed the widening, and then the re-submitted save committed
 * (or failed to commit) the row in a SECOND transaction — a window in which the run had been widened and
 * the money it was widened for was never posted. Nobody could see that from either screen. A single
 * prompt must not preserve it, so the widening moved in here and the caller owns the transaction.
 *
 * `markForRecalc` is FALSE for the save path, and that is not a relaxation: `createIndividualTxnsBulk`
 * marks once at the end of the same transaction, naming every payee it touched — which includes the one
 * this widened. Marking here as well would append two `payroll-batch.recalc-required` events saying the
 * same thing about the same run in the same instant. TRUE for the standalone entry point above, which
 * has no such trailing mark and whose whole contract is that widening a processed run never happens
 * quietly.
 */
async function addEmploymentToBatchScopeTx(
  tx: Tx,
  ctx: SessionContext,
  p: { batchId: string; employmentId: string; markForRecalc: boolean },
): Promise<BatchScopeAddResult> {
  const batch = await loadWritableBatch(tx, p.batchId);
  const [emp] = await tx
    .select({ companyId: employment.companyId })
    .from(employment)
    .where(eq(employment.id, p.employmentId))
    .limit(1);
  if (!emp || emp.companyId !== batch.companyId) {
    throw new CompanyMismatchError(emp?.companyId ?? 'unknown', batch.companyId);
  }
  // r255 — SERIALISE THE READ-MODIFY-WRITE. Everything below is computed from `prevScope`, so the read
  // that produces it must hold the row: two concurrent adds that both read the pre-add scope would each
  // write their own person over the other's. The status is re-read with it and re-asserted, so a run
  // closed between `loadWritableBatch` and this lock is refused rather than widened — and the
  // permission below is decided on the LOCKED status, so a run processed in that same gap cannot be
  // widened without the authority a processed run demands.
  const [locked] = await tx
    .select({ scope: payrollBatch.scope, status: payrollBatch.status })
    .from(payrollBatch)
    .where(eq(payrollBatch.id, p.batchId))
    .for('update')
    .limit(1);
  if (!locked || !WRITABLE_BATCH_STATUSES.includes(locked.status as WritableBatchStatus)) throw new BatchNotDraftError();
  const status = locked.status as WritableBatchStatus;
  const prevScope = (locked.scope as BatchScope | null) ?? null;

  if (status === 'processed' && !(await resolvePayrollPermission(tx, ctx, 'payroll.reprocess.selective', batch.companyId))) {
    throw new PayrollPermissionDeniedError('payroll.reprocess.selective');
  }

  const { employmentIds: scopeIds } = await resolveBatchScopeFilter(tx, prevScope);
  // A null resolved set is a WHOLE-COMPANY run: it has no list to widen and already covers this person.
  if (scopeIds === null || scopeIds.includes(p.employmentId)) {
    return { added: false, markedForRecalc: false, payPeriod: batch.payPeriod, status };
  }

  // r255 — THE DATED WINDOW, before anything is written. Asked only on the branch that would actually
  // widen: somebody the run ALREADY covers is not being added to it, so refusing them here would be a
  // refusal of something nobody asked for. See the note above for what marking an employment outside
  // this window does to a processed run.
  if (!(await isEmployedDuringPeriod(tx,{...batch,id:p.batchId,employmentId:p.employmentId},individualTxnPayEnabled(ctx)))) {
    throw new EmploymentNotActiveInPeriodError(p.employmentId, p.batchId, batch.payPeriod);
  }

  const nextScope: BatchScope = {
    ...(prevScope?.departmentIds?.length ? { departmentIds: prevScope.departmentIds } : {}),
    employmentIds: [...new Set([...(prevScope?.employmentIds ?? []), p.employmentId])],
  };
  await tx.update(payrollBatch).set({ scope: nextScope }).where(eq(payrollBatch.id, p.batchId));
  await appendEvent(tx, {
    tenantId: ctx.tenantId,
    aggregateType: 'payroll-batch',
    aggregateId: p.batchId,
    eventType: 'payroll-batch.scope-widened',
    actor: actorOf(ctx),
    payload: {
      batchId: p.batchId,
      companyId: batch.companyId,
      payPeriod: batch.payPeriod,
      addedEmploymentIds: [p.employmentId],
      reason: 'individual-transaction-entry',
      before: prevScope,
      after: nextScope,
    },
  });
  // No-op on a draft (it recalculates by being generated); the mark is the processed run's whole point.
  if (p.markForRecalc) await markBatchNeedsRecalc(tx, ctx, { batchId: p.batchId, employmentIds: [p.employmentId] });
  return {
    added: true,
    markedForRecalc: status === 'processed',
    payPeriod: batch.payPeriod,
    status,
  };
}

/**
 * 1.2.2 — Save a whole grid of dated one-off transactions for ONE OR MANY employees against ONE draft
 * batch, in a SINGLE transaction (the wizard's Step 4 "save all valid entries in one transaction"). The
 * same grid of rows is recorded for EVERY selected employee (a cartesian product: rows × employees), so a
 * payroll admin can pay the same allowance/deduction to twenty people in one atomic pass. Either every row
 * for every employee commits or none does — a mid-transaction failure on any later row rolls back all the
 * earlier inserts and their events. This is the ONE net-new backend method; it deliberately does NOT loop
 * createIndividualTxn / call itself per employee (that opens N transactions with no cross-employee
 * rollback — C5/scope-creep note). Multi-employee is done INSIDE this one transaction.
 *
 * Correctness guards, in order (fail fast, whole-transaction rollback):
 *  - non-empty selection (EmptyEmployeeSelectionError) — at least one payee is required.
 *  - draft batch (BatchNotDraftError) — re-checked inside the transaction so a draft→non-draft flip
 *    between selection and save loses nothing (C8/C10).
 *  - company match PER employee: employment.companyId == batch.companyId (CompanyMismatchError, C3).
 *  - scope membership PER employee: employment ∈ batch.scope (EmploymentNotInBatchScopeError, C4).
 *  - per row: valid kind / unit; valid calendar date (assertTransactionDate); amount > 0 (AmountNotPositiveError, C6).
 *
 * One 'payroll.individual-txn.created' DomainEvent is appended PER inserted row (aggregateId = the new row
 * id, subjectEmploymentId = that row's employee), byte-identical in shape to createIndividualTxn's event,
 * so per-record History/replay attach and the substrate-coverage grep passes (C7).
 */
export function createIndividualTxnsBulk(
  ctx: SessionContext,
  p: {
    batchId?: string;
    companyId?: string;
    payPeriod?: string;
    employmentIds: string[];
    rows: BulkTxnRow[];
    /**
     * c11e81aa — the configured Pay Cycle the operator chose, for the WHOLE submission. On the target
     * rather than on each row because it is a property of where this money is being paid, not of a line:
     * a day-by-day grid is one entry keyed across five dates and cannot land on two different runs.
     *
     * Omitted / null ⇒ no cycle named, which is every row on production today and which the month's
     * REGULAR run collects exactly as it does now.
     */
    intendedCycleId?: string | null;
    /**
     * r256 — THE OPERATOR ANSWERED "CONTINUE" TO THE ONE PROMPT, so a run that does not cover a payee is
     * widened onto them HERE, inside this transaction, instead of refusing.
     *
     * WHY IT IS A PARAMETER OF THE SAVE AND NOT A SECOND CALL. r255 shipped two steps — a refusal, then
     * a separate "Add {employee} to this run" button that widened the run in its OWN transaction and left
     * the screen to re-submit the save in another. Between the two commits the run had been widened for
     * money that was never posted, and neither screen could show that; a browser closed in the gap left it
     * permanently. The reporter asked for one question with two answers, and one question with two answers
     * is only honest if Continue is one commit: widen, insert, mark — or none of them.
     *
     * IT AUTHORISES NOTHING BY ITSELF. Every guard the standalone widening applies still applies, in this
     * transaction: the run must be writable (a CLOSED run still refuses outright), the employment must
     * belong to the run's company, the employment must be PERIOD-ACTIVE (`EmploymentNotActiveInPeriodError`
     * — see `addEmploymentToBatchScopeTx`; a leaver is refused whatever the operator pressed, because
     * marking them starts a recalculation no screen can finish), and widening a PROCESSED run still
     * demands `payroll.reprocess.selective`. A refusal from any of them rolls the whole save back, which
     * is exactly what "Cancel writes nothing" has to mean for a Continue that could not be honoured.
     */
    widenScopeIfNeeded?: boolean;
    /**
     * ad6ed930 — refuse an Effective Date after the payee's last day (TxnAfterLeavingDateError). Set by the Individual
     * Transaction window, whose date picker caps at that day; the server is the authority for it. Imports and back
     * pay keep their existing rules (omitted ⇒ unchanged).
     */
    refuseAfterLeavingDate?: boolean;
    /**
     * 7fbcc1e0 (plan revision 2) — how the rows were keyed: `lump` (the single form, the Lump Sum import layout) or
     * `daily` (the Day by day grid, the withdrawn Day by Day layout). Given, a row the employee's profile daily rate
     * priced carries a marker naming it, so open-run re-pricing reads the rate on the same date the entry did.
     * Omitted ⇒ no such marker, exactly as before (back pay, rewards and other module writers).
     */
    entry?: IndividualTxnEntryStyle;
    /** db45b286 — the ORP totals an import priced these rows with, and the rows it had already written, which those
     *  totals do not count. Omitted ⇒ the totals are read here, before the first row is written. */
    orpTotals?: OrpTotalsReader;
    exceptTxnIds?: readonly string[];
  },
): Promise<{ ids: string[]; widenedEmploymentIds: string[] }> {
  return withTenant(ctx, (tx) => createIndividualTxnsBulkTx(tx, ctx, p));
}

/** Transaction-bound owner: import row ownership and outcome are committed with the ledger write. */
export async function createIndividualTxnsBulkTx(
  tx: Tx, ctx: SessionContext, p: Parameters<typeof createIndividualTxnsBulk>[1],
): Promise<{ ids: string[]; widenedEmploymentIds: string[] }> {
    // Match generation's catalogue → period order; never upgrade a lock after owning the payroll period.
    if(p.rows.some(row=>row.calculationMethod!==undefined))await lockPayComponentCatalogReadTx(tx,ctx);
    // De-dupe the selection defensively (a repeated employee would double-post the grid) and require ≥1 payee.
    const employmentIds = [...new Set(p.employmentIds)];
    if (employmentIds.length === 0) throw new EmptyEmployeeSelectionError();

    // Resolve the write target ONCE inside the transaction: a DRAFT batch (draft re-check happens here —
    // C5/C8) or, since f1564110 Phase 2, an unattached (company, pay month) pair when no run exists yet.
    const target = await resolveTxnTarget(tx, ctx, p);
    const { payPeriod, companyId: targetCompanyId, scope } = target;
    // c11e81aa — validated against the RESOLVED target's company (never the client's), and against the
    // target run's type when there is one. Resolved before any insert so a bad cycle costs nothing.
    const intendedCycleId =
      (await resolveIntendedCycleId(tx, {
        intendedCycleId: p.intendedCycleId,
        companyId: targetCompanyId,
        batchRunType: target.runType,
        batchCycleId: target.payrollCycleId,
      })) ?? null;

    // C3 (per employee) — every chosen employment must belong to the target company. One `inArray` query
    // fetches them all; a missing / mismatched employment fails the whole transaction (nothing persists).
    const emps = await tx
      .select({ id: employment.id, companyId: employment.companyId })
      .from(employment)
      .where(inArray(employment.id, employmentIds));
    const companyById = new Map(emps.map((e) => [e.id, e.companyId]));
    for (const eid of employmentIds) {
      const cid = companyById.get(eid);
      if (cid == null || cid !== targetCompanyId) {
        throw new CompanyMismatchError(cid ?? 'unknown', targetCompanyId);
      }
    }

    // C4 (per employee) — every employment must be within the batch's scope (departments ∪ explicit
    // employments). A null/empty scope means "whole company" (already company-matched above), so no
    // membership check is needed then. Unattached writes have no batch scope (target.scope is null);
    // attach-on-generate only stamps in-scope employments onto the eventual run.
    //
    // 4b909202 — THE REFUSAL NAMES THE RUN, THE EMPLOYEE AND THE REASON. The check itself is unchanged
    // and deliberately so: it tests MEMBERSHIP, never status, and firing on a draft run is correct. What
    // changed is that it no longer refuses anonymously. `batchScopeRefusal` reads the excluded person's
    // name, which is why it is only reached on the failing branch — the happy path pays for nothing.
    const { employmentIds: scopeIds } = await resolveBatchScopeFilter(tx, scope);
    // r256 — the payees this save WIDENED the run onto, for the caller's success message. Empty on every
    // save that needed no widening, which is every save on a whole-company or already-covering run.
    const widenedEmploymentIds: string[] = [];
    // Validate every row BEFORE inserting any (fail fast) into a typed set — the transaction still guarantees
    // all-or-nothing if a later insert fails (e.g. numeric overflow), which the real-rollback test exercises (C8).
    const validated: Array<{ kind: TxnKind; txnDate: string; amount: number; quantity?: number | null; unit?: string | null; calculationMethod?: IndividualCalculationMethod; notes?: string | null; componentId?: string | null; source?: string | null; sourceRef?: string | null }> = [];
    const seenSignatures = new Set<string>();
    for (const r of p.rows) {
      if (!isTxnKind(r.kind)) throw new InvalidTxnKindError(r.kind);
      if (r.unit != null && !isTxnUnit(r.unit)) throw new InvalidTxnUnitError(r.unit);
      // 4e403268 — validated with the same shape as `unit` above. Null is legal and means hand-keyed.
      if (r.source != null && !isTxnSource(r.source)) throw new InvalidTxnSourceError(r.source);
      // 9f9e4adb — only payroll itself writes these lines (packs/payroll/attendance-deduction.ts).
      if (attendanceLineKind(r)) throw new AttendanceLineReadOnlyError();
      assertTransactionDate(r.txnDate);
      if (r.calculationMethod!=='formula' && !(r.amount > 0)) throw new AmountNotPositiveError(r.amount); // C6 — magnitude semantics, all 5 kinds
      // Duplicate-record validation: reject a byte-for-byte identical row within the same submission (the
      // reporter's "validate duplicate records before submission"). Distinct amounts/remarks pass through; the
      // multi-employee cartesian below is NOT a duplicate (same grid, different payee).
      const sig = txnRowSignature(r);
      if (seenSignatures.has(sig)) throw new DuplicateTxnRowError(sig);
      seenSignatures.add(sig);
      validated.push({ kind: r.kind, txnDate: r.txnDate, amount: r.amount, quantity: r.quantity, unit: r.unit, calculationMethod: r.calculationMethod, notes: r.notes, componentId: r.componentId, source: r.source, sourceRef: r.sourceRef });
    }
    // Phase 3 — component picks validated in ONE query (exists / not archived / kind match); a new payable
    // (earning/deduction) row REQUIRES a component while INDIVIDUAL_TXN_PAY_ENABLED is on.
    await assertTxnComponents(tx, validated, individualTxnPayEnabled(ctx));
    if (p.refuseAfterLeavingDate) await assertTxnDatesWithinEmploymentTx(tx, employmentIds, validated.map((r) => r.txnDate));
    // Board 6c833a14 — one set-based read: no payee may be excluded from payroll for the whole month.
    if ((await payrollExclusionCoversPeriodTx(tx, { employmentIds, companyId: targetCompanyId, period: payPeriod })).size) {
      throw new PayrollExclusionCoversPeriodError(payPeriod);
    }

    await assertPayComponentCompaniesTx(tx, ctx, employmentIds.flatMap(employmentId => validated.map(row => ({componentId:row.componentId,employmentId,effectiveDate:row.txnDate}))));

    // Cartesian insert: the validated grid is recorded once per selected employee. Outer loop = employees so
    // each row's subjectEmploymentId / payload employmentId names the right payee.
    const ids: string[] = [];
    const pricingRules:Parameters<typeof individualTxnPricingMarkerTx>[3]=new Map();
    // 7fbcc1e0 — the marker's Pay Item rules in one read (it read them per item before) and, for an item priced at the
    // employee's own daily rate, those employees' rates on the lines' dates in one more, so no line reads its own.
    // 7fbcc1e0 (plan revision 2) — and the same read covers Days rows on pay items with no calculation of their own, on
    // the date their profile daily rate is read (the entry style's), so a grid of a daily-paid employee's days is one read.
    const dailyRates=await preloadIndividualTxnPricingTx(tx,ctx,employmentIds.flatMap(eid=>validated.filter(r=>r.calculationMethod===undefined&&r.componentId)
      .map(r=>({componentId:r.componentId??null,employmentId:eid,txnDate:r.txnDate,
        ...(p.entry?{unit:r.unit??null,quantity:r.quantity??null,profileDate:profileDailyRateDate(p.entry,payPeriod,r.txnDate)}:{})}))),pricingRules);
    // db45b286 — and the ORP totals of an item priced from one, read BEFORE any row of this save is written: a row of this
    // save is not in the total another row of it is priced from, whatever their order. Processing adds them all.
    const orpTotals=p.orpTotals??await preloadOrpTotalsTx(tx,ctx,{companyId:targetCompanyId,payPeriod,batchId:target.batchId,cycleId:intendedCycleId,exceptTxnIds:p.exceptTxnIds,
      rows:employmentIds.flatMap(eid=>validated.filter(r=>r.calculationMethod===undefined).map(r=>({componentId:r.componentId,employmentId:eid,date:r.txnDate})))});
    for (const eid of employmentIds) {
      for (const r of validated) {
        const priced=r.calculationMethod===undefined?null:await priceIndividualTxnInputTx(tx,ctx,{
          componentId:r.componentId??null,employmentId:eid,companyId:targetCompanyId,payPeriod,txnDate:r.txnDate,
          quantity:r.quantity??null,unit:r.unit??null,amount:r.amount,method:r.calculationMethod,
          cycleId:intendedCycleId,batchId:target.batchId,exceptTxnIds:[...(p.exceptTxnIds??[]),...ids],
        });
        if(priced&&!(priced.amount>0))throw new AmountNotPositiveError(priced.amount);
        // 792053e5 — WHICH PRICING PRODUCED THIS AMOUNT, so processing an open run can re-price it with the latest
        // saved formula. A typed amount is never marked; see individualTxnPricingMarkerTx.
        const marker=await individualTxnPricingMarkerTx(tx,ctx,{componentId:r.componentId??null,employmentId:eid,companyId:targetCompanyId,payPeriod,txnDate:r.txnDate,
          quantity:r.quantity??null,unit:r.unit??null,amount:priced?.amount??r.amount,calculationMethod:priced?.calculationMethod??null,
          formulaRevisionId:priced&&'formulaRevisionId' in priced?priced.formulaRevisionId:null,...(p.entry?{entry:p.entry}:{}),
          batchId:target.batchId,cycleId:intendedCycleId,orpTotals,exceptTxnIds:p.exceptTxnIds},pricingRules,dailyRates);
        const [row] = await tx
          .insert(payrollIndividualTxn)
          .values({
            tenantId: ctx.tenantId,
            batchId: target.batchId,
            companyId: targetCompanyId,
            payPeriod,
            employmentId: eid,
            kind: r.kind,
            componentId: r.componentId ?? null,
            txnDate: r.txnDate,
            amount: money(priced?.amount??r.amount),
            calculationMethod: priced?.calculationMethod??null,
            ...marker,
            quantity: r.quantity != null ? money(r.quantity) : null,
            unit: r.unit ?? null,
            notes: r.notes ?? null,
            source: r.source ?? null,
            sourceRef: r.sourceRef ?? null,
            intendedCycleId,
          })
          .returning({ id: payrollIndividualTxn.id });
        // C7 — one event PER row, byte-identical in shape to the single-row create event.
        await appendEvent(tx, {
          tenantId: ctx.tenantId,
          aggregateType: 'payroll-individual-txn',
          aggregateId: row.id,
          eventType: 'payroll.individual-txn.created',
          actor: actorOf(ctx),
          subjectEmploymentId: eid,
          // ADR-0030 Layer 0: references + kind, no cleartext amount.
          payload: {
            batchId: target.batchId,
            companyId: targetCompanyId,
            payPeriod,
            employmentId: eid,
            kind: r.kind,
            componentId: r.componentId ?? null,
            txnDate: r.txnDate,
            // c11e81aa — WHICH RUN THIS ROW IS WAITING FOR, recorded at the moment the operator chose it.
            // A reference id, so it stays inside ADR-0030 Layer 0 exactly as componentId does.
            intendedCycleId,
            ...(priced?.calculationMethod?{calculationMethod:priced.calculationMethod,...('formulaRevisionId' in priced?{formulaId:priced.formulaId,formulaRevisionId:priced.formulaRevisionId}:{})}:{}),
          },
        });
        ids.push(row.id);
      }
    }
    // Scope is adjudicated after source rows are validated/inserted in this same transaction.
    // A refused/unconfirmed widening rolls those rows and their events back atomically.
    if (scopeIds !== null && target.batchId != null) {
      for (const eid of employmentIds) {
        if (scopeIds.includes(eid)) continue;
        if (!p.widenScopeIfNeeded) {
          throw await batchScopeRefusal(tx,ctx,{
            employmentId: eid,
            batchId: target.batchId,
            companyId: targetCompanyId,
            payPeriod,
            scope,
          });
        }
        // r256 — Continue. The widening runs in THIS transaction and keeps every guard it has ever had
        // (period-active, company, writable status, and the reprocess authority on a processed run); a
        // throw from any of them takes the inserts below down with it. It does NOT mark here — the one
        // mark at the end of this transaction names every payee, this one included.
        const widened = await addEmploymentToBatchScopeTx(tx, ctx, {
          batchId: target.batchId,
          employmentId: eid,
          markForRecalc: false,
        });
        // `added: false` means somebody else's widening got there first — a success, not a widening of
        // ours to report. Either way the run now covers them, so the local set has to say so before the
        // next payee is tested against it.
        if (widened.added) widenedEmploymentIds.push(eid);
        scopeIds.push(eid);
      }
    }

    // 49e7e0a2 — one mark for the whole submission, naming every payee it touched, appended once rather
    // than once per row: the mark is a statement about the RUN, and N identical marks would be N history
    // entries saying the same thing.
    //
    // r256 — AND A SAVE THAT WIDENED THE RUN ALWAYS ASKS, whatever `target.status` said. `target` was
    // read before the widening took the batch row's lock, so on a run processed in that gap it is stale;
    // the widening itself re-asserts the LOCKED status (and demands the reprocess authority on it), and
    // `markBatchNeedsRecalc` re-reads it under the same lock and no-ops on a draft. Asking is therefore
    // free on a draft and is the only thing that closes the window on a processed one.
    if (target.batchId != null && (target.status === 'processed' || widenedEmploymentIds.length > 0)) {
      await markBatchNeedsRecalc(tx, ctx, { batchId: target.batchId, employmentIds });
    }
    return { ids, widenedEmploymentIds };

}

/** 6e7d2d2f (stage 2) — one row as a confirmed Transaction Submission would write it: a one-off entry of one employee. */
export type IndividualTxnCandidate = { employmentId: string; componentId: string; txnDate: string; amount: number | null; quantity: number | null; unit: string | null };
/** `amountBefore` is set when the system priced the row: what the same calculation was saved as before 80728604. It finds an
 *  entry that is already there and never decides an amount. */
export type IndividualTxnCheck = { ok: true; amount: number; amountBefore?: number } | { ok: false; error: unknown };

/**
 * 6e7d2d2f (stage 2) — what createIndividualTxnsBulkTx would answer for each of these rows now, each written on its own as a
 * lump-sum entry refused after the employee's last day, WITHOUT writing anything and without the period or catalogue lock.
 * "Check before transfer" asks it; the transfer itself still goes through the writer, which decides again.
 *
 * NOT A SECOND SET OF RULES. The run is chosen by collectingRunForPeriodTx, the cycle by resolveIntendedCycleId, a Pay Item
 * by assertTxnComponentRow, the last day by payrollEmploymentEnd, an exclusion by payrollExclusionCoversPeriodTx, the
 * company on the date by companySegmentsForPeriodBulk, the run's scope by resolveBatchScopeFilter and the price by
 * deriveIndividualTxnAmountTx: the owners the writer itself asks, and the same error objects. Only the reading differs: a
 * fixed number of statements for the whole set, plus one pricing per row whose Pay Item prices the entry. A row with more
 * than one problem may name another of them first. test/payroll-txn-submission-transfer-check-6e7d2d2f.test.ts writes the
 * refused rows for real and compares the reasons.
 */
export async function checkIndividualTxnRowsTx(tx: Tx, ctx: SessionContext, p: {
  companyId: string; payPeriod: string; intendedCycleId: string | null; rows: readonly IndividualTxnCandidate[];
}): Promise<IndividualTxnCheck[]> {
  if (p.rows.length === 0) return [];
  const all = (error: unknown): IndividualTxnCheck[] => p.rows.map(() => ({ ok: false, error }));
  if (!isPayPeriod(p.payPeriod)) return all(new InvalidPayPeriodError(p.payPeriod));

  // The run and the cycle are the same for every row.
  const collecting = await collectingRunForPeriodTx(tx, { companyId: p.companyId, payPeriod: p.payPeriod, intendedCycleId: p.intendedCycleId });
  const [run] = collecting
    ? await tx.select({ id: payrollBatch.id, status: payrollBatch.status, scope: payrollBatch.scope, runType: payrollBatch.runType, payrollCycleId: payrollBatch.payrollCycleId })
      .from(payrollBatch).where(eq(payrollBatch.id, collecting)).limit(1)
    : [];
  if (collecting && !isWritableBatchStatus(run?.status)) return all(new BatchNotDraftError());
  try {
    await resolveIntendedCycleId(tx, { intendedCycleId: p.intendedCycleId, companyId: p.companyId, batchRunType: run?.runType ?? null, batchCycleId: run?.payrollCycleId ?? null });
  } catch (e) {
    if (e instanceof InvalidTxnCycleError) return all(e);
    throw e;
  }

  const employmentIds = [...new Set(p.rows.map((r) => r.employmentId))];
  const componentIds = [...new Set(p.rows.map((r) => r.componentId))];
  const items = new Map((await tx
    .select({ id: payComponent.id, code: payComponent.code, kind: payComponent.kind, archivedAt: payComponent.archivedAt, pendingInputKind: payComponent.pendingInputKind,
      rule: payComponent.rule, appliedCompanyIds: payComponent.appliedCompanyIds })
    .from(payComponent).where(and(eq(payComponent.tenantId, ctx.tenantId), inArray(payComponent.id, componentIds)))).map((c) => [c.id, c]));
  const people = new Map((await tx.select({ id: employment.id, companyId: employment.companyId, leftOn: sql<string | null>`${payrollEmploymentEnd}::text` })
    .from(employment).where(inArray(employment.id, employmentIds))).map((e) => [e.id, e]));
  const excluded = await payrollExclusionCoversPeriodTx(tx, { employmentIds, companyId: p.companyId, period: p.payPeriod });
  const { employmentIds: scopeIds } = await resolveBatchScopeFilter(tx, (run?.scope as BatchScope | null | undefined) ?? null);
  const scoped = scopeIds === null ? null : new Set(scopeIds);
  // Only a Pay Item limited to some companies asks which company the employee belonged to on the row's date.
  const limited = p.rows.filter((r) => items.get(r.componentId)?.appliedCompanyIds != null && isTransactionEffectiveDate(r.txnDate) && people.has(r.employmentId));
  const dates = limited.map((r) => r.txnDate).sort();
  const segments = limited.length
    ? await companySegmentsForPeriodBulk(tx, limited.map((r) => r.employmentId), dates[0]!, dates[dates.length - 1]!, new Map([...people.values()].map((e) => [e.id, e.companyId])))
    : new Map<string, { companyId: string; from: string; to: string }[]>();
  // As companyOnDate: null on a day outside the employment.
  const companyOn = (employmentId: string, date: string) =>
    segments.get(employmentId)?.find((s) => s.from <= date && date <= s.to)?.companyId ?? null;

  const refuse = (r: IndividualTxnCandidate): void => {
    const item = items.get(r.componentId), who = people.get(r.employmentId);
    const kind = item ? COMPONENT_KIND_TO_TXN_KIND[item.kind] : undefined;
    if (!item) throw new InvalidTxnComponentError('not_found');
    if (!kind) throw new InvalidTxnComponentError('not_payable_kind');
    if (!who || who.companyId !== p.companyId) throw new CompanyMismatchError(who?.companyId ?? 'unknown', p.companyId);
    if (r.unit != null && !isTxnUnit(r.unit)) throw new InvalidTxnUnitError(r.unit);
    assertTransactionDate(r.txnDate);
    assertTxnComponentRow({ kind, unit: r.unit }, item);
    if (who.leftOn && r.txnDate > who.leftOn) throw new TxnAfterLeavingDateError(who.id, r.txnDate, who.leftOn);
    if (excluded.has(who.id)) throw new PayrollExclusionCoversPeriodError(p.payPeriod);
    if (item.appliedCompanyIds != null) {
      const on = companyOn(who.id, r.txnDate);
      if (!on || !payComponentAppliesToCompany(item, on)) throw new PayComponentCompanyError();
    }
    if (run && scoped && !scoped.has(who.id)) {
      throw new EmploymentNotInBatchScopeError(who.id, run.id, { payPeriod: p.payPeriod, employeeName: who.id, reason: 'employees', canAddToRun: false });
    }
  };
  // A Pay Item with a rule prices the entry; so does a daily-paid employee's rate on a Days entry of an item without one.
  const priced = (r: IndividualTxnCandidate) => {
    const rule = (items.get(r.componentId)?.rule ?? null) as PayRule | null;
    return rule != null || isProfileDailyRateCandidate(rule, r.unit, r.quantity);
  };
  const refused = p.rows.map((r) => { try { refuse(r); return null; } catch (error) { return { ok: false as const, error }; } });
  const toPrice = p.rows.filter((r, i) => !refused[i] && priced(r));
  const dailyRates = toPrice.length ? await preloadIndividualTxnPricingTx(tx, ctx, toPrice.map((r) => ({ componentId: r.componentId, employmentId: r.employmentId, txnDate: r.txnDate,
    unit: r.unit, quantity: r.quantity, profileDate: profileDailyRateDate('lump', p.payPeriod, r.txnDate) })), new Map()) : undefined;
  // db45b286 — one read of the ORP totals for the rows whose Pay Item is priced from one, from what is entered so far.
  const orpTotals = toPrice.length ? await preloadOrpTotalsTx(tx, ctx, { companyId: p.companyId, payPeriod: p.payPeriod, batchId: collecting, cycleId: p.intendedCycleId,
    rows: toPrice.map((r) => ({ componentId: r.componentId, employmentId: r.employmentId, date: r.txnDate })) }) : undefined;

  const out: IndividualTxnCheck[] = [];
  for (const [i, r] of p.rows.entries()) {
    const no = refused[i];
    if (no) { out.push(no); continue; }
    try {
      const price = priced(r)
        ? await tx.transaction((sp) => deriveIndividualTxnAmountTx(sp, ctx, { componentId: r.componentId, employmentId: r.employmentId, companyId: p.companyId,
          payPeriod: p.payPeriod, quantity: r.quantity, unit: r.unit, effectiveDate: r.txnDate, profileDailyRate: 'lump', dailyRates, batchId: collecting, cycleId: p.intendedCycleId, orpTotals }))
        : { derived: false as const };
      const amount = price.derived ? price.amount : r.amount;
      if (amount == null || !(amount > 0)) throw new AmountNotPositiveError(amount ?? 0);
      out.push({ ok: true, amount, ...(price.derived ? { amountBefore: price.amountBefore } : {}) });
    } catch (error) {
      out.push({ ok: false, error });
    }
  }
  return out;
}

/**
 * 2ef69d1e (Back Pay) — insert a set of one-off rows, each with its OWN employee and amount, inside the
 * CALLER'S transaction.
 *
 * ── WHY THIS EXISTS ALONGSIDE createIndividualTxnsBulk, WHICH IS NOT CHANGED ──────────────────────────
 * `createIndividualTxnsBulk` writes the SAME grid of rows to EVERY selected payee (a cartesian product),
 * which is exactly right for "pay twenty people the same allowance" and cannot express "pay each of
 * twenty-two people a different arrears figure". Looping it per employee would open N transactions with
 * no cross-employee rollback — for a money posting that is the difference between a run that pays
 * everybody and a run that pays the first nine people and then fails, leaving a `posted` back pay run
 * whose lines disagree with the ledger. So back pay does the whole posting in ONE transaction and this is
 * the seam it inserts through.
 *
 * It is ADDITIVE on purpose: `createIndividualTxnsBulk` above is untouched, so no existing payroll path
 * changes behaviour by a byte. The insert shape and the per-row `payroll.individual-txn.created` event
 * are identical to it, which is what keeps per-record History/replay and the substrate-coverage grep
 * working for these rows too.
 *
 * The caller owns the guards it needs. Back pay supplies them: the employments come from the run's own
 * lines (so they are company-matched by construction), the component ids are the ones it just seeded,
 * every amount is a positive magnitude with the sign carried by `kind`, and the target run is asserted
 * DRAFT before this is called. The work date is validated here independently of the processing month.
 */
export async function insertIndividualTxnsTx(
  tx: Tx,
  ctx: SessionContext,
  p: {
    /** The target run, or null when no run exists for the month yet (the row is stamped on at generate). */
    batchId: string | null;
    companyId: string;
    payPeriod: string;
    rows: Array<{
      employmentId: string;
      kind: TxnKind;
      componentId: string | null;
      txnDate: string;
      amount: number;
      notes?: string | null;
    }>;
  },
): Promise<string[]> {
  if (!isPayPeriod(p.payPeriod)) throw new InvalidPayPeriodError(p.payPeriod);
  const ids: string[] = [];
  for (const r of p.rows) {
    if (!isTxnKind(r.kind)) throw new InvalidTxnKindError(r.kind);
    assertTransactionDate(r.txnDate);
    // Magnitude semantics, the same contract every other write path enforces: the KIND carries the sign.
    if (!(r.amount > 0)) throw new AmountNotPositiveError(r.amount);
  }
  await assertTxnComponents(tx, p.rows, individualTxnPayEnabled(ctx));
  await assertPayComponentCompaniesTx(tx, ctx, p.rows.map(row => ({componentId:row.componentId,employmentId:row.employmentId,effectiveDate:row.txnDate})));
  for (const r of p.rows) {
    const [row] = await tx
      .insert(payrollIndividualTxn)
      .values({
        tenantId: ctx.tenantId,
        batchId: p.batchId,
        companyId: p.companyId,
        payPeriod: p.payPeriod,
        employmentId: r.employmentId,
        kind: r.kind,
        componentId: r.componentId ?? null,
        txnDate: r.txnDate,
        amount: money(r.amount),
        notes: r.notes ?? null,
      })
      .returning({ id: payrollIndividualTxn.id });
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'payroll-individual-txn',
      aggregateId: row.id,
      eventType: 'payroll.individual-txn.created',
      actor: actorOf(ctx),
      // ADR-0030 Layer 0: references + kind, no cleartext amount.
      payload: {
        batchId: p.batchId,
        companyId: p.companyId,
        payPeriod: p.payPeriod,
        employmentId: r.employmentId,
        kind: r.kind,
        componentId: r.componentId ?? null,
        txnDate: r.txnDate,
      },
    });
    ids.push(row.id);
  }
  return ids;
}

/**
 * Patch a dated one-off transaction. Editable while UNATTACHED (no run exists yet — f1564110 Phase 2) or
 * attached to a DRAFT batch; re-validates date-in-period against the row's (unchanged) pay month. A patch
 * may change any of kind / txnDate / amount / quantity / unit / notes.
 */
export function updateIndividualTxn(
  ctx: SessionContext,
  p: {
    id: string;
    kind?: string;
    txnDate?: string;
    amount?: number;
    quantity?: number | null;
    unit?: string | null;
    /** OMITTED leaves the stored input method alone. aac17dd0 — null is an explicit CLEAR: an inline "Calculated by
     *  Formula" row moved from a typed Amount back to Hours or Days returns to the legacy derived path (method NULL)
     *  and takes its pay_item_rule marker again. */
    calculationMethod?: IndividualCalculationMethod | null;
    notes?: string | null;
    componentId?: string | null;
    /** c11e81aa — the configured Pay Cycle. OMITTED leaves the stored choice alone; null clears it (the
     *  row falls back to "the regular run may collect me"). On a row already attached to a run, the named
     *  cycle must agree with that run's type — see InvalidTxnCycleError('run_mismatch'). */
    intendedCycleId?: string | null;
    /** ad6ed930 — as on createIndividualTxnsBulk: refuse MOVING the Effective Date after the employee's last day. A
     *  row already dated there stays editable (its other fields), so saved transactions keep working as before. */
    refuseAfterLeavingDate?: boolean;
    /** 7fbcc1e0 (plan revision 2) — as on createIndividualTxnsBulk: the edit was keyed through an entry screen, so a
     *  row its profile daily rate priced is marked. The row's own style (`entry` on IndividualTxnDetail) is the one
     *  to pass; omitted ⇒ no such marker, exactly as before. */
    entry?: IndividualTxnEntryStyle;
  },
): Promise<{ id: string }> {
  return withTenant(ctx, async (tx) => {
    if(p.calculationMethod!==undefined)await lockPayComponentCatalogReadTx(tx,ctx);
    const existing=await lockIndividualTxnForWrite(tx,ctx,p.id);
    // Attached ⇒ the owning batch must still be writable — draft or processed, never closed (the batch's
    // payPeriod is authoritative). Unattached ⇒ no batch gate. Both preserve the processing month
    // independently of the effective work date.
    const batch = existing.batchId != null ? await loadWritableBatch(tx, existing.batchId) : null;
    const payPeriod = batch != null ? batch.payPeriod : existing.payPeriod!;
    const nextKind = p.kind ?? existing.kind;
    if (!isTxnKind(nextKind)) throw new InvalidTxnKindError(nextKind);
    if (p.unit != null && !isTxnUnit(p.unit)) throw new InvalidTxnUnitError(p.unit);
    const nextDate = p.txnDate ?? existing.txnDate;
    assertTransactionDate(nextDate);
    if (p.refuseAfterLeavingDate && nextDate !== existing.txnDate) await assertTxnDatesWithinEmploymentTx(tx, [existing.employmentId], [nextDate]);
    // C6 — the retained edit path is the OTHER surviving write surface (the create-form path is removed).
    // Enforce the same amount>0 magnitude rule the bulk save enforces, so both write paths agree.
    if (p.calculationMethod!=='formula' && p.amount !== undefined && !(p.amount > 0)) throw new AmountNotPositiveError(p.amount);
    // Phase 3 — the resulting (kind, component) pair must stay coherent. A kind change AWAY from
    // earning/deduction drops any stored component; an explicit componentId patch is validated. The
    // require-component rule is NOT applied here (an edit is not a NEW payable row — legacy componentless
    // rows stay editable and keep folding with the conservative defaults).
    const nextComponentId =
      p.componentId !== undefined
        ? p.componentId
        : PAYABLE_TXN_KINDS.includes(nextKind)
          ? existing.componentId
          : null;
    await assertTxnComponents(tx, [{ kind: nextKind, componentId: nextComponentId, unit: p.unit === undefined ? existing.unit : p.unit }], false);
    await assertPayComponentCompaniesTx(tx, ctx, [{componentId:nextComponentId,employmentId:existing.employmentId,effectiveDate:nextDate}]);
    // c11e81aa — the company comes from the ROW (attached rows get it from their batch either way), so a
    // cycle from another company is refused here rather than stored and acted on at generate time.
    const nextIntendedCycleId = await resolveIntendedCycleId(tx, {
      intendedCycleId: p.intendedCycleId,
      companyId: batch != null ? batch.companyId : existing.companyId!,
      batchRunType: batch != null ? batch.runType : null,
      batchCycleId: batch != null ? batch.payrollCycleId : null,
    });

    const priced=p.calculationMethod==null?null:await priceIndividualTxnInputTx(tx,ctx,{
      componentId:nextComponentId,employmentId:existing.employmentId,companyId:batch?.companyId??existing.companyId!,
      payPeriod,txnDate:nextDate,quantity:p.quantity===undefined?(existing.quantity==null?null:Number(existing.quantity)):p.quantity,
      unit:p.unit===undefined?existing.unit:p.unit,amount:p.amount??Number(existing.amount),method:p.calculationMethod,
      cycleId:nextIntendedCycleId===undefined?existing.intendedCycleId:nextIntendedCycleId,batchId:existing.batchId,exceptTxnIds:[existing.id],
    });
    const patch: Record<string, unknown> = {};
    if(priced){patch.amount=money(priced.amount);patch.calculationMethod=priced.calculationMethod;}
    const clearsMethod=p.calculationMethod===null&&existing.calculationMethod!=null;
    if(clearsMethod)patch.calculationMethod=null;
    if (p.kind !== undefined) patch.kind = p.kind;
    if (nextComponentId !== existing.componentId) patch.componentId = nextComponentId;
    if (p.txnDate !== undefined) patch.txnDate = p.txnDate;
    if (p.amount !== undefined) patch.amount = money(priced?.amount??p.amount);
    if (p.quantity !== undefined) patch.quantity = p.quantity != null ? money(p.quantity) : null;
    if (p.unit !== undefined) patch.unit = p.unit ?? null;
    if (p.notes !== undefined) patch.notes = p.notes ?? null;
    // Written only when it actually MOVES — an edit that leaves the cycle alone must not stamp
    // `updated_at` (see the note below on why that timestamp has to stay meaningful).
    if (nextIntendedCycleId !== undefined && nextIntendedCycleId !== existing.intendedCycleId) {
      patch.intendedCycleId = nextIntendedCycleId;
    }
    // 792053e5 — the pricing marker follows the row's FINAL inputs: an edit that re-prices (or types over) the amount
    // re-decides it; a saved-formula row the edit did not re-price keeps its own.
    if (Object.keys(patch).length > 0) {
      const nextMethod=(p.calculationMethod===null?null:priced?.calculationMethod??existing.calculationMethod??null) as IndividualCalculationMethod|null;
      const nextQuantity=patch.quantity!==undefined?(patch.quantity==null?null:Number(patch.quantity)):existing.quantity==null?null:Number(existing.quantity);
      const marker=nextMethod==='formula'&&!priced
        ?{pricingSource:existing.pricingSource,pricingRef:existing.pricingRef,pricedAt:existing.pricedAt}
        :await individualTxnPricingMarkerTx(tx,ctx,{componentId:nextComponentId??null,employmentId:existing.employmentId,companyId:batch?.companyId??existing.companyId!,payPeriod,
          txnDate:nextDate,quantity:nextQuantity,unit:(patch.unit!==undefined?patch.unit:existing.unit) as string|null,amount:Number(patch.amount??existing.amount),
          calculationMethod:nextMethod,formulaRevisionId:priced&&'formulaRevisionId' in priced?priced.formulaRevisionId:null,...(p.entry?{entry:p.entry}:{}),
          batchId:existing.batchId,cycleId:nextIntendedCycleId===undefined?existing.intendedCycleId:nextIntendedCycleId,exceptTxnIds:[existing.id]});
      Object.assign(patch,marker);
    }
    if (Object.keys(patch).length > 0) {
      // 49e7e0a2 — stamp WHEN this row changed. Written only alongside a real field change, so a no-op
      // patch stays a no-op and an untouched row keeps a NULL updated_at, which is what makes
      // "created before processing but edited after it" answerable at all.
      patch.updatedAt = new Date();
      await tx.update(payrollIndividualTxn).set(patch).where(eq(payrollIndividualTxn.id, p.id));
      // The figures on a processed run were computed from the value that just changed.
      if (batch?.status === 'processed' && existing.batchId != null) {
        await markBatchNeedsRecalc(tx, ctx, { batchId: existing.batchId, employmentIds: [existing.employmentId] });
      }
    }
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'payroll-individual-txn',
      aggregateId: p.id,
      eventType: 'payroll.individual-txn.updated',
      actor: actorOf(ctx),
      subjectEmploymentId: existing.employmentId,
      // References only (no cleartext amount) — ADR-0030 Layer 0.
      payload: {
        ...(priced?{calculationMethod:priced.calculationMethod,...('formulaRevisionId' in priced?{formulaId:priced.formulaId,formulaRevisionId:priced.formulaRevisionId}:{})}:{}),
        ...(clearsMethod?{calculationMethod:null,previousCalculationMethod:existing.calculationMethod}:{}),
        before: {
          kind: existing.kind,
          txnDate: existing.txnDate,
          componentId: existing.componentId,
          intendedCycleId: existing.intendedCycleId,
        },
        after: {
          kind: nextKind,
          txnDate: nextDate,
          componentId: nextComponentId,
          // `undefined` means the caller said nothing about the cycle, so the stored one stands.
          intendedCycleId: nextIntendedCycleId === undefined ? existing.intendedCycleId : nextIntendedCycleId,
        },
      },
    });
    return { id: p.id };
  });
}


async function lockIndividualTxnForWrite(tx:Tx,ctx:SessionContext,id:string){
 const read=()=>tx.select().from(payrollIndividualTxn).where(eq(payrollIndividualTxn.id,id)).limit(1);
 const [nominee]=await read();if(!nominee)throw new TxnNotFoundError(id);
 if(nominee.batchId)await lockNativePayrollBatchPeriodTx(tx,ctx,nominee.batchId);
 else if(nominee.companyId&&nominee.payPeriod)await lockNativePayrollPeriodsTx(tx,ctx,[{companyId:nominee.companyId,payPeriod:nominee.payPeriod}]);
 if(nominee.batchId)await loadWritableBatch(tx,nominee.batchId);
 const [current]=await read().for('update');
 if(!current||current.batchId!==nominee.batchId||current.companyId!==nominee.companyId||current.payPeriod!==nominee.payPeriod)throw new TxnNotFoundError(id);
 // 9f9e4adb (D4) — payroll wrote this line from attendance: it is corrected in attendance, whoever asks to change or delete it.
 if(attendanceLineKind(current))throw new AttendanceLineReadOnlyError();
 return current;
}

/** Delete a dated one-off transaction. Allowed while unattached or attached to a DRAFT batch. */
export function deleteIndividualTxn(ctx: SessionContext, p: { id: string }): Promise<{ id: string }> {
  return withTenant(ctx, (tx) => deleteIndividualTxnTx(tx, ctx, p));
}

/** Same removal controls, usable by atomic import-batch reversal. */
export async function deleteIndividualTxnTx(tx: Tx, ctx: SessionContext, p: {id: string}): Promise<{id: string}> {
    const existing=await lockIndividualTxnForWrite(tx,ctx,p.id);
    // Unattached ⇒ no batch gate. Attached ⇒ draft or processed; a CLOSED run still refuses.
    const batch = existing.batchId != null ? await loadWritableBatch(tx, existing.batchId) : null;
    await tx.delete(payrollIndividualTxn).where(eq(payrollIndividualTxn.id, p.id));
    // 49e7e0a2 — removing a row from a processed run takes money OFF a payslip that has already been paid
    // and filed. The row is gone (the deleted event is the record of it), so the mark is the only thing
    // left saying the run's figures no longer match; it is written in the same transaction as the delete.
    if (batch?.status === 'processed' && existing.batchId != null) {
      await markBatchNeedsRecalc(tx, ctx, { batchId: existing.batchId, employmentIds: [existing.employmentId] });
    }
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'payroll-individual-txn',
      aggregateId: p.id,
      eventType: 'payroll.individual-txn.deleted',
      actor: actorOf(ctx),
      subjectEmploymentId: existing.employmentId,
      payload: {
        batchId: existing.batchId,
        payPeriod: existing.payPeriod,
        employmentId: existing.employmentId,
        kind: existing.kind,
      },
    });
    return { id: p.id };

}

/**
 * Board 0ec0ee00 — one revert step of an Individual Transaction import: the same removal controls as
 * deleteIndividualTxnTx, set-based. The caller already owns every row's payroll period, holds the runs and the rows
 * FOR UPDATE (runs first, as payroll processing does) and has proved each row unchanged since the import wrote it.
 * A closed run still refuses; a processed run is marked for recalculation in the same transaction; every removed row
 * keeps its own deleted event.
 */
export async function deleteImportedIndividualTxnsTx(
  tx: Tx, ctx: SessionContext, rows: readonly (typeof payrollIndividualTxn.$inferSelect)[],
): Promise<void> {
  if (rows.length === 0) return;
  if (rows.some(attendanceLineKind)) throw new AttendanceLineReadOnlyError(); // 9f9e4adb — no import wrote such a line
  const batchIds = [...new Set(rows.map((row) => row.batchId).filter((id): id is string => id != null))].sort();
  const batches = batchIds.length === 0 ? [] : await tx
    .select({ id: payrollBatch.id, status: payrollBatch.status })
    .from(payrollBatch).where(inArray(payrollBatch.id, batchIds)).orderBy(asc(payrollBatch.id)).for('update');
  const status = new Map(batches.map((batch) => [batch.id, batch.status]));
  if (batchIds.some((id) => !WRITABLE_BATCH_STATUSES.includes(status.get(id) as WritableBatchStatus))) throw new BatchNotDraftError();
  await tx.delete(payrollIndividualTxn).where(inArray(payrollIndividualTxn.id, rows.map((row) => row.id)));
  for (const batchId of batchIds) {
    if (status.get(batchId) !== 'processed') continue;
    const employmentIds = [...new Set(rows.filter((row) => row.batchId === batchId).map((row) => row.employmentId))];
    await markBatchNeedsRecalc(tx, ctx, { batchId, employmentIds });
  }
  await appendEvents(tx, rows.map((existing) => ({
    tenantId: ctx.tenantId,
    aggregateType: 'payroll-individual-txn',
    aggregateId: existing.id,
    eventType: 'payroll.individual-txn.deleted',
    actor: actorOf(ctx),
    subjectEmploymentId: existing.employmentId,
    payload: {
      batchId: existing.batchId,
      payPeriod: existing.payPeriod,
      employmentId: existing.employmentId,
      kind: existing.kind,
    },
  })));
}

/** One unattached (period-keyed) ledger row for the "awaiting payroll run" view. */
export type UnattachedTxnRow = IndividualTxnRow & { payPeriod: string; companyId: string; companyName: string };

/**
 * List UNATTACHED one-off transactions (batch_id IS NULL) — keyed in before any payroll run existed for
 * their month. Optionally narrowed to one company and/or one 'YYYY-MM' month. Ordered newest month first,
 * then txn date. Read-only (RLS fences to payroll-admin companies via the row's own company_id).
 */
export function listUnattachedIndividualTxns(
  ctx: SessionContext,
  p: { companyId?: string; payPeriod?: string } = {},
): Promise<UnattachedTxnRow[]> {
  return withTenant(ctx, (tx) =>
    tx
      .select({
        id: payrollIndividualTxn.id,
        employmentId: payrollIndividualTxn.employmentId,
        name: person.fullName,
        employeeCode: employment.employeeCode,
        kind: payrollIndividualTxn.kind,
        txnDate: payrollIndividualTxn.txnDate,
        amount: payrollIndividualTxn.amount,
        quantity: payrollIndividualTxn.quantity,
        unit: payrollIndividualTxn.unit,
        calculationMethod: payrollIndividualTxn.calculationMethod,
        notes: payrollIndividualTxn.notes,
        // Non-null on every unattached row (0175 CHECK); the cast keeps the row type honest for callers.
        payPeriod: payrollIndividualTxn.payPeriod,
        companyId: payrollIndividualTxn.companyId,
        companyName: company.legalName,
      })
      .from(payrollIndividualTxn)
      .innerJoin(employment, eq(employment.id, payrollIndividualTxn.employmentId))
      .innerJoin(person, eq(person.id, employment.personId))
      .innerJoin(company, eq(company.id, payrollIndividualTxn.companyId))
      .where(
        and(
          isNull(payrollIndividualTxn.batchId),
          p.companyId ? eq(payrollIndividualTxn.companyId, p.companyId) : undefined,
          p.payPeriod ? eq(payrollIndividualTxn.payPeriod, p.payPeriod) : undefined,
        ),
      )
      .orderBy(desc(payrollIndividualTxn.payPeriod), asc(payrollIndividualTxn.txnDate), asc(payrollIndividualTxn.id))
      .then((rows) => rows as UnattachedTxnRow[]),
  );
}
