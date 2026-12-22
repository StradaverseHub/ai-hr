/**
 * ADR 0181 Release B fix D (migration 7910): person_rls's administration arm (can_admin_payroll_for and can_admin_perfcomp_for
 * on every employment of every person outside the visible set, for a reader who is no administrator anywhere) asked once
 * per statement through 7760's maps, inert behind its own step of the 7460 read switch ('person_admin_companies').
 *
 * Fixture: test/access-visible-employment-fixture.ts (70 fictional companies in a three-level tree, 1,000 employments, a
 * person with two employments in different companies, a voided and an import-pending employment) with its actors, plus
 * the actors and re-parented companies of test/employment-admin-companies.test.ts: an administrator of three companies,
 * a company-scoped Payroll partner (A1), a company-scoped performance-and-compensation partner (Beta), an agent principal;
 * one company moved by its parent column, one by a published organisation run effective today and one effective
 * tomorrow.
 *
 * Proves, with 7240 legacy and precomputed and 7760 legacy and precomputed: for every actor the same employment, person
 * and assignment rows in the same order, the same visible sets, picker page and point reads, step legacy against step
 * precomputed; the same plan trees, policy sub-plans (and whether each is hashed) included, with the same row estimates
 * for the employment, person and employment-person reads; per-row legacy calls replaced by the per-statement map for the
 * partners (call counts and buffers from EXPLAIN (ANALYZE, BUFFERS)) and a bounded single-row read; that every role
 * person_rls applies to can evaluate the restated policy; a clean every-user comparison and the legacy fallback for an
 * untrusted tenant; and no write-path maintenance. Fictional data only; expectations come from the fixture.
 */
import {randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext,type Tx} from '../db/client';
import {owner} from './harness';
import {a1,beta,betaChild,leaf,level1,level2,teardownFixture} from './access-effective-company-fixture';
import {actors,b,buildVisibilityFixture,day,observe,setMode as setVisibilityMode,settle} from './access-visible-employment-fixture';
import {calls,median,must,plain,setStepMode,type Outcome} from './helpers/payroll-read-access';

const STEP='person_admin_companies',EMPLOYMENT_STEP='employment_admin_companies';
/** The legacy functions the arm calls per row that PostgreSQL cannot inline (so pg_stat_xact_user_functions counts them). */
const LEGACY_FNS=['has_role_for','is_company_descendant','company_org_descendant_for_tenant'];
/** Readers who are no administrator anywhere: (SELECT app.is_admin()) is false, so person_rls reaches the arm. */
const NON_ADMIN=['company Payroll partner (A1)','company performance partner (Beta)','payroll partner','performance comp partner','manager EQ1','employee'];
const PARTNERS=['company Payroll partner (A1)','company performance partner (Beta)','payroll partner','performance comp partner'];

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
 const[walk]=await owner.client<{moved:boolean;today:boolean;tomorrow:boolean}[]>`select
  app.company_org_descendant_for_tenant(${b.tenantId}::uuid,${moved}::uuid,${beta}::uuid) as moved,
  app.company_org_descendant_for_tenant(${b.tenantId}::uuid,${mappedToday}::uuid,${level1[1]}::uuid) as today,
  app.company_org_descendant_for_tenant(${b.tenantId}::uuid,${mappedTomorrow}::uuid,${level1[1]}::uuid) as tomorrow`;
 expect(walk).toEqual({moved:true,today:true,tomorrow:true});
 await owner.client`analyze company,person,employment,assignment,department,reporting_line,app_user,role_assignment`;
},900_000);
afterAll(async()=>{
 try{
  await setStepMode(STEP,'legacy');await setStepMode(EMPLOYMENT_STEP,'legacy');
  await owner.client`delete from payroll_read_access_tenant where step=${STEP}`;
 }finally{await teardownFixture();}
});

