import { ActionButton } from '@/components/ui/action-button';
import { EarnedCreditTable } from '@/components/leave/earned-credit-cells';
import { getLocale, getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { ADD_REPLACEMENT_CREDIT_HREF } from '@/lib/leave-credit-grant';
import { REPLACEMENT_CREDIT_PAGE_SIZE } from '@/lib/leave-credit-movements';
import { CREDIT_REGISTER_STATUSES, type CreditRegisterStatus } from '@/lib/leave-credit-register';
import { creditListFilters, creditListHref } from '@/lib/replacement-credit-list';

import { requireAdmin } from '@/lib/authz';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { DAY_DASH, formatDays } from '@/lib/day-format';
import { hoursText } from '@/lib/replacement-credit-settings';
import { employeeLabel } from '@/lib/employee-code';
import { replacementLeaveSummary } from '@/core/read';
import { isModuleEnabledOrFalse } from '@/core/entitlements';
import { creditEmployee, hasCreditsEndingAtYearClose, listEarnedLeaveCredits } from '@/packs/leave/service';
import { Card, ErrorBanner, PageHeader, btnPrimary } from '@/components/ui';
import { LeaveConfigMap, leaveConfigPageHeader } from '@/components/leave-config-map';
import { LeaveCreditReverseDialog } from '@/components/leave/leave-credit-reverse-dialog';
import { ReplacementCreditDetailsButton } from '@/components/leave/replacement-credit-details';
import { closeReplacementLeaveYearAction, runToilExpiryAction } from '../../actions';
import { ToilSweepJobPanel } from '@/components/leave/toil-sweep-job-panel';
import { activeToilSweepJob, readToilSweepJob } from '@/core/toil-sweep-job';
import { TOIL_SWEEP_JOB_KINDS, type ToilSweepJobProgress } from '@/lib/toil-sweep-job';
import { readReplacementCreditDetailsAction, readReplacementCreditHistoryAction, reverseLeaveCreditAction, searchReplacementCreditEmployeesAction } from './actions';
import { AuditHistoryButton } from './audit-history';
import { CreditSummary } from './credit-summary';
import { CreditListFilter } from './list-filter';
import { NumberedPager } from './numbered-pager';
import { replacementCreditCompanies } from './scope';

/**
 * The Credits tab lists one row per earned lot, its actual consumed amounts and remaining balance, 50 at a time.
 * 939767d3 — above it, one set of figures: the list's own columns added up over every credit the filters leave, so the two
 * always agree. Every movement is in Audit History, a panel opened by its button: THIS PAGE NEVER READS THE LEDGER, nor
 * every employee. The filters and the page number are in the address; the panel's own are not, for they can name an employee.
 *
 * Module wind-down remains available while credits are outstanding, including expiry/year-end settlement
 * and reversals. Add remains entitlement-gated. All data comes from the existing scoped credit, allocation
 * and ledger owners; this page writes no new accounting facts.
 *
 * ⚠️ GATED ON `toil`, WITH ONE DELIBERATE EXCEPTION — THE WIND-DOWN ARGUMENT, carried over from /admin/toil
 * (now a redirect stub) and not to be tidied away. The row is hidden without the module (sidebar) and this
 * page shows only a notice. BUT the two settlement sweeps are deliberately not entitlement-gated, and must
 * never be re-gated through the UI either: a tenant whose module lapses (trial end, downgrade, non-payment)
 * still owes the credits already banked, and for a First-Schedule employee that debt is statutory — unused
 * credit must convert to pay, never lapse (core/toil.ts `runToilExpiry`). This page is the sweeps' only
 * caller (there is no cron), so hiding them would strand the obligation. So when the module is off AND credits
 * are still outstanding, the page opens a WIND-DOWN view: the credits, their figures, Audit History, the sweeps and Reverse —
 * no Add (and Replacement Credit Configuration shows only the notice). Those services are admin-only by design; adding a credit
 * and saving the rules refuse in the service without the module regardless of what this page renders.
 */
export default async function LeaveConfigLeaveCreditPage({
  searchParams,
}: {
  searchParams: Promise<{
    employee?: string;
    status?: string;
    from?: string;
    to?: string;
    page?: string;
    error?: string;
    granted?: string;
    otDate?: string;
    otMinutes?: string;
    unchecked?: string;
    reversed?: string;
    otBackDate?: string;
    otBackMinutes?: string;
    processed?: string;
    converted?: string;
    lapsed?: string;
    skipped?: string;
    closed?: string;
    closedAlready?: string;
    closedProcessed?: string;
    closedConverted?: string;
    closedLapsed?: string;
    closedCarried?: string;
    job?: string;
  }>;
}) {
  const s = await requireAdmin();
  const t = await getTranslations('admin.leaveCredit');
  const tToil = await getTranslations('admin.toilPolicy');
  const tr = await getTranslations('admin.leaveCreditRegister');
  const locale = await getLocale();
  const sp = await searchParams;
  const header = await leaveConfigPageHeader('leaveCredit');
  const today = todayInKualaLumpur();

  const moduleOn = isModuleEnabledOrFalse(s, 'toil');
  const visibleIds = await replacementCreditCompanies(s);
  // READ UNCONDITIONALLY (ADR-0077 slice 3, carried over from /admin/toil): the outstanding count is what
  // decides whether a tenant without the module still gets the wind-down view.
  const summary = await replacementLeaveSummary(s, visibleIds);
  const windDown = !moduleOn && summary.activeAccruals > 0;
  const showCredits = moduleOn || windDown;
  // 29246f3d: only a credit granted while carry forward was off is ended by the year-end close; without one there is no button.
  const yearEnd = showCredits && visibleIds.length > 0 && (await hasCreditsEndingAtYearClose(s));
  // The two sweeps run in the background (the buttons enqueue them): the one just started, or the person's own
  // running one of each kind, rejoined after a reload. A finished one hands over to the banner below.
  const named = sp.job ? await readToilSweepJob(s, sp.job) : null;
  const sweepJobs = (await Promise.all(TOIL_SWEEP_JOB_KINDS.map((kind) => (named?.kind === kind ? named : activeToilSweepJob(s, kind)))))
    .filter((job): job is ToilSweepJobProgress => job !== null);

  // An employee this administrator may not see is no filter, exactly as one who does not exist.
  const asked = creditListFilters(sp);
  const employee = showCredits && asked.employee ? await creditEmployee(s, { companyIds: visibleIds, employmentId: asked.employee }) : null;
  const filters = { ...asked, employee: employee?.id };
  const register = showCredits
    ? await listEarnedLeaveCredits(s, {
        companyIds: visibleIds,
        employmentId: filters.employee,
        status: filters.status,
        from: filters.from,
        to: filters.to,
        page: Number(sp.page),
        limit: REPLACEMENT_CREDIT_PAGE_SIZE,
        today,
      })
    : null;

  const fmtDate = (iso: string | null) => {
    if (!iso) return DAY_DASH;
    try {
      return new Intl.DateTimeFormat(locale, { day: '2-digit', month: 'short', year: 'numeric' }).format(
        new Date(`${iso.slice(0, 10)}T00:00:00`),
      );
    } catch {
      return iso;
    }
  };
  const hoursOf = (minutes: string | undefined) => hoursText(Number(minutes ?? 0));

  const statuses: Record<CreditRegisterStatus, string> = {
    available: tr('available'),
    partially_used: tr('partiallyUsed'),
    fully_used: tr('fullyUsed'),
    expired: tr('expired'),
    reversed: tr('reversed'),
    paid_out: tr('paidOut'),
  };

  const banner = (text: string, ...extras: (string | undefined)[]) => (
    <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
      {text}
      {extras.map((extra) => extra && <span key={extra} className="mt-1 block font-medium">{extra}</span>)}
    </div>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title={header.title}
        description={header.description}
        actions={
          showCredits ? (
            <>
              <AuditHistoryButton employee={employee} read={readReplacementCreditHistoryAction} search={searchReplacementCreditEmployeesAction} />
              {moduleOn && (
                <Link href={ADD_REPLACEMENT_CREDIT_HREF} className={btnPrimary} data-testid="leave-credit-add">
                  {t('addButton')}
                </Link>
              )}
            </>
          ) : undefined
        }
      />
      {/* The row's tab strip (Credits · Rules), drawn by the map — this page draws no strip of its own. */}
      <LeaveConfigMap current="leaveCredit" />

      <ErrorBanner message={sp.error} />

      {!showCredits ? (
        <Card className="p-4" data-testid="leave-credit-module-off">
          <h2 className="text-sm font-semibold text-foreground">{t('moduleOffTitle')}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{t('moduleOffBody')}</p>
        </Card>
      ) : (
        <>
          {windDown && (
            <div
              className="rounded-lg border border-amber-200 bg-amber-50/70 px-4 py-3 text-sm text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300"
              data-testid="leave-credit-wind-down"
            >
              {t('windDown', { accruals: summary.activeAccruals })}
            </div>
          )}
          {/* ⚠️ MONEY, SAID OUT LOUD. Adding a credit took that day's overtime out of payroll; reversing one
              put it back. The banner names the date and the hours either way. */}
          {sp.granted !== undefined &&
            banner(
              t('banner.granted', { days: formatDays(Number(sp.granted)) }),
              // r406 — several dates now (one row each); listed, each formatted. One date reads exactly as before.
              sp.otDate
                ? t('banner.grantedOvertime', { hours: hoursOf(sp.otMinutes), date: sp.otDate.split(',').map((d) => fmtDate(d)).join(', ') })
                : undefined,
              // 3f49a779 — nobody could read attendance for these dates, so nobody knows what overtime they hold.
              sp.unchecked ? t('banner.grantedUnchecked', { date: sp.unchecked.split(',').map((d) => fmtDate(d)).join(', ') }) : undefined,
            )}
          {sp.reversed !== undefined &&
            banner(
              t('banner.reversed', { days: formatDays(Number(sp.reversed)) }),
              sp.otBackDate
                ? t('banner.reversedOvertime', { hours: hoursOf(sp.otBackMinutes), date: fmtDate(sp.otBackDate) })
                : undefined,
            )}
          {sweepJobs.map((job) => (
            <ToilSweepJobPanel key={job.id} job={job} />
          ))}
          {sp.processed !== undefined &&
            banner(
              Number(sp.processed) === 0
                ? tToil('processedNone')
                : tToil('processedBanner', {
                    processed: Number(sp.processed),
                    converted: Number(sp.converted ?? 0),
                    lapsed: Number(sp.lapsed ?? 0),
                  }),
            )}
          {/* The partial sweep, amber (review r3): another company's statutory settlement left unsettled is
              not a success. */}
          {Number(sp.skipped ?? 0) > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-4 py-3 text-sm text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
              {tToil('processedSkipped', { skipped: Number(sp.skipped) })}
            </div>
          )}
          {sp.closed !== undefined &&
            banner(
              Number(sp.closedAlready) === 1
                ? tToil('closeAlready')
                : tToil('closeBanner', {
                    processed: Number(sp.closedProcessed ?? 0),
                    converted: Number(sp.closedConverted ?? 0),
                    lapsed: Number(sp.closedLapsed ?? 0),
                    carried: Number(sp.closedCarried ?? 0),
                  }),
            )}

          <CreditSummary summary={register!.summary} employee={employee && employeeLabel(employee.employeeCode, employee.name)} />

          <Card className="p-4">
            <CreditListFilter
              filters={filters}
              employee={employee}
              statuses={CREDIT_REGISTER_STATUSES.map((value) => ({ value, label: statuses[value] }))}
              search={searchReplacementCreditEmployeesAction}
            />
          </Card>

          <Card className="p-4">
            <EarnedCreditTable
              rows={register!.rows}
              action={(row) => (
                <div className="flex flex-col items-start gap-1.5">
                  <ReplacementCreditDetailsButton accrualId={row.accrualId} read={readReplacementCreditDetailsAction} />
                  {row.reversible && <LeaveCreditReverseDialog accrualId={row.accrualId} action={reverseLeaveCreditAction} />}
                </div>
              )}
            />
            <div className="mt-3">
              <NumberedPager page={register!.page} matched={register!.matched} go={{ href: (page) => creditListHref(filters, page) }} />
            </div>
            <p className="mt-3 text-xs text-muted-foreground">{tr('usageHint')}</p>
            <p className="mt-1 text-xs text-muted-foreground">{t('reverseFootnote')}</p>
          </Card>

          {/* The two settlement sweeps, moved from /admin/toil (a redirect stub now). NOT behind the module — see this file's header. */}
          {visibleIds.length > 0 && (
            <Card className="p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-foreground">{tToil('processTitle')}</h2>
                  <p className="mt-0.5 text-xs text-muted-foreground">{tToil('processHint')}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <form action={runToilExpiryAction}>
                    <ActionButton actionKind="submitting" className={btnPrimary}>{tToil('processButton')}</ActionButton>
                  </form>
                  {yearEnd ? (
                    <form action={closeReplacementLeaveYearAction} data-testid="replacement-leave-year-close">
                      <ActionButton actionKind="saving" className={btnPrimary}>{tToil('closeYearButton')}</ActionButton>
                    </form>
                  ) : null}
                </div>
              </div>
              {yearEnd ? <p className="mt-2 text-xs text-muted-foreground">{tToil('closeYearHint')}</p> : null}
            </Card>
          )}
        </>
      )}
    </div>
  );
}
