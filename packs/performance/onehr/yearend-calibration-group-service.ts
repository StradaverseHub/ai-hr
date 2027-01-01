/**
 * Year-End slice 2 — BU calibration groups, the calibrator's own Talent Box, a group's reset, the Group Chief's one-by-one
 * lock and the split's admin actions (OneHR app.py at cc994df2; each function cites its line). Follows OneHR's current
 * setting. Held to OneHR's own Python by scripts/onehr-parity/yearend_2.py and test/onehr-yearend-2.test.ts.
 *
 * Stores are interfaces (Postgres at the merge with the HR master); `createMemoryGroupStore` serves the tests. Every read of
 * a population is one batched read: the groups, their departments, people, "everyone left" units and unticked people come in
 * one `BuGroupsWorld` and are indexed once (`_bu_groups_load` L11499). Nothing here runs from a timer: each call is a signed-in
 * person's click.
 */
import {
  BU_KEEP_SELF_LOCKED_BEFORE, calibGroupMode, calibGroupModeFor, calibGroupModeWord, calibGroupModeKey, calibNobgceoKey, calibHasNoBgceo,
  gcChiefShare, setModeFromForm, groupScopeKey, type GroupMode,
} from './yearend-calibration-group-model';
import {
  CALIB_AXIS_TIERS, PM_BAND_ORDER, TALENT_POTENTIAL_ORDER, calibRemarkOver, calibSelfMsg, gcReadsOnlyMsg, isSuper, superBandRemark, talentCategory,
  withSuperRemark, NOT_IN_SCOPE_MSG, CHOOSE_PERF_MSG, CHOOSE_POT_MSG, NOTHING_MSG, NO_CHANGE_MSG, STORE_TEXT_REFUSAL,
} from './yearend-talent-move-model';
import { BU_GROUP_PREFIX, leaderTierAbility } from './yearend-permissions';
import {
  createMemoryTalentMoveStore, getOrCreateSession, leaderAbilityOff, upsertAdjustment, type CalibSession, type MemoryWorld,
  type MoveCtx, type MoveUser, type TalentBoxRow, type TalentMoveHooks, type TalentMoveStore,
} from './yearend-talent-move-service';

// ---- who belongs to a BU calibration group ----
export interface GroupUser extends MoveUser { business_group: string | null; department?: string | null; bgceo_bg?: string | null; buceo_company?: string | null; left_at?: string | null }
export interface BuGroupRow { id: number; name: string; calibrator_id: number | null; business_group: string; company: string; active: number; panel_id: number | null }
export interface BuGroupsWorld {
  users: GroupUser[]; calib_bu_groups?: BuGroupRow[]; calib_bu_panels?: { id: number; tag: string | null; active: number }[];
  calib_bu_group_units?: { group_id: number; company: string; department: string }[];
  calib_bu_group_people?: { group_id: number; user_id: number; business_group: string }[];
  calib_bu_group_left?: { group_id: number; company: string }[]; calib_bu_group_out?: { group_id: number; user_id: number }[];
  cycles?: { id: number; is_active: number }[];
  pm_calibration_sessions?: CalibSession[]; calibration_sessions?: CalibSession[];
  buceo_seats?: { user_id: number }[]; pm_calibration_groups?: { id: number; name: string; calibrator_id: number | null }[];
}
export interface BuGroup extends BuGroupRow { depts: Set<string>; people: Map<number, string>; left: Set<string>; out: Set<number>; selfIn: boolean; units: string[]; roleTag: string }
export interface BuGroupIndex { all: Map<number, BuGroup>; byDept: Map<string, BuGroup[]>; byPerson: Map<number, BuGroup[]>; byLeft: Map<string, BuGroup[]>; deptOf: Map<number, string | null> }

/** bu_panel_tag (L11481): 'BGCFO' stays, anything else (a NULL, a stray value) reads as CG. */
export const buPanelTag = (v: string | null): string => (v === 'BGCFO' ? v : 'CG');
const k3 = (bg: string, co: string, d: string) => `${bg}\u0000${co}\u0000${d}`;

/** _bu_kept_sql (L11462) / `self_in`: both BU-level sessions of the group, in an active cycle, locked before BU_KEEP_SELF_LOCKED_BEFORE. */
export function keptSelf(w: Pick<BuGroupsWorld, 'cycles' | 'pm_calibration_sessions' | 'calibration_sessions'>, key: string): boolean {
  const active = new Set((w.cycles ?? []).filter((c) => c.is_active === 1).map((c) => c.id));
  const ok = (rows: CalibSession[] | undefined) => (rows ?? []).some((s) => s.tier === 'buceo' && s.scope_key === key && active.has(s.cycle_id) && s.locked_at != null && s.locked_at < BU_KEEP_SELF_LOCKED_BEFORE);
  return ok(w.pm_calibration_sessions) && ok(w.calibration_sessions);
}

