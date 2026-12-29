import { KeyError } from './yearend-tbox-enforce-model';
import { PM_BAND_ORDER } from './yearend-talent-move-model';
import {
  DAYS, MONTHS, ValueError, calibJoin, isBgceoOf, isoDate, lateDisp, myt, parseWhen, roundGroup, roundLabel, roundOpenUnits, roundState, tbR2CellKey,
  type JoinRow, type R2Ctx, type R2Ports, type R2Row, type R2User,
} from './yearend-tbox-round2-model';
import { pyRound } from './yearend-tbox-round2-fit-service';
import { roundPctWords } from './yearend-tbox-round2-write-service';
import { TB_RATIO_DEFAULT_RULES, tbRulesAllow, tbRulesNorm, tbRulesProblem, talentMoveAllowance, type Rules } from './yearend-tbox-limits-model';
import { pyFloat, pyTruthy } from './source-rules';

// Year-End slice 3b-3 part 2a: Talent Box Round 2's READ MODEL (OneHR app.py @ cc994df2): what the admin view and the BG CEO's steps draw for
// the business group (`_tb_rounds_for_bg`, `_tb_round_pushed`, `_tb_round_bg_view`, `_tb_round_steps`, the words the agent says), the
// Talent Box scope and company pick, the population rule (`calibration_population_sql`) and the tolerance rule (`calib_tolerance`).
// The population is ONE batched read per business group (`ReadStore.populationCounts`, GROUP BY company), never a read a person.
// Seams (injected, `ReadEnv`): assist / module switches, quick start, the window message, the tier of a person, the box resolver, the fit
// ability, the scope-unit count, the clock and the active cycle / period. The chair, group and BU branches of `_jtb_scope_raw` are pinned off
// in OneHR's oracle (`_chairlead_req`, `is_chair`, `_tb_group_mode`, `_tb_bu_mode` all False), so they are not ported here.
// Two active cycles on purpose: the population rule reads the live `is_active=1` cycle (`ReadStore.populationCounts`), every other reader the
// `active_cycle_id` port (`ReadEnv.activeCycleId`); OneHR has one active cycle, the test feeds both from one world.

// ROW TYPES `inPopulation` / `populationFacts` EXPECT (SQLite's, as OneHR stores them; a Postgres ReadStore maps to these, never the reverse):
//   users: id number; business_group, company, department text or null; role text ('admin' is out); is_demo the INTEGER 0 / 1 (NOT a boolean:
//   `is_demo === 0` is the test, so a Postgres `false` would leave everyone out: map it to 0 / 1); left_at text or null; job_grade a NUMBER
//   when it reads as one (the column has INTEGER affinity: ' 13', '12.0' and 12 are all stored as the number; a letter grade, '' and '14G'
//   stay text); years_of_service a number or null; confirmation_date text 'YYYY-MM-DD[ ...]' or null (text compare: the first 10 characters
//   against today in MYT); user_role_id number or null; bgceo_bg text or null.
//   cycles (id, is_active 1 / 0, min_job_grade, open_by_date), cycle_exclusions, offline_results (scope, status text), cycle_participants
//   (cycle_id, subject_id, mode 'add' | 'remove'), user_roles (id, builtin 'full' | 'basic'), user_role_modules, app_settings (key, value text).
// MERGE CHECKLIST (what must happen before this port is wired to a database; the same list is in the design notes, Year-End bullet):
//   1. A Postgres `ReadStore` and a DB replay of the same oracle cases (260 after 2b's opening fix) over the fixture's `seed` + each world.
//   2. is_demo / boolean mapping to the INTEGER 0 / 1 above (and job_grade, left_at, confirmation_date as above).
//   3. `participationWith` alignment: OneHR's own Python `grade_num` (app.py:14869) and the confirmed check (:13596) STRIP, the SQL does not; this
//      port follows the SQL. Decide at the merge whether the platform follows the SQL or the Python.
//   4. The per-request `g` caches (window / open_by_date) are not ported: they only save reads here (no write between reads).
//   5. The per-unit widening of `calibTolerance` (`units > 1` / `cg_cap`) is ported behind `calibScopeUnits` with NO oracle claim: no case passes a scope_key.
//   6. Re-sweep `st-tier`, `pk-group` and the `hid-not-open` 'group' arm (EQUIVALENT or not ported today only because the Scope type is 'bgceo'
//      alone) when the BU, group and chair scopes are ported.
//   7. Junk settings: OneHR raises OverflowError (uncaught) on `calib_tol_people='inf'` and on `calib_dev_pct='inf'` (the percent figure);
//      this port returns the default for the first and a figure for the second. Refuse inf in the settings writer, or match OneHR.

type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

// ------------------------------------------------------------------------------------------------------------------ constants
export const PM_LABEL_NAMES: Readonly<Record<string, string>> = { UA: 'Unacceptable', BE: 'Below Expectation', ME: 'Meet Expectation', AE: 'Above Expectation', OU: 'Outstanding' };
export const PM_DIST_CURVES: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  negative: { UA: 10, BE: 25, ME: 60, AE: 5, OU: 0 }, normal: { UA: 5, BE: 10, ME: 70, AE: 10, OU: 5 }, positive: { UA: 0, BE: 5, ME: 60, AE: 25, OU: 10 },
};
export const PM_CURVE_LABELS: Readonly<Record<string, string>> = { negative: 'Negatively skewed', normal: 'Normal', positive: 'Positively skewed' };
export const PAT_CURVE_SHORT: Readonly<Record<string, string>> = PM_CURVE_LABELS;
export const CALIBRATION_TARGET: Readonly<Record<string, number>> = { Low: 15, Mid: 70, High: 15 };
export const POT_BANDS: readonly string[] = ['Low', 'Mid', 'High'];
export const UROLE_REVIEW_MODULES: readonly string[] = ['pm', 'tm_rated', 'competency'];
export const UROLE_SERVICE_KEY = 'urole_service_counts';
export const CALIB_CG_CAP_MAX = 50;
export const CALIB_TOL_MODES: readonly string[] = ['people', 'percent', 'size'];
export const DEFAULT_CALIB_CG_CAP = 3;
export const DEFAULT_CALIB_DEV_PCT = 10.0;
export const DEFAULT_CALIB_TOL_PEOPLE = 1;
export const TB_ROUND_STATES_SHOWN: readonly string[] = ['open', 'due', 'locked'];

