import Link from 'next/link';
import {useTranslations} from 'next-intl';
import {ActionNavigateForm} from '@/components/action-navigate-form';
import type {getRewardUnit} from '@/packs/rewards/service';
import {offcycleCostRestOfYear,offcycleEntryEffectiveFrom,offcycleReturnSeat,type OffcycleDetails} from '@/packs/rewards/offcycle';
import {offcycleDeskStatus,type OffcycleDeskStatus} from '@/packs/rewards/offcycle-desk-model';
import type {OffcycleDesk} from '@/packs/rewards/offcycle-desk';
import {offcycleReasonCategories,type RewardRole} from '@/packs/rewards/model';
import {OffcycleSheet} from './sheet';
import {OffcycleRequestForm,type OffcycleFormInitial} from './request-form';
import {decideOffcycleAction,removeOffcycleRecommendationAction} from './actions';
import {Avatar,Due,RouteStrip,StatusPill,TypePills,offcycleHref,useOffcycleFormat} from './parts';

type View=Awaited<ReturnType<typeof getRewardUnit>>;
type Row=View['rows'][number];
const card='space-y-2 rounded-xl border border-border bg-card p-4 text-sm';
const eyebrow='text-xs font-semibold uppercase tracking-wider text-muted-foreground';
const btn='inline-flex min-h-10 items-center rounded-md border border-border bg-card px-4 text-sm font-medium hover:bg-muted disabled:opacity-50';
const primary='inline-flex min-h-10 items-center rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50';
const danger='inline-flex min-h-10 items-center rounded-md border border-destructive/40 bg-card px-4 text-sm font-medium text-destructive hover:bg-destructive/5 disabled:opacity-50';
const textArea='min-h-16 w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const deskStatus=(view:View):OffcycleDeskStatus=>offcycleDeskStatus(view.unit.status,!!view.returned)??'draft';
const personOf=(row:Row)=>({type:(row.recommendation.promotionGrade?'promotion':'increment') as 'promotion'|'increment',grade:row.source.grade,newGrade:row.recommendation.promotionGrade,reasonCategory:row.recommendation.reasonCategory??null});
const increaseBp=(row:Row)=>(row.meritBp??0)+(row.promotionBp??0)+(row.specialBp??0);

export function OffcycleUnavailableSheet({closeHref}:{closeHref:string}){
 const t=useTranslations('rewardDeskOffcycle');
 return <OffcycleSheet closeHref={closeHref} label={t('unavailable')} head={<h2 className="text-lg font-semibold">{t('unavailable')}</h2>}><p className="text-sm">{t('unavailableHelp')}</p></OffcycleSheet>;
}

/** v42 ocSheetView (not editing): pay before and after, the request, the company balance, checks with the route strip,
 * the role change summary, the justification, history and the actions of the viewer's step. */
