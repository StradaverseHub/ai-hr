/** Board 9f7e15ef, stage 2 — what the Self Overtime form posts and what it is answered: `myRequestOvertime` with several
 * dates and `myWithdrawOvertimeApplication`, run as the page runs them, on a real database.
 *
 *  - the running form keeps its place: a refusal comes back as an answer with the range as it stands now, never as a redirect;
 *  - a page without JavaScript cannot send half a range: it is told so and nothing is saved;
 *  - an older open page and the phone keep the single request, which writes no application;
 *  - posted values are never trusted: the employee, the dates and the application id are all checked again;
 *  - both actions cost the same number of statements whatever the number of dates (ADR 0181 read budgets; the withdrawal is
 *    one transaction per date, each through the owner of a single withdrawal). */
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {adminCtx,closeAll,migrateTestDb,resetDb,setModule,type Base} from './harness';
import {seedAttendanceSubmissionBase} from './helpers/attendance-submission-fixture';
import {observeStatements} from './helpers/statement-observer';
import {actor,applications,applied,corrections,day,shifts,worker,type Actor} from './helpers/overtime-application-fixture';

const state=vi.hoisted(()=>({session:null as unknown}));
vi.mock('../lib/session',async original=>({...(await original<typeof import('../lib/session')>()),getSession:async()=>state.session}));
vi.mock('next/cache',()=>({revalidatePath:vi.fn(()=>undefined),revalidateTag:vi.fn(()=>undefined)}));
vi.mock('next/navigation',()=>({redirect:(path:string):never=>{throw new Error(`NEXT_REDIRECT:${path}`);},notFound:vi.fn(()=>undefined)}));
// The real English catalogue; onError throws, so a missing key or a broken placeholder fails instead of echoing a key.
vi.mock('next-intl/server',async()=>{
 const {createTranslator}=await import('next-intl'),{readFileSync}=await import('node:fs'),{fileURLToPath}=await import('node:url');
 const messages=JSON.parse(readFileSync(fileURLToPath(new URL('../messages/en.json',import.meta.url)),'utf8'));
 return{getLocale:async()=>'en',getTranslations:async(ns:string|{namespace?:string})=>createTranslator({locale:'en',messages,namespace:(typeof ns==='string'?ns:ns?.namespace) as never,onError:e=>{throw e;}})};
});
import {myRequestOvertime,myWithdrawOvertimeApplication} from '../app/me/actions';
import {ACTION_NAVIGATION_FIELD} from '../lib/action-navigation';
import {formatDmy} from '../lib/date-display';
import {assignShift} from '../core/roster';
import {overtimeApplicationPreview} from '../packs/attendance/service';

/** The withdrawal of three dates. Measured on CI (run 51370891817): 43 statements in 5 transactions, one of them for each date. */
const WITHDRAW_BUDGET={statements:46,transactions:5};
/** What one more date adds to a submission: its own row, its own route and their checks (the same run: 6). */
const SUBMIT_STATEMENTS_PER_DATE=6.5;

let b:Base,me:Actor,kit:Awaited<ReturnType<typeof shifts>>;
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{await resetDb();b=await seedAttendanceSubmissionBase();await setModule(b.tenantId,'attendance','active');kit=await shifts(b);me=await worker(b,'Fictional form user',kit.day.id);state.session=me.ctx;});

const post=(fields:Record<string,string>,file?:File)=>{const fd=new FormData();for(const [k,v] of Object.entries(fields))fd.set(k,v);if(file)fd.set('attachment',file);return fd;};
/** The fields of the running form for these dates. */
async function running(from:string,to:string,dates:readonly string[],over:Record<string,string>={}){
 const rows=await overtimeApplicationPreview(me.ctx,{employmentId:me.employmentId,onBehalf:false,from,to});
 return{[ACTION_NAVIGATION_FIELD]:'client',date:from,dateTo:to,plannedStart:'17:30',plannedEnd:'19:30',reason:'Fictional month end',
  dates:JSON.stringify(dates.map(date=>({date,start:'17:30',end:'19:30',seen:rows!.find(r=>r.date===date)!.seen}))),...over};
}
const redirectOf=async(work:()=>Promise<unknown>)=>{try{await work();}catch(error){const m=/^NEXT_REDIRECT:(.*)$/.exec((error as Error).message);if(m)return m[1];throw error;}throw new Error('No redirect');};
const said=(url:string,field:'toast'|'error')=>new URL(url,'https://example.invalid').searchParams.get(field);

