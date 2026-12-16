/** AI-native S6b part B (spec v33; ADR-0169 addendum of 14 December 2026, amended after the part B review) — the
 * disclosure policy one harness turn reads (core/harness/turn-disclosure.ts), against the real database and its row
 * security:
 *  - it releases exactly the names of the tenant's types whose sensitive mark is cleared, in every form the product shows
 *    them (a leave type's code and localized names, a pay item's code and payslip label), and never a name a marked type
 *    also shows, another tenant's, or one it does not know;
 *  - the turn is strict when the chat's company is strict, or when the caller administers a strict company by the
 *    predicate that releases names (app.is_admin_for: an hr_admin or super_admin grant on the company, on an ancestor,
 *    or group-wide). An employee or manager grant releases no name, so it widens nothing, whatever its company;
 *  - S6b follow-up (15 December 2026): while any company of the tenant is strict, no turn releases a type name, strict
 *    or not, because a manager's team, a delegated approver's queue and a person's own other employments reach records
 *    of a strict company from a chat elsewhere. People's names keep the strict rule;
 *  - a strict turn withholds every name of every record and every type name, and flags the privacy notice; turning the
 *    setting off sends the administered names and the cleared type names again;
 *  - the real tool provider (nativeToolProvider) hands the turn that policy, and the context tools company_setup and
 *    setup_readiness screen their type names by it;
 *  - one tenant transaction of two statements per turn, the same for 3 types as for 300 and for any number of grants
 *    (one while a company is strict: the type names are then not read), and the type-name read is planned on the
 *    tenant indexes, not a scan of every tenant's types; the strict answer is one set-based statement (the read-cost
 *    ratchet: no per-company app.is_admin_for), tried against every strict company of a 70-company group, timed, and
 *    the same answer as app.is_admin_for for every grant shape and chat company;
 *  - any read failure, more names than a turn reads, or a chat company id that is empty or not well formed, is the
 *    closed policy: strict, no type name, the 'unavailable' notice, never the 'strict' one.
 * Fictional data only. */
import {readFileSync} from 'node:fs';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {eq,sql} from 'drizzle-orm';
import {PgDialect} from 'drizzle-orm/pg-core';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {createClaimItem,createClaimType} from '../core/claims';
import {createPayComponent,type PayComponentInput} from '../core/pay-components';
import {aiTypeNameMarksQuery,readTurnStrictnessTx,setAiStrictDisclosure,turnStrictnessQuery} from '../core/ai-sensitivity';
import {DisclosureLedger,discloseToolOutput,TURN_DISCLOSURE_CLOSED,typeNameKey,type TurnDisclosure} from '../core/harness/disclosure';
import {readTurnDisclosure} from '../core/harness/turn-disclosure';
import {HARNESS_TEST_ONLY,runTurn} from '../core/harness/runner';
import {InMemoryTaskMemoryStore} from '../core/harness/memory';
import {nativeToolProvider,type ToolProvider,type ToolRun} from '../core/harness/tools';
import {FICTIONAL,fakeTools} from './harness-ratchet/fake-tools';
import {scriptedModel} from './harness-ratchet/scripted-model';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {accessPrimitiveSites} from './helpers/read-cost-ratchet';
import {isIdentityStatement,observeStatements} from './helpers/statement-observer';

const failure=vi.hoisted(()=>({names:false,strict:false,overCap:false}));
vi.mock('../core/ai-sensitivity',async importOriginal=>{
 const actual=await importOriginal<typeof import('../core/ai-sensitivity')>();
 return{...actual,
  readAiTypeNameMarksTx:async(...args:Parameters<typeof actual.readAiTypeNameMarksTx>)=>{
   if(failure.names)throw Error('Fictional read failure.');if(failure.overCap)return null;return actual.readAiTypeNameMarksTx(...args);},
  readTurnStrictnessTx:async(...args:Parameters<typeof actual.readTurnStrictnessTx>)=>{
   if(failure.strict)throw Error('Fictional read failure.');return actual.readTurnStrictnessTx(...args);}};
});

const payItem=(code:string):PayComponentInput=>({code,name:'Fictional '+code,label:'Fictional '+code+' label',kind:'allowance',includedInEpf:false,includedInSocsoEis:false,
 includedInPcb:false,includedInHrdfBase:false,isNonPayable:false,prorates:false});
const released=(policy:TurnDisclosure,name:string)=>policy.releasedTypeNames.has(typeNameKey(name));

beforeAll(async()=>{await migrateTestDb();},600_000);
afterAll(closeAll);
afterEach(()=>{failure.names=false;failure.strict=false;failure.overCap=false;});

