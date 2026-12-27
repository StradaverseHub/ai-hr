import { describe, expect, it } from 'vitest';
import { loadCases, loadExpected, run } from './support/yearend-5g-world';

const CASES = loadCases();
const WANT = loadExpected();

describe('Year-End 5g: final results match OneHR', () => {
  it('has a fixture for every case', () => {
    expect([...WANT.keys()]).toEqual(CASES.map((c) => c.id));
  });
  for (const c of CASES) {
    it(c.id, () => {
      expect(run(c)).toStrictEqual(WANT.get(c.id));
    });
  }
});
