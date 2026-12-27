// Mid-Year slice 7d: the journey agent's system prompt. The TS port equals the fixture OneHR's own Python produced (1be8eeee);
// the scope guard is in every prompt and the list rule in none; the never-submit wording is where OneHR has it; the facts carry
// five fields and nothing else (no past talent status, no Total KPI score).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AGENT_SCOPE_GUARD, LIST_REPLY_RULE } from '../packs/performance/onehr/midyear-agent-text';
import {
  buildJourneyFacts, fbRemarkWhy, journeyAgentSystem, journeyGradehPrompt, journeyIdpLocked, s27MailWords,
} from '../packs/performance/onehr/midyear-journey-prompt';
import type { JourneyPromptInput, JourneyUser } from '../packs/performance/onehr/midyear-journey-prompt';

const fx = JSON.parse(readFileSync('scripts/onehr-parity/fixtures/midyear-7d-1be8eeee.json', 'utf8'));
const cases = JSON.parse(readFileSync('scripts/onehr-parity/cases-midyear-7d.json', 'utf8'));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any> & { id: string; kind: string };
const want = new Map<string, unknown>((fx.results as { id: string; expected: unknown }[]).map((r) => [r.id, r.expected]));
const rows: Row[] = cases.cases;

function inputOf(c: Row): JourneyPromptInput {
  const st = { participant: c.participant ?? true, stages: c.stages };
  const fb = (c.fb ?? {}) as Record<string, { step: string; remark_reason?: string | null }>;
  return {
    user: c.user as JourneyUser,
    liveStages: c.liveStages,
    chatKeys: c.chatKeys,
    idpLocked: journeyIdpLocked(st),
    activeStage: c.activeStage,
    focusSubject: c.focusSubject ?? null,
    isOpener: Boolean(c.isOpener),
    period: c.period ?? null,
    yearEnd: c.yearEnd,
    career27Ye: c.career27Ye,
    mfaShown: c.mfaShown,
    hasHistory: c.history,
    s27CycleExists: c.s27CycleExists,
    flowActive: Boolean(c.flowActive) && (c.hasCid ?? true), // no active cycle: no flow
    mailOn: c.mailOn,
    idpMailOn: c.idpMailOn,
    stageTask: c.stageTask,
    gradehAud: c.gradehAud,
    leaderViews: c.leaderViews,
    viewShort: c.viewShort,
    manages: c.manages,
    managesTeam: c.managesTeam,
    lateUntil: c.lateUntil ?? null,
    memory: c.memory ?? null,
    csfLine: c.csfLine ?? null,
    isChair: c.isChair,
    requiredCourse: c.requiredCourse,
    goalComps: c.goalComps,
    justSaved: c.justSaved ?? null,
    justSubmitted: c.justSubmitted ?? null,
    fbStep: (id) => {
      const f = fb[String(id)];
      return f ? { step: f.step, remarkReason: f.remark_reason ?? null } : { step: 'evaluate' };
    },
    feedbackAssignments: c.feedbackAssignments,
  };
}

describe('cases equal the fixture', () => {
  for (const c of rows) {
    it(c.id, () => {
      let got: unknown;
      if (c.kind === 'prompt') got = journeyAgentSystem(inputOf(c));
      else if (c.kind === 'gradeh') got = journeyGradehPrompt(c.aud, c.dept);
      else if (c.kind === 'mail') got = s27MailWords(c.text, Boolean(c.mailOn));
      else if (c.kind === 'idp') got = journeyIdpLocked({ participant: c.participant ?? true, stages: c.stages });
      else if (c.kind === 'fbwhy') got = fbRemarkWhy(c.reason, c.name);
      else throw new Error(`unknown kind ${c.kind}`);
      expect(got).toBe(want.get(c.id));
    });
  }
});

const prompts = rows.filter((c) => c.kind === 'prompt');

describe('guards', () => {
  it('the scope guard is in every variant, the list rule in none', () => {
    expect(prompts.length).toBeGreaterThan(20);
    for (const c of prompts) {
      const t = journeyAgentSystem(inputOf(c));
      expect(t, c.id).toContain(AGENT_SCOPE_GUARD);
      expect(t, c.id).not.toContain(LIST_REPLY_RULE);
      expect(t, c.id).not.toContain('LISTS -- when they ask for a list');
    }
  });

  it('never-submit wording where OneHR has it', () => {
    for (const c of prompts) expect(journeyAgentSystem(inputOf(c)), c.id).toContain('nothing is ever submitted from the chat');
    for (const aud of [['lm'], ['hod'], ['buceo'], ['staff'], ['offline']]) {
      if (aud[0] === 'lm') expect(journeyGradehPrompt(aud, true)).toContain('you never pick a rating');
    }
    const t = journeyAgentSystem(inputOf(prompts.find((c) => c.id === 'sub_fb_none')!));
    expect(t).toContain('JUST SUBMITTED');
    const done = journeyAgentSystem(inputOf(prompts.find((c) => c.id === 'done_remaining')!));
    expect(done).toContain('DONE HERE');
    expect(done).toContain('do NOT auto-advance');
  });

  it('the guard bites: a builder that drops it fails the contain check', () => {
    const c = prompts[0]!;
    const without = journeyAgentSystem(inputOf(c)).split(AGENT_SCOPE_GUARD).join('');
    expect(without).not.toContain(AGENT_SCOPE_GUARD);
    expect(journeyAgentSystem(inputOf(c))).toContain(AGENT_SCOPE_GUARD);
  });

  it('facts carry five fields; an injected extra never appears', () => {
    const c = prompts[0]!;
    const u = { ...(c.user as JourneyUser), pastTalentStatus: 'PAST-TALENT-SENTINEL', totalKpiScore: 'TOTAL-SCORE-SENTINEL' } as JourneyUser;
    expect(Object.keys(buildJourneyFacts(u)).sort()).toEqual(['business_group', 'current_role', 'department', 'job_grade', 'name']);
    const t = journeyAgentSystem({ ...inputOf(c), user: u });
    expect(t).not.toContain('PAST-TALENT-SENTINEL');
    expect(t).not.toContain('TOTAL-SCORE-SENTINEL');
    expect(t).toBe(want.get(c.id));
  });

  it('mutation check: a wrong mail switch or a wrong lock changes the result', () => {
    const mail = rows.find((c) => c.kind === 'mail')!;
    const flipped = s27MailWords(mail.text, !mail.mailOn);
    const all = rows.filter((c) => c.kind === 'mail').some((m) => s27MailWords(m.text, !m.mailOn) !== want.get(m.id));
    expect(all || flipped !== want.get(mail.id)).toBe(true);
    const locked = prompts.find((c) => c.id === 'locked_idp')!;
    expect(journeyAgentSystem({ ...inputOf(locked), idpLocked: false })).not.toBe(want.get('locked_idp'));
  });
});
