'use client';
import {useId} from 'react';
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';

/** Board 182c7136 — the Reward year filter at the top of Home. The choice is the `year` URL parameter; the server reads
 * the picked year's reviews (it opens on the current year). The business unit and company picks belong to a year, so
 * they are cleared with it. */
export function RewardHomeYearPicker({years,value,query:current}:{years:number[];value:number;query:Record<string,string>}){
 const t=useTranslations('rewardHome'),id=useId(),router=useRouter();
 const pick=(next:string)=>{
  const query=new URLSearchParams(current);query.delete('co');query.delete('bu');query.set('year',next);
  router.replace(`/rewards?${query.toString()}`,{scroll:false});
 };
 return <div className="space-y-2"><label htmlFor={id} className="block text-sm">{t('rewardYear')}</label>
  <select id={id} value={String(value)} onChange={event=>pick(event.target.value)}
   className="min-h-10 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
   {years.map(year=><option key={year} value={year}>{year}</option>)}
  </select></div>;
}
