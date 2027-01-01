/** Staged employee import as a client of the shared bulk-job kernel (core/bulk-job-worker.ts; migrations 5010, 5011,
 * 5012, 5013). Steps are applied in short chunk transactions under the initiating user's authority and stay invisible.
 * Activation is a constant-time release of the attempt; the markers are then settled in bounded owner batches, so
 * this kind declares an owner finalize (finalizeOwner here, bulk_job_kind.finalize_owner in 5013). A failure before
 * release discards the staged rows in bounded batches (ADR-0157 void trail). Every write to the job itself goes
 * through unit.set (sealed); owner work runs in unit.ownerTx, attributed to the job. */
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext,type Tx} from '../db/client';
import {appendEvent,actorOf} from '../db/events';
import {publicErrorMessage} from '@/lib/public-error';
import {isTransientBulkJobError,type BulkJobStepOutcome,type BulkJobDiscardUnit,type BulkJobHandler,type BulkJobStep,type BulkJobUnit} from './bulk-job-worker';
import type {BulkJobRow} from './bulk-job';
import {parseEmployeeImportUpload} from './employee-import-upload';
import {applyEmployeeImportStepTx,assertEmployeeImportAuthorityTx,prepareEmployeeImportJobPlan,recordEmployeeImportAttemptTx,recordImportRun,type EmployeeImportJobPlan,type EmployeeImportPlanStep} from './import';
import {ImportHistoryError,recordImportEventTx,recordImportFailure} from './import-history';
import {lockAccessConfigurationWriteTx} from './access-configuration-lock';
import {lockLeaveDependencyConfigurationTx} from './leave-dependency-lock';
import {syncChildReliefFromFamily} from './dependents';
import {claimEmployeeImportEvaluationTx,completeEmployeeImportEvaluationTx} from './personnel-import-evaluation';
import {EMPLOYEE_IMPORT_KIND,type EmployeeImportJobInput} from './employee-import-job';
import {queueJoinerNotice} from '../packs/performance/onehr/admin-joiner-notice';
import {applyEmployeeHireGroupTx,isEmployeeImportSetShape,SetPathDeclined,type EmployeeHireStep} from './employee-import-set';
import type {AllocationImportPreview} from '../lib/cost-allocation-import';
import type {EmployeeImportResultSummary} from '../lib/employee-import-job';
import type {RowResult} from '../lib/import-schema';
import type {BulkJobRowError} from '../lib/bulk-job';
import {EMPLOYEE_IMPORT_SAVE_REPORT_LIMIT,cancelledFileMessage,cancelledRowMessage,ownerRefusalColumn,type EmployeeImportSaveReportRow} from '../lib/employee-import-report';

/** Per-row step work per chunk before it commits. One per-row hire costs 60–150 ms (more on a loaded host; about 100
 * statements), so a chunk of per-row steps holds the tenant writer locks for one or two rows; the 8,000-row rehearsal
 * at 200 ms peaked at 1.42 s under host load. A set-based group (below) is one chunk of its own. */
export const EMPLOYEE_IMPORT_CHUNK_BUDGET_MS=Number(process.env.EMPLOYEE_IMPORT_CHUNK_BUDGET_MS??100);
/** ADR 0181 J2, imports. Rows per set-based group, at most (1: every row takes the per-row path). */
export const employeeImportGroupMax=()=>Math.max(1,Math.floor(Number(process.env.EMPLOYEE_IMPORT_GROUP_MAX??64))||1);
/** The chunk length a group aims for, at least, and never more than the ceiling: a chunk holds the tenant's exclusive
 * Access lock (SCALE rule 1 keeps every exclusive hold under about 1 s). */
const groupTargetMs=()=>Math.max(1,Number(process.env.EMPLOYEE_IMPORT_CHUNK_TARGET_MS??300)||300);
const groupCeilingMs=()=>Math.max(1,Number(process.env.EMPLOYEE_IMPORT_CHUNK_CEILING_MS??500)||500);
/** One group has a fixed cost whatever its size (the group's tenant-level locks, checks and set statements); a chunk
 * may last this many times that fixed cost, so it is spread over the group (same rule as the reprocess job). */
const groupFixedMultiple=()=>Math.max(1,Number(process.env.EMPLOYEE_IMPORT_CHUNK_FIXED_MULTIPLE??2)||2);
const FIRST_GROUP=8;
/** The next group size from the last two groups of different sizes (a straight line: fixed cost F, cost per row m):
 * the chunk fills max(target, multiple x F), at most the ceiling; until then, or when the line does not rise, the size
 * doubles while the last group's own rate keeps it under the ceiling. Always 2..EMPLOYEE_IMPORT_GROUP_MAX, and at most
 * double the last group. */
