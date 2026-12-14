/** AI-native rebuild, slice S1 — defining a tool contract and reading through one.
 *
 * defineTool checks a declaration when its module loads and returns the frozen contract (./types.ts). A wrong
 * declaration throws there, so it can never be registered: a name outside its pack, an owner that is not its pack's
 * facade export, an input schema that lets unknown keys through, a change with no checkpoint facts, an output field
 * with no disclosure class.
 *
 * AUTHORITY IS UNCHANGED. The contract wraps a function the pack already exports. invokeRead calls it with the
 * caller's own SessionContext, exactly as a page would, so the owner's guards and row-level security decide what is
 * read. This module checks no permission and opens no transaction.
 *
 * The owner function and the adapter that calls it are kept in a map private to this file, not on the contract. The
 * only way to run an owner through a contract is invokeRead below, and it refuses everything that is not a `read`:
 * a `change` throws ToolCheckpointRequiredError before the owner is touched. The checkpoint path is slice S3.
 *
 * Nothing at run time calls this module yet (test/tool-contract-pack-drift.test.ts pins that). */
import {z} from 'zod';
import type {SessionContext} from '../../db/client';
import type {DatabaseErrorKind} from '../../lib/database-error-token';
import {isDatabaseError,pgSqlState} from '../../lib/db-error';
import {databaseErrorKind} from '../../lib/public-error';
import {DISCLOSURE_CLASSES,type Audience,type DisclosureClass,type OwnerAnchor} from '../semantic-model/types';
import {applyOutputClasses} from './output';
import {ALWAYS_A_PERSON,TOOL_AFFECTS,TOOL_AUDIENCES,TOOL_EFFECTS,type ToolAffects,type ToolContract,type ToolEffect,type ToolFacts,type ToolInputIssue,
 type ToolOutput,type ToolReadResult,type ToolRefusal,type ToolRefusalRule} from './types';

/** Any function: the owner a contract wraps. */
export type ToolOwner=(...args:never[])=>unknown;
export type ToolDefinition<S extends z.ZodType,O extends ToolOwner>=Readonly<{
 name:string;pack:string;effect:ToolEffect;purpose:string;
 /** `packs/<pack>/service.ts#<export>`. */
 owner:OwnerAnchor;
 /** The function that export is. The coverage check compares it with the facade's own export, by identity. */
 ownerFunction:O;
 /** z.strictObject(...): what a caller may supply. Trusted server context (today's date, an open transaction, a
  * team scope the page resolved) is never an input; the adapter supplies it. */
 input:S;
 /** Calls the owner as the caller, with the validated input. No other logic belongs here. */
 call:(owner:O,ctx:SessionContext,input:z.infer<S>)=>unknown;
 /** Required for a `change`, refused for a `read` or `preview`. */
 facts?:ToolFacts;
 output:ToolOutput;
 refusals?:readonly ToolRefusalRule[]}>;

/** A declaration that is not a valid contract. Thrown when the declaring module loads. */
export class ToolContractError extends Error{
 readonly tool:string;readonly problem:string;
 constructor(tool:string,problem:string){super('Tool contract '+tool+': '+problem);this.name='ToolContractError';this.tool=tool;this.problem=problem;}
}
export type ToolNotInvocableReason='checkpoint_required'|'preview_path_not_built';
/** The contract exists but nothing may run its owner in this slice. The owner was not called. */
export class ToolNotInvocableError extends Error{
 readonly tool:string;readonly effect:ToolEffect;readonly kind:ToolNotInvocableReason;
 constructor(tool:string,effect:ToolEffect,kind:ToolNotInvocableReason){
  super(kind==='checkpoint_required'
   ?'Tool '+tool+' changes data. A change runs only through the checkpoint, which is not built yet. Nothing was called.'
   :'Tool '+tool+' is a preview. Previews run with the checkpoint path, which is not built yet. Nothing was called.');
  this.name='ToolNotInvocableError';this.tool=tool;this.effect=effect;this.kind=kind;
 }
}
/** The typed "checkpoint required" refusal for a `change`. */
export class ToolCheckpointRequiredError extends ToolNotInvocableError{
 constructor(tool:string){super(tool,'change','checkpoint_required');this.name='ToolCheckpointRequiredError';}
}
/** The owner failed in a way the contract does not recognise as a refusal. The message names the tool and a safe
 * category only; the original error is on `cause` for the server log and is never shown or sent on. */
