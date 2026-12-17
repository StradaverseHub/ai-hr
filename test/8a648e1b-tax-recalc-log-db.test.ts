/**
 * Board 8a648e1b — Recalculate Income Tax: the Preview Recalculation Log, Refresh of an expired preview, the
 * cross-company employee search and the per-company year list, against the real database and worker. Fictional
 * fixtures: imported January–March 2026 history for one employee (travel allowance outside PCB when imported, inside it
 * now), plus native payroll in a second company where needed.
 *
 *  · the log (app.payroll_tax_basis_job_log, 10120) lists the jobs of the companies the caller may view, whoever
 *    submitted them, newest first, with reference, criteria and employee counts; reading it (or a job) never queues,
 *    runs or confirms anything; only the submitter's own jobs carry a review state; a colleague sees a permitted job and
 *    never one with a company they may not view; a job disappears once the caller may not view one of its companies;
 *  · an employee completed with a month kept as processed (2431c098) counts as need attention, never as done;
 *  · an expired preview cannot be confirmed; Refresh reads the same choices and queues one new preview per job;
 *  · the same selection gives identical results through the background job, the direct preview and a refresh;
 *  · search without a company covers every permitted company, one line per employment, never a forbidden company;
 *    nothing is preloaded; its history part (app.payroll_tax_basis_subject_search, 10120) finds an employee who left
 *    during the tax year under the company that paid them, and never a company the caller may not view, even asked;
 *  · each company's years come from processed or closed payroll only.
 */
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {and,eq,sql} from 'drizzle-orm';
import {randomUUID} from 'node:crypto';
import {withTenant,type SessionContext} from '../db/client';
import * as S from '../db/schema';
import {runBulkJobTick} from '../core/bulk-job-worker';
import {createCompany} from '../core/admin';
import {hireEmployee} from '../core/org';
import {setCompensation} from '../core/comp';
import {setPayrollBatchComponent} from '../core/pay-components';
import {setStatutoryProfileMY} from '../localization/my/statutory';
import {createBatch,generatePayslips} from '../core/payroll';
import {seedPayrollCycleCatalog} from '../core/payroll-cycle';
import {previewPayrollHistoryUpload,confirmPayrollHistoryUpload} from '../core/payroll-history-revisions';
import {previewTaxBasisRecalculation,searchCurrentTaxBasisEmployees,taxBasisOptions} from '../core/payroll-tax-basis';
import {listTaxBasisJobs,readTaxBasisGroupProgress,readTaxBasisJobRefresh,requestTaxBasisGroupConfirmation,requestTaxBasisGroupPreview,taxBasisGroupJobHandler} from '../core/payroll-tax-basis-group';
import {taxBasisOfferedYears,type TaxBasisEmployee,type TaxBasisSelection} from '../lib/payroll-tax-basis';
import {PAYROLL_HISTORY_HEADERS} from '../lib/payroll-history-import-schema';
import {toCsv} from '../lib/csv';
import {closeAll,createAppUser,entitledCtx,owner,resetDb,seedBase,setModule,type Base} from './harness';
// Two connections leave exactly one background permit, as on the installed staging worker.
vi.hoisted(()=>{
 vi.stubEnv('AIHR_DB_PROCESS_ROLE','worker');
 vi.stubEnv('AIHR_DB_POOL_MAX','2');
});
beforeAll(()=>vi.unstubAllEnvs());

