/** Board ff39792c — Leave > Leave Calendar at group scale (ADR 0181 read budgets; docs/SCALE-AND-RELEASE-RULES.md).
 *
 * The page is rendered as a server render runs it on the fictional 71-company, 1,000-employment group (test/helpers/ai-centre-scale-fixture.ts),
 * first with 2,000 leave requests over five years and then with 100,000, a tenth of them decided date by date, for the group administrator, an
 * administrator granted all 71 companies one by one, a one-company administrator, the manager at the top of a line of everybody (five levels), and
 * an employee:
 *  - Month, Week, Month with every filter set, the employee search, the List of a month and of a whole year, the day panel and the details panel stay within BUDGETS, whoever asks and whatever the size;
 *  - no statement is sent per company, per person or per day;
 *  - the counts equal an independent count by the owner, and the month carries at most three people a day;
 *  - nothing the page draws on the server posts or changes anything (No control on the page changes a record).
 * BUDGETS are the CI measurements. All names are invented. */
import {createElement} from 'react';
import {eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown,today:'2027-01-13'}));
vi.mock('next/headers',()=>({
 headers:async()=>new Headers({'x-pathname':'/leave/calendar'}),
 cookies:async()=>({get:()=>undefined,getAll:()=>[],has:()=>false}),
}));
vi.mock('next-intl/server',()=>{
 const translator=(namespace?:string)=>{
  const t=(key:string,values?:Record<string,unknown>)=>`${namespace?namespace+'.':''}${key}${values?JSON.stringify(values):''}`;
  return Object.assign(t,{rich:t,markup:t,raw:(key:string)=>key,has:()=>true});
 };
 return {getLocale:async()=>'en',getTranslations:async(arg?:string|{namespace?:string})=>translator(typeof arg==='string'?arg:arg?.namespace),
  getFormatter:async()=>({dateTime:(value:Date)=>new Date(value).toISOString(),number:(value:number)=>String(value),list:(values:string[])=>values.join(', ')})};
});
vi.mock('next/navigation',async importOriginal=>({...await importOriginal<typeof import('next/navigation')>(),
 redirect:vi.fn((url:string)=>{throw Object.assign(new Error(`NEXT_REDIRECT ${url}`),{digest:`NEXT_REDIRECT;replace;${url}`});})}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));
vi.mock('../lib/hr-date',async importOriginal=>({...await importOriginal<typeof import('../lib/hr-date')>(),todayInKualaLumpur:()=>state.today}));

