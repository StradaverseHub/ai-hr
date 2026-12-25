/**
 * Board 8753bcbc — the "Historical records only" choice of the Movement import: its check and its commit.
 *
 * It keeps old events from another system as a record and changes nothing else, so it shares none of the ordinary
 * import's rehearsal (core/movement-import.ts applyRowTx, movementImportRulesTx) and adds no exception to it. What it
 * does share is who may import for whom (movementImportCompaniesTx, workforce.maintain), the Employee ID resolver, the
 * attempt, its sealed plan and the background jobs.
 *
 * EACH ROW STANDS ALONE. A row is one of:
 *  - ready: it will be one `employment.movement.recorded` event marked `historicalImport` (core/movement.ts
 *    recordHistoricalMovementTx), for every event type;
 *  - skipped: First Hired (the hire is already on record), the same type and date already on record, or the same event
 *    earlier in this file;
 *  - refused: the employee is not found in the companies the user may import for; the type is missing, unknown, switched
 *    off or has its own process; the date is missing, not real, after today or before the Group Join Date.
 * Closed payroll, probation, event order and missing details are not looked at, because nothing they protect changes.
 *
 * The check writes nothing and holds the Access lock shared. The commit holds it shared too: it writes audit events and
 * pay-store rows of one employee, under that employee's own lock, where duplicate, date, type and access are read again.
 * ADR docs/adr/2026-12-24-movement-historical-records.md.
 */
import {eq,sql} from 'drizzle-orm';
import {withTenant,type SessionContext,type Tx} from '../db/client';
import {appendEvent,actorOf} from '../db/events';
import {employment} from '../db/schema';
import {isAdmin} from '../lib/authz-model';
import {todayInKualaLumpur} from '../lib/hr-date';
import {movementRecordLimits} from '../lib/movement-type-csv';
import {movementImportDate,type MovementHistoricalRowResult,type MovementImportEmployee,type MovementImportPreview,type MovementImportRecord,type MovementImportResult,type MovementImportRow} from '../lib/movement-import-contract';
import {HISTORICAL_PAY_COLUMNS,historicalColumnApplies,sortHistoricalCells,type HistoricalGiven,type HistoricalPay} from '../lib/movement-historical-record';
import {MOVEMENT_WIDE_KEYS,type MovementWideColumn} from '../lib/movement-import-wide';
import {lockAccessConfigurationReadTx,lockAccessConfigurationTx} from './access-configuration-lock';
import {allocationCompanyCode} from './cost-allocation-import';
import {recordImportItemTx} from './import-history';
import {employeeCodePeriodsTx,movementCheckCounts,movementCommitCounts,movementImportCompaniesTx,movementImportDigest,movementImportLimitsTx,movementImportRefusal,movementInputHash,type MovementEmployeeOutcome,type MovementImportItemState} from './movement-import';
import {movementEventKey,movementEventKeysTx,recordHistoricalMovementTx} from './movement';
import {canWriteMovementHistoryPayTx} from './movement-history-pay';
import {activeMovementEventTypeChoicesTx,lockMovementTypeCatalogueTx} from './movement-type';
import {lockEmploymentStatutoryOwnerTx} from './org';
import {assertWorkforceEmploymentTx,WorkforceAccessError} from './workforce-access';

/** The employment period a group of rows names. */
export type HistoricalSubject={employmentId:string;companyId:string;companyName:string};
/** The rows of one employment period, or (no subject) the rows of an Employee ID that names nobody the user may import for. */
export type HistoricalGroup={key:string;records:MovementImportRecord[];subject:HistoricalSubject|null};
function assertAdmin(ctx:SessionContext){if(!isAdmin(ctx))throw new Error('Only an admin can import movements.');}
const dayOf=(record:MovementImportRecord)=>movementImportDate(record.cells.effectiveDate??'');
const hasPayCell=(record:MovementImportRecord,behaviour:string)=>HISTORICAL_PAY_COLUMNS.some(column=>record.historical?.[column]?.trim()&&historicalColumnApplies(column,behaviour));

/**
 * The file's rows by employment period, in file order. Each row is placed by its OWN date (the shared Employee ID
 * resolver), so the rows of someone who left and came back can fall in two periods. An Employee ID of another company
 * and one that does not exist are the same to the reader: neither is found in the companies the user may import for.
 */