let b:Base,second:string,groupAdmin:SessionContext,firstAdmin:SessionContext,secondAdmin:SessionContext,bothAdmin:SessionContext;
beforeEach(async()=>{
 await resetDb();b=await seedBase();
 const admin=adminCtx(b);groupAdmin={...admin,grants:[{role:'hr_admin',companyId:null}]};
 const [company]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'Fictional Second Sdn Bhd'}).returning({id:schema.company.id});second=company.id;
 firstAdmin={...admin,grants:[{role:'hr_admin',companyId:b.companyId}]};secondAdmin={...admin,grants:[{role:'hr_admin',companyId:second}]};
 bothAdmin={...admin,grants:[{role:'hr_admin',companyId:b.companyId},{role:'hr_admin',companyId:second}]};
 // Leave types with their marks as the type screens store them; the base tenant's Annual Leave is cleared (test/harness.ts).
 await owner.db.insert(schema.leaveType).values([
  {tenantId:b.tenantId,code:'FIC_OPEN',name:'Fictional Open Leave',i18n:{ms:{name:'Cuti Rekaan Terbuka'}},aiSensitive:false},
  {tenantId:b.tenantId,code:'FIC_HELD',name:'Fictional Wellbeing Leave',i18n:{ms:{name:'Cuti Rekaan Sejahtera'}},aiSensitive:true},
  {tenantId:b.tenantId,code:'FIC_TWIN',name:'Fictional Twin Leave',aiSensitive:false}]);
 // Claim and pay types through their own services (every new type starts sensitive), then cleared or left as they are.
 const openClaim=await createClaimType(admin,{code:'FIC_OPEN',name:'Fictional Open Claim',defaultTaxable:false,requiresReceipt:false});
 await createClaimType(admin,{code:'FIC_HELD',name:'Fictional Held Claim',defaultTaxable:false,requiresReceipt:false});
 // A marked claim type showing the cleared leave type's name, in other letter case: the name is not released.
 await createClaimType(admin,{code:'FIC_TWIN',name:'FICTIONAL TWIN LEAVE',defaultTaxable:false,requiresReceipt:false});
 const openItem=await createClaimItem(admin,{claimTypeId:openClaim.id,code:'FIC_OPEN_ITEM',name:'Fictional Open Item'});
 const openPay=await createPayComponent(admin,payItem('FIC_OPEN_PAY'));
 await owner.db.update(schema.claimType).set({aiSensitive:false}).where(eq(schema.claimType.id,openClaim.id));
 await owner.db.update(schema.claimItem).set({aiSensitive:false}).where(eq(schema.claimItem.id,openItem.id));
 await owner.db.update(schema.payComponent).set({aiSensitive:false}).where(eq(schema.payComponent.id,openPay.id));
},120_000);

describe('the type names a turn may send',()=>{
 it('are exactly the names of types whose mark is cleared, in every form the product shows them',async()=>{
  const policy=await readTurnDisclosure(firstAdmin,{companyId:b.companyId});
  expect(policy).toMatchObject({strict:false,failed:false});
  for(const name of ['Annual Leave','Fictional Open Leave','FIC_OPEN','fictional  open LEAVE','Cuti Rekaan Terbuka','Fictional Open Claim','Fictional Open Item',
   'FIC_OPEN_PAY','Fictional FIC_OPEN_PAY','Fictional FIC_OPEN_PAY label'])expect(released(policy,name),name).toBe(true);
  for(const name of ['Fictional Wellbeing Leave','FIC_HELD','Cuti Rekaan Sejahtera','Fictional Held Claim','Fictional Twin Leave','Fictional Never Created'])expect(released(policy,name),name).toBe(false);
 },120_000);
 it('never include another tenant\'s cleared types',async()=>{
  const other=await seedBase();
  await owner.db.insert(schema.leaveType).values({tenantId:other.tenantId,code:'FIC_ELSEWHERE',name:'Fictional Elsewhere Leave',aiSensitive:false});
  expect(released(await readTurnDisclosure(adminCtx(other),{companyId:other.companyId}),'Fictional Elsewhere Leave')).toBe(true);
  expect(released(await readTurnDisclosure(firstAdmin,{companyId:b.companyId}),'Fictional Elsewhere Leave')).toBe(false);
 },120_000);
});

