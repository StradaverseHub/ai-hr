/** AI-native rebuild, slice S1 — tool-contract coverage of the converted packs, and the proof that the slice is additive.
 *
 * THE COVERAGE RATCHET. For each converted pack (Leave is the pilot), every FUNCTION its service facade exports is
 * exactly one of:
 *  - contracted: a contract in packs/<pack>/tools.ts wraps it (the very function, checked by identity);
 *  - internal: marked in that file as not a tool, BY NAME, with the reason. There is no pattern form: a new `...Tx`
 *    export is not covered by the ones already listed;
 *  - pending: on the pack's list in test/tool-contract-coverage/, the conversion backlog.
 *
 * Both sets are pinned name for name by a checked-in list, never by a count: a function cannot be swapped for another,
 * and one cannot be moved to "internal" in the tools file alone.
 *
 * The pending list only shrinks, the same way as the read-cost ratchets (test/read-cost-ratchets/README.md):
 *  - a new facade function with no contract fails. Give it a contract, or mark it internal with the reason (and add it
 *    to the pack's internal list, where the reviewer sees it). Do not add it to the pending list;
 *  - an entry that gained a contract, was marked internal or is gone also fails until it is removed. The failure prints
 *    the replacement list; check it in with the conversion.
 * Regenerating a list is never the way to make this pass.
 *
 * ADDITIVE. The catalogue of slice S2 (core/tool-catalogue) is the one run-time reader of core/tool-contract, a pack's
 * tools file and packs/register-tools.ts, and nothing at run time imports the catalogue yet. The harness, the Teras
 * wiring and the app import none of them: the runner of slice S4 is where the live chat first reaches a tool.
 *
 * No database: contracts are declarations, and the refusals checked here happen before any owner is called. */
