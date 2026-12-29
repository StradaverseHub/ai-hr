/**
 * Board dea9ee30, D5: DOES THE ENGINE GIVE THE SAME FIGURE TO THE PEOPLE WHO WILL ASK IT?
 *
 * Daily Accrual days are added at month end and when someone needs them for an application. So the engine also runs in the
 * transaction of an employee who applies and of an approver who gives the last approval, and it reads what THEY may read. A rule or
 * a person's record they cannot read would give a smaller figure without a word. This file asks the engine as HR and as each of
 * them, for one employee whose leave types between them use every table the engine reads, and compares the whole answer.
 * An approver asks inside the decision turn (core/leave-outside-approver.ts), as `decideLeave` does. Fictional people only.
 */
import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { accrueEarnedLeave, LeaveInformationCorrectionReviewError, lockLeaveRequestDependenciesTx } from '../core/leave';
import { inLeaveDecisionTurnTx } from '../core/leave-outside-approver';
import { createEligibilityRule, createEntitlementTemplate } from '../core/entitlement-template';
import type { OrgCriteria } from '../core/org-criteria';
import { closeAll, migrateTestDb, owner, resetDb } from './harness';
import { outsideApproverFixture, type OutsideApproverFixture, type Person } from './helpers/outside-approver-fixture';

/** The day everybody asks for. No figure below depends on the day the test runs. */
const AS_OF = '2026-11-16';
let f: OutsideApproverFixture;
let types: Map<string, string>;
beforeAll(migrateTestDb);
afterAll(closeAll);

/** A leave type that earns by the day, and its table for whoever `criteria` names. */
async function earns(code: string, days: number, criteria: OrgCriteria, values: Partial<typeof schema.leaveType.$inferInsert> = {}) {
  const [{ id }] = await owner.db.insert(schema.leaveType)
    .values({ tenantId: f.b.tenantId, code, name: `Fictional ${code} Leave`, paid: true, accrualMethod: 'earned_daily', earningChangedAt: new Date('2020-01-01T00:00:00Z'), yearCycleOverride: 'c2c', ...values })
    .returning({ id: schema.leaveType.id });
  types.set(id, code);
  await table(id, `${code} table`, days, criteria);
  return id;
}
async function table(leaveTypeId: string, name: string, days: number, criteria: OrgCriteria) {
  const { lineageId } = await createEntitlementTemplate(f.hr, { leaveTypeId, name, serviceBands: [{ fromYears: 0, toYears: null, days }], validFrom: '2020-01-01' });
  return createEligibilityRule(f.hr, { name: `${name} rule`, templateLineageId: lineageId, criteria, validFrom: '2020-01-01' });
}
const jobGrade = async (code: string) => (await owner.db.insert(schema.jobGrade).values({ tenantId: f.b.tenantId, code, name: code }).returning({ id: schema.jobGrade.id }))[0]!.id;

