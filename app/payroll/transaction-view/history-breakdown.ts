import { readPayrollBasicSegments, type PayrollBasicSegment } from '@/lib/payroll-basic';
import { importedNonPayableLines, payslipDeductionBreakdown, payslipSupersededTaxCorrections } from '@/core/payslip-imported-lines';
import type { ProcessedPayslipViewRow } from '@/core/payroll-view';
import { payslipDisplayEarnings } from '@/core/pay-display-category';
// 6b134681 — the ONE answer to "may these named rows replace the figure they sit under?", shared with the
// printed document and the ESS payslip so the four payroll-result surfaces cannot disagree about one slip.
import {
  payItemLinesForBuckets,
  payItemLinesForCategory,
  payItemLinesReconcile,
  payslipOvertimeLines,
  type NamedPayItemLine,
  type OtLegKind,
  type PayItemRateDetail,
  type PayItemInputQuantity,
  type PayslipQuantitySource,
} from '@/core/payslip-earning-lines';
// 5a5309d5 — the ONE answer to "is this record line a non-payable amount?", shared with the printed document.
import { isNonPayableRecordLine } from '@/core/payslip-configured-contributions';
import { payslipEmployerBorne, type EmployerBorneView } from '@/core/payslip-employer-borne';
import { payslipStatutoryBases, type StatutoryBases } from '@/core/payslip-recompute';
// 970e4143 — the one decider for how "Other deductions" is split into its named parts and what the CP38
// row may say. Shared with the printed document and both payslip screens, so the four surfaces that render
// a deductions block cannot disagree about one slip.
import type { PayslipAbsenceLines } from '@/core/payslip-absence-lines';
import { payslipCp38Carve } from '@/core/payslip-cp38-line';

/**
 * Pure derivation of the itemized History breakdown (feedback 5f8d8395) from a processed-payslip view row.
 * No React, no i18n — just the numbers the expandable detail panel renders, so the split logic is unit-testable
 * (see test/history-breakdown.test.ts). The client history-table.tsx maps this onto labelled sections.
 *
 * Presentation-only: reads the already-fetched row + its statutory blob; derives nothing that isn't already in
 * the payslip. Deliberately mirrors app/me/payslip/[payslipId]/page.tsx (which uses the ESS-gated payslipDetail)
 * WITHOUT the release gate, so admin History can itemize processed-but-unreleased batches too.
 */

/** `nonPayable` is carried through UNREAD by this derivation and is not optional decoration: it is the
 *  discriminator `recordLineIdentity` needs to tell a txn-derived record line (whose stored name may be a
 *  stale remark, and is repaired) from a record-only BIK (whose stored name is the pay item's own
 *  description, and is not). Dropping it here would silently disable that branch on three screens.
 *  Absent ⇒ written before the stamp (f35f758a / r185) — see core/payroll.ts `PayslipRecordLine`. */
export type RecordLine = {
  code: string; name: string; amount: number; detail?: PayItemRateDetail | null; inputQuantity?: PayItemInputQuantity; nonPayable?: boolean;
  /** 289634a6 — set only on an IMPORTED non-payable line (core/payslip-imported-lines.ts `importedNonPayableLines`):
   *  the pay item's "Subject to PCB" setting as the import stamped it, or null when none was stamped. */
  countsForPcb?: boolean | null;
  imported?: true;
};

/** 5a5309d5 — a named line under a figure, plus what the run multiplied to reach it when it recorded that.
 *  `otLeg` is set only on a statutory overtime leg from `statutory.otDetail` (core/payslip-earning-lines.ts
 *  `storedOvertimeLines`): such a line has no pay item code or name, and the renderer labels it from the
 *  leg. `detail` is present only when `qty × rate` is the amount printed beside it. */
export type BreakdownSubLine = RecordLine & { detail?: PayItemRateDetail | null; otLeg?: OtLegKind | null };

/** Which summarised figure a pay item's money landed in (feedback 862ed0ad). Mirrors the kernel's
 *  stamp in core/payroll.ts earningsOf — the names are a stored contract, not a display choice. */
export type ComponentBucket = 'wage' | 'ot' | 'bonus' | 'reimburse' | 'deduct';

