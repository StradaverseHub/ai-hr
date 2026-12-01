/**
 * ADR 0181 Audit Trail filter reads (migration 7920): the record-type and user dropdowns read from the viewer's scope
 * anchors instead of proving every type and user absent event by event, inert behind its own step of the 7460 read
 * switch ('audit_filter_anchors').
 *
 * Fixture: test/access-visible-employment-fixture.ts (70 fictional companies in a three-level tree, 1,000 employments,
 * an administrative reporting tree, departments, and its actors: group, subtree, leaf, second-tree, super, archived,
 * login-blocked and both-role administrators, claims narrower and wider than the grant, line managers at several
 * depths, partners, an employee), plus a three-company administrator, a company-scoped Payroll partner and an agent
 * principal, and about 22,000 fictional audit events: subject events on every employment across twelve record types
 * (feedback and tax-updated events among them, some carrying a payload companyId, some import-pending), payload-company
 * events per company (notices, notice acknowledgements and clock-policy schedules among them), department, company,
 * person and login events, and group-level events with no company. Actors are drawn from the tenant's users and the
 * system (no user).
 *
 * Proves, for every actor, with 7240 legacy and precomputed: the same record types in the same order and the same users
 * for every area, step legacy against step precomputed, and both against the 27 November statements (copied below);
 * shadow mode serves the legacy answer; fewer buffers and no sequential scan of domain_event where the step serves,
 * from EXPLAIN (ANALYZE, BUFFERS) (deterministic; timing is logged only); a clean every-user comparison and the legacy
 * answer for an untrusted tenant; the pins on the policies and bodies the anchors rely on, and the legacy fallback when
 * a policy changes; grants. Fictional data only; expectations come from the fixture, never the readers.
 */
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import {auditActors,auditAggregateTypes} from '../core/read';
import {MAPPED_AGGREGATE_TYPES,MODULE_KEYS,aggregateTypesForModule,type ModuleKey} from '../lib/audit-format';
import {owner} from './harness';
import {a1,betaChild,leaf,level1,teardownFixture} from './access-effective-company-fixture';
import {actors,b,buildVisibilityFixture,setMode as setVisibilityMode,settle} from './access-visible-employment-fixture';
import {asApp,median,must,plain,setStepMode} from './helpers/payroll-read-access';

const STEP='audit_filter_anchors';
const MIGRATION='db/migrations/7920_audit_filter_anchors.sql';
const SUBJECT_TYPES=['employment','payslip','feedback','leave-request','employee-statutory','compensation','attendance','holiday-replacement',
 'employment-tax-selection','teras-loop-reminder','onboarding-case','payroll-individual-txn'];
const COMPANY_TYPES=['payroll-access','position','pay-component','reward-unit','notice'];
const GROUP_ONLY=['job-document','lifecycle-v9-config','attendance-recompute'];
/** Actors for which the step serves (a company-scoped administrator or a non-administrator seeing at most 256 employments). */
const MEASURED=['leaf administrator','three-company administrator','second-tree administrator (Beta)','subtree administrator (A1)',
 'manager EQ100','manager EQ999','employee','company Payroll partner (A1)','group administrator','manager EQ1'];

async function grantUser(roles:[string,string|null][]):Promise<SessionContext>{
 const[u]=await owner.client<{id:string}[]>`insert into app_user(tenant_id,workos_user_id) values(${b.tenantId}::uuid,${'fixture_'+randomUUID()}) returning id::text`;
 for(const [role,company] of roles)await owner.client`insert into role_assignment(tenant_id,app_user_id,role,company_id) values(${b.tenantId}::uuid,${u.id}::uuid,${role},${company}::uuid)`;
 return{tenantId:b.tenantId,userId:u.id,roles:[...new Set(roles.map(r=>r[0]))],grants:roles.map(([role,companyId])=>({role,companyId}))} as SessionContext;
}

