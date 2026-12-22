import type { ProcessedPayslipViewRow } from '@/core/payroll-view';
import { payrollRunLabel, payslipCycleLabel } from '@/core/payslip-cycle-label';
import type { ColAlign, ReportData } from '@/lib/report-export';
// 417d4937 — the shared read-time repair for RECORD-line labels. Pure and dependency-free, so this pure
// builder stays pure; it is the SAME rule history-table.tsx and history-pivot.ts apply, which is what
// stops the file and the screen naming one item two ways.
import {
  payItemLinesForCategory, payItemLinesReconcile, recordLineIdentity,
  type NamedPayItemLine, type OtLegKind, type PayItemNames,
} from '@/core/payslip-earning-lines';
import { payslipConfiguredContributions } from '@/core/payslip-configured-contributions';
// 3c88d593 — the ONE rule for which days a payslip claims. Pure and dependency-free, so this pure builder
// stays pure; the screen and both exports read the same function rather than three copies of the rule.
import { payslipSegmentOf } from '@/core/payslip-segment';
import { deriveHistoryBreakdown, type HistoryBreakdown } from './history-breakdown';
import type { PayslipAbsenceLine } from '@/core/payslip-absence-lines';

/**
 * Feedback 0fcb2557 — "Export to Excel" on Transaction View › History.
 *
 * ONE WIDE SHEET, ON PURPOSE. The reporter asked for a two-sheet workbook (summary on one tab, the
 * line-by-line breakdown on the other) and the approved plan declines it in as many words: a SINGLE table
 * is what Excel's own sort, filter and pivot tools act on, whereas two sheets leave the reader matching
 * rows up by Employee ID and period by hand. So every payslip is one row, and the per-item detail that
 * lives inside an expanded row on screen becomes COLUMNS beside it.
 *
 * NO GRAND-TOTAL ROW. A totals row sitting inside the data is precisely what breaks Excel's sorting and
 * filtering — sort the sheet and the total lands in the middle of it. The columns are numeric, so a
 * finance user totals any of them in one click; that is the substitute, and it is a better one.
 *
 * A REGROUP, NEVER A RECOMPUTATION. Every money figure comes out of `deriveHistoryBreakdown` — the same
 * derivation the screen's expanded panel runs, i.e. what the payslip STORED. The file and the panel
 * therefore cannot disagree, which is the whole point of an export used for reconciliation.
 *
 * 417d4937 — THE ONE STRING THAT IS NOT COPIED STRAIGHT THROUGH, and it is here precisely so that rule
 * keeps holding. A "Recorded:" column is headed by the record line's name, and until r196 the kernel took
 * that name from the transaction's free-text remark, so an already-calculated payroll carries
 * "A0020 - DIRECTOR FEE" against pay item A0040. The panel repairs it at read time through
 * `recordLineIdentity`; if this file did not, the sheet downloaded FROM that panel, under the same
 * filters, would head the same column with the words the panel no longer shows. Not one FIGURE moves —
 * amounts and codes are still copied, and a code the catalogue does not hold (every TXN_* line) keeps its
 * stored name by construction. Omit `payItemNames` and the file is byte-identical to before.
 *
 * THE EMPLOYEE-SHARE TRAP. The EPF / SOCSO / SKBBK / EIS / PCB columns are
 * `employerBorne.employee.*` — what actually came off take-home — exactly as history-table.tsx prints in
 * both the summary row and the expanded panel. They are NOT the raw statutory blob and NOT what the
 * payroll register reports (`listPayrollRegisterAcross` deliberately reports the FULL computed share, so
 * when an "employer bears" flag is set this file's EPF and the per-run Transaction Detail file's
 * "EPF (Employee)" legitimately differ). That is why these headers deliberately do NOT reuse the
 * register's "(Employee)" wording: two columns that mean different things must not read the same.
 *
 * PURE. No React, no i18n, no DB — captions arrive pre-translated from the route, so the whole column
 * layout is unit-testable (test/history-export.test.ts) the way history-pivot.ts is. Headers stay
 * ENGLISH and come from the constant below (ADR-0047 §9, the same posture as the batch and register
 * exports).
 */

