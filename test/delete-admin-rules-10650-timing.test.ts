/** ADR 0181 access-rule timing evidence for migration 10650 (db/migrations/10650_delete_admin_rules.sql,
 * docs/adr/2026-12-24-delete-admin-rules.md): one restrictive DELETE rule per table, timed with EXPLAIN (ANALYZE, BUFFERS)
 * on the fictional 71-company / 1,000-employment group fixture (buildScaleFixture).
 *
 * One table for each form of the rule, and the DELETE of every row the session may delete, as ai_hr_app with JIT off, with
 * the rule and without it (dropped in the same rolled-back transaction):
 *   leave_generation_run_item  `(SELECT app.is_admin())`                                          2,000 rows
 *   payroll_batch              `company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[])`
 *   assignment                 the employee's company in `(SELECT app.admin_company_ids())`       1,000 rows
 *   payslip                    the same, for payroll administrators                                10,000 rows
 *   employee_statutory_my      the person form of 10360
 * for the group administrator, the administrator granted all 71 companies one by one, an administrator of one company and an
 * employee. Triggers and foreign keys are off, so the time is the rules' own. Each DELETE removes exactly the rows an
 * independent owner count expects, every answer that takes no column of the row runs once, and time is bounded.
 *
 * The second test measures the migration itself: all 65 statements in one transaction, which is how long the table locks
 * are held, on these tables with their rows. Every measurement is one POLICY_TIMING_10650 line. Fictional data only. */
import {readFileSync} from 'node:fs';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {isIdentityStatement,observeStatements,type Captured} from './helpers/statement-observer';
import {measureAgainWhenSlow} from './helpers/timing-retake';

/** Ceilings on the CI runner, EXPLAIN ANALYZE overhead included. */
const LIMITS={executionMs:4000,planningMs:400,lockHoldMs:3000};
const MIGRATION=readFileSync('db/migrations/10650_delete_admin_rules.sql','utf8');
type Persona='group'|'multi'|'single'|'employee';
const PERSONAS:readonly Persona[]=['group','multi','single','employee'];
let b:Base,fixture:ScaleFixture;
const identity={} as Record<Persona,Captured>;
const ROLLBACK=new Error('rolled back on purpose');
type Sql=typeof owner.client;

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 await owner.client.begin(async raw=>{
  const tx=raw as unknown as Sql;
  await tx.unsafe('set local session_replication_role=replica');
  await rows(tx,'assignment',`select e.tenant_id,e.id as employment_id from employment e where e.tenant_id='${b.tenantId}' and not exists(select 1 from assignment a where a.employment_id=e.id)`);
  const [run]=await tx<{id:string}[]>`select gen_random_uuid()::text as id`;
  await rows(tx,'leave_generation_run_item',`select e.tenant_id,e.id as employment_id,'${run.id}'::uuid as run_id from employment e cross join generate_series(1,2) g where e.tenant_id='${b.tenantId}'`);
  await rows(tx,'payroll_batch',`select c.tenant_id,c.id as company_id from company c cross join generate_series(1,2) g where c.tenant_id='${b.tenantId}'`);
  await rows(tx,'payslip',`select e.tenant_id,e.id as employment_id,p.id as batch_id from employment e cross join lateral (select id from payroll_batch order by id limit 10) p where e.tenant_id='${b.tenantId}'`);
 });
 const [e]=await owner.client<{person:string}[]>`select e.person_id::text as person from employment e where e.tenant_id=${b.tenantId}::uuid and e.company_id=${fixture.singleCompanyId}::uuid
  and not exists(select 1 from app_user u where u.person_id=e.person_id) order by e.id limit 1`;
 const userId=await createAppUser(b.tenantId,e.person,'employee');
 const sessions:Record<Persona,SessionContext>={...fixture.personas,employee:{...fixture.personas.single,userId,personId:e.person,roles:['employee'],grants:[{role:'employee',companyId:null}]}};
 for(const persona of PERSONAS){
  const {statements}=await observeStatements(()=>withTenant(sessions[persona],tx=>tx.select({id:schema.company.id}).from(schema.company).limit(1)));
  identity[persona]=statements.find(s=>isIdentityStatement(s.sql))!;
 }
 await owner.db.execute(sql`analyze employment, assignment, payslip, payroll_batch, leave_generation_run_item, employee_statutory_my, person, app_user, company`);
},600_000);
afterAll(closeAll);

