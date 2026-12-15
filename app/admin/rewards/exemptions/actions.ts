'use server';
/** Board ce856fee — Exemptions commands: exempt a company, change its reason, remove the exemption. Each is previewed (the
 * server's summary and digest, with the company's reviews it reaches), confirmed with a reason in "Review before saving"
 * and recomputed by the command (packs/rewards/limit-controls.ts). The owner and its definer enforce Group Rewards
 * authority. No revalidatePath: the editor opens the page again with an in-app navigation (ADR 0181 decision 4). */
import {getTranslations} from 'next-intl/server';
import {getBrowserCommandSession} from '@/lib/session';
import {previewRewardBudgetExemption,saveRewardBudgetExemption} from '@/packs/rewards/limit-controls';
import {addRewardBudgetSharingEvidence,previewRewardBudgetSharing,saveRewardBudgetSharing} from '@/packs/rewards/budget-sharing';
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

/* Board 189d139a — "Budget sharing within Business Unit" exemptions (packs/rewards/budget-sharing.ts). The same seam: a
 * previewed summary and digest, confirmed with a reason, recomputed by the save. */
export type SharingInput={cycleId:string;businessUnitId:string;active:boolean;salary:boolean;bonus:boolean;companyIds:string[];approvedBy:string;
 approvalDate:string|null;approvalReference:string;reason:string;expectedRevision:number};
export type SharingResult={ok:true;revision:number;id:string}|{ok:false;error:string;review?:ExemptionReview};
async function sharingFailure(e:unknown){
 const t=await getTranslations('rewardDeskExemptions');
 if(e instanceof RewardSetupError||e instanceof RewardConfigReviewError)return e.message;
 const text=String((e as {cause?:{message?:string}})?.cause?.message??(e as Error)?.message??'');
 if(/reason of at least 10/.test(text))return t('errors.reason');
 if(/changed\. Reload/.test(text))return t('errors.changed');
 if(/at least two companies/.test(text))return t('sharing.errors.companies');
 if(/budgets the exemption covers/.test(text))return t('sharing.errors.budgets');
 if(/who approved the exemption/.test(text))return t('sharing.errors.approval');
 if(/at most five/i.test(text))return t('sharing.errors.files');
 console.error('Budget sharing command failed',{name:e instanceof Error?e.name:'Unknown'});
 return t('sharing.errors.system');
}
export async function previewSharingAction(input:SharingInput):Promise<{error:string;review?:ExemptionReview}>{
 try{return{error:'',review:await previewRewardBudgetSharing(await getBrowserCommandSession(),input)};}catch(e){return{error:await sharingFailure(e)};}
}
export async function saveSharingAction(input:SharingInput,reason:string,summaryDigest:string):Promise<SharingResult>{
 const s=await getBrowserCommandSession();
 try{const saved=await saveRewardBudgetSharing(s,{...input,reason,summaryDigest});return{ok:true,revision:saved.revision,id:saved.id};}
 catch(e){
  if(e instanceof RewardConfigReviewError&&e.code==='changed'){try{return{ok:false,error:e.message,review:await previewRewardBudgetSharing(s,{...input,reason})};}catch(again){return{ok:false,error:await sharingFailure(again)};}}
  return{ok:false,error:await sharingFailure(e)};
 }
}
export async function addSharingEvidenceAction(sharingId:string,file:{name:string;mime:string;content:string}):Promise<{ok:true}|{ok:false;error:string}>{
 try{await addRewardBudgetSharingEvidence(await getBrowserCommandSession(),{sharingId,...file});return{ok:true};}catch(e){return{ok:false,error:await sharingFailure(e)};}
}
