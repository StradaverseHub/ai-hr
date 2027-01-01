import {afterAll,expect,it,vi} from 'vitest';
import {eq} from 'drizzle-orm';
import {randomUUID} from 'node:crypto';
import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {hireEmployee} from '../core/org';
import {seedPayrollCycleCatalog} from '../core/payroll-cycle';
import {previewPayrollHistoryUpload,confirmPayrollHistoryUpload} from '../core/payroll-history-revisions';
import {previewTaxBasisRecalculation} from '../core/payroll-tax-basis';
import {PAYROLL_HISTORY_HEADERS} from '../lib/payroll-history-import-schema';
import {toCsv} from '../lib/csv';
import {closeAll,entitledCtx,owner,resetDb,seedBase,setModule} from './harness';
vi.hoisted(()=>{vi.stubEnv('AIHR_DB_PROCESS_ROLE','worker');vi.stubEnv('AIHR_DB_POOL_MAX','2');});
afterAll(closeAll);
it('diag',async()=>{
 const MONTHS=9,say=(s:string)=>process.stderr.write(s.split('\n').map(l=>'[tp] '+l).join('\n')+'\n');
 const tables=['payslip','payroll_batch','payroll_history_import_record','payroll_history_import_snapshot','payroll_history_import_revision'];
 const clear=async()=>{for(const n of tables){await owner.client`delete from pg_statistic where starelid=('public.'||${n})::regclass`;await owner.client`update pg_class set reltuples=-1,relpages=0 where oid=('public.'||${n})::regclass`;}};
 const g=globalThis as unknown as {__taxPlan?:{explain:boolean;out:(s:string)=>void}};
 for(const EMPLOYEES of [60,200]){
  await resetDb();const b=await seedBase();await setModule(b.tenantId,'payroll','active');const ctx:SessionContext=await entitledCtx(b);
  await owner.db.update(schema.company).set({companyLabel:'TAXCO'}).where(eq(schema.company.id,b.companyId));await seedPayrollCycleCatalog(ctx,b.companyId);
  const [travel]=await owner.db.insert(schema.payComponent).values({tenantId:b.tenantId,code:'TRV',name:'Travel allowance',kind:'allowance',displayCategory:'allowance',includedInPcb:false,pcbRemunerationType:'normal',pcbExemptionCode:'PCB_TAXABLE'}).returning({id:schema.payComponent.id});
  const codes:string[]=[];for(let i=0;i<EMPLOYEES;i++){const code=String(1000+i);codes.push(code);
   await hireEmployee(ctx,{person:{fullName:`Fictional Plan ${i}`,primaryEmail:`plan${i}@example.test`},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',employeeCode:code,hiredOn:'2025-01-01'});}
  const rows=codes.flatMap(code=>Array.from({length:MONTHS},(_,m)=>`2026-${String(m+1).padStart(2,'0')}`).flatMap(p=>[[code,p,'ME','BASIC','TAXCO','5000'],[code,p,'ME','TRV','TAXCO','500'],[code,p,'ME','EEEPF','TAXCO','0'],[code,p,'ME','EESOCSO','TAXCO','0'],[code,p,'ME','EEEIS','TAXCO','0'],[code,p,'ME','PCB','TAXCO','0']]));
  const draft=await previewPayrollHistoryUpload(ctx,{name:'plan.csv',operationKey:randomUUID(),content:Buffer.from(toCsv([Array.from(PAYROLL_HISTORY_HEADERS),...rows]))});
  await confirmPayrollHistoryUpload(ctx,{attemptId:draft.attemptId,previewHash:draft.plan.previewHash,confirmReplacement:true});
  await owner.db.update(schema.payComponent).set({includedInPcb:true}).where(eq(schema.payComponent.id,travel.id));
  for(const state of ['all','none','batch'] as const)for(const explain of [false,true]){
   await clear();for(const n of state==='all'?tables:state==='batch'?['payroll_batch']:[])await owner.client.unsafe('analyze public.'+n);
   say(`##### employees ${EMPLOYEES} state ${state} explain ${explain}`);g.__taxPlan={explain,out:say};
   const at=performance.now();let note='';
   try{note=String((await previewTaxBasisRecalculation(ctx,{companyId:b.companyId,year:2026,upToMonth:MONTHS,employmentIds:null})).eligibleCount);}catch(e){note=String(e).slice(0,200);}
   say(`##### TOTAL ${Math.round(performance.now()-at)} ms ${note}`);
  }
 }
 expect(1).toBe(1);
},1_200_000);
