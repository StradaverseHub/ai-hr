/** Step 5c — the definition of done's current gaps (core/improvement/definition-of-done.ts), as of the
 * claude/teras-integration head a2a39018: 358 of 71 registry actions and 293 linkable pages. Baseline re-taken against
 * released main 50ea2471 at integration (claude/teras-review-fixes): items derived on main that were absent at a2a39018
 * were computed mechanically and added in the group of their computed gaps, nothing else (one page, 359 entries).
 *
 * SHRINK ONLY. Grouped by the requirements each item is missing. test/definition-of-done-registry.test.ts fails
 * when an item has a gap not listed here (a new action or page must ship with its semantic entry, guide link,
 * readiness check where its module has a setup stage, and a corpus turn), and when a listed gap has been closed
 * (remove it in the same change). Never add an entry: close the gap instead. The test also pins the counts. */
export const DEFINITION_OF_DONE_GAPS:Readonly<Record<string,readonly string[]>>=Object.freeze({
 'corpus':[
 'action:approvals.leave.decide',
 // AI v2 W2 (slice 2) declared the own Leave Credit request; its corpus turn is still to be written.
 'action:toil.replacement.request',
 // AI Centre issue 13b gave /payroll/reconciliation its semantic entry (pay_aggregate); its corpus turn is still to be written.
 'page:/payroll/reconciliation',
 // AI v2 W7 gave /analytics its semantic entry (workforce_metric); its corpus turn is still to be written.
 'page:/analytics',
 ],
 'guide,corpus':[
 'page:/personnel',
 ],
 'guide':[
 // AI v2 W2 declared the own attendance correction and overtime request; their guide links are still to be written.
 'action:attendance.correction.request','action:attendance.overtime.request',
 ],
 'readiness':[
 // AI v2 W2 declared claims.submit; the claims setup stage still has no readiness owner.
 'action:claims.submit','page:/claims',
 ],
 'readiness,corpus':[
 'action:claims.cancel',
 ],
 'semantic':[
 'action:knowledge_base.article.create',
 'action:leave.adjustment.apply','action:notifications.email_preferences.save',
 ],
 'semantic,corpus':[
 // Board ef42c78b: the leave guide links Entitlement Table, closing its guide gap.
 'page:/admin/leave-config/entitlement-tables',
 // Board 07fa93d7: the payroll guide now covers the PCB settings with their Tax Year, and TP1 and TP3 on the form of their tax year.
 'page:/payroll/configuration/pcb','page:/payroll/transactions/tp1','page:/payroll/transactions/tp3',
 // Board db45b286: the payroll guide links Pay Items and Pay Formula Builder, closing their guide gaps.
 'page:/admin/pay-components','page:/payroll/formula-builder',
 // Board 4972accf: the API Builder guide links Roles and User Groups, closing its guide gap.
 'page:/admin/users/access',
 // Board 07c1e459: the payslips guide links My Payslip and My EA, closing both guide gaps; My Payslip had no other and is done.
 'page:/me/ea',
 // AI-native P1-7 (owner decision, 21 Dec 2026, "List like siblings"): the Payroll team's Efficiency page, beside Teams. Its
 // semantic read would be a new AI guidance purpose over workforce figures, whose wording waits for the lawyer; its guide gap is
 // closed by admin-ai-payroll-loops.
 'page:/control-tower/teams/efficiency',
 // a9cfdca9 (owner exception, 10 Dec 2026, "Record gap like siblings"; listed like 0735d1b7 and 6c833a14): Role / User Groups ships with its guide link
 // (admin-users-roles-audit); a semantic read of access configuration would be a new AI guidance purpose.
 'page:/admin/security-center/roles',
 // a8305c22 (owner exception, 14 Dec 2026, "List like siblings"; listed like a9cfdca9): Search Error ID ships with its guide link
 // (admin-users-roles-audit); a semantic read of error records would be a new AI guidance purpose.
 'page:/admin/security-center/errors',
 // 038c304b (owner exception, 26 Nov 2026, "List it like its siblings"): the CP38 Deduction page ships with its guide link;
 // its semantic read would be a new AI guidance purpose, so it waits beside Zakat, Fixed, TP1 and TP3 until one is approved.
 'page:/payroll/transactions/cp38',
 // 6c833a14 (owner exception, 4 Dec 2026, "List like siblings"): the Payroll Exclusion page ships with its
 // guide link (admin-payroll-statutory); its semantic read would be a new AI guidance purpose, so it waits beside CP38.
 'page:/payroll/exclusion',
 // 6e7d2d2f (owner standing staging approval 2 Dec 2026, a new page listed beside its siblings): Transaction Submission Settings
 // and HR's Transaction Submission review list ship with their guide links (admin-payroll-statutory); a semantic read of either
 // would be a new AI guidance purpose, so they wait beside Payroll Exclusion and Individual Transaction.
 'page:/payroll/setup/transaction-submission','page:/payroll/transaction-submission',
 // f03e1456 (owner decision, 18 Dec 2026, "List beside siblings"; listed like 73772a36's Leave Management): the Leave
 // Reasons page ships with its guide link (admin-leave-attendance); its semantic read would be a new AI guidance purpose.
 'page:/admin/leave-config/reasons',
 // 0fad018e (owner's standing "List like siblings", applied 23 Dec 2026): creating a shared leave group moved to a page of its
 // own. It ships with its guide link (admin-leave-attendance); the groups themselves stay answered through the list page above
 // it (shared_leave_groups), and a semantic read of the form would be a new AI guidance purpose.
 'page:/admin/leave-config/shared-groups/new',
 // 85115f2d (owner's standing "List like siblings", applied 23 Dec 2026): the page that creates a Hiring Default Template ships
 // with its guide link (admin-people-org), like Hiring Defaults above it; a semantic read of a template would be a new AI
 // guidance purpose, and a template may hold a salary, so it waits here with the other /new pages.
 'page:/admin/settings/hiring-defaults/templates/new',
 // 6bffcfc9 (owner exception, 1 Dec 2026, "List like siblings"): the Borang A and BBCD Detail Listings ship with their guide
 // links; their semantic reads would be a new AI guidance purpose, so they wait beside the Borang A and BBCD previews.
 'page:/payroll/borang-a/listing','page:/payroll/borang-bbcd/listing',
 // Board b8b9972e (owner exception, 1 Dec 2026, "List like siblings"): Borang SIP 2 and SIP 2A previews and the Detail
 // Listings of Borang 8A, the EIS (SIP) schedule, SIP 2 and SIP 2A ship with their guide links (admin-payroll-statutory);
 // their semantic reads would be a new AI guidance purpose, so they wait beside the PERKESO previews until one is approved.
 'page:/payroll/borang-8a/listing','page:/payroll/sip-2/listing','page:/payroll/sip-2/preview',
 'page:/payroll/sip-2a/listing','page:/payroll/sip-2a/preview','page:/payroll/sip-contribution/listing',
 // Existing guide links now cover these routes; their remaining requirements stay explicit.
 'page:/lifecycle/v9','page:/tasks',
 // AI Centre restructure (owner decisions 26–29, 4 Nov 2026), truthfully: the setup co-pilot's page was this one by mistake
 // (it shows no stages; the pointer moved to /payroll/setup, whose semantic and corpus gaps closed), so Record readiness, whose
 // own entity (readiness_gap) has no read yet, has none. The Build list is Opportunities' ranked list, moved here; no read
 // describes it. The five forward stubs (/control-tower, its actions, opportunities, agents/inventory and agents/orchestrator)
 // left the linkable pages, so their entries are gone.
 'page:/control-tower/readiness','page:/control-tower/agents/build-list',
 'action:approvals.attendance.chase','action:approvals.claim.chase','action:approvals.toil.chase','action:approvals.toil.decide',
 'action:attendance.missing_clock.remind','action:employees.import','action:employees.passport_expiry.remind',
 'action:employees.review_overdue.remind','action:leave.edit','action:lifecycle.acknowledgement.submit','action:lifecycle.step.chase',
 'action:org.employee_id_template.status','action:performance.checkin.cancel','action:performance.checkin.complete',
 'action:performance.checkin.schedule','action:rewards.cancel_review','action:toil.credit.grant',
 // 94b2edd0: the guide admin-attendance-engine links Schedule, so its guide gap is closed.
 'page:/admin/attendance/schedule',
 'page:/admin/attendance/file-mappings','page:/admin/attendance/schedule-assignment','page:/admin/attendance/settings',
 // 274894d1: the guide admin-attendance-engine links Replacement public holidays, so its guide gap is closed.
 'page:/admin/holidays/replacements',
 // b0cdd1da (owner's standing "List like siblings"): OT Claimable Condition ships with its guide link (admin-attendance-engine); a
 // semantic read of it would be a new AI guidance purpose.
 'page:/admin/attendance/settings/ot-claimable',
 'page:/admin/attendance/settings/overtime-patterns','page:/admin/audit','page:/admin/claims','page:/admin/claims/limits',
 'page:/admin/claims/mileage','page:/admin/claims/reimbursements','page:/admin/holidays','page:/admin/leave-config/adjustments',
 'page:/admin/leave-config/approval-chains','page:/admin/leave-config/balance-health',
 'page:/admin/leave-config/earned-accrual','page:/admin/leave-config/generate','page:/admin/leave-config/leave-credit',
 'page:/admin/leave-config/leave-credit/rules',
 // 73772a36 (owner decision, 17 Dec 2026, "List beside siblings"): Leave Management. acb42d8f: the leave guide links and explains
 // it, closing its guide gap; its semantic read would be a new AI guidance purpose, outside this change.
 'page:/admin/leave-config/leave-management',
 // 3f49a779 (owner's standing "List like siblings"): Add Replacement Credit became a page of its own under the credits list. It
 // ships with its guide link (admin-leave-attendance); a semantic read of it would be a new AI guidance purpose.
 'page:/admin/leave-config/leave-credit/new',
 // d2736b4c part 1 (owner standing staging approval 2 Dec 2026, routine sibling-style exemption, applied 14 Dec 2026): the
 // new approval workflow template page ships with its guide link (admin-leave-attendance), beside its parent above and the
 // sibling /new pages; its semantic read would be a new AI guidance purpose, outside this change.
 'page:/admin/leave-config/approval-chains/new',
 // 864b2f2d (owner's standing "List like siblings", applied 23 Dec 2026): Add Adjustment and View History became pages of
 // their own under Leave Adjustments, listed above. Both ship with their guide links (admin-leave-attendance); a semantic
 // read of either would be a new AI guidance purpose.
 'page:/admin/leave-config/adjustments/history','page:/admin/leave-config/adjustments/new',
 // fed8129b revision 2 (owner's standing "List like siblings"): History Log, the list of runs that stood on Generate Entitlement,
 // became a page of its own under it, listed above. It ships with its guide link (admin-leave-attendance); a semantic read of it
 // would be a new AI guidance purpose.
 'page:/admin/leave-config/generate/history',
 // 50d9b809 (Shared Leave Groups card): the admin leave guide now links Leave Settings, so its guide gap closed and the
 // hub moved here from 'semantic,guide,corpus'. The new Shared Leave Groups page ships with no gap: its guide link, its
 // semantic entry (core/semantic-model/entities-leave-settings.ts) and its corpus turn (test/explainer-corpus.ts).
 'page:/admin/leave-config/settings',
 // page:/admin/organization: restored with the Group structure page (board bdaae643 revision 2, owner exception 7 Dec 2026).
 'page:/admin/leave-config/types','page:/admin/lifecycle','page:/admin/loans','page:/admin/notice-board','page:/admin/organization',
 'page:/admin/personnel','page:/admin/personnel/duplicates','page:/admin/personnel/import','page:/admin/privacy',
 'page:/admin/rewards/access','page:/admin/scheduled-actions','page:/admin/settings/email',
 'page:/admin/settings/email-templates','page:/admin/settings/employee-id','page:/admin/settings/hiring-defaults',
 // Board 59c30760 (the owner's standing "List like siblings"): the Auto Email Address Generator ships with its guide link
 // (admin-people-org) and waits here beside Employee ID numbering; a semantic read would be a new AI guidance purpose.
 'page:/admin/settings/work-email',
 // arrived via 82748f92 (Irwin combined release 2026-11-12): the People > Settings card hub; no semantic read yet
 'page:/admin/settings/people',
 'page:/admin/settings/notifications','page:/admin/settings/profile-requests','page:/admin/settings/profile-requests/rules',
 'page:/admin/system-explorer','page:/admin/system-testing','page:/admin/users','page:/admin/work-locations/clocking',
 'page:/approvals','page:/approvals/history','page:/attendance','page:/attendance/breakdown','page:/attendance/clock','page:/attendance/import',
 'page:/attendance/import/logs','page:/attendance/my-roster',
 // Board 77cc26d7 (the owner's standing "List like siblings"): Attendance Payroll Results ships with its guide section
 // (admin-attendance-engine) and waits here beside Attendance Breakdown; no semantic read yet.
 'page:/attendance/payroll-results',
 'page:/attendance/plan-ot','page:/attendance/recompute',
 'page:/attendance/request-status','page:/attendance/requests','page:/control-tower/agents',
 'page:/control-tower/how-it-works','page:/delegations','page:/feedback','page:/knowledge-base',
 // Board c7655244 (the owner's standing "List like siblings"): Leave › Approval Status, the Leave Application History on its
 // own screen again, beside the other own leave pages with the same two gaps; employee-leave links it.
 'page:/leave/approval-status','page:/leave/credit',
 // Board 40efe4ea (the owner's standing "List like siblings"): Leave › HR › Application History, beside Employee Leave Inquiry
 // with the same two gaps; admin-leave-attendance links it.
 'page:/leave/application-status',
 // Board ff39792c (the owner's standing "List like siblings"): Leave › Leave Calendar, beside the other own leave pages with the
 // same two gaps; employee-leave and manager-overview link it.
 'page:/leave/calendar',
 'page:/leave/details','page:/leave/employee-balances','page:/leave/tracker','page:/lifecycle','page:/lifecycle/onboarding',
 'page:/manage/my-team','page:/me','page:/me/notifications','page:/me/performance','page:/me/tax-relief','page:/notices','page:/payroll',
 'page:/payroll/back-pay','page:/payroll/history-import','page:/payroll/payment-submission','page:/payroll/pcb-detail',
 'page:/payroll/statutory-adjustment','page:/payroll/statutory-detail','page:/payroll/statutory-forms',
 'page:/payroll/transaction-view','page:/payroll/transactions','page:/payroll/transactions/individual','page:/performance','page:/reports',
 'page:/rewards','page:/roster','page:/support/desk','page:/support/tickets','page:/support/tickets/new',
 ],
 'semantic,guide':[
 'action:employees.bank.maintain',
 'action:employees.emergency_contact.maintain','action:employees.movement.transfer','action:multi_cycle_payroll.create_run',
 'action:org.position.archive','action:org.reporting.change','action:payroll.close','action:performance.review.acknowledge',
 'action:typed_pay_components.create',
 ],
 'semantic,guide,corpus':[
 // AI Centre restructure (owner decision 27): the payroll_readiness entity's page is the person's own page,
 // /me/payroll-readiness, which has its guide link and corpus turn; Today (/) shows only its count and link, so it has no
 // semantic entry of its own now.
 'page:/',
 'action:attendance.day_schedule.correct','action:attendance.schedule_group.maintain','action:country-my.statutory.update',
 'action:employees.code.maintain','action:employees.compensation.maintain','action:employees.cost_allocation.maintain',
 'action:employees.document_metadata.maintain','action:employees.draft.activate','action:employees.draft.discard','action:employees.family.maintain',
 'action:employees.fixed_item.archive','action:employees.passport.maintain','action:employees.payment_method.maintain',
 'action:employees.profile_request.reject','action:employees.qualification.maintain','action:employees.tp3_opening.maintain',
 'action:employees.workforce_profile.maintain','action:lifecycle.offboarding.case.cancel','action:lifecycle.offboarding.step.complete',
 'action:lifecycle.offboarding.step.undo','action:org.department.archive','action:org.people_general.change','action:payroll.reopen',
 'action:payroll.reset','action:performance.goal.approve','action:performance.onehr.plan.acknowledge','action:rewards.annual_review.return',
 'action:rewards.calendar.update','action:rewards.post','action:system_testing.execution.save','page:/admin','page:/admin/attendance',
 'page:/admin/attendance-allowance','page:/admin/attendance-allowance/new','page:/admin/attendance-policy','page:/admin/attendance-policy/rules/new',
 'page:/admin/attendance-policy/schedule','page:/admin/attendance/approval-workflow','page:/admin/attendance/approval-workflow/new',
 'page:/admin/attendance/file-mappings/new','page:/admin/attendance/new',
 'page:/admin/attendance/schedule-assignment/bulk','page:/admin/attendance/schedule/new','page:/admin/attendance/settings/company-policy',
 'page:/admin/attendance/settings/registered-devices','page:/admin/card-assignment',
 'page:/admin/holidays/groups','page:/admin/holidays/groups/new','page:/admin/job-descriptions',
 'page:/admin/job-descriptions/configuration','page:/admin/job-descriptions/new','page:/admin/leave','page:/admin/leave-approval',
 'page:/admin/leave-config/bf-import','page:/admin/leave-config/data-import',
 'page:/admin/leave-config/history-import','page:/admin/leave-config/import',
 // 9fc1a7ab Stage 1 (owner decision, 18 Dec 2026, "Yes, list them"): the Leave Policy step of Leave Configuration ships
 // beside these Leave Settings pages with the same three gaps; its semantic read would be a new AI guidance purpose.
 // ef42c78b: Employee Assignment, listed with it, is part of Entitlement Table now, so its entry is gone.
 'page:/admin/leave-config/policy',
 'page:/admin/leave-config/records','page:/admin/leave-config/records/balances','page:/admin/leave-config/records/entitlement',
 'page:/admin/leave/adjustments','page:/admin/leave/application-rules',
 'page:/admin/leave/approval','page:/admin/leave/audit','page:/admin/leave/entitlements','page:/admin/leave/entitlements/archive',
 'page:/admin/leave/entitlements/ledger-archive','page:/admin/leave/entitlements/templates','page:/admin/leave/generate','page:/admin/leave/import',
 'page:/admin/leave/payroll','page:/admin/leave/replacement','page:/admin/lifecycle/onboarding','page:/admin/lifecycle/onboarding/access',
 'page:/admin/lifecycle/onboarding/groups','page:/admin/loans/new','page:/admin/locations/clocking/new',
 'page:/admin/notice-board/new','page:/admin/organization/new','page:/admin/pay-components/new',
 'page:/admin/payroll-config','page:/admin/payroll-cycle','page:/admin/payroll-permissions','page:/admin/payroll-policy',
 // 2b4ef17c (owner-approved plan, 18 Dec 2026, "list beside /admin/pay-components/new, sibling style"): Create New Policy
 // moved off the list onto its own page, with the same three gaps as its list and the Pay Items /new page.
 'page:/admin/payroll-policy/new',
 'page:/admin/personnel/child-relief','page:/admin/personnel/import/history','page:/admin/personnel/new','page:/admin/personnel/profile-changes',
 // Board 7288d2cc: the Security Center overview became a guarded forward stub, so page:/admin/security-center left the
 // linkable pages and its entry closed.
 'page:/admin/personnel/settings','page:/admin/settings','page:/admin/settings/dashboard',
 // arrived via main 50ea2471
 'page:/admin/settings/entra',
 'page:/admin/settings/login',
 // Board 0364a272 (owner decision, 14 December 2026, "List like siblings"): Organisation names, beside the other
 // System Settings pages. Its semantic read would be a new AI guidance purpose, which the standing staging approval does not cover.
 'page:/admin/settings/organisation-names',
 'page:/admin/settings/movement','page:/admin/settings/movement/reasons','page:/admin/settings/movement/types/new',
 'page:/admin/settings/people-general','page:/admin/settings/profile-options','page:/admin/settings/system-labels',
 'page:/admin/settings/system-labels/profile-options','page:/admin/system-settings/approval-delegation','page:/admin/system-testing/new',
 'page:/admin/toil','page:/admin/users/create','page:/admin/users/function-access','page:/admin/users/invite',
 // Board 0735d1b7 (owner decision, 28 November 2026, "List like siblings"): the duplicate-login and batch invitation pages
 // carry the same three gaps as the Users pages above; recorded exception, not a precedent for new pages.
 'page:/admin/users/duplicates/email','page:/admin/users/duplicates/identity','page:/admin/users/duplicates/merge',
 'page:/admin/users/invitations/batch',
 'page:/admin/work-locations','page:/admin/work-locations/clocking/new','page:/admin/work-locations/new','page:/attendance/application-history',
 'page:/attendance/application-history/visible','page:/attendance/daily','page:/attendance/individual','page:/attendance/plan-ot/apply',
 'page:/leave/employee-records',
 // Board 60c7dca0 (Leave › Request on Behalf / Approve on Behalf): listed beside the other Leave pages with the same three
 // gaps, pending the owner's choice between this listing and closing them with AI reads as 96a54ed2 later did. Filing and
 // deciding on behalf stay human-only; neither page has a semantic read yet.
 'page:/leave/on-behalf/approve','page:/leave/on-behalf/request',
 'page:/letters/approval','page:/letters/fields','page:/letters/generate','page:/letters/generate/new',
 'page:/letters/register','page:/letters/reports','page:/letters/settings','page:/letters/settings/automation','page:/letters/settings/policy',
 'page:/letters/templates','page:/letters/templates/new','page:/lifecycle/acknowledgement','page:/lifecycle/onboarding/checklists',
 'page:/lifecycle/requisitions/onboarding','page:/me/calendar','page:/me/home','page:/me/letters',
 'page:/me/lifecycle','page:/me/tp3','page:/payroll/borang-8a/preview','page:/payroll/borang-8b/preview','page:/payroll/borang-a/preview',
 'page:/payroll/borang-bbcd/preview','page:/payroll/configuration','page:/payroll/configuration/eis','page:/payroll/configuration/epf',
 'page:/payroll/configuration/hrdf','page:/payroll/configuration/ot','page:/payroll/configuration/skbbk','page:/payroll/configuration/socso',
 'page:/payroll/control-tower','page:/payroll/cp39/preview','page:/payroll/cp8d/preview',
 'page:/payroll/formula-builder/new','page:/payroll/history-import/logs','page:/payroll/income-tax-recalculation','page:/payroll/individual-payslip',
 'page:/payroll/multi-cycle-worksheet','page:/payroll/payslip-information','page:/payroll/process','page:/payroll/process/result',
 'page:/payroll/sip-contribution/preview','page:/payroll/statutory-forms/ea','page:/payroll/statutory-forms/ea/view',
 'page:/payroll/statutory-forms/event','page:/payroll/statutory-forms/open','page:/payroll/statutory-forms/pcb2ii',
 'page:/payroll/statutory-forms/pcb2ii/receipts','page:/payroll/statutory-forms/pcb2ii/view','page:/payroll/transactions/adjustments',
 'page:/payroll/transactions/fixed','page:/payroll/transactions/import-components','page:/payroll/transactions/individual/imports',
 'page:/payroll/transactions/tp1/new','page:/payroll/transactions/view',
 'page:/payroll/transactions/zakat','page:/payroll/transactions/zakat/election','page:/performance/assessments','page:/performance/calibration',
 'page:/performance/calibration/talent-box','page:/performance/competency','page:/performance/competency/team','page:/performance/department',
 'page:/performance/feedback','page:/performance/home','page:/performance/leaders','page:/performance/led','page:/performance/my',
 'page:/performance/my/kpis','page:/performance/plan','page:/performance/plan/profile','page:/performance/plan/team','page:/performance/team',
 'page:/performance/team/kpis','page:/performance/workspace','page:/reports/employee-master','page:/roster/exceptions',
 'page:/roster/import','page:/system-testing',
 ],
 'semantic,readiness,corpus':[
 'action:claims.draft.save',
 ],
});
