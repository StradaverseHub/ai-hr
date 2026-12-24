/**
 * Board cc6006e7 (stage 1), plan points 3, 4, 6 and 7: the services behind Replacement Credit Configuration and the credit's
 * details panel, against a real database.
 *
 *  - START AND STOP change one value of one company, are recorded, and touch no held credit. In a company that is off, the
 *    roster, HR's Add and an employee's request are refused by the service itself, not by a hidden button.
 *  - AN ORDINARY SAVE neither starts nor stops anybody, keeps what is not on the page, and is refused when somebody else
 *    saved first.
 *  - HR OF ONE COMPANY reads and changes that company only.
 *  - CHANGE HISTORY names the person, the old and the new values; entries written before old values were recorded show the
 *    new ones only.
 *  - THE CONVERSION TABLES (stage 2) change with a start date that is not past; what already started, and what another page
 *    saved meanwhile, stays.
 *  - THE DETAILS PANEL reads what was frozen on the credit and what its event recorded, never today's settings.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { checkIn, checkOut } from '../core/attendance';
import { setCompensation } from '../core/comp';
import { hireEmployee } from '../core/org';
import { replacementCreditDetails } from '../core/replacement-credit-details';
import {
  HISTORY_PAGE,
  listReplacementCreditHistory,
  replacementRequestOverview,
  saveReplacementCreditSettings,
  saveReplacementRequestSelection,
  setReplacementCreditInUse,
} from '../core/replacement-credit-settings';
import { todayInKualaLumpur } from '../lib/hr-date';
import { firstConversionTables, type ConversionTables } from '../lib/replacement-credit-conversion';
import { ReplacementRequestDisabledError, decideReplacementLeaveRequest, submitReplacementLeaveRequest } from '../core/replacement-request';
import { setRestDay } from '../core/roster';
import { ToilDisabledError, ToilPolicyStaleError, accrueToil, grantLeaveCreditRows, listToilPolicies, setToilPolicy, type ToilPolicyInput } from '../core/toil';
import { REPLACEMENT_CREDIT_SETTING_NAMES, type ReplacementCreditSettings } from '../lib/replacement-credit-settings';
import { closeAll, createAppUser, entitledCtx, eventTypesFor, harnessSnapshot, latestEventPayload, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';

const TODAY = '2026-07-20';
const APPROVED_ON = new Date('2026-07-20T03:00:00.000Z');
const HELD = '2026-07-04';
const SECOND = '2026-07-11';
const THIRD = '2026-07-18';

let b: Base;
let ctx: SessionContext;
let other: { companyId: string; departmentId: string };

const input = (companyId: string, over: Partial<ToilPolicyInput> = {}): ToilPolicyInput => ({
  companyId, enabled: true, accrualBasis: 'hours_worked', expiryDays: 90, onExpiry: 'convert_to_pay', allowFirstScheduleEligible: false,
  autoAccrueOnApproval: false, carryForwardAtYearEnd: false, employeeRequestEnabled: true, ...over,
});
async function hire(name: string, at: { companyId: string; departmentId: string } = { companyId: b.companyId, departmentId: b.deptA }) {
  const e = await hireEmployee(ctx, { person: { fullName: name, primaryEmail: `${randomUUID()}@example.test` }, ...at, employmentType: 'full_time', hiredOn: '2024-01-01', grantLeaveTypes: [] });
  await setCompensation(ctx, { employmentId: e.employmentId, basicSalary: 8000, monthlyAllowance: 0, effectiveFrom: '2024-01-01' });
  return e;
}
/** An HR administrator with a name, for the whole group or for one company. */
async function administrator(name: string, companyId: string | null = null): Promise<SessionContext> {
  const [p] = await owner.db.insert(schema.person).values({ tenantId: b.tenantId, fullName: name, primaryEmail: `${randomUUID()}@example.test` }).returning({ id: schema.person.id });
  const [u] = await owner.db.insert(schema.appUser).values({ tenantId: b.tenantId, workosUserId: `user_${randomUUID()}`, personId: p.id }).returning({ id: schema.appUser.id });
  await owner.db.insert(schema.roleAssignment).values({ tenantId: b.tenantId, appUserId: u.id, companyId, role: 'hr_admin' });
  return { tenantId: b.tenantId, userId: u.id, personId: p.id, roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId }], entitlements: harnessSnapshot(b.tenantId) };
}
const policyRow = async (companyId = b.companyId) => (await owner.db.select().from(schema.toilPolicy).where(eq(schema.toilPolicy.companyId, companyId)))[0];
/** The stored row without its own timestamps. */
const stored = async (companyId = b.companyId) => {
  const { createdAt: _c, updatedAt: _u, ...settings } = await policyRow(companyId);
  return settings;
};
const settingsOf = async (companyId = b.companyId) => {
  const row = (await policyRow(companyId)) as unknown as Record<string, unknown>;
  return Object.fromEntries(REPLACEMENT_CREDIT_SETTING_NAMES.map((n) => [n, row[n]])) as unknown as ReplacementCreditSettings;
};
const versionOf = async (companyId = b.companyId) => (await listToilPolicies(ctx, [companyId]))[0].version;
const save = async (over: Partial<ReplacementCreditSettings>, who = ctx, companyId = b.companyId) =>
  saveReplacementCreditSettings(who, { companyId, settings: { ...(await settingsOf(companyId)), ...over }, expectedVersion: await versionOf(companyId) });
