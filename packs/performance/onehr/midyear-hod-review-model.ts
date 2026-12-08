/**
 * Mid-Year slice 3: the HOD's Department Review (OneHR at cc994df2, app.py). Pure: the caller hands in the world (people,
 * calibration sessions, saved rows, Talent Box locks) read in one batched pass, plus the window / late-pass answers.
 * Held to `scripts/onehr-parity/fixtures/midyear-3-cc994df2.json` (OneHR's own code on synthetic rows).
 *
 * Rules (Chris's words in OneHR's comments):
 *   - A calibrator holds no HOD role (2026-10-30: "If a person is marked as calibrator, then this role will supersede HOD
 *     role"): a BU CEO seat, a BU calibration group, a BG CEO seat or a Group Chief group means no Department Review, in
 *     every cycle type. Grade H is the exception: only a CEO seat takes it away (core-seats.ts `gradeHHodHasRole`; no
 *     Grade H reader is in this slice). The seat read itself is core-seats.ts `seatKinds`: `holdersFromSeats` feeds it in.
 *   - The BU CEO never waits on a department (2026-09-30); `hodReviewsOpen` is information only.
 *   - Closed: outside the HOD's own window (a late pass is THAT HOD's alone, 2026-11-07), and, whatever pass there is,
 *     once a higher tier has locked (BU CEO, a calibrator, or the BG CEO on the Talent Box: "BGCEO decision is the final").
 *   - A band change needs the HOD's remark (2026-09-30: "When the band changes"); over 300 words refused (1,000 characters
 *     for a BU CEO / calibration group's calibrator), never trimmed.
 *   - Each person is saved once (2026-10-06); a late pass reopens each saved person until they submit (20 Nov 2026).
 *   - Nobody left with no final result: the HOD bands them before the submit (2026-09-30, "he chose to block").
 *   - Order: no final result first, then still to review, then decided (2026-09-30).
 *   - After a submit the agent ASKS whether to go on to the other part, never moves on its own (2026-10-01).
 */
import { seatKinds, type SeatWorld } from './core-seats';

export type Axis = 'pm' | 'pot';
export type HodStage = 'calibration' | 'calibration_pot';
export type HodUser = {
  id: number; full_name: string | null; business_group: string | null; company: string | null; role: string | null;
  hod_id: number | null;
  /** In the performance calibration population this period (OneHR pm_calibration_population_sql). */
  in_pm: number;
  /** In the calibration population (OneHR calibration_population_sql). */
  in_pop: number;
};
export type HodSession = {
  id: number; axis: Axis; tier: string; scope_key: string; cycle_id: number; business_group: string | null;
  locked_at: string | null;
};
export type HodAdjustment = { axis: Axis; session_id: number; subject_id: number; gp_set?: number | null };
export type TbLock = { period_id?: number | null; cycle_id?: number | null; business_group: string; company: string; locked_at: string };
export type OverviewRow = { id: number; adjusted?: unknown; is_self?: unknown; super_override?: unknown };
export type OverviewData = { rows?: OverviewRow[]; locked?: unknown; closed?: unknown; unassigned?: unknown; review?: unknown };
export type ReviewRow = { id: number; name?: string; current_band?: string | null; band_default?: unknown;
  is_self?: unknown; super_override?: unknown; default_band?: string | null };
export type ApplyCall = { axis: 'pm'; tier: 'hod'; pid: number; band: string; text: string | null }
  | { axis: 'pot'; pid: number; band: string; text: string | null };

