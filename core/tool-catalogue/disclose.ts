/** AI-native rebuild, slice S4 with S6b's policy — what of a fixed tool's read or preview reply a planner may read.
 *
 * The fixed tools answer with held values (core/tool-contract/output.ts): figures, personal facts and type names are
 * sealed. This is the disclosure step the S2 header (./fixed-tools.ts) leaves to S4, for the agent runner's planner (a
 * model in S7). It applies the chat's rules (the harness's disclosure module) to the contract's own declared fields, with the
 * chat's ledger and S6b's policy, so there is one policy, one ledger and one set of rules:
 *  - S6b's policy: TurnDisclosure, read once per runner unit under the run's narrowed grantor by the harness's own
 *    readTurnDisclosure (one transaction, at most two statements, no Access lock). A field screened as a type name
 *    (`screen` 'sensitive_label') sends only a name the policy releases, a name no type marked sensitive shows; any
 *    other value, a name the marks do not know included, is the ledger's one placeholder for that name. While any
 *    company of the tenant is strict the policy releases no type name at all (S6b follow-up, 15 December 2026). A
 *    strict policy (the run's company is strict, or a strict company the narrowed grantor administers) also withholds
 *    every `name` field, whatever its class;
 *  - bands: a placeholder for the figure and the band it falls in (bandOf), the exact figure kept in the ledger;
 *  - minimum: withheld (a text placeholder) when the output is about another person (OTHER_PERSON_AUDIENCES) and for
 *    every `name` field; kept for the caller's own records, as in the chat. An agent run has no administered scope;
 *  - every string that leaves is screened for identifiers (screenIdentifiers), as in the chat;
 *  - a value held for another reason (not as declared, an owner's sentence, a record id) stays held: it serialises
 *    only as a marker;
 *  - slice S7: a record id held from a field with a handle marker (core/tool-contract/output.ts) stays held too, unless
 *    the caller passes a handle issuer (the agent runner's per-unit table, core/agent-run/handles.ts). With one, the id
 *    leaves as the opaque handle the issuer gives for the reply's contract and the field's path, list positions dropped;
 *    a path the issuer does not declare stays held. Every other caller passes none, and nothing changes for it.
 * Fail closed: no policy, a malformed one, a read that fails or a malformed company id is TURN_DISCLOSURE_CLOSED (strict,
 * no type name); a value whose shape is not what the contract declares, and a field it does not declare, is removed.
 * The way back: nothing here resolves a placeholder. The runner hands the planner's input to the contract as it came, so
 * a placeholder the planner returns reaches no owner as a name (no contract of an agent skill declares a type-name
 * input; the chat's DisclosureLedger.toolArguments is the rule if one ever does).
 *
 * Why not discloseToolOutput itself: it walks a semantic-model entity (terasEntity), while a contract declares its own
 * fields and names no entity; and core/harness is in the provider-data closure, which S4 does not change. Everything
 * the walk decides with is the harness's own export, reached through the wiring's harness bridge
 * (core/teras-wiring/harness-bridge.ts, slice S7), which re-exports exactly these pieces and nothing else. Pure apart from
 * the ledger it writes and the one policy read. */
import type {SessionContext} from '../../db/client';
import {DisclosureLedger,TURN_DISCLOSURE_CLOSED,bandOf,readTurnDisclosure,screenIdentifiers,turnDisclosureOf,typeNameKey,type TurnDisclosure}
 from '../teras-wiring/harness-bridge';
import {OTHER_PERSON_AUDIENCES} from '../semantic-model/types';
import {HeldValue,heldKind,revealHeld,type ToolField,type ToolOutput} from '../tool-contract';
import type {FixedRefusal,FixedToolReply} from './fixed-tools';

/** A read or preview reply as a planner reads it: the output disclosed, or the refusal as the fixed tool gave it. */
export type DisclosedReply=
 |Readonly<{ok:true;tool:'read'|'preview';name:string;output:unknown}>
 |Readonly<{ok:false;tool:string|null;name?:string;refusal:FixedRefusal}>;
