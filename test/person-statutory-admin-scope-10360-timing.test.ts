/** Migration 10360 access-rule timing at group scale (ADR 0181 rule 2, FUTURE-BUILD-CONTRACT; ratchet
 * test/read-cost-ratchets.test.ts, policy-rewrite-evidence.json).
 *
 * 10360 replaces the unscoped app.is_admin() arm of person_rls and employee_statutory_my_rls with the group administrator,
 * or a company-scoped HR administrator for the persons of their companies and persons with no employment. On the 71-company
 * / 1,000-employment scale fixture (buildScaleFixture) plus five login-only persons, as ai_hr_app under row security with
 * JIT off, this EXPLAIN ANALYZEs, under the old (7245 / 0492) and the new (installed) rule text:
 *   person; employment / person; compensation / employment / person; employee_statutory_my / person.
 * for the group administrator, the administrator granted all 71 companies one by one, a one-company administrator and an
 * ordinary employee. Each is held to absolute ceilings; the new text may not cost much more than the old one, except for
 * the one-company administrator, whose old reads were cheap only through the leaked arm and who is held to an ordinary
 * reader's cost under the same text instead. The
 * counts are the independent owner counts: unchanged for everyone but the one-company administrator, who now sees only
 * their company's people, their own person and the login-only persons. Every measurement is printed as one
 * POLICY_TIMING_10360 line. Fictional data only. */
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import type {SessionContext} from '../db/client';
import {closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';

/** First ceilings (rule 15): generous until the CI runner's values are recorded from POLICY_TIMING_10360 lines. */
const LIMITS={executionMs:4000,planningMs:400};
const CASE_TIMEOUT=600_000;
const M7245=readFileSync('db/migrations/7245_access_visible_employment_policy_restore.sql','utf8');
const OLD_PERSON=M7245.match(/person_back constant text := \$q\$([\s\S]*?)\$q\$;/)![1];
const OLD_STATUTORY=`tenant_id = app.current_tenant_id() AND (app.is_admin() OR app.is_self_person(person_id) OR EXISTS (SELECT 1 FROM employment e
 WHERE e.person_id = employee_statutory_my.person_id AND app.can_admin_payroll_for(e.company_id)))`;
const STATEMENTS=[
 ['person','select count(*)::int as n from person p'],
 ['employment / person','select count(*)::int as n from employment e join person p on p.id=e.person_id'],
 ['compensation / employment / person','select count(*)::int as n from compensation c join employment e on e.id=c.employment_id join person p on p.id=e.person_id'],
 ['statutory / person','select count(*)::int as n from employee_statutory_my s join person p on p.id=s.person_id'],
] as const;
let b:Base,fixture:ScaleFixture,employee:SessionContext,NEW_PERSON:string,NEW_STATUTORY:string;

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 for(let i=0;i<5;i++){
  const [p]=await owner.client<{id:string}[]>`insert into person(tenant_id,full_name,primary_email) values(${b.tenantId}::uuid,${'Fictional Login Only '+i},${`login-only-${i}-${randomUUID().slice(0,8)}@fixture.test`}) returning id::text`;
  await createAppUser(b.tenantId,p.id,'employee');
 }
 const [e]=await owner.client<{person:string}[]>`select e.person_id::text as person from employment e where e.tenant_id=${b.tenantId}::uuid and e.company_id=${fixture.singleCompanyId}::uuid
  and not exists(select 1 from app_user u where u.person_id=e.person_id) and exists(select 1 from employee_statutory_my s where s.person_id=e.person_id)
  and exists(select 1 from compensation c where c.employment_id=e.id) order by e.id limit 1`;
 const userId=await createAppUser(b.tenantId,e.person,'employee');
 employee={...fixture.personas.single,userId,personId:e.person,roles:['employee'],grants:[{role:'employee',companyId:null}]};
 const rules=await owner.client<{t:string;q:string}[]>`select tablename::text as t,qual as q from pg_policies where schemaname='public'
  and ((tablename='person' and policyname='person_rls') or (tablename='employee_statutory_my' and policyname='employee_statutory_my_rls'))`;
 NEW_PERSON=rules.find(r=>r.t==='person')!.q;NEW_STATUTORY=rules.find(r=>r.t==='employee_statutory_my')!.q;
 await owner.client.unsafe('analyze public.employment, public.person, public.compensation, public.employee_statutory_my, public.app_user');
},CASE_TIMEOUT);
afterAll(closeAll);