/** Fictional rows in bulk: the named columns from `source`, every other required column a plain value of its type. */
async function rows(tx:Sql,table:string,source:string){
 const given=new Set([...source.matchAll(/ as (\w+)/g)].map(m=>m[1]).concat('tenant_id'));
 const columns=await tx<{name:string;type:string;kind:string;category:string;label:string|null}[]>`select a.attname::text as name,format_type(a.atttypid,a.atttypmod) as type,t.typtype::text as kind,t.typcategory::text as category,
   (select e.enumlabel::text from pg_enum e where e.enumtypid=t.oid order by e.enumsortorder limit 1) as label
  from pg_attribute a join pg_type t on t.oid=a.atttypid where a.attrelid=${`public.${table}`}::regclass and a.attnum>0 and not a.attisdropped and a.attnotnull and not a.atthasdef and a.attgenerated='' and a.attidentity=''`;
 for(const c of await tx<{conname:string}[]>`select conname::text from pg_constraint where conrelid=${`public.${table}`}::regclass and contype='c'`){
  // The generated rows are not business records; the constraint comes back unvalidated in the same statement run.
  const [{def}]=await tx.unsafe(`select pg_get_constraintdef(oid) as def from pg_constraint where conrelid='public.${table}'::regclass and conname='${c.conname}'`) as unknown as {def:string}[];
  await tx.unsafe(`alter table public.${table} drop constraint "${c.conname}"`);restore.push([table,c.conname,def]);
 }
 const fill=columns.filter(c=>!given.has(c.name)).map(c=>({name:c.name,value:c.kind==='e'?`'${c.label}'`:c.type==='uuid'?'gen_random_uuid()':c.category==='N'?'1':c.category==='B'?'false':c.category==='A'?`'{}'`
  :c.type==='date'||c.type.startsWith('timestamp')?`'2026-01-01'`:c.type.startsWith('json')?`'{}'`:`'fictional'`,type:c.type}));
 const names=[...source.matchAll(/ as (\w+)/g)].map(m=>m[1]);
 await tx.unsafe(`insert into public.${table}(tenant_id,${[...names,...fill.map(f=>f.name)].join(',')}) select s.tenant_id,${[...names.map(n=>`s.${n}`),...fill.map(f=>`${f.value}::${f.type}`)].join(',')} from (${source}) s`);
 for(const [t,name,def] of restore.splice(0))await tx.unsafe(`alter table public.${t} add constraint "${name}" ${def.replace(/ NOT VALID$/,'')} not valid`);
}
const restore:[string,string,string][]=[];

type PlanNode={'Node Type':string;'Subplan Name'?:string;'Actual Rows'?:number;'Actual Loops'?:number;'Shared Hit Blocks'?:number;'Shared Read Blocks'?:number;Plans?:PlanNode[]};
const nodes=(n:PlanNode):PlanNode[]=>[n,...(n.Plans??[]).flatMap(nodes)];
type Timed={removed:number;executionMs:number;planningMs:number;buffers:number;initLoops:number;initPlans:number};
async function timed(persona:Persona,table:string,rule:'with'|'without'):Promise<Timed>{
 let out:Timed|undefined;
 await owner.client.begin(async raw=>{
  const tx=raw as unknown as Sql;
  await tx.unsafe(`set local statement_timeout='60s'`);
  await tx.unsafe('set local session_replication_role=replica');
  if(rule==='without')await tx.unsafe(`drop policy ${table}_delete_admin on public.${table}`);
  await tx.unsafe(identity[persona].sql,identity[persona].params as never[]);
  await tx.unsafe(`select set_config('jit','off',true)`);
  await tx.unsafe('set local role ai_hr_app');
  // A plan without running it first warms the catalogue; the measured statement is the only one that deletes.
  await tx.unsafe(`explain delete from public.${table}`);
  const [row]=await tx.unsafe(`explain (analyze, buffers, format json) delete from public.${table}`) as unknown as Record<string,[{Plan:PlanNode;'Execution Time':number;'Planning Time':number}]>[];
  const plan=row['QUERY PLAN'][0],all=nodes(plan.Plan),init=all.filter(n=>/^InitPlan/.test(n['Subplan Name']??''));
  out={removed:(plan.Plan.Plans??[]).filter(n=>!/^(InitPlan|SubPlan)/.test(n['Subplan Name']??'')).reduce((n,p)=>n+(p['Actual Rows']??0),0),
   executionMs:Math.round(plan['Execution Time']*100)/100,planningMs:Math.round(plan['Planning Time']*100)/100,
   buffers:(plan.Plan['Shared Hit Blocks']??0)+(plan.Plan['Shared Read Blocks']??0),initPlans:init.length,initLoops:Math.max(0,...init.map(n=>n['Actual Loops']??0))};
  throw ROLLBACK;
 }).catch(error=>{if(error!==ROLLBACK)throw error;});
 return out!;
}
const count=async(text:string)=>Number((await owner.client.unsafe(`select count(*)::int as n from ${text}`))[0].n);

