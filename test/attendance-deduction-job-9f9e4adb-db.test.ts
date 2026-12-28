/** Board 9f9e4adb — the deductions in the real processing job, and every way they stop it (D5): what HR reads, and that nothing of
 * the run is kept. Also the unique index while an installation is still building it. Everything here is invented. */
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {and,eq,sql} from 'drizzle-orm';
import {createElement,type FC,type ReactNode} from 'react';
import {NextIntlClientProvider} from 'next-intl';
import {renderToStaticMarkup} from 'react-dom/server';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown}));
vi.mock('@/lib/authz',async original=>({...await original<typeof import('../lib/authz')>(),requirePayrollAccess:async()=>state.session}));
vi.mock('next/navigation',()=>({notFound:()=>{throw new Error('NEXT_NOT_FOUND');},redirect:(url:string)=>{throw new Error('NEXT_REDIRECT:'+url);},useRouter:()=>({refresh:()=>undefined})}));
vi.mock('next-intl/server',()=>({getTranslations:async()=>(key:string,values?:Record<string,unknown>)=>values?key+':'+JSON.stringify(values):key,getLocale:async()=>'en'}));

import messages from '../messages/en.json';
import * as s from '../db/schema';
import type {SessionContext} from '../db/client';
import ResultPage from '../app/payroll/process/result/page';
import {payrollProcessJobHandler,requestPayrollProcessing} from '../core/payroll-processing-job';
import {createIndividualTxnsBulk} from '../core/payroll-individual-txn';
import {archivePayComponent} from '../core/pay-components';
import {startMultiCompanyPayroll,startResumedPayrollRun} from '../core/payroll-run-group';
import {decodeReprocessEmployeeOutcomes} from '../core/payroll';
import {attendanceDeductionRefusalOf} from '../lib/attendance-deduction';
import {runBulkJobTick} from '../core/bulk-job-worker';
import {closeBatch,generatePayslips,getReprocessJob,reprocessSelectedEmployees} from '../packs/payroll/service';
import {closeAll,entitledCtx,migrateTestDb,owner,setModule,workerOwner} from './harness';
import {drainRunGroup} from './payroll-run-group-helpers';
import {PERIOD,again,approvedLeave,clocked,daysItem,deductionBase,deductionItem,group,lines,may,minutesItem,openRun,present,processed,savedSetting,secondCompany,slip,worker,type Deductions} from './helpers/attendance-deduction-fixture';

let f:Deductions,late:string,days:string,ruleId:string;
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{f=await deductionBase();state.session=f.ctx;late=await minutesItem(f);days=await daysItem(f);ruleId=await group(f,'Fictional group');await savedSetting(f,{ruleId,from:may(1),minutes:late,absent:days});},120_000);
afterEach(()=>{for(const key of ['PAYROLL_PROCESS_STEP_EMPLOYEES','PAYROLL_PROCESS_CHUNK_BUDGET_MS','PAYROLL_PROCESS_GROUP_MAX'])delete process.env[key];});