const has = (o: object, k: string): boolean => Object.hasOwn(o, k);
const sumVals = (o: Readonly<Record<string, number>>): number => { let s = 0; for (const v of Object.values(o)) s += v; return s; };
const strip = (s: unknown): string => String(s ?? '').trim();

// ------------------------------------------------------------------------------------------------------------- tolerance rule
export interface CalibRule { mode: string; people: number; pct: number; strict: boolean; cg_cap: number; rules: Rules; rules_set: boolean }

/** int(float(x or default)): an unparseable or non-finite value is the default. */
function intOfFloat(raw: string | null | undefined, dflt: number): number {
  try { const f = pyFloat(raw || String(dflt)); if (!Number.isFinite(f)) return dflt; return Math.trunc(f); } catch { return dflt; }
}
/** int(x or default) of a string: Python int() takes whole numbers only. */
function intOf(raw: string | null | undefined, dflt: number): number {
  const s = (raw || String(dflt)).trim().replace(/_/g, '');
  return /^[+-]?\d+$/.test(s) ? Number.parseInt(s, 10) : dflt;
}
/** get_calib_dev_pct (L21279): the % a band may deviate; the default for a blank or unreadable setting. */
export function getCalibDevPct(setting: (k: string) => string | null): number {
  try {
    const v = setting('calib_dev_pct');
    return v !== null && v !== '' ? pyFloat(v) : DEFAULT_CALIB_DEV_PCT;
  } catch { return DEFAULT_CALIB_DEV_PCT; }
}
/** get_calib_rule: the tolerance rule from the settings (`setting(key)` = app_settings value or null). */
export function getCalibRule(setting: (k: string) => string | null): CalibRule {
  let mode = strip(setting('calib_tol_mode') || 'people');
  const people = intOfFloat(setting('calib_tol_people'), DEFAULT_CALIB_TOL_PEOPLE);
  const cgCap = intOf(setting('calib_cg_cap'), DEFAULT_CALIB_CG_CAP);
  const stored = tbRulesNorm(setting('calib_tol_rules') || '');
  const rules = stored !== null && !tbRulesProblem(stored) ? stored : null;
  if (mode === 'size' && rules === null) mode = 'people';
  return {
    mode: CALIB_TOL_MODES.includes(mode) ? mode : 'people', people: Math.max(1, people), pct: getCalibDevPct(setting),
    strict: (setting('calib_lock_strict') || '1') !== '0', cg_cap: Math.min(Math.max(1, cgCap), CALIB_CG_CAP_MAX),
    rules: (rules ?? TB_RATIO_DEFAULT_RULES).map((r) => [...r] as unknown as Rules[number]), rules_set: rules !== null,
  };
}
/**
 * calib_tolerance: how many people a band may sit off the curve for a scope of n; min(tol, n). `units` is the calib_scope_units seam, asked only
 * for a scope key (a calibration group across units); no fixture claim for that widening (2a never passes a scope key).
 */
export function calibTolerance(r: CalibRule, n: number, scopeKey?: unknown, pmPeriod?: unknown, units?: (k: unknown, p: unknown) => number): number {
  if (!n || n <= 0) return 0;
  let tol = r.mode === 'size' ? tbRulesAllow(r.rules, n) : r.mode === 'people' ? r.people : talentMoveAllowance(n, r.pct);
  const u = scopeKey && units ? units(scopeKey, pmPeriod) : 1;
  if (u > 1) {
    const wide = r.mode === 'people' ? r.people * u : Math.max(tol, u);
    tol = Math.max(tol, Math.min(wide, r.cg_cap));
  }
  return Math.min(tol, n);
}
/** calib_tol_size: the headcount the allowance was read at while the rule goes by size, else null. */
export const calibTolSize = (r: CalibRule, n: number): number | null => (n && r.mode === 'size' ? n : null);
/** _calib_over_framework: the bands outside tolerance (gap past the allowance). */
export function calibOverFramework(r: CalibRule, gaps: Readonly<Record<string, number>>, n: number): Record<string, number> {
  const tol = calibTolerance(r, n);
  const out: Record<string, number> = {};
  for (const [b, g] of Object.entries(gaps)) if (Math.abs(g) > tol) out[b] = g;
  return out;
}
const need = (o: Readonly<Record<string, number>>, k: string): number => { if (!has(o, k)) throw new KeyError(k); return o[k]; };
/** pm_calibration_target_gaps: people short of (+) or over (-) the five-band curve. */
export function pmCalibrationTargetGaps(dist: Readonly<Record<string, number>>, target: Readonly<Record<string, number>>): Record<string, number> {
  const total = sumVals(dist);
  const out: Record<string, number> = {};
  for (const b of PM_BAND_ORDER) out[b] = (total ? pyRound((target[b] / 100) * total) : 0) - need(dist, b);
  return out;
}
/** calibration_target_gaps: the same over the three potential bands. */
export function calibrationTargetGaps(dist: Readonly<Record<string, number>>, target: Readonly<Record<string, number>>): Record<string, number> {
  const total = sumVals(dist);
  const out: Record<string, number> = {};
  for (const b of POT_BANDS) out[b] = (total ? pyRound((target[b] / 100) * total) : 0) - need(dist, b);
  return out;
}