const num = (v: unknown) => {
  const x = Number(v ?? 0);
  return Number.isFinite(x) ? x : 0;
};

/**
 * A money cell, UNFORMATTED: a bare decimal the workbook writer (lib/report-xlsx.ts) stores as a NUMBER in a
 * money column and shows with two decimals. "RM 5,600.00" would land as text an operator cannot sum — which
 * would defeat the one thing this file exists for. 5600.00, not "RM 5,600.00".
 */
const money = (v: unknown): string => {
  const x = Number(v ?? 0);
  return Number.isFinite(x) ? x.toFixed(2) : '';
};

/** The fixed block, in file order: who, when and which run. Frozen columns first — see `HISTORY_EXPORT_FREEZE`.
 *  a74c4ba8 — everything up to and including Status is unchanged; the money columns that followed it are now the
 *  ordered groups below. */
const FIXED_COLUMNS: { label: string; align: ColAlign }[] = [
  // ── The frozen block: who and when. Four columns, matching the approved mockup's "the first four
  //    columns stay put" — Excel keeps them on screen while the reader scrolls across the money.
  { label: 'Payroll Period', align: 'left' },
  { label: 'Payroll Cycle', align: 'left' },
  { label: 'Employee ID', align: 'left' },
  { label: 'Employee Name', align: 'left' },
  // Run No. sits immediately AFTER the frozen block rather than inside it (the plan's column list and its
  // `freeze: 4` disagreed; the mockup settles it — the four sticky columns it draws are period, cycle,
  // employee id, name). It has to be somewhere: ADR-0024 Wave 2C lets one (company, month) hold several
  // runs of the same type, and without it two such rows are indistinguishable.
  { label: 'Run No.', align: 'right' },
  { label: 'Company', align: 'left' },
  // 3c88d593 — WHICH DAYS THIS EMPLOYER PAID FOR, beside the employer that paid them. Blank on every
  // payslip that covered its whole month, which is every payslip until an entity transfer split one: the
  // Payroll Period column already says which month, and filling these with a synthesised whole-month range
  // would put a claim in the sheet that no payslip made. Two columns rather than one text range because
  // Excel sorts and filters dates, which is the one thing this file exists for.
  { label: 'Covered From', align: 'left' },
  { label: 'Covered To', align: 'left' },
  { label: 'Status', align: 'left' },
];

/** English headers of the fixed block, in order — exported so the test can pin them. */
export const HISTORY_EXPORT_FIXED_COLUMNS: readonly string[] = FIXED_COLUMNS.map((c) => c.label);

/** Leading columns kept as Excel's frozen pane: period, cycle, employee id, employee name. */
export const HISTORY_EXPORT_FREEZE = 4;

/**
 * a74c4ba8 — THE MONEY COLUMNS, IN THE REPORTER'S ORDER, AFTER STATUS:
 *   Basic Salary (Original) · Pro-Rate Basic Salary · earning items · Total Earning ·
 *   employee statutory deductions · deduction items · Total Deduction · Net Pay ·
 *   non-payable items · employer contributions · Total Employer Contribution (last).
 *
 * WHERE THE ITEMS COME FROM — the payslip's OWN stamp, never today's catalogue. Which group a line joins is what
 * the run declared (its display category and cash bucket, read through the same shared helpers the History panel
 * uses), so a pay item recategorised in March cannot move January's money to another group. Customised items join
 * their group exactly like standard ones: nothing here lists a pay-item code.
 *
 * NOTHING IS DROPPED, AND THE GROUPS STILL ADD UP. Item lines explain a figure only when they add up to it — the
 * same reconciliation gate the panel applies (`payItemLinesReconcile`). Money that is not itemised (overtime the
 * attendance engine recorded without a pay item is itemised by its leg; a payslip calculated before per-item
 * detail was saved; a loan or carry-forward recovery inside Other deductions) appears in a "(not itemised)" column
 * of its group, so Total Earning and Total Deduction are always the sum of the columns before them.
 *
 * NO FIGURE IS RECALCULATED. Basic Salary (Original) is the salary the run saved (`statutory.salaryBasis`), blank
 * on payslips calculated before that was saved — never derived. Total Earning, Total Deduction and Net Pay are the
 * payslip's stored gross, total deductions and net. Total Employer Contribution is the employer columns before it.
 */
