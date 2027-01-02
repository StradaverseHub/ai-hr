import Link from 'next/link';
import {getLocale, getTranslations} from 'next-intl/server';
import {WorkbookExportForm} from '@/app/payroll/transaction-view/workbook-export-form';
import {Pager} from '@/components/pager';
import {Button, Card, Field, PageHeader, SectionHeader, inputCls, pageWideCls} from '@/components/ui';
import {isModuleEnabled} from '@/core/entitlements';
import {CLOSE_STATUSES} from '@/lib/attendance-close';
import {payPeriodText, type AttendancePaySay} from '@/lib/attendance-pay-text';
import {requireAdmin, requireModule} from '@/lib/authz';
import {formatDmy} from '@/lib/date-display';
import {formatPayPeriodMonth} from '@/lib/hr-date';
import {keysetPageState, parseKeysetPageQuery} from '@/lib/pagination';
import {CLOSE_STATUS_EMPLOYEES_MAX, attendancePayListPage} from '@/packs/attendance/service';
import {CloseAttendanceButton, CloseTicksBar} from './close-ticks';
import {AttendanceClosing} from './closing';
import {startAttendancePayExportAction} from './export-actions';
import {ATTENDANCE_PAY_PATH, attendancePayFilterOf, attendancePayHref, type AttendancePaySearch} from './filters';
import {AttendancePayTable} from './list-table';
import {attendancePayScope} from './scope';
import {AttendanceCloseCounts} from './status-counts';

/**
 * Board 77cc26d7 — Attendance > Attendance Payroll Results: what attendance gives to Payroll for one payroll month, one line per
 * employee. Every figure comes from attendancePayResultsTx (packs/attendance/pay-results.ts), composed of the readers Payroll
 * itself uses; this page adds and changes nothing.
 *
 * READS: the reader's companies, then in one transaction what the filters offer, one keyset page of employees with its capped count, and the
 * results and the closing status of those employees only, each a fixed number of statements whatever the size of the company
 * (test/77cc26d7-attendance-pay-scale). The numbers for each Attendance Status are about everybody, so they come after the page
 * (./status-counts.tsx).
 *
 * CLOSING: ticks, buttons and windows are ./closing.tsx, for who may close or unlock at a company of the list. `check` and `close` in the address
 * are a job that the bell told about: its window opens with the page (read there, in the browser).
 *
 * GUARD: requireAdmin, the Attendance module, and only the companies where the reader is an HR administrator (./scope.ts): the lists of
 * managers and employees never open here, also not for somebody who is HR in another company.
 */
