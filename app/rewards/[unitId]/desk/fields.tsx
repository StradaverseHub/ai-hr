'use client';
import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import * as AlertDialog from '@radix-ui/react-alert-dialog';
import { Button } from '@/components/ui';
import { formatMoney } from '@/lib/money';
import type { DeskRow } from './desk-model';
import { rewardGradeLabelShown } from '@/packs/rewards/model';
import type { RewardCellField } from '../../actions';
import { useOptionalReviewDesk, useReviewDesk } from './review-desk';

/** The stored override as the input shows it (percent, multiplier or MYR). */
const inputText = (field: RewardCellField, value: number | string | null) => value == null ? '' : typeof value === 'string' ? value : String(value / (field === 'multiplierBp' ? 10000 : 100));

/** One editable cell: the stored override (highlighted, with Reset) or the calculated value as a placeholder. */
export function EditCell({ row, field, label, placeholder, step, suggested = false }: { row: DeskRow; field: 'meritBp' | 'promotionBp' | 'specialBp' | 'multiplierBp' | 'lumpCents'; label: string; placeholder: string; step: string; suggested?: boolean }) {
  const { save } = useReviewDesk();
  const t = useTranslations('rewards.desk.cell');
  const stored = inputText(field, row.inputs[field]);
  const [draft, setDraft] = useState(stored);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { setDraft(stored); setError(''); }, [stored, row.id]);
  const commit = async (value: string) => {
    if (value === stored || busy) return;
    setBusy(true); setError('');
    const result = await save(row.id, field, value);
    setBusy(false);
    if (!result.ok) { setError(result.error); setDraft(stored); }
  };
  const edited = row.overrides[field];
  const p = useTranslations('rewards.desk.panel');
  const locale = useLocale();
  const suggestion = row.suggested?.[field];
  const format = (value: number) => field === 'multiplierBp' ? new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value / 10000) : field === 'lumpCents' ? formatMoney(value / 100, 'MYR', locale) : `${new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value / 100)}%`;
  const difference = row.differences?.[field];
  return <span className="inline-flex flex-col items-end gap-0.5">
    <input aria-label={`${label} · ${row.name}`} inputMode="decimal" type="text" value={draft} placeholder={placeholder} disabled={busy} aria-invalid={!!error || undefined}
      onChange={event => setDraft(event.target.value)} onBlur={event => void commit(event.target.value.trim())}
      onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } if (event.key === 'Escape') { setDraft(stored); } }}
      data-step={step} className={`h-7 w-[4.5rem] rounded border px-1.5 text-right text-[13px] tabular-nums ${edited ? 'border-primary bg-amber-50 font-semibold dark:bg-amber-950' : 'border-border bg-background'}`} />
    {edited && <button type="button" disabled={busy} onMouseDown={event => event.preventDefault()} onClick={() => void commit('')} className="text-[11px] text-primary underline">{suggested ? p('useSuggested') : t('reset')}</button>}
    {suggested && suggestion != null && <span className="max-w-56 text-right text-xs text-muted-foreground">{p('suggested', { value: format(suggestion) })}{field === 'meritBp' ? ` · ${row.talent ?? '—'} ${p(`range.${row.rangePosition}`)}` : ''}{edited && difference != null && difference !== 0 ? ` · ${p('difference', { value: `${difference > 0 ? '+' : '−'}${format(Math.abs(difference))}` })}` : ''}</span>}
    {row.withhold?.[field === 'multiplierBp' ? 'bonus' : field === 'lumpCents' ? 'lump' : 'increase'] && <span className="text-xs font-medium text-amber-900 dark:text-amber-200">{p('withheld')}</span>}
    {error && <span role="alert" className="max-w-40 whitespace-normal text-[11px] text-destructive">{error}</span>}
  </span>;
}

/** 045cfc16 — the current grade as System Labels › Job Grade names it ("JG 14 · Senior Executive"; just "JG 15" when the name
 *  only repeats the code), or "Invalid grade" in red when the code is not an active grade for the company (nothing is worked
 *  out for the person until it is fixed). Rev 2: the hint says whether the grade is archived or not available to the company,
 *  and Group Rewards gets a link to Refresh source records. */
export function CurrentGrade({ row }: { row: Pick<DeskRow, 'grade' | 'gradeLabel' | 'gradeInvalid'> & Partial<Pick<DeskRow, 'gradeInvalidReason'>> }) {
  const t = useTranslations('rewardTeamReview.people');
  const refreshHref = useOptionalReviewDesk()?.summary.sourceRefreshHref ?? null;
  if (row.gradeInvalid) {
    const help = t(row.gradeInvalidReason === 'archived' ? 'invalidGradeArchived' : row.gradeInvalidReason === 'scope' ? 'invalidGradeScope' : 'invalidGradeHelp', { grade: row.grade });
    return <span data-grade-invalid={row.gradeInvalidReason ?? 'unknown'} title={help} className="font-semibold text-destructive">{t('jg', { grade: row.grade })}<span className="block text-[11px]">{t('invalidGrade')}</span>
      <span className="sr-only">{help}</span>
      {refreshHref && <a href={refreshHref} data-grade-refresh className="block text-[11px] font-normal text-primary underline">{t('invalidGradeRefresh')}</a>}</span>;
  }
  const label = rewardGradeLabelShown(row.grade, row.gradeLabel);
  return <span data-grade-label={label ?? undefined}>{label ? t('jgLabel', { grade: row.grade, label }) : t('jg', { grade: row.grade })}</span>;
}

