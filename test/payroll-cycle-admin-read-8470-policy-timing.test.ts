/** ADR 0181 access-rule timing evidence for migration 8470 (db/migrations/8470_payroll_cycle_admin_read.sql, board
 * 3a58ec92): payroll_cycle's read rule, timed with explain (analyze, buffers) on the fictional 71-company /
 * 1,000-employment group fixture (buildScaleFixture, test/helpers/ai-centre-scale-fixture.ts), with six cycles per company
 * (426 rows), the fixture's sixty processed runs naming their company's Monthly cycle, and ten payslips per run.
 *
 * OLD RULE TEXT: `tenant_id = app.current_tenant_id()` — no function call and no subquery, so it costs a plain filter on
 * every row of the tenant; it is not re-timed. The new text adds
 *   `company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[]) OR id = ANY ((SELECT app.payroll_own_payslip_cycle_ids())::uuid[])`,
 * two owner definers with no row column argument, each read once per statement (an InitPlan), never once per row. The
 * new text is timed alone and held to absolute bounds, and every InitPlan must run exactly once.
 *
 * Each statement is the product's own text, captured with observeStatements, run in the application role under the
 * persona's own identity statement, in a transaction that is rolled back:
 *  - Payroll Process's one set-based cycle read (core/payroll-cycle.ts listPayrollCyclesForCompanies, active cycles of
 *    the screen's companies): the group administrator over all 71 companies, the administrator granted all 71 companies
 *    one by one, and a company-scoped administrator over their one company;
 *  - an employee's read of the cycles of their own payslips (the same reader over the six payroll companies).
 * For every plan it asserts the rows are the authorised ones (non-vacuous, compared with an independent owner query),
 * no node over payroll_cycle loops more than once, every InitPlan runs once, and execution, planning and shared buffers
 * stay within PLAN_LIMITS. Every plan is printed as one `POLICY_TIMING_8470 {json}` line. All names are invented. */
