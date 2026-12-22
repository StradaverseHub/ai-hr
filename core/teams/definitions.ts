/** AI-native rebuild, phase 1 slice P1-4 — the teams, as data (docs/adr/2026-12-14-ai-native-rebuild.md).
 *
 * A team owns a job. It has agents, and its work is loops: rows of stages, each done with the tools it names
 * (core/tool-contract), by one agent or by a person. This file says what a team is; it grants nothing. A tool still runs
 * only as the person it acts for, and a change only through the checkpoint.
 *
 * Plain values and no imports, so a screen and a test can both read it. test/payroll-team.test.ts proves that every tool
 * named here is a registered contract, that the Auditor only reads, and that the pay decisions are a person's. */
export type TeamAgentKey='preparer'|'auditor';
export type PayrollLoopKey='preSalary'|'salary'|'audit';
export type PayrollStageKey='collect'|'routine'|'chase'|'readiness'|'handOver'|'calculate'|'explain'|'hold'|'approval'|'files'|'close'|'compare'|'match'|'report';
export type TeamStage=Readonly<{key:PayrollStageKey;
 /** `engine`: the payroll engine calculates. `person`: only a person may do it, and no agent is ever offered it. */
 by:'agent'|'engine'|'person';tools:readonly string[]}>;
export type TeamLoop=Readonly<{key:PayrollLoopKey;agent:TeamAgentKey;stages:readonly TeamStage[]}>;
export type TeamDefinition=Readonly<{id:'payroll';agents:readonly Readonly<{key:TeamAgentKey;readOnly:boolean}>[];loops:readonly TeamLoop[]}>;

/** P1-6: what a person may set for a team (./settings.ts, migration 10270). "Do and tell me" is not here: agents may not make
 * changes on their own yet. */
export const TEAM_DIALS=Object.freeze(['off','suggest','ask_first'] as const);
export type TeamDial=(typeof TEAM_DIALS)[number];
/** What a member does for the team. It names a duty and grants nothing. */
export const TEAM_DUTIES=Object.freeze(['approves','exceptions'] as const);
export type TeamDuty=(typeof TEAM_DUTIES)[number];
export const MAX_TEAM_MEMBERS=20;

export const PAYROLL_TEAM:TeamDefinition=Object.freeze({
 id:'payroll' as const,
 agents:Object.freeze([{key:'preparer' as const,readOnly:false},{key:'auditor' as const,readOnly:true}]),
 loops:Object.freeze([
  {key:'preSalary' as const,agent:'preparer' as const,stages:Object.freeze<TeamStage[]>([
   {key:'collect',by:'agent',tools:['attendance.month_summary','payroll.unpaid_transactions']},
   {key:'routine',by:'agent',tools:['attendance.applications']},
   {key:'chase',by:'agent',tools:['attendance.applications']},
   {key:'readiness',by:'agent',tools:['payroll.readiness']},
   {key:'handOver',by:'agent',tools:['payroll.start_run']}])},
  {key:'salary' as const,agent:'preparer' as const,stages:Object.freeze<TeamStage[]>([
   {key:'calculate',by:'engine',tools:['payroll.draft_checks','payroll.runs']},
   {key:'explain',by:'agent',tools:['payroll.skipped_employees']},
   {key:'hold',by:'agent',tools:['payroll.run_gaps','payroll.tax_holds']},
   {key:'approval',by:'person',tools:[]},
   {key:'files',by:'person',tools:[]},
   {key:'close',by:'person',tools:[]}])},
  {key:'audit' as const,agent:'auditor' as const,stages:Object.freeze<TeamStage[]>([
   {key:'compare',by:'agent',tools:['payroll.runs']},
   {key:'match',by:'agent',tools:['payroll.runs']},
   {key:'report',by:'agent',tools:[]}])},
 ]),
});

/** P2-3: the Employee service team, first part. What it is, as data, beside the Payroll team: two agents and two loops.
 * Its loops are not running yet, so the Teams page shows its stages with no state, and it has no settings: TEAM_KEYS
 * (below) lists only the teams whose autonomy, members and standard times can be stored. Deciding someone's request is a
 * person's, with no tool, as approving a payroll is. */
export type ServiceAgentKey='helpdesk'|'clerk';
export type ServiceLoopKey='questions'|'requests';
export type ServiceStageKey='answer'|'referToHr'|'gatherRequests'|'checkRecords'|'decideRequest'|'recordDetails';
export type ServiceTeamDefinition=Readonly<{id:'employee_service';agents:readonly Readonly<{key:ServiceAgentKey;readOnly:boolean}>[];
 loops:readonly Readonly<{key:ServiceLoopKey;agent:ServiceAgentKey;stages:readonly Readonly<{key:ServiceStageKey;by:'agent'|'person';tools:readonly string[]}>[]}>[]}>;
export const EMPLOYEE_SERVICE_TEAM:ServiceTeamDefinition=Object.freeze({
 id:'employee_service' as const,
 agents:Object.freeze([{key:'helpdesk' as const,readOnly:true},{key:'clerk' as const,readOnly:false}]),
 loops:Object.freeze([
  {key:'questions' as const,agent:'helpdesk' as const,stages:Object.freeze([
   {key:'answer' as const,by:'agent' as const,tools:['employees.own_profile_gaps','employees.own_profile_requests','leave.balance','claims.own_statuses','payroll.own_next_payday']},
   {key:'referToHr' as const,by:'person' as const,tools:[]}])},
  {key:'requests' as const,agent:'clerk' as const,stages:Object.freeze([
   {key:'gatherRequests' as const,by:'agent' as const,tools:['employees.profile_requests_to_decide','leave.requests_to_decide','claims.requests_to_decide']},
   {key:'checkRecords' as const,by:'agent' as const,tools:['employees.documents']},
   {key:'decideRequest' as const,by:'person' as const,tools:[]},
   {key:'recordDetails' as const,by:'agent' as const,tools:['employees.update_document_details']}])},
 ]),
});
/** P2-4: the Compliance team, first part. One agent, the Watcher, only reads: it finds one company's deadlines (probations
 * ending with no decision, passports expiring) and checks the records kept for them. Following up and recording the outcome
 * (a probation's decision on its review, a renewed passport's details) are a person's, with no tool. Its loop is not
 * running yet, and it has no settings, like the Employee service team. */
