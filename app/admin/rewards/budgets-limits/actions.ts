'use server';
/** Board ce856fee — Budgets & limits commands. Every save is previewed (the server's summary and digest), confirmed with a
 * reason in "Review before saving" and recomputed by the command (packs/rewards/limit-controls.ts, the 60f1fdcd seam).
 * The service enforces Group Rewards authority on every call. No revalidatePath: the editor opens the page again with an
 * in-app navigation (ADR 0181 decision 4). */
import {getTranslations} from 'next-intl/server';
import {getBrowserCommandSession} from '@/lib/session';
import {previewRewardBudgetsSave,saveRewardBudgets} from '@/packs/rewards/limit-controls';
import {RewardConfigReviewError,type RewardConfigSummary} from '@/packs/rewards/config-change-model';
import {RewardSetupError} from '@/packs/rewards/setup-model';

export type BudgetsReview={summary:RewardConfigSummary;digest:string};
export type BudgetsInput={year:number;expectedRevision:number;mode:'save'|'reset';changes:Record<string,number>};
export type BudgetsResult={ok:true;revision:number}|{ok:false;error:string;review?:BudgetsReview};
async function failure(e:unknown){
 if(e instanceof RewardSetupError||e instanceof RewardConfigReviewError)return e.message;
 console.error('Budgets & limits command failed',{name:e instanceof Error?e.name:'Unknown'});
 return(await getTranslations('rewardDeskBudgets'))('errors.system');
}
export async function previewBudgetsAction(input:BudgetsInput):Promise<{error:string;review?:BudgetsReview}>{
 try{return{error:'',review:await previewRewardBudgetsSave(await getBrowserCommandSession(),input)};}catch(e){return{error:await failure(e)};}
}
export async function saveBudgetsAction(input:BudgetsInput,reason:string,summaryDigest:string):Promise<BudgetsResult>{
 const s=await getBrowserCommandSession();
 try{const saved=await saveRewardBudgets(s,{...input,reason,summaryDigest});return{ok:true,revision:saved.revision};}
 catch(e){
  if(e instanceof RewardConfigReviewError&&e.code==='changed'){try{return{ok:false,error:e.message,review:await previewRewardBudgetsSave(s,input)};}catch(again){return{ok:false,error:await failure(again)};}}
  return{ok:false,error:await failure(e)};
 }
}
