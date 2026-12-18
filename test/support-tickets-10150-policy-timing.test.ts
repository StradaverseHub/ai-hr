/** ADR 0181 access-rule timing evidence for migration 10150 (db/migrations/10150_support_ticket_answer_access.sql,
 * board 132ddc4b): the desk branches of the Support Tickets read rules move from app.admin_company_ids() (the 10130 text)
 * to app.support_desk_company_ids() ("Answer support tickets", company scope). Timed with explain (analyze, buffers) on
 * the fictional 71-company / 1,000-employment group fixture (buildScaleFixture, test/helpers/ai-centre-scale-fixture.ts),
 * with the same tickets as the 10130 evidence: two submitted tickets on every staffed company, each with a reply, an
 * internal note, a file on each, and a history row for everyone and one for the desk.
 *
 * OLD RULE (10130): ... OR ((SELECT app.principal_snapshot_current()) AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]))
 * NEW RULE (10150): ... OR ((SELECT app.principal_snapshot_current()) AND company_id = ANY ((SELECT app.support_desk_company_ids())::uuid[]))
 * Same shape: no function takes a column of the row, so the desk's companies are one InitPlan per statement, never one
 * call per row. The old rule's answers are the same rows for the three HR administrator personas (the permission is
 * granted to HR administrators on day one), so each plan is checked against the independent owner answer and its
 * timing printed beside the 10130 ceiling (PLAN_LIMITS, unchanged).
 *
 * Timed for the group administrator over all 71 companies, the administrator granted all 71 companies one by one, a
 * company-scoped administrator over their one company, a plain employee given the permission by a custom role for one
 * company, and the writer. Then the permission is taken from the HR administrator role and the multi-company
 * administrator reads no desk row. Every plan is printed as one `POLICY_TIMING_10150 {json}` line. All names are invented. */
