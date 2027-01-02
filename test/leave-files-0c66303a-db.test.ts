/**
 * Board 0c66303a — the two files HR downloads about leave, against a real database: the leave records and the leave balances.
 *
 * Both used to be downloaded from Employee Leave Inquiry. The rows written here by hand are what those addresses gave for this
 * fixture before the page was removed, so they still say what each file has to hold: which rows, in which columns, with which
 * figures. Every cell is a literal; none is computed from the code that writes it.
 *
 * The files now come from Application History (Export) and from Leave Management (Export Balances). Each question is asked there and at
 * the address it was asked at before, which keeps answering; both have to give the rows written here. What is new is the order of a file
 * of pending leave: the order of that list, longest waiting first.
 *
 * Mocked: the login, the request's cookies, and next-intl's request catalogue (the shipping messages; a missing key throws).
 * Everything else is the production path. All names are invented.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import type { SessionContext } from '../db/client';

const held = vi.hoisted(() => ({ locale: 'en', session: undefined as unknown, companies: undefined as string | undefined }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: (name: string) => (name === 'company_scope' && held.companies ? { name, value: held.companies } : undefined), getAll: () => [], has: () => false }),
}));
vi.mock('../lib/session', async (original) => ({ ...(await original<typeof import('../lib/session')>()),
  getSession: async () => held.session, getBrowserCommandSession: async () => held.session }));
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

import { GET as newBalances } from '../app/admin/leave-config/leave-management/export/route';
import { GET as newRecords } from '../app/leave/application-status/export/route';
import { GET as oldRecords } from '../app/leave/employee-records/export/route';
import { GET as oldBalances } from '../app/leave/employee-balances/export/route';
import { openLeaveYear } from '../core/leave';
import { leaveApplicationStatus } from '../core/leave-application-status';
import { leaveInquirySnapshot } from '../core/leave-inquiry';
import { hireEmployee } from '../core/org';
import * as s from '../db/schema';
import { locales } from '../i18n/config';
import { parseCsv } from '../lib/csv';
import { todayInKualaLumpur } from '../lib/hr-date';
import { applicationRecordsHref, parseApplicationStatusQuery } from '../lib/leave-application-status';
import { parseInquiryQuery } from '../lib/leave-inquiry-query';
import { scopedSession } from '../lib/scope';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, seedEntitlement, type Base } from './harness';

const RETAIL = 'Acme Sdn Bhd', LOGISTICS = 'Beta Logistics Sdn Bhd';
const AS_OF = '2026-12-31';
/** The stored ids: what the files print of them is their first eight characters. */
const id = (start: string) => `${start}-5a6b-4c7d-8e9f-0a1b2c3d4e5f`;
const TRIP = id('a1b2c3d4'), FEVER = id('b2c3d4e5'), REFUSED = id('c3d4e5f6'), ERRAND = id('d4e5f6a7'), GIVEN_BACK = id('e5f6a7b8'), URGENT = id('f6a7b8c9'), MOVING = id('0a7b8c9d');

let b: Base, logisticsId: string, fleetId: string, sickId: string, emergencyId: string;
/** HR of both companies, of the first company only, and somebody who is not HR at all. */
let hrOfBoth: SessionContext, hrOfRetail: SessionContext, manager: SessionContext;
/** HR of the first company only, who works in the second. */
let hrWorksElsewhere: SessionContext;
/** HR of another customer. */
let stranger: SessionContext;

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  hrOfBoth = { ...adminCtx(b), grants: [{ role: 'hr_admin', companyId: null }] };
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
  const [elsewhere] = await owner.db.insert(s.appUser).values({ tenantId: t, workosUserId: 'user_files_elsewhere', personId: chandra.personId }).returning({ id: s.appUser.id });
  await owner.db.insert(s.roleAssignment).values({ tenantId: t, appUserId: elsewhere!.id, companyId: b.companyId, role: 'hr_admin' });
  hrWorksElsewhere = { ...hrOfRetail, userId: elsewhere!.id, personId: chandra.personId };
  const [line] = await owner.db.insert(s.appUser).values({ tenantId: t, workosUserId: 'user_files_manager', personId: ben.personId }).returning({ id: s.appUser.id });
  await owner.db.insert(s.roleAssignment).values({ tenantId: t, appUserId: line!.id, companyId: null, role: 'manager' });
  manager = { ...hrOfBoth, userId: line!.id, personId: ben.personId, roles: ['manager'], grants: [{ role: 'manager', companyId: null }] };
  stranger = { ...adminCtx(await seedBase()), grants: [{ role: 'hr_admin', companyId: null }] };
  // The fixture stands on its own: nothing above left a second request behind.
  expect(await owner.db.select({ id: s.leaveRequest.id }).from(s.leaveRequest).where(eq(s.leaveRequest.tenantId, t))).toHaveLength(7);
}, 240_000);
afterAll(closeAll);

