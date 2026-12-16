/** AI-native rebuild, slice S4 — admitting a run and waking a waiting one (ADR 2026-12-14, S4 addendum, section 3).
 *
 * admitAgentRun: the grantor's "run now" (and S7's schedule, under the grantor's freshly resolved session). One
 * transaction: the run (app.ai_agent_run_admit: the mandate covers the skill and company, the day's limit, the AI on)
 * and its bulk job, both under one operation key, so a double submit returns the first run and its one job. A caller
 * that writes something with the run (S7's Run now writes the goal, app.ai_agent_run_goal_put) passes `inTx`: it runs
 * in the same transaction after the run is admitted and before its job is queued, so a failure there admits nothing.
 *
 * runAgentResumeTick: the worker's resume scan (one owner statement per page, app.ai_agent_run_resume_due), then each
 * due run is admitted again by its grantor (`sessionFor`: S7 resolves the grantor's current session). One wake, one
 * job: the operation key is the run, the card it waits on and its wake count, and the admission makes the run not due
 * again for ten minutes, so a tick that runs again admits nothing twice. No row holds the scan (S4 follow-up, item 1):
 *  - a row that fails (the session read or the admission throws, or the session is not the grantor's) is listed, and
 *    the page's failed rows are put back in one owner statement (app.ai_agent_run_resume_defer: 1, 2, 4 ... minutes,
 *    at most an hour);
 *  - a run whose grantor has no session any more (`sessionFor` answers null: archived, disabled, no login; it throws
 *    on a fault it cannot settle) ends refused, reason grantor_unavailable, with its summary, one owner transaction
 *    per tenant (app.ai_agent_run_resume_unresolved);
 *  - a full page is followed by the next, up to four, so rows behind a page of failures are reached in the same tick.
 *
 * cancelAgentRun: the grantor stops their own run (app.ai_agent_run_cancel). A run not yet claimed or waiting on a card
 * ends cancelled at once, its card declined, and its summary is written here (no unit of it is left to write one); a
 * running one is stopped at its next planning or step begin, and its runner writes the summary. A run waiting on a card
 * that has already committed (the change was really made) completes instead, and its summary here says done (9540). */
import {createHash} from 'node:crypto';
import {sql} from 'drizzle-orm';
import type postgres from 'postgres';
import {withTenant,type SessionContext,type Tx} from '../../db/client';
import {enqueueBulkJobTx} from '../bulk-job';
import {resolveEntitlementsInTenantTx,type EntitlementSnapshot} from '../entitlements';
import {canonicalChangeJson} from '../checkpoint/path';
import {AGENT_RUN_JOB_KIND} from './handler';
import {writeRunOutcome} from './runner';

const GUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text=(value:unknown)=>typeof value==='string'&&value!==''?value:null;
export class AgentRunAdmissionError extends Error{
 constructor(readonly code:'invalid'|'not_admitted'|'limit'){super('The agent cannot start this run now.');this.name='AgentRunAdmissionError';}
}
function admissionCode(error:unknown):AgentRunAdmissionError|null{
 const code=(error as {code?:string;cause?:{code?:string}})?.code??(error as {cause?:{code?:string}})?.cause?.code;
 if(code==='42501')return new AgentRunAdmissionError('not_admitted');
 if(code==='22023')return new AgentRunAdmissionError('invalid');
 if(code==='54000')return new AgentRunAdmissionError('limit');
 return null;
}
export type AgentRunAdmission=Readonly<{mandateId:string;companyId:string;skill:string;trigger:'now'|'schedule';operationKey:string;
 input?:unknown;subjectEmploymentId?:string|null}>;
export type AgentRunAdmitted=Readonly<{runId:string;jobId:string;existing:boolean}>;
/** Work done with the admission, in its transaction: the run is admitted (`existing` when the operation key already
 * named one, which may have moved on since) and its job not yet queued. A throw rolls the admission back. */
export type AgentRunAdmissionHook=(tx:Tx,run:Readonly<{runId:string;existing:boolean}>)=>Promise<void>;

