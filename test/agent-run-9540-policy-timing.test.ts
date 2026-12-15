/** Migration 9540 (AI-native S7, one Leave skill end to end) access-rule timing at group scale (ADR 0181 rule 2,
 * FUTURE-BUILD-CONTRACT; ratchet test/read-cost-ratchets.test.ts, policy-rewrite-evidence.json).
 *
 * 9540 adds one table with forced row security, app.ai_agent_run_goal, with its definer rule (the physical owner, for the
 * session's tenant), and one rule on app.ai_agent_run: the owner's own session (the resume tick) reads proposed runs, as
 * 9520's rule lets it read waiting ones. No old rule text changes. Every condition is a per-statement InitPlan and none
 * calls a function with a column of the row. This case builds the 71-company / 1,000-employment scale fixture, writes
 * 6,000 runs over the 71 companies (a quarter each completed, waiting, refused and proposed; a goal for every open run)
 * and 2,000 runs of a second tenant, and:
 *  - as the application role under row security, EXPLAIN ANALYZEs Today (app.ai_agent_run_today) for the group,
 *    multi-company and single-company personas: within the ceilings, exactly the rows an independent owner query names;
 *  - as a restricted owner under forced row security, EXPLAIN ANALYZEs the definers' goal statements (Today's page, one
 *    run's goal, the retention delete): InitPlans, never a per-row SubPlan; one tenant only (independent counts);
 *  - in the restricted owner's own session with no tenant (the resume tick), EXPLAIN ANALYZEs the open-run scan of
 *    app.ai_agent_run_close_ended: it sees exactly the proposed and waiting runs of every tenant, through InitPlans.
 * Every measurement is printed as a POLICY_TIMING_9540 line. Fictional data only. */
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../db/client';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';

/** First ceilings (rule 15): generous until the CI runner's values are recorded from POLICY_TIMING_9540 lines. */
const LIMITS={executionMs:500,planningMs:200};
const CASE_TIMEOUT=300_000;
const RUNS=6000,OTHER_TENANT_RUNS=2000;
let b:Base,other:Base,fixture:ScaleFixture;

type Plan={'Node Type':string;'Parent Relationship'?:string;Plans?:Plan[]};
type Explained={plan:Plan;executionMs:number;planningMs:number};
const nodes=(n:Plan):Plan[]=>[n,...(n.Plans??[]).flatMap(nodes)];
const round=(n:number)=>Math.round(n*100)/100;
function parse(rows:readonly Record<string,unknown>[]):Explained{
 const [result]=rows[0]['QUERY PLAN'] as [{Plan:Plan;'Execution Time':number;'Planning Time':number}];
 return {plan:result.Plan,executionMs:result['Execution Time'],planningMs:result['Planning Time']};
}
function held(label:string,explained:Explained,extra:Record<string,unknown>={}){
 console.log('POLICY_TIMING_9540 '+JSON.stringify({label,executionMs:round(explained.executionMs),planningMs:round(explained.planningMs),...extra}));
 expect(explained.executionMs,`${label}: execution ms`).toBeLessThanOrEqual(LIMITS.executionMs);
 expect(explained.planningMs,`${label}: planning ms`).toBeLessThanOrEqual(LIMITS.planningMs);
}
function perStatement(label:string,explained:Explained){
 const all=nodes(explained.plan);
 held(label,explained,{initPlans:all.filter(n=>n['Parent Relationship']==='InitPlan').length,
  subPlans:all.filter(n=>n['Parent Relationship']==='SubPlan').length});
 expect(all.some(n=>n['Parent Relationship']==='InitPlan'),`${label}: the rule is an InitPlan`).toBe(true);
 expect(all.filter(n=>n['Parent Relationship']==='SubPlan'),`${label}: no per-row SubPlan`).toEqual([]);
}

/** Runs written as the test owner (row security does not apply to it), in bulk: n%4 picks completed, waiting, refused or
 * proposed, each grantor takes blocks of four consecutive runs, one run every 5 minutes into the past. Every open run
 * has a goal. Each row satisfies the tables' checks. */
