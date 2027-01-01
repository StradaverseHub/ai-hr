// employees.profile_request.reject implements non-own pending scalar-request rejection only; approve/photo/evidence/register paths remain native.
/** Generic tickStepAction remains backlog: onboarding/outcome variants exceed the bounded offboarding action. */
// Bounded hand TP3 opening review leaves broader setTp3Action/form exports backlog.
// Payment-method MY/other-employment review is bounded; the broad legacy export remains backlog.
/** Passport review covers existing MY profiles only. Broad setPassportAction stays backlog:approve for no-row and legacy-country paths. */
/** Bank Information subset is registered separately. Legacy setBankAction stays backlog:approve because its MY fallback is broader than the supported actual-country review. */
/** ADR-0151 §4.2 — every human entry point that can change data, classified for the orchestrator.
 * The tier ceiling also constrains runtime preparation and confirmation. Each owning service
 * keeps its own authorization; the agent reaches an effect only through a registered module action.
 *
 * Keys are server-action files ("use server") mapped export by export, and route files (suffix `#route`)
 * mapped by HTTP method. test/agent-capability-inventory.test.ts fails when an entry point is added, renamed
 * or removed without updating this list, which is how a new screen reaches the agent's backlog in the same
 * change (§4.6a).
 *
 *   registered:<action>  the agent already prepares this effect through that module action
 *   backlog:<tier>       not yet available to the agent; <tier> is the highest tier it may ever get
 *   handoff:<reason>     stays a link to the human screen by policy (§4.4)
 *   internal:<reason>    not a user capability (the Assistant itself, presentation, another client)
 *
 * backlog:automatic is reserved for reads: the test refuses it for a function that revalidates a page or
 * whose name is not a read verb. The initial classification (28 Oct 2026) was derived from names and paths
 * and reviewed for sensitive categories; a tier is fixed when the entry is actually registered.
 */
import {AGENT_ACTIONS,type AgentActionId,type AgentActionOf} from './agent-action-registry';

export {type AgentTier} from './agent-action-tiers';
import type {AgentTier} from './agent-action-tiers';
/** private_case (ADR-0173): a person's own private case and its handlers' acts. The AI never reads, prepares or acts on
 * a case; a routed sensitive turn only links the form. */
export const AGENT_HANDOFF_REASONS=['access_and_authentication','ai_governance','platform_operator','privacy_erasure','payroll_reversal','employment_exit_or_discipline','private_case'] as const;
export const AGENT_INTERNAL_REASONS=['assistant_surface','session_and_presentation','other_client_same_service'] as const;
export type AgentHandoffReason=(typeof AGENT_HANDOFF_REASONS)[number];
export type AgentInternalReason=(typeof AGENT_INTERNAL_REASONS)[number];
export type AgentCapabilityClass=`registered:${AgentActionId}`|`backlog:${Exclude<AgentTier,'handoff'>}`|`handoff:${AgentHandoffReason}`|`internal:${AgentInternalReason}`;

/** Highest tier each registered module action may use (§4.4), derived from lib/ai/agent-action-registry.ts
 * (WP7). Every one is Confirm, Approve or Handoff today; raising a ceiling is a reviewed change to the
 * registry entry and its app.assistant_action_kind row, with its evidence window (§4.6e). */
export const AGENT_ACTION_TIER_CEILING=Object.freeze(Object.fromEntries(AGENT_ACTIONS.map(action=>[action.id,action.policy.tier]))) as {readonly [K in AgentActionId]:AgentActionOf<K>['policy']['tier']};

/** Category classification is independent of the execution tier. Sensitive entries cannot acquire
 * Automatic authority: the registry's policy type makes a never-Automatic category paired with Automatic a
 * compile error, assertAgentTierPolicy refuses it at runtime, and app.assistant_action_kind refuses it in SQL. */
export const AGENT_ACTION_CATEGORY=Object.freeze(Object.fromEntries(AGENT_ACTIONS.map(action=>[action.id,action.policy.category]))) as {readonly [K in AgentActionId]:AgentActionOf<K>['policy']['category']};
export type RegisteredAgentActionPolicies={[K in AgentActionId]:AgentActionOf<K>['policy']};

