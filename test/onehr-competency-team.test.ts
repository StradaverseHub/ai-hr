/**
 * The line manager's side of the competency review: the service flow, and the database guard of migration 12090 asked
 * directly, by SQL, as each persona on the restricted role (ai_hr_app). Every refusal has a passing twin and is
 * followed by a check that the row did not move. Fixture: test/performance-unit-exclusion-fixture.ts, where
 *   C, R, F report to M1 (who reports to M2); S reports to M0 (dept X, reports to M1); A is C's matrix approver;
 *   `a` is the cycle administrator, who reviews nobody.
 */
import { and, eq, sql, type SQL } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import * as perf from '../packs/performance/service';
import { getCompetencySelf, saveCompetencyAnswers, saveCompetencyRemark as saveOwnRemark, submitCompetencySelf } from '../packs/performance/onehr/competency-self-service';
import { approveCompetencyReview, competencyTeam, competencyTeamPerson, saveCompetencyCall, saveCompetencyRemark } from '../packs/performance/onehr/competency-team-service';
import { closeAll, owner } from './harness';
import { observeStatements } from './helpers/statement-observer';
import { buildFixture, exclude, flagAs, kpiLine, refusal, reviewOf, revisionOf, setKpis, terminateToday, type Fixture } from './performance-unit-exclusion-fixture';

const REFLECTION = 'I led two projects and want to coach others.';
const PERSON_ONLY = /Only this person can answer or submit their own competencies/;
const MANAGER_ONLY = /Only this person's manager can record competency calls/;
const LOCKED = /The competency review is locked/;
const FORWARD = /A competency review only moves forward/;

let f: Fixture;
let C: string;
beforeEach(async () => {
  f = await buildFixture();
  C = await reviewOf(f.cycleId, f.P.C);
  await setKpis(f.a, C, [kpiLine({ title: 'Shared project', moderator: f.P.A.employmentId, source: 'matrix' })]);
});
afterAll(closeAll);

type Item = { self?: string | null; selfRemark?: string; manager?: string | null; managerRemark?: string };
const stored = async (review = C) => {
  const [row] = await owner.db.select().from(schema.onehrReview).where(eq(schema.onehrReview.reviewId, review));
  return { ...row, competencies: row.competencies as Item[] };
};
const guarded = async (review = C) => {
  const { competencies, competencyStatus, competencySelfRemark, competencyManagerRemark } = await stored(review);
  return { competencies, competencyStatus, competencySelfRemark, competencyManagerRemark };
};
/** One UPDATE as the persona; the number of rows it reached (0: row security hides the row from them). */
const direct = (ctx: SessionContext, set: SQL, review = C) => withTenant(ctx, async (tx) =>
  (await tx.execute(sql`update performance_onehr_review set ${set} where review_id=${review}::uuid returning review_id`)).length);
/** Refused by the guard's own words, and the row is as it was. */
async function refused(ctx: SessionContext, set: SQL, why: RegExp, review = C) {
  const before = await guarded(review);
  expect(await refusal(direct(ctx, set, review))).toMatch(why);
  expect(await guarded(review)).toEqual(before);
}
const GUARD_WORDS = /competenc|identity is immutable|finalized assessment review/i;
/** For someone who cannot reach the row at all, or is stopped by the guard: either way nothing is written. */
async function writesNothing(ctx: SessionContext, set: SQL, review = C) {
  const before = await guarded(review);
  const [done] = await Promise.allSettled([direct(ctx, set, review)]);
  if (done.status === 'fulfilled') expect(done.value).toBe(0);
  else expect(await refusal(Promise.reject(done.reason))).toMatch(GUARD_WORDS);
  expect(await guarded(review)).toEqual(before);
}
const put = (index: number, field: string, value: string) => sql`competencies=jsonb_set(competencies, ${`{${index},${field}}`}::text[], to_jsonb(${value}::text))`;
const status = (s: string) => sql`competency_status=${s}`;
const call = put(0, 'manager', 'no');
const callRemark = put(0, 'managerRemark', 'Written by someone else.');
const overall = sql`competency_manager_remark='Written by someone else.'`;
const ownAnswer = put(0, 'self', 'no');
const ownNote = put(0, 'selfRemark', 'Written by someone else.');
const ownRemark = sql`competency_self_remark='Written by someone else.'`;
const MANAGER_FIELDS: [string, SQL][] = [['a call', call], ['a note on a call', callRemark], ['the overall remark', overall], ['the lock', status('reviewed')]];
/** Every call, the overall remark and the lock in one write: how the manager's side is recorded. */
const wholeLock = sql`competencies=(select jsonb_agg(s||'{"manager":"no","managerRemark":"Seen at work."}'::jsonb) from jsonb_array_elements(competencies) s), competency_manager_remark='A steady year.', competency_status='reviewed'`;
const PERSON_FIELDS: [string, SQL][] = [['an answer', ownAnswer], ['a note on an answer', ownNote], ['the self remark', ownRemark]];

