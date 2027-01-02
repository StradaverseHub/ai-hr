/** Board 77cc26d7, step 2 — the two background jobs of closing attendance (migration 11230, default lane).
 *
 * attendance_close_check reads what would be stored for the chosen employees and dates, and why some employees cannot be closed yet
 * (close-check.ts). It changes nothing but its own answer. HR reads it and confirms.
 *
 * attendance_close stores the answer of one check (close-store.ts): it marks the dates, waits for the writers that were already at work,
 * and stores. Every step commits on its own and is small, so nobody waits for it. It can be stopped: who is closed stays closed, and the
 * other dates are given back (settle, which also runs when the worker was gone or HR lost the access). Started again from the same check it
 * closes only who is still open, so nothing is closed twice. One close runs at a time for a customer; the next one waits for its turn.
 *
 * THE WAIT ENDS. Marked dates are locked for everybody, so a close does not wait for ever for a transaction that hangs: after
 * CLOSE_WAIT_SECONDS it stops, gives the dates back and says so. */
import {and,asc,eq,gte,isNull,lte,or,sql} from 'drizzle-orm';
import type {SessionContext,Tx} from '../../db/client';
import {actorOf,appendEvent} from '../../db/events';
import {employment} from '../../db/schema';
import {uuidArrayParam} from '../../db/sql-arrays';
import type {BulkJobRow} from '../../core/bulk-job';
import {BulkJobAuthorityLost,BulkJobWaiting,isTransientBulkJobError,type BulkJobHandler,type BulkJobPrepared,type BulkJobRefused,type BulkJobStepOutcome} from '../../core/bulk-job-worker';
import {employedByAnyCompanyDuring} from '../../core/employment-company';
import {withAttendanceTenant} from '../../core/module-gate';
import {rosterUuidSet} from '../../core/roster-write-batches';
import {ATTENDANCE_CLOSE_CHECK_JOB,ATTENDANCE_CLOSE_JOB,CLOSE_CHECK_VALID_HOURS,CLOSE_WAIT_ENDED,acceptedClocks,blockingItems,closeCheckGroup,closeRangeProblem,onlyMissingClocks,type AttendanceCloseFailure,type AcceptedClock,type CloseAttendanceResult,type CloseOpenItem} from '../../lib/attendance-close';
import {publicErrorMessage} from '../../lib/public-error';
import {AttendanceCloseRefused,assertMayCloseTx} from './close-access';
import {checkAttendanceCloseTx} from './close-check';
import {attendanceWritersTx,forgetOldCloseChecksTx,keepCloseCheckTx,markClosingTx,stillWritingTx,storeCloseTx,type StoredClose} from './close-store';

export type CloseCheckInput={companyIds:string[];employmentIds?:string[];from:string;to:string};
export type CloseInput={checkId:string;accept:AcceptedClock[]};
/** Kept after the job: the kernel clears a finished job's input. */
export type CloseCheckPlan={companyIds:string[];from:string;to:string};
export type ClosePlan=CloseCheckPlan&{checkId:string;/** Employees of the check who have something open. */open:number;/** Employees of the check whose dates are all closed by now. */already:number;finished?:CloseAttendanceResult};

/** The employees of one step. The question of the check has 82 statements for any number of employees, so few employees make a step little
 * shorter and the whole work much longer: for 31 days it takes 0.46 s for 25 employees, 0.54 for 50, 0.73 for 100 and 1.09 for 200
 * (test/attendance-close-scale-77cc26d7.test.ts). A step that stores asks it again and writes as well: for 25 employees up to 0.9 s, and up to
 * 1.2 s on a slower runner. With 50 the whole close took a fifth less time, but a step up to 1.6 s.
 *
 * WHAT A STEP OF THE CLOSE LOCKS, until it ends: the marks of its own dates, the job, and with a key share lock the employees, companies and
 * Pay Items that its rows point to. It takes no advisory lock: neither the Access lock nor the one that a clocking, an import or a correction
 * takes for its employee. So none of those waits for a step, and no page does. Who does wait for the rest of it: an unlock or another close of
 * the same dates, Stop, and the few actions that lock the record of an employee itself (a resignation). Their wait is why a step is small. */
