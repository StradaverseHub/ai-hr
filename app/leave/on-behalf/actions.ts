'use server';
/**
 * Board 60c7dca0 — the Leave › HR on-behalf actions. None owns a rule: filing goes through the existing
 * requestLeaveAction (requestLeave: the same checks, balance and approval chain, never auto-approved), and deciding
 * goes through decideLeaveOnBehalf (the one decision path). Both answer with an address, never revalidate a path.
 * Board 4ba2e127 adds the form's read of who would approve, for the chosen employee only.
 */
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getSession } from '@/lib/session';
import { requestLeaveAction } from '@/app/leave/actions';
import { readLeaveApprovalFlow } from '@/app/leave/approval-flow';
import { localizeLeaveError } from '@/app/me/actions';
import type { LeaveApprovalFlow, LeaveApprovalFlowQuestion } from '@/lib/leave-approval-flow';
import {
  decideLeaveDatesOnBehalf, decideLeaveOnBehalf, LeaveDecidedByDateError, leaveOnBehalfPerson, LeaveOnBehalfError, LeaveStaleStepError, MissingRejectReasonError,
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

/** Approve on Behalf: one decision for the current step of one application, for the chosen approver. */
export async function decideLeaveOnBehalfAction(formData: FormData): Promise<void> {
  const s = await getSession();
  const t = await getTranslations('leaveOnBehalf');
  const approver = String(formData.get('approver') ?? '');
  const leaveRequestId = String(formData.get('leaveRequestId') ?? '');
  const decision = String(formData.get('decision') ?? '');
  const stepRaw = String(formData.get('expectedStep') ?? '');
  const back = (query: Record<string, string>) => `/leave/on-behalf/approve?${new URLSearchParams({ ...(UUID.test(approver) ? { approver } : {}), ...query }).toString()}`;
  let target: string;
  if (!UUID.test(approver) || !UUID.test(leaveRequestId) || (decision !== 'approved' && decision !== 'rejected') || (stepRaw !== '' && !/^\d{1,3}$/.test(stepRaw))) {
    target = back({ error: t('errors.invalid') });
  } else {
    try {
      const asked = {
        leaveRequestId,
        onBehalfOfEmploymentId: approver,
        decision,
        rejectReason: String(formData.get('rejectReason') ?? '') || undefined,
        note: String(formData.get('note') ?? ''),
        expectedStepIndex: stepRaw === '' ? null : Number(stepRaw),
      } as const;
      const outcome = await decideLeaveOnBehalf(s, asked).catch((e: unknown) => {
        // 8c6b510b — this page has one Approve and one Reject for each leave. For a leave that is decided date by date they
        // answer for every date that still waits; the service says which leave that is.
        if (e instanceof LeaveDecidedByDateError) return decideLeaveDatesOnBehalf(s, asked);
        throw e;
      });
      target = back({ toast: outcome.status === 'pending' ? t('stepRecorded') : decision === 'approved' ? t('approvedToast') : t('rejectedToast') });
    } catch (e) {
      target = back({ error: await onBehalfErrorMessage(e) });
    }
  }
  redirect(target);
}

async function onBehalfErrorMessage(e: unknown): Promise<string> {
  const t = await getTranslations('leaveOnBehalf');
  if (e instanceof LeaveOnBehalfError) return t(`errors.${e.code}`);
  if (e instanceof LeaveStaleStepError) return t('errors.stale');
  if (e instanceof MissingRejectReasonError) return t('errors.rejectReason');
  return localizeLeaveError(e);
}
