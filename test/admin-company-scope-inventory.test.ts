/**
 * Board 3a58ec92 — being employed at a company never adds admin access to it. No database.
 *
 * core/read.ts allowedCompanies answers every company a session may see, each labelled `role` (a role assignment covers
 * it) or `employment` (the person merely works there). This inventory classifies every caller, so a new caller cannot
 * silently hand an admin screen the companies someone only works at:
 *  - admin: an admin screen, admin export or admin analysis. It must keep only role-covered companies
 *    (core/admin-company-scope.ts isRoleCovered).
 *  - self: Mine, self-service or a mixed-audience screen (managers, employees) whose rows row security bounds; the
 *    employment companies stay there on purpose.
 * The company context helpers of lib/scope.ts are classified the same way, and scopedAdmin (every admin page's company
 * scope) is pinned to the role-covered context. Payroll Process and the multi-company run use the payroll-admin set
 * (core/read.ts payrollAdminCompanies, app.payroll_admin_company_ids of migration 8210, which payroll_cycle's read rule asks since migration 8470) instead of allowedCompanies.
 *
 * A failure names the unclassified or misclassified file. Classify it here with the reason, never by widening a rule.
 */
import {fileURLToPath} from 'node:url';
import {describe,expect,it} from 'vitest';
import * as rc from './helpers/read-cost-ratchet';
import {isRoleCovered} from '../core/admin-company-scope';

const root=fileURLToPath(new URL('..',import.meta.url)).replace(/[\\/]+$/,'');
const DIRS=['app','components','core','lib','packs','localization','deploy','scripts'] as const;
type Audience='admin'|'self';
type Entry={audience:Audience;why:string};

