/**
 * Lifecycle service facade (ADR-0080 D11, ADR-0095). The ONE module outside-the-pack callers import for
 * lifecycle services. Server-only in practice (drags in db/client).
 */
export { LifecycleError, LEVEL } from '../../core/lifecycle-base';
export * from '../../core/lifecycle-config';
export * from '../../core/lifecycle-cases';
export * from '../../core/lifecycle-it';
export * from '../../core/lifecycle-assets';
export * from '../../core/lifecycle-self';
export * from '../../core/lifecycle-import';
export * from '../../core/lifecycle-worklist';
export { lifecycleHubTileCounts } from '../../core/lifecycle-hub';
export * from '../../core/lifecycle-export';
export * from '../../core/lifecycle-rules';
export * from '../../core/lifecycle-defaults';

export * from './onboarding/service';
export * from './v9/entrypoints';
export type { Workspace as LifecycleV9Workspace, Command as LifecycleV9Command, OwnCase as LifecycleV9OwnCase, CaseDetail as LifecycleV9CaseDetail, UpdatedEmailPreview as LifecycleV9UpdatedEmailPreview, WorkflowRemovalPreview as LifecycleV9WorkflowRemovalPreview, WorkflowRemovalResult as LifecycleV9WorkflowRemovalResult } from './v9/service';
/** Narrow source handoff; the native owner supplies every canonical input and deduplicates its receipt. */
export async function createProbationOffboardingTx(tx:import('../../db/client').Tx,ctx:import('../../db/client').SessionContext,caseId:string):Promise<string>{
 const{sql}=await import('drizzle-orm');const[row]=await tx.execute<{intent:{employmentId:string;type:'Non-confirmation';noticeDate:string;lastDay:string;offboardingCaseId?:string}}>(sql`select app.probation_offboarding_intent(${caseId}::uuid) as intent`);
 if(row.intent.offboardingCaseId)return row.intent.offboardingCaseId;
 const{v9CreateOffboardingTx}=await import('./v9/service');return v9CreateOffboardingTx(tx,ctx,{employmentId:row.intent.employmentId,type:row.intent.type,noticeDate:row.intent.noticeDate,lastDay:row.intent.lastDay},{kind:'probation',caseId});
}
export {v9WorkflowNavigationAllowed} from './v9/navigation';
/** AI-native P3-5: the registers' open cases (one bounded read) and the registers' menu row with its rule. */
export {openLifecycleCases,lifecycleRegisterCompanyIds,LIFECYCLE_OPEN_CASES_MAX,LIFECYCLE_STAFF_ROW} from './v9/registers';
export type {LifecycleOpenCase,LifecycleOpenCases} from './v9/registers';

export async function searchOnboardingRecipientUsers(...args: Parameters<typeof import('./v9/recipient-directory').searchOnboardingRecipientUsers>) {
  return (await import('./v9/recipient-directory')).searchOnboardingRecipientUsers(...args);
}
export * from './resignation/service';

/** Managed resignations hand off only native source facts within the caller's admitted transaction. */
export async function createResignationOffboardingTx(tx:import('../../db/client').Tx,ctx:import('../../db/client').SessionContext,caseId:string):Promise<string>{
 const {sql}=await import('drizzle-orm');
 // A failed constructor must roll back its writes and local admission before the
 // workflow records a recoverable domain failure in the surrounding transaction.
 return tx.transaction(async handoffTx=>{
  await handoffTx.execute(sql`select app.resignation_offboarding_admit(${caseId}::uuid)`);
  const [row]=await handoffTx.execute<{intent:{employmentId:string;type:import('../../lib/lifecycle-v9-model').ExitType;noticeDate:string;lastDay:string;offboardingCaseId:string|null}}>(sql`select app.resignation_offboarding_intent(${caseId}::uuid) as intent`);
  let result=row.intent.offboardingCaseId;
  if(!result){
   const {v9CreateOffboardingTx}=await import('./v9/service');
   result=await v9CreateOffboardingTx(handoffTx,ctx,{employmentId:row.intent.employmentId,type:row.intent.type,noticeDate:row.intent.noticeDate,lastDay:row.intent.lastDay},{kind:'resignation',caseId});
  }
  await handoffTx.execute(sql`select set_config('app.resignation_handoff','',true)`);
  return result;
 });
}

