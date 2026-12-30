/**
 * ac6645ec (ADR-0155, ADR-0156) — Movement import on the shared import history: every upload is an attempt
 * with its original file, every movement an employee's transaction created is an item, and a whole import
 * can be reverted once, all or nothing, through the Movement owner's own rollback.
 */
import {withProfileFollowsTx} from '../packs/performance/onehr/profile-change-store';
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext,type Tx} from '../db/client';
import {createImportAttemptTx,importAttemptEventsTx,importAttemptItemsTx,lockImportAttemptTx,recordImportEventTx,recordImportFailure,recordImportItemTx,sealImportPlan,ImportHistoryError,type ImportAttemptItemRow,type ImportRevertHandler} from './import-history';
import {commitMovementImport,previewMovementImport,movementImportTypesForCheck,movementImportStateTx,type MovementCommitInput,type MovementImportItemState} from './movement-import';
import {commitHistoricalImport,previewHistoricalImport,type HistoricalCommitInput} from './movement-import-historical';
import {createMovementEventTx,editMovementEventTx,movementCorrectionBaseTx,movementHistoryTx,movementLedgerMarkerTx,movementReversalBlockerTx,reversedMovementIdsTx,reverseMovementForImportTx,type CreateMovementInput} from './movement';
import {lockLeaveDependencyConfigurationTx} from './leave-dependency-lock';
import {readMovementSource,movementWorkbookCatalogue} from '../lib/movement-workbook.server';
import {movementImportIssueText} from '../lib/movement-import-issues';
import {movementEmployeeKey,type MovementReplaceDecision,type MovementImportEmployee,type MovementImportPreview,type MovementImportResult} from '../lib/movement-import-contract';
import {movementImportFieldLabel} from '../lib/movement-import-issues';
import {movementRecordedProblemRows,type MovementProblemRow} from '../lib/movement-import-problems';
import {personnelImportLabelResolvers} from '../lib/personnel-import-labels.server';
import type {ImportPlanBase} from '../lib/import-history';
import type {PersonnelLabelResolver} from '../lib/personnel-import-contract';
import {createHash} from 'node:crypto';
import {MOVEMENT_REPLACE_CONFIRMATION} from './movement-import-replace';

/** The sealed plan of a movement attempt. Fingerprints stay server-side; the browser sends only its choice. */
export type MovementImportPlan=ImportPlanBase&{kind:'movement';inputHash:string;sourceHash:string;catalogueHash:string;fingerprints:Record<string,string>;
 employees:{key:string;employeeCode:string;companyId:string|null;name:string|null;rows:number[];valid:boolean;errors:string[];
  /** Board d3ba1e9f — the employee's refused rows as issue codes, for the Error Log in the viewer's language (additive). */
  checked?:MovementProblemRow[];
  /** Board 0fa3eb53 step 1 — a replace check's employee: the closed payroll months its removal or hire correction reaches. */
  replaceClosedPayrollPeriods?:string[];
  /** Board af21d85f — an overwrite's employee whose present pay or status would change: HR had to tick this employee. */
  needsDecision?:MovementReplaceDecision[];
  /** Board 3d0e6c77 — an ordinary check's employee whose Hired row corrects the hire across closed payroll: those months. */
  hireClosedPayrollPeriods?:string[];
  /** Board 8753bcbc — historical records only, where each row stands alone: the rows the import will record and the rows
   *  it skips (already on record, First Hired). `checked` holds the refused ones; `valid` means there is a row to record. */
  ready?:number[];skipped?:number[]}[];
 /** Board 0fa3eb53 step 1 — sealed only from a check that itself removed each employee's existing events first (its
  *  preview says so). The commit replaces only when this is true; it is covered by the preview hash. */
 replaceHistory?:true;
 /** Board 8753bcbc — sealed only from a check that itself read the file as historical records (its preview says so). The
  *  confirmation takes the mode from here alone; it is covered by the preview hash. */
 historicalRecords?:true;
 /** Board d3ba1e9f — the file problems as issue codes (additive; `issues` keeps the sentences). */
 fileErrors?:string[]};
const sha=(content:Buffer)=>createHash('sha256').update(content).digest('hex');
type Words={resolve:PersonnelLabelResolver};
/** `historical` (board 8753bcbc) reads the template's rows as historical records; it is bound into the input hash. */
export async function sourceRecords(ctx:SessionContext,name:string,content:Buffer,words:Words&{historical?:boolean}){
 const {types,reasonCreatedAt}=await movementImportTypesForCheck(ctx);
 const parsed=await readMovementSource(name,content,{tenantId:ctx.tenantId,types,reasonCreatedAt,resolve:words.resolve,...(words.historical===true?{historical:true}:{})});
 return{...parsed,catalogueHash:movementWorkbookCatalogue({types}),sourceHash:sha(content)};
}
/** The options a check may carry, each a boolean or absent; anything else, or both at once (board 8753bcbc: "Remove all
 * existing Movement events" is not offered with historical records), refuses the check rather than guessing. */
