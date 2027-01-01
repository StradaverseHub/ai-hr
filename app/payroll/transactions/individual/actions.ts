'use server';

import { publicErrorMessage } from '@/lib/public-error';
import { revalidatePath } from 'next/cache';
import { getTranslations } from 'next-intl/server';
import { scopedAdmin } from '@/lib/scope';
import { BatchNotDraftError, PayrollPermissionDeniedError, batchEditImpact } from '@/core/payroll';
import { listIndividualTxnsAcross, listUnattachedTxnSummary } from '@/core/payroll-view';
import { buildTxnPanel, type TxnPanel } from './existing-context';
import {attendanceDeductionLines,previewIndividualTxnInput,PayComponentCompanyError,submissionsOfTxns} from '@/packs/payroll/service';
import {
  deriveIndividualTxnAmount,
  employeeDailyRateBasis,
  EmployeeDailyRateUnavailableError,
  PayItemReadsSavedFormulaError,
  preloadEmployeeDailyRates,
  preloadOrpTotals,
  TxnEffectiveDateInvalidError,
  TxnQuantityRequiredError,
  profileDailyRateDate,
  type EmployeeDailyRateFact,
  type IndividualTxnEntryStyle,
} from '@/core/pay-components';
import type { OrpTotalsReader } from '@/core/payroll-orp-totals';
import { PayRuleEvalError, PayRuleOneOffOnlyError } from '@/core/pay-rule';
import {PayFormulaError,PayFormulaAfterLeavingDateError} from '@/lib/pay-formula-model';
import {
  createIndividualTxnsBulk,
  getIndividualTxn,
  updateIndividualTxn,
  deleteIndividualTxn,
  InvalidTxnDateError,
  TxnAfterLeavingDateError,
  TxnNotFoundError,
  AmountNotPositiveError,
  CompanyMismatchError,
  ComponentRequiredError,
  EmploymentNotActiveInPeriodError,
  EmploymentNotInBatchScopeError,
  EmptyEmployeeSelectionError,
  DuplicateTxnRowError,
  InvalidTxnComponentError,
  InvalidTxnCycleError,
  InvalidTxnKindError,
  InvalidTxnUnitError,
  InvalidPayPeriodError,
  MissingTxnTargetError,
  isPayPeriod,
  type IndividualTxnDetail,
} from '@/core/payroll-individual-txn';
import { PayrollExclusionCoversPeriodError } from '@/core/payroll-exclusion';
import { monthRange } from '@/lib/roster-month';
import { AttendanceLineReadOnlyError } from '@/lib/attendance-deduction';

/** 7fbcc1e0 — the last day of a validated 'YYYY-MM' pay month: the date a line with no Effective Date yet reads the
 *  employee's daily rate on (the pricing owner's own default), and the date the day-by-day strip names the rate on. */
const periodEndOf = (period: string): string => monthRange(period).to;

/**
 * 44129979 — the server half of the redesigned Individual Transaction screen.
 *
 * Every action here returns a PLAIN RESULT rather than redirecting. The screen is one page with an
 * employee list on the left and that employee's transactions on the right, and the request was explicit
 * that saving, editing or deleting must refresh the listing "without reloading the entire page" — a
 * redirect would throw away the operator's place in the list, their filters, and the form they are
 * halfway through. The previous shape (redirect back with ?error=) belonged to a wizard that had nowhere
 * to put an inline error.
 *
 * Scope fencing is the same rule on every one of them: `scopedAdmin` gives the companies this admin may
 * act in, and a row or a target outside that set reads as "not found" / "out of scope" — never as a
 * cross-company read or write. RLS isolates TENANTS; company scope is an application concern, so it is
 * enforced here rather than assumed.
 */

/** ad6ed930 — the employee's last day (ISO) carried by either named after-leaving refusal, else null. */
const leftOnOf = (e: unknown): string | null =>
  e instanceof TxnAfterLeavingDateError || e instanceof PayFormulaAfterLeavingDateError ? e.leftOn : null;

/** ICU values for the key `txnErrorKey` returns, when it takes any. The ISO date crosses raw; the screen formats it. */
const txnErrorValues = (e: unknown): { errorValues?: Record<string, string> } => {
  const leftOn = leftOnOf(e);
  // Board 6c833a14 — the month the employee is excluded from payroll in.
  if (e instanceof PayrollExclusionCoversPeriodError) return { errorValues: { period: e.period } };
  // 7fbcc1e0 — whose entry it is and the date the daily rate was read on (the screen formats the date).
  if (e instanceof EmployeeDailyRateUnavailableError) return { errorValues: { employee: e.employeeName, date: e.date } };
  // The ongoing items, worked out by a saved formula, that the amount reads.
  if (e instanceof PayItemReadsSavedFormulaError) return { errorValues: { items: e.items.join(', ') } };
  return leftOn ? { errorValues: { leftOn } } : {};
};

/** Map a typed individual-transaction error to a friendly key the client resolves against its catalog. */
const txnErrorKey = (e: unknown): string =>
  // 4b909202 — the only action on this screen that asks for a payroll permission is the add-to-run
  // below, and on a PROCESSED run it asks for the same one the Reprocess screen does. Refusing with
  // the generic key would tell the operator the transaction was wrong; it was not, their authority was.
  e instanceof PayrollPermissionDeniedError
    ? 'addToRunDenied'
    : e instanceof AttendanceLineReadOnlyError
    ? 'attendanceLineReadOnly'
    : // r255 — the run's month does not cover this person at all, so widening it would mark them for a
      // reprocess no screen can perform. Its own key: "you may not" and "this cannot help you" are two
      // different things to be told, and only one of them is about authority.
      e instanceof EmploymentNotActiveInPeriodError
      ? 'addToRunNotEmployed'
      : e instanceof PayrollExclusionCoversPeriodError
      ? 'excludedFromPayroll'
      : e instanceof InvalidTxnDateError || e instanceof TxnEffectiveDateInvalidError
    ? 'invalidEffectiveDate'
    : // ad6ed930 — a date after the employee's last day, from the save's own guard or from the formula
      // runtime. Before the generic PayFormulaError branch below, which would blame the Pay Item's set-up.
      leftOnOf(e) != null
      ? 'txnAfterLeavingDate'
    : // 7fbcc1e0 — a Pay Item priced at the employee's own daily rate, for someone not paid by the day or with no
      // daily rate saved for the date. Refused by name, before anything is saved.
      e instanceof EmployeeDailyRateUnavailableError
      ? e.reason === 'not_daily'
        ? 'dailyRateNotDaily'
        : 'dailyRateMissing'
    : // The amount reads an ongoing item that a saved formula works out. Before the general branch below, which would
      // send HR to the Pay Item's set-up, and the set-up is right: the amount is entered instead.
      e instanceof PayItemReadsSavedFormulaError
      ? 'readsSavedFormula'
    : // 2da9937a — a pay item that works its amount out from a keyed quantity, saved without one. Two keys
      // rather than one interpolated sentence: the screen resolves an error key with no values, and the
      // operator needs to be told WHICH box, not that a box is missing.
      e instanceof TxnQuantityRequiredError
      ? e.unit === 'hours'
        ? 'quantityRequiredHours'
        : 'quantityRequiredDays'
      : // A corrupted stored rule resolved to a non-finite figure. Fail closed and say so — writing the
        // typed amount instead would pay a number the configured item did not produce.
        e instanceof PayRuleEvalError || e instanceof PayFormulaError || e instanceof PayRuleOneOffOnlyError
        ? 'derivedAmountUnavailable'
        : e instanceof AmountNotPositiveError
          ? 'amountNotPositive'
          : e instanceof CompanyMismatchError
        ? 'companyMismatch'
        : e instanceof EmploymentNotInBatchScopeError
          ? 'employeeNotInScope'
          : e instanceof EmptyEmployeeSelectionError
            ? 'noEmployeesSelected'
            : e instanceof DuplicateTxnRowError
              ? 'duplicateRow'
              : e instanceof ComponentRequiredError
                ? 'componentRequired'
                : e instanceof InvalidTxnComponentError || e instanceof PayComponentCompanyError
                  ? 'componentInvalid'
                  : // c11e81aa — the chosen Pay Cycle is unknown, archived, another company's, or
                    // disagrees with the run the row is already on. One key: what the operator has to do
                    // is the same in all four cases — pick a cycle this entry can actually be paid under.
                    e instanceof InvalidTxnCycleError
                    ? 'cycleInvalid'
                    : e instanceof InvalidTxnKindError || e instanceof InvalidTxnUnitError
                    ? 'rowIncomplete'
                    : e instanceof InvalidPayPeriodError || e instanceof MissingTxnTargetError
                      ? 'periodInvalid'
                      : e instanceof TxnNotFoundError
                        ? 'txnNotFound'
                        : e instanceof BatchNotDraftError
                          ? 'notDraft'
                          : publicErrorMessage(e);