// ------------------------------------------------------------------------------------------------------------------ the words
/** _tb_initials: first letter of the first and last word that starts with an ASCII letter ("?" with none), upper case. */
export function tbInitials(name: unknown): string {
  const w = String(name || '').split(/\s+/).filter((x) => /^[A-Za-z]/.test(x));
  if (!w.length) return '?';
  return (w[0][0] + (w.length > 1 ? w[w.length - 1][0] : '')).toUpperCase();
}
const dayWords = (t: number): string => { const u = new Date(t); return `${DAYS[(u.getUTCDay() + 6) % 7]} ${u.getUTCDate()} ${MONTHS[u.getUTCMonth()]}`; };
/** _tb_round_day: a stored UTC time (or an MYT YYYY-MM-DD day) as "Wed 9 Dec"; '' for none or unreadable. */
export function tbRoundDay(rawUtc?: unknown, on?: unknown): string {
  if (on) {
    const d = isoDate(String(on).slice(0, 10));
    return d ? dayWords(Date.UTC(d[0], d[1] - 1, d[2])) : '';
  }
  const t = rawUtc ? parseWhen(rawUtc) : null;
  return t !== null ? dayWords(t + 8 * 3600_000) : '';
}
/** _tb_round_unit_view: one pushed unit as the page shows it. */
export function tbRoundUnitView(x: Obj): Obj {
  return {
    key: x.key, label: x.label, members: [...x.members], state: x.state, forecast: x.forecast_text, actual: x.actual_text, forecast_pct: x.forecast_pct,
    before: x.curve_before_label, after: x.curve_after_label, before_key: x.curve_before || 'normal', after_key: x.curve_after || 'normal', due_on: x.due_on,
    due: x.due_on ? tbRoundDay(null, x.due_on) : '', locked: x.locked_at ? tbRoundDay(x.locked_at) : '', round_ids: [...x.round_ids], people: x.people,
  };
}
/** _tb_round_pat_words. */
export const tbRoundPatWords = (v: Obj): string => `PAT ${v.forecast || 'not entered'} forecast (${v.before || 'Normal'} curve) to ${v.actual || 'not entered'} actual (${v.after || 'Normal'} curve)`;
/** _tb_round_brief: what the Talent Box agent knows of a pushed Round 2 (the BG CEO's own business group). */
export function tbRoundBrief(ov: Obj | null | undefined): string {
  const r2 = ov?.round2;
  if (!pyTruthy(r2)) return '';
  const lines: string[] = [];
  for (const v of r2.units) {
    const st = v.state;
    lines.push(`${v.label}: ${tbRoundPatWords(v)}; ${st === 'open' ? `open, lock by ${v.due}` : st === 'due'
      ? `closed on ${v.due}: Group People finish it, you can read it but not move anyone` : `locked by you on ${v.locked || 'the day'} (round 2 is final)`}`);
  }
  const on = r2.unit;
  const parts = [
    `TALENT BOX ROUND 2: Group People entered the ACTUAL PAT for ${r2.units.length} of your business units and each moved to another performance curve, so they pushed it back to you: the box is open again for those units only, and EVERY placement starts as you locked it (round 1). Round 2's lock REPLACES round 1: it is the result that goes on (the one case where a locked unit opens again). The units: ${lines.join('; ')}.`,
    'THE CALIBRATION BAR has two steps. Calibration round 1 is your earlier box for the unit, exactly as you locked it on the forecast PAT: READ ONLY, nobody can be moved there. Calibration round 2 is the live box you calibrate on the actual curve; above it the PAT bar shows the forecast and actual PAT, the curve before and after and the lock-by day, and has Suggest with AI. You place people on round 2 only.',
    'SUGGEST WITH AI is a BUTTON on the PAT bar (nobody moves until they click Apply all, and every person\'s move is their own to change): it proposes the fewest one-band performance moves that fit the new curve, nearest scores and strongest cases first, marks them on the box ("+n suggested" on a box, "AI: to ME" on a person) and explains them in the chat in fixed words. You never click it or apply it: when they ask for suggestions or how to fit the new curve, point them to the button, and never invent a band, a name or a count of who would move. "Moved" on round 2 counts moves SINCE ROUND 1. In round 2 too a FULL status takes nobody more; where Group People check the talent status ratio, the unit locks only once each ticked status fits its target: say it as "Lock waits for the curve."',
  ];
  if (pyTruthy(on)) {
    if (r2.tab === '1') {
      parts.push(`ON SCREEN NOW: ${on.label}, Calibration round 1, READ ONLY: the box as they locked it on the forecast PAT (${on.before || 'Normal'} curve${r2.r1_day ? `, locked ${r2.r1_day}` : ''}). Do NOT move anyone here; if they want to place people, tell them to open Calibration round 2 on the bar.`);
    } else if (on.state === 'open') {
      parts.push(`ON SCREEN NOW: ${on.label}, Calibration round 2, OPEN: ${tbRoundPatWords(on)}. They lock it with Lock Talent Box under the box (prepare_lock, as for any unit); the lock is final for round 2.`);
    } else if (on.state === 'due') {
      parts.push(`ON SCREEN NOW: ${on.label}, Calibration round 2, CLOSED on ${on.due}: do not move anyone; Group People finish and lock it.`);
    } else {
      parts.push(`ON SCREEN NOW: ${on.label}, Calibration round 2, LOCKED on ${on.locked || 'the day'}: do not move anyone.`);
    }
  } else parts.push('The unit on screen is not one of those: it stays as you locked it (or as it is), outside Round 2.');
  return parts.join('\n\n');
}
/** _tb_round_say: the first line of the Talent Box when a Round 2 was pushed: fixed words, no model. */
export function tbRoundSay(ov: Obj | null | undefined): string {
  const r2 = ov?.round2;
  if (!pyTruthy(r2)) return '';
  const on = r2.unit;
  if (!pyTruthy(on)) {
    const n = r2.units.length;
    return ` Group People updated the PAT for ${n === 1 ? 'one of your business units' : `${n} of your business units`} (${r2.units.map((v: Obj) => v.label).join(', ')}), so Calibration round 2 is open for ${n === 1 ? 'it' : 'them'}: pick it in the box to see the change.`;
  }
  if (on.state === 'locked') return ` Calibration round 2 is locked for ${on.label}: it replaces round 1 (${tbRoundPatWords(on)}).`;
  if (on.state === 'due') return ` Calibration round 2 for ${on.label} closed on ${on.due}: Group People finish it, so the box is read only.`;
  return ` Group People has entered the actual PAT for ${on.label}: ${on.actual || 'not entered'}, against the ${on.forecast || 'not entered'} forecast. That moves it from the ${on.before || 'Normal'} to the ${on.after || 'Normal'} curve. Your placements are as you locked them; I can suggest moves to fit the new curve (the Suggest with AI button on the PAT bar). Lock by ${on.due}.`;
}

