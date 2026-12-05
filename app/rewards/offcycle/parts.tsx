import Link from 'next/link';
import type {ReactNode} from 'react';
import {useLocale,useTranslations} from 'next-intl';
import {dateTimeFormatter} from '@/lib/date-time-formatter';
import type {RewardRole} from '@/packs/rewards/model';
import {OFFCYCLE_STATUS_TONE,offcycleRouteStrip,type OffcycleDeskStatus} from '@/packs/rewards/offcycle-desk-model';
import type {OffcycleDeskPerson,OffcycleDeskRequest} from '@/packs/rewards/offcycle-desk';
import {rewardHomeDue} from '@/packs/rewards/home-model';
import {deskMoney} from '../[unitId]/desk/salary-increase-table';
import {DuePill,HomePill} from '../home/pills';

/** Board 606b13aa: the v42 Off-Cycle building blocks (ocRow, ocType, ocPill, the route strip). Every amount arrives from
 * the service; these components only format it. */
export function useOffcycleFormat(){
 const locale=useLocale(),tag=locale==='en'?'en-GB':locale;
 const pct=new Intl.NumberFormat(tag,{style:'percent',minimumFractionDigits:1,maximumFractionDigits:1});
 return {
  money:(cents:number)=>deskMoney(cents,locale),
  pct:(bp:number)=>pct.format(bp/10000),
  share:(part:number,whole:number)=>pct.format(whole>0?part/whole:0),
  short:(iso:string)=>dateTimeFormatter(tag,{day:'numeric',month:'short',year:'2-digit',timeZone:'UTC'}).format(new Date(`${iso}T00:00:00Z`)),
  long:(iso:string)=>dateTimeFormatter(tag,{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(`${iso}T00:00:00Z`)),
  stamp:(value:string|Date)=>dateTimeFormatter(tag,{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'Asia/Kuala_Lumpur'}).format(new Date(value)),
 };
}
export const initials=(name:string)=>name.split(/\s+/).filter(Boolean).slice(0,2).map(part=>part[0]!.toUpperCase()).join('');
export function Avatar({name,large=false}:{name:string;large?:boolean}){
 return <span aria-hidden="true" className={`inline-flex shrink-0 items-center justify-center rounded-full bg-primary/10 font-semibold text-primary ${large?'size-12 text-base':'size-9 text-xs'}`}>{initials(name)}</span>;
}
export function StatusPill({status,bgReturn=false,set=false}:{status:OffcycleDeskStatus;bgReturn?:boolean;set?:boolean}){
 const t=useTranslations('rewardDeskOffcycle');
 return <HomePill tone={OFFCYCLE_STATUS_TONE[status]}>{status==='returned'&&bgReturn?t('status.returnedBg'):status==='draft'&&set?t('status.setDraft'):t(`status.${status}`)}</HomePill>;
}
/** v42 ocType: budget exception, mid-year, BU CEO direct report, then increment (with reason) or promotion. */
export function TypePills({person,exception,midyear,bgOrigin}:{person:Pick<OffcycleDeskPerson,'type'|'grade'|'newGrade'|'reasonCategory'>;exception:boolean;midyear:boolean;bgOrigin:boolean}){
 const t=useTranslations('rewardDeskOffcycle');
 return <span className="inline-flex flex-wrap gap-1">
  {exception&&<HomePill tone="block" title={t('exceptionTitle')}>{t('budgetException')}</HomePill>}
  {midyear&&<HomePill tone="mute">{t('midyear')}</HomePill>}
  {bgOrigin&&<HomePill tone="info" title={t('buDrTitle')}>{t('buDr')}</HomePill>}
  {person.type==='promotion'?<HomePill tone="exc">{t('type.promotion',{from:person.grade,to:person.newGrade??''})}</HomePill>
   :<HomePill tone="info">{person.reasonCategory?t('type.increment',{reason:t(`reasons.${person.reasonCategory}`)}):t('type.incrementPlain')}</HomePill>}
 </span>;
}
/** The route strip: done seats ticked, the current seat filled, the last seat marked final. */
export function RouteStrip({route,status}:{route:readonly RewardRole[];status:OffcycleDeskStatus}){
 const t=useTranslations('rewardDeskOffcycle');
 const steps=offcycleRouteStrip(route,status);
 return <ol aria-label={t('route')} className="flex flex-wrap gap-1.5 text-xs">{steps.map((step,i)=><li key={step.seat}
  className={`rounded-full px-2 py-0.5 font-medium ${step.state==='done'?'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300':step.state==='current'?'bg-primary text-primary-foreground':'bg-muted text-muted-foreground'}`}
  aria-current={step.state==='current'?'step':undefined}>{t(`seats.${step.seat}`)}{step.state==='done'?' ✓':''}{i===steps.length-1?t('final'):''}</li>)}</ol>;
}
export function Due({date,today}:{date:string|null;today:string}){const due=rewardHomeDue(date,today);return due?<DuePill due={due}/>:null;}

/** v42 ocRow, with the mockup's route line and the hold / over-balance note. */
export function RequestRow({request,today,href,showCompany,budgetYear=null}:{request:OffcycleDeskRequest;today:string;href:string;showCompany:boolean;budgetYear?:number|null}){
 const t=useTranslations('rewardDeskOffcycle'),f=useOffcycleFormat();
 const person=request.people[0];
 const name=request.kind==='midyear'?t('setTitle',{company:request.company}):person?.name??request.company;
 const bgReturn=request.bgOrigin||request.exception;
 return <li><Link href={href} scroll={false} data-testid="offcycle-row"
  className={`grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-3 px-4 py-3 hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:grid-cols-[auto_minmax(0,1fr)_auto_auto_auto] ${request.waiting?'border-l-4 border-l-primary':''}`}>
  <Avatar name={name}/>
  <span className="min-w-0 space-y-1">
   <span className="flex flex-wrap items-center gap-2"><b className="font-semibold">{name}</b>{person&&request.kind==='adhoc'&&<TypePills person={person} exception={request.exception} midyear={false} bgOrigin={request.bgOrigin}/>}</span>
   <span className="block text-xs text-muted-foreground">{[showCompany?request.company:null,person&&request.kind==='adhoc'?t('gradeLine',{grade:person.grade}):t('setLine',{count:request.people.length})].filter(Boolean).join(' · ')}</span>
   {/* 182c7136: the budget year and the date the request's data is as at (the day it was raised). */}
   {(budgetYear!==null||request.dataDate)&&<span className="block text-xs text-muted-foreground" data-testid="offcycle-row-data">{[budgetYear!==null?t('budgetYearLine',{year:budgetYear}):null,
    request.dataDate?t('dataAsAtLine',{date:f.long(request.dataDate)}):null].filter(Boolean).join(' · ')}</span>}
   {request.returnReason?<span className="block text-xs text-muted-foreground">{t('returnedQuote',{reason:request.returnReason})}</span>
    :request.kind==='adhoc'&&<span className="block"><RouteStrip route={request.route} status={request.status}/></span>}
  </span>
  <span className="hidden text-right text-sm sm:block">{person?<>{f.short(person.effectiveFrom)}<small className="block text-xs text-muted-foreground">{t('effective')}</small></>:null}</span>
  <span className="hidden text-right text-sm tabular-nums sm:block">+{f.money(request.amountCents)}<small className="block text-xs text-muted-foreground">{person&&request.kind==='adhoc'?`${f.pct(person.increaseBp)}${t('perMonth')}`:t('perMonth')}</small></span>
  <span className="flex flex-col items-end gap-1 text-right">
   <StatusPill status={request.status} bgReturn={bgReturn} set={request.kind==='midyear'}/>
   {request.due&&<Due date={request.due} today={today}/>}
   {request.overCents!==null?<HomePill tone="block">{t('overBalance',{amount:f.money(request.overCents)})}</HomePill>
    :<small className="text-xs text-muted-foreground">{request.holdsCents!==null?t('holds',{amount:f.money(request.holdsCents)}):request.status==='draft'||request.status==='returned'?t('holdsNothing'):null}</small>}
  </span>
 </Link></li>;
}

export function SectionTitle({children,aside}:{children:ReactNode;aside?:ReactNode}){
 return <div className="flex flex-wrap items-baseline justify-between gap-2 px-1"><h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{children}</h2>{aside&&<span className="text-xs uppercase tracking-wider text-muted-foreground">{aside}</span>}</div>;
}
const BASE='/rewards/offcycle';
/** The list address with the company chip kept, plus any extra parameters. */
export const offcycleHref=(co:string|null,extra:Record<string,string>={})=>{const q=new URLSearchParams({...(co?{co}:{}),...extra}).toString();return q?`${BASE}?${q}`:BASE;};
export const panel='overflow-hidden rounded-xl border border-border bg-card';
