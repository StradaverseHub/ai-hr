'use client';
import Link from 'next/link';
import {useState} from 'react';
import {useTranslations} from 'next-intl';
import type {RewardFlag} from '@/packs/rewards/model';
import {useFlagWording} from '../desk/flags-drawer';
import {flagSection} from '../desk/flag-text';
import {useReviewDesk} from '../desk/review-desk';
import {Drawer} from '@/components/ui/drawer';

const RANK:Record<RewardFlag['severity'],number>={block:0,exception:1,warning:2,review:3};
const CHIP:Record<RewardFlag['severity'],string>={
 block:'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300',
 exception:'bg-violet-100 text-violet-800 dark:bg-violet-500/15 dark:text-violet-300',
 warning:'bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-300',
 review:'bg-muted text-muted-foreground',
};
type Severity=RewardFlag['severity']|'all';

/** The flags as this viewer reads them: 112d05a0 — the Company CEO and BU CEO get no PIP / ER case lines (Group Rewards
 *  decides those with the PBP before the cycle opens); a case still open shows as one line without the person. */
function useTeamFlags(caseLinesHidden:boolean){
 const {flags}=useReviewDesk();
 const caseOpen=caseLinesHidden&&flags.some(f=>f.code==='ELIG-02');
 return [...flags.filter(f=>!(caseLinesHidden&&f.code==='ELIG-02')),...(caseOpen?[{severity:'block' as const,code:'ELIG-02',message:''}]:[])]
  .sort((a,b)=>RANK[a.severity]-RANK[b.severity]);
}

/** 251eb59b — the header's Flags (n) button; a red dot while anything blocks. Opens the Flags drawer. */
export function TeamFlagsButton({caseLinesHidden}:{caseLinesHidden:boolean}){
 const {setFlagsOpen}=useReviewDesk();
 const t=useTranslations('rewardTeamReview');
 const list=useTeamFlags(caseLinesHidden),blocks=list.filter(f=>f.severity==='block').length;
 return <button type="button" aria-haspopup="dialog" data-team-flags-button onClick={()=>setFlagsOpen(true)}
  className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-3 text-sm font-medium hover:bg-accent ${blocks?'border-red-300 text-red-700 dark:border-red-800 dark:text-red-300':'border-border'}`}>
  {blocks>0&&<span aria-hidden className="inline-block size-2 rounded-full bg-destructive"/>}{t('flags.title',{count:list.length})}</button>;
}

/**
 * 6cf6ad1c — v42's Flags list: blockers first, then items to review, each in plain language with where to fix it.
 * 251eb59b: opened as a side drawer from the header's Flags (n) button, so the form keeps the full page width.
 */
export function TeamFlagsPanel({personLinks,caseLinesHidden}:{personLinks:Readonly<Record<string,string>>;caseLinesHidden:boolean}){
 const {unitId,flagsOpen,setFlagsOpen}=useReviewDesk();
 const t=useTranslations('rewardTeamReview'),r=useTranslations('rewards'),d=useTranslations('rewards.desk');
 const wording=useFlagWording();
 const [severity,setSeverity]=useState<Severity>('all');
 const list=useTeamFlags(caseLinesHidden);
 const count=(s:RewardFlag['severity'])=>list.filter(f=>f.severity===s).length;
 const shown=list.filter(f=>severity==='all'||f.severity===severity);
 const blocks=count('block');
 const close=()=>setFlagsOpen(false);
 return <Drawer open={flagsOpen} onOpenChange={setFlagsOpen} title={t('flags.title',{count:list.length})} description={blocks?t('flags.helpBlocked'):t('flags.help')} closeLabel={d('person.close')} width="narrow">
  <div className="space-y-3" data-team-flags>
   <div className="flex flex-wrap gap-1.5">{(['block','exception','warning','review'] as const).filter(s=>count(s)).map(s=>
    <button key={s} type="button" aria-pressed={severity===s} onClick={()=>setSeverity(severity===s?'all':s)}
     className={`rounded-full px-2 py-0.5 text-xs font-semibold ${CHIP[s]} ${severity===s?'ring-2 ring-current':''}`}>{t(`flags.count.${s}`,{count:count(s)})}</button>)}</div>
   {!shown.length?<p className="text-sm text-emerald-800 dark:text-emerald-300">{t('flags.none')}</p>
   :<ul className="divide-y divide-border">{shown.map((flag,index)=>{
    const text=caseLinesHidden&&flag.code==='ELIG-02'?t('flags.caseWaiting'):flag.code==='ELIG-02'?t('flags.caseDecision'):wording(flag);
    const where=flag.entryId?null:flagSection(flag);
    const body=<><span className={`h-fit shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${CHIP[flag.severity]}`}>{r(`severity.${flag.severity}`)}</span>
     <span className="min-w-0 flex-1 text-sm leading-5">{text}<small className="mt-0.5 block text-xs text-muted-foreground">{where?t(`flags.area.${where}`):t('flags.area.person')} · {flag.code}</small></span></>;
    return <li key={`${flag.code}:${flag.entryId??''}:${index}`}>{flag.entryId
     ?<Link scroll={false} onClick={close} href={personLinks[flag.entryId]??`/rewards/${encodeURIComponent(unitId)}?person=${encodeURIComponent(flag.entryId)}`} className="flex gap-2 py-3 hover:bg-accent">{body}</Link>
     :<a onClick={close} href={where?`#${where==='people'?'people':where==='bonus'?'bonus':'salary-increase'}`:'#people'} className="flex gap-2 py-3 hover:bg-accent">{body}</a>}</li>;
   })}</ul>}
  </div>
 </Drawer>;
}
