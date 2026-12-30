/**
 * The BG CEO's one-page report (OneHR `bgceo_report_data`): one business group's figures from its people, their bands
 * at each step, the calibrators' moves and the submission dates. Pure; the service reads, the page words it.
 */
import { talentCategory, type PMBand, type PotentialBand } from './model';
import { curveKeyForPct } from './source-rules';
import { TB_RATIO_DEFAULT_PCT } from './yearend-tbox-limits-model';

export const BGR_PM = ['UA', 'BE', 'ME', 'AE', 'OU'] as const;
export const BGR_POT = ['Low', 'Mid', 'High'] as const;
export const BGR_STATUS = ['PIP/Improvement', 'Solid Core', 'Star', 'Super Star'] as const;
export const BGR_SHORT = ['PIP', 'Core', 'Star', 'Super Star'] as const;
const STATUS_KEY = ['pip', 'core', 'star', 'super'] as const;
const DRASTIC_FIT = 33, DRASTIC_SHOW = 30, UNIT_MIN = 10, UNIT_PCT = 40, UNITS_MAX = 4;

export type BgrTier = 'hod' | 'bu' | 'bg' | 'group' | 'final';
type Pair = { pm: string | null; pot: string | null };
export type BgrPerson = {
  reviewId: string; name: string; unitId: string; unit: string;
  self: Pair; manager: Pair; tiers: Partial<Record<BgrTier, Pair>>; final: Pair;
};
export type BgrMove = { reviewId: string; axis: 'pm' | 'pot'; tier: BgrTier; sessionId: string; before: string; after: string; reason: boolean };
export const BGR_STEPS = ['kpiSelf', 'f360', 'competencySelf', 'kpiReview', 'competencyReview', 'hodLocks', 'buLocks'] as const;
export type BgrStepKey = (typeof BGR_STEPS)[number];
export type BgrDrastic = { reviewId: string; name: string; unit: string; unitId: string; kind: 'pm' | 'pot' | 'status'; from: string; to: string; up: boolean; reason: boolean };
/** One thing owed at a step: whether it is done, and when where a time is kept. */
export type BgrOwed = { done: boolean; at: Date | null };

export const bgrDay = (at: Date) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Kuala_Lumpur' }).format(at);
export const bgrPct = (n: number, of: number) => (of ? Math.floor((100 * n) / of + 0.5) : 0);
const at = (scale: readonly string[], band: string | null) => (band === null ? -1 : scale.indexOf(band));
const rank = (p: Pair) => at(BGR_STATUS, talentCategory(p.pm as PMBand | null, p.pot as PotentialBand | null));

/** The band at each step: a step with no band carries the one below; the final falls back to the last. */
function chain(p: BgrPerson, axis: 'pm' | 'pot'): (string | null)[] {
  let last: string | null = null;
  return [p.self, p.manager, p.tiers.hod, p.tiers.bu, p.tiers.bg, p.tiers.group, p.tiers.final, p.final]
    .map((step) => (last = step?.[axis] ?? last));
}

export function bgrStep(key: BgrStepKey, owed: readonly BgrOwed[], closes: Date | null) {
  const done = owed.filter((o) => o.done), late = done.filter((o) => closes && o.at && o.at > closes).length;
  return { key, closed: closes ? bgrDay(closes) : null, on: done.length - late, late, of: owed.length };
}

export type BgrInput = {
  people: readonly BgrPerson[];
  moves: readonly BgrMove[];
  /** The top calibration tier of this group: its BG CEO where one is seated, else the Group Chief. */
  top: 'bg' | 'group';
  /** PBT achievement of each unit, per cent, where one was given. */
  pat: ReadonlyMap<string, number | null>;
};