async function historicalGroups(ctx:SessionContext,records:MovementImportRecord[]):Promise<HistoricalGroup[]>{
 const codes=[...new Set(records.filter(record=>!record.errors.includes('invalid_employee_code')).map(record=>record.employeeCode))];
 const {names,periods}=await withTenant(ctx,async tx=>{
  await movementImportLimitsTx(tx);const companies=await movementImportCompaniesTx(tx,ctx);
  return{names:new Map(companies.map(c=>[c.id,`${allocationCompanyCode(c)} · ${c.name}`])),periods:codes.length?await employeeCodePeriodsTx(tx,ctx,codes,companies.map(c=>c.id)):null};
 });
 const groups=new Map<string,HistoricalGroup>();
 for(const record of records){
  const known=!record.errors.includes('invalid_employee_code');
  const found=known?periods?periods.resolve(record.employeeCode,dayOf(record)):'ambiguous':undefined;
  const subject:HistoricalSubject|null=found&&found!=='ambiguous'?{employmentId:found.id,companyId:found.companyId,companyName:names.get(found.companyId)??''}:null;
  const key=subject?`${subject.companyId}|${record.employeeCode}|${subject.employmentId}`:`?|${record.employeeCode}`;
  const row=subject||!known?record:{...record,errors:[...record.errors,found==='ambiguous'?'historical_employee_ambiguous':'historical_employee_unknown']};
  const group=groups.get(key);if(group)group.records.push(row);else groups.set(key,{key,subject,records:[row]});
 }
 return[...groups.values()];
}
function rowOf(record:MovementImportRecord,extra:Partial<MovementImportRow>={}):MovementImportRow{
 return{row:record.row,employeeCode:record.employeeCode,eventType:record.cells.kind??'',effectiveDate:dayOf(record)??record.cells.effectiveDate??'',status:'excluded',errors:[...record.errors],source:record.source,...(record.sourceRows?{sourceRows:record.sourceRows}:{}),...extra};
}
function employeeOf(group:HistoricalGroup,rows:MovementImportRow[],name:string|null=null,fingerprint:string|null=null):MovementImportEmployee{
 return{employeeCode:group.records[0].employeeCode,employmentId:group.subject?.employmentId??null,name,rows,fingerprint,key:group.key,companyId:group.subject?.companyId??null,companyName:group.subject?.companyName??null};
}
/** A group that names nobody: its rows refused, with no employee transaction. Null when there is an employee to check. */
export function historicalUncheckedEmployee(group:HistoricalGroup):MovementImportEmployee|null{
 return group.subject?null:employeeOf(group,group.records.map(record=>rowOf(record,{status:'invalid'})));
}
/** An employee whose check never ran to an outcome (it kept meeting transient refusals): every row refused. */
export function historicalCheckRefusedEmployee(group:HistoricalGroup,error?:unknown):MovementImportEmployee{
 return employeeOf(group,group.records.map(record=>rowOf(record,{status:'invalid',errors:record.errors.length?[...record.errors]:[refusalOf(error)]})));
}
const refusalOf=(error:unknown)=>error===undefined?'change_refused':error instanceof WorkforceAccessError?'historical_employee_unknown':movementImportRefusal(error);

/** What a chunk of employees shares while its transaction holds the Access lock and the type catalogue. */
export type HistoricalChunkReads={types:Map<string,{behaviour:string;label:string|null}>;
 /** The companies this user may import movements for, read once while the Access lock is held, so they stay true. */
 companyIds:ReadonlySet<string>};
/** The type's name in the recorded item's label: the one from Movement Settings, otherwise the shipped kind in words. */
const typeName=(kind:string,label:string|null)=>label??kind.replace(/([a-z])([A-Z])/g,'$1 $2').replace(/^./,c=>c.toUpperCase());
async function chunkReadsTx(tx:Tx,ctx:SessionContext):Promise<HistoricalChunkReads>{
 return{types:new Map((await activeMovementEventTypeChoicesTx(tx,ctx.tenantId)).map(type=>[type.code,{behaviour:type.behaviourKind,label:type.label}])),
  companyIds:new Set((await movementImportCompaniesTx(tx,ctx)).map(company=>company.id))};
}
/** A check's chunk: the session limits and shared locks. It writes nothing, so it never waits behind or blocks readers. */
export async function beginHistoricalCheckTx(tx:Tx,ctx:SessionContext){await movementImportLimitsTx(tx);await lockAccessConfigurationReadTx(tx,ctx.tenantId);await lockMovementTypeCatalogueTx(tx,ctx.tenantId);return chunkReadsTx(tx,ctx);}
/** A commit's chunk: the same limits and locks, as an ordinary writer (shared Access; each employee has its own lock). */
export async function beginHistoricalCommitTx(tx:Tx,ctx:SessionContext){await movementImportLimitsTx(tx);await lockAccessConfigurationTx(tx,ctx.tenantId);await lockMovementTypeCatalogueTx(tx,ctx.tenantId);return chunkReadsTx(tx,ctx);}

