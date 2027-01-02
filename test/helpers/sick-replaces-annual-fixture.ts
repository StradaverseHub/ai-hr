/** Board a57a182b — the fictional group for "approved Sick Leave takes its dates out of approved Annual Leave". One employee with a
 * manager and a colleague, Annual Leave and Medical Leave that count calendar days (as the customers' do), and the days each of
 * them has. Used by the test/sick-replaces-annual-*-a57a182b-db.test.ts files.
 * Every date is a day of one leave year: D(0) is a Monday, D(5) a Saturday. */
import { randomUUID } from 'node:crypto';
import { asc, eq, sql } from 'drizzle-orm';
import * as schema from '../../db/schema';
import type { SessionContext } from '../../db/client';
import { hireEmployee, setReportingLine } from '../../core/org';
import { setLeaveApprovalPolicy } from '../../core/leave-approval-policy';
import { decideLeave, requestLeave } from '../../core/leave';
import { addDays, leaveBookingFrame } from './leave-booking-frame';
import { adminCtx, createAppUser, harnessSnapshot, ledgerBalance, owner, seedBase, type Base } from '../harness';

const EVERY_DURATION = ['half_day_am', 'half_day_pm', 'hourly'];
const { applyOn: APPLY_ON, monday } = leaveBookingFrame({ leadDays: 8, lastOffset: 40 });
/** The day `n` days after the first Monday of the fixture. */
export const D = (n: number): string => addDays(monday, n);
export { APPLY_ON, addDays };
export type Person = { personId: string; employmentId: string; userId: string; ctx: SessionContext };
type LeaveTypeValues = typeof schema.leaveType.$inferInsert;
type Ask = Omit<Partial<Parameters<typeof requestLeave>[1]>, 'leaveTypeId'> & { type?: string };

/** One row of an Annual Leave application as the tests write it down: first date, last date, days, status. */
export type Part = [from: string, to: string, days: number, status: string];

