/**
 * 7ee0135e r2 — correct the start date of the CURRENT Job Grade period from Profile > Leave > Benefit Effective.
 *
 * ONE DATE, ONE OWNER. The card keeps no date of its own: a period starts on the Effective Date of the Employment
 * History event that moved the employee to that grade. This command moves that date through Employment History's own
 * correction (`editMovementEventTx`: the event is rolled back and recorded again through the same writers), so every
 * other recorded value, the reason, the audit trail, the later checks and the period tables recorded for the old date
 * (core/benefit-period-snapshot.ts, replaced and recorded again) follow in the same transaction. It writes nothing itself.
 *
 * THE FORM IS TRUSTED FOR THREE THINGS: the new date, the reason and the closed-payroll confirmation. The event is
 * re-read under the correction's own locks; the posted `movementId` only has to match it, which refuses a page that
 * went stale and any post that names an older or the first period.
 *
 * STRICTER THAN EMPLOYMENT HISTORY IN TWO PLACES, as the approved plan asks:
 *  - only the most recent event that changed the employee's details (Employment History itself can also step back over
 *    later events since 646355e5);
 *  - a correction that reaches closed payroll needs HR's confirmation (Employment History shows a notice instead).
 *    Closed payroll, released payslips and statutory submissions stay as issued either way.
 */
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { isAdmin } from '../lib/authz-model';
import { benefitStartDateIssue, type BenefitStartDateIssue, type BenefitStartDateLock } from '../lib/benefit-start-date';
import { todayInKualaLumpur } from '../lib/hr-date';
import { benefitPeriodSpansTx } from './benefit-effective';
import { MovementClosedPayrollAcknowledgementError } from './closed-payroll-correction-authority';
import { closedPeriodsTx, overlapsClosedPeriod } from './comp';
import { lockLeaveDependencyConfigurationTx } from './leave-dependency-lock';
import { editMovementEventTx, movementCorrectionBaseTx } from './movement';
import { lockEmploymentStatutoryOwnerTx } from './employment-statutory-owner-lock';
import { lockPayrollInputsTx } from './payroll-inputs-lock';
import { assertWorkforceEmploymentTx, WorkforceAccessError } from './workforce-access';

export type BenefitStartDateRefusal = BenefitStartDateIssue | BenefitStartDateLock | 'reasonRequired' | 'periodChanged';

/** A refusal this command owns, as a code: the screen says it in the viewer's language. `date` is the bound it names. */
export class BenefitStartDateError extends Error {
  constructor(readonly code: BenefitStartDateRefusal, readonly date: string | null = null) {
    super(`benefit_start_date:${code}`);
    this.name = 'BenefitStartDateError';
  }
}

export type BenefitStartDateCorrection = {
  employmentId: string;
  /** The event the card showed behind the current period. */
  movementId: string;
  newStartDate: string;
  reason: string;
  acknowledgeClosedPayroll?: boolean;
};

export async function correctBenefitStartDate(ctx: SessionContext, input: BenefitStartDateCorrection) {
  if (!isAdmin(ctx)) throw new WorkforceAccessError();
  const reason = input.reason.trim();
  if (!reason) throw new BenefitStartDateError('reasonRequired');
  return withTenant(ctx, (tx) => correctBenefitStartDateTx(tx, ctx, { ...input, reason }));
}

async function correctBenefitStartDateTx(tx: Tx, ctx: SessionContext, input: BenefitStartDateCorrection) {
  const { employmentId, movementId, newStartDate, reason } = input;
  // The correction's own authority and locks, in its order, BEFORE the period is read: nothing can move under the checks.
  await assertWorkforceEmploymentTx(tx, ctx, employmentId, 'maintain');
  await lockLeaveDependencyConfigurationTx(tx, ctx.tenantId);
  await lockPayrollInputsTx(tx, { employmentIds: [employmentId] });
  await lockEmploymentStatutoryOwnerTx(tx, employmentId);

  const today = todayInKualaLumpur();
  const spans = await benefitPeriodSpansTx(tx, ctx.tenantId, employmentId, today);
  const current = spans?.periods[spans.currentIndex];
  if (!spans || !current) throw new WorkforceAccessError();
  if (current.startDateLock) throw new BenefitStartDateError(current.startDateLock);
  if (current.movementId !== movementId) {
    const posted = spans.periods.find((period) => period.movementId === movementId);
    throw new BenefitStartDateError(posted?.startDateLock ?? 'periodChanged');
  }
  const bounds = { currentStart: current.startDate, previousStart: spans.periods[spans.currentIndex - 1].startDate, today };
  const issue = benefitStartDateIssue(newStartDate, bounds);
  if (issue) throw new BenefitStartDateError(issue, issue === 'notAfterPrevious' ? bounds.previousStart : null);

  if (!input.acknowledgeClosedPayroll) {
    // The correction rolls the event back from its old date and applies it again from the new one.
    const from = newStartDate < bounds.currentStart ? newStartDate : bounds.currentStart;
    const closed = (await closedPeriodsTx(tx, employmentId)).filter((period) => overlapsClosedPeriod([period], from, null)).sort();
    if (closed.length) throw new MovementClosedPayrollAcknowledgementError(closed);
  }

  const base = await movementCorrectionBaseTx(tx, ctx, employmentId, movementId);
  if (!base?.input) throw new BenefitStartDateError('otherSource');
  return editMovementEventTx(tx, ctx, { ...base.input, employmentId, movementId, effectiveDate: newStartDate, reason });
}