beforeAll(async()=>{
 await buildVisibilityFixture();
 actors['three-company administrator']=await grantUser([['hr_admin',level1[1]],['hr_admin',leaf],['hr_admin',betaChild]]);
 actors['company Payroll partner (A1)']=await grantUser([['payroll_partner',a1]]);
 actors['agent principal']={tenantId:b.tenantId,agent:{principalId:randomUUID(),enablements:[]}} as SessionContext;
 const T=b.tenantId,pending=randomUUID();
 // Written as stored rows with triggers off (as test/helpers/payroll-read-access.ts loads its fixture): the notice
 // guard would require real notices and receipts, and the import stamp would rewrite the pending attempts.
 await owner.client.begin(async tx=>{
 await tx`set local session_replication_role = replica`;
 // Subject events: 18 per employment over twelve record types; a quarter carry the employment's company as payload
 // companyId; every seventh has no user (a system event); a few are import-pending under an attempt never released.
 await tx.unsafe(`
  with e as (select id,company_id,row_number() over (order by employee_code) k from employment where tenant_id=$1::uuid and employee_code like 'EQ0%'),
  u as (select array_agg(id order by id) ids from app_user where tenant_id=$1::uuid)
  insert into domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,subject_employment_id,payload,import_pending_attempt_id,occurred_at)
  select $1::uuid,x.t,case when x.t='employment' then e.id else gen_random_uuid() end,
   case when x.t='employee-statutory' and j%3=0 then 'employee.tax.updated' else x.t||'.recorded' end,
   (case when (e.k+j)%7=0 then 'system' else 'user' end)::actor_type,
   case when (e.k+j)%7=0 then null else u.ids[1+((e.k*3+j)%cardinality(u.ids))::int] end,
   e.id,case when j%4=0 then jsonb_build_object('companyId',e.company_id) else '{}'::jsonb end,
   case when (e.k+j)%53=0 then $2::uuid end,now()-make_interval(mins=>(e.k*18+j)::int)
  from e cross join generate_series(1,18) j cross join u
  cross join lateral (select ($3::text[])[1+((e.k*7+j)%12)::int] t) x`,[T,pending,`{${SUBJECT_TYPES.join(',')}}`]);
 // Payload-company events: twenty per company (notices and their acknowledgements, a clock-policy schedule), no subject.
 await tx.unsafe(`
  with c as (select id,row_number() over (order by id) k from company where tenant_id=$1::uuid),
  u as (select array_agg(id order by id) ids from app_user where tenant_id=$1::uuid)
  insert into domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,payload)
  select $1::uuid,case when m=20 then 'attendance-rule' else ($2::text[])[1+((c.k+m)%5)::int] end,gen_random_uuid(),
   case when m=20 then 'attendance-rule.clock-policy.scheduled' when ($2::text[])[1+((c.k+m)%5)::int]='notice' then (case when m%2=0 then 'notice.acknowledged' else 'notice.created' end)
    else ($2::text[])[1+((c.k+m)%5)::int]||'.recorded' end,
   (case when m%6=0 then 'system' else 'user' end)::actor_type,case when m%6=0 then null else u.ids[1+((c.k*5+m)%cardinality(u.ids))::int] end,
   jsonb_build_object('companyId',c.id,'versionId',gen_random_uuid())
  from c cross join generate_series(1,20) m cross join u`,[T,`{${COMPANY_TYPES.join(',')}}`]);
 // Aggregate events: departments and companies (twice each), every third person, every login.
 await tx.unsafe(`
  insert into domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,payload)
  select $1::uuid,'department',d.id,'department.renamed','system','{}'::jsonb from department d cross join generate_series(1,2) where d.tenant_id=$1::uuid
  union all select $1::uuid,'company',c.id,'company.updated','system','{}'::jsonb from company c cross join generate_series(1,2) where c.tenant_id=$1::uuid
  union all select $1::uuid,'person',e.person_id,'person.updated','system','{}'::jsonb from employment e where e.tenant_id=$1::uuid and e.employee_code like 'EQ0%' and substr(e.employee_code,3)::int%3=0
  union all select $1::uuid,'app-user',u.id,'app-user.logged-in','system','{}'::jsonb from app_user u where u.tenant_id=$1::uuid`,[T]);
 // Group-level events with no company and no user: only a group administrator sees them.
 await tx.unsafe(`
  insert into domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,payload)
  select $1::uuid,($2::text[])[1+(g%3)],gen_random_uuid(),($2::text[])[1+(g%3)]||'.recorded','system',
   case when g%3=2 then '{"companyId":null}'::jsonb else '{}'::jsonb end from generate_series(1,2100) g`,[T,`{${GROUP_ONLY.join(',')}}`]);
 });
 await owner.client`analyze domain_event,employment,person,company,app_user,role_assignment,department`;
},1_800_000);
afterAll(async()=>{try{await setStepMode(STEP,'legacy');await owner.client`delete from payroll_read_access_tenant where step=${STEP}`;}finally{await teardownFixture();}});

