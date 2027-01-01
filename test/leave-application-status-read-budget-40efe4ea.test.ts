/** Board 40efe4ea — Leave > HR > Application History at group scale (ADR 0181 read budgets; docs/SCALE-AND-RELEASE-RULES.md).
 *
 * The page is rendered as a server render runs it on the fictional 71-company, 1,000-employment group
 * (test/helpers/ai-centre-scale-fixture.ts), first with 2,000 leave applications and then with 100,000, for the group
 * administrator, an administrator granted all 71 companies one by one, and a one-company administrator:
 *  - the first page, the current approver filter (a person and a type) and the panel stay within BUDGETS;
 *  - the statements do not grow with the companies, the applications or the levels: the budgets are the same for all;
 *  - everybody stands in one reporting line, four to each superior and five levels deep, so the person at the top is the fifth
 *    person above most of them, and waiting levels ask the first to the fifth superior: the approver filter is measured for
 *    that person and for one below them, and finds what a plain count over the line finds;
 *  - the totals equal independent counts, exact below 1,000 and "1,000+" above;
 *  - board 46df174c: all four statuses are counted on every view. Each kind of filter, several choices of one, and filters that leave
 *    few rows or none (a count that has to look at every application), are read within the same budget and equal independent counts;
 *  - nothing the page draws posts anything but the selection (46df174c) and the controls of Approvals in the panel, and drawing them reads
 *    no more than before: which rows can be ticked is asked in the statements there were;
 *  - board 0c66303a: a search that can be a reference also looks at the applications' ids, and the file of leave records holds what the
 *    filters leave. Both are measured beside what they were before.
 * BUDGETS are the CI measurements. All names are invented. */
import {createElement} from 'react';
import {eq} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown}));
vi.mock('next/headers',()=>({
 headers:async()=>new Headers({'x-pathname':'/leave/application-status'}),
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
 redirect:vi.fn((url:string)=>{throw Object.assign(new Error(`NEXT_REDIRECT ${url}`),{digest:`NEXT_REDIRECT;replace;${url}`});}),
 notFound:vi.fn(()=>{throw Object.assign(new Error('NEXT_NOT_FOUND'),{digest:'NEXT_HTTP_ERROR_FALLBACK;404'});})}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));

