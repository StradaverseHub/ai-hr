import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Year-End slice 3b-3 part 2a: Talent Box Round 2's READ MODEL (OneHR app.py @ cc994df2), held to OneHR's own Python
// (scripts/onehr-parity/yearend_3b3b.py derives the fixture; synthetic rows only). Every case of the cases file replays through a
// world -> store adapter; the Flask objects and the 13 seams are stubbed exactly as the oracle stubs them.
// WHICH CYCLE: the oracle reads cycle 1 (the live is_active=1 cycle) for the population rule and the `active_cycle_id` port (stub 8) for
// everything else. OneHR has one active cycle; here both come from the one world, which is loaded the way the fixture's `seed` + `world` say.
import { copy, norm, run, type Case } from './support/yearend-3b3b-world';
const PAR = join(__dirname, '..', 'scripts', 'onehr-parity');
const CASES: Case[] = JSON.parse(readFileSync(join(PAR, 'cases-yearend-3b3b.json'), 'utf8')).cases;
const FIX = JSON.parse(readFileSync(join(PAR, 'fixtures', 'yearend-3b3b-cc994df2.json'), 'utf8'));
const EXPECTED = new Map<string, any>(FIX.results.map((r: { id: string; expected: unknown }) => [r.id, r.expected])); // eslint-disable-line @typescript-eslint/no-explicit-any
describe('Year-End 3b-3 2a: Round 2 read model parity', () => {
  it('has every case in the fixture', () => { expect(EXPECTED.size).toBe(CASES.length); expect(CASES.length).toBe(241); });
  for (const c of CASES) {
    it(c.id, async () => {
      const got = (await run(c, FIX.seed)) as { calls: Record<string, unknown>[] };
      const want = copy(EXPECTED.get(c.id));
      // The oracle's tb_round1 dump of an exec'd world is the committed table: both sides read the same rows.
      expect(norm(got)).toEqual(want);
    });
  }
});
