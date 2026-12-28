'use client';
/** Board 9f9e4adb — what a Schedule Group deducts from pay for Late In, Early Out and Absent, on its Attendance tab: the same
 * cards on View and Edit, `editing` is the whole difference. packs/attendance/deduction-settings.ts reads and saves it; the
 * action takes these fields only behind the hidden `payrollDeductionEditor`, so a form without the cards changes nothing.
 *
 * A Pay Item is shown by its code and name, never an amount. Nothing appears or disappears while the form is filled in: the
 * method and the Absent Pay Item stay in their place, greyed out, while they do not count. */
import {useId,useMemo,useState,type ReactNode} from 'react';
import {useTranslations} from 'next-intl';
import {Card,Field,inputCls} from '@/components/ui';
import {ChoiceSelect} from '@/components/ui/choice-select';
import {DateField} from '@/components/ui/date-field';
import {cn} from '@/lib/utils';
import {formatDmy} from '@/lib/date-display';
import {ATTENDANCE_DEDUCTION_METHODS,type AttendanceDeductionMethod} from '@/lib/attendance-deduction';
import type {AttendanceDeductionChoice,AttendanceDeductionSettings,AttendanceDeductionView,SavedAttendanceDeductionItem} from '@/packs/attendance/service';

const NOTE='rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100';
const HINT='text-xs text-muted-foreground';
const itemName=(item:{code:string;name:string})=>`${item.code} · ${item.name}`;

/** The Standard group decides for everybody without a Schedule Group: said before anything is saved. */
export function StandardGroupNote(){const t=useTranslations('attendancePayrollDeduction');return <p className={NOTE} role="note" data-standard-group-note="">{t('standardNote')}</p>;}

/** The Late in and early out card (`children`) with Payroll Deduction under it, beside Absent Deduction and the start date. */
export function SchedulePayrollDeduction({settings,editing,children}:{settings:AttendanceDeductionSettings;editing:boolean;children:ReactNode}){
 // A new save starts the cards again from what is saved now, also when somebody else saved it: this form can then not undo it unseen.
 const key=settings.latest?.id??'none',cards={settings,editing};
 return <div className="grid items-start gap-6 lg:grid-cols-2" data-payroll-deduction={editing?'edit':'view'}>
  <div className="min-w-0 space-y-6">{children}<MinutesCard key={key} {...cards}/></div>
  <div className="min-w-0 space-y-6"><AbsentCard key={`absent-${key}`} {...cards}/><StartCard key={`start-${key}`} {...cards}/></div>
 </div>;
}

