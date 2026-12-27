// Mid-Year slice 9a: the line manager and leader team chat prompt. The TS port equals the fixture OneHR's own Python produced
// (1be8eeee); the scope guard and the list rule are in every prompt; the facts carry no past talent status and no Total KPI score.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AGENT_SCOPE_GUARD, LIST_REPLY_RULE } from '../packs/performance/onehr/midyear-agent-text';
import {
  buildTeamPrompt, journeyTeamNextStage, journeyTeamStageTask, teamAllDone,
} from '../packs/performance/onehr/midyear-team-prompt';
import { journeyTeamProfiles, type TeamPromptInput } from '../packs/performance/onehr/midyear-team-prompt';

const fx = JSON.parse(readFileSync('scripts/onehr-parity/fixtures/midyear-9a-1be8eeee.json', 'utf8'));
const cases = JSON.parse(readFileSync('scripts/onehr-parity/cases-midyear-9a.json', 'utf8'));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any> & { id: string; kind: string };
const want = new Map<string, unknown>((fx.results as { id: string; expected: unknown }[]).map((r) => [r.id, r.expected]));
const rows: Row[] = cases.cases;

/** A case from before 724 says nothing of other approvers: the viewer holds every KPI. */
function stageOf(c: Row): TeamPromptInput['stage'] {
  const st = c.stage ?? {};
  return st.pm ? { ...st, pm: { ownKpis: 0, ...st.pm } } : st;
}

function inputOf(c: Row): TeamPromptInput {
  return {
    firstName: c.user?.firstName ?? null,
    liveStages: c.live,
    reports: c.reports,
    profiles: c.profileRows ?? [],
    reqView: c.reqView ?? null,
    viewTier: c.viewTier ?? null,
    talentBoxScope: c.tbScope ?? null,
    activeStage: c.active,
    reportId: c.reportId ?? null,
    reportName: c.reportName ?? null,
    isOpener: Boolean(c.opener),
    mode: c.mode ?? null,
    stage: stageOf(c),
  };
}

describe('cases equal the fixture', () => {
  it('has 120 cases', () => {
    expect(rows.length).toBe(120);
    expect(want.size).toBe(120);
  });
  for (const c of rows) {
    it(c.id, () => {
      let got: unknown;
      if (c.kind === 'prompt') got = buildTeamPrompt(inputOf(c));
      else if (c.kind === 'task') got = journeyTeamStageTask(c.active, c.reportId ?? null, c.reportName ?? null, stageOf(c));
      else if (c.kind === 'next') got = journeyTeamNextStage(c.live, c.active ?? null);
      else if (c.kind === 'alldone') got = teamAllDone(c.reports);
      else throw new Error(`unknown kind ${c.kind}`);
      expect(got).toEqual(want.get(c.id));
    });
  }
});

const prompts = rows.filter((c) => c.kind === 'prompt');

describe('guards', () => {
  it('the scope guard and the list rule are in every team prompt', () => {
    expect(prompts.length).toBeGreaterThan(20);
    for (const c of prompts) {
      const t = buildTeamPrompt(inputOf(c));
      expect(t, c.id).toContain(AGENT_SCOPE_GUARD);
      expect(t, c.id).toContain(LIST_REPLY_RULE);
    }
  });

  it('the guard bites: a builder that drops it fails the contain check', () => {
    const c = prompts[0]!;
    const without = buildTeamPrompt(inputOf(c)).split(AGENT_SCOPE_GUARD).join('');
    expect(without).not.toContain(AGENT_SCOPE_GUARD);
  });

  it('an injected past talent status or Total KPI score never appears', () => {
    for (const c of prompts.slice(0, 6)) {
      const i = inputOf(c) as TeamPromptInput & Record<string, unknown>;
      i.pastTalentStatus = 'PAST-TALENT-SENTINEL';
      i.totalKpiScore = 'TOTAL-SCORE-SENTINEL';
      const t = buildTeamPrompt(i);
      expect(t).not.toContain('PAST-TALENT-SENTINEL');
      expect(t).not.toContain('TOTAL-SCORE-SENTINEL');
      expect(t).toBe(want.get(c.id));
    }
  });

  it('a stray field on a profile or report row never reaches the prompt (rows are copied by name)', () => {
    const c = prompts.find((x) => x.id === 'profiles-full')!;
    const i = inputOf(c);
    const stray = { past_talent: 'PAST-TALENT-SENTINEL', total_kpi_score: 'TOTAL-SCORE-SENTINEL' };
    const t = buildTeamPrompt({
      ...i,
      profiles: i.profiles.map((r) => ({ ...r, ...stray })),
      reports: i.reports.map((r) => ({ ...r, ...stray })),
    });
    expect(t).not.toContain('SENTINEL');
    expect(t).toBe(want.get(c.id));
    // falsified: a projection that copies the whole row lets the sentinel through
    expect(JSON.stringify(i.profiles.map((r) => ({ ...r, ...stray })))).toContain('PAST-TALENT-SENTINEL');
  });

  it('the profile projection skips None and "" and keeps OneHR\'s labels in order', () => {
    expect(journeyTeamProfiles([{ full_name: 'Person A', employee_id: '', job_title: null, job_grade: '12', line_manager: 'Person M' }]))
      .toEqual([{ name: 'Person A', job_grade: '12', line_manager: 'Person M' }]);
    expect(Object.keys(journeyTeamProfiles([{ line_manager: 'M', full_name: 'A' }])[0]!)).toEqual(['name', 'line_manager']);
  });

  it('next stage and all-done mutations change the result', () => {
    const n = rows.filter((c) => c.kind === 'next');
    expect(n.some((c) => journeyTeamNextStage([], c.active ?? null) !== want.get(c.id))).toBe(true);
    const a = rows.filter((c) => c.kind === 'alldone');
    expect(a.some((c) => teamAllDone([]) !== want.get(c.id))).toBe(true);
  });
});