let b:Base,ctx:SessionContext,employee:string;
const rows=['01','02','03'].flatMap(month=>[
 ['0007',`2026-${month}`,'ME','BASIC','TAXCO','5000'],['0007',`2026-${month}`,'ME','TRV','TAXCO','500'],
 ['0007',`2026-${month}`,'ME','EEEPF','TAXCO','0'],['0007',`2026-${month}`,'ME','EESOCSO','TAXCO','0'],
 ['0007',`2026-${month}`,'ME','EEEIS','TAXCO','0'],['0007',`2026-${month}`,'ME','PCB','TAXCO','0'],
]);
const selection=():TaxBasisSelection=>({companyId:b.companyId,year:2026,upToMonth:3,employmentIds:[employee]});
const jobCount=async()=>(await owner.client<{n:number}[]>`select count(*)::int as n from bulk_job where kind='payroll_tax_basis_group'`)[0].n;
type Finished={progress:{state:string};employees?:TaxBasisEmployee[];previews?:{totals:unknown}[]};
async function finish(id:string):Promise<Finished>{
 for(let tick=0;tick<20;tick++){
  await runBulkJobTick(owner.client,{handlers:[taxBasisGroupJobHandler]});
  const result=await readTaxBasisGroupProgress(ctx,id);
  if(result.progress.state==='completed')return result as Finished;
  expect(result.progress.state,JSON.stringify(result.progress)).not.toBe('failed');
 }
 throw Error('The recalculation job did not finish.');
}
const strip=(employees:readonly TaxBasisEmployee[])=>employees.map(({companyId:_id,companyName:_name,...rest})=>rest);
const denyView=(companyId:string)=>owner.db.insert(S.payrollPermissionGrant).values({tenantId:b.tenantId,companyId,permissionKey:'payroll.tax-basis.view',role:'hr_admin',allowed:false});