export async function admitAgentRun(ctx:SessionContext,a:AgentRunAdmission,inTx?:AgentRunAdmissionHook):Promise<AgentRunAdmitted>{
 if(!GUID.test(a.mandateId)||!GUID.test(a.companyId)||!GUID.test(a.operationKey)||(a.subjectEmploymentId!=null&&!GUID.test(a.subjectEmploymentId)))
  throw new AgentRunAdmissionError('invalid');
 let inputDigest:string|null=null;
 if(a.input!==undefined){try{inputDigest=createHash('sha256').update(canonicalChangeJson(a.input)).digest('hex');}catch{throw new AgentRunAdmissionError('invalid');}}
 try{
  return await withTenant(ctx,async tx=>{
   const [row]=await tx.execute<{v:{runId:string;existing:boolean}}>(sql`select app.ai_agent_run_admit(${a.mandateId}::uuid,${a.companyId}::uuid,${a.skill},
    ${a.trigger},${a.operationKey}::uuid,${inputDigest},${a.subjectEmploymentId??null}::uuid) as v`);
   const runId=row?.v?.runId;
   if(!runId)throw new AgentRunAdmissionError('not_admitted');
   if(inTx)await inTx(tx,Object.freeze({runId,existing:row.v.existing===true}));
   const job=await enqueueBulkJobTx(tx,ctx,{kind:AGENT_RUN_JOB_KIND,operationKey:a.operationKey,companyIds:[a.companyId],input:{runId,companyId:a.companyId}});
   return Object.freeze({runId,jobId:job.row.id,existing:row.v.existing||job.existing});
  });
 }catch(error){throw admissionCode(error)??error;}
}

export type AgentResumeDue=Readonly<{tenantId:string;runId:string;grantorUserId:string;companyId:string}>;
export type AgentResumeTick=Readonly<{admitted:readonly string[];skipped:readonly string[];failed:readonly string[];ended:readonly string[]}>;
/** Pages of due runs one tick reads at most. */
const RESUME_PAGES=4;
const pgCode=(error:unknown):string=>{
 const code=(error as {code?:unknown;cause?:{code?:unknown}})?.code??(error as {cause?:{code?:unknown}})?.cause?.code;
 return typeof code==='string'?code:'unknown';
};
export type AgentRunEnded=Readonly<{runId?:unknown;state?:unknown;reason?:unknown;mandateId?:unknown;companyId?:unknown;skillKey?:unknown;stepsDone?:unknown;
 createdAt?:unknown;finishedAt?:unknown;agentIdentityId?:unknown;principalId?:unknown}>;
/** One resume tick. Returns what it admitted, what it skipped (not due any more), what failed (logged by code; put back
 * by its back-off) and what it ended (the grantor has no session: refused, grantor_unavailable). */
