'use client';

import { useTranslations } from 'next-intl';
import { StepProgress } from '@/components/ui/step-progress';
import type { LeaveTypeScreenView } from '@/lib/leave-configuration-tabs';
import { useStepMarks } from './tab-save';

/** One step of a leave type, as the server decides it (leave-type-steps.tsx). Plain data: it crosses to the browser. */
export type LeaveTypeScreenStep = {
  /** Its row in the Leave Configuration map. */
  id: string;
  view: LeaveTypeScreenView;
  label: string;
  description: string;
  href: string;
  /** What it asks for is saved. */
  done: boolean;
};

/**
 * 10581fd1 — the numbered bar of a leave type. A step carries a dot while a change on it is not saved, and a red one when the last Save
 * was refused there (`useStepMarks` of tab-save.tsx). `onOpen` opens a step without leaving the page, so what was typed on the others
 * stays; without it every step is a plain link.
 */
export function LeaveTypeStepBar({
  steps,
  view,
  onOpen,
}: {
  steps: readonly LeaveTypeScreenStep[];
  view: LeaveTypeScreenView;
  onOpen?: (view: LeaveTypeScreenView) => void;
}) {
  const t = useTranslations('admin.leaveConfigMap');
  const markOf = useStepMarks();
  return (
    <StepProgress
      ariaLabel={t('stepsLabel')}
      className="shrink-0 border-b border-border pb-2"
      current={steps.find((step) => step.view === view)?.id ?? ''}
      finished={steps.filter((step) => step.done).map((step) => step.id)}
      steps={steps.map(({ id, view: opens, label, description, href }) => ({
        key: id,
        label,
        description,
        href,
        mark: markOf(opens),
        ...(onOpen ? { onOpen: () => onOpen(opens) } : {}),
      }))}
    />
  );
}
