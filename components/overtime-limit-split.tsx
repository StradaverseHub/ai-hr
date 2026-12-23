'use client';
import {useState} from 'react';
import {useTranslations} from 'next-intl';
import {formatDmy} from '@/lib/date-display';
import {overtimeLimitHoursText,type OvertimeMinutesText,type OvertimeMonthlyLimitEvidence} from '@/lib/overtime-monthly-limit';

/** Board e51a0471 — how an employee's overtime of one cut-off period was split at the monthly limit, from the record the
 * payslip (or the draft run) keeps. Shared by the draft run, the individual payslip and the Transaction View history, so the
 * three read one record the same way. Nothing is worked out here: the stored minutes are only written as hours. */
export function OvertimeLimitSplit({limit,heading=true}:{limit:OvertimeMonthlyLimitEvidence;heading?:boolean}){
 const t=useTranslations('payroll.overtimeLimit');
 const hours=(value:OvertimeMinutesText)=>overtimeLimitHoursText(value);
 const names=(items:readonly {name:string}[])=>items.map(item=>item.name).join(', ')||'—';
 const cell='px-3 py-1.5',num=cell+' text-right tabular-nums';
 // The columns shrink with the page; a narrow screen scrolls the table inside its own box, never the page.
 return <div className="space-y-3 text-xs" data-ot-limit-split>
  {heading&&<p className="font-semibold">{t('title',{from:formatDmy(limit.window.from),to:formatDmy(limit.window.to)})}</p>}
  <div className="overflow-x-auto rounded-lg border border-border"><table className="w-full">
   <thead className="bg-muted/50 text-left text-muted-foreground"><tr><th className={cell+' font-medium'}>{t('overtime')}</th><th className={num+' font-medium'}>{t('hours')}</th><th className={cell+' font-medium'}>{t('payItem')}</th></tr></thead>
   <tbody className="divide-y divide-border">
    <tr><td className={cell}>{t('within')}</td><td className={num} data-ot-limit="within">{hours(limit.within)}</td><td className={cell}>{names(limit.withinItems)}</td></tr>
    <tr><td className={cell}>{t('above')}</td><td className={num} data-ot-limit="above">{hours(limit.above)}</td><td className={cell}>{limit.excessItem.name}</td></tr>
    <tr className="font-semibold"><td className={cell}>{t('worked')}</td><td className={num} data-ot-limit="worked">{hours(limit.worked)}</td><td className={cell}/></tr>
    {limit.notCounted.map(row=><tr key={row.dayClass} className="text-muted-foreground"><td className={cell}>{t(`day.${row.dayClass}`)} <span className="ms-1 rounded bg-muted px-1.5 py-0.5 text-[10px]">{t('notCounted')}</span></td><td className={num}>{hours(row.minutes)}</td><td className={cell}>{names(row.items)}</td></tr>)}
   </tbody></table></div>
  {limit.earlier&&<p className="text-muted-foreground">{t('earlier',{hours:hours(limit.earlier.minutes),periods:limit.earlier.payPeriods.join(', ')})}</p>}
  {limit.countedFrom!==limit.window.from&&<p className="text-muted-foreground">{t('countedFrom',{date:formatDmy(limit.countedFrom)})}</p>}
  {limit.days.length>0&&<div><p className="mb-1 font-medium">{t('howSplit')}</p><div className="max-h-80 overflow-auto rounded-lg border border-border"><table className="w-full">
   <thead className="sticky top-0 bg-muted text-left text-muted-foreground"><tr><th className={cell+' font-medium'}>{t('date')}</th><th className={num+' font-medium'}>{t('dayWorked')}</th><th className={num+' font-medium'}>{t('runningTotal')}</th><th className={num+' font-medium'}>{t('dayWithin')}</th><th className={num+' font-medium'}>{t('dayAbove')}</th></tr></thead>
   <tbody className="divide-y divide-border">{limit.days.map(day=>{const crossing=!zero(day.within)&&!zero(day.above);
    return <tr key={day.date} data-ot-limit-crossing={crossing?'':undefined} className={crossing?'bg-amber-50 font-medium dark:bg-amber-500/10':undefined}><td className={cell+' whitespace-nowrap'}>{formatDmy(day.date)}</td><td className={num}>{hours(day.worked)}</td><td className={num}>{hours(day.total)}</td><td className={num}>{hours(day.within)}</td><td className={num}>{hours(day.above)}</td></tr>;})}</tbody></table></div>
   <CrossingNote limit={limit}/></div>}
 </div>;
}
const zero=(value:OvertimeMinutesText)=>value.numerator==='0';
function CrossingNote({limit}:{limit:OvertimeMonthlyLimitEvidence}){
 const t=useTranslations('payroll.overtimeLimit'),day=limit.days.find(row=>!zero(row.within)&&!zero(row.above));
 return <p className="mt-2 text-muted-foreground">{day?t('crossing',{limit:overtimeLimitHoursText({numerator:String(Math.round(limit.maximumMinutes*10)),denominator:'10'}),hours:overtimeLimitHoursText(day.worked),date:formatDmy(day.date)}):t('eachOnce')}</p>;
}

/** The same record, closed until it is asked for: for a list of employees or a panel that already shows the pay lines. */
export function OvertimeLimitSplitDetails({limit,label}:{limit:OvertimeMonthlyLimitEvidence;label?:string}){
 const t=useTranslations('payroll.overtimeLimit'),[open,setOpen]=useState(false);
 return <details className="py-1 text-xs" onToggle={event=>setOpen(event.currentTarget.open)}>
  <summary className="cursor-pointer">{label&&<span className="font-medium">{label} · </span>}{t('summary',{within:overtimeLimitHoursText(limit.within),above:overtimeLimitHoursText(limit.above)})}</summary>
  {open&&<div className="mt-2"><OvertimeLimitSplit limit={limit}/></div>}
 </details>;
}