const attendanceLines=()=>owner.db.select().from(s.payrollIndividualTxn).where(and(eq(s.payrollIndividualTxn.tenantId,f.b.tenantId),eq(s.payrollIndividualTxn.source,'attendance')));
const evidence=()=>owner.db.select().from(s.payrollAttendanceDeductionDay);
const slips=()=>owner.db.select({id:s.payslip.employmentId}).from(s.payslip).where(eq(s.payslip.tenantId,f.b.tenantId));
const events=async(type:string)=>(await owner.db.select({payload:s.domainEvent.payload}).from(s.domainEvent).where(and(eq(s.domainEvent.tenantId,f.b.tenantId),eq(s.domainEvent.eventType,type)))).map(row=>row.payload as {source?:string;reason?:string}).filter(row=>row.source==='attendance');
const oneByOne=()=>{process.env.PAYROLL_PROCESS_STEP_EMPLOYEES='1';process.env.PAYROLL_PROCESS_CHUNK_BUDGET_MS='1';process.env.PAYROLL_PROCESS_GROUP_MAX='1';};
const tick=()=>runBulkJobTick(workerOwner(),{handlers:[payrollProcessJobHandler]});
async function cycleId(){const [row]=await owner.db.select({id:s.payrollCycle.id}).from(s.payrollCycle).where(and(eq(s.payrollCycle.companyId,f.b.companyId),eq(s.payrollCycle.runType,'regular')));return row.id;}
const start=async()=>startMultiCompanyPayroll(f.ctx,{companyIds:[f.b.companyId],payPeriod:PERIOD,payrollCycleId:await cycleId(),employmentIds:[]});
async function late15(count:number){const ids:string[]=[];for(let n=1;n<=count;n++){const {employmentId}=await worker(f,{ruleId,name:'Fictional late '+n});await clocked(f,employmentId,may(4),'09:15','18:00');await present(f,employmentId,{except:[may(4),may(5)]});ids.push(employmentId);}return ids;}
/** The result page as the browser asks for it after the wizard. */
async function resultPage(groupId:string){const Provider=NextIntlClientProvider as unknown as FC<{locale:string;messages:unknown;children?:ReactNode}>;return renderToStaticMarkup(createElement(Provider,{locale:'en',messages},await ResultPage({searchParams:Promise.resolve({g:groupId})})));}