export function nextEmployeeImportGroupSize(seen:readonly {rows:number;wallMs:number}[],last:number){
 const max=employeeImportGroupMax(),doubled=Math.max(2,Math.min(max,last*2));
 // Without a line, growth stops where the last group's own rate would cross the ceiling (its cost is at least
 // proportional to its rows, the fixed cost being >= 0).
 const point=seen.at(-1);
 const grow=Math.max(2,Math.min(doubled,point&&point.wallMs>0?Math.floor(point.rows*groupCeilingMs()/point.wallMs):Infinity));
 const [a,b]=seen.slice(-2);
 if(!a||!b||a.rows===b.rows)return grow;
 const perRow=(b.wallMs-a.wallMs)/(b.rows-a.rows);
 if(!(perRow>0))return grow;
 const grow2=doubled;
 const fixed=Math.max(0,b.wallMs-b.rows*perRow);
 const target=Math.min(groupCeilingMs(),Math.max(groupTargetMs(),groupFixedMultiple()*fixed));
 return Math.max(2,Math.min(grow2,Math.floor((target-fixed)/perRow)));
}
/** Per job and process: the next group size and the passes it was estimated from; the steps that take the per-row
 * path (their group was declined); and this chunk's state (when it started, how many steps it applied, and the steps
 * its group already wrote, whose kernel steps only record themselves; the last one ends the chunk). */
type ChunkState={startedAt:number;cpu:NodeJS.CpuUsage;applied:number;done:Map<number,StepResult>;last:number|null};
type GroupState={size:number;seen:{rows:number;wallMs:number}[];single:Set<number>;chunk:ChunkState};
const freshChunk=():ChunkState=>({startedAt:performance.now(),cpu:process.cpuUsage(),applied:0,done:new Map(),last:null});
const groupStateOf=new Map<string,GroupState>();
const groupState=(jobId:string)=>{let s=groupStateOf.get(jobId);if(!s){s={size:FIRST_GROUP,seen:[],single:new Set(),chunk:freshChunk()};groupStateOf.set(jobId,s);}return s;};
const roundMs=(value:number)=>Math.max(0,Math.round(value));
/** One line per chunk on the worker's stdout, beside the web's request timing (lib/request-timing.ts, same prefix and
 * privacy rule: closed labels and numbers only, never a tenant, person, company or value). */
function logChunk(mode:'group'|'single'|'declined',rows:number,wallMs:number,cpuMs:number,reason?:string){
 if(process.env.AIHR_TIMING==='off')return;
 console.info('[aihr-timing] '+JSON.stringify({t:'bulk-chunk',kind:EMPLOYEE_IMPORT_KIND,mode,rows,wallMs:roundMs(wallMs),calcMs:roundMs(cpuMs),dbMs:roundMs(wallMs-cpuMs),...(reason?{reason}:{})}));
}
const cpuMsSince=(start:NodeJS.CpuUsage)=>{const c=process.cpuUsage(start);return(c.user+c.system)/1000;};
/** Target wall time of one settle or discard batch, and its bounds in rows per table. */
const BATCH_TARGET_MS=Number(process.env.EMPLOYEE_IMPORT_BATCH_TARGET_MS??200);
const BATCH_MIN=10,BATCH_MAX=1000;
export type EmployeeImportStoredPlan={allocationPreview?:AllocationImportPreview;rejected?:RowResult[];skipped?:number;companyId:string;
 replay?:{imported:number;skipped:number;dependents:number;qualification:number;emergency:number};released?:boolean;settled?:boolean;
 counts?:{imported:number;dependents:number;qualification:number;emergency:number};
 /** Item 1859cce0 — the rows refused while saving (outcome 'stopped'), kept until Import History records them. Rows
  *  with no problem are not listed: every other valid row of a failed import is a cancelled row. */
 saveReport?:EmployeeImportSaveReportRow[]};
/** `refused`: the step's owner refused it while saving (item 1859cce0); its savepoint rolled back and nothing of it
 *  is staged. `skipped`: the step belonged to a refused row and was not attempted. */
type StepResult={employmentId?:string;personId?:string;family?:number;register?:'qualification'|'emergency';subordinate?:string;manager?:string;target?:{employmentId:string;personId:string}|null;
 refused?:{message:string;column?:string};skipped?:'refused-row'};
const isTransient=(error:unknown)=>isTransientBulkJobError(error);
export {isTransient as isTransientEmployeeImportError};

class ActivationConflict extends Error{constructor(readonly rows:BulkJobRowError[]){super('Employee data changed before the import could be finished.');}}
/** Item 1859cce0 — every step ran and at least one was refused while saving: the whole file is discarded. */
class SaveRefused extends Error{constructor(readonly rows:number[]){super(`Row ${rows.join(', ')} could not be saved.`);}}
/** Board d3ba1e9f — a recorded Excel row, or the data row + 1 when the step predates it. */
const excelOrNext=(rowNum:number,excel:string|null|undefined)=>{const n=Number(excel);return Number.isSafeInteger(n)&&n>0?n:rowNum+1;};
const inputOf=(job:BulkJobRow)=>job.input as EmployeeImportJobInput;
const planOf=(job:BulkJobRow)=>(job.plan??{companyId:inputOf(job)?.upload.companyId}) as EmployeeImportStoredPlan;
/** The validated plan travels from prepare to the commit transaction of the same tick (never persisted twice). */
const prepared=new Map<string,EmployeeImportJobPlan&{parsed:ReturnType<typeof parseEmployeeImportUpload>}>();

