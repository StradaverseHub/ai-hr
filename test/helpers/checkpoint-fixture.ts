/** Fixtures for the S3 checkpoint record and path tests (test/checkpoint-record.test.ts, test/checkpoint-path.test.ts).
 * Fictional people only. The test owner is a plain contract owner over in-memory facts: its preview digest, authority
 * and company come from the knobs, so a test can change what the owner sees between prepare and confirm. Its locks are
 * the real Access lock, so lock order and waits are real. */
import {createHash,randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
import type {SessionContext,Tx} from '../../db/client';
import * as schema from '../../db/schema';
import {hireEmployee} from '../../core/org';
import {todayInKualaLumpur} from '../../lib/hr-date';
import {lockAccessConfigurationTx,lockAccessConfigurationWriteTx} from '../../core/access-configuration-lock';
import {ChangeGuardRefusal,prepareChange,type ChangeOwnerSteps,type ChangePathServer,type ChangePrepared,type ChangeRun} from '../../core/checkpoint/path';
import type {ChangeReviewApproverInput} from '../../core/checkpoint/record';
import {adminCtx,owner,seedBase,type Base} from '../harness';
import {actingServer,enableAgentSkill,ensureAgentPrincipal,inActingStep,installAgentRunKind,seedAgent,seedAgentMandate} from './agent-run-fixture';

export type Person=Readonly<{ctx:SessionContext;userId:string;personId:string;employmentId:string;companyId:string}>;
export type CheckpointWorld=Readonly<{base:Base;group:SessionContext;otherCompanyId:string;alice:Person;bob:Person;
 scoped:SessionContext&{userId:string}}>;

async function login(base:Base,personId:string|null,role:'employee'|'hr_admin',companyId:string|null):Promise<string>{
 const [user]=await owner.db.insert(schema.appUser).values({tenantId:base.tenantId,workosUserId:`user_${randomUUID()}`,personId}).returning({id:schema.appUser.id});
 await owner.db.insert(schema.roleAssignment).values({tenantId:base.tenantId,appUserId:user.id,companyId,role});
 return user.id;
}
async function employee(base:Base,group:SessionContext,companyId:string,departmentId:string,name:string):Promise<Person>{
 const hired=await hireEmployee(group,{person:{fullName:name,primaryEmail:randomUUID()+'@example.test'},companyId,departmentId,
  employmentType:'full_time',hiredOn:todayInKualaLumpur()});
 const userId=await login(base,hired.personId,'employee',null);
 return Object.freeze({userId,personId:hired.personId,employmentId:hired.employmentId,companyId,
  ctx:{...adminCtx(base),userId,personId:hired.personId,roles:['employee'],grants:[{role:'employee',companyId:null}]}});
}

/** One tenant with two companies: Alice in the first, Bob in the second, a first-company administrator and the group
 * administrator. */
export async function checkpointWorld():Promise<CheckpointWorld>{
 const base=await seedBase();
 const group:SessionContext={...adminCtx(base),grants:[{role:'hr_admin',companyId:null}]};
 const [other]=await owner.db.insert(schema.company).values({tenantId:base.tenantId,legalName:'Fictional Other Sdn Bhd'}).returning({id:schema.company.id});
 const [otherDepartment]=await owner.db.insert(schema.department).values({tenantId:base.tenantId,companyId:other.id,name:'Fictional Other Finance'})
  .returning({id:schema.department.id});
 const alice=await employee(base,group,base.companyId,base.deptA,'Fictional Alice Tan');
 const bob=await employee(base,group,other.id,otherDepartment.id,'Fictional Bob Lim');
 const scopedId=await login(base,null,'hr_admin',base.companyId);
 return Object.freeze({base,group,otherCompanyId:other.id,alice,bob,
  scoped:{...adminCtx(base),userId:scopedId,roles:['hr_admin'],grants:[{role:'hr_admin',companyId:base.companyId}]}});
}

/** The tenant's agent principal session (no login, no grant). */
export async function agentCtx(tenantId:string):Promise<SessionContext>{
 const [principal]=await owner.client`insert into app.ai_agent_principal(tenant_id) values(${tenantId}::uuid)
  on conflict(tenant_id) do update set tenant_id=excluded.tenant_id returning id`;
 return {tenantId,roles:[],grants:[],agent:{principalId:String(principal.id),enablements:[]}};
}
/** A live mandate granted by `grantor` (a non-agent job type: no agent mandate run can be recorded under it). */
export async function mandate(tenantId:string,grantor:Person):Promise<string>{
 const [row]=await owner.client`insert into public.teras_mandate(tenant_id,job_type,grantor_user_id,grantor_person_id,scope,limits,schedule,notify,valid_from,valid_until)
  values(${tenantId}::uuid,'team_absence_weekly_summary',${grantor.userId}::uuid,${grantor.personId}::uuid,'{}'::jsonb,'{}'::jsonb,'{}'::jsonb,'each_action',
   now()-interval '1 hour',now()+interval '1 day') returning id`;
 return String(row.id);
}

export type TestInput=Readonly<{employmentId:string;value:string}>;
export type OwnerKnobs={
 /** Bump to change what the owner's preview shows (a stale card). */
 version:number;
 /** Logins the owner admits for this change. */
 allowed:Set<string>;
 /** The subject's company, by employment. */
 company:Map<string,string>;
 lockMode:'X'|'S';
 decision:boolean;
 /** What the owner's unusual check answers (read only when "do it" is otherwise possible). */
 unusual:boolean;
 approvers:ChangeReviewApproverInput[];
 /** The guard refuses, typed (ChangeGuardRefusal 'not_allowed'). */
 guardFails:boolean;
 /** Anything else the guard throws instead (a typed refusal with another code, or a fault). */
 guardError?:unknown;
 mandate:'covers'|'outside'|'ended';
 calls:{lock:number;preview:number;commit:number;unusual:number};
 receipts:string[];
 beforeLock?:(tx:Tx,call:number)=>Promise<void>;
 inPreview?:(tx:Tx,call:number)=>Promise<void>;
 inCommit?:(tx:Tx,call:number)=>Promise<void>;
};
export function knobs(world:CheckpointWorld):OwnerKnobs{
 return {version:1,allowed:new Set([world.alice.userId,world.bob.userId]),
  company:new Map([[world.alice.employmentId,world.alice.companyId],[world.bob.employmentId,world.bob.companyId]]),
  lockMode:'X',decision:false,unusual:false,approvers:[],guardFails:false,mandate:'covers',calls:{lock:0,preview:0,commit:0,unusual:0},receipts:[]};
}
export const TEST_CONTRACT='checkpoint_test.change';
export function testOwner(k:OwnerKnobs):ChangeOwnerSteps<TestInput>{
 return {
  contract:TEST_CONTRACT,revision:1,humanInputs:[],
  get facts(){return {undo:true,movesMoney:false,affects:'self' as const,regulated:false,alwaysAPerson:null,changesControls:false,decision:k.decision};},
  parseInput(value){
   if(typeof value!=='object'||value===null||Array.isArray(value))throw new TypeError('input');
   const v=value as Record<string,unknown>;
   if(Object.keys(v).sort().join()!=='employmentId,value'||typeof v.employmentId!=='string'||typeof v.value!=='string'||v.value.length>2000)throw new TypeError('input');
   return {employmentId:v.employmentId,value:v.value};
  },
  async lockTx(tx,ctx){
   const call=++k.calls.lock;
   await k.beforeLock?.(tx,call);
   if(k.lockMode==='X')await lockAccessConfigurationWriteTx(tx,ctx.tenantId);else await lockAccessConfigurationTx(tx,ctx.tenantId);
  },
  async previewTx(tx,ctx,input){
   const call=++k.calls.preview;
   await k.inPreview?.(tx,call);
   const companyId=k.company.get(input.employmentId)??null,subject={kind:'employment',id:input.employmentId,employmentId:input.employmentId};
   if(!ctx.userId||!k.allowed.has(ctx.userId)||companyId===null)return {allowed:false,companyId,subject};
   return {allowed:true,companyId,subject,
    reviewedDigest:createHash('sha256').update(`${k.version}:${input.employmentId}:${input.value}:${ctx.userId}`).digest('hex')};
  },
  async unusualTx(){k.calls.unusual++;return k.unusual;},
  unusualVersion:'checkpoint_test.unusual:v1',
  async approversTx(){return k.approvers;},
  async commitTx(tx,_ctx,input){
   const call=++k.calls.commit;
   await k.inCommit?.(tx,call);
   const targetId=randomUUID();k.receipts.push(targetId);
   return {kind:'checkpoint_test',targetId,eventId:null,subjectKind:'employment',subjectId:input.employmentId,subjectEmploymentId:input.employmentId};
  },
 };
}
export function testServer(k:OwnerKnobs):ChangePathServer{
 return {guardTx:async()=>{
  if(k.guardError!==undefined)throw k.guardError;
  if(k.guardFails)throw new ChangeGuardRefusal('not_allowed');
 },mandateTx:async()=>k.mandate};
}
export const personRun=(step=1,dial:'ask_first'|'do_and_tell'|'suggest'='ask_first'):ChangeRun=>
 ({kind:'person',runId:randomUUID(),step,dial,outsideText:false});

export function signal(){let resolve!:()=>void;const promise=new Promise<void>(r=>{resolve=r;});return {promise,resolve};}
/** The backend of the calling transaction. */
export async function backendPid(tx:Tx):Promise<number>{
 const [row]=await tx.execute<{pid:number}>(sql`select pg_backend_pid() as pid`);
 return row.pid;
}
/** Waits until `pid` waits on a lock it has not been granted. */
export async function waitsOnLock(pid:number):Promise<boolean>{
 for(let attempt=0;attempt<200;attempt++){
  const [row]=await owner.client`select exists(select 1 from pg_locks where pid=${pid} and not granted) as waiting`;
  if(row.waiting===true)return true;
  await new Promise(resolve=>setTimeout(resolve,10));
 }
 return false;
}
/** The record row as stored (owner connection). */
export async function storedReview(id:string){
 const [row]=await owner.client`select state,closed_reason,answer,reason,intent_digest,reviewed_digest,prepare_key,erased_at,decided_as,
  decided_by_user_id::text as decided_by_user_id,receipt_target_id::text as receipt_target_id,confirm_key::text as confirm_key,
  (select count(*)::int from app.ai_change_review_pending p where p.tenant_id=r.tenant_id and p.review_id=r.id) as pending
  from app.ai_change_review r where r.id=${id}::uuid`;
 return row;
}
/** Moves a record's deadline (and its sealed input's and approvers') one minute into the past, triggers off. */
export async function ageReview(id:string):Promise<void>{
 await owner.db.transaction(async tx=>{
  await tx.execute(sql`set local session_replication_role=replica`);
  await tx.execute(sql`update app.ai_change_review set created_at=now()-interval '11 minutes',expires_at=now()-interval '1 minute' where id=${id}::uuid`);
  await tx.execute(sql`update app.ai_change_review_pending set expires_at=now()-interval '1 minute' where review_id=${id}::uuid`);
  await tx.execute(sql`update app.ai_change_review_approver set expires_at=now()-interval '1 minute' where review_id=${id}::uuid`);
 });
}

/** `grantor`'s live agent mandate for `TEST_CONTRACT` at revision 1 in their company, with the kind's row, the agent job
 * type, the tenant's agent principal and its leave agent in place. */
export async function agentMandateFor(world:CheckpointWorld,grantor:Person):Promise<string>{
 await installAgentRunKind();await enableAgentSkill(world.base);await ensureAgentPrincipal(world.base.tenantId);
 const [existing]=await owner.client`select id from app.ai_agent where tenant_id=${world.base.tenantId}::uuid and agent_key='leave' and retired_at is null`;
 const agentId=existing?String(existing.id):await seedAgent(world.base);
 return seedAgentMandate(world.base,{agentId,grantorUserId:grantor.userId,grantorPersonId:grantor.personId,
  companyIds:[grantor.companyId],contracts:[TEST_CONTRACT+'@1']});
}
/** A mandate run's card for `TEST_CONTRACT`, prepared as slice S4 prepares one: an agent mandate of `grantor` for the
 * test contract, a real run of it under its bulk job, and the acting step (app.ai_agent_step_begin) that writes the card
 * through the acting record writers (9510's person prepare refuses a mandate run). The owner's preview refuses the
 * grantor for this prepare (the agent holds no authority of its own), so a decision goes to the knobs' approvers. */
export async function mandateRunCard(world:CheckpointWorld,k:OwnerKnobs,grantor:Person,input:TestInput):Promise<ChangePrepared&{mandateId:string;runId:string}>{
 const mandateId=await agentMandateFor(world,grantor);
 const allowed=k.allowed;k.allowed=new Set([...allowed].filter(id=>id!==grantor.userId));
 try{
  const done=await inActingStep(grantor.ctx,{mandateId,companyId:grantor.companyId,contract:TEST_CONTRACT},async step=>{
   const prepared=await prepareChange(step.ctx,actingServer(step.act,{mandate:()=>k.mandate,guardFails:()=>k.guardFails}),testOwner(k),step.run(),input);
   if(prepared.record.state==='prepared')await step.finish('awaiting_human',null,prepared.record.id);
   return prepared;
  });
  return Object.freeze({...done.result,mandateId,runId:done.runId});
 }finally{k.allowed=allowed;}
}
