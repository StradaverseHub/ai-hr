// What stops a Year-End calibration lock: the reference curve with its tolerance (BU CEO tier, calibration groups
// included), the talent status ratio (BG CEO tier) and the special pass that lifts both for a unit.
// The HOD's department review and the Group Chief's group lock have no curve rule.
import { sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import { referenceCurve } from './model';
import type { CalibAxis, CalibTier } from './yearend-released-band';
import {
  calibrationTargetGaps, calibTolerance, getCalibRule, pmCalibrationTargetGaps, PM_LABEL_NAMES, type CalibRule,
} from './yearend-tbox-round2-read-service';
import { ratioScopesFrom, TB_RATIO_KINDS, type TbScopes } from './yearend-tbox-limits-model';
import type { TbSettingsStore } from './yearend-tbox-limits-service';
import { tbRatioBgLockRefusal, type TbAdmin, type TbPorts } from './yearend-tbox-enforce-model';

const CALIB_KEYS = ['calib_tol_mode', 'calib_tol_people', 'calib_cg_cap', 'calib_tol_rules', 'calib_lock_strict', 'calib_dev_pct'];
const POT_TARGET: Readonly<Record<string, number>> = { Low: 15, Mid: 70, High: 15 };
const BANDS: Record<CalibAxis, readonly string[]> = { pm: ['UA', 'BE', 'ME', 'AE', 'OU'], pot: ['Low', 'Mid', 'High'] };
const NO_UNITS = 'The calibration group has no unit count, so its tolerance cannot be worked out. The lock is refused.';
const NO_ROWS = 'There is no spread to check, so the lock is refused.';

export interface LockSettings { rule: CalibRule; ratio: TbScopes }

/** Every setting the lock reads (curve tolerance, strictness, ratio scopes) in one batched query. */
export async function readLockSettings(store: TbSettingsStore): Promise<LockSettings> {
  const [onKey, groupKey, prefix] = TB_RATIO_KINDS.bg;
  const rows = await store.read([...CALIB_KEYS, onKey, groupKey], prefix);
  const byKey = new Map(rows.map((r) => [r.key, r.value]));
  const ratioRows = rows.filter((r) => r.key === onKey || r.key === groupKey || r.key.startsWith(prefix));
  return { rule: getCalibRule((k) => byKey.get(k) ?? null), ratio: ratioScopesFrom(ratioRows, 'bg') };
}

/** One person on the screen: `isDefault` is a band shown but never stored. */
export interface LockRow { shown: string | null; isDefault: boolean }

/** Head count per band. Performance counts a default (Under Achieve) band; potential does not. `extra` is offline people. */
export function lockDistribution(axis: CalibAxis, rows: readonly LockRow[], extra: Readonly<Record<string, number>> = {}): Record<string, number> {
  const out: Record<string, number> = {};
  for (const b of BANDS[axis]) out[b] = extra[b] ?? 0;
  for (const r of rows) {
    if (r.shown === null || !(r.shown in out) || (axis === 'pot' && r.isDefault)) continue;
    out[r.shown] += 1;
  }
  return out;
}

export interface CurveInput {
  axis: CalibAxis;
  distribution: Readonly<Record<string, number>>;
  /** The unit's profit-against-target percent (a group: the picked unit's). null is the normal curve. */
  pat: number | null;
  /** A company, or "grp:<id>" for a calibration group. */
  scopeKey: string;
  /** Units in the calibration group (performance: those with KPI holders). null when unknown. */
  groupUnits: number | null;
}

/** The bands outside tolerance ({} is within). null: it cannot be worked out. */
export function curveBreaches(rule: CalibRule, i: CurveInput): Record<string, number> | null {
  const grouped = /^grp:\d+$/.test(i.scopeKey);
  if (grouped && (i.groupUnits === null || !Number.isInteger(i.groupUnits))) return null;
  const units = grouped ? Math.max(1, i.groupUnits as number) : 1;
  const n = BANDS[i.axis].reduce((s, b) => s + (i.distribution[b] ?? 0), 0);
  const gaps = i.axis === 'pm'
    ? pmCalibrationTargetGaps(i.distribution, referenceCurve(i.pat ?? 100))
    : calibrationTargetGaps(i.distribution, POT_TARGET);
  const tol = calibTolerance(rule, n, i.scopeKey, null, () => units);
  return Object.fromEntries(Object.entries(gaps).filter(([, g]) => Math.abs(g) > tol));
}

const label = (axis: CalibAxis, b: string): string => (axis === 'pm' ? (PM_LABEL_NAMES as Record<string, string>)[b] ?? b : b);

export function breachMessage(axis: CalibAxis, breaches: Readonly<Record<string, number>>, strict: boolean): string {
  const bits = Object.entries(breaches).map(([b, g]) => `${label(axis, b)} ${Math.abs(g)} ${g < 0 ? 'over' : 'short of'} target`);
  return `Spread is outside the calibration framework -- ${bits.join('; ')}`
    + (strict ? '. Adjust the bands toward the reference curve before you lock.' : '. Adjust toward the reference curve, or lock with an override reason.');
}

/** "Unacceptable 3 short, Outstanding 1 over": the Lock warning's short words. */
export function passOffWords(axis: CalibAxis, breaches: Readonly<Record<string, number>>): string {
  return Object.entries(breaches).map(([b, g]) => `${label(axis, b)} ${Math.abs(g)} ${g < 0 ? 'over' : 'short'}`).join(', ');
}

/** The curve gate: the refusal and the override reason it was let through with. Strict mode has no override. */
export function curveGate(rule: CalibRule, axis: CalibAxis, breaches: Readonly<Record<string, number>>, overrideReason: string | null): { refusal: string | null; override: string } {
  const override = rule.strict ? '' : (overrideReason ?? '').trim();
  const off = Object.keys(breaches).length > 0;
  return { refusal: off && !override ? breachMessage(axis, breaches, rule.strict) : null, override };
}

// -- the special pass ------------------------------------------------------------------------------------------------
export const PASS_TIERS: readonly string[] = ['buceo', 'bgceo'];
export const PASS_REASON_MAX_WORDS = 300;
export const PASS_NOTE = 'Special pass: Group People let this unit lock off the curve.';

export interface PassRow { company: string }

/** The units one pass decision covers: none for a group scope, else the units calibrated together, else the unit. */
export function passUnits(unit: string, joined: readonly string[] | null): string[] {
  if (!unit || unit.startsWith('grp:')) return [];
  return joined && joined.length ? [...joined] : [unit];
}

/** The running passes that lift this lock: only if EVERY unit has one, and only on the BU CEO and BG CEO tiers. */
export function passesFor<T extends PassRow>(tier: string, units: readonly string[], running: readonly T[]): T[] {
  if (!PASS_TIERS.includes(tier) || !units.length) return [];
  const hit = running.filter((p) => units.includes(p.company));
  return units.every((u) => hit.some((p) => p.company === u)) ? hit : [];
}

/** Who gives it: the super admin. In the source's order; the database repeats the authority and state checks. */
export function passGiveRefusal(i: {
  isSuper: boolean; activeCycle: boolean; unitListed: boolean; reason: string; readsAsInstruction: boolean; running: boolean; unitLabel: string;
}): string | null {
  const reason = i.reason.trim();
  if (!i.isSuper) return 'Only the super admin gives a special pass.';
  if (!i.activeCycle) return 'There is no active cycle.';
  if (!i.unitListed) return 'Pick a business unit from the list.';
  if (!reason) return 'Give the reason for the special pass.';
  if (reason.split(/\s+/).length > PASS_REASON_MAX_WORDS) return 'The reason is over 300 words. Shorten it.';
  if (i.readsAsInstruction) return 'Reword the reason: it reads like an instruction rather than a reason.';
  if (i.running) return `${i.unitLabel} already has a special pass.`;
  return null;
}
export const passGivenWords = (unit: string): string => `${unit} has a special pass. Its BU CEO and BG CEO can lock it off the curve.`;
/** A pass ends only by hand. A lock made with it stays. */
export function passEndRefusal(isSuper: boolean, running: boolean): string | null {
  if (!isSuper) return 'Only the super admin ends a special pass.';
  return running ? null : 'That special pass has ended already.';
}
export const passEndedWords = (unit: string): string => `The special pass for ${unit} has ended. A lock made with it stays.`;

// -- the gate the table service is handed ----------------------------------------------------------------------------
export interface LockGateDeps {
  tx: Tx;
  store: TbSettingsStore;
  cycleId: number;
  tier: CalibTier;
  scopeKey: string;
  /** The whole scope being locked (the database checks the caller's seat over it). */
  subjectIds: readonly number[];
  rows(axis: CalibAxis): Promise<readonly LockRow[]>;
  offline?(axis: CalibAxis): Promise<Readonly<Record<string, number>>>;
  pat: number | null;
  groupUnits: number | null;
  /** Units calibrated together with this one, else null. */
  joinedUnits: readonly string[] | null;
  /** The business group whose unit holds the pass. */
  businessGroup: string;
  unitLabel(company: string): string;
  overrideReason?: string | null;
  /** What the pass audit says was locked; defaults to the axis. */
  what?: string;
  /** BG CEO only: the talent status ratio. Without it that lock is refused. */
  ratio?: { ports: TbPorts; admin: TbAdmin | null };
}

async function runningPasses(d: LockGateDeps, units: readonly string[]): Promise<PassRow[]> {
  if (!units.length) return [];
  const res: unknown = await d.tx.execute(sql`SELECT company FROM public.onehr_ye_curve_pass
    WHERE cycle_id = ${d.cycleId} AND business_group = ${d.businessGroup} AND ended_at IS NULL`);
  return (Array.isArray(res) ? res : (res as { rows: unknown[] }).rows) as PassRow[];
}

async function usePass(d: LockGateDeps, units: readonly string[], what: string, off: string): Promise<void> {
  const array = (xs: readonly (string | number)[]) => sql`ARRAY[${sql.join(xs.map((x) => sql`${x}`), sql`, `)}]`;
  await d.tx.execute(sql`SELECT app.onehr_ye_curve_pass_use(${d.cycleId}, ${d.tier}, ${d.scopeKey}, ${array(d.subjectIds)}::integer[],
    ${d.businessGroup}, ${array(units)}::text[], ${units.map((u) => d.unitLabel(u)).join(', ')}, ${what}, ${off})`);
}

/**
 * Why this lock is refused, or null. Call it in the lock's own transaction: a lock a special pass lets through is
 * stamped and audited here, and rolls back with the lock.
 */
export function lockGate(d: LockGateDeps): (axis: CalibAxis) => Promise<string | null> {
  return async (axis) => {
    if (d.tier === 'hod' || d.tier === 'group') return null;
    const settings = await readLockSettings(d.store);
    const units = passUnits(d.scopeKey, d.joinedUnits);
    const held = passesFor(d.tier, units, await runningPasses(d, units));

    if (d.tier === 'bgceo') {
      if (!d.ratio) return 'The talent status ratio is not set up for this lock, so it is refused.';
      const lifted: Record<string, unknown>[] = [];
      const why = tbRatioBgLockRefusal(d.ratio.ports, settings.ratio, d.ratio.admin, d.businessGroup, lifted);
      if (why) return why;
      // The ratio port supplies the rows it lifted; each unit is stamped once.
      const done = [...new Set(lifted.map((r) => String(r.company)))];
      if (done.length) await usePass(d, done, d.what ?? 'Talent Box', lifted.map((r) => String(r._off ?? '')).join('; '));
      return null;
    }

    const rows = await d.rows(axis);
    if (!rows.length) return NO_ROWS;
    const distribution = lockDistribution(axis, rows, d.offline ? await d.offline(axis) : {});
    const breaches = curveBreaches(settings.rule, { axis, distribution, pat: d.pat, scopeKey: d.scopeKey, groupUnits: d.groupUnits });
    if (breaches === null) return NO_UNITS;
    const { refusal, override } = curveGate(settings.rule, axis, breaches, d.overrideReason ?? null);
    if (refusal) {
      if (!held.length) return refusal;
      await usePass(d, units, d.what ?? (axis === 'pm' ? 'Performance' : 'Potential'), passOffWords(axis, breaches));
    } else if (override && Object.keys(breaches).length) {
      const word = 'locked';
      await d.tx.execute(sql`SELECT app.onehr_ye_curve_override_log(${d.cycleId}, ${d.tier}, ${d.scopeKey},
        ARRAY[${sql.join(d.subjectIds.map((x) => sql`${x}`), sql`, `)}]::integer[], ${axis}, ${`${d.tier} ${d.scopeKey} ${word} off-framework: ${override.slice(0, 200)}`})`);
    }
    return null;
  };
}
