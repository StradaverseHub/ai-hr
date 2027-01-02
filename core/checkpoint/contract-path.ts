/** AI-native rebuild, slice S3a part 2 — a registered change contract on the one change path.
 *
 * core/checkpoint/path.ts runs any owner that has the ChangeOwnerSteps shape. This module gives a tool contract that
 * shape: every step goes through the contract kernel's invokeChangeTx (core/tool-contract/contract.ts), which checks the
 * input against the contract's own schema and confirms the calling login in the path's transaction before the step.
 * The contract's facts become the rule's static facts; a step's preview may only tighten them.
 *
 * Two facts are worked out here, live, from what the preview found:
 *  - undo. A change that can be undone counts as one that cannot when its undo is the affected person's alone and the
 *    subject is not the caller's own, or when a contract it is undone with cannot run through the checkpoint (its
 *    steps are not bound), so nobody could actually use it here (ADR addendum, "S1 changes", item 7);
 *  - who is affected, raised (never lowered) by the preview.
 *
 * The person-run server: the guards a person's run passes at prepare and again at confirm, under that person's fresh
 * session. The guard, early: the calling login is current; the tenant's entitlements, read again in this transaction,
 * enable the Assistant and the contract's pack; and the person holds an Assistant grant. The AI gate, last (with the
 * path's AI control check, just before the write, because it takes the tenant's AI-control lock): the Assistant's AI
 * actions are not paused. Both run after the path has taken Access (shared at prepare, the owner's mode at confirm),
 * so neither takes Access exclusively at prepare.
 *
 * The mandate-run server (slice S4): the same module checks under the grantor narrowed to the run's company, after the
 * run's lease fence and its step guard (core/agent-run supplies both; the step guard makes the transaction act for the
 * agent), with the acting record writers. Its mandate check, and the person server's for a mandate card the grantor
 * confirms, is the database's: app.ai_agent_mandate_covers (9520).
 *
 * Dormant: core/tool-catalogue's run tool and core/agent-run are the only callers, and nothing at run time calls either
 * yet. Every production run is at PHASE_ZERO_DIAL ("Ask first"). */
import {sql} from 'drizzle-orm';
import type {SessionContext,Tx} from '../../db/client';
import {isAiPrincipalCurrentTx} from '../ai-principal';
import {mayUseAssistant} from '../assistant-grant';
import {resolveEntitlementsTx,isModuleEnabled} from '../entitlements';
import {assertAiActionUnpausedTx} from '../ai-governance';
import {AiAllowanceError} from '../../lib/ai/types';
import {ToolLoginNotConfirmedError,ToolChangeInputError,ToolChangeRefusedError,toolByName,type ToolChangePreview,type ToolContract} from '../tool-contract';
import {invokeChangeTx} from '../tool-contract/contract';
import {
 ChangeGuardRefusal,ChangeOwnerRefusal,commitMandateChange,confirmChange,declineChange,openChangeAsStarterTx,prepareChange,recordMandateRefusal,
 type ChangeCard,type ChangeConfirmed,type ChangeOwnerSteps,type ChangePathServer,type ChangePrepared,type ChangePreview,type ChangeRun,
 type ChangeStarterOpened,type ChangeStaticFacts,type MandateCommitted,
} from './path';
import {CHANGE_REVIEW_ACTING_WRITERS,ChangeReviewError,type ChangeReviewReceipt,type ChangeReviewRefusal} from './record';

type Input=Readonly<Record<string,unknown>>;

/** Why the person-run guard refused (core/checkpoint/path.ts). The run tool answers with the code; nothing else leaves. */
export {ChangeGuardRefusal,type ChangeGuardCode} from './path';

/** Whether a mandate still covers a contract at its current revision for one of its runs, as the database says (9520):
 * 'ended' when it is revoked, out of its window, stopped or its agent retired, when the caller is neither its grantor
 * nor acting for it, or when the grantor stopped the run (app.ai_agent_run_stopped: a stopped run's card is never
 * confirmed, even before the run's finish declines it). One statement. */
