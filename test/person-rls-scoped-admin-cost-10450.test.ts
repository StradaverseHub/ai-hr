/** Migration 10450 (board 0bf0b3f9 follow-up): person_rls restated so a company-scoped HR administrator is decided by
 * hashed, once-per-statement sets, with exactly the rows of the 10360 text for every reader (ADR 0181 rule 2; ratchet
 * test/read-cost-ratchets/policy-rewrite-evidence.json).
 *
 * Why: the batch26 gate (22 December 2026) timed out in test/workforce-employment-access-set.test.ts. Under stale
 * statistics the employment/person join nested-looped person per employment, and a company-scoped administrator's
 * person rows outside their companies ran 10360's linear `= ANY (visible persons)` and the correlated EXISTS per row:
 * 16,001 ms against 645.8 ms under the pre-10360 text (CI EXPLAIN: 1,946 person rescans, 2.0 M rows filtered).
 *
 * Fixture, all fictional, one tenant: buildScaleFixture's 71 companies with 100 employments, analyzed, then 3,000 more
 * persons with one employment each spread over the 71 companies (every 50th terminated), a person employed in two
 * companies (C4 and C5), five login-only persons, and readers, each with their own person employed in the root company:
 * the group administrator; HR administrators of C4, of C4–C6, of C4 who is also a Payroll partner of C7, of C4 who is also
 * a performance and compensation partner of C8; a Payroll partner of C7; and an employee of C4. Autovacuum is off for
 * person and employment, so the stale phase plans with statistics from 30 times fewer rows, and, where the test owner is
 * a superuser, with reltuples = -1 set inside the rolled-back measuring transaction (the gate's case); then ANALYZE.
 *
 * Proves, as ai_hr_app under row security with JIT off, swapping the old (10360 pieces) and new (installed pieces) text
 * inside rolled-back transactions: the same person rows, employment/person join rows and point reads for every reader,
 * with the 7910 'person_admin_companies' step legacy and precomputed; an INSERT … RETURNING of a new person still passes
 * for the one-company administrator; a clean every-user operator comparison of the step's two pieces; the policy installed
 * as its five pieces; for the one-company administrator every policy sub-plan runs at most once per statement under the
 * new text; and, with EXPLAIN ANALYZE under stale and analyzed statistics, the new text
 * costs no more than the old one for every reader (much less for the company-scoped administrators), within absolute
 * ceilings. Every measurement is printed as one POLICY_TIMING_10450 line. */
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import * as schema from '../db/schema';
import {closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {setStepMode} from './helpers/payroll-read-access';
import {buildScaleFixture} from './helpers/ai-centre-scale-fixture';

const STEP='person_admin_companies';
const EMPLOYMENTS=3100,SCALE_EMPLOYMENTS=100;
/** The old reads of the company-scoped administrators take about 16 s each under stale statistics (the gate's
 * measurement); rule 15 headroom over the whole file. */
const CASE_TIMEOUT=1_200_000;
/** First ceilings (rule 15): generous until the CI runner's values are recorded from POLICY_TIMING_10450 lines. */
const LIMITS={executionMs:4000,planningMs:400};
/** person_rls piece 1 as 10360 left it; the old text is this, the step piece in the given mode, and '))'. */
const OLD_P1=`(voided_at IS NULL) AND ((tenant_id = app.current_tenant_id()) AND ((((SELECT app.is_group_admin()) OR ((SELECT app.is_admin()) AND (NOT (id IN (SELECT unnest((SELECT app.employed_person_ids()))))))) OR (id = ANY ((SELECT app.visible_person_ids())::uuid[]))) OR `;
const SCOPED=['one-company administrator','three-company administrator','administrator and Payroll partner','administrator and performance partner'] as const;

type Grant={role:string;companyId:string|null};
type Reader={label:string;userId:string;personId:string;roles:string[];grants:Grant[]};
type Sql=typeof owner.client;
let b:Base,companies:string[],readers:Reader[],dualPerson:string,loginOnly:string[],samples:string[],superuser=false;
const rules:{old:Record<'legacy'|'precomputed',string>;new:Record<'legacy'|'precomputed',string>}={old:{} as never,new:{} as never};

const chunk=<T>(xs:T[],n:number)=>Array.from({length:Math.ceil(xs.length/n)},(_,i)=>xs.slice(i*n,i*n+n));

beforeAll(async()=>{
 await migrateTestDb();await resetDb();
 await owner.client.unsafe('alter table public.person set (autovacuum_enabled = false); alter table public.employment set (autovacuum_enabled = false)');
 b=await seedBase();
 // The 70-company scale fixture, analyzed at its 100 employments; everything below arrives after that ANALYZE.
 companies=[...(await buildScaleFixture(b,{employments:SCALE_EMPLOYMENTS,events:50})).companyIds];
 expect(companies).toHaveLength(71);
 superuser=(await owner.client<{su:boolean}[]>`select rolsuper as su from pg_roles where rolname=current_user`)[0].su;
 const people:{id:string}[]=[];
 for(const part of chunk(Array.from({length:EMPLOYMENTS-SCALE_EMPLOYMENTS},(_,i)=>({tenantId:b.tenantId,fullName:`Fictional Cost Person ${String(i).padStart(4,'0')}`,
  primaryEmail:`cost-${i}-${randomUUID().slice(0,8)}@fixture.test`})),500))people.push(...await owner.db.insert(schema.person).values(part).returning({id:schema.person.id}));
 for(const part of chunk(people.map((p,i)=>({tenantId:b.tenantId,personId:p.id,companyId:companies[i%companies.length],employeeCode:`PRC-${String(i).padStart(4,'0')}`,
  hiredOn:'2022-01-01',terminatedOn:i%50===7?'2026-06-30':null})),500))await owner.db.insert(schema.employment).values(part);
 // people[4] is employed in C4 (index 4 of 71); give them a second employment in C5.
 dualPerson=people[4].id;
 await owner.db.insert(schema.employment).values({tenantId:b.tenantId,personId:dualPerson,companyId:companies[5],employeeCode:'PRC-DUAL',hiredOn:'2023-01-01'});
 loginOnly=[];
 for(let i=0;i<5;i++){
  const [p]=await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:`Fictional Cost Login Only ${i}`,primaryEmail:`cost-login-${i}-${randomUUID().slice(0,8)}@fixture.test`}).returning({id:schema.person.id});
  await createAppUser(b.tenantId,p.id,'employee');loginOnly.push(p.id);
 }
 const reader=async(label:string,grants:Grant[]):Promise<Reader>=>{
  const [p]=await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:`Fictional Cost Reader ${label}`,primaryEmail:`${randomUUID()}@fixture.test`}).returning({id:schema.person.id});
  await owner.db.insert(schema.employment).values({tenantId:b.tenantId,personId:p.id,companyId:b.companyId,employeeCode:`RDR-${randomUUID().slice(0,6)}`,hiredOn:'2020-01-01'});
  const [u]=await owner.db.insert(schema.appUser).values({tenantId:b.tenantId,workosUserId:`user_${randomUUID()}`,personId:p.id}).returning({id:schema.appUser.id});
  await owner.db.insert(schema.roleAssignment).values(grants.map(g=>({tenantId:b.tenantId,appUserId:u.id,companyId:g.companyId,role:g.role as 'hr_admin'})));
  return {label,userId:u.id,personId:p.id,roles:[...new Set(grants.map(g=>g.role))],grants};
 };
 const [c4,c5,c6,c7,c8]=[4,5,6,7,8].map(i=>companies[i]);
 readers=[
  await reader('group administrator',[{role:'hr_admin',companyId:null}]),
  await reader('one-company administrator',[{role:'hr_admin',companyId:c4}]),
  await reader('three-company administrator',[c4,c5,c6].map(companyId=>({role:'hr_admin',companyId}))),
  await reader('administrator and Payroll partner',[{role:'hr_admin',companyId:c4},{role:'payroll_partner',companyId:c7}]),
  await reader('administrator and performance partner',[{role:'hr_admin',companyId:c4},{role:'performance_comp_partner',companyId:c8}]),
  await reader('Payroll partner',[{role:'payroll_partner',companyId:c7}]),
 ];
 // An employee of C4 signs in with their own person.
 const employeePerson=people[4+71].id,employeeUser=await createAppUser(b.tenantId,employeePerson,'employee');
 readers.push({label:'employee',userId:employeeUser,personId:employeePerson,roles:['employee'],grants:[{role:'employee',companyId:null}]});
 // Point reads: the two-company person, a C7-only person, a C9-only person, a login-only person, a root-company person.
 samples=[dualPerson,people[7].id,people[9].id,loginOnly[0],people[71].id];
 const pieces=await owner.client<{ordinal:number;legacy:string;restated:string}[]>`select ordinal,legacy_text as legacy,restated_text as restated
  from payroll_read_access_fragment where table_name='person' and policy_name='person_rls' and step=${STEP} order by ordinal`;
 const exists=pieces.find(p=>p.ordinal===4)!;
 rules.old.legacy=OLD_P1+exists.legacy+'))';rules.old.precomputed=OLD_P1+exists.restated+'))';
 for(const mode of ['legacy','precomputed'] as const){
  const [t]=await owner.client<{t:string}[]>`select app.payroll_read_access_policy_text('person','person_rls',${JSON.stringify({[STEP]:mode})}::jsonb) as t`;
  rules.new[mode]=t.t;
 }
},CASE_TIMEOUT);
afterAll(async()=>{
 await owner.client.unsafe('alter table public.person reset (autovacuum_enabled); alter table public.employment reset (autovacuum_enabled)');
 await closeAll();
});

