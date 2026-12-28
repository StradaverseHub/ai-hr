/** Access-primitive sweep Part 1.2 (migration 9660, docs/adr/2026-12-14-access-primitive-sweep.md, amended 16 December
 * 2026): app.is_admin_for, app.can_admin_payroll_for and app.has_role_for answer the company-tree question from a
 * per-transaction memo of the walk's own answers (256 capped parts, app.admin_scope_memo_<hh>) when the 7460 step
 * 'admin_scope_memo' serves the session, and walk the tree as before otherwise;
 * app.can_admin_perfcomp_for and app.admin_company_ids are unchanged and call them.
 *
 * On the 7210 fixture (test/access-effective-company-fixture.ts: 70 companies in a three-level tree, another tenant,
 * administrators of every grant shape), with fictional additions (a manager, a company-scoped manager, a payroll
 * partner, a performance partner, a two-company administrator, an agent principal, a session with no user, the other
 * tenant's administrator):
 *  - pins: the previous bodies byte for byte (the _legacy copies), the installed bodies assembled from the reviewed
 *    _fast sources (the memo block's md5 pinned), every attribute and grant callers and the planner see, the
 *    invalidation triggers, the generic comparison's hand-off, and an unchanged caller plan;
 *  - equivalence: every actor's answer from all five functions (has_role_for for every role) on every company, no
 *    company, an unknown id and the other tenant's company is identical with the step 'legacy' and 'precomputed',
 *    after a committed company move and a published restructure (effective tomorrow, then today);
 *  - invalidation inside one transaction: a company move, a grant change, a savepoint rolled back, the two writes a
 *    Business Unit decision (8230) makes, a write from a second connection committed mid-transaction (READ COMMITTED
 *    and REPEATABLE READ), and inside the writing statement; with the epoch bump suppressed as the negative control
 *    (the memo then answers stale);
 *  - serving conditions; injection through the setting (a memo with another key, malformed claims, other claims,
 *    another tenant); what the memo holds (only the walk's answers to pairs the session asked), and its size cap;
 *  - a company moved to another tenant moves both tenants' epochs, and TRUNCATE moves every tenant's (rows created);
 *  - the comparison: counts against an independent expectation, the nightly check reaches it, a wrong fast side is
 *    found, distrusts the tenant (which then walks the tree), and the re-trust refuses until it is fixed;
 *  - cost: per call from a loop and from a caller re-planned per row (a SQL function, as most of the 394 callers are),
 *    the new bodies with the step off and served bounded against the previous bodies, with generic plans, and a
 *    memo that keeps nothing as the negative control; and the access-rule timing (policy-rewrite-evidence.json):
 *    a reader calling app.is_admin_for once per row over the fixture's 1,000 employments joined to their people,
 *    EXPLAIN ANALYZE, POLICY_TIMING_9660. Fictional data only. */
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {createHash,randomUUID} from 'node:crypto';
import postgres from 'postgres';
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../db/client';
import * as s from '../db/schema';
import {payrollReadAccessCheck,payrollReadAccessExitCode} from '../core/payroll-read-access-check';
import {adminCtx,owner} from './harness';
import {vacuumHorizonHolders,waitForSnapshotPast,waitForVacuumHorizon} from './helpers/vacuum-horizon';
import {a1,actors,approverId,b,beta,betaChild,buildFixture,day,leaf,level1,level2,other,root,teardownFixture} from './access-effective-company-fixture';

const STEP='admin_scope_memo';
const PREVIOUS={
 'app.is_admin_for(uuid)':'8a83ceba9a9ccfcc503bf3591a38d6ef',
 'app.can_admin_payroll_for(uuid)':'fc01a7300d64de6a324c63d973b98fd5',
 'app.has_role_for(text,uuid)':'e8a6315d53cf3e89b21852823e1d3589',
};
const UNCHANGED={'app.can_admin_perfcomp_for(uuid)':'57f094709f0279dfb4c21c4002d064c1','app.admin_company_ids()':'721d53202139c58af14d02b22b62d66f',
 // The walk the memo writes out (one query a level) and checks against: a change to any of them must change the memo.
 'app.is_company_descendant(uuid,uuid)':'c2eef5afe581a29e6d041200bdcac85c',
 'app.company_org_descendant_for_tenant(uuid,uuid,uuid)':'611ae737787339a50c98e136d4b0e964',
 'app.company_org_parent_for_tenant(uuid,uuid)':'3ae3f6628230ba9775a4a5609922e1e2'};
/** The reviewed memo block (app.admin_scope_descendant_fast) and the three fast bodies, as 9660 and 10010 pin them. */
const FAST={
 'app.admin_scope_descendant_fast(uuid,uuid)':'6aa92c7f99ee522c987c71f05f8e338b',
 // 10010: the two invokers' copies are their previous SQL bodies with the walk renamed (they were PL/pgSQL copies of the
 // same predicate, 3336b766... and dd549b8d...).
 'app.is_admin_for_fast(uuid)':'ac84e47d9dc522524f40321066aa116d',
 'app.can_admin_payroll_for_fast(uuid)':'5f9666a5d6332870cd9da62a50ffc171',
 'app.has_role_for_fast(text,uuid)':'4bc131e1b2db7271fb35d7f06cd2c742',
};
const HEAD='\nDECLARE k text;memo text;r bigint;hit integer;answer boolean;bucket text;t uuid;cur uuid;nxt uuid;seen uuid[];\nBEGIN\n SELECT e.revision INTO r FROM public.company_organisation_source_epoch e WHERE e.tenant_id=app.current_tenant_id();\n';
const TAIL=' RETURN app.is_company_descendant(p_child,p_ancestor);\nEND\n';
const SERVES=` IF coalesce(current_setting('app.user_id',true),'')<>'' AND coalesce(current_setting('app.admin_scope_tree_writes',true),'') IN ('','0') THEN
  SELECT true,(SELECT e.revision FROM public.company_organisation_source_epoch e WHERE e.tenant_id=s.tenant_id) INTO serve,r
   FROM public.admin_scope_serving s
   WHERE s.tenant_id=app.current_tenant_id() AND s.mode='precomputed' AND s.trusted AND s.last_compared_at>now()-interval '2 days';
  IF serve THEN
`;
/** The serve decision's row: its trigger functions' bodies and its ACL (owner only; OWNER is the storage owner). */
const SERVING_TRIGGERS={
 // 10010: the serving row is rewritten only when its copy changes (ON CONFLICT ... DO UPDATE ... WHERE IS DISTINCT FROM).
 'app.admin_scope_serving_trust()':'f5b7e5e6c2bfd986d1c5496c0e98b48f',
 // 10010: the mode triggers also install the bodies for the mode (app.admin_scope_install_bodies, owner only).
 'app.admin_scope_serving_mode()':'5e17e051f74895601219970a1685064d',
 'app.admin_scope_serving_truncated()':'9150327d0fe280f08ce77b0e820b05d0',
 'app.admin_scope_install_bodies(boolean)':'9b492af9283d967932c16fa37436c958',
};
const SERVING_ACL='{OWNER=arwdDxt/OWNER}';
/** 10010: app.acting_as_owner()'s predicate as a plain qual, as pg_policies prints it (also the epoch's owner policy). */
const OWNER_QUAL="pg_has_role(CURRENT_USER, ( SELECT c.relowner\n   FROM pg_class c\n  WHERE (c.oid = ('app_user'::regclass)::oid)), 'USAGE'::text)";
const md5=(t:string)=>createHash('md5').update(t).digest('hex');
/** The memo's 256 parts (one per first two hex digits of the company asked about), '' when unset, as one SQL expression. */
const HEX=[...'0123456789abcdef'].flatMap(a=>[...'0123456789abcdef'].map(b=>a+b));
const MEMO_SQL=`array[${HEX.map(h=>`coalesce(current_setting('app.admin_scope_memo_${h}',true),'')`).join(',')}]::text[]`;
const CLEAR_MEMO_SQL=HEX.map(h=>`set_config('app.admin_scope_memo_${h}','',true)`).join(',');
type Memo=string[];
const memoUsed=(m:Memo)=>m.some(x=>x!=='');
/** The key of the part that holds a company's answers ('' when that part is unset). */
const keyOf=(m:Memo,company:string)=>m[parseInt(company.slice(0,2),16)].slice(0,32);
/** The answers kept under each part's key: '<company>><grant company>=<0|1>'. */
const tokens=(m:Memo)=>m.flatMap(x=>x===''?[]:x.split(';').slice(1,-1));
const UNKNOWN=randomUUID();
const MAIN=['app.is_admin_for(uuid)','app.can_admin_payroll_for(uuid)','app.has_role_for(text,uuid)','app.admin_scope_descendant(uuid,uuid)'] as const;
const installedDefs:Record<string,string>={};

let targets:(string|null)[]=[];
let allB:string[]=[];
let roles:string[]=[];
let second:postgres.Sql;
const pgArray=(ids:(string|null)[])=>`{${ids.map(x=>x??'NULL').join(',')}}`;
const bit=(x:boolean|null)=>x===null?'n':x?'1':'0';
const subtree=(top:string)=>[top,...level2.filter((_,i)=>level1[i%9]===top)];
async function setStep(mode:'legacy'|'shadow'|'precomputed'){await owner.client`select app.payroll_read_access_set_mode(${STEP},${mode})`;}
/** The tenant's trust row for the step, as a comparison leaves it (null: never compared). */
async function stepTrust(trusted:boolean|null,comparedDaysAgo=0,tenant=b.tenantId){
 if(trusted===null)await owner.client`delete from payroll_read_access_tenant where step=${STEP}`;
 else await owner.client`insert into payroll_read_access_tenant(tenant_id,step,trusted,last_compared_at) values(${tenant}::uuid,${STEP},${trusted},now()-make_interval(days=>${comparedDaysAgo}))
  on conflict(tenant_id,step) do update set trusted=excluded.trusted,last_compared_at=excluded.last_compared_at`;
}
const settle=async<T>(fn:()=>Promise<T>):Promise<T|string>=>{try{return await fn();}catch(e){return `error ${(e as {code?:string}).code??(e as Error).name}`;}};
type Tx=postgres.TransactionSql;
/** Every session of this database that waits on a lock, with what blocks it (pg_blocking_pids) and the ungranted
 * locks: printed as LOCKWAIT_9660 when a cross-connection wait below runs past its limit. */
async function lockReport(){
 const sessions=await owner.client`select pid,pg_blocking_pids(pid) as blocked_by,state,wait_event_type,wait_event,(now()-xact_start)::text as in_xact,left(regexp_replace(query,'\s+',' ','g'),200) as query
  from pg_stat_activity where datname=current_database() and pid<>pg_backend_pid() order by pid`;
 const locks=await owner.client`select pid,locktype,mode,relation::regclass::text as rel,transactionid::text as xid,classid,objid from pg_locks where not granted order by pid`;
 return{sessions,locks};
}
/** A cross-connection wait, bounded: past ms it prints the lock report and fails with it, so a lock queue between the
 * serving row's triggers and another writer shows which sessions block which. */
async function bounded<T>(label:string,work:Promise<T>,ms=30_000):Promise<T>{
 let timer:ReturnType<typeof setTimeout>|undefined;
 const timeout=new Promise<never>((_,reject)=>{timer=setTimeout(()=>{void lockReport().then(r=>{const text=JSON.stringify(r);console.log(`LOCKWAIT_9660 ${label} ${text}`);reject(new Error(`${label} did not finish in ${ms} ms: ${text}`));},reject);},ms);});
 try{return await Promise.race([work,timeout]);}finally{clearTimeout(timer);}
}
/** The session settings withTenant writes for a context (the claims the functions read). */
const readMemo=async(tx:Tx|postgres.Sql)=>((await tx.unsafe(`select ${MEMO_SQL} as memo`))[0] as unknown as {memo:Memo}).memo;
async function claims(tx:Tx,ctx:SessionContext){
 await tx`select set_config('app.tenant_id',${ctx.tenantId},true),set_config('app.user_id',${ctx.userId??''},true),set_config('app.roles',${(ctx.roles??[]).join(',')},true),
  set_config('app.grants',${JSON.stringify(ctx.grants??[])},true),set_config('app.agent_principal_id',${ctx.agent?.principalId??''},true),set_config('jit','off',true)`;
}
/** Run work in a transaction that is always rolled back. */
async function rolledBack<T>(work:(tx:Tx)=>Promise<T>):Promise<T>{
 let out:T|undefined;
 await owner.client.begin(async tx=>{out=await work(tx);throw new RollBack();}).catch((e:unknown)=>{if(!(e instanceof RollBack))throw e;});
 return out as T;
}
class RollBack extends Error{}
/** The companies of the tenant the session administers, as the application role (the installed body: served when the
 * step serves) and as the owner through the previous body, in the same transaction. */
async function adminSets(tx:Tx){
 await tx`set local role ai_hr_app`;
 const[app]=await tx<{ids:string[]}[]>`select coalesce(array_agg(c.id::text order by c.id),'{}') as ids from unnest(${allB}::uuid[]) c(id) where app.is_admin_for(c.id)`;
 await tx`reset role`;
 const[legacy]=await tx<{ids:string[]}[]>`select coalesce(array_agg(c.id::text order by c.id),'{}') as ids from unnest(${allB}::uuid[]) c(id) where app.is_admin_for_legacy(c.id)`;
 return{app:app.ids,legacy:legacy.ids,memo:await readMemo(tx)};
}
const revision=async(tx:Tx|postgres.Sql=owner.client)=>Number((await tx<{r:string|null}[]>`select (select revision::text from company_organisation_source_epoch where tenant_id=${b.tenantId}::uuid) as r`)[0].r??0);
const sorted=(ids:string[])=>[...ids].sort();

/** One actor's answers from all five functions, in one transaction, as the application role. */
async function answers(ctx:SessionContext){
 return settle(()=>withTenant(ctx,async tx=>{
  const rows=await tx.execute<{a:boolean|null;p:boolean|null;c:boolean|null}>(sql`select app.is_admin_for(t.id) as a,app.can_admin_payroll_for(t.id) as p,app.can_admin_perfcomp_for(t.id) as c
   from unnest(${pgArray(targets)}::uuid[]) with ordinality t(id,n) order by t.n`);
  const byRole=await tx.execute<{role:string|null;v:string}>(sql`select r.role,string_agg(case app.has_role_for(r.role,t.id) when true then '1' when false then '0' else 'n' end,'' order by t.n) as v
   from unnest(${pgArray(roles)}::text[]) with ordinality r(role,k) cross join unnest(${pgArray(targets)}::uuid[]) with ordinality t(id,n) group by r.role,r.k order by r.k`);
  const[ids]=await tx.execute<{ids:string[]}>(sql`select app.admin_company_ids()::text[] as ids`);
  const[m]=await tx.execute<{memo:Memo}>(sql.raw(`select ${MEMO_SQL} as memo`));
  return{admin:rows.map(r=>bit(r.a)).join(''),payroll:rows.map(r=>bit(r.p)).join(''),perfcomp:rows.map(r=>bit(r.c)).join(''),
   roles:Object.fromEntries(byRole.map(r=>[r.role??'(none)',r.v])),ids:ids.ids,memo:memoUsed(m.memo)};
 }));
}
type Answers=Awaited<ReturnType<typeof answers>>;
const count=(o:Answers,k:'admin'|'payroll'|'perfcomp'='admin')=>typeof o==='string'?-1:[...o[k].slice(0,allB.length)].filter(c=>c==='1').length;
async function observeAll(){
 const out:Record<string,Answers>={};
 for(const[label,ctx]of Object.entries(actors))out[label]=await answers(ctx);
 return out;
}
/** Step 'legacy', then served (the tenant compared clean): identical answers for every actor, and the memo really
 * built for a company administrator (not vacuous). The memo flag is not part of the answers compared. */
