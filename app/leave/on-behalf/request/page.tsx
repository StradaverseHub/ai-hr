import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { isAdmin } from '@/lib/authz';
import { applicationStatusHref, parseApplicationStatusQuery } from '@/lib/leave-application-status';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { scopedSession } from '@/lib/scope';
import { Card, PageHeader, pageWideCls } from '@/components/ui';
import { leaveOnBehalfApplicant, leaveOnBehalfPurposesHeld } from '@/packs/leave/service';
import { leaveRequestScreen } from '@/app/leave/leave-request-screen';
import { loadMyLeave } from '@/app/leave/my-leave-data';
import { previewLeaveOnBehalfApprovalFlowAction, requestLeaveOnBehalfAction } from '../actions';
import { LeaveOnBehalfBanner, LeaveOnBehalfPicker, parseAfter, parseQuery } from '../picker';

const PAGE = '/leave/on-behalf/request';
type Search = { q?: string; after?: string; employee?: string | string[]; leaveYear?: string | string[]; why?: string | string[] };

/**
 * Board 60c7dca0 — Leave › HR › Request on Behalf. Step one: choose an employee (search among the active employees of
 * the companies where the caller holds `leave.apply_on_behalf`). Step two (board 8c6b510b): that employee's own Leave Request
 * screen, app/leave/leave-request-screen.tsx, under a banner that names them: their balance cards with the leave year, Apply
 * Leave with the days beside each type and the credits behind Replacement Leave, and their upcoming leave. Filing runs the
 * unchanged requestLeave (same checks, balance and approval chain; never auto-approved) and records the caller as the
 * submitter, which the employee, the approvers and history all show.
 *
 * Nothing here is the caller's own: `employee` is authorised first, every read is keyed by that employment, and an employee
 * who is missing or may not be chosen is not found.
 */
export default async function LeaveRequestOnBehalfPage({ searchParams }: { searchParams: Promise<Search> }) {
  const { s, scopeIds } = await scopedSession(), sp = await searchParams;
  const t = await getTranslations('leaveOnBehalf');
  const header = (description: string) => <PageHeader title={t('requestTitle')} description={description} />;
  const notAllowed = () => <div className={pageWideCls}>{header(t('requestHelp'))}<Card className="p-5"><p className="text-sm text-muted-foreground">{t('noPermission')}</p></Card></div>;
  const mayApply = async () => (await leaveOnBehalfPurposesHeld(s)).has('request');
  if (!sp.employee) {
    if (!(await mayApply())) return notAllowed();
    return <div className={pageWideCls + ' space-y-5'}>{header(t('requestHelp'))}
      <LeaveOnBehalfPicker s={s} purpose="request" basePath={PAGE} query={parseQuery(sp.q)} after={parseAfter(sp.after)} chooseParam="employee" />
    </div>;
  }
  // One question decides about this employee. Only a refusal asks whether the caller may apply for anybody at all.
  const subject = typeof sp.employee === 'string' ? await leaveOnBehalfApplicant(s, sp.employee) : null;
  if (!subject) return (await mayApply()) ? notFound() : notAllowed();
  const locale = await getLocale(), nav = await getTranslations('nav');
  const leaveYear = typeof sp.leaveYear === 'string' ? sp.leaveYear : undefined;
  const data = await loadMyLeave({
    session: s, scopeIds: undefined, me: { employmentId: subject.employmentId }, sp: { leaveYear }, locale, today: todayInKualaLumpur(),
    onBehalf: { readable: subject.leaveVisible },
  });
  // Application Status is HR's, and lists the companies chosen at the top of the page.
  const statusHref = isAdmin(s) && scopeIds.includes(subject.companyId)
    ? applicationStatusHref(parseApplicationStatusQuery({ q: subject.employeeCode ?? subject.name.slice(0, 100), company: subject.companyId, status: 'all' }))
    : null;
  return (
    <div className={pageWideCls + ' space-y-5'}>
      {header(t('requestSameRules'))}
      <LeaveOnBehalfBanner name={subject.name} employeeCode={subject.employeeCode} company={subject.company} changeHref={PAGE} />
      {await leaveRequestScreen({
        session: s,
        employmentId: subject.employmentId,
        data,
        locale,
        address: { path: PAGE, keep: { employee: subject.employmentId }, leaveYear, why: typeof sp.why === 'string' ? sp.why : undefined },
        form: { submitAction: requestLeaveOnBehalfAction, approvalFlowAction: previewLeaveOnBehalfApprovalFlowAction },
        onBehalf: { name: subject.name, readable: subject.leaveVisible },
        betweenCards: statusHref && (
          <p className="text-sm text-muted-foreground" data-testid="leave-application-status-line">
            {t.rich('statusLine', {
              name: subject.name,
              screen: nav('leaveApplicationStatus'),
              link: (chunks) => <Link href={statusHref} className="font-medium text-primary underline-offset-2 hover:underline">{chunks}</Link>,
            })}
          </p>
        ),
      })}
    </div>
  );
}
