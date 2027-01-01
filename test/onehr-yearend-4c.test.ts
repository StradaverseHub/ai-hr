import { describe, expect, it } from 'vitest';
import { loadCases, loadFixture, norm, run } from './support/yearend-4c-world';

// Year-End slice 4c part 2: the calibration resolver's tier hod (OneHR app.py @ cc994df2) held to OneHR's own Python
// (scripts/onehr-parity/yearend_4c.py derives the fixture; synthetic rows only). Every one of the 88 cases replays through an in-memory world,
// byte for byte (hooks, session rows and all). `pp-sql` compares the SHAPE of OneHR's SQL text (binds, head, demo clause); the SQL itself is not ported.
const CASES = loadCases();
const EXPECTED = new Map(loadFixture().results.map((r) => [r.id, r.expected]));
describe('Year-End 4c: calibration resolver tier hod parity', () => {
  it('has every case in the fixture', () => { expect(EXPECTED.size).toBe(CASES.length); expect(CASES.length).toBe(88); });
  for (const c of CASES) {
    it(c.id, async () => { expect(norm(await run(c))).toEqual(EXPECTED.get(c.id)); });
  }
});
