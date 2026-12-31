'use server';
/**
 * Board 60c7dca0 — the Leave › HR on-behalf actions. None owns a rule: filing goes through the existing
 * requestLeaveAction (requestLeave: the same checks, balance and approval chain, never auto-approved), and deciding
 * goes through the on-behalf decisions of the leave service (board 8c6b510b: a whole application, its dates, a cancellation,
 * or several requests), which are the approver's own decision paths. All answer with an address, never revalidate a path.
 * Board 4ba2e127 adds the form's read of who would approve, for the chosen employee only.
 */
import { getTranslations } from 'next-intl/server';
import type { SessionContext } from '@/db/client';
import type { ActionNavigation } from '@/lib/action-navigation';
import { parseLeaveOnBehalfItems, runBulkDecide, type LeaveOnBehalfItem } from '@/lib/approvals-bulk';
import { parseApprovalSort } from '@/lib/approvals-sort';
import { getSession } from '@/lib/session';
import { requestLeaveAction } from '@/app/leave/actions';
import { readLeaveApprovalFlow } from '@/app/leave/approval-flow';
import { localizeLeaveError } from '@/app/me/actions';
import type { LeaveApprovalFlow, LeaveApprovalFlowQuestion } from '@/lib/leave-approval-flow';
import {
  decideLeaveCancellationOnBehalf, decideLeaveDatesOnBehalf, decideLeaveOnBehalf, leaveOnBehalfPerson, LeaveOnBehalfError, LeaveStaleStepError,
  LEAVE_ON_BEHALF_QUEUE_LIMIT, MissingRejectReasonError,
} from '@/packs/leave/service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Request on Behalf: the chosen employee is re-checked here (the key for their company, someone else, active,
 *  visible); requestLeave checks the key again inside its own transaction. Success returns to this screen. */
export async function requestLeaveOnBehalfAction(formData: FormData, _inlineErrors = true): Promise<{ error?: string; redirectTo?: string }> {
  const s = await getSession();
  const t = await getTranslations('leaveOnBehalf');
  const employmentId = String(formData.get('employmentId') ?? '').trim();
  if (formData.getAll('employmentId').length !== 1 || !UUID.test(employmentId)) return { error: t('errors.notAllowed') };
  const subject = await leaveOnBehalfPerson(s, 'request', employmentId);
  if (!subject) return { error: t('errors.notAllowed') };
  const result = await requestLeaveAction(formData, true);
  if (result && typeof result === 'object' && 'error' in result && result.error) return { error: result.error };
  const toast = t('submittedToast', { name: subject.name });
  return { redirectTo: `/leave/on-behalf/request?employee=${encodeURIComponent(subject.employmentId)}&toast=${encodeURIComponent(toast)}` };
}

/** 4ba2e127 — Request on Behalf: who would approve this application for the chosen employee, who is checked as the filing
 *  above checks them. No employee, or one the caller may not apply for: nothing, and never the caller's own approvers. */
export async function previewLeaveOnBehalfApprovalFlowAction(question: LeaveApprovalFlowQuestion): Promise<LeaveApprovalFlow | null> {
  return readLeaveApprovalFlow(await getSession(), question, { requestOnBehalf: true });
}

/** For whom a decision of Approve on Behalf is, and the step the page showed ('' for a request without steps). Null: not what the
 *  page posts. A page that was open before the reason for acting was removed (8c6b510b) still posts it as `note`: it is not read. */
function actOf(formData: FormData) {
  const approver = String(formData.get('approver') ?? ''), step = String(formData.get('expectedStep') ?? '');
  if (!UUID.test(approver) || !/^\d{0,3}$/.test(step)) return null;
  return { onBehalfOfEmploymentId: approver, expectedStepIndex: step === '' ? null : Number(step) };
}
/** Back to the approver's requests, in the same order. */
function backToApprover(formData: FormData, feedback: Record<string, string>): string {
  const approver = String(formData.get('approver') ?? ''), sort = String(formData.get('sort') ?? '');
  return `/leave/on-behalf/approve?${new URLSearchParams({
    ...(UUID.test(approver) ? { approver } : {}), ...(sort && parseApprovalSort(sort) === sort ? { sort } : {}), ...feedback,
  }).toString()}`;
}

/** One decision for the chosen approver, as the forms of the page post it: `decide` asks the leave service, which checks who may
 *  and what is still open; the answer is where the page goes, with what happened or why not. */
