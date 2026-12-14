/** AI-native rebuild, slice S2 — the five fixed tools a model is given (docs/adr/2026-12-14-ai-native-rebuild.md,
 * "The model": find a tool, describe it, read, preview, run).
 *
 * The model never gets one tool per function. It gets these five, always the same, and reaches the catalogue
 * through them. FIXED_TOOLS holds their definitions in the shape a provider's tool-calling interface takes (a name,
 * a short description and a closed JSON Schema object). The descriptions are short on purpose: they are sent on
 * every turn.
 *
 * Every handler works inside a session (./caller.ts), so it only ever sees the caller's own filtered catalogue and
 * always runs as that caller:
 *  - find(query)          the session's tools whose name or purpose share words with the query. Words, not a model and
 *                         not embeddings: deterministic, at most FIND_LIMIT matches.
 *  - describe(name)       one entry of the session's catalogue.
 *  - read(name,input)     a read contract, through the kernel's invokeRead with the caller's own context.
 *  - preview(name,input)  a preview contract, through invokePreview, under the same rules. Nothing is written: the
 *                         kernel runs the login check and the owner in one READ ONLY transaction handed to the owner,
 *                         so the database refuses a write.
 *
 * READ BUDGET.
 *  - read: one read-only snapshot per call (withSharedReadSnapshot, db/shared-read.ts). The kernel's calling-login
 *    check, the adapter's own proofs (the caller's own employment, the My Team scope) and the owner's reads join one
 *    REPEATABLE READ READ ONLY transaction, where the kernel alone opens one per step (up to four for a team member's
 *    balance). Every check still runs, as the same statement, as the same caller. An owner whose transaction contract
 *    a snapshot cannot honour (a Read Committed probe, a lock) keeps its own transaction exactly as before: the guard
 *    refuses its statement before it is sent, the snapshot is committed, and that owner alone reruns in its own.
 *  - preview: the kernel's one transaction, and nothing else. No shared snapshot, so no owner can fall back to a
 *    read-write transaction of its own.
 * Measured (test/tool-catalogue-db.test.ts): leave.balance 2 transactions (its owner requires Read Committed),
 * leave.preview_application 1. Invalid input sends nothing.
 *  - run(name,input)      a change contract, through the checkpoint's prepare step (core/checkpoint/contract-path.ts)
 *                         as this person's run, at the dial "Ask first": the answer is an "ask me" card (its record id,
 *                         held, for the product to draw) or a refusal with its reason. Nothing is changed: prepare
 *                         writes only the review record, and the person confirms on the card, a separate human step.
 *                         An input that carries a human input (a reason, a decision) is refused; a change whose steps
 *                         are not built yet answers "checkpoint required" and sends nothing. Asking again for the
 *                         same change with the same input in one session reuses its run step, so prepare returns
 *                         the same record (the same card, or the same refusal) and nothing doubles.
 *                         Read budget: prepare's one transaction (the AI control check, the guards, the owner's
 *                         preview and the record), counted in test/checkpoint-leave-db.test.ts.
 *
 * What the model can learn from a refusal:
 *  - a name outside the session gets the same answer as a name that does not exist (`unknown_tool`), so these
 *    tools are not an existence oracle for what the person may not use;
 *  - an input problem names the field path and the check that failed, never the value sent: a path is kept only as
 *    far as the tool's own schema declares it, and no validator message is passed on;
 *  - an owner's refusal is passed on as the kernel types it: its code, with the owner's sentence sealed.
 * A fault (a database failure, an owner failing in a way its contract does not recognise) is thrown, not answered:
 * the runner decides what the person sees.
 *
 * Read and preview results carry held values (core/tool-contract/output.ts) that serialise only as markers. The
 * disclosure step that turns them into ranges and placeholders for a planner is ./disclose.ts (slice S4, by the chat's
 * rules and S6b's policy). */
import {z} from 'zod';
import {withSharedReadSnapshot} from '../../db/client';
import {AiAllowanceError} from '../../lib/ai/types';
import {ChangeGuardRefusal,prepareContractChange} from '../checkpoint/contract-path';
import {canonicalChangeJson} from '../checkpoint/path';
import {ChangeReviewError} from '../checkpoint/record';
import {HeldValue,invokePreview,invokeRead,toolByName,type ClassifiedOutput,type ToolContract,type ToolEffect,type ToolReadResult,
 type ToolRefusal} from '../tool-contract';
