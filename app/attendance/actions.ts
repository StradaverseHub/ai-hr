'use server';
import { attendanceWorkflowErrorMessage } from '@/lib/attendance-workflow-error-message';

import { publicErrorMessage } from '@/lib/public-error';
import { getTranslations } from 'next-intl/server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getSession } from '@/lib/session';
import { decideAttendanceCorrection, MissingAttendanceRejectReasonError } from '@/core/attendance';
import type { AttendanceSubmissionResult } from '@/components/attendance-submission-form';
import { requestsClientNavigation } from '@/lib/action-navigation';
import { onBehalfReturnHref } from '@/lib/attendance-on-behalf-query';

/** An address with a message for the toast of the page it opens. */
const withFeedback = (href: string, key: 'toast' | 'error', message: string) => `${href}${href.includes('?') ? '&' : '?'}${key}=${encodeURIComponent(message)}`;

/**
 * One decision for every screen that decides an attendance request. Approve On Behalf (96a54ed2, 1d8bcf8e) posts the designated
 * approver, its one remarks box and its own address: the service re-proves the key and the on-behalf slot, and the answer goes
 * back to the same filters with the same approver open. A submission that navigates itself (lib/action-navigation.ts) is told
 * where to go, or why it was refused, instead of being redirected: the app frame is not drawn again and a refused form keeps
 * what was typed.
 */
export async function decideCorrectionAction(formData: FormData): Promise<AttendanceSubmissionResult> {
  const s = await getSession();
  const onBehalfRaw = String(formData.get('onBehalfOf') ?? '');
  const onBehalfOf = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(onBehalfRaw) ? onBehalfRaw.toLowerCase() : undefined;
  const inApp = onBehalfOf !== undefined && requestsClientNavigation(formData);
  const back = onBehalfOf ? onBehalfReturnHref(formData.get('returnTo'), onBehalfOf) : formData.get('returnTo') === '/attendance/application-history/visible'
    ? '/attendance/application-history/visible' : '/attendance';
  const decision = String(formData.get('decision')) as 'approved' | 'rejected', remarks = String(formData.get('remarks') ?? '');
  // One box serves both decisions there; what was typed is the reason of a rejection.
  const typedReason = onBehalfOf !== undefined && decision === 'rejected' && !formData.get('rejectReason');
  let outcomeStatus: string = decision;
  try {
    const outcome = await decideAttendanceCorrection(s, {
      correctionId: String(formData.get('correctionId')),
      decision,
      rejectReason: typedReason ? remarks : String(formData.get('rejectReason') ?? ''),
      remarks: typedReason ? '' : remarks,
      expectedStageIndex: formData.get('workflowStage') ? Number(formData.get('workflowStage')) : undefined, expectedParticipantSlot: String(formData.get('workflowParticipant') ?? '') || undefined,
      ...(onBehalfOf ? { onBehalfOfEmploymentId: onBehalfOf } : {}),
    });
    outcomeStatus = outcome.status;
  } catch (e) {
    const error = e instanceof MissingAttendanceRejectReasonError ? (await getTranslations('attendance'))('rejectRequired') : await attendanceWorkflowErrorMessage(e);
    if (inApp) return { error };
    redirect(withFeedback(back, 'error', error));
  }
  const t = await getTranslations('attendanceHistory');
  const done = withFeedback(back, 'toast', outcomeStatus === 'pending' ? t('stageRecorded') : t('finalOutcome', { status: t(`statuses.${outcomeStatus}`) }));
  if (inApp) return { navigate: done, refreshShellApprovals: true };
  for (const path of ['/attendance', '/attendance/application-history', '/attendance/application-history/visible', '/approvals', '/attendance/request-status', '/attendance/on-behalf/approve']) revalidatePath(path);
  revalidatePath('/attendance/application-history/[id]', 'page');
  redirect(done);
}

