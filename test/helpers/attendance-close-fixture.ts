/** Board 77cc26d7, step 2 — the shared fictional setup of the Close Attendance tests: the real check and the real close, run to their end
 * by the real worker on its own connection, and the sessions of the people who may or may not close. */
import {randomUUID} from 'node:crypto';
import {eq,sql} from 'drizzle-orm';
import {expect} from 'vitest';
import type {SessionContext} from '../../db/client';
import * as s from '../../db/schema';
import {BULK_JOB_HANDLERS} from '../../core/bulk-job-handlers';
import {runBulkJobTick} from '../../core/bulk-job-worker';
import {ATTENDANCE_CLOSE_JOB,type AcceptedClock,type CloseAttendanceResult} from '../../lib/attendance-close';
import {attendanceCloseJob} from '../../packs/attendance/close-job';
import {readAttendanceCloseCheck,startAttendanceClose,startAttendanceCloseCheck,type CloseCheckRow} from '../../packs/attendance/service';
import {owner,workerOwner} from '../harness';

type Scope={b:{tenantId:string};ctx:SessionContext};
/** The counts of a status line for dates on which nothing waits and no leave changed. */
export const NOTHING_WAITS={waiting:0,overtimeRequests:0,otherRequests:0,offline:0,missingClock:0,leaveChanged:0};
export type CloseRole='hr_admin'|'super_admin'|'payroll_partner'|'manager'|'employee';
/** A signed-in person whose role was given for these companies (null: for the whole customer). */
export async function personWith(f:Scope,role:CloseRole,companyIds:readonly (string|null)[]=[null],personId:string|null=null):Promise<SessionContext>{
 const [user]=await owner.db.insert(s.appUser).values({tenantId:f.b.tenantId,workosUserId:`user_${randomUUID()}`,personId}).returning({id:s.appUser.id}),grants=companyIds.map(companyId=>({role,companyId}));
 await owner.db.insert(s.roleAssignment).values(grants.map(grant=>({tenantId:f.b.tenantId,appUserId:user.id,...grant})) as never);
 return {tenantId:f.b.tenantId,userId:user.id,...(personId?{personId}:{}),grants,roles:[role],entitlements:f.ctx.entitlements} as unknown as SessionContext;
}

export type JobEnd={state:string;error:string|null;/** The codes of a refusal or a stop, which the screen translates. */codes:string[];result:unknown;counters:Record<string,number>;steps:number};
/** The worker's own handlers, but the close gives up waiting after this many seconds. */
export const closeWaiting=(waitSeconds:number)=>BULK_JOB_HANDLERS.map(handler=>handler.kind===ATTENDANCE_CLOSE_JOB?attendanceCloseJob({waitSeconds}) as unknown as typeof handler:handler);
/** The worker's own handlers. Each step of a close also says which advisory locks, and which locks on a whole table that keep a writer out, its
 * transaction holds at its end. */
