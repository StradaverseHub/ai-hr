import Link from 'next/link';
import {getLocale,getTranslations} from 'next-intl/server';
import {requireModule} from '@/lib/authz';
import {scopedSession} from '@/lib/scope';
import {PageHeader,Card} from '@/components/ui';
import {todayInKualaLumpur} from '@/lib/hr-date';
import {rewardDataCentre,rewardDataChanges,rewardDataSetsYear} from '@/packs/rewards/data-check';
import {rewardMatricesView} from '@/packs/rewards/libraries';
import {rewardHistoryUploadCompanies,latestRewardPersonHistoryImport,previewRewardDataCorrection,RewardError,rewardYerBranchView,type RewardYerFilter} from '@/packs/rewards/service';
import {DataChangesView} from './data-changes-view';
import {DataCheckView} from './data-check-view';
import {DataSetsView,DataSetsYearPicker} from './data-sets-view';
import {NoReviewCheck} from './no-review-check';
import {DataSyncStatus} from './data-sync-status';
import {YerBranchCard} from './yer-branch-card';
import {ErCasesView} from './er-cases-view';
import {rewardErCaseAccess,rewardErCases} from '@/packs/rewards/er-cases';
import {dataCentreHref,type DataCentreSearch} from './href';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** a40dcebd: the YER Branch section's filters and keyset page from the address (anything malformed is ignored). */
function yerFilter(sp:DataCentreSearch):RewardYerFilter{
 let after:RewardYerFilter['after']=null;
 try{const v=sp.ya?JSON.parse(sp.ya):null;if(Array.isArray(v)&&v.length===4&&v.every(x=>typeof x==='string'&&x.length<=400))after=v as [string,string,string,string];}catch{after=null;}
 return{company:sp.yc&&UUID.test(sp.yc)?sp.yc:null,branch:sp.yb&&UUID.test(sp.yb)?sp.yb:null,segment:sp.ys==='Sales'||sp.ys==='Non-sales'||sp.ys==='Non-exec'?sp.ys:null,
  missing:sp.ym==='1',q:(sp.yq??'').slice(0,100)||undefined,after};
}

/** Boards e19d105a, 112d05a0 and 5cbc73b6 — Reward Desk › Configuration › Data Centre, as v42 (`datacentre()` with the
 * Data sets and Data check tabs). Group Rewards (whole group) sees both tabs and is the only one who refreshes,
 * certifies, decides PIP / ER cases and maintains the salary structure; a PBP sees the Data check of their own
 * companies without the confidential rows. Nobody sees a pay figure on the Data check. The Data check is one statement
 * for the whole cycle (app.reward_data_check, migration 7970).
 * Board 88e26a6f: the Employee and Company data boxes and the manual cycle refresh are gone from Data sets (employee data
 * syncs nightly, packs/rewards/data-sync-job.ts; company data is read live); one status line under the title, read in the
 * Data check's own statement, says how fresh the reward year's data is.
 * Board 182c7136: a What changed tab for Group Rewards (whole group) lists what the nightly sync, the 31 December final
 * data and each late "Refresh 31 Dec data" changed, by company or by person; after the final data the same tab previews
 * and applies one review's late refresh with a reason.
 * Board 5932fc04 rev 2: Data sets no longer depends on a running annual review. Its own year-scoped read (same statement,
 * app.reward_data_sets, migration 9070) admits the people who maintain the salary structure, with a year selector (this
 * year and the 2 previous years); with no live annual review the Data check says so and links to Review Plans. */
