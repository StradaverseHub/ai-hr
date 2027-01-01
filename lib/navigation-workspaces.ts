/** Navigation placement only. Callers supply already-authorized destinations; this file grants nothing. */
export type NavigationWorkspace = 'ops' | 'strata';
export type NavigationSection = 'mine' | 'team' | 'hr' | 'ai' | 'config';
export type NavigationModule = 'people' | 'eLetter' | 'onboarding' | 'leave' | 'attendance' | 'claims' | 'payroll' | 'employeeLifecycle'
  | 'performance' | 'performanceAdmin' | 'rewards' | 'workforceInsights' | 'recruitment';
export type NavigationPlacement = {area:'shared' | 'system'} | {area:NavigationWorkspace;module:NavigationModule;section:NavigationSection};
export const NAVIGATION_MODULES: readonly {id:NavigationModule;workspace:NavigationWorkspace;labelKey:string}[] = [
  // Issue 17 (owner: "Merge both entirely", 3 November 2026): the Control Tower module left Ops. Its pages are
  // AI Centre › Operations and Administration, placed with the shared AI Centre row below.
  {id:'people',workspace:'ops',labelKey:'modulePeople'},
  // 7baeb78e — Letters is its own module, beside People. Same pages and addresses; placement only.
  {id:'eLetter',workspace:'ops',labelKey:'moduleELetter'},
  {id:'onboarding',workspace:'ops',labelKey:'moduleOnboarding'},
  {id:'leave',workspace:'ops',labelKey:'moduleLeave'},
  {id:'attendance',workspace:'ops',labelKey:'moduleAttendance'},
  {id:'claims',workspace:'ops',labelKey:'claims'},
  {id:'payroll',workspace:'ops',labelKey:'payroll'},
  // Board 4c00b112 (owner, 7 December 2026): Probation Confirmation and Contract Management are two submenus of one
  // Employee Lifecycle module (navigationSubmenu below). Same pages, addresses and visibility facts; placement only.
  {id:'employeeLifecycle',workspace:'ops',labelKey:'moduleEmployeeLifecycle'},
  // ADR-0080 D10 — Recruitment sits with People operations: it hands a hire to Onboarding. One entry.
  {id:'recruitment',workspace:'ops',labelKey:'recruitment'},
  // Board 4c00b112 amends ADR 2026-11-15-probation-shared-automation decision 1 for placement only: the HR Automation
  // module row is gone. Its pages are On/Off Boarding › Configuration › HR Automation (isHrAutomationHref below).
  // D-P1-32 PT-X5 (APR-025 D4): Performance & Talent and Performance admin, one entry each. The former Talent and
  // Development modules held the journey's ?module= entry points, which retired into the area's tabs.
  {id:'performance',workspace:'strata',labelKey:'performanceTalent'},
  {id:'performanceAdmin',workspace:'strata',labelKey:'performanceAdmin'},
  {id:'rewards',workspace:'strata',labelKey:'rewards'},
  {id:'workforceInsights',workspace:'strata',labelKey:'workforceInsights'},
];
// 'ai' (28 Oct 2026, owner): AI management's own pages. Since issue 17 they are AI Centre › Administration (shared).
export const NAVIGATION_SECTIONS: readonly NavigationSection[] = ['mine','team','hr','ai','config'];
const modulePlacement = (module:NavigationModule,section:NavigationSection):NavigationPlacement => ({
  area:NAVIGATION_MODULES.find(item=>item.id===module)!.workspace,module,section,
});
// AI v2 W11: a person's own private cases sit with My workspace; a handler's queue is personal to them too.
const shared = new Set(['/','/me','/org','/tasks','/approvals','/system-testing','/assistant','/policies','/knowledge-base','/feedback','/me/cases','/cases',
  // Board 773bab8f: Support Tickets (My Tickets, Submit a Ticket, the HR administrators' Support Desk).
  '/support/tickets','/support/tickets/new','/support/desk']);
