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
 *  - in the restricted owner's own session with no tenant (the resume tick), counts the proposed and waiting runs of
 *    every tenant it sees, and EXPLAIN ANALYZEs app.ai_agent_run_close_ended's cause-driven page with one tenant stopped:
 *    that tenant's runs only, through InitPlans;
 *  - Today's finished part (PR 515 review item 2): with 4 runs of one grantor finished in the last 3 days, then with 600
 *    more finished before that, the part reads ai_agent_run_grantor_finished, returns the same 4, and reads no more;
 *  - the tick's close when no mandate has ended (review item 3): the same buffers with 4,200 open runs in three tenants
 *    as with none, and one statement per idle tick to close plus one to find due runs;
 *  - the tick's close with 3,000 agent-skill mandates expired before its watermark (2,700 of them 97 hours to 29 days ago, 300
 *    between 2 and 92 hours ago) and a tenant with agent skills off (PR 515 review round 2, item 2): the expired
 *    cause reads no mandate, and the page and the function read within a small constant of the same tick with none
 *    (the old unbounded form reads all 3,000).
 * The page mirrors below are the function's statement with its watermark (app.ai_agent_run_expiry_sweep) read as the
 * function reads it. Every measurement is printed as a POLICY_TIMING_9540 line. Fictional data only. */
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../db/client';
import {resetAgentTickThrottle,runAgentTick} from '../core/agent-run';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';

/** First ceilings (rule 15): generous until the CI runner's values are recorded from POLICY_TIMING_9540 lines. */
const LIMITS={executionMs:500,planningMs:200};
const CASE_TIMEOUT=300_000;
const RUNS=6000,OTHER_TENANT_RUNS=2000;
let b:Base,other:Base,fixture:ScaleFixture;

type Plan={'Node Type':string;'Parent Relationship'?:string;'Index Name'?:string;'Relation Name'?:string;'Actual Rows'?:number;'Shared Hit Blocks'?:number;
 'Shared Read Blocks'?:number;Plans?:Plan[]};
type Explained={plan:Plan;executionMs:number;planningMs:number};
const nodes=(n:Plan):Plan[]=>[n,...(n.Plans??[]).flatMap(nodes)];
const round=(n:number)=>Math.round(n*100)/100;
/** Shared buffers the statement's execution touched (the top node counts its children's), planning excluded. */
const blocks=(n:Plan)=>(n['Shared Hit Blocks']??0)+(n['Shared Read Blocks']??0);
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

/** app.ai_agent_run_close_ended's page statement (9540) in the owner's own session (no tenant, no login), with the
 * watermark the function read (`swept`, a value, as the function's variable is in its plan). `swept` null is the
 * expired cause before the watermark (PR 515 review round 2, item 2): every expired mandate. */
const closePage=(lim:number,swept:string|null)=>`select d.tenant_id,array_agg(d.id order by d.id) as runs from (
  select u.tenant_id,u.id from (
   select o.tenant_id,o.id,o.created_at from public.teras_mandate m
   cross join lateral (select r.tenant_id,r.id,r.created_at from app.ai_agent_run r
    where r.tenant_id=m.tenant_id and r.mandate_id=m.id and r.state in ('proposed','awaiting_human') and r.resume_after is null
    order by r.created_at,r.id limit ${lim}) o
   where m.job_type='agent_skill' and m.revoked_at is null and m.valid_until<=now()
    ${swept===null?'':`and m.valid_until>'${swept}'::timestamptz`}
   union
   select o.tenant_id,o.id,o.created_at from (
    select k.tenant_id from public.teras_mandate_job_type_enablement k where k.job_type='agent_skill' and not k.enabled
    union
    select c.tenant_id from public.teras_mandate_control c where c.stopped) e
   cross join lateral (select r.tenant_id,r.id,r.created_at from app.ai_agent_run r
    where r.tenant_id=e.tenant_id and r.state in ('proposed','awaiting_human') and r.resume_after is null
    order by r.tenant_id,r.mandate_id,r.created_at,r.id limit ${lim}) o) u
  order by u.created_at,u.tenant_id,u.id limit ${lim}) d
 group by d.tenant_id order by d.tenant_id`;