async function writeRuns(base:Base,companyIds:readonly string[],grantors:readonly string[],count:number){
 await owner.client.unsafe(`insert into app.ai_agent_run(tenant_id,id,mandate_id,mandate_version,agent_id,grantor_user_id,company_id,skill_key,
   input_digest,trigger,state,outcome_reason,steps_done,ai_generation,waiting_review_id,operation_key,created_at,updated_at,finished_at)
  select $1::uuid,gen_random_uuid(),gen_random_uuid(),1,gen_random_uuid(),($3::uuid[])[1+(n/4)%cardinality($3::uuid[])],
   ($2::uuid[])[1+n%cardinality($2::uuid[])],'leave.apply_for_me',encode(sha256(convert_to('input '||n,'UTF8')),'hex'),'now',
   case k when 0 then 'completed' when 1 then 'awaiting_human' when 2 then 'refused' else 'proposed' end,case k when 2 then 'no_authority' end,
   case k when 3 then 0 else 2 end,0,case k when 1 then gen_random_uuid() end,gen_random_uuid(),now()-make_interval(mins=>5*n),
   now()-make_interval(mins=>5*n),case when k in (0,2) then now()-make_interval(mins=>5*n) end
  from generate_series(1,$4::integer) n cross join lateral (select n%4 as k) x`,[base.tenantId,`{${companyIds.join(',')}}`,`{${grantors.join(',')}}`,count]);
 await owner.client.unsafe(`insert into app.ai_agent_run_goal(tenant_id,run_id,skill_key,goal,planner)
  select r.tenant_id,r.id,r.skill_key,jsonb_build_object('intent','apply','employmentId',gen_random_uuid()::text,'leaveTypeId',$2::text,
   'startDate','2027-03-01','endDate','2027-03-02','durationType','full_day'),'model'
  from app.ai_agent_run r where r.tenant_id=$1::uuid and r.state in ('proposed','awaiting_human')`,[base.tenantId,base.annualLeaveTypeId]);
}

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 other=await seedBase();
 const {group,multi,single}=fixture.personas;
 const grantors=[group.userId!,single.userId!,multi.userId!,...Array.from({length:47},()=>randomUUID())];
 await writeRuns(b,fixture.companyIds,grantors,RUNS);
 await writeRuns(other,[other.companyId],[randomUUID(),randomUUID()],OTHER_TENANT_RUNS);
 await owner.client.unsafe('analyze app.ai_agent_run, app.ai_agent_run_goal');
},600_000);
afterAll(closeAll);

async function counts(tenantId:string){
 const [row]=await owner.client<{runs:number;open:number;goals:number}[]>`select
  (select count(*)::int from app.ai_agent_run where tenant_id=${tenantId}::uuid) as runs,
  (select count(*)::int from app.ai_agent_run where tenant_id=${tenantId}::uuid and state in ('proposed','awaiting_human')) as open,
  (select count(*)::int from app.ai_agent_run_goal where tenant_id=${tenantId}::uuid) as goals`;
 return row;
}

