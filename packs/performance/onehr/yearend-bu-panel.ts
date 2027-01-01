/**
 * OneHR's BU tier for a person with several calibrators: `bu_weights_for`, `bu_cal_parts`, `_bu_came_in` and
 * `bu_panel_call` (app.py at 8665da59). Pure: the rows come from yearend-bu-panel-loader.ts, the groups from
 * `buGroupsOfPerson`. It decides only what the BU tier says; release and the higher tiers are decided by the callers.
 */
import { BU_CAME_IN_SKIP, pmEffectiveBand, type BandSnapshot } from './core-bands';
import { potEffectiveBand, type PotInput } from './core-live-result';
import type { BuGroup } from './yearend-calibration-group-service';
import { groupScopeKey } from './yearend-calibration-group-model';
import { properName } from './source-guards';
import { buBlendN, pmBandOrder } from './source-rules';
import { TALENT_POTENTIAL_ORDER } from './yearend-talent-move-model';

export type BuAxis = 'pm' | 'pot';

export interface BuCalibrator { id: number; fullName: string; jobTitle: string | null }
export interface BuPanelRow { id: number; active: number }
export interface BuWeightRow { panelId: number; combo: string; groupId: number; weight: number | null }
export interface BuSessionRow { id: number; axis: string; cycleId: number; tier: string; scopeKey: string; businessGroup?: string; lockedAt: string | null; lockedBy: number | null }
export interface BuAdjustmentRow { axis: string; sessionId: number; adjustedBand: string; justification: string | null; gpSet: number | null }

/** One calibrator's part (`bu_cal_parts`); the key names are OneHR's. */
export interface BuPart {
  gid: number; key: string; who: string; title: string; tag: string; weight: number; band: string | null; locked: boolean;
  note: string; locked_at: string | null; locked_by: number | null; gp: boolean;
}
export interface BuPanelCall { band: string; note: string; lockedAt: string | null; lockedBy: number | null }

const byNumber = (a: number, b: number) => a - b;
/** bu_combo. */
export const buCombo = (gids: readonly number[]): string => [...gids].sort(byNumber).join(',');

/** bu_equal_weights: 100 split evenly, the odd points to the lowest ids. */
export function buEqualWeights(gids: readonly number[]): Map<number, number> {
  const sorted = [...gids].sort(byNumber);
  const n = sorted.length;
  if (!n) return new Map();
  const base = Math.floor(100 / n);
  const extra = 100 % n;
  return new Map(sorted.map((g, i) => [g, base + (i < extra ? 1 : 0)]));
}

/**
 * bu_weights_for: the saved split of the FIRST group's active panel when it names exactly these groups, sums to 100 and
 * gives each something; else an equal split.
 */
export function buWeightsFor(groups: readonly Pick<BuGroup, 'id' | 'panel_id'>[], panels: readonly BuPanelRow[], weights: readonly BuWeightRow[]): Map<number, number> {
  const gids = groups.map((g) => g.id).sort(byNumber);
  if (gids.length <= 1) return new Map(gids.map((g) => [g, 100]));
  const panelId = groups[0]!.panel_id;
  const combo = buCombo(gids);
  const saved = new Map(
    panels.some((p) => p.id === panelId && p.active === 1)
      ? weights.filter((w) => w.panelId === panelId && w.combo === combo).map((w) => [w.groupId, w.weight ?? 0])
      : [],
  );
  const whole = saved.size === gids.length && gids.every((g) => (saved.get(g) ?? 0) > 0)
    && [...saved.values()].reduce((a, b) => a + b, 0) === 100;
  return whole ? new Map(gids.map((g) => [g, Math.trunc(saved.get(g)!)])) : buEqualWeights(gids);
}

/** _bu_cal_tag: a Chief's initials from "Chief" on (2 to 5 letters), else the name. */
export function buCalTag(jobTitle: string | null | undefined, name: string): string {
  const words = String(properName(jobTitle ?? '')).split(/[\s,/-]+/).filter(Boolean);
  const at = words.findIndex((w) => w.toLowerCase() === 'chief');
  if (at < 0) return name;
  const tag = words.slice(at)
    .filter((w) => !['of', 'and', 'the', '&'].includes(w.toLowerCase()) && /^\p{L}/u.test(w))
    .map((w) => w[0]!.toUpperCase()).join('');
  return tag.length >= 2 && tag.length <= 5 ? tag : name;
}

export interface BuPartsInput {
  axis: BuAxis; cycleId: number;
  /** The person's calibrators, from `buGroupsOfPerson`. */
  groups: readonly BuGroup[];
  panels: readonly BuPanelRow[]; weights: readonly BuWeightRow[];
  calibrators: ReadonlyMap<number, BuCalibrator>;
  sessions: readonly BuSessionRow[];
  /** This person's adjustments only. */
  adjustments: readonly BuAdjustmentRow[];
}

/** bu_cal_parts: what each of the person's calibrators has said in this cycle, locked or not. */
export function buCalParts(i: BuPartsInput): BuPart[] {
  if (!i.groups.length) return [];
  const weights = buWeightsFor(i.groups, i.panels, i.weights);
  return i.groups.map((g) => {
    const key = groupScopeKey(g.id);
    const session = i.sessions.find((s) => s.axis === i.axis && s.cycleId === i.cycleId && s.tier === 'buceo' && s.scopeKey === key);
    const adj = session ? i.adjustments.find((a) => a.axis === i.axis && a.sessionId === session.id) : undefined;
    const c = g.calibrator_id == null ? undefined : i.calibrators.get(g.calibrator_id);
    return {
      gid: g.id,
      key,
      who: c ? c.fullName : 'their calibrator',
      title: c?.jobTitle ? String(properName(c.jobTitle)) : '',
      tag: buCalTag(c?.jobTitle, c ? c.fullName : g.name),
      weight: weights.get(g.id) ?? 0,
      band: adj?.adjustedBand || null,
      locked: !!session?.lockedAt,
      note: (adj?.justification ?? '').trim(),
      locked_at: session?.lockedAt || null,
      locked_by: session?.lockedBy ?? null,
      gp: adj?.gpSet === 1,
    };
  });
}


/** _bu_came_in: the band a locked calibrator who moved nothing is taken to agree with. */
export function buCameIn(axis: BuAxis, snapshot: BandSnapshot, raw: BandSnapshot['lmOverall'], pot: PotInput): string | null {
  const eff = axis === 'pm' ? pmEffectiveBand(snapshot, raw, BU_CAME_IN_SKIP) : potEffectiveBand(snapshot, pot, BU_CAME_IN_SKIP);
  return eff.band ?? null;
}

/**
 * bu_panel_call: the locked calibrators' bands, weighted; null until one has locked. `cameIn` is asked only when a
 * locked calibrator moved nothing.
 */
export function buPanelCall(parts: readonly BuPart[], axis: BuAxis, cameIn: () => string | null): BuPanelCall | null {
  const locked = parts.filter((p) => p.locked);
  if (!locked.length) return null;
  const agreed = locked.some((p) => !p.band) ? cameIn() : null;
  const band = buBlendN(locked.map((p) => [p.band || agreed, p.weight] as const), axis === 'pm' ? pmBandOrder : TALENT_POTENTIAL_ORDER);
  if (!band) return null;
  const last = locked.reduce((a, b) => ((b.locked_at ?? '') > (a.locked_at ?? '') ? b : a));
  const note = locked.filter((p) => p.note).map((p) => `${p.who}: ${p.note}`).join('; ');
  return { band, note, lockedAt: last.locked_at, lockedBy: last.locked_by };
}
