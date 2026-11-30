'use client';
import Link from 'next/link';
import {useState} from 'react';
import {useTranslations} from 'next-intl';
import type {RewardFlag} from '@/packs/rewards/model';
import {useFlagWording} from '../desk/flags-drawer';
import {flagSection} from '../desk/flag-text';
import {useReviewDesk} from '../desk/review-desk';

const RANK:Record<RewardFlag['severity'],number>={block:0,exception:1,warning:2,review:3};
const CHIP:Record<RewardFlag['severity'],string>={
 block:'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300',
 exception:'bg-violet-100 text-violet-800 dark:bg-violet-500/15 dark:text-violet-300',
 warning:'bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-300',
 review:'bg-muted text-muted-foreground',
};
type Severity=RewardFlag['severity']|'all';

/**
 * 6cf6ad1c — v42's Flags panel on the right of the form: blockers first, then items to review, each in plain language
 * with where to fix it. 112d05a0: the Company CEO and BU CEO get no PIP / ER case lines (Group Rewards decides those with
 * the PBP before the cycle opens); a case still open shows as one line without the person.
 */
export function TeamFlagsPanel({personLinks,caseLinesHidden}:{personLinks:Readonly<Record<string,string>>;caseLinesHidden:boolean}){
 const {flags,unitId}=useReviewDesk();
 const t=useTranslations('rewardTeamReview'),r=useTranslations('rewards');
 const wording=useFlagWording();
 const [severity,setSeverity]=useState<Severity>('all');
 const [hidden,setHidden]=useState(false);
 const caseOpen=caseLinesHidden&&flags.some(f=>f.code==='ELIG-02');
 const list=[...flags.filter(f=>!(caseLinesHidden&&f.code==='ELIG-02')),...(caseOpen?[{severity:'block' as const,code:'ELIG-02',message:''}]:[])]
  .sort((a,b)=>RANK[a.severity]-RANK[b.severity]);
 const count=(s:RewardFlag['severity'])=>list.filter(f=>f.severity===s).length;
 const shown=list.filter(f=>severity==='all'||f.severity===severity);
 const blocks=count('block');
 if(hidden)return <button type="button" onClick={()=>setHidden(false)} className="w-full rounded-lg border border-border px-3 py-2 text-left text-sm font-medium hover:bg-accent">{t('flags.show',{count:list.length})}</button>;
 return <section aria-labelledby="team-flags-title" className={`overflow-hidden rounded-lg border ${blocks?'border-red-300 dark:border-red-800':'border-border'}`}>
  <div className={`space-y-2 px-4 py-3 ${blocks?'bg-red-50 dark:bg-red-950/40':'bg-muted/40'}`}>
   <div className="flex items-center justify-between gap-2"><h2 id="team-flags-title" className="text-base font-semibold">{t('flags.title',{count:list.length})}</h2>
    <button type="button" onClick={()=>setHidden(true)} className="text-sm font-medium text-primary hover:underline">{t('flags.hide')}</button></div>
   <p className="text-xs text-muted-foreground">{blocks?t('flags.helpBlocked'):t('flags.help')}</p>
   <div className="flex flex-wrap gap-1.5">{(['block','exception','warning','review'] as const).filter(s=>count(s)).map(s=>
    <button key={s} type="button" aria-pressed={severity===s} onClick={()=>setSeverity(severity===s?'all':s)}
     className={`rounded-full px-2 py-0.5 text-xs font-semibold ${CHIP[s]} ${severity===s?'ring-2 ring-current':''}`}>{t(`flags.count.${s}`,{count:count(s)})}</button>)}</div>
  </div>
  {!shown.length?<p className="px-4 py-3 text-sm text-emerald-800 dark:text-emerald-300">{t('flags.none')}</p>
  :<ul className="max-h-[70vh] divide-y divide-border overflow-y-auto">{shown.map((flag,index)=>{
   const text=caseLinesHidden&&flag.code==='ELIG-02'?t('flags.caseWaiting'):flag.code==='ELIG-02'?t('flags.caseDecision'):wording(flag);
   const where=flag.entryId?null:flagSection(flag);
   const body=<><span className={`h-fit shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${CHIP[flag.severity]}`}>{r(`severity.${flag.severity}`)}</span>
    <span className="min-w-0 flex-1 text-sm leading-5">{text}<small className="mt-0.5 block text-xs text-muted-foreground">{where?t(`flags.area.${where}`):t('flags.area.person')} · {flag.code}</small></span></>;
   return <li key={`${flag.code}:${flag.entryId??''}:${index}`}>{flag.entryId
    ?<Link scroll={false} href={personLinks[flag.entryId]??`/rewards/${encodeURIComponent(unitId)}?person=${encodeURIComponent(flag.entryId)}`} className="flex gap-2 px-4 py-3 hover:bg-accent">{body}</Link>
    :<a href={where?`#${where==='people'?'people':where==='bonus'?'bonus':'salary-increase'}`:'#people'} className="flex gap-2 px-4 py-3 hover:bg-accent">{body}</a>}</li>;
  })}</ul>}
 </section>;
}