/** Nurul's application, and then everything the engine reads about her. */
async function world(chain: unknown[]): Promise<string> {
  types = new Map();
  await f.levels(chain);
  const request = await f.apply(f.nurul);
  const { employmentId, personId } = f.nurul, { tenantId, companyId, deptA } = f.b;
  await owner.db.delete(schema.leaveLedger).where(eq(schema.leaveLedger.employmentId, employmentId));
  const before = await jobGrade('JG1'), now = await jobGrade('JG2');
  await owner.db.update(schema.employment).set({ hiredOn: '2024-05-20', gradeId: now }).where(eq(schema.employment.id, employmentId));
  await owner.db.update(schema.person).set({ gender: 'female' }).where(eq(schema.person.id, personId));

  await earns('PLAIN', 12, {});
  await earns('DEPARTMENT', 13, { departmentIds: [deptA] });
  // The record of the person: a rule by gender, and a leave type that is for women only.
  const byPerson = await earns('PERSON', 14, { genders: ['female'] });
  await table(byPerson, 'PERSON other table', 7, { genders: ['male'] });
  await earns('FOR_WOMEN', 15, {}, { eligibility: { gender: ['female'] } });
  // Two Job Grades, and a leave benefit date in the year she moved to the second.
  const byGrade = await earns('GRADE', 24, { gradeIds: [now] });
  await table(byGrade, 'GRADE first table', 8, { gradeIds: [before] });
  await owner.db.insert(schema.employmentLeaveBenefitDate).values({ tenantId, employmentId, gradeId: now, keptGradeId: before, gradeStartedOn: '2026-07-01', benefitOn: '2026-09-01' });
  // Named employees.
  const byName = await earns('NAMED', 1, { companyIds: [f.secondCompanyId] });
  const { lineageId } = await createEntitlementTemplate(f.hr, { leaveTypeId: byName, name: 'NAMED members table', serviceBands: [{ fromYears: 0, toYears: null, days: 17 }], validFrom: '2020-01-01' });
  const [rule] = await owner.db.insert(schema.entitlementEligibilityRule).values({ tenantId, lineageId: crypto.randomUUID(), name: 'NAMED members rule', templateLineageId: lineageId,
    criteria: { companyIds: [companyId] }, selectionMode: 'named', validFrom: '2020-01-01' }).returning({ id: schema.entitlementEligibilityRule.id });
  await owner.db.insert(schema.entitlementEligibilityMember).values([f.nurul, f.manager].map((who) => ({ tenantId, ruleId: rule!.id, employmentId: who.employmentId })));
  // A leave year that starts on the joining anniversary, a carry over its limit, and days already added this year.
  await earns('ANNIVERSARY', 18, {}, { yearCycleOverride: 'a2a' });
  const capped = await earns('CAPPED', 19, {}, { carryForwardMax: '2' });
  await owner.db.insert(schema.leaveLedger).values([
    { tenantId, employmentId, leaveTypeId: capped, entryType: 'accrual' as const, days: '10.00', effectiveOn: '2025-12-31' },
    { tenantId, employmentId, leaveTypeId: capped, entryType: 'accrual' as const, days: '3.00', effectiveOn: '2026-02-28' },
  ]);
  // A balance frozen for encashment.
  const frozen = await earns('FROZEN', 20, {});
  const [resignation] = await owner.db.insert(schema.resignationRequest).values({ tenantId, employmentId, personId, lastWorkingDay: '2026-12-31', status: 'accepted' }).returning({ id: schema.resignationRequest.id });
  await owner.db.insert(schema.leaveEncashmentSnapshot).values({ tenantId, employmentId, resignationRequestId: resignation!.id, leaveTypeId: frozen, balanceDays: '5.00', encashableDays: '5.00', calculatedAsOf: '2026-06-01', status: 'frozen' });
  return request;
}

/** What the engine says about Nurul to whoever asks, without writing: for each leave type the days it would add, what the year holds and the figure it works from. */
async function answer(ctx: SessionContext, tx?: Tx) {
  const said = await accrueEarnedLeave(ctx, { asOf: AS_OF, employmentIds: [f.nurul.employmentId], leaveTypeIds: [...types.keys()], dryRun: true, prePass: true }, tx && { tx, onSummary: () => undefined });
  return {
    days: Object.fromEntries(said.pairs.map((p) => [types.get(p.leaveTypeId), p.days]).sort()),
    working: Object.fromEntries(said.pairs.map((p) => [types.get(p.leaveTypeId), JSON.stringify([p.already, p.earnedToDate, p.cycleEnd, p.working])]).sort()),
    cut: said.forfeitPairs!.map((p) => types.get(p.leaveTypeId)),
    blocked: said.packBlocked, reached: said.breakdown.length, total: said.earnedToDateTotal, reason: said.emptyReason,
  };
}
/** The same question once the record has a correction dated later: refused, whoever asks. */
const corrected = () => owner.client`insert into domain_event (tenant_id, aggregate_type, aggregate_id, event_type, actor_type, subject_employment_id, payload)
  values (${f.b.tenantId}::uuid, 'employment', ${f.nurul.employmentId}::uuid, 'employment.information.corrected', 'system', ${f.nurul.employmentId}::uuid, ${JSON.stringify({ effectiveOn: '2026-12-01', fields: ['gradeId'] })}::jsonb)`;
const ask = (ctx: SessionContext, tx?: Tx) => accrueEarnedLeave(ctx, { asOf: AS_OF, employmentIds: [f.nurul.employmentId], leaveTypeIds: [...types.keys()], dryRun: true }, tx && { tx, onSummary: () => undefined });

class Undo extends Error {}
/** The rows a real run writes in this transaction, which is then undone. */
async function written(ctx: SessionContext, tx: Tx) {
  await accrueEarnedLeave(ctx, { asOf: AS_OF, employmentIds: [f.nurul.employmentId], leaveTypeIds: [...types.keys()] }, { tx, onSummary: () => undefined });
  const rows = await tx.select().from(schema.leaveLedger).where(eq(schema.leaveLedger.employmentId, f.nurul.employmentId)).orderBy(asc(schema.leaveLedger.effectiveOn));
  return rows.map((r) => `${types.get(r.leaveTypeId)} ${r.entryType} ${r.days} on ${r.effectiveOn}`).sort();
}
async function undone<T>(ctx: SessionContext, work: (tx: Tx) => Promise<T>): Promise<T> {
  let result: { is: T } | undefined;
  await withTenant(ctx, async (tx) => { result = { is: await work(tx) }; throw new Undo(); }).catch((error: unknown) => { if (!(error instanceof Undo)) throw error; });
  return result!.is;
}
/** The approver's own decision turn, as `decideLeave` runs it. */
const inTurn = <T,>(who: Person, request: string, work: (tx: Tx) => Promise<T>) => undone(who.ctx, (tx) => inLeaveDecisionTurnTx(tx, { task: 'leave.application', targetId: request,
  lock: () => lockLeaveRequestDependenciesTx(tx, who.ctx, request), decide: () => work(tx), concealed: () => false }));