/** _bu_groups_load (L11499): the active calibrators and every index, from one world. The calibration BU (26 Nov, dark) is off: the unit on file. */
export function buildBuGroups(w: BuGroupsWorld): BuGroupIndex {
  const tags = new Map((w.calib_bu_panels ?? []).map((p) => [p.id, p.tag]));
  const all = new Map<number, BuGroup>();
  for (const g of (w.calib_bu_groups ?? []).filter((x) => x.active === 1)) {
    all.set(g.id, { ...g, depts: new Set(), people: new Map(), left: new Set(), out: new Set(), selfIn: false, units: [], roleTag: buPanelTag(tags.get(g.panel_id ?? -1) ?? null) });
  }
  const users = new Map(w.users.map((u) => [u.id, u]));
  for (const r of w.calib_bu_group_units ?? []) all.get(r.group_id)?.depts.add(`${r.company}\u0000${r.department}`);
  for (const r of w.calib_bu_group_people ?? []) {
    const u = users.get(r.user_id);
    if (u && (u.business_group ?? '') === r.business_group) all.get(r.group_id)?.people.set(u.id, u.company ?? '');
  }
  for (const r of w.calib_bu_group_left ?? []) all.get(r.group_id)?.left.add(r.company);
  for (const r of w.calib_bu_group_out ?? []) all.get(r.group_id)?.out.add(r.user_id);
  const byDept = new Map<string, BuGroup[]>(); const byPerson = new Map<number, BuGroup[]>(); const byLeft = new Map<string, BuGroup[]>();
  for (const g of [...all.values()].sort((a, b) => a.id - b.id)) {
    g.selfIn = keptSelf(w, groupScopeKey(g.id));
    const us = new Set<string>([...[...g.depts].map((d) => d.split('\u0000')[0]), ...[...g.people.values()].filter(Boolean), ...g.left]);
    g.units = us.size ? [...us].sort() : [g.company];
    for (const d of g.depts) { const [c, dd] = d.split('\u0000'); push(byDept, k3(g.business_group, c, dd), g); }
    for (const uid of g.people.keys()) push(byPerson, uid, g);
    for (const c of g.left) push(byLeft, `${g.business_group}\u0000${c}`, g);
  }
  return { all, byDept, byPerson, byLeft, deptOf: new Map(w.users.map((u) => [u.id, u.department ?? null])) };
}
function push<K, V>(m: Map<K, V[]>, k: K, v: V) { const a = m.get(k); if (a) a.push(v); else m.set(k, [v]); }

/** _bu_may_hold (L11475): never the group's own calibrator, unless it locked on both axes (`self_in`). */
export const buMayHold = (g: BuGroup, uid: number | null): boolean => g.calibrator_id !== uid || g.selfIn;
export interface GroupSubject { id: number; business_group: string | null; company: string | null; department?: string | null }

/** _bu_groups_of_person (L11590): named people, else the department, else "everyone left" in the unit; a person unticked by a holder goes to their BU CEO. */
export function buGroupsOfPerson(idx: BuGroupIndex, subject: GroupSubject, left = true): BuGroup[] {
  if (!idx.all.size) return [];
  const uid = subject.id;
  const named = (idx.byPerson.get(uid) ?? []).filter((g) => buMayHold(g, uid));
  if (named.length) return named;
  const bg = subject.business_group ?? ''; const co = subject.company ?? '';
  const dept = subject.department === undefined ? idx.deptOf.get(uid) ?? null : subject.department;
  const hit = idx.byDept.get(k3(bg, co, (dept ?? '').trim()));
  if (hit) return hit.filter((g) => buMayHold(g, uid) && !g.out.has(uid));
  return left ? (idx.byLeft.get(`${bg}\u0000${co}`) ?? []).filter((g) => buMayHold(g, uid)) : [];
}
/** bu_scope_key (L11641) and bu_scope_keys (L11646). */
export function buScopeKeys(idx: BuGroupIndex, subject: GroupSubject): string[] {
  const gs = buGroupsOfPerson(idx, subject);
  return gs.length ? gs.map((g) => groupScopeKey(g.id)) : [subject.company ?? ''];
}
export function buScopeKey(idx: BuGroupIndex, subject: GroupSubject): string {
  const g = buGroupsOfPerson(idx, subject)[0];
  return g ? groupScopeKey(g.id) : subject.company ?? '';
}
/** _hod_seat_kinds (L13271): [CEO seat ids, calibrator ids]. hod_has_role (L13300): someone, and not a calibrator. gradeh_hod_has_role (L13312): not a CEO. */
export function hodSeatKinds(w: BuGroupsWorld, idx: BuGroupIndex): [Set<number>, Set<number>] {
  const ceo = new Set((w.buceo_seats ?? []).map((r) => r.user_id).filter(Boolean));
  for (const u of w.users) if ((u.bgceo_bg ?? '') !== '' || (u.buceo_company ?? '') !== '') ceo.add(u.id);
  const cal = new Set([...idx.all.values()].map((g) => g.calibrator_id).filter((x): x is number => !!x));
  for (const g of w.pm_calibration_groups ?? []) if (g.calibrator_id) cal.add(g.calibrator_id);
  return [ceo, cal];
}
export const hodHasRole = (kinds: [Set<number>, Set<number>], id: number): boolean => !!id && !kinds[0].has(id) && !kinds[1].has(id);
export const gradehHodHasRole = (kinds: [Set<number>, Set<number>], id: number): boolean => !!id && !kinds[0].has(id);

