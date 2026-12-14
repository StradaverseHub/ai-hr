/** AI-native S6b part B (spec v33; ADR-0169 addendum of 14 December 2026) — the disclosure policy one harness turn reads
 * (core/harness/turn-disclosure.ts), against the real database and its row security:
 *  - it releases exactly the names of the tenant's types whose sensitive mark is cleared, in every form the product shows
 *    them (a leave type's localized names, a pay item's code and payslip label), and never a name a marked type also
 *    shows, another tenant's, or one it does not know;
 *  - the turn is strict when any company it may read is strict, by the caller's grants and the chat's company; a
 *    group-wide grant reaches every company;
 *  - a strict company in scope withholds every name of every record in that turn, both companies' alike, and the person
 *    reads the notice; turning it off sends the administered names again;
 *  - one tenant transaction of two statements per turn, the same for 3 types as for 300 and for any number of companies;
 *  - any read failure, or more names than a turn reads, is the closed policy: strict, no type name.
 * Fictional data only. */
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {eq} from 'drizzle-orm';
import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {createClaimItem,createClaimType} from '../core/claims';
import {createPayComponent,type PayComponentInput} from '../core/pay-components';
import {setAiStrictDisclosure} from '../core/ai-sensitivity';
import {TURN_DISCLOSURE_CLOSED,typeNameKey,type TurnDisclosure} from '../core/harness/disclosure';
import {readTurnDisclosure,turnCompanyScope} from '../core/harness/turn-disclosure';
import {HARNESS_SPEC} from '../core/harness/spec';
import {HARNESS_TEST_ONLY,runTurn} from '../core/harness/runner';
import {InMemoryTaskMemoryStore} from '../core/harness/memory';
import type {ToolProvider,ToolRun} from '../core/harness/tools';
import {FICTIONAL,fakeTools} from './harness-ratchet/fake-tools';
import {scriptedModel} from './harness-ratchet/scripted-model';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {isIdentityStatement,observeStatements} from './helpers/statement-observer';

const failure=vi.hoisted(()=>({names:false,strict:false,overCap:false}));
vi.mock('../core/ai-sensitivity',async importOriginal=>{
 const actual=await importOriginal<typeof import('../core/ai-sensitivity')>();
 return{...actual,
  readAiTypeNameMarksTx:async(...args:Parameters<typeof actual.readAiTypeNameMarksTx>)=>{
   if(failure.names)throw Error('Fictional read failure.');if(failure.overCap)return null;return actual.readAiTypeNameMarksTx(...args);},
  strictDisclosureForTurnTx:async(...args:Parameters<typeof actual.strictDisclosureForTurnTx>)=>{
   if(failure.strict)throw Error('Fictional read failure.');return actual.strictDisclosureForTurnTx(...args);}};
});

const payItem=(code:string):PayComponentInput=>({code,name:'Fictional '+code,label:'Fictional '+code+' label',kind:'allowance',includedInEpf:false,includedInSocsoEis:false,
 includedInPcb:false,includedInHrdfBase:false,isNonPayable:false,prorates:false});
const NOTICE=HARNESS_SPEC.disclosurePolicy.strictNotice;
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
  for(const name of ['Annual Leave','Fictional Open Leave','fictional  open LEAVE','Cuti Rekaan Terbuka','Fictional Open Claim','Fictional Open Item',
   'FIC_OPEN_PAY','Fictional FIC_OPEN_PAY','Fictional FIC_OPEN_PAY label'])expect(released(policy,name),name).toBe(true);
  for(const name of ['Fictional Wellbeing Leave','Cuti Rekaan Sejahtera','Fictional Held Claim','Fictional Twin Leave','Fictional Never Created'])expect(released(policy,name),name).toBe(false);
 },120_000);
 it('never include another tenant\'s cleared types',async()=>{
  const other=await seedBase();
  await owner.db.insert(schema.leaveType).values({tenantId:other.tenantId,code:'FIC_ELSEWHERE',name:'Fictional Elsewhere Leave',aiSensitive:false});
  expect(released(await readTurnDisclosure(adminCtx(other),{companyId:other.companyId}),'Fictional Elsewhere Leave')).toBe(true);
  expect(released(await readTurnDisclosure(firstAdmin,{companyId:b.companyId}),'Fictional Elsewhere Leave')).toBe(false);
 },120_000);
});

