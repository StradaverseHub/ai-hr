/**
 * ADR 0181 Release B fix C (migration 7760): the employment_rls administration arm (can_admin_payroll_for and
 * can_admin_perfcomp_for on every row outside the visible set) asked once per statement, inert behind its own step of
 * the 7460 read switch ('employment_admin_companies').
 *
 * Fixture: test/access-visible-employment-fixture.ts (70 fictional companies in a three-level tree, 1,000 employments,
 * an administrative tree, departments and assignments, a person with two employments in different companies, a voided
 * and an import-pending employment) with its actors (group, subtree, leaf, second-tree and super administrators, both-role
 * holders, claims narrower and wider than the grant, archived and login-blocked administrators, group-wide Payroll and
 * performance-and-compensation partners, line managers and department heads at several depths, an employee), plus:
 * an administrator of three companies in different trees (one with children), a company-scoped Payroll partner (A1 and
 * its children), a company-scoped performance-and-compensation partner (Beta) and an agent principal; and three
 * re-parented companies: one moved by its parent column, one by a published organisation run effective today (into the
 * three-company administrator's A2 subtree) and one by a run effective tomorrow (still under A2 today).
 *
 * Proves, for every actor, with 7240 legacy and precomputed: the same employment, person and assignment rows in the same
 * order, the same visible sets, the same picker page and the same point-read rows, step legacy against step
 * precomputed; the same main plan tree and row estimates (InitPlans and policy sub-plans aside) for the employment,
 * employment-person, assignment and person reads; per-row legacy calls replaced by a per-company map (call counts and
 * buffers, from EXPLAIN (ANALYZE, BUFFERS)); a clean every-user comparison and the legacy fallback for an untrusted
 * tenant; and no write-path maintenance. Fictional data only; expectations come from the fixture, never the readers.
 */
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {performance} from 'node:perf_hooks';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import {owner} from './harness';
import {a1,beta,betaChild,leaf,level1,level2,teardownFixture} from './access-effective-company-fixture';
import {actors,b,buildVisibilityFixture,day,observe,setMode as setVisibilityMode,settle} from './access-visible-employment-fixture';
import {asApp,calls,median,must,plain,setStepMode} from './helpers/payroll-read-access';

const STEP='employment_admin_companies';
/** The legacy functions the arm calls per row that PostgreSQL cannot inline (so pg_stat_xact_user_functions counts them). */
const LEGACY_FNS=['has_role_for','is_company_descendant','company_org_descendant_for_tenant'];
const COMPANY_SCOPED=['three-company administrator','subtree administrator (A1)','leaf administrator','second-tree administrator (Beta)',
 'company Payroll partner (A1)','company performance partner (Beta)'];

async function grantUser(roles:[string,string|null][]):Promise<SessionContext>{
 const[u]=await owner.client<{id:string}[]>`insert into app_user(tenant_id,workos_user_id) values(${b.tenantId}::uuid,${'fixture_'+randomUUID()}) returning id::text`;
 for(const [role,company] of roles)await owner.client`insert into role_assignment(tenant_id,app_user_id,role,company_id) values(${b.tenantId}::uuid,${u.id}::uuid,${role},${company}::uuid)`;
 return{tenantId:b.tenantId,userId:u.id,roles:[...new Set(roles.map(r=>r[0]))],grants:roles.map(([role,companyId])=>({role,companyId}))} as SessionContext;
}