export const AGENT_CAPABILITY_INVENTORY:Readonly<Record<string,Readonly<Record<string,AgentCapabilityClass>>>>=Object.freeze({
 "app/automation/templates/email-assets/route.ts#route":{"POST":"backlog:approve"},
 "app/automation/templates/case-files/route.ts#route":{"POST":"backlog:approve"},
 "app/me/document-signing/actions.ts":{"actOnRoutedDocument":"handoff:employment_exit_or_discipline","submitRoutedDocumentCompletion":"backlog:approve","editRoutedDocument":"backlog:approve","refreshRoutedDocument":"internal:session_and_presentation"},
 "app/control-tower/agents/centre-control-actions.ts":{"setAiCentreFunctionAction":"handoff:ai_governance","setAiCentreJobAction":"handoff:ai_governance","setAiCentreStopAction":"handoff:ai_governance"},
 "app/control-tower/agents/disclosure-actions.ts":{"setAiStrictDisclosureAction":"handoff:ai_governance"},
 "app/control-tower/agents/helper-actions.ts":{"createLeaveAgentAction":"handoff:ai_governance","retireLeaveAgentAction":"handoff:ai_governance","setAgentSkillsAction":"handoff:ai_governance"},
 "app/admin/organization/organisation-tagging-actions.ts":{"prepareOrganisationAction":"backlog:approve","decideOrganisationAction":"backlog:approve","publishOrganisationAction":"backlog:approve","retryOrganisationPublicationAction":"backlog:approve"},
 "app/admin/personnel/derived-organisation-actions.ts":{"derivedOrganisationAction":"internal:session_and_presentation"},
 "app/admin/personnel/search/route.ts#route":{"POST":"internal:session_and_presentation"},
 "app/personnel/list/route.ts#route":{"POST":"internal:session_and_presentation"},
 "app/admin/users/[userId]/account/actions.ts":{"accountAction":"handoff:access_and_authentication","accountHistoryAction":"handoff:access_and_authentication","generatePasswordAction":"handoff:access_and_authentication"},
 "app/org/export/route.ts#route":{"POST":"backlog:approve"},
 "app/admin/organization/report/route.ts#route":{"POST":"backlog:approve"},
 "app/org/actions.ts":{"designateRoot":"backlog:approve"},
 "app/admin/settings/login/password-policy-actions.ts":{"savePasswordPolicyAction":"handoff:access_and_authentication"},
 "app/admin/settings/login/remembered-mfa-actions.ts":{"saveRememberedMfaAction":"handoff:access_and_authentication"},
 "app/admin/security-center/errors/actions.ts":{"reviewErrorRecordAction":"handoff:access_and_authentication"},
 "app/admin/security-center/password-policy/actions.ts":{"saveFullPasswordPolicy":"handoff:access_and_authentication"},
 "app/admin/users/password-unlock-actions.ts":{"unlockPasswordAccountAction":"handoff:access_and_authentication"},
 // Board 0735d1b7: batch invitation and login merge are human-decided Security Center actions, never AI tools.
 "app/admin/users/invitations/batch/actions.ts":{"cancelInvitationBatchAction":"handoff:access_and_authentication","retryFailedInvitationsAction":"handoff:access_and_authentication","startInvitationBatchAction":"handoff:access_and_authentication"},
 "app/admin/users/duplicates/actions.ts":{"mergeLoginsAction":"handoff:access_and_authentication","undoLoginMergeAction":"handoff:access_and_authentication"},
 "app/admin/users/[userId]/account/external-actions.ts":{"changeExternalAccountDetailsAction":"handoff:access_and_authentication","deleteExternalAccountAction":"handoff:access_and_authentication"},
 "app/admin/users/activation/[personId]/actions.ts":{"changePendingActivationEmailAction":"handoff:access_and_authentication"},
 // Board 179689a3: First-time login temporary password is a human-decided Security Center action, never an AI tool.
 "app/admin/users/first-login-actions.ts":{"firstLoginPasswordAction":"handoff:access_and_authentication"},
 "app/lifecycle/probation/intake/[employmentId]/evidence/route.ts#route":{"POST":"backlog:approve"},
// Probation reshape onto shared HR automation (ADR 2026-11-15-probation-shared-automation): the shared builders, Probation
// access, saved-form import, Personnel postings and routed letter templates. Configuration and postings stay Approve;
// access changes and the Other outcome decision stay with the human screen.
"app/automation/actions.ts":{"readEmailTemplateHistoryAction":"backlog:automatic","dryRunWorkflowAction":"backlog:confirm","dryRunOffboardingWorkflowAction":"backlog:confirm","installProbationDefaultsAction":"backlog:approve","installOffboardingDefaultsAction":"backlog:approve","moveProbationWorkflowsAction":"backlog:approve","saveEmailTemplateAction":"backlog:approve","saveRoutingAction":"backlog:approve","saveWorkflowAction":"backlog:approve","searchPeopleAction":"backlog:automatic","searchProbationCasesAction":"backlog:automatic","searchContractReviewersAction":"backlog:automatic","searchOffboardingCasesAction":"backlog:automatic","checkContractRoutingAction":"backlog:confirm","documentTemplateAction":"backlog:approve","documentTemplateUsageAction":"backlog:confirm","documentTemplateVersionsAction":"backlog:confirm","dryRunContractWorkflowAction":"backlog:confirm","loadContractTemplatePreviewAction":"backlog:confirm","saveAssignmentGroupsAction":"handoff:access_and_authentication","saveBusinessPartnersAction":"handoff:access_and_authentication","saveDocumentTemplateAction":"backlog:approve","searchAssignmentGroupPeopleAction":"backlog:confirm","searchBusinessPartnerPeopleAction":"backlog:confirm","searchBusinessPartnerScopeOptionsAction":"backlog:confirm","searchContractCasesAction":"backlog:confirm","searchContractRoutingCasesAction":"backlog:confirm","searchContractTemplateCasesAction":"backlog:confirm","sendTestEmailAction":"backlog:confirm"},
// Contract decisions, signing, Personnel postings and manual workflows remain native human handoffs.
// Pure scoped reads are backlog metadata only; configuration never registers a runnable AI action.
 "app/automation/templates/assets/actions.ts":{"readContractEmailFilePage":"backlog:automatic"},
 "app/automation/templates/assets/route.ts#route":{"POST":"backlog:confirm"},
 "app/lifecycle/contracts/postings/actions.ts":{"approveContractPostingAction":"handoff:employment_exit_or_discipline","confirmContractPayrollAction":"handoff:employment_exit_or_discipline","saveContractPostingAction":"handoff:employment_exit_or_discipline"},
 "app/lifecycle/contracts/shared-actions.ts":{"actSharedApproval":"handoff:employment_exit_or_discipline","actSharedLetter":"handoff:employment_exit_or_discipline","adoptSharedCase":"handoff:employment_exit_or_discipline","bindSharedEmployee":"handoff:employment_exit_or_discipline","confirmSharedPay":"handoff:employment_exit_or_discipline","editSharedLetter":"handoff:employment_exit_or_discipline","openSharedPeriod":"handoff:employment_exit_or_discipline","previewSharedDecision":"handoff:employment_exit_or_discipline","readSharedDecisionPreview":"backlog:automatic","readSharedEmailReconciliations":"backlog:automatic","readSharedFallbacks":"backlog:automatic","readSharedLetterState":"backlog:automatic","readSharedManualWorkflows":"backlog:automatic","readSharedPeriods":"backlog:automatic","readSharedSetup":"backlog:automatic","recordSharedDecline":"handoff:employment_exit_or_discipline","saveSharedForm":"backlog:approve","saveSharedMember":"handoff:access_and_authentication","saveSharedRole":"handoff:access_and_authentication","saveSharedSettings":"handoff:access_and_authentication","searchSharedPeople":"backlog:automatic","startSharedManualWorkflow":"handoff:employment_exit_or_discipline","startSharedSetup":"backlog:approve","submitSharedDecision":"handoff:employment_exit_or_discipline"},
// Mixed resignation commands and posting actions include signatures, termination and workflow continuation;
// their whole surface stays a human handoff. Reload only reconciles the existing browser's case state.
"app/resignation/actions.ts":{"loadResignationCommunications":"internal:session_and_presentation","testResignationMessage":"handoff:employment_exit_or_discipline","editResignationMessage":"handoff:employment_exit_or_discipline","loadResignationOffboarding":"backlog:automatic","reloadResignationCase":"internal:session_and_presentation","runResignationCommand":"handoff:employment_exit_or_discipline","submitOwnResignation":"handoff:employment_exit_or_discipline","uploadOwnResignationFile":"handoff:employment_exit_or_discipline"},
"app/lifecycle/offboarding/postings/actions.ts":{"approveOffboardingPostingAction":"handoff:employment_exit_or_discipline","rejectOffboardingPostingAction":"handoff:employment_exit_or_discipline","retryOffboardingPostingAction":"handoff:employment_exit_or_discipline","saveOffboardingPostingAction":"handoff:employment_exit_or_discipline"},
"app/lifecycle/probation/access/actions.ts":{"addMemberAction":"handoff:access_and_authentication","changeMemberAction":"handoff:access_and_authentication","retireRoleAction":"handoff:access_and_authentication","revokeMemberAction":"handoff:access_and_authentication","saveRoleAction":"handoff:access_and_authentication","saveSuperiorRuleAction":"handoff:access_and_authentication"},
"app/lifecycle/probation/intake/saved-forms/route.ts#route":{"POST":"backlog:approve"},
"app/lifecycle/probation/postings/actions.ts":{"approvePostingAction":"backlog:approve","savePostingEventAction":"backlog:approve"},
"app/lifecycle/probation/templates/actions.ts":{"deleteLetterTemplate":"backlog:approve","previewTemplateForCase":"backlog:automatic","saveRoutedLetterTemplate":"backlog:approve"},
 "app/lifecycle/probation/actions.ts":{"saveLetterCompletion":"backlog:approve","overrideLetterCompletion":"backlog:approve","refreshLetterCompletion":"backlog:approve","reviewLetterPersonnel":"handoff:employment_exit_or_discipline","editLetterContent":"handoff:employment_exit_or_discipline","decideOtherOutcome":"handoff:employment_exit_or_discipline","recordLowResultAction":"backlog:approve","refreshCompanySettings":"backlog:approve","resendLetter":"backlog:approve","retireCompanySetting":"backlog:approve","saveSettingsScope":"backlog:approve","requestActivation":"backlog:approve","activationStatus":"internal:session_and_presentation","addFollowup":"backlog:approve","adjudicateOfflineFinal":"handoff:employment_exit_or_discipline","admitCase":"backlog:approve","applyDateShift":"backlog:approve","approveCutover":"handoff:platform_operator","approveLegacyReconciliation":"handoff:platform_operator","assignAccess":"handoff:access_and_authentication","bootstrapPreparer":"handoff:access_and_authentication","overrideRoute":"handoff:access_and_authentication","performReview":"handoff:employment_exit_or_discipline","prepareCutover":"handoff:platform_operator","prepareDefaults":"backlog:approve","prepareLetter":"backlog:approve","previewLetter":"backlog:automatic","previewWorkflow":"backlog:automatic","proposeOfflineFinal":"handoff:employment_exit_or_discipline","readPublicationRetirement":"backlog:automatic","reconcileDates":"backlog:approve","releaseLetter":"handoff:employment_exit_or_discipline","replaceSigner":"handoff:access_and_authentication","requestDateShift":"backlog:approve","requestLegacyReconciliation":"handoff:platform_operator","retirePublication":"backlog:approve","saveConfiguration":"backlog:approve","saveDraft":"backlog:approve","saveLetterTemplate":"backlog:approve","saveWorkflow":"backlog:approve","signLetter":"handoff:employment_exit_or_discipline","stageIntake":"backlog:approve","supersedeDateShift":"backlog:approve"},
 "app/lifecycle/probation/[id]/[partId]/evidence/route.ts#route":{"POST":"backlog:approve"},
 "app/lifecycle/contracts/workflows/actions.ts":{"previewWorkflowAction":"backlog:automatic","saveWorkflowAction":"backlog:approve"},
 "app/lifecycle/contracts/templates/actions.ts":{"exportTemplatesAction":"backlog:approve","publishTemplateAction":"backlog:approve","saveTemplateAction":"backlog:approve"},
 "app/lifecycle/contracts/actions.ts":{"readContractLetterEditor":"backlog:automatic","readContractRetirementContext":"backlog:automatic","runContractCommand":"handoff:employment_exit_or_discipline"},
 "app/lifecycle/v9/email-assets/route.ts#route":{"POST":"backlog:confirm"},
 "app/lifecycle/v9/files/[caseId]/route.ts#route":{"POST":"handoff:employment_exit_or_discipline"},
 "app/lifecycle/requisitions/offboarding/[id]/actions.ts":{"updateRequisitionItem":"handoff:employment_exit_or_discipline"},
 "app/lifecycle/v9/actions.ts":{"setupV9":"handoff:access_and_authentication","saveV9Config":"handoff:access_and_authentication","removeV9Workflow":"handoff:access_and_authentication","restoreV9Workflow":"handoff:access_and_authentication","readV9WorkflowRemoval":"backlog:automatic","createV9Offboarding":"handoff:employment_exit_or_discipline","commandV9":"handoff:employment_exit_or_discipline","readV9Case":"backlog:automatic","readV9Email":"backlog:automatic","readV9Workflow":"backlog:automatic","readV9UpdatedEmail":"backlog:automatic","readV9PersonnelPreview":"backlog:automatic","previewV9WorkflowPlan":"backlog:automatic"},
 "app/me/lifecycle/actions.ts":{"openLifecycleDocument":"backlog:approve","submitOwnLifecycleCompletion":"backlog:approve","saveOwnLifecycleDocument":"backlog:confirm","updateOwnLifecycleTask":"backlog:confirm","reportOwnLifecycleReturn":"backlog:confirm","updateOwnLifecycleReturn":"backlog:confirm","saveOwnLifecycleEquipmentReceipt":"backlog:confirm"},
 // HR correction effects stay unregistered and require an Approve review before any future integration.
 "app/admin/personnel/information-correction-actions.ts":{"informationContextAction":"backlog:approve","previewInformationAction":"backlog:automatic","saveInformationAction":"backlog:approve","previewInformationUploadAction":"backlog:approve","confirmInformationUploadAction":"backlog:approve"},
  "app/payroll/setup/corrections-actions.ts": {"savePayrollCorrections": "handoff:payroll_reversal"},
 "app/admin/scheduled-actions/actions.ts":{"configureRunnerAction":"handoff:platform_operator"},
 "app/admin/settings/email-templates/actions.ts":{"saveEmailDesignAction":"backlog:confirm","loadEmailDesignHistoryAction":"backlog:automatic","uploadEmailDesignAssetAction":"backlog:confirm","sendEmailDesignTestAction":"backlog:confirm"},
 "app/admin/actions.ts":{"archiveBusinessUnitAction":"backlog:confirm","archiveClockingLocationAction":"backlog:confirm","archiveCompanyAction":"backlog:confirm","archiveCostCenterAction":"backlog:confirm","archiveDepartmentAction":"backlog:confirm","archiveLeaveTypeAction":"backlog:confirm","archiveLocationAction":"backlog:confirm","archivePositionAction":"backlog:confirm","archiveUserAction":"handoff:access_and_authentication","assignRoleAction":"handoff:access_and_authentication","closeReplacementLeaveYearAction":"backlog:confirm","countEmployeesInScopeAction":"backlog:automatic","createBusinessUnitAction":"backlog:confirm","createClockingLocationAction":"backlog:confirm","createCompanyAction":"backlog:confirm","createCostCenterAction":"backlog:confirm","createDepartmentAction":"backlog:confirm","createGradeGroupAction":"backlog:confirm","createHolidayGroupAction":"backlog:confirm","createLeaveTypeAction":"backlog:confirm","createLocationAction":"backlog:confirm","createPositionAction":"backlog:confirm","deleteClockingLocationAction":"backlog:confirm","deleteCompanyAction":"backlog:confirm","deleteCostCenterAction":"backlog:confirm","deleteDepartmentAction":"backlog:confirm","deleteGradeGroupAction":"backlog:confirm","deleteHolidayAction":"backlog:confirm","deleteHolidayGroupAction":"backlog:confirm","deleteLeaveTypeAction":"backlog:confirm","deletePositionAction":"backlog:confirm","duplicateLeaveTypeAction":"backlog:confirm","inviteUserAction":"handoff:access_and_authentication","openLeaveYearAction":"backlog:confirm","previewEarnedAccrualAction":"backlog:automatic","removeCompanyBankProfileAction":"backlog:confirm","removeCompanyLogoAction":"backlog:confirm","removeCompanyStatutoryAuthorityAction":"backlog:confirm","restoreClockingLocationAction":"backlog:confirm","restoreLocationAction":"backlog:confirm","revokeInvitationAction":"handoff:access_and_authentication","revokeRoleAction":"handoff:access_and_authentication","runEarnedAccrualAction":"backlog:confirm","runToilExpiryAction":"backlog:confirm","saveCompanyGeneralTabAction":"backlog:confirm","saveHolidayAction":"backlog:confirm","saveLeaveTypeTabAction":"backlog:approve","setAssistantGrantAction":"handoff:access_and_authentication","setAttendancePolicyAction":"backlog:confirm","setCompanyBankProfileAction":"backlog:confirm","setCompanyLogoAction":"backlog:confirm","setCompanyParentAction":"backlog:approve","setCompanyStatutoryAction":"backlog:confirm","setCompanyStatutoryAuthorityAction":"backlog:confirm","setLeaveTypeRulesAction":"backlog:confirm","updateBusinessUnitAction":"backlog:confirm","updateClockingLocationAction":"backlog:confirm","updateCompanyAction":"backlog:confirm","updateCompanyDefaultCycleAction":"backlog:confirm","updateCostCenterAction":"backlog:confirm","updateDepartmentAction":"backlog:confirm","updateGradeGroupAction":"backlog:confirm","updateHolidayGroupAction":"backlog:confirm","updateLeaveTypeAction":"backlog:confirm","updateLocationAction":"backlog:confirm","updatePositionAction":"backlog:confirm"},
 "app/attendance/individual/[date]/formula-actions.ts":{"readAttendancePayItemAction":"backlog:automatic"},
 "app/admin/attendance-allowance/actions.ts":{"archiveAllowancePolicyAction":"backlog:confirm","previewAllowanceEmployeeSelection":"backlog:automatic","saveAllowancePolicyFormAction":"backlog:confirm","searchAllowanceEmployeeValues":"backlog:automatic","searchAllowanceEmployees":"backlog:automatic","setAllowanceStatusAction":"backlog:confirm","transferAllowanceAction":"backlog:confirm"},
 "app/admin/attendance-policy/device-actions.ts":{"revokeDeviceAction":"backlog:confirm"},
 "app/admin/attendance-policy/offline-clocking-actions.ts":{"saveOfflineClockingAction":"backlog:confirm"},
 "app/admin/attendance-policy/rule-actions.ts":{"copyAttendanceRuleAction":"backlog:confirm","createAttendanceRuleAction":"backlog:confirm","deleteAttendanceRuleAction":"backlog:confirm","saveScheduleGroupGeneralAction":"backlog:confirm","setAttendanceRuleStatusAction":"backlog:confirm","updateAttendanceRuleAction":"backlog:confirm"},
 "app/admin/attendance/approval-workflow/actions.ts":{"archiveAttendanceWorkflowAction":"backlog:confirm","attendanceWorkflowWarningPageAction":"internal:session_and_presentation","generateAttendanceWorkflowPreviewAction":"backlog:confirm","previewAttendanceWorkflowAction":"backlog:automatic","searchAttendanceApproversAction":"backlog:automatic","searchAttendanceWorkflowEmployeesAction":"backlog:automatic","restoreAttendanceWorkflowAction":"backlog:confirm","retireAttendanceWorkflowAction":"backlog:confirm","saveAttendanceWorkflowAction":"backlog:confirm"},
 "app/admin/attendance/file-mappings/actions.ts":{"deleteClockingMappingAction":"backlog:confirm","duplicateClockingMappingAction":"backlog:confirm","saveClockingMappingAction":"backlog:confirm","setClockingMappingActiveAction":"backlog:confirm"},
 "app/admin/attendance/schedule-assignment/actions.ts":{"bulkAssignScheduleGroupAction":"backlog:confirm","removeScheduleArrangementAction":"backlog:confirm","saveScheduleAssignmentAction":"backlog:confirm","setScheduleGroupAssignmentAction":"registered:attendance.schedule_group.maintain"},
 // Board cd72cebb: the shift's Auto Pre-Planned Overtime setting. It makes plans for everyone on the shift, so a person saves it.
 "app/admin/attendance/auto-overtime-actions.ts":{"saveShiftAutoOvertimeAction":"backlog:confirm"},
 // Board cd72cebb: a shift's overtime windows. The check only reads; accepting a pay difference or a company with too little closed
 // payroll, and ending the windows, is a person's decision, and the database refuses an AI agent (migration 10470). Changing the
 // windows changes pay, as every other shift save.
 "app/admin/attendance/[shiftId]/overtime-windows/actions.ts":{"acceptShiftWindowCompaniesAction":"backlog:approve","acceptShiftWindowDifferencesAction":"backlog:approve","endShiftWindowsAction":"backlog:approve","saveShiftWindowsAction":"backlog:confirm","startShiftWindowCheckAction":"backlog:confirm"},
 "app/admin/attendance/schedule/actions.ts":{"saveScheduleGroupAllowedShiftsAction":"backlog:confirm","saveScheduleGroupAttendanceAction":"backlog:confirm","saveScheduleGroupControlAction":"backlog:confirm","saveScheduleGroupOvertimeAction":"backlog:confirm","saveScheduleGroupOvertimeSettingAction":"backlog:confirm","saveScheduleGroupWeekAction":"backlog:confirm"},
 "app/admin/attendance/schedule/overtime-switch-actions.ts":{"acceptOvertimeRulesDifferencesAction":"backlog:approve","acceptOvertimeRulesGroupsAction":"backlog:approve","startOvertimeRulesCheckAction":"backlog:confirm","switchOvertimeRulesAction":"backlog:approve"},
 "app/admin/attendance/schedule/rotation-actions.ts":{"saveRotationAction":"backlog:confirm"},
 "app/admin/attendance/settings/ot-claimable/actions.ts":{"checkOvertimeClaimMatchesAction":"backlog:automatic","deleteOvertimeClaimTemplateAction":"backlog:approve","listOvertimeClaimFiltersAction":"backlog:automatic","moveOvertimeClaimTemplateAction":"backlog:approve","saveOvertimeClaimTemplateAction":"backlog:approve","searchOvertimeClaimEmployeesAction":"backlog:automatic","setOvertimeClaimTemplateActiveAction":"backlog:approve"},
 "app/admin/attendance/settings/overtime-patterns/actions.ts":{"activateOvertimePatternAction":"backlog:confirm","calculateOvertimeDayAction":"backlog:automatic","cancelOvertimeAssignmentAction":"backlog:confirm","closeOvertimeAssignmentAction":"backlog:confirm","deleteOvertimePatternAction":"backlog:confirm","editOvertimePatternAction":"backlog:confirm","overtimeChoicesAction":"backlog:confirm","overtimePositionChoicesAction":"backlog:confirm","previewOvertimeEligibilityAction":"backlog:automatic","previewOvertimeEmployeeAction":"backlog:automatic","previewOvertimeSampleAction":"backlog:automatic","readOvertimeTransferAction":"backlog:automatic","saveOvertimeDraftAction":"backlog:confirm","transferOvertimePayrollAction":"backlog:confirm"},
 "app/admin/attendance/shift-actions.ts":{"archiveShiftAction":"backlog:confirm","copyShiftAction":"backlog:confirm","createShiftAction":"backlog:confirm","deleteShiftAction":"backlog:confirm","saveShiftPayAction":"backlog:confirm","unarchiveShiftAction":"backlog:confirm","updateShiftAction":"backlog:confirm"},
 "app/admin/card-assignment/actions.ts":{"saveCardIdAction":"backlog:confirm"},
 "app/admin/attendance/shift-import/route.ts#route":{"POST":"backlog:confirm"},
 "app/admin/card-assignment/import/route.ts#route":{"POST":"backlog:confirm"},
 "app/admin/claims/actions.ts":{"archiveClaimFormFieldAction":"backlog:confirm","archiveClaimItemAction":"backlog:confirm","archiveClaimTypeAction":"backlog:confirm","createClaimFormFieldAction":"backlog:confirm","createClaimItemAction":"backlog:confirm","createClaimTypeAction":"backlog:confirm","deleteClaimTypeAction":"backlog:confirm","moveClaimFormFieldAction":"backlog:confirm","updateClaimFormFieldAction":"backlog:confirm","updateClaimItemAction":"backlog:confirm","updateClaimTypeAction":"backlog:confirm"},
 "app/admin/claims/limits/actions.ts":{"setGradeClaimLimitsAction":"backlog:confirm"},
 "app/admin/claims/mileage/actions.ts":{"setMileageRateTableAction":"backlog:confirm"},
 "app/admin/claims/reimbursements/actions.ts":{"markReimbursementsPaidAction":"backlog:approve"},
 "app/admin/holidays/pack-load-actions.ts":{"previewHolidayPackAction":"backlog:confirm","startHolidayPackLoadAction":"backlog:confirm","stopHolidayPackLoadAction":"backlog:confirm"},
 "app/admin/holidays/replacements/actions.ts":{"adjustReplacementAction":"backlog:confirm","saveReplacementPolicyAction":"backlog:confirm"},
 "app/admin/job-descriptions/actions.ts":{"configureAction":"backlog:confirm","removeAttachmentAction":"backlog:confirm","saveDraftAction":"backlog:confirm","transitionAction":"backlog:confirm","uploadAction":"backlog:confirm"},
 "app/admin/leave-approval/actions.ts":{"assignApprovalTemplateAction":"backlog:approve","deleteApprovalTemplateAction":"backlog:approve","previewApprovalTemplateAction":"backlog:automatic","saveApprovalTemplateAction":"backlog:approve","setApprovalTemplateActiveAction":"backlog:approve","setTenantDefaultTemplateAction":"backlog:approve","unassignApprovalTemplateAction":"backlog:approve"},
 "app/admin/leave-config/approval-chains/actions.ts":{"archiveLeaveWorkflowAction":"backlog:approve","checkLeaveWorkflowArchiveAction":"backlog:automatic","checkLeaveWorkflowValuesAction":"backlog:automatic","deleteLeaveWorkflowAction":"backlog:approve","restoreLeaveWorkflowAction":"backlog:approve","saveLeaveWorkflowAction":"backlog:approve","saveLeaveWorkflowOrderAction":"backlog:approve","searchLeaveWorkflowCompaniesAction":"backlog:automatic","searchLeaveWorkflowEmployeesAction":"backlog:automatic","searchLeaveWorkflowValuesAction":"backlog:automatic"},
 "app/admin/leave-config/bf-import/actions.ts":{"commitLeaveBfImportAction":"backlog:approve","reverseLeaveBfImportAction":"backlog:approve","validateLeaveBfImportAction":"backlog:automatic"},
 "app/admin/leave-config/earned-accrual/actions.ts":{"previewEarnedAccrualWithReasonAction":"backlog:automatic"},
 "app/admin/leave-config/history-import/actions.ts":{"commitLeaveHistoryImportAction":"backlog:approve","validateLeaveHistoryImportAction":"backlog:automatic"},
 "app/admin/leave-config/leave-credit/actions.ts":{"grantLeaveCreditRowsAction":"registered:toil.credit.grant","leaveCreditGrantClaimReviewAction":"backlog:approve","leaveCreditGrantContextAction":"backlog:approve","leaveCreditGrantDayFactsAction":"backlog:approve","readReplacementCreditAttendanceAction":"backlog:automatic","readReplacementCreditDatesAction":"backlog:automatic","readReplacementCreditDayAction":"backlog:automatic","readReplacementCreditDetailsAction":"backlog:automatic","readReplacementCreditHistoryAction":"backlog:automatic","reverseLeaveCreditAction":"backlog:approve","searchReplacementCreditEmployeesAction":"backlog:automatic"},
 "app/admin/leave-config/entitlement-tables/coverage-actions.ts":{"explainEntitlementCoverageAction":"backlog:automatic","listEntitlementCoverageAction":"backlog:automatic","readEmployeeTablesAction":"backlog:automatic","readEntitlementCoverageAction":"backlog:automatic"},
 "app/admin/leave-config/employee-picker-actions.ts":{"readPastedEmployeesAction":"backlog:automatic","searchEmployeePicksAction":"backlog:automatic"},
 "app/admin/leave-config/leave-credit/rules/actions.ts":{"listReplacementCreditHistoryAction":"backlog:automatic","listReplacementRequestEmployeesAction":"backlog:automatic","saveReplacementCreditCompaniesAction":"backlog:confirm","saveReplacementCreditSettingsAction":"backlog:confirm","saveReplacementRequestSelectionAction":"backlog:approve","searchReplacementRequestSelectionAction":"backlog:automatic","setReplacementCreditInUseAction":"backlog:confirm"},
 // Board f03e1456: Leave Settings > Leave Reasons. Adding, renaming and (de)activating a reason changes the list every
 // employee picks from; a person keeps it through the screen (Confirm), like the other Leave Settings lists.
 "app/admin/leave-config/reasons/actions.ts":{"createLeaveReasonAction":"backlog:confirm","renameLeaveReasonAction":"backlog:confirm","setLeaveReasonActiveAction":"backlog:confirm"},
 // Board 0fad018e: Leave Settings > Shared Leave Groups. Creating, editing and deleting a group left app/admin/actions.ts for
 // the page's own file; saving is one action. A person keeps them through the screen (Confirm), as before.
 "app/admin/leave-config/shared-groups/actions.ts":{"deleteLeaveSharedGroupAction":"backlog:confirm","saveLeaveSharedGroupAction":"backlog:confirm"},
 "app/admin/leave-config/types/carry-and-payroll-actions.ts":{"cancelTableCarryAction":"backlog:approve","confirmTableCarryAction":"backlog:approve"},
 // Board a32e894e revision 4: what the leave type's two prompts ask before a person makes it inactive or deletes it.
 // Read-only checks of one leave type (Automatic); the change itself is app/admin/actions.ts's own action.
 "app/admin/leave-config/types/leave-type-check-actions.ts":{"checkFollowReplacementCreditAction":"backlog:automatic","checkLeaveTypeDeleteAction":"backlog:automatic","checkLeaveTypeInactiveAction":"backlog:automatic","checkLeaveTypeWorkflowAction":"backlog:automatic","checkNoBalanceAction":"backlog:automatic"},
 "app/admin/leave/adjustments/actions.ts":{"applyLeaveAdjustmentAction":"registered:leave.adjustment.apply","getAdjustmentReviewAction":"backlog:automatic","listAdjustmentAudienceAction":"backlog:automatic","previewLeaveAdjustmentAction":"backlog:automatic","readLeaveAdjustmentDetailsAction":"backlog:automatic","reverseLeaveAdjustmentAction":"backlog:approve"},
 "app/admin/leave/entitlements/templates/actions.ts":{"countEligibilityTargetsAction":"backlog:automatic","createEligibilityRuleAction":"backlog:approve","deleteEligibilityRuleAction":"backlog:approve","deleteEntitlementTemplateAction":"backlog:approve","retireEligibilityRuleAction":"backlog:approve","retireEntitlementTemplateAction":"backlog:approve","setLeaveTypeDefaultTemplateAction":"backlog:approve","updateEligibilityRuleAction":"backlog:approve","updateEntitlementTemplateAction":"backlog:approve"},
 // Board 1472380d: a table created with its employees. The creation writes the table and its eligibility, so it is Approve like the
 // edit above; the check only reads.
 "app/admin/leave/entitlements/templates/create-actions.ts":{"checkNewEntitlementTableAction":"backlog:automatic","createEntitlementTableAction":"backlog:approve"},
 // Board 1472380d: the Overlapped Tables panel. Follow This Table takes employees out of an entitlement table, so it is Approve like
 // Save Selection below; the list only reads.
 "app/admin/leave/entitlements/templates/overlap-actions.ts":{"followEntitlementTableAction":"backlog:approve","searchEntitlementOverlapAction":"backlog:automatic"},
 // Board 16282297: an entitlement table's own employees. Save Selection writes eligibility like the rule editor beside it
 // (Approve); the panel page and the list only read.
 "app/admin/leave/entitlements/templates/selection-actions.ts":{"listEntitlementSelectionSourcesAction":"backlog:automatic","listEntitlementTableEmployeesAction":"backlog:automatic","saveEntitlementSelectionAction":"backlog:approve","searchEntitlementSelectionAction":"backlog:automatic"},
 "app/admin/leave/generate/actions.ts":{"readGenerationRunAction":"backlog:automatic","readGenerationRunAddedAction":"backlog:automatic","readGenerationRunEmployeesAction":"backlog:automatic","readGenerationRunFailedAction":"backlog:automatic","readGenerationRunsAction":"backlog:automatic","readGenerationSelectionAction":"backlog:automatic"},
 "app/admin/leave/import/actions.ts":{"commitLeaveImportAction":"backlog:approve","validateLeaveImportAction":"backlog:automatic"},
 "app/admin/lifecycle/actions.ts":{"loadDefaultsAction":"backlog:automatic","resetStepsAction":"backlog:confirm","saveCatalogueAction":"backlog:confirm","saveCompanyAction":"backlog:confirm","saveFieldsAction":"backlog:confirm","saveProvisionsAction":"backlog:confirm","saveStepsAction":"backlog:confirm","setStaffAction":"backlog:confirm"},
 "app/admin/loans/actions.ts":{"amendLoanAction":"backlog:approve","cancelLoanAction":"backlog:approve","createLoanAction":"backlog:approve","resumeLoanAction":"backlog:approve","settleLoanAction":"backlog:approve","suspendLoanAction":"backlog:approve"},
 "app/admin/notice-board/[id]/attachments/route.ts#route":{"POST":"backlog:confirm"},
 "app/admin/notice-board/actions.ts":{"archiveNoticeAction":"backlog:confirm","createNoticeAction":"backlog:confirm","deleteNoticeAction":"backlog:confirm","duplicateNoticeAction":"backlog:confirm","publishNoticeAction":"backlog:confirm","restoreNoticeAction":"backlog:confirm","updateNoticeAction":"backlog:confirm"},
 "app/admin/organization/registration-actions.ts":{"saveRegistrationClassification":"backlog:approve"},
 "app/admin/organization/statutory-tab-actions.ts":{"saveCompanyStatutoryTabAction":"backlog:confirm","searchStatutorySignatoriesAction":"internal:session_and_presentation"},
 "app/admin/pay-components/actions.ts":{"archiveComponentAction":"backlog:confirm","createComponentAction":"registered:typed_pay_components.create","deleteComponentAction":"backlog:confirm","draftPayRuleAction":"backlog:confirm","previewPayRuleAction":"backlog:automatic","searchPreviewEmployeesAction":"backlog:automatic","seedCatalogAction":"backlog:confirm","updateComponentAction":"backlog:confirm"},
 "app/admin/pay-components/import/route.ts#route":{"POST":"backlog:confirm"},
 "app/admin/payroll-config/actions.ts":{"savePayrollConfigAction":"backlog:confirm"},
 "app/admin/payroll-cycle/actions.ts":{"copyCycleAction":"backlog:confirm","deleteCycleAction":"backlog:confirm","seedCatalogAction":"backlog:confirm","setActiveAction":"backlog:confirm","upsertCycleAction":"backlog:confirm"},
 "app/admin/payroll-permissions/actions.ts":{"deletePayrollPermissionAction":"handoff:access_and_authentication","setPayrollPermissionAction":"handoff:access_and_authentication"},
 "app/admin/payroll-policy/actions.ts":{"assignPolicyAction":"backlog:confirm","copyPolicyAction":"backlog:confirm","createPolicyAction":"backlog:confirm","deletePolicyAction":"backlog:confirm","setStatusAction":"backlog:confirm","updatePolicyAction":"backlog:confirm"},
 "app/admin/personnel/[employmentId]/actions.ts":{"addDelegationAction":"backlog:approve","changeEmploymentCompanyAction":"backlog:approve","correctHireDetailsAction":"backlog:approve","createMovementEventAction":"registered:employees.movement.transfer","deleteEmployeeDocumentAction":"backlog:approve","editCompensationAction":"registered:employees.compensation.maintain","correctDirectSuperiorPeriodAction":"backlog:approve","editMovementEventAction":"backlog:approve","endDelegationAction":"backlog:approve","removePersonPhotoAction":"backlog:approve","replaceEmployeeDocumentAction":"backlog:approve","reverseMovementEventAction":"backlog:approve","saveAttendanceTabAction":"backlog:approve","saveBankStatutoryTabAction":"backlog:approve","saveCardIdFieldAction":"backlog:approve","saveJobTabAction":"backlog:approve","savePayrollTabAction":"backlog:approve","saveProfileTabAction":"backlog:approve","setBankAction":"backlog:approve","setClockingControlAction":"backlog:approve","setCompensationAction":"registered:employees.compensation.maintain","setComplianceFieldsAction":"backlog:approve","setContactAddressAction":"backlog:approve","setDefaultShiftAction":"backlog:approve","setDirectSuperiorAction":"registered:org.reporting.change","setEmploymentBlacklistAction":"handoff:employment_exit_or_discipline","setEmploymentComponentAction":"backlog:approve","setEmploymentHolidayCalendarAction":"backlog:approve","setEmploymentInfoAction":"backlog:approve","setEmploymentScheduleGroupAction":"backlog:approve","setIcAction":"backlog:approve","setLocationAction":"backlog:approve","setOthersStatutoryAction":"backlog:approve","setPassportAction":"backlog:approve","setPaymentMethodAction":"backlog:approve","setPersonAction":"backlog:approve","setPersonPhotoAction":"backlog:approve","setStatutoryAction":"registered:country-my.statutory.update","setTaxAction":"backlog:approve","setTp3Action":"backlog:approve","supersedeCompensationAction":"registered:employees.compensation.maintain","updateEmployeeDocumentMetaAction":"registered:employees.document_metadata.maintain","uploadEmployeeDocumentAction":"backlog:approve","saveMovementPageAction":"backlog:approve"},
 // employees.cost_allocation.maintain is a bounded complete replace/clear review. These broad native
 // exports retain backlog status: oversized or incompletely visible timelines/catalogs hand off.
 "app/admin/personnel/[employmentId]/cost-allocation-actions.ts":{"previewCostAllocationsAction":"backlog:automatic","readCostAllocationsAction":"backlog:automatic","saveCostAllocationsAction":"backlog:approve"},
 "app/admin/personnel/[employmentId]/rehire-actions.ts":{"rehireEmploymentAction":"backlog:approve","rollBackRehireAction":"backlog:approve"},
 "app/admin/personnel/[employmentId]/cp38-actions.ts":{"addCp38Action":"backlog:approve","deleteCp38Action":"backlog:approve","editCp38Action":"backlog:approve","terminateCp38Action":"backlog:approve"},
 "app/admin/personnel/[employmentId]/dependent-actions.ts":{"addDependentAction":"registered:employees.family.maintain","archiveDependentAction":"registered:employees.family.maintain","editDependentAction":"registered:employees.family.maintain"},
 "app/admin/personnel/[employmentId]/emergency-contact-actions.ts":{"addEmergencyContactAction":"registered:employees.emergency_contact.maintain","deleteEmergencyContactAction":"registered:employees.emergency_contact.maintain","editEmergencyContactAction":"registered:employees.emergency_contact.maintain"},
 "app/admin/personnel/[employmentId]/encashment-actions.ts":{"adjustEncashmentAction":"backlog:approve","unfreezeEncashmentAction":"backlog:approve"},
 "app/admin/personnel/[employmentId]/holiday-calendar-actions.ts":{"saveHolidayCalendarAssignmentAction":"backlog:approve"},
 "app/admin/personnel/[employmentId]/incentive-actions.ts":{"revokeIncentiveDeclarationAction":"backlog:approve","saveIncentiveDeclarationAction":"backlog:approve"},
 "app/admin/personnel/[employmentId]/leave-benefit-date-actions.ts":{"previewLeaveBenefitDateAction":"backlog:automatic","readLeaveBenefitDateHistoryAction":"backlog:automatic","saveLeaveBenefitDateAction":"backlog:approve"},
 "app/admin/personnel/[employmentId]/qualification-actions.ts":{"addQualificationAction":"registered:employees.qualification.maintain","archiveQualificationAction":"registered:employees.qualification.maintain","editQualificationAction":"registered:employees.qualification.maintain"},
 "app/admin/personnel/[employmentId]/tax-selection-actions.ts":{"savePayrollTaxSelectionAction":"backlog:approve"},
 // Profile person/update sections are supported by employees.workforce_profile.maintain; this composite
 // export also reaches qualification/emergency/dependent kinds, which remain distinct pending parity.
 "app/admin/personnel/[employmentId]/workforce-record-actions.ts":{"saveWorkforceCodeAction":"registered:employees.code.maintain","saveWorkforceRecordAction":"backlog:approve"},
 "app/admin/personnel/actions.ts":{"decideProfileChangeAction":"backlog:approve"},
 "app/admin/personnel/column-actions.ts":{"resetEmployeeColumnsAction":"backlog:approve","saveEmployeeColumnsAction":"backlog:approve"},
 "app/admin/personnel/export-actions.ts":{"startPersonnelDetailsExportAction":"backlog:confirm"},
 "app/admin/personnel/import/actions.ts":{"associateReusedEmployeeImportHeaderAction":"backlog:approve","beginEmployeeImportEvaluationAction":"backlog:approve","commitImportAction":"registered:employees.import","eraseOwnImportEvaluationMetadataAction":"handoff:privacy_erasure","prepareEmployeeImportEvaluationCommitAction":"backlog:approve","recordEmployeeImportEvaluationTelemetryAction":"backlog:approve","reopenEmployeeImportEvaluationAction":"backlog:approve","validateImportAction":"backlog:automatic"},
 "app/admin/personnel/import/assistance-actions.ts":{"assistPersonnelImportHeadersAction":"backlog:approve","preparePersonnelImportHeadersAction":"backlog:approve","reopenPersonnelImportHeadersAction":"backlog:approve"},
 "app/admin/personnel/import/bank-statutory/jobs/[jobId]/route.ts#route":{"POST":"backlog:approve","PUT":"backlog:approve"},
 "app/admin/personnel/import/bank-statutory/jobs/route.ts#route":{"POST":"backlog:approve"},
 "app/admin/personnel/import/bank-statutory/upload/route.ts#route":{"POST":"backlog:approve"},
 "app/admin/personnel/import/cost-allocation-actions.ts":{"allocationImportReferencesAction":"backlog:approve","allocationWorkbookReferencesAction":"backlog:approve","confirmAllocationImportAction":"backlog:approve"},
 "app/admin/personnel/import/cost-allocation/upload/route.ts#route":{"POST":"backlog:approve"},
 "app/admin/personnel/import/employee/upload/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/admin/personnel/import/history/actions.ts":{"previewImportRevertAction":"backlog:automatic","revertImportAction":"backlog:approve"},
 "app/admin/personnel/import/movement-actions.ts":{"commitMovementAction":"backlog:approve","movementCatalogAction":"backlog:approve","previewMovementAction":"backlog:automatic"},
 "app/admin/personnel/import/movement/route.ts#route":{"POST":"backlog:approve"},
 "app/admin/personnel/import/section-actions.ts":{"commitSectionAction":"backlog:approve","registerRecordsAction":"backlog:approve","validateSectionAction":"backlog:automatic"},
 "app/admin/personnel/new/actions.ts":{"checkEmployeeCodeAction":"backlog:automatic","createDraftAction":"backlog:approve","createEmployeeAction":"backlog:approve","discardDraftAction":"backlog:approve","removeDraftPhotoAction":"backlog:approve","saveDraftAction":"backlog:approve","suggestWorkEmailAction":"backlog:automatic","uploadDraftPhotoAction":"backlog:approve"},
 "app/admin/personnel/profile-changes/actions.ts":{"decideProfileChangeAction":"backlog:approve","rerouteProfileChangeAction":"backlog:approve"},
 "app/admin/privacy/actions.ts":{"erasePersonPiiAction":"handoff:privacy_erasure"},
 "app/admin/privacy/case-handlers/actions.ts":{"designateCaseHandlerAction":"handoff:access_and_authentication","revokeCaseHandlerAction":"handoff:access_and_authentication"},
 "app/admin/rewards/access/actions.ts":{"decideRewardAccessRequestAction":"handoff:access_and_authentication","previewRewardAccessBatchAction":"backlog:automatic","previewRewardAccessCopyAction":"backlog:automatic","saveRewardAccessBatchAction":"handoff:access_and_authentication"},
 "app/admin/rewards/access/policy-actions.ts":{
  "beginRewardViewAsAction":"handoff:access_and_authentication","endRewardViewAsAction":"handoff:access_and_authentication",
  "previewRewardRolePermissionBatchAction":"handoff:access_and_authentication","saveRewardRolePermissionBatchAction":"handoff:access_and_authentication","decideRewardRolePermissionRequestAction":"handoff:access_and_authentication",
  "saveRewardPersonalPageAction":"handoff:access_and_authentication",
 },
 "app/admin/rewards/access/users-actions.ts":{"markRewardAccessReviewedAction":"handoff:access_and_authentication","saveRewardAccessUserAction":"handoff:access_and_authentication"},
 "app/admin/rewards/actions.ts":{"cancelRewardAction":"registered:rewards.cancel_review"},
 "app/admin/rewards/budgets-limits/actions.ts":{"previewBudgetsAction":"internal:session_and_presentation","saveBudgetsAction":"backlog:approve"},
 "app/admin/rewards/cycle-readiness/actions.ts":{"openCompaniesAction":"backlog:approve","openRewardCycleAction":"backlog:approve","signReadinessItemAction":"backlog:approve"},
 "app/admin/rewards/config-items/actions.ts":{"removeConfigItemAction":"backlog:approve","restoreConfigItemAction":"backlog:approve"},
 "app/rewards/[unitId]/team/transfer-actions.ts":{"decideTransferAction":"backlog:approve","raiseTransferAction":"backlog:approve","reverseTransferAction":"backlog:approve"},
 "app/rewards/[unitId]/team/team-actions.ts":{"acceptDataUpdateAction":"backlog:approve","applyTeamDataCorrectionAction":"backlog:approve","confirmDataChangeAction":"backlog:approve","dataRefreshStatusAction":"internal:session_and_presentation","decideTeamAction":"backlog:approve","lumpPlanAction":"backlog:approve","requestDataRefreshAction":"backlog:approve","saveTeamCell":"backlog:approve","searchSuccessorsAction":"internal:session_and_presentation"},
 "app/admin/rewards/exemptions/actions.ts":{"addSharingEvidenceAction":"backlog:approve","previewExemptionAction":"internal:session_and_presentation","previewSharingAction":"internal:session_and_presentation","saveExemptionAction":"backlog:approve","saveSharingAction":"backlog:approve"},
 "app/admin/rewards/eligibility/actions.ts":{"resetEligibilityAction":"backlog:approve","saveEligibilityDateAction":"backlog:approve"},
 "app/admin/rewards/organisation/actions.ts":{"copyTimelineAction":"backlog:approve","decideOrgChangeAction":"backlog:approve","deleteTimelineItemAction":"backlog:approve","markOrgChangesReviewedAction":"backlog:approve","markTimelineItemDoneAction":"backlog:approve","moveRouteDueAction":"backlog:approve","reorderTimelineAction":"backlog:approve","saveOrgGridAction":"backlog:approve","savePatAction":"backlog:approve","saveTimelineItemAction":"backlog:approve","searchOrgEmployeesAction":"internal:session_and_presentation","setEcGradeAction":"backlog:approve","setOrgSeatAction":"backlog:approve"},
 "app/admin/rewards/data-centre/actions.ts":{
  "applyDataCorrectionAction":"backlog:approve","certifyDataCheckAction":"backlog:approve","decideCaseAction":"backlog:approve",
  "saveSalaryStructureAction":"backlog:approve","uploadSalaryStructureAction":"backlog:approve",
  // 5932fc04: IR / ER cases are discipline records; the AI never reads, prepares or changes them (a link to the screen only).
  "saveErCaseAction":"handoff:employment_exit_or_discipline","closeErCaseAction":"handoff:employment_exit_or_discipline",
  "previewErCaseUploadAction":"handoff:employment_exit_or_discipline","applyErCaseUploadAction":"handoff:employment_exit_or_discipline",
  "searchErCaseEmployeesAction":"internal:session_and_presentation",
 },
 "app/admin/rewards/libraries/actions.ts":{
  "decideLibraryAction":"backlog:approve","importLibraryAction":"internal:session_and_presentation","restoreLibraryAction":"backlog:approve","saveLibraryAction":"backlog:approve",
 },
 "app/admin/rewards/limit-controls/actions.ts":{
  "previewLimitSaveAction":"internal:session_and_presentation","previewReapplyAction":"internal:session_and_presentation","reapplyAction":"backlog:approve","saveLimitAction":"backlog:approve",
 },
 "app/admin/rewards/matrices/actions.ts":{"saveBonusMonthsAction":"backlog:approve","saveBranchFactorsAction":"backlog:approve","saveMeritMatrixAction":"backlog:approve"},
 "app/admin/rewards/matrices/branch-rating-actions.ts":{
  "branchHeadcountPeopleAction":"internal:session_and_presentation","copyBranchRatingsAction":"backlog:approve","previewBranchRatingUploadAction":"internal:session_and_presentation","saveBranchRatingRowsAction":"backlog:approve","saveBranchRatingUploadAction":"backlog:approve",
 },
 "app/admin/rewards/data-centre/yer-actions.ts":{
  "copyYerAction":"backlog:approve","previewYerUploadAction":"internal:session_and_presentation","saveYerRowAction":"backlog:approve","saveYerUploadAction":"backlog:approve",
 },
 "app/admin/rewards/pat-inputs/actions.ts":{
  "previewPatBatchAction":"internal:session_and_presentation","previewPatImportAction":"internal:session_and_presentation","savePatBatchAction":"backlog:approve",
 },
 "app/admin/rewards/review-plans/actions.ts":{
  "previewYearAction":"backlog:automatic","createYearAction":"backlog:approve",
  "previewGridAction":"backlog:automatic","refreshGridAction":"internal:session_and_presentation","saveGridAction":"backlog:approve",
  "previousChoicesAction":"internal:session_and_presentation","acceptSuggestionsAction":"internal:session_and_presentation",
  "createReviewsAction":"backlog:approve","reviewJobAction":"internal:session_and_presentation",
  "classifyCompanyAction":"backlog:approve",
 },
 "app/rewards/history-upload/actions.ts":{
  "previewHistoryAction":"backlog:automatic","importHistoryAction":"backlog:approve",
  "historyProgressAction":"internal:session_and_presentation","stopHistoryAction":"backlog:confirm",
 },
 "app/admin/rewards/shared/actions.ts":{"classifySharedRewardCompanyAction":"backlog:approve","changeSharedRewardExclusionAction":"backlog:confirm","loadSharedRewardTakenAction":"backlog:automatic","saveSharedRewardPolicyAction":"backlog:confirm"},
 "app/admin/rewards/uploaded/actions.ts":{"createUploadedAction":"backlog:approve"},
 "app/admin/settings/actions.ts":{"archiveBusinessUnitAction":"backlog:confirm","archiveCostCenterAction":"backlog:confirm","archiveDepartmentAction":"backlog:confirm","archivePositionAction":"backlog:confirm","assignLabelCompaniesAction":"backlog:confirm","copyLabelsToCompaniesAction":"backlog:confirm","createBusinessUnitAction":"backlog:confirm","createCostCenterAction":"backlog:confirm","createDepartmentAction":"backlog:confirm","createPositionAction":"backlog:confirm","deleteCostCenterAction":"backlog:confirm","deleteDepartmentAction":"backlog:confirm","deletePositionAction":"backlog:confirm","removeJobGradeGridAction":"backlog:confirm","restoreJobGradeGridAction":"backlog:confirm","saveJobGradesGridAction":"backlog:confirm","saveLabelsGridAction":"backlog:confirm","setCompanySharedLabelsAction":"backlog:confirm","setLabelCriteriaAction":"backlog:confirm","setLabelGlobalAction":"backlog:confirm","unassignLabelCompaniesAction":"backlog:confirm","updateBusinessUnitAction":"backlog:confirm","updateCostCenterAction":"backlog:confirm","updateDepartmentAction":"backlog:confirm","updatePositionAction":"backlog:confirm"},
 "app/admin/settings/dashboard/actions.ts":{"createCardAction":"backlog:confirm","deleteCardAction":"backlog:confirm","setStatusAction":"backlog:confirm","updateCardAction":"backlog:confirm"},
 "app/admin/settings/dashboard/home-actions.ts":{"saveHomeConfigurationAction":"backlog:confirm"},
 "app/admin/settings/organisation-names/actions.ts":{"saveOrganisationNamesAction":"backlog:confirm"},
// Board 4972accf — API Builder sends employee data to another system and holds its sign-in secrets: no assistant action
// (plan); a second person approves every version. The assistant links the screen.
"app/admin/settings/api-builder/actions.ts":{"saveConnectionAction":"handoff:access_and_authentication","archiveConnectionAction":"handoff:access_and_authentication","testTokenAction":"handoff:access_and_authentication","saveActionAction":"handoff:access_and_authentication","deleteActionAction":"handoff:access_and_authentication","setActionPausedAction":"handoff:access_and_authentication","requestApprovalAction":"handoff:access_and_authentication","decideApprovalAction":"handoff:access_and_authentication","withdrawApprovalAction":"handoff:access_and_authentication","sendTestAction":"handoff:access_and_authentication","runNowAction":"handoff:access_and_authentication"},
 "app/admin/settings/entra/actions.ts":{"saveEntra":"handoff:access_and_authentication","testEntra":"handoff:access_and_authentication","bindEntra":"handoff:access_and_authentication","retryEntra":"handoff:access_and_authentication","reconcileEntra":"handoff:access_and_authentication"},
 "app/admin/settings/email/actions.ts":{"activateEmailDraft":"handoff:access_and_authentication","deactivateEmailConnection":"handoff:access_and_authentication","saveEmailDraft":"handoff:access_and_authentication","saveEmailRetention":"handoff:access_and_authentication","testEmailDraft":"handoff:access_and_authentication","saveLifecycleSenderName":"handoff:access_and_authentication"},
 "app/admin/settings/email/demo-actions.ts":{"testDemoSmtpConnection":"internal:session_and_presentation"},
 "app/admin/settings/employee-id/actions.ts":{"createConfigAction":"backlog:confirm","deleteConfigAction":"backlog:confirm","setStatusAction":"backlog:confirm","updateConfigAction":"backlog:confirm"},
 "app/admin/settings/hiring-defaults/actions.ts":{"saveHiringDefaultsAction":"backlog:confirm"},
 "app/admin/settings/hiring-defaults/templates/actions.ts":{"deleteHiringTemplateAction":"backlog:confirm","hiringTemplateCatalogsAction":"internal:session_and_presentation","saveHiringTemplateAction":"backlog:confirm","setHiringTemplateActiveAction":"backlog:confirm","setHiringTemplatesEnabledAction":"backlog:confirm"},
 "app/admin/settings/login/actions.ts":{"saveLoginPresentationAction":"handoff:access_and_authentication","saveSessionPolicyAction":"handoff:access_and_authentication"},
 "app/admin/settings/movement/actions.ts":{"deleteMovementEventTypeAction":"backlog:confirm","deleteTerminationReasonAction":"backlog:confirm","saveMovementEventTypeAction":"backlog:confirm","saveTerminationReasonAction":"backlog:confirm","setMovementEventTypeActiveAction":"backlog:confirm","setTerminationReasonActiveAction":"backlog:confirm"},
 "app/admin/settings/notifications/actions.ts":{"retryAccountEmailAction":"backlog:confirm","retryWorkflowEmail":"backlog:confirm","saveWorkflowEmailPolicy":"backlog:confirm"},
 "app/admin/settings/people-general/actions.ts":{"savePeopleGeneralAction":"backlog:confirm"},
 "app/admin/settings/profile-requests/actions.ts":{"previewNamedProfileRoutingAction":"backlog:automatic","saveNamedProfileRoutingAction":"backlog:confirm","saveOwnPhotoSettingAction":"backlog:confirm","saveProfileRequestApproverAction":"backlog:confirm","saveProfileRequestFieldsAction":"backlog:confirm"},
 "app/admin/settings/system-labels/errors/route.ts#route":{"POST":"backlog:confirm"},
 "app/admin/settings/system-labels/head-choices/route.ts#route":{"POST":"internal:session_and_presentation"},
 "app/admin/settings/system-labels/import-actions.ts":{"importLabelsAction":"backlog:confirm","previewLabelsAction":"backlog:automatic"},
 "app/admin/settings/system-labels/import/route.ts#route":{"POST":"backlog:confirm"},
 "app/admin/settings/system-labels/profile-options/actions.ts":{"createProfileOptionAction":"backlog:confirm","deleteProfileOptionAction":"backlog:confirm","removeProfileOptionAction":"backlog:confirm","saveProfileOptionsAction":"backlog:confirm","seedProfileOptionsAction":"backlog:confirm","setProfileOptionActiveAction":"backlog:confirm","updateProfileOptionAction":"backlog:confirm"},
 "app/admin/settings/work-email/actions.ts":{"deleteWorkEmailTemplateAction":"backlog:confirm","saveWorkEmailTemplateAction":"backlog:confirm","setWorkEmailGeneratorAction":"backlog:confirm","setWorkEmailTemplateActiveAction":"backlog:confirm"},
 "app/admin/system-testing/actions.ts":{"createTestCaseAction":"backlog:confirm","raiseRunAsFeedbackAction":"backlog:confirm","recordTestRunAction":"backlog:confirm","updateTestCaseAction":"backlog:confirm"},
 "app/admin/system-testing/workspace-actions.ts":{"assignTestingCaseAction":"backlog:confirm","beginTestingExecutionAction":"backlog:confirm","confirmTestingCatalogueAction":"backlog:confirm","raiseLegacyTestingFeedbackAction":"backlog:confirm","raiseTestingFeedbackAction":"backlog:confirm","requestTestingRetestAction":"backlog:confirm","saveTestingInstructionAction":"backlog:confirm","saveTestingObservationAction":"registered:system_testing.execution.save"},
 "app/admin/users/access/actions.ts":{"previewAccessConfigurationAction":"handoff:access_and_authentication","saveAccessConfigurationAction":"handoff:access_and_authentication"},
 "app/admin/users/manual-actions.ts":{"cancelManualAccountAction":"handoff:access_and_authentication","createManualAccountAction":"handoff:access_and_authentication","resumeManualAccountAction":"handoff:access_and_authentication"},
 "app/api/assistant/module-actions/route.ts#route":{"POST":"internal:assistant_surface"},
 "app/api/assistant/own-leave/route.ts#route":{"POST":"internal:assistant_surface"},
 "app/api/assistant/turn-stream/route.ts#route":{"POST":"internal:assistant_surface"},
 "app/api/mobile/v2/ask/route.ts#route":{"POST":"internal:assistant_surface"},
 "app/api/attendance/clock/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/employee-choices/route.ts#route":{"POST":"internal:session_and_presentation"},
 "app/api/home/greetings/route.ts#route":{"POST":"internal:session_and_presentation"},
 "app/api/home/interactions/route.ts#route":{"POST":"internal:session_and_presentation"},
 "app/api/leave/calendar/people/route.ts#route":{"POST":"internal:session_and_presentation"},
 "app/api/leave/inquiry/employees/route.ts#route":{"POST":"internal:session_and_presentation"},
 "app/api/mobile/v1/clock-attempts/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v1/clock-device/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v1/clock-location/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v1/clock/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v1/integrity/enrollment/begin/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v1/integrity/enrollment/complete/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v1/integrity/key-receipt/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v1/integrity/revoke/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v1/leave-preview/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v1/leave-requests/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v1/submission-abandon/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v2/attendance/applications/[id]/withdraw/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v2/attendance/corrections/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v2/attendance/overtime-plans/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v2/attendance/replacement-leave/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v2/claims/[id]/cancel/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v2/claims/[id]/delete/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v2/claims/drafts/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v2/claims/drafts/submit/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v2/claims/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v2/documents/share-events/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v2/integrity/android/clock/begin/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v2/integrity/android/clock/complete/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v2/integrity/android/enrollment/begin/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v2/integrity/android/enrollment/complete/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v2/integrity/android/offline/claim/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v2/integrity/android/offline/context/close/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v2/integrity/android/offline/context/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v2/integrity/ios/clock/begin/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v2/integrity/ios/clock/complete/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v2/integrity/ios/offline/claim/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v2/integrity/ios/offline/context/close/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v2/integrity/ios/offline/context/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v2/integrity/key-receipt/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v2/integrity/revoke/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v2/leave/requests/[id]/cancellation/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v2/leave/requests/[id]/withdraw/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v2/notifications/read/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v2/profile/changes/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v2/push/enrollment/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v2/push/revoke/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v2/pack-workspaces/[kind]/[id]/decision/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v2/request-workspaces/[kind]/[id]/decision/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v2/review-workspaces/[kind]/[id]/decision/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v2/tasks/[kind]/[id]/decision/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v2/today/clock-out/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/api/mobile/v2/today/undo/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/approvals/actions.ts":{"approveClaimAction":"registered:approvals.claim.decide","approveCorrectionAction":"registered:approvals.attendance.decide","approveLeaveAction":"registered:approvals.leave.decide","approveProfileChangeAction":"backlog:approve","bulkDecideAction":"backlog:approve","decideLeaveCancellationAction":"backlog:approve","decideLeaveDateAction":"backlog:approve","decideLeaveDatesAction":"backlog:approve","decideResignationAction":"handoff:employment_exit_or_discipline","decideReviewAction":"backlog:approve","selectPendingClaimsAction":"internal:session_and_presentation","submitManagerEvaluationAction":"backlog:approve"},
 "app/assistant/actions.ts":{"askAssistantAction":"internal:assistant_surface"},
 "app/assistant/file-import-actions.ts":{"prepareAssistantImportAction":"internal:assistant_surface"},
 "app/assistant/agent-review-actions.ts":{"createAgentCandidateAction":"internal:assistant_surface","createConversationCandidateAction":"internal:assistant_surface","eraseConversationMetadataAction":"internal:assistant_surface","evaluateAgentCandidateAction":"internal:assistant_surface","evaluateConversationCandidateAction":"internal:assistant_surface","promoteAgentCandidateAction":"internal:assistant_surface","promoteConversationCandidateAction":"internal:assistant_surface","rollbackAgentCandidateAction":"internal:assistant_surface","tryAgentCandidateAction":"internal:assistant_surface"},
 "app/assistant/feedback-actions.ts":{"eraseAgentFeedbackAction":"internal:assistant_surface","saveAgentFeedbackAction":"internal:assistant_surface"},
 "app/assistant/governed-job-actions.ts":{"runGovernedPlanAction":"internal:assistant_surface"},
 "app/assistant/history-privacy-actions.ts":{"eraseAssistantHistoryAction":"internal:assistant_surface"},
 "app/assistant/import-privacy-actions.ts":{"eraseImportPreparationHistoryAction":"internal:assistant_surface"},
 "app/assistant/job-feedback-actions.ts":{"eraseGovernedJobFeedbackAction":"internal:assistant_surface","saveGovernedJobFeedbackAction":"internal:assistant_surface"},
 "app/analytics/ai-actions.ts":{"readProtectedAnalysisAction":"backlog:automatic"},
 "app/analytics/manager-choices/route.ts#route":{"POST":"internal:session_and_presentation"},
 "app/assistant/leave-apply-proposal-actions.ts":{"confirmLeaveApplyProposalAction":"internal:assistant_surface","editLeaveApplyProposalAction":"internal:assistant_surface"},
 "app/assistant/change-card-actions.ts":{"confirmChangeCardAction":"internal:assistant_surface","discardChangeCardAction":"internal:assistant_surface"},
 "app/assistant/helpers/actions.ts":{"agentHelperRunFormAction":"internal:assistant_surface","grantAgentHelperAction":"handoff:ai_governance","startAgentHelperRunAction":"internal:assistant_surface","stopAgentHelperAction":"handoff:ai_governance"},
 "app/assistant/attendance-request-proposal-actions.ts":{"confirmAttendanceRequestProposalAction":"internal:assistant_surface","editAttendanceRequestProposalAction":"internal:assistant_surface"},
 "app/assistant/toil-request-proposal-actions.ts":{"confirmToilRequestProposalAction":"internal:assistant_surface","editToilRequestProposalAction":"internal:assistant_surface"},
 "app/assistant/assigned-decision-proposal-actions.ts":{"confirmAssignedDecisionProposalAction":"internal:assistant_surface","editAssignedDecisionProposalAction":"internal:assistant_surface"},
 // AI v2 Phase 1 slice 3: the own letter request card prepared in chat (core/assistant-actions/letter-request-proposal-confirm.ts).
 "app/assistant/letter-request-proposal-actions.ts":{"confirmLetterRequestProposalAction":"internal:assistant_surface","editLetterRequestProposalAction":"internal:assistant_surface"},
 "app/assistant/own-change-proposal-actions.ts":{"confirmOwnChangeProposalAction":"internal:assistant_surface","editOwnChangeProposalAction":"internal:assistant_surface"},
 "app/assistant/chat-import-actions.ts":{"confirmChatImportAction":"internal:assistant_surface"},
 "app/assistant/loop-clock-out-actions.ts":{"confirmMissedClockOutAction":"internal:assistant_surface"},
 // AI v2 Phase 2 hardening (loops): the person's own one-tap TP3 answer on the Before payroll checklist card; the AI never answers it.
 "app/assistant/payroll-readiness-actions.ts":{"answerTp3PreviousEmployerAction":"internal:assistant_surface"},
 "app/assistant/capacity-actions.ts":{"setCapacityBaselineAction":"handoff:ai_governance"},
 // AI v2 Phase 2 P2-5: the Living Handbook (AI Centre › Policies). People write, confirm and approve policies; the AI never does.
 "app/assistant/policy-actions.ts":{"applyScheduledPolicyValueAction":"handoff:ai_governance","approvePolicyAction":"handoff:ai_governance","createPolicyAction":"handoff:ai_governance","decidePolicyValueAction":"handoff:ai_governance","draftFromVersionAction":"handoff:ai_governance","markTextOnlyAction":"handoff:ai_governance","prepareFromDriftAction":"handoff:ai_governance","readPolicyValuesAction":"handoff:ai_governance","returnPolicyAction":"handoff:ai_governance","saveDraftAction":"handoff:ai_governance","submitPolicyAction":"handoff:ai_governance"},
 // AI v2 Phase 2 P2-6: the learning loops. A card's Confirm/Edit/Discard and an answer's mark record a learning signal for the
 // person's own turn (assistant surface); every other command is an administrator's AI quality decision (AI governance).
 "app/assistant/learning-actions.ts":{"approveCandidateAction":"handoff:ai_governance","decideProposalAction":"handoff:ai_governance","dismissSignalAction":"handoff:ai_governance","editCandidateAction":"handoff:ai_governance","exportCandidateAction":"handoff:ai_governance","markAnswerAction":"internal:assistant_surface","promoteSignalAction":"handoff:ai_governance","recordCardSignalAction":"internal:assistant_surface","reopenCandidateAction":"handoff:ai_governance","reopenSignalAction":"handoff:ai_governance","revertProposalAction":"handoff:ai_governance","setGapStatusAction":"handoff:ai_governance","withdrawCandidateAction":"handoff:ai_governance"},
 // AI v2 Phase 2 P2-1: the employee's own Undo of a clock-out the missed clock-outs loop set (core/loops/undo.ts).
 "app/assistant/loop-undo-actions.ts":{"undoOwnLoopAction":"internal:assistant_surface"},
 "app/assistant/launcher-actions.ts":{"askFromLauncherAction":"internal:assistant_surface","askFromWorkspaceAction":"internal:assistant_surface","loadEarlierChatAction":"internal:assistant_surface","loadMoreChatsAction":"internal:assistant_surface","openStoredChatAction":"internal:assistant_surface","chatImportOfferedAction":"internal:assistant_surface","renderStreamedTurnAction":"internal:assistant_surface","savedAsksForChatAction":"internal:assistant_surface","runSavedAskFromChatAction":"internal:assistant_surface"},
 "app/assistant/chat-actions.ts":{"chatRetentionAction":"internal:assistant_surface","deleteChatAction":"internal:assistant_surface","eraseAllChatsAction":"internal:assistant_surface","listChatsAction":"internal:assistant_surface","setChatRetentionAction":"handoff:ai_governance"},
 "app/assistant/module-plan-actions.ts":{"eraseModuleProposalsAction":"internal:assistant_surface","evaluateHumanPlannerAction":"internal:assistant_surface","proposeModulePlanAction":"internal:assistant_surface"},
 "app/assistant/native-outcome-actions.ts":{"eraseNativeOutcomesAction":"internal:assistant_surface","recordNativeOutcomeAction":"internal:assistant_surface","reopenNativeOutcomeAction":"internal:assistant_surface"},
 "app/assistant/specialist-review-actions.ts":{"createSpecialistCandidateAction":"internal:assistant_surface","evaluateSpecialistCandidateAction":"internal:assistant_surface","promoteSpecialistCandidateAction":"internal:assistant_surface","rollbackSpecialistCandidateAction":"internal:assistant_surface","runSpecialistJobAction":"internal:assistant_surface"},
 "app/attendance/actions.ts":{"decideCorrectionAction":"registered:approvals.attendance.decide"},
 "app/attendance/application-history/actions.ts":{"attendanceHistoryAction":"backlog:confirm","attendanceHistoryBulkAction":"backlog:confirm"},
 "app/attendance/application-history/offline-actions.ts":{"resolveOfflineClaimAction":"backlog:approve"},
 "app/attendance/breakdown/export-actions.ts":{"startAttendanceBreakdownExportAction":"backlog:confirm"},
 "app/attendance/clock/actions.ts":{"clockInAction":"backlog:confirm","clockOutAction":"backlog:confirm","requestClockRemovalAction":"backlog:confirm"},
 "app/attendance/import/actions.ts":{"commitClockingImportAction":"backlog:confirm","validateClockingImportAction":"backlog:automatic"},
 "app/attendance/individual/[date]/actions.ts":{"adminCorrectAttendanceDayAction":"backlog:confirm","rejectAttendanceDayApplicationAction":"backlog:approve","saveAttendanceClockDataAction":"backlog:confirm","saveAttendanceDayChangesAction":"backlog:confirm","saveAttendanceDayScheduleAction":"registered:attendance.day_schedule.correct","submitUnclockedAttendanceWorkAction":"backlog:confirm"},
 "app/attendance/my-records/[date]/actions.ts":{"requestOwnAttendanceDayAction":"registered:attendance.correction.request"},
 "app/attendance/recompute/actions.ts":{"applyRecomputeAction":"backlog:confirm","previewRecomputeAction":"backlog:confirm"},
 "app/auth-actions.ts":{"logoutAction":"handoff:access_and_authentication","requestPasswordResetAction":"handoff:access_and_authentication","signOutUnlinkedAction":"handoff:access_and_authentication"},
 "app/cases/actions.ts":{"addPrivateCaseNoteAction":"handoff:private_case","setPrivateCaseStatusAction":"handoff:private_case"},
 "app/claims/actions.ts":{"cancelClaimAction":"registered:claims.cancel","deleteDraftAction":"backlog:confirm","submitClaimAction":"backlog:confirm","submitDraftsAction":"registered:claims.submit"},
 "app/control-tower/actions/actions.ts":{"approveAgentActionAction":"handoff:ai_governance"},
 "app/control-tower/agents/actions.ts":{"applyBulkAssistantAction":"handoff:ai_governance","clearGroupAllowanceAction":"handoff:ai_governance","clearUserAllowanceAction":"handoff:ai_governance","setAiAllowanceAction":"handoff:ai_governance","setAiFeatureAction":"handoff:ai_governance","setAiFeatureCapAction":"handoff:ai_governance","setAgentActionPauseAction":"handoff:ai_governance","setAiSpendBudgetAction":"handoff:ai_governance","setAssistantPermissionAction":"handoff:ai_governance","setGroupAllowanceAction":"handoff:ai_governance"},
 "app/control-tower/agents/launcher-actions.ts":{"setAssistantLauncherAction":"handoff:ai_governance"},
 "app/control-tower/exceptions/actions.ts":{"markGroupExpectedAction":"backlog:approve"},
 "app/control-tower/loops/actions.ts":{"setLoopPauseAction":"handoff:ai_governance","setLoopSwitchAction":"handoff:ai_governance"},
 "app/control-tower/loops/loop_payroll_audit/actions.ts":{"acknowledgeFindingAction":"handoff:ai_governance","captureAuditNowAction":"handoff:ai_governance","disposeAuditFindingAction":"handoff:ai_governance","grantAuditReaderAction":"handoff:access_and_authentication","recordCorrectionCauseAction":"handoff:ai_governance","revokeAuditReaderAction":"handoff:access_and_authentication","setAuditSettingsAction":"handoff:ai_governance"},
 "app/control-tower/teams/efficiency/actions.ts":{"setStandardTimeAction":"handoff:ai_governance"},
 "app/control-tower/teams/actions.ts":{"confirmStartRunAction":"internal:assistant_surface","discardStartRunAction":"internal:assistant_surface","prepareStartRunAction":"internal:assistant_surface","addTeamMemberAction":"handoff:ai_governance","removeTeamMemberAction":"handoff:ai_governance","searchTeamLoginsAction":"handoff:ai_governance","setTeamDialAction":"handoff:ai_governance","createOwnTeamAction":"handoff:ai_governance","editOwnTeamAction":"handoff:ai_governance","archiveOwnTeamAction":"handoff:ai_governance","createSavedAskAction":"handoff:ai_governance","editSavedAskAction":"handoff:ai_governance","removeSavedAskAction":"handoff:ai_governance","runSavedAskAction":"internal:assistant_surface"},
 "app/control-tower/loops/payroll-cycle/actions.ts":{"acknowledgeCheckAction":"handoff:ai_governance","decideRuleProposalAction":"handoff:ai_governance","decideThresholdProposalAction":"handoff:ai_governance","disposeSwingGroupAction":"handoff:ai_governance","recordSwingDispositionAction":"handoff:ai_governance","resolveAcknowledgedBlockAction":"handoff:ai_governance","revokeAcknowledgementAction":"handoff:ai_governance","setPayrollLearningModeAction":"handoff:ai_governance","setPayrollLoopSettingAction":"handoff:ai_governance"},
 // AI v2 Phase 2 P2-1: a loop's level per company (group administrators) and HR's undo of an automatic loop action.
 "app/control-tower/loops/autonomy-actions.ts":{"changeLoopLimitsAction":"handoff:ai_governance","reviewLoopSampleAction":"handoff:ai_governance","setLoopLevelAction":"handoff:ai_governance","undoLoopActionFromDetailAction":"handoff:ai_governance"},
 "app/control-tower/orchestrator-actions.ts":{"refreshOrchestrationAction":"handoff:ai_governance"},
 "app/delegations/actions.ts":{"createSelfDelegationAction":"backlog:confirm","hrCreateDelegationAction":"backlog:confirm","hrEditDelegationAction":"backlog:confirm","hrRevokeDelegationAction":"backlog:confirm","loadDelegationContextAction":"backlog:automatic","loadEligibleDelegatesAction":"backlog:automatic","revokeSelfDelegationAction":"backlog:confirm"},
 "app/feedback/actions.ts":{"answerBlockingQuestionAction":"backlog:confirm","approveFeedbackPlanAction":"backlog:approve","bulkReviewAction":"backlog:confirm","cancelFeedbackAction":"backlog:confirm","contestFeedbackPlanAction":"backlog:confirm","generateFeedbackPlanNowAction":"backlog:confirm","refuteDeploymentAction":"backlog:confirm","restoreFeedbackAction":"backlog:confirm","submitFeedbackAction":"backlog:confirm"},
 // Board 773bab8f Support Tickets (stage 1): a person writes, answers and confirms their own ticket, and the company's HR
 // administrators answer it on the Support Desk. None is registered with the agent; Confirm is the most it may get.
 "app/support/tickets/actions.ts":{"confirmSupportTicketAction":"backlog:confirm","deleteSupportTicketDraftAction":"backlog:confirm","replySupportTicketAction":"backlog:confirm","saveSupportTicketAction":"backlog:confirm"},
 "app/support/desk/actions.ts":{"deskCloseOrReopenSupportTicketAction":"backlog:confirm","deskCopySupportTicketToFeedbackAction":"backlog:confirm","deskMessageSupportTicketAction":"backlog:confirm","deskResolveSupportTicketAction":"backlog:confirm","deskUpdateSupportTicketAction":"backlog:confirm","onehrCloseTicketAction":"backlog:confirm","onehrReopenTicketAction":"backlog:confirm","onehrAssignTicketAction":"handoff:access_and_authentication"},
 "app/support/uploads/route.ts#route":{"DELETE":"backlog:confirm","POST":"backlog:confirm"},
 "app/i18n-actions.ts":{"setLocale":"internal:session_and_presentation"},
 "app/identity-actions.ts":{"actAs":"handoff:access_and_authentication","signOutDemo":"handoff:access_and_authentication"},
 "app/invite/[token]/activate/actions.ts":{"switchInvitationAccount":"handoff:access_and_authentication"},
 "app/knowledge-base/actions.ts":{"archiveDocumentAction":"backlog:confirm","createArticleAction":"registered:knowledge_base.article.create","restoreDocumentAction":"backlog:confirm","updateDocumentAction":"backlog:confirm","uploadFileAction":"backlog:confirm"},
 "app/leave/actions.ts":{"adminCancelLeaveAction":"backlog:confirm","cancelOwnLeaveAction":"registered:leave.cancel","decideReplacementLeaveRequestAction":"registered:approvals.toil.decide","editLeaveAction":"registered:leave.edit","leaveApplySummaryAction":"backlog:confirm","leaveCreditDayKindAction":"backlog:confirm","leaveCreditExtendedDayAction":"backlog:confirm","previewLeaveApprovalFlowAction":"backlog:automatic","previewLeaveDeductionAction":"backlog:automatic","requestLeaveAction":"registered:leave.apply","requestLeaveCancellationAction":"backlog:confirm","submitReplacementLeaveRequestAction":"registered:toil.replacement.request"},
 "app/leave/application-status/actions.ts":{"decideLeaveApplicationAction":"backlog:approve","decideLeaveApplicationCancellationAction":"backlog:approve","decideLeaveApplicationDatesAction":"backlog:approve","decideLeaveApplicationsAction":"backlog:approve"},
 "app/leave/credit/actions.ts":{"cancelLeaveCreditRequestAction":"backlog:confirm","leaveCreditClaimReviewAction":"backlog:confirm","leaveCreditDayFactsAction":"backlog:confirm","submitLeaveCreditRequestAction":"backlog:confirm"},
 "app/leave/on-behalf/actions.ts":{"bulkDecideLeaveOnBehalfAction":"backlog:approve","decideLeaveCancellationOnBehalfAction":"backlog:approve","decideLeaveDatesOnBehalfAction":"backlog:approve","decideLeaveOnBehalfAction":"backlog:approve","previewLeaveOnBehalfApprovalFlowAction":"backlog:automatic","requestLeaveOnBehalfAction":"backlog:confirm"},
 "app/leave/resubmit-actions.ts":{"leaveResubmissionFormAction":"backlog:confirm","resubmitLeaveAction":"backlog:confirm"},
 "app/letters/approval/actions.ts":{"bulkApprove":"backlog:approve","decideApproval":"backlog:approve","delegateApproval":"backlog:confirm"},
 "app/letters/fields/actions.ts":{"saveField":"backlog:confirm"},
 "app/letters/generate/actions.ts":{"createGeneration":"backlog:confirm","declineLetterRequestAction":"backlog:approve","updateGeneration":"backlog:confirm"},
 "app/letters/register/actions.ts":{"updateRegister":"backlog:confirm"},
 "app/letters/settings/actions.ts":{"savePolicySettings":"backlog:confirm","uploadLetterAsset":"backlog:confirm"},
 "app/letters/settings/request-actions.ts":{"saveLetterRequestOptionsAction":"backlog:confirm"},
 "app/letters/settings/automation/actions.ts":{"saveAutomationSettings":"backlog:confirm"},
 "app/letters/templates/actions.ts":{"previewTemplate":"backlog:automatic","saveTemplate":"backlog:confirm","updateTemplate":"backlog:confirm"},
 "app/lifecycle/actions.ts":{"acknowledgeAction":"registered:lifecycle.acknowledgement.submit","advanceAssetRequestAction":"backlog:confirm","bulkAssetStatusAction":"backlog:confirm","cancelAssetRequestAction":"backlog:confirm","cancelCaseAction":"backlog:confirm","cancelRequisitionAction":"backlog:confirm","commentAction":"backlog:confirm","createAssetRequestAction":"backlog:confirm","createOffboardingAction":"backlog:confirm","createOnboardingAction":"backlog:confirm","createRequisitionAction":"backlog:confirm","decideAssetRequestAction":"backlog:approve","decideRequisitionAction":"backlog:approve","handlerAction":"backlog:confirm","importCommitAction":"backlog:confirm","importPreviewAction":"backlog:confirm","loadCatalogueAction":"backlog:automatic","outcomeAction":"backlog:confirm","provisionAction":"backlog:confirm","registerAssetAction":"backlog:confirm","reopenCaseAction":"backlog:confirm","returnAssetsAction":"backlog:confirm","tickStepAction":"backlog:confirm","undoStepAction":"backlog:confirm","updateAssetAction":"backlog:confirm","updateCaseAction":"backlog:confirm","updateRequisitionAction":"backlog:confirm"},
 "app/lifecycle/onboarding/v31-actions.ts":{"searchOnboardingTaUsers":"backlog:automatic","changeOnboarding":"backlog:confirm","loadOnboardingTask":"backlog:automatic","markOnboardingSeen":"backlog:confirm","saveOnboardingChecklistTasks":"backlog:confirm","saveOnboardingConfig":"backlog:confirm","setupOnboarding":"backlog:confirm","writeOnboardingNote":"backlog:confirm"},
 "app/login/help/actions.ts":{"sendSigninHelpAction":"handoff:access_and_authentication"},
 "app/login/entra/[operation]/route.ts#route":{"POST":"handoff:access_and_authentication"},
 "app/login/api/[operation]/route.ts#route":{"POST":"handoff:access_and_authentication"},
 "app/login/as/route.ts#route":{"POST":"handoff:access_and_authentication"},
 "app/me/actions.ts":{"localizeLeaveError":"backlog:confirm","myCancelAttendanceRequest":"backlog:confirm","myCancelLeave":"registered:leave.cancel","myCheckIn":"backlog:confirm","myCheckOut":"backlog:confirm","myCreateGoal":"backlog:confirm","myDeclinePeerFeedback":"backlog:confirm","myEditGoal":"backlog:confirm","myEditLeave":"registered:leave.edit","myPreviewLeaveDeduction":"backlog:automatic","myRequestCorrection":"registered:attendance.correction.request","myRequestLeave":"registered:leave.apply","myRequestLeaveCancellation":"backlog:confirm","myRequestOvertime":"registered:attendance.overtime.request","myRequestProfileChange":"backlog:confirm","mySubmitPeerFeedback":"backlog:confirm","mySubmitResignation":"handoff:employment_exit_or_discipline","myTp1FormAction":"backlog:confirm","myUpdateContact":"backlog:confirm","myUpdateGoalProgress":"backlog:confirm","myWithdrawOvertimeApplication":"backlog:confirm","myWithdrawOvertimePlan":"backlog:confirm","myWithdrawResignation":"handoff:employment_exit_or_discipline"},
 "app/me/cases/actions.ts":{"openPrivateCaseAction":"handoff:private_case"},
 "app/me/home/actions.ts":{"saveHomePreferencesAction":"backlog:confirm"},
 "app/me/home/privacy-actions.ts":{"saveHomePersonPrivacyAction":"backlog:confirm"},
 "app/me/letters/actions.ts":{"confirmMyLetter":"backlog:confirm","openMyLetter":"backlog:confirm","requestLetterAction":"backlog:confirm"},
 "app/me/notifications/actions.ts":{"saveMyLetterEmailPreferences":"backlog:confirm","saveMyWorkflowEmailPreferences":"registered:notifications.email_preferences.save"},
 "app/me/own-photo-action.ts":{"saveOwnPhotoAction":"backlog:confirm"},
 "app/me/profile-edit-actions.ts":{"readMyProfileMovementAction":"backlog:automatic","saveMyProfileEditAction":"backlog:confirm"},
 "app/me/tp3/actions.ts":{"myTp3FormAction":"backlog:confirm"},
 "app/mobile-preview/actions.ts":{"changeMobileDesignAction":"internal:session_and_presentation"},
 "app/notices/actions.ts":{"acknowledgeNoticeAction":"backlog:confirm","dismissNoticePopupAction":"backlog:confirm","markNoticeViewedAction":"backlog:confirm"},
 "app/notification-actions.ts":{"markAllNotificationsReadAction":"backlog:confirm","markNotificationReadAction":"backlog:confirm"},
 "app/shell-facts-actions.ts":{"refreshShellApprovalFactsAction":"internal:session_and_presentation"},
 "app/onboarding-actions.ts":{"completeOnboardingAction":"internal:session_and_presentation"},
 "app/operator/actions.ts":{"changeCustomerModuleAction":"handoff:platform_operator","createCustomerAction":"handoff:platform_operator","renameCustomerAction":"handoff:platform_operator","requestReissueAction":"handoff:platform_operator","revealActivationUrlAction":"handoff:platform_operator","setCustomerFeedbackMenuAction":"handoff:platform_operator","submitCustomerAction":"handoff:platform_operator"},
 "app/payroll/[batchId]/draft-tax-actions.ts":{"startDraftTaxCheck":"internal:session_and_presentation","getDraftTaxCheck":"internal:session_and_presentation"},
 "app/payroll/[batchId]/import-actions.ts":{"commitComponentImportAction":"backlog:approve","dryRunComponentImportAction":"backlog:approve"},
 "app/payroll/[batchId]/retired-attendance-formula-action.ts":{"reverseRetiredAttendanceFormulaAction":"handoff:payroll_reversal"},
 "app/payroll/[batchId]/leave-followup-actions.ts":{"resolveLeavePayrollExceptionAction":"backlog:approve"},
 "app/payroll/actions.ts":{"closeAction":"registered:payroll.close","deleteDraftBatchAction":"backlog:approve","evaluateAnomaliesAction":"backlog:approve","generateAction":"backlog:approve","narrateAnomalyAction":"backlog:approve","prefillClaimsAction":"backlog:approve","prefillFixedZakatAction":"backlog:approve","prefillLoansAction":"backlog:approve","prefillOvertimeAction":"backlog:approve","prefillShiftDifferentialAction":"backlog:approve","prefillTp1Action":"backlog:approve","proposeHypothesesAction":"backlog:approve","removeEmployeePayrollAction":"handoff:payroll_reversal","reprocessSelectedAction":"backlog:approve","resetAction":"registered:payroll.reset","resolveAnomalyAction":"backlog:approve","setPayrollInputAction":"backlog:approve","transferAllowancesAction":"backlog:approve","unlockAction":"registered:payroll.reopen"},
 "app/payroll/exclusion/actions.ts":{"confirmPayrollExclusionBulkAction":"backlog:approve","payrollExclusionCandidateIdsAction":"backlog:approve","payrollExclusionCandidatesAction":"backlog:approve","payrollExclusionFactsAction":"backlog:approve","payrollExclusionFilterOptionsAction":"backlog:approve","payrollExclusionMatchingAction":"backlog:approve","removePayrollExclusionAction":"backlog:approve","reviewPayrollExclusionBulkAction":"backlog:approve","savePayrollExclusionAction":"backlog:approve"},
 "app/payroll/back-pay/actions.ts":{"approveAndPostBackPayAction":"backlog:approve","calculateBackPayAction":"backlog:approve","cancelBackPayAction":"backlog:approve","verifyBackPayAction":"backlog:approve"},
 "app/payroll/configuration/actions.ts":{"archiveStatutoryAction":"backlog:approve","archiveStatutoryComponentAction":"backlog:approve","saveStatutoryAction":"backlog:approve","setEpfRoundingAction":"backlog:approve","setStatutoryComponentAction":"backlog:approve"},
 "app/payroll/history-import/upload/route.ts#route":{"POST":"backlog:approve"},
 "app/payroll/payment-submission/bank-file/route.ts#route":{"POST":"backlog:approve"},
 "app/payroll/history-import/maintenance-actions.ts":{"previewHistoryMaintenanceAction":"backlog:approve","confirmHistoryMaintenanceAction":"handoff:payroll_reversal"},
 "app/payroll/history-import/workflow-actions.ts":{"confirmHistoryUploadAction":"backlog:approve","previewHistoryRevertAction":"backlog:approve","revertHistoryUploadAction":"handoff:payroll_reversal"},
 // Formula configuration remains native-only; these are inventory ceilings, not registered agent effects.
 // Tax-basis corrections change closed-payroll tax history: the effects stay human, like Payroll Corrections.
 "app/payroll/income-tax-recalculation/actions.ts":{"previewTaxBasisAction":"backlog:approve","confirmTaxBasisAction":"handoff:payroll_reversal","continueTaxBasisAction":"handoff:payroll_reversal","recoverTaxBasisAction":"handoff:payroll_reversal","queueTaxBasisGroupPreviewAction":"backlog:approve","queueTaxBasisGroupConfirmationAction":"handoff:payroll_reversal","taxBasisGroupProgressAction":"internal:session_and_presentation","searchCurrentTaxBasisEmployeesAction":"internal:session_and_presentation"},
 "app/payroll/formula-builder/actions.ts":{"readFormulaCodeChoicesAction":"backlog:automatic","startFormulaDraftAction":"backlog:confirm","readFormulaDraftAction":"backlog:automatic","discardFormulaDraftAction":"backlog:confirm","saveFormulaAction":"backlog:approve","testFormulaAction":"backlog:approve","sampleFormulaAction":"backlog:approve","formulaStateAction":"backlog:approve","deleteFormulaAction":"backlog:approve","saveAccumulationAction":"backlog:approve","searchFormulaEmployeesAction":"backlog:automatic","listFormulaBatchesAction":"backlog:automatic","registerPersonnelFormulaFieldAction":"backlog:approve"},
 "app/payroll/payslip-information/actions.ts":{"copyPayslipInformation":"backlog:approve","savePayslipInformation":"backlog:approve"},
 "app/payroll/outstanding-actions.ts":{"readPayrollOutstandingRefreshAction":"backlog:automatic","requestPayrollOutstandingRefreshAction":"internal:session_and_presentation"},
 "app/payroll/pcb-payment-actions.ts":{"recordPcbPaymentAction":"backlog:approve"},
 "app/payroll/process/registration-warning-action.ts":{"checkRegistrationReadiness":"backlog:automatic"},
 "app/payroll/process/actions.ts":{"checkPayrollCycleReadiness":"backlog:automatic","checkUnattachedForSelection":"backlog:automatic","createRunAction":"registered:multi_cycle_payroll.create_run","fetchPayrollRunEmployees":"backlog:automatic","resumeRunAction":"backlog:approve","runMultiCompanyAction":"backlog:approve","savePayrollDraftsAction":"backlog:approve","validatePayrollSelection":"backlog:automatic"},
 "app/payroll/statutory-forms/filing-history/actions.ts":{"markFiledAction":"backlog:approve","recordReportAction":"backlog:approve","reverseFilingAction":"handoff:payroll_reversal"},
 "app/payroll/reports/ea/[employmentId]/actions.ts":{"amendEaFieldAction":"backlog:approve","clearEaFieldAction":"backlog:approve"},
 "app/payroll/statutory-adjustment/actions.ts":{"previewAdjustmentAction":"backlog:automatic","revertAdjustmentAction":"backlog:approve","saveAdjustmentAction":"backlog:approve"},
 "app/payroll/statutory-forms/[formId]/actions.ts":{"recordReportAction":"backlog:approve"},
 "app/payroll/transaction-submission/actions.ts":{"submissionAttachmentAction":"backlog:approve","submissionEditAction":"backlog:approve","submissionLookupAction":"backlog:approve","submissionReviewAction":"backlog:approve","submissionSettingsAction":"backlog:approve"},
 "app/payroll/transactions/cp38/actions.ts":{"deleteCp38DialogAction":"backlog:approve","saveCp38DialogAction":"backlog:approve"},
 "app/payroll/transactions/deductions-actions.ts":{"adminApproveTp1":"backlog:approve","adminCancelTp1":"backlog:approve","adminDeleteTp1":"backlog:approve","adminDiscardTp1Draft":"backlog:approve","adminRejectTp1":"backlog:approve","adminTp1FormAction":"backlog:approve","saveTp1Action":"backlog:approve"},
 "app/payroll/transactions/fixed/actions.ts":{"archiveFixedTransactionAction":"registered:employees.fixed_item.archive","createFixedTransactionAction":"backlog:approve","removeFixedTransactionDialogAction":"backlog:approve","saveFixedTransactionDialogAction":"backlog:approve"},
 "app/payroll/transactions/import-excel/fixed-actions.ts":{"queueFixedTransactionImportAction":"backlog:approve"},
 "app/payroll/transactions/import-excel/individual-actions.ts":{"submitIndividualImportAction":"backlog:confirm","queueIndividualImportAction":"backlog:approve","revertIndividualImportAction":"handoff:payroll_reversal","cancelIndividualImportAction":"backlog:confirm"},
 "app/payroll/transactions/import-excel/actions.ts":{"commitTxnImportAction":"backlog:approve","validateTxnImportAction":"backlog:automatic"},
 "app/payroll/transactions/individual/actions.ts":{"createIndividualTxnAction":"backlog:approve","createIndividualTxnDayGridAction":"backlog:approve","deleteIndividualTxnAction":"backlog:approve","fetchBatchImpactAction":"backlog:automatic","fetchEmployeeDailyRateBasisAction":"backlog:automatic","fetchEmployeeTxnPanelAction":"backlog:automatic","fetchTxnDetailAction":"backlog:automatic","previewTxnAmountAction":"backlog:automatic","previewTxnAmountsAction":"backlog:automatic","updateIndividualTxnAction":"backlog:approve"},
 "app/payroll/transactions/tp3/actions.ts":{"deleteTp3Action":"backlog:approve","saveTp3Action":"backlog:approve"},
 "app/payroll/transactions/tp3/import-actions.ts":{"checkTp3ImportAction":"backlog:confirm","confirmTp3ImportAction":"backlog:approve","readTp3ImportAction":"backlog:automatic"},
 "app/payroll/transactions/zakat/election-actions.ts":{"saveZakatElectionAction":"backlog:approve"},
 "app/performance/actions.ts":{"acknowledgeAction":"registered:performance.review.acknowledge","approveGoalAction":"backlog:approve","calibrateAction":"backlog:confirm","cancelCheckInAction":"registered:performance.checkin.cancel","closeAction":"backlog:confirm","closeReviewAction":"backlog:confirm","commitCalibrationAction":"backlog:confirm","completeCheckInAction":"registered:performance.checkin.complete","createCycleAction":"backlog:confirm","declineAction":"backlog:confirm","draftManagerReviewAction":"backlog:confirm","enactAction":"backlog:confirm","linkGoalAction":"backlog:confirm","lockGoalSettingAction":"backlog:confirm","openCalibrationAction":"backlog:confirm","openCycleAction":"backlog:confirm","previewEligibilityAction":"backlog:automatic","proposeCalibrationAction":"backlog:confirm","proposeGoalsAction":"backlog:confirm","releaseAction":"backlog:confirm","requestPeerFeedbackAction":"backlog:confirm","scheduleCheckInAction":"backlog:confirm","submitManagerAction":"backlog:confirm","submitSelfAction":"backlog:confirm","submitStageManagerAction":"backlog:confirm","submitStageSelfAction":"backlog:confirm","unlinkGoalAction":"backlog:confirm","uploadAttachmentAction":"backlog:confirm"},
 "app/performance/assessment-reminder-actions.ts":{"assessmentReminderAction":"backlog:confirm","assessmentReminderPersonPreviewAction":"backlog:confirm","assessmentReminderPreviewAction":"backlog:confirm"},
 "app/performance/assessment-rewrite-actions.ts":{"rewriteAssessmentFieldAction":"backlog:confirm"},
 "app/performance/core/kpi-list/actions.ts":{"correctKpiRecordAction":"backlog:approve"},
 "app/performance/leaders/actions.ts":{"addCalibrationGroupMembersAction":"backlog:confirm","applyHodChangeAction":"backlog:approve","applyPersonLineAction":"backlog:approve","appointLeaderSeatAction":"backlog:approve","calibrationGroupMembersAction":"backlog:confirm","changeChairMemberAction":"handoff:access_and_authentication","createCalibrationGroupAction":"backlog:confirm","endBuGroupAction":"backlog:approve","endCalibrationGroupMemberAction":"backlog:confirm","endLeaderSeatAction":"backlog:approve","generateCalibrationScopesAction":"backlog:confirm","joinCalibrationUnitsAction":"backlog:approve","joinUnitsAction":"backlog:approve","previewHodChangeAction":"backlog:automatic","previewPersonLineAction":"backlog:automatic","readPersonLineAction":"backlog:automatic","renameCalibrationGroupAction":"backlog:confirm","retireCalibrationGroupAction":"backlog:approve","saveBuGroupAction":"backlog:approve","saveChairAction":"handoff:access_and_authentication","separateUnitsAction":"backlog:approve","setCalibrationRulesAction":"backlog:approve","setLeaderSwitchAction":"handoff:access_and_authentication","takeOutCalibrationUnitAction":"backlog:approve"},
 "app/performance/onehr-actions.ts":{"agreeDepartmentAction":"backlog:confirm","applyCalibrationFitAction":"backlog:confirm","applyCareerPlanDraftAction":"backlog:confirm","applyDevelopmentSuggestionsAction":"backlog:confirm","askPerformanceGuideAction":"backlog:confirm","assessmentArchitectureAction":"backlog:confirm","assessmentCalibrationPersonAction":"backlog:confirm","assessmentCompanyKpiAction":"backlog:confirm","assessmentCompetencyInsightAction":"backlog:confirm","assessmentGenerateProfilesAction":"backlog:confirm","assessmentIdpFitAction":"backlog:confirm","assessmentInsightAction":"backlog:confirm","assessmentKpiImportAction":"backlog:confirm","assessmentPanelsBuildAction":"backlog:confirm","assessmentPanelsImportAction":"backlog:confirm","assessmentPotentialInsightAction":"backlog:confirm","assessmentRecordInsightAction":"backlog:confirm","assessmentTalentInsightAction":"backlog:confirm","assessmentTalentPersonAction":"backlog:confirm","assessmentWrittenRemarksAction":"backlog:confirm","bulkReleaseAction":"backlog:approve","calibrationConversationAction":"backlog:confirm","captureRatingRecordsAction":"backlog:confirm","careerPlanDraftAction":"backlog:confirm","changeGroupBandAction":"backlog:confirm","developmentSuggestionsAction":"backlog:confirm","enableOnehrAction":"backlog:confirm","finalBandsAction":"backlog:confirm","keepCompetencyReflectionAction":"backlog:confirm","lockGroupPeopleAction":"backlog:confirm","onehrCalibrationAction":"backlog:confirm","onehrCycleAction":"backlog:confirm","onehrDraftAction":"backlog:confirm","onehrFeedbackAction":"backlog:confirm","onehrReviewAction":"backlog:confirm","openPerformanceGuideAction":"backlog:confirm","panelRulesAction":"backlog:approve","performanceAdminAskAction":"backlog:confirm","performanceAdminAssistantAction":"backlog:confirm","performanceAdminToolAction":"backlog:confirm","performanceGuideExportAction":"backlog:confirm","performanceGuideReportAction":"backlog:confirm","previewCalibrationFitAction":"backlog:automatic","reviewConversationAction":"backlog:confirm","saveAssessmentDraftAction":"backlog:confirm","saveAssessmentKpiSettingAction":"backlog:confirm","saveAssessmentTalentRemarkAction":"backlog:confirm","saveCalibrationBandAction":"backlog:confirm"},
 "app/performance/onehr/competency-self-actions.ts":{"askCompetencyAgentAction":"backlog:confirm","readCompetencySelfAction":"backlog:automatic","saveCompetencyAnswersAction":"backlog:confirm","saveCompetencyRemarkAction":"backlog:confirm","submitCompetencySelfAction":"backlog:confirm"},
 "app/performance/onehr/competency/[reviewId]/leave/route.ts#route":{"POST":"backlog:confirm"},
 "app/performance/unit-exclusion-actions.ts":{"endUnitExclusionAction":"backlog:confirm","previewUnitExclusionAction":"backlog:automatic","saveUnitExclusionAction":"backlog:confirm"},
 "app/reports/actions.ts":{"deleteReportAction":"backlog:confirm","draftReport":"backlog:confirm","duplicateReportAction":"backlog:confirm","previewReport":"backlog:automatic","saveAsTemplateAction":"backlog:confirm","saveReportAction":"backlog:confirm","setSharedAction":"backlog:confirm","toggleFavouriteAction":"backlog:confirm"},
 "app/reports/employee-master/actions.ts":{"deleteEmployeeMaster":"backlog:confirm","duplicateEmployeeMaster":"backlog:confirm","masterScheduleRecipients":"backlog:confirm","previewEmployeeMaster":"backlog:automatic","saveEmployeeMaster":"backlog:confirm","saveMasterSchedule":"backlog:confirm"},
 "app/reports/employee-master/export/route.ts#route":{"POST":"backlog:confirm"},
 "app/reports/export/route.ts#route":{"POST":"backlog:confirm"},
 "app/reports/payroll-comparison/actions.ts":{"createPayrollComparisonSampleAction":"backlog:confirm","savePayrollComparisonAction":"backlog:confirm","savePayrollReconciliationRemarkAction":"backlog:approve","saveReconciliationTemplateAction":"backlog:confirm"},
 // The advisor action includes generation, review decisions and settings changes.
 "app/rewards/[unitId]/advisor/actions.ts":{"advisorAction":"handoff:ai_governance"},
 "app/rewards/[unitId]/uploaded/actions.ts":{
  "previewUploadedAction":"internal:session_and_presentation","saveUploadedAction":"backlog:approve","uploadedDecisionAction":"backlog:approve",
 },
 "app/rewards/dashboard-actions.ts":{"saveDashboardAction":"internal:session_and_presentation","saveDashboardKindAction":"internal:session_and_presentation"},
 "app/rewards/offcycle/settings/actions.ts":{"previewOffcycleYearAction":"internal:session_and_presentation","saveOffcycleYearAction":"backlog:approve"},
 "app/rewards/offcycle/actions.ts":{"previewOffcycleAction":"backlog:automatic","listOffcycleCandidatesAction":"backlog:automatic","saveOffcycleRequestAction":"backlog:approve","decideOffcycleAction":"backlog:approve","removeOffcycleRecommendationAction":"backlog:approve"},
 "app/rewards/preparation-actions.ts":{"preparationAction":"backlog:approve"},
 "app/rewards/governance-actions.ts":{"adoptCompanyPatAction":"backlog:approve","refreshCompanyPatBasisAction":"backlog:approve","unitInputsAction":"backlog:approve","exemptionAction":"backlog:approve","confirmGovernanceAction":"backlog:approve","seniorAwardAction":"backlog:approve"},
 "app/rewards/policy-grid-actions.ts":{"loadPreviousRewardPolicyMatrices":"backlog:automatic"},
 "app/rewards/actions.ts":{"calendarAction":"registered:rewards.calendar.update","createRewardAction":"backlog:approve","decideAction":"backlog:approve","deleteRewardAction":"backlog:approve","entryAction":"backlog:approve","saveRewardCell":"backlog:approve","importFactsAction":"backlog:approve","importOnehrAction":"backlog:approve","lumpAction":"backlog:approve","memberAction":"backlog:approve","offcycleAction":"backlog:approve","payWindowKeepAction":"backlog:approve","policyAction":"backlog:approve","postAction":"registered:rewards.post","previewRewardAccessAction":"backlog:automatic","previewRewardLumpAction":"backlog:automatic","previewRewardMultiplierAction":"backlog:automatic","previewSeniorMembershipAction":"backlog:automatic","previewSourceRefreshAction":"backlog:automatic","saveRewardAccessAction":"backlog:approve","saveRewardMultiplierAction":"backlog:approve","saveSeniorMembershipAction":"backlog:approve","saveSourceRefreshAction":"backlog:approve"},
 "app/rewards/approvals/actions.ts":{"boardDecideAction":"backlog:approve","sendReadyAction":"backlog:approve"},
 "app/roster/actions.ts":{"accrueToilAction":"backlog:confirm","assignCellAction":"backlog:confirm","bulkAssignAction":"backlog:confirm","copyRosterAction":"backlog:confirm","generateRosterAction":"backlog:confirm","rowAssignAction":"backlog:confirm","saveRosterRowAction":"backlog:confirm"},
 "app/roster/import/actions.ts":{"commitRosterImportAction":"backlog:confirm","dryRunRosterImportAction":"backlog:confirm"},
 "app/roster/prepare/route.ts#route":{"POST":"backlog:confirm"},
 "app/scope-actions.ts":{"setCompanyScope":"internal:session_and_presentation"},
 "app/system-testing/executions/[id]/attachments/route.ts#route":{"POST":"backlog:confirm"},
 // Admin Today's morning summary (owner decision, 11 Nov 2026): starting or stopping it grants or revokes the person's own
 // mandate to an AI worker. That is the person's own choice about AI authority, so it stays a human-only handoff, like every
 // other AI Centre control: the assistant must never start (or stop) a mandate on someone's behalf.
 "app/today-morning-actions.ts":{"startMorningSummaryAction":"handoff:ai_governance","stopMorningSummaryAction":"handoff:ai_governance"},
 "app/today-agent-run-actions.ts":{"cancelAgentRunAction":"internal:assistant_surface","confirmAgentRunCardAction":"internal:assistant_surface","discardAgentRunCardAction":"internal:assistant_surface","openAgentRunCardAction":"internal:assistant_surface"},
 "app/ui-theme-actions.ts":{"setUiTheme":"internal:session_and_presentation"},
 // Recruitment (slices 1–25): the public careers, accept-link, survey and agency-portal forms are another client of the same
 // services; access grants, candidate erasure and the AI match summary stay human screens; everything else is backlog at
 // approve (people, offers and pay decisions; no recruitment action is registered with the agent).
 "app/careers/[address]/agency/jobs/[jobId]/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/careers/[address]/agency/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/careers/[address]/jobs/[jobId]/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/careers/r/[token]/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/careers/s/[token]/route.ts#route":{"POST":"internal:other_client_same_service"},
 "app/me/referrals/actions.ts":{"submitReferralAction":"backlog:approve"},
 "app/recruitment/actions.ts":{"acceptAgencySubmissionAction":"backlog:approve","addAgencyContractUserAction":"handoff:access_and_authentication","addApplicationFormAction":"backlog:approve","addBackgroundCheckAction":"backlog:approve","addCandidateEntryAction":"backlog:approve","addCandidateTagAction":"backlog:approve","addCandidateToPoolAction":"backlog:approve","addDefaultBackgroundCheckTypesAction":"backlog:approve","addInterviewersAction":"backlog:approve","addJobMemberAction":"handoff:access_and_authentication","addPoolCandidateToJobAction":"backlog:approve","answerScreeningAction":"backlog:approve","archiveSuggestedAction":"backlog:approve","assignAgencyContractAction":"backlog:approve","assignToJobAction":"backlog:approve","associateJobAction":"backlog:approve","blockCandidateAction":"backlog:approve","cancelBackgroundCheckAction":"backlog:approve","cancelCandidateImportAction":"backlog:approve","cancelInterviewAction":"backlog:approve","candidateImportStatusAction":"internal:session_and_presentation","changeJobStatusAction":"backlog:approve","changeRequisitionStatusAction":"backlog:approve","completeBackgroundCheckAction":"backlog:approve","createJobFormAction":"backlog:approve","createRequisitionAction":"backlog:approve","decideAgencyFeeAction":"backlog:approve","decideOfferAction":"backlog:approve","decideReferralRewardAction":"backlog:approve","decideRequisitionAction":"backlog:approve","declineAgencyPortalAction":"backlog:approve","deleteAgencyTagAction":"backlog:approve","deleteArchiveReasonAction":"backlog:approve","deleteBackgroundCheckTypeAction":"backlog:approve","deleteCandidateFileAction":"backlog:approve","deleteCustomFieldAction":"backlog:approve","deleteCustomFieldOptionAction":"backlog:approve","deleteExportTemplateAction":"backlog:approve","deleteInterviewAddressAction":"backlog:approve","deleteInterviewQuestionAction":"backlog:approve","deleteInterviewRoomAction":"backlog:approve","deleteInterviewerGroupAction":"backlog:approve","deletePoolAction":"backlog:approve","deletePositionTemplateAction":"backlog:approve","deleteWaitingRuleAction":"backlog:approve","destroyCandidatesAction":"handoff:privacy_erasure","dissociateJobAction":"backlog:approve","hideToAssignAction":"backlog:approve","markOfferSentAction":"backlog:approve","markRecruitmentTasksReadAction":"internal:session_and_presentation","moveApplicationAction":"backlog:approve","moveCustomFieldAction":"backlog:approve","moveCustomFieldOptionAction":"backlog:approve","previewCandidateImportAction":"backlog:approve","previewInvitationAction":"internal:session_and_presentation","reassignScreeningAction":"backlog:approve","recordAgencyFeeAction":"backlog:approve","recordAgencyPortalAction":"backlog:approve","recordAgencySubmissionAction":"backlog:approve","recordBackgroundCheckAuthorisationAction":"backlog:approve","recordConsentAction":"backlog:approve","recordOfferDecisionAction":"backlog:approve","rejectAgencySubmissionAction":"backlog:approve","rejectApplicationAction":"backlog:approve","removeAgencyAssignmentAction":"backlog:approve","removeAgencyContractFileAction":"backlog:approve","removeAgencyContractUserAction":"handoff:access_and_authentication","removeAgencySubmissionDataAction":"handoff:privacy_erasure","removeCandidateEntryAction":"backlog:approve","removeCandidateFromPoolAction":"backlog:approve","removeCandidateTagAction":"backlog:approve","removeJobMemberAction":"handoff:access_and_authentication","resetCandidateEmailTemplateAction":"backlog:approve","resolveReviewMarkAction":"backlog:approve","retryCandidateEmailAction":"backlog:approve","saveAgencyAction":"backlog:approve","saveAgencyConsultantAction":"backlog:approve","saveAgencyContractAction":"backlog:approve","saveAgencyTagAction":"backlog:approve","saveApprovalFlowAction":"backlog:approve","saveArchiveReasonAction":"backlog:approve","saveBackgroundCheckTypeAction":"backlog:approve","saveCandidateEmailSettingsFormAction":"backlog:approve","saveCandidateEmailTemplateFormAction":"backlog:approve","saveCandidateRestrictedAction":"backlog:approve","saveCustomFieldAction":"backlog:approve","saveCustomFieldOptionAction":"backlog:approve","saveEvaluationFormAction":"backlog:approve","saveExportTemplateAction":"backlog:approve","saveInterviewAddressFormAction":"backlog:approve","saveInterviewQuestionFormAction":"backlog:approve","saveInterviewRoomFormAction":"backlog:approve","saveInterviewerGroupFormAction":"backlog:approve","saveOfferAction":"backlog:approve","saveOfferFieldAction":"backlog:approve","savePoolAction":"backlog:approve","savePositionTemplateFormAction":"backlog:approve","saveTagAction":"backlog:approve","saveTagGroupAction":"backlog:approve","saveWaitingRuleFormAction":"backlog:approve","scheduleInterviewFormAction":"backlog:approve","sendForScreeningAction":"backlog:approve","sendOfferByEmailAction":"backlog:approve","sendRewardToPayrollAction":"backlog:approve","setCandidateResponseAction":"backlog:approve","setCareersPublishedAction":"backlog:approve","setInterviewQuestionRetiredAction":"backlog:approve","setJobCareersPageAction":"backlog:approve","setJobReferralPortalAction":"backlog:approve","setJobReferralRewardAction":"backlog:approve","setPositionTemplateEnabledAction":"backlog:approve","showToAssignAction":"backlog:approve","startBackgroundCheckAction":"backlog:approve","startCandidateImportAction":"backlog:approve","submitOfferAction":"backlog:approve","submitRequisitionAction":"backlog:approve","submitScorecardAction":"backlog:approve","suggestMatchSummaryAction":"handoff:ai_governance","unblockCandidateAction":"backlog:approve","updateAgencyAssignmentAction":"backlog:approve","updateAgencyPortalSettingAction":"backlog:approve","updateCandidateProfileAction":"backlog:approve","updateCareersSettingsAction":"backlog:approve","updateInterviewSettingsAction":"backlog:approve","updateJobAction":"backlog:approve","updateMatchSummarySettingAction":"handoff:ai_governance","updateOfferSettingsAction":"backlog:approve","updatePositionTemplateSettingAction":"backlog:approve","updatePrivacySettingsAction":"backlog:approve","updateProcessAction":"backlog:approve","updateReferralSettingsAction":"backlog:approve","updateRequisitionAction":"backlog:approve","updateStageAction":"backlog:approve","uploadAgencyContractFileAction":"backlog:approve","uploadCandidateFileAction":"backlog:approve","withdrawOfferAction":"backlog:approve","withdrawRequisitionAction":"backlog:approve","withdrawScreeningAction":"backlog:approve"},
 "app/admin/audit/feedback/where/actions.ts":{"saveFeedbackWhereAction":"backlog:approve"},
 "app/admin/notice-board/bar/actions.ts":{"endOneHrBar":"backlog:approve","saveOneHrBar":"backlog:approve"},
 "app/admin/personnel/[employmentId]/onehr-user-role-actions.ts":{"setPersonUserRoleAction":"handoff:access_and_authentication"},
 "app/admin/personnel/import/performance-moves-action.ts":{"importPerformanceMovesAction":"backlog:confirm"},
 "app/me/performance/gradeh/actions.ts":{"ackGradehSelfAction":"backlog:confirm","askGradehSelfAction":"backlog:confirm","previewGradehSelfAction":"backlog:automatic","saveGradehSelfAction":"backlog:confirm"},
 "app/performance/[cycleId]/grade-h/actions.ts":{"checkGradehSettingAction":"backlog:automatic","saveGradehSettingAction":"backlog:approve"},
 "app/performance/bu-kpi-actions.ts":{"saveBuKpiAction":"backlog:approve","takeOffBuKpiAction":"backlog:approve"},
 "app/performance/csf/setup/actions.ts":{"askCsfSetup":"backlog:confirm","saveCsfSetup":"backlog:approve"},
 "app/performance/csf/signing/actions.ts":{"agreeCsf":"backlog:approve","signCsf":"backlog:approve"},
 "app/performance/csf/signing/budget/actions.ts":{"editCsfBudgetLines":"backlog:approve","uploadCsfBudget":"backlog:approve","uploadCsfBudgetLines":"backlog:approve"},
 "app/performance/csf/signing/reset/actions.ts":{"askResetCsf":"backlog:confirm","resetCsf":"backlog:approve"},
 "app/performance/department/gradeh/actions.ts":{"agreeGradehHodAction":"backlog:approve","moveGradehHodAction":"backlog:approve","signGradehHodAction":"backlog:approve"},
 "app/performance/emails/actions.ts":{"cancelQueuedAction":"backlog:approve","saveCopyManagerAction":"backlog:approve","saveEmailWavesAction":"backlog:approve","saveEmailWordsAction":"backlog:approve","saveProgressScheduleAction":"backlog:approve","setEmailSwitchAction":"backlog:approve"},
 "app/performance/gradeh-helper/actions.ts":{"askGradehBuHelperAction":"backlog:confirm","askGradehHodHelperAction":"backlog:confirm"},
 "app/performance/gradeh/actions.ts":{"addGradehAction":"backlog:approve","changeGradehFinalAction":"backlog:approve","changeOfflineResultAction":"backlog:approve","confirmHeldAction":"backlog:approve","gradehFinalAction":"backlog:confirm","gradehForCeoAction":"backlog:confirm","gradehReleaseAction":"backlog:approve","gradehReopenAction":"backlog:confirm","heldPeopleAction":"backlog:confirm","listGradehAction":"backlog:automatic","moveGradehForCeoAction":"backlog:approve","offlineResultAction":"backlog:confirm","offlineResultsAction":"backlog:confirm","openGradehAction":"backlog:confirm","reopenGradehAction":"handoff:access_and_authentication","setHodsAction":"backlog:approve","setHodsBulkAction":"backlog:approve","takeBackOfflineResultAction":"backlog:approve"},
 "app/performance/gradeh/results/actions.ts":{"gradehLevelsAction":"backlog:confirm","gradehResultsAction":"backlog:confirm"},
 "app/performance/idp27-actions.ts":{"draftIdp27Action":"backlog:confirm","saveIdp27Action":"backlog:approve","shareIdp27Action":"backlog:approve"},
 "app/performance/idp27-checkin-actions.ts":{"suggestIdp27RemarkAction":"backlog:automatic","writeIdp27CheckinAction":"backlog:confirm"},
 "app/performance/idp27-feedback-actions.ts":{"writeIdp27FeedbackAction":"backlog:approve"},
 "app/performance/journey-feedback-actions.ts":{"journeyFeedbackAction":"backlog:confirm"},
 "app/performance/onehr/admins/actions.ts":{"addNotifyEmailAction":"handoff:access_and_authentication","giveAdminRoleAction":"handoff:access_and_authentication","removeNotifyEmailAction":"handoff:access_and_authentication","takeAdminRoleAction":"handoff:access_and_authentication"},
 "app/performance/onehr/email-calendar-actions.ts":{"emailDayAction":"backlog:confirm","restoreEmailAction":"backlog:approve","saveTimingAction":"backlog:approve","skipEmailAction":"backlog:approve"},
 "app/performance/onehr/help/actions.ts":{"reportProblemAction":"backlog:confirm"},
 "app/performance/onehr/imports/[kind]/actions.ts":{"answerImportAction":"backlog:approve","applyImportAction":"backlog:approve","passQualityAction":"backlog:approve","uploadImportAction":"backlog:approve"},
 "app/performance/onehr/imports/check/actions.ts":{"holdLineAction":"backlog:approve","settleHeldLineAction":"backlog:approve"},
 "app/performance/onehr/kpi-self-actions.ts":{"addKpiFileAction":"backlog:confirm","askKpiAgentAction":"backlog:confirm","removeKpiFileAction":"backlog:confirm","saveKpiSelfAction":"backlog:confirm","submitKpiSelfAction":"backlog:confirm"},
 "app/performance/onehr/late-pass-actions.ts":{"endLatePassAction":"handoff:access_and_authentication","openAgainAction":"handoff:access_and_authentication","teamOpenAgainAction":"handoff:access_and_authentication"},
 "app/performance/onehr/onehr-bar-actions.ts":{"hideOneHrNotice":"internal:session_and_presentation"},
 "app/performance/onehr/roles/actions.ts":{"addAdminRoleAction":"handoff:access_and_authentication","renameAdminRoleAction":"handoff:access_and_authentication","retireAdminRoleAction":"handoff:access_and_authentication","saveRoleTicksAction":"handoff:access_and_authentication"},
 "app/performance/onehr/setting27-actions.ts":{"checkKpisForPersonAction":"backlog:approve","finishKpisForPersonAction":"backlog:approve","setKpisForPersonAction":"backlog:approve"},
 "app/performance/onehr/signin-help/actions.ts":{"closeSigninHelpAction":"handoff:access_and_authentication"},
 "app/performance/onehr/user-roles/actions.ts":{"addUserRoleAction":"handoff:access_and_authentication","renameUserRoleAction":"handoff:access_and_authentication","retireUserRoleAction":"handoff:access_and_authentication","saveUserRoleTicksAction":"handoff:access_and_authentication"},
 "app/performance/part-date-actions.ts":{"previewPartDatesAction":"backlog:automatic","savePartDatesAction":"backlog:approve"},
 "app/performance/people/actions.ts":{"addCompetency":"backlog:approve","addKpi":"backlog:approve","findCompetencies":"backlog:automatic","findKpis":"backlog:automatic","loadAdminList":"backlog:automatic","readKpis":"backlog:automatic","restartEmails":"backlog:approve","stopEmails":"backlog:approve","takeOffKpi":"backlog:approve"},
 "app/performance/people/data-check/actions.ts":{"clearPanels":"backlog:approve"},
 "app/performance/team-chat-actions.ts":{"askTeamChatAction":"backlog:confirm","confirmTeamActAction":"backlog:approve"},
 "app/performance/team/gradeh/actions.ts":{"ackGradehAction":"backlog:approve","saveGradehAction":"backlog:approve","submitGradehAction":"backlog:approve"},
 "app/performance/unit/gradeh/actions.ts":{"moveGradehBuAction":"backlog:approve","signGradehBuAction":"backlog:approve"},
 "app/performance/yearend/actions.ts":{"lockTable":"backlog:approve","moveBand":"backlog:approve","resetTable":"backlog:approve","saveHodBand":"backlog:approve","unlockTable":"backlog:approve"},
 "app/performance/yearend/final-band/actions.ts":{"sendFinalBand":"backlog:approve"},
 "app/performance/yearend/group-chief/actions.ts":{"lockPeople":"backlog:approve","moveBand":"backlog:approve","resetTable":"backlog:approve"},
 "app/performance/yearend/release/actions.ts":{"sendRelease":"backlog:approve"},
 "app/performance/yearend/talent-box/actions.ts":{"lockOnTalentBox":"backlog:approve","moveOnTalentBox":"backlog:approve","saveOnTalentBox":"backlog:approve"},
 "app/performance/yearend/talent-box/bg/actions.ts":{"lockOnBgTalentBox":"backlog:approve","moveOnBgTalentBox":"backlog:approve"},
 "app/performance/yearend/talent-box/chair/actions.ts":{"askChairTalentAction":"backlog:confirm","hideChairChatAction":"backlog:confirm","openChairSummary":"backlog:confirm"},
 "app/performance/yearend/talent-box/chair/leaders/actions.ts":{"lockOnChairLeaders":"backlog:approve","moveOnChairLeaders":"backlog:approve"},
 "app/performance/yearend/talent-box/people/actions.ts":{"changeTalentBoxPerson":"handoff:access_and_authentication"},
 "app/text-size-actions.ts":{"setTextSize":"internal:session_and_presentation"},
});