describe('whether a turn is strict',()=>{
 const strict=async(ctx:SessionContext,companyId:string)=>(await readTurnDisclosure(ctx,{companyId})).strict;
 async function employeeOf(grants:SessionContext['grants'],roles:string[]):Promise<SessionContext>{
  const userId=await createAppUser(b.tenantId,null,'employee');
  return{...adminCtx(b),userId,roles,grants} as SessionContext;
 }
 it('follows the chat\'s company and the companies the caller administers, by app.is_admin_for',async()=>{
  for(const [ctx,companyId] of [[firstAdmin,b.companyId],[secondAdmin,second],[bothAdmin,second],[groupAdmin,b.companyId]] as const)expect(await strict(ctx,companyId)).toBe(false);
  expect(await setAiStrictDisclosure(groupAdmin,b.companyId,true)).toEqual({previous:false,strict:true});
  // The chat's own company.
  expect(await strict(firstAdmin,b.companyId)).toBe(true);expect(await strict(secondAdmin,b.companyId)).toBe(true);
  // Another company the caller administers, by a company grant or a group-wide one.
  expect(await strict(bothAdmin,second)).toBe(true);expect(await strict(groupAdmin,second)).toBe(true);expect(await strict(adminCtx(b),second)).toBe(true);
  // An administrator of the other company only, chatting there, is not affected.
  expect(await strict(secondAdmin,second)).toBe(false);
  // S6b follow-up: while a company of the tenant is strict, no turn releases a type name, the non-strict one included.
  const elsewhere=await readTurnDisclosure(secondAdmin,{companyId:second});
  expect(elsewhere).toMatchObject({strict:false,failed:false});expect(elsewhere.releasedTypeNames.size).toBe(0);
  expect(released(elsewhere,'Fictional Open Leave')).toBe(false);expect(released(elsewhere,'Annual Leave')).toBe(false);
 },120_000);
 it('counts only the grants that release names: an employee grant, group-wide or not, widens nothing',async()=>{
  await setAiStrictDisclosure(groupAdmin,b.companyId,true);
  // An employee of a non-strict company, in a group that has one strict company (assignRoleTx stores employee and manager
  // grants with no company).
  const employee=await employeeOf([{role:'employee',companyId:null}],['employee']);
  expect(await strict(employee,second)).toBe(false);expect(await strict(employee,b.companyId)).toBe(true);
  const manager=await employeeOf([{role:'employee',companyId:null},{role:'manager',companyId:null}],['employee','manager']);
  expect(await strict(manager,second)).toBe(false);
  // An employee who also administers the non-strict company keeps its names; one who administers the strict one does not.
  const secondHr=await employeeOf([{role:'employee',companyId:null},{role:'hr_admin',companyId:second}],['employee','hr_admin']);
  expect(await strict(secondHr,second)).toBe(false);
  const firstHr=await employeeOf([{role:'employee',companyId:null},{role:'hr_admin',companyId:b.companyId}],['employee','hr_admin']);
  expect(await strict(firstHr,second)).toBe(true);
 },120_000);
 it('reaches a strict subsidiary through a grant on its parent, as M15 releases its names',async()=>{
  const [child]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'Fictional Child Sdn Bhd',parentCompanyId:second}).returning({id:schema.company.id});
  expect(await strict(secondAdmin,second)).toBe(false);
  await setAiStrictDisclosure(groupAdmin,child.id,true);
  // The grant names the parent only; app.is_admin_for admits the child, so the parent's chat is strict.
  expect(await strict(secondAdmin,second)).toBe(true);expect(await strict(secondAdmin,child.id)).toBe(true);
  // An administrator of an unrelated company is not affected, nor is an employee chatting in the parent.
  expect(await strict(firstAdmin,b.companyId)).toBe(false);
  expect(await strict(await employeeOf([{role:'employee',companyId:null}],['employee']),second)).toBe(false);
 },120_000);
});

describe('a strict turn, read from the database',()=>{
 /** The turn's tools are fictional; its disclosure policy is read from the database for the real caller and scope. */
 const readPolicy=(base:ToolProvider):ToolProvider=>async(ctx,scope,actions)=>({...await base(ctx,scope,actions),disclosure:await readTurnDisclosure(ctx,scope)});
 const otherEmployment='66666666-6666-4666-8666-666666666666';
 const away=():ToolRun=>({ok:true,namesInScope:new Set([FICTIONAL.otherEmployment,otherEmployment]),content:{ok:true,from:'2026-11-02',to:'2026-11-08',people:[
  {personName:'Fictional First Company Mei',employeeCode:'FX-0007',employmentIds:[FICTIONAL.otherEmployment],absences:[{leaveType:'Fictional Open Leave',status:'approved',startDate:'2026-11-05',endDate:'2026-11-05',days:1}]},
  {personName:'Fictional Second Company Raj',employeeCode:'FX-0008',employmentIds:[otherEmployment],absences:[{leaveType:'Fictional Wellbeing Leave',status:'approved',startDate:'2026-11-05',endDate:'2026-11-05',days:1}]}]}});
 async function ask(ctx:SessionContext,companyId:string){
  const model=scriptedModel([{calls:[{name:'who_is_away',args:{from:'2026-11-02',to:'2026-11-08'}}]},{final:{reply:'Two people are away this week.',mode:'answer'}}]);
  const tools=readPolicy(fakeTools({admin:true,outputs:{who_is_away:away}}).provider);
  const result=await runTurn({enabled:HARNESS_TEST_ONLY,ctx,conversationId:'conversation-s6b-db',question:'Who is away this week?',scope:{companyId,locale:'en'},model,
   memory:new InMemoryTaskMemoryStore(),tools,clock:()=>new Date('2026-11-02T04:00:00Z')});
  return{result,sent:JSON.stringify(model.requests.map(request=>request.messages))};
 }
 it('withholds the names of both companies\' records and every type name, and flags the notice',async()=>{
  await setAiStrictDisclosure(groupAdmin,b.companyId,true);
  const {result,sent}=await ask(bothAdmin,second);
  expect(sent).toContain('Who is away this week?');
  expect(sent).not.toMatch(/First Company Mei|Second Company Raj|Fictional Open Leave|wellbeing/i);
  expect(result.reply).toBe('Two people are away this week.');expect(result.privacyNotice).toBe('strict');
  expect(result.trace.privacy).toMatchObject({strict:true,failed:false,notice:'strict'});
  // The setting is per company: turned off, the administered names and the cleared type are sent again; the marked type still is not.
  await setAiStrictDisclosure(groupAdmin,b.companyId,false);
  const off=await ask(bothAdmin,second);
  expect(off.sent).toContain('Fictional First Company Mei');expect(off.sent).toContain('Fictional Second Company Raj');expect(off.sent).toContain('Fictional Open Leave');
  expect(off.sent).not.toMatch(/wellbeing/i);
  expect(off.result.reply).toBe('Two people are away this week.');expect(off.result.privacyNotice).toBeNull();
 },120_000);
});

