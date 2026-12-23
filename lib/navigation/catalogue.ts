/** Shell declaration metadata, never permission policy. See ADR 2026-11-07-navigation-coverage. */
import {SIDEBAR_AUDIENCE_INVENTORY, ADDITIONAL_ROWS, OFFBOARDING_POSTINGS_NAVIGATION, AUTOMATION_NAVIGATION, isCollapsible, PERFORMANCE_ADMIN_ROW, ONBOARDING_NODE, SCOPED_LIFECYCLE_NAVIGATION, type ChildItem} from './shell-inventory';
import {resolveShellNavigation, type ShellNavigationFacts} from './shell-resolver';
import {V9_NAVIGATION, V9_SHARED_NAVIGATION} from '../lifecycle-v9-navigation';
import {modulePackById} from '../../packs/registry';
import {navigationPlacement, type NavigationPlacement} from '../navigation-workspaces';
import {MODULE_SUBMENU_REGISTRIES} from './module-submenus';
import {CENTRE_TABS,CENTRE_SECTIONS,PAYROLL_CYCLE_PAGES} from '../ai-centre/centre-nav';
import {SECURITY_PAGES} from '../security-center-navigation';
import {PERFORMANCE_AREA_TABS} from '../../packs/performance/onehr/tab-model';

type Binding = {id:string;sourceOwner:string;sourceKey:string;status:'declared'|'replaced'|'shadowed'};
/** Selectors locate descriptors only. IDs and source keys below are explicit, durable business identities.
 * When a label or address changes, update its selector and ledger snapshot while retaining its ID/sourceKey. */