import type {CatalogueEntry} from './catalogue';
import {boundSession,type ToolSession} from './caller';

export const FIXED_TOOL_NAMES=Object.freeze(['find','describe','read','preview','run'] as const);
export type FixedToolName=(typeof FIXED_TOOL_NAMES)[number];
/** A tool definition as provider tool-calling interfaces take it. */
export type FixedToolDefinition=Readonly<{name:FixedToolName;description:string;
 inputSchema:Readonly<{type:'object';properties:Readonly<Record<string,Readonly<Record<string,unknown>>>>;required:readonly string[];additionalProperties:false}>}>;

/** The most matches find returns. */
export const FIND_LIMIT=8;
const QUERY_MAX=200,NAME_MAX=100,ISSUES_MAX=20;

const NAME_PROPERTY=Object.freeze({type:'string',minLength:1,maxLength:NAME_MAX,description:'A tool name from find.'});
const INPUT_PROPERTY=Object.freeze({type:'object',description:'The tool\'s input, as describe gives it.'});
const definition=(name:FixedToolName,description:string,properties:Record<string,Readonly<Record<string,unknown>>>,required:readonly string[]):FixedToolDefinition=>
 Object.freeze({name,description,inputSchema:Object.freeze({type:'object' as const,properties:Object.freeze(properties),required:Object.freeze(required.slice()),additionalProperties:false as const})});

export const FIXED_TOOLS:readonly FixedToolDefinition[]=Object.freeze([
 definition('find','Search the tools this person may use, by words in their name or purpose. Returns up to '+FIND_LIMIT+' names.',
  {query:Object.freeze({type:'string',minLength:1,maxLength:QUERY_MAX,description:'Words to look for.'})},['query']),
 definition('describe','One tool\'s input schema, output fields and, for a change, its checkpoint facts.',{name:NAME_PROPERTY},['name']),
 definition('read','Run a read tool with its input. Changes nothing.',{name:NAME_PROPERTY,input:INPUT_PROPERTY},['name']),
 definition('preview','Run a preview tool: what a change would do. Saves nothing.',{name:NAME_PROPERTY,input:INPUT_PROPERTY},['name']),
 definition('run','Ask for a change with a change tool. The person confirms it on a card; nothing changes before that.',{name:NAME_PROPERTY,input:INPUT_PROPERTY},['name']),
]);

/** The check each fixed tool makes of its own arguments. FIXED_TOOLS above describes the same shapes. */
const named=z.strictObject({name:z.string().min(1).max(NAME_MAX)});
const invoked=z.strictObject({name:z.string().min(1).max(NAME_MAX),input:z.record(z.string(),z.unknown()).optional()});
const ARGUMENTS:Readonly<Record<FixedToolName,z.ZodType>>=Object.freeze({find:z.strictObject({query:z.string().min(1).max(QUERY_MAX)}),describe:named,
 read:invoked,preview:invoked,run:invoked});

export type FixedIssue=Readonly<{path:string;code:string}>;
export type FixedRefusal=
 /** The fixed tool's own arguments did not pass its schema. */
 |Readonly<{kind:'invalid_arguments';issues:readonly FixedIssue[]}>
 /** Not a tool this caller may use, or not a tool at all: one answer for both. */
 |Readonly<{kind:'unknown_tool'}>
 /** The tool exists for this caller but has another effect; `use` names the fixed tool that runs it. */
 |Readonly<{kind:'wrong_effect';effect:ToolEffect;use:'read'|'preview'|'run'}>
 /** The tool's input did not pass its contract's schema. Nothing was called. */
 |Readonly<{kind:'invalid_input';issues:readonly FixedIssue[]}>
 /** A change whose checkpoint steps are not built yet. Nothing was called or changed. */
 |Readonly<{kind:'checkpoint_required';changed:false}>
 /** The checkpoint refused the change: the rule's reason, and the owner's code when its preview refused. Recorded;
  * nothing was changed. */
 |Readonly<{kind:'checkpoint_refused';reason:string;code?:string;changed:false}>
 /** The change could not be asked for now: a guard (the login, the Assistant or module, the AI switch) or the record's
  * own refusal (busy, admission). Nothing was recorded or changed. */
 |Readonly<{kind:'checkpoint_unavailable';code:string;changed:false}>
 /** The owner or the database said no, as the kernel types it. */
 |Exclude<ToolRefusal,{kind:'invalid_input'}>;
