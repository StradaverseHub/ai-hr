/**
 * 9fc1a7ab (Stage 1) — REVIEW & ACTIVATE, the last section of the Leave Policy tab (69d66f90: the tab is one page; this
 * is its last section, and each Fix / Edit link scrolls to the section that fixes it).
 *
 * The leave type's whole policy on one page, read from the leave type's own columns (the values every other step of
 * the tab edits and the engine reads — nothing is copied), the checks of core/leave-policy-review.ts with a link to the
 * step that fixes each, and, for an inactive leave type, "Make active" — the existing archive/restore action, which
 * refuses while a blocking check is open. Server component: composed by the page and handed to the client workspace as
 * a rendered node (test/server-client-boundary.test.ts).
 */
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui';
import { formatDays } from '@/lib/day-format';
import { leavePolicyMayActivate, type LeavePolicyFinding, type LeavePolicyStep } from '@/core/leave-policy-review';

export type LeavePolicyReviewData = {
  id: string;
  name: string;
  archived: boolean;
  yearCycleOverride: string | null;
  accrualMethod: string | null;
  accrualUnconfigured: boolean;
  accrualDay: number | null;
  roundingMethod: string | null;
  entitlementRoundingMethod: string | null;
  carryForwardEnabled: boolean | null;
  carryForwardMax: number | null;
  carryForwardPercent: number | null;
  carryForwardExpiryMode: string | null;
  carryForwardExpiryMonths: number | null;
  maxBalanceDays: number | null;
  allowNegativeBalance: boolean;
  maxNegativeBalance: number | null;
  durations: string[] | null;
  backdatingLimitDays: number | null;
  minAdvanceDays: number | null;
  /** 0a9934e0 stage 1 — Minimum days per application; null is no minimum. */
  minDaysPerApplication: number | null;
  maxConsecutiveDays: number | null;
  requiresDocument: boolean;
  employeeRemarkRequired: boolean;
  tablesInForce: number;
  /** b3a88b4c — Replacement Leave whose days come from credits: the box, and which of its own settings are still shown on
   *  this tab. The rest are not listed here either. Absent for every other leave type. */
  replacement?: { follows: boolean; shows: { tables: boolean; earning: boolean; negativeBalance: boolean } } | null;
};

const CYCLE_KEY: Record<string, string> = {
  c2c: 'subStep.yearTypeC2c',
  a2a: 'subStep.yearTypeA2a',
  a2c: 'subStep.yearTypeA2c',
  event: 'subStep.yearTypeEvent',
};
const EARNING_KEY: Record<string, string> = {
  earned_monthly: 'subStep.earningByMonth',
  earned_daily: 'subStep.earningDaily',
  earned_yearly: 'subStep.earningYearlyStartName',
  earned_yearly_end: 'subStep.earningYearlyEndName',
};

