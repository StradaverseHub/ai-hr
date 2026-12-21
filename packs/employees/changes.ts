/**
 * The Employees pack's change steps (AI-native rebuild, phase 2 slice P2-2 — docs/adr/2026-12-14-ai-native-rebuild.md).
 *
 * The same shape as packs/claims/changes.ts: each change in ./tools.ts runs only through the checkpoint (core/checkpoint),
 * in its transaction, as the caller. Every write is the owner's own function, reached through the ADR-0151 reviewed
 * sources, which re-read the record under its lock and require the reviewed values unchanged:
 *  - employees.reject_profile_request   core/assistant-actions/profile-request-rejection-source.ts (decideProfileChange);
 *  - employees.update_document_details  core/assistant-actions/document-metadata-source.ts (updateEmployeeDocumentMeta).
 *
 * Both are the person's words: the rejection reason, and a document's title, category and description, are typed on the
 * card (humanInputs), never by a model. The two sources bind what the person typed into their own digest, so the card's
 * digest is drawn over the record as it stands with the person's words held at a fixed stand-in: the record unchanged
 * gives the same digest at confirm, and the person's real words are then reviewed and written by the source itself.
 *
 * Locks: each owner's own, in its own order and mode (the rejection takes the Access configuration barrier, the leave
 * dependency lock and Access exclusive; the document edit takes Access exclusive). The AI control check that follows
 * joins the lock already held.
 */
import {createHash} from 'node:crypto';
import {sql} from 'drizzle-orm';
import type {SessionContext,Tx} from '../../db/client';
import {lockAccessConfigurationWriteTx} from '../../core/access-configuration-lock';
import {lockLeaveDependencyConfigurationTx} from '../../core/leave-dependency-lock';
import {
 ProfileRequestRejectionUnavailable,confirmProfileRequestRejectionSourceTx,prepareProfileRequestRejectionSourceTx,reconcileProfileRequestRejectionSourceTx,
 withProfileRequestRejectionSubjectTx,
} from '../../core/assistant-actions/profile-request-rejection-source';
import {
 DocumentMetadataUnavailable,confirmDocumentMetadataSourceTx,prepareDocumentMetadataSourceTx,reconcileDocumentMetadataSourceTx,withDocumentMetadataSubjectTx,
} from '../../core/assistant-actions/document-metadata-source';
import type {AssignedSubject} from '../../core/assistant-actions/generic-assigned-review-store';
import {PROFILE_REQUEST_REJECTION_ACTION} from '../../lib/assistant-actions/profile-request-rejection-contract';
import {DOCUMENT_METADATA_ACTION} from '../../lib/assistant-actions/document-metadata-contract';
import {ToolChangeInputError,ToolChangeRefusedError,type ToolChangePreview,type ToolChangeReceipt,type ToolChangeSteps,type ToolChangeSubject} from '../../core/tool-contract';
import {isApprovalDecisionRefusal} from '../../core/approvals';
import {EssProfileError} from '../../lib/personnel-ess-model';
import {EmployeeDocumentError,prepareEmployeeDocumentMetadataTx} from './service';

const digest=(...parts:readonly (string|null)[])=>createHash('sha256').update(JSON.stringify(parts),'utf8').digest('hex');
/** Who the digest was drawn for: a review is one person's. */
const reviewedFor=(contract:string,ctx:SessionContext,sourceDigest:string)=>
 digest(contract+':v1',ctx.tenantId,ctx.userId??null,ctx.personId??null,sourceDigest);
const refused=(code:string):ToolChangePreview=>({allowed:false,code,companyId:null,subject:null});
const changed=()=>new ToolChangeRefusedError('changed');
const inputIssue=(contract:string,path:string,message:string)=>
 new ToolChangeInputError(contract,Object.freeze([Object.freeze({path,code:'required',message})]));

/** The sources' own "needs another look" and the owners' native refusals mean the same to a card: the person does it on
 * the product's page. Any other error is a fault and is thrown. */
const isRefusal=(error:unknown)=>error instanceof ProfileRequestRejectionUnavailable||error instanceof DocumentMetadataUnavailable
 ||error instanceof EmployeeDocumentError
 // The profile service's own refusals, which the rejection source passes through: a request that is the caller's own,
 // is no longer pending, or that the caller may not decide.
 ||error instanceof EssProfileError||isApprovalDecisionRefusal(error,'profile change');
