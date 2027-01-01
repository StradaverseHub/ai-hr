/** TEMPORARY timing of 11190, never to be merged. Fictional data. */
import {afterAll,beforeAll,expect,it,vi} from 'vitest';
import {eq} from 'drizzle-orm';
import {randomUUID} from 'node:crypto';
import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {hireEmployee} from '../core/org';
import {setCompensation} from '../core/comp';
import {setStatutoryProfileMY} from '../localization/my/statutory';
import {createBatch,generatePayslips,reprocessSelectedEmployees} from '../core/payroll';
import {listProcessedPayslipsAcross} from '../core/payroll-view';
import {seedPayrollCycleCatalog} from '../core/payroll-cycle';
import {previewPayrollHistoryUpload,confirmPayrollHistoryUpload} from '../core/payroll-history-revisions';
import {calculateTaxBasisPreview} from '../core/payroll-tax-basis';
import {PAYROLL_HISTORY_HEADERS} from '../lib/payroll-history-import-schema';
import {toCsv} from '../lib/csv';
import {closeAll,entitledCtx,owner,resetDb,seedBase,setModule} from './harness';
import {AFTER,BEFORE,define} from './helpers/payroll-history-effective';
vi.hoisted(()=>{vi.stubEnv('AIHR_DB_PROCESS_ROLE','worker');vi.stubEnv('AIHR_DB_POOL_MAX','2');});
const tables=['payslip','payroll_batch','payroll_history_import_record','payroll_history_import_snapshot','payroll_history_import_revision'];
beforeAll(async()=>{for(const t of tables)await owner.client.unsafe(`alter table public.${t} set (autovacuum_enabled=false)`);});
afterAll(closeAll);
const say=(s:string)=>process.stderr.write('[tp] '+s+'\n');
for(const [EMPLOYEES,MONTHS,ROUNDS] of [[60,9,3],[300,9,2]] as [number,number,number][])it(`times ${EMPLOYEES}`,async()=>{
 await resetDb();const b=await seedBase();await setModule(b.tenantId,'payroll','active');const ctx:SessionContext=await entitledCtx(b);
 await owner.db.update(schema.company).set({companyLabel:'TAXCO'}).where(eq(schema.company.id,b.companyId));await seedPayrollCycleCatalog(ctx,b.companyId);
 const [travel]=await owner.db.insert(schema.payComponent).values({tenantId:b.tenantId,code:'TRV',name:'Travel allowance',kind:'allowance',displayCategory:'allowance',includedInPcb:false,pcbRemunerationType:'normal',pcbExemptionCode:'PCB_TAXABLE'}).returning({id:schema.payComponent.id});
 const rows:string[][]=[],people:string[]=[];let at=performance.now();
 for(let i=0;i<EMPLOYEES;i++){
  const code=String(1000+i);
  const hired=await hireEmployee(ctx,{person:{fullName:`Fictional Plan ${i}`,primaryEmail:`plan${i}@example.test`},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',employeeCode:code,hiredOn:'2025-01-01'});
  await setCompensation(ctx,{employmentId:hired.employmentId,basicSalary:5000,effectiveFrom:'2025-01-01'});
  await setStatutoryProfileMY(ctx,{personId:hired.personId,icNumber:`8504041${String(10000+i).slice(-5)}`,taxCategory:1,numChildren:0});people.push(hired.employmentId);
  for(let m=1;m<=MONTHS;m++)for(const [item,amount] of [['BASIC','5000'],['TRV','500'],['EEEPF','0'],['EESOCSO','0'],['EEEIS','0'],['PCB','0']])rows.push([code,`2026-0${m}`,'ME',item,'TAXCO',amount]);
 }
 say(`${EMPLOYEES} hired ${Math.round(performance.now()-at)} ms`);at=performance.now();
 const draft=await previewPayrollHistoryUpload(ctx,{name:'plan.csv',operationKey:randomUUID(),content:Buffer.from(toCsv([Array.from(PAYROLL_HISTORY_HEADERS),...rows]))});
 expect(draft.plan.counts.invalid).toBe(0);
 await confirmPayrollHistoryUpload(ctx,{attemptId:draft.attemptId,previewHash:draft.plan.previewHash,confirmReplacement:true});
 const taxable=(on:boolean)=>owner.db.update(schema.payComponent).set({includedInPcb:on}).where(eq(schema.payComponent.id,travel.id));
 say(`${EMPLOYEES} imported ${Math.round(performance.now()-at)} ms`);at=performance.now();
 const {batchId}=await createBatch(ctx,{companyId:b.companyId,payPeriod:'2026-10'});await generatePayslips(ctx,{batchId});
 say(`${EMPLOYEES} processed ${Math.round(performance.now()-at)} ms`);
 for(const [v,body] of [['old',BEFORE],['new',AFTER]] as const)await owner.client.begin(async t=>{await t.unsafe(define('t_plan',body));await t`select set_config('app.tenant_id',${b.tenantId},true),set_config('jit','off',true)`;const ids=(await t<{id:string}[]>`select id::text as id from payslip`).map(r=>r.id);for(let i=0;i<5;i++){const plan=(await t.unsafe(`explain (analyze,buffers) select count(*) from app.t_plan('{${ids.join(',')}}'::uuid[])`)).map(r=>String((r as Record<string,string>)['QUERY PLAN']).replace(/'\{.*\}'/g,'IDS').slice(0,200));if(i===4)for(const l of plan)say(`PLAN ${v} ${l}`);}});
 const state=async(name:string)=>{
  for(const t of tables){await owner.client`delete from pg_statistic where starelid=('public.'||${t})::regclass`;await owner.client`update pg_class set reltuples=-1,relpages=0 where oid=('public.'||${t})::regclass`;}
  for(const t of name==='all'?tables:name==='batch'?['payroll_batch']:[])await owner.client.unsafe('analyze public.'+t);
 };
 const hashes=new Set<string>(),lists=new Set<string>(),times:Record<string,number[]>={};
 const time=async(key:string,work:()=>Promise<unknown>)=>{const start=performance.now();let note='';try{await work();}catch(error){note=' '+String((error as Error).message).slice(0,120);}
  const ms=Math.round(performance.now()-start);(times[key]??=[]).push(ms);say(`${EMPLOYEES} ${key} ${ms} ms${note}`);};
 const selection={companyId:b.companyId,year:2026,upToMonth:MONTHS,employmentIds:null};
 for(let round=0;round<ROUNDS;round++)for(const name of ['all','none','batch'])for(const [variant,body,steady] of [['old',BEFORE,false],['842',BEFORE,true],['new',AFTER,false],['new+842',AFTER,true]] as const){
  await owner.client.unsafe(define('payroll_history_effective_ids',body));(globalThis as unknown as {__steady?:boolean}).__steady=steady;await state(name);
  await taxable(true);await time(`${name} ${variant} preview`,async()=>{const p=await calculateTaxBasisPreview(ctx,selection);hashes.add(p.previewHash);expect(p.eligibleCount).toBe(EMPLOYEES);});
  await taxable(false);if(steady)continue;
  await time(`${name} ${variant} list`,async()=>{lists.add(JSON.stringify((await listProcessedPayslipsAcross(ctx,{companyIds:[b.companyId]})).map(r=>(r as {id:string}).id)).length+'');});
  await time(`${name} ${variant} reprocess50`,async()=>{expect((await reprocessSelectedEmployees(ctx,{batchId,employmentIds:people.slice(0,50),reason:'Fictional timing',idempotencyKey:randomUUID()})).status).toBe('completed');});
 }
 await owner.client.unsafe(define('payroll_history_effective_ids',AFTER));
 say(`${EMPLOYEES} distinct hashes ${hashes.size} lists ${lists.size}`);for(const [key,ms] of Object.entries(times))say(`SUMMARY ${EMPLOYEES} ${key} ${[...ms].sort((x,y)=>x-y)[0]} of ${ms.join('/')}`);
},1_300_000);
