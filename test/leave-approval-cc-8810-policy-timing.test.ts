/** ADR 0181 access-rule timing evidence for migration 8810 (db/migrations/8810_leave_approval_cc.sql, board d2736b4c):
 * the read rule of the new table leave_approval_cc_delivery, timed with explain (analyze, buffers) on the fictional
 * 71-company / 1,000-employment group fixture (buildScaleFixture, test/helpers/ai-centre-scale-fixture.ts), with one
 * leave request on every staffed company and five queued CC rows per request.
 *
 * THE RULE: `tenant_id = app.current_tenant_id() AND (SELECT app.principal_snapshot_current())
 *            AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[])`.
 * Both functions take no column of the row, so each runs once per statement as an InitPlan, never once per row. There
 * is no old text: the table is new. It is the first rule to call app.admin_company_ids(), which migration 7360
 * (7360_audit_trail_company_scope.sql) defines, so this file is also 7360's timing evidence: the function is timed here,
 * inside a rule, at group scale.
 *
 * No screen reads this table yet (the email sweep claims through an owner function), so the statement timed is the plain
 * read an administrator's session would run, captured with observeStatements under each persona's own identity
 * statement and re-run in the application role in a rolled-back transaction:
 *  - the group administrator over all 71 companies, the administrator granted all 71 companies one by one, and a
 *    company-scoped administrator over their one company.
 * For every plan it asserts the rows are exactly the authorised ones (non-vacuous; compared with an independent owner
 * query), no node over the table loops more than once, every InitPlan runs once, and execution, planning and shared
 * buffers stay within PLAN_LIMITS. Every plan is printed as one `POLICY_TIMING_8810 {json}` line. All names are invented. */