export class ToolFailedError extends Error{
 readonly tool:string;readonly category:DatabaseErrorKind|'owner';
 constructor(tool:string,category:DatabaseErrorKind|'owner',cause:unknown){
  super('Tool '+tool+' failed ('+category+').',{cause});this.name='ToolFailedError';this.tool=tool;this.category=category;
 }
}

const PACK=/^[a-z][a-z0-9-]*$/,NAME=/^[a-z][a-z0-9-]*\.[a-z][a-z0-9_]{2,62}$/,EXPORT=/^[A-Za-z_$][A-Za-z0-9_$]*$/,CODE=/^[a-z][a-z0-9_]{1,62}$/;
const MAX_TEXT=300,MAX_ISSUES=20;
const isRecord=(value:unknown):value is Record<string,unknown>=>typeof value==='object'&&value!==null&&!Array.isArray(value);
const sentence=(value:unknown):value is string=>typeof value==='string'&&value.trim().length>0&&value.length<=MAX_TEXT;

/** A zod object schema whose unknown keys are refused, not dropped. */
function strictObjectSchema(schema:unknown):schema is z.ZodType{
 if(!(schema instanceof z.ZodObject))return false;
 const catchall:unknown=schema.def.catchall;
 return isRecord(catchall)&&isRecord(catchall._zod)&&isRecord(catchall._zod.def)&&catchall._zod.def.type==='never';
}
function factsProblem(facts:unknown):string|null{
 if(!isRecord(facts))return 'a change must declare its checkpoint facts: undo, movesMoney, affects, regulated and alwaysAPerson';
 const undo=facts.undo;
 if(!isRecord(undo)||typeof undo.possible!=='boolean')return 'facts.undo must say whether the change can be undone';
 if(undo.possible){
  if(!sentence(undo.how))return 'facts.undo.how must say how the change is undone';
  if(undo.with!==undefined&&(!Array.isArray(undo.with)||!undo.with.length||!undo.with.every(name=>typeof name==='string'&&NAME.test(name))))
   return 'facts.undo.with must name the contracts that undo the change';
 }else if(!sentence(undo.why))return 'facts.undo.why must say why the change cannot be undone';
 if(typeof facts.movesMoney!=='boolean')return 'facts.movesMoney must be true or false';
 if(!TOOL_AFFECTS.includes(facts.affects as ToolAffects))return 'facts.affects must be self, others or many';
 if(typeof facts.regulated!=='boolean')return 'facts.regulated must be true or false';
 if(facts.alwaysAPerson!==null&&!(typeof facts.alwaysAPerson==='string'&&Object.prototype.hasOwnProperty.call(ALWAYS_A_PERSON,facts.alwaysAPerson)))
  return 'facts.alwaysAPerson must be null or an entry of the always-a-person list';
 return null;
}
function fieldsProblem(fields:unknown,path:string):string|null{
 if(!Array.isArray(fields)||!fields.length)return path+' must declare at least one field';
 const seen=new Set<string>();
 for(const field of fields as readonly unknown[]){
  if(!isRecord(field)||typeof field.name!=='string'||!field.name)return path+' has a field with no name';
  const at=path+'.'+field.name;
  if(seen.has(field.name))return at+' is declared twice';
  seen.add(field.name);
  if(!DISCLOSURE_CLASSES.includes(field.disclosure as DisclosureClass))return at+' has no disclosure class (never, bands, minimum or full)';
  if(typeof field.type!=='string'||!field.type)return at+' has no type';
  if(!sentence(field.meaning))return at+' has no meaning';
  // The semantic model's rule: a record id and free text a person typed stay in the product.
  if((field.type==='id'||field.type==='text')&&field.disclosure!=='never')return at+' is a record id or free text a person typed, so its class must be never';
  if(field.screen!==undefined&&field.screen!=='sensitive_label')return at+' has an unknown screen';
  if(field.of!==undefined){
   if(field.type!=='list'&&field.type!=='object')return at+' declares a row shape but is not a list or an object';
   const nested=fieldsProblem(field.of,at);
   if(nested)return nested;
  }else if(field.type==='object'&&field.disclosure!=='never')return at+' is an object with no declared fields';
 }
 return null;
}
function outputProblem(output:unknown):string|null{
 if(!isRecord(output)||(output.shape!=='object'&&output.shape!=='list'))return 'output.shape must be object or list';
 if(!TOOL_AUDIENCES.includes(output.audience as Audience))return 'output.audience must say who the result is about';
 return fieldsProblem(output.fields,'output');
}
function frozenCopy<T>(value:T):T{
 if(Array.isArray(value))return Object.freeze(value.map(item=>frozenCopy(item))) as unknown as T;
 if(isRecord(value))return Object.freeze(Object.fromEntries(Object.entries(value).map(([key,child])=>[key,frozenCopy(child)]))) as unknown as T;
 return value;
}