type SubjectFacts={name:string;companyId:string;hiredOn:string;ended:string|null};
/** One statement: who the employee is and whether this user may import for them now (in a company they may import for, and
 * the same Workforce questions as every Movement import). No row, or not allowed: the employee is not found. */
async function subjectFactsTx(tx:Tx,ctx:SessionContext,subject:HistoricalSubject,reads:HistoricalChunkReads):Promise<SubjectFacts>{
 const [row]=await tx.execute<{name:string;company_id:string;hired_on:string;ended:string|null;allowed:boolean}>(sql`select p.full_name as name,e.company_id::text as company_id,e.hired_on::text as hired_on,
   least(e.resignation_date,e.last_working_date,e.terminated_on)::text as ended,
   app.access_workforce_employment(e.id,'workforce.view') and app.access_workforce_employment(e.id,'workforce.maintain') as allowed
  from employment e join person p on p.id=e.person_id and p.tenant_id=e.tenant_id where e.id=${subject.employmentId}::uuid and e.tenant_id=${ctx.tenantId}::uuid`);
 if(!row||row.allowed!==true||!reads.companyIds.has(row.company_id))throw new WorkforceAccessError();
 return{name:row.name,companyId:row.company_id,hiredOn:row.hired_on,ended:row.ended};
}
type Decision={record:MovementImportRecord;row:MovementImportRow;write?:{type:string;label:string;effectiveDate:string;given:HistoricalGiven;pay:HistoricalPay}};
/** Every row's outcome, in file order, from facts read once. The check and the commit decide with this same function; a
 * commit names the reviewed rows, and only those can be written (or stand for a later row with the same type and date). */
function decideRows(records:readonly MovementImportRecord[],facts:SubjectFacts,onRecord:ReadonlySet<string>,types:HistoricalChunkReads['types'],payAccess:boolean,today:string,chosen?:readonly number[]):Decision[]{
 const taken=new Set<string>();
 return records.map((record):Decision=>{
  const refused=(error:string):Decision=>({record,row:rowOf(record,{status:'invalid',errors:[...record.errors,error]})});
  const skipped=(why:NonNullable<MovementHistoricalRowResult['skipped']>,named:MovementHistoricalRowResult={}):Decision=>({record,row:rowOf(record,{historical:{skipped:why,...named}})});
  if(record.errors.length)return{record,row:rowOf(record,{status:'invalid'})};
  if(record.hired)return skipped('hired');
  const kind=record.cells.kind??'',type=types.get(kind),date=dayOf(record);
  if(!type)return refused('historical_type_unknown');
  if(!date)return refused('historical_date_invalid');
  if(date>today)return refused('historical_date_future');
  if(date<facts.hiredOn&&type.behaviour!=='historicalHire')return refused('historical_before_join_date:'+facts.hiredOn);
  const key=movementEventKey(kind,date);
  const named={behaviour:type.behaviour,...(type.label?{typeLabel:type.label}:{})};
  if(onRecord.has(key))return skipped('recorded',named);
  if(taken.has(key))return skipped('repeated',named);
  if(chosen&&!chosen.includes(record.row))return{record,row:rowOf(record)};
  taken.add(key);
  const sorted=sortHistoricalCells(record.historical??{},type.behaviour,payAccess);
  const given=MOVEMENT_WIDE_KEYS.flatMap(column=>{const value=(sorted.given as Partial<Record<MovementWideColumn,string>>)[column];return value===undefined?[]:[{column,value}];});
  const payKept=Object.keys(sorted.pay) as MovementWideColumn[];
  const historical:MovementHistoricalRowResult={...(given.length?{given}:{}),...(payKept.length?{payKept}:{}),...(sorted.ignored.length?{ignored:sorted.ignored}:{}),...(sorted.blank.length?{blank:sorted.blank}:{}),
   ...(sorted.payNotUsable.length?{payNotUsable:sorted.payNotUsable}:{}),...(sorted.payWithheld?{payWithheld:true as const}:{}),...(facts.ended&&date>facts.ended?{afterExit:facts.ended}:{}),...named};
  return{record,row:rowOf(record,{status:'valid',historical}),write:{type:kind,label:typeName(kind,type.label),effectiveDate:date,given:sorted.given,pay:sorted.pay}};
 });
}
/** What the review is bound to: the file, the user, this employee in this company, what each type means and, when a row
 * carries pay, whether pay is kept. Another event, a closed month or a deleted record does not make it stale: the
 * commit decides every row again. */
