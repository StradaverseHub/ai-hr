/**
 * Board 0c66303a — the two files HR downloads about leave, against a real database: the leave records and the leave balances.
 *
 * Both used to be downloaded from Employee Leave Inquiry. The rows written here by hand are what those addresses gave for this
 * fixture before the page was removed, so they still say what each file has to hold: which rows, in which columns, with which
 * figures. Every cell is a literal; none is computed from the code that writes it.
 *
 * Mocked: who is asking and for which companies, and next-intl's request catalogue (the shipping messages; a missing key
 * throws). Everything else is the production path. All names are invented.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import type { SessionContext } from '../db/client';

const held = vi.hoisted(() => ({ locale: 'en', scope: undefined as unknown }));
vi.mock('@/lib/scope', () => ({ scopedSession: async () => held.scope }));
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl');
  const { messagesForLocale } = await import('../i18n/catalogs');
  return {
    getLocale: async () => held.locale,
    getTranslations: async (arg?: string | { namespace?: string }) => createTranslator({
      locale: held.locale, messages: await messagesForLocale(held.locale as never), namespace: (typeof arg === 'string' ? arg : arg?.namespace) as never,
      onError: (e: Error) => { throw e; } }),
  };
});

import { GET as oldRecords } from '../app/leave/employee-records/export/route';
import { GET as oldBalances } from '../app/leave/employee-balances/export/route';
import { openLeaveYear } from '../core/leave';
import { hireEmployee } from '../core/org';
import * as s from '../db/schema';
import { parseCsv } from '../lib/csv';
import { todayInKualaLumpur } from '../lib/hr-date';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, seedEntitlement, type Base } from './harness';

const RETAIL = 'Acme Sdn Bhd', LOGISTICS = 'Beta Logistics Sdn Bhd';
const AS_OF = '2026-12-31';
/** The stored ids: what the files print of them is their first eight characters. */
const id = (start: string) => `${start}-5a6b-4c7d-8e9f-0a1b2c3d4e5f`;
const TRIP = id('a1b2c3d4'), FEVER = id('b2c3d4e5'), REFUSED = id('c3d4e5f6'), ERRAND = id('d4e5f6a7'), GIVEN_BACK = id('e5f6a7b8'), URGENT = id('f6a7b8c9'), MOVING = id('0a7b8c9d');