export function movementCheckMode(input:{replaceHistory?:unknown;historicalRecords?:unknown}|null|undefined){
 const {replaceHistory,historicalRecords}=input??{};
 for(const value of [replaceHistory,historicalRecords])if(value!==undefined&&typeof value!=='boolean')throw new Error('invalid_selection');
 if(replaceHistory===true&&historicalRecords===true)throw new Error('invalid_selection');
 return{replaceHistory:replaceHistory===true,historicalRecords:historicalRecords===true};
}
/** Board 8753bcbc — a background check of historical records carries its file name with this ending. A worker of an earlier
 * release does not know the option and would check the file as an ordinary import; it accepts only a name ending in .xlsx
 * or .csv, so it refuses this one as a file it cannot read, and an attempt with a refused file can never be saved. */
const HISTORICAL_CHECK_NAME=' (historical records only)';
export const movementCheckJobName=(name:string,historicalRecords:boolean)=>historicalRecords?name+HISTORICAL_CHECK_NAME:name;
/** The uploaded file's own name again, for a worker that knows the option and was asked for it. */
export const movementCheckFileName=(name:string,historicalRecords:boolean)=>historicalRecords&&name.endsWith(HISTORICAL_CHECK_NAME)?name.slice(0,-HISTORICAL_CHECK_NAME.length):name;
/** Checks an uploaded file and records it as an import attempt with the original bytes. Nothing is saved. */
export async function previewMovementUpload(ctx:SessionContext,input:{name:string;content:Buffer;operationKey?:string;replaceHistory?:boolean;historicalRecords?:boolean}&Words):Promise<{attemptId:string;previewHash:string;preview:MovementImportPreview}>{
 const {historicalRecords}=movementCheckMode(input);
 const source=await sourceRecords(ctx,input.name,input.content,{resolve:input.resolve,...(historicalRecords?{historical:true}:{})});
 let preview:MovementImportPreview={inputHash:'',selection:[],fileErrors:source.fileErrors,employees:[],excluded:0,valid:0};
 if(historicalRecords)preview=source.fileErrors.length?{...preview,historicalRecords:true}:await previewHistoricalImport(ctx,{records:source.records,sourceHash:source.sourceHash});
 else if(!source.fileErrors.length)preview=await previewMovementImport(ctx,{csv:'',records:source.records,sourceHash:source.sourceHash,catalogueHash:source.catalogueHash,...(input.replaceHistory===true?{replaceHistory:true}:{})});
 return recordMovementPreview(ctx,{...input,source,preview});
}
export type MovementCheckSource=Awaited<ReturnType<typeof sourceRecords>>;
/** Records a finished check as an import attempt with the original bytes and the sealed plan (the synchronous check and
 * the background check, core/movement-import-check-worker.ts). `hooks` run first and last in that one transaction. */