async function answerAll(ctx = f.U.C, review = C) {
  expect(await saveCompetencyAnswers(ctx, review, { 'skill-1': 'yes', 'skill-2': 'no' })).toMatchObject({ ok: true });
  expect(await saveOwnRemark(ctx, review, REFLECTION)).toMatchObject({ ok: true });
}
async function submitSelf(ctx = f.U.C, review = C) {
  await answerAll(ctx, review);
  expect(await submitCompetencySelf(ctx, review)).toMatchObject({ ok: true });
}
const lock = async () => { await submitSelf(); expect(await approveCompetencyReview(f.U.M1, C)).toEqual({ ok: true }); };

describe("the manager's flow", () => {
  it('lists only their own people, with where each one stands', async () => {
    await submitSelf();
    const team = await competencyTeam(f.U.M1, f.cycleId);
    expect(team.map((t) => [t.name, t.status])).toEqual([['Person C', 'submitted'], ['Person F', 'pending'], ['Person M0', 'pending'], ['Person R', 'pending']]);
    expect(await competencyTeam(f.U.A, f.cycleId)).toEqual([]);
    expect(await competencyTeam(f.U.C, f.cycleId)).toEqual([]);
    expect(await competencyTeam(f.a, f.cycleId)).toEqual([]);
  });

  it('leaves out someone who is not taking part', async () => {
    const M0 = await reviewOf(f.cycleId, f.P.M0);
    const ids = async () => (await competencyTeam(f.U.M1, f.cycleId)).map((t) => t.reviewId);
    expect(await ids()).toContain(M0);
    await exclude(f.a, f.cycleId, f.b.companyId, f.dept.X);
    expect(await ids()).not.toContain(M0);
  });

  it('shows one person: what they submitted, both levels, and no call yet', async () => {
    await submitSelf();
    const card = (await competencyTeamPerson(f.U.M1, C))!;
    expect(card).toMatchObject({ name: 'Person C', status: 'submitted', theirRemark: REFLECTION, remark: '' });
    expect(card.items.map((i) => i.competencyId)).toEqual(['skill-1', 'skill-2']);
    for (const ctx of [f.U.A, f.U.R, f.U.C, f.a, f.U.M0]) await refusal(competencyTeamPerson(ctx, C));
  });

  it('keeps a call in progress private to the manager, then locks it for good', async () => {
    await submitSelf();
    expect(await saveCompetencyCall(f.U.M1, C, 'skill-1', 'yes', 'Agreed, seen in the weekly review.')).toEqual({ ok: true });
    expect(await saveCompetencyRemark(f.U.M1, C, 'A steady year.')).toEqual({ ok: true });
    expect(await stored()).toMatchObject({ competencyStatus: 'submitted', competencyManagerRemark: '' });
    expect((await stored()).competencies.map((c) => [c.manager ?? null, c.managerRemark ?? ''])).toEqual([[null, ''], [null, '']]);
    const drafts = (ctx: SessionContext) => withTenant(ctx, (tx) => tx.select().from(schema.assessmentDraft).where(and(eq(schema.assessmentDraft.reviewId, C), eq(schema.assessmentDraft.kind, 'competency_manager'))));
    expect(await drafts(f.U.M1)).toHaveLength(1);
    for (const ctx of [f.U.C, f.U.A, f.a]) expect(await drafts(ctx)).toHaveLength(0);
    expect(await competencyTeamPerson(f.U.M1, C)).toMatchObject({ remark: 'A steady year.' });

    expect(await approveCompetencyReview(f.U.M1, C)).toEqual({ ok: true });
    expect(await stored()).toMatchObject({ competencyStatus: 'reviewed', competencyManagerRemark: 'A steady year.' });
    expect((await stored()).competencies.map((c) => [c.manager, c.managerRemark])).toEqual([['yes', 'Agreed, seen in the weekly review.'], ['no', '']]);
    expect(await drafts(f.U.M1)).toHaveLength(0);
    for (const again of [() => saveCompetencyCall(f.U.M1, C, 'skill-1', 'no', ''), () => saveCompetencyRemark(f.U.M1, C, 'Changed.'), () => approveCompetencyReview(f.U.M1, C)])
      expect(await again()).toMatchObject({ ok: false, error: expect.stringMatching(/locked/) });
  });

  it('refuses everyone who is not the reviewer, and the reviewer before submission', async () => {
    for (const act of [() => saveCompetencyCall(f.U.M1, C, 'skill-1', 'yes', ''), () => saveCompetencyRemark(f.U.M1, C, 'Early.'), () => approveCompetencyReview(f.U.M1, C)])
      expect(await act()).toMatchObject({ ok: false, error: expect.stringMatching(/Not submitted yet/) });
    await submitSelf();
    const before = await guarded();
    for (const ctx of [f.U.A, f.U.R, f.U.C, f.U.M0, f.U.M2, f.a]) {
      await refusal(saveCompetencyCall(ctx, C, 'skill-1', 'no', 'Not mine to say.'));
      await refusal(saveCompetencyRemark(ctx, C, 'Not mine to say.'));
      await refusal(approveCompetencyReview(ctx, C));
    }
    expect(await guarded()).toEqual(before);
  });

  it('lets one of two approvals at the same moment through', async () => {
    await submitSelf();
    const both = await Promise.all([approveCompetencyReview(f.U.M1, C), approveCompetencyReview(f.U.M1, C)].map((p) => p.catch((e: Error) => ({ ok: false, error: e.message }))));
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect((await stored()).competencyStatus).toBe('reviewed');
  });
});

