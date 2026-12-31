/** Board 80f9d462 — who gets only a part of the year's leave, at group scale: ADR 0181 access-rule timing evidence for migration 11160
 * (db/migrations/11160_leave_type_proration_rule.sql), on the fictional 71-company group fixture (buildScaleFixture,
 * test/helpers/ai-centre-scale-fixture.ts) with 1,000 employments.
 *
 * THE RULES (the table is new, so there is no old text):
 *  - read:   `tenant_id = (SELECT app.current_tenant_id())`;
 *  - insert: the same AND `(SELECT app.is_admin())`. No change and no delete rule, and no grant for either.
 * No answer takes a column of the row, so each runs once per statement as an InitPlan, never once per row.
 *
 * THE DATA: 40 leave types in the fixture's tenant with 25 rules each (a tick changed every other month for four years, far more than
 * anybody does), and a second tenant with as much, written as the owner.
 *
 * For the group administrator, an administrator granted all 71 companies one by one, and a company-scoped administrator, the read of
 * Leave Policy, the read every leave calculation makes of all leave types, and the statements of a save are captured and re-run in the
 * application role under the persona's own identity statement in a rolled-back transaction with explain (analyze, buffers): exact
 * answers, no per-row `app.` call on the table, every InitPlan once, execution, planning and buffers within PLAN_LIMITS. Every plan is
 * printed as `POLICY_TIMING_11160 {json}`. All names are invented. */
import {asc,eq} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {leaveTypeRuleColumns} from '../core/leave';
import {saveLeaveTypeProration} from '../core/leave-type-proration';
import {listLeaveTypeApplicationRules} from '../core/read';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {isIdentityStatement,observeStatements,type Captured} from './helpers/statement-observer';
import {explainSteady} from './helpers/steady-explain';

/** Ceilings per statement (ms on the CI runner, EXPLAIN ANALYZE overhead included; shared buffers of the whole statement). `every`: all
 * 1,000 rules of the tenant with its leave types. The room above what is measured is for a busy runner. */
const PLAN_LIMITS:Record<'one'|'every'|'write',{executionMs:number;planningMs:number;buffers:number}>={
 one:{executionMs:20,planningMs:20,buffers:200},
 every:{executionMs:60,planningMs:20,buffers:1500},
 write:{executionMs:20,planningMs:20,buffers:50},
};
const TABLE='leave_type_proration_rule';
const TYPES=40,RULES=25;
type Persona='group'|'multi'|'single';
const PERSONAS:readonly Persona[]=['group','multi','single'];
type Seeded={id:string;name:string}[];

let b:Base,other:Base,fixture:ScaleFixture,mine:Seeded,theirs:Seeded;

/** The first rule is the database's own, from today. The 24 others came before it, every other month. */
async function seedRules(tenantId:string):Promise<Seeded>{
 const types=await owner.db.insert(schema.leaveType).values(Array.from({length:TYPES},(_,i)=>({tenantId,code:`FICT_${String(i).padStart(2,'0')}`,
  name:`Fictional Leave ${String(i).padStart(2,'0')}`,paid:true,accrualMethod:'grant_on_hire_prorated'})))
  .returning({id:schema.leaveType.id,name:schema.leaveType.name});
 types.sort((x,y)=>x.name<y.name?-1:1);
 await owner.client`insert into leave_type_proration_rule (tenant_id, leave_type_id, prorate_joiners, prorate_leavers, keeps_full_days, effective_from, saved_at)
  select ${tenantId}::uuid, t.id, i % 2 = 0, true, false, date '2022-01-01' + i * 60, timestamptz '2022-01-01T00:00:00Z' + i * interval '60 days'
  from leave_type t, generate_series(0, ${RULES-2}::int) i where t.tenant_id = ${tenantId}::uuid and t.code like 'FICT_%'`;
 return types;
}

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 other=await seedBase();
 mine=await seedRules(b.tenantId);theirs=await seedRules(other.tenantId);
 await owner.client.unsafe('analyze public.leave_type_proration_rule, public.leave_type');
},600_000);
afterAll(async()=>{await closeAll();});

const personaCtx=(persona:Persona):SessionContext=>({...fixture.personas[persona]});
const rowsOf=(leaveTypeId:string)=>owner.db.select().from(schema.leaveTypeProrationRule).where(eq(schema.leaveTypeProrationRule.leaveTypeId,leaveTypeId))
 .orderBy(asc(schema.leaveTypeProrationRule.effectiveFrom),asc(schema.leaveTypeProrationRule.savedAt));

type PlanNode={'Node Type':string;'Relation Name'?:string;'Index Name'?:string;'Subplan Name'?:string;
 'Actual Rows'?:number;'Actual Loops'?:number;'Shared Hit Blocks'?:number;'Shared Read Blocks'?:number;Filter?:string;'Index Cond'?:string;Plans?:PlanNode[]};
const nodes=(n:PlanNode):PlanNode[]=>[n,...(n.Plans??[]).flatMap(nodes)];