/** Every caller of allowedCompanies, or of its in-transaction form allowedCompaniesTx, outside its definition (core/read.ts). */
const ALLOWED_COMPANIES='allowedCompanies(?:Tx)?';
const ALLOWED_COMPANIES_CALLERS:Record<string,Entry>={
 'app/admin/attendance-policy/offline-clocking-data.ts':{audience:'admin',why:'Attendance Policy offline clocking settings card'},
 'app/admin/attendance/settings/company-policy/page.tsx':{audience:'admin',why:'Attendance settings: company policy'},
 'app/admin/attendance/settings/registered-devices/page.tsx':{audience:'admin',why:'Attendance settings: registered devices'},
 'app/admin/card-assignment/import/route.ts':{audience:'admin',why:'Card assignment import (isAdmin)'},
 'app/admin/card-assignment/template/route.ts':{audience:'admin',why:'Card assignment template (isAdmin)'},
 'app/admin/holidays/replacements/page.tsx':{audience:'admin',why:'Holiday replacements (scopedAdmin page)'},
 'app/admin/personnel/profile-changes/page.tsx':{audience:'admin',why:'Profile change approvals queue (requireAdmin)'},
 'app/analytics/ai-actions.ts':{audience:'admin',why:'Analytics protected AI analysis (admin analysis services)'},
 'app/analytics/export/route.ts':{audience:'admin',why:'Analytics export (isAdmin)'},
 'app/assistant/page.tsx':{audience:'admin',why:'AI Centre admin analysis scope (only when isAdmin); the conversation key is conversation-scope.ts'},
 'app/attendance/ot-report/export/route.ts':{audience:'admin',why:'Overtime report export (isAdmin)'},
 'app/control-tower/exceptions/page.tsx':{audience:'admin',why:'Control Tower exceptions (requireAdmin)'},
 'app/reports/actions.ts':{audience:'admin',why:'Reports builder runs (Reports area is admin)'},
 'app/reports/export/route.ts':{audience:'admin',why:'Reports export (isAdmin)'},
 'app/reports/payroll-comparison/export/route.ts':{audience:'admin',why:'Payroll comparison export (isAdmin)'},
 'app/roster/import/page.tsx':{audience:'admin',why:'Upload Shift Roster (requireAdmin)'},
 'app/roster/template/route.ts':{audience:'admin',why:'Roster template download (scopedAdmin)'},
 'core/ai-domain-analysis.ts':{audience:'admin',why:'Admin domain analysis (isAdmin with grants)'},
 'core/ai-workforce-analysis.ts':{audience:'admin',why:'Admin workforce analysis (isAdmin with grants)'},
 'core/holiday-pack-load.ts':{audience:'admin',why:'Load Malaysia public holidays (board 0c726f32): the loader must hold an HR administrator role covering a company of the pack country, checked at preview, admission and every step; affected applications bounded to those companies'},
 'core/attendance-breakdown-export.ts':{audience:'admin',why:'Attendance Breakdown "All employees" export (board 383bf151): the requester’s role-covered companies, checked when queued, started and stored'},
 'packs/lifecycle/v9/registers.ts':{audience:'admin',why:'New Joiners and Leavers, the register page and its open cases read (P3-5): an HR administrator reads only role-covered companies; a joiner viewer, who holds no administrator role, their own'},
 'lib/scope.ts':{audience:'admin',why:'companyContextForPage (mixed frame context) and adminCompanyContextForPage/scopedAdmin (role-covered)'},
 'app/assistant/conversation-scope.ts':{audience:'self',why:'AI Centre conversation key for every signed-in user'},
 'app/assistant/turn-stream.ts':{audience:'self',why:'Mobile Ask (P2-8): the chat company for the signed-in person’s own question; every read runs as that person under row security'},
 'app/roster/export/route.ts':{audience:'self',why:'Roster export for My Team managers and admins; rows bounded by team authority and row security'},
 'app/roster/population-scope.ts':{audience:'self',why:'Roster population for My Team managers and admins; rows bounded by team authority and row security'},
 'core/letter-email-preferences.ts':{audience:'self',why:'The person’s own email preferences'},
 'core/mobile-directory.ts':{audience:'self',why:'Mobile employee directory (self-service)'},
 'core/module-agent-readers.ts':{audience:'self',why:'Rewards reader of the signed-in person’s assistant (scopedSession)'},
 'core/notification-email.ts':{audience:'self',why:'Notification email for each recipient'},
 'deploy/identity-email/report-renderer.ts':{audience:'self',why:'Scheduled Employee Master report email; the screen is scopedSession (mixed)'},
 'packs/rewards/tools.ts':{audience:'self',why:'Rewards read on Approvals (P4-2) for managers and admins, as the Approvals Rewards card; rows bounded by the caller’s own step (app.reward_roles) and row security'},
 'scripts/performance/assistant-history-fixture.ts':{audience:'self',why:'Performance fixture mirroring app/assistant/conversation-scope.ts'},
};

