'use server';
/** Board 6cf6ad1c (Reward Desk v42 Team Review): the company form's decision, override-cell and successor actions. Every
 * rule stays in the review owner (packs/rewards/service.ts decideRewardUnit / saveRewardEntry): the route, the role, the
 * blocking flags, the 10-character return reason, the return target and the override reason are checked there. The
 * decision keeps the app frame (ADR 0181 decision 4): from an <ActionNavigateForm> it returns where to go. */
import {redirect} from 'next/navigation';
import {getTranslations} from 'next-intl/server';
import {ZodError} from 'zod';
import {getBrowserCommandSession,getSession} from '@/lib/session';
import {publicErrorMessage} from '@/lib/public-error';
import {requestsClientNavigation,type ActionNavigation} from '@/lib/action-navigation';
import {acceptRewardDataUpdate,applyRewardDataCorrection,confirmRewardDataChange,decideRewardUnit,requestRewardDataRefresh,rewardDataRefreshStatus,saveRewardEntryCell,setRewardLumpPlan,type RewardDataRefreshRequest} from '@/packs/rewards/service';
import {rewardReviewSyncLine,type RewardReviewSyncLine} from '@/packs/rewards/data-sync-model';
import {rewardSuccessorCandidates,type RewardSuccessorCandidate} from '@/packs/rewards/team-review';
import {isSalaryReductionAttempt} from '@/packs/rewards/model';
import {parseRewardCellValue,RewardCellInputError,type RewardCellField} from '@/packs/rewards/review-cell';
import {deskRow,deskSummary,deskTotals,filterDeskRows,parseDeskFilters} from '../desk/desk-model';
import type {RewardCellResult} from '../../actions';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const go=(data:FormData,href:string):ActionNavigation=>{if(requestsClientNavigation(data))return{navigate:href,refreshShellApprovals:true};redirect(href);};
async function errorText(error:unknown){
 if(isSalaryReductionAttempt(error))return (await getTranslations('rewards'))('unitBonus.noReduction');
 return error instanceof ZodError?error.issues.map(i=>i.message).join('; '):publicErrorMessage(error);
}

/** Submit / Approve / Send on / Return (to the Company CEO or the BU CEO) from the company form or the Approvals page. */
export async function decideTeamAction(data:FormData):Promise<ActionNavigation>{
 const unitId=String(data.get('unitId')??''),back=String(data.get('back')??'');
 const page=back==='approvals'?'/rewards/approvals':`/rewards/${encodeURIComponent(unitId)}`;
 const action=String(data.get('action')??''),returnTo=data.get('returnTo')==='bg'?'bg':'bu';
 if(!UUID.test(unitId)||!['submit','approve','return'].includes(action))return go(data,`${page}?error=${encodeURIComponent((await getTranslations('rewardTeamReview'))('errors.invalid'))}`);
 const t=await getTranslations('rewardTeamReview');
 try{
  await decideRewardUnit(await getBrowserCommandSession(),unitId,Number(data.get('revision')),action as 'submit'|'approve'|'return',String(data.get('reason')??''),false,returnTo);
 }catch(error){
  return go(data,`${page}?error=${encodeURIComponent(await errorText(error))}`);
 }
 return go(data,`${page}?toast=${encodeURIComponent(t(`toast.${action==='return'?(returnTo==='bg'?'returnedBg':'returnedBu'):action}`))}`);
}

/** 182c7136 — the approver at the review's current step accepts the 31 Dec data update (recorded on the review's
 *  Activity) before approving; the owner (acceptRewardDataUpdate) authorizes first and pins the updated inputs. */
export async function acceptDataUpdateAction(data:FormData):Promise<ActionNavigation>{
 const unitId=String(data.get('unitId')??''),page=`/rewards/${encodeURIComponent(unitId)}`;
 const t=await getTranslations('rewardTeamReview');
 if(!UUID.test(unitId))return go(data,`/rewards?error=${encodeURIComponent(t('errors.invalid'))}`);
 try{await acceptRewardDataUpdate(await getBrowserCommandSession(),unitId,Number(data.get('revision')));}
 catch(error){return go(data,`${page}?error=${encodeURIComponent(await errorText(error))}`);}
 return go(data,`${page}?toast=${encodeURIComponent(t('dataUpdate.acceptedToast'))}`);
}

/** A cell save at the CTRO step: the same owner as saveRewardCell, carrying the override reason. */
export async function saveTeamCell(unitId:string,revision:number,entryId:string,field:RewardCellField,value:string,rawFilters:unknown,overrideReason:string):Promise<RewardCellResult>{
 const t=await getTranslations('rewards');
 try{
  if(!Number.isInteger(revision))throw new RewardCellInputError('percent');
  parseRewardCellValue(field,value);
  const after=await saveRewardEntryCell(await getSession(),unitId,revision,entryId,field,value,String(overrideReason??'').slice(0,2000));
  if(!after)throw new Error(t('desk.cell.unavailable'));
  const raw=rawFilters&&typeof rawFilters==='object'?rawFilters as Record<string,unknown>:{};
  const filtered=filterDeskRows(after.rows,after.flags,parseDeskFilters(raw)).map(r=>deskRow(after,r,after.flags));
  const updated=after.rows.find(r=>r.id===entryId);
  return {ok:true,revision:after.unit.revision,row:updated?deskRow(after,updated,after.flags):null,summary:deskSummary(after),totals:deskTotals(filtered),flags:after.flags};
 }catch(error){
  if(error instanceof RewardCellInputError)return {ok:false,stale:false,error:t(`desk.cell.invalid.${error.kind}`)};
  const message=error instanceof Error?error.message:'';
  if(/changed in another session/.test(message))return {ok:false,stale:true,error:t('desk.cell.stale')};
  return {ok:false,stale:false,error:await errorText(error)};
 }
}

