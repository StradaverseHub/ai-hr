'use client';
/** Board 189d139a — budget sharing in the Team Review Salary increase and Bonus boxes. Per plan: "Own pool MYR X ·
 * Transferred in / out MYR Y / Z · Available MYR W", with the transfers listed on hover or focus. The BU CEO, Group
 * Rewards and the CTRO raise a transfer ("Transfer budget") or reverse one; Group Rewards approves or returns a waiting
 * one. Every figure here was worked out by the server (packs/rewards/budget-sharing-model.ts rewardTransferLine over the
 * engine's budgets); every command is checked again by the owner, which works out the surplus itself. */
import {useState,useTransition} from 'react';
import {useRouter} from 'next/navigation';
import {useLocale,useTranslations} from 'next-intl';
import {Button,inputCls} from '@/components/ui';
import {redrawPageKeepingFrame} from '@/lib/action-navigation';
import {deskMoney as money} from '../desk/salary-increase-table';
import {decideTransferAction,raiseTransferAction,reverseTransferAction,type TransferActionResult} from './transfer-actions';

export type TransferPlanLine={plan:'standard'|'h';ownCents:number;inCents:number;outCents:number;pendingOutCents:number;availableCents:number};
export type TransferListItem={id:string;direction:'in'|'out';plan:'standard'|'h';pool:'merit'|'promotion'|'special'|null;amountCents:number;
 status:'requested'|'approved'|'returned'|'reversed';revision:number;otherCompany:string|null;otherStatus:string;raisedAt:string;reason:string|null;decisionReason:string|null};
export type TransferUnitChoice={unitId:string;company:string;status:string;included:boolean;uploaded:boolean};
export type BudgetTransfersProps={unitId:string;unitStatus:string;budget:'salary'|'bonus';lines:TransferPlanLine[];transfers:TransferListItem[];
 seat:{raise:boolean;reverse:boolean;decide:boolean};canRaise:boolean;units:TransferUnitChoice[]};

const OPEN=['draft','bg'];

