import Link from 'next/link';
import {scopedSession,getScopeIds} from '@/lib/scope';
import {requireModule} from '@/lib/authz';
import {rewardVisibleCompanies} from '@/packs/rewards/access-policy';
import {getRewardUnit,rewardOffcycleSettings,RewardError} from '@/packs/rewards/service';
import {rewardOffcycleDesk,type OffcycleDesk,type OffcycleDeskRequest} from '@/packs/rewards/offcycle-desk';
import {OffcycleYearForm} from './settings/year-form';
import {RequestRow,SectionTitle,offcycleHref,panel,useOffcycleFormat} from './parts';
import {OffcycleRequestSheet,OffcycleSetSheet,OffcycleRaiseSheet,OffcycleUnavailableSheet} from './sheets';
import {useTranslations} from 'next-intl';

type Search={co?:string;request?:string;entry?:string;set?:string;new?:string;edit?:string;company?:string};

/** Board 606b13aa / efe64e48 stage 3: Reward Desk › Off-Cycle, as v42 (offcycle(), ocSheetView, mySheetView). One
 * bounded set-based read (packs/rewards/offcycle-desk.ts); a sheet opens in place from the URL and reads only its own
 * request through the review owner (getRewardUnit). The off-cycle settings for Group Rewards (open the off-cycle year,
 * the mid-year window) moved here from /rewards/offcycle/settings. */
export default async function RewardOffcyclePage({searchParams}:{searchParams:Promise<Search>}){
 await requireModule('rewards');const {s}=await scopedSession(),sp=await searchParams;
 const companies=await rewardVisibleCompanies(s),allowedIds=companies.map(c=>c.id),scopeIds=companies.some(c=>c.wholeGroup)?allowedIds:await getScopeIds(allowedIds);
 const desk=await rewardOffcycleDesk(s,scopeIds);
 // Board ab2ec873: the Off-Cycle row in Access closes the page, as it hides the menu line.
 if(!desk.allowed)return <OffcycleNoAccess/>;
 const co=sp.co&&desk.balances.some(b=>b.companyId===sp.co)?sp.co:null;
 const settings=desk.canConfigure?await rewardOffcycleSettings(s).catch(e=>{if(e instanceof RewardError)return null;throw e;}):null;
 const close=offcycleHref(co);
 let sheet=null;
 const sheetId=sp.request??sp.set??sp.edit;
 if(sheetId){
  const view=await getRewardUnit(s,sheetId).catch(e=>{if(e instanceof RewardError)return null;throw e;});
  sheet=!view||view.unit.kind==='annual'?<OffcycleUnavailableSheet closeHref={close}/>
   :sp.set?<OffcycleSetSheet view={view} desk={desk} closeHref={close} co={co}/>
   :<OffcycleRequestSheet view={view} desk={desk} entryId={sp.entry??null} closeHref={close} co={co} edit={!!sp.edit}/>;
 }else if(sp.new==='adhoc'||sp.new==='midyear')sheet=<OffcycleRaiseSheet desk={desk} kind={sp.new} co={co} company={sp.company??co} closeHref={close}/>;
 return <>
  <OffcycleList desk={desk} co={co} settings={settings}/>
  {sheet}
 </>;
}

function OffcycleNoAccess(){
 const t=useTranslations('rewardDeskOffcycle');
 return <div className="space-y-3"><h1 className="text-2xl font-semibold">{t('title')}</h1><p role="status">{t('noAccess')}</p>
  <p className="text-sm text-muted-foreground">{t('noAccessHelp')}</p></div>;
}