import {randomUUID} from 'node:crypto';
import {asc,eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {client,withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {closeAll,entitledCtx,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {isIdentityStatement,observeStatements,type Captured} from './helpers/statement-observer';

/** Ceilings per statement (ms on the CI runner, EXPLAIN ANALYZE overhead included; shared buffers of the whole
 * statement). Set generously for the first CI measurement; to be lowered to the measured values with room for variance. */
const PLAN_LIMITS={executionMs:150,planningMs:300,buffers:4000};
const TABLES=['support_ticket','support_ticket_message','support_ticket_attachment','support_ticket_event'] as const;
type Table=(typeof TABLES)[number];

let b:Base,fixture:ScaleFixture,writer:SessionContext,helper:SessionContext;
const company=new Map<Table,Map<string,string>>();
const writerVisible=new Map<Table,Set<string>>();

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 const active=new Set(fixture.activeEmploymentIds);
 const staffed=[...new Set((await owner.db.select({id:schema.employment.id,companyId:schema.employment.companyId}).from(schema.employment)
  .where(eq(schema.employment.tenantId,b.tenantId)).orderBy(asc(schema.employment.id))).filter(e=>active.has(e.id)).map(e=>e.companyId))];
 expect(staffed).toContain(fixture.singleCompanyId);
 const [person]=await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:'Fictional Ticket Writer',primaryEmail:`${randomUUID()}@fixture.test`}).returning({id:schema.person.id});
 const [u]=await owner.db.insert(schema.appUser).values({tenantId:b.tenantId,workosUserId:`user_${randomUUID()}`,personId:person.id}).returning({id:schema.appUser.id});
 await owner.db.insert(schema.roleAssignment).values({tenantId:b.tenantId,appUserId:u.id,companyId:null,role:'employee'});
 writer={...await entitledCtx(b,['employee']),userId:u.id,personId:person.id,roles:['employee'],grants:[{role:'employee',companyId:null}]};
 // A plain employee login given "Answer support tickets" by a custom role, for the single company only.
 const [helperPerson]=await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:'Fictional Ticket Helper',primaryEmail:`${randomUUID()}@fixture.test`}).returning({id:schema.person.id});
 const [hu]=await owner.db.insert(schema.appUser).values({tenantId:b.tenantId,workosUserId:`user_${randomUUID()}`,personId:helperPerson.id}).returning({id:schema.appUser.id});
 await owner.db.insert(schema.roleAssignment).values({tenantId:b.tenantId,appUserId:hu.id,companyId:null,role:'employee'});
 helper={...await entitledCtx(b,['employee']),userId:hu.id,personId:helperPerson.id,roles:['employee'],grants:[{role:'employee',companyId:null}]};
 const [{initialized}]=await owner.db.execute<{initialized:boolean}>(sql`select coalesce((select initialized from access_configuration where tenant_id=${b.tenantId}::uuid),false) as initialized`);
 expect(initialized,'the fixture tenant has its Access configuration installed').toBe(true);
 const helperGroup=randomUUID();
 await owner.db.execute(sql`insert into access_group(id,tenant_id,name) values(${helperGroup}::uuid,${b.tenantId}::uuid,'Fictional Ticket Helpers')`);
 await owner.db.execute(sql`insert into access_group_grant(tenant_id,group_id,capability_id) values(${b.tenantId}::uuid,${helperGroup}::uuid,'support.ticket.answer')`);
 await owner.db.execute(sql`insert into access_membership(tenant_id,group_id,user_id,company_id) values(${b.tenantId}::uuid,${helperGroup}::uuid,${hu.id}::uuid,${fixture.singleCompanyId}::uuid)`);
 const desk=fixture.personas.group.userId!;
 // Two submitted tickets per staffed company (the guard trigger numbers them), all written by the one writer.
 await owner.db.execute(sql`insert into support_ticket (tenant_id, company_id, reporter_user_id, category, module_code, subject, description, status)
  select ${b.tenantId}::uuid, c, ${u.id}::uuid, 'how_to', 'leave', 'Fictional question ' || n || '.' || g, 'Fictional description', 'new'
  from unnest(${`{${staffed.join(',')}}`}::uuid[]) with ordinality s(c, n) cross join generate_series(1, 2) g`);
 await owner.db.execute(sql`insert into support_ticket_message (tenant_id, ticket_id, company_id, reporter_user_id, kind, author_user_id, body)
  select t.tenant_id, t.id, t.company_id, t.reporter_user_id, k.kind, case when k.kind = 'reply' then t.reporter_user_id else ${desk}::uuid end,
   'Fictional ' || k.kind
  from support_ticket t cross join (values ('reply'), ('internal_note')) k(kind) where t.tenant_id = ${b.tenantId}::uuid`);
 await owner.db.execute(sql`insert into support_ticket_attachment (tenant_id, ticket_id, company_id, reporter_user_id, message_id, message_kind,
   file_name, content_type, size_bytes, content, sha256, uploaded_by)
  select m.tenant_id, m.ticket_id, m.company_id, m.reporter_user_id, m.id, m.kind, 'fictional-screen.png', 'image/png', 12, f.content,
   encode(sha256(f.content), 'hex'), m.author_user_id
  from support_ticket_message m cross join (select decode('89504e470d0a1a0a00000000', 'hex') as content) f where m.tenant_id = ${b.tenantId}::uuid`);
 await owner.db.execute(sql`insert into support_ticket_event (tenant_id, ticket_id, company_id, reporter_user_id, kind, visibility, actor_user_id)
  select t.tenant_id, t.id, t.company_id, t.reporter_user_id, k.kind, k.visibility, case when k.visibility = 'all' then t.reporter_user_id else ${desk}::uuid end
  from support_ticket t cross join (values ('submitted', 'all'), ('note_added', 'desk')) k(kind, visibility) where t.tenant_id = ${b.tenantId}::uuid`);
 // The independent answers, read as the owner.
 const writerRule:Record<Table,string>={
  support_ticket:'true',support_ticket_message:"kind = 'reply'",support_ticket_attachment:"message_kind <> 'internal_note'",support_ticket_event:"visibility = 'all'",
 };
 for(const table of TABLES){
  const rows=await owner.client.unsafe(`select id, company_id, (${writerRule[table]}) as writer from public.${table} where tenant_id = $1`,[b.tenantId]) as unknown as {id:string;company_id:string;writer:boolean}[];
  company.set(table,new Map(rows.map(r=>[r.id,r.company_id])));
  writerVisible.set(table,new Set(rows.filter(r=>r.writer).map(r=>r.id)));
 }
 expect(company.get('support_ticket')!.size).toBe(staffed.length*2);
 await owner.client.unsafe(`analyze ${TABLES.map(t=>'public.'+t).join(', ')}, public.company, public.app_user, public.role_assignment, public.access_group, public.access_group_grant, public.access_membership, public.access_user_override`);
},300_000);
afterAll(closeAll);

type PlanNode={'Node Type':string;'Relation Name'?:string;'Index Name'?:string;'Subplan Name'?:string;
 'Actual Rows'?:number;'Actual Loops'?:number;'Shared Hit Blocks'?:number;'Shared Read Blocks'?:number;Filter?:string;Plans?:PlanNode[]};