// ---- the calibrator's own Talent Box (calib_tbox_*; L41740..L41990) ----
export interface TboxMove { cycle_id: number; scope_key: string; subject_id: number; perf_band: string | null; pot_band: string | null; perf_from: string | null; pot_from: string | null; justification: string | null; moved_by: number; moved_at: string | null }
export interface TboxRow extends TalentBoxRow { category: string | null; tbx_base_perf: string | null; tbx_base_pot: string | null }
export interface RatioEntry { statuses: { cat: string; n: number; max: number }[] }
export interface TboxStore {
  base: TalentMoveStore;
  calibTboxNamed(uid: number): Promise<boolean>;
  tboxLock(cycleId: number, scopeKey: string): Promise<{ locked_at: string | null; locked_by: number | null } | null>;
  upsertTboxMove(m: Omit<TboxMove, 'moved_at'>): Promise<void>;
  deleteTboxMove(cycleId: number, scopeKey: string, subjectId: number): Promise<void>;
}
export interface TboxHooks {
  bgClosed(ctx: TboxCtx, company: string | null): Promise<string | null>; // _bg_closed(db, "both", …)
  windowClosed(which: 'pm' | 'pot'): Promise<string | null>; // window_closed_tier("buceo", which, scope=_late_ctx_scopes(ctx))
  rows(ctx: TboxCtx): Promise<TboxRow[]>; // talent_box_rows (slice 3 owns the board)
  ratio(ctx: TboxCtx, rows: TboxRow[]): Promise<RatioEntry | null>; // cg_tbox_ratio (the Talent Box ratio: slice 3)
  move: TalentMoveHooks; // unitOut / activeCycleName / storedTextRefusal / superRemarkNow / prerunOnEvent
}
export interface TboxCtx extends MoveCtx { tier?: string; grp: { calibrator_id: number | null; company: string } | null; tbx?: TboxState | null }
export interface TboxState { open: boolean; locked_at: string | null; locked_by: number | null }

/** cg_tbox_state (L41754): null unless a group's box, both axes locked by someone other than the calibrator, and the calibrator named; open until the box's own Lock. */
export async function cgTboxState(s: Pick<TboxStore, 'tboxLock' | 'calibTboxNamed'>, h: Pick<TboxHooks, 'bgClosed'>, ctx: TboxCtx): Promise<TboxState | null> {
  const g = ctx.grp;
  if (ctx.tier !== 'buceo' || !g || !Object.keys(g).length) return null; // Python `not g`: an empty dict is falsy too
  const pm = ctx.pm_session; const pot = ctx.pot_session;
  if (!(pm && pot && pm.locked_at && pot.locked_at)) return null;
  const lk = await s.tboxLock(ctx.cycle_id, ctx.scope_key);
  if (lk) return { open: false, locked_at: lk.locked_at, locked_by: lk.locked_by };
  const cal = g.calibrator_id;
  if (!cal || !(await s.calibTboxNamed(cal))) return null;
  const by = [pm.locked_by ?? null, pot.locked_by ?? null];
  if (!by.every(Boolean) || by.includes(cal)) return null;
  if (await h.bgClosed(ctx, null)) return { open: false, locked_at: null, locked_by: null };
  return { open: true, locked_at: null, locked_by: null };
}
/** cg_tbox_window_refusal (L41898): open while EITHER BU part is open for the group; the super admin is not held. */
export async function cgTboxWindowRefusal(h: TboxHooks, u: MoveUser): Promise<string | null> {
  if (isSuper(u)) return null;
  const pmW = await h.windowClosed('pm');
  if (!pmW) return null;
  return (await h.windowClosed('pot')) && pmW;
}
/** cg_tbox_move_refusal (L41878): a move INTO a status at its maximum is refused; within or out of one is open; the super admin is exempt. */
export async function cgTboxMoveRefusal(h: TboxHooks, u: MoveUser, ctx: TboxCtx, rows: TboxRow[], subjectId: number, newPerf: string | null, newPot: string | null): Promise<string> {
  if (isSuper(u)) return '';
  const row = rows.find((r) => r.userId === subjectId);
  if (!row) return '';
  const cat = talentCategory(newPerf || row.perf_band, newPot || row.pot_band);
  if (!cat || (cat === row.category && row.perf_band && row.pot_band)) return '';
  const e = await h.ratio(ctx, rows);
  if (!e) return '';
  const st = e.statuses.find((x) => x.cat === cat);
  if (!st || st.n < st.max) return '';
  return `${cat} is full (max ${st.max}). Move someone out first.`;
}

