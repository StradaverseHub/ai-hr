'use server';
/** Board 5cbc73b6 — Matrices saves: merit matrix, bonus months matrix and branch factors, each a save or a reset to the
 * shipped default with a reason. The library service validates and logs; a high-impact library change (a version
 * already used by a released review) asks for confirmation of its summary first. Keeps the app frame (ADR 0181). */
import {redirect} from 'next/navigation';
import {getTranslations} from 'next-intl/server';
import {getBrowserCommandSession} from '@/lib/session';
import {requestsClientNavigation,type ActionNavigation} from '@/lib/action-navigation';
import {saveRewardBonusMonths,saveRewardBranchFactors,saveRewardMeritMatrix,RewardMatrixError} from '@/packs/rewards/libraries';
import {RewardSetupError} from '@/packs/rewards/setup-model';
import {RewardConfigReviewError} from '@/packs/rewards/config-change-model';
import {BRANCH_SEGMENTS,MATRIX_GRADES,type MonthsRow} from '@/packs/rewards/matrices-model';
import {performances,talents} from '@/packs/rewards/model';

const go=(data:FormData,href:string):ActionNavigation=>{if(requestsClientNavigation(data))return{navigate:href};redirect(href);};
const page=(data:FormData,extra:Record<string,string>={},hash='')=>{const year=Number(data.get('year'));const q=new URLSearchParams({...(Number.isInteger(year)?{year:String(year)}:{}),...extra});return `/admin/rewards/matrices?${q}${hash}`;};
/** "4.5" → 450 (two decimals, else NaN, which the library service refuses). */
const bp=(v:FormDataEntryValue|null)=>{const s=String(v??'').trim();return /^\d{1,3}(\.\d{1,2})?$/.test(s)?Math.round(Number(s)*100):Number.NaN;};
const months=(v:FormDataEntryValue|null)=>{const s=String(v??'').trim();return /^\d{1,3}(\.\d{1,2})?$/.test(s)?Math.round(Number(s)*10000):Number.NaN;};
async function failed(data:FormData,error:unknown,hash:string){
 const t=await getTranslations('rewardMatrices');
 if(!(error instanceof RewardMatrixError||error instanceof RewardSetupError||error instanceof RewardConfigReviewError))console.error('Matrices save failed',error);
 const message=error instanceof RewardMatrixError||error instanceof RewardSetupError||error instanceof RewardConfigReviewError?error.message:t('errors.failed');
 return go(data,page(data,{error:message},hash));
}
export async function saveMeritMatrixAction(data:FormData):Promise<ActionNavigation>{
 const reset=data.get('reset')==='1';
 const matrix=Object.fromEntries(talents.map(tal=>[tal,[0,1,2].map(i=>bp(data.get(`${tal}.${i}`)))]));
 try{await saveRewardMeritMatrix(await getBrowserCommandSession(),{year:Number(data.get('year')),matrix,reason:String(data.get('reason')??''),reset});}
 catch(error){return failed(data,error,'#mx-merit');}
 const t=await getTranslations('rewardMatrices');return go(data,page(data,{toast:reset?t('toast.reset'):t('toast.saved')},'#mx-merit'));
}
async function librarySave(data:FormData,hash:string,save:(ctx:Awaited<ReturnType<typeof getBrowserCommandSession>>)=>Promise<{saved:true}|{saved:false;confirm:{digest:string;summary:{affected:unknown[]}}}>){
 const t=await getTranslations('rewardMatrices');
 try{
  const result=await save(await getBrowserCommandSession());
  if(!result.saved)return go(data,page(data,{error:t('confirmReleased',{count:result.confirm.summary.affected.length}),confirm:result.confirm.digest,section:hash.slice(4)},hash));
 }catch(error){return failed(data,error,hash);}
 return go(data,page(data,{toast:data.get('reset')==='1'?t('toast.reset'):t('toast.saved')},hash));
}
export async function saveBonusMonthsAction(data:FormData):Promise<ActionNavigation>{
 const rows=Object.fromEntries(MATRIX_GRADES.map(g=>[g,performances.map((_,i)=>months(data.get(`${g}.${i}`))) as MonthsRow]));
 return librarySave(data,'#mx-bonus',ctx=>saveRewardBonusMonths(ctx,{year:Number(data.get('year')),rows,reason:String(data.get('reason')??''),reset:data.get('reset')==='1',summaryDigest:String(data.get('summaryDigest')??'')||null}));
}
export async function saveBranchFactorsAction(data:FormData):Promise<ActionNavigation>{
 const factors=Object.fromEntries(BRANCH_SEGMENTS.map(s=>[s,performances.map((_,i)=>months(data.get(`${s}.${i}`))) as MonthsRow]));
 return librarySave(data,'#mx-branch',ctx=>saveRewardBranchFactors(ctx,{year:Number(data.get('year')),factors,reason:String(data.get('reason')??''),reset:data.get('reset')==='1',summaryDigest:String(data.get('summaryDigest')??'')||null}));
}
