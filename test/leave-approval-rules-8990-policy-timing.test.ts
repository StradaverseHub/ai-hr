/** ADR 0181 access-rule timing evidence for migration 8990 (db/migrations/8990_leave_approval_rules.sql, board d2736b4c
 * part 2): the rules of the new table leave_approval_rule, timed with explain (analyze, buffers) on the fictional
 * 71-company / 1,000-employment group fixture (buildScaleFixture, test/helpers/ai-centre-scale-fixture.ts), with one rule
 * per company and one two-company rule per company pair (the single company paired with every other), all on one leave
 * type.
 *
 * THE RULES (the table is new, so there is no old text):
 *  - read:      `tenant_id = app.current_tenant_id()` (every session resolves its own chain);
 *  - supersede: `tenant_id = app.current_tenant_id() AND (SELECT app.is_admin()) AND company_ids <@ (SELECT
 *               app.admin_company_ids())` — both answers take no column of the row, so each runs once per statement as
 *               an InitPlan, never once per row.
 * The statements timed are the ones the tab 5 service runs (core/leave-approval-rules.ts): the leave type's current
 * rules, and the supersede UPDATE, captured with observeStatements under each persona's own identity statement and
 * re-run in the application role in a rolled-back transaction, for the group administrator over all 71 companies, the
 * administrator granted all 71 companies one by one, and a company-scoped administrator over their one company.
 * For every plan it asserts the rows are exactly the authorised ones (non-vacuous; compared with an independent owner
 * count), no node over the table loops more than once, every InitPlan runs once, and execution, planning and shared
 * buffers stay within PLAN_LIMITS. Every plan is printed as one `POLICY_TIMING_8990 {json}` line. All names are invented. */
import {randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {client,withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {isIdentityStatement,observeStatements,type Captured} from './helpers/statement-observer';

/** Ceilings per statement (ms on the CI runner, EXPLAIN ANALYZE overhead included; shared buffers of the whole
 * statement). Set generously for the first CI measurement; to be lowered to the measured values with room for variance. */
const PLAN_LIMITS={executionMs:150,planningMs:300,buffers:3000};

let b:Base,fixture:ScaleFixture,templateId:string;
/** Every current rule: its company list. */
const rules=new Map<string,string[]>();

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 await setModule(b.tenantId,'leave','active');
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 const [template]=await owner.db.insert(schema.leaveApprovalTemplate).values({tenantId:b.tenantId,name:'Fictional Timing Template',
  levels:[{kind:'direct_manager',employmentId:null,alternates:[]}]}).returning({id:schema.leaveApprovalTemplate.id});
 templateId=template.id;
 const others=fixture.companyIds.filter(id=>id!==fixture.singleCompanyId);
 const lists:string[][]=[...fixture.companyIds.map(id=>[id]),...others.map(id=>[fixture.singleCompanyId,id])];
 const inserted=await owner.db.insert(schema.leaveApprovalRule).values(lists.map((companyIds,i)=>({tenantId:b.tenantId,lineageId:randomUUID(),version:1,
  leaveTypeId:b.annualLeaveTypeId,companyIds,priority:i+1,criteria:i%3===0?{departmentIds:[b.deptA]}:{},templateId})))
  .returning({id:schema.leaveApprovalRule.id,companyIds:schema.leaveApprovalRule.companyIds});
 for(const r of inserted)rules.set(r.id,r.companyIds);
 expect(rules.size).toBe(fixture.companyIds.length*2-1);
 await owner.client.unsafe('analyze public.leave_approval_rule, public.company, public.app_user, public.role_assignment');
},300_000);
afterAll(closeAll);

type PlanNode={'Node Type':string;'Relation Name'?:string;'Index Name'?:string;'Subplan Name'?:string;
 'Actual Rows'?:number;'Actual Loops'?:number;'Shared Hit Blocks'?:number;'Shared Read Blocks'?:number;Filter?:string;Plans?:PlanNode[]};