export async function sickReplacesAnnualFixture(base?: Base, opening: { annual?: number; medical?: number } = {}) {
  const b = base ?? await seedBase();
  const hr = adminCtx(b);
  const ANNUAL = 10, MEDICAL = 14;
  await owner.db.update(schema.leaveType).set({ role: 'annual', counting: 'calendar_days', allowNegativeBalance: false, durations: EVERY_DURATION, duplicateApplicationPolicy: 'restrict_any' }).where(eq(schema.leaveType.id, b.annualLeaveTypeId));
  const addType = async (values: Partial<LeaveTypeValues> & { code: string; name: string }) =>
    (await owner.db.insert(schema.leaveType).values({ tenantId: b.tenantId, paid: true, counting: 'calendar_days', ...values } as LeaveTypeValues).returning({ id: schema.leaveType.id }))[0]!.id;
  const medical = await addType({ code: 'MC', name: 'Medical Leave', durations: EVERY_DURATION, replacesAnnualLeave: true });
  const grant = (who: { employmentId: string }, leaveTypeId: string, days: number, on = `${D(0).slice(0, 4)}-01-01`) =>
    owner.db.insert(schema.leaveLedger).values({ tenantId: b.tenantId, employmentId: who.employmentId, leaveTypeId, entryType: 'accrual', days: days.toFixed(2), effectiveOn: on });
  const hire = async (name: string, role: 'employee' | 'manager' | 'hr_admin' = 'employee', at: { companyId: string; departmentId: string } = { companyId: b.companyId, departmentId: b.deptA }): Promise<Person> => {
    const hired = await hireEmployee(hr, { person: { fullName: name, primaryEmail: `${randomUUID()}@sick-annual.test` }, ...at, employmentType: 'full_time', hiredOn: '2024-01-01' });
    const userId = await createAppUser(b.tenantId, hired.personId, role);
    await grant(hired, b.annualLeaveTypeId, opening.annual ?? ANNUAL);
    await grant(hired, medical, opening.medical ?? MEDICAL);
    return { personId: hired.personId, employmentId: hired.employmentId, userId,
      ctx: { tenantId: b.tenantId, userId, personId: hired.personId, roles: [role], entitlements: harnessSnapshot(b.tenantId), ...(role === 'hr_admin' ? { grants: [{ role, companyId: null }] } : {}) } };
  };
  const line = (who: Person, boss: Person, lineType: 'administrative' | 'delegate' = 'administrative') => setReportingLine(hr, {
    subordinateEmploymentId: who.employmentId, managerEmploymentId: boss.employmentId, lineType, validFrom: '2024-01-01' });
  const manager = await hire('Fictional Manager', 'manager'), employee = await hire('Fictional Employee'), colleague = await hire('Fictional Colleague');
  await line(employee, manager); await line(colleague, manager);
  await setLeaveApprovalPolicy(hr, { companyId: b.companyId, levels: ['direct_manager'] });

  /** An application by the employee themselves, for the days D(from) to D(to). */
  const apply = async (from: number, to: number, { type = medical, ...extra }: Ask = {}, who: Person = employee) => (await requestLeave(who.ctx, {
    employmentId: who.employmentId, leaveTypeId: type, startDate: D(from), endDate: D(to), today: APPLY_ON, ...extra })).leaveRequestId;
  const approve = (id: string, by: SessionContext = manager.ctx) =>
    decideLeave(by, { leaveRequestId: id, decision: 'approved', ...(by === manager.ctx ? { deciderEmploymentId: manager.employmentId } : {}) });
  const approved = async (from: number, to: number, ask: Ask = {}, who: Person = employee) => { const id = await apply(from, to, ask, who); await approve(id); return id; };
  /** Approved Annual Leave. */
  const annual = (from: number, to: number, ask: Ask = {}, who: Person = employee) => approved(from, to, { type: b.annualLeaveTypeId, ...ask }, who);

  const request = async (id: string) => (await owner.db.select().from(schema.leaveRequest).where(eq(schema.leaveRequest.id, id)))[0]!;
  /** Every row of an application: itself, or the parts it was split into, in date order. */
  const parts = async (id: string): Promise<Part[]> => {
    const own = await request(id);
    const rows = own.parentGroupId ? await owner.db.select().from(schema.leaveRequest).where(eq(schema.leaveRequest.parentGroupId, own.parentGroupId)).orderBy(asc(schema.leaveRequest.startDate)) : [own];
    return rows.map((row) => [row.startDate, row.endDate, Number(row.days), row.status]);
  };
  const balance = async (who: Person = employee) => ({ annual: await ledgerBalance(who.employmentId, b.annualLeaveTypeId), medical: await ledgerBalance(who.employmentId, medical) });
  /** Every leave row of these people as the database holds it, but the applications in `except`: for "nothing was written". */
  const rowsOf = async (who: readonly Person[] = [employee], except: readonly string[] = []) => {
    const ids = `('${who.map((person) => person.employmentId).join("','")}')`, without = except.length ? `('${except.join("','")}')` : "('00000000-0000-0000-0000-000000000000')";
    const all = async (text: string) => (await owner.client.unsafe(text)).map((row) => row.value as Record<string, unknown>);
    return {
      requests: await all(`select to_jsonb(r) as value from leave_request r where employment_id in ${ids} and id not in ${without} order by id`),
      dates: await all(`select to_jsonb(d) as value from leave_request_date d where subject_employment_id in ${ids} and leave_request_id not in ${without} order by id`),
      ledger: await all(`select to_jsonb(l) as value from leave_ledger l where employment_id in ${ids} and coalesce(source_request_id,'00000000-0000-0000-0000-000000000001') not in ${without} order by id`),
      cancellations: await all(`select to_jsonb(c) as value from leave_cancellation_request c where employment_id in ${ids} order by id`),
    };
  };
  /** The events about one application, in the order they were written. */
  const events = async (id: string) => (await owner.db.select({ type: schema.domainEvent.eventType, actor: schema.domainEvent.actorType, payload: schema.domainEvent.payload }).from(schema.domainEvent)
    .where(eq(schema.domainEvent.aggregateId, id)).orderBy(asc(schema.domainEvent.sequence))) as { type: string; actor: string; payload: Record<string, unknown> }[];
  /** Each date charged once: the ledger took from every approved row what it holds (decided date by date: its approved dates), and nothing from any other. */
  const chargedOnce = async (who: Person = employee) => {
    const rows = await owner.db.execute<{ id: string; charged: string; days: string; unpaid: string | null; status: string }>(sql`select r.id,r.status,coalesce((select sum(d.days) from leave_request_date d where d.leave_request_id=r.id and d.status='approved'),r.days)::text as days,r.unpaid_days::text as unpaid,
      coalesce((select -sum(l.days) from leave_ledger l where l.source_request_id=r.id),0)::text as charged from leave_request r where r.employment_id=${who.employmentId}::uuid`);
    return rows.every((row) => Number(row.charged) === (row.status === 'approved' ? Number(row.days) - Number(row.unpaid ?? 0) : 0));
  };
  return { b, hr, medical, manager, employee, colleague, addType, grant, hire, line, apply, approve, approved, annual, request, parts, balance, rowsOf, events, chargedOnce };
}
export type SickReplacesAnnualFixture = Awaited<ReturnType<typeof sickReplacesAnnualFixture>>;
