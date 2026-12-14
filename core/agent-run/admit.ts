/** AI-native rebuild, slice S4 — admitting a run and waking a waiting one (ADR 2026-12-14, S4 addendum, section 3).
 *
 * admitAgentRun: the grantor's "run now" (and S7's schedule, under the grantor's freshly resolved session). One
 * transaction: the run (app.ai_agent_run_admit: the mandate covers the skill and company, the day's limit, the AI on)
 * and its bulk job, both under one operation key, so a double submit returns the first run and its one job.
 *
 * runAgentResumeTick: the worker's resume scan (one owner statement, app.ai_agent_run_resume_due), then each due run is
 * admitted again by its grantor (`sessionFor`: S7 resolves the grantor's current session; a grantor whose session is
 * gone is skipped and the run stays waiting). One wake, one job: the operation key is the run, the card it waits on and
 * its wake count, and the admission makes the run not due again for ten minutes, so a tick that runs again admits
 * nothing twice. A row that fails is listed and the tick goes on.
 *
 * cancelAgentRun: the grantor stops their own run (app.ai_agent_run_cancel). A run not yet claimed or waiting on a card
 * ends cancelled at once, its card declined, and its summary is written here (no unit of it is left to write one); a
 * running one is stopped at its next planning or step begin, and its runner writes the summary. */
import {createHash} from 'node:crypto';
import {sql} from 'drizzle-orm';
import type postgres from 'postgres';
import {withTenant,type SessionContext} from '../../db/client';
import {enqueueBulkJobTx} from '../bulk-job';
import {canonicalChangeJson} from '../checkpoint/path';
import {AGENT_RUN_JOB_KIND} from './handler';
import {writeRunOutcome} from './runner';

const GUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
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

export async function admitAgentRun(ctx:SessionContext,a:AgentRunAdmission):Promise<AgentRunAdmitted>{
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
   const job=await enqueueBulkJobTx(tx,ctx,{kind:AGENT_RUN_JOB_KIND,operationKey:a.operationKey,companyIds:[a.companyId],input:{runId,companyId:a.companyId}});
   return Object.freeze({runId,jobId:job.row.id,existing:row.v.existing||job.existing});
  });
 }catch(error){throw admissionCode(error)??error;}
}

export type AgentResumeDue=Readonly<{tenantId:string;runId:string;grantorUserId:string;companyId:string}>;
/** One resume tick. Returns what it admitted, what it skipped (no session for the grantor, or not due any more) and
 * what failed (logged by code; the run stays waiting and is due again after its back-off). */
export async function runAgentResumeTick(owner:postgres.Sql,sessionFor:(due:AgentResumeDue)=>Promise<SessionContext|null>,limit=50)
 :Promise<Readonly<{admitted:readonly string[];skipped:readonly string[];failed:readonly string[]}>>{
 const rows=await owner<{tenant_id:string;run_id:string;grantor_user_id:string;company_id:string}[]>`
  select tenant_id::text,run_id::text,grantor_user_id::text,company_id::text from app.ai_agent_run_resume_due(${Math.min(Math.max(1,limit),200)})`;
 const admitted:string[]=[],skipped:string[]=[],failed:string[]=[];
 for(const row of rows){
  const due={tenantId:row.tenant_id,runId:row.run_id,grantorUserId:row.grantor_user_id,companyId:row.company_id};
  try{
   const ctx=await sessionFor(due);
   if(!ctx||ctx.tenantId!==due.tenantId||ctx.userId!==due.grantorUserId){skipped.push(due.runId);continue;}
   const done=await withTenant(ctx,async tx=>{
    const [answer]=await tx.execute<{v:{runId?:string;companyId?:string;operationKey?:string;refused?:string}}>(sql`select app.ai_agent_run_resume_admit(${due.runId}::uuid) as v`);
    if(!answer?.v?.operationKey||!answer.v.companyId)return false;
    await enqueueBulkJobTx(tx,ctx,{kind:AGENT_RUN_JOB_KIND,operationKey:answer.v.operationKey,companyIds:[answer.v.companyId],
     input:{runId:due.runId,companyId:answer.v.companyId}});
    return true;
   });
   (done?admitted:skipped).push(due.runId);
  }catch(error){
   // One run's failure never stops the others: its admission rolled back, so it is due again at the next tick.
   const code=(error as {code?:unknown;cause?:{code?:unknown}})?.code??(error as {cause?:{code?:unknown}})?.cause?.code;
   console.warn('[agent-run] resume admission failed',{runId:due.runId,code:typeof code==='string'?code:'unknown'});
   failed.push(due.runId);
  }
 }
 return Object.freeze({admitted:Object.freeze(admitted),skipped:Object.freeze(skipped),failed:Object.freeze(failed)});
}

export type AgentRunCancelled=Readonly<{state:string;changed:boolean;cancelRequested:boolean}>;
/** The grantor stops their own run. 'invalid' for a malformed id, 'not_admitted' for a run that is not theirs. */
type Cancelled=Readonly<{state?:unknown;changed?:unknown;cancelRequested?:unknown;ended?:unknown;runId?:unknown;reason?:unknown;mandateId?:unknown;
 companyId?:unknown;skillKey?:unknown;stepsDone?:unknown;createdAt?:unknown;finishedAt?:unknown;agentIdentityId?:unknown;principalId?:unknown}>;
const text=(value:unknown)=>typeof value==='string'&&value!==''?value:null;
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
