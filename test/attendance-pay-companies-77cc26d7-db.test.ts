/** Board 77cc26d7 — the companies of Attendance Payroll Results: only those where the reader is HR Admin or Super Admin.
 *
 * Another role somebody also has (manager of an employee, payroll partner of a company) brings no company to the page, to its filters and its
 * count, to one employee, to the file, to the warning before processing a payroll, or to closing attendance. Those roles cannot read the
 * cut-off days of the company, and its employees would be shown for the calendar month instead.
 *
 * Four companies of one customer, each with its own cut-off day, and five readers. Each company has one employee who was 10 minutes late on
 * 27 April and 20 minutes late on 28 May 2026. By every one of the four cut-off days the payroll of May holds the 27 April only; by the calendar
 * month it would hold the 28 May only. So 10 minutes means that the cut-off days of the company were read. All names are invented. */
import {createElement,type ReactNode} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {NextIntlClientProvider} from 'next-intl';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown,cookies:{} as Record<string,string>}));
vi.mock('../lib/session',async importOriginal=>({...(await importOriginal<typeof import('../lib/session')>()),getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));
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

import {and,eq} from 'drizzle-orm';
import * as XLSX from 'xlsx';
import messages from '../messages/en.json';
import type {SessionContext} from '../db/client';
import * as s from '../db/schema';
import EmployeePage from '../app/attendance/payroll-results/[employmentId]/page';
import {startAttendancePayExportAction} from '../app/attendance/payroll-results/export-actions';
import {overtimeNotSent} from '../app/attendance/payroll-results/not-sent';
import ListPage from '../app/attendance/payroll-results/page';
import {checkOvertimeNotSent} from '../app/payroll/process/overtime-not-sent-action';
import {GET as downloadWorkbook} from '../app/payroll/transaction-view/workbooks/[id]/route';
import WorkbooksPage from '../app/payroll/transaction-view/workbooks/page';
import {GET as stillPreparing} from '../app/payroll/transaction-view/workbooks/preparing/route';
import {runBulkJobTick} from '../core/bulk-job-worker';
import {setPayrollConfig} from '../core/payroll-config';
import {enqueueTransactionExport,transactionExportJobHandler} from '../core/payroll-transaction-export';
import {addMonths} from '../lib/roster-month';
import {parseKeysetPageQuery} from '../lib/pagination';
import {attendanceCloseAccess,attendanceCloseStates,attendancePayCloseCounts,attendancePayEmployee,attendancePayForDates,attendancePayListIds,attendancePayListPage,startAttendanceCloseCheck} from '../packs/attendance/service';
import {closeAll,entitledCtx,harnessSnapshot,migrateTestDb,owner,setModule,setSetting} from './harness';
import {clocked,deductionBase,group,may,minutesItem,savedSetting,secondCompany,worker,type Deductions} from './helpers/attendance-deduction-fixture';
import {hourPattern,limitGroup,limitWorker,overtimeDay,settingPolicy} from './helpers/overtime-limit-fixture';
import {insertRevision,pricedEarning,type FixtureScope} from './helpers/overtime-rules-fixture';
import {createPinnedHrDay} from './helpers/pinned-hr-day';
import {resolveServerTree} from './helpers/server-tree';

beforeAll(migrateTestDb);afterAll(closeAll);

type Role='hr_admin'|'super_admin'|'payroll_partner'|'manager';
type Key='one'|'other'|'parent'|'child';
const KEYS=['one','other','parent','child'] as const satisfies readonly Key[];
/** Who reads, by the roles they have and where (null: the whole customer), and the companies where that makes them HR. */
const READERS:{name:string;grants:[Role,Key|null][];hr:readonly Key[]}[]=[
 {name:'HR Admin of one company who manages an employee of another',grants:[['hr_admin','one'],['manager','other']],hr:['one']},
 {name:'HR Admin of one company who is payroll partner of another',grants:[['hr_admin','one'],['payroll_partner','other']],hr:['one']},
 {name:'HR Admin of a parent company',grants:[['hr_admin','parent']],hr:['parent','child']},
 {name:'HR Admin of the whole customer',grants:[['hr_admin',null]],hr:KEYS},
 {name:'Super Admin',grants:[['super_admin',null]],hr:KEYS},
];
const sorted=(ids:readonly string[])=>[...ids].sort();
let f:Deductions,place:Record<Key,{companyId:string;departmentId:string}>,hana:string,hanaPerson:string;
const ids=(keys:readonly Key[])=>keys.map(key=>place[key].companyId);

/** Four companies, the child under the parent, and somebody at the other company who manages an employee there (a manager sees only people of
 * the company they work at themselves). */
async function customer(){
 f=await deductionBase();const [other,parent,child]=[await secondCompany(f,'Fictional Other Company'),await secondCompany(f,'Fictional Parent Company'),await secondCompany(f,'Fictional Child Company')];
 await owner.db.update(s.company).set({parentCompanyId:parent.companyId}).where(eq(s.company.id,child.companyId));
 place={one:{companyId:f.b.companyId,departmentId:f.b.deptA},other,parent,child};
 const boss=await worker(f,{ruleId:null,name:'Fictional Hana',...other});hana=boss.employmentId;hanaPerson=boss.personId;
}
const reportsToHana=(employmentId:string)=>owner.db.insert(s.reportingLine).values({tenantId:f.b.tenantId,subordinateEmploymentId:employmentId,managerEmploymentId:hana,lineType:'administrative',validFrom:'2026-01-01',reason:'Fictional line'});
async function signIn(roles:readonly [Role,Key|null][]):Promise<SessionContext>{
 const personId=roles.some(([role])=>role==='manager')?hanaPerson:null,grants=roles.map(([role,key])=>({role,companyId:key&&place[key].companyId}));
 await owner.db.update(s.appUser).set({personId:null}).where(and(eq(s.appUser.tenantId,f.b.tenantId),eq(s.appUser.personId,hanaPerson)));
 const [user]=await owner.db.insert(s.appUser).values({tenantId:f.b.tenantId,workosUserId:`user_${crypto.randomUUID()}`,personId} as never).returning({id:s.appUser.id});
 await owner.db.insert(s.roleAssignment).values(grants.map(grant=>({tenantId:f.b.tenantId,appUserId:user.id,...grant})) as never);
 return {tenantId:f.b.tenantId,userId:user.id,...(personId?{personId}:{}),grants,roles:[...new Set(grants.map(grant=>grant.role))],entitlements:harnessSnapshot(f.b.tenantId)} as unknown as SessionContext;
}
const as=(ctx:SessionContext,cookies:Record<string,string>={})=>{state.session=ctx;state.cookies=cookies;};
const html=async(page:Promise<ReactNode>)=>renderToStaticMarkup(createElement(NextIntlClientProvider,{locale:'en',messages,timeZone:'Asia/Kuala_Lumpur'} as never,await resolveServerTree(await page)));
const words=(part:string)=>part.replace(/<[^>]+>/g,' ').replace(/&#x27;/g,"'").replace(/&amp;/g,'&').replace(/\s+/g,' ').trim();
const list=(search:Record<string,string>={})=>html(ListPage({searchParams:Promise.resolve(search)}));
const employeePage=(employmentId:string,search:Record<string,string>={})=>html(EmployeePage({params:Promise.resolve({employmentId}),searchParams:Promise.resolve(search)}));
const rowsOf=(page:string)=>sorted([...page.matchAll(/data-pay-row="([^"]+)"/g)].map(found=>found[1]));
const row=(page:string,employmentId:string)=>words((page.split('<tbody').find(part=>part.includes(`data-pay-row="${employmentId}"`))??'').split('</tbody>')[0].replace(/^[^>]*>/,''));
const offered=(page:string,name:string)=>sorted([...(new RegExp(`<select[^>]*name="${name}"[^>]*>([\\s\\S]*?)</select>`).exec(page)?.[1]??'').matchAll(/<option[^>]*value="([^"]+)"/g)].map(found=>found[1]));
const count=(page:string)=>words(/<span[^>]*data-ui-section-count[^>]*>([\s\S]*?)<\/span>/.exec(page)?.[1]??'');
const jobOf=(url:string)=>/job=([0-9a-f-]{36})$/.exec(url)?.[1]??'';
/** Prepares a file to its end, and gives the job as it ended. */
async function prepared(jobId:string){
 const read=async()=>(await owner.client<{state:string;error:string|null;companies:string[]}[]>`select state,error,company_ids::text[] as companies from bulk_job where id=${jobId}::uuid`)[0];
 for(let tick=0;tick<40&&!['completed','failed'].includes((await read()).state);tick++)await runBulkJobTick(owner.client,{handlers:[transactionExportJobHandler]});
 return read();
}
const download=(jobId:string)=>downloadWorkbook(new Request(`http://x/payroll/transaction-view/workbooks/${jobId}`),{params:Promise.resolve({id:jobId})});

describe('77cc26d7 · the companies of Attendance Payroll Results',()=>{
 /** The attendance cut-off day of each company, and its period for the payroll of May 2026 worked out by hand. */
 const CUT_OFF:Record<Key,{day:number;period:string;name:string}>={
  one:{day:16,period:'16-Apr-2026 to 15-May-2026',name:'Fictional Aina'},other:{day:21,period:'21-Apr-2026 to 20-May-2026',name:'Fictional Badrul'},
  parent:{day:11,period:'11-Apr-2026 to 10-May-2026',name:'Fictional Citra'},child:{day:26,period:'26-Apr-2026 to 25-May-2026',name:'Fictional Devi'},
 };
 const MONTH='2026-05',APRIL='2026-04-27',LATE='Late In: 10 minutes 10 minutes deducted';
 let late:Record<Key,string>;
 const employees=(keys:readonly Key[])=>sorted(keys.flatMap(key=>key==='other'?[late.other,hana]:[late[key]]));
 beforeAll(async()=>{
  await customer();
  const ruleId=await group(f,'Fictional group');await savedSetting(f,{ruleId,from:'2026-04-01',minutes:await minutesItem(f)});late={} as Record<Key,string>;
  for(const key of KEYS){
   await setPayrollConfig(f.ctx,{companyId:place[key].companyId,overtimeCutOffDay:CUT_OFF[key].day,attendanceCutOffDay:CUT_OFF[key].day,unpaidLeaveCutOffDay:CUT_OFF[key].day});
   late[key]=(await worker(f,{ruleId,name:CUT_OFF[key].name,...place[key]})).employmentId;await clocked(f,late[key],APRIL,'09:10','18:00');await clocked(f,late[key],may(28),'09:20','18:00');
  }
  await reportsToHana(late.other);
 },240_000);

 it.each(READERS)('$name: the same companies for the list, its filters, its count, one employee and one date',async({grants,hr})=>{
  const ctx=await signIn(grants),own=ids(hr),mine=employees(hr),all=ids(KEYS);as(ctx);
  const page=await list({month:MONTH});
  expect(offered(page,'company')).toEqual(sorted(own));expect(offered(page,'department')).toEqual(sorted(hr.map(key=>place[key].departmentId)));
  expect(rowsOf(page)).toEqual(mine);expect(count(page)).toBe(`(${mine.length})`);
  for(const key of KEYS){
   const mineToo=hr.includes(key),{companyId}=place[key],{period,name}=CUT_OFF[key];
   // By its address, and by the company chosen in the header: a company that is not theirs is left out, as any identifier that is not.
   for(const [search,cookies] of [[{month:MONTH,company:companyId},{}],[{month:MONTH},{company_scope:companyId}]] as [Record<string,string>,Record<string,string>][]){
    as(ctx,cookies);const shown=await list(search);as(ctx);
    expect(rowsOf(shown),key).toEqual(mineToo?employees([key]):mine);expect(count(shown),key).toBe(`(${mineToo?employees([key]).length:mine.length})`);
    if(mineToo){expect(row(shown,late[key]),key).toContain(LATE);expect(words(shown),key).toContain(`Overtime and attendance: ${period}`);expect(words(shown),key).toContain(`May 2026: ${period}`);}
    else expect(shown,key).not.toContain(name);
   }
   const one=()=>employeePage(late[key],{month:MONTH,company:companyId});
   if(mineToo){const shown=words(await one());expect(shown,key).toContain(name);expect(shown,key).toContain(period);expect(shown,key).toContain('Late In: 10 minutes');expect(shown,key).not.toContain('20 minutes');}
   else await expect(one(),key).rejects.toThrow('NEXT_NOT_FOUND');
   // The service itself, asked for every company of the customer.
   expect((await attendancePayEmployee(ctx,{employmentId:late[key],companyIds:all,payMonth:MONTH}))?.results.map(({companyId:at,periods,lines})=>({at,start:periods.attendance.start,lines:lines.filter(line=>line.category==='late_early').map(line=>[line.date,Number(line.quantity)])}))??null,key)
    .toEqual(mineToo?[{at:companyId,start:`2026-04-${CUT_OFF[key].day}`,lines:[[APRIL,10]]}]:null);
   const dated=await attendancePayForDates(ctx,{employmentId:late[key],companyIds:all,from:APRIL,to:APRIL});expect(dated.length>0,key).toBe(mineToo);
   expect(dated.filter(result=>result.lines.length).map(result=>[result.companyId,result.payMonth]),key).toEqual(mineToo?[[companyId,MONTH]]:[]);
  }
  const asked=await attendancePayListPage(ctx,{companyIds:all,payMonth:MONTH,page:parseKeysetPageQuery({})});expect(sorted(asked.rows.map(one=>one.employmentId))).toEqual(mine);expect(asked.total).toEqual({count:mine.length,capped:false});
  expect(sorted(asked.departments.map(one=>one.id))).toEqual(sorted(hr.map(key=>place[key].departmentId)));
  // Closing starts from the companies where the permission holds too: for an HR administrator at the start, each of them. The counts and the employees of a narrowed list follow.
  expect(sorted(asked.closing.companyIds)).toEqual(sorted(ids(hr)));
  const counted=await attendancePayCloseCounts(ctx,{companyIds:all,payMonth:MONTH});expect('counts' in counted&&Object.values(counted.counts).reduce((sum,count)=>sum+count,0)).toBe(mine.length);
  expect(await attendancePayListIds(ctx,{companyIds:all,payMonth:MONTH})).toEqual(mine);
 },240_000);

 it.each(READERS)('$name: the file, and closing attendance, take the same companies',async({grants,hr})=>{
  const ctx=await signIn(grants),own=sorted(ids(hr)),foreign=KEYS.filter(key=>!hr.includes(key));as(ctx);
  for(const key of KEYS){
   const form=new FormData();form.set('month',MONTH);form.set('company',place[key].companyId);const jobId=jobOf(await startAttendancePayExportAction(form)),waiting=await (await stillPreparing()).json(),job=await prepared(jobId);
   expect(job,key).toMatchObject({state:'completed',error:null});expect(sorted(job.companies),key).toEqual(hr.includes(key)?[place[key].companyId]:own);
   // It waits and is offered in the list of prepared files, also when its company is not one a role was given for by name (a child company).
   expect(waiting,key).toEqual({preparing:true});expect(await html(WorkbooksPage({searchParams:Promise.resolve({tab:'attendance',job:jobId})})),key).toContain(`href="/payroll/transaction-view/workbooks/${jobId}"`);
   const response=await download(jobId);expect(response.status,key).toBe(200);
   const book=XLSX.read(Buffer.from(await response.arrayBuffer()),{type:'buffer'}),rows=XLSX.utils.sheet_to_json<Record<string,unknown>>(book.Sheets['By date'],{raw:false,defval:null}).filter(one=>one['Payroll Category']==='Late In and Early Out');
   expect(rows.map(one=>[one.Employee,one.Result]).sort(),key).toEqual((hr.includes(key)?[key]:hr).map(one=>[CUT_OFF[one].name,'10']).sort());
  }
  // Without the page: a company that is not theirs makes no file, alone or beside one that is.
  for(const key of foreign)for(const companyIds of [[place[key].companyId],[place[key].companyId,own[0]]])
   await expect(enqueueTransactionExport(ctx,{kind:'attendance',filters:{companyIds,payMonth:MONTH,locale:'en'}}),key).rejects.toMatchObject({name:'BulkJobAuthorityLost'});

  // Closing attendance: the permission is given in these companies, a check asks for them and no other, and the page's states are of their employees.
  expect((await attendanceCloseAccess(ctx)).close).toEqual(own);
  for(const key of foreign)await expect(startAttendanceCloseCheck(ctx,{companyIds:[place[key].companyId,own[0]],from:may(4),to:may(8)}),key).rejects.toMatchObject({name:'AttendanceCloseRefused',reason:'permission'});
  const states=await attendanceCloseStates(ctx,{employmentIds:Object.values(late),from:may(4),to:may(8),companyIds:ids(KEYS)});expect(sorted([...states.keys()])).toEqual(sorted(hr.map(key=>late[key])));
 },240_000);

 it('a file asked for as HR Admin is not made, not listed and not given out, once they only run the payroll of that company; one of their own company is',async()=>{
  const ctx=await signIn([['hr_admin','one'],['hr_admin','other']]);as(ctx);const ask=(who:SessionContext,key:Key)=>enqueueTransactionExport(who,{kind:'attendance',filters:{companyIds:[place[key].companyId],payMonth:MONTH,locale:'en'}});
  const made=(await ask(ctx,'one')).row.id;expect(await prepared(made)).toMatchObject({state:'completed'});expect((await download(made)).status).toBe(200);
  const waiting=(await ask(ctx,'one')).row.id;expect(waiting).not.toBe(made);
  await owner.db.update(s.roleAssignment).set({role:'payroll_partner'}).where(and(eq(s.roleAssignment.appUserId,ctx.userId!),eq(s.roleAssignment.companyId,place.one.companyId)));
  expect(await prepared(waiting)).toMatchObject({state:'failed'});
  // The same person with the roles of now. Files asked for with roles that are gone are gone with them (the read rule of bulk_job).
  const now={...ctx,roles:['payroll_partner','hr_admin'],grants:[{role:'payroll_partner',companyId:place.one.companyId},{role:'hr_admin',companyId:place.other.companyId}]} as SessionContext;as(now);
  await expect(ask(now,'one')).rejects.toMatchObject({name:'BulkJobAuthorityLost'});const own=(await ask(now,'other')).row.id;expect(await prepared(own)).toMatchObject({state:'completed'});
  expect([(await download(made)).status,(await download(own)).status]).toEqual([404,200]);
  const files=await html(WorkbooksPage({searchParams:Promise.resolve({tab:'attendance'})}));expect([made,own].map(id=>files.includes(id))).toEqual([false,true]);
 },180_000);

 it('without a company where they are HR there is no page, as for a manager',async()=>{
  const form=new FormData();form.set('month',MONTH);
  // The second one: a session that still says HR Admin after the last company of that role is gone.
  for(const ctx of [await signIn([['payroll_partner','one'],['manager','other']]),{...await signIn([['manager','other']]),roles:['hr_admin','manager']} as SessionContext]){
   as(ctx);for(const open of [()=>list({month:MONTH}),()=>employeePage(late.one,{month:MONTH}),()=>startAttendancePayExportAction(form)])await expect(open()).rejects.toThrow('NEXT_REDIRECT /');
  }
 },120_000);
});

describe('77cc26d7 · the warning before a payroll is processed',()=>{
 const hrDay=createPinnedHrDay();
 it('names overtime only for companies where they are HR; for any other company the check could not be made',async()=>{
  hrDay.pin();try{
   await customer();await setModule(f.b.tenantId,'typed_pay_components',null);await setSetting(f.b.tenantId,'payroll.individual_txn_pay_enabled',false);f.ctx=await entitledCtx(f.b);const scope:FixtureScope={b:f.b,ctx:f.ctx,day:hrDay.day};
   // A date whose day of the month is the first company's cut-off day; the other three start one, two and three days earlier. So the date is in
   // the next month's payroll at every one of them, and by the calendar month it would be in its own.
   const date=[2,3,4,5,6,7,8,9].map(hrDay.day).find(one=>Number(one.slice(8))>=5&&Number(one.slice(8))<=28)!,calendar=date.slice(0,7),month=addMonths(calendar,1);
   for(const [at,key] of KEYS.entries())await setPayrollConfig(f.ctx,{companyId:place[key].companyId,overtimeCutOffDay:Number(date.slice(8))-at,attendanceCutOffDay:Number(date.slice(8))-at});
   const item=await pricedEarning(scope,{code:'OTN',name:'Fictional Normal Overtime',rule:{kind:'per_hour',rate:40}}),versionId=await hourPattern(scope,{name:'Fictional hours',itemId:item,companyIds:ids(KEYS)}),ruleId=await limitGroup(scope,{name:'Fictional group'});
   for(const key of ['other','parent','child'] as const)await insertRevision(scope,{ruleId,ordinal:1,effectiveFrom:hrDay.day(1),policy:settingPolicy(),companyId:place[key].companyId});
   const worked={} as Record<Key,string>;for(const key of KEYS){worked[key]=await limitWorker(scope,{ruleId,versionId,name:`Fictional ${key}`,...place[key]});await overtimeDay(scope,worked[key],date,60);}
   await reportsToHana(worked.other);

   for(const {name,grants,hr} of READERS){
    const ctx=await signIn(grants);as(ctx);const ask=async(keys:readonly Key[],payMonth=month)=>(await overtimeNotSent(ctx,{companyIds:ids(keys),payMonth}))?.map(({companyId,employees,days,href})=>({companyId,employees,days,linked:href!==null})).sort((a,b)=>a.companyId<b.companyId?-1:1)??null;
    const warned=(keys:readonly Key[])=>sorted(ids(keys)).map(companyId=>({companyId,employees:1,days:1,linked:true}));
    expect(await ask(hr),name).toEqual(warned(hr));expect(await ask(hr,calendar),name).toEqual([]);
    for(const key of KEYS)expect(await ask([key]),`${name}: ${key}`).toEqual(hr.includes(key)?warned([key]):null);
    expect(await ask(KEYS),name).toEqual(hr.length===KEYS.length?warned(KEYS):null);
    // The page the link opens holds the same employees.
    expect(rowsOf(await list({month,show:'unsent'})),name).toEqual(sorted(hr.map(key=>worked[key])));
   }
   // Asked by the screen of Payroll itself: a payroll partner is told that the check could not be made, and a manager may not ask.
   as(await signIn(READERS[1].grants));expect(await checkOvertimeNotSent({companyIds:ids(['other']),payPeriod:month})).toBeNull();expect(await checkOvertimeNotSent({companyIds:ids(['one','other']),payPeriod:month})).toBeNull();
   as(await signIn(READERS[0].grants));await expect(checkOvertimeNotSent({companyIds:ids(['other']),payPeriod:month})).rejects.toThrow();
  }finally{hrDay.release();}
 },300_000);
});
