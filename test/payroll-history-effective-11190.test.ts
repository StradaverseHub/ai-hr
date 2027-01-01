/**
 * Migration 11190 restates app.payroll_history_effective_ids, the function that decides which payslips count and so which
 * payslips a person may see. It must answer exactly as the 10400 text did. Through the real services, in two tenants:
 * an open native run, imported runs, a run corrected by an import, a corrected import, a reverted import (back on its run),
 * a closed run with and without its own payslip, and a staged job in flight and released. After each step:
 *   * both texts are asked about every payslip of both tenants, unknown ids, repeats, NULL members, the empty and the NULL
 *     array, one at a time and together, in each tenant's context and in none;
 *   * every kind of reader reads payslips, runs and the scalar rule through the application role with each text installed.
 * All names, codes and figures are invented.
 */
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {eq} from 'drizzle-orm';
import type postgres from 'postgres';
import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {previewPayrollHistoryUpload,confirmPayrollHistoryUpload,previewPayrollHistoryRevert,revertPayrollHistoryUpload,createBatch,generatePayslips,closeBatch,removeEmployeePayroll} from '../packs/payroll/service';
import {requestPayrollHistoryConfirm,payrollHistoryJobHandler} from '../core/payroll-history-job';
import {runBulkJobTick} from '../core/bulk-job-worker';
import {hireEmployee} from '../core/org';
import {setCompensation} from '../core/comp';
import {setStatutoryProfileMY} from '../localization/my/statutory';
import {seedPayrollCycleCatalog} from '../core/payroll-cycle';
import {PAYROLL_HISTORY_HEADERS} from '../lib/payroll-history-import-schema';
import {toCsv} from '../lib/csv';
import {MY_STATUTORY_VERSION} from '../localization/my/statutory-tables';
import {closeAll,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,setSetting,type Base} from './harness';
import {AFTER,BEFORE,define,md5} from './helpers/payroll-history-effective';

const year=Number(MY_STATUTORY_VERSION.slice(0,4)),january=`${year}-01`,earlier=`${year-1}-12`;
const CODES=['0201','0202','0203','0204'];
type Tenant={b:Base;ctx:SessionContext;other:string;ids:Record<string,string>;people:Record<string,string>;batchId:string;label:string};
type Reader={name:string;ctx:SessionContext};

async function build(label:string):Promise<Tenant>{
 const b=await seedBase();await setModule(b.tenantId,'payroll','active');await setModule(b.tenantId,'typed_pay_components','active');await setModule(b.tenantId,'multi_cycle_payroll','active');
 await setSetting(b.tenantId,'payroll.reset_enabled',true);
 const ctx=await entitledCtx(b);
 await owner.db.update(schema.company).set({companyLabel:label}).where(eq(schema.company.id,b.companyId));await seedPayrollCycleCatalog(ctx,b.companyId);
 const [second]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:`Fictional second ${label}`,companyLabel:label.replace('000','00B')}).returning({id:schema.company.id});
 const [dept]=await owner.db.insert(schema.department).values({tenantId:b.tenantId,companyId:second.id,name:'Fictional team'}).returning({id:schema.department.id});
 await seedPayrollCycleCatalog(ctx,second.id);
 await owner.db.insert(schema.payComponent).values({tenantId:b.tenantId,code:'BASIC',name:'Basic salary',kind:'allowance',displayCategory:'basic',includedInPcb:true,pcbRemunerationType:'normal',pcbExemptionCode:'PCB_TAXABLE'});
 const ids:Record<string,string>={},people:Record<string,string>={};
 const hire=async(code:string,companyId:string,departmentId:string,i:number)=>{
  const hired=await hireEmployee(ctx,{person:{fullName:`Fictional ${label} ${code}`,primaryEmail:`${label}-${code}@fixture.test`.toLowerCase()},companyId,departmentId,employmentType:'full_time',employeeCode:code,hiredOn:`${year-1}-01-01`});
  await setCompensation(ctx,{employmentId:hired.employmentId,basicSalary:4000+100*i,effectiveFrom:`${year-1}-01-01`});
  await setStatutoryProfileMY(ctx,{personId:hired.personId,icNumber:`8504040${String(30000+i).slice(-5)}`,taxCategory:1,numChildren:0});
  ids[code]=hired.employmentId;people[code]=hired.personId;
 };
 for(const [i,code] of CODES.entries())await hire(code,b.companyId,b.deptA,i);
 await hire('0299',second.id,dept.id,9);
 const batchId=(await createBatch(ctx,{companyId:b.companyId,payPeriod:january})).batchId;await generatePayslips(ctx,{batchId});
 await generatePayslips(ctx,{batchId:(await createBatch(ctx,{companyId:second.id,payPeriod:january})).batchId});
 return{b,ctx,other:second.id,ids,people,batchId,label};
}
const rows=(t:Tenant,code:string,amount:string,month=january)=>[['BASIC',amount],['EEEPF','0.00'],['EESOCSO','0.00'],['EEEIS','0.00'],['PCB','0.00']].map(([item,value])=>[code,month,'ME',item,t.label,value]);
async function review(t:Tenant,lines:string[][]){
 const made=await previewPayrollHistoryUpload(t.ctx,{name:'fictional-steady.csv',operationKey:randomUUID(),content:Buffer.from(toCsv([Array.from(PAYROLL_HISTORY_HEADERS),...lines])),
  maintenance:{version:1,mode:'replace',reason:'Fictional correction'}});
 expect(made.plan.counts.invalid,JSON.stringify(made.plan.rows.map(row=>row.reasons))).toBe(0);return made;
}
async function importOver(t:Tenant,...lines:string[][][]){
 const made=await review(t,lines.flat());
 await confirmPayrollHistoryUpload(t.ctx,{attemptId:made.attemptId,previewHash:made.plan.previewHash,confirmReplacement:true,acknowledgeWarnings:true});return made.attemptId;
}
async function revert(t:Tenant,attemptId:string){
 const made=await previewPayrollHistoryRevert(t.ctx,attemptId);await revertPayrollHistoryUpload(t.ctx,attemptId,made.previewHash,{acknowledgeWarnings:true});
}

