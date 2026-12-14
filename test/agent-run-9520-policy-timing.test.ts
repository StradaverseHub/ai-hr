/** Migration 9520 (AI-native S4, agents and agent runs) access-rule timing at group scale (ADR 0181 rule 2,
 * FUTURE-BUILD-CONTRACT; ratchet test/read-cost-ratchets.test.ts, policy-rewrite-evidence.json).
 *
 * 9520 adds four tables (app.ai_agent_release_gate, app.ai_agent, app.ai_agent_run, app.ai_agent_run_step) with forced
 * row security and six policies, and four RESTRICTIVE application rules on existing tables (teras_mandate,
 * teras_outcome_followup, teras_learning_signal: INSERT only; teras_task_memory: every command). No old rule text
 * changes. The new rules admit the physical owner (the definers) for the session's tenant, the owner's own session for
 * the gate and for waiting runs, and refuse an acting session; every condition is a per-statement InitPlan and none calls
 * a function with a column of the row. This case builds the 71-company / 1,000-employment scale fixture, writes 6,000
 * runs over the 71 companies with two steps each and 2,000 runs of a second tenant, and:
 *  - as the application role under row security, EXPLAIN ANALYZEs the readers (app.ai_agent_run_mine and
 *    app.ai_agent_run_admin) for the group, multi-company and single-company administrators. Each stays within the
 *    ceilings and returns exactly the newest rows an independent owner query names; the administrator reader is held to
 *    what it adds to the shared company-scope answer (as 9510's);
 *  - as the application role, EXPLAIN ANALYZEs a read of teras_task_memory, whose new RESTRICTIVE rule applies to reads;
 *  - as a restricted owner under forced row security, EXPLAIN ANALYZEs the definers' own statements: InitPlans, never a
 *    per-row SubPlan; one tenant only (independent counts); within the ceilings.
 * Every measurement is printed as a POLICY_TIMING_9520 line. Fictional data only. */
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../db/client';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';

/** First ceilings (rule 15): generous until the CI runner's values are recorded from POLICY_TIMING_9520 lines. */
const LIMITS={executionMs:500,planningMs:200};
const SHARED_SCOPE="select app.access_workforce_companies('workforce.view')";
const SHARED_SCOPE_MAX_MS=2000;
const CASE_TIMEOUT=300_000;
const RUNS=6000,OTHER_TENANT_RUNS=2000;
const TABLES=['app.ai_agent_run','app.ai_agent_run_step','app.ai_agent','app.ai_agent_release_gate'] as const;
let b:Base,other:Base,fixture:ScaleFixture;

type Plan={'Node Type':string;'Parent Relationship'?:string;Plans?:Plan[]};
type Explained={plan:Plan;executionMs:number;planningMs:number};
const nodes=(n:Plan):Plan[]=>[n,...(n.Plans??[]).flatMap(nodes)];
const round=(n:number)=>Math.round(n*100)/100;
function parse(rows:readonly Record<string,unknown>[]):Explained{
 const [result]=rows[0]['QUERY PLAN'] as [{Plan:Plan;'Execution Time':number;'Planning Time':number}];
 return {plan:result.Plan,executionMs:result['Execution Time'],planningMs:result['Planning Time']};
}
function held(label:string,explained:Explained,extra:Record<string,unknown>={},sharedMs=0){
 console.log('POLICY_TIMING_9520 '+JSON.stringify({label,executionMs:round(explained.executionMs),planningMs:round(explained.planningMs),...extra}));
 expect(sharedMs,`${label}: the shared company-scope answer, ms`).toBeLessThanOrEqual(SHARED_SCOPE_MAX_MS);
 expect(explained.executionMs,`${label}: execution ms`).toBeLessThanOrEqual(LIMITS.executionMs+sharedMs);
 expect(explained.planningMs,`${label}: planning ms`).toBeLessThanOrEqual(LIMITS.planningMs);
}