const CHECK_EMPLOYEES=100,MARK_EMPLOYEES=150,STORE_EMPLOYEES=25;
const batches=<T>(rows:readonly T[],size:number)=>Array.from({length:Math.ceil(rows.length/size)},(_,index)=>rows.slice(index*size,(index+1)*size));
const label=(tx:Tx,kind:string,phase:string)=>tx.execute(sql`select set_config('application_name',${`aihr-bulk:${kind}:${phase}`},true)`);
/** The code of a refusal goes with its sentence, so that the screen can say it in the reader's language. */
const coded=(code:AttendanceCloseFailure,message:string)=>[{rowNum:0,ref:code,message}];
const refusal=(code:AttendanceCloseFailure,message:string):BulkJobRefused=>({refused:message,errors:coded(code,message)});
const refusedOf=(error:unknown):BulkJobRefused=>{if(error instanceof AttendanceCloseRefused)return refusal(error.reason,error.message);throw error;};
const describeFailure=async(_job:BulkJobRow,error:unknown)=>{
 const message=publicErrorMessage(error),code:AttendanceCloseFailure|null=error instanceof AttendanceCloseRefused?error.reason:error instanceof AttendanceCloseWaitEnded?CLOSE_WAIT_ENDED:error instanceof BulkJobAuthorityLost?'permission':null;
 return {error:message,...(code?{errors:coded(code,message)}:{})};
};

/** The bell tells the person who started a check or a close that it ended, unless they watched it to the end: the window asks every two
 * seconds, so the last look is then a few seconds old at most. */
const WATCHED_MS=10_000;
const watchedToTheEnd=(job:BulkJobRow)=>!!job.watched_at&&!!job.finished_at&&new Date(job.finished_at).getTime()-new Date(job.watched_at).getTime()<=WATCHED_MS;

type Employees={employmentIds:string[]};
export const attendanceCloseCheckJobHandler:BulkJobHandler<Employees>={
 kind:ATTENDANCE_CLOSE_CHECK_JOB,mode:'per-step',chunkBudgetMs:150,maxStepsPerChunk:4,
 phaseOf:()=>'checking',quietNotice:watchedToTheEnd,describeFailure,
 async prepare(ctx,job):Promise<BulkJobPrepared|BulkJobRefused>{
  const {companyIds,employmentIds,from,to}=job.input as CloseCheckInput,problem=closeRangeProblem(from,to);
  if(problem)return refusal('range',problem);
  try{return await withAttendanceTenant(ctx,async tx=>{
   await label(tx,ATTENDANCE_CLOSE_CHECK_JOB,'prepare');
   await assertMayCloseTx(tx,ctx,companyIds);
   const rows=await tx.select({id:employment.id}).from(employment).where(and(eq(employment.tenantId,ctx.tenantId),employmentIds?rosterUuidSet(employment.id,employmentIds):undefined,
    employedByAnyCompanyDuring(companyIds,from,to),lte(employment.hiredOn,to),or(isNull(employment.terminatedOn),gte(employment.terminatedOn,from)))).orderBy(asc(employment.id));
   return {steps:batches(rows.map(row=>row.id),CHECK_EMPLOYEES).map((ids,index)=>({kind:'check',rowNum:index+1,payload:{employmentIds:ids}})),plan:{companyIds,from,to} satisfies CloseCheckPlan,counters:{employees:rows.length}};
  });}catch(error){return refusedOf(error);}
 },
 async beginChunkTx(tx,ctx,job){await assertMayCloseTx(tx,ctx,(job.plan as CloseCheckPlan).companyIds);},
 async applyStepTx(tx,ctx,job,step){
  const {companyIds,from,to}=job.plan as CloseCheckPlan,rows=await checkAttendanceCloseTx(tx,ctx,{employmentIds:step.payload.employmentIds,companyIds,from,to});
  await keepCloseCheckTx(tx,ctx,job.id,rows);
  const people=[...Map.groupBy(rows,row=>row.employmentId).values()],items=people.map(own=>own.flatMap(row=>row.openItems));
  return {counters:{days:rows.reduce((sum,row)=>sum+row.days.length,0),ready:items.filter(own=>!own.length).length,missingClock:items.filter(own=>own.length&&onlyMissingClocks(own)).length,open:items.filter(own=>!onlyMissingClocks(own)).length,
   // Of those, who waits for a decision. The others need something else.
   waiting:items.filter(own=>closeCheckGroup(own)==='waiting').length,
   // Every date is closed already.
   closed:step.payload.employmentIds.length-people.length}};
 },
 async finalize(ctx,job,unit){
  await withAttendanceTenant(ctx,async tx=>{await label(tx,ATTENDANCE_CLOSE_CHECK_JOB,'finalize');await unit.fenceTx(tx);await forgetOldCloseChecksTx(tx,ctx,CLOSE_CHECK_VALID_HOURS);});
  return {result:{checkId:job.id}};
 },
};