/** The 27 November statements, verbatim from core/read.ts before 7920 (scope and area as auditWhere built them). */
const scope=sql`(not (select app.is_admin()) or (select app.is_group_admin())
 or "domain_event"."actor_id" = app.current_user_id()
 or "domain_event"."subject_employment_id" in (select unnest(app.visible_employment_ids()))
 or ("domain_event"."payload"->>'companyId') in (select unnest(app.admin_company_ids())::text)
 or ("domain_event"."aggregate_type", "domain_event"."aggregate_id") in (select scoped.aggregate_type, scoped.aggregate_id from app.audit_admin_aggregates() scoped))`;
async function previousTypes(ctx:SessionContext):Promise<string[]>{
 return withTenant(ctx,async tx=>(await tx.execute<{t:string}>(sql`
  with recursive types(t) as (
   (select "aggregate_type" from "domain_event" where "tenant_id" = app.current_tenant_id() order by "aggregate_type" limit 1)
   union all
   select (select "aggregate_type" from "domain_event" where "tenant_id" = app.current_tenant_id() and "aggregate_type" > types.t order by "aggregate_type" limit 1)
   from types where types.t is not null)
  select types.t as t from types where types.t is not null and exists (select 1 from "domain_event" where "tenant_id" = app.current_tenant_id()
   and "aggregate_type" = types.t and ${scope}) order by types.t`)).map(r=>r.t));
}
function previousArea(module:ModuleKey|undefined){
 if(!module)return sql`true`;
 const types=module==='other'?[...MAPPED_AGGREGATE_TYPES]:aggregateTypesForModule(module);
 if(!types.length)return module==='other'?sql`true`:sql`false`;
 const list=sql.join(types.map(t=>sql`${t}`),sql`, `);
 return module==='other'?sql`"domain_event"."aggregate_type" not in (${list})`:sql`"domain_event"."aggregate_type" in (${list})`;
}
async function previousActors(ctx:SessionContext,module:ModuleKey|undefined):Promise<string[]>{
 const where=sql`${scope} and ${previousArea(module)}`;
 return withTenant(ctx,async tx=>(await tx.execute<{a:string|null}>(sql`
  with recursive actors(a) as (
   (select "actor_id" from "domain_event" where "tenant_id" = app.current_tenant_id() and "actor_id" is not null order by "actor_id" limit 1)
   union all
   select (select "actor_id" from "domain_event" where "tenant_id" = app.current_tenant_id() and "actor_id" > actors.a order by "actor_id" limit 1)
   from actors where actors.a is not null),
  present(actor_id) as (
   select actors.a from actors where actors.a is not null and exists (select 1 from "domain_event"
    where "tenant_id" = app.current_tenant_id() and "actor_id" = actors.a and ${where})
   union all
   select null::uuid where exists (select 1 from "domain_event" where "tenant_id" = app.current_tenant_id() and "actor_id" is null and ${where}))
  select present.actor_id::text as a from present`)).map(r=>r.a??'~').sort());
}

