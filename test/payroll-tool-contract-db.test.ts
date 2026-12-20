/** AI-native rebuild, phase 1 — the Payroll contracts on the real payroll service, as real fixture users on fictional data.
 *
 *  1. Opening a month's run: nothing is written before confirm; it is a draft for the whole company and pays nobody; a
 *     second one, a month opened elsewhere after the card was drawn, a closed month and a company with no payroll cycle
 *     are refused; and a person who does not run payroll cannot prepare it.
 *  2. The reads answer an administrator with names held and no amount, refuse a company the caller does not run payroll
 *     for instead of answering "nothing there", and give a person their own pay date only. */
import {randomUUID} from 'node:crypto';
import {eq} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import * as schema from '../db/schema';
import type {SessionContext} from '../db/client';
import {hireEmployee} from '../core/org';
import {grantAssistant} from '../core/assistant-grant';
import {confirmContractChange} from '../core/checkpoint/contract-path';
import {openToolSession,runTool,type FixedToolReply} from '../core/tool-catalogue';
import {invokeRead,revealHeld,revealInProduct,toolByName,type HeldValue,type ToolContract} from '../core/tool-contract';
import {createBatch,seedPayrollCycleCatalog} from '../packs/payroll/service';
import {adminCtx,closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';

type Role='employee'|'manager'|'hr_admin';
type Login={employmentId:string;ctx:SessionContext};
const START='payroll.start_run',MONTH='2026-05';
let b:Base,hr:Login,worker:Login;
const group=()=>({...adminCtx(b),grants:[{role:'hr_admin' as const,companyId:null}]});

async function login(name:string,role:Role):Promise<Login>{
 const hired=await hireEmployee(group(),{person:{fullName:name,primaryEmail:randomUUID()+'@fixture.test'},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:'2020-01-01'});
 const userId=await createAppUser(b.tenantId,hired.personId,role);
 await grantAssistant(group(),{appUserId:userId});
 return {employmentId:hired.employmentId,ctx:{...await entitledCtx(b,[role]),userId,personId:hired.personId,roles:[role],grants:[{role,companyId:null}]} as SessionContext};
}
const contract=(name:string):ToolContract=>{const found=toolByName(name);if(!found)throw Error('no contract named '+name);return found;};
const prepare=async(who:Login,input:Record<string,unknown>={})=>runTool(await openToolSession(who.ctx,{companyId:b.companyId,run:{runId:randomUUID()}}),
 {name:START,input:{companyId:b.companyId,payPeriod:MONTH,...input}});
const cardOf=(reply:FixedToolReply):string=>{
 if(!reply.ok||reply.tool!=='run')throw Error('expected a card, got '+JSON.stringify(reply));
 return revealHeld(reply.card as HeldValue) as string;
};
const confirm=(who:Login,card:string)=>confirmContractChange(who.ctx,contract(START),card,randomUUID(),{});
const runs=()=>owner.db.select({id:schema.payrollBatch.id,status:schema.payrollBatch.status,runType:schema.payrollBatch.runType,payPeriod:schema.payrollBatch.payPeriod,
 batchDate:schema.payrollBatch.batchDate,scope:schema.payrollBatch.scope,cycleId:schema.payrollBatch.payrollCycleId}).from(schema.payrollBatch).where(eq(schema.payrollBatch.tenantId,b.tenantId));

beforeAll(async()=>{vi.stubEnv('AI_CONFIG_SECRET','fictional-payroll-contract-storage-passphrase-12345');await migrateTestDb();},120_000);
afterAll(async()=>{vi.unstubAllEnvs();await closeAll();});
beforeEach(async()=>{
 await resetDb();
 b=await seedBase();
 for(const code of ['assistant','payroll'])await setModule(b.tenantId,code,'active');
 hr=await login('Fictional Payroll Administrator','hr_admin');
 worker=await login('Fictional Payroll Worker','employee');
},120_000);

describe('opening a month\'s run',()=>{
 beforeEach(async()=>{await seedPayrollCycleCatalog(group(),b.companyId);});

 it('opens one draft for the whole company at confirm, and pays nobody',async()=>{
  const reply=await prepare(hr,{paymentDate:'2026-05-29'});
  expect(reply).toMatchObject({ok:true,answer:'ask_me',changed:false});
  expect(await runs()).toEqual([]);
  expect(await confirm(hr,cardOf(reply))).toMatchObject({outcome:'committed',record:{receiptKind:'payroll_run_started'}});
  const [run,...others]=await runs();
  expect(others).toEqual([]);
  expect(run).toMatchObject({status:'draft',runType:'regular',payPeriod:MONTH,batchDate:'2026-05-29',scope:null});
  expect(run.cycleId).not.toBeNull();
  expect(await owner.db.select({id:schema.payslip.id}).from(schema.payslip)).toEqual([]);
 });

 it('refuses a second run, and a card whose month was opened elsewhere',async()=>{
  const card=cardOf(await prepare(hr));
  await createBatch(hr.ctx,{companyId:b.companyId,payPeriod:MONTH});
  expect(await confirm(hr,card)).not.toMatchObject({outcome:'committed'});
  expect(await runs()).toHaveLength(1);
  expect(await prepare(hr)).not.toMatchObject({answer:'ask_me'});
 });

 it('is not for a person who does not run payroll, and takes no month that is not one',async()=>{
  expect(await prepare(worker)).not.toMatchObject({answer:'ask_me'});
  expect(await prepare(hr,{payPeriod:'2026-13'})).toMatchObject({ok:false,refusal:{kind:'invalid_input'}});
  expect(await runs()).toEqual([]);
 });

 it('refuses a closed month',async()=>{
  await owner.db.insert(schema.payPeriod).values({tenantId:b.tenantId,companyId:b.companyId,period:MONTH,status:'closed'});
  expect(await prepare(hr)).not.toMatchObject({answer:'ask_me'});
 });
});

it('refuses to open a run for a company with no payroll cycle',async()=>{
 expect(await prepare(hr)).not.toMatchObject({answer:'ask_me'});
 expect(await runs()).toEqual([]);
});

describe('the Payroll reads',()=>{
 const read=async(who:Login,name:string,input:Record<string,unknown>)=>{
  const result=await invokeRead(contract(name),who.ctx,input);
  if(!result.ok)throw Error(name+' was refused: '+JSON.stringify(result.refusal));
  return {product:revealInProduct(result.output.value) as Record<string,unknown>,sent:JSON.stringify(result.output.value)};
 };
 it('shows an administrator the month\'s runs, readiness and who still has a gap, with names held',async()=>{
  await seedPayrollCycleCatalog(group(),b.companyId);
  const {batchId}=await createBatch(hr.ctx,{companyId:b.companyId,payPeriod:MONTH});
  const month=await read(hr,'payroll.runs',{companyIds:[b.companyId],payPeriod:MONTH});
  expect(month.product).toMatchObject([{id:batchId,status:'draft',runType:'regular',imported:false,needsRecalculation:false}]);
  expect(month.sent).not.toContain(batchId);
  const ready=await read(hr,'payroll.readiness',{companyId:b.companyId,payPeriod:MONTH});
  expect(ready.product).toMatchObject({ready:false});
  expect((ready.product.checks as {key:string;status:string}[]).find(check=>check.key==='masterData')?.status).toBe('blocker');
  const gaps=await read(hr,'payroll.draft_checks',{runId:batchId});
  expect((gaps.product.missingSalary as {name:string}[]).map(row=>row.name)).toContain('Fictional Payroll Worker');
  expect(gaps.sent).not.toContain('Fictional Payroll Worker');
  for(const name of ['payroll.run_gaps','payroll.skipped_employees','payroll.tax_holds'])expect((await read(hr,name,{runIds:[batchId]})).product,name).toEqual([]);
  expect((await read(hr,'payroll.unpaid_transactions',{companyIds:[b.companyId],payPeriod:MONTH})).product).toEqual([]);
 });
 it('refuses a company the caller does not run payroll for, and gives a person their own pay date only',async()=>{
  const asked={companyIds:[b.companyId],payPeriod:MONTH},refusal={ok:false,refusal:{code:'company_not_authorised'}};
  for(const name of ['payroll.runs','payroll.unpaid_transactions'])expect(await invokeRead(contract(name),worker.ctx,asked),name).toMatchObject(refusal);
  expect(await invokeRead(contract('payroll.readiness'),worker.ctx,{companyId:b.companyId,payPeriod:MONTH})).toMatchObject(refusal);
  expect(await invokeRead(contract('payroll.runs'),hr.ctx,{...asked,companyIds:[randomUUID()]})).toMatchObject(refusal);
  expect((await read(worker,'payroll.own_next_payday',{employmentId:worker.employmentId})).product).toEqual({paymentDate:null});
  expect(await invokeRead(contract('payroll.own_next_payday'),hr.ctx,{employmentId:worker.employmentId})).toMatchObject({ok:false,refusal:{code:'subject_not_authorised'}});
 });
});