/** _cg_tbox_move (L41910): THE move on a calibrator's box; held in calib_tbox_moves, never on the locked axis sessions. [ok, message]. */
export async function cgTboxMove(s: TboxStore, h: TboxHooks, u: MoveUser, ctx: TboxCtx, subjectId: number, newPerf: string | null, newPot: string | null, justification: string | null): Promise<[boolean, string]> {
  if (!(ctx.tbx && ctx.tbx.open)) return [false, 'Your Talent Box is locked.'];
  const w = await cgTboxWindowRefusal(h, u);
  if (w) return [false, w];
  if (!isSuper(u)) {
    const lo = await leaderAbilityOff(s.base, h.move, u, leaderTierAbility('buceo', 'move', ctx.scope_key));
    if (lo) return [false, lo];
  }
  const over = calibRemarkOver('buceo', justification);
  if (over) return [false, over];
  if (subjectId === u.id) return [false, calibSelfMsg('buceo')];
  const subject = ctx.population.find((p) => p.id === subjectId);
  if (!subject) return [false, NOT_IN_SCOPE_MSG];
  const bgc = await h.bgClosed(ctx, subject.company);
  if (bgc) return [false, bgc];
  const text = (justification ?? '').trim();
  if (h.move.storedTextRefusal(text, 'manager')) return [false, STORE_TEXT_REFUSAL];
  if (newPerf && !(PM_BAND_ORDER as readonly string[]).includes(newPerf)) return [false, CHOOSE_PERF_MSG];
  if (newPot && !(TALENT_POTENTIAL_ORDER as readonly string[]).includes(newPot)) return [false, CHOOSE_POT_MSG];
  if (!newPerf && !newPot) return [false, NOTHING_MSG];
  const rows = await h.rows(ctx);
  const row = rows.find((r) => r.userId === subjectId);
  if (!row) throw new Error('StopIteration: no Talent Box row for the subject');
  const full = await cgTboxMoveRefusal(h, u, ctx, rows, subjectId, newPerf, newPot);
  if (full) return [false, full];
  const perf = newPerf || row.perf_band; const pot = newPot || row.pot_band;
  for (const [axis, nw, cur, sess] of [['perf', perf, row.perf_band, ctx.pm_session], ['pot', pot, row.pot_band, ctx.pot_session]] as const) {
    if (nw !== cur) {
      const g = await gpMoveRefusal(s.base, axis, sess ? [sess.id] : [], subjectId, u, justification, nw ?? '');
      if (g) return [false, g];
    }
  }
  if (perf === row.perf_band && pot === row.pot_band) return [true, NO_CHANGE_MSG];
  const baseP = row.tbx_base_perf; const baseQ = row.tbx_base_pot;
  const keepP = perf !== baseP ? perf : null;
  const keepQ = pot !== baseQ ? pot : null;
  if (keepP === null && keepQ === null) await s.deleteTboxMove(ctx.cycle_id, ctx.scope_key, subjectId);
  else await s.upsertTboxMove({ cycle_id: ctx.cycle_id, scope_key: ctx.scope_key, subject_id: subjectId, perf_band: keepP, pot_band: keepQ, perf_from: baseP, pot_from: baseQ, justification: text || null, moved_by: u.id });
  const changed: string[] = [];
  if (perf !== row.perf_band) changed.push(`performance ${row.perf_band || 'none'} → ${perf}`);
  if (pot !== row.pot_band) changed.push(`potential ${row.pot_band || 'none'} → ${pot}`);
  await h.move.prerunOnEvent(ctx.period.id, [subjectId], 'talent_box_move');
  await s.base.log({ user_id: u.id, action: 'talent_box_move', detail: `${subject.full_name} (${ctx.scope_label}): ${changed.join('; ')}; Talent Box placement, held until the Talent Box lock (Performance and Potential stay locked)`, target_user_id: subjectId });
  const cat = talentCategory(perf, pot);
  return [true, `${subject.full_name} moved${cat ? ` to ${cat}` : ''}.`];
}
/** Slice 1's `cgTboxMove` hook (a marker there), now real: the Talent Box move calls it when the ctx carries an open calibrator box. */
export function makeCgTboxMoveHook(s: TboxStore, h: TboxHooks): TalentMoveHooks['cgTboxMove'] {
  return (u, ctx, subjectId, perf, pot, just) => cgTboxMove(s, h, u, ctx as TboxCtx, subjectId, perf, pot, just);
}
// _gp_row_move_refusal (L30878), shared with slice 1 through the store's gpRowOf.
async function gpMoveRefusal(s: TalentMoveStore, axis: 'perf' | 'pot', sids: number[], subjectId: number, actor: MoveUser, remark: string | null, nw: string): Promise<string | null> {
  const probe = await s.gpRowOf(axis, sids.filter(Boolean), subjectId);
  if (isSuper(actor) || !probe || (nw || '') === (probe.adjusted_band || '')) return null;
  const r = (remark ?? '').trim();
  return r && r !== (probe.justification ?? '').trim() ? null : 'Group People set this band: give a remark to move it.';
}

// ---- a calibration group's reset (L111943) ----
export interface ResetStore {
  base: TalentMoveStore;
  group(gid: number): BuGroup | null;
  retired(gid: number): { name: string; calibrator_id: number | null } | null;
  sessions(gid: number, bg: string): Promise<{ pm: CalibSession | null; pot: CalibSession | null }>;
  /** bu_group_moves (L111905): people moved by each axis, ONE read. */
  moves(gid: number): Promise<{ pm: number; pot: number }>;
  movedReleased(pmId: number | null, potId: number | null): Promise<boolean>;
  /** DELETE the group's adjustments (keeping Group People's rows unless a super admin resets), then `_gp_prev_forget`. */
  clearAdjustments(axis: 'perf' | 'pot', sessionId: number, keepGp: boolean): Promise<void>;
  user(id: number | null): Promise<MoveUser | null>;
}
export interface ResetHooks {
  move: TalentMoveHooks;
  bgClosedAny(gid: number, bg: string): Promise<string | null>; lateLeaderOut(gid: number, bg: string): Promise<boolean>;
  lateRefusal(me: MoveUser, gid: number): Promise<string | null>; lateHeld(calibratorId: number, gid: number): Promise<boolean>;
}
export class Abort extends Error { constructor(public code: number) { super(`abort ${code}`); } }
/** THE one writer of a calibration group's reset. [ok, message, {pm, pot} people put back]; a refusal changes nothing. */
export async function buGroupReset(s: ResetStore, h: ResetHooks, me: MoveUser, gid: number, remark: string | null): Promise<[boolean, string, { pm: number; pot: number }]> {
  const none = { pm: 0, pot: 0 };
  const grp = s.group(gid);
  if (!grp) {
    const old = s.retired(gid);
    if (!old) throw new Abort(404);
    if (!(isSuper(me) || me.id === old.calibrator_id)) throw new Abort(403);
    return [false, `${old.name} has been removed from its panel, so there is nothing to reset.`, none];
  }
  const bg = grp.business_group; const key = groupScopeKey(grp.id);
  const sup = isSuper(me);
  if (!(sup || me.id === grp.calibrator_id)) throw new Abort(403);
  if (!sup) {
    const lo = await leaderAbilityOff(s.base, h.move, me, leaderTierAbility('buceo', 'move', key));
    if (lo) return [false, lo, none];
  }
  const name = grp.name;
  const cal = await s.user(grp.calibrator_id);
  const { pm, pot } = await s.sessions(grp.id, bg);
  if (pm?.locked_at || pot?.locked_at) return [false, `${name}'s calibration is locked: unlock it first, then reset.`, none];
  const bgc = await h.bgClosedAny(grp.id, bg);
  if (bgc) return [false, bgc, none];
  if ((await h.lateLeaderOut(grp.id, bg)) || (await s.movedReleased(pm?.id ?? null, pot?.id ?? null))) return [false, `Results are released to leaders for ${name}, so it can't be reset.`, none];
  let w = await h.lateRefusal(me, grp.id);
  if (w && sup && cal && (await h.lateHeld(cal.id, grp.id))) w = null;
  if (w) return [false, w, none];
  const [rk, bad] = superBandRemark(remark, h.move.storedTextRefusal);
  if (bad) return [false, bad, none];
  const n = await s.moves(grp.id);
  if (!(n.pm || n.pot)) return [false, `Nothing to reset: ${cal ? cal.full_name : name} hasn't moved anyone this cycle.`, none];
  if (pm) await s.clearAdjustments('perf', pm.id, !sup);
  if (pot) await s.clearAdjustments('pot', pot.id, !sup);
  const label = `${name} · ${grp.units.length <= 2 ? grp.units.join(' and ') : `${grp.units.length} units`}`;
  for (const [act, ax] of [['pm_calibration_reset', 'pm'], ['calibration_reset', 'pot']] as const) {
    if (n[ax]) await s.base.log({ user_id: me.id, action: act, detail: `Calibration group reset: ${label}, ${n[ax]} ${n[ax] === 1 ? 'person' : 'people'} back · remark: ${rk}`, target_user_id: null });
  }
  return [true, `Reset: every move ${cal ? cal.full_name : 'the calibrator'} made in ${name} went back, performance and potential together, and they can calibrate again.`, n];
}

