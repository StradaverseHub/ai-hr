import 'server-only';
import type { ReactNode } from 'react';
import Form from 'next/form';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { Badge, Card, btnGhost, inputCls, tableDateCls, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import { adminCompanies } from '@/core/read';
import type { SessionContext } from '@/db/client';
import { isCalendarDate } from '@/lib/calendar-date';
import { formatDmy } from '@/lib/date-display';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { addDaysIso } from '@/lib/roster-month';
import { listOvertimeClaimApplications, type OvertimeClaimApplicationKind } from '@/packs/attendance/service';
import { OVERTIME_CLAIM_HREF, overtimeClaimHref } from './navigation';

const AFTER = /^(\d{4}-\d{2}-\d{2})~([0-9a-f-]{36})$/i;
/** A first look goes back this far, so it reads one month of requests and not every one ever filed. */
const DAYS_BACK = 30;
const STATUS_TONE: Record<string, 'success' | 'warning' | 'danger' | 'default'> = { approved: 'success', pending: 'warning', rejected: 'danger' };
type Status = 'pending' | 'approved' | 'rejected' | 'cancelled';

/**
 * The Applications tab (board b0cdd1da): each overtime request, or each worked date of a Replacement Credit request, with the template
 * version that decided it. A request filed before the check has no record and says so.
 */
export async function OvertimeClaimApplications({ session, asked }: { session: SessionContext; asked: { kind?: string; company?: string; from?: string; to?: string; q?: string; after?: string } }) {
  const t = await getTranslations('overtimeClaim');
  const kind: OvertimeClaimApplicationKind = asked.kind === 'replacement' ? 'replacement' : 'overtime';
  const from = asked.from && isCalendarDate(asked.from) ? asked.from : addDaysIso(todayInKualaLumpur(), -DAYS_BACK), to = asked.to && isCalendarDate(asked.to) ? asked.to : undefined;
  const cursor = AFTER.exec(asked.after ?? '');
  const companies = await adminCompanies(session), chosen = companies.find((company) => company.id === asked.company);
  const { rows, next } = await listOvertimeClaimApplications(session, {
    kind, companyIds: chosen ? [chosen.id] : companies.map((company) => company.id), from, to, search: asked.q, after: cursor && isCalendarDate(cursor[1]) ? { date: cursor[1], id: cursor[2] } : null,
  });
  const view = { tab: 'applications', kind: kind === 'overtime' ? undefined : kind, company: chosen?.id, from, to, q: asked.q };
  return (
    <>
      <Form action={OVERTIME_CLAIM_HREF} className="flex flex-wrap items-end gap-2" role="search">
        <input type="hidden" name="tab" value="applications" />
        <Labelled label={t('applications.kind')}><select name="kind" defaultValue={kind} className={`${inputCls} w-full sm:w-56`}>
          <option value="overtime">{t('applications.overtime')}</option><option value="replacement">{t('applications.replacement')}</option>
        </select></Labelled>
        <Labelled label={t('list.companies')}><select name="company" defaultValue={chosen?.id ?? ''} className={`${inputCls} w-full sm:w-52`}>
          <option value="">{t('applications.allMine')}</option>{companies.map((company) => <option key={company.id} value={company.id}>{company.name}</option>)}
        </select></Labelled>
        <Labelled label={t('applications.from')}><input type="date" name="from" defaultValue={from} required className={inputCls} /></Labelled>
        <Labelled label={t('applications.to')}><input type="date" name="to" defaultValue={to ?? ''} className={inputCls} /></Labelled>
        <Labelled label={t('applications.employee')}><input name="q" defaultValue={asked.q ?? ''} maxLength={100} placeholder={t('applications.search')} className={`${inputCls} w-full sm:w-56`} /></Labelled>
        <button type="submit" className={btnGhost}>{t('list.show')}</button>
      </Form>
      {rows.length === 0 ? <Card className="p-6 text-sm text-muted-foreground">{t('applications.empty')}</Card> : (
        <div className={tableWrapCls}>
          <table className="w-full min-w-[60rem] text-sm" data-claim-applications={kind}>
            <thead className={theadCls}><tr>
              {(['date', 'employee', 'company', 'submitted', 'status', 'template', 'entitlement', 'result'] as const).map((column) => <th key={column} scope="col" className={thCls}>{t(`applications.${column}`)}</th>)}
            </tr></thead>
            <tbody className={tbodyCls}>
              {rows.map(({ id, workedDate, submittedAt, status, employee, employeeCode, company, decision }) => (
                <tr key={id} className="align-top">
                  <td className={`px-3 py-2 ${tableDateCls}`}>{formatDmy(workedDate)}</td>
                  <td className="px-3 py-2">{employee}<div className="text-xs text-muted-foreground">{employeeCode ?? ''}</div></td>
                  <td className="px-3 py-2">{company}</td>
                  <td className={`px-3 py-2 ${tableDateCls}`}>{formatDmy(submittedAt)}</td>
                  <td className="px-3 py-2"><Badge variant={STATUS_TONE[status] ?? 'default'}>{t(`applications.statuses.${status as Status}`)}</Badge></td>
                  <td className="px-3 py-2">
                    {decision === null ? <span className="text-muted-foreground" data-claim-not-recorded>{t('applications.notRecorded')}</span>
                      : !decision.matched ? t('list.noMatch')
                      : decision.template ? <>{decision.template.name}<div className="text-xs text-muted-foreground">{t('applications.version', { code: decision.template.code, version: decision.template.version })}</div></>
                      : t('applications.otherTemplate')}
                    {decision && (decision.shift || decision.scheduleGroup) && <div className="text-xs text-muted-foreground">{[decision.scheduleGroup, decision.shift].filter(Boolean).join(' · ')}</div>}
                  </td>
                  <td className="px-3 py-2">{decision ? t(`entitlement.${decision.entitlement}`) : '—'}</td>
                  <td className="px-3 py-2">{decision ? t(decision.result === 'pay_kept' ? 'applications.payKept' : 'applications.allowed') : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {(cursor || next) && (
        <nav aria-label={t('list.pages')} className="flex gap-4 text-sm">
          {cursor && <Link href={overtimeClaimHref(view)} className="text-primary hover:underline">{t('list.firstPage')}</Link>}
          {next && <Link href={overtimeClaimHref({ ...view, after: `${next.date}~${next.id}` })} className="text-primary hover:underline">{t('list.nextPage')}</Link>}
        </nav>
      )}
      <p className="text-xs text-muted-foreground">{t('applications.footer')}</p>
    </>
  );
}
const Labelled = ({ label, children }: { label: string; children: ReactNode }) => <label className="flex min-w-0 flex-col gap-1 text-xs font-medium text-muted-foreground">{label}{children}</label>;