export async function recordMovementPreview(ctx:SessionContext,input:{name:string;content:Buffer;operationKey?:string;source:Pick<MovementCheckSource,'sourceHash'|'catalogueHash'|'fileErrors'>;preview:MovementImportPreview}&Words,hooks:{before?:(tx:Tx)=>Promise<void>;after?:(tx:Tx,attempt:{attemptId:string;previewHash:string})=>Promise<void>}={}):Promise<{attemptId:string;previewHash:string;preview:MovementImportPreview}>{
 const {source,preview}=input;
 const describe=(errors:readonly string[])=>movementImportIssueText(errors,input.resolve);
 const replace=preview.replaceHistory===true,historical=preview.historicalRecords===true;
 const employees=preview.employees.map(e=>{const errors=e.rows.flatMap(r=>r.errors);return{key:movementEmployeeKey(e),employeeCode:e.employeeCode,companyId:e.companyId??null,name:e.name,rows:e.rows.map(r=>r.row),valid:!!e.fingerprint&&(historical?e.rows.some(r=>r.status==='valid'):e.rows.every(r=>r.status==='valid')),
  ...(historical?{ready:e.rows.filter(r=>r.status==='valid').map(r=>r.row),skipped:e.rows.filter(r=>r.status==='excluded').map(r=>r.row)}:{}),errors:errors.length?[describe(errors)]:[],...(errors.length?{checked:movementRecordedProblemRows(e.rows)}:{}),
  ...(replace&&e.replace?.closedPayrollPeriods.length?{replaceClosedPayrollPeriods:[...e.replace.closedPayrollPeriods]}:{}),
  ...(replace&&e.replace?.needsDecision?.length?{needsDecision:[...e.replace.needsDecision]}:{}),
  ...(()=>{if(replace)return{};const periods=[...new Set(e.rows.filter(r=>r.eventType==='hired').flatMap(r=>r.closedPayrollPeriods??[]))].sort();return periods.length?{hireClosedPayrollPeriods:periods}:{};})()};});
 // Historical records are counted by row: ready ones are valid, refused ones invalid, and a skipped one is neither.
 const movements=preview.employees.reduce((n,e)=>n+e.rows.length,0),valid=historical?employees.reduce((n,e)=>n+(e.ready?.length??0),0):employees.filter(e=>e.valid).reduce((n,e)=>n+e.rows.length,0);
 const invalid=movements-valid-(historical?employees.reduce((n,e)=>n+(e.skipped?.length??0),0):0);
 const plan=sealImportPlan<MovementImportPlan>({version:1,kind:'movement',inputHash:preview.inputHash,sourceHash:source.sourceHash,catalogueHash:source.catalogueHash,fingerprints:Object.fromEntries(preview.employees.filter(e=>e.fingerprint).map(e=>[movementEmployeeKey(e),e.fingerprint!])),employees,
  counts:{total:movements,valid,invalid},issues:source.fileErrors.map(code=>({rowNum:1,reason:describe([code])})),...(source.fileErrors.length?{fileErrors:[...source.fileErrors]}:{}),...(replace?{replaceHistory:true as const}:{}),...(historical?{historicalRecords:true as const}:{}),previewHash:''});
 const companyIds=[...new Set(employees.map(e=>e.companyId).filter((id):id is string=>!!id))];
 const created=await withTenant(ctx,async tx=>{
  await hooks.before?.(tx);
  const made=await createImportAttemptTx(tx,ctx,{kind:'movement',sourceName:input.name,content:input.content,companyIds,plan,operationKey:input.operationKey});
  await hooks.after?.(tx,{attemptId:made.attemptId,previewHash:made.plan.previewHash});
  return made;
 });
 return{attemptId:created.attemptId,previewHash:created.plan.previewHash,preview};
}
export type MovementUploadResult=MovementImportResult&{attemptId:string;alreadyCommitted:boolean};
export type MovementConfirmInput={attemptId:string;previewHash:string;employees:string[];acknowledgeExcluded:boolean;acknowledgeClosedPayroll?:boolean;
 /** Board 0fa3eb53 step 1 — the word typed in the replace confirmation. Checked against a replace attempt's sealed plan
  *  before anything is queued or saved; never stored on the job and never a source of the option itself. */
 confirmReplace?:string};
type HeldMovementAttempt={plan:MovementImportPlan;content:Buffer;name:string;companyIds:string[]};
/** The checks a confirmation runs under the attempt row lock: not reverted, not yet confirmed (a confirmed attempt
 * answers with its recorded counts), not already being saved, the reviewed preview, and maintain access for every
 * company in the file. Any refusal is also recorded on the attempt by the caller. */
export async function confirmableMovementAttemptTx(tx:Tx,ctx:SessionContext,attemptId:string,previewHash:string):Promise<HeldMovementAttempt|{already:MovementUploadResult}>{
 const source=await lockImportAttemptTx(tx,ctx,attemptId,'movement'),plan=source.plan as unknown as MovementImportPlan,events=await importAttemptEventsTx(tx,source.id);
 if(events.some(e=>e.kind==='reverted'))throw new ImportHistoryError('This import was reverted. Upload the file again to import it.');
 const confirmed=events.find(e=>e.kind==='confirmed');
 if(confirmed)return{already:{attemptId:source.id,alreadyCommitted:true,employees:[],imported:Number(confirmed.detail.succeeded??0),failed:Number(confirmed.detail.failed??0),excluded:0,byEventType:[]}};
 if((await importAttemptItemsTx(tx,source.id)).length)throw new ImportHistoryError('This import is already being saved.');
 if(previewHash!==plan.previewHash||plan.issues.length||!plan.counts.valid)throw new ImportHistoryError('Correct the file and upload it again before saving.');
 const[covers]=await tx.execute<{ok:boolean}>(sql`select app.import_attempt_access(${source.id}::uuid,'maintain',true) as ok`);
 if(!covers?.ok)throw new ImportHistoryError('Your permission for a company in this file has changed. Upload the file again.');
 return{plan,content:source.sourceContent,name:source.sourceName,companyIds:source.companyIds};
}
/** The reviewed employees HR chose. Only an employee whose movements were checked without errors may be chosen. */
export function chosenMovementEmployees(plan:MovementImportPlan,employees:readonly string[]){
 const chosen=new Set(employees),selected=plan.employees.filter(e=>chosen.has(e.key));
 if(employees.some(key=>!plan.employees.some(e=>e.key===key&&e.valid))||!selected.length)throw new ImportHistoryError('Choose at least one employee whose movements were checked without errors.');
 return selected;
}
/** The attempt's ORIGINAL file read again in the current layout (the browser cannot swap it); it must still be the
 * reviewed file. */
