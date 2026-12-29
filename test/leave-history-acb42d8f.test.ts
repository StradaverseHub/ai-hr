/** Board acb42d8f — Leave Management › Leave History against the database: which applications a year lists, what each one's
 * line says was taken, the balance in the details panel, and who may read any of it.
 *
 *  - THE YEAR is the year of the leave. Every application of Aina was made in December 2025, for leave in 2026 but two.
 *  - TAKEN is the figure of the Leave Taken read for the same year: half day, hours, unpaid part, shared balance, imported,
 *    partly cancelled, Emergency Leave, working days changed since, leave under way and leave still to come.
 *  - THE PANEL has the days of the whole application, also of the parts with no day in the chosen year.
 *  - THE BALANCE is the Leave Entitlement row of the same employee, leave type and leave year, field by field, or a sentence.
 *  - Only the open application reads a balance, and the number of statements does not grow with the lines.
 *  - Another company's employee, a manager and an employee get nothing: not the list, not the panel, not the document.
 * All names are invented; the HR date is fixed, so every expected value is written out here. */
import { randomUUID } from 'node:crypto';
import { createElement } from 'react';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown, balanceReads: [] as (string[] | undefined)[], failBalance: false }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/admin/leave-config/leave-management' }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }),
}));
vi.mock('next-intl/server', () => {
  const translator = (namespace?: string) => {
    const t = (key: string, values?: Record<string, unknown>) => `${namespace ? `${namespace}.` : ''}${key}${values ? JSON.stringify(values) : ''}`;
    return Object.assign(t, { rich: t, markup: t, raw: (key: string) => key, has: () => true });
  };
  return {
    getLocale: async () => 'en',
    getTranslations: async (arg?: string | { namespace?: string }) => translator(typeof arg === 'string' ? arg : arg?.namespace),
    getFormatter: async () => ({ dateTime: (value: Date) => new Date(value).toISOString(), number: (value: number) => String(value), list: (values: string[]) => values.join(', ') }),
  };
});
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  redirect: vi.fn((url: string) => { throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;replace;${url}` }); }),
}));
vi.mock('../lib/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/session')>()),
  getSession: async () => state.session, getBrowserCommandSession: async () => state.session,
}));
// The real balance rows; the wrapper only counts the reads and, for one test, makes the database refuse one of them.
vi.mock('../app/leave/employee-balances/rows', async (importOriginal) => {
  const real = await importOriginal<typeof import('../app/leave/employee-balances/rows')>();
  return { ...real, employeeBalanceRows: async (...args: Parameters<typeof real.employeeBalanceRows>) => {
    const opts = args[5] as unknown as { requestedTypeIds?: string[]; tx?: { execute: (query: unknown) => Promise<unknown> } } | undefined;
    state.balanceReads.push(opts?.requestedTypeIds);
    if (state.failBalance) await opts!.tx!.execute((await import('drizzle-orm')).sql`select 1 / 0`);
    return real.employeeBalanceRows(...args);
  } };
});

import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { GET as downloadDocument } from '../app/me/leave/attachment/[id]/route';
import LeaveManagementPage from '../app/admin/leave-config/leave-management/page';
import type { ApplicationBalance, HistoryTabData } from '../app/admin/leave-config/leave-management/history-data';
import { leaveEntitlementOverviewTx } from '../app/admin/leave-config/leave-management/overview-data';
import { readReportTabTx } from '../app/admin/leave-config/leave-management/tab-data';
import { leaveInquirySnapshot } from '../core/leave-inquiry';
import { leaveManagementTakenTx, summariseLeaveTaken } from '../core/leave-management';
import { hireEmployee } from '../core/org';
import { InquiryQueryError, parseInquiryQuery } from '../lib/leave-inquiry-query';
import type { TakenNote } from '../lib/leave-history-view';
import { adminCtx, closeAll, createAppUser, harnessSnapshot, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { serverTreeSnapshot } from './helpers/server-tree-snapshot';
import { observeStatements } from './helpers/statement-observer';

const TODAY = '2026-06-15';
type LeaveStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';
type Row = Omit<Partial<typeof schema.leaveRequest.$inferInsert>, 'days' | 'status'> & { type: string; from: string; to?: string; days: number; status?: LeaveStatus; employee?: string;
  /** What it was deducted by, and from which leave type's balance when that is not its own. */
  deduct?: number; balance?: string };
let b: Base, ctx: SessionContext, secondCompanyId: string;
/** Leave types by code, people by name, applications by the name each test gives them. */
const type: Record<string, string> = {}, who: Record<string, string> = {}, id: Record<string, string> = {};

async function leaveType(code: string, name: string, over: Partial<typeof schema.leaveType.$inferInsert> = {}) {
  const [row] = await owner.db.insert(schema.leaveType).values({ tenantId: b.tenantId, code, name, paid: true, counting: 'calendar_days', allowNegativeBalance: true, ...over }).returning({ id: schema.leaveType.id });
  type[code] = row!.id;
}
async function hire(name: string, at: { companyId: string; departmentId: string } = { companyId: b.companyId, departmentId: b.deptA }) {
  const e = await hireEmployee(adminCtx(b), { person: { fullName: `Fictional ${name}`, primaryEmail: `${randomUUID()}@history.test` }, ...at, employmentType: 'full_time', hiredOn: '2024-04-10' });
  await owner.db.update(schema.person).set({ gender: 'male' }).where(eq(schema.person.id, e.personId));
  who[name] = e.employmentId;
  return e;
}
const credit = (employee: string, code: string, days: number, effectiveOn: string, entryType: 'accrual' | 'adjustment' = 'accrual', reason?: string) =>
  owner.db.insert(schema.leaveLedger).values({ tenantId: b.tenantId, employmentId: who[employee]!, leaveTypeId: type[code]!, entryType, days: String(days), effectiveOn, reason });
let made = 0;
/** One recorded application, each applied for a day after the one before, from 1 December 2025. */
async function leave(key: string, { type: code, from, to = from, days, status = 'approved', employee = 'Aina', deduct, balance = code, ...over }: Row) {
  const [row] = await owner.db.insert(schema.leaveRequest).values({ tenantId: b.tenantId, employmentId: who[employee]!, leaveTypeId: type[code]!, startDate: from, endDate: to, days: String(days), status,
    createdAt: new Date(Date.UTC(2025, 11, 1, 2, 10 * made++)), decidedAt: status === 'pending' ? null : new Date('2026-01-01T02:00:00Z'), ...over }).returning({ id: schema.leaveRequest.id });
  id[key] = row!.id;
  if (deduct) await owner.db.insert(schema.leaveLedger).values({ tenantId: b.tenantId, employmentId: who[employee]!, leaveTypeId: type[balance]!, entryType: 'debit', days: String(-deduct), effectiveOn: from, sourceRequestId: row!.id });
  return row!.id;
}

const query = (employmentId: string) => parseInquiryQuery({ emp: employmentId }, 'balances');
/** The tab as the page reads it. */
async function tab(employee: string, sp: Record<string, string | string[] | undefined> = {}, as = ctx, companyIds = [b.companyId], today = TODAY): Promise<HistoryTabData> {
  const q = query(who[employee]!);
  const data = await leaveInquirySnapshot(as, companyIds, q, (tx, scope) => readReportTabTx(tx, as, scope, q, { tab: 'history', sp, today, locale: 'en' }));
  if (data.kind !== 'history') throw new Error(data.kind);
  return data;
}
const nameOf = (requestId: string) => Object.keys(id).find((key) => id[key] === requestId) ?? `unexpected ${requestId}`;
const listed = (data: HistoryTabData) => data.page.lines.map((line) => nameOf(line.requestId));
const notes = (data: HistoryTabData) => Object.fromEntries([...data.taken].map(([requestId, note]) => [nameOf(requestId), note]));
const opened = (data: HistoryTabData) => { const details = data.open?.details; if (!details) throw new Error('nothing is open'); return details; };
const balanceOf = async (employee: string, key: string, sp: Record<string, string> = {}) => opened(await tab(employee, { ...sp, open: id[key] })).balance;
const day = (amount: number, year: number | null = null): TakenNote => ({ kind: 'taken', amounts: [{ unit: 'day', amount }], year });
const NOT = { kind: 'notCounted' }, LATER = { kind: 'notYetTaken' };

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  ctx = adminCtx(b);
  type.AN = b.annualLeaveTypeId;
  await leaveType('FWD', 'Fictional Working-day Leave', { counting: 'working_days' });
  await leaveType('FHR', 'Fictional Hourly Leave', { leaveUnit: 'hour' });
  await leaveType('FUL', 'Fictional Unpaid Leave', { paid: false });
  await leaveType('FCA', 'Fictional Carried Leave', { carryForwardEnabled: true, carryForwardMax: '5' });
  await leaveType('FSH', 'Fictional Shared Leave', { balanceSourceTypeId: type.FCA });
  await leaveType('FAN', 'Fictional Anniversary Leave', { yearCycleOverride: 'a2a' });
  await leaveType('FFO', 'Fictional Female-only Leave', { eligibility: { gender: ['female'] } as never });
  await leaveType('FNB', 'Fictional No Balance Leave', { paid: false, entitlementType: 'none' });
  const [second] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: 'Fictional Second Sdn Bhd' }).returning({ id: schema.company.id });
  secondCompanyId = second!.id;
  const [department] = await owner.db.insert(schema.department).values({ tenantId: b.tenantId, companyId: secondCompanyId, name: 'Fictional Fleet' }).returning({ id: schema.department.id });
  for (const name of ['Aina', 'Badrul', 'Chong', 'Devi', 'Elan']) await hire(name);
  await hire('Farid', { companyId: secondCompanyId, departmentId: department!.id });
  await owner.db.insert(schema.holiday).values({ tenantId: b.tenantId, country: 'MY', holidayDate: '2026-01-01', name: 'Fictional New Year' });

  // Aina: one application of every kind, in the order they were applied for.
  await leave('overYearEnd', { type: 'FWD', from: '2025-12-30', to: '2026-01-02', days: 3, deduct: 3 }); // 1 January is a holiday
  await leave('calendarDays', { type: 'AN', from: '2026-01-30', to: '2026-02-02', days: 4, deduct: 4 }); // over a weekend
  await leave('dateByDate', { type: 'FWD', from: '2026-03-02', to: '2026-03-04', days: 2, deduct: 2 });
  await owner.db.insert(schema.leaveRequestDate).values((['approved', 'rejected', 'approved'] as const).map((status, n) => ({ tenantId: b.tenantId, leaveRequestId: id.dateByDate!, subjectEmploymentId: who.Aina!,
    leaveDate: `2026-03-0${2 + n}`, days: '1', status, rejectReason: status === 'rejected' ? 'Audit day' : null })));
  await leave('daysChanged', { type: 'FWD', from: '2026-03-09', to: '2026-03-11', days: 5, deduct: 5 }); // three working days now, five when it was approved
  await leave('halfDay', { type: 'AN', from: '2026-03-12', days: 0.5, deduct: 0.5, durationType: 'half_day_am' });
  await leave('hours', { type: 'FHR', from: '2026-03-13', days: 0.5, deduct: 0.5, durationType: 'hourly', hours: '4' });
  await leave('partUnpaid', { type: 'AN', from: '2026-03-16', to: '2026-03-18', days: 3, unpaidDays: '1', deduct: 2 });
  await leave('shared', { type: 'FSH', from: '2026-04-07', days: 1, deduct: 1, balance: 'FCA' });
  await leave('pending', { type: 'AN', from: '2026-04-08', days: 1, status: 'pending' });
  await leave('rejected', { type: 'AN', from: '2026-04-09', days: 1, status: 'rejected' });
  await leave('withdrawn', { type: 'AN', from: '2026-04-10', days: 1, status: 'cancelled', decidedAt: null });
  await leave('cancelled', { type: 'AN', from: '2026-04-13', days: 1, status: 'cancelled' });
  const split = randomUUID(), emergency = randomUUID(), sameTime = (n: number) => new Date(Date.UTC(2025, 11, 2, 2, n));
  await leave('partlyCancelled', { type: 'AN', from: '2026-05-04', to: '2026-05-05', days: 2, deduct: 2, parentGroupId: split, createdAt: sameTime(1) });
  await leave('itsCancelledDay', { type: 'AN', from: '2026-05-06', days: 1, status: 'cancelled', parentGroupId: split, createdAt: sameTime(1) });
  await leave('emergency', { type: 'AN', from: '2026-05-11', to: '2026-05-12', days: 2, deduct: 2, parentGroupId: emergency, createdAt: sameTime(2) });
  await leave('itsUnpaidDay', { type: 'FUL', from: '2026-05-13', days: 1, parentGroupId: emergency, createdAt: sameTime(2) });
  await owner.db.insert(schema.domainEvent).values({ tenantId: b.tenantId, aggregateType: 'leave-request', aggregateId: emergency, eventType: 'leave-request.emergency.submitted', actorType: 'user', actorId: b.adminUserId,
    subjectEmploymentId: who.Aina!, payload: {}, occurredAt: sameTime(2) });
  await leave('underWay', { type: 'AN', from: '2026-06-14', to: '2026-06-16', days: 3, deduct: 3, createdAt: sameTime(3) });
  await leave('toCome', { type: 'AN', from: '2026-06-22', to: '2026-06-23', days: 2, deduct: 2, createdAt: sameTime(4) });
  await leave('imported', { type: 'AN', from: '2026-02-16', days: 1, importedHistory: true, externalReference: 'LV/2026/0042', decidedAt: null, createdAt: sameTime(5) });
  await leave('nextYear', { type: 'AN', from: '2027-01-05', to: '2027-01-06', days: 2, status: 'pending', createdAt: sameTime(6) });

  // Badrul: one leave type for every kind of balance. 7 days left of 2025, of which 5 may be carried; 14 given in 2026.
  const his = { employee: 'Badrul' };
  await credit('Badrul', 'FCA', 10, '2025-03-01');
  await credit('Badrul', 'FCA', 14, '2026-01-01');
  await credit('Badrul', 'FCA', -2, '2026-01-01', 'adjustment', 'sys:carry_forward_cap');
  await credit('Badrul', 'FCA', 1.5, '2026-03-01', 'adjustment', 'Fictional festive grant');
  await leave('carriedLastYear', { ...his, type: 'FCA', from: '2025-07-01', to: '2025-07-03', days: 3, deduct: 3 });
  await leave('carriedThisYear', { ...his, type: 'FCA', from: '2026-02-10', to: '2026-02-11', days: 2, deduct: 2 });
  await leave('carriedUnderWay', { ...his, type: 'FCA', from: '2026-06-15', to: '2026-06-17', days: 3, deduct: 3 });
  await leave('carriedPending', { ...his, type: 'FCA', from: '2026-06-08', to: '2026-06-09', days: 2, status: 'pending' });
  await leave('carriedNextYear', { ...his, type: 'FCA', from: '2027-01-05', days: 1, status: 'pending' });
  await leave('carriedBeforeJoining', { ...his, type: 'FCA', from: '2023-12-05', days: 1, importedHistory: true });
  await leave('usesCarried', { ...his, type: 'FSH', from: '2026-04-07', days: 1, deduct: 1, balance: 'FCA' });
  await credit('Badrul', 'FAN', 5, '2025-05-01');
  await credit('Badrul', 'FAN', 6, '2026-04-01');
  await leave('anniversaryBefore', { ...his, type: 'FAN', from: '2026-02-20', days: 1, deduct: 1 });
  await leave('anniversaryNow', { ...his, type: 'FAN', from: '2026-05-20', to: '2026-05-21', days: 2, deduct: 2 });
  await credit('Badrul', 'FHR', 1, '2026-01-01');
  await leave('tooMuch', { ...his, type: 'FHR', from: '2026-03-16', to: '2026-03-18', days: 3, deduct: 3 });
  await credit('Badrul', 'FFO', 4, '2026-01-01');
  await leave('notTheirs', { ...his, type: 'FFO', from: '2026-03-23', to: '2026-03-24', days: 2, deduct: 2 });
  await leave('noBalance', { ...his, type: 'FNB', from: '2026-03-25', days: 1 });

  // Chong: 28 applications, the 25th newest of them in two parts, so that a page ends between the two.
  for (let n = 0; n < 3; n++) await leave(`old${n}`, { employee: 'Chong', type: 'AN', from: `2026-02-0${1 + n}`, days: 1 });
  const edge = randomUUID(), edgeAt = new Date(Date.UTC(2025, 11, 5));
  await leave('edge', { employee: 'Chong', type: 'AN', from: '2026-02-10', days: 1, parentGroupId: edge, createdAt: edgeAt });
  await leave('edgeCancelled', { employee: 'Chong', type: 'AN', from: '2026-02-11', days: 1, status: 'cancelled', parentGroupId: edge, createdAt: edgeAt });
  for (let n = 0; n < 24; n++) await leave(`new${n}`, { employee: 'Chong', type: 'AN', from: `2026-03-${String(1 + n).padStart(2, '0')}`, days: 1, createdAt: new Date(Date.UTC(2025, 11, 6, 0, n)) });

  // Elan: one application more than one Leave Taken read considers, a day each; the last one starts last.
  await owner.db.execute(sql`insert into leave_request (tenant_id, employment_id, leave_type_id, start_date, end_date, days, status, created_at)
    select ${b.tenantId}::uuid, ${who.Elan!}::uuid, ${type.AN!}::uuid, date '2026-01-01' + n / 10, date '2026-01-01' + n / 10, 1, 'approved'::leave_request_status, timestamptz '2025-12-01 00:00:00Z' + n * interval '1 minute' from generate_series(0, 999) n`);
  await leave('beyondTheRead', { employee: 'Elan', type: 'AN', from: '2026-05-29', days: 1, createdAt: new Date('2025-12-30T00:00:00Z') });

  await leave('inSecond', { employee: 'Farid', type: 'AN', from: '2026-03-02', days: 1, reason: 'Private to the second company' });
}, 600_000);
afterAll(closeAll);

/** Aina's applications of 2026, the one applied for last first. */
const IN_2026 = ['imported', 'toCome', 'underWay', 'emergency', 'partlyCancelled', 'cancelled', 'withdrawn', 'rejected', 'pending', 'shared', 'partUnpaid', 'hours', 'halfDay', 'daysChanged', 'dateByDate', 'calendarDays', 'overYearEnd'];

describe('the year', () => {
  it('lists the applications by the date of the leave, whenever they were applied for', async () => {
    const [now, before, next] = [await tab('Aina'), await tab('Aina', { year: '2025' }), await tab('Aina', { year: '2027' })];
    expect([now.year, now.currentYear, now.years]).toEqual([2026, 2026, [2027, 2026, 2025]]);
    expect(listed(now)).toEqual(IN_2026);
    expect(now.page.lines.every((line) => line.appliedOn.startsWith('2025-12-')), 'all applied for in December 2025').toBe(true);
    expect([before.year, listed(before), next.year, listed(next)]).toEqual([2025, ['overYearEnd'], 2027, ['nextYear']]);
    // Another employee's leave is never in it.
    expect([now, before, next].flatMap(listed).some((name) => name.startsWith('unexpected'))).toBe(false);
  });

  it('is the current one for a year that is not offered, and the right one for a link from before', async () => {
    for (const sp of [{ year: '2024' }, { year: '2028' }, { year: 'last' }, { year: '' }]) expect((await tab('Aina', sp)).year, JSON.stringify(sp)).toBe(2026);
    expect((await tab('Aina', { period: 'lastYear', basis: 'applied', status: 'pending', q: 'nothing' })).year).toBe(2025);
    // What the former filters asked for is ignored, not half applied.
    expect(listed(await tab('Aina', { period: 'thisYear', basis: 'applied', status: 'pending', q: 'nothing' }))).toEqual(IN_2026);
  });

  it('offers next year only with leave in it, and is empty for an employee without leave', async () => {
    const none = await tab('Devi');
    expect([none.years, none.page.lines, none.page.applications, [...none.taken]]).toEqual([[2026], [], 0, []]);
    // On 1 January the year turns, with or without leave in it.
    expect([(await tab('Devi', {}, ctx, [b.companyId], '2027-01-01')).year, (await tab('Aina', {}, ctx, [b.companyId], '2027-01-01')).years]).toEqual([2027, [2027, 2026, 2025]]);
  });
});

describe('the leave type', () => {
  it('filters the list; an empty choice is every leave type and a wrong one is refused', async () => {
    const annual = await tab('Aina', { type: type.AN });
    expect(listed(annual)).toEqual(IN_2026.filter((name) => !['shared', 'hours', 'daysChanged', 'dateByDate', 'overYearEnd'].includes(name)));
    expect([annual.typeId, annual.page.applications]).toEqual([type.AN, 12]);
    // An Emergency Leave application is found by either of its leave types, and stays whole.
    const unpaid = await tab('Aina', { type: type.FUL });
    expect([listed(unpaid), notes(unpaid), unpaid.page.lines[0]!.applied]).toEqual([['emergency'], { emergency: day(3) }, [{ unit: 'day', amount: 3 }]]);
    expect(listed(await tab('Aina', { type: '' }))).toEqual(IN_2026);
    expect(await tab('Aina', { type: type.FFO }).then((data) => [listed(data), data.page.applications])).toEqual([[], 0]);
    await expect(tab('Aina', { type: 'annual' })).rejects.toBeInstanceOf(InquiryQueryError);
  });

  it('is one or all of them, as in its box: several in a link from before are all of them', async () => {
    const several = await tab('Aina', { type: [type.AN!, type.FUL!] });
    expect([several.typeId, listed(several), several.page.applications]).toEqual([null, IN_2026, 17]);
    // The same one twice, or next to an empty choice, is still one.
    for (const asked of [[type.AN!, type.AN!], ['', type.AN!]]) {
      const one = await tab('Aina', { type: asked });
      expect([one.typeId, one.page.applications], String(asked)).toEqual([type.AN, 12]);
    }
    for (const asked of [[type.AN!, 'annual'], ['annual', type.AN!, type.FUL!]]) await expect(tab('Aina', { type: asked }), String(asked)).rejects.toBeInstanceOf(InquiryQueryError);
  });
});

describe('what was taken', () => {
  it('is, on every line, the figure of the Leave Taken read for that year', async () => {
    const data = await tab('Aina');
    expect(notes(data)).toEqual({
      overYearEnd: day(1, 2026), calendarDays: day(4), dateByDate: day(2), daysChanged: day(5), halfDay: day(0.5), hours: { kind: 'taken', amounts: [{ unit: 'hour', amount: 0.5 }], year: null }, partUnpaid: day(3), shared: day(1),
      pending: NOT, rejected: NOT, withdrawn: NOT, cancelled: NOT, partlyCancelled: day(2), emergency: day(3), underWay: day(2), toCome: LATER, imported: day(1),
    });
    expect(notes(await tab('Aina', { year: '2025' }))).toEqual({ overYearEnd: day(2, 2025) });
    // The lines add up to what the Leave Taken read says of the whole year: 24.50 days and 0.50 hours. (Not deducted: the
    // unpaid day of one, the Unpaid Leave day of another and the imported day.)
    const q = query(who.Aina!), period = { from: '2026-01-01', to: '2026-12-31' };
    const { sources } = await leaveInquirySnapshot(ctx, [b.companyId], q, (tx, scope) => leaveManagementTakenTx(tx, ctx, scope, q, period));
    const { totals } = summariseLeaveTaken(sources, { ...period, today: TODAY });
    expect([totals.day, totals.hour.taken]).toEqual([{ taken: 24.5, deducted: 21.5, future: 3 }, 0.5]);
    const sum = [...data.taken.values()].flatMap((note) => (note.kind === 'taken' ? note.amounts : [])).reduce((n, a) => ({ ...n, [a.unit]: n[a.unit] + a.amount }), { day: 0, hour: 0 });
    expect(sum).toEqual({ day: 24.5, hour: 0.5 });
  });

  it('goes with the state of the application, and with its remark', async () => {
    const lines = new Map((await tab('Aina')).page.lines.map((line) => [nameOf(line.requestId), line]));
    const status = (name: string) => lines.get(name)!.status;
    expect(['pending', 'rejected', 'withdrawn', 'cancelled', 'partlyCancelled', 'emergency'].map(status)).toEqual(['pending', 'rejected', 'withdrawn', 'cancelled', 'partiallyCancelled', 'approved']);
    expect(lines.get('partlyCancelled')).toMatchObject({ startDate: '2026-05-04', endDate: '2026-05-06', applied: [{ unit: 'day', amount: 3 }] });
    expect(lines.get('imported')!.reference).toBe('LV/2026/0042');
    expect([...lines].filter(([, line]) => line.hasRemark).map(([name]) => name)).toEqual(['dateByDate']);
  });

  it('is told date by date in the panel', async () => {
    const days = async (name: string, sp: Record<string, string> = {}) => opened(await tab('Aina', { ...sp, open: id[name] })).days;
    expect(await days('partlyCancelled')).toMatchObject({ taken: { amounts: [{ unit: 'day', amount: 2 }], dates: ['2026-05-04', '2026-05-05'] }, cancelled: { amounts: [{ unit: 'day', amount: 1 }], periods: [{ from: '2026-05-06', to: '2026-05-06' }] } });
    expect(await days('underWay')).toMatchObject({ taken: { dates: ['2026-06-14', '2026-06-15'] }, notYetTaken: { amounts: [{ unit: 'day', amount: 1 }], dates: ['2026-06-16'] } });
    expect(await days('dateByDate')).toMatchObject({ taken: { dates: ['2026-03-02', '2026-03-04'] } });
    expect(await days('partUnpaid')).toMatchObject({ taken: { amounts: [{ unit: 'day', amount: 3 }] }, deductedFrom: [{ leaveType: 'Annual Leave', unit: 'day', amount: 2 }] });
    expect(await days('shared')).toMatchObject({ deductedFrom: [{ leaveType: 'Fictional Carried Leave', unit: 'day', amount: 1 }] });
    expect(await days('daysChanged')).toMatchObject({ taken: { amounts: [{ unit: 'day', amount: 5 }], dates: null }, notSplit: true });
    expect(await days('imported')).toMatchObject({ imported: true, deductedFrom: [] });
    // Leave over the year end: the panel has all of it, from either year.
    for (const year of ['2025', '2026']) expect(await days('overYearEnd', { year }), year).toMatchObject({ taken: { amounts: [{ unit: 'day', amount: 3 }], dates: ['2025-12-30', '2025-12-31', '2026-01-02'] } });
    // Opened by its cancelled part: the same application, under its own name.
    expect((await tab('Aina', { open: id.itsCancelledDay })).open?.requestId).toBe(id.partlyCancelled);
  });

  it('is not made up for an application beyond the ones a read considers', async () => {
    const data = await tab('Elan'), unread = notes(data).beyondTheRead;
    expect([listed(data)[0], unread, data.page.applications]).toEqual(['beyondTheRead', { kind: 'notWorkedOut' }, 1001]);
    expect([...data.taken.values()].filter((note) => note.kind === 'taken')).toHaveLength(24);
    expect(opened(await tab('Elan', { open: id.beyondTheRead })).days.taken).toBe('notWorkedOut');
  });
});

describe('leave with no day in the chosen year', () => {
  /** How often the approved leave of a period was read for one opening of the tab. */
  const readsOfTaken = async (employee: string, sp: Record<string, string | undefined>) => (await observeStatements(() => tab(employee, sp))).statements.filter((s) => s.sql.includes('as "perDates"')).length;
  const days = (amount: number, ...dates: string[]) => ({ amounts: [{ unit: 'day', amount }], dates });
  const off = (amount: number) => [{ leaveType: 'Fictional Carried Leave', unit: 'day', amount }];

  beforeAll(async () => {
    await hire('Hafiz');
    const own = { employee: 'Hafiz', type: 'FCA' };
    /** One application over the end of a year, 28 December to 5 January, whose 31 December was cancelled. Calendar days. */
    const overTheEnd = async (key: string, y: number) => {
      const parts = { ...own, parentGroupId: randomUUID(), createdAt: new Date(Date.UTC(2025, 11, 7, 0, y - 2000)) };
      await leave(key, { ...parts, from: `${y}-12-28`, to: `${y}-12-30`, days: 3, deduct: 3 });
      await leave(`${key}Cancelled`, { ...parts, from: `${y}-12-31`, days: 1, status: 'cancelled' });
      await leave(`${key}InJanuary`, { ...parts, from: `${y + 1}-01-01`, to: `${y + 1}-01-05`, days: 5, deduct: 5 });
    };
    await credit('Hafiz', 'FCA', 20, '2025-01-01');
    await credit('Hafiz', 'FCA', 20, '2026-01-01');
    await leave('lastJuly', { ...own, from: '2025-07-01', to: '2025-07-03', days: 3, deduct: 3 });
    await overTheEnd('gap', 2025);
    await leave('hisUnderWay', { ...own, from: '2026-06-15', to: '2026-06-17', days: 3, deduct: 3 });
    await overTheEnd('gapToCome', 2026);
  }, 60_000);

  it('is counted whole in the panel, from either year, when a cancelled day divides it at the year end', async () => {
    const wanted = { taken: days(8, '2025-12-28', '2025-12-29', '2025-12-30', '2026-01-01', '2026-01-02', '2026-01-03', '2026-01-04', '2026-01-05'), notYetTaken: null,
      cancelled: { amounts: [{ unit: 'day', amount: 1 }], periods: [{ from: '2025-12-31', to: '2025-12-31' }] }, deductedFrom: off(8), notSplit: false, imported: false };
    for (const [year, line] of [['2025', day(3, 2025)], ['2026', day(5, 2026)]] as const) {
      const data = await tab('Hafiz', { year, open: id.gap });
      expect(notes(data).gap, `the line in ${year}`).toEqual(line);
      expect(opened(data).days, `the panel in ${year}`).toEqual(wanted);
    }
  });

  it('is counted when the address opens an application of another year', async () => {
    const july = { taken: days(3, '2025-07-01', '2025-07-02', '2025-07-03'), notYetTaken: null, cancelled: null, deductedFrom: off(3) };
    // The second is a link from before, whose period went by the day of the application.
    for (const sp of [{ year: '2026' }, { period: 'thisYear', basis: 'applied' }, { year: '2025' }]) {
      const data = await tab('Hafiz', { ...sp, open: id.lastJuly });
      expect([data.year, listed(data).includes('lastJuly')], JSON.stringify(sp)).toEqual(sp.year === '2025' ? [2025, true] : [2026, false]);
      expect(opened(data).days, JSON.stringify(sp)).toMatchObject(july);
    }
    for (const year of ['2025', '2026']) expect(opened(await tab('Hafiz', { year, open: id.hisUnderWay })).days, year)
      .toMatchObject({ taken: days(1, '2026-06-15'), notYetTaken: days(2, '2026-06-16', '2026-06-17'), deductedFrom: off(3) });
  });

  it('leaves the balance with the leave of the chosen year', async () => {
    for (const year of ['2026', '2027']) {
      const found = opened(await tab('Hafiz', { year, open: id.gapToCome }));
      expect(found.days, year).toMatchObject({ taken: days(0), notYetTaken: days(8, '2026-12-28', '2026-12-29', '2026-12-30', '2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04', '2027-01-05'), deductedFrom: off(8) });
      // The two days still to come of the leave under way in June: another application, which the read of 2026 has and that
      // of this application's own dates does not. The read of 2027 cannot say it of the leave year 2026.
      expect(found.balance, year).toMatchObject({ kind: 'row', period: { cycleStart: '2026-01-01', cycleEnd: '2026-12-31' }, notYetTaken: year === '2026' ? 2 : null });
    }
  });

  it('asks for one more read then, and only then', async () => {
    expect([await readsOfTaken('Hafiz', { year: '2026' }), await readsOfTaken('Hafiz', { year: '2026', open: id.hisUnderWay })], 'closed, or all of it in the year').toEqual([1, 1]);
    expect([await readsOfTaken('Hafiz', { year: '2026', open: id.gap }), await readsOfTaken('Hafiz', { year: '2026', open: id.lastJuly })]).toEqual([2, 2]);
    // A read that was cut is not repeated: its panel says Not worked out.
    expect(await readsOfTaken('Elan', { open: id.beyondTheRead })).toBe(1);
  });
});

describe('more than one page', () => {
  it('has every application once, also the one whose parts a page ends between', async () => {
    const first = await tab('Chong'), at = first.page.rowIds;
    const next = await tab('Chong', { page: '1', after: at.at(-1) }), back = await tab('Chong', { before: next.page.rowIds[0] });
    expect([first.page.hasPrev, first.page.hasNext, next.page.hasPrev, next.page.hasNext]).toEqual([false, true, true, false]);
    expect([first.page.applications, next.page.applications]).toEqual([28, 28]);
    expect(listed(first)).toEqual([...Array.from({ length: 24 }, (_, n) => `new${23 - n}`), 'edge']);
    // The 25 rows of the first page end between the two parts of one application.
    expect([at.length, next.page.rowIds.length]).toEqual([25, 4]);
    expect(new Set([at.at(-1), next.page.rowIds[0]])).toEqual(new Set([id.edge, id.edgeCancelled]));
    expect(listed(next)).toEqual(['old2', 'old1', 'old0']);
    expect(listed(back)).toEqual(listed(first));
    expect(notes(first).edge).toEqual(day(1));
  });
});

describe('the balance in the panel', () => {
  const FIGURES = ['fullEntitlement', 'ytdEntitled', 'broughtForward', 'forfeitedBf', 'adjustment', 'taken', 'pending', 'available', 'overutilized', 'balance', 'share', 'sharedBalance', 'entitlementFromPool', 'cycleStart', 'cycleEnd'] as const;
  /** The row the Leave Entitlement tab prints for the same employee, leave type and leave year. */
  const overviewRow = async (code: string, rawYear: string) => {
    const q = query(who.Badrul!);
    const { rows } = await leaveInquirySnapshot(ctx, [b.companyId], q, (tx, scope) => leaveEntitlementOverviewTx(tx, ctx, scope, q, { today: TODAY, rawYear, locale: 'en' }));
    return rows.find((row) => row.leaveTypeId === type[code])!;
  };
  const rowOf = (balance: ApplicationBalance) => { if (balance.kind !== 'row') throw new Error(balance.kind); return balance; };

  it.each([
    ['this year', 'carriedThisYear', 'FCA', '2026', { asOf: TODAY, ended: false, cycleStart: '2026-01-01', cycleEnd: '2026-12-31' }],
    ['an earlier year', 'carriedLastYear', 'FCA', '2025', { asOf: '2025-12-31', ended: true, cycleStart: '2025-01-01', cycleEnd: '2025-12-31' }],
    ['this anniversary year', 'anniversaryNow', 'FAN', '2026', { asOf: TODAY, ended: false, cycleStart: '2026-04-01', cycleEnd: '2027-03-31' }],
    ['an earlier anniversary year', 'anniversaryBefore', 'FAN', '2025', { asOf: '2026-03-31', ended: true, cycleStart: '2025-04-01', cycleEnd: '2026-03-31' }],
    ['an overutilized balance', 'tooMuch', 'FHR', '2026', { asOf: TODAY, ended: false, cycleStart: '2026-01-01', cycleEnd: '2026-12-31' }],
  ])('of %s is the Leave Entitlement row, field by field', async (_, key, code, year, period) => {
    // The year chosen on this tab does not matter: the leave year is the application's.
    const balance = rowOf(await balanceOf('Badrul', key)), wanted = await overviewRow(code, year);
    expect(balance.period).toEqual(period);
    expect(wanted.asOf).toBe(period.asOf);
    for (const figure of FIGURES) expect(balance.row[figure], figure).toEqual(wanted[figure]);
  });

  it('has the figures worked out by hand from the entries', async () => {
    // 10 - 3 left of 2025: 5 brought forward, 2 expired. 14 + 1.50 given; 2 + 3 taken, 1 used by the leave type that shares it; 2 waiting.
    // Taken has no first day, here as on Leave Entitlement and in Leave Details (21d5254a): the 3 of 2025 are in it as well.
    const now = rowOf(await balanceOf('Badrul', 'carriedUnderWay', { year: '2026' }));
    expect(now.row).toMatchObject({ broughtForward: 5, forfeitedBf: 2, adjustment: 1.5, taken: 8, pending: 2, balance: 14.5, available: 12.5, overutilized: 0 });
    expect(JSON.stringify(now.row.sharedBalance), 'who else uses it').toContain('Fictional Shared Leave');
    // Leave Taken counts the leave under way whole; 16 and 17 June are still to come.
    expect(now.notYetTaken).toBe(2);
    expect(rowOf(await balanceOf('Badrul', 'carriedLastYear', { year: '2025' }))).toMatchObject({ notYetTaken: null, row: { taken: 3, available: 7 } });
    expect(rowOf(await balanceOf('Badrul', 'anniversaryNow'))).toMatchObject({ notYetTaken: null, row: { taken: 3, available: 8 } });
    expect(rowOf(await balanceOf('Badrul', 'tooMuch'))).toMatchObject({ unit: 'hour', row: { taken: 3, overutilized: 2, available: -2 } });
  });

  it('is shown for a leave type the employee no longer qualifies for, which Leave Entitlement leaves out', async () => {
    expect(await overviewRow('FFO', '2026')).toBeUndefined();
    expect(rowOf(await balanceOf('Badrul', 'notTheirs'))).toMatchObject({ leaveType: 'Fictional Female-only Leave', row: { taken: 2, available: 2 } });
  });

  it('names the balance another leave type is taken from, with what is available there', async () => {
    state.balanceReads.length = 0;
    expect(await balanceOf('Badrul', 'usesCarried')).toEqual({ kind: 'shared', leaveType: 'Fictional Shared Leave', unit: 'day', pool: 'Fictional Carried Leave', available: 12.5,
      period: { cycleStart: '2026-01-01', cycleEnd: '2026-12-31', asOf: TODAY, ended: false } });
    expect(state.balanceReads).toEqual([[type.FSH, type.FCA]]);
  });

  it('is a sentence where there is no figure, without reading one', async () => {
    state.balanceReads.length = 0;
    expect(await balanceOf('Badrul', 'noBalance')).toEqual({ kind: 'none', leaveType: 'Fictional No Balance Leave', unit: 'day' });
    expect(await balanceOf('Badrul', 'carriedNextYear')).toMatchObject({ kind: 'notStarted', period: { cycleStart: '2027-01-01', cycleEnd: '2027-12-31' } });
    expect(await balanceOf('Badrul', 'carriedBeforeJoining', { year: '2023' })).toMatchObject({ kind: 'beforeJoining' });
    expect(state.balanceReads).toEqual([]);
  });

  it('that cannot be read leaves the rest of the panel and the list as they were', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    state.failBalance = true;
    try {
      const data = await tab('Badrul', { open: id.carriedThisYear });
      expect(opened(data).balance).toEqual({ kind: 'failed', leaveType: 'Fictional Carried Leave', unit: 'day' });
      expect(opened(data)).toMatchObject({ days: { taken: { amounts: [{ unit: 'day', amount: 2 }] } }, history: { entries: [{ kind: 'submitted' }, { kind: 'decision' }] } });
      expect(listed(data)).toContain('carriedThisYear');
      expect(log).toHaveBeenCalledOnce();
    } finally { state.failBalance = false; log.mockRestore(); }
    expect((await balanceOf('Badrul', 'carriedThisYear')).kind).toBe('row');
  });

  it('is read for the open application alone', async () => {
    state.balanceReads.length = 0;
    await tab('Badrul');
    await tab('Badrul', { open: randomUUID() });
    await tab('Badrul', { open: 'nothing' });
    expect(state.balanceReads).toEqual([]);
    await tab('Badrul', { open: id.carriedThisYear });
    expect(state.balanceReads).toEqual([[type.FCA]]);
  });
});

describe('what it costs', () => {
  it('sends the same statements for one line as for many, open or not', async () => {
    const cost = async (sp: Record<string, string> = {}) => { const { result, statements, transactions } = await observeStatements(() => tab('Gita', sp)); return { lines: result.page.lines.length, statements: statements.length, transactions }; };
    await hire('Gita');
    await leave('gita', { employee: 'Gita', type: 'FWD', from: '2026-03-02', to: '2026-03-03', days: 2, deduct: 2 });
    const one = await cost(), oneOpen = await cost({ open: id.gita! });
    for (let n = 0; n < 20; n++) await leave(`gita${n}`, { employee: 'Gita', type: n % 2 ? 'FWD' : 'AN', from: `2026-04-${String(1 + n).padStart(2, '0')}`, to: `2026-04-${String(3 + n).padStart(2, '0')}`, days: 1, status: n % 5 ? 'approved' : 'rejected' });
    const many = await cost(), manyOpen = await cost({ open: id.gita! });
    expect([one.lines, many.lines]).toEqual([1, 21]);
    expect(one.statements).toBeGreaterThan(5);
    expect([many.statements, many.transactions]).toEqual([one.statements, one.transactions]);
    expect([manyOpen.statements, manyOpen.transactions]).toEqual([oneOpen.statements, oneOpen.transactions]);
    expect(oneOpen.statements).toBeGreaterThan(one.statements);
  });
});

describe('who may read it', () => {
  const PDF = Buffer.from('%PDF-1.4 fictional');
  const as = async (roles: string[], employee?: string): Promise<SessionContext> => {
    const name = `Reader ${randomUUID().slice(0, 6)}`, e = employee ? null : await hire(name);
    const [row] = employee ? await owner.db.select({ personId: schema.employment.personId }).from(schema.employment).where(eq(schema.employment.id, who[employee]!)) : [e!];
    const userId = await createAppUser(b.tenantId, row!.personId, roles[0] as 'employee');
    return { tenantId: b.tenantId, userId, personId: row!.personId, roles, entitlements: harnessSnapshot(b.tenantId) };
  };
  /** What the page itself gives a session: its own elements, or where it sends it. */
  const page = async (session: SessionContext, sp: Record<string, string>) => {
    state.session = session;
    try { return JSON.stringify(await serverTreeSnapshot(createElement(LeaveManagementPage, { searchParams: Promise.resolve({ tab: 'history', ...sp }) }))); } catch (error) { return String((error as Error).message); }
  };
  const download = async (session: SessionContext, requestId: string) => {
    state.session = session;
    return (await downloadDocument(new Request('http://127.0.0.1/me/leave/attachment'), { params: Promise.resolve({ id: requestId }) })).status;
  };

  it('opens nothing for an application of another employee, or one that does not exist', async () => {
    for (const requestId of [id.carriedThisYear!, id.inSecond!, randomUUID()]) {
      const data = await tab('Aina', { open: requestId });
      expect(data.open, nameOf(requestId)).toEqual({ requestId, details: null });
      expect(listed(data)).toEqual(IN_2026);
    }
    expect((await tab('Aina', { open: 'x' })).open).toBeNull();
  });

  it('refuses the list and the panel of an employee outside the companies of the reader', async () => {
    // Shown to an administrator of both, so that the refusal is about the company and not about the application.
    const both = [b.companyId, secondCompanyId];
    expect(listed(await tab('Farid', { open: id.inSecond }, ctx, both))).toEqual(['inSecond']);
    await expect(tab('Farid', {})).rejects.toBeInstanceOf(InquiryQueryError);
    await expect(tab('Farid', { open: id.inSecond })).rejects.toBeInstanceOf(InquiryQueryError);
  });

  it('gives a manager and an employee neither the list, the panel nor the document', async () => {
    await owner.db.insert(schema.leaveRequestAttachment).values({ tenantId: b.tenantId, leaveRequestId: id.calendarDays!, employmentId: who.Aina!, content: PDF, fileName: 'fictional.pdf', mimeType: 'application/pdf', sizeBytes: PDF.length });
    const sp = { emp: who.Aina!, open: id.calendarDays! };
    const allowed = await page({ ...ctx, grants: [{ role: 'hr_admin', companyId: null }] }, sp);
    expect(allowed).toContain('leave-history-tab');
    expect(allowed).toContain('leave-history-details');
    expect(await download(ctx, id.calendarDays!)).toBe(200);
    for (const [name, session] of [['a manager', await as(['manager'])], ['an employee', await as(['employee'])], ['the employee themselves', await as(['employee'], 'Aina')]] as const) {
      await expect(tab('Aina', { open: id.calendarDays }, session), name).rejects.toBeInstanceOf(InquiryQueryError);
      const sent = await page(session, sp);
      expect(sent, name).toContain('NEXT_REDIRECT');
      for (const part of ['leave-history-tab', 'leave-history-details', 'Fictional Aina']) expect(sent, `${name}: ${part}`).not.toContain(part);
      // The document has its own rule, as before: the employee's own, and nobody else's here.
      expect(await download(session, id.calendarDays!), name).toBe(name === 'the employee themselves' ? 200 : 404);
    }
  });
});