async function look(ctx:SessionContext){
 const pointRead=await settle(()=>withTenant(ctx,async tx=>{
  await tx.execute(sql`select set_config('app.bank_import_point_read','on',true)`);
  return(await tx.execute<{id:string}>(sql`select id::text as id from employment where company_id in (${leaf}::uuid,${beta}::uuid) order by id`)).map(r=>r.id);
 }));
 const joined=await settle(()=>withTenant(ctx,async tx=>(await tx.execute<{id:string}>(sql`select e.id::text as id from employment e join person p on p.id=e.person_id order by p.full_name,e.id`)).map(r=>r.id)));
 const names=await settle(()=>withTenant(ctx,async tx=>(await tx.execute<{n:string}>(sql`select full_name as n from person order by full_name,id`)).map(r=>r.n)));
 return plain({...await observe(ctx),pointRead,joined,names});
}
async function lookAll(){const out:Record<string,unknown>={};for(const [label,ctx] of Object.entries(actors))out[label]=await look(ctx);return out;}

/** An application-role transaction (always rolled back), after an owner prelude in the same transaction. */
async function asAppAfter<T>(ctx:SessionContext,prelude:ReturnType<typeof sql>|null,body:(tx:Tx)=>Promise<T>):Promise<Outcome<T>>{
 class Done{constructor(readonly value:Outcome<T>){}}
 try{
  await owner.db.transaction(async tx=>{
   if(prelude)await tx.execute(prelude);
   await tx.execute(sql`set local track_functions = 'all'`);
   await tx.execute(sql`set local role ai_hr_app`);
   await tx.execute(sql`select set_config('app.tenant_id',${ctx.tenantId},true),set_config('app.user_id',${ctx.userId??''},true),set_config('app.roles',${(ctx.roles??[]).join(',')},true),
    set_config('app.grants',${JSON.stringify(ctx.grants??(ctx.roles??[]).map(role=>({role,companyId:null})))},true),set_config('app.agent_principal_id',${ctx.agent?.principalId??''},true),
    set_config('app.payroll_tax_basis_reader','1',true),set_config('app.payroll_import_tax_basis_reader','1',true),set_config('jit','off',true)`);
   let value:T;
   try{value=await body(tx as unknown as Tx);}
   catch(error){const e=error as {code?:string;message:string;cause?:{code?:string;message?:string}};throw new Done({error:{code:e.code??e.cause?.code??'',message:e.cause?.message??e.message}});}
   throw new Done({value});
  });
 }catch(error){if(error instanceof Done)return error.value;throw error;}
 throw new Error('the application-role transaction did not run');
}

/** Sub-plans the plan runs hashed. EXPLAIN (PostgreSQL 16) names a sub-plan 'SubPlan N' and shows that it is hashed only
 * where an expression uses it ("(hashed SubPlan N)"), so the label is read from the whole plan's text. */
const hashedSubplans=(plan:unknown)=>new Set([...JSON.stringify(plan).matchAll(/hashed (SubPlan \d+)/g)].map(m=>m[1]));
/** The plan tree with policy sub-plans (and whether each is hashed), without InitPlans; row estimates included. */
type PlanNode={'Node Type':string;'Relation Name'?:string;'Plan Rows':number;'Parent Relationship'?:string;'Join Type'?:string;'Subplan Name'?:string;Plans?:PlanNode[]};
const tree=(node:PlanNode,hashed=hashedSubplans(node)):unknown=>({type:node['Node Type'],rel:node['Relation Name']??null,join:node['Join Type']??null,rows:node['Plan Rows'],
 sub:node['Parent Relationship']==='SubPlan'?hashed.has((node['Subplan Name']??'').replace(/^hashed /,''))?'hashed':'per-row':null,
 children:(node.Plans??[]).filter(c=>c['Parent Relationship']!=='InitPlan').map(c=>tree(c,hashed))});
