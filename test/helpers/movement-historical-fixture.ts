/**
 * Board 8753bcbc — fictional fixtures of the "Historical records only" Movement import: the version 6 file (one row per
 * movement), a check, its save, and everything a historical record must leave exactly as it was.
 */
import {asc,eq,sql} from 'drizzle-orm';
import type {SessionContext} from '../../db/client';
import * as s from '../../db/schema';
import {hireEmployee} from '../../core/org';
import {setCompensation} from '../../core/comp';
import {movementHistory} from '../../core/movement';
import {confirmMovementUpload,previewMovementUpload} from '../../core/movement-import-history';
import type {MovementImportPreview,MovementImportRow} from '../../lib/movement-import-contract';
import {toCsv} from '../../lib/csv';
import {todayInKualaLumpur} from '../../lib/hr-date';
import {personnelImportLabelResolvers} from '../../lib/personnel-import-labels.server';
import {owner,type Base} from '../harness';

export const resolve=personnelImportLabelResolvers[0];
export const day=(offset:number)=>new Date(Date.parse(todayInKualaLumpur()+'T00:00:00Z')+offset*86400000).toISOString().slice(0,10);
const MONTHS=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
export const dmy=(iso:string)=>`${iso.slice(8,10)}-${MONTHS[Number(iso.slice(5,7))-1]}-${iso.slice(0,4)}`;
/** The version 6 captions in the file's order, written out (not read from the module under test). */
export const HEADER=['Employee ID','Employee Name (Optional)','Effective Date','Movement Type','Company','Business Unit','Department','Position','Job Grade','Employment Type',
 'Division','Branch','Region','Line','Section','Team','Base','Category','Group Join Date (First Hired)','Join Date','Probation Period — Value','Probation Period — Unit',
 'Extended Probation Period — Value','Extended Probation Period — Unit','Confirmation Date','Notice Before Confirmation — Value','Notice Before Confirmation — Unit',
 'Notice After Confirmation — Value','Notice After Confirmation — Unit','Tender Resignation Date','Resignation Date','Last Working Date','Direct Superior','Basic salary','Pay Mode',
 'Payment Method','Currency','Payment Term','Rate (per day) / (per hours)','Work Location','Termination Reason','Contract End Date','Remarks'];
/** The same row as the templates printed it before the wording of item 6d246b0b: "Event Type". */
export const EARLIER_HEADER=HEADER.map(caption=>caption==='Movement Type'?'Event Type':caption);
/** One movement: Employee ID, Effective Date, type and the named columns; every other cell blank. */
export const line=(code:string,date:string,type:string,cells:Record<string,string>={})=>{
 for(const caption of Object.keys(cells))if(!HEADER.includes(caption))throw new Error('unknown caption '+caption);
 return HEADER.map(caption=>({'Employee ID':code,'Effective Date':date,'Movement Type':type,...cells} as Record<string,string>)[caption]??'');
};
export const csv=(rows:string[][],header:readonly string[]=HEADER)=>Buffer.from(toCsv([[...header],...rows]));
/** The same file as a spreadsheet program writes it: toCsv puts an apostrophe before a formula, and an old system does not. */
export const rawCsv=(rows:string[][])=>Buffer.from([HEADER,...rows].map(cells=>cells.map(cell=>`"${cell.replace(/"/g,'""')}"`).join(',')).join('\r\n')+'\r\n');
export type Checked={attemptId:string;previewHash:string;preview:MovementImportPreview};
export const checkHistorical=(ctx:SessionContext,rows:string[][],name='old-system-movements.csv',header:readonly string[]=HEADER):Promise<Checked>=>previewMovementUpload(ctx,{name,content:csv(rows,header),resolve,historicalRecords:true});
export const checkOrdinary=(ctx:SessionContext,rows:string[][],replaceHistory=false):Promise<Checked>=>previewMovementUpload(ctx,{name:'movements.csv',content:csv(rows),resolve,...(replaceHistory?{replaceHistory:true}:{})});
export const keysOf=(preview:MovementImportPreview)=>preview.employees.filter(e=>e.fingerprint).map(e=>e.key!);
export const save=(ctx:SessionContext,checked:Checked,extra:Partial<Parameters<typeof confirmMovementUpload>[1]>={})=>
 confirmMovementUpload(ctx,{attemptId:checked.attemptId,previewHash:checked.previewHash,employees:keysOf(checked.preview),acknowledgeExcluded:true,resolve,...extra});
