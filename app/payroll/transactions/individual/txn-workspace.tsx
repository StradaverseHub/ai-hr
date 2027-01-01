'use client';
import { organisationFilterChoices } from '@/lib/organisation-choice-label';

import { Fragment, useCallback, useEffect, useId, useMemo, useState, useTransition, type ReactNode } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Badge, Button, Card, EmployeeName, Field, inputCls } from '@/components/ui';
import { Combobox } from '@/components/ui/combobox';
import { CollapsibleEmployeePanel } from '@/components/collapsible-employee-panel';
import { formatMoney } from '@/lib/money';
import { formatDate } from '@/lib/utils';
import { isTransactionEffectiveDate } from '@/lib/transaction-effective-date';
import { payFormulaInputIsKeyedQuantity } from '@/lib/pay-formula-input';
import { TXN_UNITS } from '@/lib/payroll-transaction-units';
import {
  createIndividualTxnAction,
  createIndividualTxnDayGridAction,
  deleteIndividualTxnAction,
  fetchBatchImpactAction,
  fetchEmployeeDailyRateBasisAction,
  fetchEmployeeTxnPanelAction,
  fetchTxnDetailAction,
  previewTxnAmountAction,
  previewTxnAmountsAction,
  updateIndividualTxnAction,
  type TxnActionResult,
  type TxnBatchImpact,
  type TxnDailyRateBasis,
  type TxnScopeConfirm,
} from './actions';
import { AttendanceLineBadge, AttendanceLineDays, AttendanceLineNote } from './attendance-line';
import { buildTxnGroups, type TxnPanel, type TxnPanelRow } from './existing-context';
import {
  blankDayLine,
  dayKeyOf,
  dayLineIssue,
  dayEntryDate,
  dayEntryKey,
  dayLineTotals,
  distinctDayEntries,
  duplicateDayLineKeys,
  type DayLine,
} from './day-lines';

/**
 * 44129979 — the Individual Transaction screen, as ONE two-panel workspace.
 *
 * WHAT IT REPLACES AND WHY IT IS A REPLACEMENT. The previous screen was a four-step wizard: pick
 * employees, pick a month, fill a grid, review, save. It was already employee-first and it already
 * allowed entry before a payroll run existed — two of the three faults the request listed were fixed
 * before it was written. The one that stood was the SHAPE: a wizard shows you what you are typing and
 * never what is already there, so there was no way to review an employee's existing entries before
 * adding another. A wizard and a two-panel workspace are different state machines; keeping both in one
 * component is how a 985-line file becomes a 1500-line one, so the wizard is gone rather than extended.
 *
 * WHAT IS DELIBERATELY NOT HERE.
 *  - No Draft or Cancelled status. The ledger has no status column; what it supports is paid / not yet
 *    paid, and those two are what the rows show. See existing-context.ts.
 *  - No attachment upload. There is no document store behind this ledger to put one in.
 *
 * 2da9937a — THE AMOUNT IS NOT ALWAYS THE OPERATOR'S TO TYPE, AND THIS FILE USED TO SAY THE OPPOSITE.
 * The note here read "no calculated-amount field … the keyed amount is authoritative", and it was the
 * on-screen half of the reported defect: an item configured "RM x per hour" still demanded an Amount,
 * still refused a save without one, and its rule never ran. Now, when the picked pay item carries a rule
 * that works the amount out (per_hour / per_day / qty_rate / formula), the Amount box is READ-ONLY and
 * shows the figure the item produces for the quantity keyed — resolved on the server by the same evaluator
 * the payslip uses, never by arithmetic in this file. `generatePayslips` is unchanged: it still pays the
 * STORED amount of a one-off row, which is why nothing already on file moves. What changed is which of the
 * two boxes the operator fills in before it is stored.
 *
 * MULTI-EMPLOYEE ENTRY IS GONE WITH THE WIZARD, ON PURPOSE. The old grid recorded one set of rows for
 * many selected employees at once. A screen whose whole premise is "select an employee, see THEIR
 * transactions" cannot also be a bulk-entry surface without the right panel meaning two different things.
 * `createIndividualTxnsBulk` still takes many employments and is still the write path used here (with
 * one), so nothing was removed from the service — only from this screen.
 */

/** 'YYYY-MM'. The server re-validates with isPayPeriod; this is the client's own shape check. */
const isPeriod = (v: string) => /^\d{4}-\d{2}$/.test(v);

/** Client-side mirror of TXN_KINDS (core/payroll-individual-txn.ts), kept as a literal so this client
 *  component never imports the DB-touching service module (RSC boundary). */
const KINDS = ['earning', 'deduction', 'overtime', 'unpaid', 'leave'] as const;
type TxnKind = (typeof KINDS)[number];

/** The Input Types the ledger records (TXN_UNITS, lib/payroll-transaction-units.ts, dependency-free so this client
 *  component reads the owner itself). 0f4f9b77 — Minutes is the last of them and is offered only on a pay item that
 *  takes it (TxnPayItem.minutesAllowed); the other five are offered exactly as before. */
const UNITS = TXN_UNITS;

/** Map a Payroll Item Master kind onto one of the ledger kinds. 'allowance' ⇒ earning, 'deduction' ⇒
 *  deduction (the two payable one-off classes). */
const COMPONENT_KIND_TO_TXN: Record<string, TxnKind> = { allowance: 'earning', non_payable: 'earning', deduction: 'deduction' };

/** The quantity a calculating pay item needs from the operator, or null when it needs none. Mirrors
 *  core/pay-rule.ts payRuleInputUnit — the SERVER resolves it from the stored rule and hands it down, so
 *  this file never inspects a rule. */
type ItemInputUnit = 'hours' | 'days' | null;

/** A resolved item-picker option: a generic kind (`k:<kind>`) or a master component (`c:<id>`).
 *  `derives` / `inputUnit` (2da9937a) and `variesByDay` (c11e81aa) come from the pay item's rule, all
 *  resolved server-side. */
type ItemOption = {
  value: string;
  label: string;
  kind: TxnKind;
  fromMaster: boolean;
  nonPayable?: boolean;
  searchDescription?: string;
  derives: boolean;
  formulaBuilder?: boolean;
  /** aac17dd0 — see TxnPayItem.amountEntryAllowed. */
  amountEntryAllowed?: boolean;
  inputUnit: ItemInputUnit;
  /** c11e81aa — may this item be keyed DAY BY DAY? False for a fixed-amount item, whose figure is one
   *  figure for the month. See core/pay-rule.ts payRuleAllowsDayByDay for the rule and its reasoning. */
  variesByDay: boolean;
  /** 34062f81 — see TxnPayItem.readsCalendarDays. */
  readsCalendarDays: boolean;
  /** 7fbcc1e0 — see TxnPayItem.employeeDailyRate. */
  employeeDailyRate?: boolean;
  /** 7fbcc1e0 (plan revision 2) — see TxnPayItem.profileDailyRate. */
  profileDailyRate?: boolean;
  /** 0f4f9b77 — see TxnPayItem.minutesAllowed. */
  minutesAllowed?: boolean;
};
const componentIdOf = (value: string): string | null => (value.startsWith('c:') ? value.slice(2) : null);
/** aac17dd0 — may the single form take a typed Amount on this item? A Formula Builder item always could. */
const allowsAmountEntry = (o: Pick<ItemOption, 'formulaBuilder' | 'amountEntryAllowed'> | null | undefined): boolean =>
  o?.formulaBuilder === true || o?.amountEntryAllowed === true;

export type TxnEmployee = {
  employmentId: string;
  name: string;
  employeeCode: string | null;
  department: string | null;
  departmentCode?: string | null;
  departmentId: string | null;
  businessUnit: string | null;
  businessUnitCode?: string | null;
  businessUnitId: string | null;
  position: string | null;
  company: string;
  companyId: string;
  /** Derived from termination, matching the View page convention — the employment-status filter. */
  status: 'active' | 'ended';
  /**
   * ad6ed930 — the employee's last day as payroll reads it (earliest of termination, resignation and last working
   * date), or null. The Effective Date picker is capped there; the save refuses a later date on the server.
   */
  leftOn?: string | null;
  /** ad6ed930 — the last day is already behind us (before today, tenant time): a New transaction starts on it. */
  hasLeft?: boolean;
};

export type TxnBatch = {
  id: string;
  companyId: string;
  payPeriod: string;
  runType: 'regular' | 'off_cycle' | 'bonus' | 'adjustment';
  runSeq: number;
  scope: { departmentIds?: string[]; employmentIds?: string[] } | null;
  /** 49e7e0a2 — the two statuses this ledger may be written on. A `closed` run is never handed here. */
  status: 'draft' | 'processed';
  /** 510f4bd1 — the run's own recalculation mark (`payroll_batch.needs_recalc_at`), as an ISO instant so
   *  no Date crosses the server boundary. Null when the run owes nothing. */
  needsRecalcAt: string | null;
  /** The employments that run says are stale (`payroll_batch.recalc_employment_ids`). THE AUTHORITATIVE
   *  employee-level fact: it is what `closeBatch` refuses on and what the Reprocess screen pre-ticks, and
   *  it is the only signal that survives deleting the last transaction on the run (request case 4). */
  recalcEmploymentIds: string[] | null;
  /**
   * c11e81aa — the CONFIGURED cycle this run was opened under (`payroll_batch.payroll_cycle_id`), null on
   * every run created before that column and on any run whose caller named no cycle.
   *
   * It is what lets the form tell an "Advance Salary" run from a "Mid-Month" one — both are run_type
   * 'off_cycle', so `runType` cannot, and attaching a Mid-Month entry to the Advance Salary run would pay
   * it there. The server applies the identical rule at generate time (`collectableCycleIds`).
   */
  payrollCycleId: string | null;
};

export type TxnPayItem = {
  appliedCompanyIds?: string[] | null;
  id: string;
  code: string;
  name: string;
  description?: string | null;
  nonPayable?: boolean;
  kind: string;
  /** 2da9937a — this item works its own amount out from its rule, so the Amount box is not the
   *  operator's to fill. Resolved on the server (payRuleDerivesAmount) from the stored rule. */
  derives: boolean;
  formulaBuilder?: boolean;
  /** aac17dd0 — the single Add/Edit form may offer a typed Amount on this item: its rule is a formula
   *  ("Calculated by Formula" or a Pay Formula Builder Formula ID). Resolved on the server. */
  amountEntryAllowed?: boolean;
  /** Which quantity that rule needs keyed (payRuleInputUnit). null ⇒ none. */
  inputUnit: ItemInputUnit;
  /** c11e81aa — may a one-off on this item be recorded day by day, or is its figure one figure for the
   *  month? Resolved on the server (payRuleAllowsDayByDay) from the stored rule, exactly as the two
   *  above are: a fixed-amount item and an item with no rule at all are indistinguishable from
   *  `derives`/`inputUnit` alone, and only one of them may be keyed per day. */
  variesByDay: boolean;
  /** 34062f81 — the item's formula reads Calendar Days in the Month, which a dated line takes from its own
   *  Effective Date. Only drives an explanatory line on screen; resolved on the server
   *  (payRuleReadsOperand). Optional so callers that predate it read as "no". */
  readsCalendarDays?: boolean;
  /** 7fbcc1e0 — a per-day item priced at the EMPLOYEE's own daily rate (isEmployeeDailyRateRule, on the server). Only
   *  labels the item and explains the server's figure; optional so callers that predate it read as "no". */
  employeeDailyRate?: boolean;
  /** 7fbcc1e0 (plan revision 2) — a pay item with no calculation of its own (no rule, or a fixed one;
   *  payRuleUsesProfileDailyRate, on the server): a DAILY-PAID employee's Days on it are priced at their profile daily
   *  rate. Tells the screen to ask whether the picked employee is paid by the day; the server decides the figure.
   *  Optional so callers that predate it read as "no". */
  profileDailyRate?: boolean;
  /** 0f4f9b77 — may a one-off on this item be keyed in Minutes (payRuleAcceptsMinutes, on the server)? True for a Pay
   *  Formula Builder item (the minutes are its formula's Input, as keyed) and an item whose amount is typed (the minutes
   *  are kept as the record); false for an item priced per hour, per day or by its own formula, which keeps its unit.
   *  Optional so callers that predate it read as "no". */
  minutesAllowed?: boolean;
};

export type TxnCompany = { id: string; name: string; currency: string | null };

/**
 * c11e81aa — ONE CONFIGURED PAY CYCLE, from Payroll → Settings → Payroll Cycles.
 *
 * This is what the entry form's "Pay cycle" field offers, and it is a different thing from `TxnBatch`:
 * a cycle is a CONFIGURATION that exists whether or not anybody has run payroll, a batch is a RUN that
 * happened. The screen used to offer the second and call it the first, which is why an entry for a future
 * month could not name a cycle at all.
 *
 * `runType` is the only thing that ties the two together: a payroll_batch stores no cycle id, so a run
 * belongs to a cycle exactly when their run types match within the company (the same rule the process
 * wizard resolves a company's cycle by, and the same one attach-on-generate applies server-side).
 */
export type TxnPayrollCycle = {
  id: string;
  companyId: string;
  /** The operator's own name for it ("Monthly Salary", "Mid-Month", "Bonus Run") — never `cycle.<runType>`. */
  name: string;
  runType: TxnBatch['runType'];
};

/** True when a batch's scope includes this employment (empty/null scope ⇒ whole company). Mirrors the
 *  server's resolveBatchScopeFilter membership rule; the service re-checks it authoritatively. */
function batchIncludesEmployee(b: TxnBatch, emp: TxnEmployee): boolean {
  const empIds = b.scope?.employmentIds ?? [];
  const deptIds = b.scope?.departmentIds ?? [];
  if (empIds.length === 0 && deptIds.length === 0) return true;
  if (empIds.includes(emp.employmentId)) return true;
  if (emp.departmentId && deptIds.includes(emp.departmentId)) return true;
  return false;
}

/** The create/edit form's own state. `mode` decides which action the Save button calls; `sourceId` is the
 *  row a Duplicate was copied FROM, kept only so the form can warn about an identical copy. */
type FormState = {
  mode: 'create' | 'edit';
  id: string | null;
  sourceId: string | null;
  payPeriod: string;
  batchId: string;
  /** c11e81aa — the CONFIGURED Pay Cycle the operator picked (payroll_cycle.id). '' means "no cycle
   *  named", which is a real answer and the one a form opens on. Distinct from `batchId`, a RUN. */
  cycleId: string;
  /**
   * c11e81aa — HAS THE OPERATOR TOUCHED THE PAY CYCLE FIELD ON THIS FORM?
   *
   * An EDIT submits `intended_cycle_id` only when this is true. The select is always rendered and always
   * has a value, so its value alone cannot say whether anybody chose it — and reading it as a choice
   * would let "change the amount on a 2025 row" silently stamp a cycle that row never had. The flag is
   * set by the field's own onChange and by nothing else, so it means exactly what it says.
   */
  cycleTouched: boolean;
  /** c11e81aa — on an EDIT, the run this row is already attached to (null while it is period-keyed).
   *  A row that is already on a run has its cycle decided; the field shows it and refuses to move it. */
  attachedBatchId: string | null;
  item: string;
  txnDate: string;
  amount: string;
  quantity: string;
  unit: string;
  notes: string;
  /** 7fbcc1e0 (plan revision 2) — an EDIT of a row keyed Day by day (IndividualTxnDetail.entry): its preview reads a
   *  daily-paid employee's profile rate on the row's own date, as the save does. Absent ⇒ Lump Sum. */
  entry?: 'lump' | 'daily';
};

/**
 * 4e403268 — DAY-BY-DAY entry state.
 *
 * TWO SEPARATE STATES, NOT ONE WIDENED OBJECT, and the invariant is that at most one of `form` and
 * `daily` is ever non-null. That is a discriminated union expressed as a state machine, and it is the
 * shape the approved plan asked for: the two modes are different machines — one row with a date and a
 * quantity, versus a header plus a LIST of dated lines — and folding them into one object with a mode
 * flag means every existing read of `form.txnDate` has to start asking which mode it is in. Keeping them
 * apart costs one extra `useState` and leaves the lump-sum path, which is the one production data and the
 * existing tests depend on, byte-for-byte unchanged.
 *
 * The header (month, run, pay item) is duplicated rather than shared for the same reason: switching modes
 * CONVERTS one into the other, carrying the header across, so there is never a moment where two objects
 * disagree about which month is being keyed.
 *
 * Edit is deliberately lump-sum only. An existing row IS one day; opening five days to edit one of them
 * would be a grid that can delete rows the operator never opened.
 */
type DailyState = {
  payPeriod: string;
  batchId: string;
  /** c11e81aa — the same pick as FormState.cycleId, carried across the mode switch with the rest of the
   *  header. A grid is ONE entry keyed across dates, so it has one cycle, not one per line. */
  cycleId: string;
  item: string;
  lines: DayLine[];
};