function OffcycleList({desk,co,settings}:{desk:OffcycleDesk;co:string|null;settings:Awaited<ReturnType<typeof rewardOffcycleSettings>>|null}){
 const t=useTranslations('rewardDeskOffcycle'),f=useOffcycleFormat();
 const inView=<T extends {companyId:string}>(rows:T[])=>co?rows.filter(r=>r.companyId===co):rows;
 const balances=inView(desk.balances),requests=inView(desk.requests);
 const adhoc=requests.filter(r=>r.kind==='adhoc'),sets=requests.filter(r=>r.kind==='midyear');
 const waiting=requests.filter(r=>r.waiting);
 const canRaise=desk.raiseCompanies.length>0&&desk.raiseRoles.some(r=>r==='bu'||r==='bg');
 const canAddMidyear=desk.raiseRoles.includes('bu')&&desk.ownCompanies.length>0;
 const total={frozen:balances.reduce((n,b)=>n+b.frozenCents,0),held:balances.reduce((n,b)=>n+b.heldCents+b.consumedCents,0),available:balances.reduce((n,b)=>n+b.availableCents,0)};
 const requestHref=(r:OffcycleDeskRequest)=>offcycleHref(co,r.kind==='midyear'?{set:r.id}:{request:r.id});
 const groups=[...new Map(adhoc.map(r=>[r.businessUnitId,r.businessUnit])).entries()].sort((a,b)=>a[1].localeCompare(b[1]));
 const setCompanies=new Set(sets.map(r=>r.companyId));
 const notStarted=desk.ownCompanies.filter(id=>!setCompanies.has(id)&&(!co||id===co)).map(id=>desk.balances.find(b=>b.companyId===id)).filter(b=>!!b);
 const multi=new Set(requests.map(r=>r.companyId)).size>1||balances.length>1;
 const chip=(id:string|null,label:string)=><Link key={id??'all'} href={offcycleHref(id)} aria-current={co===id?'true':undefined} prefetch={false}
  className={`inline-flex min-h-9 items-center rounded-full border px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11 ${co===id?'border-primary bg-primary/10 font-semibold text-primary':'border-border bg-card hover:bg-muted'}`}>{label}</Link>;
 const yearForm=settings&&(()=>{const rows=settings.filter(c=>c.cycleId===desk.cycle?.id||(!desk.cycle&&!c.revision)).slice(0,2);return rows.length?<section className={`${panel} space-y-3 p-4`} data-testid="offcycle-settings">
  <h2 className="font-semibold">{t(desk.cycle?'settings.windowTitle':'settings.openTitle')}</h2><p className="text-sm text-muted-foreground">{t('settings.help')}</p>
  {rows.map(c=><div key={c.cycleId} className="space-y-2 border-t border-border pt-3"><p className="text-sm font-medium">{c.name} · {c.revision?t('settings.openSince',{date:f.long(c.openedAt!.slice(0,10))}):t('settings.readiness',{posted:c.readiness.posted,open:c.readiness.open})}</p>
   <OffcycleYearForm cycleId={c.cycleId} revision={c.revision} canOpen={c.canOpen} midyearFrom={c.midyearFrom} midyearTo={c.midyearTo}/></div>)}</section>:null;})();
 return <div className="w-full space-y-5">
  <div className="flex flex-wrap items-start justify-between gap-3">
   <div className="space-y-1"><h1 className="text-2xl font-semibold tracking-tight">{t('title')}</h1>
    <p className="text-sm text-muted-foreground">{t('subtitle',{year:desk.cycle?.budgetYear??Number(desk.today.slice(0,4))})}</p></div>
   {desk.cycle&&canRaise&&<div className="flex flex-wrap gap-2">
    {canAddMidyear&&<Link href={offcycleHref(co,{new:'midyear'})} scroll={false} className="inline-flex min-h-10 items-center rounded-md border border-border bg-card px-4 text-sm font-medium hover:bg-muted">{t('addMidyear')}</Link>}
    <Link href={offcycleHref(co,{new:'adhoc'})} scroll={false} className="inline-flex min-h-10 items-center rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90">{t('newAdhoc')}</Link></div>}
  </div>
  {desk.balances.length>1&&<nav aria-label={t('companies')} className="flex flex-wrap gap-2">{chip(null,t('allCompanies'))}{desk.balances.map(b=>chip(b.companyId,b.company))}</nav>}
  {desk.cycle?<p className="text-sm text-muted-foreground" data-testid="offcycle-showing">{[t('showing',{count:balances.length,cycle:desk.cycle.name}),
   desk.window?.from&&desk.window.to?t('window',{from:f.long(desk.window.from),to:f.long(desk.window.to)}):t('noWindow')].join(' · ')}</p>
   :<p role="status" className="rounded-xl border border-border bg-card p-4 text-sm">{t('notOpen')}</p>}
  {desk.cycle&&desk.blackout&&<p role="status" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-500/40 dark:bg-amber-500/10">{t('blackout')}</p>}
  {yearForm}
  {desk.cycle&&<div className="grid items-start gap-5 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
   <section className="space-y-2" aria-labelledby="oc-balance">
    <SectionTitle><span id="oc-balance">{t('balanceTitle',{year:desk.cycle.budgetYear})}</span></SectionTitle>
    <div className={`${panel} space-y-3 p-4`} data-testid="offcycle-balance">
     <div className="flex items-center justify-between gap-2"><b>{co||balances.length===1?balances[0]?.company:t('balanceAll',{count:balances.length})}</b>
      <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${total.available<0?'bg-red-100 text-red-700':'bg-primary/10 text-primary'}`}>{t('committed',{pct:f.share(total.held,total.frozen)})}</span></div>
     <div role="meter" aria-label={t('meter')} aria-valuemin={0} aria-valuemax={Math.max(total.frozen,1)} aria-valuenow={total.held} className="h-2 overflow-hidden rounded-full bg-muted">
      <div className="h-full bg-primary" style={{width:`${total.frozen>0?Math.min(100,total.held/total.frozen*100):0}%`}}/></div>
     <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 text-sm">
      <dt>{t('postYer',{year:desk.cycle.budgetYear})}</dt><dd className="text-right font-semibold tabular-nums">{f.money(total.frozen)}{t('perMonth')}</dd>
      <dt>{t('approvedInApproval')}</dt><dd className="text-right font-semibold tabular-nums">{f.money(total.held)}{t('perMonth')}</dd>
      <dt className="font-semibold">{t('balanceLeft')}</dt><dd className="text-right font-semibold tabular-nums">{f.money(total.available)}{t('perMonth')}</dd></dl>
     {!co&&balances.length>1&&<ul className="space-y-1 border-t border-border pt-3 text-sm">{balances.map(b=><li key={b.companyId} className="flex flex-wrap justify-between gap-x-3">
      <span><b>{b.company}</b> · {f.share(b.heldCents+b.consumedCents,b.frozenCents)}</span><span className="tabular-nums text-muted-foreground">{t('companyLeft',{left:f.money(b.availableCents),total:f.money(b.frozenCents)})}</span></li>)}</ul>}
     <p className="text-xs text-muted-foreground">{t('balanceHelp')}</p>
    </div>
   </section>
   <div className="min-w-0 space-y-5">
    <section className="space-y-2" aria-labelledby="oc-waiting"><SectionTitle><span id="oc-waiting">{t('waiting',{count:waiting.length})}</span></SectionTitle>
     {waiting.length?<ul className={`${panel} divide-y divide-border`}>{waiting.map(r=><RequestRow key={r.id} request={r} today={desk.today} href={requestHref(r)} showCompany={multi}/>)}</ul>
      :<p className="px-1 text-sm text-muted-foreground">{t('nothingWaiting')}</p>}</section>
    <section className="space-y-2" aria-labelledby="oc-sets"><SectionTitle aside={t('setsAside')}><span id="oc-sets">{t('sets')}</span></SectionTitle>
     {sets.length||notStarted.length?<ul className={`${panel} divide-y divide-border`}>
      {sets.map(r=><RequestRow key={r.id} request={r} today={desk.today} href={requestHref(r)} showCompany={false}/>)}
      {notStarted.map(b=><li key={b.companyId}><Link href={offcycleHref(co,{new:'midyear',company:b.companyId})} scroll={false} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-muted/60">
       <span><b>{t('setTitle',{company:b.company})}</b><small className="block text-xs text-muted-foreground">{t('setEmptyLine')}</small></span><span className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground">{t('notStarted')}</span></Link></li>)}
     </ul>:<p className="px-1 text-sm text-muted-foreground">{t('noSets')}</p>}</section>
    <section className="space-y-2" aria-labelledby="oc-adhoc"><SectionTitle><span id="oc-adhoc">{t('adhoc',{count:adhoc.length})}</span></SectionTitle>
     {adhoc.length?groups.map(([id,label])=>{const rows=adhoc.filter(r=>r.businessUnitId===id);return <div key={id} className={panel}>
      {groups.length>1||multi?<div className="flex justify-between bg-primary/5 px-4 py-2 text-xs font-semibold uppercase tracking-wider text-primary"><span>{label}</span><span className="normal-case tracking-normal text-muted-foreground">{t('companyCount',{count:new Set(rows.map(r=>r.companyId)).size})}</span></div>:null}
      <ul className="divide-y divide-border">{rows.map(r=><RequestRow key={r.id} request={r} today={desk.today} href={requestHref(r)} showCompany={multi}/>)}</ul></div>;})
      :<p className="px-1 text-sm text-muted-foreground">{t('noRequests')}</p>}</section>
   </div>
  </div>}
 </div>;
}