const QUERIES:Record<string,ReturnType<typeof sql>>={
 employment:sql`select id from employment order by id`,
 employmentPerson:sql`select e.id from employment e join person p on p.id=e.person_id order by p.full_name,e.id`,
 person:sql`select id from person order by id`,
 personCount:sql`select count(*) from person`,
 personNames:sql`select p.id from person p where p.full_name like 'F%' order by p.full_name`,
};
type Plans=Record<string,{tree:unknown;text:string;cost:number;noNestLoop:number;noHashJoin:number}>;
async function plans(ctx:SessionContext,prelude:ReturnType<typeof sql>|null=null):Promise<Plans>{
 const out:Plans={};
 for(const [name,q] of Object.entries(QUERIES))out[name]=must(await asAppAfter(ctx,prelude,async tx=>{
  const explain=async()=>(await tx.execute<{'QUERY PLAN':{Plan:PlanNode&{'Total Cost':number}}[]}>(sql`explain (format json) ${q}`))[0]['QUERY PLAN'][0].Plan;
  const plan=await explain();
  await tx.execute(sql`set local enable_nestloop=off`);const noNestLoop=(await explain())['Total Cost'];await tx.execute(sql`set local enable_nestloop=on`);
  await tx.execute(sql`set local enable_hashjoin=off`);const noHashJoin=(await explain())['Total Cost'];await tx.execute(sql`set local enable_hashjoin=on`);
  return{tree:tree(plan),text:JSON.stringify(plan),cost:plan['Total Cost'],noNestLoop,noHashJoin};
 }));
 return out;
}

/** person_rls's EXISTS sub-plan (the employment scan under the person scan; since 10450 the one of the step's two
 * employment sub-plans that ran for the most person rows, the other being a company-scoped HR administrator's
 * once-per-statement set, never run for a reader who is no administrator): its buffers without its InitPlans (the
 * piece's per-row work: the employment rows it reads and the term it asks), the InitPlans' (the maps, once a
 * statement), and how many person rows ran it. */
type Piece={buffers:number;initPlans:number;initLoops:number;loops:number;perRow:number;hashed:boolean};
type AnalysedNode={'Relation Name'?:string;'Parent Relationship'?:string;'Subplan Name'?:string;'Actual Loops'?:number;'Shared Hit Blocks'?:number;'Shared Read Blocks'?:number;Plans?:AnalysedNode[]};
const blocks=(n:AnalysedNode)=>(n['Shared Hit Blocks']??0)+(n['Shared Read Blocks']??0);
function piece(root:AnalysedNode):Piece|null{
 const found:AnalysedNode[]=[];
 const find=(n:AnalysedNode,underPerson:boolean):void=>{
  if(underPerson&&n['Parent Relationship']==='SubPlan'&&n['Relation Name']==='employment'){found.push(n);return;}
  for(const c of n.Plans??[])find(c,underPerson||n['Relation Name']==='person');
 };
 find(root,false);
 const n=found.reduce<AnalysedNode|null>((best,x)=>best===null||(x['Actual Loops']??0)>=(best['Actual Loops']??0)?x:best,null);if(!n)return null;
 const inits=(n.Plans??[]).filter(c=>c['Parent Relationship']==='InitPlan');
 const initPlans=inits.reduce((t,c)=>t+blocks(c),0),initLoops=Math.max(0,...inits.map(c=>c['Actual Loops']??0));
 const loops=n['Actual Loops']??0,own=blocks(n)-initPlans;
 return{buffers:own,initPlans,initLoops,loops,perRow:loops?Math.round(own/loops*100)/100:0,hashed:hashedSubplans(root).has((n['Subplan Name']??'').replace(/^hashed /,''))};
}
/** Blocks this transaction has fetched so far from each relation (pg_stat_get_xact_blocks_fetched), catalog or not. */
const XACT_BLOCKS=sql`select c.oid::regclass::text as rel,c.relnamespace='pg_catalog'::regnamespace as catalog,pg_stat_get_xact_blocks_fetched(c.oid)::int as blocks
 from pg_class c where pg_stat_get_xact_blocks_fetched(c.oid)>0`;
/** The tables the measured reads, the policy pieces and the map read, and that this file writes (fixture, switch modes). */
const MEASURED_TABLES='public.person,public.employment,public.company,public.company_organisation_run,public.company_organisation_mapping,public.payroll_read_access_control';
const MAX_ATTEMPTS=5;
/** One EXPLAIN (ANALYZE, BUFFERS) of the statement: its buffers, the catalog blocks it fetched beyond the probe's own
 * pg_class reads, and every relation's blocks (the per-relation evidence). */