// ---- the Group Chief's one-by-one lock (L105396) ----
export interface GroupLockStore {
  base: TalentMoveStore;
  /** group_locks (L105380): who is locked on this axis, ONE read for the whole group. */
  groupLocks(axis: 'perf' | 'pot', periodId: number, gid: number): Promise<Set<number>>;
  insertGroupLock(axis: 'perf' | 'pot', periodId: number, gid: number, subjectId: number, band: string, by: number): Promise<void>;
  /** The group tier's adjusted band on this axis for each of these people (a person with none is left out): ONE read for the id set. */
  adjustedBands(axis: 'perf' | 'pot', sessionId: number, ids: readonly number[]): Promise<ReadonlyMap<number, string>>;
}
export interface GroupLockHooks {
  move: TalentMoveHooks;
  windowClosedGroup(gid: number): Promise<string | null>; // window_closed_tier("group", "both", pid, scope=[str(gid)])
  /** _pm_calib_incoming_fn(db, "group", pid)(p, ov)["band"] for each person with their overall: ONE call for the set (a person with none maps to null). */
  incomings(overalls: ReadonlyMap<number, string | null>): Promise<ReadonlyMap<number, string | null>>;
  /** effective_band(db, p, cid, skip_tiers=("super", "group"))["band"] for each person: ONE call for the set. */
  potEffectives(ids: readonly number[]): Promise<ReadonlyMap<number, string | null>>;
  recordRefresh(periodId: number, ids: number[], why: string): Promise<void>; // _rating_record_refresh
}
export interface GroupLockCtx { period: { id: number }; business_group: string | null; scope_label: string; session: CalibSession | null; overalls: ReadonlyMap<number, string | null>; population: readonly { id: number; full_name: string | null; company: string | null }[] }
/**
 * group_lock_people (L105396): lock the Group Chief's call for these people: their group-tier band as it stands, written as a kept
 * row. Own band, no final rating, a second time: skipped. The reads for the whole id set come first, each in ONE call (the
 * performance bands, the incoming bands, the potential locks, the potential bands); the writes stay one per person, in OneHR's order.
 */
