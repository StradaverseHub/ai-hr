/** AI-native rebuild, slice S2 — the catalogue a model searches, generated from the registered tool contracts
 * (docs/adr/2026-12-14-ai-native-rebuild.md, "The tool contract": a generator builds the catalogue).
 *
 * One entry per contract, every part derived from the contract and nothing written by hand:
 *  - name, pack, effect and the one-line purpose, as declared;
 *  - input: the JSON Schema of the contract's strict zod input, as the person's tools will hand it on. Where zod
 *    emits both a format (uuid, date) and the regular expression behind it, only the format is kept: the expression
 *    costs tokens and says nothing more to a reader, and the contract's own schema still checks every call exactly.
 *    A change's human inputs (slice S3a: a reason, a decision) are left out: a model never gives them, and run
 *    refuses an input that carries one;
 *  - output: every declared field by path (`credit.status`), with its disclosure class and, where it applies, the
 *    sensitive-label screen. A `never` field is listed, so a reader knows it exists and is never sent; the fields
 *    inside it are not;
 *  - checkpoint: the checkpoint facts of a change, as declared, with its revision and the human inputs the person
 *    gives on the card, in one fixed key order. Null for a read or a preview.
 *
 * Deterministic and stable in order: entries come sorted by name, object keys in the contract's declaration order,
 * and each entry is built once per contract (a contract is frozen). test/tool-catalogue/leave-catalogue.json pins
 * the Leave entries, so any contract change shows up in review.
 *
 * Pure: no session, read or effect. It reads the contract registry and imports no pack. */
import {z} from 'zod';
import type {DisclosureClass,SemanticField} from '../semantic-model/types';
import {isToolContract,listTools,type ToolContract,type ToolEffect,type ToolFacts,type ToolOutput} from '../tool-contract';

/** A change's checkpoint facts as the catalogue gives them: the declared facts, then the contract's revision and its
 * human inputs. */
export type CatalogueCheckpoint=Readonly<ToolFacts&{revision:number;humanInputs:readonly string[]}>;

/** The root of a contract's input schema: always a closed object. */
export type CatalogueInputSchema=Readonly<{type:'object';properties:Readonly<Record<string,unknown>>;required:readonly string[];additionalProperties:false}>;
export type CatalogueField=Readonly<{path:string;disclosure:DisclosureClass;screen?:'sensitive_label'}>;
export type CatalogueEntry=Readonly<{name:string;pack:string;effect:ToolEffect;purpose:string;input:CatalogueInputSchema;
 output:Readonly<{shape:ToolOutput['shape'];fields:readonly CatalogueField[]}>;
 /** The checkpoint facts of a change; null for a read or a preview. */
 checkpoint:CatalogueCheckpoint|null}>;

/** A contract whose input cannot be written as a closed JSON Schema object. A build failure, never a run-time path:
 * the catalogue snapshot test builds every registered contract. */
export class ToolCatalogueError extends Error{
 readonly tool:string;
 constructor(tool:string,problem:string){super('Tool catalogue, '+tool+': '+problem);this.name='ToolCatalogueError';this.tool=tool;}
}

const isRecord=(value:unknown):value is Record<string,unknown>=>typeof value==='object'&&value!==null&&!Array.isArray(value);
function deepFreeze<T>(value:T):T{
 if(Array.isArray(value)||isRecord(value)){for(const child of Object.values(value))deepFreeze(child);Object.freeze(value);}
 return value;
}

/** One schema node with its format patterns dropped, walked by schema keyword so a property that happens to be named
 * `pattern` or `format` is never touched. */
function schemaNode(node:unknown):unknown{
 if(!isRecord(node))return node;
 const out:Record<string,unknown>={},formatted=typeof node.format==='string';
 for(const [key,value] of Object.entries(node)){
  if(key==='pattern'&&formatted)continue;
  if(key==='properties'&&isRecord(value))out[key]=Object.fromEntries(Object.entries(value).map(([name,child])=>[name,schemaNode(child)]));
  else if((key==='anyOf'||key==='oneOf'||key==='allOf'||key==='prefixItems')&&Array.isArray(value))out[key]=value.map(schemaNode);
  else if(key==='items'||key==='additionalProperties'||key==='not')out[key]=Array.isArray(value)?value.map(schemaNode):schemaNode(value);
  else out[key]=value;
 }
 return out;
}

