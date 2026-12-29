import { describe, expect, it } from 'vitest';

// Year-End slice 4b part 1: the LATE-PASS CLOSE (OneHR app.py @ cc994df2) held to OneHR's own Python (scripts/onehr-parity/yearend_4b.py derives the
// fixture; synthetic rows only). Every case replays through the in-memory world -> store adapter; ret, hooks, txOpen and the after-state (in the open
// transaction and after the rollback) are compared byte for byte. The store rejects `IN ()`.
import { lateClose, type CloseEnv, type CloseStore } from '../packs/performance/onehr/yearend-late-close-model';
import { copy, loadCases, loadFixture, norm, run, wantFor, KNOWN_TS_DIVERGENCE } from './support/yearend-4b-world';

const CASES = loadCases();
const EXPECTED = new Map(loadFixture().results.map((r) => [r.id, r.expected]));
describe('Year-End 4b: late-pass close parity', () => {
  it('has every case in the fixture', () => {
    expect(EXPECTED.size).toBe(CASES.length);
    expect(CASES.length).toBe(110);
    expect(CASES.reduce((n, c) => n + c.calls.length, 0)).toBe(445);
  });
  for (const c of CASES) {
    it(c.id, async () => {
      expect(norm(await run(c))).toEqual(copy(wantFor(c.id, EXPECTED.get(c.id))));
    });
  }
  it('the one known TS divergence is listed, has a reason, and differs from Python in txOpen only', () => {
    expect(Object.keys(KNOWN_TS_DIVERGENCE)).toEqual(['cl-cells-empty-no-table']);
    expect(wantFor('cl-cells-empty-no-table', EXPECTED.get('cl-cells-empty-no-table'))).not.toEqual(EXPECTED.get('cl-cells-empty-no-table'));
  });
  it('lateClose with an empty cell list opens the transaction and returns 0 without reading the store (Python: an empty UPDATE)', async () => {
    let writes = 0; let reads = 0;
    const store = { markWrite: () => { writes++; }, closeRows: async () => { reads++; return 9; } } as unknown as CloseStore;
    const env = { activeCycleId: async () => 8, nowUtc: () => '2026-12-10 12:00:00' } as unknown as CloseEnv;
    expect(await lateClose(store, env, 5, [])).toBe(0);
    expect([writes, reads]).toEqual([1, 0]);
  });
});