const system = new Set(['/admin/holidays','/admin/system-settings/approval-delegation',
  '/admin/settings/entra','/admin/settings/email','/admin/settings/email-templates','/admin/settings/api-builder','/admin/settings/login','/admin/settings/notifications','/admin/scheduled-actions','/admin/privacy','/admin/audit',
  '/admin/ai','/admin/security-center/password-policy','/admin/security-center/roles','/admin/security-center/errors','/admin/security-center','/admin/users/access','/admin/users/function-access','/admin/users/create','/admin/users/invite','/admin/users','/admin/system-explorer','/admin/system-testing','/mobile-preview','/admin/settings/dashboard','/admin/settings/organisation-names']);
// 82748f92: '/admin/settings/people' is the People › Settings card page; its sections keep their placement.
const peopleConfig = new Set(['/admin/settings/people','/admin/settings/system-labels','/admin/organization','/admin/settings/employee-id','/admin/settings/work-email','/admin/settings/hiring-defaults',
  '/admin/settings/movement','/admin/settings/profile-requests','/admin/settings/people-general']);
// 67ecc50f: '/admin/leave-config/data-import' left leaveHr; it is a Leave > Settings card, placed under Configuration.
const leaveHr = new Set(['/admin/leave-config/adjustments',
  '/admin/leave-config/generate','/admin/leave-config/earned-accrual','/admin/leave-config/balance-health',
  '/admin/leave-config/leave-credit','/leave/employee-balances',
  // 73772a36 (revision 3): Leave Management is a Leave > HR entry beside Employee Leave Inquiry, not Configuration.
  '/admin/leave-config/leave-management',
  // 40efe4ea: Application History lists every employee's applications, so it sits under Leave > HR, not Mine.
  '/leave/application-status',
  // f733bb69: Request on Behalf and Approve on Behalf act for other people, so they sit under Leave > HR, not Mine
  // (60c7dca0 always meant HR). Placement only: same rows, addresses and permission checks.
  '/leave/on-behalf/request','/leave/on-behalf/approve']);
const PERFORMANCE_CYCLE_PATH = /^\/performance\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(\/|$)/i;
const attendanceMine = new Set(['/attendance/clock','/attendance/my-records','/attendance/my-roster',
  '/attendance/requests','/attendance/plan-ot','/attendance/request-status']);

/**
 * The shared HR Automation builders (ADR 2026-11-15-probation-shared-automation, decision 1): every /automation page and
 * the V9 builder views that moved into them, plus On/Off Boarding settings. Since board 4c00b112 they are placed in
 * On/Off Boarding › Configuration under an HR Automation heading. Presentation only; each page checks access itself.
 */
export function isHrAutomationHref(href:string):boolean {
  const [path,query]=href.split('?');
  return path==='/automation'||path.startsWith('/automation/')
    ||path==='/lifecycle/v9'&&['templates','workflows','groups','settings'].includes(new URLSearchParams(query).get('view')??'');
}
const PROBATION_CONFIG=/^\/lifecycle\/probation\/(settings|forms|routes|workflows|templates|intake|access)(\/|$)/;
const CONTRACT_CONFIG=/^\/lifecycle\/contracts\/(settings|workflows|templates|intake)(\/|$)/;