export async function groupLockPeople(s: GroupLockStore, h: GroupLockHooks, u: MoveUser, ctx: GroupLockCtx, gid: number, sids: readonly number[]): Promise<[number[], string[]]> {
  const pid = ctx.period.id;
  const w = await h.windowClosedGroup(gid);
  if (w) return [[], [w]];
  const sess = ctx.session ?? (await getOrCreateSession(s.base, 'perf', pid, 'group', String(gid), ctx.business_group, ctx.scope_label));
  if (sess.locked_at) return [[], ['the whole group is locked already']];
  const have = await s.groupLocks('perf', pid, gid);
  const pop = new Map(ctx.population.map((p) => [p.id, p]));
  // reads, once for the whole set: who could reach a band (in the group, not locked, not me, with a final rating)
  const cand = [...new Set(sids)].filter((sid) => pop.has(sid) && !have.has(sid) && sid !== u.id && ctx.overalls.has(sid));
  const adj = cand.length ? await s.adjustedBands('perf', sess.id, cand) : new Map<number, string>();
  const needIn = new Map(cand.filter((sid) => !adj.get(sid)).map((sid) => [sid, ctx.overalls.get(sid) ?? null] as const));
  const inc = needIn.size ? await h.incomings(needIn) : new Map<number, string | null>();
  const bandOf = (sid: number) => adj.get(sid) || inc.get(sid) || null;
  const potCand = cand.filter((sid) => bandOf(sid));
  const potHave = potCand.length ? await s.groupLocks('pot', pid, gid) : new Set<number>();
  const pot = await potReads(s, h, pid, gid, potCand.filter((sid) => !potHave.has(sid)));
  const done: number[] = []; const skipped: string[] = [];
  for (const sid of sids) {
    const p = pop.get(sid);
    if (!p || have.has(sid) || done.includes(sid)) continue;
    if (sid === u.id) { skipped.push('your own band is the super admin\'s'); continue; }
    const ov = ctx.overalls.has(sid); // OneHR: no overall at all; one with no label still counts
    if (!ov) { skipped.push(`${p.full_name}'s rating isn't final yet`); continue; }
    let band = adj.get(sid) || null;
    if (!band) {
      band = inc.get(sid) || null;
      if (!band) { skipped.push(`${p.full_name} has no band to lock`); continue; }
      await upsertAdjustment(s.base, h.move, 'perf', sess.id, sid, band, band, 'Kept as it came in', u.id, false);
    }
    await s.insertGroupLock('perf', pid, gid, sid, band, u.id);
    await groupLockPot(s, h, u, ctx, gid, p.id, potHave, pot); // both axes lock together (row 7)
    done.push(sid);
  }
  if (done.length) {
    await h.recordRefresh(pid, done, 'pm_group_lock');
    await s.base.log({ user_id: u.id, action: 'pm_group_lock', detail: `${ctx.scope_label}: locked ${done.length} ${done.length === 1 ? 'person' : 'people'}'s call${done.length === 1 ? '' : 's'}`, target_user_id: null });
  }
  return [done, skipped];
}
interface PotReads { sess: CalibSession | null; adj: ReadonlyMap<number, string>; eff: ReadonlyMap<number, string | null> }
/** The potential side's reads for the people still to lock: the group's potential session as it stands (none yet means no adjustment), their bands, their effective bands. */
async function potReads(s: GroupLockStore, h: GroupLockHooks, pid: number, gid: number, ids: readonly number[]): Promise<PotReads> {
  if (!ids.length) return { sess: null, adj: new Map(), eff: new Map() };
  const sess = await s.base.session('pot', pid, 'group', String(gid));
  const adj = sess ? await s.adjustedBands('pot', sess.id, ids) : new Map<number, string>();
  const need = ids.filter((sid) => !adj.get(sid));
  return { sess, adj, eff: need.length ? await h.potEffectives(need) : new Map() };
}
/** _group_lock_pot (L105449): the potential call beside the performance one; nothing when there is no potential band at all. Reads come in `r`; the session is made on first use. */
async function groupLockPot(s: GroupLockStore, h: GroupLockHooks, u: MoveUser, ctx: GroupLockCtx, gid: number, subjectId: number, locked: ReadonlySet<number>, r: PotReads): Promise<void> {
  const cid = ctx.period.id;
  if (locked.has(subjectId)) return;
  r.sess = r.sess ?? (await getOrCreateSession(s.base, 'pot', cid, 'group', String(gid), ctx.business_group, ctx.scope_label));
  let band = r.adj.get(subjectId) || null;
  if (!band) {
    band = r.eff.get(subjectId) || null;
    if (!band) return;
    await upsertAdjustment(s.base, h.move, 'pot', r.sess.id, subjectId, band, band, 'Kept as it came in', u.id, false);
  }
  await s.insertGroupLock('pot', cid, gid, subjectId, band, u.id);
}