export type FindMatch=Readonly<{name:string;effect:ToolEffect;purpose:string}>;
/** `tool` is always the fixed tool that answers. `name` is the catalogue tool it ran or described, and appears only
 * for a tool in the caller's session: an unknown or hidden name is never echoed. */
export type FixedToolReply=
 |Readonly<{ok:true;tool:'find';matches:readonly FindMatch[];
  /** More tools matched than are listed. */
  more:boolean}>
 |Readonly<{ok:true;tool:'describe';entry:CatalogueEntry}>
 |Readonly<{ok:true;tool:'read'|'preview';name:string;output:ClassifiedOutput}>
 /** The change waits on a card: the person ("ask me") or its approver confirms it there. `card` is the review record's
  * id, held: the product draws the card with it, a model never reads it. */
 |Readonly<{ok:true;tool:'run';name:string;answer:'ask_me'|'send_to_approver';reason:string;card:HeldValue;changed:false}>
 |Readonly<{ok:false;tool:FixedToolName|null;name?:string;refusal:FixedRefusal}>;

const isRecord=(value:unknown):value is Record<string,unknown>=>typeof value==='object'&&value!==null&&!Array.isArray(value);
const refuse=(tool:FixedToolName|null,refusal:FixedRefusal,name?:string):FixedToolReply=>
 Object.freeze({ok:false as const,tool,...(name===undefined?{}:{name}),refusal:Object.freeze(refusal)});
const UNKNOWN:FixedRefusal=Object.freeze({kind:'unknown_tool'});
const ISSUE_CODE=/^[a-z][a-z_]{0,39}$/;

/** The part of an issue path the schema itself declares: a property it names, or a position in a list it declares.
 * Anything past that is dropped, so a path can never carry something the caller typed. */
function declaredPath(schema:unknown,path:readonly PropertyKey[]):string{
 const kept:string[]=[];
 let node:unknown=schema;
 for(const part of path){
  let next:unknown;
  for(const branch of isRecord(node)?[node,...(Array.isArray(node.anyOf)?node.anyOf:[])]:[]){
   if(!isRecord(branch))continue;
   if(typeof part==='string'&&isRecord(branch.properties)&&Object.prototype.hasOwnProperty.call(branch.properties,part)){next=branch.properties[part];break;}
   if(typeof part==='number'&&Number.isInteger(part)&&part>=0&&isRecord(branch.items)){next=branch.items;break;}
  }
  if(next===undefined)break;
  kept.push(String(part));
  node=next;
 }
 return kept.join('.');
}
/** Issues as the model may see them: the declared path and the check's code. No message, no key, no value. */
function issuesFor(schema:unknown,issues:readonly Readonly<{path:string|readonly PropertyKey[];code:string}>[]):readonly FixedIssue[]{
 return Object.freeze(issues.slice(0,ISSUES_MAX).map(issue=>{
  const parts=typeof issue.path==='string'?(issue.path?issue.path.split('.').map(part=>/^\d+$/.test(part)?Number(part):part):[]):issue.path;
  return Object.freeze({path:declaredPath(schema,parts),code:ISSUE_CODE.test(issue.code)?issue.code:'invalid'});
 }));
}
function zodIssues(error:z.ZodError):readonly Readonly<{path:readonly PropertyKey[];code:string}>[]{
 return error.issues.map(issue=>({path:issue.path,code:typeof issue.code==='string'?issue.code:'invalid'}));
}

// ── find ─────────────────────────────────────────────────────────────────────────────────────────────────────

const STOP=new Set(['the','and','for','with','from','that','this','are','was','can','its','has','have','not','but','how','what','any','all',
 'does','did','will','into','than','then','them','they','you','your','our','out','per','one','each','who','whose','which','when','where','there']);
const words=(text:string)=>[...new Set(text.toLowerCase().split(/[^a-z0-9]+/).filter(word=>word.length>=3&&!STOP.has(word)))];
/** Two words match when they share their first five letters, or all of the shorter one: "leaves" finds "leave",
 * "approval" finds "approve", "team" finds "teams". */
function sameWord(a:string,b:string):boolean{
 const need=Math.min(5,a.length,b.length);
 return a.slice(0,need)===b.slice(0,need);
}
/** The entries that share words with `query`, best first, then by name. A query word found in the tool's name counts
 * twice. Pure and deterministic; FIND_LIMIT at most. */
