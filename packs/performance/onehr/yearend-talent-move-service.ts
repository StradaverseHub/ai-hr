/**
 * Year-End slice 1 — THE Talent Box move (`_talent_box_apply`, app.py L108375 at cc994df2) and the super admin's band
 * remark gate (`_super_band_remark_gate`, L46267), with the writers they reach: the calibration sessions and adjustment
 * upserts (`_pm_calib_get_or_create_session` L44936, `_pm_calib_upsert_adjustment` L44952,
 * `_get_or_create_calibration_session` L30908, `_calibration_upsert_adjustment` L30943), the Group People row rules
 * (`_gp_*` L30823..L30923), the leader ability check (`leader_can` L14682, `leader_ability_off` L14722, `_leader_off`
 * L14646) and the audit line (`log_activity` L8580 with `_with_super_remark`).
 *
 * Follows OneHR's current setting (Chris 7 Dec 2026). Held to OneHR's own Python by scripts/onehr-parity/yearend_1.py and
 * test/onehr-yearend-1.test.ts. The store is an interface: the Postgres side comes at the merge with the HR master (as
 * core-read-store.ts); `createMemoryTalentMoveStore` serves the tests.
 *
 * The rules that belong to later slices come in through `TalentMoveHooks` (rounds and limits are slice 3, the late pass
 * slice 4, the Chairman slice 7); each hook names the OneHR function it stands for. Every move is a signed-in person's
 * own click (Chris 27 Nov: no AI calibration runs unasked): nothing here is called from a timer.
 */
import {
  CALIB_AXIS_TIERS, GP_ROW_REMARK_MSG, LOCKED_MSG, NOT_IN_SCOPE_MSG, CHOOSE_PERF_MSG, CHOOSE_POT_MSG, NOTHING_MSG,
  NO_CHANGE_MSG, PM_BAND_ORDER, STORE_TEXT_REFUSAL, TALENT_POTENTIAL_ORDER, TB_ROUND_REMARK_ENDPOINTS, GRADEH_PATHS,
  calibRemarkOver, calibSelfMsg, gcReadsOnlyMsg, gpPrevKeep, gpRemarkIsNew, isSuper, pyInt, superBandAction,
  superBandRemark, talentCategory, withSuperRemark,
} from './yearend-talent-move-model';
import { round2MoveGate, round2OpenNote, round2R1GpTake, round2RemarkOf, type Round2Env, type Round2Store } from './yearend-tbox-round2-service';
import { LEADER_ABILITY_LABEL, leaderTierAbility } from './yearend-permissions';

export interface MoveUser { id: number; role: string | null; admin_bg: string | null; full_name: string | null; company: string | null }
export type Axis = 'perf' | 'pot';
export interface CalibSession { id: number; cycle_id: number; tier: string; scope_key: string; business_group: string | null; scope_label: string | null; locked_at: string | null; locked_by?: number | null }
export interface CalibAdjustment {
  id: number; session_id: number; subject_id: number; original_band: string | null; adjusted_band: string | null;
  justification: string | null; adjusted_by: number | null; adjusted_at: string | null; seen_band: string | null;
  pinned: string | null; gp_set: number | null; gp_prev: string | null;
}
export interface ActivityRow { user_id: number; action: string; detail: string | null; target_user_id: number | null }