/** One pay item as it behaved in a run: the whole amount, and every figure it contributed to. A single
 *  item can appear in two buckets (an exempt portion paid untaxed, plus a taxable remainder). */
export type ComponentLine = {
  code: string;
  name: string;
  amount: number;
  displayCategory?: string | null;
  detail?: PayItemRateDetail | null;
  inputQuantity?: PayItemInputQuantity;
  buckets: { bucket: ComponentBucket; amount: number }[];
  // Feedback 2333b7fb/0253dc7c — the item's statutory ticks AS THIS RUN FOLDED THEM. Stamped by the
  // kernel from r193 onward; ABSENT on every earlier payslip, which is why every reader must treat
  // `undefined` as "this run did not record it" and fall back to the live catalogue rather than
  // reading it as false. There is no per-item SKBBK setting anywhere in the schema: `socso` is one
  // stored answer behind the SOCSO, EIS and SKBBK captions on screen.
  epf?: boolean;
  socso?: boolean;
  pcb?: boolean;
  hrdf?: boolean;
};


export type BreakdownStat = {
  epfEmployee?: number;
  epfEmployer?: number;
  socsoEmployee?: number;
  socsoEmployer?: number;
  socsoSkbbk?: number;
  /** a96d320c rev 2 — the SKBBK ELECTION as this run recorded it (core/payroll.ts `skbbkSubject`).
   *  ABSENT on every payslip written before that stamp, which is why `core/payslip-skbbk-line.ts` reads it
   *  through a function that tells `absent` from `false` instead of reading the property directly. */
  skbbkSubject?: boolean;
  eisEmployee?: number;
  eisEmployer?: number;
  pcb?: number;
  /** The instalment the LHDN/court direction ASKED for — PRE-CLAMP. Never render it: 970e4143. */
  cp38?: number;
  /** 970e4143 — what the EA s.24 chain actually recovered. ABSENT on every slip written before that round,
   *  which is why `core/payslip-cp38-line.ts` reads it through a function that tells absent from 0. */
  cp38Applied?: number;
  /** HRD Corp levy, employer-only. Persisted on every payslip as `statutory.hrdf` (efece4ce). */
  hrdf?: number;
  zakat?: number;
  recordLines?: RecordLine[];
  /** Per-item detail behind the summarised figures. ABSENT on every run calculated before 862ed0ad —
   *  the detail was never written down, so it cannot be recovered; that is what `detailNotRecorded` says
   *  on screen instead of rendering an empty breakdown that reads as a bug. */
  componentLines?: ComponentLine[];
  /** b240c0ff — an imported payroll-history month's own pay item lines (core/payslip-imported-lines.ts). */
  importedLines?: ComponentLine[];
  otConvert?: { code: string; name: string; amount: number };
};