function fingerprintOf(ctx:SessionContext,inputHash:string,group:HistoricalGroup,facts:SubjectFacts,types:HistoricalChunkReads['types'],payAccess:boolean|null){
 const kinds=[...new Set(group.records.map(record=>record.cells.kind??''))].sort().map(kind=>[kind,types.get(kind)?.behaviour??null]);
 return movementImportDigest({historicalRecords:true,tenant:ctx.tenantId,user:ctx.userId??null,inputHash,key:group.key,employment:group.subject!.employmentId,company:facts.companyId,kinds,payAccess});
}
/** Whether pay figures of this employee's rows may be kept; null when no row carries one (nothing is asked). */
async function payAccessTx(tx:Tx,group:HistoricalGroup,facts:SubjectFacts,types:HistoricalChunkReads['types']):Promise<boolean|null>{
 const carries=group.records.some(record=>{const type=types.get(record.cells.kind??'');return !!type&&!record.errors.length&&!record.hired&&hasPayCell(record,type.behaviour);});
 return carries?canWriteMovementHistoryPayTx(tx,group.subject!.employmentId,[facts.companyId]):null;
}
/** One employee of a check: facts, live events and pay access read once, then every row decided. Nothing is written. */
export async function checkHistoricalEmployeeTx(tx:Tx,ctx:SessionContext,group:HistoricalGroup,inputHash:string,reads:HistoricalChunkReads,isTransient:(error:unknown)=>boolean=()=>false):Promise<MovementImportEmployee>{
 const unchecked=historicalUncheckedEmployee(group);if(unchecked)return unchecked;
 try{
  return await tx.transaction(async read=>{
   const facts=await subjectFactsTx(read,ctx,group.subject!,reads),payAccess=await payAccessTx(read,group,facts,reads.types);
   const decisions=decideRows(group.records,facts,await movementEventKeysTx(read,ctx,group.subject!.employmentId),reads.types,payAccess===true,todayInKualaLumpur());
   return employeeOf(group,decisions.map(decision=>decision.row),facts.name,decisions.some(decision=>decision.write)?fingerprintOf(ctx,inputHash,group,facts,reads.types,payAccess):null);
  });
 }catch(error){
  if(isTransient(error))throw error;
  return historicalCheckRefusedEmployee(group,error);
 }
}

/** What a check settles before its first employee: the file's rows by employee, or the file's own refusals. */
export async function planHistoricalCheck(ctx:SessionContext,p:{records:MovementImportRecord[];sourceHash:string}){
 assertAdmin(ctx);const fileErrors=movementRecordLimits(p.records);
 const inputHash=movementInputHash({csv:'',records:p.records,sourceHash:p.sourceHash,historicalRecords:true}),selection=p.records.map(record=>record.row);
 return{inputHash,selection,fileErrors,groups:fileErrors.length?[]:await historicalGroups(ctx,p.records)};
}
export function historicalPreview(planned:{inputHash:string;selection:number[];fileErrors:string[]},employees:MovementImportEmployee[]):MovementImportPreview{
 return movementCheckCounts({inputHash:planned.inputHash,selection:planned.selection,fileErrors:planned.fileErrors,employees,excluded:0,valid:0,historicalRecords:true});
}
/** The synchronous check (the background one is core/movement-import-check-worker.ts, with the same parts). */
export async function previewHistoricalImport(ctx:SessionContext,p:{records:MovementImportRecord[];sourceHash:string}):Promise<MovementImportPreview>{
 const planned=await planHistoricalCheck(ctx,p),employees:MovementImportEmployee[]=[];
 for(const group of planned.groups)employees.push(historicalUncheckedEmployee(group)??await withTenant(ctx,async tx=>checkHistoricalEmployeeTx(tx,ctx,group,planned.inputHash,await beginHistoricalCheckTx(tx,ctx))));
 return historicalPreview(planned,employees);
}

