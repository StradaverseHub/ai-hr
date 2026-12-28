/**
 * REVIEW & ACTIVATE (9fc1a7ab; a page of its own since 4a310717, ./review-screen.tsx).
 *
 * ONE SHORT SUMMARY PER STEP, in the order of the step bar, each with one Edit link that opens that step. A setting is
 * shown once. Under the summary of the step that fixes it stands each check of core/leave-policy-review.ts that is open:
 * what is wrong, why it matters, and the way there. Under Entitlement Table stand also the warnings of the leave
 * configuration health derivation that those checks do not make (./review-health.ts). At the foot of an inactive leave type
 * stands "Make active", the existing status action, which refuses while a blocking check is open.
 *
 * Every figure is read from the leave type's own columns and its tables (./review-screen.tsx); nothing is copied. Server
 * component: it holds no state and saves nothing.
 */
import type { ReactNode } from 'react';
import { CircleAlert, CircleCheck } from 'lucide-react';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { Button } from '@/components/ui';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import type { CoverageDefaultTable } from '@/lib/entitlement-coverage';
import { formatDmy } from '@/lib/date-display';
import { formatDays } from '@/lib/day-format';
import { employeeCoverageHref, leavePolicyPlaceFor, leavePolicySectionHref } from '@/lib/leave-configuration-tabs';
import { leavePolicyMayActivate, type LeavePolicyFinding } from '@/core/leave-policy-review';
import type { OwnCarry } from '../../leave/entitlements/templates/entitlement-tier-display';
import type { ReviewHealthWarning } from './review-health';

type DayRange = { from: number; to: number };

export type LeavePolicyReviewData = {
  id: string;
  name: string;
  code: string;
  active: boolean;
  eligibility: 'everyone' | 'conditions' | 'replacementCredit';
  yearCycleOverride: string | null;
  /** Shown for the Event / Lifetime Quota only. */
  eventDaysPerEvent: number | null;
  /** b3a88b4c — null for these three: a setting that no longer acts on Replacement Leave whose days come from credits. */
  earning: { method: string | null; unconfigured: boolean; entitlementRoundingMethod: string | null } | null;
  negativeBalance: { allowed: boolean; max: number | null } | null;
  /** `otherTypeName`: the leave type whose balance it takes; null, its own. */
  balanceSource: { otherTypeName: string | null } | null;
  minAdvanceDays: number | null;
  /** Shown when one is set: three of the checks compare other settings with it. */
  minDaysPerApplication: number | null;
  requiresDocument: boolean;
  durations: string[] | null;
  /** Null: not Replacement Leave on an account with Replacement Credit. */
  followsReplacementCredit: boolean | null;
  /** Null: this leave type gives no days from a table (`daysFrom` says where they come from, when its step is drawn). */
  tables: {
    inUse: number;
    entitledDays: DayRange | null;
    /** The leave type's own carry forward, while it is the one in use; null: each table has its own. */
    carry: OwnCarry | null;
    expiry: { mode: string | null; months: number | null };
    maxBalance: DayRange | null;
    /** Null, with `employees`: they could not be read. */
    defaultTable: { state: CoverageDefaultTable; name: string | null } | null;
    employees: { receive: number; receiveNone: number } | null;
  } | null;
  daysFrom: 'event' | 'replacementCredit' | null;
  paid: boolean;
  sendToPayroll: boolean;
};

type StepId = 'basic' | 'policy' | 'tables' | 'payroll';
export type ReviewSteps = Record<StepId, { name: string; href: string }>;

const CYCLE_KEY: Record<string, string> = {
  c2c: 'subStep.yearTypeC2c',
  a2a: 'subStep.yearTypeA2a',
  a2c: 'subStep.yearTypeA2c',
  event: 'subStep.yearTypeEvent',
};
const EARNING_KEY: Record<string, string> = {
  earned_monthly: 'subStep.earningByMonth',
  earned_daily: 'subStep.earningDaily',
  earned_quarterly: 'earnedMethodQuarterly',
  earned_yearly: 'subStep.earningYearlyLegacy',
  earned_yearly_end: 'subStep.earningYearlyEndName',
};

