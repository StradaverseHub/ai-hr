'use client';
/** 274894d1 — the rule of Replacement public holidays: one for all companies, and a different one for a company.
 *
 * Nothing is saved before its effect is shown: "Show the effect" starts the background job (core/replacement-holiday-effect-job.ts), and
 * the button that saves waits for the answer to exactly these choices. Switching off says how many assigned days stay. Every sentence that
 * can change keeps the room of the longest, so the panel holds still while the job runs. */
import {useEffect,useId,useRef,useState,type ReactNode} from 'react';
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
import {toast} from 'sonner';
import {useActionFeedbackLabels,usePendingAction} from '@/components/action-feedback';
import {BulkJobWatch} from '@/components/bulk-job-watch';
import {useDatabaseErrorText} from '@/components/database-error-text';
import {Switch} from '@/components/monolith/field';
import {Card,Field,btnGhost,btnPrimary,inputCls} from '@/components/ui';
import {ChoiceSelect} from '@/components/ui/choice-select';
import {DateField} from '@/components/ui/date-field';
import {SameSpace} from '@/components/ui/same-space';
import {StackedBody,StackedHead,StackedRow,StackedTable,StackedTd,StackedTh} from '@/components/ui/stacked-table';
import {SteadyButton} from '@/components/ui/steady-button';
import {isHandledActionRedirect} from '@/lib/action-feedback-result';
import {redrawPageKeepingFrame} from '@/lib/action-navigation';
import {formatDmy} from '@/lib/date-display';
import {addHolidayDays} from '@/lib/holiday-replacement';
import {EMPTY_EFFECT_YEAR,effectHeadlineYear,sameRuleChoice,type ReplacementEffectYears,type ReplacementRestMode,type ReplacementRuleAction,type ReplacementRuleChoice,type ReplacementRuleIntent,type ReplacementRuleReply} from '@/lib/replacement-holiday-rule';
import {cn} from '@/lib/utils';
import type {ReplacementRuleState,ReplacementRuleVersion,ReplacementRuleView} from '@/core/replacement-holiday-rule';

type Save=(formData:FormData)=>Promise<ReplacementRuleReply>;
type Company={value:string;label:string};
type Texts=ReturnType<typeof useTranslations<'replacementHoliday.rule'>>;
const linkCls='rounded-sm text-sm font-medium text-primary underline underline-offset-4 outline-none hover:no-underline focus-visible:ring-2 focus-visible:ring-ring';

export function ReplacementRulePanel({view,companies,save}:{view:ReplacementRuleView;companies:readonly Company[];save:Save}){
 const t=useTranslations('replacementHoliday.rule'),title=useId(),oneTitle=useId(),panel=useId();
 /** The company whose own rule is being set; null: the panel is closed. */
 const [one,setOne]=useState<string|null>(view.effect&&(view.effect.active||view.effect.current)?view.effect.choice?.companyId??null:null);
 const names=new Map(companies.map(company=>[company.value,company.label]));
 const stateOf=(companyId:string):ReplacementRuleState=>view.own.find(own=>own.companyId===companyId)?.state??{current:null,next:null,versions:[]};
 const different=companies.length>0?<button type="button" className={linkCls} aria-expanded={one!==null} aria-controls={panel} onClick={()=>setOne(one===null?'':null)}>{t('different')}</button>:null;
 return <>
  <Card role="region" className="p-4" aria-labelledby={title} data-replacement-rule="all">
   <h2 id={title} className="text-base font-semibold">{t('title')}</h2>
   <CurrentRule t={t} state={view.organisation} none={t('none')}/>
   {view.mayEditAll?<RuleForm key="all" view={view} companyId={null} state={view.organisation} save={save} aside={different}/>:<><p className="mb-4 mt-2 text-sm text-muted-foreground">{t('noEditAll')}</p>{different}</>}
   {view.own.length>0&&<div className="mt-4 border-t border-border pt-4" data-own-rules="">
    <h3 className="text-sm font-semibold">{t('ownTitle')}</h3><p className="text-xs text-muted-foreground">{t('ownHint')}</p>
    <ul className="mt-2 divide-y divide-border text-sm">{view.own.map(own=><li key={own.companyId} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2">
     <span className="min-w-0 flex-[1_1_16rem] font-medium">{own.name}</span><span className="min-w-0 flex-[2_1_20rem] text-muted-foreground">{[own.state.current,own.state.next].flatMap(version=>version?[versionText(t,version)]:[]).join(' ')}</span>
     {names.has(own.companyId)&&<button type="button" className={linkCls} aria-label={t('changeOf',{company:own.name})} onClick={()=>setOne(own.companyId)}>{t('change')}</button>}
    </li>)}</ul></div>}
  </Card>
  {one!==null&&<Card role="region" id={panel} aria-labelledby={oneTitle} className="p-4" data-replacement-rule="one">
   <div className="flex items-start justify-between gap-3"><h2 id={oneTitle} className="text-base font-semibold">{t('oneTitle')}</h2><button type="button" className={linkCls} onClick={()=>setOne(null)}>{t('close')}</button></div>
   <p className="mt-1 text-sm text-muted-foreground">{t('oneHint')}</p>
   <Field label={t('company')} className="mt-3 max-w-md"><ChoiceSelect options={companies} blank={t('chooseCompany')} value={one} onChange={setOne} aria-label={t('company')} className={inputCls}/></Field>
   {one&&<><CurrentRule t={t} state={stateOf(one)} none={t('noneOwn')}/><RuleForm key={one} view={view} companyId={one} state={stateOf(one)} save={save}/></>}
  </Card>}
 </>;
}

