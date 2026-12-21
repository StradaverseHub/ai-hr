/**
 * The Employees pack's change steps (AI-native rebuild, phase 2 slice P2-2 — docs/adr/2026-12-14-ai-native-rebuild.md).
 *
 * The same shape as packs/claims/changes.ts: each change in ./tools.ts runs only through the checkpoint (core/checkpoint),
 * in its transaction, as the caller. Every write is the owner's own function, reached through the ADR-0151 reviewed
 * sources, which re-read the record under its lock and require the reviewed values unchanged:
 *  - employees.reject_profile_request   core/assistant-actions/profile-request-rejection-source.ts (decideProfileChange);
 *  - employees.update_document_details  core/assistant-actions/document-metadata-source.ts (updateEmployeeDocumentMeta).
 *
 * P2-6 adds employees.request_profile_change, through core/assistant-actions/own-profile-change-source.ts
 * (requestProfileChange): the model names which details of the caller's own profile, and the person types every new
 * value on the card. The card's digest is drawn over those fields as they stand (the My Profile form's own baselines);
 * at confirm the source reviews and submits the person's values, checked by the profile owner as My Profile checks them.
 *
 * P2-5 adds employees.delete_document. It has no reviewed source of its own: its subject is the document-details source's
 * (an ordinary document of another employee whom the caller maintains, never a filed letter or contract), and its digest
 * is drawn here over the document row as it stands (its row version). Confirm re-reads it under the document's lock and
 * deletes through the owner's own deleteEmployeeDocumentTx, which records the deletion.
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
import {and,eq,isNull,sql} from 'drizzle-orm';
import {employeeDocument,employment,person} from '../../db/schema';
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
import {EmployeeDocumentError,deleteEmployeeDocumentTx,prepareEmployeeDocumentMetadataTx} from './service';
import {lockOwnProfileValueSubjectTx,readOwnProfileWorkspace} from '../../core/profile-edit';
import {
 OwnProfileChangeSourceUnavailable,confirmOwnProfileChangeSourceTx,prepareOwnProfileChangeSourceTx,reconcileOwnProfileChangeSourceTx,
} from '../../core/assistant-actions/own-profile-change-source';
import {OWN_PROFILE_CHANGE_ACTION} from '../../lib/assistant-actions/own-profile-change-contract';
import {personnelField,type PersonnelFieldDescriptor} from '../../lib/personnel-field-registry';
import type {EssScalar} from '../../lib/personnel-ess-model';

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
 ||error instanceof OwnProfileChangeSourceUnavailable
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

// ── employees.delete_document (P2-5) ────────────────────────────────────────────

const DELETE_DOCUMENT='employees.delete_document';
type DeleteInput={documentId:string};
/** The document as the card shows it, with its row version, or null when it is not an ordinary document any more. */
async function documentToDelete(tx:Tx,s:AssignedSubject){
 const [row]=await tx.select({title:employeeDocument.title,category:employeeDocument.category,mimeType:employeeDocument.mimeType,sizeBytes:employeeDocument.sizeBytes,
  employeeName:person.fullName,revision:sql<string>`${employeeDocument}.xmin::text`})
  .from(employeeDocument).innerJoin(employment,eq(employment.id,employeeDocument.employmentId)).innerJoin(person,eq(person.id,employment.personId))
  .where(and(eq(employeeDocument.id,s.subjectId),eq(employeeDocument.employmentId,s.employmentId),isNull(employeeDocument.letterArtifactId),isNull(employeeDocument.contractDocumentId)))
  .limit(1);
 if(!row)return null;
 const {revision,...review}=row;
 return {review:Object.freeze({...review,deletes:'document_and_file' as const}),digest:digest(DELETE_DOCUMENT+':source:v1',s.subjectId,s.employmentId,revision,JSON.stringify(review))};
}
/** Delete one ordinary document, with its file, from another employee's record. The person confirms it on the card;
 * nothing is typed. It cannot be undone: the file is gone, and the deletion is recorded. */