export async function movementAttemptSource(ctx:SessionContext,held:HeldMovementAttempt,words:Words){
 const source=await sourceRecords(ctx,held.name,held.content,{resolve:words.resolve,...(held.plan.historicalRecords===true?{historical:true}:{})});
 if(source.fileErrors.length||source.sourceHash!==held.plan.sourceHash)throw new ImportHistoryError('The file can no longer be read in the current layout. Upload it again.');
 return source;
}
/** Board 0fa3eb53 step 1 — a replace attempt's confirmation: the typed word, and the closed-payroll box when a chosen
 * employee's removal or hire correction reaches closed payroll (closed payslips stay as issued). Nothing for any other
 * attempt. */
export function movementReplaceConfirmation(plan:MovementImportPlan,selected:MovementImportPlan['employees'],input:Pick<MovementConfirmInput,'confirmReplace'|'acknowledgeClosedPayroll'>){
 // Board 3d0e6c77 — an ordinary import's Hired row that corrects the hire across closed payroll needs the same box.
 if(plan.replaceHistory!==true){
  if(selected.some(e=>e.hireClosedPayrollPeriods?.length)&&input.acknowledgeClosedPayroll!==true)throw new ImportHistoryError('Confirm that closed payroll stays as issued before correcting the hire.');
  return;
 }
 if(input.confirmReplace?.trim()!==MOVEMENT_REPLACE_CONFIRMATION)throw new ImportHistoryError('Type REPLACE to confirm removing the existing movements.');
 if(selected.some(e=>e.replaceClosedPayrollPeriods?.length)&&input.acknowledgeClosedPayroll!==true)throw new ImportHistoryError('Confirm that closed payroll stays as issued before removing these movements.');
}
/** What the commit saves: the re-read records, the reviewed fingerprints and the chosen employees' rows. The replace
 * option comes from the sealed plan alone (board 0fa3eb53 step 1), never from the request. */
export function movementConfirmCommitInput(plan:MovementImportPlan,source:Awaited<ReturnType<typeof movementAttemptSource>>,selected:MovementImportPlan['employees'],input:MovementConfirmInput):MovementCommitInput{
 return{csv:'',records:source.records,sourceHash:source.sourceHash,catalogueHash:source.catalogueHash,inputHash:plan.inputHash,fingerprints:plan.fingerprints,selection:selected.flatMap(e=>e.rows),acknowledgeExcluded:input.acknowledgeExcluded,acknowledgeClosedPayroll:input.acknowledgeClosedPayroll===true,history:{attemptId:input.attemptId},...(plan.replaceHistory===true?{replaceHistory:true}:{})};
}
/** Board 8753bcbc — what a historical commit saves: the chosen employees' ready rows only. Rows the check refused, and
 * ready rows of employees that were not chosen, are what the confirmation box is about; skipped rows need no box. */
export function historicalConfirmCommitInput(plan:MovementImportPlan,source:Awaited<ReturnType<typeof movementAttemptSource>>,selected:MovementImportPlan['employees'],input:MovementConfirmInput):HistoricalCommitInput{
 const selection=selected.flatMap(e=>e.ready??[]);
 return{records:source.records,sourceHash:source.sourceHash,inputHash:plan.inputHash,fingerprints:plan.fingerprints,selection,leftOut:plan.counts.invalid+plan.counts.valid-selection.length,acknowledgeExcluded:input.acknowledgeExcluded===true,attemptId:input.attemptId};
}
/** A commit refusal as Import History records it: a finite row code becomes its sentence. */
export function movementCommitFailure(error:unknown,resolve:PersonnelLabelResolver){
 return error instanceof Error&&/^[a-z_]+$/.test(error.message)?new ImportHistoryError(movementImportIssueText(error.message,resolve)):error;
}
/** Board 8753bcbc — the failed rows of a historical save, by the employee and company they were REVIEWED under. The save
 * finds each row's employee again, so someone who changed company or Employee ID since the check comes back under another
 * key: the attempt lists only the reviewed companies, and the Error Log finds an employee by the reviewed key. */
