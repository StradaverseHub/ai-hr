/** AI-native rebuild, slice S1 — the coverage check for a converted pack.
 *
 * Every FUNCTION a pack's service facade exports is exactly one of:
 *  - contracted: a registered contract wraps it. Proven by identity: the contract's owner function IS the facade's
 *    export, so a contract cannot claim a function by spelling its name;
 *  - internal: the pack marked it as not a tool, with the reason (for example a `...Tx` variant that only runs inside
 *    a caller's open transaction);
 *  - pending: it is on the pack's pending list, the conversion backlog.
 *
 * The pending list only shrinks, like the read-cost ratchets (test/read-cost-ratchets/): the functions left over must
 * equal the list exactly. A new export with no contract fails, and the answer is a contract or an internal mark, never
 * a new entry. An entry that gained a contract, was marked internal or is gone also fails until it is removed, and the
 * report prints the replacement list.
 *
 * Classes (the facade's error types) and constants are not functions and are not counted. Pure: it is given the
 * facade's exports and reads nothing. */
import {toolOwnerIs} from './contract';
import type {PackTools} from './registry';

export type ToolCoverage=Readonly<{pack:string;
 /** Every function the facade exports, by name. */
 functions:readonly string[];
 contracted:readonly string[];
 internal:readonly Readonly<{name:string;reason:string}>[];
 /** The functions with neither a contract nor a mark: what the pending list must be. */
 pending:readonly string[];
 /** One line per thing to fix. Empty when the pack is covered. */
 problems:readonly string[];
 /** The pending list to check in, when the only thing wrong is entries to remove. */
 shrunkPending:readonly string[]|null}>;

const isClass=(value:unknown)=>typeof value==='function'&&/^class[\s{]/.test(Function.prototype.toString.call(value));
/** The names of the functions a module exports, classes excluded, sorted. */
export function facadeFunctions(facade:object):string[]{
 const exported=facade as Readonly<Record<string,unknown>>;
 return Object.keys(exported).filter(name=>typeof exported[name]==='function'&&!isClass(exported[name])).sort();
}

export function toolCoverage(p:Readonly<{registration:PackTools;facade:object;pending:readonly string[]}>):ToolCoverage{
 const {registration,pending}=p,pack=registration.pack,exported=p.facade as Readonly<Record<string,unknown>>;
 const functions=facadeFunctions(p.facade),known=new Set(functions),problems:string[]=[];
 const facadePath='packs/'+pack+'/service.ts',prefix=facadePath+'#';

 const contractedBy=new Map<string,string>();
 for(const contract of registration.contracts){
  const name=contract.owner.startsWith(prefix)?contract.owner.slice(prefix.length):'';
  if(!known.has(name)){problems.push(contract.name+' names owner '+contract.owner+', which is not a function '+facadePath+' exports');continue;}
  if(!toolOwnerIs(contract,exported[name])){problems.push(contract.name+' names owner '+contract.owner+' but wraps a different function');continue;}
  if(!contractedBy.has(name))contractedBy.set(name,contract.name);
 }

 const named=new Map<string,string>(),suffixes:{suffix:string;reason:string}[]=[];
 for(const rule of registration.internal){
  if('names' in rule){
   for(const name of rule.names){
    if(!known.has(name))problems.push('internal mark "'+name+'" is not a function '+facadePath+' exports: remove the mark');
    else if(named.has(name))problems.push('internal mark "'+name+'" is listed twice');
    else named.set(name,rule.reason);
   }
  }else{
   if(!functions.some(name=>name.endsWith(rule.suffix)&&name!==rule.suffix))problems.push('internal suffix "'+rule.suffix+'" matches no function '+facadePath+' exports: remove the mark');
   suffixes.push({suffix:rule.suffix,reason:rule.reason});
  }
 }

 const internal:{name:string;reason:string}[]=[],left:string[]=[];
 for(const name of functions){
  if(contractedBy.has(name)){
   if(named.has(name))problems.push(name+' has a contract ('+contractedBy.get(name)+') and is also marked internal: remove the mark');
   continue;
  }
  const reason=named.get(name)??suffixes.find(rule=>name.endsWith(rule.suffix)&&name!==rule.suffix)?.reason;
  if(reason!==undefined)internal.push({name,reason});
  else left.push(name);
 }

 const listed=new Set(pending),leftSet=new Set(left);
 if(listed.size!==pending.length)problems.push('the pending list names a function twice');
 if(pending.some((name,index)=>index>0&&pending[index-1]>name))problems.push('the pending list is not sorted by name');
 const added=left.filter(name=>!listed.has(name)),gone=pending.filter(name=>!leftSet.has(name));
 for(const name of added)
  problems.push(name+' is exported by '+facadePath+' with no contract: give it one in packs/'+pack+'/tools.ts, or mark it internal there with the reason. Do not add it to the pending list');
 for(const name of gone)
  problems.push(name+' is on the pending list but '+(contractedBy.has(name)?'now has a contract':internal.some(mark=>mark.name===name)?'is marked internal':'is no longer a function '+facadePath+' exports')
   +': remove it from the list');

 return Object.freeze({pack,functions:Object.freeze(functions),contracted:Object.freeze([...contractedBy.keys()].sort()),
  internal:Object.freeze(internal.map(mark=>Object.freeze(mark))),pending:Object.freeze(left),problems:Object.freeze(problems),
  shrunkPending:gone.length>0&&added.length===0?Object.freeze(pending.filter(name=>leftSet.has(name))):null});
}

/** The three counts, then what to fix and the list to check in (when one applies). */
export function toolCoverageReport(coverage:ToolCoverage,pendingFile:string):string{
 const lines=['Tool coverage, pack '+coverage.pack+': '+coverage.contracted.length+' contracted, '+coverage.internal.length+' internal, '
  +coverage.pending.length+' pending, of '+coverage.functions.length+' functions.'];
 if(coverage.problems.length)lines.push('Every function the service facade exports needs a contract, an internal mark with a reason, or a place on the pending list ('
  +pendingFile+'), which only shrinks.',...coverage.problems.map(problem=>'  - '+problem));
 if(coverage.shrunkPending)lines.push('Replace '+pendingFile+' with:',JSON.stringify(coverage.shrunkPending,null,1));
 return lines.join('\n');
}
