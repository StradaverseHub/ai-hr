/** Board 77cc26d7, step 2 — Close Attendance and Unlock Attendance as the browser calls them, on a real database with the real worker and real
 * rights: the actions and the reads of the windows.
 *
 *  - HR starts a check from the filters or from ticked employees, sees who is ready and what keeps the others open, accepts a missing clock-out
 *    with a remark, closes, and reads what was done; a check or a closing is readable only for the person who started it;
 *  - the buttons and boxes are there for who may act: an HR administrator closes, a Super Admin also unlocks, a manager reaches nothing;
 *  - unlocking needs its own permission and a reason; a closed payroll refuses it with the dates; the history of the date tells all of it;
 *  - the bell stays silent for who watched to the end, and otherwise leads to the very job;
 *  - read budgets (ADR 0181), printed as ATTENDANCE_CLOSE_BUDGET.
 * MAY 2026, as in the other tests of this item: over on every day a test can run. All names are invented. */
import {createElement,type ReactNode} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {NextIntlClientProvider} from 'next-intl';
import {and,eq} from 'drizzle-orm';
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

import messages from '../messages/en.json';
import type {SessionContext} from '../db/client';
import * as s from '../db/schema';
import EmployeePage from '../app/attendance/payroll-results/[employmentId]/page';
import ListPage from '../app/attendance/payroll-results/page';
import {GET as readCheck} from '../app/attendance/payroll-results/checks/[jobId]/route';
import {closeAttendanceAction,startAttendanceCheckAction,stopAttendanceCloseAction,unlockAttendanceAction,type CloseAnswer} from '../app/attendance/payroll-results/close-actions';
import {GET as readClose} from '../app/attendance/payroll-results/closes/[jobId]/route';
import {GET as readHistory} from '../app/attendance/payroll-results/history/route';
import type {CloseHistoryEntry} from '../lib/attendance-close';
import {closeBatch} from '../packs/payroll/service';
import {closeAll,migrateTestDb,owner} from './harness';
import {closeNow,jobToEnd,personWith,statesOf,tickOnce} from './helpers/attendance-close-fixture';
import {clocked,daysItem,deductionBase,group,may,minutesItem,present,processed,savedSetting,secondCompany,worker,type Deductions} from './helpers/attendance-deduction-fixture';
import {resolveServerTree} from './helpers/server-tree';
import {observeStatements} from './helpers/statement-observer';

/** Recorded budgets (transactions, statements); they only go down (ADR 0181). */
const BUDGET:Record<string,{transactions:number;statements:number}>={
 'start a check':{transactions:3,statements:9},'start a check, one department':{transactions:4,statements:13},'close':{transactions:1,statements:6},'stop':{transactions:1,statements:3},'unlock':{transactions:1,statements:11},
 'progress of a check':{transactions:1,statements:4},'named employees':{transactions:1,statements:4},'progress of a closing':{transactions:1,statements:3},'history':{transactions:1,statements:4}};
const MAY={from:may(1),to:may(31)},SEARCH={month:'2026-05'};
let f:Deductions,ruleId:string,second:{companyId:string;departmentId:string},hr:SessionContext,top:SessionContext;
const id:Record<'aina'|'badrul'|'citra'|'devi',string>={} as never;

