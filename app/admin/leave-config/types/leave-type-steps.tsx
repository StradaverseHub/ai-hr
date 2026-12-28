import { getTranslations } from 'next-intl/server';
import Link from '@/components/intent-link';
import { LEAVE_CONFIG_MAP, type MappedLeaveConfigScreenId } from '@/components/leave-config-map';
import { StepProgress } from '@/components/ui/step-progress';
import type { LeaveTypeScreenIdentity } from '@/core/read';
import { leaveConfigTabHref } from '@/lib/leave-configuration-tabs';
import { replacementSetupOf } from './leave-type-identity';

/**
 * ef42c78b — THE STEPS OF A LEAVE TYPE: Basic Information, Leave Policy, Application Rules (565e61c4), Entitlement Table,
 * Payroll Impact. The same numbered bar stands on each of its pages, and every step is a link: nothing has to be finished
 * before another is opened.
 *
 * THE STATES ARE WHAT IS SAVED (`completedSteps` of core/read.ts `leaveTypeScreenIdentity`, read with the header), never a
 * mark somebody ticks: Completed, Current, Upcoming, or Not completed for a step before this one that still lacks something.
 *
 * THE ORDER AND THE ADDRESSES ARE THE MAP'S (components/leave-config-map.tsx), so the bar and the menu cannot disagree.
 */
type LeaveTypeStepId = 'leaveTypes' | 'leavePolicy' | 'leaveApplicationRules' | 'entitlementTables' | 'leavePayrollImpact';
const DONE: Record<LeaveTypeStepId, keyof LeaveTypeScreenIdentity['completedSteps']> = {
  leaveTypes: 'basic',
  leavePolicy: 'policy',
  leaveApplicationRules: 'application',
  entitlementTables: 'tables',
  leavePayrollImpact: 'payroll',
};
/** ea12f4c1 — a No Balance leave type is given no days, so these two have nothing to set. */
const NOT_FOR_NO_BALANCE: readonly LeaveTypeStepId[] = ['leavePolicy', 'entitlementTables'];
const isStep = (id: string): id is LeaveTypeStepId => id in DONE;

/**
 * The steps of one leave type. b3a88b4c — Replacement Leave with neither a table nor "Follow RL Credit" has nothing to show
 * on Entitlement Table, so that step is left out, as its tab was. ef42c78b keeps the step for one that follows RL Credit: it
 * shows who is chosen there. The step the reader is on is always drawn. ea12f4c1 — a No Balance leave type is given no days:
 * neither Leave Policy nor Entitlement Table is one of its steps, and the numbers follow (their addresses open Basic
 * Information).
 */
async function stepsOf(type: LeaveTypeScreenIdentity, current: MappedLeaveConfigScreenId): Promise<{ id: LeaveTypeStepId; href: string }[]> {
  const setup = await replacementSetupOf(type);
  const noTables = !!setup && !setup.follows && setup.tables.length === 0;
  const items = LEAVE_CONFIG_MAP.find((g) => g.id === 'entitlements')!.items;
  return items.flatMap((item) => {
    if (!isStep(item.id)) return [];
    const left = (item.id === 'entitlementTables' && noTables) || (type.noBalance && NOT_FOR_NO_BALANCE.includes(item.id));
    return left && item.id !== current ? [] : [{ id: item.id, href: leaveConfigTabHref(item.href, type.id) }];
  });
}

export async function LeaveTypeStepBar({ type, current }: { type: LeaveTypeScreenIdentity; current: MappedLeaveConfigScreenId }) {
  const [t, steps] = await Promise.all([getTranslations('admin.leaveConfigMap'), stepsOf(type, current)]);
  return (
    <StepProgress
      ariaLabel={t('stepsLabel')}
      current={current}
      finished={steps.filter((s) => type.completedSteps[DONE[s.id]]).map((s) => s.id)}
      steps={steps.map((s) => ({ key: s.id, label: t(`item.${s.id}`), description: t(`stepDescription.${s.id}`), href: s.href }))}
    />
  );
}

/**
 * The two links at the foot of a page: the step before and the step after; the last step has only the way back. Links, not a
 * Save: each page keeps its own Save, and unsaved changes are asked about first
 * (components/leave-type-unsaved-guard.tsx). `hint` says so between them.
 */
export async function LeaveTypeStepLinks({
  type,
  current,
  hint = false,
  className = '',
}: {
  type: LeaveTypeScreenIdentity;
  current: MappedLeaveConfigScreenId;
  hint?: boolean;
  className?: string;
}) {
  const [t, steps] = await Promise.all([getTranslations('admin.leaveConfigMap'), stepsOf(type, current)]);
  const at = steps.findIndex((s) => s.id === current);
  const before = steps[at - 1];
  const after = steps[at + 1];
  const link =
    'inline-flex min-h-10 items-center rounded-full border border-border bg-background px-4 text-sm font-medium text-foreground transition-colors hover:bg-accent pointer-coarse:min-h-11';
  return (
    <nav
      aria-label={t('stepLinksLabel')}
      data-testid="leave-type-step-links"
      className={`flex flex-wrap items-center justify-between gap-3 ${className}`}
    >
      {before ? <Link href={before.href} className={link}>← {t('stepBack', { step: t(`item.${before.id}`) })}</Link> : <span />}
      {hint ? <p className="order-last w-full text-center text-xs text-muted-foreground sm:order-none sm:w-auto">{t('stepLinksHint')}</p> : null}
      {after ? <Link href={after.href} className={link}>{t('stepNext', { step: t(`item.${after.id}`) })} →</Link> : <span />}
    </nav>
  );
}
