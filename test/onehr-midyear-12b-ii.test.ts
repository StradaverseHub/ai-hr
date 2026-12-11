// Mid-Year slice 12b-ii: the Talent Box assistant prompt. The TS port equals the fixture OneHR's own Python produced (cc994df2) on
// synthetic worlds: the three tiers' prompts, the limits / Round 2 / Round 1 briefs, the 150-person cut and the late note.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  talentBoxSystem, tbLimitsBrief, tbR1Brief, tbRoundBrief,
  type TbLimits, type TbOverview,
} from '../packs/performance/onehr/midyear-talent-box-prompt';

const fx = JSON.parse(readFileSync('scripts/onehr-parity/fixtures/midyear-12b-ii-cc994df2.json', 'utf8'));
const cases = JSON.parse(readFileSync('scripts/onehr-parity/cases-midyear-12b-ii.json', 'utf8'));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any> & { id: string; kind: string };
const want = new Map<string, unknown>((fx.results as { id: string; expected: unknown }[]).map((r) => [r.id, r.expected]));
const rows: Row[] = cases.cases;

function run(c: Row): string {
  if (c.kind === 'limits') return tbLimitsBrief(c.lim as TbLimits | null);
  if (c.kind === 'round') return tbRoundBrief(c.ov as TbOverview | null);
  if (c.kind === 'r1') return tbR1Brief(c.ov as TbOverview | null);
  const stage = c.tier === 'group' ? 'group_calib' : 'talent_box';
  return talentBoxSystem({
    tier: c.tier,
    ov: c.ov,
    lateUntil: c.late?.[stage] ?? null,
    inRequest: c.inRequest ?? true,
  });
}

describe('Mid-Year 12b-ii: the Talent Box assistant prompt equals OneHR', () => {
  it('has the whole case set', () => {
    expect(rows.length).toBe(68);
    expect(want.size).toBe(rows.length);
  });
  for (const c of rows) {
    it(c.id, () => {
      expect(run(c)).toBe(want.get(c.id));
    });
  }
});