export function searchCatalogue(entries:readonly CatalogueEntry[],query:string):Readonly<{matches:readonly CatalogueEntry[];more:boolean}>{
 const asked=words(query).slice(0,12);
 if(!asked.length)return Object.freeze({matches:Object.freeze([]),more:false});
 const scored=entries.flatMap(entry=>{
  const inName=words(entry.name.replace(/[._-]/g,' ')),inPurpose=words(entry.purpose);
  let score=0;
  for(const word of asked){
   if(inName.some(other=>sameWord(word,other)))score+=2;
   else if(inPurpose.some(other=>sameWord(word,other)))score+=1;
  }
  return score>0?[{entry,score}]:[];
 }).sort((a,b)=>b.score-a.score||(a.entry.name<b.entry.name?-1:a.entry.name>b.entry.name?1:0));
 return Object.freeze({matches:Object.freeze(scored.slice(0,FIND_LIMIT).map(row=>row.entry)),more:scored.length>FIND_LIMIT});
}

// ── the handlers ─────────────────────────────────────────────────────────────────────────────────────────────

type Parsed<T>=Readonly<{ok:true;value:T}>|Readonly<{ok:false;reply:FixedToolReply}>;
function argumentsOf<T>(tool:FixedToolName,args:unknown):Parsed<T>{
 const parsed=ARGUMENTS[tool].safeParse(args);
 if(parsed.success)return {ok:true,value:parsed.data as T};
 const schema=FIXED_TOOLS.find(row=>row.name===tool)?.inputSchema;
 return {ok:false,reply:refuse(tool,{kind:'invalid_arguments',issues:issuesFor(schema,zodIssues(parsed.error))})};
}
type Resolved=Readonly<{entry:CatalogueEntry;contract:ToolContract}>;
/** The session's entry and its registered contract, or null: one answer for a hidden tool and for no tool at all. */
function resolve(byName:ReadonlyMap<string,CatalogueEntry>,name:string):Resolved|null{
 const entry=byName.get(name),contract=entry?toolByName(name):undefined;
 return entry&&contract?{entry,contract}:null;
}
/** A contract the session's caller may use, by name, with its catalogue entry; null when it is not in that caller's
 * catalogue this turn. For the agent runner (core/agent-run, slice S4), which prepares a change through the
 * checkpoint's mandate path and so needs the contract a session already admitted, never one looked up by name alone. */
export function sessionTool(session:ToolSession,name:string):Resolved|null{
 return typeof name==='string'?resolve(boundSession(session).byName,name):null;
}
const USE:Readonly<Record<ToolEffect,'read'|'preview'|'run'>>=Object.freeze({read:'read',preview:'preview',change:'run'});

export function findTool(session:ToolSession,args:unknown):FixedToolReply{
 boundSession(session);
 const parsed=argumentsOf<{query:string}>('find',args);
 if(!parsed.ok)return parsed.reply;
 const {matches,more}=searchCatalogue(session.tools,parsed.value.query);
 return Object.freeze({ok:true as const,tool:'find' as const,more,
  matches:Object.freeze(matches.map(entry=>Object.freeze({name:entry.name,effect:entry.effect,purpose:entry.purpose})))});
}

export function describeTool(session:ToolSession,args:unknown):FixedToolReply{
 const {byName}=boundSession(session),parsed=argumentsOf<{name:string}>('describe',args);
 if(!parsed.ok)return parsed.reply;
 const found=resolve(byName,parsed.value.name);
 return found?Object.freeze({ok:true as const,tool:'describe' as const,entry:found.entry}):refuse('describe',UNKNOWN);
}

async function invoke(session:ToolSession,tool:'read'|'preview',args:unknown):Promise<FixedToolReply>{
 const {ctx,byName}=boundSession(session),parsed=argumentsOf<{name:string;input?:Record<string,unknown>}>(tool,args);
 if(!parsed.ok)return parsed.reply;
 const {name,input={}}=parsed.value,found=resolve(byName,name);
 if(!found)return refuse(tool,UNKNOWN);
 const effect=found.entry.effect;
 if(USE[effect]!==tool)return refuse(tool,{kind:'wrong_effect',effect,use:USE[effect]},name);
 // READ BUDGET above. A read shares one snapshot (opened only when its first statement is sent); a preview is the
 // kernel's one read-only transaction, never a shared snapshot whose fallback could be read-write.
 const result:ToolReadResult=tool==='read'?await withSharedReadSnapshot(ctx,()=>invokeRead(found.contract,ctx,input)):await invokePreview(found.contract,ctx,input);
 if(result.ok)return Object.freeze({ok:true as const,tool,name,output:result.output});
 const refusal=result.refusal;
 if(refusal.kind==='invalid_input')return refuse(tool,{kind:'invalid_input',issues:issuesFor(found.entry.input,refusal.issues)},name);
 return refuse(tool,refusal,name);
}
export const readTool=(session:ToolSession,args:unknown)=>invoke(session,'read',args);
export const previewTool=(session:ToolSession,args:unknown)=>invoke(session,'preview',args);