// ---------------------------------------------------------------------------------------------------------------- curve blocks
/** _tb_r2_curve_dict: one axis's spread against its expected curve (the overview's own `_curve`). */
export function tbR2CurveDict(r: CalibRule, dist: Obj, target: Obj, order: readonly string[], labels: Obj, label: string, gaps: Obj): Obj {
  const n = sumVals(dist);
  return {
    band_order: [...order], label_names: labels, distribution: dist, target, gaps, total: n, tolerance: calibTolerance(r, n), tol_size: calibTolSize(r, n),
    breaches: n ? calibOverFramework(r, gaps, n) : {}, curve: { label },
  };
}
/** _tb_round_perf_curve: the performance curve block for the Round 1 record, against the FORECAST curve. */
export function tbRoundPerfCurve(r: CalibRule, pd: Obj, key: string, pct: number | null): Obj {
  const dist = has(PM_DIST_CURVES, key) ? PM_DIST_CURVES[key] : PM_DIST_CURVES.normal;
  const n = sumVals(pd);
  const gaps = pmCalibrationTargetGaps(pd, dist);
  const out = {
    band_order: [...PM_BAND_ORDER], label_names: PM_LABEL_NAMES, distribution: pd, target: dist, gaps, total: n, tolerance: calibTolerance(r, n), tol_size: calibTolSize(r, n),
    breaches: n ? calibOverFramework(r, gaps, n) : {}, curve: { label: 'x', pct, entered: pct !== null, scope: 'company' } as Obj,
  };
  if (!has(PM_CURVE_LABELS, key)) throw new KeyError(key);
  out.curve.label = PM_CURVE_LABELS[key];
  return out;
}
/** _tb_r2_as_round1: the admin card's payload as the ROUND 1 RECORD (in place; writes nothing). */
export function tbR2AsRound1(r: CalibRule, payload: Obj, marks: Obj, ru: Obj): void {
  const cells = new Map<string, Obj>();
  for (const c of payload.cells) cells.set(c.key, c);
  const movedIn: [string, Obj][] = [];
  for (const c of payload.cells) for (const p of c.people) movedIn.push([c.key, p]);
  for (const c of payload.cells) c.people = [];
  for (let [key, p] of movedIn) {
    const mk = marks[p.id];
    if (mk && mk.perf && mk.pot && cells.has(tbR2CellKey(mk.perf, mk.pot))) {
      key = tbR2CellKey(mk.perf, mk.pot);
      p = { ...p, perf: mk.perf, pot: mk.pot, category: mk.category || p.category };
    }
    cells.get(key)!.people.push({ ...p, moved: false, up: false, from_cat: '', from_key: '' });
  }
  for (const c of payload.cells) {
    c.n = c.people.length; c.moved = 0;
    c.faces = c.people.slice(0, 4).map((p: Obj) => tbInitials(p.name));
  }
  for (const rw of payload.rows) rw.n = payload.cells.filter((c: Obj) => c.pot === rw.key).reduce((s: number, c: Obj) => s + c.n, 0);
  for (const cl of payload.cols) cl.n = payload.cells.filter((c: Obj) => c.col === cl.key).reduce((s: number, c: Obj) => s + c.n, 0);
  payload.moved_n = 0;
  const pd: Record<string, number> = Object.fromEntries(PM_BAND_ORDER.map((b) => [b, 0]));
  const qd: Record<string, number> = Object.fromEntries(POT_BANDS.map((b) => [b, 0]));
  for (const c of payload.cells) for (const p of c.people) { if (has(pd, p.perf)) pd[p.perf] += 1; if (has(qd, p.pot)) qd[p.pot] += 1; }
  const key = ru.curve_before || 'normal';
  const live = payload.perf_curve?.curve || {};
  if (!has(PM_DIST_CURVES, key) || !has(PM_CURVE_LABELS, key)) throw new KeyError(key);
  const perf = tbR2CurveDict(r, pd, PM_DIST_CURVES[key], PM_BAND_ORDER, PM_LABEL_NAMES, PM_CURVE_LABELS[key], pmCalibrationTargetGaps(pd, PM_DIST_CURVES[key]));
  Object.assign(perf.curve, { pct: ru.forecast_pct, entered: ru.forecast_pct !== null && ru.forecast_pct !== undefined, scope: live.scope ?? null });
  payload.perf_curve = perf;
  payload.pot_curve = tbR2CurveDict(r, qd, CALIBRATION_TARGET, POT_BANDS, Object.fromEntries(POT_BANDS.map((b) => [b, b])), '15-70-15', calibrationTargetGaps(qd, CALIBRATION_TARGET));
  payload.pat = ru.forecast_pct;
}

