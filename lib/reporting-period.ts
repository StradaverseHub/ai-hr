/**
 * a8ccc5ab — THE REPORTING PERIOD of a report screen: This Year, Last Year, This Month, Last Month or a Custom range,
 * resolved against the HR date (lib/hr-date.ts `todayInKualaLumpur`, passed in as `today`). Pure: no I/O.
 *
 * "This Year" and "Last Year" are CALENDAR years (1 January – 31 December), whatever leave year a leave type runs on
 * (HR question 1 of board a8ccc5ab, answered with the plan's proposal). The dates are always shown beside the choice,
 * so nobody has to guess what a year means. A leave year that differs (an anniversary cycle) stays on the Leave
 * Entitlement tab's own Leave Year selector.
 *
 * THE ADDRESS IS THE STATE: `?period=` (absent = This Year), and for Custom `?from=` and `?to=`. A Custom range needs
 * both dates, each a real calendar day, and From not after To; anything else is refused with a reason and is never
 * applied (no figure is shown for a range that was not valid). An unknown `?period=` is refused too: a malformed
 * address never silently widens to another window.
 *
 * Self Overtime (app/attendance/plan-ot/page.tsx) has its own range rules, in lib/self-overtime-window.ts.
 */
import { formatCalendarDayLong } from './hr-date';
import { inquiryDate } from './leave-inquiry-query';

export const REPORTING_PRESETS = ['thisYear', 'lastYear', 'thisMonth', 'lastMonth', 'custom'] as const;
export type ReportingPreset = (typeof REPORTING_PRESETS)[number];
export const DEFAULT_REPORTING_PRESET: ReportingPreset = 'thisYear';

/** The longest Custom range accepted, in days (ten years and their leap days): keeps every read bounded. */
export const REPORTING_PERIOD_MAX_DAYS = 3653;

export type ReportingPeriod = { preset: ReportingPreset; from: string; to: string };
export type ReportingPeriodRefusal = 'missing' | 'invalid' | 'order' | 'tooLong' | 'unknownPeriod';
export type ReportingPeriodResult =
  | { ok: true; period: ReportingPeriod }
  | { ok: false; reason: ReportingPeriodRefusal; preset: ReportingPreset; from: string; to: string };

const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);

/** The window a preset names on `today` (yyyy-mm-dd). Custom has no window of its own. */
export function presetWindow(preset: Exclude<ReportingPreset, 'custom'>, today: string): { from: string; to: string } {
  if (!inquiryDate(today)) throw new RangeError('today must be a calendar day');
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7)) - 1;
  switch (preset) {
    case 'thisYear': return { from: `${y}-01-01`, to: `${y}-12-31` };
    case 'lastYear': return { from: `${y - 1}-01-01`, to: `${y - 1}-12-31` };
    case 'thisMonth': return { from: iso(y, m, 1), to: iso(y, m + 1, 0) };
    case 'lastMonth': return { from: iso(y, m - 1, 1), to: iso(y, m, 0) };
  }
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? undefined : v?.trim() || undefined);
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;

/** Read the period from the address. Absent = This Year. A refused Custom range keeps what was typed, for the form. */
export function parseReportingPeriod(
  sp: { period?: string | string[]; from?: string | string[]; to?: string | string[] },
  today: string,
): ReportingPeriodResult {
  const raw = one(sp.period) ?? (Array.isArray(sp.period) ? 'invalid' : DEFAULT_REPORTING_PRESET);
  const from = one(sp.from) ?? '';
  const to = one(sp.to) ?? '';
  if (!(REPORTING_PRESETS as readonly string[]).includes(raw)) return { ok: false, reason: 'unknownPeriod', preset: 'custom', from, to };
  const preset = raw as ReportingPreset;
  if (preset !== 'custom') return { ok: true, period: { preset, ...presetWindow(preset, today) } };
  if (!from || !to) return { ok: false, reason: 'missing', preset, from, to };
  if (!inquiryDate(from) || !inquiryDate(to)) return { ok: false, reason: 'invalid', preset, from, to };
  if (from > to) return { ok: false, reason: 'order', preset, from, to };
  if (daysBetween(from, to) > REPORTING_PERIOD_MAX_DAYS) return { ok: false, reason: 'tooLong', preset, from, to };
  return { ok: true, period: { preset, from, to } };
}

/** The address parameters that name a period (what a link or a hidden form field carries). This Year is the bare address. */
export function reportingPeriodParams(period: Pick<ReportingPeriod, 'preset' | 'from' | 'to'>): Record<string, string> {
  if (period.preset === DEFAULT_REPORTING_PRESET) return {};
  if (period.preset === 'custom') return { period: 'custom', from: period.from, to: period.to };
  return { period: period.preset };
}

/** The calendar year the period is exactly (1 January – 31 December of one year), or null. */
export function wholeCalendarYear(period: Pick<ReportingPeriod, 'from' | 'to'>): number | null {
  const y = period.from.slice(0, 4);
  return period.from === `${y}-01-01` && period.to === `${y}-12-31` ? Number(y) : null;
}

/** "1 January 2026 – 31 December 2026" in the reader's locale (the HR date owner's long calendar-day format). */
export function formatReportingPeriod(period: Pick<ReportingPeriod, 'from' | 'to'>, locale: string): string {
  return `${formatCalendarDayLong(period.from, locale)} – ${formatCalendarDayLong(period.to, locale)}`;
}

/** True when `day` (yyyy-mm-dd) is inside the period, both ends included. */
export function inReportingPeriod(day: string, period: Pick<ReportingPeriod, 'from' | 'to'>): boolean {
  return day >= period.from && day <= period.to;
}