describe('9f9e4adb · the processing job',()=>{
 it('writes one line of each kind for each employee, in groups and in chunks alike, and one line when it is asked twice at once',async()=>{
  const ids=await late15(5),batchId=await openRun(f);oneByOne();
  const jobs=await Promise.allSettled([requestPayrollProcessing(f.ctx,{batchId}),requestPayrollProcessing(f.ctx,{batchId})]);expect(jobs.some(job=>job.status==='fulfilled')).toBe(true);
  for(let turn=0;turn<2000;turn++){
   const [batch]=await owner.db.select({status:s.payrollBatch.status}).from(s.payrollBatch).where(eq(s.payrollBatch.id,batchId));if(batch.status==='processed')break;
   // Two workers take steps at the same time.
   await Promise.all([tick(),tick()]);
  }
  expect((await slips()).map(row=>row.id).sort()).toEqual([...ids].sort());
  for(const id of ids)expect((await lines(id)).map(line=>[line.kind,line.quantity,line.amount])).toEqual([['absent','1.00','100.00'],['late_early','15.00','7.50']]);
  const apart=await Promise.all(ids.map(async id=>[await lines(id),(await slip(batchId,id)).netPay]));
  // All of them again in one pass of the engine: the same lines and the same pay.
  delete process.env.PAYROLL_PROCESS_GROUP_MAX;await again(f,batchId,ids);
  expect(await Promise.all(ids.map(async id=>[await lines(id),(await slip(batchId,id)).netPay]))).toEqual(apart);
 },240_000);

 it('a Pay Item archived while the run is processing stops it, names the employee and the item on the result page, and keeps nothing; corrected, it runs',async()=>{
  const ids=await late15(4);oneByOne();
  const {groupId}=await start();
  for(let turn=0;turn<2000&&!(await attendanceLines()).length;turn++)await tick();
  // The first employee is done and committed: their lines and payslip are there. Then the item goes.
  const made=await attendanceLines();expect(made.length).toBeGreaterThan(0);expect(made.length).toBeLessThan(8);
  const [run]=await owner.db.select({id:s.payrollBatch.id}).from(s.payrollBatch).where(eq(s.payrollBatch.companyId,f.b.companyId));
  await owner.db.update(s.payComponent).set({archivedAt:new Date()}).where(eq(s.payComponent.id,late));
  const [outcome]=(await drainRunGroup(groupId)).perCompany;
  expect(outcome).toMatchObject({status:'failed',reason:'ATTENDANCE_DEDUCTION',employeesSucceeded:0,attendanceDeduction:{reason:'itemUnavailable',item:'LATE · Fictional Late and Early Out',employee:expect.stringMatching(/^Fictional late [1-4]/)}});
  const html=await resultPage(groupId);
  for(const text of ['itemUnavailable','LATE · Fictional Late and Early Out',(outcome.attendanceDeduction as {employee:string}).employee])expect(html).toContain(text);
  expect(html).not.toContain('SYSTEM_VALIDATION_ERROR');
  // No half-processed run: no payslip, no line, no date, a draft that can be processed again.
  expect(await attendanceLines()).toEqual([]);expect(await evidence()).toEqual([]);expect(await slips()).toEqual([]);
  expect((await owner.db.select({status:s.payrollBatch.status}).from(s.payrollBatch).where(eq(s.payrollBatch.id,run.id)))[0].status).toBe('draft');
  expect(await events('payroll.individual-txn.deleted')).toHaveLength((await events('payroll.individual-txn.created')).length);
  expect(new Set((await events('payroll.individual-txn.deleted')).map(row=>row.reason))).toEqual(new Set(['payroll-processing-discarded']));

  await archivePayComponent(f.ctx,{id:late,archived:false});
  // HR continues the draft in the wizard, which is how a stopped run is run again.
  const {groupId:resumed}=await startResumedPayrollRun(f.ctx,{batchId:run.id,companyId:f.b.companyId,companyName:'Acme Sdn Bhd',payPeriod:PERIOD,employeesSelected:4});
  expect((await drainRunGroup(resumed)).perCompany[0]).toMatchObject({status:'succeeded',employeesSucceeded:4});
  for(const id of ids)expect((await lines(id)).map(line=>line.kind)).toEqual(['absent','late_early']);
 },300_000);

 it('the discard leaves the line HR entered as it was',async()=>{
  const [id]=await late15(1),batchId=await openRun(f);
  const {ids:[manual]}=await createIndividualTxnsBulk(f.ctx,{batchId,employmentIds:[id],rows:[{kind:'deduction',componentId:late,txnDate:may(5),amount:0,quantity:10,unit:'minutes',calculationMethod:'formula'}]});
  const entered=()=>owner.db.select({id:s.payrollIndividualTxn.id,amount:s.payrollIndividualTxn.amount,batchId:s.payrollIndividualTxn.batchId,date:s.payrollIndividualTxn.txnDate}).from(s.payrollIndividualTxn).where(eq(s.payrollIndividualTxn.id,manual)),before=await entered();
  await owner.db.update(s.payComponent).set({archivedAt:new Date()}).where(eq(s.payComponent.id,late));
  await expect(generatePayslips(f.ctx,{batchId})).rejects.toMatchObject({name:'AttendanceDeductionError'});
  expect(await entered()).toEqual(before);expect(await attendanceLines()).toEqual([]);
 },120_000);
});

