/** Migration 10380 access-rule timing at group scale (ADR 0181 rule 2, FUTURE-BUILD-CONTRACT; ratchet
 * test/read-cost-ratchets.test.ts, policy-rewrite-evidence.json).
 *
 * 10380 replaces the unscoped app.is_admin() arm of seven read rules with the group administrator, or a company-scoped HR
 * administrator for the rows of their companies (persons with no employment included where the row is a person's). On the
 * 71-company / 1,000-employment scale fixture (buildScaleFixture), with one row per person in each person-keyed table and
 * one result-history row and PII key per employment, as ai_hr_app under row security with JIT off, this EXPLAIN ANALYZEs,
 * under the old (0515 / 0173 / 0073) and the new (installed) USING text, each statement for the group administrator, the
 * administrator granted all 71 companies one by one, a one-company administrator and an ordinary employee. (The overtime
 * assignment rule only swaps a bare arm for the group administrator's InitPlan; its members table is empty on the fixture.)
 * Each is held to absolute ceilings; the new text may not cost much more than the old one, except for the one-company
 * administrator, whose old reads were cheap only through the leaked arm and who is held to the absolute ceilings only.
 * Counts are independent owner counts. Every measurement is printed as one POLICY_TIMING_10380 line. Fictional data only. */
import {readFileSync} from 'node:fs';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import type {SessionContext} from '../db/client';
import {closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {measureAgainWhenSlow} from './helpers/timing-retake';

/** First ceilings (rule 15): generous until the CI runner's values are recorded from POLICY_TIMING_10380 lines. */
const LIMITS={executionMs:4000,planningMs:400};
/** The whole-table photo count pays the pre-existing restrictive access_person_photo_current_read clause
 * (app.principal_snapshot_current(), 0579) on every row: 3.3 s and 5.2 s for the all-companies administrator under the
 * OLD text as well (runs 50867038859, 50874139078). Not changed by 10380, so it gets its own ceiling; the ratio below
 * still holds it to the old text's cost. */
const PHOTO_SCAN_LIMIT_MS=15000;
const CASE_TIMEOUT=900_000;
type Fixture={policies:{table:string;policy:string;newQual:string}[]};
const R395=JSON.parse(readFileSync('test/fixtures/r395-policy-quals.json','utf8')) as Fixture;
const PERSON_TABLES=['employee_tp3','tp1_relief','employee_dependent','person_emergency_contact','person_photo'] as const;
const ADMIN_ONLY_OLD='tenant_id = app.current_tenant_id() AND app.is_admin()';
const TABLES=[...PERSON_TABLES.map(table=>({table,policy:`${table}_rls`,old:R395.policies.find(p=>p.table===table&&p.policy===`${table}_rls`)!.newQual})),
 {table:'payroll_employee_result_history',policy:'payroll_employee_result_history_rls',old:ADMIN_ONLY_OLD},
 {table:'pii_key',policy:'pii_key_rls',old:ADMIN_ONLY_OLD}];
const STATEMENTS=[
 ['tp3 / person','select count(*)::int as n from employee_tp3 t join person p on p.id=t.person_id','person','employee_tp3'],
 ['tp1 relief','select count(*)::int as n from tp1_relief t','none','tp1_relief'],
 ['family','select count(*)::int as n from employee_dependent t','none','employee_dependent'],
 ['emergency contacts / person','select count(*)::int as n from person_emergency_contact t join person p on p.id=t.person_id','person','person_emergency_contact'],
 ['photo','select count(*)::int as n from person_photo t','none','person_photo'],
 // The real photo read: one person's photo by person_id (the photo route and the directory), here the persona's own.
 ['own photo',"select count(*)::int as n from person_photo t where t.person_id='$PERSON'",'none','person_photo'],
 ['result history / employment','select count(*)::int as n from payroll_employee_result_history t join employment e on e.id=t.employment_id','employment','payroll_employee_result_history'],
 ['pii key','select count(*)::int as n from pii_key t','none','pii_key'],
] as const;
let b:Base,fixture:ScaleFixture,employee:SessionContext,NEW:Map<string,string>;

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 const t=b.tenantId;
 // One row per person of the tenant in each person-keyed table, and one result-history row and PII key per employment.
 await owner.client`insert into employee_tp3(tenant_id,person_id,assessment_year) select ${t}::uuid,p.id,2026 from person p where p.tenant_id=${t}::uuid`;
 await owner.client`insert into tp1_relief(tenant_id,person_id,assessment_year,status,tp1_amount,deduction_month,approved_month) select ${t}::uuid,p.id,2025,'approved',120,1,1 from person p where p.tenant_id=${t}::uuid`;
 await owner.client`insert into employee_dependent(tenant_id,person_id,full_name,relationship) select ${t}::uuid,p.id,'Fictional family member','child' from person p where p.tenant_id=${t}::uuid`;
 await owner.client`insert into person_emergency_contact(tenant_id,person_id,full_name,mobile_phone,priority) select ${t}::uuid,p.id,'Fictional contact','0188888888','primary' from person p where p.tenant_id=${t}::uuid`;
 await owner.client`insert into person_photo(tenant_id,person_id,content,file_name,mime_type,size_bytes) select ${t}::uuid,p.id,'\\x89504e470d0a1a0a'::bytea,'fictional.png','image/png',8 from person p where p.tenant_id=${t}::uuid`;
 await owner.client`insert into payroll_employee_result_history(tenant_id,batch_id,employment_id,action,actor_type)
  select ${t}::uuid,(select id from payroll_batch where tenant_id=${t}::uuid order by id limit 1),e.id,'reprocess','user' from employment e where e.tenant_id=${t}::uuid`;
 await owner.client`insert into pii_key(tenant_id,subject_employment_id,kid,wrapped_dek) select ${t}::uuid,e.id,'fictional-'||e.id::text,'fictional' from employment e where e.tenant_id=${t}::uuid`;
 // Someone still employed: the fixture has leavers, whose sign-in is blocked, so the photo rule rightly shows them nothing.
 const [e]=await owner.client<{person:string}[]>`select e.person_id::text as person from employment e where e.tenant_id=${t}::uuid and e.company_id=${fixture.singleCompanyId}::uuid
  and e.terminated_on is null and not exists(select 1 from app_user u where u.person_id=e.person_id) order by e.id limit 1`;
 const userId=await createAppUser(t,e.person,'employee');
 employee={...fixture.personas.single,userId,personId:e.person,roles:['employee'],grants:[{role:'employee',companyId:null}]};
 const rules=await owner.client<{t:string;p:string;q:string}[]>`select tablename::text as t,policyname::text as p,qual as q from pg_policies where schemaname='public'
  and tablename in ${owner.client(TABLES.map(x=>x.table))}`;
 NEW=new Map(rules.filter(r=>TABLES.some(x=>x.table===r.t&&x.policy===r.p)).map(r=>[r.t,r.q]));
 expect(NEW.size).toBe(TABLES.length);
 await owner.client.unsafe(`analyze public.employment, public.person, public.app_user, ${TABLES.map(x=>'public.'+x.table).join(', ')}`);
},CASE_TIMEOUT);
afterAll(closeAll);