/** Everything an employee holds: the credits and the ledger rows behind the balance. */
const held = async () => ({ credits: await owner.db.select().from(schema.toilAccrual).orderBy(schema.toilAccrual.id), ledger: await owner.db.select().from(schema.leaveLedger).orderBy(schema.leaveLedger.id) });
async function hrAdds(employmentId: string, workedDate: string, who = ctx) {
  await setRestDay(ctx, { employmentId, shiftDate: workedDate });
  return grantLeaveCreditRows(who, { employmentId, rows: [{ workedDate, dayType: 'rest_day', claimStart: '08:00', claimEnd: '17:00' }], reason: 'Stock take', today: TODAY, approvedOn: APPROVED_ON });
}
async function workedRestDay(employmentId: string, date: string) {
  await setRestDay(ctx, { employmentId, shiftDate: date });
  await checkIn(ctx, { employmentId, date, time: '08:00:00' });
  await checkOut(ctx, { employmentId, date, time: '17:00:00' });
}
const ask = (employmentId: string, workedDate: string, reason?: string) =>
  submitReplacementLeaveRequest(ctx, { employmentId, unit: 'day', lines: [{ workedDate, days: 1 }], reason, today: TODAY });

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  await setModule(b.tenantId, 'toil', 'active');
  ctx = await entitledCtx(b);
  const [c] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: 'Second Fictional Company' }).returning({ id: schema.company.id });
  const [d] = await owner.db.insert(schema.department).values({ tenantId: b.tenantId, companyId: c.id, name: 'Finance' }).returning({ id: schema.department.id });
  other = { companyId: c.id, departmentId: d.id };
});

describe('Start and Stop', () => {
  it('Start opens a company that never had settings: on, employees may not ask yet, the leave type exists, one event', async () => {
    expect(await policyRow()).toBeUndefined();
    expect(await setReplacementCreditInUse(ctx, { companyId: b.companyId, inUse: true })).toEqual({ changed: true });
    expect(await stored()).toMatchObject({ enabled: true, employeeRequestEnabled: false, autoAccrueOnApproval: false, accrualBasis: 'hours_worked', expiryDays: 90, onExpiry: 'convert_to_pay', extendedHalfDayMinutes: 240, extendedFullDayMinutes: 480, requestEligibility: null, requestSelectionMode: null });
    expect(await owner.db.select().from(schema.leaveType).where(and(eq(schema.leaveType.tenantId, b.tenantId), eq(schema.leaveType.code, 'REPLACEMENT')))).toHaveLength(1);
    const { id } = await policyRow();
    expect(await latestEventPayload(b.tenantId, id, 'toil-policy.started')).toEqual({ companyId: b.companyId, enabled: true, previous: { enabled: false } });
    // Asked again: nothing to do, nothing recorded.
    expect(await setReplacementCreditInUse(ctx, { companyId: b.companyId, inUse: true })).toEqual({ changed: false });
    expect(await eventTypesFor(b.tenantId, id)).toEqual(['toil-policy.started']);
    expect(await policyRow(other.companyId), 'the other company is not started with it').toBeUndefined();
  });

  it('Stop and Start change that one value: every setting, who may ask and every held credit stay as they are', async () => {
    const e = await hire('Held Credit Worker');
    await setToilPolicy(ctx, input(b.companyId, { accrualBasis: 'premium_equivalent', expiryDays: 45, expiryMonths: 7, expiryUnit: 'months', expiryBasis: 'applied_date', onExpiry: 'lapse', allowFirstScheduleEligible: true, autoAccrueOnApproval: true, carryForwardAtYearEnd: true, replacementLeaveFrom: 'working_hours', extendedHoursEnabled: true, extendedHalfDayMinutes: 200, extendedFullDayMinutes: 420, extendedBreakMinutes: 30, extendedGraceMinutes: 10 }));
    await saveReplacementRequestSelection(ctx, { companyId: b.companyId, selection: { mode: 'named', ops: [{ kind: 'add', employmentIds: [e.employmentId] }] }, today: TODAY });
    await hrAdds(e.employmentId, HELD);
    const [before, credits] = [await stored(), await held()];
    expect(credits.credits.map((c) => [c.status, Number(c.daysCredited)])).toEqual([['active', 1]]);

    expect(await setReplacementCreditInUse(ctx, { companyId: b.companyId, inUse: false })).toEqual({ changed: true });
    expect(await stored()).toEqual({ ...before, enabled: false });
    expect(await held()).toEqual(credits);
    expect(await latestEventPayload(b.tenantId, before.id, 'toil-policy.stopped')).toEqual({ companyId: b.companyId, enabled: false, previous: { enabled: true } });

    await setReplacementCreditInUse(ctx, { companyId: b.companyId, inUse: true });
    expect(await stored()).toEqual(before);
    expect(await held()).toEqual(credits);
    expect((await owner.db.select().from(schema.toilRequestMember)).map((m) => m.employmentId)).toEqual([e.employmentId]);
  });

  it('in a company that is off, the roster, HR\'s Add, a new request and approving a waiting one are refused; rejecting it is not', async () => {
    const e = await hire('Rest Day Worker');
    await setToilPolicy(ctx, input(b.companyId));
    for (const day of [HELD, SECOND, THIRD]) await workedRestDay(e.employmentId, day);
    // On, each of the three ways works.
    expect((await accrueToil(ctx, { employmentId: e.employmentId, workedDate: HELD, approvedOn: APPROVED_ON })).daysCredited).toBe(1);
    const waiting = await ask(e.employmentId, SECOND);
    expect((await replacementRequestOverview(ctx, { companyId: b.companyId, today: TODAY }))).toMatchObject({ pendingRequests: 1, pendingCapped: false });

    await setReplacementCreditInUse(ctx, { companyId: b.companyId, inUse: false });
    const before = await held();
    await expect(accrueToil(ctx, { employmentId: e.employmentId, workedDate: THIRD, approvedOn: APPROVED_ON })).rejects.toBeInstanceOf(ToilDisabledError);
    await expect(grantLeaveCreditRows(ctx, { employmentId: e.employmentId, rows: [{ workedDate: THIRD, dayType: 'rest_day', claimStart: '08:00', claimEnd: '17:00' }], reason: 'Stock take', today: TODAY, approvedOn: APPROVED_ON })).rejects.toBeInstanceOf(ToilDisabledError);
    await expect(ask(e.employmentId, THIRD)).rejects.toBeInstanceOf(ReplacementRequestDisabledError);
    await expect(decideReplacementLeaveRequest(ctx, { requestId: waiting.requestId, decision: 'approved', decidedAt: APPROVED_ON })).rejects.toThrow();
    expect(await held(), 'nothing was credited').toEqual(before);
    await decideReplacementLeaveRequest(ctx, { requestId: waiting.requestId, decision: 'rejected', note: 'Replacement Credit was stopped', decidedAt: APPROVED_ON });
    expect((await owner.db.select().from(schema.replacementLeaveRequest)).map((r) => r.status)).toEqual(['rejected']);
  });
});