type Explained={plan:PlanNode;executionMs:number;planningMs:number;profile:{role:string;bypass:boolean;rowSecurity:string;jit:string}};
/** The SQLSTATE anywhere in an error's cause chain (drizzle wraps the driver's error). */
function sqlState(error:unknown):string|null{
 for(let depth=0,value=error;depth<8&&value&&typeof value==='object';depth++){const e=value as {code?:unknown;cause?:unknown};if(typeof e.code==='string')return e.code;value=e.cause;}
 return null;
}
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
function expectBounded(label:string,explained:Explained,minInitPlans:number){
 expect(explained.profile,`${label} runs as the application role under row security`).toEqual({role:'ai_hr_app',bypass:false,rowSecurity:'on',jit:'off'});
 const all=nodes(explained.plan);
 const tableNodes=all.filter(n=>n['Relation Name']==='leave_approval_rule');
 const initPlans=all.filter(n=>/^InitPlan/.test(n['Subplan Name']??''));
 const buffers=(explained.plan['Shared Hit Blocks']??0)+(explained.plan['Shared Read Blocks']??0);
 console.log('POLICY_TIMING_8990 '+JSON.stringify({label,executionMs:Math.round(explained.executionMs*100)/100,planningMs:Math.round(explained.planningMs*100)/100,buffers,
  nodes:all.map(n=>({node:n['Node Type'],relation:n['Relation Name']??n['Index Name']??null,subplan:n['Subplan Name']??null,rows:n['Actual Rows']??0,loops:n['Actual Loops']??0,filter:n.Filter?n.Filter.slice(0,240):null}))}));
 expect(tableNodes.length,`${label}: the plan reads leave_approval_rule`).toBeGreaterThan(0);
 expect(Math.max(...tableNodes.map(n=>n['Actual Loops']??0)),`${label}: the table is scanned once`).toBeLessThanOrEqual(1);
 expect(initPlans.length,`${label}: the rule's answers are InitPlans`).toBeGreaterThanOrEqual(minInitPlans);
 if(initPlans.length)expect(Math.max(...initPlans.map(n=>n['Actual Loops']??0)),`${label}: every InitPlan runs once`).toBeLessThanOrEqual(1);
 expect(explained.executionMs,`${label}: execution ms`).toBeLessThanOrEqual(PLAN_LIMITS.executionMs);
 expect(explained.planningMs,`${label}: planning ms`).toBeLessThanOrEqual(PLAN_LIMITS.planningMs);
 expect(buffers,`${label}: shared buffers`).toBeLessThanOrEqual(PLAN_LIMITS.buffers);
}
const personas=():[string,SessionContext,readonly string[]][]=>[
 ['group administrator, all 71 companies',fixture.personas.group,fixture.companyIds],
 ['administrator granted all 71 companies',fixture.personas.multi,fixture.companyIds],
 ['company-scoped administrator, one company',fixture.personas.single,[fixture.singleCompanyId]],
];
const mineOf=(companyIds:readonly string[])=>[...rules].filter(([,c])=>c.every(id=>companyIds.includes(id))).map(([id])=>id).sort();

describe('8990 leave_approval_rule rules at group scale (71 companies, 141 rules on one leave type)',()=>{
 it('every administrator reads the leave type\'s current rules in one bounded statement',async()=>{
  const READ=/from "leave_approval_rule"|from leave_approval_rule/i;
  for(const [label,ctx] of personas()){
   const observed=await observeStatements(()=>withTenant(ctx,tx=>tx.select({id:schema.leaveApprovalRule.id}).from(schema.leaveApprovalRule)
    .where(sql`${schema.leaveApprovalRule.leaveTypeId} = ${b.annualLeaveTypeId} and ${schema.leaveApprovalRule.supersededAt} is null`)));
   expect(observed.result.map(r=>r.id).sort(),label).toEqual([...rules.keys()].sort());
   const {identity,statement}=statementOf(observed,READ);
   const explained=await explainWarm(identity,statement);
   expectBounded(`rule read | ${label}`,explained,0);
  }
 },300_000);

 it('an administrator supersedes exactly the rules all of whose companies are theirs, the answers as InitPlans',async()=>{
  const UPDATE=/update "leave_approval_rule"|update leave_approval_rule/i;
  for(const [label,ctx,companyIds] of personas()){
   const expected=mineOf(companyIds);
   expect(expected.length,`${label}: non-vacuous`).toBeGreaterThan(0);
   let touched:string[]=[];
   const observed=await observeStatements(()=>withTenant(ctx,async tx=>{
    touched=(await tx.update(schema.leaveApprovalRule).set({supersededAt:sql`now()`})
     .where(sql`${schema.leaveApprovalRule.leaveTypeId} = ${b.annualLeaveTypeId} and ${schema.leaveApprovalRule.supersededAt} is null`)
     .returning({id:schema.leaveApprovalRule.id})).map(r=>r.id);
    throw ROLLBACK;
   }).catch(error=>{if(error!==ROLLBACK)throw error;}));
   expect(touched.sort(),label).toEqual(expected);
   const {identity,statement}=statementOf(observed,UPDATE);
   const explained=await explainWarm(identity,statement);
   expectBounded(`rule supersede | ${label}`,explained,2);
  }
  // Non-vacuous narrowing: the company-scoped administrator cannot touch the two-company rules.
  expect(mineOf([fixture.singleCompanyId]).length).toBe(1);
  expect(mineOf(fixture.companyIds).length).toBe(rules.size);
  const [{n}]=Array.from(await owner.db.execute<{n:number}>(sql`select count(*)::int as n from leave_approval_rule where superseded_at is null`));
  expect(n,'every supersede was rolled back').toBe(rules.size);
 },300_000);

 it('a company-scoped administrator cannot insert a rule naming another company',async()=>{
  const other=fixture.companyIds.find(id=>id!==fixture.singleCompanyId)!;
  const insert=(companyIds:string[])=>withTenant(fixture.personas.single,async tx=>{
   await tx.insert(schema.leaveApprovalRule).values({tenantId:b.tenantId,lineageId:randomUUID(),version:1,leaveTypeId:b.annualLeaveTypeId,
    companyIds,priority:9000,criteria:{},templateId});
   throw ROLLBACK;
  });
  await expect(insert([fixture.singleCompanyId])).rejects.toBe(ROLLBACK);
  const refused=await insert([fixture.singleCompanyId,other]).then(()=>null,(error:unknown)=>error);
  expect(sqlState(refused),'row security refuses the other company').toBe('42501');
 },120_000);
});
