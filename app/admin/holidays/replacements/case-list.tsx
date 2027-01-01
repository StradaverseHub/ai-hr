'use client';
/** 274894d1 — the list of Replacement public holidays: search and filters, one row for each public holiday on a rest day, HR's decision on
 *  one, and its history. The rows and who may see them are the server's (core/replacement-holiday-cases.ts); the view is the address. */
import Link from 'next/link';
import {useEffect,useId,useRef,useState,useTransition,type ReactNode,type RefObject} from 'react';
import {usePathname,useRouter,useSearchParams} from 'next/navigation';
import {useTranslations} from 'next-intl';
import {toast} from 'sonner';
import {useActionFeedbackLabels,usePendingAction} from '@/components/action-feedback';
import {useDatabaseErrorText} from '@/components/database-error-text';
import {Badge,Card,EmployeeCode,Field,btnGhost,btnPrimary,inputCls,tableDateCls} from '@/components/ui';
import {ChoiceSelect} from '@/components/ui/choice-select';
import {DateField} from '@/components/ui/date-field';
import {Drawer} from '@/components/ui/drawer';
import {ModalDialog} from '@/components/ui/modal-dialog';
import {StackedBody,StackedHead,StackedRow,StackedTable,StackedTd,StackedTh} from '@/components/ui/stacked-table';
import {SteadyButton} from '@/components/ui/steady-button';
import {isHandledActionRedirect} from '@/lib/action-feedback-result';
import {redrawPageKeepingFrame} from '@/lib/action-navigation';
import {formatDmy,formatDmyTime} from '@/lib/date-display';
import {addHolidayDays} from '@/lib/holiday-replacement';
import {pageHref} from '@/lib/pagination';
import {REPLACEMENT_HISTORY_PARAM,REPLACEMENT_RESULTS,replacementListParams,replacementWaitsFor,type ReplacementAdjustIntent,type ReplacementAdjustReply,type ReplacementCaseRow,type ReplacementHistory,type ReplacementHistoryEntry,type ReplacementListFilters,type ReplacementResult,type ReplacementResultFilter} from '@/lib/replacement-holiday-list';
import {dayUsedText} from '@/lib/day-type-text';
import {replacementReasonText,skippedDaysText,type ReplacementReasonTexts} from '@/lib/replacement-holiday-text';
import {applicationStatusHref,parseApplicationStatusQuery} from '@/lib/leave-application-status';
import {REPLACEMENT_LIST_PATH} from '@/lib/roster-replacement';
import {cn} from '@/lib/utils';

type Choice={value:string;label:string};
const linkCls='rounded-sm font-medium text-primary underline underline-offset-4 outline-none hover:no-underline focus-visible:ring-2 focus-visible:ring-ring';
/** How long typing may pause before the list is searched. */
const SEARCH_PAUSE_MS=600;
/** Eight columns: on a laptop the gaps between them are narrower, and a little narrower again in Tamil, as in Leave › Application History,
 *  so Adjust and History stay on the screen. */
const listCls=cn('@3xl:@max-5xl:[&_:is(td,th):not(:first-child)]:pl-2! @3xl:@max-5xl:[&_:is(td,th):not(:last-child)]:pr-2!',
 '@3xl:@max-5xl:[&:lang(ta)_:is(td,th):not(:first-child)]:pl-1.5! @3xl:@max-5xl:[&:lang(ta)_:is(td,th):not(:last-child)]:pr-1.5!');

