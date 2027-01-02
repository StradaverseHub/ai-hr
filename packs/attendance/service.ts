/**
 * Attendance service facade (ADR-0080 D11 criterion 3, rung 2).
 *
 * The ONE module outside-the-pack callers import for attendance services. It re-exports the pack's
 * implementation files in place — physical file moves are explicitly optional per D11; the
 * boundary is import discipline, enforced by test/attendance-pack-drift.test.ts: any file outside
 * the pack surface importing `core/attendance*` / `core/clocking-location` directly (instead of
 * this facade) fails the ratchet unless it is audited kernel-contract debt (the "attendance"
 * allowlist in test/pack-drift-allowlist.json — see packs/attendance/index.ts for who and why).
 *
 * Server-only in practice (drags in db/client) — never import from client components; the pack's
 * client-safe declaration is `packs/attendance/index.ts`.
 */
export * from '../../core/attendance';
export * from './my-calendar';
export * from '../../core/attendance-allowance';
export * from '../../core/attendance-calc';
export * from '../../core/attendance-group-policy';
export * from '../../core/attendance-overtime-setting';
// cd72cebb: the save, and the switch-over below, also start the run that files waiting auto pre-planned overtime plans again. Named
// here, so each stands before the core writer of the same name.
export {saveScheduleGroupOvertimeSetting,switchOvertimeRules} from './schedule-overtime-save';
// 94b2edd0 — the switch-over of a company's overtime rules to Overtime Patterns: check, report, accepted differences and groups, switch.
export {OvertimeRulesSwitchRefused,overtimeRulesSwitchView,startOvertimeRulesComparison,acceptOvertimeRulesDifferences,acceptOvertimeRulesGroups,
  type OvertimeRulesRefusal,type OvertimeRulesReportRow,type OvertimeRulesSwitchView} from '../../core/overtime-rules-switch';
export {attendanceClockPolicyGroupHistory, attendanceClockPolicyHistory, lockAttendanceClockPolicyConfigurationTx, saveScheduleGroupClockPolicy} from '../../core/attendance-clock-policy';
export * from '../../core/attendance-derive';
export * from '../../core/attendance-device';
export * from '../../core/attendance-rule';
export * from '../../core/clocking-location';
// `DayContext` is exported (as the same literal union) by BOTH core/attendance and
// core/attendance-derive; the ambiguous star export would silently drop the name from the facade,
// so re-export it explicitly (explicit exports take precedence over star ambiguity).
export type { DayContext } from '../../core/attendance';

export * from '../../core/attendance-explain';

export * from '../../core/attendance-clock';

export * from '../../core/attendance-clock-read';
// Manager Today's "Your team today" counts (owner decision, 12 Nov 2026).
export * from './team-today';
export * from '../../core/mobile-clock-attempt';
export {resolveOwnClockEmployment,OwnClockEmploymentUnavailableError} from '../../core/attendance-clock-subject';

// r424 (50ed39e1) — File Structure Mapping, Import Clocking Data and Import Logs.
export * from '../../core/attendance-clocking-import';
// Import Clocking Data as a background job on the shared bulk-job kernel (draft 5045).
export * from '../../core/attendance-clocking-import-job';
// cd72cebb — Auto Pre-Planned Overtime: the job and its nightly start. The setting's own service is used by the shift page only.
export {autoPreplannedOvertimeJobHandler} from '../../core/attendance-auto-overtime-worker';
export {startNightlyAutoPreplannedOvertime} from '../../core/attendance-auto-overtime';

export * from '../../core/attendance-clock-data';
export { ClockDataChangedError, AttendancePayrollClosedError } from '../../core/attendance-punch-change';
export { AttendanceClosedError, isAttendanceClosedRefusal } from '../../core/attendance-close-guard';

export * from '../../core/attendance-rotation';
export * from '../../core/attendance-workflow';
// 96a54ed2 Request On Behalf / Approve On Behalf (permission key + HR scope or own reporting line).
export * from '../../core/attendance-on-behalf';
// 1d8bcf8e Approve On Behalf: every approver with requests waiting, and the opened approver's requests.
export * from '../../core/attendance-on-behalf-pending';
export * from '../../core/attendance-application-history';

export * from './day-adjustment';