import {randomUUID} from 'node:crypto';
import {and,asc,eq,inArray,isNull} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {client,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {listPayrollCyclesForCompanies} from '../core/payroll-cycle';
import {closeAll,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {isIdentityStatement,observeStatements,type Captured} from './helpers/statement-observer';

/** Ceilings per statement (ms on the CI runner, EXPLAIN ANALYZE overhead included; shared buffers of the whole
 * statement). Set generously for the first CI measurement; to be lowered to the measured values with room for variance. */
const PLAN_LIMITS={executionMs:150,planningMs:300,buffers:3000};
const CYCLES:{name:string;code:string;runType:'regular'|'off_cycle'|'bonus'|'adjustment';archived?:boolean}[]=[
 {name:'Fictional Monthly',code:'FM',runType:'regular'},{name:'Fictional Bonus',code:'FB',runType:'bonus'},
 {name:'Fictional Mid-Month',code:'FMM',runType:'off_cycle'},{name:'Fictional Advance',code:'FA',runType:'off_cycle'},
 {name:'Fictional Adjustment',code:'FADJ',runType:'adjustment'},{name:'Fictional Retired',code:'FR',runType:'off_cycle',archived:true},
];

let b:Base,fixture:ScaleFixture,employee:SessionContext,payrollCompanies:string[]=[];

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 await setModule(b.tenantId,'payroll','active');
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 await owner.db.insert(schema.payrollCycle).values(fixture.companyIds.flatMap(companyId=>CYCLES.map(c=>({tenantId:b.tenantId,companyId,name:c.name,code:c.code,runType:c.runType,
  ...(c.archived?{archivedAt:new Date('2026-01-01T00:00:00Z')}:{})}))));
 // The fixture's processed runs (six payroll companies, ten months) name their company's Monthly cycle, and pay ten people each.
 const runs=await owner.db.select({id:schema.payrollBatch.id,companyId:schema.payrollBatch.companyId}).from(schema.payrollBatch)
  .where(eq(schema.payrollBatch.tenantId,b.tenantId)).orderBy(asc(schema.payrollBatch.id));
 payrollCompanies=[...new Set(runs.map(r=>r.companyId))].sort();
 expect(payrollCompanies).toHaveLength(6);
 const monthly=new Map((await owner.db.select({id:schema.payrollCycle.id,companyId:schema.payrollCycle.companyId}).from(schema.payrollCycle)
  .where(and(eq(schema.payrollCycle.tenantId,b.tenantId),eq(schema.payrollCycle.runType,'regular')))).map(r=>[r.companyId,r.id]));
 // The fixture's own staff only: the three administrator personas are employed at the group company and stay unpaid, so
 // their reads show no own-payslip cycle.
 const fixtureStaff=new Set(fixture.employmentIds);
 const staff=(await owner.db.select({id:schema.employment.id,personId:schema.employment.personId,companyId:schema.employment.companyId}).from(schema.employment)
  .where(and(eq(schema.employment.tenantId,b.tenantId),inArray(schema.employment.companyId,payrollCompanies))).orderBy(asc(schema.employment.id)))
  .filter(e=>fixtureStaff.has(e.id));
 const slips:(typeof schema.payslip.$inferInsert)[]=[];
 for(const run of runs){
  await owner.db.update(schema.payrollBatch).set({payrollCycleId:monthly.get(run.companyId)!}).where(eq(schema.payrollBatch.id,run.id));
  for(const e of staff.filter(s=>s.companyId===run.companyId).slice(0,10))
   slips.push({tenantId:b.tenantId,batchId:run.id,employmentId:e.id,basicSalary:'3000.00',grossPay:'3000.00',statutory:{},totalDeductions:'0.00',netPay:'3000.00',employerCost:'3000.00'});
 }
 for(let i=0;i<slips.length;i+=500)await owner.db.insert(schema.payslip).values(slips.slice(i,i+500));
 // An employee login for the first paid person of the first payroll company.
 const paid=staff.find(s=>s.companyId===payrollCompanies[0])!;
 const [u]=await owner.db.insert(schema.appUser).values({tenantId:b.tenantId,workosUserId:`user_${randomUUID()}`,personId:paid.personId}).returning({id:schema.appUser.id});
 await owner.db.insert(schema.roleAssignment).values({tenantId:b.tenantId,appUserId:u.id,companyId:null,role:'employee'});
 employee={...await entitledCtx(b,['employee']),userId:u.id,personId:paid.personId,roles:['employee'],grants:[{role:'employee',companyId:null}]};
 await owner.client.unsafe('analyze public.payroll_cycle, public.payroll_batch, public.payslip, public.employment, public.app_user, public.company');
},300_000);
afterAll(closeAll);

