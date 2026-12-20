'use client';
/** Board ce856fee — v42 cfgLimits: four cards of values Group Rewards keys in, read-only text for CTRO and EC. A change
 * stays on screen (highlighted) until "Review before saving" shows the server's summary and the reviews it reaches and
 * the save is confirmed with a reason; the page then opens again in-app on the new version. "Reset budgets and limits to
 * default" goes through the same review. Values are converted to the owner's integers here (percent and CR in basis
 * points, grades as whole numbers); the server validates them again. */
import {useMemo,useState,useTransition,type ReactNode} from 'react';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
import {Button,inputCls} from '@/components/ui';
import {ReviewBeforeSavingDialog} from '../review-before-saving';
import type {RewardBudgetsLimitsKey} from '@/packs/rewards/limit-controls-model';
import {previewBudgetsAction,saveBudgetsAction,type BudgetsInput,type BudgetsReview} from './actions';

export type BudgetsLimitsValues=Record<RewardBudgetsLimitsKey,number|null>;
type Unit='percent'|'ratio'|'grade';
const UNIT:Record<RewardBudgetsLimitsKey,Unit>={
 'pool.standard.merit':'percent','pool.standard.promotion':'percent','pool.standard.special':'percent','pool.h.merit':'percent','pool.h.promotion':'percent','pool.h.special':'percent',
 'bonus.poolCap':'percent','bonus.underUse':'percent','promotion.increment':'percent','promotion.successorFrom':'grade','increase.withoutPromotion':'percent','increase.withPromotion':'percent','catchUp.crFloor':'ratio',
};
const SCALE:Record<Unit,number>={percent:100,ratio:10000,grade:1};
const shown=(key:RewardBudgetsLimitsKey,value:number|null)=>value===null?'':String(value/SCALE[UNIT[key]]);
const parsed=(key:RewardBudgetsLimitsKey,raw:string)=>{const text=raw.trim();if(!text)return null;const n=Number(text);if(!Number.isFinite(n)||n<0)return null;
 const v=Math.round(n*SCALE[UNIT[key]]);return Math.abs(v-n*SCALE[UNIT[key]])<1e-6?v:null;};

