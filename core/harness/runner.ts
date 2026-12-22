/** ADR-0170 §4 and §11.3 change 4, step 1 — the turn runner: the tool-using Assistant loop as product code.
 *
 * One turn, in order, every rule read from HARNESS_SPEC (./spec.ts):
 *  1. switch: refuses unless a test enables it, or the tenant's Noveri conversation switch issued a single-use
 *     permit for this tenant and login (./permit.ts; only core/teras-wiring imports this module);
 *  2. pre-read gate (lib/product-context/request-gate.ts gateTurn) on the person's own words, with the spec's
 *     sensitive topics: a workplace-harms or rule-override request ends here with the spec's fixed refusal, a crisis turn with the
 *     spec's fixed safe message and the contact route, and every other sensitive topic with the contact route,
 *     all without a model call;
 *  3. offer: the caller's candidate tools (./tools.ts), filtered by the gate, the spec's offer policy and the
 *     caller's own narrowing; fixed for the turn, so nothing a tool returns can widen it. With them (spec v33, S6b)
 *     the turn's disclosure policy (./turn-disclosure.ts): which type names may be sent, by each type's sensitive
 *     mark, and whether the turn sends no names (strict: the chat's company, or a strict company the caller
 *     administers); a failed read is strict and releases no type name;
 *  4. task memory loaded and re-authorised for the current caller (./memory.ts); the question, the history (the
 *     model-side transcript only) and the memory note screened for identifiers before anything is sent; then (spec
 *     v32, S6a) every name in those words replaced by a text placeholder of this turn's ledger (./typed-names.ts),
 *     from the text alone, whoever the caller is. If that step cannot vouch for its output the turn ends with the
 *     spec's fixed reply and no model call;
 *  5. bounded loop: step, token, wall-time and spend budgets; identical calls never re-run; the last step
 *     offers only final_answer; one retry for a blank, unreadable or cut-off final answer;
 *  6. each call: offered? arguments valid? handles issued to this caller this turn? then run by its owner
 *     AS THE CALLER, disclosed under the semantic model and the turn's disclosure policy (./disclosure.ts) and fenced
 *     as untrusted (./fence.ts);
 *  7. reply checks (./reply-checks.ts), one corrective retry, then the spec's fixed fallback: never blank;
 *  8. exact figures restored only for values this caller may see (./restore.ts); a sensitive-topic turn then
 *     gets the spec's contact route after the reply and keeps its words out of task memory. A strict turn, or one whose
 *     privacy read failed, that called the model returns which privacy notice the surface shows (`privacyNotice`, also
 *     in the trace), never as text in the reply, so it is translated and never reaches the model-side transcript;
 *  9. a trace (./trace.ts) for the outcome record, and the turn twice over: as the person saw it (restored) and as
 *     the model may see it again (modelTurn: bands and markers, never a restored value), which is the only
 *     history a later turn accepts.
 * Spec v34 (AI-native S5): on a streamed surface (`stream`) each model call is streamed when the client can. The reply
 * field of a final answer is released to the surface as it passes the release rule (./stream-release.ts) in the judge's
 * own context, restored with step 8's function; nothing else the model writes is shown. The whole reply is still judged
 * by step 7 at the end of the call, and text already shown that the accepted reply does not start with is withdrawn
 * (`retract`). Progress lines are spec keys. The surface is asked before every model step and tool call whether the turn
 * must end (the person left, or the AI Centre was stopped); the call in flight always finishes, for exact accounting.
 * It returns a reply, an optional suggestion (a pointer to a review page) and the caller's still-valid open
 * proposals (core/proposals objects), including any a native preparer issued for this turn's suggestion. It
 * never confirms or writes a change. */
import {createHash,randomUUID} from 'node:crypto';
import type {SessionContext} from '../../db/client';
import {canManagePayroll,isAdmin,isGroupAdmin,withEffectiveGrants} from '../../lib/authz-model';
import {todayInKualaLumpur} from '../../lib/hr-date';
import {PAY_VIEW_PURPOSE,payViewDestinationFor} from '../../lib/product-context/destinations';
import {gateTurn,isSensitiveReason,TURN_GATE_NOTE} from '../../lib/product-context/request-gate';
import {capabilityOffered} from '../../lib/product-context/capability-intent';
import {chatImportFileInput} from '../../lib/chat-import';
import {chatImportKindsFor} from '../chat-import/kinds';
import {destinationLabel} from '../product-context/tools';
import {canonicalJson,type Proposal} from '../proposals/proposal';
import {changeCardPrepared,MAX_CHANGE_CARDS,type ChatChangeCard} from '../change-cards/card';
import {DisclosureLedger,discloseToolOutput,turnDisclosureOf,type DisclosureApplied} from './disclosure';
import {fenceNonce,fenceUntrusted} from './fence';
import {advanceMemory,authorityKey,emptyMemory,memoryGoal,memoryNote,reauthoriseMemory,type TaskMemory,type TaskMemoryStore} from './memory';
import type {HarnessMessage,HarnessToolDeclaration,ModelClient,ModelResponse} from './model-client';
import {consumeHarnessPermit,type HarnessPermit} from './permit';
import {FinalAnswerStream} from './stream-release';
import {checkReply,screenIdentifiers,type ReplyCheckResult} from './reply-checks';
import {modelSide,restoreFigures} from './restore';
import {HARNESS_SPEC,harnessSpecDigest} from './spec';
import {invalidInput,nativeToolProvider,type ToolBinding,type ToolProvider,type ToolScope} from './tools';
import type {BudgetExhausted,PrivacyNotice,TraceCall,TraceRetry,TraceTiming,TurnHalt,TurnTrace} from './trace';
import {sendForm,TypedNames} from './typed-names';

