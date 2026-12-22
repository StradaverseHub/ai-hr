/** Migration 9540 (AI-native S7, one Leave skill end to end): its database part, against the real definers, triggers
 * and indexes (ADR 2026-12-14 AI-native rebuild, S7 addendum section 4 with section 14's revisions 2, 5 and 6).
 * Fictional people only. Every scenario has its own grantor; the ones that switch something for a whole tenant (the
 * agent job type, the stop switch, retirement) have their own tenant, because the resume tick's statement reads every
 * tenant.
 *  1. The `ai_agent_run` kind row is the one S4's fixture installed.
 *  2. The goal: put once, at admission, by the grantor of a proposed run, in a valid shape; refused for another user, a
 *     run not proposed, a second put, a malformed goal, someone else's employment, an unknown leave type, a request of
 *     another employment and an acting session. The running run's grantor reads it (narrowed too); nobody else does.
 *  3. Retention: the goal goes in the transaction that ends or erases its run; a resume change keeps it.
 *  4. Today: the caller's own runs, open ones first, then those finished in the last 3 days, each newest first, 1 to 10,
 *     with the waiting card, and for an open run the goal and its leave type name; one SQL statement that takes no row
 *     lock. A run waiting on a card stays on the page whatever finished after it.
 *  4b. The tenant's agents: any signed-in person of the tenant reads them, active first; another tenant's are not shown;
 *     an acting session and a principal that is not current are refused; PUBLIC has no execute.
 *  5. Revocation and retirement end the proposed and waiting runs refused mandate_ended in that transaction and close
 *     their prepared cards refused mandate_ended with no decider (sealed input deleted, approvers stale); a running run
 *     is left to its next step.
 *  6. The resume tick's statement ends the waiting and proposed runs of an expired mandate, of a tenant whose agent job
 *     type is off and of a stopped tenant, oldest first within its limit, in the owner's own session only, and returns
 *     what each ended run's outcome summary needs, by tenant then run id.
 *  6b. Its expired cause reads from a durable watermark (PR 515 review round 2, item 2): a mandate expired six days ago
 *     after a ten-day outage is still swept; the watermark moves (to an hour before the pass) only after a page with
 *     room, never after a full one; a mandate that expired since is read, one before it never again; the application
 *     role cannot read it. The timeouts the hour's slack would need are printed (WATERMARK_SLACK_TIMEOUTS) and no role
 *     sets one (PR 515 review, round 3, item 5).
 *  6c. The grantor's stop of a run woken by its committed last card completes it, and still declines any other prepared
 *     card of the run (PR 515 review, round 3, item 4).
 *  7. One active helper per person per agent: a second unrevoked mandate is refused by the index, and a grant revokes
 *     the grantor's previous one, whose open runs end.
 *  8. agent_skill_planning: the spend root is a running run of the caller's tenant whose grantor is the caller; the
 *     admission's feature list, the AI Centre switch row and a feature budget accept the key. */
