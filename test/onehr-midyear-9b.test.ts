// Mid-Year slice 9b: the three leader agents' prompts (Department Review, calibration, Grade H). The TS port equals the fixture
// OneHR's own Python produced (cc994df2) for every case; the scope guard ends every prompt; the journey variants drop the list rule;
// the facts are typed inputs, so a past talent status or a Total KPI score injected into a row never reaches the prompt.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AGENT_SCOPE_GUARD, LIST_REPLY_RULE } from '../packs/performance/onehr/midyear-agent-text';
import {
  calibMultiBuPrompt, calibOverFramework, calibTboxPromptNote, ghAgentSystem, lateAgentNote, pmBandDistribution,
  pmCalibAssistSystem, pmCalibrationTargetGaps, deptReviewSystem,
} from '../packs/performance/onehr/midyear-leader-prompt';
import type { CalibInput, DeptInput, GhInput } from '../packs/performance/onehr/midyear-leader-prompt';

const fx = JSON.parse(readFileSync('scripts/onehr-parity/fixtures/midyear-9b-cc994df2.json', 'utf8'));
const cases = JSON.parse(readFileSync('scripts/onehr-parity/cases-midyear-9b.json', 'utf8'));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any> & { id: string; kind: string };
const want = new Map<string, string>((fx.results as { id: string; expected: string }[]).map((r) => [r.id, r.expected]));
const rows: Row[] = cases.cases;

function deptOf(c: Row, journey: boolean): DeptInput {
  return {
    journey, axis: c.axis, firstName: c.firstName, scopeLabel: c.scopeLabel, closed: c.closed, cycleIsMidYear: c.cycleIsMidYear,
    lateUntil: c.lateUntil, reedit: c.reedit, sessionLocked: c.sessionLocked, rows: c.rows,
  } as DeptInput;
}
function calibOf(c: Row): CalibInput {
  return {
    journey: Boolean(c.journey), tier: c.tier, dept: c.dept ? deptOf({ ...c.dept, id: c.id, kind: 'dept' }, Boolean(c.journey)) : undefined,
    firstName: c.firstName, scopeLabel: c.scopeLabel, rows: c.rows, curve: c.curve, tol: c.tol, curvePass: c.curvePass,
    multiUnits: c.multiUnits, multiMode: c.multiMode, cgCap: c.cgCap, sessionLocked: c.sessionLocked, groupNote: c.groupNote,
    tboxClassic: c.tboxClassic, lateUntil: c.lateUntil,
  } as CalibInput;
}
function ghOf(c: Row): GhInput {
  return (c.ghKind === 'hod' ? { kind: 'hod', v: c.v } : { kind: 'buceo', v: c.v, onp: c.onp ?? null }) as GhInput;
}
function run(c: Row): string {
  if (c.kind === 'dept') return deptReviewSystem(deptOf(c, Boolean(c.journey)));
  if (c.kind === 'calib') return pmCalibAssistSystem(calibOf(c));
  if (c.kind === 'gh') return ghAgentSystem(ghOf(c));
  throw new Error(`unknown kind ${c.kind}`);
}

describe('cases equal the fixture', () => {
  it('covers every kind', () => {
    expect(rows.length).toBeGreaterThanOrEqual(45);
    for (const k of ['dept', 'calib', 'gh']) expect(rows.some((c) => c.kind === k)).toBe(true);
  });
  for (const c of rows) {
    it(c.id, () => {
      expect(want.has(c.id)).toBe(true);
      expect(run(c)).toBe(want.get(c.id));
    });
  }
});