function statementOf(observed:{statements:Captured[]},match:RegExp):{identity:Captured;statement:Captured}{
 const index=observed.statements.findIndex(s=>match.test(s.sql));
 expect(index,`a statement matching ${match}`).toBeGreaterThan(0);
 const identity=[...observed.statements.slice(0,index)].reverse().find(s=>isIdentityStatement(s.sql));
 expect(identity,'its identity statement').toBeTruthy();
 return {identity:identity!,statement:observed.statements[index]};
}
async function expectBounded(label:string,kind:keyof typeof PLAN_LIMITS,captured:{identity:Captured;statement:Captured}){
 const explained=await explainSteady<PlanNode>(captured.identity,captured.statement);
 expect(explained.profile,`${label} runs as the application role under row security`).toEqual({role:'ai_hr_app',bypass:false,rowSecurity:'on',jit:'off'});
 const all=nodes(explained.plan);
 const tableNodes=all.filter(n=>n['Relation Name']===TABLE||(n['Index Name']??'').startsWith(TABLE));
 const initPlans=all.filter(n=>/^InitPlan/.test(n['Subplan Name']??''));
 const buffers=(explained.plan['Shared Hit Blocks']??0)+(explained.plan['Shared Read Blocks']??0);
 console.log('POLICY_TIMING_11160 '+JSON.stringify({label,executionMs:Math.round(explained.executionMs*100)/100,planningMs:Math.round(explained.planningMs*100)/100,buffers,
  nodes:all.map(n=>({node:n['Node Type'],relation:n['Relation Name']??n['Index Name']??null,subplan:n['Subplan Name']??null,rows:n['Actual Rows']??0,loops:n['Actual Loops']??0,filter:n.Filter?n.Filter.slice(0,240):null}))}));
 expect(tableNodes.length,`${label}: the plan touches ${TABLE}`).toBeGreaterThan(0);
 for(const n of tableNodes)expect(`${n.Filter??''} ${n['Index Cond']??''}`,`${label}: no per-row authority call on ${TABLE}`).not.toMatch(/\bapp\.\w+\(/);
 expect(initPlans.length,`${label}: the rule's answers are InitPlans`).toBeGreaterThanOrEqual(1);
 expect(Math.max(...initPlans.map(n=>n['Actual Loops']??0)),`${label}: every InitPlan runs once`).toBeLessThanOrEqual(1);
 expect(explained.executionMs,`${label}: execution ms`).toBeLessThanOrEqual(PLAN_LIMITS[kind].executionMs);
 expect(explained.planningMs,`${label}: planning ms`).toBeLessThanOrEqual(PLAN_LIMITS[kind].planningMs);
 expect(buffers,`${label}: shared buffers`).toBeLessThanOrEqual(PLAN_LIMITS[kind].buffers);
}

describe('11160 leave_type_proration_rule at group scale (71 companies, 25 rules a leave type)',()=>{
 it('Leave Policy: the last rule comes with the tab\'s own statement, for the one leave type shown',async()=>{
  for(const persona of PERSONAS){
   const type=mine[3],observed=await observeStatements(()=>listLeaveTypeApplicationRules(personaCtx(persona),{scheduleFor:type.id}));
   expect(observed.result.find(row=>row.id===type.id)!.proration,persona).toEqual({joiners:true,leavers:true,keepsFullDays:false,companyCycle:'calendar'});
   expect(observed.result.filter(row=>row.id!==type.id).every(row=>row.proration===null),`${persona}: nothing for the others`).toBe(true);
   expect(observed.statements.filter(s=>s.sql.includes(TABLE)),`${persona}: one statement`).toHaveLength(1);
   await expectBounded(`section | ${persona}`,'one',statementOf(observed,/leave_type_proration_rule/));
  }
 },300_000);

 it('every leave calculation reads all rules with the leave types, in the same statement, and none of another tenant',async()=>{
  for(const persona of PERSONAS){
   const observed=await observeStatements(()=>withTenant(personaCtx(persona),tx=>tx.select({id:schema.leaveType.id,...leaveTypeRuleColumns}).from(schema.leaveType)));
   for(const type of mine)expect(observed.result.find(row=>row.id===type.id)!.prorationRules,`${persona}: ${type.name}`).toHaveLength(RULES);
   expect(observed.result.some(row=>theirs.some(type=>type.id===row.id)),`${persona}: nothing of another tenant`).toBe(false);
   expect(observed.statements.filter(s=>s.sql.includes(TABLE)),`${persona}: one statement`).toHaveLength(1);
   await expectBounded(`all leave types | ${persona}`,'every',statementOf(observed,/leave_type_proration_rule/));
  }
 },300_000);

 it('saving a tick answers the write rule once per statement',async()=>{
  for(const [i,persona] of PERSONAS.entries()){
   const ctx=personaCtx(persona),type=mine[10+i];
   const observed=await observeStatements(()=>saveLeaveTypeProration(ctx,{leaveTypeId:type.id,joiners:false,leavers:true}));
   const saved=await rowsOf(type.id);
   expect(saved.at(-1),`${persona}: saved`).toMatchObject({tenantId:b.tenantId,prorateJoiners:false,prorateLeavers:true,savedBy:ctx.userId});
   await expectBounded(`last rule | ${persona}`,'write',statementOf(observed,/from "leave_type_proration_rule"/i));
   await expectBounded(`insert | ${persona}`,'write',statementOf(observed,/insert into "leave_type_proration_rule"/i));
   expect(await rowsOf(type.id),`${persona}: the explained insert was rolled back`).toHaveLength(saved.length);
  }
 },300_000);
});