/** The check a close is made from: the creator's own, finished and not too old. */
export async function usableCloseCheckTx(tx:Tx,checkId:string):Promise<{plan:CloseCheckPlan}>{
 const [check]=await tx.execute<{state:string;plan:CloseCheckPlan|null;expired:boolean}>(sql`select state,plan,created_at<now()-make_interval(hours=>${CLOSE_CHECK_VALID_HOURS}) as expired from bulk_job where id=${checkId}::uuid and kind=${ATTENDANCE_CLOSE_CHECK_JOB}`);
 if(!check||check.expired)throw new AttendanceCloseRefused('check_expired','This check can no longer be used. Check the attendance again before you close it.');
 if(check.state!=='completed'||!check.plan)throw new AttendanceCloseRefused('check_unfinished','The check has not finished. Wait for it, or check the attendance again.');
 return {plan:check.plan};
}
/** Who can be closed from a check: no open item, or only missing clockings that HR accepted, each with a remark. `already`: every date the
 * check found open has been closed since, by somebody else or by a close of this check that was stopped. What the check found open does not
 * matter for them any more. */
export async function closableEmployeesTx(tx:Tx,ctx:SessionContext,checkId:string,accept:readonly AcceptedClock[]):Promise<{ready:string[];open:number;already:number}>{
 const rows=await tx.execute<{employmentId:string;items:CloseOpenItem[];allowances:boolean;dates:number;closed:number}>(sql`select c.employment_id::text as "employmentId",c.open_items as items,jsonb_array_length(c.allowances)>0 as allowances,found.dates,found.closed
  from attendance_close_check c cross join lateral (select count(*)::int as dates,count(a.attendance_date)::int as closed
   from (select v->>'date' as day from jsonb_array_elements(c.days) v union select v->>'date' from jsonb_array_elements(c.open_items) v where v->>'kind'='closing_elsewhere') d
   left join attendance_close a on a.tenant_id=c.tenant_id and a.employment_id=c.employment_id and a.attendance_date=d.day::date and a.state='closed') found where c.job_id=${checkId}::uuid and c.tenant_id=${ctx.tenantId}::uuid order by c.employment_id`);
 const accepted=acceptedClocks(accept),ready:string[]=[];let open=0,already=0;
 for(const [employmentId,own] of Map.groupBy(rows,row=>row.employmentId)){
  const blocked=blockingItems(employmentId,own.flatMap(row=>row.items),accepted).length>0,done=own.some(row=>row.dates)&&own.every(row=>row.dates===row.closed);
  // An allowance of theirs may still have to be stored, also when the dates are closed.
  if(!blocked&&own.some(row=>row.allowances||row.dates>row.closed))ready.push(employmentId);
  else if(done)already++;
  else if(blocked)open++;
 }
 return {ready,open,already};
}

