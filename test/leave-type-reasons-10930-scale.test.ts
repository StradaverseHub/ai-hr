/** Board df384f3d — the reasons ticked for a leave type, at group scale: ADR 0181 access-rule timing evidence for migration
 * 10930 (db/migrations/10930_leave_type_reason.sql), on the fictional 71-company group fixture (buildScaleFixture,
 * test/helpers/ai-centre-scale-fixture.ts) with 3,000 employments.
 *
 * THE RULES (the table is new, so there is no old text):
 *  - read:           `tenant_id = (SELECT app.current_tenant_id())` (every user of the tenant: the application forms offer them);
 *  - insert, delete: the same AND `(SELECT app.is_admin())`. No update rule and no UPDATE grant: a tick is added or removed.
 * No answer takes a column of the row, so each runs once per statement as an InitPlan, never once per row.
 *
 * THE DATA: 40 leave types and 60 reasons in the fixture's tenant, 30 of the types with 20 reasons ticked each (20 of them
 * Required, 10 Optional, whose ticks count too since revision 3 of the plan), and
 * a second tenant with as many, written as the owner.
 *
 * Checked, for the group administrator, an administrator granted all 71 companies one by one, and a company-scoped
 * administrator:
 *  1. the migration's shape: row security on and not forced, SELECT/INSERT/DELETE granted and UPDATE/TRUNCATE not, three
 *     rules, both keys naming the tenant, reason_shown true for every leave type that existed, and no row filled in;
 *  2. every statement of core/leave-type-reasons.ts, re-run in the application role under the persona's own identity statement
 *     in a rolled-back transaction with explain (analyze, buffers): exact answers (compared with an owner read), no per-row
 *     `app.` call on the table, every InitPlan once, execution/planning/buffers within PLAN_LIMITS;
 *  3. the ticks come with the list of leave types in the list's own statement, however many types there are, and saving the
 *     Reason field adds at most three statements to the save of a leave type.
 * Every plan is printed as `POLICY_TIMING_10930 {json}`. All names are invented. */
import {and,eq,inArray,sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {updateLeaveType} from '../core/admin';
import {listEligibleLeaveTypesFor,listLeaveTypeApplicationRules,listLeaveTypes} from '../core/read';
import {setLeaveReasonActive} from '../core/leave-reason';
import {closeAll,createAppUser,harnessSnapshot,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {isIdentityStatement,observeStatements,type Captured} from './helpers/statement-observer';
import {explainSteady} from './helpers/steady-explain';

/** Ceilings per statement (ms on the CI runner, EXPLAIN ANALYZE overhead included; shared buffers of the whole statement). Measured in
 * CI run 52389183907: at most 0.6 ms, 0.4 ms of planning and 146 buffers. */
const PLAN_LIMITS:Record<'read'|'write',{executionMs:number;planningMs:number;buffers:number}>={
 read:{executionMs:50,planningMs:50,buffers:500},
 write:{executionMs:50,planningMs:50,buffers:500},
};
const TABLE='leave_type_reason';
const TYPES=40,TICKED_TYPES=30,REQUIRED=20,REASONS=60,TICKED=20;
type Persona='group'|'multi'|'single';
const PERSONAS:readonly Persona[]=['group','multi','single'];

let b:Base,other:Base,fixture:ScaleFixture;
/** An active employment of the company the scoped administrator looks after, and its own employee. */
let employmentId:string,employee:SessionContext;
/** The first migration check runs before the ticks are written, as an installation has them on the day. */
let atArrival:{types:number;shown:number;ticks:number};
type Seeded={types:{id:string;name:string}[];reasons:{id:string;name:string}[]};
let mine:Seeded,theirs:Seeded;

async function seedTicks(tenantId:string):Promise<Seeded>{
 const types=await owner.db.insert(schema.leaveType).values(Array.from({length:TYPES},(_,i)=>({tenantId,code:`FICT_${String(i).padStart(2,'0')}`,
  name:`Fictional Leave ${String(i).padStart(2,'0')}`,paid:true,employeeRemarkRequired:i<REQUIRED}))).returning({id:schema.leaveType.id,name:schema.leaveType.name});
 const reasons=await owner.db.insert(schema.leaveReason).values(Array.from({length:REASONS},(_,i)=>({tenantId,name:`Fictional reason ${String(i).padStart(3,'0')}`})))
  .returning({id:schema.leaveReason.id,name:schema.leaveReason.name});
 types.sort((x,y)=>x.name<y.name?-1:1);reasons.sort((x,y)=>x.name<y.name?-1:1);
 await owner.db.insert(schema.leaveTypeReason).values(types.slice(0,TICKED_TYPES).flatMap((type,i)=>Array.from({length:TICKED},(_,k)=>
  ({leaveTypeId:type.id,leaveReasonId:reasons[(i+k)%REASONS].id,tenantId}))));
 return {types,reasons};
}

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:3000,events:200});
 [atArrival]=Array.from(await owner.db.execute<{types:number;shown:number;ticks:number}>(sql`select (select count(*)::int from leave_type) as types,
  (select count(*)::int from leave_type where reason_shown) as shown,(select count(*)::int from leave_type_reason) as ticks`));
 other=await seedBase();
 mine=await seedTicks(b.tenantId);theirs=await seedTicks(other.tenantId);
 const [person]=await owner.db.select({id:schema.employment.id,personId:schema.employment.personId}).from(schema.employment)
  .where(and(eq(schema.employment.companyId,fixture.singleCompanyId),inArray(schema.employment.id,[...fixture.activeEmploymentIds]))).orderBy(schema.employment.id).limit(1);
 employmentId=person.id;
 employee={tenantId:b.tenantId,userId:await createAppUser(b.tenantId,person.personId,'employee'),personId:person.personId,roles:['employee'],entitlements:harnessSnapshot(b.tenantId)};
 await owner.client.unsafe('analyze public.leave_type_reason, public.leave_reason, public.leave_type');
},600_000);
afterAll(async()=>{await closeAll();});

