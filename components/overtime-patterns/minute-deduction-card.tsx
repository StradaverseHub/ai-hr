'use client';
/** Board 67038202 — Step 3 "Calculation Rules", the box Overtime Minute Deduction. Off by default: nothing but the tick box shows and
 * the pattern keeps no key for it. What is typed stays on the page when the box is unticked, but is not posted. An incomplete
 * deduction is never saved: the page says which field is missing, and the service refuses it as well
 * (lib/overtime-pattern-calculation-rules.ts). */
import {useId} from 'react';
import {useTranslations} from 'next-intl';
import {inputCls} from '@/components/ui';
import {OVERTIME_MINUTE_DEDUCTION_MAX,overtimeDeductionMinutes,type OvertimeMinuteDeduction} from '@/lib/overtime-pattern-calculation-rules';

export type OvertimeDeductionForm={on:boolean;condition:OvertimeMinuteDeduction['condition'];minutes:string;upToMinutes:string;confirmed:boolean};
export type OvertimeDeductionField='minutes'|'upToMinutes'|'breakConfirmed';

export function overtimeDeductionForm(saved:OvertimeMinuteDeduction|undefined):OvertimeDeductionForm{
 return {on:Boolean(saved),condition:saved?.condition??'upTo',minutes:saved?String(saved.minutes):'',upToMinutes:saved?.condition==='upTo'?String(saved.upToMinutes):'',confirmed:saved?.breakConfirmed??false};
}
const typed=(text:string)=>/^\d{1,4}$/.test(text.trim())?overtimeDeductionMinutes(Number(text.trim())):null;
/** What the form would save: nothing while it is off, the complete setting, or the fields that are still missing. */
export function readOvertimeDeductionForm(form:OvertimeDeductionForm):{value?:OvertimeMinuteDeduction;missing:OvertimeDeductionField[]}{
 if(!form.on)return {missing:[]};
 const minutes=typed(form.minutes),upToMinutes=form.condition==='upTo'?typed(form.upToMinutes):0,missing:OvertimeDeductionField[]=[];
 if(minutes===null)missing.push('minutes');
 if(upToMinutes===null)missing.push('upToMinutes');
 if(!form.confirmed)missing.push('breakConfirmed');
 if(minutes===null||upToMinutes===null||!form.confirmed)return {missing};
 return {missing,value:form.condition==='upTo'?{condition:'upTo',minutes,upToMinutes,breakConfirmed:true}:{condition:'always',minutes,breakConfirmed:true}};
}

/** `missing`: the fields to mark, once a save was refused. */
export function OvertimeMinuteDeductionCard({value,onChange,missing,disabled}:{value:OvertimeDeductionForm;onChange:(next:OvertimeDeductionForm)=>void;missing:readonly OvertimeDeductionField[];disabled:boolean}){
 const t=useTranslations('overtimePatterns.calculationRules.deduction'),id=useId();
 const star=<><span aria-hidden="true"> *</span></>;
 const minutes=typed(value.minutes),limit=typed(value.upToMinutes);
 const number=(key:'minutes'|'upToMinutes',label:string)=>{const wrong=missing.includes(key);return <div className="min-w-0">
  <label htmlFor={id+key} className="text-sm font-medium">{label}{star}</label>
  <input id={id+key} className={inputCls} type="text" inputMode="numeric" autoComplete="off" maxLength={4} disabled={disabled} aria-required="true" aria-invalid={wrong||undefined} aria-describedby={id+key+'-help'}
   value={value[key]} onChange={event=>onChange({...value,[key]:event.target.value})}/>
  <p id={id+key+'-help'} className={`mt-1 text-xs ${wrong?'text-destructive':'text-muted-foreground'}`}>{wrong?t('numberError',{max:OVERTIME_MINUTE_DEDUCTION_MAX}):t('unit')}</p>
 </div>;};
 const choice=(condition:OvertimeDeductionForm['condition'])=><label className="flex items-start gap-2 text-sm">
  <input type="radio" name="overtimeDeductionCondition" className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-primary" value={condition} disabled={disabled} checked={value.condition===condition}
   aria-labelledby={id+condition} aria-describedby={id+condition+'-example'} onChange={()=>onChange({...value,condition})}/>
  <span className="min-w-0"><span id={id+condition} className="font-medium">{t(condition)}</span><span id={id+condition+'-example'} className="block text-xs text-muted-foreground">{t(`${condition}Example`)}</span></span>
 </label>;
 // Without a limit its field goes. Beside the minutes (not on a phone, where it stands below them) its room stays empty, so the box under it does not jump.
 const limited=value.condition==='upTo';
 const room=<div aria-hidden="true" className="invisible hidden min-w-0 sm:block"><span className="text-sm font-medium">{t('upToMinutes')}{star}</span><span className={inputCls}/><span className="mt-1 block text-xs">{t('unit')}</span></div>;
 const unconfirmed=missing.includes('breakConfirmed');
 return <section className="space-y-3 rounded-lg border border-border p-4" aria-label={t('title')} data-ot-minute-deduction={value.on?'on':'off'}>
  <h4 className="text-sm font-semibold">{t('title')}</h4>
  <label className="flex items-start gap-2 text-sm">
   <input type="checkbox" className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-primary" disabled={disabled} checked={value.on} aria-labelledby={id+'enable'} aria-describedby={id+'enable-help'} onChange={event=>onChange({...value,on:event.target.checked})}/>
   <span className="min-w-0"><span id={id+'enable'} className="font-medium">{t('enable')}</span><span id={id+'enable-help'} className="block text-xs text-muted-foreground">{t('enableHint')}</span></span>
  </label>
  {value.on?<div className="space-y-4 sm:pl-6">
   <fieldset className="space-y-2"><legend className="text-sm font-medium">{t('condition')}</legend><div className="grid gap-3 lg:grid-cols-2">{choice('upTo')}{choice('always')}</div></fieldset>
   <div>
    <div className="grid gap-3 sm:grid-cols-2 lg:max-w-2xl">{number('minutes',t('minutes'))}{limited?number('upToMinutes',t('upToMinutes')):room}</div>
    <p className={`mt-1 min-h-8 text-xs text-amber-800 sm:min-h-4 dark:text-amber-200 ${limited?'':'hidden sm:block'}`} aria-live="polite">{limited&&minutes!==null&&limit!==null&&minutes>=limit?t('nothingPaid',{limit}):''}</p>
   </div>
   <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 dark:border-amber-500/30 dark:bg-amber-500/10">
    <label className="flex items-start gap-2 text-sm">
     <input type="checkbox" className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-primary" disabled={disabled} checked={value.confirmed} aria-required="true" aria-invalid={unconfirmed||undefined} aria-labelledby={id+'confirm'}
      aria-describedby={id+'confirm-help'+(unconfirmed?` ${id}confirm-error`:'')} onChange={event=>onChange({...value,confirmed:event.target.checked})}/>
     <span className="min-w-0"><span id={id+'confirm'} className="font-semibold">{t('confirm')}{star}</span><span id={id+'confirm-help'} className="block text-xs text-muted-foreground">{t('confirmHint')}</span>
      {unconfirmed?<span id={id+'confirm-error'} className="block text-xs text-destructive">{t('confirmError')}</span>:null}</span>
    </label>
   </div>
  </div>:null}
 </section>;
}