/**
 * r256 — THE ONE QUESTION THE SCREEN ASKS, as data.
 *
 * The reporter rejected r255's two steps — a refusal that read like a rejection, then a separate "Add
 * {employee} to this run" button — and asked to be asked once, with Continue and Cancel. This is what the
 * prompt is built from, and every field is a FACT the service produced rather than a sentence: the
 * employee's own name, the run's ISO month, the scope token and whether the run is already processed. The
 * screen turns them into a question in the operator's own locale; nothing here is ever English prose.
 *
 * The pair of ids comes off the thrown error, so a Continue cannot widen a run the service did not
 * actually refuse — and the ids are re-fenced to the caller's companies and re-guarded by the service on
 * the confirmed save regardless.
 */
export type TxnScopeConfirm = {
  batchId: string;
  employmentId: string;
  /** The excluded employee, as the operator knows them. */
  employee: string;
  /** The run's pay month, 'YYYY-MM'. Crosses raw; the catalogue interpolates it verbatim. */
  period: string;
  /** Which kind of scope excludes them — the ICU select token, never a translated word. */
  scope: string;
  /** True when Continue also marks a reprocessing, which is the half the prompt must not leave unsaid. */
  processed: boolean;
};

/**
 * 4b909202 — TURN A THROWN SERVICE ERROR INTO THE SCREEN'S FAILURE.
 *
 * One place, so the two create paths and the edit/delete paths cannot drift on how a refusal reads. The
 * scope refusal is the only one that carries values (and the only one that carries an offer); everything
 * else resolves exactly as it did, through the same `txnErrorKey` chain and with no values at all.
 *
 * r255 — AND THE OFFER IS ONLY MADE WHEN IT LEADS SOMEWHERE. `detail.canAddToRun` is the SERVICE's own
 * answer to "would widening this run actually help?" — false when the run's month does not cover this
 * employment at all, in which case adding them would mark a processed run for a reprocess that no screen
 * can perform. The same flag chooses the tail of the sentence, so the copy and the way forward agree.
 *
 * r256 — AND WHAT IT NOW PRODUCES IS A QUESTION, NOT A DEAD END. When `canAddToRun` is true the failure
 * carries `confirmAddToRun`, and the screen renders the ONE prompt (Continue / Cancel) instead of an
 * error; Continue re-submits the same save confirmed, and the service does the widening, the insert and
 * the mark in one transaction. When it is FALSE nothing is attached and the operator reads the refusal —
 * the `canAdd` branch of the same message, which says the run's month does not cover this person and to
 * use a different run. That is the r255 guard, unchanged and deliberately so: Continue on a leaver marks
 * a recalculation no screen can complete.
 *
 * `error` and `errorValues` are set either way. A consumer that cannot render a prompt (the `?error=`
 * banner, a future caller) still gets a complete sentence rather than silence.
 */
function txnFailure(e: unknown, target?: { processed: boolean }): Extract<TxnActionResult, { ok: false }> {
  if (e instanceof EmploymentNotInBatchScopeError) {
    const canAdd = e.detail.canAddToRun;
    return {
      ok: false,
      error: 'employeeNotInScope',
      errorValues: {
        employee: e.detail.employeeName,
        period: e.detail.payPeriod,
        scope: e.detail.reason,
        canAdd: canAdd ? 'yes' : 'no',
      },
      ...(canAdd
        ? {
            confirmAddToRun: {
              batchId: e.batchId,
              employmentId: e.employmentId,
              employee: e.detail.employeeName,
              period: e.detail.payPeriod,
              scope: e.detail.reason,
              processed: target?.processed ?? false,
            },
          }
        : {}),
    };
  }
  return { ok: false, error: txnErrorKey(e), ...txnErrorValues(e) };
}

export type TxnActionResult =
  | {
      ok: true;
      id?: string;
      /**
       * 49e7e0a2 — the PROCESSED run this write just made stale, or undefined when nothing became stale
       * (an unattached row, or a draft run, which recalculates by being generated).
       *
       * The screen uses it to link the operator straight to that run's selective reprocess. It is the
       * ACTION's report of what it did, not a second derivation: the service marked the run inside the
       * same transaction as the write, so this is never set for a write that did not land.
       */
      recalcBatchId?: string;
      /**
       * r256 — this save also WIDENED the run onto its payee, because the operator answered Continue.
       * Reported so the confirmation's success message can say all three things that happened (added,
       * saved, and — with `recalcBatchId` — marked for reprocessing) rather than the bare "created" of a
       * save that widened nothing. It is the SERVICE's own answer: `widenedEmploymentIds`, non-empty only
       * when this transaction actually appended the employee to the run's scope.
       */
      addedToRun?: boolean;
    }
  | {
      ok: false;
      error: string;
      /**
       * 4b909202 — ICU values for `error`, when the key takes any. The screen resolves the key against
       * its OWN catalogue (the six locales), so what crosses this boundary is data — a person's name, an
       * ISO month, and a token — never a built sentence, which would be English in six languages.
       */
      errorValues?: Record<string, string>;
      /**
       * r256 — present only on a scope refusal the operator CAN resolve: the facts the one confirmation
       * prompt asks its question with. Absent when `canAddToRun` is false, which is how the screen knows
       * not to offer Continue.
       */
      confirmAddToRun?: TxnScopeConfirm;
    };

