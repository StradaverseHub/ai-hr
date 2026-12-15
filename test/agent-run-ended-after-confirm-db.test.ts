/** AI-native rebuild, slice S7 — a run whose card the grantor confirmed, when its mandate ends before the resume tick
 * wakes it (PR 515 review item 1), against the real definers (9520, 9540), the real Today services, the real tick
 * (core/agent-run/resume-tick.ts) and the kind's real handler with the production planner factory. Fictional people
 * only. Each scenario has its own tenant, because the tick reads every tenant.
 *  1. Revoked: the grantor confirms the card (the leave request is written, the card committed, the run woken), then
 *     revokes the helper. The revocation leaves the woken run alone; the tick admits it and the runner ends it
 *     completed from its committed card, without the planner, with the card's receipt and the run's summary. Today shows
 *     it completed. A second run of the same helper, its card still prepared, ends refused mandate_ended at the
 *     revocation with its card closed refused mandate_ended.
 *  2. Expired: the same, the mandate's validity having passed (written by the owner with its triggers off: time passing,
 *     which changes no mandate row through any service). The tick's close ends the prepared run; the woken one completes.
 *  3. Stop switch: the same with the tenant's stop switch on. */
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import * as schema from '../db/schema';
import type {SessionContext} from '../db/client';
import {hireEmployee} from '../core/org';
import {grantAssistant} from '../core/assistant-grant';
import {revokeMandate,setMandateStopSwitch} from '../core/mandates/mandates';
import {
 agentRunHandler,confirmAgentRunCard,createAgent,grantAgentMandate,openAgentRunCard,plannerRouter,readTodayAgentRuns,resetAgentTickThrottle,
 runAgentTick,startLeaveSkillRun,type AgentPlannerFactory,
} from '../core/agent-run';
import {ledgerYears,leaveYearWeekdays} from './helpers/leave-year-days';
import {driveJob,enableAgentSkill,ensureAgentPrincipal,installAgentRunKind} from './helpers/agent-run-fixture';
import {adminCtx,closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';

type Login=Readonly<{employmentId:string;personId:string;userId:string;ctx:SessionContext}>;
type World=Readonly<{base:Base;group:SessionContext;emp:Login;mandateId:string;days:readonly string[]}>;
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
 return Object.freeze({base,group,emp,mandateId,days});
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
  // The validity passes: written by the owner with the guards off (a service never moves valid_until into the past).
  await owner.client.begin(async tx=>{
   await tx`set local session_replication_role=replica`;
   await tx`update public.teras_mandate set valid_from=now()-interval '2 days',valid_until=now()-interval '1 minute' where id=${x.mandateId}::uuid`;
  });
  const [m]=await owner.client<{expired:boolean;revoked:boolean}[]>`select valid_until<=now() as expired,revoked_at is not null as revoked
   from public.teras_mandate where id=${x.mandateId}::uuid`;
  expect(m).toEqual({expired:true,revoked:false});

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
});
