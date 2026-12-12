// Mid-Year slice 12b-i: the plan part's fit fallback. `teamFitFallback` (over the existing `plainIdpFit`) equals OneHR's own
// `_idp_fit_floor` / `_idp_fit_scores` / `_idp_fit_plain` (cc994df2) on synthetic facts, with the plan part's first name.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { IdpFitFacts } from '../packs/performance/onehr/idp-fit-model';
import { teamFitFallback } from '../packs/performance/onehr/midyear-team-fit';
import { journeyTeamStageTask, teamFirstName, type PlanData } from '../packs/performance/onehr/midyear-team-prompt';
import teamSource from '../packs/performance/onehr/midyear-team-prompt-source.json';

const fx = JSON.parse(readFileSync('scripts/onehr-parity/fixtures/midyear-12b-i-cc994df2.json', 'utf8'));
const cases = JSON.parse(readFileSync('scripts/onehr-parity/cases-midyear-12b-i.json', 'utf8'));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any> & { id: string; kind: string };
const want = new Map<string, unknown>((fx.results as { id: string; expected: unknown }[]).map((r) => [r.id, r.expected]));
const rows: Row[] = cases.cases;

describe('cases equal the fixture', () => {
  it('has 51 cases', () => {
    expect(rows.length).toBe(51);
    expect(want.size).toBe(51);
  });
  for (const c of rows) {
    it(c.id, () => {
      const got = c.kind === 'constants'
        ? { IDP_FIT_LABEL: (teamSource as unknown as { idpFitLabel: Record<string, string> }).idpFitLabel }
        : teamFitFallback(c.rname, c.facts as IdpFitFacts | null, c.mine);
      expect(got).toEqual(want.get(c.id));
    });
  }
});

describe('wiring', () => {
  it('the first name is the plan part\'s own', () => {
    expect(teamFirstName('  person  b ')).toBe('Person');
    expect(teamFirstName(null)).toBe('them');
    // Python's str.split() whitespace, not JS's \s: \x1c and \x85 split (JS \s does not), a BOM does not (JS \s does)
    expect(teamFirstName('ann\x1cbob')).toBe('Ann');
    expect(teamFirstName('ann\x85bob')).toBe('Ann');
    expect(teamFirstName('\ufeffann bob')).toBe('\ufeffAnn');
    expect(teamFirstName('\u3000\u00a0')).toBe('them');
  });

  it('9a reads the fallback only when the insight is not cached', () => {
    const fit = teamFitFallback('Person A', (rows.find((c) => c.id === 'self_ahead_mine') as Row).facts, true);
    const plan: PlanData = {
      goals: [{ area: 'A', target_date: '', experience: '', exposure: '', education: '' }], aiSummary: null, summaryData: null,
      remarkMine: true, missed: false, status: 'shared', managerComment: '', career: {},
    };
    const withFit = journeyTeamStageTask('plan_review', 5, 'Person A', { plan, fit });
    expect(withFit).toContain('Partly fits');
    expect(withFit).toContain(fit?.why as string);
    const cached = journeyTeamStageTask('plan_review', 5, 'Person A',
      { plan: { ...plan, summaryData: { verdictLabel: 'Fits well', verdictWhy: 'cached why' } }, fit });
    expect(cached).toContain('cached why');
    expect(cached).not.toContain(fit?.why as string);
  });
});