/**
 * 49e7e0a2 — what a save onto THIS run is about to make out of date, read on demand when the form
 * resolves a processed run as its target.
 *
 * The three downstream facts come from `batchDownstreamWarnings`, which is the derivation
 * `unlockClosedBatch` has used since 9bc442bc for the same question — deliberately shared rather than
 * re-implemented, so the warning before an edit and the warning before an unlock cannot disagree.
 *
 * Fenced to the caller's company scope; a run in a company this admin does not administer reads as absent.
 * Read-only: no write, no DomainEvent.
 */
export async function fetchBatchImpactAction(input: { batchId: string }): Promise<TxnBatchImpact | null> {
  const { s, scopeIds } = await scopedAdmin();
  if (!input.batchId) return null;
  const impact = await batchEditImpact(s, { batchId: input.batchId });
  if (!impact || !scopeIds.includes(impact.companyId)) return null;
  return {
    batchId: input.batchId,
    status: impact.status,
    payPeriod: impact.payPeriod,
    needsRecalc: impact.needsRecalcAt != null,
    recalcCount: impact.employmentIds.length,
    paymentDisbursed: impact.paymentDisbursed,
    statutoryFiled: impact.statutoryFiled,
    // r292 — the count the warning copy quotes is the FILED count, not every artefact recorded for the
    // month. The banner says "N statutory returns have already been filed"; quoting the wider number
    // beside a now-truthful flag would just relocate the lie one noun to the right.
    statutoryFiledCount: impact.statutoryFiledCount,
    statutoryReportCount: impact.statutoryReportCount,
  };
}

/** Plain-data projection of `batchEditImpact` for the client component (no Date, no service types). */
export type TxnBatchImpact = {
  batchId: string;
  /** 'processing': the background payroll job owns the run; its figures are not final yet. */
  status: 'draft' | 'processing' | 'processed' | 'closed';
  payPeriod: string;
  needsRecalc: boolean;
  recalcCount: number;
  paymentDisbursed: boolean;
  statutoryFiled: boolean;
  statutoryFiledCount: number;
  statutoryReportCount: number;
};

/** One transaction as the create/edit form submits it. `quantity`/`unit` are descriptive (the request's
 *  "Input Type" + "Quantity / Value"); `amount` is the figure that is actually paid. */
export type TxnFormInput = {
  employmentId: string;
  companyId: string;
  payPeriod: string;
  /** A resolved draft run for that (company, month), or '' to key the row against the month itself. */
  batchId: string;
  /**
   * c11e81aa — the CONFIGURED Pay Cycle the operator chose (payroll_cycle.id), or null when the company
   * has no cycle catalogue to choose from. Independent of `batchId`: when a run of that cycle's type
   * already exists the row attaches to it directly, and when none does the row is period-keyed and this
   * is what tells the eventual run it is theirs.
   */
  intendedCycleId: string | null;
  kind: string;
  componentId: string | null;
  txnDate: string;
  amount: number;
  quantity: number | null;
  unit: string | null;
  /** aac17dd0 — null (edit only) clears a stored method: an inline formula row moved from Amount back to Hours/Days. */
  calculationMethod?: 'amount' | 'formula' | null;
  notes: string | null;
};

/**
 * Every one-off transaction already recorded for ONE employee, itemised, plus the totals of exactly those
 * rows and any month whose money has already missed its payroll run.
 *
 * ON DEMAND, PER EMPLOYEE — which is the performance half of the request. The screen never loads every
 * employee's transactions; it loads the selected employee's, narrowed further to one month when a month
 * filter is set. `listIndividualTxnsAcross` is the SAME read the Transaction View's History tab uses and
 * already takes `employmentId`, so this is a narrowing of an existing query, not a new one.
 *
 * The stranded-money read is `listUnattachedTxnSummary` — d0d2c9d1's population, unchanged. This screen
 * consumes it to warn, and deliberately does not restate it as a status; see existing-context.ts.
 *
 * Read-only: no write, no domain event.
 */
export async function fetchEmployeeTxnPanelAction(input: {
  employmentId: string;
  companyId: string;
  /** 'YYYY-MM', or '' for every month this employee has. */
  payPeriod?: string;
}): Promise<TxnPanel> {
  const empty: TxnPanel = {
    rows: [],
    totals: {
      count: 0,
      total: '0.00',
      pendingCount: 0,
      pendingTotal: '0.00',
      processedCount: 0,
      processedTotal: '0.00',
      reprocessCount: 0,
      reprocessTotal: '0.00',
    },
    stranded: [],
  };
  const { s, scopeIds } = await scopedAdmin();
  const companyId = input.companyId ?? '';
  if (!companyId || !scopeIds.includes(companyId) || !input.employmentId) return empty;
  // A malformed month narrows to nothing rather than silently widening to every month.
  const period = input.payPeriod ?? '';
  if (period !== '' && !isPayPeriod(period)) return empty;
  const [year, month] = period ? period.split('-').map(Number) : [undefined, undefined];

  const [rows, stranded] = await Promise.all([
    listIndividualTxnsAcross(s, { companyIds: [companyId], employmentId: input.employmentId, year, month }),
    listUnattachedTxnSummary(s, { companyIds: [companyId], employmentId: input.employmentId, year, month }),
  ]);
  // The join, the status rule and the cent arithmetic live in a pure module so they are unit-testable
  // without a session (test/existing-txn-context.test.ts) — the same split as history-breakdown.ts.
  const panel = buildTxnPanel(rows, stranded);
  // 9f9e4adb — a line payroll wrote from attendance shows its dates and cannot be changed here (the service refuses it too): one
  // read, only when a line came from attendance.
  const fromAttendance = panel.rows.filter((r) => r.source === 'attendance');
  if (fromAttendance.length) {
    const lines = await attendanceDeductionLines(s, fromAttendance.map((r) => r.id));
    panel.rows = panel.rows.map((r) => (lines[r.id] ? { ...r, editable: false, attendanceDeduction: lines[r.id] } : r));
  }
  // 6e7d2d2f — rows transferred from a Transaction Submission name it, with a link: one read, only when there are any.
  const fromSubmissions = panel.rows.filter((r) => r.source === 'submission');
  if (!fromSubmissions.length) return panel;
  const submissions = await submissionsOfTxns(s, fromSubmissions.map((r) => r.id));
  return { ...panel, rows: panel.rows.map((r) => (submissions[r.id] ? { ...r, submission: submissions[r.id] } : r)) };
}

/**
 * One row by id, for Edit and for Duplicate — the only place the picked Payroll Item Master component is
 * read back, because the listing projection does not carry it (see getIndividualTxn's doc comment).
 *
 * Fenced to the caller's company scope: a row in a company this admin does not administer reads as absent.
 */
export async function fetchTxnDetailAction(input: { id: string }): Promise<IndividualTxnDetail | null> {
  const { s, scopeIds } = await scopedAdmin();
  if (!input.id) return null;
  const row = await getIndividualTxn(s, { id: input.id });
  if (!row || !scopeIds.includes(row.companyId)) return null;
  return row;
}