export type HodWorld = {
  /** CEO seat holders and calibration seat holders (OneHR _hod_seat_kinds; `holdersFromSeats`). */
  ceo: readonly number[]; cal: readonly number[];
  users: readonly HodUser[]; sessions: readonly HodSession[]; adjustments: readonly HodAdjustment[];
  tbLocks: readonly TbLock[];
  /** [business group, unit] whose Talent Box Round 2 is open and not locked (_tb_round_unit_open). */
  roundOpen: readonly (readonly [string, string])[];
  /** BU-level scope keys by person id: one per calibrator ('grp:<id>'), else their unit (bu_scope_keys). */
  scopeKeys: Readonly<Record<string, readonly string[]>>;
  groups: Readonly<Record<string, { name: string; units: readonly string[] }>>;
  pid: number | null; cid: number | null; modulesOn: readonly string[];
  /** The window's closing sentence for a cell, or null; `scope` = the late-pass scope asked (null = any pass). */
  windowClosed: (cell: string, scope: readonly string[] | null) => string | null;
  /** Whether the signed-in person holds an open late pass for the cell in the scope (null = any). */
  latePass: (cell: string, scope: readonly string[] | null) => boolean;
  /** The Department Review's own summary per part (OneHR _journey_team_overview "summary"'s data), absent = none. */
  overview: Readonly<Partial<Record<HodStage, OverviewData>>>;
  liveStages: readonly string[];
  viewTier: string | null;
  reports: readonly { id: number; name: string }[];
  rows: Readonly<Record<string, ReviewRow>>;
  /** The one band writer (_pm_calib_apply / _pot_calib_apply): its refusal, or null. */
  apply: (call: ApplyCall) => string | null;
  unitLabel?: (bg: string, company: string) => string;
  bgLabel?: (bg: string) => string;
};

export const BU_GROUP_PREFIX = 'grp:';
export const HOD_REMARK_MSG = 'Add your remark — why this band? Your BU CEO reads it.';
export const CALIB_REMARK_MAX_CHARS = 1000;
export const REVIEW_REMARK_MAX_WORDS = 300;
export const HOD_NO_RESET_MSG = "A department review saves each person once, so it can't be cleared.";
export const POT_DEFAULT_BAND = 'Low';
export const TALENT_POTENTIAL_ORDER = ['Low', 'Mid', 'High'] as const;
export const PM_BAND_ORDER = ['UA', 'BE', 'ME', 'AE', 'OU'] as const;
export const POT_BANDS = ['Low', 'Mid', 'High'] as const;
// _THIS_REMARK_RE (app.py 103183)
const THIS_REMARK_RE = /\b(?:this|that|the|my|same|saved|approved|refined|new|current)\s+(?:remark|wording|note|draft|justification)\b|\bremark\s+as\s+(?:it\s+is|saved)\b/i;

/** Python truthiness: None, False, 0, '', [] and {} are false. */
export function truthy(v: unknown): boolean {
  if (Array.isArray(v)) return v.length > 0;
  if (v !== null && typeof v === 'object') return Object.keys(v).length > 0;
  return Boolean(v);
}
const cellOf = (axis: Axis) => (axis === 'pm' ? 'pm_hod' : 'pot_hod');
const strCmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const label = (w: HodWorld) => ({ unit: w.unitLabel ?? ((_bg: string, co: string) => co), bg: w.bgLabel ?? ((bg: string) => bg) });
const notAdmin = (u: HodUser) => u.role !== null && u.role !== 'admin';

/** core-seats.ts `seatKinds` as this model's holders: the slice A seat read, not a second copy of it. */
export function holdersFromSeats(sw: SeatWorld, idOf: (id: string) => number = Number): { ceo: number[]; cal: number[] } {
  const k = seatKinds(sw);
  return { ceo: [...k.ceo].map(idOf), cal: [...k.calibrator].map(idOf) };
}

// ---- who has a Department Review ----------------------------------------------------------------------------------

/** _hod_review_holders (app.py 13287): both seat kinds take the normal review's HOD role away. */
export function reviewHolders(w: HodWorld): Set<number> {
  return new Set([...w.ceo, ...w.cal]);
}
/** hod_has_role (13300); equals core-seats.ts `hodHasRole` on the same seats. */
export function reviewHodHasRole(w: HodWorld, hodId: number | null): boolean {
  return Boolean(hodId) && !reviewHolders(w).has(hodId as number);
}
/** _hod_ids_with_review (13322). */
export function hodIdsWithReview(w: HodWorld, ids: readonly (number | null)[]): number[] {
  const held = reviewHolders(w);
  return ids.filter((i): i is number => Boolean(i) && !held.has(i as number));
}
/** _hod_review_skip_sql (13258): true = everyone of this HOD's department is left out (OneHR appends " AND 0"). */
export function hodReviewSkipsEveryone(w: HodWorld, hodId: number | null): boolean {
  return Boolean(hodId) && reviewHolders(w).has(hodId as number);
}

