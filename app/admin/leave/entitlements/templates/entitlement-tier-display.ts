/**
 * a4c7243d stage 1 — HOW AN ENTITLEMENT TABLE'S TIERS ARE READ ON SCREEN. Pure and client-safe (core/leave-compute
 * imports nothing): the table cards
 * (server), the merged tables list (server) and the tier editor (client) all ask these, so the three surfaces say
 * the same thing about the same row.
 *
 * PRESENTATION ONLY. Nothing here changes a figure, a stored value or what the engine resolves. In particular
 * `tierSettingsNotUsed` does not decide anything: it reports, from the engine's OWN functions
 * (`hasAnyLeaveTypeRule`, `applyLeaveTypeRules`, `carryEnabled`), what `composeEntitlement` already does — for a
 * leave type with any rule of its own, the tier's Carry Forward Days and Maximum Balance are not read (the
 * 9816a5ad step-2 decision). Stage 2 of a4c7243d is where that changes; until then the screen says so.
 */
import {
  applyLeaveTypeRules,
  bandCarryMax,
  bandMaxBalance,
  carryEnabled,
  hasAnyLeaveTypeRule,
  serviceBandRangeProblem,
  type LeaveTypeRules,
} from '@/core/leave-compute';

/** Re-exported so the client tier editor (components/leave) asks the writer's own range rule without importing the
 *  leave pack's implementation module directly (test/leave-pack-drift.test.ts): this route directory is pack surface. */
export { serviceBandRangeProblem, type ServiceBandRangeProblem } from '@/core/leave-compute';
/** a32e894e Stage 2 — the table carry shape, for the client Carry Forward fields (components/leave), same reason. */
export type { TableCarry, TableCarryMethod } from '@/core/leave-table-carry';

type Range = { fromYears: number; toYears: number | null };

/** 1472380d — what is wrong with one tier as it is typed, and in which of its boxes. `missing` is not typed yet; the others are faults. */
export type TierProblem = {
  field: 'fromYears' | 'toYears' | 'days';
  code: 'missing' | 'whole' | 'above' | 'days' | 'firstNotZero' | 'overlap' | 'gap' | 'lastNotOpen';
  /** The years to enter, or (`above`) the years to stay above. */
  years?: number;
};

const typed = (v: string): number | null => (v.trim() === '' ? null : Number(v));
const wholeYears = (n: number | null): n is number => n !== null && Number.isInteger(n) && n >= 0;

/**
 * The first problem of every tier, null for a tier that is right. The rules are `validateServiceBands`' own, so a table without a
 * problem here is one the save accepts (test/entitlement-tier-problems-1472380d.test.ts); only the half days are the boxes' rule.
 * An empty `toYears` is no upper limit on the last tier, and on any other one a box that is not filled in yet.
 */
export function tierProblems(tiers: readonly { fromYears: string; toYears: string; days: string }[]): (TierProblem | null)[] {
  const ends = tiers.map((x) => ({ from: typed(x.fromYears), to: typed(x.toYears) }));
  const last = tiers.length - 1;
  const own = tiers.map((x, i): TierProblem | null => {
    const { from, to } = ends[i];
    if (from !== null && !wholeYears(from)) return { field: 'fromYears', code: 'whole' };
    if (to !== null && !(Number.isInteger(to) && to > (from ?? 0))) return { field: 'toYears', code: 'above', years: from ?? 0 };
    const days = typed(x.days);
    if (days !== null && !(days >= 0 && Number.isInteger(days * 2))) return { field: 'days', code: 'days' };
    if (from === null) return { field: 'fromYears', code: 'missing' };
    if (to === null && i < last) return { field: 'toYears', code: 'missing' };
    return days === null ? { field: 'days', code: 'missing' } : null;
  });
  // The tiers above the first one without both ends can be compared with each other already.
  const open = ends.findIndex(({ from, to }, i) => !wholeYears(from) || (to === null ? i < last : !(Number.isInteger(to) && to > from)));
  const compared = open < 0 ? ends : ends.slice(0, open);
  const range = serviceBandRangeProblem(compared.map(({ from, to }) => ({ fromYears: from!, toYears: to })));
  if (!range || (range.code === 'lastNotOpen' && open >= 0)) return own;
  const at: TierProblem =
    range.code === 'lastNotOpen'
      ? { field: 'toYears', code: 'lastNotOpen' }
      : 'startAt' in range
        ? { field: 'fromYears', code: range.code, years: range.startAt }
        : { field: 'fromYears', code: 'firstNotZero', years: 0 };
  return own.map((x, i) => (i === range.index && (x === null || x.code === 'missing') ? at : x));
}

/** The one "Service Duration" wording: "0 to less than 2 years", "10 years and above". An i18n key and its values,
 *  so each caller formats it through its own translator. */
export function serviceDurationMessage(b: Range): { key: 'durationRange' | 'durationOpen'; values: { from: number; to?: number } } {
  return b.toYears == null
    ? { key: 'durationOpen', values: { from: b.fromYears } }
    : { key: 'durationRange', values: { from: b.fromYears, to: b.toYears } };
}

/** The explanatory line under the editor's From / To boxes ("Employees with 2 years of service up to, but not
 *  including, 5 years."). */
