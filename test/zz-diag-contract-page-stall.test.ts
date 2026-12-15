/** TEMPORARY DIAGNOSTIC (never merged): why `pages 1,000 employments across 70 companies` in
 * test/contract-shared-store-db.test.ts sometimes stalls past 30 s in the release gate. Replicates the case step by
 * step, times every phase, samples pg_stat_activity (wait events, autovacuum workers) while it runs, records the
 * planner statistics state of the tables it reads, and profiles contract_shared_page (EXPLAIN ANALYZE of the body plus
 * per-function call counts). Runs natural repetitions and forced statistics states. Always passes; read the
 * `[contract-stall-diag]` lines in the job log. */
import {randomUUID} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import postgres from 'postgres';
import {afterAll,beforeAll,describe,it} from 'vitest';
import {sql} from 'drizzle-orm';
import {closeAll,migrateTestDb,resetDb,seedBase,setModule,entitledCtx,createAppUser,owner,type Base} from './harness';
import {withTenant,type SessionContext} from '../db/client';
import {v9Setup} from '../packs/lifecycle/service';
import {saveContractSharedMember,saveContractSharedRole,contractSharedPage,contractSharedContext,dryRunContractWorkflow} from '../packs/contracts/service';
import type {AutomationWorkflow} from '../packs/automation/service';

const TAG='[contract-stall-diag]';
const log=(kind:string,o:unknown)=>console.log(`${TAG} ${kind} ${JSON.stringify(o)}`);
const TABLES=['company','person','employment','contract_term','contract_case','contract_shared_case','assignment','reporting_line','app_user','role_assignment','contract_access_member','contract_access_role','contract_role_assignment','contract_shared_settings','tenant_module','department','business_unit','domain_event'];

let monitor:ReturnType<typeof postgres>;
beforeAll(async()=>{await migrateTestDb();monitor=postgres(process.env.TEST_MIGRATION_DATABASE_URL!,{max:1,onnotice:()=>{}});const [row]=await monitor`select current_database() as db,current_setting('jit') as jit,current_setting('autovacuum') as av,current_setting('autovacuum_naptime') as nap,current_setting('shared_buffers') as sb,current_setting('max_parallel_workers_per_gather') as par,(select count(*) from pg_database) as dbs`;log('server',row);});
afterAll(async()=>{await monitor?.end({timeout:5});await closeAll();});

let b:Base,admin:SessionContext;
async function setup(){
 await resetDb();b=await seedBase();await setModule(b.tenantId,'lifecycle','active');admin=await entitledCtx(b);
 const [person]=await owner.db.execute<{id:string}>(sql`insert into person(tenant_id,full_name,primary_email) values(${b.tenantId}::uuid,'Fictional Contract administrator',${randomUUID()+'@contracts.test'}) returning id`);
 await owner.db.execute(sql`update app_user set person_id=${person.id}::uuid where tenant_id=${b.tenantId}::uuid and id=${b.adminUserId}::uuid`);
 admin={...admin,personId:person.id};await v9Setup(admin);
}
async function ordinary(){
 const [p]=await owner.db.execute<{id:string}>(sql`insert into person(tenant_id,full_name,primary_email) values(${b.tenantId}::uuid,'Fictional Contract operator',${randomUUID()+'@contracts.test'}) returning id`);
 const userId=await createAppUser(b.tenantId,p.id,'employee');
 return {...admin,userId,personId:p.id,roles:['employee'],grants:undefined} as SessionContext;
}

/** Planner statistics state of every table the case reads. */
async function statsState(){
 return monitor.unsafe(`select c.relname as t,c.reltuples::int as rt,c.relpages as rp,s.n_live_tup as live,s.n_mod_since_analyze as mod,
  coalesce(to_char(s.last_autoanalyze at time zone 'UTC','HH24:MI:SS'),'-') as auto,s.autoanalyze_count as ac,coalesce(to_char(s.last_analyze at time zone 'UTC','HH24:MI:SS'),'-') as man,
  (select count(*) from pg_statistic st where st.starelid=c.oid)::int as cols,
  (select n_distinct::text||'/'||coalesce(array_length(most_common_vals::text::text[],1),0) from pg_stats ps where ps.schemaname='public' and ps.tablename=c.relname and ps.attname='tenant_id') as tenant
  from pg_class c join pg_stat_user_tables s on s.relid=c.oid where c.relnamespace='public'::regnamespace and c.relname=any($1) order by c.relname`,[TABLES]);
}

