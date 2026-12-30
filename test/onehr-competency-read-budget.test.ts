/** Competency self-assessment: the five actions of the employee's own part on a real Postgres, and what each may cost
 * (ADR 0181; docs/SCALE-AND-RELEASE-RULES.md).
 *
 * Measured in the fictional 71-company group fixture (1,000 employments). Transactions and statements stay within BUDGETS, and are the same
 * for a person with one skill as for a person with five: nothing here asks once per competency. What the conversation's model read out of the
 * person's words is stood in for, so `askCompetencyAgentAction` covers our own reads and writes around it, on the costliest path (answers and
 * a remark both found). Budgets only go down. All names are invented. */
import { randomUUID } from 'node:crypto';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
const talk = vi.hoisted(() => ({ sendReviewMessage: vi.fn() }));
vi.mock('next/cache', async (original) => ({ ...await original<typeof import('next/cache')>(), revalidatePath: vi.fn() }));
vi.mock('../lib/session', async (original) => ({ ...await original<typeof import('../lib/session')>(), getSession: async () => state.session }));
vi.mock('../packs/performance/onehr/conversation', async (original) => ({ ...await original<object>(), ...talk }));

import {
  askCompetencyAgentAction, readCompetencySelfAction, saveCompetencyAnswersAction, saveCompetencyRemarkAction, submitCompetencySelfAction,
} from '../app/performance/onehr/competency-self-actions';
import { hireEmployee, setReportingLine } from '../core/org';
import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { todayInKualaLumpur } from '../lib/hr-date';
import framework from '../packs/performance/onehr/framework.json';
import { defaultPolicy } from '../packs/performance/onehr/model';
import * as perf from '../packs/performance/service';
import { adminCtx, closeAll, createAppUser, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule } from './harness';
import { buildScaleFixture } from './helpers/ai-centre-scale-fixture';
import { observeStatements } from './helpers/statement-observer';

type Key = 'read' | 'saveAnswers' | 'saveRemark' | 'ask' | 'submit';
const BUDGETS: Record<Key, { transactions: number; statements: number }> = {
  read: { transactions: 1, statements: 5 }, saveAnswers: { transactions: 1, statements: 9 }, saveRemark: { transactions: 1, statements: 9 },
  ask: { transactions: 6, statements: 32 }, submit: { transactions: 1, statements: 12 },
};
const year = Number(todayInKualaLumpur().slice(0, 4));
const SKILLS = { few: 1, many: 5 } as const;
type Who = keyof typeof SKILLS;
const measured: Record<string, { transactions: number; statements: number; ms: number }> = {};
const at = {} as Record<Who, { session: SessionContext; reviewId: string; ids: string[] }>;

async function measure<T>(key: Key, who: Who, work: () => Promise<T>) {
  state.session = at[who].session;
  const o = await observeStatements(work);
  measured[`${key}|${who}`] = { transactions: o.transactions, statements: o.statements.length, ms: Math.round(o.ms) };
  return o.result;
}