type PlanNode={'Node Type':string;'Relation Name'?:string;Filter?:string;'Index Cond'?:string;Plans?:PlanNode[]};
/** executionMs and planningMs are one warm sample, held to the absolute ceilings. fastestMs is the fastest of SAMPLES warm
 * samples, used only to compare the old text with the new. */
type Timed={n:number;executionMs:number;planningMs:number;fastestMs:number;filters:string[]};
/** One sample of a statement of a few milliseconds also measures the runner: on batch 38 (run 52020281073) one slow moment
 * gave 33 ms where earlier gates gave 10 to 17 ms. The fastest sample is the statement's own cost; a dearer rule is dearer in all. */
const SAMPLES=5;
/** Every scan's relation, index condition and filter, in plan order: shows which row-security clause runs first. */
function filters(node:PlanNode):string[]{
 const own=node['Relation Name']?[`${node['Node Type']} ${node['Relation Name']}${node['Index Cond']?' index '+node['Index Cond']:''}${node.Filter?' filter '+node.Filter:''}`]:[];
 return [...own,...(node.Plans??[]).flatMap(filters)];
}
const ROLLBACK=new Error('rollback the rule swap');
/** One statement under the old or new rule texts, as ai_hr_app with the persona's claims, in a transaction rolled back after. */
async function timed(ctx:SessionContext,rule:'old'|'new',template:string):Promise<Timed>{
 let out:Timed|undefined;
 const statement=template.replace('$PERSON',String(ctx.personId));
 try{
  await owner.client.begin(async tx=>{
   await tx.unsafe(`set local statement_timeout = '120s'`);
   for(const x of TABLES)await tx.unsafe(`alter policy ${x.policy} on public.${x.table} using (${rule==='old'?x.old:NEW.get(x.table)!})`);
   await tx.unsafe(`select set_config('app.tenant_id',$1,true),set_config('app.user_id',$2,true),set_config('app.roles',$3,true),
    set_config('app.grants',$4,true),set_config('jit','off',true)`,[ctx.tenantId,ctx.userId??'',(ctx.roles??[]).join(','),JSON.stringify(ctx.grants??[])]);
   await tx.unsafe('set local role ai_hr_app');
   const [count]=await tx.unsafe(statement) as unknown as {n:number}[];
   for(let warm=0;warm<2;warm++)await tx.unsafe(`explain (analyze, format json) ${statement}`);
   const plans:{'Execution Time':number;'Planning Time':number;Plan:PlanNode}[]=[];
   for(let sample=0;sample<SAMPLES;sample++){
    const rows=await tx.unsafe(`explain (analyze, buffers, format json) ${statement}`);
    plans.push(((rows[0] as Record<string,unknown>)['QUERY PLAN'] as typeof plans)[0]);
   }
   const plan=plans[0];
   out={n:count.n,executionMs:plan['Execution Time'],planningMs:plan['Planning Time'],
    fastestMs:Math.min(...plans.map(p=>p['Execution Time'])),filters:filters(plan.Plan)};
   throw ROLLBACK;
  });
 }catch(error){if(error!==ROLLBACK)throw error;}
 return out!;
}

