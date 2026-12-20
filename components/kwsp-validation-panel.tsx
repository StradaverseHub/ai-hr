import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import type { KwspIssue, KwspLevel, KwspValidation } from '@/lib/kwsp-validation';

/**
 * Board 6bffcfc9 — THE "VALIDATION WARNINGS" PANEL beside the Borang A and BBCD previews. One component for both.
 *
 * An overall status line ("Ready to download" / "Preview generated with warnings"), then per level — Must fix, then
 * Check — the first ten issues, each naming the Employee ID, the employee, the field, the reason and the recommended
 * action (a link to where it is fixed, or, for a wage that lives on a processed payroll run, the payroll month and
 * cycles and who to contact). More than ten: "and N more — view in Detail Listing", linked to the listing filtered to
 * that level. The people left off the form (no EPF) are listed too, so nobody disappears without a word.
 *
 * Every word is an i18n key (`payroll.kwspValidation`, all six catalogs) filled with values from
 * lib/kwsp-validation.ts — deterministic, no model. The list itself is computed there, from the owners' own lists.
 */
export const KWSP_PANEL_LIMIT = 10;

const LEVEL_CLS: Record<KwspLevel, string> = {
  error: 'border-red-200 bg-red-50 text-red-900 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200',
  warning: 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200',
};

export async function KwspValidationPanel({
  validation,
  listingHref,
  payrollMonth,
  cycles,
}: {
  validation: KwspValidation;
  /** The Detail Listing of this form and selection, with its query string; `&status=` is appended per level. */
  listingHref: string;
  /** The payroll month and cycles, already worded, for the wage actions ("July 2026", "All payroll cycles"). */
  payrollMonth: string;
  cycles: string;
}) {
  const t = await getTranslations('payroll.kwspValidation');
  type Key = Parameters<typeof t>[0];
  const k = (key: string) => key as Key;

  const fieldOf = (i: KwspIssue) => (i.code === 'identity_missing' ? t(k(`field_identity_${i.detail ?? 'ic'}`)) : t(k(`field_${i.code}`)));
  const reasonOf = (i: KwspIssue) =>
    i.code === 'file_other'
      ? (i.text ?? '')
      : i.code === 'header_other'
        ? t('reason_header_other', { detail: i.detail ?? '' })
        : t(k(`reason_${i.code}`), { ...(i.values ?? {}) });
  const actionOf = (i: KwspIssue) => t(k(`action_${i.code}`), { month: payrollMonth, cycles });

  const statusText =
    validation.status === 'ready' ? t('statusReady') : t('statusWarnings');
  const statusHint =
    validation.status === 'errors' ? t('statusErrorsHint') : validation.status === 'warnings' ? t('statusWarningsHint') : t('statusReadyHint');

  const group = (level: KwspLevel) => {
    const issues = validation.issues.filter((i) => i.level === level);
    if (issues.length === 0) return null;
    const shown = issues.slice(0, KWSP_PANEL_LIMIT);
    const more = issues.length - shown.length;
    const people = level === 'error' ? validation.errorPeople : validation.warningPeople;
    return (
      <section key={level} data-kwsp-level={level} className={`rounded-md border px-3 py-2 text-xs ${LEVEL_CLS[level]}`}>
        <h3 className="font-semibold">
          {t(level === 'error' ? 'levelErrorTitle' : 'levelWarningTitle', { count: issues.length, people })}
        </h3>
        <p className="mt-0.5 opacity-90">{t(level === 'error' ? 'levelErrorHint' : 'levelWarningHint')}</p>
        <ul className="mt-2 space-y-2">
          {shown.map((i, n) => (
            <li key={`${i.employmentId ?? 'company'}-${i.code}-${n}`} data-kwsp-issue={i.code} data-employment-id={i.employmentId ?? ''}>
              <p className="font-medium">
                {i.employmentId
                  ? t('employeeLine', { id: i.staffNo || t('noEmployeeId'), name: i.name })
                  : t('companyLine')}
              </p>
              <p>
                <span className="font-medium">{fieldOf(i)}</span> — {reasonOf(i)}
              </p>
              <p className="opacity-90">
                {actionOf(i)}{' '}
                {i.actionHref && (
                  <Link href={i.actionHref} className="font-medium underline underline-offset-2">
                    {t(i.employmentId ? 'openRecord' : 'openCompany')}
                  </Link>
                )}
              </p>
            </li>
          ))}
        </ul>
        {more > 0 && (
          <Link
            href={`${listingHref}&status=${level}`}
            data-kwsp-more={level}
            className="mt-2 inline-block font-medium underline underline-offset-2"
          >
            {t('moreInListing', { count: more })}
          </Link>
        )}
      </section>
    );
  };

  const leftShown = validation.leftOff.slice(0, KWSP_PANEL_LIMIT);
  const leftMore = validation.leftOff.length - leftShown.length;

  return (
    <div data-kwsp-validation-panel data-kwsp-status={validation.status} className="space-y-3">
      <div
        className={`rounded-md border px-3 py-2 text-sm ${
          validation.status === 'ready'
            ? 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200'
            : LEVEL_CLS[validation.status === 'errors' ? 'error' : 'warning']
        }`}
      >
        <h2 className="text-xs font-medium uppercase tracking-wide opacity-80">{t('title')}</h2>
        <p className="font-semibold" data-kwsp-status-text>
          {statusText}
        </p>
        <p className="mt-0.5 text-xs">{statusHint}</p>
      </div>
      {group('error')}
      {group('warning')}
      {validation.leftOff.length > 0 && (
        <section data-kwsp-left-off className="rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
          <h3 className="font-semibold text-foreground">{t('leftOffTitle', { count: validation.leftOff.length })}</h3>
          <p className="mt-0.5">{t('leftOffHint')}</p>
          <ul className="mt-1 space-y-0.5">
            {leftShown.map((p) => (
              <li key={p.employmentId}>{t('employeeLine', { id: p.staffNo || t('noEmployeeId'), name: p.name })}</li>
            ))}
          </ul>
          {leftMore > 0 && (
            <Link href={`${listingHref}&status=off`} className="mt-1 inline-block font-medium underline underline-offset-2">
              {t('moreInListing', { count: leftMore })}
            </Link>
          )}
        </section>
      )}
    </div>
  );
}
