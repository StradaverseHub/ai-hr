/** AI-native rebuild, slice S1 — the registry of tool contracts.
 *
 * Contracts live with the pack that owns the functions (packs/<pack>/tools.ts) and are registered when that file
 * loads, the same static wiring as registerPack (packs/registry.ts) and registerPayrollInputContributor
 * (packs/contracts.ts). packs/register-tools.ts imports every pack's tools file. The kernel never imports a pack: it
 * only holds what packs hand it.
 *
 * Rules checked at registration, so a wrong set never becomes visible to a reader:
 *  - every entry was made by defineTool and belongs to the registering pack;
 *  - names are unique, within the pack and across packs;
 *  - a change that says it is undone "with" other contracts names changes registered in the same call;
 *  - every internal mark carries a reason and lists its exports by name. A suffix or any other pattern is refused.
 *
 * Registering a pack again replaces its earlier registration (a module evaluated twice under hot reload), like
 * registerPack. No session, read or effect. */
import {isToolContract} from './contract';
import type {ToolContract,ToolInternalRule} from './types';

export class ToolRegistryError extends Error{
 readonly pack:string;
 constructor(pack:string,problem:string){super('Tool registry, pack '+pack+': '+problem);this.name='ToolRegistryError';this.pack=pack;}
}
export type PackTools=Readonly<{pack:string;contracts:readonly ToolContract[];
 /** Facade functions of this pack that are not tools, with the reason (./coverage.ts). */
 internal:readonly ToolInternalRule[]}>;

const PACK=/^[a-z][a-z0-9-]*$/;
const REGISTERED=new Map<string,PackTools>();
const text=(value:unknown):value is string=>typeof value==='string'&&value.trim().length>0;

export function registerPackTools(registration:PackTools):void{
 const pack=typeof registration?.pack==='string'?registration.pack:'(unnamed)';
 const fail=(problem:string):never=>{throw new ToolRegistryError(pack,problem);};
 if(!PACK.test(pack))return fail('the pack id is not a module pack id');
 const contracts:readonly unknown[]=Array.isArray(registration.contracts)?registration.contracts:fail('contracts must be a list');
 const mine:ToolContract[]=[];
 const names=new Set<string>();
 for(const contract of contracts){
  if(!isToolContract(contract))return fail('an entry is not a contract made by defineTool');
  if(contract.pack!==pack)return fail(contract.name+' belongs to pack '+contract.pack);
  if(names.has(contract.name))return fail(contract.name+' is declared twice');
  names.add(contract.name);
  for(const [other,held] of REGISTERED)if(other!==pack&&held.contracts.some(existing=>existing.name===contract.name))return fail(contract.name+' is already registered by pack '+other);
  mine.push(contract);
 }
 for(const contract of mine){
  const undo=contract.facts?.undo;
  const undoneWith:readonly string[]=undo!==undefined&&undo.possible===true?undo.with??[]:[];
  for(const name of undoneWith){
   const target=mine.find(candidate=>candidate.name===name);
   if(!target)return fail(contract.name+' says it is undone with '+name+', which this pack does not register');
   if(target.effect!=='change')return fail(contract.name+' says it is undone with '+name+', which is not a change');
  }
 }
 const internal:readonly unknown[]=Array.isArray(registration.internal)?registration.internal:fail('internal must be a list');
 const marks:ToolInternalRule[]=[];
 for(const rule of internal){
  const mark=rule as Partial<{reason:unknown;names:unknown}>|null;
  if(!mark||typeof mark!=='object'||!text(mark.reason))return fail('an internal mark has no reason');
  if(Object.keys(mark).some(key=>key!=='reason'&&key!=='names'))return fail('an internal mark lists exports by name and nothing else: a suffix or pattern is not accepted');
  const names:unknown=mark.names;
  if(!Array.isArray(names)||!names.length||!names.every(text))return fail('an internal mark lists the exports it covers by name');
  marks.push(Object.freeze({reason:mark.reason,names:Object.freeze(names.slice() as string[])}));
 }
 REGISTERED.set(pack,Object.freeze({pack,contracts:Object.freeze(mine.slice().sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0)),internal:Object.freeze(marks)}));
}

/** One pack's registration, or undefined when the pack has registered no tools. */
export function packTools(pack:string):PackTools|undefined{return REGISTERED.get(pack);}
/** The ids of the packs that have registered tools, sorted. */
export function toolPacks():readonly string[]{return Object.freeze([...REGISTERED.keys()].sort());}
/** Every registered contract (or one pack's), by name. */
export function listTools(pack?:string):readonly ToolContract[]{
 const all=pack===undefined?[...REGISTERED.values()].flatMap(held=>held.contracts):REGISTERED.get(pack)?.contracts??[];
 return Object.freeze(all.slice().sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0));
}
export function toolByName(name:string):ToolContract|undefined{
 for(const held of REGISTERED.values()){const found=held.contracts.find(contract=>contract.name===name);if(found)return found;}
 return undefined;
}