describe('sending several dates',()=>{
 it('saves the ticked dates and goes back to Self Overtime, where the toast says how many were sent',async()=>{
  const result=await myRequestOvertime(post(await running(day(10),day(13),[day(10),day(12)]),new File([Buffer.from('%PDF-1.4 fictional')],'fictional.pdf',{type:'application/pdf'})));
  if(!result||!('navigate' in result))throw new Error('Expected a navigation');
  expect(result.refreshShellApprovals).toBe(true);
  expect(result.navigate).toMatch(/^\/attendance\/plan-ot\?/);
  expect(said(result.navigate,'toast')).toMatch(/\b2\b/);
  expect((await corrections(me.employmentId)).map(row=>row.attendanceDate)).toEqual([day(10),day(12)]);
  expect(await applications(me.employmentId)).toHaveLength(1);
 },60_000);

 it('a date that changed after the table was read: the answer carries the range as it stands now and nothing is saved',async()=>{
  const fields=await running(day(10),day(12),[day(10),day(11),day(12)]),late=await kit.make('LATE','10:30','19:30');
  await assignShift(adminCtx(b),{employmentId:me.employmentId,shiftDate:day(11),shiftId:late.id});
  const result=await myRequestOvertime(post(fields));
  if(!result||!('error' in result)||!('dates' in result)||!result.dates)throw new Error('Expected a refusal with the dates');
  expect(result.error).toContain(formatDmy(day(11)));expect(result.error).not.toContain(formatDmy(day(10)));
  expect(result.dates.changed).toEqual([day(11)]);
  expect(result.dates.rows.map(row=>[row.date,row.shiftStart])).toEqual([[day(10),'08:30'],[day(11),'10:30'],[day(12),'08:30']]);
  expect(await corrections(me.employmentId)).toEqual([]);expect(await applications(me.employmentId)).toEqual([]);
 },60_000);

 it('without JavaScript a range is refused in words and nothing is saved: its first date alone would look like all of it',async()=>{
  const url=await redirectOf(()=>myRequestOvertime(post({date:day(10),dateTo:day(12),plannedStart:'17:30',plannedEnd:'19:30',reason:'Fictional month end'})));
  expect(url).toMatch(new RegExp(`^/attendance/plan-ot/apply\\?date=${day(10)}&dateTo=${day(12)}&error=`));
  expect(said(url,'error')).toBeTruthy();
  expect(await corrections(me.employmentId)).toEqual([]);
 },60_000);

 it('an older open page posts one date without the table: the single request, with no application',async()=>{
  const url=await redirectOf(()=>myRequestOvertime(post({date:day(10),plannedStart:'17:30',plannedEnd:'19:30',otMinutes:'120',reason:'Fictional month end'})));
  expect(said(url,'toast')).toBe('Overtime plan submitted');
  expect((await corrections(me.employmentId)).map(row=>row.overtimeApplicationId)).toEqual([null]);
  expect(await applications(me.employmentId)).toEqual([]);
 },60_000);

 it('refuses a forged table, times that are missing, and another employee posted as the subject',async()=>{
  const other=await worker(b,'Fictional victim',kit.day.id),fields=await running(day(10),day(11),[day(10),day(11)]);
  const refusals=[{...fields,dates:'nonsense'},{...fields,dates:'[]'},{...fields,dateTo:day(40)},{...fields,dates:fields.dates.replaceAll(day(11),day(30))},
   {...fields,dates:fields.dates.replace('"end":"19:30"','"end":""')},{...fields,onBehalfOf:other.employmentId}];
  for(const bad of refusals){
   const result=await myRequestOvertime(post(bad));
   expect(result&&'error' in result&&result.error,JSON.stringify(bad).slice(0,200)).toBeTruthy();
  }
  expect(await corrections(me.employmentId)).toEqual([]);expect(await corrections(other.employmentId)).toEqual([]);
 },60_000);

 it('costs the same reads and checks for 2 and for 14 dates; only the rows of each date are more',async()=>{
  const send=async(first:number,count:number)=>{
   const dates=Array.from({length:count},(_,i)=>day(first+i)),fields=await running(dates[0],dates[count-1],dates);
   const seen=await observeStatements(()=>myRequestOvertime(post(fields)));
   if(!seen.result||!('navigate' in seen.result))throw new Error(`Refused: ${JSON.stringify(seen.result)}`);
   return seen;
  };
  await send(60,2);
  const two=await send(10,2),fourteen=await send(30,14),perDate=(fourteen.statements.length-two.statements.length)/12;
  console.info('OVERTIME_APPLICATION_SUBMIT_ACTION '+JSON.stringify({two:two.statements.length,fourteen:fourteen.statements.length,perDate,transactions:fourteen.transactions,ms:Math.round(fourteen.ms)}));
  expect(fourteen.transactions).toBe(two.transactions);
  expect(perDate).toBeLessThanOrEqual(SUBMIT_STATEMENTS_PER_DATE);
 },90_000);
});

describe('withdrawing the application',()=>{
 it('withdraws the dates that still can be and says so; a second try says that nothing is left',async()=>{
  const {applicationId}=await applied(me,day(10),day(12),[day(10),day(11),day(12)]);
  const seen=await observeStatements(()=>myWithdrawOvertimeApplication(post({applicationId,returnQuery:'view=applications'})));
  console.info('OVERTIME_APPLICATION_WITHDRAW '+JSON.stringify({statements:seen.statements.length,transactions:seen.transactions,ms:Math.round(seen.ms)}));
  expect(seen.result.refreshShellApprovals).toBe(true);
  expect(said(seen.result.navigate,'toast')).toMatch(/\b3\b/);
  expect(seen.statements.length).toBeLessThanOrEqual(WITHDRAW_BUDGET.statements);
  expect(seen.transactions).toBeLessThanOrEqual(WITHDRAW_BUDGET.transactions);
  expect((await corrections(me.employmentId)).map(row=>row.status)).toEqual(['cancelled','cancelled','cancelled']);
  expect(said((await myWithdrawOvertimeApplication(post({applicationId}))).navigate,'error')).toBeTruthy();
 },60_000);
 it('refuses another person\'s application and a posted value that is not one, and stays inside the application',async()=>{
  const {applicationId}=await applied(me,day(10),day(11),[day(10),day(11)]);
  state.session=(await actor(b,'Fictional outsider')).ctx;
  for(const fields of [{applicationId},{applicationId:'x'},{},{applicationId,returnQuery:'//example.invalid/?view=applications'}] as Record<string,string>[]){
   const result=await myWithdrawOvertimeApplication(post(fields));
   expect(result.navigate).toMatch(/^\/attendance\/plan-ot\?/);expect(result.navigate).not.toContain('example.invalid');
   expect(said(result.navigate,'error')).toBeTruthy();
  }
  expect((await corrections(me.employmentId)).map(row=>row.status)).toEqual(['pending','pending']);
 },60_000);
});