describe('a strict company elsewhere in the tenant (S6b follow-up)',()=>{
 // The chat is in the non-strict company (`second`); the base company is strict. Each caller reads a record of the strict
 // company from there, through a read with no company filter. The cleared type 'Fictional Open Leave' would be sent
 // without the follow-up; now no type name leaves while a company of the tenant is strict. The turn is not strict, so
 // there is no notice, and people's names follow the strict rule as before.
 async function personOf(grants:SessionContext['grants'],roles:string[]):Promise<SessionContext>{
  const userId=await createAppUser(b.tenantId,null,'employee');
  return{...adminCtx(b),userId,roles,grants} as SessionContext;
 }
 async function ask(ctx:SessionContext,question:string,tool:string,output:()=>ToolRun){
  const model=scriptedModel([{calls:[{name:tool,args:tool==='who_is_away'?{from:'2026-11-02',to:'2026-11-08'}:{}}]},{final:{reply:'Here is what I found.',mode:'answer'}}]);
  const fake=fakeTools({outputs:{[tool]:output}});
  // As the real provider binds it (core/harness/tools.ts): the queue is disclosed under its declared entity.
  const tools:ToolProvider=async(c,scope,actions)=>{const prepared=await fake.provider(c,scope,actions);
   return{...prepared,bindings:prepared.bindings.map(binding=>binding.name==='approval_queue'?{...binding,entity:'approval_queue' as const}:binding),disclosure:await readTurnDisclosure(c,scope)};};
  const result=await runTurn({enabled:HARNESS_TEST_ONLY,ctx,conversationId:'conversation-s6b-elsewhere',question,scope:{companyId:second,locale:'en'},model,
   memory:new InMemoryTaskMemoryStore(),tools,
   clock:()=>new Date('2026-11-02T04:00:00Z')});
  expect(result.trace.calls.map(call=>[call.tool,call.status])).toEqual([[tool,'ok']]);
  return{result,sent:JSON.stringify(model.requests.map(request=>request.messages))};
 }
 const reportElsewhere=(namesInScope:readonly string[]=[]):ToolRun=>({ok:true,namesInScope:new Set(namesInScope),content:{ok:true,from:'2026-11-02',to:'2026-11-08',people:[
  {personName:'Fictional Strict Company Report',employeeCode:'FX-0201',employmentIds:[FICTIONAL.otherEmployment],absences:[{leaveType:'Fictional Open Leave',status:'approved',startDate:'2026-11-05',endDate:'2026-11-05',days:1}]}]}});
 /** Not strict, no notice, the cleared type withheld; turned off, the same turn sends the type. */
 async function holdsTypeWhileStrict(ctx:SessionContext,question:string,tool:string,output:()=>ToolRun){
  await setAiStrictDisclosure(groupAdmin,b.companyId,true);
  const policy=await readTurnDisclosure(ctx,{companyId:second});
  expect(policy).toMatchObject({strict:false,failed:false});expect(policy.releasedTypeNames.size).toBe(0);
  const held=await ask(ctx,question,tool,output);
  expect(held.sent).toContain(question);expect(held.sent).not.toContain('Fictional Open Leave');
  expect(held.result.privacyNotice).toBeNull();expect(held.result.trace.privacy).toMatchObject({strict:false,failed:false,notice:null});
  await setAiStrictDisclosure(groupAdmin,b.companyId,false);
  const open=await ask(ctx,question,tool,output);
  expect(open.sent).toContain('Fictional Open Leave');expect(open.result.privacyNotice).toBeNull();
  return{held,open};
 }
 it('a manager in a non-strict company: a direct report employed by the strict company is away, and the type is not sent',async()=>{
  const manager=await personOf([{role:'employee',companyId:null},{role:'manager',companyId:null}],['employee','manager']);
  const {held,open}=await holdsTypeWhileStrict(manager,'Who in my team is away this week?','who_is_away',()=>reportElsewhere());
  // A manager administers no one: the report's name is a placeholder either way, as before.
  for(const run of [held,open])expect(run.sent).not.toContain('Fictional Strict Company Report');
 },180_000);
 it('people\'s names keep the strict rule: an administrator of the non-strict company still names the people it administers',async()=>{
  await setAiStrictDisclosure(groupAdmin,b.companyId,true);
  const held=await ask(secondAdmin,'Who is away this week?','who_is_away',()=>reportElsewhere([FICTIONAL.otherEmployment]));
  expect(held.sent).toContain('Fictional Strict Company Report');expect(held.sent).not.toContain('Fictional Open Leave');
  expect(held.result.privacyNotice).toBeNull();
 },120_000);
 it('an employee with an employment in the strict company and one in the non-strict company: no type name of either',async()=>{
  const employee=await personOf([{role:'employee',companyId:null}],['employee']);
  const balances=():ToolRun=>({ok:true,content:{ok:true,employments:[
   {employmentId:FICTIONAL.ownEmployment,company:'Fictional Second Sdn Bhd',balances:[{leaveTypeId:FICTIONAL.leaveType,leaveType:'Annual Leave',accrued:14,taken:2,pending:0,available:12,sharedPoolName:null,balance:12,notShown:[]}]},
   {employmentId:FICTIONAL.otherEmployment,company:'Fictional Strict Sdn Bhd',balances:[{leaveTypeId:FICTIONAL.leaveType,leaveType:'Fictional Open Leave',accrued:3,taken:0,pending:0,available:3,sharedPoolName:null,balance:3,notShown:[]}]}]}});
  const {held,open}=await holdsTypeWhileStrict(employee,'How much leave do I have?','my_leave_balances',balances);
  expect(held.sent).not.toContain('Annual Leave');expect(open.sent).toContain('Annual Leave');
 },180_000);
 it('a delegated approver: a request from the strict company waits in the queue, and its type is not sent',async()=>{
  const approver=await personOf([{role:'employee',companyId:null}],['employee']);
  const queue=():ToolRun=>({ok:true,content:{total:1,groups:[{kind:'leave',count:1,href:'/approvals',reviewAction:'approvals.leave.decide'}],
   leaveRequests:[{request:1,applicant:'Fictional Delegating Applicant',leaveType:'Fictional Open Leave',days:1,starts:'next_week',startDate:'2026-11-09',endDate:'2026-11-09'}],
   leaveRequestsNotListed:0,decide:'approvals.leave.decide'}});
  const {held}=await holdsTypeWhileStrict(approver,'What is waiting for my approval?','approval_queue',queue);
  expect(held.sent).not.toContain('Fictional Delegating Applicant');
 },180_000);
});

