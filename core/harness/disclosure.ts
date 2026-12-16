/** ADR-0170 §2 principle 4 — tool output is disclosed under the semantic model before the model sees it.
 *
 * For a read, the entity's declared fields decide each key (core/semantic-model/entities.ts):
 *  - never:   removed. An identifier the model must hand back (an `id` field, or a list of record ids) is
 *             replaced by an opaque per-turn handle (`ref-1`) that the runner resolves on the way back in;
 *  - bands:   every figure becomes a placeholder (`{{F1}}`) plus the band it falls in; the exact figure stays
 *             in the turn's ledger and is restored only for a caller who may see it (./restore.ts);
 *  - minimum: kept for the caller's own records and an administrator's configuration. About another person (an
 *             entity whose audience is another person) and for every `name` field, the value becomes a text
 *             placeholder (`{{T1}}`) kept in the ledger and restored locally like a figure. Review M15: the name of
 *             a person an HR administrator administers (the binding's namesInScope, every employment of the row)
 *             is kept, so "does Siti have pending leave" can be answered; their other minimum fields still leave
 *             as placeholders, and nobody outside that scope is named. S6a (ADR-0169 addendum, 14 December 2026): a
 *             withheld value that is a name the person typed this turn keeps the placeholder that name already has;
 *  - full:    kept.
 * S6b (spec v33, ADR-0169 addendum of 14 December 2026): a field marked `screen` may carry a leave type, claim type,
 * claim item or pay item name. It sends only a name this turn's marks release (TurnDisclosure, read once at the turn's
 * start from each type's `ai_sensitive` mark, core/ai-sensitivity.ts): a name shown by no type marked sensitive. Any
 * other value, a name the marks do not know included, becomes a text placeholder whatever its class, the same
 * placeholder for that name throughout the turn, so the model can still count and group by it. No word list is
 * consulted. On a strict turn (the chat's company, or a strict company the caller administers, sends no names) no type
 * name is released and every `name` field becomes a placeholder, in the administered scope or not; names in the
 * person's own words already are (S6a). While any company of the tenant is strict, the turn's policy releases no type
 * name either (./turn-disclosure.ts; S6b follow-up of 15 December 2026). A type name's placeholder the model hands back
 * in a tool call goes back to the name only in an input the tool declares as a type name (toolArguments). Undeclared keys are removed (fail closed), at any depth, unless they are spec
 * envelope keys or containers, whose children are judged in turn; every removal is listed for the trace. Context tools
 * have no entity: their product vocabulary passes, except the paths the semantic model lists as type names
 * (CONTEXT_TYPE_NAME_PATHS), which are screened like a `screen` field. In every case a string that is an internal
 * record id becomes a handle, and every string that reaches the model is screened for identifiers (./reply-checks.ts
 * screenIdentifiers), counted for the trace and never recorded. Pure apart from the ledger it writes. */
import {terasEntity} from '../semantic-model/generate';
import {CONTEXT_TYPE_NAME_PATHS} from '../semantic-model/entities-setup';
import {OTHER_PERSON_AUDIENCES,type DisclosureClass,type EntityId,type SemanticField} from '../semantic-model/types';
import {screenIdentifiers} from './reply-checks';
import {HARNESS_SPEC} from './spec';
import {typedNameKey} from './typed-names';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TEXT_PLACEHOLDER=new RegExp(HARNESS_SPEC.disclosure.textPlaceholder.replace(/[{}]/g,'\\$&').replace('#','\\d+'),'g');
/** S6b: the form a type's name is compared in: compatibility characters folded, spacing collapsed, letter case ignored. */
export function typeNameKey(value:string):string{return value.normalize('NFKC').replace(/\s+/gu,' ').trim().toLowerCase();}

/** S6b: what one turn may send of type names and of people's names. Read once at the turn's start (./turn-disclosure.ts)
 * and given to every disclosure of that turn. */
export type TurnDisclosure=Readonly<{
 /** typeNameKey of each name a field screened as a type name may send: a name that no type marked sensitive shows.
  * Empty while any company of the tenant is strict. */
 releasedTypeNames:ReadonlySet<string>;
 /** The turn sends no names: every name field and every type name leaves as a placeholder. */
 strict:boolean;
 /** The read failed or returned more than it may: no type name is released on its word. */
 failed:boolean}>;
