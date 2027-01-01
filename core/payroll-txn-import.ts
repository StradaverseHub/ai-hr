/**
 * 5c65367d — Excel (.xlsx) import for Fixed Transaction and Individual Transaction.
 *
 * ── THE WHOLE POINT OF THIS FILE IS THAT IT VALIDATES NOTHING TWICE ──────────────────────────────────
 *
 * The reporter's own words: "Manual Entry = Excel Import = Same validation + Same business rules + Same
 * payroll calculation logic." That is not a nice-to-have here, it is the implementation strategy. Every
 * row goes through the LIVE service — the Fixed Transaction writer for a recurring item,
 * `createIndividualTxnsBulk` for a one-off — so the typed errors those services already raise are the
 * import's error vocabulary, and a rule added to either service applies to the import on the day it
 * ships without anyone remembering to mirror it.
 *
 * What IS implemented here, and only this:
 *   1. RESOLUTION — an employee code to an employment inside the caller's company scope; a pay item code
 *      to a live `pay_component`. Both fail by NAME (`employeeUnknown`, `payItemUnknown`), because
 *      "row 12 is invalid" is the error report the reporter is explicitly trying to stop receiving.
 *   2. SHAPE — a date that is a date, a number that is a number, an enum value that is in the enum.
 *   3. THE PRE-FLIGHT DUPLICATE CHECK, which is the one piece of real logic. See below.
 *
 * ── WHY THE DUPLICATE CHECK IS HERE AND NOT LEFT TO THE SERVICE ──────────────────────────────────────
 *
 * Because a preview that says "Valid" and then throws on commit is worse than no preview. Migration 0426
 * put an EXCLUDE constraint on `employment_pay_component` — employment + component + INCLUSIVE daterange,
 * WHERE superseded_at IS NULL, and NOT keyed on payroll cycle (verified on production 2026-08-12). The
 * pre-flight uses that exact predicate (`fixedWindowsOverlap`), against BOTH the rows already on file and
 * the other rows IN THE SAME FILE — an in-file pair is the case the service cannot catch for us, because
 * it only ever sees one row at a time and each one is individually fine.
 *
 * ── 0db616f3: THE ONE-OFF HALF HAD NO DUPLICATE CHECK AT ALL, AND IT COST RM43,548.80 ────────────────
 *
 * Everything above described the FIXED half only. The Individual Transaction half wrote whatever it was
 * given: `payroll_individual_txn` has no unique constraint by design (many dated lines per person per
 * month are legal), the service's own `DuplicateTxnRowError` only sees inside ONE submission and this
 * importer calls it once per row, and `source_ref` was left null so the database could not tell one
 * upload from another. In January 2026 a bonus file was uploaded, appeared to do nothing (it landed on
 * the salary run — see the targeting note further down), and was uploaded again three minutes later:
 * 24 rows worth RM106,073.31 where 13 worth RM62,524.51 were owed, 11 of them exact duplicates.
 *
 * So the one-off half now has the same two-sided pre-flight the fixed half has always had — against the
 * rows already in the run and against the other rows in the same file — plus a `source_ref` that names
 * the upload, which arms migration 0432's uniqueness index as the database-level backstop.
 *
 * ── PARTIAL IMPORT IS DELIBERATE ─────────────────────────────────────────────────────────────────────
 *
 * Valid rows are written and failures are reported; a bad row does not sink the file. The approved plan
 * states that and offers all-or-nothing as the reject path. Each row is its own transaction (the service
 * opens one per call), so "written" is always exactly what the result says.
 *
 * ── NO WORKBOOK EVER REACHES THIS FILE ───────────────────────────────────────────────────────────────
 *
 * The client parses the .xlsx into CSV text in the BROWSER (lib/spreadsheet.ts, SheetJS lazily imported)
 * and sends text. That is r185's shape and it is kept for the reason r185 kept it: no server-side
 * spreadsheet parser means no server-side spreadsheet attack surface.
 */
import { createHash } from 'node:crypto';

import { and, eq, inArray, isNull } from 'drizzle-orm';

import { withTenant, type SessionContext, type Tx } from '../db/client';
import { employmentPayComponent, payComponent, payrollCycle, payrollIndividualTxn } from '../db/schema';
import { listEmployees } from './read';
import { EmployeeCodeIndex } from './employee-code-subject';
import { periodFactsOfEmploymentRow } from '../lib/employee-code-period';
import { INDIVIDUAL_IMPORT_MAX_RECORDS } from '../lib/individual-import-job';
// ADR-0080 D9 — payroll is a PACK, and this module is spine, so every payroll service comes through the
// FACADE rather than reaching into core/pay-components, core/pay-rule, core/payroll-individual-txn or
// core/payroll directly. Importing those turns test/payroll-pack-drift.test.ts red, and the fix is never
// test/pack-drift-allowlist.json: that list is audited kernel-contract debt and its own failure message
// says it only ever shrinks. The facade re-exports all four with `export *`, so every symbol below
// resolves unchanged, and seven core/ files already import a pack facade this way (absence-days, admin,
// attendance-recompute, entitlements, movement-apply, operator, schema-explorer) — no new cycle.
import {
  FIXED_TRANSACTION_CYCLES,
  FixedTransactionAmountError,
  FixedTransactionBackwardsError,
  FixedTransactionMidMonthError,
  FixedTransactionDateError,
  FixedTransactionNotFoundError,
  FixedTransactionStartDateCorrectionError,
  FixedTransactionOverlapError,
  FixedTransactionPaidError,
  TxnQuantityRequiredError,
  UnsupportedFixedCurrencyError,
  deriveIndividualTxnAmount,
  orpTotalsOfItemsTx,
  preloadOrpTotalsTx,
  addFixedTransaction,
  updateEmploymentPayComponent,
  type FixedTransactionCycle,
  payRuleInputUnit,
  payRuleAcceptsMinutes,
  resolveDailyImportInput,
  isTxnUnit,
  PayRuleEvalError,
  type PayRule,
  AmountNotPositiveError,
  ComponentRequiredError,
  DuplicateTxnRowError,
  EmploymentNotInBatchScopeError,
  InvalidTxnComponentError,
  InvalidTxnKindError,
  InvalidTxnDateError,
  createIndividualTxnsBulk,
  isTxnKind,
  isPayPeriod,
  BatchNotDraftError,
  batchEditImpact,
  listBatches,
  listPayrollCyclesForCompanies,
  priceIndividualTxnInputTx,
  EmployeeDailyRateUnavailableError,
  PayItemReadsSavedFormulaError,
  EmployeeDailyRateRecurringError,
  PayRuleOneOffOnlyError,
  employeeDailyRateFacts,
  isEmployeeDailyRateRule,
  // 7fbcc1e0 (plan revision 2) — a daily-paid employee's Days on a pay item with no calculation of its own.
  dailyImportUsesProfileDays,
  employeeDailyRateKey,
  isProfileDailyRateCandidate,
  profileDailyRateDate,
} from '../packs/payroll/service';
import { isTransactionEffectiveDate } from '../lib/transaction-effective-date';
import { PayFormulaError } from '../lib/pay-formula-model';
import { isPayFormulaQuantityUnit } from '../lib/pay-formula-input';
import {
  TXN_IMPORT_REQUIRED_COLUMNS,
  fixedWindowsOverlap,
  isIsoDate,
  parseAmountCell,
  type TxnImportKind,
  type TxnImportPreview,
  type TxnImportResult,
  type TxnImportRow,
} from '../lib/payroll-txn-import-schema';

/** A file bigger than this is a mistake, not an import. 2,000 rows is ~50× production's whole ledger. Fixed Transaction only:
 *  board 0ec0ee00 gives the Individual Transaction upload its own limit (INDIVIDUAL_IMPORT_MAX_RECORDS), written in steps. */
const MAX_ROWS = 2000;

/** One parsed record from `parseCsvRecords` — every value already trimmed, keys already snake_cased. */
export type TxnImportRecord = Record<string, string>;

/**
 * Map a TYPED service error to a reason key the client resolves against its catalogue.
 *
 * Reason keys, never sentences. The operator downloads the error report and it has to be in their own
 * language; a message built here would be English in six locales. `detail` carries the ICU values, and it
 * is only ever built from the error's OWN fields — a catalog code and two ISO dates — never from raw file
 * input.
 */
