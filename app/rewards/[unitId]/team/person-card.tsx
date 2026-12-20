'use client';
import {useEffect,useState,useTransition,type ReactNode} from 'react';
import {useRouter} from 'next/navigation';
import {redrawPageKeepingFrame} from '@/lib/action-navigation';
import {useLocale,useTranslations} from 'next-intl';
import {formatMoney} from '@/lib/money';
import type {RewardDataUpdateFigures,RewardPersonHistoryRow} from '@/packs/rewards/service';
import type {DeskRow} from '../desk/desk-model';
import {CurrentGrade,EditCell,PromotionCell} from '../desk/fields';
import {useReviewDesk} from '../desk/review-desk';
import {SaveStatus} from '../desk/header-actions';
import {useFlagWording} from '../desk/flags-drawer';
import {CaseDecision,PersonHistory,TextEdit,Withhold} from '../desk/person-panel';
import {confirmDataChangeAction,searchSuccessorsAction} from './team-actions';
import type {TeamPersonFacts} from './people-table';

/**
 * 6cf6ad1c — the v42 person card, opened over the form with Previous / Next (PersonDrawer): increment, promotion, new basic,
 * bonus, flags, notes and three-year history. The promotion part follows the approved mockup: the new grade from the
 * allowed list, whether the nomination came from talent calibration, the successor for the current role (picked from
 * active staff in the same business unit; required from JG 16) and the business case (at least 30 characters, only
 * outside talent calibration). 112d05a0: PIP / ER outcomes are read-only except for Group Rewards.
 */