/** Rebuilds the map of already applied rows from their committed step results (survives a worker restart). */
/** `refusedByIndex`: employee index -> the refused row as Excel numbers it (board d3ba1e9f; data row + 1 for plans
 *  recorded before rows carried it), used only to name that row. */
type StepEnv={employmentByIndex:Map<number,string>;registerSubjects:Map<string,{employmentId:string;personId:string}>;refusedByIndex:Map<number,number>;refusedCodes:Set<string>};
const stepExcelRow=(p:Extract<EmployeeImportPlanStep,{kind:'employee'}>)=>{const excel=p.row?.result?.excelRow;return typeof excel==='number'&&excel>0?excel:p.rowNum+1;};
async function stepEnv(tx:Tx,job:BulkJobRow,cache:Map<string,unknown>){
 let env=cache.get('env') as StepEnv|undefined;
 if(env)return env;
 env={employmentByIndex:new Map(),registerSubjects:new Map(),refusedByIndex:new Map(),refusedCodes:new Set()};
 const rows=await tx.execute<{payload:EmployeeImportPlanStep;result:StepResult}>(sql`select payload,result from bulk_job_step where job_id=${job.id}::uuid and kind='employee' and state='applied'`);
 for(const r of rows){
  if(r.payload.kind==='employee'&&r.result?.refused){env.refusedByIndex.set(r.payload.index,stepExcelRow(r.payload));if(r.payload.row.hire.employeeCode)env.refusedCodes.add(r.payload.row.hire.employeeCode);continue;}
  if(r.payload.kind!=='employee'||!r.result?.employmentId)continue;env.employmentByIndex.set(r.payload.index,r.result.employmentId);const code=r.payload.row.hire.employeeCode;if(code&&r.result.personId)env.registerSubjects.set(code,{employmentId:r.result.employmentId,personId:r.result.personId});}
 cache.set('env',env);return env;
}
async function setImportAttemptTx(tx:Tx,attemptId:string){await tx.execute(sql`select set_config('app.import_attempt',${attemptId},true)`);}
/** Adaptive batch size so one settle or discard statement stays near BATCH_TARGET_MS of tenant-lock time. */
const batchSizes=new Map<string,number>();
async function ownerBatch(job:BulkJobRow,unit:Pick<BulkJobDiscardUnit,'metric'>,name:string,run:(limit:number)=>Promise<number>){
 const limit=batchSizes.get(job.id)??100;const started=performance.now();
 const remaining=await run(limit);
 const ms=performance.now()-started;unit.metric(`${name}TxMs`,ms);
 batchSizes.set(job.id,Math.max(BATCH_MIN,Math.min(BATCH_MAX,Math.round(limit*Math.min(2,Math.max(0.25,BATCH_TARGET_MS/Math.max(ms,1)))))));
 return remaining;
}

