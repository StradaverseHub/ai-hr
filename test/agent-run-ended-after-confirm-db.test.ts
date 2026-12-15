/** AI-native rebuild, slice S7 — a run whose card the grantor answered, when its mandate ends before the resume tick
 * wakes it (PR 515 review item 1), and a run whose mandate or agent ends while its step runs (PR 515 review round 2), against
 * the real definers (9520, 9540), the real Today services, the real tick (core/agent-run/resume-tick.ts), the retention
 * runner's expiry (core/checkpoint/expiry.ts) and the kind's real handler with the production planner factory. Fictional
 * people only. Each scenario has its own tenant, because the tick reads every tenant.
 *  1. Revoked: the grantor confirms the card (the leave request is written, the card committed, the run woken), then
 *     revokes the helper. The revocation leaves the woken run alone; the tick admits it and the runner ends it
 *     completed from its committed card, without the planner, with the card's receipt and the run's summary. Today shows
 *     it completed. A second run of the same helper, its card still prepared, ends refused mandate_ended at the
 *     revocation with its card closed refused mandate_ended.
 *  2. Expired: the same, the mandate's validity having passed (written by the owner with its triggers off: time passing,
 *     which changes no mandate row through any service). The tick's close ends the prepared run; the woken one completes.
 *  3. Stop switch: the same with the tenant's stop switch on.
 *  4. Agent skills (key 1) switched off, and the agent retired: the same.
 *  5. Each other way a card ends, under a claim refusal: declined by the grantor (then revoked), expired by the retention
 *     runner (then the stop switch), refused for its own reason (then the mandate expires). The run ends by its card:
 *     completed declined, completed expired, refused with the card's reason; one summary each; Today says so.
 *  6. Round 2 item 1: the helper revoked, or the agent retired, after the step prepared and recorded its card and before
 *     the run waits on it (the unit's fence before the finish is the hook). The revocation finds the run running and
 *     leaves it; the finish then ends it refused mandate_ended and closes its card refused mandate_ended; one refused
 *     summary; Today shows it stopped because the helper ended; the tick finds nothing left.
 *  7. The phase 0 coordinator's ruling (15 December 2026): the grantor cancels a run whose card has committed, before the
 *     tick resumes it, while the resumed run is running (its planner asking for one more step, refused for the stop),
 *     before a lost unit's claim (which reads the stop), or while its planner is being asked (refused for the stop).
 *     The run completes with the card's receipt, never cancelled, and Today shows it done; a run whose card is still
 *     prepared is cancelled and its card declined. A planner unavailable with no stop still fails the run. */
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import * as schema from '../db/schema';
import {withTenant,type SessionContext,type Tx} from '../db/client';
import {hireEmployee} from '../core/org';
import {grantAssistant} from '../core/assistant-grant';
import {revokeMandate,setMandateStopSwitch} from '../core/mandates/mandates';
import type {BulkJobRow} from '../core/bulk-job';
import type {BulkJobHandler,BulkJobUnit} from '../core/bulk-job-worker';
import {retireExpiredChangeReviewsTx} from '../core/checkpoint/expiry';
import {closeChangeReviewTx} from '../core/checkpoint/record';
import {
 agentRunHandler,cancelAgentRun,confirmAgentRunCard,createAgent,discardAgentRunCard,grantAgentMandate,openAgentRunCard,plannerRouter,
 readTodayAgentRuns,resetAgentTickThrottle,retireAgent,runAgentTick,setAgentSkillEnablement,startLeaveSkillRun,PlannerUnavailable,type AgentPlannerFactory,
} from '../core/agent-run';
import {runReasonKey,runStatusKey} from '../components/agent-helpers/run-words';
import {ledgerYears,leaveYearWeekdays} from './helpers/leave-year-days';
import {driveJob,enableAgentSkill,ensureAgentPrincipal,installAgentRunKind} from './helpers/agent-run-fixture';
import {adminCtx,closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';

type Login=Readonly<{employmentId:string;personId:string;userId:string;ctx:SessionContext}>;
type World=Readonly<{base:Base;group:SessionContext;emp:Login;agentId:string;mandateId:string;days:readonly string[]}>;
type Waiting=Readonly<{runId:string;cardId:string;day:string}>;
const LIMITS={changesPerDay:10,changesPerRun:3,runsPerDay:20,stepsPerRun:8};
const router=plannerRouter({});

async function login(base:Base,group:SessionContext,name:string):Promise<Login>{
 const hired=await hireEmployee(group,{person:{fullName:name,primaryEmail:randomUUID()+'@fixture.test'},companyId:base.companyId,departmentId:base.deptA,
  employmentType:'full_time',hiredOn:'2020-01-01'});
 const userId=await createAppUser(base.tenantId,hired.personId,'employee');
 const ctx={...await entitledCtx(base,['employee']),userId,personId:hired.personId,roles:['employee'],grants:[{role:'employee',companyId:null}]} as SessionContext;
 await grantAssistant(group,{appUserId:userId});
 return Object.freeze({employmentId:hired.employmentId,personId:hired.personId,userId,ctx});
}
/** A tenant with agent skills on, its leave agent and one person's helper for it (the real grant). */
async function world(name:string):Promise<World>{
 const base=await seedBase();
 const group={...adminCtx(base),grants:[{role:'hr_admin',companyId:null}]} as SessionContext;
 await setModule(base.tenantId,'assistant','active');
 const emp=await login(base,group,`Fictional ${name} Grantor`);
 // Weekdays of today's leave year through the HR date owner (./helpers/leave-year-days), with an opening balance there.
 const days=leaveYearWeekdays(2);
 for(const {effectiveOn} of ledgerYears(days))await owner.db.insert(schema.leaveLedger).values({tenantId:base.tenantId,employmentId:emp.employmentId,
  leaveTypeId:base.annualLeaveTypeId,entryType:'accrual',days:'20',effectiveOn});
 await enableAgentSkill(base,{runsPerDay:24,stepsPerRun:8,changesPerDay:20});
 await ensureAgentPrincipal(base.tenantId);
 const agentId=await createAgent(group,'leave');
 const mandateId=await grantAgentMandate(emp.ctx,{agentId,skill:'leave.apply_for_me',companyIds:[base.companyId],
  validUntil:new Date(Date.now()+7*86_400_000),notify:'each_action',limits:LIMITS});
 return Object.freeze({base,group,emp,agentId,mandateId,days});
}
/** A run started with Run now and driven by the kind's real handler to the "ask me" card the procedure prepares. */
async function waitingOnCard(x:World,day:string):Promise<Waiting>{
 const admitted=await startLeaveSkillRun(x.emp.ctx,{mandateId:x.mandateId,companyId:x.base.companyId,intent:'apply',leaveTypeId:x.base.annualLeaveTypeId,
  startDate:day,endDate:day,operationKey:randomUUID()});
 expect(await driveJob(admitted.jobId,[agentRunHandler(router)])).toBe('completed');
 const cards=await owner.client<{id:string}[]>`select id::text from app.ai_change_review where run_id=${admitted.runId}::uuid`;
 expect(cards).toHaveLength(1);
 expect(await run(admitted.runId)).toEqual({state:'awaiting_human',reason:null,woken:false,finished:false});
 return Object.freeze({runId:admitted.runId,cardId:cards[0].id,day});
}
/** The grantor opens the card and confirms it: the leave request is theirs, the card committed, the run woken. */
async function confirm(x:World,waiting:Waiting){
 const opened=await openAgentRunCard(x.emp.ctx,waiting.runId);
 if(opened.kind!=='card')throw new Error('no card');
 expect(await confirmAgentRunCard(x.emp.ctx,waiting.runId,waiting.cardId,{reason:'Fictional confirmed before the helper ended'},opened.reviewedDigest))
  .toEqual({kind:'done'});
 expect(await card(waiting.cardId)).toEqual({state:'committed',closed_reason:null,receipt:true});
 expect(await requestsOn(x.emp.employmentId,waiting.day)).toBe(1);
 expect(await run(waiting.runId)).toEqual({state:'awaiting_human',reason:null,woken:true,finished:false});
}
async function run(runId:string){
 const [row]=await owner.client<{state:string;reason:string|null;woken:boolean;finished:boolean}[]>`select state,outcome_reason as reason,
   resume_after is not null as woken,finished_at is not null as finished from app.ai_agent_run where id=${runId}::uuid`;
 return row;
}
async function card(cardId:string){
 const [row]=await owner.client<{state:string;closed_reason:string|null;receipt:boolean}[]>`select state::text,closed_reason::text,
   receipt_kind is not null and receipt_target_id is not null as receipt from app.ai_change_review where id=${cardId}::uuid`;
 return row;
}
async function requestsOn(employmentId:string,day:string):Promise<number>{
 const [row]=await owner.client<{n:number}[]>`select count(*)::int as n from public.leave_request where employment_id=${employmentId}::uuid
  and start_date=${day}::date`;
 return row.n;
}
/** The card's receipt names the grantor's leave request on that day. */
async function receiptIsTheRequest(x:World,waiting:Waiting):Promise<boolean>{
 const [row]=await owner.client<{ok:boolean}[]>`select exists(select 1 from app.ai_change_review c join public.leave_request l
   on l.tenant_id=c.tenant_id and l.id=c.receipt_target_id where c.id=${waiting.cardId}::uuid and l.employment_id=${x.emp.employmentId}::uuid
   and l.start_date=${waiting.day}::date) as ok`;
 return row.ok;
}
async function summaries(runId:string){
 const rows=await owner.client<{kind:string}[]>`select outcome_kind::text as kind from public.teras_outcome_record where run_id=${runId}::uuid order by 1`;
 return rows.map(r=>r.kind);
}
/** One tick of the worker's agent tick, then the resumed run's job driven by the real handler with a planner factory
 * that records every run it is asked about. */
async function tickAndDrive(runId:string){
 resetAgentTickThrottle();
 const tick=await runAgentTick(owner.client,{now:()=>Date.now()});
 expect(tick.ran).toBe(true);
 expect(tick.closed).not.toContain(runId);
 expect(tick.resume?.admitted).toEqual([runId]);
 const jobs=await owner.client<{id:string}[]>`select id::text as id from public.bulk_job where kind='ai_agent_run' and input->>'runId'=${runId}
  and state not in ('completed','failed','cancelled')`;
 expect(jobs).toHaveLength(1);
 const asked:string[]=[];
 const watched:AgentPlannerFactory=scope=>{const planner=router(scope);return {next:async input=>{asked.push(scope.runId);return planner.next(input);}};};
 expect(await driveJob(jobs[0].id,[agentRunHandler(watched)])).toBe('completed');
 return {tick,asked};
}
const today=async(x:World)=>(await readTodayAgentRuns(x.emp.ctx)).map(r=>[r.runId,r.state,r.reason]);
const ENDED={state:'refused',reason:'mandate_ended',woken:false,finished:true};
const COMPLETED={state:'completed',reason:null,woken:false,finished:true};
const CARD_ENDED={state:'refused',closed_reason:'mandate_ended',receipt:false};
const WOKEN={state:'awaiting_human',reason:null,woken:true,finished:false};
const SKILLS_OFF={enabled:false,maxValidityDays:90,maxRunsPerDay:24,maxStepsPerRun:8,maxChangesPerDay:20};

/** The mandate's validity passes: written by the owner with the guards off (a service never moves valid_until into the
 * past; time passing changes no row). */
async function expireMandate(x:World){
 await owner.client.begin(async tx=>{
  await tx`set local session_replication_role=replica`;
  await tx`update public.teras_mandate set valid_from=now()-interval '2 days',valid_until=now()-interval '1 minute' where id=${x.mandateId}::uuid`;
 });
 const [m]=await owner.client<{expired:boolean;revoked:boolean}[]>`select valid_until<=now() as expired,revoked_at is not null as revoked
  from public.teras_mandate where id=${x.mandateId}::uuid`;
 expect(m).toEqual({expired:true,revoked:false});
}
/** The card's 72 hours pass (written by the owner with the guards off, its sealed input and approvers with it, as
 * test/helpers/checkpoint-fixture.ts ageReview does), then the retention runner's real pass closes it expired in the
 * owner's own session, which wakes its run. */
async function expireCard(waiting:Waiting){
 await owner.client.begin(async tx=>{
  await tx`set local session_replication_role=replica`;
  await tx`update app.ai_change_review set created_at=now()-interval '73 hours',expires_at=now()-interval '1 hour' where id=${waiting.cardId}::uuid`;
  await tx`update app.ai_change_review_pending set expires_at=now()-interval '1 hour' where review_id=${waiting.cardId}::uuid`;
  await tx`update app.ai_change_review_approver set expires_at=now()-interval '1 hour' where review_id=${waiting.cardId}::uuid`;
 });
 const expired=await owner.db.transaction(tx=>retireExpiredChangeReviewsTx(tx as unknown as Tx),{isolationLevel:'read committed'});
 expect(expired).toBeGreaterThanOrEqual(1);
}
/** A run started with Run now, driven by the kind's real handler, whose mandate or agent `end`s after the step prepared
 * and recorded its "ask me" card and before the run waits on it: the unit's fence before the run's finish is the hook
 * (the step is recorded done, the run still running). The ending finds the run running and leaves it (checked in the
 * hook); the finish decides. */
async function endedBeforeWait(x:World,day:string,end:()=>Promise<unknown>):Promise<Waiting>{
 const admitted=await startLeaveSkillRun(x.emp.ctx,{mandateId:x.mandateId,companyId:x.base.companyId,intent:'apply',leaveTypeId:x.base.annualLeaveTypeId,
  startDate:day,endDate:day,operationKey:randomUUID()});
 let hooked=0;
 const inner=agentRunHandler(router);
 const handler:BulkJobHandler=Object.freeze({...inner,finalize:(ctx:SessionContext,job:BulkJobRow,unit:BulkJobUnit)=>inner.finalize!(ctx,job,{...unit,
  async fenceTx(tx:Tx){
   const [at]=await owner.client<{run:string;step:string|null;answer:string|null;cards:string[]}[]>`select r.state as run,
     (select s.state from app.ai_agent_run_step s where s.run_id=r.id and s.tool='run' order by s.seq desc limit 1) as step,
     (select s.answer from app.ai_agent_run_step s where s.run_id=r.id and s.tool='run' order by s.seq desc limit 1) as answer,
     array(select c.state::text from app.ai_change_review c where c.run_id=r.id order by c.id) as cards
    from app.ai_agent_run r where r.id=${admitted.runId}::uuid`;
   if(hooked===0&&at.run==='running'&&at.step==='done'&&at.answer==='ask_me'){
    hooked++;
    expect(at.cards).toEqual(['prepared']);
    await end();
    // The ending's trigger found the run running: it is still running and its card still prepared.
    expect(await run(admitted.runId)).toEqual({state:'running',reason:null,woken:false,finished:false});
    const [prepared]=await owner.client<{state:string}[]>`select state::text from app.ai_change_review where run_id=${admitted.runId}::uuid`;
    expect(prepared.state).toBe('prepared');
   }
   await unit.fenceTx(tx);
  }})});
 expect(await driveJob(admitted.jobId,[handler])).toBe('completed');
 expect(hooked).toBe(1);
 const cards=await owner.client<{id:string}[]>`select id::text from app.ai_change_review where run_id=${admitted.runId}::uuid`;
 expect(cards).toHaveLength(1);
 return Object.freeze({runId:admitted.runId,cardId:cards[0].id,day});
}
/** What Today's screen says of a run (components/agent-helpers/run-words.ts): its status key and, when stopped, why. */
const shown=(state:string,reason:string|null)=>[runStatusKey(state,reason),runStatusKey(state,reason)==='stopped'?runReasonKey(reason):null];

beforeAll(async()=>{
 vi.stubEnv('AI_CONFIG_SECRET','fictional-change-review-storage-master-passphrase-12345');
 await migrateTestDb();
 await resetDb();
 await installAgentRunKind();
},180_000);
afterAll(async()=>{vi.unstubAllEnvs();await closeAll();});

describe('a run whose card was confirmed before its mandate ended',()=>{
 it('revoked: completes from its committed card with the receipt, without the planner; a prepared card still ends refused',async()=>{
  const x=await world('Revoked After Confirm');
  const confirmed=await waitingOnCard(x,x.days[0]),prepared=await waitingOnCard(x,x.days[1]);
  await confirm(x,confirmed);
  await revokeMandate(x.emp.ctx,x.mandateId);
  // The revocation ends the run still waiting on its prepared card and closes the card; the woken one is left.
  expect(await run(prepared.runId)).toEqual(ENDED);
  expect(await card(prepared.cardId)).toEqual(CARD_ENDED);
  expect(await run(confirmed.runId)).toEqual({state:'awaiting_human',reason:null,woken:true,finished:false});
  expect(await card(confirmed.cardId)).toEqual({state:'committed',closed_reason:null,receipt:true});

  const {asked}=await tickAndDrive(confirmed.runId);
  expect(await run(confirmed.runId)).toEqual(COMPLETED);
  expect(asked).toEqual([]);
  expect(await card(confirmed.cardId)).toEqual({state:'committed',closed_reason:null,receipt:true});
  expect(await receiptIsTheRequest(x,confirmed)).toBe(true);
  expect(await requestsOn(x.emp.employmentId,confirmed.day)).toBe(1);
  expect(await requestsOn(x.emp.employmentId,prepared.day)).toBe(0);
  expect(await summaries(confirmed.runId)).toEqual(['done']);
  // Today: both finished, most recently finished first.
  expect(await today(x)).toEqual([[confirmed.runId,'completed',null],[prepared.runId,'refused','mandate_ended']]);
 },240_000);

 it('expired: the tick\'s close ends the prepared run and leaves the woken one, which completes from its card',async()=>{
  const x=await world('Expired After Confirm');
  const confirmed=await waitingOnCard(x,x.days[0]),prepared=await waitingOnCard(x,x.days[1]);
  await confirm(x,confirmed);
  await expireMandate(x);

  const {tick,asked}=await tickAndDrive(confirmed.runId);
  expect(tick.closed).toEqual([prepared.runId]);
  expect(await run(prepared.runId)).toEqual(ENDED);
  expect(await card(prepared.cardId)).toEqual(CARD_ENDED);
  expect(await summaries(prepared.runId)).toEqual(['refused']);
  expect(await run(confirmed.runId)).toEqual(COMPLETED);
  expect(asked).toEqual([]);
  expect(await receiptIsTheRequest(x,confirmed)).toBe(true);
  expect(await summaries(confirmed.runId)).toEqual(['done']);
  expect(await today(x)).toEqual([[confirmed.runId,'completed',null],[prepared.runId,'refused','mandate_ended']]);
 },240_000);

 it('stop switch on: the same, the tenant stopped by its group administrator',async()=>{
  const x=await world('Stopped After Confirm');
  const confirmed=await waitingOnCard(x,x.days[0]),prepared=await waitingOnCard(x,x.days[1]);
  await confirm(x,confirmed);
  await setMandateStopSwitch(x.group,true,{reason:'Fictional stop after a confirmed card'});

  const {tick,asked}=await tickAndDrive(confirmed.runId);
  expect(tick.closed).toEqual([prepared.runId]);
  expect(await run(prepared.runId)).toEqual(ENDED);
  expect(await card(prepared.cardId)).toEqual(CARD_ENDED);
  expect(await run(confirmed.runId)).toEqual(COMPLETED);
  expect(asked).toEqual([]);
  expect(await receiptIsTheRequest(x,confirmed)).toBe(true);
  expect(await summaries(confirmed.runId)).toEqual(['done']);
  expect(await today(x)).toEqual([[confirmed.runId,'completed',null],[prepared.runId,'refused','mandate_ended']]);
 },240_000);
 it("agent skills switched off (key 1): the same, the tenant's agent skills turned off by its group administrator",async()=>{
  const x=await world('Skills Off After Confirm');
  const confirmed=await waitingOnCard(x,x.days[0]),prepared=await waitingOnCard(x,x.days[1]);
  await confirm(x,confirmed);
  expect(await setAgentSkillEnablement(x.group,SKILLS_OFF)).toMatchObject({enabled:false});

  const {tick,asked}=await tickAndDrive(confirmed.runId);
  expect(tick.closed).toEqual([prepared.runId]);
  expect(await run(prepared.runId)).toEqual(ENDED);
  expect(await card(prepared.cardId)).toEqual(CARD_ENDED);
  expect(await summaries(prepared.runId)).toEqual(['refused']);
  expect(await run(confirmed.runId)).toEqual(COMPLETED);
  expect(asked).toEqual([]);
  expect(await receiptIsTheRequest(x,confirmed)).toBe(true);
  expect(await summaries(confirmed.runId)).toEqual(['done']);
  expect(await today(x)).toEqual([[confirmed.runId,'completed',null],[prepared.runId,'refused','mandate_ended']]);
 },240_000);

 it('the agent retired: the retirement ends the prepared run, and the woken one completes from its card',async()=>{
  const x=await world('Retired After Confirm');
  const confirmed=await waitingOnCard(x,x.days[0]),prepared=await waitingOnCard(x,x.days[1]);
  await confirm(x,confirmed);
  expect(await retireAgent(x.group,x.agentId)).toBe(1);
  expect(await run(prepared.runId)).toEqual(ENDED);
  expect(await card(prepared.cardId)).toEqual(CARD_ENDED);
  expect(await run(confirmed.runId)).toEqual(WOKEN);
  const [m]=await owner.client<{revoked_by:string|null}[]>`select revoked_by from public.teras_mandate where id=${x.mandateId}::uuid`;
  expect(m.revoked_by).toBe('administrator');

  const {asked}=await tickAndDrive(confirmed.runId);
  expect(await run(confirmed.runId)).toEqual(COMPLETED);
  expect(asked).toEqual([]);
  expect(await card(confirmed.cardId)).toEqual({state:'committed',closed_reason:null,receipt:true});
  expect(await receiptIsTheRequest(x,confirmed)).toBe(true);
  expect(await requestsOn(x.emp.employmentId,prepared.day)).toBe(0);
  expect(await summaries(confirmed.runId)).toEqual(['done']);
  expect(await today(x)).toEqual([[confirmed.runId,'completed',null],[prepared.runId,'refused','mandate_ended']]);
 },240_000);
});

describe('a run whose card ended another way before its mandate did: it ends by that card (PR 515 review round 2, item 4)',()=>{
 it('declined by the grantor, then revoked: completed, declined; one summary; Today says declined',async()=>{
  const x=await world('Declined Then Revoked');
  const waiting=await waitingOnCard(x,x.days[0]);
  expect(await discardAgentRunCard(x.emp.ctx,waiting.runId,waiting.cardId)).toEqual({kind:'discarded'});
  expect(await card(waiting.cardId)).toEqual({state:'declined',closed_reason:null,receipt:false});
  expect(await run(waiting.runId)).toEqual(WOKEN);
  await revokeMandate(x.emp.ctx,x.mandateId);
  expect(await run(waiting.runId)).toEqual(WOKEN);

  const {asked}=await tickAndDrive(waiting.runId);
  expect(asked).toEqual([]);
  expect(await run(waiting.runId)).toEqual({state:'completed',reason:'declined',woken:false,finished:true});
  expect(await card(waiting.cardId)).toEqual({state:'declined',closed_reason:null,receipt:false});
  expect(await requestsOn(x.emp.employmentId,waiting.day)).toBe(0);
  expect(await summaries(waiting.runId)).toEqual(['done']);
  expect(await today(x)).toEqual([[waiting.runId,'completed','declined']]);
  expect(shown('completed','declined')).toEqual(['declined',null]);
 },240_000);

 it('expired by the retention runner, then the stop switch: completed, expired; one summary; Today says expired',async()=>{
  const x=await world('Expired Card Then Stopped');
  const waiting=await waitingOnCard(x,x.days[0]);
  await expireCard(waiting);
  expect(await card(waiting.cardId)).toEqual({state:'expired',closed_reason:null,receipt:false});
  expect(await run(waiting.runId)).toEqual(WOKEN);
  await setMandateStopSwitch(x.group,true,{reason:'Fictional stop after an expired card'});

  const {tick,asked}=await tickAndDrive(waiting.runId);
  expect(tick.closed).toEqual([]);
  expect(asked).toEqual([]);
  expect(await run(waiting.runId)).toEqual({state:'completed',reason:'expired',woken:false,finished:true});
  expect(await requestsOn(x.emp.employmentId,waiting.day)).toBe(0);
  expect(await summaries(waiting.runId)).toEqual(['done']);
  expect(await today(x)).toEqual([[waiting.runId,'completed','expired']]);
  expect(shown('completed','expired')).toEqual(['expired',null]);
 },240_000);

 it('refused for its own reason (the facts changed), then the mandate expires: refused with the card\'s reason; one summary',async()=>{
  const x=await world('Refused Card Then Expired');
  const waiting=await waitingOnCard(x,x.days[0]);
  // A confirm-time refusal (the card's facts changed), closed by the checkpoint's own service as the grantor (its starter).
  expect(await withTenant(x.emp.ctx,tx=>closeChangeReviewTx(tx,waiting.cardId,'refused','stale'))).toMatchObject({changed:true});
  expect(await card(waiting.cardId)).toEqual({state:'refused',closed_reason:'stale',receipt:false});
  expect(await run(waiting.runId)).toEqual(WOKEN);
  await expireMandate(x);

  const {tick,asked}=await tickAndDrive(waiting.runId);
  expect(tick.closed).toEqual([]);
  expect(asked).toEqual([]);
  expect(await run(waiting.runId)).toEqual({state:'refused',reason:'stale',woken:false,finished:true});
  expect(await requestsOn(x.emp.employmentId,waiting.day)).toBe(0);
  expect(await summaries(waiting.runId)).toEqual(['refused']);
  expect(await today(x)).toEqual([[waiting.runId,'refused','stale']]);
  expect(shown('refused','stale')).toEqual(['stopped','changed']);
 },240_000);
});

describe('a mandate or agent that ends while the step runs, before the run waits on its card (PR 515 review round 2, item 1)',()=>{
 const stoppedForTheHelper=async(x:World,stopped:Waiting)=>{
  expect(await run(stopped.runId)).toEqual(ENDED);
  expect(await card(stopped.cardId)).toEqual(CARD_ENDED);
  expect(await requestsOn(x.emp.employmentId,stopped.day)).toBe(0);
  // One summary, the refused one; the card's own record (written as it was prepared) says it was prepared.
  expect(await summaries(stopped.runId)).toEqual(['refused']);
  expect(await summaries(stopped.cardId)).toEqual(['prepared']);
  expect(await today(x)).toEqual([[stopped.runId,'refused','mandate_ended']]);
  expect(shown('refused','mandate_ended')).toEqual(['stopped','helperEnded']);
  // Nothing is left for the tick.
  resetAgentTickThrottle();
  const tick=await runAgentTick(owner.client,{now:()=>Date.now()});
  expect(tick.closed).not.toContain(stopped.runId);
  expect(tick.resume?.admitted??[]).not.toContain(stopped.runId);
  expect(await run(stopped.runId)).toEqual(ENDED);
 };
 it('revoked: the finish ends the run refused mandate_ended and closes its card',async()=>{
  const x=await world('Revoked During Step');
  const stopped=await endedBeforeWait(x,x.days[0],()=>revokeMandate(x.emp.ctx,x.mandateId));
  await stoppedForTheHelper(x,stopped);
 },240_000);
 it('retired: the same',async()=>{
  const x=await world('Retired During Step');
  const stopped=await endedBeforeWait(x,x.days[0],async()=>expect(await retireAgent(x.group,x.agentId)).toBe(1));
  await stoppedForTheHelper(x,stopped);
  const [m]=await owner.client<{revoked_by:string|null}[]>`select revoked_by from public.teras_mandate where id=${x.mandateId}::uuid`;
  expect(m.revoked_by).toBe('administrator');
 },240_000);
});

describe('the grantor cancels a run whose card has committed (the phase 0 coordinator\'s ruling, 15 December 2026)',()=>{
 it('before the tick resumes it: the run completes with the receipt, Today shows it done; a prepared card is still cancelled',async()=>{
  const x=await world('Cancelled After Confirm');
  const confirmed=await waitingOnCard(x,x.days[0]),prepared=await waitingOnCard(x,x.days[1]);
  await confirm(x,confirmed);
  expect(await cancelAgentRun(x.emp.ctx,confirmed.runId)).toEqual({state:'completed',changed:true,cancelRequested:true});
  expect(await run(confirmed.runId)).toEqual(COMPLETED);
  expect(await card(confirmed.cardId)).toEqual({state:'committed',closed_reason:null,receipt:true});
  expect(await receiptIsTheRequest(x,confirmed)).toBe(true);
  expect(await requestsOn(x.emp.employmentId,confirmed.day)).toBe(1);
  expect(await summaries(confirmed.runId)).toEqual(['done']);
  // A second stop changes nothing.
  expect(await cancelAgentRun(x.emp.ctx,confirmed.runId)).toEqual({state:'completed',changed:false,cancelRequested:true});
  // The stop still wins over a card still prepared: cancelled, the card declined.
  expect(await cancelAgentRun(x.emp.ctx,prepared.runId)).toEqual({state:'cancelled',changed:true,cancelRequested:true});
  expect(await run(prepared.runId)).toEqual({state:'cancelled',reason:'cancelled',woken:false,finished:true});
  expect(await card(prepared.cardId)).toMatchObject({state:'declined',receipt:false});
  expect(await requestsOn(x.emp.employmentId,prepared.day)).toBe(0);
  expect(await summaries(prepared.runId)).toEqual(['stopped']);
  expect(await today(x)).toEqual([[prepared.runId,'cancelled','cancelled'],[confirmed.runId,'completed',null]]);
  expect(shown('completed',null)).toEqual(['done',null]);
  // Nothing is left for the tick: neither run is woken.
  resetAgentTickThrottle();
  const tick=await runAgentTick(owner.client,{now:()=>Date.now()});
  expect(tick.resume?.admitted??[]).not.toContain(confirmed.runId);
  expect(await run(confirmed.runId)).toEqual(COMPLETED);
 },240_000);

 /** The confirmed run woken and admitted by one real tick: its resume job. */
 const resumeJob=async(runId:string)=>{
  resetAgentTickThrottle();
  const tick=await runAgentTick(owner.client,{now:()=>Date.now()});
  expect(tick.resume?.admitted).toEqual([runId]);
  const [job]=await owner.client<{id:string}[]>`select id::text as id from public.bulk_job where kind='ai_agent_run' and input->>'runId'=${runId}
   and state not in ('completed','failed','cancelled')`;
  return job.id;
 };
 const completedWithReceipt=async(x:World,confirmed:Waiting)=>{
  expect(await run(confirmed.runId)).toEqual(COMPLETED);
  expect(await card(confirmed.cardId)).toEqual({state:'committed',closed_reason:null,receipt:true});
  expect(await receiptIsTheRequest(x,confirmed)).toBe(true);
  expect(await requestsOn(x.emp.employmentId,confirmed.day)).toBe(1);
  expect(await summaries(confirmed.runId)).toEqual(['done']);
  expect(await today(x)).toEqual([[confirmed.runId,'completed',null]]);
 };
 /** The run's recorded steps. */
 const stepCount=async(runId:string)=>{
  const [row]=await owner.client<{n:number}[]>`select count(*)::int as n from app.ai_agent_run_step where run_id=${runId}::uuid`;
  return row.n;
 };
 it('while the resumed run is running: its stop refuses the next step the planner asks for, and the run completes',async()=>{
  const x=await world('Cancelled While Resumed');
  const confirmed=await waitingOnCard(x,x.days[0]);
  await confirm(x,confirmed);
  const before=await stepCount(confirmed.runId);
  const jobId=await resumeJob(confirmed.runId);
  // After the wake this planner asks for one more step (the balance again) before it would finish, as a model planner
  // may, where the procedure finishes at once. The stop is then read at that step's planning, not at the finish: the
  // runner's stop after a committed card (runner.ts, finish's stopAfterCommit) is what completes the run.
  const resumedAs:unknown[]=[];
  const onward:AgentPlannerFactory=scope=>{const procedure=router(scope);return {next:async input=>{
   if(input.resumed&&resumedAs.length===0){
    resumedAs.push(input.resumed);
    return {tool:'read',name:'leave.balance',input:{employmentId:input.goal.employment}};
   }
   return procedure.next(input);
  }};};
  let stopped:unknown=null;
  const inner=agentRunHandler(onward);
  const handler:BulkJobHandler=Object.freeze({...inner,finalize:(ctx:SessionContext,j:BulkJobRow,unit:BulkJobUnit)=>inner.finalize!(ctx,j,{...unit,
   async fenceTx(tx:Tx){
    // The resumed run has been claimed (running) and its planner has asked for the read: the grantor stops the run
    // before the read is planned.
    if(stopped===null&&(await run(confirmed.runId)).state==='running')stopped=await cancelAgentRun(x.emp.ctx,confirmed.runId);
    await unit.fenceTx(tx);
   }})});
  expect(await driveJob(jobId,[handler])).toBe('completed');
  expect(stopped).toEqual({state:'running',changed:true,cancelRequested:true});
  expect(resumedAs).toEqual([expect.objectContaining({state:'committed'})]);
  // The read was refused at its planning ('cancelled'), which writes no step: nothing ran after the card.
  expect(await stepCount(confirmed.runId)).toBe(before);
  await completedWithReceipt(x,confirmed);
 },240_000);

 it('a claim that reads the stop, with the committed card the run was woken by as its last: the run completes',async()=>{
  const x=await world('Cancelled Before Reclaim');
  const confirmed=await waitingOnCard(x,x.days[0]);
  await confirm(x,confirmed);
  const before=await stepCount(confirmed.runId);
  const jobId=await resumeJob(confirmed.runId);
  // The resumed run has been claimed (running): the grantor stops it, and the unit is then lost before its finish (a
  // transient error, as a lost connection raises). The kernel runs the unit again, and its claim refuses 'cancelled'.
  let stopped:unknown=null,lost=false;
  const inner=agentRunHandler(router);
  const handler:BulkJobHandler=Object.freeze({...inner,finalize:(ctx:SessionContext,j:BulkJobRow,unit:BulkJobUnit)=>inner.finalize!(ctx,j,{...unit,
   async fenceTx(tx:Tx){
    if(!lost&&(await run(confirmed.runId)).state==='running'){
     stopped=await cancelAgentRun(x.emp.ctx,confirmed.runId);
     lost=true;
     throw Object.assign(new Error('Fictional worker lost after the stop'),{code:'40001'});
    }
    await unit.fenceTx(tx);
   }})});
  expect(await driveJob(jobId,[handler])).toBe('completed');
  expect(lost).toBe(true);
  expect(stopped).toEqual({state:'running',changed:true,cancelRequested:true});
  expect(await stepCount(confirmed.runId)).toBe(before);
  await completedWithReceipt(x,confirmed);
 },240_000);

 it('while its planner is being asked: a planner refused for the stop ends the run completed, not failed',async()=>{
  const x=await world('Cancelled While Planning');
  const confirmed=await waitingOnCard(x,x.days[0]);
  await confirm(x,confirmed);
  const jobId=await resumeJob(confirmed.runId);
  // The model planner's gateway refuses a stopped run's call (app.ai_agent_run_stopped), and the planner answers that it
  // is unavailable: a planner that stops the run, then does the same.
  let stopped:unknown=null;
  const stopping:AgentPlannerFactory=()=>({next:async()=>{
   stopped=await cancelAgentRun(x.emp.ctx,confirmed.runId);
   throw new PlannerUnavailable();
  }});
  expect(await driveJob(jobId,[agentRunHandler(stopping)])).toBe('completed');
  expect(stopped).toEqual({state:'running',changed:true,cancelRequested:true});
  await completedWithReceipt(x,confirmed);
 },240_000);

 it('a planner unavailable after a committed card, with no stop, still fails the run',async()=>{
  const x=await world('Unavailable After Confirm');
  const confirmed=await waitingOnCard(x,x.days[0]);
  await confirm(x,confirmed);
  const jobId=await resumeJob(confirmed.runId);
  const unavailable:AgentPlannerFactory=()=>({next:async()=>{throw new PlannerUnavailable();}});
  expect(await driveJob(jobId,[agentRunHandler(unavailable)])).toBe('completed');
  expect(await run(confirmed.runId)).toEqual({state:'failed',reason:'planner_unavailable',woken:false,finished:true});
  expect(await card(confirmed.cardId)).toEqual({state:'committed',closed_reason:null,receipt:true});
  expect(await summaries(confirmed.runId)).toEqual(['stopped']);
 },240_000);
});