export function BudgetsLimitsEditor({year,revision,canEdit,values,targetMonths}:{year:number;revision:number;canEdit:boolean;values:BudgetsLimitsValues;
 targetMonths:{defaultBp:number;companies:{companyId:string;company:string;monthsBp:number}[]}}){
 const t=useTranslations('rewardDeskBudgets'),router=useRouter(),[pending,start]=useTransition();
 const initial=useMemo(()=>Object.fromEntries(Object.entries(values).map(([k,v])=>[k,shown(k as RewardBudgetsLimitsKey,v)])) as Record<RewardBudgetsLimitsKey,string>,[values]);
 const [draft,setDraft]=useState(initial);
 const [review,setReview]=useState<(BudgetsReview&{input:BudgetsInput})|null>(null),[error,setError]=useState('');
 const keys=Object.keys(values) as RewardBudgetsLimitsKey[];
 const changed=keys.filter(k=>draft[k]!==initial[k]),invalid=new Set(changed.filter(k=>parsed(k,draft[k])===null));
 const total=(plan:'standard'|'h')=>(['merit','promotion','special'] as const).reduce((n,p)=>{const key:RewardBudgetsLimitsKey=`pool.${plan}.${p}`;return n+(parsed(key,draft[key])??0);},0)/100;
 const open=(input:BudgetsInput)=>{setError('');start(async()=>{const result=await previewBudgetsAction(input);if(result.review)setReview({...result.review,input});else setError(result.error);});};
 const save=()=>open({year,expectedRevision:revision,mode:'save',changes:Object.fromEntries(changed.map(k=>[k,parsed(k,draft[k])!]))});
 const reset=()=>open({year,expectedRevision:revision,mode:'reset',changes:{}});
 const confirm=(reason:string,digest:string)=>{if(!review)return;const input=review.input;start(async()=>{const result=await saveBudgetsAction(input,reason,digest);
  if(result.ok){setReview(null);router.push(`/admin/rewards/budgets-limits?year=${year}&version=${result.revision}`);}else{setError(result.error);if(result.review)setReview({...result.review,input});}});};
 const row=(key:RewardBudgetsLimitsKey,label:string,sub?:string,suffix=UNIT[key]==='percent'?'%':UNIT[key]==='ratio'?'CR':'JG')=>{
  const dirty=draft[key]!==initial[key];
  return<Kv label={label} sub={sub}>{canEdit
   ?<span className="inline-flex items-center gap-1.5"><input id={`bl-${key}`} aria-label={label} inputMode="decimal" value={draft[key]} aria-invalid={invalid.has(key)||undefined}
     onChange={e=>{const v=e.target.value;setDraft(d=>({...d,[key]:v}));}}
     className={`${inputCls} h-9 w-24 text-right tabular-nums ${dirty?'border-primary bg-primary/10 font-semibold':''}`}/><span className="w-11 text-xs text-muted-foreground">{suffix}</span></span>
   :<span className="font-mono text-sm tabular-nums">{draft[key]===''?'—':`${draft[key]}${suffix==='%'?'%':` ${suffix}`}`}</span>}</Kv>;
 };
 const months=(bp:number)=>(bp/10000).toFixed(2);
 return<div className="space-y-4">
  <div className="grid gap-4 lg:grid-cols-2">
   <Box eyebrow={t('standard.eyebrow')} help={t('standard.help')}>
    {row('pool.standard.merit',t('pools.merit'))}{row('pool.standard.promotion',t('pools.promotion'))}{row('pool.standard.special',t('pools.special'),t('pools.specialHelp'))}
    <Kv label={<b>{t('pools.total')}</b>}><span className="font-mono text-sm font-bold tabular-nums">{total('standard').toFixed(1)}%</span></Kv>
   </Box>
   <Box eyebrow={t('h.eyebrow')} help={t('h.help')}>
    {row('pool.h.merit',t('pools.merit'))}{row('pool.h.promotion',t('pools.promotion'))}{row('pool.h.special',t('pools.special'))}
    <Kv label={<b>{t('pools.total')}</b>}><span className="font-mono text-sm font-bold tabular-nums">{total('h').toFixed(1)}%</span></Kv>
   </Box>
   <Box eyebrow={t('bonus.eyebrow')}>
    <Kv label={t('bonus.targetMonths')} sub={t('bonus.targetMonthsHelp')}><span className="font-mono text-sm tabular-nums">{t('bonus.months',{months:months(targetMonths.defaultBp)})}</span></Kv>
    <div className="border-b border-border py-3">
     <div className="flex items-center justify-between gap-3 text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground"><span>{t('bonus.byCompany')}</span>
      <Link href="/admin/rewards/pat-inputs" className="text-xs font-semibold normal-case tracking-normal text-primary hover:underline">{t('bonus.byCompanyLink')} ›</Link></div>
     <p className="mt-1 text-xs text-muted-foreground">{t('bonus.byCompanyHelp')}</p>
     {targetMonths.companies.length?<ul className="mt-2 divide-y divide-border">{targetMonths.companies.map(c=><li key={c.companyId} className="flex items-center justify-between gap-3 py-2 text-sm"><span>{c.company}</span><span className="font-mono tabular-nums">{t('bonus.months',{months:months(c.monthsBp)})}</span></li>)}</ul>
      :<p className="mt-2 text-[12.5px] text-muted-foreground">{t('bonus.none',{months:months(targetMonths.defaultBp)})}</p>}
    </div>
    {row('bonus.poolCap',t('bonus.cap'),t('bonus.capHelp'))}{row('bonus.underUse',t('bonus.floor'),t('bonus.floorHelp'))}
   </Box>
   <Box eyebrow={t('person.eyebrow')}>
    {row('promotion.increment',t('person.increment'),t('person.incrementHelp'))}
    {row('promotion.successorFrom',t('person.successor'),t('person.successorHelp'))}
    {row('increase.withoutPromotion',t('person.without'),t('person.withoutHelp'))}
    {row('increase.withPromotion',t('person.with'),t('person.withHelp'))}
    {row('catchUp.crFloor',t('person.catchUp'),t('person.catchUpHelp'))}
   </Box>
  </div>
  {error&&!review&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  {invalid.size>0&&<p role="alert" className="text-sm text-destructive">{t('invalid')}</p>}
  {canEdit&&<div className="flex flex-wrap items-center gap-3">
   {changed.length>0&&<><Button type="button" disabled={invalid.size>0||pending} aria-busy={pending} onClick={save}>{t('reviewSave',{count:changed.length})}</Button>
    <Button type="button" variant="outline" disabled={pending} onClick={()=>{setDraft(initial);setError('');}}>{t('discard')}</Button></>}
   <button type="button" disabled={pending} onClick={reset} className="text-sm font-semibold text-primary hover:underline disabled:opacity-60">{t('reset')}</button>
  </div>}
  <ReviewBeforeSavingDialog open={!!review} summary={review?.summary??null} digest={review?.digest??null} error={review?error:undefined} pending={pending}
   submitLabel={review?.input.mode==='reset'?t('resetConfirm'):t('save')} onClose={()=>setReview(null)} onConfirm={confirm}/>
 </div>;
}

function Box({eyebrow,help,children}:{eyebrow:string;help?:string;children:ReactNode}){
 return<section className="rounded-lg border border-border bg-card px-5 py-4" aria-label={eyebrow}>
  <h2 className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{eyebrow}</h2>
  {help&&<p className="mb-1.5 text-[13px] text-muted-foreground">{help}</p>}
  <div className="[&>*:last-child]:border-b-0">{children}</div>
 </section>;
}
function Kv({label,sub,children}:{label:ReactNode;sub?:string;children:ReactNode}){
 return<div className="flex items-center justify-between gap-4 border-b border-border py-3 text-sm">
  <span className="min-w-0">{label}{sub&&<span className="mt-0.5 block text-xs text-muted-foreground">{sub}</span>}</span>{children}</div>;
}
