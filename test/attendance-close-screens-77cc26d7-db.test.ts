/** Board 77cc26d7, step 2 — the closing status on the screens, on a real database, with the real check, close and unlock and real rights.
 *
 *  - Attendance Payroll Results says for each employee whether the month is Open, Pending Closing, Closed or Unlocked, and what waits; the
 *    filter on a status shows exactly those employees, and the four numbers below the filters count the same ones;
 *  - one employee has the same status for the month and for each date; a date without a result is listed when it needs somebody;
 *  - the employee's Attendance screen says the same about the date;
 *  - who sees it: HR of one company only that company, HR of a parent company also its subsidiary, a manager nothing;
 *  - read budgets (ADR 0181), printed as ATTENDANCE_CLOSE_BUDGET.
 * MAY 2026, as in the other tests of this item: over on every day a test can run. All names are invented. */
import {createElement,type ReactNode} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {NextIntlClientProvider} from 'next-intl';
import {eq} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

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

import messages from '../messages/en.json';
import type {SessionContext} from '../db/client';
import * as s from '../db/schema';
import IndividualDayPage from '../app/attendance/individual/[date]/page';
import EmployeePage from '../app/attendance/payroll-results/[employmentId]/page';
import ListPage from '../app/attendance/payroll-results/page';
import {GET as readStatuses} from '../app/attendance/payroll-results/statuses/route';
import {formatDmy} from '../lib/date-display';
import {todayInKualaLumpur} from '../lib/hr-date';
import {unlockAttendance} from '../packs/attendance/service';
import {closeAll,migrateTestDb,owner} from './harness';
import {closeNow,personWith} from './helpers/attendance-close-fixture';
import {clocked,daysItem,deductionBase,group,may,minutesItem,present,savedSetting,secondCompany,worker,type Deductions} from './helpers/attendance-deduction-fixture';
import {resolveServerTree} from './helpers/server-tree';
import {observeStatements} from './helpers/statement-observer';

/** Recorded budgets (transactions, statements), as measured; they only go down (ADR 0181). */
const BUDGET={statuses:{transactions:2,statements:15}};
const MAY={from:may(1),to:may(31)},NOBODY={open:0,pending:0,closed:0,unlocked:0};
let f:Deductions,parent:{companyId:string;departmentId:string},child:typeof parent;
const id:Record<'aina'|'badrul'|'citra'|'devi'|'edwin',string>={} as never;