export * from './history-decisions';
export * from '../../core/schedule-group-controls';
// Board 9f9e4adb — Late In, Early Out and Absent payroll deductions: the settings of a Schedule Group and the days behind a line.
export * from './deduction-settings';
export * from './deduction-days';
export * from '../../core/attendance-shortfall';
// Board 77cc26d7 — what attendance gives to Payroll: the results of many employees, the list and its filters, and the approved overtime not sent.
export {attendancePayResultsTx,attendancePayMonthsFor} from './pay-results';
export {ATTENDANCE_PAY_PAGE_MAX,CLOSE_STATUS_EMPLOYEES_MAX,attendancePayListPage,attendancePayChunkTx,attendancePayFileEmployeesTx,attendancePayEmployee,attendancePayDay,attendancePayForDates,attendancePayCloseCounts,attendancePayListIds,attendancePayUnsentTx,attendancePayUnsentCompanies,
  type AttendancePayClosing,type AttendancePayEmployee,type AttendancePayFilter,type AttendancePayListRow,type AttendancePayPageRow,type AttendancePayUnsent,type AttendancePayUnsentCompany} from './pay-results-list';

// Board 77cc26d7, step 2 — closing attendance: the check and the close (background jobs), unlocking, the status of a range and the history of a date.
export {attendanceCloseAccess,startAttendanceCloseCheck,readAttendanceCloseCheck,startAttendanceClose,readAttendanceClose,stopAttendanceClose,unlockAttendance,
  storedCloseDays,storedCloseDaysTx,attendanceCloseHistory,type CloseCheckCursor,type CloseCheckRow,type CloseHistoryEntry,type LeaveNamed,type StoredCloseDay} from './close';
export {attendanceCloseStates,attendanceCloseStatesTx} from './close-states';
export {AttendanceCloseRefused} from './close-access';
export {attendanceCloseCheckJobHandler,attendanceCloseJobHandler} from './close-job';

// ADR0123 — canonical recorded inputs, consumed through this facade by Attendance writers.
export { captureCanonicalOvertimePersonnelContextTx } from './overtime-input';

export { previewOvertimePatternEmployee, previewOvertimePatternSample, calculateOvertimePatternDay, reconcileOvertimePatternDayTx, refreshOvertimePatternDayTx, refreshOvertimePatternDaysTx, overtimeSourceRevisionTx, endedRequestRecountsDayTx, overtimeDayEmployersTx } from './overtime-calculation';
export { canonicalOvertimeInputTx, canonicalOvertimePayrollInputTx, canonicalOvertimeToilInputTx, proposedOvertimeInputTx } from './overtime-input';
// 94b2edd0 — recorded overtime against the same days worked out another way; read-only, reusable by any setting under review.
export { compareOvertimeDaysTx, type OvertimeDayReader } from './overtime-comparison';

// cd72cebb — recorded days worked out again without a shift's overtime windows, for the check before they end.
export { compareShiftWindowDaysTx } from './shift-window-comparison';
export { readOvertimePatternCalculation, readOvertimePatternCalculationTx, type OvertimePatternCalculationReview } from './overtime-calculation';
export { lockOvertimeSubjectForAttendanceWriteTx, listOvertimePatterns, getOvertimePattern, legacyOvertimePatternIdForRule, overtimePatternSetup, overtimePatternWorkspaceCompanies, overtimePositionChoices, overtimeStarterIdentity, consolidatedOvertimeStarterIdentity, previewOvertimePatternEligibility, activateOvertimePatternWithEligibility, cancelOvertimePatternAssignment, overtimePreviewFacts, overtimePlannedCandidates, consolidateOvertimePatterns, type OvertimeConsolidationReport, saveOvertimePatternDraft, forkOvertimePatternDraft, validateOvertimePatternActivation, activateOvertimePattern, stopOvertimePatternVersion, archiveOvertimePattern, saveOvertimePatternAssignment, closeOvertimePatternAssignment, readOvertimeCalculationTx, lockOvertimeSourceTx, assertOvertimeSettlementAvailableTx, reserveOvertimeSettlementTx, releaseOvertimeSettlementTx, readOvertimeCashSettlementsTx, listCoveredOvertimeDaysTx, releaseOvertimeSettlementsForDraftTeardownTx, OvertimeOwnerError, type OvertimeRefusalDetail, type OvertimeEligibilityPreview, type OvertimeEligibilityPreviewRow, type OvertimeEligibilityConflict, type OvertimePopulationRow, type OvertimePatternListStatus, type OvertimePatternDraft, type OvertimePatternDetail, type OvertimePatternListItem, type OvertimePatternSetup, type OvertimeRecordOutcome, type OvertimeCashSettlementRead } from './overtime-patterns';
export { createOvertimeCalculationOwner, readOvertimeSettlementForDayTx, readOvertimeToilSettlementDatesTx, readOvertimeCashDefinitionTx, readOvertimeDurationsTx, readOvertimeDurationDefinitionTx, hasOvertimePatternForDayTx, lockOvertimeDayForAttendanceWriteTx,
  type OvertimePatternVersionView, type OvertimeDurationRead, type CanonicalOvertimeInput, type CanonicalOvertimeSnapshot } from './overtime-patterns';
