/**
 * Board 29246f3d stage 2, plan point 5: several companies changed or started together, against a real database.
 *
 *  - ONLY WHAT HR CHANGED is written: every other value of every company stays its own, and so does a company not named;
 *  - ALL OR NONE: a company that changed meanwhile, that the new values do not suit, that does not use Replacement Credit or
 *    that the administrator does not manage refuses them all, and the first three are named;
 *  - one event per company, with its own old values beside the new ones; a company that has the value already gets none;
 *  - Start opens several in one transaction, keeps whether their employees could ask, and is recorded per company; Stop is one
 *    company at a time;
 *  - a credit already held is not touched by either.
 * The page and its actions are measured at 71 companies in test/replacement-credit-configuration-read-budget-cc6006e7.test.ts.
 */
import { randomUUID } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { setCompensation } from '../core/comp';
import { hireEmployee } from '../core/org';
import {
  ReplacementCreditSaveError,
  listReplacementCreditHistory,
  saveReplacementCreditSettingsForCompanies,
  saveReplacementRequestSelection,
  setReplacementCreditInUse,
} from '../core/replacement-credit-settings';
import { setRestDay } from '../core/roster';
import { ToilPolicyStaleError, grantLeaveCreditRows, listToilPolicies, setToilPolicy, type ToilPolicyInput } from '../core/toil';
import type { ReplacementCreditChanges } from '../lib/replacement-credit-companies';
import { closeAll, entitledCtx, harnessSnapshot, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';

const TODAY = '2026-07-20';
let b: Base;
let ctx: SessionContext;
/** In the order of the company list, which is by name. */
let ids: { cendana: string; jati: string; meranti: string; seraya: string };

const input = (companyId: string, over: Partial<ToilPolicyInput> = {}): ToilPolicyInput => ({
  companyId, enabled: true, accrualBasis: 'hours_worked', expiryDays: 90, onExpiry: 'convert_to_pay', allowFirstScheduleEligible: false,
  autoAccrueOnApproval: false, employeeRequestEnabled: true, ...over,
});
const row = async (companyId: string) => {
  const [found] = await owner.db.select().from(schema.toilPolicy).where(eq(schema.toilPolicy.companyId, companyId));
  if (!found) return null;
  const { createdAt: _c, updatedAt: _u, ...settings } = found;
  return settings;
};
const rows = async () => ({ cendana: await row(ids.cendana), jati: await row(ids.jati), meranti: await row(ids.meranti), seraya: await row(ids.seraya) });
const versions = async (...companyIds: string[]) => (await listToilPolicies(ctx, companyIds)).map((p) => ({ companyId: p.companyId, version: p.version }));
const save = async (companyIds: string[], changes: ReplacementCreditChanges, who = ctx) =>
  saveReplacementCreditSettingsForCompanies(who, { versions: await versions(...companyIds), changes });
const events = async (type: string) =>
  (await owner.db.select().from(schema.domainEvent).where(and(eq(schema.domainEvent.tenantId, b.tenantId), eq(schema.domainEvent.eventType, type))).orderBy(schema.domainEvent.sequence))
    .map((e) => e.payload as Record<string, unknown> & { companyId: string; previous: Record<string, unknown> | null });
const refusal = async (work: Promise<unknown>): Promise<Error & { code?: string; companies?: string[]; problems?: unknown[] }> => {
  const e = await work.then(() => null, (error: Error) => error);
  if (!e) throw new Error('expected a refusal');
  return e;
};
const hrOf = async (companyIds: string[]): Promise<SessionContext> => {
  const [u] = await owner.db.insert(schema.appUser).values({ tenantId: b.tenantId, workosUserId: `user_${randomUUID()}` }).returning({ id: schema.appUser.id });
  await owner.db.insert(schema.roleAssignment).values(companyIds.map((companyId) => ({ tenantId: b.tenantId, appUserId: u.id, companyId, role: 'hr_admin' as const })));
  return { tenantId: b.tenantId, userId: u.id, roles: ['hr_admin'], grants: companyIds.map((companyId) => ({ role: 'hr_admin' as const, companyId })), entitlements: harnessSnapshot(b.tenantId) };
};

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  await setModule(b.tenantId, 'toil', 'active');
  ctx = await entitledCtx(b);
  await owner.db.update(schema.company).set({ legalName: 'Cendana Holdings' }).where(eq(schema.company.id, b.companyId));
  const added = await owner.db.insert(schema.company).values(['Jati Foods', 'Meranti Retail', 'Seraya Engineering'].map((legalName) => ({ tenantId: b.tenantId, legalName }))).returning({ id: schema.company.id });
  ids = { cendana: b.companyId, jati: added[0].id, meranti: added[1].id, seraya: added[2].id };
  // Three companies that differ in nearly everything, and one that never used it.
  await setToilPolicy(ctx, input(ids.cendana, { extendedBreakMinutes: 0, extendedHalfDayMinutes: 239, expiryUnit: 'months', expiryMonths: 3, requestEligibility: { departmentIds: [b.deptA] }, autoAccrueOnApproval: true, carryForwardAtYearEnd: true }));
  await setToilPolicy(ctx, input(ids.meranti, { extendedBreakMinutes: 60, accrualBasis: 'premium_equivalent', onExpiry: 'lapse', expiryDays: 45, employeeRequestEnabled: false, replacementLeaveFrom: 'working_hours' }));
  await setToilPolicy(ctx, input(ids.seraya, { extendedBreakMinutes: 0, extendedHoursEnabled: true, extendedFullDayMinutes: 450, extendedGraceMinutes: 7, allowFirstScheduleEligible: true, expiryBasis: 'worked_date', expiryUnit: 'fixed_date', expiryFixedDay: 31, expiryFixedMonth: 12 }));
});