const RUN_STEP_MAX=100_000;
const unavailable=(name:string,code:string)=>refuse('run',{kind:'checkpoint_unavailable',code,changed:false},name);
/** A change, through the checkpoint's prepare step (see the header). Every check up to prepare is synchronous and
 * sends nothing; a session that openToolSession did not make throws at once. */
export function runTool(session:ToolSession,args:unknown):Promise<FixedToolReply>{
 const bound=boundSession(session),parsed=argumentsOf<{name:string;input?:Record<string,unknown>}>('run',args);
 if(!parsed.ok)return Promise.resolve(parsed.reply);
 const {name,input={}}=parsed.value,found=resolve(bound.byName,name);
 if(!found)return Promise.resolve(refuse('run',UNKNOWN));
 const effect=found.entry.effect;
 if(effect!=='change')return Promise.resolve(refuse('run',{kind:'wrong_effect',effect,use:USE[effect]},name));
 // A human input is the person's, typed on the card: answered as the key the catalogue's schema does not declare.
 const human=found.contract.change?.humanInputs??[];
 if(human.some(key=>Object.prototype.hasOwnProperty.call(input,key)))
  return Promise.resolve(refuse('run',{kind:'invalid_input',issues:Object.freeze([Object.freeze({path:'',code:'unrecognized_keys'})])},name));
 // The contract's own schema, which is pure: no owner, session or database is reached.
 const checked=found.contract.input.safeParse(input);
 if(!checked.success)return Promise.resolve(refuse('run',{kind:'invalid_input',issues:issuesFor(found.entry.input,zodIssues(checked.error))},name));
 if(found.contract.change?.steps!=='bound')return Promise.resolve(refuse('run',{kind:'checkpoint_required',changed:false},name));
 // A model that asks again for the same change with the same input this turn (a retry) gets the same step, so the
 // checkpoint's prepare key returns the record it already made: one card, never two.
 let asked:string|null;
 try{asked=name+'\n'+canonicalChangeJson(checked.data);}catch{asked=null;}
 let step=asked===null?undefined:bound.run.asked.get(asked);
 if(step===undefined){
  step=bound.run.nextStep;
  if(step>RUN_STEP_MAX)return Promise.resolve(unavailable(name,'admission'));
  bound.run.nextStep=step+1;
  if(asked!==null)bound.run.asked.set(asked,step);
 }
 return prepareContractChange(bound.ctx,found.contract,{runId:bound.run.runId,step,outsideText:bound.run.outsideText},checked.data)
  .then((prepared):FixedToolReply=>{
   const {answer,reason}=prepared.record.decision,id=prepared.record.id;
   if(answer==='ask_me'||answer==='send_to_approver')
    return Object.freeze({ok:true as const,tool:'run' as const,name,answer,reason,card:new HeldValue('record_id',id),changed:false as const});
   return refuse('run',{kind:'checkpoint_refused',reason,...(prepared.ownerCode?{code:prepared.ownerCode}:{}),changed:false},name);
  },(error:unknown)=>{
   if(error instanceof ChangeGuardRefusal)return unavailable(name,error.code);
   if(error instanceof ChangeReviewError)return unavailable(name,error.code);
   if(error instanceof AiAllowanceError)return unavailable(name,'ai_stopped');
   throw error;
  });
}

/** One call of a fixed tool by name, as a provider returns it. A name that is not one of the five is answered as an
 * unknown tool, without echoing it. */
export async function callFixedTool(session:ToolSession,name:string,args:unknown):Promise<FixedToolReply>{
 switch(name){
  case 'find':return findTool(session,args);
  case 'describe':return describeTool(session,args);
  case 'read':return readTool(session,args);
  case 'preview':return previewTool(session,args);
  case 'run':return runTool(session,args);
  default:boundSession(session);return refuse(null,UNKNOWN);
 }
}