type Explained={plan:PlanNode;executionMs:number;planningMs:number;profile:{role:string;bypass:boolean;rowSecurity:string;jit:string}};
const nodes=(n:PlanNode):PlanNode[]=>[n,...(n.Plans??[]).flatMap(nodes)];
const ROLLBACK=new Error('rolled back on purpose');

async function explainRolledBack(identity:Captured,statement:Captured):Promise<Explained>{
 let out:Explained|undefined;
 await client.begin(async tx=>{
  await tx.unsafe(identity.sql,identity.params as never[]);
  const [profile]=await tx.unsafe(`select current_user as role,(select rolbypassrls from pg_roles where rolname=current_user) as bypass,
   current_setting('row_security') as "rowSecurity",current_setting('jit') as jit`) as unknown as Explained['profile'][];
  const rows=await tx.unsafe(`explain (analyze, buffers, format json) ${statement.sql}`,statement.params as never[]);
  const plan=(rows[0] as Record<string,unknown>)['QUERY PLAN'] as [{Plan:PlanNode;'Execution Time':number;'Planning Time':number}];
  out={plan:plan[0].Plan,executionMs:plan[0]['Execution Time'],planningMs:plan[0]['Planning Time'],profile};
  throw ROLLBACK;
 }).catch(error=>{if(error!==ROLLBACK)throw error;});
 return out!;
}
/** A rolled-back warm-up, then the measured run: the first run in a session also pays catalog and plan-cache misses. */
async function explainWarm(identity:Captured,statement:Captured){await explainRolledBack(identity,statement);return explainRolledBack(identity,statement);}
function statementOf(observed:{statements:Captured[]},match:RegExp):{identity:Captured;statement:Captured}{
 const index=observed.statements.findIndex(s=>match.test(s.sql));
 expect(index,`a statement matching ${match}`).toBeGreaterThan(0);
 const identity=[...observed.statements.slice(0,index)].reverse().find(s=>isIdentityStatement(s.sql));
 expect(identity,'its identity statement').toBeTruthy();
 return {identity:identity!,statement:observed.statements[index]};
}
function expectBounded(label:string,table:Table,explained:Explained){
 expect(explained.profile,`${label} runs as the application role under row security`).toEqual({role:'ai_hr_app',bypass:false,rowSecurity:'on',jit:'off'});
 const all=nodes(explained.plan);
 const tableNodes=all.filter(n=>n['Relation Name']===table);
 const initPlans=all.filter(n=>/^InitPlan/.test(n['Subplan Name']??''));
 const buffers=(explained.plan['Shared Hit Blocks']??0)+(explained.plan['Shared Read Blocks']??0);
 console.log('POLICY_TIMING_10150 '+JSON.stringify({label,executionMs:Math.round(explained.executionMs*100)/100,planningMs:Math.round(explained.planningMs*100)/100,buffers,
  nodes:all.map(n=>({node:n['Node Type'],relation:n['Relation Name']??n['Index Name']??null,subplan:n['Subplan Name']??null,rows:n['Actual Rows']??0,loops:n['Actual Loops']??0,filter:n.Filter?n.Filter.slice(0,240):null}))}));
 expect(tableNodes.length,`${label}: the plan reads ${table}`).toBeGreaterThan(0);
 expect(Math.max(...tableNodes.map(n=>n['Actual Loops']??0)),`${label}: the table is scanned once`).toBeLessThanOrEqual(1);
 expect(initPlans.length,`${label}: the rule's answers are InitPlans`).toBeGreaterThanOrEqual(2);
 expect(Math.max(...initPlans.map(n=>n['Actual Loops']??0)),`${label}: every InitPlan runs once`).toBeLessThanOrEqual(1);
 expect(explained.executionMs,`${label}: execution ms`).toBeLessThanOrEqual(PLAN_LIMITS.executionMs);
 expect(explained.planningMs,`${label}: planning ms`).toBeLessThanOrEqual(PLAN_LIMITS.planningMs);
 expect(buffers,`${label}: shared buffers`).toBeLessThanOrEqual(PLAN_LIMITS.buffers);
}
const readAll=(ctx:SessionContext,table:Table)=>withTenant(ctx,tx=>tx.execute<{id:string}>(sql`select id from ${sql.raw('public.'+table)} order by id`)).then(rows=>Array.from(rows).map(r=>r.id));
const deskExpected=(table:Table,companyIds:readonly string[])=>[...company.get(table)!].filter(([,c])=>companyIds.includes(c)).map(([id])=>id).sort();

