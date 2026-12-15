/** AI-native rebuild, slice S7 — Run now for the Leave helper (S7 brief item 3).
 *
 * leaveSkillFormOptions: what the person may ask their Leave helper to do in one company of its mandate: their own
 * leave types from their own balance (the owner's read, packs/leave/service.ts myCurrentLeaveCards, the same read the
 * leave.balance tool and My Leave make) and their own pending requests.
 *
 * startLeaveSkillRun: the person asks the helper to apply for leave or to withdraw a pending request. In order: the
 * shape of the ask (no query); then one read-only transaction that finds the person's own employment in the company,
 * checks the mandate is theirs and covers the company and the skill, and checks the leave type against their own
 * balance (apply) or the request against their own pending requests (cancel); then ONE transaction that admits the run
 * and writes its goal (admitAgentRun with app.ai_agent_run_goal_put in its transaction). The planner is always
 * 'procedure' in phase 0. The same operation key gives the same run: a double submit returns the first run, its job
 * and `existing: true`, and writes no second goal.
 *
 * The definers decide again (app.ai_agent_run_admit: the mandate, key 1, the stop switch, the day's limit;
 * app.ai_agent_run_goal_put: the run is the caller's and proposed, the employment is the caller's in the run's
 * company, the request is that employment's). The checks here only refuse early, and keep another company's leave
 * type out of the goal (the goal definer checks a type is the tenant's, not that the employment may take it).
 *
 * READ BUDGET. Form options: one read-only transaction: the check statement, the owner's balance read and one pending
 * request statement. Run now: the check transaction (the check statement, plus the owner's balance read for apply),
 * then the admission transaction (admit, goal, job). test/agent-run-start-db.test.ts counts them. */
import {randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext,type Tx} from '../../db/client';
import {todayInKualaLumpur} from '../../lib/hr-date';
import {myCurrentLeaveCards} from '../../packs/leave/service';
import {admitAgentRun,type AgentRunAdmitted} from './admit';
import {DURATION_TYPES,GOAL_INTENTS,type GoalDurationType,type GoalIntent,type StoredGoal} from './planner-contract';

/** The skill Run now starts. */
export const LEAVE_SKILL='leave.apply_for_me';
/** The planner of every phase 0 run. */
export const PHASE0_PLANNER='procedure';
/** Pending requests the form lists at most. */
export const PENDING_REQUESTS_MAX=50;

export class AgentRunStartError extends Error{
 constructor(readonly code:'invalid'|'not_allowed'){super('The helper cannot start this.');this.name='AgentRunStartError';}
}

const GUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY=/^\d{4}-\d{2}-\d{2}$/;
const guid=(value:unknown):string|null=>typeof value==='string'&&GUID.test(value)?value.toLowerCase():null;
/** A real calendar day as YYYY-MM-DD, or null. */
function day(value:unknown):string|null{
 if(typeof value!=='string'||!DAY.test(value))return null;
 const parsed=new Date(value+'T00:00:00Z');
 return Number.isNaN(parsed.getTime())||parsed.toISOString().slice(0,10)!==value?null:value;
}

export type LeaveSkillScope=Readonly<{mandateId:string;companyId:string}>;
export type LeaveSkillLeaveType=Readonly<{leaveTypeId:string;name:string;annualLeave:boolean;canApplyFor:number;pending:number}>;
export type LeaveSkillPendingRequest=Readonly<{leaveRequestId:string;leaveTypeId:string;leaveTypeName:string;startDate:string;endDate:string;
 durationType:string;days:number}>;
export type LeaveSkillFormOptions=Readonly<{employmentId:string;leaveTypes:readonly LeaveSkillLeaveType[];pendingRequests:readonly LeaveSkillPendingRequest[]}>;

type Check={employment:string|null;mandate:boolean;request:string|null};
/** The check statement: the person's own employment in the company (their latest one there that has not ended), the
 * mandate is theirs, live and covers the company and the skill, and (for a request) that employment's request's
 * status. Read-only, under the person's own row security. */
