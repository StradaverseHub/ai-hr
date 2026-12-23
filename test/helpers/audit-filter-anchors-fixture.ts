/** Shared fixture and readers for the 8040 tests (test/audit-filter-anchors.test.ts, test/audit-filter-anchors-cost.test.ts):
 * the 7240 persona fixture plus fictional audit events (see the test headers). Fictional data only. */
import {randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../../db/client';
import {auditActors,auditAggregateTypes} from '../../core/read';
import {MAPPED_AGGREGATE_TYPES,MODULE_KEYS,aggregateTypesForModule,type ModuleKey} from '../../lib/audit-format';
import {owner} from '../harness';
import {a1,beta,betaChild,leaf,level1} from '../access-effective-company-fixture';
import {actors,b,buildVisibilityFixture,settle} from '../access-visible-employment-fixture';
import {asApp,must,plain} from './payroll-read-access';

export const STEP='audit_filter_anchors';
export const MIGRATION='db/migrations/8040_audit_filter_anchors.sql';
export const SUBJECT_TYPES=['employment','payslip','feedback','leave-request','employee-statutory','compensation','attendance','holiday-replacement',
 'employment-tax-selection','teras-loop-reminder','onboarding-case','payroll-individual-txn'];
export const COMPANY_TYPES=['payroll-access','position','pay-component','reward-unit','notice'];
export const GROUP_ONLY=['job-document','lifecycle-v9-config','attendance-recompute'];
/** Measured for cost: the cases staging measured (a narrow administrator, line managers), an employee, and two served
 * legacy (a three-company administrator past the 64-employment cap; a group administrator). */
export const MEASURED=['leaf administrator','three-company administrator','manager EQ100','employee','group administrator','manager EQ1','long-history administrator'];
/** Ids the denial and long-history probes created (for the tests' independent expectations). */
export const probes:{feedbackActor?:string;longHistoryCompany?:string}={};

export async function grantUser(roles:[string,string|null][]):Promise<SessionContext>{
 const[u]=await owner.client<{id:string}[]>`insert into app_user(tenant_id,workos_user_id) values(${b.tenantId}::uuid,${'fixture_'+randomUUID()}) returning id::text`;
 for(const [role,company] of roles)await owner.client`insert into role_assignment(tenant_id,app_user_id,role,company_id) values(${b.tenantId}::uuid,${u.id}::uuid,${role},${company}::uuid)`;
 return{tenantId:b.tenantId,userId:u.id,roles:[...new Set(roles.map(r=>r[0]))],grants:roles.map(([role,companyId])=>({role,companyId}))} as SessionContext;
}


/** The 7240 persona fixture plus about 22,000 fictional audit events and the denial probes. */
export async function buildAuditFilterFixture(){
 await buildVisibilityFixture();
 actors['three-company administrator']=await grantUser([['hr_admin',level1[1]],['hr_admin',leaf],['hr_admin',betaChild]]);
 actors['company Payroll partner (A1)']=await grantUser([['payroll_partner',a1]]);
 actors['agent principal']={tenantId:b.tenantId,agent:{principalId:randomUUID(),enablements:[]}} as SessionContext;
 const T=b.tenantId,pending=randomUUID();
 // Written as stored rows with triggers off (as test/helpers/payroll-read-access.ts loads its fixture): the notice
 // guard would require real notices and receipts, and the import stamp would rewrite the pending attempts.
 await owner.client.begin(async tx=>{
 await tx`set local session_replication_role = replica`;
 // Users and companies are ranked by stable keys (creation order, then the linked person's employee code, the role
 // grants or the legal name), never by their random ids, so every run assigns the same events to the same rows.
 // Subject events: 18 per employment over twelve record types; a quarter carry the employment's company as payload
 // companyId; every seventh has no user (a system event); a few are import-pending under an attempt never released.
 await tx.unsafe(`
  with e as (select id,company_id,row_number() over (order by employee_code) k from employment where tenant_id=$1::uuid and employee_code like 'EQ0%'),
  u as (select array_agg(id order by created_at,(select min(x.employee_code) from employment x where x.person_id=app_user.person_id),
   (select string_agg(r.role||':'||coalesce(rc.legal_name,''),',' order by r.role,rc.legal_name) from role_assignment r left join company rc on rc.id=r.company_id where r.app_user_id=app_user.id),id) ids
   from app_user where tenant_id=$1::uuid)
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
  with c as (select id,row_number() over (order by created_at,legal_name,id) k from company where tenant_id=$1::uuid),
  u as (select array_agg(id order by created_at,(select min(x.employee_code) from employment x where x.person_id=app_user.person_id),
   (select string_agg(r.role||':'||coalesce(rc.legal_name,''),',' order by r.role,rc.legal_name) from role_assignment r left join company rc on rc.id=r.company_id where r.app_user_id=app_user.id),id) ids
   from app_user where tenant_id=$1::uuid)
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
  select $1::uuid,'department',d.id,'department.renamed','system'::actor_type,'{}'::jsonb from department d cross join generate_series(1,2) where d.tenant_id=$1::uuid
  union all select $1::uuid,'company',c.id,'company.updated','system'::actor_type,'{}'::jsonb from company c cross join generate_series(1,2) where c.tenant_id=$1::uuid
  union all select $1::uuid,'person',e.person_id,'person.updated','system'::actor_type,'{}'::jsonb from employment e where e.tenant_id=$1::uuid and e.employee_code like 'EQ0%' and substr(e.employee_code,3)::int%3=0
  union all select $1::uuid,'app-user',u.id,'app-user.logged-in','system'::actor_type,'{}'::jsonb from app_user u where u.tenant_id=$1::uuid`,[T]);
 // Group-level events with no company and no user: only a group administrator sees them.
 await tx.unsafe(`
  insert into domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,payload)
  select $1::uuid,($2::text[])[1+(g%3)],gen_random_uuid(),($2::text[])[1+(g%3)]||'.recorded','system'::actor_type,
   case when g%3=2 then '{"companyId":null}'::jsonb else '{}'::jsonb end from generate_series(1,2100) g`,[T,`{${GROUP_ONLY.join(',')}}`]);
  // Record types the narrow viewers cannot see, as staging has (182 types, most absent for a company administrator or a
  // line manager): 150 types of 40 group-level events each, no subject, no company, no user. The legacy reader proves
  // each absent by reading all its events; the anchored reader never visits them.
  await tx.unsafe(`insert into domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,payload)
   select $1::uuid,'absent-'||lpad((g%150)::text,3,'0'),gen_random_uuid(),'absent.recorded','system'::actor_type,'{}'::jsonb
   from generate_series(1,6000) g`,[T]);
  // Denial probes: payload events of the leaf company and of Beta (a leaf administrator must get keys of the first
  // only), and import-pending rows under an attempt never released: an import-pending employment in the leaf company
  // with its own pending events, and a pending payload event of the leaf company.
  await tx.unsafe(`insert into domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,payload)
   values($1::uuid,'probe-leaf-payload',gen_random_uuid(),'probe.recorded','system',jsonb_build_object('companyId',$2::uuid)),
    ($1::uuid,'probe-beta-payload',gen_random_uuid(),'probe.recorded','system',jsonb_build_object('companyId',$3::uuid))`,[T,leaf,beta]);
  const[pendingPerson]=await tx<{id:string}[]>`insert into person(tenant_id,full_name,primary_email) values(${T}::uuid,'Fictional pending import','pending-import@example.test') returning id::text`;
  const[pendingEmployment]=await tx<{id:string}[]>`insert into employment(tenant_id,person_id,company_id,employee_code,hired_on,import_pending_attempt_id)
   values(${T}::uuid,${pendingPerson.id}::uuid,${leaf}::uuid,'EQPENDINGLEAF','2025-01-06',${pending}::uuid) returning id::text`;
  await tx.unsafe(`insert into domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,subject_employment_id,payload,import_pending_attempt_id)
   values($1::uuid,'probe-pending-employment',$2::uuid,'probe.recorded','system',$2::uuid,'{}'::jsonb,$4::uuid),
    ($1::uuid,'probe-pending-payload',gen_random_uuid(),'probe.recorded','system',null,jsonb_build_object('companyId',$3::uuid),$4::uuid)`,[T,pendingEmployment.id,leaf,pending]);
 });
  // Definer denials (the review's item 3): payload-company events of the leaf company that a restrictive policy's own
  // definer refuses. A notice-type event of a notice Beta owns (notice_event_readable: not the reader's company); a
  // feedback event without subject or request, by a user who appears nowhere else (feedback_event_readable: false); a
  // tax update (access_tax_audit_read: true for a live administrator, false once their account is archived).
 await owner.client.begin(async tx=>{
  await tx`set local session_replication_role = replica`;
  const notice=randomUUID();
  await tx`insert into notice(id,tenant_id,owner_company_id,title,body,start_on,end_on) values(${notice}::uuid,${T}::uuid,${beta}::uuid,'Fictional Beta notice','Fictional body','2025-01-06','2027-01-06')`;
  await tx`insert into domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,payload)
   values(${T}::uuid,'probe-notice-denied',${notice}::uuid,'notice.created','system',${JSON.stringify({companyId:leaf})}::jsonb)`;
  const[feedbackActor]=await tx<{id:string}[]>`insert into app_user(tenant_id,workos_user_id) values(${T}::uuid,${'fixture_'+randomUUID()}) returning id::text`;
  probes.feedbackActor=feedbackActor.id;
  await tx`insert into domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,payload)
   values(${T}::uuid,'feedback',${randomUUID()}::uuid,'feedback.submitted','user',${feedbackActor.id}::uuid,${JSON.stringify({companyId:leaf})}::jsonb)`;
  await tx`insert into domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,payload)
   values(${T}::uuid,'probe-tax',${randomUUID()}::uuid,'employee.tax.updated','system',${JSON.stringify({companyId:leaf})}::jsonb)`;
 });
 const archived=await grantUser([['hr_admin',leaf]]);
 await owner.client`update app_user set archived_at=now() where id=${archived.userId!}::uuid`;
 actors['archived leaf administrator']=archived;
 // A long-history small company (the review's item 4): ten employees and about ten times the fixture's events per
 // company (subject events, payload-company events, the administrator's own actions, their employees' logins).
 const[lhCompany]=await owner.client<{id:string}[]>`insert into company(tenant_id,legal_name) values(${T}::uuid,'Fictional Long History Sdn Bhd') returning id::text`;
 probes.longHistoryCompany=lhCompany.id;
 const lhAdmin=await grantUser([['hr_admin',lhCompany.id]]);
 actors['long-history administrator']=lhAdmin;
 await owner.client.begin(async tx=>{
  await tx`set local session_replication_role = replica`;
  await tx.unsafe(`
   with p as (insert into person(tenant_id,full_name,primary_email) select $1::uuid,'Fictional LH '||g,'lh-'||g||'@example.test' from generate_series(1,10) g returning id),
   e as (insert into employment(tenant_id,person_id,company_id,employee_code,hired_on) select $1::uuid,p.id,$2::uuid,'LH'||lpad((row_number() over())::text,3,'0'),'2025-01-06' from p returning id,person_id),
   u as (insert into app_user(tenant_id,workos_user_id,person_id) select $1::uuid,'fixture_'||gen_random_uuid(),e.person_id from e returning id),
   subj as (insert into domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,subject_employment_id,payload)
    select $1::uuid,($3::text[])[1+(g%12)],gen_random_uuid(),'lh.recorded','user'::actor_type,$4::uuid,e.id,
     case when g%4=0 then jsonb_build_object('companyId',$2::uuid) else '{}'::jsonb end
    from e cross join generate_series(1,300) g returning 1)
   insert into domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,payload)
   select $1::uuid,'app-user',u.id,'app-user.logged-in','system'::actor_type,'{}'::jsonb from u cross join generate_series(1,50)`,
   [T,lhCompany.id,`{${SUBJECT_TYPES.join(',')}}`,lhAdmin.userId!]);
  await tx.unsafe(`insert into domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,payload)
   select $1::uuid,'payroll-access',gen_random_uuid(),'lh.recorded','system'::actor_type,jsonb_build_object('companyId',$2::uuid) from generate_series(1,600)`,[T,lhCompany.id]);
 });
 await owner.client`analyze domain_event,employment,person,company,app_user,role_assignment,department`;
 // Fixed statistics for the measurements: an autovacuum analyse between two runs would re-plan them (this test worker
 // database only).
 await owner.client.unsafe(`do $$ declare t text; begin
  for t in select format('%I.%I',schemaname,tablename) from pg_tables where schemaname='public' loop
   begin execute format('alter table %s set (autovacuum_enabled = false)',t); exception when insufficient_privilege then null; end;
  end loop; end $$`);
 await owner.client`analyze`;
}

/** The 27 November statements, verbatim from core/read.ts before 8040 (scope and area as auditWhere built them). */
export const scope=sql`(not (select app.is_admin()) or (select app.is_group_admin())
 or "domain_event"."actor_id" = app.current_user_id()
 or "domain_event"."subject_employment_id" in (select unnest(app.visible_employment_ids()))
 or ("domain_event"."payload"->>'companyId') in (select unnest(app.admin_company_ids())::text)
 or ("domain_event"."aggregate_type", "domain_event"."aggregate_id") in (select scoped.aggregate_type, scoped.aggregate_id from app.audit_admin_aggregates() scoped))`;
export async function previousTypes(ctx:SessionContext):Promise<string[]>{
 return withTenant(ctx,async tx=>(await tx.execute<{t:string}>(sql`
  with recursive types(t) as (
   (select "aggregate_type" from "domain_event" where "tenant_id" = app.current_tenant_id() order by "aggregate_type" limit 1)
   union all
   select (select "aggregate_type" from "domain_event" where "tenant_id" = app.current_tenant_id() and "aggregate_type" > types.t order by "aggregate_type" limit 1)
   from types where types.t is not null)
  select types.t as t from types where types.t is not null and exists (select 1 from "domain_event" where "tenant_id" = app.current_tenant_id()
   and "aggregate_type" = types.t and ${scope}) order by types.t`)).map(r=>r.t));
}
export function previousArea(module:ModuleKey|undefined){
 if(!module)return sql`true`;
 const types=module==='other'?[...MAPPED_AGGREGATE_TYPES]:aggregateTypesForModule(module);
 if(!types.length)return module==='other'?sql`true`:sql`false`;
 const list=sql.join(types.map(t=>sql`${t}`),sql`, `);
 return module==='other'?sql`"domain_event"."aggregate_type" not in (${list})`:sql`"domain_event"."aggregate_type" in (${list})`;
}
export async function previousActors(ctx:SessionContext,module:ModuleKey|undefined):Promise<string[]>{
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
export async function look(ctx:SessionContext){
 const types=await settle(async()=>(await auditAggregateTypes(ctx)).map(t=>t.aggregateType));
 const users:Record<string,unknown>={};
 for(const module of [undefined,...MODULE_KEYS] as (ModuleKey|undefined)[])
  users[module??'all']=await settle(async()=>(await auditActors(ctx,{module})).map(a=>`${a.actorId??'~'}|${a.actorName??'~'}`).sort());
 return plain({types,users});
}
export async function lookAll(){const out:Record<string,Awaited<ReturnType<typeof look>>>={};for(const [label,ctx] of Object.entries(actors))out[label]=await look(ctx);return out;}

export type Cost={buffers:number;ms:number;rows:number;seqScans:number;kind:string|null;attempts:Attempt[]};
/** One EXPLAIN (ANALYZE, BUFFERS) attempt: its buffers, the pg_catalog blocks it fetched beyond the probe's own
 * pg_class reads (a cache refill), and every relation's blocks (the per-relation evidence). */
export type Attempt={buffers:number;catalog:Record<string,number>;relations:Record<string,number>};
/** Blocks this transaction has fetched so far from each relation (pg_stat_get_xact_blocks_fetched), catalog or not. */
const XACT_BLOCKS=sql`select c.oid::regclass::text as rel,c.relnamespace='pg_catalog'::regnamespace as catalog,pg_stat_get_xact_blocks_fetched(c.oid)::int as blocks
 from pg_class c where pg_stat_get_xact_blocks_fetched(c.oid)>0`;
/** The tables the readers, the anchor set and the switch read, and that the fixture and the switch write. */
const MEASURED_TABLES=['domain_event','employment','person','company','app_user','role_assignment','department','assignment','reporting_line',
 'employee_statutory_my','compensation','notice','notice_acknowledgement','attendance_clock_policy_revision','payroll_read_access_control',
 'payroll_read_access_tenant'].map(t=>`public.${t}`).join(',');
const MAX_ATTEMPTS=5;
/** One read measured as the reader with PR 408's hygiene (the 7450 timing test; as 7910's test, dc7d42a5e):
 *  - VACUUM the measured tables first, so no count includes row versions this file (or a neighbour) left behind;
 *  - in one transaction (one backend), under plan_cache_mode = auto as production runs, a plain EXPLAIN first
 *    (absorbs pending invalidations, takes the planner's locks), then six EXPLAIN (ANALYZE, BUFFERS) runs as warm-up,
 *    past the plan cache's five custom plans, so the measured runs see the plans production settles on. Gate
 *    46767326430 showed why not force_custom_plan (an earlier build of this helper): it re-plans every PL/pgSQL
 *    statement in the per-row policy functions on every call, so each measured run re-read pg_constraint (678 blocks
 *    for one legacy read), pg_class (1,151) and every employment index's metapage (1,562 each); concurrent DDL in a
 *    shared gate database then made those catalog reads differ from attempt to attempt;
 *  - each measured run reads pg_stat_get_xact_blocks_fetched for every relation around the statement; a run during
 *    which the backend refilled its caches from pg_catalog (blocks beyond pg_class, the probe's own) is retaken in the
 *    same transaction, up to five attempts; an attempt fetching the same catalog blocks as the one before is the
 *    statement's own steady work and is kept. Two kept runs are returned, every attempt with them.
 * Sequential scans of domain_event are counted over the first kept run. */
export async function cost(ctx:SessionContext,q:ReturnType<typeof sql>):Promise<{first:Cost;second:Cost}>{
 await owner.client.unsafe(`vacuum ${MEASURED_TABLES}`);
 return must(await asApp(ctx,'1',async tx=>{
  // A measurement that has not finished in a minute is a defect to report, not a reason to stall the focused job.
  await tx.execute(sql`set local statement_timeout = '60s'`);
  await tx.execute(sql`set local plan_cache_mode = auto`);
  const[{kind}]=await tx.execute<{kind:string|null}>(sql`select kind from app.audit_filter_anchor_set()`);
  await tx.execute(sql`explain (format json) ${q}`);
  const scans=async()=>Number((await tx.execute<{n:number}>(sql`select coalesce(sum(seq_scan),0)::int as n from pg_stat_xact_user_tables where relname='domain_event'`))[0].n);
  const explain=async()=>{
   const[row]=await tx.execute<{'QUERY PLAN':{Plan:{'Actual Rows':number;'Shared Hit Blocks'?:number;'Shared Read Blocks'?:number};'Execution Time':number}[]}>(sql`explain (analyze, buffers, format json) ${q}`);
   return row['QUERY PLAN'][0];
  };
  for(let warm=0;warm<6;warm++)await explain();
  const run=async():Promise<Cost>=>{
   const attempts:Attempt[]=[];
   for(let attempt=1;attempt<=MAX_ATTEMPTS;attempt++){
    const scansBefore=await scans();
    const blocksBefore=new Map((await tx.execute<{rel:string;catalog:boolean;blocks:number}>(XACT_BLOCKS)).map(r=>[r.rel,r.blocks]));
    const p=await explain();
    const blocksAfter=await tx.execute<{rel:string;catalog:boolean;blocks:number}>(XACT_BLOCKS);
    const delta=blocksAfter.map(r=>({...r,blocks:r.blocks-(blocksBefore.get(r.rel)??0)})).filter(r=>r.blocks>0);
    const catalog=Object.fromEntries(delta.filter(r=>r.catalog&&r.rel!=='pg_class'&&!r.rel.startsWith('pg_class_')).map(r=>[r.rel,r.blocks]));
    const buffers=(p.Plan['Shared Hit Blocks']??0)+(p.Plan['Shared Read Blocks']??0);
    attempts.push({buffers,catalog,relations:Object.fromEntries(delta.map(r=>[r.rel,r.blocks]))});
    const previous=attempts.at(-2);
    if(Object.keys(catalog).length===0||(previous!==undefined&&JSON.stringify(previous.catalog)===JSON.stringify(catalog)))
     return{buffers,ms:p['Execution Time'],rows:p.Plan['Actual Rows'],seqScans:(await scans())-scansBefore,kind,attempts};
   }
   throw new Error(`the caches were refilled during every one of ${MAX_ATTEMPTS} measurements: ${JSON.stringify(attempts.map(a=>({buffers:a.buffers,catalog:a.catalog})))}`);
  };
  return{first:await run(),second:await run()};
 }));
}
/** What a measurement adds to the evidence line: every attempt (buffers, catalog refills) and the kept one's
 * relations with the most blocks. */
export const evidence=(c:Cost)=>({buffers:c.buffers,attempts:c.attempts.map(a=>({buffers:a.buffers,catalog:a.catalog})),
 relations:Object.fromEntries(Object.entries(c.attempts.at(-1)!.relations).sort((x,y)=>y[1]-x[1]).slice(0,12))});

/** Runs a test body and logs its failure at once (vitest prints failures only when the whole run ends, and a cancelled
 * focused job never gets there). */
export function traced(name:string,body:()=>Promise<void>):()=>Promise<void>{
 return async()=>{
  const t=Date.now();
  try{await body();console.info('AUDIT_FILTER_ANCHORS_TEST_DONE',JSON.stringify({name,ms:Date.now()-t}));}
  catch(e){console.info('AUDIT_FILTER_ANCHORS_TEST_FAIL',JSON.stringify({name,ms:Date.now()-t,error:String((e as Error)?.stack??e).slice(0,3000)}));throw e;}
 };
}