const ROLLBACK=new Error('rollback the rule swap');
/** The body as ai_hr_app with the reader's claims and person_rls USING the given text, in a transaction rolled back after. */
async function asReader<T>(r:Reader,using:string,body:(tx:Sql)=>Promise<T>,unanalyzed=false):Promise<T>{
 let out:T|undefined;
 try{
  await owner.client.begin(async tx=>{
   await tx.unsafe(`set local statement_timeout = '180s'`);
   // The gate's statistics: tables never analyzed since their TRUNCATE (rolled back with the transaction).
   if(unanalyzed)await tx.unsafe(`update pg_catalog.pg_class set reltuples=-1 where oid in ('public.person'::regclass,'public.employment'::regclass)`);
   await tx.unsafe(`alter policy person_rls on public.person using (${using})`);
   await tx.unsafe(`select set_config('app.tenant_id',$1,true),set_config('app.user_id',$2,true),set_config('app.roles',$3,true),
    set_config('app.grants',$4,true),set_config('app.agent_principal_id','',true),set_config('jit','off',true)`,[b.tenantId,r.userId,r.roles.join(','),JSON.stringify(r.grants)]);
   await tx.unsafe('set local role ai_hr_app');
   out=await body(tx as unknown as Sql);
   throw ROLLBACK;
  });
 }catch(error){if(error!==ROLLBACK)throw error;}
 return out as T;
}

