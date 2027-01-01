'use server';
/**
 * Board 46df174c — what HR decides on Leave > HR > Application History. None of these owns a rule: each asks the leave service
 * (core/leave-application-decisions.ts), which checks the employee's company, that it is not the caller's own leave or leave they
 * applied for, and the step they saw, and then decides through decideLeave and its siblings, as Approvals does. Cancel Leave
 * (0c66303a) cancels a pending or approved application for the employee, by the rules of adminCancelLeave (core/leave.ts).
 *
 * View Details answers with what to say, as a save form does (`?toast=` or `?error=`). The page opens its own address with the
 * filters (components/leave/application-status-decision.tsx), so none is posted and none is sent back. The selection answers
 * with one line for each request. HR's companies are read again here, never taken from the browser.
 */
import { getTranslations } from 'next-intl/server';
import { localizeLeaveError } from '@/app/me/actions';
import type { SessionContext } from '@/db/client';
import type { ActionNavigation } from '@/lib/action-navigation';
import { APPLICATION_STATUS_PATH, approverKindText, type ApplicationDecisionLine, type ApplicationSelectionAnswer } from '@/lib/leave-application-status';
import { scopedAdmin } from '@/lib/scope';
import {
  cancelLeaveApplication, decideLeaveApplication, decideLeaveApplicationCancellation, decideLeaveApplicationDates, decideLeaveApplicationSelection,
  InsufficientLeaveBalanceError, LEAVE_APPLICATION_SELECTION_MAX, LeaveApplicationDecisionError, LeaveDecidedByDateError,
  LeaveDependencyUnavailable, LeaveStaleStepError, MissingRejectReasonError, NegativeLeaveBalanceLimitExceededError, type LeaveApplicationOutcome,
} from '@/packs/leave/service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Decision = 'approved' | 'rejected';
const decisionOf = (value: unknown): Decision | null => (value === 'approved' || value === 'rejected' ? value : null);
const textOf = (value: unknown) => (typeof value === 'string' && value.trim() ? value : undefined);

/** Why a decision was refused, in the reader's language. */
async function refusalText(error: unknown): Promise<string> {
  const tError = await getTranslations('leaveApplicationStatus.decide.errors');
  if (error instanceof LeaveApplicationDecisionError) return tError(error.code, { max: LEAVE_APPLICATION_SELECTION_MAX });
  if (error instanceof LeaveDecidedByDateError) return tError('byDate');
  // Asked again at the approval. Approvals prints the words of the code for these.
  if (error instanceof InsufficientLeaveBalanceError || error instanceof NegativeLeaveBalanceLimitExceededError) return tError('balance');
  if (error instanceof LeaveDependencyUnavailable) return tError('busy');
  if (error instanceof LeaveStaleStepError) return (await getTranslations('leaveOnBehalf.errors'))('stale');
  if (error instanceof MissingRejectReasonError) return (await getTranslations('leaveOnBehalf.errors'))('rejectReason');
  return localizeLeaveError(error);
}

/** One decision from View Details: which record, the step the panel showed ('' without steps), and what to say afterwards. */
async function decideFromPanel(formData: FormData, p: {
  decide: (s: SessionContext, scopeIds: string[], of: { id: string; expectedStepIndex: number | null }) => Promise<{ status: 'pending' | 'cancelled' | Decision }>;
  said: 'approved' | 'rejected' | 'dates' | 'cancellationApproved' | 'cancellationRejected' | 'cancelled';
} | null): Promise<ActionNavigation> {
  const { s, scopeIds } = await scopedAdmin();
  const tDecide = await getTranslations('leaveApplicationStatus.decide');
  const answer = (feedback: Record<string, string>) => `${APPLICATION_STATUS_PATH}?${new URLSearchParams(feedback).toString()}`;
  const id = String(formData.get('id') ?? ''), step = String(formData.get('expectedStep') ?? '');
  if (!p || !UUID.test(id) || !/^\d{0,3}$/.test(step)) return { navigate: answer({ error: tDecide('errors.invalid') }) };
  try {
    const { status } = await p.decide(s, scopeIds, { id, expectedStepIndex: step === '' ? null : Number(step) });
    return {
      navigate: answer({ toast: tDecide(`said.${status === 'pending' ? 'level' : p.said}`), ...(status === 'approved' ? { approvalSeal: '1' } : {}) }),
      refreshShellApprovals: true,
    };
  } catch (error) {
    return { navigate: answer({ error: await refusalText(error) }) };
  }
}