export function BudgetTransfers({unitId,unitStatus,budget,lines,transfers,seat,canRaise,units}:BudgetTransfersProps){
 const t=useTranslations('rewardTeamReview.transfers'),r=useTranslations('rewards'),locale=useLocale(),router=useRouter();
 const [pending,start]=useTransition(),[error,setError]=useState(''),[raising,setRaising]=useState(false),[acting,setActing]=useState<{id:string;kind:'return'|'reverse'|'approve'}|null>(null),[why,setWhy]=useState('');
 const done=(result:TransferActionResult)=>{if(result.ok){setRaising(false);setActing(null);setWhy('');setError('');redrawPageKeepingFrame(router);}else setError(result.error);};
 const partLabel=(x:{plan:'standard'|'h';pool:string|null})=>`${r(x.plan)} · ${x.pool?t(`pool.${x.pool}`):t('budget.bonus')}`;
 const live=transfers.filter(x=>x.status==='requested'||x.status==='approved');
 return<div className="space-y-2 border-t border-border pt-2" data-budget-transfers={budget}>
  {lines.map(l=>{const mine=live.filter(x=>x.plan===l.plan);return<div key={l.plan} className="group relative text-[12.5px] tabular-nums text-muted-foreground" tabIndex={mine.length?0:-1} data-transfer-line={l.plan}>
   <span className="font-medium text-foreground">{r(l.plan)}</span>{' · '}
   {t('line',{own:money(l.ownCents,locale),in:money(l.inCents,locale),out:money(l.outCents,locale),available:money(l.availableCents,locale)})}
   {l.pendingOutCents>0&&<span className="ml-1">{t('pendingOut',{amount:money(l.pendingOutCents,locale)})}</span>}
   {mine.length>0&&<div role="tooltip" className="absolute left-0 top-full z-30 mt-1 hidden w-[min(28rem,calc(100vw-2rem))] rounded-md border border-border bg-popover p-2 text-foreground shadow-lg group-focus-within:block group-hover:block">
    <ul className="space-y-1">{mine.map(x=><li key={x.id}>{t(x.direction==='in'?'hoverIn':'hoverOut',{amount:money(x.amountCents,locale),company:x.otherCompany??t('anotherCompany'),part:partLabel(x)})} · {t(`status.${x.status}`)}</li>)}</ul></div>}
  </div>;})}
  {transfers.length>0&&<ul className="space-y-1.5" aria-label={t('listLabel')}>{transfers.map(x=>{
   const before=OPEN.includes(unitStatus)&&OPEN.includes(x.otherStatus),decideOpen=['draft','bg','gr'].includes(unitStatus)&&['draft','bg','gr'].includes(x.otherStatus);
   return<li key={x.id} className="rounded-md border border-border px-2.5 py-1.5 text-[12.5px]" data-transfer={x.id} data-transfer-status={x.status}>
    <div className="flex flex-wrap items-center justify-between gap-2">
     <span>{t(x.direction==='in'?'itemIn':'itemOut',{amount:money(x.amountCents,locale),company:x.otherCompany??t('anotherCompany'),part:partLabel(x)})}</span>
     <span className="font-medium">{t(`status.${x.status}`)}</span></div>
    {x.reason&&<p className="text-muted-foreground [overflow-wrap:anywhere]">{t('reasonLine',{reason:x.reason})}</p>}
    {x.decisionReason&&<p className="text-muted-foreground [overflow-wrap:anywhere]">{t('decisionLine',{reason:x.decisionReason})}</p>}
    <div className="mt-1 flex flex-wrap gap-1.5">
     {seat.decide&&x.status==='requested'&&decideOpen&&<>
      <Button type="button" size="sm" disabled={pending} onClick={()=>{setActing({id:x.id,kind:'approve'});setWhy('');setError('');}}>{t('approve')}</Button>
      <Button type="button" size="sm" variant="outline" disabled={pending} onClick={()=>{setActing({id:x.id,kind:'return'});setWhy('');setError('');}}>{t('return')}</Button></>}
     {seat.reverse&&(x.status==='requested'||x.status==='approved')&&before&&
      <Button type="button" size="sm" variant="outline" disabled={pending} onClick={()=>{setActing({id:x.id,kind:'reverse'});setWhy('');setError('');}}>{t('reverse')}</Button>}
    </div>
    {acting?.id===x.id&&<div className="mt-1.5 flex flex-wrap items-center gap-2">
     <input aria-label={t(acting.kind==='approve'?'noteLabel':'reasonLabel')} value={why} maxLength={2000} onChange={e=>setWhy(e.target.value)}
      placeholder={t(acting.kind==='approve'?'notePlaceholder':'reasonPlaceholder')} className={`${inputCls} min-w-56 flex-1`}/>
     <Button type="button" size="sm" disabled={pending||(acting.kind!=='approve'&&why.trim().length<10)} onClick={()=>start(async()=>done(acting.kind==='reverse'
      ?await reverseTransferAction(x.id,why.trim(),x.revision):await decideTransferAction(x.id,acting.kind==='approve'?'approve':'return',why.trim(),x.revision)))}>{t(`confirm.${acting.kind}`)}</Button>
     <Button type="button" size="sm" variant="outline" disabled={pending} onClick={()=>setActing(null)}>{t('cancel')}</Button></div>}
   </li>;})}</ul>}
  {canRaise&&!raising&&<Button type="button" size="sm" variant="outline" onClick={()=>{setRaising(true);setError('');}}>{t('raise')}</Button>}
  {canRaise&&raising&&<RaiseForm unitId={unitId} budget={budget} units={units} pending={pending} onCancel={()=>setRaising(false)}
   onSubmit={input=>start(async()=>done(await raiseTransferAction(input)))} onProblem={setError}/>}
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
 </div>;
}

