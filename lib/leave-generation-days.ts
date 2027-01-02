/**
 * Board ea0042b0: THE DAYS ONE ACCRUAL CALL OF GENERATE ENTITLEMENT IS MADE FOR, the latest first: its own, and the last day of service
 * of each employee who joined and left in the year and whom HR picked by name.
 *
 * Asked as at any later day, the accrual finds no entitlement table for somebody who has left: an eligibility rule holds the people
 * employed on the day it is asked for. So it is asked as at their last day, as the scheduler and a leave application ask it, and the
 * engine answers what it would have answered on that day. The direct run and the background job both divide a call here, and nowhere
 * else. `among` are the call's employees to ask for: a batch of the background job has some of them. Pure.
 */
export function accrualDaysOf(
  call: { asOf: string; employmentIds: readonly string[]; lastDays?: Readonly<Record<string, string>> },
  among: readonly string[] = call.employmentIds,
): { asOf: string; employmentIds: string[] }[] {
  const byDay = new Map<string, string[]>();
  for (const id of among) {
    const day = call.lastDays?.[id] ?? call.asOf;
    byDay.set(day, [...(byDay.get(day) ?? []), id]);
  }
  return [...byDay].map(([asOf, employmentIds]) => ({ asOf, employmentIds })).sort((a, b) => (a.asOf < b.asOf ? 1 : -1));
}
