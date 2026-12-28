/**
 * 7ee0135e revision 3 — THE LEAVE BENEFIT DATE ACROSS A CORRECTION OF EMPLOYMENT HISTORY.
 *
 * Employment History corrects, deletes and inserts movements by stepping back over the later ones and recording them again
 * through the ordinary writers (core/movement.ts), so a correction that leaves the employee in the same Job Grade still
 * takes them out of it and back. `setEmploymentGrade` ends the live row on the way, which is right for a new Job Grade and
 * wrong for a date HR only corrected. A hire correction (core/hire-correction.ts) changes the grade BEFORE the current one
 * without touching the current one at all.
 *
 * So the row is judged once, after the whole correction and in its transaction, against the grade periods Employment History
 * now shows:
 *   · another Job Grade than the row's: ended, and it stays ended;
 *   · the same Job Grade, from the same day, after the same earlier grade, and nothing ended the row: nothing to do;
 *   · the same Job Grade otherwise: a fresh copy carries the date on, with the corrected start and with the earlier grade that
 *     the corrected history gives for the date. It may be before the new start, and it may keep no earlier grade any more, or
 *     keep one for the first time (52307561): the box stays ticked, and the leave follows the corrected history.
 * An employee who left the grade and came back in two separate saves has no live row when the second one starts, so nothing is
 * revived. A live row that is no longer in use (the employee is in another grade than the row's) is no date to carry on
 * either: it is ended before the work starts, so a return to its grade cannot revive it.
 *
 * One indexed read for an employee without a live row; the grade periods are read only when there is one.
 */
import { and, eq } from 'drizzle-orm';
import type { SessionContext, Tx } from '../db/client';
import { employment } from '../db/schema';
import { todayInKualaLumpur } from '../lib/hr-date';
import { endLeaveBenefitDateTx, insertLeaveBenefitDateTx, liveLeaveBenefitDateTx } from './leave-benefit-date-row';

/** What became of the date in use: `null` = there was none. */
export type LeaveBenefitDateFate = 'kept' | 'ended' | null;

export async function keepLeaveBenefitDateAcrossTx<T>(
  tx: Tx,
  ctx: SessionContext,
  employmentId: string,
  work: () => Promise<T>,
): Promise<{ result: T; leaveBenefitDate: LeaveBenefitDateFate }> {
  const found = await liveLeaveBenefitDateTx(tx, ctx.tenantId, employmentId);
  if (found && !found.inUse) await endLeaveBenefitDateTx(tx, ctx, { employmentId, kind: 'grade_changed' });
  const before = found?.inUse ? found : null;
  const result = await work();
  if (!before) return { result, leaveBenefitDate: null };

  const [now] = await tx
    .select({ gradeId: employment.gradeId })
    .from(employment)
    .where(and(eq(employment.tenantId, ctx.tenantId), eq(employment.id, employmentId)))
    .limit(1);
  const live = await liveLeaveBenefitDateTx(tx, ctx.tenantId, employmentId);
  const end = async () => {
    if (live) await endLeaveBenefitDateTx(tx, ctx, { employmentId, kind: 'grade_corrected' });
    return { result, leaveBenefitDate: 'ended' as const };
  };
  if (!now || now.gradeId !== before.gradeId) return end();

  // Imported here: core/movement.ts imports this module, and the period reader imports core/movement.ts.
  const { leaveBenefitDatePeriodTx } = await import('./benefit-effective');
  const period = await leaveBenefitDatePeriodTx(tx, ctx.tenantId, { employmentId, gradeId: before.gradeId, asOf: todayInKualaLumpur(), benefitOn: before.benefitOn });
  if (!period) return end();
  if (live && period.startedOn === before.gradeStartedOn && period.keptGradeId === before.keptGradeId) return { result, leaveBenefitDate: 'kept' };
  if (live) await endLeaveBenefitDateTx(tx, ctx, { employmentId, kind: 'grade_corrected' });
  await insertLeaveBenefitDateTx(tx, ctx, {
    employmentId,
    gradeId: before.gradeId,
    keptGradeId: period.keptGradeId,
    gradeStartedOn: period.startedOn,
    benefitOn: before.benefitOn,
    copyOf: before.id,
  });
  return { result, leaveBenefitDate: 'kept' };
}
