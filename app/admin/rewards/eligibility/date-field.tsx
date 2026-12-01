'use client';
/** Board 08405a0f — one date on Eligibility & dates that saves when it changes (v42 sysIn date: data-chg "sysd|…").
 * The save waits until the typed date is complete; the server checks it with every other date before anything is saved. */
import {useRef} from 'react';
import {useFormStatus} from 'react-dom';
import {ActionNavigateForm} from '@/components/action-navigate-form';
import {inputCls} from '@/components/ui';
import {saveEligibilityDateAction} from './actions';

export function DateField({fields,field,value,label,invalid,changed}:{fields:Record<string,string>;field:string;value:string;label:string;invalid?:boolean;changed?:boolean}){
 return<ActionNavigateForm action={saveEligibilityDateAction} className="inline-flex">
  {Object.entries(fields).map(([k,v])=><input key={k} type="hidden" name={k} value={v}/>)}
  <input type="hidden" name="field" value={field}/>
  <DateInput value={value} label={label} invalid={invalid} changed={changed} id={`ed-${field.replace('.','-')}`}/>
 </ActionNavigateForm>;
}
function DateInput({value,label,invalid,changed,id}:{value:string;label:string;invalid?:boolean;changed?:boolean;id:string}){
 const {pending}=useFormStatus(),timer=useRef<ReturnType<typeof setTimeout>|null>(null);
 return<input id={id} type="date" name="value" defaultValue={value} key={value} aria-label={label} aria-invalid={invalid||undefined} disabled={pending}
  onChange={e=>{
   const input=e.currentTarget,v=input.value;
   if(timer.current)clearTimeout(timer.current);
   if(v===value||!(/^\d{4}-\d{2}-\d{2}$/.test(v)&&v>='2000-01-01'))return;
   timer.current=setTimeout(()=>input.form?.requestSubmit(),600);
  }}
  className={`${inputCls} h-9 w-[160px] tabular-nums ${invalid?'border-destructive ring-1 ring-destructive':''} ${changed?'bg-amber-50 dark:bg-amber-950/40':''}`}/>;
}