export const DELETE_DOCUMENT_STEPS:ToolChangeSteps<DeleteInput>=Object.freeze({
 async lock(tx:Tx,ctx:SessionContext){
  // deleteEmployeeDocument takes Access shared; the document-details subject it shares takes it exclusively.
  await lockAccessConfigurationWriteTx(tx,ctx.tenantId);
 },
 preview:(tx:Tx,ctx:SessionContext,input:DeleteInput)=>previewed(DOCUMENTS_TAB,()=>withDocumentMetadataSubjectTx(tx,ctx,input.documentId,'pending',async(_fresh,s)=>{
  const current=await documentToDelete(tx,s);
  if(!current)return refused(DOCUMENTS_TAB);
  return {allowed:true as const,review:current.review,reviewedDigest:reviewedFor(DELETE_DOCUMENT,ctx,current.digest),companyId:s.companyId,
   subject:documentSubject(s),subjectIsCaller:false};
 })),
 commit:(tx:Tx,ctx:SessionContext,input:DeleteInput,reviewed:Readonly<{reviewedDigest:string}>)=>written(DOCUMENTS_TAB,async()=>{
  const done=await withDocumentMetadataSubjectTx(tx,ctx,input.documentId,'pending',async(fresh,s)=>{
   const current=await documentToDelete(tx,s);
   if(!current||reviewedFor(DELETE_DOCUMENT,ctx,current.digest)!==reviewed.reviewedDigest)return null;
   const deleted=await deleteEmployeeDocumentTx(tx,fresh,{documentId:s.subjectId});
   return {kind:'employee_document_deleted',targetId:deleted.id,eventId:deleted.eventId,subject:documentSubject(s)};
  });
  if(!done)throw changed();
  return done;
 }),
 reconcile:(tx:Tx,_ctx:SessionContext,receipt:ToolChangeReceipt)=>written(DOCUMENTS_TAB,async()=>{
  const reference=referenceOf(receipt,DOCUMENTS_TAB);
  // The deletion's own record, and no document left under that id.
  const [event]=await tx.execute<{id:string}>(sql`select id from domain_event where id=${reference.eventId}::uuid and aggregate_id=${reference.subjectId}::uuid
   and event_type='employee-document.deleted' limit 1`);
  const [left]=await tx.select({id:employeeDocument.id}).from(employeeDocument).where(eq(employeeDocument.id,reference.subjectId)).limit(1);
  if(!event||left)throw new ToolChangeRefusedError(DOCUMENTS_TAB);
  return {deleted:true as const};
 }),
});

// ── employees.request_profile_change (P2-6) ─────────────────────────────────────

const REQUEST_PROFILE='employees.request_profile_change',MY_PROFILE='use_my_profile';
/** At most this many details in one request from a card. */
export const PROFILE_REQUEST_FIELDS_MAX=20;
type RequestInput={employmentId:string;fieldIds:string[];fieldValues?:string};
/** Records kept as rows of their own (dependants, qualifications, emergency contacts) are changed on My Profile. */
const REGISTER_OWNERS=new Set(['dependent','qualification','emergency']);
const ownRequestSubject=(employmentId:string,requestId:string|null):ToolChangeSubject=>({kind:'profile_change_request',id:requestId,employmentId:employmentId.toLowerCase()});

/** One value as the person typed it, in the field's own type. An empty value clears the detail. Null when it is not one. */
function typedValue(field:PersonnelFieldDescriptor,raw:unknown):EssScalar|undefined{
 if(typeof raw!=='string')return undefined;
 const text=raw.trim();
 if(!text)return null;
 if(field.type==='boolean')return text==='true'?true:text==='false'?false:undefined;
 if(field.type==='number'||field.type==='currency'){const value=Number(text);return Number.isFinite(value)?value:undefined;}
 return text;
}
/** The person's values: a JSON object of one string per field the request names, and nothing else. */
function personValues(input:RequestInput):Record<string,EssScalar>|null{
 if(typeof input.fieldValues!=='string')return null;
 let parsed:unknown;
 try{parsed=JSON.parse(input.fieldValues);}catch{return null;}
 if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))return null;
 const given=parsed as Record<string,unknown>,keys=Object.keys(given);
 if(keys.length!==input.fieldIds.length||!input.fieldIds.every(id=>Object.hasOwn(given,id)))return null;
 const out:Record<string,EssScalar>={};
 for(const id of input.fieldIds){
  const field=personnelField(id),value=field?typedValue(field,given[id]):undefined;
  if(value===undefined)return null;
  out[id]=value;
 }
 return out;
}
/** The named details as the caller's own My Profile offers them for a request HR approves, with the form's own baseline
 * for each; null when one is not offered that way (not visible, not editable, saved at once, needs a file, or a record
 * kept as rows). */
