// The head of department's Grade H review: the rules with no database in them. Potential first, then performance.
import {
  GRADEH_DEFAULTS, GRADEH_PERF_BANDS, GRADEH_POT_BANDS, gradehDeemedDeadline, gradehSetting, type GradehDeemedSettings,
} from './gradeh-model';
import { curveGaps, curveTolerance } from './journey-model';
import { referenceCurve, type Policy } from './model';

export const HOD_STAGES = ['pot', 'perf'] as const;
export type HodStage = typeof HOD_STAGES[number];
export const STAGE_WORD = { pot: 'potential', perf: 'performance' } as const;
export const STAGE_BANDS: Record<HodStage, readonly string[]> = { pot: GRADEH_POT_BANDS, perf: GRADEH_PERF_BANDS };

export type HodBand = { lm: string | null; hod: string | null; moved: boolean; agreed: boolean; remark: string | null };
export type HodPerson = {
  employmentId: string; name: string; department: string | null; route: 'A' | 'B'; submittedAt: string | null;
  perfValue: number | null; perfRating: number | null; potScore: number | null;
  acknowledgedAt: string | null; talkedOn: string | null; bands: Record<HodStage, HodBand>;
};
/** What app.onehr_gradeh_hod_review gives. */
export type HodStored = {
  people: HodPerson[]; signed: Partial<Record<HodStage, string>>;
  /** The BU CEO has signed off the unit of anyone here: nothing changes from then on. */
  unitSigned: boolean; unitCurve: 'negative' | 'normal' | 'positive';
};

/** The band that counts now: the head of department's own, else the submitted line manager's, else none. */
type Banded = { bands: Record<HodStage, Pick<HodBand, 'lm' | 'hod'>> };
export const presentBand = (p: Banded, stage: HodStage) => p.bands[stage].hod ?? p.bands[stage].lm;

const utc = (v: string | Date) => new Date(v).toISOString().slice(0, 19).replace('T', ' ');

/** The people who have acknowledged: on their own page, in person, or counted as done once the time is up. */
export function acknowledged(people: readonly HodPerson[], deemed: GradehDeemedSettings, now: Date): number {
  return people.filter((p) => {
    if (!p.submittedAt) return false;
    if (p.acknowledgedAt || p.talkedOn) return true;
    const deadline = gradehDeemedDeadline(utc(p.submittedAt), deemed);
    return deadline !== null && deadline <= utc(now);
  }).length;
}

/** Why a review has not opened early, or null. `fallbackAt` is UTC "YYYY-MM-DD HH:MM:SS"; blank means nothing to wait for. */
export function opensLater(fallbackAt: string, done: number, total: number, sooner: string, now: Date): string | null {
  if (!fallbackAt || done === total) return null;
  const opens = new Date(`${fallbackAt.replace(' ', 'T')}Z`);
  if (Number.isNaN(opens.getTime())) return 'This step has not opened yet.';
  if (opens <= now) return null;
  const zone = { timeZone: 'Asia/Kuala_Lumpur' } as const;
  const day = opens.toLocaleDateString('en-GB', { ...zone, day: 'numeric', month: 'short' });
  const time = opens.toLocaleTimeString('en-GB', { ...zone, hour: '2-digit', minute: '2-digit' });
  return `Opens on ${day}${time === '00:00' ? '' : `, ${time}`}, or sooner once ${sooner}`;
}

/** The head of department's early opening: everyone has acknowledged. */
export function earlyShut(fallbackAt: string, people: readonly HodPerson[], deemed: GradehDeemedSettings, now: Date): string | null {
  const done = acknowledged(people, deemed, now);
  return opensLater(fallbackAt, done, people.length, `all your Grade H people have acknowledged: ${done} of ${people.length} so far.`, now);
}

/** The reference curve of a stage, in percent by band. A setting that is not a full list of figures falls back to the default. */
export function stageCurve(stage: HodStage, stored: ReadonlyMap<string, string>, cycleId: string, unitCurve: HodStored['unitCurve']): Record<string, number> {
  const list = (name: 'gradeh_pot_curve' | 'gradeh_perf_curve_custom' | 'gradeh_perf_curve_normal') => {
    const bands = STAGE_BANDS[stage], own: readonly unknown[] = gradehSetting(name, stored, cycleId);
    const good = own.length === bands.length && own.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0);
    const from = good ? (own as readonly number[]) : GRADEH_DEFAULTS[name];
    return Object.fromEntries(bands.map((band, i) => [band, from[i]]));
  };
  if (stage === 'pot') return list('gradeh_pot_curve');
  const mode = gradehSetting('gradeh_perf_curve_mode', stored, cycleId);
  if (mode === 'pat') return referenceCurve({ negative: 0, normal: 100, positive: 200 }[unitCurve]);
  return list(mode === 'custom' ? 'gradeh_perf_curve_custom' : 'gradeh_perf_curve_normal');
}

/** The spread of the bands that count now against the curve. */
export function stageSpread(people: readonly Banded[], stage: HodStage, curve: Record<string, number>,
  policy: Pick<Policy, 'curveToleranceMode' | 'curveTolerancePeople' | 'curveTolerancePct'>) {
  const bands = STAGE_BANDS[stage];
  const counts = Object.fromEntries(bands.map((band) => [band, people.filter((p) => presentBand(p, stage) === band).length]));
  const total = bands.reduce((n, band) => n + counts[band], 0);
  const tolerance = curveTolerance(policy, total), gaps = curveGaps(bands, counts, curve);
  return {
    total, tolerance,
    rows: bands.map((band) => ({ band, count: counts[band], target: curve[band], gap: gaps[band], off: Math.abs(gaps[band]) > tolerance })),
  };
}
export type HodSpread = ReturnType<typeof stageSpread>;

/** Why this stage cannot be submitted yet, or null. The page and the submit both ask here. */
export function submitBlock(people: readonly HodPerson[], stage: HodStage, spread: HodSpread): string | null {
  if (!people.length) return 'You have no Grade H people to submit.';
  const none = people.filter((p) => presentBand(p, stage) === null);
  if (none.length) {
    const more = none.length > 5 ? ` and ${none.length - 5} more` : '';
    return `Give a band first to ${none.length} ${none.length === 1 ? 'person' : 'people'} with no line manager rating: ${none.slice(0, 5).map((p) => p.name).join(', ')}${more}. Pick their band in the HOD column: the default shown, or another band with your remark.`;
  }
  const off = spread.rows.filter((r) => r.off);
  if (!off.length) return null;
  const words = off.map((r) => `${r.band} ${Math.abs(r.gap)} ${r.gap < 0 ? 'over' : 'under'}`).join(', ');
  return `The spread is off the ${STAGE_WORD[stage]} curve: ${words} (each band may be off by ${spread.tolerance}). Move people until the spread fits the curve to submit.`;
}
