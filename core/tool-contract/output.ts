/** AI-native rebuild, slice S1 — applying a contract's output classes to what its owner returned.
 *
 * Fail closed, at every depth:
 *  - a field the contract does not declare is removed;
 *  - a `never` field is removed;
 *  - a value that is not what its field says (an object where a figure is declared, a list with no row shape holding
 *    objects) is removed;
 *  - a `full` field is kept as it is ONLY when the value is what the field declares: a boolean for a boolean, one of
 *    the listed `values` for an enum, a whole number for an integer, and so on (asDeclared below). Anything else is
 *    sealed. An open field has no other guard, so a free string must not leave under an enum's name;
 *  - a `bands` or `minimum` field, and a label marked for the sensitive-label screen, is kept but SEALED in a HeldValue;
 *  - slice S7: a `never` record id whose field carries a handle marker (./types.ts ToolField) is kept SEALED as
 *    `record_id`, with the marker's kind, instead of dropped. Nothing else about it changes: it serialises only as
 *    `{held:'record_id'}`, and only the agent runner's handle issuer (core/tool-catalogue/disclose.ts) turns it into a
 *    per-run handle. Every unmarked `never` field is dropped as before.
 *
 * Why sealed rather than converted: turning a figure into a range and a personal fact into a placeholder needs the
 * turn's ledger, so the person can be shown the real value again. That step is the harness's disclosure step and is
 * wired to contracts in a later slice (S4), together with the handles that stand in for record ids. Until then a held
 * value cannot leave by accident: it does not serialise (JSON, String, a template literal and util.inspect all show a
 * marker), and only revealHeld / revealInProduct in this module give the exact value back.
 *
 * Pure: no session, read or effect. */
import {DISCLOSURE_CLASSES} from '../semantic-model/types';
import type {ClassifiedOutput,OutputRemoval,OutputRemovalReason,ToolField,ToolOutput} from './types';

export type HeldReason='bands'|'minimum'|'sensitive_label'
 /** A `full` field whose value is not what the field declares. */
 |'not_as_declared'
 /** The sentence an owner refused with (./contract.ts). It was written for the person, so it can name or quote
  * anything the person may see. */
 |'owner_sentence'
 /** A record id the product keeps (a change review's card, core/checkpoint): the runner draws the card with it, and
  * a model never reads it (the semantic model's rule for record ids). */
 |'record_id';
type Scalar=string|number|boolean;
const EXACT=new WeakMap<HeldValue,Scalar>();
/** The handle kind a held record id was marked with (slice S7). Kept beside the value, never on the object. */
const KIND=new WeakMap<HeldValue,string>();

/** An exact value the product keeps and a provider may not read as it is. The value is not a property of this
 * object, so nothing that walks or prints the object can reach it. `kind`: for a `record_id` from a field with a handle
 * marker, the marker's kind. */
export class HeldValue{
 readonly reason:HeldReason;
 constructor(reason:HeldReason,value:Scalar,kind?:string){
  this.reason=reason;EXACT.set(this,value);
  if(kind!==undefined)KIND.set(this,kind);
  Object.freeze(this);
 }
 toJSON():{held:HeldReason}{return {held:this.reason};}
 toString():string{return '[held:'+this.reason+']';}
}
/** The handle kind of a held record id from a marked field, or null. */
export function heldKind(held:HeldValue):string|null{return KIND.get(held)??null;}

/** The exact value of one held field. For the disclosure step and the product's own screens only. */
export function revealHeld(held:HeldValue):Scalar{
 const value=EXACT.get(held);
 if(value===undefined)throw new Error('Not a held value made by the tool contract.');
 return value;
}
/** A copy of a classified value with every held field exact again. For showing the person their own result inside
 * the product; never on a path that leaves it. */
export function revealInProduct(value:unknown):unknown{
 if(value instanceof HeldValue)return revealHeld(value);
 if(Array.isArray(value))return value.map(item=>revealInProduct(item));
 if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,child])=>[key,revealInProduct(child)]));
 return value;
}

const DROP:unique symbol=Symbol('removed');
type Walk={removed:Map<string,OutputRemoval>;held:Set<string>};
const fieldMap=(fields:readonly ToolField[])=>new Map(fields.map(field=>[field.name,field]));
const isRow=(value:unknown):value is Record<string,unknown>=>
 typeof value==='object'&&value!==null&&!Array.isArray(value)&&!(value instanceof Date)&&!(value instanceof HeldValue);
const isScalar=(value:unknown):value is Scalar=>
 typeof value==='string'||typeof value==='boolean'||(typeof value==='number'&&Number.isFinite(value));
function drop(walk:Walk,path:string,reason:OutputRemovalReason):typeof DROP{
 const key=reason+'|'+path;
 if(!walk.removed.has(key))walk.removed.set(key,Object.freeze({path,reason}));
 return DROP;
}
const ISO_DATE=/^\d{4}-\d{2}-\d{2}$/,ISO_MOMENT=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/,CLOCK=/^\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/;
const listed=(field:ToolField,value:Scalar)=>typeof value==='string'&&Array.isArray(field.values)&&(field.values as readonly unknown[]).includes(value);
/** Whether a value is what its field declares. Only an open (`full`) field is asked: every other kept value is
 * sealed whatever it is. */