beforeAll(async()=>{
 await buildVisibilityFixture();
 actors['three-company administrator']=await grantUser([['hr_admin',level1[1]],['hr_admin',leaf],['hr_admin',betaChild]]);
 actors['company Payroll partner (A1)']=await grantUser([['payroll_partner',a1]]);
 actors['company performance partner (Beta)']=await grantUser([['performance_comp_partner',beta]]);
 actors['agent principal']={tenantId:b.tenantId,agent:{principalId:randomUUID(),enablements:[]}} as SessionContext;
 // Re-parented companies: the maps must read the parent the legacy company-tree walk reads.
 const moved=level2[3],mappedToday=level2[4],mappedTomorrow=level2[10];
 await owner.client`update company set parent_company_id=${beta}::uuid where id=${moved}::uuid`;
 for(const [company,parent] of [[mappedToday,level1[1]],[mappedTomorrow,beta]] as const){
  const[run]=await owner.client<{id:string}[]>`insert into company_organisation_run(tenant_id,kind,effective_on,state,company_ids,authority_company_ids,mapping,source_epoch,digest,requested_by,published_at)
   values(${b.tenantId}::uuid,'restructure',${day(1)}::date,'published',${`{${company}}`}::uuid[],${`{${company}}`}::uuid[],'{}'::jsonb,0,${'fictional-'+company},${b.adminUserId}::uuid,now()) returning id`;
  await owner.client`insert into company_organisation_mapping(run_id,tenant_id,company_id,parent_company_id) values(${run.id}::uuid,${b.tenantId}::uuid,${company}::uuid,${parent}::uuid)`;
  if(company===mappedToday)await owner.client.begin(async tx=>{
   await tx`alter table company_organisation_run disable trigger user`;
   await tx`update company_organisation_run set effective_on=${day(0)}::date where id=${run.id}::uuid`;
   await tx`alter table company_organisation_run enable trigger user`;
  });
 }
 // Independent check of the fixture: the walk the legacy functions use sees each move.
 const[walk]=await owner.client<{moved:boolean;today:boolean;tomorrow:boolean}[]>`select
  app.company_org_descendant_for_tenant(${b.tenantId}::uuid,${moved}::uuid,${beta}::uuid) as moved,
  app.company_org_descendant_for_tenant(${b.tenantId}::uuid,${mappedToday}::uuid,${level1[1]}::uuid) as today,
  app.company_org_descendant_for_tenant(${b.tenantId}::uuid,${mappedTomorrow}::uuid,${level1[1]}::uuid) as tomorrow`;
 expect(walk).toEqual({moved:true,today:true,tomorrow:true});
 await owner.client`analyze company,person,employment,assignment,department,reporting_line,app_user,role_assignment`;
},900_000);
afterAll(async()=>{try{await setStepMode(STEP,'legacy');await owner.client`delete from payroll_read_access_tenant where step=${STEP}`;}finally{await teardownFixture();}});

/** What one actor reads through employment row security, in its own order. */
async function look(ctx:SessionContext){
 const pointRead=await settle(()=>withTenant(ctx,async tx=>{
  await tx.execute(sql`select set_config('app.bank_import_point_read','on',true)`);
  return(await tx.execute<{id:string}>(sql`select id::text as id from employment where company_id in (${leaf}::uuid,${beta}::uuid) order by id`)).map(r=>r.id);
 }));
 const joined=await settle(()=>withTenant(ctx,async tx=>(await tx.execute<{id:string}>(sql`select e.id::text as id from employment e join person p on p.id=e.person_id order by p.full_name,e.id`)).map(r=>r.id)));
 return plain({...await observe(ctx),pointRead,joined});
}
async function lookAll(){const out:Record<string,unknown>={};for(const [label,ctx] of Object.entries(actors))out[label]=await look(ctx);return out;}

/** The main plan tree: node types, relations, join types and row estimates, without InitPlans or policy sub-plans. */
type PlanNode={'Node Type':string;'Relation Name'?:string;'Plan Rows':number;'Parent Relationship'?:string;'Join Type'?:string;Plans?:PlanNode[]};
const tree=(node:PlanNode):unknown=>({type:node['Node Type'],rel:node['Relation Name']??null,join:node['Join Type']??null,rows:node['Plan Rows'],
 children:(node.Plans??[]).filter(c=>c['Parent Relationship']!=='InitPlan'&&c['Parent Relationship']!=='SubPlan').map(tree)});