/** The JSON Schema of a contract's input: what the contract's own zod schema accepts, as a closed object, without a
 * change's human inputs. */
export function inputJsonSchema(contract:ToolContract):CatalogueInputSchema{
 let generated:unknown;
 try{generated=JSON.parse(JSON.stringify(z.toJSONSchema(contract.input,{target:'draft-07',io:'input',unrepresentable:'throw',cycles:'throw',reused:'inline'})));}
 catch(error){throw new ToolCatalogueError(contract.name,'its input has no JSON Schema form ('+(error instanceof Error?error.message:'unknown')+')');}
 const root=schemaNode(generated);
 if(!isRecord(root)||root.type!=='object'||root.additionalProperties!==false||!isRecord(root.properties))
  throw new ToolCatalogueError(contract.name,'its input is not a closed object');
 const required:unknown=root.required??[];
 if(!Array.isArray(required)||!required.every(key=>typeof key==='string'&&Object.prototype.hasOwnProperty.call(root.properties,key)))
  throw new ToolCatalogueError(contract.name,'its input lists a required key it does not declare');
 const human=new Set(contract.change?.humanInputs??[]);
 const properties=Object.fromEntries(Object.entries(root.properties).filter(([key])=>!human.has(key)));
 return {type:'object',properties,required:(required as string[]).filter(key=>!human.has(key)),additionalProperties:false};
}

function outputFields(fields:readonly SemanticField[],prefix:string,out:CatalogueField[]):CatalogueField[]{
 for(const field of fields){
  const path=prefix?prefix+'.'+field.name:field.name;
  out.push(field.screen?{path,disclosure:field.disclosure,screen:field.screen}:{path,disclosure:field.disclosure});
  // A `never` field leaves whole or not at all, so what is inside it is not described.
  if(field.of&&field.disclosure!=='never')outputFields(field.of,path,out);
 }
 return out;
}

/** The facts in one fixed key order, whatever order a contract declares them in. */
function checkpointOf(facts:ToolFacts,revision:number,humanInputs:readonly string[]):CatalogueCheckpoint{
 return JSON.parse(JSON.stringify({undo:facts.undo,movesMoney:facts.movesMoney,affects:facts.affects,regulated:facts.regulated,
  alwaysAPerson:facts.alwaysAPerson,changesControls:facts.changesControls,decision:facts.decision,revision,humanInputs})) as CatalogueCheckpoint;
}

const ENTRIES=new WeakMap<ToolContract,CatalogueEntry>();
/** The catalogue entry of one contract. */
export function catalogueEntry(contract:ToolContract):CatalogueEntry{
 if(!isToolContract(contract)){
  // The guard narrows a refused value to never: read its name as the unknown value it is.
  const value:unknown=contract;
  throw new ToolCatalogueError(isRecord(value)&&typeof value.name==='string'?value.name:'(unknown)','is not a contract made by defineTool');
 }
 const known=ENTRIES.get(contract);
 if(known)return known;
 const entry:CatalogueEntry=deepFreeze({name:contract.name,pack:contract.pack,effect:contract.effect,purpose:contract.purpose,input:inputJsonSchema(contract),
  output:{shape:contract.output.shape,fields:outputFields(contract.output.fields,'',[])},
  checkpoint:contract.facts&&contract.change?checkpointOf(contract.facts,contract.change.revision,contract.change.humanInputs):null});
 ENTRIES.set(contract,entry);
 return entry;
}

/** Every registered contract's entry (or one pack's), sorted by name. */
export function toolCatalogue(pack?:string):readonly CatalogueEntry[]{
 return Object.freeze(listTools(pack).map(catalogueEntry));
}
