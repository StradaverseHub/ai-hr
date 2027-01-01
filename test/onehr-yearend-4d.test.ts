import { describe, expect, it } from 'vitest';
import { loadCases, loadFixture, norm, run } from './support/yearend-4d-world';

// Year-End slice 4d part 2: the calibration resolver's plain BU CEO unit, the BG CEO tier and the unit model (OneHR app.py @ cc994df2) held to OneHR's own Python
// (scripts/onehr-parity/yearend_4d.py derives the fixture; synthetic rows only). Every one of the 103 cases replays through an in-memory world,
// byte for byte (hooks, session rows and all). `pp-sql` compares the SHAPE of OneHR's SQL text (binds, head, demo clause); the SQL itself is not ported.
const CASES = loadCases();
const EXPECTED = new Map(loadFixture().results.map((r) => [r.id, r.expected]));
describe('Year-End 4d: calibration resolver unit and BG CEO parity', () => {
  it('has every case in the fixture', () => { expect(EXPECTED.size).toBe(CASES.length); expect(CASES.length).toBe(113); });
  for (const c of CASES) {
    it(c.id, async () => { expect(norm(await run(c))).toEqual(EXPECTED.get(c.id)); });
  }
});