export function ReplacementCases({rows,filters,companies,years,size,history,adjust,statement,children}:{
 rows:readonly ReplacementCaseRow[];filters:ReplacementListFilters;companies:readonly Choice[];years:readonly string[];/** Rows per page, kept when the filters change. */size:string;
 /** The case the address names, or null when there is none to show. */history:ReplacementHistory|null;
 adjust:(formData:FormData)=>Promise<ReplacementAdjustReply>;/** What is always done, above the filters. */statement:ReactNode;/** The pager. */children:ReactNode;
}){
 const t=useTranslations('replacementHoliday.list'),tDay=useTranslations('dayType'),router=useRouter(),[busy,start]=useTransition(),[adjusting,setAdjusting]=useState<{row:ReplacementCaseRow;opener:Element|null}|null>(null);
 const pathname=usePathname(),params=useSearchParams(),inAddress=params.get(REPLACEMENT_HISTORY_PARAM);
 const [asked,setAsked]=useState<string|null>(null),[closed,setClosed]=useState<string|null>(null);
 const open=inAddress!==null&&inAddress!==closed?inAddress:asked;
 const addressWith=(id:string|null)=>{const next=new URLSearchParams(params.toString());if(id)next.set(REPLACEMENT_HISTORY_PARAM,id);else next.delete(REPLACEMENT_HISTORY_PARAM);const query=next.toString();return query?`${pathname}?${query}`:pathname;};
 const openHistory=(id:string)=>{setClosed(null);setAsked(id);start(()=>router.push(addressWith(id),{scroll:false}));};
 const closeHistory=()=>{setClosed(open);setAsked(null);if(inAddress)window.history.replaceState(null,'',addressWith(null));};
 const show=(next:ReplacementListFilters)=>start(()=>router.push(pageHref(REPLACEMENT_LIST_PATH,{...replacementListParams(next),size}),{scroll:false}));
 const filtered=Object.keys(filters).length>0;
 return <Card data-replacement-cases="">
  {/* Atelier draws a card's filters and pager before the rest of it; the sentence stays above them. */}
  {statement&&<div className="px-4 pt-4 atelier:-order-3!">{statement}</div>}
  <CaseFilters filters={filters} companies={companies} years={years} show={show} busy={busy}/>
  {children}
  <StackedTable label={t('title')} wrapHeadings tableClassName={listCls} className={cn('transition-opacity',busy&&'opacity-60')}>
   <StackedHead><StackedTh>{t('employee')}</StackedTh><StackedTh>{t('holiday')}</StackedTh><StackedTh>{t('replacement')}</StackedTh><StackedTh>{tDay('used')}</StackedTh><StackedTh>{t('result')}</StackedTh><StackedTh>{t('reason')}</StackedTh><StackedTh>{t('at')}</StackedTh><StackedTh><span className="sr-only">{t('actions')}</span></StackedTh></StackedHead>
   <StackedBody>{rows.map(row=><StackedRow key={row.id} id={`case-${row.id}`} className="@max-3xl:px-4">
    <StackedTd role="title" label={t('employee')}><span className="block font-medium [overflow-wrap:anywhere]">{row.name}</span><EmployeeCode code={row.code}/></StackedTd>
    <StackedTd label={t('holiday')}><span className={tableDateCls}>{formatDmy(row.sourceDate)}</span><span className="block text-xs text-muted-foreground">{row.sourceName}</span></StackedTd>
    <StackedTd label={t('replacement')}>{row.replacementDate?<span className={cn('font-medium',tableDateCls)}>{formatDmy(row.replacementDate)}</span>:null}
     {row.proposedDate?<span className="block text-muted-foreground">{t.rich('proposed',{date:()=><span className={tableDateCls}>{formatDmy(row.proposedDate)}</span>})}</span>:row.replacementDate?null:<span className="text-muted-foreground">{t(row.result==='none'?'nothing':'noneYet')}</span>}</StackedTd>
    <StackedTd label={tDay('used')}><CaseDays row={row}/></StackedTd>
    <StackedTd label={t('result')}><ResultBadge result={row.result}/></StackedTd>
    <StackedTd label={t('reason')}><CaseReason row={row}/></StackedTd>
    <StackedTd label={t('at')}><span className={tableDateCls}>{formatDmyTime(row.at)}</span></StackedTd>
    <StackedTd role="full" label=""><span className="flex flex-wrap gap-x-4 gap-y-1 @3xl:flex-col">
     <button type="button" className={cn(linkCls,'w-fit text-left')} aria-label={t('adjustOf',{employee:row.name,date:formatDmy(row.sourceDate)})} onClick={event=>setAdjusting({row,opener:event.currentTarget})}>{t('adjust')}</button>
     <button type="button" className={cn(linkCls,'w-fit text-left')} aria-label={t('historyOf',{employee:row.name,date:formatDmy(row.sourceDate)})} onClick={()=>openHistory(row.id)}>{t('history')}</button></span></StackedTd>
   </StackedRow>)}</StackedBody>
  </StackedTable>
  {rows.length===0&&<p className="px-4 py-8 text-center text-sm text-muted-foreground">{t(filtered?'noneMatch':'none')}</p>}
  <AdjustDialog open={adjusting} adjust={adjust} end={()=>setAdjusting(null)}/>
  <CaseHistory open={open} history={history} loading={busy} close={closeHistory}/>
 </Card>;
}

