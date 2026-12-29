import { describe, expect, it } from 'vitest';
import { loadCases, loadFixture, norm, run } from './support/yearend-5a-world';

// Year-End slice 5a: the result pin, its unpin / repin / org freeze and the release holds match OneHR at cc994df2, byte for byte.
const CASES = loadCases('5a');
const EXPECTED = new Map(loadFixture('5a').results.map((r) => [r.id, r.expected]));

describe('Year-End slice 5a: the result pin and the release holds match OneHR', () => {
  it('has every oracle case', () => {
    expect(CASES.length).toBe(95);
    expect(EXPECTED.size).toBe(95);
  });
  it.each(CASES.map((c) => [c.id, c] as const))('%s', async (_id, c) => {
    expect(norm(await run(c))).toEqual(norm(EXPECTED.get(c.id)));
  });
});
