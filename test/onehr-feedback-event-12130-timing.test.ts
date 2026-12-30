/** Migration 12130: domain_event with and without onehr_feedback_event_read, timed with EXPLAIN ANALYZE on the 71-company /
 * 1,000-employment scale fixture (about 30,000 events) plus FEEDBACK 360 feedback events, for the reads that run as the
 * caller. The rule must hide those events from everyone but the super admin and cost no more than the ledger did. */
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import type {SessionContext} from '../db/client';
import {closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {measureAgainWhenSlow} from './helpers/timing-retake';

/** The ceilings of the ledger's other timing test (10390). */
const LIMITS={executionMs:4000,planningMs:400};
const CASE_TIMEOUT=900_000,FEEDBACK=2000;
const TYPES=`('onehr.feedback-submitted','onehr.feedback-declined')`;
const STATEMENTS=[
 ['notification page',`select count(*)::int as n from (select id from domain_event where tenant_id=app.current_tenant_id() order by sequence limit 200) x`],
 ['audit trail newest page',`select count(*)::int as n from (select id from domain_event where tenant_id=app.current_tenant_id() order by occurred_at desc,id desc limit 50) x`],
 ['payroll audit events',`select count(*)::int as n from domain_event where tenant_id=app.current_tenant_id() and aggregate_type='payroll'`],
 ['whole ledger',`select count(*)::int as n from domain_event where tenant_id=app.current_tenant_id()`],
 ['feedback events',`select count(*)::int as n from domain_event where tenant_id=app.current_tenant_id() and event_type in ${TYPES}`],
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
 // As review-access.ts writes them: the rater is the actor, the card the aggregate, no subject.
 await owner.db.transaction(async tx=>{
  await tx.execute(`set local session_replication_role=replica`);
  await tx.execute(`insert into domain_event(tenant_id,event_type,aggregate_type,aggregate_id,actor_type,actor_id,payload,occurred_at)
   select '${b.tenantId}'::uuid,case when i%10=0 then 'onehr.feedback-declined' else 'onehr.feedback-submitted' end,'onehr',gen_random_uuid(),'user','${userId}'::uuid,'{}'::jsonb,now()-i*interval '1 minute'
   from generate_series(1,${FEEDBACK}) i`);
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
   if(rule==='without')await tx.unsafe('drop policy onehr_feedback_event_read on public.domain_event');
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

describe('12130 the 360 feedback event rule at group scale (71 companies, 1,000 employments)',()=>{
 it('hides the feedback events from everyone but the super admin, and costs no more than the ledger without it',async()=>{
  expect(fixture.companyIds).toHaveLength(71);
  const round=(n:number)=>Math.round(n*100)/100;
  const counts=new Map<string,[number,number]>();
  for(const [persona,ctx] of Object.entries(personas))for(const [label,statement] of STATEMENTS){
   const {before,after}=await measureAgainWhenSlow(`${persona} ${label}`,async within=>{
    const before=await timed(ctx,'without',statement),after=await timed(ctx,'with',statement);
    for(const [rule,t] of [['without',before],['with',after]] as const)
     console.log('POLICY_TIMING_12130 '+JSON.stringify({persona,label,rule,count:t.n,executionMs:round(t.executionMs),planningMs:round(t.planningMs)}));
    for(const t of [before,after]){
     within(`${persona} ${label}: execution ms`,t.executionMs,LIMITS.executionMs);
     within(`${persona} ${label}: planning ms`,t.planningMs,LIMITS.planningMs);
    }
    within(`${persona} ${label}: the rule costs no more than the ledger without it`,after.executionMs,before.executionMs*1.5+25);
    return{before,after};
   });
   counts.set(`${persona}|${label}`,[before.n,after.n]);
  }
  expect(counts.get('super|feedback events')).toEqual([FEEDBACK,FEEDBACK]);
  // The events exist without the rule: the guard is reached, not vacuous.
  expect(counts.get('group|feedback events')).toEqual([FEEDBACK,0]);
  for(const persona of Object.keys(personas)){
   if(persona!=='super')expect(counts.get(`${persona}|feedback events`)![1],persona).toBe(0);
   // Nothing else leaves the ledger.
   const [ledgerBefore,ledgerAfter]=counts.get(`${persona}|whole ledger`)!,[fbBefore,fbAfter]=counts.get(`${persona}|feedback events`)!;
   expect(ledgerBefore-ledgerAfter,`${persona}: only feedback events leave`).toBe(fbBefore-fbAfter);
   expect(counts.get(`${persona}|payroll audit events`)![1],persona).toBe(counts.get(`${persona}|payroll audit events`)![0]);
  }
 },CASE_TIMEOUT);
});
