import type {ReactNode} from 'react';
import Link from 'next/link';
import {getTranslations} from 'next-intl/server';
import {ActionNavigateForm} from '@/components/action-navigate-form';
import {Button,Field,inputCls} from '@/components/ui';
import {HomePill} from '@/app/rewards/home/pills';
import {REWARD_DATA_CHECK_FILTERS,rewardCaseStrip,rewardDataBlockerHref,rewardIncrementState,type RewardDataCheck,type RewardDataCheckRow} from '@/packs/rewards/data-check-model';
import {certifyDataCheckAction,decideCaseAction} from './actions';
import {dataCentreHref,type DataCentreSearch} from './href';

const day=(tag:string,iso:string|null)=>iso?new Intl.DateTimeFormat(tag,{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(`${iso.slice(0,10)}T00:00:00Z`)):'';
const when=(tag:string,iso:string|null)=>iso?new Intl.DateTimeFormat(tag,{day:'numeric',month:'short',year:'numeric',timeZone:'Asia/Kuala_Lumpur'}).format(new Date(iso)):'';

/** v42 `datacheck()` for the whole cycle, with the agreed exception (efe64e48): PIP / ER cases are decided here before the
 * cycle opens, so the "Cases with Company CEOs" tile is replaced by Data blockers, and the blockers list, the decision
 * strip and Certify are the additions beyond v42. No pay figure is rendered or present in `data`. */
export async function DataCheckView({data,sp,today,tag}:{data:RewardDataCheck;sp:DataCentreSearch;today:string;tag:string}){
 const t=await getTranslations('rewardDataCentre');
 const filter=REWARD_DATA_CHECK_FILTERS.includes(sp.filter as never)?sp.filter!:'all';
 const units=[...new Map(data.companies.map(c=>[c.businessUnitId,c.businessUnit])).entries()];
 const companies=data.companies.filter(c=>!sp.bu||c.businessUnitId===sp.bu);
 const cycle=data.cycles.find(c=>c.id===data.cycleId);
 const strip=rewardCaseStrip(data.cases,today);
 const back=dataCentreHref(sp,{tab:'check'});
 const tile=(label:string,value:ReactNode,sub:ReactNode,tone?:'block')=><div className={`flex min-w-0 flex-col gap-1 rounded-lg border px-4 py-3.5 ${tone?'border-red-300 bg-red-50/60 dark:border-red-500/40 dark:bg-red-500/10':'border-border bg-card'}`}>
  <span className={`text-[13px] font-bold ${tone?'text-red-700 dark:text-red-300':''}`}>{label}</span>
  <span className={`text-[26px] font-semibold tabular-nums ${tone?'text-red-700 dark:text-red-300':''}`}>{value}</span>
  <span className="text-xs text-muted-foreground">{sub}</span></div>;
 const reasonText=(row:RewardDataCheckRow,kind:'increment'|'bonus')=>{
  const code=kind==='increment'?row.incrementReason:row.bonusReason;
  if(!code)return null;
  return t(`reasons.${kind}.${code}`,{date:day(tag,code==='joined'?row.joinedBefore:row.confirmedBy)});
 };
 const incPill=(row:RewardDataCheckRow)=>{const state=rewardIncrementState(row);
  return<><HomePill tone={state==='eligible'?'ok':state==='nil'?'mute':state==='decide'?'warn':'block'}>{t(`pill.${state}`)}</HomePill>
   {state!=='eligible'&&<div className="mt-1 text-[12.5px] text-muted-foreground">{state==='decide'?t('reasons.waiting',{kind:row.case.pip&&row.case.pipDecision==='pending'?'PIP':'ER'}):reasonText(row,'increment')}</div>}</>;};
 const flags=(row:RewardDataCheckRow)=><div className="flex flex-wrap gap-1">{(['pip','er','irEr','notice','senior','bgDirect','ecDirect'] as const).filter(k=>row.flags[k]).map(k=>
  <HomePill key={k} tone={k==='pip'||k==='er'||k==='irEr'||k==='notice'?'warn':'mute'}>{t(`flags.${k}`)}</HomePill>)}</div>;
 const decision=(row:RewardDataCheckRow)=>{
  if(!row.case.pip&&!row.case.er)return<span className="text-muted-foreground">—</span>;
  const parts=[row.case.pip?{k:'pip',v:row.case.pipDecision}:null,row.case.er?{k:'er',v:row.case.erDecision}:null].filter(Boolean) as {k:'pip'|'er';v:string}[];
  return<div className="space-y-1">{parts.map(p=>p.v==='pending'
   ?<HomePill key={p.k} tone="block">{t('decide.notDecided',{kind:p.k.toUpperCase()})}</HomePill>
   :<HomePill key={p.k} tone="ok">{t(`decide.outcomes.${p.k}.${p.v}`)}</HomePill>)}
   {row.case.decidedAt&&<div className="text-[12px] text-muted-foreground">{t('decide.by',{name:row.case.decidedByName??t('groupRewards'),pbp:row.case.agreedWith??t('pbp'),date:when(tag,row.case.decidedAt)})}</div>}
   {row.case.reason&&<div className="text-[12px] text-muted-foreground [overflow-wrap:anywhere]">{row.case.reason}</div>}
   {data.canAct&&!row.opened&&(row.case.pip||row.case.er)&&<Link href={dataCentreHref(sp,{tab:'check',decide:row.entryId},`#dc-${row.entryId}`)} className="text-[12.5px] font-semibold text-primary hover:underline">{t('decide.button')} ›</Link>}
   {data.canAct&&row.opened&&<div className="text-[12px] text-muted-foreground">{t('decide.reopen')}</div>}
  </div>;
 };
 const decidePanel=(row:RewardDataCheckRow)=>{
  const company=data.companies.find(c=>c.unitId===row.unitId);
  // 5932fc04: IR / ER cases are recorded on the IR / ER cases tab and need no decision (no "mark as ER" here). The PIP
  // decision stays; an Employee Core ER mark with no case in the list (row.case.er) keeps its older decision.
  const options=[...(row.case.pip?[['pip:confirm','pip.confirm'],['pip:lift','pip.lift']]:[]),...(row.case.er?[['er:in','er.in'],['er:out','er.out']]:[])];
  return<tr><td colSpan={6} className="bg-muted/40 px-4 py-4">
   <ActionNavigateForm action={decideCaseAction} className="grid max-w-3xl gap-3">
    <input type="hidden" name="back" value={back}/><input type="hidden" name="unitId" value={row.unitId}/><input type="hidden" name="entryId" value={row.entryId}/><input type="hidden" name="revision" value={row.revision}/>
    <p className="text-sm font-semibold">{t('decide.title',{name:row.name})}</p>
    <fieldset className="flex flex-wrap gap-3 text-sm"><legend className="sr-only">{t('decide.outcome')}</legend>
     {options.map(([value,key],i)=><label key={value} className="inline-flex items-center gap-2"><input type="radio" name="outcome" value={value} required defaultChecked={i===0}/>{t(`decide.options.${key}`)}</label>)}</fieldset>
    <Field label={t('decide.pbp')}>{company?.pbps.length
     ?<select name="pbp" className={inputCls} defaultValue={company.pbps[0]?.userId}>{company.pbps.map(p=><option key={p.userId} value={p.userId}>{p.name??p.userId}</option>)}</select>
     :<input name="pbpName" required minLength={2} maxLength={200} className={inputCls} placeholder={t('decide.pbpTyped')}/>}</Field>
    <Field label={t('decide.reason')}><textarea name="reason" required minLength={10} maxLength={3000} rows={3} className={inputCls}/></Field>
    <p className="text-xs text-muted-foreground">{t('decide.help')}</p>
    <div className="flex gap-2"><Button type="submit" size="sm">{t('decide.save')}</Button><Link href={dataCentreHref(sp,{decide:null})} className="inline-flex items-center rounded-md border border-border px-3 text-sm font-semibold">{t('cancel')}</Link></div>
   </ActionNavigateForm></td></tr>;
 };
 const rowsByUnit=[...new Map(data.rows.map(r=>[data.companies.find(c=>c.unitId===r.unitId)?.businessUnit??'',[] as RewardDataCheckRow[]])).keys()];
 const pages=Math.max(1,Math.ceil(data.total/data.pageSize));
 return<div className="space-y-4">
  <div className="space-y-2">
   <form action="/admin/rewards/data-centre" className="flex flex-wrap items-end gap-2">
    <input type="hidden" name="tab" value="check"/>{data.cycleId&&<input type="hidden" name="cycle" value={data.cycleId}/>}
    <label className="grid gap-1 text-sm font-semibold">{t('businessUnit')}
     <select name="bu" defaultValue={sp.bu??''} className="rounded-md border border-border bg-background px-2 py-1 font-normal">
      <option value="">{t('allBusinessUnits')}</option>{units.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
    <button type="submit" className="rounded-md border border-border px-3 py-1 text-sm font-semibold">{t('show')}</button>
   </form>
   <nav aria-label={t('companies')} className="flex flex-wrap gap-2">
    <Link href={dataCentreHref(sp,{tab:'check',company:null,page:null})} className={`rounded-full border px-3 py-1 text-sm font-semibold ${!sp.company?'border-primary bg-primary/10 text-primary':'border-border'}`}>{t('allCompanies')}</Link>
    {companies.map(c=><Link key={c.unitId} href={dataCentreHref(sp,{tab:'check',company:c.companyId,page:null})}
     className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm ${sp.company===c.companyId?'border-primary bg-primary/10 font-semibold text-primary':'border-border'}`}>
     {c.company}<span className="text-muted-foreground">{t('people',{count:c.headcount})}</span>{c.blockers>0&&<span aria-label={t('hasBlocker')} className="size-2 rounded-full bg-red-600"/>}</Link>)}
   </nav>
   {data.companies.some(c=>c.blockers>0)&&<p className="flex items-center gap-1.5 text-[13px] text-muted-foreground"><span className="size-2 rounded-full bg-red-600"/>{t('blockerLegend')}</p>}
   <p className="text-[13px]">{t('showing',{unit:units.find(u=>u[0]===sp.bu)?.[1]??t('allBusinessUnits'),count:companies.length,cycle:cycle?.name??'',date:day(tag,data.sets.snapshot)})}</p>
  </div>
  {strip.total>0&&<div className={`flex flex-wrap items-center gap-x-6 gap-y-1 rounded-lg border px-4 py-3 text-sm ${strip.overdue?'border-red-300 bg-red-50/60 dark:border-red-500/40 dark:bg-red-500/10':'border-border bg-card'}`}>
   <b>{t('strip.title')}</b>
   <span>{t('strip.decided',{decided:strip.decided,total:strip.total})}</span>
   {strip.due&&<span>{t('strip.due',{date:day(tag,strip.due)})}</span>}
   {strip.daysLeft!==null&&<span className={strip.overdue?'font-semibold text-red-700 dark:text-red-300':''}>{strip.overdue?t('strip.overdue',{count:strip.open}):t('strip.daysLeft',{days:Math.max(0,strip.daysLeft)})}</span>}
   <span className="text-muted-foreground">{t('strip.never')}</span>
  </div>}
  <div className="rounded-lg bg-muted px-4 py-3 text-sm">{t('note')}</div>
  <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
   {tile(t('tiles.increment'),t('tiles.eligible',{count:data.tiles.incrementEligible}),t('tiles.nil',{count:data.tiles.incrementNil}))}
   {tile(t('tiles.notIncrement'),data.tiles.notInIncrement,t('tiles.byRule'))}
   {tile(t('tiles.bonus'),t('tiles.eligible',{count:data.tiles.bonusEligible}),t('tiles.out',{count:data.tiles.bonusOut}))}
   {tile(t('tiles.flagged'),data.tiles.flagged,t('tiles.flaggedSub',{pip:data.tiles.pip,er:data.tiles.er,senior:data.tiles.senior}))}
   {tile(t('tiles.blockers'),data.tiles.blockers,t('tiles.blockersSub',{count:data.companies.filter(c=>c.blockers>0&&(!sp.company||c.companyId===sp.company)).length}),data.tiles.blockers?'block':undefined)}
  </div>
  {data.blockers.length>0&&<section aria-labelledby="dc-blockers" className="rounded-lg border border-red-300 bg-card p-4 dark:border-red-500/40">
   <h2 id="dc-blockers" className="mb-2 text-xs font-bold uppercase tracking-[0.12em] text-red-700 dark:text-red-300">{t('blockers.title',{count:data.tiles.blockers})}</h2>
   <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-sm">
    <thead><tr className="border-b border-border text-left text-xs uppercase tracking-[0.08em] text-muted-foreground">
     <th scope="col" className="px-2 py-2">{t('blockers.company')}</th><th scope="col" className="px-2 py-2">{t('blockers.person')}</th><th scope="col" className="px-2 py-2">{t('blockers.problem')}</th><th scope="col" className="px-2 py-2">{t('blockers.fix')}</th></tr></thead>
    <tbody className="divide-y divide-border">{data.blockers.map(b=>{const href=rewardDataBlockerHref(b.code,b.employmentId);
     return<tr key={b.entryId+b.code}><td className="px-2 py-2">{b.company}</td><td className="px-2 py-2">{b.name} · {b.employeeCode}</td>
      <td className="px-2 py-2">{t(`blockers.codes.${b.code}`,{date:day(tag,strip.due)})}</td>
      <td className="px-2 py-2">{href?<Link href={href} className="font-semibold text-primary hover:underline">{t(`blockers.where.${b.code==='duplicate'?'duplicate':b.code.endsWith('Code')?'labels':'employee'}`)} ›</Link>
       :data.canAct?<Link href={dataCentreHref(sp,{tab:'check',decide:b.entryId,filter:'cases'},`#dc-${b.entryId}`)} className="font-semibold text-primary hover:underline">{t('blockers.where.decide')} ›</Link>:t('blockers.where.decide')}</td></tr>;})}</tbody>
   </table></div>
   {data.tiles.blockers>data.blockers.length&&<p className="mt-2 text-xs text-muted-foreground">{t('blockers.more',{count:data.tiles.blockers-data.blockers.length})}</p>}
  </section>}
  <div className="flex flex-wrap items-center gap-2">
   <form action="/admin/rewards/data-centre" role="search" className="flex items-center gap-2">
    {(['tab','cycle','bu','company','filter'] as const).map(k=>(k==='tab'?'check':sp[k])?<input key={k} type="hidden" name={k} value={k==='tab'?'check':sp[k]}/>:null)}
    <input type="search" name="q" defaultValue={sp.q??''} placeholder={t('search')} aria-label={t('search')} className="w-64 rounded-md border border-border bg-background px-3 py-1.5 text-sm"/>
   </form>
   {REWARD_DATA_CHECK_FILTERS.map(f=><Link key={f} href={dataCentreHref(sp,{tab:'check',filter:f,page:null})} aria-current={filter===f?'true':undefined}
    className={`rounded-full border px-3 py-1 text-sm ${filter===f?'border-primary bg-primary/10 font-semibold text-primary':'border-border'}`}>{t(`filters.${f}`)} <span className="text-muted-foreground">{data.filters[f as keyof typeof data.filters]}</span></Link>)}
  </div>
  <div className="overflow-x-auto rounded-lg border border-border bg-card"><table className="w-full min-w-[980px] text-sm">
   <thead><tr className="border-b border-border text-left text-xs uppercase tracking-[0.08em] text-muted-foreground">
    {(['person','rating','increment','bonus','flags','decision'] as const).map(k=><th key={k} scope="col" className="px-3 py-2.5">{t(`columns.${k}`)}</th>)}</tr></thead>
   <tbody className="divide-y divide-border">{rowsByUnit.map(unit=>[
    <tr key={'u'+unit} className="bg-primary/5"><td colSpan={6} className="px-3 py-2 text-xs font-bold uppercase tracking-[0.12em] text-primary">{unit}</td></tr>,
    ...data.rows.filter(r=>(data.companies.find(c=>c.unitId===r.unitId)?.businessUnit??'')===unit).flatMap(row=>[
     <tr key={row.entryId} id={`dc-${row.entryId}`} className={`align-top ${row.blockers.length?'bg-red-50/40 dark:bg-red-500/5':''}`}>
      <td className="px-3 py-3"><b>{row.name}</b><div className="text-[12.5px] text-muted-foreground">{row.employeeCode} · {row.company} · JG {row.grade||'—'}</div>
       {row.blockers.length>0&&<div className="mt-1 flex flex-wrap gap-1">{row.blockers.map(b=><HomePill key={b} tone="block">{t(`blockers.short.${b}`)}</HomePill>)}</div>}</td>
      <td className="px-3 py-3 font-mono">{row.talent??'—'} · {row.performance??'—'}</td>
      <td className="px-3 py-3">{incPill(row)}</td>
      <td className="px-3 py-3"><HomePill tone={row.bonusReason?'block':'ok'}>{row.bonusReason?t('pill.out'):t('pill.eligible')}</HomePill>{row.bonusReason&&<div className="mt-1 text-[12.5px] text-muted-foreground">{reasonText(row,'bonus')}</div>}</td>
      <td className="px-3 py-3">{flags(row)}</td>
      <td className="px-3 py-3">{decision(row)}</td></tr>,
     ...(data.canAct&&sp.decide===row.entryId&&!row.opened&&(row.case.pip||row.case.er)?[<DecideRow key={'d'+row.entryId}>{decidePanel(row)}</DecideRow>]:[]),
    ])])}</tbody>
  </table>{!data.rows.length&&<p className="p-4 text-sm text-muted-foreground">{t('nobody')}</p>}</div>
  {pages>1&&<nav aria-label={t('pages')} className="flex items-center gap-3 text-sm">
   {data.page>0&&<Link href={dataCentreHref(sp,{tab:'check',page:String(data.page-1)})} className="font-semibold text-primary">‹ {t('previous')}</Link>}
   <span>{t('pageOf',{page:data.page+1,pages})}</span>
   {data.page+1<pages&&<Link href={dataCentreHref(sp,{tab:'check',page:String(data.page+1)})} className="font-semibold text-primary">{t('next')} ›</Link>}</nav>}
  {data.canAct&&data.certification&&<div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card px-5 py-4">
   <div><h2 className="font-semibold">{t('certify.title')}</h2>
    <p className="text-sm text-muted-foreground">{data.certification.certified?t('certify.done',{name:data.certification.certifiedByName??t('groupRewards'),date:when(tag,data.certification.certifiedAt)})
     :data.certification.blockers?t('certify.blocked',{count:data.certification.blockers}):data.certification.cleared==='refresh'||data.certification.cleared==='data-changed'?t('certify.cleared'):t('certify.ready')}</p></div>
   <ActionNavigateForm action={certifyDataCheckAction}>
    <input type="hidden" name="back" value={back}/><input type="hidden" name="cycleId" value={data.cycleId??''}/><input type="hidden" name="digest" value={data.certification.digest}/>
    <Button type="submit" disabled={data.certification.blockers>0||data.certification.certified}>{t('certify.button')}</Button>
   </ActionNavigateForm>
  </div>}
 </div>;
}
function DecideRow({children}:{children:ReactNode}){return<>{children}</>;}
