// Year-End slice 2c, part 1: a BU calibration group's potential lock, `calibration_bugroup_lock` (OneHR app.py @ cc994df2 L111820).
// The group's calibrator (or the super admin) locks the group's potential table at BU CEO level. Gate order is OneHR's, one for one:
// 404 no group; 403 not the calibrator / super; `leader_ability_off` for cg.lock (L14722, super exempt); `calib_tbox_step` (L12087: a named
// person's Save or the refusal of their direct lock); already locked (BEFORE the BG close, as OneHR does); `_bg_closed` (pot); the pot
// window only (`window_closed_tier("buceo","pot")`, never pm); an empty / unscored population; `_calib_curve_gate` (L12106: strict mode has
// no override; an override reason only logs when there is a breach); a named person's "save" (AFTER the curve gate, nothing locks); then
// the lock, the rating-record refresh, the activity row and the late-pass use.
// The shims (one OneHR function each) are `LockHooks`; the tables the route reads and writes are `LockStore`. `_lock_reply` (L101101) is `lockReply`.
import { type BuGroup, createMemoryGroupStore, type GroupWorld } from './yearend-calibration-group-service';
import { groupScopeKey } from './yearend-calibration-group-model';
import { isSuper } from './yearend-talent-move-model';
import { leaderTierAbility } from './yearend-permissions';
import { getOrCreateSession, leaderAbilityOff, type CalibSession, type MoveUser, type TalentMoveHooks, type TalentMoveStore } from './yearend-talent-move-service';

export const CALIB_TBOX_LOCK_MSG = 'Your calibration is locked once, on the Talent Box, after you save Performance and Potential. Save this table and go on to the next step.';
export const NOBODY_SCORED_MSG = 'Nobody in this group has a potential band yet, so there is nothing to calibrate. Locking it would tell the tier above that it was reviewed.';
const LOCKED_MSG = 'Calibration locked and submitted upward.';

export type Form = Readonly<Record<string, string | undefined>>;
export type Flash = [string, 'ok' | 'error'];
export type Ret = { redirect: string } | { aborted: number } | [Record<string, unknown>, number] | Record<string, unknown>;
export interface Reply { ret: Ret; flash: Flash[] }
export interface LockPerson { id: number; full_name: string | null; company: string | null }

export interface LockStore {
  base: TalentMoveStore;
  group(gid: number): BuGroup | null;
  calibTboxNamed(uid: number): Promise<boolean>;
  /** calib_tbox_scopes (L11945), the "grp" kind: [business_group, scope key] of each group this person is the calibrator of. */
  calibGroupScopes(uid: number): Promise<[string | null, string][]>;
  /** SELECT * FROM calibration_sessions WHERE cycle_id AND tier='buceo' AND business_group AND scope_key. */
  potSession(cycleId: number, bg: string | null, key: string): Promise<CalibSession | null>;
  /** UPDATE calibration_sessions SET locked_at=now, locked_by. */
  lockSession(id: number, by: number): Promise<void>;
}
export interface LockHooks {
  move: TalentMoveHooks;
  bgClosed(cycleId: number, bg: string | null, key: string): Promise<string | null>; // _bg_closed(db, "pot", cid, bg, key)
  windowClosedPot(key: string): Promise<string | null>; // window_closed_tier(db, "buceo", "pot", cid, scope=[key])
  potScopePopulation(bg: string | null, company: string, gid: number): Promise<LockPerson[]>; // _pot_scope_population
  calibScopeScored(pop: readonly LockPerson[], cycleId: number, session: CalibSession | null): Promise<boolean>; // _calib_scope_scored
  potCalibLockBreaches(pop: readonly LockPerson[], cycleId: number, session: CalibSession | null, key: string): Promise<string[]>; // _pot_calib_lock_breaches
  calibBreachMessage(breaches: readonly string[]): string; // _calib_breach_message
  calibLockStrict(): boolean; // calib_lock_strict
  recordRefresh(cycleId: number, ids: number[], what: string, uid: number): Promise<void>; // _rating_record_refresh
  lateAfterLock(u: MoveUser, tier: string, bg: string | null, key: string, scope: { scope_key: string }): Promise<void>; // _late_after_lock
  calibTboxSaveReply(u: MoveUser, cycleId: number, key: string, part: string, label: string, back: string, form: Form): Promise<Reply>; // calib_tbox_save_reply
}

/** _lock_reply (L101101): ajax=1 gets JSON (200 / 400), else a flash and a redirect. */
export function lockReply(form: Form, ok: boolean, msg: string, back: string, extra: Record<string, unknown> = {}): Reply {
  if (form.ajax === '1') return { ret: [{ ok, error: ok ? null : msg, ...extra }, ok ? 200 : 400], flash: [] };
  return { ret: { redirect: back }, flash: [[msg, ok ? 'ok' : 'error']] };
}
/** _pot_calib_back (L100017): a same-site /review/journey path in return_to, else the default. */
export function potCalibBack(form: Form, dflt: string): string {
  const rt = (form.return_to ?? '').trim();
  return rt.startsWith('/review/journey') && !rt.includes('//') && !rt.includes('\\') ? rt : dflt;
}
/** bu_group_label (L12407); display_company is the identity in the port (names come through unchanged). */
export const buGroupLabel = (g: BuGroup): string => {
  const us = g.units.length ? g.units : [g.company]; // `g.get("units") or [g["company"]]`
  return `${g.name} · ${us.length <= 2 ? us.join(' and ') : `${us.length} units`}`;
};
const pyStrip = (s: string): string => s.replace(/^\s+|\s+$/g, '');

