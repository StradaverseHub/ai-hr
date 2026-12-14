/** AI-native rebuild, slice S1 — tool-contract coverage of the converted packs, and the proof that the slice is additive.
 *
 * THE COVERAGE RATCHET. For each converted pack (Leave is the pilot), every FUNCTION its service facade exports is
 * exactly one of:
 *  - contracted: a contract in packs/<pack>/tools.ts wraps it (the very function, checked by identity);
 *  - internal: marked in that file as not a tool, with the reason;
 *  - pending: on the pack's list in test/tool-contract-coverage/, the conversion backlog.
 *
 * The pending list only shrinks, the same way as the read-cost ratchets (test/read-cost-ratchets/README.md):
 *  - a new facade function with no contract fails. Give it a contract, or mark it internal with the reason. Do not add
 *    it to the list;
 *  - an entry that gained a contract, was marked internal or is gone also fails until it is removed. The failure prints
 *    the replacement list; check it in with the conversion and lower the count below.
 * Regenerating a list is never the way to make this pass.
 *
 * ADDITIVE. Nothing at run time imports core/tool-contract, a pack's tools file or packs/register-tools.ts yet. The
 * first reader arrives with the catalogue (slice S2), which will change that check on purpose.
 *
 * No database: contracts are declarations, and the refusals checked here happen before any owner is called. */
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {describe,expect,it} from 'vitest';
import {z} from 'zod';
import {TOOL_ID_LIST_MAX,ToolCheckpointRequiredError,ToolNotInvocableError,invokeRead,listTools,packTools,toolByName,toolCoverage,toolCoverageReport,toolPacks,
 type ToolContract} from '../core/tool-contract';
import {modulePackById} from '../packs/registry';
import '../packs/register-all';
import '../packs/register-tools';
import * as leaveFacade from '../packs/leave/service';
import leavePending from './tool-contract-coverage/leave-pending.json';
import {runImportRatchet} from './helpers/import-ratchet';

const root=fileURLToPath(new URL('..',import.meta.url));
type Converted=Readonly<{facade:object;pending:readonly string[];pendingFile:string;
 /** How many functions are still pending. Lower it with the list. It never goes up. */
 pendingCount:number;
 /** Everything the pack's tools file may import: its own facade, the kernel, and shared vocabulary. */
 toolsImports:readonly string[]}>;
/** One row per converted pack. A pack that registers tools and is missing here fails the first check. */
const CONVERTED:Readonly<Record<string,Converted>>={
 leave:{facade:leaveFacade,pending:leavePending,pendingFile:'test/tool-contract-coverage/leave-pending.json',pendingCount:352,
  toolsImports:['zod','./service','../../core/tool-contract','../../core/semantic-model/types','../../lib/hr-date']},
};
const packs=Object.keys(CONVERTED).sort();
const registered=(pack:string)=>{const registration=packTools(pack);if(!registration)throw Error('pack '+pack+' registered no tools');return registration;};
const tool=(name:string):ToolContract=>{const contract=toolByName(name);if(!contract)throw Error('no contract named '+name);return contract;};
const rejection=(promise:Promise<unknown>)=>promise.then(()=>{throw Error('expected a rejection');},(error:unknown)=>error);
const hasFunction=(value:unknown):boolean=>typeof value==='function'||(typeof value==='object'&&value!==null&&Object.values(value).some(hasFunction));
const inputKeys=(contract:ToolContract)=>contract.input instanceof z.ZodObject?Object.keys(contract.input.shape).sort():null;
/** A caller who is nobody: every check below is refused before an owner could be reached. */
const nobody={tenantId:'00000000-0000-4000-8000-0000000000aa'};
const GUID='11111111-1111-4111-8111-111111111111';