describe('the database guard: the manager\'s own fields', () => {
  it('lets the effective reviewer write them, with the lock, once the person has submitted', async () => {
    await submitSelf();
    expect(await direct(f.U.M1, wholeLock)).toBe(1);
    expect((await stored()).competencyStatus).toBe('reviewed');
  });

  it('refuses the reviewer before submission', async () => {
    for (const [, set] of MANAGER_FIELDS) await refused(f.U.M1, set, MANAGER_ONLY);
  });

  it('refuses the person, a matrix manager and a cycle administrator, who all reach the row', async () => {
    await submitSelf();
    for (const ctx of [f.U.C, f.U.A, f.a]) {
      expect(await direct(ctx, sql`revision=revision+1`)).toBe(1);
      for (const [, set] of MANAGER_FIELDS) await refused(ctx, set, MANAGER_ONLY);
    }
  });

  it("lets a colleague, another person's manager and another tenant's manager write nothing", async () => {
    await submitSelf();
    const foreign = { ...f.U.M1, tenantId: '00000000-0000-4000-8000-000000000001' };
    for (const ctx of [f.U.R, f.U.M0, foreign]) for (const [, set] of MANAGER_FIELDS) await writesNothing(ctx, set);
  });

  it('refuses a left-out manager, whose reviewer rights go one level up', async () => {
    const S = await reviewOf(f.cycleId, f.P.S);
    await submitSelf(f.U.S, S);
    expect(await flagAs(f.U.M0, sql`app.onehr_effective_reviewer(${S}::uuid)`)).toBe(true);
    await exclude(f.a, f.cycleId, f.b.companyId, f.dept.X);
    for (const [, set] of MANAGER_FIELDS) await writesNothing(f.U.M0, set, S);
    expect(await direct(f.U.M1, wholeLock, S)).toBe(1);
  });

  it('refuses a former manager and a manager who has left', async () => {
    await submitSelf();
    await owner.db.update(schema.reportingLine).set({ managerEmploymentId: f.P.M2.employmentId }).where(eq(schema.reportingLine.subordinateEmploymentId, f.P.C.employmentId));
    await owner.db.update(schema.performanceReview).set({ reviewerEmploymentId: f.P.M2.employmentId }).where(eq(schema.performanceReview.id, C));
    for (const [, set] of MANAGER_FIELDS) await writesNothing(f.U.M1, set);
    await terminateToday(f.P.M2);
    await writesNothing(f.U.M2, wholeLock);
  });

  it('lets the manager HR has set take over', async () => {
    await submitSelf();
    await owner.db.update(schema.performanceReview).set({ reviewerEmploymentId: f.P.M2.employmentId }).where(eq(schema.performanceReview.id, C));
    expect(await direct(f.U.M2, wholeLock)).toBe(1);
  });
});