/** 045cfc16 — the words of one New grade choice: grade and System Labels name (left out when it only repeats the code),
 *  "Upgrading" (JG 12→13, 16→17) and, for a grade without a salary range in this review, that it cannot be picked. */
export function usePromotionOptionText() {
  const t = useTranslations('rewards.desk.cell');
  return (option: DeskRow['promotionOptions'][number]) => { const label = rewardGradeLabelShown(option.grade, option.label); return [label ? t('toGradeLabel', { grade: option.grade, label }) : t('toGrade', { grade: option.grade }), option.upgrading ? t('upgrading') : null, option.hasRange ? null : t('noRange')].filter(Boolean).join(' · '); };
}

/** The New grade dropdown: "No promotion" first, then the allowed grades in order. A grade without a salary range is listed
 *  but cannot be picked. Going back to "No promotion" asks first, because it also removes the successor and business case. */
export function PromotionCell({ row, suggested = false }: { row: DeskRow; suggested?: boolean }) {
  const { save } = useReviewDesk();
  const t = useTranslations('rewards.desk.cell'), r = useTranslations('rewards');
  const optionText = usePromotionOptionText();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState(false);
  const change = async (grade: string) => {
    setBusy(true); setError('');
    const result = await save(row.id, 'promotionGrade', grade);
    setBusy(false);
    if (!result.ok) setError(result.error);
  };
  const options = row.promotionGrade && !row.promotionOptions.some(option => option.grade === row.promotionGrade)
    ? [{ grade: row.promotionGrade, label: null, upgrading: false, hasRange: true }, ...row.promotionOptions] : row.promotionOptions;
  const chosen = options.find(option => option.grade === row.promotionGrade);
  return <span className="inline-flex flex-col items-end gap-0.5">
    <select aria-label={`${r('promotion')} · ${row.name}`} value={row.promotionGrade ?? ''} disabled={busy} onChange={event => { const value = event.target.value; if (!value && row.promotionGrade) setConfirming(true); else void change(value); }}
      className={`h-7 w-full max-w-40 rounded border px-1 text-[13px] ${row.overrides.promotionGrade ? 'border-primary bg-amber-50 font-semibold dark:bg-amber-950' : 'border-border bg-background'}`}>
      <option value="">{t('noPromotion')}</option>
      {options.map(option => <option key={option.grade} value={option.grade} disabled={!option.hasRange && option.grade !== row.promotionGrade}>{optionText(option)}</option>)}
    </select>
    {(chosen?.upgrading || row.fromCalibration) && <span className="flex flex-wrap justify-end gap-1">
      {chosen?.upgrading && <span data-upgrading className="rounded-full bg-sky-100 px-1.5 py-px text-[10px] font-semibold text-sky-800 dark:bg-sky-500/15 dark:text-sky-300">{t('upgrading')}</span>}
      {row.fromCalibration && <span data-from-calibration className="rounded-full bg-emerald-100 px-1.5 py-px text-[10px] font-semibold text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">{t('fromCalibration')}</span>}
    </span>}
    {row.promotionGrade && <EditCell row={row} field="promotionBp" label={`${r('promotion')} %`} placeholder={String((row.promotionBp ?? 0) / 100)} step="0.01" suggested={suggested} />}
    {error && <span role="alert" className="max-w-40 whitespace-normal text-[11px] text-destructive">{error}</span>}
    <AlertDialog.Root open={confirming} onOpenChange={open => { if (!open) setConfirming(false); }}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <AlertDialog.Content className="fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 space-y-3 rounded-lg border border-border bg-popover p-6 text-left text-popover-foreground shadow-lg">
          <AlertDialog.Title className="text-base font-semibold">{t('clearTitle')}</AlertDialog.Title>
          <AlertDialog.Description className="text-sm text-muted-foreground">{t('clearHelp', { name: row.name })}</AlertDialog.Description>
          <div className="flex justify-end gap-2">
            <AlertDialog.Cancel asChild><Button type="button" variant="outline" size="sm">{t('clearCancel')}</Button></AlertDialog.Cancel>
            <AlertDialog.Action asChild><Button type="button" size="sm" variant="destructive" onClick={() => { setConfirming(false); void change(''); }}>{t('clearConfirm')}</Button></AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  </span>;
}
