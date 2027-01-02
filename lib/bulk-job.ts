/** Shared background bulk-job kernel: browser-safe states, progress shape and completion-notice copy keys.
 * The kernel itself is core/bulk-job.ts (admission, reads, cancel) and core/bulk-job-worker.ts (worker loop). */
export const BULK_JOB_ACTIVE_STATES=['queued','preparing','running','finalizing','discarding'] as const;
export type BulkJobActiveState=typeof BULK_JOB_ACTIVE_STATES[number];
export type BulkJobState=BulkJobActiveState|'completed'|'failed'|'cancelled';
export const bulkJobActive=(state:BulkJobState)=>(BULK_JOB_ACTIVE_STATES as readonly string[]).includes(state);
/** A row-level outcome kept on the job: identity and reason only, never IC, bank or salary values. */
export type BulkJobRowError={rowNum:number;ref:string;message:string};
/** Whether a worker serving the job's kind reported in recently. `unavailable` keeps the job visibly queued. */
export type BulkJobWorkerStatus='running'|'unavailable';
export type BulkJobProgress={
 id:string;kind:string;state:BulkJobState;phase:string|null;sourceName:string;
 stepsTotal:number;stepsDone:number;counters:Record<string,number>;
 error:string|null;errors:BulkJobRowError[];result:unknown;cancelRequested:boolean;
 createdAt:string;updatedAt:string;finishedAt:string|null;
};
export function bulkJobPercent(job:Pick<BulkJobProgress,'state'|'stepsDone'|'stepsTotal'>){
 if(job.state==='completed')return 100;
 return job.stepsTotal>0?Math.min(99,Math.floor(job.stepsDone/job.stepsTotal*100)):0;
}

/** Completion notice (ADR: shared bulk-job kernel). Stored as message KEYS and rendered in the reader's language by
 * the bell (components/notification-center.tsx), like the payroll cut-off reminder. One entry per kind: the
 * `bulkJobs.notification.<messages>` catalogue group and the Import History (or equivalent) page it opens. */