// ---- the split: person-level mode, who the BG CEO only reads, the admin's actions ----
export interface ModeStore {
  /** _gc_was: the stored group as one key (name, Group Chief, split, no-BG-CEO tick, rules, members); 'none' when it is gone. A database store reads it under the write lock. */
  groupKey(gid: number): Promise<string>;
  setting(key: string): Promise<string | null>;
  groupOf(subjectId: number): Promise<number | null>; // calibration_group_of
  groupName(gid: number): Promise<string | null>;
  members(gid: number): Promise<{ id: number; business_group: string | null; company: string | null }[]>;
  bgceoSeatsByBg(): Promise<Map<string, Set<number>>>; // _bgceo_seats_by_bg: active, not an admin
  user(id: number): Promise<GroupUser | null>;
  putSetting(key: string, value: string): Promise<void>;
}
/** calib_group_mode_for (L105363): the person-level reader (calibration BU off: their unit on file). */
export async function modeFor(s: ModeStore, gid: number, subject: { id: number; business_group: string | null }): Promise<GroupMode> {
  const m = calibGroupMode(await s.setting(calibGroupModeKey(gid)));
  const on = await nobgceoOn(s, gid);
  return calibGroupModeFor(gid, m, on, calibHasNoBgceo(await s.bgceoSeatsByBg(), subject.business_group ?? '', subject.id));
}
/** calib_group_nobgceo_on (L105352): the group's "No BG CEO: the Group Chief has 100%" tick as stored. */
export async function nobgceoOn(s: ModeStore, gid: number): Promise<boolean> {
  return (await s.setting(calibNobgceoKey(gid))) === '1';
}
/** calib_group_nobgceo_n (L105384): how many of the group's members the tick moves to 100 : 0 (only a blend; ONE read of members and seats), with the members. */
export async function nobgceoPeople(s: ModeStore, gid: number, on: boolean): Promise<{ n: number; members: { id: number; business_group: string | null; company: string | null }[] }> {
  const members = await s.members(gid);
  const m = calibGroupMode(await s.setting(calibGroupModeKey(gid)));
  const seats = await s.bgceoSeatsByBg();
  const n = on && m.mode === 'blend' ? members.filter((p) => calibHasNoBgceo(seats, p.business_group ?? '', p.id)).length : 0;
  return { n, members };
}
/** gc_reads_only (L107104): the group's name when its split gives the whole call to the Group Chief (100 : 0), else null. */
export async function gcReadsOnly(s: ModeStore, subjectId: number): Promise<string | null> {
  const gid = await s.groupOf(subjectId);
  if (!gid) return null;
  const subj = await s.user(subjectId);
  if (!subj || gcChiefShare(await modeFor(s, gid, subj)) < 100) return null;
  return s.groupName(gid);
}
export { gcReadsOnlyMsg, withSuperRemark, CALIB_AXIS_TIERS, BU_GROUP_PREFIX };
export interface AdminResult { redirect?: string; aborted?: number; flash: [string, string][]; log: { user_id: number; action: string; detail: string }[]; refresh: [number, number[], string][] }
/** GC_STALE_MSG: the form was drawn before someone else changed the group. */
export const GC_STALE_MSG = 'Someone else changed this group since you opened it. Nothing was saved: look again, then make your change.';
/** admin_pm_calibration_groups at 1be8eeee, set_mode and set_nobgceo, behind super_required: 403 for anyone but the super admin, login when signed out. */
export async function adminCalibrationGroupAction(s: ModeStore, me: MoveUser | null, form: Readonly<Record<string, string | undefined>>, periodId: number): Promise<AdminResult> {
  const out: AdminResult = { flash: [], log: [], refresh: [] };
  if (!me) { out.redirect = '/login'; return out; }
  if (!isSuper(me)) { out.aborted = 403; return out; }
  const gid = pyIntForm(form.group_id);
  if (gid === null) { out.aborted = 400; return out; }
  const name = await s.groupName(gid);
  const back = form.seat_key?.trim() ? `/admin_leaders/seat=${form.seat_key.trim()}` : `/admin_leaders/seat=gc-${gid}`; // the group's drawer
  // _gc_stale: a form without `was` is an older page, not judged
  if (form.was !== undefined && form.was !== (await s.groupKey(gid))) {
    out.flash.push([GC_STALE_MSG, 'error']);
    out.redirect = back;
    return out;
  }
  if (form.action === 'set_nobgceo') {
    if (name === null) { out.aborted = 404; return out; }
    const on = form.nobgceo === '1';
    await s.putSetting(calibNobgceoKey(gid), on ? '1' : '0');
    const { n, members } = await nobgceoPeople(s, gid, on);
    const w = on ? `No BG CEO: the Group Chief has 100%, on (${n} ${n === 1 ? 'person' : 'people'})` : 'No BG CEO: the Group Chief has 100%, off';
    out.log.push({ user_id: me.id, action: 'pm_calib_group_mode', detail: `${name}: ${w}` });
    if (members.length) out.refresh.push([periodId, members.map((p) => p.id).sort((a, b) => a - b), 'pm_calib_group_mode']);
    out.flash.push([`${name}: ${w}.`, 'ok']);
    out.redirect = back;
    return out;
  }
  if (form.action === 'set_mode') {
    if (name === null) { out.aborted = 404; return out; }
    const r = setModeFromForm(form);
    if (!r.ok) {
      if ('abort' in r) out.aborted = r.abort; else { out.flash.push([r.error, 'error']); out.redirect = back; }
      return out;
    }
    await s.putSetting(calibGroupModeKey(gid), `{"mode": ${JSON.stringify(r.mode)}, "bg": ${r.bg}}`);
    const m = calibGroupMode(await s.setting(calibGroupModeKey(gid)));
    const w = 'chief_share' in form ? `Group Chief ${gcChiefShare(m)} : BG CEO ${100 - gcChiefShare(m)}` : calibGroupModeWord(m);
    out.log.push({ user_id: me.id, action: 'pm_calib_group_mode', detail: `${name}: ${w}` });
    out.flash.push([`${name}: ${w}.`, 'ok']);
    out.redirect = back;
  }
  return out;
}
const pyIntForm = (v: string | undefined): number | null => (v !== undefined && /^\s*[+-]?\d+\s*$/.test(v) ? Number.parseInt(v, 10) : null);

