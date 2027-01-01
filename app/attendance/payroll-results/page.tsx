import Link from 'next/link';
import {getLocale, getTranslations} from 'next-intl/server';
import {WorkbookExportForm} from '@/app/payroll/transaction-view/workbook-export-form';
import {Pager} from '@/components/pager';
import {Button, Card, Field, PageHeader, SectionHeader, inputCls, pageWideCls} from '@/components/ui';
import {isModuleEnabled} from '@/core/entitlements';
import {listCompanies, payrollAdminCompanies} from '@/core/read';
import {payPeriodText, type AttendancePaySay} from '@/lib/attendance-pay-text';
import {requireModule} from '@/lib/authz';
import {formatDmy} from '@/lib/date-display';
import {formatPayPeriodMonth} from '@/lib/hr-date';
import {keysetPageState, parseKeysetPageQuery} from '@/lib/pagination';
import {scopedAdmin} from '@/lib/scope';
import {attendancePayFilters, attendancePayListPage} from '@/packs/attendance/service';
import {startAttendancePayExportAction} from './export-actions';
import {ATTENDANCE_PAY_PATH, attendancePayFilterOf, attendancePayHref, type AttendancePaySearch} from './filters';
import {AttendancePayTable} from './list-table';

/**
 * Board 77cc26d7 — Attendance > Attendance Payroll Results: what attendance gives to Payroll for one payroll month, one line per
 * employee. Every figure comes from attendancePayResultsTx (packs/attendance/pay-results.ts), composed of the readers Payroll
 * itself uses; this page adds and changes nothing.
 *
 * READS: the companies, what the filters offer, one keyset page of employees with its capped count, and the results of those
 * employees only, each a fixed number of statements whatever the size of the company (test/77cc26d7-attendance-pay-scale).
 *
 * GUARD: scopedAdmin, and the Attendance module. An HR Admin role counts only in the companies it was given for, so the lists of
 * managers and employees never open here. Pay Items and amounts show only for companies whose payroll the reader administers.
 */
export default async function AttendancePayrollResultsPage({searchParams}: {
  searchParams: Promise<AttendancePaySearch & {page?: string; size?: string; after?: string; before?: string; last?: string; count?: string}>;
}) {
  const {s, scopeIds} = await scopedAdmin();
  await requireModule('attendance', s);
  const [t, tNav, locale, sp] = await Promise.all([getTranslations('attendance.payResults'), getTranslations('nav'), getLocale(), searchParams]);
  const say = t as unknown as AttendancePaySay, pq = parseKeysetPageQuery({...sp, size: sp.size === 'all' ? '200' : sp.size});
  const {companyId, filter, inverted, params, payMonths} = attendancePayFilterOf(sp, scopeIds);

  const [allCompanies, choices, list, payroll] = await Promise.all([
    listCompanies(s, {adminOnly: true}), attendancePayFilters(s, {companyIds: filter.companyIds, payMonth: filter.payMonth, payMonths}), attendancePayListPage(s, {...filter, page: pq}),
    isModuleEnabled(s, 'payroll') ? payrollAdminCompanies(s) : Promise.resolve([]),
  ]);
  const companies = allCompanies.filter((one) => scopeIds.includes(one.id)), nameOf = new Map(companies.map((one) => [one.id, one.name]));
  const state = keysetPageState(pq, list, list.rows.map((row) => row.employmentId));
  // The file is a payroll workbook: it is offered only where every company in it is one the reader runs payroll for.
  const canDownload = list.rows.length > 0 && !inverted && filter.companyIds.every((id) => payroll.some((one) => one.id === id));
  const rows = list.rows.map((row) => ({...row, href: attendancePayHref(`${ATTENDANCE_PAY_PATH}/${row.employmentId}`, params), results: row.results.map((result) => ({company: nameOf.get(result.companyId) ?? '', result}))}));
  const monthOption = (month: string) => {const period = choices.periods.get(month), name = formatPayPeriodMonth(month, locale); return period ? t('filter.periodOption', {month: name, period: payPeriodText(period, say)}) : name;};
  const narrowed = filter.from || filter.to ? t('filter.narrowed', {from: filter.from ? formatDmy(filter.from) : t('filter.start'), to: filter.to ? formatDmy(filter.to) : t('filter.end')}) : null;

  return (
    <div className={pageWideCls}>
      <PageHeader title={tNav('attendancePayrollResults')} description={t('description')} />
      <Card className="overflow-hidden" data-pay-results="">
        <form method="GET" className="grid items-end gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label={t('filter.company')}>
            <select name="company" defaultValue={companyId ?? ''} className={inputCls}>
              <option value="">{t('filter.allCompanies')}</option>{companies.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
            </select>
          </Field>
          <Field label={t('filter.department')}>
            <select name="department" defaultValue={filter.departmentId ?? ''} className={inputCls}>
              <option value="">{t('filter.allDepartments')}</option>{choices.departments.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
            </select>
          </Field>
          <Field label={t('filter.employee')}><input type="search" name="q" defaultValue={filter.q ?? ''} placeholder={t('filter.employeeHint')} className={inputCls} /></Field>
          <Field label={t('filter.period')}>
            <select name="month" defaultValue={filter.payMonth} className={inputCls}>{payMonths.map((month) => <option key={month} value={month}>{monthOption(month)}</option>)}</select>
          </Field>
          <Field label={t('filter.from')}><input type="date" name="from" defaultValue={sp.from ?? ''} className={inputCls} /></Field>
          <Field label={t('filter.to')}><input type="date" name="to" defaultValue={sp.to ?? ''} className={inputCls} /></Field>
          <Field label={t('filter.show')}>
            <select name="show" defaultValue={filter.unsentOnly ? 'unsent' : ''} className={inputCls}><option value="">{t('filter.all')}</option><option value="unsent">{t('filter.unsent')}</option></select>
          </Field>
          <div><Button type="submit" variant="secondary">{t('filter.apply')}</Button></div>
        </form>
        {inverted && <p role="alert" className="px-4 pb-3 text-sm text-destructive">{t('filter.inverted')}</p>}
        {narrowed && <p className="px-4 pb-3 text-sm text-muted-foreground" data-pay-narrowed="">{narrowed}</p>}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pr-4">
          <SectionHeader className="border-b-0" title={t('listTitle')} count={list.unsentUnknown ? undefined : list.total.count} countCapped={list.total.capped} />
          {canDownload && (
            <div className="flex items-center gap-2 py-2 pl-4">
              <Button asChild variant="ghost" size="sm"><Link href="/payroll/transaction-view/workbooks?tab=attendance">{t('files')}</Link></Button>
              <WorkbookExportForm action={startAttendancePayExportAction}>
                {Object.entries({...params, month: filter.payMonth}).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
                <Button type="submit" variant="outline" size="sm">{t('download')}</Button>
              </WorkbookExportForm>
            </div>
          )}
        </div>
        {!list.unsentUnknown && <Pager basePath={ATTENDANCE_PAY_PATH} params={params} state={state} maxPageSize={200} />}
        {rows.length ? <AttendancePayTable rows={rows} showCompany={filter.companyIds.length > 1} /> : <p className="border-t border-border p-4 text-sm text-muted-foreground">{t(list.unsentUnknown ? 'unsentUnknown' : filter.unsentOnly ? 'emptyUnsent' : 'empty')}</p>}
      </Card>
    </div>
  );
}
