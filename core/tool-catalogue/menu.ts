/** AI-native rebuild, slice S2 — which part of the menu offers each tool.
 *
 * The model must never learn of a tool the person's own menu would not offer. A contract's `audience` cannot answer
 * that: it says whom the output is about, for disclosure, and grants nothing (leave.balance is classed as about another
 * person because it may read a team member's balance, yet every employee reads their own with it). So each registered
 * contract is placed here in the menu area a person reaches it from, and each area is the role rule the product's
 * menu already applies to it:
 *
 *   own_record  the employee's own pages (My Leave, My Workspace): a login linked to a person record;
 *   team        My Team: hasTeamAccess, the rule the shell passes as canAccessTeam;
 *   approvals   Approvals: an administrator or a manager, the shell's role rule (shellCanApprove, which is
 *               hasTeamAccess). The menu also shows Approvals to someone with a request assigned to them; that needs
 *               a query, so such a delegate is not offered these tools yet (fail closed);
 *   admin       the administration menus (adminOnly): isAdmin;
 *   module_staff a module's staff row (P3-4), such as Recruitment (/recruitment), shown to the module's administrators and
 *               to whoever the module finds assigned to its work (a job team, an interview, an approval step), or
 *               On/Off Boarding's registers (/lifecycle/v9, P3-5), shown to whom its module access gives one. The rule
 *               is the pack's, handed over with its contracts (core/tool-contract ToolStaffRow): the session-only part
 *               decides here; the rest is one SQL expression the session joins to its one statement (./caller.ts
 *               step 3). Without that answer (menuOffers, callerToolCandidates) such a tool is hidden: fail closed. A
 *               contract placed here sits on its pack's staff row and nowhere else.
 *
 * An area only hides. Every call still goes through the owner's guard and row-level security as the caller.
 *
 * Each contract also names the one menu row it is reached from (TOOL_MENU_ENTRIES, the row's href as the shell
 * inventory spells it), and the module that row needs beyond the contract's own pack (TOOL_MODULES). My Leave ›
 * Leave Credit History is a core Leave row, yet the menu offers it only with the paid `toil` add-on
 * (lib/navigation/shell-inventory.ts MODULE_OF_HREF), so leave.own_credit_history needs `toil` as well as `leave`.
 *
 * A contract with no area is never offered, and test/tool-catalogue.test.ts fails until it is placed, so a new
 * contract can neither appear unplaced nor vanish unnoticed. The same test reads the shell inventory: every entry must
 * be a real menu row whose role rule matches the area, and every row the inventory gates behind a module must have
 * that module declared here. The place for these facts is the contract itself; until a contract can declare them,
 * these tables are their one owner. */
import type {SQL} from 'drizzle-orm';
import type {SessionContext} from '../../db/client';
import {hasTeamAccess,isAdmin} from '../../lib/authz-model';
import {packTools,toolByName} from '../tool-contract';

export type MenuArea='own_record'|'team'|'approvals'|'admin'|'module_staff';

/** The menu's own role rule for each area the session alone decides. `module_staff` is its pack's (menuOffer). */
export const MENU_AREA_RULES:Readonly<Record<Exclude<MenuArea,'module_staff'>,(ctx:SessionContext)=>boolean>>=Object.freeze({
 own_record:(ctx:SessionContext)=>typeof ctx.personId==='string'&&ctx.personId.length>0,
 team:hasTeamAccess,
 approvals:hasTeamAccess,
 admin:isAdmin,
});