type Attempt={buffers:number;initPlans:number;catalog:Record<string,number>;relations:Record<string,number>};
type Cost={calls:number;buffers:number;ms:number;rows:number;piece:Piece|null;estimateCalls:number;attempts:Attempt[]};
/** One measured statement as the reader, with PR 408's hygiene (the 7450 timing test):
 *  - VACUUM the measured tables first, so the count does not include row versions this file left behind (its fixture and
 *    the switch's mode rows), however far autovacuum has got;
 *  - a plain EXPLAIN first in the same transaction absorbs pending invalidations (setStepMode restates person_rls, which
 *    invalidates person's relation cache in every pooled backend) and takes the planner's locks before the measurement;
 *  - a measurement during which the backend refilled its caches from pg_catalog (a pooled backend's first compile of the
 *    plpgsql arm and map, a relation cache rebuild after another file's DDL or autovacuum) is retaken in the same
 *    transaction, where the refill is done. A refill is pg_catalog blocks beyond pg_class (the probe's own reads); an
 *    attempt fetching the same catalog blocks as the one before it is the statement's own steady work and is kept.
 * Every attempt is returned and printed; the bounds are checked on the kept one. */
async function cost(ctx:SessionContext,q:ReturnType<typeof sql>):Promise<Cost>{
 await owner.client.unsafe(`vacuum ${MEASURED_TABLES}`);
 return must(await asAppAfter(ctx,null,async tx=>{
  await tx.execute(sql`explain (format json) ${q}`);
  const attempts:Attempt[]=[];
  for(let attempt=1;attempt<=MAX_ATTEMPTS;attempt++){
   const before=await calls(tx,LEGACY_FNS),estimateBefore=await calls(tx,['person_admin_estimate']);
   const blocksBefore=new Map((await tx.execute<{rel:string;catalog:boolean;blocks:number}>(XACT_BLOCKS)).map(r=>[r.rel,r.blocks]));
   const[row]=await tx.execute<{'QUERY PLAN':{Plan:AnalysedNode&{'Actual Rows':number};'Execution Time':number}[]}>(sql`explain (analyze, buffers, format json) ${q}`);
   const blocksAfter=await tx.execute<{rel:string;catalog:boolean;blocks:number}>(XACT_BLOCKS);
   const delta=blocksAfter.map(r=>({...r,blocks:r.blocks-(blocksBefore.get(r.rel)??0)})).filter(r=>r.blocks>0);
   const catalog=Object.fromEntries(delta.filter(r=>r.catalog&&r.rel!=='pg_class'&&!r.rel.startsWith('pg_class_')).map(r=>[r.rel,r.blocks]));
   const p=row['QUERY PLAN'][0],pc=piece(p.Plan);
   attempts.push({buffers:blocks(p.Plan),initPlans:pc?.initPlans??0,catalog,relations:Object.fromEntries(delta.map(r=>[r.rel,r.blocks]))});
   const previous=attempts.at(-2);
   const kept=Object.keys(catalog).length===0||(previous!==undefined&&JSON.stringify(previous.catalog)===JSON.stringify(catalog));
   if(kept)return{calls:(await calls(tx,LEGACY_FNS))-before,buffers:blocks(p.Plan),ms:p['Execution Time'],rows:p.Plan['Actual Rows'],piece:pc,
    estimateCalls:(await calls(tx,['person_admin_estimate']))-estimateBefore,attempts};
  }
  throw new Error(`the caches were refilled during every one of ${MAX_ATTEMPTS} measurements: ${JSON.stringify(attempts.map(a=>({buffers:a.buffers,initPlans:a.initPlans,catalog:a.catalog})))}`);
 }));
}
/** What a measurement adds to the evidence line: every attempt (buffers, InitPlans, catalog refills) and the kept one's
 * relations with the most blocks. */
const evidence=(c:Cost)=>({buffers:c.buffers,piece:c.piece,calls:c.calls,
 attempts:c.attempts.map(a=>({buffers:a.buffers,initPlans:a.initPlans,catalog:a.catalog})),
 relations:Object.fromEntries(Object.entries(c.attempts.at(-1)!.relations).sort((x,y)=>y[1]-x[1]).slice(0,12))});