/** One application login per kind of reader; the grants are also on file, because the database checks them. */
async function readersOf(t:Tenant):Promise<Reader[]>{
 const login=async(name:string,personId:string|null,grants:{role:'hr_admin'|'employee';companyId:string|null}[]):Promise<Reader>=>{
  const [user]=await owner.db.insert(schema.appUser).values({tenantId:t.b.tenantId,workosUserId:`user_${randomUUID()}`,personId}).returning({id:schema.appUser.id});
  for(const grant of grants)await owner.db.insert(schema.roleAssignment).values({tenantId:t.b.tenantId,appUserId:user.id,...grant});
  return{name:`${t.label} ${name}`,ctx:{...t.ctx,userId:user.id,personId:personId??undefined,roles:[...new Set(grants.map(grant=>grant.role))],grants} as SessionContext};
 };
 return[
  {name:`${t.label} payroll administrator`,ctx:t.ctx},
  await login('administrator of the first company',null,[{role:'hr_admin',companyId:t.b.companyId}]),
  await login('administrator of the second company',null,[{role:'hr_admin',companyId:t.other}]),
  await login('employee corrected by an import',t.people['0201'],[{role:'employee',companyId:null}]),
  await login('employee on the run',t.people['0204'],[{role:'employee',companyId:null}]),
  await login('person without access',null,[]),
 ];
}
const settings=(tx:postgres.TransactionSql,ctx:SessionContext)=>tx`select set_config('app.tenant_id',${ctx.tenantId},true),set_config('app.user_id',${ctx.userId??''},true),
 set_config('app.roles',${(ctx.roles??[]).join(',')},true),set_config('app.grants',${JSON.stringify(ctx.grants??(ctx.roles??[]).map(role=>({role,companyId:null})))},true),
 set_config('app.agent_principal_id','',true),set_config('app.payroll_tax_basis_reader','1',true),set_config('app.payroll_import_tax_basis_reader','1',true),set_config('jit','off',true)`;