describe("the database guard: the person's own fields", () => {
  it('refuses everyone else, before and after submission', async () => {
    for (const ctx of [f.U.M1, f.U.A, f.a]) {
      for (const [, set] of PERSON_FIELDS) await refused(ctx, set, PERSON_ONLY);
      await refused(ctx, status('submitted'), PERSON_ONLY);
    }
    await submitSelf();
    for (const ctx of [f.U.M1, f.U.A, f.a]) for (const [, set] of PERSON_FIELDS) await refused(ctx, set, PERSON_ONLY);
  });

  it('refuses a manager who rewrites the answer in the same write as the call', async () => {
    await submitSelf();
    await refused(f.U.M1, sql`competencies=jsonb_set(jsonb_set(competencies,'{0,self}','"no"'),'{0,manager}','"no"'), competency_status='reviewed'`, PERSON_ONLY);
  });

  it('lets the person write and submit, then nothing more', async () => {
    await answerAll();
    expect(await direct(f.U.C, sql`competencies=jsonb_set(jsonb_set(competencies,'{0,self}','"yes"'),'{1,self}','"no"'), competency_self_remark='Mine.', competency_status='submitted'`)).toBe(1);
    for (const [, set] of PERSON_FIELDS) await refused(f.U.C, set, PERSON_ONLY);
  });

  // This guard fires before the identity trigger (onehr_links) by name, so the words of a refusal show whose row it judged.
  it('judges who owns the row by what is stored, not by what the same update says', async () => {
    await refused(f.U.A, sql`employment_id=${f.P.A.employmentId}::uuid, ${ownAnswer}`, PERSON_ONLY);
    await submitSelf();
    const elsewhere = await reviewOf(f.cycleId, f.P.M1);
    await refused(f.U.M1, sql`review_id=${elsewhere}::uuid, ${wholeLock}`, /Invalid assessment subject|assessment record identity is immutable/);
  });

  it('moves only forward: nobody re-opens, and nobody skips the submission', async () => {
    for (const ctx of [f.U.C, f.U.M1, f.a]) await refused(ctx, status('reviewed'), MANAGER_ONLY);
    await submitSelf();
    for (const ctx of [f.U.C, f.U.M1, f.U.A, f.a]) await refused(ctx, status('pending'), FORWARD);
  });
});

describe('the database guard: after the lock', () => {
  it('refuses any change to the review, whoever asks', async () => {
    await lock();
    const changes = [...MANAGER_FIELDS.slice(0, 3), ...PERSON_FIELDS].map(([, set]) => set)
      .concat(status('pending'), status('submitted'), put(0, 'text', 'Another skill'), sql`competencies='[]'::jsonb`);
    for (const ctx of [f.U.C, f.U.M1, f.a]) for (const set of changes) await refused(ctx, set, /locked|Only HR can replace an unstarted competency assignment/);
    for (const ctx of [f.U.C, f.U.M1, f.a]) for (const [, set] of [...MANAGER_FIELDS.slice(0, 3), ...PERSON_FIELDS]) await refused(ctx, set, LOCKED);
  });

  it('still lets an unrelated column through', async () => {
    await lock();
    for (const ctx of [f.U.C, f.U.M1, f.a]) expect(await direct(ctx, sql`revision=revision+1`)).toBe(1);
  });
});

