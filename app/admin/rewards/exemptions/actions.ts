'use server';
/** Board ce856fee — Exemptions commands: exempt a company, change its reason, remove the exemption. Each is previewed (the
 * server's summary and digest, with the company's reviews it reaches), confirmed with a reason in "Review before saving"
 * and recomputed by the command (packs/rewards/limit-controls.ts). The owner and its definer enforce Group Rewards
 * authority. No revalidatePath: the editor opens the page again with an in-app navigation (ADR 0181 decision 4). */
import {getTranslations} from 'next-intl/server';
import {getBrowserCommandSession} from '@/lib/session';
import {previewRewardBudgetExemption,saveRewardBudgetExemption} from '@/packs/rewards/limit-controls';
import {RewardConfigReviewError,type RewardConfigSummary} from '@/packs/rewards/config-change-model';
import {RewardSetupError} from '@/packs/rewards/setup-model';

export type ExemptionInput={cycleId:string;companyId:string;active:boolean;reason:string;expectedRevision:number};
export type ExemptionReview={summary:RewardConfigSummary;digest:string};
export type ExemptionResult={ok:true;revision:number}|{ok:false;error:string;review?:ExemptionReview};
async function failure(e:unknown){
 if(e instanceof RewardSetupError||e instanceof RewardConfigReviewError)return e.message;
 const text=String((e as {cause?:{message?:string}})?.cause?.message??(e as Error)?.message??'');
 if(/reason of at least 10/.test(text))return(await getTranslations('rewardDeskExemptions'))('errors.reason');
 if(/changed\. Reload/.test(text))return(await getTranslations('rewardDeskExemptions'))('errors.changed');
 console.error('Exemptions command failed',{name:e instanceof Error?e.name:'Unknown'});
 return(await getTranslations('rewardDeskExemptions'))('errors.system');
}
export async function previewExemptionAction(input:ExemptionInput):Promise<{error:string;review?:ExemptionReview}>{
 try{return{error:'',review:await previewRewardBudgetExemption(await getBrowserCommandSession(),input)};}catch(e){return{error:await failure(e)};}
}
export async function saveExemptionAction(input:ExemptionInput,reason:string,summaryDigest:string):Promise<ExemptionResult>{
 const s=await getBrowserCommandSession();
 try{const saved=await saveRewardBudgetExemption(s,{...input,reason,summaryDigest});return{ok:true,revision:saved.revision};}
 catch(e){
  if(e instanceof RewardConfigReviewError&&e.code==='changed'){try{return{ok:false,error:e.message,review:await previewRewardBudgetExemption(s,{...input,reason})};}catch(again){return{ok:false,error:await failure(again)};}}
  return{ok:false,error:await failure(e)};
 }
}
