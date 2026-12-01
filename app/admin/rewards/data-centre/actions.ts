'use server';
/** Boards e19d105a / 112d05a0 / 5cbc73b6 — Data Centre saves: refresh from Employee Core (preview, apply), Certify, the
 * PIP / ER decision, and the salary structure (edit in page, upload). Each keeps the app frame (ADR 0181 decision 4):
 * from an <ActionNavigateForm> it returns where to go; from a plain form it redirects without revalidating the layout.
 * Every owner re-checks its authority, scope and data in its own transaction. */
import {redirect} from 'next/navigation';
import {getTranslations} from 'next-intl/server';
import {getBrowserCommandSession} from '@/lib/session';
import {inAppHref,requestsClientNavigation,type ActionNavigation} from '@/lib/action-navigation';
import {certifyRewardDataCheck,startRewardCycleRefresh,RewardDataCheckError} from '@/packs/rewards/data-check';
import {recordRewardCaseDecision,RewardError} from '@/packs/rewards/service';
import {saveRewardGroupSalaryStructure,saveRewardSalaryOverride,uploadRewardSalaryStructure,RewardMatrixError} from '@/packs/rewards/libraries';
import {RewardSetupError} from '@/packs/rewards/setup-model';
import {BulkJobError,BULK_JOB_ALREADY_RUNNING,bulkJobProgress,readBulkJob} from '@/core/bulk-job';
import type {BulkJobProgress} from '@/lib/bulk-job';
import {REWARD_CYCLE_REFRESH_KIND} from '@/packs/rewards/cycle-refresh-job';
import {MATRIX_GRADES,type SalaryRange} from '@/packs/rewards/matrices-model';

const PAGE='/admin/rewards/data-centre';
function back(data:FormData,extra:Record<string,string>={},drop:string[]=[]){
 const base=inAppHref(String(data.get('back')??''))??PAGE;
 const url=new URL(base.startsWith(PAGE)?base:PAGE,'http://in-app.invalid');
 for(const key of ['toast','error',...drop])url.searchParams.delete(key);
 for(const [k,v] of Object.entries(extra))url.searchParams.set(k,v);
 return url.pathname+(url.search?url.search:'')+(url.hash??'');
}
const go=(data:FormData,href:string):ActionNavigation=>{if(requestsClientNavigation(data))return{navigate:href};redirect(href);};
async function fail(data:FormData,error:unknown,drop:string[]=[]):Promise<ActionNavigation>{
 const t=await getTranslations('rewardDataCentre');
 const key=error instanceof RewardDataCheckError?error.code:error instanceof BulkJobError?(error.message===BULK_JOB_ALREADY_RUNNING?'running':'unavailable')
  :error instanceof RewardMatrixError||error instanceof RewardSetupError?error.code:error instanceof RewardError?'refused':'failed';
 if(key==='failed')console.error('Data Centre save failed',error);
 const message=error instanceof RewardError||error instanceof RewardMatrixError||error instanceof RewardSetupError?error.message:t(`errors.${key}`);
 return go(data,back(data,{error:message},drop));
}