export const employeeImportJobHandler:BulkJobHandler<EmployeeImportPlanStep>={
 kind:EMPLOYEE_IMPORT_KIND,
 mode:'atomic',
 // Chunks end by `endChunk`: after a set-based group, or once per-row steps reach EMPLOYEE_IMPORT_CHUNK_BUDGET_MS
 // (applyStepTx below). The kernel budget is only a backstop below the 60 s lease.
 chunkBudgetMs:30_000,
 // The pending steps a chunk reads: a group never extends past them (applyStepTx reads the same list).
 get maxStepsPerChunk(){return Math.max(16,employeeImportGroupMax());},
 phaseOf:kind=>kind==='employee'?'employees':kind==='superior'?'superiors':'registers',
 isTransient,
 finalizeOwner:true,
 stepRef:step=>(step.payload as {email?:string}).email??'',
 /** Validate once with no tenant locks; a whole-file problem refuses the import before anything is written. */
 async prepare(ctx,job){
  const {upload:input}=inputOf(job);
  const parsed=parseEmployeeImportUpload(input);
  const plan=await prepareEmployeeImportJobPlan(ctx,{companyId:input.companyId,records:parsed.records,dependentRecords:parsed.dependentRecords,registerRecords:parsed.registerRecords,allocationRecords:parsed.allocationRecords,allocationToken:input.allocationToken,sourceRows:input.sourceRows});
  prepared.set(job.id,{...plan,parsed});
  const counters={total:plan.total,valid:plan.valid,invalid:plan.invalid};
  const stored:EmployeeImportStoredPlan={companyId:input.companyId,allocationPreview:plan.allocationPreview,rejected:plan.rejected,skipped:plan.total-plan.valid};
  if(plan.fileErrors.length)return{refused:plan.fileErrors.join(' '),counters,companyIds:plan.companyIds,plan:stored};
  return{steps:plan.steps.map(step=>({kind:step.kind,rowNum:step.rowNum,payload:step})),counters,companyIds:plan.companyIds,plan:stored};
 },
 /** The attempt (Import History), the authority check and an evaluation claim commit with the runnable steps. */
 async commitPrepareTx(tx,ctx,job,outcome){
  const plan=prepared.get(job.id);prepared.delete(job.id);
  if(!plan)throw new Error('Employee import plan unavailable; it will be prepared again.');
  const {upload,evaluationBinding}=inputOf(job);
  await assertEmployeeImportAuthorityTx(tx,ctx,upload.companyId,plan.companyIds);
  const source={name:job.source_name,content:Buffer.from(job.source_content??Buffer.alloc(0)),operationKey:job.operation_key};
  const {attemptId}=await recordEmployeeImportAttemptTx(tx,ctx,{companyId:upload.companyId,records:plan.parsed.records,fileName:upload.fileName,source},plan.preview,plan.resolved);
  if(evaluationBinding&&!('refused' in outcome)){
   // The write phase starts here, as in the synchronous measured import's transaction.
   const claimed=await claimEmployeeImportEvaluationTx(tx,ctx,evaluationBinding,{companyId:upload.companyId,records:plan.parsed.records,dependentRecords:plan.parsed.dependentRecords,registerRecords:plan.parsed.registerRecords,allocationRecords:plan.parsed.allocationRecords});
   if(claimed.replayed)throw new ImportHistoryError('This import was already completed; nothing new was written.');
  }
  return{attemptId};
 },
 async beginChunkTx(tx,ctx,job){
  await setImportAttemptTx(tx,job.attempt_id!);
  // Reader/writer Access lock: a hire keeps the exclusive lock, and an import chunk is one or two hires. The
  // bounded wait first, so a chunk that meets a long holder is a transient refusal the kernel retries.
  await lockAccessConfigurationWriteTx(tx,ctx.tenantId);
  await tx.execute(sql`select app.access_configuration_write_lock()`);
  await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
  // The point-read marker (0691) the bank import and the payroll jobs use: an employment read skips rebuilding the
  // visible-employment array when the initiator administers the company, an arm of the same predicate, so the rows
  // read are the same. It grants no authority (row security and the staged-row policy are unchanged).
  await tx.execute(sql`select set_config('app.bank_import_point_read','on',true)`);
  groupState(job.id).chunk=freshChunk();
 },
 /** Item 1859cce0 — each step runs in a savepoint. A refusal by the owner (a business rule, not a busy database) is
  *  recorded on the step and the remaining rows continue, so every problem of the file is reported together;
  *  finalize then refuses the release and the discard voids everything staged. A transient error still rolls the
  *  whole chunk back for the kernel to retry. Steps of a refused row are skipped, never attempted. */
 async applyStepTx(tx,ctx,job,step,cache):Promise<BulkJobStepOutcome>{
  const state=groupState(job.id),chunk=state.chunk;
  // Written by this chunk's group already: the step only records the result it had, and the group's last step ends
  // the chunk.
  const grouped=chunk.done.get(step.seq);
  if(grouped){chunk.applied++;return{result:grouped,counters:{imported:1},...(step.seq===chunk.last?{endChunk:true}:{})};}
  const env=await stepEnv(tx,job,cache);
  if(chunk.applied===0&&employeeImportGroupMax()>=2&&isEmployeeImportSetShape(step.payload,planOf(job).allocationPreview)&&!state.single.has(step.seq)){
   const group=await setGroupTx(tx,ctx,job,step,state,env);
   if(group)return group;
  }
  const started=performance.now(),cpu=process.cpuUsage();
  const outcome=await applyStepPerRowTx(tx,ctx,job,step,env);
  const wallMs=performance.now()-started,cpuMs=cpuMsSince(cpu);
  state.single.delete(step.seq);chunk.applied++;
  const end=performance.now()-chunk.startedAt>=EMPLOYEE_IMPORT_CHUNK_BUDGET_MS;
  if(end)logChunk('single',chunk.applied,performance.now()-chunk.startedAt,cpuMsSince(chunk.cpu));
  return{...outcome,...(end?{endChunk:true}:{}),metrics:{add:{importSingles:1,importCalcMs:roundMs(cpuMs),importDbMs:roundMs(wallMs-cpuMs)},max:{importSingleMaxMs:roundMs(wallMs)}}};
 },
 finalize:(ctx,job,unit)=>{groupStateOf.delete(job.id);return finishing.finalize!(ctx,job,unit);},
 onFailure:job=>planOf(job).released?'fail':'discard',
 describeFailure:(job,error,step,owner)=>{groupStateOf.delete(job.id);return finishing.describeFailure!(job,error,step,owner);},
 discard:(job,unit)=>finishing.discard!(job,unit),
 afterTerminal:(ctx,job)=>finishing.afterTerminal!(ctx,job),
};