export function txnImportReason(e: unknown): { reason: string; detail?: Record<string, string | number> } {
  if (e instanceof FixedTransactionOverlapError) {
    return { reason: 'overlap', detail: { code: e.code, from: e.validFrom, to: e.validTo ?? '' } };
  }
  if (e instanceof FixedTransactionBackwardsError) {
    return { reason: 'backwards', detail: { code: e.code, from: e.validFrom, to: e.validTo ?? '' } };
  }
  // a3d485f6 — a fixed-transaction row whose start date lands part-way through a month a live record
  // already covers. Reachable from a file exactly as it is from the screen, and a downloadable error
  // report must never carry the service's raw English (see this function's note).
  if (e instanceof FixedTransactionMidMonthError) {
    return { reason: 'midMonth', detail: { code: e.code, nextFirst: e.nextFirstOfMonth } };
  }
  if (e instanceof FixedTransactionPaidError) return { reason: 'closedRun', detail: { period: e.payPeriod } };
  if (e instanceof FixedTransactionNotFoundError || e instanceof FixedTransactionStartDateCorrectionError) {
    return { reason: 'startDateCorrection' };
  }
  if (e instanceof FixedTransactionDateError) return { reason: 'endBeforeStart' };
  if (e instanceof UnsupportedFixedCurrencyError) return { reason: 'currencyUnsupported' };
  if (e instanceof FixedTransactionAmountError) return { reason: 'amountNotPositive' };
  if (e instanceof TxnQuantityRequiredError) {
    return { reason: e.unit === 'hours' ? 'quantityRequiredHours' : 'quantityRequiredDays' };
  }
  if (e instanceof AmountNotPositiveError) return { reason: 'amountNotPositive' };
  if (e instanceof InvalidTxnDateError) return { reason: 'txnDateInvalid', detail: { value: e.txnDate } };
  if (e instanceof DuplicateTxnRowError) return { reason: 'duplicateRow' };
  if (e instanceof ComponentRequiredError) return { reason: 'componentRequired' };
  if (e instanceof InvalidTxnComponentError) return { reason: 'payItemUnsupported' };
  if (e instanceof InvalidTxnKindError) return { reason: 'kindUnknown' };
  // 4b909202 — THE SAME SITUATION, TOLD THE SAME WAY. A file row refused for scope now carries the run,
  // the employee and the scope reason into the downloadable error report, exactly as the entry screen
  // renders them, so an operator who meets this from a file and an operator who meets it from the form
  // are not reading two different explanations of one refusal. Every value comes off the error's own
  // `detail` — a person's name and two tokens the CATALOGUE turns into words; nothing English is built
  // here (see this function's note above).
  if (e instanceof EmploymentNotInBatchScopeError) {
    return {
      reason: 'employeeNotInScope',
      detail: { employee: e.detail.employeeName, period: e.detail.payPeriod, scope: e.detail.reason },
    };
  }
  if (e instanceof BatchNotDraftError) return { reason: 'runNotWritable' };
  // 7fbcc1e0 — a Pay Item priced at the employee's own daily rate, on a row for someone not paid by the day (or with no
  // daily rate saved for the row's date). Named by person and date, like the entry screen's refusal.
  if (e instanceof EmployeeDailyRateUnavailableError) {
    return { reason: e.reason === 'not_daily' ? 'dailyRateNotDaily' : 'dailyRateMissing', detail: { employee: e.employeeName, date: e.date } };
  }
  // The amount reads an ongoing item that a saved formula works out. Named, with the way to enter it, before the general
  // formula refusal below.
  if (e instanceof PayItemReadsSavedFormulaError) return { reason: 'readsSavedFormula', detail: { code: e.payItemCode, items: e.items.join(', ') } };
  if (e instanceof PayRuleOneOffOnlyError) return { reason: 'derivedAmountUnavailable' };
  // 7fbcc1e0 — a Fixed Transaction row on a Pay Item priced at the employee's own daily rate (the writer's refusal).
  if (e instanceof EmployeeDailyRateRecurringError) return { reason: 'employeeDailyRateRecurring', detail: { code: e.code } };
  if (e instanceof PayRuleEvalError) return { reason: 'derivedAmountUnavailable' };
  // 7b5b1665 — a Formula Builder row priced by the entry pricing owner. Its message is English and may name
  // internals, so it never reaches a downloadable report; the row says the formula could not price it.
  if (e instanceof PayFormulaError) return { reason: 'derivedAmountUnavailable' };
  // A Postgres 23P01 from the 0426 exclusion constraint would land here. It should be unreachable —
  // the pre-flight uses that constraint's own predicate — but "unreachable" is not "impossible", and
  // a raw driver message must never reach a downloadable error report.
  if (typeof (e as { code?: string })?.code === 'string' && (e as { code: string }).code === '23P01') {
    return { reason: 'overlapDatabase' };
  }
  // 0db616f3 — a 23505 from `payroll_individual_txn_source_ref_uq`, which this import now arms by writing
  // `source_ref`. Like the 23P01 above it should be unreachable (the pre-flight checks that index's own
  // key), and like the 23P01 above "unreachable" is not "impossible": two operators uploading the same
  // file at the same moment both pass the pre-flight and one of them loses the race. A raw driver message
  // must never reach a downloadable error report, and "already imported" is the truth of it either way.
  if (typeof (e as { code?: string })?.code === 'string' && (e as { code: string }).code === '23505') {
    return { reason: 'duplicateImported' };
  }
  return { reason: 'unexpected', detail: { message: String((e as Error)?.message ?? e).slice(0, 200) } };
}

/** The catalogues one import run resolves against, read ONCE rather than per row. */
type ResolvedEmployee = {
  employmentId: string;
  companyId: string;
  departmentId: string | null;
  name: string;
};
type Catalogs = {
  /** employee_code (upper-cased) → employment. A code held by two people in scope is AMBIGUOUS and every
   *  row naming it is refused; silently picking one would post money to the wrong person. A code held by several
   *  periods of ONE person (a1412a3d: Rehired, Keep existing Employee ID) means the person's NEWEST period, the
   *  one a payroll transaction is entered for (core/employee-code-subject.ts). */
  employeeByCode: Map<string, ResolvedEmployee | 'ambiguous'>;
  componentByCode: Map<
    string,
    { id: string; code: string; name: string; kind: string; rule: PayRule | null; displayCategory: string | null }
  >;
};

async function loadCatalogs(ctx: SessionContext, scopeIds: string[]): Promise<Catalogs> {
  // FAIL CLOSED ON AN EMPTY SCOPE, and this is not defensive noise: `listEmployees` treats an EMPTY
  // companyIds array as "no filter" and returns every employee in the tenant. Every other read in this
  // codebase that takes a scope guards it the same way (`if (p.companyIds.length === 0) return []`), and
  // an import is the last place a fail-OPEN belongs — it writes money against whoever it resolves.
  const employees = scopeIds.length === 0 ? [] : await listEmployees(ctx, scopeIds);
  const employeeByCode = new Map<string, ResolvedEmployee | 'ambiguous'>();
  const periods = new EmployeeCodeIndex(employees, (e) => (e.employeeCode ?? '').trim().toUpperCase(), periodFactsOfEmploymentRow);
  for (const code of periods.keys()) {
    const e = periods.resolve(code);
    if (e === undefined) continue;
    employeeByCode.set(
      code,
      e === 'ambiguous'
        ? 'ambiguous'
        : { employmentId: e.employmentId, companyId: e.companyId, departmentId: e.departmentId, name: e.name },
    );
  }
  const components = await withTenant(ctx, (tx) =>
    tx
      .select({
        id: payComponent.id,
        code: payComponent.code,
        name: payComponent.name,
        kind: payComponent.kind,
        rule: payComponent.rule,
        archivedAt: payComponent.archivedAt,
        pendingInputKind: payComponent.pendingInputKind,
        // 0db616f3 — read ONLY to raise the "this looks like a bonus and you are not using the bonus
        // run" warning below. It is presentation metadata (db/schema.ts says so in as many words) and it
        // never routes a row; routing is the file's own `Payroll Cycle` column and nothing else.
        displayCategory: payComponent.displayCategory,
      })
      .from(payComponent)
      .where(eq(payComponent.tenantId, ctx.tenantId)),
  );
  const componentByCode: Catalogs['componentByCode'] = new Map();
  // ARCHIVED ITEMS ARE EXCLUDED. The request asks for "Payroll Item is active", and an archived item is
  // one an admin deliberately retired — importing against it would resurrect it through a side door.
  for (const c of components) {
    if (c.archivedAt != null || c.pendingInputKind != null) continue;
    componentByCode.set(c.code.trim().toUpperCase(), {
      id: c.id,
      code: c.code,
      name: c.name,
      kind: c.kind,
      rule: (c.rule ?? null) as PayRule | null,
      displayCategory: c.displayCategory ?? null,
    });
  }
  return { employeeByCode, componentByCode };
}

/** The live (non-superseded) recurring rows for a set of employments — the left-hand side of the
 *  overlap test. Read once for the whole file rather than once per row. */
type LiveFixedRow = Pick<typeof employmentPayComponent.$inferSelect,
  'id' | 'employmentId' | 'componentId' | 'validFrom' | 'validTo' | 'amount' | 'runType' | 'payrollCycleId' | 'remarks'> &
  { code: string };

async function loadLiveFixedRows(ctx: SessionContext, employmentIds: string[]) {
  const out = new Map<string, LiveFixedRow[]>();
  if (employmentIds.length === 0) return out;
  const rows = await withTenant(ctx, (tx) =>
    tx
      .select({
        id: employmentPayComponent.id,
        employmentId: employmentPayComponent.employmentId,
        componentId: employmentPayComponent.componentId,
        validFrom: employmentPayComponent.validFrom,
        validTo: employmentPayComponent.validTo,
        amount: employmentPayComponent.amount,
        runType: employmentPayComponent.runType,
        payrollCycleId: employmentPayComponent.payrollCycleId,
        remarks: employmentPayComponent.remarks,
        code: payComponent.code,
      })
      .from(employmentPayComponent)
      .innerJoin(payComponent, eq(payComponent.id, employmentPayComponent.componentId))
      .where(
        and(
          inArray(employmentPayComponent.employmentId, employmentIds),
          isNull(employmentPayComponent.supersededAt),
        ),
      ),
  );
  for (const r of rows) {
    const list = out.get(r.employmentId) ?? [];
    list.push(r);
    out.set(r.employmentId, list);
  }
  return out;
}

/** A row that has passed every check, carrying everything the write needs — so the commit does not
 *  re-parse the file's strings a second time and cannot reach a different conclusion from the preview. */
export type ResolvedFixed = {
  employmentId: string;
  companyId: string;
  componentId: string;
  amount: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  runType: FixedTransactionCycle | null;
  payrollCycleId: string | null;
  remarks: string | null;
  correction?: { id: string; previousStartDate: string };
};
type ResolvedIndividual = {
  employmentId: string;
  companyId: string;
  departmentId: string | null;
  componentId: string;
  kind: string;
  txnDate: string;
  payPeriod: string;
  amount: number;
  quantity: number | null;
  unit: string | null;
  notes: string | null;
  /** 0db616f3 — the run this row was routed to, decided in the PREVIEW so the operator sees it before
   *  anything is written. Null means period-keyed (no writable regular run for the month yet). */
  targetBatchId: string | null;
  /** The cycle that decided the target: the file's own `Payroll Cycle` when it named one, else 'regular'. */
  targetCycle: FixedTransactionCycle;
  /** `payroll_individual_txn.source_ref` — this row's identity as a line OF THIS FILE. See `fileRowRef`. */
  sourceRef: string;
  intendedCycleId?: string | null;
  /** The import method ('monthly' | 'daily'), not the ledger input method below. */
  method?: string;
  /** 7b5b1665 — the ledger's `calculation_method` for this row, decided from the file's Input Type on a formula Pay
   *  Item (One Total for the Month only). 'amount' pays the typed Amount with no formula; 'formula' prices the
   *  Qty, Hours, Days or Units with the saved formula exactly as manual entry does. Absent = existing behaviour. */
  calculationMethod?: IndividualEntryMethod;
  explicitDailyInput?: string;
  explicitDailyRuleHash?: string;
  /** 7fbcc1e0 (plan revision 2) — the amount is a daily-paid employee's profile daily rate × the row's days (a pay item
   *  with no calculation of its own). Confirmation re-prices it and refuses by name if that is no longer so. */
  profileDailyRate?: true;
};

/** The rows already in the ledger for the employments a file names, read ONCE for the whole file. The
 *  left-hand side of the duplicate test — the January double import's whole defence. */
type IndividualEntryMethod = 'amount' | 'formula';
type LedgerRow = {
  calculationMethod: string | null;
  batchId: string | null;
  companyId: string | null;
  payPeriod: string | null;
  employmentId: string;
  componentId: string | null;
  txnDate: string;
  amount: string;
  source: string | null;
  sourceRef: string | null;
  quantity: string | null;
  unit: string | null;
  intendedCycleId: string | null;
};
async function loadLedgerRows(ctx: SessionContext, employmentIds: string[]): Promise<LedgerRow[]> {
  if (employmentIds.length === 0) return [];
  return withTenant(ctx, (tx) =>
    tx
      .select({
        calculationMethod: payrollIndividualTxn.calculationMethod,
        batchId: payrollIndividualTxn.batchId,
        companyId: payrollIndividualTxn.companyId,
        payPeriod: payrollIndividualTxn.payPeriod,
        employmentId: payrollIndividualTxn.employmentId,
        componentId: payrollIndividualTxn.componentId,
        txnDate: payrollIndividualTxn.txnDate,
        amount: payrollIndividualTxn.amount,
        source: payrollIndividualTxn.source,
        sourceRef: payrollIndividualTxn.sourceRef,
        quantity: payrollIndividualTxn.quantity,
        unit: payrollIndividualTxn.unit,
        intendedCycleId: payrollIndividualTxn.intendedCycleId,
      })
      .from(payrollIndividualTxn)
      .where(
        and(
          eq(payrollIndividualTxn.tenantId, ctx.tenantId),
          inArray(payrollIndividualTxn.employmentId, employmentIds),
        ),
      ),
  );
}