describe('tool-contract coverage',()=>{
 it('every pack that registers tools is a module pack with a service facade, and is listed here',()=>{
  expect(toolPacks()).toEqual(packs);
  for(const pack of packs){
   expect(modulePackById(pack)?.serviceFacade,pack).toBe('packs/'+pack+'/service');
   const contracts=listTools(pack);
   expect(contracts.length,pack).toBeGreaterThan(0);
   for(const contract of contracts){
    expect(contract.pack,contract.name).toBe(pack);
    expect(contract.owner.startsWith('packs/'+pack+'/service.ts#'),contract.name).toBe(true);
   }
  }
  const names=listTools().map(contract=>contract.name);
  expect(new Set(names).size).toBe(names.length);
 });

 for(const pack of packs){
  it(pack+': every function the service facade exports is contracted, internal or pending',()=>{
   const converted=CONVERTED[pack],coverage=toolCoverage({registration:registered(pack),facade:converted.facade,pending:converted.pending});
   const report=toolCoverageReport(coverage,converted.pendingFile);
   const counts={pack,functions:coverage.functions.length,contracted:coverage.contracted.length,internal:coverage.internal.length,pending:coverage.pending.length};
   // The three counts, for the run's log.
   console.info('TOOL_CONTRACT_COVERAGE='+JSON.stringify(counts));
   expect(coverage.problems,report).toEqual([]);
   expect(coverage.pending,report).toEqual(converted.pending);
   // Every function is in exactly one place, and each contract wraps a function of its own.
   expect(counts.contracted+counts.internal+counts.pending).toBe(counts.functions);
   expect(counts.contracted).toBe(listTools(pack).length);
   expect(counts.pending,'the pending count only goes down: lower pendingCount in this file together with '+converted.pendingFile).toBe(converted.pendingCount);
   for(const mark of coverage.internal)expect(mark.reason.trim().length,mark.name).toBeGreaterThan(20);
  });

  it(pack+': the tools file reaches its own pack through the service facade only',()=>{
   const source=readFileSync(root+'packs/'+pack+'/tools.ts','utf8');
   const imported=[...source.matchAll(/\bfrom\s*['"]([^'"]+)['"]/g)].map(match=>match[1]);
   expect(imported.length).toBeGreaterThan(0);
   expect(imported.filter(specifier=>!CONVERTED[pack].toolsImports.includes(specifier))).toEqual([]);
   expect(imported).toContain('./service');
  });
 }
});

describe('registered contracts',()=>{
 it('carry no function outside the input schema, and take no server-supplied value as input',()=>{
  // What the server knows is never asked of the caller: the date, the session, an open transaction, a resolved scope.
  const serverSupplied=['today','now','tenantId','userId','personId','roles','grants','actor','existingTx','tx','teamScope','reviewedOwnLeave','deciderEmploymentId'];
  for(const contract of listTools()){
   for(const [key,value] of Object.entries(contract))if(key!=='input')expect(hasFunction(value),contract.name+'.'+key).toBe(false);
   const keys=inputKeys(contract);
   expect(keys,contract.name).not.toBeNull();
   expect((keys??[]).filter(key=>serverSupplied.includes(key)),contract.name).toEqual([]);
   expect(contract.effect==='change',contract.name).toBe(contract.facts!==null);
  }
 });

 it('a change cannot be invoked, and neither can a preview: the typed refusal, before any input is looked at',async()=>{
  const changes=listTools().filter(contract=>contract.effect==='change'),previews=listTools().filter(contract=>contract.effect==='preview');
  expect(changes.length).toBeGreaterThan(0);
  for(const contract of changes){
   for(const input of [{},{anything:true}]){
    const error=await rejection(invokeRead(contract,nobody,input));
    expect(error,contract.name).toBeInstanceOf(ToolCheckpointRequiredError);
    expect(error,contract.name).toMatchObject({tool:contract.name,effect:'change',kind:'checkpoint_required'});
   }
  }
  for(const contract of previews){
   const error=await rejection(invokeRead(contract,nobody,{}));
   expect(error,contract.name).toBeInstanceOf(ToolNotInvocableError);
   expect(error,contract.name).toMatchObject({tool:contract.name,effect:'preview',kind:'preview_path_not_built'});
  }
 });

 it('a read refuses input its schema does not declare, without reaching its owner',async()=>{
  const reads=listTools().filter(contract=>contract.effect==='read');
  expect(reads.length).toBeGreaterThan(0);
  for(const contract of reads){
   const result=await invokeRead(contract,nobody,{notAnInput:true});
   expect(result,contract.name).toMatchObject({ok:false,tool:contract.name,refusal:{kind:'invalid_input'}});
  }
 });
});