let b: Base, logisticsId: string, fleetId: string, sickId: string, emergencyId: string;
/** HR of both companies, of the first company only, and somebody who is not HR at all. */
let hrOfBoth: SessionContext, hrOfRetail: SessionContext, manager: SessionContext;

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  hrOfBoth = adminCtx(b);
  const t = b.tenantId;
  [{ id: logisticsId }] = await owner.db.insert(s.company).values({ tenantId: t, legalName: LOGISTICS }).returning({ id: s.company.id });
  [{ id: fleetId }] = await owner.db.insert(s.department).values({ tenantId: t, companyId: logisticsId, name: 'Fleet' }).returning({ id: s.department.id });
  [{ id: sickId }] = await owner.db.insert(s.leaveType).values({ tenantId: t, code: 'SICK', name: 'Sick Leave' }).returning({ id: s.leaveType.id });
  // Emergency Leave is taken from the days of Annual Leave.
  [{ id: emergencyId }] = await owner.db.insert(s.leaveType).values({ tenantId: t, code: 'EMERGENCY', name: 'Emergency Leave', balanceSourceTypeId: b.annualLeaveTypeId }).returning({ id: s.leaveType.id });

  const hire = (name: string, employeeCode: string, companyId: string, departmentId: string) => hireEmployee(hrOfBoth, {
    person: { fullName: name, primaryEmail: `${employeeCode.toLowerCase()}@files.test` }, employeeCode, companyId, departmentId, employmentType: 'full_time', hiredOn: '2024-01-01' });
  const aisyah = await hire('Aisyah Binti Omar', 'A-001', b.companyId, b.deptA);
  const ben = await hire('Tan, Ben', 'A-002', b.companyId, b.deptB);
  const chandra = await hire('Chandra Kumar', 'B-001', logisticsId, fleetId);
  const devi = await hire('Devi Nair', 'A-099', b.companyId, b.deptA);
  await seedEntitlement(hrOfBoth, { leaveTypeId: b.annualLeaveTypeId, annualDays: 16, name: 'Annual 16' });
  await seedEntitlement(hrOfBoth, { leaveTypeId: sickId, annualDays: 22, name: 'Sick 22' });
  await openLeaveYear(hrOfBoth, { year: 2026 });
  // Devi has no employee ID and, since her posting ended, no department.
  await owner.db.update(s.employment).set({ employeeCode: null }).where(eq(s.employment.id, devi.employmentId));
  await owner.db.update(s.assignment).set({ validTo: '2026-11-30' }).where(eq(s.assignment.employmentId, devi.employmentId));

  const annual = b.annualLeaveTypeId;
  await owner.db.insert(s.leaveRequest).values([
    // Applied 20-Oct 09:00, approved 22-Oct 01:30 in Malaysia, which is still the 21st in UTC.
    { id: TRIP, tenantId: t, employmentId: aisyah.employmentId, leaveTypeId: annual, startDate: '2026-11-02', endDate: '2026-11-04', days: '3.00', status: 'approved', reason: 'Family trip, "Penang"', createdAt: new Date('2026-10-20T01:00:00Z'), decidedAt: new Date('2026-10-21T17:30:00Z') },
    // Applied 10-Dec 00:30 in Malaysia, still the 9th in UTC. With a medical certificate.
    { id: FEVER, tenantId: t, employmentId: aisyah.employmentId, leaveTypeId: sickId, startDate: '2026-12-10', endDate: '2026-12-10', days: '0.50', durationType: 'half_day_am', status: 'pending', reason: 'Fever', createdAt: new Date('2026-12-09T16:30:00Z') },
    { id: REFUSED, tenantId: t, employmentId: ben.employmentId, leaveTypeId: annual, startDate: '2026-12-15', endDate: '2026-12-16', days: '1.50', halfDayEdge: 'first', status: 'rejected', reason: '=1+1', createdAt: new Date('2026-12-01T02:00:00Z'), decidedAt: new Date('2026-12-02T03:00:00Z') },
    { id: ERRAND, tenantId: t, employmentId: ben.employmentId, leaveTypeId: annual, startDate: '2026-12-21', endDate: '2026-12-21', days: '0.25', durationType: 'hourly', hours: '2.00', status: 'approved', createdAt: new Date('2026-12-11T02:00:00Z'), decidedAt: new Date('2026-12-12T02:00:00Z') },
    { id: GIVEN_BACK, tenantId: t, employmentId: chandra.employmentId, leaveTypeId: annual, startDate: '2026-12-28', endDate: '2027-01-02', days: '5.00', status: 'cancelled', reason: 'Year end', createdAt: new Date('2026-12-05T02:00:00Z'), decidedAt: new Date('2026-12-06T02:00:00Z') },
    { id: URGENT, tenantId: t, employmentId: chandra.employmentId, leaveTypeId: emergencyId, startDate: '2026-12-07', endDate: '2026-12-07', days: '1.00', status: 'approved', reason: 'Burst pipe', createdAt: new Date('2026-12-07T01:00:00Z'), decidedAt: new Date('2026-12-07T05:00:00Z') },
    // Applied in the same instant as the errand: the larger id is listed first.
    { id: MOVING, tenantId: t, employmentId: devi.employmentId, leaveTypeId: annual, startDate: '2026-12-29', endDate: '2026-12-30', days: '1.00', halfDayEdge: 'both', status: 'pending', reason: 'Moving house', createdAt: new Date('2026-12-11T02:00:00Z') },
  ]);
  await owner.db.insert(s.leaveRequestAttachment).values({ tenantId: t, leaveRequestId: FEVER, employmentId: aisyah.employmentId, content: Buffer.from('%PDF-1.4'), fileName: 'certificate.pdf', mimeType: 'application/pdf', sizeBytes: 8 });
  await owner.db.insert(s.leaveLedger).values([
    { tenantId: t, employmentId: aisyah.employmentId, leaveTypeId: annual, entryType: 'adjustment', days: '1.50', effectiveOn: '2026-03-02', reason: 'Long service' },
    { tenantId: t, employmentId: aisyah.employmentId, leaveTypeId: annual, entryType: 'debit', days: '-3.00', effectiveOn: '2026-11-02', sourceRequestId: TRIP },
    { tenantId: t, employmentId: ben.employmentId, leaveTypeId: annual, entryType: 'debit', days: '-0.25', effectiveOn: '2026-12-21', sourceRequestId: ERRAND },
    { tenantId: t, employmentId: chandra.employmentId, leaveTypeId: annual, entryType: 'debit', days: '-1.00', effectiveOn: '2026-12-07', sourceRequestId: URGENT },
  ]);

  const [retailHr] = await owner.db.insert(s.appUser).values({ tenantId: t, workosUserId: 'user_files_retail' }).returning({ id: s.appUser.id });
  await owner.db.insert(s.roleAssignment).values({ tenantId: t, appUserId: retailHr!.id, companyId: b.companyId, role: 'hr_admin' });
  hrOfRetail = { ...hrOfBoth, userId: retailHr!.id, roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId: b.companyId }] };
  const [line] = await owner.db.insert(s.appUser).values({ tenantId: t, workosUserId: 'user_files_manager', personId: ben.personId }).returning({ id: s.appUser.id });
  await owner.db.insert(s.roleAssignment).values({ tenantId: t, appUserId: line!.id, companyId: null, role: 'manager' });
  manager = { ...hrOfBoth, userId: line!.id, personId: ben.personId, roles: ['manager'] };
  // The fixture stands on its own: nothing above left a second request behind.
  expect(await owner.db.select({ id: s.leaveRequest.id }).from(s.leaveRequest).where(eq(s.leaveRequest.tenantId, t))).toHaveLength(7);
}, 240_000);
afterAll(closeAll);

