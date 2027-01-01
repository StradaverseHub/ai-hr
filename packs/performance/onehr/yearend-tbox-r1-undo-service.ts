// Year-End slice 4e: the undo of the AI Round 1 calibration (OneHR app.py @ cc994df2: `_tb_r1_late_units` L110547, `_tb_r1_autofit_revert`
// L110613, `_tb_r1_revert_check` L110632, `_tb_r1_revert_apply` L110666, `_tb_r1_scope_units` L109930). Pure rules over a store; the
// Round 2 / unit rules are the round-2 model's (`roundCtx`, `roundLocked`, `roundReleased`, `roundRowsOf`, `roundState`, `unitMembers`,
// `buLabel`): never a second copy. Reads are batched; no query takes an empty IN list.
import {
  buLabel, isSuper, roundCtx, roundLocked, roundReleased, roundRowsOf, roundState, unitMembers,
  type R2Ctx, type R2Ports, type R2User,
} from './yearend-tbox-round2-model';
import { tbUnitKey } from './yearend-tbox-round2-read-service';

/** Appended to an unlock's refusal / the give-pass refusal: how to carry on without the undo. */
export const R1_UNTICK_UNLOCK = ' Untick its undo to unlock alone.';
export const R1_UNTICK = ' Untick it to give the pass alone.';

export interface R1Move { id: number; axis: string; subject_id: number; band_to: string | null }
export interface R1Adjustment { id: number; adjusted_by: number | null; adjusted_band: string | null }

/**
 * Every write here (deleteAdjustment, markMove, markFit, log) lands inside the CALLER's open transaction (the unlock's, shared with its own writes): the
 * store never begins, commits or rolls back on its own except `commit()`, which the Give-pass route and `autofitRevert` (the Undo button's wrapper) call; the real store has no rollback, so an error leaving nothing written depends on the request's own transaction. Reads of a missing session give null:
 * `adjustment(axis, null, id)` is null, and `revertApply` does not even ask when the BG has no session for that axis.
 */
export interface R1Store {
  /** tb_r1_fit_done.company WHERE period_id, business_group, auto=1, reverted_at IS NULL (a missing table = []). */
  autoFits(pid: number, bg: string): Promise<string[]>;
  /** One such live auto fit row exists for the unit. */
  fitExists(pid: number, bg: string, company: string): Promise<boolean>;
  /** bu_group(db, gid): the group's business group and unit keys, or null. */
  groupUnits(gid: string): Promise<{ business_group: string; units: readonly string[] } | null>;
  /** tb_r1_autofit_moves not yet reverted, ORDER BY id. */
  pendingMoves(pid: number, bg: string, company: string): Promise<R1Move[]>;
  /** The performance (axis 'perf', pm_calibration_adjustments) or potential (calibration_adjustments) row of a person in a session. */
  adjustment(axis: string, sessionId: number | null, subjectId: number): Promise<R1Adjustment | null>;
  /** DELETE the row WHERE id AND adjusted_by IS NULL. */
  deleteAdjustment(axis: string, id: number): Promise<void>;
  /** UPDATE the move: reverted_at = now, reverted_by, and kept=1 when the BG CEO's own band stays. */
  markMove(id: number, by: number, kept: boolean): Promise<void>;
  /** UPDATE tb_r1_fit_done SET reverted_at, reverted_by, revert_reason for the unit. */
  markFit(pid: number, bg: string, company: string, by: number, reason: string): Promise<void>;
  /** `_leader_log`: an activity_log row of the actor, target none. */
  log(userId: number, action: string, detail: string): Promise<void>;
  commit(): void;
}
export interface R1Hooks {
  /** `_prerun_on_event(db, pid, ids, event)`; a failure raises. */
  preRun(pid: number, ids: readonly number[], event: string): Promise<void>;
}
export interface R1Prep { ctx: R2Ctx; pid: number; bg: string; key: string; label: string; reason: string; via?: string }
export interface R1LateUnit { unit: string; label: string }
export interface R1Ops {
  lateUnits(bg: string | null, scopeKey: string | null): Promise<R1LateUnit[]>;
  revertCheck(me: R2User, bg: string, unit: string, reason: string | null): Promise<[R1Prep | null, string | null]>;
  revertApply(me: R2User & { id: number }, prep: R1Prep): Promise<string>;
}

const S = (n: number): string => (n === 1 ? '' : 's');

/** `_tb_r1_scope_units`: the unit keys a scope covers (a group's units, or the one unit). */
export async function scopeUnits(store: R1Store, bg: string, scopeKey: string | null): Promise<Set<string>> {
  const k = String(scopeKey ?? '');
  if (k.startsWith('grp:')) {
    const g = await store.groupUnits(k.slice(4));
    return g && g.business_group === bg ? new Set(g.units) : new Set();
  }
  return k ? new Set([k]) : new Set();
}