type Persona='group'|'multi'|'single'|'employee';
/** Independent owner counts of what each rule text admits for a persona (row security off). */
async function expected(persona:Persona,label:string,rule:'old'|'new'):Promise<number>{
 const t=b.tenantId,ctx=persona==='employee'?employee:fixture.personas[persona],single=fixture.singleCompanyId;
 const [,,join,table]=STATEMENTS.find(s=>s[0]===label)!;
 const admin=persona!=='employee',scoped=persona==='single';
 // The installed person_rls (10360) for the person join: everyone for group and multi; for the one-company administrator
 // their company's people, their own person and the persons with no employment; for the employee their own person.
 const personRule=(col:string)=>!admin?`${col}='${ctx.personId}'`:scoped
  ?`(${col}='${ctx.personId}' or exists(select 1 from employment x where x.person_id=${col} and x.company_id='${single}') or not exists(select 1 from employment x where x.person_id=${col}))`
  :'true';
 // employment_rls (unchanged): an administrator sees the employments of their companies (all, for group and multi) and their own.
 const employmentRule=!admin?`e.person_id='${ctx.personId}'`:scoped?`(e.company_id='${single}' or e.person_id='${ctx.personId}')`:'true';
 let where:string;
 if(table==='payroll_employee_result_history'||table==='pii_key'){
  const col=table==='pii_key'?'t.subject_employment_id':'t.employment_id';
  where=!admin?'false':rule==='new'&&scoped?`exists(select 1 from employment y where y.id=${col} and y.company_id='${single}' and y.voided_at is null)`:'true';
 }else where=rule==='new'||!admin?personRule('t.person_id'):'true';
 if(label==='own photo')where+=` and t.person_id='${ctx.personId}'`;
 const from=join==='person'?`${table} t join person p on p.id=t.person_id and p.voided_at is null and ${personRule('p.id')}`
  :join==='employment'?`${table} t join employment e on e.id=t.employment_id and e.voided_at is null and ${employmentRule}`:`${table} t`;
 const [row]=await owner.client.unsafe(`select count(*)::int as n from ${from} where t.tenant_id='${t}' and ${where}`) as unknown as {n:number}[];
 return row.n;
}