import {randomUUID} from 'node:crypto';
import {asc,eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {client,withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {closeAll,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {isIdentityStatement,observeStatements,type Captured} from './helpers/statement-observer';

/** Ceilings per statement (ms on the CI runner, EXPLAIN ANALYZE overhead included; shared buffers of the whole
 * statement). Set generously for the first CI measurement; to be lowered to the measured values with room for variance. */
const PLAN_LIMITS={executionMs:150,planningMs:300,buffers:3000};
const PER_REQUEST=5;

let b:Base,fixture:ScaleFixture;
const companyOfRow=new Map<string,string>();

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 await setModule(b.tenantId,'leave','active');
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 const active=new Set(fixture.activeEmploymentIds);
 const staff=(await owner.db.select({id:schema.employment.id,companyId:schema.employment.companyId}).from(schema.employment)
  .where(eq(schema.employment.tenantId,b.tenantId)).orderBy(asc(schema.employment.id))).filter(e=>active.has(e.id));
 const byCompany=new Map<string,string[]>();
 for(const e of staff)byCompany.set(e.companyId,[...(byCompany.get(e.companyId)??[]),e.id]);
 expect(byCompany.has(fixture.singleCompanyId),'the company-scoped administrator\'s company has staff').toBe(true);
 const recipientUser=fixture.personas.group.userId!;
 let n=0;
 for(const [companyId,employments] of byCompany){
  const applicant=employments[0];
  const [request]=await owner.db.insert(schema.leaveRequest).values({tenantId:b.tenantId,employmentId:applicant,leaveTypeId:b.annualLeaveTypeId,
   startDate:'2026-12-01',endDate:'2026-12-01',days:'1'}).returning({id:schema.leaveRequest.id});
  // An inert event type: the 8810 trigger queues only the six leave decision events, so these rows are seeded below.
  const [event]=await owner.db.insert(schema.domainEvent).values({tenantId:b.tenantId,aggregateType:'leave-request',aggregateId:request.id,
   eventType:'fixture.cc-timing-seed',actorType:'system',payload:{}}).returning({id:schema.domainEvent.id,sequence:schema.domainEvent.sequence});
  // Recipients: other staff of the same company where there are enough, else any active staff (unique per event).
  const pool=[...employments.slice(1),...staff.map(s=>s.id).filter(id=>id!==applicant)];
  const recipients=[...new Set(pool)].slice(0,PER_REQUEST);
  const rows=await owner.db.execute<{id:string}>(sql`insert into leave_approval_cc_delivery
   (tenant_id,leave_request_id,company_id,source_event_id,source_sequence,address,recipient_employment_id,recipient_user_id,message,status)
   select ${b.tenantId}::uuid,${request.id}::uuid,${companyId}::uuid,${event.id}::uuid,${event.sequence}::bigint,
    'fictional-cc-'||${n}::int||'-'||r.ord||'@fixture.test',r.id,${recipientUser}::uuid,'{}'::jsonb,
    case when r.ord%2=0 then 'sent' else 'pending' end
   from unnest(${`{${recipients.join(',')}}`}::uuid[]) with ordinality r(id,ord) returning id`);
  for(const row of Array.from(rows))companyOfRow.set(row.id,companyId);
  n++;
 }
 expect(companyOfRow.size).toBe(byCompany.size*PER_REQUEST);
 await owner.client.unsafe('analyze public.leave_approval_cc_delivery, public.company, public.app_user, public.role_assignment');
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
function expectBounded(label:string,explained:Explained){
 expect(explained.profile,`${label} runs as the application role under row security`).toEqual({role:'ai_hr_app',bypass:false,rowSecurity:'on',jit:'off'});
 const all=nodes(explained.plan);
 const tableNodes=all.filter(n=>n['Relation Name']==='leave_approval_cc_delivery');
 const initPlans=all.filter(n=>/^InitPlan/.test(n['Subplan Name']??''));
 const buffers=(explained.plan['Shared Hit Blocks']??0)+(explained.plan['Shared Read Blocks']??0);
 console.log('POLICY_TIMING_8810 '+JSON.stringify({label,executionMs:Math.round(explained.executionMs*100)/100,planningMs:Math.round(explained.planningMs*100)/100,buffers,
  nodes:all.map(n=>({node:n['Node Type'],relation:n['Relation Name']??n['Index Name']??null,subplan:n['Subplan Name']??null,rows:n['Actual Rows']??0,loops:n['Actual Loops']??0,filter:n.Filter?n.Filter.slice(0,240):null}))}));
 expect(tableNodes.length,`${label}: the plan reads leave_approval_cc_delivery`).toBeGreaterThan(0);
 expect(Math.max(...tableNodes.map(n=>n['Actual Loops']??0)),`${label}: the table is scanned once`).toBeLessThanOrEqual(1);
 // The two rule answers are InitPlans, each run once for the statement (never once per row).
 expect(initPlans.length,`${label}: the rule's answers are InitPlans`).toBeGreaterThanOrEqual(2);
 expect(Math.max(...initPlans.map(n=>n['Actual Loops']??0)),`${label}: every InitPlan runs once`).toBeLessThanOrEqual(1);
 expect(explained.executionMs,`${label}: execution ms`).toBeLessThanOrEqual(PLAN_LIMITS.executionMs);
 expect(explained.planningMs,`${label}: planning ms`).toBeLessThanOrEqual(PLAN_LIMITS.planningMs);
 expect(buffers,`${label}: shared buffers`).toBeLessThanOrEqual(PLAN_LIMITS.buffers);
}
const READ=/from leave_approval_cc_delivery/i;
const readAll=(ctx:SessionContext)=>withTenant(ctx,tx=>tx.execute<{id:string}>(sql`select id from leave_approval_cc_delivery order by id`)).then(rows=>Array.from(rows).map(r=>r.id));
const expectedFor=(companyIds:readonly string[])=>[...companyOfRow].filter(([,c])=>companyIds.includes(c)).map(([id])=>id).sort();

describe('8810 leave_approval_cc_delivery read rule at group scale (71 companies, one request per staffed company)',()=>{
 it('an administrator reads exactly the rows of their companies, in one bounded statement',async()=>{
  for(const [label,ctx,companyIds] of [
   ['group administrator, all 71 companies',fixture.personas.group,fixture.companyIds],
   ['administrator granted all 71 companies',fixture.personas.multi,fixture.companyIds],
   ['company-scoped administrator, one company',fixture.personas.single,[fixture.singleCompanyId]],
  ] as [string,SessionContext,readonly string[]][]){
   const observed=await observeStatements(()=>readAll(ctx));
   const expected=expectedFor(companyIds);
   expect(expected.length,`${label}: non-vacuous`).toBeGreaterThan(0);
   expect([...observed.result].sort(),label).toEqual(expected);
   const {identity,statement}=statementOf(observed,READ);
   const explained=await explainWarm(identity,statement);
   expect(explained.plan['Actual Rows'],label).toBe(expected.length);
   expectBounded(`cc read | ${label}`,explained);
  }
  // Non-vacuous narrowing: the group administrator reads rows the company-scoped administrator cannot.
  expect(expectedFor(fixture.companyIds).length).toBeGreaterThan(expectedFor([fixture.singleCompanyId]).length);
 },300_000);

 it('an employee without an administrator grant reads no row',async()=>{
  // A plain employee login in the single company: the rule's admin set is empty.
  const [person]=await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:'Fictional Plain Employee',primaryEmail:`${randomUUID()}@fixture.test`}).returning({id:schema.person.id});
  const [u]=await owner.db.insert(schema.appUser).values({tenantId:b.tenantId,workosUserId:`user_${randomUUID()}`,personId:person.id}).returning({id:schema.appUser.id});
  await owner.db.insert(schema.roleAssignment).values({tenantId:b.tenantId,appUserId:u.id,companyId:null,role:'employee'});
  const employee:SessionContext={...await entitledCtx(b,['employee']),userId:u.id,personId:person.id,roles:['employee'],grants:[{role:'employee',companyId:null}]};
  expect(await readAll(employee)).toEqual([]);
 },120_000);
});