describe('whether a turn is strict',()=>{
 it('follows the companies the caller may read: the chat\'s company and each company a grant names, or all of them',async()=>{
  expect(turnCompanyScope(firstAdmin,b.companyId)).toEqual([b.companyId]);
  expect(turnCompanyScope(bothAdmin,second)?.sort()).toEqual([b.companyId,second].sort());
  expect(turnCompanyScope(secondAdmin,b.companyId)?.sort()).toEqual([b.companyId,second].sort());
  expect(turnCompanyScope(groupAdmin,b.companyId)).toBeNull();expect(turnCompanyScope(adminCtx(b),b.companyId)).toBeNull();
  const strict=async(ctx:SessionContext,companyId:string)=>(await readTurnDisclosure(ctx,{companyId})).strict;
  for(const [ctx,companyId] of [[firstAdmin,b.companyId],[secondAdmin,second],[bothAdmin,second],[groupAdmin,b.companyId]] as const)expect(await strict(ctx,companyId)).toBe(false);
  expect(await setAiStrictDisclosure(groupAdmin,b.companyId,true)).toEqual({previous:false,strict:true});
  expect(await strict(firstAdmin,b.companyId)).toBe(true);
  expect(await strict(secondAdmin,second)).toBe(false);
  // One strict company in scope is enough, whichever company the chat is in.
  expect(await strict(bothAdmin,second)).toBe(true);expect(await strict(secondAdmin,b.companyId)).toBe(true);
  expect(await strict(groupAdmin,second)).toBe(true);expect(await strict(adminCtx(b),second)).toBe(true);
  // The type names are read as before: a strict turn still sends a cleared type's name.
  expect(released(await readTurnDisclosure(firstAdmin,{companyId:b.companyId}),'Fictional Open Leave')).toBe(true);
 },120_000);
});

describe('a turn with a strict company in scope',()=>{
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
 it('withholds the names of both companies\' records, keeps the cleared type and holds the marked one, and the person reads the notice',async()=>{
  await setAiStrictDisclosure(groupAdmin,b.companyId,true);
  const {result,sent}=await ask(bothAdmin,second);
  expect(sent).not.toMatch(/First Company Mei|Second Company Raj/);expect(sent).not.toMatch(/wellbeing/i);expect(sent).toContain('Fictional Open Leave');
  expect(result.reply).toBe('Two people are away this week.\n\n'+NOTICE);
  expect(result.trace.privacy).toMatchObject({strict:true,failed:false});
  // The setting is per company: turned off, the administered names are sent again; the marked type still is not.
  await setAiStrictDisclosure(groupAdmin,b.companyId,false);
  const off=await ask(bothAdmin,second);
  expect(off.sent).toContain('Fictional First Company Mei');expect(off.sent).toContain('Fictional Second Company Raj');expect(off.sent).not.toMatch(/wellbeing/i);
  expect(off.result.reply).toBe('Two people are away this week.');
 },120_000);
});

describe('the read budget',()=>{
 it('is one tenant transaction of two statements, the same for 3 types and 1 company as for 300 types and 12 companies',async()=>{
  const small=await observeStatements(()=>readTurnDisclosure(bothAdmin,{companyId:second}));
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
 it('a turn whose read failed sends no name, cleared types included, and says so to the person',async()=>{
  failure.names=true;
  const model=scriptedModel([{calls:[{name:'who_is_away',args:{from:'2026-11-02',to:'2026-11-08'}}]},{final:{reply:'One person is away this week.',mode:'answer'}}]);
  const fake=fakeTools({admin:true,outputs:{who_is_away:()=>({ok:true,namesInScope:new Set([FICTIONAL.otherEmployment]),content:{ok:true,from:'2026-11-02',to:'2026-11-08',people:[
   {personName:'Fictional First Company Mei',employeeCode:'FX-0007',employmentIds:[FICTIONAL.otherEmployment],absences:[{leaveType:'Fictional Open Leave',status:'approved',startDate:'2026-11-05',endDate:'2026-11-05',days:1}]}]}})}});
  const result=await runTurn({enabled:HARNESS_TEST_ONLY,ctx:firstAdmin,conversationId:'conversation-s6b-db-closed',question:'Who is away this week?',scope:{companyId:b.companyId,locale:'en'},model,
   memory:new InMemoryTaskMemoryStore(),tools:async(ctx,scope,actions)=>({...await fake.provider(ctx,scope,actions),disclosure:await readTurnDisclosure(ctx,scope)}),clock:()=>new Date('2026-11-02T04:00:00Z')});
  const sent=JSON.stringify(model.requests.map(request=>request.messages));
  expect(sent).not.toContain('Fictional First Company Mei');expect(sent).not.toContain('Fictional Open Leave');
  expect(result.trace.privacy).toEqual({strict:true,failed:true,typeNames:0});expect(result.reply).toBe('One person is away this week.\n\n'+NOTICE);
 },120_000);
});
