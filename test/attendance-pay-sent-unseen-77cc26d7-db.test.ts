/** Board 77cc26d7, step 2 — overtime that Payroll already has, for somebody who may not see the payroll run.
 *
 * The record of the overtime says that it was sent. The payroll run, which has its month and whether it is closed, is read with payroll
 * rights only. Two people read the one without the other:
 *  - an HR Admin of one company who is also a manager in another one, for the people who report to them. Attendance Payroll Results leaves that
 *    company out (test/attendance-pay-companies-77cc26d7-db.test.ts); Attendance Breakdown has it;
 *  - the HR Admin of the company an employee moved to: Attendance Breakdown shows the dates before the move, and the former company's run is
 *    not theirs until it has a payslip of the employee.
 * Neither may read "not sent". They read that it was sent, without the month and without a word about the run, which are Payroll's facts.
 * The reader behind Attendance Payroll Results keeps to that as well, although no screen brings such a person to it: it is asked directly here.
 *
 * One employee has overtime that was sent, one has overtime that was not; the page, its filter, the warning and the file agree.
 * All names are invented. */
import {createElement,type ReactNode} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {NextIntlClientProvider} from 'next-intl';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown}));
vi.mock('../lib/session',async importOriginal=>({...(await importOriginal<typeof import('../lib/session')>()),getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));
vi.mock('next/cache',async importOriginal=>({...await importOriginal<typeof import('next/cache')>(),revalidatePath:vi.fn(),revalidateTag:vi.fn()}));
vi.mock('next/navigation',async importOriginal=>({...await importOriginal<typeof import('next/navigation')>(),
 redirect:vi.fn((url:string)=>{throw new Error(`NEXT_REDIRECT ${url}`);}),notFound:vi.fn(()=>{throw new Error('NEXT_NOT_FOUND');}),
 useRouter:()=>({push:()=>undefined,replace:()=>undefined,refresh:()=>undefined,prefetch:()=>undefined}),usePathname:()=>'/attendance/payroll-results',useSearchParams:()=>new URLSearchParams()}));
vi.mock('next/headers',()=>({headers:async()=>new Headers({'x-pathname':'/attendance/payroll-results'}),cookies:async()=>({get:()=>undefined,getAll:()=>[],has:()=>false})}));
vi.mock('next-intl/server',async()=>{
 const {createTranslator,createFormatter}=await import('next-intl'),messages=(await import('../messages/en.json')).default;
 return {getLocale:async()=>'en',getTimeZone:async()=>'Asia/Kuala_Lumpur',getNow:async()=>new Date(),getMessages:async()=>messages,getFormatter:async()=>createFormatter({locale:'en',timeZone:'Asia/Kuala_Lumpur'}),
  getTranslations:async(ns?:string|{namespace?:string})=>createTranslator({locale:'en',messages,namespace:(typeof ns==='string'?ns:ns?.namespace) as never,onError:(error:Error)=>{throw error;}})};
});

import {eq,sql} from 'drizzle-orm';
import * as XLSX from 'xlsx';
import messages from '../messages/en.json';
import {withTenant,type SessionContext} from '../db/client';
import * as s from '../db/schema';
import BreakdownPage from '../app/attendance/breakdown/page';
import {startAttendancePayExportAction} from '../app/attendance/payroll-results/export-actions';
import ListPage from '../app/attendance/payroll-results/page';
import {checkOvertimeNotSent} from '../app/payroll/process/overtime-not-sent-action';
import {GET as downloadWorkbook} from '../app/payroll/transaction-view/workbooks/[id]/route';
import {readAttendanceBreakdown} from '../core/attendance-breakdown-read';
import {runBulkJobTick} from '../core/bulk-job-worker';
import {createMovementEvent} from '../core/movement';
import {transactionExportJobHandler} from '../core/payroll-transaction-export';
import {listCompanies,payrollAdminCompanies} from '../core/read';
import {formatPayPeriodMonth} from '../lib/hr-date';
import {addMonths} from '../lib/roster-month';
import {attendanceForEmploymentsRange,attendancePayResultsTx} from '../packs/attendance/service';
import {closeBatch,generatePayslips} from '../packs/payroll/service';
import {closeAll,entitledCtx,harnessSnapshot,migrateTestDb,owner,setModule,setSetting} from './harness';
import {deductionBase,openRun,secondCompany,type Deductions} from './helpers/attendance-deduction-fixture';
import {hourPattern,limitGroup,limitWorker,overtimeDay,sendDays} from './helpers/overtime-limit-fixture';
import {moveTo,pricedEarning,type FixtureScope} from './helpers/overtime-rules-fixture';
import {createPinnedHrDay} from './helpers/pinned-hr-day';
import {resolveServerTree} from './helpers/server-tree';

const NOT_SENT='not sent to Payroll';
const hrDay=createPinnedHrDay(),day=hrDay.day;
let f:Deductions,scope:FixtureScope,second:{companyId:string;departmentId:string},sent:string,waiting:string,date:string,month:string,run:string;
beforeAll(migrateTestDb);afterAll(closeAll);afterEach(()=>hrDay.release());

/** A login with these roles, each in its company. */
async function person(grants:readonly {role:'hr_admin'|'super_admin'|'payroll_partner'|'manager';companyId:string|null}[],personId:string|null=null):Promise<SessionContext>{
 const [user]=await owner.db.insert(s.appUser).values({tenantId:f.b.tenantId,workosUserId:`user_${crypto.randomUUID()}`,personId} as never).returning({id:s.appUser.id});
 await owner.db.insert(s.roleAssignment).values(grants.map(grant=>({tenantId:f.b.tenantId,appUserId:user.id,...grant})) as never);
 return {tenantId:f.b.tenantId,userId:user.id,...(personId?{personId}:{}),grants:[...grants],roles:[...new Set(grants.map(grant=>grant.role))],entitlements:harnessSnapshot(f.b.tenantId)} as unknown as SessionContext;
}
const as=(ctx:SessionContext)=>{state.session=ctx;};
const html=async(page:Promise<ReactNode>)=>renderToStaticMarkup(createElement(NextIntlClientProvider,{locale:'en',messages,timeZone:'Asia/Kuala_Lumpur'} as never,await resolveServerTree(await page)));
const words=(part:string)=>part.replace(/<[^>]+>/g,' ').replace(/&#x27;/g,"'").replace(/&amp;/g,'&').replace(/\s+/g,' ').trim();
const list=(search:Record<string,string>={})=>html(ListPage({searchParams:Promise.resolve({month,...search})}));
const row=(page:string,employmentId:string)=>words((page.split('<tbody').find(part=>part.includes(`data-pay-row="${employmentId}"`))??'').split('</tbody>')[0].replace(/^[^>]*>/,''));
/** The day in Attendance Breakdown: what its table of results says of Payroll (nothing where the reader is not HR: there is no such table), and
 * what the details of the overtime say. */
const daySays=async(employmentId:string)=>{const page=await html(BreakdownPage({searchParams:Promise.resolve({emp:employmentId,from:date,to:date})} as never));
 return {titled:page.includes(`>${messages.attendance.payResults.dailyTitle}<`),table:[...page.matchAll(/data-pay-posting="[^"]*"[^>]*>([^<]*)</g)].map(found=>words(found[1])),details:words(/Overtime sent to Payroll<\/dt>\s*<dd[^>]*>([\s\S]*?)<\/dd>/.exec(page)?.[1]??'')};};
/** What the reader of Attendance Payroll Results says of the overtime of the date, asked past the limit on companies: where it stands with Payroll. */
const postingOf=async(ctx:SessionContext,employmentId:string)=>{const [result]=await withTenant(ctx,tx=>attendancePayResultsTx(tx,ctx,{employmentIds:[employmentId],companyIds:[f.b.companyId],payMonths:[month],from:date,to:date}));expect(result.lines).toHaveLength(1);expect(result.overtimeDays).toHaveLength(1);
 expect(result.overtimeDays[0].posting).toEqual(result.lines[0].posting);return result.lines[0].posting;};
const breakdown=async(ctx:SessionContext,employmentId:string)=>{const rows=(await attendanceForEmploymentsRange(ctx,[employmentId],date,date)).get(employmentId)??[],{days}=await readAttendanceBreakdown(ctx,employmentId,rows,date,date),overtime=days[0]?.overtime;
 if(overtime?.kind!=='pattern')throw Error('Expected the overtime of a pattern');return overtime;};
/** What the database itself lets somebody read: the record that the overtime was sent, and the payroll run it was sent to. */
const visible=(ctx:SessionContext)=>withTenant(ctx,async tx=>{const [found]=await tx.execute<{settlements:number;runs:number}>(sql`select (select count(*)::int from overtime_source_settlement where payroll_batch_id=${run}::uuid and mode='cash' and released_at is null) as settlements,
  (select count(*)::int from payroll_batch where id=${run}::uuid) as runs`);return {...found};});

beforeEach(async()=>{
 hrDay.pin();f=await deductionBase();await setModule(f.b.tenantId,'typed_pay_components',null);await setSetting(f.b.tenantId,'payroll.individual_txn_pay_enabled',false);f.ctx=await entitledCtx(f.b);scope={b:f.b,ctx:f.ctx,day};second=await secondCompany(f);
 date=day(2);month=date.slice(0,7);
 const item=await pricedEarning(scope,{code:'OTN',name:'Fictional Normal Overtime',rule:{kind:'per_hour',rate:40}}),versionId=await hourPattern(scope,{name:'Fictional hours',itemId:item}),ruleId=await limitGroup(scope,{name:'Fictional group'});
 sent=await limitWorker(scope,{ruleId,versionId,name:'Fictional Farid'});waiting=await limitWorker(scope,{ruleId,versionId,name:'Fictional Gita'});
 await overtimeDay(scope,sent,date,120);await overtimeDay(scope,waiting,date,60);
 run=await openRun(f,{period:month});await sendDays(f.ctx,run,sent,[date]);
},180_000);

describe('77cc26d7 · Attendance Payroll Results',()=>{
 it('an HR Admin of the company: the page, the filter, the warning and the file say the same of both employees',async()=>{
  const admin=await person([{role:'hr_admin',companyId:f.b.companyId}]);as(admin);expect(await visible(admin)).toEqual({settlements:1,runs:1});
  expect([await postingOf(admin,sent),await postingOf(admin,waiting)]).toEqual([{state:'sent',payMonth:month,final:false},{state:'not_sent'}]);
  const page=await list(),unsent=await list({show:'unsent'});
  expect(row(page,sent)).toContain('2.00 hours');expect(row(page,sent)).not.toContain(NOT_SENT);expect(row(page,waiting)).toContain(`1.00 hours 1 date ${NOT_SENT}`);
  expect([sent,waiting].map(id=>row(unsent,id)!=='')).toEqual([false,true]);
  expect(await checkOvertimeNotSent({companyIds:[f.b.companyId],payPeriod:month})).toEqual([expect.objectContaining({companyId:f.b.companyId,employees:1,days:1})]);

  const form=new FormData();form.set('month',month);form.set('company',f.b.companyId);const jobId=/job=([0-9a-f-]{36})$/.exec(await startAttendancePayExportAction(form))?.[1]??'';
  const job=async()=>(await owner.client<{state:string;error:string|null}[]>`select state,error from bulk_job where id=${jobId}::uuid`)[0];
  for(let tick=0;tick<40&&!['completed','failed'].includes((await job()).state);tick++)await runBulkJobTick(owner.client,{handlers:[transactionExportJobHandler]});
  expect((await job()).state,(await job()).error??'').toBe('completed');
  const response=await downloadWorkbook(new Request(`http://x/payroll/transaction-view/workbooks/${jobId}`),{params:Promise.resolve({id:jobId})}),book=XLSX.read(Buffer.from(await response.arrayBuffer()),{type:'buffer'});
  const rows=(name:string)=>XLSX.utils.sheet_to_json<Record<string,unknown>>(book.Sheets[name],{raw:false,defval:null});
  expect(rows('By date').map(one=>[one.Employee,one.Payroll])).toEqual([['Fictional Farid',`In the payroll of ${formatPayPeriodMonth(month,'en')}, not closed yet`],['Fictional Gita','Not sent to Payroll']]);
  expect(rows('By employee').map(one=>[one.Employee,one[messages.attendance.payResults.file.unsentDays]])).toEqual([['Fictional Farid','0'],['Fictional Gita','1']]);
 },240_000);

 it('an HR Admin of another company who manages both employees: not on the page; where they read the day, one was sent and one was not, without the month or the state of the run',async()=>{
  // Their own employment begins in the next month, so the run has no payslip of theirs: with one, the run would be theirs to read.
  const [hana]=await owner.db.insert(s.person).values({tenantId:f.b.tenantId,fullName:'Fictional Hana',primaryEmail:`${crypto.randomUUID()}@fixture.invalid`}).returning({id:s.person.id});
  const [manager]=await owner.db.insert(s.employment).values({tenantId:f.b.tenantId,personId:hana.id,companyId:f.b.companyId,employeeCode:'FICTIONAL-HANA',hiredOn:`${addMonths(month,1)}-01`}).returning({id:s.employment.id});
  await owner.db.insert(s.reportingLine).values([sent,waiting].map(id=>({tenantId:f.b.tenantId,subordinateEmploymentId:id,managerEmploymentId:manager.id,lineType:'administrative' as const,validFrom:'2026-01-01',reason:'Fictional line'})));
  const both=await person([{role:'hr_admin',companyId:second.companyId},{role:'manager',companyId:f.b.companyId}],hana.id);as(both);
  // The two rules of the database that make the difference, and no others: the record is theirs to read, the run is not.
  expect(await visible(both)).toEqual({settlements:1,runs:0});
  const says=async()=>{
   expect([await postingOf(both,sent),await postingOf(both,waiting)]).toEqual([{state:'sent_unseen'},{state:'not_sent'}]);
   for(const search of [{company:f.b.companyId},{company:f.b.companyId,show:'unsent'}] as Record<string,string>[]){const page=await list(search);expect([sent,waiting].map(id=>row(page,id))).toEqual(['','']);expect(page).not.toContain('Fictional Farid');}
   // The day itself, in Attendance Breakdown: no table for Payroll, and what the details of the overtime say.
   expect(await daySays(sent)).toEqual({titled:false,table:[],details:'Sent'});expect(await daySays(waiting)).toEqual({titled:false,table:[],details:'Not yet sent'});
  };
  await says();
  // Processed and closed: still sent, and nothing about the run. The overtime that stayed behind is still not sent.
  await generatePayslips(f.ctx,{batchId:run});expect(await visible(both)).toEqual({settlements:1,runs:0});await says();
  await closeBatch(f.ctx,{batchId:run});await says();
  // Nobody without payroll rights for the company is asked about its payroll: the warning is refused, and a file holds their own company only.
  await expect(checkOvertimeNotSent({companyIds:[f.b.companyId],payPeriod:month})).rejects.toThrow();
  const form=new FormData();form.set('month',month);form.set('company',f.b.companyId);await startAttendancePayExportAction(form);
  expect((await owner.client<{companies:string[]}[]>`select company_ids::text[] as companies from bulk_job`).map(job=>job.companies)).toEqual([[second.companyId]]);
 },240_000);

 it('every company of the page is one whose payroll the reader may see, so the page brings nobody who would miss the run',async()=>{
  await owner.db.update(s.company).set({parentCompanyId:f.b.companyId}).where(eq(s.company.id,second.companyId));
  const first=f.b.companyId,there=second.companyId,both=[first,there].sort();
  const companies=async(ctx:SessionContext)=>({page:(await listCompanies(ctx,{adminOnly:true})).map(one=>one.id).sort(),payroll:(await payrollAdminCompanies(ctx)).map(one=>one.id).sort()});
  for(const [grants,page,payroll] of [
   [[{role:'hr_admin',companyId:first}],both,both],[[{role:'hr_admin',companyId:there}],[there],[there]],[[{role:'hr_admin',companyId:null}],both,both],[[{role:'super_admin',companyId:null}],both,both],
   [[{role:'hr_admin',companyId:there},{role:'manager',companyId:first}],[there],[there]],[[{role:'hr_admin',companyId:there},{role:'payroll_partner',companyId:first}],[there],both],
  ] as const)expect(await companies(await person(grants)),JSON.stringify(grants.map(grant=>grant.role))).toEqual({page,payroll});
 },120_000);
});

describe('77cc26d7 · Attendance Breakdown',()=>{
 it('somebody who moved company after their overtime was sent: the new company reads that it was sent, and the month once the payslip is theirs to read',async()=>{
  moveTo(scope,4);await createMovementEvent(f.ctx,{employmentId:sent,kind:'entityTransfer',effectiveDate:day(3),companyId:second.companyId,departmentId:second.departmentId});
  const there=await person([{role:'hr_admin',companyId:second.companyId}]);as(there);expect(await visible(there)).toEqual({settlements:1,runs:0});
  expect(await breakdown(there,sent)).toMatchObject({settlement:'cash',posting:{state:'sent_unseen'}});
  // Their own employee now, and the former company pays the date: the details say that it was sent.
  expect((await daySays(sent)).details).toBe('Sent');
  // HR of the whole customer reads the run.
  expect((await breakdown(f.ctx,sent)).posting).toEqual({state:'sent',payMonth:month,final:false});
  // A payslip of the employee is theirs to read, and with it the run it belongs to.
  await owner.db.insert(s.payslip).values({tenantId:f.b.tenantId,batchId:run,employmentId:sent,basicSalary:'5000.00',grossPay:'5000.00',netPay:'5000.00',totalDeductions:'0.00',employerCost:'5000.00',statutory:{fixture:'fictional payslip'}});
  expect(await visible(there)).toEqual({settlements:1,runs:1});expect((await breakdown(there,sent)).posting).toEqual({state:'sent',payMonth:month,final:false});
 },240_000);
});