export async function previewCycleRefreshAction(data:FormData):Promise<ActionNavigation>{
 try{await startRewardCycleRefresh(await getBrowserCommandSession(),{cycleId:String(data.get('cycleId')??''),mode:'preview'});}
 catch(error){return fail(data,error);}
 const t=await getTranslations('rewardDataCentre');return go(data,back(data,{toast:t('refresh.previewStarted')}));
}
export async function applyCycleRefreshAction(data:FormData):Promise<ActionNavigation>{
 try{await startRewardCycleRefresh(await getBrowserCommandSession(),{cycleId:String(data.get('cycleId')??''),mode:'apply',previewJobId:String(data.get('previewJobId')??'')});}
 catch(error){return fail(data,error);}
 const t=await getTranslations('rewardDataCentre');return go(data,back(data,{toast:t('refresh.applyStarted')}));
}
export async function certifyDataCheckAction(data:FormData):Promise<ActionNavigation>{
 let certified=false;
 try{certified=(await certifyRewardDataCheck(await getBrowserCommandSession(),{cycleId:String(data.get('cycleId')??''),digest:String(data.get('digest')??'')})).certified;}
 catch(error){return fail(data,error);}
 const t=await getTranslations('rewardDataCentre');return go(data,back(data,{toast:certified?t('certify.toast'):t('certify.already')}));
}
export async function decideCaseAction(data:FormData):Promise<ActionNavigation>{
 const [field,outcome]=String(data.get('outcome')??'').split(':');
 try{
  await recordRewardCaseDecision(await getBrowserCommandSession(),{unitId:String(data.get('unitId')??''),entryId:String(data.get('entryId')??''),revision:Number(data.get('revision')),
   decision:{field,outcome},reason:String(data.get('reason')??''),agreedWithUserId:String(data.get('pbp')??'')||null,agreedWithName:String(data.get('pbpName')??'')||null});
 }catch(error){return fail(data,error);}
 const t=await getTranslations('rewardDataCentre');return go(data,back(data,{toast:t('decide.toast')},['decide']));
}
const cents=(v:FormDataEntryValue|null)=>{const s=String(v??'').replace(/,|\s/g,'');if(!/^\d{1,10}(\.\d{1,2})?$/.test(s))return null;const [w,f='']=s.split('.');return Number(w)*100+Number(f.padEnd(2,'0'));};
function structureRows(data:FormData){
 const rows:Record<string,SalaryRange>={};let partial=false;
 for(const g of MATRIX_GRADES){
  const r={minimumCents:cents(data.get(`${g}.min`)),midpointCents:cents(data.get(`${g}.mid`)),maximumCents:cents(data.get(`${g}.max`))};
  const any=[`${g}.min`,`${g}.mid`,`${g}.max`].some(k=>String(data.get(k)??'').trim()!=='');
  if(r.minimumCents&&r.midpointCents&&r.maximumCents)rows[g]=r as SalaryRange;else if(any)partial=true;
 }
 return{rows,partial};
}
export async function saveSalaryStructureAction(data:FormData):Promise<ActionNavigation>{
 const t=await getTranslations('rewardDataCentre');
 const year=Number(data.get('year')),scope=String(data.get('scope')??''),reason=String(data.get('reason')??'');
 const {rows,partial}=structureRows(data);
 if(partial)return go(data,back(data,{error:t('structure.partial')}));
 try{
  const ctx=await getBrowserCommandSession();
  if(!scope){
   const saved=await saveRewardGroupSalaryStructure(ctx,{year,rows,reason,summaryDigest:String(data.get('summaryDigest')??'')||null});
   if(!saved.saved)return go(data,back(data,{error:t('structure.confirmReleased',{count:saved.confirm.summary.affected.length}),confirm:saved.confirm.digest}));
  }else{
   const [kind,id]=scope.split(':');
   await saveRewardSalaryOverride(ctx,{year,scopeKind:kind==='company'?'company':'business_unit',scopeId:id,data:Object.keys(rows).length?{rows}:null,reason});
  }
 }catch(error){return fail(data,error);}
 return go(data,back(data,{toast:t('structure.saved')},['confirm']));
}
export async function uploadSalaryStructureAction(data:FormData):Promise<ActionNavigation>{
 const t=await getTranslations('rewardDataCentre');
 const file=data.get('file');
 if(!(file instanceof File)||!file.size)return go(data,back(data,{error:t('structure.noFile')}));
 if(!/\.(csv|xlsx)$/i.test(file.name)||file.size>1_000_000)return go(data,back(data,{error:t('structure.csvOnly')}));
 try{
  const csv=/\.xlsx$/i.test(file.name)?await (await import('@/lib/spreadsheet')).workbookToCsvText(await file.arrayBuffer()):await file.text();
  const result=await uploadRewardSalaryStructure(await getBrowserCommandSession(),{year:Number(data.get('year')),csv,reason:String(data.get('reason')??''),summaryDigest:String(data.get('summaryDigest')??'')||null});
  if(!result.saved){
   if('confirm' in result&&result.confirm)return go(data,back(data,{error:t('structure.confirmReleased',{count:result.confirm.summary.affected.length}),confirm:result.confirm.digest}));
   const first=result.problems.slice(0,5).map(p=>t('structure.problem',{line:p.line,reason:t(`structure.problems.${p.reason}`)})).join(' · ');
   return go(data,back(data,{error:t('structure.rejected',{count:result.problems.length,first})}));
  }
  return go(data,back(data,{toast:t('structure.uploaded',{count:result.overrides+result.groups})},['confirm']));
 }catch(error){return fail(data,error);}
}

/** Progress of the signed-in user's own cycle refresh job (row-level security: the creator only). */
export async function cycleRefreshProgressAction(jobId:string):Promise<{ok:true;progress:BulkJobProgress}|{ok:false}>{
 try{return{ok:true,progress:bulkJobProgress(await readBulkJob(await getBrowserCommandSession(),jobId,REWARD_CYCLE_REFRESH_KIND))};}catch{return{ok:false};}
}