describe('person administration once per statement (7910)',()=>{
 it('installs inert: the step legacy, person_rls as its legacy pieces, the arm executable by the roles person_rls applies to',async()=>{
  expect(await owner.client`select mode from payroll_read_access_control where step=${STEP}`).toEqual([{mode:'legacy'}]);
  const pieces=await owner.client<{t:string;p:string;n:number}[]>`select table_name as t,policy_name as p,count(*)::int as n from payroll_read_access_fragment where step=${STEP} group by 1,2`;
  // 10450 added the step's second piece: a company-scoped HR administrator's employment set (person_rls piece 2).
  expect(pieces).toEqual([{t:'person',p:'person_rls',n:2}]);
  const[q]=await owner.client<{q:string}[]>`select pg_get_expr(polqual,polrelid) as q from pg_policy where polrelid='public.person'::regclass and polname='person_rls'`;
  expect(q.q).toContain('app.can_admin_perfcomp_for(e.company_id)');expect(q.q).not.toContain('_arm(');
  const[ok]=await owner.client<{ok:boolean}[]>`select app.payroll_read_access_installed_as('person','person_rls',app.payroll_read_access_policy_text('person','person_rls',null)) as ok`;
  expect(ok.ok).toBe(true);
  // Every role holding a privilege on person can evaluate the restated policy's functions; PUBLIC cannot.
  const readers=(await owner.client<{r:string}[]>`select distinct a.grantee::regrole::text as r from pg_class c cross join lateral aclexplode(c.relacl) a
   where c.oid='public.person'::regclass and a.grantee<>c.relowner and a.grantee<>0 order by 1`).map(x=>x.r);
  expect(readers).toContain('ai_hr_app');
  for(const fn of ['app.person_admin_arm(uuid,jsonb)','app.person_admin_estimate(uuid,integer)','app.employment_admin_maps(boolean)','app.payroll_read_access_on(text)']){
   const[acl]=await owner.client<{pub:boolean;missing:string[]}[]>`select
    exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0 and a.privilege_type='EXECUTE') as pub,
    coalesce((select array_agg(r) from unnest(${readers}::text[]) r where not has_function_privilege(r,p.oid,'EXECUTE')),'{}') as missing
    from pg_proc p where p.oid=to_regprocedure(${fn})`;
   expect(acl,fn).toEqual({pub:false,missing:[]});
  }
 });

 it('reads the same rows, order, visible sets, picker page and point reads for every actor, with 7240 and 7760 in either mode',async()=>{
  for(const visibility of ['legacy','precomputed'] as const)for(const employment of ['legacy','precomputed'] as const){
   await setVisibilityMode(visibility);await setStepMode(EMPLOYMENT_STEP,employment);
   await setStepMode(STEP,'legacy');const before=await lookAll();
   await setStepMode(STEP,'precomputed');const after=await lookAll();
   await setStepMode(STEP,'legacy');
   for(const label of Object.keys(before))expect(after[label],`7240 ${visibility} · 7760 ${employment} · ${label}`).toEqual(before[label]);
   // Independent expectations: partners read the persons of their companies' employments, the employee only themself.
   const persons=(label:string)=>(before[label] as {raw:{person?:string[]}}).raw.person?.length??-1;
   expect(persons('group administrator')).toBeGreaterThanOrEqual(1000);
   for(const label of PARTNERS)expect(persons(label),label).toBeGreaterThan(0);
   expect(persons('company Payroll partner (A1)')).toBeLessThan(persons('group administrator'));
   expect(persons('employee')).toBeLessThan(persons('company Payroll partner (A1)'));
   console.info('PERSON_ADMIN_COMPANIES_EQUIVALENCE',JSON.stringify({visibility,employment,actors:Object.keys(before).length}));
  }
  await setVisibilityMode('legacy');await setStepMode(EMPLOYMENT_STEP,'legacy');
 },2_400_000);

 it('keeps every plan tree, policy sub-plans included, and its row estimates, with 7760 in either mode',async()=>{
  const who=['group administrator','three-company administrator','company Payroll partner (A1)','company performance partner (Beta)','payroll partner','manager EQ1','employee'];
  const differences:string[]=[];
  for(const employment of ['legacy','precomputed'] as const){
   await setStepMode(EMPLOYMENT_STEP,employment);
   for(const label of who){
    await setStepMode(STEP,'legacy');const before=await plans(actors[label]);
    await setStepMode(STEP,'precomputed');const after=await plans(actors[label]);
    // The margin the arm's COST leaves: the same switched plans with other costs (whether each keeps the legacy tree).
    const variants:Record<string,Plans>={};
    for(const c of [50,200])variants[c]=await plans(actors[label],sql.raw(`alter function app.person_admin_arm(uuid,jsonb) cost ${c}`));
    await setStepMode(STEP,'legacy');
    console.info('PERSON_ADMIN_COMPANIES_PLAN_COSTS',JSON.stringify({employment,actor:label,costs:Object.fromEntries(Object.keys(QUERIES).map(n=>[n,{
     legacy:[before[n].cost,before[n].noNestLoop,before[n].noHashJoin],precomputed:[after[n].cost,after[n].noNestLoop,after[n].noHashJoin],
     ...Object.fromEntries(Object.entries(variants).map(([c,v])=>[`arm${c}`,[v[n].cost,JSON.stringify(v[n].tree)===JSON.stringify(before[n].tree)]]))}]))}));
    for(const name of Object.keys(QUERIES))if(JSON.stringify(after[name].tree)!==JSON.stringify(before[name].tree)){
     differences.push(`7760 ${employment} · ${label} · ${name}`);
     console.info('PERSON_ADMIN_COMPANIES_PLAN_DIFF',JSON.stringify({employment,actor:label,query:name,legacy:before[name].text,precomputed:after[name].text}));
    }
   }
  }
  await setStepMode(EMPLOYMENT_STEP,'legacy');
  expect(differences).toEqual([]);
 },1_800_000);

 it('replaces the per-row legacy calls by the per-statement map for readers who are no administrator (EXPLAIN ANALYZE, 7910)',async()=>{
  const reads={count:sql`select count(*) from person`,joined:sql`select count(*) from employment e join person p on p.id=e.person_id`};
  const report:Record<string,unknown>={};
  const mapAdds:Record<string,number>={};
  // With 7760 on, the only per-row legacy calls left in a person read are person_rls's arm.
  await setStepMode(EMPLOYMENT_STEP,'precomputed');
  for(const label of [...NON_ADMIN,'group administrator','three-company administrator'])for(const [name,q] of Object.entries(reads)){
   const ctx=actors[label];
   const measure=async(mode:'legacy'|'precomputed')=>{await setStepMode(STEP,mode);await cost(ctx,q);const runs:Cost[]=[];for(let i=0;i<5;i++)runs.push(await cost(ctx,q));return runs;};
   const legacy=await measure('legacy'),switched=await measure('precomputed');
   await setStepMode(STEP,'legacy');
   const l=legacy[0],s=switched[0];
   report[`${label} · ${name}`]={legacy:{...evidence(l),ms:median(legacy.map(r=>r.ms)),rows:l.rows},
    precomputed:{...evidence(s),ms:median(switched.map(r=>r.ms)),rows:s.rows,estimateCalls:s.estimateCalls}};
   // Printed before any check, so a failing gate still carries the per-relation numbers.
   console.info('PERSON_ADMIN_COMPANIES_COST_ENTRY',JSON.stringify({[`${label} · ${name}`]:report[`${label} · ${name}`]}));
   if(l.piece&&s.piece)mapAdds[`${label} · ${name}`]=s.piece.initPlans-l.piece.initPlans;
   expect(s.rows,`${label} ${name}`).toBe(l.rows);
   // Deterministic per-row cost of the piece: the same employment rows read, the term asked from the map instead of the
   // grants and company tree (no more buffers per person row than legacy); the map itself once, within 500 buffers.
   if(l.piece&&s.piece&&s.piece.loops>0){
    expect(s.piece.loops,`${label} ${name} person rows reaching the piece`).toBe(l.piece.loops);
    expect(s.piece.hashed,`${label} ${name} piece hashed as legacy`).toBe(l.piece.hashed);
    expect(s.piece.buffers,`${label} ${name} piece buffers`).toBeLessThanOrEqual(l.piece.buffers);
    expect(s.piece.initPlans-l.piece.initPlans,`${label} ${name} the map, once`).toBeLessThanOrEqual(500);
    // Once a statement, as the plan says: no InitPlan under the piece runs more than once, in any run of either mode.
    for(const r of [...legacy,...switched])expect(r.piece?.initLoops??0,`${label} ${name} InitPlans run at most once`).toBeLessThanOrEqual(1);
   }
   expect(s.calls,`${label} ${name} calls`).toBeLessThanOrEqual(l.calls);
   if(PARTNERS.slice(0,2).includes(label)){
    // A company-scoped partner reaches the arm on every employment of every person outside its visible set.
    expect(l.calls,`${label} ${name} legacy calls are per row`).toBeGreaterThan(50);
    expect(s.calls*5,`${label} ${name} calls per company, not per row`).toBeLessThan(l.calls);
    expect(s.buffers,`${label} ${name} buffers`).toBeLessThan(l.buffers);
    expect(s.piece?.perRow,`${label} ${name} piece buffers per person row`).toBeLessThan(l.piece?.perRow??0);
    // A company-scoped partner asks the map, so its InitPlan runs: exactly once.
    expect(switched.map(r=>r.piece?.initLoops),`${label} ${name} the map's InitPlan runs exactly once`).toEqual(switched.map(()=>1));
    // The label is not vacuous: counting every person, the piece runs once, hashed, in both modes.
    if(name==='count')expect([l.piece?.loops,l.piece?.hashed,s.piece?.hashed],`${label} count: piece hashed`).toEqual([1,true,true]);
   }
   expect(median(switched.map(r=>r.ms)),`${label} ${name} execution`).toBeLessThanOrEqual(median(legacy.map(r=>r.ms))*1.25+25);
  }
  // One statement reading a single person outside the visible set pays for the map once (deterministic buffers).
  const other=(await owner.client<{id:string}[]>`select e.person_id::text as id from employment e where e.tenant_id=${b.tenantId}::uuid and e.company_id=${a1}::uuid order by e.id limit 1`)[0].id;
  const single=sql`select id from person where id=${other}::uuid`;
  for(const label of ['company Payroll partner (A1)','company performance partner (Beta)','employee']){
   await setStepMode(STEP,'legacy');await cost(actors[label],single);const l=await cost(actors[label],single);
   await setStepMode(STEP,'precomputed');await cost(actors[label],single);const s=await cost(actors[label],single);
   await setStepMode(STEP,'legacy');
   expect(s.rows,label).toBe(l.rows);
   report[`${label} · single person outside the visible set`]={legacy:{...evidence(l),rows:l.rows},precomputed:{...evidence(s),rows:s.rows}};
   console.info('PERSON_ADMIN_COMPANIES_COST_ENTRY',JSON.stringify({[`${label} · single person`]:report[`${label} · single person outside the visible set`]}));
   if(l.piece&&s.piece)mapAdds[`${label} · single`]=s.piece.initPlans-l.piece.initPlans;
   expect(s.buffers,`${label} single person: buffers`).toBeLessThanOrEqual(l.buffers+500);
  }
  // The map does not grow with the rows read: for the company Payroll partner it adds the same InitPlan buffers to a
  // statement that brings one person to the piece as to one that brings every person of the tenant to it (within 2
  // blocks: a page's visibility can differ between the reads).
  {
   const label='company Payroll partner (A1)',one=mapAdds[`${label} · single`],every=mapAdds[`${label} · count`];
   expect([one,every].every(x=>typeof x==='number'&&x>0),`${label}: the map is asked in both reads`).toBe(true);
   expect(Math.abs(one-every),`${label}: the map adds ${one} buffers for one person, ${every} for every person`).toBeLessThanOrEqual(2);
  }
  await setStepMode(EMPLOYMENT_STEP,'legacy');
  console.info('PERSON_ADMIN_COMPANIES_COST',JSON.stringify(report));
 },1_800_000);

 it('every role person_rls applies to reads person the same way under the restated policy',async()=>{
  const readers=(await owner.client<{r:string}[]>`select distinct a.grantee::regrole::text as r from pg_class c cross join lateral aclexplode(c.relacl) a
   where c.oid='public.person'::regclass and a.grantee<>c.relowner and a.grantee<>0 and a.privilege_type='SELECT' order by 1`).map(x=>x.r);
  const partner=actors['company Payroll partner (A1)'];
  const read=async(role:string)=>{
   class Done{constructor(readonly value:{n?:number;code?:string}){}}
   try{await owner.db.transaction(async tx=>{
    await tx.execute(sql`select set_config('role',${role},true)`);
    await tx.execute(sql`select set_config('app.tenant_id',${b.tenantId},true),set_config('app.user_id',${partner.userId!},true),set_config('app.roles','payroll_partner',true),
     set_config('app.grants',${JSON.stringify(partner.grants)},true)`);
    try{const[r]=await tx.execute<{n:number}>(sql`select count(*)::int as n from person`);throw new Done({n:r.n});}
    catch(error){if(error instanceof Done)throw error;const e=error as {code?:string;cause?:{code?:string}};throw new Done({code:e.code??e.cause?.code??'?'});}
   });}catch(error){if(error instanceof Done)return error.value;throw error;}
   throw new Error('the role transaction did not run');
  };
  for(const role of readers){
   await setStepMode(STEP,'legacy');const l=await read(role);
   await setStepMode(STEP,'precomputed');const s=await read(role);
   await setStepMode(STEP,'legacy');
   expect(s,role).toEqual(l);
   expect(l.code,role).toBeUndefined();
  }
  expect(readers).toContain('ai_hr_app');
 },600_000);

 it('the every-user comparison is clean; an untrusted tenant uses the legacy functions with the same answer',async()=>{
  const[{users}]=await owner.client<{users:number}[]>`select count(*)::int as users from app_user where tenant_id=${b.tenantId}`;
  const[{persons}]=await owner.client<{persons:number}[]>`select count(*)::int as persons from person where tenant_id=${b.tenantId}`;
  const[result]=await owner.client<{r:Record<string,unknown>}[]>`select app.payroll_read_access_compare(${STEP},${b.tenantId}::uuid) as r`;
  expect(result.r).toMatchObject({step:STEP,users,valuesDiffer:0,raisesDiffer:0,trusted:true});
  // Per user and reader setting: the step's two pieces (10450) on every person of the tenant.
  expect(Number(result.r.evaluations)).toBe(users*2*2*persons);
  const ctx=actors['company Payroll partner (A1)'],count=sql`select count(*) from person`;
  // 7760 on, so the per-row legacy calls counted are person_rls's arm alone.
  await setStepMode(EMPLOYMENT_STEP,'precomputed');await setStepMode(STEP,'precomputed');
  const served=await cost(ctx,count);
  await owner.client`insert into payroll_read_access_tenant(tenant_id,step,trusted) values(${b.tenantId},${STEP},false) on conflict(tenant_id,step) do update set trusted=false`;
  const untrusted=await cost(ctx,count);
  expect(untrusted.rows).toBe(served.rows);
  expect(untrusted.calls).toBeGreaterThan(Math.max(50,served.calls*5));
  const before=await look(ctx);
  const[retrusted]=await owner.client<{r:Record<string,unknown>}[]>`select app.payroll_read_access_retrust(${STEP},${b.tenantId}::uuid) as r`;
  expect(retrusted.r).toMatchObject({valuesDiffer:0,raisesDiffer:0,trusted:true});
  expect(await look(ctx)).toEqual(before);
  expect((await cost(ctx,count)).calls).toBe(served.calls);
  await setStepMode(STEP,'legacy');await setStepMode(EMPLOYMENT_STEP,'legacy');
 },1_800_000);

 it('adds no maintenance to any write (save cost nil by construction)',async()=>{
  const triggers=await owner.client<{t:string}[]>`select tgrelid::regclass::text||'.'||tgname as t from pg_trigger t join pg_proc p on p.oid=t.tgfoid
   where not t.tgisinternal and p.proname like 'person\\_admin\\_%'`;
  expect(triggers).toEqual([]);
 });
});
