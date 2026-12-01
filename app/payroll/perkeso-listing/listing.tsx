import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { listCompanies } from '@/core/read';
import { reportListing } from '@/core/reporting';
import { payslipCycleLabel } from '@/core/payslip-cycle-label';
import { listFilableRunsForPeriod } from '@/packs/payroll/service';
import type { SessionContext } from '@/db/client';
import { BORANG_8A_STATUS_PARAM_PREFIX, money, statusOverridesFrom } from '@/lib/borang-8a';
import { parseRunSelection } from '@/lib/payroll-run-selection';
import { keysetPageState, parseKeysetPageQuery } from '@/lib/pagination';
import type { PagerHrefOver } from '@/components/pager';
import { StatutoryDetailListing, type StatutoryListingColumn } from '@/components/statutory-detail-listing';
import { btnGhost, inputCls, pageWideCls } from '@/components/ui';
import type { ReportListingRow } from '@/localization/country-pack';
import { criteriaHref, cyclesRefusalHref } from '../statutory-forms/criteria';
import { borang8ADocumentPairs, borang8AQuery, type Search } from '../borang-8a/query';
import { sipDocumentPairs } from '../sip-contribution/query';
import { personRecordHref, sipRegistrationQuery } from '../sip-registration/shared';

/**
 * Board b8b9972e — THE PERKESO DETAIL LISTINGS: Borang 8A, the EIS (SIP) schedule, Borang SIP 2 and Borang SIP 2A.
 * Every employee of the selected form, a page at a time, searched across the whole form, with the form's exact
 * totals. Opened from the form preview's Detail Listing button; Back returns to that preview with the same
 * selection. Rendered by the shared `StatutoryDetailListing` (components/statutory-detail-listing.tsx), the one KWSP
 * Borang A and BBCD use, so the KWSP and PERKESO forms behave the same way.
 *
 * THE SAME GATE AS THE PREVIEW. `scopedAdmin` (called by each page.tsx and handed in); a company outside the admin's
 * scope is ABSENT and goes to the criteria step. For the two forms drawn from payroll runs (8A, SIP schedule), an
 * invalid cycle selection or a month with no processed run goes back to the criteria step with the refusal, and a
 * selection with nobody on the form goes back to the PREVIEW, which says exactly why (it owns those refusals). A form
 * the company's jurisdiction does not register is a bare 404.
 *
 * THE DATA IS THE FORM'S. `reportListing` (core/reporting.ts) reaches the pack's listing reads
 * (localization/my/borang-8a-listing.ts, ./sip-2.ts, ./sip-2a.ts), which page in SQL and derive each page's rows
 * through the form's OWN read, so every figure here is the figure on the form. Nothing is recalculated.
 *
 * BORANG 8A'S TYPED STATUSES LIVE HERE NOW. Column (2)'s S and T are typed against a row on this page (they used to
 * be typed in the table under the preview). The table sits in a GET form whose hidden inputs carry every typed
 * status of the OTHER pages, so Apply keeps them all, and the same page position; every link here — Back, the pager,
 * search — carries them too (`borang8ADocumentPairs`), so the preview and every download print them.
 */
export const PERKESO_LISTING_PAGE_SIZE = '50';

const MONTHS = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'] as const;
const RUN_TYPE_KEY: Record<string, 'runTypeRegular' | 'runTypeOffCycle' | 'runTypeBonus' | 'runTypeAdjustment'> = {
  regular: 'runTypeRegular',
  off_cycle: 'runTypeOffCycle',
  bonus: 'runTypeBonus',
  adjustment: 'runTypeAdjustment',
};

export type PerkesoListingForm = '8a' | 'sip' | 'sip2' | 'sip2a';
const FORMS = {
  '8a': { reportId: 'my.borang-8a', base: '/payroll/borang-8a', title: 'title8a', runs: true },
  sip: { reportId: 'my.sip-contribution', base: '/payroll/sip-contribution', title: 'titleSip', runs: true },
  sip2: { reportId: 'my.sip-2', base: '/payroll/sip-2', title: 'titleSip2', runs: false },
  sip2a: { reportId: 'my.sip-2a', base: '/payroll/sip-2a', title: 'titleSip2a', runs: false },
} as const;

/** ddmmyyyy → dd/mm/yyyy for reading; anything else as it is. */
const day = (v: unknown) => {
  const s = String(v ?? '');
  return /^\d{8}$/.test(s) ? `${s.slice(0, 2)}/${s.slice(2, 4)}/${s.slice(4)}` : s;
};