describe('the competency list itself', () => {
  const relist = sql`competencies=jsonb_set(competencies,'{0,text}','"Reworded skill"')`;
  it('is changed by the cycle administrator only, and only before the person starts', async () => {
    for (const ctx of [f.U.C, f.U.M1, f.U.A]) await refused(ctx, relist, /Only HR can replace an unstarted competency assignment/);
    expect(await direct(f.a, relist)).toBe(1);
    await answerAll();
    await refused(f.a, sql`competencies=jsonb_set(competencies,'{0,text}','"Reworded again"')`, /Only HR can replace an unstarted competency assignment/);
  });
});

describe('answers the person has not submitted', () => {
  it('stay out of the row and of every view but their own, and reach the reviewer on submit', async () => {
    await answerAll();
    expect(await getCompetencySelf(f.U.C, C)).toMatchObject({ card: { answered: 2 } });
    const blank = async () => {
      for (const ctx of [f.U.M1, f.U.A, f.a]) {
        const [row] = await withTenant(ctx, (tx) => tx.select().from(schema.onehrReview).where(eq(schema.onehrReview.reviewId, C)));
        expect(row.competencySelfRemark).toBe('');
        expect((row.competencies as Item[]).map((c) => [c.self ?? null, c.selfRemark ?? ''])).toEqual([[null, ''], [null, '']]);
        expect(JSON.stringify(await perf.getOnehrReview(ctx, C))).not.toContain(REFLECTION);
        const drafts = await withTenant(ctx, (tx) => tx.select().from(schema.assessmentDraft).where(eq(schema.assessmentDraft.reviewId, C)));
        expect(drafts).toHaveLength(0);
      }
      const card = await competencyTeamPerson(f.U.M1, C);
      expect(card).toMatchObject({ status: 'pending', theirRemark: '' });
      expect(JSON.stringify(card)).not.toContain(REFLECTION);
    };
    await blank();
    expect(await submitCompetencySelf(f.U.C, C)).toMatchObject({ ok: true });
    expect(await competencyTeamPerson(f.U.M1, C)).toMatchObject({ status: 'submitted', theirRemark: REFLECTION });
    expect((await stored()).competencies.map((c) => c.self)).toEqual(['yes', 'no']);
  });

  it('are blanked by the reader too, should a row still hold them', async () => {
    const { competencies } = await stored();
    await owner.db.update(schema.onehrReview).set({ competencySelfRemark: REFLECTION, competencies: competencies.map((c) => ({ ...c, self: 'yes' as const, selfRemark: 'Half a thought.' })) }).where(eq(schema.onehrReview.reviewId, C));
    for (const ctx of [f.U.M1, f.a]) {
      const seen = JSON.stringify(await perf.getOnehrReview(ctx, C));
      expect(seen).not.toContain(REFLECTION);
      expect(seen).not.toContain('Half a thought.');
      expect((await perf.getOnehrReview(ctx, C))!.competencies.every((c) => !c.self)).toBe(true);
    }
    expect(JSON.stringify(await perf.getOnehrReview(f.U.C, C))).toContain(REFLECTION);
  });
});

const NEEDS = /Your calls move their potential .* add your remark on why before you lock/;
const viaScreen = async (answer: 'yes' | 'no', remark: string) => {
  await saveCompetencyCall(f.U.M1, C, 'skill-2', answer, '');
  if (remark) await saveCompetencyRemark(f.U.M1, C, remark);
  const done = await approveCompetencyReview(f.U.M1, C);
  if (!done.ok) throw new Error(done.error);
};
const viaReview = async (answer: 'yes' | 'no', remark: string) =>
  perf.submitOnehrCompetencies(f.U.M1, C, await revisionOf(C), { 'skill-1': { answer: 'yes', remark: '' }, 'skill-2': { answer, remark: '' } }, true, remark);
const WAYS_IN: [string, typeof viaScreen][] = [['the review screen', viaScreen], ['the older review form', viaReview]];