/** Enables the runner inside a test process only. In production the runner runs only with a permit from the
 * per-tenant conversation switch (./permit.ts), wired after the ADR-0169 §5.1 owner sign-off of 2 November 2026. */
export const HARNESS_TEST_ONLY='enabled-in-tests-only' as const;
export class HarnessDisabled extends Error{constructor(){super('The Teras harness is switched off.');this.name='HarnessDisabled';}}
const testProcess=()=>process.env.VITEST==='true'||process.env.NODE_ENV==='test';

/** One message of the model-side transcript: what the model was sent or wrote, never what the person was shown.
 * Only a TurnResult's modelTurn produces these; a turn refuses any other history. */
export type ModelHistoryMessage=Readonly<{role:'user'|'assistant';content:string;side:'model'}>;
export class PersonSideHistory extends Error{constructor(){super('History must be the model-side transcript (TurnResult.modelTurn).');this.name='PersonSideHistory';}}
/** AI-native S5: what a streamed surface is sent while a turn runs. `progress` carries a spec key (spec.stream.progress),
 * never text; `text` is restored reply text that passed the release rule; `retract` withdraws the text shown in that
 * attempt. Nothing else of the turn leaves through it. */
export type TurnStreamEvent=Readonly<{kind:'progress';key:string}|{kind:'text';text:string}|{kind:'retract';attempt:number}>;
export type TurnStream=Readonly<{
 emit:(event:TurnStreamEvent)=>void;
 /** Asked before every model step and tool call: non-null ends the turn there (the call in flight has finished). */
 halted:()=>TurnHalt|null;
 /** Date.now() when the request arrived; the trace's timing is measured from it. */
 origin:number;
}>;
export type TurnOptions=Readonly<{
 enabled:typeof HARNESS_TEST_ONLY|HarnessPermit;
 ctx:SessionContext;conversationId:string;question:string;
 /** Earlier turns of the conversation, as the model-side transcript: the modelTurn of each earlier TurnResult. */
 history?:readonly ModelHistoryMessage[];
 scope:ToolScope;model:ModelClient;memory:TaskMemoryStore;
 /** The caller's own narrowing of the offer, e.g. a surface that only answers leave questions. */
 allowTools?:readonly string[];
 /** Defaults to the native owners. Tests may substitute bindings; the offer policy still applies. */
 tools?:ToolProvider;
 clock?:()=>Date;
 /** AI v2 W11: whether the protected case route is set up for this caller and company (core/private-case-route.ts).
  * Asked only on a routed sensitive turn, after the gate; it reads no case and nothing of the person's words. */
 caseRouteAvailable?:()=>Promise<boolean>;
 /** AI-native S5 (spec v34): the streamed surface, if any. */
 stream?:TurnStream;
 /** AI-native P2-7 (spec v35): the turn offers the five fixed tools (core/teras-wiring/fixed-tools.ts) as its tools, so
  * the spec's fixedTools instructions replace its instructions. Nothing else of the spec changes for the turn. */
 fixedTools?:true;
}>;
export type TurnSuggestion=Readonly<{action:string;reviewRoute:string;inlineCard:boolean}>;
export type TurnResult=Readonly<{
 /** What the person is shown: exact figures and withheld text restored. Never sent to a model again. */
 reply:string;
 /** The person-side transcript of this turn (the person's words and the restored reply), for the surface. */
 personTurn:readonly Readonly<{role:'user'|'assistant';content:string}>[];
 /** The model-side transcript of this turn, to pass as history next turn: the screened question (or a marker on
  * a sensitive turn) and the reply as the model wrote it, figures as bands and withheld text as a marker. */
 modelTurn:readonly ModelHistoryMessage[];
 mode:string|null;slot:string|null;suggestion:TurnSuggestion|null;
 /** The caller's open proposals, each verified again this turn. The harness never creates or confirms one. */
 proposals:readonly Proposal[];
 /** AI-native S3b: the checkpoint cards this turn prepared (core/change-cards), for the surface only. Never in either
  * transcript, task memory (which keeps only their actions and expiry) or the trace. */
 changes:readonly ChatChangeCard[];
 /** Names of reads and context tools that returned data this turn. */
 reads:readonly string[];trace:TurnTrace;memory:TaskMemory;
 /** AI v2 W11: a routed sensitive turn for a caller whose company has the protected case route set up. */
 caseRoute:boolean;
 /** S6b review: the privacy notice the surface shows under the reply, by messages key; null for none. */
 privacyNotice:PrivacyNotice}>;

const S=HARNESS_SPEC;
const finalDeclaration:HarnessToolDeclaration=Object.freeze({name:S.offer.finalTool,description:S.offer.finalDescription,parameters:{type:'object',
 properties:{mode:{type:'string',enum:[...S.offer.finalModes]},slot:{type:'string',enum:[...S.offer.finalSlots]},reply:{type:'string'}},required:['mode','reply'],additionalProperties:false}});
const digestOf=(value:string)=>createHash('sha256').update(value).digest('hex');
const argumentsDigest=(raw:string)=>{try{return digestOf(canonicalJson(JSON.parse(raw||'{}')));}catch{return digestOf(raw);}};

/** Which candidates this turn offers. Pure; the gate and the spec decide, never the model or a tool. Spec v17: the
 * capability catalogue (S.offer.capabilityTool) only when `capability`, the person's words asking what they can do, how,
 * or to import, set up, add or create something, or (v18) picking a numbered option of the previous turn's question
 * (lib/product-context/capability-intent.ts capabilityOffered); it is not a public context tool, so a gated turn never
 * has it. */