async function expectEquivalent(phase:string){
 await setStep('legacy');
 const before=await observeAll();
 await stepTrust(true);
 await setStep('precomputed');
 const after=await observeAll();
 await setStep('legacy');
 const strip=(o:Answers)=>typeof o==='string'?o:{...o,memo:undefined};
 for(const key of Object.keys(before))expect(strip(after[key]),`${phase} · ${key}`).toEqual(strip(before[key]));
 for(const key of ['subtree administrator (A1)','two-company administrator','payroll partner (A1)']){
  const a=after[key],p=before[key];
  expect(typeof a!=='string'&&a.memo,`${phase} · ${key} served from the memo`).toBe(true);
  expect(typeof p!=='string'&&p.memo,`${phase} · ${key} walks with the step legacy`).toBe(false);
 }
 const noUser=after['session with no user'];
 expect(typeof noUser!=='string'&&noUser.memo,`${phase} · a session without a user is never served`).toBe(false);
 return before;
}
type Comparison={step:string;users:number;claimSets:number;evaluations:number;valuesDiffer:number;raisesDiffer:number;trusted:boolean};
async function compare(){
 const[row]=await owner.client<{r:Comparison}[]>`select app.payroll_read_access_compare(${STEP},${b.tenantId}::uuid) as r`;
 return row.r;
}
async function retrust(){
 const[row]=await owner.client<{r:Comparison}[]>`select app.payroll_read_access_retrust(${STEP},${b.tenantId}::uuid) as r`;
 return row.r;
}
async function defs(){
 const rows=await owner.client<{sig:string;def:string}[]>`select p.oid::regprocedure::text as sig,pg_get_functiondef(p.oid) as def from pg_proc p
  where p.oid in ('app.is_admin_for(uuid)'::regprocedure,'app.can_admin_payroll_for(uuid)'::regprocedure,'app.has_role_for(text,uuid)'::regprocedure,
   'app.admin_scope_descendant(uuid,uuid)'::regprocedure,'app.is_admin_for_fast(uuid)'::regprocedure,'app.can_admin_payroll_for_fast(uuid)'::regprocedure,
   'app.admin_scope_serving_trust()'::regprocedure)`;
 return Object.fromEntries(rows.map(r=>[r.sig,r.def]));
}

beforeAll(async()=>{
 await buildFixture();
 Object.assign(installedDefs,await defs());
 allB=(await owner.client<{id:string}[]>`select id::text as id from company where tenant_id=${b.tenantId}::uuid order by id`).map(r=>r.id);
 targets=[...allB,other.companyId,null,UNKNOWN];
 roles=[...(await owner.client<{r:string}[]>`select unnest(enum_range(null::role))::text as r`).map(r=>r.r),null as unknown as string];
 const roleUser=async(assignments:{role:string;companyId:string|null}[])=>{
  const[u]=await owner.db.insert(s.appUser).values({tenantId:b.tenantId,workosUserId:`fixture_${randomUUID()}`}).returning({id:s.appUser.id});
  for(const a of assignments)await owner.client`insert into role_assignment(tenant_id,app_user_id,role,company_id) values(${b.tenantId}::uuid,${u.id}::uuid,${a.role}::role,${a.companyId}::uuid)`;
  return{...adminCtx(b),userId:u.id,roles:[...new Set(assignments.map(a=>a.role))],grants:assignments} as SessionContext;
 };
 actors['manager']=await roleUser([{role:'manager',companyId:null}]);
 actors['company manager (A1)']=await roleUser([{role:'manager',companyId:a1}]);
 actors['payroll partner (A1)']=await roleUser([{role:'payroll_partner',companyId:a1}]);
 actors['performance partner (Beta)']=await roleUser([{role:'performance_comp_partner',companyId:beta}]);
 actors['two-company administrator']=await roleUser([{role:'hr_admin',companyId:level1[1]},{role:'hr_admin',companyId:betaChild}]);
 await owner.client`insert into app.ai_agent_principal(tenant_id) values(${b.tenantId}::uuid) on conflict(tenant_id) do nothing`;
 const[agent]=await owner.client<{id:string}[]>`select id::text as id from app.ai_agent_principal where tenant_id=${b.tenantId}::uuid`;
 actors['agent principal']={tenantId:b.tenantId,roles:[],grants:[],entitlements:adminCtx(b).entitlements,agent:{principalId:agent.id,enablements:[]}} as SessionContext;
 actors['session with no user']={...adminCtx(b),userId:undefined,roles:['hr_admin'],grants:[{role:'hr_admin',companyId:a1}]} as SessionContext;
 actors['other tenant administrator']={...adminCtx(other),roles:['hr_admin'],grants:[{role:'hr_admin',companyId:other.companyId}]} as SessionContext;
 second=postgres(process.env.TEST_MIGRATION_DATABASE_URL!,{max:1,onnotice:()=>{}});
},600_000);
afterAll(async()=>{try{
 await setStep('legacy');await owner.client`delete from payroll_read_access_tenant where step=${STEP}`;
 // The comparison test replaces a fast body and restores it; restore every installed body here too if a failure left
 // another in place.
 const now=await defs();
 for(const[sig,def]of Object.entries(installedDefs))if(now[sig]!==def)await owner.client.unsafe(def).simple();
 await second?.end();
}finally{await teardownFixture();}});

