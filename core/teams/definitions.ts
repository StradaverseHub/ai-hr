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

/** The teams that exist. A later team joins here and needs no new table. */
export const TEAM_KEYS=Object.freeze([PAYROLL_TEAM.id] as const);
export type TeamKey=(typeof TEAM_KEYS)[number];
export const isTeamKey=(value:unknown):value is TeamKey=>TEAM_KEYS.some(key=>key===value);
