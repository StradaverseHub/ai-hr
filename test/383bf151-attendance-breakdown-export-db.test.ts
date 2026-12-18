/** Board 383bf151 — Attendance Breakdown › Export › "All employees" as a background file (core/attendance-breakdown-export.ts,
 * migration 10200). The start action runs behind the screen's administrator door, the job runs through the real kernel
 * tick (runBulkJobTick) under the requester's captured session, and the file is read back through the download route.
 * It proves:
 *  - Q4: everyone employed on at least one day of the range is in the file (a leaver whose last day falls inside it
 *    too), and nobody hired after it;
 *  - two sheets, Daily then Period results, one Daily row per employee-day;
 *  - only the requester downloads: another administrator of the same company is refused, at the route and at the
 *    definer; the store definer refuses outside the job's finalizing step;
 *  - read budget (ADR 0181): the start action, measured with observeStatements, prints `ATTENDANCE_BREAKDOWN_EXPORT_BUDGET`.
 * All names are invented. */
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown,cookies:{} as Record<string,string>}));
vi.mock('../lib/session',async importOriginal=>({...(await importOriginal<typeof import('../lib/session')>()),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));
vi.mock('next/cache',async importOriginal=>({...await importOriginal<typeof import('next/cache')>(),revalidatePath:vi.fn(),revalidateTag:vi.fn()}));
vi.mock('next/navigation',async importOriginal=>({...await importOriginal<typeof import('next/navigation')>(),
 redirect:vi.fn((url:string)=>{throw Object.assign(new Error(`NEXT_REDIRECT ${url}`),{digest:`NEXT_REDIRECT;replace;${url}`});}),
 notFound:vi.fn(()=>{throw Object.assign(new Error('NEXT_NOT_FOUND'),{digest:'NEXT_HTTP_ERROR_FALLBACK;404'});})}));
vi.mock('next/headers',()=>({
 headers:async()=>new Headers({'x-pathname':'/attendance/breakdown'}),
 cookies:async()=>({get:(name:string)=>name in state.cookies?{name,value:state.cookies[name]}:undefined,
  getAll:()=>Object.entries(state.cookies).map(([name,value])=>({name,value})),has:(name:string)=>name in state.cookies}),
}));
vi.mock('next-intl/server',async()=>{
 const {createTranslator}=await import('next-intl');
 const {readFileSync}=await import('node:fs');
 const {fileURLToPath}=await import('node:url');
 const messages=JSON.parse(readFileSync(fileURLToPath(new URL('../messages/en.json',import.meta.url)),'utf8'));
 const translator=(ns?:string|{namespace?:string})=>createTranslator({locale:'en',messages,
  namespace:(typeof ns==='string'?ns:ns?.namespace) as never,onError:()=>{}});
 return {getLocale:async()=>'en',getTranslations:async(ns?:string|{namespace?:string})=>translator(ns),
  getFormatter:async()=>({dateTime:(value:Date)=>value.toISOString(),number:(value:number)=>String(value)})};
});

import {randomUUID} from 'node:crypto';
import * as XLSX from 'xlsx';
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {runBulkJobTick} from '../core/bulk-job-worker';
import {attendanceBreakdownExportJobHandler,attendanceBreakdownExportReceipt,attendanceBreakdownWorkbook,attendanceBreakdownWords} from '../core/attendance-breakdown-export';
import {setCompensation} from '../core/comp';
import {setStatutoryProfileMY} from '../localization/my/statutory';
import {createBatch,generatePayslips} from '../packs/payroll/service';
import {buffer} from 'node:stream/consumers';
import {startAttendanceBreakdownExportAction} from '../app/attendance/breakdown/export-actions';
import {GET as downloadExport} from '../app/attendance/breakdown/exports/[id]/route';
import {hireEmployee} from '../core/org';
import {checkIn,checkOut,setAttendancePolicy} from '../packs/attendance/service';
import {adminCtx,closeAll,entitledCtx,harnessSnapshot,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {observeStatements} from './helpers/statement-observer';
import {todayInKualaLumpur} from '../lib/hr-date';

/** Recorded budget (transactions, statements) for the start action. Budgets only go down (ADR 0181). */
const BUDGET={transactions:2,statements:8};

let b:Base;
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{await resetDb();b=await seedBase();await setModule(b.tenantId,'attendance','active');});

const year=Number(todayInKualaLumpur().slice(0,4))-1;
const from=`${year}-03-02`,to=`${year}-03-06`;
/** A group HR administrator's session as the app builds it: the role claim and its group-wide grant. */
async function groupAdmin():Promise<SessionContext>{return {...await entitledCtx(b),grants:[{role:'hr_admin',companyId:null}]} as SessionContext;}
function as(ctx:SessionContext){state.session=ctx;state.cookies={company_scope:b.companyId};}
async function hire(name:string,hiredOn:string){
 return (await hireEmployee(adminCtx(b),{person:{fullName:name,primaryEmail:`${randomUUID()}@breakdown.test`},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn})).employmentId;
}
async function jobId(){
 const [row]=await owner.client<{id:string}[]>`select id from bulk_job where tenant_id=${b.tenantId}::uuid and kind='attendance_breakdown_export' order by created_at desc limit 1`;
 return row?.id;
}
async function jobRow(id:string){
 const [row]=await owner.client<{state:string;error:string|null;result:Record<string,unknown>|null}[]>`select state,error,result from bulk_job where id=${id}::uuid`;
 return row;
}
async function run(id:string){
 let row=await jobRow(id);
 for(let i=0;i<40&&!['completed','failed','cancelled'].includes(row.state);i++){
  await runBulkJobTick(owner.client,{handlers:[attendanceBreakdownExportJobHandler]});
  row=await jobRow(id);
 }
 return row;
}
async function download(id:string){
 const response=await downloadExport(new Request(`http://x/attendance/breakdown/exports/${id}`),{params:Promise.resolve({id})});
 return {status:response.status,bytes:response.status===200?Buffer.from(await response.arrayBuffer()):null};
}
async function otherAdmin():Promise<SessionContext>{
 const [user]=await owner.db.insert(schema.appUser).values({tenantId:b.tenantId,workosUserId:`user_${randomUUID()}`} as never).returning({id:schema.appUser.id});
 const grants=[{role:'hr_admin' as const,companyId:b.companyId}];
 await owner.db.insert(schema.roleAssignment).values(grants.map(g=>({tenantId:b.tenantId,appUserId:user.id,role:g.role,companyId:g.companyId})) as never);
 return {tenantId:b.tenantId,userId:user.id,grants,roles:['hr_admin'],entitlements:harnessSnapshot(b.tenantId)} as unknown as SessionContext;
}

describe('383bf151 · All employees export',()=>{
 it('queues within budget, includes everyone employed on a day of the range, writes Daily then Period results, and only the requester downloads',async()=>{
  const a=adminCtx(b);
  await setAttendancePolicy(a,{companyId:b.companyId,workStart:'09:00',workEnd:'18:00',breakMinutes:60,lateAfter:'09:15',halfDayBefore:'13:00',workingDays:[1,2,3,4,5]});
  const stayer=await hire('=Fictional Stayer',`${year}-01-01`);
  const leaver=await hire('Fictional Leaver',`${year}-01-01`);
  await hire('Fictional Late Joiner',`${year}-04-01`);
  await owner.client`update employment set terminated_on=${`${year}-03-03`}::date where id=${leaver}::uuid`;
  await checkIn(a,{employmentId:stayer,date:from,time:'09:00:00'});await checkOut(a,{employmentId:stayer,date:from,time:'18:00:00'});

  const ctx=await groupAdmin();as(ctx);
  const form=new FormData();form.set('from',from);form.set('to',to);
  const observed=await observeStatements(()=>startAttendanceBreakdownExportAction(form));
  console.log('ATTENDANCE_BREAKDOWN_EXPORT_BUDGET '+JSON.stringify({transactions:observed.transactions,statements:observed.statements.length}));
  expect(observed.result).toBe(`/attendance/breakdown?from=${from}&to=${to}&export=queued`);
  expect(observed.transactions).toBeGreaterThan(0);
  expect(observed.transactions).toBeLessThanOrEqual(BUDGET.transactions);
  expect(observed.statements.length).toBeLessThanOrEqual(BUDGET.statements);

  const id=(await jobId())!;
  expect(id).toBeTruthy();
  const done=await run(id);
  expect(done.state,done.error??'').toBe('completed');
  // Q4: the stayer and the leaver (employed on 2 of the 5 days), never the joiner hired after the range.
  expect(done.result).toMatchObject({employees:2});

  const file=await download(id);
  expect(file.status).toBe(200);
  const book=XLSX.read(file.bytes!,{type:'buffer'});
  expect(book.SheetNames).toEqual(['Daily','Period results']);
  const daily=XLSX.utils.sheet_to_json<unknown[]>(book.Sheets.Daily,{header:1,raw:true});
  const names=daily.slice(1).map(r=>r[1]);
  expect(new Set(names)).toEqual(new Set(['=Fictional Stayer','Fictional Leaver']));
  expect(names.filter(n=>n==='=Fictional Stayer')).toHaveLength(5);
  // A name that looks like a formula stays text.
  const cell=Object.values(book.Sheets.Daily).find(c=>(c as XLSX.CellObject)?.v==='=Fictional Stayer') as XLSX.CellObject;
  expect(cell.t).toBe('s');
  expect(cell.f).toBeUndefined();

  // Only the requester: another administrator of the same company is refused at the route and at the definer.
  const other=await otherAdmin();
  as(other);
  expect((await download(id)).status).toBe(404);
  const viaDefiner=await withTenant(other,tx=>tx.execute<{content:Buffer|null}>(sql`select app.attendance_breakdown_export_read(${id}::uuid,0) as content`));
  expect((viaDefiner as unknown as {content:Buffer|null}[])[0].content).toBeNull();
  // The store definer refuses a completed job, even for its creator.
  const refused=await withTenant(ctx,tx=>tx.execute(sql`select app.attendance_breakdown_export_store(${id}::uuid,0,'\\x01'::bytea)`)).then(()=>null,(error:unknown)=>error as {cause?:{code?:string;message?:string}});
  expect(refused,'the store definer must refuse a completed job').not.toBeNull();
  const [stored]=await owner.client<{bytes:number}[]>`select octet_length(content)::int as bytes from app.attendance_breakdown_export_part where job_id=${id}::uuid and part=0`;
  expect(stored.bytes).toBe(Math.min(file.bytes!.length,262144));
 });

 it('amounts: capped by the captured payroll set, the receipt names exactly the companies whose money is in the file, and the download refuses once a receipt company is no longer in the payroll set',async()=>{
  await setModule(b.tenantId,'payroll','active');
  const a=adminCtx(b);
  const {employmentId,personId}=await hireEmployee(a,{person:{fullName:'Fictional Absent Worker',primaryEmail:`${randomUUID()}@breakdown.test`},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:`${year}-01-01`});
  await setCompensation(a,{employmentId,basicSalary:3000,monthlyAllowance:0,effectiveFrom:`${year}-01-01`});
  await setStatutoryProfileMY(a,{personId,icNumber:'900101011234'});
  const batch=await createBatch(a,{companyId:b.companyId,payPeriod:from.slice(0,7)});
  await generatePayslips(a,{batchId:batch.batchId});
  const [slip]=await owner.db.select().from(schema.payslip).where(sql`${schema.payslip.batchId}=${batch.batchId}::uuid and ${schema.payslip.employmentId}=${employmentId}::uuid`);
  expect(slip,'the fixture must produce a payslip').toBeTruthy();
  // Independent fixture figure: two absent days stamped at 184.62 on the processed payslip.
  await owner.db.update(schema.payslip).set({statutory:{...(slip.statutory as object),absent:{days:2,amount:184.62}}} as never).where(sql`${schema.payslip.id}=${slip.id}::uuid`);
  await owner.db.update(schema.payrollBatch).set({status:'processed'} as never).where(sql`${schema.payrollBatch.id}=${batch.batchId}::uuid`);

  const ctx=await groupAdmin();as(ctx);
  // The live set differs from the captured one: a chunk read with an EMPTY captured set shows no money at all and
  // reports no amount company, even though the live check would allow this company.
  const words=await attendanceBreakdownWords('en');
  const capped=attendanceBreakdownWorkbook(ctx,[employmentId],from,to,words,new Set());
  const cappedBook=XLSX.read(await buffer(capped.stream),{type:'buffer'});
  expect((await capped.done).amountCompanyIds).toEqual([]);
  const cappedPeriods=XLSX.utils.sheet_to_json<unknown[]>(cappedBook.Sheets['Period results'],{header:1,raw:true});
  expect(cappedPeriods.flat()).not.toContain(184.62);
  expect(JSON.stringify(cappedPeriods)).not.toContain('184.62');

  const form=new FormData();form.set('from',from);form.set('to',to);
  expect(await startAttendanceBreakdownExportAction(form)).toBe(`/attendance/breakdown?from=${from}&to=${to}&export=queued`);
  const id=(await jobId())!;
  const done=await run(id);
  expect(done.state,done.error??'').toBe('completed');
  const receipt=attendanceBreakdownExportReceipt(done.result);
  expect(receipt.amountCompanyIds).toEqual([b.companyId]);
  const file=await download(id);
  expect(file.status).toBe(200);
  const periods=XLSX.utils.sheet_to_json<unknown[]>(XLSX.read(file.bytes!,{type:'buffer'}).Sheets['Period results'],{header:1,raw:true});
  expect(periods.flat()).toContain(184.62);

  // The same creator whose session no longer covers this company's payroll (a narrower, still-valid claim: hr_admin of
  // another company only) is refused the file by the read definer, while the full session still reads it.
  const [{id:otherCompany}]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'Fictional Elsewhere Sdn Bhd'} as never).returning({id:schema.company.id});
  const narrowed={...ctx,grants:[{role:'hr_admin',companyId:otherCompany}]} as SessionContext;
  const read=async(session:SessionContext)=>((await withTenant(session,tx=>tx.execute<{content:Buffer|null}>(sql`select app.attendance_breakdown_export_read(${id}::uuid,0) as content`))) as unknown as {content:Buffer|null}[])[0].content;
  expect(await read(ctx)).not.toBeNull();
  expect(await read(narrowed)).toBeNull();
 });

 it('an invalid range is refused before anything is queued',async()=>{
  as(await groupAdmin());
  const form=new FormData();form.set('from',to);form.set('to',from);
  expect(await startAttendanceBreakdownExportAction(form)).toBe(`/attendance/breakdown?from=${to}&to=${from}&export=unavailable`);
  expect(await jobId()).toBeUndefined();
 });
});