function reviewedFailures(plan:MovementImportPlan,result:MovementImportResult):MovementImportEmployee[]{
 const failed=result.employees.flatMap(employee=>employee.rows.filter(row=>row.status==='failed').map(row=>({employee,row})));
 return plan.employees.flatMap(reviewed=>{
  const own=failed.filter(({row})=>reviewed.ready?.includes(row.row));
  return own.length?[{employeeCode:reviewed.employeeCode,employmentId:own[0].employee.employmentId,name:reviewed.name,fingerprint:null,key:reviewed.key,companyId:reviewed.companyId,rows:own.map(({row})=>row)}]:[];
 });
}
/** The confirmation, in one short transaction: one failed item per employee whose transaction failed and per
 * employee the check already refused, then the confirmed event. A second confirmation loses on the once-only index
 * and reports the import as already committed. `hooks` run first and last inside that transaction (the background
 * job fences on its lease first and marks the confirmation on the job last). */
export async function recordMovementConfirmation(ctx:SessionContext,input:{attemptId:string;plan:MovementImportPlan;result:MovementImportResult;acknowledgeClosedPayroll?:boolean;resolve:PersonnelLabelResolver},hooks:{before?:(tx:Tx)=>Promise<void>;after?:(tx:Tx)=>Promise<void>}={}):Promise<MovementUploadResult>{
 const {result,plan}=input;
 const describe=(errors:readonly string[])=>movementImportIssueText(errors,input.resolve);
 const historical=plan.historicalRecords===true;
 const invalid=plan.employees.filter(e=>historical?!!e.checked?.length:!e.valid);
 const failed=result.failed+(historical?plan.counts.invalid:invalid.reduce((n,e)=>n+e.rows.length,0));
 // Skipped at the check, or by the save because the event came on record in between.
 const reviewed=new Set(plan.employees.flatMap(e=>e.ready??[]));
 const skipped=historical?new Set([...plan.employees.flatMap(e=>e.skipped??[]),...result.employees.flatMap(e=>e.rows.filter(r=>r.historical?.skipped&&reviewed.has(r.row)).map(r=>r.row))]).size:0;
 try{
  await withTenant(ctx,async tx=>{
   await hooks.before?.(tx);
   await lockImportAttemptTx(tx,ctx,input.attemptId,'movement');
   // Employees whose transaction failed, then those the check already refused: one failed item each.
   for(const employee of historical?reviewedFailures(plan,result):result.employees){const failedRows=employee.rows.filter(r=>r.status==='failed');if(!failedRows.length||!employee.companyId)continue;
    await recordImportItemTx(tx,ctx,{attemptId:input.attemptId,companyId:employee.companyId,employmentId:employee.employmentId,itemKey:`failed|${movementEmployeeKey(employee)}`,label:`${employee.employeeCode}${employee.name?' · '+employee.name:''}`,ordinal:Math.min(...failedRows.map(r=>r.row)),status:'failed',errors:[describe(failedRows.flatMap(r=>r.errors))]});}
   for(const employee of invalid)if(employee.companyId)await recordImportItemTx(tx,ctx,{attemptId:input.attemptId,companyId:employee.companyId,employmentId:null,itemKey:`invalid|${employee.key}`,label:`${employee.employeeCode}${employee.name?' · '+employee.name:''}`,ordinal:Math.min(...(historical?employee.checked!.map(r=>r.row):employee.rows)),status:'failed',errors:employee.errors});
   await recordImportEventTx(tx,ctx,{attemptId:input.attemptId,kind:'confirmed',importKind:'movement',detail:{succeeded:result.imported,failed,closedPayrollProtected:true,...(historical?{historicalRecords:true,skipped}:{})}});
   await hooks.after?.(tx);
  });
 }catch(error){
  if(String((error as {message?:string})?.message??'').includes('import_attempt_confirm_once_uq'))return{...result,attemptId:input.attemptId,alreadyCommitted:true};
  throw error;
 }
 return{...result,attemptId:input.attemptId,alreadyCommitted:false};
}
/**
 * Saves the employees chosen from a checked attempt, synchronously (the reference path; the screen enqueues the
 * background job in core/movement-import-job.ts, which runs these same steps). The ORIGINAL file is re-read from
 * the attempt, the reviewed plan's fingerprints must still hold for each employee, and each employee is saved in
 * its own transaction together with its history items.
 */