describe('the real tool provider',()=>{
 it('hands the turn the policy it read, and company_setup and setup_readiness send a cleared type and withhold a marked one',async()=>{
  const scope={companyId:b.companyId,locale:'en'};
  const provider=await nativeToolProvider(groupAdmin,scope,false);
  expect(provider.disclosure).toMatchObject({strict:false,failed:false});
  expect(released(provider.disclosure,'Fictional Open Leave')).toBe(true);expect(released(provider.disclosure,'Fictional Wellbeing Leave')).toBe(false);
  const setup=provider.bindings.find(binding=>binding.name==='company_setup'),readiness=provider.bindings.find(binding=>binding.name==='setup_readiness');
  expect(setup?.entity).toBeNull();expect(readiness?.entity).toBeNull();
  // The owners' own output names the marked type: the screen, not the source, keeps it from the model.
  const raw=[await setup!.run({}),await readiness!.run({})];
  for(const run of raw){expect(run.ok).toBe(true);expect(JSON.stringify(run.content)).toContain('Fictional Wellbeing Leave');}
  const ledger=new DisclosureLedger('me');
  const disclosed=JSON.stringify(raw.map((run,index)=>discloseToolOutput(index===0?'company_setup':'setup_readiness',null,run.content,ledger,{disclosure:provider.disclosure}).value));
  expect(disclosed).toContain('Fictional Open Leave');expect(disclosed).toContain('FIC_OPEN');expect(disclosed).not.toMatch(/wellbeing|FIC_HELD/i);

  // The same through a whole turn, with the provider the runner uses by default.
  const turn=async()=>{
   const model=scriptedModel([{calls:[{name:'company_setup'},{name:'setup_readiness'}]},{final:{reply:'Your leave types are listed above.',mode:'answer'}}]);
   const result=await runTurn({enabled:HARNESS_TEST_ONLY,ctx:groupAdmin,conversationId:'conversation-s6b-native',question:'What leave types do we have?',scope,model,
    memory:new InMemoryTaskMemoryStore(),tools:nativeToolProvider,clock:()=>new Date('2026-11-02T04:00:00Z')});
   return{result,sent:JSON.stringify(model.requests.map(request=>request.messages))};
  };
  const open=await turn();
  expect(open.result.trace.calls.map(call=>[call.tool,call.status])).toEqual([['company_setup','ok'],['setup_readiness','ok']]);
  expect(open.sent).toContain('Fictional Open Leave');expect(open.sent).not.toMatch(/wellbeing|FIC_HELD/i);expect(open.result.privacyNotice).toBeNull();
  await setAiStrictDisclosure(groupAdmin,b.companyId,true);
  const strictTurn=await turn();
  expect(strictTurn.result.trace.calls.map(call=>call.status)).toEqual(['ok','ok']);
  expect(strictTurn.sent).not.toMatch(/Fictional Open Leave|FIC_OPEN\b|wellbeing|FIC_HELD/i);expect(strictTurn.result.privacyNotice).toBe('strict');
 },180_000);
});

