/** AI-native rebuild, phase 1 slice P1-5 — the Payroll team's "Hand over" card: open a month's draft run.
 *
 * An administrator asks for it on AI Centre › Operations › Teams. `prepareStartRun` prepares payroll.start_run through the
 * checkpoint as that person ("Ask first"), which changes nothing, and answers with what the owner's preview found and a
 * sealed token. `confirmStartRun` opens the token for this login and confirms through the checkpoint: the owner's preview
 * runs again under its lock and must match what the card showed, then the payroll service opens the draft. No model has a
 * part in it, and nothing here calculates or pays.
 *
 * The token holds the record, its digest and its confirm key, as the chat's card does (./token.ts), under its own domain,
 * so neither card's token opens as the other's. Server-only. */
import '../../packs/register-tools';
import {randomUUID} from 'node:crypto';
import type {SessionContext,Tx} from '../../db/client';
import {AiAllowanceError} from '../../lib/ai/types';
import {toolByName,type ToolContract} from '../tool-contract';
import {PHASE_ZERO_DIAL,confirmContractChange,contractChangeSteps,declineChange,personRunServer} from '../checkpoint/contract-path';
import {ChangeGuardRefusal,prepareChange,type ChangePreview} from '../checkpoint/path';
import {ChangeReviewError} from '../checkpoint/record';
import {teamDial} from '../teams/settings';
import {sealedBox} from './box';

const CONTRACT='payroll.start_run',BOX=sealedBox('teras:start-run-card:v1','sr1');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,PERIOD=/^\d{4}-(0[1-9]|1[0-2])$/,HEX64=/^[a-f0-9]{64}$/;
/** What the card shows, from the owner's preview. */
export type StartRunView=Readonly<{company:string;payPeriod:string;cycle:string;paymentDate:string}>;
/** Why nothing happened: each is a messages key under aiCentre.teams.startRun.refused. */
export type StartRunRefusal='access'|'monthClosed'|'alreadyHasRun'|'noCycle'|'usePayrollProcess'|'changed'|'expired'|'aiStopped'|'busy'|'unavailable'|'teamOff'|'suggestOnly';
export type StartRunPrepared=Readonly<{kind:'card';token:string;view:StartRunView}>|Readonly<{kind:'refused';reason:StartRunRefusal}>;
export type StartRunResult=Readonly<{kind:'done'}>|Readonly<{kind:'discarded'}>|Readonly<{kind:'refused';reason:StartRunRefusal}>;
const refused=(reason:StartRunRefusal)=>Object.freeze({kind:'refused' as const,reason});
const OWNER:Readonly<Record<string,StartRunRefusal>>=Object.freeze({company_not_authorised:'access',month_closed:'monthClosed',month_already_has_a_run:'alreadyHasRun',
 no_payroll_cycle:'noCycle',use_payroll_process_page:'usePayrollProcess'});

type Opened=Readonly<{reviewId:string;digest:string;confirmKey:string}>;
function openToken(ctx:SessionContext,token:unknown,now:number):Opened|StartRunRefusal{
 if(!ctx.userId||ctx.agent)return 'access';
 let value:Record<string,unknown>;
 try{value=JSON.parse(BOX.open(ctx.tenantId,ctx.userId,token)) as Record<string,unknown>;}catch{return 'unavailable';}
 const {r,d,c,e}=value??{};
 if(typeof r!=='string'||!UUID.test(r)||typeof d!=='string'||!HEX64.test(d)||typeof c!=='string'||!UUID.test(c)||typeof e!=='number')return 'unavailable';
 return e<=now?'expired':Object.freeze({reviewId:r,digest:d,confirmKey:c});
}
const contractOf=():ToolContract=>{const found=toolByName(CONTRACT);if(!found)throw Error('no contract named '+CONTRACT);return found;};
/** The Payroll team's autonomy choice (P1-6). Only Ask first lets this card change anything, so both steps ask it: a card
 * prepared before the team was turned down is refused at confirm too. */
async function teamRefusal(ctx:SessionContext):Promise<StartRunRefusal|null>{
 const dial=await teamDial(ctx,'payroll');
 return dial==='ask_first'?null:dial==='off'?'teamOff':'suggestOnly';
}
/** The checkpoint's refusals that end in an answer; anything else is a fault and is thrown. */
function answerFor(error:unknown):ReturnType<typeof refused>{
 if(error instanceof ChangeGuardRefusal)return refused(error.code==='ai_stopped'?'aiStopped':'access');
 if(error instanceof AiAllowanceError)return refused('aiStopped');
 if(error instanceof ChangeReviewError)return refused(error.code==='not_yours'?'access':error.code==='busy'?'busy':'unavailable');
 throw error;
}