/** ADR-0151 §4.5 — what the named agent principal runs unattended: Automatic-tier specialists only, each
 * behind its existing tenant switch and attributed to the administrator who switched it on. These are not
 * human entry points, so they are listed here rather than in the inventory above. Adding one is a reviewed
 * change to this list (core/agent-principal.ts derives its switches from it) and to migration 0672's policies. */
export const AGENT_PRINCIPAL_SPECIALISTS=Object.freeze({
 readiness_reminders:{tier:'automatic',setting:'notifications.readiness_nudge_enabled',service:'core/readiness-nudge.ts#sweepReadinessNudges',effect:'reminder to the employee or HR about a missing record field'},
 claims_triage:{tier:'automatic',setting:'claims.input_triage_enabled',service:'core/input-triage.ts#triagePendingClaims',effect:'question to the claimant; not admitted to a model under the principal'},
 // WP13 (R18): fixed-template reminders only; the registry's Automatic entries name these specialists.
 approval_chasers:{tier:'automatic',setting:'notifications.approval_chasers_enabled',service:'core/automatic-chasers.ts#runApprovalChasers',effect:'reminder to the current approver of an overdue claim, attendance correction or replacement leave request'},
 review_chasers:{tier:'automatic',setting:'notifications.review_chasers_enabled',service:'core/automatic-chasers.ts#runReviewChasers',effect:'reminder to the manager or HR about a probation, contract or internship review undecided after its end date'},
 clock_reminders:{tier:'automatic',setting:'notifications.missing_clock_reminders_enabled',service:'core/automatic-followups.ts#runAutomaticFollowups',effect:'Remind employees when no clock-in is recorded for the previous scheduled working day. This never attests work or changes Attendance.'},
 document_reminders:{tier:'automatic',setting:'notifications.passport_expiry_reminders_enabled',service:'core/automatic-followups.ts#runAutomaticFollowups',effect:'Remind the employee and authorised HR about a recorded passport expiry within 30 calendar days. No file is read or changed.'},
 lifecycle_chasers:{tier:'automatic',setting:'notifications.lifecycle_step_chasers_enabled',service:'core/automatic-followups.ts#runAutomaticFollowups',effect:'Remind current lifecycle staff about actionable incomplete steps after three working days without a workflow transition. No task is completed.'},
} as const satisfies Record<'readiness_reminders'|'claims_triage'|'approval_chasers'|'review_chasers'|'clock_reminders'|'document_reminders'|'lifecycle_chasers',{tier:'automatic';setting:string;service:string;effect:string}>);

