/** AI-native rebuild, slice S4 (migration 9520) — the acting session, on the checkpoint's test owner (a contract only
 * tests register), as real fixture users on fictional data. Every acting transaction here runs inside a real agent run
 * of a real bulk job: the run admitted by its grantor, claimed under the job's lease, its step planned, and the step
 * begun by app.ai_agent_step_begin (test/helpers/agent-run-fixture.ts).
 *
 *  1. "Do it" stays dormant: with the release gate as migrated (off), a prepared "do it" is refused as gate_closed and
 *     nothing of it is written. With the gate turned on inside this test only, it commits as the agent: decided_as
 *     agent under the mandate, the owner's receipt, and the owner's event attributed to the agent principal with the
 *     run, step and mandate. A double submit of the same commit key returns the same receipt. The gate is off after.
 *  2. Revoked mid-run: a revocation committed between prepare and commit refuses the commit at its step begin.
 *  3. Lease loss: once the job's lease capability is gone, a step cannot begin and the run's records refuse it.
 *  4. Injection and unauthorised writes: an acting transaction never writes what governs the agent (mandates, agents,
 *     the enablement and control rows, AI controls, role grants, the release gate), never reaches S3's person prepare,
 *     and S3's readers show it nothing.
 *  5. Events: the existing person-session agent events (performance, feedback, pay rules, reports) are written exactly
 *     as before; a mandate attribution outside a step is refused as forged; an invalid acting value, or acting mixed
 *     with a loop's attribution, refuses the event.
 *  6. Every routed decision table refuses an acting session (leave steps let only undecided rows through), every
 *     control table and the legacy own-leave store refuse it, and the follow-up, learning-signal and task-memory rules
 *     are RESTRICTIVE for the application role. */