describe('the read budget',()=>{
 it('is one tenant transaction of two statements, the same for 3 types and 1 grant as for 300 types and 12 grants',async()=>{
  const small=await observeStatements(()=>readTurnDisclosure(firstAdmin,{companyId:b.companyId}));
  await owner.db.insert(schema.leaveType).values(Array.from({length:300},(_,index)=>({tenantId:b.tenantId,code:'FIC_BULK_'+index,name:'Fictional Bulk Leave '+index,aiSensitive:index%2===0})));
  const companies=await owner.db.insert(schema.company).values(Array.from({length:10},(_,index)=>({tenantId:b.tenantId,legalName:'Fictional Bulk Company '+index}))).returning({id:schema.company.id});
  const wide:SessionContext={...bothAdmin,grants:[...bothAdmin.grants!,...companies.map(row=>({role:'hr_admin' as const,companyId:row.id}))]};
  const large=await observeStatements(()=>readTurnDisclosure(wide,{companyId:second}));
  console.log('S6B_TURN_READ_BUDGET '+JSON.stringify({small:{transactions:small.transactions,statements:small.statements.length},large:{transactions:large.transactions,statements:large.statements.length}}));
  for(const run of [small,large]){
   expect(run.transactions).toBe(1);
   expect(run.statements.filter(statement=>!isIdentityStatement(statement.sql))).toHaveLength(2);
   expect(run.statements).toHaveLength(3);
   expect(run.result.failed).toBe(false);
  }
  expect(released(large.result,'Fictional Bulk Leave 1')).toBe(true);expect(released(large.result,'Fictional Bulk Leave 2')).toBe(false);
 },120_000);
 it('answers strict in one set-based statement tried against every strict company of a 70-company group',async()=>{
  // Ten parent companies with six subsidiaries each (70). The subsidiaries of the first six parents are strict (36).
  // The caller holds company grants on the last four parents and on two of their subsidiaries: no strict company is
  // theirs, so the answer has to try every grant, ancestors included, against all 36 before it says not strict.
  const parents=await owner.db.insert(schema.company).values(Array.from({length:10},(_,index)=>({tenantId:b.tenantId,legalName:'Fictional Parent '+index}))).returning({id:schema.company.id});
  const children:string[][]=[];
  for(const [index,parent] of parents.entries())
   children.push((await owner.db.insert(schema.company).values(Array.from({length:6},(_,child)=>({tenantId:b.tenantId,legalName:`Fictional Parent ${index} Child ${child}`,parentCompanyId:parent.id})))
    .returning({id:schema.company.id})).map(row=>row.id));
  for(const ids of children.slice(0,6))for(const id of ids)await setAiStrictDisclosure(groupAdmin,id,true);
  const caller:SessionContext={...adminCtx(b),grants:[...parents.slice(6).map(row=>({role:'hr_admin' as const,companyId:row.id})),
   {role:'hr_admin',companyId:children[8][0]},{role:'hr_admin',companyId:children[9][5]}]};
  const chat=parents[7].id;
  const read=await observeStatements(()=>withTenant(caller,tx=>readTurnStrictnessTx(tx,chat)));
  expect(read.result).toEqual({strict:false,anyStrict:true});
  expect(read.statements.filter(statement=>!isIdentityStatement(statement.sql))).toHaveLength(1);
  expect(read.transactions).toBe(1);
  type Plan={'Execution Time':number;'Planning Time':number};
  const [row]=await withTenant(caller,tx=>tx.execute<Record<string,unknown>>(sql`explain (analyze, format json) ${turnStrictnessQuery(chat)}`));
  const raw=row?.['QUERY PLAN'],plan=((typeof raw==='string'?JSON.parse(raw):raw) as Plan[])[0];
  console.log('S6B_STRICT_READ '+JSON.stringify({companies:70,strict:36,grants:caller.grants!.length,roundTripMs:Math.round(read.ms*100)/100,
   executionMs:Math.round(plan['Execution Time']*100)/100,planningMs:Math.round(plan['Planning Time']*100)/100}));
  // A first, generous ceiling until the runner's value is recorded from the S6B_STRICT_READ line.
  expect(plan['Execution Time']).toBeLessThan(1000);
  // A grant on a strict subsidiary's parent makes the same chat strict, in the same one statement.
  const parentGrant:SessionContext={...caller,grants:[...caller.grants!,{role:'hr_admin',companyId:parents[2].id}]};
  const strict=await observeStatements(()=>withTenant(parentGrant,tx=>readTurnStrictnessTx(tx,chat)));
  expect(strict.result).toEqual({strict:true,anyStrict:true});
  expect(strict.statements.filter(statement=>!isIdentityStatement(statement.sql))).toHaveLength(1);
  // The whole turn read: with a company strict it releases no type name, so it does not read them (one statement).
  const turn=await observeStatements(()=>readTurnDisclosure(caller,{companyId:chat}));
  expect(turn.statements.filter(statement=>!isIdentityStatement(statement.sql))).toHaveLength(1);
  expect(turn.result).toMatchObject({strict:false,failed:false});expect(turn.result.releasedTypeNames.size).toBe(0);

  // The ratchet fix (15 December 2026): the statement is set-based, and its answer is app.is_admin_for's. Over the same
  // group, with a root above the first parent (a grant two levels up), every grant shape and chat company gives the
  // answer the per-company predicate gives, computed here the old way, beside an expected value set out by hand.
  expect(accessPrimitiveSites('core/ai-sensitivity.ts',readFileSync('core/ai-sensitivity.ts','utf8'))).toEqual([]);
  const sqlText=new PgDialect().sqlToQuery(turnStrictnessQuery(chat)).sql;
  expect(sqlText).toContain('app.current_grants()');expect(sqlText).toContain('app.is_company_descendant(s.id, a.company_id)');
  const [root]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'Fictional Group Root'}).returning({id:schema.company.id});
  await owner.db.update(schema.company).set({parentCompanyId:root.id}).where(eq(schema.company.id,parents[0].id));
  const shape=async(grants:SessionContext['grants'],roles:string[]):Promise<SessionContext>=>({...adminCtx(b),userId:await createAppUser(b.tenantId,null,'employee'),roles,grants} as SessionContext);
  const shapes:Record<string,SessionContext>={
   companyGrantsOutside:caller,
   parentOfStrict:parentGrant,
   rootTwoLevelsUp:await shape([{role:'hr_admin',companyId:root.id}],['hr_admin']),
   onStrictChild:await shape([{role:'hr_admin',companyId:children[3][2]}],['hr_admin']),
   groupWide:await shape([{role:'hr_admin',companyId:null}],['hr_admin']),
   superAdminOnParent:await shape([{role:'super_admin',companyId:parents[4].id}],['super_admin']),
   superAdminOutside:await shape([{role:'super_admin',companyId:parents[9].id}],['super_admin']),
   employeeOnly:await shape([{role:'employee',companyId:null}],['employee']),
   employeePlusAdminOfStrict:await shape([{role:'employee',companyId:null},{role:'hr_admin',companyId:children[5][5]}],['employee','hr_admin']),
   employeePlusAdminOutside:await shape([{role:'employee',companyId:null},{role:'hr_admin',companyId:parents[8].id}],['employee','hr_admin']),
   otherRolesOnStrict:await shape([{role:'manager',companyId:children[0][0]},{role:'payroll_partner',companyId:parents[1].id},{role:'employee',companyId:parents[2].id}],['manager','payroll_partner','employee']),
   noGrants:await shape([],['employee']),
  };
  // Strict for parents[7]'s chat (not strict itself, and no strict company beneath it).
  const expected:Record<string,boolean>={companyGrantsOutside:false,parentOfStrict:true,rootTwoLevelsUp:true,onStrictChild:true,groupWide:true,
   superAdminOnParent:true,superAdminOutside:false,employeeOnly:false,employeePlusAdminOfStrict:true,employeePlusAdminOutside:false,otherRolesOnStrict:false,noGrants:false};
  const chats=[parents[7].id,children[0][0],parents[0].id,root.id,b.companyId];
  let compared=0;
  for(const [name,ctx] of Object.entries(shapes))for(const companyId of chats){
   const [answer,legacy]=await withTenant(ctx,async tx=>{
    const now=await readTurnStrictnessTx(tx,companyId);
    const [row]=await tx.execute<{strict:boolean}>(sql`select exists(select 1 from unnest(app.ai_strict_disclosure_companies(null::uuid[])) as s(id)
     where s.id = ${companyId}::uuid or app.is_admin_for(s.id) is true) as strict`);
    return [now,row?.strict] as const;});
   expect(typeof legacy,name).toBe('boolean');
   expect(answer,`${name} in ${companyId}`).toEqual({strict:legacy,anyStrict:true});
   if(companyId===parents[7].id)expect(answer.strict,name).toBe(expected[name]);
   if(companyId===children[0][0])expect(answer.strict,name).toBe(true);
   compared++;
  }
  expect(compared).toBe(Object.keys(expected).length*chats.length);
 },300_000);
 it('reads leave types and claim items on their tenant indexes, not by scanning every tenant\'s types',async()=>{
  // Another tenant with many types, as a shared installation has: 20,000 leave types and 20,000 claim items.
  const other=await seedBase(),otherAdmin=adminCtx(other);
  const otherClaim=await createClaimType(otherAdmin,{code:'FIC_SCAN',name:'Fictional Scan Claim',defaultTaxable:false,requiresReceipt:false});
  for(let start=0;start<20_000;start+=4_000){
   await owner.db.insert(schema.leaveType).values(Array.from({length:4_000},(_,index)=>({tenantId:other.tenantId,code:'FIC_SCAN_'+(start+index),name:'Fictional Scan Leave '+(start+index),aiSensitive:false})));
   await owner.db.insert(schema.claimItem).values(Array.from({length:4_000},(_,index)=>({tenantId:other.tenantId,claimTypeId:otherClaim.id,code:'FIC_SCAN_ITEM_'+(start+index),name:'Fictional Scan Item '+(start+index)})));
  }
  await owner.db.execute(sql`analyze public.leave_type, public.claim_item, public.claim_type, public.pay_component`);
  type PlanNode={'Node Type':string;'Relation Name'?:string;'Index Name'?:string;Plans?:PlanNode[]};
  const [row]=await withTenant(firstAdmin,tx=>tx.execute<Record<string,unknown>>(sql`explain (format json) ${aiTypeNameMarksQuery(b.tenantId)}`));
  const raw=row?.['QUERY PLAN'],plan=(typeof raw==='string'?JSON.parse(raw):raw) as {Plan:PlanNode}[];
  const scans:{node:string;relation:string;index:string|null}[]=[];
  const visit=(node:PlanNode)=>{if(node['Relation Name'])scans.push({node:node['Node Type'],relation:node['Relation Name'],index:node['Index Name']??null});node.Plans?.forEach(visit);};
  visit(plan[0].Plan);
  console.log('S6B_TYPE_NAME_PLAN '+JSON.stringify(scans));
  for(const table of ['leave_type','claim_item']){
   const onTable=scans.filter(scan=>scan.relation===table);
   expect(onTable.length,table).toBeGreaterThan(0);
   expect(onTable.filter(scan=>scan.node==='Seq Scan'),table).toEqual([]);
  }
  // The answer is unchanged: this tenant's names only.
  const policy=await readTurnDisclosure(firstAdmin,{companyId:b.companyId});
  expect(released(policy,'Fictional Open Leave')).toBe(true);expect(released(policy,'Fictional Scan Leave 7')).toBe(false);
 },300_000);
});