async function decideForApprover(
  formData: FormData,
  p: {
    decide: (s: SessionContext, id: string, act: NonNullable<ReturnType<typeof actOf>>) => Promise<{ status: 'pending' | 'approved' | 'rejected' }>;
    /** What to say when the request itself is decided. */
    said: 'approvedToast' | 'rejectedToast' | 'cancellationApprovedToast' | 'cancellationRejectedToast' | 'datesToast';
  } | null,
): Promise<ActionNavigation> {
  const s = await getSession(), t = await getTranslations('leaveOnBehalf');
  const act = actOf(formData), id = String(formData.get('id') ?? '');
  if (!p || !act || !UUID.test(id)) return { navigate: backToApprover(formData, { error: t('errors.invalid') }) };
  try {
    const { status } = await p.decide(s, id, act);
    return {
      navigate: backToApprover(formData, { toast: t(status === 'pending' ? 'stepRecorded' : p.said), ...(status === 'approved' ? { approvalSeal: '1' } : {}) }),
      refreshShellApprovals: true,
    };
  } catch (e) {
    return { navigate: backToApprover(formData, { error: await onBehalfErrorMessage(e) }) };
  }
}
const decisionOf = (value: unknown): 'approved' | 'rejected' | null => (value === 'approved' || value === 'rejected' ? value : null);
const reasonOf = (value: unknown) => (typeof value === 'string' && value.trim() ? value : undefined);

/** Approve on Behalf: the open step of one application, whole. */
export async function decideLeaveOnBehalfAction(formData: FormData): Promise<ActionNavigation> {
  const decision = decisionOf(formData.get('decision'));
  return decideForApprover(formData, decision && {
    said: `${decision}Toast`,
    decide: (s, leaveRequestId, act) => decideLeaveOnBehalf(s, { ...act, leaveRequestId, decision, rejectReason: reasonOf(formData.get('rejectReason')) }),
  });
}

/** Approve on Behalf: the dates of one application that is decided date by date, as the Review dates window posts them. */
export async function decideLeaveDatesOnBehalfAction(formData: FormData): Promise<ActionNavigation> {
  const decisions = datesOf(String(formData.get('decisions') ?? ''));
  return decideForApprover(formData, decisions && {
    said: 'datesToast',
    decide: (s, leaveRequestId, act) => decideLeaveDatesOnBehalf(s, { ...act, leaveRequestId, decisions }),
  });
}
/** The posted decisions, or null when they are not a list of days with an answer each. */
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
    return typeof leaveDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(leaveDate) && answer ? { leaveDate, decision: answer, rejectReason: reasonOf(rejectReason) } : null;
  });
  return decisions.every((day) => day !== null) ? decisions : null;
}

/** Approve on Behalf: a request to cancel approved leave. */
export async function decideLeaveCancellationOnBehalfAction(formData: FormData): Promise<ActionNavigation> {
  const decision = decisionOf(formData.get('decision'));
  return decideForApprover(formData, decision && {
    said: decision === 'approved' ? 'cancellationApprovedToast' : 'cancellationRejectedToast',
    decide: (s, cancellationRequestId, act) => decideLeaveCancellationOnBehalf(s, { ...act, cancellationRequestId, decision }),
  });
}

/**
 * Approve on Behalf: the ticked requests, one after another as on Approvals (runBulkDecide), each in its own transaction through
 * the same two services as its own buttons. One that is refused stops nothing; it is answered with its reason, and the page
 * lists it by name. A list the page does not post decides nothing.
 */
export async function bulkDecideLeaveOnBehalfAction(formData: FormData): Promise<ActionNavigation & { refused?: { type: LeaveOnBehalfItem['type']; id: string; reason: string }[] }> {
  const s = await getSession(), t = await getTranslations('leaveOnBehalf');
  const act = actOf(formData), decision = decisionOf(formData.get('decision')), items = parseLeaveOnBehalfItems(String(formData.get('items') ?? ''));
  if (!act || !decision || !items?.length || items.length > 2 * LEAVE_ON_BEHALF_QUEUE_LIMIT) return { navigate: backToApprover(formData, { error: t('errors.invalid') }) };
  const rejectReason = reasonOf(formData.get('rejectReason')), refused: { type: LeaveOnBehalfItem['type']; id: string; reason: string }[] = [];
  const { approved: done } = await runBulkDecide(items, async ({ type, id, expectedStepIndex }) => {
    try {
      if (type === 'leave') await decideLeaveOnBehalf(s, { ...act, expectedStepIndex, leaveRequestId: id, decision, rejectReason });
      else await decideLeaveCancellationOnBehalf(s, { ...act, expectedStepIndex, cancellationRequestId: id, decision });
    } catch (e) {
      refused.push({ type, id, reason: await onBehalfErrorMessage(e) });
      throw e;
    }
  });
  return {
    navigate: backToApprover(formData, done ? { toast: t(decision === 'approved' ? 'bulkApproved' : 'bulkRejected', { done }) } : { error: t('bulkNone') }),
    refreshShellApprovals: done > 0,
    ...(refused.length ? { refused } : {}),
  };
}

async function onBehalfErrorMessage(e: unknown): Promise<string> {
  const t = await getTranslations('leaveOnBehalf');
  if (e instanceof LeaveOnBehalfError) return t(`errors.${e.code}`);
  if (e instanceof LeaveStaleStepError) return t('errors.stale');
  if (e instanceof MissingRejectReasonError) return t('errors.rejectReason');
  return localizeLeaveError(e);
}
