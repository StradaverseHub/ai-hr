import { ActionButton } from '@/components/ui/action-button';
import {taxBasisNoticeReferences} from '@/packs/payroll/service';
import {taxBasisNoticeStrings} from '@/lib/payroll-tax-basis-notice-labels';
import Link from 'next/link';
import { ToastFromQuery } from '@/components/ui/toast-trigger';
import { getTranslations } from 'next-intl/server';
import { redirect } from 'next/navigation';
import { requireAdmin } from '@/lib/authz';
import { listCompanies } from '@/core/read';
import { listReports, recentReports, reportPreview } from '@/core/reporting';
import { Card, ErrorBanner, Field, PageHeader, SectionHeader, btnPrimary, inputCls, pageWideCls } from '@/components/ui';
import { DownloadCsv } from '@/components/download-csv';
import { StatutoryReportPanel } from '@/components/statutory-report-panel';
import { markFiledAction, recordReportAction, reverseFilingAction } from './actions';
import { TaxBasisRefusal, readOrTaxBasisRefusal } from '../tax-basis-refusal';
import { STATUTORY_FILED_STATUSES } from '@/db/schema';

/**
 * 6babf4f6 — THE CP22 / CP22A WORKLIST MOVED OFF THIS PAGE, to Payroll → Statutory Forms.
 *
 * It is not gone: it renders there, driven by the same `complianceWorklist` (r418: no longer as a panel at the
 * foot of Statutory Forms, but as the choose-the-employee list behind its CP22 and CP22A cards). It sat here
 * only because Statutory Forms did not exist yet, and CP22 (new joiner) and CP22A (cessation) are LHDN
 * statutory notices — exactly what somebody opening Statutory Forms is looking for, and not what
 * somebody opening the general Reports page is. One home each, so nobody has to check both.
 *
 * The report body below is now `components/statutory-report-panel.tsx`, shared with the per-form
 * statutory screen. Same markup, one copy — see that file for why.
 */

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ companyId?: string; reportId?: string; periodKey?: string; error?: string }>;
}) {
  const s = await requireAdmin();
  const t = await getTranslations('payroll.reports');
  const directory = await getTranslations('payroll.statutoryForms');
  const sp = await searchParams;
  const companies = (await listCompanies(s)).filter((c) => !c.archivedAt);
  const companyId = sp.companyId || companies[0]?.id || '';
  // Board 66175cd2 — the forms you can PRODUCE here leave out one taken off the shelf (`EPF contributions
  // (KWSP)`). Generations of it already recorded are still listed below; an old link that asks to produce
  // it lands on its shelf.
  const allReports = companyId ? await listReports(s, companyId) : [];
  const retired = allReports.find((r) => r.id === sp.reportId && !r.onShelf);
  if (retired) {
    redirect(`/payroll/statutory-forms${retired.submission ? `?body=${encodeURIComponent(retired.submission.body)}` : ''}`);
  }
  const reports = allReports.filter((r) => r.onShelf);
  const reportId = sp.reportId || reports[0]?.id || '';
  const periodKey = sp.periodKey || '';
  const canPreview = Boolean(companyId && reportId && periodKey);
  // 2026-12-01 ADR — a whole-read income-tax refusal shows its reason rather than the generic error page.
  const read = canPreview ? await readOrTaxBasisRefusal(() => reportPreview(s, { companyId, reportId, periodKey })) : null;
  if (read && !read.ok) return <TaxBasisRefusal message={read.message} backHref="/payroll/statutory-forms" />;
  const result = read?.ok ? read.value : null;
  const taxBasisNotice = {references: await taxBasisNoticeReferences(s, result?.meta.taxBasisCorrections), strings: await taxBasisNoticeStrings('applied')};
  const recent = companyId ? await recentReports(s, companyId) : [];
  const companyName = new Map(companies.map((c) => [c.id, c.name]));
  const periodKind = reports.find((r) => r.id === reportId)?.periodKind ?? 'month';
  const annual = periodKind === 'year';
  /* Translated status labels resolved through an explicit MAP rather than a computed `t(`status.${x}`)`.
     `status` is a free-text column, so a computed key would render MISSING_MESSAGE (and a raw key on the
     screen) the first time anything wrote a value this catalogue does not know. An unknown status falls
     back to its own text, which is honest. */
  const statusLabels: Record<string, string> = {
    draft: t('statusDraft'),
    submitted: t('statusSubmitted'),
    amended: t('statusAmended'),
  };
  const statusLabel = (v: string) => statusLabels[v] ?? v;

  return (
    <div className={pageWideCls}>
      <div data-tour="payroll-reports">
        <PageHeader title={t('recentTitle')} description={t('pageDescription')} back={{ href: '/payroll/statutory-forms', label: directory('pageTitle') }} />
      </div>
      <ErrorBanner message={sp.error} />
      <ToastFromQuery />

      <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-400">
        ⚠️ {t('layerABanner')}
      </div>

      {/* Where CP22 / CP22A went, said in the place they used to be — a card that simply disappears
          teaches people it was removed. */}
      <p className="text-sm text-muted-foreground">
        {t('worklistMoved')}{' '}
        {/* r418 (item 57ef8cf9) — the worklist panel this pointed at (`#worklist`) is gone; the LHDN shelf is
            where CP22 and CP22A open now, so the link goes there and says so. `worklistMovedLink` is retired. */}
        <Link href="/payroll/statutory-forms?body=lhdn" className="text-primary hover:underline">
          {t('worklistMovedLinkLhdn')}
        </Link>
      </p>

      {/* bdf7d248 (r209) — the ADR-0024 §7 worksheet's one entry point. It is reached from here rather
          than from a nav row because it answers a question somebody is asking while looking at these
          figures ("what would my statutory totals be if a second run in a month were treated as one
          month?"), and because PAYROLL_ADMIN_NAV is an exact set the sidebar test pins. */}
      <p className="text-sm text-muted-foreground">
        {t('worksheetIntro')}{' '}
        <Link href="/payroll/multi-cycle-worksheet" className="text-primary hover:underline">
          {t('worksheetLink')}
        </Link>
      </p>

      <Card data-tour="payroll-generate">
        <SectionHeader title={t('generateTitle')} />
        <form method="get" className="grid grid-cols-1 items-end gap-3 p-4 sm:grid-cols-4">
          <Field label={t('fieldCompany')}>
            <select name="companyId" defaultValue={companyId} className={inputCls}>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('fieldReport')}>
            <select name="reportId" defaultValue={reportId} className={inputCls}>
              {reports.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label={annual ? t('fieldYear') : t('fieldPeriod')}>
            <input
              name="periodKey"
              defaultValue={periodKey}
              placeholder={annual ? '2026' : '2026-07'}
              className={inputCls}
            />
          </Field>
          <button className={btnPrimary}>{t('preview')}</button>
        </form>
      </Card>

      {result && !result.meta.hasBatch && (
        <Card>
          <p className="px-4 py-6 text-center text-sm text-muted-foreground">
            {t('noBatch', { company: companyName.get(companyId) ?? '—', period: periodKey })}
          </p>
        </Card>
      )}

      {result && result.meta.hasBatch && (
        <StatutoryReportPanel
          result={result}
          taxBasisNotice={taxBasisNotice}
          /* `.slice(0, 4)`, NOT the raw periodKey. This link used to send `?year=2026-07` from a monthly
             report; the EA page tests the value against /^\d{4}$/ and silently fell back to the SERVER's
             current year — so in January you opened last month's EPF report and got this year's empty EA
             statement. The year of a month is its first four characters, and for an annual report the
             value is unchanged. */
          eaYear={periodKey.slice(0, 4)}
          strings={{
            heading: t('reportHeader', {
              label: reports.find((r) => r.id === reportId)?.label ?? t('reportFallback'),
              period: periodKey,
            }),
            readinessTitle: t('readinessTitle', { count: result.readiness.length }),
            noRows: t('noPayslips'),
          }}
          actions={
            <>
              {reportId === 'my.cp39' && result.readiness.length === 0 && (
                /* Layer-B (Exhibit 4 byte layout): each download records an artefact + event. */
                <a
                  href={`/payroll/reports/cp39-file?companyId=${companyId}&periodKey=${periodKey}`}
                  className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300"
                  title={t('cp39DownloadTitle')}
                >
                  ⬇ {t('cp39DownloadLabel')}
                </a>
              )}
              {reportId === 'my.socso-eis' && result.readiness.length === 0 && (
                /* PERKESO ASSIST combined SOCSO+EIS textfile (v2.0 with SKBBK). */
                <a
                  href={`/payroll/reports/socso-eis-file?companyId=${companyId}&periodKey=${periodKey}`}
                  className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300"
                  title={t('socsoEisDownloadTitle')}
                >
                  ⬇ {t('socsoEisDownloadLabel')}
                </a>
              )}
              <DownloadCsv
                columns={result.columns}
                rows={result.rows}
                filename={`${reportId}_${periodKey}.csv`}
              />
              <form action={recordReportAction}>
                <input type="hidden" name="companyId" value={companyId} />
                <input type="hidden" name="reportId" value={reportId} />
                <input type="hidden" name="periodKey" value={periodKey} />
                <ActionButton actionKind="generating" className={btnPrimary}>{t('recordGeneration')}</ActionButton>
              </form>
            </>
          }
        />
      )}

      <Card className="overflow-hidden">
        <SectionHeader title={t('recentTitle')} count={recent.length} />
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="px-4 py-2 font-medium">{t('colReport')}</th>
              <th className="px-4 py-2 font-medium">{t('colPeriod')}</th>
              <th className="px-4 py-2 font-medium">{t('colStatus')}</th>
              <th className="px-4 py-2 text-right font-medium">{t('colRows')}</th>
              <th className="px-4 py-2 font-medium">{t('colTablesVer')}</th>
              {/* r292 / readiness 3.2 — the column that makes "filed" a fact rather than an inference. */}
              <th className="px-4 py-2 font-medium">{t('colFiling')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {recent.map((r) => {
              const filed = (STATUTORY_FILED_STATUSES as readonly string[]).includes(r.status);
              return (
                <tr key={r.id}>
                  <td className="px-4 py-2.5">{r.reportType}</td>
                  <td className="px-4 py-2.5 font-mono text-xs">{r.periodKey}</td>
                  <td className="px-4 py-2.5 text-muted-foreground">{statusLabel(r.status)}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{r.rowCount}</td>
                  <td className="px-4 py-2.5 font-mono text-xs text-muted-foreground">{r.statutoryVersion ?? '—'}</td>
                  <td className="px-4 py-2.5">
                    {filed ? (
                      /* THE EVIDENCE, NOT A TICK. A chip reading "Submitted" on its own asks the reader
                         to take the claim on trust, which is precisely what "filed" used to mean here.
                         The acknowledgement the agency issued is shown beside it, every time. */
                      <div className="space-y-1.5">
                        <div className="font-mono text-xs">{r.ackRef}</div>
                        <div className="text-xs text-muted-foreground">
                          {r.filedOn}
                          {r.filedByName ? ` · ${r.filedByName}` : ''}
                        </div>
                        <form action={reverseFilingAction} className="flex flex-wrap items-center gap-1.5">
                          <input type="hidden" name="companyId" value={companyId} />
                          <input type="hidden" name="reportId" value={r.id} />
                          <input
                            name="reason"
                            required
                            maxLength={200}
                            placeholder={t('reverseReasonPlaceholder')}
                            className={`${inputCls} h-7 w-40 text-xs`}
                          />
                          <ActionButton actionKind="saving" className="rounded-lg border border-border px-2 py-1 text-xs hover:bg-muted">
                            {t('reverseFiling')}
                          </ActionButton>
                        </form>
                      </div>
                    ) : (
                      <form action={markFiledAction} className="flex flex-wrap items-center gap-1.5">
                        <input type="hidden" name="companyId" value={companyId} />
                        <input type="hidden" name="reportId" value={r.id} />
                        {/* MANDATORY, and `required` here is only the courtesy half: markReportFiled
                            refuses a blank or whitespace-only reference whatever posts it. */}
                        <input
                          name="ackRef"
                          required
                          maxLength={120}
                          placeholder={t('ackRefPlaceholder')}
                          title={t('ackRefHint')}
                          className={`${inputCls} h-7 w-40 text-xs`}
                        />
                        {/* The day it was lodged WITH THE AGENCY — not today by assumption. Blank means
                            today; a past date is what an operator keying last week's filing needs. */}
                        <input
                          type="date"
                          name="filedOn"
                          title={t('filedOnHint')}
                          className={`${inputCls} h-7 w-36 text-xs`}
                        />
                        <ActionButton actionKind="saving" className="rounded-lg border border-border px-2 py-1 text-xs hover:bg-muted">
                          {t('markFiled')}
                        </ActionButton>
                      </form>
                    )}
                  </td>
                </tr>
              );
            })}
            {recent.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-muted-foreground">
                  {t('recentEmpty')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
