import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { listCompanies } from '@/core/read';
import type { SessionContext } from '@/db/client';
import { PageHeader, btnPrimary, pageWideCls } from '@/components/ui';
import { StatutoryPdfViewer } from '@/components/statutory-pdf-viewer';
import { criteriaHref, criteriaReturnHref } from '../statutory-forms/criteria';
import {
  SIP_2_REPORT_ID,
  SIP_2A_REPORT_ID,
  loadSip2,
  loadSip2a,
  personRecordHref,
  sipRegistrationQuery,
  type SipRegistrationLoad,
} from './shared';

/**
 * Board b8b9972e — THE BORANG SIP 2 AND SIP 2A REVIEW SCREENS: choose Company, Year and Month, Continue, look, download.
 *
 * ONE SCREEN LAYOUT, TWO FORMS THAT NEVER CROSS. `form` picks the catalog id, the loader (`loadSip2` / `loadSip2a`,
 * each asking for its own form and building it with its own model), the PDF route, the Detail Listing and every
 * word on the screen; nothing of one form's is reachable from the other's address. Each page.tsx calls
 * `scopedAdmin()` itself and hands the result in, so the access matrix sees the guard where the page is.
 *
 * THE FORM IS SHOWN IN THE APP: the shared viewer frames `../pdf?…&disposition=inline` (the download's own bytes) at
 * the form's landscape Letter shape, with Back FIRST, at the top left, to the criteria step with the same company,
 * year and month (`criteriaReturnHref`). Beside it: who the form covers, the people whose boxes print blank and why
 * (up to ten, then the Detail Listing), and what is always the employer's to complete. The employee table is NOT on
 * this screen: it is the Detail Listing (../listing), a page at a time.
 *
 * A COMPANY THAT CANNOT FILE ONE (no No. Kod Majikan, no legal name) gets the screen with the gap named and no form;
 * the PDF route refuses the same request.
 */
const MONTHS = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'] as const;
const SHOWN_GAPS = 10;

type Which = 'sip2' | 'sip2a';
const FORMS = {
  sip2: { reportId: SIP_2_REPORT_ID, base: '/payroll/sip-2', title: 'title2', notArtwork: 'notArtwork2', who: 'who2' },
  sip2a: { reportId: SIP_2A_REPORT_ID, base: '/payroll/sip-2a', title: 'title2a', notArtwork: 'notArtwork2a', who: 'who2a' },
} as const;

type Search = Record<string, string | string[] | undefined>;

