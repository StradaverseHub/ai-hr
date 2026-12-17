import { getTranslations } from 'next-intl/server';
import type { SessionContext } from '@/db/client';
import { EmployeeName } from '@/components/ui';
import type { InquiryQuery } from '@/lib/leave-inquiry-query';
import { InquiryQueryError } from '@/lib/leave-inquiry-query';
import { leaveInquirySnapshot, leaveManagementHeaderTx } from '@/packs/leave/service';

/**
 * 73772a36 — THE LEAVE MANAGEMENT EMPLOYEE HEADER. Server component, mounted by the page inside a
 * `<Suspense key={employmentId}>`: a different employee is a different boundary, so the previous person's
 * header is replaced by the loading line the moment the new page renders and never sits beside the new
 * person's tabs. Switching TAB keeps the key, so the header stays in place.
 *
 * It reads through its OWN inquiry snapshot rather than trusting the page's: the snapshot re-admits the
 * administrator's companies and refuses an employee outside them, so this component cannot be handed a
 * person the inquiry screens could not show. One row, one read.
 */
export async function LeaveManagementHeader({
  session,
  scopeIds,
  query,
  today,
  retryHref,
}: {
  session: SessionContext;
  scopeIds: string[];
  query: InquiryQuery;
  today: string;
  retryHref: string;
}) {
  const t = await getTranslations('leaveManagement');
  const tStatus = await getTranslations('people.employeeStatus');
  let header: Awaited<ReturnType<typeof leaveManagementHeaderTx>>;
  try {
    header = await leaveInquirySnapshot(
      session,
      scopeIds,
      query,
      (tx, scope) => leaveManagementHeaderTx(tx, session, scope, query, today),
      { selectionOnly: true },
    );
  } catch (error) {
    if (!(error instanceof InquiryQueryError)) throw error;
    header = null;
  }
  if (!header) {
    return (
      <p role="alert" className="min-w-0 flex-1 text-sm text-muted-foreground">
        {t('headerUnavailable')}{' '}
        <a href={retryHref} className="text-primary underline underline-offset-4">{t('resetWorkspace')}</a>
      </p>
    );
  }
  const facts: [string, string | null][] = [
    [t('company'), header.company],
    [t('department'), header.department],
    [t('position'), header.position],
    [t('grade'), header.grade],
    [t('status'), tStatus(header.status)],
  ];
  return (
    <div data-employee-header={header.employmentId} className="min-w-0 flex-1 space-y-2">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <EmployeeName name={header.name} className="text-lg font-semibold text-foreground" />
        <span className="text-sm font-medium text-muted-foreground">
          {t('employeeId')}: <span className="font-mono text-foreground">{header.employeeCode ?? t('notSet')}</span>
        </span>
      </div>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs sm:grid-cols-3 xl:grid-cols-5">
        {facts.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="truncate font-medium text-foreground">{value || t('notSet')}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
