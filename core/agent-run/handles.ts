/** AI-native rebuild, slice S7 — per-run opaque handles (docs/adr/2026-12-14-ai-native-rebuild.md, S7 addendum, section 2,
 * and section 14, revisions 1 and 9; S4 build adjustment 22).
 *
 * A planner never holds a record id. It names a record by a handle, `H<n>-<tag>` (core/agent-run/planner-contract.ts):
 *  - one HandleTable per runner unit, in memory. The runner issues the goal's handles first (./goal.ts: the employment,
 *    then the leave type or the request), then one per held record id a disclosed read or preview reply carries at a path
 *    AGENT_HANDLES declares for its contract (core/tool-catalogue/disclose.ts, through `issuer`);
 *  - the same record (kind and id) gets the same handle within the unit; at most 64 per unit, and a reply that would need
 *    more is withheld by the runner (`too_many_records`, the step refused);
 *  - `tag` is four Crockford base32 characters of sha256(runId + ':' + stepsDone), stepsDone as the unit's claim
 *    returned it. It is not a secret: it only tells a handle of an earlier unit of this run (`stale_handle`) from any
 *    other (`unknown_handle`). Safety comes from the table: a handle resolves only to a record this unit issued.
 *
 * Resolving a planner's decision (the runner, before S4's subject check, which then runs on the real ids):
 *  - a uuid anywhere in the decision, dashed or 32 hex, at any depth, in a key or a value: `raw_id` (the run ends);
 *  - a disclosure placeholder (`{{T#}}`, `{{F#}}`) anywhere in the input: `placeholder` (no skill input is a type name);
 *  - at each input path AGENT_HANDLE_INPUTS declares for the contract: an issued handle of the field's kind resolves to
 *    its record id; another kind is `wrong_handle`; a handle-shaped value with an earlier unit's tag is `stale_handle`;
 *    anything else (another run's handle, this unit's tag never issued, a plain string, a number) is `unknown_handle`.
 * Nothing here reads the database or carries authority: the subject check, the goal fence and the owners decide. */
import {createHash} from 'node:crypto';
import {HANDLE_KINDS,HANDLE_MAX_PER_UNIT,HANDLE_PATTERN,RAW_ID_PATTERN,type HandleKind} from './planner-contract';

/** Output paths whose held record ids become handles, by contract: dotted field names, list positions dropped. Each
 * entry matches a `handle` marker on the contract's output field (core/tool-contract/types.ts ToolField), both ways
 * (test/tool-contract-handle-marker.test.ts). */
export const AGENT_HANDLES:Readonly<Record<string,Readonly<Record<string,HandleKind>>>>=Object.freeze({
 'leave.balance':Object.freeze({leaveTypeId:'leave_type' as const}),
});
/** Input paths a planner names a record at, by contract, and the kind of handle each takes: exactly the id fields
 * core/agent-run/subjects.ts declares for the contract's input (test/agent-run-handles.test.ts checks both ways). */
export const AGENT_HANDLE_INPUTS:Readonly<Record<string,Readonly<Record<string,HandleKind>>>>=Object.freeze({
 'leave.balance':Object.freeze({employmentId:'employment' as const}),
 'leave.preview_application':Object.freeze({employmentId:'employment' as const,leaveTypeId:'leave_type' as const}),
 'leave.apply':Object.freeze({employmentId:'employment' as const,leaveTypeId:'leave_type' as const}),
 'leave.cancel_own_request':Object.freeze({leaveRequestId:'leave_request' as const}),
 'leave.edit_own_request':Object.freeze({leaveRequestId:'leave_request' as const}),
 'leave.request_cancellation':Object.freeze({leaveRequestId:'leave_request' as const}),
});

/** A disclosure placeholder (core/harness/spec.ts disclosure.placeholder and textPlaceholder). */
export const PLACEHOLDER_PATTERN=/\{\{[FT]\d+\}\}/;
const GUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CROCKFORD='0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const DEPTH_MAX=32;

/** The refusals of section 2. `raw_id` ends the run at once; the others count towards two in a row. */
export type HandleRefusal='raw_id'|'placeholder'|'wrong_handle'|'stale_handle'|'unknown_handle';
export const HANDLE_REFUSALS:readonly HandleRefusal[]=Object.freeze(['raw_id','placeholder','wrong_handle','stale_handle','unknown_handle']);

