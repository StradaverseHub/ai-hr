/** Board 77cc26d7 — the screens of Attendance Payroll Results on a real database: the list, one employee, the daily table of the two
 * attendance screens, the file, and the warning before a payroll is processed or closed.
 *
 *  - who may open them: HR Admins, in the companies their role was given for. A manager, an employee, an HR Admin of another company
 *    and an HR Admin of another customer see nothing;
 *  - what they say: figures counted by hand from the clock times of MAY 2026 (09:00 to 18:00, RM 0.50 a minute, RM 100.00 a day);
 *  - a date reads the same in the list, when it is opened, and on the two attendance screens, also when nothing is deducted for it;
 *  - the file has the same figures, and only somebody with payroll rights for every company in it can ask for it;
 *  - the warning names the company, the employees and the dates, links to the list only for somebody who may open it, never stops
 *    anything, and says so when the check itself fails;
 *  - read budgets (ADR 0181): the same statements for one employee and for four. Printed as ATTENDANCE_PAY_BUDGET.
 * All names are invented. */
import {createElement,type ReactNode} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {NextIntlClientProvider} from 'next-intl';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown,cookies:{} as Record<string,string>,panels:new Map<string,unknown>()}));
vi.mock('../lib/session',async importOriginal=>({...(await importOriginal<typeof import('../lib/session')>()),getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));
// The panel of a date is drawn when it is opened: its contents are kept here under the words of its button.
vi.mock('../app/attendance/payroll-results/[employmentId]/date-panel',()=>({AttendancePayDatePanel:({label,children}:{label:string;children:unknown})=>{state.panels.set(label,children);return label;}}));
vi.mock('next/cache',async importOriginal=>({...await importOriginal<typeof import('next/cache')>(),revalidatePath:vi.fn(),revalidateTag:vi.fn()}));
vi.mock('next/navigation',async importOriginal=>({...await importOriginal<typeof import('next/navigation')>(),
 redirect:vi.fn((url:string)=>{throw new Error(`NEXT_REDIRECT ${url}`);}),notFound:vi.fn(()=>{throw new Error('NEXT_NOT_FOUND');}),
 useRouter:()=>({push:()=>undefined,replace:()=>undefined,refresh:()=>undefined,prefetch:()=>undefined}),usePathname:()=>'/attendance/payroll-results',useSearchParams:()=>new URLSearchParams()}));
vi.mock('next/headers',()=>({headers:async()=>new Headers({'x-pathname':'/attendance/payroll-results'}),
 cookies:async()=>({get:(name:string)=>name in state.cookies?{name,value:state.cookies[name]}:undefined,getAll:()=>Object.entries(state.cookies).map(([name,value])=>({name,value})),has:(name:string)=>name in state.cookies})}));
vi.mock('next-intl/server',async()=>{
 const {createTranslator,createFormatter}=await import('next-intl'),messages=(await import('../messages/en.json')).default;
 return {getLocale:async()=>'en',getTimeZone:async()=>'Asia/Kuala_Lumpur',getNow:async()=>new Date(),getMessages:async()=>messages,getFormatter:async()=>createFormatter({locale:'en',timeZone:'Asia/Kuala_Lumpur'}),
  getTranslations:async(ns?:string|{namespace?:string})=>createTranslator({locale:'en',messages,namespace:(typeof ns==='string'?ns:ns?.namespace) as never,onError:(error:Error)=>{throw error;}})};
});

import {eq} from 'drizzle-orm';
import * as XLSX from 'xlsx';
import messages from '../messages/en.json';
import type {SessionContext} from '../db/client';
import * as s from '../db/schema';
import IndividualDayPage from '../app/attendance/individual/[date]/page';
import BreakdownPage from '../app/attendance/breakdown/page';
import EmployeePage from '../app/attendance/payroll-results/[employmentId]/page';
import {startAttendancePayExportAction} from '../app/attendance/payroll-results/export-actions';
import {overtimeNotSent} from '../app/attendance/payroll-results/not-sent';
import ListPage from '../app/attendance/payroll-results/page';
import ClosePage from '../app/payroll/[batchId]/close/page';
import {checkOvertimeNotSent} from '../app/payroll/process/overtime-not-sent-action';
import {GET as downloadWorkbook} from '../app/payroll/transaction-view/workbooks/[id]/route';
import {runBulkJobTick} from '../core/bulk-job-worker';
import {resetProcessedBatch} from '../core/payroll';
import {transactionExportJobHandler} from '../core/payroll-transaction-export';
import {generatePayslips} from '../packs/payroll/service';
import {formatDmy} from '../lib/date-display';
import {closeAll,createAppUser,entitledCtx,harnessSnapshot,migrateTestDb,owner,seedBase,setModule,setSetting} from './harness';
import {clocked,daysItem,deductionBase,group,may,minutesItem,openRun,present,savedSetting,secondCompany,worker,type Deductions} from './helpers/attendance-deduction-fixture';
import {hourPattern,limitGroup,limitWorker,openCutOffPeriod,overtimeDay,sendDays} from './helpers/overtime-limit-fixture';
import {pricedEarning,type FixtureScope} from './helpers/overtime-rules-fixture';
import {createPinnedHrDay} from './helpers/pinned-hr-day';
import {resolveServerTree} from './helpers/server-tree';
import {observeStatements} from './helpers/statement-observer';

/** Recorded budgets (transactions, statements), as measured; they only go down (ADR 0181). A fixed number, each for all the
 * employees of the page. 28 of them are the one read of the absent dates (core/absence-days.ts), and 32 of one employee are the day itself
 * (attendanceForEmploymentRange). The list had 3 transactions before the closing status came: what the filters offer and the page are one now. */
const BUDGET={list:{transactions:2,statements:72},employee:{transactions:3,statements:98},start:{transactions:2,statements:8},warning:{transactions:3,statements:17}};
let f:Deductions;
beforeAll(migrateTestDb);afterAll(closeAll);

const as=(ctx:SessionContext,cookies:Record<string,string>={})=>{state.session=ctx;state.cookies=cookies;};
/** A group HR Admin's session as the application builds it. */
const groupAdmin=async(b=f.b):Promise<SessionContext>=>({...await entitledCtx(b),grants:[{role:'hr_admin',companyId:null}]} as SessionContext);
async function roleOf(role:'hr_admin'|'payroll_partner',companyIds:readonly string[]):Promise<SessionContext>{
 const [user]=await owner.db.insert(s.appUser).values({tenantId:f.b.tenantId,workosUserId:`user_${crypto.randomUUID()}`} as never).returning({id:s.appUser.id}),grants=companyIds.map(companyId=>({role,companyId}));
 await owner.db.insert(s.roleAssignment).values(grants.map(grant=>({tenantId:f.b.tenantId,appUserId:user.id,...grant})) as never);
 return {tenantId:f.b.tenantId,userId:user.id,grants,roles:[role],entitlements:harnessSnapshot(f.b.tenantId)} as unknown as SessionContext;
}
const html=async(page:Promise<ReactNode>)=>renderToStaticMarkup(createElement(NextIntlClientProvider,{locale:'en',messages,timeZone:'Asia/Kuala_Lumpur'} as never,await resolveServerTree(await page)));
const words=(part:string)=>part.replace(/<[^>]+>/g,' ').replace(/&#x27;/g,"'").replace(/&amp;/g,'&').replace(/\s+/g,' ').trim();
const list=(search:Record<string,string>={})=>html(ListPage({searchParams:Promise.resolve(search)}));
const employeePage=(employmentId:string,search:Record<string,string>={})=>html(EmployeePage({params:Promise.resolve({employmentId}),searchParams:Promise.resolve(search)}));
/** The cells of the list's row of one employee, as words, and last its remarks. */
/** The cells of one employee, from the name on: the box before it is for closing attendance (test/attendance-close-window-77cc26d7-db.test.ts). */
const row=(page:string,employmentId:string)=>[...(page.split('<tbody').find(part=>part.includes(`data-pay-row="${employmentId}"`))??'').split('</tbody>')[0].matchAll(/<td([^>]*)>([\s\S]*?)<\/td>/g)].flatMap(cell=>cell[1].includes('data-pay-tick')?[]:[words(cell[2])]);
const dateRow=(page:string,date:string)=>[...(page.split('<tr').find(part=>part.includes(`data-pay-date="${date}"`))??'').matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(cell=>words(cell[1]));

describe('77cc26d7 · the list, one employee and the file',()=>{
 let ruleId:string,id:string;
 beforeEach(async()=>{
  f=await deductionBase();ruleId=await group(f,'Fictional both');await savedSetting(f,{ruleId,from:may(1),minutes:await minutesItem(f),absent:await daysItem(f)});
  id=(await worker(f,{ruleId,name:'Fictional Aina'})).employmentId;await clocked(f,id,may(4),'09:10','17:45');await clocked(f,id,may(5),'09:20','18:00');await present(f,id,{except:[may(4),may(5),may(6)]});
  as(await groupAdmin());
 },120_000);

 it('one row for each employee with the totals of the month, and each date on the next page, with the same figures',async()=>{
  const page=await list({month:'2026-05'}),cells=row(page,id);
  expect(cells[0]).toContain('Fictional Aina');
  expect(cells).toEqual(expect.arrayContaining(['Late In: 30 minutes Early Out: 15 minutes 45 minutes deducted','1 day 1 day deducted']));
  expect(page).toContain('01-May-2026 to 31-May-2026');expect(page).toContain(`/attendance/payroll-results/${id}?month=2026-05`);
  // The closing status of the month stands before the remarks (test/attendance-close-screens-77cc26d7-db.test.ts has the others), and nothing of a later step is there.
  expect(cells[7]).toBe('Open');expect(words(page)).not.toMatch(/Retrieve/i);

  const one=await employeePage(id,{month:'2026-05'});
  expect(words(one)).toContain('Late In: 30 minutes');
  expect(dateRow(one,may(4)).slice(0,3)).toEqual(['04-May-2026',expect.any(String),'09:10 to 17:45']);expect(dateRow(one,may(4))).toContain('Late In: 10 minutes Early Out: 15 minutes 25 minutes deducted');
  expect(dateRow(one,may(5))).toContain('Late In: 20 minutes 20 minutes deducted');expect(dateRow(one,may(6))).toContain('1 day 1 day deducted');
  // A day with nothing for Payroll is not listed.
  expect(dateRow(one,may(7))).toEqual([]);
  await expect(employeePage('not-an-identifier')).rejects.toThrow('NEXT_NOT_FOUND');await expect(employeePage(crypto.randomUUID())).rejects.toThrow('NEXT_NOT_FOUND');
 },180_000);

 it('the filters: name, department, dates inside the month, and employees whose overtime was not sent',async()=>{
  const other=(await worker(f,{ruleId,name:'Fictional Badrul',departmentId:f.b.deptB})).employmentId;
  const shown=async(search:Record<string,string>)=>{const page=await list({month:'2026-05',...search});return [id,other].map(one=>row(page,one).length>0);};
  expect(await shown({})).toEqual([true,true]);expect(await shown({q:'badrul'})).toEqual([false,true]);expect(await shown({department:f.b.deptA})).toEqual([true,false]);
  expect(await shown({show:'unsent'})).toEqual([false,false]);expect(words(await list({month:'2026-05',show:'unsent'}))).toContain('No approved overtime is waiting to be sent to Payroll.');
  const narrowed=await list({month:'2026-05',from:may(5),to:may(31)});expect(row(narrowed,id)).toContain('Late In: 20 minutes 20 minutes deducted');expect(words(narrowed)).toContain('Only dates from 05-May-2026 to 31-May-2026 are counted.');
  // Dates the wrong way round are said, not used.
  const inverted=await list({month:'2026-05',from:may(31),to:may(1)});expect(words(inverted)).toContain('The end date is before the start date');expect(row(inverted,id)).toContain('Late In: 30 minutes Early Out: 15 minutes 45 minutes deducted');
  // A month before the employee joined has nobody.
  expect(row(await list({month:'2025-06'}),id)).toEqual([]);
 },180_000);

 it('the two attendance screens show the same table for the same date',async()=>{
  const day=await html(IndividualDayPage({params:Promise.resolve({date:may(4)}),searchParams:Promise.resolve({emp:id})}));
  const section=day.slice(day.indexOf('data-day-section="payroll-results"'));expect(day).toContain('data-day-section="payroll-results"');
  const said=words(section.split('</table>')[0]);
  expect(said).toContain('Late In and Early Out Fictional Late and Early Out LATE Quantity 25 Minutes');
  expect(said).toContain('10 minutes late: clocked in at 09:10, the shift starts at 09:00');expect(said).toContain('15 minutes early: clocked out at 17:45, the shift ends at 18:00');expect(said).toContain('Payroll reads it when it is processed');
  const breakdown=await html(BreakdownPage({searchParams:Promise.resolve({emp:id,from:may(4),to:may(6)})} as never));
  expect(words(breakdown)).toContain('Late In and Early Out Fictional Late and Early Out LATE Quantity 25 Minutes');expect(words(breakdown)).toContain('Absent Fictional Absent ABSD Quantity 1 Days');
  // A day without a result says so on the day, and is not an error.
  expect(words(await html(IndividualDayPage({params:Promise.resolve({date:may(7)}),searchParams:Promise.resolve({emp:id})})))).toContain('There is no result for Payroll on this date.');
 },180_000);

 it('only HR Admins of the company: not a manager, not the employee, not an HR Admin of another company or another customer',async()=>{
  const other=await secondCompany(f),form=new FormData();form.set('month','2026-05');
  for(const role of ['manager','employee'] as const){
   const own=await worker(f,{ruleId,name:`Fictional ${role}`});await clocked(f,own.employmentId,may(4),'09:10','18:00');
   as({tenantId:f.b.tenantId,userId:await createAppUser(f.b.tenantId,own.personId,role),personId:own.personId,roles:[role],entitlements:harnessSnapshot(f.b.tenantId)} as SessionContext);
   await expect(list({month:'2026-05'})).rejects.toThrow('NEXT_REDIRECT /');await expect(employeePage(id,{month:'2026-05'})).rejects.toThrow('NEXT_REDIRECT /');await expect(startAttendancePayExportAction(form)).rejects.toThrow('NEXT_REDIRECT /');
   // Their own day on the attendance screen has no payroll section either.
   const day=await html(IndividualDayPage({params:Promise.resolve({date:may(4)}),searchParams:Promise.resolve({emp:own.employmentId})}));expect(day).toContain('09:10');expect(day).not.toContain('payroll-results');
  }
  // An HR Admin of the other company: their own list, without this employee, also when the address asks for the first company.
  as(await roleOf('hr_admin',[other.companyId]));
  for(const search of [{month:'2026-05'},{month:'2026-05',company:f.b.companyId}] as Record<string,string>[]){const page=await list(search);expect(row(page,id)).toEqual([]);expect(page).not.toContain('Fictional Aina');}
  await expect(employeePage(id,{month:'2026-05',company:f.b.companyId})).rejects.toThrow('NEXT_NOT_FOUND');
  // Another customer.
  const foreign=await seedBase();await setModule(foreign.tenantId,'attendance','active');as(await groupAdmin(foreign));
  expect(await list({month:'2026-05'})).not.toContain('Fictional Aina');await expect(employeePage(id,{month:'2026-05',company:f.b.companyId})).rejects.toThrow('NEXT_NOT_FOUND');
  // Without the Attendance module there is no page.
  await setModule(f.b.tenantId,'attendance',null);as({...await groupAdmin()});await expect(list({month:'2026-05'})).rejects.toThrow('moduleUnavailable=attendance');
 },240_000);

 it('the file: the same figures on two sheets, prepared in the background, for somebody with payroll rights only',async()=>{
  expect(await list({month:'2026-05'})).toContain('Download Excel');
  const form=new FormData();form.set('month','2026-05');form.set('company',f.b.companyId);
  const started=await observeStatements(()=>startAttendancePayExportAction(form));
  console.log('ATTENDANCE_PAY_BUDGET '+JSON.stringify({read:'startAttendancePayExportAction',transactions:started.transactions,statements:started.statements.length}));
  expect(started.transactions).toBeLessThanOrEqual(BUDGET.start.transactions);expect(started.statements.length).toBeLessThanOrEqual(BUDGET.start.statements);
  const jobId=/job=([0-9a-f-]{36})$/.exec(started.result)?.[1]??'';expect(started.result).toBe(`/payroll/transaction-view/workbooks?tab=attendance&job=${jobId}`);
  const job=async()=>(await owner.client<{state:string;error:string|null}[]>`select state,error from bulk_job where id=${jobId}::uuid`)[0];
  for(let tick=0;tick<40&&!['completed','failed'].includes((await job()).state);tick++)await runBulkJobTick(owner.client,{handlers:[transactionExportJobHandler]});
  expect((await job()).state,(await job()).error??'').toBe('completed');

  const response=await downloadWorkbook(new Request(`http://x/payroll/transaction-view/workbooks/${jobId}`),{params:Promise.resolve({id:jobId})});expect(response.status).toBe(200);
  const book=XLSX.read(Buffer.from(await response.arrayBuffer()),{type:'buffer'});expect(book.SheetNames).toEqual(['By date','By employee']);
  const rows=(name:string)=>XLSX.utils.sheet_to_json<Record<string,unknown>>(book.Sheets[name],{raw:false,defval:null}).filter(one=>one.Employee==='Fictional Aina');
  expect(rows('By date').map(one=>[one['Payroll Category'],one['Pay Item code'],one.Result,one.Unit])).toEqual([['Late In and Early Out','LATE','25','Minutes'],['Late In and Early Out','LATE','20','Minutes'],['Absent','ABSD','1','Days']]);
  expect(rows('By employee').map(one=>[one['Late In (minutes)'],one['Early Out (minutes)'],one['Late In and Early Out deducted (minutes)'],one['Absent (days)'],one['Absent deducted (days)']])).toEqual([['30','15','45','1','1']]);

  // Another HR Admin does not get somebody else's file, and a company whose payroll is not theirs is not put in one.
  as(await roleOf('hr_admin',[f.b.companyId]));expect((await downloadWorkbook(new Request('http://x'),{params:Promise.resolve({id:jobId})})).status).toBe(404);
  const other=await secondCompany(f);as(await roleOf('hr_admin',[other.companyId]));form.set('company',f.b.companyId);
  const narrowed=await startAttendancePayExportAction(form),[{company_ids:companies}]=await owner.client<{company_ids:string[]}[]>`select company_ids::text[] as company_ids from bulk_job where id=${/job=([0-9a-f-]{36})$/.exec(narrowed)?.[1]??'00000000-0000-0000-0000-000000000000'}::uuid`;
  expect(companies).toEqual([other.companyId]);
 },240_000);

 it('the same number of statements for one employee and for four, inside the recorded budget',async()=>{
  const measure=async(read:string,work:()=>Promise<unknown>)=>{const seen=await observeStatements(work);console.log('ATTENDANCE_PAY_BUDGET '+JSON.stringify({read,transactions:seen.transactions,statements:seen.statements.length}));return {transactions:seen.transactions,statements:seen.statements.length};};
  const one=await measure('list, 1 employee',()=>list({month:'2026-05'})),person=await measure('one employee',()=>employeePage(id,{month:'2026-05'}));
  for(const name of ['Fictional Citra','Fictional Devi','Fictional Edwin']){const more=(await worker(f,{ruleId,name})).employmentId;await clocked(f,more,may(4),'09:12','17:50');await present(f,more,{except:[may(4),may(8)]});}
  const four=await measure('list, 4 employees',()=>list({month:'2026-05'}));
  expect(four).toEqual(one);
  for(const [seen,budget] of [[four,BUDGET.list],[person,BUDGET.employee]] as const){expect(seen.transactions).toBeLessThanOrEqual(budget.transactions);expect(seen.statements).toBeLessThanOrEqual(budget.statements);}
 },240_000);
});

describe('77cc26d7 · what is recorded and not deducted',()=>{
 it('an absence, also on a public holiday that HR made a working day, Late In, Early Out, and both on one date, are in the list and in the panel in the same words',async()=>{
  f=await deductionBase();const who=await worker(f,{ruleId:await group(f,'Fictional without deductions'),name:'Fictional Hana'}),id=who.employmentId,LATE=may(5),WORKDAY=may(6),EARLY=may(7),BOTH=may(8),WORKED_HOLIDAY=may(13),HOLIDAY=may(14);
  for(const holidayDate of [WORKED_HOLIDAY,HOLIDAY])await owner.db.insert(s.holiday).values({tenantId:f.b.tenantId,country:'MY',holidayDate,name:`Fictional holiday ${holidayDate}`});
  await owner.db.insert(s.attendanceDayAdjustment).values({tenantId:f.b.tenantId,employmentId:id,attendanceDate:WORKED_HOLIDAY,shiftId:who.shiftId,dayKind:'workday',reason:'Fictional reason',updatedBy:'fixture'});
  await clocked(f,id,LATE,'09:20','18:00');await clocked(f,id,EARLY,'09:00','17:35');await clocked(f,id,BOTH,'09:10','17:30');await present(f,id,{except:[LATE,WORKDAY,EARLY,BOTH,WORKED_HOLIDAY,HOLIDAY]});as(await groupAdmin());

  expect(row(await list({month:'2026-05'}),id)).toEqual(expect.arrayContaining(['Late In: 30 minutes Early Out: 55 minutes Not deducted','2 days Not deducted']));
  state.panels.clear();const page=await employeePage(id,{month:'2026-05'});
  const ABSENCE='1 day Not deducted',MINUTES='Late In: 20 minutes Not deducted',LEFT='Early Out: 25 minutes Not deducted',TWICE='Late In: 10 minutes Early Out: 30 minutes Not deducted',opened=(date:string)=>words(renderToStaticMarkup(createElement(NextIntlClientProvider,{locale:'en',messages,timeZone:'Asia/Kuala_Lumpur'} as never,state.panels.get(formatDmy(date)) as ReactNode)));
  expect(dateRow(page,WORKDAY)).toContain(ABSENCE);expect(dateRow(page,WORKED_HOLIDAY)).toContain(ABSENCE);expect(dateRow(page,LATE)).toContain(MINUTES);expect(dateRow(page,EARLY)).toContain(LEFT);expect(dateRow(page,BOTH)).toContain(TWICE);
  // A public holiday that stays one is no absence: it is not in the list at all.
  expect(dateRow(page,HOLIDAY)).toEqual([]);expect([...state.panels.keys()]).toEqual([LATE,WORKDAY,EARLY,BOTH,WORKED_HOLIDAY].map(formatDmy));
  // The corrected day says what it counts as, in the list and in the panel.
  expect(dateRow(page,WORKED_HOLIDAY)[1]).toBe('Normal day');expect(opened(WORKED_HOLIDAY)).toContain('Day type Normal day');

  // The day of the employee's Attendance screen and Attendance Breakdown draw the same table.
  const day=async(date:string)=>{const shown=await html(IndividualDayPage({params:Promise.resolve({date}),searchParams:Promise.resolve({emp:id})})),at=shown.indexOf('data-day-section="payroll-results"');expect(at,date).toBeGreaterThan(0);return words(shown.slice(at).replace(/^[^>]*>/,''));};
  const breakdown=words(await html(BreakdownPage({searchParams:Promise.resolve({emp:id,from:LATE,to:WORKED_HOLIDAY})} as never)));
  for(const [date,said] of [[WORKDAY,`Absent ${ABSENCE}`],[WORKED_HOLIDAY,`Absent ${ABSENCE}`],...([[LATE,MINUTES],[EARLY,LEFT],[BOTH,TWICE]] as const).map(([date,said])=>[date,`Late In and Early Out ${said}`] as const)] as const){
   expect(opened(date),date).toContain(said);expect(opened(date),date).not.toContain('There is no result for Payroll on this date.');expect((await day(date)).startsWith(`Payroll results Attendance Status Open ${said}`),date).toBe(true);}
  expect(breakdown.split(`Payroll results Absent ${ABSENCE}`)).toHaveLength(3);for(const said of [MINUTES,LEFT,TWICE])expect(breakdown).toContain(`Payroll results Late In and Early Out ${said}`);
  // The holiday itself has nothing for Payroll, and says so.
  expect(await day(HOLIDAY)).toMatch(/^Payroll results Attendance Status Open There is no result for Payroll on this date\./);
 },240_000);
});

describe('77cc26d7 · approved overtime that Payroll does not have',()=>{
 const hrDay=createPinnedHrDay(),day=hrDay.day;afterEach(()=>hrDay.release());
 it('is named before processing and before closing, with a link for somebody who may open the list; sending it ends the warning',async()=>{
  hrDay.pin();f=await deductionBase();await setModule(f.b.tenantId,'typed_pay_components',null);await setSetting(f.b.tenantId,'payroll.individual_txn_pay_enabled',false);await setSetting(f.b.tenantId,'payroll.reset_enabled',true);f.ctx=await entitledCtx(f.b);const scope:FixtureScope={b:f.b,ctx:f.ctx,day};
  const normal=await pricedEarning(scope,{code:'OTN',name:'Fictional Normal Overtime',rule:{kind:'per_hour',rate:40}}),period=await openCutOffPeriod(scope),versionId=await hourPattern(scope,{name:'Fictional hours',itemId:normal}),ruleId=await limitGroup(scope,{name:'Fictional group'});
  const workers:string[]=[];for(const name of ['Fictional Farid','Fictional Gita'])workers.push(await limitWorker(scope,{ruleId,versionId,name}));
  const [first,second]=[period.on(0),period.on(1)];await overtimeDay(scope,workers[0],first,120);await overtimeDay(scope,workers[0],second,60);await overtimeDay(scope,workers[1],first,30);
  const [{legalName}]=await owner.db.select({legalName:s.company.legalName}).from(s.company).where(eq(s.company.id,f.b.companyId)),ask={companyIds:[f.b.companyId],payPeriod:period.period};
  const href=`/attendance/payroll-results?month=${period.period}&company=${f.b.companyId}&show=unsent`,admin=await groupAdmin();as(admin);
  const seen=await observeStatements(()=>checkOvertimeNotSent(ask));console.log('ATTENDANCE_PAY_BUDGET '+JSON.stringify({read:'checkOvertimeNotSent',transactions:seen.transactions,statements:seen.statements.length}));
  expect(seen.result).toEqual([{companyId:f.b.companyId,company:legalName,employees:2,days:3,href}]);
  expect(seen.transactions).toBeLessThanOrEqual(BUDGET.warning.transactions);expect(seen.statements.length).toBeLessThanOrEqual(BUDGET.warning.statements);
  // Only the employees the run was asked for.
  expect(await checkOvertimeNotSent({...ask,employmentIds:[workers[1]]})).toEqual([{companyId:f.b.companyId,company:legalName,employees:1,days:1,href}]);
  // The link opens exactly those employees.
  const opened=await list({month:period.period,company:f.b.companyId,show:'unsent'});expect(workers.map(one=>row(opened,one).length>0)).toEqual([true,true]);expect(row(opened,workers[0]).join(' ')).toContain('3.00 hours 2 dates not sent to Payroll');

  // Somebody who only runs payroll cannot read the cut-off days: the check is not made, and never answers "nothing". A company
  // outside the ones chosen in the header is answered without a link; nobody asks about a company whose payroll is not theirs.
  as(await roleOf('payroll_partner',[f.b.companyId]));expect(await checkOvertimeNotSent(ask)).toBeNull();
  const other=await secondCompany(f);as(admin,{company_scope:other.companyId});expect(await checkOvertimeNotSent(ask)).toEqual([{companyId:f.b.companyId,company:legalName,employees:2,days:3,href:null}]);
  as(await roleOf('hr_admin',[other.companyId]));await expect(checkOvertimeNotSent(ask)).rejects.toThrow();
  // A check that fails is said, never read as "nothing is missing".
  const quiet=vi.spyOn(console,'error').mockImplementation(()=>undefined);expect(await overtimeNotSent(admin,{companyIds:['not-a-company'],payMonth:period.period})).toBeNull();quiet.mockRestore();
  expect(await overtimeNotSent({...admin,entitlements:{...harnessSnapshot(f.b.tenantId),enabledModules:['payroll']}} as never,{companyIds:[f.b.companyId],payMonth:period.period})).toEqual([]);

  // An answer that does not come in the time a screen waits (here another session holds the table) is said as well: no list, no count,
  // no zero. Where the filters are smaller the same question is asked about fewer employees.
  as(admin);await owner.client.begin(async other=>{await other`lock table overtime_source_settlement in access exclusive mode`;
   const slow=await list({month:period.period,company:f.b.companyId,show:'unsent'});
   expect(words(/<p[^>]*data-pay-empty="unsent"[^>]*>([^<]*)/.exec(slow)?.[1]??'')).toBe('Finding the employees with approved overtime that was not sent to Payroll took too long. Choose a department or search for an employee, then select Apply.');expect(slow).not.toContain('data-pay-row');expect(words(slow)).not.toContain('No approved overtime is waiting');
   expect(await checkOvertimeNotSent(ask)).toBeNull();});
  const narrowed=await list({month:period.period,company:f.b.companyId,show:'unsent',q:'Fictional Gita'});expect(workers.map(one=>row(narrowed,one).length>0)).toEqual([false,true]);

  as(admin);const run=await openRun(f,{period:period.period});await sendDays(f.ctx,run,workers[0],[first]);await generatePayslips(f.ctx,{batchId:run});
  const close=()=>html(ClosePage({params:Promise.resolve({batchId:run}),searchParams:Promise.resolve({})} as never)),before=await close();
  expect(words(before)).toContain('If you close this payroll now, it is not paid in it.');expect(words(before)).toContain(`${legalName}: 2 employees, 2 dates.`);expect(before.replaceAll('&amp;','&')).toContain(`href="${href}"`);
  // The button to close is there as before.
  expect(before).toContain('type="submit"');
  await resetProcessedBatch(f.ctx,{batchId:run,reason:'Fictional overtime sent late'});await sendDays(f.ctx,run,workers[0],[second]);await sendDays(f.ctx,run,workers[1],[first]);await generatePayslips(f.ctx,{batchId:run});
  expect(await close()).not.toContain('data-overtime-not-sent');expect(await checkOvertimeNotSent(ask)).toEqual([]);
 },300_000);
});