type Sealed=Readonly<{ownerFunction:ToolOwner;call:(ctx:SessionContext,input:unknown)=>Promise<unknown>;refusals:readonly ToolRefusalRule[]}>;
/** Contract → what runs it. Private to this file on purpose: see the header. */
const SEALED=new WeakMap<ToolContract,Sealed>();

export function defineTool<S extends z.ZodType,O extends ToolOwner>(definition:ToolDefinition<S,O>):ToolContract{
 const d=definition,label=isRecord(d)&&typeof d.name==='string'&&d.name?d.name:'(unnamed)';
 function fail(problem:string):never{throw new ToolContractError(label,problem);}
 if(!isRecord(d))fail('the declaration must be an object');
 if(typeof d.pack!=='string'||!PACK.test(d.pack))fail('pack must be a module pack id');
 if(typeof d.name!=='string'||!NAME.test(d.name)||!d.name.startsWith(d.pack+'.'))fail('name must be "<pack>.<lower_snake_case>" and start with its own pack id');
 if(!TOOL_EFFECTS.includes(d.effect))fail('effect must be read, preview or change');
 if(!sentence(d.purpose))fail('purpose must be one plain sentence');
 const anchor=typeof d.owner==='string'?d.owner.split('#'):[];
 if(anchor.length!==2||anchor[0]!=='packs/'+d.pack+'/service.ts'||!EXPORT.test(anchor[1]))
  fail('owner must be "packs/'+d.pack+'/service.ts#<export>": a contract wraps a function its own pack exports through its service facade');
 if(typeof d.ownerFunction!=='function')fail('ownerFunction must be the function the owner names');
 if(typeof d.call!=='function')fail('call must pass the validated input to the owner');
 if(!strictObjectSchema(d.input))fail('input must be a zod object schema that refuses unknown keys (z.strictObject)');
 if(d.effect==='change'){const problem=factsProblem(d.facts);if(problem)fail(problem);}
 else if(d.facts!==undefined)fail('only a change declares checkpoint facts; a '+d.effect+' changes nothing');
 const problem=outputProblem(d.output);
 if(problem)fail(problem);
 const declaredRefusals:unknown=d.refusals??[];
 if(!Array.isArray(declaredRefusals)||!declaredRefusals.every(rule=>isRecord(rule)&&typeof rule.code==='string'&&CODE.test(rule.code)&&typeof rule.when==='function'))
  fail('each refusal needs a lower_snake_case code and a function that recognises the owner\'s error');
 const refusals:readonly ToolRefusalRule[]=d.refusals??[];
 if(new Set(refusals.map(rule=>rule.code)).size!==refusals.length)fail('a refusal code is declared twice');
 const contract:ToolContract=Object.freeze({name:d.name,pack:d.pack,effect:d.effect,purpose:d.purpose.trim(),owner:d.owner,input:d.input,
  facts:d.effect==='change'&&d.facts?frozenCopy(d.facts):null,output:frozenCopy(d.output),refusals:Object.freeze(refusals.map(rule=>rule.code))});
 const {ownerFunction,call}=d;
 SEALED.set(contract,Object.freeze({ownerFunction,refusals:Object.freeze(refusals.map(rule=>Object.freeze({code:rule.code,when:rule.when}))),
  call:async(ctx:SessionContext,input:unknown)=>call(ownerFunction,ctx,input as z.infer<S>)}));
 return contract;
}

