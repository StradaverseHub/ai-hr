'use server';
/** Boards 36a2e10b + a40dcebd — Matrices › Branch factors › Branch performance rating table: save the edited rows,
 * copy the previous year's branch list, preview an upload and save its accepted rows. Board 6035dd7a: read one page of
 * the people a headcount counts for the side panel (null when the viewer may see the numbers only). The page's client component
 * calls these and refreshes; the service and its database definers re-check authority, rows and locks every time, and
 * an upload is classified again on the server from the same file when it is saved (the preview is never trusted). */
import {ZodError} from 'zod';
import {getTranslations} from 'next-intl/server';
import {getBrowserCommandSession} from '@/lib/session';
import {copyRewardBranchRatings,previewRewardBranchRatingUpload,rewardBranchHeadcountPeople,saveRewardBranchRatings,RewardBranchError,
 type RewardBranchHeadcountKind,type RewardBranchHeadcountPage} from '@/packs/rewards/service';
import type {BranchRatingUploadPreview} from '@/packs/rewards/branch-ratings-model';

export type BranchActionResult<T>={ok:true;value:T}|{ok:false;error:string};
async function run<T>(fn:()=>Promise<T>):Promise<BranchActionResult<T>>{
 try{return{ok:true,value:await fn()};}
 catch(error){
  const t=await getTranslations('rewardBranchRatings');
  if(error instanceof RewardBranchError)return{ok:false,error:t(`errors.${error.code}`)};
  if(error instanceof ZodError)return{ok:false,error:t('errors.invalid')};
  console.error('Branch rating save failed',error);
  return{ok:false,error:t('errors.failed')};
 }
}
export async function saveBranchRatingRowsAction(year:number,rows:unknown,reason:string){
 return run(async()=>{const r=await saveRewardBranchRatings(await getBrowserCommandSession(),{year,rows,source:'edited',reason});return{changed:r.changed,queued:!!r.jobId};});
}
export async function copyBranchRatingsAction(year:number,reason:string){
 return run(async()=>copyRewardBranchRatings(await getBrowserCommandSession(),{year,reason}));
}
export async function previewBranchRatingUploadAction(year:number,csv:string):Promise<BranchActionResult<BranchRatingUploadPreview>>{
 return run(async()=>previewRewardBranchRatingUpload(await getBrowserCommandSession(),{year,csv}));
}
export async function saveBranchRatingUploadAction(year:number,csv:string,reason:string){
 return run(async()=>{
  const s=await getBrowserCommandSession(),preview=await previewRewardBranchRatingUpload(s,{year,csv});
  const rows=[...preview.add,...preview.update].map(r=>({id:r.id,revision:r.revision,code:r.code,name:r.name,companyId:r.companyId,systemLabelId:r.systemLabelId,
   rating:r.rating,suppliedByPersonId:r.suppliedByPersonId,note:r.note}));
  if(!rows.length)return{changed:0,queued:false};
  const saved=await saveRewardBranchRatings(s,{year,rows,source:'upload',reason});
  return{changed:saved.changed,queued:!!saved.jobId};
 });
}
export async function branchHeadcountPeopleAction(year:number,kind:RewardBranchHeadcountKind,branchId:string|null,after:[string,string,string]|null)
 :Promise<BranchActionResult<RewardBranchHeadcountPage|null>>{
 return run(async()=>rewardBranchHeadcountPeople(await getBrowserCommandSession(),{year,kind,branchId,after}));
}