export async function confirmMovementUpload(ctx:SessionContext,input:MovementConfirmInput&Words):Promise<MovementUploadResult>{
 let prepared:HeldMovementAttempt|{already:MovementUploadResult};
 try{prepared=await withTenant(ctx,tx=>confirmableMovementAttemptTx(tx,ctx,input.attemptId,input.previewHash));}
 catch(error){await recordImportFailure(ctx,input.attemptId,'movement','failed',error);throw error;}
 if('already' in prepared)return prepared.already;
 let source:Awaited<ReturnType<typeof movementAttemptSource>>;
 try{source=await movementAttemptSource(ctx,prepared,input);}
 catch(error){if(error instanceof ImportHistoryError)await recordImportFailure(ctx,input.attemptId,'movement','failed',error);throw error;}
 const plan=prepared.plan;
 const selected=chosenMovementEmployees(plan,input.employees);
 movementReplaceConfirmation(plan,selected,input);
 let result:MovementImportResult;
 try{
  result=plan.historicalRecords===true?await commitHistoricalImport(ctx,historicalConfirmCommitInput(plan,source,selected,input)):await commitMovementImport(ctx,movementConfirmCommitInput(plan,source,selected,input));
 }catch(error){
  const known=movementCommitFailure(error,input.resolve);
  await recordImportFailure(ctx,input.attemptId,'movement','failed',known);throw known;
 }
 return recordMovementConfirmation(ctx,{attemptId:input.attemptId,plan,result,acknowledgeClosedPayroll:input.acknowledgeClosedPayroll,resolve:input.resolve});
}

const itemState=(value:unknown)=>value as MovementImportItemState;
/** Whether reviewing this attempt's revert writes (and so needs the writer locks): an applied Update or Delete item is
 * checked by rehearsing its compensation in a savepoint. Items never change after the confirmation. */
export async function movementRevertReviewWritesTx(tx:Tx,attemptId:string){
 const [row]=await tx.execute<{writes:boolean}>(sql`select exists(select 1 from import_attempt_item where attempt_id=${attemptId}::uuid and status='applied' and after ? 'action') as writes`);
 return row?.writes!==false;
}
/** Blockers are stored with the revert's audit detail in the base language, like the other import kinds. */
const fieldCaption=(field:string)=>movementImportFieldLabel(field,personnelImportLabelResolvers[0]);
/** Writer locks precede the attempt row lock in revert, the same order as the Movement rollback. */
async function lockMovementWritersTx(tx:Tx,ctx:SessionContext){await tx.execute(sql`select app.access_configuration_write_lock()`);await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);}
/** The revert's own reason is not known while it is only being checked; the check never commits. */
const CHECK_REASON='Import revert check';
const isCorrectionItem=(i:ImportAttemptItemRow)=>!!itemState(i.after).action;
/** Board 0fa3eb53 step 1 — the item that records an employee's removed events and hire correction. A revert keeps it:
 * it rolls back only the movements the import created (ADR 2026-12-16 movement import replace). */
const isReplaceItem=(i:ImportAttemptItemRow)=>!!itemState(i.after).replaced;
/** Board 8753bcbc — the item of one historical record: a movement that changed nothing. */
const isHistoricalItem=(i:ImportAttemptItemRow)=>itemState(i.after).historical===true;
/** Board 8753bcbc — the historical records of these items that are already rolled back (HR deleted one, or a replacing
 * import removed it): nothing is left to undo for them, and they do not stop the revert of the others. */
async function historicalAlreadyReversedTx(tx:Tx,ctx:SessionContext,items:readonly ImportAttemptItemRow[]){
 const done=new Set<string>();
 for(const employmentId of new Set(items.filter(isHistoricalItem).map(i=>i.employmentId).filter((id):id is string=>!!id)))
  for(const id of await reversedMovementIdsTx(tx,ctx,employmentId))done.add(id);
 return done;
}
/** Newest import write first within each employee: creates before corrections, later rows before earlier. */
const revertOrder=(items:ImportAttemptItemRow[])=>[...items].sort((a,b)=>(a.employmentId??'').localeCompare(b.employmentId??'')||(itemState(b.after).sequence??0)-(itemState(a.after).sequence??0)||b.ordinal-a.ordinal);
/**
 * One item's compensation, through the Movement owner:
 *  - a created movement is rolled back (unchanged since ac6645ec);
 *  - 646355e5 slice C — an Update is corrected again, back to the movement's original recorded values, through
 *    the same editMovementEventTx the manual Edit uses (the movement the Update left is the one corrected);
 *  - a Delete re-records the original movement from its recorded input through createMovementEventTx.
 * No closed-payroll acknowledgement is passed: a whole-import revert has no confirmation step (ADR-0164 §5).
 */