// ----------------------------------------------------------------------------------------------------------- store and seams
export interface Req { on: boolean; values: Record<string, string>; cache: Map<string, unknown> }
export interface Mark { round_id: number; subject_id: number; perf_band: string | null; pot_band: string | null; category: string | null }
/** Every method is ONE read, whatever the population's size. */
export interface ReadStore {
  /** The people counted in a business group's Round 2 (calibration_population_sql, BG CEO seat out), by company: GROUP BY company. */
  populationCounts(bg: string): Promise<ReadonlyMap<string, number>>;
  /** pm_pbt_achievement of (period, bg) by company (blank companies left out). */
  patByCompany(periodId: number, bg: string): Promise<ReadonlyMap<string, number | null>>;
  roundsOfBg(periodId: number, bg: string): Promise<readonly R2Row[]>;
  anyBgceoRound(periodId: number, bg: string): Promise<boolean>;
  /** Both whole-group sessions (pm_calibration_sessions at the period, calibration_sessions at the cycle) locked at the bgceo tier. */
  wholeLocked(periodId: number, cycleId: number, bg: string): Promise<boolean>;
  /** The companies ('' for none) of the people released (leader, result or talent) in either cycle id. */
  releasedCompanies(periodId: number, cycleId: number, bg: string): Promise<ReadonlySet<string>>;
  roundsById(ids: readonly number[]): Promise<readonly R2Row[]>;
  marksOf(ids: readonly number[]): Promise<readonly Mark[]>;
  joinRows(): Promise<readonly JoinRow[]>;
  /** talent_box_bu_locks companies (Round2Store.buLockCompanies). */
  buLockCompanies(periodId: number, bg: string): Promise<readonly string[]>;
  /** app_settings values by key (the calibration rule's keys). */
  settings(keys: readonly string[]): Promise<Readonly<Record<string, string | null>>>;
  windowRow(cycleId: number, cell: string): Promise<{ opens_at: string | null; closes_at: string | null } | null>;
  cycleOpenByDate(cycleId: number): Promise<boolean>;
}
export interface ReadEnv {
  nowMyt(): string;
  activeCycleId(): number;
  activePmPeriod(): { id: number } | null;
  companyShort(company: string): string | null;
  displayCompany(bg: string, company: string): string;
  assistOn(u: R2User): boolean;
  moduleOn(key: string): boolean;
  quickStartPass(cell: string): boolean;
  windowClosed(cell: string): string | null;
  tierOf(u: R2User): [string, string][];
  /** _talent_box_resolve at the bgceo tier; null = HTTPException. */
  resolve(u: R2User, bg: string): R2Ctx | null;
  /** leader_ability_off(db, u, bg.fit). */
  fitOff(u: R2User): boolean;
  calibScopeUnits(scopeKey: unknown, pmPeriod: unknown): number;
  urlFor(name: string): string;
  currentUser(): R2User | null;
}
export const CALIB_KEYS = ['calib_tol_mode', 'calib_tol_people', 'calib_cg_cap', 'calib_tol_rules', 'calib_dev_pct', 'calib_lock_strict'] as const;
export async function loadCalibRule(store: ReadStore): Promise<CalibRule> {
  const s = await store.settings(CALIB_KEYS);
  return getCalibRule((k) => s[k] ?? null);
}
/** The model's ports, filled from one read of the joins; a port a read-model entry point does not use throws. */
function portsOf(env: ReadEnv, joins: readonly JoinRow[], rounds: Readonly<Record<number, readonly R2Row[]>> = {}): R2Ports {
  const no = (n: string) => (): never => { throw new Error(`port ${n} not loaded`); };
  return {
    nowMyt: () => env.nowMyt(), joinRows: () => joins, rounds: (pid: number) => rounds[pid] ?? no('rounds')(), activeCycleId: () => env.activeCycleId(),
    companyShort: (c: string) => env.companyShort(c), displayCompany: (b: string, c: string) => env.displayCompany(b, c),
  } as unknown as R2Ports;
}

// ------------------------------------------------------------------------------------------------------------ the population
/** The rows `calibration_population_sql` reads, from the live (is_active=1) cycle and the roles. */
export interface PopulationFacts {
  minJobGrade: number | null; hasCycle: boolean;
  exclusions: readonly { business_group: string | null; company: string | null; department: string | null }[];
  offline: ReadonlySet<number | string>; added: ReadonlySet<number | string>; removed: ReadonlySet<number | string>;
  roleOpens: ReadonlySet<number>; fullRole: number | null; basicRole: number | null; serviceSwitchOn: boolean; todayMyt: string;
}
const spaceTrim = (s: string): string => s.replace(/^ +| +$/g, '');
/** _grade_num_sql: a stored number, or digit-only text; anything else is NULL. */
const gradeNum = (g: unknown): number | null => (typeof g === 'number' ? g : typeof g === 'string' && g !== '' && /^[0-9]+$/.test(g) ? Number.parseInt(g, 10) : null);
const sqlEq = (a: unknown, b: unknown): boolean => a !== null && a !== undefined && b !== null && b !== undefined && a === b;
/** min_grade_sql: no minimum set (or no live cycle) lets everyone in; a letter grade or a blank is below any minimum (COALESCE(.. >= min, 0)). */
export const gradeAtLeast = (jobGrade: unknown, f: Pick<PopulationFacts, 'hasCycle' | 'minJobGrade'>): boolean => {
  if (f.hasCycle && f.minJobGrade !== null) { const g = gradeNum(jobGrade); if (!(g !== null && g >= f.minJobGrade)) return false; }
  return true;
};
/** calibration_population_sql + bgceo_box_sql for one users row: every condition of the predicate, in SQL's terms. */
export function inPopulation(u: Obj, f: PopulationFacts, opts: { bgceoBox?: boolean } = {}): boolean {
  if (u.is_demo !== 0 && u.is_demo !== undefined && u.is_demo !== null) { if (u.is_demo !== 0) return false; }
  if (u.is_demo === null) return false; // NULL = 0 is NULL, not true
  if (u.left_at !== null && u.left_at !== undefined) return false;
  if (spaceTrim(String(u.job_grade ?? '')).toUpperCase() === 'H') return false; // no360_sql
  if (!gradeAtLeast(u.job_grade, f)) return false; // min_grade_sql
  const dept = spaceTrim(String(u.department ?? ''));
  if (f.exclusions.some((x) => sqlEq(x.business_group, u.business_group) && sqlEq(x.company, u.company) && (x.department === '' || x.department === dept))) return false; // unit_out_sql
  if (f.offline.has(u.id)) return false; // offline_part_sql
  if (!f.added.has(u.id)) {
    if (f.removed.has(u.id)) return false;
    let opens: boolean;
    if (u.user_role_id !== null && u.user_role_id !== undefined) opens = f.roleOpens.has(u.user_role_id);
    else {
      const cd = u.confirmation_date;
      const confirmed = (cd !== null && cd !== undefined && spaceTrim(String(cd)) !== '' && String(cd).slice(0, 10) <= f.todayMyt)
        || ((u.years_of_service ?? 0) > 1 && f.serviceSwitchOn);
      const role = confirmed ? f.fullRole : f.basicRole;
      opens = role !== null && f.roleOpens.has(role);
    }
    if (!opens) return false;
  }
  if (opts.bgceoBox === false) return true; // the PM population of a HOD's team (pm_calibration_population_sql) has no BG CEO clause
  return !(u.bgceo_bg !== null && u.bgceo_bg !== undefined && u.bgceo_bg !== '' && u.bgceo_bg === u.business_group); // bgceo_box_sql
}