/** How long a close waits for other work that does not end, before it gives up. */
export const CLOSE_WAIT_SECONDS=15*60;
/** One try for a row that another transaction holds: the longest wait for the lock, and the kernel's longest pause after it (retryLater). */
const LOCK_TRY_SECONDS=3,LOCK_PAUSE_SECONDS=5;
/** The close gave up waiting. In words, because HR reads it: what happened, and what to do. */
export class AttendanceCloseWaitEnded extends Error{
 constructor(seconds:number,closed:number){
  super(`Other attendance was still being saved after ${Math.round(seconds/60)} minutes, so closing stopped. ${closed?`The ${closed} ${closed===1?'employee':'employees'} closed until then stay closed, and the others are open again.`:'Nobody was closed, and all dates are open again.'} You can close again from the same check.`);
  this.name='AttendanceCloseWaitEnded';
 }
}
type CloseStep=Employees|Record<string,never>;
const inputOf=(job:BulkJobRow)=>job.input as CloseInput,planOf=(job:BulkJobRow)=>job.plan as ClosePlan;
export const attendanceCloseJob=({waitSeconds}:{waitSeconds:number}):BulkJobHandler<CloseStep>=>({
 kind:ATTENDANCE_CLOSE_JOB,mode:'per-step',chunkBudgetMs:200,maxStepsPerChunk:4,
 phaseOf:kind=>kind==='mark'?'marking':kind==='store'?'storing':'waiting',quietNotice:watchedToTheEnd,describeFailure,
 isTransient:error=>error instanceof BulkJobWaiting||isTransientBulkJobError(error),
 async prepare(ctx,job):Promise<BulkJobPrepared|BulkJobRefused>{
  const {checkId,accept}=inputOf(job);
  try{return await withAttendanceTenant(ctx,async tx=>{
   await label(tx,ATTENDANCE_CLOSE_JOB,'prepare');
   const {plan}=await usableCloseCheckTx(tx,checkId);await assertMayCloseTx(tx,ctx,plan.companyIds);
   const {ready,open,already}=await closableEmployeesTx(tx,ctx,checkId,accept);
   const steps:{kind:string;payload:CloseStep}[]=!ready.length?[]:[...batches(ready,MARK_EMPLOYEES).map(ids=>({kind:'mark',payload:{employmentIds:ids}})),{kind:'barrier',payload:{}},{kind:'wait',payload:{}},...batches(ready,STORE_EMPLOYEES).map(ids=>({kind:'store',payload:{employmentIds:ids}}))];
   return {steps:steps.map((step,index)=>({...step,rowNum:index+1})),plan:{...plan,checkId,open,already} satisfies ClosePlan,counters:{employees:ready.length}};
  });}catch(error){return refusedOf(error);}
 },
 async beginChunkTx(tx,ctx,job){
  await tx.execute(sql`select set_config('lock_timeout',${`${LOCK_TRY_SECONDS}s`},true)`);
  await assertMayCloseTx(tx,ctx,planOf(job).companyIds);
  // An error here, and not in a step, ends the whole job. Two things can keep it waiting: a writer named by the barrier that does not end,
  // and a row it needs that somebody holds, which is tried again and again.
  const [barrier]=await tx.execute<{writers:string[];over:boolean}>(sql`select b.result->'writers' as writers,clock_timestamp()>(b.result->>'since')::timestamptz+make_interval(secs=>${waitSeconds}) as over from bulk_job_step b
   where b.job_id=${job.id}::uuid and b.kind='barrier' and b.state='applied' and exists(select 1 from bulk_job_step w where w.job_id=b.job_id and w.kind='wait' and w.state='pending')`);
  if(barrier?.over&&await stillWritingTx(tx,barrier.writers)||job.transient_retries*(LOCK_TRY_SECONDS+LOCK_PAUSE_SECONDS)>waitSeconds)throw new AttendanceCloseWaitEnded(waitSeconds,Number(job.counters?.closed??0));
 },
 async applyStepTx(tx,ctx,job,step):Promise<BulkJobStepOutcome>{
  const {checkId,companyIds,from,to}=planOf(job),employmentIds='employmentIds' in step.payload?(step.payload as Employees).employmentIds:[];
  // The marks are committed before the barrier is taken, and the barrier before it is waited for.
  if(step.kind==='mark')return {counters:{marked:await markClosingTx(tx,ctx,{checkId,jobId:job.id,employmentIds})},endChunk:true};
  if(step.kind==='barrier'){
   const writers=await attendanceWritersTx(tx),[clock]=await tx.execute<{now:string}>(sql`select clock_timestamp()::text as now`);
   return {result:{writers,since:clock.now},endChunk:true};
  }
  if(step.kind==='wait'){
   const [barrier]=await tx.execute<{writers:string[]|null}>(sql`select result->'writers' as writers from bulk_job_step where job_id=${job.id}::uuid and kind='barrier' and state='applied'`);
   if(!barrier?.writers)throw new Error('The close could not tell who was still changing attendance, so it stored nothing.');
   if(await stillWritingTx(tx,barrier.writers))throw new BulkJobWaiting('Waiting for attendance that is being saved.');
   return {result:{waitedFor:barrier.writers.length},endChunk:true};
  }
  // Without the wait nothing may be stored: a step that failed is recorded, and the steps after it still run.
  const [waited]=await tx.execute<{done:boolean}>(sql`select exists(select 1 from bulk_job_step where job_id=${job.id}::uuid and kind='wait' and state='applied') as done`);
  if(!waited?.done)throw new Error('The close could not wait for attendance that was being saved, so it stored nothing.');
  const mine=new Set(employmentIds),stored=await storeCloseTx(tx,ctx,{checkId,jobId:job.id,employmentIds,companyIds,from,to,accepted:inputOf(job).accept.filter(row=>mine.has(row.employmentId))});
  return {result:stored,counters:{closed:stored.closed.length,days:stored.days,changed:stored.changed.length}};
 },
 async finalize(ctx,job,unit){
  const {companyIds,from,to,checkId,open,already,finished}=planOf(job);
  if(finished)return {result:finished};
  const result=await withAttendanceTenant(ctx,async tx=>{
   await label(tx,ATTENDANCE_CLOSE_JOB,'finalize');await unit.fenceTx(tx);
   const steps=await tx.execute<{state:string;error:string|null;result:StoredClose|null}>(sql`select state,error,result from bulk_job_step where job_id=${job.id}::uuid and kind='store' order by seq`);
   const stored=steps.flatMap(step=>step.state==='applied'&&step.result?[step.result]:[]),closed=stored.flatMap(step=>step.closed),before=stored.reduce((sum,step)=>sum+step.already,0);
   const result:CloseAttendanceResult={checkId,employees:closed.length-before,already:already+before,days:stored.reduce((sum,step)=>sum+step.days,0),allowances:stored.reduce((sum,step)=>sum+step.allowances,0),allowancesLeft:stored.reduce((sum,step)=>sum+step.allowancesLeft,0),
    open,changed:stored.flatMap(step=>step.changed),failed:steps.filter(step=>step.state!=='applied').length};
   if(result.employees||result.allowances)
    await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'attendance-close',aggregateId:job.id,eventType:'attendance-close.closed',actor:actorOf(ctx),payload:{companyIds,from,to,employees:result.employees,days:result.days,allowances:result.allowances,open}});
   if(closed.length)await tx.execute(sql`delete from attendance_close_check where job_id=${checkId}::uuid and tenant_id=${ctx.tenantId}::uuid and employment_id=any(${uuidArrayParam(closed)})`);
   await unit.set(tx,{planMerge:{finished:result}});
   return result;
  });
  return {result};
 },
 /** Whatever ended the job, no date stays half closed: what it marked and did not store is given back. The owner connection does it, so
  * that it also happens when the person who closed has lost the access meanwhile. */
 async settle(_ctx,job,unit){
  for(;;){
   const given=await unit.ownerTx(async owner=>(await owner`update attendance_close set state=case when revision=0 then 'open' else 'unlocked' end
    where (tenant_id,employment_id,attendance_date) in (select tenant_id,employment_id,attendance_date from attendance_close where job_id=${job.id}::uuid and tenant_id=${job.tenant_id}::uuid and state='closing' order by 1,2,3 limit 5000)`).count);
   if(!given)return;
  }
 },
});
export const attendanceCloseJobHandler=attendanceCloseJob({waitSeconds:CLOSE_WAIT_SECONDS});