/**
 * 2da9937a — THE AMOUNT THIS SAVE WILL ACTUALLY WRITE.
 *
 * The gap this closes is that the write path never consulted the picked pay item's rule. It asked for an
 * Amount and asserted it was positive, so an item configured "RM x per hour" was arithmetic the operator
 * had to do by hand and the configured rule never ran. Here the rule runs, through the same evaluator the
 * payslip uses, and the figure it produces REPLACES whatever amount arrived from the browser — the client
 * shows the derived amount, it does not get a vote on it.
 *
 * For a null or `fixed` rule (and for a generic kind with no pay item at all) this returns the typed amount
 * unchanged, so those saves are byte-identical to before — except (7fbcc1e0, plan revision 2) a Days entry for a
 * DAILY-PAID employee, which the pricing owner prices at their profile daily rate (`entry` names the date it reads).
 *
 * The magnitude rule is deliberately NOT re-implemented here. `createIndividualTxnsBulk` /
 * `updateIndividualTxn` still assert amount > 0 — they now assert it on the DERIVED figure, which is
 * exactly the narrowing the plan asked for: the rule survives, it just stops firing on a box the operator
 * is no longer allowed to fill.
 */
async function amountForWrite(
  s: Awaited<ReturnType<typeof scopedAdmin>>['s'],
  p: {
    componentId: string | null;
    employmentId: string;
    companyId: string;
    payPeriod: string;
    quantity: number | null;
    unit: string | null;
    typed: number;
    /** 34062f81 — the row's Effective Date: `calendar_days` follows THIS date's month, not the pay month. */
    txnDate: string;
    /** aac17dd0 — the operator chose Amount: the typed figure is the amount and no Pay Item formula runs. The
     *  service re-validates it (formula kinds only, no quantity, positive) in priceIndividualTxnInputTx. */
    calculationMethod?: 'amount' | 'formula' | null;
    /** 7fbcc1e0 — employee daily rates a grid save read once for all its lines (preloadEmployeeDailyRates). */
    dailyRates?: ReadonlyMap<string, EmployeeDailyRateFact>;
    /** 7fbcc1e0 (plan revision 2) — how the entry was keyed (Lump Sum or Day by day): a Days entry on a pay item with
     *  no calculation of its own, for a daily-paid employee, is priced at their profile daily rate on that style's date. */
    entry: IndividualTxnEntryStyle;
    /** db45b286 — the run or cycle the entry goes to, whose rows an ORP total adds; the row being edited, which it does
     *  not add; and the totals a grid save read once for all its lines. */
    batchId?: string | null;
    cycleId?: string | null;
    exceptTxnIds?: readonly string[];
    orpTotals?: OrpTotalsReader;
  },
): Promise<number> {
  if (!p.componentId || p.calculationMethod === 'amount') return p.typed;
  // The month bounds the attendance and recurring-item reads the rule resolves against, so it has to be a
  // real month. It always is by the time we get here (a batch supplies its own; a period-keyed write is
  // rejected above without one) — this refuses rather than quietly falling back to the typed amount, which
  // would pay a hand-typed figure for an item whose amount the operator was not allowed to type.
  if (!isPayPeriod(p.payPeriod)) throw new InvalidPayPeriodError(p.payPeriod);
  const d = await deriveIndividualTxnAmount(s, {
    componentId: p.componentId,
    employmentId: p.employmentId,
    companyId: p.companyId,
    payPeriod: p.payPeriod,
    quantity: p.quantity,
    unit: p.unit,
    effectiveDate: p.txnDate,
    dailyRates: p.dailyRates,
    profileDailyRate: p.entry,
    batchId: p.batchId || null,
    cycleId: p.cycleId,
    exceptTxnIds: p.exceptTxnIds,
    orpTotals: p.orpTotals,
  });
  return d.derived ? d.amount : p.typed;
}

/**
 * 7fbcc1e0 — what the screen shows beside a Pay Item priced at the employee's own daily rate: the rate the amount
 * used (money, two decimals) and the working days the monthly payroll already pays this employee automatically that
 * month (null when that could not be read), so the operator sees the keyed days are paid IN ADDITION. Server figures
 * only; the screen does no arithmetic with them.
 */
export type TxnDailyRateBasis = { rate: string | null; automaticWorkingDays: number | null };

/** What the entry form is told about the picked pay item: whether the Amount box is its to fill, and — when
 *  it is not — the figure the item produces for the quantity keyed so far. */
export type TxnAmountPreview =
  | { ok: true; derived: false }
  | {
      ok: true;
      derived: true;
      /** Money, already at two decimals so the form shows the figure that will be stored. */
      amount: string;
      /** 80728604 — what this calculation was saved as before the item's Rounding was applied once, when that is another
       *  amount. Only the "identical entry" warning reads it. */
      amountBefore?: string;
      code: string;
      inputUnit: 'hours' | 'days' | null;
      /** The figure is 0 because a live divisor was zero for this employee — an explanation, not an error.
       *  Already LOCALISED here, exactly as previewPayRuleAction does it: the divisor is an internal
       *  operand token (`hours`, `fixed_allowances`, …) and the operator must read the same words the
       *  pay-item screen shows, not the token. Null when nothing divided by zero. */
      zeroDivisor: string | null;
      /** 7fbcc1e0 — set only for a Pay Item priced at the employee's own daily rate, or (plan revision 2) a Days entry
       *  on a pay item with no calculation of its own priced at a daily-paid employee's profile daily rate. */
      dailyRate?: TxnDailyRateBasis;
      /** 7fbcc1e0 (plan revision 2) — true when the amount is the employee's PROFILE daily rate × the days keyed. */
      profileDailyRate?: boolean;
    }
  | { ok: false; error: string; errorValues?: Record<string, string> };

const amountBeforeOf = (amount: number, before: number | undefined) =>
  before !== undefined && before.toFixed(2) !== amount.toFixed(2) ? { amountBefore: before.toFixed(2) } : {};

/**
 * 2da9937a — show the operator the amount BEFORE they save it.
 *
 * Same call the save makes (`deriveIndividualTxnAmount`), so the number on screen and the number written
 * cannot disagree — a preview computed a second way is a preview that will eventually lie. Read-only.
 */
