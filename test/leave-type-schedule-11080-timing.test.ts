/** Board dea9ee30 — the Automatic Entitlement Scheduler of a leave type, at group scale: ADR 0181 access-rule timing evidence for
 * migration 11080 (db/migrations/11080_leave_type_schedule.sql), on the fictional 71-company group fixture (buildScaleFixture,
 * test/helpers/ai-centre-scale-fixture.ts) with 1,000 employments.
 *
 * THE RULES (the table is new, so there is no old text):
 *  - read:           `tenant_id = (SELECT app.current_tenant_id())`;
 *  - insert, update: the same AND `(SELECT app.is_admin())`. No delete rule and no DELETE grant.
 * No answer takes a column of the row, so each runs once per statement as an InitPlan, never once per row.
 *
 * THE DATA: 40 leave types in the fixture's tenant, 30 of them with a saved schedule, three years of automatic runs (two groups a
 * day, 2,190 runs), and a second tenant with as much, written as the owner.
 *
 * For the group administrator, an administrator granted all 71 companies one by one, and a company-scoped administrator, every
 * statement of core/leave-type-schedule.ts on the table is captured and re-run in the application role under the persona's own
 * identity statement in a rolled-back transaction with explain (analyze, buffers): exact answers, no per-row `app.` call on the
 * table, every InitPlan once, execution, planning and buffers within PLAN_LIMITS. The section's own read is also asked of a leave
 * type that no run ever held, which looks through all three years. Every plan is printed as `POLICY_TIMING_11080 {json}`.
 * All names are invented. */
import {eq} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {monthlyRunScope,saveLeaveTypeSchedule,stopLeaveTypeScheduleTx} from '../core/leave-type-schedule';
import {listLeaveTypeApplicationRules} from '../core/read';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {isIdentityStatement,observeStatements,type Captured} from './helpers/statement-observer';
import {explainSteady} from './helpers/steady-explain';

/** Ceilings per statement (ms on the CI runner, EXPLAIN ANALYZE overhead included; shared buffers of the whole statement).
 * `history`: the section's read of a leave type no run ever held, which looks through three years of runs. Measured in CI run
 * 52532298069: a read at most 0.3 ms and 13 buffers, a write 0.5 ms and 10, the look through three years 2.3 ms and 338; planning
 * at most 0.6 ms. The room above that is for a busy runner. */
const PLAN_LIMITS:Record<'read'|'history'|'write',{executionMs:number;planningMs:number;buffers:number}>={
 read:{executionMs:20,planningMs:20,buffers:50},
 history:{executionMs:20,planningMs:20,buffers:500},
 write:{executionMs:20,planningMs:20,buffers:50},
};
const TABLE='leave_type_schedule';
const TYPES=40,SAVED=30,RUNS=2190;
type Persona='group'|'multi'|'single';
const PERSONAS:readonly Persona[]=['group','multi','single'];
type Seeded={id:string;name:string}[];

let b:Base,other:Base,fixture:ScaleFixture,mine:Seeded,theirs:Seeded;

/** The first 30 types have a schedule. Every run held the first 20 of them, so the 20 others were in none. */
async function seedSchedules(tenantId:string):Promise<Seeded>{
 const types=await owner.db.insert(schema.leaveType).values(Array.from({length:TYPES},(_,i)=>({tenantId,code:`FICT_${String(i).padStart(2,'0')}`,
  name:`Fictional Leave ${String(i).padStart(2,'0')}`,paid:true,accrualMethod:'earned_monthly',accrualDay:1,earningChangedAt:new Date('2026-01-05T00:00:00Z')})))
  .returning({id:schema.leaveType.id,name:schema.leaveType.name});
 types.sort((x,y)=>x.name<y.name?-1:1);
 const since=new Date('2026-01-06T00:00:00Z');
 await owner.db.insert(schema.leaveTypeSchedule).values(types.slice(0,SAVED).map(type=>({leaveTypeId:type.id,tenantId,enabled:true,runHour:0,includeExisting:true,
  includeNewJoiners:true,existingSince:since,newJoinersSince:since,savedAt:since,checkedAt:since})));
 await owner.client`insert into leave_generation_run (tenant_id, leave_year, target_mode, leave_type_ids, execution_type, employee_group, status, slot_at, started_at, finished_at, created_at)
  select ${tenantId}::uuid, extract(year from at)::int, 'criteria', ${JSON.stringify(types.slice(0,20).map(type=>type.id))}::text::jsonb, 'scheduler',
   case when i % 2 = 0 then 'existing' else 'new_joiner' end, 'completed', at, at, at + interval '40 seconds', at
  from (select i, timestamptz '2026-12-27T16:00:00Z' - (i / 2) * interval '1 day' as at from generate_series(0, ${RUNS-1}::int) i) made`;
 return types;
}

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 other=await seedBase();
 mine=await seedSchedules(b.tenantId);theirs=await seedSchedules(other.tenantId);
 await owner.client.unsafe('analyze public.leave_type_schedule, public.leave_type, public.leave_generation_run');
},600_000);
afterAll(async()=>{await closeAll();});

