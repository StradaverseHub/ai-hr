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
import {RewardErCaseError,applyRewardErCaseUpload,closeRewardErCase,previewRewardErCaseUpload,rewardErCaseEmployees,saveRewardErCase,type RewardErCaseUploadPreview} from '@/packs/rewards/er-cases';
import {REWARD_ER_CASE_UPLOAD_MAX_BYTES} from '@/packs/rewards/er-case-model';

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

/* Boards 5932fc04 + 8144aa3b — Data Centre › IR / ER cases: add, edit, close, the employee picker and the upload
 * (preview, then save). Group Rewards, HR Admin and the Group ER contact only (packs/rewards/er-cases.ts re-checks). */
async function erCaseFail(data:FormData,error:unknown):Promise<ActionNavigation>{
 const t=await getTranslations('rewardDataCentre.erCases');
 const key=error instanceof RewardErCaseError?error.code:'failed';
 if(key==='failed')console.error('IR / ER case save failed',error);
 return go(data,back(data,{error:t(`errors.${key}`)}));
}
const flag=(data:FormData,name:string)=>data.get(name)==='on'||data.get(name)==='true';
export async function saveErCaseAction(data:FormData):Promise<ActionNavigation>{
 const id=String(data.get('id')??'')||null;
 try{
  await saveRewardErCase(await getBrowserCommandSession(),{id,revision:Number(data.get('revision')??0),employmentId:String(data.get('employmentId')??'')||null,
   rewardYear:Number(data.get('rewardYear')),caseRef:String(data.get('caseRef')??''),recordedOn:String(data.get('recordedOn')??''),
   promotion:flag(data,'promotion'),bonus:flag(data,'bonus'),increment:flag(data,'increment'),note:String(data.get('note')??''),reason:String(data.get('reason')??'')});
 }catch(error){return erCaseFail(data,error);}
 const t=await getTranslations('rewardDataCentre.erCases');return go(data,back(data,{toast:id?t('toast.saved'):t('toast.added')},['panel']));
}
export async function closeErCaseAction(data:FormData):Promise<ActionNavigation>{
 try{await closeRewardErCase(await getBrowserCommandSession(),{id:String(data.get('id')??''),revision:Number(data.get('revision')??0),reason:String(data.get('reason')??'')});}
 catch(error){return erCaseFail(data,error);}
 const t=await getTranslations('rewardDataCentre.erCases');return go(data,back(data,{toast:t('toast.closed')},['panel']));
}
/** The Add form's picker (a read, not a save): current employees by name or ID. */
export async function searchErCaseEmployeesAction(query:string){
 return rewardErCaseEmployees(await getBrowserCommandSession(),String(query??'').slice(0,80));
}
async function uploadCsv(file:FormDataEntryValue|null):Promise<string|null>{
 if(!(file instanceof File)||!file.size||!/\.(csv|xlsx)$/i.test(file.name)||file.size>REWARD_ER_CASE_UPLOAD_MAX_BYTES)return null;
 return /\.xlsx$/i.test(file.name)?(await import('@/lib/spreadsheet')).workbookToCsvText(await file.arrayBuffer()):file.text();
}
/** Preview an upload (nothing is written): rows to add, update, unchanged and rejected with their reason. */
export async function previewErCaseUploadAction(data:FormData):Promise<{ok:true;preview:RewardErCaseUploadPreview}|{ok:false;error:string}>{
 const t=await getTranslations('rewardDataCentre.erCases');
 const csv=await uploadCsv(data.get('file'));if(csv===null)return{ok:false,error:t('errors.file')};
 try{return{ok:true,preview:await previewRewardErCaseUpload(await getBrowserCommandSession(),csv)};}
 catch(error){if(!(error instanceof RewardErCaseError))console.error('IR / ER case preview failed',error);return{ok:false,error:t(`errors.${error instanceof RewardErCaseError?error.code:'failed'}`)};}
}
/** Save an upload: the previewed file again, bound to its token, admitted as a background job (bulk-job kernel) that
 *  applies only the accepted rows in short chunk transactions. The tab shows the job's progress; the bell its end. */
export async function applyErCaseUploadAction(data:FormData):Promise<ActionNavigation>{
 const t=await getTranslations('rewardDataCentre.erCases'),file=data.get('file');
 const csv=await uploadCsv(file);if(csv===null)return go(data,back(data,{error:t('errors.file')}));
 const count=Math.max(0,Math.trunc(Number(data.get('accepted'))||0));
 try{await applyRewardErCaseUpload(await getBrowserCommandSession(),{token:String(data.get('token')??''),reason:String(data.get('reason')??''),
  fileName:file instanceof File?file.name.slice(0,200):''},csv);}
 catch(error){
  if(error instanceof BulkJobError&&error.message===BULK_JOB_ALREADY_RUNNING)return go(data,back(data,{error:t('errors.running')}));
  return erCaseFail(data,error);
 }
 return go(data,back(data,{toast:t('toast.uploadStarted',{count})},['panel']));
}
