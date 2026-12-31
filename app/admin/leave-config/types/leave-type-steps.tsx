import { getTranslations } from 'next-intl/server';
import { LEAVE_CONFIG_MAP } from '@/components/leave-config-map';
import type { LeaveTypeScreenIdentity } from '@/core/read';
import { leaveTypeScreenHref, type LeaveTypeScreenView } from '@/lib/leave-configuration-tabs';
import { replacementSetupOf } from './leave-type-identity';
import type { LeaveTypeScreenStep } from './leave-type-step-bar';

/**
 * ef42c78b — THE STEPS OF A LEAVE TYPE: Basic Information, Leave Policy, Application Rules (565e61c4) and Entitlement Table
 * (d5444f97: Payroll Impact's pay items are on Leave Policy). The same numbered bar stands on each (leave-type-step-bar.tsx), and every
 * step is a link: nothing has to be finished before another is opened.
 *
 * THE STATES ARE WHAT IS SAVED (`completedSteps` of core/read.ts `leaveTypeScreenIdentity`, read with the header), never a
 * mark somebody ticks: Completed, Current, Upcoming, or Not completed for a step before this one that still lacks something.
 * 10581fd1: a green tick, a blue box, and grey for the last two, which say "not completed yet", also of a step opened before.
 *
 * THE ORDER AND THE NAMES ARE THE MAP'S (components/leave-config-map.tsx), so the bar and the menu cannot disagree.
 */
type LeaveTypeStepId = 'leaveTypes' | 'leavePolicy' | 'leaveApplicationRules' | 'entitlementTables';
const STEPS: Record<LeaveTypeStepId, { view: LeaveTypeScreenView; done: keyof LeaveTypeScreenIdentity['completedSteps'] }> = {
  leaveTypes: { view: 'type', done: 'basic' },
  leavePolicy: { view: 'policy', done: 'policy' },
  leaveApplicationRules: { view: 'application', done: 'application' },
  entitlementTables: { view: 'tables', done: 'tables' },
};
const isStep = (id: string): id is LeaveTypeStepId => id in STEPS;

/**
 * The steps of one leave type. b3a88b4c — Replacement Leave with neither a table nor "Follow RL Credit" has nothing to show
 * on Entitlement Table, so that step is left out, as its tab was. ef42c78b keeps the step for one that follows RL Credit: it
 * shows who is chosen there. The step the reader is on is always drawn. ea12f4c1 — a No Balance leave type is given no days,
 * so Entitlement Table is not one of its steps, and the numbers follow (its address opens Basic Information). d5444f97 — it
 * has Leave Policy, where the pay item of its unpaid leave is chosen.
 */
export async function leaveTypeStepsOf(type: LeaveTypeScreenIdentity, shown: LeaveTypeScreenView): Promise<LeaveTypeScreenStep[]> {
  const [t, setup] = await Promise.all([getTranslations('admin.leaveConfigMap'), replacementSetupOf(type)]);
  const noTables = !!setup && !setup.follows && setup.tables.length === 0;
  const items = LEAVE_CONFIG_MAP.find((g) => g.id === 'entitlements')!.items;
  return items.flatMap(({ id }) => {
    if (!isStep(id)) return [];
    const { view, done } = STEPS[id];
    if (view === 'tables' && (type.noBalance || noTables) && shown !== 'tables') return [];
    return [{ id, view, label: t(`item.${id}`), description: t(`stepDescription.${id}`), href: leaveTypeScreenHref(type.id, view), done: type.completedSteps[done] }];
  });
}
