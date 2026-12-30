/** Migrations 12300, 12330, 12350 and 12370: domain_event with onehr_plan_event_read and the import rule as they are, and with the
 * rules they replace, timed with EXPLAIN ANALYZE on the 71-company /
 * 1,000-employment scale fixture (about 30,000 events) plus PLAN_EVENTS earlier plan and KPI events, for the reads that run as the
 * caller. The rule must hide those events from everyone but the super admin and cost no more than the ledger did. */
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import type {SessionContext} from '../db/client';
import {closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {measureAgainWhenSlow} from './helpers/timing-retake';

/** The ceilings of the ledger's other timing test (10390). */
const LIMITS={executionMs:4000,planningMs:400};
const CASE_TIMEOUT=900_000,PLAN_EVENTS=2000;
const TYPES=`('onehr.career-profile-saved','onehr.company-kpi-filled','onehr.kpis-imported','onehr.evidence-draft-edited',
 'onehr.reviewer-remark-saved','onehr.kpi-checkin-saved','onehr.talent-overall-remark-saved','onehr.goal-progress-updated','onehr.evidence-cited','onehr.evidence-response-recorded','onehr.development-goal-reviewed')`;
const STATEMENTS=[
 ['notification page',`select count(*)::int as n from (select id from domain_event where tenant_id=app.current_tenant_id() order by sequence limit 200) x`],
 ['audit trail newest page',`select count(*)::int as n from (select id from domain_event where tenant_id=app.current_tenant_id() order by occurred_at desc,id desc limit 50) x`],
 ['payroll audit events',`select count(*)::int as n from domain_event where tenant_id=app.current_tenant_id() and aggregate_type='payroll'`],
 ['whole ledger',`select count(*)::int as n from domain_event where tenant_id=app.current_tenant_id()`],
 ['plan events',`select count(*)::int as n from domain_event where tenant_id=app.current_tenant_id() and event_type in ${TYPES}`],
] as const;
let b:Base,fixture:ScaleFixture,personas:Record<'super'|'group'|'multi'|'single'|'employee',SessionContext>;

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:1000});
 const [e]=await owner.client<{person:string}[]>`select e.person_id::text as person from employment e where e.tenant_id=${b.tenantId}::uuid and e.company_id=${fixture.singleCompanyId}::uuid
  and not exists(select 1 from app_user u where u.person_id=e.person_id) order by e.id limit 1`;
 const userId=await createAppUser(b.tenantId,e.person,'employee');
 const employee:SessionContext={...fixture.personas.single,userId,personId:e.person,roles:['employee'],grants:[{role:'employee',companyId:null}]};
 personas={super:{...await entitledCtx(b,['super_admin']),grants:[{role:'super_admin',companyId:null}]},...fixture.personas,employee};
 // As the earlier code wrote them: the review the aggregate, no subject, the words inside.
 await owner.db.transaction(async tx=>{
  await tx.execute(`set local session_replication_role=replica`);
  await tx.execute(`insert into domain_event(tenant_id,event_type,aggregate_type,aggregate_id,actor_type,actor_id,payload,occurred_at)
   select '${b.tenantId}'::uuid,case i%11 when 0 then 'onehr.career-profile-saved' when 1 then 'onehr.company-kpi-filled' when 2 then 'onehr.kpis-imported' when 3 then 'onehr.evidence-draft-edited'
    when 4 then 'onehr.reviewer-remark-saved' when 5 then 'onehr.kpi-checkin-saved' when 6 then 'onehr.talent-overall-remark-saved' when 7 then 'onehr.goal-progress-updated' when 8 then 'onehr.evidence-cited' when 9 then 'onehr.evidence-response-recorded' else 'onehr.development-goal-reviewed' end,'onehr',gen_random_uuid(),'user','${userId}'::uuid,
    case when i%11=2 then jsonb_build_object('previous',(select jsonb_agg(jsonb_build_object('id',n,'actual',case when n=8 then '3' else '' end,'note','')) from generate_series(1,8) n),'next','[]'::jsonb)
     else '{"previous":null,"next":{"note":"Earlier"}}'::jsonb end,now()-i*interval '1 minute'
   from generate_series(1,${PLAN_EVENTS}) i`);
 });
 await owner.client.unsafe('analyze public.domain_event, public.employment, public.app_user, public.role_assignment');
},CASE_TIMEOUT);
afterAll(closeAll);

type Timed={n:number;executionMs:number;planningMs:number};
const ROLLBACK=new Error('rollback the rule swap');
/** One statement as ai_hr_app with the persona's claims, with or without the rule, rolled back. */
async function timed(ctx:SessionContext,rule:'without'|'with',statement:string):Promise<Timed>{
 let out:Timed|undefined;
 try{
  await owner.client.begin(async tx=>{
   await tx.unsafe(`set local statement_timeout = '120s'`);
   if(rule==='without'){
    await tx.unsafe('drop policy onehr_plan_event_read on public.domain_event');
    await tx.unsafe(`alter policy domain_event_import_pending on public.domain_event using (import_pending_attempt_id is null
     or import_pending_attempt_id::text=current_setting('app.import_attempt',true) or (current_setting('app.audit_chain_verification',true)='on' and app.is_group_admin())
     or import_pending_attempt_id=any((select app.import_released_attempt_ids())::uuid[]))`);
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

describe('12300 the plan event rule at group scale (71 companies, 1,000 employments)',()=>{
 it('hides the plan events from everyone but the super admin, and costs no more than the ledger without it',async()=>{
  expect(fixture.companyIds).toHaveLength(71);
  const round=(n:number)=>Math.round(n*100)/100;
  const counts=new Map<string,[number,number]>();
  for(const [persona,ctx] of Object.entries(personas))for(const [label,statement] of STATEMENTS){
   const {before,after}=await measureAgainWhenSlow(`${persona} ${label}`,async within=>{
    const before=await timed(ctx,'without',statement),after=await timed(ctx,'with',statement);
    for(const [rule,t] of [['without',before],['with',after]] as const)
     console.log('POLICY_TIMING_12300 '+JSON.stringify({persona,label,rule,count:t.n,executionMs:round(t.executionMs),planningMs:round(t.planningMs)}));
    for(const t of [before,after]){
     within(`${persona} ${label}: execution ms`,t.executionMs,LIMITS.executionMs);
     within(`${persona} ${label}: planning ms`,t.planningMs,LIMITS.planningMs);
    }
    within(`${persona} ${label}: the rule costs no more than the ledger without it`,after.executionMs,before.executionMs*1.5+25);
    return{before,after};
   });
   counts.set(`${persona}|${label}`,[before.n,after.n]);
  }
  expect(counts.get('super|plan events')).toEqual([PLAN_EVENTS,PLAN_EVENTS]);
  // The events exist without the rule: the guard is reached, not vacuous.
  expect(counts.get('group|plan events')).toEqual([PLAN_EVENTS,0]);
  for(const persona of Object.keys(personas)){
   if(persona!=='super')expect(counts.get(`${persona}|plan events`)![1],persona).toBe(0);
   // Nothing else leaves the ledger.
   const [ledgerBefore,ledgerAfter]=counts.get(`${persona}|whole ledger`)!,[fbBefore,fbAfter]=counts.get(`${persona}|plan events`)!;
   expect(ledgerBefore-ledgerAfter,`${persona}: only plan events leave`).toBe(fbBefore-fbAfter);
   expect(counts.get(`${persona}|payroll audit events`)![1],persona).toBe(counts.get(`${persona}|payroll audit events`)![0]);
  }
 },CASE_TIMEOUT);
});