import {readFileSync,statSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {describe,expect,it} from 'vitest';
import {z} from 'zod';
import {TOOL_ID_LIST_MAX,ToolCheckpointRequiredError,ToolNotInvocableError,invokePreview,invokeRead,listTools,packTools,toolByName,toolCoverage,toolCoverageReport,toolPacks,
 type ToolContract} from '../core/tool-contract';
import {modulePackById} from '../packs/registry';
import '../packs/register-all';
import '../packs/register-tools';
import * as attendanceFacade from '../packs/attendance/service';
import * as claimsFacade from '../packs/claims/service';
import * as employeesFacade from '../packs/employees/service';
import * as leaveFacade from '../packs/leave/service';
import * as lifecycleFacade from '../packs/lifecycle/service';
import * as payrollFacade from '../packs/payroll/service';
import * as performanceFacade from '../packs/performance/service';
import * as recruitmentFacade from '../packs/recruitment/service';
import * as rewardsFacade from '../packs/rewards/service';
import {TEAM_AWAY_MAX_DAYS} from '../packs/leave/tools';
import attendanceInternal from './tool-contract-coverage/attendance-internal.json';
import attendancePending from './tool-contract-coverage/attendance-pending.json';
import claimsInternal from './tool-contract-coverage/claims-internal.json';
import claimsPending from './tool-contract-coverage/claims-pending.json';
import employeesInternal from './tool-contract-coverage/employees-internal.json';
import employeesPending from './tool-contract-coverage/employees-pending.json';
import leaveInternal from './tool-contract-coverage/leave-internal.json';
import leavePending from './tool-contract-coverage/leave-pending.json';
import lifecycleInternal from './tool-contract-coverage/lifecycle-internal.json';
import lifecyclePending from './tool-contract-coverage/lifecycle-pending.json';
import payrollInternal from './tool-contract-coverage/payroll-internal.json';
import payrollPending from './tool-contract-coverage/payroll-pending.json';
import performanceInternal from './tool-contract-coverage/performance-internal.json';
import performancePending from './tool-contract-coverage/performance-pending.json';
import recruitmentInternal from './tool-contract-coverage/recruitment-internal.json';
import recruitmentPending from './tool-contract-coverage/recruitment-pending.json';
import rewardsInternal from './tool-contract-coverage/rewards-internal.json';
import rewardsPending from './tool-contract-coverage/rewards-pending.json';
import {runImportRatchet} from './helpers/import-ratchet';

const root=fileURLToPath(new URL('..',import.meta.url));
type Converted=Readonly<{facade:object;
 /** The conversion backlog, name for name. It only shrinks. */
 pending:readonly string[];pendingFile:string;
 /** The functions marked as not a tool, name for name. A mark added in the tools file must be added here too. */
 internal:readonly string[];internalFile:string;
 /** Everything the pack's tools file may import: its own facade, the kernel, shared vocabulary, and the product's
  * own subject-scope owners (who a caller may ask about). */
 toolsImports:readonly string[]}>;
/** One row per converted pack. A pack that registers tools and is missing here fails the first check. */
const CONVERTED:Readonly<Record<string,Converted>>={
 attendance:{facade:attendanceFacade,pending:attendancePending,pendingFile:'test/tool-contract-coverage/attendance-pending.json',
  internal:attendanceInternal,internalFile:'test/tool-contract-coverage/attendance-internal.json',
  toolsImports:['zod','./service','./changes','./tool-internal','../../core/tool-contract','../../core/semantic-model/types','../../core/employee-home','../../lib/hr-date']},
 payroll:{facade:payrollFacade,pending:payrollPending,pendingFile:'test/tool-contract-coverage/payroll-pending.json',
  internal:payrollInternal,internalFile:'test/tool-contract-coverage/payroll-internal.json',
  toolsImports:['zod','./service','./changes','./tool-internal','../../core/tool-contract','../../core/semantic-model/types','../../core/employee-home','../../core/read','../../db/client']},
 claims:{facade:claimsFacade,pending:claimsPending,pendingFile:'test/tool-contract-coverage/claims-pending.json',
  internal:claimsInternal,internalFile:'test/tool-contract-coverage/claims-internal.json',
  toolsImports:['zod','./service','./changes','../../core/tool-contract','../../core/semantic-model/types','../../core/employee-home']},
 employees:{facade:employeesFacade,pending:employeesPending,pendingFile:'test/tool-contract-coverage/employees-pending.json',
  internal:employeesInternal,internalFile:'test/tool-contract-coverage/employees-internal.json',
  // The one read refuses an employment the caller cannot see, by reading it as the caller (db/client, db/schema).
  // P2-4: the compliance read's refusal class comes from the pack's own ./compliance.
  toolsImports:['drizzle-orm','zod','./service','./changes','./compliance','../../db/client','../../db/schema','../../core/tool-contract','../../core/semantic-model/types']},
 leave:{facade:leaveFacade,pending:leavePending,pendingFile:'test/tool-contract-coverage/leave-pending.json',
  internal:leaveInternal,internalFile:'test/tool-contract-coverage/leave-internal.json',
  toolsImports:['zod','./service','./changes','../../core/tool-contract','../../core/semantic-model/types','../../lib/hr-date','../../db/client',
   '../../core/my-team-scope','../../core/employee-home']},
 lifecycle:{facade:lifecycleFacade,pending:lifecyclePending,pendingFile:'test/tool-contract-coverage/lifecycle-pending.json',
  internal:lifecycleInternal,internalFile:'test/tool-contract-coverage/lifecycle-internal.json',
  // P3-1: one read of the caller's own work; the HR date decides what is overdue (lib/hr-date).
  toolsImports:['zod','./service','../../core/tool-contract','../../core/semantic-model/types','../../lib/hr-date']},
 performance:{facade:performanceFacade,pending:performancePending,pendingFile:'test/tool-contract-coverage/performance-pending.json',
  internal:performanceInternal,internalFile:'test/tool-contract-coverage/performance-internal.json',
  // P4-1: two reads of the caller's own goals and check-ins; the HR date decides which goal is past due (lib/hr-date).
  toolsImports:['zod','./service','../../core/tool-contract','../../core/semantic-model/types','../../lib/hr-date']},
 recruitment:{facade:recruitmentFacade,pending:recruitmentPending,pendingFile:'test/tool-contract-coverage/recruitment-pending.json',
  internal:recruitmentInternal,internalFile:'test/tool-contract-coverage/recruitment-internal.json',
  // P3-2: two reads of the caller's own referral pages; the HR date gives the day a referral was made (lib/hr-date).
  toolsImports:['zod','./service','../../core/tool-contract','../../core/semantic-model/types','../../lib/hr-date']},
 rewards:{facade:rewardsFacade,pending:rewardsPending,pendingFile:'test/tool-contract-coverage/rewards-pending.json',
  internal:rewardsInternal,internalFile:'test/tool-contract-coverage/rewards-internal.json',
  // P4-2: one read of the reviews waiting at the caller's own approval step, under the caller's own company list as the
  // Approvals page passes it (core/read allowedCompanies); the HR date decides what is overdue (lib/hr-date).
  toolsImports:['zod','./service','../../core/read','../../core/tool-contract','../../core/semantic-model/types','../../lib/hr-date']},
};
const sorted=(names:readonly string[])=>names.slice().sort();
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
   // Both sets, name for name. A count would let one function be swapped for another.
   expect(coverage.pending,report).toEqual(converted.pending);
   expect(coverage.internal.map(mark=>mark.name),'the functions packs/'+pack+'/tools.ts marks internal must be exactly '+converted.internalFile).toEqual(converted.internal);
   for(const [file,list] of [[converted.pendingFile,converted.pending],[converted.internalFile,converted.internal]] as const){
    expect(list,file+' is sorted by name').toEqual(sorted(list));
    expect(new Set(list).size,file+' names a function twice').toBe(list.length);
   }
   // Every function is in exactly one place, and each contract wraps a function of its own.
   expect(sorted([...coverage.contracted,...converted.internal,...converted.pending])).toEqual(coverage.functions);
   expect(counts.contracted).toBe(listTools(pack).length);
   for(const mark of coverage.internal)expect(mark.reason.trim().length,mark.name).toBeGreaterThan(20);
  });

  it(pack+': a new facade export fails the check, whatever its name ends in',()=>{
   const converted=CONVERTED[pack];
   // The real facade with one more export each time, named like the functions already marked internal.
   for(const name of ['brandNewReaderTx','brandNewFragmentSql','brandNewFunction']){
    expect(Object.keys(converted.facade),name).not.toContain(name);
    const coverage=toolCoverage({registration:registered(pack),facade:{...converted.facade,[name]:()=>null},pending:converted.pending});
    expect(coverage.problems,name).toEqual([name+' is exported by packs/'+pack+'/service.ts with no contract: give it one in packs/'+pack
     +'/tools.ts, or mark it internal there with the reason. Do not add it to the pending list']);
    // It is not counted as internal, and the lists that pin the two sets no longer match.
    expect(coverage.internal.map(mark=>mark.name),name).toEqual(converted.internal);
    expect(coverage.pending,name).not.toEqual(converted.pending);
    expect(coverage.pending,name).toContain(name);
   }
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

 it('a change cannot be invoked, and each other effect only through its own invoke: the typed refusal, before any input is looked at',async()=>{
  const changes=listTools().filter(contract=>contract.effect==='change'),previews=listTools().filter(contract=>contract.effect==='preview');
  const reads=listTools().filter(contract=>contract.effect==='read');
  expect(changes.length).toBeGreaterThan(0);
  expect(previews.length).toBeGreaterThan(0);
  for(const contract of changes){
   for(const invoke of [invokeRead,invokePreview])for(const input of [{},{anything:true}]){
    const error=await rejection(invoke(contract,nobody,input));
    expect(error,contract.name).toBeInstanceOf(ToolCheckpointRequiredError);
    expect(error,contract.name).toMatchObject({tool:contract.name,effect:'change',kind:'checkpoint_required'});
   }
  }
  for(const [contracts,wrong,effect] of [[previews,invokeRead,'preview'],[reads,invokePreview,'read']] as const){
   for(const contract of contracts){
    const error=await rejection(wrong(contract,nobody,{}));
    expect(error,contract.name).toBeInstanceOf(ToolNotInvocableError);
    expect(error,contract.name).not.toBeInstanceOf(ToolCheckpointRequiredError);
    expect(error,contract.name).toMatchObject({tool:contract.name,effect,kind:'wrong_effect'});
   }
  }
 });

 it('a read or a preview refuses input its schema does not declare, without reaching its owner',async()=>{
  const reads=listTools().filter(contract=>contract.effect==='read');
  expect(reads.length).toBeGreaterThan(0);
  for(const contract of reads){
   const result=await invokeRead(contract,nobody,{notAnInput:true});
   expect(result,contract.name).toMatchObject({ok:false,tool:contract.name,refusal:{kind:'invalid_input'}});
  }
  for(const contract of listTools().filter(contract=>contract.effect==='preview')){
   const result=await invokePreview(contract,nobody,{notAnInput:true});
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
  // But only by the employee the leave is for: an administrator who applied on someone's behalf cannot undo it
  // through these contracts, and the checkpoint is told so in a form it can decide on, not only in a sentence.
  expect(undo.onlyBy).toBe('affected_person');
  expect(undo.how).toMatch(/^Only the employee the leave is for can undo it/);
  expect(undo.how).toMatch(/An administrator who applied on someone's behalf cannot undo it through these contracts\.$/);
  // Applying touches statutory leave, and can be for someone else.
  expect(tool('leave.apply').facts).toMatchObject({affects:'others',movesMoney:false,regulated:true,alwaysAPerson:null});
  // Deciding a request touches another person's pay and statutory leave; nothing in the pilot is a bulk change of people.
  expect(tool('leave.decide_request').facts).toMatchObject({affects:'others',movesMoney:true,regulated:true,alwaysAPerson:null});
  expect(tool('leave.cancel_own_request').facts).toMatchObject({affects:'self',undo:{possible:false}});
  // Asking for approved dates back can take effect at once and give back unpaid days, and it is bound to payroll months.
  expect(tool('leave.request_cancellation').facts).toMatchObject({affects:'self',movesMoney:true,regulated:true,alwaysAPerson:null,undo:{possible:false}});
  // Every change of the pilot, in one place, so that a fact cannot change without this line changing: money,
  // regulated, who is affected, controls, a decision, the revision, the human inputs and whether its steps are bound.
  expect(Object.fromEntries(listTools('leave').filter(contract=>contract.facts).map(contract=>[contract.name,[contract.facts?.movesMoney,contract.facts?.regulated,
   contract.facts?.affects,contract.facts?.changesControls,contract.facts?.decision,contract.change?.revision,contract.change?.humanInputs,contract.change?.steps]])))
   .toEqual({'leave.apply':[false,true,'others',false,false,3,['reason','employeeRemark'],'bound'],
    'leave.cancel_own_request':[false,false,'self',false,false,1,[],'bound'],
    'leave.decide_request':[true,true,'others',false,true,1,['decision','rejectReason'],'bound'],
    'leave.edit_own_request':[false,true,'self',false,false,1,['reason','employeeRemark'],'bound'],
    'leave.request_cancellation':[true,true,'self',false,false,1,['reason'],'bound'],
    'leave.set_team_minimum':[false,false,'many',false,false,1,[],'bound']});
  // ADR-0151: a decision on another person's leave is the person's, never the model's.
  expect(tool('leave.decide_request').input.safeParse({leaveRequestId:GUID}).success).toBe(true);
  // Editing one's own pending request is undone by editing it again, by that person only.
  expect(tool('leave.edit_own_request').facts?.undo).toMatchObject({possible:true,onlyBy:'affected_person',with:['leave.edit_own_request']});
 });

 it('the team reads and the balance name My Team\'s refusal as their own, so it is a typed answer',()=>{
  expect(tool('leave.team_away').refusals).toEqual(['team_not_authorised']);
  expect(tool('leave.requests_to_decide').refusals).toEqual(['team_not_authorised']);
  expect(tool('leave.balance').refusals).toEqual(['subject_not_authorised']);
  // None of them is about the caller alone, so a personal fact in them leaves as a placeholder.
  for(const name of ['leave.team_away','leave.balance'])expect(tool(name).output.audience,name).toBe('manager');
 });

 it('reads who is away over a window that runs forwards and covers at most the shared maximum of days',async()=>{
  // A product choice, pinned so that changing it is deliberate.
  expect(TEAM_AWAY_MAX_DAYS).toBe(62);
  const away=tool('leave.team_away'),window=(from:string,to:string)=>({employmentIds:[GUID],from,to});
  expect(inputKeys(away)).toEqual(['employmentIds','from','to']);
  // One day, a month, and exactly the maximum: 1 December to 31 January is 31 + 31 days.
  for(const [from,to] of [['2026-12-01','2026-12-01'],['2026-12-01','2026-12-31'],['2026-12-01','2027-01-31'],['2028-02-01','2028-04-02']])
   expect(away.input.safeParse(window(from,to)).success,from+' to '+to).toBe(true);
  const refusals:[string,string,string][]=[['2026-12-31','2026-12-01','the window must not end before it starts'],['2026-12-02','2026-12-01','the window must not end before it starts'],
   ['2026-12-01','2027-02-01','the window may cover at most 62 days'],['2026-01-01','2026-12-31','the window may cover at most 62 days'],['2028-02-01','2028-04-03','the window may cover at most 62 days']];
  for(const [from,to,message] of refusals){
   const result=await invokeRead(away,nobody,window(from,to));
   if(result.ok||result.refusal.kind!=='invalid_input')throw Error('expected invalid input for '+from+' to '+to);
   expect(result.refusal.issues,from+' to '+to).toEqual([{path:'to',code:'custom',message}]);
  }
  // A day that is not a calendar day is refused as that, once, and not also as a window.
  for(const bad of [window('2026-12-01','31/12/2026'),window('2026-02-30','2026-03-01'),window('yesterday','2026-12-01')]){
   const result=await invokeRead(away,nobody,bad);
   if(result.ok||result.refusal.kind!=='invalid_input')throw Error('expected invalid input for '+JSON.stringify(bad));
   expect(result.refusal.issues.map(issue=>issue.code),JSON.stringify(bad)).toEqual(['invalid_format']);
  }
 });

 it('applying takes a date range as full days or a half day, and nothing the server decides',()=>{
  const apply=tool('leave.apply').input,request={employmentId:GUID,leaveTypeId:GUID,startDate:'2026-12-21',endDate:'2026-12-23'};
  expect(inputKeys(tool('leave.apply'))).toEqual(['durationType','employeeRemark','employmentId','endDate','halfDayEdge','leaveTypeId','reason','startDate']);
  expect(apply.safeParse(request).success).toBe(true);
  for(const durationType of ['full_day','half_day_am','half_day_pm'])expect(apply.safeParse({...request,durationType}).success,durationType).toBe(true);
  // b19e17cd: a half day on the first date, the last or both is a proposal; requestLeave decides (its refusals are the contract's).
  for(const halfDayEdge of ['first','last','both'])expect(apply.safeParse({...request,halfDayEdge}).success,halfDayEdge).toBe(true);
  expect(inputKeys(tool('leave.preview_application'))).toEqual(['durationType','employmentId','endDate','halfDayEdge','leaveTypeId','startDate']);
  for(const halfDayEdge of ['first','last','both'])expect(tool('leave.preview_application').input.safeParse({...request,halfDayEdge}).success,halfDayEdge).toBe(true);
  expect(tool('leave.preview_application').input.safeParse({...request,halfDayEdge:'middle'}).success).toBe(false);
  expect(tool('leave.apply').refusals).toContain('half_day_not_working_day');
  for(const bad of [{...request,halfDayEdge:'middle'},{...request,halfDayEdge:'AM'},{...request,halfDayEdge:null}])
   expect(apply.safeParse(bad).success,JSON.stringify(bad)).toBe(false);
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

describe('Claims (phase 1)',()=>{
 it('declares its reads and changes, with every fact of a change in one place',()=>{
  expect(Object.fromEntries(listTools('claims').map(contract=>[contract.name,contract.effect]))).toEqual({'claims.cancel_own_request':'change',
   'claims.decide_request':'change','claims.own_limits':'read','claims.own_statuses':'read','claims.requests_to_decide':'read','claims.submit_own_draft':'change'});
  // Money, regulated, who is affected, controls, a decision, the revision, the human inputs and whether its steps are bound.
  expect(Object.fromEntries(listTools('claims').filter(contract=>contract.facts).map(contract=>[contract.name,[contract.facts?.movesMoney,contract.facts?.regulated,
   contract.facts?.affects,contract.facts?.changesControls,contract.facts?.decision,contract.change?.revision,contract.change?.humanInputs,contract.change?.steps]])))
   .toEqual({'claims.cancel_own_request':[false,false,'self',false,false,1,[],'bound'],
    'claims.decide_request':[true,false,'others',false,true,1,['decision','rejectReason'],'bound'],
    'claims.submit_own_draft':[false,false,'self',false,false,1,[],'bound']});
  // A submitted claim is taken back by the person it belongs to; a decision is never taken back.
  expect(tool('claims.submit_own_draft').facts?.undo).toMatchObject({possible:true,onlyBy:'affected_person',with:['claims.cancel_own_request']});
  expect(tool('claims.decide_request').facts?.undo).toMatchObject({possible:false});
 });

 it('takes no amount as input, and shows none except as a range',()=>{
  for(const contract of listTools('claims'))
   for(const key of inputKeys(contract)??[])expect(['claimRequestId','decision','employmentId','page','rejectReason'],contract.name).toContain(key);
  type Field=ToolContract['output']['fields'][number];
  const numbers=(fields:readonly Field[],at:string):string[]=>fields.flatMap(field=>[...(field.type==='number'&&field.disclosure!=='bands'?[at+field.name]:[]),
   ...(field.of?numbers(field.of,at+field.name+'.'):[])]);
  for(const contract of listTools('claims'))expect(numbers(contract.output.fields,contract.name+':'),contract.name).toEqual([]);
 });
});

describe('Attendance (phase 1)',()=>{
 it('declares its reads and changes, with every fact of a change in one place',()=>{
  expect(Object.fromEntries(listTools('attendance').filter(contract=>contract.effect!=='change').map(contract=>[contract.name,contract.effect]))).toEqual({
   'attendance.applications':'read','attendance.month_summary':'read','attendance.own_requests':'read','attendance.team_today':'read'});
  expect(Object.fromEntries(listTools('attendance').filter(contract=>contract.facts).map(contract=>[contract.name,[contract.facts?.movesMoney,contract.facts?.regulated,
   contract.facts?.affects,contract.facts?.changesControls,contract.facts?.decision,contract.change?.revision,contract.change?.humanInputs,contract.change?.steps]])))
   .toEqual({'attendance.cancel_own_request':[false,false,'self',false,false,1,[],'bound'],
    'attendance.decide_request':[true,true,'others',false,true,1,['decision','rejectReason'],'bound'],
    'attendance.request_correction':[false,true,'self',false,false,1,['reason','remark'],'bound']});
 });
 it('never offers clocking: every clock function is marked as not a tool',()=>{
  for(const name of ['checkIn','checkOut','captureEmployeeClock','captureNativeClock','captureNativeClockInTx','registerDevice'])expect(attendanceInternal,name).toContain(name);
 });
});

describe('Payroll (phase 1)',()=>{
 it('declares eight reads and one change, which opens a draft and moves no money',()=>{
  expect(listTools('payroll').filter(contract=>contract.effect==='read')).toHaveLength(8);
  expect(Object.fromEntries(listTools('payroll').filter(contract=>contract.facts).map(contract=>[contract.name,[contract.facts?.movesMoney,contract.facts?.regulated,
   contract.facts?.affects,contract.facts?.changesControls,contract.facts?.decision,contract.change?.revision,contract.change?.humanInputs,contract.change?.steps]])))
   .toEqual({'payroll.start_run':[false,true,'many',false,false,1,[],'bound']});
 });
 it('has no tool that calculates, closes, reopens or deletes a run, and gives a model no amount',()=>{
  const owners=listTools('payroll').map(contract=>contract.owner.split('#')[1]);
  for(const name of ['generatePayslips','closeBatch','unlockClosedBatch','resetProcessedBatch','deleteDraftBatch','reprocessSelectedEmployees','saveStatutoryAdjustment']){
   expect(payrollFacade,name).toHaveProperty(name);expect(owners,name).not.toContain(name);
  }
  const amounts=listTools('payroll').flatMap(contract=>contract.output.fields).filter(field=>/amount|total|net|gross/i.test(field.name));
  expect(amounts.map(field=>[field.name,field.disclosure])).toEqual([['totalAmount','never']]);
 });
});

describe('Rewards (phase 4)',()=>{
 it('declares one read and no change, and no field that could carry pay, a figure or typed words',()=>{
  expect(Object.fromEntries(listTools('rewards').map(contract=>[contract.name,contract.effect]))).toEqual({'rewards.reviews_waiting':'read'});
  type Field=ToolContract['output']['fields'][number];
  const all=(fields:readonly Field[],at:string):Field[]=>fields.flatMap(field=>[{...field,name:at+field.name},...(field.of?all(field.of,at+field.name+'.'):[])]);
  const fields=listTools('rewards').flatMap(contract=>all(contract.output.fields,contract.name+':'));
  expect(fields.map(field=>field.name+':'+field.type+':'+field.disclosure)).toEqual(['rewards.reviews_waiting:reviews:list:full',
   'rewards.reviews_waiting:reviews.kind:enum:full','rewards.reviews_waiting:reviews.stage:enum:full','rewards.reviews_waiting:reviews.businessUnit:label:minimum',
   'rewards.reviews_waiting:reviews.cycle:label:minimum','rewards.reviews_waiting:reviews.company:label:minimum','rewards.reviews_waiting:reviews.dueOn:date:minimum',
   'rewards.reviews_waiting:reviews.overdue:boolean:full','rewards.reviews_waiting:waiting:integer:full']);
  // No number, no free text, and no name that reads as pay, a budget, a rating or someone's reasons.
  expect(fields.filter(field=>field.type==='number'||field.type==='text')).toEqual([]);
  expect(fields.map(field=>field.name).filter(name=>/amount|salary|pay|bonus|budget|merit|increase|percent|band|rating|recommend|reason|justif|comment/i.test(name))).toEqual([]);
  // Company wording is held and screened.
  expect(fields.filter(field=>field.type==='label').every(field=>field.disclosure==='minimum'&&field.screen==='sensitive_label')).toBe(true);
  // The read takes nothing from the model: the companies and the date are the server's.
  expect(inputKeys(tool('rewards.reviews_waiting'))).toEqual([]);
 });
});

describe('the slice is additive',()=>{
 const scan=['app','components','core','db','i18n','lib','localization','middleware.ts','packs','scripts'];
 const tools=['core/tool-contract','packs/register-tools',...packs.map(pack=>'packs/'+pack+'/tools'),...packs.map(pack=>'packs/'+pack+'/changes')];
 // Slice S2: the catalogue is the kernel's first reader, on purpose. Slice S3a: the checkpoint runs a change's steps
 // through the kernel (core/checkpoint/contract-path.ts), and a pack's change steps (packs/leave/changes.ts) use its
 // types and refusals. Slice S3b: the chat's change cards (core/change-cards) prepare and confirm a converted Leave
 // change through the checkpoint, looking its contract up in the kernel. Nothing else.
 const catalogue=(file:string)=>file.startsWith('core/tool-catalogue/');
 const checkpoint=(file:string)=>file.startsWith('core/checkpoint/');
  // Slice S7: the card a mandate run waits on, answered on Today (core/agent-run/today.ts), confirms through the checkpoint
  // with the registered contract the record names, as the chat's change cards do.
  const todayCard=(file:string)=>file==='core/agent-run/today.ts';
  const cards=(file:string)=>file.startsWith('core/change-cards/');
  const own=(file:string)=>file.startsWith('core/tool-contract/')||catalogue(file)||checkpoint(file)||cards(file)||todayCard(file)||file==='packs/register-tools.ts'
  ||packs.some(pack=>file==='packs/'+pack+'/tools.ts'||file==='packs/'+pack+'/tool-internal.ts'||file==='packs/'+pack+'/changes.ts');
 it('nothing at run time imports the kernel, a tools file or the tools wiring, except the catalogue, the checkpoint and the chat\'s change cards',()=>{
  for(const boundary of tools){
   const result=runImportRatchet({root,scan,boundary,allowedImporters:own,allowlist:[]});
   expect(result.violations,boundary+' gained a run-time importer outside core/tool-catalogue, core/checkpoint and core/change-cards. Reach tools through the catalogue.').toEqual([]);
  }
 });
 it('the chat reaches the checkpoint only through its change cards: the suggest binding prepares, the card\'s actions confirm',()=>{
  // Slice S3b. The card's pure module (types, its check) is the one the turn, the sealed turn card, the runner, task
  // memory, the reply and the preparer read; the server parts each have one reader.
  const prepare=runImportRatchet({root,scan,boundary:'core/change-cards/prepare',allowedImporters:cards,allowlist:[]});
  // AI-native P2-7: and the floating chat's run on the fixed tools (core/teras-wiring/fixed-tools.ts), for the same cards.
  expect(prepare.importers,'core/change-cards/prepare gained an importer').toEqual(['core/harness/tools.ts','core/teras-wiring/fixed-tools.ts']);
  const confirm=runImportRatchet({root,scan,boundary:'core/change-cards/confirm',allowedImporters:cards,allowlist:[]});
  expect(confirm.importers,'core/change-cards/confirm gained an importer').toEqual(['app/assistant/change-card-actions.ts']);
  const token=runImportRatchet({root,scan,boundary:'core/change-cards/token',allowedImporters:cards,allowlist:[]});
  expect(token.importers,'core/change-cards/token gained an importer').toEqual(['components/ai-centre/conversation-reply.tsx']);
  // Phase 1, P1-5: the Payroll team's card to open a draft run. Its server actions are its one run-time reader.
  const startRun=runImportRatchet({root,scan,boundary:'core/change-cards/start-run',allowedImporters:cards,allowlist:[]});
  expect(startRun.importers.filter(file=>file!=='app/control-tower/teams/start-run-card.tsx'),'core/change-cards/start-run gained an importer').toEqual(['app/control-tower/teams/actions.ts']);
  // The confirm actions are the card's own: the client component posts to them, and nothing else does.
  const actions=runImportRatchet({root,scan,boundary:'app/assistant/change-card-actions',allowedImporters:()=>false,allowlist:[]});
  expect(actions.importers).toEqual(['components/ai-centre/change-card-actions.tsx']);
 });
 it('only the checkpoint reaches a change\'s steps, and only the catalogue\'s run tool and the chat\'s change cards reach the checkpoint',()=>{
  // The kernel's own module (invokeChangeTx lives there; its index does not export it): imported by the kernel and,
  // outside it, by the checkpoint's contract path alone.
  const steps=runImportRatchet({root,scan,boundary:'core/tool-contract/contract',allowedImporters:file=>file.startsWith('core/tool-contract/'),allowlist:[]});
  expect(steps.importers,'core/tool-contract/contract (invokeChangeTx) gained an importer outside the kernel and the checkpoint').toEqual(['core/checkpoint/contract-path.ts']);
  // The run tool, and the retention tick, which reaches the record's expiry alone (slice S3a part 1).
  const path=runImportRatchet({root,scan,boundary:'core/checkpoint',allowedImporters:checkpoint,allowlist:[]});
  // Slice S3b: and the chat's change cards, which prepare and confirm (core/change-cards).
  // Slice S4: the agent runner prepares, commits and closes a mandate run's changes (core/agent-run/runner.ts) and digests
  // a run's input with the checkpoint's canonical JSON (core/agent-run/admit.ts).
  // Phase 1, P1-5: and the Payroll team's card to open a draft run (core/change-cards/start-run.ts).
  // Slice S7: and Today's card of a mandate run (core/agent-run/today.ts), which opens, confirms and declines it.
  expect(path.importers,'core/checkpoint gained a run-time importer').toEqual(['core/agent-run/admit.ts','core/agent-run/runner.ts',
   'core/agent-run/today.ts','core/change-cards/confirm.ts','core/change-cards/prepare.ts','core/change-cards/start-run.ts','core/tool-catalogue/fixed-tools.ts','scripts/ai-retention-runner.ts']);
  expect(readFileSync(root+'scripts/ai-retention-runner.ts','utf8').match(/core\/checkpoint\/[a-z-]+/g)).toEqual(['core/checkpoint/expiry']);
 });
 it('the catalogue\'s only run-time callers are the agent runner of slice S4 and the floating chat of P2-7',()=>{
  // Importers outside the catalogue itself: the agent runner (its runner and its grant) and, AI-native P2-7 (Ask on every
  // page, owner 22 December 2026), the floating chat's fixed tools in the Teras wiring. Nothing else.
  const result=runImportRatchet({root,scan,boundary:'core/tool-catalogue',allowedImporters:catalogue,allowlist:[]});
  expect([...result.importers].sort(),'core/tool-catalogue gained a run-time importer other than the agent runner (core/agent-run/grant.ts, runner.ts) and core/teras-wiring/fixed-tools.ts.')
   .toEqual(['core/agent-run/grant.ts','core/agent-run/runner.ts','core/teras-wiring/fixed-tools.ts']);
 });
 it('the harness, the Teras wiring and the app import none of them, but the floating chat\'s fixed tools reach the catalogue',()=>{
  const live=['core/harness','core/teras-wiring','app'];
  for(const entry of live)expect(statSync(new URL('../'+entry,import.meta.url)).isDirectory(),entry+' is where the live chat runs').toBe(true);
  for(const boundary of [...tools,'core/tool-catalogue','core/checkpoint']){
   const result=runImportRatchet({root,scan:live,boundary,allowedImporters:()=>false,allowlist:[]});
   // AI-native P2-7: one module of the wiring, loaded only for a switched-on company, opens the caller's tool session.
   expect(result.importers,boundary+' is imported by the live chat').toEqual(boundary==='core/tool-catalogue'?['core/teras-wiring/fixed-tools.ts']:[]);
  }
 });
 it('the kernel imports no pack: packs hand their contracts to it',()=>{
  const result=runImportRatchet({root,scan:['core/tool-contract'],boundary:'packs',allowedImporters:()=>false,allowlist:[]});
  expect(result.importers).toEqual([]);
 });
 it('the catalogue loads the packs\' contracts through the tools wiring alone, in its entry point',()=>{
  const result=runImportRatchet({root,scan:['core/tool-catalogue'],boundary:'packs',allowedImporters:()=>false,allowlist:[]});
  expect(result.importers).toEqual(['core/tool-catalogue/index.ts']);
  expect(readFileSync(new URL('../core/tool-catalogue/index.ts',import.meta.url),'utf8').match(/\.\.\/\.\.\/packs\/[^'"]+/g)).toEqual(['../../packs/register-tools']);
 });
});