/** ADR 0181 J2: the first step of a chunk, of the common shape, writes the longest run of following pending steps of
 * the same shape and company (up to the group size) through the set path, in one savepoint. A declined or refused
 * group rolls back and its rows take the per-row path, which records exactly its own outcome. */
async function setGroupTx(tx:Tx,ctx:SessionContext,job:BulkJobRow,step:BulkJobStep<EmployeeImportPlanStep>,state:GroupState,env:StepEnv):Promise<BulkJobStepOutcome|null>{
 const allocationPreview=planOf(job).allocationPreview;
 // The same verified pending list the kernel read for this chunk (same definer, same limit; nothing applied yet).
 const pending=await tx.execute<BulkJobStep<EmployeeImportPlanStep>>(sql`select seq,kind,row_num,payload from app.bulk_job_pending_steps(${job.id}::uuid,${employeeImportHandlerMaxSteps()})`);
 if(pending[0]?.seq!==step.seq)return null;
 const limit=Math.min(employeeImportGroupMax(),state.size);
 const company=(step.payload as EmployeeHireStep).row.hire.companyId;
 const group:BulkJobStep<EmployeeHireStep>[]=[];
 for(const candidate of pending){
  if(group.length>=limit||state.single.has(candidate.seq)||!isEmployeeImportSetShape(candidate.payload,allocationPreview)||candidate.payload.row.hire.companyId!==company)break;
  group.push(candidate as BulkJobStep<EmployeeHireStep>);
 }
 if(group.length<2)return null;
 const started=performance.now(),cpu=process.cpuUsage();
 let results:Awaited<ReturnType<typeof applyEmployeeHireGroupTx>>;
 try{results=await tx.transaction(savepoint=>applyEmployeeHireGroupTx(savepoint as Tx,ctx,group.map(g=>g.payload),{attemptId:job.attempt_id!}));}
 catch(error){
  if(isTransient(error))throw error;
  // Declined or refused: every row of the group takes the per-row path (at most one group's worth of per-row work).
  for(const g of group)state.single.add(g.seq);
  logChunk('declined',group.length,performance.now()-started,cpuMsSince(cpu),error instanceof SetPathDeclined?error.reason:'refused');
  return null;
 }
 const wallMs=performance.now()-started,cpuMs=cpuMsSince(cpu),n=group.length;
 const done=new Map<number,StepResult>();
 group.forEach((g,i)=>{
  const r=results[i];done.set(g.seq,{employmentId:r.employmentId,personId:r.personId,family:r.family});
  env.employmentByIndex.set(g.payload.index,r.employmentId);
  if(g.payload.row.hire.employeeCode)env.registerSubjects.set(g.payload.row.hire.employeeCode,{employmentId:r.employmentId,personId:r.personId});
 });
 state.chunk.done=done;state.chunk.last=group[n-1].seq;state.chunk.applied++;
 state.seen=[...state.seen.filter(p=>p.rows!==n),{rows:n,wallMs}].slice(-2);
 state.size=nextEmployeeImportGroupSize(state.seen,n);
 logChunk('group',n,wallMs,cpuMs);
 return{result:done.get(step.seq),counters:{imported:1},metrics:{
  add:{importGroups:1,importGroupRows:n,importCalcMs:roundMs(cpuMs),importDbMs:roundMs(wallMs-cpuMs)},
  max:{importGroupMaxRows:n,importGroupMaxMs:roundMs(wallMs),importGroupMaxCalcMs:roundMs(cpuMs),importGroupMaxDbMs:roundMs(wallMs-cpuMs)},
 }};
}
const employeeImportHandlerMaxSteps=()=>Math.max(16,employeeImportGroupMax());

/** Item 1859cce0 — each step runs in a savepoint. A refusal by the owner (a business rule, not a busy database) is
 *  recorded on the step and the remaining rows continue, so every problem of the file is reported together;
 *  finalize then refuses the release and the discard voids everything staged. A transient error still rolls the
 *  whole chunk back for the kernel to retry. Steps of a refused row are skipped, never attempted. */
