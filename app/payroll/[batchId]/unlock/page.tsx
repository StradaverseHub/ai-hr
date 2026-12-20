import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { requireAdmin } from '@/lib/authz';
import { settingEnabledOrDefault } from '@/core/entitlements';
import { unlockClosedBatchPreview } from '@/core/payroll';
import { payrollCloseCycleLabel } from '@/core/payslip-cycle-label';
import { Button, Card, ErrorBanner, PageHeader, SectionHeader, pageWideCls } from '@/components/ui';
import { formatPayPeriodMonth } from '@/lib/hr-date';
// Back / No return the Payroll Process list EXACTLY as it was left (9066bd6c): the list hands this link its own filter
// query as `?from=…`, whitelisted BY SHAPE here, never echoed raw.
import { payrollListReturnTo } from '@/lib/return-to';
import { unlockAction } from '../../actions';

/**
 * 02e2e6f6 — UNLOCK, a screen of its own, reached from the Payroll Process list's row menu on a Closed row.
 *
 * A SCREEN, NOT A DIALOG, for the reason the sibling Close and Reset screens document (9f8cd608): the row menu is a
 * `position: fixed` panel that closes on any scroll, and a dialog owned by it is destroyed by its own opening. This page
 * IS the confirmation: the company, period and pay cycle, what has already left the building for that month (payment
 * file exported, statutory returns filed: Unlock undoes neither), how many employees the closed-run change log will mark
 * Reprocess Required, the reason, and Yes / No.
 *
 * NOTHING ABOUT UNLOCKING IS DECIDED HERE. `unlockAction` → `unlockClosedBatch` holds every rule: the tenant switch,
 * payroll.unlock, closed-only, the overwritten-by-import refusal and the reason. The refusals this page can read for
 * itself (one read, unlockClosedBatchPreview) are shown with their reason instead of a Yes button; anything else comes
 * back from the action on `?error=`, translated, with `from` intact.
 *
 * NO CHANGES NOTHING. It is a link back to the list as it was left: no form, no post.
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function UnlockPayrollPage({
  params,
  searchParams,
}: {
  params: Promise<{ batchId: string }>;
  searchParams: Promise<{ from?: string; error?: string }>;
}) {
  const s = await requireAdmin();
  const t = await getTranslations('payroll.batch');
  const tl = await getTranslations('payroll.list');
  const locale = await getLocale();
  const { batchId } = await params;
  // A non-uuid would reach a uuid parameter and come back as a 500 where a 404 belongs.
  if (!UUID_RE.test(batchId)) notFound();
  const sp = await searchParams;
  const back = payrollListReturnTo(sp.from);
  const from = back === '/payroll' ? null : back;

  const preview = await unlockClosedBatchPreview(s, batchId);
  if (!preview) notFound();

  const cycle = payrollCloseCycleLabel(
    { historyImportAttemptId: preview.historyImport ? batchId : null, payrollCycleName: preview.payrollCycleName },
    tl(`runType.${preview.runType}`),
  );
  const month = formatPayPeriodMonth(preview.payPeriod, locale);

  const summary: { label: string; value: string }[] = [
    { label: tl('colCompany'), value: preview.companyName },
    { label: t('summaryPeriod'), value: month },
    { label: t('summaryCycle'), value: cycle },
    { label: t('closeSummaryPayslips'), value: String(preview.payslipCount) },
    // 0cb383b6 — the status change, in the Payroll Process list's own status words. Copy only: the summary renders
    // only past the refusal below, which admits a Closed native run alone, and unlockClosedBatch sets it to processed.
    // Employees the change log marks are stated beneath (unlockScreenMarked); the list then reads them Reprocess Required.
    { label: t('unlockSummaryCurrentStatus'), value: tl('status.closed') },
    { label: t('unlockSummaryNewStatus'), value: tl('status.processed') },
  ];

  const header = (
    <PageHeader
      back={{ href: back, label: t('closeBack') }}
      title={t('unlockTitle')}
      description={`${month} · ${preview.companyName}`}
    />
  );

  // Ordered as `unlockClosedBatch` asserts them, so the two surfaces agree about which reason comes first.
  const refusal = !settingEnabledOrDefault(s, 'payroll.unlock_enabled')
    ? t('unlockDisabled')
    : !preview.permitted
      ? t('unlockPermissionDenied')
      : preview.status !== 'closed' || preview.historyImport
        ? t('unlockNotClosed')
        : preview.adoptedByImport
          ? t('unlockOverwrittenByImport')
          : null;
  if (refusal) {
    return (
      <div className={pageWideCls}>
        {header}
        <ErrorBanner message={refusal} />
      </div>
    );
  }

  return (
    <div className={pageWideCls}>
      {header}

      {/* A refused unlock comes back HERE with the translated reason (unlockAction, `surface` flag). */}
      <ErrorBanner message={sp.error} />

      <Card className="px-4 py-3">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {summary.map((f) => (
            <div key={f.label}>
              <div className="text-[0.65rem] font-semibold uppercase tracking-wide text-muted-foreground">{f.label}</div>
              <div className="mt-0.5 text-sm font-medium tabular-nums">{f.value}</div>
            </div>
          ))}
        </div>
      </Card>

      <Card>
        <SectionHeader title={t('unlockTitle')} />
        <div className="space-y-3 px-4 pb-4">
          <p className="text-sm font-medium text-foreground">{t('unlockScreenQuestion', { month, cycle, company: preview.companyName })}</p>
          <p className="text-xs text-muted-foreground">{t('unlockScreenBody')}</p>
          {/* What the closed-run change log will mark, stated before anything is pressed. */}
          <p className="text-sm text-foreground">
            {preview.reprocessRequired > 0 ? t('unlockScreenMarked', { n: preview.reprocessRequired }) : t('unlockScreenNoneMarked')}
          </p>
          {(preview.warnings.paymentDisbursed || preview.warnings.statutoryFiled) && (
            <div className="space-y-1 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
              {preview.warnings.paymentDisbursed && <p>{t('unlockWarnPayment')}</p>}
              {preview.warnings.statutoryFiled && <p>{t('unlockWarnStatutory')}</p>}
              <p>{t('unlockScreenNotUndone')}</p>
            </div>
          )}
          <form action={unlockAction} className="space-y-3">
            <input type="hidden" name="batchId" value={batchId} />
            {/* Which surface pressed it: a flag, never a destination (see unlockAction). */}
            <input type="hidden" name="surface" value="unlock-screen" />
            {/* The raw filter path, not the encoded href: a FormData value must not be double-encoded. */}
            {from && <input type="hidden" name="from" value={from} />}
            <label className="block text-xs font-medium text-foreground" htmlFor="unlock-reason">
              {t('unlockReasonLabel')}
            </label>
            <textarea
              id="unlock-reason"
              name="reason"
              required
              maxLength={2000}
              rows={3}
              placeholder={t('unlockReasonPlaceholder')}
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
            />
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Link
                href={back}
                className="rounded-lg border border-border px-3 py-1.5 text-sm font-medium text-foreground transition-colors hover:bg-accent"
              >
                {t('closeConfirmNo')}
              </Link>
              <Button type="submit" size="sm">
                {t('unlockConfirmYes')}
              </Button>
            </div>
          </form>
        </div>
      </Card>
    </div>
  );
}
