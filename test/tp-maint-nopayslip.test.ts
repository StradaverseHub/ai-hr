/** Fictional history only; real RLS, canonical imports and released/staged graph visibility. */
import {afterAll,beforeEach,expect,it} from 'vitest';
import {createHash,randomUUID} from 'node:crypto';
import {eq,sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {hireEmployee} from '../core/org';
import {createBatch} from '../core/payroll';
import {seedPayrollCycleCatalog} from '../core/payroll-cycle';
import {previewPayrollHistoryUpload,confirmPayrollHistoryUpload,previewPayrollHistoryRevert,revertPayrollHistoryUpload} from '../core/payroll-history-revisions';
import {historyAnalyzeBatchTx} from '../core/payroll-history-import';
import {payrollHistoryMaintenanceRecords,payrollHistoryMaintenanceRecord} from '../core/payroll-history-maintenance-read';
import {requestPayrollHistoryConfirm,payrollHistoryJobHandler} from '../core/payroll-history-job';
import {runBulkJobTick} from '../core/bulk-job-worker';
import {personnelFormulaPermissionsTx} from '../core/pay-formula-personnel-permissions';
import {PAYROLL_HISTORY_HEADERS} from '../lib/payroll-history-import-schema';
import {toCsv} from '../lib/csv';
import {todayInKualaLumpur} from '../lib/hr-date';
import type {PayrollHistoryMaintenancePage} from '../lib/payroll-history-maintenance';
import type {HistoryContributionState} from '../lib/payroll-history-maintenance-lineage';
import type {ImportedPayrollValues} from '../lib/payroll-history-revisions';
import {owner,resetDb,seedBase,setModule,entitledCtx,closeAll,createAppUser,type Base} from './harness';
let b:Base,ctx:SessionContext,employee:SessionContext,employmentId:string,personId:string,cycleId:string;
function fixtureUserId(ctx:SessionContext){if(!ctx.userId)throw Error('This fixture requires an authenticated principal');return ctx.userId;}
const period=String(Number(todayInKualaLumpur().slice(0,4))-2)+'-01';
const csvRows=(code='F001',company='FCO',amount='1000.00',month=period)=>[[code,month,'ME','BASIC',company,amount],[code,month,'ME','EEEPF',company,'0.00'],[code,month,'ME','EESOCSO',company,'0.00'],[code,month,'ME','EEEIS',company,'0.00'],[code,month,'ME','PCB',company,'0.00']];
async function upload(amount='1000.00'){return previewPayrollHistoryUpload(ctx,{name:'fictional-history.csv',operationKey:randomUUID(),content:Buffer.from(toCsv([Array.from(PAYROLL_HISTORY_HEADERS),...csvRows('F001','FCO',amount)]))});}
async function accepted(amount='1000.00'){const preview=await upload(amount),result=await confirmPayrollHistoryUpload(ctx,{attemptId:preview.attemptId,previewHash:preview.plan.previewHash,confirmReplacement:true});return{preview,result};}
beforeEach(async()=>{
 await resetDb();b=await seedBase();await setModule(b.tenantId,'payroll','active');ctx=await entitledCtx(b);await owner.db.update(schema.company).set({companyLabel:'FCO'}).where(eq(schema.company.id,b.companyId));await seedPayrollCycleCatalog(ctx,b.companyId);
 cycleId=(await owner.db.select().from(schema.payrollCycle).where(eq(schema.payrollCycle.companyId,b.companyId))).find(c=>c.code==='ME')!.id;
 await owner.db.insert(schema.payComponent).values({tenantId:b.tenantId,code:'BASIC',name:'Fictional Basic',kind:'allowance',displayCategory:'basic',pcbRemunerationType:'normal',pcbExemptionCode:'PCB_TAXABLE'});
 const subject=await hireEmployee(ctx,{companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:period.slice(0,4)+'-01-01',employeeCode:'F001',person:{fullName:'Fictional historical employee',primaryEmail:'fictional-history@fixture.invalid'}});employmentId=subject.employmentId;personId=subject.personId;employee={...ctx,userId:await createAppUser(b.tenantId,personId,'employee'),personId,roles:['employee'],grants:undefined};
});
afterAll(closeAll);
off('lists and details accepted history without writes; amounts and exact source items remain distinct from impact information',async()=>{
 const {preview}=await accepted(),before=await owner.db.select().from(schema.payrollHistoryImportRevision),page=await payrollHistoryMaintenanceRecords(ctx,{limit:1});expect(page).toMatchObject({total:1,offset:0,limit:1});expect(page.items[0]).toMatchObject({companyId:b.companyId,employmentId,employeeNo:'F001',period,cycleId,withdrawn:false,canEdit:true,canRemove:true,unavailableReason:null,items:[],values:{basicSalary:'1000.00',grossPay:'1000.00'}});expect(page.items[0].itemCount).toBeGreaterThan(0);
 const detail=await payrollHistoryMaintenanceRecord(ctx,page.items[0].id);expect(detail?.auditTotal).toBe(1);expect(detail?.audit).toMatchObject([{attemptId:preview.attemptId,kind:'import'}]);expect(detail?.items.find(i=>i.code==='BASIC')).toMatchObject({amount:'1000.00',sourceAttemptId:preview.attemptId,sourceName:'fictional-history.csv'});expect(JSON.stringify(detail)).not.toContain('sourceContent');expect(JSON.stringify(detail)).not.toContain('chains');expect(await owner.db.select().from(schema.payrollHistoryImportRevision)).toEqual(before);
});
off('reports later native payroll as information without changing either history or the payroll run',async()=>{
 await accepted();const native=await createBatch(ctx,{companyId:b.companyId,payPeriod:period.slice(0,4)+'-02'}),before=await owner.db.select().from(schema.payslip),page=await payrollHistoryMaintenanceRecords(ctx);
 expect(page.items[0].impact.find(i=>i.kind==='payroll')).toMatchObject({count:1});expect(page.items[0].canEdit).toBe(true);expect(await owner.db.select().from(schema.payslip)).toEqual(before);expect((await owner.db.select().from(schema.payrollBatch).where(eq(schema.payrollBatch.id,native.batchId)))[0].status).toBe('draft');
});
off('enforces direct SQL granular overrides, company-set precedence and the current narrowed carrier',async()=>{
 await accepted();const permission=(as:SessionContext,key='payroll.history.import')=>withTenant(as,async tx=>(await tx.execute<{ok:boolean}>(sql`select app.payroll_history_maintenance_permission(${b.companyId}::uuid,${key}) ok`))[0].ok);
 expect(await permission(ctx)).toBe(true);expect(await permission(ctx,'payroll.tax-basis.view')).toBe(false);expect(await permission(employee)).toBe(false);
 await owner.db.insert(schema.payrollPermissionGrant).values({tenantId:b.tenantId,companyId:null,permissionKey:'payroll.history.import',role:'hr_admin',allowed:false});expect(await permission(ctx)).toBe(false);expect((await payrollHistoryMaintenanceRecords(ctx)).total).toBe(0);expect(await withTenant(ctx,tx=>tx.execute(sql`select * from app.payroll_history_maintenance_subjects(ARRAY[${b.companyId}::uuid],ARRAY['F001'],ARRAY[${period}],0,100)`))).toHaveLength(1);
 await owner.db.insert(schema.payrollPermissionGrant).values({tenantId:b.tenantId,companyId:b.companyId,permissionKey:'payroll.history.import',role:'hr_admin',allowed:true});expect(await permission(ctx)).toBe(true);
 const sets=await withTenant(ctx,tx=>personnelFormulaPermissionsTx(tx,ctx,[b.companyId],['payroll.history.import','payroll.history.revert']));expect(sets.get('payroll.history.import')!.has(b.companyId)).toBe(await permission(ctx));expect(sets.get('payroll.history.revert')!.has(b.companyId)).toBe(await permission(ctx,'payroll.history.revert'));
 const narrowed:SessionContext={...ctx,grants:[]};expect(await permission(narrowed)).toBe(false);expect((await payrollHistoryMaintenanceRecords(narrowed)).total).toBe(0);
 await owner.client`update payroll_permission_grant set role='employee' where tenant_id=${b.tenantId}::uuid and company_id=${b.companyId}::uuid and permission_key='payroll.history.import'`;expect(await permission(ctx)).toBe(false);const narrowedSet=await withTenant(ctx,tx=>personnelFormulaPermissionsTx(tx,ctx,[b.companyId],['payroll.history.import']));expect(narrowedSet.get('payroll.history.import')!.has(b.companyId)).toBe(false);
});
off('refuses invalid bounds and never exposes another tenant or an employee’s history through the direct RPC',async()=>{
 await accepted();expect(await payrollHistoryMaintenanceRecords(employee)).toMatchObject({total:0,items:[]});const id=(await payrollHistoryMaintenanceRecords(ctx)).items[0].id;expect(await payrollHistoryMaintenanceRecord(employee,id)).toBeNull();
 const other=await seedBase();await setModule(other.tenantId,'payroll','active');expect(await payrollHistoryMaintenanceRecord(await entitledCtx(other),id)).toBeNull();
 for(const args of [sql`null,25`,sql`0,null`,sql`0,101`])await expect(withTenant(ctx,tx=>tx.execute(sql`select app.payroll_history_maintenance_page(null,null,null,${args},false,null)`))).rejects.toThrow();
 await expect(payrollHistoryMaintenanceRecords(ctx,{limit:101})).rejects.toThrow();await expect(withTenant(ctx,tx=>tx.execute(sql`select app.payroll_history_maintenance_subjects(null,ARRAY['F001'],ARRAY[${period}],0,100)`))).rejects.toThrow();
});
off('retains original-employer labels after transfer without disclosing a new-employer code, Person directory or unrelated period/cycle',async()=>{
 await accepted();const [other]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'Fictional receiving employer'}).returning();
 await owner.client`update employment set company_id=${other.id}::uuid,employee_code='NEW-EMPLOYER-PRIVATE-CODE',hired_on='2099-01-01',terminated_on='2099-12-31' where id=${employmentId}::uuid`;
 await owner.client`update role_assignment set company_id=${b.companyId}::uuid where tenant_id=${b.tenantId}::uuid and app_user_id=${fixtureUserId(ctx)}::uuid and role='hr_admin'`;
 const scoped:SessionContext={...ctx,grants:[{role:'hr_admin',companyId:b.companyId}]},page=await payrollHistoryMaintenanceRecords(scoped);expect(page.total).toBe(1);expect(page.items[0]).toMatchObject({companyId:b.companyId,employeeNo:'F001'});expect(JSON.stringify(page)).not.toContain('NEW-EMPLOYER-PRIVATE-CODE');
 const rows=await withTenant(scoped,tx=>tx.execute<{recordId:string;companyId:string;employmentId:string;employeeNo:string;period:string;cycleId:string;hiredOn:string|null;terminatedOn:string|null;calendarEvidence:string;segment:unknown;unavailableReason:string|null}>(sql`select * from app.payroll_history_maintenance_subjects(ARRAY[${b.companyId}::uuid],ARRAY['F001'],ARRAY[${period}],0,100)`));expect(rows).toHaveLength(1);expect(rows[0]).toMatchObject({recordId:page.items[0].id,companyId:b.companyId,employmentId,employeeNo:'F001',period,cycleId});expect(rows[0].hiredOn).toBeNull();expect(rows[0].terminatedOn).toBeNull();expect(['retained_segment','retained_record']).toContain(rows[0].calendarEvidence);expect(rows[0].unavailableReason).toBeNull();expect(JSON.stringify(rows)).not.toContain('2099');const identities=await withTenant(scoped,tx=>tx.execute(sql`select * from app.payroll_history_maintenance_identity(ARRAY[${page.items[0].id}::uuid],0,100)`));expect(identities).toEqual(rows);expect(await withTenant(employee,tx=>tx.execute(sql`select * from app.payroll_history_maintenance_identity(ARRAY[${page.items[0].id}::uuid],0,100)`))).toEqual([]);expect(JSON.stringify(rows)).not.toContain('NEW-EMPLOYER-PRIVATE-CODE');
 expect(await withTenant(scoped,tx=>tx.execute(sql`select * from app.payroll_history_maintenance_subjects(ARRAY[${b.companyId}::uuid],ARRAY['F001'],ARRAY['2099-01'],0,100)`))).toEqual([]);
 expect(await withTenant(scoped,tx=>tx.select({id:schema.employment.id}).from(schema.employment).where(eq(schema.employment.id,employmentId)))).toEqual([]);
});
off('shows a bounded revision audit, preserves its revert actor and includes withdrawals only when requested',async()=>{
 await accepted();const second=await accepted('1100.00'),actorPerson=randomUUID();await owner.client`insert into person(id,tenant_id,full_name,primary_email) values(${actorPerson}::uuid,${b.tenantId}::uuid,'Fictional history reverter','fictional-reverter@fixture.invalid')`;const actorUser=await createAppUser(b.tenantId,actorPerson,'hr_admin'),reverter:SessionContext={...ctx,userId:actorUser,personId:actorPerson,grants:[{role:'hr_admin',companyId:null}]},review=await previewPayrollHistoryRevert(reverter,second.preview.attemptId);await revertPayrollHistoryUpload(reverter,second.preview.attemptId,review.previewHash,{acknowledgeWarnings:true});
 const page=await payrollHistoryMaintenanceRecords(ctx),detail=await payrollHistoryMaintenanceRecord(ctx,page.items[0].id);expect(detail?.auditTotal).toBe(3);expect(detail?.values?.grossPay).toBe('1000.00');expect(detail?.audit[0].actor).toContain('Fictional history reverter');
 const [audit]=await withTenant(ctx,tx=>tx.execute<{result:{total:number;items:unknown[]}}>(sql`select app.payroll_history_maintenance_audit(${page.items[0].id}::uuid,1) result`));expect(audit.result.total).toBe(3);expect(audit.result.items).toHaveLength(1);
});
off('keeps audited withdrawals out of the normal list while retaining their detail and original source',async()=>{
 const first=await accepted(),review=await previewPayrollHistoryRevert(ctx,first.preview.attemptId);await revertPayrollHistoryUpload(ctx,first.preview.attemptId,review.previewHash,{acknowledgeWarnings:true});expect((await payrollHistoryMaintenanceRecords(ctx)).total).toBe(0);const withdrawn=await payrollHistoryMaintenanceRecords(ctx,{includeWithdrawn:true});expect(withdrawn).toMatchObject({total:1,items:[{withdrawn:true,canEdit:false,canRemove:false,values:null}]});expect((await payrollHistoryMaintenanceRecord(ctx,withdrawn.items[0].id))?.auditTotal).toBe(2);
});
off('hides unreleased revisions even from a direct caller forging the stage GUC',async()=>{
 await accepted();const prior=(await payrollHistoryMaintenanceRecords(ctx)).items[0],preview=await upload('1200.00'),oldBudget=process.env.PAYROLL_HISTORY_CHUNK_BUDGET_MS;process.env.PAYROLL_HISTORY_CHUNK_BUDGET_MS='1';
 try{const job=await requestPayrollHistoryConfirm(ctx,{attemptId:preview.attemptId,previewHash:preview.plan.previewHash,confirmReplacement:true});if(!('jobId' in job))throw Error('Expected a staged fixture job');let found=false;
  for(let n=0;n<50;n++){await runBulkJobTick(owner.client,{handlers:[payrollHistoryJobHandler]});const [staged]=await owner.client<{n:number}[]>`select count(*)::integer n from app.payroll_history_staged_row where stage_id=${job.jobId}::uuid and relation='payroll_history_import_revision'`;if(staged.n){found=true;break;}}expect(found).toBe(true);
  const [row]=await withTenant(ctx,async tx=>{await tx.execute(sql`select set_config('app.payroll_history_stage',${job.jobId},true)`);return tx.execute<{result:PayrollHistoryMaintenancePage}>(sql`select app.payroll_history_maintenance_page(null,null,null,0,25,false,null) result`);});expect(row.result).toMatchObject({total:1,items:[{currentRevisionId:prior.currentRevisionId}]});expect((await payrollHistoryMaintenanceRecords(ctx)).items[0]).toMatchObject({currentRevisionId:prior.currentRevisionId,values:{grossPay:'1000.00'}});
 }finally{if(oldBudget===undefined)delete process.env.PAYROLL_HISTORY_CHUNK_BUDGET_MS;else process.env.PAYROLL_HISTORY_CHUNK_BUDGET_MS=oldBudget;}
});
const off=(..._:unknown[])=>{};const TABS=["payslip", "payroll_batch", "payroll_history_import_record", "payroll_history_import_snapshot", "payroll_history_import_revision"],KEEP:string[]|null=["payroll_batch", "payroll_history_import_record", "payroll_history_import_snapshot", "payroll_history_import_revision"];
async function stats(){if(!KEEP)return;for(const t of TABS){await owner.client`delete from pg_statistic where starelid=('public.'||${t})::regclass`;await owner.client`update pg_class set reltuples=-1,relpages=0 where oid=('public.'||${t})::regclass`;}for(const t of KEEP)await owner.client.unsafe('analyze public.'+t);}
it('matches independent SQL-page order/counts for 70 companies and 1,000 employments under all-company, scoped HR and employee authority',async()=>{
 for(const t of [...TABS,'employment','person','company'])await owner.client.unsafe(`alter table public.${t} set (autovacuum_enabled=false)`);if(!KEEP)for(const t of TABS)await owner.client.unsafe('analyze public.'+t);const T0=performance.now();
 const first=await accepted(),firstId=first.result.changes[0].recordId,attemptId=randomUUID(),reason='Fictional scale fixture accepted source';
 const companies=[{id:b.companyId,cycleId,periodId:'',batchId:randomUUID(),n:0},...Array.from({length:69},(_,index)=>({id:randomUUID(),cycleId:randomUUID(),periodId:randomUUID(),batchId:randomUUID(),n:index+1}))];
 const subjects=Array.from({length:999},(_,index)=>{const n=index+1,co=companies[n%70];return{n,companyId:co.id,cycleId:co.cycleId,batchId:co.batchId,personId:randomUUID(),employmentId:randomUUID(),recordId:randomUUID(),slipId:randomUUID(),revisionId:randomUUID(),code:'F'+String(n+1).padStart(4,'0')};});
 const values:ImportedPayrollValues={basicSalary:'1000.00',allowance:'0.00',overtimePay:'0.00',bonus:'0.00',grossPay:'1000.00',statutory:{epfEmployee:0,socsoEmployee:0,eisEmployee:0,pcb:0},otherDeductions:'0.00',totalDeductions:'0.00',netPay:'1000.00',employerCost:'1000.00'};
 const source=Buffer.from(toCsv([Array.from(PAYROLL_HISTORY_HEADERS),...subjects.flatMap(s=>csvRows(s.code,s.companyId))])),sourceHash=createHash('sha256').update(source).digest('hex'),valueHash=createHash('sha256').update(JSON.stringify(values)).digest('hex');
 const states=new Map(subjects.map(s=>{const state:HistoryContributionState={version:1,baselineSnapshotId:null,chains:{}};for(const [index,code,destination] of [[0,'BASIC','basic'],[1,'EEEPF','epf_employee'],[2,'EESOCSO','socso_employee'],[3,'EEEIS','eis_employee'],[4,'PCB','pcb']] as const){const key=index===0?'destination:basic':'statutory:'+destination;state.chains[key]=[{attemptId,item:{key,code,label:'Fictional '+code,originalCodes:[code],amount:index===0?'1000.00':'0.00',destination,direction:index===0?'earning':'statutory',sourceRows:[(s.n-1)*5+index+2]}}];}return[s.recordId,state] as const;}));
 const graph=subjects.map(s=>({...s,state:states.get(s.recordId)!})),plan={version:1,sourceHash,previewHash:'0'.repeat(64),companyIds:companies.map(c=>c.id),issues:[],counts:{created:999,replaced:0,unchanged:0,invalid:0},maintenance:{version:1,mode:'replace',reason},rows:graph.map(s=>({companyId:s.companyId,companyName:'Fictional scale employer',currency:'MYR',employmentId:s.employmentId,employeeNo:s.code,employeeName:'Fictional scale person '+s.n,period,cycleId:s.cycleId,cycleName:'Monthly',rowNums:Array.from({length:5},(_,i)=>(s.n-1)*5+i+2),operation:'create',values,valueHash,contributions:s.state}))};
 await owner.withTenant(ctx,async tx=>{
  await tx.execute(sql`insert into company(id,tenant_id,legal_name) select id,${b.tenantId}::uuid,'Fictional scale employer '||n from jsonb_to_recordset(${JSON.stringify(companies.slice(1))}::jsonb) c(id uuid,n integer)`);
  await tx.execute(sql`insert into payroll_cycle(id,tenant_id,company_id,name,code,run_type) select "cycleId",${b.tenantId}::uuid,id,'Monthly','ME','regular' from jsonb_to_recordset(${JSON.stringify(companies.slice(1))}::jsonb) c(id uuid,"cycleId" uuid)`);
  await tx.execute(sql`insert into pay_period(id,tenant_id,company_id,period,status) select "periodId",${b.tenantId}::uuid,id,${period},'open' from jsonb_to_recordset(${JSON.stringify(companies.slice(1))}::jsonb) c(id uuid,"periodId" uuid)`);
  await tx.execute(sql`insert into person(id,tenant_id,full_name,primary_email) select "personId",${b.tenantId}::uuid,'Fictional scale person '||n,'history-scale-'||n||'@fixture.invalid' from jsonb_to_recordset(${JSON.stringify(graph)}::jsonb) s("personId" uuid,n integer)`);
  await tx.execute(sql`insert into employment(id,tenant_id,person_id,company_id,employee_code,hired_on) select "employmentId",${b.tenantId}::uuid,"personId","companyId",code,${period+'-01'}::date from jsonb_to_recordset(${JSON.stringify(graph)}::jsonb) s("personId" uuid,"employmentId" uuid,"companyId" uuid,code text)`);
  await tx.execute(sql`insert into payroll_history_import_attempt(id,tenant_id,created_by,operation_key,source_name,mime_type,source_hash,source_content,company_ids,plan) values(${attemptId}::uuid,${b.tenantId}::uuid,${fixtureUserId(ctx)}::uuid,${randomUUID()}::uuid,'fictional-scale.csv','text/csv',${sourceHash},${source}::bytea,ARRAY[${sql.join(companies.map(c=>sql`${c.id}::uuid`),sql`, `)}]::uuid[],${JSON.stringify(plan)}::jsonb)`);
  await tx.execute(sql`insert into payroll_batch(id,tenant_id,company_id,pay_period_id,pay_period,run_type,run_seq,status,batch_date,payroll_cycle_id,history_import_attempt_id,history_import_cycle_name) select c."batchId",${b.tenantId}::uuid,c.id,p.id,${period},'adjustment',case when c.n=0 then 2 else 1 end,'draft',${period+'-28'}::date,c."cycleId",${attemptId}::uuid,'Monthly' from jsonb_to_recordset(${JSON.stringify(companies)}::jsonb) c(id uuid,n integer,"batchId" uuid,"cycleId" uuid) join pay_period p on p.company_id=c.id and p.tenant_id=${b.tenantId}::uuid and p.period=${period}`);
  await tx.execute(sql`insert into payroll_history_import_record(id,tenant_id,company_id,employment_id,period,cycle_id) select "recordId",${b.tenantId}::uuid,"companyId","employmentId",${period},"cycleId" from jsonb_to_recordset(${JSON.stringify(graph)}::jsonb) s("recordId" uuid,"companyId" uuid,"employmentId" uuid,"cycleId" uuid)`);
  await tx.execute(sql`insert into payslip(id,tenant_id,batch_id,employment_id,basic_salary,gross_pay,statutory,total_deductions,net_pay,employer_cost) select "slipId",${b.tenantId}::uuid,"batchId","employmentId",1000,1000,${JSON.stringify(values.statutory)}::jsonb,0,1000,1000 from jsonb_to_recordset(${JSON.stringify(graph)}::jsonb) s("slipId" uuid,"batchId" uuid,"employmentId" uuid)`);
  await tx.execute(sql`update payroll_batch batch set status='closed',employee_count=(select count(*) from payslip p where p.batch_id=batch.id),totals=(select jsonb_build_object('gross',sum(p.gross_pay),'net',sum(p.net_pay),'epfEmployee',0,'epfEmployer',0,'socsoEmployee',0,'socsoEmployer',0,'eisEmployee',0,'eisEmployer',0,'pcb',0) from payslip p where p.batch_id=batch.id) where batch.tenant_id=${b.tenantId}::uuid and batch.history_import_attempt_id=${attemptId}::uuid`);
  await tx.execute(sql`insert into payroll_history_import_snapshot(id,tenant_id,record_id,value_hash,"values") select "slipId",${b.tenantId}::uuid,"recordId",${valueHash},${JSON.stringify(values)}::jsonb from jsonb_to_recordset(${JSON.stringify(graph)}::jsonb) s("slipId" uuid,"recordId" uuid)`);
  await tx.execute(sql`insert into payroll_history_import_revision(id,tenant_id,record_id,ordinal,attempt_id,snapshot_id,kind,cycle_name,maintenance) select "revisionId",${b.tenantId}::uuid,"recordId",1,${attemptId}::uuid,"slipId",'import','Monthly',jsonb_build_object('version',1,'state',state,'operation','replace','reason',${reason}::text) from jsonb_to_recordset(${JSON.stringify(graph)}::jsonb) s("revisionId" uuid,"recordId" uuid,"slipId" uuid,state jsonb)`);
  await tx.execute(sql`insert into payroll_history_import_event(tenant_id,attempt_id,kind,actor_id,changes,detail) values(${b.tenantId}::uuid,${attemptId}::uuid,'confirmed',${fixtureUserId(ctx)}::uuid,${JSON.stringify(graph.map(s=>({recordId:s.recordId,revisionId:s.revisionId,previousRevisionId:null,snapshotId:s.slipId})))}::jsonb,'{}'::jsonb)`);
 });
 await stats();process.stderr.write('[tp] nopayslip part1 starts '+Math.round(performance.now()-T0)+'\n');
 const [shape]=await owner.client<{companies:number;employments:number}[]>`select count(distinct company_id)::integer companies,count(distinct employment_id)::integer employments from payroll_history_import_record where tenant_id=${b.tenantId}::uuid`;expect(shape).toEqual({companies:70,employments:1000});
 const expected=[{id:firstId,companyId:b.companyId,employmentId,employeeNo:'F001'},...subjects.map(s=>({id:s.recordId,companyId:s.companyId,employmentId:s.employmentId,employeeNo:s.code}))].sort((a,b)=>a.companyId<b.companyId?-1:a.companyId>b.companyId?1:a.employeeNo<b.employeeNo?-1:a.employeeNo>b.employeeNo?1:a.employmentId<b.employmentId?-1:1);
 async function collect(as:SessionContext,companyId?:string){const items:PayrollHistoryMaintenancePage['items']=[];let total=-1;for(let offset=0;offset<=1000;offset+=100){const page=await payrollHistoryMaintenanceRecords(as,{companyId,offset,limit:100});if(total<0)total=page.total;expect(page.total).toBe(total);items.push(...page.items);if(!page.items.length)return{total,items};}throw Error('Reader did not exhaust its bounded pages');}
 const keys=(items:PayrollHistoryMaintenancePage['items'])=>items.map(({id,companyId,employmentId,employeeNo})=>({id,companyId,employmentId,employeeNo}));const all=await collect(ctx);expect(all.total).toBe(1000);expect(keys(all.items)).toEqual(expected);expect(all.items.every(r=>r.values?.grossPay==='1000.00'&&r.items.length===0)).toBe(true);
 const requested = new Map<string,Set<string>>();
 for (const row of expected) {
  const codes = requested.get(row.companyId) ?? new Set<string>();
  codes.add(row.employeeNo);
  requested.set(row.companyId,codes);
 }
 const matchWorkbook = async (as:SessionContext, companyCodes:ReadonlyMap<string,ReadonlySet<string>>) =>
  withTenant(as,async tx=>{
   const batch = await historyAnalyzeBatchTx(as,tx,companyCodes);
   return [...batch.inputs].flatMap(([companyId,input])=>input.employees.map(employee=>({
    companyId, employmentId:employee.employmentId, employeeNo:employee.code,
   }))).sort((a,b)=>a.companyId.localeCompare(b.companyId)||String(a.employeeNo).localeCompare(String(b.employeeNo)));
  });
 const workbookOrder = expected.map(({companyId,employmentId,employeeNo})=>({companyId,employmentId,employeeNo}))
  .sort((a,b)=>a.companyId.localeCompare(b.companyId)||a.employeeNo.localeCompare(b.employeeNo));
 expect(await matchWorkbook(ctx,requested)).toEqual(workbookOrder);
 expect(await matchWorkbook(employee,requested)).toEqual([]);
 // Independent physical portal proof on the same 70-company / 1,000-subject graph.
 const allPhysical=[first.result.changes[0].snapshotId!,...subjects.map(row=>row.slipId)].sort();
 async function physical(as:SessionContext){const ids:string[]=[];let total=-1;for(let offset=0;offset<=1000;offset+=100){const page=await withTenant(as,tx=>tx.execute<{id:string;total:number}>(sql`select id,count(*)over()::integer total from public.payroll_history_native_payslip order by id limit 100 offset ${offset}`));if(!page.length)return{ids,total:Math.max(0,total)};if(total<0)total=page[0].total;expect(page.every(row=>row.total===total)).toBe(true);ids.push(...page.map(row=>row.id));}throw Error('Native portal did not exhaust bounded pages');}
 expect(await withTenant(ctx,tx=>tx.execute(sql`select * from app.payroll_history_native_tax_predecessors(ARRAY[${sql.join(allPhysical.map(id=>sql`${id}::uuid`),sql`, `)}]::uuid[])`))).toEqual([]);
 expect(await physical(ctx)).toEqual({ids:allPhysical,total:1000});expect(await physical(employee)).toEqual({ids:[first.result.changes[0].snapshotId!],total:1});expect(await withTenant(ctx,tx=>tx.execute(sql`select id from public.payroll_history_native_payslip_write limit 1`))).toEqual([]);
 const target=companies[1].id,one=await collect(ctx,target);expect(keys(one.items)).toEqual(expected.filter(r=>r.companyId===target));expect(one.total).toBe(expected.filter(r=>r.companyId===target).length);expect(await collect(employee)).toMatchObject({total:0,items:[]});
 await owner.client`update role_assignment set company_id=${target}::uuid where tenant_id=${b.tenantId}::uuid and app_user_id=${fixtureUserId(ctx)}::uuid and role='hr_admin'`;const scoped:SessionContext={...ctx,grants:[{role:'hr_admin',companyId:target}]},scopedRows=await collect(scoped);expect(await physical(scoped)).toEqual({ids:subjects.filter(row=>row.companyId===target).map(row=>row.slipId).sort(),total:subjects.filter(row=>row.companyId===target).length});expect(keys(scopedRows.items)).toEqual(keys(one.items));expect(scopedRows.total).toBe(one.total);expect(scopedRows.items.every(r=>r.values?.grossPay==='1000.00')).toBe(true);expect(await withTenant(scoped,tx=>tx.select({source:schema.payrollHistoryImportAttempt.sourceContent}).from(schema.payrollHistoryImportAttempt).where(eq(schema.payrollHistoryImportAttempt.id,attemptId)))).toEqual([]);const scopedDetail=await payrollHistoryMaintenanceRecord(scoped,scopedRows.items[0].id);expect(scopedDetail?.items.every(i=>i.sourceName===null)).toBe(true);expect(scopedDetail?.values?.grossPay).toBe('1000.00');expect(scopedDetail?.audit[0].sourceName).toBe('');
 const singleCompany = new Map([[target,requested.get(target)!]]);
 expect(await matchWorkbook(ctx,singleCompany)).toEqual(workbookOrder.filter(row=>row.companyId===target));
 expect(await matchWorkbook(scoped,singleCompany)).toEqual(workbookOrder.filter(row=>row.companyId===target));
 expect(await matchWorkbook(scoped,requested)).toEqual(workbookOrder.filter(row=>row.companyId===target));
 // Qualify one genuine retained native batch using the existing 70-company / 1,000-employment
 // population. Every original history assertion above remains independent and unchanged.
 await owner.client`update role_assignment set company_id=null where tenant_id=${b.tenantId}::uuid and app_user_id=${fixtureUserId(ctx)}::uuid and role='hr_admin'`;
 const nativeBatchId=randomUUID(),nativeRows=[{id:randomUUID(),employmentId},...subjects.map(row=>({id:randomUUID(),employmentId:row.employmentId}))],nativeIds=nativeRows.map(row=>row.id);
 await owner.withTenant(ctx,async tx=>{
  await tx.execute(sql`insert into payroll_batch(id,tenant_id,company_id,pay_period_id,pay_period,run_type,run_seq,status,batch_date,payroll_cycle_id,employee_count) select ${nativeBatchId}::uuid,${b.tenantId}::uuid,${b.companyId}::uuid,p.id,${period},'regular',coalesce((select max(run_seq)+1 from payroll_batch existing where existing.pay_period_id=p.id),1),'processed',${period+'-28'}::date,${cycleId}::uuid,1000 from pay_period p where p.tenant_id=${b.tenantId}::uuid and p.company_id=${b.companyId}::uuid and p.period=${period}`);
  await tx.execute(sql`insert into payslip(id,tenant_id,batch_id,employment_id,basic_salary,gross_pay,statutory,total_deductions,net_pay,employer_cost) select id,${b.tenantId}::uuid,${nativeBatchId}::uuid,"employmentId",1000,1000,'{}'::jsonb,0,1000,1000 from jsonb_to_recordset(${JSON.stringify(nativeRows)}::jsonb) s(id uuid,"employmentId" uuid)`);
 });
 await stats();process.stderr.write('[tp] nopayslip part2 starts '+Math.round(performance.now()-T0)+'\n');
 const complete=async(as:SessionContext,ids:readonly string[])=>withTenant(as,async tx=>(await tx.execute<{complete:boolean}>(sql`select app.payroll_history_native_anomaly_complete(${nativeBatchId}::uuid,ARRAY[${sql.join(ids.map(id=>sql`${id}::uuid`),sql`, `)}]::uuid[]) complete`))[0].complete);
 expect((await owner.db.select().from(schema.payslip).where(eq(schema.payslip.batchId,nativeBatchId)))).toHaveLength(1000);
 expect(await complete(ctx,nativeIds)).toBe(true);expect(await complete(ctx,nativeIds.slice().reverse())).toBe(true);expect(await complete(ctx,nativeIds.slice(1))).toBe(false);expect(await complete(ctx,[...nativeIds,randomUUID()])).toBe(false);expect(await complete(employee,nativeIds)).toBe(false);
 const legacySystem:SessionContext={tenantId:b.tenantId,roles:['hr_admin']};expect(await complete(legacySystem,nativeIds)).toBe(true);
 await owner.client`update role_assignment set company_id=${b.companyId}::uuid where tenant_id=${b.tenantId}::uuid and app_user_id=${fixtureUserId(ctx)}::uuid and role='hr_admin'`;
 const originalOnly:SessionContext={...ctx,grants:[{role:'hr_admin',companyId:b.companyId}]};expect(await complete(originalOnly,nativeIds)).toBe(true);
 // The legacy scoped SYSTEM carrier has current-employer rights only; its visible subset is not complete.
 const systemOriginalOnly:SessionContext={tenantId:b.tenantId,roles:['hr_admin'],grants:[{role:'hr_admin',companyId:b.companyId}]};expect(await complete(systemOriginalOnly,nativeIds)).toBe(false);
 await owner.client`update role_assignment set company_id=${target}::uuid where tenant_id=${b.tenantId}::uuid and app_user_id=${fixtureUserId(ctx)}::uuid and role='hr_admin'`;expect(await complete(scoped,nativeIds)).toBe(false);
 const foreign=await seedBase();await setModule(foreign.tenantId,'payroll','active');expect(await complete(await entitledCtx(foreign),nativeIds)).toBe(false);
 process.stderr.write('[tp] nopayslip done '+Math.round(performance.now()-T0)+'\n');
},600000);