describe('one save for several companies', () => {
  it('writes the changed setting and leaves every other value of every company, and who may ask, as it was', async () => {
    const tick = { mode: 'criteria' as const, criteria: { departmentIds: [b.deptB] } };
    await saveReplacementRequestSelection(ctx, { companyId: ids.cendana, selection: tick, today: TODAY });
    const before = await rows();
    const saved = await save([ids.cendana, ids.meranti, ids.seraya], { extendedBreakMinutes: 30 });
    const after = await rows();
    expect(after).toEqual({
      cendana: { ...before.cendana, extendedBreakMinutes: 30 }, jati: null,
      meranti: { ...before.meranti, extendedBreakMinutes: 30 }, seraya: { ...before.seraya, extendedBreakMinutes: 30 },
    });
    expect([before.cendana!.extendedHalfDayMinutes, before.meranti!.expiryDays, before.seraya!.expiryFixedDay], 'the companies did differ').toEqual([239, 45, 31]);
    expect(saved.versions, 'what the next save of the same page sends').toEqual(await versions(ids.cendana, ids.meranti, ids.seraya));
    // The next save goes on from there, one company fewer.
    await saveReplacementCreditSettingsForCompanies(ctx, { versions: saved.versions.slice(1), changes: { onExpiry: 'convert_to_pay', employeeRequestEnabled: true } });
    expect(await rows()).toEqual({ ...after, meranti: { ...after.meranti, onExpiry: 'convert_to_pay', employeeRequestEnabled: true }, seraya: { ...after.seraya, employeeRequestEnabled: true } });
  });

  it('records one event per company, with its own old values; a company that has the value already is not written', async () => {
    const already = await row(ids.meranti);
    const count = (await events('toil-policy.updated')).length;
    await save([ids.cendana, ids.meranti, ids.seraya], { extendedBreakMinutes: 60 });
    const added = (await events('toil-policy.updated')).slice(count);
    expect(added.map((e) => [e.companyId, e.previous!.extendedBreakMinutes, e.extendedBreakMinutes]).sort()).toEqual([[ids.cendana, 0, 60], [ids.seraya, 0, 60]].sort());
    expect(added.find((e) => e.companyId === ids.cendana)).toMatchObject({ extendedHalfDayMinutes: 239, expiryUnit: 'months', carryForwardAtYearEnd: true, previous: { extendedHalfDayMinutes: 239, expiryMonths: 3 } });
    expect(await row(ids.meranti)).toEqual(already);
    // Change history of one company reads its own line.
    const [entry] = (await listReplacementCreditHistory(ctx, { companyId: ids.seraya })).entries;
    expect([entry.kind, entry.changes]).toEqual(['settings', [{ field: 'extendedBreakMinutes', from: 0, to: 60 }]]);
  });

  it('a fixed calendar date, another unit and a switch reach every company, whatever each had', async () => {
    const all = [ids.cendana, ids.meranti, ids.seraya];
    await save(all, { expiryUnit: 'fixed_date', expiryFixedDay: 30, expiryFixedMonth: 6 });
    for (const id of all) expect(await row(id)).toMatchObject({ expiryUnit: 'fixed_date', expiryFixedDay: 30, expiryFixedMonth: 6 });
    await save(all, { expiryUnit: 'days', expiryDays: 60, extendedHoursEnabled: false });
    for (const id of all) expect(await row(id)).toMatchObject({ expiryUnit: 'days', expiryDays: 60, expiryFixedDay: null, expiryFixedMonth: null, extendedHoursEnabled: false });
    expect(await row(ids.cendana), 'the count of a unit not chosen stays').toMatchObject({ expiryMonths: 3 });
  });

  it('a credit already held keeps its rule and its date', async () => {
    const e = await hireEmployee(ctx, { person: { fullName: 'Fictional Worker', primaryEmail: `${randomUUID()}@example.test` }, companyId: ids.cendana, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2024-01-01', grantLeaveTypes: [] });
    await setCompensation(ctx, { employmentId: e.employmentId, basicSalary: 8000, monthlyAllowance: 0, effectiveFrom: '2024-01-01' });
    await setRestDay(ctx, { employmentId: e.employmentId, shiftDate: '2026-07-04' });
    await grantLeaveCreditRows(ctx, { employmentId: e.employmentId, rows: [{ workedDate: '2026-07-04', dayType: 'rest_day', claimStart: '08:00', claimEnd: '17:00' }], reason: 'Stock take', today: TODAY, approvedOn: new Date('2026-07-20T03:00:00.000Z') });
    const held = async () => [await owner.db.select().from(schema.toilAccrual), await owner.db.select().from(schema.leaveLedger).orderBy(schema.leaveLedger.id)];
    const before = await held();
    expect(before[0]).toHaveLength(1);
    await save([ids.cendana, ids.meranti], { expiryUnit: 'days', expiryDays: 10, onExpiry: 'lapse' });
    expect(await held()).toEqual(before);
  });
});

describe('all of them, or none', () => {
  it('a company whose own half day is longer than the new full day refuses them all, by name', async () => {
    await setToilPolicy(ctx, input(ids.meranti, { extendedHalfDayMinutes: 420, extendedFullDayMinutes: 600 }));
    const before = await rows();
    const e = await refusal(save([ids.cendana, ids.meranti, ids.seraya], { extendedFullDayMinutes: 400 }));
    expect(e).toBeInstanceOf(ReplacementCreditSaveError);
    expect([e.code, e.companies, e.problems]).toEqual(['invalid', ['Meranti Retail'], [{ field: 'extendedFullDayMinutes', code: 'order' }]]);
    expect(await rows()).toEqual(before);
  });

  it('one that somebody else saved meanwhile refuses them all, by name, and records nothing', async () => {
    const drawn = await versions(ids.cendana, ids.meranti, ids.seraya);
    await save([ids.seraya], { extendedGraceMinutes: 8 });
    const [before, count] = [await rows(), (await events('toil-policy.updated')).length];
    const e = await refusal(saveReplacementCreditSettingsForCompanies(ctx, { versions: drawn, changes: { extendedBreakMinutes: 30 } }));
    expect(e).toBeInstanceOf(ToilPolicyStaleError);
    expect(e.companies).toEqual(['Seraya Engineering']);
    expect([await rows(), (await events('toil-policy.updated')).length]).toEqual([before, count]);
  });

  it('one that stopped, or never started, refuses them all, by name, and is not started by a save', async () => {
    const drawn = await versions(ids.cendana, ids.meranti, ids.jati);
    await setReplacementCreditInUse(ctx, { companyId: ids.meranti, inUse: false });
    const before = await rows();
    const e = await refusal(saveReplacementCreditSettingsForCompanies(ctx, { versions: drawn, changes: { extendedBreakMinutes: 30 } }));
    expect([e.code, e.companies]).toEqual(['not_in_use', ['Jati Foods', 'Meranti Retail']]);
    expect(await rows()).toEqual(before);
  });

  it('a company the administrator does not manage refuses them all, the same way as one that does not exist', async () => {
    const hr = await hrOf([ids.cendana, ids.meranti]);
    const before = await rows();
    const drawn = await versions(ids.cendana, ids.meranti, ids.seraya);
    for (const third of [drawn[2], { companyId: randomUUID(), version: 'x' }, { companyId: 'x', version: 'x' }]) {
      const e = await refusal(saveReplacementCreditSettingsForCompanies(hr, { versions: [drawn[0], drawn[1], third], changes: { extendedBreakMinutes: 30 } }));
      expect(e.message).toBe('Choose a company you manage.');
    }
    await expect(saveReplacementCreditSettingsForCompanies(hr, { versions: [], changes: { extendedBreakMinutes: 30 } })).rejects.toThrow('Choose a company you manage.');
    expect((await refusal(setReplacementCreditInUse(hr, { companyIds: [ids.cendana, ids.jati], inUse: true }))).message).toBe('Choose a company you manage.');
    expect(await rows()).toEqual(before);
    // The two companies that administrator does manage can be saved together.
    await saveReplacementCreditSettingsForCompanies(hr, { versions: drawn.slice(0, 2), changes: { extendedBreakMinutes: 30 } });
    expect(await rows()).toEqual({ ...before, cendana: { ...before.cendana, extendedBreakMinutes: 30 }, meranti: { ...before.meranti, extendedBreakMinutes: 30 } });
  });

  it('a manager, and everybody while the module is off, are refused', async () => {
    const drawn = await versions(ids.cendana, ids.meranti);
    const before = await rows();
    const manager: SessionContext = { ...(await hrOf([ids.cendana, ids.meranti])), roles: ['manager'], grants: [{ role: 'manager', companyId: ids.cendana }] };
    await expect(saveReplacementCreditSettingsForCompanies(manager, { versions: drawn, changes: { extendedBreakMinutes: 30 } })).rejects.toThrow('Only an HR administrator');
    await expect(setReplacementCreditInUse(manager, { companyIds: [ids.jati], inUse: true })).rejects.toThrow('Only an HR administrator');
    await setModule(b.tenantId, 'toil', null);
    await expect(saveReplacementCreditSettingsForCompanies(await entitledCtx(b), { versions: drawn, changes: { extendedBreakMinutes: 30 } })).rejects.toThrow();
    expect(await rows()).toEqual(before);
  });

  it('what the page does not hold cannot be sent through it, and a value it does not offer is refused', async () => {
    const before = await rows();
    await save([ids.cendana, ids.meranti], { extendedGraceMinutes: 5, enabled: false, autoAccrueOnApproval: true, carryForwardAtYearEnd: true, requestEligibility: null, companyId: ids.seraya } as unknown as ReplacementCreditChanges);
    expect(await rows()).toEqual({ ...before, cendana: { ...before.cendana, extendedGraceMinutes: 5 }, meranti: { ...before.meranti, extendedGraceMinutes: 5 } });
    for (const bad of [{ onExpiry: 'keep' }, { extendedBreakMinutes: '30' }, { extendedBreakMinutes: 1441 }, { expiryUnit: 'fixed_date' }, { employeeRequestEnabled: 'on' }])
      expect((await refusal(save([ids.cendana, ids.meranti], bad as unknown as ReplacementCreditChanges))).code, JSON.stringify(bad)).toBe('invalid');
  });
});

describe('Start for several companies', () => {
  it('starts the ones that are off, keeps their settings and whether employees could ask, one event each', async () => {
    await setReplacementCreditInUse(ctx, { companyId: ids.cendana, inUse: false });
    const before = await rows();
    expect(before.cendana).toMatchObject({ enabled: false, employeeRequestEnabled: true });
    const count = (await events('toil-policy.started')).length;
    expect(await setReplacementCreditInUse(ctx, { companyIds: [ids.jati, ids.cendana, ids.seraya], inUse: true })).toEqual({ changed: true });
    const after = await rows();
    expect(after).toEqual({ ...before, cendana: { ...before.cendana, enabled: true }, jati: expect.objectContaining({ enabled: true, employeeRequestEnabled: false, autoAccrueOnApproval: false }) });
    expect((await events('toil-policy.started')).slice(count).sort((x, y) => (x.companyId < y.companyId ? -1 : 1)))
      .toEqual([ids.cendana, ids.jati].sort().map((companyId) => ({ companyId, enabled: true, previous: { enabled: false } })));
    expect(await owner.db.select().from(schema.leaveType).where(and(eq(schema.leaveType.tenantId, b.tenantId), eq(schema.leaveType.code, 'REPLACEMENT')))).toHaveLength(1);
    // Asked again: nobody changes, nothing is recorded.
    expect(await setReplacementCreditInUse(ctx, { companyIds: [ids.jati, ids.cendana], inUse: true })).toEqual({ changed: false });
    expect((await events('toil-policy.started')).length).toBe(count + 2);
  });

  it('Stop stays with one company', async () => {
    const before = await rows();
    await expect(setReplacementCreditInUse(ctx, { companyIds: [ids.cendana, ids.meranti], inUse: false } as never)).rejects.toThrow('one company at a time');
    expect(await rows()).toEqual(before);
    expect(await owner.db.select({ n: sql<number>`count(*)::int` }).from(schema.toilPolicy).where(inArray(schema.toilPolicy.companyId, Object.values(ids)))).toEqual([{ n: 3 }]);
  });
});