type TableRows = readonly Obj[];
/** The raw tables `populationFacts` reads (a store supplies rows only; the rules are here). */
export interface PopulationTables {
  cycles: TableRows; cycle_exclusions: TableRows; offline_results: TableRows; cycle_participants: TableRows;
  user_roles: TableRows; user_role_modules: TableRows; app_settings: TableRows;
}
/** The facts of the live (is_active=1, lowest id) cycle, the roles and the switches, from raw rows. `nowMs` is the clock (today in MYT). */
export function populationFacts(t: PopulationTables, nowMs: number = Date.now(), modules: readonly string[] = UROLE_REVIEW_MODULES): PopulationFacts {
  const act = [...t.cycles].filter((c) => c.is_active === 1).sort((a, b) => a.id - b.id)[0];
  const roleModules = new Map<number, Set<string>>();
  for (const m of t.user_role_modules) { if (!roleModules.has(m.role_id)) roleModules.set(m.role_id, new Set()); roleModules.get(m.role_id)!.add(m.module); }
  const opens = new Set<number>([...roleModules].filter(([, ms]) => modules.some((x) => ms.has(x))).map(([id]) => id));
  const firstOf = (b: string): number | null => [...t.user_roles].filter((r) => r.builtin === b).sort((x, y) => x.id - y.id)[0]?.id ?? null;
  const cp = (mode: string): Set<number | string> => new Set(t.cycle_participants.filter((r) => act && r.cycle_id === act.id && r.mode === mode).map((r) => r.subject_id));
  return {
    minJobGrade: act ? act.min_job_grade ?? null : null, hasCycle: !!act, exclusions: act ? t.cycle_exclusions.filter((x) => x.cycle_id === act.id) as never : [],
    offline: new Set(t.offline_results.filter((r) => act && r.cycle_id === act.id && r.scope === 'pmtm' && r.status === 'current').map((r) => r.subject_id)),
    added: cp('add'), removed: cp('remove'), roleOpens: opens, fullRole: firstOf('full'), basicRole: firstOf('basic'),
    serviceSwitchOn: t.app_settings.some((s) => s.key === UROLE_SERVICE_KEY && s.value === '1'), todayMyt: new Date(nowMs + 8 * 3600_000).toISOString().slice(0, 10),
  };
}
/** The outer filter of `_tb_rounds_for_bg`'s count read (`business_group=? AND role!='admin' AND company!=''`) over the users, per company. */
export function populationCountsFrom(users: readonly Obj[], f: PopulationFacts, bg: string): Map<string, number> {
  const n = new Map<string, number>();
  for (const u of users) {
    if (u.business_group !== bg || u.role === 'admin' || !(u.company ?? '') || !inPopulation(u, f)) continue;
    n.set(u.company, (n.get(u.company) ?? 0) + 1);
  }
  return n;
}