type Get = (req: Request) => Promise<Response>;
/** Asks for a file as `who`, with these companies chosen at the top of the screen. */
async function ask(get: Get, query: string, who: SessionContext = hrOfBoth, companies: string[] = [b.companyId, logisticsId]) {
  held.scope = { s: who, scopeIds: companies, allowedCount: companies.length };
  return get(new Request(`http://leave.test/file?${query}`));
}
async function file(get: Get, query: string, who?: SessionContext, companies?: string[]) {
  const res = await ask(get, query, who, companies);
  expect(res.status, query).toBe(200);
  expect(res.headers.get('content-type')).toBe('text/csv; charset=utf-8');
  const [head, ...rows] = parseCsv(await res.text());
  return { head, rows, name: res.headers.get('content-disposition') };
}

const RECORD_COLUMNS = ['Employee ID', 'Reference', 'Employee', 'Company', 'Department', 'Start date', 'End date', 'Days', 'Leave Code', 'Status', 'Reason', 'Attachment', 'Applied', 'Final Approval Date'];
/** One row for each request, as the file prints it. */
const ROW = {
  trip: ['A-001', '#a1b2c3d4', 'Aisyah Binti Omar', RETAIL, 'Finance', '2026-11-02', '2026-11-04', '3.00', 'ANNUAL', 'Approved', 'Family trip, "Penang"', '', '2026-10-20', '2026-10-22'],
  fever: ['A-001', '#b2c3d4e5', 'Aisyah Binti Omar', RETAIL, 'Finance', '2026-12-10', '2026-12-10', '0.50 First Half', 'SICK', 'Pending', 'Fever', 'Yes', '2026-12-10', ''],
  // A reason that reads like a formula is marked, so that a spreadsheet prints it and does not run it.
  refused: ['A-002', '#c3d4e5f6', 'Tan, Ben', RETAIL, 'Operations', '2026-12-15', '2026-12-16', '1.50 Start: Second Half (PM)', 'ANNUAL', 'Rejected', "'=1+1", '', '2026-12-01', '2026-12-02'],
  errand: ['A-002', '#d4e5f6a7', 'Tan, Ben', RETAIL, 'Operations', '2026-12-21', '2026-12-21', '0.25 2h', 'ANNUAL', 'Approved', '', '', '2026-12-11', '2026-12-12'],
  givenBack: ['B-001', '#e5f6a7b8', 'Chandra Kumar', LOGISTICS, 'Fleet', '2026-12-28', '2027-01-02', '5.00', 'ANNUAL', 'Cancelled', 'Year end', '', '2026-12-05', '2026-12-06'],
  urgent: ['B-001', '#f6a7b8c9', 'Chandra Kumar', LOGISTICS, 'Fleet', '2026-12-07', '2026-12-07', '1.00', 'EMERGENCY', 'Approved', 'Burst pipe', '', '2026-12-07', '2026-12-07'],
  moving: ['', '#0a7b8c9d', 'Devi Nair', RETAIL, '', '2026-12-29', '2026-12-30', '1.00 Start: Second Half (PM) · End: First Half (AM)', 'ANNUAL', 'Pending', 'Moving house', '', '2026-12-11', ''],
};
type Row = keyof typeof ROW;
const rowsOf = (names: readonly Row[]) => names.map((name) => ROW[name]);