/** The tables the move reads and writes. `perf` = pm_calibration_*, `pot` = calibration_*. */
export interface TalentMoveStore {
  user(id: number): Promise<MoveUser | null>;
  /** `_leader_off`: stored allowed=0 keys, plus default-off keys with no stored allowed=1. */
  leaderOff(): Promise<ReadonlySet<string>>;
  session(axis: Axis, cycleId: number, tier: string, scopeKey: string): Promise<CalibSession | null>;
  createSession(axis: Axis, s: Omit<CalibSession, 'id' | 'locked_at'>): Promise<void>;
  adjustment(axis: Axis, sessionId: number, subjectId: number): Promise<CalibAdjustment | null>;
  adjustmentById(axis: Axis, id: number): Promise<CalibAdjustment | null>;
  insertAdjustment(axis: Axis, a: Omit<CalibAdjustment, 'id' | 'adjusted_at' | 'pinned' | 'gp_prev'>): Promise<void>;
  /** UPDATE … adjusted_at=now, pinned=NULL. */
  updateAdjustment(id: number, axis: Axis, a: Pick<CalibAdjustment, 'adjusted_band' | 'justification' | 'seen_band' | 'adjusted_by' | 'gp_set' | 'gp_prev'>): Promise<void>;
  updateSeen(axis: Axis, id: number, seen: string): Promise<void>;
  /** `_gp_row_of`: the newest gp_set=1 row for the person in these sessions. */
  gpRowOf(axis: Axis, sessionIds: readonly number[], subjectId: number): Promise<Pick<CalibAdjustment, 'adjusted_band' | 'justification'> | null>;
  groupLocked(axis: Axis, periodId: number, groupId: number, subjectId: number): Promise<boolean>;
  /** `_tb_round_remark_of`: an opened (mode set), unlocked round's remark. */
  roundRemark(roundId: number): Promise<string | null>;
  log(row: ActivityRow): Promise<void>;
}

export interface TalentBoxRow { userId: number; perf_band: string | null; pot_band: string | null; overall: string | null }
export interface RoundGate { super_ok?: boolean; remark?: string | null }
export interface MoveCtx {
  scope_key: string; business_group: string | null; scope_label: string; grp?: unknown; tbx?: unknown;
  period: { id: number }; cycle_id: number;
  population: readonly { id: number; full_name: string | null; company: string | null }[];
  pm_session: CalibSession | null; pot_session: CalibSession | null;
}

/**
 * Slice 3b-1: the four Round 2 rules of the hooks, bound to the Round 2 service (one batched read per call). A caller
 * spreads these over its other hooks: `{ ...other, ...round2Hooks(store, env) }`. The move context carries the same
 * period, business group and population the Round 2 model reads, so the argument passes through unchanged.
 */
export function round2Hooks(store: Round2Store, env: Round2Env): Pick<TalentMoveHooks, 'roundMoveGate' | 'r1GpTake' | 'roundOpenNote'> {
  return {
    roundMoveGate: (u, tier, ctx, subjectId) => round2MoveGate(store, env, u, tier, ctx as never, subjectId) as Promise<[RoundGate | null, string | null]>,
    r1GpTake: (u, ctx, subjectId, just, behalf) => round2R1GpTake(store, env, u, ctx as never, subjectId, just, behalf),
    roundOpenNote: (u, ctx) => round2OpenNote(store, env, u, ctx as never),
  };
}
/** `store.roundRemark` for the band-remark gate: `_tb_round_remark_of` (an opened, unlocked round's remark) over the Round 2 store. */
export function round2RemarkReader(store: Round2Store, env: Round2Env): (roundId: number) => Promise<string | null> {
  return (roundId) => round2RemarkOf(store, env, roundId);
}