/** The longest a text can become: never shown, it only keeps the room, so that a shorter number does not pull the page up. */
const room=(text:ReactNode)=>({key:'room' as const,text});

/** "On from 01-Jan-2026. Every rest day counts." */
function versionText(t:Texts,version:ReplacementRuleVersion):string{
 const date=formatDmy(version.effectiveFrom);
 if(version.followsOrganisation)return t('follows',{date});
 if(!version.confirmed)return t('off',{date});
 const basis=version.regime==='MY_EA_60D'?` ${t('ea')}`:version.regime==='MY_SABAH_103'?` ${t('sabah')}`:'';
 return `${t('on',{date})} ${t(version.restMode==='scheduled_rest'?'everyCounts':'lastCounts')}${basis}`;
}
function CurrentRule({t,state,none}:{t:Texts;state:ReplacementRuleState;none:string}){
 const earlier=state.versions.filter(version=>version.id!==state.current?.id&&version.id!==state.next?.id);
 return <div className="mt-2 space-y-1 text-sm" data-current-rule="">
  <p>{state.current?versionText(t,state.current):none}</p>
  {state.current?.note&&<p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{state.current.note}</p>}
  {state.next&&<p className="text-muted-foreground">{t('later',{rule:versionText(t,state.next)})}</p>}
  {earlier.length>0&&<details className="text-xs text-muted-foreground"><summary className="w-fit cursor-pointer">{t('versions')}</summary><ul className="mt-1 space-y-1">{earlier.map(version=><li key={version.id}>{versionText(t,version)}{version.note?` ${version.note}`:''}</li>)}</ul></details>}
 </div>;
}

