'use server';
/** 274894d1 — the action of Replacement public holidays: HR's decision on one case. It answers with a value; the screen draws its page again
 *  below the app frame. The service checks the person, the company and every value again. */
import {getTranslations} from 'next-intl/server';
import {leaveLockRefusalText} from '@/app/admin/leave-config/leave-busy-text';
import {adjustReplacementHoliday,ReplacementAdjustmentRefused} from '@/core/holiday-replacements';
import {formatDmy} from '@/lib/date-display';
import {publicErrorMessage} from '@/lib/public-error';
import type {ReplacementAdjustReply} from '@/lib/replacement-holiday-list';
import {getSession} from '@/lib/session';

const text=(fd:FormData,name:string)=>{const value=fd.get(name);return typeof value==='string'?value:'';};

export async function adjustReplacementAction(fd:FormData):Promise<ReplacementAdjustReply>{
 const ctx=await getSession(),intent=text(fd,'intent'),allocationId=text(fd,'allocationId'),date=text(fd,'date');
 try{
  // An empty date is a forgotten field here; "none is required" is a decision of its own.
  if(intent!=='waive'&&intent!=='release'&&!(intent==='adjust'&&date))throw new ReplacementAdjustmentRefused('date',null,'Choose a valid replacement date.');
  await adjustReplacementHoliday(ctx,{allocationId,date:intent==='adjust'?date:null,reason:text(fd,'reason'),releaseToAutomatic:intent==='release'});
  return {ok:true};
 }catch(error){
  if(error instanceof ReplacementAdjustmentRefused){
   const t=await getTranslations('replacementHoliday.adjusting'),day=formatDmy(error.day);
   return {ok:false,message:t(`refused.${error.reason}`,{date:day}),...(error.reason==='attendance'&&error.day&&error.employmentId?{link:{href:`/attendance/individual/${error.day}?emp=${encodeURIComponent(error.employmentId)}`,label:t('openAttendance',{date:day})}}:{})};
  }
  return {ok:false,message:await leaveLockRefusalText(error)??publicErrorMessage(error)};
 }
}