export type HistoryBreakdown = {
  st: BreakdownStat;
  basic: number;
  /** d8da094f — how a month with more than one Basic Salary rate was paid, from the slip's own stamp.
   *  Empty for a single-rate month and for every slip calculated before the stamp existed. */
  basicSegments: PayrollBasicSegment[];
  /** Base allowance with the OT-converted excess (f3148da1) taken out, so gross still reconciles. */
  allowanceNet: number;
  otConvertAmount: number;
  overtime: number;
  bonus: number;
  /** 3c473773 — a pay item declared into the Claim box. Zero (and unrendered) unless someone deliberately
   *  categorised one, which is why no existing payslip grows a line. */
  claim: number;
  gross: number;
  totalDeductions: number;
  /** The payslip's stored "Other deductions" column, RAW. `absence` below is how it may be rendered. */
  otherDeductions: number;
  /**
   * 970e4143 — HOW THIS SLIP'S "OTHER DEDUCTIONS" FIGURE BREAKS DOWN, and what its CP38 row may say.
   *
   * The History breakdown panel and its spreadsheet export printed deduction rows above a Total Deductions
   * and had NO other-deductions row at all, so their rows fell SHORT of the total by whatever that column
   * held — unpaid leave, a manual deduction, a staff loan, a carry-forward recovery. The export's own header
   * asserted the opposite ("the deduction columns visibly reconcile against Total Deductions").
   *
   * Derived, never recomputed: `payslipAbsenceLines` reads this slip's own stamps and its own stored column.
   * `absence.cp38` is the row the panel prints — the amount ACTUALLY deducted, and only when it could be
   * carved out of the column, because the applied CP38 is folded inside it.
   */
  absence: PayslipAbsenceLines;
  /**
   * 970e4143 — THE PAIR FOR A SURFACE THAT PRINTS NO NAMED ABSENCE ROWS: the History GRID pivot and the
   * spreadsheet export. Their single "Other deductions" figure has to carry the unpaid-leave and absence
   * money as well, so it is a DIFFERENT residual from the one the breakdown panel prints — and the CP38
   * row that goes beside it has to be decided against that same figure.
   *
   * ⚠️ READ THESE TWO TOGETHER OR NEITHER. Mixing `absence.cp38` with `otherDeductionsLumped` is a real
   * failure mode, not a tidiness point: on a slip where the named absence lines plus the instalment exceed
   * the column (a carry-forward deferral) `absence.cp38.show` is false while the lumped carve still fits,
   * so the surface would print CP38 0.00 beside a residual that had the instalment taken out of it and its
   * columns would fall short by exactly that amount.
   */
  cp38Lumped: { amount: number; show: boolean };
  otherDeductionsLumped: number;
  net: number;
  /** Employer statutory contributions plus their sum (display total). HRDF joins the set in feedback
   *  efece4ce — it was computed and STORED on every payslip (`statutory.hrdf`) but shown nowhere, so an
   *  HR administrator had no way to verify the levy or reconcile the employer cost. */
  employerContributions: { epf: number; socso: number; eis: number; hrdf: number; total: number };
  /** 3c473773 issue 2 — the employer-borne DISCLOSURE, read from this payslip's OWN stored snapshot. The
   *  engine already moved these amounts onto the company; nothing on any screen said so, which is what made
   *  a correct payroll look broken. `employerBorne.employee` is what actually came off take-home;
   *  `employerBorne.reported` is the full share that still goes to KWSP / PERKESO / LHDN. */
  employerBorne: EmployerBorneView;
  recordLines: RecordLine[];
  /** The pay items behind the summarised figures, as stored. Empty for a pre-862ed0ad run. */
  componentLines: ComponentLine[];
  /** The same lines grouped by the figure they explain — what the expandable panel renders under each
   *  total. INVARIANT (pinned by test/history-breakdown.test.ts): the amounts under a bucket sum to that
   *  bucket's stored total, because both come from the same stamp rather than being recomputed here.
   *  Recomputing from today's pay setup is what would let a breakdown disagree with the figure beside it. */
  componentsByBucket: Record<ComponentBucket, RecordLine[]>;
  /**
   * 417d4937 — the named items behind the ALLOWANCES figure: `wage` AND `reimburse`.
   *
   * The reporter's Meal Allowance (A0040, exemption PCB_NON-TAXABLE) was paid, was inside Allowances and
   * was inside gross — but a PCB-exempt amount is stamped into the `reimburse` bucket, and this screen
   * itemised `wage` only. So the one allowance whose treatment differs was the one that appeared to be
   * missing by name, which reads exactly like a lost transaction.
   *
   * Both buckets belong here because both are inside the same figure: the kernel's allowance column is
   * `allowanceApplied + reimburse + otConvert` (core/payroll.ts), and `allowanceNet` above takes the
   * otConvert back out and gives it its own row. Nothing is recomputed — the stored per-bucket
   * contributions are concatenated.
   */
  allowanceLines: RecordLine[];
  /**
   * 6b134681 — the named items behind OVERTIME and BONUS, **already reconciled**: each list is the pay
   * items that explain its figure, or EMPTY when they do not add up to it.
   *
   * WHY THE GATE LIVES HERE AND NOT IN THE RENDERER. `overtime` / `bonus` above are the DISPLAY boxes
   * (3c473773 `payslipDisplayEarnings`); `componentsByBucket` is grouped by the KERNEL bucket. Those two
   * answer different questions and core/pay-display-category.ts exists precisely because they diverge —
   * an Overtime 1.5 item declared `display_category='overtime'` is still routed to the `bonus` bucket for
   * EPF/PCB, so its money shows in the Overtime BOX while its stored line says `bonus`. A screen that
   * itemises `componentsByBucket.bonus` under the Bonus figure would then print an RM500 row beneath an
   * RM0.00 total. The printed payslip (lib/payslip-pdf.ts `earningsRowsOf`) and the ESS payslip both
   * refuse that; putting the same refusal in the derivation is what stops a fourth surface from
   * forgetting to ask. Same rule, same function — `payItemLinesReconcile`.
   */
  overtimeLines: BreakdownSubLine[];
  bonusLines: RecordLine[];
  /**
   * b240c0ff — the named pay items behind the "Other deductions" row (`absence.residual`), reconciled like
   * the three lists above: EMPTY unless they add up to that row exactly. Imported payroll history stamps
   * every deduction line it was given, so "UPL · Unpaid leave" and a second deduction are listed under the
   * row instead of vanishing into it. Nothing here moves a figure or a subtotal.
   *
   * 5a5309d5 — AND THE KERNEL'S OWN `deduct` STAMP, for this panel only. A run's deduction pay items
   * (D0030 MONTHLY PARKING) were stamped into `componentLines` all along and folded into this row unnamed.
   * Same gate: listed only when they add up to the row. A line whose money is already printed as the named
   * Unpaid leave / Absent row above is left out first (see `otherDeductionItemLines` below), so nothing is
   * counted twice. core/payslip-imported-lines.ts `deductionLinesFor`, which the payslip and the PDF read,
   * is deliberately untouched: those surfaces are outside this item.
   */
  deductionLines: RecordLine[];
  /**
   * 5a5309d5 — the record lines THE RUN stamped non-payable (a BIK, a VOLA), split out of the mixed list
   * into their own section. Same filter as the printed document's Non-payable box
   * (`isNonPayableRecordLine`). A line without the stamp (written before r185) is NOT in here: the run
   * never said it was non-payable, and asking today's catalogue would answer about last month's pay.
   */
  nonPayableLines: RecordLine[];
  /**
   * 289634a6 — an IMPORTED payroll-history month's Non-Payable pay items (BKCAR, BKDRV), read from what the
   * import saved (`importedNonPayableLines`). The import never writes `recordLines`, so these were saved and
   * counted for PCB but shown nowhere. They are already inside `nonPayableLines` above (once, after the run's
   * own lines); this list is the same lines again for the Grid and the spreadsheet export, which read
   * `recordLines` and need the imported ones beside it. Never part of gross, net or any reconciling sum.
   */
  importedNonPayableLines: RecordLine[];
  /** 289634a6 — earlier imported months whose Income Tax Correction this run found superseded by a newer payroll
   *  history import (it used the imported amounts). Read from the payslip's own stamp; [] on every other payslip. */
  taxCorrectionsReplaced: { period: string; replacedAt: string | null }[];
  /** 5a5309d5 — the TOTAL printed under `nonPayableLines`: their stored amounts summed, nothing else. */
  nonPayableTotal: number;
  /** 5a5309d5 — every other record line, in stored order: what "Itemised payroll items" now lists.
   *  `recordLines` above stays the WHOLE stored array, because the spreadsheet export reads it. */
  itemisedRecordLines: RecordLine[];
  /** This run predates the per-item stamp (or had no pay items), so there is nothing to disclose. The
   *  screen must SAY this — an empty breakdown under a non-zero total reads as a defect. */
  detailNotRecorded: boolean;
  /**
   * Feedback 0253dc7c — the wage each agency was ACTUALLY charged on, as this run recorded it
   * (`statutory.bases`, stamped from r187 onward). NULL on a payslip written before that stamp
   * existed: 61 of the 121 production payslips are in that state, and the screen renders null as an
   * em dash with a caption. It is NEVER replaced by gross pay or by any other figure — a wrong wage
   * base on a reconciliation screen is worse than a blank one, and the whole point of the disclosure
   * is that the number can be trusted.
   *
   * On an ADDITIONAL run these describe the CUMULATIVE month, not that run's own money (A0006's
   * 2026-01 bonus payslip is all zeros yet stamps an EPF base of 5,100). Grid rows are keyed by run
   * type, so that lands on its own line rather than being added to anything.
   */
  bases: StatutoryBases | null;
};

