import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { scopedSession } from '@/lib/scope';
import { Card, PageHeader, pageWideCls } from '@/components/ui';
import { RequestLeaveDialog } from '@/components/leave/request-leave-dialog';
import { listEligibleLeaveTypesFor } from '@/core/read';
import { leaveOnBehalfPerson, leaveOnBehalfPurposesHeld, listActiveLeaveReasons } from '@/packs/leave/service';
import { previewLeaveDeductionAction, leaveApplySummaryAction } from '@/app/leave/actions';
import { previewLeaveOnBehalfApprovalFlowAction, requestLeaveOnBehalfAction } from '../actions';
import { LeaveOnBehalfBanner, LeaveOnBehalfPicker, parseAfter, parseQuery } from '../picker';

/**
 * Board 60c7dca0 — Leave › HR › Request on Behalf. Step one: choose an employee (search among the active employees of
 * the companies where the caller holds `leave.apply_on_behalf`). Step two: the SAME Request Leave form for that
 * employee under a banner. Filing runs the unchanged requestLeave (same checks, balance and approval chain; never
 * auto-approved) and records the caller as the submitter, which the employee, the approvers and history all show.
 */
export default async function LeaveRequestOnBehalfPage({ searchParams }: { searchParams: Promise<{ q?: string; after?: string; employee?: string }> }) {
  const { s } = await scopedSession(), sp = await searchParams;
  const t = await getTranslations('leaveOnBehalf');
  const header = <PageHeader title={t('requestTitle')} description={t('requestHelp')} />;
  const held = await leaveOnBehalfPurposesHeld(s);
  if (!held.has('request')) return <div className={pageWideCls}>{header}<Card className="p-5"><p className="text-sm text-muted-foreground">{t('noPermission')}</p></Card></div>;
  if (sp.employee) {
    const subject = await leaveOnBehalfPerson(s, 'request', sp.employee);
    if (!subject) notFound();
    const types = await listEligibleLeaveTypesFor(s, subject.employmentId, await getLocale());
    const options = types.map((lt) => ({
      id: lt.id,
      label: lt.name,
      durations: lt.durations ?? null,
      code: lt.code,
      applyNotice: (lt.customMessages as Record<string, string> | null)?.applyNotice ?? null,
      borrowsBalance: lt.balanceSourceTypeId != null,
      reasonRule: lt.reasonRule,
      shortNotice: lt.shortNotice,
    }));
    // f03e1456 — the same form offers the same reason choices as the employee's own (Leave Settings > Leave Reasons):
    // one read, only when the form is shown. Empty until HR adds the first reason, and then the form keeps its typed box.
    const reasons = options.length ? await listActiveLeaveReasons(s) : [];
    return <div className={pageWideCls + ' space-y-5'}>{header}
      <LeaveOnBehalfBanner name={subject.name} employeeCode={subject.employeeCode} company={subject.company} changeHref="/leave/on-behalf/request" />
      <Card className="space-y-3 p-5">
        <p className="text-sm text-muted-foreground">{t('requestSameRules')}</p>
        {options.length ? (
          <RequestLeaveDialog
            key={subject.employmentId}
            ownEmploymentId={subject.employmentId}
            types={options}
            submitAction={requestLeaveOnBehalfAction}
            previewAction={previewLeaveDeductionAction}
            summaryAction={leaveApplySummaryAction}
            approvalFlowAction={previewLeaveOnBehalfApprovalFlowAction}
            reasons={reasons}
          />
        ) : <p className="text-sm">{t('noLeaveTypes')}</p>}
      </Card>
    </div>;
  }
  return <div className={pageWideCls + ' space-y-5'}>{header}
    <LeaveOnBehalfPicker s={s} purpose="request" basePath="/leave/on-behalf/request" query={parseQuery(sp.q)} after={parseAfter(sp.after)} chooseParam="employee" />
  </div>;
}