function asDeclared(field:ToolField,value:Scalar):boolean{
 switch(field.type){
  case 'boolean':return typeof value==='boolean';
  case 'enum':return listed(field,value);
  // A list with no row shape says what its items are only through `values`; without them no item is open.
  case 'list':return listed(field,value);
  case 'integer':return typeof value==='number'&&Number.isInteger(value);
  case 'number':return typeof value==='number';
  case 'date':return typeof value==='string'&&ISO_DATE.test(value);
  case 'datetime':return typeof value==='string'&&ISO_MOMENT.test(value)&&!Number.isNaN(Date.parse(value));
  case 'time':return typeof value==='string'&&CLOCK.test(value);
  case 'code':case 'label':case 'name':case 'period':case 'published_text':return typeof value==='string';
  // A record id, free text and an object are never open scalars.
  default:return false;
 }
}
/** One kept scalar, by its field's class. */
function classify(field:ToolField,value:Scalar,path:string,walk:Walk):Scalar|HeldValue{
 const reason:HeldReason|null=field.disclosure==='bands'||field.disclosure==='minimum'?field.disclosure:field.screen==='sensitive_label'?'sensitive_label'
  :asDeclared(field,value)?null:'not_as_declared';
 if(reason===null)return value;
 walk.held.add(path);
 return new HeldValue(reason,value);
}
function leaf(field:ToolField,value:unknown,path:string,walk:Walk):unknown{
 // A declaration that reached here without a known class is treated as no declaration at all.
 if(!DISCLOSURE_CLASSES.includes(field.disclosure))return drop(walk,path,'undeclared');
 if(field.disclosure==='never'){
  // A marked record id (./contract.ts admits the marker only on an `id` classed `never`): held with its kind, never
  // plain. Anything else under the marker, and every unmarked `never` field, is dropped.
  if(typeof field.handle==='string'&&field.type==='id'&&typeof value==='string'){
   walk.held.add(path);
   return new HeldValue('record_id',value,field.handle);
  }
  return drop(walk,path,'never');
 }
 if(value===null)return null;
 if(field.type==='list'){
  if(!Array.isArray(value))return drop(walk,path,'unreadable');
  const items=value as readonly unknown[];
  if(field.of){
   const shape=fieldMap(field.of);
   return Object.freeze(items.flatMap((item):readonly unknown[]=>{const walked=row(item,shape,path,walk);return walked===DROP?[]:[walked];}));
  }
  // A list with no row shape may hold plain values only: an object in it has no classes for its own fields.
  return Object.freeze(items.flatMap((item):readonly unknown[]=>{
   if(item===null)return [null];
   if(!isScalar(item)){drop(walk,path,'undeclared');return [];}
   return [classify(field,item,path,walk)];
  }));
 }
 if(field.type==='object')return field.of?row(value,fieldMap(field.of),path,walk):drop(walk,path,'undeclared');
 if(value instanceof Date){
  if(field.type!=='datetime'||Number.isNaN(value.getTime()))return drop(walk,path,'unreadable');
  return classify(field,value.toISOString(),path,walk);
 }
 if(!isScalar(value))return drop(walk,path,'unreadable');
 return classify(field,value,path,walk);
}
function row(value:unknown,fields:ReadonlyMap<string,ToolField>,path:string,walk:Walk):Readonly<Record<string,unknown>>|typeof DROP{
 if(!isRow(value))return drop(walk,path,'unreadable');
 const out:Record<string,unknown>={};
 for(const key of Object.keys(value)){
  const child=value[key];
  if(child===undefined)continue;
  const at=path?path+'.'+key:key,field=fields.get(key);
  if(!field){drop(walk,at,'undeclared');continue;}
  const walked=leaf(field,child,at,walk);
  if(walked!==DROP)out[key]=walked;
 }
 return Object.freeze(out);
}

/** Applies `output`'s classes to `raw`, the owner's result. Nothing here reads or decides access: the owner already
 * returned only what the caller may see; this decides what of it may go further. */
export function applyOutputClasses(output:ToolOutput,raw:unknown):ClassifiedOutput{
 const walk:Walk={removed:new Map(),held:new Set()},fields=fieldMap(output.fields);
 let value:unknown;
 if(output.shape==='list'){
  if(raw===null||raw===undefined)value=Object.freeze([]);
  else if(!Array.isArray(raw)){drop(walk,'','unreadable');value=Object.freeze([]);}
  else value=Object.freeze((raw as readonly unknown[]).flatMap((item):readonly unknown[]=>{const walked=row(item,fields,'',walk);return walked===DROP?[]:[walked];}));
 }else if(raw===null||raw===undefined)value=null;
 else{const walked=row(raw,fields,'',walk);value=walked===DROP?null:walked;}
 return Object.freeze({value,removed:Object.freeze([...walk.removed.values()]),held:Object.freeze([...walk.held].sort())});
}