/** Each registered contract's menu area, by name. */
export const TOOL_MENU_AREAS:Readonly<Record<string,MenuArea>>=Object.freeze({
 // Payroll: the person's own pay date.
 'payroll.own_next_payday':'own_record',
 // Payroll: administration.
 'payroll.draft_checks':'admin',
 'payroll.readiness':'admin',
 'payroll.run_gaps':'admin',
 'payroll.runs':'admin',
 'payroll.skipped_employees':'admin',
 'payroll.start_run':'admin',
 'payroll.tax_holds':'admin',
 'payroll.unpaid_transactions':'admin',
 // Employees: the person's own profile.
 'employees.own_profile_gaps':'own_record',
 'employees.own_profile_requests':'own_record',
 'employees.request_profile_change':'own_record',
 // Employees: Approvals.
 'employees.profile_requests_to_decide':'approvals',
 'employees.reject_profile_request':'approvals',
 // Employees: Personnel (administration).
 'employees.documents':'admin',
 'employees.update_document_details':'admin',
 'employees.compliance_deadlines':'admin',
 'employees.delete_document':'admin',
 // Attendance: the person's own requests.
 'attendance.cancel_own_request':'own_record',
 'attendance.own_requests':'own_record',
 'attendance.request_correction':'own_record',
 // Attendance: My Team.
 'attendance.team_today':'team',
 // Attendance: Approvals.
 'attendance.decide_request':'approvals',
 // Attendance: administration.
 'attendance.applications':'admin',
 'attendance.month_summary':'admin',
 // Claims: My Claims.
 'claims.cancel_own_request':'own_record',
 'claims.own_limits':'own_record',
 'claims.own_statuses':'own_record',
 'claims.submit_own_draft':'own_record',
 // Claims: Approvals.
 'claims.decide_request':'approvals',
 'claims.requests_to_decide':'approvals',
 // Leave: My Leave.
 'leave.apply':'own_record',
 'leave.balance':'own_record',
 'leave.cancel_own_request':'own_record',
 'leave.edit_own_request':'own_record',
 'leave.own_credit_history':'own_record',
 'leave.preview_application':'own_record',
 'leave.request_cancellation':'own_record',
 // Leave: My Team.
 'leave.team_away':'team',
 // Leave: Approvals.
 'leave.decide_request':'approvals',
 'leave.requests_to_decide':'approvals',
 'leave.team_presence_for_request':'approvals',
 // Leave: Leave configuration.
 'leave.set_team_minimum':'admin',
 'leave.team_minimums':'admin',
 // Lifecycle: My onboarding & offboarding, which shows the person's own case and the work assigned to them (P3-1).
 'lifecycle.my_work':'own_record',
 // Lifecycle: HR's registers, New Joiners and Leavers (/lifecycle/v9), the module's staff row (P3-5).
 'lifecycle.open_cases':'module_staff',
 // Performance: My Performance, the person's own goals and check-ins, reached from Performance & Talent (P4-1).
 'performance.own_check_ins':'own_record',
 'performance.own_goals':'own_record',
 // Recruitment: My referrals, which shows the person's own referrals and the jobs they may refer someone to (P3-2).
 'recruitment.own_referrals':'own_record',
 'recruitment.referral_jobs':'own_record',
 // Recruitment: the recruiter's and hiring manager's pages, Recruitment › Approvals (P3-4).
 'recruitment.my_approvals':'module_staff',
 // Rewards: Approvals, whose Rewards card lists the reviews waiting at the caller's own approval step (P4-2).
 'rewards.reviews_waiting':'approvals',
});

