'use client';

import Link from 'next/link';
import {useTranslations} from 'next-intl';
import type {PendingBatchMoney,PendingOvertimeCashEvidence,PendingOvertimeReview} from '@/packs/payroll/service';
import {OvertimeLimitSplitDetails} from '@/components/overtime-limit-split';
import {overtimeLimitRefusalText} from '@/lib/overtime-monthly-limit';
import {overtimeMoneyText} from '@/components/overtime-patterns/calculation-result';
import {overtimeDeductionText} from '@/components/overtime-deduction-text';

/** A known refusal must never be rendered as an empty, basic-salary-only run. */
export function PendingMoneyStatus({hasLines,review}:{hasLines:boolean;review?:PendingOvertimeReview}) {
  const t=useTranslations('payroll.batch.pendingMoney');
  const ot=useTranslations('overtimePatterns');
  const limitText=useTranslations('payroll.overtimeLimit.refusal');
  if(review?.status==='unavailable') return <div role="alert" className="mx-4 my-3 space-y-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm dark:border-amber-500/30 dark:bg-amber-500/10">
    <p className="font-medium">{t('formulaUnavailable')}</p>
    <p>{review.limit?overtimeLimitRefusalText(review.limit,limitText):ot(`errors.${review.code}`)}</p>
    <p className="text-xs">{t('formulaReviewHint')}</p>
    <Link href="/admin/attendance/settings/overtime-patterns" className="text-primary underline">{ot('title')}</Link>
  </div>;
  if(!hasLines) return <p className="px-4 py-4 text-sm text-muted-foreground">{t('empty')}</p>;
  return review?.status==='available'&&review.lineCount>0?<p className="px-4 pt-3 text-xs text-muted-foreground">{t('formulaRecordedHint')}</p>:null;
}

/** e51a0471 — the employees whose working-day overtime passes the monthly limit, each with the split Payroll will post. */
export function PendingOvertimeLimits({rows}:{rows:NonNullable<PendingBatchMoney['overtimeLimits']>}) {
  const t=useTranslations('payroll.overtimeLimit');
  return <section className="rounded-lg border border-border px-3 py-2.5">
    <h3 className="text-sm font-medium">{t('draftTitle')}</h3>
    <p className="mb-1 text-xs text-muted-foreground">{t('draftHint')}</p>
    {rows.map(row=><OvertimeLimitSplitDetails key={row.employmentId} label={[row.employeeCode,row.employeeName].filter(Boolean).join(' ')} limit={row.limit}/>)}
  </section>;
}

export function PendingOvertimeCashAmount({evidence}:{evidence:PendingOvertimeCashEvidence}) {
  return <>{overtimeMoneyText(evidence.amountMinorUnits,evidence.minorScale,evidence.currency)}</>;
}

/** Evidence stays separate from an earning label and never substitutes a mutable name for an ID. */
export function PendingOvertimeCashDetails({evidence}:{evidence:PendingOvertimeCashEvidence}) {
  const t=useTranslations('overtimePatterns'),deduction=useTranslations('attendance.minuteDeduction');
  const taken=evidence.minuteDeduction&&overtimeDeductionText(deduction,evidence.minuteDeduction.figures,evidence.minuteDeduction.payableMinutes);
  return <div className="mt-1 space-y-1 text-xs text-muted-foreground">
    <p>{t('recordedCalculation')} · {evidence.date}</p>
    {taken&&<p data-overtime-deduction="">{deduction('label')}: {taken}</p>}
    <details><summary className="cursor-pointer">{t('calculationTrace')}</summary>
      <p className="mt-2 break-all">{t('calculationReference',{id:evidence.calculationId,revision:evidence.sourceRevision})}</p>
      {evidence.formulaBindingId&&<p className="mt-2 break-all">{t('attendanceFormulaBinding',{id:evidence.formulaBindingId})}</p>}
      <dl className="mt-2 space-y-1">{(['sourceId','settlementId','lineId','earningItemId'] as const).map(key=><div key={key}><dt>{t('evidenceDetail',{key})}</dt><dd className="break-all">{evidence[key]}</dd></div>)}</dl>
    </details>
  </div>;
}
