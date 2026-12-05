'use server';
/** Board a40dcebd — Data Centre › Data sets › YER Branch: edit one person's YER Branch and bonus segment, copy the
 * previous year's values, preview an upload and save its accepted rows. A reason is needed once a review the change
 * reaches is open to its Company CEO; the service and its database definers re-check authority, rows and locks, and an
 * upload is classified again on the server from the same file when it is saved. Keeps the app frame (ADR 0181). */
import {redirect} from 'next/navigation';
import {ZodError} from 'zod';
import {getTranslations} from 'next-intl/server';
import {getBrowserCommandSession} from '@/lib/session';
import {inAppHref,requestsClientNavigation,type ActionNavigation} from '@/lib/action-navigation';
import {copyRewardYerBranches,previewRewardYerUpload,saveRewardYerBranches,RewardBranchError} from '@/packs/rewards/service';
import type {YerUploadPreview} from '@/packs/rewards/branch-ratings-model';

const PAGE='/admin/rewards/data-centre';
function back(data:FormData,extra:Record<string,string>,drop:string[]=[]){
 const base=inAppHref(String(data.get('back')??''))??PAGE;
 const url=new URL(base.startsWith(PAGE)?base:PAGE,'http://in-app.invalid');
 for(const key of ['toast','error',...drop])url.searchParams.delete(key);
 for(const [k,v] of Object.entries(extra))url.searchParams.set(k,v);
 return url.pathname+url.search+'#dc-yer';
}
const go=(data:FormData,href:string):ActionNavigation=>{if(requestsClientNavigation(data))return{navigate:href};redirect(href);};
async function message(error:unknown){
 const t=await getTranslations('rewardBranchRatings');
 if(error instanceof RewardBranchError)return t(`errors.${error.code}`);
 if(error instanceof ZodError)return t('errors.invalid');
 console.error('YER Branch save failed',error);
 return t('errors.failed');
}
const text=(data:FormData,key:string)=>String(data.get(key)??'').trim();

export async function saveYerRowAction(data:FormData):Promise<ActionNavigation>{
 const t=await getTranslations('rewardBranchRatings');
 try{
  const revision=Number(text(data,'revision'));
  const r=await saveRewardYerBranches(await getBrowserCommandSession(),{year:Number(text(data,'year')),source:'edited',reason:text(data,'reason')||undefined,
   rows:[{employmentId:text(data,'employmentId'),branchId:text(data,'branchId')||null,segment:text(data,'segment')||null,revision:Number.isInteger(revision)&&revision>0?revision:null}]});
  return go(data,back(data,{toast:r.jobId?t('yer.savedQueued'):t('yer.saved')},['yedit']));
 }catch(error){return go(data,back(data,{error:await message(error)}));}
}
export async function copyYerAction(data:FormData):Promise<ActionNavigation>{
 const t=await getTranslations('rewardBranchRatings');
 try{
  const r=await copyRewardYerBranches(await getBrowserCommandSession(),{year:Number(text(data,'year')),reason:text(data,'reason')||undefined});
  return go(data,back(data,{toast:t('yer.copied',{count:r.copied})},['panel']));
 }catch(error){return go(data,back(data,{error:await message(error)}));}
}
export type YerActionResult<T>={ok:true;value:T}|{ok:false;error:string};
export async function previewYerUploadAction(year:number,csv:string):Promise<YerActionResult<YerUploadPreview>>{
 try{return{ok:true,value:await previewRewardYerUpload(await getBrowserCommandSession(),{year,csv})};}catch(error){return{ok:false,error:await message(error)};}
}
export async function saveYerUploadAction(year:number,csv:string,reason:string):Promise<YerActionResult<{added:number;updated:number;queued:boolean}>>{
 try{
  const s=await getBrowserCommandSession(),preview=await previewRewardYerUpload(s,{year,csv});
  const rows=[...preview.add,...preview.update].map(r=>({employmentId:r.employmentId,branchId:r.branchId,segment:r.segment}));
  if(!rows.length)return{ok:true,value:{added:0,updated:0,queued:false}};
  const saved=await saveRewardYerBranches(s,{year,source:'upload',reason:reason.trim()||undefined,rows});
  return{ok:true,value:{added:saved.added,updated:saved.updated,queued:!!saved.jobId}};
 }catch(error){return{ok:false,error:await message(error)};}
}
