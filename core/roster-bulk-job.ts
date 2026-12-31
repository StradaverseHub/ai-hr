/** Roster bulk operations as clients of the shared bulk-job kernel (core/bulk-job.ts, draft migration 5040): the web
 * side. Each door checks the same authority the synchronous path checked, then only enqueues; the protected import
 * worker writes (core/roster-bulk-worker.ts). No roster row changes in an HTTP request. */
import {withTenant,type SessionContext,type Tx} from '../db/client';
import {BULK_JOB_ALREADY_RUNNING,BulkJobError,bulkJobTx,bulkJobWaitingTx,bulkJobWorkerStatusTx,enqueueBulkJobTx,markBulkJobWatchedTx,type BulkJobRow} from './bulk-job';
import {assertRosterAdmin,assertRosterDatesWritable,captureRosterGenerateInput,rosterGenerationDates,rosterGenerationNominationTx,validateRosterCopyRange,NoEmploymentsSelectedError,type RosterGenerateInput} from './roster';
import {isAdmin} from '../lib/authz-model';
import {ROSTER_BULK_ALREADY_RUNNING,ROSTER_BULK_KIND,SCHEDULE_GROUP_BULK_KIND,type RosterBulkJobView,type RosterBulkOp} from '../lib/roster-bulk-job';
import {rosterImportChanges,type RosterImportResult} from './roster-import';
import {confirmRosterReplacements,rosterBrushDays,rosterCellDays,rosterBrushChange,type ConfirmedReplacements,type RosterDaysInput} from './roster-replacement-holidays';
import type {RosterReplacementResult} from '../lib/roster-replacement';
import {rosterAssignment} from '../db/schema';
import {and,gte,lte} from 'drizzle-orm';
import {rosterUuidSet} from './roster-write-batches';

export class RosterBulkJobError extends Error{constructor(message:string,readonly status=400){super(message);this.name='RosterBulkJobError';}}
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** What the worker reads back (bulk_job.input). The upload's file is the job's source content, not input.
 * The top-level keys and their JSON types are the kind's declared input_shape (migration 5040), which the database
 * checks at admission. A shape has no null, so a key that would be null is left out and read back as null: a grid
 * brush with no company chosen, and a Schedule Group batch that takes the employees out of every group.
 * `replacements` (274894d1): the replacement public holidays HR confirmed with the change, settled after the last roster row. */
type WithReplacements={replacements?:ConfirmedReplacements};
export type RosterBulkInput=
 |{op:'generate';companyId:string;generate:RosterGenerateInput&WithReplacements}
 |{op:'copy';companyId:string;copy:{employmentIds:string[];sourceFrom:string;sourceTo:string;targetFrom:string}&WithReplacements}
 |{op:'assign';companyId?:string;assign:{employmentIds:string[];shiftDates:string[];brush:string}&WithReplacements}
 |{op:'import';companyId:string;import:{month:string;fileName:string}&WithReplacements};
/** The answer to the question about replacement public holidays: the digest HR confirmed. Without it a change that moves one is refused
 * with the question (RosterReplacementConfirmationNeeded) and nothing is queued; `ask` only asks. */
export type ReplacementAnswer={confirmed?:string|null;ask?:boolean};
export type ScheduleGroupBulkInput={employmentIds:string[];attendanceRuleId?:string;returnQuery:string};

/** The outcomes the synchronous paths returned, kept on the finished job (bulk_job.result). */
export type RosterBulkResult=({replacements?:RosterReplacementResult})&(
 |{op:'generate';employments:number;workingDates:number;restDates:number;workingRows:number;restRows:number}
 |{op:'copy';copied:number;sourceRows:number}
 |{op:'assign';assigned:number}
 |{op:'import';result:RosterImportResult});
export type ScheduleGroupBulkResult={requested:number;changed:number;unchanged:number};