export async function PerkesoDetailListingPage({
  form,
  searchParams,
  scope,
}: {
  form: PerkesoListingForm;
  searchParams: Promise<Search>;
  scope: { s: SessionContext; scopeIds: readonly string[] };
}) {
  const f = FORMS[form];
  const t = await getTranslations('payroll.perkesoListing');
  const ta = await getTranslations('payroll.borang8a');
  const tr = await getTranslations('payroll.runPicker');
  const locale = await getLocale();
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === 'string' ? (sp[k] as string) : '');

  const { s } = scope;
  const scopeIds = [...scope.scopeIds];
  const companyId = scopeIds.includes(one('companyId')) ? one('companyId') : '';
  const legacy = /^\d{4}-(0[1-9]|1[0-2])$/.test(one('periodKey')) ? one('periodKey') : '';
  const year = /^\d{4}$/.test(one('year')) ? one('year') : legacy.slice(0, 4);
  const month = MONTHS.includes(one('month') as (typeof MONTHS)[number]) ? one('month') : legacy.slice(5, 7);
  if (!companyId || !year || !month) redirect(criteriaHref(f.reportId));
  const periodKey = `${year}-${month}`;

  const query = borang8AQuery(sp);
  const selection = parseRunSelection(query);
  const runSeqs = f.runs && selection.ok ? selection.runSeqs : undefined;
  const criteria = { companyId, year, month, runSeqs };

  // ── THE PREVIEW'S GATE, for the forms drawn from payroll runs. Nothing is read below for a refused selection. ──
  let filable: Awaited<ReturnType<typeof listFilableRunsForPeriod>> = [];
  if (f.runs) {
    if (!selection.ok) redirect(cyclesRefusalHref(f.reportId, criteria, 'cycles_invalid'));
    filable = await listFilableRunsForPeriod(s, { companyIds: scopeIds, companyId, periodKey });
    if (filable.length === 0) redirect(cyclesRefusalHref(f.reportId, criteria, 'cycles_no_runs'));
  }

  // THE FORM'S OWN PARAMETERS, carried by every link and form on this page (8A: with its typed statuses).
  const documentPairs =
    form === '8a'
      ? borang8ADocumentPairs({ companyId, periodKey, runSeqs, query })
      : form === 'sip'
        ? sipDocumentPairs({ companyId, periodKey, runSeqs })
        : [...new URLSearchParams(sipRegistrationQuery({ companyId, periodKey }))].map(([name, value]) => ({ name, value }));
  const documentQuery = new URLSearchParams(documentPairs.map((p) => [p.name, p.value])).toString();
  const previewHref = `${f.base}/preview?${documentQuery}`;
  const path = `${f.base}/listing`;

  const search = one('q').trim().slice(0, 100);
  const pageQuery = parseKeysetPageQuery({
    page: one('page') || undefined,
    size: one('size') || PERKESO_LISTING_PAGE_SIZE,
    after: one('after') || undefined,
    before: one('before') || undefined,
    last: one('last') || undefined,
    count: one('count') || undefined,
  });

  let listing: Awaited<ReturnType<typeof reportListing>>;
  try {
    listing = await reportListing(s, { companyId, reportId: f.reportId, periodKey, runSeqs, search: search || undefined, page: pageQuery });
  } catch {
    notFound();
  }
  if (f.runs) {
    if (!listing.hasBatch) redirect(cyclesRefusalHref(f.reportId, criteria, 'cycles_no_runs'));
    if (listing.selectionEmpty) redirect(cyclesRefusalHref(f.reportId, criteria, 'cycles_no_data'));
    // Nobody on the form for this selection: the preview owns that refusal and says why.
    if (listing.totals.employees === 0) redirect(previewHref);
  } else if (!listing.hasBatch) {
    // SIP 2 / 2A: not an administrator of this company (the read's `app.is_admin_for`).
    redirect(criteriaHref(f.reportId));
  }

  const companies = await listCompanies(s);
  const companyName = companies.find((c) => c.id === companyId)?.name ?? '—';
  const monthFmt = new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' });
  const periodLabel = `${monthFmt.format(new Date(Date.UTC(2000, Number(month) - 1, 1)))} ${year}`;
  const cyclesText = !f.runs
    ? null
    : runSeqs === undefined
      ? ta('cyclesAll')
      : filable
          .filter((r) => runSeqs.includes(r.runSeq))
          .map(
            (r) =>
              payslipCycleLabel({ cycleName: r.cycleName, runTypeLabel: RUN_TYPE_KEY[r.runType] ? tr(RUN_TYPE_KEY[r.runType]) : null }) ??
              tr('run', { seq: r.runSeq }),
          )
          .join(', ');

  const pagerPairs = (p?: PagerHrefOver): [string, string][] => {
    const out: [string, string][] = [];
    if (!p) return out;
    if (p.size !== undefined) out.push(['size', String(p.size)]);
    else if (pageQuery.size !== Number(PERKESO_LISTING_PAGE_SIZE)) out.push(['size', String(pageQuery.size)]);
    if (p.page) out.push(['page', String(p.page)]);
    if (p.after) out.push(['after', p.after]);
    if (p.before) out.push(['before', p.before]);
    if (p.last) out.push(['last', '1']);
    if (p.count) out.push(['count', p.count]);
    return out;
  };
  const href = (over: { q?: string; pager?: PagerHrefOver }) => {
    const q = new URLSearchParams(documentQuery);
    const term = over.q ?? search;
    if (term) q.set('q', term);
    for (const [k, v] of pagerPairs(over.pager)) q.set(k, v);
    return `${path}?${q.toString()}`;
  };
  const state = keysetPageState(pageQuery, listing, listing.cursorIds ?? listing.rows.map((r) => r.employmentId));

  const v = (r: ReportListingRow, k: string) => String(r.values[k] ?? '');
  const dash = <span className="text-red-600 dark:text-red-400">—</span>;
  const typed = statusOverridesFrom(query);
  const attention: StatutoryListingColumn<ReportListingRow> = {
    key: 'attention',
    label: t('colAttention'),
    render: (r) =>
      v(r, 'missing') ? (
        <span className="text-xs" data-missing>
          {v(r, 'missing')}{' '}
          <Link href={personRecordHref(r.employmentId)} className="font-medium text-primary underline underline-offset-2">
            {t('openRecord')}
          </Link>
        </span>
      ) : null,
  };
  const idCols: StatutoryListingColumn<ReportListingRow>[] = [
    { key: 'staffNo', label: t('colEmployeeId'), render: (r) => <span className="font-mono text-xs">{r.staffNo || '—'}</span> },
    { key: 'name', label: t('colName'), render: (r) => <span className="font-medium">{r.name}</span> },
  ];
  const ic: StatutoryListingColumn<ReportListingRow> = {
    key: 'ic',
    label: t('colIc'),
    render: (r) => <span className="font-mono text-xs">{v(r, 'ic') || dash}</span>,
  };
  const over = (r: ReportListingRow) => (v(r, 'overWageLine') === 'yes' ? t('yes') : v(r, 'overWageLine') === 'no' ? t('no') : t('notKnown'));

  const columns: StatutoryListingColumn<ReportListingRow>[] =
    form === '8a'
      ? [
          ...idCols,
          ic,
          { key: 'start', label: t('colStart'), render: (r) => <span className="font-mono text-xs">{day(v(r, 'startDate')) || '—'}</span> },
          { key: 'stop', label: t('colStop'), render: (r) => <span className="font-mono text-xs">{day(v(r, 'stopDate')) || '—'}</span> },
          {
            key: 'status',
            label: t('colStatus'),
            render: (r) => (
              <div className="flex items-center gap-2">
                {/* What PRINTS in column (2): the typed status when there is one, else the derived B / H / M. */}
                <span className="w-5 text-center font-mono text-xs font-semibold" data-status-printed>
                  {typed.get(r.employmentId) ?? v(r, 'status')}
                </span>
                {/* Always submitted, even empty: the loader reads statuses BY VALUE, so an empty box leaves the
                    derived status alone. */}
                <input
                  type="text"
                  name={`${BORANG_8A_STATUS_PARAM_PREFIX}${r.employmentId}`}
                  defaultValue={typed.get(r.employmentId) ?? ''}
                  maxLength={12}
                  placeholder={t('statusPlaceholder')}
                  aria-label={t('statusAria', { name: r.name })}
                  className={`${inputCls} h-8 w-20 text-xs`}
                />
              </div>
            ),
          },
          { key: 'contribution', label: t('colContribution'), numeric: true, render: (r) => money(Number(r.values.contribution)) },
          attention,
        ]
      : form === 'sip'
        ? [
            ...idCols,
            ic,
            { key: 'month', label: t('colMonth'), render: (r) => <span className="font-mono text-xs">{v(r, 'contributionMonth')}</span> },
            { key: 'contribution', label: t('colContribution'), numeric: true, render: (r) => money(Number(r.values.contribution)) },
            attention,
          ]
        : [
            ...idCols,
            { key: 'idType', label: t('colIdType'), render: (r) => v(r, 'idType') || dash },
            ic,
            { key: 'dob', label: t('colDob'), render: (r) => <span className="font-mono text-xs">{day(v(r, 'dob')) || dash}</span> },
            ...(form === 'sip2'
              ? ([
                  { key: 'gender', label: t('colGender'), render: (r) => v(r, 'gender') || dash },
                  { key: 'race', label: t('colRace'), render: (r) => v(r, 'race') || dash },
                  { key: 'start', label: t('colStart'), render: (r) => <span className="font-mono text-xs">{day(v(r, 'startDate'))}</span> },
                ] as StatutoryListingColumn<ReportListingRow>[])
              : []),
            { key: 'occupation', label: t('colOccupation'), render: (r) => v(r, 'occupation') || dash },
            { key: 'over', label: t('colOverLine'), render: (r) => over(r) },
            attention,
          ];

  const totals =
    form === '8a'
      ? [
          { label: t('totalEmployees'), value: String(listing.totals.employees) },
          { label: t('totalEmployerSocso'), value: money(listing.totals.employer) },
          { label: t('totalEmployeeSocso'), value: money(listing.totals.employee) },
          { label: t('totalContribution'), value: money(listing.totals.total) },
        ]
      : form === 'sip'
        ? [
            { label: t('totalEmployees'), value: String(listing.totals.employees) },
            { label: t('totalEmployerEis'), value: money(listing.totals.employer) },
            { label: t('totalEmployeeEis'), value: money(listing.totals.employee) },
            { label: t('totalContribution'), value: money(listing.totals.total) },
            { label: t('totalNotOnSchedule'), value: String(listing.totals.notOnForm) },
          ]
        : [{ label: t('totalEmployees'), value: String(listing.totals.employees) }];

  // BORANG 8A: the table inside the statuses form. Hidden: the selection, the search, the page position and every
  // typed status of rows NOT on this page; this page's rows submit their own boxes.
  const onPage = new Set(listing.rows.map((r) => r.employmentId));
  const statusForm =
    form === '8a'
      ? (table: ReactNode) => (
          <form method="get" action={path} data-status-form>
            {documentPairs
              .filter((p) => !(p.name.startsWith(BORANG_8A_STATUS_PARAM_PREFIX) && onPage.has(p.name.slice(BORANG_8A_STATUS_PARAM_PREFIX.length))))
              .map((p, i) => (
                <input key={`${p.name}-${i}`} type="hidden" name={p.name} value={p.value} />
              ))}
            {search && <input type="hidden" name="q" value={search} />}
            {pagerPairs({
              page: pageQuery.page,
              after: pageQuery.after,
              before: pageQuery.before,
              last: pageQuery.last,
            }).map(([name, value]) => (
              <input key={name} type="hidden" name={name} value={value} />
            ))}
            {table}
            <div className="flex flex-wrap items-center gap-3 border-t border-border bg-muted/30 px-4 py-3">
              <button className={btnGhost}>{t('applyStatuses')}</button>
              <span className="text-xs text-muted-foreground">{t('statusHint')}</span>
            </div>
          </form>
        )
      : undefined;

  return (
    <div className={pageWideCls}>
      <StatutoryDetailListing<ReportListingRow>
        title={t(f.title)}
        subtitle={[companyName, periodLabel, cyclesText].filter(Boolean).join(' · ')}
        back={{ href: previewHref, label: t('back') }}
        totals={totals}
        search={{
          action: path,
          name: 'q',
          value: search,
          label: t('searchLabel'),
          placeholder: t('searchPlaceholder'),
          submitLabel: t('searchSubmit'),
          hidden: documentPairs,
          clear: search ? { href: href({ q: '' }), label: t('searchClear') } : undefined,
        }}
        notice={<p className="text-xs text-muted-foreground">{t('totalsHint')}</p>}
        columns={columns}
        rows={listing.rows}
        rowKey={(r) => r.employmentId}
        rowTone={(r) => (r.level === 'error' ? 'error' : r.level === 'warning' ? 'warning' : undefined)}
        emptyText={t('empty')}
        caption={t('caption')}
        pager={{ state, hrefFor: (o) => href({ pager: o }) }}
        tableWrap={statusForm}
      />
    </div>
  );
}
