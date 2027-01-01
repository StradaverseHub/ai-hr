import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { copy, run, type Case } from './support/yearend-3b3c-world';
import { norm } from './support/yearend-3b3b-world';

// Year-End slice 3b-3 part 2b: Talent Box Round 2's DECORATE (_tb_round_decorate) and the admin Round 1 / Round 2 toggle (_tb_admin_round), OneHR app.py @ cc994df2,
// held to OneHR's own Python (scripts/onehr-parity/yearend_3b3c.py derives the fixture; synthetic rows only). Each case replays through 2a's world -> store adapter;
// the in-place rewrites (decorate's `out` and `r2`, the admin toggle's `payload`) are compared through `pin`, as the oracle shows them.
const PAR = join(__dirname, '..', 'scripts', 'onehr-parity');
const CASES: Case[] = JSON.parse(readFileSync(join(PAR, 'cases-yearend-3b3c.json'), 'utf8')).cases;
const FIX = JSON.parse(readFileSync(join(PAR, 'fixtures', 'yearend-3b3c-cc994df2.json'), 'utf8'));
const EXPECTED = new Map<string, unknown>(FIX.results.map((r: { id: string; expected: unknown }) => [r.id, r.expected]));
describe('Year-End 3b-3 2b: Round 2 decorate and admin toggle parity', () => {
  it('has every case in the fixture', () => { expect(EXPECTED.size).toBe(CASES.length); expect(CASES.length).toBe(93); });
  for (const c of CASES) {
    it(c.id, async () => { expect(norm(await run(c, FIX.seed))).toEqual(copy(EXPECTED.get(c.id))); });
  }
});