/** AI v2 Phase 2 P2-1 — what each AI Centre loop does at each level it may reach, run as the agent principal for its
 * sponsor. Levels above Prepare exist only for the loops whose cap allows them (core/loops/autonomy.ts, enforced in code and
 * in migration 0963); test/teras-loop-autonomy-registry.test.ts keeps this list, the agent registry and the cap in step.
 * Pay, employment status, access, discipline and statutory filing loops never go above Prepare. The passports loop may
 * send its renewal request, and the probation loop may open the review for the manager, deciding nothing, both at Level 2
 * at most (owner, 11 and 13 November 2026). */
const WATCH='Records what it finds for the company; shows nobody a card and changes no record';
export const AGENT_LOOP_LEVELS=Object.freeze({
 loop_probation_ending:{0:WATCH,1:'Prepares a confirmation review card for HR; HR records the decision',
  2:'Opens the probation review itself and sends it to the manager with its due date, within the company\'s nightly limit; decides nothing; HR can cancel it within the undo window'},
 loop_payroll_inputs:{0:WATCH,1:'Prepares a Today card for payroll administrators listing what blocks the payroll run'},
 loop_missing_employee_data:{0:WATCH,1:'Prepares a request card for the employee to fill in their own missing details',
  2:'Sends the employee the request itself, within the company\'s nightly limit; changes no record; HR can withdraw it within the undo window',
  3:'As Level 2; HR reviews a weekly sample of at least 10% and at least 5 requests instead of every one'},
 loop_missed_clock_outs:{0:WATCH,1:'Prepares a correction card for the employee; an authorised human approval workflow decides every correction'},
 loop_document_expiry:{0:WATCH,1:'Prepares a Today card for HR and a reminder card for the employee to renew the passport',
  2:'Sends the employee the renewal request itself, within the company\'s nightly limit; changes no record; HR can withdraw it within the undo window'},
 // AI v2 P2-2a and P2-2b: pay and statutory filing, so Prepare at most in every company.
 loop_salary_payroll:{0:WATCH,1:'Prepares each payroll run\'s checks for payroll HR (exceptions, net swing, rule versions, bank file against net pay); a person runs, approves and closes payroll'},
 loop_payroll_audit:{0:WATCH,1:'Captures each run\'s evidence and prepares control findings for payroll HR; a person files with EPF, PERKESO and LHDN and records each disposition'},
} as const satisfies Record<'loop_probation_ending'|'loop_payroll_inputs'|'loop_missing_employee_data'|'loop_missed_clock_outs'|'loop_document_expiry'|'loop_salary_payroll'|'loop_payroll_audit',Readonly<Partial<Record<0|1|2|3,string>>>>);

