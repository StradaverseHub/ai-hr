/** Migration 10390 (board 0bf0b3f9): old and new domain_event_read text, timed with EXPLAIN ANALYZE on the 71-company /
 * 1,000-employment scale fixture (buildScaleFixture, ~30,000 events, a third of them about an employment) for the reads
 * that run as the caller: the AI Centre's last run of a worker, the notification cursor's page, payroll audit's batch
 * events, the Audit Trail's newest page, and a whole-ledger count.
 * Personas: group (group-wide HR administrator), multi (HR administrator of all 71 companies, company by company),
 * single (HR administrator of one operating company) and an employee of that company. The group, all-companies and
 * employee readers must cost what they did; the one-company administrator's reads narrow. */
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import type {SessionContext} from '../db/client';
import {closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {NEW_USING_10390,OLD_USING_10390} from './helpers/domain-event-scope-10390';
import {measureAgainWhenSlow} from './helpers/timing-retake';

/** First ceilings (rule 15): generous until the CI runner's values are recorded from POLICY_TIMING_10390 lines. */
const LIMITS={executionMs:4000,planningMs:400};
const CASE_TIMEOUT=900_000;
const STATEMENTS=[
 ['ai centre last run',`select count(*)::int as n from (select max(occurred_at) from domain_event where tenant_id=app.current_tenant_id() and event_type='orchestrator.readiness-checked') x`,'max'],
 ['notification page',`select count(*)::int as n from (select id from domain_event where tenant_id=app.current_tenant_id() order by sequence limit 200) x`,'page'],
 ['payroll audit events',`select count(*)::int as n from domain_event where tenant_id=app.current_tenant_id() and aggregate_type='payroll'`,'count'],
 ['audit trail newest page',`select count(*)::int as n from (select id from domain_event where tenant_id=app.current_tenant_id() order by occurred_at desc,id desc limit 50) x`,'page'],
 ['whole ledger',`select count(*)::int as n from domain_event where tenant_id=app.current_tenant_id()`,'count'],
 ['about an employee',`select count(*)::int as n from domain_event where tenant_id=app.current_tenant_id() and subject_employment_id is not null`,'count'],
] as const;
let b:Base,fixture:ScaleFixture,employee:SessionContext;

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:1000});
 const [e]=await owner.client<{person:string}[]>`select e.person_id::text as person from employment e where e.tenant_id=${b.tenantId}::uuid and e.company_id=${fixture.singleCompanyId}::uuid
  and not exists(select 1 from app_user u where u.person_id=e.person_id)
  and exists(select 1 from domain_event d where d.subject_employment_id=e.id) order by e.id limit 1`;
 const userId=await createAppUser(b.tenantId,e.person,'employee');
 employee={...fixture.personas.single,userId,personId:e.person,roles:['employee'],grants:[{role:'employee',companyId:null}]};
 await owner.client.unsafe('analyze public.domain_event, public.employment, public.app_user');
},CASE_TIMEOUT);
afterAll(closeAll);