export async function previewTxnAmountAction(input: {
  componentId: string;
  employmentId: string;
  companyId: string;
  payPeriod: string;
  quantity: number | null;
  unit: string | null;
  calculationMethod?: 'amount' | 'formula';
  cycleId?: string | null;
  batchId?: string | null;
  /**
   * 34062f81 — the Effective Date on the form, so the preview prices `calendar_days` against the same
   * month the save will. Empty/absent while the operator has not picked one yet ⇒ the pay month (the
   * save itself always carries a validated date, and the screen re-asks the moment one is entered).
   */
  txnDate?: string | null;
  /**
   * 7fbcc1e0 (plan revision 2) — how the entry is keyed. The single form is a Lump Sum, so that is the default; an
   * Edit of a row keyed Day by day sends its own style (IndividualTxnDetail.entry) so the preview prices it on the
   * same date the save will.
   */
  entry?: IndividualTxnEntryStyle;
  /** db45b286 — the row being edited. An ORP total does not add it to the amount it is itself priced from. */
  txnId?: string | null;
}): Promise<TxnAmountPreview> {
  const { s, scopeIds } = await scopedAdmin();
  if (!input.companyId || !scopeIds.includes(input.companyId)) return { ok: false, error: 'outOfScope' };
  if (!input.componentId || !input.employmentId) return { ok: true, derived: false };
  if (!isPayPeriod(input.payPeriod)) return { ok: false, error: 'periodInvalid' };
  try {
    if(input.calculationMethod){
      const result=await previewIndividualTxnInput(s,{componentId:input.componentId,employmentId:input.employmentId,companyId:input.companyId,
        payPeriod:input.payPeriod,txnDate:input.txnDate??input.payPeriod+'-01',quantity:input.quantity,unit:input.unit,amount:0,
        method:input.calculationMethod,cycleId:input.cycleId,batchId:input.batchId,exceptTxnIds:input.txnId?[input.txnId]:[]});
      return {ok:true,derived:true,amount:result.amount.toFixed(2),...amountBeforeOf(result.amount,result.amountBefore),code:'',inputUnit:null,zeroDivisor:null};
    }
    const d = await deriveIndividualTxnAmount(s, {
      componentId: input.componentId,
      employmentId: input.employmentId,
      companyId: input.companyId,
      payPeriod: input.payPeriod,
      quantity: input.quantity,
      unit: input.unit,
      effectiveDate: input.txnDate ? input.txnDate : null,
      profileDailyRate: input.entry === 'daily' ? 'daily' : 'lump',
      cycleId: input.cycleId,
      batchId: input.batchId || null,
      exceptTxnIds: input.txnId ? [input.txnId] : [],
    });
    if (!d.derived) return { ok: true, derived: false };
    const tr = await getTranslations('payRule');
    // 7fbcc1e0 — the automatic working days for the strip; the rate is the one this amount multiplied (revision 2: a
    // profile-daily-rate figure reads it on the date the amount used).
    const basis = d.dailyRate != null
      ? await employeeDailyRateBasis(s, { employmentId: input.employmentId, companyId: input.companyId, payPeriod: input.payPeriod,
        date: d.profileDailyRate?.rateDate ?? (input.txnDate || periodEndOf(input.payPeriod)) })
      : null;
    return {
      ok: true,
      derived: true,
      amount: d.amount.toFixed(2),
      ...amountBeforeOf(d.amount, d.amountBefore),
      code: d.code,
      inputUnit: d.inputUnit,
      zeroDivisor: d.zeroDivisor
        ? tr('previewZeroDivisor', { divisor: tr(`operand_${d.zeroDivisor.divisor}` as never), step: d.zeroDivisor.step })
        : null,
      ...(d.dailyRate != null ? { dailyRate: { rate: d.dailyRate.toFixed(2), automaticWorkingDays: basis?.automaticWorkingDays ?? null } } : {}),
      ...(d.profileDailyRate ? { profileDailyRate: true } : {}),
    };
  } catch (e) {
    return { ok: false, error: txnErrorKey(e), ...txnErrorValues(e) };
  }
}

/**
 * 7fbcc1e0 (plan revision 2) — is this employee paid by the day in this pay month, and at what rate? Asked by the entry
 * screen when a pay item with no calculation of its own is picked, so it knows BEFORE anything is keyed that a Days
 * entry will be priced at the employee's profile daily rate (and can show the rate, the working days the payroll
 * already pays automatically, and a read-only Amount). Read on the pay month's last day, the Lump Sum's rate date.
 * Null when the employee is not paid by the day then (or is not in this company), which leaves today's typed entry
 * exactly as it was. A display aid only: the save prices on the server regardless. Read-only, scope-fenced.
 */
export async function fetchEmployeeDailyRateBasisAction(input: {
  employmentId: string;
  companyId: string;
  payPeriod: string;
}): Promise<TxnDailyRateBasis | null> {
  const { s, scopeIds } = await scopedAdmin();
  if (!input.companyId || !scopeIds.includes(input.companyId) || !input.employmentId || !isPayPeriod(input.payPeriod)) return null;
  const basis = await employeeDailyRateBasis(s, {
    employmentId: input.employmentId,
    companyId: input.companyId,
    payPeriod: input.payPeriod,
    date: profileDailyRateDate('lump', input.payPeriod),
  });
  return basis ? { rate: basis.rate != null ? basis.rate.toFixed(2) : null, automaticWorkingDays: basis.automaticWorkingDays } : null;
}

/**
 * 4e403268 — the same preview, for a WHOLE DAY-BY-DAY GRID, in ONE round trip.
 *
 * WHY THIS EXISTS RATHER THAN CALLING `previewTxnAmountAction` PER ROW. The single-value preview is fired
 * from a keyed effect on every change to the quantity box. Fanning that out to one request per grid row
 * would put five to thirty concurrent server actions in flight on every keystroke, each opening its own
 * transaction to resolve the same employee's same month — and the answers would land in an order nobody
 * controls, which is exactly the race the single-value version's store-the-key-with-the-answer guard
 * exists to survive. One request, one answer set, the same guard shape.
 *
 * IT TAKES DISTINCT (DATE, QUANTITY) PAIRS, NOT ROWS. 34062f81 — the derived amount is a function of
 * (item, employment, company, pay month, quantity, unit) AND of the month the line's Effective Date falls
 * in, because `calendar_days` is that month's length (28-Sep-2026 divides by 30, 10-Oct-2026 by 31). Two
 * lines with the same quantity in different months are therefore two questions, not one; two lines on the
 * same date with the same quantity are still one. The client dedupes (`distinctDayEntries` in
 * day-lines.ts) and maps each answer back onto its rows by the same (date, quantity) key. A line with no
 * date yet is sent with `txnDate: ''` and priced against the pay month, as before — the save always
 * carries a validated date and the screen re-asks the moment one is entered.
 *
 * The evaluator is `deriveIndividualTxnAmount` — the same call the single preview makes and the same one
 * the SAVE makes. There is exactly one place in this system that prices a pay item, and this is not a
 * second one.
 *
 * Read-only: no write, no domain event.
 */
export type TxnAmountsPreview =
  | { ok: false; error: string; errorValues?: Record<string, string> }
  | {
      ok: true;
      derived: false;
    }
  | {
      ok: true;
      derived: true;
      /** One entry per requested (date, quantity), echoed back exactly as the client normalised them. 7fbcc1e0 (plan
       *  revision 2): `rate` is the daily rate that line's amount used, when it is a daily-paid employee's profile rate. */
      amounts: { txnDate: string; quantity: string; amount: string; rate?: string }[];
      code: string;
      inputUnit: 'hours' | 'days' | null;
      /** Localised, exactly as the single-value preview does it. Null when nothing divided by zero. */
      zeroDivisor: string | null;
      /** 7fbcc1e0 — set only for a Pay Item priced at the employee's own daily rate; the rate is the one in force on
       *  the month's last day (each line's own amount uses the rate in force on its own date). */
      dailyRate?: TxnDailyRateBasis;
      /** 7fbcc1e0 (plan revision 2) — true when the lines are priced at the employee's PROFILE daily rate × their days. */
      profileDailyRate?: boolean;
    };

/** The most distinct (date, quantity) pairs one preview request prices. A month's grid is at most 31
 *  dates, and two stints on a day are legal, so this is roomy for a real grid while still bounding the
 *  work one request can ask of the server. */
const DAY_PREVIEW_MAX_ENTRIES = 93;

