/** AI-native rebuild, slice S1 — defining a tool contract and reading through one.
 *
 * defineTool checks a declaration when its module loads and returns the frozen contract (./types.ts). A wrong
 * declaration throws there, so it can never be registered: a name outside its pack, an owner that is not its pack's
 * facade export, an input schema that lets unknown keys through, a change with no checkpoint facts, an output field
 * with no disclosure class.
 *
 * A CONTRACT GRANTS NOTHING. It wraps a function the pack already exports, and invokeRead (a read) or invokePreview (a
 * preview) calls it as the caller, so the owner's guards and row-level security decide what is read. Two things are
 * added in front of the owner, and both only ever narrow:
 *  - the calling-login check every AI read path runs (core/ai-principal.ts): in a read-only snapshot of its own,
 *    before the owner, the invoke confirms that the login is current, holds the roles and grants the context claims,
 *    and is linked to the person the context names. A context with a stale or borrowed `personId` stops here. This
 *    is the one transaction this module opens; it checks no module, subject or field permission;
 *  - the pack's adapter may narrow the subjects to what the product's own callers narrow to (packs/<pack>/tools.ts).
 *
 * The owner function and the adapter that calls it are kept in a map private to this file, not on the contract. The
 * only ways to run an owner through a contract are invokeRead and invokePreview below. Each runs one effect only and
 * refuses the other with ToolNotInvocableError (`wrong_effect`); a `change` throws ToolCheckpointRequiredError from
 * both, before the owner is touched. The checkpoint path is slice S3. A preview owner works out what a change would do
 * and saves nothing, like a read; the two are kept apart so a model asks for each by name. "Saves nothing" is
 * enforced, not trusted: invokePreview runs the login check and the owner in ONE REPEATABLE READ READ ONLY
 * transaction and hands it to the adapter, which hands it to the owner, so the database refuses any write in it.
 *
 * The catalogue of slice S2 (core/tool-catalogue) is this module's one run-time reader, and nothing at run time calls
 * the catalogue yet (test/tool-contract-pack-drift.test.ts pins both). */
import {z} from 'zod';
import {withTenant,type SessionContext,type Tx} from '../../db/client';
import type {DatabaseErrorKind} from '../../lib/database-error-token';
import {isDatabaseError,pgSqlState} from '../../lib/db-error';
import {databaseErrorKind} from '../../lib/public-error';
import {isAiPresentationPrincipalCurrentTx} from '../ai-principal';
import {DISCLOSURE_CLASSES,type Audience,type DisclosureClass,type OwnerAnchor} from '../semantic-model/types';
import {HeldValue,applyOutputClasses} from './output';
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
 /** Calls the owner as the caller, with the validated input. The one other thing that belongs here is narrowing:
  * where the product's own callers first cut the subjects down to an authorised list, the adapter does the same
  * before the call. It never widens what the owner would return.
  *
  * A preview's adapter is always given `tx`: the kernel's REPEATABLE READ READ ONLY transaction, in which the calling
  * login was just confirmed. It must hand it to the owner, so that the owner works inside it and the database refuses
  * any write (test/tool-catalogue-db.test.ts runs every registered preview and requires exactly that one transaction
  * and no changed row). A read's adapter is not given one. */
 call:(owner:O,ctx:SessionContext,input:z.infer<S>,tx?:Tx)=>unknown;
 /** Required for a `change`, refused for a `read` or `preview`. */
 facts?:ToolFacts;
 output:ToolOutput;
 refusals?:readonly ToolRefusalRule[]}>;

/** A declaration that is not a valid contract. Thrown when the declaring module loads. */
export class ToolContractError extends Error{
 readonly tool:string;readonly problem:string;
 constructor(tool:string,problem:string){super('Tool contract '+tool+': '+problem);this.name='ToolContractError';this.tool=tool;this.problem=problem;}
}
export type ToolNotInvocableReason='checkpoint_required'|'wrong_effect';
/** The contract exists but this invoke may not run its owner: a change (the checkpoint is not built yet), or a read
 * given to invokePreview or a preview given to invokeRead. The owner was not called. */