describe('one approval rule on both ways in', () => {
  // Four colleagues answer yes throughout (360 = 100%), so the potential is 40% of that plus 60% of the competencies:
  // the person's own answers (1 of 2.5) give 40 + 24 = 64, Mid; a yes on skill-2 as well gives 40 + 60 = 100, High.
  beforeEach(async () => {
    const { statements } = await stored();
    const answers = Object.fromEntries((statements as { id: string }[]).map((s) => [s.id, 'yes']));
    for (const [key, peer] of Object.entries({ R: f.P.R, F: f.P.F, S: f.P.S, Q: f.P.Q })) {
      const [{ id }] = await owner.db.insert(schema.peerFeedbackRequest).values({ tenantId: f.b.tenantId, reviewId: C, subjectEmploymentId: f.P.C.employmentId, peerEmploymentId: peer.employmentId, subjectName: 'Person C', peerName: `Person ${key}`, cycleName: 'Unit exclusion cycle' }).returning({ id: schema.peerFeedbackRequest.id });
      await owner.db.insert(schema.onehrPanel).values({ requestId: id, tenantId: f.b.tenantId, reviewId: C, subjectEmploymentId: f.P.C.employmentId, peerEmploymentId: peer.employmentId, relationship: 'peer', answers, submittedAt: new Date() });
    }
  });
  it.each(WAYS_IN)('%s wants the overall remark only when the calls move their potential', async (_, approve) => {
    await submitSelf();
    const before = await guarded();
    expect(await refusal(approve('yes', ''))).toMatch(NEEDS);
    expect(await guarded()).toEqual(before);
    await approve('yes', 'Ready for more, seen on the last project.');
    expect(await stored()).toMatchObject({ competencyStatus: 'reviewed', competencyManagerRemark: 'Ready for more, seen on the last project.' });
  });

  it.each(WAYS_IN)('%s asks for no remark when nothing moves', async (_, approve) => {
    await submitSelf();
    await approve('no', '');
    expect(await stored()).toMatchObject({ competencyStatus: 'reviewed', competencyManagerRemark: '' });
  });
});

describe('the same rule when there is no 360 to combine', () => {
  // The competencies are then compared alone, on the cycle's cut-offs (40 and 74.29, both inclusive): 1 of 2.5 is 40%,
  // Low; a yes on skill-2 as well is 100%, High.
  it.each(WAYS_IN)('%s wants the overall remark when the calls move the competency band', async (_, approve) => {
    await submitSelf();
    const before = await guarded();
    expect(await refusal(approve('yes', ''))).toMatch(NEEDS);
    expect(await guarded()).toEqual(before);
    await approve('yes', 'Ready for more, seen on the last project.');
    expect(await stored()).toMatchObject({ competencyStatus: 'reviewed', competencyManagerRemark: 'Ready for more, seen on the last project.' });
  });

  it.each(WAYS_IN)('%s asks for no remark when the band stands', async (_, approve) => {
    await submitSelf();
    await approve('no', '');
    expect(await stored()).toMatchObject({ competencyStatus: 'reviewed', competencyManagerRemark: '' });
  });
});

