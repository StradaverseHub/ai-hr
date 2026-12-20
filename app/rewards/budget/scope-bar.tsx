'use client';
import Link from 'next/link';
import {useId} from 'react';
import {useRouter} from 'next/navigation';

/** v42 frame head shared by Budget and Analytics (board efe64e48, stage 4): the Business unit picker (`bu`), the company
 * chips (`co`) with the visible headcount, and the "Showing" line. The server filters every figure by the same
 * parameters; this component only writes them to the URL. Labels arrive translated from the page. */
type Props={path:string;query:Record<string,string>;keys?:{unit:string;company:string};units:{id:string;label:string;companies:number}[];unit:string|null;
 companies:{id:string;label:string;people:number|null}[];company:string|null;showing:string;labels:{businessUnit:string;allBusinessUnits:string;allCompanies:string;companies:string;options:string[];people:(string|null)[]}};

const href=(path:string,query:Record<string,string>,change:Record<string,string|null>)=>{
 const next=new URLSearchParams(query);for(const [key,value] of Object.entries(change)){if(value)next.set(key,value);else next.delete(key);}
 const text=next.toString();return text?`${path}?${text}`:path;
};

export function RewardDeskScopeBar({path,query,keys={unit:'bu',company:'co'},units,unit,companies,company,showing,labels}:Props){
 const id=useId(),router=useRouter();
 const chip=(key:string,label:string,on:boolean,count:string|null)=><Link key={key} href={href(path,query,{[keys.company]:key==='all'?null:key})} aria-current={on?'true':undefined} prefetch={false}
  className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11 ${on?'border-primary bg-primary/10 font-semibold text-primary':'border-border bg-card hover:bg-muted'}`}>
  {label}{count&&<span className="text-xs text-muted-foreground">{count}</span>}</Link>;
 return <div className="space-y-3">
  {units.length>1&&<div className="space-y-2"><label htmlFor={id} className="block text-sm">{labels.businessUnit}</label>
   <select id={id} value={unit??''} onChange={event=>router.replace(href(path,query,{[keys.unit]:event.target.value||null,[keys.company]:null}),{scroll:false})}
    className="min-h-10 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
    <option value="">{labels.allBusinessUnits}</option>
    {units.map((u,i)=><option key={u.id} value={u.id}>{labels.options[i]}</option>)}
   </select></div>}
  {companies.length>0&&<nav aria-label={labels.companies} className="flex flex-wrap gap-2">
   {chip('all',labels.allCompanies,!company,null)}
   {companies.map((c,i)=>chip(c.id,c.label,company===c.id,labels.people[i]))}
  </nav>}
  <p className="text-sm text-muted-foreground" data-testid="reward-desk-showing">{showing}</p>
 </div>;
}