export const HISTORY_EXPORT_TOTAL_COLUMNS = ['Total Earning', 'Total Deduction', 'Net Pay'] as const;

/** Header suffix of a group's "(not itemised)" column. */
export const NOT_ITEMISED = ' (not itemised)';

/** The English label of an attendance overtime leg — the same words the History panel prints (en.json `otLeg*`).
 *  Headers stay English (ADR-0047 §9), so they are constants here. */
const OT_LEG_HEADER: Record<OtLegKind, string> = {
  workday: 'Overtime — normal working day',
  rest_day: 'Overtime — rest day',
  rest_day_excess: 'Overtime — rest day, beyond normal hours',
  holiday: 'Overtime — public holiday',
  holiday_excess: 'Overtime — public holiday, beyond normal hours',
};

/** Kept for compatibility with earlier callers; recorded provenance lines are no longer separate columns. */
export const RECORDED_ITEM_PREFIX = 'Recorded item: ';

export type HistoryExportInput = {
  /** Already scope-guarded rows from `listProcessedPayslipsAcross`. This module authorises nothing. */
  rows: ProcessedPayslipViewRow[];
  /** efece4ce — companies whose HRD Corp levy is registered. Anything else gets a BLANK HRDF cell rather
   *  than a 0, mirroring the screen's "Not registered": a 0 there is a policy statement, not a figure. */
  hrdfRegisteredCompanyIds?: string[];
  /** Pre-translated run-type captions keyed by run type (a computed t() key stays out of this module). */
  cycleLabels?: Record<string, string>;
  /** a74c4ba8 — payroll cycle id → its configured name, read once per export by the caller. A run opened under
   *  a cycle prints that name; a run opened under none keeps its run-type caption (`payslipCycleLabel`). */
  cycleNames?: Record<string, string>;
  /** Pre-translated batch-status captions keyed by status. */
  statusLabels?: Record<string, string>;
  /** Sheet name + heading. Excel truncates the sheet name at 31 characters. */
  title: string;
  /** ASCII-safe filename stem; the serializer appends the extension. */
  filename: string;
  /** Which download this is — the employee / company / scope caption printed under the title. */
  filterCaption?: string | null;
  /** The filters the file was taken under, printed on the sheet so it can be filed. */
  filterDescription?: string | null;
  /** The "named columns are blank where no per-item detail was saved" sentence, already translated.
   *  Printed ONLY when at least one row in the file actually lacks per-item detail. */
  detailNote?: string | null;
  /**
   * 417d4937 — code → the pay item's CURRENT description, read by the route from the same catalogue the
   * screen reads. Used ONLY to head a non-payable record line's column with the label the panel shows (see
   * `recordLineIdentity`); the stamped component lines keep the payslip's own name, which was never wrong.
   */
  payItemNames?: PayItemNames;
};

/** The builder's table plus how each column is formatted in the workbook (index-aligned to `columns`). */
export type HistoryExportData = ReportData & { format: { money: boolean[]; highlight: boolean[] } };

/** One item line as this file reads it: the key its column is found by, the heading and the amount. */
type ItemLine = { key: string; header: string; amount: number };
/** One dynamic column: the key it belongs to and the header it prints. */
type DynamicColumn = { key: string; header: string };

const itemKey = (code: string | null | undefined, name: string) => (code && code.trim() ? code.trim() : `name:${name}`);

/**
 * The columns for one group: one per distinct key, ordered by code (pay-item setup order; legs and
 * name-only lines after the codes), headed with the item's stored name.
 *
 * Two different codes can carry the same name (nothing stops an operator doing that), and two identical
 * headers on a reconciliation sheet is exactly the kind of ambiguity this file exists to remove — so a
 * shared name is disambiguated by its code rather than left to look like a duplicate column.
 */
