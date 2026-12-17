import {PayrollHistoryRevisionError} from '../lib/payroll-history-revisions';
/** Authorised item/edit/removal previews on the existing immutable import attempt and staged writer. */
import {and,eq,inArray,sql} from 'drizzle-orm';
import {z} from 'zod';
import {withTenant,type SessionContext,type Tx} from '../db/client';
import {payrollHistoryImportRecord as record,payrollHistoryImportRevision as revision,payrollHistoryImportAttempt as attempt,payrollHistoryImportEvent as event,domainEvent} from '../db/schema';
import {assertModuleGate} from './module-gate';
import {personnelFormulaPermissionsTx} from './pay-formula-personnel-permissions';
import {toCsv} from '../lib/csv';
import {PAYROLL_HISTORY_HEADERS} from '../lib/payroll-history-import-schema';
import {historyRevertTargets,historyRevertMonthScope,HISTORY_REVERT_EMPLOYEE_LIMIT,type PayrollHistoryMaintenanceRequest,type PayrollHistoryMaintenancePreview,type PayrollHistoryRevertScope} from '../lib/payroll-history-maintenance';
const isSameScope=(value:unknown,scope:Omit<PayrollHistoryRevertScope,'employmentIds'>)=>!!value&&typeof value==='object'&&(value as Record<string,unknown>).companyId===scope.companyId&&(value as Record<string,unknown>).period===scope.period&&(value as Record<string,unknown>).cycleId===scope.cycleId;
const reason=z.string().trim().min(1).max(2000),reference={version:z.literal(1),recordId:z.uuid(),expectedRevisionId:z.uuid(),reason};
export const payrollHistoryMaintenanceRequestSchema=z.discriminatedUnion('operation',[
 z.object({...reference,operation:z.literal('edit'),items:z.array(z.object({key:z.string().min(1).max(200),amount:z.string().regex(/^\d+(?:\.\d{1,2})?$/)}).strict()).min(1).max(1000)}).strict(),
 z.object({...reference,operation:z.literal('remove_items'),itemKeys:z.array(z.string().min(1).max(200)).min(1).max(1000)}).strict(),
 // 02e2e6f6 — `scope` limits a Revert to one company, payroll period and pay cycle of the import.
 z.object({version:z.literal(1),operation:z.literal('remove_batch'),attemptId:z.uuid(),reason,
  scope:z.object({companyId:z.uuid(),period:z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])$/),cycleId:z.uuid(),
   // 2c3ed4c6 — "Revert selected" in the month view: only these employees' imported results of the month and cycle.
   employmentIds:z.array(z.uuid()).min(1).max(HISTORY_REVERT_EMPLOYEE_LIMIT).refine(ids=>new Set(ids).size===ids.length,{message:'Choose each employee once.'}).optional()}).strict().optional(),
  // 02e2e6f6 — the other imports of the same combined row, reverted with `attemptId` in one removal (scoped only).
  alsoAttemptIds:z.array(z.uuid()).min(1).max(199).optional()}).strict()
  .refine(value=>!value.alsoAttemptIds||!!value.scope&&new Set([value.attemptId,...value.alsoAttemptIds]).size===value.alsoAttemptIds.length+1,{message:'Choose each import once, for one company, period and pay cycle.'}),
]);
function fail(message:string):never{throw new PayrollHistoryRevisionError(message);}
/** 02e2e6f6 — the audit event of a Revert limited to one company, payroll period and pay cycle of an import. */
export const PAYROLL_HISTORY_SCOPE_REVERTED='payroll-history-import.scope-reverted';
/** 2c3ed4c6 — the audit event of a Revert of chosen employees' imported results of one company, period and pay cycle:
 * one per import, naming the employees it reverted for that import. When the import has no employee of that month and
 * cycle left, the same confirmation also records the month's scope-reverted event (the month is then fully reverted). */
export const PAYROLL_HISTORY_RECORDS_REVERTED='payroll-history-import.records-reverted';
/** 2c3ed4c6 — whether an import's record was already reverted for that import: its company, period and pay cycle
 * reverted (scope-reverted), or the employee reverted on their own (records-reverted). */