export function TeamPersonCard({entryId,year,snapshot,effectiveFrom,history,noteMax,facts,companyName,businessUnit,caseReadOnly,dataChange=null,canCheckDataChange=false}:{
 entryId:string;year:number;snapshot:string;effectiveFrom:string;history:readonly RewardPersonHistoryRow[];noteMax:number;
 facts:TeamPersonFacts|null;companyName:string;businessUnit:string;caseReadOnly:boolean;
 /** fc1ce5ce: this person's figures before and after the latest update, and whether this viewer may keep the recommendation. */
 dataChange?:{before:RewardDataUpdateFigures|null;after:RewardDataUpdateFigures}|null;canCheckDataChange?:boolean}){
 const desk=useReviewDesk(),row=desk.rows[entryId];
 const t=useTranslations('rewardTeamReview'),r=useTranslations('rewards');
 const locale=useLocale(),wording=useFlagWording();
 if(!row)return null;
 const money=(cents:number|null|undefined)=>cents==null?'—':formatMoney(cents/100,'MYR',locale);
 const pct=(bp:number|null|undefined)=>bp==null?'—':`${new Intl.NumberFormat(locale,{minimumFractionDigits:1,maximumFractionDigits:1}).format(bp/100)}%`;
 const ratio=(bp:number|null|undefined)=>bp==null?'—':new Intl.NumberFormat(locale,{minimumFractionDigits:2,maximumFractionDigits:2}).format(bp/10000);
 const date=(iso:string)=>new Intl.DateTimeFormat(locale==='en'?'en-GB':locale,{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(`${iso}T00:00:00Z`));
 const line=(label:ReactNode,value:ReactNode,strong=false)=><div className="flex items-baseline justify-between gap-4 py-1.5"><dt className="text-muted-foreground">{label}</dt><dd className={`text-right tabular-nums ${strong?'font-semibold':'font-medium'}`}>{value}</dd></div>;
 const flags=desk.flags.filter(flag=>flag.entryId===entryId&&!(caseReadOnly&&flag.code==='ELIG-02'));
 const promotionShown=row.promotionGrade||row.editable.increase&&row.promotionOptions.length>0;
 return <div className="space-y-4 text-sm" data-team-person-card={entryId}>
  <div className="flex flex-wrap items-center gap-1.5">
   {row.talent&&<span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700 dark:bg-red-500/15 dark:text-red-300">{row.talent}</span>}
   {row.performance&&<span className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold">{t(`performance.${row.performance}`)}</span>}
   <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold">{row.promotionGrade&&!row.gradeInvalid?t('card.gradeMove',{from:row.grade,to:row.promotionGrade}):<CurrentGrade row={row}/>}</span>
   {row.tags.map(tag=><span key={tag} className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">{t(`tags.${tag}`)}</span>)}
   <span className="ml-auto"><SaveStatus/></span>
  </div>
  <p className="text-xs text-muted-foreground">{[facts?.title,facts?.department,facts?.location,companyName].filter(Boolean).join(' · ')}</p>
  {row.viewOnlyStage&&<p className="text-xs text-muted-foreground">{t('card.viewOnly')}</p>}
  <div className="grid items-center gap-3 rounded-lg border border-border p-4 sm:grid-cols-[1fr_auto_1fr]">
   <div><p className="text-xs text-muted-foreground">{t('card.basicAsOf',{date:date(snapshot)})}</p><p className="text-xl font-semibold tabular-nums">{money(row.basicCents)}</p><p className="text-xs text-muted-foreground">{t('people.cr',{value:ratio(row.crBeforeBp)})} · {row.rangeMissing?<span className="font-semibold text-destructive">{t('card.range.missing')}</span>:t(`card.range.${row.rangePosition}`)}</p></div>
   <span aria-hidden className="text-muted-foreground">›</span>
   <div className="sm:text-right"><p className="text-xs text-muted-foreground">{t('card.basicFrom',{date:date(effectiveFrom)})}</p><p className="text-xl font-semibold tabular-nums text-primary">{money(row.newBasicCents)}</p><p className="text-xs text-muted-foreground">{row.totalIncreaseBp!=null?`+${pct(row.totalIncreaseBp)}`:'—'} · {t('people.cr',{value:ratio(row.crAfterBp)})}</p></div>
  </div>
  <div className="grid gap-3 lg:grid-cols-2">
   <section className="rounded-lg border border-border p-4"><h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('card.increment')}</h3><dl className="divide-y divide-border">
    {line(t('people.merit'),row.rangeMissing?<span data-range-missing title={t('people.rangeMissingHelp')} className="font-semibold text-destructive">{t('people.rangeMissing')}</span>:row.editable.increase?<EditCell row={row} field="meritBp" label={t('people.merit')} placeholder={String((row.meritBp??0)/100)} step="0.01" suggested/>:pct(row.meritBp))}
    {line(t('card.meritAmount'),money(row.meritCents))}
    {row.promotionGrade&&line(t('card.promotionLine',{from:row.grade,to:row.promotionGrade}),row.editable.increase?<EditCell row={row} field="promotionBp" label={t('people.promotion')} placeholder={String((row.promotionBp??0)/100)} step="0.01" suggested/>:pct(row.promotionBp))}
    {line(t('people.special'),row.editable.increase?<EditCell row={row} field="specialBp" label={t('people.special')} placeholder={String((row.specialBp??0)/100)} step="0.01" suggested/>:pct(row.specialBp))}
    {line(t('card.totalIncrease'),row.withhold?.increase?t('people.withheld'):money(row.incrementCents),true)}
    {line(r('incrementEligibility'),row.incrementReason||r('eligible'))}
   </dl><Withhold row={row} award="increase" editable={row.editable.increase}/></section>
   <section className="rounded-lg border border-border p-4"><h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('card.bonus',{year})}</h3><dl className="divide-y divide-border">
    {line(t('card.months'),ratio(row.bonusMonthsBp))}
    {line(t('card.multiplier'),row.editable.bonus?<EditCell row={row} field="multiplierBp" label={t('card.multiplier')} placeholder={ratio(row.multiplierBp)} step="0.01" suggested/>:ratio(row.multiplierBp))}
    {line(t('people.bonus'),row.withhold?.bonus?t('people.withheld'):money(row.bonusCents),true)}
    {row.lumpEligible&&line(t('people.lump'),row.editable.lump?<EditCell row={row} field="lumpCents" label={t('people.lump')} placeholder={String(row.lumpCents/100)} step="0.01" suggested/>:money(row.lumpCents))}
    {line(t('card.bonusEligibility'),row.bonusReason||r('eligible'))}
   </dl><Withhold row={row} award="bonus" editable={row.editable.bonus}/>{row.lumpEligible&&<Withhold row={row} award="lump" editable={row.editable.lump}/>}</section>
  </div>
  {promotionShown&&<section className="rounded-lg border border-border p-4" aria-labelledby={`promotion-${row.id}`}>
   <h3 id={`promotion-${row.id}`} className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('card.promotion')}</h3>
   <dl className="divide-y divide-border">
    {line(<span><span className="block text-foreground">{t('card.newGrade')}</span><span className="text-xs">{t('card.allowedFor',{grade:row.grade})}</span></span>,
     <span className="inline-flex flex-col items-end gap-1">{row.editable.increase?<PromotionCell row={row}/>:<span>{row.promotionGrade?t('card.gradeMove',{from:row.grade,to:row.promotionGrade}):'—'}</span>}
      <span className="text-xs text-muted-foreground">{t('card.allowed',{grades:row.promotionOptions.map(o=>o.label?t('people.jgLabel',{grade:o.grade,label:o.label}):t('people.jg',{grade:o.grade})).join(', ')||'—'})}</span></span>)}
    {line(<span><span className="block text-foreground">{t('card.calibration')}</span><span className="text-xs">{t('card.calibrationSource')}</span></span>,
     <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${row.calibrated?'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300':'bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-300'}`}>{row.calibrated?t('card.nominated',{year}):t('card.notNominated')}</span>)}
    {row.promotionGrade&&line(<span><span className="block text-foreground">{t('card.successor')}</span><span className="text-xs">{row.successorRequired?t('card.successorRequired',{bu:businessUnit}):t('card.successorOptional')}</span></span>,
     <SuccessorPicker row={row} label={facts?.successor??null}/>)}
   </dl>
   {row.promotionGrade&&<div id="reward-business-case" className="mt-2 space-y-1 border-t border-border pt-2">
    <div className="flex flex-wrap items-baseline justify-between gap-2"><span>{r('businessCase')}</span><span className="text-xs text-muted-foreground">{row.calibrated?t('card.caseNotNeeded'):t('card.caseRequired')}</span></div>
    <TextEdit row={row} field="reason" label={row.calibrated?t('card.caseOptional'):t('card.caseLabel')} value={row.businessCase} max={4000} editable={row.notesEditable}/>
    {!row.calibrated&&row.businessCase.trim().length<30&&<p className="text-xs text-destructive">{t('card.caseMin')}</p>}
   </div>}
  </section>}
  {(row.erCase||row.pipCase)&&<section className="space-y-2 rounded-lg border border-border p-4"><h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('card.cases')}</h3>
   {row.erCase&&(row.casesEditable?<CaseDecision row={row} field="erDecision"/>:<p>{t(`card.er.${row.erDecision}`)}</p>)}
   {row.pipCase&&(row.casesEditable?<CaseDecision row={row} field="pipDecision"/>:<p>{t(`card.pip.${row.pipDecision}`)}</p>)}
   {caseReadOnly?<p className="text-xs text-muted-foreground">{t('card.casesDecidedBy')}</p>:<TextEdit row={row} field="caseReason" label={r('caseReason')} value={row.caseReason} max={3000} editable={row.casesEditable}/>}
  </section>}
  {row.dataUnchecked&&<DataChangeCheck entryId={entryId} change={dataChange} canCheck={canCheckDataChange} money={money}/>}
  <section className="rounded-lg border border-border p-4"><h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('card.flags',{count:flags.length})}</h3>
   {flags.length?<ul className="space-y-2">{flags.map((flag,i)=><li key={i} className="flex gap-2"><span className="h-fit shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs font-medium">{r(`severity.${flag.severity}`)}</span><span>{flag.code==='ELIG-02'?t('flags.caseDecision'):wording(flag)}</span></li>)}</ul>:<p className="text-muted-foreground">{r('desk.person.noFlags')}</p>}</section>
  {row.newBasicCents!=null&&<section><h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('card.notes')}</h3><TextEdit row={row} field="note" label={t('card.notes')} value={row.note} max={noteMax} editable={row.notesEditable}/>{!row.notesEditable&&!row.note&&<p className="text-muted-foreground">—</p>}</section>}
  <PersonHistory row={row} year={year} history={history}/>
 </div>;
}

/** fc1ce5ce — "Data changed since recommendation" (DATA-06): the grade and salary before and after the update, and
 *  "Checked – keep recommendation" for the reviewer at draft or the BU CEO at their step (or edit the recommendation). */
function DataChangeCheck({entryId,change,canCheck,money}:{entryId:string;change:{before:RewardDataUpdateFigures|null;after:RewardDataUpdateFigures}|null;canCheck:boolean;money:(cents:number|null|undefined)=>string}){
 const t=useTranslations('rewardTeamReview.dataUpdate'),{unitId,revision}=useReviewDesk(),router=useRouter();
 const [pending,start]=useTransition(),[error,setError]=useState<string|null>(null);
 const pair=(before:string|null|undefined,after:string)=>before==null||before===after?after:`${before} → ${after}`;
 return <section data-data-change={entryId} className="space-y-2 rounded-lg border border-amber-400 bg-amber-50 p-4 text-amber-950 dark:bg-amber-950/40 dark:text-amber-100">
  <h3 className="text-xs font-semibold uppercase tracking-wide">{t('uncheckedTag')}</h3>
  <p>{t('uncheckedHelp')}</p>
  {change&&<dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
   <dt>{t('columns.grade')}</dt><dd className="tabular-nums">{pair(change.before?.grade,change.after.grade)}</dd>
   <dt>{t('columns.basic')}</dt><dd className="tabular-nums">{pair(change.before?money(change.before.basicCents):null,money(change.after.basicCents))}</dd>
   {change.after.newBasicCents!==null&&<><dt>{t('columns.newBasic')}</dt><dd className="tabular-nums">{pair(change.before?.newBasicCents!=null?money(change.before.newBasicCents):null,money(change.after.newBasicCents))}</dd></>}
  </dl>}
  {canCheck&&<button type="button" data-data-change-keep disabled={pending} onClick={()=>start(async()=>{setError(null);const result=await confirmDataChangeAction(unitId,revision,entryId);if(result.ok)redrawPageKeepingFrame(router);else setError(result.error);})}
   className="inline-flex h-8 items-center rounded-md border border-amber-500 bg-background px-3 text-sm font-semibold text-foreground hover:bg-muted disabled:opacity-60">{t('keep')}</button>}
  {error&&<p role="alert" className="text-destructive">{error}</p>}
 </section>;
}

/** Picks the successor from active staff in the review's business unit (name, job title, grade and company only). Also used
 *  in the People table row (045cfc16, `compact`). */
export function SuccessorPicker({row,label,compact=false}:{row:DeskRow;label:string|null;compact?:boolean}){
 const {unitId,save}=useReviewDesk();
 const t=useTranslations('rewardTeamReview');
 const [current,setCurrent]=useState<string|null>(row.successorEmploymentId?label:null);
 const [open,setOpen]=useState(false),[search,setSearch]=useState(''),[people,setPeople]=useState<{employmentId:string;name:string;title:string|null;grade:string|null;company:string|null}[]>([]);
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>{setCurrent(row.successorEmploymentId?label:null);},[row.id,row.successorEmploymentId,label]);
 useEffect(()=>{if(!open)return;let live=true;const timer=setTimeout(async()=>{const result=await searchSuccessorsAction(unitId,row.id,search);if(!live)return;if(result.ok){setPeople(result.people);setError('');}else setError(result.error);},250);return()=>{live=false;clearTimeout(timer);};},[open,search,unitId,row.id]);
 const pick=async(id:string,text:string|null)=>{setBusy(true);setError('');const result=await save(row.id,'successorEmploymentId',id);setBusy(false);if(result.ok){setCurrent(text);setOpen(false);}else setError(result.error);};
 const missing=row.successorRequired&&!row.successorEmploymentId;
 const text=(x:{name:string;title:string|null;grade:string|null;company:string|null})=>[x.name,x.title,x.grade?t('people.jg',{grade:x.grade}):null,x.company].filter(Boolean).join(' · ');
 if(!row.editable.increase)return <span className={missing?'font-semibold text-destructive':''}>{current??(missing?t('people.successorMissing'):'—')}</span>;
 return <span className="relative inline-flex max-w-80 flex-col items-end gap-1">
  <button type="button" aria-expanded={open} disabled={busy} onClick={()=>setOpen(v=>!v)} className={`rounded-md border px-2 py-1 text-left ${compact?'max-w-40 truncate text-[11px]':'text-sm'} ${missing?'border-destructive text-destructive':'border-violet-300 bg-violet-50 dark:border-violet-800 dark:bg-violet-950'}`}>
   {current??(row.successorRequired?t('card.pickRequired'):t('card.pickOptional'))} ▾</button>
  {open&&<div role="dialog" aria-label={t('card.successor')} className="absolute right-0 top-full z-40 mt-1 w-80 space-y-2 rounded-md border border-border bg-popover p-2 text-left shadow-lg">
   <input autoFocus value={search} onChange={e=>setSearch(e.target.value)} placeholder={t('card.searchSuccessor')} aria-label={t('card.searchSuccessor')} className="h-8 w-full rounded border border-border bg-background px-2 text-sm"/>
   <ul className="max-h-60 overflow-y-auto">{people.map(x=><li key={x.employmentId}><button type="button" onClick={()=>void pick(x.employmentId,text(x))} className="w-full rounded px-2 py-1.5 text-left text-sm hover:bg-accent">{text(x)}</button></li>)}
    {!people.length&&<li className="px-2 py-1.5 text-xs text-muted-foreground">{t('card.noSuccessors')}</li>}</ul>
   {row.successorEmploymentId&&<button type="button" onClick={()=>void pick('',null)} className="text-xs text-primary underline">{t('card.clearSuccessor')}</button>}
  </div>}
  {error&&<span role="alert" className="text-xs text-destructive">{error}</span>}
 </span>;
}
