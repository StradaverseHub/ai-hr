/** Board 1d8bcf8e — what Attendance > Approve On Behalf costs the database at group size (ADR 0181 read budgets;
 *  docs/SCALE-AND-RELEASE-RULES.md): 71 companies, 1,000 employments, 2,000 requests waiting and 20,000 already decided, for the
 *  group administrator, one granted every company one by one, and one of a single company. The number of statements never
 *  follows the number of companies, approvers or requests. Every measurement is printed as `ON_BEHALF_BUDGET {json}`. */
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createElement} from 'react';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown}));
vi.mock('next/headers',()=>({headers:async()=>new Headers({'x-pathname':'/attendance/on-behalf/approve'}),cookies:async()=>({get:()=>undefined,getAll:()=>[],has:()=>false})}));
vi.mock('next-intl/server',()=>{
 const translator=()=>{const t=(key:string,values?:Record<string,unknown>)=>`${key}${values?JSON.stringify(values,(_k,v)=>typeof v==='function'?undefined:v):''}`;return Object.assign(t,{rich:t,markup:t,raw:(key:string)=>key,has:()=>true});};
 return{getLocale:async()=>'en',getTranslations:async()=>translator()};
});
vi.mock('../lib/session',async original=>({...(await original<typeof import('../lib/session')>()),getSession:async()=>state.session}));

import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import ApproveOnBehalfPage from '../app/attendance/on-behalf/approve/page';
import {withTenant} from '../db/client';
import {attendanceOnBehalfPending} from '../core/attendance-on-behalf-pending';
import {permittedCompaniesTx} from '../core/attendance-on-behalf-permission';
import {closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {explainStatements,observeStatements,type Captured,type ExplainedStatement} from './helpers/statement-observer';
import {serverTreeSnapshot} from './helpers/server-tree-snapshot';

/** Budgets only go down; raising one needs an ADR note (ADR 0181). `review` also reads the one request under review. */
const BUDGET={list:{transactions:2,statements:7},open:{transactions:2,statements:7},review:{transactions:3,statements:21}};
/** What the statements of one opening read, in pages: the measure of the work, the same on any runner. */
const DB_PAGES=130_000;
/** Their time, summed over the statements (EXPLAIN ANALYZE), each at the best of three: a slow moment on the runner drops out. */
const DB_MS=1000;
const INDEX='attendance_workflow_request_waiting_idx';
const WAITING=2000,DECIDED=20_000;
let b:Base,fixture:ScaleFixture;
const day=(n:number)=>new Date(Date.parse('2024-01-01')+n*86_400_000).toISOString().slice(0,10);

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();fixture=await buildScaleFixture(b,{events:200});await setModule(b.tenantId,'attendance','active');
 const staff=(await owner.client<{id:string;person_id:string;company_id:string;full_name:string}[]>`select e.id,e.person_id,e.company_id,p.full_name from employment e join person p on p.id=e.person_id
  where e.tenant_id=${b.tenantId} and e.terminated_on is null and e.employee_code ~ '^FX-[0-9]{4}$' order by e.employee_code`);
 const byCompany=new Map<string,typeof staff[number][]>();
 for(const one of staff)byCompany.set(one.company_id,[...(byCompany.get(one.company_id)??[]),one]);
 await owner.db.transaction(async tx=>{
  // Written as the owner with triggers off, as the scale fixture is: only readers run over these rows.
  await tx.execute(sql`set local session_replication_role = replica`);
  const [template]=await tx.insert(schema.attendanceWorkflowTemplate).values({tenantId:b.tenantId,companyId:b.companyId,code:'FX-OBP',name:'Fictional workflow',applicationType:'irregularity',priority:1,criteria:{} as never,
   stages:[{name:'Level 1',approvers:[]}] as never,version:1,lineageId:randomUUID()}).returning({id:schema.attendanceWorkflowTemplate.id});
  const rows=Array.from({length:WAITING+DECIDED},(_,i)=>{
   const who=staff[i%staff.length],near=byCompany.get(who.company_id)!,other=near[(i*3+1)%near.length],third=staff[(i+11)%staff.length],id=randomUUID(),waiting=i<WAITING;
   const asked=(p:typeof staff[number],slot:string)=>({kind:'specific_employee',slot,sourceIndex:0,employmentId:p.id,personId:p.person_id,userId:null,name:p.full_name});
   return{correction:{id,tenantId:b.tenantId,employmentId:who.id,attendanceDate:day(i),proposedCheckIn:'09:00:00',requestKind:'incomplete_entry' as const,status:(waiting?'pending':'approved') as 'pending'|'approved',createdAt:new Date(Date.now()-(i%45+1)*86_400_000)},
    request:{id,tenantId:b.tenantId,correctionId:id,employmentId:who.id,companyId:who.company_id,templateId:template.id,templateCode:'FX-OBP',templateName:'Fictional workflow',templateVersion:1,applicationType:'irregularity' as const,routingVersion:4 as const,
     stages:[{name:'Level 1',mode:i%3===0?'all_required':'any_one',sources:[],approvers:[asked(other,'0:0'),...(i%4===0?[asked(third,'0:1')]:[])]}] as never,currentStage:waiting?0:1,stageReachedAt:new Date(Date.now()-(i%45+1)*86_400_000)}};
  });
  for(let at=0;at<rows.length;at+=500){
   const part=rows.slice(at,at+500);
   await tx.insert(schema.attendanceCorrection).values(part.map(r=>r.correction));
   await tx.insert(schema.attendanceWorkflowRequest).values(part.map(r=>r.request));
  }
 });
 await owner.db.execute(sql`analyze public.attendance_correction, public.attendance_workflow_request, public.employment, public.person, public.company, public.role_assignment`);
},600_000);
afterAll(closeAll);