/** pg_stat_activity sampler: every 200 ms, whole server (this database and the neighbour). */
function startSampler(phase:()=>string){
 const counts=new Map<string,number>();let running=true;const autovacuum=new Set<string>();
 const loop=(async()=>{
  while(running){
   try{
    const rows=await monitor`select datname=current_database() as self,backend_type as bt,coalesce(wait_event_type,'CPU') as wt,coalesce(wait_event,'') as we,left(regexp_replace(coalesce(query,''),'\\s+',' ','g'),70) as q
     from pg_stat_activity where pid<>pg_backend_pid() and ((backend_type='client backend' and state='active') or backend_type like 'autovacuum worker%' or (backend_type='checkpointer' and coalesce(wait_event,'')<>'CheckpointerMain'))`;
    const p=phase();
    for(const r of rows){
     if(String(r.bt).startsWith('autovacuum'))autovacuum.add(`${p}|${r.self?'self':'other'}|${r.q}`);
     const key=`${p}|${r.self?'self':'other'}|${r.bt}|${r.wt}:${r.we}|${r.bt==='client backend'?String(r.q).slice(0,50):''}`;
     counts.set(key,(counts.get(key)??0)+1);
    }
   }catch(error){counts.set('sampler-error|'+String(error).slice(0,60),(counts.get('sampler-error')??0)+1);}
   await new Promise(r=>setTimeout(r,200));
  }
 })();
 return async()=>{running=false;await loop;return {samples:Object.fromEntries([...counts].sort((a,b)=>b[1]-a[1]).slice(0,60)),autovacuum:[...autovacuum]};};
}

/** EXPLAIN ANALYZE of the page body as `ctx`, plus per-function call counts and times (superuser emulation). */
async function profilePage(ctx:SessionContext,limit:number,offset:number){
 const [{src}]=await monitor<{src:string}[]>`select prosrc as src from pg_proc where oid='app.contract_shared_page(text,integer,integer)'::regprocedure`;
 const body=src.replace(/\bp_search\b/g,"''::text").replace(/\bp_limit\b/g,String(limit)).replace(/\bp_offset\b/g,String(offset));
 return owner.client.begin(async tx=>{
  await tx`select set_config('app.tenant_id',${ctx.tenantId},true),set_config('app.user_id',${ctx.userId!},true),set_config('jit','off',true),set_config('track_functions','all',true),set_config('search_path','pg_catalog,public,pg_temp',true)`;
  const started=performance.now();
  const plan=await tx.unsafe(`explain (analyze,buffers,format text) ${body}`);
  const ms=Math.round(performance.now()-started);
  const fns=await tx`select funcname as f,calls as n,round(total_time::numeric) as total,round(self_time::numeric) as self from pg_stat_xact_user_functions order by self_time desc limit 25`;
  return {ms,plan:plan.map(r=>r['QUERY PLAN'] as string),fns:fns.map(r=>`${r.f} n=${r.n} total=${r.total} self=${r.self}`)};
 });
}
async function rawPage(ctx:SessionContext,limit:number,offset:number){
 const started=performance.now();
 await withTenant(ctx,tx=>tx.execute(sql`select app.contract_shared_page('',${limit},${offset}) as page`));
 return Math.round(performance.now()-started);
}

type Hooks={beforeInsert?:()=>Promise<void>;afterInsert?:()=>Promise<void>;profile?:boolean};
async function analyzeAll(){for(const t of TABLES)await owner.client.unsafe(`analyze public.${t}`);}