const num = (v: unknown) => Number(v ?? 0);

const EMPTY_BUCKETS = (): Record<ComponentBucket, RecordLine[]> => ({
  wage: [], ot: [], bonus: [], reimburse: [], deduct: [],
});

/** Group stored lines under the figure each contributed to. Pure re-shaping of what is on the payslip —
 *  no arithmetic beyond copying the stored per-bucket amounts across. */
function groupByBucket(lines: ComponentLine[]): Record<ComponentBucket, RecordLine[]> {
  const out = EMPTY_BUCKETS();
  for (const l of lines) {
    for (const b of l.buckets ?? []) {
      if (out[b.bucket]) out[b.bucket].push({ code: l.code, name: l.name, amount: b.amount });
    }
  }
  return out;
}

/** The named lines for a figure, or nothing at all when they do not add up to it (6b134681). Rows that
 *  fall short of the total printed above them are the one failure a money screen may never commit. */
function reconciled<L extends RecordLine>(lines: L[], total: number): L[] {
  return payItemLinesReconcile(lines, total) ? lines : [];
}

const round2 = (v: number) => Math.round(v * 100) / 100;

/** A shared-derivation line as this panel's lines are shaped: a code is always a string here. The `detail`
 *  key stays ABSENT when the run recorded none, so a line reads exactly as it did before 5a5309d5. */
