/**
 * The Claims pack's change steps (AI-native rebuild, phase 1 slice P1-1 — docs/adr/2026-12-14-ai-native-rebuild.md).
 *
 * The same shape as packs/leave/changes.ts: each change in ./tools.ts runs only through the checkpoint
 * (core/checkpoint), in its transaction, as the caller. Every write is the claims service's own function, reached
 * through the ADR-0151 reviewed sources, which re-read the claim under its lock and require the reviewed values
 * unchanged:
 *  - claims.cancel_own_request  core/assistant-actions/own-claim-cancellation-source.ts (cancelClaimTx);
 *  - claims.submit_own_draft    core/assistant-actions/own-claim-submission-source.ts (submitReviewedOwnClaimDraftTx);
 *  - claims.decide_request      core/assistant-actions/assigned-decision-sources.ts (decideClaimTx).
 *
 * Own changes are for the caller's own employments only, although cancelClaim also lets an administrator cancel: that
 * stays on the Claims page. Nothing here works out an amount: the service prices a claim and checks every limit.
 *
 * Lock: Access shared, as the claims service takes no Access lock of its own, so the AI control check that follows
 * joins it. The service's limit lock, then its row lock, are taken in its own order at the preview or the write.
 *
 * Human inputs (a decision, a rejection reason) never reach a digest here: the person types them on the card.
 */
import {createHash} from 'node:crypto';
import {sql} from 'drizzle-orm';
import type {SessionContext,Tx} from '../../db/client';
import {lockAccessConfigurationTx} from '../../core/access-configuration-lock';
import {isApprovalDecisionRefusal} from '../../core/approvals';
import {
 OwnClaimCancellationUnavailable,confirmOwnClaimCancellationSourceTx,prepareOwnClaimCancellationSourceTx,reconcileOwnClaimCancellationSourceTx,
 withOwnClaimCancellationSubjectTx,
} from '../../core/assistant-actions/own-claim-cancellation-source';
import {
 OwnClaimSubmissionUnavailable,confirmOwnClaimSubmissionSourceTx,prepareOwnClaimSubmissionSourceTx,reconcileOwnClaimSubmissionSourceTx,
 withOwnClaimSubmissionIntervalTx,
} from '../../core/assistant-actions/own-claim-submission-source';
import {
 AssignedDecisionUnavailable,confirmAssignedClaimSourceTx,prepareAssignedClaimSourceTx,reconcileAssignedClaimSourceTx,withAssignedClaimSubjectTx,
} from '../../core/assistant-actions/assigned-decision-sources';
import {ASSIGNED_CLAIM_DECISION_ACTION} from '../../lib/assistant-actions/assigned-decision-contract';
import {OWN_CLAIM_CANCELLATION_ACTION} from '../../lib/assistant-actions/own-claim-cancellation-contract';
import {OWN_CLAIM_SUBMISSION_ACTION} from '../../lib/assistant-actions/own-claim-submission-contract';
import {ToolChangeInputError,ToolChangeRefusedError,type ToolChangePreview,type ToolChangeReceipt,type ToolChangeSteps,type ToolChangeSubject} from '../../core/tool-contract';
import {ClaimError} from './service';

const digest=(...parts:readonly (string|null)[])=>createHash('sha256').update(JSON.stringify(parts),'utf8').digest('hex');
/** Who the digest was drawn for: a review is one person's. */
const reviewedFor=(contract:string,ctx:SessionContext,sourceDigest:string)=>
 digest(contract+':v1',ctx.tenantId,ctx.userId??null,ctx.personId??null,sourceDigest);
const claimSubject=(id:string,employmentId:string):ToolChangeSubject=>({kind:'claim_request',id:id.toLowerCase(),employmentId:employmentId.toLowerCase()});
const refused=(code:string):ToolChangePreview=>({allowed:false,code,companyId:null,subject:null});
const changed=()=>new ToolChangeRefusedError('changed');
const lock=(tx:Tx,ctx:SessionContext)=>lockAccessConfigurationTx(tx,ctx.tenantId);
const rowsOf=<T>(rows:unknown)=>rows as T[];

/** The reviewed sources' own "needs another look", a native claims refusal and a decision the caller may not take all
 * mean the same to a card: the person does it on the product's page. Any other error is a fault and is thrown. */
const isRefusal=(error:unknown)=>error instanceof OwnClaimCancellationUnavailable||error instanceof OwnClaimSubmissionUnavailable
 ||error instanceof AssignedDecisionUnavailable||error instanceof ClaimError||isApprovalDecisionRefusal(error,'claim');