describe('10150 Support Tickets desk read rules at group scale (71 companies, two tickets per staffed company)',()=>{
 it('whoever answers reads exactly the rows of their companies, internal notes included, in one bounded statement',async()=>{
  for(const table of TABLES){
   for(const [label,ctx,companyIds] of [
    ['group administrator, all 71 companies',fixture.personas.group,fixture.companyIds],
    ['administrator granted all 71 companies',fixture.personas.multi,fixture.companyIds],
    ['company-scoped administrator, one company',fixture.personas.single,[fixture.singleCompanyId]],
    ['custom role, one company',helper,[fixture.singleCompanyId]],
   ] as [string,SessionContext,readonly string[]][]){
    const observed=await observeStatements(()=>readAll(ctx,table));
    const expected=deskExpected(table,companyIds);
    expect(expected.length,`${table} | ${label}: non-vacuous`).toBeGreaterThan(0);
    expect([...observed.result].sort(),`${table} | ${label}`).toEqual(expected);
    const {identity,statement}=statementOf(observed,new RegExp(`from public\\.${table}\\b`,'i'));
    const explained=await explainWarm(identity,statement);
    expect(explained.plan['Actual Rows'],label).toBe(expected.length);
    expectBounded(`${table} | ${label}`,table,explained);
   }
   expect(deskExpected(table,fixture.companyIds).length).toBeGreaterThan(deskExpected(table,[fixture.singleCompanyId]).length);
  }
 },600_000);

 it('the writer reads every own ticket, but never an internal note, its file or a desk-only history row',async()=>{
  for(const table of TABLES){
   const observed=await observeStatements(()=>readAll(writer,table));
   const expected=[...writerVisible.get(table)!].sort();
   expect(expected.length,`${table}: non-vacuous`).toBeGreaterThan(0);
   expect([...observed.result].sort(),table).toEqual(expected);
   if(table!=='support_ticket')expect(expected.length,`${table}: the writer's rule hides the desk's half`).toBe(company.get(table)!.size/2);
   const {identity,statement}=statementOf(observed,new RegExp(`from public\\.${table}\\b`,'i'));
   const explained=await explainWarm(identity,statement);
   expect(explained.plan['Actual Rows']).toBe(expected.length);
   expectBounded(`${table} | writer`,table,explained);
  }
 },300_000);

 it('taken from the HR administrator role, the multi-company administrator reads no desk row, still in one bounded statement',async()=>{
  await owner.db.execute(sql`update access_group_grant a set retired_at=now() from access_group g
   where g.id=a.group_id and g.tenant_id=${b.tenantId}::uuid and g.legacy_key='hr_admin' and a.capability_id='support.ticket.answer' and a.retired_at is null`);
  try{
   for(const table of TABLES){
    const observed=await observeStatements(()=>readAll(fixture.personas.multi,table));
    expect(observed.result,table).toEqual([]);
    const {identity,statement}=statementOf(observed,new RegExp(`from public\\.${table}\\b`,'i'));
    const explained=await explainWarm(identity,statement);
    expect(explained.plan['Actual Rows']).toBe(0);
    expectBounded(`${table} | revoked multi-company administrator`,table,explained);
   }
  }finally{
   await owner.db.execute(sql`update access_group_grant a set retired_at=null from access_group g
    where g.id=a.group_id and g.tenant_id=${b.tenantId}::uuid and g.legacy_key='hr_admin' and a.capability_id='support.ticket.answer'`);
  }
 },300_000);

 it('an employee who wrote nothing reads no row of any table',async()=>{
  const [person]=await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:'Fictional Bystander',primaryEmail:`${randomUUID()}@fixture.test`}).returning({id:schema.person.id});
  const [u]=await owner.db.insert(schema.appUser).values({tenantId:b.tenantId,workosUserId:`user_${randomUUID()}`,personId:person.id}).returning({id:schema.appUser.id});
  await owner.db.insert(schema.roleAssignment).values({tenantId:b.tenantId,appUserId:u.id,companyId:null,role:'employee'});
  const bystander:SessionContext={...await entitledCtx(b,['employee']),userId:u.id,personId:person.id,roles:['employee'],grants:[{role:'employee',companyId:null}]};
  for(const table of TABLES)expect(await readAll(bystander,table),table).toEqual([]);
 },120_000);
});
