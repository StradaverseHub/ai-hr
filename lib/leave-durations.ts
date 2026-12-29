/**
 * 54667f1a — WHICH DURATIONS A LEAVE TYPE ALLOWS, decided in one place from its "Minimum days per application":
 *
 *   minimum above 0.5 day (1 day or more)   full days only
 *   minimum of 0.5 day                      full days and half days
 *   no minimum                              full days, half days and hours
 *
 * It took the place of the ticks under "Allowed Durations". Every surface asks here: the form, submission, edit,
 * resubmission, on behalf, the half day on the first or last date, the assistant, the mobile app and the settings screen.
 * Pure, so a client component and a service can both ask.
 *
 * A MINIMUM BETWEEN TWO STEPS cannot be stored: the database takes steps of 0.5 from 0.5 up (migration 10170). Should one
 * arrive all the same, up to 0.5 answers as 0.5 (a half day meets it, so half days are offered; an hour may not) and above
 * 0.5 answers as 1 (a half day would be refused, so it is not offered). Zero or less, or not a number, is no minimum.
 *
 * `leave_type.durations` IS NO LONGER A SETTING. Every save of the minimum writes the durations it stands for into it, so
 * that the build before this one offers the same choices after a code rollback. It is read here alone, and only to
 * recognise a KEPT row: one whose stored durations are not the ones its minimum stands for. Migration 10950 leaves such a
 * row as it found it (only one half, only hours, or a minimum that disagrees), because the table above cannot say what it
 * says. It keeps the answer it had: its own durations, and the minimum compared with the days charged. Saving another
 * minimum brings it onto the table. See docs/adr/2026-12-29-leave-minimum-decides-durations.md.
 */

/** Everything an employee can choose besides full days, in the order they are shown. */
export const PART_DAY_DURATIONS = ['half_day_am', 'half_day_pm', 'hourly'] as const;
export type PartDayDuration = (typeof PART_DAY_DURATIONS)[number];

/** The two columns the answer needs. Both keys are required: a reader that forgot to select the minimum does not compile. */
export type LeaveDurationSource = {
  minDaysPerApplication: string | number | null | undefined;
  durations: unknown;
};

/** The minimum as a number, or null when there is none. */
export function leaveMinimumOf(value: string | number | null | undefined): number | null {
  if (value == null || value === '') return null;
  const min = Number(value);
  return Number.isFinite(min) && min > 0 ? min : null;
}

/** What a minimum stands for, besides full days (always allowed). */
export function durationsForMinimum(value: string | number | null | undefined): PartDayDuration[] {
  const min = leaveMinimumOf(value);
  if (min == null) return [...PART_DAY_DURATIONS];
  return min <= 0.5 ? ['half_day_am', 'half_day_pm'] : [];
}

/** The same, as the column keeps it: a list, or null for full days only. Written with every save of the minimum. */
export function storedDurationsFor(value: string | number | null | undefined): PartDayDuration[] | null {
  const durations = durationsForMinimum(value);
  return durations.length > 0 ? durations : null;
}

/** What a new leave type starts with: 1 day, so full days only. Every writer that creates one states it: the column has no
 *  default, and a row nobody described keeps the answer it always had (full days only, and no minimum). */
export const NEW_LEAVE_TYPE_MINIMUM = '1.00';

/** The row of the settings table a minimum falls in. */
export type LeaveMinimumRow = 'full' | 'half' | 'hours';
export const LEAVE_MINIMUM_ROWS = ['full', 'half', 'hours'] as const satisfies readonly LeaveMinimumRow[];
export function leaveMinimumRowOf(value: string | number | null | undefined): LeaveMinimumRow {
  const min = leaveMinimumOf(value);
  return min == null ? 'hours' : min <= 0.5 ? 'half' : 'full';
}

/** The part-day durations a stored list names, each once, in the order they are shown. */
function storedPartDays(durations: unknown): PartDayDuration[] {
  return Array.isArray(durations) ? PART_DAY_DURATIONS.filter((d) => durations.includes(d)) : [];
}

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** What this leave type allows besides full days, and whether its minimum is what says so (false: a kept row). */
export function leaveDurationRuleOf(type: LeaveDurationSource): { durations: PartDayDuration[]; followsMinimum: boolean } {
  const derived = durationsForMinimum(type.minDaysPerApplication);
  const stored = storedPartDays(type.durations);
  return same(derived, stored) ? { durations: derived, followsMinimum: true } : { durations: stored, followsMinimum: false };
}

/** The answer in the shape the column had: a list, or null for full days only. For the forms, the assistant and mobile. */
export function allowedLeaveDurations(type: LeaveDurationSource): string[] | null {
  const { durations } = leaveDurationRuleOf(type);
  return durations.length > 0 ? durations : null;
}

/** May an application of this leave type be made for this duration? Full days always. */
export function leaveTypeAllowsDuration(type: LeaveDurationSource | null | undefined, duration: string): boolean {
  if (duration === 'full_day') return true;
  return type != null && (leaveDurationRuleOf(type).durations as readonly string[]).includes(duration);
}

/**
 * Does an application that is charged `days` meet the minimum? A full-day application on a half-day shift may be charged
 * 0.5 day; it is the shortest full-day application there is, so it counts as 1 day against a minimum of 1 or less, where
 * the minimum only says "full days". A minimum above 1 compares the days charged, and so does every minimum on a kept row.
 */
export function meetsLeaveMinimum(type: LeaveDurationSource, application: { days: number; duration: string }): boolean {
  const min = leaveMinimumOf(type.minDaysPerApplication);
  if (min == null || application.days >= min) return true;
  return min <= 1 && application.duration === 'full_day' && application.days > 0 && leaveDurationRuleOf(type).followsMinimum;
}
