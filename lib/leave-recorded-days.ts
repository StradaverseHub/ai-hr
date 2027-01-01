/**
 * d5444f97 revision 5 — WHAT AN APPLICATION'S RECORDED `unpaid_days` SAYS, for one application's own days.
 *
 *   empty       nothing was recorded: every day comes off a balance, unless the leave type itself is unpaid (`leave_type.paid`);
 *   0           no balance was used and every day is PAID: a No Balance leave type with "Allow Unpaid Leave" not ticked;
 *   above 0     that many days are unpaid, and the rest came off a balance. A No Balance leave type with the box ticked records
 *               all of its days here.
 *
 * It is written when the application is sent and again when it is approved, so a later change of the leave type never turns days
 * an employee was told are paid into unpaid ones, or the other way round (owner decision D1). A 0 is written for that one case
 * only: everything else that has no unpaid days leaves the column empty, as every row before this did.
 *
 * core/leave-recorded-days.ts asks the same questions in SQL. The two must agree.
 */
type Recorded = string | number | null | undefined;

/** Paid, and asked of no balance. */
export function leaveRecordedPaidWithoutBalance(unpaidDays: Recorded): boolean {
  return unpaidDays != null && unpaidDays !== '' && Number(unpaidDays) === 0;
}

/**
 * Is every day of this application unpaid? What it recorded decides; where it recorded nothing, the leave type does. An older
 * unpaid leave type that keeps a balance records only the days above it, and all of its days are unpaid all the same.
 */
export function leaveApplicationUnpaid(p: { days: string | number; unpaidDays: Recorded; typePaid: boolean }): boolean {
  if (leaveRecordedPaidWithoutBalance(p.unpaidDays)) return false;
  const unpaid = Number(p.unpaidDays ?? 0);
  return !p.typePaid || (unpaid > 0 && unpaid >= Number(p.days));
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** The days of an application that come off a balance: held back while it waits, taken off when it is approved. */
export function leaveDaysFromBalance(days: string | number, unpaidDays: Recorded): number {
  return leaveRecordedPaidWithoutBalance(unpaidDays) ? 0 : round2(Number(days) - Number(unpaidDays ?? 0));
}