/** What one disclosure did, for a trace: paths only, never a value. */
export type ReplyDisclosure=Readonly<{withheld:readonly string[];banded:readonly string[];removed:readonly string[];identifiers:number;strict:boolean;failed:boolean}>;
type PolicyReader=(ctx:SessionContext,scope:Readonly<{companyId:string}>)=>Promise<unknown>;
/** Slice S7: gives the opaque handle a held record id leaves as, or null to keep it held. `contract` is the reply's
 * contract, `path` the field's dotted path with list positions dropped (`leaveTypeId` for every row of a list), `kind`
 * the field's handle marker (null when it has none) and `recordId` the exact id. */
export type HandleIssuer=(contract:string,path:string,kind:string|null,recordId:string)=>string|null;

/** S6b's policy for `companyId` under `ctx`; the closed policy when the read throws or answers anything malformed. */
export async function readReplyDisclosure(ctx:SessionContext,companyId:string,reader:PolicyReader=readTurnDisclosure):Promise<TurnDisclosure>{
 try{return turnDisclosureOf(await reader(ctx,{companyId}));}catch{return TURN_DISCLOSURE_CLOSED;}
}

type Scalar=string|number|boolean;
type Walk={tool:string;ledger:DisclosureLedger;others:boolean;released:ReadonlySet<string>;strict:boolean;
 withheld:string[];banded:string[];removed:string[];identifiers:number;issuer:HandleIssuer|null};