/** View Details: a pending application, whole. */
export async function decideLeaveApplicationAction(formData: FormData): Promise<ActionNavigation> {
  const decision = decisionOf(formData.get('decision'));
  return decideFromPanel(formData, decision && {
    said: decision,
    decide: (s, scopeIds, of) => decideLeaveApplication(s, scopeIds, { ...of, decision, rejectReason: textOf(formData.get('rejectReason')) }),
  });
}

/** View Details: the dates of an application that is decided date by date, as the Review Dates window posts them. */
export async function decideLeaveApplicationDatesAction(formData: FormData): Promise<ActionNavigation> {
  const decisions = datesOf(String(formData.get('decisions') ?? ''));
  return decideFromPanel(formData, decisions && {
    said: 'dates',
    decide: (s, scopeIds, of) => decideLeaveApplicationDates(s, scopeIds, { ...of, decisions }),
  });
}
/** The posted days, or null when they are not a list of days with an answer each. */
function datesOf(raw: string) {
  let posted: unknown;
  try {
    posted = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(posted) || posted.length === 0) return null;
  const decisions = posted.map((day: unknown) => {
    const { leaveDate, decision, rejectReason } = (day ?? {}) as Record<string, unknown>, answer = decisionOf(decision);
    return typeof leaveDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(leaveDate) && answer ? { leaveDate, decision: answer, rejectReason: textOf(rejectReason) } : null;
  });
  return decisions.every((day) => day !== null) ? decisions : null;
}

/** View Details: a request to cancel approved leave. */
export async function decideLeaveApplicationCancellationAction(formData: FormData): Promise<ActionNavigation> {
  const decision = decisionOf(formData.get('decision'));
  return decideFromPanel(formData, decision && {
    said: decision === 'approved' ? 'cancellationApproved' : 'cancellationRejected',
    decide: (s, scopeIds, of) => decideLeaveApplicationCancellation(s, scopeIds, { ...of, decision }),
  });
}

/** View Details, Cancel Leave: HR cancels the application for the employee. There is no approval and no step; the days it took go back. */
export async function cancelLeaveApplicationAction(formData: FormData): Promise<ActionNavigation> {
  return decideFromPanel(formData, {
    said: 'cancelled',
    decide: async (s, scopeIds, { id }) => {
      await cancelLeaveApplication(s, scopeIds, { id, reason: textOf(formData.get('reason')) });
      return { status: 'cancelled' };
    },
  });
}

/** The ticked requests. Each is decided on its own; the answer has a line for every one of them, in the order they were sent. A
 *  list the page does not send decides nothing and is answered with why. */
export async function decideLeaveApplicationsAction(p: { items: { id: string; stepIndex: number | null }[]; decision: Decision; reason: string }): Promise<ApplicationSelectionAnswer> {
  const { s, scopeIds } = await scopedAdmin();
  const t = await getTranslations('leaveApplicationStatus');
  const line = async (outcome: LeaveApplicationOutcome): Promise<ApplicationDecisionLine> => {
    if (outcome.status === 'failed') return { id: outcome.id, status: 'failed', reason: await refusalText(outcome.error) };
    if (outcome.status === 'pending') return { id: outcome.id, status: 'pending', next: approverKindText((key, values) => t(key, values), outcome.next) };
    return { id: outcome.id, status: outcome.status };
  };
  try {
    const items = Array.isArray(p?.items) ? p.items.map((item) => ({ id: item?.id, expectedStepIndex: item?.stepIndex })) : [];
    const outcomes = await decideLeaveApplicationSelection(s, scopeIds, { items, decision: p?.decision, rejectReason: textOf(p?.reason) });
    return { lines: await Promise.all(outcomes.map(line)) };
  } catch (error) {
    return { refused: await refusalText(error) };
  }
}