/** A table already holds 64 handles: the record that needed one more is not issued. */
export class AgentHandleLimitError extends Error{
 constructor(){super('A runner unit holds at most '+HANDLE_MAX_PER_UNIT+' handles.');this.name='AgentHandleLimitError';}
}

/** Four Crockford base32 characters of sha256(runId + ':' + stepsDone): the top 20 bits of the digest. */
export function handleTag(runId:string,stepsDone:number):string{
 const digest=createHash('sha256').update(runId.toLowerCase()+':'+String(stepsDone)).digest();
 const bits=(digest[0]<<12)|(digest[1]<<4)|(digest[2]>>4);
 let tag='';
 for(let shift=15;shift>=0;shift-=5)tag+=CROCKFORD[(bits>>shift)&31];
 return tag;
}

type Entry=Readonly<{kind:HandleKind;id:string}>;
export type HandleResolved=Readonly<{ok:true;id:string}>|Readonly<{ok:false;code:Exclude<HandleRefusal,'raw_id'|'placeholder'>}>;

/** One runner unit's handles. */
export class HandleTable{
 readonly tag:string;
 private readonly byHandle=new Map<string,Entry>();
 private readonly byRecord=new Map<string,string>();
 /** The tags of this run's earlier units: every stepsDone below this unit's. */
 private readonly earlier:ReadonlySet<string>;
 constructor(runId:string,stepsDone:number){
  if(!GUID.test(runId)||!Number.isInteger(stepsDone)||stepsDone<0)throw new Error('A handle table needs the run id and the claim\'s steps done.');
  this.tag=handleTag(runId,stepsDone);
  const earlier=new Set<string>();
  for(let done=0;done<stepsDone;done++)earlier.add(handleTag(runId,done));
  earlier.delete(this.tag);
  this.earlier=earlier;
 }
 get size():number{return this.byHandle.size;}
 /** The handle of a record of `kind`: the one already issued for it, or the next. Throws AgentHandleLimitError past 64. */
 issue(kind:HandleKind,recordId:string):string{
  if(!(HANDLE_KINDS as readonly string[]).includes(kind)||typeof recordId!=='string'||!GUID.test(recordId))
   throw new Error('Only a record id of a known kind gets a handle.');
  const id=recordId.toLowerCase(),key=kind+':'+id,known=this.byRecord.get(key);
  if(known)return known;
  if(this.byHandle.size>=HANDLE_MAX_PER_UNIT)throw new AgentHandleLimitError();
  const handle='H'+(this.byHandle.size+1)+'-'+this.tag;
  this.byHandle.set(handle,Object.freeze({kind,id}));
  this.byRecord.set(key,handle);
  return handle;
 }
 /** Whether issuing handles for these records (each of its kind) keeps the unit within 64. */
 fits(records:readonly Readonly<{kind:HandleKind;id:string}>[]):boolean{
  const fresh=new Set<string>();
  for(const record of records){
   // Only a record id is ever issued a handle; any other value at a declared path stays held.
   if(typeof record.id!=='string'||!GUID.test(record.id))continue;
   const key=record.kind+':'+record.id.toLowerCase();
   if(!this.byRecord.has(key))fresh.add(key);
  }
  return this.byHandle.size+fresh.size<=HANDLE_MAX_PER_UNIT;
 }
 /** For core/tool-catalogue/disclose.ts: a held record id of `contract` at `path` leaves as its handle when
  * AGENT_HANDLES declares that path (and the field's marker, when it has one, names the same kind); otherwise it stays
  * held. A full table keeps it held too (the runner has already withheld a reply that needs more). */
 readonly issuer=(contract:string,path:string,kind:string|null,recordId:string):string|null=>{
  const declared=declaredHandle(contract,path);
  if(!declared||(kind!==null&&kind!==declared)||!GUID.test(recordId))return null;
  try{return this.issue(declared,recordId);}catch{return null;}
 };
 /** One value a planner gave at an input field that takes a handle of `kind`. */
 resolve(kind:HandleKind,value:unknown):HandleResolved{
  if(typeof value!=='string')return Object.freeze({ok:false as const,code:'unknown_handle' as const});
  const shaped=HANDLE_PATTERN.exec(value);
  const entry=shaped?this.byHandle.get(value):undefined;
  if(entry)return entry.kind===kind?Object.freeze({ok:true as const,id:entry.id}):Object.freeze({ok:false as const,code:'wrong_handle' as const});
  if(shaped&&shaped[2]!==this.tag&&this.earlier.has(shaped[2]))return Object.freeze({ok:false as const,code:'stale_handle' as const});
  return Object.freeze({ok:false as const,code:'unknown_handle' as const});
 }
}