describe('an ordinary save', () => {
  it('starts and stops nobody: a company that is off refuses it, and saving one company leaves the other exactly as it was', async () => {
    await setToilPolicy(ctx, input(b.companyId, { autoAccrueOnApproval: true, requestEligibility: { departmentIds: [b.deptA] } }));
    await setToilPolicy(ctx, input(other.companyId, { enabled: false, expiryDays: 30, allowFirstScheduleEligible: true, autoAccrueOnApproval: true }));
    const [mine, off] = [await stored(), await stored(other.companyId)];
    await save({ expiryDays: 45, onExpiry: 'lapse' });
    expect(await stored()).toEqual({ ...mine, expiryDays: 45, onExpiry: 'lapse' });
    expect(await stored(other.companyId)).toEqual(off);
    await expect(save({ expiryDays: 60 }, ctx, other.companyId)).rejects.toThrow('This company does not use Replacement Credit. Start using it first.');
    await expect(saveReplacementRequestSelection(ctx, { companyId: other.companyId, selection: { mode: 'criteria', criteria: {} }, today: TODAY })).rejects.toThrow('Start using it first');
    expect(await stored(other.companyId)).toEqual(off);
    // A company with no settings at all is not created by a save either.
    await owner.db.delete(schema.toilPolicy).where(eq(schema.toilPolicy.companyId, other.companyId));
    await expect(saveReplacementCreditSettings(ctx, { companyId: other.companyId, settings: await settingsOf(), expectedVersion: '' })).rejects.toThrow('Start using it first');
    expect(await policyRow(other.companyId)).toBeUndefined();
  });

  it('ignores what the page does not hold, whatever a direct call sends', async () => {
    await setToilPolicy(ctx, input(b.companyId, { autoAccrueOnApproval: true, replacementLeaveFrom: 'working_hours', requestEligibility: { departmentIds: [b.deptA] } }));
    const before = await stored();
    await save({ carryForwardAtYearEnd: true, enabled: false, autoAccrueOnApproval: false, replacementLeaveFrom: 'overtime', requestEligibility: null, companyId: other.companyId } as unknown as Partial<ReplacementCreditSettings>);
    expect(await stored()).toEqual({ ...before, carryForwardAtYearEnd: true });
    expect(await policyRow(other.companyId)).toBeUndefined();
  });

  it('is refused when somebody else saved first, and so is a choice of employees', async () => {
    const e = await hire('Listed Worker');
    await setToilPolicy(ctx, input(b.companyId));
    const opened = { settings: await settingsOf(), expectedVersion: await versionOf() };
    await save({ expiryDays: 60 });
    const newer = await stored();
    await expect(saveReplacementCreditSettings(ctx, { companyId: b.companyId, ...opened })).rejects.toBeInstanceOf(ToilPolicyStaleError);
    expect(await stored()).toEqual(newer);

    // Stage 3: the day or the month of a fixed calendar date, changed alone, is a newer version too.
    await save({ expiryUnit: 'fixed_date', expiryFixedDay: 31, expiryFixedMonth: 12 });
    for (const changed of [{ expiryFixedDay: 30 }, { expiryFixedMonth: 11 }]) {
      const openedDate = { settings: await settingsOf(), expectedVersion: await versionOf() };
      await save(changed);
      const newest = await stored();
      await expect(saveReplacementCreditSettings(ctx, { companyId: b.companyId, ...openedDate })).rejects.toBeInstanceOf(ToilPolicyStaleError);
      expect(await stored()).toEqual(newest);
    }
    await save({ expiryUnit: 'days' });
    expect(await stored()).toEqual(newer);

    const choice = async () => (await replacementRequestOverview(ctx, { companyId: b.companyId, today: TODAY }))!.selection.version;
    const first = await choice();
    const tick = { mode: 'named' as const, ops: [{ kind: 'add' as const, employmentIds: [e.employmentId] }] };
    await saveReplacementRequestSelection(ctx, { companyId: b.companyId, selection: tick, expectedVersion: first, today: TODAY });
    await expect(saveReplacementRequestSelection(ctx, { companyId: b.companyId, selection: { mode: 'criteria', criteria: {} }, expectedVersion: first, today: TODAY })).rejects.toMatchObject({ code: 'stale' });
    expect(await stored()).toMatchObject({ requestSelectionMode: 'named', expiryDays: 60 });
    // Only the list changed: that is a newer choice too. The settings and the choice do not refuse each other.
    const second = await choice();
    const f = await hire('Later Listed Worker');
    await saveReplacementRequestSelection(ctx, { companyId: b.companyId, selection: { mode: 'named', ops: [{ kind: 'add', employmentIds: [f.employmentId] }] }, expectedVersion: second, today: TODAY });
    expect(await choice()).not.toBe(second);
  });
});