/** Counts by class, for a Control Tower coverage view and for measuring how the backlog moves. */
export function agentCapabilityCoverage(){
 const counts:Record<string,number>={};
 for(const entries of Object.values(AGENT_CAPABILITY_INVENTORY))for(const value of Object.values(entries)){const kind=value.split(':')[0];counts[kind]=(counts[kind]??0)+1;}
 return Object.freeze(counts);
}

/** Deterministic entry list from the existing closed inventory, also used by the count view. */
export function agentBacklogEntries() {
 const rows: {source:string;entry:string;tier:Exclude<AgentTier,'handoff'>}[]=[];
 for(const [source,entries] of Object.entries(AGENT_CAPABILITY_INVENTORY))for(const [entry,value] of Object.entries(entries)){
  const [kind,tier]=value.split(':');
  if(kind==='backlog')rows.push({source,entry,tier:tier as Exclude<AgentTier,'handoff'>});
 }
 return rows.sort((a,b)=>a.source.localeCompare(b.source,'en')||a.entry.localeCompare(b.entry,'en'));
}

/** Backlog entry points by the highest tier each may ever get, so the coverage view shows which part shrinks. */
export function agentBacklogByTier(){
 const counts:Record<Exclude<AgentTier,'handoff'>,number>={automatic:0,confirm:0,approve:0};
 for(const row of agentBacklogEntries())counts[row.tier]++;
 return Object.freeze(counts);
}
