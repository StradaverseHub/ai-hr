/** Board f03e1456 — Leave Settings > Leave Reasons at group scale: ADR 0181 access-rule timing evidence for migration
 * 10160 (db/migrations/10160_leave_reason.sql) and the measured read budgets of the page and its three server actions
 * (FUTURE-BUILD-CONTRACT "Database read cost"; docs/SCALE-AND-RELEASE-RULES.md), on the fictional 71-company group
 * fixture (test/helpers/ai-centre-scale-fixture.ts) with 3,000 employments.
 *
 * THE RULES (the table is new, so there is no old text):
 *  - read:           `tenant_id = (SELECT app.current_tenant_id())` (every user of the tenant: the form offers the list);
 *  - insert, update: the same AND `(SELECT app.is_admin())`. No delete rule and no DELETE grant: a reason is never deleted.
 * Both answers take no column of the row, so each runs once per statement as an InitPlan, never once per row.
 *
 * THE DATA: 60 reasons in the fixture's tenant (15 inactive) and 40 in a second tenant, written as the owner.
 *
 * Checked, for the group administrator, an administrator granted all 71 companies one by one, and a company-scoped
 * administrator:
 *  1. the migration's shape: row security on and not forced, SELECT/INSERT/UPDATE granted and DELETE/TRUNCATE not,
 *     three rules, the composite key from leave_request, and the new column NULL on every existing application;
 *  2. the form's read (listActiveLeaveReasons), the create insert and the activate/deactivate update, each re-run in
 *     the application role under the persona's own identity statement in a rolled-back transaction with
 *     explain (analyze, buffers): exact answers (compared with an owner read), no per-row `app.` call on the table,
 *     every InitPlan once, execution/planning/buffers within PLAN_LIMITS;
 *  3. the page (rendered as a server render runs it) and each action stay within BUDGETS and do not grow with the
 *     persona's company count; a non-administrator is sent away from both and writes nothing.
 * BUDGETS and PLAN_LIMITS are first-measurement ceilings, to be lowered to the CI measurements. All names are invented. */
import {createElement} from 'react';
import {randomUUID} from 'node:crypto';
import {and,eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown}));
vi.mock('next/headers',()=>({
 headers:async()=>new Headers({'x-pathname':'/admin/leave-config/reasons'}),
 cookies:async()=>({get:()=>undefined,getAll:()=>[],has:()=>false}),
}));
vi.mock('next-intl/server',()=>{
 const translator=(namespace?:string)=>{
  const t=(key:string,values?:Record<string,unknown>)=>`${namespace?namespace+'.':''}${key}${values?JSON.stringify(values):''}`;
  return Object.assign(t,{rich:t,markup:t,raw:(key:string)=>key,has:()=>true});
 };
 return {getLocale:async()=>'en',getTranslations:async(arg?:string|{namespace?:string})=>translator(typeof arg==='string'?arg:arg?.namespace)};
});
vi.mock('next/cache',async importOriginal=>({...await importOriginal<typeof import('next/cache')>(),revalidatePath:vi.fn(),revalidateTag:vi.fn()}));
vi.mock('next/navigation',async importOriginal=>({...await importOriginal<typeof import('next/navigation')>(),
 redirect:vi.fn((url:string)=>{throw Object.assign(new Error(`NEXT_REDIRECT ${url}`),{digest:`NEXT_REDIRECT;replace;${url}`});})}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));