export function bgrReport({ people, moves: every, top, pat }: BgrInput) {
  const ids = new Set(people.map((p) => p.reviewId)), moves = every.filter((m) => ids.has(m.reviewId));
  const reasoned = new Set(moves.filter((m) => m.reason).map((m) => `${m.axis}|${m.reviewId}`));
  const updown = (tier: BgrTier, axis: 'pm' | 'pot') => {
    const scale: readonly string[] = axis === 'pm' ? BGR_PM : BGR_POT;
    const of = moves.filter((m) => m.tier === tier && m.axis === axis);
    return { up: of.filter((m) => at(scale, m.after) > at(scale, m.before)).length, down: of.filter((m) => at(scale, m.after) < at(scale, m.before)).length };
  };
  const calibrators = (['bu', top, ...(top === 'bg' && moves.some((m) => m.tier === 'group') ? ['group' as const] : [])] as const)
    .map((tier) => ({ tier, pm: updown(tier, 'pm'), pot: updown(tier, 'pot') }));
  const chains = people.map((p) => ({ p, pm: chain(p, 'pm'), pot: chain(p, 'pot') }));
  const steps = [[0, 1], [1, 2], [2, 3], [3, top === 'bg' ? 4 : 5]] as const;
  const moved = steps.map(([a, b]) => chains.filter((c) => [c.pm, c.pot].some((x) => x[a] && x[b] && x[a] !== x[b])).length);
  const pm = BGR_PM.map((band) => people.filter((p) => p.final.pm === band).length);
  const pot = BGR_POT.map((band) => people.filter((p) => p.final.pot === band).length);
  const calibrated = people.filter((p) => p.final.pm && p.final.pot).length;
  const status = BGR_STATUS.map((_, i) => people.filter((p) => rank(p.final) === i).length);
  const selfSuperLow = people.filter((p) => rank(p.self) === 3 && (rank(p.final) === 0 || rank(p.final) === 1)).length;

  const drastic = people.flatMap((p): BgrDrastic[] => {
    const gap = (scale: readonly string[], from: string | null, to: string | null) => (from && to ? at(scale, to) - at(scale, from) : 0);
    const perf = gap(BGR_PM, p.self.pm, p.final.pm), potential = gap(BGR_POT, p.self.pot, p.final.pot);
    const a = rank(p.self), b = rank(p.final), cat = a < 0 || b < 0 ? 0 : b - a;
    const base = { reviewId: p.reviewId, name: p.name, unit: p.unit, unitId: p.unitId };
    if (Math.abs(perf) >= 2) return [{ ...base, kind: 'pm' as const, from: p.self.pm!, to: p.final.pm!, up: perf > 0, reason: reasoned.has(`pm|${p.reviewId}`) }];
    if (Math.abs(potential) >= 2) return [{ ...base, kind: 'pot' as const, from: p.self.pot!, to: p.final.pot!, up: potential > 0, reason: reasoned.has(`pot|${p.reviewId}`) }];
    if (Math.abs(cat) >= 2) return [{ ...base, kind: 'status' as const, from: BGR_SHORT[a]!, to: BGR_SHORT[b]!, up: cat > 0, reason: reasoned.has(`pm|${p.reviewId}`) || reasoned.has(`pot|${p.reviewId}`) }];
    return [];
  });
  const byUnit = new Map<string, { unitId: string; unit: string; n: number }>();
  for (const d of drastic) byUnit.set(d.unitId, { unitId: d.unitId, unit: d.unit, n: (byUnit.get(d.unitId)?.n ?? 0) + 1 });
  const count = (unitId: string) => byUnit.get(unitId)!.n;
  drastic.sort((a, b) => count(b.unitId) - count(a.unitId) || a.unit.localeCompare(b.unit) || a.name.localeCompare(b.name));
  const shown = drastic.length <= DRASTIC_FIT ? drastic : drastic.slice(0, DRASTIC_SHOW);

  const unitIds = [...new Set(people.map((p) => p.unitId))];
  const curveOf = (unitId: string) => curveKeyForPct(pat.get(unitId) ?? null);
  const guide = STATUS_KEY.map((key) => people.length
    ? people.reduce((sum, p) => sum + TB_RATIO_DEFAULT_PCT[curveOf(p.unitId)]![key]!, 0) / people.length : 0);

  const units = unitIds.flatMap((unitId) => {
    const own = people.filter((p) => p.unitId === unitId);
    const both = own.filter((p) => rank(p.self) >= 0 && rank(p.final) >= 0);
    const chg = both.filter((p) => rank(p.self) !== rank(p.final)).length, share = bgrPct(chg, both.length);
    if (own.length < UNIT_MIN || !both.length || share < UNIT_PCT) return [];
    const down = both.filter((p) => rank(p.final) < rank(p.self)).length, up = chg - down;
    const perf = (dir: 1 | -1) => own.filter((p) => p.self.pm && p.final.pm && dir * (at(BGR_PM, p.final.pm) - at(BGR_PM, p.self.pm)) > 0).length;
    const perfUp = perf(1), perfDown = perf(-1);
    const inUnit = new Set(own.map((p) => p.reviewId));
    const calls = moves.filter((m) => inUnit.has(m.reviewId) && m.tier !== 'final');
    const why = calls.filter((m) => m.reason).length;
    const shift = down > 1.5 * up ? 'down' as const : up > 1.5 * down ? 'up' as const : 'both' as const;
    const value = pat.get(unitId) ?? null, curve = curveOf(unitId), met = curve === 'positive' ? 'beat' : 'met';
    const reasons = why ? 'some' : 'none';
    const line: { key: string; values: Record<string, string | number> } = value === null ? { key: 'noPat', values: { reasons } }
      : curve === 'negative' && shift === 'down' ? { key: 'missedDown', values: { down: perfDown } }
      : curve === 'negative' ? { key: 'missedUp', values: { compare: perfUp > perfDown ? 'more' : 'same', up: perfUp, down: perfDown } }
      : shift === 'down' ? { key: 'curveHeld', values: { met, reasons, why, moves: calls.length } }
      : { key: 'views', values: { met, direction: shift, reasons, why, moves: calls.length } };
    return [{ unitId, unit: own[0]!.unit, chg, of: both.length, share, shift, up, down, pat: value, curve, moves: calls.length, why, line }];
  }).sort((a, b) => b.share * b.of - a.share * a.of || a.unit.localeCompare(b.unit));

  const highlights: { key: string; values: Record<string, string | number> }[] = [];
  const bu = calibrators[0]!;
  if (bu.pot.down > bu.pm.down && bu.pot.down > bu.pot.up) highlights.push({ key: 'potentialDown', values: { down: bu.pot.down, up: bu.pot.up } });
  else if (bu.pm.down > bu.pm.up) highlights.push({ key: 'performanceDown', values: { down: bu.pm.down, up: bu.pm.up } });
  if (selfSuperLow) highlights.push({ key: 'selfSuper', values: { n: selfSuperLow } });
  if (calibrated) {
    const share = bgrPct(status[0]!, calibrated), goal = guide[0]!;
    highlights.push({ key: 'pip', values: { share, where: share > goal + 0.5 ? 'above' : share < goal - 0.5 ? 'below' : 'on', guide: String(Math.round(goal * 10) / 10) } });
  }
  if (drastic.length) {
    const silent = drastic.filter((d) => !d.reason).length;
    highlights.push(silent ? { key: 'drasticSilent', values: { n: silent, of: drastic.length } } : { key: 'drasticReasoned', values: {} });
  }

  return {
    people: people.length, calibrated, pm, pot, status, guide, moved, calibrators, highlights: highlights.slice(0, 4),
    units: units.slice(0, UNITS_MAX), unitsMore: Math.max(0, units.length - UNITS_MAX),
    drastic: shown, drasticTotal: drastic.length, drasticSilent: drastic.filter((d) => !d.reason).length,
    drasticMore: drastic.length - shown.length,
    drasticUnits: [...byUnit.values()].sort((a, b) => b.n - a.n || a.unit.localeCompare(b.unit)),
  };
}
export type BgrReport = ReturnType<typeof bgrReport>;