type Get = (req: Request) => Promise<Response>;
/** Asks for a file as `who`, with these companies chosen at the top of the screen. */
async function ask(get: Get, query: string, who: SessionContext = hrOfBoth, companies: string[] = [b.companyId, logisticsId]) {
  held.session = who;
  held.companies = companies.join(',');
  return get(new Request(`http://leave.test/file?${query}`));
}
async function file(get: Get, query: string, who?: SessionContext, companies?: string[]) {
  const res = await ask(get, query, who, companies);
  expect(res.status, query).toBe(200);
  expect(res.headers.get('content-type')).toBe('text/csv; charset=utf-8');
  const [head, ...rows] = parseCsv(await res.text());
  return { head, rows, name: res.headers.get('content-disposition') };
}

/** The cells of an Excel file (a table of HTML), row by row, without the headings. */
const cellsOf = (workbook: string) => [...workbook.matchAll(/<tr>((?:<td[^>]*>[^<]*<\/td>)+)<\/tr>/g)].map(([, row]) => [...row!.matchAll(/<td[^>]*>([^<]*)<\/td>/g)]
  .map(([, cell]) => cell!.replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&')));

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

/** One question, as it was asked at the old address and as Application History asks it, and the rows both have to answer with, latest
 *  application first. */
const RECORD_CASES: readonly { it: string; old: () => string; now: () => string; rows: readonly Row[] }[] = [
  { it: 'nothing chosen', old: () => '', now: () => 'statuses=all', rows: ['errand', 'moving', 'fever', 'urgent', 'givenBack', 'refused', 'trip'] },
  { it: 'one status', old: () => 'status=approved', now: () => 'status=approved', rows: ['errand', 'urgent', 'trip'] },
  { it: 'a department', old: () => `department=${b.deptB}`, now: () => `statuses=all&department=${b.deptB}`, rows: ['errand', 'refused'] },
  { it: 'two leave types', old: () => `type=${sickId}&type=${emergencyId}`, now: () => `statuses=all&type=${sickId}&type=${emergencyId}`, rows: ['fever', 'urgent'] },
  // Leave that touches the range, also where it starts before it or ends after it.
  { it: 'leave dates', old: () => 'from=2026-12-16&to=2026-12-29', now: () => 'statuses=all&from=2026-12-16&to=2026-12-29', rows: ['errand', 'moving', 'givenBack', 'refused'] },
  // The day in Malaysia, not the day in UTC.
  { it: 'the day it was applied for', old: () => 'dateMode=applied&from=2026-12-10&to=2026-12-10', now: () => 'statuses=all&appliedFrom=2026-12-10&appliedTo=2026-12-10', rows: ['fever'] },
  { it: 'a name', old: () => 'q=kumar', now: () => 'statuses=all&q=kumar', rows: ['urgent', 'givenBack'] },
  { it: 'an employee ID', old: () => 'q=a-002', now: () => 'statuses=all&q=a-002', rows: ['errand', 'refused'] },
  { it: 'the reference as the page prints it', old: () => 'q=%23a1b2c3d4', now: () => 'statuses=all&q=%23a1b2c3d4', rows: ['trip'] },
  { it: 'the start of a reference', old: () => 'q=c3d4e5', now: () => 'statuses=all&q=c3d4e5', rows: ['refused'] },
  { it: 'nothing found', old: () => 'q=nobody', now: () => 'statuses=all&q=nobody', rows: [] },
  { it: 'several together', old: () => `status=approved&type=${b.annualLeaveTypeId}&from=2026-12-01`, now: () => `status=approved&type=${b.annualLeaveTypeId}&from=2026-12-01`, rows: ['errand'] },
];

describe('the file of leave records', () => {
  it.each(RECORD_CASES)('$it', async ({ old, now, rows }) => {
    for (const [where, got] of [['Application History', await file(newRecords, now())], ['the address it had before', await file(oldRecords, old())]] as const) {
      expect(got.head, where).toEqual(RECORD_COLUMNS);
      expect(got.rows, where).toEqual(rowsOf(rows));
    }
  });

  it('of one status is in the order of that list: what waits longest first, and decided leave latest first', async () => {
    const day = todayInKualaLumpur();
    for (const [query, rows, name] of [
      ['', ['fever', 'moving'], `leave-records-pending-${day}`], ['status=rejected', ['refused'], `leave-records-rejected-${day}`],
      ['status=cancelled', ['givenBack'], `leave-records-cancelled-${day}`], ['status=approved', ['errand', 'urgent', 'trip'], `leave-records-approved-${day}`],
    ] as const) {
      const got = await file(newRecords, query);
      expect([query, got.rows, got.name]).toEqual([query, rowsOf(rows), `attachment; filename="${name}.csv"`]);
    }
    expect((await ask(newRecords, 'statuses=all')).headers.get('content-disposition')).toBe(`attachment; filename="leave-records-all-statuses-${day}.csv"`);
  });

  it('at its former address still is of one employee, of several statuses at once, and in the order that was chosen', async () => {
    const [ben] = await owner.client<{ id: string }[]>`select employment_id as id from leave_request where id = ${ERRAND}::uuid`;
    for (const [query, rows] of [
      [`emp=${ben!.id}`, ['errand', 'refused']], ['status=rejected&status=cancelled', ['givenBack', 'refused']],
      ['sort=start&dir=asc', ['trip', 'urgent', 'fever', 'refused', 'errand', 'givenBack', 'moving']],
      // The applications of one employee stand together, the latest first.
      ['sort=name&dir=asc', ['fever', 'trip', 'urgent', 'givenBack', 'moving', 'errand', 'refused']],
    ] as const) expect((await file(oldRecords, query)).rows, query).toEqual(rowsOf(rows));
  });

  it('holds what the filters of the page hold, as the page itself asks for it, and not only the page that is open', async () => {
    // The address of the second page of a list, with a panel open: the file is the whole list.
    const query = parseApplicationStatusQuery({ status: 'approved', from: '2026-12-01', size: '50', page: '2', after: ERRAND, request: URGENT });
    for (const [every, rows] of [[false, ['errand', 'urgent']], [true, ['errand', 'moving', 'fever', 'urgent', 'givenBack', 'refused']]] as const) {
      const [path, asked] = applicationRecordsHref(query, { every, format: 'csv' }).split('?');
      expect(path).toBe('/leave/application-status/export');
      expect((await file(newRecords, asked!)).rows).toEqual(rowsOf(rows));
    }
  });

  it('the page finds an application by the start of its reference, with or without the # and in capitals too, from four characters', async () => {
    const found = async (q: string, who: SessionContext = hrOfBoth, companies = [b.companyId, logisticsId]) => {
      const { rows, totals } = await leaveApplicationStatus(who, companies, parseApplicationStatusQuery({ status: 'approved', q }), 'en');
      return [rows.map((row) => row.id), Object.values(totals).reduce((sum, total) => sum + total.count, 0)];
    };
    for (const q of ['#a1b2c3d4', 'a1b2c3d4', '#A1B2', 'a1b2', 'a1b2c3d4-', 'a1b2c3d4-5a', TRIP]) expect(await found(q), q).toEqual([[TRIP], 1]);
    // Three characters are not a reference, and neither is a part from the middle of one.
    for (const q of ['a1b', '#a1b', '5a6b', '0a1b2c3d', 'a1b2-c3d4', `${TRIP}0`]) expect(await found(q), q).toEqual([[], 0]);
    // Somebody of a company HR does not have is not found by the reference either.
    expect(await found('#f6a7b8c9')).toEqual([[URGENT], 1]);
    expect(await found('#f6a7b8c9', hrOfRetail, [b.companyId])).toEqual([[], 0]);
    // An Employee ID, and a name, that read like a reference are found as before, with the application whose reference begins so.
    expect(await found('B-001')).toEqual([[URGENT], 2]);
    const named = async (employeeCode: string, fullName: string) => {
      await owner.client`update employment set employee_code=${employeeCode} where id=(select employment_id from leave_request where id=${ERRAND}::uuid)`;
      await owner.client`update person set full_name=${fullName} where id=(select e.person_id from employment e join leave_request r on r.employment_id=e.id where r.id=${ERRAND}::uuid)`;
    };
    try {
      await named('0042', 'Adeeb Faiz');
      for (const q of ['0042', 'Adeeb']) expect(await found(q), q).toEqual([[ERRAND], 2]);
      await named('a1b2', 'Tan, Ben');
      expect(await found('a1b2')).toEqual([[ERRAND, TRIP], 3]);
    } finally {
      await named('A-002', 'Tan, Ben');
    }
  });

  it('of leave that waits to be cancelled, and for an approver', async () => {
    await owner.db.insert(s.leaveCancellationRequest).values({ tenantId: b.tenantId, leaveRequestId: TRIP, employmentId: (await owner.db.select({ e: s.leaveRequest.employmentId }).from(s.leaveRequest).where(eq(s.leaveRequest.id, TRIP)))[0]!.e, cancelDates: ['2026-11-04'], requestedDays: '1', status: 'pending' });
    try {
      expect((await file(newRecords, 'status=approved&cancelling=1')).rows).toEqual(rowsOf(['trip']));
      // All statuses: what the four boxes count with that choice. It narrows Approved only.
      expect((await file(newRecords, 'status=approved&cancelling=1&statuses=all')).rows).toEqual(rowsOf(['moving', 'fever', 'givenBack', 'refused', 'trip']));
    } finally {
      await owner.db.delete(s.leaveCancellationRequest).where(eq(s.leaveCancellationRequest.leaveRequestId, TRIP));
    }
  });

  it('as Excel has the same cells', async () => {
    for (const [get, query] of [[newRecords, 'statuses=all&format=xlsx'], [oldRecords, 'format=xlsx']] as const) {
      const res = await ask(get, query), text = await res.text();
      expect(res.headers.get('content-type')).toBe('application/vnd.ms-excel; charset=utf-8');
      // In a spreadsheet file the mark before a formula is not needed: the cell is text.
      expect(cellsOf(text)).toEqual(rowsOf(['errand', 'moving', 'fever', 'urgent', 'givenBack', 'refused', 'trip']).map((row) => row.map((cell) => (cell === "'=1+1" ? '=1+1' : cell))));
    }
  });

  it.each([['Application History', newRecords, 'statuses=all'], ['the address it had before', oldRecords, '']] as const)('%s: covers the companies chosen at the top of the screen, and of those only the ones this HR administrator has', async (_, get, query) => {
    expect((await file(get, query, hrOfBoth, [logisticsId])).rows).toEqual(rowsOf(['urgent', 'givenBack']));
    expect((await file(get, query, hrOfRetail)).rows).toEqual(rowsOf(['errand', 'moving', 'fever', 'refused', 'trip']));
    // A choice of a company she does not have is no choice at all: her own.
    expect((await file(get, query, hrOfRetail, [logisticsId])).rows).toEqual(rowsOf(['errand', 'moving', 'fever', 'refused', 'trip']));
    expect((await file(get, query, stranger)).rows).toEqual([]);
  });

  it('a company or a leave type of somebody else is refused, not left out', async () => {
    for (const query of [`company=${logisticsId}`, `company=${b.companyId}&company=${logisticsId}`]) expect((await ask(newRecords, query, hrOfRetail)).status, query).toBe(400);
    expect((await ask(newRecords, `type=${b.annualLeaveTypeId}`, stranger)).status).toBe(400);
  });

  it('is refused for somebody who is not HR, and for filters that cannot be read', async () => {
    for (const get of [newRecords, oldRecords]) expect((await ask(get, '', manager)).status).toBe(403);
    for (const query of ['type=annual', 'from=2026-12-31&to=2026-12-01', 'status=waiting-list', 'format=pdf']) {
      for (const get of [newRecords, oldRecords]) {
        const res = await ask(get, query);
        expect([query, res.status, await res.text()]).toEqual([query, 400, expect.stringMatching(/\S/)]);
      }
    }
    expect((await ask(newRecords, 'statuses=some')).status).toBe(400);
  });

  it('is written in every language', async () => {
    try {
      for (const locale of locales) {
        held.locale = locale;
        const got = await file(newRecords, 'statuses=all');
        expect([got.head!.length, got.rows.length], locale).toEqual([14, 7]);
        expect(await file(oldRecords, ''), locale).toMatchObject({ head: got.head, rows: got.rows });
      }
    } finally {
      held.locale = 'en';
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

describe.each([['Leave Management', newBalances], ['the address it had before', oldBalances]] as const)('the file of leave balances: %s', (_, get) => {
  it.each(BALANCE_CASES)('$it', async ({ query, rows }) => {
    const got = await file(get, `asOf=${AS_OF}&${query()}`);
    expect(got.head).toEqual(BALANCE_COLUMNS);
    expect(got.rows).toEqual(rows());
    expect(got.name).toBe(`attachment; filename="leave-balances-all-employees-${AS_OF}.csv"`);
  });

  it('is as at the date that was chosen', async () => {
    // On 1 November the trip of the 2nd had not been taken, and nobody waited for a decision.
    const { rows } = await file(get, `asOf=2026-11-01&type=${b.annualLeaveTypeId}&department=${b.deptA}`);
    const taken = BALANCE_COLUMNS.indexOf('Taken'), balance = BALANCE_COLUMNS.indexOf('Balance'), date = BALANCE_COLUMNS.indexOf('Date');
    expect(rows.map((row) => [row[1], row[taken], row[balance], row[date]])).toEqual([['Aisyah Binti Omar', '0.00', '17.50', '2026-11-01']]);
    // Without a date it is today's.
    expect((await ask(get, `type=${sickId}`)).headers.get('content-disposition')).toBe(`attachment; filename="leave-balances-all-employees-${todayInKualaLumpur()}.csv"`);
  });

  it('covers the companies chosen at the top of the screen, and of those only the ones this HR administrator has', async () => {
    expect((await file(get, `asOf=${AS_OF}`, hrOfBoth, [logisticsId])).rows).toEqual(all('chandra'));
    expect((await file(get, `asOf=${AS_OF}`, hrOfRetail)).rows).toEqual([...all('devi'), ...all('aisyah'), ...all('ben')]);
    expect((await file(get, `asOf=${AS_OF}`, hrOfRetail, [logisticsId])).rows).toEqual([...all('devi'), ...all('aisyah'), ...all('ben')]);
    expect((await file(get, `asOf=${AS_OF}`, stranger)).rows).toEqual([]);
  });

  it('as Excel has the same cells', async () => {
    const res = await ask(get, `asOf=${AS_OF}&format=xlsx`);
    expect(res.headers.get('content-disposition')).toBe(`attachment; filename="leave-balances-all-employees-${AS_OF}.xls"`);
    expect(cellsOf(await res.text())).toEqual([...all('devi'), ...all('aisyah'), ...all('ben'), ...all('chandra')]);
  });

  it('is refused for somebody who is not HR, and for filters that cannot be read', async () => {
    expect((await ask(get, '', manager)).status).toBe(403);
    for (const query of ['type=annual', 'asOf=31-12-2026', 'format=pdf']) {
      const res = await ask(get, query);
      expect([query, res.status, await res.text()]).toEqual([query, 400, expect.stringMatching(/\S/)]);
    }
  });
});

describe('HR of one company who only works in another', () => {
  const RECORDS = ['errand', 'moving', 'fever', 'refused', 'trip'] as const, WHO = ['devi', 'aisyah', 'ben'] as const;
  /** The companies the former addresses read until 0c66303a: those of the login, the one it works in included. What they then gave is the
   *  employees of the companies the reader admits among them. */
  const before = async (chosen: string[]) => {
    held.session = hrWorksElsewhere;
    held.companies = chosen.join(',');
    const { s: session, scopeIds } = await scopedSession();
    return { asked: [...scopeIds].sort(), read: await leaveInquirySnapshot(session, scopeIds, parseInquiryQuery({}, 'records'), async (_, inquiry) => inquiry.companyIds) };
  };

  it.each([['both companies', () => [b.companyId, logisticsId]], ['nothing', () => []], ['the company they are HR of', () => [b.companyId]]] as const)('gets the rows they always got, with %s chosen at the top of the screen', async (_, chosen) => {
    const companies = [...chosen()];
    expect(await before(companies)).toEqual({ asked: companies.length === 1 ? [b.companyId] : [b.companyId, logisticsId].sort(), read: [b.companyId] });
    for (const [get, query] of [[oldRecords, ''], [newRecords, 'statuses=all']] as const) expect((await file(get, query, hrWorksElsewhere, companies)).rows, query).toEqual(rowsOf(RECORDS));
    for (const get of [oldBalances, newBalances]) expect((await file(get, `asOf=${AS_OF}`, hrWorksElsewhere, companies)).rows).toEqual(WHO.flatMap(all));
  });

  it('with only the company they work in chosen: the rows of their own company, as on every HR page, where the former addresses gave none', async () => {
    expect(await before([logisticsId])).toEqual({ asked: [logisticsId], read: [] });
    for (const [get, query] of [[oldRecords, ''], [newRecords, 'statuses=all']] as const) expect((await file(get, query, hrWorksElsewhere, [logisticsId])).rows, query).toEqual(rowsOf(RECORDS));
    for (const get of [oldBalances, newBalances]) expect((await file(get, `asOf=${AS_OF}`, hrWorksElsewhere, [logisticsId])).rows).toEqual(WHO.flatMap(all));
  });
});

describe('a file of more than 10,000 requests', () => {
  it('is refused whole with the reason, and with one request less it is given whole', async () => {
    await owner.client`insert into leave_request(tenant_id,employment_id,leave_type_id,start_date,end_date,days,status,reason,created_at)
      select r.tenant_id,r.employment_id,r.leave_type_id,date '2025-03-03',date '2025-03-03',1,'rejected','Fictional',timestamptz '2025-02-01 09:00+08'+g*interval '1 second'
      from leave_request r cross join generate_series(1,9994) g where r.id=${TRIP}::uuid`;
    expect((await owner.db.select({ n: sql<number>`count(*)::int` }).from(s.leaveRequest).where(eq(s.leaveRequest.tenantId, b.tenantId)))[0]!.n).toBe(10_001);
    for (const [get, query] of [[newRecords, 'statuses=all'], [oldRecords, '']] as const) {
      const res = await ask(get, query);
      expect([res.status, await res.text()]).toEqual([400, 'Export exceeds 10,000 rows. Narrow the filters and try again.']);
    }
    await owner.client`delete from leave_request where id in (select id from leave_request where reason='Fictional' limit 1)`;
    const files = [];
    for (const [get, query] of [[newRecords, 'statuses=all'], [oldRecords, '']] as const) {
      const { rows } = await file(get, query);
      expect([rows.length, rows.slice(0, 7)]).toEqual([10_000, rowsOf(['errand', 'moving', 'fever', 'urgent', 'givenBack', 'refused', 'trip'])]);
      files.push(rows);
    }
    expect(files[1], 'row by row, also where one step of 2,000 rows ends and the next begins').toEqual(files[0]);
  }, 120_000);
});