async function revertItemTx(tx:Tx,ctx:SessionContext,i:ImportAttemptItemRow,reason:string){
 if(isReplaceItem(i))return;
 const after=itemState(i.after),before=itemState(i.before);
 if(!i.employmentId)throw new ImportHistoryError('This import cannot be reverted.');
 if(after.action==='update'){
  if(!after.movementId||!before.original)throw new ImportHistoryError('This import cannot be reverted.');
  await editMovementEventTx(tx,ctx,{...(before.original as CreateMovementInput),employmentId:i.employmentId,movementId:after.movementId,reason});
 }else if(after.action==='delete'){
  if(!before.original)throw new ImportHistoryError('This import cannot be reverted.');
  await createMovementEventTx(tx,ctx,{...(before.original as CreateMovementInput),employmentId:i.employmentId});
 }else{
  if(!after.movementId)throw new ImportHistoryError('This import cannot be reverted.');
  await reverseMovementForImportTx(tx,ctx,i.employmentId,after.movementId,reason);
 }
}
/** The revert's whole compensation for these items, newest import write first, through the Movement owner; the
 * revert event's detail. The synchronous revert applies it; the background revert rehearses it per employee in a
 * savepoint that always rolls back and replays what it wrote (core/movement-import-revert-job.ts). */
export async function applyMovementRevertTx(tx:Tx,ctx:SessionContext,items:ImportAttemptItemRow[],reason:string){
 let reversed=0,restored=0;
 const done=await historicalAlreadyReversedTx(tx,ctx,items);
 await withProfileFollowsTx(tx,ctx,items.flatMap(i=>i.employmentId??[]),async()=>{
  for(const i of revertOrder(items)){if(isReplaceItem(i)||isHistoricalItem(i)&&done.has(itemState(i.after).movementId??''))continue;await revertItemTx(tx,ctx,i,reason);if(isCorrectionItem(i))restored++;else reversed++;}
 });
 return{movements:reversed,...(restored?{corrections:restored}:{})};
}
/** The employments of a revert in the order its compensation runs (revertOrder sorts by employment first). */
export function movementRevertEmployments(items:ImportAttemptItemRow[]){return [...new Set(revertOrder(items).map(i=>i.employmentId??''))];}
/** Static blockers of an Update or Delete item: the event it touched changed later, or a later movement would
 *  be overwritten by re-recording a deleted one. The rehearsal below catches every owner refusal besides. */
async function correctionBlockersTx(tx:Tx,ctx:SessionContext,employmentId:string,i:ImportAttemptItemRow,importIds:Set<string>):Promise<string[]>{
 const after=itemState(i.after),before=itemState(i.before),blockers:string[]=[];
 if(!before.original)blockers.push('The original values of this movement were not recorded, so it cannot be restored.');
 if(after.action==='update'){
  const left=after.movementId?await movementCorrectionBaseTx(tx,ctx,employmentId,after.movementId):null;
  if(!left||left.reversed||left.status==='superseded')blockers.push('The movement this import corrected has been changed or rolled back since, so its original values cannot be put back without overwriting that change.');
 }else{
  const later=(await movementHistoryTx(tx,ctx,employmentId)).filter(row=>!row.reversed&&row.status!=='superseded'&&row.kind!=='hired'&&!row.historicalImport&&!importIds.has(row.id)&&row.effectiveDate>before.effectiveDate).sort((a,b)=>a.effectiveDate.localeCompare(b.effectiveDate))[0];
  if(later)blockers.push(`A movement dated ${later.effectiveDate} now follows the deleted ${before.eventLabel} of ${before.effectiveDate}, so re-recording it would overwrite that later movement. Roll the later movement back first, or record the movement again by hand.`);
 }
 return blockers;
}
/** A refusal's sentence for a blocker; database wrappers never reach the screen. */
function blockerText(error:unknown){return error instanceof Error&&!('query'in error)&&!('cause'in error)&&error.name!=='DrizzleQueryError'?error.message:'This change could not be put back. Review the employee’s Employment History.';}
class RevertRehearsal extends Error{constructor(){super('movement_revert_rehearsal');}}
/**
 * Revert: all or nothing. Each movement must pass the Movement owner's own rollback guards (reversible type,
 * not superseded, not already reversed, no closed payroll period), and every field it changed must still
 * hold the value this import left (a later movement or edit blocks it). Movements are rolled back newest
 * first through the owner's rollback, with the revert reason; they stay in Employment History, reversed.
 * 646355e5 slice C — an employee with Update or Delete items is also rehearsed: the very compensation the
 * revert would write runs in a savepoint that always rolls back, so the preview and the commit agree.
 */