async function checkTx(tx:Tx,ctx:SessionContext,scope:Readonly<{mandateId:string;companyId:string;leaveRequestId?:string|null}>):Promise<Check>{
 const [row]=await tx.execute<Check>(sql`with own as (
   select e.id from public.employment e
   where e.tenant_id=${ctx.tenantId}::uuid and e.company_id=${scope.companyId}::uuid and e.person_id=${ctx.personId??null}::uuid
    and app.is_self_person(${ctx.personId??null}::uuid) and app.principal_snapshot_current() is true
    and (e.terminated_on is null or e.terminated_on>=${todayInKualaLumpur()}::date)
   order by e.hired_on desc,e.id desc limit 1)
  select (select own.id::text from own) as employment,
   exists(select 1 from public.teras_mandate m where m.tenant_id=${ctx.tenantId}::uuid and m.id=${scope.mandateId}::uuid
    and m.job_type='agent_skill' and m.grantor_user_id=app.current_user_id() and m.revoked_at is null
    and m.valid_from<=now() and m.valid_until>now() and ${scope.companyId}::uuid=any(m.company_ids)
    and m.scope->'skills' ? ${LEAVE_SKILL}) as mandate,
   (select q.status::text from public.leave_request q join own on own.id=q.employment_id
    where q.tenant_id=${ctx.tenantId}::uuid and q.id=${scope.leaveRequestId??null}::uuid) as request`);
 return {employment:row?.employment??null,mandate:row?.mandate===true,request:row?.request??null};
}
function person(ctx:SessionContext):void{
 if(!ctx.userId||!ctx.personId||ctx.agent)throw new AgentRunStartError('not_allowed');
}
/** A read-only read committed transaction (the owner's balance read requires one). */
function readOnly<T>(ctx:SessionContext,fn:(tx:Tx)=>Promise<T>):Promise<T>{
 return withTenant(ctx,async tx=>{await tx.execute(sql`set transaction read only`);return fn(tx);});
}

/** What the person may ask their Leave helper to do in one company of the mandate. 'not_allowed' when the mandate is
 * not theirs or does not cover the company, or they have no current employment there. */
export async function leaveSkillFormOptions(ctx:SessionContext,scope:LeaveSkillScope):Promise<LeaveSkillFormOptions>{
 const mandateId=guid(scope?.mandateId),companyId=guid(scope?.companyId);
 if(!mandateId||!companyId)throw new AgentRunStartError('invalid');
 person(ctx);
 return readOnly(ctx,async tx=>{
  const check=await checkTx(tx,ctx,{mandateId,companyId});
  if(!check.mandate||!check.employment)throw new AgentRunStartError('not_allowed');
  const employmentId=check.employment;
  const cards=await myCurrentLeaveCards(ctx,employmentId,{today:todayInKualaLumpur()},tx);
  const pending=await tx.execute<{id:string;leave_type_id:string;leave_type:string;start_date:string;end_date:string;duration_type:string;days:string}>(sql`
   select q.id::text,q.leave_type_id::text,lt.name as leave_type,q.start_date::text,q.end_date::text,q.duration_type,q.days::text
   from public.leave_request q join public.leave_type lt on lt.tenant_id=q.tenant_id and lt.id=q.leave_type_id
   where q.tenant_id=${ctx.tenantId}::uuid and q.employment_id=${employmentId}::uuid and q.status='pending'
   order by q.start_date,q.id limit ${PENDING_REQUESTS_MAX}`);
  return Object.freeze({employmentId,
   leaveTypes:Object.freeze(cards.map(card=>Object.freeze({leaveTypeId:card.leaveTypeId,name:card.leaveType,annualLeave:card.annualLeave===true,
    canApplyFor:Number(card.canApplyFor),pending:Number(card.pending)}))),
   pendingRequests:Object.freeze(pending.map(row=>Object.freeze({leaveRequestId:row.id,leaveTypeId:row.leave_type_id,leaveTypeName:row.leave_type,
    startDate:row.start_date,endDate:row.end_date,durationType:row.duration_type,days:Number(row.days)})))});
 });
}