/** The rules owned by other slices, each standing for one OneHR function. */
export interface TalentMoveHooks {
  offlineRefusal(ctx: MoveCtx, subjectId: number): Promise<string | null>; // tb_offline_move_refusal
  moduleOffMsg(periodId: number): Promise<string | null>; // _module_off_msg("tm", "calibration")
  cgTboxMove(u: MoveUser, ctx: MoveCtx, subjectId: number, perf: string | null, pot: string | null, just: string | null): Promise<[boolean, string]>; // _cg_tbox_move
  roundMoveGate(u: MoveUser, tier: string, ctx: MoveCtx, subjectId: number): Promise<[RoundGate | null, string | null]>; // _tb_round_move_gate
  r1GpTake(u: MoveUser, ctx: MoveCtx, subjectId: number, just: string | null, behalf: boolean): Promise<[string | null, false | 'before' | 'after', string | null]>; // _tb_r1_gp_take
  r1GpRecords(u: MoveUser, ctx: MoveCtx, subjectId: number): Promise<void>; // _tb_r1_gp_records
  windowClosedTier(tier: string, ctx: MoveCtx): Promise<string | null>; // window_closed_tier(tier, "both", _late_ctx_scopes(ctx))
  unitOut(u: MoveUser): Promise<{ label: string } | null>; // unit_out (_leader_unit_out)
  activeCycleName(): Promise<string | null>; // active_cycle()["name"]
  buLockOf(subjectId: number, periodId: number): Promise<string | null>; // _tb_bu_lock_of
  roundOpenNote(u: MoveUser, ctx: MoveCtx): Promise<string>; // _tb_round_open_note
  gcReadsOnly(subjectId: number): Promise<string | null>; // gc_reads_only
  bgClosed(periodId: number, businessGroup: string | null, scope: string | null): Promise<string | null>; // _bg_closed(db, "both", …)
  talentBoxRows(ctx: MoveCtx): Promise<TalentBoxRow[]>; // talent_box_rows
  ratioRefusal(ctx: MoveCtx, tier: string, rows: TalentBoxRow[], subjectId: number, perf: string | null, pot: string | null): Promise<string | null>; // tb_ratio_move_refusal over tb_counted_rows(…, "ratio")
  prerunOnEvent(periodId: number, ids: number[], what: string): Promise<void>; // _prerun_on_event
  storedTextRefusal(text: string, who: string): unknown; // ai_draft.stored_text_refusal (source-screen.ts)
  /** g.super_band_remark: the gate's checked remark for this request, else null. */
  superRemarkNow(): string | null;
}

/** GPRowRemarkRequired (OneHR raises it from the writers' safety net, `_gp_writer_check`). */
export class GPRowRemarkRequired extends Error {
  constructor() { super(GP_ROW_REMARK_MSG); this.name = 'GPRowRemarkRequired'; }
}

// ---- leader ability (leader_can L14682, leader_ability_off L14722) ----
// The Chairman's tick (_chair_off_ability) is slice 7: with ONEHR_CHAIR off (as production) it never applies.
export async function leaderCan(store: TalentMoveStore, h: TalentMoveHooks, u: MoveUser, ability: string | null): Promise<boolean> {
  if (!ability || u.role === 'admin') return true;
  if (!ability.startsWith('ec.') && (await h.unitOut(u))) return false;
  return !(await store.leaderOff()).has(ability);
}
export async function leaderAbilityOff(store: TalentMoveStore, h: TalentMoveHooks, u: MoveUser, ability: string | null): Promise<string | null> {
  if (await leaderCan(store, h, u, ability)) return null;
  const x = await h.unitOut(u);
  if (x) return `${x.label} isn't taking part in ${(await h.activeCycleName()) ?? 'this cycle'}, so there's nothing for you to do in it.`;
  return `${LEADER_ABILITY_LABEL[ability ?? ''] ?? 'This'} is switched off for your role in OneHR.`;
}

// ---- Group People rows ----
/** _gp_actor_keeps (L30823): the system (no actor) or a super admin keeps Group People's mark on a same-band write. */
async function gpActorKeeps(store: TalentMoveStore, actorId: number | null): Promise<boolean> {
  return actorId === null || isSuper(await store.user(actorId));
}
/** _gp_row_move_refusal (L30878): THE gate for an owner moving a band Group People set. */
async function gpRowMoveRefusal(store: TalentMoveStore, axis: Axis, sessionIds: number[], subjectId: number, actor: MoveUser | null, remark: string | null, newBand: string): Promise<string | null> {
  if (actor === null || isSuper(actor)) return null;
  const sids = sessionIds.filter(Boolean);
  const gp = sids.length && subjectId ? await store.gpRowOf(axis, sids, subjectId) : null;
  if (!gp || (newBand || '') === (gp.adjusted_band || '')) return null;
  return gpRemarkIsNew(remark, gp) ? null : GP_ROW_REMARK_MSG;
}
/** _gp_writer_check (L30890): "skip" on a no-remark re-save of Group People's band; throws when it moves it. */
async function gpWriterCheck(store: TalentMoveStore, axis: Axis, rowId: number, adjustedBand: string, justification: string | null, actorId: number | null): Promise<'skip' | null> {
  if (actorId === null || !rowId) return null;
  const r = await store.adjustmentById(axis, rowId);
  if (!r || r.gp_set !== 1 || isSuper(await store.user(actorId))) return null;
  if (gpRemarkIsNew(justification, r)) return null;
  if ((adjustedBand || '') === (r.adjusted_band || '')) return 'skip';
  throw new GPRowRemarkRequired();
}