/**
 * THE DUPLICATE KEY: which RUN, which PERSON, which PAY ITEM, which INPUT TYPE and which ENTERED VALUE.
 *
 * Exactly the grouping that found January's eleven duplicated pairs on production (2026-08-13:
 * `group by (employment_id, component_id, amount)` over one batch returned 11 groups with count 2,
 * RM43,548.80 duplicated). The run is part of the key rather than the month, because two runs of the
 * same month are two different payments and a line on each is not a duplicate of the other. An
 * unattached row's "run" is the (company, month) pair it is keyed to, which is where it will be
 * collected from.
 *
 * NOT KEYED ON THE DATE, deliberately. The two January waves were three minutes apart and carried the
 * same dates, but an operator who re-uploads a file after nudging one date has still uploaded the same
 * money twice, and a date is the easiest field in a spreadsheet to change by accident.
 */
/*
 * 7b5b1665 — METHOD-AWARE. A row carries its input method (calculation_method) and the value that was entered:
 * the quantity for 'formula', the amount otherwise. ONOR as Amount 105.40 and ONOR as Qty 105.40 pay different
 * money, so they are not duplicates of each other; a row without a method (every non-formula Pay Item and every
 * older row) keeps exactly the amount comparison above.
 */
const runKey = (p: { batchId: string | null; companyId: string | null; payPeriod: string | null }) =>
  p.batchId ?? `period:${p.companyId ?? ''}:${p.payPeriod ?? ''}`;
const entryValueOf = (p: { calculationMethod?: string | null; amount: string | number; quantity: string | number | null }): string =>
  p.calculationMethod === 'formula' ? (p.quantity == null ? '' : Number(p.quantity).toFixed(2)) : Number(p.amount).toFixed(2);
const dupKey = (p: {
  batchId: string | null;
  companyId: string | null;
  payPeriod: string | null;
  employmentId: string;
  componentId: string | null;
  calculationMethod?: string | null;
  amount: string | number;
  quantity: string | number | null;
}): string =>
  [runKey(p), p.employmentId, p.componentId ?? '', p.calculationMethod ?? '', entryValueOf(p)].join('|');
/*
 * 6e53dd5f — ONE TEMPLATE, AND THE DATE IS PART OF AN EXACT DUPLICATE. One Total for the Month rows ('monthly', which is
 * now the single Individual Transaction template) carry an Effective Date each, and day-by-day entry is one row per
 * date. The reporter's exact-duplicate fields are Employee ID, Month and Year, Pay Cycle, Pay Item, Effective Date,
 * Input Type, Quantity and Amount; `datedKey` is those, on the same run identity as `dupKey`:
 *   - Pay Cycle: the run (a run belongs to one cycle); an unattached row's cycle is compared by `sameCycle`, because
 *     most unattached saved rows recorded none (staging 2026-12-09), and an unknown cycle must not let a row through.
 *   - Input Type: the method, and the unit only where a quantity was entered. A row with no quantity is an amount entry
 *     whether its unit was saved as 'amount' or left empty (both shapes are on staging), so those two cannot differ.
 *   - Amount: the entered or derived figure, except for a 'formula' row, whose figure is the formula's price of the
 *     quantity (a later rate change must not make the same entry look new, which dupKey never allowed either).
 * The January safeguard (a re-uploaded file with nudged dates) becomes the non-blocking `sameValueOtherDate` warning:
 * `undatedKey` is the same fields without the date, compared against SAVED rows only. Old Day by Day files keep
 * `dailyKey`, and method-less (older template) rows keep `dupKey`, both unchanged.
 */
const inputTypeOf = (p: { calculationMethod?: string | null; quantity: string | number | null; unit: string | null }) =>
  [p.calculationMethod ?? '', p.quantity == null || !p.unit || p.unit === 'amount' ? '' : p.unit].join('|');
const undatedKey = (p: {
  batchId: string | null;
  companyId: string | null;
  payPeriod: string | null;
  employmentId: string;
  componentId: string | null;
  calculationMethod?: string | null;
  amount: string | number;
  quantity: string | number | null;
  unit: string | null;
}): string =>
  [runKey(p), p.employmentId, p.componentId ?? '', inputTypeOf(p), p.quantity == null ? '' : Number(p.quantity).toFixed(2),
    p.calculationMethod === 'formula' ? '' : Number(p.amount).toFixed(2)].join('|');
const datedKey = (p: Parameters<typeof undatedKey>[0] & { txnDate: string }): string => [undatedKey(p), p.txnDate].join('|');
/** An unattached row's Pay Cycle: two rows differ only when BOTH recorded a cycle and the cycles differ. */
const sameCycle = (saved: { batchId: string | null; intendedCycleId: string | null }, row: { intendedCycleId?: string | null }) =>
  saved.batchId != null || !saved.intendedCycleId || !row.intendedCycleId || saved.intendedCycleId === row.intendedCycleId;
/** The value and Input Type a dated row names in its warning: the quantity when one was entered, else the amount. */
const enteredOf = (p: { quantity: string | number | null; unit: string | null; amount: string | number }) =>
  p.quantity == null
    ? { type: 'amount', value: Number(p.amount).toFixed(2) }
    : { type: p.unit && p.unit !== 'amount' ? p.unit : 'qty', value: Number(p.quantity).toFixed(2) };
const pushTo = <K, V>(map: Map<K, V[]>, key: K, value: V) => { const list = map.get(key); if (list) list.push(value); else map.set(key, [value]); };

/** The Input Type a saved or new row was entered as, for the refusal message. */
const entryType = (p: { calculationMethod?: string | null; unit: string | null }) =>
  p.calculationMethod === 'amount' ? 'amount' : p.unit && p.unit !== 'amount' ? p.unit : 'qty';
/** Pricing for a refusal or a preview runs in short transactions of at most this many rows. */
const PRICE_CHUNK = 200;

/**
 * THIS ROW'S IDENTITY AS A LINE OF THIS FILE, and the reason `source_ref` is now populated on an import.
 *
 * MEASURED ON PRODUCTION 2026-08-13: `source_ref` was NULL on all 24 of January's imported rows, so the
 * only thing that could ever have suggested the file had been uploaded before was the amounts agreeing —
 * and nothing was comparing them. This gives an imported line a name of its own: the digest of the whole
 * FILE plus the row's position in it.
 *
 * THE DIGEST IS OF THE FILE, NOT OF THE ROW, and the difference is the corrected-and-re-uploaded case.
 * A per-row digest would let a file be re-uploaded unchanged as long as every row differed from what was
 * already stored, which is the wrong way round. A file digest says "this is upload X of this exact
 * sheet"; if the operator fixes one cell and re-uploads, every row gets a NEW ref and it is the amount
 * key above — not this one — that refuses the eleven rows that did not change. The two rules answer
 * different questions and both are needed.
 *
 * It also arms `payroll_individual_txn_source_ref_uq` (migration 0432), which was written for the
 * Attendance/Leave syncs that do not exist yet and has been an empty partial index ever since. From now
 * on the database itself refuses a second copy of the same file-row, so the pre-flight and the constraint
 * agree instead of the preview saying "Valid" and the commit raising 23505.
 */
const fileDigest = (records: TxnImportRecord[]): string => {
  const h = createHash('sha256');
  for (const rec of records) {
    // The separators are explicit and non-printable on purpose: without them 'a=1','b=2' and
    // 'a=12','b=' would digest identically, and two different files would claim the same identity.
    for (const k of Object.keys(rec).sort()) h.update(`${k}=${rec[k]}\u001f`);
    h.update('\u001e');
  }
  return h.digest('hex').slice(0, 32);
};
const fileRowRef = (digest: string, rowNum: number): string => `xlsx:${digest}:${rowNum}`;

/**
 * WHICH RUN AN IMPORTED ONE-OFF ROW LANDS ON — and the answer has to be the SAME one the Add form
 * reaches, or a row typed by hand and the identical row imported would behave differently.
 *
 * The form derives its target from `eligibleBatches`: the writable runs for (company, month) whose scope
 * includes the employee. It offers a choice when there is more than one and keys the row against the
 * month itself when there is none (f1564110 Phase 2's designed pre-run entry flow, which
 * `generatePayslips` later stamps onto the month's regular run).
 *
 * An import used to have no way to express that choice at all: this function's caller pinned
 * `runType === 'regular'`, so EVERY imported line went to the salary run whatever it was for. That is
 * how January's bonus file came to sit on the regular run while the bonus run showed nineteen zero
 * payslips — the operator had done nothing wrong and had nowhere to say so.
 *
 * 0db616f3 GIVES THE FILE THE SAME COLUMN THE FIXED-TRANSACTION TEMPLATE ALREADY HAS: `Payroll Cycle`.
 * Blank still means the month's REGULAR run and then, if there is none, keyed by period — byte-identical
 * to the behaviour above, so no existing file changes meaning. Naming a cycle sends the row to THAT run,
 * and when no writable run of that cycle exists for the month the row is REFUSED BY NAME rather than
 * quietly falling back. The fallback is what would rebuild the defect: a period-keyed row naming no cycle
 * is collected by `generatePayslips`'s attach-on-generate on the month's REGULAR run (core/payroll.ts), so
 * "bonus, but there is no bonus run" would land on the salary run exactly as January did. (Since c11e81aa
 * a NON-regular run also collects — but only rows naming its own cycle, which is precisely why the refusal
 * above must stay: a row naming a cycle that has no run is collected by nothing, and saying so is the
 * point.)
 *
 * WHAT IS DELIBERATELY NOT DONE: routing inferred from the pay item. `display_category` is presentation
 * metadata ("which box on the payslip", 3c473773) and paying a bonus inside the salary run is completely
 * ordinary here — inferring 'bonus' from it would force a separate run on everyone who has never wanted
 * one. It is used for ONE thing, a warning: a bonus-coded line heading for the regular run in a month
 * that HAS a writable bonus run is the January shape, and the preview says so.
 *
 * WHY NOT JUST ALWAYS KEY BY PERIOD. Because `resolveTxnTarget` returns `status: null` for a period-keyed
 * write, so `markBatchNeedsRecalc` never fires — and the request's "must not automatically mark newly
 * imported transactions as Processed" would silently become "imported rows never mark anything at all",
 * which is the same defect wearing the opposite hat.
 */