describe('administration-scope fast path (9660)',()=>{
 it('installs inert, keeps every attribute callers and the planner see, and assembles the bodies from the reviewed sources',async()=>{
  const[step]=await owner.client<{mode:string}[]>`select mode from payroll_read_access_control where step=${STEP}`;
  expect(step.mode).toBe('legacy');
  const fns=await owner.client<{sig:string;src:string;secdef:boolean;vol:string;cost:number;rows:number;par:string;lang:string;config:string[]|null;strict:boolean;leak:boolean;app:boolean;pub:boolean;owner:string}[]>`
   select p.oid::regprocedure::text as sig,p.prosrc as src,p.prosecdef as secdef,p.provolatile::text as vol,p.procost::float8 as cost,p.prorows::float8 as rows,p.proparallel::text as par,
    l.lanname as lang,p.proconfig as config,p.proisstrict as strict,p.proleakproof as leak,has_function_privilege('ai_hr_app',p.oid,'execute') as app,
    exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0 and a.privilege_type='EXECUTE') as pub,pg_get_userbyid(p.proowner) as owner
   from pg_proc p join pg_language l on l.oid=p.prolang join pg_namespace n on n.oid=p.pronamespace
   where n.nspname='app' and (p.proname in ('is_admin_for','can_admin_payroll_for','has_role_for','can_admin_perfcomp_for','admin_company_ids','payroll_read_access_compare','is_company_descendant',
     'company_org_descendant_for_tenant','company_org_parent_for_tenant')
    or p.proname like 'admin\\_scope\\_%' or p.proname ~ '^(is_admin_for|can_admin_payroll_for|has_role_for)_(legacy|fast)$') order by 1`;
  const by=Object.fromEntries(fns.map(f=>[f.sig,f]));
  const sp=['search_path=pg_catalog, public, pg_temp'];
  // What callers and the planner see is unchanged: the two invokers stay invokers without settings, has_role_for a
  // definer with its search_path, all STABLE, COST 100, unsafe, not strict, not leakproof, the same owner and grants.
  const shape=(f:typeof fns[number])=>({secdef:f.secdef,vol:f.vol,cost:f.cost,par:f.par,lang:f.lang,config:f.config,strict:f.strict,leak:f.leak,app:f.app,pub:f.pub,owner:f.owner});
  const o=by['app.is_admin_for(uuid)'].owner;
  expect(shape(by['app.is_admin_for(uuid)'])).toEqual({secdef:false,vol:'s',cost:100,par:'u',lang:'sql',config:null,strict:false,leak:false,app:true,pub:true,owner:o});
  expect(shape(by['app.can_admin_payroll_for(uuid)'])).toEqual({secdef:false,vol:'s',cost:100,par:'u',lang:'sql',config:null,strict:false,leak:false,app:true,pub:true,owner:o});
  // 10010 dropped 9660's PL/pgSQL workers: the invokers' bodies are SQL in every mode.
  for(const w of ['app.admin_scope_is_admin_for(uuid)','app.admin_scope_can_admin_payroll_for(uuid)'])expect(by[w],w).toBeUndefined();
  expect(shape(by['app.has_role_for(text,uuid)'])).toEqual({secdef:true,vol:'s',cost:100,par:'u',lang:'plpgsql',config:sp,strict:false,leak:false,app:true,pub:true,owner:o});
  // The served path is executable as app.is_company_descendant is (the invokers call it as their caller).
  expect(shape(by['app.admin_scope_descendant(uuid,uuid)'])).toEqual({...shape(by['app.is_company_descendant(uuid,uuid)']),lang:'plpgsql',app:true,pub:true});
  // Unchanged, byte for byte.
  for(const[sig,body]of Object.entries(UNCHANGED))expect(md5(by[sig].src),sig).toBe(body);
  // The previous bodies, byte for byte, with the attributes of the functions they come from; owner only.
  for(const[sig,body]of Object.entries(PREVIOUS)){
   const copy=by[sig.replace('(','_legacy(')];
   expect(md5(copy.src),sig).toBe(body);
   expect({...shape(copy),lang:copy.lang},sig).toEqual({...shape(by[sig]),lang:'sql',app:false,pub:false});
  }
  for(const sig of ['app.is_admin_for_fast(uuid)','app.can_admin_payroll_for_fast(uuid)','app.has_role_for_fast(text,uuid)','app.admin_scope_descendant_fast(uuid,uuid)',
   'app.admin_scope_compare(uuid)','app.admin_scope_tree_write_begin()','app.admin_scope_tree_write_end()','app.admin_scope_mapping_rows_epoch()','app.admin_scope_run_epoch()',
   'app.admin_scope_company_tenant_moved()','app.admin_scope_tree_truncated()','app.admin_scope_serving_trust()','app.admin_scope_serving_mode()',
   'app.admin_scope_serving_truncated()'])
   expect({app:by[sig].app,pub:by[sig].pub},sig).toEqual({app:false,pub:false});
  // The reviewed sources (md5-pinned by the migration and here), and the installed bodies made of exactly them.
  for(const[sig,body]of Object.entries(FAST))expect(md5(by[sig].src),sig).toBe(body);
  // 10010: with the step off ('legacy', 'shadow') the two invokers are their previous bodies byte for byte, and
  // app.has_role_for its _fast source with the previous walk: nothing on their path reads the serving row or the epoch.
  for(const sig of ['app.is_admin_for(uuid)','app.can_admin_payroll_for(uuid)'])expect(by[sig].src,sig).toBe(by[sig.replace('(','_legacy(')].src);
  expect(by['app.has_role_for(text,uuid)'].src).toBe(by['app.has_role_for_fast(text,uuid)'].src.replace('app.admin_scope_descendant_fast(','app.is_company_descendant('));
  // The invokers' _fast copies (the comparison's served side): their previous SQL bodies with the walk renamed.
  for(const fn of ['is_admin_for','can_admin_payroll_for'])expect(by[`app.${fn}_fast(uuid)`].src,fn)
   .toBe(by[`app.${fn}_legacy(uuid)`].src.replace('app.is_company_descendant(p_company, g.company_id)','app.admin_scope_descendant_fast(p_company, g.company_id)'));
  // 'precomputed' installs each _fast source with the served path's name, in the transaction that sets the mode;
  // 'shadow' and 'legacy' put the off bodies back; a mode change rolled back leaves them as they were. The attributes,
  // owner and grants stay as checked above in every mode.
  const installed=async()=>Object.fromEntries((await owner.client<{sig:string;src:string;attrs:string}[]>`select p.oid::regprocedure::text as sig,p.prosrc as src,
    concat_ws('|',p.prosecdef,p.provolatile,p.procost,p.proparallel,p.prolang,p.proconfig::text,p.proowner,p.proacl::text,p.proisstrict,p.proleakproof) as attrs
   from pg_proc p where p.oid in ('app.is_admin_for(uuid)'::regprocedure,'app.can_admin_payroll_for(uuid)'::regprocedure,'app.has_role_for(text,uuid)'::regprocedure)`).map(r=>[r.sig,{src:r.src,attrs:r.attrs}]));
  const off=await installed();
  const served=Object.fromEntries(Object.entries(off).map(([sig,o])=>[sig,{...o,src:by[sig.replace('(','_fast(')].src.replace('app.admin_scope_descendant_fast(','app.admin_scope_descendant(')}]));
  const seen:Record<string,Awaited<ReturnType<typeof installed>>>={};
  try{for(const mode of ['precomputed','shadow','legacy'] as const){await setStep(mode);seen[mode]=await installed();}}finally{await setStep('legacy');}
  expect(seen).toEqual({precomputed:served,shadow:off,legacy:off});
  await expect(owner.client.begin(async tx=>{await tx`select app.payroll_read_access_set_mode(${STEP},'precomputed')`;throw new Error('rolled back');})).rejects.toThrow('rolled back');
  expect(await installed()).toEqual(off);
  // The invokers keep the previous form in every mode (an EXISTS sub-query: never inlined, one opaque call per row).
  for(const fn of ['is_admin_for','can_admin_payroll_for'])expect(by[`app.${fn}_legacy(uuid)`].src,fn).toContain('SELECT EXISTS (');
  const fast=by['app.admin_scope_descendant_fast(uuid,uuid)'].src;
  expect(fast.startsWith(HEAD)&&fast.endsWith(TAIL)).toBe(true);
  const block=fast.slice(HEAD.length,fast.length-TAIL.length);
  expect(by['app.admin_scope_descendant(uuid,uuid)'].src).toBe(`\nDECLARE k text;memo text;r bigint;hit integer;answer boolean;bucket text;t uuid;cur uuid;nxt uuid;seen uuid[];serve boolean;\nBEGIN\n${SERVES}${block}  END IF;\n END IF;\n${TAIL}`);
  // The generic comparison hands this step to its own, in one line right after BEGIN, and is otherwise 9170's.
  const generic=by['app.payroll_read_access_compare(text,uuid)'];
  const hand=" IF p_step='admin_scope_memo' THEN RETURN app.admin_scope_compare(p_tenant); END IF;\n";
  const at=generic.src.indexOf('\nBEGIN\n')+7;
  expect(generic.src.slice(at,at+hand.length)).toBe(hand);
  expect(md5(generic.src.slice(0,at)+generic.src.slice(at+hand.length))).toBe('27504dac65549dbd91c0e9e8aaeee514');
  // The invalidation triggers, enabled, with their timing, level and events (tgtype bits: 1 row, 2 before, 4 insert,
  // 8 delete, 16 update, 32 truncate).
  const triggers=await owner.client<{t:string;name:string;type:number;fn:string;when:boolean}[]>`select t.tgrelid::regclass::text as t,t.tgname as name,t.tgtype::int as type,t.tgfoid::regproc::text as fn,t.tgqual is not null as when
   from pg_trigger t where not t.tgisinternal and t.tgenabled in ('O','A') and t.tgname like 'admin\\_scope\\_%' order by 1,2`;
  const statement=(tbl:string)=>[{t:tbl,name:'admin_scope_tree_truncated',type:32,fn:'app.admin_scope_tree_truncated',when:false},
   {t:tbl,name:'admin_scope_tree_write_begin',type:2|4|8|16|32,fn:'app.admin_scope_tree_write_begin',when:false},
   {t:tbl,name:'admin_scope_tree_write_end',type:4|8|16|32,fn:'app.admin_scope_tree_write_end',when:false}];
  expect(triggers).toEqual([{t:'company',name:'admin_scope_company_tenant_moved',type:1|16,fn:'app.admin_scope_company_tenant_moved',when:true},...statement('company'),
   // 10010: the mapping's bump is a statement trigger per event (aa_admin_scope_mapping_epoch_*, pinned with the
   // other epoch statement triggers in test/access-admin-scope-epoch-statement.test.ts).
   ...statement('company_organisation_mapping'),
   {t:'company_organisation_run',name:'admin_scope_run_epoch_delete',type:1|8,fn:'app.admin_scope_run_epoch',when:true},
   {t:'company_organisation_run',name:'admin_scope_run_epoch_insert',type:1|4,fn:'app.admin_scope_run_epoch',when:true},
   {t:'company_organisation_run',name:'admin_scope_run_epoch_update',type:1|16,fn:'app.admin_scope_run_epoch',when:true},...statement('company_organisation_run'),
   {t:'payroll_read_access_control',name:'admin_scope_serving_mode',type:1|4|8|16,fn:'app.admin_scope_serving_mode',when:false},
   {t:'payroll_read_access_control',name:'admin_scope_serving_mode_truncated',type:32,fn:'app.admin_scope_serving_truncated',when:false},
   {t:'payroll_read_access_tenant',name:'admin_scope_serving_trust',type:1|4|8|16,fn:'app.admin_scope_serving_trust',when:false},
   {t:'payroll_read_access_tenant',name:'admin_scope_serving_trust_truncated',type:32,fn:'app.admin_scope_serving_truncated',when:false}]);
  // The serve decision's row: owner only (RLS forced, the 7460 owner policy, no grant to the application or PUBLIC),
  // keyed by tenant (removed with it), empty at install (the step is new).
  const[serving]=await owner.client<{rls:boolean;force:boolean;acl:string|null;cols:string;pk:string;fk:string;n:number}[]>`select c.relrowsecurity as rls,c.relforcerowsecurity as force,c.relacl::text as acl,
    (select string_agg(a.attname||' '||format_type(a.atttypid,a.atttypmod)||case when a.attnotnull then ' not null' else '' end,', ' order by a.attnum) from pg_attribute a where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped) as cols,
    (select pg_get_constraintdef(k.oid) from pg_constraint k where k.conrelid=c.oid and k.contype='p') as pk,
    (select pg_get_constraintdef(k.oid) from pg_constraint k where k.conrelid=c.oid and k.contype='f') as fk,
    (select count(*)::int from public.admin_scope_serving) as n
   from pg_class c where c.oid='public.admin_scope_serving'::regclass`;
  expect(serving).toEqual({rls:true,force:true,acl:SERVING_ACL.replaceAll('OWNER',o),cols:'tenant_id uuid not null, mode text not null, trusted boolean not null, last_compared_at timestamp with time zone',
   pk:'PRIMARY KEY (tenant_id)',fk:'FOREIGN KEY (tenant_id) REFERENCES tenant(id) ON DELETE CASCADE',n:0});
  for(const role of ['ai_hr_app','public'])for(const priv of ['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'])
   expect(await owner.client<{ok:boolean}[]>`select has_table_privilege(${role},'public.admin_scope_serving',${priv}) as ok`.then(r=>r[0].ok),`${role} ${priv}`).toBe(false);
  expect(await owner.client`select policyname::text,cmd::text,roles::text,qual,with_check from pg_policies where schemaname='public' and tablename='admin_scope_serving'`)
   .toEqual([{policyname:'admin_scope_serving_owner',cmd:'ALL',roles:'{public}',qual:OWNER_QUAL,with_check:OWNER_QUAL}]);
  expect((await owner.client<{o:string}[]>`select pg_get_userbyid(relowner) as o from pg_class where oid='public.admin_scope_serving'::regclass`)[0].o).toBe(o);
  // Its three trigger functions: definers with a pinned search_path, owner only, the reviewed bodies.
  for(const[sig,body]of Object.entries(SERVING_TRIGGERS)){
   expect(shape(by[sig]),sig).toEqual({secdef:true,vol:'v',cost:100,par:'u',lang:'plpgsql',config:sp,strict:false,leak:false,app:false,pub:false,owner:o});
   expect(md5(by[sig].src),sig).toBe(body);
  }
  // A caller's plan and estimates are the same in every mode: each function stays one opaque call per row
  // (app.can_admin_perfcomp_for, a SQL function calling them, inlines as before).
  const plan=async()=>(await withTenant(actors['subtree administrator (A1)'],tx=>tx.execute<{'QUERY PLAN':string}>(sql`explain (verbose) select c.id from company c
   where app.is_admin_for(c.id) or app.can_admin_payroll_for(c.id) or app.has_role_for('manager',c.id) or app.can_admin_perfcomp_for(c.id)`))).map(r=>r['QUERY PLAN']).join('\n');
  await stepTrust(true);
  const plans:string[]=[];
  try{for(const mode of ['legacy','shadow','precomputed'] as const){await setStep(mode);plans.push(await plan());}}finally{await setStep('legacy');await stepTrust(null);}
  expect(plans[0]).toMatch(/Filter: \(app\.is_admin_for\(c\.id\) OR app\.can_admin_payroll_for\(c\.id\) OR app\.has_role_for\('manager'::text, c\.id\) OR app\.is_admin_for\(c\.id\) OR app\.has_role_for\('performance_comp_partner'::text, c\.id\)\)/);
  expect(new Set(plans).size).toBe(1);
 },600_000);


 it('answers identically for every actor, function, role and company, after a company move and across a published restructure',async()=>{
  const seen=await expectEquivalent('fixture');
  // Not vacuous, against independent expectations (the functions read the claims, not the account state).
  const a1n=subtree(a1).length,betaN=subtree(beta).length,a2n=subtree(level1[1]).length;
  expect([a1n,betaN,a2n]).toEqual([8,7,8]);
  for(const label of ['group administrator','super administrator','claim wider than grant','login-blocked administrator','archived administrator','holder of both roles, claiming both'])
   expect(count(seen[label]),label).toBe(70);
  expect(count(seen['subtree administrator (A1)'])).toBe(a1n);
  expect(count(seen['claim narrower than grant'])).toBe(a1n);
  expect(count(seen['holder of both roles, claiming A1 hr only'])).toBe(a1n);
  expect(count(seen['leaf administrator'])).toBe(1);
  expect(count(seen['second-tree administrator (Beta)'])).toBe(betaN);
  expect(count(seen['two-company administrator'])).toBe(a2n+1);
  expect([count(seen['payroll partner (A1)']),count(seen['payroll partner (A1)'],'payroll')]).toEqual([0,a1n]);
  expect([count(seen['performance partner (Beta)']),count(seen['performance partner (Beta)'],'perfcomp')]).toEqual([0,betaN]);
  for(const none of ['employee','manager','company manager (A1)','agent principal'])expect(count(seen[none]),none).toBe(0);
  // The functions read the claims, so a session without a user answers for its claimed A1 subtree (walked: never served).
  expect(count(seen['session with no user'])).toBe(a1n);
  const mgr=seen['company manager (A1)'];
  expect(typeof mgr!=='string'&&[...mgr.roles.manager.slice(0,allB.length)].filter(c=>c==='1').length).toBe(a1n);
  // admin_company_ids is the tenant's administered companies, in order.
  const ids=(label:string)=>{const o=seen[label];return typeof o==='string'?o:o.ids;};
  expect(ids('subtree administrator (A1)')).toEqual(sorted(subtree(a1)));
  expect(ids('group administrator')).toEqual(allB);
  expect(ids('employee')).toEqual([]);
  // Company-scoped sessions answer false for the other tenant's company, no company and an unknown id.
  for(const label of ['subtree administrator (A1)','leaf administrator','two-company administrator','payroll partner (A1)']){
   const o=seen[label];
   expect(typeof o!=='string'&&o.admin.slice(allB.length)+o.payroll.slice(allB.length),label).toMatch(/^0{6}$/);
  }
  // The other tenant's administrator answers for its own company only.
  const foreign=seen['other tenant administrator'];
  expect(typeof foreign!=='string'&&foreign.admin).toMatch(/^0{70}100$/);

  // A committed move: the leaf under Beta.
  await owner.client`update company set parent_company_id=${beta}::uuid where id=${leaf}::uuid`;
  try{
   const moved=await expectEquivalent('leaf moved under Beta');
   expect(count(moved['subtree administrator (A1)'])).toBe(a1n-1);
   expect(count(moved['second-tree administrator (Beta)'])).toBe(betaN+1);
  }finally{await owner.client`update company set parent_company_id=${a1}::uuid where id=${leaf}::uuid`;}

  // A restructure published for tomorrow (A1 under Beta in the mapping) changes nothing today; effective today, it
  // moves A1's subtree. Each write bumps the tenant's epoch (the new run and mapping triggers).
  const r0=await revision();
  const[run]=await owner.client<{id:string}[]>`insert into company_organisation_run(tenant_id,kind,effective_on,state,company_ids,authority_company_ids,mapping,source_epoch,digest,requested_by,published_at)
   values(${b.tenantId}::uuid,'restructure',${day(1)}::date,'published',${`{${a1}}`}::uuid[],${`{${a1}}`}::uuid[],'{}'::jsonb,0,'fictional-restructure-9660',${b.adminUserId}::uuid,now()) returning id`;
  const r1=await revision();
  await owner.client`insert into company_organisation_mapping(run_id,tenant_id,company_id,parent_company_id) values(${run.id}::uuid,${b.tenantId}::uuid,${a1}::uuid,${beta}::uuid)`;
  const r2=await revision();
  expect([r1-r0,r2-r1]).toEqual([1,1]);
  try{
   const tomorrow=await expectEquivalent('restructure published, effective tomorrow');
   expect(count(tomorrow['second-tree administrator (Beta)'])).toBe(betaN);
   await owner.client`update company_organisation_run set effective_on=${day(0)}::date where id=${run.id}::uuid`;
   expect(await revision()).toBe(r2+1);
   const today=await expectEquivalent('restructure effective today');
   expect(count(today['second-tree administrator (Beta)'])).toBe(betaN+a1n);
   expect(count(today['subtree administrator (A1)'])).toBe(a1n);
  }finally{
   await owner.client`delete from company_organisation_mapping where run_id=${run.id}::uuid`;
   await owner.client`delete from company_organisation_run where id=${run.id}::uuid`;
  }
  expect(await revision()).toBe(r2+3);
 },900_000);


 it('sees every tree and grant write of the same transaction, keeps nothing across a rolled-back savepoint, and answers stale only when the epoch bump is suppressed (negative control)',async()=>{
  await stepTrust(true);await setStep('precomputed');
  const sub=actors['subtree administrator (A1)'];
  const a1Set=sorted(subtree(a1)),movedSet=sorted(subtree(a1).filter(id=>id!==leaf));
  try{
   // A company move in the same transaction: the next statement sees it, as the previous walk does.
   const move=await rolledBack(async tx=>{
    await claims(tx,sub);
    const first=await adminSets(tx);
    await tx`update company set parent_company_id=${beta}::uuid where id=${leaf}::uuid`;
    const next=await adminSets(tx);
    return{first,next};
   });
   expect(memoUsed(move.first.memo)).toBe(true);
   expect(move.first.app).toEqual(a1Set);expect(move.first.legacy).toEqual(a1Set);
   expect(move.next.app).toEqual(movedSet);expect(move.next.legacy).toEqual(movedSet);
   expect(keyOf(move.next.memo,leaf)).not.toBe(keyOf(move.first.memo,leaf));
   // Negative control: the same move with its epoch bump taken back, the memo keeps the stale tree.
   const unbump=(tx:Tx,n:number)=>tx`update company_organisation_source_epoch set revision=revision-${n} where tenant_id=${b.tenantId}::uuid`;
   const stale=await rolledBack(async tx=>{
    await claims(tx,sub);
    const first=await adminSets(tx);
    const r0=await revision(tx);
    await tx`update company set parent_company_id=${beta}::uuid where id=${leaf}::uuid`;
    await unbump(tx,(await revision(tx))-r0);
    return{first,next:await adminSets(tx)};
   });
   expect(stale.next.legacy).toEqual(movedSet);
   expect(stale.next.app).toEqual(a1Set);
   expect(stale.next.memo).toEqual(stale.first.memo);

   // A savepoint rolled back: the tree, the epoch and the memo setting all return to the savepoint's state.
   const saved=await rolledBack(async tx=>{
    await claims(tx,sub);
    const first=await adminSets(tx);
    const inside=await tx.savepoint(async sp=>{
     await sp`update company set parent_company_id=${beta}::uuid where id=${leaf}::uuid`;
     const r=await adminSets(sp as unknown as Tx);
     throw Object.assign(new RollBack(),{r});
    }).catch((e:{r?:Awaited<ReturnType<typeof adminSets>>})=>{if(!e.r)throw e;return e.r;});
    return{first,inside,after:await adminSets(tx)};
   });
   expect(saved.inside.app).toEqual(movedSet);
   expect(saved.after.app).toEqual(a1Set);expect(saved.after.legacy).toEqual(a1Set);
   expect(saved.after.memo).toEqual(saved.first.memo);

   // A grant given and claimed in the same transaction: the claims are in the key.
   const granted=await rolledBack(async tx=>{
    await claims(tx,sub);
    const first=await adminSets(tx);
    await tx`insert into role_assignment(tenant_id,app_user_id,role,company_id) values(${b.tenantId}::uuid,${sub.userId!}::uuid,'hr_admin',${level1[1]}::uuid)`;
    await claims(tx,{...sub,grants:[...sub.grants!,{role:'hr_admin',companyId:level1[1]}]});
    return{first,next:await adminSets(tx)};
   });
   expect(granted.next.app).toEqual(sorted([...a1Set,...subtree(level1[1])]));
   expect(granted.next.legacy).toEqual(granted.next.app);

   // The two writes a Business Unit decision makes (8230's decide_company_business_unit: its run to 'published', then
   // its mapping row; 8450 retired the page, so they are issued here as it issued them). Each bumps the epoch, so a
   // parent changed by them is seen by the next statement. With the two bumps taken back, the memo answers stale.
   const businessUnit=async(suppress:boolean)=>rolledBack(async tx=>{
    await claims(tx,sub);
    const batch=randomUUID();
    const[r]=await tx<{id:string}[]>`insert into company_organisation_run(tenant_id,kind,effective_on,state,company_ids,authority_company_ids,mapping,source_epoch,digest,requested_by,batch_id,company_id,request_reason)
     values(${b.tenantId}::uuid,'business_unit',${day(0)}::date,'prepared',${`{${leaf}}`}::uuid[],${`{${leaf}}`}::uuid[],${JSON.stringify({[leaf]:{companyId:leaf}})}::jsonb,0,'fictional-bu-9660',${b.adminUserId}::uuid,${batch}::uuid,${leaf}::uuid,'Fictional Business Unit change') returning id`;
    const prepared=await revision(tx);
    const first=await adminSets(tx);
    await tx`update company_organisation_run set state='published',checked_by=${approverId}::uuid,checked_at=now(),published_at=now(),reason='Fictional check',
     mapping=${JSON.stringify({[leaf]:{companyId:leaf,parentCompanyId:beta}})}::jsonb where id=${r.id}::uuid`;
    const published=await revision(tx);
    await tx`insert into company_organisation_mapping(run_id,tenant_id,company_id,business_unit_id,parent_company_id,business_group_id,before_business_unit_id)
     values(${r.id}::uuid,${b.tenantId}::uuid,${leaf}::uuid,null,${beta}::uuid,null,null)`;
    const mapped=await revision(tx);
    if(suppress)await unbump(tx,mapped-prepared);
    return{first,next:await adminSets(tx),bumps:[published-prepared,mapped-published]};
   });
   const bu=await businessUnit(false);
   expect(bu.bumps).toEqual([1,1]);
   expect(bu.first.app).toEqual(a1Set);
   expect(bu.next.legacy).toEqual(movedSet);expect(bu.next.app).toEqual(movedSet);
   const buStale=await businessUnit(true);
   expect(buStale.bumps).toEqual([1,1]);
   expect(buStale.next.legacy).toEqual(movedSet);expect(buStale.next.app).toEqual(a1Set);

   // Inside the writing statement the memo does not serve (the epoch moves only when its row triggers run): the
   // statement-level depth is 1, nothing is memoised, and the answer is the walk's. After it, the depth is 0 again.
   const during=await rolledBack(async tx=>{
    await claims(tx,sub);
    await tx.unsafe(`select ${CLEAR_MEMO_SQL}`);
    const[r]=await tx.unsafe(`update company set parent_company_id=$1::uuid where id=$2::uuid
     returning current_setting('app.admin_scope_tree_writes') as depth,app.is_admin_for($2::uuid) as admin,array_to_string(${MEMO_SQL},'') as memo`,[beta,leaf]) as {depth:string;admin:boolean;memo:string}[];
    const[after]=await tx<{depth:string}[]>`select current_setting('app.admin_scope_tree_writes') as depth`;
    return{...r,after:after.depth,legacy:(await tx<{v:boolean}[]>`select app.is_admin_for_legacy(${leaf}::uuid) as v`)[0].v};
   });
   expect(during).toMatchObject({depth:'1',memo:'',after:'0'});
   expect(during.admin).toBe(true);
  }finally{await setStep('legacy');await stepTrust(null);}
 },600_000);


 it('sees a company move committed by another connection from the next statement (READ COMMITTED), and not under REPEATABLE READ, as the walk does',async()=>{
  await stepTrust(true);await setStep('precomputed');
  const sub=actors['subtree administrator (A1)'];
  const a1Set=sorted(subtree(a1)),movedSet=sorted(subtree(a1).filter(id=>id!==leaf));
  try{
   for(const isolation of ['read committed','repeatable read'] as const){
    const seen=await rolledBack(async tx=>{
     await tx.unsafe(`set transaction isolation level ${isolation}`);
     await claims(tx,sub);
     const first=await adminSets(tx);
     // Connection 2 moves the leaf and commits while connection 1's transaction is open.
     await second`update company set parent_company_id=${beta}::uuid where id=${leaf}::uuid`;
     try{return{first,next:await adminSets(tx)};}
     finally{await second`update company set parent_company_id=${a1}::uuid where id=${leaf}::uuid`;}
    });
    expect(seen.first.app,isolation).toEqual(a1Set);
    const expected=isolation==='read committed'?movedSet:a1Set;
    expect(seen.next.legacy,isolation).toEqual(expected);
    expect(seen.next.app,isolation).toEqual(expected);
    expect(memoUsed(seen.next.memo),isolation).toBe(true);
   }
  }finally{await setStep('legacy');await stepTrust(null);}
 },600_000);


 it('moves the epoch of the tenant a company leaves as well as the one it joins, and TRUNCATE moves every tenant\'s, creating missing rows',async()=>{
  const rev=async(tx:Tx,tenant:string)=>{
   const[r]=await tx<{r:string|null}[]>`select (select revision::text from company_organisation_source_epoch where tenant_id=${tenant}::uuid) as r`;
   return r.r===null?null:Number(r.r);
  };
  // A fictional company with nothing referring to it, moved to the other tenant (owner only).
  const moved=await rolledBack(async tx=>{
   const[c]=await tx<{id:string}[]>`insert into company(tenant_id,legal_name,parent_company_id) values(${b.tenantId}::uuid,'Fictional Tenant Move 9660 Sdn Bhd',${a1}::uuid) returning id::text as id`;
   const before={b:await rev(tx,b.tenantId),other:await rev(tx,other.tenantId)};
   await tx`update company set tenant_id=${other.tenantId}::uuid,parent_company_id=null where id=${c.id}::uuid`;
   return{before,after:{b:await rev(tx,b.tenantId),other:await rev(tx,other.tenantId)}};
  });
  expect(moved.after.b).toBe(moved.before.b!+1);
  expect(moved.after.other).toBe((moved.before.other??0)+1);
  // TRUNCATE: every tenant's revision moves, and a tenant without a row gets one.
  const truncated=await rolledBack(async tx=>{
   await tx`delete from company_organisation_source_epoch where tenant_id=${other.tenantId}::uuid`;
   const before=await rev(tx,b.tenantId);
   await tx`truncate company_organisation_mapping`;
   const[n]=await tx<{tenants:number;rows:number}[]>`select (select count(*)::int from tenant) as tenants,(select count(*)::int from company_organisation_source_epoch) as rows`;
   return{before,after:await rev(tx,b.tenantId),other:await rev(tx,other.tenantId),...n};
  });
  expect(truncated.after).toBe(truncated.before!+1);
  expect(truncated.other).toBe(1);
  expect(truncated.rows).toBe(truncated.tenants);
 },600_000);


 it('serves only when the step is precomputed, the tenant compared clean in the last two days, a user is present and no tree write is running',async()=>{
  const leafAdmin=actors['leaf administrator'];
  /** Whether a call builds the memo (the served path) in a fresh transaction, with optional extra settings. */
  const served=async(extra:Record<string,string>={},ctx:SessionContext=leafAdmin)=>rolledBack(async tx=>{
   await claims(tx,ctx);
   for(const[k,v]of Object.entries(extra))await tx`select set_config(${k},${v},true)`;
   await tx`set local role ai_hr_app`;
   const[r]=await tx<{v:boolean}[]>`select app.is_admin_for(${root}::uuid) as v`;
   expect(r.v).toBe(false);
   return memoUsed(await readMemo(tx));
  });
  await stepTrust(true);
  const cases:[string,()=>Promise<unknown>,Record<string,string>,boolean][]=[
   ['step legacy',()=>setStep('legacy'),{},false],
   ['step shadow',()=>setStep('shadow'),{},false],
   ['step precomputed',()=>setStep('precomputed'),{},true],
   ['step untrusted for the tenant',()=>stepTrust(false),{},false],
   ['step trusted again',()=>stepTrust(true),{},true],
   ['last compared three days ago',()=>stepTrust(true,3),{},false],
   ['tenant never compared',()=>stepTrust(null),{},false],
   ['another tenant untrusted only',async()=>{await stepTrust(true);await stepTrust(false,0,other.tenantId);},{},true],
   ['no user in the session',async()=>{},{'app.user_id':''},false],
   ['a tree write running (depth 1)',async()=>{},{'app.admin_scope_tree_writes':'1'},false],
   ['a depth the session wrote that is not a number',async()=>{},{'app.admin_scope_tree_writes':'x'},false],
   ['depth 0',async()=>{},{'app.admin_scope_tree_writes':'0'},true],
  ];
  const seen:Record<string,boolean>={};
  try{for(const[label,apply,extra]of cases){await apply();seen[label]=await served(extra);}}
  finally{await owner.client`delete from payroll_read_access_tenant where step=${STEP}`;await setStep('legacy');}
  expect(seen).toEqual(Object.fromEntries(cases.map(([l,,,v])=>[l,v])));
 },600_000);


 it('follows the serving row from the next statement: a rollback or a withdrawn trust committed by another connection reaches a running PL/pgSQL job, and a change in the same DO block reaches its next call',async()=>{
  const leafAdmin=actors['leaf administrator'];
  /** One statement's served check, written into a PL/pgSQL job: empty the memo, call once, '1' when the call built it. */
  const probe=`PERFORM ${CLEAR_MEMO_SQL};PERFORM app.is_admin_for('${root}'::uuid);
   seen:=seen||CASE WHEN (${MEMO_SQL})<>array_fill(''::text,ARRAY[256]) THEN '1' ELSE '0' END;`;
  const key=Math.floor(Math.random()*2**40);
  /** A job as the application role, in one top-level statement (a DO block): it calls once (served), waits on an
   * advisory lock the test holds, and calls again. The test commits a change from another connection while it waits. */
  const job=async(change:()=>Promise<unknown>)=>{
   const holder=postgres(process.env.TEST_MIGRATION_DATABASE_URL!,{max:1,onnotice:()=>{}});
   try{
    await holder`select pg_advisory_lock(${key})`;
    const running=second.begin(async tx=>{
     await claims(tx,leafAdmin);await tx`set local role ai_hr_app`;
     await tx.unsafe(`DO $job$ DECLARE seen text:=''; BEGIN ${probe} PERFORM pg_advisory_xact_lock(${key}); ${probe} PERFORM set_config('aihr.job',seen,true); END $job$`);
     return(await tx<{v:string}[]>`select current_setting('aihr.job') as v`)[0].v;
    });
    // The job waits on the lock once its first call is done (pg_locks: not granted).
    for(let i=0;;i++){
     const[w]=await owner.client<{n:number}[]>`select count(*)::int as n from pg_locks where locktype='advisory' and not granted and ((classid::bigint<<32)|objid::bigint)=${key}`;
     if(w.n>0)break;
     if(i>400)throw new Error('the job never reached the lock');
     await new Promise(r=>setTimeout(r,25));
    }
    await change();
    await holder`select pg_advisory_unlock(${key})`;
    return await bounded('the job',running);
   }finally{await holder.end();}
  };
  try{
   await stepTrust(true);await setStep('precomputed');
   expect(await job(()=>setStep('legacy')),'rollback to legacy committed mid-job').toBe('10');
   await setStep('precomputed');
   expect(await job(()=>stepTrust(false)),'trust withdrawn mid-job').toBe('10');
   await stepTrust(true);
   expect(await job(()=>stepTrust(true,3)),'comparison aged past two days mid-job').toBe('10');
   await stepTrust(true);
   expect(await job(async()=>{}),'control: nothing changed mid-job').toBe('11');
   // In one DO block (the owner: set_mode is owner only): each change reaches the next call.
   const inBlock=await rolledBack(async tx=>{
    await claims(tx,leafAdmin);
    const step=(m:string)=>`PERFORM app.payroll_read_access_set_mode('${STEP}','${m}');`;
    const trust=(set:string)=>`UPDATE public.payroll_read_access_tenant SET ${set} WHERE tenant_id='${b.tenantId}'::uuid AND step='${STEP}';`;
    await tx.unsafe(`DO $blk$ DECLARE seen text:=''; BEGIN ${step('legacy')}${probe}${step('precomputed')}${probe}${step('shadow')}${probe}${step('precomputed')}${probe}
     ${trust('trusted=false')}${probe}${trust('trusted=true')}${probe}${trust("last_compared_at=now()-interval '3 days'")}${probe}${trust('last_compared_at=now()')}${probe}
     DELETE FROM public.payroll_read_access_tenant WHERE tenant_id='${b.tenantId}'::uuid AND step='${STEP}';${probe}
     PERFORM set_config('aihr.job',seen,true); END $blk$`);
    return(await tx<{v:string}[]>`select current_setting('aihr.job') as v`)[0].v;
   });
   expect(inBlock).toBe('010101010');
  }finally{await owner.client`delete from payroll_read_access_tenant where step=${STEP}`;await setStep('legacy');}
 },600_000);


 it('keeps the serving row in step with every writer of the step\'s mode and trust, including TRUNCATE, and copies a racing mode change\'s result (the copy without its lock answers stale: negative control)',async()=>{
  type Row={t:string;mode:string;trusted:boolean;at:string|null};
  const copies=async(c:Tx|postgres.Sql=owner.client)=>c<Row[]>`select tenant_id::text as t,mode,trusted,last_compared_at::text as at from admin_scope_serving order by 1`;
  const expected=async(c:Tx|postgres.Sql=owner.client)=>c<Row[]>`select x.tenant_id::text as t,c.mode,x.trusted,x.last_compared_at::text as at
   from payroll_read_access_tenant x join payroll_read_access_control c on c.step=x.step where x.step=${STEP} order by 1`;
  const inStep=async(label:string,c:Tx|postgres.Sql=owner.client)=>{const want=await expected(c);expect([...await copies(c)],label).toEqual([...want]);return want.length;};
  try{
   const writers:[string,()=>Promise<unknown>,number][]=[
    ['a tenant compared (insert)',()=>stepTrust(true),1],
    ['the step precomputed (set_mode)',()=>setStep('precomputed'),1],
    ['trust withdrawn',()=>stepTrust(false),1],
    ['trust restored, compared three days ago',()=>stepTrust(true,3),1],
    ['another tenant compared',()=>stepTrust(true,0,other.tenantId),2],
    ['the step shadow (set_mode)',()=>setStep('shadow'),2],
    ['the mode written directly',()=>owner.client`update payroll_read_access_control set mode='precomputed' where step=${STEP}`,2],
    ['another step\'s mode written',()=>owner.client`update payroll_read_access_control set mode=mode where step<>${STEP}`,2],
    ['another step\'s trust written',async()=>{await owner.client`insert into payroll_read_access_tenant(tenant_id,step,trusted) values(${b.tenantId}::uuid,'p2_admin_companies',false) on conflict(tenant_id,step) do update set trusted=false`;
     await owner.client`delete from payroll_read_access_tenant where tenant_id=${b.tenantId}::uuid and step='p2_admin_companies'`;},2],
    ['the comparison (another tenant)',()=>owner.client`select app.payroll_read_access_compare(${STEP},${other.tenantId}::uuid)`,2],
    ['a tenant\'s row moved to another step',()=>owner.client`update payroll_read_access_tenant set step='p2_admin_companies' where tenant_id=${other.tenantId}::uuid and step=${STEP}`,1],
    ['and back',()=>owner.client`update payroll_read_access_tenant set step=${STEP} where tenant_id=${other.tenantId}::uuid and step='p2_admin_companies'`,2],
    ['a tenant\'s row moved to another tenant',async()=>{await owner.client`delete from payroll_read_access_tenant where tenant_id=${other.tenantId}::uuid and step=${STEP}`;
     await owner.client`update payroll_read_access_tenant set tenant_id=${other.tenantId}::uuid where tenant_id=${b.tenantId}::uuid and step=${STEP}`;},1],
    ['a tenant\'s row deleted',()=>owner.client`delete from payroll_read_access_tenant where step=${STEP}`,0],
    ['the step legacy with no rows',()=>setStep('legacy'),0],
    ['compared again under legacy',async()=>{await stepTrust(true);await stepTrust(true,0,other.tenantId);},2],
   ];
   for(const[label,write,n]of writers){await write();expect(await inStep(label),label).toBe(n);}
   // TRUNCATE (rolled back): of the trust table every copy goes; of the control table (CASCADE) too.
   await setStep('precomputed');
   for(const stmt of ['truncate payroll_read_access_tenant','truncate payroll_read_access_control cascade'])
    expect(await rolledBack(async tx=>{expect(await inStep(`before ${stmt}`,tx)).toBe(2);await tx.unsafe(stmt);return{n:await inStep(stmt,tx),left:(await copies(tx)).length};}),stmt).toEqual({n:0,left:0});
   expect(await inStep('after the rolled-back truncates')).toBe(2);

   // Outside READ COMMITTED the mode and TRUNCATE triggers refuse (an older snapshot would miss a newer tenant's copy);
   // another step's mode is unaffected.
   const isolated=async(iso:string,stmt:string)=>settle(()=>owner.client.begin(`isolation level ${iso}`,async tx=>{await tx.unsafe(stmt);throw new RollBack();})
    .catch((e:unknown)=>{if(e instanceof RollBack)return 'ok';throw e;}));
   for(const iso of ['repeatable read','serializable']){
    for(const stmt of [`select app.payroll_read_access_set_mode('${STEP}','legacy')`,`update payroll_read_access_control set mode='legacy' where step='${STEP}'`,
     'truncate payroll_read_access_tenant','truncate payroll_read_access_control cascade'])expect(await isolated(iso,stmt),`${iso}: ${stmt}`).toBe('error 25001');
    expect(await isolated(iso,`update payroll_read_access_control set mode=mode where step<>'${STEP}'`),`${iso}: another step`).toBe('ok');
   }
   expect(await inStep('after the refused writes')).toBe(2);
   // A tenant deleted: its trust row and its copy both go by ON DELETE CASCADE (row triggers fire on cascaded deletes);
   // deleting a whole tenant here would run other modules' triggers, so the keys are pinned instead.
   expect(await owner.client<{d:string}[]>`select conrelid::regclass::text||': '||pg_get_constraintdef(oid) as d from pg_constraint
    where contype='f' and confrelid='public.tenant'::regclass and conrelid in ('public.admin_scope_serving'::regclass,'public.payroll_read_access_tenant'::regclass) order by 1`.then(r=>r.map(x=>x.d)))
    .toEqual(['admin_scope_serving: FOREIGN KEY (tenant_id) REFERENCES tenant(id) ON DELETE CASCADE','payroll_read_access_tenant: FOREIGN KEY (tenant_id) REFERENCES tenant(id) ON DELETE CASCADE']);
   // The reason the revision is not copied: a company-tree write holding the tenant's epoch row (uncommitted) does not
   // hold off a rollback to legacy, which stops serving at once.
   {
    const leafAdmin=actors['leaf administrator'];
    const served=async()=>rolledBack(async tx=>{await claims(tx,leafAdmin);await tx`set local role ai_hr_app`;await tx`select app.is_admin_for(${root}::uuid)`;return memoUsed(await readMemo(tx));});
    await stepTrust(true);
    const writer=postgres(process.env.TEST_MIGRATION_DATABASE_URL!,{max:1,onnotice:()=>{}});
    let release:(()=>void)|undefined;
    try{
     const gate=new Promise<void>(r=>{release=r;});
     let begun!:()=>void;const started=new Promise<void>(r=>{begun=r;});
     const writing=writer.begin(async tx=>{await tx`update company set parent_company_id=parent_company_id where id=${leaf}::uuid`;begun();await gate;throw new RollBack();}).catch((e:unknown)=>{if(!(e instanceof RollBack))throw e;});
     await bounded('the company write starting',Promise.race([started,writing.then(()=>{throw new Error('the company write ended before holding the epoch row');})]));
     expect(await settle(()=>second`select 1 from company_organisation_source_epoch where tenant_id=${b.tenantId}::uuid for update nowait`),'the epoch row is held').toBe('error 55P03');
     expect(await served(),'served while the write is open').toBe(true);
     const t0=Date.now();
     await bounded('set_mode while the epoch row is held',setStep('legacy'));
     expect(Date.now()-t0,'the rollback did not wait for the write').toBeLessThan(2000);
     expect(await served(),'not served after the rollback, the write still open').toBe(false);
     release!();await bounded('the company write',writing);
    }finally{release?.();await writer.end({timeout:5});}
    await setStep('precomputed');await stepTrust(true,0,other.tenantId);
    expect(await inStep('after the held epoch')).toBe(2);
   }

   // A trust write racing a rollback to legacy: set_mode holds the control row from its start; the copy waits for it and
   // takes 'legacy'. Without that lock (negative control) the copy keeps the mode it read before the commit.
   // An insert also waits on its foreign-key check (FOR KEY SHARE on the control row); an update of the trust does not,
   // so it is the case the trigger's own lock decides.
   const race=async(kind:'insert'|'update')=>{
    await owner.client`delete from payroll_read_access_tenant where tenant_id=${other.tenantId}::uuid and step=${STEP}`;
    await setStep('precomputed');
    if(kind==='update')await stepTrust(false,0,other.tenantId);
    const holder=postgres(process.env.TEST_MIGRATION_DATABASE_URL!,{max:1,onnotice:()=>{}});
    let release:(()=>void)|undefined;
    try{
     const gate=new Promise<void>(r=>{release=r;});
     let begun!:()=>void;const started=new Promise<void>(r=>{begun=r;});
     const switching=holder.begin(async tx=>{await tx`select app.payroll_read_access_set_mode(${STEP},'legacy')`;begun();await gate;});
     await bounded('set_mode starting',Promise.race([started,switching.then(()=>{throw new Error('set_mode ended before holding the control row');})]));
     const[{pid}]=await second<{pid:number}[]>`select pg_backend_pid() as pid`;
     let done=false;
     const writing=(kind==='insert'?second`insert into payroll_read_access_tenant(tenant_id,step,trusted,last_compared_at) values(${other.tenantId}::uuid,${STEP},true,now())`
      :second`update payroll_read_access_tenant set trusted=true where tenant_id=${other.tenantId}::uuid and step=${STEP}`).execute().then(()=>{done=true;});
     for(let i=0;!done;i++){
      const[w]=await owner.client<{n:number}[]>`select count(*)::int as n from pg_locks where pid=${pid} and not granted`;
      if(w.n>0)break;
      if(i>200)break;
      await new Promise(r=>setTimeout(r,25));
     }
     const waited=!done;
     release!();await bounded('set_mode in the race',switching);await bounded('the trust write in the race',writing);
     const[c]=await owner.client<{mode:string}[]>`select mode from admin_scope_serving where tenant_id=${other.tenantId}::uuid`;
     return{waited,mode:c.mode};
    }finally{release?.();await holder.end({timeout:5});}
   };
   for(const kind of ['insert','update'] as const){expect(await race(kind),kind).toEqual({waited:true,mode:'legacy'});expect(await inStep(`after the ${kind} race`)).toBe(2);}
   const[{def}]=await owner.client<{def:string}[]>`select pg_get_functiondef('app.admin_scope_serving_trust()'::regprocedure) as def`;
   const unlocked=def.replace(" WHERE c.step='admin_scope_memo' FOR SHARE;"," WHERE c.step='admin_scope_memo';");
   expect(unlocked).not.toBe(def);
   await owner.client.unsafe(unlocked).simple();
   try{expect(await race('update')).toEqual({waited:true,mode:'precomputed'});}
   finally{await owner.client.unsafe(def).simple();}
   const stale=await expected();
   expect(stale.find(r=>r.t===other.tenantId)?.mode).toBe('legacy');
  }finally{await owner.client`delete from payroll_read_access_tenant where step=${STEP}`;await setStep('legacy');}
  expect((await copies()).length).toBe(0);
 },600_000);


 it('ignores a memo written under another key, answers malformed and unusual claims as before, keeps only the answers asked for, and stops growing at its cap',async()=>{
  await stepTrust(true);await stepTrust(true,0,other.tenantId);await setStep('precomputed');
  const sub=actors['subtree administrator (A1)'];
  try{
   // A memo the session wrote itself, with another key, claiming the root lies under the leaf: replaced, never read.
   const part=`app.admin_scope_memo_${root.slice(0,2)}`;
   const forged=await rolledBack(async tx=>{
    await claims(tx,actors['leaf administrator']);
    await tx`select set_config(${part},${`${'0'.repeat(32)};${root}>${leaf}=1;`},true)`;
    await tx`set local role ai_hr_app`;
    const[r]=await tx<{v:boolean;memo:string}[]>`select app.is_admin_for(${root}::uuid) as v,current_setting(${part}) as memo`;
    return r;
   });
   expect(forged.v).toBe(false);
   expect(forged.memo).toMatch(new RegExp(`^[0-9a-f]{32};${root}>${leaf}=0;$`));
   // A memo built under other claims, another user or another tenant is not reused: each answer is the walk's.
   const switched=await rolledBack(async tx=>{
    const out:Record<string,{app:string[];legacy:string[];key:string}>={};
    for(const[label,ctx]of [['A1',sub],['leaf',actors['leaf administrator']],['A1 again',sub],['A1 claims, another user',{...sub,userId:actors['leaf administrator'].userId}],
     ['A1 claims, other tenant',{...sub,tenantId:other.tenantId}]] as [string,SessionContext][]){
     await claims(tx,ctx);
     const r=await adminSets(tx);
     // The root's part: every one of these sessions walks for the root (none claims it), so it holds the current key.
     out[label]={app:r.app,legacy:r.legacy,key:keyOf(r.memo,root)};
    }
    return out;
   });
   for(const[label,r]of Object.entries(switched))expect(r.app,label).toEqual(r.legacy);
   expect(switched['A1'].app).toEqual(sorted(subtree(a1)));
   expect(new Set(Object.values(switched).map(r=>r.key)).size).toBe(4);
   expect(switched['A1 again'].key).toBe(switched['A1'].key);
   // In another tenant only the claimed company itself still matches (a grant equal to the company never consults the
   // tree or the tenant, before and after), and none of its subtree.
   expect(switched['A1 claims, other tenant'].app).toEqual([a1]);
   // Unusual claims: an upper-case company id, delimiter characters in a role, an empty company id (group-wide), a
   // grant without a role, and claims that are not valid JSON (both raise the same error).
   const unusual:[string,string][]=[
    ['upper-case company',JSON.stringify([{role:'hr_admin',companyId:a1.toUpperCase()}])],
    ['delimiters in the role',JSON.stringify([{role:`hr_admin;@${a1};${a1}>${root};`,companyId:a1},{role:'hr_admin',companyId:leaf}])],
    ['empty company',JSON.stringify([{role:'hr_admin',companyId:''}])],
    ['no role',JSON.stringify([{companyId:a1}])],
    ['not JSON','[{"role":"hr_admin","companyId":'],
    ['an object, not an array',JSON.stringify({role:'hr_admin',companyId:a1})],
   ];
   for(const[label,grants]of unusual){
    const r=await rolledBack(async tx=>{
     await claims(tx,sub);
     await tx`select set_config('app.grants',${grants},true)`;
     const run=async(fn:string)=>{try{
      const rows=await tx.unsafe(`select coalesce(array_agg(c.id::text order by c.id),'{}') as ids from unnest($1::uuid[]) c(id) where ${fn}(c.id)`,[allB as never]);
      return(rows[0] as unknown as {ids:string[]}).ids;
     }catch(e){return `error ${(e as {code?:string}).code}`;}};
     await tx`savepoint a`;const installed=await run('app.is_admin_for');await tx`rollback to savepoint a`;
     const previous=await run('app.is_admin_for_legacy');await tx`rollback to savepoint a`;
     return{installed,previous};
    });
    expect(r.installed,label).toEqual(r.previous);
    if(label==='upper-case company')expect(r.installed).toEqual(sorted(subtree(a1)));
    if(label==='delimiters in the role')expect(r.installed).toEqual([leaf]);
    if(label==='not JSON')expect(r.installed).toBe('error 22P02');
   }
   // What the memo holds: the walk's own answer for pairs the session asked about (a company of the call, under a
   // claimed grant company), each in the part of its company, under the current key; nothing else.
   const held=async(ctx:SessionContext)=>rolledBack(async tx=>{
    await claims(tx,ctx);
    const r=await adminSets(tx);
    const kept=tokens(r.memo).map(t=>{const[pair,bit]=t.split('=');const[c,g]=pair.split('>');return{c,g,bit};});
    const walk=kept.length===0?[]:await tx<{v:boolean}[]>`select app.is_company_descendant(x.c,x.g) as v
     from unnest(${kept.map(k=>k.c)}::uuid[],${kept.map(k=>k.g)}::uuid[]) with ordinality x(c,g,n) order by x.n`;
    const parts=r.memo.map((m,i)=>({m,i})).filter(x=>x.m!=='');
    return{kept,walk:walk.map(w=>w.v),parts,keys:new Set(parts.map(x=>x.m.slice(0,32))).size};
   });
   const two=await held(actors['two-company administrator']);
   expect(two.kept.length).toBeGreaterThanOrEqual(allB.length-2);
   expect(new Set(two.kept.map(k=>k.g))).toEqual(new Set([level1[1],betaChild]));
   for(const k of two.kept)expect(allB).toContain(k.c);
   expect(two.kept.map(k=>k.bit==='1')).toEqual(two.walk);
   expect(two.kept.filter(k=>k.bit==='1').map(k=>k.c).sort()).toEqual(sorted(subtree(level1[1]).filter(id=>id!==level1[1])));
   for(const p of two.parts)expect(p.m.split(';').slice(1,-1).every(t=>parseInt(t.slice(0,2),16)===p.i)).toBe(true);
   expect(two.keys).toBe(1);
   // The other tenant's administrator asking about this tenant's companies: kept, and every answer is no.
   const foreign=await held(actors['other tenant administrator']);
   expect(foreign.kept.length).toBeGreaterThan(0);
   expect(new Set(foreign.kept.map(k=>k.g))).toEqual(new Set([other.companyId]));
   expect(foreign.kept.every(k=>k.bit==='0')).toBe(true);
   expect(foreign.walk.every(v=>v===false)).toBe(true);
   // The cap: a session asking about every pair of the tenant's 70 companies (4,900, about 370 KB of answers) keeps
   // each part under 512 bytes plus one answer, and every answer is still the walk's.
   const capped=await rolledBack(async tx=>{
    await claims(tx,{...sub,grants:allB.map(companyId=>({role:'hr_admin',companyId}))});
    await tx`set local role ai_hr_app`;
    const[d]=await tx<{n:number;d:number}[]>`select count(*)::int as n,count(*) filter (where app.admin_scope_descendant(x.id,y.id) is distinct from app.is_company_descendant(x.id,y.id))::int as d
     from unnest(${allB}::uuid[]) x(id) cross join unnest(${allB}::uuid[]) y(id)`;
    const again=await tx<{d:number}[]>`select count(*) filter (where app.admin_scope_descendant(x.id,y.id) is distinct from app.is_company_descendant(x.id,y.id))::int as d
     from unnest(${allB}::uuid[]) x(id) cross join unnest(${allB}::uuid[]) y(id)`;
    return{...d,again:again[0].d,lengths:(await readMemo(tx)).map(m=>m.length)};
   });
   expect(capped).toMatchObject({n:allB.length*allB.length,d:0,again:0});
   expect(Math.max(...capped.lengths)).toBeLessThanOrEqual(512+76);
   expect(capped.lengths.filter(l=>l>512).length).toBeGreaterThan(0);
   // The application role reaches the served path only through the five functions and app.admin_scope_descendant,
   // which answers exactly app.is_company_descendant's question for any pair.
   const pairs=await rolledBack(async tx=>{
    await claims(tx,sub);
    await tx`set local role ai_hr_app`;
    return tx<{n:number;d:number}[]>`select count(*)::int as n,count(*) filter (where app.admin_scope_descendant(x.id,y.id) is distinct from app.is_company_descendant(x.id,y.id))::int as d
     from unnest(${pgArray(targets)}::uuid[]) x(id) cross join unnest(${pgArray([a1,leaf,beta,root,other.companyId,null])}::uuid[]) y(id)`;
   });
   expect(pairs[0]).toEqual({n:targets.length*6,d:0});
   for(const fn of ['app.is_admin_for_fast(uuid)','app.admin_scope_descendant_fast(uuid,uuid)','app.is_admin_for_legacy(uuid)','app.admin_scope_compare(uuid)']){
    const[r]=await owner.client<{x:boolean}[]>`select has_function_privilege('ai_hr_app',${fn},'execute') as x`;
    expect(r.x,fn).toBe(false);
   }
  }finally{await setStep('legacy');await stepTrust(null);}
 },600_000);


 it('compares every company-scoped holder under each sign-in shape; a wrong fast side is found, distrusts the tenant, and the re-trust waits for the fix',async()=>{
  // Independent expectation: users holding a company-scoped assignment, plus the first 20 others; each under all of
  // their assignments, and each assignment alone when they have more than one; then the whole tree.
  const people=await owner.client<{id:string;scoped:boolean;grants:{role:string;company:string|null}[]}[]>`select u.id::text as id,
    exists(select 1 from role_assignment r where r.app_user_id=u.id and r.company_id is not null) as scoped,
    coalesce((select json_agg(json_build_object('role',r.role,'company',r.company_id)) from role_assignment r where r.app_user_id=u.id),'[]') as grants
   from app_user u where u.tenant_id=${b.tenantId}::uuid order by u.id`;
  const holders=people.filter(p=>p.scoped),others=people.filter(p=>!p.scoped).slice(0,20);
  const compared=[...holders,...others];
  const T=targets.length,R=roles.length;
  const per=(gs:{company:string|null}[])=>3*T+R*T+new Set(gs.filter(g=>g.company).map(g=>g.company)).size*T+1;
  let claimSets=0,evaluations=0;
  for(const p of compared){
   claimSets++;evaluations+=per(p.grants);
   if(p.grants.length>1)for(const g of p.grants){claimSets++;evaluations+=per([g]);}
  }
  claimSets++;evaluations+=allB.length*T;
  expect(holders.length).toBeGreaterThanOrEqual(8);
  expect(compared.some(p=>p.grants.length>1)).toBe(true);
  const clean=await compare();
  expect(clean).toEqual({step:STEP,users:compared.length,claimSets,evaluations,valuesDiffer:0,raisesDiffer:0,trusted:true});
  const[fastDef]=await owner.client<{def:string}[]>`select pg_get_functiondef('app.is_admin_for_fast(uuid)'::regprocedure) as def`;
  await setStep('shadow');
  try{
   // The nightly check reaches this step's comparison through the generic one once it is out of 'legacy'.
   const lines:string[]=[];
   const run=await payrollReadAccessCheck(owner.db,l=>lines.push(l));
   expect(run).toMatchObject({stepsCompared:1,comparisonsFailed:0,comparisonsDiffering:0,untrusted:0});
   expect(payrollReadAccessExitCode(run)).toBe(0);
   // A wrong fast side (every company administered): the comparison counts it and distrusts the tenant.
   const wrong=fastDef.def.replace(/\n  SELECT EXISTS \(/,'\n  SELECT p_company IS NOT NULL OR EXISTS (');
   expect(wrong).not.toBe(fastDef.def);
   await owner.client.unsafe(wrong);
   const nightly=await payrollReadAccessCheck(owner.db,l=>lines.push(l));
   expect(nightly).toMatchObject({comparisonsDiffering:1,untrusted:1});
   expect(payrollReadAccessExitCode(nightly)).toBe(3);
   expect(lines.join('\n')).toMatch(/DIFFERENCE step=admin_scope_memo tenant=[0-9a-f-]+ users=\d+ values=[1-9]\d* raises=0/);
   const[t]=await owner.client<{trusted:boolean;n:number}[]>`select trusted,last_difference_count::int as n from payroll_read_access_tenant where tenant_id=${b.tenantId}::uuid and step=${STEP}`;
   expect(t.trusted).toBe(false);expect(t.n).toBeGreaterThanOrEqual(1);
   // 10010: the switch to 'precomputed' installs only the reviewed _fast sources; with this one changed it refuses, and
   // the step and the bodies stay as they were.
   await expect(setStep('precomputed')).rejects.toThrow(/is not the reviewed body/);
   expect((await owner.client<{mode:string}[]>`select mode from payroll_read_access_control where step=${STEP}`)[0].mode).toBe('shadow');
   expect((await owner.client<{src:string}[]>`select prosrc as src from pg_proc where oid='app.is_admin_for(uuid)'::regprocedure`)[0].src)
    .toBe((await owner.client<{src:string}[]>`select prosrc as src from pg_proc where oid='app.is_admin_for_legacy(uuid)'::regprocedure`)[0].src);
   const refused=await retrust();
   expect(refused).toMatchObject({step:STEP,trusted:false});
   expect(refused.valuesDiffer).toBeGreaterThanOrEqual(1);
   await owner.client.unsafe(fastDef.def);
   // Untrusted: even in 'precomputed' the memo does not serve.
   await setStep('precomputed');
   const walked=await answers(actors['subtree administrator (A1)']);
   expect(typeof walked!=='string'&&walked.memo).toBe(false);
   expect(await retrust()).toMatchObject({step:STEP,trusted:true,valuesDiffer:0,raisesDiffer:0});
   const served=await answers(actors['subtree administrator (A1)']);
   expect(typeof served!=='string'&&served.memo).toBe(true);
  }finally{
   await owner.client.unsafe(fastDef.def);
   await setStep('legacy');await stepTrust(null);
  }
  const[restored]=await owner.client<{m:string}[]>`select md5(prosrc) as m from pg_proc where oid='app.is_admin_for_fast(uuid)'::regprocedure`;
  expect(restored.m).toBe(FAST['app.is_admin_for_fast(uuid)']);
 },900_000);


 const companySizes=async()=>Object.fromEntries((await owner.client<{rel:string;pages:number}[]>`select c.relname as rel,(pg_relation_size(c.oid)/current_setting('block_size')::int)::int as pages
  from pg_class c where c.oid='public.company'::regclass or c.oid in (select indexrelid from pg_index where indrelid='public.company'::regclass) order by 1`).map(r=>[r.rel,r.pages]));

 it('costs no more than the previous bodies per call, from a loop and from a caller re-planned per row, with generic plans; served costs no more on the first call for a pair and less on the later ones (a memo that keeps nothing fails it)',async()=>{
  // Each measurement: 280 calls (the 70 companies four times) from a PL/pgSQL loop, as the application role, the memo
  // cleared first, timed in two parts: the first 70 calls (each pair's first: served, it walks and keeps the answer)
  // and the 210 after them (served, each reads its answer back); directly ('direct': the function's plans are kept for the session) and
  // through a SQL function with a setting (never inlined: its executor is rebuilt on every call, so an SQL body under
  // it is planned again on every call, as under the SQL callers listed in function-authority.json). Every variant
  // runs in a transaction that is rolled back (the bodies swapped, the step switched), best of the rounds alternated
  // (ROUNDS below).
  const LEGACY_RATIO=1.15;
  const calls=[...allB,...allB,...allB,...allB];
  const[srcs]=await owner.client<{prev:string;prevPayroll:string;desc:string}[]>`select (select prosrc from pg_proc where oid='app.is_admin_for_legacy(uuid)'::regprocedure) as prev,
   (select prosrc from pg_proc where oid='app.can_admin_payroll_for_legacy(uuid)'::regprocedure) as "prevPayroll",
   (select prosrc from pg_proc where oid='app.admin_scope_descendant(uuid,uuid)'::regprocedure) as desc`;
  // Both invokers, each against its own previous body.
  type Fn='is_admin_for'|'can_admin_payroll_for';
  const FNS:Fn[]=['is_admin_for','can_admin_payroll_for'];
  const prevOf=(fn:Fn)=>fn==='is_admin_for'?srcs.prev:srcs.prevPayroll;
  const memoSet="   PERFORM set_config(bucket,memo||p_child::text||'>'||p_ancestor::text||'='||CASE WHEN answer THEN '1' ELSE '0' END||';',true);\n";
  expect(srcs.desc.split(memoSet)).toHaveLength(2);
  // previous: the function's previous SQL body. unkept: a memo that keeps nothing (every call walks). subLink: the
  // installed walk and memo behind the previous SQL body's form (its EXISTS sub-query, so not inlined: planned again on
  // every call under the re-planning caller, as in Part 1.1), the form the one-call invoker replaces.
  const variantsFor=(fn:Fn)=>({
   previous:`CREATE OR REPLACE FUNCTION app.${fn}(p_company uuid) RETURNS boolean LANGUAGE sql STABLE AS $v$${prevOf(fn)}$v$`,
   installed:'',
   unkept:`CREATE OR REPLACE FUNCTION app.admin_scope_descendant(p_child uuid,p_ancestor uuid) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $v$${srcs.desc.replace(memoSet,'')}$v$`,
   subLink:`CREATE OR REPLACE FUNCTION app.${fn}(p_company uuid) RETURNS boolean LANGUAGE sql STABLE AS $v$${prevOf(fn).replace('app.is_company_descendant(','app.admin_scope_descendant(')}$v$`,
  });
  type Variant=keyof ReturnType<typeof variantsFor>;
  const caller=(fn:Fn)=>`CREATE FUNCTION app.zz_admin_scope_cost_caller(p uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $c$ SELECT app.${fn}(p) $c$`;
  const loop=(fn:Fn,through:'direct'|'replanned')=>`do $loop$ declare t0 timestamptz; t1 timestamptz; v int:=0; r uuid; n int:=0; begin
    perform ${CLEAR_MEMO_SQL}; t0:=clock_timestamp(); t1:=t0;
    foreach r in array '${pgArray(calls)}'::uuid[] loop if ${through==='direct'?`app.${fn}(r)`:'app.zz_admin_scope_cost_caller(r)'} then v:=v+1; end if;
     n:=n+1; if n=${allB.length} then t1:=clock_timestamp(); end if; end loop;
    perform set_config('aihr.loop_ms',extract(epoch from clock_timestamp()-t0)::text,true),set_config('aihr.loop_first_ms',extract(epoch from t1-t0)::text,true),
     set_config('aihr.loop_visible',v::text,true); end $loop$`;
  // Gate 51397047073 (23 December 2026, unchanged code): one case's first calls measured 1.17 against the 1.15 bound.
  // Its rounds then ran back to back, one loop each, so a slow few seconds of the shared runner covered all of them: in
  // the same case the previous body itself, installed again byte for byte (under generic plans), measured 1.08, and the served body without
  // the generic setting 0.95. As in the 5,000-company part, each round measures every case, so each case's rounds
  // spread over the whole of this part; every transaction keeps the fastest of LOOPS loops after its warm-up; and the
  // three arms the timing bounds compare get ROUNDS rounds, the arms that are only logged or compared by body the first
  // LOGGED_ROUNDS. Always the same number of rounds, whatever they measure.
  const LOOPS=2,ROUNDS=10,LOGGED_ROUNDS=5;
  const measure1=(fn:Fn,ctx:SessionContext,variant:Variant,served:boolean,through:'direct'|'replanned',generic:boolean)=>rolledBack(async tx=>{
   const v=variantsFor(fn)[variant];
   if(v)await tx.unsafe(v);
   await tx.unsafe(caller(fn));
   await tx.unsafe('GRANT EXECUTE ON FUNCTION app.zz_admin_scope_cost_caller(uuid) TO ai_hr_app');
   if(served){
    await tx`select app.payroll_read_access_set_mode(${STEP},'precomputed')`;
    await tx`insert into payroll_read_access_tenant(tenant_id,step,trusted,last_compared_at) values(${b.tenantId}::uuid,${STEP},true,now()) on conflict(tenant_id,step) do update set trusted=true,last_compared_at=now()`;
   }
   await claims(tx,ctx);
   await tx`set local role ai_hr_app`;
   await tx.unsafe(`set local plan_cache_mode=${generic?'force_generic_plan':'auto'}`);
   await tx.unsafe(loop(fn,through));
   let ms=Infinity,first=Infinity,rest=Infinity;const seen=new Set<number>();
   for(let i=0;i<LOOPS;i++){
    await tx.unsafe(loop(fn,through));
    const[x]=await tx<{ms:string;first:string;visible:string}[]>`select current_setting('aihr.loop_ms') as ms,current_setting('aihr.loop_first_ms') as first,current_setting('aihr.loop_visible') as visible`;
    const all=Number(x.ms)*1000,firstCalls=Number(x.first)*1000;
    ms=Math.min(ms,all);first=Math.min(first,firstCalls);rest=Math.min(rest,all-firstCalls);seen.add(Number(x.visible));
   }
   expect(seen.size,'answers of the loops of one transaction').toBe(1);
   const visible=[...seen][0];
   const[body]=await tx<{src:string}[]>`select prosrc as src from pg_proc where oid=${`app.${fn}(uuid)`}::regprocedure`;
   return{ms,first,rest,visible,memo:memoUsed(await readMemo(tx)),src:body.src};
  });
  type Key=`${Variant}${''|' served'}${''|' generic'}`;
  const keys:[Variant,boolean,boolean][]=[['previous',false,false],['installed',false,false],['installed',true,false],['installed',false,true],['installed',true,true],['unkept',true,false],
   ['subLink',false,false],['subLink',true,false]];
  const personas={'subtree administrator (A1)':actors['subtree administrator (A1)'],'two-company administrator':actors['two-company administrator'],
   'leaf administrator':actors['leaf administrator'],'group administrator':actors['group administrator'],'employee':actors['employee']};
  type Measured={ms:number;first:number;rest:number;visible:number;memo:boolean;src:string};
  const results:Record<Fn,Record<string,Record<string,Partial<Record<Key,Measured>>>>>={is_admin_for:{},can_admin_payroll_for:{}};
  const bounded=keys.filter(([variant,served])=>variant==='previous'||(variant==='installed'&&served));
  expect(bounded).toHaveLength(3);
  for(const fn of FNS)for(const through of ['direct','replanned'] as const)results[fn][through]=Object.fromEntries(Object.keys(personas).map(label=>[label,{}]));
  for(let round=0;round<ROUNDS;round++)for(const fn of FNS)for(const through of ['direct','replanned'] as const)for(const[label,ctx]of Object.entries(personas)){
   // The group-wide and no-grant personas have no timing bound (below).
   if(round>=LOGGED_ROUNDS&&(label==='group administrator'||label==='employee'))continue;
   const arms=round<LOGGED_ROUNDS?keys:bounded,best=results[fn][through][label];
   // Rotated each round, so no variant always runs after the same one (the order measured: 10010 diagnosis below).
   for(const[variant,served,generic]of [...arms.slice(round%arms.length),...arms.slice(0,round%arms.length)]){
    const key=`${variant}${served?' served':''}${generic?' generic':''}` as Key;
    const m=await measure1(fn,ctx,variant,served,through,generic),b=best[key];
    if(b)expect(m.visible,`${fn} · ${through} · ${label} · ${key} · answers in round ${round}`).toBe(b.visible);
    // Each part's best on its own.
    best[key]=b?{...b,ms:Math.min(b.ms,m.ms),first:Math.min(b.first,m.first),rest:Math.min(b.rest,m.rest)}:m;
   }
  }
  // The first-call bound at installation scale, in the same run: a fictional tenant of 5,000 companies (a root, 50
  // groups, 4,949 companies under them), 1,000 of them each asked once in one transaction (a screen whose rows spread
  // over many companies: every call is a pair's first, so the memo only costs), for a grant at the root (every walk
  // climbs to it) and at one group; previous body against served, best of the rounds alternated (below).
  const scaleTenant=randomUUID();
  // The company table and its indexes, as later files in this worker's database will find them: the cleanup below must
  // leave them no larger (a deeper index or dead pages would change their plans and buffer counts).
  const sizesBefore=await companySizes();
  let held:string[]=[];
  const scaleResults:Record<string,{previous:{ms:number;visible:number};served:{ms:number;visible:number;memo:boolean}}>={};
  await owner.client`insert into tenant(id,workos_org_id,name) values(${scaleTenant}::uuid,${'fixture_scale_'+scaleTenant},'Fictional scale tenant 9660')`;
  try{
   const[scaleRoot]=await owner.client<{id:string}[]>`insert into company(tenant_id,legal_name) values(${scaleTenant}::uuid,'Fictional Scale Root Bhd') returning id::text as id`;
   const groups=(await owner.client<{id:string}[]>`insert into company(tenant_id,legal_name,parent_company_id)
    select ${scaleTenant}::uuid,'Fictional Scale Group '||g||' Sdn Bhd',${scaleRoot.id}::uuid from generate_series(1,50) g returning id::text as id`).map(x=>x.id);
   await owner.client`insert into company(tenant_id,legal_name,parent_company_id)
    select ${scaleTenant}::uuid,'Fictional Scale Company '||g||' Sdn Bhd',(${groups}::uuid[])[1+g%50] from generate_series(1,4949) g`;
   await owner.client`analyze company`;
   const scaleCalls=(await owner.client<{id:string}[]>`select id::text as id from company where tenant_id=${scaleTenant}::uuid order by md5(id::text) limit 1000`).map(x=>x.id);
   expect(new Set(scaleCalls).size).toBe(1000);
   const scaleVariants=variantsFor('is_admin_for');
   const scaleLoop=(through:'direct'|'replanned')=>`do $loop$ declare t0 timestamptz; v int:=0; r uuid; begin
     perform ${CLEAR_MEMO_SQL}; t0:=clock_timestamp();
     foreach r in array '${pgArray(scaleCalls)}'::uuid[] loop if ${through==='direct'?'app.is_admin_for(r)':'app.zz_admin_scope_cost_caller(r)'} then v:=v+1; end if; end loop;
     perform set_config('aihr.loop_ms',extract(epoch from clock_timestamp()-t0)::text,true),set_config('aihr.loop_visible',v::text,true); end $loop$`;
   // Each transaction: one warm-up loop, then SCALE_LOOPS measured loops (each clears the memo first, so every one is
   // 1,000 first calls), the fastest kept; over SCALE_ROUNDS rounds alternated below, the fastest of all of them per arm.
   const SCALE_LOOPS=3,SCALE_ROUNDS=6;
   const scaleMeasure=(grant:string,variant:'previous'|'installed',through:'direct'|'replanned')=>rolledBack(async tx=>{
    if(scaleVariants[variant])await tx.unsafe(scaleVariants[variant]);
    await tx.unsafe(caller('is_admin_for'));
    await tx.unsafe('GRANT EXECUTE ON FUNCTION app.zz_admin_scope_cost_caller(uuid) TO ai_hr_app');
    if(variant==='installed'){
     await tx`select app.payroll_read_access_set_mode(${STEP},'precomputed')`;
     await tx`insert into payroll_read_access_tenant(tenant_id,step,trusted,last_compared_at) values(${scaleTenant}::uuid,${STEP},true,now()) on conflict(tenant_id,step) do update set trusted=true,last_compared_at=now()`;
    }
    await claims(tx,{tenantId:scaleTenant,userId:b.adminUserId,roles:['hr_admin'],grants:[{role:'hr_admin',companyId:grant}]} as SessionContext);
    await tx`set local role ai_hr_app`;
    await tx.unsafe(scaleLoop(through));
    let ms=Infinity;const visible=new Set<number>();
    for(let loop=0;loop<SCALE_LOOPS;loop++){
     await tx.unsafe(scaleLoop(through));
     const[x]=await tx<{ms:string;visible:string}[]>`select current_setting('aihr.loop_ms') as ms,current_setting('aihr.loop_visible') as visible`;
     ms=Math.min(ms,Number(x.ms)*1000);visible.add(Number(x.visible));
    }
    // Every loop must give the same answers; a difference between them fails the visible comparison below.
    return{ms,visible:visible.size===1?[...visible][0]:-1,memo:memoUsed(await readMemo(tx))};
   });
   // The first calls' path at this scale, counted for the root grant (deterministic): served, each call enters the
   // served path once where the previous body walks, and reads the serve decision and the epoch once each, and its walk scans no more company and
   // mapping rows than the previous body's walk.
   const scalePath=(variant:'previous'|'installed')=>rolledBack(async tx=>{
    if(scaleVariants[variant])await tx.unsafe(scaleVariants[variant]);
    await tx.unsafe(caller('is_admin_for'));
    if(variant==='installed'){
     await tx`select app.payroll_read_access_set_mode(${STEP},'precomputed')`;
     await tx`insert into payroll_read_access_tenant(tenant_id,step,trusted,last_compared_at) values(${scaleTenant}::uuid,${STEP},true,now()) on conflict(tenant_id,step) do update set trusted=true,last_compared_at=now()`;
    }
    await tx`set local track_functions='all'`;
    await claims(tx,{tenantId:scaleTenant,userId:b.adminUserId,roles:['hr_admin'],grants:[{role:'hr_admin',companyId:scaleRoot.id}]} as SessionContext);
    await tx`set local role ai_hr_app`;
    const snap=async()=>({
     calls:Object.fromEntries((await tx<{f:string;n:string}[]>`select funcname as f,calls::text as n from pg_stat_xact_user_functions where schemaname='app'`).map(r=>[r.f,Number(r.n)])) as Record<string,number>,
     scans:Object.fromEntries((await tx<{t:string;n:string}[]>`select relname as t,(seq_scan+coalesce(idx_scan,0))::text as n from pg_stat_xact_user_tables where schemaname='public'`).map(r=>[r.t,Number(r.n)])) as Record<string,number>,
    });
    const a=await snap();await tx.unsafe(scaleLoop('direct'));const z=await snap();
    const d=(x:Record<string,number>,y:Record<string,number>)=>Object.fromEntries(Object.keys(y).map(k=>[k,y[k]-(x[k]??0)]).filter(([,n])=>n!==0));
    return{calls:d(a.calls,z.calls),scans:d(a.scans,z.scans)};
   });
   const prevPath=await scalePath('previous'),servedPath=await scalePath('installed');
   console.log(`[access-admin-scope] 5,000 companies, root grant, first calls' path ${JSON.stringify({previous:prevPath,served:servedPath})}`);
   // (A call whose company is the grant's own answers before the walk, in both bodies.)
   const walked=prevPath.calls.is_company_descendant;
   expect(walked).toBeGreaterThan(scaleCalls.length*0.9);
   expect(servedPath.calls.admin_scope_descendant).toBe(walked);
   expect(servedPath.scans.admin_scope_serving).toBe(walked);
   expect(servedPath.scans.company_organisation_source_epoch).toBe(walked);
   const walkScans=(x:{scans:Record<string,number>})=>(x.scans.company??0)+(x.scans.company_organisation_mapping??0);
   expect(walkScans(prevPath)).toBeGreaterThan(0);
   expect(walkScans(servedPath)).toBeLessThanOrEqual(walkScans(prevPath));
   // The two alternate which runs first. 10010 diagnosis (17 December 2026): measured previous-then-served every round,
   // the root grant's ratio ranged 0.97-1.16 on Actions on unchanged code (one run 1.157 against the 1.15 bound);
   // rotated, 30 iterations of best-of-5 in one job measured 0.884-0.941 (run 49870000374), the same as 9660's served
   // shape (0.891-0.945), with identical call paths. Batch27 (22 December 2026): the replanned root grant measured
   // 0.978, 0.984 and 1.072 in full gates and once 1.211 (run 51077076823; 1.15 is the bound) on unchanged code, measured
   // while another file of the job was replaying migrations; now best of SCALE_ROUNDS x SCALE_LOOPS loops per arm, an
   // even number of rounds so each arm runs first equally often, and each round measures every case, so each case's
   // rounds spread over the whole of this part instead of a few seconds of it.
   const SCALE_CASES=([['root',scaleRoot.id],['group',groups[0]]] as const).flatMap(([grantLabel,grant])=>(['direct','replanned'] as const).map(through=>({key:`${through}|${grantLabel}`,grant,through})));
   const prevBest:Record<string,{ms:number;visible:number}|undefined>={},servedBest:Record<string,{ms:number;visible:number;memo:boolean}|undefined>={};
   for(let round=0;round<SCALE_ROUNDS;round++)for(const{key,grant,through}of SCALE_CASES){
    const order=round%2===0?(['previous','installed'] as const):(['installed','previous'] as const);
    for(const variant of order){
     const m=await scaleMeasure(grant,variant,through);
     if(variant==='previous'){const p=prevBest[key];if(!p||m.ms<p.ms)prevBest[key]=m;}
     else{const s=servedBest[key];if(!s||m.ms<s.ms)servedBest[key]=m;}
    }
   }
   for(const{key}of SCALE_CASES)scaleResults[key]={previous:prevBest[key]!,served:servedBest[key]!};
  }finally{
   await owner.client`delete from payroll_read_access_tenant where tenant_id=${scaleTenant}::uuid`;
   await owner.client`delete from company where tenant_id=${scaleTenant}::uuid and parent_company_id is not null and id not in (select parent_company_id from company where tenant_id=${scaleTenant}::uuid and parent_company_id is not null)`;
   await owner.client`delete from company where tenant_id=${scaleTenant}::uuid and parent_company_id is not null`;
   const[last]=await owner.client<{xid:string}[]>`delete from company where tenant_id=${scaleTenant}::uuid returning pg_current_xact_id()::text as xid`;
   // The tenant row stays: other tables' rows refer to it, and the worker's database is its own. The table is left as
   // it was found: dead rows vacuumed (the trailing pages returned), statistics refreshed, indexes rebuilt.
   // The root, inserted first and deleted last, sits by the original pages: a snapshot older than its delete (an
   // autovacuum ANALYZE) keeps it and its page, so wait for those to end (gate 50630374893; proven by the next test).
   if(last)held=await waitForVacuumHorizon(owner.client,last.xid,60_000);
   await owner.client.unsafe('vacuum (analyze) public.company').simple();
   await owner.client.unsafe('reindex table public.company').simple();
  }
  expect(held,'sessions that kept the cleanup from removing the deleted companies for 60 seconds').toEqual([]);
  const sizesAfter=await companySizes();
  for(const[rel,pages]of Object.entries(sizesBefore))expect(sizesAfter[rel],`${rel} pages after the 5,000-company case`).toBeLessThanOrEqual(pages);
  console.log(`[access-admin-scope] 5,000 companies, ms per 1,000 first calls ${JSON.stringify(scaleResults)}`);
  for(const[key,r]of Object.entries(scaleResults)){
   expect(r.served.visible,key).toBe(r.previous.visible);
   expect(r.served.memo,key).toBe(true);
   // The first-call bound, as for the fixture above.
   expect(r.served.ms,`5,000 companies · ${key} · first calls`).toBeLessThanOrEqual(r.previous.ms*LEGACY_RATIO);
  }
  // Not vacuous: a root grant administers every company asked about, a group grant about one in fifty.
  expect(scaleResults['direct|root'].previous.visible).toBe(1000);
  expect(scaleResults['direct|group'].previous.visible).toBeGreaterThan(0);
  expect(scaleResults['direct|group'].previous.visible).toBeLessThan(100);

  const now=await defs();
  for(const[sig,def]of Object.entries(installedDefs))expect(now[sig],sig).toBe(def);
  console.log(`[access-admin-scope] ms per 280 calls ${JSON.stringify(results)}`);
  // One line of ratios against the previous body, for repeated CI runs (min and max across runs in the ADR).
  const ratios:Record<string,number>={};
  for(const fn of FNS)for(const through of ['direct','replanned'] as const)for(const[label,best]of Object.entries(results[fn][through])){
   const p=best['previous']!;
   for(const[k,m]of Object.entries(best))if(k!=='previous'){
    ratios[`${fn}|${through}|${label}|${k}|all`]=Math.round(m!.ms/p.ms*1000)/1000;
    ratios[`${fn}|${through}|${label}|${k}|first`]=Math.round(m!.first/p.first*1000)/1000;
    ratios[`${fn}|${through}|${label}|${k}|later`]=Math.round(m!.rest/p.rest*1000)/1000;
   }
  }
  for(const[key,r]of Object.entries(scaleResults))ratios[`scale5000|${key}|installed served|first`]=Math.round(r.served.ms/r.previous.ms*1000)/1000;
  console.log(`COST_RATIOS_9660 ${JSON.stringify(ratios)}`);
  for(const fn of FNS)for(const through of ['direct','replanned'] as const)for(const[label,best]of Object.entries(results[fn][through])){
   const at=`${fn} · ${through} · ${label}`,prev=best['previous']!.ms,p=best['previous']!;
   // The same answers whichever body runs.
   expect(new Set(Object.values(best).map(m=>m!.visible)).size,at).toBe(1);
   // With the step off, and under generic plans: 10010 installs the previous body itself, byte for byte, with the same
   // attributes (the install test): the same work as the previous body by construction. Asserted on the body that ran.
   // (The timing bound this replaced, at most LEGACY_RATIO, compared identical code: on Actions it measured 0.81-1.41
   // between identical bodies, so it decided on the runner; integrator's ruling, 17 December 2026: deterministic.)
   expect(best['installed']!.src,at).toBe(prevOf(fn));
   expect(best['installed generic']!.src,at).toBe(prevOf(fn));
   const scoped=label!=='group administrator'&&label!=='employee';
   if(scoped){
    // Served, the two 9170 bounds applied to the two kinds of call (docs/adr/2026-12-14-access-primitive-sweep.md,
    // 9660 amendment): a pair's first call walks and keeps the answer, so it is bounded as a walk is (LEGACY_RATIO of
    // the previous body's same calls, no absolute allowance); its later calls read the answer back and cost strictly
    // less than the previous body's same calls; and all 280 together cost strictly less than the previous body.
    // 10010 replaced 9660's later-calls bound of 0.6x (integrator's ruling, 17 December 2026). It was a timing proxy for
    // "a memo hit skips the walk", which test/access-admin-scope-restricted-cost.test.ts now asserts directly (no scan
    // of the walk's relations, with a memo that keeps nothing as the control). 9660's PL/pgSQL worker met 0.6x through
    // the re-planned caller but cost about 10% on the read rule, which is what screens pay; the served body is now the
    // previous SQL text, planned again per call there like the previous body (0.51-0.60 measured).
    for(const k of ['installed served','installed served generic'] as const){
     expect(best[k]!.memo,`${at} · ${k}`).toBe(true);
     expect(best[k]!.first,`${at} · ${k} · first calls`).toBeLessThanOrEqual(p.first*LEGACY_RATIO);
     expect(best[k]!.rest,`${at} · ${k} · later calls`).toBeLessThan(p.rest);
     expect(best[k]!.ms,`${at} · ${k} · all`).toBeLessThan(prev);
    }
    // A memo that keeps nothing keeps nothing (its timing is logged; the restricted-cost test's scan count is the
    // memo's negative control).
    expect(best['unkept served']!.memo,at).toBe(false);
   }else{
    // A group-wide grant or none never reaches the tree: served runs the previous body's text with one call renamed in
    // the branch the grant never reaches, and calls nothing past it (counted below, deterministic; the timing bound this
    // replaced compared that same work: integrator's ruling, 17 December 2026).
    expect(best['installed served']!.memo,at).toBe(false);
    expect(best['installed served']!.src,at).toBe(prevOf(fn).replace('app.is_company_descendant(','app.admin_scope_descendant('));
   }
  }
  // Served, the group-wide and no-grant personas' call path, counted (track_functions, pg_stat_xact_user_tables): only
  // the invoker itself is called, 280 times, and neither the served path, the walk nor the serve decision is read. The
  // leaf administrator is the control: the served path is entered and the serve decision read.
  const servedPath=(fn:Fn,ctx:SessionContext)=>rolledBack(async tx=>{
   await tx`select app.payroll_read_access_set_mode(${STEP},'precomputed')`;
   await tx`insert into payroll_read_access_tenant(tenant_id,step,trusted,last_compared_at) values(${b.tenantId}::uuid,${STEP},true,now()) on conflict(tenant_id,step) do update set trusted=true,last_compared_at=now()`;
   await tx.unsafe(caller(fn));
   await tx`set local track_functions='all'`;
   await claims(tx,ctx);
   await tx`set local role ai_hr_app`;
   const snap=async()=>({
    calls:Object.fromEntries((await tx<{f:string;n:string}[]>`select funcname as f,calls::text as n from pg_stat_xact_user_functions where schemaname='app'`).map(r=>[r.f,Number(r.n)])) as Record<string,number>,
    scans:Object.fromEntries((await tx<{t:string;n:string}[]>`select relname as t,(seq_scan+coalesce(idx_scan,0))::text as n from pg_stat_xact_user_tables where schemaname='public'
     and relname in ('company','company_organisation_mapping','company_organisation_run','company_organisation_source_epoch','admin_scope_serving')`).map(r=>[r.t,Number(r.n)])) as Record<string,number>,
   });
   const before=await snap();
   await tx.unsafe(loop(fn,'direct'));
   const after=await snap();
   const delta=(a:Record<string,number>,z:Record<string,number>)=>Object.fromEntries(Object.keys(z).map(k=>[k,z[k]-(a[k]??0)]).filter(([,n])=>n!==0));
   return{calls:delta(before.calls,after.calls),scans:delta(before.scans,after.scans)};
  });
  for(const fn of FNS){
   for(const label of ['group administrator','employee'] as const)expect(await servedPath(fn,personas[label]),`${fn} · ${label} · served path`).toEqual({calls:{[fn]:280},scans:{}});
   const leafPath=await servedPath(fn,personas['leaf administrator']);
   expect(leafPath.calls.admin_scope_descendant,fn).toBeGreaterThan(0);
   expect(leafPath.scans.admin_scope_serving,fn).toBeGreaterThan(0);
  }
  // Not vacuous: the group administrator administers every call's company, the leaf administrator four of them.
  for(const fn of FNS){
   expect(results[fn].direct['group administrator']['installed']!.visible,fn).toBe(280);
   expect(results[fn].direct['leaf administrator']['installed']!.visible,fn).toBe(4);
   expect(results[fn].direct['subtree administrator (A1)']['installed']!.visible,fn).toBe(4*subtree(a1).length);
  }
 },1_800_000);


 it('leaves the company table one page larger when an older snapshot meets the last delete, names that session, and returns the page once it ends',async()=>{
  const tenant=randomUUID(),pages=async()=>(await companySizes()).company;
  const vacuum=()=>owner.client.unsafe('vacuum (analyze) public.company').simple();
  await owner.client`insert into tenant(id,workos_org_id,name) values(${tenant}::uuid,${'fixture_horizon_'+tenant},'Fictional cleanup tenant 9660')`;
  const before=await pages();
  const otherUrl=new URL(process.env.TEST_MIGRATION_DATABASE_URL!);otherUrl.pathname='/postgres';
  const other=postgres(otherUrl.toString(),{max:1,onnotice:()=>{}});let release=()=>{};const gate=new Promise<void>(r=>{release=r;});
  let opened=()=>{};const isOpen=new Promise<void>(r=>{opened=r;});
  const neighbour=other.begin(async tx=>{await tx`select pg_current_xact_id()`;opened();await gate;});await isOpen;
  setTimeout(()=>release(),15000);void neighbour.then(()=>other.end());
  const holder=postgres(process.env.TEST_MIGRATION_DATABASE_URL!,{max:1,onnotice:()=>{},connection:{application_name:'fixture_snapshot_holder'}});
  let held=0;
  try{
   const[top]=await owner.client<{id:string}[]>`insert into company(tenant_id,legal_name) values(${tenant}::uuid,'Fictional Cleanup Root Bhd') returning id::text as id`;
   await owner.client`insert into company(tenant_id,legal_name,parent_company_id) select ${tenant}::uuid,'Fictional Cleanup Company '||g||' Sdn Bhd',${top.id}::uuid from generate_series(1,4999) g`;
   // The last row deleted: one on the first page the table gained (page numbers start at 0).
   const[kept]=await owner.client<{id:string}[]>`select id::text as id from company where tenant_id=${tenant}::uuid and parent_company_id is not null and (ctid::text::point)[0]=${before} limit 1`;
   expect(kept).toBeDefined();
   const grown=await pages();
   expect(grown).toBeGreaterThan(before+10);
   const[bulk]=await owner.client<{xid:string;n:number}[]>`with d as (delete from company where tenant_id=${tenant}::uuid and parent_company_id is not null and id<>${kept.id}::uuid returning 1)
    select pg_current_xact_id()::text as xid,(select count(*)::int from d) as n`;
   expect(bulk.n).toBe(4998);
   // Only fixture_snapshot_holder's snapshot is this test's subject. One older than the bulk delete (an autovacuum
   // ANALYZE, which the 5,000 rows just written can start) would keep every page, not one: gate 51351165171 kept all
   // 118. So those end first; a session that starts after this sees none of the bulk rows, and cannot hold them.
   expect(await waitForVacuumHorizon(owner.client,bulk.xid,60_000),'sessions older than the bulk delete, after 60 seconds').toEqual([]);
   // The holder's own snapshot is as old as the oldest transaction still open in any database of the server. One that a
   // neighbouring test file opened before the bulk delete would make it keep every page (gate 52248445987 kept all 118).
   expect(await waitForSnapshotPast(owner.client,bulk.xid,60_000),'a transaction of another database is older than the bulk delete, after 60 seconds').toBe(true);
   let last='';
   await holder.begin('isolation level repeatable read',async tx=>{
    // The snapshot only, as an ANALYZE of another table holds: a lock on company would stop VACUUM returning any page.
    await tx`select count(*) from tenant`;
    await owner.client`delete from company where id=${kept.id}::uuid`;
    last=(await owner.client<{xid:string}[]>`delete from company where id=${top.id}::uuid returning pg_current_xact_id()::text as xid`)[0].xid;
    await vacuum();
    held=await pages();
    const named=await waitForVacuumHorizon(owner.client,last,300);
    expect(named.some(h=>h.includes('fixture_snapshot_holder')),JSON.stringify(named)).toBe(true);
   });
   console.log(`[access-admin-scope] company pages with an older snapshot open ${JSON.stringify({before,grown,held})}`);
   // The bulk of the deleted rows went; the one the snapshot could still see kept its page.
   expect(held).toBe(before+1);
   expect(await waitForVacuumHorizon(owner.client,last,60_000)).toEqual([]);
   await vacuum();
   expect(await pages()).toBeLessThanOrEqual(before);
   expect((await vacuumHorizonHolders(owner.client,last)).filter(h=>h.includes('fixture_snapshot_holder'))).toEqual([]);
  }finally{
   await holder.end({timeout:5});
   await owner.client`delete from company where tenant_id=${tenant}::uuid and parent_company_id is not null`;
   await owner.client`delete from company where tenant_id=${tenant}::uuid`;
   await vacuum();
   await owner.client.unsafe('reindex table public.company').simple();
  }
 },600_000);

 it('times a reader that calls app.is_admin_for once per row over 1,000 employments (POLICY_TIMING_9660)',async()=>{
  const reader=async(ctx:SessionContext)=>withTenant(ctx,async tx=>{
   const body=sql`from employment e join person p on p.id=e.person_id where app.is_admin_for(e.company_id)`;
   const q=sql`explain (analyze, buffers, format json) select count(*) ${body}`;
   await tx.execute(q);
   const[r]=await tx.execute<{'QUERY PLAN':[{Plan:Record<string,number>;'Execution Time':number}]}>(q);
   const[c]=await tx.execute<{n:number}>(sql`select count(*)::int as n ${body}`);
   const p=r['QUERY PLAN'][0];
   return{rows:c.n,ms:Math.round(p['Execution Time']*10)/10,buffers:p.Plan['Shared Hit Blocks']+p.Plan['Shared Read Blocks']};
  });
  const out:Record<string,{legacy:Awaited<ReturnType<typeof reader>>;served:Awaited<ReturnType<typeof reader>>}>={};
  for(const label of ['subtree administrator (A1)','two-company administrator','group administrator']){
   await setStep('legacy');
   const legacy=await reader(actors[label]);
   await stepTrust(true);await setStep('precomputed');
   let served:Awaited<ReturnType<typeof reader>>;
   try{served=await reader(actors[label]);}finally{await setStep('legacy');await stepTrust(null);}
   out[label]={legacy,served};
   expect(served.rows,label).toBe(legacy.rows);
  }
  console.log(`POLICY_TIMING_9660 ${JSON.stringify({reader:'employment join person where app.is_admin_for(e.company_id)',...out})}`);
  expect(out['group administrator'].legacy.rows).toBeGreaterThan(900);
  expect(out['subtree administrator (A1)'].legacy.rows).toBeGreaterThan(0);
  expect(out['subtree administrator (A1)'].served.ms).toBeLessThan(out['subtree administrator (A1)'].legacy.ms);
  expect(out['two-company administrator'].served.ms).toBeLessThan(out['two-company administrator'].legacy.ms);
 },600_000);
});