const inPop = (u: HodUser, axis: Axis, cycleId: number | null) => (axis === 'pm' ? u.in_pm === 1 && cycleId !== null : u.in_pop === 1);
const lockedSession = (w: HodWorld, axis: Axis, cycleId: number | null, tier: string, key: string) =>
  w.sessions.find((s) => s.axis === axis && s.cycle_id === cycleId && s.tier === tier && s.scope_key === key && s.locked_at !== null);

/** _hod_reviews_open (16945): [hod id, name] of the unit's departments whose review isn't submitted. Information only. */
export function hodReviewsOpen(w: HodWorld, cycleId: number | null, bg: string | null, company: string | null, axis: Axis): [number, string][] {
  if (!(cycleId && bg && company)) return [];
  const hods: number[] = [];
  for (const u of [...w.users].sort((a, b) => a.id - b.id)) {
    if (u.business_group === bg && u.company === company && notAdmin(u) && u.hod_id !== null && inPop(u, axis, cycleId)
      && !hods.includes(u.hod_id)) hods.push(u.hod_id);
  }
  const keep = new Set(hodIdsWithReview(w, hods));
  const out: [number, string][] = [];
  for (const h of hods) {
    if (!keep.has(h) || lockedSession(w, axis, cycleId, 'hod', String(h))) continue;
    const name = w.users.find((u) => u.id === h)?.full_name;
    out.push([h, name ?? `#${h}`]);
  }
  return out;
}

export type AxesEntry = { pm: boolean | null; pot: boolean | null };
const HOD_REVIEW_AXES: readonly (readonly [Axis, string])[] = [['pm', 'pm'], ['pot', 'calibration']];

/** hod_review_axes (32831): per HOD with someone in their review, per part null (doesn't apply) or submitted. One pass. */
export function hodReviewAxes(w: HodWorld, hodIds: readonly (number | null)[]): Map<number, AxesEntry> {
  const ids = hodIdsWithReview(w, [...new Set(hodIds.filter((i): i is number => Boolean(i)).map((i) => Math.trunc(i)))].sort((a, b) => a - b));
  const out = new Map<number, AxesEntry>();
  if (!ids.length) return out;
  const idSet = new Set(ids);
  const keys = new Set(ids.map(String));
  const mine = w.users.filter((u) => u.hod_id !== null && idSet.has(u.hod_id) && notAdmin(u));
  const has = new Set(mine.filter((u) => u.in_pop === 1).map((u) => u.hod_id as number));
  for (const h of has) out.set(h, { pm: null, pot: null });
  for (const [axis, module] of HOD_REVIEW_AXES) {
    const cyc = axis === 'pm' ? w.pid : w.cid;
    if (!(cyc && w.modulesOn.includes(module))) continue;
    const scored = axis === 'pm' ? new Set(mine.filter((u) => u.in_pm === 1).map((u) => u.hod_id as number)) : null;
    const locked = new Set(w.sessions.filter((s) => s.axis === axis && s.cycle_id === cyc && s.tier === 'hod' && s.locked_at !== null
      && keys.has(s.scope_key)).map((s) => s.scope_key));
    for (const h of has) if (scored === null || scored.has(h)) out.get(h)![axis] = locked.has(String(h));
  }
  return new Map([...out].sort((a, b) => a[0] - b[0]));
}

/** hod_review_submitted (32876): every part that applies is submitted (none applies = true). */
export function hodReviewSubmitted(axes: Partial<AxesEntry> | null | undefined): boolean {
  return Object.values(axes ?? {}).filter((v) => v !== null && v !== undefined).every(Boolean);
}