const kernelError=(error:unknown)=>{
 if(error instanceof BulkJobError)return new RosterBulkJobError(error.message===BULK_JOB_ALREADY_RUNNING?ROSTER_BULK_ALREADY_RUNNING:error.message==='Job unavailable.'?'This roster job is unavailable.':error.message,error.status);
 return error;
};
async function admit(ctx:SessionContext,kind:string,input:unknown,companyIds:readonly string[],source?:{name:string;content:Buffer},operationKey?:string){
 try{
  return await withTenant(ctx,async tx=>{
   const {row}=await enqueueBulkJobTx(tx,ctx,{kind,operationKey,companyIds,input,...(source?{source}:{})});
   return viewTx(tx,row);
  });
 }catch(error){throw kernelError(error);}
}

/** The job's own part of its input, with the replacement public holidays that were confirmed. */
async function withConfirmed<T extends object>(ctx:SessionContext,own:T,days:RosterDaysInput,answer:ReplacementAnswer={}):Promise<T&WithReplacements>{
 const {confirmed:replacements}=await confirmRosterReplacements(ctx,days,answer);
 return replacements?{...own,replacements}:own;
}

/** Generate a roster window from a shift's weekly pattern. Before anything is queued, the same administrator
 * check, input capture and read-only nomination as generateRosterFromTemplate (template, nominated employments,
 * the reviewed department and team), so those refusals still answer the click; the targets were admitted by the
 * caller (app/roster/command-targets.ts). Every row's guards run in the worker, which nominates again. */
export async function enqueueRosterGenerateJob(ctx:SessionContext,p:{companyId:string;input:RosterGenerateInput;operationKey?:string;replacement?:ReplacementAnswer}){
 assertRosterAdmin(ctx);
 const input=captureRosterGenerateInput(p.input);
 const {tpl,employmentIds}=await withTenant(ctx,tx=>rosterGenerationNominationTx(tx,ctx,input));
 const {workingDates,restDates}=rosterGenerationDates(tpl,input),working=new Set(workingDates),all=new Set([...workingDates,...restDates]),shift={kind:'shift',shiftId:input.shiftId} as const,rest={kind:'rest'} as const;
 const days:RosterDaysInput={employmentIds:[...new Set(employmentIds)],span:new Map(employmentIds.map(id=>[id,[input.from,input.to] as const])),changes:{shiftIds:[input.shiftId],on:(_id,date)=>all.has(date)?working.has(date)?shift:rest:undefined}};
 return admit(ctx,ROSTER_BULK_KIND,{op:'generate',companyId:p.companyId,generate:await withConfirmed(ctx,input,days,p.replacement)} satisfies RosterBulkInput,uuid.test(p.companyId)?[p.companyId]:[],undefined,p.operationKey);
}
/** Copy a roster window forward onto the admitted employments (rosterFormCopyTargets). */
export async function enqueueRosterCopyJob(ctx:SessionContext,p:{companyId:string;employmentIds:string[];sourceFrom:string;sourceTo:string;targetFrom:string;operationKey?:string;replacement?:ReplacementAnswer}){
 assertRosterAdmin(ctx);
 const {offsetDays}=validateRosterCopyRange(p);
 const copy={employmentIds:[...new Set(p.employmentIds.filter(Boolean))],sourceFrom:p.sourceFrom,sourceTo:p.sourceTo,targetFrom:p.targetFrom};
 // The rows the copy would write: those of the source window, `offsetDays` later.
 const conditions=[gte(rosterAssignment.shiftDate,copy.sourceFrom),lte(rosterAssignment.shiftDate,copy.sourceTo),...(copy.employmentIds.length?[rosterUuidSet(rosterAssignment.employmentId,copy.employmentIds)]:[])];
 const rows=await withTenant(ctx,tx=>tx.select({employmentId:rosterAssignment.employmentId,date:rosterAssignment.shiftDate,shiftId:rosterAssignment.shiftId,isRestDay:rosterAssignment.isRestDay}).from(rosterAssignment).where(and(...conditions)));
 const later=(date:string)=>new Date(Date.parse(`${date}T00:00:00Z`)+offsetDays*86_400_000).toISOString().slice(0,10);
 const days=rosterCellDays(rows.flatMap(row=>row.isRestDay||row.shiftId?[{employmentId:row.employmentId,date:later(row.date),change:row.isRestDay?{kind:'rest'} as const:{kind:'shift',shiftId:row.shiftId!} as const}]:[]));
 return admit(ctx,ROSTER_BULK_KIND,{op:'copy',companyId:p.companyId,copy:await withConfirmed(ctx,copy,days,p.replacement)} satisfies RosterBulkInput,uuid.test(p.companyId)?[p.companyId]:[],undefined,p.operationKey);
}
/** The roster grid's bulk bar: one brush over the ticked employees and the window's dates. Both rights are checked
 * here as bulkAssignAction checked them (administrator, then the dates); the worker re-checks per row. */