import {client,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import LeaveConfigReasonsPage from '../app/admin/leave-config/reasons/page';
import {createLeaveReasonAction,renameLeaveReasonAction,setLeaveReasonActiveAction} from '../app/admin/leave-config/reasons/actions';
import {createLeaveReason,listActiveLeaveReasons,setLeaveReasonActive} from '../core/leave-reason';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {isIdentityStatement,observeStatements,type Captured} from './helpers/statement-observer';
import {serverTreeSnapshot} from './helpers/server-tree-snapshot';

/** First-measurement ceilings: the page reads the list in one transaction; each action writes in one. */
const BUDGETS={page:{transactions:1,statements:8},create:{transactions:1,statements:14},rename:{transactions:1,statements:14},
 setActive:{transactions:1,statements:14}} as const;
/** Ceilings per statement (ms on the CI runner, EXPLAIN ANALYZE overhead included; shared buffers of the whole statement). */
const PLAN_LIMITS:Record<'read'|'insert'|'update',{executionMs:number;planningMs:number;buffers:number}>={
 read:{executionMs:50,planningMs:100,buffers:2_000},
 insert:{executionMs:100,planningMs:100,buffers:2_000},
 update:{executionMs:100,planningMs:100,buffers:2_000},
};
const TABLE='leave_reason';
const PAGE='/admin/leave-config/reasons';
type Persona='group'|'multi'|'single';
const PERSONAS:readonly Persona[]=['group','multi','single'];

let b:Base,other:Base,fixture:ScaleFixture;
const measured:Record<string,unknown>={};

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:3000,events:200});
 other=await seedBase();
 const rows=(tenantId:string,n:number,inactiveEvery:number)=>Array.from({length:n},(_,i)=>({tenantId,
  name:`Fictional reason ${String(i).padStart(3,'0')} ${tenantId.slice(0,4)}`,active:inactiveEvery>0?i%inactiveEvery!==0:true}));
 await owner.db.insert(schema.leaveReason).values(rows(b.tenantId,60,4));
 await owner.db.insert(schema.leaveReason).values(rows(other.tenantId,40,0));
 await owner.client.unsafe('analyze public.leave_reason, public.leave_request');
},600_000);
afterAll(async()=>{console.log('LEAVE_REASONS_BUDGET_SUMMARY '+JSON.stringify(measured));await closeAll();});

const personaCtx=(persona:Persona):SessionContext=>({...fixture.personas[persona]});
const employeeCtx=():SessionContext=>({tenantId:b.tenantId,userId:b.adminUserId,roles:['employee']});