export const BULK_JOB_FINISHED_EVENT='bulk-job.finished';
export const BULK_JOB_NOTICE_KIND='bulk-job.finished';
export type BulkJobNoticeOutcome='completed'|'failed'|'cancelled';
/** `jobParam`: the page opens this very job when its address carries the id under this name. */
export const BULK_JOB_NOTICES:Record<string,{messages:string;linkPath:string;jobParam?:string}>={
 reward_plan_reviews:{messages:'rewardPlanReviews',linkPath:'/admin/rewards/review-plans'},
 employee_import:{messages:'employeeImport',linkPath:'/admin/personnel/import/history'},
 personnel_details_export:{messages:'personnelDetailsExport',linkPath:'/admin/personnel/exports'},
 leave_ledger:{messages:'leaveImport',linkPath:'/admin/leave-config/import'},
 leave_generation:{messages:'leaveGeneration',linkPath:'/admin/leave-config/generate'},
 leave_accrual:{messages:'leaveProcessing',linkPath:'/admin/leave-config/earned-accrual'},
 roster_bulk:{messages:'roster',linkPath:'/roster'},
 schedule_group_bulk:{messages:'scheduleGroup',linkPath:'/admin/attendance/schedule-assignment/bulk'},
 clocking_import:{messages:'clockingImport',linkPath:'/attendance/import/logs'},
 attendance_recompute_preview:{messages:'attendanceRecomputePreview',linkPath:'/attendance/recompute'},
 attendance_recompute:{messages:'attendanceRecompute',linkPath:'/attendance/recompute'},
 // 77cc26d7 (11230) — Close Attendance: its check and the closing itself. Quiet for whoever watched it to the end (quietNotice).
 attendance_close_check:{messages:'attendanceCloseCheck',linkPath:'/attendance/payroll-results',jobParam:'check'},
 attendance_close:{messages:'attendanceClose',linkPath:'/attendance/payroll-results',jobParam:'close'},
 payroll_process:{messages:'payrollProcess',linkPath:'/payroll'},
 system_label_import:{messages:'systemLabelImport',linkPath:'/admin/settings/system-labels'},
 section_import:{messages:'sectionImport',linkPath:'/admin/personnel/import'},
 register_import:{messages:'registerImport',linkPath:'/admin/personnel/import'},
 employee_import_revert:{messages:'employeeImportRevert',linkPath:'/admin/personnel/import/history'},
 leave_recalc:{messages:'leaveRecalculation',linkPath:'/admin/leave-config/types'},
 leave_a2c:{messages:'leaveYearType',linkPath:'/admin/leave-config/types'},
 toil_expiry:{messages:'toilSweep',linkPath:'/admin/leave-config/leave-credit'},
 toil_year_close:{messages:'toilSweep',linkPath:'/admin/leave-config/leave-credit'},
 payroll_history:{messages:'payrollHistory',linkPath:'/payroll/history-import/logs'},
 fixed_transaction_import:{messages:'fixedTransactionImport',linkPath:'/payroll/transactions/fixed/imports'},
 // Board 5084d02e. Only the save half notifies; the check half is watched on the Form TP3 screen (quietNotice).
 tp3_import:{messages:'tp3Import',linkPath:'/payroll/transactions/tp3/imports'},
 payroll_reprocess:{messages:'payrollReprocess',linkPath:'/payroll'},
 movement_import:{messages:'movementImport',linkPath:'/admin/personnel/import/history?kind=movement'},
 movement_check:{messages:'movementCheck',linkPath:'/admin/personnel/import/history?kind=movement'},
 movement_import_revert:{messages:'movementImportRevert',linkPath:'/admin/personnel/import/history?kind=movement'},
 recruitment_candidate_import:{messages:'recruitmentImport',linkPath:'/recruitment/candidates/import'},
 lifecycle_manager_recovery:{messages:'lifecycleManagerRecovery',linkPath:'/lifecycle/v9'},
 lifecycle_personnel_completion_preview:{messages:'personnelCompletionPreview',linkPath:'/lifecycle/v9'},
 lifecycle_personnel_completion_recovery:{messages:'personnelCompletionRecovery',linkPath:'/lifecycle/v9'},
 reward_person_history:{messages:'rewardPersonHistory',linkPath:'/rewards/history-upload'},
 // e19d105a — Data Centre cycle refresh. Only the apply half notifies; the preview is watched on the page (quietNotice).
 reward_cycle_refresh:{messages:'rewardCycleRefresh',linkPath:'/admin/rewards/data-centre'},
 // 36a2e10b + a40dcebd — the approvers are told per review (reward-unit.branch-inputs-changed); the editor's notice is quiet.
 reward_branch_recalc:{messages:'rewardBranchRecalc',linkPath:'/admin/rewards/matrices?tab=branch'},
 // 5932fc04 — Data Centre › IR / ER cases upload.
 reward_er_case_upload:{messages:'rewardErCaseUpload',linkPath:'/admin/rewards/data-centre?tab=cases'},
 contract_preview:{messages:'contractPreview',linkPath:'/lifecycle/contracts'},
 contract_automation:{messages:'contractAutomation',linkPath:'/lifecycle/contracts'},
 contract_setup:{messages:'contractSetup',linkPath:'/lifecycle/contracts/settings'},
 contract_posting_apply:{messages:'contractPosting',linkPath:'/lifecycle/contracts/postings'},
 // 0735d1b7 — Security Center › Users › By Batch Send Invitation.
 account_invitation_batch:{messages:'accountInvitationBatch',linkPath:'/admin/users/invitations/batch'},
 // bdaae643 (8230; retired by 8450) — the installed re-tag kind's notices, kept for its finished jobs.
 company_business_unit_retag:{messages:'companyBusinessUnitRetag',linkPath:'/admin/organization'},
 // 87757bca (8630) — a Group structure publication finished updating employees.
 company_organisation_publication:{messages:'companyOrganisationPublication',linkPath:'/admin/organization/organisation-tagging'},
 // 6e7d2d2f (10180) — a Payroll Transaction Submission's transfer into Individual Transaction finished.
 payroll_txn_submission_transfer:{messages:'payrollTxnSubmissionTransfer',linkPath:'/payroll/transaction-submission'},
 // 6e7d2d2f (10210) — a large Transaction Submission file finished loading into its draft.
 payroll_txn_submission_import:{messages:'payrollTxnSubmissionImport',linkPath:'/payroll/my-transaction-submission'},
 // 6e7d2d2f (10490) — the check before a transfer finished (only a large one notifies: quietNotice).
 payroll_txn_submission_check:{messages:'payrollTxnSubmissionCheck',linkPath:'/payroll/transaction-submission'},
 // 0c726f32 (10220) — a Malaysia public holiday load finished: the Holidays page shows what it added, skipped and clashed.
 holiday_pack_load:{messages:'holidayPackLoad',linkPath:'/admin/holidays'},
 // 94b2edd0 (10440) — the overtime rules switch-over check finished: Schedule › Overtime shows its report.
 overtime_rules_comparison:{messages:'overtimeRulesComparison',linkPath:'/admin/attendance/schedule'},
 // cd72cebb (10460) — Auto Pre-Planned Overtime. A nightly run without a refusal is quiet (quietNotice).
 auto_preplanned_overtime:{messages:'autoPreplannedOvertime',linkPath:'/admin/attendance'},
 // cd72cebb (10470) — the check before a shift's overtime time windows end.
 shift_ot_window_comparison:{messages:'shiftWindowComparison',linkPath:'/admin/attendance'},
};
/** Kinds that are gone, whose notices are still in somebody's bell: they are shown in words as before, and no job sends one again.
 *  274894d1 (11200) — the effect of a replacement public holiday rule, before those holidays were always on. */
const RETIRED_NOTICES:readonly string[]=['replacementHolidayEffect'];
export function bulkJobNoticeKeys(kind:string,outcome:string,jobId?:string){
 const notice=BULK_JOB_NOTICES[kind];
 const result=outcome==='completed'||outcome==='cancelled'?outcome:'failed';
 if(!notice)return null;
 return{title:`bulkJobs.notification.${notice.messages}.${result}.title`,body:`bulkJobs.notification.${notice.messages}.${result}.body`,linkPath:notice.jobParam&&jobId?`${notice.linkPath}?${notice.jobParam}=${jobId}`:notice.linkPath};
}
/** Inverse of bulkJobNoticeKeys for the bell: only exact known keys are translated, anything else is shown as stored. */
export function parseBulkJobNoticeKey(key:string):{group:string;outcome:BulkJobNoticeOutcome;part:'title'|'body'}|null{
 const match=/^bulkJobs\.notification\.([a-zA-Z]+)\.(completed|failed|cancelled)\.(title|body)$/.exec(key);
 if(!match||!RETIRED_NOTICES.includes(match[1])&&!Object.values(BULK_JOB_NOTICES).some(n=>n.messages===match[1]))return null;
 return{group:match[1],outcome:match[2] as BulkJobNoticeOutcome,part:match[3] as 'title'|'body'};
}