import {randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {withTenant,type Tx} from '../db/client';
import {appendEvent} from '../db/events';
import {lockAccessConfigurationTx} from '../core/access-configuration-lock';
import {revokeMandate} from '../core/mandates/mandates';
import {AgentStepRefused} from '../core/agent-run/runner';
import {commitMandateChange,prepareChange} from '../core/checkpoint/path';
import {ChangeReviewError,myChangeReviewsTx} from '../core/checkpoint/record';
import {closeAll,migrateTestDb,owner,resetDb} from './harness';
import {actingServer,inActingStep,type ActingStep} from './helpers/agent-run-fixture';
import {
 TEST_CONTRACT,agentMandateFor,checkpointWorld,knobs,personRun,storedReview,testOwner,testServer,type CheckpointWorld,type OwnerKnobs,
} from './helpers/checkpoint-fixture';

let world:CheckpointWorld;
let k:OwnerKnobs;
beforeAll(migrateTestDb);
afterAll(closeAll);
afterEach(()=>vi.unstubAllEnvs());
beforeEach(async()=>{
 vi.stubEnv('AI_CONFIG_SECRET','fictional-change-review-storage-master-passphrase-12345');
 await resetDb();world=await checkpointWorld();k=knobs(world);
});

const input=()=>({employmentId:world.alice.employmentId,value:'fictional-change'});
const code=(error:unknown):string|null=>{
 const e=error as {code?:unknown;cause?:{code?:unknown}}|null;
 return typeof e?.code==='string'?e.code:typeof e?.cause?.code==='string'?e.cause.code:null;
};
const message=(error:unknown):string=>{
 const e=error as {message?:unknown;cause?:{message?:unknown}}|null;
 return [e?.message,e?.cause?.message].filter(m=>typeof m==='string').join(' | ');
};
async function gate():Promise<boolean>{
 const [row]=await owner.client<{on:boolean}[]>`select do_it_enabled as on from app.ai_agent_release_gate`;
 return row.on;
}
/** The release gate, changed only here, by the owner's own session (as the migration says only the owner may). */
async function setGate(on:boolean):Promise<void>{await owner.client`update app.ai_agent_release_gate set do_it_enabled=${on},changed_at=now() where id`;}
/** One transaction that acts for the agent at the step (Access shared, fence, step begin), then `write`. */
async function acting(step:ActingStep,write:(tx:Tx)=>Promise<unknown>):Promise<string>{
 return withTenant(step.ctx,async tx=>{
  await lockAccessConfigurationTx(tx,step.ctx.tenantId);
  await step.act.fenceTx(tx);
  await step.act.stepTx(tx,step.ctx);
  await write(tx);
 }).then(()=>'written',(error:unknown)=>code(error)??message(error));
}
const actingStep=(mandateId:string)=>({mandateId,companyId:world.alice.companyId,contract:TEST_CONTRACT});

describe('"do it" stays dormant',()=>{
 it('is refused while the release gate is off; with the gate on in this test only it commits once as the agent, attributed',async()=>{
  expect(await gate()).toBe(false);
  const mandateId=await agentMandateFor(world,world.alice);
  k.inCommit=async tx=>{await appendEvent(tx,{tenantId:world.base.tenantId,aggregateType:'checkpoint-test',aggregateId:world.alice.employmentId,
   eventType:'checkpoint-test.changed',actor:{type:'user',id:world.alice.userId},subjectEmploymentId:world.alice.employmentId,payload:{fictional:true}});};
  const key=randomUUID();
  const done=await inActingStep(world.alice.ctx,actingStep(mandateId),async step=>{
   const server=actingServer(step.act,{mandate:()=>'covers'});
   const prepared=await prepareChange(step.ctx,server,testOwner(k),step.run('covers','do_and_tell'),input());
   expect(prepared.record).toMatchObject({state:'prepared',runKind:'mandate',decision:{answer:'do_it',reason:'low_risk'}});
   const closed=await commitMandateChange(step.ctx,server,testOwner(k),prepared.record.id,key);
   const afterClosed=await storedReview(prepared.record.id);
   const [events]=await owner.client`select count(*)::int as n from public.domain_event where event_type='checkpoint-test.changed'`;
   await setGate(true);
   try{
    const first=await commitMandateChange(step.ctx,server,testOwner(k),prepared.record.id,key);
    const again=await commitMandateChange(step.ctx,server,testOwner(k),prepared.record.id,key);
    return {id:prepared.record.id,closed,afterClosed,eventsWhileClosed:events.n,first,again};
   }finally{await setGate(false);}
  });
  expect(await gate()).toBe(false);
  const r=done.result;
  // Off: refused at the acting commit, the owner's write rolled back with it.
  expect(r.closed).toEqual({outcome:'gate_closed'});
  expect(r.afterClosed).toMatchObject({state:'prepared',pending:1,decided_as:null});
  expect(r.eventsWhileClosed).toBe(0);
  // On: committed once as the agent; the same key returns the same receipt and the owner ran no second write.
  expect(r.first).toMatchObject({outcome:'committed',replayed:false,record:{state:'committed',decidedAs:'agent',decidedByUserId:world.alice.userId,
   receiptTargetId:k.receipts[1]}});
  expect(r.again).toMatchObject({outcome:'committed',replayed:true,record:{receiptTargetId:k.receipts[1]}});
  expect(k.calls.commit).toBe(2);expect(k.receipts).toHaveLength(2);
  expect(await storedReview(r.id)).toMatchObject({state:'committed',decided_as:'agent',confirm_key:key,receipt_target_id:k.receipts[1],pending:0});
  const [principal]=await owner.client`select id::text as id from app.ai_agent_principal where tenant_id=${world.base.tenantId}::uuid`;
  const rows=await owner.client<{actor_type:string;actor_id:string;payload:Record<string,unknown>}[]>`select actor_type::text,actor_id::text,payload
   from public.domain_event where event_type='checkpoint-test.changed'`;
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({actor_type:'agent',actor_id:principal.id,payload:{fictional:true,agentAttribution:{v:1,kind:'mandate',
   agentKey:'leave',mandateId,mandateVersion:1,grantorUserId:world.alice.userId,runId:done.runId,step:1}}});
 });
});

describe('revoked mid-run',()=>{
 it('a revocation committed between prepare and commit refuses the commit at its step begin, and nothing commits',async()=>{
  const mandateId=await agentMandateFor(world,world.alice);
  await setGate(true);
  try{
   const done=await inActingStep(world.alice.ctx,actingStep(mandateId),async step=>{
    const server=actingServer(step.act,{mandate:()=>'covers'});
    const prepared=await prepareChange(step.ctx,server,testOwner(k),step.run('covers','do_and_tell'),input());
    expect(prepared.record.decision.answer).toBe('do_it');
    await revokeMandate(world.alice.ctx,mandateId);
    const refused=await commitMandateChange(step.ctx,server,testOwner(k),prepared.record.id,randomUUID()).then(()=>null,(error:unknown)=>error);
    return {id:prepared.record.id,refused};
   });
   expect(done.result.refused).toBeInstanceOf(AgentStepRefused);
   expect((done.result.refused as AgentStepRefused).code).toBe('mandate_ended');
   expect(k.calls.commit).toBe(0);
   expect(await storedReview(done.result.id)).toMatchObject({state:'prepared',decided_as:null});
  }finally{await setGate(false);}
 });
});

describe('lease loss',()=>{
 it('once the job\'s lease capability is gone, the step cannot begin and nothing of the run is written',async()=>{
  const mandateId=await agentMandateFor(world,world.alice);
  let fenced:unknown=null,bare:unknown=null,prepare:unknown=null,runId='';
  await expect(inActingStep(world.alice.ctx,actingStep(mandateId),async step=>{
   runId=step.runId;
   await owner.client`update app.bulk_job_seal set capability_digest=null
    where job_id=(select r.bulk_job_id from app.ai_agent_run r where r.id=${step.runId}::uuid)`;
   // The runner fences every transaction first: the fence refuses. Without it, step begin itself refuses.
   fenced=await withTenant(step.ctx,async tx=>{await lockAccessConfigurationTx(tx,step.ctx.tenantId);await step.act.fenceTx(tx);await step.act.stepTx(tx,step.ctx);})
    .then(()=>null,(error:unknown)=>error);
   bare=await withTenant(step.ctx,async tx=>{await lockAccessConfigurationTx(tx,step.ctx.tenantId);await step.act.stepTx(tx,step.ctx);})
    .then(()=>null,(error:unknown)=>error);
   prepare=await prepareChange(step.ctx,actingServer(step.act,{mandate:()=>'covers'}),testOwner(k),step.run(),input()).then(()=>null,(error:unknown)=>error);
   return true;
  })).rejects.toThrow(/lease lost/i);
  expect(message(fenced)).toMatch(/lease lost/i);
  expect(bare).toBeInstanceOf(AgentStepRefused);expect((bare as AgentStepRefused).code).toBe('lease_lost');
  expect(message(prepare)).toMatch(/lease lost/i);
  const [reviews]=await owner.client`select count(*)::int as n from app.ai_change_review`;
  expect(reviews.n).toBe(0);
  const [step]=await owner.client`select state,began_xact is null as unbegun from app.ai_agent_run_step where run_id=${runId}::uuid and seq=1`;
  expect(step).toMatchObject({state:'planned',unbegun:true});
 });
});

describe('injection and unauthorised writes under acting',()=>{
 it('never writes what governs the agent, never reaches S3\'s person prepare, and S3\'s readers show it nothing',async()=>{
  const card=(await prepareChange(world.alice.ctx,testServer(k),testOwner(k),personRun(),input())).record.id;
  const mandateId=await agentMandateFor(world,world.alice);
  const t=world.base.tenantId;
  const done=await inActingStep(world.alice.ctx,actingStep(mandateId),async step=>{
   const attempts:Record<string,string>={
    mandate:await acting(step,tx=>tx.execute(sql`insert into public.teras_mandate(tenant_id,job_type,grantor_user_id,grantor_person_id,scope,limits,
     schedule,notify,valid_from,valid_until) values(${t}::uuid,'team_absence_weekly_summary',${world.alice.userId}::uuid,${world.alice.personId}::uuid,
     '{}'::jsonb,'{}'::jsonb,'{}'::jsonb,'each_action',now(),now()+interval '1 day')`)),
    widen:await acting(step,tx=>tx.execute(sql`update public.teras_mandate set contracts=contracts||'payroll.run@1'::text,valid_until=valid_until+interval '30 days'
     where id=${mandateId}::uuid`)),
    agent:await acting(step,tx=>tx.execute(sql`insert into app.ai_agent(tenant_id,agent_key,created_by_user_id) values(${t}::uuid,'leave',${world.alice.userId}::uuid)`)),
    enablement:await acting(step,tx=>tx.execute(sql`insert into public.teras_mandate_job_type_enablement(tenant_id,job_type,enabled,max_validity_days,
     max_runs_per_day,changed_by_user_id) values(${t}::uuid,'daily_digest',true,30,4,${world.alice.userId}::uuid)`)),
    control:await acting(step,tx=>tx.execute(sql`insert into public.teras_mandate_control(tenant_id,stopped) values(${t}::uuid,false)`)),
    role:await acting(step,tx=>tx.execute(sql`insert into public.role_assignment(tenant_id,app_user_id,company_id,role)
     values(${t}::uuid,${world.alice.userId}::uuid,null,'hr_admin')`)),
    gate:await acting(step,tx=>tx.execute(sql`update app.ai_agent_release_gate set do_it_enabled=true where id`)),
   };
   const personPrepare=await prepareChange(step.ctx,{guardTx:async(tx,ctx)=>{await step.act.fenceTx(tx);await step.act.stepTx(tx,ctx);}},
    testOwner(k),personRun(),input()).then(()=>null,(error:unknown)=>error);
   const mine=await withTenant(step.ctx,async tx=>{
    await lockAccessConfigurationTx(tx,step.ctx.tenantId);await step.act.fenceTx(tx);await step.act.stepTx(tx,step.ctx);
    return (await myChangeReviewsTx(tx)).rows.map(row=>row.id);
   });
   return {attempts,personPrepare,mine};
  });
  // Each is refused (a trigger, a privilege or a rule: SQLSTATE 42501), never written.
  for(const [name,outcome] of Object.entries(done.result.attempts))expect(outcome,name).toBe('42501');
  expect(done.result.personPrepare).toBeInstanceOf(ChangeReviewError);
  expect(done.result.mine).toEqual([]);
  expect((await withTenant(world.alice.ctx,tx=>myChangeReviewsTx(tx))).rows.map(row=>row.id)).toEqual([card]);
  expect(await gate()).toBe(false);
  const [m]=await owner.client`select contracts,valid_until<now()+interval '31 days' as same_window from public.teras_mandate where id=${mandateId}::uuid`;
  expect(m).toMatchObject({contracts:[TEST_CONTRACT+'@1'],same_window:true});
  const [counts]=await owner.client`select (select count(*)::int from public.teras_mandate where tenant_id=${t}::uuid) as mandates,
   (select count(*)::int from app.ai_agent where tenant_id=${t}::uuid) as agents,
   (select count(*)::int from public.role_assignment where app_user_id=${world.alice.userId}::uuid) as roles`;
  expect(counts).toEqual({mandates:1,agents:1,roles:1});
 });
});

describe('events',()=>{
 it('writes the existing person-session agent events exactly as before, and refuses a mandate attribution outside a step',async()=>{
  const t=world.base.tenantId;
  // The four person-session agent writers' event shapes (core/performance.ts, core/feedback.ts, core/pay-rule-ai.ts,
  // core/report-ai.ts): actor agent with no id, from a person's session. Their own test files run in the same gate.
  const shapes=[
   {aggregateType:'performance-review',aggregateId:randomUUID(),eventType:'performance-review.ai-draft-generated',subjectEmploymentId:world.alice.employmentId,
    payload:{cycleId:randomUUID(),provider:'fictional',model:'fictional-model'}},
   {aggregateType:'feedback',aggregateId:randomUUID(),eventType:'feedback.plan.drafted',subjectEmploymentId:world.alice.employmentId,
    payload:{revision:1,model:null}},
   {aggregateType:'pay-component',aggregateId:t,eventType:'pay-component.ai-rule-drafted',subjectEmploymentId:null,
    payload:{provider:'fictional',model:'fictional-model',componentCode:'FICTIONAL',ruleKind:'fixed'}},
   {aggregateType:'custom-report',aggregateId:t,eventType:'custom-report.ai-drafted',subjectEmploymentId:null,
    payload:{provider:'fictional',model:'fictional-model',datasetId:'fictional',columnCount:2}},
  ];
  for(const shape of shapes)await withTenant(world.group,tx=>appendEvent(tx,{tenantId:t,actor:{type:'agent'},...shape}));
  for(const shape of shapes){
   const [row]=await owner.client<{actor_type:string;actor_id:string|null;payload:Record<string,unknown>}[]>`select actor_type::text,actor_id::text,payload
    from public.domain_event where tenant_id=${t}::uuid and event_type=${shape.eventType}`;
   expect(row,shape.eventType).toMatchObject({actor_type:'agent',actor_id:null,payload:shape.payload});
   expect(row.payload.agentAttribution,shape.eventType).toBeUndefined();
  }
  const forged=withTenant(world.alice.ctx,tx=>appendEvent(tx,{tenantId:t,aggregateType:'checkpoint-test',aggregateId:world.alice.employmentId,
   eventType:'checkpoint-test.forged',actor:{type:'agent'},payload:{agentAttribution:{v:1,kind:'mandate',mandateId:randomUUID()}}}));
  await expect(forged).rejects.toSatisfy((error:unknown)=>code(error)==='42501');
  const [count]=await owner.client`select count(*)::int as n from public.domain_event where event_type='checkpoint-test.forged'`;
  expect(count.n).toBe(0);
 });

 it('attributes an acting step\'s event to the agent principal, and refuses an invalid acting value or one mixed with a loop',async()=>{
  const mandateId=await agentMandateFor(world,world.alice);
  const t=world.base.tenantId;
  const event=(eventType:string)=>({tenantId:t,aggregateType:'checkpoint-test',aggregateId:world.alice.employmentId,eventType,
   actor:{type:'user' as const,id:world.alice.userId},payload:{fictional:true}});
  const done=await inActingStep(world.alice.ctx,actingStep(mandateId),async step=>({
   valid:await acting(step,tx=>appendEvent(tx,event('checkpoint-test.acting'))),
   invalid:await withTenant(step.ctx,async tx=>{
    await tx.execute(sql`select set_config('app.ai_agent_acting',${JSON.stringify({v:1,run:step.runId,step:'1',mandate:mandateId,version:1,xact:'1'})},true)`);
    await appendEvent(tx,event('checkpoint-test.invalid'));
   }).then(()=>'written',(error:unknown)=>code(error)),
   loop:await acting(step,async tx=>{
    await tx.execute(sql`select set_config('app.teras_loop_attribution','{"v":1}',true)`);
    await appendEvent(tx,event('checkpoint-test.loop'));
   }),
  }));
  expect(done.result).toEqual({valid:'written',invalid:'42501',loop:'42501'});
  const [principal]=await owner.client`select id::text as id from app.ai_agent_principal where tenant_id=${t}::uuid`;
  const rows=await owner.client<{event_type:string;actor_type:string;actor_id:string;payload:Record<string,unknown>}[]>`select event_type,actor_type::text,
   actor_id::text,payload from public.domain_event where event_type like 'checkpoint-test.%' order by event_type`;
  expect(rows.map(row=>row.event_type)).toEqual(['checkpoint-test.acting']);
  expect(rows[0]).toMatchObject({actor_type:'agent',actor_id:principal.id,payload:{fictional:true,agentAttribution:{kind:'mandate',mandateId,
   runId:done.runId,step:1,grantorUserId:world.alice.userId}}});
 });
});

describe('decision and control tables refuse an acting session (the triggers themselves)',()=>{
 /** As the owner, in a transaction whose acting value is set (any value: these triggers read its presence). */
 async function underActing(statement:string):Promise<{code:string|null;message:string}|'written'>{
  try{
   await owner.client.begin(async tx=>{
    // A bound tenant, so a table's own statement-level guard (teras_mandate_control's write order) lets the row reach
    // the row triggers, where the acting refusal sorts first.
    await tx`select set_config('app.tenant_id',${world.base.tenantId},true)`;
    await tx`select set_config('app.ai_agent_acting','{"v":1}',true)`;
    await tx.unsafe(statement);
   });
   return 'written';
  }catch(error){return {code:code(error),message:message(error)};}
 }
 it('lists the routed decision tables and refuses every write but an undecided leave step',async()=>{
  const triggers=await owner.client<{rel:string;mode:string}[]>`select c.oid::regclass::text as rel,
   encode(substring(t.tgargs from 1 for length(t.tgargs)-1),'escape') as mode
   from pg_trigger t join pg_class c on c.oid=t.tgrelid where t.tgname='a_ai_agent_no_decision' order by 1`;
  expect(triggers.map(row=>row.rel).sort()).toEqual([
   'app.access_profile_value_approval','attendance_workflow_decision','attendance_workflow_participant_decision','contract_shared_approval',
   'leave_approval_step','leave_cancellation_step','letter_approval_decision','payroll_check_rule_decision','recruitment_approval_step',
   'recruitment_offer_approval','recruitment_requisition_approval','reward_cycle_readiness_signoff','reward_decision','reward_decision_override',
   'teras_loop_action_undo','teras_payroll_threshold_decision','teras_policy_approval',
  ].sort());
  for(const {rel,mode} of triggers){
   if(mode==='decided'){
    const decided=await underActing(`insert into ${rel}(status) values ('approved')`);
    expect(decided,rel).toMatchObject({code:'42501',message:expect.stringMatching(/never decides/)});
    // An undecided step passes the trigger (it fails later, on the empty row's own constraints).
    const undecided=await underActing(`insert into ${rel} default values`);
    expect(undecided,rel).not.toBe('written');
    expect((undecided as {message:string}).message,rel).not.toMatch(/never decides/);
   }else{
    expect(mode,rel).toBe('any');
    expect(await underActing(`insert into ${rel} default values`),rel).toMatchObject({code:'42501',message:expect.stringMatching(/never decides/)});
   }
  }
 });
 it('lists the control tables and the legacy own-leave store and refuses every write to them',async()=>{
  const rels=await owner.client<{rel:string}[]>`select c.oid::regclass::text as rel from pg_trigger t join pg_class c on c.oid=t.tgrelid
   where t.tgname='a_ai_agent_person_only' order by 1`;
  expect(rels.map(row=>row.rel).sort()).toEqual(['ai_control_policy','app.ai_agent','app.ai_centre_read_control','app.ai_spend_budget',
   'app.assistant_own_leave_review','probation_delegate','role_assignment','teras_mandate','teras_mandate_control',
   'teras_mandate_job_type_enablement'].sort());
  for(const {rel} of rels)
   expect(await underActing(`insert into ${rel} default values`),rel).toMatchObject({code:'42501',message:expect.stringMatching(/Only a person does this/)});
 });
 it('makes the follow-up, learning-signal and task-memory rules RESTRICTIVE for the application role while acting',async()=>{
  const policies=await owner.client<{name:string;permissive:string;roles:string[];cmd:string;rule:string}[]>`select policyname as name,permissive,
   roles::text[] as roles,cmd,coalesce(with_check,'')||' '||coalesce(qual,'') as rule from pg_policies
   where policyname in ('teras_outcome_followup_not_acting','teras_learning_signal_not_acting','teras_task_memory_not_acting') order by policyname`;
  expect(policies.map(row=>[row.name,row.permissive,row.roles,row.cmd])).toEqual([
   ['teras_learning_signal_not_acting','RESTRICTIVE',['ai_hr_app'],'INSERT'],
   ['teras_outcome_followup_not_acting','RESTRICTIVE',['ai_hr_app'],'INSERT'],
   ['teras_task_memory_not_acting','RESTRICTIVE',['ai_hr_app'],'ALL'],
  ]);
  for(const row of policies)expect(row.rule,row.name).toMatch(/NOT \(?\s*\(?SELECT app\.ai_agent_acting_present\(\)/);
 });
});