/** Fail closed: no type name is released and the turn is strict. A disclosure given no policy uses this. */
export const TURN_DISCLOSURE_CLOSED:TurnDisclosure=Object.freeze({releasedTypeNames:Object.freeze(new Set<string>()),strict:true,failed:true});
/** The names a read releases: a name shown by a type marked sensitive is never released, in any letter case or spacing. */
export function releasedTypeNamesFrom(rows:Iterable<Readonly<{name:string;sensitive:boolean}>>):ReadonlySet<string>{
 const open=new Set<string>(),held=new Set<string>();
 for(const row of rows){if(typeof row?.name!=='string')continue;const key=typeNameKey(row.name);if(key)(row.sensitive===false?open:held).add(key);}
 for(const key of held)open.delete(key);
 return open;
}
/** A turn's policy as a provider gave it; the closed policy when it is missing or not well formed. */
export function turnDisclosureOf(value:unknown):TurnDisclosure{
 const row=value as Partial<TurnDisclosure>|null|undefined;
 return row&&row.releasedTypeNames instanceof Set&&typeof row.strict==='boolean'&&typeof row.failed==='boolean'?row as TurnDisclosure:TURN_DISCLOSURE_CLOSED;
}

export type LedgerFigure=Readonly<{value:number;tool:string;path:string;callerKey:string}>;
export type LedgerHandle=Readonly<{value:string;tool:string;path:string;callerKey:string}>;
export type LedgerText=Readonly<{value:string;tool:string;path:string;callerKey:string}>;
/** The turn's local record of what was withheld from the model. Never serialised to the provider. */
export class DisclosureLedger{
 readonly figures=new Map<string,LedgerFigure>();
 readonly handles=new Map<string,LedgerHandle>();
 readonly texts=new Map<string,LedgerText>();
 private readonly byValue=new Map<string,string>();
 private readonly byText=new Map<string,string>();
 /** S6a: names the person typed this turn (./typed-names.ts), by typedNameKey, each with its placeholder. */
 private readonly byName=new Map<string,string>();
 /** S6b: type names withheld this turn, by typeNameKey, each with its placeholder. */
 private readonly byTypeName=new Map<string,string>();
 /** S6b review: the placeholders `typeName` issued, which a tool call's arguments may hand back. */
 private readonly typeNamePlaceholders=new Set<string>();
 constructor(readonly callerKey:string){}
 figure(value:number,tool:string,path:string):string{
  const key=HARNESS_SPEC.disclosure.placeholder.replace('#',String(this.figures.size+1));
  this.figures.set(key,Object.freeze({value,tool,path,callerKey:this.callerKey}));return key;
 }
 handle(value:string,tool:string,path:string):string{
  const known=this.byValue.get(value);if(known)return known;
  const key=HARNESS_SPEC.disclosure.handle.replace('#',String(this.handles.size+1));
  this.handles.set(key,Object.freeze({value,tool,path,callerKey:this.callerKey}));this.byValue.set(value,key);return key;
 }
 /** A withheld name, date or label. The same value from the same tool gets the same placeholder in a turn. S6a: a
  * value that is a name the person typed this turn keeps that name's placeholder, whichever tool returned it. */
 text(value:string,tool:string,path:string):string{
  const typed=this.byName.size?this.byName.get(typedNameKey(value)):undefined;if(typed)return typed;
  const known=this.byText.get(tool+'\n'+value);if(known)return known;
  const key=HARNESS_SPEC.disclosure.textPlaceholder.replace('#',String(this.texts.size+1));
  this.texts.set(key,Object.freeze({value,tool,path,callerKey:this.callerKey}));this.byText.set(tool+'\n'+value,key);return key;
 }
 /** S6a: a name in the person's own words. One name, whatever its letter case, spacing or invisible characters
  * (typedNameKey), has one placeholder for the turn; its source is the spec's typedNames.source, never a tool, and the
  * value kept is the words as first typed, in the form they were sent in. */
 typedName(value:string,part:string):string{
  const name=typedNameKey(value),known=this.byName.get(name);if(known)return known;
  const key=this.text(value,HARNESS_SPEC.typedNames.source,part);this.byName.set(name,key);return key;
 }
 /** S6b: a type's name the turn may not send. One name (typeNameKey: letter case, spacing and compatibility characters
  * aside) has one placeholder for the whole turn, whichever tool or field returned it, so the model can count and group
  * records by it. The value kept is the name as first returned, restored for the caller like any text placeholder. */
 typeName(value:string,tool:string,path:string):string{
  const key=typeNameKey(value),known=this.byTypeName.get(key);if(known)return known;
  const placeholder=this.text(value,tool,path);this.byTypeName.set(key,placeholder);this.typeNamePlaceholders.add(placeholder);return placeholder;
 }
 /** S6a: typed-name placeholders in a tool call's arguments, back to the words the person typed. Any other placeholder,
  * a type name's included, or one this turn never issued, is left as it is. */
 typedText(text:string):string{
  return text.replace(TEXT_PLACEHOLDER,key=>{const row=this.texts.get(key);return row&&row.tool===HARNESS_SPEC.typedNames.source?row.value:key;});
 }
 /** S6b review, narrowed by its follow-up (15 December 2026): in an input that names a type, a type name's placeholder
  * also goes back to the name a tool returned this turn, so a follow-up read (explain_leave_entitlement for a marked
  * leave type) finds the type; its owner runs as the caller, who already saw it. A person's placeholder a tool issued, or
  * one this turn never issued, is left as it is. */
 typeNameText(text:string):string{
  return text.replace(TEXT_PLACEHOLDER,key=>{const row=this.texts.get(key);
   return row&&(row.tool===HARNESS_SPEC.typedNames.source||this.typeNamePlaceholders.has(key))?row.value:key;});
 }
 /** The arguments a tool's owner receives for the model's `input`: typed-name placeholders go back to the person's words
  * everywhere (typedText); a type name's placeholder goes back to the name only at `typeNamePaths`, the dotted paths of
  * the inputs the tool declares as type names (core/harness/tools.ts ToolBinding.typeNameInputs), and stays a
  * placeholder anywhere else. Text an owner selects by (a handbook topic, a guidance query) therefore never ties its
  * answer to a name the model may not read, on any turn. The input is copied, never changed. */
 toolArguments(input:unknown,typeNamePaths:readonly string[]):unknown{
  const declared=new Set(typeNamePaths);
  const walk=(value:unknown,path:string):unknown=>{
   if(typeof value==='string')return declared.has(path)?this.typeNameText(value):this.typedText(value);
   if(Array.isArray(value))return value.map(item=>walk(item,path+'[]'));
   if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,child])=>[key,walk(child,path?path+'.'+key:key)]));
   return value;
  };
  return walk(input,'');
 }
 resolveHandle(key:string):string|null{return this.handles.get(key)?.value??null;}
}