// ----------------------------------------------------------------------------------------------------------- the rounds view
/** _tb_rounds_for_bg: {units, counts, hold} for one business group, in a few batched reads. */
export async function tbRoundsForBg(store: ReadStore, env: ReadEnv, periodId: number, bg: string): Promise<Obj> {
  const countsOf = await store.populationCounts(bg);
  const cid = env.activeCycleId();
  const pat = await store.patByCompany(periodId, bg);
  const rounds = new Map<string, R2Row>();
  for (const r of await store.roundsOfBg(periodId, bg)) rounds.set(r.company, r);
  const locks = new Set(await store.buLockCompanies(periodId, bg));
  const whole = await store.wholeLocked(periodId, cid, bg);
  const relCos = await store.releasedCompanies(periodId, cid, bg);
  const p = portsOf(env, await store.joinRows());
  const units: Obj[] = [];
  const seen = new Set<string>();
  for (const co of [...countsOf.keys()].sort()) {
    const grp = roundGroup(p, cid || periodId, bg, co);
    if (seen.has(grp.lead)) continue;
    seen.add(grp.lead);
    const ms = grp.members;
    const rs = ms.filter((m) => rounds.has(m)).map((m) => rounds.get(m)!);
    const r0 = rs.length && rs.length === ms.length ? rs[0] : null;
    const st = roundState(p, r0);
    const fig = <K extends keyof R2Row>(k: K): R2Row[K] | null => (r0 ? r0[k] : null);
    const due = fig('due_at');
    const patPct = pat.has(grp.follow) ? pat.get(grp.follow)! : null;
    units.push({
      key: grp.lead, label: roundLabel(p, bg, grp.lead), members: ms, company: grp.follow, state: st, mode: fig('mode'), round_ids: rs.map((r) => r.id),
      pat_pct: patPct, forecast_pct: fig('forecast_pct'), actual_pct: fig('actual_pct'),
      forecast_text: roundPctWords(r0 ? r0.forecast_pct : patPct), actual_text: r0 && r0.actual_pct !== null ? roundPctWords(r0.actual_pct) : '',
      curve_before: fig('curve_before'), curve_after: fig('curve_after'),
      curve_before_label: PAT_CURVE_SHORT[fig('curve_before') || ''] ?? '', curve_after_label: PAT_CURVE_SHORT[fig('curve_after') || ''] ?? '',
      shifted: !!(r0 && r0.actual_pct !== null && (r0.curve_before || 'normal') !== (r0.curve_after || 'normal')),
      bg_locked: whole || ms.every((m) => locks.has(m)), released: ms.some((m) => relCos.has(m)),
      due_at: due, due_on: due ? String(myt(due) || '').slice(0, 10) : '', due_text: due ? lateDisp(due).split(',')[0] : '',
      opened_at: fig('opened_at'), remark: fig('remark'), actual_remark: fig('actual_remark'), cleared_bg_lock: !!fig('cleared_bg_lock'),
      emailed_at: fig('emailed_at'), reminded_at: fig('reminded_at'), locked_at: fig('locked_at'),
      people: ms.reduce((s, m) => s + (countsOf.get(m) ?? 0), 0),
    });
  }
  const counts: Record<string, number> = {};
  for (const x of units) counts[x.state] = (counts[x.state] ?? 0) + 1;
  return { units, counts, hold: units.filter((x) => ['waiting', 'open', 'due'].includes(x.state)).map((x) => x.label) };
}
/** _tb_round_open_pushed: the units pushed to the BG CEO and open (before the lock-by day), by company. */
export async function tbRoundOpenPushed(store: ReadStore, env: ReadEnv, periodId: number, bg: string): Promise<Record<string, Obj>> {
  const rows = await store.roundsOfBg(periodId, bg);
  const p = portsOf(env, [], { [periodId]: rows });
  const out: Record<string, Obj> = {};
  for (const [c, r] of Object.entries(roundOpenUnits(p, periodId, bg))) if (r.mode === 'bgceo' && r.state === 'open') out[c] = r;
  return out;
}
/** int(raw): a whole number or a numeric string; anything else is OneHR's ValueError. */
function pyInt(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.trunc(raw);
  if (typeof raw === 'string' && /^\s*[+-]?\d+\s*$/.test(raw)) return Number.parseInt(raw, 10);
  throw new ValueError('invalid literal for int()');
}
/** _tb_round1_view: the Round 1 record of these rounds, read only: {round id: {round, marks: {subject id: {perf, pot, category}}}}. */
export async function tbRound1View(store: ReadStore, roundIds: readonly unknown[] | null | undefined): Promise<Record<number, { round: R2Row; marks: Record<number, Obj> }>> {
  const ids = (roundIds || []).map(pyInt);
  if (!ids.length) return {};
  const out: Record<number, { round: R2Row; marks: Record<number, Obj> }> = {};
  for (const r of await store.roundsById(ids)) out[r.id] = { round: { ...r }, marks: {} };
  for (const m of await store.marksOf(ids)) if (out[m.round_id]) out[m.round_id].marks[m.subject_id] = { perf: m.perf_band, pot: m.pot_band, category: m.category };
  return out;
}
/** _tb_round_pushed: the units Group People pushed to the BG CEO (mode 'bgceo'), whatever has become of them. Cached per request. */
export async function tbRoundPushed(store: ReadStore, env: ReadEnv, req: Req | null, pid: number | null | undefined, bg: string | null | undefined): Promise<Obj[]> {
  if (!(pid && bg)) return [];
  const cache = req && req.on ? req.cache : new Map<string, unknown>();
  const ck = `_tb_pushed|${pid}|${bg}`;
  if (cache.has(ck)) return cache.get(ck) as Obj[];
  let out: Obj[] = [];
  if (await store.anyBgceoRound(pid, bg)) out = (await tbRoundsForBg(store, env, pid, bg)).units.filter((x: Obj) => x.mode === 'bgceo' && TB_ROUND_STATES_SHOWN.includes(x.state));
  cache.set(ck, out);
  return out;
}
/** _tb_round_bg_view: the BG CEO's Round 2 facts for the box, or null (no pushed unit of their business group, or not their seat). */
export async function tbRoundBgView(store: ReadStore, env: ReadEnv, req: Req | null, u: R2User, ctx: R2Ctx, unitCo: string): Promise<Obj | null> {
  const bg = ctx.business_group, pid = ctx.period!.id;
  if (!isBgceoOf(u, bg)) return null;
  const pushed = await tbRoundPushed(store, env, req, pid, bg);
  if (!pushed.length) return null;
  const views = pushed.map(tbRoundUnitView);
  const on = views.find((v) => unitCo && (unitCo === v.key || v.members.includes(unitCo))) ?? null;
  const marks: Record<number, Obj> = {};
  let r1Day = '';
  if (on && on.round_ids.length) {
    for (const rec of Object.values(await tbRound1View(store, on.round_ids))) {
      Object.assign(marks, rec.marks);
      r1Day = r1Day || tbRoundDay(rec.round.r1_taken_at);
    }
  }
  const want1 = !!req && req.on && strip(req.values.rtab) === '1';
  const opens = views.filter((v) => v.state === 'open');
  const fitOff = env.fitOff(u);
  const dues = opens.map((v) => v.due_on).filter((d) => d);
  return {
    units: views, unit: on, tab: want1 && on && Object.keys(marks).length ? '1' : '2', open_n: opens.length, due_n: views.filter((v) => v.state === 'due').length,
    locked_n: views.filter((v) => v.state === 'locked').length, all_locked: views.every((v) => v.state === 'locked'),
    lock_by: dues.length ? dues.reduce((a, b) => (a < b ? a : b)) : '', can_suggest: !!(on && on.state === 'open' && !fitOff),
    readonly: !!(on && ['due', 'locked'].includes(on.state)), r1_day: r1Day, bg, suggest_url: env.urlFor('tb_round_suggest'), apply_url: env.urlFor('tb_round_apply'), _marks: marks,
  };
}
/** _tb_round_steps: the Calibration bar's round steps for the BG CEO's Talent Box on screen, or null. */
export async function tbRoundSteps(store: ReadStore, env: ReadEnv, req: Req | null, u: R2User): Promise<Obj | null> {
  const sc = await journeyTalentBoxScope(store, env, req, u);
  if (!sc || sc[0] !== 'bgceo') return null;
  const r2 = await tbRoundBgView(store, env, req, u, sc[2], await journeyTalentBoxCompany(store, env, req));
  if (!r2) return null;
  return { tab: r2.tab, r2_done: r2.all_locked, has_r1: !!(r2.unit && Object.keys(r2._marks).length), open_n: r2.open_n, lock_by: r2.lock_by ? tbRoundDay(null, r2.lock_by) : '' };
}