async function previewed(code:string,work:()=>Promise<ToolChangePreview>){
 try{return await work();}catch(error){if(isRefusal(error))return refused(code);throw error;}
}
async function written<T>(code:string,work:()=>Promise<T>){
 try{return await work();}catch(error){if(isRefusal(error))throw new ToolChangeRefusedError(code);throw error;}
}
function referenceOf(receipt:ToolChangeReceipt,code:string){
 const {id,employmentId}=receipt.subject;
 if(!id||!employmentId||!receipt.eventId)throw new ToolChangeRefusedError(code);
 return {claimId:id,subjectId:id,employmentId,eventId:receipt.eventId};
}

// ── claims.cancel_own_request ────────────────────────────────────────────────────

const CLAIMS_PAGE='use_claims_page';
type ClaimInput={claimRequestId:string};
const cancelHuman=(own:{claimId:string;employmentId:string})=>({action:OWN_CLAIM_CANCELLATION_ACTION,contractVersion:1 as const,employmentId:own.employmentId,
 claimId:own.claimId,cancel:true as const});
/** Withdraw the caller's own pending claim (cancelClaimTx). */
export const CANCEL_OWN_CLAIM_STEPS:ToolChangeSteps<ClaimInput>=Object.freeze({
 lock,
 preview:(tx:Tx,ctx:SessionContext,input:ClaimInput)=>previewed(CLAIMS_PAGE,()=>withOwnClaimCancellationSubjectTx(tx,ctx,input.claimRequestId,async(fresh,own)=>{
  const source=await prepareOwnClaimCancellationSourceTx(tx,fresh,cancelHuman(own));
  return {allowed:true as const,review:source.review,reviewedDigest:reviewedFor('claims.cancel_own_request',ctx,source.reviewedDigest),companyId:own.companyId,
   subject:claimSubject(own.claimId,own.employmentId),subjectIsCaller:true};
 })),
 commit:(tx:Tx,ctx:SessionContext,input:ClaimInput,reviewed:Readonly<{reviewedDigest:string}>)=>written(CLAIMS_PAGE,()=>withOwnClaimCancellationSubjectTx(tx,ctx,input.claimRequestId,async(fresh,own)=>{
  const human=cancelHuman(own),source=await prepareOwnClaimCancellationSourceTx(tx,fresh,human);
  if(reviewedFor('claims.cancel_own_request',ctx,source.reviewedDigest)!==reviewed.reviewedDigest)throw changed();
  const done=await confirmOwnClaimCancellationSourceTx(tx,fresh,human,source.reviewedDigest);
  return {kind:'claim_request_cancelled',targetId:own.claimId,eventId:done.cancelledEventId,subject:claimSubject(own.claimId,own.employmentId)};
 })),
 reconcile:(tx:Tx,ctx:SessionContext,receipt:ToolChangeReceipt)=>written(CLAIMS_PAGE,()=>{
  const reference=referenceOf(receipt,CLAIMS_PAGE);
  return withOwnClaimCancellationSubjectTx(tx,ctx,reference.claimId,fresh=>reconcileOwnClaimCancellationSourceTx(tx,fresh,reference));
 }),
});

// ── claims.submit_own_draft ──────────────────────────────────────────────────────

/** The draft's receipts as they are now. The reviewed source compares this list with the rows it locks, so a receipt
 * added or removed after the card was drawn changes the digest. */
async function submitHuman(tx:Tx,fresh:SessionContext,own:{draftId:string;employmentId:string}){
 const receipts=rowsOf<{id:string}>(await tx.execute(sql`select attachment.id::text as id from public.claim_attachment attachment
  where attachment.tenant_id=${fresh.tenantId}::uuid and attachment.claim_request_id=${own.draftId}::uuid order by attachment.id limit 26`));
 return {action:OWN_CLAIM_SUBMISSION_ACTION,contractVersion:1 as const,employmentId:own.employmentId,draftId:own.draftId,receiptIds:receipts.map(row=>row.id),
  submitForApproval:true as const};
}
/** Send the caller's own saved draft for approval, priced and checked by the claims service. */
export const SUBMIT_OWN_DRAFT_STEPS:ToolChangeSteps<ClaimInput>=Object.freeze({
 lock,
 preview:(tx:Tx,ctx:SessionContext,input:ClaimInput)=>previewed(CLAIMS_PAGE,()=>withOwnClaimSubmissionIntervalTx(tx,ctx,input.claimRequestId,async(fresh,own)=>{
  const source=await prepareOwnClaimSubmissionSourceTx(tx,fresh,await submitHuman(tx,fresh,own));
  return {allowed:true as const,review:source.review,reviewedDigest:reviewedFor('claims.submit_own_draft',ctx,source.reviewedDigest),companyId:own.companyId,
   subject:claimSubject(own.draftId,own.employmentId),subjectIsCaller:true};
 })),
 commit:(tx:Tx,ctx:SessionContext,input:ClaimInput,reviewed:Readonly<{reviewedDigest:string}>)=>written(CLAIMS_PAGE,async()=>{
  // The interval turns every error into "needs another look", so whether the draft changed is carried out of it.
  const done=await withOwnClaimSubmissionIntervalTx(tx,ctx,input.claimRequestId,async(fresh,own)=>{
   const human=await submitHuman(tx,fresh,own),source=await prepareOwnClaimSubmissionSourceTx(tx,fresh,human);
   if(reviewedFor('claims.submit_own_draft',ctx,source.reviewedDigest)!==reviewed.reviewedDigest)return null;
   const receipt=await confirmOwnClaimSubmissionSourceTx(tx,fresh,human,{action:OWN_CLAIM_SUBMISSION_ACTION,contractVersion:1,reviewedDigest:source.reviewedDigest});
   return {kind:'claim_request_submitted',targetId:own.draftId,eventId:receipt.submittedEventId,subject:claimSubject(own.draftId,own.employmentId)};
  });
  if(!done)throw changed();
  return done;
 }),
 reconcile:(tx:Tx,ctx:SessionContext,receipt:ToolChangeReceipt)=>written(CLAIMS_PAGE,()=>{
  const reference=referenceOf(receipt,CLAIMS_PAGE);
  return reconcileOwnClaimSubmissionSourceTx(tx,ctx,{claimId:reference.claimId,submittedEventId:reference.eventId});
 }),
});