beforeAll(async () => {
  await migrateTestDb(); await resetDb();
  const b = await seedBase();
  await setModule(b.tenantId, 'performance', 'active');
  await buildScaleFixture(b, { employments: 1000, events: 200 });
  const a = await entitledCtx(b);
  const hire = (fullName: string) => hireEmployee(adminCtx(b), { person: { fullName, primaryEmail: `${randomUUID()}@fixture.test` }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: `${year - 2}-01-01` });
  const manager = await hire('Fictional manager');
  const { cycleId } = await perf.createCycle(a, { name: 'Fictional year end', companyId: b.companyId, periodStart: `${year}-01-01`, periodEnd: `${year}-12-31` });
  const policy = defaultPolicy(framework);
  const people = {} as Record<Who, Awaited<ReturnType<typeof hire>>>;
  policy.profiles = [];
  for (const [who, skills] of Object.entries(SKILLS) as [Who, number][]) {
    const code = who === 'few' ? '12' : '13';
    const [grade] = await owner.db.insert(schema.jobGrade).values({ tenantId: b.tenantId, code, name: `Grade ${code}` }).returning();
    people[who] = await hire(`Fictional ${who}`);
    await owner.db.update(schema.employment).set({ gradeId: grade.id }).where(eq(schema.employment.id, people[who].employmentId));
    await setReportingLine(a, { subordinateEmploymentId: people[who].employmentId, managerEmploymentId: manager.employmentId, lineType: 'administrative', validFrom: `${year - 2}-01-01` });
    const competencies = Array.from({ length: skills }, (_, i) => [false, true].map((future) => ({
      id: `${who}-${i}-${future ? 'next' : 'now'}`, principle: 'Technical', text: 'Does the work.', future, skillTitle: `Skill ${i}` }))).flat();
    policy.profiles.push({ id: randomUUID(), companyId: b.companyId, grade: code, name: `Role ${who}`, competencies });
    at[who] = { session: undefined as never, reviewId: '', ids: competencies.map((c) => c.id) };
  }
  // The group fixture's own people carry no grade, and opening a cycle needs one for everybody in the company: a grade with no profile.
  const [other] = await owner.db.insert(schema.jobGrade).values({ tenantId: b.tenantId, code: '14', name: 'Grade 14' }).returning();
  await owner.db.update(schema.employment).set({ gradeId: other!.id }).where(and(eq(schema.employment.tenantId, b.tenantId), isNull(schema.employment.gradeId)));
  await perf.configureOnehrCycle(a, cycleId, null, policy);
  await perf.openCycle(a, { cycleId });
  for (const who of Object.keys(SKILLS) as Who[]) {
    const { personId, employmentId } = people[who];
    at[who].session = { ...a, userId: await createAppUser(b.tenantId, personId, 'employee'), personId, roles: ['employee'], grants: undefined };
    const [review] = await owner.db.select({ id: schema.performanceReview.id }).from(schema.performanceReview).where(and(eq(schema.performanceReview.cycleId, cycleId), eq(schema.performanceReview.employmentId, employmentId)));
    at[who].reviewId = review!.id;
  }
}, 600_000);
afterAll(async () => { console.log('ONEHR_COMPETENCY_BUDGET ' + JSON.stringify(measured)); await closeAll(); });

describe('what the competency self-assessment costs the database', () => {
  it('every action does its work from first read to locked, for one skill and for five', async () => {
    for (const who of Object.keys(SKILLS) as Who[]) {
      const { session, reviewId, ids } = at[who];
      const all = (answer: 'yes' | 'no') => Object.fromEntries(ids.map((id) => [id, answer]));
      expect(await measure('read', who, () => readCompetencySelfAction(reviewId))).toMatchObject({ ok: true, journey: { card: { total: ids.length, answered: 0 } } });
      expect(await measure('saveAnswers', who, () => saveCompetencyAnswersAction(reviewId, all('yes')))).toMatchObject({ ok: true, data: { answered: ids.length } });
      expect(await measure('saveRemark', who, () => saveCompetencyRemarkAction(reviewId, 'I run the weekly review.'))).toEqual({ ok: true });
      // Written over the owner's own connection, which is not the one observed: the conversation's writes are not ours to count.
      talk.sendReviewMessage.mockImplementationOnce(async () => {
        const [row] = await owner.db.select({ revision: schema.onehrReview.revision }).from(schema.onehrReview).where(eq(schema.onehrReview.reviewId, reviewId));
        await owner.db.insert(schema.assessmentDraft).values({ tenantId: session.tenantId, reviewId, actorUserId: session.userId!, kind: 'competency_self', contextId: reviewId, reviewRevision: row!.revision,
          payload: { kind: 'competency_self', sections: {}, remark: 'I want to grow in planning.', answers: Object.fromEntries(ids.map((id) => [id, { answer: 'no', remark: '' }])) } })
          .onConflictDoUpdate({ target: [schema.assessmentDraft.reviewId, schema.assessmentDraft.actorUserId, schema.assessmentDraft.kind, schema.assessmentDraft.contextId],
            set: { payload: sql`excluded.payload`, reviewRevision: row!.revision } });
        return { revision: 1, messages: [{ id: randomUUID(), role: 'assistant', text: 'Noted.', at: new Date().toISOString(), kind: 'update' }], draftUpdated: true };
      });
      expect(await measure('ask', who, () => askCompetencyAgentAction(reviewId, null, 'Not yet for any of them'))).toMatchObject({ ok: true });
      expect(await measure('submit', who, () => submitCompetencySelfAction(reviewId))).toEqual({ ok: true });
      expect(await readCompetencySelfAction(reviewId)).toMatchObject({ ok: true, journey: { card: { status: 'submitted', editable: false } } });
    }
  }, 120_000);

  it('each stays within its budget, and more competencies ask the database nothing more', () => {
    for (const key of Object.keys(BUDGETS) as Key[]) {
      const few = measured[`${key}|few`]!, many = measured[`${key}|many`]!;
      expect([many.transactions, many.statements], `${key}: five skills cost what one does`).toEqual([few.transactions, few.statements]);
      expect(many.transactions, `${key} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
      expect(many.statements, `${key} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
    }
  });
});