// ---- the writers ----
export async function getOrCreateSession(store: TalentMoveStore, axis: Axis, cycleId: number, tier: string, scopeKey: string, bg: string | null, label: string): Promise<CalibSession> {
  const row = await store.session(axis, cycleId, tier, scopeKey);
  if (row) return row;
  await store.createSession(axis, { cycle_id: cycleId, tier, scope_key: scopeKey, business_group: bg, scope_label: label });
  return (await store.session(axis, cycleId, tier, scopeKey))!;
}

/**
 * _pm_calib_upsert_adjustment (L44952) for `perf` and _calibration_upsert_adjustment (L30943) for `pot`: the same body,
 * except that the performance writer's seen_band is `original_band` (no seen_band argument on this path) and the
 * potential writer's is always `original_band`. original_band is written once, on the first adjustment.
 */
export async function upsertAdjustment(store: TalentMoveStore, h: TalentMoveHooks, axis: Axis, sessionId: number, subjectId: number, original: string, adjusted: string, justification: string | null, actorId: number | null, gp: boolean): Promise<void> {
  const seen = original;
  if (!justification && h.superRemarkNow()) justification = h.superRemarkNow();
  const existing = await store.adjustment(axis, sessionId, subjectId);
  if (existing && (await gpWriterCheck(store, axis, existing.id, adjusted, justification, actorId)) === 'skip') {
    await store.updateSeen(axis, existing.id, seen || '');
    return;
  }
  if (existing) {
    const gpSet = gp ? 1 : ((adjusted || '') === (existing.adjusted_band || '') && (await gpActorKeeps(store, actorId)) ? existing.gp_set : null);
    await store.updateAdjustment(existing.id, axis, {
      adjusted_band: adjusted, justification, seen_band: seen || '', adjusted_by: actorId, gp_set: gpSet, gp_prev: gpPrevKeep(existing, gp, gpSet),
    });
  } else {
    await store.insertAdjustment(axis, {
      session_id: sessionId, subject_id: subjectId, original_band: original, adjusted_band: adjusted, justification,
      adjusted_by: actorId, seen_band: seen || '', gp_set: gp ? 1 : null,
    });
  }
}

export interface MoveOptions { fit?: boolean; gp?: boolean; behalf?: boolean }