const DROP:unique symbol=Symbol('removed');
const NO_TYPE_NAMES:ReadonlySet<string>=Object.freeze(new Set<string>());
const NUMERIC=/^-?\d+(?:\.\d+)?$/;
const fieldMap=(fields:readonly ToolField[])=>new Map(fields.map(field=>[field.name,field]));
/** A walk path as a field path: list positions dropped (`[0].leaveTypeId` is `leaveTypeId`). */
const fieldPath=(path:string)=>path.replace(/\[\d+\]/g,'').replace(/^\./,'');
const isScalar=(value:unknown):value is Scalar=>typeof value==='string'||typeof value==='boolean'||(typeof value==='number'&&Number.isFinite(value));
const removed=(path:string,walk:Walk):typeof DROP=>{walk.removed.push(path);return DROP;};
const screen=(text:string,walk:Walk)=>{const result=screenIdentifiers(text);walk.identifiers+=result.count;return result.text;};
/** A scalar the planner may not read: a text placeholder (a boolean says nothing about anyone and is kept, as in the chat). */
const withhold=(value:Scalar,path:string,walk:Walk):Scalar=>{
 if(typeof value==='boolean')return value;
 walk.withheld.push(path);return walk.ledger.text(String(value),walk.tool,path);
};
/** The chat's rule (the harness's disclosure module, `rest`) for a value the type-name screen let through, or a field with none. */
function rest(field:ToolField,value:Scalar,path:string,walk:Walk):Scalar{
 if(field.type==='name'&&walk.strict)return withhold(value,path,walk);
 if(field.disclosure==='minimum'&&(walk.others||field.type==='name'))return withhold(value,path,walk);
 return typeof value==='string'?screen(value,walk):value;
}
/** One exact scalar of `field`, by the chat's rules. */
function scalar(field:ToolField,value:Scalar,path:string,walk:Walk):Scalar|typeof DROP{
 if(field.disclosure==='bands'){
  const number=typeof value==='number'?value:typeof value==='string'&&NUMERIC.test(value.trim())?Number(value):Number.NaN;
  if(!Number.isFinite(number))return removed(path,walk);
  walk.banded.push(path);return walk.ledger.figure(number,walk.tool,path)+' ('+bandOf(number)+')';
 }
 if(field.screen==='sensitive_label'&&typeof value!=='boolean'
  &&!(typeof value==='string'&&(value.trim()===''||walk.released.has(typeNameKey(value))))){
  walk.withheld.push(path);return walk.ledger.typeName(String(value),walk.tool,path);
 }
 return rest(field,value,path,walk);
}
function leaf(field:ToolField,value:unknown,path:string,walk:Walk):unknown{
 if(value===null||value===undefined)return null;
 if(value instanceof HeldValue){
  // A marked record id: the issuer's handle for it, when the caller gave an issuer and it declares the path.
  if(value.reason==='record_id'&&walk.issuer){
   const exact=revealHeld(value);
   const handle=typeof exact==='string'?walk.issuer(walk.tool,fieldPath(path),heldKind(value),exact):null;
   return typeof handle==='string'?handle:value;
  }
  // Only a figure, a personal fact and a type's name are disclosed; anything else held stays held.
  if(value.reason!=='bands'&&value.reason!=='minimum'&&value.reason!=='sensitive_label')return value;
  return scalar(field,revealHeld(value),path,walk);
 }
 if(field.disclosure==='never'||!isScalar(value))return removed(path,walk);
 return scalar(field,value,path,walk);
}
function member(field:ToolField,value:unknown,path:string,walk:Walk):unknown{
 if(value===null||value===undefined)return null;
 // A `never` field is removed, except a record id the kernel held from a field with a handle marker.
 if(field.disclosure==='never')return field.handle!==undefined&&value instanceof HeldValue&&value.reason==='record_id'?leaf(field,value,path,walk)
  :removed(path,walk);
 if(field.type==='list'){
  if(!Array.isArray(value))return removed(path,walk);
  const shape=field.of?fieldMap(field.of):null;
  return Object.freeze((value as readonly unknown[]).flatMap((item,index):readonly unknown[]=>{
   const at=path+'['+index+']',walked=shape?row(item,shape,at,walk):leaf(field,item,at,walk);
   return walked===DROP?[]:[walked];
  }));
 }
 if(field.type==='object')return field.of?row(value,fieldMap(field.of),path,walk):removed(path,walk);
 return leaf(field,value,path,walk);
}
/** A row against its declared fields; a declared list or object is walked against its own row shape, as in the chat. */
function row(value:unknown,fields:ReadonlyMap<string,ToolField>,path:string,walk:Walk):Readonly<Record<string,unknown>>|typeof DROP{
 if(typeof value!=='object'||value===null||Array.isArray(value)||value instanceof HeldValue)return removed(path,walk);
 const out:Record<string,unknown>={};
 for(const [key,child] of Object.entries(value)){
  const at=path?path+'.'+key:key,field=fields.get(key);
  if(!field){removed(at,walk);continue;}
  const walked=member(field,child,at,walk);
  if(walked!==DROP)out[key]=walked;
 }
 return Object.freeze(out);
}

/** Discloses one fixed-tool reply for a planner. `output` is the contract's declared output (the session's contract for
 * the reply's name); `policy` is S6b's (readReplyDisclosure), the closed policy when it is missing or malformed. A
 * refusal passes as the fixed tool gave it (codes; an owner's sentence held). Any other reply, or an ok reply with no
 * declared output, discloses nothing. `issuer` (the agent runner's only): held record ids of marked fields leave as
 * its handles; without it they stay held. */
