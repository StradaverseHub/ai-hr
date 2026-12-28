/**
 * Board 6c833a14 — Payroll Exclusion date rules, pure and dependency-free so the service (core/payroll-exclusion.ts),
 * the payroll engine (core/payroll.ts), the screens and the tests all answer the same way.
 *
 * Dates are calendar days 'YYYY-MM-DD'. An exclusion's `to` is the INCLUSIVE last excluded day; null = until further
 * notice. A pay month is the calendar month (payrollPeriodBounds), which is what the payroll population's "covered for
 * the whole month" test reads.
 */
import { isCalendarDate } from './calendar-date';

export type ExclusionWindow = { from: string; to: string | null };
export type PayrollExclusionStatus = 'active' | 'expired' | 'removed';
export const PAYROLL_EXCLUSION_STATUSES: readonly PayrollExclusionStatus[] = ['active', 'expired', 'removed'];
export const PAYROLL_EXCLUSION_REASON_MAX = 500;

export function dayBeforeIso(d: string): string {
  return new Date(Date.parse(`${d}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
}
export function dayAfterIso(d: string): string {
  return new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
}
/** First and last calendar day of the month holding `d` (or of a 'YYYY-MM' period). */
export function monthBoundsOf(d: string): { start: string; end: string } {
  const [y, m] = d.slice(0, 7).split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { start: `${d.slice(0, 7)}-01`, end: `${d.slice(0, 7)}-${String(last).padStart(2, '0')}` };
}
/** 'YYYY-MM' months from `from` to `to` inclusive (to null: just `from`'s month). */
export function monthsBetween(from: string, to: string | null): string[] {
  const out: string[] = [];
  let cur = from.slice(0, 7);
  const last = (to ?? from).slice(0, 7);
  for (let i = 0; cur <= last && i < 1200; i++) {
    out.push(cur);
    const [y, m] = cur.split('-').map(Number);
    cur = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  }
  return out;
}

/** Active = in force today or later; Expired = ended before today; Removed = taken off the list (soft). */
export function payrollExclusionStatus(row: { effectiveTo: string | null; removedAt: unknown }, today: string): PayrollExclusionStatus {
  if (row.removedAt) return 'removed';
  return row.effectiveTo !== null && row.effectiveTo < today ? 'expired' : 'active';
}

/** Does the window cover every day of [start, end]? */
export function windowCovers(w: ExclusionWindow, start: string, end: string): boolean {
  return w.from <= start && (w.to === null || w.to >= end);
}
/** Does the window touch any day of [start, end]? */
export function windowOverlaps(w: ExclusionWindow, start: string, end: string): boolean {
  return w.from <= end && (w.to === null || w.to >= start);
}

/**
 * The days of [start, end] the employer still pays once these exclusions are taken out.
 *  - `full`:   no exclusion touches the period (the ordinary path, untouched);
 *  - `none`:   every day is excluded (the employee is not in the month's population);
 *  - `window`: one contiguous paid stretch (an exclusion starting or ending inside the period, or both from either side);
 *  - `split`:  paid days on BOTH sides of an excluded stretch inside the period. A payslip cannot represent that, so
 *              the service refuses to save a shape that produces it (the plan suggests unpaid leave instead).
 */
export type PaidWindow = { kind: 'full' } | { kind: 'none' } | { kind: 'window'; from: string; to: string } | { kind: 'split' };
export function paidWindowFor(start: string, end: string, exclusions: readonly ExclusionWindow[]): PaidWindow {
  if (!exclusions.some((w) => windowOverlaps(w, start, end))) return { kind: 'full' };
  const paid = paidStretches(start, end, exclusions);
  if (paid.length === 0) return { kind: 'none' };
  if (paid.length > 1) return { kind: 'split' };
  return { kind: 'window', from: paid[0].from, to: paid[0].to };
}
/** The paid stretches of [start, end]: the gaps between the merged excluded stretches, in date order. */
export function paidStretches(start: string, end: string, exclusions: readonly ExclusionWindow[]): { from: string; to: string }[] {
  const inside = exclusions
    .filter((w) => windowOverlaps(w, start, end))
    .map((w) => ({ from: w.from > start ? w.from : start, to: w.to === null || w.to > end ? end : w.to }))
    .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
  const paid: { from: string; to: string }[] = [];
  let cursor = start;
  for (const x of inside) {
    if (x.from > cursor) paid.push({ from: cursor, to: dayBeforeIso(x.from) });
    const next = dayAfterIso(x.to);
    if (next > cursor) cursor = next;
  }
  if (cursor <= end) paid.push({ from: cursor, to: end });
  return paid;
}

export type ExclusionInputProblem = 'fromRequired' | 'invalidDate' | 'endBeforeStart' | 'reasonRequired' | 'reasonTooLong';
/** Shape validation of a submitted window and reason. Returns the trimmed reason, or the first problem found. */
export function validateExclusionInput(p: { from: string; to: string | null; reason: string }):
  { ok: true; from: string; to: string | null; reason: string } | { ok: false; problem: ExclusionInputProblem } {
  const from = (p.from ?? '').trim();
  const to = p.to == null || p.to.trim() === '' ? null : p.to.trim();
  const reason = (p.reason ?? '').trim();
  if (!from) return { ok: false, problem: 'fromRequired' };
  if (!isCalendarDate(from) || (to !== null && !isCalendarDate(to))) return { ok: false, problem: 'invalidDate' };
  if (to !== null && to < from) return { ok: false, problem: 'endBeforeStart' };
  if (!reason) return { ok: false, problem: 'reasonRequired' };
  if (reason.length > PAYROLL_EXCLUSION_REASON_MAX) return { ok: false, problem: 'reasonTooLong' };
  return { ok: true, from, to, reason };
}
