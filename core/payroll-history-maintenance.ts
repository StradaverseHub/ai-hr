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
import type {PayrollHistoryMaintenanceRequest,PayrollHistoryMaintenancePreview} from '../lib/payroll-history-maintenance';
const reason=z.string().trim().min(1).max(2000),reference={version:z.literal(1),recordId:z.uuid(),expectedRevisionId:z.uuid(),reason};
export const payrollHistoryMaintenanceRequestSchema=z.discriminatedUnion('operation',[
 z.object({...reference,operation:z.literal('edit'),items:z.array(z.object({key:z.string().min(1).max(200),amount:z.string().regex(/^\d+(?:\.\d{1,2})?$/)}).strict()).min(1).max(1000)}).strict(),
 z.object({...reference,operation:z.literal('remove_items'),itemKeys:z.array(z.string().min(1).max(200)).min(1).max(1000)}).strict(),
 // 02e2e6f6 — `scope` limits a Revert to one company, payroll period and pay cycle of the import.
 z.object({version:z.literal(1),operation:z.literal('remove_batch'),attemptId:z.uuid(),reason,
  scope:z.object({companyId:z.uuid(),period:z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])$/),cycleId:z.uuid()}).strict().optional()}).strict(),
]);
function fail(message:string):never{throw new PayrollHistoryRevisionError(message);}
/** 02e2e6f6 — the audit event of a Revert limited to one company, payroll period and pay cycle of an import. */
export const PAYROLL_HISTORY_SCOPE_REVERTED='payroll-history-import.scope-reverted';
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
   const [source]=await tx.select({id:attempt.id,companyIds:attempt.companyIds}).from(attempt).where(eq(attempt.id,request.attemptId));if(!source)fail('This import batch is unavailable in your current scope.');
   // 02e2e6f6 — a scoped Revert needs the permission for its one company only; the whole import, for every company in it.
   const scope=request.scope,revertCompanies=scope?[scope.companyId]:source.companyIds;
   if(scope&&!source.companyIds.includes(scope.companyId))fail('This import has no records for this company, period and pay cycle.');
   const permissions=await personnelFormulaPermissionsTx(tx,ctx,revertCompanies,['payroll.history.revert']);if(revertCompanies.some(id=>!permissions.get('payroll.history.revert')?.has(id)))fail('Payroll history removal permission is unavailable for a company in this batch.');
   const confirmed=await tx.select({id:event.id,kind:event.kind}).from(event).where(and(eq(event.attemptId,source.id),inArray(event.kind,['confirmed','reverted'])));if(!confirmed.some(row=>row.kind==='confirmed'))fail('This batch has no accepted import to remove.');
   if(scope){
    // Each import is reverted once: as a whole, or once per company, period and pay cycle.
    if(confirmed.some(row=>row.kind==='reverted'))fail('This import has already been reverted.');
    const [prior]=await tx.select({id:domainEvent.id}).from(domainEvent).where(and(eq(domainEvent.aggregateType,'payroll-history-import'),eq(domainEvent.aggregateId,source.id),
     eq(domainEvent.eventType,PAYROLL_HISTORY_SCOPE_REVERTED),sql`${domainEvent.payload}->'scope'=${JSON.stringify(scope)}::jsonb`)).limit(1);
    if(prior)fail('This import has already been reverted for this company, period and pay cycle.');
   }else{
    // A whole-import Revert after part of it was reverted on Payroll Process would revert those records twice.
    const [partial]=await tx.select({id:domainEvent.id}).from(domainEvent).where(and(eq(domainEvent.aggregateType,'payroll-history-import'),eq(domainEvent.aggregateId,source.id),eq(domainEvent.eventType,PAYROLL_HISTORY_SCOPE_REVERTED))).limit(1);
    if(partial)fail('Part of this import has already been reverted on Payroll Process. Revert the rest there, one company, period and pay cycle at a time.');
   }
   const ids=await tx.selectDistinct({id:revision.recordId}).from(revision).where(eq(revision.attemptId,source.id));
   records=ids.length?await tx.select().from(record).where(and(inArray(record.id,ids.map(row=>row.id)),scope?and(eq(record.companyId,scope.companyId),eq(record.period,scope.period),eq(record.cycleId,scope.cycleId)):undefined)):[];
   if(scope&&!records.length)fail('This import has no records for this company, period and pay cycle.');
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