class Undo{constructor(readonly value:unknown){}}
async function undone<T>(work:(tx:postgres.TransactionSql)=>Promise<T>):Promise<T>{
 try{await owner.client.begin(async tx=>{throw new Undo(await work(tx));});}catch(error){if(error instanceof Undo)return error.value as T;throw error;}
 throw new Error('the transaction was not undone');
}
/** What a reader gets through the application role while `body` is the installed text. */
const asReader=(body:string,reader:Reader,all:string[])=>undone(async tx=>{
 await tx.unsafe(define('payroll_history_effective_ids',body));
 await settings(tx,reader.ctx);await tx`set local role ai_hr_app`;
 return{
  payslips:(await tx<{id:string}[]>`select id::text as id from payslip order by 1`).map(row=>row.id),
  rule:await tx<{id:string;counts:boolean}[]>`select x.id::text as id,app.payroll_history_effective(x.id) as counts from unnest(${all}::uuid[]) x(id) order by 1`,
  native:(await tx<{id:string}[]>`select id::text as id from payroll_history_native_payslip order by 1`).map(row=>row.id),
  runs:await tx<{id:string;n:number;totals:unknown}[]>`select id::text as id,employee_count as n,totals from payroll_history_effective_batch order by 1`,
 };
});
/** Both texts, asked directly by the owner, as the security-definer functions do. */
const direct=(tenantId:string,stage:string,all:string[])=>undone(async tx=>{
 await tx.unsafe(define('t11190_before',BEFORE));
 await tx`select set_config('app.tenant_id',${tenantId},true),set_config('app.payroll_history_stage',${stage},true),set_config('jit','off',true)`;
 const unknown=randomUUID();
 const arrays:(string|null)[]=[`{${all.join(',')}}`,`{${[...all,...all.slice(0,3),'NULL',unknown,unknown,'NULL'].join(',')}}`,`{${[...all].reverse().slice(0,5).join(',')}}`,'{NULL}','{}',`{${unknown}}`,null];
 const ask=async(name:string)=>{
  const answers:unknown[]=[];
  for(const list of arrays)answers.push((await tx.unsafe(`select x::text as id from app.${name}($1::uuid[]) x order by 1 nulls last`,[list] as never[])).map(row=>(row as unknown as {id:string|null}).id));
  const single=(await tx.unsafe(`select s.id::text as id from unnest($1::uuid[]) s(id) where exists(select 1 from app.${name}(array[s.id])) order by 1`,[arrays[0]] as never[])).map(row=>(row as unknown as {id:string}).id);
  return{answers,single};
 };
 return{before:await ask('t11190_before'),after:await ask('payroll_history_effective_ids')};
});
const payslips=async()=>(await owner.client<{id:string}[]>`select id::text as id from payslip order by id`).map(row=>row.id);

let a:Tenant,c:Tenant,readers:Reader[],compared=0;const hiddenAt:Record<string,number>={};
/** Every comparison of one step. `hidden` counts the first tenant's payslips the rule sets aside. */
async function same(step:string,stage=''){
 const all=await payslips();expect(all.length,step).toBeGreaterThan(0);
 for(const tenantId of [a.b.tenantId,c.b.tenantId,''])for(const setting of stage?['',stage]:['']){
  const {before,after}=await direct(tenantId,setting,all);
  expect(after,`${step}: tenant ${tenantId||'none'}${setting?' inside the job':''}`).toEqual(before);
  expect(after.answers.slice(3)).toMatchObject([[null],[],[expect.any(String)],[]]);
  expect(after.single,`${step}: one at a time`).toEqual([...(after.answers[0] as string[])].sort());
  if(tenantId===a.b.tenantId&&!setting)hiddenAt[step]=all.length-after.single.length;
  compared+=2*(all.length*3+10);
 }
 const seen:Record<string,number>={};
 for(const reader of readers){
  const before=await asReader(BEFORE,reader,all),after=await asReader(AFTER,reader,all);
  expect(after,`${step}: ${reader.name}`).toEqual(before);seen[reader.name]=after.payslips.length;compared+=all.length*2;
 }
 console.info('EFFECTIVE_11190',JSON.stringify({step,payslips:all.length,hidden:hiddenAt[step],seen}));
 return seen;
}

beforeAll(async()=>{await migrateTestDb();await resetDb();a=await build('000AA');c=await build('000CC');readers=[...await readersOf(a),...await readersOf(c)];},600_000);
afterAll(closeAll);