type PlanNode={'Node Type':string;'Relation Name'?:string;'Index Name'?:string;'Subplan Name'?:string;
 'Actual Rows'?:number;'Actual Loops'?:number;'Shared Hit Blocks'?:number;'Shared Read Blocks'?:number;Filter?:string;'Index Cond'?:string;Plans?:PlanNode[]};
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
function expectBounded(label:string,kind:keyof typeof PLAN_LIMITS,explained:Explained,minInitPlans:number){
 expect(explained.profile,`${label} runs as the application role under row security`).toEqual({role:'ai_hr_app',bypass:false,rowSecurity:'on',jit:'off'});
 const all=nodes(explained.plan);
 const tableNodes=all.filter(n=>n['Relation Name']===TABLE||(n['Index Name']??'').startsWith(TABLE));
 const initPlans=all.filter(n=>/^InitPlan/.test(n['Subplan Name']??''));
 const buffers=(explained.plan['Shared Hit Blocks']??0)+(explained.plan['Shared Read Blocks']??0);
 console.log('POLICY_TIMING_10160 '+JSON.stringify({label,executionMs:Math.round(explained.executionMs*100)/100,planningMs:Math.round(explained.planningMs*100)/100,buffers,
  nodes:all.map(n=>({node:n['Node Type'],relation:n['Relation Name']??n['Index Name']??null,subplan:n['Subplan Name']??null,rows:n['Actual Rows']??0,loops:n['Actual Loops']??0,filter:n.Filter?n.Filter.slice(0,240):null}))}));
 expect(tableNodes.length,`${label}: the plan reads ${TABLE}`).toBeGreaterThan(0);
 for(const n of tableNodes)expect(`${n.Filter??''} ${n['Index Cond']??''}`,`${label}: no per-row authority call on ${TABLE}`).not.toMatch(/\bapp\.\w+\(/);
 expect(initPlans.length,`${label}: the rule's answers are InitPlans`).toBeGreaterThanOrEqual(minInitPlans);
 if(initPlans.length)expect(Math.max(...initPlans.map(n=>n['Actual Loops']??0)),`${label}: every InitPlan runs once`).toBeLessThanOrEqual(1);
 expect(explained.executionMs,`${label}: execution ms`).toBeLessThanOrEqual(PLAN_LIMITS[kind].executionMs);
 expect(explained.planningMs,`${label}: planning ms`).toBeLessThanOrEqual(PLAN_LIMITS[kind].planningMs);
 expect(buffers,`${label}: shared buffers`).toBeLessThanOrEqual(PLAN_LIMITS[kind].buffers);
}
async function activeNames(tenantId:string):Promise<string[]>{
 return Array.from(await owner.db.execute<{name:string}>(sql`select name from leave_reason where tenant_id = ${tenantId}::uuid and active
  order by lower(name), name, id`)).map(r=>r.name);
}
/** Runs a server action, returning the address it redirected to (every action ends in a redirect). */
async function redirectOf(work:()=>Promise<unknown>):Promise<string>{
 try{await work();}catch(e){const m=/^NEXT_REDIRECT (.*)$/.exec((e as Error).message);if(m)return m[1];throw e;}
 throw new Error('the action did not redirect');
}
const form=(entries:Record<string,string>)=>{const f=new FormData();for(const [k,v] of Object.entries(entries))f.set(k,v);return f;};
async function measure(label:string,budget:keyof typeof BUDGETS,persona:string,work:()=>Promise<unknown>){
 const observed=await observeStatements(work);
 const row={label,persona,transactions:observed.transactions,statements:observed.statements.length,ms:Math.round(observed.ms)};
 console.log('LEAVE_REASONS_BUDGET '+JSON.stringify(row));
 measured[`${label}|${persona}`]=row;
 expect(row.transactions,`${label} ${persona} transactions`).toBeGreaterThan(0);
 expect(row.transactions,`${label} ${persona} transactions`).toBeLessThanOrEqual(BUDGETS[budget].transactions);
 expect(row.statements,`${label} ${persona} statements`).toBeLessThanOrEqual(BUDGETS[budget].statements);
 return observed;
}

describe('10160 leave_reason at group scale (71 companies, 3,000 employments)',()=>{
 it('the migration: row security on and not forced, no delete, three rules, the composite key and a NULL column',async()=>{
  const [shape]=Array.from(await owner.db.execute<{rls:boolean;forced:boolean;sel:boolean;ins:boolean;upd:boolean;del:boolean;trunc:boolean;policies:number;fk:number;filled:number;requests:number}>(sql`select
   c.relrowsecurity as rls,c.relforcerowsecurity as forced,
   has_table_privilege('ai_hr_app','public.leave_reason','select') as sel,has_table_privilege('ai_hr_app','public.leave_reason','insert') as ins,
   has_table_privilege('ai_hr_app','public.leave_reason','update') as upd,has_table_privilege('ai_hr_app','public.leave_reason','delete') as del,
   has_table_privilege('ai_hr_app','public.leave_reason','truncate') as trunc,
   (select count(*)::int from pg_policies where schemaname='public' and tablename='leave_reason') as policies,
   (select count(*)::int from pg_constraint where conname='leave_request_leave_reason_fk' and conrelid='public.leave_request'::regclass and contype='f') as fk,
   (select count(*)::int from leave_request where leave_reason_id is not null) as filled,
   (select count(*)::int from leave_request) as requests
   from pg_class c where c.oid='public.leave_reason'::regclass`));
  expect(shape).toMatchObject({rls:true,forced:false,sel:true,ins:true,upd:true,del:false,trunc:false,policies:3,fk:1,filled:0});
  console.log('LEAVE_REASONS_EXISTING_REQUESTS '+shape.requests);
 },120_000);

 it('the form\'s read answers the tenant\'s active reasons exactly, one bounded statement, for every persona and an employee',async()=>{
  const READ=new RegExp(`from "${TABLE}"`,'i');
  const expected=await activeNames(b.tenantId);
  expect(expected.length,'non-vacuous: active reasons exist').toBe(45);
  expect((await activeNames(other.tenantId)).length,'non-vacuous: another tenant has reasons').toBe(40);
  for(const [label,ctx] of [...PERSONAS.map(p=>[p,personaCtx(p)] as const),['employee',employeeCtx()] as const]){
   const observed=await observeStatements(()=>listActiveLeaveReasons(ctx));
   expect(observed.result.map(r=>r.name),`${label}: exactly this tenant's active reasons, in order`).toEqual(expected);
   const {identity,statement}=statementOf(observed,READ);
   expectBounded(`read | ${label}`,'read',await explainWarm(identity,statement),1);
  }
 },300_000);

 it('the create insert and the deactivate update answer the write rule once per statement',async()=>{
  for(const persona of PERSONAS){
   const ctx=personaCtx(persona);
   const name=`Fictional timing ${persona} ${randomUUID().slice(0,6)}`;
   const created=await observeStatements(()=>createLeaveReason(ctx,{name}));
   const ins=statementOf(created,new RegExp(`insert into "${TABLE}"`,'i'));
   // Re-run under another name: the created row is committed, and the same name would be refused as a duplicate.
   const renamed:Captured={sql:ins.statement.sql,params:ins.statement.params.map(p=>p===name?`${name} (timing)`:p)};
   expect(renamed.params).toContain(`${name} (timing)`);
   expectBounded(`insert | ${persona}`,'insert',await explainWarm(ins.identity,renamed),1);
   const updated=await observeStatements(()=>setLeaveReasonActive(ctx,{id:created.result.id,active:false}));
   const upd=statementOf(updated,new RegExp(`update "${TABLE}" set`,'i'));
   expectBounded(`update | ${persona}`,'update',await explainWarm(upd.identity,upd.statement),1);
   const [row]=await owner.db.select({active:schema.leaveReason.active}).from(schema.leaveReason).where(eq(schema.leaveReason.id,created.result.id));
   expect(row.active,'the measured update committed; the explained ones rolled back').toBe(false);
  }
  const [{n}]=Array.from(await owner.db.execute<{n:number}>(sql`select count(*)::int as n from leave_reason where name like '% (timing)'`));
  expect(n,'every explained insert was rolled back').toBe(0);
 },300_000);

 it('the page renders every reason within its budget, the same for every persona, and sends a non-administrator away',async()=>{
  const all=Array.from(await owner.db.execute<{id:string}>(sql`select id from leave_reason where tenant_id = ${b.tenantId}::uuid`)).map(r=>r.id).sort();
  let first:number|undefined;
  for(const persona of PERSONAS){
   state.session=personaCtx(persona);
   const observed=await measure('page','page',persona,()=>serverTreeSnapshot(createElement(LeaveConfigReasonsPage,{searchParams:Promise.resolve({})})));
   const text=JSON.stringify(observed.result);
   // serverTreeSnapshot sorts each object's keys and renders a boolean as null, so a row reads
   // {"active":null,"id":…,"name":…} (test/helpers/server-tree-snapshot.ts).
   const shown=[...text.matchAll(/"active":null,"id":"([0-9a-f-]{36})","name":"[^"]*"/g)].map(m=>m[1]).sort();
   expect(shown,`${persona}: every reason of the tenant, active and inactive`).toEqual(all);
   expect(text).toContain('Fictional reason 000');
   first??=observed.statements.length;
   expect(observed.statements.length,`${persona}: does not grow with the persona's companies`).toBe(first);
  }
  state.session=employeeCtx();
  expect(await redirectOf(()=>serverTreeSnapshot(createElement(LeaveConfigReasonsPage,{searchParams:Promise.resolve({})})))).toBe('/');
 },300_000);

 it('each action writes within its budget and returns to the page; a non-administrator is sent away and writes nothing',async()=>{
  for(const persona of PERSONAS){
   state.session=personaCtx(persona);
   const name=`Fictional action ${persona}`;
   const created=await measure('create','create',persona,()=>redirectOf(()=>createLeaveReasonAction(form({name}))));
   expect(created.result).toMatch(new RegExp(`^${PAGE}\\?toast=`));
   const [row]=await owner.db.select({id:schema.leaveReason.id}).from(schema.leaveReason)
    .where(and(eq(schema.leaveReason.tenantId,b.tenantId),eq(schema.leaveReason.name,name)));
   expect(row,`${persona}: the reason was created`).toBeTruthy();
   const renamed=await measure('rename','rename',persona,()=>redirectOf(()=>renameLeaveReasonAction(form({id:row.id,name:`${name} renamed`}))));
   expect(renamed.result).toMatch(new RegExp(`^${PAGE}\\?toast=`));
   const deactivated=await measure('setActive','setActive',persona,()=>redirectOf(()=>setLeaveReasonActiveAction(form({id:row.id,active:'false'}))));
   expect(deactivated.result).toMatch(new RegExp(`^${PAGE}\\?toast=`));
   const [after]=await owner.db.select({name:schema.leaveReason.name,active:schema.leaveReason.active}).from(schema.leaveReason).where(eq(schema.leaveReason.id,row.id));
   expect(after).toEqual({name:`${name} renamed`,active:false});
   // A duplicate returns to the page with the error, writing nothing.
   const duplicate=await redirectOf(()=>createLeaveReasonAction(form({name:`${name.toUpperCase()} RENAMED`})));
   expect(duplicate).toMatch(new RegExp(`^${PAGE}\\?error=`));
   expect(decodeURIComponent(duplicate)).toContain('admin.leaveReasons.errorNameTaken');
  }
  state.session=employeeCtx();
  const before=(await owner.db.select({id:schema.leaveReason.id}).from(schema.leaveReason)).length;
  expect(await redirectOf(()=>createLeaveReasonAction(form({name:'Fictional forged'})))).toBe('/');
  expect((await owner.db.select({id:schema.leaveReason.id}).from(schema.leaveReason)).length).toBe(before);
 },300_000);
});