describe('guards', () => {
  it('a chat prompt ends with the list rule then the scope guard; a journey prompt carries neither (the journey agent adds its own)', () => {
    let chat = 0;
    let journey = 0;
    for (const c of rows) {
      const t = run(c);
      if (c.kind !== 'gh' && c.journey) {
        journey += 1;
        expect(t, c.id).not.toContain(AGENT_SCOPE_GUARD);
        expect(t, c.id).not.toContain(LIST_REPLY_RULE);
      } else {
        chat += 1;
        expect(t, c.id).toContain(AGENT_SCOPE_GUARD);
        expect(t.endsWith(LIST_REPLY_RULE + '\n\n' + AGENT_SCOPE_GUARD), c.id).toBe(true);
      }
    }
    expect(chat).toBeGreaterThan(30);
    expect(journey).toBeGreaterThan(3);
  });

  it('an injected past talent status or Total KPI score never reaches a prompt', () => {
    for (const c of rows.filter((r) => r.kind === 'calib' || r.kind === 'dept')) {
      const bad = (r: Row) => ({ ...r, pastTalentStatus: 'PAST-TALENT-SENTINEL', totalKpiScore: 'TOTAL-SCORE-SENTINEL' });
      const c2 = { ...c, rows: (c.rows as Row[]).map(bad), dept: c.dept ? { ...c.dept, rows: (c.dept.rows as Row[]).map(bad) } : undefined };
      const t = run(c2 as Row);
      expect(t, c.id).not.toContain('PAST-TALENT-SENTINEL');
      expect(t, c.id).not.toContain('TOTAL-SCORE-SENTINEL');
      expect(t, c.id).toBe(want.get(c.id));
    }
  });

  it('the hod tier is the department review, with the calibration journey flag', () => {
    const c = rows.find((r) => r.id === 'calib-hod-journey')!;
    expect(pmCalibAssistSystem(calibOf(c))).toBe(deptReviewSystem(deptOf({ ...c.dept, id: c.id, kind: 'dept' }, true)));
    expect(() => pmCalibAssistSystem({ ...calibOf(c), dept: undefined })).toThrow();
  });

  it('the tier decides who gets the special pass, the Talent Box step and the late note', () => {
    const bu = run(rows.find((r) => r.id === 'calib-buceo-special-pass')!);
    const bg = run(rows.find((r) => r.id === 'calib-bgceo-special-pass-ignored')!);
    expect(bu).toContain('SPECIAL PASS');
    expect(bg).not.toContain('SPECIAL PASS');
    expect(calibTboxPromptNote('bgceo', true)).toBe('');
    expect(calibTboxPromptNote('buceo', false)).toBe('');
    expect(calibTboxPromptNote('buceo', true)).toContain('THEIR THIRD STEP');
    expect(lateAgentNote(null)).toBe('');
  });
});

describe('small helpers follow Python', () => {
  it('half-even rounding of the target counts', () => {
    // 10 people, 5% = 0.5 -> 0; 15% = 1.5 -> 2 (Python round, not Math.round)
    const gaps = pmCalibrationTargetGaps({ UA: 2, BE: 0, ME: 8, AE: 0, OU: 0 }, { UA: 5, BE: 15, ME: 60, AE: 15, OU: 5 });
    expect(gaps).toEqual({ UA: -2, BE: 2, ME: -2, AE: 2, OU: 0 });
    expect(pmCalibrationTargetGaps({ UA: 0, BE: 0, ME: 0, AE: 0, OU: 0 }, { UA: 5, BE: 15, ME: 60, AE: 15, OU: 5 }).ME).toBe(0);
  });
  it('the distribution counts current bands and skips an empty one', () => {
    const d = pmBandDistribution([{ currentBand: 'ME' }, { currentBand: 'ME' }, { currentBand: null }, { currentBand: 'OU' }] as never);
    expect(d).toEqual({ UA: 0, BE: 0, ME: 2, AE: 0, OU: 1 });
  });
  it('a breach needs a gap strictly past the tolerance', () => {
    const g = { UA: -1, BE: 2, ME: 0, AE: -3, OU: 1 };
    expect(calibOverFramework(g, 1)).toEqual({ BE: 2, AE: -3 });
    expect(calibOverFramework(g, 3)).toEqual({});
  });
  it('the multi-unit line is empty below two units and counts per mode', () => {
    expect(calibMultiBuPrompt(1, 'size', 2)).toBe('');
    expect(calibMultiBuPrompt(3, 'size', 2)).toContain('one person per unit');
    expect(calibMultiBuPrompt(3, 'unit', 2)).toContain('the allowance once per unit');
  });
});