export type DisclosureApplied=Readonly<{tool:string;entity:EntityId|null;removed:readonly string[];banded:readonly string[];handles:number;undeclared:readonly string[];
 /** Paths whose value left as a text placeholder (another person's minimum field, a name, a type name not released). */
 withheld:readonly string[];
 /** Identifiers removed from strings by the screen; counts and kinds only. */
 identifiers:number;identifierKinds:readonly string[]}>;

const EDGES:readonly number[]=HARNESS_SPEC.disclosure.bandEdges;
/** "between 10 and 20", "below 0", "at least 100000". Lower edge inclusive. */
export function bandOf(value:number):string{
 if(value<EDGES[0])return 'below '+EDGES[0];
 for(let index=EDGES.length-1;index>=0;index--)if(value>=EDGES[index])return index===EDGES.length-1?'at least '+EDGES[index]:'between '+EDGES[index]+' and '+EDGES[index+1];
 return 'below '+EDGES[0];
}
const ENVELOPE:ReadonlySet<string>=new Set<string>(HARNESS_SPEC.disclosure.envelopeKeys);
const fieldMap=(fields:readonly SemanticField[])=>new Map(fields.map(field=>[field.name,field]));
const REMOVED=Symbol('removed');
const NO_TYPE_NAMES:ReadonlySet<string>=Object.freeze(new Set<string>());

type Walk={tool:string;ledger:DisclosureLedger;removed:string[];banded:string[];undeclared:string[];withheld:string[];handles:number;identifiers:number;identifierKinds:string[];
 /** The entity is about another person: its minimum fields are withheld. */
 others:boolean;
 /** Review M15: employments whose person the caller administers; a row naming only these keeps its name. */
 namesInScope:ReadonlySet<string>;
 /** S6b: the turn's type names that may be sent (typeNameKey; none on a strict turn), and whether it sends no names. */
 released:ReadonlySet<string>;strict:boolean};
