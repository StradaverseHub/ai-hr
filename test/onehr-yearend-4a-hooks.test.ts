import { describe, expect, it } from 'vitest';
import { groupResetLateHooks, round2LateHooks, talentMoveLateHooks, unlockLateHooks } from '../packs/performance/onehr/yearend-late-pass-hooks';
import type { LateEnv, LatePassRow, LateStore } from '../packs/performance/onehr/yearend-late-pass-model';

// Year-End slice 4a part 3: each of the four hook sites reaches the late-pass model with the right arguments (the argument ORDER of OneHR's calls).
// A recording store stands in for the database; the window is closed so a refusal walks the whole pass read.
const PASS: LatePassRow = { id: 9, cycle_id: 8, cell: 'pm_buceo', user_id: 5, subject_id: null, scope_key: 'grp:1', business_group: 'BG', until_at: '2099-01-01 00:00:00', closed_at: null };
function rig(held: LatePassRow[] = []) {
  const log: [string, ...unknown[]][] = [];
  const state = { out: false };
  const s: LateStore = {
    released: async () => false,
    leaderReleased: async (...a) => { log.push(['leaderReleased', ...a]); return state.out; },
    passRows: async (q) => { log.push(['passRows', q.cycleId, q.cells, q.userId, q.subjectId, q.scopes]); return held; },
    ghReleasedUnits: async () => new Set(),
    userCompany: async () => null,
    windowDates: async (...a) => { log.push(['windowDates', ...a]); return [null, '2026-01-01 00:00:00']; },
    cycleOpensByDate: async () => false,
    calibJoinMembers: async () => null,
    cycleById: async () => null,
  };
  const env = {
    activeCycleId: async () => 8, nowMyt: () => '2026-12-10 12:00:00', nowUtc: () => '2026-12-10 04:00:00', hasRequestContext: () => true,
    sessionUserId: () => 3, currentUser: async () => ({ id: 3, isSuper: false }), requestMethod: () => 'GET', activeCycle: async () => null, kpiSettingRuns: () => true,
    reopenPass: async () => false, addedPass: async () => false, quickStartPass: async () => false, pinEnsure: async () => undefined,
    ghLmPeople: async () => [], ghHodScope: async () => [], whenDisp: (r) => r ?? '',
  } as LateEnv;
  return { log, s, env, state };
}
const ctx = { scope_key: 'Co A', business_group: 'BG', scope_label: 'Co A', period: { id: 1 }, cycle_id: 8, population: [], pm_session: null, pot_session: null };

describe('Year-End 4a: the four hook sites', () => {
  it('talent move: window_closed_tier(tier, "both", scope=_late_ctx_scopes(ctx)) on the active cycle', async () => {
    const { log, s, env } = rig();
    const msg = await talentMoveLateHooks(s, env).windowClosedTier('buceo', ctx);
    expect(msg).toBe('Performance calibration closed on 2026-01-01 00:00:00.');
    expect(log).toEqual([['windowDates', null, 'pm_buceo'], ['passRows', 8, ['pm_buceo', 'pot_buceo'], 3, undefined, ['Co A']], ['windowDates', null, 'pm_buceo']]);
  });
  it('unlock: held rows read (uid, cell, cycle) with scope [key] and no subject; leader-out reads the group scope', async () => {
    const { log, s, env, state } = rig([PASS]);
    const h = unlockLateHooks(s, env);
    expect((await h.lateHeldRows(5, 'pm_buceo', 8, 'grp:1')).map((r) => r.until_at)).toEqual(['2099-01-01 00:00:00']);
    state.out = true;
    expect(await h.lateLeaderOut('pm_buceo', 8, 'grp:1', 'BG')).toBe(true);
    // held rows: the pass is read, then asked whether its results are out (lapsed); then the direct leader-out read
    expect(log).toEqual([['passRows', 8, ['pm_buceo', 'pot_buceo'], 5, undefined, ['grp:1']], ['leaderReleased', 8, { kind: 'grp', bg: 'BG', gid: 1 }], ['leaderReleased', 8, { kind: 'grp', bg: 'BG', gid: 1 }]]);
  });
  it('group reset: key grp:<gid>, cell pm_buceo; the refusal is the SESSION user\'s, never the `me` passed', async () => {
    const { log, s, env } = rig([PASS]);
    const h = groupResetLateHooks(s, env, 8);
    expect(await h.lateLeaderOut(1, 'BG')).toBe(false);
    expect(await h.lateHeld(5, 1)).toBe(true);
    const msg = await h.lateRefusal({ id: 99, role: 'admin', admin_bg: null, full_name: null, company: null }, 1);
    expect(msg).toBeNull(); // the session user (3) holds the pass the store returns
    const P = (u: number): [string, ...unknown[]] => ['passRows', 8, ['pm_buceo', 'pot_buceo'], u, undefined, ['grp:1']];
    expect(log).toEqual([
      ['leaderReleased', 8, { kind: 'grp', bg: 'BG', gid: 1 }], // lateLeaderOut
      P(5), ['leaderReleased', 8, { kind: 'grp', bg: 'BG', gid: 1 }], // lateHeld (the pass is read, then its lapse)
      ['windowDates', 8, 'pm_buceo'], P(3), ['leaderReleased', 8, { kind: 'grp', bg: 'BG', gid: 1 }], // lateRefusal, performance axis: the SESSION user's pass
      ['windowDates', 8, 'pot_buceo'], P(3), ['leaderReleased', 8, { kind: 'grp', bg: 'BG', gid: 1 }],
    ]);
  });
  it('round 2 write: (user, cell, cycle, subject, [bg]); a text user id is the number', async () => {
    const { log, s, env } = rig([{ ...PASS, cell: 'tb_bgceo', scope_key: 'BG' }]);
    const rows = await round2LateHooks(s, env).lateHeldRows('7', 'tb_bgceo', 8, null, ['BG']);
    expect(rows.map((r) => r.id)).toEqual([9]);
    expect(log).toEqual([['passRows', 8, ['tb_bgceo'], 7, undefined, ['BG']], ['leaderReleased', 8, { kind: 'bg', bg: 'BG' }]]);
  });
});