function dynamicColumns(names: Map<string, string>, taken: Set<string>): DynamicColumn[] {
  const keys = [...names.keys()].sort((a, b) => {
    const an = a.startsWith('name:') || a.startsWith('leg:'), bn = b.startsWith('name:') || b.startsWith('leg:');
    return an === bn ? a.localeCompare(b) : an ? 1 : -1;
  });
  const baseOf = (key: string) => names.get(key) || key;
  const seen = new Map<string, number>();
  for (const key of keys) seen.set(baseOf(key), (seen.get(baseOf(key)) ?? 0) + 1);
  return keys.map((key) => {
    const base = baseOf(key);
    let header = (seen.get(base) ?? 0) > 1 && base !== key && !key.startsWith('name:') ? `${base} (${key})` : base;
    // A heading that repeats a fixed or another group's heading names its code, so no two columns read the same.
    if (taken.has(header) && !key.startsWith('name:') && !key.startsWith('leg:')) header = `${base} (${key})`;
    while (taken.has(header)) header = `${header} `;
    taken.add(header);
    return { key, header };
  });
}

/** Sum a payslip's lines by key. Two lines of one code in one payslip are ADDED, never last-wins — an
 *  export that silently drops half an item is the failure this file must not have. */
function amountsByKey(lines: ItemLine[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const l of lines) out.set(l.key, (out.get(l.key) ?? 0) + num(l.amount));
  return out;
}

/** A group of item lines that explains `figure`, or nothing when they do not add up to it (the panel's gate).
 *  Returns the lines and what is left unexplained (the whole figure when the lines do not reconcile). */
function explain(lines: NamedPayItemLine[], figure: number): { lines: NamedPayItemLine[]; rest: number } {
  if (payItemLinesReconcile(lines, figure)) return { lines, rest: 0 };
  return { lines: [], rest: figure };
}

const lineOf = (l: { code?: string | null; name: string; amount: number; otLeg?: OtLegKind | null }): ItemLine =>
  l.otLeg
    ? { key: `leg:${l.otLeg}`, header: OT_LEG_HEADER[l.otLeg], amount: num(l.amount) }
    : { key: itemKey(l.code, l.name), header: l.name || l.code || '', amount: num(l.amount) };

type SlipColumns = {
  basicOriginal: number | null;
  earnings: ItemLine[];
  earningsRest: { allowances: number; overtime: number; bonus: number; claim: number };
  cp38: number;
  unpaidLeave: number | null;
  absent: number | null;
  deductions: ItemLine[];
  deductionsRest: number;
  /** a32e894e Stage 3 — the unpaid-leave deduction HR named under deduction pay items, one line per item. */
  unpaidLeaveItems: ItemLine[];
  nonPayable: ItemLine[];
  contributions: ItemLine[];
};

/** a32e894e Stage 3 — what of an unpaid-leave line no pay item names (the whole line when nothing is named); null
 *  when the items name all of it, so the 'Unpaid Leave' cell is blank rather than 0.00. */
function unpaidLeaveRest(line: PayslipAbsenceLine): number | null {
  if (!line.parts || line.parts.length === 0) return line.amount;
  const rest = Math.round((line.amount - line.parts.reduce((t, p) => t + p.amount, 0)) * 100) / 100;
  return rest > 0 ? rest : null;
}