function CaseFilters({filters,companies,years,show,busy}:{filters:ReplacementListFilters;companies:readonly Choice[];years:readonly string[];show:(next:ReplacementListFilters)=>void;busy:boolean}){
 const t=useTranslations('replacementHoliday.list'),[search,setSearch]=useState(filters.q??''),timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
 // Back, Forward and a link from the roster change the filters under the boxes: they follow.
 const [shown,setShown]=useState(filters.q??'');
 if(shown!==(filters.q??'')){setShown(filters.q??'');setSearch(filters.q??'');}
 useEffect(()=>()=>clearTimeout(timer.current),[]);
 const apply=(change:ReplacementListFilters)=>{
  clearTimeout(timer.current);
  const next={...filters,q:search.trim()||undefined,...change};
  show(Object.fromEntries(Object.entries(next).filter(([,value])=>value)) as ReplacementListFilters);
 };
 const type=(value:string)=>{setSearch(value);clearTimeout(timer.current);timer.current=setTimeout(()=>{if(value.trim()!==(filters.q??''))apply({q:value.trim()||undefined});},SEARCH_PAUSE_MS);};
 return <form role="search" aria-label={t('filters')} aria-busy={busy} onSubmit={event=>{event.preventDefault();apply({});}} className="@container border-b border-border p-4">
  <div className="grid gap-3 @min-[30rem]:grid-cols-2 @min-[56rem]:grid-cols-[1.4fr_1fr_1fr_1fr]">
   <Field label={t('search')}><input type="search" value={search} maxLength={100} onChange={event=>type(event.target.value)} placeholder={t('searchHint')} className={inputCls}/></Field>
   <Field label={t('company')}><ChoiceSelect options={companies} blank={t('allCompanies')} value={filters.company??''} onChange={value=>apply({company:value||undefined})} aria-label={t('company')} className={inputCls}/></Field>
   <Field label={t('result')}><select value={filters.result??''} onChange={event=>apply({result:(event.target.value||undefined) as ReplacementResultFilter|undefined})} className={inputCls}><option value="">{t('all')}</option>{REPLACEMENT_RESULTS.map(result=><option key={result} value={result}>{t(`results.${result}`)}</option>)}</select></Field>
   <Field label={t('year')}><select value={filters.year??''} onChange={event=>apply({year:event.target.value||undefined})} className={inputCls}><option value="">{t('all')}</option>{years.map(year=><option key={year} value={year}>{year}</option>)}</select></Field>
  </div>
 </form>;
}

const TONE={assigned:'success',hr:'warning',waiting:'default',none:'default'} as const satisfies Record<ReplacementResult,string>;
function ResultBadge({result}:{result:ReplacementResult}){const t=useTranslations('replacementHoliday.list');return <Badge variant={TONE[result]} className="whitespace-nowrap normal-case">{t(`results.${result}`)}</Badge>;}

/** "08-Nov: Rest day", and below it the replacement date, or what the day waits for. The year stands in the columns before. */
function CaseDays({row}:{row:ReplacementCaseRow}){
 const t=useTranslations('replacementHoliday.list'),tDay=useTranslations('dayType'),[source,...given]=row.days,waits=given.length?null:replacementWaitsFor(row.result);
 const line=({date,used}:(typeof row.days)[number])=><><span className="whitespace-nowrap tabular-nums">{formatDmy(date).slice(0,6)}</span>: {dayUsedText(tDay,used)}</>;
 return <span className="block" data-case-days=""><span className="block">{line(source)}</span>
  {given.map(day=><span key={day.date} className="block text-xs text-muted-foreground">{line(day)}</span>)}
  {waits&&<span className="block text-xs text-muted-foreground">{t(waits)}</span>}</span>;
}