async function requestableTx(tx:Tx,ctx:SessionContext,input:RequestInput){
 const ids=[...new Set(input.fieldIds)];
 if(ids.length!==input.fieldIds.length)return null;
 const workspace=await readOwnProfileWorkspace(ctx,{employmentId:input.employmentId},undefined,tx);
 const visible=new Set(workspace.visible??[]),editable=new Set(workspace.editable);
 const fields=[];
 for(const id of ids){
  const field=personnelField(id),owner=field?.ess.binding?.owner,approval=workspace.approvals?.[id];
  if(!field||!owner||REGISTER_OWNERS.has(owner)||!visible.has(id)||!editable.has(id)||!approval?.required||approval.attachmentRequired)return null;
  fields.push({fieldId:id,label:field.label,type:field.type,current:workspace.values[id]??null,before:workspace.baselines[id]??null});
 }
 return {employmentId:workspace.employmentId,fields};
}
const requestDigest=(found:NonNullable<Awaited<ReturnType<typeof requestableTx>>>)=>
 digest(REQUEST_PROFILE+':source:v1',found.employmentId,JSON.stringify(found.fields.map(({fieldId,before})=>[fieldId,before])));

/** Ask HR to change details of the caller's own profile, bank details included where the company's profile settings
 * offer them for a request. The model names which details; every new value is the person's, typed on the card. HR
 * approves or rejects it as usual, and nothing in the record changes until then. */
export const REQUEST_PROFILE_CHANGE_STEPS:ToolChangeSteps<RequestInput>=Object.freeze({
 async lock(tx:Tx,ctx:SessionContext,input:RequestInput){
  // Confirm only: the values are the person's, one per named detail, each in the detail's own type.
  if(!personValues(input))throw inputIssue(REQUEST_PROFILE,'fieldValues','The person types one value for each detail named, in its own type.');
  // The profile owner's own locks, in its order: Access shared, the person's leave dependencies, then the person.
  await lockOwnProfileValueSubjectTx(tx,ctx,input.employmentId);
 },
 preview:(tx:Tx,ctx:SessionContext,input:RequestInput)=>previewed(MY_PROFILE,async()=>{
  const found=await requestableTx(tx,ctx,input);
  if(!found)return refused(MY_PROFILE);
  // The card shows each detail as it stands now; the person types the new values there.
  return {allowed:true as const,review:Object.freeze({fields:found.fields.map(({fieldId,label,type,current})=>({fieldId,label,type,current}))}),
   reviewedDigest:reviewedFor(REQUEST_PROFILE,ctx,requestDigest(found)),companyId:await companyOf(tx,found.employmentId),
   subject:ownRequestSubject(found.employmentId,null),subjectIsCaller:true};
 }),
 commit:(tx:Tx,ctx:SessionContext,input:RequestInput,reviewed:Readonly<{reviewedDigest:string}>)=>written(MY_PROFILE,async()=>{
  const values=personValues(input);
  if(!values)throw new ToolChangeRefusedError('values_required');
  const found=await requestableTx(tx,ctx,input);
  if(!found||reviewedFor(REQUEST_PROFILE,ctx,requestDigest(found))!==reviewed.reviewedDigest)throw changed();
  const human={action:OWN_PROFILE_CHANGE_ACTION,contractVersion:1 as const,employmentId:found.employmentId,
   proposal:{v:2 as const,fields:found.fields.map(({fieldId,before})=>({fieldId,before,value:values[fieldId]})),registers:[]}};
  const source=await prepareOwnProfileChangeSourceTx(tx,ctx,human);
  const sent=await confirmOwnProfileChangeSourceTx(tx,ctx,human,{action:OWN_PROFILE_CHANGE_ACTION,contractVersion:1,reviewedDigest:source.reviewedDigest});
  return {kind:'profile_change_requested',targetId:sent.requestId,eventId:sent.requestedEventId,subject:ownRequestSubject(sent.employmentId,sent.requestId)};
 }),
 reconcile:(tx:Tx,ctx:SessionContext,receipt:ToolChangeReceipt)=>written(MY_PROFILE,async()=>{
  const reference=referenceOf(receipt,MY_PROFILE);
  const now=await reconcileOwnProfileChangeSourceTx(tx,ctx,{kind:'submitted',requestId:reference.subjectId,requestedEventId:reference.eventId,
   employmentId:reference.employmentId,currentStatus:'pending',replayed:false});
  return {currentStatus:now.currentStatus};
 }),
});
async function companyOf(tx:Tx,employmentId:string):Promise<string>{
 const [row]=await tx.select({companyId:employment.companyId}).from(employment).where(eq(employment.id,employmentId)).limit(1);
 if(!row)throw new OwnProfileChangeSourceUnavailable();
 return row.companyId;
}