export type ComplianceAgentKey='watcher';
export type ComplianceLoopKey='deadlines';
export type ComplianceStageKey='findDeadlines'|'checkDocuments'|'followUp'|'recordOutcome';
export type ComplianceTeamDefinition=Readonly<{id:'compliance';agents:readonly Readonly<{key:ComplianceAgentKey;readOnly:boolean}>[];
 loops:readonly Readonly<{key:ComplianceLoopKey;agent:ComplianceAgentKey;stages:readonly Readonly<{key:ComplianceStageKey;by:'agent'|'person';tools:readonly string[]}>[]}>[]}>;
export const COMPLIANCE_TEAM:ComplianceTeamDefinition=Object.freeze({
 id:'compliance' as const,
 agents:Object.freeze([{key:'watcher' as const,readOnly:true}]),
 loops:Object.freeze([
  {key:'deadlines' as const,agent:'watcher' as const,stages:Object.freeze([
   {key:'findDeadlines' as const,by:'agent' as const,tools:['employees.compliance_deadlines']},
   {key:'checkDocuments' as const,by:'agent' as const,tools:['employees.documents']},
   {key:'followUp' as const,by:'person' as const,tools:[]},
   {key:'recordOutcome' as const,by:'person' as const,tools:[]}])},
 ]),
});
/** P3-3: the Joiners and leavers team, first part. One agent, the Coordinator, only reads: from the live On/Off Boarding
 * work (lifecycle.my_work) it gathers the tasks and item returns on joiners' and leavers' cases that wait on the person it
 * works for, and it checks the documents kept on a joiner's record. Doing the tasks, approving a case, confirming the last
 * day, settling final pay and removing access are a person's, with no tool. Its loops are not running yet, and it has no
 * settings, like the Employee service and Compliance teams.
 * P3-6: each loop now starts with HR's view, the open cases on the New Joiners and Leavers registers
 * (lifecycle.open_cases, P3-5), which the catalogue offers only to On/Off Boarding's own staff. The Coordinator still
 * only reads. */
export type JoinersLeaversAgentKey='coordinator';
export type JoinersLeaversLoopKey='onboarding'|'offboarding';
export type JoinersLeaversStageKey='reviewOpenJoiners'|'gatherJoinerWork'|'checkJoinerDocuments'|'doJoinerTasks'|'approveJoinerCase'
 |'reviewOpenLeavers'|'gatherLeaverWork'|'confirmLastDay'|'trackReturns'|'removeAccess'|'settleFinalPay'|'approveLeaverCase';
export type JoinersLeaversTeamDefinition=Readonly<{id:'joiners_leavers';agents:readonly Readonly<{key:JoinersLeaversAgentKey;readOnly:boolean}>[];
 loops:readonly Readonly<{key:JoinersLeaversLoopKey;agent:JoinersLeaversAgentKey;stages:readonly Readonly<{key:JoinersLeaversStageKey;by:'agent'|'person';tools:readonly string[]}>[]}>[]}>;
export const JOINERS_LEAVERS_TEAM:JoinersLeaversTeamDefinition=Object.freeze({
 id:'joiners_leavers' as const,
 agents:Object.freeze([{key:'coordinator' as const,readOnly:true}]),
 loops:Object.freeze([
  {key:'onboarding' as const,agent:'coordinator' as const,stages:Object.freeze([
   {key:'reviewOpenJoiners' as const,by:'agent' as const,tools:['lifecycle.open_cases']},
   {key:'gatherJoinerWork' as const,by:'agent' as const,tools:['lifecycle.my_work']},
   {key:'checkJoinerDocuments' as const,by:'agent' as const,tools:['employees.documents']},
   {key:'doJoinerTasks' as const,by:'person' as const,tools:[]},
   {key:'approveJoinerCase' as const,by:'person' as const,tools:[]}])},
  {key:'offboarding' as const,agent:'coordinator' as const,stages:Object.freeze([
   {key:'reviewOpenLeavers' as const,by:'agent' as const,tools:['lifecycle.open_cases']},
   {key:'gatherLeaverWork' as const,by:'agent' as const,tools:['lifecycle.my_work']},
   {key:'confirmLastDay' as const,by:'person' as const,tools:[]},
   {key:'trackReturns' as const,by:'agent' as const,tools:['lifecycle.my_work']},
   {key:'removeAccess' as const,by:'person' as const,tools:[]},
   {key:'settleFinalPay' as const,by:'person' as const,tools:[]},
   {key:'approveLeaverCase' as const,by:'person' as const,tools:[]}])},
 ]),
});
/** Every team the Teams page shows, in its order. */
export const TEAMS=Object.freeze([PAYROLL_TEAM,EMPLOYEE_SERVICE_TEAM,COMPLIANCE_TEAM,JOINERS_LEAVERS_TEAM] as const);

/** The teams whose settings can be stored. A later team joins here and needs no new table. */
export const TEAM_KEYS=Object.freeze([PAYROLL_TEAM.id] as const);
export type TeamKey=(typeof TEAM_KEYS)[number];
export const isTeamKey=(value:unknown):value is TeamKey=>TEAM_KEYS.some(key=>key===value);