/** What one actor's filter lists read through core/read.ts: the record types in order, and the users of every area. */
async function look(ctx:SessionContext){
 const types=await settle(async()=>(await auditAggregateTypes(ctx)).map(t=>t.aggregateType));
 const users:Record<string,unknown>={};
 for(const module of [undefined,...MODULE_KEYS] as (ModuleKey|undefined)[])
  users[module??'all']=await settle(async()=>(await auditActors(ctx,{module})).map(a=>`${a.actorId??'~'}|${a.actorName??'~'}`).sort());
 return plain({types,users});
}
async function lookAll(){const out:Record<string,Awaited<ReturnType<typeof look>>>={};for(const [label,ctx] of Object.entries(actors))out[label]=await look(ctx);return out;}

type Cost={buffers:number;ms:number;rows:number;seqScans:number;kind:string|null};
async function cost(ctx:SessionContext,q:ReturnType<typeof sql>):Promise<Cost>{
 return must(await asApp(ctx,'1',async tx=>{
  const[{kind}]=await tx.execute<{kind:string|null}>(sql`select kind from app.audit_filter_anchor_set()`);
  const scans=async()=>Number((await tx.execute<{n:number}>(sql`select coalesce(sum(seq_scan),0)::int as n from pg_stat_xact_user_tables where relname='domain_event'`))[0].n);
  const before=await scans();
  const[row]=await tx.execute<{'QUERY PLAN':{Plan:{'Actual Rows':number;'Shared Hit Blocks'?:number;'Shared Read Blocks'?:number};'Execution Time':number}[]}>(sql`explain (analyze, buffers, format json) ${q}`);
  const p=row['QUERY PLAN'][0];
  return{buffers:(p.Plan['Shared Hit Blocks']??0)+(p.Plan['Shared Read Blocks']??0),ms:p['Execution Time'],rows:p.Plan['Actual Rows'],seqScans:(await scans())-before,kind};
 }));
}

