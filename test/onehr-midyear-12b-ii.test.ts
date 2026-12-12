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

function run(c: Row): unknown {
  try {
    return runRaw(c);
  } catch (e) {
    return { error: String((e as Error).message).split(':')[0] };
  }
}

function runRaw(c: Row): string {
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
    expect(rows.length).toBe(75);
    expect(want.size).toBe(rows.length);
  });
  for (const c of rows) {
    it(c.id, () => {
      expect(run(c)).toEqual(want.get(c.id));
    });
  }

  it('guards: a whole-number reference prints as a float, as Python does', () => {
    const t = run(rows.find((r) => r.id === 'bg-ref-float-whole')!) as string;
    expect(t).toContain('"reference_pct": 49.0');
    expect(t).toContain('"reference_pct": 0.0');
  });
  it('guards: group pills without a companies key is a KeyError, null a TypeError', () => {
    expect(run(rows.find((r) => r.id === 'group-pills-no-companies-key')!)).toEqual({ error: 'KeyError' });
    expect(run(rows.find((r) => r.id === 'group-pills-companies-null')!)).toEqual({ error: 'TypeError' });
  });
  it('guards: a source named like an Object.prototype key is not a label', () => {
    const t = run(rows.find((r) => r.id === 'bg-source-proto-keys')!) as string;
    expect(typeof t).toBe('string');
    expect(t).not.toContain('function');
  });
});