const READS={
 person:'select id::text as id from person order by id',
 join:'select e.id::text as id from employment e join person p on p.id=e.person_id order by e.id',
};
const ids=async(tx:Sql,text:string,params:unknown[]=[])=>((await tx.unsafe(text,params as never[])) as unknown as {id:string}[]).map(r=>r.id);
async function look(r:Reader,using:string){
 return asReader(r,using,async tx=>({
  person:await ids(tx,READS.person),
  join:await ids(tx,READS.join),
  point:await ids(tx,'select id::text as id from person where id = any($1::uuid[]) order by id',[samples]),
  // A hire's person between its INSERT and its employment: the RETURNING row must pass the SELECT rule.
  inserted:r.grants.some(g=>g.role==='hr_admin')?(await ids(tx,`insert into person(tenant_id,full_name,primary_email) values($1::uuid,'Fictional Cost New Hire',$2) returning id::text as id`,
   [b.tenantId,`cost-new-${randomUUID().slice(0,8)}@fixture.test`])).length:null,
 }));
}

type Node={'Parent Relationship'?:string;'Subplan Name'?:string;'Actual Loops'?:number;'Relation Name'?:string;Plans?:Node[]};
/** The executions of person_rls's sub-plans: the SubPlan children (not InitPlans) of each scan of person. Sub-plans
 * deeper down (employment_rls's own, inside the administrator's employment set) belong to other policies. */
