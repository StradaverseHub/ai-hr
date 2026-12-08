import { describe, expect, it } from 'vitest';
import * as gsvc from '../packs/performance/onehr/yearend-calibration-group-service';
import type { MoveUser, TalentMoveHooks } from '../packs/performance/onehr/yearend-talent-move-service';

// Year-End slice 2b: the Group Chief's lock reads for the whole id set in ONE call each, so the store and hook calls do not grow
// with the people locked (as test/onehr-core-slice-c-service.test.ts holds the live result). Writes stay one per person.
const PERIOD_ID = 7;
const CYCLE_ID = 8;
const NOW = '2099-01-01 00:00:00';
const CHIEF = 7;

function world(n: number): gsvc.GroupWorld {
  const staff = Array.from({ length: n }, (_, i) => ({ id: 100 + i, role: 'user', admin_bg: null, full_name: `Staff ${i}`, company: 'CoA', business_group: 'BGA', department: 'Finance', bgceo_bg: null, buceo_company: null, left_at: null }));
  const chief = { id: CHIEF, role: 'user', admin_bg: null, full_name: 'Chief Seven', company: 'HQ', business_group: 'CHGB', department: 'Finance', bgceo_bg: null, buceo_company: null, left_at: null };
  return { users: [chief, ...staff], cycles: [{ id: 7, is_active: 1 }, { id: 8, is_active: 1 }] } as unknown as gsvc.GroupWorld;
}

async function lockN(n: number, perPerson = false) {
  const w = world(n);
  const store = gsvc.createMemoryGroupStore(w, () => NOW, PERIOD_ID, CYCLE_ID);
  const reads: string[] = [];
  const count = <A extends unknown[], R>(name: string, f: (...a: A) => R) => (...a: A): R => { reads.push(name); return f(...a); };
  const ls = store.lockStore;
  const lockStore: gsvc.GroupLockStore = {
    base: { ...store.base, session: count('session', store.base.session.bind(store.base)) } as gsvc.GroupLockStore['base'],
    groupLocks: count('groupLocks', ls.groupLocks), insertGroupLock: ls.insertGroupLock, adjustedBands: count('adjustedBands', ls.adjustedBands),
  };
  const ids = w.users.filter((u) => u.id !== CHIEF).map((u) => u.id);
  const hooks: gsvc.GroupLockHooks = {
    move: { unitOut: async () => null, activeCycleName: async () => '2026 Year-End', storedTextRefusal: () => null, superRemarkNow: () => null, prerunOnEvent: async () => {} } as unknown as TalentMoveHooks,
    windowClosedGroup: count('windowClosedGroup', async () => null),
    incomings: count('incomings', async (ov) => new Map([...ov.keys()].map((id) => [id, 'ME'] as const))),
    potEffectives: count('potEffectives', async (idsIn) => new Map(idsIn.map((id) => [id, 'Mid'] as const))),
    recordRefresh: async () => {},
  };
  const ctx: gsvc.GroupLockCtx = {
    period: { id: PERIOD_ID }, business_group: 'CHGB', scope_label: 'Finance', session: null,
    overalls: new Map(ids.map((id) => [id, 'ME'] as const)),
    population: w.users.filter((u) => u.id !== CHIEF).map((u) => ({ id: u.id, full_name: u.full_name, company: u.company })),
  };
  const chief = (await store.base.user(CHIEF)) as MoveUser;
  const out: [number[], string[]][] = [];
  if (perPerson) for (const id of ids) out.push(await gsvc.groupLockPeople(lockStore, hooks, chief, ctx, 5, [id]));
  else out.push(await gsvc.groupLockPeople(lockStore, hooks, chief, ctx, 5, ids));
  return { reads, done: out.flatMap((o) => o[0]), skipped: out.flatMap((o) => o[1]), locks: store.locks.perf.length, potLocks: store.locks.pot.length };
}

describe('Year-End slice 2b: the Group Chief lock reads once for the whole set', () => {
  it('makes the same reads for 2 people as for 50, and locks every one of them on both axes', async () => {
    const two = await lockN(2); const fifty = await lockN(50);
    expect(fifty.reads).toEqual(two.reads);
    expect(two.reads).toEqual([
      'windowClosedGroup', 'session', 'session', // the performance session, looked up and made once
      'groupLocks', 'adjustedBands', 'incomings', // performance: who is locked, the group bands, the incoming bands
      'groupLocks', 'session', 'potEffectives', // potential: who is locked, the session as it stands, the effective bands
      'session', 'session', // the potential session, made once on first use
    ]);
    expect([two.done.length, two.locks, two.potLocks]).toEqual([2, 2, 2]);
    expect([fifty.done.length, fifty.locks, fifty.potLocks, fifty.skipped.length]).toEqual([50, 50, 50, 0]);
  });
  it('falsified: asking for one person at a time reads again for each of them', async () => {
    const one = await lockN(50, true);
    expect(one.reads.length).toBeGreaterThan(50);
    expect(one.done.length).toBe(50);
  });
});