async function previewed(code:string,work:()=>Promise<ToolChangePreview>){
 try{return await work();}catch(error){if(isRefusal(error))return refused(code);throw error;}
}
async function written<T>(code:string,work:()=>Promise<T>){
 try{return await work();}catch(error){if(isRefusal(error))throw new ToolChangeRefusedError(code);throw error;}
}
function referenceOf(receipt:ToolChangeReceipt,code:string){
 const {id,employmentId}=receipt.subject;
 if(!id||!employmentId||!receipt.eventId)throw new ToolChangeRefusedError(code);
 return {subjectId:id,employmentId,eventId:receipt.eventId};
}

// ── employees.reject_profile_request ─────────────────────────────────────────────

const REJECT='employees.reject_profile_request',PERSONNEL_PAGE='use_personnel_page';
type RejectInput={profileRequestId:string;reason?:string};
/** A fixed stand-in for the person's reason while the card is drawn: the source runs the rejection in a savepoint it
 * rolls back, and needs some reason to do it. It never reaches a record. */
const REASON_STAND_IN='(reason typed by the person on the card)';
const requestSubject=(s:AssignedSubject):ToolChangeSubject=>({kind:'profile_change_request',id:s.subjectId.toLowerCase(),employmentId:s.employmentId.toLowerCase()});
const rejectHuman=(s:AssignedSubject,reason:string)=>({action:PROFILE_REQUEST_REJECTION_ACTION,contractVersion:1 as const,employmentId:s.employmentId,
 subjectId:s.subjectId,reason});
/** Reject another person's pending profile change request that waits for the caller, with the person's reason. Nothing
 * in the employee's record changes; the reason is shown to the employee. Approving stays in Personnel. */
export const REJECT_PROFILE_REQUEST_STEPS:ToolChangeSteps<RejectInput>=Object.freeze({
 async lock(tx:Tx,ctx:SessionContext,input:RejectInput){
  // Confirm only: the reason is the person's, typed on the card.
  if(!input.reason?.trim())throw inputIssue(REJECT,'reason','A rejection needs the person\'s reason.');
  // profileRequestRejectionContextTx's own locks, in its order.
  await tx.execute(sql`select app.access_configuration_write_lock()`);
  await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
  await lockAccessConfigurationWriteTx(tx,ctx.tenantId);
 },
 preview:(tx:Tx,ctx:SessionContext,input:RejectInput)=>previewed(PERSONNEL_PAGE,()=>withProfileRequestRejectionSubjectTx(tx,ctx,input.profileRequestId,'pending',async(fresh,s)=>{
  const source=await prepareProfileRequestRejectionSourceTx(tx,fresh,rejectHuman(s,REASON_STAND_IN));
  return {allowed:true as const,review:source.review,reviewedDigest:reviewedFor(REJECT,ctx,source.reviewedDigest),companyId:s.companyId,
   subject:requestSubject(s),subjectIsCaller:false};
 })),
 commit:(tx:Tx,ctx:SessionContext,input:RejectInput,reviewed:Readonly<{reviewedDigest:string}>)=>written(PERSONNEL_PAGE,async()=>{
  const reason=input.reason?.trim();
  if(!reason)throw new ToolChangeRefusedError('reason_required');
  const done=await withProfileRequestRejectionSubjectTx(tx,ctx,input.profileRequestId,'pending',async(fresh,s)=>{
   const card=await prepareProfileRequestRejectionSourceTx(tx,fresh,rejectHuman(s,REASON_STAND_IN));
   if(reviewedFor(REJECT,ctx,card.reviewedDigest)!==reviewed.reviewedDigest)return null;
   const human=rejectHuman(s,reason),source=await prepareProfileRequestRejectionSourceTx(tx,fresh,human);
   const written=await confirmProfileRequestRejectionSourceTx(tx,fresh,human,source.reviewedDigest);
   return {kind:'profile_change_request_rejected',targetId:s.subjectId,eventId:written.eventId,subject:requestSubject(s)};
  });
  if(!done)throw changed();
  return done;
 }),
 reconcile:(tx:Tx,ctx:SessionContext,receipt:ToolChangeReceipt)=>written(PERSONNEL_PAGE,async()=>{
  const reference=referenceOf(receipt,PERSONNEL_PAGE);
  await withProfileRequestRejectionSubjectTx(tx,ctx,reference.subjectId,'recorded',fresh=>reconcileProfileRequestRejectionSourceTx(tx,fresh,reference));
  return {currentStatus:'rejected' as const};
 }),
});

