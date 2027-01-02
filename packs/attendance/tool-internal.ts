/** The Attendance facade's functions that are not tools, by name with the reason (see LEAVE_TOOL_INTERNAL): there is no
 * pattern form, so a new export is covered by nothing here. Pinned by test/tool-contract-coverage/attendance-internal.json. */
import type {ToolInternalRule} from '../../core/tool-contract';

export const ATTENDANCE_TOOL_INTERNAL:readonly ToolInternalRule[]=Object.freeze([
 {reason:'A composition variant: it runs only inside a transaction its caller already holds, so no tool call can run it on its own.',names:[
  'actionableAttendanceApplicationIdsTx','attendanceCloseStatesTx','evaluateAllowancesTx','storedCloseDaysTx','addClockingImportPunchesTx','addImportedPunchesBatchTx','allowanceScheduleFactsTx',
  'appendClockingImportRunEventTx','assertCanDecideAttendanceApplicationTx','assertDayNotOwnedByCorrectionTx','assertDutyRosterWriteTx',
  'assertOvertimeSettlementAvailableTx','assertRotationPoolWriteTx','assertSchedulePoolExclusionsTx','assignedClockingSitesTx',
  'attendanceAnalysisSourceTx','attendanceApproverCodesForRequestsTx','attendanceClockDataAdminAllowedTx','attendanceCorrectionClockSourceTx',
  'attendanceDateOverridesTx','attendanceDayCalculationTx','attendanceDayRecordsTx','attendanceDeductionDaysTx','attendanceDeductionEmployeeTx','attendanceDeductionRevisionsTx','attendanceDeductionSettingsTx','attendanceFormulaResultStateTx','attendanceGroupPolicyOnTx','attendancePayChunkTx','attendancePayFileEmployeesTx','attendancePayResultsTx','attendancePayUnsentTx','attendanceOnBehalfSubjectTx',
  'attendancePolicyCalendarTx','attendancePolicyCompleteApprovedPlanSetTx','attendancePolicyExecutionContextTx','attendancePolicyImportRoutesTx',
  'attendancePolicyPatternBindingTx',
  'attendancePolicyPlanProtectionDatesTx','attendancePolicyRawInputTx','attendanceWorkflowCatalogueTx','attendanceWorkflowForTx',
  'attendanceWorkflowsForTx','autoPreplannedPlanOutdatedTx','canApproveOnBehalfForCompanyTx','canonicalOvertimeInputTx','canonicalOvertimePayrollInputTx',
  'canonicalOvertimeToilInputTx','captureCanonicalOvertimePersonnelContextTx','captureNativeClockInTx','captureOfflineClockTx','checkInTx',
  'checkOutTx','clockAttendanceDateTx','clockCaptureEffectiveAtTx','clockCaptureInstantTx','clockScheduleForTx','compareOvertimeDaysTx','compareShiftWindowDaysTx','countOfflineClaimsAwaitingReviewTx',
  'countOpenOfflineContextsTx','currentShiftIdsForEmploymentTx','decideAttendanceWorkflowStageTx','decideClockingDaysTx',
  'employeeClockingLocationLabelsTx','endedRequestRecountsDayTx','enforceDeviceGateTx','exceptionDecisionsTx','exceptionLookupTx','extendedHoursDayForTx',
  'fileAutoPreplannedOvertimeTx','formulaOvertimeCashForRowsTx','formulaOvertimeForRowsTx','hasAttendanceBackdateLimitRevisionTx','hasOvertimeMonthlyLimitTx','hasOvertimePatternForDayTx',
  'hasRecordedAttendanceGroupPolicyTx','heldOvertimeRemediesTx','insertClockingImportLinesTx','listCoveredOvertimeDaysTx','liveClockStateTx',
  'lockAttendanceClockDependenciesTx','lockAttendanceClockPolicyConfigurationTx','lockAttendanceDayScheduleIntervalTx',
  'lockAttendanceDayScheduleReviewTx','lockAttendanceLeaveDependenciesTx','lockAttendancePolicyImportTx','lockAutoPreplannedSubjectTx',
  'lockDutyRosterScopeTx','lockOvertimeDatesTx','lockOvertimeDayForAttendanceWriteTx','lockOvertimePayrollBatchContextTx','lockOvertimeSourceTx','lockOvertimeSubjectForAttendanceWriteTx','markClockingImportRecalcTx',
  'offDayOvertimeSourcesTx','offlineClockingColumnsPresentTx','openClockSessionDateTx','otPlanCalendarRangeTx','overtimeClaimSchedulesSql','overtimeClaimsForDatesTx','overtimeDateStandingsTx','overtimeDayEmployersTx','overtimeMonthlyLimitRulesTx','overtimeOnDatesTx','overtimeSourceRevisionTx','ownClockTodayHomeTx','ownClockTodaySummaryTx',
  'ownOvertimeBackdateLimitTx','planOfflineClockTx','planWithdrawalEffectTx','postedWorkingDayOvertimeTx','prepareAttendanceCorrectionRequestTx','prepareAttendanceWorkflowSnapshotTx',
  'previewAttendanceDayScheduleTx','proposedOvertimeInputTx','rawScheduleDayFactsTx','rawScheduleDayReaderTx','rawScheduleDaysTx','readAttendanceDayScheduleEvidenceTx','readAttendanceFormulaResultTx',
  'readClockingEmploymentsTx','readOfflineClockSnapshotTx','readOfflineClockingPolicyTx','readOfflineClockingSettingsTx','readOvertimeCalculationTx',
  'readOvertimeCashDefinitionTx','readOvertimeCashSettlementsTx','readOvertimeDurationDefinitionTx','readOvertimeDurationsTx',
  'readOvertimePatternCalculationTx','readOvertimeSettlementForDayTx','readOvertimeToilSettlementDatesTx','readOwnClockDayInputsTx',
  'reconcileOvertimePatternDayTx','recordOvertimeClaimsTx','recordedIndependentClockPolicyAgreesTx','recordedPolicyClockSourceTx','refreshOvertimePatternDayTx',
  'refreshOvertimePatternDaysTx','releaseOvertimeSettlementTx','releaseOvertimeSettlementsForDraftTeardownTx','requestAttendanceCorrectionTx',
  'requireRegisteredDeviceTx','reserveOvertimeSettlementTx','resolveOvertimePolicyDatedToilQualificationTx','resolveOvertimeToilDurationTx',
  'resolveRuleTx','resolvedScheduleForTx','retainedAttendancePolicyPlanCancellationTx','retainedAttestedPolicyCancellationTx','rotationLookupTx',
  'scheduleGroupLookupTx','scheduleGroupOvertimeSettingTx','selectedAttendanceApproverLabelsTx','setEmploymentScheduleGroupTx',
  'snapshotAttendanceWorkflowTx','submissionRouteForSubjectTx','submitOvertimeDatesTx','weekLookupTx','withdrawUntouchedAutoPreplannedTx','workedDayKindForTx','workedDayScheduleForTx']},
 {reason:'Starts the nightly Auto Pre-Planned Overtime job for a customer (cd72cebb); the nightly sweep calls it, never a person.',names:[
  'startNightlyAutoPreplannedOvertime']},
 {reason:'Builds or decodes part of a combined page read; it reads nothing by itself.',names:[
  'attendanceRangeChecklistBundleSql','attendanceRangeChecklistFromBundle','otMonthToDateBundleSql','otMonthToDateFromBundle',
  'overtimePlanChecklistBundleSql','overtimePlanChecklistFromBundle','ownAttendanceRequestChecklistBundleSql',
  'ownAttendanceRequestChecklistFromBundle','pendingAttendanceTaskBundleSql','pendingAttendanceTasksFromBundle']},
 {reason:'Clocking, its evidence and its devices: a person clocks for themselves on their own device, so the AI is never offered any step of it.',names:[
  'abandonNativeClock','appendGeofenceBlockedEvent','captureEmployeeClock','captureNativeClock','checkIn','checkOut','clockCaptureEvidence',
  'clockCapturePhoto','countOfflineClaimsAwaitingReview','countOpenOfflineContexts','createOfflineAdjudicator','deviceGateRequired','listMyDevices',
  'listRegisteredDevices','offlineClockSnapshotPort','ownClockCaptures','ownClockReceipt','ownNativeClockDisposition','ownNativeClockReceipt',
  'ownReportedClockAttempts','previewOwnClockLocation','purgeClockPhoto','registerDevice','reportOwnClockAttempt','requestOwnClockRemoval',
  'resolveOwnClockEmployment','revokeDevice']},
 {reason:'Counts waiting work for the product’s own badges and Today list, which already show it.',names:[
  'hasPendingAttendanceParticipantAssignment','pendingAttendanceTaskMetadata']},
 {reason:'A pure calculation, check or shape the attendance service and its screens share; it reads and changes no record.',names:[
  'addToOtSplit','allowanceCents','allowanceEmployeeMatches','allowanceMoney','allowancePeriods','applyOtRuleRows','assertClockingFile',
  'attendanceCorrectionPreparedDigest','attendanceDeductionDayKey','attendancePayMonthsFor','attendancePolicyFinancialContract','attendancePolicyRawDay','attendancePolicyRawFigures',
  'attendancePolicyStoredPartCount','attendancePolicySystemEligibleMinutes','attendancePolicyTraceBinding','attendancePolicyUncapturedRawDay',
  'attendancePolicyUnclockedWorkComparison','breakMinutesOf','bucketForRate','bucketOf','classifyDay','cleanCriteria','cleanScope','clockPolicyTrace',
  'clockPunchOrderRefusal','consolidatedOvertimeStarterIdentity','decodeOwnClockSchedule','deductionMinutes','deductionsApplyOn',
  'deriveAttendancePolicyClockDurationProposal','deriveAttendancePolicyDurationProposal','deriveStatus','earlyOutMinutes','effectiveOvertimeRows',
  'emptyAllowanceRules','emptyAllowanceRulesV3','emptyAllowanceRulesV4','emptyOtSplit','evaluateAllowancePeriods','exceptionDecisionsFrom',
  'exceptionLookupFrom','explainAttendanceDay','finalizePolicyOvertimeDuration','flagOf','haversineMetres','inScope','isWorkingDayKind','isoWeekday',
  'latenessMinutes','limitPolicyOvertimeDuration','netScheduledMinutes','newScheduleMemo','normaliseMappingInput','normalizeWeekPattern','offlineClockPolicyRevision',
  'offlineEffectiveInstant','otByRate','otMonthToDateDuration','otSplitTotal','otherRateFromTrace','overtimeCalculationRows',
  'overtimeStarterIdentity','ownClockScheduleMemo','payableHoursForCycle','personalAttendanceStatus','punchOrderKey','radiusWarning','rateForDay',
  'resolveApprovedOt','resolveGeofence','resolvedAttendanceRuleFrom','rotationLookupFrom','rotationScheduleRow','scheduleGroupAdministratorSql','scheduleGroupDisplayName',
  'scheduleGroupEmployeeWhere','scheduleGroupLookupFrom','scheduleGroupRosterWhere','shiftDayKindFor','shiftSpan','splitOtMinutes','statusOf',
  'upgradeAllowanceEmployeeRules','upgradeAllowanceRules','validateAllowanceRules','weekPatternFor','weekPatternWorkingDayCount',
  'withoutOtWindows','workingShiftSchedule','withAttendancePolicyPattern','attendancePolicyWithoutOwnRules']},
 {reason:'The switch-over of a company’s overtime rules: an administrator reads the check, accepts each pay difference and each group the check could not prove, and switches on the Schedule Group’s own screen, so the AI is never offered any step of it.',names:[
  'acceptOvertimeRulesDifferences','acceptOvertimeRulesGroups','overtimeRulesSwitchView','startOvertimeRulesComparison','switchOvertimeRules']},
 {reason:'Self Overtime’s application for several dates (9f7e15ef): a person reads the table, ticks the dates and submits or withdraws on that page. The assistant prepares one date at a time through its own reviewed request.',names:[
  'overtimeApplicationPreview','submitOvertimeApplication','withOvertimeDatesWrite','withdrawOvertimeApplication']},
 {reason:'OT Claimable Condition (b0cdd1da): HR writes the templates, their order and the legal check on the settings page, and reads there what decided each request. The AI may neither change who can claim overtime nor say why somebody may not; its own overtime request is judged by the same check as every other.',names:[
  'checkOvertimeClaimMatches','deleteOvertimeClaimTemplate','listOvertimeClaimApplications','listOvertimeClaimTemplates','moveOvertimeClaimTemplate',
  'overtimeClaimForm','saveOvertimeClaimTemplate','searchOvertimeClaimEmployees','setOvertimeClaimTemplateActive']},
 {reason:'What a Schedule Group deducts from pay for Late In, Early Out and Absent (9f9e4adb): an administrator reads and saves it on the group’s own screen after checking it against employment law, so the AI is never offered any step of it.',names:[
  'attendanceDeductionPayable','attendanceDeductionSettings','saveAttendanceDeductionSettingTx']},
 {reason:'The reads of Attendance Payroll Results (77cc26d7): the page works out which companies the administrator looks after before it calls them, and the assistant has no tool for that page yet.',names:[
  'attendancePayCloseCounts','attendancePayDay','attendancePayEmployee','attendancePayForDates','attendancePayListIds','attendancePayListPage','attendancePayUnsentCompanies']},
 {reason:'Closing attendance (77cc26d7): an administrator reads what stands open, closes, and unlocks with a reason on the page of Attendance Payroll Results. Closing locks the dates for everybody and decides what Payroll is given, so the AI is never offered any step of it.',names:[
  'attendanceCloseAccess','attendanceCloseHistory','attendanceCloseStates','closedAttendanceRefusal','isAttendanceClosedRefusal','readAttendanceClose','readAttendanceCloseCheck',
  'startAttendanceClose','startAttendanceCloseCheck','stopAttendanceClose','storedCloseDays','unlockAttendance']},
]);