const as=(ctx:SessionContext)=>{state.session=ctx;state.cookies={};};
const draw=(node:ReactNode)=>renderToStaticMarkup(createElement(NextIntlClientProvider,{locale:'en',messages,timeZone:'Asia/Kuala_Lumpur'} as never,node));
const html=async(page:Promise<ReactNode>)=>draw(await resolveServerTree(await page));
const words=(part:string)=>part.replace(/<[^>]+>/g,' ').replace(/&#x27;/g,"'").replace(/&amp;/g,'&').replace(/\s+/g,' ').trim();
const list=(search:Record<string,string>={})=>html(ListPage({searchParams:Promise.resolve({month:'2026-05',...search})}));
const employeePage=(employmentId:string)=>html(EmployeePage({params:Promise.resolve({employmentId}),searchParams:Promise.resolve({month:'2026-05'})}));
/** Each employee of the page with the words of their status. */
const statuses=(page:string)=>Object.fromEntries(page.split('<tbody').slice(1).flatMap(part=>{const who=/data-pay-row="([^"]+)"/.exec(part)?.[1],cell=/<td[^>]*data-pay-status[^>]*>([\s\S]*?)<\/td>/.exec(part)?.[1];return who&&cell?[[who,words(cell)]]:[];}));
/** The last cell of the line of a date: its status; null when the date is not listed. */
const dateStatus=(page:string,date:string)=>{const part=page.split('<tr').find(one=>one.includes(`data-pay-date="${date}"`));return part?words([...part.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].at(-1)![1]):null;};
const counted=async(search:Record<string,string>={})=>(await (await readStatuses(new Request(`http://x/attendance/payroll-results/statuses?${new URLSearchParams({month:'2026-05',...search})}`))).json()) as unknown;

/** Five employees at three companies. Aina is closed. Badrul forgot to clock out on 7 May. Citra was closed, and one date of hers was opened
 * again. Devi and Edwin have nothing closed and nothing that waits. */
beforeAll(async()=>{
 await migrateTestDb();f=await deductionBase();parent=await secondCompany(f,'Fictional Parent Company');child=await secondCompany(f,'Fictional Child Company');
 await owner.db.update(s.company).set({parentCompanyId:parent.companyId}).where(eq(s.company.id,child.companyId));
 const ruleId=await group(f,'Fictional both');await savedSetting(f,{ruleId,from:may(1),minutes:await minutesItem(f),absent:await daysItem(f)});
 for(const [key,at] of [['aina',null],['badrul',null],['citra',null],['devi',parent],['edwin',child]] as const){
  id[key]=(await worker(f,{ruleId,name:`Fictional ${key[0].toUpperCase()}${key.slice(1)}`,...(at??{})})).employmentId;
  const late=key==='aina'?[may(4)]:key==='badrul'?[may(7)]:[];
  if(key==='aina')await clocked(f,id[key],may(4),'09:10','18:00');if(key==='badrul')await clocked(f,id[key],may(7),'09:00');await present(f,id[key],{except:late});
 }
 expect(await closeNow(f.ctx,{companyIds:[f.b.companyId],employmentIds:[id.aina,id.citra],...MAY})).toMatchObject({employees:2,days:62,open:0});
 // Whoever may close may not unlock for that reason: it takes a Super Admin.
 const unlock={employmentIds:[id.citra],from:may(5),to:may(5),reason:'Fictional correction'};
 await expect(unlockAttendance(f.ctx,unlock)).rejects.toMatchObject({name:'AttendanceCloseRefused',reason:'permission'});
 expect(await unlockAttendance(await personWith(f,'super_admin'),unlock)).toMatchObject({employees:1,days:1});
},240_000);
afterAll(closeAll);

const TODAY=formatDmy(todayInKualaLumpur());
describe('77cc26d7 · the closing status on the screens',()=>{
 it('the list says it for each employee, the filter shows exactly those, and the numbers count the same',async()=>{
  as(await personWith(f,'hr_admin',[f.b.companyId]));
  const shown={[id.aina]:`Closed ${TODAY}`,[id.badrul]:'Pending Closing 1 date without a clock in or clock out',[id.citra]:'Unlocked 1 date 30 of 31 dates closed'};
  const page=await list();expect(statuses(page)).toEqual(shown);
  expect(await counted()).toEqual({counts:{open:0,pending:1,closed:1,unlocked:1}});
  for(const [status,who] of [['open',[]],['pending',[id.badrul]],['closed',[id.aina]],['unlocked',[id.citra]]] as const){
   const only=await list({status});expect(Object.keys(statuses(only)),status).toEqual(who);
   expect(only,status).toMatch(new RegExp(`<option value="${status}" selected="">`));expect(/data-pay-empty="none"[^>]*>([^<]*)/.exec(only)?.[1]??null).toBe(who.length?null:'No employee matches these filters.');
  }
  // The boxes of the numbers lead to the same filters, and the chosen one leads back. The numbers ask for the same employees, without the status.
  const chosen=(await list({status:'closed',q:'Fictional'})).replaceAll('&amp;','&');expect(chosen).toContain('href="/attendance/payroll-results?month=2026-05&q=Fictional&status=unlocked"');expect(chosen).toContain('href="/attendance/payroll-results?month=2026-05&q=Fictional"');
  expect(await counted({q:'Fictional A',status:'pending'})).toEqual({counts:{...NOBODY,closed:1}});
  // A part of the month has the status of that part.
  expect(statuses(await list({from:may(5),to:may(5)}))).toMatchObject({[id.aina]:`Closed ${TODAY}`,[id.badrul]:'Open',[id.citra]:'Unlocked 1 date'});
 },240_000);

 it('one employee: the month and each date, also a date that gives Payroll nothing but needs somebody',async()=>{
  as(await personWith(f,'hr_admin',[f.b.companyId]));
  const month=(page:string)=>words(/<div[^>]*data-pay-status[^>]*>([\s\S]*?)<\/dd>/.exec(page)?.[1]??'');
  const aina=await employeePage(id.aina);expect(month(aina)).toBe(`Attendance Status Closed ${TODAY}`);expect(dateStatus(aina,may(4))).toBe(`Closed ${TODAY}`);expect(dateStatus(aina,may(5))).toBeNull();
  const badrul=await employeePage(id.badrul);expect(month(badrul)).toContain('Pending Closing');expect(dateStatus(badrul,may(7))).toBe('Pending Closing Clock in or clock out is missing');
  state.panels.clear();const citra=await employeePage(id.citra);expect(month(citra)).toBe('Attendance Status Unlocked 1 date 30 of 31 dates closed');expect(dateStatus(citra,may(5))).toBe('Unlocked');
  // The opened date: the clock times, the status, and that there is nothing for Payroll.
  const opened=words(draw(state.panels.get(formatDmy(may(5))) as ReactNode));expect(opened).toContain('Clock in and out No clock times Attendance Status Unlocked Approved overtime -');expect(opened).toContain('There is no result for Payroll on this date.');
  // The employee's Attendance screen says the same about each of them.
  const day=async(employmentId:string,date:string)=>{const page=await html(IndividualDayPage({params:Promise.resolve({date}),searchParams:Promise.resolve({emp:employmentId})}));return words(page.slice(page.indexOf('data-day-section="payroll-results"')).replace(/^[^>]*>/,''));};
  expect(await day(id.aina,may(4))).toMatch(new RegExp(`^Payroll results Attendance Status Closed ${TODAY} `));expect(await day(id.badrul,may(7))).toMatch(/^Payroll results Attendance Status Pending Closing Clock in or clock out is missing /);
  expect(await day(id.citra,may(5))).toMatch(/^Payroll results Attendance Status Unlocked History of the date There is no result for Payroll/);
 },240_000);

 it('HR of a parent company sees its subsidiary, HR of one company sees only that one, and a manager sees nothing',async()=>{
  as(await personWith(f,'hr_admin',[parent.companyId]));expect(statuses(await list())).toEqual({[id.devi]:'Open',[id.edwin]:'Open'});expect(await counted()).toEqual({counts:{...NOBODY,open:2}});
  expect(await counted({company:f.b.companyId})).toEqual({counts:{...NOBODY,open:2}});await expect(employeePage(id.aina)).rejects.toThrow('NEXT_NOT_FOUND');
  as(await personWith(f,'hr_admin',[child.companyId]));expect(statuses(await list())).toEqual({[id.edwin]:'Open'});expect(await counted()).toEqual({counts:{...NOBODY,open:1}});
  for(const role of ['manager','employee','payroll_partner'] as const){as(await personWith(f,role,[f.b.companyId]));await expect(list(),role).rejects.toThrow('NEXT_REDIRECT /');await expect(counted(),role).rejects.toThrow('NEXT_REDIRECT /');}
 },240_000);

 it('the numbers take a fixed number of statements, inside the recorded budget',async()=>{
  as(await personWith(f,'hr_admin',[parent.companyId]));const one=await observeStatements(()=>counted());
  as(await personWith(f,'hr_admin',[null]));const all=await observeStatements(()=>counted());
  for(const [read,seen] of [['statuses, 2 employees',one],['statuses, 5 employees',all]] as const)console.log('ATTENDANCE_CLOSE_BUDGET '+JSON.stringify({read,transactions:seen.transactions,statements:seen.statements.length}));
  expect(all.result).toEqual({counts:{open:2,pending:1,closed:1,unlocked:1}});expect(all.statements.length).toBe(one.statements.length);
  expect(all.transactions).toBeLessThanOrEqual(BUDGET.statuses.transactions);expect(all.statements.length).toBeLessThanOrEqual(BUDGET.statuses.statements);
 },240_000);
});