export function OffcycleRequestSheet({view,desk,entryId,closeHref,co,edit}:{view:View;desk:OffcycleDesk;entryId:string|null;closeHref:string;co:string|null;edit:boolean}){
 const t=useTranslations('rewardDeskOffcycle'),f=useOffcycleFormat();
 const {unit}=view,status=deskStatus(view),details:OffcycleDetails=unit.offcycle??{exceptionReason:'',bgOrigin:false};
 const row=(entryId?view.rows.find(r=>r.id===entryId):undefined)??view.rows[0];
 if(!row)return <OffcycleUnavailableSheet closeHref={closeHref}/>;
 const roles=view.roles as RewardRole[],route=view.route as RewardRole[];
 const preparing=status==='draft'||status==='returned';
 const preparer=roles.includes(route[0])||roles.includes('gr');
 if(edit&&preparing&&preparer)return <OffcycleEditSheet view={view} row={row} desk={desk} closeHref={closeHref} co={co}/>;
 const effective=offcycleEntryEffectiveFrom(unit.policy,row.recommendation),delta=row.newBasicCents-row.source.basicCents,cost=offcycleCostRestOfYear(delta,effective);
 const flags=view.flags.filter(flag=>!flag.entryId||flag.entryId===row.id),blocks=flags.filter(flag=>flag.severity==='block').length;
 const promotion=!!row.recommendation.promotionGrade,midyear=unit.kind==='midyear';
 const atStep=['bg','gr','ctro','ec'].includes(status)&&roles.includes(status as RewardRole);
 const balance=view.offcycleBalance;
 const back=offcycleHref(co,{request:unit.id,...(entryId?{entry:entryId}:{})});
 const fields=<><input type="hidden" name="unitId" value={unit.id}/><input type="hidden" name="revision" value={unit.revision}/><input type="hidden" name="back" value={back}/></>;
 const next=route[route.indexOf(status as RewardRole)+1];
 const returnSeat=offcycleReturnSeat(details);
 let foot=null;
 if(midyear){
  foot=<div className="flex flex-wrap items-center justify-end gap-2">
   {preparing&&preparer&&<ActionNavigateForm action={removeOffcycleRecommendationAction}>{fields}<input type="hidden" name="entryId" value={row.id}/><button type="submit" className={danger}>{t('actions.remove')}</button></ActionNavigateForm>}
   <span className="flex-1 text-xs text-muted-foreground">{t('setItemNote',{company:view.companyName})}</span>
   {preparing&&preparer&&<Link href={offcycleHref(co,{edit:unit.id,entry:row.id})} scroll={false} className={btn}>{t('actions.edit')}</Link>}
   <Link href={offcycleHref(co,{set:unit.id})} scroll={false} className={primary}>{t('actions.openSet')}</Link></div>;
 }else if(preparing&&preparer){
  const canSubmit=roles.includes(route[0]);
  foot=<ActionNavigateForm action={decideOffcycleAction} className="space-y-2">{fields}
   <label className="block space-y-1 text-sm"><span className="sr-only">{t('reasonWithdraw')}</span><textarea name="reason" maxLength={4000} className={textArea} placeholder={t('reasonWithdraw')}/></label>
   <div className="flex flex-wrap justify-end gap-2">
    <button type="submit" name="action" value="withdraw" className={danger}>{t('actions.withdraw')}</button>
    <Link href={offcycleHref(co,{edit:unit.id,entry:row.id})} scroll={false} className={btn}>{t('actions.edit')}</Link>
    {canSubmit&&<button type="submit" name="action" value="submit" disabled={blocks>0} title={blocks?t('form.clearBlocking'):undefined} className={primary}>{details.exceptionReason?t('form.submitException'):t('form.submitTo',{seat:t(`seats.${route[1]}`)})}</button>}
   </div></ActionNavigateForm>;
 }else if(atStep){
  foot=<ActionNavigateForm action={decideOffcycleAction} className="space-y-2">{fields}
   {promotion&&<label className="flex items-start gap-2 text-sm"><input type="checkbox" name="acknowledged" className="mt-1"/>{t('ack')}</label>}
   <label className="block space-y-1 text-sm"><span className="sr-only">{t('reasonDecide')}</span><textarea name="reason" maxLength={4000} className={textArea} placeholder={t('reasonDecide')}/></label>
   <div className="flex flex-wrap justify-end gap-2">
    <button type="submit" name="action" value="reject" className={danger}>{t('actions.reject')}</button>
    <button type="submit" name="action" value="return" className={btn}>{t('actions.returnTo',{seat:t(`seats.${returnSeat}`)})}</button>
    <button type="submit" name="action" value="approve" disabled={blocks>0} title={blocks?t('form.clearBlocking'):undefined} className={primary}>{next?t('actions.approveSend',{seat:t(`seats.${next}`)}):t('actions.approve')}</button>
   </div></ActionNavigateForm>;
 }
 return <OffcycleSheet closeHref={closeHref} label={row.source.name} foot={foot} head={<div className="flex items-start gap-3"><Avatar name={row.source.name} large/>
   <div className="min-w-0 space-y-1"><h2 className="text-lg font-semibold">{row.source.name}</h2>
    <p className="text-sm text-muted-foreground">{t('sheet.sub',{company:view.companyName,grade:row.source.grade,code:row.source.employeeCode})}</p>
    {view.due&&preparing!==true&&<Due date={view.due} today={desk.today}/>}</div></div>}>
  <PayCard row={row} effective={effective}/>
  <div className="grid gap-3 sm:grid-cols-2">
   <dl className={card}><dt className={eyebrow}>{t('sheet.request')}</dt>
    <div className="flex justify-between gap-3"><dt>{t('sheet.type')}</dt><dd><TypePills person={personOf(row)} exception={!!details.exceptionReason} midyear={midyear} bgOrigin={!!details.bgOrigin}/></dd></div>
    <div className="flex justify-between gap-3"><dt>{t('sheet.increase')}</dt><dd className="tabular-nums">{t('sheet.increaseValue',{amount:f.money(delta),pct:f.pct(increaseBp(row))})}</dd></div>
    <div className="flex justify-between gap-3"><dt>{t('sheet.costRest',{months:cost.months})}</dt><dd className="tabular-nums">{f.money(cost.cents)}</dd></div>
    <div className="flex justify-between gap-3"><dt>{t('sheet.effective')}</dt><dd>{f.long(effective)}</dd></div>
    <div className="flex justify-between gap-3"><dt>{t('sheet.status')}</dt><dd><StatusPill status={status} bgReturn={!!details.bgOrigin||!!details.exceptionReason}/></dd></div></dl>
   {balance&&<BalanceCard company={view.companyName} balance={balance}/>}
  </div>
  {details.exceptionReason&&<div className={`${card} border-destructive/50`}><p className={`${eyebrow} text-destructive`}>{t('sheet.exceptionWhy')}</p><p className="whitespace-pre-wrap">{details.exceptionReason}</p></div>}
  {promotion&&<RoleChange row={row}/>}
  <div className={card}><div className="flex justify-between"><span className={eyebrow}>{t('sheet.checks')}</span><span className={eyebrow}>{t('sheet.blocking',{count:blocks})}</span></div>
   {flags.length?<ul className="space-y-1">{flags.map((flag,i)=><li key={i} className="flex gap-3"><span className={`shrink-0 text-xs font-semibold ${flag.severity==='block'?'text-destructive':'text-muted-foreground'}`}>{t(`severity.${flag.severity}`)}</span><span>{flag.message}</span></li>)}</ul>
    :<p className="text-muted-foreground">{t('sheet.noChecks')}</p>}
   <RouteStrip route={route} status={status}/></div>
  <div className={card}><p className={eyebrow}>{t(promotion?'businessCase':'justification')}</p><p className="whitespace-pre-wrap">{row.recommendation.reason||'—'}</p></div>
  <History view={view}/>
 </OffcycleSheet>;
}