/** True when every employment a row carries is in the caller's administered scope (and it carries one). */
function rowInScope(row:Record<string,unknown>,walk:Walk):boolean{
 if(!walk.namesInScope.size)return false;
 const ids=[...(typeof row.employmentId==='string'?[row.employmentId]:[]),...(Array.isArray(row.employmentIds)?row.employmentIds:[])];
 return ids.length>0&&ids.every(id=>typeof id==='string'&&walk.namesInScope.has(id));
}
const screen=(text:string,walk:Walk)=>{const result=screenIdentifiers(text);if(result.count){walk.identifiers+=result.count;
 for(const kind of result.kinds)if(!walk.identifierKinds.includes(kind))walk.identifierKinds.push(kind);}return result.text;};
/** Strings that are record ids become handles wherever they appear; every other string is screened for identifiers. */
function sweep(value:unknown,path:string,walk:Walk):unknown{
 if(typeof value==='string'){if(UUID.test(value)){walk.handles++;return walk.ledger.handle(value,walk.tool,path);}return screen(value,walk);}
 if(Array.isArray(value))return value.map((item,index)=>sweep(item,path+'['+index+']',walk));
 if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,child])=>[key,sweep(child,path+'.'+key,walk)]));
 return value;
}
/** A scalar the model may not read becomes a text placeholder; lists and objects are withheld leaf by leaf. */
function withhold(value:unknown,path:string,walk:Walk):unknown{
 if(value===null||value===undefined||typeof value==='boolean')return value;
 if(Array.isArray(value))return value.map((item,index)=>withhold(item,path+'['+index+']',walk));
 if(typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,child])=>[key,withhold(child,path+'.'+key,walk)]));
 walk.withheld.push(path);return walk.ledger.text(String(value),walk.tool,path);
}
/** S6b: a type's name the turn may not send becomes the turn's one placeholder for that name. */
const holdTypeName=(value:string,path:string,walk:Walk)=>{walk.withheld.push(path);return walk.ledger.typeName(value,walk.tool,path);};
/** S6b: a value of a field screened as a type name. A name the turn's marks release, and a blank or missing value, goes on
 * to the field's class (`rest`); any other string, number or leaf of a list or object is held. */
function typeNames(value:unknown,path:string,walk:Walk,rest:(item:unknown,at:string)=>unknown):unknown{
 if(value===null||value===undefined||typeof value==='boolean')return rest(value,path);
 if(typeof value==='string')return value.trim()===''||walk.released.has(typeNameKey(value))?rest(value,path):holdTypeName(value,path,walk);
 if(Array.isArray(value))return value.map((item,index)=>typeNames(item,path+'['+index+']',walk,rest));
 if(typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,child])=>[key,typeNames(child,path+'.'+key,walk,rest)]));
 return holdTypeName(String(value),path,walk);
}
/** S6b review: a context tool's output. Identifiers are swept as for any context tool, and each path the semantic model
 * lists as a type name for this tool (CONTEXT_TYPE_NAME_PATHS, `[]` for any list index) is screened as a type name. */
function sweepContext(value:unknown,path:string,walk:Walk,screened:ReadonlySet<string>):unknown{
 if(screened.has(path.replace(/\[\d+\]/g,'[]').replace(/^\./,'')))return typeNames(value,path,walk,(item,at)=>sweep(item,at,walk));
 if(Array.isArray(value))return value.map((item,index)=>sweepContext(item,path+'['+index+']',walk,screened));
 if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,child])=>[key,sweepContext(child,path+'.'+key,walk,screened)]));
 return sweep(value,path,walk);
}
/** Applies one class to a whole value (a declared leaf, or a declared list/object without its own row shape). */
function apply(disclosure:DisclosureClass,field:SemanticField,value:unknown,path:string,walk:Walk,inScope=false):{keep:boolean;value?:unknown}{
 if(disclosure==='never'){
  const ids=typeof value==='string'?UUID.test(value):Array.isArray(value)&&value.length>0&&value.every(item=>typeof item==='string'&&UUID.test(item));
  if(ids&&(field.type==='id'||field.type==='list')){walk.handles+=Array.isArray(value)?value.length:1;
   return{keep:true,value:Array.isArray(value)?value.map((item,index)=>walk.ledger.handle(item as string,walk.tool,path+'['+index+']')):walk.ledger.handle(value as string,walk.tool,path)};}
  walk.removed.push(path);return{keep:false};
 }
 if(disclosure==='bands'){
  const band=(item:unknown,at:string):unknown=>{
   if(typeof item==='number'&&Number.isFinite(item)){walk.banded.push(at);return walk.ledger.figure(item,walk.tool,at)+' ('+bandOf(item)+')';}
   if(typeof item==='string'&&/^-?\d+(?:\.\d+)?$/.test(item.trim())){walk.banded.push(at);const number=Number(item);return walk.ledger.figure(number,walk.tool,at)+' ('+bandOf(number)+')';}
   if(Array.isArray(item))return item.map((child,index)=>band(child,at+'['+index+']'));
   if(item&&typeof item==='object')return Object.fromEntries(Object.entries(item).map(([key,child])=>[key,band(child,at+'.'+key)]));
   return item;
  };
  return{keep:true,value:band(value,path)};
 }
 const rest=(item:unknown,at:string):unknown=>{
  // S6b: a strict turn sends no name at all, whoever it names.
  if(field.type==='name'&&walk.strict)return withhold(item,at,walk);
  if(disclosure==='minimum'&&field.type==='name'&&inScope&&typeof item==='string')return screen(item,walk);
  if(disclosure==='minimum'&&(walk.others||field.type==='name'))return withhold(item,at,walk);
  return sweep(item,at,walk);
 };
 // S6b: a type's name leaves only when the turn's marks release it; then its class decides as for any other value.
 return{keep:true,value:field.screen==='sensitive_label'?typeNames(value,path,walk,rest):rest(value,path)};
}
/** Judges an object (or a list of them) against declared fields. A scalar reached through an undeclared container
 * is undeclared and removed. */
