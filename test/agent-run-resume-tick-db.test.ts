/** AI-native rebuild, slice S7 — the worker's agent tick (core/agent-run/resume-tick.ts; S7 brief item 6), in the owner's
 * own session against the real definers (9520, 9540). Fictional people only. Each scenario that switches something for
 * a whole tenant (agent skills off, the stop switch) has its own tenant, because the tick reads every tenant.
 *  1. One tick closes the open runs of an expired mandate, of a tenant whose agent skills are off and of a stopped
 *     tenant, by tenant then run id, closes their cards, and writes each ended run's outcome summary as its tenant's
 *     agent principal. A valid mandate's waiting run is left alone. A second call within 10 seconds sends nothing.
 *  2. grantorSession: a current grantor's session (tenant, person, role grants, entitlements); null for another tenant,
 *     an archived login and malformed ids. A due run whose grantor no longer resolves ends refused grantor_unavailable,
 *     with its summary, through the tick's own resolver. */
import {createHash,randomUUID} from 'node:crypto';
import {sql,type SQL} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import {hireEmployee} from '../core/org';
import {setMandateStopSwitch} from '../core/mandates/mandates';
import {grantorSession,resetAgentTickThrottle,runAgentTick} from '../core/agent-run';
import {enableAgentSkill,ensureAgentPrincipal,installAgentRunKind,seedAgent} from './helpers/agent-run-fixture';
import {adminCtx,closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';

type World=Readonly<{base:Base;group:SessionContext;agentId:string}>;
type Login=Readonly<{employmentId:string;personId:string;userId:string;ctx:SessionContext}>;
const LIMITS={changesPerDay:10,changesPerRun:3,runsPerDay:20,stepsPerRun:8};
const SKILL='leave.apply_for_me';
let w:World;

const hex=(seed:string)=>createHash('sha256').update(seed).digest('hex');
const uuids=(ids:readonly string[])=>`{${ids.join(',')}}`;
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
async function call<T>(ctx:SessionContext,query:SQL):Promise<T>{
 return withTenant(ctx,async tx=>(await tx.execute<{v:T}>(query))[0].v);
}
/** The real grant, as the grantor. */
function grant(x:World,who:Login):Promise<string>{
 return call<string>(who.ctx,sql`select app.ai_agent_mandate_grant(${x.agentId}::uuid,'{leave.apply_for_me}'::text[],'{leave.apply@3}'::text[],
  ${uuids([x.base.companyId])}::uuid[],'{employee}'::text[],${JSON.stringify(LIMITS)}::jsonb,${new Date(Date.now()+7*86_400_000).toISOString()}::timestamptz,
  'each_action')::text as v`);
}
/** The real admission ("run now"), as the grantor: a proposed run. */
async function admit(x:World,who:Login,mandateId:string):Promise<string>{
 const v=await call<{runId:string}>(who.ctx,sql`select app.ai_agent_run_admit(${mandateId}::uuid,${x.base.companyId}::uuid,${SKILL},'now',
  ${randomUUID()}::uuid,null,null) as v`);
 return v.runId;
}
/** A run waiting on its own prepared "ask me" card, written by the owner as the runner leaves it; due now when asked. */
async function waitingRun(x:World,who:Login,mandateId:string,o:Readonly<{createdAt?:Date;due?:boolean}>={}):Promise<{runId:string;cardId:string}>{
 const runId=randomUUID(),cardId=randomUUID(),created=(o.createdAt??new Date()).toISOString();
 const rows=await owner.client`insert into app.ai_agent_run(tenant_id,id,mandate_id,mandate_version,agent_id,grantor_user_id,company_id,skill_key,
   trigger,state,ai_generation,waiting_review_id,resume_after,operation_key,created_at,updated_at)
  select ${x.base.tenantId}::uuid,${runId}::uuid,m.id,m.version,m.agent_id,${who.userId}::uuid,${x.base.companyId}::uuid,${SKILL},'now','awaiting_human',0,
   ${cardId}::uuid,${o.due?new Date(Date.now()-60_000).toISOString():null}::timestamptz,gen_random_uuid(),${created}::timestamptz,${created}::timestamptz
  from public.teras_mandate m where m.id=${mandateId}::uuid returning id`;
 expect(rows).toHaveLength(1);
 const cards=await owner.client`insert into app.ai_change_review(id,tenant_id,company_id,contract,contract_revision,rule_version,run_kind,run_id,
   run_step,mandate_id,agent_identity_id,starter_user_id,undo,moves_money,affects,regulated,unusual,outside_text,changes_controls,decision,dial,
   holds_authority,other_decider,run_state,answer,reason,state,intent_digest,reviewed_digest,prepare_key,ai_generation,created_at,expires_at)
  select ${cardId}::uuid,${x.base.tenantId}::uuid,${x.base.companyId}::uuid,'leave.apply',3,'checkpoint-rule:v1','mandate',${runId}::uuid,1,m.id,
   m.agent_identity_id,${who.userId}::uuid,true,false,'self',false,false,false,false,false,'ask_first',true,false,'mandate_covers','ask_me',
   'dial_ask_first','prepared',${hex('intent '+cardId)},${hex('reviewed '+cardId)},${hex('prepare '+cardId)},0,clock_timestamp(),
   clock_timestamp()+interval '10 minutes'
  from public.teras_mandate m where m.id=${mandateId}::uuid returning id`;
 expect(cards).toHaveLength(1);
 await owner.client`insert into app.ai_change_review_pending(tenant_id,review_id,expires_at,kid,wrapped_dek,ciphertext)
  values(${x.base.tenantId}::uuid,${cardId}::uuid,clock_timestamp()+interval '10 minutes','0123456789abcdef','fictional-wrapped-key','fictional-ciphertext')`;
 return {runId,cardId};
}
async function runs(ids:readonly string[]){
 const rows=await owner.client<{id:string;state:string;reason:string|null;summaries:number}[]>`select r.id::text as id,r.state,r.outcome_reason as reason,
   (select count(*)::int from public.teras_outcome_record o where o.run_id=r.id and o.outcome_kind='refused') as summaries
  from app.ai_agent_run r where r.id=any(${uuids(ids)}::uuid[])`;
 const byId=new Map(rows.map(({id,...rest})=>[id,rest]));
 return ids.map(id=>byId.get(id)??null);
}
async function cards(ids:readonly string[]){
 const rows=await owner.client<{id:string;state:string;closed_reason:string|null}[]>`select id::text as id,state::text,closed_reason::text
  from app.ai_change_review where id=any(${uuids(ids)}::uuid[])`;
 const byId=new Map(rows.map(({id,...rest})=>[id,rest]));
 return ids.map(id=>byId.get(id)??null);
}

beforeAll(async()=>{
 await migrateTestDb();
 await resetDb();
 await installAgentRunKind();
 w=await world();
},180_000);
afterAll(async()=>{vi.restoreAllMocks();await closeAll();});

describe('the agent tick',()=>{
 it('closes the open runs of ended mandates across tenants, with their cards and a summary each, at most once in 10 seconds',async()=>{
  const gus=await login(w,'Fictional Tick Expired Grantor'),hal=await login(w,'Fictional Tick Valid Grantor');
  const [expired]=await owner.client.begin(async tx=>{
   await tx`select set_config('app.tenant_id',${w.base.tenantId},true)`;
   return tx<{id:string}[]>`insert into public.teras_mandate(tenant_id,job_type,grantor_user_id,grantor_person_id,scope,limits,schedule,notify,
     valid_from,valid_until,agent_id,company_ids,contracts)
    values(${w.base.tenantId}::uuid,'agent_skill',${gus.userId}::uuid,${gus.personId}::uuid,${JSON.stringify({skills:[SKILL]})}::jsonb,
     ${JSON.stringify(LIMITS)}::jsonb,'{}'::jsonb,'each_action',now()-interval '2 days',now()-interval '1 minute',${w.agentId}::uuid,
     ${uuids([w.base.companyId])}::uuid[],'{leave.apply@3}'::text[]) returning id::text as id`;
  });
  const ago=(minutes:number)=>new Date(Date.now()-minutes*60_000);
  const gusWaiting=await waitingRun(w,gus,expired.id,{createdAt:ago(90)});
  const gusProposed=await owner.client<{id:string}[]>`insert into app.ai_agent_run(tenant_id,id,mandate_id,mandate_version,agent_id,grantor_user_id,
    company_id,skill_key,trigger,state,ai_generation,operation_key,created_at,updated_at)
   select m.tenant_id,gen_random_uuid(),m.id,m.version,m.agent_id,m.grantor_user_id,${w.base.companyId}::uuid,${SKILL},'now','proposed',0,gen_random_uuid(),
    ${ago(120).toISOString()}::timestamptz,${ago(120).toISOString()}::timestamptz from public.teras_mandate m where m.id=${expired.id}::uuid
   returning id::text as id`;
  const valid=await waitingRun(w,hal,await grant(w,hal),{createdAt:ago(150)});

  const keyOff=await world(),kim=await login(keyOff,'Fictional Tick Skills Off Grantor');
  const kimMandate=await grant(keyOff,kim);
  const kimProposed=await admit(keyOff,kim,kimMandate),kimWaiting=await waitingRun(keyOff,kim,kimMandate,{createdAt:ago(30)});
  await enableAgentSkill(keyOff.base,{runsPerDay:24,stepsPerRun:8,changesPerDay:20,enabled:false});

  const stopped=await world(),sam=await login(stopped,'Fictional Tick Stopped Grantor');
  const samMandate=await grant(stopped,sam);
  const samProposed=await admit(stopped,sam,samMandate),samWaiting=await waitingRun(stopped,sam,samMandate,{createdAt:ago(20)});
  await setMandateStopSwitch(stopped.group,true,{reason:'Fictional stop for the agent tick'});

  // Independent expectation: the six runs, by tenant then run id.
  const ended=[[w,gusProposed[0].id],[w,gusWaiting.runId],[keyOff,kimProposed],[keyOff,kimWaiting.runId],[stopped,samProposed],[stopped,samWaiting.runId]] as const;
  const order=ended.map(([x,runId])=>({tenantId:x.base.tenantId,runId})).sort((p,q)=>p.tenantId<q.tenantId?-1:p.tenantId>q.tenantId?1:p.runId<q.runId?-1:p.runId>q.runId?1:0)
   .map(e=>e.runId);

  resetAgentTickThrottle();
  const t0=Date.now();
  const tick=await runAgentTick(owner.client,{now:()=>t0});
  expect(tick.ran).toBe(true);
  expect(tick.closed).toEqual(order);
  expect(tick.resume).toEqual({admitted:[],skipped:[],failed:[],ended:[]});
  expect(await runs(order)).toEqual(order.map(()=>({state:'refused',reason:'mandate_ended',summaries:1})));
  expect(await cards([gusWaiting.cardId,kimWaiting.cardId,samWaiting.cardId])).toEqual([0,1,2].map(()=>({state:'refused',closed_reason:'mandate_ended'})));
  expect(await runs([valid.runId])).toEqual([{state:'awaiting_human',reason:null,summaries:0}]);
  expect(await cards([valid.cardId])).toEqual([{state:'prepared',closed_reason:null}]);

  // Within 10 seconds of the last tick nothing is sent; after it, the tick runs and finds nothing left.
  const quiet=await runAgentTick(owner.client,{now:()=>t0+9_999});
  expect(quiet).toEqual({ran:false,closed:[],resume:null});
  const next=await runAgentTick(owner.client,{now:()=>t0+10_000});
  expect(next).toMatchObject({ran:true,closed:[]});
  expect(await runs(order)).toEqual(order.map(()=>({state:'refused',reason:'mandate_ended',summaries:1})));
 });
});

describe('the grantor\'s session',()=>{
 it('is the current login\'s, or null; a due run whose grantor no longer resolves ends grantor_unavailable with its summary',async()=>{
  const ivy=await login(w,'Fictional Tick Current Grantor'),arch=await login(w,'Fictional Tick Archived Grantor');
  const ivyMandate=await grant(w,ivy),archMandate=await grant(w,arch);
  const due=(who:Login,runId:string,tenantId=w.base.tenantId)=>({tenantId,runId,grantorUserId:who.userId,companyId:w.base.companyId});
  const session=await grantorSession(due(ivy,randomUUID()));
  expect(session).toMatchObject({tenantId:w.base.tenantId,userId:ivy.userId,personId:ivy.personId,roles:['employee'],grants:[{role:'employee',companyId:null}]});
  expect(session?.entitlements).toBeDefined();
  const other=await seedBase();
  expect(await grantorSession(due(ivy,randomUUID(),other.tenantId))).toBeNull();
  expect(await grantorSession({tenantId:'nope',runId:randomUUID(),grantorUserId:ivy.userId,companyId:w.base.companyId})).toBeNull();
  expect(await grantorSession(due({...ivy,userId:'nope'},randomUUID()))).toBeNull();

  const ivyWaiting=await waitingRun(w,ivy,ivyMandate);
  const archWaiting=await waitingRun(w,arch,archMandate,{due:true});
  await owner.client`update public.app_user set archived_at=now() where id=${arch.userId}::uuid`;
  expect(await grantorSession(due(arch,archWaiting.runId))).toBeNull();

  resetAgentTickThrottle();
  const tick=await runAgentTick(owner.client);
  expect(tick.ran).toBe(true);
  expect(tick.closed).toEqual([]);
  expect(tick.resume?.ended).toEqual([archWaiting.runId]);
  expect(await runs([archWaiting.runId,ivyWaiting.runId])).toEqual([{state:'refused',reason:'grantor_unavailable',summaries:1},
   {state:'awaiting_human',reason:null,summaries:0}]);
 });
});