function PayCard({row,effective}:{row:Row;effective:string}){
 const t=useTranslations('rewardDeskOffcycle'),f=useOffcycleFormat();
 const cr=(bp:number|null)=>bp===null?'—':(bp/10000).toFixed(2);
 return <div className="grid items-center gap-3 rounded-xl border border-border bg-card p-4 sm:grid-cols-[1fr_auto_1fr]">
  <div><div className="text-xs text-muted-foreground">{t('sheet.basicBefore')}</div><div className="text-xl font-semibold tabular-nums">{f.money(row.source.basicCents)}</div>
   <div className="text-xs text-muted-foreground">{t('sheet.gradeCr',{grade:row.source.grade,cr:cr(row.crBeforeBp)})}</div></div>
  <span aria-hidden="true" className="hidden text-muted-foreground sm:block">›</span>
  <div><div className="text-xs text-muted-foreground">{t('sheet.basicAfter',{date:f.long(effective)})}</div><div className="text-xl font-semibold tabular-nums text-primary">{f.money(row.newBasicCents)}</div>
   <div className="text-xs text-muted-foreground">{t('sheet.afterLine',{pct:f.pct(increaseBp(row)),grade:row.recommendation.promotionGrade||row.source.grade,cr:cr(row.crAfterBp),position:row.rangeAfter&&row.rangeAfter!=='unknown'?' · '+t(`position.${row.rangeAfter}`):''})}</div></div>
 </div>;
}
function BalanceCard({company,balance}:{company:string;balance:NonNullable<View['offcycleBalance']>}){
 const t=useTranslations('rewardDeskOffcycle'),f=useOffcycleFormat();
 const short=balance.remainingCents<0;
 return <dl className={card}><dt className={eyebrow}>{t('sheet.balanceCard',{company})}</dt>
  <div className="flex justify-between gap-3"><dt>{t('sheet.leftAfterYe')}</dt><dd className="tabular-nums">{f.money(balance.frozenCents)}</dd></div>
  <div className="flex justify-between gap-3"><dt>{t('sheet.committed')}</dt><dd className="tabular-nums">{f.money(balance.committedCents)}</dd></div>
  <div className="flex justify-between gap-3"><dt>{t('sheet.availableBefore')}</dt><dd className="tabular-nums">{f.money(balance.availableCents)}</dd></div>
  <div className="flex justify-between gap-3 font-semibold"><dt>{t('sheet.availableAfter')}</dt><dd className={`tabular-nums ${short?'text-destructive':''}`}>{short?t('sheet.short',{amount:f.money(-balance.remainingCents)}):f.money(balance.remainingCents)}</dd></div></dl>;
}
function RoleChange({row}:{row:Row}){
 const t=useTranslations('rewardDeskOffcycle');const rc=row.recommendation.roleChange;
 return <div className={card}><p className={eyebrow}>{t('roleChange.title')}</p>
  {rc?<><p>{rc.fromTitle||'—'} › <b>{rc.toTitle}</b></p>
   {rc.whatChanges&&<><p className="font-semibold">{t('roleChange.whatChanges')}</p><ul className="space-y-1 border-l-2 border-border pl-3">{rc.whatChanges.split('\n').filter(Boolean).map((l,i)=><li key={i}>{l}</li>)}</ul></>}
   {rc.newInRole&&<><p className="font-semibold">{t('roleChange.newInRole')}</p><ul className="space-y-1 border-l-2 border-border pl-3">{rc.newInRole.split('\n').filter(Boolean).map((l,i)=><li key={i}>{l}</li>)}</ul></>}</>
   :<><p className="font-semibold">{t('roleChange.current')}</p><p className="whitespace-pre-wrap">{row.recommendation.currentRoleSummary||'—'}</p>
    <p className="font-semibold">{t('roleChange.proposed')}</p><p className="whitespace-pre-wrap">{row.recommendation.proposedRoleSummary||'—'}</p></>}
  <p className="text-xs text-muted-foreground">{t('roleChange.help')}</p></div>;
}
function History({view}:{view:View}){
 const t=useTranslations('rewardDeskOffcycle'),f=useOffcycleFormat();
 if(!view.decisions.length)return null;
 return <div className={card}><p className={eyebrow}>{t('sheet.history')}</p><ol className="space-y-2">{view.decisions.map(d=><li key={d.id} className="flex flex-wrap justify-between gap-x-3">
  <span><b>{d.actorName??(d.actorRole?t(`seats.${d.actorRole}`):t('aReviewer'))}</b> · {t(`decided.${d.action}`)}{d.roleSummaryConfirmed?t('confirmedSummary'):''}{d.reason?`: ${d.reason}`:''}</span>
  <span className="text-xs tabular-nums text-muted-foreground">{f.stamp(d.createdAt)}</span></li>)}</ol></div>;
}