/** Callers of the cached mixed-audience frame context (lib/scope.ts companyContextForPage). */
const COMPANY_CONTEXT_CALLERS:Record<string,string>={
 'app/layout.tsx':'Frame: top-bar company context (labels employment companies as own records only)',
 'app/api/notifications/claim-tasks/route.ts':'Notification bell claim tasks of the signed-in person',
 'app/api/leave/calendar/people/route.ts':'Leave Calendar employee search (ff39792c): the same companies as the page it searches for, so that both leave out the same people',
 'app/leave/calendar/page.tsx':'Leave Calendar (ff39792c): which companies the header offers and which are not chosen, to leave those people out; HR admission and row security decide the rest',
 'app/lifecycle/onboarding/v31-actions.ts':'Onboarding task documents (mixed audience)',
 'app/shell-approval-facts-read.ts':'Frame approval facts of the signed-in person',
 'lib/scope.ts':'scopedSession and the admin context derived from it',
 'app/control-tower/teams/own-teams-scope.ts':'AI Centre saved asks (P4-4): the floating chat\'s company (the first of the frame context by id, as app/assistant/conversation-scope.ts), where Run asks',
};
/** Callers of the admin company context (role-covered companies only). */
const ADMIN_COMPANY_CONTEXT_CALLERS:Record<string,string>={
 'lib/scope.ts':'scopedAdmin',
 'app/payroll/configuration/epf/page.tsx':'EPF rounding method card',
 'app/admin/security-center/errors/page.tsx':'Search Error ID company filter choices (a8305c22; group administrators; records are read by the 9150 definers)',
 'app/attendance/individual/[date]/page.tsx':'Payroll results of a day (77cc26d7): read only for an HR administrator, for the companies the role was given for; the rest of the screen stays mixed (scopedSession)',
 'app/attendance/payroll-results/not-sent.ts':'Overtime-not-sent warning of Payroll (77cc26d7): which companies get a link to Attendance Payroll Results',
 'app/admin/leave-config/leave-management/export/route.ts':'Leave Management: the file of leave balances (0c66303a; isAdmin)',
 'app/leave/application-status/export/route.ts':'Application History: the file of leave records (0c66303a; isAdmin)',
 'app/leave/employee-records/export/route.ts':'The earlier address of the file of leave records (0c66303a; isAdmin)',
 'app/control-tower/teams/own-teams-scope.ts':'AI Centre own teams (P4-3): whether a company AIHR_OWN_TEAMS_COMPANIES lists is in the administrator\'s context; Teams page and its actions',
};
/** The payroll screens that use the payroll-admin set and never allowedCompanies. */
const PAYROLL_ADMIN_SET_USERS=[
 'app/payroll/process/page.tsx','app/payroll/process/actions.ts','app/payroll/process/registration-warning-action.ts','app/payroll/process/overtime-not-sent-action.ts','core/payroll-run-group.ts',
];

const files=rc.sourceFiles(root,DIRS);
/** Code only: comments and string contents masked, so prose and messages never count as a call. */
const code=new Map(files.map(file=>[file,rc.mask(rc.read(root,file),{strings:true})]));
const callersOf=(name:string)=>files.filter(file=>new RegExp(`(?<![\\w$])${name}\\s*\\(`).test(code.get(file)!));

