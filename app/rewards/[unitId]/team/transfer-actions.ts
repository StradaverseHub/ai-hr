'use server';
/** Board 189d139a — Team Review budget transfers between companies of a Business Unit holding a budget-sharing exemption.
 * Every rule and every amount stays in the owner (packs/rewards/budget-sharing.ts and the definers of migration 9110):
 * the seat on both reviews, the stages, the exemption, the same budget, plan and pool, and the giving company's surplus,
 * worked out by the engine under the Business Unit's transfer lock. The browser sends only what the person chose. */
import {getLocale,getTranslations} from 'next-intl/server';
import {formatMoney} from '@/lib/money';
import {ZodError} from 'zod';
import {getBrowserCommandSession} from '@/lib/session';
import {decideRewardBudgetTransfer,raiseRewardBudgetTransfer,reverseRewardBudgetTransfer,RewardTransferError} from '@/packs/rewards/budget-sharing';

export type TransferActionResult={ok:true}|{ok:false;error:string};
async function failure(e:unknown):Promise<TransferActionResult>{
 const t=await getTranslations('rewardTeamReview.transfers.errors');
 if(e instanceof RewardTransferError){
  if(e.code==='surplus')return{ok:false,error:t('surplus',{amount:formatMoney((e.availableCents??0)/100,'MYR',await getLocale())})};
  return{ok:false,error:t(e.code)};
 }
 if(e instanceof ZodError)return{ok:false,error:t('input')};
 const text=String((e as {cause?:{message?:string}})?.cause?.message??(e as Error)?.message??'');
 if(/changed\. Reload/.test(text))return{ok:false,error:t('changed')};
 if(/authority required/i.test(text))return{ok:false,error:t('forbidden')};
 if(/Group Rewards|before either review/.test(text))return{ok:false,error:t('stage')};
 if(/exemption/.test(text))return{ok:false,error:t('exemption')};
 if(/same Business Unit|year-end review in this cycle/.test(text))return{ok:false,error:t('pair')};
 console.error('Budget transfer command failed',{name:e instanceof Error?e.name:'Unknown'});
 return{ok:false,error:t('system')};
}
export type RaiseTransferInput={fromUnitId:string;toUnitId:string;budget:'salary'|'bonus';plan:'standard'|'h';pool:'merit'|'promotion'|'special'|null;amountRinggit:number;reason:string};
export async function raiseTransferAction(input:RaiseTransferInput):Promise<TransferActionResult>{
 try{
  // Whole ringgit only: the form takes whole ringgit and the owner checks cents again.
  if(!Number.isSafeInteger(input.amountRinggit)||input.amountRinggit<=0)return{ok:false,error:(await getTranslations('rewardTeamReview.transfers.errors'))('input')};
  const {amountRinggit,...rest}=input;
  await raiseRewardBudgetTransfer(await getBrowserCommandSession(),{...rest,amountCents:amountRinggit*100});return{ok:true};
 }catch(e){return failure(e);}
}
export async function decideTransferAction(transferId:string,action:'approve'|'return',reason:string,expectedRevision:number):Promise<TransferActionResult>{
 try{await decideRewardBudgetTransfer(await getBrowserCommandSession(),{transferId,action,reason,expectedRevision});return{ok:true};}catch(e){return failure(e);}
}
export async function reverseTransferAction(transferId:string,reason:string,expectedRevision:number):Promise<TransferActionResult>{
 try{await reverseRewardBudgetTransfer(await getBrowserCommandSession(),{transferId,reason,expectedRevision});return{ok:true};}catch(e){return failure(e);}
}
