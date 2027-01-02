/**
 * Board 383bf151 — the Attendance Breakdown's words and cells, shared by the screen's export (Selected employee) and the
 * background file (All employees) so both files carry exactly the same columns. Pure: no database, no React, no
 * arithmetic on a recorded figure. Every word comes through `t`, keyed under `attendance.breakdownReview`.
 *
 * Text cells are always written as Excel inline strings (core/../lib/transaction-xlsx-stream.ts), so a value beginning
 * with = + - @ stays text and is never a formula. Q1 (plan): the file keeps the overtime minutes by rate.
 */
import {formatDmy} from '../lib/date-display';
import type {TransactionCell} from '../lib/transaction-xlsx-stream';
import type {BreakdownDay, BreakdownMinutes, BreakdownMoney, BreakdownPeriod, BreakdownPosting} from './attendance-breakdown-read';

export type BreakdownText = (key: string, values?: Record<string, string | number>) => string;

/** Every key the sheet and the screen read, so a guard test can check each one exists in every locale. */
export const BREAKDOWN_TEXT_KEYS = [
  'sheetDaily', 'sheetPeriods',
  'col.employeeId', 'col.employeeName', 'col.date', 'col.dayType', 'col.dayAlso', 'col.shift', 'col.clockIn', 'col.clockOut', 'col.actualHours',
  'col.normalHours', 'col.break', 'col.lateIn', 'col.earlyOut', 'col.graceLate', 'col.graceEarlyOut', 'col.shortHours',
  'col.incomplete', 'col.absent', 'col.status', 'col.otActual', 'col.otEligible', 'col.otApproved', 'col.otDeduction', 'col.otPayable', 'col.otPayItemCode',
  'col.otPayItemName', 'col.otUnit', 'col.otQuantity', 'col.otAmount', 'col.otPosting', 'col.otPattern', 'col.otFlat', 'col.ot00',
  'col.ot10', 'col.ot15', 'col.ot20', 'col.ot30', 'col.otOther', 'col.allowanceDays', 'col.absenceDeducted',
  'col.type', 'col.code', 'col.description', 'col.periodFrom', 'col.periodTo', 'col.payItemCode', 'col.payItemName', 'col.qualified',
  'col.quantity', 'col.unit', 'col.amount', 'col.posting', 'col.payMonth', 'col.reasons',
  'dayType.normal', 'dayType.off', 'dayType.rest', 'dayType.holiday', 'dayType.replacement', 'alsoMoved', 'alsoShift',
  'kind.allowance', 'kind.absence', 'kind.formula',
  'unit.minutes', 'unit.hours', 'unit.days', 'unit.amount',
  'posting.notSent', 'posting.sent', 'posting.provisional', 'posting.final', 'posting.noAccess',
  'pricedAtPayroll', 'workedOutAtPayroll', 'notRecorded', 'amountHidden', 'yes', 'no', 'counted', 'notCounted', 'toil',
  'patternVersion', 'otherRateValue',
] as const;

const DASH = '-';
const minutesNumber = (text: string): TransactionCell => /^\d+(\.\d+)?$/.test(text) ? Number(text) : text;

export function postingText(p: BreakdownPosting, t: BreakdownText): string {
  if (p.state === 'sent') return t(p.final ? 'posting.final' : 'posting.provisional');
  return t(p.state === 'sent_unseen' ? 'posting.sent' : p.state === 'no_access' ? 'posting.noAccess' : 'posting.notSent');
}
export function moneyText(m: BreakdownMoney | {state: 'at_payroll'}, t: BreakdownText): string {
  return m.state === 'shown' ? m.amount : m.state === 'hidden' ? t('amountHidden') : m.state === 'priced_at_payroll' ? t('pricedAtPayroll') : t('workedOutAtPayroll');
}
const moneyCell = (m: BreakdownMoney | {state: 'at_payroll'}, t: BreakdownText): TransactionCell =>
  m.state === 'shown' && Number.isFinite(Number(m.amount)) ? {money: Number(m.amount)} : moneyText(m, t);
const minutesCell = (m: BreakdownMinutes, t: BreakdownText): TransactionCell =>
  m.state === 'known' ? minutesNumber(m.text) : m.state === 'hidden' ? t('amountHidden') : t('notRecorded');
const n = (v: number | null): TransactionCell => v ?? null;
const yesNo = (v: boolean, t: BreakdownText) => t(v ? 'yes' : 'no');

/** What is also true of the date, for reference: the screen's column and the file's say the same. */
export const dayAlsoText = ({dayAlso: also, shiftCode}: Pick<BreakdownDay, 'dayAlso' | 'shiftCode'>, t: BreakdownText): string => !also ? DASH
  : also.movedTo ? t('alsoMoved', {date: formatDmy(also.movedTo)})
    : also.dayType === 'normal' && shiftCode ? t('alsoShift', {day: t('dayType.normal'), shift: shiftCode}) : t('dayType.' + also.dayType);

