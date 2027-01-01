'use client';
/** 274894d1 — what a roster screen says after a save, without moving anything on it: public holidays that got no replacement public
 *  holiday, with the reason and the way to the list, and a save whose answer never came. */
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
import {toast} from 'sonner';
import {useActionFeedbackLabels} from '@/components/action-feedback';
import {isHandledActionRedirect} from '@/lib/action-feedback-result';
import type {ReplacementReasonTexts} from '@/lib/replacement-holiday-text';
import {replacementListHref,type RosterReplacementRow} from '@/lib/roster-replacement';
import {replacementNoteText} from './roster-replacement-dialog';

export function useRosterChangeFeedback(){
 const t=useTranslations('roster.replacement'),holidayT=useTranslations('replacementHoliday') as unknown as ReplacementReasonTexts,labels=useActionFeedbackLabels(),router=useRouter();
 return {
  tellNotes(notes:readonly RosterReplacementRow[]){
   if(!notes.length)return;
   const [first]=notes,code=notes.every(note=>note.employmentId===first.employmentId)?first.code:null;
   toast(notes.length===1?replacementNoteText(t,holidayT,first):t('notes',{count:notes.length}),{duration:12_000,action:{label:t('openList'),onClick:()=>router.push(replacementListHref({code,year:first.holidayDate.slice(0,4)}))}});
  },
  /** No answer: the save may have happened, so nothing is claimed. An ended session has already opened the sign-in page. */
  tellFailure(error:unknown){if(!isHandledActionRedirect(error))toast.error(labels.uncertain);},
 };
}