/** The same question at the old address, and the rows it has to answer with, latest application first. */
const RECORD_CASES: readonly { it: string; old: () => string; rows: readonly Row[] }[] = [
  { it: 'nothing chosen', old: () => '', rows: ['errand', 'moving', 'fever', 'urgent', 'givenBack', 'refused', 'trip'] },
  { it: 'one status', old: () => 'status=approved', rows: ['errand', 'urgent', 'trip'] },
  { it: 'a department', old: () => `department=${b.deptB}`, rows: ['errand', 'refused'] },
  { it: 'two leave types', old: () => `type=${sickId}&type=${emergencyId}`, rows: ['fever', 'urgent'] },
  // Leave that touches the range, also where it starts before it or ends after it.
  { it: 'leave dates', old: () => 'from=2026-12-16&to=2026-12-29', rows: ['errand', 'moving', 'givenBack', 'refused'] },
  // The day in Malaysia, not the day in UTC.
  { it: 'the day it was applied for', old: () => 'dateMode=applied&from=2026-12-10&to=2026-12-10', rows: ['fever'] },
  { it: 'a name', old: () => 'q=kumar', rows: ['urgent', 'givenBack'] },
  { it: 'an employee ID', old: () => 'q=a-002', rows: ['errand', 'refused'] },
  { it: 'the reference as the page prints it', old: () => 'q=%23a1b2c3d4', rows: ['trip'] },
  { it: 'the start of a reference', old: () => 'q=c3d4e5', rows: ['refused'] },
  { it: 'nothing found', old: () => 'q=nobody', rows: [] },
  { it: 'several together', old: () => `status=approved&type=${b.annualLeaveTypeId}&from=2026-12-01`, rows: ['errand'] },
];

