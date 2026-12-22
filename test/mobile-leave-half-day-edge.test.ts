/**
 * b19e17cd stage 1 — the optional `halfDayEdge` on the mobile leave command, through the real v1 preview and
 * leave-requests route handlers, core and RLS. Only bearer session resolution is injected (as
 * test/mobile-native-journeys.test.ts does). Without the field a phone gets exactly what it got before.
 *
 * The route handlers judge against the real HR day, so the fixture week is derived through the HR date owner: a
 * Monday–Friday week of today's leave year (the first whole one after today, else the year's first whole one;
 * these fixtures set no backdating limit). Its five weekdays charge 5; a half day on either end charges 4.5, on both 4.
 */
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { hireEmployee } from '../core/org';
import { setAttendancePolicy } from '../core/attendance';
import { previewLeaveDeduction } from '../core/leave';
import { AuthRequiredError } from '../lib/auth-errors';
import { todayInKualaLumpur } from '../lib/hr-date';
import { addCalendarDays, isoWeekdayOf } from '../lib/hr-date-calendar';
import { adminCtx, closeAll, createAppUser, harnessSnapshot, migrateTestDb, owner, resetDb, seedBase, seedEntitlement, type Base } from './harness';

let caller: SessionContext;
vi.mock('../lib/session', async (original) => ({
  ...(await original<typeof import('../lib/session')>()),
  getMobileSession: async () => {
    if (!caller) throw new AuthRequiredError('no caller');
    return caller;
  },
}));
const leave = await import('../app/api/mobile/v1/leave-requests/route');
const preview = await import('../app/api/mobile/v1/leave-preview/route');

let base: Base;
const today = todayInKualaLumpur();
const year = today.slice(0, 4);

/** Monday of a whole Monday–Friday week inside today's leave year: the first after today, else the year's first. */
function fixtureMonday(): string {
  const mondayOnOrAfter = (day: string) => {
    let d = day;
    while (isoWeekdayOf(d) !== 1) d = addCalendarDays(d, 1);
    return d;
  };
  const next = mondayOnOrAfter(addCalendarDays(today, 1));
  if (addCalendarDays(next, 4).slice(0, 4) === year) return next;
  return mondayOnOrAfter(`${year}-01-01`);
}
const MON = fixtureMonday();
const FRI = addCalendarDays(MON, 4);

