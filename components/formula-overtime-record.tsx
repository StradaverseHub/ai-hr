'use client';
import {useTranslations} from 'next-intl';
import {exactOvertimeMinutesText,wholeOvertimeMinutes,type FormulaOvertimeRecord,type OvertimeRecordSummary} from '@/lib/overtime-records';
import {fmtMin} from './attendance-format';
import {overtimeDeductionText} from './overtime-deduction-text';
/** Salary-free, stored-only duration. Native details keeps reference disclosure keyboard accessible. */
export function FormulaOvertimeDuration({record,legacyMinutes,showReference=true}:{record?:FormulaOvertimeRecord|null;legacyMinutes?:number|null;showReference?:boolean}){
 const t=useTranslations('attendance.overtimeRecords'),deductionText=useTranslations('attendance.minuteDeduction');
 if(!record)return <>{fmtMin(legacyMinutes)}</>;
 const duration=record.payableExact&&record.status!=='refused'?t('minutes',{value:exactOvertimeMinutesText(record.payableExact)}):t('unavailable');
 // 67038202: a day whose break was taken off shows the hours and minutes, and says so in place of the general label. The sentence is
 // longer than that label, so it may run onto a second line: in a table it never pushes the columns after it further to the right.
 const payable=wholeOvertimeMinutes(record.payableExact),note=record.minuteDeduction&&payable!==null&&record.status!=='refused'?overtimeDeductionText(deductionText,record.minuteDeduction,payable):null;
 const text=note?fmtMin(payable):record.status==='ineligible'?`${t('ineligible')} · ${duration}`:duration;
 const content=<><span className="font-medium tabular-nums">{text}</span><span className={`block text-xs text-muted-foreground${note?' whitespace-normal':''}`}>{note??t('formula')}</span></>;
 if(!showReference)return <span>{content}</span>;
 return <details className="max-w-sm text-left"><summary className="cursor-pointer rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">{content}</summary><div className="mt-2 space-y-1 text-xs text-muted-foreground">
  {record.reason&&<p>{t(record.reason)}</p>}
  {record.cashStatus==='refused'&&record.status!=='refused'&&<p>{t('cashUnavailable')}</p>}
  <p>{t('storedOnly')}</p>
  {record.versionId&&<p className="break-all">{t('version')}: <code>{record.versionId}</code></p>}
  {record.calculationId&&<p className="break-all">{t('reference')}: <code>{record.calculationId}</code></p>}
 </div></details>;
}
/** 67038202: the three figures of a decided overtime request's day, as recorded: what was worked, what was taken off and what is payable,
 * with the minutes the deduction started from, which an approval or a limit can make fewer than the minutes worked. */
export function OvertimeDeductionResult({record}:{record:FormulaOvertimeRecord}){
 const t=useTranslations('attendance.minuteDeduction'),figures=record.minuteDeduction,payable=wholeOvertimeMinutes(record.payableExact);
 if(!figures)return null;
 const note=overtimeDeductionText(t,figures,payable);
 const row=(label:string,value:string,reason?:string|null)=><div className="min-w-0 space-y-1"><dt className="text-sm text-muted-foreground">{label}</dt><dd className="break-words text-sm font-medium tabular-nums">{value}{reason&&<span className="block text-xs font-normal text-muted-foreground">{reason}</span>}</dd></div>;
 return <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-3" data-overtime-deduction-result="">{row(t('actual'),fmtMin(figures.actual))}
  {row(t('label'),figures.deducted>0?t('minutes',{minutes:figures.deducted}):note??'—')}{row(t('payable'),fmtMin(payable),figures.deducted>0?note:null)}</dl>;
}
export function OvertimeSummaryValue({summary}:{summary:OvertimeRecordSummary}){
 const t=useTranslations('attendance.overtimeRecords');return <span className="tabular-nums">{summary.complete?t('minutes',{value:exactOvertimeMinutesText(summary.knownMinutes)}):t('incompleteTotal',{value:exactOvertimeMinutesText(summary.knownMinutes),count:summary.unknownDays})}</span>;
}