describe('the file of leave records', () => {
  it.each(RECORD_CASES)('$it', async ({ old, rows }) => {
    const { head, rows: got } = await file(oldRecords, old());
    expect(head).toEqual(RECORD_COLUMNS);
    expect(got).toEqual(rowsOf(rows));
  });

  it('covers the companies chosen at the top of the screen, and of those only the ones this HR administrator has', async () => {
    expect((await file(oldRecords, '', hrOfBoth, [logisticsId])).rows).toEqual(rowsOf(['urgent', 'givenBack']));
    expect((await file(oldRecords, '', hrOfRetail)).rows).toEqual(rowsOf(['errand', 'moving', 'fever', 'refused', 'trip']));
  });

  it('is refused for somebody who is not HR, and for filters that cannot be read', async () => {
    expect((await ask(oldRecords, '', manager)).status).toBe(403);
    for (const query of ['type=annual', 'from=2026-12-31&to=2026-12-01', 'status=waiting-list', 'format=pdf']) {
      const res = await ask(oldRecords, query);
      expect([query, res.status, await res.text()]).toEqual([query, 400, expect.stringMatching(/\S/)]);
    }
  });
});

const BALANCE_COLUMNS = ['Employee ID', 'Employee', 'Company', 'Department', 'Leave Code', 'Type', 'Entitlement Year', 'Entitlement', 'Earned to Date', 'Brought Forward', 'Taken', 'Pending Approval', 'Adjustment',
  'Share', 'Share Source', 'Pending Share', 'Pending Share Source', 'Overutilized', 'Forfeited BF', 'Balance', 'Available Balance', 'Entitlement Status', 'Date'];
const PERSON = { devi: ['', 'Devi Nair', RETAIL, ''], aisyah: ['A-001', 'Aisyah Binti Omar', RETAIL, 'Finance'], ben: ['A-002', 'Tan, Ben', RETAIL, 'Operations'], chandra: ['B-001', 'Chandra Kumar', LOGISTICS, 'Fleet'] };
type Who = keyof typeof PERSON;
const POOLED = 'No entitlement of its own — draws on the Annual Leave pool';
/** Annual Leave: 16 days granted for 2026. `share` is what Emergency Leave took from them. */
const annual = (who: Who, f: { taken?: string; pending?: string; adjustment?: string; share?: string; from?: string; balance: string; available: string }) =>
  [...PERSON[who], 'ANNUAL', 'Annual Leave', '2026', '16.00', '16.00', '0.00', f.taken ?? '0.00', f.pending ?? '0.00', f.adjustment ?? '0.00', f.share ?? '0.00', f.from ?? '', '0.00', '', '0.00', '0.00', f.balance, f.available, 'Generated', AS_OF];
/** Emergency Leave holds nothing of its own; what can still be taken is what Annual Leave has left. */
const emergency = (who: Who, f: { adjustment?: string; share?: string; available: string }) =>
  [...PERSON[who], 'EMERGENCY', 'Emergency Leave', '2026', '0.00', '0.00', '0.00', '0.00', '0.00', f.adjustment ?? '0.00', f.share ?? '0.00', 'Annual Leave', '0.00', 'Annual Leave', '0.00', '0.00', '0.00', f.available, POOLED, AS_OF];
const sick = (who: Who, f: { pending?: string; available: string }) =>
  [...PERSON[who], 'SICK', 'Sick Leave', '2026', '22.00', '22.00', '0.00', '0.00', f.pending ?? '0.00', '0.00', '0.00', '', '0.00', '', '0.00', '0.00', '22.00', f.available, 'Generated', AS_OF];