type Timed={n:number;executionMs:number;planningMs:number};
const ROLLBACK=new Error('rollback the rule swap');
/** One statement under the given rule texts, as ai_hr_app with the persona's claims, in a transaction rolled back after. */
async function timed(ctx:SessionContext,rules:{person:string;statutory:string},statement:string):Promise<Timed>{
 let out:Timed|undefined;
 try{
  await owner.client.begin(async tx=>{
   await tx.unsafe(`set local statement_timeout = '120s'`);
   await tx.unsafe(`alter policy person_rls on public.person using (${rules.person})`);
   await tx.unsafe(`alter policy employee_statutory_my_rls on public.employee_statutory_my using (${rules.statutory})`);
   await tx.unsafe(`select set_config('app.tenant_id',$1,true),set_config('app.user_id',$2,true),set_config('app.roles',$3,true),
    set_config('app.grants',$4,true),set_config('jit','off',true)`,[ctx.tenantId,ctx.userId??'',(ctx.roles??[]).join(','),JSON.stringify(ctx.grants??[])]);
   await tx.unsafe('set local role ai_hr_app');
   const [count]=await tx.unsafe(statement) as unknown as {n:number}[];
   for(let warm=0;warm<2;warm++)await tx.unsafe(`explain (analyze, format json) ${statement}`);
   const rows=await tx.unsafe(`explain (analyze, buffers, format json) ${statement}`);
   const plan=((rows[0] as Record<string,unknown>)['QUERY PLAN'] as [{'Execution Time':number;'Planning Time':number}])[0];
   out={n:count.n,executionMs:plan['Execution Time'],planningMs:plan['Planning Time']};
   throw ROLLBACK;
  });
 }catch(error){if(error!==ROLLBACK)throw error;}
 return out!;
}

/** Independent owner counts of what each rule text should admit for a persona (row security off). */
async function expected(persona:'group'|'multi'|'single'|'employee',label:string,rule:'old'|'new'):Promise<number>{
 const t=b.tenantId,ctx=persona==='employee'?employee:fixture.personas[persona];
 const everyone=persona!=='employee'&&(rule==='old'||persona!=='single');
 // The persons each rule admits.
 const personWhere=everyone?`p.tenant_id='${t}'`:persona==='single'
  ?`p.tenant_id='${t}' and (p.id='${ctx.personId}' or exists(select 1 from employment x where x.person_id=p.id and x.company_id='${fixture.singleCompanyId}')
    or not exists(select 1 from employment x where x.person_id=p.id))`
  :`p.id='${ctx.personId}'`;
 const statutoryWhere=everyone?`s.tenant_id='${t}'`:persona==='single'
  ?`s.tenant_id='${t}' and (s.person_id='${ctx.personId}' or exists(select 1 from employment x where x.person_id=s.person_id and x.company_id='${fixture.singleCompanyId}')
    or not exists(select 1 from employment x where x.person_id=s.person_id))`
  :`s.person_id='${ctx.personId}'`;
 // Employment and compensation follow their own (unchanged) rules: an administrator sees the employments of their
 // companies (all, for group and multi) and their own; an employee only their own.
 const employmentWhere=persona==='employee'?`e.person_id='${ctx.personId}'`:persona==='single'?`(e.company_id='${fixture.singleCompanyId}' or e.person_id='${ctx.personId}')`:`e.tenant_id='${t}'`;
 const sqlFor:Record<string,string>={
  'person':`select count(*)::int as n from person p where p.voided_at is null and ${personWhere}`,
  'employment / person':`select count(*)::int as n from employment e join person p on p.id=e.person_id where e.voided_at is null and ${employmentWhere} and p.voided_at is null and ${personWhere}`,
  'compensation / employment / person':`select count(*)::int as n from compensation c join employment e on e.id=c.employment_id join person p on p.id=e.person_id
   where e.voided_at is null and ${employmentWhere} and p.voided_at is null and ${personWhere}`,
  'statutory / person':`select count(*)::int as n from employee_statutory_my s join person p on p.id=s.person_id where ${statutoryWhere} and p.voided_at is null and ${personWhere}`,
 };
 const [row]=await owner.client.unsafe(sqlFor[label]) as unknown as {n:number}[];
 return row.n;
}