/** Prepares the change as this person. Nothing is opened until they confirm. */
export async function prepareStartRun(ctx:SessionContext,input:Readonly<{companyId:unknown;payPeriod:unknown}>):Promise<StartRunPrepared>{
 if(!ctx.userId||ctx.agent)return refused('access');
 if(typeof input.companyId!=='string'||!UUID.test(input.companyId)||typeof input.payPeriod!=='string'||!PERIOD.test(input.payPeriod))return refused('unavailable');
 const stopped=await teamRefusal(ctx);
 if(stopped)return refused(stopped);
 const contract=contractOf(),owner=contractChangeSteps(contract);
 let seen:ChangePreview|null=null;
 try{
  // The same steps, keeping the preview prepare runs: the card shows exactly what the record was drawn from.
  const steps=Object.freeze({...owner,previewTx:async(tx:Tx,caller:SessionContext,value:Readonly<Record<string,unknown>>)=>{
   const preview=await owner.previewTx(tx,caller,value);seen=preview;return preview;}});
  const {record,ownerCode}=await prepareChange(ctx,personRunServer(contract.pack),steps,{kind:'person',runId:randomUUID(),step:0,dial:PHASE_ZERO_DIAL,outsideText:false},
   {companyId:input.companyId.toLowerCase(),payPeriod:input.payPeriod});
  const preview=seen as ChangePreview|null;
  if(record.decision.answer==='refuse')return refused((ownerCode&&OWNER[ownerCode])||'unavailable');
  if(record.decision.answer!=='ask_me'||record.state!=='prepared'||!preview?.allowed)return refused('unavailable');
  const review=preview.review as StartRunView;
  return Object.freeze({kind:'card' as const,view:Object.freeze({company:review.company,payPeriod:review.payPeriod,cycle:review.cycle,paymentDate:review.paymentDate}),
   token:BOX.seal(ctx.tenantId,ctx.userId,JSON.stringify({r:record.id,d:preview.reviewedDigest,c:randomUUID(),e:Date.parse(record.expiresAt)}))});
 }catch(error){return answerFor(error);}
}

/** Opens the draft, as the person on the card. A replay of the same card answers the same outcome. */
export async function confirmStartRun(ctx:SessionContext,token:unknown,now=Date.now()):Promise<StartRunResult>{
 const card=openToken(ctx,token,now);
 if(typeof card==='string')return refused(card);
 const stopped=await teamRefusal(ctx);
 if(stopped)return refused(stopped);
 try{
  const result=await confirmContractChange(ctx,contractOf(),card.reviewId,card.confirmKey,{},{shownDigest:card.digest});
  if(result.outcome==='committed')return Object.freeze({kind:'done' as const});
  if(result.outcome==='busy')return refused('busy');
  if(result.outcome==='try_later')return refused('aiStopped');
  if(result.outcome==='closed')return refused(result.record.state==='expired'?'expired':'changed');
  if(result.outcome==='refused')switch(result.reason){
   case 'expired':return refused('expired');
   case 'access_changed':return refused('access');
   case 'ai_stopped':return refused('aiStopped');
   default:return refused('changed');
  }
  // `answer_refused` cannot come here: this card asks the person to fill in nothing.
  if(result.outcome==='reopen'||result.outcome==='answer_refused')return refused('changed');
  // A new outcome fails the type check until it has its own answer here.
  result satisfies never;
  return refused('changed');
 }catch(error){return answerFor(error);}
}

/** Closes the card: the run is not opened, and the card cannot be confirmed later. */
export async function discardStartRun(ctx:SessionContext,token:unknown,now=Date.now()):Promise<StartRunResult>{
 const card=openToken(ctx,token,now);
 if(typeof card==='string')return card==='expired'?Object.freeze({kind:'discarded' as const}):refused(card);
 try{
  const result=await declineChange(ctx,card.reviewId);
  return result.outcome==='busy'?refused('busy'):Object.freeze({kind:'discarded' as const});
 }catch(error){return answerFor(error);}
}