function walkObject(value:unknown,fields:ReadonlyMap<string,SemanticField>,path:string,walk:Walk):unknown{
 if(Array.isArray(value))return value.map((item,index)=>walkObject(item,fields,path+'['+index+']',walk)).filter(item=>item!==REMOVED);
 if(value===null||value===undefined)return value;
 if(typeof value!=='object'){walk.undeclared.push(path);return REMOVED;}
 const out:Record<string,unknown>={},inScope=rowInScope(value as Record<string,unknown>,walk);
 for(const [key,child] of Object.entries(value)){
  const at=path?path+'.'+key:key,field=fields.get(key);
  if(field){
   // A declared list or object with its own row shape is walked against that shape; the parent's class
   // still governs when it is `never` (a never parent hides its children too).
   if(field.of&&field.disclosure!=='never'){const walked=walkObject(child,fieldMap(field.of),at,walk);if(walked!==REMOVED)out[key]=walked;continue;}
   const result=apply(field.disclosure,field,child,at,walk,inScope);if(result.keep)out[key]=result.value;continue;
  }
  if(ENVELOPE.has(key)){out[key]=sweep(child,at,walk);continue;}
  // An undeclared container (employments, balances, rows, employee) is judged by its children.
  if(child&&typeof child==='object'){out[key]=walkObject(child,fields,at,walk);continue;}
  walk.undeclared.push(at);
 }
 return out;
}
/** Discloses one tool result. `entity` null means a context tool: identifiers swept, vocabulary kept, its listed type-name
 * paths screened. S6b: `disclosure` is the turn's policy (./turn-disclosure.ts); without one, no type name is released
 * and the turn counts as strict. A strict turn releases no type name either. */
export function discloseToolOutput(tool:string,entity:EntityId|null,output:unknown,ledger:DisclosureLedger,
 options:Readonly<{namesInScope?:ReadonlySet<string>;disclosure?:TurnDisclosure}>={}):Readonly<{value:unknown;applied:DisclosureApplied}>{
 const declared=entity===null?null:terasEntity(entity),policy=turnDisclosureOf(options.disclosure);
 const walk:Walk={tool,ledger,removed:[],banded:[],undeclared:[],withheld:[],handles:0,identifiers:0,identifierKinds:[],others:declared!==null&&OTHER_PERSON_AUDIENCES.includes(declared.audience),
  namesInScope:options.namesInScope??new Set(),released:policy.strict?NO_TYPE_NAMES:policy.releasedTypeNames,strict:policy.strict};
 const walked=declared===null?sweepContext(output,'',walk,new Set(CONTEXT_TYPE_NAME_PATHS[tool]??[])):walkObject(output,fieldMap(declared.fields),'',walk);
 const value=walked===REMOVED?null:walked;
 return Object.freeze({value,applied:Object.freeze({tool,entity,removed:Object.freeze(walk.removed),banded:Object.freeze(walk.banded),handles:walk.handles,undeclared:Object.freeze(walk.undeclared),
  withheld:Object.freeze(walk.withheld),identifiers:walk.identifiers,identifierKinds:Object.freeze(walk.identifierKinds)})});
}