import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {GET as recordsFile} from '../app/leave/application-status/export/route';
import LeaveApplicationStatusPage from '../app/leave/application-status/page';
import {GET as formerRecordsFile} from '../app/leave/employee-records/export/route';
import {leaveApplicationApprovers} from '../core/leave-application-status';
import {allowedCompanies} from '../core/read';
import {setLabelGlobal} from '../core/system-labels';
import {parseCsv} from '../lib/csv';
import {superiorDepthOf} from '../lib/leave-approval-kinds';
import {adminCtx,closeAll,entitledCtx,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {explainStatements,observeStatements,type Captured} from './helpers/statement-observer';
import {serverTreeSnapshot} from './helpers/server-tree-snapshot';

/** Two transactions: who may open the page and for which companies, then the screen's one snapshot. Measured on CI, the same at 2,000 and 100,000
 *  applications. A page of approved leave reads twice more than one of applications that wait, for what became of its dates. */
const BUDGETS={first:{transactions:2,statements:15},approver:{transactions:2,statements:15},panel:{transactions:2,statements:23},approvers:{transactions:1,statements:6}};
type Persona='group'|'multi'|'single';
const PERSONAS=['group','multi','single'] as const;
let b:Base,fixture:ScaleFixture,manager:string,named:string,firstOfSingle:number,ofSingle:number;
/** Two departments every company shares: every fortieth person, and the others. A leave type nobody applied for, and Emergency Leave. */
let stores:string,office:string,unused:string,emergency:string;
const WIDTH=4;
/** Whom the person at place `at` reports to, by place in the fixture's list; the first reports to nobody. */
const above=(at:number)=>at===0?null:Math.floor((at-1)/WIDTH);
/** The person `depth` levels above a place, or null. */
const superiorOf=(at:number,depth:number)=>{let place:number|null=at;for(let i=0;i<depth&&place!==null;i++)place=above(place);return place===null?null:fixture.activeEmploymentIds[place]!;};
const measured:Record<string,unknown>={};

/** Applications from number `from` to number `to`. Of forty, one waits: with no level, at the first of two levels (the first superior, or one
 *  from the second to the fifth), at the second of two (HR), or for a named person with a second one who may approve as well, and for some
 *  the third superior. The others are decided, most with two levels. What waits to be cancelled asks the first to the fifth superior.
 *  Every 280th is made by somebody of the one-company administrator's company, so each of those kinds waits there too. Every twentieth, and
 *  one more of a hundred that wait, belongs to a group: half of the groups were submitted as Emergency Leave, the others are what a
 *  cancellation of some days left. */
async function grow(from:number,to:number){
 const people=fixture.activeEmploymentIds;
 await owner.client`insert into leave_request(tenant_id,employment_id,leave_type_id,start_date,end_date,days,status,reason,created_at,parent_group_id)
  select ${b.tenantId}::uuid,e.id,${b.annualLeaveTypeId}::uuid,date '2025-01-06'+(g%700),date '2025-01-07'+(g%700),2,
   (case when g%40=0 then 'pending' when g%11=0 then 'rejected' when g%17=0 then 'cancelled' else 'approved' end)::leave_request_status,
   'Fictional '||g,timestamptz '2025-01-01 09:00+08'+g*interval '7 minutes',case when g%20=3 or g%4000=80 then gen_random_uuid() end
  from generate_series(${from}::int,${to}::int) g
  join unnest(${'{'+people.join(',')+'}'}::uuid[]) with ordinality e(id,ord) on e.ord=case when g%280=0 then ${firstOfSingle}::int+(g/280)%${ofSingle}::int else 1+abs(hashint4(g)::bigint)%${people.length}::int end`;
 await owner.client`insert into domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,subject_employment_id,payload)
  select r.tenant_id,'leave-request',r.parent_group_id,'leave-request.emergency.submitted','system'::actor_type,r.employment_id,'{}'::jsonb
  from (select q.*,split_part(q.reason,' ',2)::int as g from leave_request q where q.tenant_id=${b.tenantId}::uuid and q.reason like 'Fictional %' and q.parent_group_id is not null) r
  where r.g between ${from}::int and ${to}::int and (r.g%40=3 or r.g%4000=80)`;
 await owner.client`insert into leave_approval_step(tenant_id,leave_request_id,subject_employment_id,step_index,approver_kind,approver_employment_id,approver_alternates,status,decided_at)
  select r.tenant_id,r.id,r.employment_id,l.i,
   case when r.status='pending' and r.g/40%5=4 then 'specific_employee' when l.i=1 and r.status='pending' and r.g/40%5=2
    then (array['manager_manager','third_level_manager','fourth_level_manager','fifth_level_manager'])[1+r.g/200%4] when l.i=1 then 'direct_manager' else 'hr_admin' end,
   case when r.status='pending' and r.g/40%5=4 then ${named}::uuid end,
   case when r.status='pending' and r.g/40%5=4 then jsonb_build_array(jsonb_build_object('kind','specific_employee','employmentId',${manager}::text))
    ||case when r.g/200%2=1 then jsonb_build_array('third_level_manager') else '[]'::jsonb end end,
   (case when r.status='pending' then case when r.g/40%5=3 and l.i=1 then 'approved' else 'pending' end else 'approved' end)::leave_request_status,
   case when r.status<>'pending' or (r.g/40%5=3 and l.i=1) then r.created_at+interval '1 day' end
  from (select q.*,split_part(q.reason,' ',2)::int as g from leave_request q where q.tenant_id=${b.tenantId}::uuid and q.reason like 'Fictional %') r
  cross join generate_series(1,2) l(i)
  where r.g between ${from}::int and ${to}::int and case when r.status='pending' then r.g/40%5<>0 and (r.g/40%5<>4 or l.i=1) else r.g%4<>0 end`;
 await owner.client`with asked as (insert into leave_cancellation_request(tenant_id,leave_request_id,employment_id,cancel_dates,requested_days,reason,status)
   select r.tenant_id,r.id,r.employment_id,jsonb_build_array(r.start_date::text),1,'Fictional change of plan','pending' from leave_request r
    where r.tenant_id=${b.tenantId}::uuid and r.status='approved' and r.reason like 'Fictional %' and split_part(r.reason,' ',2)::int between ${from}::int and ${to}::int and split_part(r.reason,' ',2)::int%300=1
   returning id,tenant_id,employment_id)
  insert into leave_cancellation_step(tenant_id,cancellation_request_id,subject_employment_id,step_index,approver_kind,status) select a.tenant_id,a.id,a.employment_id,1,
   (array['direct_manager','manager_manager','third_level_manager','fourth_level_manager','fifth_level_manager'])[1+(row_number() over (order by a.id))%5],'pending' from asked a`;
 await owner.client.unsafe('analyze public.leave_request, public.leave_approval_step, public.leave_cancellation_request, public.leave_cancellation_step, public.reporting_line, public.domain_event');
}

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:1000,events:0});
 const people=fixture.activeEmploymentIds;
 manager=people[0]!;named=people[25]!;
 // The one-company administrator's company: its people stand together in the fixture's list.
 const inSingle=new Set((await owner.db.select({id:schema.employment.id}).from(schema.employment).where(eq(schema.employment.companyId,fixture.singleCompanyId))).map(r=>r.id));
 const places=people.flatMap((id,i)=>inSingle.has(id)?[i+1]:[]);
 firstOfSingle=places[0]!;ofSingle=places.length;
 expect([ofSingle>3,places.at(-1)!-firstOfSingle+1],'the company has staff, next to each other').toEqual([true,ofSingle]);
 const lines=people.flatMap((id,i)=>i===0?[]:[{tenantId:b.tenantId,subordinateEmploymentId:id,managerEmploymentId:superiorOf(i,1)!,lineType:'administrative' as const,validFrom:'2024-01-01'}]);
 const fifth=people.filter((_,i)=>superiorOf(i,5)===manager).length;
 expect(fifth,'most people stand five levels below the first').toBeGreaterThan(500);
 for(let i=0;i<lines.length;i+=500)await owner.db.insert(schema.reportingLine).values(lines.slice(i,i+500));
 [stores,office]=(await owner.db.insert(schema.department).values(['Fictional Stores','Fictional Office'].map(name=>({tenantId:b.tenantId,companyId:b.companyId,name}))).returning({id:schema.department.id})).map(d=>d.id) as [string,string];
 for(const labelId of [stores,office])await setLabelGlobal(adminCtx(b),{kind:'department',labelId,isGlobal:true});
 await owner.client`insert into assignment(tenant_id,employment_id,department_id,employment_type,valid_from)
  select ${b.tenantId}::uuid,e.id,case when e.ord%40=1 then ${stores}::uuid else ${office}::uuid end,'full_time'::employment_type,date '2024-01-01' from unnest(${'{'+people.join(',')+'}'}::uuid[]) with ordinality e(id,ord)`;
 [unused,emergency]=(await owner.db.insert(schema.leaveType).values([{code:'FUNUSED',name:'Fictional Unused Leave'},{code:'EMERGENCY',name:'Emergency Leave'}].map(t=>({...t,tenantId:b.tenantId,paid:true}))).returning({id:schema.leaveType.id})).map(t=>t.id) as [string,string];
 await owner.client.unsafe('analyze public.assignment, public.department, public.leave_type');
 await grow(1,2000);
},600_000);
afterAll(async()=>{console.log('APPLICATION_STATUS_BUDGET_SUMMARY '+JSON.stringify(measured));await closeAll();});

