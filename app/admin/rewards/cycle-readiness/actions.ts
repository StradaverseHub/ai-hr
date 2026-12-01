'use server';
/** Board 343ae9cf — Cycle readiness saves: tick or untick one item, and Open the cycle. Each keeps the app frame (ADR 0181
 * decision 4): from an <ActionNavigateForm> it returns where to go; from a plain form it redirects without revalidating
 * the layout. The owner (packs/rewards/readiness.ts and the 7630 definers) re-checks the Group Rewards authority, the
 * cycle and the reason in its transaction. */
import {redirect} from 'next/navigation';
import {getTranslations} from 'next-intl/server';
import {getBrowserCommandSession} from '@/lib/session';
import {requestsClientNavigation,type ActionNavigation} from '@/lib/action-navigation';
import {openRewardCycle,signRewardReadinessItem,RewardReadinessError} from '@/packs/rewards/readiness';
import {isRewardReadinessCode,rewardReadinessFilter} from '@/packs/rewards/readiness-model';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const go=(data:FormData,href:string):ActionNavigation=>{if(requestsClientNavigation(data))return{navigate:href};redirect(href);};
function page(data:FormData,extra:Record<string,string>={},hash=''){
 const cycle=String(data.get('cycleId')??''),filter=rewardReadinessFilter(data.get('filter'));
 // `v` changes on every save: a destination that differs from the current address only by its #anchor is not
 // fetched again by the client router, so the saved tick would not show (found on Organisation & route).
 const q=new URLSearchParams({...(UUID.test(cycle)?{cycle}:{}),...(filter!=='all'?{filter}:{}),...extra,v:Date.now().toString(36)}).toString();
 return `/admin/rewards/cycle-readiness${q?`?${q}`:''}${hash}`;
}
const errorKey=(error:unknown)=>error instanceof RewardReadinessError?(error.code==='notFound'?'invalid':error.code):'failed';

export async function signReadinessItemAction(data:FormData):Promise<ActionNavigation>{
 const code=String(data.get('code')??''),anchor=isRewardReadinessCode(code)?`#rd-${code}`:'';
 try{
  await signRewardReadinessItem(await getBrowserCommandSession(),{cycleId:String(data.get('cycleId')??''),code,signed:data.get('signed')==='1'});
 }catch(error){
  if(!(error instanceof RewardReadinessError))console.error('Cycle readiness sign-off failed',error);
  const t=await getTranslations('rewardReadiness');return go(data,page(data,{error:t(`errors.${errorKey(error)}`)},anchor));
 }
 return go(data,page(data,{},anchor));
}

export async function openRewardCycleAction(data:FormData):Promise<ActionNavigation>{
 const t=await getTranslations('rewardReadiness');
 try{
  await openRewardCycle(await getBrowserCommandSession(),{cycleId:String(data.get('cycleId')??''),reason:String(data.get('reason')??'')});
 }catch(error){
  if(!(error instanceof RewardReadinessError))console.error('Open the cycle failed',error);
  return go(data,page(data,{error:t(`errors.${errorKey(error)}`)}));
 }
 return go(data,page(data,{toast:t('openCycle.toast')}));
}
