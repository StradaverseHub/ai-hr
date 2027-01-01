import {afterAll,expect,it,vi} from 'vitest';
import {eq} from 'drizzle-orm';
import postgres from 'postgres';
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
 for(const EMPLOYEES of [60,300]){
  await resetDb();const b=await seedBase();await setModule(b.tenantId,'payroll','active');const ctx:SessionContext=await entitledCtx(b);
  await owner.db.update(schema.company).set({companyLabel:'TAXCO'}).where(eq(schema.company.id,b.companyId));await seedPayrollCycleCatalog(ctx,b.companyId);
  const [travel]=await owner.db.insert(schema.payComponent).values({tenantId:b.tenantId,code:'TRV',name:'Travel allowance',kind:'allowance',displayCategory:'allowance',includedInPcb:false,pcbRemunerationType:'normal',pcbExemptionCode:'PCB_TAXABLE'}).returning({id:schema.payComponent.id});
  const codes:string[]=[];for(let i=0;i<EMPLOYEES;i++){const code=String(1000+i);codes.push(code);
   await hireEmployee(ctx,{person:{fullName:`Fictional Plan ${i}`,primaryEmail:`plan${i}@example.test`},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',employeeCode:code,hiredOn:'2025-01-01'});}
  const rows=codes.flatMap(code=>Array.from({length:MONTHS},(_,m)=>`2026-${String(m+1).padStart(2,'0')}`).flatMap(p=>[[code,p,'ME','BASIC','TAXCO','5000'],[code,p,'ME','TRV','TAXCO','500'],[code,p,'ME','EEEPF','TAXCO','0'],[code,p,'ME','EESOCSO','TAXCO','0'],[code,p,'ME','EEEIS','TAXCO','0'],[code,p,'ME','PCB','TAXCO','0']]));
  const draft=await previewPayrollHistoryUpload(ctx,{name:'plan.csv',operationKey:randomUUID(),content:Buffer.from(toCsv([Array.from(PAYROLL_HISTORY_HEADERS),...rows]))});
  await confirmPayrollHistoryUpload(ctx,{attemptId:draft.attemptId,previewHash:draft.plan.previewHash,confirmReplacement:true});
  await owner.db.update(schema.payComponent).set({includedInPcb:true}).where(eq(schema.payComponent.id,travel.id));
   const analyze=async(state:string)=>{await clear();for(const n of state==='all'?tables:state==='batch'?['payroll_batch']:[])await owner.client.unsafe('analyze public.'+n);};
  // nested plans of the visibility function, per statistics state
  const notes:string[]=[];
  const probe=postgres(process.env.TEST_MIGRATION_DATABASE_URL??process.env.MIGRATION_DATABASE_URL??'',{max:1,onnotice:n=>{notes.push(String(n.message));}});
  for(const state of ['all','none','batch']){
   await analyze(state);
   for(const jcl of ['8','1']){
    notes.length=0;
    await probe.begin(async t=>{
     await t`load 'auto_explain'`;
     await t`select set_config('app.tenant_id',${b.tenantId},true),set_config('app.user_id',${ctx.userId!},true),set_config('jit','off',true),set_config('join_collapse_limit',${jcl},true)`;
     const [{id}]=await t`select id from payslip limit 1`;
     await t`select set_config('auto_explain.log_min_duration','0',true),set_config('auto_explain.log_nested_statements','on',true),set_config('auto_explain.log_analyze','on',true),set_config('auto_explain.log_buffers','on',true),set_config('client_min_messages','log',true)`;
     await t`select app.payroll_history_effective(${id}::uuid)`;
     await t`select set_config('auto_explain.log_min_duration','-1',true),set_config('client_min_messages','notice',true)`;
     const fns:[string,string][]=[['effective','app.payroll_history_effective(p.id)'],['self_issued','app.payroll_history_self_issued(p.id)'],['native_baseline','app.payroll_history_native_baseline(p.id)'],['import_reader',"app.payroll_import_tax_reader_compatible(p.employment_id,p.batch_id,p.statutory->'importedTaxBasis')"]];
     for(const [name,call] of fns){const at=performance.now();await t.unsafe(`select count(${call}) from payslip p`);say(`FN ${EMPLOYEES} ${state} jcl ${jcl} ${name} ${Math.round(performance.now()-at)} ms`);}
    });
    if(EMPLOYEES===60)say(`##### NESTED ${state} jcl ${jcl}\n`+notes.filter(n=>n.includes('hidden_revisions')).slice(0,1).map(n=>n.slice(n.indexOf('hidden.row_id=candidate')>0?0:0)).join('\n'));
   }
  }
  await probe.end();
  for(const state of ['all','none','batch'])for(const set of [[],[['join_collapse_limit','1']]] as [string,string][][]){
   await analyze(state);say(`##### employees ${EMPLOYEES} state ${state} set ${JSON.stringify(set)}`);g.__taxPlan={explain:false,out:say,set};
   const at=performance.now();let note='';
   try{note=String((await previewTaxBasisRecalculation(ctx,{companyId:b.companyId,year:2026,upToMonth:MONTHS,employmentIds:null})).eligibleCount);}catch(e){note=String(e).slice(0,200);}
   say(`##### TOTAL ${Math.round(performance.now()-at)} ms ${note}`);
  }
 }
 expect(1).toBe(1);
},1_200_000);