describe('fail closed',()=>{
 it('makes the turn strict and releases no type name when either read fails or the catalogue is over the bound',async()=>{
  for(const fault of ['names','strict','overCap'] as const){
   failure[fault]=true;
   const policy=await readTurnDisclosure(firstAdmin,{companyId:b.companyId});
   expect(policy,fault).toBe(TURN_DISCLOSURE_CLOSED);expect(released(policy,'Annual Leave'),fault).toBe(false);
   failure[fault]=false;
  }
  expect(await readTurnDisclosure(firstAdmin,{companyId:b.companyId})).toMatchObject({strict:false,failed:false});
 },120_000);
 it('treats an empty or malformed chat company as a failed read, so the notice never says the setting is on',async()=>{
  for(const companyId of ['','not-a-company',b.companyId+'x']){
   const read=await observeStatements(()=>readTurnDisclosure(firstAdmin,{companyId}));
   expect(read.result,JSON.stringify(companyId)).toBe(TURN_DISCLOSURE_CLOSED);
   // Refused before any statement.
   expect(read.statements.filter(statement=>!isIdentityStatement(statement.sql)),JSON.stringify(companyId)).toHaveLength(0);
  }
  await expect(withTenant(firstAdmin,tx=>readTurnStrictnessTx(tx,''))).rejects.toBeInstanceOf(RangeError);
  // As the launcher sends it when the chat names no company (app/assistant/launcher-actions.ts).
  const model=scriptedModel([{calls:[{name:'who_is_away',args:{from:'2026-11-02',to:'2026-11-08'}}]},{final:{reply:'One person is away this week.',mode:'answer'}}]);
  const fake=fakeTools({admin:true});
  const result=await runTurn({enabled:HARNESS_TEST_ONLY,ctx:firstAdmin,conversationId:'conversation-s6b-db-empty',question:'Who is away this week?',scope:{companyId:'',locale:'en'},model,
   memory:new InMemoryTaskMemoryStore(),tools:async(ctx,scope,actions)=>({...await fake.provider(ctx,scope,actions),disclosure:await readTurnDisclosure(ctx,scope)}),clock:()=>new Date('2026-11-02T04:00:00Z')});
  expect(result.trace.privacy).toMatchObject({strict:true,failed:true,notice:'unavailable'});expect(result.privacyNotice).toBe('unavailable');
 },120_000);
 it('a turn whose read failed sends no name, cleared types included, and flags that the settings could not be checked',async()=>{
  failure.names=true;
  const model=scriptedModel([{calls:[{name:'who_is_away',args:{from:'2026-11-02',to:'2026-11-08'}}]},{final:{reply:'One person is away this week.',mode:'answer'}}]);
  const fake=fakeTools({admin:true,outputs:{who_is_away:()=>({ok:true,namesInScope:new Set([FICTIONAL.otherEmployment]),content:{ok:true,from:'2026-11-02',to:'2026-11-08',people:[
   {personName:'Fictional First Company Mei',employeeCode:'FX-0007',employmentIds:[FICTIONAL.otherEmployment],absences:[{leaveType:'Fictional Open Leave',status:'approved',startDate:'2026-11-05',endDate:'2026-11-05',days:1}]}]}})}});
  const result=await runTurn({enabled:HARNESS_TEST_ONLY,ctx:firstAdmin,conversationId:'conversation-s6b-db-closed',question:'Who is away this week?',scope:{companyId:b.companyId,locale:'en'},model,
   memory:new InMemoryTaskMemoryStore(),tools:async(ctx,scope,actions)=>({...await fake.provider(ctx,scope,actions),disclosure:await readTurnDisclosure(ctx,scope)}),clock:()=>new Date('2026-11-02T04:00:00Z')});
  const sent=JSON.stringify(model.requests.map(request=>request.messages));
  expect(sent).not.toContain('Fictional First Company Mei');expect(sent).not.toContain('Fictional Open Leave');
  expect(result.trace.privacy).toEqual({strict:true,failed:true,typeNames:0,notice:'unavailable'});
  expect(result.reply).toBe('One person is away this week.');expect(result.privacyNotice).toBe('unavailable');
 },120_000);
});