async function databaseCost(label:string,statements:readonly Captured[]){
 const measure=async()=>{const plans=await explainStatements(statements);expect(plans.filter(e=>e.error),label).toEqual([]);return plans;};
 const took=(e:ExplainedStatement)=>(e.executionMs??0)+(e.planningMs??0);
 let best=await measure();
 for(let i=0;i<2;i+=1){const again=await measure();best=best.map((e,at)=>took(again[at])<took(e)?again[at]:e);}
 for(const e of best)if((e.executionMs??0)>20)console.log('ON_BEHALF_EXPLAIN '+JSON.stringify({label,sql:e.sql.slice(0,120),executionMs:e.executionMs,planningMs:e.planningMs,jitMs:e.jitMs,hotspots:e.hotspots.slice(0,8)}));
 return{ms:Math.round(best.reduce((sum,e)=>sum+took(e),0)),pages:best.reduce((sum,e)=>sum+(e.buffers??0),0)};
}

it('11130: the waiting requests are found by their own index, and the page says the same without it',async()=>{
 const definition=async()=>(await owner.client<{indexdef:string}[]>`select indexdef from pg_indexes where schemaname='public' and indexname=${INDEX}`)[0]?.indexdef;
 const installed='CREATE INDEX attendance_workflow_request_waiting_idx ON public.attendance_workflow_request USING btree (tenant_id, company_id) WHERE (current_stage < jsonb_array_length(stages))';
 expect(await definition()).toBe(installed);
 const answers=async()=>{const out:Record<string,unknown>={};
  for(const persona of ['group','multi','single'] as const){const who=fixture.personas[persona] as SessionContext,all=(await attendanceOnBehalfPending(who,{filters:{}}))!;
   out[persona]={all,open:(await attendanceOnBehalfPending(who,{filters:{type:'irregularity',waiting:20},open:all.page.rows[0].employmentId}))!.opened};}
  return out;};
 const answered=await answers();
 const [{size}]=await owner.client<{size:number}[]>`select reltuples::int as size from pg_class where oid=${`public.${INDEX}`}::regclass`;
 // An estimate of the last ANALYZE: the decided ones are not in it.
 expect(size).toBeGreaterThan(WAITING*0.5);expect(size).toBeLessThan(WAITING*1.5);
 const who=fixture.personas.group as SessionContext,seen=await observeStatements(()=>attendanceOnBehalfPending(who,{filters:{}}));
 const nodes=(await explainStatements(seen.statements,200)).flatMap(e=>e.hotspots).filter(h=>h.relation==='attendance_workflow_request');
 expect(nodes.length).toBeGreaterThan(0);expect(nodes.filter(h=>h.node.startsWith('Seq Scan'))).toEqual([]);
 // The migration's helper leaves an index of a table this size to scripts/post-migrate-online.ts.
 expect(readFileSync('db/migrations/11130_attendance_requests_waiting.sql','utf8')).toContain("online_migration.index_or_defer('public.attendance_workflow_request', 'attendance_workflow_request_waiting_idx'");
 await owner.client.unsafe(`drop index public.${INDEX}`);
 try{expect(await answers()).toEqual(answered);}finally{await owner.client.unsafe(installed);await owner.client`analyze attendance_workflow_request`;}
 expect(await definition()).toBe(installed);
},600_000);