off('uses only retained accepted names when a transferred subject’s current name changes and the latest correction has no name',async()=>{
 const month='2026-01',content=(amount:string)=>Buffer.from(toCsv([Array.from(PAYROLL_HISTORY_HEADERS),...csvRows('F001','FCO',amount,month)]));
 const first=await previewPayrollHistoryUpload(ctx,{name:'fictional-original-2026.csv',operationKey:randomUUID(),content:content('1000.00')});await confirmPayrollHistoryUpload(ctx,{attemptId:first.attemptId,previewHash:first.plan.previewHash,confirmReplacement:true});
 const id=(await payrollHistoryMaintenanceRecords(ctx,{period:month})).items[0].id,[receiving]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'Fictional new employer'}).returning();
 await owner.client`update employment set company_id=${receiving.id}::uuid,employee_code='PRIVATE-NEW-CODE' where id=${employmentId}::uuid`;await owner.client`update person set full_name='Private receiving-employer current name' where id=${personId}::uuid`;await owner.client`update role_assignment set company_id=${b.companyId}::uuid where tenant_id=${b.tenantId}::uuid and app_user_id=${fixtureUserId(ctx)}::uuid and role='hr_admin'`;
 const scoped:SessionContext={...ctx,grants:[{role:'hr_admin',companyId:b.companyId}]};
 // The approved versioned writer uses the accepted original-record identity; current Employment RLS
 // deliberately hides the transferred subject, so this later frozen plan has no current name.
 const correction=await previewPayrollHistoryUpload(scoped,{name:'fictional-correction-2026.csv',operationKey:randomUUID(),content:content('1100.00'),maintenance:{version:1,mode:'replace',reason:'Reviewed original-employer correction'}});expect(correction.plan.rows[0].employeeName).toBeNull();expect(correction.plan.counts.invalid).toBe(0);await expect(confirmPayrollHistoryUpload(scoped,{attemptId:correction.attemptId,previewHash:correction.plan.previewHash,confirmReplacement:true})).rejects.toThrow(/reviewed payroll history job/);
 const page=await payrollHistoryMaintenanceRecords(scoped,{period:month}),detail=await payrollHistoryMaintenanceRecord(scoped,id);expect(page.items[0].employeeName).toBe('Fictional historical employee');expect(detail?.employeeName).toBe('Fictional historical employee');expect(JSON.stringify({page,detail})).not.toContain('Private receiving-employer current name');expect((await payrollHistoryMaintenanceRecords(scoped,{search:'Private receiving-employer current name'})).total).toBe(0);expect((await payrollHistoryMaintenanceRecords(scoped,{search:'Fictional historical employee'})).total).toBe(1);
 // The same original-employer authority must work through the actual sealed, atomic kernel path.
 const staged=await previewPayrollHistoryUpload(scoped,{name:'fictional-staged-correction.csv',operationKey:randomUUID(),content:content('1200.00'),maintenance:{version:1,mode:'update_listed',reason:'Reviewed staged original-employer correction'}});expect(staged.plan.rows[0].employeeName).toBeNull();
 const job=await requestPayrollHistoryConfirm(scoped,{attemptId:staged.attemptId,previewHash:staged.plan.previewHash,confirmReplacement:true});if(!('jobId' in job))throw Error('Expected the real staged correction job');
 for(let n=0;n<60;n++){await runBulkJobTick(owner.client,{handlers:[payrollHistoryJobHandler]});const [status]=await owner.db.select().from(schema.bulkJob).where(eq(schema.bulkJob.id,job.jobId));if(status.state==='completed')break;if(status.state==='failed')throw Error(status.error??'Staged correction failed');}
 expect((await owner.db.select().from(schema.bulkJob).where(eq(schema.bulkJob.id,job.jobId)))[0].state).toBe('completed');
 const finalDetail=await payrollHistoryMaintenanceRecord(scoped,id),finalPage=await payrollHistoryMaintenanceRecords(scoped,{period:month});expect(finalDetail?.values?.basicSalary).toBe('1200.00');expect(finalDetail?.employeeName).toBe('Fictional historical employee');expect(finalPage.items[0].employeeName).toBe('Fictional historical employee');expect(JSON.stringify({finalDetail,finalPage})).not.toContain('Private receiving-employer current name');
 expect(await withTenant(scoped,tx=>tx.select({id:schema.employment.id}).from(schema.employment).where(eq(schema.employment.id,employmentId)))).toEqual([]);
 expect((await payrollHistoryMaintenanceRecords(scoped,{companyId:receiving.id})).total).toBe(0);
});