describe('9f9e4adb · what stops payroll, by name',()=>{
 /** The run of the month, opened the first time it is asked for. */
 const month=async()=>(await owner.db.select({id:s.payrollBatch.id}).from(s.payrollBatch).where(eq(s.payrollBatch.companyId,f.b.companyId)))[0]?.id??openRun(f);
 /** Processes the month and answers with the refusal; the run must be left as it was. */
 async function refusal(ctx:SessionContext=f.ctx){
  const batchId=await month();const error=await generatePayslips(ctx,{batchId}).then(()=>null,cause=>cause as Error);
  expect((await owner.db.select({status:s.payrollBatch.status}).from(s.payrollBatch).where(eq(s.payrollBatch.id,batchId)))[0].status).toBe('draft');
  expect(await attendanceLines()).toEqual([]);expect(await slips()).toEqual([]);return {refusal:attendanceDeductionRefusalOf(error),message:error?.message??''};
 }
 const use=async(componentId:string)=>{const id=await group(f,'Fictional group of '+componentId.slice(0,8));await savedSetting(f,{ruleId:id,from:may(1),minutes:componentId});const {employmentId}=await worker(f,{ruleId:id,name:'Fictional stopped'});await clocked(f,employmentId,may(4),'09:15','18:00');};

 it('a Pay Item for another company',async()=>{
  const other=await secondCompany(f),elsewhere=await deductionItem(f,{code:'ELSE',appliedCompanyIds:[other.companyId]});await use(elsewhere);
  const first=await refusal();expect(first.refusal).toMatchObject({reason:'itemCompany',item:'ELSE · Fictional ELSE',employee:expect.stringContaining('Fictional stopped')});
  expect(first.message).toContain('ELSE · Fictional ELSE');expect(first.message).toContain('Fictional stopped');
 },120_000);

 it('a Pay Item that lost its price',async()=>{
  const lost=await deductionItem(f,{code:'LOST'});await use(lost);await owner.db.update(s.payComponent).set({rule:null}).where(eq(s.payComponent.id,lost));
  expect((await refusal()).refusal).toMatchObject({reason:'itemUnavailable',item:'LOST · Fictional LOST',employee:expect.stringContaining('Fictional stopped')});
 },120_000);

 it('a formula that gives less than zero',async()=>{
  await use(await deductionItem(f,{code:'MINUS',source:'Return {#Input} * -1'}));
  expect((await refusal()).refusal).toMatchObject({item:'MINUS · Fictional MINUS',reason:expect.stringMatching(/^item(Amount|Formula)$/)});
 },120_000);

 it('leave that does not say how much of the day it covers names the employee and the date',async()=>{
  const {employmentId}=await worker(f,{ruleId,name:'Fictional unclear leave'});await clocked(f,employmentId,may(4),'10:30','18:00');
  // Two pieces of leave over the same time: together they have no certain length.
  await approvedLeave(f,employmentId,{from:may(4),type:'half_day_am'});await approvedLeave(f,employmentId,{from:may(4),type:'hourly',fromTime:'09:00',toTime:'10:00',hours:'1'});
  const stopped=await refusal();expect(stopped.refusal).toMatchObject({reason:'leaveUnknown',date:may(4),employee:expect.stringContaining('Fictional unclear leave')});expect(stopped.message).toContain('04-May-2026');
 },120_000);

 it('somebody with payroll rights only, who cannot see leave, does not charge an employee for it',async()=>{
  const {employmentId}=await worker(f,{ruleId,name:'Fictional hidden leave'});await clocked(f,employmentId,may(4),'09:15','18:00');await approvedLeave(f,employmentId,{from:may(5),type:'full_day'});
  const [user]=await owner.db.insert(s.appUser).values({tenantId:f.b.tenantId,workosUserId:randomUUID()}).returning({id:s.appUser.id});await owner.db.insert(s.roleAssignment).values({tenantId:f.b.tenantId,appUserId:user.id,companyId:f.b.companyId,role:'payroll_partner'});
  const partner:SessionContext={...f.ctx,userId:user.id,personId:undefined,roles:['payroll_partner'],grants:[{role:'payroll_partner',companyId:f.b.companyId}]};
  expect((await refusal(partner)).refusal).toMatchObject({reason:'leaveHidden',employee:expect.stringContaining('Fictional hidden leave')});
  // Somebody with HR access to the company processes the same payroll.
  await generatePayslips(f.ctx,{batchId:await month()});
  expect((await lines(employmentId)).find(line=>line.kind==='late_early')?.days).toEqual([[may(4),15]]);
 },120_000);

 it('processing one employee again: their outcome says what to correct, the last result stays, and the month cannot be closed until it is done',async()=>{
  const [id]=await late15(1),fine=(await worker(f,{ruleId:await group(f,'Fictional plain'),name:'Fictional fine'})).employmentId,batchId=await processed(f),before=await lines(id),net=(await slip(batchId,id)).netPay;
  await owner.db.update(s.payComponent).set({archivedAt:new Date()}).where(eq(s.payComponent.id,late));
  await setModule(f.b.tenantId,'multi_cycle_payroll','active');f.ctx=await entitledCtx(f.b);
  const {jobId}=await reprocessSelectedEmployees(f.ctx,{batchId,employmentIds:[id,fine],reason:'Fictional reprocess'}),job=await getReprocessJob(f.ctx,jobId);
  const outcomes=decodeReprocessEmployeeOutcomes(job!.result,[id,fine])!;
  expect(outcomes.find(row=>row.employmentId===id)).toMatchObject({status:'validation_failed',validationCode:'attendance_deduction',attendanceDeduction:{reason:'itemUnavailable',item:'LATE · Fictional Late and Early Out'}});
  expect(outcomes.find(row=>row.employmentId===fine)).toMatchObject({status:'reprocessed'});
  expect(await lines(id)).toEqual(before);expect((await slip(batchId,id)).netPay).toBe(net);
  const [batch]=await owner.db.select({at:s.payrollBatch.needsRecalcAt,ids:s.payrollBatch.recalcEmploymentIds}).from(s.payrollBatch).where(eq(s.payrollBatch.id,batchId));expect(batch.at).not.toBeNull();expect(batch.ids).toContain(id);
  await expect(closeBatch(f.ctx,{batchId})).rejects.toThrow();
 },180_000);
});