const personaCtx=(persona:Persona):SessionContext=>({...fixture.personas[persona]});

type PlanNode={'Node Type':string;'Relation Name'?:string;'Index Name'?:string;'Subplan Name'?:string;
 'Actual Rows'?:number;'Actual Loops'?:number;'Shared Hit Blocks'?:number;'Shared Read Blocks'?:number;Filter?:string;'Index Cond'?:string;Plans?:PlanNode[]};
type Explained={plan:PlanNode;executionMs:number;planningMs:number;profile:{role:string;bypass:boolean;rowSecurity:string;jit:string}};
const nodes=(n:PlanNode):PlanNode[]=>[n,...(n.Plans??[]).flatMap(nodes)];

function statementOf(observed:{statements:Captured[]},match:RegExp):{identity:Captured;statement:Captured}{
 const index=observed.statements.findIndex(s=>match.test(s.sql));
 expect(index,`a statement matching ${match}`).toBeGreaterThan(0);
 const identity=[...observed.statements.slice(0,index)].reverse().find(s=>isIdentityStatement(s.sql));
 expect(identity,'its identity statement').toBeTruthy();
 return {identity:identity!,statement:observed.statements[index]};
}
/** The same statement asked of another leave type: what the captured one wrote is already saved. */
const askedOf=(statement:Captured,from:string,to:string):Captured=>{
 expect(statement.params,'the statement names the leave type').toContain(from);
 return {sql:statement.sql,params:statement.params.map(p=>p===from?to:p)};
};
async function expectBounded(label:string,kind:keyof typeof PLAN_LIMITS,captured:{identity:Captured;statement:Captured}){
 const explained:Explained=await explainSteady<PlanNode>(captured.identity,captured.statement);
 expect(explained.profile,`${label} runs as the application role under row security`).toEqual({role:'ai_hr_app',bypass:false,rowSecurity:'on',jit:'off'});
 const all=nodes(explained.plan);
 const tableNodes=all.filter(n=>n['Relation Name']===TABLE||(n['Index Name']??'').startsWith(TABLE));
 const initPlans=all.filter(n=>/^InitPlan/.test(n['Subplan Name']??''));
 const buffers=(explained.plan['Shared Hit Blocks']??0)+(explained.plan['Shared Read Blocks']??0);
 console.log('POLICY_TIMING_10930 '+JSON.stringify({label,executionMs:Math.round(explained.executionMs*100)/100,planningMs:Math.round(explained.planningMs*100)/100,buffers,
  nodes:all.map(n=>({node:n['Node Type'],relation:n['Relation Name']??n['Index Name']??null,subplan:n['Subplan Name']??null,rows:n['Actual Rows']??0,loops:n['Actual Loops']??0,filter:n.Filter?n.Filter.slice(0,240):null}))}));
 expect(tableNodes.length,`${label}: the plan touches ${TABLE}`).toBeGreaterThan(0);
 for(const n of tableNodes)expect(`${n.Filter??''} ${n['Index Cond']??''}`,`${label}: no per-row authority call on ${TABLE}`).not.toMatch(/\bapp\.\w+\(/);
 expect(initPlans.length,`${label}: the rule's answers are InitPlans`).toBeGreaterThanOrEqual(1);
 expect(Math.max(...initPlans.map(n=>n['Actual Loops']??0)),`${label}: every InitPlan runs once`).toBeLessThanOrEqual(1);
 expect(explained.executionMs,`${label}: execution ms`).toBeLessThanOrEqual(PLAN_LIMITS[kind].executionMs);
 expect(explained.planningMs,`${label}: planning ms`).toBeLessThanOrEqual(PLAN_LIMITS[kind].planningMs);
 expect(buffers,`${label}: shared buffers`).toBeLessThanOrEqual(PLAN_LIMITS[kind].buffers);
 return {rows:explained.plan['Actual Rows']??0,tableNodes};
}
/** What the owner reads of one tenant: leave type → the reasons ticked for it. */
async function ticksOf(tenantId:string):Promise<Map<string,string[]>>{
 const out=new Map<string,string[]>();
 for(const row of await owner.db.select().from(schema.leaveTypeReason).where(eq(schema.leaveTypeReason.tenantId,tenantId)))
  out.set(row.leaveTypeId,[...(out.get(row.leaveTypeId)??[]),row.leaveReasonId]);
 for(const ids of out.values())ids.sort();
 return out;
}
const sorted=(ids:readonly string[])=>[...ids].sort();

describe('10930 leave_type_reason at group scale (71 companies, 3,000 employments)',()=>{
 it('the migration: row security on and not forced, no update, three rules, both keys, the column true and nothing filled in',async()=>{
  const [shape]=Array.from(await owner.db.execute<{rls:boolean;forced:boolean;sel:boolean;ins:boolean;upd:boolean;del:boolean;trunc:boolean;policies:string[];keys:string[]}>(sql`select
   c.relrowsecurity as rls,c.relforcerowsecurity as forced,
   has_table_privilege('ai_hr_app',c.oid,'select') as sel,has_table_privilege('ai_hr_app',c.oid,'insert') as ins,
   has_table_privilege('ai_hr_app',c.oid,'update') as upd,has_table_privilege('ai_hr_app',c.oid,'delete') as del,
   has_table_privilege('ai_hr_app',c.oid,'truncate') as trunc,
   (select array_agg(policyname||' '||cmd order by policyname) from pg_policies where schemaname='public' and tablename='leave_type_reason') as policies,
   (select array_agg(pg_get_constraintdef(oid) order by conname) from pg_constraint where conrelid=c.oid and contype='f') as keys
   from pg_class c where c.oid='public.leave_type_reason'::regclass`));
  expect(shape).toEqual({rls:true,forced:false,sel:true,ins:true,upd:false,del:true,trunc:false,
   policies:['leave_type_reason_delete DELETE','leave_type_reason_insert INSERT','leave_type_reason_read SELECT'],
   keys:['FOREIGN KEY (leave_reason_id, tenant_id) REFERENCES leave_reason(id, tenant_id)','FOREIGN KEY (leave_type_id, tenant_id) REFERENCES leave_type(id, tenant_id) ON DELETE CASCADE',
    'FOREIGN KEY (tenant_id) REFERENCES tenant(id)']});
  expect(atArrival.types,'non-vacuous: leave types existed').toBeGreaterThan(0);
  expect(atArrival).toEqual({types:atArrival.types,shown:atArrival.types,ticks:0});
 },120_000);

 it('each list of leave types brings every type\'s ticked reasons in its own statement, exactly this tenant\'s, for every persona and an employee',async()=>{
  const expected=await ticksOf(b.tenantId);
  expect([...expected.values()].map(ids=>ids.length),'non-vacuous: 30 leave types with 20 reasons each').toEqual(Array.from({length:TICKED_TYPES},()=>TICKED));
  expect((await ticksOf(other.tenantId)).size,'non-vacuous: another tenant has as many').toBe(TICKED_TYPES);
  const lists=[
   ['leave types',(ctx:SessionContext)=>listLeaveTypes(ctx,{includeArchived:true})],
   ['application form',(ctx:SessionContext)=>listEligibleLeaveTypesFor(ctx,employmentId)],
  ] as const;
  for(const [name,read] of lists)for(const [persona,ctx] of [...PERSONAS.map(p=>[p,personaCtx(p)] as const),['employee',employee] as const]){
   const label=`${name} | ${persona}`,observed=await observeStatements(()=>read(ctx));
   const rules=new Map(observed.result.map(type=>[type.id,type.reasonRule]));
   for(const [i,type] of mine.types.entries())expect({...rules.get(type.id),reasonIds:sorted(rules.get(type.id)?.reasonIds??[])},`${label}: ${type.name}`)
    .toEqual({setting:i<REQUIRED?'required':'optional',reasonIds:expected.get(type.id)??[]});
   for(const type of theirs.types)expect(rules.has(type.id),`${label}: nothing of another tenant`).toBe(false);
   expect(observed.statements.filter(s=>/leave_type_reason/.test(s.sql)),`${label}: one statement reads the ticks, not one for each type`).toHaveLength(1);
   await expectBounded(label,'read',statementOf(observed,/leave_type_reason/));
  }
 },300_000);

 it('the Reason setting\'s own list comes with the tab\'s statement, for the one leave type shown',async()=>{
  const type=mine.types[3],expected=(await ticksOf(b.tenantId)).get(type.id)!;
  for(const persona of PERSONAS){
   const observed=await observeStatements(()=>listLeaveTypeApplicationRules(personaCtx(persona),{reasonsFor:type.id}));
   const shown=observed.result.find(row=>row.id===type.id)!.reasonOptions!;
   expect(shown.map(option=>option.name),`${persona}: every reason of this tenant, alphabetically`).toEqual(mine.reasons.map(reason=>reason.name));
   expect(sorted(shown.filter(option=>option.ticked).map(option=>option.id)),`${persona}: with the ticked ones`).toEqual(expected);
   expect(observed.result.filter(row=>row.id!==type.id).every(row=>row.reasonOptions===null),`${persona}: nothing for the others`).toBe(true);
   expect(observed.statements.filter(s=>/leave_type_reason|leave_reason/.test(s.sql))).toHaveLength(1);
   await expectBounded(`reason setting | ${persona}`,'read',statementOf(observed,/leave_type_reason/));
  }
  // The other tabs of a leave type ask for no list, and their statement does not name the table.
  const without=await observeStatements(()=>listLeaveTypeApplicationRules(personaCtx('group')));
  expect(without.statements.some(s=>/leave_type_reason|leave_reason/.test(s.sql))).toBe(false);
  expect(without.result.every(row=>row.reasonOptions===null)).toBe(true);
 },300_000);

 it('saving the ticks answers the write rules once per statement, and adds at most three statements to the save',async()=>{
  // Types of one shape: 20 ticked. `spare` stays as it is; the measured statements are asked again of it.
  const spare=mine.types[29],unticked=mine.types[39];
  for(const [i,persona] of PERSONAS.entries()){
   const ctx=personaCtx(persona),type=mine.types[10+i],before=(await ticksOf(b.tenantId)).get(type.id)!;
   const plain=await observeStatements(()=>updateLeaveType(ctx,{id:type.id,name:type.name,requiresDocument:false}));
   // Half of them taken away and as many others added.
   const kept=before.slice(0,TICKED/2),added=mine.reasons.map(reason=>reason.id).filter(id=>!before.includes(id)).slice(0,TICKED/2);
   const saved=await observeStatements(()=>updateLeaveType(ctx,{id:type.id,name:type.name,requiresDocument:false,leaveReason:{setting:'required',reasonIds:[...kept,...added]}}));
   expect((await ticksOf(b.tenantId)).get(type.id),`${persona}: exactly the reasons asked for`).toEqual(sorted([...kept,...added]));
   console.log('LEAVE_TYPE_REASONS_SAVE '+JSON.stringify({persona,plain:plain.statements.length,saved:saved.statements.length,transactions:saved.transactions}));
   expect(saved.transactions).toBe(plain.transactions);
   expect(saved.statements.length-plain.statements.length,`${persona}: the list, what is taken away and what is added`).toBe(3);
   const asked=statementOf(saved,/^select[^;]*from "leave_reason"/i);
   await expectBounded(`check | ${persona}`,'read',asked);
   const added1=statementOf(saved,/insert into "leave_type_reason"/i);
   await expectBounded(`insert | ${persona}`,'write',{identity:added1.identity,statement:askedOf(added1.statement,type.id,unticked.id)});
   // Asked again of the leave type as it was: its rows are put back by the owner, and the explained delete is rolled back.
   const removed=statementOf(saved,/delete from "leave_type_reason"/i);
   const spareTicks=(await ticksOf(b.tenantId)).get(spare.id)!;
   await owner.db.delete(schema.leaveTypeReason).where(eq(schema.leaveTypeReason.leaveTypeId,spare.id));
   await owner.db.insert(schema.leaveTypeReason).values(before.map(leaveReasonId=>({leaveTypeId:spare.id,leaveReasonId,tenantId:b.tenantId})));
   const deleted=await expectBounded(`delete | ${persona}`,'write',{identity:removed.identity,statement:askedOf(removed.statement,type.id,spare.id)});
   // An index scan for a bitmap also counts the entries of rows deleted a moment ago; the rows themselves are what is left out here.
   const found=deleted.tableNodes.filter(n=>n['Node Type']!=='Bitmap Index Scan').map(n=>n['Actual Rows']??0);
   expect(Math.max(...found),`${persona}: non-vacuous, the delete found its rows`).toBe(TICKED/2);
   expect((await ticksOf(b.tenantId)).get(spare.id),`${persona}: and it was rolled back`).toEqual(before);
   await owner.db.delete(schema.leaveTypeReason).where(eq(schema.leaveTypeReason.leaveTypeId,spare.id));
   await owner.db.insert(schema.leaveTypeReason).values(spareTicks.map(leaveReasonId=>({leaveTypeId:spare.id,leaveReasonId,tenantId:b.tenantId})));
  }
  expect((await ticksOf(b.tenantId)).has(unticked.id),'every explained insert was rolled back').toBe(false);
 },300_000);

 it('"which leave types need this reason", asked when one is switched off, is one bounded statement',async()=>{
  for(const [i,persona] of PERSONAS.entries()){
   // Ticked for 20 leave types that all have 19 others, so it may be switched off.
   const reason=mine.reasons[20+i],observed=await observeStatements(()=>setLeaveReasonActive(personaCtx(persona),{id:reason.id,active:false}));
   const [row]=await owner.db.select({active:schema.leaveReason.active}).from(schema.leaveReason).where(eq(schema.leaveReason.id,reason.id));
   expect(row.active,`${persona}: switched off`).toBe(false);
   await expectBounded(`needed | ${persona}`,'read',statementOf(observed,/from "leave_type_reason" inner join "leave_type"/i));
  }
 },300_000);
});