const QUERIES:Record<string,ReturnType<typeof sql>>={
 employment:sql`select id from employment order by id`,
 count:sql`select count(*) from employment`,
 employmentPerson:sql`select e.id from employment e join person p on p.id=e.person_id order by p.full_name,e.id`,
 assignment:sql`select a.id from assignment a join employment e on e.id=a.employment_id where a.valid_to is null order by e.employee_code`,
 person:sql`select id from person order by id`,
};
async function plans(ctx:SessionContext){
 const out:Record<string,{tree:unknown;text:string;cost:number;noNestLoop:number;noHashJoin:number}>={};
 for(const [name,q] of Object.entries(QUERIES))out[name]=must(await asApp(ctx,'1',async tx=>{
  const explain=async()=>(await tx.execute<{'QUERY PLAN':{Plan:PlanNode&{'Total Cost':number}}[]}>(sql`explain (format json) ${q}`))[0]['QUERY PLAN'][0].Plan;
  const plan=await explain();
  // The competing join's cost in this mode, so a changed choice shows its margin.
  await tx.execute(sql`set local enable_nestloop=off`);const noNestLoop=(await explain())['Total Cost'];await tx.execute(sql`set local enable_nestloop=on`);
  await tx.execute(sql`set local enable_hashjoin=off`);const noHashJoin=(await explain())['Total Cost'];await tx.execute(sql`set local enable_hashjoin=on`);
  return{tree:tree(plan),text:JSON.stringify(plan),cost:plan['Total Cost'],noNestLoop,noHashJoin};
 }));
 return out;
}

type Cost={calls:number;buffers:number;ms:number;rows:number};
/** One EXPLAIN (ANALYZE, BUFFERS) of q as the application role. warm: the identical statement runs first in the same
 * transaction (so on the same backend) and only the second run is measured, its catalog, relation and function-plan
 * caches already filled; a cold backend (a new pooled connection, or a cache reset when other sessions' catalog changes
 * overflow the invalidation queue) otherwise adds thousands of catalog buffers to whichever arm meets it. Nothing else
 * carries over: the maps' InitPlan and every policy function run again for the measured statement. */
async function cost(ctx:SessionContext,q:ReturnType<typeof sql>,warm=false):Promise<Cost>{
 return must(await asApp(ctx,'1',async tx=>{
  if(warm)await tx.execute(sql`explain (analyze, buffers, format json) ${q}`);
  const before=await calls(tx,LEGACY_FNS);
  const[row]=await tx.execute<{'QUERY PLAN':{Plan:{'Actual Rows':number;'Shared Hit Blocks'?:number;'Shared Read Blocks'?:number};'Execution Time':number}[]}>(sql`explain (analyze, buffers, format json) ${q}`);
  const p=row['QUERY PLAN'][0];
  return{calls:(await calls(tx,LEGACY_FNS))-before,buffers:(p.Plan['Shared Hit Blocks']??0)+(p.Plan['Shared Read Blocks']??0),ms:p['Execution Time'],rows:p.Plan['Actual Rows']};
 }));
}

/** The cheapest of five warm runs, judged by buffers. The statement's own buffers are the same on every run; what differs is
 * a catalog cache reset between the warm call and the measured one (other sessions' catalog changes), which only ever adds.
 * Seen 25 December 2026: 4,458 in one run where two earlier full gates read 2,310. The limits are unchanged. */
async function warmCost(ctx:SessionContext,q:ReturnType<typeof sql>):Promise<Cost>{
 let best=await cost(ctx,q,true);
 for(let i=1;i<5;i++){const run=await cost(ctx,q,true);expect(run.rows).toBe(best.rows);if(run.buffers<best.buffers)best=run;}
 return best;
}