export {resolveOvertimePolicyDatedToilQualificationTx, resolveOvertimeToilDurationTx, OvertimeToilEligibilityError, type OvertimeToilDuration} from './overtime-toil';

export {formulaOvertimeForRowsTx, formulaOvertimeCashForRowsTx, type FormulaOvertimeCashRecord} from './overtime-records';
// 08baa4ba — the clock times and the overtime of a list of dates, in one statement: HR's Add Replacement Credit.
export {overtimeOnDatesTx, type OvertimeOnDate} from './overtime-dates';
// d1ac7134 — Self Overtime > Overtime Records: own overtime per date, display only (no calculation, no money).
export {ownOvertimeRecords,OWN_OVERTIME_RECORD_STATUSES,type OwnOvertimeRecord,type OwnOvertimeRecordStatus,type OwnOvertimeRecordType,type OwnOvertimeRecordsPage,type OwnOvertimeRecordCounts} from './own-overtime-records';
// 9f7e15ef stage 2 — one application for several dates: the table before Submit, the all-or-nothing Submit, withdraw what is left.
export {overtimeApplicationPreview,submitOvertimeApplication,withdrawOvertimeApplication,type OvertimeApplicationInput,type OvertimeApplicationResult,type OvertimeApplicationSubject} from './overtime-application';

// Own-profile read surface; canonical owner and RLS remain unchanged.
export {shiftArrangementHistory} from '../../core/shift-arrangement';

export { previewCardImport, commitCardImport, cardImportExisting, assertCardImportAccess } from '../../core/attendance-card-import';
export { setEmploymentCardId } from '../../core/attendance-card';

// b0cdd1da — OT Claimable Condition: the settings page's own service. What an employee may claim is ./overtime-claim.ts, asked by the
// two submission owners only: core/attendance.ts, and core/replacement-request.ts through this facade.
export { recordOvertimeClaimsTx } from './overtime-claim';
export {
  OvertimeClaimTemplateError, checkOvertimeClaimMatches, deleteOvertimeClaimTemplate, listOvertimeClaimApplications, listOvertimeClaimTemplates,
  moveOvertimeClaimTemplate, overtimeClaimForm, saveOvertimeClaimTemplate, searchOvertimeClaimEmployees, setOvertimeClaimTemplateActive,
  type OvertimeClaimApplicationKind, type OvertimeClaimApplicationPage, type OvertimeClaimApplicationRow, type OvertimeClaimCheck, type OvertimeClaimCompany, type OvertimeClaimCount,
  type OvertimeClaimForm, type OvertimeClaimLabels, type OvertimeClaimSalaryView, type OvertimeClaimTemplateDetail, type OvertimeClaimTemplateErrorCode,
  type OvertimeClaimTemplateList, type OvertimeClaimTemplateRow,
} from './overtime-claim-templates';

// Shared dated-policy arithmetic; proposals do not authorize approval, pricing or settlement.
export {deriveAttendancePolicyDurationProposal,deriveAttendancePolicyClockDurationProposal,type PolicyDurationProposalInput,type PolicyDurationProposal,type PolicyClockDurationProposalInput,type PolicyClockDurationProposal} from './policy-duration';