const EMPTY_PANEL: TxnPanel = {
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

const PAGE_SIZE = 20;
const EMPLOYEE_CAP = 50;

type SortKey = 'payPeriod' | 'txnDate' | 'kind' | 'amount' | 'status';

export function TxnWorkspace({
  employees,
  batches,
  companies,
  payItems,
  payrollCycles,
  processHref,
  currentPeriod,
  panelDefaultOpen,
  panelCookieKey,
}: {
  employees: TxnEmployee[];
  batches: TxnBatch[];
  companies: TxnCompany[];
  payItems: TxnPayItem[];
  /** c11e81aa — the ACTIVE configured Pay Cycles of every company in scope, resolved on the server from
   *  the same catalogue the process wizard runs against. Empty for a company that has configured none, in
   *  which case the Pay cycle field falls back to naming the month's existing runs exactly as before. */
  payrollCycles: TxnPayrollCycle[];
  processHref: string;
  /** f1564110 Phase 3 — with the kernel paying these rows, a NEW payable row must name a master item. */
  requireComponent: boolean;
  /** Today's month in the TENANT timezone, resolved on the server. Deriving it in the browser would put
   *  a transaction in the wrong month for anyone whose device clock sits in a different day. */
  currentPeriod: string;
  /** 49e7e0a2 — the employee panel's persisted collapse state, resolved from the cookie on the server. */
  panelDefaultOpen: boolean;
  panelCookieKey: string;
}) {
  const t = useTranslations('payroll.transactions.individual');
  const effectiveDateHintId = useId();
  const dailyMonthHintId = useId();

  const [selectedId, setSelectedId] = useState('');
  const itemCompanyId = employees.find(employee => employee.employmentId === selectedId)?.companyId;
  const itemOptions = useMemo<ItemOption[]>(() => {
    const master: ItemOption[] = payItems
      .filter((c) => COMPONENT_KIND_TO_TXN[c.kind] != null && (c.appliedCompanyIds == null || !!itemCompanyId && c.appliedCompanyIds.includes(itemCompanyId)))
      .map((c) => ({
        value: `c:${c.id}`,
        label: `${c.code} — ${c.name}`,
        kind: COMPONENT_KIND_TO_TXN[c.kind],
        fromMaster: true,
        nonPayable: c.nonPayable || c.kind === 'non_payable',
        searchDescription: c.description ?? undefined,
        derives: c.derives,
        formulaBuilder: c.formulaBuilder===true,
        amountEntryAllowed: c.amountEntryAllowed===true,
        inputUnit: c.inputUnit,
        variesByDay: c.variesByDay,
        readsCalendarDays: c.readsCalendarDays === true,
        employeeDailyRate: c.employeeDailyRate === true,
        profileDailyRate: c.profileDailyRate === true,
        minutesAllowed: c.minutesAllowed === true,
      }));
    return master;
  }, [payItems, itemCompanyId]);
  const itemByValue = useMemo(() => {
    // Existing componentless ledger rows can still be edited with their original kind.
    const legacy = KINDS.map((kind): ItemOption => ({
      value: `k:${kind}`, label: t(`kindLabel.${kind}`), kind, fromMaster: false,
      // 0f4f9b77 — a componentless row's amount is typed, so it may record Minutes like any other typed item.
      derives: false, inputUnit: null, variesByDay: true, readsCalendarDays: false, minutesAllowed: true,
    }));
    return new Map([...itemOptions, ...legacy].map(option => [option.value, option]));
  }, [itemOptions, t]);
  const defaultItemValue = '';

  // ── Left panel: filters + selection ──
  // A single-company admin has their one company chosen for them (an initialiser, not an effect —
  // the effect version rendered an empty dropdown for one frame first).
  //
  // 009c8a37 — NAMED, because Reset now has to restore it. Blanking Company on reset would drop a
  // one-company tenant onto an empty select that their own dropdown does not even offer a blank for
  // (`companies.length > 1 && <option value="">`), i.e. a state they cannot get back out of.
  const defaultCompanyId = companies.length === 1 ? companies[0]!.id : '';
  const [companyId, setCompanyId] = useState(defaultCompanyId);
  const [businessUnitFilter, setBusinessUnitFilter] = useState('');
  const [deptFilter, setDeptFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  /**
   * e1e33ca0 — the PAYROLL MONTH, and it stays in THIS component scope on purpose.
   *
   * Its control moved to the transaction toolbar (see the itemised-listing header below), but the state
   * did not, because three other things read it: `panelKey` refetches the right-hand panel off it,
   * and `startCreate` / `switchToDaily` seed a new entry's month from it. Pushing it into a toolbar
   * sub-component with its own state would silently break the "Add opens on the month you set" carry-over.
   *
   * It has NEVER filtered the employee list — it narrows the selected person's transactions. That is the
   * whole complaint the move answers, and it is why it is no longer among the employee filters.
   */
  const [periodFilter, setPeriodFilter] = useState('');
  const [query, setQuery] = useState('');

  /** 009c8a37 — the More-filters fold. Closed on arrival, remembered while the screen is open, and
   *  deliberately not persisted; same reasoning as the shared panel's copy. */
  const [filtersOpen, setFiltersOpen] = useState(false);

  // ── Right panel: the selected employee's transactions ──
  const [panelState, setPanelState] = useState<{ key: string; panel: TxnPanel }>({ key: '', panel: EMPTY_PANEL });
  const [reloadNonce, setReloadNonce] = useState(0);
  const [rowQuery, setRowQuery] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('payPeriod');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(0);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // ── 49e7e0a2 — what a save onto the resolved run would make out of date, and what a save already did ──
  const [impactState, setImpactState] = useState<{ key: string; impact: TxnBatchImpact | null }>({
    key: '',
    impact: null,
  });
  /** The processed run a save has just marked for recalculation. Set from the ACTION's own report, so it
   *  can never claim a mark for a save that did not land. */
  const [recalcBatchId, setRecalcBatchId] = useState<string | null>(null);

  // ── The form ──
  const [form, setForm] = useState<FormState | null>(null);
  /** 4e403268 — the day-by-day grid. Mutually exclusive with `form`; see the DailyState doc. */
  const [daily, setDaily] = useState<DailyState | null>(null);
  const [formBaseline, setFormBaseline] = useState<string>('');
  const [formError, setFormError] = useState<string | null>(null);
  /**
   * r256 — THE ONE CONFIRMATION, AND THE SAVE IT IS ASKING ABOUT.
   *
   * r255 put a message on screen and then a separate "Add {employee} to this run" button beside it, and
   * the reporter rejected exactly that: they want to be asked once, with Continue and Cancel, at the
   * point of save. So the refusal no longer becomes an error the operator has to act on — it becomes this
   * question, and answering it re-runs the save that raised it.
   *
   * `detail` is the ACTION's own report and nothing else: the run and the employee are the pair the
   * SERVICE refused, so the screen can never offer to widen a run it merely guessed at, and the prompt is
   * only ever built when the service said widening would help (`canAddToRun`).
   *
   * `retry` IS THE SAME SAVE, CONFIRMED — a closure over the very submit that failed, so Continue cannot
   * become a second write path that drifts from the first. It is why the entry form stays open and
   * untouched underneath: the values it re-sends are the values the operator is still looking at.
   */
  const [scopeConfirm, setScopeConfirm] = useState<{ detail: TxnScopeConfirm; retry: () => void } | null>(null);
  /** 4e403268 — the listing's shape: the flat line-per-row list, or grouped by month + pay item with the
   *  days one click away. Flat stays the default so nobody's screen changes under them. */
  const [listView, setListView] = useState<'flat' | 'grouped'>('flat');
  const [expandedGroupKey, setExpandedGroupKey] = useState<string | null>(null);
  const [pendingEmployeeId, setPendingEmployeeId] = useState<string | null>(null);
  /** c11e81aa — the unsaved-changes gate's SECOND question: the operator is dismissing the entry prompt
   *  with work in it. See `requestCloseForm`. Mutually exclusive with `pendingEmployeeId` in practice —
   *  the employee list is behind the prompt's backdrop while a form is open. */
  const [pendingClose, setPendingClose] = useState(false);
  const [isPending, startTransition] = useTransition();

  /**
   * The dependent filters are cleared IN THE HANDLERS, not in effects. A department belongs to one
   * business unit and a business unit to one company, so a stale narrower pick must not survive a
   * wider change — but doing that in an effect means React renders once with the impossible
   * combination before correcting it, and the lint rule that flags it is right. One handler each,
   * cleared before the render that shows the new options.
   */
  const changeCompany = (id: string) => {
    setCompanyId(id);
    setBusinessUnitFilter('');
    setDeptFilter('');
  };
  const changeBusinessUnit = (id: string) => {
    setBusinessUnitFilter(id);
    setDeptFilter('');
  };
  /**
   * 009c8a37 — this screen had no Reset; the other six did. It clears the search AND the four hidden
   * narrowers in one click, which is the consistency the request asks for.
   *
   * It does NOT clear the payroll month: that box is no longer on this panel (e1e33ca0) and belongs to
   * the transaction toolbar's own Clear. A Reset that silently changed which month's transactions were
   * on screen would be reaching across the very separation these two items exist to draw.
   */
  const resetEmployeeFilters = () => {
    setQuery('');
    setCompanyId(defaultCompanyId);
    setBusinessUnitFilter('');
    setDeptFilter('');
    setStatusFilter('');
  };
  /**
   * 009c8a37 — how many of the FOLDED-AWAY choices are narrowing the list.
   *
   * Company counts only when it differs from `defaultCompanyId`. On a one-company tenant that field is
   * pre-set and cannot be cleared, so counting it would pin a permanent "1 on" beside More filters and
   * teach the reader to ignore the badge — the opposite of what a count is for.
   */
  const activeFilterCount = [
    companyId === defaultCompanyId ? '' : companyId,
    businessUnitFilter,
    deptFilter,
    statusFilter,
  ].filter(Boolean).length;

  const byId = useMemo(() => new Map(employees.map((e) => [e.employmentId, e])), [employees]);
  const selected = selectedId ? (byId.get(selectedId) ?? null) : null;
  // ad6ed930 — the selected employee's last day, when they have one.
  const leftOn = selected?.leftOn ?? null;
  const leaver = !!selected?.hasLeft && leftOn != null;
  /**
   * Resolve a refusal key to the operator's sentence. The after-the-last-day refusal names the date: the server's
   * own (errorValues.leftOn) when it sent one, else the selected employee's, which is the same fact read for the list.
   */
  const tErr = (key: string, values?: Record<string, string>): string => {
    if (key === 'txnAfterLeavingDate') {
      const date = values?.leftOn ?? leftOn;
      if (date) return t('txnAfterLeavingDate', { date: formatDate(date) });
    }
    // 7fbcc1e0 — the employee-daily-rate refusals name the person and the date the rate was read on.
    if ((key === 'dailyRateNotDaily' || key === 'dailyRateMissing') && values?.date) {
      return t(key, { employee: values.employee ?? '', date: formatDate(values.date) });
    }
    return t(key as never, values as never);
  };
  const currencyOf = useMemo(() => new Map(companies.map((c) => [c.id, c.currency])), [companies]);
  const currency = selected ? (currencyOf.get(selected.companyId) ?? null) : null;
  const rm = useCallback((v: string | number) => formatMoney(v, currency), [currency]);

  /**
   * 510f4bd1 — THE EMPLOYEE-LEVEL FACT, and it is the authoritative one: the processed runs that name this
   * employment in their own `recalc_employment_ids`. Exactly what `closeBatch` refuses on and what the
   * Reprocess screen arrives pre-ticked with, so the three surfaces cannot disagree.
   *
   * Derived from `batches` (already loaded for the entry form) rather than from the rows on screen, and
   * that is the whole point: DELETING the last transaction on a run leaves no row to label, and an
   * attendance-driven recompute never touched a row at all. Both leave the mark, and both survive an
   * employee switch and a page reload — unlike the transient `recalcBatchId` banner below, which reports
   * what THIS session just did.
   */
  const reprocessRuns = useMemo(
    () =>
      selectedId
        ? batches.filter(
            (b) =>
              b.status === 'processed' &&
              b.needsRecalcAt != null &&
              (b.recalcEmploymentIds ?? []).includes(selectedId),
          )
        : [],
    [batches, selectedId],
  );

  const inCompany = useMemo(
    () => (companyId ? employees.filter((e) => e.companyId === companyId) : employees),
    [employees, companyId],
  );
  const businessUnitOptions = useMemo(() => {
    return organisationFilterChoices(inCompany.map(e=>({id:e.businessUnitId,name:e.businessUnit,code:e.businessUnitCode})));
  }, [inCompany]);
  const departmentOptions = useMemo(() => {
    const src = businessUnitFilter ? inCompany.filter((e) => e.businessUnitId === businessUnitFilter) : inCompany;
    return organisationFilterChoices(src.map(e=>({id:e.departmentId,name:e.department,code:e.departmentCode})));
  }, [inCompany, businessUnitFilter]);

  const filteredEmployees = useMemo(() => {
    const q = query.trim().toLowerCase();
    let base = companyId ? employees.filter((e) => e.companyId === companyId) : employees;
    if (businessUnitFilter) base = base.filter((e) => e.businessUnitId === businessUnitFilter);
    if (deptFilter) base = base.filter((e) => e.departmentId === deptFilter);
    if (statusFilter) base = base.filter((e) => e.status === statusFilter);
    if (q) base = base.filter((e) => e.name.toLowerCase().includes(q) || (e.employeeCode ?? '').toLowerCase().includes(q));
    return base;
  }, [employees, query, companyId, businessUnitFilter, deptFilter, statusFilter]);
  const visibleEmployees = useMemo(() => filteredEmployees.slice(0, EMPLOYEE_CAP), [filteredEmployees]);
  const capped = filteredEmployees.length > EMPLOYEE_CAP;

  // ── Load the selected employee's transactions ON DEMAND ──
  // The fetched panel is stored WITH the key it answers and "is this current?" is derived rather than
  // tracked in a second state, so a slow response for a previously-selected employee can never paint over
  // the one now on screen. `reloadNonce` is part of the key so a write can force a refetch of the SAME key.
  const panelKey = selected ? `${selected.companyId}|${selected.employmentId}|${periodFilter}|${reloadNonce}` : '';
  useEffect(() => {
    if (!panelKey) return;
    let live = true;
    const [cid, eid, period] = panelKey.split('|');
    fetchEmployeeTxnPanelAction({ companyId: cid!, employmentId: eid!, payPeriod: period })
      .then((panel) => {
        if (live) setPanelState({ key: panelKey, panel });
      })
      .catch(() => {
        // A failed read must never block entry — the panel reports nothing and the form still works.
        if (live) setPanelState({ key: panelKey, panel: EMPTY_PANEL });
      });
    return () => {
      live = false;
    };
  }, [panelKey]);
  const panel = panelState.key === panelKey ? panelState.panel : EMPTY_PANEL;
  const panelLoading = panelKey !== '' && panelState.key !== panelKey;
  const refreshPanel = () => setReloadNonce((n) => n + 1);

  /** Everything about HOW the listing is being viewed — page, search, which row is expanded, a delete
   *  waiting for confirmation — belongs to the employee and month being viewed, so it is cleared by
   *  the two handlers that change them rather than by an effect watching them. An effect would leave a
   *  pending delete confirmation on screen for one render after the row it belongs to is gone. */
  const resetListingView = () => {
    setPage(0);
    setRowQuery('');
    setExpandedId(null);
    setExpandedGroupKey(null);
    setConfirmDeleteId(null);
    setRecalcBatchId(null);
  };
  const changePeriodFilter = (period: string) => {
    setPeriodFilter(period);
    resetListingView();
  };
  /**
   * e1e33ca0 — the toolbar's Clear: empty the month and the transaction search together and bring back
   * every month. It goes through `changePeriodFilter` rather than `setPeriodFilter` so it cannot drift
   * from what typing a month does — `resetListingView` already blanks `rowQuery` and the page, so the
   * two calls after it are what makes the intent readable rather than a second mechanism.
   */
  const clearListingFilters = () => {
    changePeriodFilter('');
    setRowQuery('');
    setPage(0);
  };

  const sortedRows = useMemo(() => {
    const q = rowQuery.trim().toLowerCase();
    const matched = q
      ? panel.rows.filter(
          (r) =>
            // c11e81aa — THE NOTE IS STILL MATCHED even though it left the listing for the View prompt.
            // Narrowing the predicate to what a column shows would silently stop finding rows by the
            // remark somebody typed on them, which is the one thing a free-text search is used for here.
            (r.notes ?? '').toLowerCase().includes(q) ||
            // …and the two the Pay item and Description columns now show, or a search for "OT1_5"
            // would match nothing on a screen that prints it.
            (r.componentCode ?? '').toLowerCase().includes(q) ||
            (r.componentName ?? '').toLowerCase().includes(q) ||
            r.kind.toLowerCase().includes(q) ||
            r.txnDate.includes(q) ||
            r.payPeriod.includes(q) ||
            r.amount.includes(q),
        )
      : panel.rows;
    const dir = sortDir === 'asc' ? 1 : -1;
    const val = (r: TxnPanelRow): string | number => {
      switch (sortKey) {
        case 'amount':
          return Number(r.amount);
        case 'kind':
          // c11e81aa — the column is headed Payroll item and now PRINTS the pay item code, so it sorts by
          // the code. Sorting by the ledger kind while showing the code is the same class of fault as
          // labelling the column Payroll item and showing the kind, which is what this item is about.
          return r.componentCode ?? r.kind;
        case 'status':
          return r.status;
        case 'txnDate':
          return r.txnDate;
        case 'payPeriod':
        default:
          return r.payPeriod;
      }
    };
    return [...matched].sort((a, b) => {
      const av = val(a);
      const bv = val(b);
      if (av < bv) return -1 * dir;
      if (av > bv) return 1 * dir;
      // Within a month the transaction date is the reading order, then id for a deterministic tiebreak.
      if (a.txnDate !== b.txnDate) return a.txnDate < b.txnDate ? -1 : 1;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
  }, [panel.rows, rowQuery, sortKey, sortDir]);

  /**
   * 4e403268 — the same rows, grouped by month + pay item.
   *
   * Built from `sortedRows` rather than from `panel.rows` on purpose: the search box has to narrow the
   * grouped view too, or typing a remark would silently change which days a total is over without changing
   * the total's label. The grouping's own ordering (newest month, then pay item code) then applies —
   * the column sort belongs to the flat list, where a column exists to sort by.
   */
  const groups = useMemo(() => buildTxnGroups(sortedRows), [sortedRows]);

  /**
   * c11e81aa — the row View is showing, resolved from the panel rather than from the page on screen.
   *
   * `panel.rows` and not `pageRows`: the prompt outlives a page change or a search keystroke, and a
   * lookup that silently returned nothing would close it with no explanation.
   */
  const viewRow = expandedId ? (panel.rows.find((r) => r.id === expandedId) ?? null) : null;
  // View uses the authorized recorded cycle reference, including archived catalogue entries.
  // A known-but-unavailable batch name must never fall through to a different intended cycle.
  const viewCycleName = viewRow?.batchCycleId != null
    ? viewRow.batchCycleName || t('cycleUnavailable')
    : viewRow?.intendedCycleId != null
      ? viewRow.intendedCycleName || t('cycleUnavailable')
      : viewRow?.runType
        ? t(`cycle.${viewRow.runType}` as never)
        : t('pendingRun');

  const pageCount = Math.max(1, Math.ceil(sortedRows.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const pageRows = useMemo(
    () => sortedRows.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE),
    [sortedRows, safePage],
  );

  const toggleSort = (key: SortKey) => {
    if (key === sortKey) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(key);
      setSortDir(key === 'payPeriod' || key === 'txnDate' ? 'desc' : 'asc');
    }
  };

  // ── Form target resolution: which run (if any) a new/edited row lands on ──
  // 4e403268 — one month for whichever entry machine is open. The two are mutually exclusive, so this
  // reads the open one; everything downstream (eligible runs and the derived figure) is
  // written once and serves both modes rather than being duplicated per mode.
  const formPeriod = form?.payPeriod ?? daily?.payPeriod ?? '';
  const eligibleBatches = useMemo(() => {
    if (!selected || !isPeriod(formPeriod)) return [];
    return batches
      .filter((b) => b.companyId === selected.companyId && b.payPeriod === formPeriod && batchIncludesEmployee(b, selected))
      .sort((a, b) => (a.runType === b.runType ? a.runSeq - b.runSeq : a.runType < b.runType ? -1 : 1));
  }, [batches, selected, formPeriod]);
  const cycleLabel = (b: TxnBatch) => `${t(`cycle.${b.runType}`)}${b.runSeq > 1 ? ` #${b.runSeq}` : ''}`;

  /**
   * c11e81aa — THE CYCLES THIS EMPLOYEE'S ENTRY MAY NAME: the configured catalogue of their company.
   *
   * Not filtered by month and not filtered by whether a run exists, because neither is a fact about a
   * cycle — that is precisely the conflation the old field made. An empty list means the company has no
   * configured cycles at all, and the field falls back to naming existing runs (see the select below).
   */
  const companyCycles = useMemo(
    () => (selected ? payrollCycles.filter((c) => c.companyId === selected.companyId) : []),
    [payrollCycles, selected],
  );

  /**
   * c11e81aa — the run an EDIT's row is already attached to, when it is on one.
   *
   * An attached row's cycle is a fact, not a choice: it is on that run, and this ledger's edit path has
   * never moved a row between runs (it cannot even move it between months). So the field shows the run's
   * own cycle and is disabled, rather than offering a change the service would refuse.
   */
  const editingRun = useMemo(
    () =>
      form?.mode === 'edit' && form.attachedBatchId
        ? (batches.find((b) => b.id === form.attachedBatchId) ?? null)
        : null,
    [form, batches],
  );
  const cycleLocked = editingRun != null;

  /**
   * c11e81aa — THE CYCLE THIS SAVE NAMES. THE OPERATOR'S PICK, AND NOTHING ELSE.
   *
   * THERE IS DELIBERATELY NO DEFAULT. An earlier draft of this control defaulted to the sole existing
   * run's cycle, else the company's regular cycle, else the first configured one — which meant the field
   * could never read empty and every save stamped an intent onto the row whether or not anybody had
   * chosen it. On an EDIT that is a pay-affecting lie about what the operator did: changing an amount on
   * a row keyed before this feature existed would have written a cycle nobody picked.
   *
   * '' IS A REAL, REACHABLE ANSWER and it means "name no cycle" — precisely what every row on production
   * carries, and precisely what the month's regular run collects. The select below offers it as its first
   * option, so choosing it is one click and it is where a new form starts.
   */
  const resolvedCycleId = useMemo(() => {
    if (!form && !daily) return '';
    // An attached row's cycle is a FACT: show the run's own, and refuse to move it (the control is
    // disabled and nothing is submitted for it). Fall back to the run's type only for a legacy batch that
    // predates `payroll_cycle_id` — there is no other way to name its cycle, and it is display only.
    if (editingRun) {
      return (
        (editingRun.payrollCycleId && companyCycles.find((c) => c.id === editingRun.payrollCycleId)?.id) ||
        companyCycles.find((c) => c.runType === editingRun.runType)?.id ||
        ''
      );
    }
    const picked = form?.cycleId ?? daily?.cycleId ?? '';
    return picked && companyCycles.some((c) => c.id === picked) ? picked : '';
  }, [form, daily, companyCycles, editingRun]);
  const resolvedCycle = useMemo(
    () => (resolvedCycleId ? (companyCycles.find((c) => c.id === resolvedCycleId) ?? null) : null),
    [resolvedCycleId, companyCycles],
  );

  /**
   * The run a save will land on, DERIVED rather than stored.
   *
   * This was an effect that wrote the resolved id back into form state, and deriving it is not a
   * tidy-up — a stored batchId is a second copy of something the month and the employee already
   * determine, and the window where the two disagree is a window where the row is written against a
   * run that no longer covers this employee. There is no such window if it is never stored.
   *
   * c11e81aa — THREE ANSWERS, IN ORDER, AND THE MIDDLE ONE IS WHY THE RUN PICKER IS STILL HERE:
   *
   *   1. the operator's EXPLICIT run pick, while it is still an eligible run. A month can hold two runs
   *      of one cycle (run_seq 2 and 3), which no cycle choice can tell apart — so the picker that has
   *      always resolved that ambiguity stays, offered whenever the month has more than one run;
   *   2. else, with a cycle chosen, the run OPENED UNDER THAT CYCLE. By id, never by run type: three
   *      default cycles are run_type 'off_cycle', so a type match would attach a "Mid-Month" entry to an
   *      "Advance Salary" run and pay it there. A legacy run with no cycle id can still claim a chosen
   *      REGULAR cycle, because a period holds at most one regular run and it collects those rows anyway
   *      (`collectableCycleIds`, core/payroll.ts) — mirroring the server keeps the two from disagreeing;
   *   3. else the pre-cycle derivation VERBATIM: the sole eligible run, or none.
   *
   * Resolving to none is no longer a dead end: the row carries the chosen cycle and the eventual run of
   * that cycle collects it (0441).
   */
  const resolvedBatchId = useMemo(() => {
    if (!form && !daily) return '';
    const picked = form?.batchId ?? daily?.batchId ?? '';
    if (picked && eligibleBatches.some((b) => b.id === picked)) return picked;
    if (resolvedCycle) {
      return (
        eligibleBatches.find((b) => b.payrollCycleId === resolvedCycle.id)?.id ??
        (resolvedCycle.runType === 'regular'
          ? (eligibleBatches.find((b) => b.runType === 'regular' && b.payrollCycleId == null)?.id ?? '')
          : '')
      );
    }
    return eligibleBatches.length === 1 ? eligibleBatches[0].id : '';
  }, [form, daily, eligibleBatches, resolvedCycle]);

  /**
   * WHEN THE "THIS IS WAITING FOR A RUN" NOTICE IS TRUE — two conditions, because there are now two ways
   * to be waiting and one message fits neither on its own.
   *
   *  • `periodKeyed` is the ORIGINAL, VERBATIM: the month has no run at all, and the money will ride the
   *    month's regular run whenever it is created. That copy is still exactly right for a row that names
   *    no cycle, which is what a form starts on.
   *  • `awaitingCycleRun` is c11e81aa's: a cycle IS named and no run has been opened under it. A month
   *    with a regular run but no Bonus run leaves an entry marked Bonus waiting exactly as a runless
   *    month does, and telling that operator the regular run will pay it would be false.
   *
   * Neither is "resolvedBatchId is empty", which would also fire when the month has several runs and the
   * operator has picked none — there the row is genuinely period-keyed, but "no draft run yet for this
   * month" is a false statement about a month that visibly has runs, so that case stays silent as it
   * always has.
   */
  const periodKeyed = isPeriod(formPeriod) && eligibleBatches.length === 0;
  const awaitingCycleRun = isPeriod(formPeriod) && resolvedCycle != null && resolvedBatchId === '';
  const showWaitingNotice = awaitingCycleRun || (periodKeyed && resolvedCycle == null);

  /** The run a save would land on, as a batch record (not just its id) — the form needs its status. */
  const targetBatch = useMemo(
    () => (resolvedBatchId ? (eligibleBatches.find((b) => b.id === resolvedBatchId) ?? null) : null),
    [resolvedBatchId, eligibleBatches],
  );
  const targetProcessed = targetBatch?.status === 'processed';

  /**
   * Fetch what the target run has already sent downstream, but ONLY when the target is processed — a
   * draft run has produced no payslip, no bank file and no statutory return, so there is nothing to warn
   * about and no reason to spend a round trip finding that out.
   *
   * Stored WITH the key it answers and "is this current?" DERIVED, exactly as the employee panel above
   * does it, and for the same two reasons: a slow reply for a run the operator has moved off can never
   * paint over the one on screen, and clearing on a key change needs no synchronous setState inside the
   * effect (which is a cascading render, and which the lint rightly refuses).
   */
  const impactKey = targetProcessed && resolvedBatchId ? resolvedBatchId : '';
  useEffect(() => {
    if (!impactKey) return;
    let live = true;
    fetchBatchImpactAction({ batchId: impactKey })
      .then((r) => {
        if (live) setImpactState({ key: impactKey, impact: r?.batchId === impactKey ? r : null });
      })
      .catch(() => {
        // A failed read must never block entry. The "this run is processed" warning below does not depend
        // on it — only the extra detail about the payment file and the statutory returns does.
        if (live) setImpactState({ key: impactKey, impact: null });
      });
    return () => {
      live = false;
    };
  }, [impactKey]);
  const impact = impactState.key === impactKey ? impactState.impact : null;

  // ── 2da9937a — the amount the PAY ITEM works out, when it is not the operator's to type ──
  const pickedItem = form ? (itemByValue.get(form.item) ?? null) : daily ? (itemByValue.get(daily.item) ?? null) : null;
  const formulaBuilder = pickedItem?.formulaBuilder===true;
  // aac17dd0 — an inline "Calculated by Formula" item also offers Amount on the single form (never Day by Day).
  const inlineFormula = pickedItem?.amountEntryAllowed===true && !formulaBuilder;
  /** The operator chose Amount on a formula item: the typed figure is paid and the formula is not used. */
  const amountMode = form != null && allowsAmountEntry(pickedItem) && form.unit==='amount';

  // ── 7fbcc1e0 (plan revision 2) — is the picked employee PAID BY THE DAY this month? ──
  /**
   * Asked only for a pay item with no calculation of its own (TxnPayItem.profileDailyRate): for a daily-paid employee
   * a Days entry on it is priced at their profile daily rate, so the screen must know before anything is keyed whether
   * the Amount box is the operator's. The answer is the server's (the rate in force on the month's last day, and the
   * working days the payroll already pays automatically), stored WITH its key like every read on this screen. Null ⇒
   * not paid by the day then (or not known): the entry stays typed exactly as before. The save prices on the server
   * regardless, so a stale or failed answer can change what is SHOWN, never what is stored.
   */
  const profileBasisKey =
    pickedItem?.profileDailyRate === true && pickedItem.fromMaster && selected && isPeriod(formPeriod)
      ? [selected.employmentId, selected.companyId, formPeriod].join('|')
      : '';
  const [profileBasisState, setProfileBasisState] = useState<{ key: string; basis: TxnDailyRateBasis | null }>({ key: '', basis: null });
  useEffect(() => {
    if (!profileBasisKey) return;
    let live = true;
    const [employmentId, companyId, payPeriod] = profileBasisKey.split('|');
    fetchEmployeeDailyRateBasisAction({ employmentId: employmentId!, companyId: companyId!, payPeriod: payPeriod! })
      .then((basis) => {
        if (live) setProfileBasisState({ key: profileBasisKey, basis });
      })
      .catch(() => {
        if (live) setProfileBasisState({ key: profileBasisKey, basis: null });
      });
    return () => {
      live = false;
    };
  }, [profileBasisKey]);
  const profileBasis = profileBasisKey !== '' && profileBasisState.key === profileBasisKey ? profileBasisState.basis : null;
  /** The picked employee is paid by the day this month and the picked item has no calculation of its own. */
  const profileDaily = profileBasis != null;
  /** …and the entry is keyed in Days (the grid always is), so the server prices it: profile daily rate × days. */
  const profileActive = profileDaily && (form != null ? form.unit === 'days' : daily != null);

  const derives = !amountMode && (pickedItem?.derives === true || formulaBuilder || profileActive);
  /** The quantity this item's rule needs keyed, or null when it needs none (qty_rate carries its own). */
  const requiredUnit: ItemInputUnit = derives ? (profileActive ? 'days' : pickedItem!.inputUnit) : null;
  /** True once the operator has supplied that quantity — the point at which a figure can be asked for. */
  const quantityReady = formulaBuilder ? Number(form?.quantity)>0 : requiredUnit == null || (form?.unit === requiredUnit && Number(form?.quantity) > 0);
  /**
   * c11e81aa — may THIS item be keyed day by day? The answer comes off the pay item (payRuleAllowsDayByDay,
   * resolved on the server), never off the shape of the form: a fixed-amount item and an item with no rule
   * at all are identical in `derives`/`inputUnit`, and only the second may be split across dates.
   *
   * Nothing picked yet ⇒ allowed, because the default item is a real item and the gate below re-reads this
   * on every render; refusing while the picker is empty would grey the option out on arrival.
   */
  const dailyAllowed = pickedItem == null || pickedItem.variesByDay;

  /**
   * The derived figure is FETCHED, never computed here. Re-implementing a per_hour multiply in the browser
   * would be a second evaluator, and the moment a rule became a formula reading another pay item the two
   * would part company — with the difference showing up as money on a payslip. The server answers with the
   * same call the save makes, so the number on screen is the number that will be stored.
   *
   * Keyed on every input the answer depends on, stored WITH its key and "is this current?" DERIVED — the
   * same shape as the employee panel and the batch impact above, and for the same reason: a slow reply for
   * a quantity the operator has already changed must never paint over the figure now on screen.
   *
   * The key is EMPTY until the required quantity is present, so an item that calculates from hours does not
   * fire a request (and surface a refusal) while the operator is still on their way to the Hours box.
   */
  // 4e403268 — LUMP-SUM ONLY. In day-by-day mode the grid's own batched preview (below) is the single
  // source of the figures, and leaving this one armed would fire a second, differently-keyed request for
  // a quantity box that is not on screen.
  const derivedKey =
    form != null && derives && pickedItem?.fromMaster && selected && isPeriod(formPeriod) && quantityReady
      ? [
          componentIdOf(pickedItem.value) ?? '',
          selected.employmentId,
          selected.companyId,
          formPeriod,
          form?.quantity.trim() ?? '',
          form?.unit ?? '',
          // 34062f81 — the Effective Date is part of the question (`calendar_days` is its month's length),
          // so changing it re-asks and a reply for the previous date can never paint over this one.
          dayEntryDate(form?.txnDate ?? ''),
          // 7fbcc1e0 (plan revision 2) — the entry style decides the date a profile daily rate is read on.
          form?.entry ?? 'lump',
          resolvedCycleId,
          resolvedBatchId,
          // db45b286 — an amount worked out from an ORP total adds the employee's other entries: ask again after one is
          // saved or deleted, and do not add the row being edited to the total it is priced from.
          form?.mode === 'edit' ? (form.id ?? '') : '',
          String(reloadNonce),
        ].join('|')
      : '';
  const [derivedState, setDerivedState] = useState<{
    key: string;
    amount: string | null;
    /** 80728604 — what the same calculation was saved as before, when that is another amount (the warning below). */
    amountBefore?: string;
    zeroDivisor: string | null;
    error: string | null;
    /** 7fbcc1e0 — the refusal's values (the employee and date of an employee-daily-rate refusal). */
    errorValues?: Record<string, string>;
    /** 7fbcc1e0 — the server's daily rate and automatic working days, for an employee-daily-rate item. */
    dailyRate?: TxnDailyRateBasis | null;
  }>({ key: '', amount: null, zeroDivisor: null, error: null });
  useEffect(() => {
    if (!derivedKey) return;
    let live = true;
    const [componentId, employmentId, companyId, payPeriod, quantity, unit, txnDate, entry, cycleId, batchId, txnId] = derivedKey.split('|');
    previewTxnAmountAction({
      componentId: componentId!,
      employmentId: employmentId!,
      companyId: companyId!,
      payPeriod: payPeriod!,
      quantity: quantity === '' ? null : Number(quantity),
      unit: unit === '' ? null : unit!,
      txnDate: txnDate ? txnDate : null,
      ...(entry === 'daily' ? { entry: 'daily' as const } : {}),
      cycleId: cycleId || null,
      batchId: batchId || null,
      txnId: txnId || null,
      ...(formulaBuilder?{calculationMethod:'formula' as const}:{}),
    })
      .then((r) => {
        if (!live) return;
        if (!r.ok) setDerivedState({ key: derivedKey, amount: null, zeroDivisor: null, error: r.error, errorValues: r.errorValues });
        else if (!r.derived) setDerivedState({ key: derivedKey, amount: null, zeroDivisor: null, error: null });
        else setDerivedState({ key: derivedKey, amount: r.amount, amountBefore: r.amountBefore, zeroDivisor: r.zeroDivisor, error: null, dailyRate: r.dailyRate ?? null });
      })
      .catch(() => {
        // A failed read must NOT fall back to the typed amount: on a calculating item there is no typed
        // amount to fall back to, and pretending otherwise would save a zero.
        if (live) setDerivedState({ key: derivedKey, amount: null, zeroDivisor: null, error: 'derivedAmountUnavailable' });
      });
    return () => {
      live = false;
    };
  }, [derivedKey,formulaBuilder]);
  const derivedCurrent = derivedState.key === derivedKey && derivedKey !== '' ? derivedState : null;
  const derivedAmount = derives ? (derivedCurrent?.amount ?? null) : null;
  const derivedAmountBefore = derives ? derivedCurrent?.amountBefore : undefined;
  const derivedError = derives ? (derivedCurrent?.error ?? null) : null;
  const derivedZeroDivisor = derives ? (derivedCurrent?.zeroDivisor ?? null) : null;
  const derivedErrorValues = derives ? derivedCurrent?.errorValues : undefined;
  const derivedDailyRate = derives ? (derivedCurrent?.dailyRate ?? null) : null;
  const derivedPending = derives && derivedKey !== '' && derivedState.key !== derivedKey;

  // ── 4e403268 — the SAME derivation, for a whole day-by-day grid, in ONE request ──
  /**
   * The distinct (date, quantity) pairs the grid needs priced. 34062f81 — the figure depends on (item,
   * employment, company, month, quantity, unit) AND on the month of the line's own Effective Date, because
   * `calendar_days` is that month's length. Five lines of 2.00 hours on one date are one question; one day
   * dated in September and one day dated in October are two.
   */
  const dailyEntries = useMemo(() => (daily ? distinctDayEntries(daily.lines) : []), [daily]);
  /**
   * Keyed on everything the answer depends on, and the answers are stored WITH the key — the same
   * store-the-key / derive-is-this-current guard the two effects above use, for the same reason: a reply
   * for a quantity set the operator has already changed must never paint over the figures now on screen.
   * The key is empty until there is something to price, so an empty grid fires nothing.
   */
  const dailyDerivedKey =
    daily != null && derives && pickedItem?.fromMaster && selected && isPeriod(formPeriod) && dailyEntries.length > 0
      ? [
          componentIdOf(pickedItem.value) ?? '',
          selected.employmentId,
          selected.companyId,
          formPeriod,
          requiredUnit ?? '',
          // Every (date, quantity) pair is IN the key, so moving one line to another date invalidates the
          // figures on screen and a late reply for the old dates is discarded by the guard below.
          dailyEntries.map((e) => `${e.txnDate}~${e.quantity}`).join(','),
          // db45b286 — the run or cycle the grid goes to, and the entries saved since, as for the single entry above.
          resolvedCycleId,
          resolvedBatchId,
          String(reloadNonce),
        ].join('|')
      : '';
  const [dailyDerived, setDailyDerived] = useState<{
    key: string;
    amounts: Record<string, string>;
    /** 7fbcc1e0 (plan revision 2) — the profile daily rate each (date, quantity) line used, by the same key. */
    rates?: Record<string, string>;
    zeroDivisor: string | null;
    error: string | null;
    /** 7fbcc1e0 — as derivedState's. */
    errorValues?: Record<string, string>;
    dailyRate?: TxnDailyRateBasis | null;
  }>({ key: '', amounts: {}, zeroDivisor: null, error: null });
  useEffect(() => {
    if (!dailyDerivedKey) return;
    let live = true;
    const [componentId, employmentId, companyId, payPeriod, unit, entries, cycleId, batchId] = dailyDerivedKey.split('|');
    previewTxnAmountsAction({
      componentId: componentId!,
      employmentId: employmentId!,
      companyId: companyId!,
      payPeriod: payPeriod!,
      unit: unit === '' ? null : unit!,
      cycleId: cycleId || null,
      batchId: batchId || null,
      entries: entries!
        .split(',')
        .filter(Boolean)
        .map((e) => {
          const [txnDate, quantity] = e.split('~');
          return { txnDate: txnDate ?? '', quantity: quantity ?? '' };
        }),
    })
      .then((r) => {
        if (!live) return;
        if (!r.ok) setDailyDerived({ key: dailyDerivedKey, amounts: {}, zeroDivisor: null, error: r.error, errorValues: r.errorValues });
        else if (!r.derived) setDailyDerived({ key: dailyDerivedKey, amounts: {}, zeroDivisor: null, error: null });
        else {
          const amounts: Record<string, string> = {};
          const rates: Record<string, string> = {};
          for (const a of r.amounts) {
            amounts[dayEntryKey(a)] = a.amount;
            if (a.rate != null) rates[dayEntryKey(a)] = a.rate;
          }
          setDailyDerived({ key: dailyDerivedKey, amounts, rates, zeroDivisor: r.zeroDivisor, error: null, dailyRate: r.dailyRate ?? null });
        }
      })
      .catch(() => {
        // Same refusal as the single-value path: never fall back to a typed amount on a calculating item.
        if (live) setDailyDerived({ key: dailyDerivedKey, amounts: {}, zeroDivisor: null, error: 'derivedAmountUnavailable' });
      });
    return () => {
      live = false;
    };
  }, [dailyDerivedKey]);
  const dailyDerivedCurrent = dailyDerived.key === dailyDerivedKey && dailyDerivedKey !== '' ? dailyDerived : null;
  const dailyDerivedPending = derives && dailyDerivedKey !== '' && dailyDerived.key !== dailyDerivedKey;

  /**
   * ONE line's money: the item's own figure when it calculates, the typed figure when it does not.
   *
   * Null means NOT KNOWN YET (a request in flight, or a quantity that could not be priced) — and one
   * unknown line withholds the grid's total rather than showing a partial sum as if it were complete.
   */
  const dailyAmountFor = useCallback(
    (line: DayLine): string | null => {
      if (!derives) return line.amount.trim() === '' ? null : line.amount;
      const k = dayEntryKey(line);
      if (k === '') return null;
      return dailyDerivedCurrent?.amounts[k] ?? null;
    },
    [derives, dailyDerivedCurrent],
  );
  const dailyTotals = useMemo(
    () => (daily ? dayLineTotals(daily.lines, dailyAmountFor) : null),
    [daily, dailyAmountFor],
  );
  const dailyDuplicateKeys = useMemo(() => (daily ? duplicateDayLineKeys(daily.lines) : []), [daily]);

  /** What the save will post: the item's own figure when it has one, otherwise the typed amount. */
  const effectiveAmount = derives ? Number(derivedAmount ?? 0) : Number(form?.amount ?? 0);

  // 4e403268 — ONE baseline serves both machines, because only one of them is ever open. An unsaved
  // day-by-day grid is exactly as much unsaved work as an unsaved single entry, and the switch-employee
  // guard below must protect it the same way.
  const dirty =
    (form != null && JSON.stringify(form) !== formBaseline) || (daily != null && JSON.stringify(daily) !== formBaseline);

  /** 4b909202 — the error and the way forward that goes with it are one thing and are cleared as one. A
   *  confirmation left standing after the operator has changed the employee or the run would ask about —
   *  and, answered, widen — the WRONG run. r256: `askScopeConfirm` calls this and then sets its own, so
   *  clearing here is what guarantees exactly one of the two is ever on screen. */
  const clearFormError = () => {
    setFormError(null);
    setScopeConfirm(null);
  };
  const openForm = (next: FormState) => {
    setForm(next);
    setDaily(null);
    setFormBaseline(JSON.stringify(next));
    clearFormError();
  };
  const patchForm = (patch: Partial<FormState>) => {
    setForm((f) => (f ? { ...f, ...patch } : f));
    clearFormError();
  };
  const openDaily = (next: DailyState) => {
    setDaily(next);
    setForm(null);
    setFormBaseline(JSON.stringify(next));
    clearFormError();
  };
  const patchDaily = (patch: Partial<DailyState>) => {
    setDaily((d) => (d ? { ...d, ...patch } : d));
    clearFormError();
  };
  const patchDailyLine = (key: string, patch: Partial<DayLine>) => {
    setDaily((d) => (d ? { ...d, lines: d.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)) } : d));
    clearFormError();
  };
  const closeForm = () => {
    setForm(null);
    setDaily(null);
    setFormBaseline('');
    clearFormError();
  };

  /** 2da9937a — an item that calculates from hours (or days) OWNS the Input Type: the quantity has to land
   *  in the input its rule reads or the figure is meaningless, so it is set rather than offered. Items that
   *  do not calculate keep the operator's own choice (or none), exactly as before. */
  const unitFor = (itemValue: string, current: string): string => {
    const o = itemByValue.get(itemValue);
    if (o?.formulaBuilder) return 'qty';
    // aac17dd0 — an inline formula item opens on its own quantity (or None); Amount is the operator's explicit choice.
    if (o?.amountEntryAllowed) return o.inputUnit ?? '';
    // 0f4f9b77 — Minutes carried over from the previous item is dropped when the new item does not take it.
    return o?.inputUnit ?? (current === 'minutes' && o?.minutesAllowed !== true ? '' : current);
  };

  const blankForm = (period: string): FormState => ({
    mode: 'create',
    id: null,
    sourceId: null,
    payPeriod: period,
    batchId: '',
    // c11e81aa — '' IS "no cycle named", the answer every row on production carries and the one the
    // month's regular run collects. A new form starts there rather than on a guessed default, so nothing
    // is ever stamped onto a row that the operator did not choose.
    cycleId: '',
    cycleTouched: false,
    attachedBatchId: null,
    item: defaultItemValue,
    txnDate: '',
    amount: '',
    quantity: '',
    unit: unitFor(defaultItemValue, ''),
    notes: '',
  });

  /** Changing the pay item can change WHICH box is the operator's to fill, so the two that belong to the
   *  old item are reset with it: the Input Type follows the new item's rule, and a typed amount does not
   *  survive onto an item that works its own amount out (nor a derived figure onto one that does not).
   *
   *  417d4937 — AND THE AUTO-FILLED REMARK, which is the third thing that belonged to the old item.
   *  `resolveItem` below defaults a blank Remarks box to the picked item's label, so a transaction keyed
   *  as A0020 — DIRECTOR FEE and then switched to A0040 — MEAL ALLOWANCE was persisted with the Director
   *  Fee remark still on it (production: A0004, 2026-01). A remark the operator actually TYPED is theirs
   *  and survives the switch untouched — only the outgoing item's own auto-label is cleared, and clearing
   *  it lets the new item's label take its place on save. */
  const changeItem = (value: string) => {
    const outgoing = itemByValue.get(form?.item ?? '');
    const autoLabel = outgoing?.fromMaster ? outgoing.label : '';
    const staleAutoNote = autoLabel !== '' && (form?.notes ?? '').trim() === autoLabel;
    patchForm({
      item: value,
      unit: unitFor(value, form?.unit ?? ''),
      amount: '',
      quantity: '',
      ...(staleAutoNote ? { notes: '' } : {}),
    });
  };

  // ad6ed930 — for someone who has left, a new entry starts in their leaving month on their last day (the latest date
  // the save accepts). The operator can still pick an earlier date or a later payroll month for a late claim.
  const startCreate = () =>
    openForm(
      leaver
        ? { ...blankForm(leftOn!.slice(0, 7)), txnDate: leftOn! }
        : blankForm(periodFilter && isPeriod(periodFilter) ? periodFilter : currentPeriod),
    );

  // ── 4e403268 — the mode switch ──
  /**
   * Switching modes CONVERTS the open entry rather than discarding it: the month, the run and the pay item
   * are carried across, because they are the same three answers in both machines and re-picking them is the
   * friction the request is about ("you must open the form five times and re-pick the pay item each time").
   *
   * What is NOT carried is the row itself. Going to day-by-day seeds the grid with the single entry as its
   * first line, so a half-typed date and quantity survive the switch; coming back takes the FIRST line, and
   * says so on screen before it does, because there is no honest way to fold five days into one box.
   */
  const changeDailyItem = (value: string) => patchDaily({ item: value });
  const switchToDaily = () => {
    // c11e81aa — the SECOND half of the fixed-amount gate. The radio that reaches this is already
    // disabled, and a disabled radio cannot be activated by keyboard either; this is here so the rule
    // lives with the state machine rather than only in the markup that renders it.
    if (!dailyAllowed) return;
    const from = form;
    openDaily({
      payPeriod: from?.payPeriod ?? (periodFilter && isPeriod(periodFilter) ? periodFilter : currentPeriod),
      batchId: from?.batchId ?? '',
      cycleId: from?.cycleId ?? '',
      item: from?.item ?? defaultItemValue,
      lines: [
        from
          ? { ...blankDayLine(), txnDate: from.txnDate, quantity: from.quantity, amount: from.amount, notes: from.notes }
          : blankDayLine(),
      ],
    });
  };
  const switchToLump = () => {
    const from = daily;
    const first = from?.lines[0];
    const item = from?.item ?? defaultItemValue;
    openForm({
      ...blankForm(from?.payPeriod ?? currentPeriod),
      batchId: from?.batchId ?? '',
      // c11e81aa — a pick made in the grid is still the operator's pick after the mode switch, so it
      // rides across WITH its touched flag rather than arriving as an untouched default.
      cycleId: from?.cycleId ?? '',
      cycleTouched: (from?.cycleId ?? '') !== '',
      item,
      unit: unitFor(item, ''),
      txnDate: first?.txnDate ?? '',
      quantity: first?.quantity ?? '',
      amount: first?.amount ?? '',
      notes: first?.notes ?? '',
    });
  };
  const addDailyLine = () => setDaily((d) => (d ? { ...d, lines: [...d.lines, blankDayLine()] } : d));
  const removeDailyLine = (key: string) =>
    setDaily((d) => (d ? { ...d, lines: d.lines.length > 1 ? d.lines.filter((l) => l.key !== key) : d.lines } : d));

  /** Open Edit or Duplicate. Both need the row's stored component, which only the by-id read carries. */
  const openFromRow = (row: TxnPanelRow, mode: 'edit' | 'duplicate') => {
    startTransition(async () => {
      const detail = await fetchTxnDetailAction({ id: row.id });
      if (!detail) {
        setFormError(t('txnNotFound'));
        return;
      }
      const item = detail.componentId ? `c:${detail.componentId}` : `k:${detail.kind}`;
      const resolvedItem = detail.componentId
        ? (itemByValue.has(item) ? item : '')
        : mode === 'edit' ? item : '';
      openForm({
        mode: mode === 'edit' ? 'edit' : 'create',
        id: mode === 'edit' ? detail.id : null,
        sourceId: mode === 'duplicate' ? detail.id : null,
        payPeriod: detail.payPeriod,
        batchId: '',
        // c11e81aa — the cycle this row was SAVED against, so Edit opens on the operator's own choice
        // rather than re-deriving one. A Duplicate carries it too: a copy of a Bonus entry is a Bonus
        // entry, and silently re-defaulting it to the regular cycle is the pay-affecting surprise this
        // whole item exists to remove.
        cycleId: detail.intendedCycleId ?? '',
        // …but opening a form is not TOUCHING the field. An edit that changes only the amount must leave
        // `intended_cycle_id` exactly as it was — including leaving it NULL on a row keyed before 0441 —
        // so the submit reads this flag, never the select's value.
        cycleTouched: false,
        // The run this row is already ON, for an edit. Null on a Duplicate: a copy is a NEW row and is
        // free to name any cycle, whatever run the row it was copied from happens to sit on.
        attachedBatchId: mode === 'edit' ? detail.batchId : null,
        item: resolvedItem,
        txnDate: detail.txnDate,
        amount: Number(detail.amount).toString(),
        // lib/pay-formula-input.ts: a method-NULL row's amount is its raw input unless a Pay Item rule priced it from
        // the keyed quantity (then the quantity is the input, exactly as payroll and re-pricing read it).
        quantity: itemByValue.get(resolvedItem)?.formulaBuilder&&detail.calculationMethod==null&&!payFormulaInputIsKeyedQuantity(detail)?Number(detail.amount).toString():detail.quantity != null ? Number(detail.quantity).toString() : '',
        // 2da9937a — a row keyed BEFORE its pay item started calculating carries no unit (or the wrong
        // one). The Input Type select is disabled on a calculating item, so leaving the stored value would
        // strand the operator on a form they cannot make valid: the item's required input wins.
        unit: itemByValue.get(resolvedItem)?.formulaBuilder?(detail.calculationMethod==='amount'?'amount':detail.unit&&detail.unit!=='amount'?detail.unit:'qty')
          // aac17dd0 — a typed Amount saved on an inline formula item reopens as Amount, not the formula's quantity.
          :itemByValue.get(resolvedItem)?.amountEntryAllowed&&detail.calculationMethod==='amount'?'amount':unitFor(resolvedItem, detail.unit ?? ''),
        notes: detail.notes ?? '',
        // 7fbcc1e0 (plan revision 2) — a Day by day line re-prices on its own date; a Duplicate is a new Lump Sum.
        ...(mode === 'edit' && detail.entry === 'daily' ? { entry: 'daily' as const } : {}),
      });
    });
  };

  /** The item as it will be persisted: the picked option's kind + componentId, and (for a named master
   *  item) its label defaulted into the remarks so the specific pay item is readable in the ledger. */
  const resolveItem = (f: FormState) => {
    const opt = itemByValue.get(f.item);
    if (!opt) return null;
    return {
      kind: opt.kind,
      componentId: opt.fromMaster ? componentIdOf(opt.value) : null,
      notes: f.notes.trim() || (opt.fromMaster ? opt.label : ''),
    };
  };

  /** Client-side validity. The server re-validates all of it; this only avoids a round trip. */
  const formInvalid = (f: FormState): string | null => {
    if (!isPeriod(f.payPeriod)) return 'periodInvalid';
    const opt = itemByValue.get(f.item);
    if (!opt) return 'componentRequired';
    if (!f.txnDate) return 'rowIncomplete';
    if (!isTransactionEffectiveDate(f.txnDate)) return 'invalidEffectiveDate';
    // ad6ed930 — after the last day. An edit that keeps a row's own stored date is left to the server, as it is
    // there: only MOVING a date past the last day is refused.
    if (leftOn && f.txnDate > leftOn && (f.mode === 'create' || panel.rows.find((r) => r.id === f.id)?.txnDate !== f.txnDate)) {
      return 'txnAfterLeavingDate';
    }
    if (f.quantity.trim() !== '' && !Number.isFinite(Number(f.quantity))) return 'rowIncomplete';
    // 2da9937a — THE MAGNITUDE RULE IS NARROWED, NOT DELETED. On an item that works its own amount out the
    // operator has no Amount box to be wrong about, so "amount must be greater than zero" would be a
    // refusal about a field they cannot reach; what they can be missing is the QUANTITY the rule reads.
    // The check itself survives — it just moves onto the derived figure, which is what actually gets
    // stored, and which the service asserts again authoritatively.
    // 7fbcc1e0 (plan revision 2) — a daily-paid employee's Days on an item with no calculation of its own: the figure
    // is the server's (profile daily rate × days), so what can be missing is the days, then the figure.
    if (opt.profileDailyRate && profileDaily && f.unit === 'days') {
      if (!(Number(f.quantity) > 0)) return 'quantityRequiredDays';
      if (derivedError) return derivedError;
      if (derivedAmount == null) return 'derivedAmountPending';
      if (!(Number(derivedAmount) > 0)) return 'amountNotPositive';
      return null;
    }
    // aac17dd0 — Amount chosen on a formula item: the typed amount is the figure, checked below like any other.
    if (!(allowsAmountEntry(opt) && f.unit==='amount') && (opt.derives || opt.formulaBuilder)) {
      if(opt.formulaBuilder && !(Number(f.quantity)>0))return 'rowIncomplete';
      if (opt.inputUnit && (f.unit !== opt.inputUnit || !(Number(f.quantity) > 0))) {
        return opt.inputUnit === 'hours' ? 'quantityRequiredHours' : 'quantityRequiredDays';
      }
      if (derivedError) return derivedError;
      if (derivedAmount == null) return 'derivedAmountPending';
      if (!(Number(derivedAmount) > 0)) return 'amountNotPositive';
      return null;
    }
    if (!(Number(f.amount) > 0)) return 'amountNotPositive';
    return null;
  };

  /**
   * 4e403268 — the day grid's client-side validity, per line and then for the grid as a whole.
   *
   * `dayLineIssue` (day-lines.ts, pure) is the per-line half and mirrors `formInvalid` above field for
   * field. The service re-validates every one of them inside the write transaction — `assertTransactionDate`,
   * the derived amount, `AmountNotPositiveError`, `DuplicateTxnRowError` — so this only avoids a round trip
   * and, more usefully, marks WHICH row is at fault instead of failing a grid of twenty at the end.
   */
  const dailyIssueFor = useCallback(
    (line: DayLine): string | null =>
      dayLineIssue(line, {
        requiredUnit,
        derives,
        derivedAmount: dailyAmountFor(line),
      }),
    [requiredUnit, derives, dailyAmountFor],
  );
  const dailyInvalid = (d: DailyState): string | null => {
    if (!isPeriod(d.payPeriod)) return 'periodInvalid';
    if (!itemByValue.get(d.item)?.fromMaster) return 'componentRequired';
    if (d.lines.length === 0) return 'dayGridEmpty';
    if (leftOn && d.lines.some((l) => l.txnDate > leftOn)) return 'txnAfterLeavingDate';
    if (dailyDerivedCurrent?.error) return dailyDerivedCurrent.error;
    if (dailyDuplicateKeys.length > 0) return 'duplicateRow';
    for (const l of d.lines) {
      const issue = dailyIssueFor(l);
      if (issue) return issue;
    }
    return null;
  };

  /**
   * A copy the operator has not changed would post a second, byte-identical transaction. That is exactly
   * the double-post `DuplicateTxnRowError` rejects within one grid submission — but across submissions
   * the service does not (and should not) refuse it: two identical claims on one day are occasionally
   * real. So this warns and does not block, which is the honest position for something we cannot know.
   */
  const identicalExisting = useMemo(() => {
    if (!form || form.mode !== 'create') return false;
    const r = resolveItem(form);
    if (!r) return false;
    // The figure that will be POSTED, which on a calculating item is the derived one — comparing the empty
    // Amount box against the ledger would report every such copy as identical.
    const amt = effectiveAmount;
    if (!Number.isFinite(amt) || amt === 0) return false;
    // 80728604 — an entry the item priced before its Rounding was applied once holds that amount until the run is processed
    // again. It is the same entry when it is also the same item, quantity and input type.
    const quantity = form.quantity.trim() === '' ? null : Number(form.quantity);
    const samePricedBefore = (x: TxnPanelRow) =>
      derivedAmountBefore !== undefined && Number(x.amount) === Number(derivedAmountBefore) && x.componentId === r.componentId &&
      (x.quantity == null ? quantity === null : Number(x.quantity) === quantity && x.unit === form.unit);
    return panel.rows.some(
      (x) =>
        x.kind === r.kind &&
        x.txnDate === form.txnDate &&
        (Number(x.amount) === amt || samePricedBefore(x)) &&
        (x.notes ?? '').trim().toLowerCase() === r.notes.trim().toLowerCase(),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form, panel.rows, itemByValue, effectiveAmount, derivedAmountBefore]);

  /** The ONE write path for the form, so "Save", "Save & add another" and the save-before-switching
   *  button in the unsaved-changes dialog cannot drift apart. An edit patches the row; anything else —
   *  including the save of a Duplicate — is an ordinary create. */
  const runSave = async (f: FormState, confirmed?: TxnScopeConfirm | null): Promise<TxnActionResult> => {
    if (!selected) return { ok: false, error: 'noEmployeesSelected' };
    const r = resolveItem(f);
    if (!r || (f.mode === 'create' && !r.componentId)) return { ok: false, error: 'componentRequired' };
    const quantity = f.unit==='amount'||f.quantity.trim() === '' ? null : Number(f.quantity);
    const unit = f.unit === '' ? null : f.unit;
    const common = {
      kind: r.kind,
      componentId: r.componentId,
      txnDate: f.txnDate,
      // 2da9937a — on a calculating item this is the figure the SERVER already worked out and showed the
      // operator. The server re-derives it on the write and overwrites whatever arrives, so this is what
      // was on screen rather than a value the browser gets to decide.
      amount: effectiveAmount,
      quantity,
      unit,
      ...(pickedItem?.formulaBuilder?{calculationMethod:f.unit==='amount'?'amount' as const:'formula' as const}
        // aac17dd0 — an inline formula item: Amount is stamped 'amount' (never re-run by a formula); Hours or Days
        // keeps the legacy derived path, and an edit sends null so a row saved as Amount returns to it.
        :pickedItem?.amountEntryAllowed?(f.unit==='amount'?{calculationMethod:'amount' as const}:f.mode==='edit'?{calculationMethod:null}:{})
        :{}),
      notes: r.notes || null,
    };
    return f.mode === 'edit' && f.id
      ? updateIndividualTxnAction({
          id: f.id,
          companyId: selected.companyId,
          // c11e81aa — THE FIELD IS OMITTED UNLESS THE OPERATOR ACTUALLY MOVED IT. The select is always
          // rendered and always carries a value, so its value cannot be read as a choice (house rule: a
          // field that is always submitted cannot be read by presence). Sending it regardless would let
          // an amount-only edit of a pre-0441 row stamp an intent that row never had — and would write a
          // column on a save that changed nothing, stamping `updated_at` and, on a processed run,
          // marking it for recalculation over a value that moves no money. Also omitted when the row is
          // already ON a run: there the control is disabled and shows a fact, not an offer.
          ...(f.cycleTouched && !cycleLocked ? { intendedCycleId: resolvedCycleId || null } : {}),
          ...common,
        })
      : createIndividualTxnAction({
          employmentId: selected.employmentId,
          companyId: selected.companyId,
          payPeriod: f.payPeriod,
          batchId: resolvedBatchId,
          // The chosen cycle rides ALONGSIDE the run: where a run of that cycle already exists the row
          // attaches to it, and where none does this is what routes it when one is generated.
          intendedCycleId: resolvedCycleId || null,
          // r256 — the operator answered Continue to the scope prompt, so this save may widen the run
          // onto them. Only ever set by `scopeConfirm.retry`, which is a closure over the save that was
          // refused — an ordinary Save never carries it, and the service re-checks everything anyway.
          ...(confirmed ? { confirmAddToRun: true } : {}),
          ...common,
        });
  };

  /**
   * 4e403268 — the day grid's ONE write path. All lines or none.
   *
   * The atomicity is INHERITED, not built here: `createIndividualTxnDayGridAction` hands the whole set to
   * `createIndividualTxnsBulk`, which has done many rows in a single transaction since 1.2.2 with every
   * guard re-checked inside it. A partial save is therefore not something this screen has to prevent — it
   * is something the service cannot produce.
   *
   * The AMOUNT sent per line is the server's own figure where the item calculates. It is re-derived on the
   * write regardless, so this is "what was on screen", not a number the browser gets a vote on.
   */
  const runDailySave = async (d: DailyState, confirmed?: TxnScopeConfirm | null): Promise<TxnActionResult & { count?: number }> => {
    if (!selected) return { ok: false, error: 'noEmployeesSelected' };
    const opt = itemByValue.get(d.item);
    if (!opt?.fromMaster) return { ok: false, error: 'componentRequired' };
    const componentId = opt.fromMaster ? componentIdOf(opt.value) : null;
    return createIndividualTxnDayGridAction({
      employmentId: selected.employmentId,
      companyId: selected.companyId,
      payPeriod: d.payPeriod,
      batchId: resolvedBatchId,
      intendedCycleId: resolvedCycleId || null,
      kind: opt.kind,
      componentId,
      unit: requiredUnit ?? null,
      // r256 — see `runSave`: Continue on the one scope prompt, never an ordinary Save.
      ...(confirmed ? { confirmAddToRun: true } : {}),
      lines: d.lines.map((l) => ({
        txnDate: l.txnDate,
        amount: Number(dailyAmountFor(l) ?? 0),
        quantity: l.quantity.trim() === '' ? null : Number(l.quantity),
        // Same default the single form applies: an unlabelled line on a named pay item takes the item's
        // own label, so the ledger reads as the pay item rather than as a blank.
        notes: l.notes.trim() || (opt.fromMaster ? opt.label : null),
      })),
    });
  };

  const submitDaily = (confirmed?: TxnScopeConfirm | null) => {
    if (!daily) return;
    const bad = dailyInvalid(daily);
    if (bad) {
      setFormError(tErr(bad));
      return;
    }
    const d = daily;
    startTransition(async () => {
      const res = await runDailySave(d, confirmed);
      if (!res.ok) {
        if (askScopeConfirm(res, () => submitDaily(res.confirmAddToRun))) return;
        setFormError(tErr(res.error, res.errorValues));
        return;
      }
      clearFormError();
      setScopeConfirm(null);
      refreshPanel();
      if (res.recalcBatchId) setRecalcBatchId(res.recalcBatchId);
      toast.success(savedMessage(t('dayGridSaved', { count: res.count ?? d.lines.length }), res, confirmed));
      // Land the operator on the grouped view, where the days they just keyed are one line with a total —
      // which is the thing they came to see and the reason grouping is part of this item at all.
      setListView('grouped');
      closeForm();
    });
  };

  const submitForm = (addAnother: boolean, confirmed?: TxnScopeConfirm | null) => {
    if (!form) return;
    const bad = formInvalid(form);
    if (bad) {
      setFormError(tErr(bad));
      return;
    }
    const f = form;
    startTransition(async () => {
      const res = await runSave(f, confirmed);
      if (!res.ok) {
        if (askScopeConfirm(res, () => submitForm(addAnother, res.confirmAddToRun))) return;
        setFormError(tErr(res.error, res.errorValues));
        return;
      }
      clearFormError();
      setScopeConfirm(null);
      refreshPanel();
      if (res.recalcBatchId) setRecalcBatchId(res.recalcBatchId);
      toast.success(savedMessage(t(f.mode === 'edit' ? 'updated' : 'created'), res, confirmed));
      if (addAnother && f.mode === 'create') openForm(leaver ? { ...blankForm(f.payPeriod), txnDate: leftOn! } : blankForm(f.payPeriod));
      else closeForm();
    });
  };

  /**
   * r256 — THE ONE PROMPT, ASKED AT THE POINT OF SAVE.
   *
   * A failed save that carries `confirmAddToRun` is not an error to put in front of the operator: it is
   * the service saying "this run does not cover them, and widening it would work". So the message is
   * swallowed and the question is asked instead — which is precisely the change the reporter asked for
   * after rejecting r255's message-then-button. The refusal the operator CANNOT resolve (a leaver; the
   * service withholds `confirmAddToRun` for it) falls through and is shown as text, with no Continue,
   * because pressing Continue there would mark a recalculation no screen can complete.
   *
   * `retry` is the caller's own submit, re-invoked with the confirmation. Nothing about the entry is
   * rebuilt here, so Continue cannot save something other than what was refused.
   *
   * Returns true when it took the failure, so the caller stops.
   */
  const askScopeConfirm = (res: Extract<TxnActionResult, { ok: false }>, retry: () => void): boolean => {
    if (!res.confirmAddToRun) {
      // A CONFIRMED save can still be refused — the employment was terminated in the meantime, or this
      // operator lacks the authority a processed run demands. Take the prompt down before the caller
      // writes the message, or the operator reads an answer through a dialog still asking the question.
      setScopeConfirm(null);
      return false;
    }
    clearFormError();
    setScopeConfirm({ detail: res.confirmAddToRun, retry });
    return true;
  };

  /** The success line for a save that ALSO widened the run, which is three things happening rather than
   *  one and must not be reported as a bare "Transaction created". `addedToRun` is the action's own
   *  answer (the service widened, in the same transaction); `recalcBatchId` says the run was processed,
   *  so the person is now waiting to be reprocessed and the operator has to be told. Any other save keeps
   *  the message it has always had. */
  const savedMessage = (fallback: string, res: Extract<TxnActionResult, { ok: true }>, confirmed?: TxnScopeConfirm | null) => {
    if (!res.addedToRun || !confirmed) return fallback;
    return t(res.recalcBatchId ? 'scopeConfirmSavedRecalc' : 'scopeConfirmSaved', {
      employee: confirmed.employee,
      period: confirmed.period,
    });
  };

  /** Cancel writes nothing — not the widening, not the transaction — and leaves the entry exactly as it
   *  was, so the operator can change the run, the month or the employee and try again. */
  const cancelScopeConfirm = () => setScopeConfirm(null);

  /** The form's error. r256 — it no longer carries a control: the way forward out of a scope refusal is
   *  the confirmation prompt, and what still lands here is the refusal that has no way forward. Built
   *  once and rendered under BOTH machines (single entry and the day grid), because it is one situation
   *  and the request's whole complaint was that it did not read the same way everywhere. */
  const formErrorBlock = formError ? <p className="text-sm text-destructive">{formError}</p> : null;

  const doDelete = (id: string) => {
    startTransition(async () => {
      const res = await deleteIndividualTxnAction({ id });
      setConfirmDeleteId(null);
      if (res.ok) {
        refreshPanel();
        if (res.recalcBatchId) setRecalcBatchId(res.recalcBatchId);
        toast.success(t('deleted'));
        if (form?.id === id) closeForm();
      } else {
        toast.error(tErr(res.error, res.errorValues));
      }
    });
  };

  /** Switching employees with an unsaved form asks first — the request's third workflow requirement. */
  const requestSelect = (id: string) => {
    if (id === selectedId) return;
    if (dirty) {
      setPendingEmployeeId(id);
      return;
    }
    closeForm();
    resetListingView();
    setSelectedId(id);
  };
  /**
   * c11e81aa — DISMISSING THE PROMPT IS NOW THE OTHER WAY UNSAVED WORK IS LOST, and it is the likelier
   * one. With the entry form inside a prompt over the listing, the employee list is behind the backdrop
   * and cannot be clicked, so the switch-employee gate below could never fire while a form was open — the
   * guard would have quietly become unreachable at exactly the moment the risk moved somewhere else.
   * So the same gate now answers both questions, and the two differ only in what happens after: one
   * switches employee, the other simply closes.
   */
  const requestCloseForm = () => {
    if (dirty) {
      setPendingClose(true);
      return;
    }
    closeForm();
  };
  const completeSwitch = () => {
    if (pendingClose) {
      setPendingClose(false);
      closeForm();
      return;
    }
    const id = pendingEmployeeId;
    setPendingEmployeeId(null);
    if (!id) return;
    closeForm();
    resetListingView();
    setSelectedId(id);
  };
  /** Abandon whichever question the gate is asking, and leave the form exactly as it was. */
  const cancelGate = () => {
    setPendingEmployeeId(null);
    setPendingClose(false);
  };
  /** Save first, then switch (or close) — and if the save fails, do NEITHER. Navigating away from a
   *  failed save is exactly the loss this dialog exists to prevent. */
  const saveThenSwitch = (confirmed?: TxnScopeConfirm | null) => {
    // 4e403268 — the unsaved-changes dialog protects whichever machine is open. A day grid is unsaved work
    // in exactly the same sense, so Save-then-switch has to be able to save one.
    if (daily) {
      const badDaily = dailyInvalid(daily);
      if (badDaily) {
        cancelGate();
        setFormError(tErr(badDaily));
        return;
      }
      const d = daily;
      startTransition(async () => {
        const res = await runDailySave(d, confirmed);
        if (res.ok) {
          setScopeConfirm(null);
          toast.success(savedMessage(t('dayGridSaved', { count: res.count ?? d.lines.length }), res, confirmed));
          completeSwitch();
        } else {
          // r256 — the gate closes either way: the question on screen becomes the scope confirmation, and
          // the switch waits for its answer. Continue re-enters HERE, so a confirmed save still completes
          // the switch the operator asked for; Cancel leaves them on the entry with nothing written.
          cancelGate();
          if (askScopeConfirm(res, () => saveThenSwitch(res.confirmAddToRun))) return;
          setFormError(tErr(res.error, res.errorValues));
        }
      });
      return;
    }
    if (!form) return;
    const bad = formInvalid(form);
    if (bad) {
      cancelGate();
      setFormError(tErr(bad));
      return;
    }
    const f = form;
    startTransition(async () => {
      const res = await runSave(f, confirmed);
      if (res.ok) {
        setScopeConfirm(null);
        toast.success(savedMessage(t(f.mode === 'edit' ? 'updated' : 'created'), res, confirmed));
        // Deliberately NOT carried across the switch: the banner names a run the operator is leaving, and
        // the run's own page (and its History) is where the mark persists. `completeSwitch` clears it.
        completeSwitch();
      } else {
        cancelGate();
        if (askScopeConfirm(res, () => saveThenSwitch(res.confirmAddToRun))) return;
        setFormError(tErr(res.error, res.errorValues));
      }
    });
  };

  // 510f4bd1 — four states ship, and this is all four. `Processing`, `Reprocessed` and `Failed` (three of
  // the six the request listed) are deliberately absent, and NOT because the code has no such states: it
  // does. Reprocessing runs INLINE (reprocessBatchSelective → generatePayslips), so 'running' is only ever
  // returned to a concurrent duplicate submit and 'failed' is written and then RE-THROWN to the caller.
  // Neither is a RESTING state a transaction row can be rendered in, and a failed reprocess correctly
  // leaves the row exactly where it was: Pending reprocessing. `Reprocessed` and `Processed` say the same
  // thing once the line is back in the payslip.
  const statusLabel = (r: TxnPanelRow) =>
    r.status === 'reprocessRequired'
      ? t('statusReprocessRequired')
      : r.status === 'processed'
        ? t('statusProcessed')
        : r.attached
          ? t('statusPending')
          : t('statusAwaitingRun');
  const statusBadge = (r: TxnPanelRow) =>
    r.status === 'reprocessRequired' ? (
      <Badge variant="danger">{statusLabel(r)}</Badge>
    ) : r.status === 'processed' ? (
      <Badge variant="success">{statusLabel(r)}</Badge>
    ) : r.attached ? (
      <Badge variant="info">{statusLabel(r)}</Badge>
    ) : (
      <Badge variant="warning">{statusLabel(r)}</Badge>
    );

  const arrow = (key: SortKey) => (key === sortKey ? (sortDir === 'asc' ? ' ▲' : ' ▼') : '');
  const sortTh = (key: SortKey, label: string, extra = '') => (
    <th className={`px-3 py-2 font-medium ${extra}`}>
      <button type="button" onClick={() => toggleSort(key)} className="uppercase tracking-wide hover:text-foreground">
        {label}
        {arrow(key)}
      </button>
    </th>
  );

  return (
    <CollapsibleEmployeePanel
      defaultOpen={panelDefaultOpen}
      cookieKey={panelCookieKey}
      hideLabel={t('hideEmployees')}
      showLabel={t('showEmployees')}
      // 009c8a37 — the header row: who is selected, the ONE button, and the Hide/Show control last, on one
      // horizontal line. Before this the identity sat inside the big Card below while the control had a
      // row of its own in the left column, which is the misalignment the reporter marked in red.
      title={t('title')}
      detailHeader={
        selected ? (
          <>
            <div className="min-w-0 flex-1">
              <EmployeeName
                code={selected.employeeCode}
                name={selected.name}
                className="text-sm font-semibold text-foreground"
              />
              <p className="mt-0.5 truncate text-xs text-muted-foreground">
                {selected.company} · {selected.department ?? '—'} · {selected.position ?? '—'}
              </p>
              {/* 510f4bd1 — the employee's PAYROLL status, one line, beside their name. It can read
                  Reprocess required while every transaction below reads Processed: this line is about
                  their payslip, the badges are about their transactions. The link goes to the run,
                  where Reprocess arrives with this person already ticked. */}
              {reprocessRuns.length > 0 && (
                <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                  <Badge variant="danger">{t('employeeReprocessRequired')}</Badge>
                  {reprocessRuns.map((b) => (
                    <Link
                      key={b.id}
                      href={`/payroll/${b.id}`}
                      className="font-medium text-red-700 underline underline-offset-2 dark:text-red-400"
                    >
                      {t('employeeReprocessLink', { period: b.payPeriod })}
                    </Link>
                  ))}
                </span>
              )}
            </div>
            {/* 4e403268 — also disabled while the day grid is open: Add would silently discard it. */}
            <Button type="button" size="sm" onClick={startCreate} disabled={form?.mode === 'create' || daily != null}>
              {t('addTxn')}
            </Button>
          </>
        ) : undefined
      }
      panel={
        /* ────────────────── LEFT PANEL — employees ────────────────── */
        <Card className="overflow-hidden">
        <div className="border-b border-border px-4 py-3">
          <h2 className="text-sm font-semibold text-foreground">{t('employeesPanel')}</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">{t('employeesPanelHint')}</p>
        </div>
        {/* ── 1. SEARCH, first — with the Reset this screen never had (009c8a37). ──
            THIS LIST IS NOT EmployeeScopePanel AND IS NOT BEING FOLDED ONTO IT. Selection here is client
            state guarded by `requestSelect`'s unsaved-form check, not a router.push, and the cap is 50
            rather than 25. The two are reordered to MATCH, by hand; merging them would take the guard
            with it. */}
        <div className="border-b border-border p-3">
          <div className="flex flex-wrap items-end gap-3">
            <Field label={t('employeeSearch')} className="flex-1">
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('searchPlaceholder')}
                className={inputCls}
              />
            </Field>
            <button
              type="button"
              onClick={resetEmployeeFilters}
              className="h-9 rounded-md border border-border px-3 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              {t('reset')}
            </button>
          </div>
        </div>
        {/* ── 2. THE NAMES, directly under the search box. ── */}
        <div className="max-h-[32rem] divide-y divide-border overflow-y-auto">
          {visibleEmployees.length === 0 && (
            <p className="px-4 py-6 text-center text-sm text-muted-foreground">{t('noEmployees')}</p>
          )}
          {visibleEmployees.map((e) => {
            const active = e.employmentId === selectedId;
            return (
              <button
                key={e.employmentId}
                type="button"
                aria-current={active ? 'true' : undefined}
                onClick={() => requestSelect(e.employmentId)}
                className={`flex w-full flex-col items-start gap-0.5 px-4 py-2.5 text-left text-sm transition-colors hover:bg-muted ${
                  active ? 'bg-primary/10' : ''
                }`}
              >
                <EmployeeName code={e.employeeCode} name={e.name} className="block font-medium text-foreground" />
                <span className="block truncate text-xs text-muted-foreground">
                  {e.company} · {e.department ?? '—'} · {e.status === 'active' ? t('statusActive') : t('statusEnded')}
                </span>
              </button>
            );
          })}
        </div>
          {capped && (
            <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">
              {t('showingCapped', { cap: EMPLOYEE_CAP, total: filteredEmployees.length })}
            </p>
          )}
          {/* ── 3. THE NARROWERS, folded away and closed on arrival. ──
              The Payroll period box that used to sit here beside Status is GONE (e1e33ca0): it narrowed
              the transactions on the right, never this list, and it now lives on the transaction toolbar
              beside Search transactions. It is not "hidden in More filters" — it is not an employee
              filter at all, and putting it in here would have re-made the exact mistake being fixed. */}
          <details
            className="group border-t border-border"
            open={filtersOpen}
            onToggle={(e) => setFiltersOpen(e.currentTarget.open)}
          >
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-2.5 text-sm font-medium group-open:border-b group-open:border-border [&::-webkit-details-marker]:hidden">
              <span>{t('moreFilters')}</span>
              <span className="flex items-center gap-2">
                {activeFilterCount > 0 && (
                  <span className="text-xs font-semibold text-primary">
                    {t('moreFiltersActive', { count: activeFilterCount })}
                  </span>
                )}
                <span aria-hidden className="text-xs text-muted-foreground group-open:rotate-180">
                  ▾
                </span>
              </span>
            </summary>
            <div className="space-y-3 p-3">
              <Field label={t('company')}>
                <select value={companyId} onChange={(e) => changeCompany(e.target.value)} className={inputCls}>
                  {companies.length > 1 && <option value="">—</option>}
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </Field>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label={t('businessUnitFilter')}>
                  <select value={businessUnitFilter} onChange={(e) => changeBusinessUnit(e.target.value)} className={inputCls}>
                    <option value="">{t('allBusinessUnits')}</option>
                    {businessUnitOptions.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label={t('deptFilter')}>
                  <select value={deptFilter} onChange={(e) => setDeptFilter(e.target.value)} className={inputCls}>
                    <option value="">{t('allDepartments')}</option>
                    {departmentOptions.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              <Field label={t('statusFilter')}>
                <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={inputCls}>
                  <option value="">{t('allStatuses')}</option>
                  <option value="active">{t('statusActive')}</option>
                  <option value="ended">{t('statusEnded')}</option>
                </select>
              </Field>
            </div>
          </details>
        </Card>
      }
    >
      {/* ────────────────── RIGHT PANEL — that employee's one-off transactions ────────────────── */}
      <Card className="overflow-hidden">
        {!selected && (
          <div className="px-6 py-16 text-center">
            <p className="text-sm font-medium text-foreground">{t('pickEmployeeTitle')}</p>
            <p className="mt-1 text-sm text-muted-foreground">{t('pickEmployeeBody')}</p>
          </div>
        )}

        {selected && (
          <>
            {/* 009c8a37 — the identity + Add button that used to open this Card are now the shell's header
                row, on the same horizontal line as the Hide/Show control. */}
            {/* Totals of exactly the rows below — never a second read that could disagree with them. */}
            <div className="flex flex-wrap gap-x-6 gap-y-2 border-b border-border bg-muted/20 px-4 py-2.5 text-xs">
              <span className="text-muted-foreground">
                {t('totalEntered')}{' '}
                <span className="font-medium tabular-nums text-foreground">
                  {t('nTxns', { count: panel.totals.count })} · {rm(panel.totals.total)}
                </span>
              </span>
              <span className="text-muted-foreground">
                {t('totalPending')}{' '}
                <span className="font-medium tabular-nums text-amber-700 dark:text-amber-400">
                  {t('nTxns', { count: panel.totals.pendingCount })} · {rm(panel.totals.pendingTotal)}
                </span>
              </span>
              <span className="text-muted-foreground">
                {t('totalProcessed')}{' '}
                <span className="font-medium tabular-nums text-emerald-700 dark:text-emerald-400">
                  {t('nTxns', { count: panel.totals.processedCount })} · {rm(panel.totals.processedTotal)}
                </span>
              </span>
              {/* 510f4bd1 — the FOURTH figure, and a third bucket that is mutually exclusive with the other
                  two: how much of this employee's money is on a processed run but not in their payslip. */}
              <span className="text-muted-foreground">
                {t('totalReprocess')}{' '}
                <span className="font-medium tabular-nums text-red-700 dark:text-red-400">
                  {t('nTxns', { count: panel.totals.reprocessCount })} · {rm(panel.totals.reprocessTotal)}
                </span>
              </span>
              {periodFilter && <span className="text-muted-foreground">{t('periodScope', { period: periodFilter })}</span>}
              {panelLoading && <span className="text-muted-foreground">{t('alreadyLoading')}</span>}
            </div>

            {/* d0d2c9d1's stranded-money read: entries whose month's regular run has already gone. A fault
                alert, deliberately not a fourth status. */}
            {panel.stranded.length > 0 && (
              <div className="border-b border-border bg-red-50/60 px-4 py-2.5 text-xs text-red-700 dark:bg-red-500/10 dark:text-red-400">
                <p className="font-medium">{t('strandedTitle')}</p>
                <ul className="mt-1 space-y-0.5">
                  {panel.stranded.map((s) => (
                    <li key={s.payPeriod} className="tabular-nums">
                      {t('strandedLine', { period: s.payPeriod, count: s.count, amount: rm(s.total) })}
                    </li>
                  ))}
                </ul>
                <p className="mt-1">
                  {t('strandedHint')}{' '}
                  <Link className="underline underline-offset-2" href="/payroll/transaction-view?tab=outstanding">
                    {t('alreadyOutstanding')}
                  </Link>
                </p>
              </div>
            )}

            {/* 49e7e0a2 — the save landed on a processed run, so that run's payslips, statutory figures
                and totals no longer match the transactions behind them. This is the operator's route to
                putting them right; the mark itself lives on the run and refuses Close until it is
                cleared, so leaving this screen does not lose it. */}
            {recalcBatchId && (
              <div className="border-b border-border bg-amber-50 px-4 py-2.5 text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-300">
                <p className="font-medium">{t('recalcNeededTitle')}</p>
                <p className="mt-1">
                  {t('recalcNeededBody')}{' '}
                  <Link href={`/payroll/${recalcBatchId}`} className="font-medium underline underline-offset-2">
                    {t('recalcNeededLink')}
                  </Link>
                </p>
              </div>
            )}

            {/* ── Create / Edit form ──
                c11e81aa — IN A PROMPT OVER THE LISTING, the way Fixed Transaction's Add is. It used to
                render inline between the banners and the table, which pushed the listing down the page
                and out of sight exactly when the operator wanted to look at it. Nothing about the form
                itself moved: this is the same block, wrapped. */}
            {form && (
              <TxnPrompt
                title={form.mode === 'edit' ? t('editTxnTitle') : form.sourceId ? t('duplicateTxnTitle') : t('addTxnTitle')}
                onClose={requestCloseForm}
                closeLabel={t('close')}
              >
              <div className="space-y-3">
                {/* ad6ed930 — who the entry is for, and that they have left, before anything is keyed. */}
                {leaver && selected && (
                  <p className="text-xs text-muted-foreground" data-testid="txn-leaver-identity">
                    {selected.name}
                    {selected.employeeCode ? ` (${selected.employeeCode})` : ''} · {selected.company} · {t('leaverLeftOn', { date: formatDate(leftOn!) })}
                  </p>
                )}
                {form.sourceId && <p className="text-xs text-muted-foreground">{t('duplicateHint')}</p>}

                {/* 4e403268 — the request's Input Method selector. Offered on a NEW entry only: an existing
                    row IS one day, and opening five days to edit one of them would be a grid that can
                    delete lines the operator never opened. One total for the month is the default and is
                    the screen exactly as it was, so nothing anybody already does changes.

                    c11e81aa — and Day by day is GREYED OUT on a fixed-amount pay item, with the reason
                    beside it, rather than offered and then refused. */}
                {form.mode === 'create' && (
                  <InputMethod
                    mode="lump"
                    onLump={switchToLump}
                    onDaily={switchToDaily}
                    dailyDisabled={!dailyAllowed}
                    dailyDisabledHint={t('inputMethodDailyUnavailable')}
                    t={t}
                  />
                )}

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <div className="space-y-1.5">
                    <Field label={t('monthLabel')}>
                      <input
                        type="month"
                        value={form.payPeriod}
                        disabled={form.mode === 'edit'}
                        onChange={(e) => patchForm({ payPeriod: e.target.value })}
                        className={inputCls}
                      />
                    </Field>
                    {leaver && form.mode === 'create' && (
                      <p className="text-xs text-muted-foreground">{t('leaverMonthHint')}</p>
                    )}
                  </div>
                  {/* c11e81aa — THE PAY CYCLE FIELD NAMES A CONFIGURED CYCLE, and it opens EMPTY.
                      The empty option is not decoration: it is the answer every row on production
                      carries, and without it the control could never read "the operator chose nothing"
                      — so an edit that touched only the amount would have written a cycle onto a row
                      that never had one. Selecting it says "name no cycle"; the month's regular run
                      collects such a row exactly as it always has.

                      A company with NO configured cycles keeps the pre-cycle control verbatim: the runs
                      that exist, or the "awaiting payroll run" line. */}
                  <Field label={t('cycleLabel')}>
                    {companyCycles.length > 0 ? (
                      <select
                        value={resolvedCycleId}
                        disabled={cycleLocked}
                        onChange={(e) => patchForm({ cycleId: e.target.value, cycleTouched: true })}
                        className={inputCls}
                      >
                        <option value="">{t('cycleNone')}</option>
                        {companyCycles.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    ) : eligibleBatches.length > 0 ? (
                      <select value={resolvedBatchId} onChange={(e) => patchForm({ batchId: e.target.value })} className={inputCls}>
                        {eligibleBatches.length > 1 && <option value="">—</option>}
                        {eligibleBatches.map((b) => (
                          <option key={b.id} value={b.id}>
                            {cycleLabel(b)}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <p className="px-1 py-2 text-sm text-muted-foreground">{t('pendingRun')}</p>
                    )}
                    {cycleLocked && <p className="mt-1 text-xs text-muted-foreground">{t('cycleLockedHint')}</p>}
                  </Field>
                  {/* c11e81aa — THE RUN PICKER SURVIVES THE CYCLE FIELD, and it has to. A month can hold
                      two runs of the SAME cycle (run_seq 2 and 3), which no cycle choice can tell apart,
                      and this is the only control that can target the second one. It is offered exactly
                      when it can change something — more than one eligible run — which is also why it was
                      only ever a select above one run. Blank means "let the cycle decide", so the two
                      fields compose instead of fighting (see `resolvedBatchId`). */}
                  {companyCycles.length > 0 && eligibleBatches.length > 1 && (
                    <Field label={t('runLabel')}>
                      <select
                        value={resolvedBatchId}
                        disabled={cycleLocked}
                        onChange={(e) => patchForm({ batchId: e.target.value })}
                        className={inputCls}
                      >
                        <option value="">{t('runAuto')}</option>
                        {eligibleBatches.map((b) => (
                          <option key={b.id} value={b.id}>
                            {cycleLabel(b)}
                          </option>
                        ))}
                      </select>
                    </Field>
                  )}
                  <Field label={t('colItem')}>
                    <Combobox
                      controlled
                      ariaLabel={t('colItem')}
                      value={form.item}
                      onValueChange={changeItem}
                      placeholder={t('choosePayItem')}
                      searchPlaceholder={t('searchPayItems')}
                      noResultsLabel={t('noPayItemsFound')}
                      legacySuffix=""
                      options={[
                      ...(form.mode === 'edit' && form.item.startsWith('k:')
                        ? [{value:form.item,label:itemByValue.get(form.item)!.label}] : []),
                        ...itemOptions.map(option => ({
                          value: option.value,
                          label: option.label,
                          keywords: option.searchDescription,
                          description: option.nonPayable ? t('nonPayableItemOption') : option.employeeDailyRate ? t('employeeDailyRateItemOption') : undefined,
                        })),
                      ]}
                    />
                  </Field>
                  <div className="space-y-1.5">
                    <Field label={t('colEffectiveDate')}>
                      <input
                        type="date"
                        aria-describedby={effectiveDateHintId}
                        value={form.txnDate}
                        // ad6ed930 — capped at the last day; the save refuses a later date regardless.
                        max={leftOn ?? undefined}
                        onChange={(e) => patchForm({ txnDate: e.target.value })}
                        className={inputCls}
                      />
                    </Field>
                    <p id={effectiveDateHintId} className="text-xs text-muted-foreground">
                      {leftOn ? t('leaverDateHint', { date: formatDate(leftOn) }) : t('effectiveDateHint')}
                    </p>
                  </div>
                  {/* 2da9937a — a calculating item OWNS the Input Type: the quantity has to land in the
                      input its rule reads, so the select is fixed to it rather than left to be got wrong.
                      aac17dd0 — except a formula item, which offers its own quantity (or None) and Amount. */}
                  <Field label={t('inputType')}>
                    <select
                      value={form.unit}
                      // 7fbcc1e0 (plan revision 2) — on a daily-paid employee's item with no calculation of its own the
                      // Input Type stays the operator's: Days is priced at the daily rate, any other type stays typed.
                      disabled={!formulaBuilder && !inlineFormula && !profileActive && requiredUnit != null}
                      onChange={(e) => patchForm({ unit: e.target.value, amount: '', quantity: '' })}
                      className={inputCls}
                    >
                      {inlineFormula ? (
                        <>
                          {pickedItem!.inputUnit ? (
                            <option value={pickedItem!.inputUnit}>{t(`unitLabel.${pickedItem!.inputUnit}`)}</option>
                          ) : (
                            <option value="">{t('inputTypeNone')}</option>
                          )}
                          <option value="amount">{t('unitLabel.amount')}</option>
                        </>
                      ) : (
                        <>
                          {!formulaBuilder&&<option value="">{t('inputTypeNone')}</option>}
                          {/* 0f4f9b77 — Minutes only where the item takes it; never on an item priced per hour or per day. */}
                          {UNITS.filter((u) => u !== 'minutes' || pickedItem?.minutesAllowed === true).map((u) => (
                            <option key={u} value={u}>
                              {t(`unitLabel.${u}`)}
                            </option>
                          ))}
                        </>
                      )}
                    </select>
                  </Field>
                  {/* 0f4f9b77 — a Minutes entry's box says Minutes, so the operator keys minutes, not hours. */}
                  {form.unit!=='amount'&&<Field label={requiredUnit ? t(`quantityLabel.${requiredUnit}` as never) : form.unit === 'minutes' ? t('quantityLabel.minutes') : t('quantity')}>
                    <input
                      type="number"
                      step="0.01"
                      min={requiredUnit ? '0' : undefined}
                      value={form.quantity}
                      onChange={(e) => patchForm({ quantity: e.target.value })}
                      className={`${inputCls} text-right`}
                    />
                  </Field>}
                  {/* THE AMOUNT BOX. On an item that works its own amount out it is READ-ONLY and shows the
                      server's figure — the operator is being shown what will be paid, not asked for it. */}
                  <Field label={derives ? t('derivedAmountLabel') : t('colAmount')}>
                    <input
                      type={derives ? 'text' : 'number'}
                      min={derives ? undefined : '0'}
                      step={derives ? undefined : '0.01'}
                      readOnly={derives}
                      aria-readonly={derives || undefined}
                      value={derives ? (derivedPending ? t('derivedAmountPending') : (derivedAmount ?? '—')) : form.amount}
                      onChange={(e) => patchForm({ amount: e.target.value })}
                      className={`${inputCls} text-right${derives ? ' bg-muted/40 text-muted-foreground' : ''}`}
                    />
                  </Field>
                  <div className="sm:col-span-2">
                    <Field label={t('colRemarks')}>
                      <input
                        type="text"
                        value={form.notes}
                        placeholder={t('notesPlaceholder')}
                        onChange={(e) => patchForm({ notes: e.target.value })}
                        className={inputCls}
                      />
                    </Field>
                  </div>
                </div>

                {/* Two different statements, and which one is true depends on the item picked: a plain
                    amount item is paid as typed; a calculating item is paid what its own rule produces. */}
                <p className="text-xs text-muted-foreground">
                  {profileActive && selected
                    ? t('profileDailyRateHint', { employee: selected.name })
                    : derives ? t(requiredUnit ? `derivedAmountHint.${requiredUnit}` : 'derivedAmountHint.none') : amountMode ? t('amountManualFormulaHint') : t('amountIsFinalHint')}
                </p>
                {/* 7fbcc1e0 — the employee's daily rate and the days payroll already pays automatically, beside the figure.
                    Plan revision 2: also for a daily-paid employee on an item with no calculation of its own — shown as soon
                    as the item is picked (the profile's rate), and with "Daily rate × days" once Days are priced. */}
                {pickedItem?.employeeDailyRate && derivedDailyRate && selected && (
                  <EmployeeDailyRateBasis
                    basis={derivedDailyRate}
                    days={Number(form.quantity) > 0 ? Number(form.quantity) : null}
                    employee={selected.name}
                    rm={rm}
                    perLine={false}
                  />
                )}
                {!pickedItem?.employeeDailyRate && profileDaily && selected && (
                  <EmployeeDailyRateBasis
                    basis={(profileActive ? derivedDailyRate : null) ?? profileBasis!}
                    days={profileActive && derivedAmount != null && Number(form.quantity) > 0 ? Number(form.quantity) : null}
                    employee={selected.name}
                    rm={rm}
                    perLine={false}
                  />
                )}
                {/* The figure is a real 0 because a live divisor was zero for this employee this month —
                    the explanation, in the same words the pay-item screen uses, rather than an unexplained
                    RM 0.00 that the save will then refuse. */}
                {derivedZeroDivisor && (
                  <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-400">
                    {derivedZeroDivisor}
                  </p>
                )}
                {/* ad6ed930 — what can still be paid to someone who has left, and where a late entry lands. */}
                {leaver && (
                  <p
                    className="rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-800 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-300"
                    data-testid="txn-leaver-info"
                  >
                    {t('leaverInfo', { date: formatDate(leftOn!) })}
                  </p>
                )}
                {derivedError && <p className="text-xs text-destructive">{tErr(derivedError, derivedErrorValues)}</p>}

                {/* c11e81aa — THE BANNER NOW ALSO FIRES WHEN THE NAMED CYCLE HAS NO RUN YET, AND NAMES IT.
                    It used to fire only when the month had no run at all and promise "the regular run";
                    with the cycle chosen up front, a month with a regular run but no Bonus run is exactly
                    the same situation for an entry marked Bonus, and telling that operator their money
                    rides the regular run would be false. See `showWaitingNotice` for why "no target run"
                    on its own is NOT the condition. */}
                {showWaitingNotice && isPeriod(form.payPeriod) && (
                  <p className="rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-800 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-300">
                    {resolvedCycle
                      ? t('cycleAwaitingRun', { cycle: resolvedCycle.name, period: form.payPeriod })
                      : t('noDraftYetNotice', { period: form.payPeriod })}{' '}
                    <Link href={processHref} className="font-medium underline underline-offset-2">
                      {t('noDraftForSelectionLink')}
                    </Link>
                  </p>
                )}
                {identicalExisting && (
                  <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-400">
                    {t('identicalWarning')}
                  </p>
                )}
                {/* 49e7e0a2 — WHAT THIS SAVE IS ABOUT TO MAKE OUT OF DATE. Shown before Save, not after,
                    because after is too late: by the time a run is Processed the payslips exist, the
                    statutory figures have moved and the bank file and returns are exportable. The first
                    line always appears for a processed run; the two below it appear only when that
                    particular run has actually sent something out, so the warning never overstates. */}
                {targetProcessed && (
                  <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-300">
                    <p className="font-medium">{t('processedEditTitle')}</p>
                    <ul className="mt-1 list-disc space-y-0.5 pl-4">
                      {impact?.paymentDisbursed && <li>{t('processedEditPaymentExported')}</li>}
                      {impact?.statutoryFiled && (
                        <li>{t('processedEditStatutoryFiled', { count: impact.statutoryFiledCount })}</li>
                      )}
                      <li>{t('processedEditMarksRecalc')}</li>
                    </ul>
                  </div>
                )}
                {formErrorBlock}

                <div className="flex flex-wrap items-center gap-2">
                  <Button aria-busy={isPending} type="button" size="sm" onClick={() => submitForm(false)} disabled={isPending}>
                    {isPending ? t('saving') : t('save')}
                  </Button>
                  {form.mode === 'create' && (
                    <Button aria-busy={isPending} type="button" size="sm" variant="secondary" onClick={() => submitForm(true)} disabled={isPending}>
                      {t('saveAndAnother')}
                    </Button>
                  )}
                  <Button aria-busy={isPending} type="button" size="sm" variant="outline" onClick={requestCloseForm} disabled={isPending}>
                    {t('cancel')}
                  </Button>
                </div>
              </div>
              </TxnPrompt>
            )}

            {/* ── 4e403268 — DAY-BY-DAY ENTRY ──
                A sibling block rather than a branch inside the form above, because the two are different
                machines: one row with a date and a quantity, versus a header plus a LIST of dated lines.
                They are mutually exclusive (`openForm` and `openDaily` each clear the other), so only one
                is ever on screen and they look like one panel.

                THE MONTH, THE RUN AND THE PAY ITEM ARE THE HEADER. That is the whole point of the change:
                today five days means opening the form five times and re-picking the pay item each time. */}
            {daily && (
              <TxnPrompt title={t('dayGridTitle')} onClose={requestCloseForm} closeLabel={t('close')} wide>
              <div className="space-y-3">
                <InputMethod
                  mode="daily"
                  onLump={switchToLump}
                  onDaily={switchToDaily}
                  dailyDisabled={!dailyAllowed}
                  dailyDisabledHint={t('inputMethodDailyUnavailable')}
                  t={t}
                />

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <div className="space-y-1.5">
                    <Field label={t('monthLabel')}>
                      <input
                        type="month"
                        aria-describedby={dailyMonthHintId}
                        value={daily.payPeriod}
                        onChange={(e) => patchDaily({ payPeriod: e.target.value })}
                        className={inputCls}
                      />
                    </Field>
                    <p id={dailyMonthHintId} className="text-xs text-muted-foreground">{t('effectiveDateHint')}</p>
                  </div>
                  {/* c11e81aa — the same two controls as the single-entry form's, for the same reasons.
                      Both machines share `companyCycles`, `resolvedCycleId` and `resolvedBatchId`, so
                      they cannot disagree about which cycles exist or where a save will land — including
                      the empty option, which is where a fresh grid starts. A grid is ONE entry keyed
                      across dates, so it has one cycle and one run, not one per line. */}
                  <Field label={t('cycleLabel')}>
                    {companyCycles.length > 0 ? (
                      <select
                        value={resolvedCycleId}
                        onChange={(e) => patchDaily({ cycleId: e.target.value })}
                        className={inputCls}
                      >
                        <option value="">{t('cycleNone')}</option>
                        {companyCycles.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    ) : eligibleBatches.length > 0 ? (
                      <select value={resolvedBatchId} onChange={(e) => patchDaily({ batchId: e.target.value })} className={inputCls}>
                        {eligibleBatches.length > 1 && <option value="">—</option>}
                        {eligibleBatches.map((b) => (
                          <option key={b.id} value={b.id}>
                            {cycleLabel(b)}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <p className="px-1 py-2 text-sm text-muted-foreground">{t('pendingRun')}</p>
                    )}
                  </Field>
                  {companyCycles.length > 0 && eligibleBatches.length > 1 && (
                    <Field label={t('runLabel')}>
                      <select value={resolvedBatchId} onChange={(e) => patchDaily({ batchId: e.target.value })} className={inputCls}>
                        <option value="">{t('runAuto')}</option>
                        {eligibleBatches.map((b) => (
                          <option key={b.id} value={b.id}>
                            {cycleLabel(b)}
                          </option>
                        ))}
                      </select>
                    </Field>
                  )}
                  {/* c11e81aa — THE SAME GATE, ON THE OTHER SIDE. A fixed-amount item cannot be keyed day
                      by day, so inside the grid it is not selectable either — otherwise the operator
                      could reach, by changing the pay item, exactly the state the greyed-out radio
                      exists to keep them out of. Greyed rather than removed: the item is real and the
                      list should not appear to lose entries when the mode changes. */}
                  <Field label={t('colItem')}>
                    <Combobox
                      controlled
                      ariaLabel={t('colItem')}
                      value={daily.item}
                      onValueChange={changeDailyItem}
                      placeholder={t('choosePayItem')}
                      searchPlaceholder={t('searchPayItems')}
                      noResultsLabel={t('noPayItemsFound')}
                      legacySuffix=""
                      options={[
                        ...itemOptions.map(option => ({
                          value: option.value,
                          label: option.label,
                          keywords: option.searchDescription,
                          description: option.nonPayable ? t('nonPayableItemOption') : option.employeeDailyRate ? t('employeeDailyRateItemOption') : undefined, disabled: !option.variesByDay,
                        })),
                      ]}
                    />
                  </Field>
                </div>

                {/* THE GRID. `unit` is not a per-line choice — the pay item owns it (2da9937a), and a
                    grid where each line could disagree about whether it holds hours or days is a grid
                    whose total means nothing. It is stated once, in the column heading. */}
                <div className="overflow-x-auto rounded-lg border border-border bg-background">
                  <table className="w-full min-w-[640px] text-sm">
                    <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2 font-medium">{t('colEffectiveDate')}</th>
                        <th className="px-3 py-2 font-medium">{t('dayOfWeek')}</th>
                        <th className="px-3 py-2 text-right font-medium">
                          {requiredUnit ? t(`quantityLabel.${requiredUnit}` as never) : t('quantity')}
                        </th>
                        {/* 7fbcc1e0 (plan revision 2) — the daily rate each line's amount used (its own date's). */}
                        {profileActive && <th className="px-3 py-2 text-right font-medium">{t('dayGridDailyRate')}</th>}
                        <th className="px-3 py-2 text-right font-medium">
                          {derives ? t('derivedAmountLabel') : t('colAmount')}
                        </th>
                        <th className="px-3 py-2 font-medium">{t('colRemarks')}</th>
                        <th className="px-3 py-2 text-right font-medium">{t('actions')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {daily.lines.map((l) => {
                        const dk = dayKeyOf(l.txnDate);
                        const lineAmount = dailyAmountFor(l);
                        const issue = dailyIssueFor(l);
                        const isDupe = dailyDuplicateKeys.includes(l.key);
                        return (
                          <tr key={l.key} className={isDupe ? 'bg-red-50/60 dark:bg-red-500/10' : ''}>
                            <td className="px-3 py-2">
                              <input
                                type="date"
                                aria-label={t('colEffectiveDate')}
                                value={l.txnDate}
                                max={leftOn ?? undefined}
                                onChange={(e) => patchDailyLine(l.key, { txnDate: e.target.value })}
                                className={inputCls}
                              />
                            </td>
                            {/* DERIVED FOR DISPLAY, NEVER STORED, and pinned to UTC midnight so the label
                                is a fact about the calendar day rather than about the operator's timezone
                                (day-lines.ts `dayOfWeekIndex`). */}
                            <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">
                              {dk ? t(`dayShort.${dk}` as never) : '—'}
                            </td>
                            <td className="px-3 py-2">
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                aria-label={requiredUnit ? t(`quantityLabel.${requiredUnit}` as never) : t('quantity')}
                                value={l.quantity}
                                onChange={(e) => patchDailyLine(l.key, { quantity: e.target.value })}
                                className={`${inputCls} text-right`}
                              />
                            </td>
                            {profileActive && (
                              <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-muted-foreground" data-testid="txn-day-line-rate">
                                {dailyDerivedPending ? '…' : (dailyDerivedCurrent?.rates?.[dayEntryKey(l)] ?? '—')}
                              </td>
                            )}
                            <td className="px-3 py-2">
                              <input
                                type={derives ? 'text' : 'number'}
                                min={derives ? undefined : '0'}
                                step={derives ? undefined : '0.01'}
                                readOnly={derives}
                                aria-readonly={derives || undefined}
                                aria-label={derives ? t('derivedAmountLabel') : t('colAmount')}
                                value={
                                  derives
                                    ? dailyDerivedPending
                                      ? t('derivedAmountPending')
                                      : (lineAmount ?? '—')
                                    : l.amount
                                }
                                onChange={(e) => patchDailyLine(l.key, { amount: e.target.value })}
                                className={`${inputCls} text-right${derives ? ' bg-muted/40 text-muted-foreground' : ''}`}
                              />
                            </td>
                            <td className="px-3 py-2">
                              <input
                                type="text"
                                aria-label={t('colRemarks')}
                                value={l.notes}
                                placeholder={t('notesPlaceholder')}
                                onChange={(e) => patchDailyLine(l.key, { notes: e.target.value })}
                                className={inputCls}
                              />
                            </td>
                            <td className="px-3 py-2 text-right">
                              <div className="flex flex-col items-end gap-1">
                                <RowAction
                                  label={t('gridDeleteRow')}
                                  tone="danger"
                                  disabled={daily.lines.length <= 1 || isPending}
                                  onClick={() => removeDailyLine(l.key)}
                                />
                                {/* The refusal names the ROW. Failing a grid of twenty at the end and
                                    saying only "amount must be greater than zero" is what makes bulk
                                    entry worse than one-at-a-time, not better. */}
                                {issue && !isDupe && (
                                  <span className="text-[11px] text-destructive">{t(issue as never)}</span>
                                )}
                                {isDupe && <span className="text-[11px] text-destructive">{t('duplicateRow')}</span>}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    {/* RUNNING TOTALS — the request's point 7. The money total is withheld (not shown as a
                        partial sum) while any line's figure is still unknown; see dayLineTotals. */}
                    <tfoot className="border-t-2 border-border bg-muted/30 text-sm font-medium">
                      <tr>
                        <td className="px-3 py-2" colSpan={2}>
                          {t('dayGridTotal', { count: dailyTotals?.count ?? 0 })}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {dailyTotals?.quantity ??
                            /* No line carries a quantity — an item that needs none. */ '—'}
                        </td>
                        {profileActive && <td className="px-3 py-2" />}
                        <td className="px-3 py-2 text-right tabular-nums">
                          {dailyTotals?.amount != null ? rm(dailyTotals.amount) : t('derivedAmountPending')}
                        </td>
                        <td className="px-3 py-2" colSpan={2} />
                      </tr>
                    </tfoot>
                  </table>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button aria-busy={isPending} type="button" size="sm" variant="secondary" onClick={addDailyLine} disabled={isPending}>
                    {t('dayGridAddDate')}
                  </Button>
                </div>

                <p className="text-xs text-muted-foreground">
                  {profileActive && selected
                    ? t('profileDailyRateGridHint', { employee: selected.name })
                    : derives
                    ? t(requiredUnit ? `derivedAmountHint.${requiredUnit}` : 'derivedAmountHint.none')
                    : t('amountIsFinalHint')}
                </p>
                {/* THE ROUNDING NOTE, ON SCREEN RATHER THAN IN THE RELEASE NOTES. Each day is priced and
                    rounded to the cent on its own, so a split can total a cent away from the same
                    quantity keyed as one figure (15.00 hours = RM584.13 in one line, RM584.14 across
                    five). Per-day is the right answer — the amount shown against a date has to be what
                    that date is worth — but it is a surprise unless it is said. */}
                {derives && <p className="text-xs text-muted-foreground">{t('dayGridRoundingHint')}</p>}
                {/* 7fbcc1e0 — as on One total, with each line's own rate (the rate in force on that line's date). */}
                {derives && (pickedItem?.employeeDailyRate || profileActive) && (dailyDerivedCurrent?.dailyRate ?? (profileActive ? profileBasis : null)) && selected && (
                  <EmployeeDailyRateBasis
                    basis={(dailyDerivedCurrent?.dailyRate ?? profileBasis)!}
                    days={dailyTotals?.quantity != null ? Number(dailyTotals.quantity) : null}
                    employee={selected.name}
                    rm={rm}
                    perLine
                  />
                )}
                {/* 34062f81 — said only when the item's formula actually reads Calendar Days in the Month,
                    so it explains a figure on screen rather than standing as boilerplate. */}
                {derives && pickedItem?.readsCalendarDays && (
                  <p className="text-xs text-muted-foreground">{t('dayGridCalendarDaysHint')}</p>
                )}
                {dailyDerivedCurrent?.zeroDivisor && (
                  <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-400">
                    {dailyDerivedCurrent.zeroDivisor}
                  </p>
                )}
                {dailyDerivedCurrent?.error && (
                  <p className="text-xs text-destructive">{tErr(dailyDerivedCurrent.error, dailyDerivedCurrent.errorValues)}</p>
                )}
                {/* An item with NO rule at all — ABSENT and UNPAID LEAVE on this tenant today. The grid
                    still records the days; the amount is simply the operator's to key until a formula is
                    set on the item in Payroll Item Master. Said plainly rather than leaving a read-only
                    box showing a dash. */}
                {pickedItem?.fromMaster && !derives && (
                  <p className="text-xs text-muted-foreground">{t('dayGridNoRuleHint')}</p>
                )}

                {showWaitingNotice && isPeriod(daily.payPeriod) && (
                  <p className="rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-800 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-300">
                    {resolvedCycle
                      ? t('cycleAwaitingRun', { cycle: resolvedCycle.name, period: daily.payPeriod })
                      : t('noDraftYetNotice', { period: daily.payPeriod })}{' '}
                    <Link href={processHref} className="font-medium underline underline-offset-2">
                      {t('noDraftForSelectionLink')}
                    </Link>
                  </p>
                )}
                {targetProcessed && (
                  <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-300">
                    <p className="font-medium">{t('processedEditTitle')}</p>
                    <ul className="mt-1 list-disc space-y-0.5 pl-4">
                      {impact?.paymentDisbursed && <li>{t('processedEditPaymentExported')}</li>}
                      {impact?.statutoryFiled && (
                        <li>{t('processedEditStatutoryFiled', { count: impact.statutoryFiledCount })}</li>
                      )}
                      <li>{t('processedEditMarksRecalc')}</li>
                    </ul>
                  </div>
                )}
                {formErrorBlock}

                <div className="flex flex-wrap items-center gap-2">
                  {/* ONE save for every line. Not "save each row" — the service writes the whole set in one
                      transaction, so a failure on line nine cannot leave lines one to eight behind. */}
                  <Button aria-busy={isPending} type="button" size="sm" onClick={() => submitDaily()} disabled={isPending}>
                    {isPending ? t('saving') : t('dayGridSave')}
                  </Button>
                  <Button aria-busy={isPending} type="button" size="sm" variant="outline" onClick={requestCloseForm} disabled={isPending}>
                    {t('cancel')}
                  </Button>
                </div>
              </div>
              </TxnPrompt>
            )}

            {/* ── Itemised listing ──
                e1e33ca0 — THE PAYROLL MONTH LIVES HERE NOW, beside Search transactions, because the two
                things that narrow the rows below belong together. It came out of the employee panel,
                where it read as a fifth way of narrowing the employee list and never was one.

                NOTHING ABOUT WHAT IT DOES CHANGED. Same `periodFilter` state, same `changePeriodFilter`
                (which already calls `resetListingView`, exactly right for something that changes which
                rows are on screen), same refetch. Changing the month rebuilds `panelKey` and refires the
                fetch for the SAME employee — `selectedId` is never touched, so nobody is re-picked. And
                "Showing {period} only" stays in the totals strip above, where it already was. */}
            <div className="flex flex-wrap items-end justify-between gap-2 px-4 py-2.5">
              <div className="flex flex-wrap items-end gap-2">
                <Field label={t('periodFilter')} className="w-40">
                  <input
                    type="month"
                    value={periodFilter}
                    onChange={(e) => changePeriodFilter(e.target.value)}
                    className={inputCls}
                  />
                </Field>
                <Field label={t('searchTxnLabel')} className="w-56">
                  <input
                    type="search"
                    value={rowQuery}
                    onChange={(e) => {
                      setRowQuery(e.target.value);
                      setPage(0);
                    }}
                    placeholder={t('searchTxnPlaceholder')}
                    className={inputCls}
                  />
                </Field>
                {/* No Search button on purpose: `rowQuery` filters as you type, so there is nothing to
                    press. The request rules out behaviour changes, and a submit button would be one. */}
                <button
                  type="button"
                  onClick={clearListingFilters}
                  className="h-9 rounded-md border border-border px-3 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  {t('clearFilters')}
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                {/* 4e403268 — the request's point 16: the daily records do NOT disappear once payroll is
                    processed, they become the audit trail behind the figure. Flat is still the default, so
                    nobody's screen changes under them; grouped is one click and shows the month + pay item
                    with its totals, with the days one click further. */}
                <div className="flex rounded-md border border-border p-0.5 text-xs">
                  {(['flat', 'grouped'] as const).map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setListView(v)}
                      aria-pressed={listView === v}
                      className={`rounded px-2 py-1 transition-colors ${
                        listView === v ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {t(v === 'flat' ? 'listViewFlat' : 'listViewGrouped')}
                    </button>
                  ))}
                </div>
                <span className="text-xs text-muted-foreground">
                  {listView === 'grouped'
                    ? t('nGroups', { count: groups.length })
                    : t('nShown', { count: sortedRows.length })}
                </span>
              </div>
            </div>

            {/* ── 4e403268 — GROUPED BY MONTH + PAY ITEM ──
                One line per (month, pay item) with the summed quantity and the summed amount, and the days
                behind it one click away. Nothing here is stored: `buildTxnGroups` is a pure derivation over
                the rows already on screen (existing-context.ts), which is why it cannot disagree with the
                flat list beside it.

                THE STATUS IS THE CONSERVATIVE ROLL-UP. A group holding one line that is not in the
                employee's latest payslip is NOT "Processed", and neither is a group holding one unpaid
                line — 510f4bd1 split that verdict three ways precisely so the screen could stop
                overclaiming, and a group must not put it back together. */}
            {listView === 'grouped' && (
              <div className="overflow-x-auto border-t border-border">
                <table className="w-full min-w-[720px] text-sm">
                  <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <tr>
                      <th className="w-8 px-2 py-2" />
                      <th className="px-3 py-2 font-medium">{t('monthLabel')}</th>
                      <th className="px-3 py-2 font-medium">{t('colItem')}</th>
                      <th className="px-3 py-2 text-right font-medium">{t('dayGridDays')}</th>
                      <th className="px-3 py-2 text-right font-medium">{t('quantity')}</th>
                      <th className="px-3 py-2 text-right font-medium">{t('colAmount')}</th>
                      <th className="px-3 py-2 font-medium">{t('colStatus')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {groups.length === 0 && (
                      <tr>
                        <td colSpan={7} className="px-4 py-10 text-center text-sm text-muted-foreground">
                          {panelLoading ? t('alreadyLoading') : t('noTxnsYet')}
                        </td>
                      </tr>
                    )}
                    {groups.map((g) => {
                      const open = expandedGroupKey === g.key;
                      return (
                        <Fragment key={g.key}>
                          <tr
                            className={`cursor-pointer transition-colors hover:bg-muted/30 ${open ? 'bg-muted/30' : ''}`}
                            onClick={() => setExpandedGroupKey((k) => (k === g.key ? null : g.key))}
                          >
                            <td className="px-2 py-2 text-center align-middle">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setExpandedGroupKey((k) => (k === g.key ? null : g.key));
                                }}
                                aria-expanded={open}
                                aria-label={t('dayGridViewDays')}
                                className="text-muted-foreground transition-colors hover:text-foreground"
                              >
                                <span className={`inline-block text-xs transition-transform ${open ? 'rotate-90' : ''}`}>▶</span>
                              </button>
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 tabular-nums">{g.payPeriod}</td>
                            <td className="whitespace-nowrap px-3 py-2">
                              {g.componentCode ? (
                                <>
                                  <span className="font-mono text-xs">{g.componentCode}</span>{' '}
                                  <span className="text-muted-foreground">{g.componentName}</span>
                                </>
                              ) : (
                                t(`kindLabel.${g.kind}` as never)
                              )}
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums">{g.count}</td>
                            {/* A DASH, NOT A NUMBER, when the group's units disagree or a line carries no
                                quantity: two hours and three days do not add up to five of anything, and a
                                figure there would be contradicted by the rows one click below it. */}
                            <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">
                              {g.quantity != null && g.unit
                                ? `${Number(g.quantity)} ${t(`unitLabel.${g.unit}` as never)}`
                                : '—'}
                            </td>
                            <td className="px-3 py-2 text-right font-medium tabular-nums">{rm(g.total)}</td>
                            <td className="px-3 py-2">
                              <Badge
                                variant={
                                  g.status === 'reprocessRequired' ? 'danger' : g.status === 'processed' ? 'success' : 'info'
                                }
                              >
                                {g.status === 'reprocessRequired'
                                  ? t('statusReprocessRequired')
                                  : g.status === 'processed'
                                    ? t('statusProcessed')
                                    : t('statusPending')}
                              </Badge>
                            </td>
                          </tr>
                          {open && (
                            <tr className="bg-muted/20">
                              <td colSpan={7} className="px-3 pb-3 pt-1">
                                <table className="w-full text-xs">
                                  <thead className="text-left uppercase tracking-wide text-muted-foreground">
                                    <tr>
                                      <th className="px-2 py-1 font-medium">{t('colEffectiveDate')}</th>
                                      <th className="px-2 py-1 font-medium">{t('dayOfWeek')}</th>
                                      <th className="px-2 py-1 text-right font-medium">{t('quantity')}</th>
                                      <th className="px-2 py-1 text-right font-medium">{t('colAmount')}</th>
                                      <th className="px-2 py-1 font-medium">{t('sourceLabel')}</th>
                                      <th className="px-2 py-1 font-medium">{t('colRemarks')}</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-border/60">
                                    {g.rows.map((r) => {
                                      const dk = dayKeyOf(r.txnDate);
                                      return (
                                        <tr key={r.id}>
                                          <td className="whitespace-nowrap px-2 py-1 tabular-nums">{r.txnDate}</td>
                                          <td className="whitespace-nowrap px-2 py-1 text-muted-foreground">
                                            {dk ? t(`dayShort.${dk}` as never) : '—'}
                                          </td>
                                          <td className="px-2 py-1 text-right tabular-nums text-muted-foreground">
                                            {r.quantity != null
                                              ? `${Number(r.quantity)}${r.unit ? ` ${t(`unitLabel.${r.unit}` as never)}` : ''}`
                                              : '—'}
                                          </td>
                                          <td className="px-2 py-1 text-right tabular-nums">{rm(r.amount)}</td>
                                          {/* 'manual' on every row today — nothing writes another source
                                              yet. The column exists so Attendance and Leave can fill it
                                              in without this view being rebuilt. */}
                                          <td className="whitespace-nowrap px-2 py-1 text-muted-foreground">
                                            {t(`sourceValue.${r.source}` as never)}
                                            {r.submission && <>{' · '}<SubmissionLink of={r.submission} /></>}
                                          </td>
                                          <td className="max-w-[18rem] truncate px-2 py-1 text-muted-foreground">
                                            {r.notes ?? '—'}
                                          </td>
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>
                                {/* Editing lives on the flat list, one click away. Duplicating every row
                                    action here would be a second copy of the delete confirmation and the
                                    edit form's open path, and the grouped view's job is to explain a
                                    figure, not to be a second keying surface. */}
                                <p className="mt-2 text-[11px] text-muted-foreground">{t('dayGridEditHint')}</p>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {listView === 'flat' && (
            <div className="overflow-x-auto border-t border-border">
              <table className="w-full min-w-[720px] text-sm">
                <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    {sortTh('payPeriod', t('monthLabel'))}
                    {/* c11e81aa — Payroll item is the PAY ITEM CODE, and the column beside it is that
                        item's own description. They used to be the ledger KIND (the same word on almost
                        every row) and the transaction's note; the note now lives in the View prompt,
                        where a full sentence has room and where Edit puts it too. */}
                    {sortTh('kind', t('colItem'))}
                    <th className="px-3 py-2 font-medium">{t('colDescription')}</th>
                    <th className="px-3 py-2 font-medium">{t('quantity')}</th>
                    {sortTh('txnDate', t('colEffectiveDate'))}
                    {sortTh('amount', t('colAmount'), 'text-right')}
                    {sortTh('status', t('colStatus'))}
                    <th className="px-3 py-2 font-medium text-right">{t('actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {pageRows.length === 0 && (
                    <tr>
                      <td colSpan={8} className="px-4 py-10 text-center text-sm text-muted-foreground">
                        {panelLoading ? t('alreadyLoading') : t('noTxnsYet')}
                      </td>
                    </tr>
                  )}
                  {pageRows.map((r) => (
                    // A row can render up to three <tr>s (itself, its expanded detail, its delete
                    // confirmation), so the key belongs on the Fragment, not on the first <tr>.
                    <Fragment key={r.id}>
                      <tr className={expandedId === r.id ? 'bg-muted/30' : ''}>
                        <td className="px-3 py-2 tabular-nums">{r.payPeriod}</td>
                        {/* The pay item CODE where the row names one, and the generic kind where it does
                            not — exactly what the grouped view has always printed, so the two views of
                            the same rows identify them the same way. */}
                        <td className="px-3 py-2">
                          {r.componentCode ? (
                            <span className="font-mono text-xs">{r.componentCode}</span>
                          ) : (
                            t(`kindLabel.${r.kind}` as never)
                          )}
                        </td>
                        <td className="max-w-[16rem] truncate px-3 py-2 text-muted-foreground">
                          {r.componentName ?? '—'}
                          {r.submission && <div className="text-xs">{t('sourceValue.submission')} · <SubmissionLink of={r.submission} /></div>}
                          {r.attendanceDeduction && <div className="mt-0.5"><AttendanceLineBadge /></div>}
                        </td>
                        <td className="px-3 py-2 tabular-nums text-muted-foreground">
                          {r.quantity != null ? `${Number(r.quantity)}${r.unit ? ` ${t(`unitLabel.${r.unit}` as never)}` : ''}` : '—'}
                        </td>
                        <td className="px-3 py-2 tabular-nums">{r.txnDate}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{rm(r.amount)}</td>
                        <td className="px-3 py-2">{statusBadge(r)}</td>
                        <td className="px-3 py-2">
                          <div className="flex flex-wrap justify-end gap-1">
                            <RowAction label={t('view')} onClick={() => setExpandedId((id) => (id === r.id ? null : r.id))} />
                            <RowAction label={t('edit')} disabled={!r.editable || isPending} onClick={() => openFromRow(r, 'edit')} />
                            <RowAction label={t('duplicate')} disabled={!!r.attendanceDeduction || isPending} onClick={() => openFromRow(r, 'duplicate')} />
                            <RowAction
                              label={t('delete')}
                              disabled={!r.editable || isPending}
                              onClick={() => setConfirmDeleteId(r.id)}
                              tone="danger"
                            />
                          </div>
                        </td>
                      </tr>
                      {/* c11e81aa — View's detail used to open as a THIRD <tr> underneath this one,
                          pushing the rest of the listing down. It is now a prompt over the listing (see
                          `viewRow` below the Card), the same shape Add and Edit open in. */}
                      {confirmDeleteId === r.id && (
                        <tr className="bg-red-50/60 dark:bg-red-500/10">
                          <td colSpan={8} className="px-3 py-2.5 text-xs">
                            <div className="flex flex-wrap items-center gap-3">
                              <span className="text-red-700 dark:text-red-400">{t('deleteTxnBody')}</span>
                              <Button aria-busy={isPending} type="button" size="sm" variant="destructive" onClick={() => doDelete(r.id)} disabled={isPending}>
                                {t('delete')}
                              </Button>
                              <Button type="button" size="sm" variant="outline" onClick={() => setConfirmDeleteId(null)}>
                                {t('cancel')}
                              </Button>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
            )}

            {listView === 'flat' && panel.rows.some((r) => r.attendanceDeduction) && (
              <AttendanceLineNote className="border-t border-border px-4 py-2.5" />
            )}

            {/* The pager belongs to the FLAT list. The grouped view is one line per month + pay item —
                a handful of rows even for an employee with a year of daily overtime — and paging it
                would split a month's groups across two pages for no benefit. */}
            {listView === 'flat' && pageCount > 1 && (
              <div className="flex items-center justify-between border-t border-border px-4 py-2.5 text-xs">
                <Button type="button" size="sm" variant="outline" onClick={() => setPage((p) => Math.max(0, p - 1))} disabled={safePage === 0}>
                  {t('prevPage')}
                </Button>
                <span className="text-muted-foreground">{t('pageOf', { page: safePage + 1, total: pageCount })}</span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))}
                  disabled={safePage >= pageCount - 1}
                >
                  {t('nextPage')}
                </Button>
              </div>
            )}
          </>
        )}
      </Card>

      {/* ── c11e81aa — VIEW, in the same prompt Add and Edit open in ──
          Everything the expanded row carried, plus the four facts the listing itself no longer prints:
          the month, the pay item and its description, and — the point of the move — the REMARK typed on
          this transaction, which used to occupy the column the pay item's description now has. */}
      {viewRow && (
        <TxnPrompt wide={!!viewRow.attendanceDeduction} title={t('viewTxnTitle')} onClose={() => setExpandedId(null)} closeLabel={t('close')}>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-xs text-muted-foreground sm:grid-cols-4">
            <Detail label={t('monthLabel')} value={viewRow.payPeriod} />
            <Detail
              label={t('colItem')}
              value={viewRow.componentCode ?? t(`kindLabel.${viewRow.kind}` as never)}
            />
            <Detail label={t('colDescription')} value={viewRow.componentName ?? '—'} />
            <Detail label={t('colEffectiveDate')} value={viewRow.txnDate} />
            <Detail
              label={t('quantity')}
              value={
                viewRow.quantity != null
                  ? `${Number(viewRow.quantity)}${viewRow.unit ? ` ${t(`unitLabel.${viewRow.unit}` as never)}` : ''}`
                  : '—'
              }
            />
            <Detail label={t('colAmount')} value={rm(viewRow.amount)} />
            <Detail
              label={t('cycleLabel')}
              value={
                `${viewCycleName}${(viewRow.runSeq ?? 1) > 1 ? ` #${viewRow.runSeq}` : ''}`
              }
            />
            <Detail label={t('colStatus')} value={statusLabel(viewRow)} />
            <Detail label={t('createdOn')} value={viewRow.createdOn} />
            <Detail label={t('createdBy')} value={viewRow.createdBy ?? '—'} />
            <Detail label={t('sourceLabel')} value={<>{t(`sourceValue.${viewRow.source}` as never)}{viewRow.submission && <>{' · '}<SubmissionLink of={viewRow.submission} /></>}</>} />
            <div className="col-span-2 sm:col-span-4">
              <Detail label={t('colRemarks')} value={viewRow.notes ?? '—'} />
            </div>
          </dl>
          {/* Two different statements, and they used to be one. `lockedHint` is now the CLOSED case only
              — genuinely frozen, in the app and by the 0011 triggers. A row on a processed run is still
              editable, and what the operator needs to know there is the price of editing it, not that
              they cannot. */}
          {viewRow.attendanceDeduction && <AttendanceLineDays line={viewRow.attendanceDeduction} />}
          {viewRow.attendanceDeduction && <AttendanceLineNote className="mt-3" />}
          {!viewRow.editable && !viewRow.attendanceDeduction && (
            <p className="mt-3 text-xs text-amber-700 dark:text-amber-400">{t('lockedHint')}</p>
          )}
          {/* 510f4bd1 — a THIRD statement, because `paidEditableHint` ("this has already been paid on a
              processed run") is simply untrue of a row that is not in the payslip. Saying it there would
              be the very confusion the request reports. */}
          {viewRow.editable && viewRow.status === 'reprocessRequired' && (
            <p className="mt-3 text-xs text-red-700 dark:text-red-400">{t('stalePendingHint')}</p>
          )}
          {viewRow.editable && viewRow.recalcOnEdit && viewRow.status !== 'reprocessRequired' && (
            <p className="mt-3 text-xs text-amber-700 dark:text-amber-400">{t('paidEditableHint')}</p>
          )}
          {/* The employee is waiting to be recalculated for a reason that is not THIS row (attendance
              recompute, or another line that has since been deleted). Said here rather than in the
              badge: the badge is about the row, this is not. */}
          {viewRow.status !== 'reprocessRequired' && viewRow.batchNeedsRecalcForEmployment && (
            <p className="mt-3 text-xs text-amber-700 dark:text-amber-400">{t('employeeReprocessHint')}</p>
          )}
          <div className="mt-4 flex justify-end">
            <Button type="button" size="sm" variant="outline" onClick={() => setExpandedId(null)}>
              {t('close')}
            </Button>
          </div>
        </TxnPrompt>
      )}

      {/* Unsaved-changes gate — on switching employee, and (c11e81aa) on dismissing the entry prompt with
          work still in it. Save is offered only when the form would actually save; otherwise the honest
          choices are discard and stay. It is rendered LAST so it sits over the prompt it is asking about. */}
      {(pendingEmployeeId != null || pendingClose) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-lg border border-border bg-background p-5 shadow-lg">
            <h3 className="text-sm font-semibold text-foreground">{t('unsavedTitle')}</h3>
            {/* The same question, asked about the two different things it can be asked about. Reusing the
                switch-employee wording for a plain Close would name an employee nobody is switching to. */}
            <p className="mt-1 text-sm text-muted-foreground">
              {pendingClose ? t('unsavedBodyClose') : t('unsavedBody')}
            </p>
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <Button type="button" size="sm" variant="outline" onClick={cancelGate}>
                {t('cancel')}
              </Button>
              <Button type="button" size="sm" variant="secondary" onClick={completeSwitch}>
                {t('discard')}
              </Button>
              {/* 4e403268 — Save is offered when EITHER machine would actually save. Offering it for an
                  invalid grid would put the operator one click from a refusal they cannot see the cause
                  of, because the failing row is behind a modal. */}
              <Button aria-busy={isPending}
                type="button"
                size="sm"
                disabled={
                  isPending ||
                  (form == null && daily == null) ||
                  (form != null && formInvalid(form) != null) ||
                  (daily != null && dailyInvalid(daily) != null)
                }
                onClick={() => saveThenSwitch()}
              >
                {t('save')}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* r256 — THE ONE CONFIRMATION. One question, two answers, in the place the operator was already
          working. It replaces r255's message-plus-button, which the reporter rejected: that read like a
          rejection followed by a control they had to find, and it committed the widening in a separate
          transaction from the money it was widened for.

          Continue re-runs the SAME save with the confirmation, and the service widens the run, writes the
          transaction and marks the reprocessing as ONE transaction — so there is no state in which the
          employee is on the run and the entry was never saved. Cancel writes nothing at all and leaves
          the entry untouched underneath.

          It is rendered LAST, over the entry prompt it is asking about, exactly as the unsaved-changes
          gate above is. There is no × and no backdrop dismissal: the two answers are the two answers, and
          a third way out that looks like neither is how an operator ends up unsure what was saved. */}
      {scopeConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div role="dialog" aria-modal="true" className="w-full max-w-md rounded-lg border border-border bg-background p-5 shadow-lg">
            <h3 className="text-sm font-semibold text-foreground">
              {t('scopeConfirmTitle', { employee: scopeConfirm.detail.employee, period: scopeConfirm.detail.period })}
            </h3>
            {/* WHY the run does not cover them — the same three facts the refusal named, because a question
                the operator cannot see the grounds for is not a question they can answer. */}
            <p className="mt-2 text-sm text-muted-foreground">
              {t('scopeConfirmBody', {
                employee: scopeConfirm.detail.employee,
                period: scopeConfirm.detail.period,
                scope: scopeConfirm.detail.scope,
              })}
            </p>
            {/* And what Continue will DO — including, on a processed run, that it marks a reprocessing.
                Leaving that unsaid would make Continue look smaller than it is. */}
            <p className="mt-2 text-sm text-muted-foreground">
              {t('scopeConfirmEffect', {
                employee: scopeConfirm.detail.employee,
                processed: scopeConfirm.detail.processed ? 'yes' : 'no',
              })}
            </p>
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <Button aria-busy={isPending} type="button" size="sm" variant="outline" onClick={cancelScopeConfirm} disabled={isPending}>
                {t('cancel')}
              </Button>
              <Button aria-busy={isPending} type="button" size="sm" onClick={scopeConfirm.retry} disabled={isPending}>
                {isPending ? t('scopeConfirmBusy') : t('scopeConfirmContinue')}
              </Button>
            </div>
          </div>
        </div>
      )}
    </CollapsibleEmployeePanel>
  );
}

/**
 * c11e81aa — THE PROMPT Add, Edit and View open in, so the listing never scrolls away underneath them.
 *
 * It is the shape the unsaved-changes gate in this same file has always used — `fixed inset-0 z-50` over
 * a dimmed backdrop — widened and given a header, rather than a dialog primitive imported for the
 * occasion. Two reasons. This screen's entry form is a 400-line block of live client state that the file
 * already owns; wrapping it is a change to where it is drawn and nothing else, which is what makes the
 * move reviewable. And a portalled primitive would move the form OUT of this component's tree in the
 * DOM, which is a change to how every existing test reaches it for no gain the operator can see.
 *
 * DISMISSAL GOES THROUGH `onClose`, NEVER STRAIGHT TO `closeForm`. The backdrop, the ×, Escape and
 * Cancel are four ways of asking the same question, and for the entry prompt the answer is
 * `requestCloseForm`, which stops and asks when there is unsaved work in it.
 */
function TxnPrompt({
  title,
  onClose,
  closeLabel,
  wide,
  children,
}: {
  title: string;
  onClose: () => void;
  closeLabel: string;
  /** The day grid is a table and needs the room; the single entry and the detail do not. */
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4 sm:items-center"
      // MOUSE DOWN, not click: a drag that STARTS inside the panel (selecting the text of a remark) and
      // ends on the backdrop is a click on the backdrop, and closing the form on it would throw the
      // operator's typing away for the crime of selecting some of it.
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        // Escape from anywhere inside the panel. It is on the panel rather than on `window` so two
        // stacked prompts cannot both answer one key press — the gate above this one owns its own.
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            // An open list inside the panel has already used this key to close itself, and marked it so (9d152a92).
            if (!e.defaultPrevented) onClose();
          }
        }}
        className={`my-8 w-full ${wide ? 'max-w-5xl' : 'max-w-3xl'} rounded-lg border border-border bg-background shadow-lg`}
      >
        <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-3">
          <h3 className="text-sm font-semibold text-foreground">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label={closeLabel}
            className="-mr-1 rounded-md px-2 py-0.5 text-lg leading-none text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            ×
          </button>
        </div>
        {/* The panel scrolls, not the page behind it: a long day grid must not push its own Save button
            past the bottom of the window. */}
        <div className="max-h-[75vh] overflow-y-auto p-5">{children}</div>
      </div>
    </div>
  );
}

function RowAction({
  label,
  onClick,
  disabled,
  tone,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  tone?: 'danger';
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`rounded-md border border-border px-2 py-1 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
        tone === 'danger'
          ? 'text-red-700 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/10'
          : 'text-muted-foreground hover:bg-muted hover:text-foreground'
      }`}
    >
      {label}
    </button>
  );
}

/**
 * 4e403268 — the request's Input Method selector, rendered identically above both machines so switching
 * feels like one control rather than two screens.
 *
 * Radios rather than a segmented button, because that is what the control MEANS: two mutually exclusive
 * ways to record the same thing, one of them currently chosen. A fieldset + legend is what gives a screen
 * reader the same grouping the sighted reader gets from the box.
 */
function InputMethod({
  mode,
  onLump,
  onDaily,
  dailyDisabled,
  dailyDisabledHint,
  t,
}: {
  mode: 'lump' | 'daily';
  onLump: () => void;
  onDaily: () => void;
  /** c11e81aa — the picked pay item pays ONE figure for the month, so there is nothing to split by date.
   *  Decided from the item's own rule on the server (payRuleAllowsDayByDay), never from the form's shape. */
  dailyDisabled?: boolean;
  /** Why it is greyed out. Shown beside the option, because an option a person cannot use and cannot see
   *  the reason for reads as a broken screen — which is the complaint this whole item is about. */
  dailyDisabledHint?: string;
  t: (key: string) => string;
}) {
  return (
    <fieldset className="rounded-md border border-border px-3 py-2">
      <legend className="px-1 text-[10px] uppercase tracking-wide text-muted-foreground">{t('inputMethod')}</legend>
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <label className="flex items-center gap-2">
          <input
            type="radio"
            name="txn-input-method"
            checked={mode === 'lump'}
            onChange={onLump}
            className="h-3.5 w-3.5 accent-primary"
          />
          <span>{t('inputMethodLump')}</span>
        </label>
        <label className={`flex items-center gap-2 ${dailyDisabled ? 'text-muted-foreground' : ''}`}>
          <input
            type="radio"
            name="txn-input-method"
            checked={mode === 'daily'}
            disabled={dailyDisabled}
            onChange={onDaily}
            className="h-3.5 w-3.5 accent-primary disabled:cursor-not-allowed"
          />
          <span>{t('inputMethodDaily')}</span>
        </label>
      </div>
      {dailyDisabled && dailyDisabledHint && (
        <p className="mt-1 text-xs text-muted-foreground">{dailyDisabledHint}</p>
      )}
    </fieldset>
  );
}

/**
 * 7fbcc1e0 — what the screen says beside a Pay Item priced at the EMPLOYEE's own daily rate, every figure the server's:
 * the employee's pay basis, the daily rate the amount used, and the working days the monthly payroll already pays them
 * automatically that month — then the note that the days keyed here are paid IN ADDITION, so nobody pays the same days
 * twice by accident. `days` is the quantity keyed (One total) or the grid's day total (Day by day); nothing is
 * multiplied here, the amounts on screen are the server's.
 */
function EmployeeDailyRateBasis({
  basis,
  days,
  employee,
  rm,
  perLine,
}: {
  basis: TxnDailyRateBasis;
  days: number | null;
  employee: string;
  rm: (v: string | number) => string;
  perLine: boolean;
}) {
  const t = useTranslations('payroll.transactions.individual');
  const strong = (chunks: ReactNode) => <strong>{chunks}</strong>;
  return (
    <div className="space-y-2" data-testid="txn-daily-rate-basis">
      <dl className="grid grid-cols-1 gap-2 rounded-md border border-border bg-muted/30 px-3 py-2 text-xs sm:grid-cols-3">
        <div>
          <dt className="text-muted-foreground">{t('dailyRatePayBasis')}</dt>
          <dd className="font-medium">{t('dailyRatePayBasisDaily')}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t('dailyRateFromProfile')}</dt>
          <dd className="font-medium tabular-nums">{basis.rate != null ? rm(basis.rate) : '—'}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t('dailyRateAutomaticDays')}</dt>
          <dd className="font-medium tabular-nums">
            {basis.automaticWorkingDays != null ? t('dailyRateWorkingDays', { count: basis.automaticWorkingDays }) : '—'}
          </dd>
        </div>
      </dl>
      {!perLine && basis.rate != null && days != null && (
        <p className="text-xs text-emerald-700 dark:text-emerald-400">{t('dailyRateWorking', { rate: rm(basis.rate), days })}</p>
      )}
      {days != null && (
        <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-400">
          {basis.automaticWorkingDays != null
            ? t.rich('dailyRateInAddition', { days, automatic: basis.automaticWorkingDays, employee, strong })
            : t.rich('dailyRateInAdditionNoCount', { days, employee, strong })}
        </p>
      )}
      {perLine && <p className="text-xs text-muted-foreground">{t('dailyRatePerLineHint')}</p>}
    </div>
  );
}

/** 6e7d2d2f — the Transaction Submission a row was transferred from, opened on HR's review page. */
function SubmissionLink({ of }: { of: { id: string; reference: string } }) {
  return <Link prefetch={false} className="text-primary hover:underline" href={`/payroll/transaction-submission/${of.id}`} data-txn-submission={of.id}>{of.reference}</Link>;
}

function Detail({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <dt className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="text-foreground">{value}</dd>
    </div>
  );
}
