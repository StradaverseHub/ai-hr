/**
 * Board b3a88b4c — the fixture of the "Follow RL Credit" tests: one fictional organisation whose Replacement Leave type has
 * conditions of its own that select nobody here, and people who differ only in what Replacement Credit says about them.
 *
 *   ada  selected by the first company, holds nothing
 *   ben  same company, not selected, holds nothing
 *   cho  same company, not selected; HR adds a credit in the tests that need one
 *   dee  a company that uses Replacement Credit but keeps the employee's request button off
 *   eve  a company that does not use Replacement Credit
 *
 * Dates are counted from the real HR day, so nothing here depends on when the suite runs.
 */
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import type { SessionContext } from '../../db/client';
import * as schema from '../../db/schema';
import { updateLeaveType } from '../../core/admin';
import { setCompensation } from '../../core/comp';
import { hireEmployee } from '../../core/org';
import { saveReplacementRequestSelection } from '../../core/replacement-credit-settings';
import { setRestDay } from '../../core/roster';
import { grantLeaveCreditRows, setToilPolicy, type ToilPolicyInput } from '../../core/toil';
import { createAppUser, entitledCtx, owner, resetDb, seedBase, setModule, type Base } from '../harness';
import { addDays, leaveBookingFrame } from './leave-booking-frame';

/** `today` is the real HR day; the leave is booked from `monday`, judged on `applyOn` (never before today). */
export const FRAME = leaveBookingFrame({ leadDays: 14, lastOffset: 4 });
export const TODAY = FRAME.today;
/** Rest days worked in the past, one per credit. */
export const worked = (n: number) => addDays(TODAY, -7 - n);

export type Who = 'ada' | 'ben' | 'cho' | 'dee' | 'eve';
export type World = {
  b: Base;
  ctx: SessionContext;
  rl: string;
  companies: { asks: string; quiet: string; none: string };
  /** Employment ids and signed-in sessions, by name. */
  id: Record<Who, string>;
  self: Record<Who, SessionContext>;
};

export const toilInput = (companyId: string, over: Partial<ToilPolicyInput> = {}): ToilPolicyInput => ({
  companyId, enabled: true, accrualBasis: 'hours_worked', expiryDays: 365, onExpiry: 'convert_to_pay', allowFirstScheduleEligible: false,
  autoAccrueOnApproval: false, carryForwardAtYearEnd: false, employeeRequestEnabled: true, ...over,
});

export async function company(b: Base, name: string) {
  const [c] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: name }).returning({ id: schema.company.id });
  const [d] = await owner.db.insert(schema.department).values({ tenantId: b.tenantId, companyId: c.id, name: 'Finance' }).returning({ id: schema.department.id });
  return { companyId: c.id, departmentId: d.id };
}
export async function hire(ctx: SessionContext, name: string, at: { companyId: string; departmentId: string }, over: { hiredOn?: string; grantLeaveTypes?: { id: string; code: string }[] } = {}) {
  const hiredOn = over.hiredOn ?? '2024-01-01';
  const e = await hireEmployee(ctx, {
    person: { fullName: `${name[0].toUpperCase()}${name.slice(1)} Fictional`, primaryEmail: `${randomUUID()}@example.test` },
    ...at, employmentType: 'full_time', hiredOn, ...(over.grantLeaveTypes ? { grantLeaveTypes: over.grantLeaveTypes } : {}),
  });
  await setCompensation(ctx, { employmentId: e.employmentId, basicSalary: 8000, monthlyAllowance: 0, effectiveFrom: hiredOn });
  return e;
}