export function createR1Ops(p: R2Ports, store: R1Store, hooks: R1Hooks): R1Ops {
  /** `_tb_r1_late_units`: the live AI fits of the business group that touch the scope. Its ctx has NO cycle_id (joins read at the period id). */
  async function lateUnits(bg: string | null, scopeKey: string | null): Promise<R1LateUnit[]> {
    if (!bg || !scopeKey) return [];
    const period = p.activePeriod();
    if (!period) return [];
    const fits = await store.autoFits(period.id, bg);
    if (!fits.length) return [];
    const covered = await scopeUnits(store, bg, scopeKey);
    const ctx: R2Ctx = { period, business_group: bg, population: [] };
    const out: R1LateUnit[] = [];
    for (const key of fits) {
      const reach = [...unitMembers(p, ctx, key), key];
      if (reach.some((m) => covered.has(m))) out.push({ unit: key, label: buLabel(p, bg, key) || key });
    }
    return out.sort((a, b) => { const x = a.label.toLowerCase(); const y = b.label.toLowerCase(); return x < y ? -1 : x > y ? 1 : 0; });
  }

  /** `_tb_r1_revert_check`: (prep, null) when the unit's AI calibration can be undone, else (null, why). */
  async function revertCheck(me: R2User, bg: string, unit: string, reasonIn: string | null): Promise<[R1Prep | null, string | null]> {
    if (!isSuper(me)) return [null, 'Only the super admin undoes the AI calibration.'];
    const reason = (reasonIn ?? '').replace(/^\s+|\s+$/g, '');
    if (!reason) return [null, 'Say why the AI calibration is being undone.'];
    const period = p.activePeriod();
    if (!period) return [null, 'There is no active cycle.'];
    const [ctx, why] = roundCtx(p, me, bg);
    if (!ctx) return [null, why];
    const pid = ctx.period!.id;
    const key = tbUnitKey(p, ctx, unit);
    const members = unitMembers(p, ctx, key);
    const label = buLabel(p, bg, key) || key;
    if (!(await store.fitExists(pid, bg, key))) return [null, `${label} has no AI calibration to undo.`];
    const buLocks = new Set(p.lockCompanies(pid, bg).filter((c) => c !== ''));
    if (members.some((m) => buLocks.has(m)) || roundLocked(p, ctx, members) || ctx.pm_session?.locked_at || ctx.pot_session?.locked_at) {
      return [null, `The BG CEO has locked ${label} on the Talent Box, so its AI calibration can't be undone now.`];
    }
    if (roundRowsOf(p, pid, bg, members).some((r) => ['open', 'due'].includes(roundState(p, r)))) {
      return [null, `${label} is in Round 2, so its AI calibration can't be undone now.`];
    }
    if (roundReleased(p, ctx, members)) return [null, `Results are released for people of ${label}, so its AI calibration can't be undone now.`];
    return [{ ctx, pid, bg, key, label, reason }, null];
  }

  /** `_tb_r1_revert_apply`: put the AI's moves back (the BG CEO's own stay), mark the fit undone and log it. Writes only; the caller commits. */
  async function revertApply(me: R2User & { id: number }, prep: R1Prep): Promise<string> {
    const { ctx, pid, bg, key, label, reason } = prep;
    const sessions: Record<string, number | null> = { perf: ctx.pm_session ? ((ctx.pm_session as { id?: number }).id ?? null) : null, pot: ctx.pot_session ? ((ctx.pot_session as { id?: number }).id ?? null) : null };
    let undone = 0; let kept = 0;
    const changed = new Set<number>();
    for (const m of await store.pendingMoves(pid, bg, key)) {
      if (!Object.hasOwn(sessions, m.axis)) throw Object.assign(new Error(`unknown move axis: ${m.axis}`), { name: 'KeyError' }); // spec[m["axis"]]
      const sid = sessions[m.axis];
      const row = sid == null ? null : await store.adjustment(m.axis, sid, m.subject_id);
      if (row && row.adjusted_by === null && row.adjusted_band === m.band_to) {
        await store.deleteAdjustment(m.axis, row.id);
        undone++; changed.add(m.subject_id);
        await store.markMove(m.id, me.id, false);
      } else if (row) {
        kept++;
        await store.markMove(m.id, me.id, true);
      } else {
        await store.markMove(m.id, me.id, false);
      }
    }
    if (changed.size) await hooks.preRun(pid, [...changed].sort((a, b) => a - b), 'talent_box_move');
    await store.markFit(pid, bg, key, me.id, reason);
    const via = prep.via ? ` · with the late pass for ${prep.via}` : '';
    const sr = p.superRemark();
    let detail = `${label}: AI pre-calibration undone, ${undone} move${S(undone)} back, ${kept} kept (the BG CEO's own)${via} · reason: ${reason}`;
    if (sr && !detail.includes(sr)) detail = `${detail} · remark: ${sr}`;
    await store.log(me.id, 'tb_r1_autofit_revert', detail);
    return `${label}: the AI calibration is undone (${undone} move${S(undone)} back${kept ? `, ${kept} kept as the BG CEO's own` : ''}).`;
  }

  return { lateUnits, revertCheck, revertApply };
}

/** `_tb_r1_autofit_revert`: check then apply, committing on success; (false, why) otherwise. */
export async function autofitRevert(ops: R1Ops, store: R1Store, me: R2User & { id: number }, bg: string, unit: string, reason: string | null): Promise<[boolean, string]> {
  const [prep, why] = await ops.revertCheck(me, bg, unit, reason);
  if (why || !prep) return [false, why ?? ''];
  const msg = await ops.revertApply(me, prep);
  store.commit();
  return [true, msg];
}