export function serviceDurationHelpMessage(b: Range): { key: 'durationHelpRange' | 'durationHelpOpen'; values: { from: number; to?: number } } {
  return b.toYears == null
    ? { key: 'durationHelpOpen', values: { from: b.fromYears } }
    : { key: 'durationHelpRange', values: { from: b.fromYears, to: b.toYears } };
}

/** A tier whose Maximum Balance is below its own entitled days: that limit would cap the entitlement itself. */
export function maxBalanceBelowEntitlement(b: { days: number | null; maxBalanceDays?: number | null }): boolean {
  // `bandMaxBalance` is the engine's own defensive read of the cell (finite and >= 0, else no limit).
  const max = bandMaxBalance({ fromYears: 0, toYears: null, days: 0, maxBalanceDays: b.maxBalanceDays });
  return max != null && typeof b.days === 'number' && Number.isFinite(b.days) && max < b.days;
}

/**
 * Employees per tier from a count per completed service year. Half-open exactly as `bandFor` matches:
 * fromYears <= years < toYears, the open-ended tier taking everything from its start. Years no tier covers are not
 * counted anywhere (a well-formed table has none).
 */
export function tierCountsFromYears(bands: readonly Range[], countsByYears: Readonly<Record<string, number>> | null | undefined): number[] {
  const out = bands.map(() => 0);
  for (const [k, n] of Object.entries(countsByYears ?? {})) {
    const years = Number(k);
    if (!Number.isFinite(years)) continue;
    const i = bands.findIndex((b) => years >= b.fromYears && (b.toYears == null || years < b.toYears));
    if (i >= 0) out[i] += Number(n) || 0;
  }
  return out;
}

/** The leave type's own carry forward, as the engine resolves it for a type with rules of its own. */
export type OwnCarry = { kind: 'off' } | { kind: 'days'; days: number } | { kind: 'percent'; percent: number; capDays: number | null };

/** What applies to everyone instead of the tier values, or null when the type has no rule of its own (then the
 *  tier values ARE used and no notice is due). Plain data, so it can cross to the client editor. */
export type LeaveTypeOwnTierRules = {
  carry: OwnCarry;
  maxBalanceDays: number | null;
  /** a32e894e Stage 2 — HR has confirmed this leave type for table carry forward: each table's own Carry Forward
   *  (with its ranges' Carry Forward Days) applies from that leave year, so the tiers' carry is not "unused". */
  carryFromTables?: boolean;
};

export function leaveTypeOwnTierRules(rules: LeaveTypeRules | null | undefined): LeaveTypeOwnTierRules | null {
  if (!hasAnyLeaveTypeRule(rules)) return null;
  // The engine's own overlay over an empty policy: exactly the carry and maximum balance a ruled type resolves to.
  const pol = applyLeaveTypeRules({ days: 0, carryMax: 0, carryExpiry: null, maxBalanceDays: null }, rules);
  if (!pol) return null;
  const pct = pol.carryPercent ?? 0;
  const carry: OwnCarry = !carryEnabled(pol)
    ? { kind: 'off' }
    : pct > 0
      ? { kind: 'percent', percent: pct, capDays: pol.carryMax > 0 ? pol.carryMax : null }
      : { kind: 'days', days: pol.carryMax };
  return {
    carry,
    maxBalanceDays: pol.maxBalanceDays ?? null,
    ...(rules?.carryByTableFromYear != null ? { carryFromTables: true } : {}),
  };
}

/**
 * Which of a table's tier settings the engine ignores today: `carry` when some tier holds Carry Forward Days,
 * `maxBalance` when some tier holds a Maximum Balance — each only for a leave type with rules of its own. Null when
 * nothing on the table is ignored.
 */
export function tierSettingsNotUsed(
  own: LeaveTypeOwnTierRules | null | undefined,
  bands: readonly { carryForwardDays?: number | null; maxBalanceDays?: number | null }[],
): { carry: OwnCarry | null; maxBalance: { days: number | null } | null } | null {
  if (!own) return null;
  const asBand = (b: (typeof bands)[number]) => ({ fromYears: 0, toYears: null, days: 0, ...b });
  const carry = !own.carryFromTables && bands.some((b) => bandCarryMax(asBand(b)) != null) ? own.carry : null;
  const maxBalance = bands.some((b) => bandMaxBalance(asBand(b)) != null) ? { days: own.maxBalanceDays } : null;
  return carry || maxBalance ? { carry, maxBalance } : null;
}

/** The bracketed setting in the notice, as an i18n key and its values ("5 days", "50% of the balance, up to 5 days",
 *  "no carry forward"). Days go through the caller's day formatter. */
export function ownCarryMessage(c: OwnCarry): { key: 'ownCarryOff' | 'ownCarryDays' | 'ownCarryPercent' | 'ownCarryPercentCapped'; days?: number; percent?: number } {
  if (c.kind === 'off') return { key: 'ownCarryOff' };
  if (c.kind === 'days') return { key: 'ownCarryDays', days: c.days };
  return c.capDays != null ? { key: 'ownCarryPercentCapped', percent: c.percent, days: c.capDays } : { key: 'ownCarryPercent', percent: c.percent };
}
