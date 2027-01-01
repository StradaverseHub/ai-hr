'use client';
/** 274894d1 — the save buttons of the roster's forms: Edit, Generate and Copy. They stand inside the server's own <form> and post its
 *  fields themselves, so a change that moves a public holiday is asked about on this page, with everything that was filled in still
 *  there. Without scripts the same button posts the form, and the action answers with a redirect as it always did. */
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
import {toast} from 'sonner';
import type {MouseEvent,ReactNode} from 'react';
import {copyRosterAction,generateRosterAction,rowAssignAction,type RosterCommandReply} from '@/app/roster/actions';
import {SteadySubmit} from '@/components/ui/steady-submit';
import {ACTION_NAVIGATION_FIELD,inAppHref} from '@/lib/action-navigation';
import {REPLACEMENT_ANSWER_FIELD} from '@/lib/roster-replacement';
import {useRosterReplacementQuestion} from './roster-replacement-dialog';
import {useRosterChangeFeedback} from './roster-replacement-feedback';

/** The form of the pressed button, when the browser finds it complete (it shows its own message otherwise). The press never submits it. */
function completeForm(event:MouseEvent<HTMLButtonElement>):HTMLFormElement|null{
 const form=event.currentTarget.form;event.preventDefault();
 return form?.reportValidity()?form:null;
}

export function RosterCommandSubmit({command,className,children}:{command:'generate'|'copy';className?:string;children:ReactNode}){
 const router=useRouter(),{run,dialog}=useRosterReplacementQuestion(),{tellFailure}=useRosterChangeFeedback();
 const press=(event:MouseEvent<HTMLButtonElement>)=>{
  const form=completeForm(event);if(!form)return;
  const data=new FormData(form);data.set(ACTION_NAVIGATION_FIELD,'client');
  const send=command==='generate'?generateRosterAction:copyRosterAction;
  return run<Exclude<RosterCommandReply,void>|Record<string,never>>({rest:false,past:0,
   post:async({confirmed})=>{if(confirmed)data.set(REPLACEMENT_ANSWER_FIELD,confirmed);return await send(data)||{};},
   settled:reply=>{
    if('error' in reply){toast.error(reply.error);return;}
    const href='navigate' in reply?inAppHref(reply.navigate):null;if(href)router.push(href);
   },
   failed:tellFailure});
 };
 return <><SteadySubmit kind={command==='generate'?'generating':'saving'} className={className} onClick={press}>{children}</SteadySubmit>{dialog}</>;
}

export function RosterRowSubmit({today,className,children}:{today:string;className?:string;children:ReactNode}){
 const t=useTranslations('roster'),router=useRouter(),{run,dialog}=useRosterReplacementQuestion(),{tellFailure,tellNotes}=useRosterChangeFeedback();
 const press=(event:MouseEvent<HTMLButtonElement>)=>{
  const form=completeForm(event);if(!form)return;
  const data=new FormData(form),shiftDates=data.getAll('shiftDates').map(String).filter(Boolean),brush=String(data.get('brush')??''),employmentId=String(data.get('employmentId')??'');
  if(!shiftDates.length){toast.error(t('rowEditNoDates'));return;}
  // The page already says how many of the ticked dates are past, so they alone do not open the dialog; in it they are named again.
  return run({rest:brush==='rest',past:shiftDates.filter(date=>date<=today).length,
   post:({confirmed})=>rowAssignAction({employmentId,shiftDates,brush,...(confirmed?{confirmed}:{})}),
   settled:reply=>{
    if(!reply.ok){toast.error(reply.error);return;}
    tellNotes(reply.notes??[]);
    const list=new URLSearchParams(String(data.get('listQuery')??''));list.set('rowSaved',String(shiftDates.length));
    router.push(`/roster?${list}`);
   },
   failed:tellFailure});
 };
 return <><SteadySubmit className={className} onClick={press}>{children}</SteadySubmit>{dialog}</>;
}