export function closeWatchingLocks():{handlers:typeof BULK_JOB_HANDLERS;steps:{step:string;locks:string[]}[]}{
 const steps:{step:string;locks:string[]}[]=[];
 return {steps,handlers:BULK_JOB_HANDLERS.map(handler=>{
  const apply=handler.applyStepTx;if(handler.kind!==ATTENDANCE_CLOSE_JOB||!apply)return handler;
  return {...handler,applyStepTx:async(...p:Parameters<typeof apply>)=>{
   const outcome=await apply(...p),held=await p[0].execute<{lock:string}>(sql`select locktype||' '||mode||coalesce(' '||relation::regclass::text,'') as lock from pg_locks where pid=pg_backend_pid() and granted
    and (locktype='advisory' or locktype='relation' and mode in ('ShareLock','ShareRowExclusiveLock','ExclusiveLock','AccessExclusiveLock')) order by 1`);
   steps.push({step:p[3].kind,locks:Array.from(held,row=>row.lock)});return outcome;
  }} as unknown as typeof handler;
 })};
}
export const tickOnce=(handlers=BULK_JOB_HANDLERS)=>runBulkJobTick(workerOwner(),{handlers});
/** Runs the worker until the job ends. `each`: after every tick. */
export async function jobToEnd(id:string,each?:(tick:number)=>Promise<void>|void,handlers=BULK_JOB_HANDLERS):Promise<JobEnd>{
 for(let tick=0;tick<20_000;tick++){
  const [row]=await owner.client<{state:string;error:string|null;errors:{ref:string}[]|null;result:unknown;counters:Record<string,number>;steps_total:number}[]>`select state,error,errors,result,counters,steps_total from bulk_job where id=${id}::uuid`;
  if(['completed','failed','cancelled'].includes(row.state))return {state:row.state,error:row.error,codes:(row.errors??[]).map(one=>one.ref),result:row.result,counters:row.counters,steps:Number(row.steps_total)};
  if(!await tickOnce(handlers))await new Promise(resolve=>setTimeout(resolve,15));
  await each?.(tick);
 }
 throw Error('The job did not finish');
}
export type Selection={companyIds:readonly string[];employmentIds?:readonly string[];from:string;to:string};
/** The check, run to its end, and everything it found. */
export async function checkClose(ctx:SessionContext,p:Selection):Promise<{checkId:string;rows:CloseCheckRow[];counters:Record<string,number>}>{
 const {jobId}=await startAttendanceCloseCheck(ctx,p),end=await jobToEnd(jobId);expect(end,end.error??'the check finished').toMatchObject({state:'completed',result:{checkId:jobId}});
 const read=await readAttendanceCloseCheck(ctx,{checkId:jobId,limit:200});expect(read.next).toBeNull();
 return {checkId:jobId,rows:read.rows,counters:end.counters};
}
/** The close of one check, run to its end. No date may be left half closed. */
export async function closeCheck(ctx:SessionContext,checkId:string,accept:readonly AcceptedClock[]=[],handlers=BULK_JOB_HANDLERS):Promise<CloseAttendanceResult>{
 const {jobId}=await startAttendanceClose(ctx,{checkId,accept}),end=await jobToEnd(jobId,undefined,handlers);expect(end,end.error??'the close finished').toMatchObject({state:'completed'});
 expect(await statesOf(ctx.tenantId)).not.toHaveProperty('closing');
 return end.result as CloseAttendanceResult;
}
/** Check and close in one go. */
export async function closeNow(ctx:SessionContext,p:Selection&{accept?:readonly AcceptedClock[]}):Promise<CloseAttendanceResult>{return closeCheck(ctx,(await checkClose(ctx,p)).checkId,p.accept);}

/** How many dates are in each state. */
export async function statesOf(tenantId:string):Promise<Record<string,number>>{
 return Object.fromEntries((await owner.client<{state:string;n:number}[]>`select state,count(*)::int as n from attendance_close where tenant_id=${tenantId}::uuid group by state`).map(row=>[row.state,row.n]));
}
/** Everything a close stored, as the database holds it, to prove that nothing moved. */
export async function storedRows(tenantId:string):Promise<Record<string,unknown[]>>{
 const out:Record<string,unknown[]>={};
 for(const table of ['attendance_close','attendance_close_result','attendance_close_line','attendance_close_allowance','attendance_close_event'])
  out[table]=(await owner.client.unsafe<{value:unknown}[]>(`select to_jsonb(t) as value from ${table} t where tenant_id='${tenantId}'::uuid order by to_jsonb(t)::text`)).map(row=>row.value);
 return out;
}
/** Locks dates without working out a result, as a close would leave them: for a test that asks only whether a write is refused. Works for
 * today and later too, which the real close refuses. */
export async function lockDates(f:Scope,employmentId:string,dates:readonly string[]):Promise<void>{
 const [{companyId}]=await owner.db.select({companyId:s.employment.companyId}).from(s.employment).where(eq(s.employment.id,employmentId));
 await owner.client.begin(async tx=>{
  await tx`set local session_replication_role = replica`;
  for(const date of dates)await tx`insert into attendance_close(tenant_id,employment_id,attendance_date,company_id,state,revision,job_id,closed_by,closed_at)
   values(${f.b.tenantId}::uuid,${employmentId}::uuid,${date}::date,${companyId}::uuid,'closed',1,${randomUUID()}::uuid,${f.ctx.userId!}::uuid,now())
   on conflict(tenant_id,employment_id,attendance_date) do update set state='closed',unlocked_by=null,unlocked_at=null,unlock_reason=null`;
 });
}
/** The opposite: the dates can be changed again. */
export const openDates=(employmentId:string)=>owner.client.begin(async tx=>{
 await tx`set local session_replication_role = replica`;
 await tx`update attendance_close set state='unlocked',unlocked_by=closed_by,unlocked_at=now(),unlock_reason='Fictional reason' where employment_id=${employmentId}::uuid and state='closed'`;
});