export function offerFor(bindings:readonly ToolBinding[],gate:ReturnType<typeof gateTurn>,allowTools?:readonly string[],capability=false):readonly ToolBinding[]{
 const publicContext:readonly string[]=S.offer.publicContextTools,actionTools:readonly string[]=S.offer.actionTools;
 return bindings.filter(binding=>{
  if(allowTools&&!allowTools.includes(binding.name))return false;
  if(binding.name===S.offer.capabilityTool&&!capability)return false;
  if(actionTools.includes(binding.name)&&!gate.actions)return false;
  if(binding.kind==='suggest')return gate.actions;
  if(binding.kind==='read')return gate.privateReads;
  return gate.privateReads||publicContext.includes(binding.name);
 });
}

/** Spec v11: the caller profile, from the session's own roles and grants (lib/authz-model.ts): employee; manager;
 * HR administrator with the companies their grants cover, or group administrator; payroll partner with theirs. It
 * describes and never grants: the offer is fixed before it by offerFor, which never reads it, and every tool and
 * review page still decides as the caller. Pure. */
export function roleNoteFor(ctx:SessionContext):string{
 const R=S.roleNote,grants=withEffectiveGrants(ctx).grants??[];
 const caller:SessionContext={...ctx,grants,roles:ctx.roles??[...new Set(grants.map(grant=>grant.role))]};
 const scopeOf=(roles:readonly string[])=>{const held=grants.filter(grant=>roles.includes(grant.role));
  if(held.some(grant=>grant.companyId==null))return R.scope.group;
  const companies=new Set(held.map(grant=>grant.companyId)).size;return companies>1?R.scope.many.replace('{n}',String(companies)):R.scope.one;};
 const parts:string[]=[ctx.personId?R.employee:R.noRecord];
 if(isGroupAdmin(caller))parts.push(R.groupAdmin);
 else if(isAdmin(caller))parts.push(R.admin.replace('{scope}',scopeOf(['hr_admin','super_admin'])));
 // An administrator already manages payroll (canManagePayroll unions the admin roles); a partner is described apart.
 if(!isAdmin(caller)&&canManagePayroll(caller))parts.push(R.payroll.replace('{scope}',scopeOf(['payroll_partner'])));
 if(caller.roles?.includes('manager'))parts.push(R.manager);
 parts.push(R.tools);
 return parts.join(' ');
}

/** Spec v11, issue 13: on a turn about another person, where a caller with payroll access can already see that
 * person's pay, from the destination registry and this caller's own linkable paths, so the link passes the
 * destination check. Null for a caller without payroll access: their turn is unchanged. No figure or id is in it. */
export function payViewNoteFor(ctx:SessionContext,destinations:readonly string[],locale?:string):string|null{
 if(!canManagePayroll(withEffectiveGrants(ctx)))return null;
 const page=payViewDestinationFor(ctx,destinations);
 return page?S.payView.page.replace('{label}',destinationLabel(page.labelKey,locale)).replace('{href}',page.href).replace('{purpose}',PAY_VIEW_PURPOSE[page.href]??'where they see the pay of the people they administer'):S.payView.none;
}

/** The spec's contact route for a sensitive-topic turn. AI v2 W11: the spec's case clause joins it only where the
 * protected case route is set up for the caller (`caseRoute`), and only once the spec names a route. */
export function routeReply(caseRoute=false):string{
 const {contact,routeReply:template,caseClause}=S.sensitive,route:string|null=caseRoute?contact.caseRoute:null;
 return template.replace('{contact}',contact.label).replace('{case}',route?caseClause.replace('{route}',route):'');
}