function subPlanLoops(n:Node,out:{name:string;loops:number}[]=[]){
 if(n['Relation Name']==='person')for(const c of n.Plans??[])
  if(c['Parent Relationship']==='SubPlan')out.push({name:String(c['Subplan Name']),loops:c['Actual Loops']??0});
 for(const c of n.Plans??[])subPlanLoops(c,out);
 return out;
}
function personScans(n:Node,acc={loops:0}){
 if(n['Relation Name']==='person'&&n['Parent Relationship']!=='SubPlan')acc.loops=Math.max(acc.loops,n['Actual Loops']??0);
 for(const c of n.Plans??[])personScans(c,acc);
 return acc.loops;
}
type Timed={executionMs:number;planningMs:number;subPlans:{name:string;loops:number}[];personLoops:number};
async function timed(r:Reader,using:string,statement:string,unanalyzed=false):Promise<Timed>{
 return asReader(r,using,async tx=>{
  if(statement===COUNTS.rescan)for(const setting of FORCED_RESCAN)await tx.unsafe(`set local ${setting} = off`);
  await tx.unsafe(statement);
  const rows=await tx.unsafe(`explain (analyze, buffers, format json) ${statement}`);
  const root=((rows[0] as Record<string,unknown>)['QUERY PLAN'] as [{'Execution Time':number;'Planning Time':number;Plan:Node}])[0];
  return {executionMs:root['Execution Time'],planningMs:root['Planning Time'],subPlans:subPlanLoops(root.Plan),personLoops:personScans(root.Plan)};
 },unanalyzed);
}

const COUNTS={person:'select count(*) from person p',join:'select count(*) from employment e join person p on p.id=e.person_id',
 // The batch26 gate's plan shape, forced: person scanned again for each of 1,000 employments, so person_rls is tested
 // about 3.1 M times (the gate: 1,946 rescans, 2.0 M rows). The planner chose it there from stale statistics.
 rescan:"select count(*) from employment e join person p on p.id=e.person_id where e.employee_code like 'PRC-0%'"} as const;