/** What a commit saves: the file read again as historical records, the reviewed ready rows of the chosen employees and
 * their fingerprints. Built from the attempt's sealed plan alone (core/movement-import-history.ts). */
export type HistoricalCommitInput={records:MovementImportRecord[];sourceHash:string;inputHash:string;fingerprints:Record<string,string>;selection:number[];
 /** Rows the reviewed check cannot record, and ready rows of employees that were not chosen: they need the box ticked. */
 leftOut:number;acknowledgeExcluded:boolean;attemptId:string};
export async function planHistoricalCommit(ctx:SessionContext,p:HistoricalCommitInput):Promise<{total:number;selection:number[];groups:HistoricalGroup[]}>{
 const planned=await planHistoricalCheck(ctx,p);
 if(planned.fileErrors.length)throw new Error(planned.fileErrors.join('; '));
 if(planned.inputHash!==p.inputHash)throw new Error('historical_check_again');
 if(!p.selection.length||p.selection.some(row=>!planned.selection.includes(row)))throw new Error('historical_select_rows');
 if(p.leftOut>0&&p.acknowledgeExcluded!==true)throw new Error('historical_confirm_left_out');
 return{total:p.records.length,selection:p.selection,groups:planned.groups};
}
export type HistoricalCommitEmployee={group:HistoricalGroup;selection:number[];inputHash:string;fingerprint:string|undefined;attemptId:string};
/** An employee none of whose rows were chosen: the rows as read, nothing written. Null when there are rows to save. */
export function historicalExcludedEmployee(c:Pick<HistoricalCommitEmployee,'group'|'selection'>):MovementImportEmployee|null{
 return c.group.records.some(record=>c.selection.includes(record.row))?null:employeeOf(c.group,c.group.records.map(record=>rowOf(record)));
}
const outcomeOf=(employee:MovementImportEmployee):MovementEmployeeOutcome=>{
 const imported=employee.rows.filter(row=>row.status==='imported').length,failed=employee.rows.filter(row=>row.status==='failed').length;
 return imported?{employee,status:'imported',count:imported}:failed?{employee,status:'failed',count:failed}:{employee,status:'excluded',count:0};
};
/** An employee whose commit never ran to an outcome, or whose savepoint was refused: its chosen rows failed, nothing kept. */
export function historicalRefusedEmployee(c:Pick<HistoricalCommitEmployee,'group'|'selection'>,error?:unknown,name:string|null=null):MovementEmployeeOutcome{
 return outcomeOf(employeeOf(c.group,c.group.records.map(record=>rowOf(record,c.selection.includes(record.row)?{status:'failed',errors:[refusalOf(error)]}:{})),name));
}
/**
 * One employee's historical records. `run` opens the employee's own atomic unit (a savepoint of the chunk, or a
 * transaction) in which the caller already holds the session limits and the shared locks. Under the employee's lock the
 * access, the facts, the pay access and the live events are read again and every chosen row is decided again: one that
 * is now on record is skipped, one that is no longer possible is reported, and the others are saved.
 */
