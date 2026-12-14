/** AI-native rebuild, slice S1 — applying a contract's output classes to what its owner returned.
 *
 * Fail closed, at every depth:
 *  - a field the contract does not declare is removed;
 *  - a `never` field is removed;
 *  - a value that is not what its field says (an object where a figure is declared, a list with no row shape holding
 *    objects) is removed;
 *  - a `full` field is kept as it is;
 *  - a `bands` or `minimum` field, and a label marked for the sensitive-label screen, is kept but SEALED in a HeldValue.
 *
 * Why sealed rather than converted: turning a figure into a range and a personal fact into a placeholder needs the
 * turn's ledger, so the person can be shown the real value again. That step is the harness's disclosure step and is
 * wired to contracts in a later slice (S4), together with the handles that stand in for record ids. Until then a held
 * value cannot leave by accident: it does not serialise (JSON, String, a template literal and util.inspect all show a
 * marker), and only revealHeld / revealInProduct in this module give the exact value back.
 *
 * Pure: no session, read or effect. */
import {DISCLOSURE_CLASSES,type SemanticField} from '../semantic-model/types';
import type {ClassifiedOutput,OutputRemoval,OutputRemovalReason,ToolOutput} from './types';

export type HeldReason='bands'|'minimum'|'sensitive_label';
type Scalar=string|number|boolean;
const EXACT=new WeakMap<HeldValue,Scalar>();

/** An exact value the product keeps and a provider may not read as it is. The value is not a property of this
 * object, so nothing that walks or prints the object can reach it. */
export class HeldValue{
 readonly reason:HeldReason;
 constructor(reason:HeldReason,value:Scalar){this.reason=reason;EXACT.set(this,value);Object.freeze(this);}
 toJSON():{held:HeldReason}{return {held:this.reason};}
 toString():string{return '[held:'+this.reason+']';}
}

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
const fieldMap=(fields:readonly SemanticField[])=>new Map(fields.map(field=>[field.name,field]));
const isRow=(value:unknown):value is Record<string,unknown>=>
 typeof value==='object'&&value!==null&&!Array.isArray(value)&&!(value instanceof Date)&&!(value instanceof HeldValue);
const isScalar=(value:unknown):value is Scalar=>
 typeof value==='string'||typeof value==='boolean'||(typeof value==='number'&&Number.isFinite(value));
function drop(walk:Walk,path:string,reason:OutputRemovalReason):typeof DROP{
 const key=reason+'|'+path;
 if(!walk.removed.has(key))walk.removed.set(key,Object.freeze({path,reason}));
 return DROP;
}
/** One kept scalar, by its field's class. */
function classify(field:SemanticField,value:Scalar,path:string,walk:Walk):Scalar|HeldValue{
 const reason:HeldReason|null=field.disclosure==='bands'||field.disclosure==='minimum'?field.disclosure:field.screen==='sensitive_label'?'sensitive_label':null;
 if(reason===null)return value;
 walk.held.add(path);
 return new HeldValue(reason,value);
}
function leaf(field:SemanticField,value:unknown,path:string,walk:Walk):unknown{
 // A declaration that reached here without a known class is treated as no declaration at all.
 if(!DISCLOSURE_CLASSES.includes(field.disclosure))return drop(walk,path,'undeclared');
 if(field.disclosure==='never')return drop(walk,path,'never');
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
function row(value:unknown,fields:ReadonlyMap<string,SemanticField>,path:string,walk:Walk):Readonly<Record<string,unknown>>|typeof DROP{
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
