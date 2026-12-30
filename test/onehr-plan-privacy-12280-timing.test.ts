/** Migrations 12280, 12310 and 12320: the development plan and career profile rules before and after 12280, timed with EXPLAIN ANALYZE on the
 * 71-company / 1,000-employment scale fixture with one plan and one career profile for everybody, half of them shared; and
 * the reminder job's plan status (12310), asked for a whole cycle at once. The administrators' reads stay as they were. */
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import type {SessionContext} from '../db/client';
import {closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {measureAgainWhenSlow} from './helpers/timing-retake';

/** The ceilings of the other access-rule timing tests. */
const LIMITS={executionMs:4000,planningMs:400};
const CASE_TIMEOUT=900_000,CYCLE='00000000-0000-4000-8000-000000011400';
const STATEMENTS=[
 ['plans',`select count(*)::int as n from performance_onehr_plan where tenant_id=app.current_tenant_id()`],
 ['shared plans',`select count(*)::int as n from performance_onehr_plan where tenant_id=app.current_tenant_id() and status<>'draft'`],
 ['career profiles',`select count(*)::int as n from performance_assessment_career_profile where tenant_id=app.current_tenant_id()`],
] as const;
/** One person's plan at a time costs a company administrator or an employee the reviewer check of 0667 (about a quarter of
 *  a second here, under the earlier rule as much as under this one), so those three read a fixed sample by key, five
 *  shared plans, five drafts and the employee's own, instead of all of them. The limits stay the same. */
const SAMPLE_EACH=5;
/** The rules as 0640 and 0540 wrote them. */
const PLAN_BEFORE=`tenant_id=app.current_tenant_id() AND (EXISTS(SELECT 1 FROM app.onehr_employment e WHERE e.id=performance_onehr_plan.employment_id AND e.tenant_id=performance_onehr_plan.tenant_id AND (app.is_self_person(e.person_id)
 OR app.onehr_admin(e.company_id) AND EXISTS(SELECT 1 FROM performance_onehr_review r WHERE r.review_id=performance_onehr_plan.review_id AND r.tenant_id=e.tenant_id AND app.onehr_cycle_admin(r.cycle_id))))
 OR status<>'draft' AND app.assessment_plan_reviewer(id))`;
const CAREER_BEFORE=`tenant_id=app.current_tenant_id() AND app.assessment_career_access(employment_id)`;
let b:Base,fixture:ScaleFixture,shared=0,total=0,sample:string[]=[],personas:Record<'group'|'multi'|'single'|'employee',SessionContext>;

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:1000});
 const [e]=await owner.client<{person:string}[]>`select e.person_id::text as person from employment e where e.tenant_id=${b.tenantId}::uuid and e.company_id=${fixture.singleCompanyId}::uuid
  and not exists(select 1 from app_user u where u.person_id=e.person_id) order by e.id limit 1`;
 const userId=await createAppUser(b.tenantId,e.person,'employee');
 personas={...fixture.personas,employee:{...fixture.personas.single,userId,personId:e.person,roles:['employee'],grants:[{role:'employee',companyId:null}]}};
 await owner.db.transaction(async tx=>{
  const t=`'${b.tenantId}'::uuid`;
  await tx.execute(`set local session_replication_role=replica`);
  await tx.execute(`insert into review_cycle(id,tenant_id,name,period_start,period_end,status,rating_scale) values('${CYCLE}',${t},'Fictional Year-End','2030-01-01','2030-12-31','open','{}')`);
  await tx.execute(`insert into performance_onehr_cycle(cycle_id,tenant_id,policy) values('${CYCLE}',${t},'{"kind":"year_end"}')`);
  await tx.execute(`insert into performance_review(tenant_id,cycle_id,employment_id) select tenant_id,'${CYCLE}',id from employment where tenant_id=${t}`);
  await tx.execute(`insert into performance_onehr_review(review_id,tenant_id,cycle_id,employment_id,company_id,grade)
   select r.id,r.tenant_id,r.cycle_id,r.employment_id,e.company_id,'15' from performance_review r join employment e on e.id=r.employment_id where r.cycle_id='${CYCLE}'`);
  await tx.execute(`insert into performance_onehr_plan(tenant_id,employment_id,review_id,plan_year,status)
   select tenant_id,employment_id,review_id,2031,case when row_number() over(order by employment_id)%2=0 then 'draft' else 'shared' end from performance_onehr_review where cycle_id='${CYCLE}'`);
  // The three administrators hold a plan too, and the halving above follows random ids: fix theirs. The group
  // administrator's own is a draft, the one draft that administrator may read; the other two are shared.
  const own=(p:SessionContext)=>`(select id from employment where person_id='${p.personId}'::uuid)`;
  await tx.execute(`update performance_onehr_plan set status='shared' where employment_id in ${own(fixture.personas.multi)} or employment_id in ${own(fixture.personas.single)}`);
  await tx.execute(`update performance_onehr_plan set status='draft' where employment_id in ${own(fixture.personas.group)}`);
  await tx.execute(`insert into performance_assessment_career_profile(employment_id,tenant_id,review_id,career)
   select employment_id,tenant_id,review_id,'{"aspiration":"Invented"}'::jsonb from performance_onehr_review where cycle_id='${CYCLE}'`);
 });
 [{total,shared}]=await owner.client<{total:number;shared:number}[]>`select count(*)::int as total,count(*) filter(where status<>'draft')::int as shared from performance_onehr_plan where tenant_id=${b.tenantId}::uuid`;
 sample=(await owner.client<{employment_id:string}[]>`select employment_id::text from (select employment_id,
   row_number() over(partition by status order by employment_id) as place from performance_onehr_plan where tenant_id=${b.tenantId}::uuid) p
  where place<=${SAMPLE_EACH} or employment_id in (select id from employment where person_id=${personas.employee.personId}::uuid)`).map(row=>row.employment_id);
 await owner.client.unsafe('analyze public.employment, public.app_user, public.role_assignment, public.review_cycle, public.performance_onehr_cycle, public.performance_review, public.performance_onehr_review, public.performance_onehr_plan, public.performance_assessment_career_profile');
},CASE_TIMEOUT);
afterAll(closeAll);