/** v42 mySheetView: the company's mid-year set, approved or returned as a whole. */
export function OffcycleSetSheet({view,desk,closeHref,co}:{view:View;desk:OffcycleDesk;closeHref:string;co:string|null}){
 const t=useTranslations('rewardDeskOffcycle'),f=useOffcycleFormat();
 const {unit}=view,status=deskStatus(view),roles=view.roles as RewardRole[];
 if(unit.kind!=='midyear')return <OffcycleRequestSheet view={view} desk={desk} entryId={null} closeHref={closeHref} co={co} edit={false}/>;
 const blocks=view.flags.filter(flag=>flag.severity==='block').length,promotion=view.rows.some(r=>!!r.recommendation.promotionGrade);
 const total=view.offcycleBalance?.requestCents??view.rows.reduce((n,r)=>n+r.newBasicCents-r.source.basicCents,0);
 const after=view.offcycleBalance?.remainingCents??0;
 const preparing=status==='draft'||status==='returned';
 const back=offcycleHref(co,{set:unit.id});
 const fields=<><input type="hidden" name="unitId" value={unit.id}/><input type="hidden" name="revision" value={unit.revision}/><input type="hidden" name="back" value={back}/></>;
 const canAdd=preparing&&(roles.includes('bu')||roles.includes('gr'));
 let foot=null;
 if(preparing&&roles.includes('bu'))foot=<ActionNavigateForm action={decideOffcycleAction} className="space-y-2">{fields}
  <input type="hidden" name="reason" value=""/>
  <div className="flex flex-wrap items-center justify-end gap-2">
   {canAdd&&<Link href={offcycleHref(co,{new:'midyear',company:unit.companyId})} scroll={false} className={btn}>{t('actions.addRecommendation')}</Link>}
   <button type="submit" name="action" value="submit" disabled={!view.rows.length||blocks>0||after<0||!desk.midyearOpen}
    title={blocks?t('form.clearBlocking'):after<0?t('setOver'):!desk.midyearOpen?t('midyearClosed'):undefined} className={primary}>{t('actions.submitSet',{count:view.rows.length})}</button></div></ActionNavigateForm>;
 else if((status==='bg'||status==='gr')&&roles.includes(status))foot=<ActionNavigateForm action={decideOffcycleAction} className="space-y-2">{fields}
  {promotion&&<label className="flex items-start gap-2 text-sm"><input type="checkbox" name="acknowledged" className="mt-1"/>{t('ackSet')}</label>}
  <textarea name="reason" maxLength={4000} className={textArea} placeholder={t('reasonSet')} aria-label={t('reasonSet')}/>
  <div className="flex flex-wrap justify-end gap-2">
   <button type="submit" name="action" value="return" className={btn}>{t('actions.returnSet')}</button>
   <button type="submit" name="action" value="approve" disabled={blocks>0} className={primary}>{t('actions.approveSet',{count:view.rows.length})}</button></div></ActionNavigateForm>;
 else if(canAdd)foot=<div className="flex justify-end"><Link href={offcycleHref(co,{new:'midyear',company:unit.companyId})} scroll={false} className={btn}>{t('actions.addRecommendation')}</Link></div>;
 return <OffcycleSheet closeHref={closeHref} label={t('setTitle',{company:view.companyName})} foot={foot} head={<div className="space-y-1">
  <h2 className="text-lg font-semibold">{t('setTitle',{company:view.companyName})}</h2>
  <p className="text-sm text-muted-foreground">{t('setSub',{year:desk.cycle?.budgetYear??'',count:view.rows.length})}</p>
  {view.due&&!preparing&&<Due date={view.due} today={desk.today}/>}</div>}>
  <dl className={card}>
   <div className="flex justify-between gap-3"><dt>{t('sheet.status')}</dt><dd><StatusPill status={status} set/></dd></div>
   <div className="flex justify-between gap-3"><dt>{t('setCount')}</dt><dd className="tabular-nums">{view.rows.length}</dd></div>
   <div className="flex justify-between gap-3"><dt>{t('setTotal')}</dt><dd className="tabular-nums">+{f.money(total)}{t('perMonth')}</dd></div>
   {view.offcycleBalance&&<div className="flex justify-between gap-3"><dt>{t('postYer',{year:desk.cycle?.budgetYear??''})}</dt><dd className="tabular-nums">{f.money(view.offcycleBalance.frozenCents)}{t('perMonth')}</dd></div>}
   {view.offcycleBalance&&<div className="flex justify-between gap-3 font-semibold"><dt>{t('setAfter')}</dt><dd className={`tabular-nums ${after<0?'text-destructive':''}`}>{after<0?`−${f.money(-after)}`:f.money(after)}{t('perMonth')}</dd></div>}
  </dl>
  <p className="rounded-xl bg-muted/60 p-3 text-xs">{t('setHelp')}</p>
  {view.rows.length?<div className="overflow-x-auto rounded-xl border border-border bg-card"><table className="w-full text-sm">
   <thead className="bg-muted/50 text-left text-xs text-muted-foreground"><tr><th className="px-3 py-2">{t('col.employee')}</th><th className="px-3 py-2">{t('col.type')}</th><th className="px-3 py-2 text-right">{t('col.increase')}</th><th className="px-3 py-2 text-right">{t('col.amount')}</th><th className="px-3 py-2">{t('col.effective')}</th><th className="px-3 py-2">{t('col.checks')}</th></tr></thead>
   <tbody className="divide-y divide-border">{view.rows.map(r=>{const worst=view.flags.find(x=>x.entryId===r.id&&x.severity==='block')??view.flags.find(x=>x.entryId===r.id&&x.severity!=='review');
    return <tr key={r.id}><td className="px-3 py-2"><Link href={offcycleHref(co,{request:unit.id,entry:r.id})} scroll={false} className="font-semibold text-primary hover:underline">{r.source.name}</Link><div className="text-xs text-muted-foreground">{r.source.employeeCode} · JG {r.source.grade}</div></td>
     <td className="px-3 py-2"><TypePills person={personOf(r)} exception={false} midyear={false} bgOrigin={false}/></td>
     <td className="px-3 py-2 text-right tabular-nums">{f.pct(increaseBp(r))}</td><td className="px-3 py-2 text-right tabular-nums">+{f.money(r.newBasicCents-r.source.basicCents)}</td>
     <td className="px-3 py-2">{f.short(offcycleEntryEffectiveFrom(unit.policy,r.recommendation))}</td>
     <td className="px-3 py-2">{worst?<span className={`text-xs font-semibold ${worst.severity==='block'?'text-destructive':'text-amber-700 dark:text-amber-300'}`}>{t(`severity.${worst.severity}`)}</span>:<span className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">{t('clear')}</span>}</td></tr>;})}</tbody></table></div>
   :<p className="text-sm text-muted-foreground">{t('setEmpty',{company:view.companyName})}</p>}
  <History view={view}/>
 </OffcycleSheet>;
}

/** The raise sheet: a new ad hoc request or mid-year recommendation (v42 ocSheetView, new). */
export function OffcycleRaiseSheet({desk,kind,co,company,closeHref}:{desk:OffcycleDesk;kind:'adhoc'|'midyear';co:string|null;company:string|null;closeHref:string}){
 const t=useTranslations('rewardDeskOffcycle');
 const companies=desk.balances.filter(b=>(kind==='midyear'?desk.ownCompanies:desk.raiseCompanies).includes(b.companyId)).map(b=>({id:b.companyId,label:b.company}));
 const title=t(kind==='midyear'?'newMidyear':'newAdhocTitle');
 if(!desk.cycle||!companies.length)return <OffcycleSheet closeHref={closeHref} label={title} head={<h2 className="text-lg font-semibold">{title}</h2>}><p className="text-sm">{desk.cycle?t('cannotRaise'):t('notOpen')}</p></OffcycleSheet>;
 const initial:OffcycleFormInitial={unitId:null,entryId:null,revision:null,companyId:company&&companies.some(c=>c.id===company)?company:companies.length===1?companies[0].id:'',employmentId:'',personLabel:null,
  kind,type:'increment',reasonCategory:offcycleReasonCategories[0],increaseBp:500,promotionGrade:null,effectiveFrom:desk.cycle.effectiveMonths[1]??desk.cycle.effectiveMonths[0]??`${desk.cycle.budgetYear}-03-01`,
  justification:'',roleChange:null,exceptionReason:''};
 return <OffcycleSheet closeHref={closeHref} label={title} head={<div className="space-y-1"><h2 className="text-lg font-semibold">{title}</h2><p className="text-sm text-muted-foreground">{t('newSub',{year:desk.cycle.budgetYear})}</p></div>}>
  <OffcycleRequestForm initial={initial} companies={companies} months={desk.cycle.effectiveMonths} back={offcycleHref(co,{new:kind,...(company?{company}:{})})}
   canSubmit={desk.raiseRoles.includes('bu')||desk.raiseRoles.includes('bg')} canSubmitException={desk.raiseRoles.includes('bg')}/>
 </OffcycleSheet>;
}

function OffcycleEditSheet({view,row,desk,closeHref,co}:{view:View;row:Row;desk:OffcycleDesk;closeHref:string;co:string|null}){
 const t=useTranslations('rewardDeskOffcycle');
 const {unit}=view,rec=row.recommendation,details:OffcycleDetails=unit.offcycle??{exceptionReason:'',bgOrigin:false};
 const initial:OffcycleFormInitial={unitId:unit.id,entryId:row.id,revision:unit.revision,companyId:unit.companyId,employmentId:row.source.employmentId,
  personLabel:`${row.source.name} · ${row.source.employeeCode} · JG ${row.source.grade}`,kind:unit.kind==='midyear'?'midyear':'adhoc',
  type:rec.promotionGrade?'promotion':'increment',reasonCategory:rec.reasonCategory??'other',increaseBp:increaseBp(row),promotionGrade:rec.promotionGrade,
  effectiveFrom:offcycleEntryEffectiveFrom(unit.policy,rec),justification:rec.reason,roleChange:rec.roleChange??null,exceptionReason:details.exceptionReason};
 const roles=view.roles as RewardRole[],route=view.route as RewardRole[];
 return <OffcycleSheet closeHref={closeHref} label={row.source.name} head={<div className="flex items-start gap-3"><Avatar name={row.source.name} large/><div><h2 className="text-lg font-semibold">{row.source.name}</h2><p className="text-sm text-muted-foreground">{t('editing')}</p></div></div>}>
  <OffcycleRequestForm initial={initial} companies={[{id:unit.companyId,label:view.companyName}]} months={desk.cycle?.effectiveMonths??[initial.effectiveFrom]}
   back={offcycleHref(co,{edit:unit.id,entry:row.id})} canSubmit={roles.includes(route[0])} canSubmitException={roles.includes('bg')}/>
 </OffcycleSheet>;
}
export type {OffcycleDeskStatus};