import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import LeaveCalendarPage from '../app/leave/calendar/page';
import {leaveCalendarPeople} from '../core/leave-calendar';
import {closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {explainStatements,observeStatements,type Captured} from './helpers/statement-observer';
import {serverTreeSnapshot} from './helpers/server-tree-snapshot';

/** Three transactions: the session's companies, asked by the session and by the page (one read in a request, where React keeps it), then the screen's one snapshot.
 *  HR's own choices (departments and teams) are one statement, and so are the people chosen. The search is one snapshot. */
const BUDGETS={month:{transactions:3,statements:12},week:{transactions:3,statements:12},filtered:{transactions:3,statements:13},list:{transactions:3,statements:12},day:{transactions:3,statements:13},
 details:{transactions:3,statements:15},search:{transactions:1,statements:6}};
const PERSONAS=['group','multi','single','manager','employee'] as const;
type Persona=(typeof PERSONAS)[number];
let b:Base,fixture:ScaleFixture;
const sessions={} as Record<Persona,SessionContext>;
const measured:Record<string,unknown>={};
const DAY='2027-01-13',WIDTH=4;

/** Requests number `from` to `to`: every person in turn, one to five days, spread over the five years to the end of 2027. Of a person's twenty, sixteen are
 *  approved; every tenth is decided date by date, with one date refused in half of those. `k` is the number of the twenty, another one each time round. */
async function grow(from:number,to:number){
 const people=fixture.activeEmploymentIds;
 await owner.client`insert into leave_request(tenant_id,employment_id,leave_type_id,start_date,end_date,days,status,reason)
  select ${b.tenantId}::uuid,e.id,${b.annualLeaveTypeId}::uuid,d.day,d.day+(k%5),1+k%5,
   (case when k=3 then 'pending' when k=7 then 'rejected' when k in (11,19) then 'cancelled' else 'approved' end)::leave_request_status,'Fictional '||g||' '||k
  from generate_series(${from}::int,${to}::int) g
  cross join lateral (select (g+g/${people.length}::int)%20 as k) n
  cross join lateral (select date '2023-01-02'+(abs(hashint4(g)::bigint)%1820)::int as day) d
  join unnest(${'{'+people.join(',')+'}'}::uuid[]) with ordinality e(id,ord) on e.ord=1+g%${people.length}::int`;
 await owner.client`insert into leave_request_date(tenant_id,leave_request_id,subject_employment_id,leave_date,days,status)
  select r.tenant_id,r.id,r.employment_id,k.day::date,1,(case when r.k=2 and k.day::date=r.start_date+1 then 'rejected' else 'approved' end)::leave_request_status
  from (select q.*,split_part(q.reason,' ',2)::int as g,split_part(q.reason,' ',3)::int as k from leave_request q where q.tenant_id=${b.tenantId}::uuid and q.reason like 'Fictional %') r
  cross join lateral generate_series(r.start_date::timestamp,r.end_date::timestamp,interval '1 day') k(day)
  where r.g between ${from}::int and ${to}::int and r.k%10=2`;
 await owner.client.unsafe('analyze public.leave_request, public.leave_request_date, public.reporting_line, public.employment, public.person');
}

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:1000,events:0});
 const people=fixture.activeEmploymentIds;
 const lines=people.flatMap((id,i)=>i===0?[]:[{tenantId:b.tenantId,subordinateEmploymentId:id,managerEmploymentId:people[Math.floor((i-1)/WIDTH)]!,lineType:'administrative' as const,validFrom:'2024-01-01'}]);
 for(let i=0;i<lines.length;i+=500)await owner.db.insert(schema.reportingLine).values(lines.slice(i,i+500));
 const login=async(employmentId:string,role:'manager'|'employee')=>{
  const [e]=await owner.db.select({personId:schema.employment.personId}).from(schema.employment).where(eq(schema.employment.id,employmentId));
  return {...await entitledCtx(b,[role]),userId:await createAppUser(b.tenantId,e!.personId,role),personId:e!.personId,grants:[{role,companyId:null}]} as SessionContext;
 };
 Object.assign(sessions,fixture.personas,{manager:await login(people[0]!,'manager'),employee:await login(people.at(-1)!,'employee')});
 await grow(1,2000);
},600_000);
afterAll(async()=>{console.log('LEAVE_CALENDAR_BUDGET_SUMMARY '+JSON.stringify(measured));await closeAll();});

