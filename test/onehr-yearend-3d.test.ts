import { describe, expect, it } from 'vitest';
import { loadCases, loadFixture, norm, run, setSuite } from './support/yearend-4e-world';

setSuite('3d');

// Year-End slice 3d-1: an Unlock of tier buceo (a BU CEO's own calibration, joined units together) matches OneHR at cc994df2, byte for byte.
const CASES = loadCases();
const EXPECTED = new Map(loadFixture().results.map((r) => [r.id, r.expected]));

describe('Year-End slices 3d-1 / 3d-2: the buceo-tier Unlock matches OneHR', () => {
  it('has every oracle case', () => {
    expect(CASES.length).toBe(138);
    expect(EXPECTED.size).toBe(138);
  });
  it.each(CASES.map((c) => [c.id, c] as const))('%s', async (_id, c) => {
    expect(norm(await run(c))).toEqual(norm(EXPECTED.get(c.id)));
  });
});