export async function commitHistoricalEmployee(ctx:SessionContext,c:HistoricalCommitEmployee,run:(body:(tx:Tx,reads:HistoricalChunkReads)=>Promise<MovementImportEmployee>)=>Promise<MovementImportEmployee>,isTransient:(error:unknown)=>boolean=()=>false):Promise<MovementEmployeeOutcome>{
 const {group,selection}=c,excluded=historicalExcludedEmployee(c);if(excluded)return{employee:excluded,status:'excluded',count:0};
 const held:{name:string|null}={name:null};
 try{
  return outcomeOf(await run(async(tx,reads)=>{
   if(!group.subject)throw new WorkforceAccessError();
   const employmentId=group.subject.employmentId;
   await assertWorkforceEmploymentTx(tx,ctx,employmentId,'maintain');
   await lockEmploymentStatutoryOwnerTx(tx,employmentId);await tx.select({id:employment.id}).from(employment).where(eq(employment.id,employmentId)).for('update');
   const facts=await subjectFactsTx(tx,ctx,group.subject,reads);held.name=facts.name;
   const payAccess=await payAccessTx(tx,group,facts,reads.types);
   if(!c.fingerprint||fingerprintOf(ctx,c.inputHash,group,facts,reads.types,payAccess)!==c.fingerprint)throw new Error('historical_check_again');
   const decisions=decideRows(group.records,facts,await movementEventKeysTx(tx,ctx,employmentId),reads.types,payAccess===true,todayInKualaLumpur(),selection);
   const written:{decision:Decision;id:string}[]=[];
   // Oldest first, so the ledger order of the new records follows their dates.
   for(const decision of decisions.filter(d=>d.write).sort((a,b)=>a.write!.effectiveDate.localeCompare(b.write!.effectiveDate)||a.record.row-b.record.row)){
    const {type,label,effectiveDate,given,pay}=decision.write!,row=decision.record.source?.row??decision.record.row;
    const id=await recordHistoricalMovementTx(tx,ctx,{employmentId,companyId:facts.companyId,type,effectiveDate,given,pay,mark:{attemptId:c.attemptId,row}});
    const state:MovementImportItemState={employeeCode:group.records[0].employeeCode,eventType:type,eventLabel:label,effectiveDate,sourceRows:decision.record.sourceRows??[row],movementId:id,values:{},historical:true};
    await recordImportItemTx(tx,ctx,{attemptId:c.attemptId,companyId:facts.companyId,employmentId,itemKey:`${decision.record.row}|${id}`,label:`${state.employeeCode} · ${facts.name} · ${label} · ${effectiveDate}`,ordinal:decision.record.row,status:'applied',before:{...state,movementId:null},after:{...state,sequence:written.length}});
    written.push({decision,id});
   }
   if(written.length)await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'movement-import',aggregateId:c.attemptId,eventType:'movement-import.employee.applied',actor:actorOf(ctx),subjectEmploymentId:employmentId,
    payload:{companyId:facts.companyId,historicalRecords:true,eventCount:written.length,sourceRows:written.map(({decision})=>({key:decision.record.row,sheet:decision.record.source?.sheet??'CSV',row:decision.record.source?.row??decision.record.row})),eventTypes:[...new Set(written.map(({decision})=>decision.write!.type))]}});
   // A reviewed row that can no longer be recorded failed; one the check already refused was left out, with its reason.
   return employeeOf(group,decisions.map(({record,row,write})=>write?{...row,status:'imported' as const}:row.status==='invalid'?{...row,status:selection.includes(record.row)?'failed' as const:'excluded' as const}:row),facts.name,c.fingerprint);
  }));
 }catch(error){
  if(isTransient(error))throw error;
  return historicalRefusedEmployee(c,error,held.name);
 }
}
/** The finished import from its employees in file order: the counts are rows, because each row stands alone. */
export function historicalImportResult(attemptId:string,employees:MovementImportEmployee[]):MovementImportResult{
 const rows=employees.flatMap(employee=>employee.rows),count=(status:MovementImportRow['status'])=>rows.filter(row=>row.status===status).length;
 const imported=count('imported'),failed=count('failed');
 return{employees,imported,failed,excluded:rows.length-imported-failed,byEventType:movementCommitCounts(employees),batchId:attemptId,attemptId,historicalRecords:true};
}
/** The synchronous commit (the background one is core/movement-import-worker.ts, with the same parts). */
export async function commitHistoricalImport(ctx:SessionContext,p:HistoricalCommitInput):Promise<MovementImportResult>{
 const plan=await planHistoricalCommit(ctx,p),employees:MovementImportEmployee[]=[];
 for(const group of plan.groups){
  const outcome=await commitHistoricalEmployee(ctx,{group,selection:plan.selection,inputHash:p.inputHash,fingerprint:p.fingerprints[group.key],attemptId:p.attemptId},body=>withTenant(ctx,async tx=>body(tx,await beginHistoricalCommitTx(tx,ctx))));
  employees.push(outcome.employee);
 }
 return historicalImportResult(p.attemptId,employees);
}