// ---------------------------------------------------------------------------------------------------------------- the window
/** window_state: 'not_open' | 'open' | 'closed' for one cell of a cycle (the active one by default); an undated part of an open_by_date cycle is not open. */
export async function windowState(store: ReadStore, env: ReadEnv, cell: string, cycleId?: number | null, now?: string | null): Promise<'not_open' | 'open' | 'closed'> {
  const cid = cycleId || env.activeCycleId();
  const row = cid ? await store.windowRow(cid, cell) : null;
  const opens = row ? row.opens_at || null : null, closes = row ? row.closes_at || null : null;
  const n = parseWhen(now || env.nowMyt()) as number;
  const o = parseWhen(opens), c = parseWhen(closes);
  if (o !== null && n < o) return 'not_open';
  if (c !== null && n > c) return 'closed';
  if (o === null && (await cycleOpensByDate(store, env, cycleId))) return 'not_open';
  return 'open';
}
/** cycle_opens_by_date: each part of the cycle opens on its start date, and an undated part isn't open. */
export async function cycleOpensByDate(store: ReadStore, env: ReadEnv, cycleId?: number | null): Promise<boolean> {
  const cid = cycleId || env.activeCycleId();
  return cid ? store.cycleOpenByDate(cid) : false;
}

// ------------------------------------------------------------------------------------------------------------------- the scope
export type Scope = ['bgceo', { bg: string }, R2Ctx];
/** _tb_hidden_msg: the sentence while the Talent Box is not open yet for a BG CEO, else null. */
export async function tbHiddenMsg(store: ReadStore, env: ReadEnv, u: R2User | null): Promise<string | null> {
  if (!u || (u.role === 'admin' && !u.admin_bg)) return null;
  if ((await windowState(store, env, 'tb_bgceo')) !== 'not_open') return null;
  if (env.quickStartPass('tb_bgceo')) return null;
  return env.windowClosed('tb_bgceo') || "The Talent Box isn't open yet.";
}
/** _jtb_scope_raw: ('bgceo', {bg}, ctx) for the BG CEO's Talent Box (the page's own resolver); cached per request. */
async function jtbScopeRaw(env: ReadEnv, req: Req, u: R2User | null, fresh: boolean): Promise<Scope | null> {
  if (!u) return null;
  const ck = `_jtb_${u.id}`;
  if (!fresh && req.cache.has(ck)) return req.cache.get(ck) as Scope | null;
  let out: Scope | null = null;
  if (env.assistOn(u) && env.moduleOn('tm') && pyTruthy(env.activePmPeriod())) {
    for (const [tier, key] of env.tierOf(u)) {
      if (tier !== 'bgceo') continue;
      const ctx = env.resolve(u, key);
      if (ctx && pyTruthy(ctx.population)) { out = ['bgceo', { bg: key }, ctx]; break; }
    }
  }
  req.cache.set(ck, out);
  return out;
}
/** _journey_talent_box_scope: the scope, or null while that box has not opened for a BG CEO (`exists` skips the hidden check). */
export async function journeyTalentBoxScope(store: ReadStore, env: ReadEnv, req: Req | null, u: R2User | null, fresh = false, exists = false): Promise<Scope | null> {
  const sc = await jtbScopeRaw(env, req ?? { on: false, values: {}, cache: new Map() }, u, fresh);
  if (sc && !exists && (await tbHiddenMsg(store, env, u))) return null;
  return sc;
}
/** _tb_unit_key: the Talent Box unit a business unit belongs to (the lead of the units calibrated together with it). */
export function tbUnitKey(p: Pick<R2Ports, 'joinRows' | 'displayCompany'>, ctx: R2Ctx, company: string | null | undefined): string {
  if (!company) return company || '';
  const j = calibJoin(p, ctx.cycle_id || ctx.period!.id, ctx.business_group, company);
  return j ? j.lead : company;
}
/** _tb_companies: the business units of a Talent Box scope, in the box's order (a joined unit is one, under its lead). */
export function tbCompanies(p: Pick<R2Ports, 'joinRows' | 'displayCompany'>, ctx: R2Ctx): string[] {
  return [...new Set(ctx.population.filter((x) => x.company).map((x) => tbUnitKey(p, ctx, x.company)))].sort();
}
/** _tb_pick_company: `want` when it is one of the BG CEO's business units, else the first one still to lock (or the first). */
export async function tbPickCompany(store: ReadStore, env: ReadEnv, req: Req | null, want: string): Promise<string> {
  const sc = req && req.on ? await journeyTalentBoxScope(store, env, req, env.currentUser()) : null;
  if (!sc) return want;
  const ctx = sc[2];
  const cos = tbCompanies(portsOf(env, await store.joinRows()), ctx);
  if (cos.includes(want)) return want;
  const cache = req!.cache;
  if (!cache.has('_tb_default_co')) {
    const bul = new Set(await store.buLockCompanies(ctx.period!.id, ctx.business_group));
    const whole = !!(ctx.pm_session && ctx.pm_session.locked_at) && !!(ctx.pot_session && ctx.pot_session.locked_at);
    cache.set('_tb_default_co', (whole ? null : cos.find((c) => !bul.has(c)) ?? null) || (cos.length ? cos[0] : ''));
  }
  return cache.get('_tb_default_co') as string;
}
/** _journey_talent_box_company: the business unit on the chat's Talent Box (the one picked or the agent switched to, else the first to lock). */
export async function journeyTalentBoxCompany(store: ReadStore, env: ReadEnv, req: Req | null): Promise<string> {
  if (!req || !req.on) return '';
  const ov = req.cache.get('_tb_company');
  return tbPickCompany(store, env, req, ov !== undefined && ov !== null ? (ov as string) : strip(req.values.company));
}