const FIRST='zz_attendance_visible_first',SWITCH=/set_config\('app\.attendance_visible_first'/;
it('11130: the rule that is asked first opens nothing, and spares the function of each request',async()=>{
 const rules=await owner.client<{tbl:string;name:string;cmd:string;permissive:boolean;roles:string;qual:string}[]>`select c.relname as tbl,p.polname as name,p.polcmd::text as cmd,p.polpermissive as permissive,
   (select string_agg(r.rolname,',') from pg_roles r where r.oid=any(p.polroles)) as roles,pg_get_expr(p.polqual,p.polrelid) as qual
  from pg_policy p join pg_class c on c.oid=p.polrelid where c.oid in ('public.attendance_workflow_request'::regclass,'public.attendance_correction'::regclass) order by 1,2`;
 // What it says after its own condition is, word for word, the rule on the visible people that attendance requests always had.
 const visible=rules.find(r=>r.name==='attendance_correction_rls')!.qual.slice(1);
 expect(visible).toContain('visible_employment_ids');
 expect(rules.find(r=>r.name==='attendance_workflow_request_read')!.qual.replace(/\s+/g,' ')).toContain('(employment_id = ANY (( SELECT app.visible_employment_ids() AS visible_employment_ids)::uuid[]))');
 for(const tbl of ['attendance_correction','attendance_workflow_request']){
  const own=rules.filter(r=>r.tbl===tbl),first=own.find(r=>r.name===FIRST)!;
  expect([first.cmd,first.permissive,first.roles],tbl).toEqual(['r',true,'ai_hr_app']);
  expect(first.qual.endsWith(` AND ${visible}`),first.qual).toBe(true);
  expect(first.qual.slice(0,-visible.length),tbl).toContain("current_setting('app.attendance_visible_first'::text, true)");
  // PostgreSQL asks the rules of a table in reverse order of their names.
  expect(own.map(r=>r.name).sort().at(-1),tbl).toBe(FIRST);
 }
 // A stand-in: the manager of a company handed over to them. They see its requests for that reason alone: nobody asked them, and
 // the people are not on their own list.
 const near=(await owner.client<{id:string}[]>`select id from employment where tenant_id=${b.tenantId} and company_id=${fixture.singleCompanyId} and terminated_on is null and employee_code ~ '^FX-[0-9]{4}$' order by employee_code`).map(r=>r.id);
 expect(near.length).toBeGreaterThan(3);
 const [chief,...people]=near,[person]=await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:'Fictional Stand-in',primaryEmail:`${randomUUID()}@fixture.test`}).returning({id:schema.person.id});
 const [post]=await owner.db.insert(schema.employment).values({tenantId:b.tenantId,personId:person.id,companyId:fixture.singleCompanyId,employeeCode:'FX-STAND',hiredOn:'2020-01-01'}).returning({id:schema.employment.id});
 const standInUser=await createAppUser(b.tenantId,person.id,'employee');
 await owner.db.insert(schema.reportingLine).values([...people.map(id=>({tenantId:b.tenantId,subordinateEmploymentId:id,managerEmploymentId:chief,lineType:'administrative' as const,validFrom:'2020-01-01'})),
  {tenantId:b.tenantId,subordinateEmploymentId:chief,managerEmploymentId:post.id,lineType:'delegate' as const,validFrom:'2020-01-01'}]);
 const standIn={...fixture.personas.single,userId:standInUser,personId:person.id,roles:['employee'],grants:[{role:'employee',companyId:null}]} as SessionContext;
 const [{ids:own}]=await withTenant(standIn,async tx=>[...await tx.execute<{ids:string[]}>(sql`select app.visible_employment_ids() as ids`)]);
 expect(own.filter(id=>near.includes(id)),'on the list of the stand-in').toEqual([]);
 // The same rows with the setting and without it, whoever asks: an administrator, an employee who may read next to nothing, a stand-in.
 const {group,multi,single}=fixture.personas,employee={...single,roles:['employee'],grants:[{role:'employee',companyId:null}]} as SessionContext;
 const ids=(await owner.client<{id:string}[]>`select id from attendance_workflow_request where current_stage<jsonb_array_length(stages) or id in (select id from attendance_workflow_request where current_stage=1 order by id limit 300)`).map(r=>r.id);
 const seen=async(who:SessionContext,on:boolean)=>withTenant(who,async tx=>{
  if(on)await tx.execute(sql`select set_config('app.attendance_visible_first','on',true)`);
  const list=sql`array(select jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))::uuid[]`,out:string[][]=[];
  for(const table of [sql`attendance_workflow_request`,sql`attendance_correction`])out.push((await tx.execute<{id:string}>(sql`select id from ${table} where id=any(${list}) order by id`)).map(r=>r.id));
  return out;});
 const counts:Record<string,number[]>={};
 for(const [name,who] of Object.entries({group,multi,single,employee,standIn})){
  const off=await seen(who,false),on=await seen(who,true);
  expect(on,name).toEqual(off);counts[name]=on.map(rows=>rows.length);
 }
 expect(counts.standIn[0],'requests of the people of that manager').toBeGreaterThan(0);
 expect(counts.group[0]).toBeGreaterThan(WAITING*0.9);expect(counts.employee[0]).toBeLessThan(counts.single[0]);expect(counts.single[0]).toBeLessThan(counts.group[0]);
 // What it saves, at group size: the same statement with the setting and without it.
 for(const [name,who] of Object.entries({group,multi})){
  const {statements}=await observeStatements(()=>attendanceOnBehalfPending(who,{filters:{}}));
  expect(statements.filter(e=>SWITCH.test(e.sql)),name).toHaveLength(1);
  const cost=async(list:readonly Captured[])=>{let best:{ms:number;pages:number;tables:Record<string,number>}|undefined;
   for(let i=0;i<3;i+=1){const plans=await explainStatements(list,400),last=plans.at(-1)!;expect(plans.filter(e=>e.error)).toEqual([]);
    const tables=Object.fromEntries(['attendance_workflow_request','attendance_correction'].map(t=>[t,Math.round(last.hotspots.filter(h=>h.relation===t).reduce((sum,h)=>sum+h.totalMs,0))]));
    if(!best||last.executionMs!<best.ms)best={ms:last.executionMs!,pages:last.buffers!,tables};}
   return best!;};
  const after=await cost(statements),before=await cost(statements.filter(e=>!SWITCH.test(e.sql)));
  // One request read by itself, as every other attendance read does without the setting: why it is not on for everybody.
  const one=(await observeStatements(()=>withTenant(who,tx=>tx.execute(sql`select id from attendance_workflow_request where id=${ids[0]}::uuid`)))).statements;
  const oneBefore=await cost(one),oneAfter=await cost([one[0],statements.find(e=>SWITCH.test(e.sql))!,...one.slice(1)]);
  console.log('ON_BEHALF_READ_RULES '+JSON.stringify({name,before,after,oneBefore,oneAfter}));
  expect(after.pages,`${name}: pages, ${before.pages} without the rule`).toBeLessThan(before.pages);
 }
},600_000);

