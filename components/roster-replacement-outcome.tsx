'use client';
/** 274894d1 — what became of the replacement public holidays when a background roster job had saved its days. The job settles them with the
 *  dates that are right at that moment; employees who got another day than the confirmed list are named here. */
import Link from 'next/link';
import {useTranslations} from 'next-intl';
import {formatDmy} from '@/lib/date-display';
import {replacementListHref,type RosterReplacementResult} from '@/lib/roster-replacement';

export function RosterReplacementOutcome({result}:{result:RosterReplacementResult}){
 const t=useTranslations('roster.replacement'),day=(date:string|null)=>date?formatDmy(date):t('noDay');
 const open=result.review+result.differingTotal+result.later>0;
 return <section role="status" data-replacement-outcome className={`space-y-2 rounded-lg border px-4 py-2.5 text-sm ${open?'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/25 dark:bg-amber-500/10 dark:text-amber-300':'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/25 dark:bg-emerald-500/10 dark:text-emerald-300'}`}>
  <p>{t('result',{saved:result.saved,review:result.review})} <Link href={replacementListHref()} className="font-medium underline underline-offset-2">{t('openList')}</Link></p>
  {result.later>0&&<p>{t('later',{count:result.later})}</p>}
  {result.differingTotal>0&&<><p>{t('differing',{count:result.differingTotal})}</p>
   <ul className="max-h-60 list-disc space-y-1 overflow-y-auto pl-5">{result.differing.map((row,index)=><li key={`${row.code??row.name}|${row.holidayDate}|${index}`}>{t('differRow',{employee:row.code?`${row.name} (${row.code})`:row.name,holiday:formatDmy(row.holidayDate),saved:day(row.saved),confirmed:day(row.confirmed)})}</li>)}
    {result.differingTotal>result.differing.length&&<li className="list-none">{t('more',{count:result.differingTotal-result.differing.length})}</li>}</ul></>}
 </section>;
}
