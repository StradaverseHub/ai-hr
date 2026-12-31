'use client';
/** 274894d1 — the question before a roster change moves a public holiday: one sentence for one, one list for many, one Confirm.
 *
 * The server decides whether there is a question (core/roster-replacement-holidays.ts). This dialog shows its answer, together with the
 * question about days that are today or earlier, so HR is never asked twice. Confirm sends the digest of what was shown; an answer that
 * is different by then comes back as the new question. Cancel and Escape send nothing.
 *
 * A native modal <dialog>: the page behind keeps its place, and the focus goes back to the cell or button it came from. */
import {useCallback,useEffect,useId,useRef,useState,type ReactNode} from 'react';
import {useTranslations} from 'next-intl';
import {useActionFeedbackLabels,usePendingAction} from '@/components/action-feedback';
import {EmployeeCode,btnGhost,btnPrimary} from '@/components/ui';
import {SameSpace} from '@/components/ui/same-space';
import {StackedBody,StackedHead,StackedRow,StackedTable,StackedTd,StackedTh} from '@/components/ui/stacked-table';
import {formatDmy} from '@/lib/date-display';
import {REPLACEMENT_SKIP_KEYS,replacementReasonText,skippedDaysText,type ReplacementReasonTexts} from '@/lib/replacement-holiday-text';
import {REPLACEMENT_WAITING_REASONS,type RosterReplacementQuestion,type RosterReplacementRow} from '@/lib/roster-replacement';

/** What a roster save answers while it waits for HR. Nothing was written. */
export type ReplacementAsked={question:RosterReplacementQuestion};
/** What the second post carries. `ask` only asks: a past day has a question of its own, on the same dialog. */
export type ReplacementAnswer={confirmed?:string;ask?:boolean};
export const isReplacementAsked=(reply:object):reply is ReplacementAsked=>'question' in reply&&!!reply.question;

type Press<R extends object>={
 post:(answer:ReplacementAnswer)=>Promise<R|ReplacementAsked>;
 /** A rest day is being set: the list says so. */rest:boolean;
 /** How many of the days are today or earlier. */past:number;/** Ask even when no public holiday moves. */ask?:boolean;
 /** The dialog opens: take back what the screen painted ahead. */asked?:()=>void;
 cancelled?:()=>void;settled:(reply:Exclude<R,ReplacementAsked>)=>void;/** No answer came: the change may or may not be saved. */failed:(error:unknown)=>void;
};
type Open={id:number;question:RosterReplacementQuestion;rest:boolean;past:number;/** Where the focus goes back to. */opener:Element|null;cancelled?:()=>void;send:(digest:string)=>Promise<{question:RosterReplacementQuestion}|{done:()=>void}>};

/** Sends a roster change and asks when the server says so. `run` ends with the first answer: saved, refused, or the dialog is open. */
export function useRosterReplacementQuestion():{run:<R extends object>(press:Press<R>)=>Promise<void>;dialog:ReactNode}{
 const [open,setOpen]=useState<Open[]>([]),ids=useRef(0);
 const run=useCallback(async<R extends object>({post,rest,past,ask,asked,cancelled,settled,failed}:Press<R>)=>{
  const send=async(answer:ReplacementAnswer):Promise<{question:RosterReplacementQuestion}|{done:()=>void}>=>{
   try{const reply=await post(answer);return isReplacementAsked(reply)?{question:reply.question}:{done:()=>settled(reply as Exclude<R,ReplacementAsked>)};}
   catch(error){return {done:()=>failed(error)};}
  };
  const opener=document.activeElement,first=await send(ask?{ask:true}:{});
  if('done' in first){first.done();return;}
  asked?.();
  const id=++ids.current;
  setOpen(list=>[...list,{id,question:first.question,rest,past,opener,cancelled,send:digest=>send({confirmed:digest})}]);
 },[]);
 const end=useCallback((id:number)=>setOpen(list=>list.filter(one=>one.id!==id)),[]);
 const again=useCallback((id:number,question:RosterReplacementQuestion)=>setOpen(list=>list.map(one=>one.id===id?{...one,question}:one)),[]);
 return {run,dialog:<RosterReplacementDialog open={open[0]??null} end={end} again={again}/>};
}

