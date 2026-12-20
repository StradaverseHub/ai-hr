'use client';
import { useState, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import { useLocale, useTranslations } from 'next-intl';
import { Card } from '@/components/ui';
import { useReviewDesk } from './review-desk';
import { deskMoney as money } from './salary-increase-table';
const toneText: Record<BudgetTone, string> = { ok: 'text-emerald-800 dark:text-emerald-300', near: 'text-amber-800 dark:text-amber-200', over: 'text-destructive' };
const toneBar: Record<BudgetTone, string> = { ok: 'bg-emerald-700 dark:bg-emerald-500', near: 'bg-amber-600', over: 'bg-destructive' };

/** Budget status colour: over the pool is red; the last 5% of a pool, or a bonus pool under 80% used, is amber. */
export type BudgetTone = 'ok' | 'near' | 'over';
export function budgetTone(used: number, pool: number, kind: 'salary' | 'bonus'): BudgetTone {
  if (used > pool) return 'over';
  if (pool > 0 && used * 100 >= pool * 95) return 'near';
  if (kind === 'bonus' && pool > 0 && used * 100 < pool * 80) return 'near';
  return 'ok';
}

function PlanLine({ label, used, pool, kind, showLeft }: { label: string; used: number; pool: number; kind: 'salary' | 'bonus'; showLeft: boolean }) {
  const t = useTranslations('rewards.desk'), locale = useLocale();
  const state = budgetTone(used, pool, kind), left = pool - used;
  const share = pool > 0 ? new Intl.NumberFormat(locale, { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(used / pool) : '—';
  const width = pool > 0 ? Math.max(0, Math.min(100, used / pool * 100)) : used > 0 ? 100 : 0;
  return <div className="space-y-1">
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-[13px]"><span className="font-medium">{label}</span><span className={`tabular-nums font-semibold ${toneText[state]}`}>{share}</span></div>
    <p className="text-[13px] tabular-nums text-muted-foreground">{t('usedOf', { used: money(used, locale), pool: money(pool, locale) })}{showLeft && <span className={`ml-2 ${toneText[state]}`}>{t(left < 0 ? 'amountOver' : 'amountLeft', { amount: money(Math.abs(left), locale) })}</span>}</p>
    <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(width)} className="h-1.5 overflow-hidden rounded-full bg-muted"><div className={`h-full ${toneBar[state]}`} style={{ width: `${width}%` }} /></div>
  </div>;
}

/** 251eb59b rev 2 — a tile's own detail, closed by default: "+" opens it, "−" closes it. Keeps the section ids the
 *  ?open=salary,bonus links and the #salary-increase / #bonus hash links (OpenDetailsOnHash) open. */
export function TileDetail({ id, title, open = false, children }: { id: string; title: string; open?: boolean; children: ReactNode }) {
  return <details id={id} open={open} className="group/detail scroll-mt-6 border-t border-border pt-2" data-tile-detail={id}>
    <summary className="flex cursor-pointer list-none items-center gap-3 py-1 [&::-webkit-details-marker]:hidden">
      <h3 className="text-sm font-semibold">{title}</h3>
      <span aria-hidden className="ml-auto inline-flex size-7 items-center justify-center rounded-md border border-border text-base group-open/detail:hidden">+</span>
      <span aria-hidden className="ml-auto hidden size-7 items-center justify-center rounded-md border border-border text-base group-open/detail:inline-flex">−</span>
    </summary>
    <div className="space-y-4 pt-3">{children}</div>
  </details>;
}

export type LumpPlanSwitchAction = (unitId: string, revision: number, plan: 'standard' | 'h', on: boolean) => Promise<{ ok: true; revision: number } | { ok: false; error: string }>;

/** 251eb59b rev 2 — one plan's lump-sum switch. Group Rewards, the CTRO and HR Admin (Rewards) change it (the server's
 *  setRewardLumpPlan decides); everyone else sees its state only. */
function LumpPlanSwitch({ plan, on, label, action }: { plan: 'standard' | 'h'; on: boolean; label: string; action: LumpPlanSwitchAction | null }) {
  const d = useTranslations('rewards.desk');
  return action ? <LumpPlanToggle plan={plan} on={on} label={label} action={action} />
    : <span role="switch" aria-checked={on} aria-disabled="true" aria-label={label} title={d('tiles.lumpPlansLocked')} data-lump-plan={plan}
      className={`inline-flex h-5 w-9 shrink-0 items-center rounded-full border border-border px-0.5 opacity-60 ${on ? 'justify-end bg-primary' : 'justify-start bg-muted'}`}><span className="size-3.5 rounded-full bg-background shadow" /></span>;
}
function LumpPlanToggle({ plan, on, label, action }: { plan: 'standard' | 'h'; on: boolean; label: string; action: LumpPlanSwitchAction }) {
  const { unitId, revision } = useReviewDesk(), router = useRouter();
  const [pending, start] = useTransition(), [error, setError] = useState<string | null>(null);
  return <span className="inline-flex flex-col items-end gap-1">
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={pending} data-lump-plan={plan}
      onClick={() => start(async () => { setError(null); const result = await action(unitId, revision, plan, !on); if (result.ok) redrawPageKeepingFrame(router); else setError(result.error); })}
      className={`inline-flex h-5 w-9 shrink-0 items-center rounded-full border border-border px-0.5 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60 ${on ? 'justify-end bg-primary' : 'justify-start bg-muted'}`}>
      <span className="size-3.5 rounded-full bg-background shadow" /></button>
    {error && <span role="alert" className="max-w-56 text-right text-xs text-destructive">{error}</span>}
  </span>;
}

/**
 * 37f82412 — the budget tiles: Salary increase and Bonus per plan (Standard / JG H), and the Lump sum. Figures come from
 * the server's calculated budgets and update after every saved cell. The Change link opens the existing unit lump-sum
 * choices (use suggested / set amount / withhold) when they may be changed.
 * 251eb59b rev 2 — each budget tile carries its own detail (closed; an opened tile takes the full width so its tables are
 * never cut off), and one "Bonus budget" frame holds the Bonus and Lump sum tiles: the lump sum is paid from the bonus
 * pool. The Lump sum tile shows each plan's switch and, for a plan that is on, the amount per person, people and total.
 */
export function SummaryTiles({ lumpEditor, salaryDetail = null, bonusDetail = null, open = [], switchLumpPlan = null, salarySharing = null, bonusSharing = null }: { lumpEditor: ReactNode | null;
  salaryDetail?: ReactNode; bonusDetail?: ReactNode; open?: readonly string[]; switchLumpPlan?: LumpPlanSwitchAction | null;
  /** 189d139a: the budget-sharing line, transfer list and Transfer budget form of each box (Team Review only). */
  salarySharing?: ReactNode; bonusSharing?: ReactNode }) {
  const { summary } = useReviewDesk();
  const t = useTranslations('rewards'), d = useTranslations('rewards.desk'), team = useTranslations('rewardTeamReview'), locale = useLocale();
  const [lumpOpen, setLumpOpen] = useState(false);
  const plans = ['standard', 'h'] as const;
  const decimal = (bp: number) => new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(bp / 10000);
  const planOn = (plan: 'standard' | 'h') => summary.lumpPlans?.[plan] ?? true;
  const switchAction = summary.canSwitchLumpPlans ? switchLumpPlan : null;
  const wide = 'has-[details[data-tile-detail][open]]:col-span-full';
  return <div className="grid gap-3 lg:grid-cols-3" data-budget-tiles>
    <Card className={`min-w-0 space-y-3 p-4 ${wide}`} aria-labelledby="tile-salary"><h2 id="tile-salary" className="font-semibold">{d('tiles.salary')}</h2>
      {plans.map(plan => <PlanLine key={plan} label={t(plan)} used={summary.plans[plan].salaryUsedCents} pool={summary.plans[plan].salaryPoolCents} kind="salary" showLeft />)}
      {salarySharing}
      {salaryDetail && <TileDetail id="salary-increase" title={team('salary.title')} open={open.includes('salary')}>{salaryDetail}</TileDetail>}
    </Card>
    <fieldset className={`min-w-0 rounded-lg border border-border p-3 lg:col-span-2 ${wide}`} data-bonus-budget aria-describedby="bonus-budget-help">
      <legend className="px-1 text-sm font-semibold">{d('tiles.bonusBudget')}</legend>
      <p id="bonus-budget-help" className="mb-2 px-1 text-xs text-muted-foreground">{d('tiles.bonusBudgetHelp')}</p>
      <div className="grid gap-3 md:grid-cols-2">
        <Card className={`min-w-0 space-y-3 p-4 ${wide}`} aria-labelledby="tile-bonus"><h2 id="tile-bonus" className="font-semibold">{d('tiles.bonus')}</h2>
          {plans.map(plan => <PlanLine key={plan} label={t(plan)} used={summary.plans[plan].bonusUsedCents} pool={summary.plans[plan].bonusPoolCents} kind="bonus" showLeft={false} />)}
          {bonusSharing}
          <p className="text-[13px]">{d('tiles.multiplier')}: <strong className="tabular-nums">{summary.multiplierBp == null ? t('branchStructure') : decimal(summary.multiplierBp)}</strong></p>
          {bonusDetail && <TileDetail id="bonus" title={team('bonus.title')} open={open.includes('bonus')}>{bonusDetail}</TileDetail>}
        </Card>
        <Card className="relative min-w-0 space-y-2 p-4" aria-labelledby="tile-lump"><div className="flex items-center justify-between gap-2"><h2 id="tile-lump" className="font-semibold">{t('lumpSum')}</h2>
          {lumpEditor && <button type="button" aria-expanded={lumpOpen} aria-controls="lump-options" onClick={() => setLumpOpen(open => !open)} className="text-sm font-medium text-primary hover:underline">{d('tiles.change')}</button>}</div>
          <table className="w-full text-[13px]" data-lump-plans>
            <caption className="sr-only">{t('lumpSum')}</caption>
            <thead><tr className="text-left text-muted-foreground"><th scope="col" className="py-1 pr-2 font-normal"><span className="sr-only">{d('tiles.lumpPlans')}</span></th>
              <th scope="col" className="py-1 pr-2 text-right font-normal">{d('tiles.perPerson')}</th><th scope="col" className="py-1 pr-2 text-right font-normal">{d('tiles.people')}</th><th scope="col" className="py-1 text-right font-normal">{d('tiles.total')}</th></tr></thead>
            <tbody>{plans.map(plan => {
              const on = planOn(plan), figures = summary.lump.byPlan?.[plan];
              return <tr key={plan} className="border-t border-border align-middle" data-lump-plan-row={plan}>
                <th scope="row" className="py-1.5 pr-2 text-left font-medium"><span className="flex items-center gap-2"><LumpPlanSwitch plan={plan} on={on} label={t(plan)} action={switchAction} />{t(plan)}</span></th>
                {on ? <>
                  <td className="py-1.5 pr-2 text-right font-semibold tabular-nums">{summary.lump.mode === 'withhold' ? t('lumpChoice.withhold') : money(summary.lump.perPersonCents, locale)}</td>
                  <td className="py-1.5 pr-2 text-right font-semibold tabular-nums">{figures?.people ?? '—'}</td>
                  <td className="py-1.5 text-right font-semibold tabular-nums">{figures ? money(figures.totalCents, locale) : '—'}</td>
                </> : <td colSpan={3} className="py-1.5 text-right text-muted-foreground">{d('tiles.planOff')}</td>}
              </tr>;
            })}</tbody>
            <tfoot><tr className="border-t border-border"><th scope="row" className="py-1.5 pr-2 text-left font-semibold">{d('tiles.total')}</th><td />
              <td className="py-1.5 pr-2 text-right font-semibold tabular-nums">{summary.lump.people}</td><td className="py-1.5 text-right font-semibold tabular-nums">{money(summary.lump.totalCents, locale)}</td></tr></tfoot>
          </table>
          {!switchAction && <p className="text-xs text-muted-foreground">{d('tiles.lumpPlansLocked')}</p>}
          {lumpEditor && lumpOpen && <div id="lump-options" role="dialog" aria-label={t('lumpSum')} className="absolute right-0 top-full z-30 mt-2 w-[min(32rem,calc(100vw-2rem))] rounded-lg border border-border bg-popover p-4 shadow-lg">{lumpEditor}</div>}
        </Card>
      </div>
    </fieldset>
  </div>;
}
