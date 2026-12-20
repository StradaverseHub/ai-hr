'use client';
/** Board ae15b9d4 — the Organisation & route controls that save on change (v42 data-chg): the auto-saving select
 * (27025296: the seat pickers and PAT cells moved into the Companies grid, ./grid.tsx; 0015f666: the approval route
 * timeline became the cycle timeline, ./timeline.tsx). It submits an <ActionNavigateForm>; the server action re-checks
 * everything. */
import {ActionNavigateForm} from '@/components/action-navigate-form';
import {inputCls} from '@/components/ui';
import {setEcGradeAction} from './actions';

type Hidden=Record<string,string>;
const HiddenFields=({fields}:{fields:Hidden})=><>{Object.entries(fields).map(([k,v])=><input key={k} type="hidden" name={k} value={v}/>)}</>;

/** 27025296: a GET form's select that applies straight away (the Reward cycle picker; no Show button). */
export function SubmitOnChange({name,defaultValue,className,options,label}:{name:string;defaultValue:string;className?:string;options:{value:string;label:string}[];label?:string}){
 return<select name={name} defaultValue={defaultValue} aria-label={label} onChange={e=>e.currentTarget.form?.requestSubmit()} className={className}>
  {options.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}
 </select>;
}

/** A select that saves when changed (the Executive Chairman threshold grade). */
export function AutoSelect({fields,name,value,label,options}:{fields:Hidden;name:string;value:string;label:string;options:{value:string;label:string}[]}){
 return<ActionNavigateForm action={setEcGradeAction} className="shrink-0"><HiddenFields fields={fields}/>
  <select name={name} defaultValue={value} aria-label={label} onChange={e=>e.currentTarget.form?.requestSubmit()} className={`${inputCls} h-8 min-w-[130px]`}>
   {options.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}
  </select>
 </ActionNavigateForm>;
}