/** Runs and two steps each, written as the test owner (row security does not apply to it), in bulk. A third have
 * finished, a third wait for a person and a third were refused; each satisfies the tables' checks. */
async function writeRuns(tenantId:string,companyIds:readonly string[],grantors:readonly string[],count:number){
 await owner.client.unsafe(`insert into app.ai_agent_run(tenant_id,id,mandate_id,mandate_version,agent_id,grantor_user_id,company_id,skill_key,
   input_digest,trigger,state,outcome_reason,steps_done,ai_generation,waiting_review_id,operation_key,created_at,updated_at,finished_at)
  select $1::uuid,gen_random_uuid(),gen_random_uuid(),1,gen_random_uuid(),($3::uuid[])[1+n%cardinality($3::uuid[])],
   ($2::uuid[])[1+n%cardinality($2::uuid[])],'leave.apply_for_me',encode(sha256(convert_to('input '||n,'UTF8')),'hex'),'now',
   case k when 0 then 'completed' when 1 then 'awaiting_human' else 'refused' end,case k when 2 then 'no_authority' end,2,0,
   case k when 1 then gen_random_uuid() end,gen_random_uuid(),now()-make_interval(mins=>n),now()-make_interval(mins=>n),
   case when k<>1 then now()-make_interval(mins=>n) end
  from generate_series(1,$4::integer) n cross join lateral (select n%3 as k) x`,[tenantId,`{${companyIds.join(',')}}`,`{${grantors.join(',')}}`,count]);
 await owner.client.unsafe(`insert into app.ai_agent_run_step(tenant_id,run_id,mandate_id,seq,tool,contract,state,outside_text,created_at,updated_at)
  select r.tenant_id,r.id,r.mandate_id,s.seq,case s.seq when 1 then 'read' else 'preview' end,null,'done',true,r.created_at,r.created_at
  from app.ai_agent_run r cross join (values (1),(2)) s(seq) where r.tenant_id=$1::uuid`,[tenantId]);
}

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 other=await seedBase();
 const {group,multi,single}=fixture.personas;
 const grantors=[group.userId!,single.userId!,multi.userId!,...Array.from({length:47},()=>randomUUID())];
 await writeRuns(b.tenantId,fixture.companyIds,grantors,RUNS);
 await writeRuns(other.tenantId,[other.companyId],[randomUUID(),randomUUID()],OTHER_TENANT_RUNS);
 await owner.client.unsafe('analyze app.ai_agent_run, app.ai_agent_run_step');
},600_000);
afterAll(closeAll);

async function newest(where:string,params:unknown[],limit=100):Promise<string[]>{
 const rows=await owner.client.unsafe(`select r.id::text as id from app.ai_agent_run r ${where} order by r.created_at desc,r.id desc limit ${limit}`,params as never[]);
 return rows.map(r=>String(r.id));
}