type CardProps={settings:AttendanceDeductionSettings;editing:boolean};
function MinutesCard({settings,editing}:CardProps){
 const t=useTranslations('attendancePayrollDeduction'),saved=settings.latest?.minutes??null,heading=useId();
 const [item,setItem]=useState(saved?.id??''),[method,setMethod]=useState<AttendanceDeductionMethod|null>(settings.latest?.method??null);
 // Nothing would be deducted, so nothing can be chosen; what is saved already can still be taken away.
 const locked=!settings.payable&&!saved;
 return <Card className="space-y-4 p-4" data-payroll-deduction-card="minutes">
  <h2 className="text-sm font-semibold text-foreground">{t('title')}</h2>
  {editing&&<input type="hidden" name="payrollDeductionEditor" value="1"/>}
  {/* The save the form was opened on. Not an edit of the person who fills it in. */}
  {editing&&<input type="hidden" name="payrollDeductionRevision" value={settings.latest?.id??''} data-attendance-guard-meta=""/>}
  <p className={NOTE} role="note" data-payroll-deduction-note="law">{t('lawNote')}</p>
  {!settings.payable&&<p className={NOTE} role="note" data-payroll-deduction-note="notPayable">{t('notPayable')}</p>}
  <div className="space-y-1"><Field label={t('item')}>{editing
    ?<ItemSelect name="payrollDeductionItem" label={t('item')} blank={t('itemNone')} items={settings.minutesItems} saved={saved} value={item} disabled={locked} onChange={setItem}/>
    :<p className="text-sm" data-payroll-deduction-value="minutes">{saved?itemName(saved):t('itemNone')}</p>}</Field>
   {editing&&<p className={HINT}>{t('itemHint')}</p>}
   {editing&&<ItemNotes kind="minutes" items={settings.minutesItems} leftOut={settings.minutesLeftOut}/>}
   <ItemProblem saved={saved} chosen={item}/></div>
  {editing?<fieldset className="space-y-2" disabled={!item} aria-labelledby={heading}><legend id={heading} className="mb-1 text-sm font-medium">{t('method')}</legend>
    {ATTENDANCE_DEDUCTION_METHODS.map(key=><label key={key} className={cn('flex items-start gap-2 text-sm',item?'cursor-pointer':'opacity-60')}>
     <input type="radio" name="payrollDeductionMethod" value={key} required checked={!!item&&method===key} onChange={()=>setMethod(key)} className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-primary"/>
     <span><span className="font-medium text-foreground">{t(`methods.${key}`)}</span><span className={cn('block',HINT)}>{t(`methodHints.${key}`)}</span></span></label>)}</fieldset>
   :<Field label={t('method')}><p className="text-sm" data-payroll-deduction-value="method">{settings.latest?.method?t(`methods.${settings.latest.method}`):'—'}</p></Field>}
  <p className={HINT}>{t('notTwice')}</p>
 </Card>;
}

function AbsentCard({settings,editing}:CardProps){
 const t=useTranslations('attendancePayrollDeduction'),saved=settings.latest?.absent??null;
 const [on,setOn]=useState(!!saved),[item,setItem]=useState(saved?.id??''),locked=!settings.payable&&!saved;
 return <Card className="space-y-4 p-4" data-payroll-deduction-card="absent">
  <h2 className="text-sm font-semibold text-foreground">{t('absentTitle')}</h2>
  <label className={cn('flex items-start gap-2 text-sm',editing&&!locked&&'cursor-pointer')}>
   {editing?<input type="checkbox" name="payrollDeductionAbsent" checked={on} disabled={locked} onChange={event=>setOn(event.target.checked)} className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-primary"/>
    :<span className="min-w-8 font-medium" data-payroll-deduction-value="absentOn">{t(saved?'yes':'no')}</span>}
   <span><span className="font-medium text-foreground">{t('absentOn')}</span><span className={cn('block',HINT)}>{t('absentHint')}</span></span></label>
  <div className="space-y-1"><Field label={t('absentItem')} required={editing&&on}>{editing
    ?<ItemSelect name="payrollDeductionAbsentItem" label={t('absentItem')} blank={t('absentChoose')} items={settings.absentItems} saved={saved} value={on?item:''} disabled={!on} required onChange={setItem}/>
    :<p className="text-sm" data-payroll-deduction-value="absent">{saved?itemName(saved):'—'}</p>}</Field>
   {editing&&<p className={HINT}>{t('absentItemHint')}</p>}
   {editing&&<ItemNotes kind="absent" items={settings.absentItems} leftOut={settings.absentLeftOut}/>}
   <ItemProblem saved={saved} chosen={on?item:''}/></div>
  <p className={HINT}>{t('absentPolicy')}</p>
 </Card>;
}