const as=(ctx:SessionContext)=>{state.session=ctx;state.cookies={};};
const draw=(node:ReactNode)=>renderToStaticMarkup(createElement(NextIntlClientProvider,{locale:'en',messages,timeZone:'Asia/Kuala_Lumpur'} as never,node));
const list=async(search:Record<string,string>={})=>draw(await resolveServerTree(await ListPage({searchParams:Promise.resolve({...SEARCH,...search})})));
type Reply={status:number;body:{job:{state:string;counters:Record<string,number>;result:unknown};range:{from:string;to:string}|null;rows?:{employmentId:string;openItems:unknown[]}[];next?:unknown;checkId?:string|null;names?:unknown[];behind?:boolean;entries?:CloseHistoryEntry[];error?:string}};
const replied=async(response:Response):Promise<Reply>=>({status:response.status,body:await response.json()}) as Reply;
const check=async(jobId:string,search:Record<string,string>={})=>replied(await readCheck(new Request(`http://x/attendance/payroll-results/checks/${jobId}?${new URLSearchParams(search)}`),{params:Promise.resolve({jobId})}));
const closing=async(jobId:string)=>replied(await readClose(new Request(`http://x/attendance/payroll-results/closes/${jobId}`),{params:Promise.resolve({jobId})}));
const history=async(employee:string,date:string)=>replied(await readHistory(new Request(`http://x/attendance/payroll-results/history?${new URLSearchParams({employee,date})}`)));
const ask=(over:Partial<Parameters<typeof startAttendanceCheckAction>[0]>={})=>startAttendanceCheckAction({search:SEARCH,...MAY,employmentIds:null,operationKey:crypto.randomUUID(),...over});
const done=<T extends object>(answer:CloseAnswer<T>):T=>{if(!answer.ok)throw Error(`refused: ${answer.code} ${answer.error??''}`);return answer;};
const unlock=(employmentIds:string[],over:Partial<Parameters<typeof unlockAttendanceAction>[0]>={})=>unlockAttendanceAction({employmentIds,...MAY,reason:'Fictional correction',...over});
const refused=(code:string,dates:string[]=[])=>({ok:false,code,dates});
/** Two employees of the first company: one with nothing open, and one who forgot to clock out on 7 May. */
async function pair(name:string):Promise<[string,string]>{
 const ids:string[]=[];
 for(const forgot of [false,true]){const one=(await worker(f,{ruleId,name:`${name} ${forgot?'forgot':'ready'}`})).employmentId;if(forgot)await clocked(f,one,may(7),'09:00');await present(f,one,{except:forgot?[may(7)]:[]});ids.push(one);}
 return [ids[0],ids[1]];
}
/** How many dates of one employee are in each state. */
const stateOf=async(employmentId:string)=>Object.fromEntries((await owner.client<{state:string;n:number}[]>`select state,count(*)::int as n from attendance_close where employment_id=${employmentId}::uuid group by state`).map(row=>[row.state,row.n]));
async function measured<T>(read:string,work:()=>Promise<T>):Promise<T>{
 const seen=await observeStatements(work);console.log('ATTENDANCE_CLOSE_BUDGET '+JSON.stringify({read,transactions:seen.transactions,statements:seen.statements.length}));
 expect(seen.transactions,read).toBeLessThanOrEqual(BUDGET[read].transactions);expect(seen.statements.length,read).toBeLessThanOrEqual(BUDGET[read].statements);return seen.result;
}

/** Aina has nothing open. Badrul forgot to clock out on 7 May. Citra asked for overtime on 6 May. Devi works at the second company. */
beforeAll(async()=>{
 await migrateTestDb();f=await deductionBase();second=await secondCompany(f);
 ruleId=await group(f,'Fictional window');await savedSetting(f,{ruleId,from:may(1),minutes:await minutesItem(f),absent:await daysItem(f)});
 for(const key of ['aina','badrul','citra','devi'] as const){
  id[key]=(await worker(f,{ruleId,name:`Fictional ${key[0].toUpperCase()}${key.slice(1)}`,...(key==='devi'?second:{})})).employmentId;
  if(key==='aina')await clocked(f,id[key],may(4),'09:10','18:00');if(key==='badrul')await clocked(f,id[key],may(7),'09:00');await present(f,id[key],{except:key==='aina'?[may(4)]:key==='badrul'?[may(7)]:[]});
 }
 await owner.client.begin(async tx=>{
  await tx`set local session_replication_role = replica`;
  await tx`insert into attendance_correction(tenant_id,employment_id,attendance_date,requested_ot_minutes,reason,status) values(${f.b.tenantId}::uuid,${id.citra}::uuid,${may(6)}::date,40,'Fictional overtime','pending')`;
 });
 hr=await personWith(f,'hr_admin',[f.b.companyId]);top=await personWith(f,'super_admin');
},240_000);
afterAll(closeAll);