export async function previewTxnAmountsAction(input: {
  componentId: string;
  employmentId: string;
  companyId: string;
  payPeriod: string;
  unit: string | null;
  calculationMethod?: 'amount' | 'formula';
  /** db45b286 — the run or cycle the grid goes to, whose rows an ORP total adds. */
  cycleId?: string | null;
  batchId?: string | null;
  /** Already deduplicated and normalised by the caller. Deduplicated and capped server-side regardless. */
  entries: { txnDate: string; quantity: string }[];
}): Promise<TxnAmountsPreview> {
  const { s, scopeIds } = await scopedAdmin();
  if (!input.companyId || !scopeIds.includes(input.companyId)) return { ok: false, error: 'outOfScope' };
  if (!input.componentId || !input.employmentId) return { ok: true, derived: false };
  if (!isPayPeriod(input.payPeriod)) return { ok: false, error: 'periodInvalid' };
  // The cap is here rather than only on the client because the client is not the authority on request size.
  const seen = new Set<string>();
  const entries: { txnDate: string; quantity: string }[] = [];
  for (const e of Array.isArray(input.entries) ? input.entries : []) {
    const txnDate = typeof e?.txnDate === 'string' ? e.txnDate : '';
    const quantity = typeof e?.quantity === 'string' ? e.quantity : '';
    const k = `${txnDate}|${quantity}`;
    if (seen.has(k)) continue;
    seen.add(k);
    entries.push({ txnDate, quantity });
    if (entries.length >= DAY_PREVIEW_MAX_ENTRIES) break;
  }
  if (entries.length === 0) return { ok: true, derived: false };
  try {
    // 7fbcc1e0 — one read of the employee's daily rate on every line's date (an undated line reads the month's last
    // day, as the pricing owner does), when the item is priced at it. Revision 2: the grid is Day by day, so a Days
    // line on a pay item with no calculation of its own is priced at a daily-paid employee's profile rate on its date,
    // read in the same one statement.
    const dailyRates = await preloadEmployeeDailyRates(s, entries.map((e) => ({
      componentId: input.componentId,
      employmentId: input.employmentId,
      date: e.txnDate === '' ? periodEndOf(input.payPeriod) : e.txnDate,
      unit: input.unit,
      quantity: Number(e.quantity),
      profileDate: profileDailyRateDate('daily', input.payPeriod, e.txnDate === '' ? null : e.txnDate),
    })));
    // db45b286 — the employee's ORP totals once for the whole grid, when the item is priced from one.
    const orpTotals = await preloadOrpTotals(s, { companyId: input.companyId, payPeriod: input.payPeriod, batchId: input.batchId || null, cycleId: input.cycleId,
      rows: entries.map((e) => ({ componentId: input.componentId, employmentId: input.employmentId, date: e.txnDate === '' ? null : e.txnDate })) });
    let priceDaily = false;
    let profileDaily = false;
    const results: { txnDate: string; quantity: string; amount: string; rate?: string }[] = [];
    let code = '';
    let inputUnit: 'hours' | 'days' | null = null;
    let zeroDivisor: { divisor: string; step: number } | null = null;
    let anyDerived = false;
    for (const { txnDate, quantity: q } of entries) {
      const n = Number(q);
      if (!Number.isFinite(n)) continue;
      // Each dated line is priced ON ITS OWN, with its own Effective Date — a malformed date is refused by
      // the evaluator (TxnEffectiveDateInvalidError → 'invalidEffectiveDate'), never silently re-dated.
      const d = await deriveIndividualTxnAmount(s, {
        componentId: input.componentId,
        employmentId: input.employmentId,
        companyId: input.companyId,
        payPeriod: input.payPeriod,
        quantity: n,
        unit: input.unit,
        effectiveDate: txnDate === '' ? null : txnDate,
        dailyRates,
        profileDailyRate: 'daily',
        cycleId: input.cycleId,
        batchId: input.batchId || null,
        orpTotals,
      });
      if (!d.derived) continue;
      anyDerived = true;
      if (d.dailyRate != null) priceDaily = true;
      if (d.profileDailyRate) profileDaily = true;
      code = d.code;
      inputUnit = d.inputUnit;
      // The FIRST zero divisor wins: it is one explanation about this employee and this month, not a
      // per-line fault, so reporting it once is reporting it correctly.
      if (d.zeroDivisor && !zeroDivisor) zeroDivisor = d.zeroDivisor;
      // PER-DAY ROUNDING: the pricing owner applied the pay item's own Rounding to this date's amount, once (80728604),
      // as it does for the single-entry preview and the write; `toFixed(2)` only writes it out. This is why five days of a split can total a cent away from the same hours
      // keyed as one figure — the amount shown against a date is the amount that date is worth.
      results.push({ txnDate, quantity: q, amount: d.amount.toFixed(2), ...(d.profileDailyRate && d.dailyRate != null ? { rate: d.dailyRate.toFixed(2) } : {}) });
    }
    if (!anyDerived) return { ok: true, derived: false };
    const tr = await getTranslations('payRule');
    const basis = priceDaily
      ? await employeeDailyRateBasis(s, { employmentId: input.employmentId, companyId: input.companyId, payPeriod: input.payPeriod, date: periodEndOf(input.payPeriod) })
      : null;
    return {
      ok: true,
      derived: true,
      amounts: results,
      code,
      inputUnit,
      zeroDivisor: zeroDivisor
        ? tr('previewZeroDivisor', { divisor: tr(`operand_${zeroDivisor.divisor}` as never), step: zeroDivisor.step })
        : null,
      ...(priceDaily ? { dailyRate: { rate: basis?.rate != null ? basis.rate.toFixed(2) : null, automaticWorkingDays: basis?.automaticWorkingDays ?? null } } : {}),
      ...(profileDaily ? { profileDailyRate: true } : {}),
    };
  } catch (e) {
    return { ok: false, error: txnErrorKey(e), ...txnErrorValues(e) };
  }
}

/** One dated line as the day-by-day grid submits it. `amount` is the typed figure and is IGNORED whenever
 *  the pay item works its own out — exactly as the single-entry form's is. */
export type DayByDayLineInput = {
  txnDate: string;
  amount: number;
  quantity: number | null;
  notes: string | null;
};

/**
 * 4e403268 — SAVE A WHOLE DAY-BY-DAY GRID, ALL LINES OR NONE.
 *
 * This is not a new write path. `createIndividualTxnsBulk` has taken many rows since 1.2.2 and does the
 * whole set in ONE transaction with all its guards re-checked inside it (draft re-check, company match,
 * batch-scope membership, date-in-period per row, amount > 0 per row, the Phase-3 component rules, and the
 * byte-identical-row refusal). Day-by-day is many rows for ONE employment, which is the easier half of what
 * that service already does — the multi-EMPLOYEE half is what 44129979 took off the screen, not off the
 * service. So the atomicity the request asks for ("save all valid entries in one transaction") is not
 * built here; it is inherited, and this action's job is to hand that service a correctly priced set.
 *
 * EVERY LINE IS PRICED SERVER-SIDE, one at a time, before any of them is written — the same
 * `amountForWrite` the single create calls. The browser's figure never survives on a calculating item.
 *
 * `source` is left NULL rather than written as the string 'manual'. Null already means manual
 * (`txnSourceOf`), so a hand-keyed row saved by this grid is byte-identical to the 47 already on
 * production and no backfill can ever be needed. The column is for the modules that will write something
 * else into it.
 */