async function mandateCoversTx(tx:Tx,_ctx:SessionContext,mandateId:string,contractName:string,runId:string):Promise<'covers'|'outside'|'ended'>{
 const revision=toolByName(contractName)?.change?.revision??null;
 if(revision===null)return 'outside';
 const [row]=await tx.execute<{state:string;stopped:boolean|null}>(sql`select app.ai_agent_mandate_covers(${mandateId}::uuid,${contractName}::text,
  ${revision}::integer) as state,app.ai_agent_run_stopped(${runId}::uuid) as stopped`);
 if(row?.stopped!==false)return 'ended';
 return row.state==='covers'||row.state==='outside'?row.state:'ended';
}
const moduleGuard=async(tx:Tx,supplied:SessionContext,pack:string,assistantGrant:boolean)=>{
 const ctx:SessionContext={...supplied,roles:supplied.roles?.slice(),grants:supplied.grants?.map(grant=>({...grant}))};
 if(ctx.agent||!ctx.userId||await isAiPrincipalCurrentTx(tx,ctx)!==true)throw new ChangeGuardRefusal('caller_not_confirmed');
 const fresh:SessionContext={...ctx,entitlementsError:undefined,entitlements:await resolveEntitlementsTx(tx,ctx.tenantId)};
 let enabled:boolean;
 try{enabled=isModuleEnabled(fresh,'assistant')&&isModuleEnabled(fresh,pack);}catch{enabled=false;}
 if(!enabled||(assistantGrant&&!(await mayUseAssistant(fresh,tx)).allowed))throw new ChangeGuardRefusal('not_allowed');
};
const assistantGate=async(tx:Tx,supplied:SessionContext)=>{
 // The pause read resolves the tenant's entitlements itself.
 const ctx:SessionContext={...supplied,roles:supplied.roles?.slice(),grants:supplied.grants?.map(grant=>({...grant}))};
 try{await assertAiActionUnpausedTx(tx,ctx,'hr_assistant');}
 catch(error){if(error instanceof AiAllowanceError&&error.reason==='paused')throw new ChangeGuardRefusal('ai_stopped');throw error;}
};

/** The guards of a person's run for one pack (see the header). Throws ChangeGuardRefusal. A mandate card the person
 * confirms as its grantor is checked against the mandate again (mandateTx). */
export function personRunServer(pack:string):ChangePathServer{
 return Object.freeze({
  mandateTx:mandateCoversTx,
  guardTx:(tx:Tx,ctx:SessionContext)=>moduleGuard(tx,ctx,pack,true),
  aiGateTx:assistantGate,
 });
}

const uniformFacts=(contract:ToolContract):ChangeStaticFacts=>{
 const facts=contract.facts;
 if(!facts)throw new ChangeReviewError('not_enabled');
 return Object.freeze({undo:facts.undo.possible,movesMoney:facts.movesMoney,affects:facts.affects,regulated:facts.regulated,
  alwaysAPerson:facts.alwaysAPerson,changesControls:facts.changesControls,decision:facts.decision});
};
/** Whether the declared undo is usable by this caller on this subject now (see the header). Pure. */
export function changeUndoUsable(contract:ToolContract,preview:Readonly<{subjectIsCaller:boolean}>):boolean{
 const undo=contract.facts?.undo;
 if(!undo?.possible)return false;
 if(undo.onlyBy==='affected_person'&&!preview.subjectIsCaller)return false;
 return (undo.with??[]).every(name=>toolByName(name)?.change?.steps==='bound');
}
const asPathPreview=(contract:ToolContract,preview:ToolChangePreview):ChangePreview=>{
 if(!preview.allowed)return Object.freeze({allowed:false as const,companyId:preview.companyId,subject:preview.subject,code:preview.code,
  ...(preview.answerOnly?{answerOnly:true as const}:{})});
 const live={...(preview.live??{}),...(contract.facts?.undo.possible&&!changeUndoUsable(contract,preview)?{cannotUndo:true as const}:{})};
 return Object.freeze({allowed:true as const,reviewedDigest:preview.reviewedDigest,companyId:preview.companyId,subject:preview.subject,review:preview.review,
  ...(Object.keys(live).length?{live:Object.freeze(live)}:{})});
};