async function applyStepPerRowTx(tx:Tx,ctx:SessionContext,job:BulkJobRow,step:BulkJobStep<EmployeeImportPlanStep>,env:StepEnv):Promise<{result:unknown;counters?:Record<string,number>}>{
  const p=step.payload;
  if(p.kind==='superior'){
   if(env.refusedByIndex.has(p.index))return{result:{skipped:'refused-row'} satisfies StepResult};
   const managerRow=p.superior.kind==='row'?env.refusedByIndex.get(p.superior.index):undefined;
   if(managerRow!==undefined)return{result:{refused:{message:`The direct superior on row ${managerRow} could not be saved, so this reporting line was not set.`,column:'direct_superior'}} satisfies StepResult,counters:{refused:1}};
  }
  if(p.kind==='register'){const code=(p.item as {preview?:{employeeCode?:string}}).preview?.employeeCode;if(code&&env.refusedCodes.has(code))return{result:{skipped:'refused-row'} satisfies StepResult};}
  try{
   const saved=await tx.transaction(savepoint=>applyEmployeeImportStepTx(savepoint as Tx,ctx,p,{attemptId:job.attempt_id!,allocationPreview:planOf(job).allocationPreview,employmentByIndex:env.employmentByIndex,registerSubjects:env.registerSubjects}));
   return{result:saved,counters:step.kind==='employee'?{imported:1}:undefined};
  }catch(error){
   if(isTransient(error))throw error;
   const message=publicErrorMessage(error).slice(0,1000);
   if(p.kind==='employee'){env.refusedByIndex.set(p.index,stepExcelRow(p));if(p.row.hire.employeeCode)env.refusedCodes.add(p.row.hire.employeeCode);}
   return{result:{refused:{message,column:ownerRefusalColumn(message)}} satisfies StepResult,counters:{refused:1}};
  }
}

/** The import's release, failure record, discard and Import History, unchanged by the set path. */
const finishing:Pick<BulkJobHandler<EmployeeImportPlanStep>,'finalize'|'onFailure'|'describeFailure'|'discard'|'afterTerminal'>={
 /** Release (one short transaction), then settle in bounded batches, then the post-commit follow-ups. */
 async finalize(ctx,job,unit){
  const plan=planOf(job);
  if(!plan.released){
   // Nothing becomes visible while any row was refused while saving: the failure path discards the whole file.
   const refused=await withTenant(ctx,tx=>tx.execute<{row_num:number;excel_row:string|null}>(sql`select distinct s.row_num,e.payload#>>'{row,result,excelRow}' as excel_row from bulk_job_step s
    left join bulk_job_step e on e.job_id=s.job_id and e.kind='employee' and e.row_num=s.row_num where s.job_id=${job.id}::uuid and s.result ? 'refused' order by s.row_num`));
   if(refused.length)throw new SaveRefused([...new Set(refused.map(r=>excelOrNext(Number(r.row_num),r.excel_row)))]);
   await release(ctx,job,unit,plan);return'more';
  }
  if(!plan.settled){
   // Settle and its plan marker commit together, attributed to the job (app.bulk_job).
   await ownerBatch(job,unit,'settle',limit=>unit.ownerTx!(async owner=>{
    const [r]=await owner<{remaining:string}[]>`select app.import_settle(${job.tenant_id}::uuid,${job.attempt_id}::uuid,${limit}) as remaining`;
    const remaining=Number(r.remaining);
    if(remaining===0)await unit.set(owner,{planMerge:{settled:true}});
    return remaining;
   }));
   return'more';
  }
  batchSizes.delete(job.id);
  return{result:await followUps(ctx,job,plan)};
 },
 onFailure:job=>planOf(job).released?'fail':'discard',
 /** Item 1859cce0 — names every row refused while saving (with the column when the owner's refusal names one) and
  *  says of every other row that it was not saved only because the file was cancelled. */
 async describeFailure(job,error,step,owner){
  const message=publicErrorMessage(error);
  if(planOf(job).released)return{error:`The employees were imported; finishing the import needs attention: ${message}`};
  const rows=await owner<{kind:string;row_num:number;email:string|null;code:string|null;company:string|null;name:string|null;excel:string|null;refused:{message:string;column?:string}|null}[]>`select kind,row_num,payload->>'email' as email,
    payload#>>'{row,hire,employeeCode}' as code,payload#>>'{row,hire,companyId}' as company,payload#>>'{row,result,fullName}' as name,payload#>>'{row,result,excelRow}' as excel,result->'refused' as refused
   from bulk_job_step where job_id=${job.id}::uuid order by seq`;
  const employees=new Map(rows.filter(r=>r.kind==='employee').map(r=>[r.row_num,r] as const));
  const identity=(rowNum:number)=>{const e=employees.get(rowNum);return{rowNum,excelRow:excelOrNext(rowNum,e?.excel),employeeCode:e?.code??'',fullName:e?.name??'',companyId:e?.company??planOf(job).companyId};};
  const stops:EmployeeImportSaveReportRow[]=[];
  for(const r of rows)if(r.refused)stops.push({...identity(r.row_num),outcome:'stopped',message:r.refused.message,...(r.refused.column?{column:r.refused.column}:{})});
  if(error instanceof ActivationConflict)for(const c of error.rows)stops.push({...identity(c.rowNum),outcome:'stopped',message:c.message,column:'email'});
  else if(!(error instanceof SaveRefused)&&step?.row_num)stops.push({...identity(step.row_num),outcome:'stopped',message,...(ownerRefusalColumn(message)?{column:ownerRefusalColumn(message)}:{})});
  stops.sort((a,b)=>a.rowNum-b.rowNum);
  const stoppedBy=[...new Set(stops.map(s=>s.rowNum))].sort((a,b)=>a-b);
  // Board d3ba1e9f — the sentences name the stopping rows as Excel numbers them; rowNum stays the data row.
  const stoppedRows=stoppedBy.map(rowNum=>identity(rowNum).excelRow);
  const errors:BulkJobRowError[]=[
   ...stops.map(s=>({rowNum:s.rowNum,ref:employees.get(s.rowNum)?.email??'',message:s.message??''})),
   ...[...employees.values()].filter(e=>!stoppedBy.includes(e.row_num)).map(e=>({rowNum:e.row_num,ref:e.email??'',message:cancelledRowMessage(stoppedRows)})),
  ].sort((a,b)=>a.rowNum-b.rowNum);
  return{error:cancelledFileMessage(stoppedRows,message),errors,planMerge:{saveReport:stops.slice(0,EMPLOYEE_IMPORT_SAVE_REPORT_LIMIT)}};
 },
 /** Void every staged row in bounded owner batches (ADR-0157), release the attempt as discarded, then settle. */
 async discard(job,unit){
  if(!job.attempt_id)return'done';
  const plan=planOf(job);
  if(!plan.released){
   const reason=(job.error??'Employee import was stopped before activation.').slice(0,900);
   await ownerBatch(job,unit,'discard',limit=>unit.ownerTx(async owner=>{
    const [r]=await owner<{remaining:string}[]>`select app.import_discard_batch(${job.tenant_id}::uuid,${job.attempt_id}::uuid,${job.created_by}::uuid,${reason.length<3?'Import stopped.':reason},${limit}) as remaining`;
    const remaining=Number(r.remaining);
    if(remaining===0)await unit.set(owner,{planMerge:{released:true}});
    return remaining;
   }));
   return'more';
  }
  const remaining=await ownerBatch(job,unit,'settle',limit=>unit.ownerTx(async owner=>{const [r]=await owner<{remaining:string}[]>`select app.import_settle(${job.tenant_id}::uuid,${job.attempt_id}::uuid,${limit}) as remaining`;return Number(r.remaining);}));
  if(remaining>0)return'more';
  // The plan (company, rejected rows) stays until afterTerminal has recorded Import History; the kernel then clears
  // the inputs, the steps and (afterTerminal asks) the plan.
  batchSizes.delete(job.id);
  return'done';
 },
 /** Import History for a failed or stopped job, under the creator's authority (best effort, as before). */
 async afterTerminal(ctx,job){
  if(job.state==='completed'||!ctx)return;
  const plan=planOf(job);
  if(job.attempt_id)await recordImportFailure(ctx,job.attempt_id,'employee_full','failed',new ImportHistoryError(job.error??'Employee import stopped before activation.'),{rows:plan.saveReport??[]});
  const companyId=plan.companyId??inputOf(job)?.upload.companyId;
  if(companyId)await recordImportRun(ctx,{companyId,fileName:job.source_name,totalRows:Number(job.counters?.total??0),imported:0,
   rejected:plan.rejected??[],failed:(job.errors??[]).map(e=>({rowNum:e.rowNum,email:e.ref,message:e.message}))});
  // History holds the rejected rows now; the kernel clears the plan with the inputs.
  return{clearPlan:true};
 },
};