// ---- closed ---------------------------------------------------------------------------------------------------------

export type HigherLock = { kind: 'buceo' | 'calibrator' | 'bgceo'; unit: string; at: string | null; msg: string };
type PopPerson = { id: number; business_group: string | null; company: string | null };

/** _hod_review_closed (17412): why this department's review is closed, or null. The HOD's window first (only a pass of
 * `hodId`'s opens it; no hodId = a page read, any pass), skipped for Group People's Set; then the locks above, which a
 * pass never lifts. */
export function hodReviewClosed(w: HodWorld, axis: Axis, cycleId: number | null, population: readonly PopPerson[],
  hodId: number | null = null, skipWindow = false): string | null {
  const msg = skipWindow ? null : w.windowClosed(cellOf(axis), hodId ? [String(Math.trunc(hodId))] : null);
  if (msg) return msg;
  return hodHigherLockInfo(w, axis, cycleId, population)?.msg ?? null;
}

/** _hod_higher_lock_info (17434): what closes the review from above. */
export function hodHigherLockInfo(w: HodWorld, axis: Axis, cycleId: number | null, population: readonly PopPerson[]): HigherLock | null {
  if (!cycleId) return null;
  const L = label(w);
  const seen = new Map<string, [string, string, string]>();
  for (const p of population) {
    if (!p.company) continue;
    for (const k of w.scopeKeys[String(p.id)] ?? [p.company ?? '']) {
      const t: [string, string, string] = [p.business_group ?? '', p.company ?? '', k];
      seen.set(JSON.stringify(t), t);
    }
  }
  const triples = [...seen.values()].sort((a, b) => strCmp(a[0], b[0]) || strCmp(a[1], b[1]) || strCmp(a[2], b[2]));
  for (const [bg, co, key] of triples) {
    if (!co) continue;
    const lk = w.sessions.find((s) => s.axis === axis && s.cycle_id === cycleId && s.tier === 'buceo' && s.scope_key === key
      && (s.business_group === bg || s.business_group === null || s.business_group === '') && s.locked_at !== null);
    if (lk) {
      if (key !== co) {
        const g = w.groups[key.slice(BU_GROUP_PREFIX.length)];
        const unit = g ? g.name : co;
        return { kind: 'calibrator', unit, at: lk.locked_at, msg: `${unit} is locked by a calibrator, so the department review is closed.` };
      }
      return { kind: 'buceo', unit: co, at: lk.locked_at, msg: `${co} is locked by its BU CEO, so the department review is closed.` };
    }
  }
  const pairs = new Map<string, [string, string]>();
  for (const p of population) {
    const t: [string, string] = [p.business_group ?? '', p.company ?? ''];
    pairs.set(JSON.stringify(t), t);
  }
  for (const [bg, co] of [...pairs.values()].sort((a, b) => strCmp(a[0], b[0]) || strCmp(a[1], b[1]))) {
    const msg = bgClosed(w, axis, cycleId, bg, co, 'hod');
    if (msg) return { kind: 'bgceo', msg, unit: co ? L.unit(bg, co) : L.bg(bg), at: bgLockAt(w, cycleId, bg, co, axis) };
  }
  return null;
}

const tbLockRows = (w: HodWorld, cycleId: number, bg: string, company: string) =>
  w.tbLocks.filter((t) => (t.period_id === cycleId || t.cycle_id === cycleId) && t.business_group === bg && t.company === company);

