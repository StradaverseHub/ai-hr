'use client';

import { Fragment, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { paginateRows } from '@/lib/pagination';
import { ClientPager, useClientPageQuery } from '@/components/client-pager';

import { useTranslations } from 'next-intl';
import { OvertimeLimitSplitDetails } from '@/components/overtime-limit-split';
import { payslipOvertimeMonthlyLimit } from '@/lib/overtime-monthly-limit';
import { tableAmountCls, tableDateCls, Badge, EmployeeName } from '@/components/ui';
import type { ReprocessEmployeeOutcome } from '@/packs/payroll/service';
import { isNoPayrollResignedPending, reprocessOutcomeStatusKey } from '@/lib/payroll-reprocess-outcome-label';
import type { ProcessedPayslipViewRow } from '@/core/payroll-view';
import { deriveHistoryBreakdown, type BreakdownSubLine } from './history-breakdown';
// 6b134681 / 417d4937 — one label format for a pay item, shared with the ESS payslip and the printed
// document: the item's own code and description, never the category it was classified into.
// 417d4937 — and the ONE answer to "what is this recorded line actually called?", which is a different
// question from the one above: a record line's stored name was a free-text remark until r196, so it is
// repaired from the catalogue at READ time with the words that were typed kept beside it as the remark.
import {
  payItemLabel,
  payItemQuantityUnitWord,
  recordLineIdentity,
  type OtLegKind,
  type PayItemNames,
} from '@/core/payslip-earning-lines';
// 3c88d593 — which days of the period a payslip claims, from the payslip's OWN record. Two lines for one
// month is otherwise indistinguishable from a duplicate on this list.
import { payslipSegmentOf } from '@/core/payslip-segment';
import type { EmployerBorneKey } from '@/core/payslip-employer-borne';
import { payslipSkbbkLineShown, payslipSkbbkSubject } from '@/core/payslip-skbbk-line';
// 970e4143 — the day-count composer the other three payslip surfaces already use for these rows.
import { absenceDaysLabel, unpaidLeaveRows } from '@/core/payslip-absence-lines';
// 417d4937 request 10 — the one-off transactions behind this run's recorded items, listed BESIDE them
// (never matched to them: see the component's own note on why a (code, amount) join would be worse).
import type { PayslipSourceTxnRow } from '@/core/payroll-view';
import { SourceTxnBlock, SourceTxnLink } from './source-txn-block';
// b240c0ff — imported payroll history reads "Monthly - By Import", never the stored "Adjustment".
import { payrollRunLabel } from '@/core/payslip-cycle-label';
import { formatDate } from '@/lib/utils';

/**
 * Transaction History grid (feedback 5f8d8395 — R24 5db3ae48's deferred Phase C) — a client component so each
 * processed-payslip row can EXPAND to an itemized breakdown (Earnings / Deductions / Employer Contributions /
 * Recorded items), mirroring the employee payslip-detail layout. The rows arrive already scope-guarded +
 * filtered from the server page and carry the full statutory blob + aggregates, so expand needs NO extra
 * round-trip. Read-only/presentation only — no server action, no domain event.
 *
 * Deliberately does NOT call payslipDetail() (core/payroll.ts): that fn has an ESS release gate that blanks
 * processed-but-unreleased batches. Admin History legitimately includes those, so we feed the admin payroll-view
 * rows and reuse only the LAYOUT (the me.payslip.* section labels), not the gated read.
 */

const rm = (n: unknown) =>
  `RM ${Number(n ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Itemized row inside an expanded breakdown — mirrors the payslip-detail Row primitive. */
/** The pay items behind a summarised figure (862ed0ad). Indented under the figure they explain, and
 *  rendered ONLY from what the payslip stored — never re-derived from today's pay-item assignments, which
 *  is how a breakdown ends up disagreeing with the total printed above it.
 *
 *  6b134681 — the line now carries its CODE as well as its description ("B0001 · ANGPOW"), matching the
 *  Recorded items rows below and the printed payslip. A description alone is not an identification: two
 *  pay items may legitimately share a name, and the reporter's whole complaint is that the result screen
 *  stopped naming the item that was keyed. */
/*  5a5309d5 — a line may also carry what the run multiplied (`detail`: 4 hours) and, for a statutory
 *  overtime leg recorded by the attendance engine, the leg it is (`otLeg`). Such a leg has no pay item code
 *  or name of its own, so it is labelled from the payslip document's own leg words (`legLabel`), and its
 *  hours are printed beside the amount (`qtyLabel`). A line without either renders exactly as before. */
function SubLines({
  lines,
  fmt,
  legLabel,
  qtyLabel,
  sourceRows = [],
}: {
  lines: BreakdownSubLine[];
  sourceRows?: PayslipSourceTxnRow[];
  fmt: (n: number) => string;
  legLabel?: (k: OtLegKind) => string;
  qtyLabel?: (d: {qty:number;unit:string|null}) => string;
}) {
  if (lines.length === 0) return null;
  return (
    <ul className="mb-1 ms-3 border-s border-border/60 ps-3">
      {lines.map((l, i) => (
        <li key={`${l.code}-${i}`} className="flex items-baseline justify-between gap-4 py-0.5 text-xs text-muted-foreground">
          <span><SourceTxnLink code={l.code} rows={sourceRows}>{l.otLeg && legLabel ? legLabel(l.otLeg) : payItemLabel(l)}</SourceTxnLink></span>
          <span className="flex items-baseline gap-4">
            {l.detail && qtyLabel ? <span className="tabular-nums">{qtyLabel(l.detail)}</span> : l.inputQuantity && <span className="tabular-nums">{qtyLabel ? qtyLabel(l.inputQuantity) : l.inputQuantity.qty}</span>}
            <span className="tabular-nums">{fmt(l.amount)}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** 5a5309d5 — the me.payslip label for each statutory overtime leg, the same words the payslip document
 *  prints (lib/payslip-pdf-strings.ts `otLegs`). Exhaustive over OtLegKind so the i18n guard's literal
 *  scan sees every key. */
const OT_LEG_LABEL: Record<OtLegKind, 'otLegWorkday' | 'otLegRestDay' | 'otLegRestDayExcess' | 'otLegHoliday' | 'otLegHolidayExcess'> = {
  workday: 'otLegWorkday',
  rest_day: 'otLegRestDay',
  rest_day_excess: 'otLegRestDayExcess',
  holiday: 'otLegHoliday',
  holiday_excess: 'otLegHolidayExcess',
};

function Row({ label, value, muted }: { label: React.ReactNode; value: React.ReactNode; muted?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-border/60 py-1.5 text-sm last:border-0">
      <span className={muted ? 'text-muted-foreground' : ''}>{label}</span>
      <span className={`tabular-nums ${muted ? 'text-muted-foreground' : 'font-medium'}`}>{value}</span>
    </div>
  );
}

/** 3c473773 — the me.payslip label key for each employer-borne component. A computed t() key is invisible
 *  to the i18n guard's literal scan, so the map is exhaustive over EmployerBorneKey and every value is a
 *  key that already exists in all six catalogs (test/pay-display-category.test.ts pins that). */
const EMPLOYER_BORNE_LABEL: Record<EmployerBorneKey, 'epf' | 'socso' | 'skbbk' | 'eis' | 'pcb'> = {
  epf: 'epf', socso: 'socso', skbbk: 'skbbk', eis: 'eis', tax: 'pcb',
};

const COL_COUNT = 15; // toggle + 12 financial/run columns + processing status/remarks

export function HistoryTable({
  rows,
  hrdfRegisteredCompanyIds,
  payItemNames,
  sourceTxnsByPayslip,
  processingOutcomes,
}: {
  rows: ProcessedPayslipViewRow[];
  processingOutcomes?: Record<string,Pick<ReprocessEmployeeOutcome,'status'|'reasonCode'|'resultRetained'>&Partial<Pick<ReprocessEmployeeOutcome,'taxCorrectionsReplaced'>>>;
  /** Feedback efece4ce — companies whose HRDF Contribution Rate is set (0.5% / 1.0%). Everything else is
   *  unregistered and levies nothing, which the breakdown must SAY rather than leave blank. */
  hrdfRegisteredCompanyIds: string[];
  /** 417d4937 — code → today's pay item description, read on the SERVER and handed over as plain data.
   *  Optional so a caller with no catalogue to hand degrades to the stored words rather than to nothing. */
  payItemNames?: PayItemNames;
  /** 417d4937 request 10 — the run's one-off ledger rows, keyed `${batchId}:${employmentId}` (the pair a
   *  payslip IS). Grouped on the server so this component does no folding. Absent ⇒ no provenance block,
   *  which is exactly what a caller that did not read them should render. */
  sourceTxnsByPayslip?: Record<string, PayslipSourceTxnRow[]>;
}) {
  const hrdfRegistered = new Set(hrdfRegisteredCompanyIds);
  const t = useTranslations('payroll.transactions');
  const tList = useTranslations('payroll.list');
  const tBatch = useTranslations('payroll.batch');
  const tSlip = useTranslations('me.payslip'); // reuse the itemized-payslip section/line labels
  // r367 — the employer-contributions note. It lives under `payroll.individualPayslip`, where the
  // payslip DOCUMENT already resolves it (lib/payslip-pdf-strings.ts), so this panel reads the one
  // existing sentence rather than minting a sixth translation of it under `me.` or `payroll.`.
  const tIp = useTranslations('payroll.individualPayslip');
  // 5a5309d5 — "4 hours" beside an overtime line: the composition the payslip screens already print.
  const otLegLabel = (k: OtLegKind) => tSlip(OT_LEG_LABEL[k]);
  // 0f4f9b77 — and "90 minutes" for a line keyed in Minutes (payItemQuantityUnitWord, shared with the PDF).
  const qtyLabel = (d: {qty:number;unit:string|null}) => {
    const word = payItemQuantityUnitWord(d);
    return word ? `${d.qty} ${tSlip(word)}` : `${d.qty}`;
  };
  const [open, setOpen] = useState<Set<string>>(new Set());
  const q = useClientPageQuery();
  const { rows: pageRows, state } = paginateRows(rows, q);

  const toggle = (id: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="min-w-0">
      <ClientPager state={state} />
      <div className="ui-table-wrap overflow-x-auto" tabIndex={0} role="region" aria-label={t('view.tabs.history')}>
      <table data-wrap-headings className="w-full text-sm">
        <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
          <tr>
            <th scope="col" data-table-control className="w-12 px-2 py-2" />
            <th scope="col" className="min-w-72 px-4 py-2 font-medium">{tBatch('colEmployee')}</th>
            <th scope="col" className="min-w-64 px-4 py-2 font-medium">{tList('colCompany')}</th>
            <th scope="col" className="px-4 py-2 font-medium">{tList('colPeriod')}</th>
            <th scope="col" className="min-w-40 px-4 py-2 font-medium">{tList('colCycle')}</th>
            <th scope="col" className="px-4 py-2 text-right font-medium">{tBatch('colGross')}</th>
            <th scope="col" className="px-4 py-2 text-right font-medium">{tBatch('colNet')}</th>
            <th scope="col" className="px-4 py-2 font-medium">{tList('colStatus')}</th>
            <th scope="col" className="px-4 py-2 text-right font-medium">{tBatch('colEpf')}</th>
            <th scope="col" className="px-4 py-2 text-right font-medium">{tBatch('colSocso')}</th>
            <th scope="col" className="px-4 py-2 text-right font-medium">{tBatch('colEis')}</th>
            <th scope="col" className="px-4 py-2 text-right font-medium">{tBatch('colPcb')}</th>
            <th scope="col" className="px-4 py-2 text-right font-medium">{tBatch('totalDeductions')}</th>
            <th scope="col" className="px-4 py-2 font-medium">{tBatch('reprocessOutcomeStatusHeading')}</th>
            <th scope="col" className="px-4 py-2 font-medium">{tBatch('reprocessOutcomeRemarksHeading')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {pageRows.map((r) => {
            const b = deriveHistoryBreakdown(r, sourceTxnsByPayslip?.[`${r.batchId}:${r.employmentId}`]);
            const outcome=processingOutcomes?.[r.id];
            const st = b.st;
            const overtimeLimit = payslipOvertimeMonthlyLimit(r.statutory);
            const isOpen = open.has(r.id);
            // 3c88d593 — null for every payslip that covered its whole month, which is every payslip this
            // system issued until an entity transfer split one. Read from the slip's own coverage record,
            // never re-derived from today's assignment history: a correction made afterwards must not be
            // able to restate what an already-issued document covered.
            const segment = payslipSegmentOf(r, r.payPeriod);
            return (
              <Fragment key={r.id}>
                <tr data-state={isOpen ? 'expanded' : undefined} className="cursor-pointer transition-colors hover:bg-muted/30" onClick={() => toggle(r.id)}>
                  <td data-table-control className="px-2 py-2.5 text-center align-middle">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggle(r.id);
                      }}
                      aria-expanded={isOpen}
                      aria-controls={isOpen ? `payslip-breakdown-${r.id}` : undefined}
                      aria-label={isOpen ? t('view.history.hideBreakdown') : t('view.history.showBreakdown')}
                      data-table-disclosure
                      className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring hover:text-foreground pointer-coarse:size-11"
                    >
                      <ChevronRight aria-hidden="true" className={`size-4 ${isOpen ? 'rotate-90' : ''}`} />
                    </button>
                  </td>
                  <td className="min-w-72 px-4 py-2.5 font-medium">
                    {/* Employee ID left-of-name (feedback 38668d9b) */}
                    <EmployeeName code={r.employeeCode} name={r.employeeName} />
                  </td>
                  <td className="min-w-56 max-w-72 whitespace-normal px-4 py-2.5 text-xs leading-5 text-muted-foreground">{r.company}</td>
                  <td className={`px-4 py-2.5 align-top ${tableDateCls}`}>
                    <span className="block">{r.payPeriod}</span>
                    {segment && (
                      <>
                        <Badge variant="info" className="mt-1">
                          {t('view.history.splitBadge')}
                        </Badge>
                        <span className="mt-0.5 block whitespace-normal text-[11px] text-muted-foreground">
                          {t('view.history.coverageLine', { from: segment.from, to: segment.to })}
                        </span>
                      </>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-4 py-2.5">
                    {payrollRunLabel(r, t(`individual.cycle.${r.runType}`))}
                    {r.runSeq > 1 && !r.historyImportAttemptId ? ` #${r.runSeq}` : ''}
                  </td>
                  <td className={`px-4 py-2.5 ${tableAmountCls}`}>{rm(r.gross)}</td>
                  <td className={`px-4 py-2.5 font-medium ${tableAmountCls}`}>{rm(r.net)}</td>
                  <td className="px-4 py-2.5">
                    <Badge variant="success">{tList(`status.${r.batchStatus}`)}</Badge>
                  </td>
                  <td className={`px-4 py-2.5 text-muted-foreground ${tableAmountCls}`}>{rm(b.employerBorne.employee.epf)}</td>
                  <td className={`px-4 py-2.5 text-muted-foreground ${tableAmountCls}`}>{rm(b.employerBorne.employee.socso)}</td>
                  <td className={`px-4 py-2.5 text-muted-foreground ${tableAmountCls}`}>{rm(b.employerBorne.employee.eis)}</td>
                  <td className={`px-4 py-2.5 text-muted-foreground ${tableAmountCls}`}>{rm(b.employerBorne.employee.pcb)}</td>
                  <td className={`px-4 py-2.5 text-muted-foreground ${tableAmountCls}`}>{rm(r.totalDeductions)}</td>
                  <td className="px-4 py-2.5">{outcome ? <Badge variant={outcome.status==='reprocessed'?'success':outcome.status==='skipped'?'default':'warning'}>
                    {tBatch(reprocessOutcomeStatusKey(outcome))}</Badge> : '—'}</td>
                  <td className="min-w-56 max-w-sm px-4 py-2.5 text-xs">
                    {outcome ? <><p title={outcome.status==='skipped'?tBatch('reprocessNothingPayableFull'):undefined}>
                      {outcome.status==='reprocessed'&&outcome.taxCorrectionsReplaced?.length
                        ? tBatch('reprocessTaxCorrectionReplacedByImport',{periods:outcome.taxCorrectionsReplaced.map(entry=>entry.period).join(', ')})
                        : tBatch(outcome.status==='skipped'?'reprocessNothingPayableShort':outcome.status==='reprocessed'?'reprocessSucceededReason'
                          :isNoPayrollResignedPending(outcome)?'reprocessNoPayrollResignedApproval':'reprocessConfigurationReason')}</p>
                      {outcome.resultRetained && <p className="mt-1 font-medium text-amber-800 dark:text-amber-300">{tBatch('reprocessPreviousResultRetained')}</p>}
                    </> : '—'}
                  </td>
                </tr>
                {isOpen && (
                  <tr id={`payslip-breakdown-${r.id}`} className="bg-muted/20">
                    <td colSpan={COL_COUNT} className="px-4 py-4">
                      <div className="mx-auto grid max-w-3xl gap-5 sm:grid-cols-2">
                        {/* ── Earnings ── */}
                        <section className="sm:col-span-2">
                          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                            {tSlip('earnings')}
                          </h3>
                          <Row label={tSlip('basicSalary')} value={rm(b.basic)} />
                          {/* d8da094f — a month paid at more than one Basic Salary rate lists each date range. */}
                          {b.basicSegments.length > 0 && (
                            <ul className="mb-1 ms-3 border-s border-border/60 ps-3" data-testid="basic-segments">
                              {b.basicSegments.map((sg) => (
                                <li key={sg.from} className="flex items-baseline justify-between gap-4 py-0.5 text-xs text-muted-foreground">
                                  <span>{t('view.history.basicSegment', { from: sg.from, to: sg.to })}</span>
                                  <span className="flex items-baseline gap-4">
                                    <span className="tabular-nums">{t('view.history.basicSegmentWorking', { rate: rm(sg.rate), days: sg.days, divisor: sg.divisor })}</span>
                                    <span className="tabular-nums">{rm(sg.amount)}</span>
                                  </span>
                                </li>
                              ))}
                            </ul>
                          )}
                          {/* f3148da1 — converted OT excess is folded into stored allowance; show base allowance
                              net of it, then a dedicated line for the pay item, so gross still reconciles. */}
                          <Row label={tSlip('allowances')} value={rm(b.allowanceNet)} />
                          {/* 862ed0ad — the reporter's example was "an Allowance line reads MYR 200.00 with
                              no indication of which allowances make it up". It now breaks down, from detail
                              the kernel STAMPS at generate time (core/payroll.ts earningsOf). Runs
                              calculated before that stamp never stored it and cannot have it reconstructed,
                              so they say so instead — re-deriving from today's pay-item assignments could
                              print a breakdown that disagrees with the figure above it, which the plan
                              ruled out. */}
                          {/* 417d4937 — wage AND reimburse. A PCB-exempt allowance (Meal Allowance,
                              exemption PCB_NON-TAXABLE) is stamped into the reimburse bucket, is paid,
                              and is inside this very figure; itemising `wage` alone made it the one
                              allowance that appeared to have no name here while Transaction Detail
                              showed it correctly. */}
                          <SubLines sourceRows={sourceTxnsByPayslip?.[`${r.batchId}:${r.employmentId}`] ?? []} lines={b.allowanceLines} fmt={rm} qtyLabel={qtyLabel} />
                          {b.detailNotRecorded && b.allowanceNet > 0 && (
                            <p className="pb-1 text-[11px] text-muted-foreground">{t('view.history.detailNotRecorded')}</p>
                          )}
                          <Row label={tSlip('overtime')} value={rm(b.overtime)} />
                          {/* 6b134681 — RECONCILED lists, not the raw buckets. The figure beside the label
                              is the DISPLAY box (3c473773) while `componentsByBucket` is the KERNEL's
                              statutory routing, and core/pay-display-category.ts exists because the two
                              diverge: an item declared into the Overtime box but bucketed as `bonus` used
                              to print an itemised row under a zero Bonus total here. The derivation now
                              hands out the lines only when they add up to the figure they explain — the
                              same rule the printed payslip and the ESS payslip apply, so all four payroll
                              result surfaces read one payslip the same way. */}
                          {/* 5a5309d5 — and overtime the ATTENDANCE engine paid (1.5 / 2.0 / 3.0 legs), with
                              the hours each leg recorded, through the same reconciliation gate. */}
                          <SubLines sourceRows={sourceTxnsByPayslip?.[`${r.batchId}:${r.employmentId}`] ?? []} lines={b.overtimeLines} fmt={rm} legLabel={otLegLabel} qtyLabel={qtyLabel} />
                          {/* e51a0471 — the split at the monthly overtime limit this payslip recorded. */}
                          {overtimeLimit && <div className="ps-3"><OvertimeLimitSplitDetails limit={overtimeLimit} /></div>}
                          {b.otConvertAmount > 0 && (
                            <Row label={tSlip('otConverted', { item: st.otConvert!.name })} value={rm(b.otConvertAmount)} />
                          )}
                          <Row label={tSlip('bonus')} value={rm(b.bonus)} />
                          <SubLines sourceRows={sourceTxnsByPayslip?.[`${r.batchId}:${r.employmentId}`] ?? []} lines={b.bonusLines} fmt={rm} qtyLabel={qtyLabel} />
                          {/* 3c473773 — the Claim box. Present ONLY when a pay item was deliberately
                              categorised into it; the 0393 backfill never produces one, so no existing
                              payslip grows a line and nothing moves off Allowances on release day. */}
                          {b.claim > 0 && <Row label={tSlip('claim')} value={rm(b.claim)} />}
                          <div className="mt-2 flex items-baseline justify-between border-t border-border pt-2 text-sm font-semibold">
                            <span>{tSlip('grossPay')}</span>
                            <span className="tabular-nums">{rm(b.gross)}</span>
                          </div>
                        </section>

                        {/* ── Deductions ── */}
                        <section>
                          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                            {tSlip('deductionsHeading')}
                          </h3>
                          {/* 3c473773 issue 2 — these are the EMPLOYEE-BORNE figures: the computed share less
                              whatever the employer agreed to fund, read from this payslip's own stored
                              snapshot. The engine has always moved the money; the payslip previously listed
                              a deduction that had not been deducted, beside a total that excluded it, and
                              the reporter reasonably concluded the setting was ignored. The FULL share is
                              unchanged and still what PERKESO/KWSP/LHDN receive — it is restated in the
                              disclosure block below. A payslip with no snapshot renders exactly as before. */}
                          <Row label={tSlip('epf')} value={rm(b.employerBorne.employee.epf)} />
                          <Row label={tSlip('socso')} value={rm(b.employerBorne.employee.socso)} />
                          {/* a96d320c rev 2 — the ELECTION, not the amount: `> 0` could not tell "this
                              employee has no SKBBK" from "has SKBBK, contributed 0.00 this run", and it is
                              the second of those where the zero is the assertion. One predicate, shared
                              with the printed document and the two payslip screens
                              (core/payslip-skbbk-line.ts).

                              ⚠️ THE ZERO-EARNINGS RULE OF THIS ROUND STOPS HERE, DELIBERATELY. The
                              reporter asked for empty Allowance / Overtime / Bonus lines to come off THE
                              PAYSLIP, and the printed document and the two payslip screens now do that.
                              This panel is not a payslip: it is the operator's reconciliation grid for a
                              whole run, read column-wise against the neighbouring employees and against
                              the workbook `history-export.ts` writes — and that workbook gives every
                              employee the SAME columns (a74c4ba8: one per pay item, blank where an employee
                              has none). Hiding the rows here would make one employee's panel a different
                              shape from the next, which is a worse answer for this reader than a 0.00.
                              Revisit only if the operator asks. */}
                          {payslipSkbbkLineShown(payslipSkbbkSubject(st), b.employerBorne.employee.skbbk) && (
                            <Row label={tSlip('skbbk')} value={rm(b.employerBorne.employee.skbbk)} />
                          )}
                          <Row label={tSlip('eis')} value={rm(b.employerBorne.employee.eis)} />
                          {/* 45df860a — THE PCB AMOUNT IS THE LINK. The reporter's complaint was that
                              this figure is the one nobody can check and the only one with no way in:
                              "the amount shall be clickable". It opens the SHARED calculation screen in
                              a new tab (`rel="noopener noreferrer"`, because target=_blank otherwise
                              hands the new document a live window.opener handle back to this one),
                              carrying this payslip's id — so the working shown is this employee, this
                              company, this month, this cycle and this run, never a re-selection. */}
                          <Row
                            label={tSlip('pcb')}
                            value={
                              <a
                                href={`/payroll/pcb-detail?payslipId=${encodeURIComponent(r.id)}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={(e) => e.stopPropagation()}
                                title={t('view.history.viewPcbCalculation')}
                                className="text-primary underline underline-offset-2 hover:no-underline"
                              >
                                {rm(b.employerBorne.employee.pcb)}
                              </a>
                            }
                          />
                          {/* 289634a6 — this run used a newer payroll history import for an earlier month whose
                              saved Income Tax Correction it superseded. Said under the figure it shaped; the
                              correction itself stays in its own history. Absent on every other payslip. */}
                          {b.taxCorrectionsReplaced.map((replaced) => (
                            <p key={replaced.period} className="pb-1 text-[11px] text-muted-foreground" data-tax-correction-replaced={replaced.period}>
                              {replaced.replacedAt
                                ? t('view.history.taxCorrectionReplacedOn', { period: replaced.period, date: formatDate(replaced.replacedAt) })
                                : t('view.history.taxCorrectionReplaced', { period: replaced.period })}
                            </p>
                          ))}
                          {/* 970e4143 — the APPLIED instalment, from the shared decider, never the
                              pre-clamp `st.cp38`. See app/me/payslip/[payslipId]/page.tsx. */}
                          {b.absence.cp38.show && (
                            <Row label={tSlip('cp38')} value={rm(b.absence.cp38.amount)} />
                          )}
                          {/* 3a092cf0 — a real deduction line now, un-muted, with the amount alone in the
                              figure column and the offset note on the label. Third of the three surfaces
                              that render this payslip section; see app/me/payslip/[payslipId]/page.tsx. */}
                          {Number(st.zakat) > 0 && (
                            <Row label={`${tSlip('zakat')} · ${tSlip('zakatOffsetNote')}`} value={rm(st.zakat)} />
                          )}
                          {/* ── 970e4143 — THE ROWS THAT WERE MISSING ENTIRELY ────────────────────────────
                              This panel printed EPF / SOCSO / SKBBK / EIS / PCB / CP38 / Zakat above a
                              TOTAL DEDUCTIONS and had NO other-deductions row at all, so an operator
                              reconciling a run column-wise found the rows falling SHORT of the total by
                              whatever `other_deductions` held: unpaid leave, a manual deduction, a staff
                              loan, a carry-forward recovery. Measured as part of item 970e4143, whose
                              other half was the opposite failure on the payslip surfaces.

                              Same three rows, same decider and same order as the employee's own payslip
                              and the printed document, so one slip reads the same on all four. */}
                          {b.absence.unpaidLeave &&
                            unpaidLeaveRows(b.absence.unpaidLeave).map((r, i) => (
                              <Row
                                key={`upl-${i}`}
                                label={`${r.payItem ? `${r.payItem.code} ${r.payItem.name}` : tSlip('unpaidLeaveLine')} · ${absenceDaysLabel(r.days, tSlip('dayUnit'), tSlip('daysUnit'))}`}
                                value={rm(r.amount)}
                              />
                            ))}
                          {b.absence.absent && (
                            <Row
                              label={`${tSlip('absentLine')} · ${absenceDaysLabel(b.absence.absent.days, tSlip('dayUnit'), tSlip('daysUnit'))}`}
                              value={rm(b.absence.absent.amount)}
                            />
                          )}
                          {b.absence.showResidual && (
                            <Row label={tSlip('otherDeductions')} value={rm(b.absence.residual)} />
                          )}
                          {/* b240c0ff — the named deduction items behind "Other deductions" (imported payroll
                              history keeps each line), only when they add up to it.
                              5a5309d5 — and a payroll run's own deduction pay items (Monthly Parking). */}
                          <SubLines sourceRows={sourceTxnsByPayslip?.[`${r.batchId}:${r.employmentId}`] ?? []} lines={b.deductionLines} fmt={rm} qtyLabel={qtyLabel} />
                          {/* 6b4ca488 — no minus prefix; see the note on the same line in
                              app/payroll/individual-payslip/page.tsx. `b.totalDeductions` is a positive
                              magnitude, and this detail panel is the Transaction View half of the same
                              defect the ticket named. */}
                          <div className="mt-2 flex items-baseline justify-between border-t border-border pt-2 text-sm font-semibold">
                            <span>{tSlip('totalDeductions')}</span>
                            <span className="tabular-nums">{rm(b.totalDeductions)}</span>
                          </div>
                        </section>

                        {/* ── Employer-borne statutory contributions (3c473773 issue 2) ──
                            The named disclosure. Without it the deductions above simply do not add up on
                            screen: an EPF share of 629.00 shows as 0.00 and nothing says where it went.
                            Rendered only when this payslip's own blob records employer-borne funding, so a
                            payslip issued before the setting existed is untouched. */}
                        {b.employerBorne.any && (
                          <section>
                            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                              {tSlip('employerBorneHeading')}
                            </h3>
                            {b.employerBorne.keys.map((k) => (
                              <Row key={k} label={tSlip(EMPLOYER_BORNE_LABEL[k])} value={rm(b.employerBorne.borne[k])} />
                            ))}
                            <div className="mt-2 flex items-baseline justify-between border-t border-border pt-2 text-sm font-semibold">
                              <span>{tSlip('employerBorneTotal')}</span>
                              <span className="tabular-nums">{rm(b.employerBorne.total)}</span>
                            </div>
                            <p className="mt-2 text-xs text-muted-foreground">{tSlip('employerBorneNote')}</p>
                          </section>
                        )}

                        {/* ── Employer Contributions ── */}
                        <section>
                          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                            {tSlip('employerContributionsHeading')}
                          </h3>
                          <Row label={tSlip('epf')} value={rm(b.employerContributions.epf)} muted />
                          <Row label={tSlip('socso')} value={rm(b.employerContributions.socso)} muted />
                          <Row label={tSlip('eis')} value={rm(b.employerContributions.eis)} muted />
                          {/* HRDF (feedback efece4ce). The row was previously hidden whenever the amount
                              was 0, which made an UNREGISTERED company indistinguishable from a levy that
                              failed to compute — the reporter's "HRDF not calculated" is exactly that
                              ambiguity. The line is always present now: an amount where the company is
                              registered, the reason in words where it is not. Unlike SKBBK/CP38 above, a
                              zero here is a policy statement, not an absent item. */}
                          <Row
                            label={tSlip('hrdf')}
                            value={
                              hrdfRegistered.has(r.companyId)
                                ? rm(b.employerContributions.hrdf)
                                : t('view.history.hrdfNotRegistered')
                            }
                            muted
                          />
                          <div className="mt-2 flex items-baseline justify-between border-t border-border pt-2 text-sm font-semibold">
                            <span>{t('view.history.totalEmployerContributions')}</span>
                            <span className="tabular-nums">{rm(b.employerContributions.total)}</span>
                          </div>
                          {/* r367 — THE SENTENCE THAT NOW CARRIES WHAT THE HEADING'S BRACKET USED TO.
                              The heading above read "Employer contributions (not deducted from you)". The
                              bracket was load-bearing here for the same reason it was on the two payslip
                              screens: the row labels in this section and in Deductions above are THE SAME
                              KEYS — `me.payslip.epf`, `socso`, `eis` render in both — so the heading was the
                              only thing in this breakdown separating employee money from employer money.
                              The printed document has carried this sentence under the same box all along
                              (lib/payslip-pdf.ts `empSpec.note`) and no screen resolved the key until now.
                              Already translated in all six catalogues; nothing is added. */}
                          <p className="mt-2 text-xs text-muted-foreground">{tIp('employerContributionsNote')}</p>
                        </section>

                        {/* ── Itemised payroll items ──
                            862ed0ad. This section used to borrow the employee payslip's
                            `me.payslip.recordLinesHeading` — "Recorded items (no cash impact)" — and its
                            note, "these do not affect your gross or net pay". That was true when ADR-0025
                            introduced record lines for non-payable BIKs, and it stopped being true at
                            f1564110 Phase 3, which merges NAMED provenance for every consumed one-off
                            transaction into the same array (deductions carrying a negative sign). So the
                            list can hold both populations and the old heading asserted something false
                            about half of it — on the screen whose entire purpose is verification.

                            The heading and note are now this screen's own and are accurate for a mixed
                            list. The employee-facing payslip still carries the old wording and is NOT
                            touched here: same defect, different screen, and it is reported rather than
                            fixed in passing.

                            The AMOUNTS are rendered exactly as stored — no re-derivation — so a line can
                            never disagree with the figure above it.

                            417d4937 — the NAME is the one thing that is repaired at read time. Until r196
                            the kernel named a consumed one-off's record line from the transaction's
                            free-text remark, and that fix only takes effect when a run is CALCULATED, so
                            every payroll already run kept the old wording ("A0020 - DIRECTOR FEE" against
                            pay item A0040). `recordLineIdentity` shows the catalogue's description against
                            the stored code and keeps the words that were typed beside it as the remark —
                            nothing is rewritten and nothing is hidden. The amount and the code never move.
                            A code the catalogue does not hold (every TXN_* synthetic line) is unchanged. */}
                        {/* ── Non-payable amounts (5a5309d5) ──
                            The lines the RUN stamped non-payable (a BIK, a VOLA) used to sit inside the mixed
                            list below with nothing saying they were never paid. They get their own box, a
                            total and a note. Same filter as the printed payslip's Non-payable box, and a
                            line written before that stamp existed stays below — it is never re-derived. The
                            name is the one the run stored: a BIK's name is never repaired (recordLineIdentity). */}
                        {b.nonPayableLines.length > 0 && (
                          <section className="rounded-lg border border-border bg-muted/40 px-4 py-3 sm:col-span-2">
                            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                              {t('view.history.nonPayableHeading')}
                            </h3>
                            {/* 289634a6 — an imported month's Non-Payable items arrive here too (once), with
                                the pay item's PCB setting as the import stamped it. */}
                            {b.importedNonPayableLines.length > 0 && (
                              <p className="mb-1 text-xs text-muted-foreground">{t('view.history.nonPayableFromImport')}</p>
                            )}
                            {b.nonPayableLines.map((l, i) => (
                              <Row
                                key={`${l.code}-${i}`}
                                label={l.imported && typeof l.countsForPcb === 'boolean' ? (
                                  <span className="inline-flex flex-wrap items-baseline gap-2">
                                    <span>{recordLineIdentity(l, payItemNames).label}</span>
                                    <Badge variant={l.countsForPcb ? 'success' : 'default'}>
                                      {t(l.countsForPcb ? 'view.history.countsForPcb' : 'view.history.notTaxed')}
                                    </Badge>
                                  </span>
                                ) : recordLineIdentity(l, payItemNames).label}
                                value={rm(l.amount)}
                                muted
                              />
                            ))}
                            <div className="mt-2 flex items-baseline justify-between border-t border-border pt-2 text-sm font-semibold">
                              <span>{tSlip('nonPayableTotal')}</span>
                              <span className="tabular-nums">{rm(b.nonPayableTotal)}</span>
                            </div>
                            <p className="mt-2 text-xs text-muted-foreground">{t('view.history.nonPayableNote')}</p>
                          </section>
                        )}

                        {/* 5a5309d5 — the non-payable lines above have left this list; it is hidden when
                            nothing else remains. */}
                        {b.itemisedRecordLines.length > 0 && (
                          <section className="sm:col-span-2">
                            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                              {t('view.history.itemsHeading')}
                            </h3>
                            {b.itemisedRecordLines.map((l, i) => {
                              const id = recordLineIdentity(l, payItemNames);
                              return (
                                <div
                                  key={`${l.code}-${i}`}
                                  className="flex items-baseline justify-between gap-4 border-b border-border/60 py-1.5 text-sm last:border-0"
                                >
                                  <span className="text-muted-foreground">
                                    {id.label}
                                    {id.remark && (
                                      <span className="ms-2 text-xs italic">
                                        {t('view.history.itemRemark', { remark: id.remark })}
                                      </span>
                                    )}
                                  </span>
                                  <span className="tabular-nums text-muted-foreground">{rm(l.amount)}</span>
                                </div>
                              );
                            })}
                            <p className="mt-2 text-xs text-muted-foreground">{t('view.history.itemsNote')}</p>
                          </section>
                        )}

                        {/* ── Where the recorded items came from (417d4937 request 10) ──
                            A SECOND population beside Recorded items, never a join onto it. Renders
                            nothing when the run has no one-off ledger rows. */}
                        <SourceTxnBlock rows={sourceTxnsByPayslip?.[`${r.batchId}:${r.employmentId}`] ?? []} />

                        {/* ── Net pay ── */}
                        <div className="flex items-baseline justify-between rounded-lg bg-primary/5 px-4 py-3 sm:col-span-2">
                          <span className="text-sm font-semibold">{tSlip('netPay')}</span>
                          <span className="text-lg font-bold tabular-nums text-primary">{rm(b.net)}</span>
                        </div>
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
          {rows.length === 0 && (
            <tr>
              <td colSpan={COL_COUNT} className="px-4 py-8 text-center text-muted-foreground">
                {t('view.history.empty')}
              </td>
            </tr>
          )}
        </tbody>
      </table>
      </div>
    </div>
  );
}