describe('who may change it', () => {
  it('HR of one company reads and changes only that company', async () => {
    await setToilPolicy(ctx, input(b.companyId));
    await setToilPolicy(ctx, input(other.companyId));
    const e = await hire('Outside Worker');
    const { rows: [credit] } = await hrAdds(e.employmentId, HELD);
    const hr = await administrator('Second Company Administrator', other.companyId);
    const before = await stored();
    for (const [name, call] of Object.entries({
      stop: () => setReplacementCreditInUse(hr, { companyId: b.companyId, inUse: false }),
      save: () => save({ expiryDays: 10 }, hr),
      choice: () => saveReplacementRequestSelection(hr, { companyId: b.companyId, selection: { mode: 'criteria', criteria: {} }, today: TODAY }),
      history: () => listReplacementCreditHistory(hr, { companyId: b.companyId }),
      overview: () => replacementRequestOverview(hr, { companyId: b.companyId }),
      unknown: () => setReplacementCreditInUse(hr, { companyId: randomUUID(), inUse: true }),
      notAnId: () => setReplacementCreditInUse(hr, { companyId: 'x', inUse: true }),
    })) await expect(call(), name).rejects.toThrow('Choose a company you manage.');
    expect(await stored()).toEqual(before);
    expect(await replacementCreditDetails(hr, { accrualId: credit.accrualId }), 'a credit of another company reads as none').toBeNull();

    await save({ expiryDays: 10 }, hr, other.companyId);
    expect(await stored(other.companyId)).toMatchObject({ expiryDays: 10 });
    expect((await listReplacementCreditHistory(hr, { companyId: other.companyId })).entries[0].by).toBe('Second Company Administrator');
    expect(await setReplacementCreditInUse(hr, { companyId: other.companyId, inUse: false })).toEqual({ changed: true });
    expect(await stored()).toEqual(before);
  });

  it('a manager and an employee are refused everything, and so is everybody when the module is off', async () => {
    await setToilPolicy(ctx, input(b.companyId));
    const e = await hire('Line Manager');
    const { rows: [credit] } = await hrAdds((await hire('Report')).employmentId, HELD);
    const before = await stored();
    for (const role of ['manager', 'employee'] as const) {
      const who: SessionContext = { tenantId: b.tenantId, userId: await createAppUser(b.tenantId, e.personId, role), personId: e.personId, roles: [role], grants: [{ role, companyId: b.companyId }], entitlements: harnessSnapshot(b.tenantId) };
      await expect(setReplacementCreditInUse(who, { companyId: b.companyId, inUse: false })).rejects.toThrow('Only an HR administrator');
      await expect(save({ expiryDays: 10 }, who)).rejects.toThrow('Only an HR administrator');
      await expect(listReplacementCreditHistory(who, { companyId: b.companyId })).rejects.toThrow('Only an HR administrator');
      await expect(replacementCreditDetails(who, { accrualId: credit.accrualId })).rejects.toThrow('Only HR administrators');
    }
    await setModule(b.tenantId, 'toil', null);
    const without = await entitledCtx(b);
    await expect(setReplacementCreditInUse(without, { companyId: b.companyId, inUse: false })).rejects.toThrow();
    await expect(listReplacementCreditHistory(without, { companyId: b.companyId })).rejects.toThrow();
    // The register works while the module winds down, and so does a credit's details panel.
    expect(await replacementCreditDetails(without, { accrualId: credit.accrualId })).toMatchObject({ daysCredited: 1 });
    expect(await stored()).toEqual(before);
  });
});