function RosterReplacementDialog({open,end,again}:{open:Open|null;end:(id:number)=>void;again:(id:number,question:RosterReplacementQuestion)=>void}){
 const t=useTranslations('roster.replacement'),labels=useActionFeedbackLabels(),titleId=useId(),dialog=useRef<HTMLDialogElement>(null),opener=useRef<Element|null>(null);
 const [busy,setBusy]=useState(false),working=useRef(false);
 usePendingAction(busy,labels.saving);
 // Set-up only shows or closes it: the page around the dialog is not drawn again and does not move.
 useEffect(()=>{
  const element=dialog.current;if(!element)return;
  if(open){
   opener.current=open.opener;
   if(!element.open){if(typeof element.showModal==='function')element.showModal();else element.setAttribute('open','');}
  }else if(element.open){
   if(typeof element.close==='function')element.close();else element.removeAttribute('open');
   // A button that was waiting (disabled) when the dialog opened had lost the focus by then, so the browser cannot give it back itself.
   const {activeElement}=document;
   if((!activeElement||activeElement===document.body||element.contains(activeElement))&&opener.current instanceof HTMLElement)opener.current.focus({preventScroll:true});
  }
 },[open]);
 const cancel=()=>{if(!open||working.current)return;end(open.id);open.cancelled?.();};
 const confirm=async()=>{
  // The second press of a double click arrives before the button is drawn as busy.
  if(!open||working.current)return;
  working.current=true;setBusy(true);
  const answer=await open.send(open.question.digest);
  working.current=false;setBusy(false);
  if('question' in answer)again(open.id,answer.question);else{end(open.id);answer.done();}
 };
 const wide=!!open&&open.question.rows.length+open.question.notes.length>1;
 return <dialog ref={dialog} aria-labelledby={titleId} data-replacement-question onCancel={event=>{event.preventDefault();cancel();}} onClose={()=>{if(!dialog.current?.open)cancel();}}
  className={`m-auto w-[calc(100vw-1.5rem)] ${wide?'max-w-4xl':'max-w-md'} overflow-hidden rounded-lg border border-border bg-card p-0 text-foreground shadow-xl backdrop:bg-black/40`}>
  {open&&<div className="flex max-h-[min(92dvh,56rem)] flex-col">
   <Question key={open.id} open={open} titleId={titleId} wide={wide}/>
   <div className="flex shrink-0 flex-wrap justify-end gap-2 px-5 pb-5 pt-4">
    <button type="button" className={`${btnGhost} aria-disabled:opacity-50`} aria-disabled={busy||undefined} onClick={cancel}>{t('cancel')}</button>
    <button type="button" className={btnPrimary} aria-disabled={busy||undefined} aria-busy={busy||undefined} onClick={()=>void confirm()}>
     <SameSpace center show={busy?'busy':'idle'} options={[{key:'idle',text:t('confirm')},{key:'busy',text:<><span className="action-spinner" aria-hidden="true" style={busy?undefined:{animation:'none'}}/>{labels.saving}</>}]}/>
    </button>
   </div>
  </div>}
 </dialog>;
}

const bold=(chunks:ReactNode)=><strong className="whitespace-nowrap font-semibold">{chunks}</strong>;
function Question({open:{question,rest,past},titleId,wide}:{open:Open;titleId:string;wide:boolean}){
 const t=useTranslations('roster.replacement'),tr=useTranslations('roster'),holidayT=useTranslations('replacementHoliday') as unknown as ReplacementReasonTexts;
 const {rows,notes}=question,given=rows.every(row=>row.kind==='assign');
 const title=!rows.length?t('titlePast'):wide?t(given?'titleMany':'titleChanges',{count:rows.length,review:notes.length}):t(rows[0].kind==='move'?'titleMove':rows[0].kind==='takeBack'?'titleBack':'title');
 return <>
  <h2 id={titleId} className="shrink-0 px-5 pt-5 text-base font-semibold">{title}</h2>
  <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 pt-2 text-sm leading-relaxed" tabIndex={wide?0:undefined} role={wide?'group':undefined} aria-labelledby={wide?titleId:undefined}>
   {question.changed&&<p role="alert" className="font-medium">{t('changed')}</p>}
   {!wide&&rows.length>0&&<OneAnswer row={rows[0]}/>}
   {past>0&&<p>{rows.length?t('past',{count:past}):tr('pastConfirm',{count:past})}</p>}
   {!wide&&notes.length>0&&<p className="text-muted-foreground">{replacementNoteText(t,holidayT,notes[0])}</p>}
   {wide&&<><p className="text-muted-foreground">{rows.length?t(rest&&given?'leadRest':'lead',{count:question.employees}):t('notes',{count:notes.length})}</p><AnswerList rows={[...rows,...notes]}/></>}
  </div>
 </>;
}

