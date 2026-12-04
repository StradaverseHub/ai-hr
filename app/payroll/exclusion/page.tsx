import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { scopedAdmin } from '@/lib/scope';
import { requireModule } from '@/lib/authz';
import { listCompanies } from '@/core/read';
import {
  listPayrollExclusionHistory,
  payrollExclusionActionsAllowed,
  listPayrollExclusions,
  payrollExclusionStatusCounts,
  type PayrollExclusionHistoryEntry,
} from '@/packs/payroll/service';
import { PAYROLL_EXCLUSION_STATUSES, monthBoundsOf, paidWindowFor, type PayrollExclusionStatus } from '@/lib/payroll-exclusion-dates';
import { parseKeysetPageQuery, keysetPageState } from '@/lib/pagination';
import { formatPayPeriodMonth, todayInKualaLumpur } from '@/lib/hr-date';
import { formatDmy, formatDmyTime } from '@/lib/date-display';
import { Badge, Button, Card, Field, PageHeader, SectionHeader, inputCls, pageWideCls } from '@/components/ui';
import { Pager } from '@/components/pager';
import { ExclusionAddButton, ExclusionRowActions, type ExclusionDialogLabels, type ExclusionHistoryItem } from './exclusion-dialog';

/**
 * Board 6c833a14 — Payroll > Payroll Exclusion: the employees a company keeps in Personnel but does not pay through
 * payroll for an effective period (core/payroll-exclusion.ts is the one owner). A whole excluded month leaves the
 * employee out of that month's payroll (no payslip); a start or end inside a month pays the rest of it, prorated.
 *
 * READS (ADR 0181, docs/SCALE-AND-RELEASE-RULES.md rules 2 and 3): the company list, one keyset page of exclusions and
 * its capped count ("1,000+") filtered in SQL by company (one uuid[] parameter), status, search and month, the three
 * status counts in one bounded statement, and the page's rows' history in one read by their ids. Row security limits
 * every read to companies the caller administers for payroll.
 *
 * ?period=YYYY-MM (the run page's View link) narrows the list to exclusions in effect for some day of that month and
 * adds the "This month" column: Excluded, or Paid <from>–<to> for a part month.
 *
 * GUARD: scopedAdmin (company scope from the switcher) and the Payroll module. The writers refuse anything outside the
 * scope, the caller's payroll administration, or the payroll.exclusion.add / .edit / .remove keys on their own.
 */
const BASE = '/payroll/exclusion';
const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;
type StatusTab = PayrollExclusionStatus | 'all';