export type LeaveSkillRunRequest=Readonly<{mandateId:string;companyId:string;intent:GoalIntent;leaveTypeId?:string;leaveRequestId?:string;
 startDate?:string;endDate?:string;durationType?:GoalDurationType;operationKey:string}>;

/** The goal's shape, with no query: apply names a leave type and both dates (in order) and no request; cancel names
 * the request and nothing else. Null when it is not. */
function shapedGoal(r:LeaveSkillRunRequest):Omit<StoredGoal,'employmentId'>|null{
 if(!(GOAL_INTENTS as readonly string[]).includes(r.intent as string))return null;
 if(r.intent==='cancel'){
  const leaveRequestId=guid(r.leaveRequestId);
  if(!leaveRequestId||r.leaveTypeId!==undefined||r.startDate!==undefined||r.endDate!==undefined||r.durationType!==undefined)return null;
  return {intent:'cancel',leaveRequestId};
 }
 const leaveTypeId=guid(r.leaveTypeId),startDate=day(r.startDate),endDate=day(r.endDate);
 if(!leaveTypeId||!startDate||!endDate||startDate>endDate||r.leaveRequestId!==undefined)return null;
 if(r.durationType!==undefined&&!(DURATION_TYPES as readonly string[]).includes(r.durationType as string))return null;
 return {intent:'apply',leaveTypeId,startDate,endDate,...(r.durationType?{durationType:r.durationType}:{})};
}
const pgCode=(error:unknown)=>(error as {code?:string;cause?:{code?:string}})?.code??(error as {cause?:{code?:string}})?.cause?.code;

/** Run now: the person asks their Leave helper to apply for leave or withdraw a pending request. Returns the run, its
 * job and whether the operation key had already started it. 'invalid' for a malformed ask; 'not_allowed' when the
 * mandate, the employment, the leave type or the request is not the person's (AgentRunAdmissionError from the
 * admission: 'not_admitted', 'limit' or 'invalid'). */
export async function startLeaveSkillRun(ctx:SessionContext,r:LeaveSkillRunRequest):Promise<AgentRunAdmitted>{
 const mandateId=guid(r?.mandateId),companyId=guid(r?.companyId),operationKey=guid(r?.operationKey);
 const shape=r&&typeof r==='object'?shapedGoal(r):null;
 if(!mandateId||!companyId||!operationKey||!shape)throw new AgentRunStartError('invalid');
 person(ctx);
 const employmentId=await readOnly(ctx,async tx=>{
  const check=await checkTx(tx,ctx,{mandateId,companyId,leaveRequestId:shape.leaveRequestId??null});
  if(!check.mandate||!check.employment)throw new AgentRunStartError('not_allowed');
  if(shape.intent==='cancel'){
   if(check.request!=='pending')throw new AgentRunStartError('not_allowed');
  }else{
   const cards=await myCurrentLeaveCards(ctx,check.employment,{today:todayInKualaLumpur()},tx);
   if(!cards.some(card=>card.leaveTypeId===shape.leaveTypeId))throw new AgentRunStartError('not_allowed');
  }
  return check.employment;
 });
 const goal:StoredGoal={...shape,employmentId};
 const admit=()=>admitAgentRun(ctx,{mandateId,companyId,skill:LEAVE_SKILL,trigger:'now',operationKey,input:goal,subjectEmploymentId:employmentId},
  async(tx,run)=>{
   // The first admission writes the goal; the same key again finds its run and the goal it already has.
   if(!run.existing)await tx.execute(sql`select app.ai_agent_run_goal_put(${run.runId}::uuid,${JSON.stringify(goal)}::jsonb,${PHASE0_PLANNER})`);
  });
 try{return await admit();}
 catch(error){
  // Two submits of one key at once: the second's insert meets the first's run; asked again, it finds it.
  if(pgCode(error)==='23505')return admit();
  throw error;
 }
}

/** A fresh operation key for a form that has none yet (the form keeps it, so a resubmit is the same run). */
export const newRunOperationKey=():string=>randomUUID();
