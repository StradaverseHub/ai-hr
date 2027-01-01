import { describe, expect, it } from 'vitest';
import { loadCases, loadFixture, norm, run } from './support/yearend-5a-world';

// Year-End slice 5b: the result release route (admin_talent_release POST, admin_release) matches OneHR at cc994df2, byte for byte.
const CASES = loadCases('5b');
const EXPECTED = new Map(loadFixture('5b').results.map((r) => [r.id, r.expected]));

describe('Year-End slice 5b: the result release route matches OneHR', () => {
  it('has every oracle case', () => {
    expect(CASES.length).toBe(98);
    expect(EXPECTED.size).toBe(98);
  });
  it.each(CASES.map((c) => [c.id, c] as const))('%s', async (_id, c) => {
    expect(norm(await run(c))).toEqual(norm(EXPECTED.get(c.id)));
  });
});