export default async function AttendancePayrollResultsPage({searchParams}: {
  searchParams: Promise<AttendancePaySearch & {page?: string; size?: string; after?: string; before?: string; last?: string; count?: string}>;
}) {
  const s = await requireAdmin();
  await requireModule('attendance', s);
  const {scopeIds, nameOf, choices: companies} = await attendancePayScope(s);
  const [t, tClose, tNav, locale, sp] = await Promise.all([getTranslations('attendance.payResults'), getTranslations('attendance.closing'), getTranslations('nav'), getLocale(), searchParams]);
  const say = t as unknown as AttendancePaySay, pq = parseKeysetPageQuery({...sp, size: sp.size === 'all' ? '200' : sp.size});
  const {companyId, filter, inverted, params, payMonths} = attendancePayFilterOf(sp, scopeIds);

  const list = await attendancePayListPage(s, {...filter, payMonths, page: pq});
  const state = keysetPageState(pq, list, list.rows.map((row) => row.employmentId));
  // The file is a payroll workbook: it needs the Payroll module, and payroll rights, which HR administrators have in their companies.
  const canDownload = list.rows.length > 0 && !inverted && isModuleEnabled(s, 'payroll');
  const {closing} = list, closable = new Set([...closing.companyIds, ...closing.unlock]), may = closable.size > 0 && list.rows.length > 0;
  const scope = {search: {...params, month: filter.payMonth}, total: list.unknown ? null : list.total, period: closing.period, mayClose: may && closing.companyIds.length > 0, mayUnlock: may && closing.unlock.length > 0,
    notIncluded: closing.companyIds.length ? filter.companyIds.filter((id) => !closing.companyIds.includes(id)).map((id) => nameOf.get(id) ?? '') : []};
  const rows = list.rows.map((row) => ({...row, tick: row.results.some((result) => closable.has(result.companyId)), href: attendancePayHref(`${ATTENDANCE_PAY_PATH}/${row.employmentId}`, params), results: row.results.map((result, at) => ({company: nameOf.get(result.companyId) ?? '', result, state: row.close[at]}))}));
  const monthOption = (month: string) => {const period = list.periods.get(month), name = formatPayPeriodMonth(month, locale); return period ? t('filter.periodOption', {month: name, period: payPeriodText(period, say)}) : name;};
  const narrowed = filter.from || filter.to ? t('filter.narrowed', {from: filter.from ? formatDmy(filter.from) : t('filter.start'), to: filter.to ? formatDmy(filter.to) : t('filter.end')}) : null;
  // The list with another Attendance Status; the one that is chosen leads back to all of them.
  const {status: _chosen, ...others} = params, hrefs = Object.fromEntries(CLOSE_STATUSES.map((status) => [status, attendancePayHref(ATTENDANCE_PAY_PATH, {...others, ...(status === filter.status ? {} : {status})})])) as Record<(typeof CLOSE_STATUSES)[number], string>;
  const nothing = list.unknown === 'unsent' ? t('unsentUnknown') : list.unknown === 'status' ? tClose('listSlow') : list.unknown ? tClose('listMany', {max: CLOSE_STATUS_EMPLOYEES_MAX}) : t(filter.unsentOnly && !filter.status ? 'emptyUnsent' : 'empty');

  return (
    <div className={pageWideCls}>
      <PageHeader title={tNav('attendancePayrollResults')} description={t('description')} />
      <Card className="overflow-hidden" data-pay-results="">
        {/* No row has a gap with 2, 3 or 4 columns: the period, which is the longest choice, takes two of them. */}
        <form method="GET" className="grid items-end gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" data-pay-filters="">
          <Field label={t('filter.company')}>
            <select name="company" defaultValue={companyId ?? ''} className={inputCls}>
              <option value="">{t('filter.allCompanies')}</option>{companies.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
            </select>
          </Field>
          <Field label={t('filter.department')}>
            <select name="department" defaultValue={filter.departmentId ?? ''} className={inputCls}>
              <option value="">{t('filter.allDepartments')}</option>{list.departments.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
            </select>
          </Field>
          <Field label={t('filter.employee')}><input type="search" name="q" defaultValue={filter.q ?? ''} placeholder={t('filter.employeeHint')} className={inputCls} /></Field>
          <Field label={tClose('title')}>
            <select name="status" defaultValue={filter.status ?? ''} className={inputCls}>
              <option value="">{tClose('all')}</option>{CLOSE_STATUSES.map((status) => <option key={status} value={status}>{tClose(`status.${status}`)}</option>)}
            </select>
          </Field>
          <Field label={t('filter.period')} className="sm:col-span-2">
            <select name="month" defaultValue={filter.payMonth} className={inputCls}>{payMonths.map((month) => <option key={month} value={month}>{monthOption(month)}</option>)}</select>
          </Field>
          <Field label={t('filter.from')}><input type="date" name="from" defaultValue={sp.from ?? ''} className={inputCls} /></Field>
          <Field label={t('filter.to')}><input type="date" name="to" defaultValue={sp.to ?? ''} className={inputCls} /></Field>
          <Field label={t('filter.show')} className="xl:col-span-2">
            <select name="show" defaultValue={filter.unsentOnly ? 'unsent' : ''} className={inputCls}><option value="">{t('filter.all')}</option><option value="unsent">{t('filter.unsent')}</option></select>
          </Field>
          <div><Button type="submit" variant="secondary">{t('filter.apply')}</Button></div>
        </form>
        {inverted && <p role="alert" className="px-4 pb-3 text-sm text-destructive">{t('filter.inverted')}</p>}
        {narrowed && <p className="px-4 pb-3 text-sm text-muted-foreground" data-pay-narrowed="">{narrowed}</p>}
        <AttendanceClosing scope={scope}>
          {/* One block, so that no look puts the page control beside the filters, which need the whole width: it stands above its table. */}
          <div>
            <AttendanceCloseCounts query={new URLSearchParams({...others, month: filter.payMonth}).toString()} hrefs={hrefs} status={filter.status} max={CLOSE_STATUS_EMPLOYEES_MAX} />
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pr-4">
              <SectionHeader className="border-b-0" title={t('listTitle')} count={list.unknown ? undefined : list.total.count} countCapped={list.total.capped} subtitle={canDownload ? t('downloadHint') : undefined} />
              <div className="flex flex-wrap items-center gap-2 py-2 pl-4">
                {canDownload && <>
                  <Button asChild variant="ghost" size="sm"><Link href="/payroll/transaction-view/workbooks?tab=attendance">{t('files')}</Link></Button>
                  <WorkbookExportForm action={startAttendancePayExportAction}>
                    {Object.entries({...params, month: filter.payMonth}).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
                    <Button type="submit" variant="outline" size="sm">{t('download')}</Button>
                  </WorkbookExportForm>
                </>}
                <CloseAttendanceButton />
              </div>
            </div>
            <CloseTicksBar />
            {!list.unknown && <Pager basePath={ATTENDANCE_PAY_PATH} params={params} state={state} maxPageSize={200} />}
            {rows.length ? <AttendancePayTable rows={rows} showCompany={filter.companyIds.length > 1} ticks={may} /> : <p className="border-t border-border p-4 text-sm text-muted-foreground" data-pay-empty={list.unknown ?? 'none'}>{nothing}</p>}
          </div>
        </AttendanceClosing>
      </Card>
    </div>
  );
}