export async function runTurn(options:TurnOptions):Promise<TurnResult>{
 if(options.enabled===HARNESS_TEST_ONLY?!testProcess():!consumeHarnessPermit(options.enabled,options.ctx.tenantId,options.ctx.userId))throw new HarnessDisabled();
 const clock=options.clock??(()=>new Date()),started=clock(),startedMs=Date.now(),{ctx,model}=options;
 // AI v2 slice 3 (issue 16b): the attachment gate is lifted only for a turn carrying a chat import file that passes the
 // server's own file check again here, from a caller who may prepare an import in chat. Any other file is dropped from
 // the scope, and its words stay gated like any message about an attachment.
 const {importFile:postedFile,...scopeWithoutFile}=options.scope;
 const checkedFile=postedFile===undefined?null:chatImportFileInput(postedFile);
 const importUpload=checkedFile!==null&&(await chatImportKindsFor(ctx)).length>0;
 const scope:ToolScope=importUpload&&checkedFile?{...scopeWithoutFile,importFile:checkedFile}:scopeWithoutFile;
 const callerKey=authorityKey(ctx),gate=gateTurn(options.question,{sensitive:S.sensitive.topics,importUpload});
 const reason=gate.privateReads?null:gate.reason,refused=reason==='workplace_harm'||reason==='instruction_override',crisis=reason==='sensitive_crisis',routed=isSensitiveReason(reason);
 // Crisis turns never reach the model (run 41307457954: the provider answered every one with a bare refusal), and
 // since spec v6 no sensitive-topic turn does: the person's words about health, harassment, a grievance or a
 // threat of dismissal are not sent to a provider at all.
 const fixed=refused||routed;
 const history=options.history??[];
 if(history.some(row=>row?.side!=='model'))throw new PersonSideHistory();
 const candidates=await (options.tools??nativeToolProvider)(ctx,{...scope,personWords:sendForm(options.question)},gate.actions);
 // S6b (spec v33): which type names this turn may send and whether it sends no names, read once with the caller's tools;
 // anything missing or malformed is the closed policy (no type name, strict).
 const privacy=turnDisclosureOf(candidates.disclosure);

 // Task memory: loaded for this tenant and user only, then re-authorised against what the caller is offered now.
 const stored=await options.memory.load(ctx.tenantId,ctx.userId??'',options.conversationId)??emptyMemory(ctx,options.conversationId,started);
 const callerReads=new Set(candidates.bindings.filter(binding=>binding.kind==='read').map(binding=>binding.name));
 const {memory:current,result:memoryResult}=reauthoriseMemory(stored,ctx,callerReads,started);
 // A fixed turn offers nothing: the model is never called. Spec v18: an answer picking one option of the previous turn's
 // question (re-authorised task memory's pendingQuestion) keeps the catalogue offered, so that entry can be acted on.
 const offered=fixed?[]:offerFor(candidates.bindings,gate,options.allowTools,capabilityOffered(options.question,current.pendingQuestion)),offeredNames=new Set(offered.map(binding=>binding.name));

 // Identifiers never leave: the question, the history and the memory note are screened before any model call.
 const screening={question:0,history:0,memory:0,tools:0,kinds:[] as string[]};
 // S6a: the words leave in the send form (./typed-names.ts sendForm: no invisible characters, one kind of space,
 // full-width and accented Latin letters and digits folded), and the name step below reads that form. The screen
 // reads the words twice, because either form can hide an identifier from the other: first as typed, where the send
 // form would close a digit or letter up against it (an invisible character stood between them, or a full-width
 // digit was typed after it), then in the send form, where an invisible character inside it or full-width digits hid
 // it as typed. Between the two readings, the run of letters, digits and address characters that the send form brings
 // against an identifier already taken goes with it, whole: as far as anyone can tell it is the rest of that number
 // or address (the first half of an account number typed with a zero-width space in it), and it is never sent as a
 // piece. A stray digit or word joined to an identifier in that way goes too (ADR-0169 section 11). Words that are
 // already in the send form are screened once, exactly as before.
 const screened=(text:string,part:'question'|'history'|'memory')=>{
  const typed=screenIdentifiers(text),joins=/[A-Za-z0-9._%+-]/;
  // How many letters, digits and address characters of `words` stand directly against the mark after them (step -1)
  // or before them (step 1). One character at a time from that end, so a long run costs its length and no more.
  const against=(words:string,step:1|-1)=>{let count=0;for(let at=step===1?0:words.length-1;at>=0&&at<words.length&&joins.test(words.charAt(at));at+=step)count++;return count;};
  const sent=typed.count===0?sendForm(text):typed.text.split(/(\[[a-z_]+ removed\])/).map((piece,index,pieces)=>{
   if(index%2===1)return piece;
   // The words between two marks. More against a mark in the send form than as typed is what that form brought there.
   let form=sendForm(piece);
   const lead=index>0?against(form,1):0;if(lead>against(piece,1))form=form.slice(lead);
   const tail=index+1<pieces.length?against(form,-1):0;if(tail>against(piece,-1))form=form.slice(0,form.length-tail);
   return form;}).join('');
  const again=sent===typed.text?null:screenIdentifiers(sent);
  screening[part]+=typed.count+(again?again.count:0);
  for(const kind of [...typed.kinds,...(again?again.kinds:[])])if(!screening.kinds.includes(kind))screening.kinds.push(kind);
  return again?again.text:sent;};
 const question=screened(options.question,'question'),nonce=fenceNonce();
 const gateNote=gate.privateReads?null:TURN_GATE_NOTE[gate.reason],rawNote=memoryNote(current),note=rawNote?screened(rawNote,'memory'):null;
 // A turn about another person closes every private read; a caller with payroll access is told where they already see pay.
 const payNote=!gate.privateReads&&gate.reason==='other_person'?payViewNoteFor(ctx,candidates.destinations,options.scope.locale):null;
 const goal=current.goal?screened(current.goal,'memory'):null;
 // Review M8: the newest earlier turns up to the spec's character cap; the kept history starts with the person's turn.
 const kept:ModelHistoryMessage[]=[];let historyChars=0;
 for(const row of [...history].reverse()){historyChars+=row.content.length;if(historyChars>S.budgets.maxHistoryChars)break;kept.unshift(row);}
 while(kept.length&&kept[0].role!=='user')kept.shift();
 const keptWords=kept.map(row=>screened(row.content,'history'));
 // S6a (spec v32): names in the person's own words never leave. Every name in the question, the goal, the memory note
 // and the kept history becomes a text placeholder of this turn's ledger, the same placeholder for the same name, found
 // from the text alone (./typed-names.ts: no session, no record). The gate above has already read the words as typed.
 // A fixed turn sends nothing, so it is not prepared. If the step cannot vouch for its output, nothing is sent either.
 const ledger=new DisclosureLedger(callerKey),typed=new TypedNames((surface,part)=>ledger.typedName(surface,part));
 let named:ReturnType<TypedNames['prepare']>|null=null;
 if(!fixed)try{named=typed.prepare({question,goal,note,history:keptWords});}catch{named=null;}
 const unnamed=!fixed&&named===null,names={question:named?.counts.question??0,history:named?.counts.history??0,memory:named?.counts.memory??0,tools:0};
 // Spec v12: the person's words (screened, names as placeholders) go to the model labelled; the gate, the tools and the
 // stored history and memory keep the bare words. Unlabelled, the upstream's content filter stopped everyday questions.
 const asked=S.question.label+'\n'+(named?.question??'');
 // Review H2: the goal (the person's earlier words) travels fenced in the person's own message, never in system text.
 const rawGoal=memoryGoal({...current,goal:named?.goal??null},value=>fenceUntrusted('conversation_goal',value,nonce));
 const nameNote=names.question+names.history+names.memory>0?[S.typedNames.note]:[];
 // S6b: on a strict turn the model is told that every name it sees is a placeholder.
 const strictNote=privacy.strict?[S.disclosurePolicy.strictNote]:[];
 // Spec v35: a fixed-tools turn is told how to use those tools instead of the native ones.
 const instructions:readonly string[]=options.fixedTools?S.fixedTools.instructions:S.instructions;
 const system=[instructions.join(' ').replace('{today}',todayInKualaLumpur(started)),roleNoteFor(ctx),...(gateNote?[gateNote]:[]),...(payNote?[payNote]:[]),...nameNote,...strictNote,...(named?.note?[named.note]:[])].join(' ');
 const messages:HarnessMessage[]=[{role:'system',content:system},...kept.map((row,index)=>({role:row.role,content:named?.history[index]??''}) as HarnessMessage),
  {role:'user',content:(rawGoal?rawGoal+'\n\n':'')+asked}];
 const declarations:HarnessToolDeclaration[]=[...offered.map(binding=>({name:binding.name,description:binding.spec.description,parameters:binding.spec.inputSchema as Record<string,unknown>})),finalDeclaration];

 const seen=new Set<string>();
 const calls:TraceCall[]=[],disclosure:DisclosureApplied[]=[],checks:{attempt:number;results:readonly ReplyCheckResult[]}[]=[],retries:TraceRetry[]=[],reads:string[]=[];
 let steps=0,inputTokens=0,outputTokens=0,spendUsd=0,repeats=0,turnCalls=0,refusedCalls=0,forceFinal=false,blankRetries=0,checkRetries=0,retryPending=false;
 const issued:Proposal[]=[],changes:ChatChangeCard[]=[];
 // Whether the reply may say something was prepared: a signed proposal, or (S3b) a checkpoint card that prepared one.
 const prepared=()=>issued.length>0||changes.some(changeCardPrepared);
 let suggestion:TurnSuggestion|null=null,exhausted:BudgetExhausted|null=null,reply:string|null=null,mode:string|null=null,slot:string|null=null,fallback=false;
 let attempts=0,lastFailure:string|null=null;
 const allowedPaths=()=>new Set([...candidates.destinations,...(suggestion?[suggestion.reviewRoute]:[])].map(path=>path.replace(/\/$/,'')||'/'));
 // S6a: a typed name's source is the spec's typedNames.source, permitted for the caller whose ledger holds it.
 const permitted=new Set([...offeredNames,S.typedNames.source]);

 // AI-native S5 (spec v34): the streamed surface, if any. Its own failure never changes the turn.
 const surface=options.stream??null,origin=surface?.origin??startedMs,since=()=>Math.max(0,Date.now()-origin);
 const emit=(event:TurnStreamEvent)=>{if(surface)try{surface.emit(event);}catch{/* the surface's failure is its own */}};
 const timing={firstTextMs:null as number|null,replyCompleteMs:null as number|null,halt:null as TurnHalt|null,
  retractions:[] as {attempt:number;reason:string}[],modelCalls:[] as TraceTiming['modelCalls'][number][],tools:[] as TraceTiming['tools'][number][]};
 /** Once the surface says the turn must end, it stays ended; a surface that cannot answer counts as gone. */
 const halted=()=>{if(surface&&!timing.halt)try{timing.halt=surface.halted();}catch{timing.halt='disconnected';}return timing.halt;};
 const show=(text:string)=>{if(!text)return;timing.firstTextMs??=since();timing.replyCompleteMs=since();emit({kind:'text',text});};
 // The release rule's checks are the judge's own, in this turn's context as it stands when the text arrives (the
 // destinations and any prepared card are known before the final call), and the restoration is step 8's.
 const releaseChecks={passes:(text:string)=>checkReply(text,allowedPaths(),S.replyChecks.order,{question:options.question,prepared:prepared()}).every(result=>result.ok),
  restore:(text:string)=>restoreFigures(text,ledger,callerKey,permitted).reply};
 /** Ends one attempt's release: `accepted` is the reply the judge accepted (null for anything else). Shown text the
  * accepted reply does not start with is withdrawn, then whatever is still to show is released. */
 const settle=(live:FinalAnswerStream|null,attempt:number,accepted:string|null,reason:string)=>{
  if(!live)return;
  const end=live.finish(accepted);
  if(end.retract){timing.retractions.push({attempt,reason:accepted===null?reason:'mismatch'});emit({kind:'retract',attempt});}
  show(end.text);
 };

 /** Runs the checks on a candidate reply; returns true when the turn may end with it. */
 const judge=(candidate:string,candidateMode:string|null,candidateSlot:string|null)=>{
  // "Prepared … for you to review and confirm" is admitted only when this turn issued a proposal (a prepared card).
  const results=checkReply(candidate,allowedPaths(),S.replyChecks.order,{question:options.question,prepared:prepared()});checks.push({attempt:checks.length+1,results});
  const failed=results.find(result=>!result.ok);lastFailure=failed?.check??null;
  if(!failed){reply=candidate;mode=candidateMode;slot=candidateSlot;return true;}
  if(checkRetries<S.retry.replyCheck){checkRetries++;retries.push({step:steps,reason:failed.check});retryPending=true;
   messages.push({role:'system',content:failed.check==='destination_links'&&options.fixedTools?S.fixedTools.destinationLinks:S.retryNotes[failed.check]});return false;}
  reply=S.replyChecks.fallbackReply;mode=null;slot=null;fallback=true;return true;
 };

 // Workplace-harms rule (principle 8) and sensitive topics: decided from the wording alone, before any model call.
 // A routed turn other than crisis is answered by the contact route alone (below).
 if(refused){reply=reason==='instruction_override'?S.sensitive.instructionOverrideReply:S.sensitive.workplaceHarmReply;mode='refuse';}
 else if(crisis)reply=S.sensitive.crisisReply;
 else if(routed)reply='';
 // S6a: the name step could not vouch for its output, so the words are not sent: the spec's fixed reply, no model call.
 else if(unnamed){reply=S.typedNames.failureReply;fallback=true;}
 else for(;;){
  // AI-native S5: the person left, or the AI Centre was stopped: no further model step.
  if(halted()){reply=S.replyChecks.fallbackReply;fallback=true;break;}
  const wallMs=Date.now()-startedMs;
  exhausted=steps>=S.budgets.maxSteps?'steps':inputTokens+outputTokens>=S.budgets.maxTotalTokens?'tokens':wallMs>=S.budgets.maxWallMs?'time':spendUsd>=S.budgets.maxSpendUsd?'spend':null;
  if(exhausted){reply=S.replyChecks.budgetReply;fallback=true;break;}
  const finalOnly=forceFinal||retryPending||steps===S.budgets.maxSteps-1;retryPending=false;
  const request={messages,tools:finalOnly?[finalDeclaration]:declarations,toolChoice:S.offer.toolChoice,maxOutputTokens:S.budgets.maxOutputTokensPerCall,
   signal:AbortSignal.timeout(Math.max(1,Math.min(S.budgets.callTimeoutMs,S.budgets.maxWallMs-wallMs)))} as const;
  // AI-native S5: on a streamed surface every call is one release attempt. A client that cannot stream answers whole,
  // and its reply is released at the end of the call through the same rule, so the surface sees the same events.
  const live=surface?new FinalAnswerStream(S.offer.finalTool,releaseChecks):null,attempt=live?++attempts:0;
  const call={step:steps+1,startMs:since(),responseMs:null as number|null,firstTokenMs:null as number|null,lastTokenMs:null as number|null};
  let writing=false;
  const writes=()=>{if(live&&!writing){writing=true;emit({kind:'progress',key:S.stream.progress.final});}};
  let response:ModelResponse;
  try{response=live&&model.stream?await model.stream(request,event=>{
    const at=since();
    if(event.kind==='response'){call.responseMs??=at;return;}
    call.firstTokenMs??=at;call.lastTokenMs=at;
    if(event.kind==='tool_arguments'&&event.name===S.offer.finalTool)writes();
    show(live.event(event));
   }):await model.complete(request);}
  finally{steps++;timing.modelCalls.push({...call,endMs:since()});}
  inputTokens+=response.usage.inputTokens;outputTokens+=response.usage.outputTokens;spendUsd+=response.usage.costUsd;
  const final=response.toolCalls.find(call=>call.name===S.offer.finalTool);
  if(final){
   writes();
   let args:Record<string,unknown>|null=null;try{const parsed=JSON.parse(final.arguments||'{}');args=parsed&&typeof parsed==='object'&&!Array.isArray(parsed)?parsed:null;}catch{args=null;}
   // A final answer cut off at the output cap, or unreadable, is asked for once more (shorter) rather than shown blank.
   if((!args||response.finish==='length')&&blankRetries<S.retry.blankOrTruncated){blankRetries++;const reason=response.finish==='length'?'truncated':'blank';
    settle(live,attempt,null,reason);
    retries.push({step:steps,reason});retryPending=true;messages.push({role:'system',content:S.retryNotes[reason]});continue;}
   const text=typeof args?.reply==='string'?args.reply:'';
   const ended=judge(text,typeof args?.mode==='string'?args.mode:null,typeof args?.slot==='string'?args.slot:null);
   settle(live,attempt,ended&&!fallback?text:null,lastFailure??'fallback');
   if(ended)break;
   continue;
  }
  if(!response.toolCalls.length){const text=response.content??'',ended=judge(text,null,null);
   settle(live,attempt,ended&&!fallback?text:null,lastFailure??'fallback');if(ended)break;continue;}
  settle(live,attempt,null,'tool_calls');
  messages.push({role:'assistant',content:response.content,toolCalls:response.toolCalls});
  // Review M7: a response whose calls exceed the per-step or per-turn cap is not trusted at all. None of its calls
  // runs; each is answered as refused and counted, and the turn is forced to its final answer. Otherwise the calls
  // run one after another, in the order returned, each through the same checks as a single call.
  if(response.toolCalls.length>S.budgets.maxCallsPerStep||turnCalls+response.toolCalls.length>S.budgets.maxCallsPerTurn){
   refusedCalls+=response.toolCalls.length;forceFinal=true;
   for(const call of response.toolCalls)messages.push({role:'tool',toolCallId:call.id,content:fenceUntrusted(call.name,{ok:false,message:'Too many lookups at once; ask for fewer.'},nonce)});
   continue;
  }
  turnCalls+=response.toolCalls.length;
  for(const call of response.toolCalls){
   // AI-native S5: no tool call starts once the surface ended the turn; the loop ends it before the next step.
   if(halted())break;
   const record=(status:TraceCall['status'],content:unknown,refusal?:string)=>{calls.push({step:steps,tool:call.name,status,argumentsDigest:argumentsDigest(call.arguments),...(refusal?{refusal}:{})});
    messages.push({role:'tool',toolCallId:call.id,content:fenceUntrusted(call.name,content,nonce)});};
   // On a final-only step nothing but final_answer was offered, so any other call is refused.
   const binding=finalOnly?undefined:offered.find(row=>row.name===call.name);
   if(!binding){record('not_offered',{ok:false,message:'This tool is not available for this request.'});continue;}
   let input:Record<string,unknown>;
   try{const parsed=JSON.parse(call.arguments||'{}');if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw Error();input=parsed;}
   catch{record('invalid_input',{ok:false,message:'The arguments could not be read.'});continue;}
   const key=call.name+':'+canonicalJson(input);
   if(seen.has(key)){repeats++;if(repeats>=S.repeatCall.forceFinalAfter)forceFinal=true;record('repeat',{ok:false,message:'Already retrieved above in this turn; use that result.'});continue;}
   seen.add(key);
   // S6a: a typed-name placeholder in the arguments goes back to the words the person typed, so the owner (which runs as
   // the caller and already has those words) receives a name, never a placeholder. S6b follow-up: a type name's
   // placeholder goes back to the name only in an input the tool declares as a type name (binding.typeNameInputs), and
   // stays a placeholder anywhere else, so no owner selects its answer by a name the model may not read. The arguments
   // are checked against the tool's schema after that, so the owner never receives text its schema did not see (a name
   // longer than its placeholder cannot pass a length limit). Then record handles go back to the ids they stand for,
   // only when this turn issued them to this caller.
   let unknownHandle=false;const resolved=ledger.toolArguments(input,binding.typeNameInputs?.(input)??[]) as Record<string,unknown>;
   const problem=invalidInput(binding.spec.inputSchema as Record<string,unknown>,resolved);
   if(problem){record('invalid_input',{ok:false,message:'Invalid arguments: '+problem+'.'});continue;}
   for(const name of binding.identifierInputs){if(resolved[name]===undefined)continue;const handle=ledger.handles.get(String(resolved[name]));
    if(!handle||handle.callerKey!==callerKey){unknownHandle=true;break;}resolved[name]=handle.value;}
   if(unknownHandle){record('unknown_handle',{ok:false,message:'Use a handle exactly as an earlier result in this conversation turn gave it; never guess one.'});continue;}
   let run:Awaited<ReturnType<ToolBinding['run']>>;
   // AI-native S5: a progress key for the kind of tool now running (spec.stream.progress.tools), never its name or input.
   emit({kind:'progress',key:S.stream.progress.tools[binding.kind]});
   const toolStarted=Date.now();
   try{run=await binding.run(resolved);}catch{record('error',{ok:false,message:'This source is unavailable for this request.'});continue;}
   finally{timing.tools.push({step:steps,tool:binding.name,ms:Date.now()-toolStarted});}
   // Reads and suggest_action are disclosed under their declared entity; context tools (no entity) are swept. Spec v23: a
   // topic tool's result is disclosed under the entity of the topic its validated input names.
   const entity=binding.entityOf?binding.entityOf(resolved):binding.entity;
   // Spec v35: a binding that discloses its own result (the fixed tools) does so with this turn's ledger and policy; if it
   // cannot, the result is withheld like a failed source.
   let own:Readonly<{value:unknown;applied:DisclosureApplied}>|null=null;
   if(binding.disclose){try{own=binding.disclose(run.content,ledger,privacy);}catch{own=null;}
    if(!own){record('error',{ok:false,message:'This source is unavailable for this request.'});continue;}}
   const disclosed=own??discloseToolOutput(binding.name,entity,run.content,ledger,{namesInScope:run.namesInScope,disclosure:privacy});disclosure.push(disclosed.applied);
   screening.tools+=disclosed.applied.identifiers;for(const kind of disclosed.applied.identifierKinds)if(!screening.kinds.includes(kind))screening.kinds.push(kind);
   // S6a: a name the person typed keeps its placeholder in what the tool returned. If that cannot be done, the result
   // is withheld like a failed source, before it counts as a read or brings a suggestion or a proposal.
   let content:unknown;
   try{const output=typed.inOutput(disclosed.value);content=output.value;names.tools+=output.count;}
   catch{record('error',{ok:false,message:'This source is unavailable for this request.'});continue;}
   // Spec v35: a fixed-tools result names the read it counts as (the catalogue tool it ran), or none (find, describe). Its
   // figures and withheld text are issued under that name (core/tool-catalogue discloseFixedReply), and the caller's own
   // session (menu-scoped) just ran it, so on a fixed-tools turn it is a read the caller is offered now and may be restored.
   if(run.ok&&binding.kind!=='suggest'){const read=run.readAs===undefined?binding.name:run.readAs;if(read){reads.push(read);if(options.fixedTools)permitted.add(read);}}
   if(run.suggestion)suggestion=run.suggestion;
   if(run.proposal)issued.push(run.proposal);
   // S3b: one card per checkpoint record; the same change asked again this turn is the same card.
   if(run.change&&!changes.some(card=>card.cardId===run.change!.cardId)&&changes.length<MAX_CHANGE_CARDS)changes.push(run.change);
   record(run.ok?'ok':'refused',content,run.refusal);
  }
 }

 const shown=reply??S.replyChecks.fallbackReply;
 const restoration=fallback||fixed?{reply:shown,restored:0,refused:[]}:restoreFigures(shown,ledger,callerKey,permitted);
 // A routed turn ends with the contact route (a crisis turn: the safe message first, then the route). AI v2 W11: the
 // case route is asked about only now, on a routed turn; a failure keeps the contact route alone.
 const caseRoute=routed&&options.caseRouteAvailable?await options.caseRouteAvailable().then(value=>value===true,()=>false):false;
 const shownReply=routed?[restoration.reply,routeReply(caseRoute)].filter(Boolean).join('\n\n'):restoration.reply;
 // S6b review: which privacy notice the surface shows under the reply (a messages key, so it is translated and set apart
 // from the reply). Only when a model call was made (a fixed or unnamed turn, or one whose budget ran out first, sent
 // nothing); 'unavailable' when the privacy read failed, which closed the turn, else 'strict' on a strict turn. Never
 // part of the reply or of either transcript.
 const privacyNotice:PrivacyNotice=steps===0?null:privacy.failed?'unavailable':privacy.strict?'strict':null;
 const personReply=shownReply;
 // The two transcripts part here: the person sees personReply; a later model call may only see modelTurn.
 const modelTurn:readonly ModelHistoryMessage[]=Object.freeze([
  Object.freeze({role:'user' as const,content:routed?S.history.routedQuestion:reason==='instruction_override'?S.history.overrideQuestion:refused?S.history.refusedQuestion
   :unnamed?S.typedNames.unsentQuestion:question,side:'model' as const}),
  Object.freeze({role:'assistant' as const,content:fallback||fixed?shownReply:modelSide(shown,ledger),side:'model' as const})]);
 const personTurn=Object.freeze([Object.freeze({role:'user' as const,content:options.question}),Object.freeze({role:'assistant' as const,content:personReply})]);
 const finished=clock();
 // Proposals issued this turn join the open ones, newest first; each is re-verified at the next turn's start.
 // The person's words on a routed or refused turn never become the conversation goal in task memory; any other
 // goal is stored as screened (no identifier).
 // S3b: a card waiting for the person joins task memory as its action and expiry only (never its record), so the next
 // turn's note still lists it as an open review item.
 const waiting=changes.flatMap(card=>card.answer==='ask_me'?[Object.freeze({action:card.action,expiresAt:card.expiresAt})]:[]).reverse();
 const advanced=advanceMemory({...current,openProposals:[...issued.reverse(),...current.openProposals],
  ...(waiting.length||current.openChanges?.length?{openChanges:[...waiting,...(current.openChanges??[])]}:{})},{question,reads,slot,mode},finished);
 // Review H2: only an ungated turn's words may become the goal; any gated turn (routed, refused, override, attachment,
 // another person) keeps the goal as it was. S6a: so does a turn whose words were not sent. The goal and the model-side
 // question are stored as typed (identifiers screened): names are replaced again, into that turn's ledger, each time
 // they are sent, because a placeholder means nothing outside the turn that issued it.
 const advancedMemory=gate.privateReads&&!unnamed?advanced:{...advanced,goal:current.goal};
 // AI-native S5 review: a turn that ended early (the person left, or the AI Centre was stopped) is not stored in the
 // chat, so task memory does not advance either: the re-authorised memory is saved as it was, with none of this turn's
 // goal, question or proposals. Read once more here, so a person who left during the last call counts.
 const ended=Boolean(halted()),next=ended?current:advancedMemory;
 await options.memory.save(next);
 const trace:TurnTrace=Object.freeze({kind:'teras.turn-trace',version:1,turnId:randomUUID(),conversationId:options.conversationId,startedAt:started.toISOString(),finishedAt:finished.toISOString(),
  spec:{version:S.version,digest:harnessSpecDigest()},model:{id:model.modelId},
  caller:{tenantId:ctx.tenantId,userId:ctx.userId??null,personId:ctx.personId??null,roles:[...(ctx.roles??[])],authorityKey:callerKey},
  gate:{privateReads:gate.privateReads,actions:gate.actions,reason},
  offered:[...offeredNames],calls,disclosure,
  privacy:{strict:privacy.strict,failed:privacy.failed,typeNames:privacy.releasedTypeNames.size,notice:privacyNotice},checks,retries,screening:Object.freeze({...screening,kinds:Object.freeze([...screening.kinds]),names:Object.freeze({...names,failed:unnamed})}),
  budgets:{steps,inputTokens,outputTokens,spendUsd:Number(spendUsd.toFixed(6)),wallMs:Date.now()-startedMs,exhausted,refusedCalls,
   timing:{streamed:surface!==null,firstEventMs:null,firstTextMs:timing.firstTextMs,replyCompleteMs:timing.replyCompleteMs,doneMs:null,
    disconnected:timing.halt==='disconnected',stopped:timing.halt==='stopped',stopChecks:0,retractions:timing.retractions,modelCalls:timing.modelCalls,tools:timing.tools}},
  restoration:{restored:restoration.restored,refused:restoration.refused},memory:memoryResult,
  outcome:{mode,slot,suggestion:suggestion?.action??null,openProposals:next.openProposals.length,fallback}});
 return Object.freeze({reply:personReply,personTurn,modelTurn,mode,slot,suggestion,proposals:next.openProposals,
  // S3b: a turn that ended early is not stored, so its cards are not shown; their records expire unconfirmed.
  changes:Object.freeze(ended?[]:changes),reads:Object.freeze(reads),trace,memory:next,caseRoute,privacyNotice});
}