type Explained=Pick<ReplacementCaseRow,'result'|'reason'|'manual'|'skipped'|'replacementDate'|'proposedDate'>;
/** Why the day is what it is: for a day the system gave, the days it passed over, otherwise the rest day itself. */
function useReason(){
 const t=useTranslations('replacementHoliday') as unknown as ReplacementReasonTexts,skippedT=useTranslations('roster.replacement');
 return (row:Explained):string=>row.result==='assigned'&&!row.manual&&row.skipped.length?skippedDaysText(skippedT as never,row.skipped):replacementReasonText(t,{reason:row.reason,kept:row.replacementDate,proposed:row.proposedDate});
}
function CaseReason({row}:{row:ReplacementCaseRow}){
 const t=useTranslations('replacementHoliday.list'),decided=useTranslations('replacementHoliday')('manual'),reason=useReason()(row);
 return <span className="block space-y-1">
  <span className="block">{reason}</span>
  {row.manual&&reason!==decided&&<span className="block text-xs text-muted-foreground">{decided}</span>}
  {row.manualReason&&<span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">{row.manualReason}</span>}
  {row.movedTo&&<span className="block text-xs text-muted-foreground">{t('movedTo',{date:formatDmy(row.movedTo)})}</span>}
  {row.leave.map(leave=><span key={leave.requestId} className="block text-xs text-amber-800 dark:text-amber-300" data-leave-on-day={leave.status}>{t(leave.status==='approved'?'leaveApproved':'leavePending',{from:formatDmy(leave.from),to:formatDmy(leave.to),same:leave.from===leave.to?'yes':'no'})} <Link href={leaveHref(row,leave.requestId,leave.status)} prefetch={false} className={linkCls}>{t('openLeave')}</Link></span>)}
 </span>;
}
const leaveHref=(row:ReplacementCaseRow,requestId:string,status:'pending'|'approved')=>applicationStatusHref(parseApplicationStatusQuery({status,...(row.code?{q:row.code}:{})}),{requestId});

type Adjusting={row:ReplacementCaseRow;opener:Element|null};
/** The dialog stays while its form comes and goes, so that the focus returns to the row it was opened from. */
function AdjustDialog({open,adjust,end}:{open:Adjusting|null;adjust:(formData:FormData)=>Promise<ReplacementAdjustReply>;end:()=>void}){
 const titleId=useId(),sending=useRef(false),cancel=()=>{if(!sending.current)end();};
 return <ModalDialog open={!!open} opener={open?.opener??null} onCancel={cancel} labelledBy={titleId} data-adjust-replacement="" className="max-w-xl">
  {open&&<AdjustForm key={open.row.id} row={open.row} titleId={titleId} sending={sending} adjust={adjust} cancel={cancel} end={end}/>}
 </ModalDialog>;
}
function AdjustForm({row,titleId,sending,adjust,cancel,end}:{row:ReplacementCaseRow;titleId:string;sending:RefObject<boolean>;adjust:(formData:FormData)=>Promise<ReplacementAdjustReply>;cancel:()=>void;end:()=>void}){
 const t=useTranslations('replacementHoliday.adjusting'),labels=useActionFeedbackLabels(),errorText=useDatabaseErrorText(),router=useRouter(),reason=useReason(),messageId=useId();
 const [date,setDate]=useState(row.replacementDate??row.proposedDate??''),[why,setWhy]=useState('');
 const [busy,setBusy]=useState<ReplacementAdjustIntent|null>(null),[refused,setRefused]=useState<Exclude<ReplacementAdjustReply,{ok:true}>|null>(null);
 usePendingAction(busy!==null,labels.saving);
 const send=async(intent:ReplacementAdjustIntent)=>{
  // The second press of a double click arrives before the button is drawn as busy.
  if(sending.current)return;
  sending.current=true;setBusy(intent);
  const form=new FormData();
  for(const [name,value] of Object.entries({intent,allocationId:row.id,date:intent==='adjust'?date:'',reason:why}))form.set(name,value);
  try{
   const reply=await adjust(form);
   if(!reply.ok){setRefused(reply);return;}
   end();toast.success(t(intent==='release'?'released':'saved'));redrawPageKeepingFrame(router);
  }catch(error){if(!isHandledActionRedirect(error))setRefused({ok:false,message:labels.uncertain});}
  finally{sending.current=false;setBusy(null);}
 };
 return <div className="flex max-h-[min(92dvh,56rem)] flex-col">
   <h2 id={titleId} className="shrink-0 px-5 pt-5 text-base font-semibold">{t('title')}</h2>
   <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pt-2 text-sm">
    <p><span className="font-medium">{row.name}</span> <EmployeeCode code={row.code}/><span className="block text-muted-foreground">{t('holiday',{date:formatDmy(row.sourceDate),name:row.sourceName})}</span></p>
    <div className="w-60 max-w-full"><span className="mb-1.5 block text-xs font-medium text-muted-foreground">{t('date')}</span>
     <DateField value={date} min={addHolidayDays(row.movedTo??row.sourceDate,1)} label={t('date')} emptyText={t('chooseDate')} onChange={event=>setDate(event.target.value)} className={cn(inputCls,'max-sm:h-11 pointer-coarse:h-11')}/></div>
    <Field label={t('reason')}><textarea value={why} onChange={event=>setWhy(event.target.value)} rows={3} maxLength={2000} required aria-describedby={messageId} className={cn(inputCls,'h-auto resize-y')}/></Field>
    {/* The answer takes the place of the hint, in a room of its own: nothing below it moves. */}
    <p id={messageId} role={refused?'alert':undefined} className={cn('h-24 overflow-y-auto text-sm',refused?'font-medium text-destructive':'text-muted-foreground')}>{refused
     ?<>{errorText(refused.message)}{refused.link&&<> <Link href={refused.link.href} className="font-medium underline underline-offset-4">{refused.link.label}</Link></>}</>
     :<>{row.result==='hr'&&<span className="block">{reason(row)}</span>}{t('hint')}</>}</p>
   </div>
   <div className="flex shrink-0 flex-wrap justify-end gap-2 px-5 pb-5 pt-3">
    {row.manual&&<SteadyButton busy={busy==='release'} className={btnGhost} onClick={()=>void send('release')}>{t('release')}</SteadyButton>}
    <SteadyButton busy={busy==='waive'} className={cn(btnGhost,'h-auto min-h-9')} onClick={()=>void send('waive')}>{t('waive')}</SteadyButton>
    <span className="ml-auto flex flex-wrap justify-end gap-2"><button type="button" className={cn(btnGhost,'aria-disabled:opacity-50')} aria-disabled={busy!==null||undefined} onClick={cancel}>{t('cancel')}</button>
    <SteadyButton busy={busy==='adjust'} className={btnPrimary} onClick={()=>void send('adjust')}>{t('save')}</SteadyButton></span>
   </div>
  </div>;
}

/** Every version of the case, newest first, beside the list. */
function CaseHistory({open,history,loading,close}:{open:string|null;history:ReplacementHistory|null;loading:boolean;close:()=>void}){
 const t=useTranslations('replacementHoliday.past'),found=history&&(open===null||history.id===open)?history:null;
 return <Drawer open={open!==null} onOpenChange={next=>{if(!next)close();}} title={t('title')} description={found?`${found.name}${found.code?` (${found.code})`:''}: ${formatDmy(found.sourceDate)}, ${found.sourceName}`:undefined}>
  {found?<ol className="space-y-4 text-sm" data-case-history="">{found.entries.map(entry=><HistoryEntry key={entry.id} entry={entry}/>)}</ol>:<p role="status" className="text-sm text-muted-foreground">{t(loading?'loading':'gone')}</p>}
 </Drawer>;
}
function HistoryEntry({entry}:{entry:ReplacementHistoryEntry}){
 const t=useTranslations('replacementHoliday.past'),tDay=useTranslations('dayType'),reason=useReason(),{from,to}=entry;
 const what=from===to?to?t('kept',{date:formatDmy(to)}):t('open'):!from?t('given',{date:formatDmy(to)}):!to?t('takenBack',{date:formatDmy(from)}):t('moved',{from:formatDmy(from),to:formatDmy(to)});
 return <li className="space-y-1 border-b border-border pb-4 last:border-0">
  <p className="text-xs text-muted-foreground"><span className="tabular-nums">{formatDmyTime(entry.at)}</span>, {entry.by??t('system')}</p>
  <p className="flex flex-wrap items-center gap-2 font-medium">{what} <ResultBadge result={entry.result}/></p>
  <p>{t('holiday',{date:formatDmy(entry.sourceDate),name:entry.sourceName})}</p>
  <p>{t('reason',{reason:reason({...entry,replacementDate:to,proposedDate:entry.proposed})})}</p>
  <p>{tDay('used')}: {entry.days.map((day,index)=><span key={day.date}>{index>0?', ':''}<span className="whitespace-nowrap tabular-nums">{formatDmy(day.date)}</span> {dayUsedText(tDay,day.used)}</span>)}</p>
  {entry.proposed&&<p>{t('proposed',{date:formatDmy(entry.proposed)})}</p>}
  {entry.manualReason&&<p className="[overflow-wrap:anywhere]">{entry.manualReason}</p>}
 </li>;
}
