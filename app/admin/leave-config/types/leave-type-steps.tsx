import { getTranslations } from 'next-intl/server';
import { LEAVE_CONFIG_MAP, type MappedLeaveConfigScreenId } from '@/components/leave-config-map';
import { StepProgress } from '@/components/ui/step-progress';
import type { LeaveTypeScreenIdentity } from '@/core/read';
import { leaveConfigTabHref } from '@/lib/leave-configuration-tabs';
import { replacementSetupOf } from './leave-type-identity';
import { LeaveTypeStepButtons, type StepLink } from './leave-type-step-buttons';

/**
 * ef42c78b — THE STEPS OF A LEAVE TYPE: Basic Information, Leave Policy, Application Rules (565e61c4), Entitlement Table,
 * Payroll Impact. The same numbered bar stands on each of its pages, and every step is a link: nothing has to be finished
 * before another is opened.
 *
 * THE STATES ARE WHAT IS SAVED (`completedSteps` of core/read.ts `leaveTypeScreenIdentity`, read with the header), never a
 * mark somebody ticks: Completed, Current, Upcoming, or Not completed for a step before this one that still lacks something.
 * 10581fd1: a green tick, a blue box, and grey for the last two, which say "not completed yet", also of a step opened before.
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
      className="shrink-0 border-b border-border pb-2"
      current={current}
      finished={steps.filter((s) => type.completedSteps[DONE[s.id]]).map((s) => s.id)}
      steps={steps.map((s) => ({ key: s.id, label: t(`item.${s.id}`), description: t(`stepDescription.${s.id}`), href: s.href }))}
    />
  );
}

/**
 * 10581fd1 — Previous Step and Next Step for the bar at the top of every step (leave-type-step-buttons.tsx draws them). They
 * follow the steps of the bar below them, so a leave type with fewer steps passes over the missing ones.
 */
export async function LeaveTypeStepLinks({ type, current }: { type: LeaveTypeScreenIdentity; current: MappedLeaveConfigScreenId }) {
  const [t, steps] = await Promise.all([getTranslations('admin.leaveConfigMap'), stepsOf(type, current)]);
  const at = steps.findIndex((s) => s.id === current);
  const link = (step: (typeof steps)[number] | undefined): StepLink | null => (step ? { href: step.href, name: t(`item.${step.id}`) } : null);
  return <LeaveTypeStepButtons previous={link(steps[at - 1])} next={link(steps[at + 1])} />;
}
