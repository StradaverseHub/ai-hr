// Grade H: sending a submitted step back. The rules and refusals, with no database.

export type ReopenKind = 'lm' | 'hod' | 'bu';
export type ReopenPart = 'pot' | 'perf';
export type LateCell = 'gradeh_lm' | 'gradeh_hod_pot' | 'gradeh_hod_perf' | 'gradeh_buceo';

/** Someone whose window has closed. `standing`: when a pass they already hold ends. `can`: this admin may give one. */
export interface LateNeed { holder: string; name: string; cell: LateCell; unitId: string | null; standing: string | null; can: boolean }

export interface ReopenBox {
  kind: ReopenKind; target: string;
  /** Whose step it is, and the unit for a BU CEO's sign-off. */
  leader: string | null; unit: string | null; person: string;
  submitted: { part: ReopenPart | null; on: string }[];
  /** Sign-offs of units that go with a head of department's. */
  units: string[];
  acknowledged: boolean; agreed: number; people: number;
  /** Bands set on the step itself, which a fresh start removes. */
  own: { pot: number; perf: number } | number | null;
  late: LateNeed[]; seen: string;
}
export interface ReopenForm { cycleId: string; cycleName: string; day: string; lastDay: string; boxes: ReopenBox[] }

const MYT = 8 * 3_600_000, DAY = 86_400_000;
export const mytDay = (now: Date, plus = 0): string => new Date(now.getTime() + MYT + plus * DAY).toISOString().slice(0, 10);
export const dayWords = (at: string | Date): string =>
  new Date(at).toLocaleDateString('en-GB', { timeZone: 'Asia/Kuala_Lumpur', day: 'numeric', month: 'short', year: 'numeric' });

export const NO_RIGHT: Record<'lm' | 'signoff', string> = {
  lm: 'Only the super admin, or an admin whose role has Reopen a Grade H appraisal, reopens an appraisal.',
  signoff: 'Only the super admin, or an admin whose role has Reopen a Grade H appraisal, reopens a sign-off.',
};
export const NOT_RUNNING = 'Grade H Appraisal is not running on the active cycle.';

/** Potential comes first, so sending it back sends Performance back too. */
export const stagesOf = (part: ReopenPart): ReopenPart[] => (part === 'pot' ? ['pot', 'perf'] : ['perf']);

/** The passes a reopening asks for: the closed windows of what comes back. */
export const lateFor = (box: Pick<ReopenBox, 'kind' | 'late'>, part: ReopenPart | null): LateNeed[] => box.late.filter((l) =>
  box.kind !== 'hod' || l.cell === 'gradeh_buceo' || stagesOf(part ?? 'perf').includes(l.cell === 'gradeh_hod_pot' ? 'pot' : 'perf'));
export const passesToGive = (late: readonly LateNeed[]): LateNeed[] => late.filter((l) => l.can && !l.standing);

/** The end of the day picked, Malaysia time. */
export function lateUntil(day: string, now: Date): Date {
  if (!day.trim()) throw new Error('Their window has closed: pick the date their late pass ends (reload the page if the box had no date). Nothing was reopened.');
  const last = mytDay(now, 14), end = new Date(`${day}T23:59:00+08:00`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(end.getTime()) || mytDay(end) !== day || day < mytDay(now) || day > last) {
    throw new Error(`Pick an end date from today to ${dayWords(`${last}T12:00:00Z`)}. Nothing was reopened.`);
  }
  if (end <= now) throw new Error('That day has ended: pick a later one. Nothing was reopened.');
  return end;
}