/** Everything one payslip contributes to the money columns. Pure regrouping of stored figures. */
function slipColumns(row: ProcessedPayslipViewRow, b: HistoryBreakdown, payItemNames?: PayItemNames): SlipColumns {
  const salaryBasis = (b.st as { salaryBasis?: { basicSalary?: unknown } }).salaryBasis;
  const original = salaryBasis && salaryBasis.basicSalary != null ? Number(salaryBasis.basicSalary) : null;
  // Earnings: the panel's OWN lists (each already gated against the figure it explains, empty otherwise), so the
  // file and the panel cannot itemise one payslip two ways. Claim has no panel list, so it is gated here the same way.
  const claim = explain(payItemLinesForCategory(b.componentLines, 'claim'), b.claim);
  const otConvert = b.st.otConvert && b.otConvertAmount
    ? [{ code: b.st.otConvert.code, name: b.st.otConvert.name, amount: b.otConvertAmount }] : [];
  // Deductions: the panel's pair — the named absence rows, the CP38 row decided against them, and the items
  // that explain what is left (`deductionLines`, empty unless they add up to `absence.residual`).
  const a = b.absence;
  const residual = a.showResidual ? a.residual : 0;
  return {
    basicOriginal: original !== null && Number.isFinite(original) ? original : null,
    earnings: [...b.allowanceLines, ...otConvert, ...b.overtimeLines, ...b.bonusLines, ...claim.lines].map(lineOf),
    earningsRest: {
      allowances: b.allowanceLines.length ? 0 : b.allowanceNet,
      overtime: b.overtimeLines.length ? 0 : b.overtime,
      bonus: b.bonusLines.length ? 0 : b.bonus,
      claim: claim.rest,
    },
    cp38: a.cp38.show ? a.cp38.amount : 0,
    // a32e894e Stage 3 — the part HR named under a deduction pay item is reported under that item (its own column,
    // `unpaidLeaveItems`); `unpaidLeave` keeps what no item names. A slip without named parts is exactly as before.
    unpaidLeave: a.unpaidLeave ? unpaidLeaveRest(a.unpaidLeave) : null,
    unpaidLeaveItems: a.unpaidLeave?.parts ? a.unpaidLeave.parts.map((p) => ({ key: itemKey(p.code, p.name), header: `${p.code} ${p.name}`, amount: p.amount })) : [],
    absent: a.absent ? a.absent.amount : null,
    deductions: b.deductionLines.map(lineOf),
    deductionsRest: b.deductionLines.length ? 0 : residual,
    // Non-payable: what the run stamped non-payable, plus an imported month's own non-payable lines. A recorded
    // line keeps the label the panel prints (417d4937 `recordLineIdentity`).
    nonPayable: b.nonPayableLines.map((l) => {
      const identity = recordLineIdentity(l, payItemNames);
      return { key: itemKey(l.code, identity.name), header: identity.name || l.code, amount: num(l.amount) };
    }),
    // Employer contribution pay items the run recorded (the printed payslip's own list).
    contributions: payslipConfiguredContributions(row.statutory).map((l) => ({ key: itemKey(l.code, l.name), header: l.name || l.code, amount: l.amount })),
  };
}

/**
 * Fold processed payslips into ONE wide table.
 *
 * `rows` arrive ALREADY scope-guarded from `listProcessedPayslipsAcross` via the route's `scopedAdmin()`;
 * this function introduces no authorisation of its own and must not be handed rows from anywhere else.
 */
