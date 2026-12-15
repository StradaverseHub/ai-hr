import Link from 'next/link';
import {getLocale, getTranslations} from 'next-intl/server';
import {Card, Field, btnPrimary, inputCls, pageWideCls} from '@/components/ui';
import {Pager} from '@/components/pager';
import {SecurityPageHeader} from '@/app/admin/users/security-page';
import {ERROR_KINDS, ERROR_STATUSES} from '@/core/error-record';
import {errorRecordModules, searchErrorRecords} from '@/core/error-record-read';
import {explainError} from '@/lib/error-explanations';
import {keysetPageState, parseKeysetPageQuery} from '@/lib/pagination';
import {adminCompanyContextForPage} from '@/lib/scope';
import {requireGroupAdministration} from '@/lib/security-center-authz';
import {errorFiltersFromParams, type ErrorSearchParams} from './filters';
import {formatErrorTime} from './format';

/**
 * Board a8305c22 — Security Center > Search Error ID. Group administrators search the tenant's error records by Error ID
 * (or an older DB- reference) or filter them, newest first with keyset paging and a capped count (ADR 0181).
 * Read-only: three statements (modules, one page, its capped count) plus the frame's cached company list.
 */
export default async function SearchErrorIdPage({searchParams}: {searchParams: Promise<ErrorSearchParams>}) {
  const session = await requireGroupAdministration();
  const t = await getTranslations('errorRecords');
  const locale = await getLocale();
  const sp = await searchParams;
  const {filters, invalidSearch, active} = errorFiltersFromParams(sp);
  // The definer reads at most 200 rows a page; "All" is offered nowhere on this list.
  const pq = parseKeysetPageQuery({...sp, size: sp.size === 'all' ? '200' : sp.size});
  const [modules, companies, read] = await Promise.all([
    errorRecordModules(session),
    adminCompanyContextForPage(session).then(context => context.allowed),
    invalidSearch ? null : searchErrorRecords(session, filters, pq),
  ]);
  const rows = read?.rows ?? [];
  const state = read ? keysetPageState(pq, read, rows.map(row => row.id)) : null;
  const filtered = Object.values(active).some(Boolean);
  return (
    <div className={pageWideCls}>
      <SecurityPageHeader title={t('title')} />
      <p className="mt-2 text-sm text-muted-foreground">{t('description')}</p>
      <Card className="mt-6">
        <form className="grid grid-cols-1 items-end gap-3 p-4 sm:grid-cols-3 lg:grid-cols-4" role="search" aria-label={t('searchLabel')}>
          <Field label={t('filters.errorId')}>
            <input name="q" defaultValue={active.q ?? ''} placeholder="ERR-8K3M-Q7TZ" className={inputCls} autoComplete="off" spellCheck={false} />
          </Field>
          <Field label={t('filters.from')}><input type="date" name="from" defaultValue={active.from ?? ''} className={inputCls} /></Field>
          <Field label={t('filters.to')}><input type="date" name="to" defaultValue={active.to ?? ''} className={inputCls} /></Field>
          <Field label={t('filters.module')}>
            <select name="module" defaultValue={active.module ?? ''} className={inputCls}>
              <option value="">{t('filters.all')}</option>
              {modules.map(module => <option key={module} value={module}>{module}</option>)}
            </select>
          </Field>
          <Field label={t('filters.screen')}>
            <input name="screen" defaultValue={active.screen ?? ''} placeholder="/admin/leave" className={inputCls} />
          </Field>
          <Field label={t('filters.kind')}>
            <select name="kind" defaultValue={active.kind ?? ''} className={inputCls}>
              <option value="">{t('filters.all')}</option>
              {ERROR_KINDS.map(kind => <option key={kind} value={kind}>{t(`kinds.${kind}`)}</option>)}
            </select>
          </Field>
          <Field label={t('filters.status')}>
            <select name="status" defaultValue={active.status ?? ''} className={inputCls}>
              <option value="">{t('filters.all')}</option>
              {ERROR_STATUSES.map(status => <option key={status} value={status}>{t(`statuses.${status}`)}</option>)}
            </select>
          </Field>
          <Field label={t('filters.company')}>
            <select name="company" defaultValue={active.company ?? ''} className={inputCls}>
              <option value="">{t('filters.all')}</option>
              {companies.map(company => <option key={company.id} value={company.id}>{company.name}</option>)}
            </select>
          </Field>
          <Field label={t('filters.user')}><input name="user" defaultValue={active.user ?? ''} className={inputCls} /></Field>
          <Field label={t('filters.employee')}><input name="employee" defaultValue={active.employee ?? ''} className={inputCls} /></Field>
          <Field label={t('filters.order')}>
            <select name="order" defaultValue={active.order ?? 'newest'} className={inputCls}>
              <option value="newest">{t('filters.newest')}</option>
              <option value="oldest">{t('filters.oldest')}</option>
            </select>
          </Field>
          <div className="flex items-center gap-3">
            <button type="submit" className={btnPrimary}>{t('filters.search')}</button>
            {filtered && <Link href="/admin/security-center/errors" className="text-sm text-primary hover:underline">{t('filters.clear')}</Link>}
          </div>
        </form>
      </Card>
      <Card className="mt-6 overflow-hidden">
        {invalidSearch ? (
          <p role="status" className="p-6 text-sm text-muted-foreground">{t('invalidSearch')}</p>
        ) : rows.length === 0 ? (
          <p role="status" className="p-6 text-sm text-muted-foreground">{filtered ? t('noMatch') : t('empty')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-left text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  {(['errorId', 'summary', 'module', 'kind', 'user', 'employee', 'company', 'occurredAt', 'status', 'action'] as const).map(column => (
                    <th key={column} scope="col" className="px-4 py-2 font-medium">{t(`columns.${column}`)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map(row => (
                  <tr key={row.id} className="border-t border-border/60 align-top">
                    <td className="whitespace-nowrap px-4 py-2 font-mono text-xs">{row.errorId}</td>
                    <td className="px-4 py-2">{t(`explanations.${explainError(row.kind, row.reasonCode).key}.summary`)}</td>
                    <td className="px-4 py-2">{row.module}</td>
                    <td className="px-4 py-2">{t(`kinds.${row.kind}`)}</td>
                    <td className="px-4 py-2">{row.userName ?? row.userEmail ?? t('none')}</td>
                    <td className="px-4 py-2">{row.employeeName ? `${row.employeeName}${row.employeeCode ? ` (${row.employeeCode})` : ''}` : t('none')}</td>
                    <td className="px-4 py-2">{row.companyName ?? t('none')}</td>
                    <td className="whitespace-nowrap px-4 py-2">{formatErrorTime(row.occurredAt, locale)}</td>
                    <td className="px-4 py-2">{t(`statuses.${row.status}`)}</td>
                    <td className="px-4 py-2">
                      <Link href={`/admin/security-center/errors/${row.id}`} className="text-primary hover:underline" aria-label={t('viewLabel', {id: row.errorId})}>{t('view')}</Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {state && <Pager basePath="/admin/security-center/errors" params={active} state={state} maxPageSize={200} />}
      </Card>
    </div>
  );
}