type OwnerTx=Parameters<Parameters<typeof owner.db.transaction>[0]>[0];
/** The watermark, as app.ai_agent_run_close_ended reads it (the owner's own session only, by its rule). */
async function watermark(tx:OwnerTx):Promise<string>{
 const [row]=await tx.execute<{swept:string}>(sql`select s.swept_until::text as swept from app.ai_agent_run_expiry_sweep s where s.id`);
 expect(row?.swept).toEqual(expect.any(String));
 return row.swept;
}
/** One idle close, measured: the page statement, then the whole function (planned once in this session first); it ends
 * nothing. */
async function idleClose(tx:OwnerTx,label:string,extra:Record<string,unknown>){
 await tx.execute(sql`select set_config('app.tenant_id','',true),set_config('app.user_id','',true)`);
 const statement=parse(await tx.execute<Record<string,unknown>>(sql.raw(`explain (analyze, buffers, format json) ${closePage(100,await watermark(tx))}`)));
 held(label+' (page)',statement,{...extra,buffers:blocks(statement.plan)});
 await tx.execute(sql`select app.ai_agent_run_close_ended(100)`);
 const call=parse(await tx.execute<Record<string,unknown>>(sql.raw('explain (analyze, buffers, format json) select app.ai_agent_run_close_ended(100)')));
 held(label+' (function)',call,{...extra,buffers:blocks(call.plan)});
 const [answer]=await tx.execute<{v:unknown}>(sql`select app.ai_agent_run_close_ended(100) as v`);
 expect(answer.v,label).toEqual([]);
 return {page:blocks(statement.plan),call:blocks(call.plan),plan:statement.plan};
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
  // Today's order: the open runs first, newest first, then those finished in the last 3 days, most recently finished
  // first. Each persona has 60 open runs, so the page is ten open ones.
  const newest=async(grantor:string)=>(await owner.client<{id:string;state:string}[]>`select r.id::text as id,r.state from app.ai_agent_run r
   where r.tenant_id=${b.tenantId}::uuid and r.grantor_user_id=${grantor}::uuid and (r.finished_at is null or r.finished_at>=now()-interval '3 days')
   order by r.finished_at is null desc,coalesce(r.finished_at,r.created_at) desc,r.id desc limit 10`).map(r=>({id:r.id,state:r.state}));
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
   // The other tenant's stop switch on, for the close's page below (written with the guards off: the fixture has no
   // administrator session there; rolled back with the rest).
   await tx.execute(sql`SET LOCAL session_replication_role = replica`);
   await tx.execute(sql`insert into public.teras_mandate_control(tenant_id,stopped,changed_by_user_id) values(${other.tenantId}::uuid,true,
    ${other.adminUserId}::uuid) on conflict (tenant_id) do update set stopped=true`);
   await tx.execute(sql`SET LOCAL session_replication_role = origin`);
   await tx.execute(sql.raw(`CREATE ROLE ${role} NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS`));
   await tx.execute(sql.raw(`GRANT USAGE ON SCHEMA public,app TO ${role}`));
   await tx.execute(sql.raw(`GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO ${role}`));
   // The tick's scan reads the mandate tables as their owner too (row security enabled, not forced).
   for(const table of ['app.ai_agent_run','app.ai_agent_run_goal','public.teras_mandate','public.teras_mandate_job_type_enablement','public.teras_mandate_control',
    'app.ai_agent_run_expiry_sweep'])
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
         and f.finished_at is not null and f.finished_at>=now()-interval '3 days' order by f.finished_at desc,f.id desc limit 10)) r
      left join app.ai_agent_run_goal g on g.tenant_id=r.tenant_id and g.run_id=r.id
      order by r.finished_at is null desc,coalesce(r.finished_at,r.created_at) desc,r.id desc limit 10`],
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
   // app.ai_agent_run_close_ended's page, driven from the causes: no agent-skill mandate has expired after the watermark
   // (the runs here name none), agent skills are off nowhere, and the other tenant is stopped, so its open runs that wait
   // on no ended card (all of them here) are due, at most 500, and this tenant's are not read. The owner's own session
   // reads the watermark (its rule).
   const scan=closePage(500,await watermark(tx));
   perStatement('resume tick ended-cause page',parse(await tx.execute<Record<string,unknown>>(sql.raw(`explain (analyze, buffers, format json) ${scan}`))));
   measured++;
   const pages=await tx.execute<{tenant:string;runs:number}>(sql.raw(`select p.tenant_id::text as tenant,cardinality(p.runs)::int as runs from (${scan}) p`));
   expect(pages.map(p=>({tenant:p.tenant,runs:Number(p.runs)}))).toEqual([{tenant:other.tenantId,runs:500}]);
   perStatement('resume tick open runs',parse(await tx.execute<Record<string,unknown>>(sql.raw(
    `explain (analyze, buffers, format json) select count(*) from app.ai_agent_run r where r.state in ('proposed','awaiting_human')`))));
   measured++;
   throw rollback;
  })).rejects.toBe(rollback);
  expect(measured).toBe(6);
  expect(await counts(b.tenantId)).toEqual(mine);
 },CASE_TIMEOUT);

 it('Today\'s finished part reads a grantor\'s newest finished runs on its own index and stops at 3 days, however many older ones they have',async()=>{
  const rollback=new Error('rollback-9540-timing-finished'),grantor=randomUUID();
  const before=await counts(b.tenantId);
  let measured=0;
  await expect(owner.db.transaction(async tx=>{
   /** Completed runs of the one grantor, each finished `h` hours ago (created an hour before), as the test owner. */
   const finishedRuns=async(hours:readonly number[])=>(await tx.execute<{id:string;at:number}>(sql`insert into app.ai_agent_run(tenant_id,id,mandate_id,
     mandate_version,agent_id,grantor_user_id,company_id,skill_key,input_digest,trigger,state,steps_done,ai_generation,operation_key,created_at,
     updated_at,finished_at)
    select ${b.tenantId}::uuid,gen_random_uuid(),gen_random_uuid(),1,gen_random_uuid(),${grantor}::uuid,${b.companyId}::uuid,'leave.apply_for_me',
     encode(sha256(convert_to('finished '||h,'UTF8')),'hex'),'now','completed',2,0,gen_random_uuid(),now()-make_interval(hours=>h+1),
     now()-make_interval(hours=>h),now()-make_interval(hours=>h)
    from unnest(${`{${hours.join(',')}}`}::integer[]) h
    returning id::text as id,extract(epoch from finished_at)::float8 as at`)).map(r=>({id:r.id,at:Number(r.at)}));
   // The finished part of app.ai_agent_run_today for that grantor, as its definer runs it.
   const part=`select f.id::text as id from app.ai_agent_run f where f.tenant_id='${b.tenantId}'::uuid and f.grantor_user_id='${grantor}'::uuid
     and f.finished_at is not null and f.finished_at>=now()-interval '3 days' order by f.finished_at desc,f.id desc limit 10`;
   const measure=async(label:string,older:number,shown:number)=>{
    await tx.execute(sql.raw('analyze app.ai_agent_run'));
    const explained=parse(await tx.execute<Record<string,unknown>>(sql.raw(`explain (analyze, buffers, format json) ${part}`)));
    const scans=nodes(explained.plan).filter(n=>n['Index Name']==='ai_agent_run_grantor_finished');
    expect(scans,`${label}: on ai_agent_run_grantor_finished`).toHaveLength(1);
    // The scan returns the runs finished in the 3 days and stops at the bound: no older run is read.
    expect(scans[0]['Actual Rows'],label).toBe(shown);
    const buffers=blocks(explained.plan);
    held(label,explained,{older,buffers,indexRows:scans[0]['Actual Rows']});
    measured++;
    return {buffers,ids:(await tx.execute<{id:string}>(sql.raw(part))).map(r=>r.id)};
   };
   const recent=await finishedRuns([1,5,30,60]);
   // Independent expectation: the four, most recently finished first.
   const expected=[...recent].sort((x,y)=>y.at-x.at).map(r=>r.id);
   expect(expected).toHaveLength(4);
   const few=await measure('today finished part, 4 in 3 days',0,4);
   expect(few.ids).toEqual(expected);
   // 600 more, finished from 73 hours to about 300 days ago: all before the 3 days.
   const older=await finishedRuns(Array.from({length:600},(_,i)=>73+i*12));
   expect(older).toHaveLength(600);
   const [count]=await tx.execute<{n:number}>(sql`select count(*)::int as n from app.ai_agent_run where tenant_id=${b.tenantId}::uuid
    and grantor_user_id=${grantor}::uuid and finished_at is not null`);
   expect(Number(count.n)).toBe(604);
   const many=await measure('today finished part, 4 in 3 days and 600 older',600,4);
   expect(many.ids).toEqual(expected);
   // The same pages either way (two of slack for where the bound falls in the index).
   expect(many.buffers).toBeLessThanOrEqual(few.buffers+2);
   throw rollback;
  })).rejects.toBe(rollback);
  expect(measured).toBe(2);
  expect(await counts(b.tenantId)).toEqual(before);
 },CASE_TIMEOUT);

 it('the tick\'s close, when no mandate has ended, reads the same with no open runs as with 4,200 in three tenants',async()=>{
  // A third tenant with 400 runs (200 open), committed like the others.
  const third=await seedBase();
  await writeRuns(third,[third.companyId],[randomUUID()],400);
  await owner.client.unsafe('analyze app.ai_agent_run');
  const openRuns=RUNS/2+OTHER_TENANT_RUNS/2+200;
  // One real idle tick: one statement to close (nothing ended), one to find due runs (none woken).
  let sent=0;
  const counted=new Proxy(owner.client,{apply(target,self,args){sent++;return Reflect.apply(target,self,args);}});
  resetAgentTickThrottle();
  expect(await runAgentTick(counted,{now:()=>Date.now()})).toEqual({ran:true,closed:[],resume:{admitted:[],skipped:[],failed:[],ended:[]}});
  expect(sent).toBe(2);
  resetAgentTickThrottle();

  const rollback=new Error('rollback-9540-timing-idle-close');
  let measured=0;
  await expect(owner.db.transaction(async tx=>{
   const open=async()=>(await tx.execute<{runs:number;tenants:number}>(sql`select count(*)::int as runs,count(distinct tenant_id)::int as tenants
    from app.ai_agent_run where state in ('proposed','awaiting_human')`)).map(r=>({runs:Number(r.runs),tenants:Number(r.tenants)}))[0];
   const idle=async(label:string,runs:number)=>{
    const measuredIdle=await idleClose(tx,label,{openRuns:runs});
    measured++;
    return measuredIdle;
   };
   expect(await open()).toEqual({runs:openRuns,tenants:3});
   const many=await idle('close idle, 4,200 open runs in 3 tenants',openRuns);
   // No open run at all (removed with the guards off, rolled back with the rest).
   await tx.execute(sql`SET LOCAL session_replication_role = replica`);
   await tx.execute(sql`delete from app.ai_agent_run_goal`);
   await tx.execute(sql`delete from app.ai_agent_run where state in ('proposed','awaiting_human')`);
   await tx.execute(sql`SET LOCAL session_replication_role = origin`);
   expect(await open()).toEqual({runs:0,tenants:0});
   const none=await idle('close idle, no open runs',0);
   // The same: the close reads its causes, never the open runs (a scan of them would read thousands of pages here).
   expect(many.page).toBe(none.page);
   expect(many.call).toBeLessThanOrEqual(none.call+2);
   expect(many.call).toBeLessThanOrEqual(200);
   throw rollback;
  })).rejects.toBe(rollback);
  expect(measured).toBe(2);
 },CASE_TIMEOUT);
 it('the tick\'s close reads no mandate that expired before its watermark: 3,000 of them and a tenant with agent skills off read as none',async()=>{
  // A tenant with agent skills off (key 1) and no runs, committed like the others (written with the guards off: the
  // fixture has no administrator session there).
  const off=await seedBase();
  await owner.client.begin(async tx=>{
   await tx`set local session_replication_role=replica`;
   await tx`insert into public.teras_mandate_job_type_enablement(tenant_id,job_type,enabled,changed_by_user_id)
    values(${off.tenantId}::uuid,'agent_skill',false,${off.adminUserId}::uuid) on conflict (tenant_id,job_type) do update set enabled=false`;
  });
  const rollback=new Error('rollback-9540-timing-expired');
  let measured=0;
  await expect(owner.db.transaction(async tx=>{
   // A pass of the close first, as every tick makes: nothing is due, so the watermark is an hour before it.
   await tx.execute(sql`select set_config('app.tenant_id','',true),set_config('app.user_id','',true)`);
   expect((await tx.execute<{v:unknown}>(sql`select app.ai_agent_run_close_ended(100) as v`))[0].v).toEqual([]);
   const [mark]=await tx.execute<{recent:boolean}>(sql`select s.swept_until>now()-interval '66 minutes' and s.swept_until<clock_timestamp()-interval '59 minutes'
    as recent from app.ai_agent_run_expiry_sweep s where s.id`);
   expect(mark.recent).toBe(true);
   const none=await idleClose(tx,'close idle, no expired mandate, agent skills off in one tenant',{expiredMandates:0});
   measured++;
   // 3,000 agent-skill mandates of this tenant, unrevoked and expired before the watermark: 2,700 from 97 hours to 29 days
   // ago (strictly before the 4 days), 300 from about 2 hours to 92 hours ago. Each its own grantor and agent (one active helper per person per agent).
   // Written with the guards off; rolled back with the rest.
   await tx.execute(sql`SET LOCAL session_replication_role = replica`);
   const written=await tx.execute<{id:string}>(sql`insert into public.teras_mandate(tenant_id,job_type,grantor_user_id,grantor_person_id,scope,limits,
     schedule,notify,valid_from,valid_until,agent_id,company_ids,contracts)
    select ${b.tenantId}::uuid,'agent_skill',gen_random_uuid(),gen_random_uuid(),'{"skills":["leave.apply_for_me"]}'::jsonb,
     '{"changesPerDay":20,"changesPerRun":3,"runsPerDay":10,"stepsPerRun":8}'::jsonb,'{}'::jsonb,'each_action',x.e-interval '7 days',x.e,
     gen_random_uuid(),array[${b.companyId}::uuid],'{leave.apply@1}'::text[]
    from generate_series(1,3000) n
    cross join lateral (select case when n<=2700 then now()-make_interval(hours=>97+(n%600)) else now()-make_interval(mins=>120+(n-2700)*18) end as e) x
    returning id::text as id`);
   await tx.execute(sql`SET LOCAL session_replication_role = origin`);
   expect(written).toHaveLength(3000);
   // Every tenant's (the close reads them all): these 3,000 are the only expired unrevoked agent-skill mandates, none
   // exactly 4 days old (a boundary row counts as newer) and none after the watermark.
   const [ages]=await tx.execute<{older:number;newer:number;after:number}>(sql`select
     count(*) filter (where m.valid_until<now()-interval '4 days')::int as older,
     count(*) filter (where m.valid_until>=now()-interval '4 days')::int as newer,
     count(*) filter (where m.valid_until>(select s.swept_until from app.ai_agent_run_expiry_sweep s where s.id))::int as after
    from public.teras_mandate m where m.job_type='agent_skill' and m.revoked_at is null and m.valid_until<=now()`);
   expect({older:Number(ages.older),newer:Number(ages.newer),after:Number(ages.after)}).toEqual({older:2700,newer:300,after:0});
   await tx.execute(sql.raw('analyze public.teras_mandate'));
   const many=await idleClose(tx,'close idle, 3,000 expired mandates before the watermark, agent skills off in one tenant',{expiredMandates:3000});
   measured++;
   // The expired cause reads the expiry index from the watermark: no mandate.
   const expiry=nodes(many.plan).filter(n=>n['Index Name']==='teras_mandate_agent_skill_expiry');
   expect(expiry).toHaveLength(1);
   expect(expiry[0]['Actual Rows']).toBe(0);
   expect(many.page).toBeLessThanOrEqual(none.page+8);
   expect(many.call).toBeLessThanOrEqual(none.call+8);
   expect(many.call).toBeLessThanOrEqual(200);
   // Independently: without the watermark the same cause reads every one of them (whatever scan the planner picks).
   const unbounded=parse(await tx.execute<Record<string,unknown>>(sql.raw(`explain (analyze, buffers, format json) ${closePage(100,null)}`)));
   const read=Math.max(0,...nodes(unbounded.plan).filter(n=>n['Relation Name']==='teras_mandate'||n['Index Name']==='teras_mandate_agent_skill_expiry')
    .map(n=>n['Actual Rows']??0));
   console.log('POLICY_TIMING_9540 '+JSON.stringify({label:'close page without the watermark, 3,000 expired mandates',
    executionMs:round(unbounded.executionMs),buffers:blocks(unbounded.plan),mandatesRead:read}));
   expect(read).toBe(3000);
   expect(blocks(unbounded.plan)).toBeGreaterThan(many.page+8);
   throw rollback;
  })).rejects.toBe(rollback);
  expect(measured).toBe(2);
 },CASE_TIMEOUT);
});