export function discloseFixedReply(reply:FixedToolReply,output:ToolOutput|null|undefined,ledger:DisclosureLedger,policy:unknown,
 issuer:HandleIssuer|null=null):Readonly<{reply:DisclosedReply;applied:ReplyDisclosure}>{
 const given=turnDisclosureOf(policy);
 const walk:Walk={tool:'',ledger,others:true,released:NO_TYPE_NAMES,strict:true,withheld:[],banded:[],removed:[],identifiers:0,issuer};
 const done=(disclosed:DisclosedReply)=>Object.freeze({reply:Object.freeze(disclosed),applied:Object.freeze({withheld:Object.freeze(walk.withheld),
  banded:Object.freeze(walk.banded),removed:Object.freeze(walk.removed),identifiers:walk.identifiers,strict:given.strict,failed:given.failed})});
 if(!reply.ok)return done(reply);
 if(reply.tool!=='read'&&reply.tool!=='preview')return done({ok:false,tool:reply.tool,refusal:Object.freeze({kind:'unknown_tool'})});
 walk.tool=reply.name;
 if(!output||!Array.isArray(output.fields))return done({ok:true,tool:reply.tool,name:reply.name,output:null});
 walk.others=OTHER_PERSON_AUDIENCES.includes(output.audience);
 walk.strict=given.strict;
 walk.released=given.strict?NO_TYPE_NAMES:given.releasedTypeNames;
 const fields=fieldMap(output.fields),value=reply.output.value;
 let disclosed:unknown;
 if(output.shape==='list')disclosed=Array.isArray(value)
  ?Object.freeze((value as readonly unknown[]).flatMap((item,index):readonly unknown[]=>{const walked=row(item,fields,'['+index+']',walk);return walked===DROP?[]:[walked];}))
  :Object.freeze([]);
 else if(value===null||value===undefined)disclosed=null;
 else{const walked=row(value,fields,'',walk);disclosed=walked===DROP?null:walked;}
 return done({ok:true,tool:reply.tool,name:reply.name,output:disclosed});
}

/** One runner unit's disclosure: one ledger, and S6b's policy read at most once, at the first reply that needs it. */
export type ReplyDiscloser=Readonly<{ledger:DisclosureLedger;
 disclose(reply:FixedToolReply,output:ToolOutput|null|undefined,issuer?:HandleIssuer|null):Promise<DisclosedReply>}>;
export function replyDiscloser(ctx:SessionContext,scope:Readonly<{companyId:string;ledgerKey:string}>,reader:PolicyReader=readTurnDisclosure):ReplyDiscloser{
 const ledger=new DisclosureLedger(scope.ledgerKey);
 let policy:Promise<TurnDisclosure>|null=null;
 return Object.freeze({ledger,async disclose(reply:FixedToolReply,output:ToolOutput|null|undefined,issuer:HandleIssuer|null=null){
  if(!reply.ok)return discloseFixedReply(reply,output,ledger,TURN_DISCLOSURE_CLOSED).reply;
  policy??=readReplyDisclosure(ctx,scope.companyId,reader);
  try{return discloseFixedReply(reply,output,ledger,await policy,issuer).reply;}
  // A disclosure that fails sends nothing of the output.
  catch{return Object.freeze({ok:true as const,tool:reply.tool==='preview'?'preview' as const:'read' as const,name:'name' in reply&&typeof reply.name==='string'?reply.name:'',output:null});}
 }});
}

/** For the agent runner's subject check only (core/agent-run/runner.ts; runner review of 15 December 2026, blocker 1):
 * every string of a classified read or preview output at a field path `wanted` accepts, held values read too (a
 * record id is held, never shown). The path is the dotted field names, list items walked through. What this returns
 * is compared with the run's company in the database and never handed to a planner; the planner reads only
 * discloseFixedReply's output, where these values stay held or were never kept. */
export function outputStringsAt(output:unknown,wanted:(path:string)=>boolean):readonly Readonly<{path:string;value:string}>[]{
 const out:{path:string;value:string}[]=[];
 const visit=(node:unknown,path:string,depth:number)=>{
  if(depth>32)return;
  if(node instanceof HeldValue){visit(revealHeld(node),path,depth+1);return;}
  if(Array.isArray(node)){for(const item of node)visit(item,path,depth+1);return;}
  if(typeof node==='string'){if(path&&wanted(path))out.push({path,value:node});return;}
  if(typeof node==='object'&&node!==null&&Object.getPrototypeOf(node)===Object.prototype)
   for(const [key,child] of Object.entries(node))visit(child,path?path+'.'+key:key,depth+1);
 };
 visit(output,'',0);
 return Object.freeze(out);
}
