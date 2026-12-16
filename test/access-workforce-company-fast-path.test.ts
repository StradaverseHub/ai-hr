/** Access-primitive sweep Part 1.1 (migration 9170, docs/adr/2026-12-14-access-primitive-sweep.md):
 * app.access_workforce_company answers from 7210's precomputed rows when the 7460 step 'workforce_company_access'
 * serves the session, and runs its previous body otherwise.
 *
 * On the 7210 fixture (test/access-effective-company-fixture.ts: 70 companies in a three-level tree, another tenant,
 * administrators of every grant shape), with fictional additions (a manager, a payroll partner, an agent principal, a
 * session with no user, the other tenant's administrator):
 *  - pins: the previous body byte for byte, the new body assembled from the two reviewed branches, every attribute
 *    that callers and the planner see, the grants, and an unchanged caller plan with its estimates;
 *  - equivalence: every actor's answer on every company (plus no company, an unknown id and the other tenant's
 *    company) for both Workforce capabilities is identical with the step 'legacy' and 'precomputed', with the
 *    capability unsupported and enforced, after an explicit deny, after a company-tree move, across a future-dated
 *    restructure and inside the transaction that grants a role;
 *  - serving conditions, with a corrupted stored row as the negative control: only 'precomputed' with a user, a
 *    trusted step compared clean in the last two days, 7210 'precomputed' and a trusted 7210 state inside its window
 *    serve the stored answer (a tenant never compared is not served);
 *  - the comparison: clean on the fixture, counts a corrupted row, marks the tenant's step and its 7210 state untrusted
 *    (which then serves the previous body), and the generic re-trust trusts only after repair; the generic comparison
 *    and the nightly check hand the step to it;
 *  - a per-row cost bound for callers that plan the body on every call (policies through access_workforce_employment),
 *    with the step off and served and under generic plans, the single-statement body failing it (the negative control);
 *  - a deterministic per-call buffer bound, and the previous body failing it (the negative control); and the
 *    migration's access-rule timing (policy-rewrite-evidence.json): a reader calling the function once per row over
 *    the fixture's 1,000 employments joined to their people, old and new body, EXPLAIN ANALYZE (POLICY_TIMING_9170). */
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {createHash,randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../db/client';
import * as s from '../db/schema';
import {accessConfigurationStore} from '../core/access-configuration-store';
import {previewAccessConfiguration,saveAccessConfiguration} from '../core/access-configuration';
import {payrollReadAccessCheck,payrollReadAccessExitCode} from '../core/payroll-read-access-check';
import {adminCtx,owner} from './harness';
import {a1,a1Children,actors,b,beta,buildFixture,day,groupCtx,leaf,level1,level2,other,root,setMode as set7210,teardownFixture} from './access-effective-company-fixture';

const STEP='workforce_company_access';
const PREVIOUS_MD5='553170b575b843a2cc2aae888eeeec2d';
const HEAD="\n SELECT p_capability IN ('workforce.view','workforce.maintain') AND ";
const SERVES=`app.current_user_id() IS NOT NULL
   AND EXISTS(SELECT 1 FROM public.payroll_read_access_control x WHERE x.step='workforce_company_access' AND x.mode='precomputed')
   AND EXISTS(SELECT 1 FROM public.payroll_read_access_tenant x WHERE x.tenant_id=app.current_tenant_id() AND x.step='workforce_company_access'
    AND x.trusted AND x.last_compared_at>now()-interval '2 days')
   AND EXISTS(SELECT 1 FROM public.access_precompute_control x WHERE x.singleton AND x.mode='precomputed')
   AND EXISTS(SELECT 1 FROM public.access_company_state x WHERE x.tenant_id=app.current_tenant_id() AND x.trusted
    AND x.computed_for<=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
    AND (x.valid_until IS NULL OR (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date<x.valid_until))`;
const UNKNOWN=randomUUID();
let installedDef='';
const CHECK=" p_capability IN ('workforce.view','workforce.maintain') AND (";
/** The installed PL/pgSQL body: the serving test, then each branch behind the capability check. */
const bodyOf=(fast:string,legacy:string)=>`\nBEGIN\n IF NOT coalesce(p_capability IN ('workforce.view','workforce.maintain'),true) THEN RETURN false; END IF;\n IF ${SERVES} THEN\n  RETURN${CHECK}${fast});\n END IF;\n RETURN${CHECK}${legacy});\nEND\n`;
const md5=(t:string)=>createHash('md5').update(t).digest('hex');

let targets:(string|null)[]=[];
let allB:string[]=[];
const pgArray=(ids:(string|null)[])=>`{${ids.map(x=>x??'NULL').join(',')}}`;
async function setStep(mode:'legacy'|'shadow'|'precomputed'){await owner.client`select app.payroll_read_access_set_mode(${STEP},${mode})`;}
/** The tenant's trust row for the step, as a comparison leaves it (null: never compared). */
async function stepTrust(trusted:boolean|null,comparedDaysAgo=0){
 if(trusted===null)await owner.client`delete from payroll_read_access_tenant where step=${STEP}`;
 else await owner.client`insert into payroll_read_access_tenant(tenant_id,step,trusted,last_compared_at) values(${b.tenantId}::uuid,${STEP},${trusted},now()-make_interval(days=>${comparedDaysAgo}))
  on conflict(tenant_id,step) do update set trusted=excluded.trusted,last_compared_at=excluded.last_compared_at`;
}
const settle=async<T>(fn:()=>Promise<T>):Promise<T|string>=>{try{return await fn();}catch(e){return `error ${(e as {code?:string}).code??(e as Error).name}`;}};

/** One actor's answer for every target and both capabilities, as the application role, in one statement. */
async function answers(ctx:SessionContext){
 return settle(()=>withTenant(ctx,async tx=>{
  const rows=await tx.execute<{v:boolean|null;m:boolean|null}>(sql`select app.access_workforce_company(t.id,'workforce.view') as v,app.access_workforce_company(t.id,'workforce.maintain') as m
   from unnest(${pgArray(targets)}::uuid[]) with ordinality t(id,n) order by t.n`);
  const bit=(x:boolean|null)=>x===null?'n':x?'1':'0';
  return{view:rows.map(r=>bit(r.v)).join(''),maintain:rows.map(r=>bit(r.m)).join('')};
 }));
}
async function observeAll(){
 const out:Record<string,Awaited<ReturnType<typeof answers>>>={};
 for(const[label,ctx]of Object.entries(actors))out[label]=await answers(ctx);
 return out;
}
const visible=(o:Awaited<ReturnType<typeof answers>>,k:'view'|'maintain'='view')=>typeof o==='string'?-1:[...o[k]].filter(c=>c==='1').length;
/** The previous body (step 'legacy'), then the fast path (step and 7210 'precomputed', the tenant compared clean):
 * identical for every actor. `served` says whether the fast path really answers in this phase (not vacuous): false
 * only while 7210's stored answer is outside its window. */
async function expectEquivalent(phase:string,served=true){
 await set7210('precomputed');
 await setStep('legacy');
 const before=await observeAll();
 await stepTrust(true);
 await setStep('precomputed');
 const after=await observeAll();
 const fromStore=await servedFromStore(actors['group administrator'],root);
 await setStep('legacy');
 for(const key of Object.keys(before))expect(after[key],`${phase} · ${key}`).toEqual(before[key]);
 expect(fromStore,`${phase} · served from the stored rows`).toBe(served);
 return before;
}
/** Whether the session's answer for (company, capability) is the stored one: read it with the stored row removed. */
async function servedFromStore(ctx:SessionContext,company:string){
 return owner.client.begin(async tx=>{
  const removed=await tx`delete from access_effective_company where tenant_id=${ctx.tenantId}::uuid and user_id=${ctx.userId!}::uuid and capability='workforce.view' and company_id=${company}::uuid returning 1`;
  expect(removed).toHaveLength(1);
  const grants=JSON.stringify(ctx.grants??[]);
  await tx`select set_config('app.tenant_id',${ctx.tenantId},true),set_config('app.user_id',${ctx.userId!},true),set_config('app.roles',${(ctx.roles??[]).join(',')},true),set_config('app.grants',${grants},true),set_config('app.agent_principal_id','',true)`;
  await tx`set local role ai_hr_app`;
  const[r]=await tx<{v:boolean}[]>`select app.access_workforce_company(${company}::uuid,'workforce.view') as v`;
  await tx`reset role`;
  // Not kept: the row returns with the rollback.
  throw Object.assign(new Error('rollback'),{answer:r.v});
 }).catch((e:{answer?:boolean})=>{if(e.answer===undefined)throw e;return !e.answer;});
}
type Comparison={step:string;users:number;claimSets:number;evaluations:number;valuesDiffer:number;raisesDiffer:number;storedDiffer:number;trusted:boolean;windowRefreshed:boolean};
/** Through the generic 7460 entry point, which hands this step to its own comparison. */
async function compare(){
 const[row]=await owner.client<{r:Comparison}[]>`select app.payroll_read_access_compare(${STEP},${b.tenantId}::uuid) as r`;
 return row.r;
}
async function retrust(){
 const[row]=await owner.client<{r:Comparison}[]>`select app.payroll_read_access_retrust(${STEP},${b.tenantId}::uuid) as r`;
 return row.r;
}

beforeAll(async()=>{
 installedDef=(await owner.client<{def:string}[]>`select pg_get_functiondef('app.access_workforce_company(uuid,text)'::regprocedure) as def`)[0].def;
 await buildFixture();
 allB=(await owner.client<{id:string}[]>`select id::text as id from company where tenant_id=${b.tenantId}::uuid order by id`).map(r=>r.id);
 targets=[...allB,other.companyId,null,UNKNOWN];
 const roleUser=async(role:'manager'|'payroll_partner',companyId:string|null)=>{
  const[u]=await owner.db.insert(s.appUser).values({tenantId:b.tenantId,workosUserId:`fixture_${randomUUID()}`}).returning({id:s.appUser.id});
  await owner.db.insert(s.roleAssignment).values({tenantId:b.tenantId,appUserId:u.id,role,companyId});
  return{...adminCtx(b),userId:u.id,roles:[role],grants:[{role,companyId}]} as SessionContext;
 };
 actors['manager']=await roleUser('manager',null);
 actors['payroll partner (A1)']=await roleUser('payroll_partner',a1);
 await owner.client`insert into app.ai_agent_principal(tenant_id) values(${b.tenantId}::uuid) on conflict(tenant_id) do nothing`;
 const[agent]=await owner.client<{id:string}[]>`select id::text as id from app.ai_agent_principal where tenant_id=${b.tenantId}::uuid`;
 actors['agent principal']={tenantId:b.tenantId,roles:[],grants:[],entitlements:adminCtx(b).entitlements,agent:{principalId:agent.id,enablements:[]}} as SessionContext;
 actors['session with no user']={...adminCtx(b),userId:undefined,roles:[],grants:[]} as SessionContext;
 actors['other tenant administrator']={...adminCtx(other),roles:['hr_admin'],grants:[{role:'hr_admin',companyId:null}]} as SessionContext;
},600_000);
afterAll(async()=>{try{
 await setStep('legacy');await owner.client`delete from payroll_read_access_tenant where step=${STEP}`;
 // The cost test swaps bodies and restores the installed one; restore it here too if a failure left another in place.
 const[now]=await owner.client<{def:string}[]>`select pg_get_functiondef('app.access_workforce_company(uuid,text)'::regprocedure) as def`;
 if(installedDef&&now.def!==installedDef)await owner.client.unsafe(installedDef).simple();
}finally{await teardownFixture();}});

describe('access_workforce_company fast path (9170)',()=>{
 it('installs inert, keeps every attribute callers and the planner see, and assembles the body from the reviewed branches',async()=>{
  const[step]=await owner.client<{mode:string}[]>`select mode from payroll_read_access_control where step=${STEP}`;
  expect(step.mode).toBe('legacy');
  const fns=await owner.client<{sig:string;src:string;secdef:boolean;vol:string;cost:number;rows:number;par:string;lang:string;config:string[];strict:boolean;leak:boolean;app:boolean;pub:boolean;owner:string}[]>`
   select p.oid::regprocedure::text as sig,p.prosrc as src,p.prosecdef as secdef,p.provolatile::text as vol,p.procost::float8 as cost,p.prorows::float8 as rows,p.proparallel::text as par,
    l.lanname as lang,p.proconfig as config,p.proisstrict as strict,p.proleakproof as leak,has_function_privilege('ai_hr_app',p.oid,'execute') as app,
    exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0) as pub,pg_get_userbyid(p.proowner) as owner
   from pg_proc p join pg_language l on l.oid=p.prolang
   where p.oid in ('app.access_workforce_company(uuid,text)'::regprocedure,'app.access_workforce_company_legacy(uuid,text)'::regprocedure,'app.access_workforce_company_fast(uuid,text)'::regprocedure,
    'app.workforce_company_access_compare(uuid)'::regprocedure,'app.payroll_read_access_compare(text,uuid)'::regprocedure) order by 1`;
  const by=Object.fromEntries(fns.map(f=>[f.sig,f]));
  const main=by['app.access_workforce_company(uuid,text)'],legacy=by['app.access_workforce_company_legacy(uuid,text)'],fast=by['app.access_workforce_company_fast(uuid,text)'];
  // What callers and the planner see is the 0579 function's: opaque definer with its search_path pinned, STABLE,
  // COST 100, one row, unsafe. The public function is PL/pgSQL (it plans only the branch it runs, once per session);
  // the two private branches stay the SQL they were reviewed as.
  for(const f of [main,legacy,fast])expect({secdef:f.secdef,vol:f.vol,cost:f.cost,rows:f.rows,par:f.par,lang:f.lang,config:f.config,strict:f.strict,leak:f.leak,owner:f.owner})
   .toEqual({secdef:true,vol:'s',cost:100,rows:0,par:'u',lang:f===main?'plpgsql':'sql',config:['search_path=pg_catalog, public, pg_temp'],strict:false,leak:false,owner:main.owner});
  // 9620 (admin_scope_memo) adds its own hand-off line ahead of this one; read past it.
  const generic={...by['app.payroll_read_access_compare(text,uuid)']};
  generic.src=generic.src.replace(" IF p_step='admin_scope_memo' THEN RETURN app.admin_scope_compare(p_tenant); END IF;\n",'');
  expect({main:main.app,legacy:legacy.app,fast:fast.app,compare:by['app.workforce_company_access_compare(uuid)'].app,generic:generic.app})
   .toEqual({main:true,legacy:false,fast:false,compare:false,generic:false});
  // The generic comparison hands this step to its own, in one line right after BEGIN, and is otherwise 7460's.
  const hand=" IF p_step='workforce_company_access' THEN RETURN app.workforce_company_access_compare(p_tenant); END IF;\n";
  const at=generic.src.indexOf('\nBEGIN\n')+7;
  expect(generic.src.slice(at,at+hand.length)).toBe(hand);
  expect(md5(generic.src.slice(0,at)+generic.src.slice(at+hand.length))).toBe('c633385cf859aa071f94aea004921bf0');
  expect(fns.filter(f=>f.pub).map(f=>f.sig)).toEqual([]);
  // The previous body, byte for byte, and the new body made of exactly the two branches.
  expect(md5(legacy.src)).toBe(PREVIOUS_MD5);
  expect(legacy.src.startsWith(HEAD)&&fast.src.startsWith(HEAD)&&legacy.src.endsWith(';\n')&&fast.src.endsWith(';\n')).toBe(true);
  const rest=(src:string)=>src.slice(HEAD.length,-2);
  expect(main.src).toBe(bodyOf(rest(fast.src),rest(legacy.src)));
  // A caller's plan and estimates are the same in every mode: the function stays one opaque call per row.
  const plan=async()=>(await withTenant(groupCtx(),tx=>tx.execute<{'QUERY PLAN':string}>(sql`explain (verbose) select c.id from company c where app.access_workforce_company(c.id,'workforce.view')`))).map(r=>r['QUERY PLAN']).join('\n');
  await set7210('precomputed');
  const plans:string[]=[];
  for(const mode of ['legacy','shadow','precomputed'] as const){await setStep(mode);plans.push(await plan());}
  await setStep('legacy');
  expect(plans[0]).toMatch(/Filter: .*app\.access_workforce_company\(c\.id, 'workforce\.view'::text\)/);
  expect(new Set(plans).size).toBe(1);
 },600_000);


 it('pins what the fast path relies on (a change to any of these must revisit 9170)',async()=>{
  const migration=readFileSync('db/migrations/9170_access_workforce_company_fast_path.sql','utf8');
  const pinned=[...migration.matchAll(/\('(app\.[a-z_]+\([a-z_,\[\]]*\))','([0-9a-f]{32})'\)/g)].map(m=>({fn:m[1],md5:m[2]}));
  // Not vacuous: the 7210/7460 functions, the live rules 7210 mirrors, and the maintenance trigger functions.
  expect(pinned.length).toBe(32);
  for(const fn of ['app.has_role_for(text,uuid)','app.access_effective_company_verify(uuid)','app.access_effective_company_role_changed()','app.payroll_read_access_retrust(text,uuid)'])
   expect(pinned.map(p=>p.fn),fn).toContain(fn);
  for(const p of pinned){
   // 9170 adds one line to the generic comparison (checked in the first test); every other pin is as installed.
   if(p.fn==='app.payroll_read_access_compare(text,uuid)')continue;
   // 9620 rewrote app.has_role_for's body (same answers, checked by its own test) and kept 9170's pinned bytes as
   // app.has_role_for_legacy.
   const fn=p.fn==='app.has_role_for(text,uuid)'?'app.has_role_for_legacy(text,uuid)':p.fn;
   const[row]=await owner.client<{md5:string}[]>`select md5(prosrc) as md5 from pg_proc where oid=to_regprocedure(${fn})`;
   expect(row?.md5,p.fn).toBe(p.md5);
  }
  // 7210's 36 statement triggers are present and enabled.
  const[t]=await owner.client<{n:number}[]>`select count(*)::int as n from pg_trigger t where not t.tgisinternal and t.tgenabled in ('O','A')
   and t.tgname in ('access_effective_company_insert','access_effective_company_update','access_effective_company_delete')`;
  expect(t.n).toBe(36);
 });


 it('answers identically for every actor, company and capability, with the capability unsupported and enforced and after a deny',async()=>{
  const seen=await expectEquivalent('capability unsupported');
  // Not vacuous, against independent expectations.
  const a1Subtree=1+a1Children.length;
  expect(visible(seen['group administrator'])).toBe(70);
  expect(visible(seen['group administrator'],'maintain')).toBe(70);
  expect(visible(seen['super administrator'])).toBe(70);
  expect(visible(seen['subtree administrator (A1)'])).toBe(a1Subtree);
  expect(visible(seen['claim narrower than grant'])).toBe(a1Subtree);
  expect(visible(seen['leaf administrator'])).toBe(1);
  expect(visible(seen['second-tree administrator (Beta)'])).toBe(1+level2.filter((_,i)=>i%9===8).length);
  expect(visible(seen['holder of both roles, claiming both'])).toBe(70);
  expect(visible(seen['holder of both roles, claiming A1 hr only'])).toBe(a1Subtree);
  for(const none of ['employee','manager','payroll partner (A1)','claim wider than grant','login-blocked administrator','archived administrator','agent principal','session with no user'])
   expect(visible(seen[none]),none).toBe(0);
  // The other tenant's company, no company and an unknown id are never visible to this tenant's sessions.
  for(const[label,o]of Object.entries(seen))if(typeof o!=='string'&&label!=='other tenant administrator')expect(o.view.slice(allB.length),label).toMatch(/^[0n]{3}$/);
  // The other tenant's administrator sees none of this tenant's companies, and only its own (the first extra target).
  const foreign=seen['other tenant administrator'];
  expect(typeof foreign).toBe('object');
  if(typeof foreign!=='string'){
   expect(foreign.view.slice(0,allB.length)).toMatch(/^[0n]+$/);
   expect(foreign.view.slice(allB.length)).toMatch(/^1[0n]{2}$/);
  }
  await owner.client`update access_capability set supported=true,bindings='[{"owner":"draft-workforce-consumer-fixture","operation":"read-write"}]'::jsonb where id in ('workforce.view','workforce.maintain')`;
  const enforced=await expectEquivalent('capability enforced');
  const actor=groupCtx(),before=await withTenant(actor,tx=>accessConfigurationStore.loadCurrent(tx,actor));
  const edit={expectedRevision:before.snapshot.revision,command:{kind:'setOverride' as const,userId:b.adminUserId,capabilityId:'workforce.view',companyId:a1,effect:'deny' as const}};
  const preview=await previewAccessConfiguration(actor,edit,accessConfigurationStore);
  await saveAccessConfiguration(actor,{...edit,previewFingerprint:preview.fingerprint},accessConfigurationStore);
  const denied=await expectEquivalent('explicit deny on the A1 subtree');
  expect(visible(denied['group administrator'])).toBe(visible(enforced['group administrator'])-a1Subtree);
  expect(visible(denied['group administrator'],'maintain')).toBe(visible(enforced['group administrator'],'maintain'));
  await owner.client`update access_capability set supported=false,bindings='[]'::jsonb where id in ('workforce.view','workforce.maintain')`;
 },900_000);


 it('stays identical after a company-tree move, across a future-dated restructure, and inside the granting transaction',async()=>{
  // Move the leaf under Beta: the 7210 triggers recompute in the same transaction.
  await owner.client`update company set parent_company_id=${beta}::uuid where id=${leaf}::uuid`;
  const moved=await expectEquivalent('leaf moved under Beta');
  expect(visible(moved['subtree administrator (A1)'])).toBe(a1Children.length);
  expect(visible(moved['leaf administrator'])).toBe(1);
  await owner.client`update company set parent_company_id=${a1}::uuid where id=${leaf}::uuid`;
  // A restructure published for tomorrow ends the stored window then; on its effective day the stored answer is
  // outside its window, so the previous body serves until the window is recomputed.
  const[run]=await owner.client<{id:string}[]>`insert into company_organisation_run(tenant_id,kind,effective_on,state,company_ids,authority_company_ids,mapping,source_epoch,digest,requested_by,published_at)
   values(${b.tenantId}::uuid,'restructure',${day(1)}::date,'published',${`{${a1}}`}::uuid[],${`{${a1}}`}::uuid[],'{}'::jsonb,0,'fictional-restructure-9170',${b.adminUserId}::uuid,now()) returning id`;
  await owner.client`insert into company_organisation_mapping(run_id,tenant_id,company_id,parent_company_id) values(${run.id}::uuid,${b.tenantId}::uuid,${a1}::uuid,${beta}::uuid)`;
  const dayBefore=await expectEquivalent('restructure published, effective tomorrow');
  await owner.client.begin(async tx=>{
   await tx`alter table company_organisation_run disable trigger user`;
   await tx`update company_organisation_run set effective_on=${day(0)}::date where id=${run.id}::uuid`;
   await tx`alter table company_organisation_run enable trigger user`;
   await tx`update access_company_state set computed_for=${day(-1)}::date,valid_until=${day(0)}::date where tenant_id=${b.tenantId}::uuid`;
  });
  const effective=await expectEquivalent('restructure effective today, stored answer outside its window',false);
  expect(visible(effective['second-tree administrator (Beta)'])).toBe(visible(dayBefore['second-tree administrator (Beta)'])+1+a1Children.length);
  // The comparison recomputes the expired window first (not a difference), and the stored answer serves again.
  const c=await compare();
  expect(c).toMatchObject({step:STEP,windowRefreshed:true,valuesDiffer:0,raisesDiffer:0,storedDiffer:0,trusted:true});
  await expectEquivalent('restructure effective today, window recomputed');
  // Inside the transaction that grants the role: the statement triggers have refreshed the stored rows.
  await set7210('precomputed');await setStep('precomputed');
  try{
   const[u]=await owner.db.insert(s.appUser).values({tenantId:b.tenantId,workosUserId:`fixture_${randomUUID()}`}).returning({id:s.appUser.id});
   const result=await owner.client.begin(async tx=>{
    await tx`insert into role_assignment(tenant_id,app_user_id,role,company_id) values(${b.tenantId}::uuid,${u.id}::uuid,'hr_admin',${level1[1]}::uuid)`;
    await tx`select set_config('app.tenant_id',${b.tenantId},true),set_config('app.user_id',${u.id},true),set_config('app.roles','hr_admin',true),set_config('app.grants',${JSON.stringify([{role:'hr_admin',companyId:level1[1]}])},true)`;
    return tx<{fast:string[];legacy:string[]}[]>`select
     coalesce((select array_agg(c.id::text order by c.id) from company c where c.tenant_id=${b.tenantId}::uuid and app.access_workforce_company(c.id,'workforce.view')),'{}') as fast,
     coalesce((select array_agg(c.id::text order by c.id) from company c where c.tenant_id=${b.tenantId}::uuid and app.access_workforce_company_legacy(c.id,'workforce.view')),'{}') as legacy`;
   });
   expect(result[0].fast).toEqual(result[0].legacy);
   expect(result[0].fast.length).toBe(1+level2.filter((_,i)=>i%9===1).length);
  }finally{await setStep('legacy');}
 },900_000);


 it('serves the stored answer only when the step, 7210 and the tenant all allow it (negative control: a corrupted stored row)',async()=>{
  const group=actors['group administrator'];
  await owner.client`select app.access_effective_company_retrust(${b.tenantId}::uuid)`;
  await stepTrust(true);await set7210('precomputed');
  const cases:[string,()=>Promise<void>,boolean][]=[
   ['step legacy',()=>setStep('legacy'),false],
   ['step shadow',()=>setStep('shadow'),false],
   ['step precomputed',()=>setStep('precomputed'),true],
   ['7210 shadow',()=>set7210('shadow'),false],
   ['7210 legacy',()=>set7210('legacy'),false],
   ['7210 precomputed again',()=>set7210('precomputed'),true],
   ['step untrusted for the tenant',()=>stepTrust(false),false],
   ['step trusted again',()=>stepTrust(true),true],
   ['step trusted, last compared three days ago',()=>stepTrust(true,3),false],
   ['tenant never compared',()=>stepTrust(null),false],
   ['another tenant untrusted only',async()=>{await stepTrust(true);await owner.client`insert into payroll_read_access_tenant(tenant_id,step,trusted,last_compared_at) values(${other.tenantId}::uuid,${STEP},false,now())`;},true],
   ['7210 state untrusted',async()=>{await owner.client`update access_company_state set trusted=false where tenant_id=${b.tenantId}::uuid`;},false],
   ['7210 state trusted, outside its window',async()=>{await owner.client`update access_company_state set trusted=true,computed_for=${day(-2)}::date,valid_until=${day(0)}::date where tenant_id=${b.tenantId}::uuid`;},false],
   ['7210 state inside its window',async()=>{await owner.client`select app.access_effective_company_retrust(${b.tenantId}::uuid)`;},true],
  ];
  const seen:Record<string,boolean>={};
  try{
   for(const[label,apply]of cases){await apply();seen[label]=await servedFromStore(group,leaf);}
  }finally{await owner.client`delete from payroll_read_access_tenant where step=${STEP}`;await setStep('legacy');}
  expect(seen).toEqual(Object.fromEntries(cases.map(([l,,v])=>[l,v])));
 },600_000);


 it('compares every administrator under each sign-in shape; a difference distrusts the tenant and 7210, which then serve the previous body',async()=>{
  await owner.client`select app.access_effective_company_retrust(${b.tenantId}::uuid)`;
  // Independent expectation: users holding hr_admin/super_admin or a stored row, plus at most 20 others; each under
  // all of their assignments, and each assignment alone when they have more than one.
  const people=await owner.client<{id:string;admin:boolean;stored:boolean;n:number}[]>`select u.id::text as id,
    exists(select 1 from role_assignment r where r.app_user_id=u.id and r.role in ('hr_admin','super_admin')) as admin,
    exists(select 1 from access_effective_company e where e.user_id=u.id) as stored,
    (select count(*)::int from role_assignment r where r.app_user_id=u.id) as n
   from app_user u where u.tenant_id=${b.tenantId}::uuid order by u.id`;
  const holders=people.filter(p=>p.admin||p.stored),others=people.filter(p=>!p.admin&&!p.stored).slice(0,20);
  const compared=[...holders,...others];
  const claimSets=compared.reduce((t,p)=>t+1+(p.n>1?p.n:0),0);
  expect(holders.length).toBeGreaterThanOrEqual(8);
  expect(compared.some(p=>p.n>1)).toBe(true);
  const clean=await compare();
  expect(clean).toMatchObject({step:STEP,users:compared.length,claimSets,evaluations:claimSets*2*(allB.length+3),valuesDiffer:0,raisesDiffer:0,storedDiffer:0,trusted:true});
  // The nightly check reaches this step's comparison through the generic one once it is out of 'legacy'.
  await setStep('shadow');
  try{
   const lines:string[]=[];
   const run=await payrollReadAccessCheck(owner.db,l=>lines.push(l));
   expect(run).toMatchObject({stepsCompared:1,comparisonsFailed:0,comparisonsDiffering:0,untrusted:0});
   expect(payrollReadAccessExitCode(run)).toBe(0);
   // Corrupt one stored row (a writer bypassing maintenance): 7210's verification and the comparison both count it,
   // and the tenant's step and its 7210 state are distrusted.
   await owner.client`delete from access_effective_company where tenant_id=${b.tenantId}::uuid and user_id=${b.adminUserId}::uuid and capability='workforce.view' and company_id=${root}::uuid`;
   const nightly=await payrollReadAccessCheck(owner.db,l=>lines.push(l));
   expect(nightly).toMatchObject({comparisonsDiffering:1,untrusted:1});
   expect(payrollReadAccessExitCode(nightly)).toBe(3);
   expect(lines.join('\n')).toMatch(/DIFFERENCE step=workforce_company_access tenant=[0-9a-f-]+ users=\d+ values=[1-9]\d* raises=0/);
   const[t]=await owner.client<{trusted:boolean;n:number;state:boolean}[]>`select x.trusted,x.last_difference_count::int as n,
    (select s.trusted from access_company_state s where s.tenant_id=x.tenant_id) as state
    from payroll_read_access_tenant x where x.tenant_id=${b.tenantId}::uuid and x.step=${STEP}`;
   expect(t.trusted).toBe(false);expect(t.n).toBeGreaterThanOrEqual(1);expect(t.state).toBe(false);
   // Untrusted: even in 'precomputed' the corrupted row is not served.
   await set7210('precomputed');await setStep('precomputed');
   const group=actors['group administrator'];
   const served=await withTenant(group,tx=>tx.execute<{v:boolean}>(sql`select app.access_workforce_company(${root}::uuid,'workforce.view') as v`));
   expect(served[0].v).toBe(true);
   // The generic re-trust refuses while the difference remains, and trusts after the stored rows are repaired.
   const refused=await retrust();
   expect(refused).toMatchObject({step:STEP,trusted:false,storedDiffer:1});
   expect(refused.valuesDiffer).toBeGreaterThanOrEqual(1);
   await owner.client`select app.access_effective_company_retrust(${b.tenantId}::uuid)`;
   const repaired=await retrust();
   expect(repaired).toMatchObject({step:STEP,trusted:true,valuesDiffer:0,raisesDiffer:0,storedDiffer:0});
   await expectEquivalent('re-trusted after repair');
  }finally{await setStep('legacy');await owner.client`delete from payroll_read_access_tenant where step=${STEP}`;}
 },900_000);


 it('holds a deterministic per-call buffer bound (the previous body fails it), and times a per-row reader at scale (POLICY_TIMING_9170)',async()=>{
  const BOUND_MISS=14,BOUND_HIT=32;
  /** Shared buffers per call over all 70 companies, second run (the first warms the function's cached plan). */
  const perCall=async(ctx:SessionContext)=>withTenant(ctx,async tx=>{
   const q=sql`explain (analyze, buffers, format json) select count(*) filter (where app.access_workforce_company(t.id,'workforce.view')) from unnest(${pgArray(allB)}::uuid[]) t(id)`;
   await tx.execute(q);
   const[r]=await tx.execute<{'QUERY PLAN':[{Plan:Record<string,number>;'Execution Time':number}]}>(q);
   const p=r['QUERY PLAN'][0];
   return{buffers:(p.Plan['Shared Hit Blocks']+p.Plan['Shared Read Blocks'])/allB.length,us:Math.round(p['Execution Time']*1000/allB.length)};
  });
  /** A reader that calls the function once per row, as 42 callers do: the fixture's 1,000 employments joined to their
   * people, under row security as the application role. Second run; its count read separately. */
  const reader=async(ctx:SessionContext)=>withTenant(ctx,async tx=>{
   const body=sql`from employment e join person p on p.id=e.person_id where app.access_workforce_company(e.company_id,'workforce.view')`;
   const q=sql`explain (analyze, buffers, format json) select count(*) ${body}`;
   await tx.execute(q);
   const[r]=await tx.execute<{'QUERY PLAN':[{Plan:Record<string,number>;'Execution Time':number}]}>(q);
   const[c]=await tx.execute<{n:number}>(sql`select count(*)::int as n ${body}`);
   const p=r['QUERY PLAN'][0];
   return{rows:c.n,ms:Math.round(p['Execution Time']*10)/10,buffers:p.Plan['Shared Hit Blocks']+p.Plan['Shared Read Blocks']};
  });
  await owner.client`select app.access_effective_company_retrust(${b.tenantId}::uuid)`;
  await set7210('precomputed');
  const personas={'group administrator':actors['group administrator'],'leaf administrator':actors['leaf administrator'],'employee':actors['employee'],'manager':actors['manager']};
  const legacy:Record<string,{buffers:number;us:number}>={},fast:Record<string,{buffers:number;us:number}>={};
  for(const[label,ctx]of Object.entries(personas))legacy[label]=await perCall(ctx);
  const readerLegacy=await reader(actors['group administrator']);
  await stepTrust(true);await setStep('precomputed');
  let readerFast:Awaited<ReturnType<typeof reader>>;
  try{
   expect(await servedFromStore(actors['group administrator'],root)).toBe(true);
   for(const[label,ctx]of Object.entries(personas))fast[label]=await perCall(ctx);
   // Diagnostic only (not for merge): is the per-call count moved by concurrent activity (visibility, heap fetches)?
   // Repeated measurements, each with the inner reads' plans, the tables' visibility and the cluster's activity.
   const TABLES=['access_effective_company','access_company_closure','payroll_read_access_control','payroll_read_access_tenant','access_precompute_control','access_company_state'];
   let vis=false;
   try{await owner.client.unsafe('create extension if not exists pg_visibility');vis=true;}catch(err){console.log(`DIAG_9170_NOVIS ${(err as Error).message}`);}
   const walk=(node:Record<string,unknown>,out:Record<string,unknown>[])=>{
    out.push({node:node['Node Type'],rel:node['Relation Name']??null,index:node['Index Name']??null,loops:node['Actual Loops'],
     heapFetches:node['Heap Fetches']??null,hit:node['Shared Hit Blocks'],read:node['Shared Read Blocks']});
    for(const c of (node['Plans'] as Record<string,unknown>[]|undefined)??[])walk(c,out);
    return out;
   };
   const inner=async()=>owner.withTenant(actors['group administrator'],async tx=>{
    const plan=async(q:ReturnType<typeof sql>)=>{
     const[r]=await tx.execute<{'QUERY PLAN':[{Plan:Record<string,unknown>}]}>(q);
     return walk(r['QUERY PLAN'][0].Plan,[]);
    };
    return{
     lookup:await plan(sql`explain (analyze,buffers,format json) select count(*) from unnest(${pgArray(allB)}::uuid[]) t(id) where exists(select 1 from public.access_effective_company e
      where e.tenant_id=app.current_tenant_id() and e.user_id=app.current_user_id() and e.capability='workforce.view' and e.company_id=t.id
      and exists(select 1 from app.current_grants() g where g.role=any(e.roles) and (g.company_id is null or exists(select 1 from public.access_company_closure k
       where k.tenant_id=e.tenant_id and k.ancestor_id=g.company_id and k.descendant_id=e.company_id))))`),
     gates:await plan(sql`explain (analyze,buffers,format json) select count(*) from unnest(${pgArray(allB)}::uuid[]) t(id) where
      exists(select 1 from public.payroll_read_access_control x where x.step='workforce_company_access' and x.mode='precomputed')
      and exists(select 1 from public.payroll_read_access_tenant x where x.tenant_id=app.current_tenant_id() and x.step='workforce_company_access' and x.trusted and x.last_compared_at>now()-interval '2 days')
      and exists(select 1 from public.access_precompute_control x where x.singleton and x.mode='precomputed')
      and exists(select 1 from public.access_company_state x where x.tenant_id=app.current_tenant_id() and x.trusted)`),
    };
   });
   const visibility=async()=>{
    const out:Record<string,unknown>[]=[];
    for(const t of TABLES){
     const[c]=await owner.client<{pages:number;allvis:number;size:string;dead:number;live:number;av:string|null}[]>`select c.relpages::int as pages,c.relallvisible::int as allvis,
      pg_relation_size(c.oid)::text as size,s.n_dead_tup::int as dead,s.n_live_tup::int as live,greatest(s.last_autovacuum,s.last_vacuum,s.last_autoanalyze)::text as av
      from pg_class c join pg_stat_user_tables s on s.relid=c.oid where c.oid=${'public.'+t}::regclass`;
     let map:unknown=null;
     if(vis)map=(await owner.client.unsafe(`select all_visible::int as all_visible,all_frozen::int as all_frozen from pg_visibility_map_summary('public.${t}'::regclass)`))[0];
     out.push({t,...c,map});
    }
    return out;
   };
   const activity=async()=>owner.client<{db:string|null;type:string;state:string|null;wait:string|null;q:string}[]>`select datname as db,backend_type as type,state,
    coalesce(wait_event_type||':'||wait_event,'') as wait,left(regexp_replace(query,'\s+',' ','g'),90) as q from pg_stat_activity where pid<>pg_backend_pid()
    and (state is distinct from 'idle' or backend_type<>'client backend') and backend_type not in ('checkpointer','background writer','walwriter','logical replication launcher','archiver')`;
   for(let round=0;round<8;round++){
    const before=await activity();
    const[group,during]=await Promise.all([perCall(actors['group administrator']),new Promise(r=>setTimeout(r,5)).then(activity)]);
    console.log(`DIAG_9170_ROUND ${JSON.stringify({round,group,inner:await inner(),visibility:await visibility(),activityBefore:before,activityDuring:during})}`);
    await new Promise(r=>setTimeout(r,1500));
   }
   readerFast=await reader(actors['group administrator']);
  }finally{await setStep('legacy');}
  console.log(`[access-workforce-company] per call (shared buffers, µs) legacy ${JSON.stringify(legacy)} fast ${JSON.stringify(fast)}`);
  console.log(`POLICY_TIMING_9170 ${JSON.stringify({reader:'employment join person, group administrator',legacy:readerLegacy,fast:readerFast})}`);
  // A session with no row for the company (69 of the leaf administrator's 70, all of a non-administrator's) is one
  // lookup; a covered company adds the session checks.
  for(const label of ['leaf administrator','employee','manager'])expect(fast[label].buffers,label).toBeLessThanOrEqual(BOUND_MISS);
  expect(fast['group administrator'].buffers).toBeLessThanOrEqual(BOUND_HIT);
  // Negative control: the same measurement of the previous body exceeds the bound for an administrator whose scope
  // excludes most companies (a non-administrator's previous answer is already cheap, so it does not discriminate).
  expect(legacy['leaf administrator'].buffers).toBeGreaterThan(BOUND_MISS);
  // The per-row reader: the same rows, and no slower than the previous body (it re-derives the role scope per row).
  expect(readerFast.rows).toBe(readerLegacy.rows);
  expect(readerLegacy.rows).toBeGreaterThan(900);
  expect(readerFast.ms).toBeLessThan(readerLegacy.ms);
 },600_000);

 it('costs no more than the previous body for a caller re-planned per row, in either mode and with generic plans (the single-statement body fails it)',async()=>{
  // Policies and helpers that call the function from their own per-row executor (personnel_posting's read rule through
  // app.access_workforce_employment) plan its body on every call. The single SQL statement first built for this step
  // (both branches in one CASE) was planned whole each time and cost 40-55% more per call with the step off; it timed
  // out a 1,000-posting contract test under load. Each measurement: 300 calls of app.access_workforce_employment from a
  // PL/pgSQL loop over fixture employments, as the application role, best of five alternated runs.
  const LEGACY_RATIO=1.15,SERVED_RATIO=0.6;
  const ids=(await owner.client<{id:string}[]>`select e.id::text as id from employment e where e.tenant_id=${b.tenantId}::uuid order by e.id limit 300`).map(r=>r.id);
  expect(ids).toHaveLength(300);
  const loopSql=`do $loop$ declare t0 timestamptz:=clock_timestamp(); v int:=0; r uuid; begin
    foreach r in array '${pgArray(ids)}'::uuid[] loop if app.access_workforce_employment(r,'workforce.view') then v:=v+1; end if; end loop;
    perform set_config('aihr.loop_ms',extract(epoch from clock_timestamp()-t0)::text,true); perform set_config('aihr.loop_visible',v::text,true); end $loop$`;
  const loop=(ctx:SessionContext,planCache:'auto'|'force_generic_plan')=>withTenant(ctx,async tx=>{
   await tx.execute(sql.raw(`set local plan_cache_mode=${planCache}`));
   await tx.execute(sql.raw(loopSql));
   const[x]=await tx.execute<{ms:string;visible:string}>(sql`select current_setting('aihr.loop_ms') as ms,current_setting('aihr.loop_visible') as visible`);
   return{ms:Number(x.ms)*1000,visible:Number(x.visible)};
  });
  const[installed]=await owner.client<{def:string}[]>`select pg_get_functiondef('app.access_workforce_company(uuid,text)'::regprocedure) as def`;
  const[legacyDef]=await owner.client<{def:string}[]>`select pg_get_functiondef('app.access_workforce_company_legacy(uuid,text)'::regprocedure) as def`;
  const[srcs]=await owner.client<{l:string;f:string}[]>`select (select prosrc from pg_proc where oid='app.access_workforce_company_legacy(uuid,text)'::regprocedure) as l,
   (select prosrc from pg_proc where oid='app.access_workforce_company_fast(uuid,text)'::regprocedure) as f`;
  const previous=legacyDef.def.replace('FUNCTION app.access_workforce_company_legacy(','FUNCTION app.access_workforce_company(');
  expect(previous).not.toBe(legacyDef.def);
  const rest=(src:string)=>src.slice(HEAD.length,-2);
  const tag='$single'+'$';
  const singleStatement=`CREATE OR REPLACE FUNCTION app.access_workforce_company(p_company uuid,p_capability text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS ${tag}${HEAD}CASE\n  WHEN ${SERVES}\n  THEN ${rest(srcs.f)}\n  ELSE ${rest(srcs.l)} END;\n${tag}`;
  const bodies={installed:installed.def,previous,single:singleStatement};
  type Best=Record<string,{ms:number;visible:number}>;
  /** Best of five, every variant alternated within each round so that load affects them alike; the installed body is
   * restored after. A variant is a body, or the installed body under forced generic plans ('generic'). */
  const measure=async(ctx:SessionContext,names:(keyof typeof bodies|'generic')[])=>{
   const best:Best={};
   try{
    for(let round=0;round<5;round++)for(const name of names){
     await owner.client.unsafe(bodies[name==='generic'?'installed':name]).simple();
     const plan=name==='generic'?'force_generic_plan':'auto';
     await loop(ctx,plan);
     const m=await loop(ctx,plan);
     if(!best[name]||m.ms<best[name].ms)best[name]=m;
    }
   }finally{await owner.client.unsafe(installed.def).simple();}
   return best;
  };
  const leaf=actors['leaf administrator'],group=actors['group administrator'];
  await owner.client`select app.access_effective_company_retrust(${b.tenantId}::uuid)`;
  await set7210('precomputed');
  const off={leaf:await measure(leaf,['installed','generic','previous','single']),group:await measure(group,['installed','previous','single'])};
  await stepTrust(true);await setStep('precomputed');
  let on:{leaf:Best;group:Best};
  try{
   expect(await servedFromStore(group,root)).toBe(true);
   on={leaf:await measure(leaf,['installed','generic','previous']),group:await measure(group,['installed','previous'])};
  }finally{await setStep('legacy');}
  const[after]=await owner.client<{def:string}[]>`select pg_get_functiondef('app.access_workforce_company(uuid,text)'::regprocedure) as def`;
  expect(after.def).toBe(installed.def);
  console.log(`[access-workforce-company] re-planned per row, ms per 300 calls: off ${JSON.stringify(off)} served ${JSON.stringify(on)}`);
  for(const persona of ['leaf','group'] as const){
   // The same answers whichever body runs.
   expect(new Set(Object.values(off[persona]).map(m=>m.visible)).size,persona).toBe(1);
   expect(new Set(Object.values(on[persona]).map(m=>m.visible)).size,persona).toBe(1);
   expect(off[persona].installed.ms,persona).toBeLessThanOrEqual(off[persona].previous.ms*LEGACY_RATIO);
   expect(on[persona].installed.ms,persona).toBeLessThanOrEqual(on[persona].previous.ms*SERVED_RATIO);
   // Negative control: the single-statement body exceeds the bound the installed body meets.
   expect(off[persona].single.ms,persona).toBeGreaterThan(off[persona].previous.ms*LEGACY_RATIO);
  }
  // Not vacuous: the group administrator sees every employment, the leaf administrator only its company's.
  const[live]=await owner.client<{n:number}[]>`select count(*)::int as n from employment e where e.id=any(${pgArray(ids)}::uuid[]) and e.voided_at is null and e.import_pending_attempt_id is null`;
  expect(live.n).toBeGreaterThan(250);
  expect(off.group.installed.visible).toBe(live.n);
  expect(off.leaf.installed.visible).toBeLessThan(300);
  // Generic plans: PL/pgSQL switches to them after five executions under plan_cache_mode=auto, and the application's
  // prepared reads force them. Forced generic, either branch meets the same bound as under auto, against the previous
  // body (the answers agree above). Generic against auto is about 1.0 by construction, so that ratio is only logged:
  // as a bound it would sit inside the noise of a shared runner (a single run under load measured 1.21).
  expect(off.leaf.generic.ms).toBeLessThanOrEqual(off.leaf.previous.ms*LEGACY_RATIO);
  expect(on.leaf.generic.ms).toBeLessThanOrEqual(on.leaf.previous.ms*SERVED_RATIO);
  console.log(`[access-workforce-company] forced generic / auto: off ${(off.leaf.generic.ms/off.leaf.installed.ms).toFixed(3)} served ${(on.leaf.generic.ms/on.leaf.installed.ms).toFixed(3)}`);
 },900_000);
});