async function hire(name: string) {
  const e = await hireEmployee(adminCtx(base), {
    person: { fullName: name, primaryEmail: randomUUID() + '@edge.test' },
    companyId: base.companyId,
    departmentId: base.deptA,
    employmentType: 'full_time',
    hiredOn: `${Number(year) - 1}-01-01`,
  });
  const userId = await createAppUser(base.tenantId, e.personId, 'employee');
  const ctx: SessionContext = { tenantId: base.tenantId, userId, personId: e.personId, roles: ['employee'], grants: [{ role: 'employee', companyId: base.companyId }], entitlements: harnessSnapshot(base.tenantId) };
  await seedEntitlement(adminCtx(base), { leaveTypeId: base.annualLeaveTypeId, annualDays: 30, validFrom: `${year}-01-01` });
  await owner.db.insert(schema.leaveLedger).values({ tenantId: base.tenantId, employmentId: e.employmentId, leaveTypeId: base.annualLeaveTypeId, entryType: 'accrual', days: '30', effectiveOn: `${year}-01-01` });
  return { ...e, ctx };
}
const command = (extra: Record<string, unknown> = {}) => ({
  requestId: randomUUID(),
  leaveTypeId: base.annualLeaveTypeId,
  startDate: MON,
  endDate: FRI,
  durationType: 'full_day',
  reason: 'Fictional family trip',
  ...extra,
});
async function previewOf(body: unknown) {
  const r = await preview.POST(new Request('https://hr.example.com/api/mobile/v1/leave-preview', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
  return { status: r.status, body: await r.json() };
}
async function submit(body: unknown) {
  const form = new FormData();
  form.set('command', JSON.stringify(body));
  const r = await leave.POST(new Request('https://hr.example.com/api/mobile/v1/leave-requests', { method: 'POST', body: form }));
  return { status: r.status, body: await r.json() };
}

beforeAll(migrateTestDb);
beforeEach(async () => {
  await resetDb();
  base = await seedBase();
  await setAttendancePolicy(adminCtx(base), { companyId: base.companyId, workStart: '09:00', workEnd: '18:00', breakMinutes: 60, lateAfter: '09:15', halfDayBefore: '13:00', workingDays: [1, 2, 3, 4, 5] });
  await owner.db.update(schema.leaveType).set({ counting: 'working_days', durations: ['full_day', 'half_day_am', 'half_day_pm'] }).where(eq(schema.leaveType.id, base.annualLeaveTypeId));
});
afterAll(closeAll);

describe('mobile v1 leave command: optional halfDayEdge', () => {
  it('without the field: preview 5, accepted 5, no half day recorded', async () => {
    const a = await hire('Phone Without');
    caller = a.ctx;
    expect((await previewOf(command())).body.days).toBe(5);
    const accepted = await submit(command());
    expect(accepted.body).toMatchObject({ outcome: 'accepted', days: 5 });
    const [row] = await owner.db.select({ edge: schema.leaveRequest.halfDayEdge, days: schema.leaveRequest.days }).from(schema.leaveRequest).where(eq(schema.leaveRequest.id, accepted.body.id));
    expect(row).toEqual({ edge: null, days: '5.00' });
  });

  it('with first or last: preview 4.5 and accepted 4.5 with the half day recorded', async () => {
    const a = await hire('Phone With');
    caller = a.ctx;
    expect((await previewOf(command({ halfDayEdge: 'last' }))).body.days).toBe(4.5);
    const accepted = await submit(command({ halfDayEdge: 'last' }));
    expect(accepted.body).toMatchObject({ outcome: 'accepted', days: 4.5 });
    const [row] = await owner.db.select({ edge: schema.leaveRequest.halfDayEdge, days: schema.leaveRequest.days }).from(schema.leaveRequest).where(eq(schema.leaveRequest.id, accepted.body.id));
    expect(row).toEqual({ edge: 'last', days: '4.50' });
  });

  it('with both: preview 4 and accepted 4, the same days the web forms count, with both half days recorded', async () => {
    const a = await hire('Phone Both');
    caller = a.ctx;
    expect((await previewOf(command({ halfDayEdge: 'both' }))).body.days).toBe(4);
    const accepted = await submit(command({ halfDayEdge: 'both' }));
    expect(accepted.body).toMatchObject({ outcome: 'accepted', days: 4 });
    const [row] = await owner.db.select({ edge: schema.leaveRequest.halfDayEdge, days: schema.leaveRequest.days }).from(schema.leaveRequest).where(eq(schema.leaveRequest.id, accepted.body.id));
    expect(row).toEqual({ edge: 'both', days: '4.00' });
    const web = await previewLeaveDeduction(a.ctx, { employmentId: a.employmentId, leaveTypeId: base.annualLeaveTypeId, startDate: MON, endDate: FRI, halfDayEdge: 'both', today });
    expect(web.days).toBe(4);
  });

  it('an unknown value is a bad request; a refused half day comes back as leave_refused with nothing recorded', async () => {
    const a = await hire('Phone Refused');
    caller = a.ctx;
    expect((await previewOf(command({ halfDayEdge: 'middle' }))).status).toBe(400);
    expect((await submit(command({ halfDayEdge: 'middle' }))).status).toBe(400);
    // First Half not ticked: a last-day half (morning off) is refused by the service.
    await owner.db.update(schema.leaveType).set({ durations: ['full_day', 'half_day_pm'] }).where(eq(schema.leaveType.id, base.annualLeaveTypeId));
    expect((await submit(command({ halfDayEdge: 'last' }))).body).toMatchObject({ outcome: 'refused', code: 'leave_refused' });
    expect(await owner.db.select().from(schema.leaveRequest).where(eq(schema.leaveRequest.employmentId, a.employmentId))).toHaveLength(0);
  });
});
