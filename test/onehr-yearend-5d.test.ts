import { describe, expect, it } from 'vitest';
import { loadCases, loadFixture, norm, run } from './support/yearend-5d-world';

// Year-End slice 5d: the result-release board rows (_result_release_rows, _rr_row_state) match OneHR at cc994df2, byte for byte.
const CASES = loadCases();
const EXPECTED = new Map(loadFixture().results.map((r) => [r.id, r.expected]));

describe('Year-End slice 5d: the result-release board rows match OneHR', () => {
  it('has every oracle case', () => {
    expect(CASES.length).toBe(36);
    expect(EXPECTED.size).toBe(36);
  });
  it.each(CASES.map((c) => [c.id, c] as const))('%s', async (_id, c) => {
    expect(norm(await run(c))).toEqual(norm(EXPECTED.get(c.id)));
  });
});

describe('the grade as a text store holds it', () => {
  // OneHR's INTEGER column turns "15.0" into 15 on the way in, so it is not a letter grade there; a text store hands the string back
  it.each([['15', 3], ['15.0', 3], [' 1.5e1 ', 3], [15, 3], ['H', 1], ['', 1], [null, 3]] as const)('grade %j needs %i', async (grade, need) => {
    const c = CASES.find((x) => x.id === 'report-lettered-grade')!;
    const one = JSON.parse(JSON.stringify(c)) as typeof c;
    one.world.users = (one.world.users as Record<string, unknown>[]).map((u) => (u.id === 25 ? { ...u, job_grade: grade } : u));
    one.stubs = { min_valid: 3 };
    const out = (await run(one)) as { calls: { ret: { u: number; report: { need: number } | null }[] }[] };
    expect(out.calls[0].ret.find((r) => r.u === 25)?.report?.need).toBe(need);
  });
});