describe('9540 agent run goal and Today access rules at group scale (71 companies, 1,000 employments, 6,000 runs)',()=>{
 it('Today, as the application role, stays bounded and returns exactly the caller\'s open runs first, newest first, with their goals',async()=>{
  expect(fixture.companyIds).toHaveLength(71);
  expect(await counts(b.tenantId)).toEqual({runs:RUNS,open:RUNS/2,goals:RUNS/2});
  expect(await counts(other.tenantId)).toEqual({runs:OTHER_TENANT_RUNS,open:OTHER_TENANT_RUNS/2,goals:OTHER_TENANT_RUNS/2});
  const [leaveType]=await owner.client<{name:string}[]>`select name from public.leave_type where id=${b.annualLeaveTypeId}::uuid`;
  const {group,multi,single}=fixture.personas;
  // Today's order: the open runs first, newest first, then those finished in the last 3 days, newest first. Each persona
  // has 60 open runs, so the page is ten open ones.
  const newest=async(grantor:string)=>(await owner.client<{id:string;state:string}[]>`select r.id::text as id,r.state from app.ai_agent_run r
   where r.tenant_id=${b.tenantId}::uuid and r.grantor_user_id=${grantor}::uuid and (r.finished_at is null or r.finished_at>=now()-interval '3 days')
   order by r.finished_at is null desc,r.created_at desc,r.id desc limit 10`).map(r=>({id:r.id,state:r.state}));
  const cases:[string,SessionContext][]=[['today group',group],['today multi',multi],['today single',single]];
  for(const [label,ctx] of cases){
   const expected=await newest(ctx.userId!);
   expect(expected,label).toHaveLength(10);
   expect(new Set(expected.map(r=>r.state)),label).toEqual(new Set(['awaiting_human','proposed']));
   const explained=await withTenant(ctx,async tx=>{
    const [profile]=await tx.execute<{role:string;bypass:boolean;rowSecurity:string}>(sql`select current_user::text as role,
     (select rolbypassrls from pg_roles where rolname=current_user) as bypass,current_setting('row_security') as "rowSecurity"`);
    expect(profile,label).toEqual({role:'ai_hr_app',bypass:false,rowSecurity:'on'});
    return parse(await tx.execute<Record<string,unknown>>(sql.raw('explain (analyze, buffers, format json) select app.ai_agent_run_today(10)')));
   });
   held(label,explained,{rows:expected.length});
   type Row={runId:string;state:string;goal:Record<string,unknown>|null};
   const got=await withTenant(ctx,async tx=>(await tx.execute<{v:Row[]}>(sql`select app.ai_agent_run_today(10) as v`))[0].v);
   expect(got.map(r=>({id:r.runId,state:r.state})),label).toEqual(expected);
   // An open run shows its goal with the leave type's name; a finished one shows none.
   const open=new Set(['proposed','awaiting_human']);
   expect(got.map(r=>r.goal),label).toEqual(expected.map(r=>open.has(r.state)?{intent:'apply',
    startDate:'2027-03-01',endDate:'2027-03-02',durationType:'full_day',leaveTypeName:leaveType.name}:null));
  }
 },CASE_TIMEOUT);

 it('as a restricted owner the goal and resume-tick rules are per-statement InitPlans, see what they should and stay bounded',async()=>{
  const role='ai_agent_goal_timing_'+randomUUID().replaceAll('-',''),rollback=new Error('rollback-9540-timing-owner');
  const {group}=fixture.personas;
  const mine=await counts(b.tenantId),theirs=await counts(other.tenantId);
  const [one]=await owner.client<{id:string}[]>`select id::text as id from app.ai_agent_run where tenant_id=${b.tenantId}::uuid and state='proposed'
   order by created_at desc,id desc limit 1`;
  let measured=0;
  await expect(owner.db.transaction(async tx=>{
   await tx.execute(sql.raw(`CREATE ROLE ${role} NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS`));
   await tx.execute(sql.raw(`GRANT USAGE ON SCHEMA public,app TO ${role}`));
   await tx.execute(sql.raw(`GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO ${role}`));
   // The tick's scan reads the mandate tables as their owner too (row security enabled, not forced).
   for(const table of ['app.ai_agent_run','app.ai_agent_run_goal','public.teras_mandate','public.teras_mandate_job_type_enablement','public.teras_mandate_control'])
    await tx.execute(sql.raw(`ALTER TABLE ${table} OWNER TO ${role}`));
   await tx.execute(sql.raw(`SET LOCAL ROLE ${role}`));
   await tx.execute(sql`select set_config('app.tenant_id',${b.tenantId},true),set_config('app.user_id',${group.userId!},true)`);
   const [shape]=await tx.execute<{current:string;sessionIsOwner:boolean;forced:boolean}>(sql`select current_user::text as current,
    session_user::text=current_user::text as "sessionIsOwner",
    (select bool_and(c.relrowsecurity and c.relforcerowsecurity and pg_catalog.pg_get_userbyid(c.relowner)=current_user::text) from pg_catalog.pg_class c
     where c.oid in ('app.ai_agent_run'::regclass,'app.ai_agent_run_goal'::regclass)) as forced`);
   expect(shape).toEqual({current:role,sessionIsOwner:false,forced:true});
   const count=async(table:string)=>Number((await tx.execute<{n:number}>(sql.raw(`select count(*)::int as n from ${table}`)))[0].n);
   expect(await count('app.ai_agent_run')).toBe(mine.runs);
   expect(await count('app.ai_agent_run_goal')).toBe(mine.goals);
   const t=`'${b.tenantId}'::uuid`,me=`'${group.userId}'::uuid`;
   const statements=[
    ['owner goals whole table','select count(*) from app.ai_agent_run_goal g'],
    ['owner today page',`select r.id,r.state,g.goal->>'intent' from (
       (select o.* from app.ai_agent_run o where o.tenant_id=${t} and o.grantor_user_id=${me} and o.finished_at is null
        order by o.created_at desc,o.id desc limit 10)
       union all
       (select f.* from app.ai_agent_run f where f.tenant_id=${t} and f.grantor_user_id=${me}
         and f.finished_at>=clock_timestamp()-interval '3 days' order by f.created_at desc,f.id desc limit 10)) r
      left join app.ai_agent_run_goal g on g.tenant_id=r.tenant_id and g.run_id=r.id
      order by r.finished_at is null desc,r.created_at desc,r.id desc limit 10`],
    ['owner one goal',`select g.goal,g.planner from app.ai_agent_run_goal g where g.tenant_id=${t} and g.run_id='${one.id}'::uuid`],
    ['owner retention delete',`delete from app.ai_agent_run_goal g where g.tenant_id=${t} and g.run_id='${one.id}'::uuid`],
   ] as const;
   for(const [label,statement] of statements){
    perStatement(label,parse(await tx.execute<Record<string,unknown>>(sql.raw(`explain (analyze, buffers, format json) ${statement}`))));
    measured++;
   }
   expect(await count('app.ai_agent_run_goal')).toBe(mine.goals-1);
   await tx.execute(sql`select set_config('app.tenant_id',${other.tenantId},true)`);
   expect(await count('app.ai_agent_run_goal')).toBe(theirs.goals);

   // The owner's own session with no tenant and no login (the resume tick): the open runs of every tenant, nothing else.
   await tx.execute(sql.raw(`SET LOCAL SESSION AUTHORIZATION ${role}`));
   await tx.execute(sql`select set_config('app.tenant_id','',true),set_config('app.user_id','',true)`);
   const [session]=await tx.execute<{sessionIsOwner:boolean}>(sql`select session_user::text=current_user::text and current_user::text=${role} as "sessionIsOwner"`);
   expect(session.sessionIsOwner).toBe(true);
   expect(await count('app.ai_agent_run')).toBe(mine.open+theirs.open);
   expect(await count('app.ai_agent_run_goal')).toBe(0);
   // app.ai_agent_run_close_ended's page: every run here names a mandate that does not exist, so each open run is due.
   const scan=`select d.tenant_id,array_agg(d.id order by d.id) as runs from (
     select r.tenant_id,r.id from app.ai_agent_run r
     left join public.teras_mandate m on m.tenant_id=r.tenant_id and m.id=r.mandate_id
     left join public.teras_mandate_job_type_enablement k on k.tenant_id=r.tenant_id and k.job_type='agent_skill'
     left join public.teras_mandate_control c on c.tenant_id=r.tenant_id
     where r.state in ('proposed','awaiting_human')
      and (m.id is null or m.revoked_at is not null or clock_timestamp()>=m.valid_until or k.tenant_id is null or not k.enabled
       or coalesce(c.stopped,false))
     order by r.created_at,r.tenant_id,r.id limit 500) d
    group by d.tenant_id order by d.tenant_id`;
   perStatement('resume tick open-run page',parse(await tx.execute<Record<string,unknown>>(sql.raw(`explain (analyze, buffers, format json) ${scan}`))));
   measured++;
   const [page]=await tx.execute<{tenants:number;runs:number}>(sql.raw(`select count(*)::int as tenants,sum(cardinality(p.runs))::int as runs from (${scan}) p`));
   expect(page.runs).toBe(500);
   expect(page.tenants).toBeGreaterThanOrEqual(1);
   perStatement('resume tick open runs',parse(await tx.execute<Record<string,unknown>>(sql.raw(
    `explain (analyze, buffers, format json) select count(*) from app.ai_agent_run r where r.state in ('proposed','awaiting_human')`))));
   measured++;
   throw rollback;
  })).rejects.toBe(rollback);
  expect(measured).toBe(6);
  expect(await counts(b.tenantId)).toEqual(mine);
 },CASE_TIMEOUT);
});