const personaCtx=(persona:Persona):SessionContext=>({...fixture.personas[persona]});
const rowOf=async(leaveTypeId:string)=>(await owner.db.select().from(schema.leaveTypeSchedule).where(eq(schema.leaveTypeSchedule.leaveTypeId,leaveTypeId)))[0];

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
/** The same statement asked of another leave type: what the captured one wrote is already saved. */
const askedOf=(captured:{identity:Captured;statement:Captured},from:string,to:string)=>{
 expect(captured.statement.params,'the statement names the leave type').toContain(from);
 return {identity:captured.identity,statement:{sql:captured.statement.sql,params:captured.statement.params.map(p=>p===from?to:p)}};
};
async function expectBounded(label:string,kind:keyof typeof PLAN_LIMITS,captured:{identity:Captured;statement:Captured}){
 const explained=await explainSteady<PlanNode>(captured.identity,captured.statement);
 expect(explained.profile,`${label} runs as the application role under row security`).toEqual({role:'ai_hr_app',bypass:false,rowSecurity:'on',jit:'off'});
 const all=nodes(explained.plan);
 const tableNodes=all.filter(n=>n['Relation Name']===TABLE||(n['Index Name']??'').startsWith(TABLE));
 const initPlans=all.filter(n=>/^InitPlan/.test(n['Subplan Name']??''));
 const buffers=(explained.plan['Shared Hit Blocks']??0)+(explained.plan['Shared Read Blocks']??0);
 console.log('POLICY_TIMING_11080 '+JSON.stringify({label,executionMs:Math.round(explained.executionMs*100)/100,planningMs:Math.round(explained.planningMs*100)/100,buffers,
  nodes:all.map(n=>({node:n['Node Type'],relation:n['Relation Name']??n['Index Name']??null,subplan:n['Subplan Name']??null,rows:n['Actual Rows']??0,loops:n['Actual Loops']??0,filter:n.Filter?n.Filter.slice(0,240):null}))}));
 expect(tableNodes.length,`${label}: the plan touches ${TABLE}`).toBeGreaterThan(0);
 for(const n of tableNodes)expect(`${n.Filter??''} ${n['Index Cond']??''}`,`${label}: no per-row authority call on ${TABLE}`).not.toMatch(/\bapp\.\w+\(/);
 expect(initPlans.length,`${label}: the rule's answers are InitPlans`).toBeGreaterThanOrEqual(1);
 expect(Math.max(...initPlans.map(n=>n['Actual Loops']??0)),`${label}: every InitPlan runs once`).toBeLessThanOrEqual(1);
 expect(explained.executionMs,`${label}: execution ms`).toBeLessThanOrEqual(PLAN_LIMITS[kind].executionMs);
 expect(explained.planningMs,`${label}: planning ms`).toBeLessThanOrEqual(PLAN_LIMITS[kind].planningMs);
 expect(buffers,`${label}: shared buffers`).toBeLessThanOrEqual(PLAN_LIMITS[kind].buffers);
}

describe('11080 leave_type_schedule at group scale (71 companies, three years of runs)',()=>{
 it('the section comes with the tab\'s own statement, for the one leave type shown, whether a run ever held it or not',async()=>{
  for(const persona of PERSONAS)for(const [name,type,runs,kind] of [['in every run',mine[3],2,'read'],['in no run',mine[25],0,'history'],['never saved',mine[35],0,'history']] as const){
   const label=`section, ${name} | ${persona}`;
   const observed=await observeStatements(()=>listLeaveTypeApplicationRules(personaCtx(persona),{scheduleFor:type.id}));
   const shown=observed.result.find(row=>row.id===type.id)!.schedule!;
   expect([shown.schedule?.enabled??null,shown.schedule?.run_hour??null,shown.runs?.length??0],label).toEqual(name==='never saved'?[null,null,0]:[true,0,runs]);
   expect(observed.result.filter(row=>row.id!==type.id).every(row=>row.schedule===null),`${label}: nothing for the others`).toBe(true);
   expect(observed.result.some(row=>theirs.some(t=>t.id===row.id)),`${label}: nothing of another tenant`).toBe(false);
   expect(observed.statements.filter(s=>/leave_type_schedule|leave_generation_run/.test(s.sql)),`${label}: one statement`).toHaveLength(1);
   await expectBounded(label,kind,statementOf(observed,/leave_type_schedule/));
  }
  // The other tabs of a leave type ask for no schedule, and their statement names neither table.
  const without=await observeStatements(()=>listLeaveTypeApplicationRules(personaCtx('group')));
  expect(without.statements.some(s=>/leave_type_schedule|leave_generation_run/.test(s.sql))).toBe(false);
 },300_000);

 it('what is left for the monthly run is one bounded read of the table: every type of this tenant without a row, and no other',async()=>{
  for(const persona of PERSONAS){
   const observed=await observeStatements(()=>monthlyRunScope(personaCtx(persona)));
   const left=new Set(observed.result!.leaveTypeIds);
   expect(mine.filter(type=>left.has(type.id)).map(type=>type.name),persona).toEqual(mine.slice(SAVED).map(type=>type.name));
   expect(theirs.some(type=>left.has(type.id)),`${persona}: nothing of another tenant`).toBe(false);
   await expectBounded(`monthly run | ${persona}`,'read',statementOf(observed,/from "leave_type_schedule"/i));
  }
 },300_000);

 it('saving a schedule, new or changed, answers the write rules once per statement',async()=>{
  const spare=mine[39];
  for(const [i,persona] of PERSONAS.entries()){
   const ctx=personaCtx(persona),fresh=mine[31+i],saved=mine[10+i];
   const first=await observeStatements(()=>saveLeaveTypeSchedule(ctx,{leaveTypeId:fresh.id,enabled:true,hour:3,existing:true,newJoiners:false}));
   expect(await rowOf(fresh.id),`${persona}: saved`).toMatchObject({tenantId:b.tenantId,enabled:true,runHour:3,includeExisting:true,includeNewJoiners:false,savedBy:ctx.userId});
   await expectBounded(`insert | ${persona}`,'write',askedOf(statementOf(first,/insert into "leave_type_schedule"/i),fresh.id,spare.id));
   expect(await rowOf(spare.id),`${persona}: the explained insert was rolled back`).toBeUndefined();

   const changed=await observeStatements(()=>saveLeaveTypeSchedule(ctx,{leaveTypeId:saved.id,enabled:true,hour:5,existing:true,newJoiners:true}));
   expect(await rowOf(saved.id),`${persona}: changed`).toMatchObject({runHour:5,existingSince:new Date('2026-01-06T00:00:00Z')});
   await expectBounded(`lock | ${persona}`,'write',statementOf(changed,/from "leave_type_schedule"[^;]*for update/i));
   await expectBounded(`update | ${persona}`,'write',askedOf(statementOf(changed,/insert into "leave_type_schedule"/i),saved.id,mine[15].id));
   expect((await rowOf(mine[15].id)).runHour,`${persona}: the explained update was rolled back`).toBe(0);
  }
 },300_000);

 it('turning a schedule off because its leave type was made inactive is as bounded',async()=>{
  for(const [i,persona] of PERSONAS.entries()){
   const ctx=personaCtx(persona),type=mine[20+i],next=mine[24];
   await owner.db.update(schema.leaveType).set({archivedAt:new Date('2026-06-01T00:00:00Z')}).where(eq(schema.leaveType.id,type.id));
   const observed=await observeStatements(()=>withTenant(ctx,tx=>stopLeaveTypeScheduleTx(tx,ctx,type.id)));
   expect(await rowOf(type.id),persona).toMatchObject({enabled:false,stoppedReason:'inactive',existingSince:null,newJoinersSince:null});
   await expectBounded(`stop, asked | ${persona}`,'write',askedOf(statementOf(observed,/from "leave_type_schedule"[^;]*for update/i),type.id,next.id));
   await expectBounded(`stop | ${persona}`,'write',askedOf(statementOf(observed,/update "leave_type_schedule"/i),type.id,next.id));
   expect((await rowOf(next.id)).enabled,`${persona}: the explained update was rolled back`).toBe(true);
  }
 },300_000);
});
