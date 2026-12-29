import { describe, expect, it } from 'vitest';
import { loadCases, loadFixture, norm, run } from './support/yearend-4f-world';

// Year-End slice 4f: an Unlock's Start fresh (tier bugrp) matches OneHR at cc994df2, byte for byte.
const CASES = loadCases();
const EXPECTED = new Map(loadFixture().results.map((r) => [r.id, r.expected]));

describe('Year-End slice 4f: Start fresh matches OneHR', () => {
  it('has the 156 oracle cases', () => {
    expect(CASES.length).toBe(156);
    expect(EXPECTED.size).toBe(156);
  });
  it.each(CASES.map((c) => [c.id, c] as const))('%s', async (_id, c) => {
    expect(norm(await run(c))).toEqual(norm(EXPECTED.get(c.id)));
  });
});