/** The case, step for step, with each phase timed. */
async function runCase(label:string,hooks:Hooks={}){
 let phase='setup';const phases:[string,number][]=[];
 const step=async<T>(name:string,fn:()=>Promise<T>):Promise<T>=>{phase=name;const s=performance.now();try{return await fn();}finally{phases.push([name,Math.round(performance.now()-s)]);}};
 const stop=startSampler(()=>phase);
 const [ckBefore]=await monitor`select checkpoints_timed+checkpoints_req as n from pg_stat_bgwriter`;
 const started=performance.now();
 let extra:Record<string,unknown>={};
 try{
  await step('setup',setup);
  if(hooks.beforeInsert)await step('hook-before-insert',hooks.beforeInsert);
  const before=await statsState();
  const insertPlan=await step('insert',()=>owner.client.unsafe(`explain (analyze,buffers,format text)
   with companies as (
    insert into company(tenant_id,legal_name) select '${b.tenantId}'::uuid,'Contract scale company '||lpad(n::text,2,'0') from generate_series(1,70) n returning id,legal_name
   ), numbered as materialized(select id,row_number() over(order by legal_name) as n from companies), fixture as materialized(
    select series.n,gen_random_uuid() as person_id,gen_random_uuid() as employment_id,gen_random_uuid() as term_id,gen_random_uuid() as case_id,c.id as company_id
    from generate_series(1,1000) series(n) join numbered c on c.n=((series.n-1)%70)+1
   ), people as (
    insert into person(id,tenant_id,full_name,primary_email) select person_id,'${b.tenantId}'::uuid,'Contract scale employee '||lpad(n::text,4,'0'),'scale-'||n||'@contracts.test' from fixture
   ), employments as (
    insert into employment(id,tenant_id,person_id,company_id,hired_on,employee_code,contract_start_date,contract_end_date,contract_number)
    select employment_id,'${b.tenantId}'::uuid,person_id,company_id,'2026-01-01'::date,'SCALE-'||n,'2026-01-01'::date,'2027-12-31'::date,4 from fixture
   ), terms as (
    insert into contract_term(id,tenant_id,company_id,employment_id,version,kind,start_on,end_on,source_revision)
    select term_id,'${b.tenantId}'::uuid,company_id,employment_id,1,'project','2026-01-01'::date,'2027-12-31'::date,'scale-fixture' from fixture
   )
   insert into contract_case(id,tenant_id,company_id,employment_id,term_id,number,revision,data)
   select case_id,'${b.tenantId}'::uuid,company_id,employment_id,term_id,'CT-2026-'||lpad(n::text,4,'0'),1,
    jsonb_build_object('revision',1,'state','upcoming','term',jsonb_build_object('startOn','2026-01-01','endOn','2027-12-31'),'decision',NULL,'decisionDraft',NULL) from fixture`));
  if(hooks.afterInsert)await step('hook-after-insert',hooks.afterInsert);
  const afterInsert=await statsState();
  admin=await step('entitled',async()=>({...await entitledCtx(b),personId:admin.personId}));
  const first=await step('admin-page-1',()=>contractSharedPage(admin,{limit:50}));
  await step('admin-page-2',()=>contractSharedPage(admin,{limit:50,offset:50}));
  await step('admin-page-last',()=>contractSharedPage(admin,{limit:50,offset:950}));
  const plain=await step('ordinary',ordinary),roleId=randomUUID(),companyId=first.rows[0].companyId;
  await step('save-role',()=>saveContractSharedRole(admin,{id:roleId,name:'One company viewer',permissions:['view'],expectedRevision:0}));
  await step('save-member',()=>saveContractSharedMember(admin,{id:randomUUID(),roleId,userId:plain.userId,companyId,businessGroupId:null,validFrom:'2020-01-01',validTo:null,revoked:false}));
  const scoped=await step('scoped-page',()=>contractSharedPage(plain,{limit:100}));
  await step('scoped-context',()=>contractSharedContext(plain,scoped.rows[0].id));
  await step('forbidden-context',()=>contractSharedContext(plain,first.rows[1].id).then(()=>'allowed?',e=>String(e?.code)));
  await step('direct-read-refused',()=>withTenant(plain,tx=>tx.execute(sql`select data from contract_shared_case limit 1`)).then(()=>'allowed?',()=>'refused'));
  const snapshot=async()=>[...await owner.db.execute<{counts:unknown}>(sql`select jsonb_build_array(
   (select count(*) from domain_event where tenant_id=${b.tenantId}::uuid),(select count(*) from automation_run where tenant_id=${b.tenantId}::uuid),
   (select count(*) from automation_email_delivery where tenant_id=${b.tenantId}::uuid),(select count(*) from personnel_posting where tenant_id=${b.tenantId}::uuid),
   (select count(*) from contract_shared_case where tenant_id=${b.tenantId}::uuid),(select count(*) from contract_shared_letter where tenant_id=${b.tenantId}::uuid)) as counts`)][0].counts;
  await step('snapshot-1',snapshot);
  const workflow:AutomationWorkflow={id:randomUUID(),module:'contract_staff',name:'Test Contract preview',description:'',status:'live',required:false,trigger:{event:'decisionSubmitted',days:0,workdays:false,repeat:false},skipWhen:'never',conditions:[{field:'decision',op:'is',values:['Renew']}],steps:[{id:randomUUID(),type:'requestApproval',conditions:[],to:[],cc:[],params:{layers:[{id:randomUUID(),name:'CEO',pick:'any',approver:{kind:'person',userId:admin.userId}}]}}]};
  await step('dry-run',()=>dryRunContractWorkflow(admin,{caseId:first.rows[0].id,workflow,event:{decision:'Renew',payChanges:'No',termMonths:'6'}}));
  await step('snapshot-2',snapshot);
  await step('dry-run-refused',()=>dryRunContractWorkflow(plain,{caseId:scoped.rows[0].id,workflow,event:{decision:'Renew'}}).then(()=>'allowed?',()=>'refused'));
  const end=await statsState();
  extra={statsBeforeInsert:before,statsAfterInsert:afterInsert,statsEnd:end,insertPlan:insertPlan.map(r=>r['QUERY PLAN'])};
  if(hooks.profile||phases.some(([name,ms])=>name.includes('page')&&ms>2500)){
   extra.rawScopedMs=await rawPage(plain,100,0);extra.rawAdminMs=await rawPage(admin,50,950);
   extra.scopedProfile=await profilePage(plain,100,0);extra.adminProfile=await profilePage(admin,50,950);
  }
 }catch(error){extra.error=String(error).slice(0,500);}
 finally{
  const total=Math.round(performance.now()-started);
  const sampled=await stop();
  const [ckAfter]=await monitor`select checkpoints_timed+checkpoints_req as n from pg_stat_bgwriter`;
  const bodyMs=phases.filter(([n])=>n!=='setup'&&!n.startsWith('hook')).reduce((s,[,ms])=>s+ms,0);
  log('case',{label,total,bodyMs,phases,checkpoints:Number(ckAfter.n)-Number(ckBefore.n)});
  log('samples',{label,...sampled});
  for(const [key,value] of Object.entries(extra))log(key,{label,value});
 }
}