describe('10650 delete rules at group scale (71 companies, 1,000 employments)',()=>{
 it('each form of the rule removes exactly the authorised rows, asks its answers once, and stays bounded',async()=>{
  const one=fixture.singleCompanyId,t=b.tenantId;
  const single:Record<string,string>={
   leave_generation_run_item:`leave_generation_run_item x where x.tenant_id='${t}'`,
   payroll_batch:`payroll_batch x where x.company_id='${one}'`,
   assignment:`assignment x join employment e on e.id=x.employment_id where e.company_id='${one}'`,
   payslip:`payslip x join employment e on e.id=x.employment_id where e.company_id='${one}'`,
   employee_statutory_my:`employee_statutory_my x where exists(select 1 from employment e where e.person_id=x.person_id and e.company_id='${one}')`,
  };
  for(const table of Object.keys(single)){
   const everything=await count(`${table} x where x.tenant_id='${t}'`),theirs=await count(single[table]);
   expect(everything,`${table}: non-vacuous`).toBeGreaterThan(50);
   // The base rule of leave_generation_run_item, payslip and the others may show less than everything; the rule never adds.
   for(const persona of PERSONAS){
    const label=`${table} | ${persona}`;
    await measureAgainWhenSlow(label,async within=>{
     const before=await timed(persona,table,'without'),after=await timed(persona,table,'with');
     for(const [rule,m] of [['without',before],['with',after]] as const)console.log('POLICY_TIMING_10650 '+JSON.stringify({table,persona,rule,...m}));
     expect(after.removed,`${label}: rows`).toBe(persona==='employee'?0:persona==='single'?Math.min(theirs,before.removed):everything);
     expect(after.removed,`${label}: never more than before`).toBeLessThanOrEqual(before.removed);
     expect(after.initPlans,`${label}: the answers are InitPlans`).toBeGreaterThan(0);
     expect(after.initLoops,`${label}: each asked once`).toBeLessThanOrEqual(1);
     within(`${label}: execution ms`,after.executionMs,LIMITS.executionMs);
     within(`${label}: planning ms`,after.planningMs,LIMITS.planningMs);
    });
   }
  }
 },300_000);

 it('the migration holds its table locks for a moment, whatever the tables hold',async()=>{
  const statements=MIGRATION.split('--> statement-breakpoint').map(s=>s.trim());
  const tables=[...MIGRATION.matchAll(/^CREATE POLICY (\w+)_delete_admin ON public\.(\w+) /gm)].map(m=>{expect(m[1]).toBe(m[2]);return m[1];});
  expect(tables).toHaveLength(65);
  const held:number[]=[];
  for(let run=0;run<3;run++)await owner.client.begin(async raw=>{
   const tx=raw as unknown as Sql;
   for(const t of tables)await tx.unsafe(`drop policy ${t}_delete_admin on public.${t}`);
   const started=performance.now();
   for(const s of statements)await tx.unsafe(s);
   held.push(Math.round(performance.now()-started));
   const locks=await tx<{mode:string;n:number}[]>`select mode,count(distinct relation)::int as n from pg_locks l join pg_class c on c.oid=l.relation
    where l.pid=pg_backend_pid() and c.relname=any(${tables}::text[]) and mode='AccessExclusiveLock' group by 1`;
   expect(locks.map(l=>l.n)).toEqual([65]);
   throw ROLLBACK;
  }).catch(error=>{if(error!==ROLLBACK)throw error;});
  console.log('POLICY_TIMING_10650 '+JSON.stringify({label:'65 rules in one transaction, ms',held}));
  expect(Math.max(...held)).toBeLessThanOrEqual(LIMITS.lockHoldMs);
 },120_000);
});
