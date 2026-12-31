'use client';

/** A generation run in words (board a90db304), the same in the History Log, in View Results and on the leave type. */
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { Badge } from '@/components/ui';
import { formatDmyTime } from '@/lib/date-display';
import { generationMonthName } from '@/lib/leave-generation-month';
import type { GenerationRunStatus } from '@/lib/leave-generation-status';
import type { LeaveGenerationRunRecord } from '@/packs/leave/service';

export const recordLinkCls = 'whitespace-nowrap font-medium text-primary underline underline-offset-4 hover:no-underline';

const STATUS_LOOK: Record<GenerationRunStatus, 'info' | 'success' | 'warning' | 'danger'> = { running: 'info', completed: 'success', partial: 'warning', failed: 'danger' };

export function useRunWords() {
  const t = useTranslations('admin.leave');
  const tRecords = useTranslations('admin.leaveGenerate.records');
  const locale = useLocale();
  const executionType = (run: Pick<LeaveGenerationRunRecord, 'executionType'>) => tRecords(run.executionType);
  return {
    executionType,
    title: (run: LeaveGenerationRunRecord) => `${executionType(run)}, ${formatDmyTime(run.createdAt)}`,
    /** The month of a run that has one. */
    month: (run: LeaveGenerationRunRecord) => (run.untilMonth === null ? null : generationMonthName(run.untilMonth, locale)),
    /** "2026 · September": the leave year, and the month of a run that has one. */
    period: (run: LeaveGenerationRunRecord) => [run.leaveYear, run.untilMonth === null ? null : generationMonthName(run.untilMonth, locale)].filter((x) => x !== null).join(' · '),
    types: (run: LeaveGenerationRunRecord) => (run.leaveTypes === null ? t('generateReviewAllTypes') : run.leaveTypes.join(', ') || '—'),
    /** Who the run was for: the group of an automatic run, or how the employees of a manual one were chosen. */
    group: (run: LeaveGenerationRunRecord) =>
      run.employeeGroup ? tRecords(`group_${run.employeeGroup}`)
        : run.targetMode === 'tables' ? tRecords('group_tables')
          : run.targetMode === 'individual' ? t('adjustmentsByIndividual')
            : run.everyone ? tRecords('everyone') : t('adjustmentsByCriteria'),
    status: (status: GenerationRunStatus) => tRecords(`status_${status}`),
    /** What a run that reached nobody says. */
    stopped: tRecords('stopped'),
  };
}

export function RunStatus({ run }: { run: Pick<LeaveGenerationRunRecord, 'status'> }) {
  const words = useRunWords();
  // On two lines where the place for it is narrow, as in the list of records.
  return <Badge variant={STATUS_LOOK[run.status]} className="whitespace-normal! normal-case">{words.status(run.status)}</Badge>;
}

/** A count of employees, or a dash where there is none to give. */
export function RunCount({ value }: { value: number | null }) {
  const format = useFormatter();
  return value === null ? '–' : format.number(value);
}