function RuleForm({view,companyId,state,save,aside}:{view:ReplacementRuleView;companyId:string|null;state:ReplacementRuleState;save:Save;/** Stands left of the buttons. */aside?:ReactNode}){
 const t=useTranslations('replacementHoliday.rule'),labels=useActionFeedbackLabels(),errorText=useDatabaseErrorText(),router=useRouter(),group=useId();
 // An effect that is running, or still good, is the one HR was working on before the page was opened again.
 const kept=view.effect&&(view.effect.active||view.effect.current)&&view.effect.choice?.companyId===companyId?view.effect.choice:null;
 const isOn=!!state.current?.confirmed;
 const [action,setAction]=useState<ReplacementRuleAction>(kept?.action??(companyId===null&&!isOn?'off':'on'));
 const [date,setDate]=useState(kept?.effectiveFrom??''),[mode,setMode]=useState<ReplacementRestMode>(state.current?.restMode??'scheduled_rest');
 const [busy,setBusy]=useState<ReplacementRuleIntent|null>(null),sending=useRef(false);
 const [asked,setAsked]=useState<ReplacementRuleChoice|null>(null),[stay,setStay]=useState<{date:string;days:number|null}|null>(null);
 usePendingAction(busy==='save',labels.saving);

 const last=view.lastSaved[companyId??''],from=last&&last>=view.earliest?addHolidayDays(last,1):view.earliest,dateOk=date>=from&&date<=view.latest;
 const choice:ReplacementRuleChoice={companyId,action,effectiveFrom:date};
 const effect=view.effect?.choice&&sameRuleChoice(view.effect.choice,choice)?view.effect:null;
 const ready=!!effect?.result&&effect.current,running=!!effect?.active||!effect&&!!asked&&sameRuleChoice(asked,choice);
 const post=(intent:ReplacementRuleIntent)=>{
  const form=new FormData();
  for(const [name,value] of Object.entries({intent,companyId:companyId??'',action,effectiveFrom:date,restMode:action==='on'?mode:'',jobId:effect?.jobId??''}))form.set(name,value);
  return save(form);
 };
 const tell=(error:unknown)=>{if(!isHandledActionRedirect(error))toast.error(labels.uncertain);};
 const press=async(intent:'effect'|'save')=>{
  // The second press of a double click arrives before the button is drawn as busy.
  if(sending.current)return;
  sending.current=true;setBusy(intent);
  try{
   const reply=await post(intent);
   if(!reply.ok)toast.error(errorText(reply.message));
   else if(intent==='effect')setAsked(choice);
   else{toast.success(action==='off'?t('savedOff',{date:formatDmy(date)}):t('saved'));setDate('');setAsked(null);}
   redrawPageKeepingFrame(router);
  }catch(error){tell(error);}
  finally{sending.current=false;setBusy(null);}
 };
 // How many assigned days stay is read for the date that is chosen, before the button can be pressed.
 const count=useRef(post);count.current=post;
 const wantsCount=action==='off'&&dateOk;
 useEffect(()=>{
  if(!wantsCount)return;
  let current=true;
  count.current('stay').then(reply=>{if(current)setStay({date,days:reply.ok?reply.days??0:null});},()=>{if(current)setStay({date,days:null});});
  return()=>{current=false;};
 },[wantsCount,date]);
 const counted=stay?.date===date?stay:null;

 const years=[-1,0,1].map(n=>String(Number(view.today.slice(0,4))+n)),modes=effect?.result?.modes??null,headline=modes?effectHeadlineYear(modes,view.today):years[2];
 const shown=ready&&modes?modes[action==='follow'?'follow':mode]??{}:null;
 const status=!dateOk?'choose':running?'running':ready?'ready':effect?.result?'old':effect&&!effect.active?'failed':'idle';
 const range={from:formatDmy(from),to:formatDmy(view.latest)};
 const card=(value:ReplacementRestMode,label:string,hint:string)=>{
  const year=ready&&modes?modes[value]?.[headline]??EMPTY_EFFECT_YEAR:null;
  const words=(at:{employees:number;days:number})=>t.rich('effect',{year:headline,employees:at.employees,days:at.days,b:chunks=><strong className="font-semibold">{chunks}</strong>});
  return <label className="flex cursor-pointer gap-3 rounded-lg border border-border p-3.5 has-[:checked]:border-primary has-[:checked]:bg-primary/5 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring/40">
   <input type="radio" name={group} value={value} checked={mode===value} onChange={()=>setMode(value)} className="mt-0.5 size-4 shrink-0 accent-primary"/>
   <span className="min-w-0 text-sm"><span className="block font-semibold">{label}</span><span className="block text-xs text-muted-foreground">{hint}</span>
    <span className="mt-2 block tabular-nums"><SameSpace show={year?'known':'none'} options={[{key:'none',text:<span className="text-muted-foreground">{t('effectNone')}</span>},{key:'known',text:year?words(year):null},room(words({employees:88888,days:88888}))]}/></span></span>
  </label>;
 };
 const button=action==='follow'?t('saveFollow'):companyId===null?t(action==='off'?'switchOffAll':isOn?'changeAll':'switchOnAll'):t(action==='off'?'switchOffOne':isOn?'changeOne':'switchOnOne');

 return <div className="mt-3 space-y-4">
  <BulkJobWatch running={running}/>
  {companyId===null
   ?<Switch variant="status" label={<span className="font-semibold">{t('move')}</span>} checked={action==='on'} onCheckedChange={checked=>setAction(checked?'on':'off')}/>
   :<fieldset><legend className="mb-1.5 text-sm font-semibold">{t('applies')}</legend><div className="space-y-1.5 text-sm">
     {(['on',...(state.versions.length?['follow' as const]:[]),'off'] as const).map(value=><label key={value} className="flex w-fit cursor-pointer items-start gap-2"><input type="radio" name={`${group}-applies`} value={value} checked={action===value} onChange={()=>setAction(value)} className="mt-0.5 size-4 shrink-0 accent-primary"/>{t(value==='on'?'appliesOwn':value==='follow'?'appliesAll':'appliesNone')}</label>)}
    </div></fieldset>}
  {action==='off'&&!isOn&&!state.next?.confirmed&&companyId===null?aside:<>
   <div className="flex flex-wrap items-end gap-x-5 gap-y-2">
    <div className="w-56 max-w-full"><span className="mb-1.5 block text-xs font-semibold">{t(action==='off'?'offFrom':'startDate')}</span>
     <DateField value={date} min={from} max={view.latest} label={t(action==='off'?'offFrom':'startDate')} emptyText={t('chooseDate')} onChange={event=>setDate(event.target.value)} className={cn(inputCls,'max-sm:h-11 pointer-coarse:h-11')}/></div>
    <p className="min-w-0 flex-[1_1_20rem] pb-2 text-xs text-muted-foreground">{t(action==='off'?'offHint':'startHint')}</p>
   </div>
   {action==='on'&&<fieldset><legend className="mb-1.5 text-xs font-semibold">{t('restDays')}</legend><div className="grid gap-3 lg:grid-cols-2">{card('scheduled_rest',t('every'),t('everyHint'))}{card('last_weekly_rest',t('last'),t('lastHint'))}</div></fieldset>}
   {action!=='off'&&<EffectTable t={t} years={years} from={date} effect={shown}/>}
   <p role="status" className="text-sm" data-rule-status={action==='off'?undefined:status}>{action==='off'
    ?<SameSpace show={!dateOk?'choose':!counted?'counting':counted.days===null?'uncounted':'stay'} options={[{key:'choose',text:t('chooseBetween',range)},{key:'counting',text:t('stayCounting')},{key:'uncounted',text:t('stayUnknown')},{key:'stay',text:t('stay',{count:counted?.days??0,date:formatDmy(date||from)})},room(t('stay',{count:88888,date:formatDmy(date||from)}))]}/>
    :<SameSpace show={status} options={[{key:'choose',text:t('chooseBetween',range)},{key:'idle',text:t('effectFirst')},{key:'running',text:t('effectRunning',{percent:effect?.percent??0})},{key:'ready',text:t('effectReady')},{key:'old',text:t('effectOld')},{key:'failed',text:t('effectFailed')},room(t('effectRunning',{percent:100}))]}/>}</p>
   <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">{aside}<div className="ml-auto flex flex-wrap justify-end gap-2">
    {action!=='off'&&<SteadyButton busy={busy==='effect'} kind="processing" disabled={!dateOk||running||ready||busy==='save'} className={cn(btnGhost,'disabled:opacity-50')} onClick={()=>void press('effect')}>{t('showEffect')}</SteadyButton>}
    <SteadyButton busy={busy==='save'} disabled={!dateOk||busy==='effect'||(action==='off'?counted?.days==null:!ready)} className={btnPrimary} onClick={()=>void press('save')}>{button}</SteadyButton>
   </div></div>
  </>}
 </div>;
}

