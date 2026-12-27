import { describe, expect, it } from 'vitest';
import type { Tx } from '../db/client';
import { talentReleaseView, type ReleaseViewPorts, type ReleaseViewStore } from '../packs/performance/onehr/yearend-release-board-service';
import { getTalentRelease, postRelease, postTalentRelease, type ReleaseExternals, type ReleaseHttpRequest, type ReleaseRouteDeps } from '../packs/performance/onehr/yearend-release-route';
import type { ReleaseActor } from '../packs/performance/onehr/yearend-result-release-service';
import { loadCases, loadFixture, norm, run } from './support/yearend-5e-world';

// Year-End slice 5e: the release board's counts and filters (the GET of admin_talent_release) match OneHR at cc994df2, byte for byte.
const CASES = loadCases();
const EXPECTED = new Map(loadFixture().results.map((r) => [r.id, r.expected]));

describe('Year-End slice 5e: the release board view matches OneHR', () => {
  it('has every oracle case', () => {
    expect(CASES.length).toBe(44);
    expect(EXPECTED.size).toBe(44);
  });
  it.each(CASES.map((c) => [c.id, c] as const))('%s', async (_id, c) => {
    expect(norm(await run(c))).toEqual(norm(EXPECTED.get(c.id)));
  });
});

describe('Year-End slice 5e: @super_required', () => {
  // any read before the gate throws: the store and ports are empty
  const view = (me: Parameters<typeof talentReleaseView>[2]) => talentReleaseView({} as ReleaseViewStore, {} as ReleaseViewPorts<unknown, unknown, unknown>, me, {});
  it('sends no user to the login', async () => expect(await view(null)).toEqual({ redirect: '/login' }));
  it.each([['a user', { id: 2, role: 'user', admin_bg: null }], ['a group admin', { id: 3, role: 'admin', admin_bg: 'BGA' }]])('refuses %s', async (_n, me) => {
    expect(await view(me)).toEqual({ aborted: 403 });
  });
});

describe('Year-End release gate: an actor without admin_bg is nobody', () => {
  // `admin_bg` is required: a caller that never selected it must not compile ...
  // @ts-expect-error admin_bg is missing
  const unselected: ReleaseActor = { id: 1, role: 'admin' };
  // ... and if one gets through anyway, the three routes refuse it before any read (the transaction and the externals are empty)
  const deps: ReleaseRouteDeps<unknown, unknown, unknown> = {
    tenantId: 't', env: {}, withTx: (fn) => fn({} as Tx), externals: () => ({}) as ReleaseExternals<unknown, unknown, unknown>,
  };
  const request: ReleaseHttpRequest = { me: unselected, sessionCycleId: null, values: {}, form: {}, formIds: [1] };
  it.each([['the board', getTalentRelease], ['the two-step release', postTalentRelease], ['the report release', postRelease]] as const)('%s answers 403', async (_n, route) => {
    expect(await route(deps, request)).toEqual({ status: 403 });
  });
});

describe('Year-End slice 5e: the outbox kick is awaited', () => {
  const tick = () => new Promise((r) => setTimeout(r, 5));
  // no period: the board reads the cycles and nothing else
  const store = { periodsNewestFirst: async () => [], activePeriod: async () => null } as unknown as ReleaseViewStore;
  const view = (outboxKick: () => Promise<void>) => talentReleaseView(store, {
    filterRows: async () => [], outboxKick, showPotentialBand: async () => false, viewedCycle: async () => null, mailerConfigured: () => false,
    outboxStatus: async () => ({}), ghReleaseCtx: async () => ({}),
  } as unknown as ReleaseViewPorts<unknown, unknown, unknown>, { id: 1, role: 'admin', admin_bg: null }, {});

  it('answers only after the kick has landed', async () => {
    let landed = false;
    await view(async () => { await tick(); landed = true; });
    expect(landed).toBe(true);
  });
  it('fails when the kick fails', async () => {
    await expect(view(async () => { await tick(); throw new Error('outbox down'); })).rejects.toThrow('outbox down');
  });
});
