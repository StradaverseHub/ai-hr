/**
 * 29246f3d point 4: an employee within the First Schedule is paid overtime and gets no Replacement Credit instead. What
 * companies that used to allow it left behind stays: credits those employees hold, and requests sent with their agreement.
 * No service writes either any more, so a test about one makes it here. The work runs while the employee is paid above the
 * ceiling, then the salary goes back and the rows are marked as they were marked then.
 */
import { and, eq, notInArray } from 'drizzle-orm';
import * as schema from '../../db/schema';
import { owner } from '../harness';

const ABOVE_CEILING = '9000.00';

async function paidAboveCeiling<T>(employmentId: string, work: () => Promise<T>): Promise<T> {
  const rows = await owner.db.select({ id: schema.compensation.id, basicSalary: schema.compensation.basicSalary })
    .from(schema.compensation).where(eq(schema.compensation.employmentId, employmentId));
  if (rows.length === 0) throw new Error('The employee has no salary on record.');
  await owner.db.update(schema.compensation).set({ basicSalary: ABOVE_CEILING }).where(eq(schema.compensation.employmentId, employmentId));
  try {
    return await work();
  } finally {
    for (const row of rows) await owner.db.update(schema.compensation).set({ basicSalary: row.basicSalary }).where(eq(schema.compensation.id, row.id));
  }
}

/** Credits granted to a protected employee while their company allowed it: the agreement is recorded, an unused day is paid. */
export async function creditedBeforeTheOneRule<T>(employmentId: string, grant: () => Promise<T>): Promise<T> {
  const held = (await owner.db.select({ id: schema.toilAccrual.id }).from(schema.toilAccrual).where(eq(schema.toilAccrual.employmentId, employmentId))).map((row) => row.id);
  const result = await paidAboveCeiling(employmentId, grant);
  const marked = await owner.db.update(schema.toilAccrual).set({ expiryAction: 'convert_to_pay', firstScheduleConsent: true })
    .where(and(eq(schema.toilAccrual.employmentId, employmentId), held.length ? notInArray(schema.toilAccrual.id, held) : undefined))
    .returning({ id: schema.toilAccrual.id });
  if (marked.length === 0) throw new Error('Nothing was credited.');
  return result;
}

/** A request a protected employee sent with their agreement while their company allowed it, still to be decided. */
export async function requestedBeforeTheOneRule<T extends { requestId: string }>(employmentId: string, submit: () => Promise<T>): Promise<T> {
  const result = await paidAboveCeiling(employmentId, submit);
  const marked = await owner.db.update(schema.replacementLeaveRequest).set({ firstScheduleConsent: true })
    .where(eq(schema.replacementLeaveRequest.id, result.requestId)).returning({ id: schema.replacementLeaveRequest.id });
  if (marked.length !== 1) throw new Error('The request was not found.');
  return result;
}