/** The ChangeOwnerSteps of a registered change contract whose steps are bound. Throws `not_enabled` otherwise. */
export function contractChangeSteps(contract:ToolContract):ChangeOwnerSteps<Input>{
 const terms=contract.change;
 if(contract.effect!=='change'||!terms||terms.steps!=='bound'||toolByName(contract.name)!==contract)throw new ChangeReviewError('not_enabled');
 const facts=uniformFacts(contract);
 const parseInput=(value:unknown):Input=>{
  // The schema check needs no transaction; invokeChangeTx's own parse is the same check.
  const parsed=contract.input.safeParse(value);
  if(!parsed.success)throw new ChangeReviewError('malformed');
  return parsed.data as Input;
 };
 const run=<T>(work:()=>Promise<T>):Promise<T>=>work().catch((error:unknown)=>{
  if(error instanceof ToolChangeInputError)throw new ChangeReviewError('malformed');
  if(error instanceof ToolLoginNotConfirmedError)throw new ChangeGuardRefusal('caller_not_confirmed');
  throw error;
 });
 return Object.freeze({
  contract:contract.name,revision:terms.revision,facts,humanInputs:terms.humanInputs,parseInput,
  lockTx:(tx:Tx,ctx:SessionContext,input:Input)=>run(()=>invokeChangeTx(contract,tx,ctx).lock(input)),
  previewTx:(tx:Tx,ctx:SessionContext,input:Input)=>run(async()=>asPathPreview(contract,await invokeChangeTx(contract,tx,ctx).preview(input))),
  ...(terms.unusualVersion?{unusualVersion:terms.unusualVersion,
   unusualTx:(tx:Tx,ctx:SessionContext,input:Input)=>run(async()=>{const read=invokeChangeTx(contract,tx,ctx).unusual;return read?read(input):true;})}:{}),
  ...(terms.approvers?{approversTx:(tx:Tx,ctx:SessionContext,input:Input)=>run(async()=>{
   const read=invokeChangeTx(contract,tx,ctx).approvers;return read?read(input):[];})}:{}),
  commitTx:(tx:Tx,ctx:SessionContext,input:Input,preview:Extract<ChangePreview,{allowed:true}>)=>run(async():Promise<ChangeReviewReceipt>=>{
   try{
    const receipt=await invokeChangeTx(contract,tx,ctx).commit(input,{reviewedDigest:preview.reviewedDigest,review:preview.review});
    return {kind:receipt.kind,targetId:receipt.targetId,eventId:receipt.eventId,subjectKind:receipt.subject.kind,subjectId:receipt.subject.id,
     subjectEmploymentId:receipt.subject.employmentId};
   }catch(error){
    if(error instanceof ToolChangeRefusedError)throw new ChangeOwnerRefusal(error.code);
    throw error;
   }
  }),
 });
}

/** The only production dial in phase 0: every run, a person's or an agent's, is "Ask first" (ADR 2026-12-14, S4
 * addendum, "Dormant twice"). */
export const PHASE_ZERO_DIAL='ask_first' as const;
/** A person's run as the run tool knows it: the session's run id and the tool call's step. Phase 0 runs every person
 * at the dial "Ask first"; `outsideText` is set by the runner once the run has read an uploaded file or other outside
 * text. */
export type PersonRun=Readonly<{runId:string;step:number;outsideText:boolean}>;
export type ContractPrepared=ChangePrepared;

/** Prepare a registered change for a person's run. The answer is the record's: "ask me", or a refusal at birth.
 * Throws ChangeGuardRefusal (the guards), ChangeReviewError (the record's own refusals, `not_enabled` for a change
 * whose steps are not bound) and AiAllowanceError (the AI Centre is stopped); anything else is a fault. */
export function prepareContractChange(ctx:SessionContext,contract:ToolContract,run:PersonRun,input:unknown):Promise<ContractPrepared>{
 const steps=contractChangeSteps(contract);
 const changeRun:ChangeRun={kind:'person',runId:run.runId,step:run.step,dial:PHASE_ZERO_DIAL,outsideText:run.outsideText===true};
 return prepareChange(ctx,personRunServer(contract.pack),steps,changeRun,input);
}