/** Lifecycle owns resignation posting composition; Personnel remains the movement writer. */
export {offboardingPostingAccess,offboardingPostingChoices,rejectOffboardingPosting} from '../../core/resignation-clearance';
/** Admit only the deterministic email payload being queued, never a caller-selected runtime claim. */
export async function prepareResignationEmailTx(tx:import('../../db/client').Tx,ctx:import('../../db/client').SessionContext,input:{caseId:string;key:string;to:readonly string[];cc:readonly string[];subject:string;body:string;content?:import('../../lib/automation-email-ipc').AutomationEmailContent}):Promise<void>{
 const {prepareResignationProofTx}=await import('../../core/resignation-proof');
 await prepareResignationProofTx(tx,ctx,{operation:'email',caseId:input.caseId,args:{key:input.key,to:[...input.to],cc:[...input.cc],subject:input.subject,body:input.body,content:input.content??null}});
}

/** One-purpose date synchronization; ordinary Offboarding authority is never granted to the letter owner. */
export async function synchronizeResignationOffboardingLastDayTx(tx:import('../../db/client').Tx,ctx:import('../../db/client').SessionContext,input:{journeyId:string;oldLastDay:string;newLastDay:string}):Promise<void>{const{v9SynchronizeResignationLastDayTx}=await import('./v9/service');await v9SynchronizeResignationLastDayTx(tx,ctx,input);}

export {v9DocumentSigningWork,v9DocumentSigningWorkspace,v9ReadDocumentSigningWork,v9DocumentRouteAct,v9DocumentRouteEdit} from './v9/document-routing';
export type {V9DocumentSigningWork,V9DocumentRouteAction} from './v9/document-routing';
export { lifecycleTaskDocuments, lifecycleTaskCardDocuments, openOwnLifecycleDocument } from './v9/task-documents';
export {offboardingRequisition,updateOffboardingRequisitionItem} from './v9/offboarding-requisition';
export {offboardingRequisitions} from './v9/offboarding-requisition';

export {v9SubmitOwnDocumentCompletion,v9RefreshOwnDocumentCompletion,v9ReadPersonnelCompletion} from './v9/personnel-completion';
export async function recoverPersonnelCompletionRunsTx(...args:Parameters<typeof import('./v9/service').recoverPersonnelCompletionRunsTx>){
 return (await import('./v9/service')).recoverPersonnelCompletionRunsTx(...args);
}

/** Keep scheduler and queue registration imports independent of the server-only V9 runtime. */
export {v9PersonnelWritableKeys} from '../../lib/lifecycle-v9-personnel-keys';
export async function pushV9PersonnelTx(...args:Parameters<typeof import('../../core/lifecycle-v9-personnel').pushV9PersonnelTx>){
 return (await import('../../core/lifecycle-v9-personnel')).pushV9PersonnelTx(...args);
}
export type {ManagerEmailRecoveryTarget} from './v9/service';
export async function managerEmailRecoveryPage(...args:Parameters<typeof import('./v9/service').managerEmailRecoveryPage>){
 return (await import('./v9/service')).managerEmailRecoveryPage(...args);
}
export async function recoverManagerEmailHoldTx(...args:Parameters<typeof import('./v9/service').recoverManagerEmailHoldTx>){
 return (await import('./v9/service')).recoverManagerEmailHoldTx(...args);
}
export {requestManagerEmailRecovery,lifecycleManagerRecoveryHandler} from '../../core/lifecycle-manager-recovery';
export {lifecyclePersonnelCompletionPreviewHandler,lifecyclePersonnelCompletionRecoveryHandler} from '../../core/lifecycle-personnel-completion-recovery';