export async function groupLock(s: LockStore, h: LockHooks, u: MoveUser, gid: number, cycleId: number, form: Form, tboxSave = form.tbox_save === '1'): Promise<Reply> {
  const grp = s.group(gid);
  if (!grp) return { ret: { aborted: 404 }, flash: [] };
  if (!(u.id === grp.calibrator_id || isSuper(u))) return { ret: { aborted: 403 }, flash: [] };
  const bg = grp.business_group; const key = groupScopeKey(grp.id);
  const back = potCalibBack(form, `/review_journey/bu_unit=${key}/stage=calibration_pot/view=bu`);
  const lo = await leaderAbilityOff(s.base, h.move, u, leaderTierAbility('buceo', 'lock', key));
  if (lo) return lockReply(form, false, lo, back);
  // calib_tbox_step (L12087)
  let tb: 'save' | 'refuse' | null = null;
  if (await s.calibTboxNamed(u.id)) {
    const mine = await s.calibGroupScopes(u.id);
    if (mine.some(([b, k]) => b === bg && k === key)) tb = tboxSave ? 'save' : 'refuse';
  }
  if (tb === 'refuse') return lockReply(form, false, CALIB_TBOX_LOCK_MSG, back);
  let row = await s.potSession(cycleId, bg, key);
  if (row?.locked_at) {
    if (form.ajax === '1') return { ret: { ok: true, already: true }, flash: [] };
    return lockReply(form, false, 'Already locked.', back);
  }
  const bgc = await h.bgClosed(cycleId, bg, key);
  if (bgc) return lockReply(form, false, bgc, back);
  const w = await h.windowClosedPot(key);
  if (w) return lockReply(form, false, w, back);
  const population = await h.potScopePopulation(bg, grp.company, grp.id);
  if (!(await h.calibScopeScored(population, cycleId, row))) return lockReply(form, false, NOBODY_SCORED_MSG, back);
  const blk = await h.potCalibLockBreaches(population, cycleId, row, key);
  // _calib_curve_gate (L12106)
  const ovr = h.calibLockStrict() ? '' : pyStrip(form.override_reason ?? '');
  if (blk.length && !ovr) return lockReply(form, false, h.calibBreachMessage(blk), back);
  if (blk.length && ovr) await s.base.log({ user_id: u.id, action: 'calibration_override', detail: `BU group ${grp.name} potential off-framework: ${Array.from(ovr).slice(0, 200).join('')}`, target_user_id: null });
  if (tb === 'save') return h.calibTboxSaveReply(u, cycleId, key, 'potential', buGroupLabel(grp), back, form);
  row = await getOrCreateSession(s.base, 'pot', cycleId, 'buceo', key, bg, buGroupLabel(grp));
  await s.lockSession(row.id, u.id);
  await h.recordRefresh(cycleId, population.map((p) => p.id), 'pot_calib_lock_buceo', u.id);
  await s.base.log({ user_id: u.id, action: 'calibration_lock', detail: `Calibration group locked: ${buGroupLabel(grp)}`, target_user_id: null });
  await h.lateAfterLock(u, 'buceo', bg, key, { scope_key: key });
  return lockReply(form, true, LOCKED_MSG, back);
}

/** An in-memory lock store over the group store's tables (tests; synthetic rows only). */
export function createMemoryLockStore(world: GroupWorld, now: () => string, periodId: number, cycleId: number): LockStore & { tables: ReturnType<typeof createMemoryGroupStore>['base']['tables'] } {
  const gs = createMemoryGroupStore(world, now, periodId, cycleId);
  const t = gs.base.tables;
  return {
    base: gs.base, tables: t,
    group: (gid) => gs.reset.group(gid),
    calibTboxNamed: (uid) => gs.tbox.calibTboxNamed(uid),
    async calibGroupScopes(uid) {
      return (world.calib_bu_groups ?? []).filter((g) => g.active !== 0 && g.calibrator_id === uid).sort((a, b) => a.id - b.id).map((g) => [g.business_group, groupScopeKey(g.id)] as [string | null, string]);
    },
    async potSession(c, bg, key) { return t.sessions.pot.find((x) => x.cycle_id === c && x.tier === 'buceo' && x.business_group === bg && x.scope_key === key) ?? null; },
    async lockSession(id, by) { const r = t.sessions.pot.find((x) => x.id === id)!; r.locked_at = now(); r.locked_by = by; },
  };
}