export async function runAgentResumeTick(owner:postgres.Sql,sessionFor:(due:AgentResumeDue)=>Promise<SessionContext|null>,limit=50)
 :Promise<AgentResumeTick>{
 const size=Math.min(Math.max(1,Math.trunc(limit)||1),200);
 const admitted:string[]=[],skipped:string[]=[],failed:string[]=[],ended:string[]=[];
 for(let page=0;page<RESUME_PAGES;page++){
  const rows=await owner<{tenant_id:string;run_id:string;grantor_user_id:string;company_id:string}[]>`
   select tenant_id::text,run_id::text,grantor_user_id::text,company_id::text from app.ai_agent_run_resume_due(${size})`;
  const putBack:AgentResumeDue[]=[],unresolved:AgentResumeDue[]=[];
  for(const row of rows){
   const due={tenantId:row.tenant_id,runId:row.run_id,grantorUserId:row.grantor_user_id,companyId:row.company_id};
   try{
    const ctx=await sessionFor(due);
    if(!ctx){unresolved.push(due);continue;}
    // A session that is not the grantor's is never used: the resolver is at fault, so the row is put back.
    if(ctx.tenantId!==due.tenantId||ctx.userId!==due.grantorUserId)throw Object.assign(new Error('Not the grantor\'s session.'),{code:'session_mismatch'});
    const done=await withTenant(ctx,async tx=>{
     const [answer]=await tx.execute<{v:{runId?:string;companyId?:string;operationKey?:string;refused?:string}}>(sql`select app.ai_agent_run_resume_admit(${due.runId}::uuid) as v`);
     if(!answer?.v?.operationKey||!answer.v.companyId)return false;
     await enqueueBulkJobTx(tx,ctx,{kind:AGENT_RUN_JOB_KIND,operationKey:answer.v.operationKey,companyIds:[answer.v.companyId],
      input:{runId:due.runId,companyId:answer.v.companyId}});
     return true;
    });
    (done?admitted:skipped).push(due.runId);
   }catch(error){
    // One run's failure never stops the others: its admission rolled back, and it is put back below.
    console.warn('[agent-run] resume admission failed',{runId:due.runId,code:pgCode(error)});
    failed.push(due.runId);putBack.push(due);
   }
  }
  for(const runs of byTenant(unresolved)){
   try{ended.push(...await endUnresolved(owner,runs));}
   catch(error){
    console.warn('[agent-run] runs without a grantor session not ended',{tenantId:runs[0].tenantId,code:pgCode(error)});
    for(const due of runs){failed.push(due.runId);putBack.push(due);}
   }
  }
  if(putBack.length){
   try{
    await owner`select app.ai_agent_run_resume_defer(${putBack.map(due=>due.tenantId)}::uuid[],${putBack.map(due=>due.runId)}::uuid[])`;
   }catch(error){
    // Not put back: they are still due, so reading on would only meet them again.
    console.warn('[agent-run] failed resume admissions not put back',{runs:putBack.length,code:pgCode(error)});
    break;
   }
  }
  if(rows.length<size)break;
 }
 return Object.freeze({admitted:Object.freeze(admitted),skipped:Object.freeze(skipped),failed:Object.freeze(failed),ended:Object.freeze(ended)});
}
function byTenant(rows:readonly AgentResumeDue[]):AgentResumeDue[][]{
 const groups=new Map<string,AgentResumeDue[]>();
 for(const row of rows){const group=groups.get(row.tenantId);if(group)group.push(row);else groups.set(row.tenantId,[row]);}
 return [...groups.values()];
}
/** Ends one tenant's due runs whose grantor has no session, on the owner connection with the tenant bound, then writes
 * each one's summary as the tenant's agent principal (the tenant's entitlements, read in the same transaction). A
 * summary that cannot be written now is logged; the run has ended either way. Returns the runs it ended. */
async function endUnresolved(owner:postgres.Sql,runs:readonly AgentResumeDue[]):Promise<string[]>{
 const tenantId=runs[0].tenantId;
 const done=await owner.begin(async tx=>{
  await tx`select set_config('app.tenant_id',${tenantId},true)`;
  const [row]=await tx<{v:AgentRunEnded[]}[]>`select app.ai_agent_run_resume_unresolved(${runs.map(due=>due.runId)}::uuid[]) as v`;
  const list=Array.isArray(row?.v)?row.v:[];
  const entitlements=list.length?await resolveEntitlementsInTenantTx(async(query,params)=>[...await tx.unsafe(query,params as postgres.ParameterOrJSON<never>[])],tenantId):null;
  return {list,entitlements};
 });
 return writeEndedRunSummaries(tenantId,done.list,done.entitlements);
}
/** The tenant's entitlements, read on the owner connection with the tenant bound (an agent principal's summary needs
 * them). */
export async function ownerTenantEntitlements(owner:postgres.Sql,tenantId:string):Promise<EntitlementSnapshot>{
 return owner.begin(async tx=>resolveEntitlementsInTenantTx(async(query,params)=>[...await tx.unsafe(query,params as postgres.ParameterOrJSON<never>[])],tenantId));
}
/** Writes each ended run's outcome summary as the tenant's agent principal, from the rows the ending definers return
 * (app.ai_agent_run_resume_unresolved, app.ai_agent_run_close_ended). A summary that cannot be written now is logged:
 * the run has ended either way. Returns the runs listed. */