/** 251eb59b rev 2 — the Lump sum tile's plan switch. The owner (setRewardLumpPlan) authorizes first (Group Rewards, the
 *  CTRO or HR Admin (Rewards); until approved) and records the change; the tile redraws the page below the frame. */
export async function lumpPlanAction(unitId:string,revision:number,plan:'standard'|'h',on:boolean):Promise<{ok:true;revision:number}|{ok:false;error:string}>{
 try{
  if(!UUID.test(String(unitId)))throw new Error((await getTranslations('rewardTeamReview'))('errors.invalid'));
  const result=await setRewardLumpPlan(await getBrowserCommandSession(),unitId,Number(revision),{plan,on});
  return {ok:true,revision:result.revision};
 }catch(error){return {ok:false,error:await errorText(error)};}
}

/** fc1ce5ce — "Refresh data": asks for one update of this review from Employee Core (the owner, requestRewardDataRefresh,
 *  authorizes: anyone who can view it, at draft or with the BU CEO). The update runs in the worker; the sync line then
 *  polls dataRefreshStatusAction and redraws the page when it has finished. */
export async function requestDataRefreshAction(unitId:string):Promise<{ok:true;request:RewardDataRefreshRequest}|{ok:false;error:string}>{
 try{
  if(!UUID.test(String(unitId)))throw new Error((await getTranslations('rewardTeamReview'))('errors.invalid'));
  return {ok:true,request:await requestRewardDataRefresh(await getBrowserCommandSession(),unitId)};
 }catch(error){return {ok:false,error:await errorText(error)};}
}
/** fc1ce5ce — the sync line's status poll while a requested update is open: one statement (app.reward_unit_sync_state). */
export async function dataRefreshStatusAction(unitId:string):Promise<{ok:true;line:RewardReviewSyncLine|null}|{ok:false;error:string}>{
 try{
  if(!UUID.test(String(unitId)))throw new Error((await getTranslations('rewardTeamReview'))('errors.invalid'));
  return {ok:true,line:rewardReviewSyncLine(await rewardDataRefreshStatus(await getSession(),unitId))};
 }catch(error){return {ok:false,error:await errorText(error)};}
}
/** fc1ce5ce — "Checked – keep recommendation" on a person flagged "Data changed since recommendation" (DATA-06). */
export async function confirmDataChangeAction(unitId:string,revision:number,entryId:string):Promise<{ok:true;revision:number}|{ok:false;error:string}>{
 try{
  if(!UUID.test(String(unitId))||!UUID.test(String(entryId)))throw new Error((await getTranslations('rewardTeamReview'))('errors.invalid'));
  return {ok:true,...await confirmRewardDataChange(await getBrowserCommandSession(),unitId,Number(revision),entryId)};
 }catch(error){return {ok:false,error:await errorText(error)};}
}
/** fc1ce5ce — the correction from Team Review's Refresh (Group Rewards, the CTRO or HR Admin (Rewards); a reason of at
 *  least 10 characters): applies exactly the previewed changes in one transaction (applyRewardDataCorrection). */
export async function applyTeamDataCorrectionAction(data:FormData):Promise<ActionNavigation>{
 const unitId=String(data.get('unitId')??''),page=`/rewards/${encodeURIComponent(unitId)}`;
 const t=await getTranslations('rewardTeamReview');
 if(!UUID.test(unitId))return go(data,`/rewards?error=${encodeURIComponent(t('errors.invalid'))}`);
 let result:{applied:boolean;changed:number};
 try{result=await applyRewardDataCorrection(await getBrowserCommandSession(),unitId,Number(data.get('revision')),String(data.get('digest')??''),String(data.get('reason')??''));}
 catch(error){return go(data,`${page}?refresh=correct&error=${encodeURIComponent(await errorText(error))}`);}
 return go(data,`${page}?toast=${encodeURIComponent(t(result.applied?'sync.correctedToast':'sync.listedToast',{count:result.changed}))}`);
}

/** The successor picker's search: name, job title, grade and company of active staff in the review's business unit. */
export async function searchSuccessorsAction(unitId:string,entryId:string,search:string):Promise<{ok:true;people:RewardSuccessorCandidate[]}|{ok:false;error:string}>{
 try{return {ok:true,people:await rewardSuccessorCandidates(await getSession(),unitId,entryId,String(search??'').slice(0,80))};}
 catch(error){return {ok:false,error:await errorText(error)};}
}