/** _talent_box_apply (L108375): THE Talent Box move, in OneHR's refusal order. Returns [ok, message]. */
export async function talentBoxApply(
  store: TalentMoveStore, h: TalentMoveHooks, u: MoveUser, tier: string, ctx: MoveCtx, subjectId: number,
  newPerf: string | null, newPot: string | null, justification: string | null, opts: MoveOptions = {},
): Promise<[boolean, string]> {
  const fit = !!opts.fit;
  const ofm = await h.offlineRefusal(ctx, subjectId);
  if (ofm) return [false, ofm];
  let gp = !!opts.gp && isSuper(u);
  const mo = await h.moduleOffMsg(ctx.period.id);
  if (mo) return [false, mo];
  if (ctx.tbx && !fit) return h.cgTboxMove(u, ctx, subjectId, newPerf, newPot, justification);
  const [rnd, rerr] = await h.roundMoveGate(u, tier, ctx, subjectId);
  if (rerr) return [false, rerr];
  const adminRound = !!(rnd && rnd.super_ok);
  let r1gp: false | 'before' | 'after' = false;
  if (tier === 'bgceo' && !(fit || gp || rnd) && isSuper(u)) {
    const [why1, took, just] = await h.r1GpTake(u, ctx, subjectId, justification, !!opts.behalf);
    r1gp = took;
    justification = just;
    if (why1) return [false, why1];
    gp = gp || !!r1gp;
  }
  if (!(adminRound || r1gp === 'after') && ((ctx.pm_session && ctx.pm_session.locked_at) || (ctx.pot_session && ctx.pot_session.locked_at))) {
    return [false, LOCKED_MSG];
  }
  const w = adminRound || gp ? null : await h.windowClosedTier(tier, ctx);
  if (w) return [false, w];
  const lo = gp ? null : await leaderAbilityOff(store, h, u, leaderTierAbility(tier, 'move', ctx));
  if (lo) return [false, lo];
  const actor = u.id;
  const over = calibRemarkOver(tier, justification);
  if (over) return [false, over];

  if (subjectId === u.id) return [false, calibSelfMsg(tier)];
  const subject = ctx.population.find((p) => p.id === subjectId);
  if (!subject) return [false, NOT_IN_SCOPE_MSG];
  if (tier === 'group') {
    const gid = pyInt(ctx.scope_key);
    if (gid === null) throw new Error(`invalid literal for int(): ${ctx.scope_key}`);
    for (const [ax, axis, nw] of [['performance', 'perf', newPerf], ['potential', 'pot', newPot]] as const) {
      if (nw && (await store.groupLocked(axis, ctx.period.id, gid, subjectId))) {
        return [false, `${subject.full_name}'s ${ax} call is locked: the super admin decides the final band now.`];
      }
    }
  }
  const bul = tier === 'bgceo' && !(adminRound || r1gp === 'after') ? await h.buLockOf(subjectId, ctx.period.id) : null;
  if (bul) {
    const note = tier === 'bgceo' ? await h.roundOpenNote(u, ctx) : '';
    return [false, note ? `${bul} is locked; ${note}` : `${bul} is locked — its people can't be moved now.`];
  }
  const gro = tier === 'bgceo' ? await h.gcReadsOnly(subjectId) : null;
  if (gro) return [false, gcReadsOnlyMsg(subject.full_name ?? '', gro)];
  const bgc = tier === 'buceo' ? await h.bgClosed(ctx.period.id, ctx.business_group, ctx.grp ? subject.company : ctx.scope_key) : null;
  if (bgc) return [false, bgc];

  if (adminRound && !(justification ?? '').trim()) justification = rnd!.remark || justification;
  if (h.storedTextRefusal((justification ?? '').trim(), 'manager')) return [false, STORE_TEXT_REFUSAL];
  if (newPerf && !(PM_BAND_ORDER as readonly string[]).includes(newPerf)) return [false, CHOOSE_PERF_MSG];
  if (newPot && !(TALENT_POTENTIAL_ORDER as readonly string[]).includes(newPot)) return [false, CHOOSE_POT_MSG];
  if (!newPerf && !newPot) return [false, NOTHING_MSG];

  const allRows = await h.talentBoxRows(ctx);
  const row = allRows.find((r) => r.userId === subjectId);
  if (!row) throw new Error('StopIteration: no Talent Box row for the subject');

  // No moves cap (Chris 18 Nov); a FULL status takes nobody more. The super admin and the AI fit are exempt.
  if (!(fit || isSuper(u))) {
    const full = await h.ratioRefusal(ctx, tier, allRows, subjectId, newPerf, newPot);
    if (full) return [false, full];
  }
  for (const [axis, nw, cur, sess] of [['perf', newPerf, row.perf_band, ctx.pm_session], ['pot', newPot, row.pot_band, ctx.pot_session]] as const) {
    if (nw && nw !== cur) {
      const g = await gpRowMoveRefusal(store, axis, sess ? [sess.id] : [], subjectId, u, justification, nw);
      if (g) return [false, g];
    }
  }

  const changed: string[] = [];
  if (newPerf && newPerf !== row.perf_band) {
    // PM's own rule: no final rating and no band set by a tier = nothing to move, except for the HOD / BU CEO axis tiers.
    if (!row.overall && !row.perf_band && !(CALIB_AXIS_TIERS as readonly string[]).includes(tier)) {
      return [false, `${subject.full_name}'s performance rating isn't final yet — every KPI line has to be approved first.`];
    }
    const sess = await getOrCreateSession(store, 'perf', ctx.period.id, tier, ctx.scope_key, ctx.business_group, ctx.scope_label);
    await upsertAdjustment(store, h, 'perf', sess.id, subjectId, row.perf_band || '', newPerf, justification, actor, gp);
    changed.push(`performance ${row.perf_band || 'none'} → ${newPerf}`);
  }
  if (newPot && newPot !== row.pot_band) {
    const sess = await getOrCreateSession(store, 'pot', ctx.cycle_id, tier, ctx.scope_key, ctx.business_group, ctx.scope_label);
    await upsertAdjustment(store, h, 'pot', sess.id, subjectId, row.pot_band || '', newPot, justification, actor, gp);
    changed.push(`potential ${row.pot_band || 'none'} → ${newPot}`);
  }
  if (!changed.length) return [true, NO_CHANGE_MSG];
  if (r1gp === 'after') await h.r1GpRecords(u, ctx, subjectId);
  await h.prerunOnEvent(ctx.period.id, [subjectId], 'talent_box_move');
  const detail = `${subject.full_name} (${ctx.scope_label}): ${changed.join('; ')}`
    + (rnd ? `; Round 2 (${adminRound ? 'Group People re-placed it' : "the BG CEO's"})` : '')
    + (r1gp === 'after' ? '; Round 1 (Group People moved it after the lock)' : '')
    + (r1gp === 'before' ? '; Round 1, moved by Group People (super admin) for the BG CEO, before the lock' : '')
    + (gp ? `; set by Group People (remark: ${(justification ?? '').trim()})` : '');
  await store.log({ user_id: actor, action: 'talent_box_move', detail: withSuperRemark(detail, h.superRemarkNow()), target_user_id: subjectId });
  const cat = talentCategory(newPerf || row.perf_band, newPot || row.pot_band);
  return [true, `${subject.full_name} moved${cat ? ` to ${cat}` : ''}.`];
}

