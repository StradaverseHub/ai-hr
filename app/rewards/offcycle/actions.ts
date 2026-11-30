'use server';
import {getTranslations} from 'next-intl/server';
import {getSession} from '@/lib/session';
import {inAppHref,type ActionNavigation} from '@/lib/action-navigation';
import {createOffcycleRequest,decideRewardUnit,removeOffcycleRecommendation,updateOffcycleRequest,RewardError} from '@/packs/rewards/service';
import {previewOffcycleRequest,rewardOffcycleCandidates,type OffcycleCandidate,type OffcyclePreview} from '@/packs/rewards/offcycle-desk';

/** Board 606b13aa: the Off-Cycle page's commands. Every rule is the Rewards service's (createOffcycleReview checks,
 * decideRewardUnitTx routes, saveRewardEntry edits); these actions only parse the form and say where to go next
 * (lib/action-navigation.ts: no revalidatePath or redirect, so the app frame is not redrawn). */
const BASE='/rewards/offcycle';
async function failure(e:unknown){
 if(e instanceof RewardError)return e.message;
 if(e instanceof Error&&e.name==='ZodError')return (await getTranslations('rewardDeskOffcycle'))('errors.invalid');
 if(e instanceof Error&&/off-cycle|mid-year|budget|request|grade|effective|salary|reason|approval|Return|employee/i.test(e.message)&&e.message.length<300)return e.message;
 console.error('Off-cycle command failed',{name:e instanceof Error?e.name:'Unknown'});
 return (await getTranslations('rewardDeskOffcycle'))('errors.system');
}
const back=(raw:FormDataEntryValue|null)=>{const href=inAppHref(typeof raw==='string'?raw:'');return href&&href.startsWith(BASE)?href:BASE;};
const withParam=(href:string,key:string,value:string)=>{const url=new URL(href,'http://in-app.invalid');url.searchParams.set(key,value);return url.pathname+url.search;};
const text=(form:FormData,key:string)=>{const v=form.get(key);return typeof v==='string'?v:'';};

/** Live figures for the raise sheet (read-only). */
export async function previewOffcycleAction(input:unknown):Promise<{ok:true;preview:OffcyclePreview}|{ok:false;error:string}>{
 try{return{ok:true,preview:await previewOffcycleRequest(await getSession(),input)};}catch(e){return{ok:false,error:await failure(e)};}
}
/** The people of one company the viewer may raise for (read-only). */
export async function listOffcycleCandidatesAction(companyId:string,kind:'adhoc'|'midyear'):Promise<OffcycleCandidate[]>{
 return rewardOffcycleCandidates(await getSession(),companyId,kind==='midyear'?'midyear':'adhoc');
}

/** Save a draft, submit, or save to the mid-year set, from the raise or edit sheet. */
export async function saveOffcycleRequestAction(form:FormData):Promise<ActionNavigation>{
 const s=await getSession(),t=await getTranslations('rewardDeskOffcycle'),from=back(form.get('back'));
 const intent=text(form,'intent');
 try{
  const payload=JSON.parse(text(form,'payload')||'{}') as Record<string,unknown>;
  const unitId=text(form,'unitId'),entryId=text(form,'entryId');
  if(unitId&&entryId){
   await updateOffcycleRequest(s,unitId,Number(text(form,'revision')),entryId,payload.request);
   if(intent==='submit'){
    // saveRewardEntry moved the request on one revision.
    await decideRewardUnit(s,unitId,Number(text(form,'revision'))+1,'submit',String((payload.request as {justification?:string})?.justification??''));
    return{navigate:withParam(BASE,'toast',t('toasts.submitted')),refreshShellApprovals:true};
   }
   return{navigate:withParam(`${BASE}?request=${unitId}`,'toast',t('toasts.saved'))};
  }
  const created=await createOffcycleRequest(s,{...(payload.request as object),companyId:payload.companyId,kind:payload.kind,employmentId:payload.employmentId,exceptionReason:payload.exceptionReason??''},intent==='submit');
  if(payload.kind==='midyear')return{navigate:withParam(`${BASE}?set=${created.unitId}`,'toast',t('toasts.addedToSet'))};
  return intent==='submit'?{navigate:withParam(BASE,'toast',t('toasts.submitted')),refreshShellApprovals:true}:{navigate:withParam(`${BASE}?request=${created.unitId}`,'toast',t('toasts.saved'))};
 }catch(e){return{navigate:withParam(from,'error',await failure(e))};}
}

/** Submit, approve, return, reject or withdraw a request or a whole mid-year set (decideRewardUnit's rules). */
export async function decideOffcycleAction(form:FormData):Promise<ActionNavigation>{
 const s=await getSession(),t=await getTranslations('rewardDeskOffcycle'),from=back(form.get('back'));
 const action=text(form,'action') as 'submit'|'approve'|'return'|'reject'|'withdraw';
 try{
  await decideRewardUnit(s,text(form,'unitId'),Number(text(form,'revision')),action,text(form,'reason'),form.get('acknowledged')==='on');
  return{navigate:withParam(BASE,'toast',t(`toasts.${action}`)),refreshShellApprovals:true};
 }catch(e){return{navigate:withParam(from,'error',await failure(e))};}
}

/** v42 "Remove from set". */
export async function removeOffcycleRecommendationAction(form:FormData):Promise<ActionNavigation>{
 const s=await getSession(),t=await getTranslations('rewardDeskOffcycle'),from=back(form.get('back'));
 const unitId=text(form,'unitId');
 try{
  await removeOffcycleRecommendation(s,unitId,Number(text(form,'revision')),text(form,'entryId'));
  return{navigate:withParam(`${BASE}?set=${unitId}`,'toast',t('toasts.removed'))};
 }catch(e){return{navigate:withParam(from,'error',await failure(e))};}
}