function RaiseForm({unitId,budget,units,pending,onCancel,onSubmit,onProblem}:{unitId:string;budget:'salary'|'bonus';units:TransferUnitChoice[];pending:boolean;onCancel:()=>void;
 onSubmit:(input:Parameters<typeof raiseTransferAction>[0])=>void;onProblem:(text:string)=>void}){
 const t=useTranslations('rewardTeamReview.transfers'),r=useTranslations('rewards');
 const choices=units.filter(u=>u.included&&!u.uploaded&&OPEN.includes(u.status));
 const [from,setFrom]=useState(choices.some(u=>u.unitId===unitId)?unitId:''),[to,setTo]=useState(''),[plan,setPlan]=useState<'standard'|'h'>('standard');
 const [pool,setPool]=useState<'merit'|'promotion'|'special'>('merit'),[amount,setAmount]=useState(''),[reason,setReason]=useState('');
 const submit=()=>{const ringgit=Number(amount);
  if(!from||!to||from===to){onProblem(t('errors.pair'));return;}
  if(!/^\d+$/.test(amount.trim())||!Number.isSafeInteger(ringgit)||ringgit<=0){onProblem(t('errors.input'));return;}
  if(reason.trim().length<10){onProblem(t('errors.reason'));return;}
  onProblem('');onSubmit({fromUnitId:from,toUnitId:to,budget,plan,pool:budget==='salary'?pool:null,amountRinggit:ringgit,reason:reason.trim()});};
 return<div role="group" aria-label={t('formLabel')} className="space-y-2 rounded-md border border-border p-3" data-transfer-form={budget}>
  <p className="text-sm font-semibold">{t('formTitle',{budget:t(`budget.${budget}`)})}</p>
  <div className="grid gap-2 sm:grid-cols-2">
   <label className="block text-sm">{t('from')}<select value={from} onChange={e=>setFrom(e.target.value)} className={`${inputCls} mt-1`}><option value="">{t('choose')}</option>{choices.map(u=><option key={u.unitId} value={u.unitId}>{u.company}</option>)}</select></label>
   <label className="block text-sm">{t('to')}<select value={to} onChange={e=>setTo(e.target.value)} className={`${inputCls} mt-1`}><option value="">{t('choose')}</option>{choices.filter(u=>u.unitId!==from).map(u=><option key={u.unitId} value={u.unitId}>{u.company}</option>)}</select></label>
   <label className="block text-sm">{t('plan')}<select value={plan} onChange={e=>setPlan(e.target.value as 'standard'|'h')} className={`${inputCls} mt-1`}><option value="standard">{r('standard')}</option><option value="h">{r('h')}</option></select></label>
   {budget==='salary'&&<label className="block text-sm">{t('poolLabel')}<select value={pool} onChange={e=>setPool(e.target.value as 'merit'|'promotion'|'special')} className={`${inputCls} mt-1`}>
    {(['merit','promotion','special'] as const).map(p=><option key={p} value={p}>{t(`pool.${p}`)}</option>)}</select></label>}
   <label className="block text-sm">{t('amount')}<input inputMode="numeric" value={amount} onChange={e=>setAmount(e.target.value)} className={`${inputCls} mt-1 tabular-nums`}/></label>
  </div>
  <label className="block text-sm">{t('reasonLabel')}<textarea value={reason} maxLength={2000} onChange={e=>setReason(e.target.value)} placeholder={t('reasonPlaceholder')} className={`${inputCls} mt-1 min-h-16`}/></label>
  <p className="text-xs text-muted-foreground">{t('formHelp')}</p>
  <div className="flex gap-2"><Button type="button" size="sm" disabled={pending} onClick={submit}>{t('send')}</Button><Button type="button" size="sm" variant="outline" disabled={pending} onClick={onCancel}>{t('cancel')}</Button></div>
 </div>;
}