describe('stage 2: the conversion tables are saved with a start date', () => {
  const NOW = todayInKualaLumpur();
  const plusDays = (days: number) => new Date(Date.parse(`${NOW}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  const FIRST = firstConversionTables();
  const THREE: ConversionTables = { ...FIRST, rest_day: [{ from: 120, days: 0.25 }, { from: 240, days: 0.5 }, { from: 480, days: 1 }] };
  const versions = async (companyId = b.companyId) =>
    (await owner.db.select().from(schema.toilConversionVersion).where(eq(schema.toilConversionVersion.policyId, (await policyRow(companyId)).id)).orderBy(schema.toilConversionVersion.createdAt));
  const summary = async (companyId = b.companyId) => (await versions(companyId)).map((v) => [v.validFrom, v.withdrawnAt === null, v.restDay.length]);
  const saveTables = async (conversion: unknown, who = ctx, companyId = b.companyId) =>
    saveReplacementCreditSettings(who, { companyId, settings: await settingsOf(companyId), conversion: conversion as { startsOn: string | null; tables: ConversionTables }, expectedVersion: await versionOf(companyId) });

  it('adds a version from its date, moves or takes back one that has not started, and never touches the first or the settings', async () => {
    await setToilPolicy(ctx, input(b.companyId));
    const before = await stored();
    const [first] = await versions();
    await saveTables({ startsOn: null, tables: FIRST });
    expect(await summary(), 'the tables of today, sent back, are no change').toEqual([[null, true, 2]]);

    await saveTables({ startsOn: plusDays(10), tables: THREE });
    expect(await summary()).toEqual([[null, true, 2], [plusDays(10), true, 3]]);
    const waiting = (await versions())[1];
    await saveTables({ startsOn: plusDays(10), tables: THREE });
    expect((await versions())[1], 'the change the page was drawn with, sent back, is not a new one').toEqual(waiting);

    await saveTables({ startsOn: plusDays(3), tables: THREE });
    expect(await summary(), 'a new date replaces the change that was waiting').toEqual([[null, true, 2], [plusDays(10), false, 3], [plusDays(3), true, 3]]);
    await saveTables({ startsOn: null, tables: FIRST });
    expect(await summary(), 'today’s tables without a date take it back').toEqual([[null, true, 2], [plusDays(10), false, 3], [plusDays(3), false, 3]]);
    expect((await versions())[0]).toEqual(first);
    expect(await stored(), 'and no setting moved with it').toEqual(before);
  });

  it('starts today or later, never on a past date, and leaves rules that already started as they are', async () => {
    await setToilPolicy(ctx, input(b.companyId));
    const refused = async (conversion: unknown, message: string) => {
      const before = [await stored(), await versions()];
      await expect(saveTables(conversion), message).rejects.toThrow(message);
      expect([await stored(), await versions()]).toEqual(before);
    };
    await refused({ startsOn: plusDays(-1), tables: THREE }, 'cannot start on a past date');
    await refused({ startsOn: null, tables: THREE }, 'Enter the date the new conversion rules start on.');
    await refused({ startsOn: plusDays(5), tables: FIRST }, 'the same as today');
    await refused({ startsOn: '2027-02-30', tables: THREE }, 'Enter a valid date');
    await refused({ startsOn: 20270101, tables: THREE }, 'Enter a valid date');
    await saveTables({ startsOn: NOW, tables: THREE });
    expect(await summary()).toEqual([[null, true, 2], [NOW, true, 3]]);
    await refused({ startsOn: NOW, tables: FIRST }, 'already in use');
    // The next change starts from tomorrow, and both earlier versions stay.
    await saveTables({ startsOn: plusDays(1), tables: FIRST });
    expect(await summary()).toEqual([[null, true, 2], [NOW, true, 3], [plusDays(1), true, 2]]);
  });

  it('refuses tables that break a rule, whatever a direct call sends, and saves nothing with them', async () => {
    await setToilPolicy(ctx, input(b.companyId));
    const before = [await stored(), await versions()];
    for (const [name, rest_day] of Object.entries({
      'out of order': [{ from: 480, days: 1 }, { from: 240, days: 0.5 }],
      'the same start twice': [{ from: 240, days: 0.5 }, { from: 240, days: 1 }],
      'a start of 0': [{ from: 0, days: 0.5 }],
      'more than a day of credit': [{ from: 240, days: 1.5 }],
      'less than none': [{ from: 240, days: -0.5 }],
      'three decimals': [{ from: 240, days: 0.125 }],
      'text': 'x',
      'nothing': undefined,
      '25 rows': Array.from({ length: 25 }, (_, i) => ({ from: i + 1, days: 0.5 })),
    })) {
      const forged = { startsOn: plusDays(5), tables: { ...FIRST, rest_day } };
      await expect(saveReplacementCreditSettings(ctx, { companyId: b.companyId, settings: { ...(await settingsOf()), expiryDays: 33 }, conversion: forged as never, expectedVersion: await versionOf() }), name).rejects.toThrow('Rest Day: ');
      expect([await stored(), await versions()], name).toEqual(before);
    }
  });

  it('is refused when the tables changed after the page was opened, and an older page that sends none leaves them alone', async () => {
    await setToilPolicy(ctx, input(b.companyId));
    const opened = { settings: await settingsOf(), expectedVersion: await versionOf() };
    await saveTables({ startsOn: plusDays(5), tables: THREE });
    const newer = await versions();
    await expect(saveReplacementCreditSettings(ctx, { companyId: b.companyId, ...opened, conversion: { startsOn: null, tables: FIRST } })).rejects.toBeInstanceOf(ToilPolicyStaleError);
    await expect(saveReplacementCreditSettings(ctx, { companyId: b.companyId, ...opened }), 'a settings change drawn before it is refused too').rejects.toBeInstanceOf(ToilPolicyStaleError);
    expect(await versions()).toEqual(newer);
    await save({ expiryDays: 60 });
    expect(await versions()).toEqual(newer);
    expect((await stored()).expiryDays).toBe(60);
  });

  it('HR of one company changes that company’s tables only', async () => {
    await setToilPolicy(ctx, input(b.companyId));
    await setToilPolicy(ctx, input(other.companyId));
    const hr = await administrator('Second Company Administrator', other.companyId);
    const mine = await versions();
    await expect(saveTables({ startsOn: plusDays(5), tables: THREE }, hr)).rejects.toThrow('Choose a company you manage.');
    // Past the service: the table itself refuses a version for a policy of another company, and a change of one.
    const { id } = await policyRow();
    const forge = () => withTenant(hr, (tx) => tx.insert(schema.toilConversionVersion).values({ tenantId: b.tenantId, policyId: id, validFrom: plusDays(5), workday: [], offDay: [], restDay: [], holiday: [] }));
    await expect(forge()).rejects.toThrow();
    expect(await withTenant(hr, (tx) => tx.update(schema.toilConversionVersion).set({ withdrawnAt: new Date() }).where(eq(schema.toilConversionVersion.policyId, id)).returning({ id: schema.toilConversionVersion.id }))).toEqual([]);
    expect(await versions()).toEqual(mine);
    await saveTables({ startsOn: plusDays(5), tables: THREE }, hr, other.companyId);
    expect(await summary(other.companyId)).toEqual([[null, true, 2], [plusDays(5), true, 3]]);
    expect(await versions()).toEqual(mine);
  });

  it('Change history says which change waits before and after a save, and is silent when it is the same', async () => {
    const hr = await administrator('Aina Fictional');
    await setToilPolicy(ctx, input(b.companyId));
    await saveTables({ startsOn: plusDays(5), tables: THREE }, hr);
    await save({ expiryDays: 60 }, hr);
    await saveTables({ startsOn: null, tables: FIRST }, hr);
    const { entries } = await listReplacementCreditHistory(ctx, { companyId: b.companyId });
    const waiting = { startsOn: plusDays(5), tables: THREE };
    expect(entries.slice(0, 3).map((e) => [e.by, e.changes, e.conversion])).toEqual([
      ['Aina Fictional', [], { from: waiting, to: null }],
      ['Aina Fictional', [{ field: 'expiryDays', from: 90, to: 60 }], null],
      ['Aina Fictional', [], { from: null, to: waiting }],
    ]);
  });
});

describe('Change history', () => {
  it('names who, what and when, with old and new values, for settings, Start, Stop and who may ask', async () => {
    const hr = await administrator('Aina Fictional');
    const [one, two] = [await hire('First Listed'), await hire('Second Listed')];
    await setReplacementCreditInUse(hr, { companyId: b.companyId, inUse: true });
    await owner.db.update(schema.toilPolicy).set({ requestEligibility: { departmentIds: [b.deptA], employmentIds: [one.employmentId] } });
    await save({ expiryDays: 45, carryForwardAtYearEnd: true, employeeRequestEnabled: true }, hr);
    await saveReplacementRequestSelection(hr, { companyId: b.companyId, selection: { mode: 'criteria', criteria: { departmentIds: [b.deptB] } }, today: TODAY });
    await saveReplacementRequestSelection(hr, { companyId: b.companyId, selection: { mode: 'named', ops: [{ kind: 'add', employmentIds: [one.employmentId, two.employmentId] }] }, today: TODAY });
    await saveReplacementRequestSelection(hr, { companyId: b.companyId, selection: { mode: 'named', ops: [{ kind: 'remove', employmentIds: [one.employmentId] }] }, today: TODAY });
    await setReplacementCreditInUse(hr, { companyId: b.companyId, inUse: false });

    const { entries, more } = await listReplacementCreditHistory(ctx, { companyId: b.companyId });
    expect(more).toBe(false);
    expect(entries.map((e) => [e.kind, e.by])).toEqual([['stopped', 'Aina Fictional'], ['selection', 'Aina Fictional'], ['selection', 'Aina Fictional'], ['selection', 'Aina Fictional'], ['settings', 'Aina Fictional'], ['started', 'Aina Fictional']]);
    expect(entries.every((e) => !Number.isNaN(Date.parse(e.at)))).toBe(true);
    expect(entries[4]).toMatchObject({ previousRecorded: true, selection: null, changes: [{ field: 'expiryDays', from: 90, to: 45 }, { field: 'carryForwardAtYearEnd', from: false, to: true }, { field: 'employeeRequestEnabled', from: false, to: true }] });
    expect(entries[3].selection).toEqual({
      from: { mode: 'earlier', criteria: { departmentIds: [b.deptA] }, namedCount: 1, otherCompanyOnly: false }, to: { mode: 'criteria', criteria: { departmentIds: [b.deptB] } },
      added: [], addedCount: 0, removed: [], removedCount: 0,
    });
    expect({ ...entries[2].selection, added: entries[2].selection!.added.slice().sort() }).toEqual({ from: { mode: 'criteria', criteria: { departmentIds: [b.deptB] } }, to: { mode: 'named', count: 2 }, added: ['First Listed', 'Second Listed'], addedCount: 2, removed: [], removedCount: 0 });
    expect(entries[1].selection).toEqual({ from: { mode: 'named', count: 2 }, to: { mode: 'named', count: 1 }, added: [], addedCount: 0, removed: ['First Listed'], removedCount: 1 });
    // The other company has settings of its own and none of this.
    await setToilPolicy(ctx, input(other.companyId));
    expect((await listReplacementCreditHistory(ctx, { companyId: other.companyId })).entries.map((e) => e.kind)).toEqual(['settings']);
  });

  it('stage 3: a fixed calendar date is one line, with the old and the new date', async () => {
    const hr = await administrator('Aina Fictional');
    await setToilPolicy(ctx, input(b.companyId));
    await save({ expiryUnit: 'fixed_date', expiryFixedDay: 31, expiryFixedMonth: 12 }, hr);
    await save({ expiryFixedDay: 30 }, hr);
    await save({ expiryFixedDay: 29, expiryFixedMonth: 2, expiryBasis: 'worked_date' }, hr);
    await save({ expiryUnit: 'months', expiryMonths: 6 }, hr);
    const { entries } = await listReplacementCreditHistory(ctx, { companyId: b.companyId });
    expect(entries.slice(0, 4).map((e) => [e.by, e.changes])).toEqual([
      ['Aina Fictional', [{ field: 'expiryUnit', from: 'fixed_date', to: 'months' }, { field: 'expiryMonths', from: 3, to: 6 }, { field: 'expiryFixedDate', from: '2-29', to: null }]],
      ['Aina Fictional', [{ field: 'expiryBasis', from: 'approval_date', to: 'worked_date' }, { field: 'expiryFixedDate', from: '12-30', to: '2-29' }]],
      ['Aina Fictional', [{ field: 'expiryFixedDate', from: '12-31', to: '12-30' }]],
      ['Aina Fictional', [{ field: 'expiryUnit', from: 'days', to: 'fixed_date' }, { field: 'expiryFixedDate', from: null, to: '12-31' }]],
    ]);
  });

  it('shows new values only for a change made before old values were recorded, and turns the pages without a gap', async () => {
    await setToilPolicy(ctx, input(b.companyId));
    const { id } = await policyRow();
    await owner.db.delete(schema.domainEvent).where(eq(schema.domainEvent.aggregateId, id));
    // As the earlier version wrote it: the whole form, no `previous`.
    await owner.db.insert(schema.domainEvent).values({ tenantId: b.tenantId, aggregateType: 'toil-policy', aggregateId: id, eventType: 'toil-policy.updated', actorType: 'user', actorId: ctx.userId, payload: { companyId: b.companyId, enabled: true, expiryDays: 90, requestEligibility: { divisions: ['North'] } } });
    const [older] = (await listReplacementCreditHistory(ctx, { companyId: b.companyId })).entries;
    expect(older).toMatchObject({ kind: 'settings', previousRecorded: false, changes: [{ field: 'expiryDays', to: 90 }, { field: 'enabled', to: true }], selection: { from: null, to: { mode: 'earlier', criteria: { orgDivision: ['North'] }, namedCount: 0, otherCompanyOnly: false } } });
    expect(older.changes.some((c) => 'from' in c)).toBe(false);

    for (let i = 1; i <= HISTORY_PAGE + 3; i++) await save({ expiryDays: i });
    const first = await listReplacementCreditHistory(ctx, { companyId: b.companyId });
    expect([first.entries.length, first.more]).toEqual([HISTORY_PAGE, true]);
    const rest = await listReplacementCreditHistory(ctx, { companyId: b.companyId, before: first.entries.at(-1)!.sequence });
    expect([rest.entries.length, rest.more]).toEqual([4, false]);
    expect([...first.entries, ...rest.entries].slice(0, -1).map((e) => e.changes.find((c) => c.field === 'expiryDays')?.to)).toEqual(Array.from({ length: HISTORY_PAGE + 3 }, (_, i) => HISTORY_PAGE + 3 - i));
  });
});

describe('the details of one credit', () => {
  it('HR\'s Add, the roster and a request each say where the credit came from, the counted hours and the rule', async () => {
    const hr = await administrator('Bala Fictional');
    const e = await hire('Credit Holder');
    await setToilPolicy(ctx, input(b.companyId, { extendedBreakMinutes: 60 }));
    const { rows: [added] } = await hrAdds(e.employmentId, HELD, hr);
    expect(await replacementCreditDetails(ctx, { accrualId: added.accrualId })).toMatchObject({
      employeeName: 'Credit Holder', workedDate: HELD, workedDayKind: 'rest_day', countedMinutes: 480, daysCredited: 1, source: 'hr_manual_grant',
      rule: { kind: 'table', breakMinutes: 60, graceMinutes: 0, dayType: 'rest_day', startsOn: null, fromMinutes: 480, countedMinutes: 480, days: 1 }, grantedBy: 'Bala Fictional', grantedOn: TODAY, request: null, hrReason: 'Stock take',
    });
    await workedRestDay(e.employmentId, SECOND);
    const roster = await accrueToil(hr, { employmentId: e.employmentId, workedDate: SECOND, approvedOn: APPROVED_ON });
    const [lot] = await owner.db.select().from(schema.toilAccrual).where(eq(schema.toilAccrual.id, roster.accrualId));
    expect(await replacementCreditDetails(ctx, { accrualId: roster.accrualId })).toMatchObject({
      countedMinutes: 420, daysCredited: 0.5, expiresOn: lot.expiresOn, source: 'roster', grantedBy: 'Bala Fictional', request: null, hrReason: null,
      // Stage 2: the roster reads the same table as everybody else, after the same break.
      rule: { kind: 'table', breakMinutes: 60, graceMinutes: 0, dayType: 'rest_day', startsOn: null, fromMinutes: 240, countedMinutes: 420, days: 0.5 },
    });
    await workedRestDay(e.employmentId, THIRD);
    const { requestId } = await ask(e.employmentId, THIRD, 'Covered the stock take');
    await decideReplacementLeaveRequest(hr, { requestId, decision: 'approved', note: 'Agreed with the team lead', decidedAt: APPROVED_ON });
    const [asked] = await owner.db.select().from(schema.toilAccrual).where(and(eq(schema.toilAccrual.employmentId, e.employmentId), eq(schema.toilAccrual.workedDate, THIRD)));
    expect(await replacementCreditDetails(ctx, { accrualId: asked.id })).toMatchObject({
      source: 'employee_request', daysCredited: 1, grantedBy: 'Bala Fictional', request: { submittedOn: TODAY, reason: 'Covered the stock take', approverRemarks: 'Agreed with the team lead' },
    });
  });

  it('keeps the rule the credit was granted under when the settings change, and says so when none was recorded', async () => {
    const e = await hire('Credit Holder');
    await setToilPolicy(ctx, input(b.companyId));
    const { rows: [{ accrualId }] } = await hrAdds(e.employmentId, HELD);
    const before = await replacementCreditDetails(ctx, { accrualId });
    await save({ extendedBreakMinutes: 45, expiryDays: 5 });
    // Stage 2: and when the conversion tables change, on whatever date.
    await setToilPolicy(ctx, input(b.companyId, { today: HELD, conversion: { startsOn: HELD, tables: firstConversionTables(100, 200) } }));
    expect(await replacementCreditDetails(ctx, { accrualId })).toEqual(before);
    // As a credit granted before the rule was recorded.
    await owner.db.execute(sql`update domain_event set payload = payload - 'conversionRule' where aggregate_id = ${accrualId}::uuid and event_type = 'toil.accrued'`);
    expect(await replacementCreditDetails(ctx, { accrualId })).toEqual({ ...before, rule: null });
    expect(await replacementCreditDetails(ctx, { accrualId: randomUUID() })).toBeNull();
    expect(await replacementCreditDetails(ctx, { accrualId: 'not-an-id' })).toBeNull();
  });
});

describe('The count before the release (scripts/count-companies-automatic-replacement-credit-cc6006e7.sql)', () => {
  const file = readFileSync(new URL('../scripts/count-companies-automatic-replacement-credit-cc6006e7.sql', import.meta.url), 'utf8');
  const report = async () => {
    const block = file.split('-- BEGIN report')[1].split('-- END report')[0].replace(/^[^\n]*\n/, '');
    return (await owner.client.unsafe<Record<string, unknown>[]>(block)).map((row) => ({ ...row, on_in_use: Number(row.on_in_use), on_not_in_use: Number(row.on_not_in_use), module_off: Number(row.module_off), credits_90_days: Number(row.credits_90_days) }));
  };
  const none = { on_in_use: 0, on_not_in_use: 0, module_off: 0, credits_90_days: 0, last_credit_on: null };

  it('counts companies with automatic credits on, in use and not, with what was given; a company with it off is not counted', async () => {
    expect(await report()).toEqual([{ customer: 'TOTAL', ...none }]);
    const e = await hire('Credit Holder');
    await setToilPolicy(ctx, input(b.companyId));
    await hrAdds(e.employmentId, HELD);
    expect(await report(), 'credits HR added do not count').toEqual([{ customer: 'TOTAL', ...none }]);
    await setToilPolicy(ctx, input(b.companyId, { autoAccrueOnApproval: true }));
    await setToilPolicy(ctx, input(other.companyId, { enabled: false, autoAccrueOnApproval: true }));
    const counted = { on_in_use: 1, on_not_in_use: 1, module_off: 0, credits_90_days: 0, last_credit_on: null };
    expect(await report()).toEqual([{ customer: b.tenantId, ...counted }, { customer: 'TOTAL', ...counted }]);
    await owner.db.update(schema.toilAccrual).set({ source: 'auto_approval', createdAt: new Date() });
    const [mine, total] = await report();
    expect(mine).toMatchObject({ customer: b.tenantId, credits_90_days: 1, last_credit_on: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
    expect(total).toEqual({ ...mine, customer: 'TOTAL' });
    await setModule(b.tenantId, 'toil', 'disabled');
    expect((await report())[0]).toMatchObject({ on_in_use: 1, on_not_in_use: 1, module_off: 2 });
    expect(JSON.stringify(await report()), 'no name of a company or a person').not.toMatch(/Fictional|Holder/);
  });

  it('only reads', () => {
    const code = file.replace(/^\s*--.*$/gm, '');
    expect(code).toContain('BEGIN READ ONLY;');
    expect(code).toMatch(/ROLLBACK;\s*$/);
    expect(code).not.toMatch(/\b(INSERT|UPDATE|DELETE|MERGE|ALTER|DROP|CREATE|GRANT|TRUNCATE|COMMIT)\b/i);
  });
});