/** What the choice does in last year, this year and the next: always the same three rows, filled in when the effect is there. */
function EffectTable({t,years,from,effect}:{t:Texts;years:readonly string[];from:string;effect:ReplacementEffectYears|null}){
 const fields=['employees','days','given','moved','takenBack','review','leave'] as const;
 return <div className="overflow-hidden rounded-md border border-border" data-effect-table=""><StackedTable label={t('tableTitle')} wrapHeadings>
  <StackedHead><StackedTh>{t('columns.year')}</StackedTh>{fields.map(field=><StackedTh key={field} className="text-right">{t(`columns.${field}`)}</StackedTh>)}</StackedHead>
  <StackedBody>{years.map(year=>{
   const known=effect&&year>=from.slice(0,4)?effect[year]??EMPTY_EFFECT_YEAR:null;
   return <StackedRow key={year} className="@max-3xl:px-3"><StackedTd role="title" label={t('columns.year')}><span className="font-medium tabular-nums">{year}</span></StackedTd>
    {fields.map(field=><StackedTd key={field} label={t(`columns.${field}`)} className="tabular-nums @3xl:text-right">{known?known[field].toLocaleString('en-MY'):'–'}</StackedTd>)}</StackedRow>;
  })}</StackedBody>
 </StackedTable></div>;
}