describe('10360 person_rls / employee_statutory_my_rls old vs new rule text at group scale (71 companies, 1,000 employments)',()=>{
 it('the installed rules are the new text',()=>{
  for(const q of [NEW_PERSON,NEW_STATUTORY]){expect(q).toContain('app.is_group_admin()');expect(q).toContain('app.employed_person_ids()');}
  expect(OLD_PERSON).toContain('(SELECT app.is_admin()) OR');
 });

 it('stays bounded for every persona, costs no more than the old text, and narrows only the one-company administrator',async()=>{
  expect(fixture.companyIds).toHaveLength(71);
  const round=(n:number)=>Math.round(n*100)/100;
  let narrowed=0;
  const results=new Map<string,{before:Timed;after:Timed}>();
  for(const persona of ['group','multi','single','employee'] as const){
   const ctx=persona==='employee'?employee:fixture.personas[persona];
   for(const [label,statement] of STATEMENTS){
    const before=await timed(ctx,{person:OLD_PERSON,statutory:OLD_STATUTORY},statement);
    const after=await timed(ctx,{person:NEW_PERSON,statutory:NEW_STATUTORY},statement);
    results.set(`${persona}|${label}`,{before,after});
    for(const [rule,t] of [['old',before],['new',after]] as const)
     console.log('POLICY_TIMING_10360 '+JSON.stringify({persona,label,rule,count:t.n,executionMs:round(t.executionMs),planningMs:round(t.planningMs)}));
    for(const t of [before,after]){
     expect(t.executionMs,`${persona} ${label}: execution ms`).toBeLessThanOrEqual(LIMITS.executionMs);
     expect(t.planningMs,`${persona} ${label}: planning ms`).toBeLessThanOrEqual(LIMITS.planningMs);
    }
    expect(before.n,`${persona} ${label}: old count`).toBe(await expected(persona,label,'old'));
    expect(after.n,`${persona} ${label}: new count`).toBe(await expected(persona,label,'new'));
    expect(after.n,`${persona} ${label}: non-vacuous`).toBeGreaterThan(0);
    if(after.n<before.n)narrowed++;
   }
  }
  for(const [label] of STATEMENTS){
   // The group administrator, the all-companies administrator and the employee read under the new text at the old cost.
   for(const persona of ['group','multi','employee'] as const){
    const {before,after}=results.get(`${persona}|${label}`)!;
    expect(after.executionMs,`${persona} ${label}: the new text costs no more than the old`).toBeLessThanOrEqual(before.executionMs*1.5+25);
   }
   // The one-company administrator's old reads were cheap only because the leaked arm admitted every row first. Under the
   // new text the rows outside their companies take the same remaining arms an ordinary reader's rows take (the
   // unchanged visible-person set and the 7910 payroll / performance arm), so they cost what an employee's read costs.
   const single=results.get(`single|${label}`)!.after,ordinary=results.get(`employee|${label}`)!.after;
   expect(single.executionMs,`single ${label}: no dearer than an ordinary reader under the same text`).toBeLessThanOrEqual(ordinary.executionMs*1.5+25);
  }
  // Only the one-company administrator's person and statutory reads narrow; their employment joins were already scoped.
  expect(narrowed).toBeGreaterThanOrEqual(2);
 },CASE_TIMEOUT);
});
