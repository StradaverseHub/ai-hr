import Link from 'next/link';
import {useLocale,useTranslations} from 'next-intl';
import type {RewardOffcycleDashboard} from '@/packs/rewards/service';
import {rewardSalaryDisplay} from '@/packs/rewards/dashboard-model';
import {rewardHomeDue,rewardHomeOffcycleSummary,rewardHomeShareBp,type RewardHomeOffcycleRequest,type RewardHomeTone} from '@/packs/rewards/home-model';
import {deskMoney} from '../[unitId]/desk/salary-increase-table';
import {DuePill,HomePill} from './pills';

export type RewardHomeOffcycleCompany={id:string;label:string;headcount:number|null;waiting:boolean};
type Props={value:RewardOffcycleDashboard;today:string;companies:RewardHomeOffcycleCompany[];company:string|null;period:'monthly'|'annual';
 waitingIds:readonly string[];query:Record<string,string>};

const OFFCYCLE_HREF='/rewards/offcycle';
const card='flex min-w-0 flex-col gap-4 rounded-xl border border-border bg-card p-5';
const link='mt-auto text-sm font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const href=(query:Record<string,string>,change:Record<string,string|null>)=>{
 const next=new URLSearchParams(query);for(const [key,value] of Object.entries(change)){if(value)next.set(key,value);else next.delete(key);}
 const text=next.toString();return text?`/rewards?${text}`:'/rewards';
};

/** v42 off-cycle Home (ocHome): company pills with people counts, Monthly / Annual, then the Off-cycle balance, Mid-year
 * and Ad hoc cards. Every amount is a database aggregate from rewardOffcycleDashboard (app.reward_offcycle_balances);
 * the page only adds the companies in view and formats them. Figures AIHR has no source for are left out
 * (docs/adr/2026-11-30-reward-desk-home.md). */