type RevertedMark={attemptId:string;scope:unknown;employmentIds:unknown};
export function historyRecordRevertedFor(marks:readonly RevertedMark[],attemptId:string,record:{companyId:string;period:string;cycleId:string;employmentId:string}){
 return marks.some(mark=>mark.attemptId===attemptId&&isSameScope(mark.scope,record)&&(mark.employmentIds===null||mark.employmentIds===undefined||(Array.isArray(mark.employmentIds)&&mark.employmentIds.includes(record.employmentId))));
}
export async function previewPayrollHistoryMaintenance(ctx:SessionContext,input:PayrollHistoryMaintenanceRequest):Promise<PayrollHistoryMaintenancePreview>{
 return previewPayrollHistoryMaintenanceOwner(ctx,input);
}
/** Canonical internal owner: preserves current principal/identity/granular permission and saved-plan checks. */
export async function previewPayrollHistoryMaintenanceTx(tx:Tx,ctx:SessionContext,input:PayrollHistoryMaintenanceRequest):Promise<PayrollHistoryMaintenancePreview>{
 return previewPayrollHistoryMaintenanceOwner(ctx,input,tx);
}
async function previewPayrollHistoryMaintenanceOwner(ctx:SessionContext,input:PayrollHistoryMaintenanceRequest,ownerTx?:Tx):Promise<PayrollHistoryMaintenancePreview>{
 assertModuleGate(ctx,'payroll');const request=payrollHistoryMaintenanceRequestSchema.parse(input);
 const identitiesTx=async(tx:Tx)=>{
  const [principal]=await tx.execute<{ok:boolean}>(sql`select app.principal_snapshot_current() as ok`);if(!ctx.userId||principal?.ok!==true)fail('Your current payroll history access is unavailable.');
  let records:typeof record.$inferSelect[];
  if(request.operation==='remove_batch'){
   // 02e2e6f6 — a scoped Revert may take several imports of one combined row: each is checked exactly as one alone, and
   // the records of all of them become the one reviewed removal (confirmed once, in one transaction, all or nothing).
   const targets=historyRevertTargets(request),scope=request.scope;
   const sources=await tx.select({id:attempt.id,companyIds:attempt.companyIds}).from(attempt).where(inArray(attempt.id,targets));
   if(sources.length!==targets.length)fail('This import batch is unavailable in your current scope.');
   // 02e2e6f6 — a scoped Revert needs the permission for its one company only; the whole import, for every company in it.
   const revertCompanies=scope?[scope.companyId]:sources[0].companyIds;
   if(scope&&sources.some(source=>!source.companyIds.includes(scope.companyId)))fail('This import has no records for this company, period and pay cycle.');
   const permissions=await personnelFormulaPermissionsTx(tx,ctx,revertCompanies,['payroll.history.revert']);if(revertCompanies.some(id=>!permissions.get('payroll.history.revert')?.has(id)))fail('Payroll history removal permission is unavailable for a company in this batch.');
   const events=await tx.select({attemptId:event.attemptId,kind:event.kind}).from(event).where(and(inArray(event.attemptId,targets),inArray(event.kind,['confirmed','reverted'])));
   if(targets.some(id=>!events.some(row=>row.attemptId===id&&row.kind==='confirmed')))fail('This batch has no accepted import to remove.');
   // 2c3ed4c6 — what each import already had reverted: a company, period and pay cycle (scope-reverted, employmentIds
   // null) or chosen employees of one (records-reverted). One read for every import chosen.
   const marks=await tx.select({attemptId:domainEvent.aggregateId,eventType:domainEvent.eventType,scope:sql<unknown>`${domainEvent.payload}->'scope'`,
    employmentIds:sql<unknown>`case when ${domainEvent.eventType}=${PAYROLL_HISTORY_RECORDS_REVERTED} then ${domainEvent.payload}->'employmentIds' end`}).from(domainEvent)
    .where(and(eq(domainEvent.aggregateType,'payroll-history-import'),inArray(domainEvent.aggregateId,targets),inArray(domainEvent.eventType,[PAYROLL_HISTORY_SCOPE_REVERTED,PAYROLL_HISTORY_RECORDS_REVERTED])));
   const month=scope?historyRevertMonthScope(scope):undefined,chosen=scope?.employmentIds;
   // Each import is reverted once: as a whole, once per company, period and pay cycle, or once per employee of one. An
   // import already reverted as a whole (including by a Revert of its remainder) is refused whatever the scope.
   if(events.some(row=>row.kind==='reverted'))fail('This import has already been reverted.');
   if(month&&marks.some(row=>row.eventType===PAYROLL_HISTORY_SCOPE_REVERTED&&isSameScope(row.scope,month)))fail('This import has already been reverted for this company, period and pay cycle.');
   const ids=await tx.selectDistinct({id:revision.recordId,attemptId:revision.attemptId}).from(revision).where(inArray(revision.attemptId,targets));
   const found=ids.length?await tx.select().from(record).where(and(inArray(record.id,[...new Set(ids.map(row=>row.id))]),month?and(eq(record.companyId,month.companyId),eq(record.period,month.period),eq(record.cycleId,month.cycleId)):undefined,
    chosen?inArray(record.employmentId,chosen):undefined)):[];
   // 2c3ed4c6 — a record every chosen import holding it has already reverted is left out, so nothing is reverted twice: a
   // whole-import Revert after part of it was reverted (a month, or chosen employees) reverts the remainder.
   const holders=new Map<string,string[]>();for(const row of ids)holders.set(row.id,[...(holders.get(row.id)??[]),row.attemptId]);
   records=found.filter(row=>(holders.get(row.id)??[]).some(attemptId=>!historyRecordRevertedFor(marks,attemptId,row)));
   if(month){
    if(chosen&&chosen.some(id=>!records.some(row=>row.employmentId===id)))fail('An employee you chose has no imported result left to revert for this company, period and pay cycle.');
    // Every import chosen still holds, unreverted, at least one of the records reverted here.
    if(!records.length||targets.some(id=>!records.some(row=>(holders.get(row.id)??[]).includes(id)&&!historyRecordRevertedFor(marks,id,row))))fail('This import has no records for this company, period and pay cycle.');
   }else if(found.length&&!records.length)fail('This import has already been reverted.');
  }else{records=await tx.select().from(record).where(eq(record.id,request.recordId));}
  if(!records.length)fail('The original history record is unavailable.');if(records.length>50000)fail('Remove this large batch through a smaller reviewed selection.');
  const permission=request.operation==='edit'?'payroll.history.import':'payroll.history.revert';
  const permitted=await personnelFormulaPermissionsTx(tx,ctx,[...new Set(records.map(row=>row.companyId))],[permission]);if(records.some(row=>!permitted.get(permission)?.has(row.companyId)))fail('Your current payroll history permission does not allow this operation.');
  const metadata: {recordId:string;companyId:string;employmentId:string;employeeNo:string;period:string;cycleId:string}[]=[];
  const ids=sql`ARRAY[${sql.join(records.map(row=>sql`${row.id}::uuid`),sql`, `)}]::uuid[]`;
  for(let offset=0;;offset+=500){const page=await tx.execute<typeof metadata[number]>(sql`select * from app.payroll_history_maintenance_identity(${ids},${offset},500)`);metadata.push(...page);if(page.length<500)break;}
  if(metadata.length!==records.length)fail('The original record identity is unavailable in your current scope.');
  return metadata.map(row=>[row.employeeNo,row.period,row.cycleId,'BASIC',row.companyId,'0.00']);
 };
 const rows=ownerTx?await identitiesTx(ownerTx):await withTenant(ctx,identitiesTx,{readOnlySnapshot:true});
 const {previewPayrollHistoryMaintenanceSource,previewPayrollHistoryMaintenanceSourceTx}=await import('./payroll-history-revisions');
 const source={name:'payroll-history-maintenance.csv',content:Buffer.from(toCsv([Array.from(PAYROLL_HISTORY_HEADERS),...rows])),maintenance:{version:1 as const,mode:request.operation,reason:request.reason,request}};
 return ownerTx?previewPayrollHistoryMaintenanceSourceTx(ownerTx,ctx,source):previewPayrollHistoryMaintenanceSource(ctx,source);
}
/** Bind compatibility Revert to its actor's actual new removal preview, never posted source/row contents. */
export async function payrollHistoryMaintenanceRevertReceipt(ctx:SessionContext,attemptId:string,previewHash:string){
 return withTenant(ctx,async tx=>{
  const [source]=await tx.execute<{id:string;plan:import('../lib/payroll-history-revisions').HistoryRevisionPlan}>(sql`select id,plan from payroll_history_import_attempt where created_by=${ctx.userId??null}::uuid and plan->>'previewHash'=${previewHash} and plan->'maintenance'->>'mode'='remove_batch' and plan->'maintenance'->'request'->>'attemptId'=${attemptId} order by created_at desc,id desc limit 1`);return source??null;
 },{readOnlySnapshot:true});
}