function OneAnswer({row}:{row:RosterReplacementRow}){
 const t=useTranslations('roster.replacement'),holidayT=useTranslations('replacementHoliday') as unknown as ReplacementReasonTexts;
 const words={holiday:formatDmy(row.holidayDate),name:row.holidayName,from:formatDmy(row.from),date:formatDmy(row.to),b:bold};
 const noRestDay=row.reason==='original_working_day'||row.reason==='original_off_day';
 return <>
  <p>{row.kind==='takeBack'?noRestDay?t.rich('backWork',words):t.rich('back',{...words,reason:replacementReasonText(holidayT,{reason:row.reason,kept:row.to,proposed:row.proposed})}):row.kind==='move'?t.rich('move',words):t.rich(row.skipped.length?'assignSkipped':'assign',words)}</p>
  {row.to&&row.skipped.length>0&&<table className="w-full text-sm"><caption className="sr-only">{t('dates')}</caption><tbody className="divide-y divide-border border-b border-border">
   {row.skipped.map(day=><tr key={day.date}><th scope="row" className="w-px whitespace-nowrap py-1.5 pl-2 pr-6 text-left font-normal">{formatDmy(day.date)}</th><td className="py-1.5 pr-2">{t(REPLACEMENT_SKIP_KEYS[day.kind])}</td></tr>)}
   <tr className="font-semibold"><th scope="row" className="w-px whitespace-nowrap py-1.5 pl-2 pr-6 text-left">{formatDmy(row.to)}</th><td className="py-1.5 pr-2">{t('chosen')}</td></tr>
  </tbody></table>}
 </>;
}

type Texts=ReturnType<typeof useTranslations<'roster.replacement'>>;
/** One line about a public holiday the change leaves without a new day, and why. */
export function replacementNoteText(t:Texts,holidayT:ReplacementReasonTexts,row:RosterReplacementRow):string{
 const words={holiday:formatDmy(row.holidayDate),name:row.holidayName,reason:replacementReasonText(holidayT,{reason:row.reason,kept:row.to,proposed:row.proposed})};
 return row.to?t('noteKept',{...words,date:formatDmy(row.to)}):t('note',words);
}

const PAGE=50;
function AnswerList({rows}:{rows:readonly RosterReplacementRow[]}){
 const t=useTranslations('roster.replacement'),pt=useTranslations('pagination'),holidayT=useTranslations('replacementHoliday') as unknown as ReplacementReasonTexts;
 const [page,setPage]=useState(0),pages=Math.ceil(rows.length/PAGE),at=Math.min(page,pages-1),shown=rows.slice(at*PAGE,(at+1)*PAGE);
 const note=(row:RosterReplacementRow)=>{
  const reason=replacementReasonText(holidayT,{reason:row.reason,kept:row.to,proposed:row.proposed});
  if(row.kind==='review')return REPLACEMENT_WAITING_REASONS.includes(row.reason)?`${reason}.`:`${reason}. ${t('hrDecides')}`;
  return [...(row.from&&row.to?[t('before',{date:formatDmy(row.from)})]:row.from?[`${t('before',{date:formatDmy(row.from)})}. ${reason}`]:[]),...(row.to&&row.skipped.length?[skippedDaysText(t as never,row.skipped)]:[])].join('. ');
 };
 return <div className={pages>1?'flex min-h-[55dvh] flex-col justify-between gap-3':undefined}>
  <StackedTable label={t('colReplacement')} wrapHeadings>
   <StackedHead><StackedTh>{t('colEmployee')}</StackedTh><StackedTh>{t('colHoliday')}</StackedTh><StackedTh>{t('colReplacement')}</StackedTh><StackedTh>{t('colNote')}</StackedTh></StackedHead>
   <StackedBody>{shown.map(row=><StackedRow key={`${row.employmentId}|${row.holidayId}`}>
    <StackedTd role="title" label={t('colEmployee')}><span className="font-medium">{row.name}</span> <EmployeeCode code={row.code}/></StackedTd>
    <StackedTd label={t('colHoliday')}><span className="whitespace-nowrap tabular-nums">{formatDmy(row.holidayDate)}</span><span className="block text-xs text-muted-foreground">{row.holidayName}</span></StackedTd>
    <StackedTd label={t('colReplacement')}><span className="whitespace-nowrap font-semibold tabular-nums">{row.to?formatDmy(row.to):row.kind==='takeBack'?t('takenBack'):t('none')}</span></StackedTd>
    <StackedTd role="full" label={t('colNote')}><span className="text-xs text-muted-foreground">{note(row)}</span></StackedTd>
   </StackedRow>)}</StackedBody>
  </StackedTable>
  {pages>1&&<nav className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground"><span className="tabular-nums">{pt('range',{from:at*PAGE+1,to:Math.min(rows.length,(at+1)*PAGE),total:rows.length})}</span>
   <span className="flex gap-2"><button type="button" className={btnGhost} disabled={at===0} onClick={()=>setPage(at-1)}>{pt('previous')}</button><button type="button" className={btnGhost} disabled={at===pages-1} onClick={()=>setPage(at+1)}>{pt('next')}</button></span></nav>}
 </div>;
}