// ---- the super admin's band remark gate (L46267) ----
export interface GateRequest {
  method: string; endpoint: string; path: string; userId: number | null;
  form: Readonly<Record<string, string | undefined>>; json?: Record<string, unknown> | null; headers?: Readonly<Record<string, string>>;
}
export type GateResult =
  | { kind: 'pass'; remark: string | null }
  | { kind: 'json'; status: 400; body: { ok: false; error: string } }
  | { kind: 'redirect'; flash: string };

/**
 * `_super_band_remark_gate`: before a band-moving route runs, a super admin must give a remark; it is kept (`remark`)
 * for the audit rows and band rows the action writes. Anyone else, a GET, or a non-band action passes untouched.
 */
export async function superBandRemarkGate(store: TalentMoveStore, rq: GateRequest, gradehOn: boolean, storedTextRefusal: (t: string, who: string) => unknown): Promise<GateResult> {
  if (rq.method !== 'POST' || !rq.userId || !superBandAction(rq.endpoint, rq.form)) return { kind: 'pass', remark: null };
  if (GRADEH_PATHS.some((x) => rq.path === x || rq.path.startsWith(`${x}/`)) && !gradehOn) return { kind: 'pass', remark: null };
  const me = await store.user(rq.userId);
  if (!me || !isSuper(me)) return { kind: 'pass', remark: null };
  const isJson = rq.json != null;
  let raw: unknown = rq.form.remark || rq.form.override_reason;
  if (raw === undefined && isJson) raw = (rq.json ?? {}).remark;
  if (!(typeof raw === 'string' ? raw : '').trim() && TB_ROUND_REMARK_ENDPOINTS.has(rq.endpoint)) {
    const rid = pyInt(rq.form.round_id);
    raw = rid === null ? null : await store.roundRemark(rid);
  }
  const [remark, err] = superBandRemark(typeof raw === 'string' ? raw : null, storedTextRefusal);
  if (err) {
    const xr = rq.headers?.['X-Requested-With'];
    if (xr === 'XMLHttpRequest' || xr === 'fetch' || isJson) return { kind: 'json', status: 400, body: { ok: false, error: err } };
    return { kind: 'redirect', flash: err };
  }
  return { kind: 'pass', remark };
}

