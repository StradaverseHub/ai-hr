import { describe, expect, it } from 'vitest';
import { loadCases, loadFixture, norm, run } from './support/yearend-4e-world';

// Year-End slice 4e: an Unlock's Round 1 undo (tier bugrp) matches OneHR at cc994df2, byte for byte.
const CASES = loadCases();
const EXPECTED = new Map(loadFixture().results.map((r) => [r.id, r.expected]));

describe('Year-End slice 4e: the Round 1 undo matches OneHR', () => {
  it('has the 142 oracle cases', () => {
    expect(CASES.length).toBe(142);
    expect(EXPECTED.size).toBe(142);
  });
  it.each(CASES.map((c) => [c.id, c] as const))('%s', async (_id, c) => {
    expect(norm(await run(c))).toEqual(norm(EXPECTED.get(c.id)));
  });
});