type Asked=Record<string,string|string[]>;
const render=(sp:Asked)=>serverTreeSnapshot(createElement(LeaveApplicationStatusPage,{searchParams:Promise.resolve(sp)}));
type Budget=keyof typeof BUDGETS;
function within(label:string,budget:Budget,observed:{transactions:number;ms:number;statements:readonly Captured[]}){
 const row={transactions:observed.transactions,statements:observed.statements.length,ms:Math.round(observed.ms)};
 measured[label]=row;
 console.log('APPLICATION_STATUS_BUDGET '+JSON.stringify({label,...row}));
 expect(row.transactions,`${label} transactions`).toBeGreaterThan(0);
 expect(row.transactions,`${label} transactions`).toBeLessThanOrEqual(BUDGETS[budget].transactions);
 expect(row.statements,`${label} statements`).toBeLessThanOrEqual(BUDGETS[budget].statements);
 for(const s of observed.statements)expect(s.sql,`${label}: no OFFSET, no lock`).not.toMatch(/\boffset\b|pg_advisory|for update/i);
}
async function page(label:string,persona:Persona,sp:Asked,budget:Budget){
 state.session={...fixture.personas[persona]};
 const observed=await observeStatements(()=>render(sp));
 within(`${label}|${persona}`,budget,observed);
 return {tree:observed.result,captured:observed.statements};
}
async function databaseMs(label:string,statements:readonly Captured[]){
 let total=0;
 const slow:unknown[]=[];
 for(const e of await explainStatements(statements)){
  if(e.error&&e.error!=='not a read')console.log('APPLICATION_STATUS_EXPLAIN_ERROR '+JSON.stringify({label,sql:e.sql.slice(0,120),error:e.error}));
  if(e.executionMs===null)continue;
  total+=e.executionMs+(e.planningMs??0);
  // The one statement that counts all four statuses, on its own.
  if(/select \(select count\(\*\)::int from \(select 1/.test(e.sql))measured[`counts|${label}`]=Math.round((e.executionMs+(e.planningMs??0))*100)/100;
  if(e.executionMs>5)slow.push({sql:e.sql.slice(0,140),executionMs:e.executionMs,planningMs:e.planningMs,jitMs:e.jitMs,hotspots:e.hotspots.slice(0,6)});
 }
 measured[`db|${label}`]=Math.round(total*100)/100;
 for(const s of slow)console.log('APPLICATION_STATUS_EXPLAIN '+JSON.stringify({label,...(s as object)}));
}
/** Every element of the drawn page, with its props. */
function nodes(tree:unknown):{type:string;props:Record<string,unknown>}[]{
 const out:{type:string;props:Record<string,unknown>}[]=[];
 const walk=(node:unknown)=>{
  if(node===null||typeof node!=='object')return;
  if(Array.isArray(node)){node.forEach(walk);return;}
  const n=node as Record<string,unknown>;
  if(typeof n.type==='string'&&n.props&&typeof n.props==='object')out.push(n as {type:string;props:Record<string,unknown>});
  Object.values(n).forEach(walk);
 };
 walk(tree);return out;
}
const byTestId=(tree:unknown,id:string)=>nodes(tree).filter(n=>n.props['data-testid']===id).map(n=>n.props);
const totalOf=(tree:unknown,card:string)=>{const [link]=byTestId(tree,`application-status-total-${card}`);expect(link,card).toBeTruthy();
 const found=/leaveApplicationStatus\.total(\{.*?\})/.exec((JSON.stringify(link)).replace(/\\"/g,'"'));expect(found,card).toBeTruthy();return JSON.parse(found![1]!) as {count:number;capped:'yes'|'no'};};
/** The applications listed, from their View Details links. */
const listed=(tree:unknown)=>byTestId(tree,'application-status-view').map(p=>new URL(String(p.href),'http://x').searchParams.get('request')!);

const STATUSES=['pending','approved','rejected','cancelled'] as const;
const cap=(n:number)=>({count:Math.min(n,1000),capped:n>1000?'yes':'no'});
/** Counted by the owner from the same tables, without the reader's rules: over applications `r`, employments `e` and people `p`. */
async function independent(companyIds:readonly string[],where='true'){
 const [row]=await owner.client.unsafe<Record<(typeof STATUSES)[number]|'cancelling',number>[]>(`select ${STATUSES.map(status=>`count(*) filter (where r.status='${status}')::int as ${status}`).join(',')},
  count(*) filter (where r.status='approved' and exists(select 1 from leave_cancellation_request c where c.leave_request_id=r.id and c.status='pending'))::int as cancelling
  from leave_request r join employment e on e.id=r.employment_id join person p on p.id=e.person_id where e.company_id=any($1::uuid[]) and (${where})`,['{'+companyIds.join(',')+'}']);
 return row!;
}
/** The four boxes of a drawn page equal these counts, and the list is a full page of its own status, or all there is. */
function agrees(tree:unknown,want:Awaited<ReturnType<typeof independent>>,status:(typeof STATUSES)[number]|'cancelling',label:string){
 for(const box of STATUSES)expect(totalOf(tree,box),`${label} ${box}`).toEqual(cap(want[box==='approved'&&status==='cancelling'?'cancelling':box]));
 expect(listed(tree).length,`${label}: the rows`).toBe(Math.min(25,want[status]));
}

/** Filters that leave few rows or none, whose counts may have to look at every application, and several choices of one filter:
 *  what the address asks, and the same in the owner's words. */
const NARROW:readonly (readonly [string,()=>Asked,()=>string])[]=[
 ['a type nobody applied for',()=>({type:unused}),()=>'false'],
 ['emergency leave',()=>({type:emergency}),()=>`exists(select 1 from domain_event d where d.aggregate_id=r.parent_group_id and d.event_type='leave-request.emergency.submitted')`],
 ['three types',()=>({type:[unused,emergency,b.annualLeaveTypeId]}),()=>'true'],
 ['a small department',()=>({department:stores}),()=>`exists(select 1 from assignment a where a.employment_id=e.id and a.department_id='${stores}')`],
 ['two departments',()=>({department:[stores,office]}),()=>'exists(select 1 from assignment a where a.employment_id=e.id)'],
 ['one day of leave',()=>({from:'2026-03-03',to:'2026-03-03'}),()=>`r.start_date<='2026-03-03' and r.end_date>='2026-03-03'`],
 ['applied on one day',()=>({appliedFrom:'2025-01-05',appliedTo:'2025-01-05'}),()=>`(r.created_at at time zone 'Asia/Kuala_Lumpur')::date='2025-01-05'`],
 ['one person',()=>({q:'fx-0042'}),()=>`e.employee_code='FX-0042'`],
 ['a name nobody has',()=>({q:'Nobody'}),()=>'false'],
 ['several together',()=>({q:'Wong',type:[emergency,b.annualLeaveTypeId],department:[stores,office],from:'2026-01-01',to:'2026-06-30'}),()=>`p.full_name ilike '%wong%' and r.start_date<='2026-06-30' and r.end_date>='2026-01-01' and exists(select 1 from assignment a where a.employment_id=e.id)`],
];

type Waiting={cancelling:boolean;company:string;subject:string;kind:string|null;named:string|null;others:unknown};
/** What waits for this person, counted from the stored levels and the line above, without the reader's rules. */
async function waitingFor(who:string,companyIds:readonly string[]){
 const place=new Map(fixture.activeEmploymentIds.map((id,i)=>[id,i]));
 const rows=await owner.client<Waiting[]>`select false as cancelling,e.company_id as company,r.employment_id as subject,s.approver_kind as kind,s.approver_employment_id as named,s.approver_alternates as others
   from leave_request r join employment e on e.id=r.employment_id left join lateral (select x.* from leave_approval_step x where x.leave_request_id=r.id and x.status='pending' order by x.step_index limit 1) s on true where r.status='pending'
  union all select true,e.company_id,c.employment_id,s.approver_kind,s.approver_employment_id,s.approver_alternates
   from leave_cancellation_request c join employment e on e.id=c.employment_id join leave_cancellation_step s on s.cancellation_request_id=c.id and s.status='pending' where c.status='pending'`;
 const theirs=new Set(companyIds);
 const asks=(subject:string,kind:string,person:string|null)=>{const depth=superiorDepthOf(kind);return depth===null?person===who:superiorOf(place.get(subject)!,depth)===who;};
 const found=rows.filter(r=>theirs.has(r.company)&&(asks(r.subject,r.kind??'direct_manager',r.named)
  ||(Array.isArray(r.others)?r.others:[]).some((o:string|{kind:string;employmentId:string})=>typeof o==='string'?asks(r.subject,o,null):asks(r.subject,o.kind,o.employmentId))));
 // Leave waiting to be cancelled is approved leave.
 const cancelling=found.filter(r=>r.cancelling).length;
 return {pending:found.length-cancelling,approved:cancelling,rejected:0,cancelled:0,cancelling};
}

/** Every kind of read of the screen, and the names of the approver list, for the three administrators. */
async function everyRead(size:string){
 for(const persona of PERSONAS){
  state.session={...fixture.personas[persona]};await render({}); // per-process caches
  const first=await page(`${size} first`,persona,{},'first');
  const companyIds=persona==='single'?[fixture.singleCompanyId]:fixture.companyIds;
  const want=await independent(companyIds);
  agrees(first.tree,want,'pending',`${size} ${persona}`);
  const links=listed(first.tree);
  expect(links.length,`${persona}: something waits`).toBeGreaterThan(0);
  const panel=await page(`${size} panel`,persona,{request:links[0]!},'panel');
  expect(byTestId(panel.tree,'application-status-details').map(p=>p['data-request-id'])).toEqual([links[0]]);
  // The person at the top of the whole line, five levels deep, and the first of those who report to them.
  const person=await page(`${size} approver`,persona,{approver:manager},'approver');
  const below=await page(`${size} approver below`,persona,{approver:fixture.activeEmploymentIds[1]!},'approver');
  for(const [tree,who] of [[person.tree,manager],[below.tree,fixture.activeEmploymentIds[1]!]] as const){
   const n=await waitingFor(who,companyIds);
   if(persona!=='single'&&(who===manager||size==='100k'))expect(n.pending+n.cancelling,'the approver has applications waiting').toBeGreaterThan(size==='2k'?3:20);
   agrees(tree,n,'pending',`${size} ${persona} waiting for ${who===manager?'the top':'the one below'}`);
  }
  const role=await page(`${size} role`,persona,{approver:'role:hr_admin'},'approver');
  const approved=await page(`${size} approved`,persona,{status:'approved'},'first');
  agrees(approved.tree,want,'approved',`${size} ${persona} approved`);
  const cancelling=await page(`${size} cancelling`,persona,{cancelling:'1'},'first');
  agrees(cancelling.tree,want,'cancelling',`${size} ${persona} waiting to be cancelled`);
  const last=await page(`${size} last`,persona,{status:'approved',last:'1'},'first');
  const search=await page(`${size} search`,persona,{q:'Wong'},'first');
  // Approved is the longest list, so it is the one asked for with each filter.
  for(const [label,params,where] of NARROW){
   const narrow=await page(`${size} ${label}`,persona,{...params(),status:'approved'},'first');
   agrees(narrow.tree,await independent(companyIds,where()),'approved',`${size} ${persona} ${label}`);
   await databaseMs(`${size} ${label} ${persona}`,narrow.captured);
  }
  if(persona!=='single'){
   const some=fixture.companyIds.slice(0,10),chosen=await page(`${size} ten companies`,persona,{company:some},'first');
   agrees(chosen.tree,await independent(some),'pending',`${size} ${persona} ten companies`);
   await databaseMs(`${size} ten companies ${persona}`,chosen.captured);
  }
  const scope=(await allowedCompanies(fixture.personas[persona])).map(c=>c.id);
  const names=await observeStatements(()=>leaveApplicationApprovers(fixture.personas[persona],scope));
  within(`${size} approver names|${persona}`,'approvers',names);
  expect(names.result.people.length).toBeGreaterThan(0);
  for(const [label,captured] of [['first',first.captured],['panel',panel.captured],['approver',person.captured],['approver below',below.captured],['role',role.captured],['approved',approved.captured],['cancelling',cancelling.captured],['last',last.captured],['search',search.captured],['approver names',names.statements]] as const)
   await databaseMs(`${size} ${label} ${persona}`,captured);
 }
}

describe('40efe4ea: Application History at group scale',()=>{
 it('2,000 applications: the first page, the approver filter and the panel within budget, for every administrator',async()=>{
  expect(fixture.companyIds.length).toBeGreaterThanOrEqual(70);
  await everyRead('2k');
 },600_000);

 it('100,000 applications: the same budgets, and the totals say 1,000+',async()=>{
  await grow(2001,100_000);
  const [n]=await owner.client<{n:number;pending:number}[]>`select count(*)::int as n,count(*) filter (where status='pending')::int as pending from leave_request where tenant_id=${b.tenantId}::uuid`;
  expect([n!.n,n!.pending]).toEqual([100_000,2500]);
  await everyRead('100k');
  // The panel of every kind of application, for the widest administrator.
  for(const asked of [{status:'pending'},{cancelling:'1'},{status:'approved'},{status:'rejected'},{status:'cancelled'}] as Asked[]){
   state.session={...fixture.personas.group};
   const [id]=listed(await render(asked)),status=Object.values(asked).join();
   expect((await page(`100k panel ${status}`,'group',{status:'rejected',request:id!},'panel')).tree,status).toSatisfy((tree:unknown)=>byTestId(tree,'application-status-details')[0]?.['data-request-id']===id);
  }
 },900_000);

 it('0c66303a: a search that can be a reference, and a file of almost 10,000 rows, beside what they were before',async()=>{
  state.session={...fixture.personas.group};
  const target=listed(await render({status:'approved'}))[7]!;
  for(const [label,q] of [['a reference',`#${target.slice(0,8)}`],['digits that could be a reference','0042'],['a word that could be one','Deed']] as const){
   const {tree,captured}=await page(`100k ${label}`,'group',{status:'approved',q},'first');
   if(q.startsWith('#'))expect(listed(tree)).toContain(target);
   // Before, the same statements asked for the name and the Employee ID alone: here the question for the reference is taken out of them.
   // (Every parameter stays in use, so that the others keep their numbers.)
   const both=/lr\.id in \(select x\.id from leave_request x join employment xe [\s\S]*?xp\.full_name ilike (\$\d+) or xe\.employee_code ilike (\$\d+)\s+union select x\.id from leave_request x where x\.id between (\$\d+)::uuid and (\$\d+)::uuid\)/g;
   const before=captured.map(s=>({...s,sql:s.sql.replace(both,'(p.full_name ilike $1 or e.employee_code ilike $2) and $3::uuid is not null and $4::uuid is not null')}));
   expect(before.filter((s,i)=>s.sql!==captured[i]!.sql).length,'the list and the totals ask for it').toBeGreaterThan(1);
   for(const turn of [1,2]){await databaseMs(`100k ${label}, before, turn ${turn}`,before);await databaseMs(`100k ${label}, now, turn ${turn}`,captured);}
   // Asked of every application it took the database 750 ms. Through the index of the ids it stays far below that, also on a busy runner.
   expect(measured[`db|100k ${label}, now, turn 2`],`${label}: the database, in ms`).toBeLessThan(200);
  }
  const asked={status:'approved',from:'2025-03-01',to:'2025-05-19'},want=(await independent(fixture.companyIds,`r.start_date<='${asked.to}' and r.end_date>='${asked.from}'`)).approved;
  expect(want,'almost as many as a file may have').toSatisfy((n:number)=>n>9000&&n<=10_000);
  const read=async(label:string,get:(req:Request)=>Promise<Response>,query:Asked)=>{
   const observed=await observeStatements(async()=>{const answer=await get(new Request(`http://leave.test/file?${new URLSearchParams(query as Record<string,string>)}`));return {status:answer.status,text:await answer.text()};});
   const row={transactions:observed.transactions,statements:observed.statements.length,ms:Math.round(observed.ms)};
   measured[`file|${label}`]=row;
   console.log('APPLICATION_STATUS_FILE '+JSON.stringify({label,status:observed.result.status,...row}));
   return {...observed.result,...row};
  };
  const files:Record<string,string[][]>={};
  for(const turn of [1,2])for(const [name,get] of [['before',formerRecordsFile],['now',recordsFile]] as const){
   const got=await read(`${name}, turn ${turn}`,get,asked);
   expect(got.status,name).toBe(200);
   if(name==='now')expect([got.transactions,got.statements<=BUDGETS.first.statements],'one statement for all the rows, whatever their number').toEqual([2,true]);
   files[name]=parseCsv(got.text).slice(1).map(row=>JSON.stringify(row)).sort().map(row=>JSON.parse(row) as string[]);
  }
  expect(files.now).toHaveLength(want);
  expect(files.now,'the same rows, cell by cell').toEqual(files.before);
  // Too long a file says so without reading all of it.
  const refused=await read('refused, now',recordsFile,{status:'approved'});
  expect([refused.status,refused.text]).toEqual([400,'leave.inquiry.exportLimit']);
 },300_000);

 it('46df174c: only the selection and the controls of Approvals can decide; nothing else on the page or in the panel posts',async()=>{
  state.session={...fixture.personas.group};
  const native=(drawn:ReturnType<typeof nodes>)=>drawn.filter(n=>['form','button','input','textarea','select'].includes(n.type)&&n.props['aria-label']!=='pagination.previousPage').map(n=>[n.type,n.props]);
  const acting=(drawn:ReturnType<typeof nodes>)=>drawn.filter(n=>'action' in n.props||'formAction' in n.props||Object.values(n.props).includes('[function]')).map(n=>n.type);
  /** The controls that run in the browser, by name. */
  const controls=(drawn:ReturnType<typeof nodes>)=>[...new Set(drawn.filter(n=>/^(Application|Decision|Leave|PageSize|Selection|Tick)/.test(n.type)).map(n=>n.type))].sort();
  const first=await render({});
  const rows=nodes(first).filter(n=>n.type==='ApplicationSelection').flatMap(n=>n.props.rows as {id:string;stepIndex:string|null}[]);
  expect([rows.length,rows.map(r=>r.id)],'every request of the page can be ticked by the administrator of the group').toEqual([25,listed(first)]);
  expect(nodes(first).filter(n=>n.type==='TickApplication').map(n=>[n.props.id,n.props.why])).toEqual(rows.map(r=>[r.id,null]));
  expect([native(nodes(first)),acting(nodes(first)),controls(nodes(first))]).toEqual([[],[],
   ['ApplicationSelection','ApplicationStatusDrawer','ApplicationStatusFilters','DecisionResults','PageSizeSelect','SelectionBar','TickApplication','TickPage']]);
  // The panel: Approve and Reject of Approvals, once, with the step a decision would close, and (0c66303a) the form of Cancel Leave,
  // which posts the application and nothing else the page decided: no company, no days, no address to go back to.
  const tree=await render({request:rows[0]!.id}),drawn=nodes(tree);
  expect(byTestId(tree,'application-status-details')).toHaveLength(1);
  expect(drawn.length).toBeGreaterThan(100);
  const cancelForm=(id:string)=>[['input',{type:'hidden',name:'id',value:id}]];
  expect([native(drawn),acting(drawn)]).toEqual([cancelForm(rows[0]!.id),['LeaveDecideControls','DecisionForm']]);
  expect(drawn.find(n=>n.type==='LeaveDecideControls')!.props).toMatchObject({id:rows[0]!.id,fields:{expectedStep:rows[0]!.stepIndex??''}});
  // Approved leave has no tick boxes, and leave that waits for nothing has no decision.
  for(const status of ['approved','rejected','cancelled']){
   const other=await render({status}),last=listed(other).at(-1)!,panel=nodes(await render({status,request:last}));
   expect(controls(nodes(other)),status).toEqual(['ApplicationSelection','ApplicationStatusDrawer','ApplicationStatusFilters','DecisionResults','PageSizeSelect']);
   if(status!=='approved')expect([native(panel),acting(panel),controls(panel).filter(name=>/Decision$|^Leave/.test(name))],status).toEqual([[],[],[]]);
   // 0c66303a: approved leave can still be cancelled; rejected and cancelled leave cannot.
   else expect([native(panel),acting(panel).includes('DecisionForm')],status).toEqual([cancelForm(last),true]);
  }
 },300_000);

 it('refuses a signed-in employee',async()=>{
  const [emp]=await owner.db.select({personId:schema.employment.personId}).from(schema.employment).where(eq(schema.employment.id,manager));
  state.session={...(await entitledCtx(b,['employee'])),personId:emp!.personId,roles:['employee'],grants:[{role:'employee',companyId:null}]} as SessionContext;
  await expect(render({})).rejects.toThrow(/NEXT_REDIRECT|Forbidden|forbidden|not authori[sz]ed/i);
 },120_000);
});