export async function createIndividualTxnDayGridAction(input: {
  employmentId: string;
  companyId: string;
  payPeriod: string;
  batchId: string;
  kind: string;
  componentId: string | null;
  unit: string | null;
  calculationMethod?: 'amount' | 'formula';
  /** c11e81aa — the chosen Pay Cycle for the WHOLE grid; see TxnFormInput.intendedCycleId. */
  intendedCycleId: string | null;
  lines: DayByDayLineInput[];
  /**
   * r256 — the operator answered Continue to the one confirmation. See `createIndividualTxnAction`; the
   * flag authorises nothing on its own and every guard is re-applied inside the write transaction.
   */
  confirmAddToRun?: boolean;
}): Promise<TxnActionResult & { count?: number }> {
  const { s, scopeIds } = await scopedAdmin();
  if (!input.companyId || !scopeIds.includes(input.companyId)) return { ok: false, error: 'outOfScope' };
  if (!input.employmentId) return { ok: false, error: 'noEmployeesSelected' };
  if (!input.componentId) return { ok: false, error: 'componentRequired' };
  if (!input.batchId && !isPayPeriod(input.payPeriod)) return { ok: false, error: 'periodInvalid' };
  if (input.lines.length === 0) return { ok: false, error: 'dayGridEmpty' };
  // aac17dd0 — Day by Day stays quantity-only: a typed Amount is offered on the single Add/Edit form only.
  if (input.calculationMethod === 'amount') return { ok: false, error: 'rowIncomplete' };
  const targetImpact = input.batchId ? await batchEditImpact(s, { batchId: input.batchId }) : null;
  // The month the rules resolve against: the RUN's when there is one (the service does the same), so the
  // form field and the run can never price against different months.
  const payPeriod = input.batchId ? (targetImpact?.payPeriod ?? input.payPeriod) : input.payPeriod;
  try {
    // 7fbcc1e0 — one read of the employee's daily rate on every line's date, when the item is priced at it. Revision 2:
    // and for Days lines on a pay item with no calculation of its own (each on its own date: Day by day).
    const dailyRates = await preloadEmployeeDailyRates(s, input.lines.map((l) => ({
      componentId: input.componentId,
      employmentId: input.employmentId,
      date: l.txnDate,
      unit: input.unit,
      quantity: l.quantity,
      profileDate: profileDailyRateDate('daily', payPeriod, l.txnDate),
    })));
    // db45b286 — and one read of the employee's ORP totals, when the item is priced from one.
    const orpTotals = await preloadOrpTotals(s, { companyId: input.companyId, payPeriod, batchId: input.batchId || null, cycleId: input.intendedCycleId,
      rows: input.lines.map((l) => ({ componentId: input.componentId, employmentId: input.employmentId, date: l.txnDate })) });
    const rows = [];
    for (const l of input.lines) {
      const amount = await amountForWrite(s, {
        componentId: input.componentId,
        employmentId: input.employmentId,
        companyId: input.companyId,
        payPeriod,
        quantity: l.quantity,
        unit: input.unit,
        typed: l.amount,
        // 34062f81 — EACH LINE'S OWN DATE: a line dated in February is divided by February's days even
        // when its neighbour, with the same quantity, is dated in October.
        txnDate: l.txnDate,
        dailyRates,
        entry: 'daily',
        batchId: input.batchId,
        cycleId: input.intendedCycleId,
        orpTotals,
      });
      rows.push({
        kind: input.kind,
        txnDate: l.txnDate,
        amount,
        quantity: l.quantity,
        unit: input.unit,
        calculationMethod: input.calculationMethod,
        notes: l.notes,
        componentId: input.componentId,
        // See the doc above: null IS 'manual'.
        source: null,
        sourceRef: null,
      });
    }
    const { ids, widenedEmploymentIds } = await createIndividualTxnsBulk(s, {
      ...(input.batchId ? { batchId: input.batchId } : { companyId: input.companyId, payPeriod: input.payPeriod }),
      employmentIds: [input.employmentId],
      rows,
      intendedCycleId: input.intendedCycleId,
      ...(input.confirmAddToRun ? { widenScopeIfNeeded: true } : {}),
      // ad6ed930 — the window caps its dates at the last day; the service is the authority.
      refuseAfterLeavingDate: true,
      // 7fbcc1e0 (plan revision 2) — a profile-daily-rate line is marked as Day by day, so re-pricing reads its own date.
      entry: 'daily',
    });
    revalidatePath('/payroll/transactions/individual');
    return {
      ok: true,
      id: ids[0],
      count: ids.length,
      ...(targetImpact?.status === 'processed' && input.batchId ? { recalcBatchId: input.batchId } : {}),
      ...(widenedEmploymentIds.length ? { addedToRun: true } : {}),
    };
  } catch (e) {
    return txnFailure(e, { processed: targetImpact?.status === 'processed' });
  }
}

/**
 * Create ONE one-off transaction — the Add form, and equally the save of a Duplicate (a copy is an
 * ordinary create of a row whose fields were prefilled from another; nothing about the write differs).
 *
 * It goes through `createIndividualTxnsBulk` with a single employee and a single row rather than
 * `createIndividualTxn`, so the screen's writes run the SAME guard sequence as the bulk path it replaces:
 * draft re-check inside the transaction, company match, batch-scope membership, date-in-period, amount>0,
 * and the Phase-3 component rules. One create path, one set of rules.
 *
 * NOTE ON THE NAME: `DuplicateTxnRowError` below is the byte-for-byte duplicate ROW validation, not this
 * screen's Duplicate action. They are unrelated — one rejects a double paste, the other copies a row on
 * purpose — and the reader who conflates them will assume Duplicate is blocked.
 */
