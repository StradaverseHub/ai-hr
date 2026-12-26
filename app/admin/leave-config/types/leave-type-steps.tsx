import type { ReactNode } from 'react';
import { getTranslations } from 'next-intl/server';
import Link from '@/components/intent-link';
import { LEAVE_CONFIG_MAP, type MappedLeaveConfigScreenId } from '@/components/leave-config-map';
import { StepProgress } from '@/components/ui/step-progress';
import type { LeaveTypeScreenIdentity } from '@/core/read';
import { leaveConfigTabHref, leavePolicySectionHref } from '@/lib/leave-configuration-tabs';
import { replacementSetupOf } from './leave-type-identity';

/**
 * ef42c78b — THE FOUR STEPS OF A LEAVE TYPE: Basic Information, Leave Policy, Entitlement Table, Payroll Impact. The same
 * numbered bar stands on each of its pages, and every step is a link: nothing has to be finished before another is opened.
 *
 * THE STATES ARE WHAT IS SAVED (`completedSteps` of core/read.ts `leaveTypeScreenIdentity`, read with the header), never a
 * mark somebody ticks: Completed, Current, Upcoming, or Not completed for a step before this one that still lacks something.
 *
 * THE ORDER AND THE ADDRESSES ARE THE MAP'S (components/leave-config-map.tsx), so the bar and the menu cannot disagree.
 */
type LeaveTypeStepId = 'leaveTypes' | 'leavePolicy' | 'entitlementTables' | 'leavePayrollImpact';
const DONE: Record<LeaveTypeStepId, keyof LeaveTypeScreenIdentity['completedSteps']> = {
  leaveTypes: 'basic',
  leavePolicy: 'policy',
  entitlementTables: 'tables',
  leavePayrollImpact: 'payroll',
};
const isStep = (id: string): id is LeaveTypeStepId => id in DONE;

/**
 * The steps of one leave type. b3a88b4c — Replacement Leave with neither a table nor "Follow RL Credit" has nothing to show
 * on Entitlement Table, so that step is left out, as its tab was. ef42c78b keeps the step for one that follows RL Credit: it
 * shows who is chosen there. The step the reader is on is always drawn.
 */
async function stepsOf(type: LeaveTypeScreenIdentity, current: MappedLeaveConfigScreenId): Promise<{ id: LeaveTypeStepId; href: string }[]> {
  const setup = await replacementSetupOf(type);
  const noTables = !!setup && !setup.follows && setup.tables.length === 0;
  const items = LEAVE_CONFIG_MAP.find((g) => g.id === 'entitlements')!.items;
  return items.flatMap((item) =>
    isStep(item.id) && (item.id === current || item.id !== 'entitlementTables' || !noTables)
      ? [{ id: item.id, href: leaveConfigTabHref(item.href, type.id) }]
      : [],
  );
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
 * The two links at the foot of a step: the one before and the one after. The last step goes on to Review & Activate, the last
 * section of Leave Policy. Links, not a Save: each page keeps its own Save, and unsaved changes are asked about first
 * (components/leave-type-unsaved-guard.tsx).
 */
export async function LeaveTypeStepLinks({
  type,
  current,
  className = '',
}: {
  type: LeaveTypeScreenIdentity;
  current: MappedLeaveConfigScreenId;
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
      {after ? (
        <Link href={after.href} className={link}>{t('stepNext', { step: t(`item.${after.id}`) })} →</Link>
      ) : (
        <LeaveTypeReviewLink type={type} className={link}>{t('stepNext', { step: t('reviewActivate') })} →</LeaveTypeReviewLink>
      )}
    </nav>
  );
}

/** Opens Review & Activate, the last section of Leave Policy: on that page it scrolls there, from another it opens it. */
export function LeaveTypeReviewLink({
  type,
  className,
  children,
}: {
  type: Pick<LeaveTypeScreenIdentity, 'id'>;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Link href={leavePolicySectionHref(type.id, 'review')} data-leave-section="review" className={className}>
      {children}
    </Link>
  );
}