export function breakdownDailyHeaders(t: BreakdownText): string[] {
  return ['employeeId', 'employeeName', 'date', 'dayType', 'dayAlso', 'shift', 'clockIn', 'clockOut', 'actualHours', 'normalHours', 'break', 'lateIn',
    'earlyOut', 'graceLate', 'graceEarlyOut', 'shortHours', 'incomplete', 'absent', 'status', 'otActual', 'otEligible', 'otApproved',
    'otDeduction', 'otPayable', 'otPayItemCode', 'otPayItemName', 'otUnit', 'otQuantity', 'otAmount', 'otPosting', 'otPattern', 'otFlat', 'ot00', 'ot10',
    'ot15', 'ot20', 'ot30', 'otOther', 'allowanceDays', 'absenceDeducted'].map((key) => t('col.' + key));
}

/** One employee-day; `statusText` is the screen's own Status word for the day (attendance.status*). */
export function breakdownDailyCells(d: BreakdownDay, t: BreakdownText, statusText: string): TransactionCell[] {
  const ot = d.overtime;
  const pattern = ot.kind === 'pattern' ? ot : null;
  const lines = pattern && pattern.lines !== 'hidden' ? pattern.lines : null;
  const hidden = pattern?.lines === 'hidden';
  const joined = (pick: (l: NonNullable<typeof lines>[number]) => string) => lines ? lines.map(pick).join('; ') || DASH : hidden ? t('amountHidden') : DASH;
  const amount: TransactionCell = !pattern ? (ot.kind === 'legacy' ? t('pricedAtPayroll') : DASH)
    : hidden ? t('amountHidden') : lines && lines.length === 1 ? moneyCell(lines[0].amount, t)
      : lines && lines.length ? lines.map((l) => moneyText(l.amount, t)).join('; ') : DASH;
  const legacy = ot.kind === 'legacy' ? ot.byRate : null;
  const rate = (v: number | null | undefined): TransactionCell => legacy ? v ?? null : null;
  return [
    d.employeeCode ?? DASH, d.name, {date: d.date}, t('dayType.' + d.dayType), dayAlsoText(d, t), d.shiftCode ?? DASH, d.checkIn ?? DASH, d.checkOut ?? DASH,
    n(d.workedMinutes), n(d.normalMinutes), n(d.breakMinutes), n(d.lateMinutes), n(d.earlyOutMinutes), n(d.lateGraceMinutes), n(d.earlyOutGraceMinutes),
    n(d.shortMinutes), yesNo(d.incomplete, t), yesNo(d.absent, t), statusText,
    ot.kind === 'none' ? null : ot.kind === 'not_recorded' ? t('notRecorded') : n(ot.actualMinutes),
    pattern ? minutesCell(pattern.eligible, t) : DASH, pattern ? minutesCell(pattern.approved, t) : DASH,
    pattern?.minuteDeduction ? pattern.minuteDeduction.deducted : DASH, pattern ? minutesCell(pattern.payable, t) : DASH,
    joined((l) => l.payItemCode), joined((l) => l.payItemName), joined((l) => l.quantity ? t('unit.' + l.quantity.unit) : DASH),
    lines && lines.length === 1 && lines[0].quantity ? minutesNumber(lines[0].quantity.value) : joined((l) => l.quantity?.value ?? DASH),
    amount,
    pattern ? (pattern.settlement === 'toil' ? t('toil') : postingText(pattern.posting, t) + (pattern.posting.state === 'sent' ? ' ' + pattern.posting.payMonth : ''))
      : ot.kind === 'legacy' ? t('pricedAtPayroll') : DASH,
    pattern?.patternName ? (pattern.patternVersion !== null ? t('patternVersion', {name: pattern.patternName, version: pattern.patternVersion}) : pattern.patternName) : DASH,
    rate(legacy?.flat), rate(legacy?.ot00), rate(legacy?.ot10), rate(legacy?.ot15), rate(legacy?.ot20), rate(legacy?.ot30),
    legacy?.other ? t('otherRateValue', {minutes: legacy.other.minutes, rates: legacy.other.rates.join(', ')}) : null,
    d.allowances.length ? d.allowances.map((a) => `${a.code}: ${t(a.counted ? 'counted' : 'notCounted')}`).join('; ') : DASH,
    d.absence.absent ? yesNo(d.absence.policyDeducts, t) : DASH,
  ];
}

export function breakdownPeriodHeaders(t: BreakdownText): string[] {
  return ['employeeId', 'employeeName', 'type', 'code', 'description', 'periodFrom', 'periodTo', 'payItemCode', 'payItemName', 'qualified',
    'quantity', 'unit', 'amount', 'posting', 'payMonth', 'reasons'].map((key) => t('col.' + key));
}

export function breakdownPeriodCells(p: BreakdownPeriod, t: BreakdownText): TransactionCell[] {
  return [
    p.employeeCode ?? DASH, p.name, t('kind.' + p.kind), p.code || DASH, p.description || DASH, {date: p.periodFrom}, {date: p.periodTo},
    p.payItemCode ?? DASH, p.payItemName ?? DASH, p.qualified === null ? DASH : yesNo(p.qualified, t),
    p.quantity ? minutesNumber(p.quantity.value) : DASH, p.quantity ? t('unit.' + p.quantity.unit) : DASH,
    moneyCell(p.amount, t), postingText(p.posting, t), p.posting.state === 'sent' ? p.posting.payMonth : DASH,
    p.reasons.length ? p.reasons.join('; ') : DASH,
  ];
}