/** _bg_closed (17500): why a unit is closed below its BG CEO, or null ("their decision is final"). */
export function bgClosed(w: HodWorld, axis: Axis | 'both', cycleId: number | null, bg: string, company: string,
  who: 'buceo' | 'hod' = 'buceo'): string | null {
  if (!cycleId || !bg) return null;
  if (company && company.startsWith(BU_GROUP_PREFIX)) {
    const g = w.groups[company.slice(BU_GROUP_PREFIX.length)];
    if (!g) return null;
    const msgs = g.units.map((c) => bgClosed(w, axis, cycleId, bg, c, who));
    return msgs.length && msgs.every(Boolean) ? msgs[0] : null;
  }
  let hit = Boolean(company) && tbLockRows(w, cycleId, bg, company).length > 0;
  hit = hit || (Boolean(company) && w.roundOpen.some(([b, c]) => b === bg && c === company));
  for (const ax of hit ? [] : axis === 'both' ? (['pm', 'pot'] as const) : [axis]) {
    if (lockedSession(w, ax, cycleId, 'bgceo', bg)) { hit = true; break; }
  }
  if (!hit) return null;
  const L = label(w);
  const unit = company ? L.unit(bg, company) : L.bg(bg);
  return `Your BG CEO has locked ${unit} on the Talent Box, so ${who === 'hod' ? 'the department review' : 'its calibration'} is closed — their decision is final.`;
}

const strMin = (xs: string[]) => xs.reduce((a, b) => (b < a ? b : a));
const strMax = (xs: string[]) => xs.reduce((a, b) => (b > a ? b : a));

/** _bg_lock_at (17470): when that BG CEO lock was made (stored UTC), or null. */
export function bgLockAt(w: HodWorld, cycleId: number | null, bg: string, company: string, axis: Axis | 'both' = 'both'): string | null {
  if (!cycleId || !bg) return null;
  if (company && company.startsWith(BU_GROUP_PREFIX)) {
    const g = w.groups[company.slice(BU_GROUP_PREFIX.length)];
    const ats = (g ? g.units : []).map((c) => bgLockAt(w, cycleId, bg, c, axis));
    return ats.length && ats.every(Boolean) ? strMax(ats as string[]) : null;
  }
  if (company) {
    const rows = tbLockRows(w, cycleId, bg, company).map((t) => t.locked_at).filter(Boolean);
    if (rows.length) return strMin(rows);
  }
  const axes: Axis[] = axis === 'both' ? ['pm', 'pot'] : [axis];
  const ats = axes.map((ax) => {
    const xs = w.sessions.filter((s) => s.axis === ax && s.cycle_id === cycleId && s.tier === 'bgceo' && s.scope_key === bg && s.locked_at !== null)
      .map((s) => s.locked_at as string);
    return xs.length ? strMin(xs) : null;
  }).filter((a): a is string => Boolean(a));
  return ats.length ? strMin(ats) : null;
}

// ---- the remark -----------------------------------------------------------------------------------------------------

/** _hod_remark_needed (17544): a department review's band change needs the HOD's remark; back to what came in is no change. */
export function hodRemarkNeeded(tier: string, newBand: string | null | undefined, cameIn: string | null | undefined,
  justification: string | null | undefined): boolean {
  return tier === 'hod' && (newBand ?? '') !== (cameIn ?? '') && !(justification ?? '').trim();
}

/** _calib_remark_over (17557): the refusal over the tier's ceiling, else null. Refused, never trimmed. */
export function calibRemarkOver(tier: string, text: string | null | undefined): string | null {
  const t = (text ?? '').trim();
  if (tier === 'buceo' || tier === 'bugrp') {
    return t.length > CALIB_REMARK_MAX_CHARS
      ? `That remark is ${t.length} characters, over the 1,000 limit (about 100 words). Shorten it and try again.` : null;
  }
  const n = t ? t.split(/\s+/).length : 0;
  return n > REVIEW_REMARK_MAX_WORDS
    ? `That remark is ${n} words, over the ${REVIEW_REMARK_MAX_WORDS}-word limit. Shorten it and try again.` : null;
}

/** _hod_keep_saved_remark (103212): "keep this remark" keeps the saved wording. `message` = the chat turn (null: none). */
export function hodKeepSavedRemark(justification: string | null, saved: string | null, message: string | null): string | null {
  const msg = message ?? '';
  if ((saved ?? '').trim() && THIS_REMARK_RE.test(msg)) return (saved as string).trim();
  return justification;
}

// ---- saved once, and the late pass -------------------------------------------------------------------------------------