export default async function DataCentrePage({searchParams}:{searchParams:Promise<DataCentreSearch>}){
 await requireModule('rewards');const {s}=await scopedSession(),sp=await searchParams,t=await getTranslations('rewardDataCentre');
 // The year selector's `year` is the Data sets reward year; on the IR / ER cases tab the same key filters the cases.
 const {check:data,sets}=await rewardDataCentre(s,{cycleId:sp.cycle,businessUnitId:sp.bu,companyId:sp.company,filter:sp.filter,q:sp.q,page:Number(sp.page??0),
  year:sp.tab==='cases'?null:rewardDataSetsYear(sp.year)});
 // 5932fc04: IR / ER cases (Group Rewards, HR Admin, the Group ER contact). The Data check read says whether the viewer
 // may open it; a Group ER contact, who has no Data check, is asked once and sees only this tab.
 const caseOnly=!data&&!sets&&await rewardErCaseAccess(s),cases=!!data?.erCases||!!sets?.erCases||caseOnly;
 if(caseOnly||(cases&&sp.tab==='cases')){
  const locale=await getLocale(),tag=locale==='en'?'en-GB':locale,today=todayInKualaLumpur();
  const year=/^\d{4}$/.test(sp.year??'')?Number(sp.year):null,page=Math.max(1,Number(sp.page??1)||1);
  const list=await rewardErCases(s,{year,status:sp.status==='active'||sp.status==='closed'?sp.status:'all',companyId:/^[0-9a-f-]{36}$/i.test(sp.company??'')?sp.company:null,
   businessUnitId:/^[0-9a-f-]{36}$/i.test(sp.bu??'')?sp.bu:null,query:(sp.q??'').slice(0,120),page});
  const caseTab=(key:'up'|'check'|'changes'|'cases',label:string)=><Link role="tab" aria-selected={key==='cases'} href={dataCentreHref({},{tab:key})}
   className={`inline-flex items-center gap-2 rounded-md px-4 py-2 text-[15px] font-semibold ${key==='cases'?'bg-primary text-primary-foreground':'text-foreground hover:bg-muted'}`}>{label}</Link>;
  return<div className="space-y-5">
   <PageHeader title={t('title')} description={caseOnly?t('erCases.description'):undefined}/>
   <div role="tablist" aria-label={t('title')} className="inline-flex gap-1 rounded-lg border border-border bg-card p-1">
    {sets&&caseTab('up',t('tabs.sets'))}{(data||sets)&&caseTab('check',t('tabs.check'))}{data?.canAct&&caseTab('changes',t('tabs.changes'))}{caseTab('cases',t('tabs.cases'))}</div>
   {list.value?<ErCasesView list={list.value} sp={sp} tag={tag} today={today}/>:<Card className="p-5 text-sm">{t('noAccess')}</Card>}
  </div>;
 }
 if(!data&&!sets)return<div className="space-y-3"><PageHeader title={t('title')}/><Card className="space-y-2 p-5"><h2 className="font-semibold">{t('noAccess')}</h2><p className="text-sm text-muted-foreground">{t('noAccessHelp')}</p></Card></div>;
 const locale=await getLocale(),tag=locale==='en'?'en-GB':locale;
 const cycle=data?.cycles.find(c=>c.id===data.cycleId)??null;
 // 5932fc04 rev 2: Data sets follows its own read (no review needed); What changed still needs the Data check's cycle.
 const tab=data?.canAct&&sp.tab==='changes'?'changes':sets&&sp.tab!=='check'?'up':'check';
 const blockers=data?(data.certification?.blockers??data.tiles.blockers):0;
 const tabLink=(key:'up'|'check'|'changes',label:string,extra?:string)=><Link role="tab" aria-selected={tab===key} href={dataCentreHref(sp,{tab:key,page:null,decide:null,panel:null})}
  className={`inline-flex items-center gap-2 rounded-md px-4 py-2 text-[15px] font-semibold ${tab===key?'bg-primary text-primary-foreground':'text-foreground hover:bg-muted'}`}>{label}{extra&&<span className={`text-sm ${tab===key?'':'text-muted-foreground'}`}>{extra}</span>}</Link>;
 const year=tab==='up'&&sets?sets.year:cycle?.year??sets?.year??Number(todayInKualaLumpur().slice(0,4));
 let body;
 if(tab==='up'){
  const [structure,history,yer]=await Promise.all([rewardMatricesView(s,year).catch(()=>null),
   sp.panel==='history'?Promise.all([rewardHistoryUploadCompanies(s),latestRewardPersonHistoryImport(s)]):Promise.resolve(null),
   // a40dcebd: the YER Branch section (maintainers edit; shown when the year has branch-factor reviews).
   rewardYerBranchView(s,year,yerFilter(sp)).catch(()=>null)]);
  body=<div className="space-y-4"><DataSetsView sets={sets!} sp={sp} year={year} structure={structure} history={history?{companies:history[0],progress:history[1]}:null}/>
   {yer&&(yer.total>0||yer.branches.length>0)&&<YerBranchCard view={yer} sp={sp} year={year} tag={tag} tab="up"/>}</div>;
 }
 else if(!data){
  // 5932fc04 rev 2: no live annual review the viewer may see. The Data check says so (the Data sets read admitted them).
  body=<NoReviewCheck year={sets!.year} canCreate={sets!.canAct}/>;
 }
 else if(tab==='check'){
  // a40dcebd: a PBP (no Data sets tab) reads the YER Branch of their own seated reviews below the Data check, read only.
  // One more statement for them only; Group Rewards' Data check read is unchanged.
  const yer=data.canAct?null:await rewardYerBranchView(s,year,yerFilter(sp)).catch(()=>null);
  body=<div className="space-y-4"><DataCheckView data={data} sp={sp} today={todayInKualaLumpur()} tag={tag}/>
   {yer&&!yer.canManage&&yer.total>0&&<YerBranchCard view={yer} sp={sp} year={year} tag={tag} tab="check"/>}</div>;
 }
 else{
  const canCorrect=!!data.sync?.canCorrect,unit=sp.panel==='correct'&&canCorrect&&data.companies.some(c=>c.unitId===sp.unit)?sp.unit!:null;
  const [changes,correction]=await Promise.all([data.cycleId?rewardDataChanges(s,{cycleId:data.cycleId,by:sp.by,outcome:sp.outcome,run:sp.run,after:sp.after}):null,
   unit?previewRewardDataCorrection(s,unit).then(preview=>({preview,error:null}),(error:unknown)=>{
    if(!(error instanceof RewardError))console.error('Data Centre correction preview failed',error);
    return {preview:null,error:error instanceof RewardError?error.message:t('errors.failed')};}):null]);
  body=<DataChangesView changes={changes} sp={sp} tag={tag} companies={data.companies} canCorrect={canCorrect} correction={correction}/>;
 }
 return<div className="space-y-5">
  <div className="space-y-1"><PageHeader title={t('title')}/>
   {data&&<DataSyncStatus sync={data.sync??null} year={cycle?.year??year} tag={tag} sp={sp} showCompanies={tab==='check'}/>}</div>
  <div className="flex flex-wrap items-center justify-between gap-3">
   <div role="tablist" aria-label={t('title')} className="inline-flex gap-1 rounded-lg border border-border bg-card p-1">
    {sets&&tabLink('up',t('tabs.sets'))}
    {tabLink('check',t('tabs.check'),blockers?t('tabs.blockers',{count:blockers}):undefined)}
    {data?.canAct&&tabLink('changes',t('tabs.changes'))}
    {cases&&<Link role="tab" aria-selected={false} href={dataCentreHref({},{tab:'cases'})} className="inline-flex items-center gap-2 rounded-md px-4 py-2 text-[15px] font-semibold text-foreground hover:bg-muted">{t('tabs.cases')}</Link>}
   </div>
   {tab==='up'&&sets?<DataSetsYearPicker sets={sets}/>:data&&data.cycles.length>1&&<form action="/admin/rewards/data-centre" className="flex items-center gap-2 text-sm">
    <input type="hidden" name="tab" value={tab}/>
    <label htmlFor="dc-cycle" className="text-muted-foreground">{t('cycle')}</label>
    <select id="dc-cycle" name="cycle" defaultValue={data.cycleId??''} className="rounded-md border border-border bg-background px-2 py-1">
     {data.cycles.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select>
    <button type="submit" className="rounded-md border border-border px-2 py-1 font-semibold">{t('show')}</button>
   </form>}
  </div>
  {body}
 </div>;
}
