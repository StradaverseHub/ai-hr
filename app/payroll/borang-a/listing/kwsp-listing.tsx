import { notFound, redirect } from 'next/navigation';
import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { listCompanies } from '@/core/read';
import { reportListing } from '@/core/reporting';
import { payslipCycleLabel } from '@/core/payslip-cycle-label';
import { listFilableRunsForPeriod } from '@/packs/payroll/service';
import type { SessionContext } from '@/db/client';
import { money } from '@/lib/borang-a';
import { parseRunSelection } from '@/lib/payroll-run-selection';
import { keysetPageState, parseKeysetPageQuery } from '@/lib/pagination';
import { KWSP_LISTING_FILTERS, parseKwspListingFilter, type KwspIssue, type KwspListingFilter } from '@/lib/kwsp-validation';
import type { PagerHrefOver } from '@/components/pager';
import { StatutoryDetailListing, type StatutoryListingColumn } from '@/components/statutory-detail-listing';
import { pageWideCls } from '@/components/ui';
import type { ReportListingRow } from '@/localization/country-pack';
import { criteriaHref, cyclesRefusalHref } from '../../statutory-forms/criteria';
import { BORANG_A_REPORT_ID } from '../shared';
import { borangADocumentPairs, borangADocumentQuery, borangAQuery, type Search } from '../query';

/**
 * Board 6bffcfc9 — THE KWSP DETAIL LISTING, for Borang A and for BBCD: every employee of the selected form, a page
 * at a time. The two pages (../listing/page.tsx and ../../borang-bbcd/listing/page.tsx) differ only in the catalog
 * id, the title and where Back goes; everything else is here.
 *
 * THE SAME GATE AS THE PREVIEW, IN THE SAME ORDER. `scopedAdmin` (called by each page.tsx and handed in); a company outside the admin's scope is ABSENT and
 * goes to the criteria step; an invalid cycle selection, no processed run, a selection that names no run or carries
 * no EPF go back to the criteria step with the refusal (`cyclesRefusalHref`). A form the company's jurisdiction does
 * not register is a bare 404, the routes' answer.
 *
 * THE DATA IS THE FORM'S. `reportListing` (core/reporting.ts) reaches the pack's listing read
 * (localization/my/borang-a-listing.ts), which pages in SQL and folds the page through the form's own fold, so every
 * figure here is the figure on the form. The totals line is exact over the whole selection — the form's Bil Pekerja
 * and its employer and employee totals — whatever is searched or filtered.
 *
 * SELECTION PERSISTENCE. Every link here — Back, the filters, the search box, the pager — carries the form's own
 * document parameters (`borangADocumentPairs`: company, payroll month, cycles and the applied upload-file inputs), so
 * Back opens the same preview and nothing is chosen twice.
 */
export const KWSP_LISTING_PAGE_SIZE = '50';

const MONTHS = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'] as const;

const RUN_TYPE_KEY: Record<string, 'runTypeRegular' | 'runTypeOffCycle' | 'runTypeBonus' | 'runTypeAdjustment'> = {
  regular: 'runTypeRegular',
  off_cycle: 'runTypeOffCycle',
  bonus: 'runTypeBonus',
  adjustment: 'runTypeAdjustment',
};

const LEVEL_CLS = {
  error: 'bg-red-100 text-red-800 dark:bg-red-500/20 dark:text-red-200',
  warning: 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-200',
  ready: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200',
  off: 'bg-muted text-muted-foreground',
} as const;

export type KwspListingForm = {
  /** The catalog id (`my.borang-a` / `my.borang-bbcd`): the criteria step's address and the listing read's def. */
  reportId: string;
  /** This page's own path, e.g. `/payroll/borang-a/listing`. */
  path: string;
  /** The form's preview path, where Back goes with the same parameters. */
  previewPath: string;
  titleKey: 'titleA' | 'titleBbcd';
};