describe('9520 agent run access rules at group scale (71 companies, 1,000 employments, 6,000 runs)',()=>{
 it('the readers, as the application role, stay bounded and return exactly the newest rows each reader may see',async()=>{
  expect(fixture.companyIds).toHaveLength(71);
  const [counts]=await owner.client<{mine:number;other:number;steps:number}[]>`select
   (select count(*)::int from app.ai_agent_run where tenant_id=${b.tenantId}::uuid) as mine,
   (select count(*)::int from app.ai_agent_run where tenant_id=${other.tenantId}::uuid) as other,
   (select count(*)::int from app.ai_agent_run_step where tenant_id=${b.tenantId}::uuid) as steps`;
  expect(counts).toEqual({mine:RUNS,other:OTHER_TENANT_RUNS,steps:2*RUNS});
  const {group,multi,single}=fixture.personas;
  const tenant=`where r.tenant_id='${b.tenantId}'::uuid`;
  const expected={
   group:await newest(tenant,[]),multi:await newest(tenant,[]),
   single:await newest(`${tenant} and r.company_id=$1::uuid`,[fixture.singleCompanyId]),
   mineGroup:await newest(`${tenant} and r.grantor_user_id=$1::uuid`,[group.userId!]),
   mineSingle:await newest(`${tenant} and r.grantor_user_id=$1::uuid`,[single.userId!]),
  };
  expect(expected.group).toHaveLength(100);expect(expected.single.length).toBeGreaterThan(10);expect(expected.mineGroup).toHaveLength(100);
  expect(new Set([...expected.single,...expected.group]).size).toBeGreaterThan(100);
  expect(new Set([...expected.mineGroup,...expected.mineSingle]).size).toBe(200);
  const cases:[string,SessionContext,string,string[]][]=[
   ['admin group',group,'app.ai_agent_run_admin(null::uuid,null::timestamptz,null::uuid,100)',expected.group],
   ['admin multi',multi,'app.ai_agent_run_admin(null::uuid,null::timestamptz,null::uuid,100)',expected.multi],
   ['admin single',single,'app.ai_agent_run_admin(null::uuid,null::timestamptz,null::uuid,100)',expected.single],
   ['admin group, one company',group,`app.ai_agent_run_admin('${fixture.singleCompanyId}'::uuid,null::timestamptz,null::uuid,100)`,expected.single],
   ['mine group',group,'app.ai_agent_run_mine(null::timestamptz,null::uuid,100)',expected.mineGroup],
   ['mine single',single,'app.ai_agent_run_mine(null::timestamptz,null::uuid,100)',expected.mineSingle],
  ];
  for(const [label,ctx,call,ids] of cases){
   const explained=await withTenant(ctx,async tx=>{
    const [profile]=await tx.execute<{role:string;bypass:boolean;rowSecurity:string}>(sql`select current_user::text as role,
     (select rolbypassrls from pg_roles where rolname=current_user) as bypass,current_setting('row_security') as "rowSecurity"`);
    expect(profile,label).toEqual({role:'ai_hr_app',bypass:false,rowSecurity:'on'});
    return parse(await tx.execute<Record<string,unknown>>(sql.raw(`explain (analyze, buffers, format json) select ${call}`)));
   });
   const shared=label==='admin multi'||label==='admin single'?await withTenant(ctx,async tx=>
    parse(await tx.execute<Record<string,unknown>>(sql.raw(`explain (analyze, buffers, format json) ${SHARED_SCOPE}`)))):null;
   held(label,explained,{rows:ids.length,...(shared?{sharedScopeMs:round(shared.executionMs)}:{})},shared?.executionMs??0);
   const got=await withTenant(ctx,async tx=>(await tx.execute<{v:{id:string}[]}>(sql.raw(`select ${call} as v`)))[0].v.map(r=>r.id));
   expect(got,label).toEqual(ids);
  }
  // The RESTRICTIVE rule on teras_task_memory applies to reads too: one InitPlan per statement, no per-row SubPlan.
  const memory=await withTenant(group,async tx=>parse(await tx.execute<Record<string,unknown>>(sql.raw(
   'explain (analyze, buffers, format json) select count(*) from public.teras_task_memory'))));
  const all=nodes(memory.plan);
  held('task memory read',memory,{initPlans:all.filter(n=>n['Parent Relationship']==='InitPlan').length});
  expect(all.filter(n=>n['Parent Relationship']==='SubPlan'),'task memory: no per-row SubPlan').toEqual([]);
 },CASE_TIMEOUT);

 it('as a restricted owner under forced row security the rules are per-statement InitPlans, see one tenant and stay bounded',async()=>{
  const role='ai_agent_run_timing_'+randomUUID().replaceAll('-',''),rollback=new Error('rollback-9520-timing-owner');
  const {group}=fixture.personas;
  let measured=0;
  await expect(owner.db.transaction(async tx=>{
   await tx.execute(sql.raw(`CREATE ROLE ${role} NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS`));
   await tx.execute(sql.raw(`GRANT USAGE ON SCHEMA public,app TO ${role}`));
   await tx.execute(sql.raw(`GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO ${role}`));
   for(const table of TABLES)await tx.execute(sql.raw(`ALTER TABLE ${table} OWNER TO ${role}`));
   await tx.execute(sql.raw(`SET LOCAL ROLE ${role}`));
   await tx.execute(sql`select set_config('app.tenant_id',${b.tenantId},true),set_config('app.user_id',${group.userId!},true)`);
   const [shape]=await tx.execute<{current:string;sessionIsOwner:boolean;forced:boolean}>(sql`select current_user::text as current,
    session_user::text=current_user::text as "sessionIsOwner",
    (select bool_and(c.relrowsecurity and c.relforcerowsecurity and pg_catalog.pg_get_userbyid(c.relowner)=current_user::text) from pg_catalog.pg_class c
     where c.oid in ('app.ai_agent_run'::regclass,'app.ai_agent_run_step'::regclass,'app.ai_agent'::regclass,'app.ai_agent_release_gate'::regclass)) as forced`);
   expect(shape).toEqual({current:role,sessionIsOwner:false,forced:true});
   const count=async(table:string)=>Number((await tx.execute<{n:number}>(sql.raw(`select count(*)::int as n from ${table}`)))[0].n);
   expect(await count('app.ai_agent_run')).toBe(RUNS);
   expect(await count('app.ai_agent_run_step')).toBe(2*RUNS);
   // The gate's one row is visible to its owner as a definer.
   expect(await count('app.ai_agent_release_gate')).toBe(1);
   const t=`'${b.tenantId}'::uuid`,me=`'${group.userId}'::uuid`;
   const statements=[
    ['owner whole table','select count(*) from app.ai_agent_run r'],
    ['owner group page',`select r.id from app.ai_agent_run r where r.tenant_id=${t} order by r.created_at desc,r.id desc limit 100`],
    ['owner one company page',`select r.id from app.ai_agent_run r where r.tenant_id=${t} and r.company_id=any(array['${fixture.singleCompanyId}']::uuid[])
      order by r.created_at desc,r.id desc limit 100`],
    ['owner all companies page',`select r.id from app.ai_agent_run r where r.tenant_id=${t} and r.company_id=any(array[${fixture.companyIds.map(id=>`'${id}'`).join(',')}]::uuid[])
      order by r.created_at desc,r.id desc limit 100`],
    ['owner grantor page',`select r.id from app.ai_agent_run r where r.tenant_id=${t} and r.grantor_user_id=${me} order by r.created_at desc,r.id desc limit 100`],
    ['owner run steps',`select s.seq from app.ai_agent_run_step s join app.ai_agent_run r on r.tenant_id=s.tenant_id and r.id=s.run_id
      where r.tenant_id=${t} and r.grantor_user_id=${me} order by r.created_at desc,s.seq limit 100`],
    ['owner steps whole table','select count(*) from app.ai_agent_run_step s'],
   ] as const;
   for(const [label,statement] of statements){
    const explained=parse(await tx.execute<Record<string,unknown>>(sql.raw(`explain (analyze, buffers, format json) ${statement}`)));
    const all=nodes(explained.plan);
    held(label,explained,{initPlans:all.filter(n=>n['Parent Relationship']==='InitPlan').length,
     subPlans:all.filter(n=>n['Parent Relationship']==='SubPlan').length});
    expect(all.some(n=>n['Parent Relationship']==='InitPlan'),`${label}: the rule is an InitPlan`).toBe(true);
    expect(all.filter(n=>n['Parent Relationship']==='SubPlan'),`${label}: no per-row SubPlan`).toEqual([]);
    measured++;
   }
   await tx.execute(sql`select set_config('app.tenant_id',${other.tenantId},true)`);
   expect(await count('app.ai_agent_run')).toBe(OTHER_TENANT_RUNS);
   expect(await count('app.ai_agent_run_step')).toBe(2*OTHER_TENANT_RUNS);
   throw rollback;
  })).rejects.toBe(rollback);
  expect(measured).toBe(7);
 },CASE_TIMEOUT);
});
