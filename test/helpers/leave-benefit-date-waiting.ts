/**
 * 7ee0135e revision 3, stage 2 — the plan's Aina with a benefit effective date still to come, against a real database. Fictional.
 *
 * Both of her leave types have a table for each Job Grade: JG1 gives 14 days of Annual Leave and 14 of Medical Leave, JG2 18 and
 * 18. She moved to JG2 on 01-Jul-2026 and HR saves the date on SAVED_ON. Every file that uses this replaces `todayInKualaLumpur`.
 */
import { eq } from 'drizzle-orm';
import type { SessionContext } from '../../db/client';
import * as schema from '../../db/schema';
import { resolveEntitlementsTx } from '../../core/entitlements';
import { LEAVE_BENEFIT_DATE_REACHED_EVENT } from '../../core/leave-benefit-date-row';
import { createAppUser, owner } from '../harness';
import { BENEFIT_ON, aina, entries, events, seedWorld, table, tick, type World } from './leave-benefit-date-fixture';

export const SAVED_ON = '2026-08-15';
/** Joined a month later, and so with one full year of service in January 2027: the law then still asks for 14 days of Medical Leave
 *  and not for 18, which is all JG2 gives. */
export const ONE_YEAR_IN_2027 = '2025-02-01';
export const TABLES = { annual: ['Fictional JG1 Standard', 'Fictional JG2 Standard'], medical: ['Fictional JG1 Medical', 'Fictional JG2 Medical'] } as const;

export async function seedTwoTypes(): Promise<World> {
  const w = await seedWorld();
  await table(w, TABLES.medical[0], w.sick, 14, { gradeIds: [w.jg1] });
  await table(w, TABLES.medical[1], w.sick, 18, { gradeIds: [w.jg2] });
  return w;
}

/** Given 18.00 and 18.00 for 2026, 6.00 days of Annual Leave taken, and the box ticked: 9.00 and 14.00 are left. */
export async function waiting(w: World, code = 'AINA', p: { benefitOn?: string; taken?: number; hiredOn?: string } = {}): Promise<string> {
  const id = await aina(w, code, p.taken ?? 6, p.hiredOn);
  await tick(w, id, p.benefitOn ?? BENEFIT_ON);
  return id;
}

export const sum = (rows: Awaited<ReturnType<typeof entries>>) => Math.round(rows.reduce((total, [, days]) => total + days, 0) * 100) / 100;
export const left = async (employmentId: string, leaveTypeId: string, year?: number) =>
  sum((await entries(employmentId, leaveTypeId)).filter(([, , on]) => year === undefined || on.startsWith(String(year))));
/** Annual Leave and Medical Leave, for one leave year or for all of them. */
export const balances = async (w: World, id: string, year?: number) => [await left(id, w.b.annualLeaveTypeId, year), await left(id, w.sick, year)];

/** The context scripts/review-sweep.ts works with: nobody signed in, and what the customer bought. */
export async function nightContext(w: Pick<World, 'b'>): Promise<SessionContext> {
  return { tenantId: w.b.tenantId, roles: ['hr_admin'], entitlements: await owner.db.transaction((tx) => resolveEntitlementsTx(tx, w.b.tenantId)) };
}
/** The context of the monthly accrual and the yearly carry-forward expiry. */
export const accrualContext = (w: Pick<World, 'b'>): SessionContext => ({ tenantId: w.b.tenantId, roles: ['hr_admin'], entitlementsExempt: 'sweeps' });

export const reachedEvents = async (employmentId: string) =>
  (await events(employmentId)).filter((event) => event.eventType === LEAVE_BENEFIT_DATE_REACHED_EVENT).map((event) => event.payload as Record<string, unknown>);

export const personOf = async (employmentId: string) =>
  (await owner.db.select({ personId: schema.employment.personId }).from(schema.employment).where(eq(schema.employment.id, employmentId)))[0].personId;
export async function sessionOf(w: World, employmentId: string, role: 'employee' | 'manager' | 'hr_admin', companyId: string | null = null): Promise<SessionContext> {
  const personId = await personOf(employmentId);
  return { ...w.ctx, userId: await createAppUser(w.b.tenantId, personId, role), personId, roles: [role], grants: [{ role, companyId }] };
}