export async function KwspDetailListingPage({
  form,
  searchParams,
  scope,
}: {
  form: KwspListingForm;
  searchParams: Promise<Search>;
  /** The page's own `scopedAdmin()` result: the guard is called in each page.tsx, where the access matrix sees it. */
  scope: { s: SessionContext; scopeIds: readonly string[] };
}) {
  const t = await getTranslations('payroll.kwspListing');
  const tv = await getTranslations('payroll.kwspValidation');
  const ta = await getTranslations('payroll.borangA');
  const tr = await getTranslations('payroll.runPicker');
  const locale = await getLocale();
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === 'string' ? (sp[k] as string) : '');

  const { s } = scope;
  const scopeIds = [...scope.scopeIds];
  // Out of scope ⇒ absent ⇒ the criteria step (r256), never another company's people.
  const companyId = scopeIds.includes(one('companyId')) ? one('companyId') : '';
  const legacy = /^\d{4}-(0[1-9]|1[0-2])$/.test(one('periodKey')) ? one('periodKey') : '';
  const year = /^\d{4}$/.test(one('year')) ? one('year') : legacy.slice(0, 4);
  const month = MONTHS.includes(one('month') as (typeof MONTHS)[number]) ? one('month') : legacy.slice(5, 7);
  if (!companyId || !year || !month) redirect(criteriaHref(form.reportId));
  const periodKey = `${year}-${month}`;

  const query = borangAQuery(sp);
  const selection = parseRunSelection(query);
  const runSeqs = selection.ok ? selection.runSeqs : undefined;
  const criteria = { companyId, year, month, runSeqs };

  // ── THE PREVIEW'S CONTINUE GATE, outcome for outcome. Nothing is read below for a refused selection. ─────────────
  if (!selection.ok) redirect(cyclesRefusalHref(form.reportId, criteria, 'cycles_invalid'));
  const filable = await listFilableRunsForPeriod(s, { companyIds: scopeIds, companyId, periodKey });
  if (filable.length === 0) redirect(cyclesRefusalHref(form.reportId, criteria, 'cycles_no_runs'));

  const status = parseKwspListingFilter(one('status'));
  const search = one('q').trim().slice(0, 100);
  const pageQuery = parseKeysetPageQuery({
    page: one('page') || undefined,
    size: one('size') || KWSP_LISTING_PAGE_SIZE,
    after: one('after') || undefined,
    before: one('before') || undefined,
    last: one('last') || undefined,
    count: one('count') || undefined,
  });

  let listing: Awaited<ReturnType<typeof reportListing>>;
  try {
    listing = await reportListing(s, {
      companyId,
      reportId: form.reportId,
      periodKey,
      runSeqs,
      search: search || undefined,
      status,
      page: pageQuery,
    });
  } catch {
    // A form the company's jurisdiction does not register (or that has no listing): the routes' bare answer.
    notFound();
  }
  if (!listing.hasBatch) redirect(cyclesRefusalHref(form.reportId, criteria, 'cycles_no_runs'));
  if (listing.selectionEmpty || listing.totals.employees === 0) {
    redirect(cyclesRefusalHref(form.reportId, criteria, 'cycles_no_data'));
  }

  const companies = await listCompanies(s);
  const companyName = companies.find((c) => c.id === companyId)?.name ?? '—';
  const monthFmt = new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' });
  const periodLabel = `${monthFmt.format(new Date(Date.UTC(2000, Number(month) - 1, 1)))} ${year}`;
  const cyclesText =
    runSeqs === undefined
      ? ta('cyclesAll')
      : filable
          .filter((r) => runSeqs.includes(r.runSeq))
          .map(
            (r) =>
              payslipCycleLabel({
                cycleName: r.cycleName,
                runTypeLabel: RUN_TYPE_KEY[r.runType] ? tr(RUN_TYPE_KEY[r.runType]) : null,
              }) ?? tr('run', { seq: r.runSeq }),
          )
          .join(', ');

  // THE FORM'S OWN PARAMETERS, carried by every link and form on this page.
  const documentPairs = borangADocumentPairs({ companyId, periodKey, runSeqs, query });
  const documentQuery = borangADocumentQuery({ companyId, periodKey, runSeqs, query });
  const href = (over: { status?: KwspListingFilter; q?: string; pager?: PagerHrefOver }) => {
    const q = new URLSearchParams(documentQuery);
    const st = over.status ?? status;
    if (st !== 'all') q.set('status', st);
    const term = over.q ?? search;
    if (term) q.set('q', term);
    const p = over.pager;
    if (p) {
      if (p.size !== undefined) q.set('size', String(p.size));
      else if (pageQuery.size !== Number(KWSP_LISTING_PAGE_SIZE)) q.set('size', String(pageQuery.size));
      if (p.page) q.set('page', String(p.page));
      if (p.after) q.set('after', p.after);
      if (p.before) q.set('before', p.before);
      if (p.last) q.set('last', '1');
      if (p.count) q.set('count', p.count);
    }
    return `${form.path}?${q.toString()}`;
  };

  const state = keysetPageState(pageQuery, listing, listing.cursorIds ?? listing.rows.map((r) => r.employmentId));

  const issueText = (i: KwspIssue) => {
    const field = i.code === 'identity_missing' ? tv(`field_identity_${i.detail ?? 'ic'}`) : tv(`field_${i.code}`);
    const reason = i.code === 'file_other' ? (i.text ?? '') : tv(`reason_${i.code}`, { ...(i.values ?? {}) });
    return `${field}: ${reason}`;
  };
  const statusLabel = { error: t('statusError'), warning: t('statusWarning'), ready: t('statusReady'), off: t('statusOff') };
  const dash = <span className="text-red-600">—</span>;
  const columns: StatutoryListingColumn<ReportListingRow>[] = [
    { key: 'staffNo', label: t('colEmployeeId'), render: (r) => <span className="font-mono text-xs">{r.staffNo || '—'}</span> },
    { key: 'name', label: t('colName'), render: (r) => <span className="font-medium">{r.name}</span> },
    { key: 'memberNo', label: t('colMember'), render: (r) => <span className="font-mono text-xs">{String(r.values.memberNo ?? '') || dash}</span> },
    { key: 'ic', label: t('colIdentity'), render: (r) => <span className="font-mono text-xs">{String(r.values.ic ?? '') || dash}</span> },
    {
      key: 'wage',
      label: t('colWage'),
      numeric: true,
      // NEVER A FALLBACK TO GROSS. A run that predates the wage-basis stamp says so.
      render: (r) => (r.values.wageRecorded === 'yes' ? money(Number(r.values.wage)) : <span className="text-red-600">{t('wageNotRecorded')}</span>),
    },
    { key: 'employer', label: t('colEmployer'), numeric: true, render: (r) => money(Number(r.values.employer)) },
    { key: 'employee', label: t('colEmployee'), numeric: true, render: (r) => money(Number(r.values.employee)) },
    {
      key: 'status',
      label: t('colStatus'),
      render: (r) => (
        <span data-level={r.level} className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${LEVEL_CLS[r.level]}`}>
          {statusLabel[r.level]}
        </span>
      ),
    },
    {
      key: 'attention',
      label: t('colAttention'),
      render: (r) =>
        r.issues.length === 0 ? null : (
          <ul className="space-y-1 text-xs">
            {r.issues.map((i, n) => (
              <li key={`${i.code}-${n}`} data-issue={i.code}>
                {issueText(i)}{' '}
                {i.actionHref && (
                  <Link href={i.actionHref} className="font-medium text-primary underline underline-offset-2">
                    {tv('openRecord')}
                  </Link>
                )}
              </li>
            ))}
          </ul>
        ),
    },
  ];

  const filterLabel: Record<KwspListingFilter, string> = {
    all: t('filterAll'),
    error: t('filterError'),
    warning: t('filterWarning'),
    ready: t('filterReady'),
    off: t('filterOff'),
  };

  return (
    <div className={pageWideCls}>
      <StatutoryDetailListing<ReportListingRow>
        title={t(form.titleKey)}
        subtitle={`${companyName} · ${periodLabel} · ${cyclesText}`}
        back={{ href: `${form.previewPath}?${documentQuery}`, label: t('back') }}
        totals={[
          { label: t('totalEmployees'), value: String(listing.totals.employees) },
          { label: t('totalEmployer'), value: money(listing.totals.employer) },
          { label: t('totalEmployee'), value: money(listing.totals.employee) },
          { label: t('totalContribution'), value: money(listing.totals.total) },
          { label: t('totalNotOnForm'), value: String(listing.totals.notOnForm) },
        ]}
        search={{
          action: form.path,
          name: 'q',
          value: search,
          label: t('searchLabel'),
          placeholder: t('searchPlaceholder'),
          submitLabel: t('searchSubmit'),
          hidden: [...documentPairs, ...(status !== 'all' ? [{ name: 'status', value: status }] : [])],
          clear: search ? { href: href({ q: '' }), label: t('searchClear') } : undefined,
        }}
        filtersLabel={t('filtersLabel')}
        filters={KWSP_LISTING_FILTERS.map((f) => ({
          key: f,
          label: filterLabel[f],
          href: href({ status: f }),
          active: f === status,
          ...(f === 'all' ? { count: listing.totals.employees } : f === 'off' ? { count: listing.totals.notOnForm } : {}),
        }))}
        notice={
          <div className="space-y-1 text-xs text-muted-foreground">
            <p>{t('totalsHint')}</p>
            {status !== 'all' && status !== 'off' && <p>{t('filterNote')}</p>}
          </div>
        }
        columns={columns}
        rows={listing.rows}
        rowKey={(r) => r.employmentId}
        rowTone={(r) => (r.level === 'error' ? 'error' : r.level === 'warning' ? 'warning' : r.level === 'off' ? 'muted' : undefined)}
        emptyText={t('empty')}
        caption={t('caption')}
        pager={{ state, hrefFor: (over) => href({ pager: over }) }}
      />
    </div>
  );
}