type BatchScopeShape = { departmentIds?: string[]; employmentIds?: string[] } | null;
function batchScopeIncludes(scope: BatchScopeShape, e: { employmentId: string; departmentId: string | null }): boolean {
  const empIds = scope?.employmentIds ?? [];
  const deptIds = scope?.departmentIds ?? [];
  if (empIds.length === 0 && deptIds.length === 0) return true; // whole company
  if (empIds.includes(e.employmentId)) return true;
  return e.departmentId != null && deptIds.includes(e.departmentId);
}

type Analysis =
  | { kind: 'fixed'; preview: TxnImportPreview; resolved: Map<number, ResolvedFixed> }
  | { kind: 'individual'; preview: TxnImportPreview; resolved: Map<number, ResolvedIndividual> };

const fail = (base: Omit<TxnImportRow, 'ok' | 'reason'>, reason: string, detail?: Record<string, string | number>): TxnImportRow => ({
  ...base,
  ok: false,
  reason,
  detail,
});

/**
 * Validate a whole file WITHOUT WRITING ANYTHING.
 *
 * Returns one verdict per row plus the resolved values, so `commitTxnImport` can re-run this and write
 * from ITS answer rather than from a preview the client sent back. A commit that trusted the client's
 * preview would be a commit the client could widen.
 */
export async function analyzeTxnImport(
  ctx: SessionContext,
  p: {
    kind: TxnImportKind; scopeIds: string[]; records: TxnImportRecord[];
    /** Board 0ec0ee00, Individual only: re-check just these Excel row numbers of the WHOLE file. The file digest (and so
     *  every sourceRef) and the row numbers still come from all records; rows outside the focus are skipped, so the
     *  caller keeps each other row's stored whole-file verdict, including its in-file duplicate check. */
    focus?: ReadonlySet<number>;
    /** db45b286 — the transactions this same import has already written, which an ORP total does not count (its preview
     *  priced every row before any of them existed). */
    exceptTxnIds?: readonly string[];
  },
): Promise<Analysis> {
  const { kind, records } = p;
  const empty: TxnImportPreview = { kind, total: 0, valid: 0, invalid: 0, rows: [] };

  if (records.length === 0) {
    return kind === 'fixed'
      ? { kind, preview: { ...empty, fileError: 'emptyFile' }, resolved: new Map() }
      : { kind, preview: { ...empty, fileError: 'emptyFile' }, resolved: new Map() };
  }
  if (records.length > (kind === 'individual' ? INDIVIDUAL_IMPORT_MAX_RECORDS : MAX_ROWS)) {
    return kind === 'fixed'
      ? { kind, preview: { ...empty, fileError: 'tooManyRows' }, resolved: new Map() }
      : { kind, preview: { ...empty, fileError: 'tooManyRows' }, resolved: new Map() };
  }
  // A MISSING COLUMN IS A FILE ERROR, NOT N ROW ERRORS. If "Pay Item Code" was renamed, every row reads
  // as missing a pay item and the operator gets four hundred identical failures naming the wrong thing.
  const present = new Set(Object.keys(records[0]));
  const missing = TXN_IMPORT_REQUIRED_COLUMNS[kind].filter((c) => !present.has(c));
  if (missing.length > 0) {
    return kind === 'fixed'
      ? { kind, preview: { ...empty, fileError: 'missingColumns' }, resolved: new Map() }
      : { kind, preview: { ...empty, fileError: 'missingColumns' }, resolved: new Map() };
  }

  const cat = await loadCatalogs(ctx, p.scopeIds);
  return kind === 'fixed'
    ? { kind: 'fixed', ...(await analyzeFixed(ctx, records, cat)) }
    : { kind: 'individual', ...(await analyzeIndividual(ctx, records, cat, p.focus, p.exceptTxnIds)) };
}

async function analyzeFixed(
  ctx: SessionContext,
  records: TxnImportRecord[],
  cat: Catalogs,
): Promise<{ preview: TxnImportPreview; resolved: Map<number, ResolvedFixed> }> {
  const rows: TxnImportRow[] = [];
  const resolved = new Map<number, ResolvedFixed>();
  const companyIds = [...new Set(records.flatMap((record) => {
    const employee = cat.employeeByCode.get((record.employee_id ?? '').trim().toUpperCase());
    return employee && employee !== 'ambiguous' ? [employee.companyId] : [];
  }))];
  const cycles = await listPayrollCyclesForCompanies(ctx, companyIds, { activeOnly: true });
  const byCompanyCode = new Map<string, (typeof cycles)[number]>();
  const byCompanyRunType = new Map<string, string | null>();
  for (const cycle of cycles) {
    if (cycle.code) byCompanyCode.set(`${cycle.companyId}:${cycle.code.toLowerCase()}`, cycle);
    const runTypeKey = `${cycle.companyId}:${cycle.runType}`;
    byCompanyRunType.set(runTypeKey, byCompanyRunType.has(runTypeKey) ? null : cycle.id);
  }

  // Resolve identity first so the live-row read can be one query for the whole file.
  const stage: {
    rowNum: number;
    base: Omit<TxnImportRow, 'ok' | 'reason'>;
    r: ResolvedFixed | null;
    failure?: TxnImportRow;
    previousStartDate?: string;
  }[] = [];

  for (const [i, rec] of records.entries()) {
    const rowNum = i + 2; // header is row 1
    const employeeId = rec.employee_id ?? '';
    const payItemCode = rec.pay_item_code ?? '';
    const base = {
      rowNum,
      employeeId,
      employeeName: rec.employee_name ?? '',
      payItemCode,
      payItem: '',
      effectiveFrom: rec.start_date ?? '',
      amount: rec.amount ?? '',
    };

    const emp = cat.employeeByCode.get(employeeId.trim().toUpperCase());
    if (!emp) {
      stage.push({ rowNum, base, r: null, failure: fail(base, 'employeeUnknown', { value: employeeId }) });
      continue;
    }
    if (emp === 'ambiguous') {
      stage.push({ rowNum, base, r: null, failure: fail(base, 'employeeAmbiguous', { value: employeeId }) });
      continue;
    }
    const comp = cat.componentByCode.get(payItemCode.trim().toUpperCase());
    if (!comp) {
      stage.push({ rowNum, base, r: null, failure: fail(base, 'payItemUnknown', { value: payItemCode }) });
      continue;
    }
    base.payItem = comp.name;
    base.employeeName = base.employeeName || emp.name;
    // 7fbcc1e0 — a Pay Item priced at the employee's own daily rate is a one-off Individual Transaction item; the
    // writer refuses it as a recurring row, and the preview names the row first.
    if (isEmployeeDailyRateRule(comp.rule)) {
      stage.push({ rowNum, base, r: null, failure: fail(base, 'employeeDailyRateRecurring', { code: comp.code }) });
      continue;
    }

    const amount = parseAmountCell(rec.amount ?? '');
    if (amount == null) {
      stage.push({ rowNum, base, r: null, failure: fail(base, 'amountInvalid', { value: rec.amount ?? '' }) });
      continue;
    }
    // The service asserts this too. Doing it here as well is not duplication for its own sake — it is
    // what lets the PREVIEW name the row, which is the whole product.
    if (!(amount > 0)) {
      stage.push({ rowNum, base, r: null, failure: fail(base, 'amountNotPositive') });
      continue;
    }
    const effectiveFrom = (rec.start_date ?? '').trim();
    if (!isIsoDate(effectiveFrom)) {
      stage.push({ rowNum, base, r: null, failure: fail(base, 'startDateInvalid', { value: effectiveFrom }) });
      continue;
    }
    const previousStartDate = (rec.previous_start_date ?? '').trim();
    if (previousStartDate && (!isIsoDate(previousStartDate) || effectiveFrom >= previousStartDate)) {
      stage.push({ rowNum, base, r: null, failure: fail(base, 'startDateCorrection') });
      continue;
    }
    const endRaw = (rec.end_date ?? '').trim();
    const effectiveTo = endRaw === '' ? null : endRaw;
    if (effectiveTo != null && !isIsoDate(effectiveTo)) {
      stage.push({ rowNum, base, r: null, failure: fail(base, 'endDateInvalid', { value: endRaw }) });
      continue;
    }
    if (effectiveTo != null && effectiveTo < effectiveFrom) {
      stage.push({ rowNum, base, r: null, failure: fail(base, 'endBeforeStart') });
      continue;
    }
    const cycleRaw = (rec.payroll_cycle ?? '').trim().toLowerCase();
    const configuredCycle = byCompanyCode.get(`${emp.companyId}:${cycleRaw}`);
    let runType: FixedTransactionCycle | null = configuredCycle?.runType ?? null;
    if (cycleRaw && !configuredCycle) {
      if (!(FIXED_TRANSACTION_CYCLES as readonly string[]).includes(cycleRaw)) {
        stage.push({ rowNum, base, r: null, failure: fail(base, 'cycleUnknown', { value: rec.payroll_cycle ?? '' }) });
        continue;
      }
      runType = cycleRaw as FixedTransactionCycle;
    }
    const payrollCycleId = configuredCycle?.id ??
      (runType ? byCompanyRunType.get(`${emp.companyId}:${runType}`) ?? null : null);

    stage.push({
      rowNum,
      previousStartDate,
      base: { ...base, amount: amount.toFixed(2), effectiveFrom },
      r: {
        employmentId: emp.employmentId,
        companyId: emp.companyId,
        componentId: comp.id,
        amount,
        effectiveFrom,
        effectiveTo,
        runType,
        payrollCycleId,
        remarks: (rec.remarks ?? '').trim() || null,
      },
    });
  }

  // ── THE DUPLICATE PASS. The constraint's own predicate, against the rows on file AND against the
  //    other rows in THIS file. The in-file half is the one the service can never catch for us: each
  //    row is individually fine and only the pair is wrong, and by the time the second one is written
  //    the first is already committed. ──
  const employmentIds = [...new Set(stage.filter((s) => s.r).map((s) => s.r!.employmentId))];
  const live = await loadLiveFixedRows(ctx, employmentIds);
  const seenInFile: { employmentId: string; componentId: string; validFrom: string; validTo: string | null; rowNum: number; code: string }[] = [];

  for (const s of stage) {
    if (s.failure) {
      rows.push(s.failure);
      continue;
    }
    const r = s.r!;
    const window = { validFrom: r.effectiveFrom, validTo: r.effectiveTo };
    const matchingItems = (live.get(r.employmentId) ?? []).filter((row) => row.componentId === r.componentId);
    if (s.previousStartDate) {
      const original = matchingItems.find((row) => row.validFrom === s.previousStartDate);
      if (!original || original.amount !== r.amount.toFixed(2) || original.validTo !== r.effectiveTo ||
          original.runType !== r.runType || original.payrollCycleId !== r.payrollCycleId || original.remarks !== r.remarks) {
        rows.push(fail(s.base, 'startDateCorrection'));
        continue;
      }
      r.correction = { id: original.id, previousStartDate: s.previousStartDate };
    }
    const onFile = matchingItems.find(
      (x) => x.id !== r.correction?.id && fixedWindowsOverlap(window, x),
    );
    if (onFile) {
      rows.push(fail(s.base, 'overlap', { code: onFile.code, from: onFile.validFrom, to: onFile.validTo ?? '' }));
      continue;
    }
    const inFile = seenInFile.find(
      (x) => x.employmentId === r.employmentId && x.componentId === r.componentId && fixedWindowsOverlap(window, x),
    );
    if (inFile) {
      rows.push(fail(s.base, 'overlapInFile', { code: inFile.code, row: inFile.rowNum }));
      continue;
    }
    seenInFile.push({ ...window, employmentId: r.employmentId, componentId: r.componentId, rowNum: s.rowNum, code: s.base.payItemCode });
    rows.push({ ...s.base, ok: true, reason: '' });
    resolved.set(s.rowNum, r);
  }

  const valid = rows.filter((x) => x.ok).length;
  return { preview: { kind: 'fixed', total: rows.length, valid, invalid: rows.length - valid, rows }, resolved };
}

