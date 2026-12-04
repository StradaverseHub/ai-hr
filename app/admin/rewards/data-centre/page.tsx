import Link from 'next/link';
import {getLocale,getTranslations} from 'next-intl/server';
import {requireModule} from '@/lib/authz';
import {scopedSession} from '@/lib/scope';
import {PageHeader,Card} from '@/components/ui';
import {todayInKualaLumpur} from '@/lib/hr-date';
import {rewardCycleDataCheck,rewardCycleRefreshView} from '@/packs/rewards/data-check';
import {rewardMatricesView} from '@/packs/rewards/libraries';
import {rewardHistoryUploadCompanies,latestRewardPersonHistoryImport} from '@/packs/rewards/service';
import {DataCheckView} from './data-check-view';
import {DataSetsView} from './data-sets-view';
import {ErCasesView} from './er-cases-view';
import {rewardErCaseAccess,rewardErCases} from '@/packs/rewards/er-cases';
import {dataCentreHref,type DataCentreSearch} from './href';

/** Boards e19d105a, 112d05a0 and 5cbc73b6 — Reward Desk › Configuration › Data Centre, as v42 (`datacentre()` with the
 * Data sets and Data check tabs). Group Rewards (whole group) sees both tabs and is the only one who refreshes,
 * certifies, decides PIP / ER cases and maintains the salary structure; a PBP sees the Data check of their own
 * companies without the confidential rows. Nobody sees a pay figure on the Data check. The Data check is one statement
 * for the whole cycle (app.reward_data_check, migration 7970). */
export default async function DataCentrePage({searchParams}:{searchParams:Promise<DataCentreSearch>}){
 await requireModule('rewards');const {s}=await scopedSession(),sp=await searchParams,t=await getTranslations('rewardDataCentre');
 const data=await rewardCycleDataCheck(s,{cycleId:sp.cycle,businessUnitId:sp.bu,companyId:sp.company,filter:sp.filter,q:sp.q,page:Number(sp.page??0)});
 // 5932fc04: IR / ER cases (Group Rewards, HR Admin, the Group ER contact). The Data check read says whether the viewer
 // may open it; a Group ER contact, who has no Data check, is asked once and sees only this tab.
 const caseOnly=!data&&await rewardErCaseAccess(s),cases=!!data?.erCases||caseOnly;
 if(caseOnly||(cases&&sp.tab==='cases')){
  const locale=await getLocale(),tag=locale==='en'?'en-GB':locale,today=todayInKualaLumpur();
  const year=/^\d{4}$/.test(sp.year??'')?Number(sp.year):null,page=Math.max(1,Number(sp.page??1)||1);
  const list=await rewardErCases(s,{year,status:sp.status==='active'||sp.status==='closed'?sp.status:'all',companyId:/^[0-9a-f-]{36}$/i.test(sp.company??'')?sp.company:null,
   businessUnitId:/^[0-9a-f-]{36}$/i.test(sp.bu??'')?sp.bu:null,query:(sp.q??'').slice(0,120),page});
  const caseTab=(key:'up'|'check'|'cases',label:string)=><Link role="tab" aria-selected={key==='cases'} href={dataCentreHref({},{tab:key})}
   className={`inline-flex items-center gap-2 rounded-md px-4 py-2 text-[15px] font-semibold ${key==='cases'?'bg-primary text-primary-foreground':'text-foreground hover:bg-muted'}`}>{label}</Link>;
  return<div className="space-y-5">
   <PageHeader title={t('title')} description={caseOnly?t('erCases.description'):t('description')}/>
   <div role="tablist" aria-label={t('title')} className="inline-flex gap-1 rounded-lg border border-border bg-card p-1">
    {data?.canAct&&caseTab('up',t('tabs.sets'))}{data&&caseTab('check',t('tabs.check'))}{caseTab('cases',t('tabs.cases'))}</div>
   {list.value?<ErCasesView list={list.value} sp={sp} tag={tag} today={today}/>:<Card className="p-5 text-sm">{t('noAccess')}</Card>}
  </div>;
 }
 if(!data)return<div className="space-y-3"><PageHeader title={t('title')}/><Card className="space-y-2 p-5"><h2 className="font-semibold">{t('noAccess')}</h2><p className="text-sm text-muted-foreground">{t('noAccessHelp')}</p></Card></div>;
 const locale=await getLocale(),tag=locale==='en'?'en-GB':locale;
 const cycle=data.cycles.find(c=>c.id===data.cycleId)??null;
 const tab=data.canAct&&sp.tab!=='check'?'up':'check';
 const blockers=data.certification?.blockers??data.tiles.blockers;
 const tabLink=(key:'up'|'check',label:string,extra?:string)=><Link role="tab" aria-selected={tab===key} href={dataCentreHref(sp,{tab:key,page:null,decide:null,panel:null})}
  className={`inline-flex items-center gap-2 rounded-md px-4 py-2 text-[15px] font-semibold ${tab===key?'bg-primary text-primary-foreground':'text-foreground hover:bg-muted'}`}>{label}{extra&&<span className={`text-sm ${tab===key?'':'text-muted-foreground'}`}>{extra}</span>}</Link>;
 let body;
 if(tab==='check')body=<DataCheckView data={data} sp={sp} today={todayInKualaLumpur()} tag={tag}/>;
 else{
  const year=cycle?.year??Number(todayInKualaLumpur().slice(0,4));
  const [refresh,structure,history]=await Promise.all([rewardCycleRefreshView(s,data.cycleId),rewardMatricesView(s,year).catch(()=>null),
   sp.panel==='history'?Promise.all([rewardHistoryUploadCompanies(s),latestRewardPersonHistoryImport(s)]):Promise.resolve(null)]);
  body=<DataSetsView data={data} sp={sp} year={year} refresh={refresh} structure={structure} history={history?{companies:history[0],progress:history[1]}:null} tag={tag}/>;
 }
 return<div className="space-y-5">
  <PageHeader title={t('title')} description={t('description')}/>
  <div className="flex flex-wrap items-center justify-between gap-3">
   <div role="tablist" aria-label={t('title')} className="inline-flex gap-1 rounded-lg border border-border bg-card p-1">
    {data.canAct&&tabLink('up',t('tabs.sets'))}
    {tabLink('check',t('tabs.check'),blockers?t('tabs.blockers',{count:blockers}):undefined)}
    {cases&&<Link role="tab" aria-selected={false} href={dataCentreHref({},{tab:'cases'})} className="inline-flex items-center gap-2 rounded-md px-4 py-2 text-[15px] font-semibold text-foreground hover:bg-muted">{t('tabs.cases')}</Link>}
   </div>
   {data.cycles.length>1&&<form action="/admin/rewards/data-centre" className="flex items-center gap-2 text-sm">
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