describe('11190 — the same payslips count, for every reader',()=>{
 it('installs the restated text with the properties, owner and grants it had',async()=>{
  const [fn]=await owner.client<Record<string,unknown>[]>`select md5(p.prosrc) as body,l.lanname as language,p.prosecdef as definer,p.provolatile as volatility,p.proretset as set,p.proconfig as config,
   p.proisstrict as strict,p.proparallel as parallel,p.proowner=(select proowner from pg_proc where oid='app.payroll_history_effective(uuid)'::regprocedure) as same_owner,
   has_function_privilege('ai_hr_app',p.oid,'EXECUTE') as app,exists(select 1 from aclexplode(p.proacl) x where x.grantee=0) as open,obj_description(p.oid,'pg_proc') as comment
   from pg_proc p join pg_language l on l.oid=p.prolang where p.oid='app.payroll_history_effective_ids(uuid[])'::regprocedure`;
  expect(fn).toEqual({body:md5(AFTER),language:'sql',definer:false,volatility:'s',set:true,config:null,strict:false,parallel:'u',same_owner:true,app:false,open:false,comment:null});
  expect(md5(BEFORE)).toBe('b1ceab7e883960bf16b5e6c57cff79ff');
 });

 it('answers as the 10400 text did through native runs, imports, corrections, reverts, a closed run and a staged job',async()=>{
  const open=await same('open native runs');
  expect(hiddenAt['open native runs']).toBe(0);
  expect(open['000AA payroll administrator']).toBe(5);expect(open['000AA administrator of the second company']).toBe(1);expect(open['000AA person without access']).toBe(0);
  await importOver(a,rows(a,'0201','3100.00',earlier),rows(a,'0202','3200.00',earlier));await importOver(c,rows(c,'0201','3100.00',earlier));
  await same('imported runs');
  await importOver(a,rows(a,'0202','3250.00',earlier));await same('a corrected import');
  const first=await importOver(a,rows(a,'0201','5000.00'),rows(a,'0202','5100.00'));await importOver(c,rows(c,'0202','5200.00'));
  await same('runs corrected by an import');
  await revert(a,first);await same('a reverted import');
  await importOver(a,rows(a,'0201','5050.00'));await same('imported again after the revert');
  const held=await importOver(a,rows(a,'0203','5300.00')),gone=await importOver(a,rows(a,'0202','5150.00'));
  // A background import over an open run, stopped while some of its rows are staged.
  process.env.PAYROLL_HISTORY_CHUNK_BUDGET_MS='1';
  try{
   const made=await review(c,[...rows(c,'0201','5400.00'),...rows(c,'0203','5500.00'),...rows(c,'0202','5250.00')]);
   const job=await requestPayrollHistoryConfirm(c.ctx,{attemptId:made.attemptId,previewHash:made.plan.previewHash,confirmReplacement:true,acknowledgeWarnings:true});
   if(!('jobId' in job))throw new Error('expected a background job');
   const tick=()=>runBulkJobTick(owner.client,{handlers:[payrollHistoryJobHandler]});
   const state=async()=>(await owner.client<{n:number;state:string;notified:boolean}[]>`select (select count(*)::int from app.payroll_history_staged_row r where r.stage_id=${job.jobId}::uuid and r.relation='payroll_history_import_revision') as n,state,notified_at is not null as notified from bulk_job where id=${job.jobId}::uuid`)[0];
   for(let i=0;i<2000&&(await state()).n<1;i++)await tick();
   expect(await state()).toMatchObject({state:'running'});
   await same('a staged import in flight',job.jobId);
   for(let i=0;i<5000;i++){const now=await state();if(now.state!=='running'&&now.notified)break;if(!await tick())await new Promise(resolve=>setTimeout(resolve,25));}
   expect((await state()).state).toBe('completed');
  }finally{delete process.env.PAYROLL_HISTORY_CHUNK_BUDGET_MS;}
  await same('the staged import released');
  await removeEmployeePayroll(a.ctx,{batchId:a.batchId,employmentIds:[a.ids['0202']],reason:'Fictional removal from the run'});await closeBatch(a.ctx,{batchId:a.batchId});
  await same('a closed run');
  await revert(a,held);await revert(a,gone);const last=await same('reverts after the run closed');
  // The steps did change what counts, so the comparison was not of one constant answer.
  expect(new Set(Object.values(hiddenAt)).size).toBeGreaterThanOrEqual(4);
  expect(last['000AA employee corrected by an import']).toBeGreaterThan(0);expect(last['000AA person without access']).toBe(0);
  console.info('EFFECTIVE_11190_TOTAL',JSON.stringify({compared,hiddenAt}));
 },900_000);
});
