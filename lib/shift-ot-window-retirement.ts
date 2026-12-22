/**
 * Board cd72cebb, Stage 1 — a shift's overtime time windows (shift_ot_window) stop applying from a date HR chooses, after a
 * check of the last closed payroll months (docs/adr/2026-12-22-shift-overtime-windows-end.md, migration 10470). The stored
 * shapes and the totals of the check; no overtime is worked out here.
 */
export const SHIFT_WINDOW_COMPARISON_JOB = 'shift_ot_window_comparison';
/** Closed payroll months the check covers, per company. */
export const SHIFT_WINDOW_MONTHS = 3;
/** How far ahead the end date may be. */
export const SHIFT_WINDOW_END_DAYS = 366;

/** The dates the closed runs of these pay months ("YYYY-MM", per company) can own: whichever cut-off places a day in a month, its
 *  window starts in the previous calendar month at the earliest and never ends after its own (core/payroll-policy-config.ts
 *  cutOffWindowFor). Null when no month was closed. */
export function closedMonthsRange(months: Readonly<Record<string, readonly string[]>>): { from: string; to: string } | null {
  const all = Object.values(months).flat().sort();
  if (!all.length) return null;
  const day = (period: string, monthsLater: number, date: number) => new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5, 7)) - 1 + monthsLater, date)).toISOString().slice(0, 10);
  return { from: day(all[0], -1, 1), to: day(all[all.length - 1], 1, 0) };
}

/**
 * Why a day counts as a difference beyond its minutes. `dayChanged`: working it out again with today's settings does not give
 * the recorded minutes, so the effect of the windows cannot be proved. `notRecalculated`: it could not be worked out without
 * the windows. `otherDay`: the same minutes, counted on another date or kind of day.
 */
export const SHIFT_WINDOW_DAY_REASONS = ['dayChanged', 'notRecalculated', 'otherDay'] as const;
/**
 * Why a day was not compared: it paid no overtime, and it cannot be worked out with the windows or without them, so the check
 * says nothing about it. `unfinishedClocking`: a clock-in or clock-out is missing. `undecidedRequest`: an overtime request of
 * the day still waits. `notWorkedOut`: the overtime settings give no result for the day.
 */
export const SHIFT_WINDOW_NOT_COMPARED_REASONS = ['unfinishedClocking', 'undecidedRequest', 'notWorkedOut'] as const;
export type ShiftWindowNotComparedReason = (typeof SHIFT_WINDOW_NOT_COMPARED_REASONS)[number];
export type ShiftWindowDayReason = (typeof SHIFT_WINDOW_DAY_REASONS)[number] | ShiftWindowNotComparedReason;
/** One day looked at: overtime minutes as recorded for pay, and without the windows (null: not known). */
export type ShiftWindowDay = { date: string; recorded: number; without: number | null; reason?: ShiftWindowDayReason };

export const shiftWindowDayCompared = (day: ShiftWindowDay) => !(SHIFT_WINDOW_NOT_COMPARED_REASONS as readonly string[]).includes(day.reason ?? '');
export const shiftWindowDayDiffers = (day: ShiftWindowDay) => shiftWindowDayCompared(day) && (day.reason !== undefined || day.without !== day.recorded);

export type ShiftWindowMonth = { recordedMinutes: number; proposedMinutes: number; daysCompared: number; daysDiffering: number; daysNotCompared: number; days: ShiftWindowDay[] };
/** An employee's month from its days. Kept by date: the days that differ and the days that could not be compared, so neither
 *  can look like "no difference". One whose result without the windows is not known counts as no overtime in the total. */
export function shiftWindowMonth(days: readonly ShiftWindowDay[]): ShiftWindowMonth {
  const compared = days.filter(shiftWindowDayCompared);
  return {
    recordedMinutes: compared.reduce((sum, day) => sum + day.recorded, 0),
    proposedMinutes: compared.reduce((sum, day) => sum + (day.without ?? 0), 0),
    daysCompared: compared.length,
    daysDiffering: compared.filter(shiftWindowDayDiffers).length,
    daysNotCompared: days.length - compared.length,
    days: days.filter((day) => shiftWindowDayDiffers(day) || !shiftWindowDayCompared(day)),
  };
}
