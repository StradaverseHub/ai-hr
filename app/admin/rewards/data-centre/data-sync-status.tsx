import Link from 'next/link';
import {getTranslations} from 'next-intl/server';
import {HR_LOCAL_TZ} from '@/lib/hr-date';
import {rewardDataSyncLine,type RewardDataSyncStatus} from '@/packs/rewards/data-sync-model';
import {dataCentreHref,type DataCentreSearch} from './href';

const DOT={ok:'bg-emerald-500',info:'bg-sky-500',warn:'bg-amber-500',block:'bg-destructive',mute:'bg-muted-foreground/50'} as const;
const TEXT={ok:'text-foreground',info:'text-foreground',warn:'text-amber-800 dark:text-amber-300',block:'text-destructive',mute:'text-muted-foreground'} as const;

/** Board 88e26a6f — the one read-only status line under the Data Centre title (both tabs, Group Rewards and PBP):
 * the reward year's data date, provisional or final, and the last nightly sync (or its failure and next retry).
 * Times in Kuala Lumpur. On the Data check, the companies the last sync could not update are listed with the reason
 * (whole-group Group Rewards only; the read returns no names to anyone else). Nothing here edits data. After the final
 * data, whole-group Group Rewards gets the "Refresh 31 Dec data" link (board 182c7136, What changed tab). */
export async function DataSyncStatus({sync,year,tag,sp,showCompanies}:{sync:RewardDataSyncStatus|null;year:number;tag:string;sp:DataCentreSearch;showCompanies:boolean}){
 const t=await getTranslations('rewardDataCentre.sync');
 const at=(iso:string|null)=>iso?new Intl.DateTimeFormat(tag,{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',hour12:false,timeZone:HR_LOCAL_TZ}).format(new Date(iso)):'';
 const day=(d:string)=>new Intl.DateTimeFormat(tag,{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(`${d.slice(0,10)}T00:00:00Z`));
 const time=(iso:string)=>new Intl.DateTimeFormat(tag,{hour:'2-digit',minute:'2-digit',hour12:false,timeZone:HR_LOCAL_TZ}).format(new Date(iso));
 const line=rewardDataSyncLine(sync);
 const asAt=t('asAt',{year:String(year)});
 let text:string;
 switch(line.kind){
  case 'legacy':text=t('legacy',{year:String(year)});break;
  case 'final':text=`${asAt} · ${t('final')} · ${t('taken',{at:at(line.takenAt)})}`;break;
  case 'failed':text=t('failed',{at:at(line.failedAt),retry:time(line.retryAt)});break;
  case 'stillFailing':text=t('stillFailing');break;
  case 'running':text=`${asAt} · ${t('provisional')} · ${t('running')}`;break;
  case 'partial':text=`${asAt} · ${t('provisional')} · ${t('lastSynced',{at:at(line.lastSynced)})}`;break;
  case 'synced':text=`${asAt} · ${t('provisional')} · ${t('lastSynced',{at:at(line.lastSynced)})}`;break;
  default:text=`${asAt} · ${t('provisional')} · ${t('none')}`;
 }
 const notSynced=sync?.lastSynced?.notSynced??[];
 return<div className="space-y-2">
  <p role="status" data-sync-state={line.kind} className={`flex flex-wrap items-center gap-2 text-sm ${TEXT[line.tone]}`}>
   <span aria-hidden className={`inline-block size-2 rounded-full ${DOT[line.tone]}`}/>
   <span>{text}</span>
   {line.kind==='partial'&&<Link href={dataCentreHref(sp,{tab:'check',page:null,panel:null},'#dc-not-synced')} className="font-semibold underline">{t('partial',{count:line.companies})}</Link>}
   {sync?.canCorrect&&<Link href={dataCentreHref(sp,{tab:'changes',page:null,panel:'correct',decide:null},'#dc-correct')} className="font-semibold underline" data-testid="dc-correct-link">{t('correct')}</Link>}
   {(line.kind==='failed'||line.kind==='stillFailing')&&line.using&&<span className="text-muted-foreground">{t('using',{date:day(line.using)})}</span>}
  </p>
  {line.kind!=='final'&&line.kind!=='legacy'&&<p className="text-xs text-muted-foreground">{t('provisionalHelp',{year:String(year)})}</p>}
  {showCompanies&&notSynced.length>0&&<section id="dc-not-synced" aria-label={t('notSyncedTitle')} className="rounded-lg border border-amber-500/40 bg-amber-500/5 px-4 py-3 text-sm">
   <b className="block">{t('notSyncedTitle')}</b>
   <ul className="mt-1 space-y-0.5">{notSynced.map(c=><li key={`${c.company}:${c.reason}`}>{c.company} — {t(`reasons.${c.reason==='structure_pending'||c.reason==='overlapping_assignment'||c.reason==='review_changed'?c.reason:'other'}`)}</li>)}</ul>
   <p className="mt-1 text-xs text-muted-foreground">{t('fixAtSource')}</p>
  </section>}
 </div>;
}
