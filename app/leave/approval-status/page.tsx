import { Suspense } from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { scopedSession } from '@/lib/scope';
import { isAdmin } from '@/lib/authz';
import { viewerEmployment } from '@/lib/viewer';
import { listEligibleLeaveTypesFor, listLeaveTypes, myOwnEmploymentSubjects } from '@/core/read';
import { OwnLeaveHistory, OwnLeaveHistoryLoading, loadOwnLeaveHistory } from '@/components/leave/own-leave-history';
import { type OwnLeaveSearch } from '@/lib/own-leave-list';
import { Card, PageHeader } from '@/components/ui';
import { leaveOfferFacts, readLeaveTypePositions } from '../own-leave-offers';

/**
 * c7655244 — LEAVE › APPROVAL STATUS (`/leave/approval-status`): the signed-in person's own leave applications, where
 * each one stands and whose approval it waits for.
 *
 * The Leave Application History c507f512 built, moved here whole from Leave Request (/leave): the filter row (From Date,
 * To Date, Status, Leave Type, Clear), the sorting, the pager, View Details with its approval progress and its Edit, Cancel
 * Leave, Cancel dates and Edit & Resubmit. It opens on every status, latest first (lib/own-leave-list.ts, decision D1).
 *
 * ── WHOSE ROWS ───────────────────────────────────────────────────────────────────────────────────────────
 * Own rows only, for everybody, a manager and an HR administrator included: the list reads the signed-in PERSON's
 * applications (core/own-leave-screens.ts ownLeaveRequestList), and nothing on the address can name another employee.
 * `employmentId` chooses which of the person's OWN employments the Edit form's figures are for, checked exactly as Leave
 * Request checks it; a value that is not theirs is a 404.
 *
 * ── WHAT IT READS ────────────────────────────────────────────────────────────────────────────────────────
 * What the list and its dialogs need, and nothing of Leave Request's: the leave types (inactive ones too, for an
 * application filed under one), the types this person may apply for, and the days beside each (one read for all of them;
 * its failure leaves the names without figures). The reasons are read by the list only when a row it shows can be
 * edited. Not the balance dashboard, the shared groups, the credits or Upcoming Leave. The list starts beside these
 * reads and streams in its own boundary.
 *
 * ── THE OLD ADDRESSES ────────────────────────────────────────────────────────────────────────────────────
 * /leave/history (Leave Request Status until c507f512) and any Leave Request address that carries the list's parameters
 * forward here with them (lib/own-leave-list.ts leaveHistoryRedirect).
 */
export default async function LeaveApprovalStatusPage({
  searchParams,
}: {
  searchParams: Promise<{
    error?: string;
    toast?: string;
    // The holiday warning a resubmission can leave (app/leave/resubmit-actions.ts).
    warnHoliday?: string;
    loaded?: string;
    state?: string;
    year?: string;
    employmentId?: string | string[];
  } & OwnLeaveSearch>;
}) {
  const { s: session } = await scopedSession();
  const [t, tMe, nav, locale, sp] = await Promise.all([
    getTranslations('leave'), getTranslations('me'), getTranslations('nav'), getLocale(), searchParams,
  ]);
  const admin = isAdmin(session);

  // The same employment rule as Leave Request (app/leave/page.tsx): one of the person's own, or the one the shell resolves.
  const selection = sp.employmentId;
  if (Array.isArray(selection)) notFound();
  const me = selection !== undefined
    ? (await myOwnEmploymentSubjects(session, { profileEdit: true })).find((row) => row.employmentId === selection) ?? null
    : await viewerEmployment(session);
  if (selection !== undefined && !me) notFound();
  if (me == null) {
    return (
      <div className="mx-auto max-w-2xl">
        <Card className="p-8 text-center">
          <h1 className="text-lg font-semibold">{t('approvalStatus.title')}</h1>
          <p className="mt-2 text-sm text-muted-foreground">{tMe('notLinked')}</p>
        </Card>
      </div>
    );
  }

  // The list starts first and is awaited in its own boundary; a failure belongs to that boundary.
  const historyP = loadOwnLeaveHistory({ session, sp, locale });
  historyP.catch(() => undefined);
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, locale, { sensitivity: 'base' });
  const [leaveTypes, eligibleLeaveTypes] = await Promise.all([
    listLeaveTypes(session, { locale, includeArchived: true }),
    listEligibleLeaveTypesFor(session, me.employmentId, locale),
  ]);
  leaveTypes.sort(byName);
  eligibleLeaveTypes.sort(byName);
  const positions = await readLeaveTypePositions(session, me.employmentId, eligibleLeaveTypes.map((lt) => lt.id));
  const offerFacts = leaveOfferFacts(leaveTypes, positions);

  // The page's own state, carried by every link and form of the list so that none of them resets it.
  const pageState = (['employmentId', 'warnHoliday', 'loaded', 'state', 'year'] as const)
    .flatMap((key) => (typeof sp[key] === 'string' && sp[key] ? [[key, sp[key]] as [string, string]] : []));
  const banner = 'rounded-lg border px-4 py-3 text-sm';
  const success = `${banner} border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-400`;

  return (
    <div className="mx-auto max-w-[100rem] space-y-6">
      <PageHeader
        title={t('approvalStatus.title')}
        description={admin
          ? t.rich('ownLeaveOnly', {
              tracker: nav('teamLeaveTracker'),
              link: (chunks) => <Link href="/leave/tracker" className="font-medium text-primary underline-offset-2 hover:underline">{chunks}</Link>,
            })
          : t('description')}
      />
      {sp.error && (
        <div className={`${banner} border-red-200 bg-red-50 text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-400`}>{sp.error}</div>
      )}
      {sp.toast === 'cancellationRequested' && <div className={success}>{t('cancelRequestedToast')}</div>}
      {sp.toast === 'cancellationApproved' && <div className={success}>{t('cancelAutoApprovedToast')}</div>}
      {sp.warnHoliday && (
        <div className={`${banner} border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-400`}>
          {t('errors.holidaysIncomplete', { loaded: sp.loaded ?? '0', state: sp.state || '—', year: sp.year ?? '' })}
        </div>
      )}
      <Suspense fallback={<OwnLeaveHistoryLoading />}>
        <OwnLeaveHistory
          data={historyP}
          session={session}
          locale={locale}
          leaveTypes={leaveTypes}
          eligibleTypeIds={new Set(eligibleLeaveTypes.map((lt) => lt.id))}
          offerFacts={offerFacts}
          offerEmploymentId={me.employmentId}
          leaveReasons={null}
          keep={pageState}
        />
      </Suspense>
    </div>
  );
}