export async function LeavePolicyReview({
  data,
  findings,
  stepHref,
  stepPlace,
  activateAction,
}: {
  data: LeavePolicyReviewData;
  findings: LeavePolicyFinding[];
  /** The address of the place that fixes a finding (a section of this page, or the Entitlement Table step) for this
   *  leave type. ef42c78b: `finding` is the check it is asked for, so the employees it counted can be listed. */
  stepHref: (step: LeavePolicyStep, finding?: string) => string;
  /** 69d66f90 — the place on the Leave Policy page that fixes a finding (null: it is fixed on another tab). The link
   *  carries it as `data-leave-section`, so the workspace around this section scrolls there, and unfolds it, without
   *  reloading the page; the address still opens it from anywhere else. */
  stepPlace?: (step: LeavePolicyStep) => string | null;
  activateAction: (fd: FormData) => Promise<unknown>;
}) {
  const t = await getTranslations('admin.leaveConfigTypes.review');
  const tLeave = await getTranslations('admin.leave');
  const yes = t('yes');
  const no = t('no');
  const none = t('none');
  const days = (n: number | null) => (n == null ? none : t('days', { days: formatDays(n) }));

  const cycle = data.yearCycleOverride ? tLeave(CYCLE_KEY[data.yearCycleOverride] ?? 'subStep.yearTypeC2c') : t('companyCycle');
  const earning = data.accrualUnconfigured
    ? tLeave('subStep.earningNotConfigured')
    : data.accrualMethod === 'earned_quarterly'
      ? tLeave('earnedMethodQuarterly')
      : tLeave(EARNING_KEY[data.accrualMethod ?? ''] ?? 'subStep.earningYearly');
  const rounding = (m: string | null) => (m === 'custom' ? t('roundingCustom') : m && m !== 'none' ? t('roundingStandard') : t('roundingNone'));
  const carry = !data.carryForwardEnabled
    ? no
    : data.carryForwardPercent != null
      ? t('carryPercent', { percent: data.carryForwardPercent })
      : data.carryForwardMax != null
        ? t('carryCap', { days: formatDays(data.carryForwardMax) })
        : yes;
  const expiry = !data.carryForwardEnabled
    ? none
    : data.carryForwardExpiryMode === 'months' && data.carryForwardExpiryMonths != null
      ? t('expiryMonths', { months: data.carryForwardExpiryMonths })
      : data.carryForwardExpiryMode === 'date'
        ? t('expiryDate')
        : none;
  const negative = !data.allowNegativeBalance ? no : data.maxNegativeBalance == null ? t('negativeNoLimit') : days(data.maxNegativeBalance);
  const halfDay = (data.durations ?? []).some((d) => d === 'half_day_am' || d === 'half_day_pm');

  const shows = data.replacement?.shows ?? { tables: true, earning: true, negativeBalance: true };
  const tFollow = await getTranslations('admin.followReplacementCredit');
  const sections: { title: string; step: LeavePolicyStep; rows: [string, string][] }[] = [
    {
      title: shows.earning ? t('section.cycleEarning') : tFollow('title'),
      step: 'cycle',
      rows: [
        ...(data.replacement ? [[tFollow('label'), data.replacement.follows ? yes : no] as [string, string]] : []),
        [t('row.cycle'), cycle],
        ...(shows.earning
          ? ([
              [t('row.earning'), earning],
              [t('row.postingDay'), data.accrualDay == null ? none : String(data.accrualDay)],
            ] as [string, string][])
          : []),
      ],
    },
    ...(shows.earning
      ? [
          {
            title: t('section.prorationRounding'),
            step: 'earning' as const,
            rows: [
              [t('row.rounding'), rounding(data.roundingMethod)],
              [t('row.entitlementRounding'), rounding(data.entitlementRoundingMethod)],
            ] as [string, string][],
          },
        ]
      : []),
    ...(shows.tables
      ? [
          {
            title: t('section.carryBalance'),
            step: 'carry' as const,
            rows: [
              [t('row.carry'), carry],
              [t('row.expiry'), expiry],
              [t('row.maxBalance'), days(data.maxBalanceDays)],
              [t('row.negative'), negative],
            ] as [string, string][],
          },
        ]
      : shows.negativeBalance
        ? [{ title: t('row.negative'), step: 'balance' as const, rows: [[t('row.negative'), negative]] as [string, string][] }]
        : []),
    {
      title: t('section.application'),
      step: 'application',
      rows: [
        [t('row.halfDay'), halfDay ? yes : no],
        [t('row.backdating'), data.backdatingLimitDays == null ? none : days(data.backdatingLimitDays)],
        [t('row.notice'), data.minAdvanceDays == null ? none : days(data.minAdvanceDays)],
        [t('row.minDays'), days(data.minDaysPerApplication)],
        [t('row.maxConsecutive'), days(data.maxConsecutiveDays)],
        [t('row.reason'), data.employeeRemarkRequired ? yes : no],
        [t('row.attachment'), data.requiresDocument ? yes : no],
      ],
    },
    ...(shows.tables
      ? [{ title: t('section.tables'), step: 'tables' as const, rows: [[t('row.tablesInForce'), String(data.tablesInForce)]] as [string, string][] }]
      : []),
  ];

  const blocking = findings.filter((f) => f.severity === 'blocking');
  const warnings = findings.filter((f) => f.severity === 'warning');
  const mayActivate = leavePolicyMayActivate(findings);

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-xs text-muted-foreground">{t('intro')}</p>
        <div className="grid gap-3 md:grid-cols-2">
          {sections.map((sec) => (
            <section key={sec.title} className="space-y-1.5 rounded-lg border border-border p-3" data-testid={`review-section-${sec.step}`}>
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-medium">{sec.title}</h3>
                <Link href={stepHref(sec.step)} data-leave-section={stepPlace?.(sec.step) ?? undefined} className="text-xs text-primary underline underline-offset-4">
                  {t('edit')}
                </Link>
              </div>
              <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 text-xs">
                {sec.rows.map(([label, value]) => (
                  <div key={label} className="contents">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="text-right text-foreground">{value}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>

        <section className="space-y-2" data-testid="review-checks">
          <h3 className="text-sm font-medium">{t('checksTitle')}</h3>
          {findings.length === 0 ? (
            <p className="text-xs text-emerald-700 dark:text-emerald-400" data-testid="review-all-clear">
              {t('allClear')}
            </p>
          ) : (
            <ul className="space-y-1.5">
              {[...blocking, ...warnings].map((f) => (
                <li
                  key={f.code}
                  data-testid={`review-check-${f.code}`}
                  data-severity={f.severity}
                  className={`flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs ${
                    f.severity === 'blocking'
                      ? 'border-red-300 bg-red-50/60 text-red-900 dark:border-red-800 dark:bg-red-950/30 dark:text-red-200'
                      : 'border-amber-300 bg-amber-50/60 text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200'
                  }`}
                >
                  <span>
                    <span className="font-medium">{f.severity === 'blocking' ? t('mustFix') : t('check')}: </span>
                    {t(`checkText.${f.code}`, { count: f.count ?? 0 })}
                  </span>
                  <Link href={stepHref(f.step, f.code)} data-leave-section={stepPlace?.(f.step) ?? undefined} className="underline underline-offset-4">
                    {t('fix')}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="space-y-2 border-t border-border pt-3" data-testid="review-activation">
          <p className="text-xs">
            {t('statusLine', { status: data.archived ? t('statusInactive') : t('statusActive') })}
          </p>
          {data.archived ? (
            mayActivate ? (
              <form action={activateAction as (fd: FormData) => Promise<void>} className="flex flex-wrap items-center gap-2">
                <input type="hidden" name="id" value={data.id} />
                <input type="hidden" name="archived" value="false" />
                <input type="hidden" name="returnTo" value="policy" />
                <Button type="submit" size="sm" data-testid="review-activate">
                  {t('activate')}
                </Button>
                <span className="text-xs text-muted-foreground">{t('activateHelp')}</span>
              </form>
            ) : (
              <p className="text-xs text-red-800 dark:text-red-300" data-testid="review-activate-blocked">
                {t('activateBlocked')}
              </p>
            )
          ) : (
            <p className="text-xs text-muted-foreground">{t('activeHelp')}</p>
          )}
        </section>
      </CardContent>
    </Card>
  );
}