describe('77cc26d7 · Close Attendance as the browser calls it',()=>{
 it('the buttons and boxes are there for who may close and for who may unlock',async()=>{
  const shown=(page:string)=>({close:/<button[^>]*aria-haspopup="dialog"[^>]*>Close Attendance</.test(page),unlock:/<button[^>]*aria-haspopup="dialog"[^>]*>Unlock Attendance</.test(page),boxes:(page.match(/type="checkbox"/g)??[]).length,hint:/data-close-ticks[^>]*><div[^>]*><p[^>]*>([^<]*)/.exec(page)?.[1]??null});
  // An HR administrator may close and not unlock: no Unlock button. One box for everybody on the page and one for each employee.
  as(hr);const mine=await list();expect(shown(mine)).toEqual({close:true,unlock:false,boxes:4,hint:'Tick employees to close attendance only for them.'});
  expect(mine).toContain('The Excel file holds only the employees who match the filters above, on all pages of this list.');
  as(top);expect(shown(await list())).toEqual({close:true,unlock:true,boxes:5,hint:'Tick employees to close or unlock attendance only for them.'});
  // A list without employees has nothing to close.
  as(hr);expect(shown(await list({q:'Nobody'}))).toEqual({close:false,unlock:false,boxes:0,hint:null});
  for(const role of ['manager','employee','payroll_partner'] as const){as(await personWith(f,role,[f.b.companyId]));await expect(ask(),role).rejects.toThrow('NEXT_REDIRECT /');await expect(unlock([id.aina]),role).rejects.toThrow('NEXT_REDIRECT /');await expect(history(id.aina,may(4)),role).rejects.toThrow('NEXT_REDIRECT /');}
  expect(await owner.db.select().from(s.bulkJob)).toEqual([]);
 },240_000);

 it('the check, its employees, a missing clock-out accepted with a remark, the closing and its result',async()=>{
  as(hr);const first=crypto.randomUUID(),{jobId}=done(await measured('start a check',()=>ask({operationKey:first})));
  // Asked again because the answer got lost: the same key is the same check. Another one has to wait for it.
  expect(done(await ask({operationKey:first})).jobId).toBe(jobId);expect(await ask()).toEqual(refused('running'));
  expect(await measured('progress of a check',()=>check(jobId))).toMatchObject({status:200,body:{job:{state:'queued'},range:null,rows:[]}});
  expect(await jobToEnd(jobId)).toMatchObject({state:'completed'});
  // Devi's company is not this person's, so the check does not name or count her.
  expect((await check(jobId)).body).toMatchObject({job:{state:'completed',counters:{employees:3,ready:1,missingClock:1,open:1,waiting:1,closed:0}},range:MAY});
  const people=async(one:string)=>(await check(jobId,{group:one})).body.rows!.map(row=>[row.employmentId,row.openItems]);
  expect(await measured('named employees',()=>people('waiting'))).toEqual([[id.citra,[{kind:'request_waiting',date:may(6),overtime:true}]]]);
  expect(await people('clock')).toEqual([[id.badrul,[{kind:'missing_clock',date:may(7),side:'out'}]]]);expect(await people('other')).toEqual([]);expect((await people('ready')).map(row=>row[0])).toEqual([id.aina]);

  const accept=[{employmentId:id.badrul,date:may(7),remark:'Fictional: the gate was open'}],operationKey=crypto.randomUUID();
  expect(await closeAttendanceAction({checkId:jobId,accept:[{...accept[0],remark:' '}],operationKey:crypto.randomUUID()})).toEqual(refused('reason'));
  const close=done(await measured('close',()=>closeAttendanceAction({checkId:jobId,accept,operationKey})));expect(done(await closeAttendanceAction({checkId:jobId,accept,operationKey})).jobId).toBe(close.jobId);
  expect(await jobToEnd(close.jobId)).toMatchObject({state:'completed'});
  expect(await measured('progress of a closing',()=>closing(close.jobId))).toMatchObject({status:200,body:{job:{state:'completed',result:{employees:2,days:62,open:1,changed:[],failed:0}},range:MAY,checkId:jobId,names:[]}});
  expect(await statesOf(f.b.tenantId)).toEqual({closed:62});

  // Only the person who started them reads or stops them, also not a Super Admin.
  for(const other of [top,await personWith(f,'hr_admin',[f.b.companyId])]){
   as(other);for(const read of [check(jobId),check(jobId,{group:'ready'}),closing(close.jobId)])expect(await read).toEqual({status:404,body:{error:'unavailable'}});
   expect(await closeAttendanceAction({checkId:jobId,accept:[],operationKey:crypto.randomUUID()})).toEqual(refused('check_expired'));expect(await stopAttendanceCloseAction(close.jobId)).toMatchObject({ok:false});
  }
  as(hr);expect(await check('no-such-job')).toEqual({status:404,body:{error:'unavailable'}});expect(await closing(jobId)).toEqual({status:404,body:{error:'unavailable'}});
 },240_000);

 it('ticked employees and filters decide who is checked; a check can be stopped',async()=>{
  const checked=async(over:Parameters<typeof ask>[0])=>{const {jobId}=done(await ask(over)),end=await jobToEnd(jobId);return {jobId,employees:end.counters.employees,closed:end.counters.closed};};
  as(hr);expect(await checked({employmentIds:[id.citra,id.devi]})).toMatchObject({employees:1,closed:0});expect(await checked({search:{...SEARCH,q:'Fictional A'}})).toMatchObject({employees:1,closed:1});
  // The status filter: who is closed now, and so has nothing left to close.
  expect(await checked({search:{...SEARCH,status:'closed'}})).toMatchObject({employees:2,closed:2});
  as(top);const only=await measured('start a check, one department',()=>ask({search:{...SEARCH,department:second.departmentId}}));
  expect((await jobToEnd(done(only).jobId)).counters).toMatchObject({employees:1,ready:1});
  expect(await ask({from:may(1),to:'2026-06-30'})).toEqual(refused('range'));
  as(hr);const {jobId}=done(await ask());expect(await measured('stop',()=>stopAttendanceCloseAction(jobId))).toEqual({ok:true});
  expect(await jobToEnd(jobId)).toMatchObject({state:'cancelled'});expect((await check(jobId)).body.job.state).toBe('cancelled');
  expect(await closeAttendanceAction({checkId:jobId,accept:[],operationKey:crypto.randomUUID()})).toEqual(refused('check_unfinished'));
  // A company that is not theirs is refused, and is not taken as "all my companies" as the page does.
  expect(await ask({search:{...SEARCH,company:second.companyId}})).toEqual(refused('permission'));
 },240_000);

 it('unlocking: its own permission, a reason, and the history of the date',async()=>{
  as(hr);expect(await unlock([id.aina])).toEqual(refused('permission'));
  as(top);expect(await unlock([id.aina],{reason:'  '})).toEqual(refused('reason'));expect(await unlock([])).toEqual(refused('selection'));expect(await unlock([id.devi])).toEqual(refused('nothing'));
  expect(await measured('unlock',()=>unlock([id.aina,id.devi],{from:may(4),to:may(5)}))).toEqual({ok:true,employees:1,days:2,allowances:0,nothingToUnlock:1});
  // The date is corrected and closed again: the history says who did what and what is different.
  await owner.db.update(s.attendance).set({lateMinutes:25}).where(and(eq(s.attendance.employmentId,id.aina),eq(s.attendance.attendanceDate,may(4))));
  await closeNow(hr,{companyIds:[f.b.companyId],employmentIds:[id.aina],...MAY});
  as(hr);const read=await measured('history',()=>history(id.aina,may(4)));expect(read.status).toBe(200);
  expect(read.body.entries!.map(one=>[one.kind,one.revision])).toEqual([['closed',1],['unlocked',1],['closed',2]]);
  expect(read.body.entries).toMatchObject([{changes:null},{reason:'Fictional correction'},{changes:expect.arrayContaining([{kind:'late_in',from:10,to:25}])}]);
  expect((await history(id.badrul,may(7))).body.entries).toMatchObject([{kind:'closed',missingClock:'out',remark:'Fictional: the gate was open'}]);
  // A date that was never closed, and one of a company that is not theirs.
  expect((await history(id.citra,may(4))).body.entries).toEqual([]);expect((await history(id.devi,may(4))).body.entries).toEqual([]);expect(await history('x',may(4))).toEqual({status:404,body:{error:'unavailable'}});
  // The employee page offers Unlock Attendance only where the reader may unlock.
  const page=async()=>draw(await resolveServerTree(await EmployeePage({params:Promise.resolve({employmentId:id.aina}),searchParams:Promise.resolve(SEARCH)})));
  expect(await page()).not.toContain('Unlock Attendance');as(top);expect(await page()).toMatch(/<button[^>]*aria-haspopup="dialog"[^>]*>Unlock Attendance</);
 },240_000);

 it('the rest after a stop, from the bell: without the remark nobody with a missing clocking is closed, and who was closed until then is told apart',async()=>{
  const [ready,forgot]=await pair('Fictional stopped');as(hr);const checkId=done(await ask({employmentIds:[ready,forgot]})).jobId;await jobToEnd(checkId);
  const accept=[{employmentId:forgot,date:may(7),remark:'Fictional: the gate was open'}],first=done(await closeAttendanceAction({checkId,accept,operationKey:crypto.randomUUID()})).jobId;
  for(let tick=0;tick<50&&!(await stateOf(forgot)).closing;tick++)await tickOnce();expect(await stateOf(forgot)).toEqual({closing:31});
  expect(await stopAttendanceCloseAction(first)).toEqual({ok:true});expect(await jobToEnd(first)).toMatchObject({state:'cancelled'});expect(await stateOf(forgot)).toEqual({open:31});
  // The window of the bell knows the check, and no remark.
  const from=(await closing(first)).body.checkId!;expect(from).toBe(checkId);const rest=done(await closeAttendanceAction({checkId:from,accept:[],operationKey:crypto.randomUUID()})).jobId;
  expect(await jobToEnd(rest)).toMatchObject({state:'completed',result:{employees:1,already:0,days:31,open:1,changed:[],failed:0}});expect([await stateOf(ready),await stateOf(forgot)]).toEqual([{closed:31},{open:31}]);
  // With the remark the same person is closed: a new check, because the old one is used up for whoever it closed.
  const again=done(await ask({employmentIds:[ready,forgot]})).jobId;await jobToEnd(again);expect((await check(again)).body.job.counters).toMatchObject({employees:2,closed:1,missingClock:1});
  expect(await jobToEnd(done(await closeAttendanceAction({checkId:again,accept,operationKey:crypto.randomUUID()})).jobId)).toMatchObject({result:{employees:1,already:0,open:0}});expect(await stateOf(forgot)).toEqual({closed:31});
 },240_000);

 it('two HR administrators with some of the same employees: the second waits, and who the first closed is closed already, not an error',async()=>{
  const [ready,forgot]=await pair('Fictional shared'),[own]=await pair('Fictional own'),other=await personWith(f,'hr_admin',[f.b.companyId]);
  const checked=async(who:SessionContext,employmentIds:string[])=>{as(who);const {jobId}=done(await ask({employmentIds}));expect(await jobToEnd(jobId)).toMatchObject({state:'completed'});return jobId;};
  const one=await checked(hr,[ready,forgot]),two=await checked(other,[ready,forgot,own]),close=async(who:SessionContext,checkId:string,accept:Parameters<typeof closeAttendanceAction>[0]['accept'])=>{as(who);return done(await closeAttendanceAction({checkId,accept,operationKey:crypto.randomUUID()})).jobId;};
  const first=await close(hr,one,[{employmentId:forgot,date:may(7),remark:'Fictional: the gate was open'}]),second=await close(other,two,[]);
  as(hr);expect((await closing(first)).body).toMatchObject({job:{state:'queued'},behind:false});as(other);expect((await closing(second)).body).toMatchObject({job:{state:'queued'},behind:true});
  let waited=true;expect(await jobToEnd(first,async()=>{const [row]=await owner.client<{state:string}[]>`select state from bulk_job where id=${second}::uuid`,[mine]=await owner.client<{state:string}[]>`select state from bulk_job where id=${first}::uuid`;if(mine.state!=='completed'&&row.state!=='queued')waited=false;})).toMatchObject({state:'completed',result:{employees:2,already:0,days:62,open:0}});expect(waited).toBe(true);
  // The second did not accept the missing clock-out. It does not matter any more: the first did, and that remark stands.
  expect(await jobToEnd(second)).toMatchObject({state:'completed',codes:[],result:{employees:1,already:2,days:31,open:0,changed:[],failed:0}});
  for(const employee of [ready,forgot,own])expect(await stateOf(employee)).toEqual({closed:31});
  as(hr);expect((await history(forgot,may(7))).body.entries).toMatchObject([{kind:'closed',revision:1,missingClock:'out',remark:'Fictional: the gate was open'}]);
 },240_000);

 it('a closed payroll keeps the dates closed, and the answer names them',async()=>{
  await closeBatch(f.ctx,{batchId:await processed(f)});as(top);
  const answer=await unlock([id.aina],{from:may(4),to:may(5)});expect(answer).toEqual(refused('payroll_closed',[may(4),may(5)]));
  expect((await history(id.aina,may(4))).body.entries).toHaveLength(3);
 },240_000);

 it('the bell tells who left that it is finished and leads to the job; who watched to the end hears nothing',async()=>{
  const notices=async(jobId:string)=>(await owner.client<{kind:string;outcome:string}[]>`select payload->>'kind' as kind,payload->>'outcome' as outcome from domain_event where event_type='bulk-job.finished' and aggregate_id=${jobId}::uuid`).map(row=>({...row}));
  as(hr);const left=done(await ask()).jobId;await jobToEnd(left);expect(await notices(left)).toEqual([{kind:'attendance_close_check',outcome:'completed'}]);
  const watched=done(await ask()).jobId;await check(watched);await jobToEnd(watched,async()=>{await check(watched);});expect(await notices(watched)).toEqual([]);
 },240_000);
});