describe('the Leave pilot',()=>{
 it('declares the reads and the changes the slice set out to cover',()=>{
  const effects=Object.fromEntries(listTools('leave').map(contract=>[contract.name,contract.effect]));
  expect(effects).toMatchObject({'leave.balance':'read','leave.team_away':'read','leave.requests_to_decide':'read','leave.apply':'change',
   'leave.cancel_own_request':'change','leave.decide_request':'change','leave.preview_application':'preview'});
  expect(Object.values(effects).filter(effect=>effect==='read').length).toBeGreaterThanOrEqual(3);
  expect(Object.values(effects).filter(effect=>effect==='change').length).toBeGreaterThanOrEqual(4);
  // Applying is undone by contracts that exist, and each of them is a change.
  const undo=tool('leave.apply').facts?.undo;
  if(!undo?.possible)throw Error('applying for leave should say how it is undone');
  expect(undo.with).toEqual(['leave.cancel_own_request','leave.request_cancellation']);
  for(const name of undo.with??[])expect(tool(name).effect,name).toBe('change');
  // Deciding a request touches another person's pay and statutory leave; nothing in the pilot is a bulk change of people.
  expect(tool('leave.decide_request').facts).toMatchObject({affects:'others',movesMoney:true,regulated:true,alwaysAPerson:null});
  expect(tool('leave.cancel_own_request').facts).toMatchObject({affects:'self',undo:{possible:false}});
 });

 it('applying takes a date range as full days or a half day, and nothing the server decides',()=>{
  const apply=tool('leave.apply').input,request={employmentId:GUID,leaveTypeId:GUID,startDate:'2026-12-21',endDate:'2026-12-23'};
  expect(inputKeys(tool('leave.apply'))).toEqual(['durationType','employeeRemark','employmentId','endDate','leaveTypeId','reason','startDate']);
  expect(apply.safeParse(request).success).toBe(true);
  for(const durationType of ['full_day','half_day_am','half_day_pm'])expect(apply.safeParse({...request,durationType}).success,durationType).toBe(true);
  for(const bad of [{...request,durationType:'hourly'},{...request,startDate:'21/12/2026'},{...request,endDate:'2026-02-30'},{...request,employmentId:'someone'},
   {...request,today:'2020-01-01'},{...request,unpaidConsent:true},{...request,overrideConsent:['convert:unpaid']},{...request,reason:''},{startDate:'2026-12-21',endDate:'2026-12-23'}])
   expect(apply.safeParse(bad).success,JSON.stringify(bad)).toBe(false);
 });

 it('caps a list of record ids at the shared maximum',async()=>{
  const tooMany=Array.from({length:TOOL_ID_LIST_MAX+1},()=>GUID);
  for(const [name,input] of [['leave.team_away',{employmentIds:tooMany,from:'2026-12-01',to:'2026-12-31'}],['leave.requests_to_decide',{employmentIds:tooMany}],
   ['leave.team_away',{employmentIds:[],from:'2026-12-01',to:'2026-12-31'}]] as const){
   const result=await invokeRead(tool(name),nobody,input);
   expect(result,name).toMatchObject({ok:false,refusal:{kind:'invalid_input'}});
   if(result.ok||result.refusal.kind!=='invalid_input')throw Error('expected invalid input');
   expect(result.refusal.issues.map(issue=>issue.path),name).toEqual(['employmentIds']);
  }
  // The maximum itself is accepted.
  const most=Array.from({length:TOOL_ID_LIST_MAX},()=>GUID);
  expect(tool('leave.team_away').input.safeParse({employmentIds:most,from:'2026-12-01',to:'2026-12-31'}).success).toBe(true);
  expect(tool('leave.requests_to_decide').input.safeParse({employmentIds:most}).success).toBe(true);
 });
});

describe('the slice is additive',()=>{
 const scan=['app','components','core','db','i18n','lib','localization','middleware.ts','packs','scripts'];
 const own=(file:string)=>file.startsWith('core/tool-contract/')||file==='packs/register-tools.ts'||packs.some(pack=>file==='packs/'+pack+'/tools.ts');
 it('nothing at run time imports the kernel, a tools file or the tools wiring yet',()=>{
  for(const boundary of ['core/tool-contract','packs/register-tools',...packs.map(pack=>'packs/'+pack+'/tools')]){
   const result=runImportRatchet({root,scan,boundary,allowedImporters:own,allowlist:[]});
   expect(result.violations,boundary+' gained a run-time importer. The first reader is the catalogue of slice S2; change this check with it.').toEqual([]);
  }
 });
 it('the kernel imports no pack: packs hand their contracts to it',()=>{
  const result=runImportRatchet({root,scan:['core/tool-contract'],boundary:'packs',allowedImporters:()=>false,allowlist:[]});
  expect(result.importers).toEqual([]);
 });
});