type PlanNode={'Node Type':string;'Relation Name'?:string;'Index Name'?:string;'Subplan Name'?:string;'Parent Relationship'?:string;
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
 const cycleNodes=all.filter(n=>n['Relation Name']==='payroll_cycle');
 const initPlans=all.filter(n=>/^InitPlan/.test(n['Subplan Name']??''));
 const buffers=(explained.plan['Shared Hit Blocks']??0)+(explained.plan['Shared Read Blocks']??0);
 console.log('POLICY_TIMING_8470 '+JSON.stringify({label,executionMs:Math.round(explained.executionMs*100)/100,planningMs:Math.round(explained.planningMs*100)/100,buffers,
  nodes:all.map(n=>({node:n['Node Type'],relation:n['Relation Name']??n['Index Name']??null,subplan:n['Subplan Name']??null,rows:n['Actual Rows']??0,loops:n['Actual Loops']??0,filter:n.Filter?n.Filter.slice(0,240):null}))}));
 expect(cycleNodes.length,`${label}: the plan reads payroll_cycle`).toBeGreaterThan(0);
 expect(Math.max(...cycleNodes.map(n=>n['Actual Loops']??0)),`${label}: payroll_cycle is scanned once`).toBeLessThanOrEqual(1);
 // Both rule answers are InitPlans, each run once for the statement (never once per row).
 expect(initPlans.length,`${label}: the rule's answers are InitPlans`).toBeGreaterThanOrEqual(2);
 expect(Math.max(...initPlans.map(n=>n['Actual Loops']??0)),`${label}: every InitPlan runs once`).toBeLessThanOrEqual(1);
 expect(explained.executionMs,`${label}: execution ms`).toBeLessThanOrEqual(PLAN_LIMITS.executionMs);
 expect(explained.planningMs,`${label}: planning ms`).toBeLessThanOrEqual(PLAN_LIMITS.planningMs);
 expect(buffers,`${label}: shared buffers`).toBeLessThanOrEqual(PLAN_LIMITS.buffers);
}
/** Active cycles of `companyIds`, independently, in the reader's order. */
async function expectedActive(companyIds:readonly string[]){
 return (await owner.db.select({id:schema.payrollCycle.id}).from(schema.payrollCycle)
  .where(and(eq(schema.payrollCycle.tenantId,b.tenantId),inArray(schema.payrollCycle.companyId,[...companyIds]),isNull(schema.payrollCycle.archivedAt)))
  .orderBy(asc(schema.payrollCycle.sortOrder),asc(schema.payrollCycle.name),asc(schema.payrollCycle.id))).map(r=>r.id);
}
const CYCLE_READ=/from "payroll_cycle"/i;

describe('8470 payroll_cycle read rule at group scale (71 companies, 426 cycles, 600 payslips)',()=>{
 it('Payroll Process\'s one cycle read is bounded for a group, an all-companies and a company-scoped administrator',async()=>{
  for(const [label,ctx,companyIds] of [
   ['group administrator, all 71 companies',fixture.personas.group,fixture.companyIds],
   ['administrator granted all 71 companies',fixture.personas.multi,fixture.companyIds],
   ['company-scoped administrator, one company',fixture.personas.single,[fixture.singleCompanyId]],
  ] as [string,SessionContext,readonly string[]][]){
   const observed=await observeStatements(()=>listPayrollCyclesForCompanies(ctx,[...companyIds],{activeOnly:true}));
   const expected=await expectedActive(companyIds);
   expect(expected.length,label).toBe(companyIds.length*5);
   expect(observed.result.map(r=>r.id),label).toEqual(expected);
   const {identity,statement}=statementOf(observed,CYCLE_READ);
   const explained=await explainWarm(identity,statement);
   expect(explained.plan['Actual Rows'],label).toBe(expected.length);
   expectBounded(`payroll process | ${label}`,explained);
  }
  // Non-vacuous refusal: the company-scoped administrator asking for every company reads only their own.
  const narrowed=await listPayrollCyclesForCompanies(fixture.personas.single,[...fixture.companyIds],{activeOnly:true});
  expect(narrowed.map(r=>r.id)).toEqual(await expectedActive([fixture.singleCompanyId]));
 },300_000);

 it('an employee reads only the cycles of their own payslips, in one bounded statement',async()=>{
  const observed=await observeStatements(()=>listPayrollCyclesForCompanies(employee,payrollCompanies));
  const own=(await owner.db.select({id:schema.payrollCycle.id}).from(schema.payrollCycle)
   .where(and(eq(schema.payrollCycle.companyId,payrollCompanies[0]),eq(schema.payrollCycle.runType,'regular')))).map(r=>r.id);
  expect(own).toHaveLength(1);
  expect(observed.result.map(r=>r.id)).toEqual(own);
  const {identity,statement}=statementOf(observed,CYCLE_READ);
  const explained=await explainWarm(identity,statement);
  expect(explained.plan['Actual Rows']).toBe(1);
  expectBounded('own payslips | employee',explained);
 },300_000);
});