describe('Audit Trail filter reads from the scope anchors (7920)',()=>{
 it('installs inert: the step legacy, the readers executable by the application role, the comparison by operators only',async()=>{
  expect(await owner.client`select mode from payroll_read_access_control where step=${STEP}`).toEqual([{mode:'legacy'}]);
  expect(await owner.client`select count(*)::int as n from payroll_read_access_fragment where step=${STEP}`).toEqual([{n:0}]);
  const fns=await owner.client<{fn:string;app:boolean;pub:boolean;definer:boolean}[]>`select p.oid::regprocedure::text as fn,has_function_privilege('ai_hr_app',p.oid,'EXECUTE') as app,
   exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0 and a.privilege_type='EXECUTE') as pub,p.prosecdef as definer
   from pg_proc p where p.pronamespace='app'::regnamespace and p.proname like 'audit\\_filter\\_%' order by 1`;
  expect(fns).toEqual([
   {fn:'app.audit_filter_actors(text[],boolean)',app:true,pub:false,definer:false},
   {fn:'app.audit_filter_actors_anchored(text[],boolean)',app:true,pub:false,definer:false},
   {fn:'app.audit_filter_actors_legacy(text[],boolean)',app:true,pub:false,definer:false},
   {fn:'app.audit_filter_anchor_set()',app:true,pub:false,definer:true},
   {fn:'app.audit_filter_compare(uuid)',app:false,pub:false,definer:false},
   {fn:'app.audit_filter_mode()',app:true,pub:false,definer:true},
   {fn:'app.audit_filter_pins_hold()',app:false,pub:false,definer:false},
   {fn:'app.audit_filter_policy_digest()',app:false,pub:false,definer:false},
   {fn:'app.audit_filter_retrust(uuid)',app:false,pub:false,definer:false},
   {fn:'app.audit_filter_types()',app:true,pub:false,definer:false},
   {fn:'app.audit_filter_types_anchored()',app:true,pub:false,definer:false},
   {fn:'app.audit_filter_types_legacy()',app:true,pub:false,definer:false},
  ]);
  const indexes=await owner.client<{name:string;def:string}[]>`select indexname as name,indexdef as def from pg_indexes where tablename='domain_event'
   and indexname in ('domain_event_subject_idx','domain_event_payload_company_idx','domain_event_audit_invoker_arm_idx') order by 1`;
  expect(indexes.map(i=>i.name)).toEqual(['domain_event_audit_invoker_arm_idx','domain_event_payload_company_idx','domain_event_subject_idx']);
  expect(indexes.find(i=>i.name==='domain_event_subject_idx')!.def).toContain('(tenant_id, subject_employment_id, aggregate_type, actor_id)');
  // No write-path maintenance: no trigger calls any of the new functions.
  expect(await owner.client`select t.tgname from pg_trigger t join pg_proc p on p.oid=t.tgfoid where not t.tgisinternal and p.proname like 'audit\\_filter\\_%'`).toEqual([]);
 });

 it('pins the policies and bodies the anchors rely on; a changed domain_event policy serves legacy',async()=>{
  const migration=readFileSync(MIGRATION,'utf8');
  const pinned=[...migration.matchAll(/\('(app\.[a-z_]+\([a-z_,]*\))','([0-9a-f]{32})'\)/g)].map(m=>({fn:m[1],md5:m[2]}));
  expect(pinned.map(p=>p.fn).sort()).toEqual(['app.access_visible_employment_ids()','app.admin_company_ids()','app.audit_admin_aggregates()',
   'app.current_agent_principal()','app.current_tenant_id()','app.current_user_id()','app.is_admin()','app.is_group_admin()',
   'app.payroll_read_access_on(text)','app.visible_employment_ids()']);
  for(const p of pinned){
   const[row]=await owner.client<{md5:string}[]>`select md5(prosrc) as md5 from pg_proc where oid=to_regprocedure(${p.fn})`;
   expect(row?.md5,p.fn).toBe(p.md5);
  }
  const digest=migration.match(/app\.audit_filter_policy_digest\(\)='([0-9a-f]{32})'/)![1];
  expect(await owner.client`select app.audit_filter_policy_digest() as d,app.audit_filter_pins_hold() as held`).toEqual([{d:digest,held:true}]);
  // A new permissive policy would let a non-administrator read events outside the anchors: the pins no longer hold, and
  // the anchor set serves legacy for everyone.
  const leafAdmin=actors['leaf administrator'];
  await owner.client.begin(async tx=>{
   await tx`select set_config('app.tenant_id',${leafAdmin.tenantId},true),set_config('app.user_id',${leafAdmin.userId!},true),set_config('app.roles','hr_admin',true),
    set_config('app.grants',${JSON.stringify(leafAdmin.grants)},true)`;
   expect(await tx`select kind from app.audit_filter_anchor_set()`).toEqual([{kind:'admin'}]);
   await tx`create policy audit_filter_probe on public.domain_event for select to ai_hr_app using (false)`;
   const[held]=await tx<{held:boolean}[]>`select app.audit_filter_pins_hold() as held`;
   expect(held.held).toBe(false);
   expect(await tx`select kind from app.audit_filter_anchor_set()`).toEqual([{kind:'legacy'}]);
   throw new Error('rolled back');
  }).catch(e=>{if(!String(e).includes('rolled back'))throw e;});
  expect(await owner.client`select app.audit_filter_pins_hold() as held`).toEqual([{held:true}]);
 });

 it('reads the same types in order and the same users for every area, for every actor, with 7240 legacy and precomputed',async()=>{
  for(const visibility of ['legacy','precomputed'] as const){
   await setVisibilityMode(visibility);
   await setStepMode(STEP,'legacy');
   const before=await lookAll();
   await setStepMode(STEP,'shadow');
   const shadow=await lookAll();
   await setStepMode(STEP,'precomputed');
   const after=await lookAll();
   await setStepMode(STEP,'legacy');
   for(const label of Object.keys(before)){
    expect(after[label],`7240 ${visibility} · ${label} · precomputed`).toEqual(before[label]);
    expect(shadow[label],`7240 ${visibility} · ${label} · shadow`).toEqual(before[label]);
   }
   // The legacy readers are the 27 November statements: the same answer as those statements, copied above.
   for(const label of ['group administrator','leaf administrator','three-company administrator','manager EQ100','employee','company Payroll partner (A1)']){
    const types=before[label].types as string[];
    expect(types,`${label} · previous types`).toEqual(await previousTypes(actors[label]));
    for(const module of [undefined,'payroll','other'] as (ModuleKey|undefined)[]){
     const users=(before[label].users[module??'all'] as string[]).map(u=>u.split('|')[0]).sort();
     expect(users,`${label} · previous users · ${module??'all'}`).toEqual(await previousActors(actors[label],module));
    }
   }
   // Independent expectations from the fixture.
   const types=(label:string)=>before[label].types as string[];
   for(const t of [...SUBJECT_TYPES,...COMPANY_TYPES,...GROUP_ONLY,'department','company','person','app-user','attendance-rule'])
    expect(types('group administrator'),t).toContain(t);
   for(const label of ['leaf administrator','three-company administrator','second-tree administrator (Beta)']){
    for(const t of GROUP_ONLY)expect(types(label),`${label} · ${t}`).not.toContain(t);
    for(const t of ['department','company','payroll-access','employment'])expect(types(label),`${label} · ${t}`).toContain(t);
   }
   expect(types('manager EQ100').length).toBeGreaterThan(0);
   for(const t of GROUP_ONLY)expect(types('manager EQ100'),t).not.toContain(t);
   console.info('AUDIT_FILTER_ANCHORS_EQUIVALENCE',JSON.stringify({visibility,actors:Object.keys(before).length,
    types:Object.fromEntries(Object.entries(before).map(([k,v])=>[k,Array.isArray(v.types)?v.types.length:v.types]))}));
  }
  await setVisibilityMode('legacy');
 },3_600_000);

 it('reads fewer buffers and never scans domain_event where the step serves (EXPLAIN ANALYZE BUFFERS)',async()=>{
  const reads={types:sql`select * from app.audit_filter_types()`,users:sql`select * from app.audit_filter_actors(null::text[],false)`,
   payrollUsers:sql`select * from app.audit_filter_actors(${sql`array[${sql.join(aggregateTypesForModule('payroll').map(t=>sql`${t}`),sql`, `)}]::text[]`},false)`};
  const report:Record<string,unknown>={};
  for(const label of MEASURED){
   const ctx=actors[label];
   for(const [name,q] of Object.entries(reads)){
    const measure=async(mode:'legacy'|'precomputed')=>{await setStepMode(STEP,mode);await cost(ctx,q);const runs:Cost[]=[];for(let i=0;i<3;i++)runs.push(await cost(ctx,q));return runs;};
    const legacy=await measure('legacy'),switched=await measure('precomputed');
    await setStepMode(STEP,'legacy');
    const l=legacy[0],s=switched[0];
    report[`${label} · ${name}`]={kind:s.kind,legacy:{buffers:l.buffers,ms:median(legacy.map(r=>r.ms)),rows:l.rows,seqScans:l.seqScans},
     precomputed:{buffers:s.buffers,ms:median(switched.map(r=>r.ms)),rows:s.rows,seqScans:s.seqScans}};
    expect(s.rows,`${label} · ${name} rows`).toBe(l.rows);
    // Deterministic: buffers and scan counts do not depend on the runner. Timing is logged only.
    for(const r of switched)expect(r.buffers,`${label} · ${name} buffers stable`).toBe(s.buffers);
    if(s.kind==='admin'||s.kind==='member'){
     expect(s.seqScans,`${label} · ${name} no sequential scan of domain_event`).toBe(0);
     expect(s.buffers,`${label} · ${name} buffers`).toBeLessThan(l.buffers);
    }else{
     // Served legacy: the anchor set costs only its early return or the visible set it compared with the cap.
     expect(s.buffers,`${label} · ${name} legacy fallback overhead`).toBeLessThanOrEqual(l.buffers*1.2+500);
    }
   }
  }
  console.info('AUDIT_FILTER_ANCHORS_COST',JSON.stringify(report));
  // Who is served: company-scoped administrators and narrow viewers; group administrators and wide viewers stay legacy.
  const kind=(label:string)=>(report[`${label} · types`] as {kind:string}).kind;
  expect(kind('leaf administrator')).toBe('admin');expect(kind('three-company administrator')).toBe('admin');
  expect(kind('manager EQ100')).toBe('member');expect(kind('employee')).toBe('member');
  expect(kind('group administrator')).toBe('legacy');
  // The cases staging measured: a narrow administrator and a line manager read a small fraction of the legacy buffers.
  for(const label of ['leaf administrator','manager EQ100']){
   const r=report[`${label} · types`] as {legacy:{buffers:number};precomputed:{buffers:number}};
   expect(r.precomputed.buffers*2,`${label} · types at most half the legacy buffers`).toBeLessThan(r.legacy.buffers);
  }
 },3_600_000);

 it('the every-user comparison is clean; an untrusted tenant is served the legacy reader with the same answer',async()=>{
  const[{users}]=await owner.client<{users:number}[]>`select count(*)::int as users from app_user where tenant_id=${b.tenantId}`;
  const[result]=await owner.client<{r:Record<string,unknown>}[]>`select app.audit_filter_compare(${b.tenantId}::uuid) as r`;
  expect(result.r).toMatchObject({step:STEP,users,differ:0,trusted:true});
  // Per user: the record types and the users for every area, half the types and their complement.
  expect(Number(result.r.reads)).toBe(users*4);
  expect(Number(result.r.served)).toBeGreaterThan(0);
  const ctx=actors['leaf administrator'],types=sql`select * from app.audit_filter_types()`;
  await setStepMode(STEP,'precomputed');
  const served=await cost(ctx,types),answer=await look(ctx);
  await owner.client`insert into payroll_read_access_tenant(tenant_id,step,trusted) values(${b.tenantId},${STEP},false) on conflict(tenant_id,step) do update set trusted=false`;
  const untrusted=await cost(ctx,types);
  expect(untrusted.rows).toBe(served.rows);
  expect(untrusted.buffers).toBeGreaterThan(served.buffers);
  expect(await look(ctx)).toEqual(answer);
  const[retrusted]=await owner.client<{r:Record<string,unknown>}[]>`select app.audit_filter_retrust(${b.tenantId}::uuid) as r`;
  expect(retrusted.r).toMatchObject({differ:0,trusted:true});
  expect((await cost(ctx,types)).buffers).toBe(served.buffers);
  await setStepMode(STEP,'legacy');
  // The comparison leaves the operator's own settings as they were.
  const[after]=await owner.client<{user:string}[]>`select current_user as user`;
  expect(after.user).not.toBe('ai_hr_app');
 },1_800_000);

 it('restates no policy and changes no other function',async()=>{
  const migration=readFileSync(MIGRATION,'utf8');
  expect(migration).not.toMatch(/\b(CREATE|ALTER|DROP)\s+POLICY\b/i);
  expect(migration).not.toMatch(/CREATE\s+OR\s+REPLACE\s+FUNCTION/i);
  for(const fn of [...migration.matchAll(/CREATE FUNCTION (app\.[a-z_]+)\(/g)].map(m=>m[1]))expect(fn).toMatch(/^app\.audit_filter_/);
 });
});
