'use server';
/** Board 44c00a5d — delete / archive / restore a Rewards set-up item (salary structure or bonus matrix library, Rewards
 * plan, PAT version) with a reason. Each keeps the app frame (ADR 0181 decision 4): from an <ActionNavigateForm> it
 * returns where to go with the outcome as a toast; from a plain form it redirects without revalidating. The owner
 * (packs/rewards/full-config.ts and the 8080 definers) re-checks the whole-group full set-up authority, the item and the
 * reason, and writes the Rewards change log, in its transaction. */
import {redirect} from 'next/navigation';
import {getTranslations} from 'next-intl/server';
import {getBrowserCommandSession} from '@/lib/session';
import {inAppHref,requestsClientNavigation,type ActionNavigation} from '@/lib/action-navigation';
import {removeRewardConfigItem,restoreRewardConfigItem,RewardConfigItemError} from '@/packs/rewards/full-config';

const go=(data:FormData,href:string):ActionNavigation=>{if(requestsClientNavigation(data))return{navigate:href};redirect(href);};
function back(data:FormData,feedback:Record<string,string>){
 const href=inAppHref(data.get('back'))??'/admin/rewards/salary-structures?view=versions';
 const url=new URL(href,'http://in-app.invalid');
 for(const [k,v] of Object.entries(feedback))url.searchParams.set(k,v);
 return `${url.pathname}?${url.searchParams.toString()}${url.hash}`;
}
const input=(data:FormData)=>({kind:String(data.get('kind')??''),itemId:String(data.get('itemId')??''),reason:String(data.get('reason')??'')});
const ERRORS={forbidden:'errorForbidden',missing:'errorMissing',reason:'errorReason',changed:'errorChanged',reviews:'errorReviews'} as const;

export async function removeConfigItemAction(data:FormData):Promise<ActionNavigation>{
 const t=await getTranslations('rewardSetup.removal');
 try{
  // 6ea6a6fc: "Remove the plan and cancel these reviews" sends cancelReviews=1 (the service refuses live reviews otherwise).
  const result=await removeRewardConfigItem(await getBrowserCommandSession(),{...input(data),...(data.get('cancelReviews')==='1'?{cancelReviews:true}:{})});
  const outcome=result.state==='archived'?t('archived',{count:result.usedBy}):t('deleted',{name:result.label});
  return go(data,back(data,{toast:(result.cancelled??0)>0?`${outcome} ${t('reviewsCancelled',{count:result.cancelled??0})}`:outcome}));
 }catch(error){
  if(error instanceof RewardConfigItemError)return go(data,back(data,{error:t(ERRORS[error.code])}));
  throw error;
 }
}
export async function restoreConfigItemAction(data:FormData):Promise<ActionNavigation>{
 const t=await getTranslations('rewardSetup.removal');
 try{
  const result=await restoreRewardConfigItem(await getBrowserCommandSession(),input(data));
  return go(data,back(data,{toast:t('restored',{name:result.label})}));
 }catch(error){
  if(error instanceof RewardConfigItemError)return go(data,back(data,{error:t(ERRORS[error.code])}));
  throw error;
 }
}