/** _hod_saved_already (17571): the HOD's row for this person is final (Group People's own Set is not the HOD's save),
 * unless the HOD holds their own late pass. Every HOD write asks this. */
export function hodSavedAlready(w: HodWorld, axis: Axis, sessionId: number | null, subjectId: number): boolean {
  if (!sessionId) return false;
  const row = w.adjustments.some((a) => a.axis === axis && a.session_id === sessionId && a.subject_id === subjectId && (a.gp_set ?? 0) !== 1);
  if (!row) return false;
  return !hodPassReedit(w, axis, sessionId);
}
/** _hod_pass_reedit (17587): a pass for this HOD's own session (scope = the session's key). */
export function hodPassReedit(w: HodWorld, axis: Axis, sessionId: number | null): boolean {
  const s = w.sessions.find((x) => x.axis === axis && x.id === sessionId && x.tier === 'hod');
  return Boolean(s) && w.latePass(cellOf(axis), [String(s!.scope_key)]);
}
/** _hod_saved_msg (17599). */
export function hodSavedMsg(name: string | null | undefined): string {
  return `You've already saved your review of ${name || 'them'}, so it can't be changed now. Your BU CEO can still change their band.`;
}
/** _dept_review_reedit (85113): the HOD's pass is open and the review neither submitted nor closed. */
export function deptReviewReedit(w: HodWorld, actorId: number, stage: HodStage, data: OverviewData | null | undefined): boolean {
  if (!data || !truthy(data) || !truthy(data.review) || truthy(data.locked) || truthy(data.closed)) return false;
  return hodReeditPass(w, actorId, stage);
}
/** _hod_reedit_pass (85122): the HOD's own pass for the part (scope = their id). */
export function hodReeditPass(w: HodWorld, actorId: number, stage: HodStage): boolean {
  return w.latePass(stage === 'calibration' ? 'pm_hod' : 'pot_hod', [String(actorId)]);
}

// ---- unassigned and the order --------------------------------------------------------------------------------------

export type Unassigned = { id: number; name?: string; by_default?: string };
/** _dept_review_unassigned (17604): people the HOD must band before the submit (not themselves, not a super override). */
export function deptReviewUnassigned(rows: readonly ReviewRow[] | null | undefined, pot: boolean): Unassigned[] {
  return (rows ?? []).filter((r) => !truthy(r.is_self) && !truthy(r.super_override) && (truthy(r.band_default) || (pot && !truthy(r.current_band))))
    .map((r) => ({ id: r.id, name: r.name, ...(pot ? { by_default: r.default_band || POT_DEFAULT_BAND } : {}) }));
}
/** _pot_default_words (120642): 'Low', 'Mid' or 'Low or Mid'. */
export function potDefaultWords(bands: readonly (string | null | undefined)[]): string {
  const idx = (x: string) => (TALENT_POTENTIAL_ORDER as readonly string[]).indexOf(x);
  const b = [...new Set(bands.map((x) => x || POT_DEFAULT_BAND))].sort((a, c) => idx(a) - idx(c));
  return b.length ? b.join(' or ') : POT_DEFAULT_BAND;
}
/** _dept_review_unassigned_msg (17632). */
export function deptReviewUnassignedMsg(people: readonly Unassigned[], pot: boolean): string {
  const names = people.map((p) => p.name);
  const shown = names.slice(0, 5).join(', ') + (names.length > 5 ? ` and ${names.length - 5} more` : '');
  const n = names.length;
  const as = pot ? `as ${potDefaultWords(people.map((p) => p.by_default))} (by default)` : 'as UA (Unacceptable)';
  return `Set a band first for ${n} ${n === 1 ? 'person' : 'people'} with no final result. They would go up ${as}: ${shown}. Set each band on their page, then save.`;
}
/** _dept_review_rank (17615): 0 no final result, 1 still to review, 2 decided or not theirs. A stable sort key. */
export function deptReviewRank(adjusted: boolean, needsBand: boolean, notTheirs: boolean): 0 | 1 | 2 {
  if (adjusted || notTheirs) return 2;
  return needsBand ? 0 : 1;
}