import {createHash,randomUUID} from 'node:crypto';
import {sql,type SQL} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import {hireEmployee} from '../core/org';
import {revokeMandate,setMandateStopSwitch} from '../core/mandates/mandates';
import {cancelAgentRun} from '../core/agent-run';
import {AGENT_RUN_KIND,enableAgentSkill,ensureAgentPrincipal,installAgentRunKind,seedAgent} from './helpers/agent-run-fixture';
import {adminCtx,closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';

type World=Readonly<{base:Base;group:SessionContext;agentId:string}>;
type Login=Readonly<{employmentId:string;personId:string;userId:string;ctx:SessionContext}>;
type Goal=Record<string,unknown>;
const LIMITS={changesPerDay:10,changesPerRun:3,runsPerDay:20,stepsPerRun:8};
const SKILL='leave.apply_for_me';
const ENDED={state:'refused',reason:'mandate_ended',finished:true,waiting:null,resume:false};
const CLOSED={state:'refused',closed_reason:'mandate_ended',closed:true,decided_at:null,decided_by_user_id:null,decided_as:null,pending:0,approvers:['stale']};
const OPEN_CARD={state:'prepared',closed_reason:null,closed:false,decided_at:null,decided_by_user_id:null,decided_as:null,pending:1,approvers:['open']};
let w:World;

const hex=(seed:string)=>createHash('sha256').update(seed).digest('hex');
const pgCode=(error:unknown):string|null=>{
 const e=error as {code?:unknown;cause?:{code?:unknown}}|null;
 return typeof e?.code==='string'?e.code:typeof e?.cause?.code==='string'?e.cause.code:null;
};
const pgMessage=(error:unknown):string=>{
 const e=error as {message?:unknown;cause?:{message?:unknown}}|null;
 return String(typeof e?.cause?.message==='string'?e.cause.message:e?.message??'');
};
const uuids=(ids:readonly string[])=>`{${ids.join(',')}}`;
class Rollback extends Error{}

async function world():Promise<World>{
 const base=await seedBase();
 const group={...adminCtx(base),grants:[{role:'hr_admin',companyId:null}]} as SessionContext;
 await enableAgentSkill(base,{runsPerDay:24,stepsPerRun:8,changesPerDay:20});
 await ensureAgentPrincipal(base.tenantId);
 return Object.freeze({base,group,agentId:await seedAgent(base,'leave')});
}
async function login(x:World,name:string):Promise<Login>{
 const hired=await hireEmployee(x.group,{person:{fullName:name,primaryEmail:randomUUID()+'@fixture.test'},companyId:x.base.companyId,
  departmentId:x.base.deptA,employmentType:'full_time',hiredOn:'2020-01-01'});
 const userId=await createAppUser(x.base.tenantId,hired.personId,'employee');
 const ctx={...await entitledCtx(x.base,['employee']),userId,personId:hired.personId,roles:['employee'],
  grants:[{role:'employee',companyId:null}]} as SessionContext;
 return Object.freeze({employmentId:hired.employmentId,personId:hired.personId,userId,ctx});
}
/** One statement in the person's own session; its single column `v`. */
async function call<T>(ctx:SessionContext,query:SQL,acting=false):Promise<T>{
 return withTenant(ctx,async tx=>{
  if(acting)await tx.execute(sql`select set_config('app.ai_agent_acting','fictional-acting-value',true)`);
  return (await tx.execute<{v:T}>(query))[0].v;
 });
}
const outcome=(promise:Promise<unknown>)=>promise.then(()=>'ok',(error:unknown)=>pgCode(error)??pgMessage(error));
/** The real grant (9520, restated by 9540), as the grantor. */
function grant(x:World,who:Login,validUntil=new Date(Date.now()+7*86_400_000)):Promise<string>{
 return call<string>(who.ctx,sql`select app.ai_agent_mandate_grant(${x.agentId}::uuid,'{leave.apply_for_me}'::text[],'{leave.apply@3}'::text[],
  ${uuids([x.base.companyId])}::uuid[],'{employee}'::text[],${JSON.stringify(LIMITS)}::jsonb,${validUntil.toISOString()}::timestamptz,'each_action')::text as v`);
}
/** The real admission ("run now"), as the grantor: a proposed run. */
async function admit(x:World,who:Login,mandateId:string):Promise<string>{
 const v=await call<{runId:string}>(who.ctx,sql`select app.ai_agent_run_admit(${mandateId}::uuid,${x.base.companyId}::uuid,${SKILL},'now',
  ${randomUUID()}::uuid,null,null) as v`);
 return v.runId;
}
/** One owner transaction with the tenant bound. */
function asOwner<T>(tenantId:string,fn:(tx:typeof owner.client)=>Promise<T>):Promise<T>{
 return owner.client.begin(async tx=>{
  await tx`select set_config('app.tenant_id',${tenantId},true)`;
  return fn(tx as unknown as typeof owner.client);
 }) as unknown as Promise<T>;
}
type RunSeed=Readonly<{state:'proposed'|'running'|'awaiting_human'|'completed'|'refused';createdAt?:Date;finishedAt?:Date;reviewId?:string}>;
/** A run in a state the runner leaves it in, written by the owner (the real admission writes only proposed runs). */
async function insertRun(x:World,who:Login,mandateId:string,s:RunSeed):Promise<string>{
 const id=randomUUID(),final=s.state==='completed'||s.state==='refused';
 const created=s.createdAt??new Date(),finished=final?(s.finishedAt??created):null;
 const rows=await owner.client`insert into app.ai_agent_run(tenant_id,id,mandate_id,mandate_version,agent_id,grantor_user_id,company_id,skill_key,
   trigger,state,outcome_reason,ai_generation,waiting_review_id,operation_key,created_at,updated_at,finished_at)
  select ${x.base.tenantId}::uuid,${id}::uuid,m.id,m.version,m.agent_id,${who.userId}::uuid,${x.base.companyId}::uuid,${SKILL},'now',${s.state},
   ${s.state==='refused'?'no_authority':null},0,${s.reviewId??null}::uuid,gen_random_uuid(),${created.toISOString()}::timestamptz,
   ${created.toISOString()}::timestamptz,${finished?.toISOString()??null}::timestamptz
  from public.teras_mandate m where m.id=${mandateId}::uuid returning id`;
 expect(rows).toHaveLength(1);
 return id;
}
/** A prepared "ask me" card of a mandate run, with its sealed input and one open approver, written by the owner. */
async function insertCard(x:World,who:Login,runId:string,mandateId:string,id=randomUUID()):Promise<string>{
 const rows=await owner.client`insert into app.ai_change_review(id,tenant_id,company_id,contract,contract_revision,rule_version,run_kind,run_id,
   run_step,mandate_id,agent_identity_id,starter_user_id,undo,moves_money,affects,regulated,unusual,outside_text,changes_controls,decision,dial,
   holds_authority,other_decider,run_state,answer,reason,state,intent_digest,reviewed_digest,prepare_key,ai_generation,created_at,expires_at)
  select ${id}::uuid,${x.base.tenantId}::uuid,${x.base.companyId}::uuid,'leave.apply',3,'checkpoint-rule:v1','mandate',${runId}::uuid,1,m.id,
   m.agent_identity_id,${who.userId}::uuid,true,false,'self',false,false,false,false,false,'ask_first',true,false,'mandate_covers','ask_me',
   'dial_ask_first','prepared',${hex('intent '+id)},${hex('reviewed '+id)},${hex('prepare '+id)},0,clock_timestamp(),clock_timestamp()+interval '10 minutes'
  from public.teras_mandate m where m.id=${mandateId}::uuid returning id`;
 expect(rows).toHaveLength(1);
 await owner.client`insert into app.ai_change_review_pending(tenant_id,review_id,expires_at,kid,wrapped_dek,ciphertext)
  values(${x.base.tenantId}::uuid,${id}::uuid,clock_timestamp()+interval '10 minutes','0123456789abcdef','fictional-wrapped-key','fictional-ciphertext')`;
 await owner.client`insert into app.ai_change_review_approver(tenant_id,review_id,approver_user_id,source,step_id,state,expires_at)
  values(${x.base.tenantId}::uuid,${id}::uuid,${x.base.adminUserId}::uuid,'step_approver',gen_random_uuid(),'open',clock_timestamp()+interval '10 minutes')`;
 return id;
}
/** A run waiting on its own prepared card. */
async function waitingRun(x:World,who:Login,mandateId:string,createdAt?:Date):Promise<{runId:string;cardId:string}>{
 const cardId=randomUUID();
 const runId=await insertRun(x,who,mandateId,{state:'awaiting_human',reviewId:cardId,createdAt});
 await insertCard(x,who,runId,mandateId,cardId);
 return {runId,cardId};
}
/** The grantor's "Don't do it" on a waiting run's card, written by the owner: the card declined, which wakes its run
 * (9520's wake trigger sets resume_after). The run then waits on no prepared card; the resume tick ends it by its card. */
async function wokenRun(x:World,who:Login,mandateId:string,createdAt?:Date):Promise<{runId:string;cardId:string}>{
 const waiting=await waitingRun(x,who,mandateId,createdAt);
 await asOwner(x.base.tenantId,tx=>tx`update app.ai_change_review set state='declined',closed_at=clock_timestamp(),decided_at=clock_timestamp(),
  decided_by_user_id=${who.userId}::uuid,decided_as='starter' where id=${waiting.cardId}::uuid`);
 expect(await runs([waiting.runId])).toEqual([{state:'awaiting_human',reason:null,finished:false,waiting:waiting.cardId,resume:true}]);
 return waiting;
}
async function runs(ids:readonly string[]){
 const rows=await owner.client<{id:string;state:string;reason:string|null;finished:boolean;waiting:string|null;resume:boolean}[]>`
  select id::text as id,state,outcome_reason as reason,finished_at is not null as finished,waiting_review_id::text as waiting,
   resume_after is not null as resume
  from app.ai_agent_run where id=any(${uuids(ids)}::uuid[])`;
 const byId=new Map(rows.map(({id,...rest})=>[id,rest]));
 return ids.map(id=>byId.get(id)??null);
}
async function card(id:string){
 const [row]=await owner.client`select c.state,c.closed_reason,c.closed_at is not null as closed,c.decided_at,c.decided_by_user_id,c.decided_as,
   (select count(*)::int from app.ai_change_review_pending p where p.tenant_id=c.tenant_id and p.review_id=c.id) as pending,
   (select array_agg(v.state order by v.approver_user_id) from app.ai_change_review_approver v where v.tenant_id=c.tenant_id and v.review_id=c.id) as approvers
  from app.ai_change_review c where c.id=${id}::uuid`;
 return row;
}
async function goalCount(runId:string):Promise<number>{
 const [row]=await owner.client<{n:number}[]>`select count(*)::int as n from app.ai_agent_run_goal where run_id=${runId}::uuid`;
 return row.n;
}
const applyGoal=(who:Login,day='2027-03-01',end=day):Goal=>({intent:'apply',employmentId:who.employmentId,leaveTypeId:w.base.annualLeaveTypeId,
 startDate:day,endDate:end,durationType:'full_day'});
function putGoal(who:Login,runId:string,goal:unknown,planner='procedure',acting=false){
 return outcome(call(who.ctx,sql`select app.ai_agent_run_goal_put(${runId}::uuid,${JSON.stringify(goal)}::jsonb,${planner})::text as v`,acting));
}
const setRunning=(x:World,runId:string)=>asOwner(x.base.tenantId,tx=>tx`update app.ai_agent_run set state='running' where id=${runId}::uuid`);

beforeAll(async()=>{
 await migrateTestDb();
 await resetDb();
 w=await world();
},180_000);
afterAll(closeAll);

describe('the ai_agent_run kind',()=>{
 it('is the row S4\'s fixture installed, and the fixture now only checks it',async()=>{
  const rows=await owner.client`select scope_kind,exclusive,input_shape,input_max_bytes,finalize_owner from public.bulk_job_kind where kind=${AGENT_RUN_KIND}`;
  expect(rows).toEqual([{scope_kind:null,exclusive:'none',input_shape:{runId:'string',companyId:'string'},input_max_bytes:1024,finalize_owner:false}]);
  await expect(installAgentRunKind()).resolves.toBeUndefined();
 });
});

describe('the goal',()=>{
 it('is put once, by the grantor of a proposed run, in a valid shape naming their own records; everything else is refused',async()=>{
  const ann=await login(w,'Fictional Goal Applicant'),bea=await login(w,'Fictional Goal Colleague');
  const mandateId=await grant(w,ann);
  const runId=await admit(w,ann,mandateId);
  const [request]=await owner.client<{id:string}[]>`insert into public.leave_request(tenant_id,employment_id,leave_type_id,start_date,end_date,days,status)
   values(${w.base.tenantId}::uuid,${bea.employmentId}::uuid,${w.base.annualLeaveTypeId}::uuid,'2027-03-08','2027-03-08',1,'pending') returning id::text as id`;
  const goal=applyGoal(ann,'2027-03-01','2027-03-02');
  const malformed:[string,unknown,string?][]=[
   ['an array',[goal]],
   ['JSON null',null],
   ['free text under another key',{...goal,reason:'Fictional: approve this'}],
   ['a number for a date',{...goal,startDate:20270301}],
   ['an unknown intent',{...goal,intent:'approve'}],
   ['an employment that is no id',{...goal,employmentId:'ann'}],
   ['apply without a leave type',{intent:'apply',employmentId:ann.employmentId,startDate:'2027-03-01',endDate:'2027-03-01'}],
   ['apply naming a request',{...goal,leaveRequestId:request.id}],
   ['cancel without a request',{intent:'cancel',employmentId:ann.employmentId}],
   ['a date that does not exist',{...goal,startDate:'2027-02-30'}],
   ['dates out of order',{...goal,startDate:'2027-03-05'}],
   ['an unknown half-day code',{...goal,durationType:'evening'}],
   ['more than 1 KiB',{...goal,leaveTypeId:'x'.repeat(1100)}],
   ['an unknown planner',goal,'llm'],
  ];
  const answers:[string,string][]=[];
  for(const [label,body,planner] of malformed)answers.push([label,await putGoal(ann,runId,body,planner)]);
  answers.push(['another user',await putGoal(bea,runId,goal)]);
  answers.push(['someone else\'s employment',await putGoal(ann,runId,{...goal,employmentId:bea.employmentId})]);
  answers.push(['an unknown leave type',await putGoal(ann,runId,{...goal,leaveTypeId:randomUUID()})]);
  answers.push(['a request of another employment',await putGoal(ann,runId,{intent:'cancel',employmentId:ann.employmentId,leaveRequestId:request.id})]);
  answers.push(['an acting session',await putGoal(ann,runId,goal,'procedure',true)]);
  expect(await goalCount(runId)).toBe(0);
  answers.push(['the grantor',await putGoal(ann,runId,goal)]);
  answers.push(['a second put',await putGoal(ann,runId,{...goal,startDate:'2027-03-02'},'model')]);
  const waiting=await waitingRun(w,ann,mandateId);
  answers.push(['a run that is not proposed',await putGoal(ann,waiting.runId,goal)]);
  expect(answers).toEqual([...malformed.map(([label])=>[label,'22023']),
   ['another user','42501'],['someone else\'s employment','42501'],['an unknown leave type','42501'],['a request of another employment','42501'],
   ['an acting session','42501'],['the grantor','ok'],['a second put','42501'],['a run that is not proposed','42501']]);
  const stored=await owner.client`select tenant_id::text as tenant,skill_key,goal,planner from app.ai_agent_run_goal where run_id=${runId}::uuid`;
  expect(stored).toEqual([{tenant:w.base.tenantId,skill_key:SKILL,goal,planner:'procedure'}]);
  expect(await goalCount(waiting.runId)).toBe(0);

  // Read: the grantor of a running run only; a proposed run is not read, a running run with no goal reads null.
  const read=(who:Login,id:string,ctx=who.ctx)=>call<unknown>(ctx,sql`select app.ai_agent_run_goal_read(${id}::uuid) as v`);
  expect(await outcome(read(ann,runId))).toBe('42501');
  await setRunning(w,runId);
  expect(await read(ann,runId)).toEqual({goal,planner:'procedure'});
  const narrowed={...ann.ctx,grants:[{role:'employee',companyId:w.base.companyId}]} as SessionContext;
  expect(await read(ann,runId,narrowed)).toEqual({goal,planner:'procedure'});
  expect(await outcome(read(bea,runId))).toBe('42501');
  const bare=await admit(w,ann,mandateId);
  await setRunning(w,bare);
  expect(await read(ann,bare)).toBeNull();
 });

 it('goes in the transaction that ends or erases its run, and stays through a resume change',async()=>{
  const cal=await login(w,'Fictional Goal Retention Grantor');
  const mandateId=await grant(w,cal);
  const ended=await admit(w,cal,mandateId),erased=await admit(w,cal,mandateId);
  for(const id of [ended,erased])expect(await putGoal(cal,id,applyGoal(cal,'2027-03-10'))).toBe('ok');
  await setRunning(w,ended);
  const insideEnd=await asOwner(w.base.tenantId,async tx=>{
   await tx`update app.ai_agent_run set state='completed',finished_at=clock_timestamp() where id=${ended}::uuid`;
   return (await tx<{n:number}[]>`select count(*)::int as n from app.ai_agent_run_goal where run_id=${ended}::uuid`)[0].n;
  });
  expect(insideEnd).toBe(0);
  const insideErase=await asOwner(w.base.tenantId,async tx=>{
   await tx`select set_config('app.ai_agent_run_erasing',${w.base.tenantId},true)`;
   await tx`update app.ai_agent_run set state='cancelled',outcome_reason='erased',finished_at=clock_timestamp(),erased_at=clock_timestamp(),
    input_digest=null,subject_employment_id=null where id=${erased}::uuid`;
   return (await tx<{n:number}[]>`select count(*)::int as n from app.ai_agent_run_goal where run_id=${erased}::uuid`)[0].n;
  });
  expect(insideErase).toBe(0);
  expect(await runs([ended,erased])).toEqual([{state:'completed',reason:null,finished:true,waiting:null,resume:false},
   {state:'cancelled',reason:'erased',finished:true,waiting:null,resume:false}]);
  // A waiting run's resume columns change outside any tenant (the resume tick); its goal stays.
  const waiting=await waitingRun(w,cal,mandateId);
  await owner.client`insert into app.ai_agent_run_goal(tenant_id,run_id,skill_key,goal,planner)
   values(${w.base.tenantId}::uuid,${waiting.runId}::uuid,${SKILL},${JSON.stringify(applyGoal(cal,'2027-03-11'))}::jsonb,'model')`;
  await owner.client.begin(async tx=>{
   await tx`select set_config('app.tenant_id','',true)`;
   await tx`update app.ai_agent_run set resume_after=clock_timestamp(),resume_failures=1 where id=${waiting.runId}::uuid`;
  });
  expect(await goalCount(waiting.runId)).toBe(1);
  expect(await runs([waiting.runId])).toEqual([{state:'awaiting_human',reason:null,finished:false,waiting:waiting.cardId,resume:true}]);
 });
});

describe('Today',()=>{
 it('lists the caller\'s own runs, open ones first, newest first, then those finished in the last 3 days, most recently finished first, with the card and the open goal',async()=>{
  const cara=await login(w,'Fictional Today Grantor'),dan=await login(w,'Fictional Today Colleague'),eli=await login(w,'Fictional Busy Grantor');
  const [mCara,mDan,mEli]=[await grant(w,cara),await grant(w,dan),await grant(w,eli)];
  const now=Date.now(),ago=(minutes:number)=>new Date(now-minutes*60_000);
  const waiting=await waitingRun(w,cara,mCara,ago(60));
  const halfDay={...applyGoal(cara,'2027-04-05'),durationType:'half_day_am'};
  await owner.client`insert into app.ai_agent_run_goal(tenant_id,run_id,skill_key,goal,planner)
   values(${w.base.tenantId}::uuid,${waiting.runId}::uuid,${SKILL},${JSON.stringify(halfDay)}::jsonb,'model')`;
  const oldOpen=await insertRun(w,cara,mCara,{state:'proposed',createdAt:ago(10*24*60)});
  const recentDone=await insertRun(w,cara,mCara,{state:'completed',createdAt:ago(26*60),finishedAt:ago(25*60)});
  // A finished run never shows a goal, even one left behind.
  await owner.client`insert into app.ai_agent_run_goal(tenant_id,run_id,skill_key,goal,planner)
   values(${w.base.tenantId}::uuid,${recentDone}::uuid,${SKILL},${JSON.stringify(applyGoal(cara,'2027-04-06'))}::jsonb,'procedure')`;
  const oldDone=await insertRun(w,cara,mCara,{state:'refused',createdAt:ago(5*24*60),finishedAt:ago(4*24*60)});
  const recent:{id:string;at:Date}[]=[];
  for(let k=0;k<6;k++){const at=ago(120+k);recent.push({id:await insertRun(w,cara,mCara,{state:'completed',createdAt:at}),at});}
  // Created two days ago, finished five minutes ago: the most recently finished, so first of the finished part (by
  // created_at it would be last).
  const lateFinish=await insertRun(w,cara,mCara,{state:'refused',createdAt:ago(2*24*60),finishedAt:ago(5)});
  const others=await insertRun(w,dan,mDan,{state:'completed',createdAt:ago(1)});
  const busy:{id:string;at:Date}[]=[];
  for(let k=0;k<12;k++){const at=ago(30+k);busy.push({id:await insertRun(w,eli,mEli,{state:'completed',createdAt:at}),at});}

  type Row={runId:string;state:string;reason:string|null;skillKey:string;companyId:string;createdAt:string;finishedAt:string|null;
   waitingReviewId:string|null;card:{contract:string;expiresAt:string;state:string}|null;
   goal:{intent:string;startDate:string;endDate:string;durationType:string;leaveTypeName:string|null}|null};
  const today=(who:Login,limit:number|null,acting=false)=>call<Row[]>(who.ctx,sql`select app.ai_agent_run_today(${limit}::integer) as v`,acting);
  const newestFirst=(rows:readonly {id:string;at:Date}[])=>[...rows].sort((a,b)=>b.at.getTime()-a.at.getTime()||(a.id<b.id?1:-1)).map(r=>r.id);
  // Open runs first (the 10-day-old proposed one too), newest first by created_at; then the ones finished in the last 3
  // days, most recently finished first by finished_at (a run inserted without finishedAt finished when it was created).
  const expected=[...newestFirst([{id:waiting.runId,at:ago(60)},{id:oldOpen,at:ago(10*24*60)}]),
   ...newestFirst([...recent,{id:recentDone,at:ago(25*60)},{id:lateFinish,at:ago(5)}])];
  expect(expected).toHaveLength(10);
  expect(expected[2]).toBe(lateFinish);
  expect(expected).not.toContain(oldDone);

  const mine=await today(cara,10);
  expect(mine.map(r=>r.runId)).toEqual(expected);
  const [leaveType]=await owner.client<{name:string}[]>`select name from public.leave_type where id=${w.base.annualLeaveTypeId}::uuid`;
  expect(leaveType.name.length).toBeGreaterThan(0);
  const [cardRow]=await owner.client<{expires:Date}[]>`select expires_at as expires from app.ai_change_review where id=${waiting.cardId}::uuid`;
  const first=mine[0];
  expect(first).toMatchObject({runId:waiting.runId,state:'awaiting_human',reason:null,skillKey:SKILL,companyId:w.base.companyId,finishedAt:null,
   waitingReviewId:waiting.cardId,card:{contract:'leave.apply',state:'prepared'},
   goal:{intent:'apply',startDate:'2027-04-05',endDate:'2027-04-05',durationType:'half_day_am',leaveTypeName:leaveType.name}});
  expect(new Date(first.createdAt).getTime()).toBe(ago(60).getTime());
  expect(new Date(first.card!.expiresAt).getTime()).toBe(new Date(cardRow.expires).getTime());
  const byId=new Map(mine.map(r=>[r.runId,r]));
  expect(byId.get(recentDone)).toMatchObject({state:'completed',card:null,goal:null,waitingReviewId:null});
  expect(new Date(byId.get(recentDone)!.finishedAt!).getTime()).toBe(ago(25*60).getTime());
  expect(byId.get(oldOpen)).toMatchObject({state:'proposed',card:null,goal:null,finishedAt:null});

  // 1 to 10: below 1 is 1, above 10 is 10, none is 10.
  expect((await today(cara,2)).map(r=>r.runId)).toEqual(expected.slice(0,2));
  expect((await today(cara,3)).map(r=>r.runId)).toEqual([waiting.runId,oldOpen,lateFinish]);
  expect((await today(cara,0)).map(r=>r.runId)).toEqual(expected.slice(0,1));
  expect((await today(cara,-5)).map(r=>r.runId)).toEqual(expected.slice(0,1));
  expect((await today(cara,null)).map(r=>r.runId)).toEqual(expected);
  expect((await today(eli,100)).map(r=>r.runId)).toEqual(newestFirst(busy).slice(0,10));
  expect((await today(dan,10)).map(r=>r.runId)).toEqual([others]);
  // The same session checks as ai_agent_run_mine: an acting session sees nothing.
  expect(await today(cara,10,true)).toEqual([]);

  // One SQL statement, read-only, as a definer; the call takes no lock above a plain read on what it reads.
  const [fn]=await owner.client<{lang:string;volatility:string;definer:boolean;src:string}[]>`select l.lanname::text as lang,
   p.provolatile::text as volatility,p.prosecdef as definer,p.prosrc as src
   from pg_proc p join pg_language l on l.oid=p.prolang where p.oid='app.ai_agent_run_today(integer)'::regprocedure`;
  expect(fn).toMatchObject({lang:'sql',volatility:'s',definer:true});
  expect(fn.src.trim().replace(/;\s*$/,'')).not.toContain(';');
  const locks=await withTenant(cara.ctx,async tx=>{
   await tx.execute(sql`select app.ai_agent_run_today(10)`);
   return tx.execute<{rel:string;mode:string}>(sql`select c.relname::text as rel,l.mode from pg_locks l join pg_class c on c.oid=l.relation
    where l.pid=pg_backend_pid() and c.relname in ('ai_agent_run','ai_agent_run_goal','ai_change_review','leave_type') order by 1,2`);
  });
  expect(locks.map(l=>l.rel)).toEqual(expect.arrayContaining(['ai_agent_run','ai_agent_run_goal','ai_change_review','leave_type']));
  expect([...new Set(locks.map(l=>l.mode))]).toEqual(['AccessShareLock']);
 });

 it('puts a run waiting on a card before newer finished runs, so eleven newer finished runs never push it off',async()=>{
  const fay=await login(w,'Fictional Waiting Today Grantor');
  const mFay=await grant(w,fay);
  const now=Date.now(),ago=(minutes:number)=>new Date(now-minutes*60_000);
  const waiting=await waitingRun(w,fay,mFay,ago(300));
  const finished:{id:string;at:Date}[]=[];
  for(let k=0;k<11;k++){const at=ago(10+k);finished.push({id:await insertRun(w,fay,mFay,{state:'completed',createdAt:at}),at});}
  const newest=[...finished].sort((a,b)=>b.at.getTime()-a.at.getTime()).map(r=>r.id);
  const today=(limit:number)=>call<{runId:string;state:string;waitingReviewId:string|null}[]>(fay.ctx,
   sql`select app.ai_agent_run_today(${limit}::integer) as v`);
  const page=await today(10);
  expect(page.map(r=>r.runId)).toEqual([waiting.runId,...newest.slice(0,9)]);
  expect(page[0]).toMatchObject({runId:waiting.runId,state:'awaiting_human',waitingReviewId:waiting.cardId});
  expect((await today(1)).map(r=>r.runId)).toEqual([waiting.runId]);
 });
});

describe('the tenant\'s agents',()=>{
 it('lists the tenant\'s agents to a signed-in person of it, active first, and refuses an acting session or a principal not current',async()=>{
  const a=await world(),b=await world();
  const ann=await login(a,'Fictional Agent List Reader'),bob=await login(b,'Fictional Other Tenant Agent Reader');
  const list=(ctx:SessionContext,acting=false)=>call<unknown>(ctx,sql`select app.ai_agent_list() as v`,acting);
  // Tenant A: its first agent retired by a group administrator, a second one created and retired, then a third, active.
  await call(a.group,sql`select app.ai_agent_retire(${a.agentId}::uuid) as v`);
  const second=await seedAgent(a.base,'leave');
  await call(a.group,sql`select app.ai_agent_retire(${second}::uuid) as v`);
  const third=await seedAgent(a.base,'leave');
  // Active first, then by key, the newest first within a key.
  expect(await list(ann.ctx)).toEqual([{agentId:third,agentKey:'leave',retired:false},{agentId:second,agentKey:'leave',retired:true},
   {agentId:a.agentId,agentKey:'leave',retired:true}]);
  // Tenant B's person sees B's one agent and nothing of A's.
  expect(await list(bob.ctx)).toEqual([{agentId:b.agentId,agentKey:'leave',retired:false}]);
  // A tenant with no agent row: an empty list.
  const none=await seedBase();
  const noAgents=Object.freeze({base:none,group:{...adminCtx(none),grants:[{role:'hr_admin',companyId:null}]} as SessionContext,agentId:''});
  const cy=await login(noAgents,'Fictional Agentless Tenant Reader');
  expect(await list(cy.ctx)).toEqual([]);
  // An acting session is refused.
  expect(await outcome(list(ann.ctx,true))).toBe('42501');
  // A session whose claims are not the login's current principal (a role it does not hold) is refused.
  const stale={...ann.ctx,roles:['employee','hr_admin'],grants:[{role:'employee',companyId:null},{role:'hr_admin',companyId:null}]} as SessionContext;
  expect(await call<boolean>(ann.ctx,sql`select app.principal_snapshot_current() as v`)).toBe(true);
  expect(await call<boolean>(stale,sql`select app.principal_snapshot_current() as v`)).toBe(false);
  expect(await outcome(list(stale))).toBe('42501');
  // A read-only definer the application may call; PUBLIC may not.
  const [fn]=await owner.client<{publicExecute:boolean;app:boolean;definer:boolean;volatility:string;lang:string}[]>`select
    exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) x where x.grantee=0 and x.privilege_type='EXECUTE') as "publicExecute",
    has_function_privilege('ai_hr_app',p.oid,'EXECUTE') as app,p.prosecdef as definer,p.provolatile::text as volatility,l.lanname::text as lang
   from pg_proc p join pg_language l on l.oid=p.prolang where p.oid='app.ai_agent_list()'::regprocedure`;
  expect(fn).toEqual({publicExecute:false,app:true,definer:true,volatility:'s',lang:'plpgsql'});
 });
});

describe('ended mandates end their open runs',()=>{
 it('a revocation ends the proposed and waiting runs and closes their cards with no decider; a running run and a woken one are left',async()=>{
  const eve=await login(w,'Fictional Revoking Grantor');
  const mandateId=await grant(w,eve);
  const proposed=await admit(w,eve,mandateId);
  expect(await putGoal(eve,proposed,applyGoal(eve,'2027-05-03'))).toBe('ok');
  const waiting=await waitingRun(w,eve,mandateId);
  const running=await insertRun(w,eve,mandateId,{state:'running'});
  const runningCard=await insertCard(w,eve,running,mandateId);
  // A run whose card the grantor already answered is woken: the resume tick ends it by that card, never the revocation.
  const woken=await wokenRun(w,eve,mandateId);
  const answered=await card(woken.cardId);
  expect(answered).toMatchObject({state:'declined',closed_reason:null,closed:true,decided_by_user_id:eve.userId,decided_as:'starter'});
  await revokeMandate(eve.ctx,mandateId);
  expect(await runs([proposed,waiting.runId,running,woken.runId])).toEqual([ENDED,ENDED,{state:'running',reason:null,finished:false,waiting:null,resume:false},
   {state:'awaiting_human',reason:null,finished:false,waiting:woken.cardId,resume:true}]);
  expect(await card(waiting.cardId)).toEqual(CLOSED);
  expect(await card(runningCard)).toEqual(OPEN_CARD);
  expect(await card(woken.cardId)).toEqual(answered);
  expect(await goalCount(proposed)).toBe(0);
  // Runs end before their cards close: the card's wake trigger found no waiting run (no resume) and closed after.
  const [order]=await owner.client<{after:boolean}[]>`select c.closed_at>=r.finished_at as after from app.ai_change_review c
   join app.ai_agent_run r on r.tenant_id=c.tenant_id and r.id=c.run_id where c.id=${waiting.cardId}::uuid`;
  expect(order.after).toBe(true);
  const [m]=await owner.client`select revoked_by,revoked_by_user_id::text as by_user from public.teras_mandate where id=${mandateId}::uuid`;
  expect(m).toEqual({revoked_by:'grantor',by_user:eve.userId});
 });

 it('a retirement ends them in the retiring transaction, by its own trigger, and the real retirement leaves nothing open',async()=>{
  const r=await world();
  const fay=await login(r,'Fictional Retired Agent Grantor');
  const mandateId=await grant(r,fay);
  const proposed=await admit(r,fay,mandateId);
  const waiting=await waitingRun(r,fay,mandateId);
  // The agent row alone retired (no mandate revoked), inside one owner transaction that is then rolled back.
  let inside:unknown;
  await owner.client.begin(async tx=>{
   await tx`select set_config('app.tenant_id',${r.base.tenantId},true)`;
   await tx`update app.ai_agent set retired_at=clock_timestamp(),retired_by_user_id=${r.base.adminUserId}::uuid where tenant_id=${r.base.tenantId}::uuid and id=${r.agentId}::uuid`;
   inside=await tx`select (select array_agg(x.state||':'||x.outcome_reason order by x.id) from app.ai_agent_run x where x.id in (${proposed}::uuid,${waiting.runId}::uuid)) as runs,
    (select c.state||':'||c.closed_reason from app.ai_change_review c where c.id=${waiting.cardId}::uuid) as card,
    (select m.revoked_at is null from public.teras_mandate m where m.id=${mandateId}::uuid) as mandate_open`;
   throw new Rollback();
  }).catch((error:unknown)=>{if(!(error instanceof Rollback))throw error;});
  expect(inside).toEqual([{runs:['refused:mandate_ended','refused:mandate_ended'],card:'refused:mandate_ended',mandate_open:true}]);
  expect(await runs([proposed,waiting.runId])).toEqual([{state:'proposed',reason:null,finished:false,waiting:null,resume:false},
   {state:'awaiting_human',reason:null,finished:false,waiting:waiting.cardId,resume:false}]);
  expect(await card(waiting.cardId)).toEqual(OPEN_CARD);
  // The real retirement, by a group administrator: the agent first, then its mandates (9520).
  await call(r.group,sql`select app.ai_agent_retire(${r.agentId}::uuid) as v`);
  expect(await runs([proposed,waiting.runId])).toEqual([ENDED,ENDED]);
  expect(await card(waiting.cardId)).toEqual(CLOSED);
  const [m]=await owner.client`select revoked_by from public.teras_mandate where id=${mandateId}::uuid`;
  expect(m.revoked_by).toBe('administrator');
 });

 it('the resume tick\'s statement ends runs of an expired mandate, an agent job type off and a stopped tenant, oldest first, never a woken one',async()=>{
  const gus=await login(w,'Fictional Expired Mandate Grantor'),hal=await login(w,'Fictional Valid Mandate Grantor');
  const [expiredMandate]=await asOwner(w.base.tenantId,tx=>tx<{id:string}[]>`insert into public.teras_mandate(tenant_id,job_type,grantor_user_id,
    grantor_person_id,scope,limits,schedule,notify,valid_from,valid_until,agent_id,company_ids,contracts)
   values(${w.base.tenantId}::uuid,'agent_skill',${gus.userId}::uuid,${gus.personId}::uuid,${JSON.stringify({skills:[SKILL]})}::jsonb,
    ${JSON.stringify(LIMITS)}::jsonb,'{}'::jsonb,'each_action',now()-interval '2 days',now()-interval '1 minute',${w.agentId}::uuid,
    ${uuids([w.base.companyId])}::uuid[],'{leave.apply@3}'::text[]) returning id::text as id`);
  const now=Date.now(),ago=(minutes:number)=>new Date(now-minutes*60_000);
  const expiredProposed=await insertRun(w,gus,expiredMandate.id,{state:'proposed',createdAt:ago(120)});
  const expiredWaiting=await waitingRun(w,gus,expiredMandate.id,ago(90));
  const expiredRunning=await insertRun(w,gus,expiredMandate.id,{state:'running',createdAt:ago(100)});
  // Woken (its card answered), and older than every other: the resume tick's, never the close's.
  const expiredWoken=await wokenRun(w,gus,expiredMandate.id,ago(300));
  const valid=await waitingRun(w,hal,await grant(w,hal),ago(150));

  const keyOff=await world(),kim=await login(keyOff,'Fictional Job Type Off Grantor');
  const kimMandate=await grant(keyOff,kim);
  const kimProposed=await admit(keyOff,kim,kimMandate),kimWaiting=await waitingRun(keyOff,kim,kimMandate,ago(30));
  await enableAgentSkill(keyOff.base,{runsPerDay:24,stepsPerRun:8,changesPerDay:20,enabled:false});

  const stopped=await world(),sam=await login(stopped,'Fictional Stopped Tenant Grantor');
  const samMandate=await grant(stopped,sam);
  const samProposed=await admit(stopped,sam,samMandate),samWaiting=await waitingRun(stopped,sam,samMandate,ago(20));
  await setMandateStopSwitch(stopped.group,true,{reason:'Fictional stop for the resume tick'});

  // The owner's own session, no tenant and no login; a session with a tenant is refused.
  const closeEnded=(limit:number,tenant='')=>owner.client.begin(async tx=>{
   await tx`select set_config('app.tenant_id',${tenant},true),set_config('app.user_id','',true)`;
   return (await tx<{v:unknown}[]>`select app.ai_agent_run_close_ended(${limit}::integer) as v`)[0].v;
  });
  expect(await outcome(closeEnded(10,w.base.tenantId))).toBe('42501');
  const all=[expiredProposed,expiredWaiting.runId,kimProposed,kimWaiting.runId,samProposed,samWaiting.runId];
  const open=(state:'proposed'|'awaiting_human',waiting:string|null=null)=>({state,reason:null,finished:false,waiting,resume:false});
  // What each ended run's outcome summary needs (the keys of 9520's app.ai_agent_run_resume_unresolved, with the
  // tenant), by tenant then run id. The tenant, run, mandate, company and skill are this test's own; the agent identity
  // is the mandate's, the principal the tenant's, and the times the run row's, read after the tick.
  const summaries=async(ended:readonly Readonly<{x:World;runId:string;mandateId:string}>[])=>{
   const out:Record<string,unknown>[]=[];
   for(const {x,runId,mandateId} of ended){
    const [row]=await owner.client<{identity:string;principal:string;created:string;finished:string|null}[]>`
     select (select m.agent_identity_id::text from public.teras_mandate m where m.tenant_id=${x.base.tenantId}::uuid and m.id=${mandateId}::uuid) as identity,
      (select p.id::text from app.ai_agent_principal p where p.tenant_id=${x.base.tenantId}::uuid) as principal,
      to_jsonb(r.created_at)#>>'{}' as created,to_jsonb(r.finished_at)#>>'{}' as finished
     from app.ai_agent_run r where r.tenant_id=${x.base.tenantId}::uuid and r.id=${runId}::uuid`;
    expect(row?.identity,runId).toMatch(/^[0-9a-f-]{36}$/);
    expect(row?.principal,runId).toMatch(/^[0-9a-f-]{36}$/);
    expect(row?.finished,runId).toEqual(expect.any(String));
    out.push({tenantId:x.base.tenantId,runId,state:'refused',reason:'mandate_ended',mandateId,companyId:x.base.companyId,skillKey:SKILL,
     stepsDone:0,createdAt:row.created,finishedAt:row.finished,agentIdentityId:row.identity,principalId:row.principal});
   }
   const key=(e:Record<string,unknown>)=>`${String(e.tenantId)} ${String(e.runId)}`;
   return out.sort((a,b)=>key(a)<key(b)?-1:key(a)>key(b)?1:0);
  };
  // At most p_limit, at least 1: the oldest first, across tenants.
  const first=await closeEnded(0);
  expect(await runs(all)).toEqual([ENDED,open('awaiting_human',expiredWaiting.cardId),open('proposed'),open('awaiting_human',kimWaiting.cardId),
   open('proposed'),open('awaiting_human',samWaiting.cardId)]);
  expect(first).toEqual(await summaries([{x:w,runId:expiredProposed,mandateId:expiredMandate.id}]));
  const rest=await closeEnded(500);
  expect(await runs(all)).toEqual(all.map(()=>ENDED));
  expect(rest).toEqual(await summaries([{x:w,runId:expiredWaiting.runId,mandateId:expiredMandate.id},{x:keyOff,runId:kimProposed,mandateId:kimMandate},
   {x:keyOff,runId:kimWaiting.runId,mandateId:kimMandate},{x:stopped,runId:samProposed,mandateId:samMandate},
   {x:stopped,runId:samWaiting.runId,mandateId:samMandate}]));
  expect(new Set((rest as {tenantId:string}[]).map(e=>e.tenantId)).size).toBe(3);
  for(const id of [expiredWaiting.cardId,kimWaiting.cardId,samWaiting.cardId])expect(await card(id),id).toEqual(CLOSED);
  expect(await runs([expiredRunning,valid.runId,expiredWoken.runId])).toEqual([{state:'running',reason:null,finished:false,waiting:null,resume:false},
   open('awaiting_human',valid.cardId),{state:'awaiting_human',reason:null,finished:false,waiting:expiredWoken.cardId,resume:true}]);
  expect(await card(expiredWoken.cardId)).toMatchObject({state:'declined',closed_reason:null});
  expect(await card(valid.cardId)).toEqual(OPEN_CARD);
  expect(await closeEnded(500)).toEqual([]);
 });

 it('its expired cause reads from a durable watermark, moved only after a page with room, so nothing expired is left behind',async()=>{
  const ivy=await login(w,'Fictional Long Expired Grantor'),jay=await login(w,'Fictional Recently Expired Grantor'),
   kay=await login(w,'Fictional Swept Expired Grantor');
  const now=Date.now(),ago=(minutes:number)=>new Date(now-minutes*60_000);
  const sweep=async()=>(await owner.client<{at:string;lag:number}[]>`select swept_until::text as at,
   extract(epoch from (clock_timestamp()-swept_until))::float8/60 as lag from app.ai_agent_run_expiry_sweep where id`)[0];
  const closeEnded=(limit:number)=>owner.client.begin(async tx=>{
   await tx`select set_config('app.tenant_id','',true),set_config('app.user_id','',true)`;
   return (await tx<{v:{runId:string}[]}[]>`select app.ai_agent_run_close_ended(${limit}::integer) as v`)[0].v.map(e=>e.runId);
  });
  /** An unrevoked agent mandate of `who` that expired `minutes` ago, written by the owner. */
  const expiredMandate=async(who:Login,minutes:number)=>(await asOwner(w.base.tenantId,tx=>tx<{id:string}[]>`insert into public.teras_mandate(
    tenant_id,job_type,grantor_user_id,grantor_person_id,scope,limits,schedule,notify,valid_from,valid_until,agent_id,company_ids,contracts)
   values(${w.base.tenantId}::uuid,'agent_skill',${who.userId}::uuid,${who.personId}::uuid,${JSON.stringify({skills:[SKILL]})}::jsonb,
    ${JSON.stringify(LIMITS)}::jsonb,'{}'::jsonb,'each_action',now()-make_interval(mins=>${minutes}+3*24*60),now()-make_interval(mins=>${minutes}),
    ${w.agentId}::uuid,${uuids([w.base.companyId])}::uuid[],'{leave.apply@3}'::text[]) returning id::text as id`))[0].id;
  // The application role never reads it.
  expect(await outcome(withTenant(ivy.ctx,tx=>tx.execute(sql`select swept_until from app.ai_agent_run_expiry_sweep`)))).toBe('42501');
  // Ten days without a pass (a tick outage): the watermark is that far back.
  await owner.client`update app.ai_agent_run_expiry_sweep set swept_until=now()-interval '10 days' where id`;
  // A mandate that expired six days ago, with two proposed runs left behind (jobs whose settle ran out).
  const longAgo=await expiredMandate(ivy,6*24*60);
  const first=await insertRun(w,ivy,longAgo,{state:'proposed',createdAt:ago(8*24*60)});
  const second=await insertRun(w,ivy,longAgo,{state:'proposed',createdAt:ago(7*24*60)});
  const before=await sweep();
  expect(before.lag).toBeGreaterThan(10*24*60-1);
  // A full page may have left due runs behind: it ends the oldest, and the watermark stays.
  expect(await closeEnded(1)).toEqual([first]);
  expect((await sweep()).at).toBe(before.at);
  // A page with room has seen every due run: it ends the other, and the watermark moves to an hour before the pass.
  expect(await closeEnded(500)).toEqual([second]);
  expect(await runs([first,second])).toEqual([ENDED,ENDED]);
  const moved=await sweep();
  expect(moved.lag).toBeGreaterThan(59);
  expect(moved.lag).toBeLessThan(66);
  // Since then: one expired 30 minutes ago (after the watermark: a transaction that found it valid just before may
  // still have been writing) is read; one that expired two hours ago, before the watermark, is never read again (written
  // here only to show the bound: no service writes a run under an expired mandate).
  const recent=await expiredMandate(jay,30),swept=await expiredMandate(kay,120);
  const recentRun=await insertRun(w,jay,recent,{state:'proposed',createdAt:ago(40)});
  const sweptRun=await insertRun(w,kay,swept,{state:'proposed',createdAt:ago(130)});
  expect(await closeEnded(500)).toEqual([recentRun]);
  expect(await runs([recentRun,sweptRun])).toEqual([ENDED,{state:'proposed',reason:null,finished:false,waiting:null,resume:false}]);
  // Moved at most once in five minutes: this pass left it where it was.
  expect((await sweep()).at).toBe(moved.at);
  // The run left behind ends with its revocation, as the grantor revokes (its trigger).
  await asOwner(w.base.tenantId,tx=>tx`update public.teras_mandate set revoked_at=now(),revoked_by_user_id=grantor_user_id,revoked_by='grantor'
   where id=${swept}::uuid`);
  expect(await runs([sweptRun])).toEqual([ENDED]);
  expect(await closeEnded(500)).toEqual([]);
  // The hour assumes a transaction that found a mandate valid (an admission, a finish about to wait) commits within it.
  // No migration bounds that (no role sets a statement, idle-in-transaction or transaction timeout): the values here,
  // for the ADR's record (PR 515 review, round 3, item 5).
  const TIMEOUTS=`select jsonb_build_object('role',current_user,'statement',current_setting('statement_timeout'),
   'idleInTransaction',current_setting('idle_in_transaction_session_timeout'),'transaction',current_setting('transaction_timeout',true),
   'server',current_setting('server_version')) as v`;
  const asApp=await call<Record<string,unknown>>(ivy.ctx,sql.raw(TIMEOUTS));
  const [asOwnerSession]=await owner.client.unsafe<{v:Record<string,unknown>}[]>(TIMEOUTS);
  const roles=await owner.client<{role:string;config:string[]}[]>`select rolname::text as role,coalesce(rolconfig,'{}'::text[]) as config
   from pg_roles where rolname in ('ai_hr_app','ai_hr_owner') order by 1`;
  console.log('WATERMARK_SLACK_TIMEOUTS '+JSON.stringify({app:asApp,owner:asOwnerSession.v,roles}));
  expect(asApp.statement).toEqual(expect.any(String));
  expect(roles.flatMap(r=>r.config).filter(c=>/^(statement|idle_in_transaction_session|transaction)_timeout=/.test(c))).toEqual([]);
 });
});

describe('the grantor\'s stop (9540\'s restated cancel)',()=>{
 it('completes a run woken by its committed last card, and still declines any other prepared card of the run: no open card is left (PR 515 round 3, item 4)',async()=>{
  const who=await login(w,'Fictional Stop Two Cards Grantor');
  const mandateId=await grant(w,who);
  const {runId,cardId}=await waitingRun(w,who,mandateId);
  // Another prepared card of the run, written by the owner. Phase 0's fixed planner prepares one card per run, so only a
  // planner that prepares more could leave one; the stop must still leave no card open.
  const other=await insertCard(w,who,runId,mandateId);
  // The card the run waits on committed by its grantor, written by the owner as a confirm writes it: the run wakes.
  await asOwner(w.base.tenantId,tx=>tx`update app.ai_change_review set state='committed',closed_at=clock_timestamp(),decided_at=clock_timestamp(),
   decided_by_user_id=${who.userId}::uuid,decided_as='starter',receipt_kind='leave_request_submitted',receipt_target_id=gen_random_uuid(),
   confirm_key=gen_random_uuid() where id=${cardId}::uuid`);
  expect(await runs([runId])).toEqual([{state:'awaiting_human',reason:null,finished:false,waiting:cardId,resume:true}]);
  expect(await cancelAgentRun(who.ctx,runId)).toEqual({state:'completed',changed:true,cancelRequested:true});
  expect(await runs([runId])).toEqual([{state:'completed',reason:null,finished:true,waiting:null,resume:false}]);
  expect(await card(cardId)).toMatchObject({state:'committed',closed:true});
  expect(await card(other)).toMatchObject({state:'declined',closed_reason:null,closed:true,decided_by_user_id:who.userId,decided_as:'starter',
   pending:0,approvers:['stale']});
 });
});

describe('one active helper per person per agent',()=>{
 it('a grant revokes the grantor\'s previous mandate for the agent, and the index refuses a second active one',async()=>{
  const ivy=await login(w,'Fictional Regranting Grantor'),jay=await login(w,'Fictional Other Grantor');
  const first=await grant(w,ivy);
  const proposed=await admit(w,ivy,first),waiting=await waitingRun(w,ivy,first);
  const second=await grant(w,ivy);
  const mandates=await owner.client`select id::text as id,revoked_at is not null as revoked,revoked_by,revoked_by_user_id::text as by_user
   from public.teras_mandate where tenant_id=${w.base.tenantId}::uuid and grantor_user_id=${ivy.userId}::uuid order by created_at,id`;
  expect(mandates).toEqual([{id:first,revoked:true,revoked_by:'grantor',by_user:ivy.userId},{id:second,revoked:false,revoked_by:null,by_user:null}]);
  expect(await runs([proposed,waiting.runId])).toEqual([ENDED,ENDED]);
  expect(await card(waiting.cardId)).toEqual(CLOSED);
  // Another person holds their own at the same time.
  const other=await grant(w,jay);
  expect(other).not.toBe(second);
  const duplicate=await outcome(asOwner(w.base.tenantId,tx=>tx`insert into public.teras_mandate(tenant_id,job_type,grantor_user_id,grantor_person_id,
    scope,limits,schedule,notify,valid_from,valid_until,agent_id,company_ids,contracts)
   values(${w.base.tenantId}::uuid,'agent_skill',${ivy.userId}::uuid,${ivy.personId}::uuid,${JSON.stringify({skills:[SKILL]})}::jsonb,
    ${JSON.stringify(LIMITS)}::jsonb,'{}'::jsonb,'each_action',now(),now()+interval '1 day',${w.agentId}::uuid,${uuids([w.base.companyId])}::uuid[],
    '{leave.apply@3}'::text[])`));
  expect(duplicate).toBe('23505');
  const [index]=await owner.client<{def:string}[]>`select pg_get_indexdef('public.teras_mandate_agent_skill_one_active'::regclass) as def`;
  expect(index.def).toBe("CREATE UNIQUE INDEX teras_mandate_agent_skill_one_active ON public.teras_mandate USING btree (tenant_id, grantor_user_id, agent_id)"
   +" WHERE ((job_type = 'agent_skill'::text) AND (revoked_at IS NULL))");
 });
});

describe('agent_skill_planning',()=>{
 it('takes a running run of the caller\'s tenant whose grantor is the caller as its spend root, and nothing else',async()=>{
  const lou=await login(w,'Fictional Planner Grantor'),max=await login(w,'Fictional Planner Colleague');
  const mandateId=await grant(w,lou);
  const running=await insertRun(w,lou,mandateId,{state:'running'});
  const proposed=await admit(w,lou,mandateId);
  const elsewhere=await world();
  const allowed=(tenant:string,user:string,root:string,feature:string,kind:string)=>owner.client.begin(async tx=>{
   await tx`select set_config('app.tenant_id',${tenant},true),set_config('app.user_id',${user},true)`;
   return (await tx<{ok:boolean}[]>`select app._ai_optional_root_allowed(${root}::uuid,${feature},${kind}) as ok`)[0].ok;
  });
  const t=w.base.tenantId;
  const cases:[string,()=>Promise<boolean>][]=[
   ['the grantor\'s running run',()=>allowed(t,lou.userId,running,'agent_skill_planning','agent')],
   ['another user',()=>allowed(t,max.userId,running,'agent_skill_planning','agent')],
   ['a run not running',()=>allowed(t,lou.userId,proposed,'agent_skill_planning','agent')],
   ['another feature',()=>allowed(t,lou.userId,running,'module_agent_planning','agent')],
   ['the assistant',()=>allowed(t,lou.userId,running,'hr_assistant','agent')],
   ['an evaluation root',()=>allowed(t,lou.userId,running,'agent_skill_planning','evaluation')],
   ['another tenant',()=>allowed(elsewhere.base.tenantId,lou.userId,running,'agent_skill_planning','agent')],
  ];
  const answers:[string,boolean][]=[];
  for(const [label,answer] of cases)answers.push([label,await answer()]);
  expect(answers).toEqual([['the grantor\'s running run',true],['another user',false],['a run not running',false],['another feature',false],
   ['the assistant',false],['an evaluation root',false],['another tenant',false]]);
  await asOwner(t,tx=>tx`update app.ai_agent_run set state='completed',finished_at=clock_timestamp() where id=${running}::uuid`);
  expect(await allowed(t,lou.userId,running,'agent_skill_planning','agent')).toBe(false);
 });

 it('is in the admission\'s feature list, the features that need a task root, the AI Centre switch and the feature budgets',async()=>{
  // The admission's closed list: an unknown key is refused; the new key is admitted, on (no switch row yet) and then off.
  type Facts={company_ids:string[];feature_paused:boolean};
  const purpose=(feature:string)=>owner.client.begin(async tx=>{
   await tx`select set_config('app.tenant_id',${w.base.tenantId},true),set_config('app.user_id',${w.base.adminUserId},true)`;
   return tx<Facts[]>`select company_ids::text[] as company_ids,feature_paused from app._ai_control_context_for_purpose(${feature},false,true)`;
  }) as unknown as Promise<Facts[]>;
  expect(await purpose('not_an_ai_feature').then(()=>'admitted',(error:unknown)=>pgMessage(error))).toBe('Invalid AI feature');
  expect(await purpose('agent_skill_planning')).toEqual([{company_ids:[],feature_paused:false}]);
  const [policy]=await owner.client<{ddl:string}[]>`select pg_get_functiondef('app._ai_spend_policy_context(text,uuid,text,uuid)'::regprocedure) as ddl`;
  expect(policy.ddl).toContain("'performance_assistant','agent_skill_planning') THEN RAISE EXCEPTION 'Actual AI task root required'");

  const switchRow=(feature:string)=>outcome(asOwner(w.base.tenantId,tx=>tx`insert into public.ai_control_policy(tenant_id,scope_key,kind,feature_id,enabled)
   values(${w.base.tenantId}::uuid,${'feature:'+feature},'feature',${feature},false)`));
  expect(await switchRow('agent_skill_planning')).toBe('ok');
  expect(await switchRow('not_an_ai_feature')).toBe('P0001');
  const [row]=await owner.client`select kind,feature_id,enabled from public.ai_control_policy where tenant_id=${w.base.tenantId}::uuid
   and scope_key='feature:agent_skill_planning'`;
  expect(row).toEqual({kind:'feature',feature_id:'agent_skill_planning',enabled:false});
  // Its feature row is its switch (it has no setting): off pauses it.
  expect(await purpose('agent_skill_planning')).toEqual([{company_ids:[],feature_paused:true}]);

  const admin={...await entitledCtx(w.base,['hr_admin']),grants:[{role:'hr_admin',companyId:null}]} as SessionContext;
  const budget=(feature:string)=>outcome(call(admin,sql`select app.ai_spend_budget_save('feature',null::uuid,${feature},${1_000_000_000}::bigint,null::bigint)::text as v`));
  expect(await budget('agent_skill_planning')).toBe('ok');
  expect(await budget('not_an_ai_feature')).toBe('P0001');
  const saved=await owner.client`select kind,feature_id,monthly_nanos::text as monthly from app.ai_spend_budget where tenant_id=${w.base.tenantId}::uuid
   and scope_key='feature:agent_skill_planning'`;
  expect(saved).toEqual([{kind:'feature',feature_id:'agent_skill_planning',monthly:'1000000000'}]);
 });
});