export function RewardHomeOffcycle({value,today,companies,company,period,waitingIds,query}:Props){
 const t=useTranslations('rewardHome'),o=useTranslations('rewardHome.offcycle'),locale=useLocale();
 const waiting=new Set(waitingIds);
 const pill=(key:string,label:string,on:boolean,count:string|null,dot:boolean)=><Link key={key} href={href(query,{co:key==='all'?null:key})} aria-current={on?'true':undefined}
  className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11 ${on?'border-primary bg-primary/10 font-semibold text-primary':'border-border bg-card hover:bg-muted'}`}>
  {label}{count&&<span className="text-xs text-muted-foreground">{count}</span>}
  {dot&&<><span aria-hidden="true" className="size-1.5 rounded-full bg-red-600 dark:bg-red-400"/><span className="sr-only">{t('offcycleWaiting')}</span></>}</Link>;
 const basis=<div role="group" aria-label={o('basis')} className="inline-flex rounded-lg border border-border bg-card p-0.5 text-xs">
  {(['monthly','annual'] as const).map(option=><Link key={option} href={href(query,{basis:option==='annual'?'annual':null})} aria-current={period===option?'true':undefined}
   className={`inline-flex min-h-8 items-center rounded-md px-2.5 font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11 ${period===option?'bg-primary text-primary-foreground':'text-muted-foreground hover:text-foreground'}`}>{o(option)}</Link>)}</div>;
 const head=<div className="space-y-3">
  {companies.length>0&&<nav aria-label={o('companies')} className="flex flex-wrap gap-2">
   {pill('all',o('allCompanies'),!company,null,false)}
   {companies.map(c=>pill(c.id,c.label,company===c.id,c.headcount===null?null:t('people',{count:c.headcount}),c.waiting))}
  </nav>}
  {basis}
 </div>;
 if(!value.cycle)return <div className="space-y-5">{head}<section className={card}><p role="status" className="text-sm">{o('notOpen')}</p><Link href={OFFCYCLE_HREF} className={link}>{o('open')}</Link></section></div>;

 const per=period==='annual'?o('perYear'):o('perMonth');
 const money=(cents:number)=>`${deskMoney(rewardSalaryDisplay(cents,period),locale)}${per}`;
 const sum=(pick:(b:RewardOffcycleDashboard['balances'][number])=>number)=>value.balances.reduce((n,b)=>n+pick(b),0);
 const frozen=sum(b=>b.frozenCents),used=sum(b=>b.heldCents+b.consumedCents),available=sum(b=>b.availableCents);
 const share=rewardHomeShareBp(used,frozen);
 const percent=(bp:number|null)=>bp===null?'—':new Intl.NumberFormat(locale,{style:'percent',minimumFractionDigits:1,maximumFractionDigits:1}).format(bp/10000);
 const requests:RewardHomeOffcycleRequest[]=value.requests.map(r=>({id:r.id,kind:r.kind,exception:r.exception,status:r.status,returned:r.returned,company:r.company,unit:r.unit,due:r.due,people:r.people}));
 const scopeLabel=company?companies.find(c=>c.id===company)?.label??'':`${o('allCompanies')} · ${t('companyCount',{count:value.balances.length})}`;

 const stage=(r:RewardHomeOffcycleRequest):{tone:RewardHomeTone;label:string}=>r.returned?{tone:'warn',label:o('stage.returned')}
  :r.status==='draft'?{tone:'mute',label:o(r.kind==='midyear'?'stage.preparing':'stage.draft')}
  :{tone:r.status==='ec'?'exc':r.status==='approved'?'ok':'info',label:t(`stage.${r.status as 'bg'}`)};
 const tile=(label:string,n:number,hot=false)=><div className={`rounded-lg px-3 py-2 ${hot&&n?'bg-red-50 dark:bg-red-500/10':'bg-muted/60'}`}>
  <div className="text-xs text-muted-foreground">{label}</div><div className={`text-base font-semibold tabular-nums ${hot&&n?'text-red-700 dark:text-red-300':''}`}>{n}</div></div>;
 const requestCard=(r:RewardHomeOffcycleRequest)=>{const s=stage(r),due=rewardHomeDue(r.due,today);return <li key={r.id}>
  <Link href={`/rewards/${r.id}`} className="flex items-start justify-between gap-3 rounded-lg border border-border p-3 text-sm hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
   <span className="min-w-0 space-y-1"><b className="block font-semibold">{r.kind==='midyear'?o('setTitle',{company:r.company,unit:r.unit}):`${r.company} · ${r.unit}`}</b>
    <span className="block text-xs text-muted-foreground">{[r.kind==='midyear'?null:o('kindAdhoc'),r.exception?o('budgetException'):null,r.people===null?null:o(r.kind==='midyear'?'recommendations':'peopleCount',{count:r.people})].filter(Boolean).join(' · ')}</span>
    <span className="flex flex-wrap gap-1.5">{waiting.has(r.id)&&<HomePill tone="block">{o('yourAction')}</HomePill>}{due&&r.status!=='approved'&&<DuePill due={due}/>}</span></span>
   <HomePill tone={s.tone}>{s.label}</HomePill></Link></li>;};
 const box=(kind:'midyear'|'adhoc')=>{
  const x=rewardHomeOffcycleSummary(requests,waiting,kind),next=rewardHomeDue(x.nextDue,today),mid=kind==='midyear';
  return <section aria-labelledby={`reward-home-${kind}`} className={card}>
   <h2 id={`reward-home-${kind}`} className="flex items-center gap-2 text-sm"><span aria-hidden="true" className={`size-2 rounded-full ${mid?'bg-primary':'bg-violet-600 dark:bg-violet-400'}`}/>
    <b className="font-semibold">{o(`${kind}.title`)}</b><span className="text-muted-foreground">· {o(`${kind}.subtitle`)}</span></h2>
   <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted-foreground">{o(mid?'setsEyebrow':'pendingEyebrow')}</p>
   <div className="grid grid-cols-2 gap-1.5">{tile(o('tiles.waiting'),x.waiting,true)}{tile(o('tiles.withBg'),x.withBg)}{tile(o('tiles.withGr'),x.withGr)}
    {mid?tile(o('tiles.preparingReturned'),x.draft):<>{tile(o('tiles.withCtroEc'),x.withCtroEc)}{tile(o('tiles.draftReturned'),x.draft)}</>}</div>
   <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground"><span>{o('nextDue')}</span>{next?<DuePill due={next} prefix={false}/>:<span aria-label={o('noNextDue')}>—</span>}</div>
   {x.open.length?<>{!mid&&<p className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted-foreground">{o('openCount',{count:x.open.length})}</p>}
    <ul className="space-y-2">{x.open.map(requestCard)}</ul></>
    :<p className="rounded-lg bg-muted/60 p-3 text-xs text-muted-foreground">{o(mid?'noSets':'noOpen')}</p>}
   <Link href={OFFCYCLE_HREF} className={link}>{o('open')}</Link>
  </section>;
 };
 return <div className="space-y-5">{head}
  <div className="grid items-stretch gap-4 lg:grid-cols-3">
   <section aria-labelledby="reward-home-balance" className={card}>
    <h2 id="reward-home-balance" className="text-sm font-semibold">{o('balance')}</h2>
    <div className="space-y-2 rounded-lg bg-muted/60 p-3 text-sm" data-testid="reward-home-offcycle-balance">
     <div className="flex flex-wrap items-start justify-between gap-2"><b className="font-semibold">{scopeLabel}</b>
      <HomePill tone="info">{o('committed',{share:percent(share)})}</HomePill></div>
     <div role="meter" aria-label={o('committedMeter')} aria-valuemin={0} aria-valuemax={10000} aria-valuenow={Math.min(10000,share??0)} className="h-1.5 overflow-hidden rounded-full bg-background">
      <div className="h-full rounded-full bg-foreground" style={{width:`${Math.min(100,(share??0)/100)}%`}}/></div>
     <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1">
      <dt>{o('budget',{cycle:value.cycle.name})}</dt><dd className="text-right tabular-nums">{money(frozen)}</dd>
      <dt>{o('utilisation')}</dt><dd className="text-right tabular-nums">{money(used)}</dd>
      <dt className="font-semibold">{o('available')}</dt><dd className="text-right font-semibold tabular-nums">{money(available)}</dd>
     </dl>
    </div>
    {!value.balances.length&&<p className="text-sm text-muted-foreground">{o('noBalance')}</p>}
    <p className="text-xs text-muted-foreground">{o('balanceHelp')}</p>
   </section>
   {box('midyear')}{box('adhoc')}
  </div>
 </div>;
}
