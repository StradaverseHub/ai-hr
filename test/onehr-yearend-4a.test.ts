import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Year-End slice 4a part 2: the LATE-PASS READS (OneHR app.py @ cc994df2) held to OneHR's own Python
// (scripts/onehr-parity/yearend_4a.py derives the fixture; synthetic rows only). Every case replays through an in-memory world -> store adapter.
// Clocks: windows read the MYT wall clock, pass expiry the UTC clock (MYT minus 8 h); both pinned from stubs.now.
import { copy, norm, normExpectedSp, run, type Case } from './support/yearend-4a-world';
const PAR = join(__dirname, '..', 'scripts', 'onehr-parity');
const CASES: Case[] = JSON.parse(readFileSync(join(PAR, 'cases-yearend-4a.json'), 'utf8')).cases;
const FIX = JSON.parse(readFileSync(join(PAR, 'fixtures', 'yearend-4a-cc994df2.json'), 'utf8'));
const EXPECTED = new Map<string, any>(FIX.results.map((r: { id: string; expected: unknown }) => [r.id, r.expected])); // eslint-disable-line @typescript-eslint/no-explicit-any
describe('Year-End 4a: late-pass reads parity', () => {
  it('has every case in the fixture', () => { expect(EXPECTED.size).toBe(CASES.length); expect(CASES.length).toBe(159); });
  for (const c of CASES) {
    it(c.id, async () => {
      const got = (await run(c)) as { calls: Record<string, unknown>[] };
      const want = copy(EXPECTED.get(c.id)) as { calls: Record<string, unknown>[] };
      for (const cl of want.calls) cl.ret = normExpectedSp(cl.ret); // sp-*: the SQL text is OneHR's; the branch and the args are what the port carries
      expect(norm(got)).toEqual(want);
    });
  }
});
