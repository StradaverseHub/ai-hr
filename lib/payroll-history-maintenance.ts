/** Versioned native payroll-history maintenance contracts. Money remains decimal text. */
import type {HistoryRevisionPlan,ImportedPayrollValues} from './payroll-history-revisions';
export type PayrollHistoryUploadMaintenance={version:1;mode:'replace'|'update_listed';reason?:string};
export type PayrollHistoryMaintenanceItem={key:string;code:string;label:string;originalCodes:string[];amount:string;direction:'earning'|'deduction'|'noncash'|'statutory';sourceAttemptId:string|null;sourceName:string|null;sourceRows:number[];laterCorrection:boolean};
export type PayrollHistoryMaintenanceImpact={kind:'payroll'|'report'|'payment'|'issued'|'review';message:string;count?:number};
export type PayrollHistoryMaintenanceRecord={id:string;companyId:string;companyName:string;employmentId:string;employeeNo:string;employeeName:string;period:string;cycleId:string;cycleName:string;currency:string|null;currentRevisionId:string;withdrawn:boolean;itemCount:number;unavailableReason?:string|null;canEdit:boolean;canRemove:boolean;values:ImportedPayrollValues|null;items:PayrollHistoryMaintenanceItem[];impact:PayrollHistoryMaintenanceImpact[]};
export type PayrollHistoryMaintenancePage={items:PayrollHistoryMaintenanceRecord[];total:number;offset:number;limit:number};
export type PayrollHistoryMaintenanceAudit={id:string;ordinal:number;kind:string;operation:string;reason:string|null;actor:string;at:string;attemptId:string;sourceName:string;previousRevisionId:string|null;snapshotId:string|null};
export type PayrollHistoryMaintenanceDetail=PayrollHistoryMaintenanceRecord&{audit:PayrollHistoryMaintenanceAudit[];auditTotal:number};
export type PayrollHistoryMaintenanceQuery={companyId?:string;period?:string;search?:string;offset?:number;limit?:number;includeWithdrawn?:boolean};
export type PayrollHistoryMaintenanceRequest=
 |{version:1;operation:'edit';recordId:string;expectedRevisionId:string;items:{key:string;amount:string}[];reason:string}
 |{version:1;operation:'remove_items';recordId:string;expectedRevisionId:string;itemKeys:string[];reason:string}
 |{version:1;operation:'remove_batch';attemptId:string;reason:string;scope?:PayrollHistoryRevertScope;alsoAttemptIds?:string[]};
/** 02e2e6f6 — a Revert limited to one company, payroll period and pay cycle of an import (the Payroll Process list's
 * combined "By Import" row). Absent: the whole import, as before.
 * 2c3ed4c6 — `employmentIds` narrows it further to these employees' imported results for that month and cycle (the
 * month view's "Revert selected"); absent, every employee of the month and cycle the import still holds. */
export type PayrollHistoryRevertScope={companyId:string;period:string;cycleId:string;employmentIds?:string[]};
/** 2c3ed4c6 — the most employees one "Revert selected" takes (a page of the month view is far fewer). */
export const HISTORY_REVERT_EMPLOYEE_LIMIT=500;
/** 2c3ed4c6 — the month part of a revert scope (company, period and pay cycle), without the employees: the identity
 * the once-only events are keyed by. */
export function historyRevertMonthScope(scope:PayrollHistoryRevertScope):{companyId:string;period:string;cycleId:string}{
 return {companyId:scope.companyId,period:scope.period,cycleId:scope.cycleId};
}
/** 02e2e6f6 — every import one removal reverts: `attemptId` first, then the other imports of the same combined row the
 * operator chose (`alsoAttemptIds`, scoped Revert only). One reviewed removal, one confirmation, all or nothing. */
export function historyRevertTargets(request:{attemptId:string;alsoAttemptIds?:readonly string[]}):string[]{return [request.attemptId,...(request.alsoAttemptIds??[])];}
export type PayrollHistoryMaintenancePreview={attemptId:string;plan:HistoryRevisionPlan};
