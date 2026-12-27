import { nanosToUsd } from '@/lib/ai/spend-allocation';
import { ActionButton } from '@/components/ui/action-button';
import { Card, SectionHeader, btnPrimary, inputCls } from '@/components/ui';
import { setAiSpendBudgetAction } from './actions';
import type { PartInput } from './parts';

/** AI settings › Spending: what AI cost and its limit. In US dollars, as the provider bills (core/ai-spend-management.ts);
 * stored amounts stay exact and an unknown amount is never shown as zero. How it is counted waits behind a heading. */
export function SpendingPart({view,words}:PartInput) {
  if(!view.spend)return null;
  const {t,ts,usd} = words, spend = view.spend, budget = spend.budgets.find(b=>b.scopeKey==='tenant');
  return <Card id="ai-spend" data-settings-part="spending" className="scroll-mt-24 space-y-4 p-4">
    <SectionHeader title={ts('spending.title')}/>
    <dl className="grid gap-3 sm:grid-cols-2">
      <div className="rounded-lg border border-border p-3"><dt className="text-xs text-muted-foreground">{ts('spending.confirmed')}</dt><dd className="text-lg font-semibold tabular-nums">{usd(spend.confirmedNanos)}</dd></div>
      <div className="rounded-lg border border-border p-3"><dt className="text-xs text-muted-foreground">{ts('spending.waiting')}</dt><dd className="text-lg font-semibold tabular-nums">{usd(spend.heldNanos)}</dd></div>
    </dl>
    {spend.breached&&<p role="alert" className="text-sm text-destructive">{t('spendBreach')}</p>}
    {spend.unpricedUnknownRuns!==0&&<p className="text-sm">{t('spendUnpricedUnknown',{count:spend.unpricedUnknownRuns==null?t('spendUnknown'):String(spend.unpricedUnknownRuns)})}</p>}
    <form action={setAiSpendBudgetAction} className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <label htmlFor="ai-spend-monthly" className="text-sm">{ts('spending.month')}<input id="ai-spend-monthly" className={`${inputCls} mt-1`} name="monthlyUsd" inputMode="decimal" placeholder={ts('spending.none')} defaultValue={budget?.monthlyNanos!=null?nanosToUsd(budget.monthlyNanos):''}/></label>
        <label htmlFor="ai-spend-root" className="text-sm">{ts('spending.task')}<input id="ai-spend-root" className={`${inputCls} mt-1`} name="rootUsd" inputMode="decimal" placeholder={ts('spending.none')} defaultValue={budget?.rootNanos!=null?nanosToUsd(budget.rootNanos):''}/></label>
        <ActionButton actionKind="saving" className={btnPrimary}>{t('save')}</ActionButton>
      </div>
      <p className="text-xs text-muted-foreground">{ts('spending.blank')}</p>
    </form>
    <details className="text-xs text-muted-foreground"><summary className="w-fit cursor-pointer pointer-coarse:min-h-11 pointer-coarse:py-3">{ts('spending.how')}</summary>
      <div className="mt-2 max-w-prose space-y-2"><p>{t('spendSemantics')}</p><p>{t('spendOptionalPolicy')}</p>
        <p>{spend.reviewedCarrierRecords===null?t('spendRecordsUnknown'):t('spendRecords',{count:spend.reviewedCarrierRecords})} {t('spendLiveUnverified')}</p></div>
    </details>
  </Card>;
}
