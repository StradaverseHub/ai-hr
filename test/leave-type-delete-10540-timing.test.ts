/** ADR 0181 access-rule timing evidence for migration 10540 (db/migrations/10540_leave_type_delete_rule.sql, board a32e894e
 * revision 4): the restrictive DELETE rule of leave_type, the DELETE rule of leave_approval_rule, and the two answers the
 * delete rule asks, timed with explain (analyze, buffers) on the fictional 71-company / 1,000-employment group fixture
 * (buildScaleFixture, test/helpers/ai-centre-scale-fixture.ts) with 60,000 ledger rows and 12,000 applications of another
 * leave type, and 141 approval rule versions on the type asked about.
 *
 * THE RULES. leave_type: `(SELECT app.is_admin())`, beside the tenant rule of 0002. leave_approval_rule: 8990's supersede
 * rule word for word, `tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin()) AND company_ids <@ (SELECT
 * app.admin_company_ids())`. No answer takes a column of the row, so each runs once per statement as an InitPlan.
 *
 * The statements timed are the ones core/leave-type-delete.ts and deleteLeaveType (core/admin.ts) run, captured with
 * observeStatements under each persona's own identity statement and re-run in the application role in a rolled-back
 * transaction, for the group administrator, the administrator granted all 71 companies one by one, and a company-scoped
 * administrator. For every plan: the rows are exactly the authorised ones, no node over the table loops more than once,
 * every InitPlan runs once, and execution, planning and shared buffers stay within PLAN_LIMITS. The dialog's whole question
 * is a fixed number of statements. Every plan is printed as one `POLICY_TIMING_10540 {json}` line. All names are invented. */