function StartCard({settings,editing}:CardProps){
 const t=useTranslations('attendancePayrollDeduction'),{latest,history,today}=settings,scheduled=latest&&latest.effectiveFrom>today;
 return <Card className="space-y-4 p-4" data-payroll-deduction-card="start">
  <h2 className="text-sm font-semibold text-foreground">{t('startTitle')}</h2>
  <div className="space-y-1"><Field label={t('from')} required={editing}>{editing
    ?<DateField name="payrollDeductionFrom" label={t('from')} required min={today} defaultValue={scheduled?latest.effectiveFrom:today} className={inputCls}/>
    :<p className="text-sm" data-payroll-deduction-value="from">{latest?formatDmy(latest.effectiveFrom):'—'}</p>}</Field>
   <p className={HINT}>{t('fromHint')}</p>
   {editing&&latest&&!scheduled&&<p className={HINT} data-payroll-deduction-running="">{t('running',{date:formatDmy(latest.effectiveFrom)})}</p>}</div>
  <p className={HINT}>{t('whenNote')}</p>
  <div className="space-y-2 border-t border-border pt-3" data-payroll-deduction-history="">
   <h3 className="text-sm font-medium">{t('history')}</h3>
   {history.length?<ul className="max-h-72 divide-y divide-border overflow-y-auto text-sm">{history.map(row=><li key={row.id} className="space-y-0.5 py-2" data-payroll-deduction-revision={row.state}>
     <p className="flex flex-wrap items-baseline justify-between gap-x-3"><span className="font-medium tabular-nums">{formatDmy(row.effectiveFrom)}</span><span className={HINT}>{t(`states.${row.state}`)}</span></p>
     <p>{t('title')}: <Minutes row={row}/></p>
     <p>{t('absentTitle')}: {row.absent?itemName(row.absent):t('itemNone')}</p>
     <p className={HINT}>{t('savedOn',{date:formatDmy(row.savedOn)})}</p></li>)}</ul>
    :<p className="text-sm text-muted-foreground">{t('historyNone')}</p>}</div>
 </Card>;
}
function Minutes({row}:{row:AttendanceDeductionView}){const t=useTranslations('attendancePayrollDeduction');return row.minutes&&row.method?<>{itemName(row.minutes)} ({t(`methods.${row.method}`)})</>:<>{t('itemNone')}</>;}

function ItemSelect({name,label,blank,items,saved,value,disabled,required=false,onChange}:{name:string;label:string;blank:string;items:AttendanceDeductionChoice[];saved:SavedAttendanceDeductionItem|null;value:string;
 disabled:boolean;required?:boolean;onChange:(value:string)=>void}){
 const t=useTranslations('attendancePayrollDeduction');
 const options=useMemo(()=>items.map(item=>({value:item.id,label:item.limited?t('limited',{item:itemName(item)}):itemName(item)})),[items,t]);
 // A saved item that can no longer be used stays selected, with the reason under it, until somebody chooses another one.
 const legacy=useMemo(()=>saved&&!items.some(item=>item.id===saved.id)?{value:saved.id,label:itemName(saved)}:null,[saved,items]);
 return <ChoiceSelect name={name} aria-label={label} options={options} blank={blank} legacy={legacy} value={value} disabled={disabled} required={required} onChange={onChange} className={cn(inputCls,'disabled:opacity-60')}/>;
}
function ItemProblem({saved,chosen}:{saved:SavedAttendanceDeductionItem|null;chosen:string}){
 const t=useTranslations('attendancePayrollDeduction');if(!saved?.problem||saved.id!==chosen)return null;
 return <p className={NOTE} role="note" data-payroll-deduction-note="problem">{t(saved.problem==='archived'?'problemArchived':'problemAmount',{item:itemName(saved)})}</p>;
}
/** Which items are not in the list and why, and what "some companies only" means. */
function ItemNotes({kind,items,leftOut}:{kind:'minutes'|'absent';items:AttendanceDeductionChoice[];leftOut:string[]}){
 const t=useTranslations('attendancePayrollDeduction');
 return <>{items.some(item=>item.limited)&&<p className={HINT}>{t('limitedHint')}</p>}
  {leftOut.length>0&&<details className={HINT} data-payroll-deduction-left-out={kind}><summary className="cursor-pointer">{t('leftOut',{n:leftOut.length})}</summary>
   <p className="mt-1">{t(kind==='minutes'?'leftOutMinutes':'leftOutAbsent')}</p><ul className="mt-1 max-h-40 list-disc overflow-y-auto pl-5">{leftOut.map(name=><li key={name}>{name}</li>)}</ul></details>}</>;
}