/** 7fbcc1e0 (plan revision 2) — the entry style a record's layout keys (the Lump Sum layout is 'monthly'); null for the
 *  legacy individual dialog, which never prices from a profile daily rate. */
const profileEntryOf = (rec: TxnImportRecord): 'lump' | 'daily' | null =>
  rec.__method === 'daily' ? 'daily' : rec.__method === 'monthly' ? 'lump' : null;

async function analyzeIndividual(
  ctx: SessionContext,
  records: TxnImportRecord[],
  cat: Catalogs,
  focus?: ReadonlySet<number>,
  exceptTxnIds?: readonly string[],
): Promise<{ preview: TxnImportPreview; resolved: Map<number, ResolvedIndividual> }> {
  const rows: TxnImportRow[] = [];
  const resolved = new Map<number, ResolvedIndividual>();
  // 0db616f3 — STAGE FIRST, DECIDE SECOND, exactly as the Fixed Transaction half above already does.
  // The duplicate test needs the rows already on file (one read for the whole file) and the OTHER rows in
  // this file, and neither is knowable while the first row is still being parsed. The in-file half is the
  // one no service can catch for us: each row is individually fine, and by the time the second is written
  // the first has already committed — which is precisely how January's file came to be imported twice
  // three minutes apart with nothing complaining.
  type Stage = {
    rowNum: number;
    base: Omit<TxnImportRow, 'ok' | 'reason'>;
    /** Set when this row already failed; then `r` is null and the failure is emitted verbatim. */
    failure: TxnImportRow | null;
    r: Omit<ResolvedIndividual, 'targetBatchId'> | null;
    /** The pay item's payslip box, for the "this looks like a bonus" warning only. Never routes. */
    displayCategory: string | null;
    /** True when the file NAMED the cycle. A named cycle that has no run is refused, not fallen back. */
    cycleStated: boolean;
    /** 80728604 — set when the SYSTEM worked the amount out: what the same calculation was saved as before the Pay Item's
     *  Rounding was applied once. Read by the duplicate pass only. */
    amountBefore?: number;
  };
  const stage: Stage[] = [];
  const digest = fileDigest(records);
  const cycles = records.some(r=>r.__method) ? await withTenant(ctx,tx=>tx.select({id:payrollCycle.id,companyId:payrollCycle.companyId,code:payrollCycle.code,name:payrollCycle.name,runType:payrollCycle.runType}).from(payrollCycle).where(and(inArray(payrollCycle.companyId,[...new Set([...cat.employeeByCode.values()].filter((e):e is ResolvedEmployee=>e!=='ambiguous').map(e=>e.companyId))]),isNull(payrollCycle.archivedAt)))) : [];
  // 7fbcc1e0 — every row on a Pay Item priced at the employee's own daily rate reads that employee's rate on the row's
  // own date. ONE read for the whole file, handed to the pricing owner, so the file never reads compensation per row.
  // Plan revision 2: the same read covers Days rows on pay items with no calculation of their own, on the date a
  // daily-paid employee's PROFILE rate prices them: the month's last day in the Lump Sum layout, the row's own date in
  // the (withdrawn) Day by Day layout. Rows of an employee not paid by the day then stay typed exactly as before.
  const dailyRatePairs: { employmentId: string; date: string }[] = [];
  for (const [i, rec] of records.entries()) {
    if (focus && !focus.has(i + 2)) continue;
    const emp = cat.employeeByCode.get((rec.employee_id ?? '').trim().toUpperCase());
    const comp = cat.componentByCode.get((rec.pay_item_code ?? '').trim().toUpperCase());
    const date = (rec.transaction_date ?? '').trim();
    if (emp && emp !== 'ambiguous' && comp && isEmployeeDailyRateRule(comp.rule) && isIsoDate(date) && isTransactionEffectiveDate(date)) {
      dailyRatePairs.push({ employmentId: emp.employmentId, date });
    }
    const entry = profileEntryOf(rec);
    if (emp && emp !== 'ambiguous' && comp && entry &&
      isProfileDailyRateCandidate(comp.rule, (rec.__input_unit ?? '').trim().toLowerCase(), parseAmountCell((rec.quantity ?? '').trim()))) {
      const period = rec.__pay_period ?? '';
      if (entry === 'daily' ? isIsoDate(date) && isTransactionEffectiveDate(date) : /^\d{4}-(?:0[1-9]|1[0-2])$/.test(period)) {
        dailyRatePairs.push({ employmentId: emp.employmentId, date: profileDailyRateDate(entry, period, date) });
      }
    }
  }
  const dailyRates = dailyRatePairs.length ? await employeeDailyRateFacts(ctx, dailyRatePairs) : undefined;
  // db45b286 — the file's pay items that are priced from an ORP total. Their rows are priced below, once the run each one
  // goes to is known, because the total adds what is entered in that run. One read, and only when an item has a rule.
  const ruled = [...new Set(records.flatMap((rec) => {
    const comp = cat.componentByCode.get((rec.pay_item_code ?? '').trim().toUpperCase());
    return comp?.rule != null ? [comp.id] : [];
  }))];
  const totalItems = ruled.length ? (await withTenant(ctx, (tx) => orpTotalsOfItemsTx(tx, ctx, ruled))).needs : new Map<string, unknown>();


  for (const [i, rec] of records.entries()) {
    const rowNum = i + 2;
    if (focus && !focus.has(rowNum)) continue;
    const employeeId = rec.employee_id ?? '';
    const payItemCode = rec.pay_item_code ?? '';
    const base = {
      rowNum,
      employeeId,
      employeeName: rec.employee_name ?? '',
      payItemCode,
      payItem: '',
      effectiveFrom: (rec.transaction_date ?? '').trim(),
      amount: rec.amount ?? '',
    };
    const push = (failure: TxnImportRow) =>
      stage.push({ rowNum, base, failure, r: null, displayCategory: null, cycleStated: false });

    const emp = cat.employeeByCode.get(employeeId.trim().toUpperCase());
    if (!emp) {
      push(fail(base, 'employeeUnknown', { value: employeeId }));
      continue;
    }
    if (emp === 'ambiguous') {
      push(fail(base, 'employeeAmbiguous', { value: employeeId }));
      continue;
    }
    const comp = cat.componentByCode.get(payItemCode.trim().toUpperCase());
    if (!comp) {
      push(fail(base, 'payItemUnknown', { value: payItemCode }));
      continue;
    }
    base.payItem = comp.name;
    base.employeeName = base.employeeName || emp.name;

    const txnDate = (rec.transaction_date ?? '').trim();
    if (!isIsoDate(txnDate)) {
      push(fail(base, 'txnDateInvalid', { value: txnDate }));
      continue;
    }
    // This file format has no separate processing-month column, so its existing default remains
    // the work date's month. Explicit period-keyed entry keeps its independently selected period.
    const payPeriod = rec.__method ? rec.__pay_period : txnDate.slice(0, 7);
    if (!isPayPeriod(payPeriod) || !/^(?:0[1-9]|1[0-2])$/.test(payPeriod.slice(5))) {
      push(fail(base, 'txnDateInvalid', { value: txnDate }));
      continue;
    }

    const kindRaw = (rec.kind ?? '').trim().toLowerCase();
    // Blank Kind falls back to the PAY ITEM's own class, which is what the Add form does: a master
    // allowance is an earning and a master deduction is a deduction. Requiring the operator to restate
    // it would be asking them for something the system already knows.
    const kind = kindRaw !== '' ? kindRaw : comp.kind === 'deduction' ? 'deduction' : 'earning';
    if (!isTxnKind(kind)) {
      push(fail(base, 'kindUnknown', { value: rec.kind ?? '' }));
      continue;
    }

    // WHICH BOX THE OPERATOR HAS TO FILL IS THE PAY ITEM'S DECISION, not the template's. `payRuleInputUnit`
    // is the same resolver the entry form asks, so a file and the form cannot disagree about it.
    const ruleInputUnit = payRuleInputUnit(comp.rule);
    let inputUnit:string|null = ruleInputUnit;
    const explicitDaily = rec.__method === 'daily' && rec.__explicit_daily_input === '1';
    const typedUnit = (rec.__input_unit ?? '').trim().toLowerCase();
    if (rec.__method === 'daily') {
      const daily = resolveDailyImportInput(comp.rule, explicitDaily ? typedUnit : undefined);
      // 7fbcc1e0 (plan revision 2) — Days on an item with no rule, for an employee paid by the day on the row's date: the
      // pricing owner prices it at their profile daily rate (below), so the layout's "amount only" answer does not apply.
      const profileDays = 'reason' in daily && explicitDaily && dailyImportUsesProfileDays(comp.rule, typedUnit) &&
        isTransactionEffectiveDate(txnDate) && dailyRates?.get(employeeDailyRateKey(emp.employmentId, txnDate))?.payMode === 'daily';
      if ('reason' in daily && !profileDays) {
        // 7b5b1665 (owner, 24 Nov 2026: decision aac17dd0 kept) — Day by Day stays quantity-only and Formula Builder
        // items stay unavailable there. A typed Amount is still refused; the refusal now says where an amount goes.
        if (typedUnit === 'amount' && daily.reason === 'dailyInputTypeMismatch' && daily.expected) push(fail(base, 'dailyAmountUseMonthly', { value: daily.expected }));
        else if (typedUnit === 'amount' && daily.reason === 'dailyItemUnsupported') push(fail(base, 'dailyItemAmountUseMonthly'));
        else push(fail(base, daily.reason, daily.expected ? { value: daily.expected } : undefined));
        continue;
      }
      inputUnit = 'reason' in daily ? 'days' : daily.unit;
    }
    // 7b5b1665 — ONE TOTAL FOR THE MONTH KEEPS EACH ROW'S INPUT TYPE on a formula Pay Item, exactly as Add new
    // transaction does (decision aac17dd0): Amount pays the typed figure with no formula (method 'amount'); Qty, Hours,
    // Days or Units on a Formula Builder item is priced by its saved formula (method 'formula'). Before this, the file
    // never said which, so a typed 105.40 was stored without a method and payroll fed it to the formula as {#Input}.
    // A type the item refuses, or a row with both cells filled, is refused BY ROW AND PAY ITEM: nothing is converted.
    const ruleKind = comp.rule?.kind;
    const formulaKind = rec.__method === 'monthly' && (ruleKind === 'formula' || ruleKind === 'formula_builder') ? ruleKind : null;
    let calculationMethod: IndividualEntryMethod | undefined;
    if (formulaKind) {
      const named = { row: rowNum, code: comp.code };
      // A blank type on a Formula Builder item is exactly the defect's shape (amount stored, formula applied); an
      // inline formula item with a blank type keeps its existing quantity path below.
      if (!typedUnit && formulaKind === 'formula_builder') { push(fail(base, 'formulaInputTypeRequired', named)); continue; }
      if (typedUnit) {
        if (!isTxnUnit(typedUnit)) { push(fail(base, 'inputTypeInvalid')); continue; }
        // 0f4f9b77 — Minutes on a Formula Builder item is its formula's Input, as keyed (never converted). A "Calculated
        // by Formula" item does not take Minutes (payRuleAcceptsMinutes), even when it reads no keyed quantity.
        const accepted = typedUnit === 'amount' ||
          (formulaKind === 'formula_builder' ? isPayFormulaQuantityUnit(typedUnit)
            : (typedUnit !== 'minutes' || payRuleAcceptsMinutes(comp.rule)) && (ruleInputUnit == null || typedUnit === ruleInputUnit));
        if (!accepted) { push(fail(base, 'inputTypeNotAccepted', { ...named, value: typedUnit })); continue; }
        if ((rec.amount ?? '').trim() !== '' && (rec.quantity ?? '').trim() !== '') { push(fail(base, 'amountAndQuantity', named)); continue; }
        if (typedUnit === 'amount') calculationMethod = 'amount';
        else if (formulaKind === 'formula_builder') calculationMethod = 'formula';
        inputUnit = typedUnit;
      }
    }
    if(rec.__method==='monthly'&&typedUnit&&!formulaKind){
      if(!isTxnUnit(typedUnit)||inputUnit!=null&&typedUnit!==inputUnit){push(fail(base,'inputTypeInvalid'));continue;}
      inputUnit=typedUnit;
    }

    const quantityRaw = (rec.quantity ?? '').trim();
    const enteredValue = quantityRaw === '' ? null : parseAmountCell(quantityRaw);
    const directDaily = explicitDaily && inputUnit === 'amount';
    const quantity = directDaily || calculationMethod === 'amount' ? null : enteredValue;
    if (quantityRaw !== '' && enteredValue == null) {
      push(fail(base, 'quantityInvalid', { value: quantityRaw }));
      continue;
    }
    if (calculationMethod === 'formula') {
      if (!(Number(quantity) > 0)) { push(fail(base, 'formulaQuantityRequired', { row: rowNum, code: comp.code })); continue; }
      // The pricing owner refuses more than two decimals; say so by row rather than as a formula failure.
      if (Number(quantity!.toFixed(2)) !== quantity) { push(fail(base, 'quantityInvalid', { value: quantityRaw })); continue; }
    } else if (calculationMethod === undefined && ruleInputUnit != null && !(Number(quantity) > 0)) {
      push(fail(base, inputUnit === 'hours' ? 'quantityRequiredHours' : 'quantityRequiredDays'));
      continue;
    } else if (rec.__method === 'daily' && ruleInputUnit == null && inputUnit === 'days' && !(Number(quantity) > 0)) {
      // 7fbcc1e0 (plan revision 2) — a profile-daily-rate Day by Day row: the days are what it is priced from.
      push(fail(base, 'quantityRequiredDays'));
      continue;
    }

    const typed = directDaily ? enteredValue : calculationMethod === 'formula' ? null : parseAmountCell(rec.amount ?? '');
    if (calculationMethod === 'amount' && typed == null) {
      push(fail(base, (rec.amount ?? '').trim() === '' ? 'amountNotPositive' : 'amountInvalid', { value: rec.amount ?? '' }));
      continue;
    }
    // THE AMOUNT THE PREVIEW SHOWS IS THE AMOUNT THAT WILL BE STORED. On a calculating pay item that is
    // the SERVER's figure, from the same evaluator the payslip uses — never the typed one. Previewing
    // the typed figure and storing a different one would be a preview that lies.
    // 7b5b1665 — a method row is not derived here: 'amount' is the typed figure, and 'formula' is priced by the entry
    // pricing owner once its run is known (below), because the saved formula may read that run.
    let amount = typed ?? 0;
    let unit: string | null = inputUnit;
    // 7fbcc1e0 (plan revision 2) — the layout is the entry style: Lump Sum ('monthly') or Day by Day ('daily'). A Days
    // row for a daily-paid employee on an item with no calculation of its own is priced at their profile daily rate,
    // and any Amount typed on it is replaced (the instructions say so), exactly as on a calculating item.
    const profileEntry = profileEntryOf(rec);
    let pricedByProfile = false;
    let amountBefore: number | undefined;
    const priceWithTotal = calculationMethod === undefined && totalItems.has(comp.id);
    if (priceWithTotal) unit = ruleInputUnit ?? inputUnit;
    else if ((comp.rule != null || (profileEntry != null && isProfileDailyRateCandidate(comp.rule, inputUnit, quantity))) && calculationMethod === undefined) {
      try {
        const d = await deriveIndividualTxnAmount(ctx, {
          componentId: comp.id,
          employmentId: emp.employmentId,
          companyId: emp.companyId,
          payPeriod,
          quantity,
          unit: inputUnit,
          // 34062f81 — priced exactly as the entry form saves it: calendar_days follows the row's own date.
          effectiveDate: txnDate,
          dailyRates,
          ...(profileEntry ? { profileDailyRate: profileEntry } : {}),
        });
        if (d.derived) {
          amount = d.amount;
          amountBefore = d.amountBefore;
          unit = d.inputUnit ?? inputUnit;
          pricedByProfile = d.profileDailyRate != null;
        }
      } catch (e) {
        const { reason, detail } = txnImportReason(e);
        push(fail(base, reason, detail));
        continue;
      }
    }
    if (calculationMethod !== 'formula' && !priceWithTotal && !(amount > 0)) {
      push(fail(base, typed == null && comp.rule == null ? 'amountInvalid' : 'amountNotPositive', { value: directDaily ? quantityRaw : rec.amount ?? '' }));
      continue;
    }

    // 0db616f3 — the run this line is FOR, and the file is the only thing allowed to say so. The same
    // vocabulary as the Fixed Transaction template's `Payroll Cycle` column, so an operator who has used
    // one has used both. Blank means 'regular', which is byte-identical to what every import did before.
    const cycleRaw = (rec.payroll_cycle ?? '').trim().toLowerCase();
    if (cycleRaw !== '' && !(FIXED_TRANSACTION_CYCLES as readonly string[]).includes(cycleRaw)) {
      push(fail(base, 'cycleUnknown', { value: rec.payroll_cycle ?? '' }));
      continue;
    }
    let targetCycle = (cycleRaw === '' ? 'regular' : cycleRaw) as FixedTransactionCycle;
    let intendedCycleId: string | null = null;
    if(rec.__method){
      const named=(rec.__configured_cycle??'').trim().toLowerCase();
      const matching=cycles.filter(c=>c.companyId===emp.companyId&&(!named||[c.code,c.name,c.id].some(v=>v?.toLowerCase()===named)));
      if(matching.length!==1){push(fail(base,matching.length?'cycleAmbiguous':'cycleUnknown',{value:rec.__configured_cycle??''}));continue;}
      intendedCycleId=matching[0].id;targetCycle=matching[0].runType as FixedTransactionCycle;
    }

    stage.push({
      rowNum,
      base: { ...base, payItem: comp.name, amount: calculationMethod === 'formula' || priceWithTotal ? '' : amount.toFixed(2),
        ...(explicitDaily && unit && enteredValue != null ? {inputType:unit,inputValue:enteredValue} : {}),
        ...(calculationMethod ? { inputType: unit!, inputValue: calculationMethod === 'formula' ? quantity! : amount, calculationMethod } : {}) },
      failure: null,
      displayCategory: comp.displayCategory,
      cycleStated: cycleRaw !== '',
      amountBefore,
      r: {
        employmentId: emp.employmentId,
        companyId: emp.companyId,
        departmentId: emp.departmentId,
        componentId: comp.id,
        kind,
        txnDate,
        payPeriod,
        amount,
        quantity,
        unit,
        notes: (rec.notes ?? '').trim() || comp.name,
        targetCycle,
        sourceRef: fileRowRef(digest, rowNum),
        intendedCycleId, method:rec.__method,
        ...(calculationMethod ? { calculationMethod } : {}),
        ...(explicitDaily ? {explicitDailyInput: typedUnit, explicitDailyRuleHash: createHash('sha256').update(JSON.stringify(comp.rule ?? null)).digest('hex')} : {}),
        ...(pricedByProfile ? { profileDailyRate: true as const } : {}),
      },
    });
  }

  // ── THE TARGETING AND DUPLICATE PASS. Everything below needs the whole file, so none of it could run
  //    in the loop above. Two reads for the file, not two per row. ──
  const staged = stage.filter((s) => s.r != null);
  const periods = [...new Set(staged.map((s) => s.r!.payPeriod))];
  const companyIds = [...new Set(staged.map((s) => s.r!.companyId))];
  // `listBatches` is the same read the Add form's page makes, so a file and the form resolve against the
  // same set of runs. Both projections used below (`runType`, `status`) come from it.
  const allBatches = periods.length > 0 && companyIds.length > 0 ? await listBatches(ctx, companyIds, periods) : [];
  const ledger = await loadLedgerRows(ctx, [...new Set(staged.map((s) => s.r!.employmentId))]);

  const onFileKeys = new Map(ledger.map((l) => [dupKey(l), l] as const));
  const dailyKey = (r:{txnDate:string;quantity:string|number|null;unit:string|null}, key:string) => [key,r.txnDate,r.quantity==null?'':Number(r.quantity).toFixed(2),r.unit??''].join('|');
  const onFileDailyKeys=new Set(ledger.map(l=>dailyKey(l,dupKey(l))));
  // 6e53dd5f — the saved rows by their dated and undated keys, for One Total for the Month rows (see datedKey).
  const onFileDated = new Map<string, LedgerRow[]>(), onFileUndated = new Map<string, LedgerRow[]>();
  for (const l of ledger) { pushTo(onFileDated, datedKey(l), l); pushTo(onFileUndated, undatedKey(l), l); }
  // 7b5b1665 — THE LEGACY EXCEPTION. A Formula Builder row saved by an older import has no method: payroll feeds its
  // stored amount to the formula as {#Input}, so "105.40" pays the formula of 105.40 (the Edit screen shows it as
  // Qty). A new row of the same item, employee, run and value — as Amount or as Qty — would pay on top of it, so it
  // is refused until HR corrects the earlier transaction. Keyed on the value only, deliberately: the old row never
  // recorded which type it meant.
  const builderIds = new Set([...cat.componentByCode.values()].filter((c) => c.rule?.kind === 'formula_builder').map((c) => c.id));
  const legacyKey = (p: { batchId: string | null; companyId: string | null; payPeriod: string | null; employmentId: string; componentId: string | null }, value: string) =>
    [runKey(p), p.employmentId, p.componentId ?? '', value].join('|');
  const legacyRows = new Map(ledger.filter((l) => l.calculationMethod == null && l.componentId != null && builderIds.has(l.componentId))
    .map((l) => [legacyKey(l, Number(l.amount).toFixed(2)), l] as const));
  // The run each staged row lands on, decided exactly once and shared by pricing and the verdict below.
  const targetsOf = (r: Omit<ResolvedIndividual, 'targetBatchId'>) => allBatches.filter(
    (b) =>
      b.companyId === r.companyId &&
      b.payPeriod === r.payPeriod &&
      b.runType === r.targetCycle &&
      (!r.intendedCycleId || b.payrollCycleId === r.intendedCycleId || b.payrollCycleId == null && cycles.filter(c=>c.companyId===r.companyId&&c.runType===r.targetCycle).length===1) &&
      (b.status === 'draft' || b.status === 'processed') &&
      // Read defensively, exactly as app/payroll/transactions/individual/page.tsx does: `listBatches`
      // does not project `scope` today, so this reads undefined and every run is treated as
      // whole-company — which is precisely how the Add form behaves. `createIndividualTxnsBulk`
      // re-checks scope membership authoritatively and refuses with EmploymentNotInBatchScopeError,
      // surfaced as `employeeNotInScope`. If the projection ever grows the column this starts
      // narrowing correctly with no further change.
      batchScopeIncludes((b as { scope?: BatchScopeShape }).scope ?? null, r),
  );
  // 7b5b1665 — PRICE THE FORMULA ROWS WITH THE ENTRY PRICING OWNER (priceIndividualTxnInputTx), against the run and
  // cycle the row will be written to, so the preview shows the figure Add new transaction and the confirm writer
  // produce. Also prices what an earlier method-less row pays now, for its refusal. Short transactions of at most
  // PRICE_CHUNK rows, a savepoint per row so one refusal never aborts the rest; reads only.
  type PriceInput = Parameters<typeof priceIndividualTxnInputTx>[2];
  const priceJobs: { key: string; input: PriceInput }[] = [];
  for (const s of stage) {
    const r = s.r;
    if (!r?.calculationMethod) continue;
    const targets = targetsOf(r);
    if (targets.length > 1) continue;
    const at = { companyId: r.companyId, employmentId: r.employmentId, componentId: r.componentId, payPeriod: r.payPeriod, txnDate: r.txnDate,
      cycleId: r.intendedCycleId ?? null, batchId: targets[0]?.id ?? null };
    if (r.calculationMethod === 'formula') {
      priceJobs.push({ key: `row:${s.rowNum}`, input: { ...at, quantity: r.quantity, unit: r.unit, amount: 0, method: 'formula' } });
    }
    const legacy = builderIds.has(r.componentId)
      ? legacyRows.get(legacyKey({ ...r, batchId: targets[0]?.id ?? null }, entryValueOf(r))) : undefined;
    if (legacy) {
      priceJobs.push({ key: `legacy:${s.rowNum}`, input: { ...at, txnDate: legacy.txnDate, quantity: Number(legacy.amount), unit: 'qty', amount: 0, method: 'formula' } });
    }
  }
  const prices = new Map<string, number | { reason: string; detail?: Record<string, string | number> }>();
  for (let i = 0; i < priceJobs.length; i += PRICE_CHUNK) {
    await withTenant(ctx, async (tx) => {
      for (const job of priceJobs.slice(i, i + PRICE_CHUNK)) {
        try {
          prices.set(job.key, (await tx.transaction((sp) => priceIndividualTxnInputTx(sp, ctx, { ...job.input, exceptTxnIds }))).amount);
        } catch (e) {
          prices.set(job.key, txnImportReason(e));
        }
      }
    });
  }
  // db45b286 — PRICE THE ROWS WHOSE PAY ITEM READS AN ORP TOTAL, for the run and cycle each will be written to. The totals
  // are read once for each month, run and cycle in the file, for all of its employees; each row is then priced by the same
  // owner as every other calculating row. They count what is entered now, and not the other rows of this file.
  const withTotals = new Map<string, { s: Stage; r: NonNullable<Stage['r']>; batchId: string | null }[]>();
  for (const s of stage) {
    const r = s.r;
    if (!r || r.calculationMethod || !totalItems.has(r.componentId)) continue;
    const targets = targetsOf(r);
    if (r.method && targets.length > 1) continue; // refused below as ambiguous
    const batchId = targets[0]?.id ?? null;
    pushTo(withTotals, [r.companyId, r.payPeriod, batchId ?? '', r.intendedCycleId ?? ''].join('|'), { s, r, batchId });
  }
  for (const group of withTotals.values()) {
    const { r: first, batchId } = group[0];
    const at = { companyId: first.companyId, payPeriod: first.payPeriod, batchId, cycleId: first.intendedCycleId ?? null, exceptTxnIds };
    const orpTotals = await withTenant(ctx, (tx) => preloadOrpTotalsTx(tx, ctx, { ...at, rows: group.map(({ r }) => ({ componentId: r.componentId, employmentId: r.employmentId, date: r.txnDate })) }));
    for (const { s, r } of group) {
      try {
        const d = await deriveIndividualTxnAmount(ctx, { ...at, componentId: r.componentId, employmentId: r.employmentId, quantity: r.quantity, unit: r.unit, effectiveDate: r.txnDate, orpTotals });
        if (!d.derived || !(d.amount > 0)) throw new AmountNotPositiveError(d.derived ? d.amount : 0);
        r.amount = d.amount;
        s.amountBefore = d.amountBefore;
        s.base.amount = d.amount.toFixed(2);
      } catch (e) {
        const { reason, detail } = txnImportReason(e);
        s.failure = fail(s.base, reason, detail);
        s.r = null;
      }
    }
  }
  // (employment, date, component, source_ref) — the exact key of `payroll_individual_txn_source_ref_uq`.
  // Checking it here rather than letting the index raise 23505 is what keeps the preview honest.
  const onFileRefs = new Set(
    ledger
      .filter((l) => l.sourceRef != null)
      .map((l) => [l.employmentId, l.txnDate, l.componentId ?? '', l.source ?? '', l.sourceRef].join('|')),
  );
  const seenInFile = new Map<string, number>();

  for (const s of stage) {
    if (s.failure) {
      rows.push(s.failure);
      continue;
    }
    const r = s.r!;
    // The run of the resolved cycle, if it is writable and covers this employee — see `batchScopeIncludes`.
    const targets = targetsOf(r);
    if(r.method&&targets.length>1){rows.push(fail(s.base,'runAmbiguous'));continue;}
    const target=targets[0];
    if(r.method&&!target&&allBatches.some(b=>b.companyId===r.companyId&&b.payPeriod===r.payPeriod&&b.runType===r.targetCycle&&(!b.payrollCycleId||b.payrollCycleId===r.intendedCycleId)&&b.status==='closed')){rows.push(fail(s.base,'runNotWritable'));continue;}
    // A NAMED CYCLE WITH NO RUN IS A REFUSAL, NOT A FALLBACK. Falling back to period-keyed would rebuild
    // the exact defect this item is about: a row that names no cycle is collected by the month's REGULAR
    // run at attach-on-generate (core/payroll.ts), so a row saying "bonus" would be paid by the salary run
    // — which is what January did. c11e81aa lets a non-regular run collect rows naming ITS OWN cycle, which
    // does not soften this: with no such run there is nothing to collect the row at all.
    if (!r.method && !target && s.cycleStated && r.targetCycle !== 'regular') {
      rows.push(fail(s.base, 'runMissingForCycle', { cycle: r.targetCycle, period: r.payPeriod }));
      continue;
    }
    if (r.calculationMethod === 'formula') {
      const priced = prices.get(`row:${s.rowNum}`);
      if (typeof priced !== 'number') {
        rows.push(fail(s.base, priced?.reason ?? 'derivedAmountUnavailable', priced?.detail));
        continue;
      }
      r.amount = priced;
      s.base.amount = priced.toFixed(2);
    }
    const value = entryValueOf(r);
    if (r.calculationMethod && builderIds.has(r.componentId) && legacyRows.has(legacyKey({ ...r, batchId: target?.id ?? null }, value))) {
      const pays = prices.get(`legacy:${s.rowNum}`);
      rows.push(typeof pays === 'number'
        ? fail(s.base, 'legacyFormulaImport', { code: s.base.payItemCode, value, pays: pays.toFixed(2) })
        : fail(s.base, 'legacyFormulaImportUnpriced', { code: s.base.payItemCode, value }));
      continue;
    }
    const baseKey = dupKey({
      batchId: target?.id ?? null,
      companyId: r.companyId,
      payPeriod: r.payPeriod,
      employmentId: r.employmentId,
      componentId: r.componentId,
      calculationMethod: r.calculationMethod ?? null,
      amount: r.amount,
      quantity: r.quantity,
    });
    const keyed = { ...r, batchId: target?.id ?? null, calculationMethod: r.calculationMethod ?? null };
    const dated = r.method === 'monthly';
    // In the file every dated row names its cycle, so an unattached row's cycle is part of its in-file key.
    const key = r.method === 'daily' ? dailyKey(r, baseKey) : dated ? [datedKey(keyed), target ? '' : r.intendedCycleId ?? ''].join('|') : baseKey;
    // 80728604 — an amount the SYSTEM worked out has one more value on a saved row: what the same calculation was saved as
    // before the Pay Item's Rounding was applied once. An open run keeps such rows until it is processed again, and the same
    // file must still find them or the employee is paid twice. Everything else of the key stays as it is, the quantity and
    // its unit are compared even by the older template (undatedKey), and an amount a person typed has no second value.
    const before = s.amountBefore !== undefined && s.amountBefore.toFixed(2) !== r.amount.toFixed(2) ? { ...keyed, amount: s.amountBefore } : null;
    const asNow = r.method === 'daily' ? onFileDailyKeys.has(key)
      : dated ? onFileDated.get(datedKey(keyed))?.find((l) => sameCycle(l, r)) : onFileKeys.get(key);
    const onFile = asNow || (before && (r.method === 'daily' ? onFileDailyKeys.has(dailyKey(r, dupKey(before)))
      : dated ? onFileDated.get(datedKey(before))?.find((l) => sameCycle(l, r)) : onFileUndated.get(undatedKey(before))?.[0]));
    // A refusal names the amount that is on the saved row.
    const savedAmount = before && !asNow ? before.amount : r.amount;
    if (onFile && dated) {
      // 6e53dd5f — every field matches a saved transaction, the Effective Date included.
      rows.push(fail(s.base, 'duplicateInRunDated', { code: s.base.payItemCode, ...enteredOf({ ...r, amount: savedAmount }), date: r.txnDate }));
      continue;
    }
    if (onFile) {
      // 7b5b1665 — a typed row names the type, the value and what the saved line pays.
      rows.push(r.calculationMethod && onFile !== true
        ? fail(s.base, 'duplicateInRunTyped', { code: s.base.payItemCode, type: entryType(onFile), value, pays: Number(onFile.amount).toFixed(2) })
        : fail(s.base, 'duplicateInRun', { code: s.base.payItemCode, amount: savedAmount.toFixed(2) }));
      continue;
    }
    const refKey = [r.employmentId, r.txnDate, r.componentId, 'import', r.sourceRef].join('|');
    if (onFileRefs.has(refKey)) {
      rows.push(fail(s.base, 'duplicateImported', { code: s.base.payItemCode, amount: r.amount.toFixed(2) }));
      continue;
    }
    const earlier = seenInFile.get(key);
    if (earlier != null && dated) {
      rows.push(fail(s.base, 'duplicateInFileDated', { row: earlier, code: s.base.payItemCode }));
      continue;
    }
    if (earlier != null) {
      rows.push(r.calculationMethod
        ? fail(s.base, 'duplicateInFileTyped', { row: earlier, code: s.base.payItemCode, type: entryType(r), value })
        : fail(s.base, 'duplicateInFile', { row: earlier, code: s.base.payItemCode }));
      continue;
    }
    seenInFile.set(key, s.rowNum);

    // ── WARNINGS. These do NOT stop the write; they break the SILENCE that let January happen twice. ──
    const warnings: { reason: string; detail?: Record<string, string | number> }[] = [];
    const enteredName=records[s.rowNum-2]?.employee_name;
    const canonicalEmployee=cat.employeeByCode.get(s.base.employeeId.trim().toUpperCase());
    if(r.method&&enteredName&&canonicalEmployee&&canonicalEmployee!=='ambiguous'&&enteredName.trim().toLocaleLowerCase()!==canonicalEmployee.name.trim().toLocaleLowerCase())warnings.push({reason:'employeeNameMismatch'});
    // 6e53dd5f — the old safeguard as a warning: a SAVED transaction matches everything but the Effective Date. Rows of
    // the same file are ordinary day-by-day entry and are never compared for it. The earliest such date is named.
    if (dated) {
      const sameValue = [keyed, ...(before ? [before] : [])].flatMap((k) => onFileUndated.get(undatedKey(k)) ?? []);
      const other = sameValue.filter((l) => l.txnDate !== r.txnDate && sameCycle(l, r))
        .sort((a, b) => a.txnDate.localeCompare(b.txnDate))[0];
      if (other) warnings.push({ reason: 'sameValueOtherDate', detail: { code: s.base.payItemCode, ...enteredOf({ ...r, amount: other.amount }), date: other.txnDate } });
    }
    // The run has already produced payslips. Refusing here was considered and rejected: 5c65367d's
    // approved behaviour is that an imported row lands exactly as a typed one does and marks the run for
    // recalculation (the service's own `markBatchNeedsRecalc`), and test/payroll-txn-import.test.ts pins
    // it. What was missing was any acknowledgement AT ALL — the operator saw a clean "12 imported" over a
    // run that had already been paid, decided nothing had happened, and uploaded the file again.
    if (target?.status === 'processed') {
      warnings.push({ reason: 'runAlreadyProcessed', detail: { period: r.payPeriod } });
    }
    // A bonus-coded line heading for the regular run in a month that HAS a writable bonus run. Exactly
    // January's shape, and the reason it is a warning rather than a refusal is that paying a bonus inside
    // the salary run is completely ordinary — only the operator knows which they meant.
    if (
      !s.cycleStated &&
      s.displayCategory === 'bonus' &&
      r.targetCycle === 'regular' &&
      allBatches.some(
        (b) =>
          b.companyId === r.companyId &&
          b.payPeriod === r.payPeriod &&
          b.runType === 'bonus' &&
          (b.status === 'draft' || b.status === 'processed'),
      )
    ) {
      warnings.push({ reason: 'bonusRunExists', detail: { code: s.base.payItemCode } });
    }

    rows.push({ ...s.base, ok: true, reason: '', ...(warnings.length > 0 ? { warnings } : {}) });
    resolved.set(s.rowNum, { ...r, targetBatchId: target?.id ?? null });
  }

  const valid = rows.filter((x) => x.ok).length;
  const warned = rows.filter((x) => (x.warnings?.length ?? 0) > 0).length;
  return {
    preview: { kind: 'individual', total: rows.length, valid, invalid: rows.length - valid, warned, rows },
    resolved,
  };
}