/** Unknown destinations remain explicit so source/coverage checks can refuse incomplete placement. */
export function navigationPlacement(href:string):NavigationPlacement | undefined {
  const [path,query]=href.split('?'),params=new URLSearchParams(query);
  if(path==='/lifecycle/v9'&&['tasks','records'].includes(params.get('view')??''))return {area:'shared'};
  if(isHrAutomationHref(href))return modulePlacement('onboarding','config');
  if(path==='/me'&&params.get('tab')==='payroll'||path==='/me/tax-relief'||path.startsWith('/me/payslip')||path==='/me/ea'||path==='/me/tp3')return modulePlacement('payroll','mine');
  if(shared.has(path)||path==='/reports'&&!params.has('cat'))return {area:'shared'};
  if(system.has(path))return {area:'system'};
  if(peopleConfig.has(path)||path.startsWith('/admin/settings/system-labels/'))return modulePlacement('people','config');
  if(path==='/personnel')return modulePlacement('people','mine');
  if(path.startsWith('/lifecycle/probation'))return modulePlacement('employeeLifecycle',PROBATION_CONFIG.test(path)?'config':'hr');
  if(path.startsWith('/lifecycle/contracts'))return modulePlacement('employeeLifecycle',CONTRACT_CONFIG.test(path)?'config':'hr');
  if(path.startsWith('/me/letters'))return modulePlacement('eLetter','mine');
  if(path.startsWith('/letters/settings'))return modulePlacement('eLetter','config');
  if(path.startsWith('/letters'))return modulePlacement('eLetter','hr');
  // 3f7f9416: My Team sits under Attendance > Team. Placement only: the row stays declared by the leave pack, so it is
  // not gated on the attendance entitlement, and its canAccessTeam gate and address are unchanged.
  if(path==='/manage/my-team')return modulePlacement('attendance','team');
  if(path.startsWith('/admin/personnel')||path.startsWith('/admin/job-descriptions')||path==='/admin/notice-board')return modulePlacement('people','hr');
  // Owner, 27 December 2026: Record readiness is a People page. It kept its address, so it is placed before the rule below.
  if(path==='/control-tower/readiness')return modulePlacement('people','hr');
  // Issue 17: every other /control-tower page (Operations, and Administration under /control-tower/agents) renders inside
  // AI Centre, so it is placed with the shared AI Centre row, which owns these addresses in the sidebar.
  if(path==='/control-tower'||path.startsWith('/control-tower/'))return {area:'shared'};
  if(path.startsWith('/admin/lifecycle'))return modulePlacement('onboarding','config');
  if(path==='/me/lifecycle')return modulePlacement('onboarding','mine');
  if(path.startsWith('/lifecycle/offboarding/postings'))return modulePlacement('onboarding','hr');
  if(path.startsWith('/lifecycle/v9'))return modulePlacement('onboarding','hr');
  if(path.startsWith('/lifecycle/onboarding')||path.startsWith('/lifecycle/requisitions'))return modulePlacement('onboarding','hr');
  if(path==='/lifecycle')return modulePlacement('onboarding','mine');
  if(path==='/leave/tracker')return modulePlacement('leave','team');
  if(leaveHr.has(path))return modulePlacement('leave','hr');
  if(path.startsWith('/admin/leave-config'))return modulePlacement('leave','config');
  if(path.startsWith('/leave'))return modulePlacement('leave','mine');
  if(attendanceMine.has(path))return modulePlacement('attendance','mine');
  if(path==='/admin/attendance/schedule-assignment')return modulePlacement('attendance','hr');
  if(path.startsWith('/admin/attendance')||path.startsWith('/admin/work-locations')||path==='/admin/card-assignment')return modulePlacement('attendance','config');
  if(path.startsWith('/attendance')||path==='/roster')return modulePlacement('attendance','hr');
  if(path==='/admin/claims/reimbursements')return modulePlacement('claims','hr');
  if(path.startsWith('/admin/claims'))return modulePlacement('claims','config');
  if(path.startsWith('/claims'))return modulePlacement('claims','mine');
  if(path.startsWith('/payroll/setup')||path.startsWith('/admin/pay-components'))return modulePlacement('payroll','config');
  // aa66fa72 — a Master Employee enters transactions for other people, so the page is team work, beside neither My Payslips nor
  // the HR payroll screens. Only Master Employees and people with submissions of their own see it (navigation/shell-resolver.ts).
  if(path==='/payroll/my-transaction-submission'||path.startsWith('/payroll/my-transaction-submission/'))return modulePlacement('payroll','team');
  if(path.startsWith('/payroll'))return modulePlacement('payroll','hr');
  // Performance admin: the cycle list (no cycle yet) and the admin area of one cycle, /performance/<cycle>/….
  if(path==='/performance'||PERFORMANCE_CYCLE_PATH.test(path))return modulePlacement('performanceAdmin','hr');
  if(path.startsWith('/performance'))return modulePlacement('performance','mine');
  // Board f25224d0: Reward Desk v42 shows Activity (today's change log) under Managing rewards.
  if(path==='/admin/rewards/change-log')return modulePlacement('rewards','mine');
  if(path==='/rewards/rules'||path.startsWith('/admin/rewards'))return modulePlacement('rewards','config');
  if(path.startsWith('/rewards'))return modulePlacement('rewards','mine');
  if(path==='/me/referrals'||path.startsWith('/me/referrals/'))return modulePlacement('recruitment','mine');
  if(path==='/recruitment/settings'||path.startsWith('/recruitment/settings/'))return modulePlacement('recruitment','config');
  if(path==='/recruitment'||path.startsWith('/recruitment/'))return modulePlacement('recruitment','hr');
  if(path==='/analytics'||path.startsWith('/reports'))return modulePlacement('workforceInsights','hr');
  return undefined;
}