export class ToolNotInvocableError extends Error{
 readonly tool:string;readonly effect:ToolEffect;readonly kind:ToolNotInvocableReason;
 constructor(tool:string,effect:ToolEffect,kind:ToolNotInvocableReason){
  super(kind==='checkpoint_required'
   ?'Tool '+tool+' changes data. A change runs only through the checkpoint, which is not built yet. Nothing was called.'
   :'Tool '+tool+' is a '+effect+'. Run it with '+(effect==='preview'?'invokePreview':'invokeRead')+'. Nothing was called.');
  this.name='ToolNotInvocableError';this.tool=tool;this.effect=effect;this.kind=kind;
 }
}
/** The typed "checkpoint required" refusal for a `change`. */
export class ToolCheckpointRequiredError extends ToolNotInvocableError{
 constructor(tool:string){super(tool,'change','checkpoint_required');this.name='ToolCheckpointRequiredError';}
}
export type ToolFailureCategory=DatabaseErrorKind|'owner'|'caller_check';
/** The owner failed in a way the contract does not recognise as a refusal, or the calling-login check could not be
 * run at all (`caller_check`; the owner was not called). The message names the tool and a safe category only; the
 * original error is on `cause` for the server log and is never shown or sent on. */
export class ToolFailedError extends Error{
 readonly tool:string;readonly category:ToolFailureCategory;
 constructor(tool:string,category:ToolFailureCategory,cause:unknown){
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
  if(undo.onlyBy!==undefined&&undo.onlyBy!=='affected_person')return 'facts.undo.onlyBy, when set, must be affected_person';
 }else if(!sentence(undo.why))return 'facts.undo.why must say why the change cannot be undone';
 else if(undo.onlyBy!==undefined)return 'facts.undo.onlyBy belongs to a change that can be undone';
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
  // An open value is kept only when it is what the field declares, so a closed vocabulary must be written down.
  if(field.values!==undefined&&!(Array.isArray(field.values)&&field.values.length>0&&field.values.every(value=>typeof value==='string'&&value.length>0)))
   return at+' lists values that are not a list of codes';
  if(field.type==='enum'&&field.disclosure!=='never'&&field.values===undefined)return at+' is an enum that does not list its values';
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

type Sealed=Readonly<{ownerFunction:ToolOwner;call:(ctx:SessionContext,input:unknown,tx?:Tx)=>Promise<unknown>;refusals:readonly ToolRefusalRule[]}>;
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
  call:async(ctx:SessionContext,input:unknown,tx?:Tx)=>call(ownerFunction,ctx,input as z.infer<S>,tx)}));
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

/** Reads through a `read` contract: validate the input, confirm the calling login, call the owner as the caller,
 * apply the output classes.
 *
 *  - not a contract                         → throws ToolContractError;
 *  - a `change`                             → throws ToolCheckpointRequiredError, owner not called;
 *  - a `preview`                            → throws ToolNotInvocableError (`wrong_effect`), owner not called: use
 *                                             invokePreview;
 *  - input fails the schema                 → `{ok:false, refusal:{kind:'invalid_input'}}`, owner not called;
 *  - the calling login is not confirmed     → `{ok:false, refusal:{kind:'caller_not_confirmed'}}`, owner not called;
 *  - the check itself could not be run      → throws ToolFailedError (`caller_check`), owner not called;
 *  - the owner refuses in a declared way    → `{ok:false, refusal:{kind:'owner_refused'}}`: the code, and the owner's
 *                                             sentence sealed;
 *  - the database refuses the caller        → `{ok:false, refusal:{kind:'access_denied'}}`;
 *  - any other failure                      → throws ToolFailedError (safe message, original on `cause`). */
export function invokeRead(contract:ToolContract,ctx:SessionContext,input:unknown):Promise<ToolReadResult>{
 return invokeOwner(contract,ctx,input,'read');
}

/** Works out a `preview` contract: what a change would do, with nothing saved. Exactly invokeRead's rules, in the same
 * order: the input is validated, the calling login confirmed, the owner called as the caller, a declared refusal
 * typed with the owner's sentence sealed, and the output classes applied. One difference, and it is the point: the
 * login check and the owner share ONE REPEATABLE READ READ ONLY transaction, handed to the owner through the adapter.
 * A write in it is refused by the database (SQLSTATE 25006), so a preview owner that tries to save something fails
 * instead of saving it; the retry of a read-only transaction is read-only too. Called inside a request's shared read
 * snapshot, the transaction joins it and a write is refused before it is sent; the fallback that then reruns it is
 * withTenant's own for `readOnlySnapshot`, REPEATABLE READ READ ONLY as well (db/client.ts), so it is refused there.
 *
 *  - a `read`                               → throws ToolNotInvocableError (`wrong_effect`), owner not called: use
 *                                             invokeRead;
 *  - a `change`                             → throws ToolCheckpointRequiredError, owner not called;
 *  - the owner tries to write               → throws ToolFailedError (the database's read-only refusal), nothing saved;
 *  - everything else                        → as invokeRead. */
