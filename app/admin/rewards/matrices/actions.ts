'use server';
/** Boards 5cbc73b6 and e87723c4 — Matrices saves: the merit matrix (Save as draft, Save and make active, Discard the
 * draft, or Import from Excel, which only previews: the values come back to the page and nothing is saved), the bonus
 * months matrix and the branch factors (a save or a reset to the shipped default with a reason). The library service
 * validates and logs; a high-impact library change (a version already used by a released review) asks for confirmation
 * of its summary first. Keeps the app frame (ADR 0181). */
import {redirect} from 'next/navigation';
import {getTranslations} from 'next-intl/server';
import {getBrowserCommandSession} from '@/lib/session';
import {requestsClientNavigation,type ActionNavigation} from '@/lib/action-navigation';
import {saveRewardBonusMonths,saveRewardBranchFactors,saveRewardMeritMatrix,RewardMatrixError} from '@/packs/rewards/libraries';
import {workbookRows} from '@/packs/rewards/setup-workbook';
import {RewardSetupError} from '@/packs/rewards/setup-model';
import {RewardConfigReviewError} from '@/packs/rewards/config-change-model';
import {BRANCH_SEGMENTS,MATRIX_GRADES,meritMatrixFromWorkbook,meritPercentBp,type MonthsRow} from '@/packs/rewards/matrices-model';
import {performances,talents} from '@/packs/rewards/model';

const go=(data:FormData,href:string):ActionNavigation=>{if(requestsClientNavigation(data))return{navigate:href};redirect(href);};
const page=(data:FormData,extra:Record<string,string>={},hash='')=>{const year=Number(data.get('year')),tab=String(data.get('tab')??'');
 const q=new URLSearchParams({...(Number.isInteger(year)?{year:String(year)}:{}),...(['bonus','branch'].includes(tab)?{tab}:{}),...extra});return `/admin/rewards/matrices?${q}${hash}`;};
const months=(v:FormDataEntryValue|null)=>{const s=String(v??'').trim();return /^\d{1,3}(\.\d{1,2})?$/.test(s)?Math.round(Number(s)*10000):Number.NaN;};
async function failed(data:FormData,error:unknown,hash:string){
 const t=await getTranslations('rewardMatrices');
 if(!(error instanceof RewardMatrixError||error instanceof RewardSetupError||error instanceof RewardConfigReviewError))console.error('Matrices save failed',error);
 const message=error instanceof RewardMatrixError||error instanceof RewardSetupError||error instanceof RewardConfigReviewError?error.message:t('errors.failed');
 return go(data,page(data,{error:message},hash));
}
/** e87723c4 — mode draft | active | discard saves through the library service; mode import reads the file and returns
 *  the page with the values as a preview (nothing saved). A row out of order is only a warning on the page. */
export async function saveMeritMatrixAction(data:FormData):Promise<ActionNavigation>{
 const t=await getTranslations('rewardMatrices');
 const mode=String(data.get('mode')??'active'),reset=data.get('reset')==='1';
 if(mode==='import'){
  const file=data.get('file');
  if(!(file instanceof File)||!file.size)return go(data,page(data,{error:t('errors.importFile')},'#mx-merit'));
  try{
   const read=meritMatrixFromWorkbook(workbookRows(new Uint8Array(await file.arrayBuffer())));
   if(read.problems.length)return go(data,page(data,{error:t('errors.importProblems',{problems:read.problems.slice(0,5).join(', ')})},'#mx-merit'));
   return go(data,page(data,{import:talents.flatMap(tal=>read.matrix[tal]).join(','),importName:file.name.slice(0,120)},'#mx-merit'));
  }catch(error){return failed(data,error,'#mx-merit');}
 }
 if(!['draft','active','discard'].includes(mode))return go(data,page(data,{error:t('errors.failed')},'#mx-merit'));
 const matrix=Object.fromEntries(talents.map(tal=>[tal,[0,1,2].map(i=>meritPercentBp(data.get(`${tal}.${i}`)))]));
 const source=String(data.get('source')??'entered');
 try{await saveRewardMeritMatrix(await getBrowserCommandSession(),{year:Number(data.get('year')),matrix,reason:String(data.get('reason')??''),reset,mode:mode as 'draft'|'active'|'discard',
  draftId:String(data.get('draftId')??'')||null,lock:data.get('lock')===null?null:Number(data.get('lock')),source:(['entered','copied','imported','default'].includes(source)?source:'entered') as 'entered'}); }
 catch(error){return failed(data,error,'#mx-merit');}
 return go(data,page(data,{toast:mode==='draft'?t('toast.drafted'):mode==='discard'?t('toast.discarded'):t('toast.activated')},'#mx-merit'));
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