export async function SipRegistrationPreview({
  which,
  searchParams,
  scope,
}: {
  which: Which;
  searchParams: Promise<Search>;
  scope: { s: SessionContext; scopeIds: readonly string[] };
}) {
  const f = FORMS[which];
  const t = await getTranslations('payroll.sipRegistration');
  const tf = await getTranslations('payroll.statutoryForms');
  const locale = await getLocale();
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === 'string' ? (sp[k] as string) : '');

  const { s, scopeIds } = scope;
  const companies = (await listCompanies(s)).filter((c) => !c.archivedAt && scopeIds.includes(c.id));
  const companyId = scopeIds.includes(one('companyId')) ? one('companyId') : '';
  const legacy = /^\d{4}-(0[1-9]|1[0-2])$/.test(one('periodKey')) ? one('periodKey') : '';
  const year = /^\d{4}$/.test(one('year')) ? one('year') : legacy.slice(0, 4);
  const month = MONTHS.includes(one('month') as (typeof MONTHS)[number]) ? one('month') : legacy.slice(5, 7);
  if (!companyId || !year || !month) redirect(criteriaHref(f.reportId));
  const periodKey = `${year}-${month}`;

  const loaded: SipRegistrationLoad<{ employees: number; pages: unknown[]; employerCode: string }> =
    which === 'sip2'
      ? await loadSip2({ companyId, periodKey, includeIncomplete: true })
      : await loadSip2a({ companyId, periodKey, includeIncomplete: true });
  if (!loaded.ok) {
    // An administrator of another company (the company is in their context only because they work there).
    if (loaded.reason === 'no-access') redirect(criteriaHref(f.reportId));
    notFound();
  }
  const { form, headerMissing, gaps } = loaded;
  const ready = headerMissing.length === 0;

  const monthFmt = new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' });
  const periodLabel = `${monthFmt.format(new Date(Date.UTC(2000, Number(month) - 1, 1)))} ${year}`;
  const companyName = companies.find((c) => c.id === companyId)?.name ?? '—';
  const title = t(f.title);
  const subtitle = `${companyName} · ${t('subtitleMonth', { month: periodLabel })}`;
  const back = { href: criteriaReturnHref(f.reportId, { companyId, year, month }), label: tf('viewer_back') };
  const documentQuery = sipRegistrationQuery({ companyId, periodKey });
  const listingHref = `${f.base}/listing?${documentQuery}`;

  const provenance = (
    <div className="rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-xs monolith:rounded-none monolith:border-hairline monolith:bg-transparent">
      <span className="font-medium">{t('notArtworkTitle')}</span> <span className="text-muted-foreground">{t(f.notArtwork)}</span>
    </div>
  );

  const tiles = (
    <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border monolith:rounded-none">
      <div className="bg-card p-3">
        <div className="text-xs text-muted-foreground">{t('tileMonth')}</div>
        <div className="text-base font-semibold">{periodLabel}</div>
        <div className="text-xs text-muted-foreground">{t('tileEmployerCode', { code: form.employerCode || '—' })}</div>
      </div>
      <div className="bg-card p-3">
        <div className="text-xs text-muted-foreground">{t('tileEmployees')}</div>
        <div className="text-base font-semibold tabular-nums" data-sip-employees>
          {form.employees}
        </div>
        <div className="text-xs text-muted-foreground">{t('tileSheets', { count: form.pages.length })}</div>
      </div>
    </div>
  );

  const who = (
    <div className="space-y-1 text-xs">
      <p className="font-medium uppercase tracking-wide text-muted-foreground">{t('whoTitle')}</p>
      <p className="text-muted-foreground">{t(f.who)}</p>
      {form.employees === 0 && <p className="text-muted-foreground">{t('noEmployees')}</p>}
    </div>
  );

  // THE PEOPLE WHOSE BOXES PRINT BLANK — named before the download, up to ten; the rest are on the Detail Listing.
  const gapsPanel =
    gaps.length > 0 ? (
      <div data-sip-gaps className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
        <p className="font-medium">{t('gapsTitle', { count: gaps.length })}</p>
        <ul className="mt-1 space-y-0.5">
          {gaps.slice(0, SHOWN_GAPS).map((g) => (
            <li key={g.employmentId}>
              {g.name} — {g.missing.join(', ')}{' '}
              <Link href={personRecordHref(g.employmentId)} className="font-medium underline underline-offset-2">
                {t('openRecord')}
              </Link>
            </li>
          ))}
        </ul>
        {gaps.length > SHOWN_GAPS && <p className="mt-1">{t('gapsMore', { count: gaps.length - SHOWN_GAPS })}</p>}
        <p className="mt-1">{t('gapsHint')}</p>
      </div>
    ) : null;

  const blank = (
    <div data-blank-boxes className="space-y-1 border-t border-border pt-3 text-xs monolith:border-ink">
      <p className="font-medium uppercase tracking-wide text-muted-foreground">{t('blankTitle')}</p>
      <p className="text-muted-foreground">{t('blankHint')}</p>
    </div>
  );

  const detailListing = (
    <div className="text-xs">
      <Link href={listingHref} data-detail-listing className={`${btnPrimary} w-full justify-center`}>
        {t('detailListing')} ({form.employees})
      </Link>
      <p className="mt-1.5 text-muted-foreground">{t('detailListingHint')}</p>
    </div>
  );

  if (!ready) {
    return (
      <div className={pageWideCls}>
        <PageHeader title={title} description={subtitle} back={back} />
        {provenance}
        <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
          <p className="font-medium">{t('headerMissingTitle')}</p>
          <ul className="mt-1 space-y-0.5">
            {headerMissing.map((h) => (
              <li key={h}>{h === 'employerCode' ? t('headerField_employerCode') : h === 'companyName' ? t('headerField_companyName') : h}</li>
            ))}
          </ul>
          <p className="mt-1">{t('headerMissingHint')}</p>
        </div>
        <p className="text-sm text-muted-foreground" data-preview-blocked>
          {t('previewBlocked')}
        </p>
      </div>
    );
  }

  return (
    <div className={pageWideCls}>
      <StatutoryPdfViewer
        title={title}
        subtitle={subtitle}
        pdfUrl={`${f.base}/pdf?${documentQuery}&disposition=inline`}
        downloads={[{ href: `${f.base}/pdf?${documentQuery}`, label: t('downloadPdf') }]}
        back={back}
        backPlacement="leading"
        openInNewTabLabel={tf('viewer_openNewTab')}
        frameTitle={tf('viewer_frameTitle', { form: title })}
        pageShape="letter-landscape"
        sidePanel={
          <>
            {tiles}
            {detailListing}
            {provenance}
            {who}
            {gapsPanel}
            {blank}
          </>
        }
      />
    </div>
  );
}