export function buildHistoryExport(input: HistoryExportInput): HistoryExportData {
  const rows = input.rows;
  const hrdfRegistered = new Set(input.hrdfRegisteredCompanyIds ?? []);
  const cycleLabels = input.cycleLabels ?? {};
  const cycleNames = input.cycleNames ?? {};
  const statusLabels = input.statusLabels ?? {};

  // ── Pass 1: which columns exist across the WHOLE row set, so every employee gets the same columns. ──
  const breakdowns = rows.map((r) => deriveHistoryBreakdown(r));
  const slips = rows.map((r, i) => slipColumns(r, breakdowns[i], input.payItemNames));
  const anyDetailNotRecorded = breakdowns.some((b) => b.detailNotRecorded);
  const names = { earnings: new Map<string, string>(), deductions: new Map<string, string>(), unpaidLeaveItems: new Map<string, string>(), nonPayable: new Map<string, string>(), contributions: new Map<string, string>() };
  const any = { allowances: false, overtime: false, bonus: false, claim: false, unpaidLeave: false, absent: false, deductionsRest: false };
  for (const s of slips) {
    // Keep the first NON-EMPTY heading seen for a key: a later run may name an item an earlier one did not.
    const note = (map: Map<string, string>, lines: ItemLine[]) => { for (const l of lines) if (!map.get(l.key)) map.set(l.key, l.header); };
    note(names.earnings, s.earnings); note(names.deductions, s.deductions); note(names.unpaidLeaveItems, s.unpaidLeaveItems);
    note(names.nonPayable, s.nonPayable); note(names.contributions, s.contributions);
    if (s.earningsRest.allowances) any.allowances = true;
    if (s.earningsRest.overtime) any.overtime = true;
    if (s.earningsRest.bonus) any.bonus = true;
    if (s.earningsRest.claim) any.claim = true;
    if (s.unpaidLeave !== null) any.unpaidLeave = true;
    if (s.absent !== null) any.absent = true;
    if (s.deductionsRest) any.deductionsRest = true;
  }
  const taken = new Set<string>([...HISTORY_EXPORT_FIXED_COLUMNS, 'Basic Salary (Original)', 'Pro-Rate Basic Salary',
    'Total Earning', 'EPF', 'SOCSO', 'SKBBK', 'EIS', 'PCB', 'CP38', 'Zakat', 'Unpaid Leave', 'Absent', 'Total Deduction',
    'Net Pay', 'Employer EPF', 'Employer SOCSO', 'Employer EIS', 'HRDF', 'Total Employer Contribution']);
  const earningCols = dynamicColumns(names.earnings, taken);
  const unpaidLeaveItemCols = dynamicColumns(names.unpaidLeaveItems, taken);
  const deductionCols = dynamicColumns(names.deductions, taken);
  const nonPayableCols = dynamicColumns(names.nonPayable, taken);
  const contributionCols = dynamicColumns(names.contributions, taken);

  type Col = { header: string; money: boolean; total?: boolean; cell: (i: number) => string | number | null };
  const at = (i: number) => slips[i];
  const items = (cols: DynamicColumn[], pick: (s: SlipColumns) => ItemLine[]): Col[] => cols.map((c) => ({
    header: c.header, money: true,
    cell: (i) => { const m = amountsByKey(pick(at(i))); return m.has(c.key) ? money(m.get(c.key)) : ''; },
  }));
  const rest = (on: boolean, header: string, value: (s: SlipColumns) => number): Col[] =>
    on ? [{ header: header + NOT_ITEMISED, money: true, cell: (i) => (value(at(i)) ? money(value(at(i))) : '') }] : [];
  const emp = (i: number) => breakdowns[i].employerBorne.employee;
  const moneyCols: Col[] = [
    { header: 'Basic Salary (Original)', money: true, cell: (i) => (at(i).basicOriginal === null ? '' : money(at(i).basicOriginal)) },
    { header: 'Pro-Rate Basic Salary', money: true, cell: (i) => money(breakdowns[i].basic) },
    ...items(earningCols, (s) => s.earnings),
    ...rest(any.allowances, 'Allowances', (s) => s.earningsRest.allowances),
    ...rest(any.overtime, 'Overtime', (s) => s.earningsRest.overtime),
    ...rest(any.bonus, 'Bonus', (s) => s.earningsRest.bonus),
    ...rest(any.claim, 'Claim', (s) => s.earningsRest.claim),
    { header: 'Total Earning', money: true, total: true, cell: (i) => money(breakdowns[i].gross) },
    // 3c473773 issue 2 — the employee-borne figures, NOT the raw blob: what actually came off take-home.
    { header: 'EPF', money: true, cell: (i) => money(emp(i).epf) },
    { header: 'SOCSO', money: true, cell: (i) => money(emp(i).socso) },
    { header: 'SKBBK', money: true, cell: (i) => money(emp(i).skbbk) },
    { header: 'EIS', money: true, cell: (i) => money(emp(i).eis) },
    { header: 'PCB', money: true, cell: (i) => money(emp(i).pcb) },
    // 970e4143 — the APPLIED instalment, read from the same answer as the rows beside it.
    { header: 'CP38', money: true, cell: (i) => money(at(i).cp38) },
    { header: 'Zakat', money: true, cell: (i) => money(num(breakdowns[i].st.zakat)) },
    ...items(unpaidLeaveItemCols, (s) => s.unpaidLeaveItems),
    ...(any.unpaidLeave ? [{ header: 'Unpaid Leave', money: true, cell: (i: number) => (at(i).unpaidLeave === null ? '' : money(at(i).unpaidLeave)) }] : []),
    ...(any.absent ? [{ header: 'Absent', money: true, cell: (i: number) => (at(i).absent === null ? '' : money(at(i).absent)) }] : []),
    ...items(deductionCols, (s) => s.deductions),
    ...rest(any.deductionsRest, 'Other Deductions', (s) => s.deductionsRest),
    { header: 'Total Deduction', money: true, total: true, cell: (i) => money(breakdowns[i].totalDeductions) },
    { header: 'Net Pay', money: true, total: true, cell: (i) => money(breakdowns[i].net) },
    ...items(nonPayableCols, (s) => s.nonPayable),
    { header: 'Employer EPF', money: true, cell: (i) => money(breakdowns[i].employerContributions.epf) },
    { header: 'Employer SOCSO', money: true, cell: (i) => money(breakdowns[i].employerContributions.socso) },
    { header: 'Employer EIS', money: true, cell: (i) => money(breakdowns[i].employerContributions.eis) },
    // Blank, not 0, for a company outside the HRDF register — the screen says "Not registered" here and
    // a 0 in a column finance sums would read as a levy that failed to compute (feedback efece4ce).
    { header: 'HRDF', money: true, cell: (i) => (hrdfRegistered.has(rows[i].companyId) ? money(breakdowns[i].employerContributions.hrdf) : '') },
    ...items(contributionCols, (s) => s.contributions),
    // The employer columns before it: the screen's EPF + SOCSO + EIS + HRDF total, plus any contribution pay
    // item the run recorded (none on most payslips, so this is the screen's own figure).
    { header: 'Total Employer Contribution', money: true, cell: (i) => money(breakdowns[i].employerContributions.total
      + at(i).contributions.reduce((t, l) => t + num(l.amount), 0)) },
  ];

  const columns = [...FIXED_COLUMNS.map((c) => c.label), ...moneyCols.map((c) => c.header)];
  const align: ColAlign[] = [...FIXED_COLUMNS.map((c) => c.align), ...moneyCols.map((): ColAlign => 'right')];

  // ── Pass 2: one row per payslip, in the read's own order (newest period first, as on screen) ──
  const body: (string | number | null)[][] = rows.map((row, i) => {
    const word = cycleLabels[row.runType] ?? row.runType;
    // a74c4ba8 — the Payroll Cycle name the run was opened under; imported history keeps its "… - By Import"
    // label (b240c0ff), and a run opened under no cycle keeps its run-type caption.
    const cycle = row.historyImportAttemptId
      ? payrollRunLabel(row, word)
      : payslipCycleLabel({ cycleName: row.payrollCycleId ? cycleNames[row.payrollCycleId] : null, runTypeLabel: word }) ?? word;
    const seg = payslipSegmentOf(row, row.payPeriod);
    return [
      row.payPeriod,
      cycle,
      row.employeeCode ?? '',
      row.employeeName,
      row.runSeq,
      row.company,
      // 3c88d593 — the slip's own coverage record. Null ⇒ the whole period ⇒ two empty cells.
      seg?.from ?? '',
      seg?.to ?? '',
      statusLabels[row.batchStatus] ?? row.batchStatus,
      ...moneyCols.map((c) => c.cell(i)),
    ];
  });

  return {
    filename: input.filename,
    title: input.title,
    columns,
    // No grand-total row is appended here, deliberately — see this file's header.
    rows: body,
    layout: {
      orientation: 'landscape',
      freeze: HISTORY_EXPORT_FREEZE,
      align,
      subtitle: input.filterCaption ?? null,
      description: input.filterDescription ?? null,
      header: anyDetailNotRecorded ? (input.detailNote ?? null) : null,
    },
    format: {
      money: [...FIXED_COLUMNS.map(() => false), ...moneyCols.map((c) => c.money)],
      highlight: [...FIXED_COLUMNS.map(() => false), ...moneyCols.map((c) => Boolean(c.total))],
    },
  };
}