/** The run's lease fence and its step guard, from core/agent-run. `stepTx` runs after Access and makes the transaction
 * act for the agent at the run's step (app.ai_agent_step_begin, 9520); it throws the run's own refusal when the step
 * may not act (a revoked mandate, a retired agent, a stop switch, a limit, a grantor without authority). */
export type MandateAct=Readonly<{fenceTx(tx:Tx):Promise<void>;stepTx(tx:Tx,ctx:SessionContext):Promise<void>}>;
/** The guards of a mandate run for one pack (see the header), with the acting record writers. The grantor's own
 * Assistant grant is not required: the agent's work is the mandate's, not the grantor's chat. */
export function mandateRunServer(pack:string,act:MandateAct):ChangePathServer{
 return Object.freeze({
  fenceTx:act.fenceTx,
  async guardTx(tx:Tx,ctx:SessionContext){
   await act.fenceTx(tx);
   await act.stepTx(tx,ctx);
   await moduleGuard(tx,ctx,pack,false);
  },
  aiGateTx:assistantGate,
  mandateTx:mandateCoversTx,
  records:CHANGE_REVIEW_ACTING_WRITERS,
 });
}
/** A mandate run's step as core/agent-run knows it. The dial is PHASE_ZERO_DIAL in production; only a test passes
 * another (test/agent-run-dormancy.test.ts fails any other caller that does). */
export type MandateRun=Readonly<{runId:string;step:number;outsideText:boolean;mandateId:string;mandate:'covers'|'outside'|'ended';
 dial?:'suggest'|'ask_first'|'do_and_tell'}>;
/** Prepare a registered change for a mandate run, as the grantor narrowed to the run's company, through the acting
 * writers. The answer may be "do it" (sealed, 15 minutes) when the dial and the rule allow it. */
export function prepareMandateContractChange(ctx:SessionContext,contract:ToolContract,run:MandateRun,input:unknown,act:MandateAct):Promise<ContractPrepared>{
 const steps=contractChangeSteps(contract);
 const changeRun:ChangeRun={kind:'mandate',runId:run.runId,step:run.step,dial:run.dial??PHASE_ZERO_DIAL,outsideText:run.outsideText!==false,
  mandateId:run.mandateId,mandate:run.mandate};
 return prepareChange(ctx,mandateRunServer(contract.pack,act),steps,changeRun,input);
}
/** Carry out a prepared "do it" record of a registered change as the agent (core/checkpoint/path.ts commitMandateChange). */
export function commitMandateContractChange(ctx:SessionContext,contract:ToolContract,reviewId:string,commitKey:string,act:MandateAct):Promise<MandateCommitted>{
 return commitMandateChange(ctx,mandateRunServer(contract.pack,act),contractChangeSteps(contract),reviewId,commitKey);
}
/** Close a mandate run's prepared record as refused (or expired), fenced on the run's lease. */
export function closeMandateContractChange(ctx:SessionContext,contract:ToolContract,reviewId:string,reason:ChangeReviewRefusal|'expired',act:MandateAct):Promise<MandateCommitted>{
 return recordMandateRefusal(ctx,mandateRunServer(contract.pack,act),reviewId,reason);
}

/** Confirm a prepared record of a registered change, as the person on the card, with what they typed (`human`) and
 * what the card showed (`card`). */
export function confirmContractChange(ctx:SessionContext,contract:ToolContract,reviewId:string,confirmKey:string,
 human:Readonly<Record<string,unknown>>={},card:ChangeCard={}):Promise<ChangeConfirmed>{
 return confirmChange(ctx,personRunServer(contract.pack),contractChangeSteps(contract),reviewId,confirmKey,human,card);
}
export {declineChange};

/** Slice S7: the starter opens their own prepared "ask me" card of a registered change again (Today's card of a mandate
 * run), under the person-run server, in the caller's transaction (core/checkpoint/path.ts openChangeAsStarterTx). */
export function openContractChangeAsStarterTx(tx:Tx,ctx:SessionContext,contract:ToolContract,reviewId:string):Promise<ChangeStarterOpened>{
 return openChangeAsStarterTx(tx,ctx,personRunServer(contract.pack),contractChangeSteps(contract),reviewId);
}