export async function buildWorld(): Promise<World> {
  await resetDb();
  const b = await seedBase();
  await setModule(b.tenantId, 'toil', 'active');
  const ctx = await entitledCtx(b);
  const first = { companyId: b.companyId, departmentId: b.deptA };
  const quiet = await company(b, 'Quiet Fictional Company');
  const none = await company(b, 'Unused Fictional Company');
  const id = {} as World['id'];
  const self = {} as World['self'];
  const at: Record<Who, typeof first> = { ada: first, ben: first, cho: first, dee: quiet, eve: none };
  for (const name of Object.keys(at) as Who[]) {
    const e = await hire(ctx, name, at[name], { grantLeaveTypes: [] });
    id[name] = e.employmentId;
    self[name] = {
      tenantId: b.tenantId, personId: e.personId, userId: await createAppUser(b.tenantId, e.personId, 'employee'),
      roles: ['employee'], grants: [{ role: 'employee', companyId: null }], entitlements: ctx.entitlements,
    };
  }
  await setToilPolicy(ctx, toilInput(b.companyId));
  await setToilPolicy(ctx, toilInput(quiet.companyId, { employeeRequestEnabled: false }));
  await saveReplacementRequestSelection(ctx, { companyId: b.companyId, selection: { mode: 'named', ops: [{ kind: 'add', employmentIds: [id.ada] }] }, today: TODAY });
  // The type approved credits are added to exists once a company starts; the fixture adds it by the first credit's own rule.
  const [found] = await owner.db.select({ id: schema.leaveType.id }).from(schema.leaveType).where(and(eq(schema.leaveType.tenantId, b.tenantId), eq(schema.leaveType.code, 'REPLACEMENT')));
  const rl = found?.id ?? (await owner.db.insert(schema.leaveType).values({ tenantId: b.tenantId, code: 'REPLACEMENT', name: 'Replacement Leave', paid: true, role: 'replacement' }).returning({ id: schema.leaveType.id }))[0].id;
  return { b, ctx, rl, companies: { asks: b.companyId, quiet: quiet.companyId, none: none.companyId }, id, self };
}

/** Replacement Leave's own "Who is eligible" conditions: a gender nobody in the fixture has recorded. */
export const ownConditions = (w: World, eligibility: { gender: string[] } | null = { gender: ['female'] }) =>
  owner.db.update(schema.leaveType).set({ eligibility: eligibility as never }).where(eq(schema.leaveType.id, w.rl));

export async function follow(w: World, on = true, ctx = w.ctx) {
  const [lt] = await owner.db.select({ name: schema.leaveType.name }).from(schema.leaveType).where(eq(schema.leaveType.id, w.rl));
  await updateLeaveType(ctx, { id: w.rl, name: lt.name, followReplacementCredit: on });
}
export const stored = async (id: string) => (await owner.db.select().from(schema.leaveType).where(eq(schema.leaveType.id, id)))[0];

/** HR adds one day of credit to an employee, for a rest day worked. Returns nothing: read the register. */
export async function credit(w: World, who: Who, n = 0) {
  await setRestDay(w.ctx, { employmentId: w.id[who], shiftDate: worked(n) });
  await grantLeaveCreditRows(w.ctx, {
    employmentId: w.id[who], rows: [{ workedDate: worked(n), dayType: 'rest_day', claimStart: '08:00', claimEnd: '17:00' }], reason: 'Fictional rest day work', today: TODAY,
  });
}
export const credits = (who: string) => owner.db.select().from(schema.toilAccrual).where(eq(schema.toilAccrual.employmentId, who)).orderBy(schema.toilAccrual.createdAt);
export const ledger = (employmentId: string, leaveTypeId: string) =>
  owner.db.select().from(schema.leaveLedger).where(and(eq(schema.leaveLedger.employmentId, employmentId), eq(schema.leaveLedger.leaveTypeId, leaveTypeId))).orderBy(schema.leaveLedger.createdAt);
export async function balanceOf(employmentId: string, leaveTypeId: string): Promise<number> {
  const [row] = await owner.db.select({ n: sql<string>`coalesce(sum(${schema.leaveLedger.days}), 0)` }).from(schema.leaveLedger)
    .where(and(eq(schema.leaveLedger.employmentId, employmentId), eq(schema.leaveLedger.leaveTypeId, leaveTypeId)));
  return Number(row.n);
}
