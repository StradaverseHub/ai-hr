import {lifecyclePersonnelCompletionPreviewHandler,lifecyclePersonnelCompletionRecoveryHandler,lifecycleManagerRecoveryHandler} from '../packs/lifecycle/service';
/** Every bulk operation the protected import worker runs on the shared kernel. A new kind adds its handler here,
 * its bulk_job_kind row in a migration and its completion-notice entry in lib/bulk-job.ts (ADR "Shared job kernel"). */
import {rewardPlanReviewsJobHandler,rewardPersonHistoryJobHandler,rewardCycleRefreshJobHandler,rewardDataSyncJobHandler,rewardBranchRecalcJobHandler,rewardErCaseUploadJobHandler} from '../packs/rewards/service';
// 182c7136 — the Rewards nightly employee-data sync (native system kind, owner decision 4 December 2026).
import type {BulkJobWorkerOptions} from './bulk-job-worker';
import {employeeImportJobHandler} from './employee-import-worker';
import {leaveImportJobHandler} from './leave-import-worker';
import {earnedAccrualJobHandler,leaveGenerationJobHandler} from './leave-cohort-worker';
import {rosterBulkJobHandler,scheduleGroupBulkJobHandler} from './roster-bulk-worker';
// cd72cebb — Auto Pre-Planned Overtime (migration 10460).
import {autoPreplannedOvertimeJobHandler,clockingImportJobHandler} from '../packs/attendance/service';
// cd72cebb — the check before a shift's overtime time windows end (migration 10470).
import {shiftWindowComparisonJobHandler} from './shift-ot-window-comparison-job';
// 274894d1 — the effect of a replacement public holiday rule before it is saved (migration 11180).
import {replacementEffectJobHandler} from './replacement-holiday-effect-job';
import {attendanceRecomputeJobHandler,attendanceRecomputePreviewJobHandler} from './attendance-recompute-job';
import {taxBasisGroupJobHandler} from './payroll-tax-basis-group';
import {draftTaxReadinessJobHandler} from './payroll-draft-tax-readiness';
import {payrollProcessJobHandler} from './payroll-processing-job';
import {systemLabelImportJobHandler} from './system-label-import-worker';
import {employeeImportRevertJobHandler} from './employee-import-revert-job';
import {registerImportJobHandler} from './register-import-worker';
import {sectionImportJobHandler} from './section-import-worker';
import {fixedTransactionImportJobHandler} from './fixed-transaction-import-job';
import {tp3ImportJobHandler} from './tp3-import-job';
import {leaveA2cJobHandler,leaveRecalcJobHandler} from './leave-follow-up-worker';
import {toilExpiryJobHandler,toilYearCloseJobHandler} from './toil-sweep-worker';
import {payrollHistoryJobHandler} from './payroll-history-job';
import {payrollReprocessJobHandler} from './payroll-reprocess-job';
import {payrollRunOutstandingRefreshJobHandler} from './payroll-run-outstanding';
import {movementImportJobHandler} from './movement-import-worker';
import {movementCheckJobHandler} from './movement-import-check-worker';
import {movementImportRevertJobHandler} from './movement-import-revert-job';
import {recruitmentCandidateImportJobHandler} from './recruitment-candidate-import-worker';
import {contractPreviewJobHandler,contractAutomationJobHandler,contractSetupJobHandler,contractScheduleJobHandler,contractScheduledAutomationJobHandler,contractPostingApplyJobHandler} from '../packs/contracts/service';


import {transactionExportJobHandler} from './payroll-transaction-export';
import {personnelDetailsExportJobHandler} from './personnel-details-export';
import {attendanceBreakdownExportJobHandler} from './attendance-breakdown-export';
// 4972accf (10660) — API Builder's Run now: read the employees once, then send one batch per unit.
import {apiDeliveryRunJobHandler} from './api-builder/run';
import {accountInvitationBatchJobHandler} from './account-invitation-batch-job';
// 6e7d2d2f — a confirmed Payroll Transaction Submission written into Individual Transaction (migration 10180).
// 6e7d2d2f (10210) — and its background import of a large file, kept in the same module.
// 6e7d2d2f (10490) — and the check before a transfer.
import {payrollTxnSubmissionCheckJobHandler,payrollTxnSubmissionImportJobHandler,payrollTxnSubmissionTransferJobHandler} from './payroll-txn-submission-transfer';
import {companyBusinessUnitRetagJobHandler} from './company-business-unit-retag-job';
// 0c726f32 — System Configuration > Holiday: load a published public holiday calendar (migration 10220).
import {holidayPackLoadJobHandler} from './holiday-pack-load';
// 94b2edd0 — the read-only check before a company takes its overtime rules from Overtime Patterns (migration 10440).
import {overtimeRulesComparisonJobHandler} from './overtime-rules-comparison-job';
// 87757bca — Group structure publication brings employees in line in the background (migration 8630).
import {companyOrganisationPublicationJobHandler} from './company-organisation-publication-job';
// AI-native S7 — an agent skill run (9540): the procedure planner, or the reviewed model planner through the AI gateway.
import {agentRunHandler,plannerRouter} from './agent-run/handler';
import {gatewayModelPlannerFor} from './agent-run/planner-gateway';

export const BULK_JOB_HANDLERS:BulkJobWorkerOptions['handlers']= [lifecyclePersonnelCompletionPreviewHandler,lifecyclePersonnelCompletionRecoveryHandler,lifecycleManagerRecoveryHandler,rewardPlanReviewsJobHandler,employeeImportJobHandler,leaveImportJobHandler,leaveGenerationJobHandler,
 earnedAccrualJobHandler,rosterBulkJobHandler,scheduleGroupBulkJobHandler,clockingImportJobHandler,autoPreplannedOvertimeJobHandler,shiftWindowComparisonJobHandler,replacementEffectJobHandler,attendanceRecomputePreviewJobHandler,
 attendanceRecomputeJobHandler,payrollProcessJobHandler,draftTaxReadinessJobHandler,taxBasisGroupJobHandler,systemLabelImportJobHandler,employeeImportRevertJobHandler,sectionImportJobHandler,fixedTransactionImportJobHandler,tp3ImportJobHandler,
 registerImportJobHandler,leaveRecalcJobHandler,leaveA2cJobHandler,toilExpiryJobHandler,toilYearCloseJobHandler,payrollHistoryJobHandler,
 payrollReprocessJobHandler,movementImportJobHandler,movementCheckJobHandler,movementImportRevertJobHandler,recruitmentCandidateImportJobHandler,rewardPersonHistoryJobHandler,rewardCycleRefreshJobHandler,rewardDataSyncJobHandler,rewardBranchRecalcJobHandler,rewardErCaseUploadJobHandler,contractPreviewJobHandler,contractAutomationJobHandler,contractSetupJobHandler,contractScheduleJobHandler,contractScheduledAutomationJobHandler,contractPostingApplyJobHandler,transactionExportJobHandler,payrollRunOutstandingRefreshJobHandler,accountInvitationBatchJobHandler,personnelDetailsExportJobHandler,attendanceBreakdownExportJobHandler,apiDeliveryRunJobHandler,companyBusinessUnitRetagJobHandler,companyOrganisationPublicationJobHandler,payrollTxnSubmissionTransferJobHandler,payrollTxnSubmissionImportJobHandler,payrollTxnSubmissionCheckJobHandler,holidayPackLoadJobHandler,overtimeRulesComparisonJobHandler,
 agentRunHandler(plannerRouter({modelPlannerFor:gatewayModelPlannerFor}))];