// 94b2edd0 — the Overtime Pattern a version-2 Schedule Group setting takes its calculation rules from on one day.
export {attendancePolicyPatternBindingTx} from './policy-pattern-source';
// Internal raw-writer routing; this detector never establishes final-effect authority.
export {hasRecordedAttendanceGroupPolicyTx} from './policy-selection';
// cd72cebb: what frees an overtime day that holds a payroll run, for the refusal that names it.
export {heldOvertimeRemediesTx} from './held-overtime-remedies';
// Prospective source seam for the canonical raw writer; no figure, approval or settlement write.
export {attendancePolicyRawInputTx} from './policy-raw-input';
export { recordedPolicyClockSourceTx, type AttendanceClockSourcePunch } from './policy-clock-input';
export { clockPolicyTrace } from './policy-clock-evidence';
export {attendancePolicyRawFigures,type PolicyRawFigures} from './policy-raw-figures';

export {attendancePolicyRawDay,attendancePolicyUncapturedRawDay} from './policy-raw-day';
export {lockAttendancePolicyImportTx,attendancePolicyImportRoutesTx} from './policy-import-input';

export {attendancePolicyTraceBinding} from './policy-trace-binding';

export {attendancePolicySystemEligibleMinutes} from './policy-execution-proposal';

// Internal parent contract; callers retain current financial scope, replay and settlement owners.
export {attendancePolicyFinancialContract,type PolicyFinancialContract,type PolicyFinancialLine} from './policy-financial-contract';

export {lockOvertimePayrollBatchContextTx} from './overtime-patterns';

export {attendancePolicyStoredPartCount} from './policy-count-attribution';

// Board e51a0471 — Limitation of Overtime Work: what Attendance knows about a cut-off period, for the payroll posting.
export {hasOvertimeMonthlyLimitTx,offDayOvertimeSourcesTx,overtimeMonthlyLimitRulesTx,postedWorkingDayOvertimeTx,type OvertimeLimitPeriod,type OvertimeMonthlyLimitRule} from './overtime-monthly-limit';

export {attendancePolicyUnclockedWorkComparison} from './policy-work-input';

export {canSubmitUnclockedAttendanceWork} from './unclocked-work-setup';

export {retainedAttestedPolicyCancellationTx} from './policy-attested-work-source';

export * from '../../core/attendance-allowance-selection';

export {retainedAttendancePolicyPlanCancellationTx,attendancePolicyCompleteApprovedPlanSetTx,attendancePolicyPlanProtectionDatesTx} from './policy-plan-submission';

// Deterministic offline-claim adjudicator and the per-company offline settings read (draft 0647). Unmounted.
export {createOfflineAdjudicator,readOfflineClockingPolicyTx,offlineEffectiveInstant,OfflineAdjudicationError,OFFLINE_PROVEN_WINDOW_SECONDS,type OfflineAdjudication,type OfflineClockingPolicy,type OfflineEffectiveInstant} from './mobile-offline-adjudicator';
// The production offline clock snapshot: the one port context issuance and the adjudicator both take. Unmounted.
export {readOfflineClockSnapshotTx,offlineClockSnapshotPort,offlineClockPolicyRevision,type OfflineClockSnapshotDeployment} from './mobile-offline-snapshot';
// The per-company offline clocking settings write and the review count (draft 0647). No server-only import below.
export {setOfflineClockingPolicy,readOfflineClockingSettings,readOfflineClockingSettingsTx,offlineClockingColumnsPresentTx,countOfflineClaimsAwaitingReview,countOfflineClaimsAwaitingReviewTx,countOpenOfflineContexts,countOpenOfflineContextsTx,OfflineClockingSettingsError,type OfflineClockingSettingsRefusal,type OfflineClockingSettingsView,type OfflineClockingPolicyInput} from './mobile-offline-settings';

// Assistant receipt mode remains in the same native roster owner and transaction.
export {setEmploymentScheduleGroupTx,currentShiftIdsForEmploymentTx} from '../../core/roster';

export {previewAttendanceDayScheduleTx,readAttendanceDayScheduleEvidenceTx} from './day-schedule-preview';
export {lockAttendanceDayScheduleIntervalTx} from './day-adjustment';

// AI v2 W2: the pure day classifier the Attendance Request screen groups by, for the chat correction preparer.
export {classifyDay,KIND_OF_SECTION,type ExceptionDay} from './exceptions';
export {listAttendanceFormulaResults,readAttendanceFormulaResult,readAttendanceFormulaResultTx,attendanceFormulaResultStateTx} from '../../core/attendance-formulas';