const FORCED_RESCAN=['enable_hashjoin','enable_mergejoin','enable_material','enable_indexscan','enable_bitmapscan','enable_memoize'];
const round=(n:number)=>Math.round(n*100)/100;
async function measure(phase:'stale'|'analyzed'){
 const unanalyzed=phase==='stale'&&superuser;
 const stats=await owner.client<{relname:string;reltuples:number;rows:number}[]>`select c.relname::text,c.reltuples::float8 as reltuples,
  (select count(*) from public.person where tenant_id=${b.tenantId}::uuid)::int as rows from pg_class c
  where c.oid in ('public.person'::regclass,'public.employment'::regclass) order by c.relname`;
 console.log('POLICY_TIMING_10450_STATS '+JSON.stringify({phase,unanalyzed,stats}));
 // Stale: planned for at most a quarter of the rows (or for an unanalyzed table); analyzed: planned for them all.
 if(phase==='stale')for(const s of stats)expect(s.reltuples,`${s.relname} statistics are stale`).toBeLessThan(EMPLOYMENTS/4);
 else for(const s of stats)expect(s.reltuples,`${s.relname} statistics are analyzed`).toBeGreaterThanOrEqual(EMPLOYMENTS);
 const results:{r:Reader;label:string;before:Timed;after:Timed}[]=[];
 for(const r of readers)for(const [label,statement] of Object.entries(COUNTS)){
  const before=await timed(r,rules.old.legacy,statement,unanalyzed),after=await timed(r,rules.new.legacy,statement,unanalyzed);
  results.push({r,label,before,after});
  for(const [rule,t] of [['old',before],['new',after]] as const)
   console.log('POLICY_TIMING_10450 '+JSON.stringify({phase,unanalyzed,reader:r.label,label,rule,executionMs:round(t.executionMs),planningMs:round(t.planningMs),
    personLoops:t.personLoops,subPlans:t.subPlans}));
 }
 // Checked after every measurement is printed, so a failing run still carries all the numbers.
 for(const {r,label,before,after} of results){
  expect(after.executionMs,`${phase} ${r.label} ${label}: new execution ms`).toBeLessThanOrEqual(LIMITS.executionMs);
  expect(after.planningMs,`${phase} ${r.label} ${label}: new planning ms`).toBeLessThanOrEqual(LIMITS.planningMs);
  expect(after.executionMs,`${phase} ${r.label} ${label}: the new text costs no more than the old`).toBeLessThanOrEqual(before.executionMs*1.5+25);
  if((SCOPED as readonly string[]).includes(r.label)){
   // A company-scoped administrator's person_rls sub-plans are built once per statement under the new text, never per
   // row, however often person is scanned.
   for(const s of after.subPlans)expect(s.loops,`${phase} ${r.label} ${label}: ${s.name} runs once`).toBeLessThanOrEqual(1);
   // Where person is scanned once, both texts hash their sets and cost the same; where it is rescanned per employment
   // (the gate's plan), each old test walks the visible-person array and each new one probes three hash tables.
   if(label==='rescan'){
    expect(after.personLoops,`${phase} ${r.label}: person rescanned per employment`).toBeGreaterThanOrEqual(900);
    expect(after.executionMs,`${phase} ${r.label} rescan: the new text is at most half the old`).toBeLessThanOrEqual(before.executionMs*0.5);
   }else expect(after.executionMs,`${phase} ${r.label} ${label}: the new text costs no more than the old`).toBeLessThanOrEqual(before.executionMs*1.1+25);
  }
 }
}