/** The visibility flip. Counts and outcome targets are read first without locks; then the duplicate-email recheck,
 * the attempt release, the completion events and an evaluation receipt commit together in one short transaction. */
async function release(ctx:SessionContext,job:BulkJobRow,unit:BulkJobUnit,plan:EmployeeImportStoredPlan){
 const attemptId=job.attempt_id!;const companyIds=job.company_ids??[];const {evaluationBinding}=inputOf(job);
 const summary=await withTenant(ctx,async tx=>{
  const [counts]=await tx.execute<{imported:number;dependents:number;qualification:number;emergency:number}>(sql`select count(*) filter (where kind='employee')::int as imported,
   coalesce(sum(jsonb_array_length(coalesce(payload->'family','[]'::jsonb))) filter (where kind='employee'),0)::int as dependents,
   count(*) filter (where kind='register' and payload->>'registerKind'='qualification')::int as qualification,count(*) filter (where kind='register' and payload->>'registerKind'='emergency')::int as emergency
   from bulk_job_step where job_id=${job.id}::uuid and state='applied'`);
  if(!evaluationBinding)return{counts,targets:[] as {kind:'person'|'employment';id:string}[]};
  // The measured import's erasure references come from the canonical rows actually written, never from the file.
  const rows=await tx.execute<{result:StepResult}>(sql`select result from bulk_job_step where job_id=${job.id}::uuid and state='applied' order by seq`);
  const targets=new Map<string,{kind:'person'|'employment';id:string}>();
  const add=(kind:'person'|'employment',id?:string|null)=>{if(id)targets.set(kind+':'+id,{kind,id});};
  for(const {result:r} of rows){add('employment',r?.employmentId);add('person',r?.personId);add('employment',r?.subordinate);add('employment',r?.manager);add('employment',r?.target?.employmentId);add('person',r?.target?.personId);}
  return{counts,targets:[...targets.values()]};
 });
 const started=performance.now();
 await withTenant(ctx,async tx=>{
  await tx.execute(sql`select set_config('application_name','aihr-bulk:employee_import:release',true)`);
  await unit.fenceTx(tx);
  // The same writer lock as every hire: duplicate emails are rechecked against persons that became visible since
  // validation, and no other workforce writer can commit one between this check and the release. Exclusive under
  // the reader/writer Access lock: ordinary writers hold it shared, and app.import_release replaces the Access
  // revision, which only an exclusive holder may do.
  await lockAccessConfigurationWriteTx(tx,ctx.tenantId);
  await tx.execute(sql`select app.access_configuration_write_lock()`);
  await assertEmployeeImportAuthorityTx(tx,ctx,plan.companyId,companyIds);
  const conflicts=await tx.execute<{employment_id:string;email:string}>(sql`select employment_id,email from app.import_activation_conflicts(${attemptId}::uuid)`);
  if(conflicts.length){
   const rows=await tx.execute<{row_num:number;email:string}>(sql`select row_num,payload->>'email' as email from bulk_job_step where job_id=${job.id}::uuid and kind='employee' and result->>'employmentId' = any(${`{${conflicts.map(c=>c.employment_id).join(',')}}`}::text[])`);
   throw new ActivationConflict(rows.map(r=>({rowNum:r.row_num,ref:r.email,message:`Email "${r.email}" is already used by another employee (Allow Duplicated Work Email is off)`})));
  }
  await tx.execute(sql`select app.import_release(${attemptId}::uuid)`);
  // OneHR's new joiner notice: one for the whole file, once its people are visible.
  const joined=await tx.execute<{employment_id:string}>(sql`select result->>'employmentId' as employment_id from bulk_job_step where job_id=${job.id}::uuid and kind='employee' and state='applied' and result->>'employmentId' is not null`);
  await queueJoinerNotice(tx,joined.map(j=>j.employment_id));
  const {counts}=summary;const skipped=Number(job.counters?.total??0)-Number(job.counters?.valid??0);
  await recordImportEventTx(tx,ctx,{attemptId,kind:'confirmed',importKind:'employee_full',detail:{succeeded:counts.imported,failed:Number(job.counters?.invalid??0)}});
  const eventId=await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'employee-import',aggregateId:plan.companyId,eventType:'employee-import.completed',actor:actorOf(ctx),
   payload:{companyId:plan.companyId,imported:counts.imported,failed:0,skipped,companyIds,dependents:counts.dependents,registers:{qualification:counts.qualification,emergency:counts.emergency}}},{returnId:true});
  if(evaluationBinding)await completeEmployeeImportEvaluationTx(tx,ctx,evaluationBinding,plan.companyId,eventId,{imported:counts.imported,failed:0,skipped,dependents:counts.dependents,qualification:counts.qualification,emergency:counts.emergency},summary.targets);
  const next:EmployeeImportStoredPlan={...plan,released:true,counts};
  await unit.set(tx,{plan:next});
 });
 unit.metric('releaseTxMs',performance.now()-started);
}

