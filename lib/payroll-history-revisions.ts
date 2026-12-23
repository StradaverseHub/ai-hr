export class PayrollHistoryRevisionError extends Error{constructor(message:string){super(message);this.name='PayrollHistoryRevisionError';}}
/** Import provenance is immutable evidence. Effective money remains in the canonical payslip rows. */
export type ImportedPayrollValues = {
 basicSalary:string;allowance:string;overtimePay:string;bonus:string;grossPay:string;
 statutory:Record<string,unknown>;otherDeductions:string;totalDeductions:string;netPay:string;employerCost:string;
};
export type HistoryRevisionRow = {
 companyId:string;companyName:string;currency:string|null;employmentId:string;employeeNo:string;period:string;cycleId:string;cycleName:string;
 rowNums:number[];operation:'create'|'replace'|'unchanged'|'invalid';reasons:string[];
 recordId:string|null;expectedRevisionId:string|null;expectedSnapshotId:string|null;
 values:ImportedPayrollValues|null;beforeValues:ImportedPayrollValues|null;valueHash:string|null;overwrite:boolean;
 /** d28501b8 — the DOE codes the month's lines used, and whether payroll run or reported in AIHR holds it.
  *  Optional: plans saved before d28501b8 carry neither. */
 codes?:string[];protected?:boolean;
 /** d28501b8 r2 — who the row is, what the overwrite would replace, and what has already gone out from it.
  *  `warnings` must be acknowledged before a replacement is applied; they never block it. */
 employeeName?:string|null;overwriteSource?:'processed'|'imported'|null;expectedOrdinaryPayslipId?:string|null;warnings?:string[];
 /** Board 154511c4 — the employee's dated history puts them in another company for this month (shown, not blocking). */
 otherCompany?:boolean;
 itemChanges?:{key:string;code:string;label:string;before:string|null;after:string|null;operation:'add'|'change'|'keep'|'remove'|'restore';laterCorrection?:boolean}[];
 impact?:import('./payroll-history-maintenance').PayrollHistoryMaintenanceImpact[];
 withdrawal?:boolean;restoreSnapshotId?:string|null;maintenanceMode?:NonNullable<HistoryRevisionPlan['maintenance']>['mode'];maintenanceReason?:string;
 /** 22 Dec 2026 — a full revert that returns the employee to the AIHR run their kept copy was taken from: `values` are
  *  what that run holds for them now (null when it holds nothing yet), not the copy. */
 returnsToRun?:{batchId:string};
 contributions?:import('./payroll-history-maintenance-lineage').HistoryContributionState;
 detachedNativeBaseline?:import('./payroll-history-native-baseline').DetachedNativeHistoryBaseline;
 /** Board 6a93d02e — the row overwrites a payroll run that is CLOSED in Payroll. The issued payslip is kept as issued
  *  (adopted into history); the import becomes the month's figures for year-to-date, tax and EA. Confirming needs a
  *  reason and an explicit acknowledgement (server-enforced). */
 closedTarget?:{batchId:string;closedOn:string|null;statutoryFiles:string[]};
};
/** Board 6a93d02e — Pay Item level counts of a plan's applied rows (the result screen and the import log). */
export type HistoryItemCounts={updated:number;added:number;removed:number;unchanged:number};
export function historyItemCounts(rows:readonly Pick<HistoryRevisionRow,'itemChanges'|'operation'>[]):HistoryItemCounts{
 const counts:HistoryItemCounts={updated:0,added:0,removed:0,unchanged:0};
 for(const row of rows){if(row.operation==='invalid')continue;for(const item of row.itemChanges??[]){
  if(item.operation==='add')counts.added++;else if(item.operation==='remove')counts.removed++;else if(item.operation==='keep')counts.unchanged++;else counts.updated++;}}
 return counts;
}
/** Board 6a93d02e — the acknowledgement a confirm over closed months carries. */
export type HistoryClosedMonthsAcknowledgement={acknowledged:boolean;reason:string};
export const HISTORY_CLOSED_REASON_MAX=2000;
/** The identity a replacement is ticked by on the screen and confirmed by on the server. */
export const historyRecordKey=(row:Pick<HistoryRevisionRow,'companyId'|'employmentId'|'period'|'cycleId'>)=>[row.companyId,row.employmentId,row.period,row.cycleId].join(':');
export type HistoryRevisionPlan = {version:1;rows:HistoryRevisionRow[];issues:{rowNum:number;reason:string}[];
 maintenance?:{version:1;mode:'replace'|'update_listed'|'edit'|'remove_items'|'remove_batch';reason:string;request?:import('./payroll-history-maintenance').PayrollHistoryMaintenanceRequest};
 counts:{created:number;replaced:number;unchanged:number;invalid:number};companyIds:string[];sourceHash:string;previewHash:string};
export type HistoryRevisionChange = {recordId:string;revisionId:string;previousRevisionId:string|null;snapshotId:string|null};