describe('10450 person_rls: company-scoped HR administrators decided by once-per-statement sets, same rows for everyone',()=>{
 it('installs person_rls as five pieces, two of them the person_admin_companies step',async()=>{
  const pieces=await owner.client<{ordinal:number;step:string|null}[]>`select ordinal,step from payroll_read_access_fragment
   where table_name='person' and policy_name='person_rls' order by ordinal`;
  expect(pieces).toEqual([{ordinal:1,step:null},{ordinal:2,step:STEP},{ordinal:3,step:null},{ordinal:4,step:STEP},{ordinal:5,step:null}]);
  const [ok]=await owner.client<{ok:boolean}[]>`select app.payroll_read_access_installed_as('person','person_rls',app.payroll_read_access_policy_text('person','person_rls',null)) as ok`;
  expect(ok.ok).toBe(true);
  for(const mode of ['legacy','precomputed'] as const){
   expect(rules.new[mode]).toContain('(NOT (SELECT app.is_admin()))');
   expect(rules.new[mode]).not.toBe(rules.old[mode]);
  }
 });

 it('times old and new text under stale statistics (reltuples -1, as on the batch26 gate)',async()=>{await measure('stale');},CASE_TIMEOUT);

 it('times old and new text under analyzed statistics',async()=>{
  await owner.client.unsafe('analyze public.person, public.employment, public.app_user, public.role_assignment, public.company');
  await measure('analyzed');
 },CASE_TIMEOUT);

 it('reads the same person rows, join rows and point reads for every reader, with the step legacy and precomputed',async()=>{
  const t=b.tenantId,[c4,c5,c6,c7]=[4,5,6,7].map(i=>companies[i]);
  // Independent owner expectations (row security off) for the non-vacuity checks below.
  const personsOf=async(where:string)=>(await owner.client.unsafe(`select p.id::text as id from person p where p.tenant_id='${t}' and p.voided_at is null and (${where}) order by p.id`) as unknown as {id:string}[]).map(r=>r.id);
  // A company-scoped grant covers the company and its descendants (buildScaleFixture's C1–C6 are regional holding
  // companies with operating companies under them).
  const employedIn=(cs:string[])=>`exists(select 1 from employment x where x.person_id=p.id and x.company_id in (with recursive t(id) as (
   select unnest(array[${cs.map(c=>`'${c}'`).join(',')}]::uuid[]) union select c.id from company c join t on c.parent_company_id=t.id) select id from t))`;
  const unemployed='not exists(select 1 from employment x where x.person_id=p.id)';
  const byLabel=Object.fromEntries(readers.map(r=>[r.label,r]));
  const expected:Record<string,string[]>={
   'group administrator':await personsOf('true'),
   'one-company administrator':await personsOf(`${employedIn([c4])} or ${unemployed} or p.id='${byLabel['one-company administrator'].personId}'`),
   'three-company administrator':await personsOf(`${employedIn([c4,c5,c6])} or ${unemployed} or p.id='${byLabel['three-company administrator'].personId}'`),
   'administrator and Payroll partner':await personsOf(`${employedIn([c4,c7])} or ${unemployed} or p.id='${byLabel['administrator and Payroll partner'].personId}'`),
  };
  for(const mode of ['legacy','precomputed'] as const){
   await setStepMode(STEP,mode);
   try{
    for(const r of readers){
     const before=await look(r,rules.old[mode]),after=await look(r,rules.new[mode]);
     expect(after,`${mode} ${r.label}`).toEqual(before);
     if(expected[r.label])expect(after.person,`${mode} ${r.label}: independent owner set`).toEqual(expected[r.label]);
     expect(after.person.length,`${mode} ${r.label}: non-vacuous`).toBeGreaterThan(0);
     if(after.inserted!==null)expect(after.inserted,`${mode} ${r.label}: INSERT … RETURNING passes`).toBe(1);
     console.info('PERSON_RLS_10450_EQUIVALENCE',JSON.stringify({mode,reader:r.label,person:after.person.length,join:after.join.length,point:after.point.length}));
    }
   }finally{await setStepMode(STEP,'legacy');}
  }
  // Each arm decides somebody: the two-company person through the one-company administrator's C4 employment; a C7 person
  // only through the Payroll grant; login-only persons through the employment-less arm; and nobody else's.
  const one=expected['one-company administrator'],pay=expected['administrator and Payroll partner'];
  expect(one).toContain(dualPerson);expect(one).toEqual(expect.arrayContaining(loginOnly));
  expect(one).not.toContain(samples[2]);expect(pay).toContain(samples[1]);expect(one).not.toContain(samples[1]);
 },CASE_TIMEOUT);

 it('the operator comparison of the step finds no difference for any user over both pieces',async()=>{
  let result:{valuesDiffer:number;raisesDiffer:number;evaluations:number;users:number}|undefined;
  try{
   await owner.client.begin(async tx=>{
    const [row]=await tx<{r:typeof result}[]>`select app.payroll_read_access_compare(${STEP},${b.tenantId}::uuid) as r`;
    result=row.r;throw ROLLBACK;
   });
  }catch(error){if(error!==ROLLBACK)throw error;}
  console.info('PERSON_RLS_10450_COMPARE',JSON.stringify(result));
  expect(result).toMatchObject({valuesDiffer:0,raisesDiffer:0});
  expect(result!.users).toBeGreaterThanOrEqual(readers.length);
  // Two pieces evaluated on every distinct person id, for every user and both reader settings.
  expect(result!.evaluations).toBeGreaterThanOrEqual(2*2*EMPLOYMENTS*readers.length);
 },CASE_TIMEOUT);
});