/** Post-commit best effort, exactly as the synchronous import: never reported as a rolled-back import. */
async function followUps(ctx:SessionContext,job:BulkJobRow,plan:EmployeeImportStoredPlan):Promise<EmployeeImportResultSummary>{
 const counts=plan.counts??{imported:0,dependents:0,qualification:0,emergency:0};
 const warnings:string[]=[];
 const families=await withTenant(ctx,tx=>tx.execute<{person_id:string}>(sql`select distinct result->>'personId' as person_id from bulk_job_step where job_id=${job.id}::uuid and kind='employee' and state='applied' and coalesce((result->>'family')::int,0)>0 and result->>'personId' is not null`));
 for(const {person_id} of families){try{const r=await syncChildReliefFromFamily(ctx,person_id);if(r.skipped==='error')warnings.push('Family records were saved; review the tax child-relief refresh on the Personnel record.');}catch{warnings.push('Family records were saved; review the tax child-relief refresh on the Personnel record.');}}
 const upload=inputOf(job)?.upload;
 const runId=await recordImportRun(ctx,{companyId:plan.companyId,fileName:upload?.fileName||job.source_name,totalRows:Number(job.counters?.total??0),imported:counts.imported,rejected:plan.rejected??[],failed:[]}).catch(()=>null);
 const summary:EmployeeImportResultSummary={companyId:plan.companyId,imported:counts.imported,failed:[],skipped:plan.skipped??0,dependentsImported:counts.dependents,
  registersImported:{qualification:counts.qualification,emergency:counts.emergency},superiorFailed:[],fileErrors:[],warnings:[...new Set(warnings)],runId,attemptId:job.attempt_id};
 // The kernel clears the job's inputs and per-step state once it completes; Import History keeps the source.
 return summary;
}
export type {BulkJobStep};