export async function writeEndedRunSummaries(tenantId:string,list:readonly AgentRunEnded[],entitlements:EntitlementSnapshot|null):Promise<string[]>{
 const out:string[]=[];
 for(const v of list){
  const claim={runId:text(v.runId),mandateId:text(v.mandateId),companyId:text(v.companyId),skillKey:text(v.skillKey),
   agentIdentityId:text(v.agentIdentityId),principalId:text(v.principalId)};
  if(!claim.runId)continue;
  out.push(claim.runId);
  if(!entitlements||!claim.mandateId||!claim.companyId||!claim.skillKey||!claim.agentIdentityId||!claim.principalId)continue;
  try{
   await writeRunOutcome({tenantId,roles:[],grants:[],entitlements},{runId:claim.runId,mandateId:claim.mandateId,
    companyId:claim.companyId,skillKey:claim.skillKey,agentIdentityId:claim.agentIdentityId,principalId:claim.principalId},
    {kind:'summary',state:String(v.state),reason:text(v.reason),steps:Number(v.stepsDone??0),startedAt:new Date(String(v.createdAt)),
     finishedAt:new Date(String(v.finishedAt))});
  }catch(error){console.warn('[agent-run] ended run summary not written',{runId:claim.runId,code:pgCode(error)});}
 }
 return out;
}

export type AgentRunCancelled=Readonly<{state:string;changed:boolean;cancelRequested:boolean}>;
/** The grantor stops their own run. 'invalid' for a malformed id, 'not_admitted' for a run that is not theirs. */
type Cancelled=Readonly<{state?:unknown;changed?:unknown;cancelRequested?:unknown;ended?:unknown;runId?:unknown;reason?:unknown;mandateId?:unknown;
 companyId?:unknown;skillKey?:unknown;stepsDone?:unknown;createdAt?:unknown;finishedAt?:unknown;agentIdentityId?:unknown;principalId?:unknown}>;
export async function cancelAgentRun(ctx:SessionContext,runId:string):Promise<AgentRunCancelled>{
 if(!GUID.test(runId))throw new AgentRunAdmissionError('invalid');
 let v:Cancelled|null;
 try{
  v=await withTenant(ctx,async tx=>{
   const [row]=await tx.execute<{v:Cancelled}>(sql`select app.ai_agent_run_cancel(${runId}::uuid) as v`);
   return row?.v??null;
  });
 }catch(error){throw admissionCode(error)??error;}
 const done=Object.freeze({state:String(v?.state),changed:v?.changed===true,cancelRequested:v?.cancelRequested===true});
 const claim={runId:text(v?.runId),mandateId:text(v?.mandateId),companyId:text(v?.companyId),skillKey:text(v?.skillKey),
  agentIdentityId:text(v?.agentIdentityId),principalId:text(v?.principalId)};
 if(v?.ended===true&&claim.runId&&claim.mandateId&&claim.companyId&&claim.skillKey&&claim.agentIdentityId&&claim.principalId){
  // The stop has happened: a summary that cannot be written now is logged, never reported as a failed stop.
  try{
   await writeRunOutcome(ctx,{runId:claim.runId,mandateId:claim.mandateId,companyId:claim.companyId,skillKey:claim.skillKey,
    agentIdentityId:claim.agentIdentityId,principalId:claim.principalId},{kind:'summary',state:done.state,reason:text(v.reason),
    steps:Number(v.stepsDone??0),startedAt:new Date(String(v.createdAt)),finishedAt:new Date(String(v.finishedAt))});
  }catch(error){
   const code=(error as {code?:unknown;cause?:{code?:unknown}})?.code??(error as {cause?:{code?:unknown}})?.cause?.code;
   console.warn('[agent-run] stopped run summary not written',{runId:claim.runId,code:typeof code==='string'?code:'unknown'});
  }
 }
 return done;
}