const render=(sp:Record<string,string>)=>serverTreeSnapshot(createElement(LeaveCalendarPage,{searchParams:Promise.resolve(sp)}));
async function page(label:string,persona:Persona,sp:Record<string,string>,budget:keyof typeof BUDGETS){
 state.session={...sessions[persona]};
 return measure(label,persona,()=>render(sp),budget);
}
async function measure<T>(label:string,persona:Persona,read:()=>Promise<T>,budget:keyof typeof BUDGETS){
 const observed=await observeStatements(read),row={transactions:observed.transactions,statements:observed.statements.length,ms:Math.round(observed.ms)};
 let database=0;
 const slow:unknown[]=[];
 for(const e of await explainStatements(observed.statements)){
  if(e.error&&e.error!=='not a read')console.log('LEAVE_CALENDAR_EXPLAIN_ERROR '+JSON.stringify({label,sql:e.sql.slice(0,160),error:e.error}));
  if(e.executionMs===null)continue;
  database+=e.executionMs+(e.planningMs??0);
  if(e.executionMs>20)slow.push({sql:e.sql.slice(0,120),executionMs:e.executionMs,planningMs:e.planningMs,jitMs:e.jitMs,hotspots:e.hotspots.slice(0,8)});
 }
 measured[`${label}|${persona}`]={...row,databaseMs:Math.round(database*10)/10};
 for(const s of slow)console.log('LEAVE_CALENDAR_EXPLAIN '+JSON.stringify({label,persona,...(s as object)}));
 expect(row.transactions,`${label} ${persona} transactions`).toBeGreaterThan(0);
 expect(row.transactions,`${label} ${persona} transactions`).toBeLessThanOrEqual(BUDGETS[budget].transactions);
 expect(row.statements,`${label} ${persona} statements`).toBeLessThanOrEqual(BUDGETS[budget].statements);
 for(const s of observed.statements)expect(s.sql,`${label}: no OFFSET, no lock`).not.toMatch(/\boffset\b|pg_advisory|for update/i);
 return {tree:observed.result,captured:observed.statements as readonly Captured[]};
}
type Node={type:string;props:Record<string,unknown>};
/** Every element of the drawn page, with its props. */
function nodes(tree:unknown):Node[]{
 const out:Node[]=[];
 const walk=(node:unknown)=>{
  if(node===null||typeof node!=='object')return;
  if(Array.isArray(node)){node.forEach(walk);return;}
  const n=node as Record<string,unknown>;
  if(typeof n.type==='string'&&n.props&&typeof n.props==='object')out.push(n as Node);
  Object.values(n).forEach(walk);
 };
 walk(tree);return out;
}
const having=(tree:unknown,prop:string)=>nodes(tree).filter(n=>n.props[prop]!==undefined).map(n=>n.props);
const byTestId=(tree:unknown,id:string)=>having(tree,'data-testid').filter(p=>p['data-testid']===id);

/** Everybody away on each day, counted by the owner from the stored dates, for the companies or the people the persona may see. */
async function away(persona:Persona,from:string,to:string){
 const companies=persona==='single'?[fixture.singleCompanyId]:fixture.companyIds,own=persona==='employee'?fixture.activeEmploymentIds.at(-1)!:null;
 const rows=await owner.db.execute<{day:string;n:number}>(sql`select g.day::date::text as day,count(distinct e.person_id)::int as n from leave_request r join employment e on e.id=r.employment_id
  cross join lateral generate_series(greatest(r.start_date,${from}::date)::timestamp,least(r.end_date,${to}::date)::timestamp,interval '1 day') g(day)
  where r.status='approved' and r.start_date<=${to}::date and r.end_date>=${from}::date and e.company_id in (${sql.join(companies.map(c=>sql`${c}::uuid`),sql`,`)}) and (${own}::uuid is null or e.id=${own}::uuid)
   and not exists(select 1 from leave_request_date d where d.leave_request_id=r.id and d.leave_date=g.day::date and d.status<>'approved') group by 1`);
 return new Map([...rows].map(r=>[r.day,r.n]));
}