export function invokePreview(contract:ToolContract,ctx:SessionContext,input:unknown):Promise<ToolReadResult>{
 return invokeOwner(contract,ctx,input,'preview');
}

/** invokeRead and invokePreview: one path, so the two can never apply different rules. */
async function invokeOwner(contract:ToolContract,ctx:SessionContext,input:unknown,effect:'read'|'preview'):Promise<ToolReadResult>{
 const sealed=SEALED.get(contract);
 if(!sealed)throw new ToolContractError(isRecord(contract)&&typeof contract.name==='string'?contract.name:'(unknown)','is not a contract made by defineTool');
 if(contract.effect==='change')throw new ToolCheckpointRequiredError(contract.name);
 if(contract.effect!==effect)throw new ToolNotInvocableError(contract.name,contract.effect,'wrong_effect');
 const parsed=contract.input.safeParse(input);
 if(!parsed.success){
  const issues:ToolInputIssue[]=parsed.error.issues.slice(0,MAX_ISSUES).map(issue=>Object.freeze({path:issue.path.map(part=>String(part)).join('.'),
   code:typeof issue.code==='string'?issue.code:'invalid',message:issue.message}));
  return refused(contract,{kind:'invalid_input',issues:Object.freeze(issues)});
 }
 // The same proof assertAiPresentationPrincipalTx runs, in the read-only snapshot it requires. The boolean form is
 // used so that "this login is not confirmed" (a refusal) is not confused with "the check could not be run" (a failure).
 if(effect==='preview')return previewInOneReadOnlyTransaction(contract,sealed,ctx,parsed.data);
 let confirmed:boolean;
 try{confirmed=await withTenant(ctx,tx=>isAiPresentationPrincipalCurrentTx(tx,ctx),{readOnlySnapshot:true});}
 catch(error){throw new ToolFailedError(contract.name,'caller_check',error);}
 if(confirmed!==true)return refused(contract,{kind:'caller_not_confirmed'});
 let raw:unknown;
 try{raw=await sealed.call(ctx,parsed.data);}
 catch(error){return ownerFailure(contract,sealed,error);}
 return Object.freeze({ok:true as const,tool:contract.name,output:applyOutputClasses(contract.output,raw)});
}

const NOT_CONFIRMED:unique symbol=Symbol('caller_not_confirmed');
/** A preview: the login check, then the owner, in ONE REPEATABLE READ READ ONLY transaction handed to the adapter. */
async function previewInOneReadOnlyTransaction(contract:ToolContract,sealed:Sealed,ctx:SessionContext,input:unknown):Promise<ToolReadResult>{
 // Which step a failure came from. Reset at the start of every attempt: a retried transaction runs both again.
 let step:'caller_check'|'owner'='caller_check';
 let raw:unknown;
 try{
  raw=await withTenant(ctx,async tx=>{
   step='caller_check';
   if(await isAiPresentationPrincipalCurrentTx(tx,ctx)!==true)return NOT_CONFIRMED;
   step='owner';
   return sealed.call(ctx,input,tx);
  },{readOnlySnapshot:true});
 }catch(error){
  if(step==='caller_check')throw new ToolFailedError(contract.name,'caller_check',error);
  return ownerFailure(contract,sealed,error);
 }
 if(raw===NOT_CONFIRMED)return refused(contract,{kind:'caller_not_confirmed'});
 return Object.freeze({ok:true as const,tool:contract.name,output:applyOutputClasses(contract.output,raw)});
}

/** What an owner's failure means: a declared refusal (code, sentence sealed), the database refusing the caller, or a
 * fault, thrown with a safe message and the original on `cause`. */
function ownerFailure(contract:ToolContract,sealed:Sealed,error:unknown):ToolReadResult{
 const declared=sealed.refusals.find(rule=>{try{return rule.when(error)===true;}catch{return false;}});
 if(declared)return refused(contract,{kind:'owner_refused',code:declared.code,message:new HeldValue('owner_sentence',ownerSentence(error))});
 const sqlState=pgSqlState(error);
 if(sqlState==='42501')return refused(contract,{kind:'access_denied'});
 throw new ToolFailedError(contract.name,isDatabaseError(error)?databaseErrorKind(sqlState):'owner',error);
}
