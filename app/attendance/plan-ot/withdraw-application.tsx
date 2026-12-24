import { getTranslations } from 'next-intl/server';
import { myWithdrawOvertimeApplication } from '@/app/me/actions';
import { ActionNavigateForm } from '@/components/action-navigate-form';
import { Button } from '@/components/ui';
import { formatDmy } from '@/lib/date-display';

/** The first row, on this page of the list, of every application with more than one date left to withdraw. */
export function withdrawableTogether<P extends { id: string; overtimeApplicationId?: string | null }>(plans: readonly P[], canWithdraw: (plan: P) => boolean): Set<string> {
  const byApplication = new Map<string, string[]>();
  for (const plan of plans) if (plan.overtimeApplicationId && canWithdraw(plan)) {
    byApplication.set(plan.overtimeApplicationId, [...(byApplication.get(plan.overtimeApplicationId) ?? []), plan.id]);
  }
  return new Set([...byApplication.values()].flatMap((ids) => (ids.length > 1 ? [ids[0]] : [])));
}

/** 9f7e15ef, stage 2 — withdraws every date of the application that can still be withdrawn. One date alone keeps its own button. */
export async function WithdrawApplication({ applicationId, date, returnQuery }: { applicationId: string; date: string; returnQuery: string }) {
  const t = await getTranslations('me');
  return (
    <ActionNavigateForm action={myWithdrawOvertimeApplication} className="mt-1">
      <input type="hidden" name="applicationId" value={applicationId} />
      <input type="hidden" name="returnQuery" value={returnQuery} />
      <Button type="submit" size="sm" variant="ghost" aria-label={`${t('otRangeWithdrawAll')} · ${formatDmy(date)}`}>
        {t('otRangeWithdrawAll')}
      </Button>
    </ActionNavigateForm>
  );
}