/** The menu row each registered contract is reached from: its href, exactly as the shell inventory spells it. */
export const TOOL_MENU_ENTRIES:Readonly<Record<string,string>>=Object.freeze({
 // My Payslips.
 'payroll.own_next_payday':'/me/payslip',
 // Payroll: Payroll Process, and Transaction View.
 'payroll.draft_checks':'/payroll',
 'payroll.readiness':'/payroll',
 'payroll.run_gaps':'/payroll',
 'payroll.runs':'/payroll',
 'payroll.skipped_employees':'/payroll',
 'payroll.start_run':'/payroll',
 'payroll.tax_holds':'/payroll',
 'payroll.unpaid_transactions':'/payroll/transaction-view',
 // My Attendance › Attendance Request, and Approval Status.
 'attendance.request_correction':'/attendance/requests',
 'attendance.cancel_own_request':'/attendance/request-status',
 'attendance.own_requests':'/attendance/request-status',
 // My Team.
 'attendance.team_today':'/manage/my-team',
 // Approvals.
 'attendance.decide_request':'/approvals',
 // Attendance: Employee Attendance, and Application History.
 'attendance.month_summary':'/attendance',
 'attendance.applications':'/attendance/application-history',
 // Employees: Personnel › an employee › Documents.
 'employees.documents':'/admin/personnel',
 'employees.update_document_details':'/admin/personnel',
 'employees.delete_document':'/admin/personnel',
 // Employees: Personnel, where each probation and passport is kept (P2-4).
 'employees.compliance_deadlines':'/admin/personnel',
 // Employees: My Profile, and Approvals.
 'employees.own_profile_gaps':'/me',
 'employees.own_profile_requests':'/me',
 'employees.request_profile_change':'/me',
 'employees.profile_requests_to_decide':'/approvals',
 'employees.reject_profile_request':'/approvals',
 // Claims: the person's own claims, drafts and limits.
 'claims.cancel_own_request':'/claims',
 'claims.own_limits':'/claims',
 'claims.own_statuses':'/claims',
 'claims.submit_own_draft':'/claims',
 // Approvals.
 'claims.decide_request':'/approvals',
 'claims.requests_to_decide':'/approvals',
 // Leave › Mine › Leave Request: the apply form and its preview, the balance cards.
 'leave.apply':'/leave',
 'leave.balance':'/leave',
 'leave.preview_application':'/leave',
 // Leave › Mine › Approval Status (c7655244): the person's own applications, where each one is changed or cancelled.
 'leave.cancel_own_request':'/leave/approval-status',
 'leave.edit_own_request':'/leave/approval-status',
 'leave.request_cancellation':'/leave/approval-status',
 // Leave › Mine › Replacement Credit Request.
 'leave.own_credit_history':'/leave/credit',
 // My Team.
 'leave.team_away':'/manage/my-team',
 // Approvals.
 'leave.decide_request':'/approvals',
 'leave.requests_to_decide':'/approvals',
 'leave.team_presence_for_request':'/approvals',
 // Leave configuration › Leave Settings (company rules).
 'leave.set_team_minimum':'/admin/leave-config/settings',
 'leave.team_minimums':'/admin/leave-config/settings',
 // My onboarding & offboarding: the person's own case, and the tasks for other people's cases assigned to them.
 'lifecycle.my_work':'/me/lifecycle',
 // New Joiners, the On/Off Boarding staff row: the page both registers (New Joiners, Leavers) are views of.
 'lifecycle.open_cases':'/lifecycle/v9',
 // Performance & Talent: its row owns My Performance (/me/performance), which shows the person's own goals and check-ins.
 'performance.own_check_ins':'/performance/home',
 'performance.own_goals':'/performance/home',
 // My referrals: the referral portal's jobs, and the person's own referrals (its My referrals tab).
 'recruitment.own_referrals':'/me/referrals',
 'recruitment.referral_jobs':'/me/referrals',
 // Recruitment, the staff row: Recruitment › Approvals, the offer and requisition steps waiting for the caller.
 'recruitment.my_approvals':'/recruitment',
 // Approvals: its Rewards card.
 'rewards.reviews_waiting':'/approvals',
});

/** The module a contract's menu row needs beyond the contract's own pack, by name. Absent: none. */
export const TOOL_MODULES:Readonly<Record<string,string>>=Object.freeze({
 'leave.own_credit_history':'toil',
});

/** The extra module the contract named `name` needs, or undefined. */
export function toolModule(name:string):string|undefined{
 return Object.prototype.hasOwnProperty.call(TOOL_MODULES,name)?TOOL_MODULES[name]:undefined;
}

/** What the caller's menu says of one contract's area: offered, hidden, or (a module's staff row its session rule does
 * not show) offered only if `presence`, its pack's one SQL expression, answers true in the session's one statement. */
export type MenuOffer=Readonly<{offer:'yes'}>|Readonly<{offer:'no'}>|Readonly<{offer:'presence';pack:string;presence:SQL}>;
const YES:MenuOffer=Object.freeze<MenuOffer>({offer:'yes'}),NO:MenuOffer=Object.freeze<MenuOffer>({offer:'no'});

/** The menu's answer for one contract. A contract with no area is hidden; so is a `module_staff` contract whose pack
 * handed over no staff row, or whose menu row is not that row. */
export function menuOffer(ctx:SessionContext,contract:Readonly<{name:string;pack:string}>):MenuOffer{
 const name=contract.name;
 const area=Object.prototype.hasOwnProperty.call(TOOL_MENU_AREAS,name)?TOOL_MENU_AREAS[name]:undefined;
 if(area===undefined)return NO;
 if(area!=='module_staff')return MENU_AREA_RULES[area](ctx)===true?YES:NO;
 const row=packTools(contract.pack)?.staffRow;
 if(!row||TOOL_MENU_ENTRIES[name]!==row.href)return NO;
 if(row.shown(ctx)===true)return YES;
 const presence=row.presence(ctx);
 return presence?Object.freeze<MenuOffer>({offer:'presence',pack:contract.pack,presence}):NO;
}

/** Whether the caller's menu offers the area of the contract named `name`, from the session alone (no query). False for
 * a contract with no area, and for a staff-row contract whose row only its presence statement would show. */
export function menuOffers(ctx:SessionContext,name:string):boolean{
 const contract=toolByName(name);
 return contract!==undefined&&menuOffer(ctx,contract).offer==='yes';
}