export async function createIndividualTxnAction(
  input: TxnFormInput & {
    /**
     * r256 — THE OPERATOR PRESSED CONTINUE ON THE ONE PROMPT.
     *
     * It is a re-submission of the SAME save, not a second write path: the values are the ones still on
     * screen, and the only difference is that the run may now be widened onto this employee rather than
     * refusing. The widening, the insert and the recalculation mark then happen in ONE service
     * transaction (`widenScopeIfNeeded`), which is what the reporter's single prompt has to mean — r255's
     * two steps could commit the widening and then fail to commit the money.
     *
     * IT GRANTS NO AUTHORITY. A browser can send it on any save; the service still refuses a closed run,
     * a company mismatch, an employment the run's month does not cover, and — on a processed run — an
     * operator without `payroll.reprocess.selective`, and any of those rolls the whole save back.
     */
    confirmAddToRun?: boolean;
  },
): Promise<TxnActionResult> {
  const { s, scopeIds } = await scopedAdmin();
  if (!input.companyId || !scopeIds.includes(input.companyId)) return { ok: false, error: 'outOfScope' };
  if (!input.employmentId) return { ok: false, error: 'noEmployeesSelected' };
  if (!input.batchId && !isPayPeriod(input.payPeriod)) return { ok: false, error: 'periodInvalid' };
  // 49e7e0a2 — read the target run's status BEFORE the write, so a successful save can report whether it
  // landed on a processed run without re-reading (and possibly re-deciding) afterwards.
  const targetImpact = input.batchId ? await batchEditImpact(s, { batchId: input.batchId }) : null;
  try {
    // 2da9937a — the pay item decides the amount when it has a rule that works one out. Resolved BEFORE
    // the write so the service's amount > 0 assertion lands on the figure that will be stored.
    const amount = await amountForWrite(s, {
      componentId: input.componentId,
      employmentId: input.employmentId,
      companyId: input.companyId,
      // A batch-attached write takes the month from the RUN (the service does the same), not from the form
      // field, so the two can never resolve the rule against different months.
      payPeriod: input.batchId ? (targetImpact?.payPeriod ?? input.payPeriod) : input.payPeriod,
      quantity: input.quantity,
      unit: input.unit,
      typed: input.amount,
      txnDate: input.txnDate,
      calculationMethod: input.calculationMethod,
      // 7fbcc1e0 (plan revision 2) — the single form is a Lump Sum: a daily-paid employee's Days on a pay item with no
      // calculation of its own are priced at the profile daily rate in force on the pay month's last day.
      entry: 'lump',
      batchId: input.batchId,
      cycleId: input.intendedCycleId,
    });
    const { ids, widenedEmploymentIds } = await createIndividualTxnsBulk(s, {
      ...(input.batchId ? { batchId: input.batchId } : { companyId: input.companyId, payPeriod: input.payPeriod }),
      employmentIds: [input.employmentId],
      rows: [
        {
          kind: input.kind,
          txnDate: input.txnDate,
          amount,
          quantity: input.quantity,
          unit: input.unit,
          calculationMethod: input.calculationMethod ?? undefined,
          notes: input.notes,
          componentId: input.componentId,
        },
      ],
      intendedCycleId: input.intendedCycleId,
      ...(input.confirmAddToRun ? { widenScopeIfNeeded: true } : {}),
      // ad6ed930 — the window caps its dates at the last day; the service is the authority.
      refuseAfterLeavingDate: true,
      entry: 'lump',
    });
    revalidatePath('/payroll/transactions/individual');
    return {
      ok: true,
      id: ids[0],
      ...(targetImpact?.status === 'processed' && input.batchId ? { recalcBatchId: input.batchId } : {}),
      ...(widenedEmploymentIds.length ? { addedToRun: true } : {}),
    };
  } catch (e) {
    return txnFailure(e, { processed: targetImpact?.status === 'processed' });
  }
}

/**
 * Edit one existing transaction in place. The service re-validates everything (draft-or-unattached,
 * date-in-period, amount>0, component coherence), so this only fences the company scope first — an
 * out-of-scope id must not even reach the service, or the failure would leak that the row exists.
 */
export async function updateIndividualTxnAction(
  input: Omit<TxnFormInput, 'employmentId' | 'batchId' | 'payPeriod' | 'intendedCycleId'> & {
    id: string;
    /**
     * c11e81aa — OPTIONAL here where it is required on create, and the difference is meaningful. An edit
     * form that has no cycle catalogue to offer (a company with no configured Payroll Cycles) must leave
     * the stored choice ALONE rather than send null and clear it; omitting the field is how it says so.
     */
    intendedCycleId?: string | null;
  },
): Promise<TxnActionResult> {
  const { s, scopeIds } = await scopedAdmin();
  const existing = input.id ? await getIndividualTxn(s, { id: input.id }) : null;
  if (!existing || !scopeIds.includes(existing.companyId)) return { ok: false, error: 'txnNotFound' };
  try {
    // 2da9937a — an edit re-derives too. The operator may have changed the hours, or moved the row onto a
    // pay item that calculates; either way the stored amount must be what the item produces NOW, not what
    // the browser sent.
    const amount = await amountForWrite(s, {
      componentId: input.componentId,
      employmentId: existing.employmentId,
      // The ROW's company, already checked against the caller's scope above — not the client's field.
      companyId: existing.companyId,
      // The row's own stamped month — an edit cannot move a transaction between months.
      payPeriod: existing.payPeriod,
      quantity: input.quantity,
      unit: input.unit,
      typed: input.amount,
      // 34062f81 — the date the row WILL carry after this edit (the service keeps the stored one when the
      // form sends none), so moving a line to another month re-prices its calendar days.
      txnDate: input.txnDate ?? existing.txnDate,
      calculationMethod: input.calculationMethod,
      // 7fbcc1e0 (plan revision 2) — the ROW's own entry style (a Day by day line keeps reading its own date), read
      // from its pricing marker on the server; never the browser's.
      entry: existing.entry ?? 'lump',
      batchId: existing.batchId,
      cycleId: input.intendedCycleId === undefined ? existing.intendedCycleId : input.intendedCycleId,
      exceptTxnIds: [existing.id],
    });
    await updateIndividualTxn(s, {
      id: input.id,
      kind: input.kind,
      txnDate: input.txnDate,
      amount,
      quantity: input.quantity,
      unit: input.unit,
      calculationMethod: input.calculationMethod,
      notes: input.notes,
      componentId: input.componentId,
      ...(input.intendedCycleId !== undefined ? { intendedCycleId: input.intendedCycleId } : {}),
      refuseAfterLeavingDate: true,
      entry: existing.entry ?? 'lump',
    });
    revalidatePath('/payroll/transactions/individual');
    // `recalcOnEdit` is the SERVICE's own answer, read on the row that was about to be edited — not a
    // second rule this file invents about which runs are stale.
    return {
      ok: true,
      id: input.id,
      ...(existing.recalcOnEdit && existing.batchId ? { recalcBatchId: existing.batchId } : {}),
    };
  } catch (e) {
    return txnFailure(e);
  }
}

/*
 * r256 — `addEmployeeToRunAction` / `TxnScopeAddResult` ARE GONE, AND THAT IS THE POINT OF THE ROUND.
 *
 * They were the server half of r255's separate "Add {employee} to this run" button: widen the run in one
 * transaction, then let the screen re-submit the save in another. The reporter rejected that shape (the
 * reject our own plan invited), and the two-transaction gap it left — run widened, money never posted,
 * nothing on any screen saying so — is exactly what a single prompt must not preserve. Continue now goes
 * through the ordinary save with `confirmAddToRun`, and the widening happens inside the same transaction
 * as the insert and the mark. Deleting these rather than leaving them unused is deliberate: an exported
 * server action is a live entry point, and one that can widen a run on its own would keep the window open
 * for anything that ever called it.
 *
 * `addEmploymentToBatchScope` (core) is NOT deleted. It is the widening itself, it is what the confirmed
 * save runs inside its transaction, and the suite asserts its guards against it directly.
 */

/** Delete one transaction (allowed while unattached, or on a draft or processed run — the service
 *  enforces it, and marks a processed run for recalculation as it goes). */
export async function deleteIndividualTxnAction(input: { id: string }): Promise<TxnActionResult> {
  const { s, scopeIds } = await scopedAdmin();
  const existing = input.id ? await getIndividualTxn(s, { id: input.id }) : null;
  if (!existing || !scopeIds.includes(existing.companyId)) return { ok: false, error: 'txnNotFound' };
  try {
    await deleteIndividualTxn(s, { id: input.id });
    revalidatePath('/payroll/transactions/individual');
    return {
      ok: true,
      id: input.id,
      ...(existing.recalcOnEdit && existing.batchId ? { recalcBatchId: existing.batchId } : {}),
    };
  } catch (e) {
    return txnFailure(e);
  }
}