function asSubLine(l: NamedPayItemLine): BreakdownSubLine {
  return {
    code: l.code ?? '',
    name: l.name,
    amount: l.amount,
    ...(l.detail ? { detail: l.detail } : {}),
    ...(l.inputQuantity ? { inputQuantity: l.inputQuantity } : {}),
    ...(l.otLeg ? { otLeg: l.otLeg } : {}),
  };
}

export function deriveHistoryBreakdown(row: ProcessedPayslipViewRow, sources: readonly PayslipQuantitySource[] = []): HistoryBreakdown {
  const st = (row.statutory ?? {}) as BreakdownStat;
  const otConvertAmount = num(st.otConvert?.amount);
  const epf = num(st.epfEmployer);
  const socso = num(st.socsoEmployer);
  const eis = num(st.eisEmployer);
  // `hrdf` — the HRD Corp levy, employer-only. Zero for a company whose HRDF Contribution Rate is unset
  // (the engine resolves an absent company statutory row to 'not_registered'), which is why it reads 0
  // on most payslips today rather than being absent.
  const hrdf = num(st.hrdf);
  // b240c0ff — plus an imported history month's own pay item lines (`statutory.importedLines`, display only).
  const importedLines = st.importedLines ?? [];
  const componentLines = importedLines.length ? [...(st.componentLines ?? []), ...importedLines] : (st.componentLines ?? []);
  // 3c473773 — the boxes come from the payslip's OWN stamp when it carries one, and from the stored columns
  // when it does not. Never re-derived from today's pay-item setup: a category changed in March must not
  // rewrite what January's payslip said. `allowance` still carries otConvert inside it, so `allowanceNet`
  // below is the identical expression it always was.
  const disp = payslipDisplayEarnings(row);
  // 970e4143 — the CP38 carve for the row sets that name no absence lines. One call, so the CP38 figure and
  // the residual those surfaces print can never be decided against different columns.
  const lumped = payslipCp38Carve(row.statutory as Parameters<typeof payslipCp38Carve>[0], row.otherDeductions);
  const byBucket = groupByBucket(componentLines);
  // Hoisted so the reconciliation gate below can compare against the SAME expression the field carries —
  // computing it twice is how the figure and the guard on the figure start to disagree.
  const allowanceNet = disp.allowance - otConvertAmount;
  const { absence, deductionLines } = payslipDeductionBreakdown(row.statutory, row.otherDeductions, sources);
  const recordLines = st.recordLines ?? [];
  // 5a5309d5 — one pass, so a line is in exactly one of the two sections and none is lost or repeated.
  // 289634a6 — plus an imported month's Non-Payable items, which live only in what the import saved. The
  // helper leaves out any code the run's own record lines already list, so each line appears once.
  const importedNonPayable: RecordLine[] = importedNonPayableLines(row.statutory);
  const nonPayableLines = [...recordLines.filter(isNonPayableRecordLine), ...importedNonPayable];
  const itemisedRecordLines = recordLines.filter((l) => !isNonPayableRecordLine(l));
  return {
    basicSegments: readPayrollBasicSegments(row.statutory),
    st,
    basic: disp.basic,
    allowanceNet,
    otConvertAmount,
    overtime: disp.overtime,
    bonus: disp.bonus,
    claim: disp.claim,
    gross: num(row.gross),
    totalDeductions: num(row.totalDeductions),
    otherDeductions: num(row.otherDeductions),
    // 970e4143 — ASKED, not answered here. All three come out of the shared deciders so this panel, its
    // download, the grid, the employee's payslip and the printed document give one slip one answer.
    absence,
    cp38Lumped: { amount: lumped.line.applied, show: lumped.show },
    otherDeductionsLumped: lumped.residual,
    net: num(row.net),
    // HRDF is added to the TOTAL as well as shown as its own line. Adding the row without the total
    // would leave the section's own arithmetic wrong — the failure this kind of change invites.
    employerContributions: { epf, socso, eis, hrdf, total: epf + socso + eis + hrdf },
    employerBorne: payslipEmployerBorne(row.statutory),
    recordLines,
    nonPayableLines,
    importedNonPayableLines: importedNonPayable,
    taxCorrectionsReplaced: payslipSupersededTaxCorrections(row.statutory),
    nonPayableTotal: round2(nonPayableLines.reduce((t, l) => t + num(l.amount), 0)),
    itemisedRecordLines,
    componentLines,
    componentsByBucket: byBucket,
    // 417d4937 — wage FIRST, then the PCB-exempt reimburse lines, so the order on screen matches the
    // order the kernel folded them into the column.
    //
    // RECONCILED FOR THE SAME REASON THE TWO BELOW ARE, even though this pair is expected to agree by
    // construction (allowanceNet is the kernel's own column with otConvert taken back out, and these are
    // the stored contributions to it — test/history-breakdown.test.ts asserts they sum). "Expected to
    // agree" is precisely the claim the OT/Bonus pair also carried until display_category re-routed money
    // between the box and the bucket. The gate costs one comparison and its failure mode is the bare total
    // this screen rendered before the itemisation existed; leaving it off means the ONE list still able to
    // print rows that do not add up is the one nobody re-checked.
    allowanceLines: reconciled(payItemLinesForCategory(componentLines, 'allowance').map(asSubLine), allowanceNet),
    // 6b134681 — RECONCILE BEFORE REPLACING. The stored bucket and the displayed box are not the same
    // question (see the field docs above), so the named rows are handed out only when they add up to the
    // figure they explain; otherwise the caller gets an empty list and renders the bare total it always
    // did. An unstamped run yields [] here too, which is exactly the pre-862ed0ad rendering.
    //
    // 5a5309d5 — and, when the run's overtime came from ATTENDANCE rather than from a pay item, the
    // statutory legs it recorded (rate, hours, amount), through the same gate against the same figure.
    overtimeLines: reconciled(payslipOvertimeLines(componentLines, row.statutory, sources).map(asSubLine), disp.overtime),
    bonusLines: reconciled(payItemLinesForCategory(componentLines, 'bonus').map(asSubLine), disp.bonus),
    // 5a5309d5 — the kernel's deduct stamp AND imported history's lines (both are in `byBucket`), for this
    // panel only; the payslip and the PDF keep reading imported lines alone (core/payslip-imported-lines.ts).
    deductionLines: deductionLines.map(asSubLine),
    detailNotRecorded: componentLines.length === 0,
    // 0253dc7c — read through the kernel's own accessor so "absent" means the same thing here as it
    // does in the payslip-version diff. It returns null (never zeroes) for a slip with no stamp.
    bases: payslipStatutoryBases(row.statutory),
  };
}