/** True only for an object defineTool returned. */
export function isToolContract(value:unknown):value is ToolContract{
 return typeof value==='object'&&value!==null&&SEALED.has(value as ToolContract);
}
/** Whether `candidate` is the very function this contract wraps. For the coverage check; it gives nothing away. */
export function toolOwnerIs(contract:ToolContract,candidate:unknown):boolean{
 const sealed=SEALED.get(contract);
 return sealed!==undefined&&typeof candidate==='function'&&sealed.ownerFunction===candidate;
}

const refused=(contract:ToolContract,refusal:ToolRefusal):ToolReadResult=>Object.freeze({ok:false as const,tool:contract.name,refusal:Object.freeze(refusal)});
/** The owner's own sentence, which it wrote for the person. Never a database message: that is SQL and bound values. */
const ownerSentence=(error:unknown)=>error instanceof Error&&!isDatabaseError(error)?error.message:'';

/** Reads through a `read` contract: validate the input, call the owner as the caller, apply the output classes.
 *
 *  - not a contract                         → throws ToolContractError;
 *  - a `change`                             → throws ToolCheckpointRequiredError, owner not called;
 *  - a `preview`                            → throws ToolNotInvocableError, owner not called;
 *  - input fails the schema                 → `{ok:false, refusal:{kind:'invalid_input'}}`, owner not called;
 *  - the owner refuses in a declared way    → `{ok:false, refusal:{kind:'owner_refused'}}`;
 *  - the database refuses the caller        → `{ok:false, refusal:{kind:'access_denied'}}`;
 *  - any other failure                      → throws ToolFailedError (safe message, original on `cause`). */
export async function invokeRead(contract:ToolContract,ctx:SessionContext,input:unknown):Promise<ToolReadResult>{
 const sealed=SEALED.get(contract);
 if(!sealed)throw new ToolContractError(isRecord(contract)&&typeof contract.name==='string'?contract.name:'(unknown)','is not a contract made by defineTool');
 if(contract.effect==='change')throw new ToolCheckpointRequiredError(contract.name);
 if(contract.effect!=='read')throw new ToolNotInvocableError(contract.name,contract.effect,'preview_path_not_built');
 const parsed=contract.input.safeParse(input);
 if(!parsed.success){
  const issues:ToolInputIssue[]=parsed.error.issues.slice(0,MAX_ISSUES).map(issue=>Object.freeze({path:issue.path.map(part=>String(part)).join('.'),
   code:typeof issue.code==='string'?issue.code:'invalid',message:issue.message}));
  return refused(contract,{kind:'invalid_input',issues:Object.freeze(issues)});
 }
 let raw:unknown;
 try{raw=await sealed.call(ctx,parsed.data);}
 catch(error){
  const declared=sealed.refusals.find(rule=>{try{return rule.when(error)===true;}catch{return false;}});
  if(declared)return refused(contract,{kind:'owner_refused',code:declared.code,message:ownerSentence(error)});
  const sqlState=pgSqlState(error);
  if(sqlState==='42501')return refused(contract,{kind:'access_denied'});
  throw new ToolFailedError(contract.name,isDatabaseError(error)?databaseErrorKind(sqlState):'owner',error);
 }
 return Object.freeze({ok:true as const,tool:contract.name,output:applyOutputClasses(contract.output,raw)});
}