it('the companies the caller may act for are those of the check made pair by pair, also through a company above',async()=>{
 const {multi,group,single}=fixture.personas;
 // A role of one company in turn: the group company, the six regions with companies under them, and three without.
 const callers:SessionContext[]=[group,multi,single,...fixture.companyIds.slice(0,10).map(companyId=>({...multi,grants:[{role:'hr_admin',companyId}]}) as SessionContext),{...multi,grants:[{role:'employee',companyId:null}]} as SessionContext];
 let most=0;
 for(const who of callers){
  const {found,pairs}=await withTenant(who,async tx=>({found:await permittedCompaniesTx(tx,who,'approve'),
   pairs:await tx.execute<{id:string;role:string}>(sql`select distinct c.id,given.role from company c join jsonb_to_recordset(${JSON.stringify(who.grants??(who.roles??[]).map(role=>({role,companyId:null})))}::jsonb) as given(role text,"companyId" uuid)
    on (given."companyId" is null or given."companyId"=c.id or app.is_company_descendant(c.id,given."companyId")) and app.has_role_for(given.role,c.id) where c.tenant_id=${b.tenantId}::uuid`)}));
  // With no override stored, these roles hold the permission by default.
  const expected=[...new Set([...pairs].filter(p=>['hr_admin','super_admin','manager'].includes(p.role)).map(p=>p.id))].sort();
  expect([...found].sort(),JSON.stringify(who.grants)).toEqual(expected);
  if(who.grants?.length===1&&who.grants[0].companyId)most=Math.max(most,found.length);
 }
 expect(most,'a role of a company counts for the companies under it').toBeGreaterThan(1);
},600_000);

