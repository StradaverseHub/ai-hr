/**
 * Board 4ba2e127 — what the two "who will approve" actions share: the leave form of the employee's own page and the one of
 * Request on Behalf ask the same question and get the same answer. The rules are core/leave.ts leaveSubmissionApprovalFlow;
 * this only reads the question, which a browser wrote, and puts the leave type names in the reader's language.
 *
 * NULL for every refusal and every failure: the form then says that the approvers cannot be shown, and Submit is not
 * affected. Nothing here says why.
 */
import { getLocale } from 'next-intl/server';
import { myEmployment, pickName } from '@/core/read';
import type { SessionContext } from '@/db/client';
import type { LeaveApprovalFlow, LeaveApprovalFlowQuestion } from '@/lib/leave-approval-flow';
import { leaveSubmissionApprovalFlow, todayInKualaLumpur } from '@/packs/leave/service';

const DURATIONS = ['full_day', 'half_day_am', 'half_day_pm', 'hourly'] as const;
const EDGES = ['first', 'last', 'both'] as const;
const text = (value: unknown) => (typeof value === 'string' && value.length <= 64 ? value.trim() : '');

export async function readLeaveApprovalFlow(session: SessionContext, question: LeaveApprovalFlowQuestion, options: { requestOnBehalf: boolean }): Promise<LeaveApprovalFlow | null> {
  try {
    const durationType = DURATIONS.find((duration) => duration === question?.durationType);
    if (!durationType) return null;
    // No employment named: the signed-in person's own, as the submission reads it. One that IS named and refused stays
    // refused; it never becomes the person filling in the form.
    const asked = text(question.employmentId);
    if (question.employmentId && !asked) return null;
    const employmentId = asked || (options.requestOnBehalf ? '' : (await myEmployment(session))?.employmentId);
    if (!employmentId) return null;
    const flow = await leaveSubmissionApprovalFlow(session, {
      employmentId,
      leaveTypeId: text(question.leaveTypeId),
      days: typeof question.days === 'number' ? question.days : null,
      durationType,
      halfDayEdge: EDGES.find((edge) => edge === question.halfDayEdge),
      startDate: text(question.startDate) || undefined,
      endDate: text(question.endDate) || undefined,
      fromTime: text(question.fromTime) || undefined,
      toTime: text(question.toTime) || undefined,
      reasonCategory: text(question.reasonCategory) || undefined,
      today: todayInKualaLumpur(),
    }, options);
    if (!flow || flow.state === 'dates_needed') return flow;
    const locale = await getLocale();
    return {
      state: 'flow',
      parts: flow.parts.map(({ leaveTypeName, leaveTypeI18n, days, levels, skipped }) => ({
        heading: flow.parts.length > 1 ? { leaveType: pickName(leaveTypeName, leaveTypeI18n, locale), days } : null,
        levels,
        skipped,
      })),
    };
  } catch {
    return null;
  }
}
