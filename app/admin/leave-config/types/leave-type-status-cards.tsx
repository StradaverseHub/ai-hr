/**
 * 9fc1a7ab (Stage 1) — the Leave Type tab's two status cards, drawn above the workspace when the address asks for
 * them:
 *
 *  · `?archiveCheck=<id>` — ARCHIVE PRE-CHECK. What archiving this leave type would leave behind: employees an
 *    entitlement table still reaches, table versions that start later, applications waiting for a decision and
 *    employees with a balance. Archiving keeps every record (it stops the type being offered and processed), so the
 *    card warns and the administrator confirms; the confirm posts the existing archive action unchanged.
 *    a32e894e Stage 1 (owner-approved plan) — this is now what Delete opens on a leave type with records: it is worded
 *    as a delete ("Delete Leave Type?", the reporter's sentence, then why the history is kept), still lists what is
 *    attached, and its confirm still posts the archive action — the type leaves the list and the apply screens, and
 *    every record stays. Restore (the "Removed leave types" list) brings it back.
 *  · `?duplicate=<id>` — DUPLICATE AS NEW LEAVE TYPE (a32e894e: shown to HR as Copy). A code and a name; the new type copies the settings and the
 *    entitlement tables, never balances or history, and starts inactive.
 *
 * Server components with plain forms: nothing crosses into a client island.
 */
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { ActionButton } from '@/components/ui/action-button';
import { Card, ErrorBanner, Field, SectionHeader, btnGhost, btnPrimary, inputCls } from '@/components/ui';
import type { LeaveTypeArchiveCheck } from '@/core/admin';

const shown = (n: number) => (n > 1000 ? '1,000+' : String(n));

export async function LeaveTypeArchiveCheckCard({
  check,
  cancelHref,
  archiveAction,
}: {
  check: LeaveTypeArchiveCheck;
  cancelHref: string;
  archiveAction: (fd: FormData) => Promise<void>;
}) {
  const t = await getTranslations('admin.leaveConfigTypes.archiveCheck');
  const tLeave = await getTranslations('admin.leave');
  const warnings = [
    check.employeesCovered > 0 ? t('employeesCovered', { count: check.employeesCovered }) : null,
    check.futureTableVersions > 0 ? t('futureTableVersions', { count: check.futureTableVersions }) : null,
    check.pendingApplications > 0 ? t('pendingApplications', { count: shown(check.pendingApplications) }) : null,
    check.employeesWithBalance > 0 ? t('employeesWithBalance', { count: shown(check.employeesWithBalance) }) : null,
  ].filter((w): w is string => w !== null);
  return (
    <Card data-testid="leave-type-archive-check-card">
      <SectionHeader title={tLeave('deleteLeaveTypeTitle')} />
      <div className="space-y-3 p-4 text-sm">
        <p className="font-medium text-foreground">{check.name}</p>
        <p>{tLeave('deleteLeaveTypeBody')}</p>
        <p data-testid="delete-keeps-history">{tLeave('deleteLeaveTypeHistory')}</p>
        <p className="text-muted-foreground">{t('deleteAttachedIntro')}</p>
        {warnings.length === 0 ? (
          <p data-testid="archive-check-clear">{t('nothingAttached')}</p>
        ) : (
          <ul className="list-disc space-y-1 pl-5 text-amber-900 dark:text-amber-200" data-testid="archive-check-warnings">
            {warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        )}
        <p className="text-xs text-muted-foreground">{t('deleteKeepsRecords')}</p>
        <form action={archiveAction} className="flex flex-wrap items-center gap-2">
          <input type="hidden" name="id" value={check.leaveTypeId} />
          <input type="hidden" name="archived" value="true" />
          <ActionButton actionKind="saving" className={btnPrimary} data-testid="archive-check-confirm">
            {tLeave('deleteConfirmLabel')}
          </ActionButton>
          <Link href={cancelHref} className={btnGhost}>
            {t('cancel')}
          </Link>
        </form>
      </div>
    </Card>
  );
}

export async function LeaveTypeDuplicateCard({
  source,
  sharedBalanceFrom,
  earnedMethodNotCopied,
  error,
  cancelHref,
  duplicateAction,
}: {
  source: { id: string; name: string; code: string };
  /** The leave type the source deducts its balance from (and so will the copy), or null. */
  sharedBalanceFrom?: string | null;
  /** The source earns through the year (Earned Accrual, Annual Leave only), which the copy cannot. */
  earnedMethodNotCopied?: boolean;
  error?: string;
  cancelHref: string;
  duplicateAction: (fd: FormData) => Promise<void>;
}) {
  const t = await getTranslations('admin.leaveConfigTypes.duplicate');
  return (
    <Card data-testid="leave-type-duplicate-card">
      <SectionHeader title={t('title', { name: source.name })} />
      <form action={duplicateAction} className="grid grid-cols-1 items-end gap-3 p-4 sm:grid-cols-2">
        <input type="hidden" name="sourceId" value={source.id} />
        <p className="col-span-full text-sm text-muted-foreground">{t('intro')}</p>
        {error ? (
          <div className="col-span-full">
            <ErrorBanner message={error} />
          </div>
        ) : null}
        <Field label={t('code')}>
          <input name="code" required defaultValue={`${source.code}_COPY`.slice(0, 32)} className={`${inputCls} uppercase`} />
        </Field>
        <Field label={t('name')}>
          <input name="name" required defaultValue={t('defaultName', { name: source.name })} className={inputCls} />
        </Field>
        <p className="col-span-full text-xs text-muted-foreground">{t('copies')}</p>
        {sharedBalanceFrom ? (
          <p className="col-span-full text-xs text-amber-800 dark:text-amber-300" data-testid="duplicate-shared-balance">
            {t('sharedBalance', { source: sharedBalanceFrom })}
          </p>
        ) : null}
        {earnedMethodNotCopied ? (
          <p className="col-span-full text-xs text-amber-800 dark:text-amber-300" data-testid="duplicate-earned-not-copied">
            {t('earnedNotCopied')}
          </p>
        ) : null}
        <div className="col-span-full flex justify-end gap-2">
          <Link href={cancelHref} className={btnGhost}>
            {t('cancel')}
          </Link>
          <ActionButton actionKind="saving" className={btnPrimary} data-testid="duplicate-confirm">
            {t('confirm')}
          </ActionButton>
        </div>
      </form>
    </Card>
  );
}