// ---- complete, and after submit ----------------------------------------------------------------------------------------

/** _dept_review_complete (100657): every person saved, nobody unassigned, not submitted or closed. */
export function deptReviewComplete(w: HodWorld, stage: HodStage): boolean {
  const d = w.overview[stage] ?? {};
  if (!truthy(d) || truthy(d.locked) || truthy(d.closed) || truthy(d.unassigned)) return false;
  const rows = d.rows ?? [];
  return rows.length > 0 && !rows.some((r) => !truthy(r.adjusted) && !truthy(r.is_self) && !truthy(r.super_override));
}

/** _dept_review_after_submit (100669): [the part on offer or null, the line, its chips]. It asks; it never moves on. */
export function deptReviewAfterSubmit(w: HodWorld, stage: HodStage): [HodStage | null, string, string[]] {
  const names: Record<HodStage, string> = { calibration: 'performance', calibration_pot: 'potential' };
  const other: HodStage = stage === 'calibration' ? 'calibration_pot' : 'calibration';
  const d = w.overview[stage] ?? {};
  if (!truthy(d.locked)) {
    return [null, `Your ${names[stage]} review isn't submitted yet — when you're ready, press Save under the table.`, []];
  }
  const done = `Done — your ${names[stage]} review is submitted to your BU CEO.`;
  const live = new Set(w.liveStages);
  const od = live.has(other) ? (w.overview[other] ?? {}) : {};
  if (live.has(other) && !truthy(od.locked) && !truthy(od.closed)) {
    const n = (od.rows ?? []).length;
    const cap = names[other][0].toUpperCase() + names[other].slice(1);
    return [other, `${done} Would you like to continue to your ${names[other]} review now? It's the same ${n} ${n === 1 ? 'person' : 'people'}.`,
      [`Go to ${cap} review`, 'Not now']];
  }
  return [null, `${done} That's your whole department review with your BU CEO now — nothing more is needed here.`, []];
}

// ---- the Remarks box ----------------------------------------------------------------------------------------------

/** Python int() on a request value: an int, a float (truncated), or a whole-number string; else null. */
function pyInt(v: unknown): number | null {
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'number') return Number.isFinite(v) ? Math.trunc(v) : null;
  if (typeof v === 'string' && /^\s*[+-]?\d+\s*$/.test(v)) return Number.parseInt(v, 10);
  return null;
}

/** _dept_review_person (89733): the HOD's own person for this turn, or null: a crafted id is never one of theirs. */
export function deptReviewPerson(w: HodWorld, stage: string, want: unknown): { id: number; name: string } | null {
  if ((stage !== 'calibration' && stage !== 'calibration_pot') || w.viewTier !== 'hod') return null;
  const pid = pyInt(want);
  if (pid === null) return null;
  return w.reports.find((r) => r.id === pid) ?? null;
}

const capitalize = (s: string) => (s ? s[0].toUpperCase() + s.slice(1).toLowerCase() : s);

/** _dept_review_save_remark (89787): the remark with the band the page holds (else the band they sit at) through the one
 * writer. [row, null] or [null, error]. */
export function deptReviewSaveRemark(w: HodWorld, stage: HodStage, pid: number, text: string | null,
  wantBand: string | null | undefined): [ReviewRow | null, string | null] {
  const row = w.rows[String(pid)];
  if (!row) return [null, "That person isn't in your department review."];
  const order: readonly string[] = stage === 'calibration' ? PM_BAND_ORDER : POT_BANDS;
  let band = (wantBand ?? '').trim();
  band = stage === 'calibration' ? band.toUpperCase() : capitalize(band);
  if (!order.includes(band)) band = truthy(row.band_default) ? '' : (row.current_band || '');
  if (!band) return [null, "Choose their band first, then say yes and I'll save the remark with it."];
  const err = stage === 'calibration'
    ? w.apply({ axis: 'pm', tier: 'hod', pid, band, text })
    : w.apply({ axis: 'pot', pid, band, text });
  return err ? [null, err] : [row, null];
}