import {randomUUID} from 'node:crypto';
import {eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {client,withTenant,type SessionContext,type Tx} from '../db/client';
import * as schema from '../db/schema';
import {leaveTypeDeleteCheck} from '../core/leave-type-delete';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {isIdentityStatement,observeStatements,type Captured} from './helpers/statement-observer';

/** Ceilings per statement (ms on the CI runner, EXPLAIN ANALYZE overhead included; shared buffers of the whole
 * statement). The answers read every history table once for a type nobody used, which no index serves: `factsMs` holds that. */
const PLAN_LIMITS={executionMs:150,factsMs:600,planningMs:300,buffers:3000};

let b:Base,fixture:ScaleFixture,typeId:string;
/** Every approval rule version of the type: its company list. */
const rules=new Map<string,string[]>();

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 const [type]=await owner.db.insert(schema.leaveType).values({tenantId:b.tenantId,code:'FICT_10540',name:'Fictional Unused Leave',paid:true}).returning({id:schema.leaveType.id});
 typeId=type.id;
 const [template]=await owner.db.insert(schema.leaveApprovalTemplate).values({tenantId:b.tenantId,name:'Fictional Timing Template',
  levels:[{kind:'direct_manager',employmentId:null,alternates:[]}]}).returning({id:schema.leaveApprovalTemplate.id});
 const others=fixture.companyIds.filter(id=>id!==fixture.singleCompanyId);
 const lists:string[][]=[...fixture.companyIds.map(id=>[id]),...others.map(id=>[fixture.singleCompanyId,id])];
 const inserted=await owner.db.insert(schema.leaveApprovalRule).values(lists.map((companyIds,i)=>({tenantId:b.tenantId,lineageId:randomUUID(),version:1,
  leaveTypeId:typeId,companyIds,priority:i+1,criteria:{},templateId:template.id,supersededAt:i%2?new Date():null})))
  .returning({id:schema.leaveApprovalRule.id,companyIds:schema.leaveApprovalRule.companyIds});
 for(const r of inserted)rules.set(r.id,r.companyIds);
 expect(rules.size).toBe(fixture.companyIds.length*2-1);
 await owner.db.execute(sql`insert into leave_ledger (tenant_id,employment_id,leave_type_id,entry_type,days,effective_on,reason)
  select e.tenant_id,e.id,${b.annualLeaveTypeId}::uuid,'adjustment',1,date '2025-01-01'+g,'fictional' from employment e cross join generate_series(1,60) g
  where e.tenant_id=${b.tenantId}::uuid`);
 await owner.db.execute(sql`insert into leave_request (tenant_id,employment_id,leave_type_id,start_date,end_date,days,status)
  select e.tenant_id,e.id,${b.annualLeaveTypeId}::uuid,date '2025-01-01'+g,date '2025-01-01'+g,1,'cancelled' from employment e cross join generate_series(1,12) g
  where e.tenant_id=${b.tenantId}::uuid`);
 await owner.client.unsafe('analyze public.leave_approval_rule, public.leave_type, public.leave_ledger, public.leave_request, public.company, public.app_user, public.role_assignment');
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
async function explainWarm(identity:Captured,statement:Captured){await explainRolledBack(identity,statement);return explainRolledBack(identity,statement);}
function statementOf(observed:{statements:Captured[]},match:RegExp):{identity:Captured;statement:Captured}{
 const index=observed.statements.findIndex(s=>match.test(s.sql));
 expect(index,`a statement matching ${match}`).toBeGreaterThan(0);
 const identity=[...observed.statements.slice(0,index)].reverse().find(s=>isIdentityStatement(s.sql));
 expect(identity,'its identity statement').toBeTruthy();
 return {identity:identity!,statement:observed.statements[index]};
}
function expectBounded(label:string,explained:Explained,o:{table:string|null;initPlans:number;executionMs?:number}){
 expect(explained.profile,`${label} runs as the application role under row security`).toEqual({role:'ai_hr_app',bypass:false,rowSecurity:'on',jit:'off'});
 const all=nodes(explained.plan);
 const initPlans=all.filter(n=>/^InitPlan/.test(n['Subplan Name']??''));
 const buffers=(explained.plan['Shared Hit Blocks']??0)+(explained.plan['Shared Read Blocks']??0);
 console.log('POLICY_TIMING_10540 '+JSON.stringify({label,executionMs:Math.round(explained.executionMs*100)/100,planningMs:Math.round(explained.planningMs*100)/100,buffers,
  nodes:all.map(n=>({node:n['Node Type'],relation:n['Relation Name']??n['Index Name']??null,subplan:n['Subplan Name']??null,rows:n['Actual Rows']??0,loops:n['Actual Loops']??0,filter:n.Filter?n.Filter.slice(0,240):null}))}));
 if(o.table){
  const tableNodes=all.filter(n=>n['Relation Name']===o.table);
  expect(tableNodes.length,`${label}: the plan reads ${o.table}`).toBeGreaterThan(0);
  expect(Math.max(...tableNodes.map(n=>n['Actual Loops']??0)),`${label}: the table is scanned once`).toBeLessThanOrEqual(1);
 }
 expect(initPlans.length,`${label}: the rule's answers are InitPlans`).toBeGreaterThanOrEqual(o.initPlans);
 if(initPlans.length)expect(Math.max(...initPlans.map(n=>n['Actual Loops']??0)),`${label}: every InitPlan runs once`).toBeLessThanOrEqual(1);
 expect(explained.executionMs,`${label}: execution ms`).toBeLessThanOrEqual(o.executionMs??PLAN_LIMITS.executionMs);
 expect(explained.planningMs,`${label}: planning ms`).toBeLessThanOrEqual(PLAN_LIMITS.planningMs);
 if(o.table)expect(buffers,`${label}: shared buffers`).toBeLessThanOrEqual(PLAN_LIMITS.buffers);
}
const personas=():[string,SessionContext,readonly string[]][]=>[
 ['group administrator, all 71 companies',fixture.personas.group,fixture.companyIds],
 ['administrator granted all 71 companies',fixture.personas.multi,fixture.companyIds],
 ['company-scoped administrator, one company',fixture.personas.single,[fixture.singleCompanyId]],
];
const mineOf=(companyIds:readonly string[])=>[...rules].filter(([,c])=>c.every(id=>companyIds.includes(id))).map(([id])=>id).sort();
/** Run a delete under the persona and roll it back, keeping what it returned and the statements it sent. */
async function rolledBack(ctx:SessionContext,work:(tx:Tx)=>Promise<{id:string}[]>){
 let removed:string[]=[];
 const observed=await observeStatements(()=>withTenant(ctx,async tx=>{removed=(await work(tx)).map(r=>r.id);throw ROLLBACK;}).catch(error=>{if(error!==ROLLBACK)throw error;}));
 return {removed:removed.sort(),observed};
}

describe('10540 delete rules at group scale (71 companies, 141 rule versions, 60,000 ledger rows)',()=>{
 it('an administrator removes exactly the rule versions all of whose companies are theirs, the answers as InitPlans',async()=>{
  for(const [label,ctx,companyIds] of personas()){
   const expected=mineOf(companyIds);
   expect(expected.length,`${label}: non-vacuous`).toBeGreaterThan(0);
   const {removed,observed}=await rolledBack(ctx,tx=>tx.delete(schema.leaveApprovalRule).where(eq(schema.leaveApprovalRule.leaveTypeId,typeId)).returning({id:schema.leaveApprovalRule.id}));
   expect(removed,label).toEqual(expected);
   const {identity,statement}=statementOf(observed,/delete from "leave_approval_rule"/i);
   expectBounded(`rule remove | ${label}`,await explainWarm(identity,statement),{table:'leave_approval_rule',initPlans:2});
  }
  expect(mineOf([fixture.singleCompanyId]).length,'the company-scoped administrator reaches only its own rule').toBe(1);
  const [{n}]=Array.from(await owner.db.execute<{n:number}>(sql`select count(*)::int as n from leave_approval_rule`));
  expect(n,'every removal was rolled back').toBe(rules.size);
 },300_000);

 it('a leave type is removed by an administrator, one row, the administrator asked once',async()=>{
  const [bare]=await owner.db.insert(schema.leaveType).values({tenantId:b.tenantId,code:'FICT_BARE_10540',name:'Fictional Bare Leave',paid:true}).returning({id:schema.leaveType.id});
  for(const [label,ctx] of personas()){
   const {removed,observed}=await rolledBack(ctx,tx=>tx.delete(schema.leaveType).where(eq(schema.leaveType.id,bare.id)).returning({id:schema.leaveType.id}));
   expect(removed,label).toEqual([bare.id]);
   const {identity,statement}=statementOf(observed,/delete from "leave_type"/i);
   // The execution time includes the foreign keys' own checks of every table that names a leave type.
   expectBounded(`leave type delete | ${label}`,await explainWarm(identity,statement),{table:'leave_type',initPlans:1,executionMs:PLAN_LIMITS.factsMs});
  }
 },300_000);

 it('the dialog asks a fixed number of statements, whatever the number of rules, records and companies',async()=>{
  const FACTS=/leave_type_record_kinds/i;
  const counts=new Set<number>();
  for(const [label,ctx] of personas()){
   const observed=await observeStatements(()=>leaveTypeDeleteCheck(ctx,{leaveTypeId:typeId}));
   expect(observed.result?.blockers,label).toEqual(ctx===fixture.personas.single?['approvalRules']:[]);
   const {identity,statement}=statementOf(observed,FACTS);
   expectBounded(`delete facts | ${label}`,await explainWarm(identity,statement),{table:null,initPlans:0,executionMs:PLAN_LIMITS.factsMs});
   counts.add(observed.statements.filter(s=>!isIdentityStatement(s.sql)).length);
  }
  console.log('POLICY_TIMING_10540 '+JSON.stringify({label:'delete dialog statements',counts:[...counts]}));
  expect(Math.max(...counts)).toBeLessThanOrEqual(12);
 },300_000);
});