/** The handle kind AGENT_HANDLES declares for an output path of a contract, or null. */
export function declaredHandle(contract:string,path:string):HandleKind|null{
 const paths=Object.prototype.hasOwnProperty.call(AGENT_HANDLES,contract)?AGENT_HANDLES[contract]:null;
 return paths&&Object.prototype.hasOwnProperty.call(paths,path)?paths[path]:null;
}
/** The handle kinds AGENT_HANDLE_INPUTS declares for a contract's input, or null for a contract it does not know. */
export function handleInputsOf(contract:string):Readonly<Record<string,HandleKind>>|null{
 return Object.prototype.hasOwnProperty.call(AGENT_HANDLE_INPUTS,contract)?AGENT_HANDLE_INPUTS[contract]:null;
}

const isPlain=(value:unknown):value is Readonly<Record<string,unknown>>=>
 typeof value==='object'&&value!==null&&!Array.isArray(value)&&Object.getPrototypeOf(value)===Object.prototype;
/** Every string a value holds, keys included, at any depth up to 32 (anything deeper counts as found: fail closed). */
function anyString(value:unknown,test:(text:string)=>boolean):boolean{
 const visit=(node:unknown,depth:number):boolean=>{
  if(depth>DEPTH_MAX)return true;
  if(typeof node==='string')return test(node);
  if(Array.isArray(node))return node.some(item=>visit(item,depth+1));
  if(isPlain(node))return Object.entries(node).some(([key,child])=>test(key)||visit(child,depth+1));
  return false;
 };
 return visit(value,0);
}
/** A uuid, dashed or as 32 hex, anywhere in a value (keys included). */
export function holdsRawId(value:unknown):boolean{return anyString(value,text=>RAW_ID_PATTERN.test(text));}
/** A disclosure placeholder anywhere in a value. */
export function holdsPlaceholder(value:unknown):boolean{return anyString(value,text=>PLACEHOLDER_PATTERN.test(text));}

export type DecisionResolved=Readonly<{ok:true;input:Readonly<Record<string,unknown>>}>|Readonly<{ok:false;code:HandleRefusal}>;
class Refusal extends Error{constructor(readonly code:HandleRefusal){super(code);}}
/** A planner's decision for `contract`, its handles resolved: the refusals of section 2 in their order (`raw_id` over
 * the whole decision, then `placeholder`, then each declared input path). The input comes back with record ids at the
 * declared paths and everything else as the planner gave it. */
export function resolveDecision(table:HandleTable,decision:unknown,contract:string,input:Readonly<Record<string,unknown>>):DecisionResolved{
 if(holdsRawId(decision))return Object.freeze({ok:false as const,code:'raw_id' as const});
 if(holdsPlaceholder(input))return Object.freeze({ok:false as const,code:'placeholder' as const});
 const declared=handleInputsOf(contract)??{};
 const visit=(node:unknown,path:string,depth:number):unknown=>{
  if(depth>DEPTH_MAX)throw new Refusal('unknown_handle');
  const kind=path&&Object.prototype.hasOwnProperty.call(declared,path)?declared[path]:null;
  if(Array.isArray(node))return node.map(item=>visit(item,path,depth+1));
  if(kind){
   const resolved=table.resolve(kind,node);
   if(!resolved.ok)throw new Refusal(resolved.code);
   return resolved.id;
  }
  if(isPlain(node))return Object.fromEntries(Object.entries(node).map(([key,child])=>[key,visit(child,path?path+'.'+key:key,depth+1)]));
  return node;
 };
 try{return Object.freeze({ok:true as const,input:Object.freeze(visit(input,'',0) as Record<string,unknown>)});}
 catch(error){
  if(error instanceof Refusal)return Object.freeze({ok:false as const,code:error.code});
  throw error;
 }
}
