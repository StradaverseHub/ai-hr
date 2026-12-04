'use client';
import {useRouter} from 'next/navigation';
import {useTransition} from 'react';

/**
 * 251eb59b — the People filters (talent, performance, department, grade, location, cost centre) apply as soon as one is
 * picked: the address changes (other filters, the flag check and the sort are kept; the page and an open person reset)
 * and the server filters the whole review as before. No Apply button.
 */
export function TeamFilterSelects({path,keep,selects,allLabel}:{path:string;keep:Readonly<Record<string,string>>;
 selects:readonly {key:string;label:string;value:string;options:readonly {value:string;text:string}[]}[];allLabel:string}){
 const router=useRouter();
 const [pending,start]=useTransition();
 const go=(key:string,value:string)=>{
  const q=new URLSearchParams(keep);q.delete('page');q.delete('person');
  if(value)q.set(key,value);else q.delete(key);
  const text=q.toString();
  start(()=>router.replace(`${path}${text?`?${text}`:''}`,{scroll:false}));
 };
 return <>{selects.map(({key,label,value,options})=><label key={`${key}:${value}`} className="inline-flex items-center gap-2 rounded-md border border-border px-2 py-1 text-xs text-muted-foreground">{label}
  <select name={key} defaultValue={value} aria-busy={pending||undefined} onChange={event=>go(key,event.target.value)} className="max-w-48 bg-transparent text-sm font-medium text-foreground">
   <option value="">{allLabel}</option>{options.map(option=><option key={option.value} value={option.value}>{option.text}</option>)}</select></label>)}</>;
}