/** The step that fixes a check, and the exact place on it. */
function fixOf(finding: LeavePolicyFinding, leaveTypeId: string, steps: ReviewSteps): { step: 'policy' | 'tables'; href: string } {
  const place = leavePolicyPlaceFor(finding.step);
  if (place) return { step: 'policy', href: leavePolicySectionHref(leaveTypeId, place) };
  // The employees a check counted are listed by Employee Coverage, already narrowed to them.
  if (finding.code === 'employeesUncovered') return { step: 'tables', href: employeeCoverageHref(leaveTypeId, { status: 'uncovered' }) };
  if (finding.code === 'employeesInTwoTables') return { step: 'tables', href: employeeCoverageHref(leaveTypeId, { status: 'review' }) };
  return { step: 'tables', href: steps.tables.href };
}

const LINK = 'text-sm font-medium text-primary underline underline-offset-4';

export async function LeavePolicyReview({
  data,
  findings,
  health,
  steps,
  replacementCreditHref,
  activateAction,
}: {
  data: LeavePolicyReviewData;
  findings: LeavePolicyFinding[];
  /** Warnings about the entitlement tables. Shown and counted with the findings; they never decide "Make active". */
  health: ReviewHealthWarning[];
  /** The four steps' names, as the bar shows them, and their addresses for this leave type. */
  steps: ReviewSteps;
  /** Where Replacement Leave that follows RL Credit has its employees chosen. */
  replacementCreditHref: string;
  activateAction: (fd: FormData) => Promise<unknown>;
}) {
  const [t, tLeave, tTabs, tFollow, tCoverage, tTables] = await Promise.all([
    getTranslations('admin.leaveConfigTypes.review'),
    getTranslations('admin.leave'),
    getTranslations('admin.leaveConfigTypes'),
    getTranslations('admin.followReplacementCredit'),
    getTranslations('admin.entitlementCoverage'),
    getTranslations('admin.entitlementTemplates'),
  ]);
  const yesNo = (v: boolean) => (v ? t('yes') : t('no'));
  const days = (n: number) => t('days', { days: formatDays(n) });
  const dayRange = (r: DayRange | null) => (r == null ? t('none') : r.from === r.to ? days(r.from) : t('daysRange', { from: formatDays(r.from), to: formatDays(r.to) }));

  const { earning, negativeBalance, balanceSource, tables } = data;
  const halves = ['half_day_am', 'half_day_pm'].filter((d) => data.durations?.includes(d));
  const allowedDurations = [
    tLeave('duration_full_day'),
    ...(halves.length === 2 ? [t('row.halfDay')] : halves.map((d) => tLeave(`duration_${d as 'half_day_am' | 'half_day_pm'}`))),
    ...(data.durations?.includes('hourly') ? [tLeave('duration_hourly')] : []),
  ].join(', ');
  const carry = tables?.carry;
  const ownCarry =
    carry == null || carry.kind === 'off'
      ? t('no')
      : carry.kind === 'percent'
        ? t('carryPercent', { percent: carry.percent })
        : t('carryCap', { days: formatDays(carry.days) });
  const ownExpiry =
    carry == null || carry.kind === 'off'
      ? t('none')
      : tables?.expiry.mode === 'months' && tables.expiry.months != null
        ? t('expiryMonths', { months: tables.expiry.months })
        : tables?.expiry.mode === 'date'
          ? t('expiryDate')
          : t('none');

  type Row = [label: string, value: ReactNode];
  const groups: { id: StepId; rows: Row[]; note?: string }[] = [
    {
      id: 'basic',
      rows: [
        [tLeave('nameLabel'), data.name],
        [tLeave('codeLabel'), data.code],
        [
          tTabs('tab.eligibility'),
          data.eligibility === 'replacementCredit' ? (
            <Link key="credit" href={replacementCreditHref} className={LINK}>
              {tFollow('openConfiguration')}
            </Link>
          ) : (
            t(data.eligibility === 'everyone' ? 'everyone' : 'withConditions')
          ),
        ],
        [t('row.status'), data.active ? t('statusActive') : t('statusInactive')],
      ],
    },
    {
      id: 'policy',
      rows: [
        ...(data.followsReplacementCredit == null ? [] : [[tFollow('label'), yesNo(data.followsReplacementCredit)] as Row]),
        [t('row.cycle'), data.yearCycleOverride ? tLeave(CYCLE_KEY[data.yearCycleOverride] ?? 'subStep.yearTypeC2c') : t('companyCycle')],
        ...(data.yearCycleOverride === 'event'
          ? [[tLeave('subStep.eventDaysPerEvent'), data.eventDaysPerEvent == null ? t('none') : days(data.eventDaysPerEvent)] as Row]
          : []),
        ...(earning
          ? ([
              [
                t('row.earning'),
                earning.unconfigured
                  ? tLeave('subStep.earningNotConfigured')
                  : tLeave(EARNING_KEY[earning.method ?? ''] ?? 'subStep.earningYearlyStartName'),
              ],
              [t('row.entitlementRounding'), earning.entitlementRoundingMethod === 'custom' ? t('roundingCustom') : t('roundingNone')],
            ] as Row[])
          : []),
        ...(negativeBalance
          ? [
              [
                t('row.negative'),
                !negativeBalance.allowed ? t('notAllowed') : negativeBalance.max == null ? t('negativeNoLimit') : t('negativeUpTo', { days: formatDays(negativeBalance.max) }),
              ] as Row,
            ]
          : []),
        ...(balanceSource ? [[t('row.balanceSource'), balanceSource.otherTypeName ?? tLeave('balanceSourceOwn')] as Row] : []),
        [t('row.notice'), data.minAdvanceDays == null ? t('none') : days(data.minAdvanceDays)],
        ...(data.minDaysPerApplication == null ? [] : [[t('row.minDays'), days(data.minDaysPerApplication)] as Row]),
        [tLeave('documentSectionTitle'), data.requiresDocument ? t('required') : t('notRequired')],
        [tLeave('allowedDurationsLabel'), allowedDurations],
      ],
    },
    ...(tables
      ? [
          {
            id: 'tables' as const,
            rows: [
              [t('row.tablesInForce'), String(tables.inUse)],
              [t('row.entitledDays'), dayRange(tables.entitledDays)],
              ...((carry == null
                ? [[t('row.carryAndExpiry'), t('inEachTable')]]
                : [
                    [t('row.carry'), ownCarry],
                    [t('row.expiry'), ownExpiry],
                  ]) as Row[]),
              [t('row.maxBalance'), dayRange(tables.maxBalance)],
              [
                t('row.defaultTable'),
                tables.defaultTable == null
                  ? '—'
                  : tables.defaultTable.state === 'none'
                    ? t('none')
                    : tables.defaultTable.state === 'stopped'
                      ? t('defaultStopped')
                      : tables.defaultTable.name,
              ],
              [tCoverage('cardNote.covered'), tables.employees ? tCoverage('employees', { total: tables.employees.receive }) : '—'],
              [tCoverage('cardNote.uncovered'), tables.employees ? tCoverage('employees', { total: tables.employees.receiveNone }) : '—'],
            ] as Row[],
            note: tables.employees ? undefined : t('employeesFailed'),
          },
        ]
      : data.daysFrom
        ? [{ id: 'tables' as const, rows: [], note: data.daysFrom === 'event' ? tTables('stepEventCycle') : tFollow('help') }]
        : []),
    {
      id: 'payroll',
      rows: [
        [t('row.paid'), yesNo(data.paid)],
        [t('row.sendToPayroll'), yesNo(data.sendToPayroll)],
      ],
    },
  ];

  const blocking = findings.filter((f) => f.severity === 'blocking');
  const warnings = findings.filter((f) => f.severity === 'warning');
  const toCheck = warnings.length + health.length;
  const counted = !tables || tables.employees != null;

  type Check = { code: string; severity: LeavePolicyFinding['severity']; step: StepId; href: string; title: string; text: string };
  /** Every open check: what is wrong, why it matters, and the way there. Each is drawn under the step that fixes it. */
  const checks: Check[] = [
    ...[...blocking, ...warnings].map((f) => ({
      code: f.code,
      severity: f.severity,
      ...fixOf(f, data.id, steps),
      title: t(`checkTitle.${f.code}`),
      text: t(`checkText.${f.code}`, { count: f.count ?? 0 }),
    })),
    ...health.map(({ code, about }) => ({
      code,
      severity: 'warning' as const,
      step: 'tables' as const,
      href: steps.tables.href,
      title: t(`healthTitle.${code}`),
      text: t(`healthText.${code}`, {
        count: about.length,
        names: about.map((x) => (x.from ? `${x.name} (${formatDmy(x.from)})` : x.name)).join(', '),
      }),
    })),
  ];

  return (
    <div className="space-y-4" data-testid="leave-policy-review">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold">{t('title')}</h2>
          <p className="text-sm text-muted-foreground">{t('intro')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2" data-testid="review-result">
          {blocking.length > 0 ? (
            <Badge variant="danger" className="gap-1 normal-case" data-testid="review-to-fix">
              <CircleAlert className="size-3.5" aria-hidden />
              {t('toFix', { count: blocking.length })}
            </Badge>
          ) : null}
          {toCheck > 0 ? (
            <Badge variant="warning" className="gap-1 normal-case" data-testid="review-to-check">
              <CircleAlert className="size-3.5" aria-hidden />
              {t('toCheck', { count: toCheck })}
            </Badge>
          ) : null}
          {/* Employees who could not be counted are not "no problem found". */}
          {checks.length === 0 && counted ? (
            <Badge variant="success" className="gap-1 normal-case" data-testid="review-all-clear">
              <CircleCheck className="size-3.5" aria-hidden />
              {t('allClear')}
            </Badge>
          ) : null}
        </div>
      </div>

      {groups.map((group, i) => (
        <Card key={group.id} role="region" aria-labelledby={`review-${group.id}`} data-testid={`review-group-${group.id}`}>
          <CardContent className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h3 id={`review-${group.id}`} className="text-sm font-semibold">
                {i + 1}. {steps[group.id].name}
              </h3>
              <Link href={steps[group.id].href} aria-label={t('editStep', { step: steps[group.id].name })} className={LINK}>
                {t('edit')}
              </Link>
            </div>
            {group.rows.length > 0 ? (
              <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
                {group.rows.map(([label, value]) => (
                  <div key={label} className="min-w-0">
                    <dt className="text-xs text-muted-foreground">{label}</dt>
                    <dd className="text-sm [overflow-wrap:anywhere]">{value}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
            {group.note ? <p className="text-sm text-muted-foreground">{group.note}</p> : null}
            {checks
              .filter((c) => c.step === group.id)
              .map((c) => (
                <div
                  key={c.code}
                  data-testid={`review-check-${c.code}`}
                  data-severity={c.severity}
                  className={`flex flex-wrap items-center justify-between gap-x-6 gap-y-2 rounded-lg border px-4 py-3 text-sm ${
                    c.severity === 'blocking'
                      ? 'border-red-300 bg-red-50/60 text-red-900 dark:border-red-800 dark:bg-red-950/30 dark:text-red-200'
                      : 'border-amber-300 bg-amber-50/60 text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200'
                  }`}
                >
                  <div className="min-w-0 flex-1 basis-64">
                    <p className="flex items-center gap-1.5 font-semibold">
                      <CircleAlert className="size-4 shrink-0" aria-hidden />
                      {c.severity === 'blocking' ? <span>{t('mustFix')}:</span> : null}
                      {c.title}
                    </p>
                    <p className="[overflow-wrap:anywhere]">{c.text}</p>
                  </div>
                  <Link href={c.href} className={LINK}>
                    {t('goTo', { step: steps[c.step].name })}
                  </Link>
                </div>
              ))}
          </CardContent>
        </Card>
      ))}

      {/* Switching off is the Status switch at the top of the page; only an inactive leave type has something to do here. */}
      {data.active ? null : (
        <Card data-testid="review-activation">
          <CardContent>
            {leavePolicyMayActivate(findings) ? (
              <form action={activateAction as (fd: FormData) => Promise<void>} className="flex flex-wrap items-center gap-3">
                <input type="hidden" name="id" value={data.id} />
                <input type="hidden" name="archived" value="false" />
                <input type="hidden" name="returnTo" value="review" />
                <Button type="submit" size="sm" data-testid="review-activate">
                  {t('activate')}
                </Button>
                <span className="text-sm text-muted-foreground">{t('activateHelp')}</span>
              </form>
            ) : (
              <p className="text-sm text-red-800 dark:text-red-300" data-testid="review-activate-blocked">
                {t('activateBlocked')}
              </p>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