// ── claims.decide_request ────────────────────────────────────────────────────────

const DECIDE='claims.decide_request',APPROVALS_PAGE='use_approvals_page';
type DecideInput={claimRequestId:string;decision?:'approved'|'rejected';rejectReason?:string};
const inputIssue=(path:string,message:string)=>new ToolChangeInputError(DECIDE,Object.freeze([Object.freeze({path,code:'required',message})]));
const decideHuman=(subject:{subjectId:string;employmentId:string},decision:'approved'|'rejected',note?:string)=>({action:ASSIGNED_CLAIM_DECISION_ACTION,
 contractVersion:1 as const,employmentId:subject.employmentId,subjectId:subject.subjectId,decision,...(note===undefined?{}:{note})});
/** Decide a pending claim that waits for the caller. Their own claim is refused, whatever their role. */
export const DECIDE_CLAIM_STEPS:ToolChangeSteps<DecideInput>=Object.freeze({
 async lock(tx:Tx,ctx:SessionContext,input:DecideInput){
  // Confirm only: the decision, and a reason for a rejection, are the person's, typed on the card.
  if(input.decision===undefined)throw inputIssue('decision','The person decides.');
  if(input.decision==='rejected'&&!input.rejectReason?.trim())throw inputIssue('rejectReason','A rejection needs the person\'s reason.');
  await lock(tx,ctx);
 },
 preview:(tx:Tx,ctx:SessionContext,input:DecideInput)=>previewed(APPROVALS_PAGE,()=>withAssignedClaimSubjectTx(tx,ctx,input.claimRequestId,'pending',async(fresh,subject)=>{
  // The source's review is the claim itself, the same for either decision.
  const source=await prepareAssignedClaimSourceTx(tx,fresh,decideHuman(subject,'approved'));
  return {allowed:true as const,review:source.review,reviewedDigest:reviewedFor(DECIDE,ctx,source.reviewedDigest),companyId:subject.companyId,
   subject:claimSubject(subject.subjectId,subject.employmentId),subjectIsCaller:false};
 })),
 commit:(tx:Tx,ctx:SessionContext,input:DecideInput,reviewed:Readonly<{reviewedDigest:string}>)=>written(APPROVALS_PAGE,()=>withAssignedClaimSubjectTx(tx,ctx,input.claimRequestId,'pending',async(fresh,subject)=>{
  if(input.decision!=='approved'&&input.decision!=='rejected')throw new ToolChangeRefusedError('decision_required');
  const human=decideHuman(subject,input.decision,input.decision==='rejected'?input.rejectReason?.trim():undefined);
  const source=await prepareAssignedClaimSourceTx(tx,fresh,human);
  if(reviewedFor(DECIDE,ctx,source.reviewedDigest)!==reviewed.reviewedDigest)throw changed();
  const done=await confirmAssignedClaimSourceTx(tx,fresh,human,source.reviewedDigest);
  return {kind:'claim_request_decided',targetId:subject.subjectId,eventId:done.eventId,subject:claimSubject(subject.subjectId,subject.employmentId)};
 })),
 reconcile:(tx:Tx,ctx:SessionContext,receipt:ToolChangeReceipt)=>written(APPROVALS_PAGE,()=>{
  const reference=referenceOf(receipt,APPROVALS_PAGE);
  return withAssignedClaimSubjectTx(tx,ctx,reference.subjectId,'recorded',fresh=>reconcileAssignedClaimSourceTx(tx,fresh,reference));
 }),
});
