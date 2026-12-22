/**
 * Board cd72cebb, Stage 1 — a shift's overtime time windows (shift_ot_window) stop applying from a date HR chooses, after a
 * check of the last closed payroll months (docs/adr/2026-12-22-shift-overtime-windows-end.md, migration 10440). The stored
 * shapes and the totals of the check; no overtime is worked out here.
 */
export const SHIFT_WINDOW_COMPARISON_JOB = 'shift_ot_window_comparison';
/** Closed payroll months the check covers, per company. */
export const SHIFT_WINDOW_MONTHS = 3;
/** How far ahead the end date may be. */
export const SHIFT_WINDOW_END_DAYS = 366;

/**
 * Why a day counts as a difference beyond its minutes. `dayChanged`: working it out again with today's settings does not give
 * the recorded minutes, so the effect of the windows cannot be proved. `notRecalculated`: it could not be worked out without
 * the windows. `otherDay`: the same minutes, counted on another date or kind of day.
 */
export const SHIFT_WINDOW_DAY_REASONS = ['dayChanged', 'notRecalculated', 'otherDay'] as const;
export type ShiftWindowDayReason = (typeof SHIFT_WINDOW_DAY_REASONS)[number];
/** One day compared: overtime minutes as recorded for pay, and without the windows (null: not known). */
export type ShiftWindowDay = { date: string; recorded: number; without: number | null; reason?: ShiftWindowDayReason };

export const shiftWindowDayDiffers = (day: ShiftWindowDay) => day.reason !== undefined || day.without !== day.recorded;

export type ShiftWindowMonth = { recordedMinutes: number; proposedMinutes: number; daysCompared: number; daysDiffering: number; days: ShiftWindowDay[] };
/** An employee's month from its days. Only the days that differ are kept; one whose result is not known counts as no overtime
 *  in the total and is listed, so it can never look like "no difference". */
export function shiftWindowMonth(days: readonly ShiftWindowDay[]): ShiftWindowMonth {
  const differing = days.filter(shiftWindowDayDiffers);
  return {
    recordedMinutes: days.reduce((sum, day) => sum + day.recorded, 0),
    proposedMinutes: days.reduce((sum, day) => sum + (day.without ?? 0), 0),
    daysCompared: days.length,
    daysDiffering: differing.length,
    days: differing,
  };
}