describe('employment administration once per statement (7760)',()=>{
 it('installs inert: the step legacy, employment_rls as its legacy pieces, the arms executable by the application role only',async()=>{
  expect(await owner.client`select mode from payroll_read_access_control where step=${STEP}`).toEqual([{mode:'legacy'}]);
  const pieces=await owner.client<{t:string;p:string;n:number}[]>`select table_name as t,policy_name as p,count(*)::int as n from payroll_read_access_fragment where step=${STEP} group by 1,2`;
  expect(pieces).toEqual([{t:'employment',p:'employment_rls',n:1}]);
  const[q]=await owner.client<{q:string}[]>`select pg_get_expr(polqual,polrelid) as q from pg_policy where polrelid='public.employment'::regclass and polname='employment_rls'`;
  expect(q.q).toContain('app.can_admin_perfcomp_for(company_id)');expect(q.q).not.toContain('_arm(');
  const[ok]=await owner.client<{ok:boolean}[]>`select app.payroll_read_access_installed_as('employment','employment_rls',app.payroll_read_access_policy_text('employment','employment_rls',null)) as ok`;
  expect(ok.ok).toBe(true);
  const fns=await owner.client<{fn:string;app:boolean;pub:boolean}[]>`select p.oid::regprocedure::text as fn,has_function_privilege('ai_hr_app',p.oid,'EXECUTE') as app,
   exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0 and a.privilege_type='EXECUTE') as pub
   from pg_proc p where p.pronamespace='app'::regnamespace and p.proname in ('employment_admin_maps','employment_admin_arm') order by 1`;
  expect(fns).toEqual([
   {fn:'app.employment_admin_arm(uuid,jsonb)',app:true,pub:false},
   {fn:'app.employment_admin_maps(boolean)',app:true,pub:false},
  ]);
 });

 it('pins the functions the maps re-derive (a change to any of them must revisit app.employment_admin_maps)',async()=>{
  const migration=readFileSync('db/migrations/7760_employment_admin_companies.sql','utf8');
  const pinned=[...migration.matchAll(/\('(app\.[a-z_]+\([a-z_,]*\))','([0-9a-f]{32})'/g)].map(m=>({fn:m[1],md5:m[2]}));
  expect(pinned.map(p=>p.fn).sort()).toEqual(['app.can_admin_payroll_for(uuid)','app.can_admin_perfcomp_for(uuid)','app.company_org_descendant_for_tenant(uuid,uuid,uuid)',
   'app.company_org_parent_for_tenant(uuid,uuid)','app.current_grants()','app.grants_have_role_for(jsonb,text,uuid)','app.has_role_for(text,uuid)','app.is_admin_for(uuid)',
   'app.is_company_descendant(uuid,uuid)','app.payroll_read_access_on(text)']);
  // 9620 rewrote three of them (same answers, its own equivalence test) and kept their 7760 bytes as app.<name>_legacy.
  const rewritten=['app.is_admin_for(uuid)','app.can_admin_payroll_for(uuid)','app.has_role_for(text,uuid)'];
  for(const p of pinned){
   const fn=rewritten.includes(p.fn)?p.fn.replace('(','_legacy('):p.fn;
   const[row]=await owner.client<{md5:string}[]>`select md5(prosrc) as md5 from pg_proc where oid=to_regprocedure(${fn})`;
   expect(row?.md5,p.fn).toBe(p.md5);
  }
 });

 it('reads the same rows, order, visible sets, picker page and point reads for every actor, with 7240 legacy and precomputed',async()=>{
  for(const visibility of ['legacy','precomputed'] as const){
   await setVisibilityMode(visibility);
   await setStepMode(STEP,'legacy');
   let t=performance.now();const before=await lookAll();const legacyMs=performance.now()-t;
   await setStepMode(STEP,'precomputed');
   t=performance.now();const after=await lookAll();const switchedMs=performance.now()-t;
   await setStepMode(STEP,'legacy');
   for(const label of Object.keys(before))expect(after[label],`7240 ${visibility} · ${label}`).toEqual(before[label]);
   // Independent expectations: the fixture's administrators see the group or their subtree, partners see their scope.
   const rows=(label:string)=>{const r=(before[label] as {raw:{employment?:string[]}}).raw;return r.employment?r.employment.length:-1;};
   expect(rows('group administrator')).toBeGreaterThanOrEqual(1000);
   expect(rows('three-company administrator')).toBeGreaterThan(0);
   expect(rows('company Payroll partner (A1)')).toBeGreaterThan(0);
   expect(rows('company performance partner (Beta)')).toBeGreaterThan(0);
   expect(rows('three-company administrator')).toBeLessThan(rows('group administrator'));
   console.info('EMPLOYMENT_ADMIN_COMPANIES_EQUIVALENCE',JSON.stringify({visibility,actors:Object.keys(before).length,legacyMs:Math.round(legacyMs),switchedMs:Math.round(switchedMs)}));
  }
  await setVisibilityMode('legacy');
 },1_800_000);

 it('keeps the main plan tree and its row estimates for the employment, person and assignment reads',async()=>{
  const who=['group administrator','three-company administrator','leaf administrator','company Payroll partner (A1)','company performance partner (Beta)','manager EQ1','employee'];
  const differences:string[]=[];
  for(const label of who){
   await setStepMode(STEP,'legacy');const before=await plans(actors[label]);
   await setStepMode(STEP,'precomputed');const after=await plans(actors[label]);
   await setStepMode(STEP,'legacy');
   console.info('EMPLOYMENT_ADMIN_COMPANIES_PLAN_COSTS',JSON.stringify({actor:label,costs:Object.fromEntries(Object.keys(QUERIES).map(n=>[n,{legacy:[before[n].cost,before[n].noNestLoop,before[n].noHashJoin],precomputed:[after[n].cost,after[n].noNestLoop,after[n].noHashJoin]}]))}));
   for(const name of Object.keys(QUERIES))if(JSON.stringify(after[name].tree)!==JSON.stringify(before[name].tree)){
    differences.push(`${label} · ${name}`);
    console.info('EMPLOYMENT_ADMIN_COMPANIES_PLAN_DIFF',JSON.stringify({actor:label,query:name,legacy:before[name].text,precomputed:after[name].text}));
   }
  }
  expect(differences).toEqual([]);
 },900_000);

 it('replaces the per-row legacy calls by a per-company map: fewer calls and buffers, no slower (EXPLAIN ANALYZE, 7760)',async()=>{
  const count=sql`select count(*) from employment`;
  const report:Record<string,unknown>={};
  for(const label of [...COMPANY_SCOPED,'group administrator','employee']){
   const ctx=actors[label];
   const measure=async(mode:'legacy'|'precomputed')=>{await setStepMode(STEP,mode);await cost(ctx,count);const runs:Cost[]=[];for(let i=0;i<5;i++)runs.push(await cost(ctx,count));return runs;};
   const legacy=await measure('legacy'),switched=await measure('precomputed');
   await setStepMode(STEP,'legacy');
   const l=legacy[0],s=switched[0];
   report[label]={legacy:{calls:l.calls,buffers:l.buffers,ms:median(legacy.map(r=>r.ms)),rows:l.rows},precomputed:{calls:s.calls,buffers:s.buffers,ms:median(switched.map(r=>r.ms)),rows:s.rows}};
   expect(s.rows,label).toBe(l.rows);
   // Deterministic: calls and buffers do not depend on the runner. Timing is a loose ceiling only.
   expect(s.calls,`${label} calls`).toBeLessThanOrEqual(l.calls);
   if(COMPANY_SCOPED.includes(label)){
    // A company-scoped grant reaches the arm on every row outside its visible set: legacy calls grow with rows.
    expect(l.calls,`${label} legacy calls are per row`).toBeGreaterThan(500);
    expect(s.calls*5,`${label} calls per company, not per row`).toBeLessThan(l.calls);
    expect(s.buffers,`${label} buffers`).toBeLessThan(l.buffers);
   }
   expect(median(switched.map(r=>r.ms)),`${label} execution`).toBeLessThanOrEqual(median(legacy.map(r=>r.ms))*1.25+25);
  }
  // One statement reading a single row outside the visible set pays for the map once: bounded by the companies the
  // grants reach, never by every company with every legacy function (deterministic buffers). Both arms are measured
  // after an identical warm call, so both are compared equally warm.
  const other=(await owner.client<{id:string}[]>`select id::text from employment where tenant_id=${b.tenantId}::uuid and company_id=${a1}::uuid order by id limit 1`)[0].id;
  const single=sql`select id from employment where id=${other}::uuid`;
  for(const label of ['three-company administrator','company performance partner (Beta)']){
   await setStepMode(STEP,'legacy');const l=await warmCost(actors[label],single);
   await setStepMode(STEP,'precomputed');const s=await warmCost(actors[label],single);
   await setStepMode(STEP,'legacy');
   expect(s.rows,label).toBe(l.rows);
   report[`${label} · single row outside the visible set`]={legacy:l,precomputed:s};
   expect(s.buffers,`${label} single row: buffers`).toBeLessThanOrEqual(l.buffers+500);
  }
  console.info('EMPLOYMENT_ADMIN_COMPANIES_COST',JSON.stringify(report));
 },1_800_000);

 it('the every-user comparison is clean; an untrusted tenant uses the legacy functions with the same answer',async()=>{
  const[{users}]=await owner.client<{users:number}[]>`select count(*)::int as users from app_user where tenant_id=${b.tenantId}`;
  const[{companies}]=await owner.client<{companies:number}[]>`select count(distinct company_id)::int as companies from employment where tenant_id=${b.tenantId}`;
  const[result]=await owner.client<{r:Record<string,unknown>}[]>`select app.payroll_read_access_compare(${STEP},${b.tenantId}::uuid) as r`;
  expect(result.r).toMatchObject({step:STEP,users,valuesDiffer:0,raisesDiffer:0,trusted:true});
  // Per user and reader setting: the one piece on every distinct company of the tenant's employments.
  expect(Number(result.r.evaluations)).toBe(users*2*companies);
  const ctx=actors['three-company administrator'],count=sql`select count(*) from employment`;
  await setStepMode(STEP,'precomputed');
  const served=await cost(ctx,count);
  await owner.client`insert into payroll_read_access_tenant(tenant_id,step,trusted) values(${b.tenantId},${STEP},false) on conflict(tenant_id,step) do update set trusted=false`;
  const untrusted=await cost(ctx,count);
  expect(untrusted.rows).toBe(served.rows);
  expect(untrusted.calls).toBeGreaterThan(served.calls*5);
  const before=await look(ctx);
  const[retrusted]=await owner.client<{r:Record<string,unknown>}[]>`select app.payroll_read_access_retrust(${STEP},${b.tenantId}::uuid) as r`;
  expect(retrusted.r).toMatchObject({valuesDiffer:0,raisesDiffer:0,trusted:true});
  expect(await look(ctx)).toEqual(before);
  expect((await cost(ctx,count)).calls).toBe(served.calls);
  await setStepMode(STEP,'legacy');
 },1_800_000);

 it('adds no maintenance to any write (save cost nil by construction)',async()=>{
  const triggers=await owner.client<{t:string}[]>`select tgrelid::regclass::text||'.'||tgname as t from pg_trigger t join pg_proc p on p.oid=t.tgfoid
   where not t.tgisinternal and (p.proname like 'employment\\_admin\\_%' or p.proname like 'employment\\_perfcomp\\_%')`;
  expect(triggers).toEqual([]);
 });
});