beforeEach(async()=>{
 await resetDb();b=await seedBase();await setModule(b.tenantId,'payroll','active');ctx=await entitledCtx(b);
 await owner.db.update(S.company).set({companyLabel:'TAXCO'}).where(eq(S.company.id,b.companyId));await seedPayrollCycleCatalog(ctx,b.companyId);
 const [travel]=await owner.db.insert(S.payComponent).values({tenantId:b.tenantId,code:'TRV',name:'Travel allowance',kind:'allowance',displayCategory:'allowance',includedInPcb:false,pcbRemunerationType:'normal',pcbExemptionCode:'PCB_TAXABLE'}).returning({id:S.payComponent.id});
 employee=(await hireEmployee(ctx,{person:{fullName:'Fictional Aina',primaryEmail:'tax-log-fixture@example.test'},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',employeeCode:'0007',hiredOn:'2025-01-01'})).employmentId;
 const draft=await previewPayrollHistoryUpload(ctx,{name:'source.csv',operationKey:randomUUID(),content:Buffer.from(toCsv([Array.from(PAYROLL_HISTORY_HEADERS),...rows]))});
 expect(draft.plan.counts.invalid).toBe(0);
 await confirmPayrollHistoryUpload(ctx,{attemptId:draft.attemptId,previewHash:draft.plan.previewHash,confirmReplacement:true});
 await owner.db.update(S.payComponent).set({includedInPcb:true}).where(eq(S.payComponent.id,travel.id));
});
afterAll(closeAll);

describe('8a648e1b Preview Recalculation Log',()=>{
 it('lists jobs with reference, criteria and counts; reading never runs a job; a colleague sees the job but cannot review it',async()=>{
  const key=randomUUID();
  const id=await requestTaxBasisGroupPreview(ctx,[selection()],key);
  // A repeated submission with the same key (double click, page refresh) is the same job.
  expect(await requestTaxBasisGroupPreview(ctx,[selection()],key)).toBe(id);
  expect(await jobCount()).toBe(1);
  const [waiting]=(await listTaxBasisJobs(ctx)).rows;
  expect(waiting).toMatchObject({id,mine:true,reference:'TAXJ-'+id.slice(0,8).toUpperCase(),phase:'preview',status:'pending',year:2026,upToMonth:3,
   selection:'selected',selectedCount:1,counts:null,finishedAt:null,review:null,companies:[{id:b.companyId}]});

  const preview=await finish(id);
  const page=await listTaxBasisJobs(ctx);
  expect(page.next).toBeNull();
  expect(page.rows).toEqual([expect.objectContaining({id,phase:'preview',status:'completed',percent:100,year:2026,upToMonth:3,selection:'selected',selectedCount:1,
   counts:{total:1,done:1,failed:0,attention:0},review:'open',confirmUntil:expect.any(String),finishedAt:expect.any(String)})]);

  // Reading the log and reopening the job only read: no job is queued, run or confirmed.
  for(let n=0;n<2;n++){await listTaxBasisJobs(ctx);await readTaxBasisGroupProgress(ctx,id);}
  expect(await jobCount()).toBe(1);
  expect(await owner.db.select().from(S.payrollTaxBasisRevision)).toEqual([]);
  // Another payroll administrator of the same company sees the job, submitted by someone else: no review state, so no
  // confirmation from the log (jobs stay with their submitter).
  const colleague=await createAppUser(b.tenantId,null,'hr_admin');
  const seen=(await listTaxBasisJobs({...ctx,userId:colleague})).rows;
  expect(seen).toEqual([{...page.rows[0],mine:false,review:null,confirmUntil:null}]);
  expect(page.rows[0].mine).toBe(true);

  // The same selection gives identical results through the background job and the direct preview.
  const direct=await previewTaxBasisRecalculation(ctx,selection());
  expect(strip(preview.employees!)).toEqual(strip(direct.employees));
  expect(preview.previews?.[0].totals).toEqual(direct.totals);

  const confirmation=await requestTaxBasisGroupConfirmation(ctx,id);
  await finish(confirmation);
  const after=(await listTaxBasisJobs(ctx)).rows;
  expect(after.map(row=>[row.id,row.phase,row.status])).toEqual([[confirmation,'confirmation','completed'],[id,'preview','completed']]);
  expect(after[0]).toMatchObject({year:2026,upToMonth:3,selection:'selected',selectedCount:1,counts:{total:1,done:1,failed:0,attention:0},review:null});
  expect(after[1].review).toBe('confirmed');
  expect((await listTaxBasisJobs({...ctx,userId:colleague})).rows.map(row=>[row.id,row.mine,row.review])).toEqual([[confirmation,false,null],[id,false,'confirmed']]);
  expect(await owner.db.select().from(S.payrollTaxBasisRevision)).toHaveLength(3);
 },120000);

 it('never lists a job once the caller may not view one of its companies',async()=>{
  const id=await requestTaxBasisGroupPreview(ctx,[selection()],randomUUID());
  await finish(id);
  expect((await listTaxBasisJobs(ctx)).rows.map(row=>row.id)).toEqual([id]);
  await denyView(b.companyId);
  expect((await listTaxBasisJobs(ctx)).rows).toEqual([]);
  expect(await readTaxBasisJobRefresh(ctx,id)).toBeNull();
 },120000);

 it('shows a second user a job of a company they may view, whoever submitted it, and never a job with a company they may not',async()=>{
  const other=(await createCompany(ctx,{legalName:'Fictional Other Sdn Bhd',country:'MY',currency:'MYR'})).id;
  const elsewhere={companyId:other,year:2026,upToMonth:3,employmentIds:null};
  const permitted=await requestTaxBasisGroupPreview(ctx,[selection()],randomUUID());
  const forbidden=await requestTaxBasisGroupPreview(ctx,[elsewhere],randomUUID());
  const mixed=await requestTaxBasisGroupPreview(ctx,[selection(),elsewhere],randomUUID());
  // The submitter may view both companies: all three jobs, newest first, each with its own companies.
  const mine=(await listTaxBasisJobs(ctx)).rows;
  expect(mine.map(row=>[row.id,row.mine,row.companies.map(company=>company.id).sort()])).toEqual([
   [mixed,true,[b.companyId,other].sort()],[forbidden,true,[other]],[permitted,true,[b.companyId]]]);
  // A second payroll administrator scoped to the first company only (the role assignment and the session agree).
  const [user]=await owner.db.insert(S.appUser).values({tenantId:b.tenantId,workosUserId:'user_'+randomUUID(),personId:null}).returning({id:S.appUser.id});
  await owner.db.insert(S.roleAssignment).values({tenantId:b.tenantId,appUserId:user.id,companyId:b.companyId,role:'hr_admin'});
  const second:SessionContext={...ctx,userId:user.id,roles:['hr_admin'],grants:[{role:'hr_admin',companyId:b.companyId}]};
  const seen=(await listTaxBasisJobs(second)).rows;
  // Only the permitted company's job; a job with the other company, alone or beside the permitted one, never appears.
  expect(seen.map(row=>[row.id,row.mine,row.companies,row.submittedBy,row.review])).toEqual([[permitted,false,[{id:b.companyId,name:expect.any(String)}],mine[2].submittedBy,null]]);
  expect(JSON.stringify(seen)).not.toContain(other);
  expect(JSON.stringify(seen)).not.toContain('Fictional Other Sdn Bhd');
  // A session without a current principal (a claimed grant the user does not hold) sees nothing.
  expect((await listTaxBasisJobs({...second,grants:[{role:'hr_admin',companyId:other}]})).rows).toEqual([]);
 },120000);

 it('refuses to confirm an expired preview; Refresh queues one new preview with the same choices and identical results',async()=>{
  const id=await requestTaxBasisGroupPreview(ctx,[selection()],randomUUID());
  const original=await finish(id);
  await owner.client`update bulk_job set finished_at=now()-interval '16 minutes',updated_at=now()-interval '16 minutes' where id=${id}::uuid`;
  const [expired]=(await listTaxBasisJobs(ctx)).rows;
  expect(expired).toMatchObject({id,review:'expired',confirmUntil:null});
  await expect(requestTaxBasisGroupConfirmation(ctx,id)).rejects.toThrow(/unavailable/);

  const refresh=await readTaxBasisJobRefresh(ctx,id);
  expect(refresh?.selections).toEqual([selection()]);
  // The selected employee's name line comes from the job's own preview (nothing is preloaded).
  expect(refresh?.employees).toEqual([{id:employee,companyId:b.companyId,employeeNo:'0007',name:'Fictional Aina'}]);
  expect((await readTaxBasisJobRefresh(ctx,id))?.operationKey).toBe(refresh?.operationKey);
  expect(refresh?.operationKey).not.toBe(id);
  // Only the submitter's own finished preview can be refreshed.
  const colleague=await createAppUser(b.tenantId,null,'hr_admin');
  expect(await readTaxBasisJobRefresh({...ctx,userId:colleague},id)).toBeNull();
  expect(await readTaxBasisJobRefresh(ctx,randomUUID())).toBeNull();

  const fresh=await requestTaxBasisGroupPreview(ctx,refresh!.selections,refresh!.operationKey);
  expect(await requestTaxBasisGroupPreview(ctx,refresh!.selections,refresh!.operationKey)).toBe(fresh);
  expect(fresh).not.toBe(id);
  const refreshed=await finish(fresh);
  expect(strip(refreshed.employees!)).toEqual(strip(original.employees!));
  expect((await listTaxBasisJobs(ctx)).rows.map(row=>[row.id,row.review])).toEqual([[fresh,'open'],[id,'expired']]);
 },120000);

 it('counts an employee completed with a month kept as processed as need attention, never as done',async()=>{
  await setModule(b.tenantId,'typed_pay_components','active');ctx=await entitledCtx(b);
  const coB=(await createCompany(ctx,{legalName:'Fictional Kept Month Sdn Bhd',country:'MY',currency:'MYR'})).id;
  await seedPayrollCycleCatalog(ctx,coB);
  const [{id:deptB}]=await owner.db.insert(S.department).values({tenantId:b.tenantId,companyId:coB,name:'Fictional operations'}).returning({id:S.department.id});
  const hired=await hireEmployee(ctx,{person:{fullName:'Fictional kept-month employee',primaryEmail:'tax-log-kept@example.test'},companyId:coB,departmentId:deptB,employmentType:'full_time',employeeCode:'K001',hiredOn:'2025-01-01'});
  await setCompensation(ctx,{employmentId:hired.employmentId,basicSalary:5000,effectiveFrom:'2025-01-01'});
  await setStatutoryProfileMY(ctx,{personId:hired.personId,icNumber:'860606065555',taxCategory:1,numChildren:0});
  const [allowance]=await owner.db.insert(S.payComponent).values({tenantId:b.tenantId,code:'TRV2',name:'Fictional site travel',kind:'allowance',displayCategory:'allowance',includedInPcb:true,includedInEpf:false,includedInSocsoEis:false,pcbRemunerationType:'normal',pcbExemptionCode:'PCB_NON-TAXABLE'}).returning({id:S.payComponent.id});
  const batches:string[]=[];
  for(const period of ['2026-01','2026-02']){
   const {batchId}=await createBatch(ctx,{companyId:coB,payPeriod:period});batches.push(batchId);
   await setPayrollBatchComponent(ctx,{batchId,employmentId:hired.employmentId,componentId:allowance.id,amount:500});await generatePayslips(ctx,{batchId});
  }
  await owner.db.update(S.payComponent).set({pcbExemptionCode:'PCB_TAXABLE'}).where(eq(S.payComponent.id,allowance.id));
  // February paid money but its Pay Item lines were not kept: it is kept as processed (2431c098).
  const [feb]=await owner.db.select().from(S.payslip).where(and(eq(S.payslip.batchId,batches[1]),eq(S.payslip.employmentId,hired.employmentId)));
  await owner.db.update(S.payslip).set({basicSalary:'0.00',statutory:{...(feb.statutory as Record<string,unknown>),componentLines:[]}}).where(eq(S.payslip.id,feb.id));

  const id=await requestTaxBasisGroupPreview(ctx,[{companyId:coB,year:2026,upToMonth:2,employmentIds:null}],randomUUID());
  const preview=await finish(id);
  expect(preview.employees?.map(row=>[row.id,row.status])).toEqual([[hired.employmentId,'ready']]);
  const [previewRow]=(await listTaxBasisJobs(ctx)).rows;
  expect(previewRow).toMatchObject({id,status:'completed_with_errors',selection:'all',selectedCount:null,counts:{total:1,done:0,failed:0,attention:1},review:'open'});

  const confirmation=await requestTaxBasisGroupConfirmation(ctx,id);
  await finish(confirmation);
  const [confirmRow]=(await listTaxBasisJobs(ctx)).rows;
  expect(confirmRow).toMatchObject({id:confirmation,phase:'confirmation',status:'completed_with_errors',selection:'all',counts:{total:1,done:0,failed:0,attention:1}});
 },180000);
});

describe('8a648e1b search and years',()=>{
 it('searches every permitted company without a company chosen, one line per employment, never a forbidden company',async()=>{
  const trading=(await createCompany(ctx,{legalName:'Fictional Trading Sdn Bhd',country:'MY',currency:'MYR'})).id;
  const restricted=(await createCompany(ctx,{legalName:'Fictional Restricted Sdn Bhd',country:'MY',currency:'MYR'})).id;
  const department=async(companyId:string)=>(await owner.db.insert(S.department).values({tenantId:b.tenantId,companyId,name:'Fictional search '+companyId.slice(0,8)}).returning({id:S.department.id}))[0].id;
  // One person employed in two companies under the same Employee ID (one person per ID, 9690, allows this for the same
  // person), and another person in a company the caller may not view.
  const first=await hireEmployee(ctx,{person:{fullName:'Fictional Mei Lin',primaryEmail:'tax-log-mei@example.test'},companyId:b.companyId,departmentId:await department(b.companyId),employmentType:'full_time',employeeCode:'M101',hiredOn:'2025-01-01'});
  const second=await hireEmployee(ctx,{person:{id:first.personId},companyId:trading,departmentId:await department(trading),employmentType:'full_time',employeeCode:'M102',hiredOn:'2025-01-01'});
  await owner.db.update(S.employment).set({employeeCode:'M101'}).where(eq(S.employment.id,second.employmentId));
  const hidden=await hireEmployee(ctx,{person:{fullName:'Fictional Mei Restricted',primaryEmail:'tax-log-restricted@example.test'},companyId:restricted,departmentId:await department(restricted),employmentType:'full_time',employeeCode:'M1010',hiredOn:'2025-01-01'});
  const before=await searchCurrentTaxBasisEmployees(ctx,null,'m101');
  expect(before.map(row=>row.id).sort()).toEqual([first.employmentId,second.employmentId,hidden.employmentId].sort());
  await denyView(restricted);
  const found=await searchCurrentTaxBasisEmployees(ctx,null,'m101');
  // The same Employee ID in two companies: two separate lines, each with its own company and employment, never merged.
  expect(found.map(row=>[row.id,row.companyId,row.employeeNo,row.name])).toEqual([first,second].map((hire,index)=>[hire.employmentId,[b.companyId,trading][index],'M101','Fictional Mei Lin'])
   .sort((x,y)=>x[1]<y[1]?-1:x[1]>y[1]?1:x[0]<y[0]?-1:1));
  expect(await searchCurrentTaxBasisEmployees(ctx,[restricted],'m101')).toEqual([]);
  expect(await searchCurrentTaxBasisEmployees(ctx,null,'restricted')).toEqual([]);
  expect(await searchCurrentTaxBasisEmployees(ctx,null,'m')).toEqual([]);
  // Nothing is preloaded: Selected Employees searches.
  expect((await taxBasisOptions(ctx)).employees).toEqual([]);
 },120000);

 it('finds an employee who left during the tax year under the company that paid them, never a company the caller may not view',async()=>{
  // Fictional Aina (0007) was paid January to March 2026 (imported history) and left on 31 March 2026.
  await owner.db.update(S.employment).set({terminatedOn:'2026-03-31'}).where(eq(S.employment.id,employee));
  const line={id:employee,companyId:b.companyId,employeeNo:'0007',name:'Fictional Aina'};
  expect(await searchCurrentTaxBasisEmployees(ctx,null,'0007')).toEqual([line]);
  expect(await searchCurrentTaxBasisEmployees(ctx,[b.companyId],'aina')).toEqual([line]);
  // The history part alone finds the leaver through the payslips that company processed.
  const history=(who:SessionContext,companies:string[]|null,term:string)=>withTenant(who,async tx=>[...await tx.execute<{id:string;company_id:string;employee_no:string;name:string}>(sql`
   select * from app.payroll_tax_basis_subject_search(${companies===null?sql`null::uuid[]`:sql`array[${sql.join(companies.map(id=>sql`${id}::uuid`),sql`,`)}]::uuid[]`},${term}::text,null::text,null::uuid,null::uuid,1000)`)]);
  expect(await history(ctx,null,'aina')).toEqual([{id:employee,company_id:b.companyId,employee_no:'0007',name:'Fictional Aina'}]);
  // Bounds: a one-character term and a half cursor return nothing.
  expect(await history(ctx,null,'a')).toEqual([]);
  expect(await withTenant(ctx,async tx=>[...await tx.execute(sql`select * from app.payroll_tax_basis_subject_search(null::uuid[],'aina'::text,'0007'::text,null::uuid,null::uuid,30)`)])).toEqual([]);
  // Once the caller may not view the paying company, neither the search nor its history part returns the leaver, even
  // when the client sends that company's id.
  await denyView(b.companyId);
  expect(await searchCurrentTaxBasisEmployees(ctx,null,'0007')).toEqual([]);
  expect(await searchCurrentTaxBasisEmployees(ctx,[b.companyId],'0007')).toEqual([]);
  expect(await history(ctx,[b.companyId],'aina')).toEqual([]);
  expect(await history(ctx,null,'aina')).toEqual([]);
 },120000);

 it('offers each company\'s years from processed or closed payroll only, moving forward when a newer year is processed',async()=>{
  const other=(await createCompany(ctx,{legalName:'Fictional Years Sdn Bhd',country:'MY',currency:'MYR'})).id;
  await seedPayrollCycleCatalog(ctx,other);
  const batch=async(payPeriod:string,status:'processed'|'closed'|null)=>{
   const {batchId}=await createBatch(ctx,{companyId:other,payPeriod});
   if(status)await owner.db.update(S.payrollBatch).set({status}).where(eq(S.payrollBatch.id,batchId));
   return batchId;
  };
  await batch('2025-12','closed');await batch('2026-01','processed');
  const pending=await batch('2027-01',null);
  const years=async()=>(await taxBasisOptions(ctx)).companies.map(company=>({id:company.id,years:company.years}));
  let companies=await years();
  expect(companies.find(company=>company.id===other)?.years).toEqual([2026,2025]);
  expect(companies.find(company=>company.id===b.companyId)?.years).toEqual([2026]);
  expect(taxBasisOfferedYears(companies,[other])).toEqual([2026,2025]);
  await owner.db.update(S.payrollBatch).set({status:'processed'}).where(eq(S.payrollBatch.id,pending));
  companies=await years();
  expect(companies.find(company=>company.id===other)?.years).toEqual([2027,2026,2025]);
  expect(taxBasisOfferedYears(companies,[other])).toEqual([2027,2026]);
  expect((await taxBasisOptions(ctx)).years).toEqual([2027,2026,2025]);
 },120000);
});