it('one opening costs the same few statements for one company and for all of them, and stays inside its time',async()=>{
 const counts:Record<string,number[]>={list:[],open:[],review:[]};
 for(const persona of ['group','multi','single'] as const){
  const who=fixture.personas[persona] as SessionContext;state.session=who;
  const all=(await attendanceOnBehalfPending(who,{filters:{}}))!;
  expect(all.requests,persona).toBeGreaterThan(persona==='single'?0:WAITING*0.9);
  const approver=all.page.rows[0].employmentId,review=(await attendanceOnBehalfPending(who,{filters:{},open:approver}))!.opened!.rows[0].correctionId;
  for(const [step,query] of [['list',{}],['open',{open:approver}],['review',{open:approver,review}]] as const){
   const render=()=>serverTreeSnapshot(createElement(ApproveOnBehalfPage,{searchParams:Promise.resolve({...query} as Record<string,string>)}));
   await render();
   const observed=await observeStatements(render),{ms,pages}=await databaseCost(`${persona} ${step}`,observed.statements);
   console.log('ON_BEHALF_BUDGET '+JSON.stringify({persona,step,requests:all.requests,approvers:all.approvers,transactions:observed.transactions,statements:observed.statements.length,wallMs:Math.round(observed.ms),databaseMs:ms,databasePages:pages}));
   expect(JSON.stringify(observed.result),`${persona} ${step}`).toContain(step==='list'?'waiting':approver);
   expect(observed.transactions,`${persona} ${step} transactions`).toBeLessThanOrEqual(BUDGET[step].transactions);
   expect(observed.statements.length,`${persona} ${step} statements`).toBeLessThanOrEqual(BUDGET[step].statements);
   expect(pages,`${persona} ${step} pages read`).toBeGreaterThan(0);expect(pages,`${persona} ${step} pages read`).toBeLessThan(DB_PAGES);
   expect(ms,`${persona} ${step} database time`).toBeLessThan(DB_MS);
   counts[step].push(observed.statements.length);
  }
 }
 for(const [step,seen] of Object.entries(counts)){
  // The administrator of 71 companies and the one of a single company. The group's own costs a statement less.
  const [group,multi,single]=seen;expect(multi,`${step}: ${seen.join(', ')}`).toBe(single);expect(group).toBeLessThanOrEqual(single);
 }
},600_000);