describe('10380 old vs new rule text at group scale (71 companies, 1,000 employments)',()=>{
 it('the installed rules are the new text, and the old text is the reviewed predecessor',()=>{
  for(const x of TABLES){
   expect(NEW.get(x.table),x.table).toContain('app.is_group_admin()');
   expect(x.old,x.table).toMatch(/app\.is_admin\(\)/);
  }
 });

 it('stays bounded for every persona, costs no more than the old text, and narrows only the one-company administrator',async()=>{
  expect(fixture.companyIds).toHaveLength(71);
  const round=(n:number)=>Math.round(n*100)/100;
  let narrowed=0;
  for(const persona of ['group','multi','single','employee'] as const){
   const ctx=persona==='employee'?employee:fixture.personas[persona];
   for(const [label,statement,,table] of STATEMENTS){
    const {before,after}=await measureAgainWhenSlow(`${persona} ${label}`,async within=>{
     const before=await timed(ctx,'old',statement);
     const after=await timed(ctx,'new',statement);
     for(const [rule,t] of [['old',before],['new',after]] as const)
      console.log('POLICY_TIMING_10380 '+JSON.stringify({persona,label,rule,count:t.n,executionMs:round(t.executionMs),fastestMs:round(t.fastestMs),planningMs:round(t.planningMs)}));
     for(const t of [before,after]){
      within(`${persona} ${label}: execution ms`,t.executionMs,label==='photo'?PHOTO_SCAN_LIMIT_MS:LIMITS.executionMs);
      within(`${persona} ${label}: planning ms`,t.planningMs,LIMITS.planningMs);
     }
     expect(before.n,`${persona} ${label}: old count`).toBe(await expected(persona,label,'old'));
     expect(after.n,`${persona} ${label}: new count`).toBe(await expected(persona,label,'new'));
     const adminOnly=table==='payroll_employee_result_history'||table==='pii_key';
     if(!(persona==='employee'&&adminOnly))expect(after.n,`${persona} ${label}: non-vacuous`).toBeGreaterThan(0);
     if(table==='person_photo')for(const [rule,t] of [['old',before],['new',after]] as const)
      console.log('POLICY_PLAN_10380 '+JSON.stringify({persona,label,rule,scans:t.filters}));
     // The group administrator, the all-companies administrator and the employee read under the new text at the old cost.
     // Known cost, recorded in the ADR: an employee counting the whole photo table no longer stops at their own row
     // before the restrictive access_person_photo_current_read clause (app.principal_snapshot_current(), 0579) runs on
     // each photo row. No screen reads photos that way; the real read ('own photo') keeps the old cost.
     if(persona!=='single'&&!(persona==='employee'&&label==='photo'))
      within(`${persona} ${label}: the new text costs no more than the old`,after.fastestMs,before.fastestMs*1.5+25);
     return{before,after};
    });
    if(after.n<before.n)narrowed++;
   }
  }
  // The one-company administrator's reads narrow (the leak closed) on every statement that does not already join a scoped rule.
  expect(narrowed).toBeGreaterThanOrEqual(5);
 },CASE_TIMEOUT);
});