export const movementRevertHandler:ImportRevertHandler={
 kind:'movement',
 lock:(tx,ctx)=>lockMovementWritersTx(tx,ctx),
 async inspect(tx,ctx,items){
  const byEmployment=new Map<string,ImportAttemptItemRow[]>();
  for(const i of items){const list=byEmployment.get(i.employmentId??'')??[];list.push(i);byEmployment.set(i.employmentId??'',list);}
  const out:{itemId:string;blockers:string[];restore:unknown}[]=[],fingerprint:Record<string,number>={};
  for(const [employmentId,list]of byEmployment){
   const[access]=employmentId?await tx.execute<{ok:boolean}>(sql`select app.access_workforce_employment(${employmentId}::uuid,'workforce.maintain') as ok`):[{ok:false}];
   const state=access?.ok?await movementImportStateTx(tx,employmentId):{};
   if(access?.ok)fingerprint[employmentId]=await movementLedgerMarkerTx(tx,ctx,employmentId);
   // The newest import movement that changed a field is the one whose value must still be in place.
   const newest=new Map<string,ImportAttemptItemRow>();
   for(const i of [...list].sort((a,b)=>(itemState(a.after).sequence??0)-(itemState(b.after).sequence??0)))for(const field of Object.keys(itemState(i.after).raw??{}))newest.set(field,i);
   const importIds=new Set(list.flatMap(i=>[itemState(i.after).movementId,itemState(i.before).movementId].filter((id):id is string=>!!id)));
   const found=new Map<string,string[]>(),done=access?.ok?await historicalAlreadyReversedTx(tx,ctx,list):new Set<string>();
   for(const i of list){
    const after=itemState(i.after),blockers:string[]=[];
    if(!access?.ok)blockers.push('You no longer have permission to maintain this employee.');
    else if(after.replaced){/* Kept by the revert: nothing to roll back or check. */}
    else if(isHistoricalItem(i)&&done.has(after.movementId??'')){/* Already deleted: nothing left to roll back. */}
    else if(after.action)blockers.push(...await correctionBlockersTx(tx,ctx,employmentId,i,importIds));
    else if(!after.movementId)blockers.push('This movement left no Employment History entry to roll back.');
    else{const reason=await movementReversalBlockerTx(tx,ctx,employmentId,after.movementId);if(reason)blockers.push(reason);}
    if(access?.ok&&(after.action||after.movementId))for(const [field,value]of Object.entries(after.raw??{}))if(newest.get(field)?.id===i.id&&(state[field]??null)!==(value??null))blockers.push(`${fieldCaption(field)} has been changed since this import (for example by a later movement), so this movement cannot be rolled back without overwriting that change.`);
    found.set(i.id,blockers);
   }
   if(access?.ok&&list.some(isCorrectionItem)&&list.every(i=>!found.get(i.id)!.length)){
    let failing:ImportAttemptItemRow|undefined,refusal:unknown;
    try{await tx.transaction(async rehearsal=>{
     try{await withProfileFollowsTx(rehearsal,ctx,list.flatMap(i=>i.employmentId??[]),async()=>{for(const i of revertOrder(list)){failing=i;await revertItemTx(rehearsal,ctx,i,CHECK_REASON);}});}
     catch(error){refusal=error;throw error;}
     throw new RevertRehearsal();});}
    catch(error){if(!(error instanceof RevertRehearsal)){if(!failing)throw error;found.get(failing.id)!.push(blockerText(refusal));}}
   }
   for(const i of list){
    const before=itemState(i.before);
    // The shared revert control lists `fields`: the values each changed field goes back to.
    out.push({itemId:i.id,blockers:[...new Set(found.get(i.id))],restore:isReplaceItem(i)?{kept:true,fields:[]}:{movementId:itemState(i.after).movementId??before.movementId,fields:Object.entries(before.values??{}).map(([field,value])=>({field:fieldCaption(field),value:value??'—'}))}});
   }
  }
  return{items:out,fingerprint};
 },
 async apply(tx,ctx,items,options){return applyMovementRevertTx(tx,ctx,items,options?.reason??'');},
};