describe('contract page stall diagnostic',()=>{
 it('natural repetitions',async()=>{for(let i=1;i<=5;i++)await runCase(`natural-${i}`);},600_000);
 it('forced: ANALYZE right after the bulk insert (autovacuum visits mid-case)',async()=>{await runCase('analyze-after-insert',{afterInsert:analyzeAll,profile:true});},300_000);
 it('forced: ANALYZE before the insert on the tiny seeded tables',async()=>{await runCase('analyze-before-insert',{beforeInsert:analyzeAll,profile:true});},300_000);
 it('forced: stale statistics of a previous tenant 1,000-row fixture, then truncate',async()=>{
  await runCase('stale-warmup');await analyzeAll();await runCase('stale-previous-tenant',{profile:true});
 },600_000);
 it('forced: no column statistics at all',async()=>{
  await runCase('no-stats',{beforeInsert:async()=>{await owner.client.unsafe(`delete from pg_statistic where starelid in (select oid from pg_class where relnamespace='public'::regnamespace and relname=any(array[${TABLES.map(t=>`'${t}'`).join(',')}]))`);},profile:true});
 },300_000);
 it('natural after all forced states',async()=>{for(let i=1;i<=2;i++)await runCase(`natural-late-${i}`,{profile:i===2});},600_000);
});
