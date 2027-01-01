import { describe, expect, it } from 'vitest';
import { loadCases, loadFixture, norm, run } from './support/yearend-5c-world';

// Year-End slice 5c: the release e-mail queue (release_email_queue, _release_leaders_of, _bg_moved_ids, _release_emailed, release_email_who) matches OneHR at cc994df2, byte for byte.
const CASES = loadCases();
const EXPECTED = new Map(loadFixture().results.map((r) => [r.id, r.expected]));

describe('Year-End slice 5c: the release e-mail queue matches OneHR', () => {
  it('has every oracle case', () => {
    expect(CASES.length).toBe(50);
    expect(EXPECTED.size).toBe(50);
  });
  it.each(CASES.map((c) => [c.id, c] as const))('%s', async (_id, c) => {
    expect(norm(await run(c))).toEqual(norm(EXPECTED.get(c.id)));
  });
});