export const rowsOf=(result:{employees:{rows:MovementImportRow[]}[]})=>result.employees.flatMap(e=>e.rows).sort((a,b)=>a.row-b.row);
/** [type, status, skipped, errors] of every row, in file order. */
export const outcome=(result:{employees:{rows:MovementImportRow[]}[]})=>rowsOf(result).map(row=>[row.eventType,row.status,row.historical?.skipped??null,row.errors]);
export const historyOf=async(ctx:SessionContext,employmentId:string)=>(await movementHistory(ctx,employmentId)).filter(row=>row.kind!=='hired'&&!row.reversed).sort((a,b)=>a.effectiveDate.localeCompare(b.effectiveDate)||a.kind.localeCompare(b.kind));
export const recorded=async(ctx:SessionContext,employmentId:string)=>(await historyOf(ctx,employmentId)).filter(row=>row.historicalImport);

export async function hire(ctx:SessionContext,b:Base,code:string,hiredOn=day(-900),salary=3000){
 const {employmentId}=await hireEmployee(ctx,{person:{fullName:'Fictional '+code,primaryEmail:`${code.toLowerCase()}@example.test`},companyId:b.companyId,departmentId:b.deptA,positionId:b.positionId,employmentType:'full_time',hiredOn,employeeCode:code,grantLeaveTypes:[{id:b.annualLeaveTypeId,code:'ANNUAL'}]});
 await setCompensation(ctx,{employmentId:employmentId as string,basicSalary:salary,effectiveFrom:hiredOn});
 return employmentId as string;
}
export async function closedPayrollFor(b:Base,employmentId:string,period:string){
 const [existing]=await owner.db.select({id:s.payrollBatch.id}).from(s.payrollBatch).where(sql`${s.payrollBatch.companyId}=${b.companyId}::uuid and ${s.payrollBatch.payPeriod}=${period}`).limit(1);
 let batchId=existing?.id;
 if(!batchId){
  const [pp]=await owner.db.insert(s.payPeriod).values({tenantId:b.tenantId,companyId:b.companyId,period,status:'closed'}).returning({id:s.payPeriod.id});
  [{id:batchId}]=await owner.db.insert(s.payrollBatch).values({tenantId:b.tenantId,companyId:b.companyId,payPeriodId:pp.id,payPeriod:period,batchDate:period+'-25',status:'closed'}).returning({id:s.payrollBatch.id});
 }
 await owner.db.insert(s.payslip).values({tenantId:b.tenantId,batchId:batchId!,employmentId,basicSalary:'3000.00',grossPay:'3000.00',statutory:{},totalDeductions:'0.00',netPay:'3000.00',employerCost:'3000.00'});
}
/** What an import writes for itself: the ledger, the attempt, its jobs (and the worker's sign of life) and the pay store. The ledger puts one row per
 * event of any kind on the notification dispatcher's queue; that no notification follows is its own test. */
const IMPORT_OWN=/^(?:public\.(?:domain_event|notification_event_processing|import_attempt|import_attempt_item|import_attempt_event|bulk_job|bulk_job_step|bulk_job_worker|audit_chain[a-z_]*)|app\.(?:movement_history_pay_evidence|bulk_job_seal|bulk_job_step_seal))$/;
/** EVERY other table of the database as a row count and a digest of its rows. Compared before and after, it proves that a
 * historical record changed no employment, assignment, pay, reporting line, leave, payroll, letter, notification or
 * anything else, including a table nobody thought of. The two connections' own bookkeeping is not in a table. */
export async function everythingElse():Promise<Record<string,string>>{
 const tables=(await owner.client<{name:string}[]>`select format('%I.%I',n.nspname,c.relname) as name from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','app') and c.relkind='r' order by 1`).map(r=>r.name).filter(name=>!IMPORT_OWN.test(name));
 if(tables.length<200)throw new Error('the database looks empty');
 const out:Record<string,string>={};
 for(let i=0;i<tables.length;i+=80){
  const rows=await owner.client.unsafe<{name:string;rows:number;digest:string}[]>(tables.slice(i,i+80).map(name=>`select '${name}' as name,count(*)::int as rows,md5(coalesce(string_agg(t::text,E'\\n' order by t::text),'')) as digest from ${name} t`).join(' union all '));
  for(const row of rows)out[row.name]=`${row.rows}|${row.digest}`;
 }
 return out;
}
export const eventsOf=(employmentId:string)=>owner.db.select({eventType:s.domainEvent.eventType,payload:s.domainEvent.payload,id:s.domainEvent.id}).from(s.domainEvent).where(eq(s.domainEvent.subjectEmploymentId,employmentId)).orderBy(asc(s.domainEvent.sequence));