// ---- an in-memory store (tests; synthetic rows only) ----
export interface MemoryWorld {
  users?: MoveUser[]; pm_calibration_sessions?: CalibSession[]; calibration_sessions?: CalibSession[];
  pm_calibration_adjustments?: Partial<CalibAdjustment>[]; calibration_adjustments?: Partial<CalibAdjustment>[];
  pm_group_locks?: { cycle_id: number; group_id: number; subject_id: number }[];
  pot_group_locks?: { cycle_id: number; group_id: number; subject_id: number }[];
  leader_role_access?: { ability: string; allowed: number }[];
  tb_rounds?: { id: number; remark: string | null; mode: string | null; locked_at: string | null }[];
}
export function createMemoryTalentMoveStore(world: MemoryWorld, now: () => string, defaultOff: ReadonlySet<string> = new Set()) {
  const adjCols = (a: Partial<CalibAdjustment>): CalibAdjustment => ({
    id: 0, session_id: 0, subject_id: 0, original_band: null, adjusted_band: null, justification: null, adjusted_by: null,
    adjusted_at: null, seen_band: null, pinned: null, gp_set: null, gp_prev: null, ...a,
  });
  const t = {
    users: [...(world.users ?? [])],
    sessions: { perf: (world.pm_calibration_sessions ?? []).map((s) => ({ ...s })), pot: (world.calibration_sessions ?? []).map((s) => ({ ...s })) },
    adj: { perf: (world.pm_calibration_adjustments ?? []).map(adjCols), pot: (world.calibration_adjustments ?? []).map(adjCols) },
    activity: [] as ActivityRow[],
  };
  const nextId = (rows: { id: number }[]) => rows.reduce((m, r) => Math.max(m, r.id), 0) + 1;
  const store: TalentMoveStore & { tables: typeof t } = {
    tables: t,
    async user(id) { return t.users.find((x) => x.id === id) ?? null; },
    async leaderOff() {
      const rows = world.leader_role_access ?? [];
      const off = new Set(rows.filter((r) => !r.allowed).map((r) => r.ability));
      const on = new Set(rows.filter((r) => r.allowed).map((r) => r.ability));
      for (const k of defaultOff) if (!on.has(k)) off.add(k);
      return off;
    },
    async session(axis, cycleId, tier, scopeKey) {
      return t.sessions[axis].find((s) => s.cycle_id === cycleId && s.tier === tier && s.scope_key === scopeKey) ?? null;
    },
    async createSession(axis, s) { t.sessions[axis].push({ ...s, id: nextId(t.sessions[axis]), locked_at: null }); },
    async adjustment(axis, sid, subj) { return t.adj[axis].find((a) => a.session_id === sid && a.subject_id === subj) ?? null; },
    async adjustmentById(axis, id) { return t.adj[axis].find((a) => a.id === id) ?? null; },
    async insertAdjustment(axis, a) { t.adj[axis].push(adjCols({ ...a, id: nextId(t.adj[axis]), adjusted_at: now() })); },
    async updateAdjustment(id, axis, a) {
      const r = t.adj[axis].find((x) => x.id === id)!;
      Object.assign(r, a, { pinned: null, adjusted_at: now() });
    },
    async updateSeen(axis, id, seen) { t.adj[axis].find((x) => x.id === id)!.seen_band = seen; },
    async gpRowOf(axis, sids, subj) {
      const rows = t.adj[axis].filter((a) => sids.includes(a.session_id) && a.subject_id === subj && a.gp_set === 1)
        .sort((a, b) => (b.adjusted_at ?? '').localeCompare(a.adjusted_at ?? ''));
      return rows[0] ? { adjusted_band: rows[0].adjusted_band, justification: rows[0].justification } : null;
    },
    async groupLocked(axis, periodId, gid, subj) {
      return ((axis === 'perf' ? world.pm_group_locks : world.pot_group_locks) ?? [])
        .some((l) => l.cycle_id === periodId && l.group_id === gid && l.subject_id === subj);
    },
    async roundRemark(id) { return (world.tb_rounds ?? []).find((r) => r.id === id && r.mode != null && r.locked_at == null)?.remark ?? null; },
    async log(row) { t.activity.push(row); },
  };
  return store;
}