type Timed={n:number;executionMs:number;planningMs:number};
const ROLLBACK=new Error('rollback the rule swap');
/** One statement as ai_hr_app with the persona's claims, under the earlier or the present rules, rolled back. */
async function timed(ctx:SessionContext,rule:'before'|'after',statement:string):Promise<Timed>{
 let out:Timed|undefined;
 try{
  await owner.client.begin(async tx=>{
   await tx.unsafe(`set local statement_timeout = '120s'`);
   if(rule==='before'){
    await tx.unsafe('drop policy onehr_plan_admin_read on public.performance_onehr_plan');
    await tx.unsafe('drop policy onehr_career_profile_admin_read on public.performance_assessment_career_profile');
    await tx.unsafe(`alter policy onehr_plan_access on public.performance_onehr_plan using(${PLAN_BEFORE})`);
    await tx.unsafe(`alter policy assessment_career_profile_access on public.performance_assessment_career_profile using(${CAREER_BEFORE})`);
   }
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

const round=(n:number)=>Math.round(n*100)/100;
const note=(persona:string,label:string,rule:string,t:Timed)=>console.log('POLICY_TIMING_12280 '+JSON.stringify({persona,label,rule,count:t.n,executionMs:round(t.executionMs),planningMs:round(t.planningMs)}));

describe('12280 the plan and career rules at group scale (71 companies, 1,000 employments)',()=>{
 it('leaves the administrators\' reads as they were, and costs no more than the earlier rules',async()=>{
  expect(fixture.companyIds).toHaveLength(71);expect(shared).toBeGreaterThan(0);expect(shared).toBeLessThan(total);expect(sample.length).toBeGreaterThanOrEqual(2*SAMPLE_EACH);
  const counts=new Map<string,[number,number]>();
  for(const [persona,ctx] of Object.entries(personas))for(const [label,whole] of STATEMENTS){
   const statement=persona==='group'?whole:`${whole} and employment_id in (${sample.map(id=>`'${id}'::uuid`).join(',')})`;
   const {before,after}=await measureAgainWhenSlow(`${persona} ${label}`,async within=>{
    const before=await timed(ctx,'before',statement),after=await timed(ctx,'after',statement);
    note(persona,label,'before',before);note(persona,label,'after',after);
    for(const t of [before,after]){
     within(`${persona} ${label}: execution ms`,t.executionMs,LIMITS.executionMs);
     within(`${persona} ${label}: planning ms`,t.planningMs,LIMITS.planningMs);
    }
    within(`${persona} ${label}: the rules cost no more than the earlier ones`,after.executionMs,before.executionMs*1.5+25);
    return{before,after};
   });
   counts.set(`${persona}|${label}`,[before.n,after.n]);
  }
  expect(counts.get('group|plans')).toEqual([total,total]);expect(counts.get('group|career profiles')).toEqual([total,total]);
  for(const persona of ['group','multi','single']){
   const [sharedBefore,sharedAfter]=counts.get(`${persona}|shared plans`)!;
   expect(sharedAfter,`${persona}: every shared plan stays`).toBe(sharedBefore);
   for(const label of ['plans','career profiles']){const [was,now]=counts.get(`${persona}|${label}`)!;expect(now,`${persona} ${label}: the same rows`).toBe(was);}
  }
  expect(counts.get('employee|plans')).toEqual([1,1]);expect(counts.get('employee|career profiles')).toEqual([1,1]);
 },CASE_TIMEOUT);

 it('gives the reminder job every plan status of a cycle in one read (12310)',async()=>{
  const job:SessionContext={tenantId:b.tenantId,userId:null,personId:null,roles:['hr_admin'],grants:[{role:'hr_admin',companyId:null}]} as SessionContext;
  const read=await measureAgainWhenSlow('reminder plan status',async within=>{
   const t=await timed(job,'after',`select count(*)::int as n from app.onehr_plan_reminder_status('${CYCLE}'::uuid)`);
   note('job','plan status','after',t);
   within('plan status: execution ms',t.executionMs,LIMITS.executionMs);within('plan status: planning ms',t.planningMs,LIMITS.planningMs);
   return t;
  });
  expect(read.n).toBe(total);
 },CASE_TIMEOUT);
});
