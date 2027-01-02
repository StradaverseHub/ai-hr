import { getTranslations } from 'next-intl/server';
import type { SessionContext } from '@/db/client';
import { AttendanceWorkflowProgress } from '@/components/attendance-workflow-progress';
import { overtimeDeductionRuleText } from '@/components/overtime-deduction-text';
import { attendanceAskedAfter } from '@/lib/attendance-source-turn';
import { onBehalfHref, type OnBehalfQuery } from '@/lib/attendance-on-behalf-query';
import { listAttendanceCorrections, resolveApprovedOt, type OnBehalfApprover, type OnBehalfRequest } from '@/packs/attendance/service';
import { decideCorrectionAction } from '../../actions';
import { OnBehalfDecisionForm } from './on-behalf-client';

type Correction = Awaited<ReturnType<typeof listAttendanceCorrections>>[number];

/** Who is asked once this approver has approved: the rest of the same level first, then the next level; empty at the end. */
function askedNext(workflow: NonNullable<Correction['workflow']>, slot: string, hr: string): string[] {
  const stage = workflow.effectiveStages[workflow.currentStage], next = workflow.effectiveStages[workflow.currentStage + 1];
  if (!stage) return [];
  const name = (actor: { kind: string; name: string }) => actor.kind === 'hr_admin' ? hr : actor.name;
  const same = attendanceAskedAfter(stage, slot, workflow.participantDecisions.filter(d => d.stageIndex === workflow.currentStage), workflow.routingVersion);
  if (same.length) return stage.approvers.filter(actor => actor.slot && same.includes(actor.slot)).map(name);
  return next ? [...new Set([...next.approvers.map(name), ...(next.hrAlternative ? [hr] : [])])] : [];
}

/** 1d8bcf8e — one waiting request opened under its row: the details Approvals shows, and the decision for the assigned
 *  approver. Reads only this request; the decision is proved again by the service. */
export async function OnBehalfReview({ s, query, approver, request, focusId }: {
  s: SessionContext; query: OnBehalfQuery; approver: OnBehalfApprover; request: OnBehalfRequest; focusId: string;
}) {
  const [t, h, d] = await Promise.all([getTranslations('attendanceApproveOnBehalf'), getTranslations('attendanceHistory'), getTranslations('attendance.minuteDeduction')]);
  const [row] = await listAttendanceCorrections(s, { status: 'pending', requestIds: [request.correctionId] });
  if (!row) return <p role="status" className="p-4 text-sm">{t('gone')}</p>;
  const minutes = (value: number | null | undefined) => value == null ? h('notRecorded') : h('durationMinutes', { minutes: value });
  const previewOt = row.requestedOtMinutes == null || row.otApprovalCalculation == null || (row.systemOtMinutes == null && row.otApprovalCalculation !== 'requested')
    ? null : resolveApprovedOt(row.requestedOtMinutes, row.systemOtMinutes, row.otApprovalCalculation);
  const next = row.workflow ? askedNext(row.workflow, request.slot, h('hrApprover')) : [];
  const fact = (name: string, value: React.ReactNode) => <div className="min-w-0"><dt className="inline text-muted-foreground">{name}: </dt><dd className="inline whitespace-pre-wrap [overflow-wrap:anywhere]">{value}</dd></div>;
  return (
    <div className="grid gap-x-8 gap-y-4 rounded-lg border border-border bg-card p-4 text-sm @3xl:grid-cols-[minmax(0,4fr)_minmax(0,5fr)]" data-testid="on-behalf-review">
      <div className="min-w-0 space-y-2.5">
        <dl className="space-y-2.5">
          {(row.proposedCheckIn || row.proposedCheckOut) && fact(t('proposedTimes'), t('times', { from: row.proposedCheckIn?.slice(0, 5) ?? h('notRecorded'), to: row.proposedCheckOut?.slice(0, 5) ?? h('notRecorded') }))}
          {row.requestedOtMinutes != null && <>
            {fact(h('requestedOt'), minutes(row.requestedOtMinutes))}
            {fact(h('recordedOvertime'), minutes(row.systemOtMinutes))}
            {fact(h('previewOvertime'), minutes(previewOt))}
            {row.minuteDeduction && fact(d('label'), <>{overtimeDeductionRuleText(d, row.minuteDeduction)}<span className="block text-muted-foreground">{d('ruleAfterApproval')}</span></>)}
          </>}
          {fact(h('reason'), row.reason ?? h('notRecorded'))}
        </dl>
        {row.hasAttachment && <a href={`/attendance/requests/attachment/${row.id}`} className="inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-4 sm:min-h-0">{h('attachment')}</a>}
        <p className="text-muted-foreground">{t('assigned', { name: approver.name })} {next.length ? t('nextStep', { names: next.join(' / ') }) : t('lastStep')}</p>
        {row.workflow && <details><summary className="min-h-11 cursor-pointer py-3 text-primary sm:min-h-0 sm:py-0">{h('progress')}</summary><div className="pt-3"><AttendanceWorkflowProgress workflow={row.workflow} status={row.status} /></div></details>}
      </div>
      <OnBehalfDecisionForm
        action={decideCorrectionAction}
        focusId={focusId}
        fields={{ correctionId: request.correctionId, workflowStage: String(request.stageIndex), workflowParticipant: request.slot, onBehalfOf: approver.employmentId, returnTo: onBehalfHref(query, { review: null }) }}
      />
    </div>
  );
}