const BALANCES: Record<Who, { annual: string[]; emergency: string[]; sick: string[] }> = {
  // 16 granted, one day waiting for a decision.
  devi: { annual: annual('devi', { pending: '1.00', balance: '16.00', available: '15.00' }), emergency: emergency('devi', { available: '15.00' }), sick: sick('devi', { available: '22.00' }) },
  // 16 granted + 1.5 added - 3 taken; half a day of sick leave waits.
  aisyah: { annual: annual('aisyah', { taken: '3.00', adjustment: '1.50', balance: '14.50', available: '14.50' }), emergency: emergency('aisyah', { adjustment: '1.50', available: '14.50' }), sick: sick('aisyah', { pending: '0.50', available: '21.50' }) },
  // 16 granted - 2 hours of an eight-hour day.
  ben: { annual: annual('ben', { taken: '0.25', balance: '15.75', available: '15.75' }), emergency: emergency('ben', { available: '15.75' }), sick: sick('ben', { available: '22.00' }) },
  // 16 granted - one day taken as Emergency Leave.
  chandra: { annual: annual('chandra', { share: '1.00', from: 'EMERGENCY 1.00', balance: '15.00', available: '15.00' }), emergency: emergency('chandra', { share: '1.00', available: '15.00' }), sick: sick('chandra', { available: '22.00' }) },
};
const all = (who: Who) => [BALANCES[who].annual, BALANCES[who].emergency, BALANCES[who].sick];

const BALANCE_CASES: readonly { it: string; query: () => string; rows: () => string[][] }[] = [
  { it: 'every employee and leave type', query: () => '', rows: () => [...all('devi'), ...all('aisyah'), ...all('ben'), ...all('chandra')] },
  { it: 'two departments', query: () => `department=${b.deptB}&department=${fleetId}`, rows: () => [...all('ben'), ...all('chandra')] },
  { it: 'one leave type', query: () => `type=${b.annualLeaveTypeId}`, rows: () => [BALANCES.devi.annual, BALANCES.aisyah.annual, BALANCES.ben.annual, BALANCES.chandra.annual] },
  { it: 'a department and two leave types', query: () => `department=${b.deptA}&type=${sickId}&type=${emergencyId}`, rows: () => [BALANCES.aisyah.emergency, BALANCES.aisyah.sick] },
];

describe('the file of leave balances', () => {
  it.each(BALANCE_CASES)('$it', async ({ query, rows }) => {
    const got = await file(oldBalances, `asOf=${AS_OF}&${query()}`);
    expect(got.head).toEqual(BALANCE_COLUMNS);
    expect(got.rows).toEqual(rows());
    expect(got.name).toBe(`attachment; filename="leave-balances-all-employees-${AS_OF}.csv"`);
  });

  it('is as at the date that was chosen', async () => {
    // On 1 November the trip of the 2nd had not been taken, and nobody waited for a decision.
    const { rows } = await file(oldBalances, `asOf=2026-11-01&type=${b.annualLeaveTypeId}&department=${b.deptA}`);
    const taken = BALANCE_COLUMNS.indexOf('Taken'), balance = BALANCE_COLUMNS.indexOf('Balance'), date = BALANCE_COLUMNS.indexOf('Date');
    expect(rows.map((row) => [row[1], row[taken], row[balance], row[date]])).toEqual([['Aisyah Binti Omar', '0.00', '17.50', '2026-11-01']]);
    // Without a date it is today's.
    expect((await ask(oldBalances, `type=${sickId}`)).headers.get('content-disposition')).toBe(`attachment; filename="leave-balances-all-employees-${todayInKualaLumpur()}.csv"`);
  });

  it('covers the companies chosen at the top of the screen, and of those only the ones this HR administrator has', async () => {
    expect((await file(oldBalances, `asOf=${AS_OF}`, hrOfBoth, [logisticsId])).rows).toEqual(all('chandra'));
    expect((await file(oldBalances, `asOf=${AS_OF}`, hrOfRetail)).rows).toEqual([...all('devi'), ...all('aisyah'), ...all('ben')]);
  });

  it('is refused for somebody who is not HR, and for filters that cannot be read', async () => {
    expect((await ask(oldBalances, '', manager)).status).toBe(403);
    for (const query of ['type=annual', 'asOf=31-12-2026', 'format=pdf']) {
      const res = await ask(oldBalances, query);
      expect([query, res.status, await res.text()]).toEqual([query, 400, expect.stringMatching(/\S/)]);
    }
  });
});
