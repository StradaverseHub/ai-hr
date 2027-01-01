'use server';
/** 274894d1 — the two actions of Replacement public holidays: the rule, and HR's decision on one case. Each answers with a value; the
 *  screen draws its page again below the app frame. The services check the person, the company and every value again. */
import {getTranslations} from 'next-intl/server';
import {leaveLockRefusalText} from '@/app/admin/leave-config/leave-busy-text';
import {adjustReplacementHoliday,earliestReplacementRuleStart,ReplacementAdjustmentRefused} from '@/core/holiday-replacements';
import {replacementDaysThatStay,ReplacementRuleRefused,saveReplacementRule,startReplacementEffect} from '@/core/replacement-holiday-rule';
import {formatDmy} from '@/lib/date-display';
import {publicErrorMessage} from '@/lib/public-error';
import type {ReplacementAdjustReply,ReplacementRestMode,ReplacementRuleAction,ReplacementRuleReply} from '@/lib/replacement-holiday-rule';
import {getSession} from '@/lib/session';

const text=(fd:FormData,name:string)=>{const value=fd.get(name);return typeof value==='string'?value:'';};

export async function saveReplacementPolicyAction(fd:FormData):Promise<ReplacementRuleReply>{
 const ctx=await getSession(),intent=text(fd,'intent');
 const choice={companyId:text(fd,'companyId')||null,action:text(fd,'action') as ReplacementRuleAction,effectiveFrom:text(fd,'effectiveFrom')};
 try{
  if(intent==='effect'){await startReplacementEffect(ctx,choice);return {ok:true};}
  if(intent==='stay')return {ok:true,days:await replacementDaysThatStay(ctx,{companyId:choice.companyId,from:choice.effectiveFrom})};
  if(intent!=='save')throw new ReplacementRuleRefused('effect');
  await saveReplacementRule(ctx,{...choice,restMode:(text(fd,'restMode')||undefined) as ReplacementRestMode|undefined,jobId:text(fd,'jobId')||null});
  return {ok:true};
 }catch(error){
  if(error instanceof ReplacementRuleRefused){
   const t=await getTranslations('replacementHoliday.rule.refused');
   return {ok:false,message:t(error.reason,{date:formatDmy(earliestReplacementRuleStart())})};
  }
  return {ok:false,message:await leaveLockRefusalText(error)??publicErrorMessage(error)};
 }
}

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