describe('9f9e4adb · the unique index of a large installation',()=>{
 const INDEX='payroll_individual_txn_attendance_line_uq';
 const online=()=>spawnSync(process.execPath,['--import','tsx','scripts/post-migrate-online.ts'],{cwd:process.cwd(),encoding:'utf8',timeout:60_000,env:{...process.env,MIGRATION_DATABASE_URL:process.env.TEST_MIGRATION_DATABASE_URL}});
 const index=async()=>(await owner.client<{unique:boolean;valid:boolean}[]>`select i.indisunique as unique,i.indisvalid as valid from pg_index i join pg_class c on c.oid=i.indexrelid where c.relname=${INDEX}`).map(row=>({...row}));

 it('is built after the migration as a unique index; until then processing still gives one line, and the date key holds',async()=>{
  expect(await index()).toEqual([{unique:true,valid:true}]);
  const [definition]=await owner.client<{sql:string}[]>`select pg_get_indexdef(c.oid) as sql from pg_class c where c.relname=${INDEX}`;
  try{
   await owner.client.unsafe(`drop index ${INDEX}`);
   await owner.client`insert into online_migration.deferred_index(index_name,table_name,definition,is_unique) values(${INDEX},'public.payroll_individual_txn',${definition.sql.slice(definition.sql.indexOf(' ON ')+1)},true) on conflict(index_name) do update set built_at=null,is_unique=true,definition=excluded.definition`;
   const ids=await late15(2),batchId=await openRun(f);
   await Promise.allSettled([generatePayslips(f.ctx,{batchId}),generatePayslips(f.ctx,{batchId})]);await Promise.allSettled([again(f,batchId,ids),again(f,batchId,ids)]);
   expect(await attendanceLines()).toHaveLength(4);
   const [day]=await evidence(),{id:_id,...copy}=day;await expect(owner.db.insert(s.payrollAttendanceDeductionDay).values({...copy,txnId:(await attendanceLines()).find(row=>row.id!==day.txnId&&row.employmentId===day.employmentId)!.id})).rejects.toThrow();
   const built=online();expect(built.status,built.stderr+built.stdout).toBe(0);
   expect(await index()).toEqual([{unique:true,valid:true}]);
  }finally{if(!(await index()).length)await owner.client.unsafe(definition.sql);await owner.db.execute(sql`delete from online_migration.deferred_index where index_name=${INDEX}`);}
 },240_000);
});