// ── employees.update_document_details ───────────────────────────────────────────

const UPDATE_DOCUMENT='employees.update_document_details',DOCUMENTS_TAB='use_documents_tab';
type DocumentInput={documentId:string;title?:string;category?:string|null;description?:string|null};
type DocumentFields={title:string;category:string|null;description:string|null};
const documentSubject=(s:AssignedSubject):ToolChangeSubject=>({kind:'employee_document',id:s.subjectId.toLowerCase(),employmentId:s.employmentId.toLowerCase()});
const documentHuman=(s:AssignedSubject,fields:DocumentFields)=>({action:DOCUMENT_METADATA_ACTION,contractVersion:1 as const,employmentId:s.employmentId,
 subjectId:s.subjectId,fields});
/** The document's details as they stand: the card's stand-in for what the person will type. */
async function currentFields(tx:Tx,fresh:SessionContext,s:AssignedSubject):Promise<DocumentFields>{
 const native=await prepareEmployeeDocumentMetadataTx(tx,fresh,{documentId:s.subjectId,title:'-'});
 return {title:native.before.title,category:native.before.category??null,description:native.before.description??null};
}
/** Change one ordinary document's title, category or description on an employee's record, as the person types them.
 * The file is untouched; an issued letter stays in the letter register. */
export const UPDATE_DOCUMENT_DETAILS_STEPS:ToolChangeSteps<DocumentInput>=Object.freeze({
 async lock(tx:Tx,ctx:SessionContext,input:DocumentInput){
  // Confirm only: the new title is the person's, typed on the card; a category or description left out stays as it is.
  if(!input.title?.trim())throw inputIssue(UPDATE_DOCUMENT,'title','The person types the document\'s title.');
  await lockAccessConfigurationWriteTx(tx,ctx.tenantId);
 },
 preview:(tx:Tx,ctx:SessionContext,input:DocumentInput)=>previewed(DOCUMENTS_TAB,()=>withDocumentMetadataSubjectTx(tx,ctx,input.documentId,'pending',async(fresh,s)=>{
  const source=await prepareDocumentMetadataSourceTx(tx,fresh,documentHuman(s,await currentFields(tx,fresh,s)));
  return {allowed:true as const,review:source.review,reviewedDigest:reviewedFor(UPDATE_DOCUMENT,ctx,source.reviewedDigest),companyId:s.companyId,
   subject:documentSubject(s),subjectIsCaller:false};
 })),
 commit:(tx:Tx,ctx:SessionContext,input:DocumentInput,reviewed:Readonly<{reviewedDigest:string}>)=>written(DOCUMENTS_TAB,async()=>{
  const title=input.title?.trim();
  if(!title)throw new ToolChangeRefusedError('title_required');
  const done=await withDocumentMetadataSubjectTx(tx,ctx,input.documentId,'pending',async(fresh,s)=>{
   const current=await currentFields(tx,fresh,s),card=await prepareDocumentMetadataSourceTx(tx,fresh,documentHuman(s,current));
   if(reviewedFor(UPDATE_DOCUMENT,ctx,card.reviewedDigest)!==reviewed.reviewedDigest)return null;
   const human=documentHuman(s,{title,category:input.category===undefined?current.category:input.category,
    description:input.description===undefined?current.description:input.description});
   const source=await prepareDocumentMetadataSourceTx(tx,fresh,human);
   const saved=await confirmDocumentMetadataSourceTx(tx,fresh,human,source.reviewedDigest);
   return {kind:'employee_document_details_changed',targetId:s.subjectId,eventId:saved.eventId,subject:documentSubject(s)};
  });
  if(!done)throw changed();
  return done;
 }),
 reconcile:(tx:Tx,ctx:SessionContext,receipt:ToolChangeReceipt)=>written(DOCUMENTS_TAB,async()=>{
  const reference=referenceOf(receipt,DOCUMENTS_TAB);
  await withDocumentMetadataSubjectTx(tx,ctx,reference.subjectId,'recorded',fresh=>reconcileDocumentMetadataSourceTx(tx,fresh,reference));
  return {saved:true as const};
 }),
});