describe('board 3a58ec92: admin company scope inventory',()=>{
 it('classifies every allowedCompanies caller, and every admin caller keeps only role-covered companies',()=>{
  expect(files.length).toBeGreaterThan(1000);
  const found=callersOf(ALLOWED_COMPANIES).filter(file=>file!=='core/read.ts');
  expect(found.length).toBeGreaterThan(20);
  const unclassified=found.filter(file=>!(file in ALLOWED_COMPANIES_CALLERS));
  expect(unclassified,'Classify each new allowedCompanies caller in ALLOWED_COMPANIES_CALLERS (admin or self, with the reason)').toEqual([]);
  const stale=Object.keys(ALLOWED_COMPANIES_CALLERS).filter(file=>!found.includes(file));
  expect(stale,'Remove entries for files that no longer call allowedCompanies').toEqual([]);
  const admin=found.filter(file=>ALLOWED_COMPANIES_CALLERS[file].audience==='admin');
  const self=found.filter(file=>ALLOWED_COMPANIES_CALLERS[file].audience==='self');
  const unfiltered=admin.filter(file=>!/(?<![\w$])isRoleCovered(?![\w$])/.test(code.get(file)!));
  expect(unfiltered,'An admin caller must keep only role-covered companies (core/admin-company-scope.ts isRoleCovered)').toEqual([]);
  expect(admin.length).toBe(23);
  expect(self.length).toBe(11);
  console.log('ADMIN_COMPANY_SCOPE '+JSON.stringify({allowedCompaniesCallers:found.length,admin:admin.length,self:self.length}));
 });

 it('pins the payroll screens to the payroll-admin set, not allowedCompanies',()=>{
  for(const file of PAYROLL_ADMIN_SET_USERS){
   const text=code.get(file);
   expect(text,file).toBeTruthy();
   expect(callersOf(ALLOWED_COMPANIES).includes(file),`${file} must not call allowedCompanies`).toBe(false);
   expect(/(?<![\w$])(?:payrollAdminCompanies|payrollScreenCompanies|assertPayrollCompanies)\s*\(/.test(text!),`${file} must read the payroll-admin set`).toBe(true);
  }
  // The register refuses a run visible only through one's own payslip (core/payroll.ts payrollRunRegisterPage answers
  // payrollAdmin in its own statement), and Transaction View refuses a company outside the admin scope.
  expect(code.get('app/payroll/[batchId]/page.tsx')).toMatch(/if \(!data\.payrollAdmin\) \{\s*await recordPayrollAccessRefused\(/);
  expect(code.get('app/payroll/transaction-view/page.tsx')).toMatch(/if \(companyRefused\) await recordPayrollAccessRefused\(s, \{ surface: /);
 });

 it('classifies every caller of the frame and admin company contexts',()=>{
  const mixed=callersOf('companyContextForPage');
  expect(mixed.filter(file=>!(file in COMPANY_CONTEXT_CALLERS)),'Classify the new companyContextForPage caller (mixed audience), or use adminCompanyContextForPage on an admin screen').toEqual([]);
  expect(Object.keys(COMPANY_CONTEXT_CALLERS).filter(file=>!mixed.includes(file))).toEqual([]);
  const admin=callersOf('adminCompanyContextForPage');
  expect(admin.filter(file=>!(file in ADMIN_COMPANY_CONTEXT_CALLERS))).toEqual([]);
  expect(Object.keys(ADMIN_COMPANY_CONTEXT_CALLERS).filter(file=>!admin.includes(file))).toEqual([]);
 });

 it('gives every scopedAdmin page the role-covered company context',()=>{
  const scope=code.get('lib/scope.ts')!;
  const body=scope.slice(scope.indexOf('export async function scopedAdmin'));
  expect(body.slice(0,body.indexOf('\n}'))).toMatch(/await requireAdmin\(\);[\s\S]*await adminCompanyContextForPage\(s\)/);
  const context=scope.slice(scope.indexOf('export const adminCompanyContextForPage'));
  expect(context.slice(0,context.indexOf('\n});'))).toMatch(/\.allowed\.filter\(isRoleCovered\)/);
  // Admin by construction: requireAdmin, then only role-covered companies. One owner, no local copies.
  const users=callersOf('scopedAdmin').filter(file=>file!=='lib/scope.ts');
  expect(users.length).toBeGreaterThan(150);
  const defined=files.filter(file=>/(?:function|const|let)\s+scopedAdmin(?![\w$])/.test(code.get(file)!));
  expect(defined).toEqual(['lib/scope.ts']);
  const imported=users.filter(file=>!/import\s*\{[^}]*(?<![\w$])scopedAdmin(?![\w$])[^}]*\}\s*from\s*['"](?:@\/lib\/scope|(?:\.\.?\/)+lib\/scope)['"]/.test(rc.read(root,file)));
  expect(imported,'scopedAdmin must come from lib/scope').toEqual([]);
  console.log('ADMIN_COMPANY_SCOPE '+JSON.stringify({scopedAdminFiles:users.length}));
 });

 it('treats an employment-only company as not role-covered',()=>{
  expect(isRoleCovered({id:'a',access:'role'})).toBe(true);
  expect(isRoleCovered({id:'b',access:'employment'})).toBe(false);
  // The pre-label shape, in which a role always covered the company.
  const unlabelled:{id:string;access?:string}={id:'c'};
  expect(isRoleCovered(unlabelled)).toBe(true);
  const rows=[{id:'a',access:'role'},{id:'b',access:'employment'},{id:'c',access:'role'}];
  expect(rows.filter(isRoleCovered).map(row=>row.id)).toEqual(['a','c']);
 });
});