describe('which cut-offs the competencies are compared on', () => {
  // Ten current-level competencies, four answered yes by the person and a fifth by the manager: 40% to 50%. A grade with
  // 360 behaviours uses the cycle's cut-offs (Low to Mid); a grade with none uses the fixed 75 and 40 (Mid both times).
  const prepare = async (behaviours: boolean) => {
    await submitSelf();
    const item = (await stored()).competencies[0];
    const ten = Array.from({ length: 10 }, (_, i) => ({ ...item, id: `skill-${i + 1}`, future: false, self: [0, 2, 3, 4].includes(i) ? 'yes' : 'no' }));
    await owner.db.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role=replica`);
      await tx.execute(sql`update performance_onehr_review set competencies=${JSON.stringify(ten)}::jsonb where review_id=${C}::uuid`);
      if (!behaviours) await tx.execute(sql`update performance_onehr_cycle set policy=jsonb_set(policy,'{framework}',
        (select jsonb_agg(jsonb_set(e,'{statements}','[]'::jsonb)) from jsonb_array_elements(policy->'framework') e)) where cycle_id=${f.cycleId}::uuid`);
    });
  };

  it('are the cycle\'s own for a grade with 360 behaviours', async () => {
    await prepare(true);
    expect(await refusal(viaScreen('yes', ''))).toMatch(NEEDS);
    expect((await stored()).competencyStatus).toBe('submitted');
  });

  it('are the fixed ones for a grade with none', async () => {
    await prepare(false);
    await viaScreen('yes', '');
    expect(await stored()).toMatchObject({ competencyStatus: 'reviewed', competencyManagerRemark: '' });
  });
});

describe('what the person sees of a locked review', () => {
  const NOTE = 'A note on one competency.', REMARK = 'A remark on the whole year.';
  const lockWithWords = async () => {
    await submitSelf();
    await saveCompetencyCall(f.U.M1, C, 'skill-1', 'no', NOTE);
    await saveCompetencyRemark(f.U.M1, C, REMARK);
    expect(await approveCompetencyReview(f.U.M1, C)).toEqual({ ok: true });
  };
  const seenBy = async (ctx: SessionContext) => (await perf.getOnehrReview(ctx, C))!;
  const hidden = async () => {
    const seen = await seenBy(f.U.C);
    expect(seen.competencyStatus).toBe('reviewed');
    expect(seen.competencies.map((c) => [c.self, c.manager, c.managerRemark])).toEqual([['yes', null, ''], ['no', null, '']]);
    expect(seen.competencyManagerRemark).toBe('');
    expect(seen.competencyManagerSections).toEqual({});
    for (const words of [NOTE, REMARK]) expect(JSON.stringify(seen)).not.toContain(words);
  };
  const shown = async (ctx: SessionContext) => {
    const seen = await seenBy(ctx);
    expect(seen.competencies[0]).toMatchObject({ manager: 'no', managerRemark: NOTE });
    expect(seen.competencyManagerRemark).toBe(REMARK);
  };
  const cycleStatus = (s: 'calibration' | 'closed') => owner.db.update(schema.reviewCycle).set({ status: s }).where(eq(schema.reviewCycle.id, f.cycleId));

  it("waits for the release while the cycle runs; the manager and Group People see it at once", async () => {
    await lockWithWords();
    await hidden();
    for (const ctx of [f.U.M1, f.a]) await shown(ctx);
    await cycleStatus('calibration');
    await hidden();
    for (const [performanceReleasedAt, potentialReleasedAt] of [[new Date(), null], [new Date(), new Date()]] as const) {
      await owner.db.insert(schema.assessmentRelease).values({ reviewId: C, tenantId: f.b.tenantId, updatedBy: f.b.adminUserId, performanceReleasedAt, potentialReleasedAt })
        .onConflictDoUpdate({ target: schema.assessmentRelease.reviewId, set: { performanceReleasedAt, potentialReleasedAt } });
      await (potentialReleasedAt ? shown(f.U.C) : hidden());
    }
  });

  it('is there to read in a cycle that has closed', async () => {
    await lockWithWords();
    await cycleStatus('closed');
    await shown(f.U.C);
  });
});

describe('two windows open on one person', () => {
  it('refuses to save or lock from a card that has since changed', async () => {
    await submitSelf();
    const seen = (await competencyTeamPerson(f.U.M1, C))!;
    const from = { revision: seen.revision, draftRevision: seen.draftRevision };
    expect(await saveCompetencyCall(f.U.M1, C, 'skill-1', 'yes', 'First window.', from)).toEqual({ ok: true });
    for (const late of [() => saveCompetencyCall(f.U.M1, C, 'skill-1', 'no', 'Second window.', from), () => saveCompetencyRemark(f.U.M1, C, 'Second window.', from), () => approveCompetencyReview(f.U.M1, C, from)])
      expect(await refusal(late())).toMatch(/This record changed/);
    const now = (await competencyTeamPerson(f.U.M1, C))!;
    expect(JSON.stringify(now)).toContain('First window.');
    expect(JSON.stringify(now)).not.toContain('Second window.');
    const fresh = { revision: now.revision, draftRevision: now.draftRevision };
    expect(await refusal(approveCompetencyReview(f.U.M1, C, { ...fresh, revision: fresh.revision - 1 }))).toMatch(/This record changed/);
    expect((await stored()).competencyStatus).toBe('submitted');
    expect(await approveCompetencyReview(f.U.M1, C, fresh)).toEqual({ ok: true });
  });
});

it('reads the team in the same number of statements however many people are on it', async () => {
  const many = await observeStatements(() => competencyTeam(f.U.M1, f.cycleId));
  const none = await observeStatements(() => competencyTeam(f.U.C, f.cycleId));
  expect([many.result.length, none.result.length]).toEqual([4, 0]);
  expect(many.statements.length).toBe(none.statements.length);
});