off('accepts the existing 50,000-source-row metadata bound while keeping output pages and offsets bounded',async()=>{
 await accepted();const id=(await payrollHistoryMaintenanceRecords(ctx)).items[0].id;
 expect(await withTenant(ctx,tx=>tx.execute(sql`select * from app.payroll_history_maintenance_identity(ARRAY(select ${id}::uuid from generate_series(1,50000)),0,1)`))).toHaveLength(1);
 expect(await withTenant(ctx,tx=>tx.execute(sql`select * from app.payroll_history_maintenance_subjects(ARRAY[${b.companyId}::uuid],ARRAY(select 'F001'::text from generate_series(1,50000)),ARRAY[${period}],0,1)`))).toHaveLength(1);
 await expect(withTenant(ctx,tx=>tx.execute(sql`select * from app.payroll_history_maintenance_identity(ARRAY(select ${id}::uuid from generate_series(1,50001)),0,1)`))).rejects.toThrow();
 await expect(withTenant(ctx,tx=>tx.execute(sql`select * from app.payroll_history_maintenance_subjects(ARRAY[${b.companyId}::uuid],ARRAY(select 'F001'::text from generate_series(1,50001)),ARRAY[${period}],0,1)`))).rejects.toThrow();
 await expect(withTenant(ctx,tx=>tx.execute(sql`select * from app.payroll_history_maintenance_identity(ARRAY[${id}::uuid],1000001,1)`))).rejects.toThrow();
 await expect(withTenant(ctx,tx=>tx.execute(sql`select * from app.payroll_history_maintenance_identity(ARRAY[${id}::uuid],0,501)`))).rejects.toThrow();
});