// ---- an in-memory group store (tests; synthetic rows only) ----
export interface GroupWorld extends BuGroupsWorld, Omit<MemoryWorld, 'users'> {
  app_settings?: { key: string; value: string }[]; pm_calibration_group_members?: { group_id: number; subject_id: number }[];
  calib_tbox_people?: { user_id: number }[]; calib_tbox_locks?: { cycle_id: number; scope_key: string; locked_at: string | null; locked_by: number | null }[];
  calib_tbox_moves?: TboxMove[]; leader_releases?: { subject_id: number; cycle_id: number }[];
}
export function createMemoryGroupStore(world: GroupWorld, now: () => string, periodId: number, cycleId: number) {
  const base = createMemoryTalentMoveStore(world, now);
  const t = base.tables;
  const idx = buildBuGroups(world);
  const settings = new Map((world.app_settings ?? []).map((r) => [r.key, r.value]));
  const moves = [...(world.calib_tbox_moves ?? [])];
  const locks = { perf: [...(world.pm_group_locks ?? [])] as { cycle_id: number; group_id: number; subject_id: number; band?: string; locked_by?: number }[], pot: [...(world.pot_group_locks ?? [])] as { cycle_id: number; group_id: number; subject_id: number; band?: string; locked_by?: number }[] };
  const sessRow = (axis: 'perf' | 'pot', cyc: number, tier: string, key: string, bg?: string) => t.sessions[axis].find((x) => x.cycle_id === cyc && x.tier === tier && x.scope_key === key && (bg === undefined || x.business_group === bg)) ?? null;
  const tbox: TboxStore = {
    base,
    async calibTboxNamed(uid) { return (world.calib_tbox_people ?? []).some((r) => r.user_id === uid); },
    async tboxLock(c, k) { return (world.calib_tbox_locks ?? []).find((r) => r.cycle_id === c && r.scope_key === k) ?? null; },
    async upsertTboxMove(m) {
      const i = moves.findIndex((r) => r.cycle_id === m.cycle_id && r.scope_key === m.scope_key && r.subject_id === m.subject_id);
      if (i < 0) moves.push({ ...m, moved_at: null });
      else moves[i] = { ...m, justification: m.justification ?? moves[i].justification, moved_at: now() };
    },
    async deleteTboxMove(c, k, sid) { const i = moves.findIndex((r) => r.cycle_id === c && r.scope_key === k && r.subject_id === sid); if (i >= 0) moves.splice(i, 1); },
  };
  const reset: ResetStore = {
    base,
    group: (gid) => idx.all.get(gid) ?? null,
    retired: (gid) => (world.calib_bu_groups ?? []).find((g) => g.id === gid && g.active === 0) ?? null,
    async sessions(gid, bg) { return { pm: sessRow('perf', periodId, 'buceo', groupScopeKey(gid)), pot: sessRow('pot', cycleId, 'buceo', groupScopeKey(gid), bg) }; },
    async moves(gid) {
      const n = (axis: 'perf' | 'pot', s: CalibSession | null) => (s ? t.adj[axis].filter((a) => a.session_id === s.id).length : 0);
      const key = groupScopeKey(gid); const g = idx.all.get(gid)!;
      return { pm: n('perf', sessRow('perf', periodId, 'buceo', key)), pot: n('pot', sessRow('pot', cycleId, 'buceo', key, g.business_group)) };
    },
    async movedReleased(pmId, potId) {
      const rel = (world.leader_releases ?? []).filter((r) => r.cycle_id === cycleId).map((r) => r.subject_id);
      return ([['perf', pmId], ['pot', potId]] as const).some(([ax, id]) => id && t.adj[ax].some((a) => a.session_id === id && rel.includes(a.subject_id)));
    },
    async clearAdjustments(axis, sid, keepGp) {
      t.adj[axis] = t.adj[axis].filter((a) => !(a.session_id === sid && (!keepGp || a.gp_set !== 1)));
      if (keepGp) for (const a of t.adj[axis]) if (a.session_id === sid && a.gp_set === 1 && a.gp_prev !== null) a.gp_prev = null;
    },
    user: (id) => base.user(id ?? -1),
  };
  const lockStore: GroupLockStore = {
    base,
    async groupLocks(axis, pid, gid) { return new Set(locks[axis].filter((l) => l.cycle_id === pid && l.group_id === gid).map((l) => l.subject_id)); },
    async insertGroupLock(axis, pid, gid, sid, band, by) { locks[axis].push({ cycle_id: pid, group_id: gid, subject_id: sid, band, locked_by: by }); },
    async adjustedBands(axis, sessionId, ids) {
      const out = new Map<number, string>();
      for (const a of t.adj[axis]) if (a.session_id === sessionId && ids.includes(a.subject_id) && !out.has(a.subject_id) && a.adjusted_band) out.set(a.subject_id, a.adjusted_band);
      return out;
    },
  };
  const mode: ModeStore = {
    async groupKey(gid) {
      const g = (world.pm_calibration_groups ?? []).find((r) => r.id === gid);
      if (!g) return 'none';
      const kept = [calibGroupModeKey(gid), `calib_group_rules:${gid}`, calibNobgceoKey(gid)].map((k) => settings.get(k) ?? null);
      const members = (world.pm_calibration_group_members ?? []).filter((r) => r.group_id === gid).map((r) => r.subject_id).sort((a, b) => a - b);
      return JSON.stringify([g.name, g.calibrator_id, kept, members]);
    },
    async setting(k) { return settings.get(k) ?? null; },
    async groupOf(sid) { return (world.pm_calibration_group_members ?? []).find((m) => m.subject_id === sid)?.group_id ?? null; },
    async groupName(gid) { return (world.pm_calibration_groups ?? []).find((g) => g.id === gid)?.name ?? null; },
    async members(gid) {
      const ids = (world.pm_calibration_group_members ?? []).filter((m) => m.group_id === gid).map((m) => m.subject_id);
      return world.users.filter((u) => ids.includes(u.id) && !u.left_at && u.role !== 'admin').map((u) => ({ id: u.id, business_group: u.business_group, company: u.company }));
    },
    async bgceoSeatsByBg() {
      const out = new Map<string, Set<number>>();
      for (const u of world.users) if ((u.bgceo_bg ?? '').trim() && !u.left_at && u.role !== 'admin') { const k = u.bgceo_bg!.trim(); out.set(k, (out.get(k) ?? new Set()).add(u.id)); }
      return out;
    },
    user: (id) => base.user(id) as Promise<GroupUser | null>,
    async putSetting(k, v) { settings.set(k, v); },
  };
  return { base, idx, tbox, reset, lockStore, mode, moves, locks, settings, kinds: () => hodSeatKinds(world, idx), tables: t };
}