export async function enqueueRosterAssignJob(ctx:SessionContext,p:{companyId?:string|null;employmentIds:string[];shiftDates:string[];brush:string;operationKey?:string;replacement?:ReplacementAnswer}){
 assertRosterAdmin(ctx);
 assertRosterDatesWritable(ctx,p.shiftDates);
 const assign=await withConfirmed(ctx,{employmentIds:p.employmentIds.slice(),shiftDates:p.shiftDates.slice(),brush:p.brush},rosterBrushDays(p),p.replacement);
 const companyId=p.companyId&&uuid.test(p.companyId)?p.companyId:null;
 const view=await admit(ctx,ROSTER_BULK_KIND,{op:'assign',...(companyId?{companyId}:{}),assign} satisfies RosterBulkInput,companyId?[companyId]:[],undefined,p.operationKey);
 // The creator is on the grid now; its polls keep this current (a short watched brush sends no bell notice).
 await withTenant(ctx,tx=>markBulkJobWatchedTx(tx,view.id)).catch(()=>undefined);
 return view;
}
/** Upload Shift Roster: the month grid is the job's source; the worker re-derives everything from it. */
export async function enqueueRosterImportJob(ctx:SessionContext,p:{csvText:string;month:string;companyId:string;fileName?:string;operationKey?:string;replacement?:ReplacementAnswer}){
 assertRosterAdmin(ctx);
 if(!uuid.test(p.companyId))throw new RosterBulkJobError('Choose a company before uploading.');
 const content=Buffer.from(p.csvText,'utf8');
 const changes=await rosterImportChanges(ctx,{csvText:p.csvText,month:p.month,companyId:p.companyId,fileName:p.fileName});
 const days=rosterCellDays(changes.map(cell=>({employmentId:cell.employmentId,date:cell.date,change:rosterBrushChange(cell.brush)})));
 return admit(ctx,ROSTER_BULK_KIND,{op:'import',companyId:p.companyId,import:await withConfirmed(ctx,{month:p.month,fileName:p.fileName??''},days,p.replacement)} satisfies RosterBulkInput,[p.companyId],
  {name:(p.fileName||'roster.csv').slice(0,255),content},p.operationKey);
}
/** Put many employments in a Schedule Group (or take them out). Same refusal as setEmploymentScheduleGroupBulk for
 * an empty selection; the per-employment writer and its reverse check run in the worker. */
export function enqueueScheduleGroupBulkJob(ctx:SessionContext,p:{employmentIds:readonly string[];attendanceRuleId:string|null;returnQuery:string;operationKey?:string}){
 if(!isAdmin(ctx))throw new RosterBulkJobError('Forbidden',403);
 const ids=[...new Set(p.employmentIds.map(v=>v.trim()).filter(Boolean))].sort();
 if(ids.length===0)throw new NoEmploymentsSelectedError();
 const input:ScheduleGroupBulkInput={employmentIds:ids,...(p.attendanceRuleId===null?{}:{attendanceRuleId:p.attendanceRuleId}),returnQuery:p.returnQuery.slice(0,4000)};
 return admit(ctx,SCHEDULE_GROUP_BULK_KIND,input,[],undefined,p.operationKey);
}

