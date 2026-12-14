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
 * Dormant: core/tool-catalogue's run tool is the only caller, and nothing at run time calls the catalogue yet. */
import type {SessionContext,Tx} from '../../db/client';
import {isAiPrincipalCurrentTx} from '../ai-principal';
import {mayUseAssistant} from '../assistant-grant';
import {resolveEntitlementsTx,isModuleEnabled} from '../entitlements';
import {assertAiActionUnpausedTx} from '../ai-governance';
import {AiAllowanceError} from '../../lib/ai/types';
import {ToolLoginNotConfirmedError,ToolChangeInputError,ToolChangeRefusedError,toolByName,type ToolChangePreview,type ToolContract} from '../tool-contract';
import {invokeChangeTx} from '../tool-contract/contract';
import {
 ChangeGuardRefusal,ChangeOwnerRefusal,confirmChange,declineChange,prepareChange,
 type ChangeCard,type ChangeConfirmed,type ChangeOwnerSteps,type ChangePathServer,type ChangePrepared,type ChangePreview,type ChangeRun,
 type ChangeStaticFacts,
} from './path';
import {ChangeReviewError,type ChangeReviewReceipt} from './record';

type Input=Readonly<Record<string,unknown>>;

/** Why the person-run guard refused (core/checkpoint/path.ts). The run tool answers with the code; nothing else leaves. */
export {ChangeGuardRefusal,type ChangeGuardCode} from './path';

/** The guards of a person's run for one pack (see the header). Throws ChangeGuardRefusal. */
export function personRunServer(pack:string):ChangePathServer{
 return Object.freeze({
  async guardTx(tx:Tx,supplied:SessionContext){
   const ctx:SessionContext={...supplied,roles:supplied.roles?.slice(),grants:supplied.grants?.map(grant=>({...grant}))};
   if(ctx.agent||!ctx.userId||await isAiPrincipalCurrentTx(tx,ctx)!==true)throw new ChangeGuardRefusal('caller_not_confirmed');
   const fresh:SessionContext={...ctx,entitlementsError:undefined,entitlements:await resolveEntitlementsTx(tx,ctx.tenantId)};
   let enabled:boolean;
   try{enabled=isModuleEnabled(fresh,'assistant')&&isModuleEnabled(fresh,pack);}catch{enabled=false;}
   if(!enabled||!(await mayUseAssistant(fresh,tx)).allowed)throw new ChangeGuardRefusal('not_allowed');
  },
  async aiGateTx(tx:Tx,supplied:SessionContext){
   // The pause read resolves the tenant's entitlements itself.
   const ctx:SessionContext={...supplied,roles:supplied.roles?.slice(),grants:supplied.grants?.map(grant=>({...grant}))};
   try{await assertAiActionUnpausedTx(tx,ctx,'hr_assistant');}
   catch(error){if(error instanceof AiAllowanceError)throw new ChangeGuardRefusal('ai_stopped');throw error;}
  },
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
 if(!preview.allowed)return Object.freeze({allowed:false as const,companyId:preview.companyId,subject:preview.subject,code:preview.code});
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

const PHASE_ZERO_DIAL='ask_first' as const;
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

/** Confirm a prepared record of a registered change, as the person on the card, with what they typed (`human`) and
 * what the card showed (`card`). */
export function confirmContractChange(ctx:SessionContext,contract:ToolContract,reviewId:string,confirmKey:string,
 human:Readonly<Record<string,unknown>>={},card:ChangeCard={}):Promise<ChangeConfirmed>{
 return confirmChange(ctx,personRunServer(contract.pack),contractChangeSteps(contract),reviewId,confirmKey,human,card);
}
export {declineChange};
