/** ADR 0181 access-rule timing evidence for migration 10130 (db/migrations/10130_support_tickets.sql, board 773bab8f):
 * the read rules of the four Support Tickets tables a screen reads (support_ticket, support_ticket_message,
 * support_ticket_attachment, support_ticket_event), timed with explain (analyze, buffers) on the fictional 71-company /
 * 1,000-employment group fixture (buildScaleFixture, test/helpers/ai-centre-scale-fixture.ts), with two submitted tickets
 * on every staffed company, each with a reply, an internal note, a file on each, and a history row for everyone and one
 * for the desk.
 *
 * THE RULES (one shape for all four tables; there is no old text, the tables are new):
 *   tenant_id = app.current_tenant_id() AND ((<the writer's own rows> AND reporter_user_id = (SELECT app.current_user_id()))
 *     OR ((SELECT app.principal_snapshot_current()) AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[])))
 * No function takes a column of the row, so every answer runs once per statement as an InitPlan, never once per row.
 * The writer's branch excludes drafts nowhere (a draft is its writer's), internal notes, their files and desk-only history.
 *
 * Timed for the group administrator over all 71 companies, the administrator granted all 71 companies one by one, a
 * company-scoped administrator over their one company, and the writer (a plain employee login). For every plan it asserts
 * the rows are exactly the authorised ones (non-vacuous; compared with an independent owner query), no node over the
 * table loops more than once, every InitPlan runs once, and execution, planning and shared buffers stay within
 * PLAN_LIMITS. Every plan is printed as one `POLICY_TIMING_10130 {json}` line. All names are invented. */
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

let b:Base,fixture:ScaleFixture,writer:SessionContext;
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
 await owner.client.unsafe(`analyze ${TABLES.map(t=>'public.'+t).join(', ')}, public.company, public.app_user, public.role_assignment`);
},300_000);
afterAll(closeAll);

type PlanNode={'Node Type':string;'Relation Name'?:string;'Index Name'?:string;'Subplan Name'?:string;
 'Actual Rows'?:number;'Actual Loops'?:number;'Shared Hit Blocks'?:number;'Shared Read Blocks'?:number;Filter?:string;Plans?:PlanNode[]};
type Explained={plan:PlanNode;executionMs:number;planningMs:number;profile:{role:string;bypass:boolean;rowSecurity:string;jit:string}};
const nodes=(n:PlanNode):PlanNode[]=>[n,...(n.Plans??[]).flatMap(nodes)];
type Connection=Awaited<ReturnType<typeof client.reserve>>;
async function explainRolledBack(connection:Connection,identity:Captured,statement:Captured):Promise<Explained>{
 await connection.unsafe('begin');
 try{
  await connection.unsafe(identity.sql,identity.params as never[]);
  const [profile]=await connection.unsafe(`select current_user as role,(select rolbypassrls from pg_roles where rolname=current_user) as bypass,
   current_setting('row_security') as "rowSecurity",current_setting('jit') as jit`) as unknown as Explained['profile'][];
  const rows=await connection.unsafe(`explain (analyze, buffers, format json) ${statement.sql}`,statement.params as never[]);
  const plan=(rows[0] as Record<string,unknown>)['QUERY PLAN'] as [{Plan:PlanNode;'Execution Time':number;'Planning Time':number}];
  return {plan:plan[0].Plan,executionMs:plan[0]['Execution Time'],planningMs:plan[0]['Planning Time'],profile};
 }finally{await connection.unsafe('rollback');}
}
const buffersOf=(explained:Explained)=>(explained.plan['Shared Hit Blocks']??0)+(explained.plan['Shared Read Blocks']??0);
const MEASURED_RUNS=3;
/** A rolled-back warm-up, then always three measured runs on the SAME reserved connection; the middle buffer count is judged.
 * A pooled connection's first use also pays its catalog and plan-cache misses (about 4,520 buffers instead of 1,297, same
 * plan: probe 51531507721), and the pool rotates, so an unreserved measurement could land on a connection the warm-up never
 * touched (gate 51522811286: 4,566). A rule that really reads more does so in every run. The limits are unchanged. */
async function explainWarm(identity:Captured,statement:Captured){
 const connection=await client.reserve();
 try{
  await explainRolledBack(connection,identity,statement);
  const runs:Explained[]=[];
  for(let run=0;run<MEASURED_RUNS;run++)runs.push(await explainRolledBack(connection,identity,statement));
  console.log('POLICY_TIMING_10130_RUNS '+JSON.stringify(runs.map(buffersOf)));
  return runs.sort((x,y)=>buffersOf(x)-buffersOf(y))[(MEASURED_RUNS-1)/2]!;
 }finally{connection.release();}
}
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
 const buffers=buffersOf(explained);
 console.log('POLICY_TIMING_10130 '+JSON.stringify({label,executionMs:Math.round(explained.executionMs*100)/100,planningMs:Math.round(explained.planningMs*100)/100,buffers,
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

describe('10130 Support Tickets read rules at group scale (71 companies, two tickets per staffed company)',()=>{
 it('an administrator reads exactly the rows of their companies, internal notes included, in one bounded statement',async()=>{
  for(const table of TABLES){
   for(const [label,ctx,companyIds] of [
    ['group administrator, all 71 companies',fixture.personas.group,fixture.companyIds],
    ['administrator granted all 71 companies',fixture.personas.multi,fixture.companyIds],
    ['company-scoped administrator, one company',fixture.personas.single,[fixture.singleCompanyId]],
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

 it('an employee who wrote nothing reads no row of any table',async()=>{
  const [person]=await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:'Fictional Bystander',primaryEmail:`${randomUUID()}@fixture.test`}).returning({id:schema.person.id});
  const [u]=await owner.db.insert(schema.appUser).values({tenantId:b.tenantId,workosUserId:`user_${randomUUID()}`,personId:person.id}).returning({id:schema.appUser.id});
  await owner.db.insert(schema.roleAssignment).values({tenantId:b.tenantId,appUserId:u.id,companyId:null,role:'employee'});
  const bystander:SessionContext={...await entitledCtx(b,['employee']),userId:u.id,personId:person.id,roles:['employee'],grants:[{role:'employee',companyId:null}]};
  for(const table of TABLES)expect(await readAll(bystander,table),table).toEqual([]);
 },120_000);
});