/**
 * Board 4c00b112 — the named submenu a placed row is shown in, and the caption above it inside that submenu (a caption,
 * not a third level: the rail supports one submenu level). Presentation only, like placement: it never decides who sees
 * a row. Employee Lifecycle › Probation Confirmation | Contract Management, each with its Configuration caption, and
 * On/Off Boarding › Configuration › HR Automation. Every other row keeps the submenu its own declaration names.
 */
export type NavigationSubmenu = {submenuKey:string;submenuHeadingKey?:string};
export function navigationSubmenu(href:string):NavigationSubmenu | undefined {
  const placement=navigationPlacement(href);
  if(!placement||!('module' in placement))return undefined;
  if(placement.module==='employeeLifecycle'){
    const submenuKey=href.startsWith('/lifecycle/probation')?'probationConfirmation':'contractManagement';
    return placement.section==='config'?{submenuKey,submenuHeadingKey:'sectionConfiguration'}:{submenuKey};
  }
  if(placement.module==='onboarding'&&isHrAutomationHref(href))return {submenuKey:'sectionConfiguration',submenuHeadingKey:'moduleHrAutomation'};
  return undefined;
}

export type PlacedNavigation<T> = {destination:T;placement:NavigationPlacement};
export function placeNavigation<T extends {href:string}>(destinations:readonly T[]):{placed:PlacedNavigation<T>[];unplaced:T[]} {
  const placed:PlacedNavigation<T>[]=[],unplaced:T[]=[],seen=new Set<string>();
  for(const destination of destinations){
    if(seen.has(destination.href))continue;
    seen.add(destination.href);
    const placement=navigationPlacement(destination.href);
    if(placement)placed.push({destination,placement});else unplaced.push(destination);
  }
  return {placed,unplaced};
}

/** Longest path and then query specificity owns deep links. Shared /me must not steal My Payslips. */
export function navigationRouteOwner<T extends {href:string;exactHref?:boolean;ownedSubpaths?:string[]}>(
  pathname:string,search:string,destinations:readonly T[],
):PlacedNavigation<T> | undefined {
  const have=new URLSearchParams(search);
  return destinations.flatMap(destination=>{
    const [path,query]=destination.href.split('?'),want=new URLSearchParams(query);
    const pathMatches=path==='/'?pathname==='/':pathname===path||!destination.exactHref&&pathname.startsWith(path+'/');
    const owned=(destination.ownedSubpaths??[]).some(prefix=>pathname===prefix||pathname.startsWith(prefix+'/'));
    if(!owned&&(!pathMatches||[...want].some(([key,value])=>have.get(key)!==value)))return [];
    const placement=navigationPlacement(destination.href);if(!placement)return [];
    const matchedLength=owned?Math.max(...destination.ownedSubpaths!.filter(prefix=>pathname===prefix||pathname.startsWith(prefix+'/')).map(prefix=>prefix.length)):path.length;
    return [{destination,placement,score:matchedLength*1000+[...want].length*10+(owned?0:1)}];
  }).sort((a,b)=>b.score-a.score)[0];
}