/** Dry run: the verdicts only. Writes nothing, appends no event — a preview is a read. */
export async function validateTxnImport(
  ctx: SessionContext,
  p: { kind: TxnImportKind; scopeIds: string[]; records: TxnImportRecord[] },
): Promise<TxnImportPreview> {
  return (await analyzeTxnImport(ctx, p)).preview;
}

export async function planFixedTxnImport(ctx: SessionContext, p: { scopeIds: string[]; records: TxnImportRecord[] }) {
  const analysis = await analyzeTxnImport(ctx, { ...p, kind: 'fixed' });
  if (analysis.kind !== 'fixed') throw new Error('Expected Fixed Transaction import');
  return analysis;
}

export function writeFixedTxnImportRow(ctx: SessionContext, row: ResolvedFixed, tx?: Tx) {
  if (row.correction) {
    return updateEmploymentPayComponent(ctx, {
      ...row,
      id: row.correction.id,
      expectedStartDate: row.correction.previousStartDate,
    }, tx);
  }
  return addFixedTransaction(ctx, { ...row, rejectOverlap: true }, tx);
}

/**
 * Write the valid rows, one at a time, THROUGH THE LIVE SERVICES.
 *
 * RE-ANALYSED SERVER-SIDE rather than trusting whatever the client believed: the commit writes from its
 * own answer, so a tampered preview cannot widen what gets written.
 *
 * Every row is its own service call and therefore its own transaction. That is the shape the approved
 * plan describes — valid rows land, failures are reported — and it is why `written` is always exactly
 * what happened rather than an intention.
 *
 * On Individual Transaction the service's own `markBatchNeedsRecalc` fires when a row lands on a
 * PROCESSED run, which is what satisfies the request's "must not automatically mark newly imported
 * transactions as Processed". It is free precisely because the write goes through the service.
 */