export default async function PayrollExclusionPage({
  searchParams,
}: {
  searchParams: Promise<{
    company?: string;
    status?: string;
    q?: string;
    period?: string;
    page?: string;
    size?: string;
    after?: string;
    before?: string;
    last?: string;
    count?: string;
  }>;
}) {
  const { s, scopeIds } = await scopedAdmin();
  await requireModule('payroll', s);
  const [t, tNav, locale] = await Promise.all([getTranslations('payroll.exclusion'), getTranslations('nav'), getLocale()]);
  const sp = await searchParams;
  const pq = parseKeysetPageQuery(sp);
  const today = todayInKualaLumpur();

  // ── Filters, each scope-guarded: an out-of-scope or malformed value is ignored, never widened ──
  const companies = (await listCompanies(s, { adminOnly: true })).filter((c) => scopeIds.includes(c.id));
  const companyId = sp.company && companies.some((c) => c.id === sp.company) ? sp.company : undefined;
  const tab: StatusTab = sp.status === 'all' ? 'all' : (PAYROLL_EXCLUSION_STATUSES as readonly string[]).includes(sp.status ?? '') ? (sp.status as PayrollExclusionStatus) : 'active';
  const search = (sp.q ?? '').trim().slice(0, 100);
  const period = sp.period && PERIOD.test(sp.period) ? sp.period : null;
  const listCompanyIds = companyId ? [companyId] : scopeIds;

  const filter = { companyIds: listCompanyIds, search, period, today };
  const [{ rows, ...read }, counts] = await Promise.all([
    listPayrollExclusions(s, { ...filter, status: tab === 'all' ? null : tab, page: pq }),
    payrollExclusionStatusCounts(s, filter),
  ]);
  const pgState = keysetPageState(pq, read, rows.map((r) => r.id));
  // History and the row actions this session may use (Edit/Remove hidden without payroll.exclusion.edit/.remove).
  const [history, actions] = await Promise.all([
    rows.length ? listPayrollExclusionHistory(s, rows.map((r) => r.id)) : Promise.resolve([]),
    payrollExclusionActionsAllowed(s, rows.map((r) => r.companyId)),
  ]);

  const filterParams: Record<string, string> = {
    ...(companyId ? { company: companyId } : {}),
    ...(tab !== 'active' ? { status: tab } : {}),
    ...(search ? { q: search } : {}),
    ...(period ? { period } : {}),
  };
  const query = Object.keys(filterParams).length ? `?${new URLSearchParams(filterParams)}` : '';
  const returnTo = `${BASE}${query}`;
  const tabHref = (st: StatusTab) => {
    const p = new URLSearchParams({ ...filterParams });
    if (st === 'active') p.delete('status');
    else p.set('status', st);
    const q = p.toString();
    return q ? `${BASE}?${q}` : BASE;
  };
  const withoutPeriod = (() => {
    const p = new URLSearchParams({ ...filterParams });
    p.delete('period');
    const q = p.toString();
    return q ? `${BASE}?${q}` : BASE;
  })();

  const money = (v: string | null) => (v == null ? '—' : Number(v).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const dateText = (d: unknown) => (typeof d === 'string' && d ? formatDmy(d) : t('untilRemoved'));
  const statusLabel = (st: PayrollExclusionStatus) => t(`status.${st}`);
  const countLabel = (c: { count: number; capped: boolean }) => (c.capped ? t('countCapped', { count: c.count }) : String(c.count));

  // History items, pre-translated (the dialog is a client component).
  const historyItem = (h: PayrollExclusionHistoryEntry): ExclusionHistoryItem => {
    const p = h.payload as {
      effectiveFrom?: string; effectiveTo?: string | null; reason?: string; removeReason?: string | null;
      before?: { effectiveFrom?: string; effectiveTo?: string | null; reason?: string };
      after?: { effectiveFrom?: string; effectiveTo?: string | null; reason?: string };
    };
    const lines: string[] = [];
    if (h.eventType === 'payroll-exclusion.created') {
      lines.push(t('history.window', { from: dateText(p.effectiveFrom), to: dateText(p.effectiveTo) }));
      if (p.reason) lines.push(t('history.reason', { reason: p.reason }));
    } else if (h.eventType === 'payroll-exclusion.updated') {
      const b = p.before ?? {}, a = p.after ?? {};
      if (b.effectiveFrom !== a.effectiveFrom || (b.effectiveTo ?? null) !== (a.effectiveTo ?? null)) {
        lines.push(t('history.windowChanged', { before: `${dateText(b.effectiveFrom)} – ${dateText(b.effectiveTo)}`, after: `${dateText(a.effectiveFrom)} – ${dateText(a.effectiveTo)}` }));
      }
      if (b.reason !== a.reason && a.reason) lines.push(t('history.reason', { reason: a.reason }));
    } else if (p.removeReason) {
      lines.push(t('history.reason', { reason: p.removeReason }));
    }
    return {
      id: h.id,
      title: t(h.eventType === 'payroll-exclusion.created' ? 'history.created' : h.eventType === 'payroll-exclusion.updated' ? 'history.updated' : 'history.removed'),
      by: h.actorName ?? t('history.system'),
      at: formatDmyTime(h.at),
      lines,
    };
  };
  const historyByRow = new Map<string, ExclusionHistoryItem[]>();
  for (const h of history) historyByRow.set(h.exclusionId, [...(historyByRow.get(h.exclusionId) ?? []), historyItem(h)]);

  const labels: ExclusionDialogLabels = {
    add: t('add'), addTitle: t('addTitle'), edit: t('edit'), editTitle: t('editTitle'), view: t('view'), viewTitle: t('viewTitle'),
    remove: t('remove'), removeTitle: t('removeTitle'), removeReason: t('removeReason'), removeReasonPlaceholder: t('removeReasonPlaceholder'),
    save: t('save'), saving: t('saving'), close: t('close'), cancel: t('cancel'),
    discard: { title: t('discardTitle'), keep: t('keepEditing'), discard: t('discard') },
    company: t('company'), companyChoose: t('companyChoose'), employee: t('employee'), employeeSearch: t('employeeSearch'),
    employeeSearchPlaceholder: t('searchPlaceholder'), employeeChooseCompanyFirst: t('employeeChooseCompanyFirst'),
    employeeLoading: t('employeeLoading'), employeeLoadFailed: t('employeeLoadFailed'), employeeNone: t('employeeNone'),
    employeeMore: t('employeeMore'), employeeChange: t('employeeChange'),
    department: t('colDepartment'), position: t('colPosition'), basicSalary: t('colBasicSalary'),
    from: t('colFrom'), to: t('colTo'), toHint: t('toHint'), reason: t('reason'), reasonPlaceholder: t('reasonPlaceholder'),
    headsUpTitle: t('headsUpTitle'), headsUp: t('headsUp'),
    warnings: { loan: t('warnLoan'), claim: t('warnClaim'), cp38: t('warnCp38'), zakat: t('warnZakat'), fixedItem: t('warnFixedItem') },
    partialHint: t('partialHint'), untilRemoved: t('untilRemoved'), historyTitle: t('history.title'), historyEmpty: t('history.empty'),
  };
  // "This month" for the period filter: Excluded for the whole month, or the days still paid.
  const thisMonth = (r: (typeof rows)[number]) => {
    if (!period || r.status === 'removed') return '—';
    const { start, end } = monthBoundsOf(period);
    const w = paidWindowFor(start, end, [{ from: r.effectiveFrom, to: r.effectiveTo }]);
    if (w.kind === 'none') return t('thisMonthExcluded');
    if (w.kind === 'window') return t('thisMonthPaid', { from: formatDmy(w.from), to: formatDmy(w.to) });
    return '—';
  };
  const tabs: StatusTab[] = ['active', 'expired', 'removed', 'all'];

  return (
    <div className={pageWideCls}>
      <PageHeader
        title={tNav('payrollExclusion')}
        description={t('subtitle')}
        actions={
          companies.length > 0 ? (
            <ExclusionAddButton companies={companies.map((c) => ({ id: c.id, name: c.name }))} defaultCompanyId={companyId ?? (companies.length === 1 ? companies[0].id : '')}
              defaultFrom={`${today.slice(0, 7)}-01`} returnTo={returnTo} labels={labels} />
          ) : undefined
        }
      />

      <Card className="overflow-hidden">
        <SectionHeader title={t('listTitle')} count={read.total.count} countCapped={read.total.capped} />
        {/* Filters (GET form — pure navigation). */}
        <form method="GET" className="flex flex-wrap items-end gap-3 px-4 pt-3">
          {tab !== 'active' && <input type="hidden" name="status" value={tab} />}
          {period && <input type="hidden" name="period" value={period} />}
          <Field label={t('company')}>
            <select name="company" defaultValue={companyId ?? ''} className={inputCls}>
              <option value="">{t('allCompanies')}</option>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('search')}>
            <input type="search" name="q" defaultValue={search} placeholder={t('searchPlaceholder')} className={inputCls} />
          </Field>
          <Button type="submit" variant="secondary">
            {t('apply')}
          </Button>
        </form>
        <nav className="flex flex-wrap gap-2 px-4 pt-3" aria-label={t('statusTabs')} data-exclusion-tabs="">
          {tabs.map((st) => (
            <Link
              key={st}
              href={tabHref(st)}
              aria-current={tab === st ? 'page' : undefined}
              className={`rounded-full border px-3 py-1 text-xs font-medium ${tab === st ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground hover:bg-muted'}`}
              data-exclusion-tab={st}
            >
              {st === 'all' ? t('status.all') : `${statusLabel(st)} ${countLabel(counts[st])}`}
            </Link>
          ))}
        </nav>
        {period && (
          <p className="px-4 pt-3 text-xs text-muted-foreground" data-exclusion-period={period}>
            {t('periodShowing', { period: formatPayPeriodMonth(period, locale) })}{' '}
            <Link href={withoutPeriod} className="font-medium text-primary hover:underline">
              {t('periodClear')}
            </Link>
          </p>
        )}

        <div className="mt-3">
          <Pager basePath={BASE} params={filterParams} state={pgState} />
        </div>
        {rows.length === 0 ? (
          <p className="px-4 pb-4 pt-2 text-sm text-muted-foreground">{t('empty')}</p>
        ) : (
          <div className="overflow-x-auto px-4 pb-2">
            <table className="w-full min-w-[80rem] text-left text-sm" data-exclusion-list="">
              <thead>
                <tr className="border-b border-border text-xs uppercase tracking-wide text-muted-foreground">
                  <th className="py-2 pr-3 font-medium">{t('colEmployeeId')}</th>
                  <th className="py-2 pr-3 font-medium">{t('colName')}</th>
                  <th className="py-2 pr-3 font-medium">{t('company')}</th>
                  <th className="py-2 pr-3 font-medium">{t('colDepartment')}</th>
                  <th className="py-2 pr-3 font-medium">{t('colPosition')}</th>
                  <th className="py-2 pr-3 text-right font-medium">{t('colBasicSalary')}</th>
                  <th className="py-2 pr-3 font-medium">{t('colFrom')}</th>
                  <th className="py-2 pr-3 font-medium">{t('colTo')}</th>
                  {period && <th className="py-2 pr-3 font-medium">{t('colThisMonth')}</th>}
                  <th className="py-2 pr-3 font-medium">{t('colReason')}</th>
                  <th className="py-2 pr-3 font-medium">{t('colStatus')}</th>
                  <th className="py-2 pr-3 font-medium">{t('colLastUpdated')}</th>
                  <th className="py-2 text-right font-medium">{t('colActions')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-b border-border/60 align-top" data-exclusion-row={r.id}>
                    <td className="py-2 pr-3 font-mono text-xs">{r.employeeCode ?? '—'}</td>
                    <td className="py-2 pr-3">{r.employeeName}</td>
                    <td className="py-2 pr-3 text-muted-foreground">{r.company}</td>
                    <td className="py-2 pr-3 text-muted-foreground">{r.department ?? '—'}</td>
                    <td className="py-2 pr-3 text-muted-foreground">{r.position ?? '—'}</td>
                    <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{money(r.basicSalary)}</td>
                    <td className="whitespace-nowrap py-2 pr-3 tabular-nums">{formatDmy(r.effectiveFrom)}</td>
                    <td className="whitespace-nowrap py-2 pr-3 tabular-nums">{r.effectiveTo ? formatDmy(r.effectiveTo) : t('untilRemoved')}</td>
                    {period && <td className="whitespace-nowrap py-2 pr-3" data-exclusion-this-month="">{thisMonth(r)}</td>}
                    <td className="max-w-[16rem] py-2 pr-3 text-muted-foreground">
                      {r.reason}
                      {r.removeReason && <span className="block text-xs">{t('removedBecause', { reason: r.removeReason })}</span>}
                    </td>
                    <td className="py-2 pr-3">
                      <Badge variant={r.status === 'active' ? 'success' : 'default'}>{statusLabel(r.status)}</Badge>
                    </td>
                    <td className="whitespace-nowrap py-2 pr-3 text-xs text-muted-foreground">
                      {r.lastUpdatedBy ?? t('history.system')}
                      <span className="block">{formatDmy(r.lastUpdatedAt)}</span>
                    </td>
                    <td className="py-2">
                      <ExclusionRowActions
                        record={{
                          id: r.id, employmentId: r.employmentId, companyId: r.companyId, employeeName: r.employeeName, employeeCode: r.employeeCode,
                          company: r.company, department: r.department, position: r.position, basicSalary: r.basicSalary,
                          effectiveFrom: r.effectiveFrom, effectiveTo: r.effectiveTo, reason: r.reason, removed: r.status === 'removed',
                        }}
                        returnTo={returnTo}
                        labels={labels}
                        history={historyByRow.get(r.id) ?? []}
                        removeDescription={t('removeConfirm', { name: r.employeeName, from: formatDmy(r.effectiveFrom), to: dateText(r.effectiveTo) })}
                        canEdit={actions.get(r.companyId)?.edit === true}
                        canRemove={actions.get(r.companyId)?.remove === true}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="px-4 pb-4 text-xs text-muted-foreground" data-exclusion-footer="">
          {read.total.capped ? t('footerCapped', { count: read.total.count }) : t('footer', { count: read.total.count })}
        </p>
        <p className="px-4 pb-4 text-xs text-muted-foreground">{t('hint')}</p>
      </Card>
    </div>
  );
}