const SCHEDULE_BULK_PAGE='/admin/attendance/schedule-assignment/bulk';
/** Where the synchronous action redirected for this outcome; the screen navigates there once the job has ended. */
function outcomeHref(row:BulkJobRow):string|null{
 if(!['completed','failed','cancelled'].includes(row.state))return null;
 const error=row.state==='completed'?null:(row.error??'');
 if(row.kind===SCHEDULE_GROUP_BULK_KIND){
  const input=row.plan as {returnQuery?:string}|null;
  const params=new URLSearchParams(input?.returnQuery??'');
  const result=row.result as ScheduleGroupBulkResult|null;
  if(error!==null||!result)params.set('error',error||'');
  else{params.set('bulkChanged',String(result.changed));params.set('bulkUnchanged',String(result.unchanged));}
  return `${SCHEDULE_BULK_PAGE}?${params}`;
 }
 const plan=row.plan as {op?:RosterBulkOp;companyId?:string|null;month?:string}|null;
 if(!plan?.op||plan.op==='assign'||plan.op==='import')return null;
 const q=new URLSearchParams();if(plan.companyId)q.set('companyId',plan.companyId);
 const result=row.result as RosterBulkResult|null;
 if(error!==null||!result){q.set('error',error||'');return `/roster?${q}`;}
 if(plan.month)q.set('month',plan.month);
 // 274894d1 — what became of the replacement public holidays is read again from this job (its creator only).
 if(result.replacements)q.set('replacementJob',row.id);
 if(result.op==='generate')q.set('generated',`${result.employments}.${result.workingRows}.${result.restRows}`);
 else if(result.op==='copy')q.set('copied',String(result.copied));
 return `/roster?${q}`;
}
export function rosterBulkJobView(row:BulkJobRow,worker:'running'|'unavailable'='running',waiting=false):RosterBulkJobView{
 const plan=row.plan as {op?:RosterBulkOp}|null;const input=row.input as RosterBulkInput|null;
 const op=row.kind===SCHEDULE_GROUP_BULK_KIND?'schedule-group':(plan?.op??input?.op??'assign');
 const result=row.result as RosterBulkResult|null;
 return{id:row.id,kind:row.kind,op,state:row.state,stepsDone:row.steps_done,stepsTotal:row.steps_total,
  worker:row.state==='queued'?worker:'running',updatedAt:new Date(row.updated_at).toISOString(),error:row.state==='completed'?null:row.error,
  waiting:row.state==='queued'&&waiting,
  href:outcomeHref(row),importResult:row.state==='completed'&&result?.op==='import'?result.result:null,
  replacements:row.state==='completed'?result?.replacements??null:null};
}
async function viewTx(tx:Tx,row:BulkJobRow){
 if(row.state!=='queued')return rosterBulkJobView(row);
 return rosterBulkJobView(row,await bulkJobWorkerStatusTx(tx,row.kind),await bulkJobWaitingTx(tx,row.id));
}
/** The creator's view of one of their roster or Schedule Group bulk jobs (row security hides anyone else's).
 * `watch`: the progress screen is polling, which lets a short watched job skip its bell notice. */
export async function readRosterBulkJob(ctx:SessionContext,id:string,kind:typeof ROSTER_BULK_KIND|typeof SCHEDULE_GROUP_BULK_KIND=ROSTER_BULK_KIND,options:{watch?:boolean}={}){
 try{return await withTenant(ctx,async tx=>{
  const row=await bulkJobTx(tx,id,{kind});
  if(options.watch&&!['completed','failed','cancelled'].includes(row.state))await markBulkJobWatchedTx(tx,row.id);
  return viewTx(tx,row);
 });}catch(error){throw kernelError(error);}
}