export async function commitTxnImport(
  ctx: SessionContext,
  p: { kind: TxnImportKind; scopeIds: string[]; records: TxnImportRecord[] },
): Promise<TxnImportResult> {
  const analysis = await analyzeTxnImport(ctx, p);
  const failed: TxnImportRow[] = [];
  const recalcBatchIds = new Set<string>();
  let written = 0;

  const byRow = new Map(analysis.preview.rows.map((r) => [r.rowNum, r]));

  if (analysis.kind === 'fixed') {
    for (const [rowNum, r] of analysis.resolved) {
      try {
        await writeFixedTxnImportRow(ctx, r);
        written += 1;
      } catch (e) {
        const { reason, detail } = txnImportReason(e);
        failed.push({ ...(byRow.get(rowNum) as TxnImportRow), ok: false, reason, detail });
      }
    }
  } else {
    // 0db616f3 — THE TARGET RUN IS THE PREVIEW'S ANSWER, not a second one worked out here. It used to be
    // re-derived at this point with `runType === 'regular'` hardcoded, which meant the screen could never
    // show the operator which run their file was about to land on — and it always said 'regular' anyway.
    // Deciding it once, in `analyzeIndividual`, is what lets the preview refuse a cycle that has no run
    // and warn about a run that has already been paid.
    const touchedBatchIds = new Set<string>();
    // db45b286 — the rows were priced before any of them existed, so an ORP total does not count the ones already written.
    const exceptTxnIds: string[] = [];

    for (const [rowNum, r] of analysis.resolved) {
      try {
        const saved = await createIndividualTxnsBulk(ctx, {
          exceptTxnIds,
          ...(r.targetBatchId ? { batchId: r.targetBatchId } : { companyId: r.companyId, payPeriod: r.payPeriod }),
          employmentIds: [r.employmentId],
          rows: [
            {
              kind: r.kind,
              componentId: r.componentId,
              txnDate: r.txnDate,
              amount: r.amount,
              quantity: r.quantity,
              unit: r.unit,
              notes: r.notes,
              // 7b5b1665 — the Input Type the file gave, as Confirm Import writes it.
              ...(r.calculationMethod ? { calculationMethod: r.calculationMethod } : {}),
              // 4e403268 — provenance. An imported row is not hand-keyed, and saying so is the whole
              // reason the column exists.
              source: 'import',
              // 0db616f3 — and WHICH upload it came from. This used to be null, with a note saying a
              // spreadsheet has no stable record id so a re-upload legitimately posts the rows again.
              // The January double import is what that note cost: `source_ref` was NULL on all 24 rows,
              // so nothing in the database could tell that the same file had arrived twice. The ref is
              // the file's digest plus this row's position in it, and it arms the 0432 uniqueness index
              // (partial on source_ref IS NOT NULL) as the backstop under the pre-flight check.
              sourceRef: r.sourceRef,
            },
          ],
        });
        exceptTxnIds.push(...saved.ids);
        written += 1;
        if (r.targetBatchId) touchedBatchIds.add(r.targetBatchId);
      } catch (e) {
        const { reason, detail } = txnImportReason(e);
        failed.push({ ...(byRow.get(rowNum) as TxnImportRow), ok: false, reason, detail });
      }
    }
    // Which runs this import made stale, read from the RUNS themselves rather than inferred from what was
    // written — the service marked them inside its own transaction, so this reports the fact. Only runs
    // that actually RECEIVED a row are asked, and it is the row's own target run rather than "the
    // month's regular run", so a bonus-run import reports the bonus run.
    for (const batchId of touchedBatchIds) {
      const impact = await batchEditImpact(ctx, { batchId });
      if (impact?.needsRecalcAt != null) recalcBatchIds.add(batchId);
    }
  }

  return { kind: analysis.kind, written, failed, recalcBatchIds: [...recalcBatchIds] };
}