export const REVIEWED_SHELL_BINDINGS:Readonly<Record<string,Binding>> = {
  "audience/sectionHome/dashboard": {"id": "shell.dashboard", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:dashboard", "status": "declared"},
  "audience/sectionHome/myWorkspace": {"id": "shell.myWorkspace", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:myWorkspace", "status": "declared"},
  "audience/sectionHome/myPrivateCases": {"id": "shell.myPrivateCases", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:myPrivateCases", "status": "declared"},
  "audience/sectionHome/privateCases": {"id": "shell.privateCases", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:privateCases", "status": "declared"},
  "audience/sectionHome/mySystemTesting": {"id": "shell.mySystemTesting", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:mySystemTesting", "status": "declared"},
  "audience/sectionHome/orgChart": {"id": "shell.orgChart", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:orgChart", "status": "declared"},
  "audience/sectionHome/feedback": {"id": "shell.feedback", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:feedback", "status": "declared"},
  "audience/sectionHome/aiCentre": {"id": "shell.aiCentre", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:aiCentre", "status": "declared"},
  "audience/sectionHome/knowledgeBase": {"id": "shell.knowledgeBase", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:knowledgeBase", "status": "declared"},
  "audience/sectionHome/mobilePreview": {"id": "shell.mobilePreview", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:mobilePreview", "status": "declared"},
  "audience/sectionHome/myLeave/leaveOverview": {"id": "shell.leaveOverview", "sourceOwner": "packs/leave/index.ts", "sourceKey": "shell-slot:leaveOverview", "status": "declared"},
  "audience/sectionHome/myLeave/leaveHistory": {"id": "shell.leaveHistory", "sourceOwner": "packs/leave/index.ts", "sourceKey": "shell-slot:leaveHistory", "status": "declared"},
  "audience/sectionHome/myLeave/leaveCreditHistory": {"id": "shell.leaveCreditHistory", "sourceOwner": "packs/leave/index.ts", "sourceKey": "shell-slot:leaveCreditHistory", "status": "declared"},
  "audience/sectionHome/myLeave/leaveCreditDetails": {"id": "shell.leaveCreditDetails", "sourceOwner": "packs/leave/index.ts", "sourceKey": "shell-slot:leaveCreditDetails", "status": "declared"},
  "audience/sectionHome/myLeave/leaveDetails": {"id": "shell.leaveDetails", "sourceOwner": "packs/leave/index.ts", "sourceKey": "shell-slot:leaveDetails", "status": "declared"},
  "audience/sectionHome/myAttendance/attendanceClock": {"id": "shell.attendanceClock", "sourceOwner": "packs/attendance/index.ts", "sourceKey": "shell-slot:attendanceClock", "status": "declared"},
  "audience/sectionHome/myAttendance/attendanceCalendar": {"id": "shell.attendanceCalendar", "sourceOwner": "packs/attendance/index.ts", "sourceKey": "shell-slot:attendanceCalendar", "status": "declared"},
  "audience/sectionHome/myAttendance/attendanceRequest": {"id": "shell.attendanceRequest", "sourceOwner": "packs/attendance/index.ts", "sourceKey": "shell-slot:attendanceRequest", "status": "declared"},
  "audience/sectionHome/myAttendance/planOvertime": {"id": "shell.planOvertime", "sourceOwner": "packs/attendance/index.ts", "sourceKey": "shell-slot:planOvertime", "status": "declared"},
  "audience/sectionHome/myAttendance/myAttendanceRequestStatus": {"id": "shell.myAttendanceRequestStatus", "sourceOwner": "packs/attendance/index.ts", "sourceKey": "shell-slot:myAttendanceRequestStatus", "status": "declared"},
  "audience/sectionHome/performanceTalent": {"id": "shell.performanceTalent", "sourceOwner": "packs/performance/index.ts", "sourceKey": "shell-slot:performanceTalent", "status": "declared"},
  "audience/sectionHome/claims": {"id": "shell.claims", "sourceOwner": "packs/claims/index.ts", "sourceKey": "shell-slot:claims", "status": "declared"},
  "audience/sectionHome/supportTickets/myTickets": {"id": "shell.myTickets", "sourceOwner": "packs/support-tickets/index.ts", "sourceKey": "shell-slot:myTickets", "status": "declared"},
  "audience/sectionHome/supportTickets/submitTicket": {"id": "shell.submitTicket", "sourceOwner": "packs/support-tickets/index.ts", "sourceKey": "shell-slot:submitTicket", "status": "declared"},
  "audience/sectionHome/supportTickets/supportDesk": {"id": "shell.supportDesk", "sourceOwner": "packs/support-tickets/index.ts", "sourceKey": "shell-slot:supportDesk", "status": "declared"},
  "audience/sectionHome/lifecycle": {"id": "shell.retiredAudience.lifecycle", "sourceOwner": "packs/lifecycle/index.ts", "sourceKey": "retired-slot:audience/sectionHome/lifecycle", "status": "replaced"},
  "audience/manage/myTasks": {"id": "shell.myTasks", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:myTasks", "status": "declared"},
  "audience/manage/personnelAdmin": {"id": "shell.personnelAdmin", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:personnelAdmin", "status": "declared"},
  "audience/manage/jobDescriptions": {"id": "shell.jobDescriptions", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:jobDescriptions", "status": "declared"},
  "audience/manage/people": {"id": "shell.people", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:people", "status": "declared"},
  "audience/manage/approvals": {"id": "shell.approvals", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:approvals", "status": "declared"},
  "audience/manage/onboardingV31/newJoiners": {"id": "shell.legacyNewJoiners", "sourceOwner": "packs/lifecycle/index.ts", "sourceKey": "shell-slot:legacyNewJoiners", "status": "replaced"},
  "audience/manage/onboardingV31/onboardingChecklists": {"id": "shell.legacyOnboardingChecklists", "sourceOwner": "packs/lifecycle/index.ts", "sourceKey": "shell-slot:legacyOnboardingChecklists", "status": "replaced"},
  "audience/manage/onboardingRequisitions/allOnboardingRequisitions": {"id": "shell.retiredAudience.allOnboardingRequisitions", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "retired-slot:audience/manage/onboardingRequisitions/allOnboardingRequisitions", "status": "replaced"},
  "audience/manage/newJoiners": {"id": "shell.retiredAudience.newJoiners", "sourceOwner": "packs/lifecycle/index.ts", "sourceKey": "retired-slot:audience/manage/newJoiners", "status": "replaced"},
  "audience/manage/onboardingChecklists": {"id": "shell.retiredAudience.onboardingChecklists", "sourceOwner": "packs/lifecycle/index.ts", "sourceKey": "retired-slot:audience/manage/onboardingChecklists", "status": "replaced"},
  "audience/manage/v9Leavers": {"id": "shell.retiredAudience.v9Leavers", "sourceOwner": "packs/lifecycle/index.ts", "sourceKey": "retired-slot:audience/manage/v9Leavers", "status": "replaced"},
  "audience/manage/v9OffboardingChecklists": {"id": "shell.retiredAudience.v9OffboardingChecklists", "sourceOwner": "packs/lifecycle/index.ts", "sourceKey": "retired-slot:audience/manage/v9OffboardingChecklists", "status": "replaced"},
  "audience/manage/v9Templates": {"id": "shell.retiredAudience.v9Templates", "sourceOwner": "packs/lifecycle/index.ts", "sourceKey": "retired-slot:audience/manage/v9Templates", "status": "replaced"},
  "audience/manage/v9Workflows": {"id": "shell.retiredAudience.v9Workflows", "sourceOwner": "packs/lifecycle/index.ts", "sourceKey": "retired-slot:audience/manage/v9Workflows", "status": "replaced"},
  "audience/manage/v9Settings": {"id": "shell.retiredAudience.v9Settings", "sourceOwner": "packs/lifecycle/index.ts", "sourceKey": "retired-slot:audience/manage/v9Settings", "status": "replaced"},
  "audience/manage/v9AssignmentGroups": {"id": "shell.retiredAudience.v9AssignmentGroups", "sourceOwner": "packs/lifecycle/index.ts", "sourceKey": "retired-slot:audience/manage/v9AssignmentGroups", "status": "replaced"},
  "audience/manage/v9ModuleAccess": {"id": "shell.retiredAudience.v9ModuleAccess", "sourceOwner": "packs/lifecycle/index.ts", "sourceKey": "retired-slot:audience/manage/v9ModuleAccess", "status": "replaced"},
  "audience/manage/onboardingOffboarding": {"id": "shell.retiredAudience.onboardingOffboarding", "sourceOwner": "packs/lifecycle/index.ts", "sourceKey": "retired-slot:audience/manage/onboardingOffboarding", "status": "replaced"},
  "audience/manage/myLifecycle": {"id": "shell.retiredAudience.myLifecycle", "sourceOwner": "packs/lifecycle/index.ts", "sourceKey": "retired-slot:audience/manage/myLifecycle", "status": "replaced"},
  "audience/manage/teamLeaveTracker": {"id": "shell.teamLeaveTracker", "sourceOwner": "packs/leave/index.ts", "sourceKey": "shell-slot:teamLeaveTracker", "status": "declared"},
  "audience/manage/myTeam": {"id": "shell.myTeam", "sourceOwner": "packs/leave/index.ts", "sourceKey": "shell-slot:myTeam", "status": "declared"},
  "audience/manage/performanceAdmin": {"id": "shell.performanceAdmin", "sourceOwner": "packs/performance/index.ts", "sourceKey": "shell-slot:performanceAdmin", "status": "declared"},
  "audience/manage/recruitment": {"id": "shell.recruitment", "sourceOwner": "packs/recruitment/index.ts", "sourceKey": "shell-slot:recruitment", "status": "declared"},
  "audience/manage/roster": {"id": "shell.rosterManager", "sourceOwner": "packs/attendance/index.ts", "sourceKey": "shell-slot:rosterManager", "status": "declared"},
  "audience/manage/attendanceRequestOnBehalf": {"id": "shell.attendanceRequestOnBehalfManager", "sourceOwner": "packs/attendance/index.ts", "sourceKey": "shell-slot:attendanceRequestOnBehalfManager", "status": "declared"},
  "audience/manage/attendanceApproveOnBehalf": {"id": "shell.attendanceApproveOnBehalfManager", "sourceOwner": "packs/attendance/index.ts", "sourceKey": "shell-slot:attendanceApproveOnBehalfManager", "status": "declared"},
  "audience/admin/organization": {"id": "shell.organization", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:organization", "status": "declared"},
  "audience/admin/noticeBoard": {"id": "shell.noticeBoard", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:noticeBoard", "status": "declared"},
  "audience/admin/analytics": {"id": "shell.analytics", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:analytics", "status": "declared"},
  "audience/admin/auditTrail": {"id": "shell.auditTrail", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:auditTrail", "status": "declared"},
  "audience/admin/systemSettings/peopleSettings": {"id": "shell.peopleSettings", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:peopleSettings", "status": "declared"},
  "audience/admin/systemSettings/dashboardCardConfig": {"id": "shell.dashboardCardConfig", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:dashboardCardConfig", "status": "declared"},
  "audience/admin/systemSettings/organisationNames": {"id": "shell.organisationNames", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:organisationNames", "status": "declared"},
  "audience/admin/systemSettings/delegations": {"id": "shell.delegations", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:delegations", "status": "declared"},
  "audience/admin/systemSettings/holidays": {"id": "shell.holidays", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:holidays", "status": "declared"},
  "audience/admin/systemSettings/entra": {"id": "shell.entra", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:entra", "status": "declared"},
  "audience/admin/systemSettings/loginPresentation": {"id": "shell.loginPresentation", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:loginPresentation", "status": "declared"},
  "audience/admin/systemSettings/identityEmail": {"id": "shell.identityEmail", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:identityEmail", "status": "declared"},
  "audience/admin/systemSettings/emailTemplates": {"id": "shell.emailTemplates", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:emailTemplates", "status": "declared"},
  "audience/admin/systemSettings/apiBuilder": {"id": "shell.apiBuilder", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:apiBuilder", "status": "declared"},
  "audience/admin/systemSettings/workflowEmail": {"id": "shell.workflowEmail", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:workflowEmail", "status": "declared"},
  "audience/admin/systemSettings/scheduledActions": {"id": "shell.scheduledActions", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:scheduledActions", "status": "declared"},
  "audience/admin/systemSettings/dataPrivacy": {"id": "shell.dataPrivacy", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:dataPrivacy", "status": "declared"},
  "audience/admin/systemSettings/systemExplorer": {"id": "shell.systemExplorer", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:systemExplorer", "status": "declared"},
  "audience/admin/systemSettings/systemTesting": {"id": "shell.systemTesting", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:systemTesting", "status": "declared"},
  "audience/admin/leaveConfig/leaveAdjustments": {"id": "shell.leaveAdjustments", "sourceOwner": "packs/leave/index.ts", "sourceKey": "shell-slot:leaveAdjustments", "status": "declared"},
  "audience/admin/leaveConfig/leaveCredit": {"id": "shell.leaveCredit", "sourceOwner": "packs/leave/index.ts", "sourceKey": "shell-slot:leaveCredit", "status": "declared"},
  "audience/admin/leaveConfig/employeeLeaveInquiry": {"id": "shell.employeeLeaveInquiry", "sourceOwner": "packs/leave/index.ts", "sourceKey": "shell-slot:employeeLeaveInquiry", "status": "declared"},
  "audience/admin/leaveConfig/leaveManagement": {"id": "shell.leaveManagement", "sourceOwner": "packs/leave/index.ts", "sourceKey": "shell-slot:leaveManagement", "status": "declared"},
  "audience/admin/leaveConfig/leaveRequestOnBehalf": {"id": "shell.leaveRequestOnBehalf", "sourceOwner": "packs/leave/index.ts", "sourceKey": "shell-slot:leaveRequestOnBehalf", "status": "declared"},
  "audience/admin/leaveConfig/leaveApproveOnBehalf": {"id": "shell.leaveApproveOnBehalf", "sourceOwner": "packs/leave/index.ts", "sourceKey": "shell-slot:leaveApproveOnBehalf", "status": "declared"},
  "audience/admin/leaveConfig/leaveSettings": {"id": "shell.leaveSettings", "sourceOwner": "packs/leave/index.ts", "sourceKey": "shell-slot:leaveSettings", "status": "declared"},
  "audience/admin/attendanceSettings/employeeAttendance": {"id": "shell.employeeAttendance", "sourceOwner": "packs/attendance/index.ts", "sourceKey": "shell-slot:employeeAttendance", "status": "declared"},
  "audience/admin/attendanceSettings/applicationHistory": {"id": "shell.applicationHistory", "sourceOwner": "packs/attendance/index.ts", "sourceKey": "shell-slot:applicationHistory", "status": "declared"},
  "audience/admin/attendanceSettings/attendanceRequestOnBehalf": {"id": "shell.attendanceRequestOnBehalfAdministration", "sourceOwner": "packs/attendance/index.ts", "sourceKey": "shell-slot:attendanceRequestOnBehalfAdministration", "status": "shadowed"},
  "audience/admin/attendanceSettings/attendanceApproveOnBehalf": {"id": "shell.attendanceApproveOnBehalfAdministration", "sourceOwner": "packs/attendance/index.ts", "sourceKey": "shell-slot:attendanceApproveOnBehalfAdministration", "status": "shadowed"},
  "audience/admin/attendanceSettings/attendanceBreakdown": {"id": "shell.attendanceBreakdown", "sourceOwner": "packs/attendance/index.ts", "sourceKey": "shell-slot:attendanceBreakdown", "status": "declared"},
  "audience/admin/attendanceSettings/roster": {"id": "shell.rosterAdministration", "sourceOwner": "packs/attendance/index.ts", "sourceKey": "shell-slot:rosterAdministration", "status": "shadowed"},
  "audience/admin/attendanceSettings/attendanceImport": {"id": "shell.attendanceImport", "sourceOwner": "packs/attendance/index.ts", "sourceKey": "shell-slot:attendanceImport", "status": "declared"},
  "audience/admin/attendanceSettings/cardAssignment": {"id": "shell.cardAssignment", "sourceOwner": "packs/attendance/index.ts", "sourceKey": "shell-slot:cardAssignment", "status": "declared"},
  "audience/admin/attendanceSettings/scheduleAssignment": {"id": "shell.scheduleAssignment", "sourceOwner": "packs/attendance/index.ts", "sourceKey": "shell-slot:scheduleAssignment", "status": "declared"},
  "audience/admin/attendanceSettings/attendanceSettingsPage": {"id": "shell.attendanceSettingsPage", "sourceOwner": "packs/attendance/index.ts", "sourceKey": "shell-slot:attendanceSettingsPage", "status": "declared"},
  "audience/admin/claimsConfig": {"id": "shell.claimsConfig", "sourceOwner": "packs/claims/index.ts", "sourceKey": "shell-slot:claimsConfig", "status": "declared"},
  "audience/admin/lifecycleConfig": {"id": "shell.retiredAudience.lifecycleConfig", "sourceOwner": "packs/lifecycle/index.ts", "sourceKey": "retired-slot:audience/admin/lifecycleConfig", "status": "replaced"},
  "audience/admin/onboardingSettings": {"id": "shell.retiredAudience.onboardingSettings", "sourceOwner": "packs/lifecycle/index.ts", "sourceKey": "retired-slot:audience/admin/onboardingSettings", "status": "replaced"},
  "audience/admin/onboardingGroups": {"id": "shell.retiredAudience.onboardingGroups", "sourceOwner": "packs/lifecycle/index.ts", "sourceKey": "retired-slot:audience/admin/onboardingGroups", "status": "replaced"},
  "audience/admin/onboardingModuleAccess": {"id": "shell.retiredAudience.onboardingModuleAccess", "sourceOwner": "packs/lifecycle/index.ts", "sourceKey": "retired-slot:audience/admin/onboardingModuleAccess", "status": "replaced"},
  "audience/admin/payroll/payrollProcess": {"id": "shell.payrollProcess", "sourceOwner": "packs/payroll/index.ts", "sourceKey": "shell-slot:payrollProcess", "status": "declared"},
  "audience/admin/payroll/payrollTransactions": {"id": "shell.payrollTransactions", "sourceOwner": "packs/payroll/index.ts", "sourceKey": "shell-slot:payrollTransactions", "status": "declared"},
  "audience/admin/payroll/payrollBackPay": {"id": "shell.payrollBackPay", "sourceOwner": "packs/payroll/index.ts", "sourceKey": "shell-slot:payrollBackPay", "status": "declared"},
  "audience/admin/payroll/payrollTransactionView": {"id": "shell.payrollTransactionView", "sourceOwner": "packs/payroll/index.ts", "sourceKey": "shell-slot:payrollTransactionView", "status": "declared"},
  "audience/admin/payroll/payrollIndividualPayslip": {"id": "shell.payrollIndividualPayslip", "sourceOwner": "packs/payroll/index.ts", "sourceKey": "shell-slot:payrollIndividualPayslip", "status": "declared"},
  "audience/admin/payroll/payrollStatutoryAdjustment": {"id": "shell.payrollStatutoryAdjustment", "sourceOwner": "packs/payroll/index.ts", "sourceKey": "shell-slot:payrollStatutoryAdjustment", "status": "declared"},
  "audience/admin/payroll/payrollReconciliation": {"id": "shell.payrollReconciliation", "sourceOwner": "packs/payroll/index.ts", "sourceKey": "shell-slot:payrollReconciliation", "status": "declared"},
  "audience/admin/payroll/payrollStatutoryForms": {"id": "shell.payrollStatutoryForms", "sourceOwner": "packs/payroll/index.ts", "sourceKey": "shell-slot:payrollStatutoryForms", "status": "declared"},
  "audience/admin/payroll/payrollPaymentSubmission": {"id": "shell.payrollPaymentSubmission", "sourceOwner": "packs/payroll/index.ts", "sourceKey": "shell-slot:payrollPaymentSubmission", "status": "declared"},
  "audience/admin/payroll/payrollSettings": {"id": "shell.payrollSettings", "sourceOwner": "packs/payroll/index.ts", "sourceKey": "shell-slot:payrollSettings", "status": "declared"},
  "audience/admin/payroll/payrollExclusion": {"id": "shell.payrollExclusion", "sourceOwner": "packs/payroll/index.ts", "sourceKey": "shell-slot:payrollExclusion", "status": "declared"},
  "audience/admin/reports/reportMaster": {"id": "shell.reportMaster", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:reportMaster", "status": "declared"},
  "audience/admin/reports/reportAttendance": {"id": "shell.reportAttendance", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:reportAttendance", "status": "declared"},
  "audience/admin/reports/reportLeave": {"id": "shell.reportLeave", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:reportLeave", "status": "declared"},
  "audience/admin/reports/reportPayroll": {"id": "shell.reportPayroll", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:reportPayroll", "status": "declared"},
  "audience/admin/reports/reportClaim": {"id": "shell.reportClaim", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:reportClaim", "status": "declared"},
  "audience/admin/reports/reportPerformance": {"id": "shell.reportPerformance", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:reportPerformance", "status": "declared"},
  "audience/admin/securityPermissions": {"id": "shell.securityPermissions", "sourceOwner": "lib/security-center-navigation.ts", "sourceKey": "shell-slot:securityPermissions", "status": "declared"},
  "audience/admin/rolesUserGroups": {"id": "shell.rolesUserGroups", "sourceOwner": "lib/security-center-navigation.ts", "sourceKey": "shell-slot:rolesUserGroups", "status": "declared"},
  "audience/admin/functionAccess": {"id": "shell.functionAccess", "sourceOwner": "lib/security-center-navigation.ts", "sourceKey": "shell-slot:functionAccess", "status": "declared"},
  "audience/admin/createLogin": {"id": "shell.createLogin", "sourceOwner": "lib/security-center-navigation.ts", "sourceKey": "shell-slot:createLogin", "status": "declared"},
  "audience/admin/inviteUser": {"id": "shell.inviteUser", "sourceOwner": "lib/security-center-navigation.ts", "sourceKey": "shell-slot:inviteUser", "status": "declared"},
  "audience/admin/users": {"id": "shell.users", "sourceOwner": "lib/security-center-navigation.ts", "sourceKey": "shell-slot:users", "status": "declared"},
  "audience/admin/passwordPolicy": {"id": "shell.passwordPolicy", "sourceOwner": "lib/security-center-navigation.ts", "sourceKey": "shell-slot:passwordPolicy", "status": "declared"},
  "audience/admin/searchErrorId": {"id": "shell.searchErrorId", "sourceOwner": "lib/security-center-navigation.ts", "sourceKey": "shell-slot:searchErrorId", "status": "declared"},
  "additional/letterTemplates": {"id": "shell.letterTemplates", "sourceOwner": "lib/letter-navigation.ts", "sourceKey": "shell-slot:letterTemplates", "status": "declared"},
  "additional/letterFields": {"id": "shell.letterFields", "sourceOwner": "lib/letter-navigation.ts", "sourceKey": "shell-slot:letterFields", "status": "declared"},
  "additional/letterGenerate": {"id": "shell.letterGenerate", "sourceOwner": "lib/letter-navigation.ts", "sourceKey": "shell-slot:letterGenerate", "status": "declared"},
  "additional/myReferrals": {"id": "shell.myReferrals", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:myReferrals", "status": "declared"},
  "additional/letterApproval": {"id": "shell.letterApproval", "sourceOwner": "lib/letter-navigation.ts", "sourceKey": "shell-slot:letterApproval", "status": "declared"},
  "additional/letterRegister": {"id": "shell.letterRegister", "sourceOwner": "lib/letter-navigation.ts", "sourceKey": "shell-slot:letterRegister", "status": "declared"},
  "additional/letterReports": {"id": "shell.letterReports", "sourceOwner": "lib/letter-navigation.ts", "sourceKey": "shell-slot:letterReports", "status": "declared"},
  "additional/letterSettings": {"id": "shell.letterSettings", "sourceOwner": "lib/letter-navigation.ts", "sourceKey": "shell-slot:letterSettings", "status": "declared"},
  "additional/profileChanges": {"id": "shell.profileChanges", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:profileChanges", "status": "declared"},
  "additional/myPayslips": {"id": "shell.myPayslips", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:myPayslips", "status": "declared"},
  "additional/myLetters": {"id": "shell.myLetters", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:myLetters", "status": "declared"},
  "additional/myPayrollTransactionSubmission": {"id": "shell.myPayrollTransactionSubmission", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:myPayrollTransactionSubmission", "status": "declared"},
  "additional/payrollTransactionSubmission": {"id": "shell.payrollTransactionSubmission", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:payrollTransactionSubmission", "status": "declared"},
  "additional/taxRelief": {"id": "shell.taxRelief", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:taxRelief", "status": "declared"},
  "additional/myTp3": {"id": "shell.myTp3", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:myTp3", "status": "declared"},
  "additional/myEa": {"id": "shell.myEa", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:myEa", "status": "declared"},
  "additional/reimbursementsDue": {"id": "shell.reimbursementsDue", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:reimbursementsDue", "status": "declared"},
  "additional/reports": {"id": "shell.reports", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:reports", "status": "declared"},
  "v9/newJoiners": {"id": "shell.v9NewJoiners", "sourceOwner": "lib/lifecycle-v9-navigation.ts", "sourceKey": "shell-slot:v9NewJoiners", "status": "declared"},
  "v9/onboardingChecklists": {"id": "shell.v9OnboardingChecklists", "sourceOwner": "lib/lifecycle-v9-navigation.ts", "sourceKey": "shell-slot:v9OnboardingChecklists", "status": "declared"},
  "v9/v9Leavers": {"id": "shell.v9V9Leavers", "sourceOwner": "lib/lifecycle-v9-navigation.ts", "sourceKey": "shell-slot:v9V9Leavers", "status": "declared"},
  "v9/v9OffboardingChecklists": {"id": "shell.v9V9OffboardingChecklists", "sourceOwner": "lib/lifecycle-v9-navigation.ts", "sourceKey": "shell-slot:v9V9OffboardingChecklists", "status": "declared"},
  "v9/v9Templates": {"id": "shell.v9V9Templates", "sourceOwner": "lib/lifecycle-v9-navigation.ts", "sourceKey": "shell-slot:v9V9Templates", "status": "declared"},
  "v9/v9Workflows": {"id": "shell.v9V9Workflows", "sourceOwner": "lib/lifecycle-v9-navigation.ts", "sourceKey": "shell-slot:v9V9Workflows", "status": "declared"},
  "v9/v9Settings": {"id": "shell.v9V9Settings", "sourceOwner": "lib/lifecycle-v9-navigation.ts", "sourceKey": "shell-slot:v9V9Settings", "status": "declared"},
  "v9/v9AssignmentGroups": {"id": "shell.v9V9AssignmentGroups", "sourceOwner": "lib/lifecycle-v9-navigation.ts", "sourceKey": "shell-slot:v9V9AssignmentGroups", "status": "declared"},
  "v9/v9ModuleAccess": {"id": "shell.v9V9ModuleAccess", "sourceOwner": "lib/lifecycle-v9-navigation.ts", "sourceKey": "shell-slot:v9V9ModuleAccess", "status": "declared"},
  "v9Shared/v9Tasks": {"id": "shell.v9SharedV9Tasks", "sourceOwner": "lib/lifecycle-v9-navigation.ts", "sourceKey": "shell-slot:v9SharedV9Tasks", "status": "declared"},
  "v9Shared/v9RequestRecords": {"id": "shell.v9SharedV9RequestRecords", "sourceOwner": "lib/lifecycle-v9-navigation.ts", "sourceKey": "shell-slot:v9SharedV9RequestRecords", "status": "declared"},
  "rewards/rewardDeskHome": {"id": "shell.rewardDeskHome", "sourceOwner": "packs/rewards/index.ts", "sourceKey": "shell-slot:rewardDeskHome", "status": "declared"},
  "rewards/rewardDeskApprovals": {"id": "shell.rewardDeskApprovals", "sourceOwner": "packs/rewards/index.ts", "sourceKey": "shell-slot:rewardDeskApprovals", "status": "declared"},
  "rewards/rewardDeskOffCycle": {"id": "shell.rewardDeskOffCycle", "sourceOwner": "packs/rewards/index.ts", "sourceKey": "shell-slot:rewardDeskOffCycle", "status": "declared"},
  "rewards/rewardDeskAnalytics": {"id": "shell.rewardDeskAnalytics", "sourceOwner": "packs/rewards/index.ts", "sourceKey": "shell-slot:rewardDeskAnalytics", "status": "declared"},
  "rewards/rewardDeskActivity": {"id": "shell.rewardDeskActivity", "sourceOwner": "packs/rewards/index.ts", "sourceKey": "shell-slot:rewardDeskActivity", "status": "declared"},
  "rewards/rewardDeskCycleReadiness": {"id": "shell.rewardDeskCycleReadiness", "sourceOwner": "packs/rewards/index.ts", "sourceKey": "shell-slot:rewardDeskCycleReadiness", "status": "declared"},
  "rewards/rewardDeskOrganisation": {"id": "shell.rewardDeskOrganisation", "sourceOwner": "packs/rewards/index.ts", "sourceKey": "shell-slot:rewardDeskOrganisation", "status": "declared"},
  "rewards/rewardDeskDataCentre": {"id": "shell.rewardDeskDataCentre", "sourceOwner": "packs/rewards/index.ts", "sourceKey": "shell-slot:rewardDeskDataCentre", "status": "declared"},
  "rewards/rewardDeskRules": {"id": "shell.rewardDeskRules", "sourceOwner": "packs/rewards/index.ts", "sourceKey": "shell-slot:rewardDeskRules", "status": "declared"},
  "rewards/rewardDeskMatrices": {"id": "shell.rewardDeskMatrices", "sourceOwner": "packs/rewards/index.ts", "sourceKey": "shell-slot:rewardDeskMatrices", "status": "declared"},
  "rewards/rewardDeskBudgetsLimits": {"id": "shell.rewardDeskBudgetsLimits", "sourceOwner": "packs/rewards/index.ts", "sourceKey": "shell-slot:rewardDeskBudgetsLimits", "status": "declared"},
  "rewards/rewardDeskEligibility": {"id": "shell.rewardDeskEligibility", "sourceOwner": "packs/rewards/index.ts", "sourceKey": "shell-slot:rewardDeskEligibility", "status": "declared"},
  "rewards/rewardDeskExemptions": {"id": "shell.rewardDeskExemptions", "sourceOwner": "packs/rewards/index.ts", "sourceKey": "shell-slot:rewardDeskExemptions", "status": "declared"},
  "rewards/rewardDeskApprovalMatrix": {"id": "shell.rewardDeskApprovalMatrix", "sourceOwner": "packs/rewards/index.ts", "sourceKey": "shell-slot:rewardDeskApprovalMatrix", "status": "declared"},
  "rewards/rewardDeskAccess": {"id": "shell.rewardDeskAccess", "sourceOwner": "packs/rewards/index.ts", "sourceKey": "shell-slot:rewardDeskAccess", "status": "declared"},
  "scoped/probation/probationTracker": {"id": "shell.probationTracker", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:probationTracker", "status": "declared"},
  "scoped/contracts/contractManagement": {"id": "shell.contractManagement", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:contractManagement", "status": "declared"},
  "scoped/contracts/contractPersonnelPostings": {"id": "shell.contractPersonnelPostings", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:contractPersonnelPostings", "status": "declared"},
  "scoped/probation/probationSettings": {"id": "shell.probationSettings", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:probationSettings", "status": "declared"},
  "scoped/probation/probationForms": {"id": "shell.probationForms", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:probationForms", "status": "declared"},
  "offboarding/postings": {"id":"shell.offboardingPostings","sourceOwner":"lib/navigation/shell-inventory.ts","sourceKey":"shell-slot:offboardingPostings","status":"declared"},
  "scoped/probation/probationPostings": {"id": "shell.probationPostings", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:probationPostings", "status": "declared"},
  "automation/automationWorkflows": {"id": "shell.automationWorkflows", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:automationWorkflows", "status": "declared"},
  "automation/automationTemplates": {"id": "shell.automationTemplates", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:automationTemplates", "status": "declared"},
  "automation/automationGroups": {"id": "shell.automationGroups", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:automationGroups", "status": "declared"},
  "scoped/probation/probationIntake": {"id": "shell.probationIntake", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:probationIntake", "status": "declared"},
  "scoped/probation/probationAccess": {"id": "shell.probationAccess", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:probationAccess", "status": "declared"},
  "scoped/contracts/contractIntake": {"id": "shell.contractIntake", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:contractIntake", "status": "declared"},
  "scoped/contracts/contractSettings": {"id": "shell.contractSettings", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:contractSettings", "status": "declared"},
  "scoped/contracts/contractWorkflows": {"id": "shell.contractWorkflows", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:contractWorkflows", "status": "declared"},
  "scoped/contracts/contractTemplates": {"id": "shell.contractTemplates", "sourceOwner": "lib/navigation/shell-inventory.ts", "sourceKey": "shell-slot:contractTemplates", "status": "declared"},
};
export type NavigationDeclaration = Binding & {
 selector:string; declaredHref:string; navigationHref:string; ownedSubpaths:readonly string[];
 exactHref:boolean; disabled:boolean; placement?:NavigationPlacement; descriptor:ChildItem;
};
export type CatalogueIssue={code:string;detail:string};
export type NavigationCatalogue={declarations:NavigationDeclaration[];issues:CatalogueIssue[]};
export type ApplicationNavigationDeclaration=Omit<NavigationDeclaration,'descriptor'>&{descriptor:object;rendererOwner?:string};
export type ApplicationNavigationCatalogue={declarations:ApplicationNavigationDeclaration[];issues:CatalogueIssue[]};
/** Explicit backlog beyond this bounded shell universe; these are not coverage receipts. */
export const NAVIGATION_COVERAGE_BACKLOG = [
 {id:'nested-submenus',owner:'navigation surface owners',reason:'Parameterized Personnel/Company/Schedule Group tabs, lifecycle preparation, leave-type configuration, AI management in-section hrefOf navigation and record-specific navigation are not yet composed. Published static submenu composition does not establish the full application universe.'},
] as const;

export function declaredNavigationCatalogue():NavigationCatalogue {
 const declarations:NavigationDeclaration[]=[],issues:CatalogueIssue[]=[];
 const append=(selector:string,row:ChildItem)=>{
  const binding=REVIEWED_SHELL_BINDINGS[selector];
  if(!binding){issues.push({code:'unmapped-declaration',detail:selector});return;}
  declarations.push({...binding,selector,declaredHref:row.href,navigationHref:row.navigationHref??row.href,
   ownedSubpaths:row.ownedSubpaths??[],exactHref:row.exactHref===true,disabled:row.disabled===true,
   placement:navigationPlacement(row.href),descriptor:row});
 };
 for(const group of SIDEBAR_AUDIENCE_INVENTORY)for(const row of group.items){
  const prefix=`audience/${group.labelKey}`;
  if(isCollapsible(row))for(const child of row.children)append(`${prefix}/${row.labelKey}/${child.labelKey}`,child);
  else append(`${prefix}/${row.labelKey}`,row);
 }
 for(const row of ADDITIONAL_ROWS)append(`additional/${row.labelKey}`,row);
 // The V9 display adapter preserves the canonical descriptor's identity and route ownership. Rows that moved into
 // the shared HR Automation section keep their identity and address and take the label they are shown with there.
 for(const row of V9_NAVIGATION)append(`v9/${row.labelKey}`,{...row,icon:ONBOARDING_NODE.icon,exactHref:true,
  ...('automationLabelKey' in row?{labelKey:row.automationLabelKey,submenuKey:undefined}:{}),
  ownedSubpaths:'ownedSubpaths' in row?[...row.ownedSubpaths]:undefined});
 for(const row of V9_SHARED_NAVIGATION)append(`v9Shared/${row.labelKey}`,{...row,icon:ONBOARDING_NODE.icon,exactHref:true});
 for(const row of modulePackById('rewards')!.navLinks??[])append(`rewards/${row.labelKey}`,row);
 for(const row of SCOPED_LIFECYCLE_NAVIGATION)append(`scoped/${row.module}/${row.labelKey}`,row);
 append('offboarding/postings',OFFBOARDING_POSTINGS_NAVIGATION);
 for(const row of AUTOMATION_NAVIGATION)append(`automation/${row.labelKey}`,row);
 for(const key of ['id','sourceKey'] as const){const seen=new Set<string>();for(const row of declarations){
  if(seen.has(row[key]))issues.push({code:`duplicate-${key}`,detail:row[key]});seen.add(row[key]);
 }}
 for(const row of declarations){
  if(!row.sourceOwner||!row.sourceKey)issues.push({code:'missing-provenance',detail:row.id});
  if(!row.placement)issues.push({code:'missing-placement',detail:row.id});
 }
 return {declarations,issues};
}

/** Explicit bindings for older published registries without durable IDs. A new
 * registry key cannot silently acquire an identity derived from its URL. */
const PUBLISHED_SUBMENU_IDS:Readonly<Record<string,string>>={
 'ai/tab/ask':'submenu.aiCentre.ask','ai/tab/operations':'submenu.aiCentre.operations',
 'ai/tab/insights':'submenu.aiCentre.insights','ai/tab/policies':'submenu.aiCentre.policies',
 'ai/tab/administration':'submenu.aiCentre.administration','ai/tab/how':'submenu.aiCentre.how',
 'ai/operations/loops':'submenu.aiCentre.loops','ai/operations/payrollCycle':'submenu.aiCentre.payrollCycle',
 'ai/operations/teams':'submenu.aiCentre.teams',
 'ai/operations/exceptions':'submenu.aiCentre.exceptions','ai/operations/readiness':'submenu.aiCentre.readiness',
 'ai/administration/workers':'submenu.aiCentre.workers','ai/administration/setup':'submenu.aiCentre.setup',
 'ai/administration/spend':'submenu.aiCentre.spend','ai/administration/buildList':'submenu.aiCentre.buildList',
 'ai/payroll/pre':'submenu.aiCentre.payroll.pre','ai/payroll/salary':'submenu.aiCentre.payroll.salary',
 'ai/payroll/settings':'submenu.aiCentre.payroll.settings','ai/payroll/audit':'submenu.aiCentre.payroll.audit',
 'security/permissions':'submenu.security.permissions','security/functions':'submenu.security.functions',
 'security/create':'submenu.security.create','security/invite':'submenu.security.invite',
 'security/users':'submenu.security.users','security/passwordPolicy':'submenu.security.passwordPolicy',
 'security/roles':'submenu.security.roles','security/errors':'submenu.security.errors',
};

/** Declaration coverage only. Each owner still resolves visibility/disabled state
 * from actual native facts; this function neither calls nor copies those policies. */
export function declaredApplicationNavigationCatalogue():ApplicationNavigationCatalogue{
 const shell=declaredNavigationCatalogue(),declarations:ApplicationNavigationDeclaration[]=[...shell.declarations],issues=[...shell.issues];
 const append=(id:string|undefined,sourceOwner:string,sourceKey:string,href:string,descriptor:object,rendererOwner?:string,parentHref?:string)=>{
  if(!id){issues.push({code:'unmapped-submenu-declaration',detail:sourceKey});return;}
  declarations.push({id,sourceOwner,sourceKey,status:'declared',selector:sourceKey,declaredHref:href,navigationHref:href,
   ownedSubpaths:[],exactHref:true,disabled:false,placement:navigationPlacement(href)??(parentHref?navigationPlacement(parentHref):undefined),descriptor,
   ...(rendererOwner?{rendererOwner}:{})});
 };
 for(const registry of MODULE_SUBMENU_REGISTRIES)for(const item of registry.items)
  append(item.id,'lib/navigation/module-submenus.ts',item.id,item.href,item,registry.rendererOwner,registry.items[0].href);
 for(const item of CENTRE_TABS)append(PUBLISHED_SUBMENU_IDS['ai/tab/'+item.key],'lib/ai-centre/centre-nav.ts','ai/tab/'+item.key,item.href,item,'components/ai-centre/centre-tabs.tsx');
 for(const [group,items]of Object.entries(CENTRE_SECTIONS))for(const item of items)
  append(PUBLISHED_SUBMENU_IDS['ai/'+group+'/'+item.key],'lib/ai-centre/centre-nav.ts','ai/'+group+'/'+item.key,item.href,item,'components/ai-centre/centre-tabs.tsx');
 for(const item of PAYROLL_CYCLE_PAGES)append(PUBLISHED_SUBMENU_IDS['ai/payroll/'+item.page],'lib/ai-centre/centre-nav.ts','ai/payroll/'+item.page,item.href,item,'components/ai-centre/centre-tabs.tsx');
 for(const item of SECURITY_PAGES)append(PUBLISHED_SUBMENU_IDS['security/'+item.key],'lib/security-center-navigation.ts','security/'+item.key,item.href,item);
 // This owner already publishes literal durable IDs; keep their namespaced IDs
 // rather than deriving identities from translated labels or current addresses.
 for(const item of PERFORMANCE_AREA_TABS)append('submenu.performance.'+item.id,'packs/performance/onehr/tab-model.ts','performance/'+item.id,item.href,item,'components/performance-tab-nav.tsx');
 for(const key of ['id','sourceKey']as const){const seen=new Set<string>();for(const row of declarations){
  if(seen.has(row[key]))issues.push({code:'duplicate-'+key,detail:row[key]});seen.add(row[key]);
 }}
 for(const row of declarations)if(!row.placement)issues.push({code:'missing-placement',detail:row.id});
 return {declarations,issues};
}
export type ResolvedCatalogueRow={declaration:NavigationDeclaration;row:ChildItem;navigationHref:string;state:'actionable'|'disabled'|'duplicate';duplicateOf?:string};
/** Calls the canonical resolver exactly once. Binding never decides whether a viewer may see a row. */
export function resolveNavigationCatalogue(facts:ShellNavigationFacts){
 const catalogue=declaredNavigationCatalogue(),resolution=resolveShellNavigation(facts),issues=[...catalogue.issues];
 const rows:ResolvedCatalogueRow[]=[],seen=new Map<string,string>();
 for(const row of resolution.destinations){
  // Performance admin is the one canonical descriptor whose runtime address is substituted after gating.
  const available=catalogue.declarations.filter(d=>d.status!=='replaced');
  const direct=available.filter(d=>d.descriptor===row);
  const candidates=direct.length?direct:available.filter(d=>
   d.descriptor===PERFORMANCE_ADMIN_ROW&&row.labelKey===PERFORMANCE_ADMIN_ROW.labelKey&&row.href===facts.performanceAdminHref ||
   d.declaredHref===row.href&&d.descriptor.labelKey===row.labelKey);
  if(candidates.length!==1){issues.push({code:candidates.length?'ambiguous-runtime-binding':'unmapped-runtime-row',detail:`${row.labelKey}:${row.href}`});continue;}
  const declaration=candidates[0],duplicateOf=seen.get(row.href);
  rows.push({declaration,row,navigationHref:row.navigationHref??row.href,state:row.disabled?'disabled':duplicateOf?'duplicate':'actionable',...(duplicateOf?{duplicateOf}:{})});
  if(!duplicateOf)seen.set(row.href,declaration.id);
 }
 return {...catalogue,issues,rows,resolution};
}