async function everyView(size:string){
 for(const persona of PERSONAS){
  state.session={...sessions[persona]};await render({}); // per-process caches
  const month=await page(`${size} month`,persona,{},'month'),want=await away(persona,'2026-12-28','2027-01-31');
  const days=having(month.tree,'data-total').filter(p=>p['data-day']);
  expect(days.length,'five whole weeks').toBe(35);
  // The people of the scale fixture who left did so before these dates and have no leave after it.
  for(const d of days)expect([d['data-day'],Number(d['data-total'])],`${size} ${persona}`).toEqual([d['data-day'],want.get(String(d['data-day']))??0]);
  const drawnPerDay=nodes(month.tree).filter(n=>n.props['data-more-day']!==undefined);
  if(size==='100k'&&persona!=='employee'&&persona!=='single')expect(drawnPerDay.length,'a crowded month').toBeGreaterThan(20);
  expect(having(month.tree,'data-leave-request').length,'at most three people a day').toBeLessThanOrEqual(35*3);

  const week=await page(`${size} week`,persona,{view:'week'},'week'),weekDays=having(week.tree,'data-total').filter(p=>p['data-day']);
  expect(weekDays.map(d=>[d['data-day'],Number(d['data-total'])]),`${size} ${persona} week`).toEqual(Array.from({length:7},(_,i)=>`2027-01-${11+i}`).map(d=>[d,want.get(d)??0]));

  const companies={allowedIds:persona==='group'||persona==='multi'?fixture.companyIds:[fixture.singleCompanyId],scopeIds:persona==='group'||persona==='multi'?fixture.companyIds:[fixture.singleCompanyId]};
  await measure(`${size} search`,persona,()=>leaveCalendarPeople(sessions[persona],companies,'a'),'search');
  const first20=await measure(`${size} search, nothing typed`,persona,()=>leaveCalendarPeople(sessions[persona],companies,''),'search');
  const some=first20.tree.people.slice(0,5).map(p=>p.id).join(',');
  if(some){
   const hr=persona==='group'||persona==='multi'||persona==='single';
   await page(`${size} month, filtered`,persona,{people:some,type:b.annualLeaveTypeId,...(hr?{company:fixture.singleCompanyId}:{})},'filtered');
  }

  const list=await page(`${size} list`,persona,{view:'list'},'list');
  const rows=having(list.tree,'data-leave-request');
  expect(rows.length).toBeLessThanOrEqual(25);
  const year=await page(`${size} year`,persona,{from:'2027-01-01',to:'2027-12-31'},'list');
  await page(`${size} year last page`,persona,{from:'2027-01-01',to:'2027-12-31',last:'1'},'list');
  const panel=await page(`${size} day panel`,persona,{day:DAY},'day');
  if((want.get(DAY)??0)>0)expect(byTestId(panel.tree,'leave-calendar-day').map(p=>Number(p['data-total']))).toEqual([want.get(DAY)]);
  const [first]=having(year.tree,'data-leave-request');
  if(size==='100k'){expect(first,`${persona} has leave this year`).toBeTruthy();}
  if(first){
   const details=await page(`${size} details`,persona,{leave:String(first['data-leave-request'])},'details');
   expect(byTestId(details.tree,'leave-calendar-details').map(p=>p['data-person'])).toEqual([first['data-person']]);
  }
 }
}

describe('ff39792c: the Leave Calendar at group scale',()=>{
 it('2,000 requests: every view and both panels within budget, for every kind of person',async()=>{
  expect(fixture.companyIds.length).toBeGreaterThanOrEqual(70);
  expect(fixture.employmentIds.length).toBe(1000);
  await everyView('2k');
 },900_000);

 it('100,000 requests: the same budgets',async()=>{
  await grow(2001,100_000);
  const [n]=await owner.client<{n:number}[]>`select count(*)::int as n from leave_request where tenant_id=${b.tenantId}::uuid`;
  expect(n!.n).toBe(100_000);
  await everyView('100k');
 },1_200_000);

 it('draws nothing that posts: no form and no action, on any view or in a panel',async()=>{
  state.session={...sessions.group};
  const [first]=having(await render({view:'list'}),'data-leave-request');
  for(const sp of [{},{view:'week'},{view:'list'},{day:DAY},{day:DAY,leave:String(first!['data-leave-request'])}] as Record<string,string>[]){
   const drawn=nodes(await render(sp));
   expect(drawn.length).toBeGreaterThan(50);
   expect(drawn.filter(n=>['form','input','textarea','select'].includes(n.type)).map(n=>n.type)).toEqual([]);
   expect(drawn.filter(n=>'action' in n.props||'formAction' in n.props||Object.values(n.props).includes('[function]')).map(n=>n.type)).toEqual([]);
   // Every entry, step and panel opens an address of this page, and nothing else.
   for(const n of drawn)if(typeof n.props.href==='string')expect(n.props.href).toMatch(/^\/leave\/calendar(\?|$)/);
  }
 },300_000);

 it('sends the browser no reason and no document',async()=>{
  state.session={...sessions.group};
  const [first]=having(await render({view:'list'}),'data-leave-request');
  expect(JSON.stringify(await render({day:DAY,leave:String(first!['data-leave-request'])}))).not.toMatch(/Fictional \d+ \d|"reason"|remark|attachment/i);
 },120_000);
});
