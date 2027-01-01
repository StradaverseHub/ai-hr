// Year-End slice 4a: the late-pass model BOUND to the four services that carry its seams (OneHR app.py @ cc994df2). A caller spreads the
// piece it needs over its other hooks: `{ ...other, windowClosedTier: talentMoveLateHooks(s, env).windowClosedTier }`. Every adapter only
// reorders arguments and builds the scope key, so the model stays the one writer of each rule.
import type { UnlockHooks } from './yearend-calibration-unlock-service';
import type { ResetHooks } from './yearend-calibration-group-service';
import type { TalentMoveHooks } from './yearend-talent-move-service';
import type { Round2WriteHooks } from './yearend-tbox-round2-write-service';
import { BU_GROUP_PREFIX, lateCtxScopes, lateHeldRows, lateLeaderOut, lateRefusal, windowClosedTier, type LateEnv, type LateStore } from './yearend-late-pass-model';

/** Talent move: `window_closed_tier(db, tier, "both", scope=_late_ctx_scopes(ctx))` (the active cycle). */
export function talentMoveLateHooks(s: LateStore, env: LateEnv): Pick<TalentMoveHooks, 'windowClosedTier'> {
  return { windowClosedTier: (tier, ctx) => windowClosedTier(s, env, tier, 'both', null, lateCtxScopes(ctx)) };
}
/** Unlock: `_late_held_rows(db, uid, cell, cid, scope=[key])` (no subject) and `_late_leader_out(db, cell, cid, key, bg)`. */
export function unlockLateHooks(s: LateStore, env: LateEnv): Pick<UnlockHooks, 'lateHeldRows' | 'lateLeaderOut'> {
  return {
    lateHeldRows: (uid, cell, cycleId, key) => lateHeldRows(s, env, uid, cell, cycleId, null, [key]),
    lateLeaderOut: (cell, cycleId, key, bg) => lateLeaderOut(s, cell, cycleId, key, bg),
  };
}
/** Calibration group reset: the group's scope key is `grp:<gid>`, the cell `pm_buceo`; the refusal asks the buceo tier on both axes. */
export function groupResetLateHooks(s: LateStore, env: LateEnv, cycleId: number): Pick<ResetHooks, 'lateLeaderOut' | 'lateRefusal' | 'lateHeld'> {
  const key = (gid: number): string => `${BU_GROUP_PREFIX}${gid}`;
  return {
    lateLeaderOut: (gid, bg) => lateLeaderOut(s, 'pm_buceo', cycleId, key(gid), bg),
    lateRefusal: (me, gid) => lateRefusal(s, env, me, 'buceo', 'both', cycleId, null, [key(gid)]),
    lateHeld: async (calibratorId, gid) => (await lateHeldRows(s, env, calibratorId, 'pm_buceo', cycleId, null, [key(gid)])).length > 0,
  };
}
/** Round 2 write: `_late_held_rows(db, user, cell, cid, None, [bg])` replaces the seam. */
export function round2LateHooks(s: LateStore, env: LateEnv): Pick<Round2WriteHooks, 'lateHeldRows'> {
  return { lateHeldRows: (userId, cell, cycleId, subjectId, scope) => lateHeldRows(s, env, Number(userId), cell, cycleId, subjectId, scope) };
}