async function retainedRefusal(action:Promise<unknown>,state:string,reason:RegExp){let caught:unknown;try{await action;}catch(error){caught=error;}expect(caught).toBeDefined();let matched=false;for(let n=0,value=caught;n<8&&value&&typeof value==='object';n++){const e=value as {code?:unknown;message?:unknown;cause?:unknown};if(e.code===state&&typeof e.message==='string'&&reason.test(e.message))matched=true;value=e.cause;}expect(matched,'Expected exact retained-history SQL refusal').toBe(true);}
off('admits no free-value, foreign-principal, stale-hash or orphan retained-history payslip through the direct insertion RPC',async()=>{
 const first=await accepted(),recordId=first.result.changes[0].recordId;
 const preview=await previewPayrollHistoryUpload(ctx,{name:'reviewed-existing-record.csv',content:Buffer.from(toCsv([Array.from(PAYROLL_HISTORY_HEADERS),...csvRows('F001','FCO','1100.00')])),maintenance:{version:1,mode:'replace',reason:'Reviewed existing-record correction'}});
 const [original]=await owner.db.select().from(schema.payrollBatch).where(eq(schema.payrollBatch.historyImportAttemptId,first.preview.attemptId));
 const [batch]=await owner.db.insert(schema.payrollBatch).values({tenantId:b.tenantId,companyId:b.companyId,payPeriodId:original.payPeriodId,payPeriod:period,batchDate:period+'-01',runType:'adjustment',runSeq:100,status:'draft',payrollCycleId:cycleId,historyImportAttemptId:preview.attemptId,historyImportCycleName:preview.plan.rows[0].cycleName}).returning();
 const insert=(as:SessionContext,hash=preview.plan.previewHash,batchId=batch.id,id=recordId)=>withTenant(as,tx=>tx.execute(sql`select app.payroll_history_maintenance_payslip(${preview.attemptId}::uuid,${hash},${batchId}::uuid,${id}::uuid)`));
 await retainedRefusal(insert(employee),'42501',/retained_insert_forbidden/);
 await retainedRefusal(insert(ctx,'0'.repeat(64)),'42501',/retained_insert_forbidden/);
 await retainedRefusal(insert(ctx,preview.plan.previewHash,original.id),'42501',/retained_insert_step_required/);
 await retainedRefusal(insert(ctx,preview.plan.previewHash,batch.id,randomUUID()),'42501',/retained_insert_forbidden/);
 // Actor-owned JSON is not privileged adjudication; even exact IDs require a real sealed pending step.
 await retainedRefusal(insert(ctx),'42501',/retained_insert_step_required/);
 expect(await owner.db.select().from(schema.payslip).where(eq(schema.payslip.batchId,batch.id))).toEqual([]);
 const [source]=await owner.db.select().from(schema.payrollHistoryImportAttempt).where(eq(schema.payrollHistoryImportAttempt.id,preview.attemptId));
 const forgedId=randomUUID(),forgedPlan=structuredClone(source.plan);forgedPlan.previewHash='f'.repeat(64);forgedPlan.rows[0].values!.basicSalary='9999.00';
 await withTenant(ctx,tx=>tx.insert(schema.payrollHistoryImportAttempt).values({...source,id:forgedId,operationKey:randomUUID(),plan:forgedPlan}));
 const forgedJob=await requestPayrollHistoryConfirm(ctx,{attemptId:forgedId,previewHash:forgedPlan.previewHash,confirmReplacement:true});if(!('jobId' in forgedJob))throw Error('Expected the canonical job adjudication');
 for(let n=0;n<30;n++){await runBulkJobTick(owner.client,{handlers:[payrollHistoryJobHandler]});const [status]=await owner.db.select().from(schema.bulkJob).where(eq(schema.bulkJob.id,forgedJob.jobId));if(status.state==='failed')break;}
 const [refused]=await owner.db.select().from(schema.bulkJob).where(eq(schema.bulkJob.id,forgedJob.jobId));expect(refused.state).toBe('failed');expect(refused.error).toMatch(/source|master data|permissions|target revisions|changed/i);
 expect(await owner.db.select().from(schema.bulkJobStep).where(eq(schema.bulkJobStep.jobId,forgedJob.jobId))).toEqual([]);
 expect(await owner.db.select().from(schema.payrollHistoryImportRevision).where(eq(schema.payrollHistoryImportRevision.attemptId,forgedId))).toEqual([]);
 await owner.db.insert(schema.payrollPermissionGrant).values({tenantId:b.tenantId,companyId:b.companyId,permissionKey:'payroll.history.import',role:'hr_admin',allowed:false});
 await retainedRefusal(insert(ctx),'42501',/retained_insert_forbidden/);
 expect((await payrollHistoryMaintenanceRecord(ctx,recordId))).toBeNull();
});
