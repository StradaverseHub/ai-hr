/** Native count/page/filter parity. Fictional rows, unchanged Payroll history and company gates. */
import {randomUUID} from 'node:crypto';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {performance} from 'node:perf_hooks';
import * as XLSX from 'xlsx';
import {withTenant} from '../db/client';
import {runBulkJobTick} from '../core/bulk-job-worker';
import {enqueueTransactionExport,listTransactionWorkbooks,readTransactionExportJob,transactionWorkbooksPreparing,readTransactionWorkbookPart,transactionExportJobHandler,transactionWorkbookFile,transactionWorkbookReceipt} from '../core/payroll-transaction-export';
import {eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,expect,it,vi} from 'vitest';
import type {SessionContext,Tx} from '../db/client';
import * as moduleGate from '../core/module-gate';
import {lockPayrollHistoryWriteTx} from '../core/payroll-history-lock';
import {ModuleNotEnabledError} from '../core/entitlements';
import * as s from '../db/schema';
import {hireEmployee} from '../core/org';
import {setCompensation} from '../core/comp';
import {setStatutoryProfileMY} from '../localization/my/statutory';
import {createBatch,generatePayslips} from '../core/payroll';
import {createIndividualTxn} from '../core/payroll-individual-txn';
import {listPayrollCycles,seedPayrollCycleCatalog} from '../core/payroll-cycle';
import {seedPayComponentCatalog,listPayComponents,setEmploymentPayComponent} from '../core/pay-components';
import {listFixedTransactionsAcross,listFixedTransactionsPage,listIndividualTxnsAcross,listIndividualTxnsPage,readTransactionExport} from '../core/payroll-view';
import {parsePageQuery} from '../lib/pagination';
import {todayInKualaLumpur} from '../lib/hr-date';
import {adminCtx,closeAll,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';

let b:Base;
beforeAll(migrateTestDb);beforeEach(async()=>{await resetDb();b=await seedBase();});afterAll(closeAll);
const hire=(name:string,companyId=b.companyId,departmentId=b.deptA)=>hireEmployee(adminCtx(b),{
 person:{fullName:name,primaryEmail:randomUUID()+'@example.invalid'},companyId,departmentId,employmentType:'full_time',hiredOn:'2010-01-01',
});
async function secondCompany(){
 const [company]=await owner.db.insert(s.company).values({tenantId:b.tenantId,legalName:'Fictional excluded company'}).returning();
 const [department]=await owner.db.insert(s.department).values({tenantId:b.tenantId,companyId:company.id,name:'Excluded department'}).returning();
 return {companyId:company.id,departmentId:department.id};
}

it('keeps both native page roots READ COMMITTED and READ ONLY after their normal Payroll gate',async()=>{
 const a=adminCtx(b),employee=await hire('Fictional read mode employee');
 await seedPayComponentCatalog(a);const component=(await listPayComponents(a)).find(row=>row.code==='ALLOWANCE')!;
 const fixed=await setEmploymentPayComponent(a,{employmentId:employee.employmentId,componentId:component.id,amount:123.45,effectiveFrom:'2026-01-01'});
 const batch=await createBatch(a,{companyId:b.companyId,payPeriod:'2026-05'});
 const individual=await createIndividualTxn(a,{batchId:batch.batchId,employmentId:employee.employmentId,kind:'earning',txnDate:'2026-05-10',amount:12.25});
 const actual=moduleGate.withPayrollTenant,modes:{isolation:string;readonly:string;role:string}[]=[];
 const spy=vi.spyOn(moduleGate,'withPayrollTenant').mockImplementation(<T>(ctx:SessionContext,read:(tx:Tx)=>Promise<T>,options?:Parameters<typeof actual>[2])=>actual(ctx,async tx=>{
  const result=await read(tx);
  const [mode]=await tx.execute<{isolation:string;readonly:string;role:string}>(sql`select current_setting('transaction_isolation') as isolation,current_setting('transaction_read_only') as readonly,current_user as role`);
  modes.push(mode);return result;
 },options));
 try{
  expect((await listFixedTransactionsPage(a,{companyIds:[b.companyId]},parsePageQuery())).rows.map(row=>row.id)).toEqual([fixed.id]);
  expect((await listIndividualTxnsPage(a,{companyIds:[b.companyId]},parsePageQuery())).rows.map(row=>row.id)).toEqual([individual.id]);
  expect(modes).toEqual([{isolation:'read committed',readonly:'on',role:'ai_hr_app'},{isolation:'read committed',readonly:'on',role:'ai_hr_app'}]);
 }finally{spy.mockRestore();}
});

it('sees the committed correction after actually waiting for the native history writer barrier',async()=>{
 const a=adminCtx(b),employee=await hire('Fictional history barrier employee');
 const batch=await createBatch(a,{companyId:b.companyId,payPeriod:'2026-05'});
 const initial=await createIndividualTxn(a,{batchId:batch.batchId,employmentId:employee.employmentId,kind:'earning',txnDate:'2026-05-10',amount:12.25});
 let entered!:()=>void,release!:()=>void,pid=0;
 const ready=new Promise<void>(yes=>{entered=yes;}),resume=new Promise<void>(yes=>{release=yes;});
 const writing=owner.db.transaction(async tx=>{
  await lockPayrollHistoryWriteTx(tx,b.tenantId);
  const [backend]=await tx.execute<{pid:number}>(sql`select pg_backend_pid() as pid`);pid=backend.pid;
  await tx.update(s.payrollIndividualTxn).set({amount:'13.50'}).where(eq(s.payrollIndividualTxn.id,initial.id));
  entered();await resume;
 });void writing.catch(()=>undefined);
 let reading:ReturnType<typeof listIndividualTxnsPage>|undefined;
 try{
  await Promise.race([ready,writing.then(()=>{throw Error('Writer did not hold the history barrier.');})]);
  reading=listIndividualTxnsPage(a,{companyIds:[b.companyId]},parsePageQuery());void reading.catch(()=>undefined);
  let waiting=false;
  for(let n=0;n<250&&!waiting;n++){
   const [state]=await owner.db.execute<{waiting:boolean}>(sql`select exists(select 1 from pg_stat_activity q where ${pid}=any(pg_blocking_pids(q.pid)) and q.wait_event_type='Lock') as waiting`);
   waiting=state.waiting;if(!waiting)await new Promise(yes=>setTimeout(yes,10));
  }
  expect(waiting,'The real page reader must wait on the held history writer, not infer ordering from elapsed time.').toBe(true);
  release();await writing;
  const page=await reading;expect(page.total).toBe(1);expect(page.rows.map(row=>[row.id,row.amount])).toEqual([[initial.id,'13.50']]);
 }finally{release();await writing;await reading;}
});

it('refuses invalid pages and missing Payroll entitlement instead of returning plausible empty results',async()=>{
 const a=adminCtx(b),employee=await hire('Fictional refusal employee');
 const batch=await createBatch(a,{companyId:b.companyId,payPeriod:'2026-05'});
 const initial=await createIndividualTxn(a,{batchId:batch.batchId,employmentId:employee.employmentId,kind:'earning',txnDate:'2026-05-10',amount:12.25});
 const p={companyIds:[b.companyId]},valid=parsePageQuery();
 for(const invalid of [{...valid,limit:2001},{...valid,offset:-1}]){
  await expect(listIndividualTxnsPage(a,p,invalid)).rejects.toThrow(RangeError);
  await expect(listFixedTransactionsPage(a,p,invalid)).rejects.toThrow(RangeError);
 }
 await setModule(b.tenantId,'payroll',null);const off=await entitledCtx(b);
 await expect(listIndividualTxnsPage(off,p,valid)).rejects.toThrow(ModuleNotEnabledError);
 await expect(listFixedTransactionsPage(off,p,valid)).rejects.toThrow(ModuleNotEnabledError);
 await setModule(b.tenantId,'payroll','active');const on=await entitledCtx(b);
 expect((await listIndividualTxnsPage(on,p,valid)).rows.map(row=>row.id)).toEqual([initial.id]);
});

it('pages Fixed rows in native order with exact strings, full counts, status and company filters',async()=>{
 const a=adminCtx(b),employee=await hire('Fictional fixed employee'),other=await secondCompany();
 const foreign=await hire('Fictional excluded fixed',other.companyId,other.departmentId);
 await seedPayComponentCatalog(a);const component=(await listPayComponents(a)).find(row=>row.code==='ALLOWANCE')!;
 const initial=await setEmploymentPayComponent(a,{employmentId:employee.employmentId,componentId:component.id,amount:123.45,effectiveFrom:'2020-01-01',effectiveTo:'2020-01-31'});
 const [prototype]=await owner.db.select().from(s.employmentPayComponent).where(eq(s.employmentPayComponent.id,initial.id));
 const ids=[initial.id,...Array.from({length:50},()=>randomUUID())];
 await owner.db.insert(s.employmentPayComponent).values(ids.slice(1).map((id,i)=>({...prototype,id,validFrom:`${2021+i}-01-01`,validTo:`${2021+i}-01-31`,amount:(i+1)+'.25'})));
 await setEmploymentPayComponent(a,{employmentId:foreign.employmentId,componentId:component.id,amount:999,effectiveFrom:'2020-01-01',effectiveTo:'2020-01-31'});
 const p={companyIds:[b.companyId]},all=await listFixedTransactionsAcross(a,p);
 expect(all.map(row=>row.id)).toEqual(ids);
 const first=await listFixedTransactionsPage(a,p,parsePageQuery()),second=await listFixedTransactionsPage(a,p,parsePageQuery({page:'1'}));
 expect(first.total).toBe(51);expect(second.total).toBe(51);
 expect(first.rows).toEqual(all.slice(0,25));expect(second.rows).toEqual(all.slice(25,50));
 expect(first.rows[0].amount).toBe('123.45');expect(typeof first.rows[0].amount).toBe('string');
 const ended=all.filter(row=>row.validTo!==null&&row.validTo<todayInKualaLumpur());
 expect(await listFixedTransactionsPage(a,{...p,status:'ended'},parsePageQuery({size:'all'}))).toEqual({total:ended.length,rows:ended});
 await readTransactionExport(a,{kind:'fixed',filters:{...p,status:'ended'},asOf:todayInKualaLumpur()},async(total,rows)=>{
  const ids:string[]=[];for await(const row of rows)ids.push(row.id);
  expect(total).toBe(ended.length);expect(ids.sort()).toEqual(ended.map(row=>row.id).sort());
 });
 expect(await listFixedTransactionsPage(a,{companyIds:[]},parsePageQuery())).toEqual({rows:[],total:0});
 expect(await listFixedTransactionsPage(a,p,parsePageQuery({page:'100'}))).toEqual({rows:[],total:51});
 expect(await listFixedTransactionsPage(a,{...p,componentId:randomUUID()},parsePageQuery())).toEqual({rows:[],total:0});
});

it('transports a bounded Individual page from retained rows and keeps count, quantity and all-page truth',async()=>{
 const a=adminCtx(b),employee=await hire('Fictional individual employee'),other=await secondCompany();
 const foreign=await hire('Fictional excluded individual',other.companyId,other.departmentId);
 const batch=await createBatch(a,{companyId:b.companyId,payPeriod:'2026-05'}),foreignBatch=await createBatch(a,{companyId:other.companyId,payPeriod:'2026-05'});
 const initial=await createIndividualTxn(a,{batchId:batch.batchId,employmentId:employee.employmentId,kind:'earning',txnDate:'2026-05-10',amount:12.25});
 const [prototype]=await owner.db.select().from(s.payrollIndividualTxn).where(eq(s.payrollIndividualTxn.id,initial.id));
 const retained=Array.from({length:2051},(_,i)=>({...prototype,id:randomUUID(),amount:(i+1)+'.25',quantity:'1.50',unit:'hours',notes:'Fictional retained transaction note. '.repeat(15)}));
 retained[0].amount='9999999999.99';retained[1].amount='9999999999.98';
 for(let i=0;i<retained.length;i+=200)await owner.db.insert(s.payrollIndividualTxn).values(retained.slice(i,i+200));
 await createIndividualTxn(a,{batchId:foreignBatch.batchId,employmentId:foreign.employmentId,kind:'earning',txnDate:'2026-05-10',amount:999});
 const p={companyIds:[b.companyId],year:2026,month:5},expectedIds=[initial.id,...retained.map(row=>row.id)].sort();
 const [{count:before}]=await owner.db.select({count:sql<number>`count(*)::int`}).from(s.domainEvent);
 const began=performance.now(),page=await listIndividualTxnsPage(a,p,parsePageQuery()),elapsedMs=performance.now()-began;
 expect(page.total).toBe(2052);expect(page.rows.map(row=>row.id)).toEqual(expectedIds.slice(0,25));
 const next=await listIndividualTxnsPage(a,p,parsePageQuery({page:'1'}));
 expect(next.rows.map(row=>row.id)).toEqual(expectedIds.slice(25,50));expect(next.total).toBe(2052);
 const maximum=await listIndividualTxnsPage(a,p,parsePageQuery(),{key:'amount',direction:'desc'});
 expect(maximum.rows.slice(0,2).map(row=>[row.id,row.amount])).toEqual([[retained[0].id,'9999999999.99'],[retained[1].id,'9999999999.98']]);
 // numeric(12,2)'s valid boundary cents are distinct even under the prior JS comparator.
 expect(Number(retained[0].amount)).toBeGreaterThan(Number(retained[1].amount));
 const amounts=new Map([[initial.id,'12.25'],...retained.map(row=>[row.id,row.amount] as [string,string])]);
 for(const row of page.rows){expect(row.amount).toBe(amounts.get(row.id));expect(typeof row.amount).toBe('string');if(row.id!==initial.id)expect(row.quantity).toBe('1.50');}
 const allPage=await listIndividualTxnsPage(a,p,parsePageQuery({size:'all'}));expect(allPage.rows).toHaveLength(2000);expect(allPage.total).toBe(2052);
 await readTransactionExport(a,{kind:'individual',filters:{...p,departmentId:b.deptA,batchStatus:'draft'}},async(total,rows)=>{
  const ids:string[]=[];for await(const row of rows)ids.push(row.id);
  expect(total).toBe(2052);expect(ids).toEqual(expectedIds);
 });
 expect(await listIndividualTxnsPage(a,p,parsePageQuery({page:'10000'}))).toEqual({rows:[],total:2052});
 expect(await listIndividualTxnsPage(a,{...p,month:6},parsePageQuery())).toEqual({rows:[],total:0});
 expect(await listIndividualTxnsPage(a,{...p,departmentId:other.departmentId},parsePageQuery())).toEqual({rows:[],total:0});
 expect(await listIndividualTxnsPage(a,{companyIds:[]},parsePageQuery())).toEqual({rows:[],total:0});
 const creatorPage=await listIndividualTxnsPage(a,{...p,createdBy:b.adminUserId},parsePageQuery());expect(creatorPage.total).toBe(1);expect(creatorPage.rows[0].id).toBe(initial.id);
 const [{count:after}]=await owner.db.select({count:sql<number>`count(*)::int`}).from(s.domainEvent);expect(after).toBe(before);
 if(process.env.AIHR_FOCUSED_EVIDENCE_DIR)writeFileSync(join(process.env.AIHR_FOCUSED_EVIDENCE_DIR,'payroll-inquiry-native-page.json'),JSON.stringify({kind:'NATIVE_PAYROLL_INQUIRY_PAGE_COMPONENT_ONLY',releaseEligible:false,retainedRows:2052,transportedRows:page.rows.length,elapsedMs,scopeAndExactAmounts:true,allCeiling:2000,totalStill2052:true},null,2));
});

it('uses an explicit native full-set Unicode order while preserving row membership',async()=>{
 const a=adminCtx(b),names=['Fictional \uFF21','Fictional \u{10400}'];
 const employees=await Promise.all(names.map(name=>hire(name)));
 const batch=await createBatch(a,{companyId:b.companyId,payPeriod:'2026-05'});
 const rows=[];
 for(const [i,employee]of employees.entries())rows.push(await createIndividualTxn(a,{batchId:batch.batchId,employmentId:employee.employmentId,kind:i===0?'earning':'deduction',txnDate:'2026-05-10',amount:i+1}));
 const p={companyIds:[b.companyId]},page=await listIndividualTxnsPage(a,p,parsePageQuery(),{key:'employeeName',direction:'asc'});
 expect(page.total).toBe(2);expect(page.rows.map(row=>row.id)).toEqual(rows.map(row=>row.id));
 // The original browser compared UTF-16 code units: a Deseret astral letter preceded the BMP fullwidth Latin letter.
 const legacy=[...page.rows].sort((x,y)=>x.employeeName.toLowerCase()<y.employeeName.toLowerCase()?-1:1);
 expect(legacy.map(row=>row.id)).toEqual([...rows].reverse().map(row=>row.id));
 expect(new Set(page.rows.map(row=>row.id))).toEqual(new Set(legacy.map(row=>row.id)));
 const kinds=await listIndividualTxnsPage(a,p,parsePageQuery(),{key:'kind',direction:'asc'});
 expect(kinds.rows.map(row=>row.kind)).toEqual(['deduction','earning']);
});

it('filters Processed and Pending reprocessing before LIMIT using the native payslip facts',async()=>{
 const a=adminCtx(b),employee=await hire('Fictional reprocess employee');
 await setCompensation(a,{employmentId:employee.employmentId,basicSalary:3000,monthlyAllowance:0,effectiveFrom:'2026-01-01'});
 await setStatutoryProfileMY(a,{personId:employee.personId,icNumber:'900101011234'});
 const batch=await createBatch(a,{companyId:b.companyId,payPeriod:'2026-05'});
 const before=await createIndividualTxn(a,{batchId:batch.batchId,employmentId:employee.employmentId,kind:'earning',txnDate:'2026-05-10',amount:100});
 await generatePayslips(a,{batchId:batch.batchId});
 const after=await createIndividualTxn(a,{batchId:batch.batchId,employmentId:employee.employmentId,kind:'earning',txnDate:'2026-05-11',amount:200});
 const p={companyIds:[b.companyId],employmentId:employee.employmentId};
 const processed=await listIndividualTxnsPage(a,{...p,batchStatus:'processed'},parsePageQuery());
 const reprocess=await listIndividualTxnsPage(a,{...p,batchStatus:'reprocess'},parsePageQuery());
 expect(processed.total).toBe(1);expect(processed.rows.map(row=>[row.id,row.reprocessRequired])).toEqual([[before.id,false]]);
 expect(reprocess.total).toBe(1);expect(reprocess.rows.map(row=>[row.id,row.reprocessRequired])).toEqual([[after.id,true]]);
 const legacy=await listIndividualTxnsAcross(a,p);expect(new Map(legacy.map(row=>[row.id,row.reprocessRequired]))).toEqual(new Map([[before.id,false],[after.id,true]]));
});

it('prepares the Transaction History workbook in the background for "All processed payroll"', async()=>{
 // Production 2026-11-23: this download ran in the web request and failed once the scope passed 5,000 retained
 // documents. It is now a background workbook with the same sheet.
 const actor=adminCtx(b),employee=await hire('Fictional History employee');
 await setCompensation(actor,{employmentId:employee.employmentId,basicSalary:4200,monthlyAllowance:0,effectiveFrom:'2026-01-01'});
 await setStatutoryProfileMY(actor,{personId:employee.personId,icNumber:'900101011234'});
 // a74c4ba8 — the run is opened under a CONFIGURED cycle, so the file must print that cycle's name, not "Regular".
 if(!(await listPayrollCycles(actor,b.companyId)).some(c=>c.runType==='regular'))await seedPayrollCycleCatalog(actor,b.companyId);
 const cycle=(await listPayrollCycles(actor,b.companyId)).find(c=>c.runType==='regular')!;
 expect(cycle.name).not.toBe('Regular');
 const batch=await createBatch(actor,{companyId:b.companyId,payPeriod:'2026-05',payrollCycleId:cycle.id});
 await generatePayslips(actor,{batchId:batch.batchId});
 const status={draft:'Draft',processed:'Processed',closed:'Closed'};
 const {row:{id}}=await enqueueTransactionExport(actor,{kind:'history',filters:{companyIds:[b.companyId],exportScope:'all',sheet:{
  title:'Payroll Transaction History',filename:'payroll-transaction-history-all',filterCaption:'All processed payroll',
  filterDescription:'Company: All',detailNote:'',statusLabels:status,
  cycleLabels:{regular:'Regular',off_cycle:'Off-cycle',bonus:'Bonus',adjustment:'Adjustment'},
 }}});
 let job=await readTransactionExportJob(actor,id);
 for(let i=0;i<20&&!['completed','failed'].includes(job.state);i++){
  await runBulkJobTick(owner.client,{handlers:[transactionExportJobHandler]});
  job=await readTransactionExportJob(actor,id);
 }
 expect(job.state,job.error ?? '').toBe('completed');
 const receipt=transactionWorkbookReceipt(job.result);
 expect(receipt).toMatchObject({kind:'history',rows:1,parts:1,filename:'payroll-transaction-history-all'});
 // a74c4ba8 — a genuine Open XML workbook, named and typed as one; a receipt written before it keeps .xls.
 expect(receipt.format).toBe('xlsx');
 expect(transactionWorkbookFile(receipt)).toEqual({name:'payroll-transaction-history-all.xlsx',contentType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
 const {format:_,...legacy}=receipt;
 expect(transactionWorkbookFile(legacy)).toEqual({name:'payroll-transaction-history-all.xls',contentType:'application/vnd.ms-excel; charset=utf-8'});
 const content=await readTransactionWorkbookPart(actor,id,0);
 expect(content.subarray(0,2).toString('latin1')).toBe('PK');
 const book=XLSX.read(content,{type:'buffer'});
 const table=XLSX.utils.sheet_to_json<(string|number)[]>(book.Sheets[book.SheetNames[0]],{header:1,blankrows:false});
 expect(table.flat()).toContain('All processed payroll');
 const heading=table.findIndex(r=>r[0]==='Payroll Period');
 expect(heading).toBeGreaterThan(0);
 const head=table[heading],row=table[heading+1];
 expect(row[head.indexOf('Employee Name')]).toBe('Fictional History employee');
 expect(row[head.indexOf('Payroll Period')]).toBe('2026-05');
 expect(row[head.indexOf('Payroll Cycle')]).toBe(cycle.name);
 // Amounts are NUMBERS in the file, equal to the stored payslip.
 expect(row[head.indexOf('Pro-Rate Basic Salary')]).toBe(4200);
 expect(row[head.indexOf('Basic Salary (Original)')]).toBe(4200);
 const [slip]=await withTenant(actor,tx=>tx.select().from(s.payslip).where(eq(s.payslip.batchId,batch.batchId)));
 expect(row[head.indexOf('Total Earning')]).toBe(Number(slip.grossPay));
 expect(row[head.indexOf('Total Deduction')]).toBe(Number(slip.totalDeductions));
 expect(row[head.indexOf('Net Pay')]).toBe(Number(slip.netPay));
 expect(head[head.length-1]).toBe('Total Employer Contribution');
 const stranger={...actor,userId:randomUUID()};
 await expect(readTransactionWorkbookPart(stranger,id,0)).rejects.toThrow('Workbook unavailable.');
 // A tampered request naming a company it does not hold is refused before it is queued.
 await expect(enqueueTransactionExport(actor,{kind:'history',filters:{companyIds:[randomUUID()],exportScope:'all',sheet:{
  title:'x',filename:'x',filterCaption:'',filterDescription:'',detailNote:'',statusLabels:status,
  cycleLabels:{regular:'',off_cycle:'',bonus:'',adjustment:''},
 }}})).rejects.toThrow();
});

it('publishes a typed private workbook from the background job and scopes each download', async()=>{
 const actor=adminCtx(b),employee=await hire('Fictional Excel employee');
 const batch=await createBatch(actor,{companyId:b.companyId,payPeriod:'2026-05'});
 await createIndividualTxn(actor,{batchId:batch.batchId,employmentId:employee.employmentId,kind:'earning',txnDate:'2026-05-10',amount:12.25});
 const {row:{id}}=await enqueueTransactionExport(actor,{kind:'individual',filters:{
  companyIds:[b.companyId],employmentId:employee.employmentId,year:2026,month:5,
 }});
 let job=await readTransactionExportJob(actor,id);
 for(let i=0;i<20&&!['completed','failed'].includes(job.state);i++){
  await runBulkJobTick(owner.client,{handlers:[transactionExportJobHandler]});
  job=await readTransactionExportJob(actor,id);
 }
 expect(job.state,job.error ?? '').toBe('completed');
 const receipt=transactionWorkbookReceipt(job.result);
 expect(receipt).toMatchObject({rows:1,kind:'individual',employmentId:employee.employmentId,parts:1});
 // The Workbooks list and its preparing poll (staging 24 Nov 2026): the creator's own job in scope, list columns only.
 const listed=await listTransactionWorkbooks(actor,[b.companyId]);
 expect(listed.map(item=>[item.id,item.state,item.exportKind])).toEqual([[id,'completed','individual']]);
 expect(Object.keys(listed[0]).sort()).toEqual(['createdAt','exportKind','finishedAt','id','state']);
 expect(listed[0].finishedAt).toBeInstanceOf(Date);
 expect(await transactionWorkbooksPreparing(actor,[b.companyId])).toBe(false);
 expect(await listTransactionWorkbooks(actor,[randomUUID()])).toEqual([]);
 expect(await listTransactionWorkbooks({...actor,userId:randomUUID()},[b.companyId])).toEqual([]);
 const content=await readTransactionWorkbookPart(actor,id,0);
 expect(content.length).toBe(receipt.bytes);
 const workbook=XLSX.read(content,{type:'buffer',cellDates:true});
 const sheet=workbook.Sheets[workbook.SheetNames[0]];
 expect(sheet.B2.v).toBe('Fictional Excel employee');
 expect(sheet.I2).toMatchObject({t:'n',v:12.25});
 const stranger={...actor,userId:randomUUID()};
 await expect(readTransactionWorkbookPart(stranger,id,0)).rejects.toThrow('Workbook unavailable.');
 await owner.client`update app.payroll_transaction_export_part set expires_at=now()-interval '1 day' where job_id=${id}::uuid`;
 await expect(readTransactionWorkbookPart(actor,id,0)).rejects.toThrow('Workbook unavailable.');
 await expect(withTenant(actor,tx=>tx.execute(sql`select app.payroll_transaction_export_store(${id}::uuid,0,decode('00','hex'))`))).rejects.toThrow();
});