type Timed={n:number;executionMs:number;planningMs:number};
const ROLLBACK=new Error('rollback the rule swap');
/** One statement under the old or new domain_event_read text, as ai_hr_app with the persona's claims, rolled back. */
async function timed(ctx:SessionContext,rule:'old'|'new',statement:string):Promise<Timed>{
 let out:Timed|undefined;
 try{
  await owner.client.begin(async tx=>{
   await tx.unsafe(`set local statement_timeout = '120s'`);
   await tx.unsafe(`alter policy domain_event_read on public.domain_event using (${rule==='old'?OLD_USING_10390:NEW_USING_10390})`);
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

type Persona='group'|'multi'|'single'|'employee';
const ctxOf=(persona:Persona)=>persona==='employee'?employee:fixture.personas[persona];
/** Expected counts for the count statements. The group administrator: an independent owner count (row security off) of
 * every event of the tenant. The other administrators also pass the restrictive policies, which hide the fixture's
 * feedback events from a non-group administrator, so their count is taken under the OLD text as the same persona with
 * the intended narrowing written out as a plain predicate: every event for the all-companies administrator; for the
 * one-company administrator events about no employee, about an employment of their company, or about their own. */
async function expected(persona:Exclude<Persona,'employee'>,rule:'old'|'new',filter:string):Promise<number>{
 const ctx=ctxOf(persona);
 if(persona==='group'){
  const [row]=await owner.client.unsafe(`select count(*)::int as n from domain_event where tenant_id='${b.tenantId}' and ${filter}`) as unknown as {n:number}[];
  return row.n;
 }
 const narrowed=rule==='new'&&persona==='single'
  ?` and (subject_employment_id is null or subject_employment_id in (select id from employment where company_id='${fixture.singleCompanyId}')
    or subject_employment_id in (select id from employment where person_id='${ctx.personId}'))`:'';
 return (await timed(ctx,'old',`select count(*)::int as n from domain_event where tenant_id=app.current_tenant_id() and ${filter}${narrowed}`)).n;
}
const FILTERS:Record<string,string>={'payroll audit events':`aggregate_type='payroll'`,'whole ledger':'true','about an employee':'subject_employment_id is not null'};

describe('10390 old vs new domain_event_read at group scale (71 companies, 1,000 employments)',()=>{
 it('stays bounded for every persona, costs no more than the old text, and narrows only the one-company administrator',async()=>{
  expect(fixture.companyIds).toHaveLength(71);
  const [events]=await owner.client<{n:number;s:number}[]>`select count(*)::int as n,count(subject_employment_id)::int as s from domain_event where tenant_id=${b.tenantId}::uuid`;
  expect(events.n).toBeGreaterThan(20_000);
  expect(events.s).toBeGreaterThan(1_000);
  const round=(n:number)=>Math.round(n*100)/100;
  const results=new Map<string,{before:Timed;after:Timed}>();
  let narrowed=0;
  for(const persona of ['group','multi','single','employee'] as const){
   const ctx=ctxOf(persona);
   for(const [label,statement,shape] of STATEMENTS){
    const {before,after}=await measureAgainWhenSlow(`${persona} ${label}`,async within=>{
     const before=await timed(ctx,'old',statement),after=await timed(ctx,'new',statement);
     for(const [rule,t] of [['old',before],['new',after]] as const)
      console.log('POLICY_TIMING_10390 '+JSON.stringify({persona,label,rule,count:t.n,executionMs:round(t.executionMs),planningMs:round(t.planningMs)}));
     for(const t of [before,after]){
      within(`${persona} ${label}: execution ms`,t.executionMs,LIMITS.executionMs);
      within(`${persona} ${label}: planning ms`,t.planningMs,LIMITS.planningMs);
     }
     // The employee's own set is their employment and, if they head a department, its members: compared old to new only.
     if(shape==='count'&&persona!=='employee'){
      expect(before.n,`${persona} ${label}: old count`).toBe(await expected(persona as Exclude<Persona,'employee'>,'old',FILTERS[label]));
      expect(after.n,`${persona} ${label}: new count`).toBe(await expected(persona as Exclude<Persona,'employee'>,'new',FILTERS[label]));
     }
     if(persona!=='single')expect(after.n,`${persona} ${label}: unchanged`).toBe(before.n);
     // The one-company administrator's reads narrow and are held to the ceilings above only.
     if(persona!=='single')within(`${persona} ${label}: the new text costs no more than the old`,after.executionMs,before.executionMs*1.5+25);
     return{before,after};
    });
    results.set(`${persona}|${label}`,{before,after});
    if(after.n<before.n)narrowed++;
   }
  }
  // The one-company administrator loses the other companies' employee events: the whole-ledger and about-an-employee counts.
  expect(results.get('single|about an employee')!.after.n).toBeGreaterThan(0);
  expect(narrowed).toBeGreaterThanOrEqual(2);
 },CASE_TIMEOUT);
});