const EVERY_TYPE = ['ANNIVERSARY', 'CAPPED', 'DEPARTMENT', 'FOR_WOMEN', 'GRADE', 'NAMED', 'PERSON', 'PLAIN'];
/** 320 of the 365 days of 2026 have passed on 16 November; the anniversary year began on 1 May 2026 and has 200 of 365. */
const EXPECTED = { PLAIN: 10.52, DEPARTMENT: 11.4, PERSON: 12.27, FOR_WOMEN: 13.15, NAMED: 14.9, CAPPED: 13.66 };

async function hrSays() {
  const hr = await answer(f.hr);
  expect(Object.keys(hr.days), 'every leave type but the frozen one').toEqual(EVERY_TYPE);
  expect(hr.days).toMatchObject(EXPECTED);
  expect(hr.days.GRADE, 'between the first table alone and the second alone').toBeGreaterThan(8 * 320 / 365);
  expect(hr.days.GRADE).toBeLessThan(24 * 320 / 365);
  expect(hr.cut).toEqual(['CAPPED']);
  const rows = await undone(f.hr, (tx) => written(f.hr, tx));
  expect(rows).toContain('CAPPED adjustment -8.00 on 2026-01-01');
  expect(rows).toContain('PLAIN accrual 10.52 on 2026-11-16');
  return { hr, rows };
}

beforeEach(async () => { await resetDb(); f = await outsideApproverFixture(); });

describe('the engine, asked under the rights of', () => {
  it('the employee', async () => {
    await world(['hr_admin']);
    const { hr, rows } = await hrSays();
    expect(await answer(f.nurul.ctx)).toEqual(hr);
    expect(await undone(f.nurul.ctx, (tx) => written(f.nurul.ctx, tx))).toEqual(rows);
    await corrected();
    await expect(ask(f.hr)).rejects.toThrow(LeaveInformationCorrectionReviewError);
    await expect(ask(f.nurul.ctx)).rejects.toThrow(LeaveInformationCorrectionReviewError);
  }, 60_000);

  const head = (who: Person) => owner.db.update(schema.department).set({ headEmploymentId: who.employmentId }).where(eq(schema.department.id, f.b.deptA));
  it.each<[string, () => Promise<{ who: Person; levels: unknown[] }>]>([
    ['the Direct Superior', async () => ({ who: f.manager, levels: ['direct_manager'] })],
    ['the manager\'s manager', async () => {
      const hana = await f.hire('Hana Head', 'manager');
      await f.line(f.manager, hana);
      return { who: hana, levels: ['manager_manager'] };
    }],
    ['a department head outside the reporting line', async () => { await head(f.daniel); return { who: f.daniel, levels: ['department_head'] }; }],
    ['a Selected Employee in another company', async () => ({ who: f.daniel, levels: [f.named(f.daniel)] })],
    // A stand-in decides only for a colleague of their own company (10430).
    ['a stand-in of the Direct Superior', async () => {
      const sara = await f.hire('Sara Standin');
      await f.coverFor(f.manager, sara);
      return { who: sara, levels: ['direct_manager'] };
    }],
    ['a stand-in of the department head', async () => {
      const hana = await f.hire('Hana Head', 'manager'), sara = await f.hire('Sara Standin');
      await head(hana);
      await f.coverFor(hana, sara);
      return { who: sara, levels: ['department_head'] };
    }],
  ])('%s, during their turn', async (_who, arrange) => {
    const { who, levels } = await arrange();
    const request = await world(levels);
    const { hr, rows } = await hrSays();
    expect(await inTurn(who, request, (tx) => answer(who.ctx, tx))).toEqual(hr);
    expect(await inTurn(who, request, (tx) => written(who.ctx, tx))).toEqual(rows);
    await corrected();
    await expect(inTurn(who, request, (tx) => ask(who.ctx, tx))).rejects.toThrow(LeaveInformationCorrectionReviewError);
  }, 60_000);
});
