/** AI-native rebuild, slice S7 — the shared shapes between the runner, the planners and the services
 * (docs/adr/2026-12-14-ai-native-rebuild.md, S7 addendum, sections 1 to 3 and 14). Types and constants only: no
 * import, so any planner and the provider-data policy can share them without widening what they load. */

/** A per-unit opaque handle: `H<n>-<tag>`, n from 1 to 64, tag four Crockford base32 characters of
 * sha256(runId + ':' + stepsDone) with stepsDone as the unit's claim returned it. Never a uuid, never a placeholder. */
export const HANDLE_PATTERN=/^H([1-9][0-9]?)-([0-9A-HJKMNP-TV-Z]{4})$/;
export const HANDLE_MAX_PER_UNIT=64;
export const HANDLE_KINDS=Object.freeze(['employment','leave_type','leave_request'] as const);
export type HandleKind=(typeof HANDLE_KINDS)[number];

/** A uuid with or without dashes: never in a planner's input, decision or model request. */
export const RAW_ID_PATTERN=/[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}/i;

export const GOAL_INTENTS=Object.freeze(['apply','cancel'] as const);
export type GoalIntent=(typeof GOAL_INTENTS)[number];
export const DURATION_TYPES=Object.freeze(['full_day','half_day_am','half_day_pm'] as const);
export type GoalDurationType=(typeof DURATION_TYPES)[number];
/** b19e17cd: a full-day application's half day on its first date (the afternoon off), its last (the morning off) or both. */
export const HALF_DAY_EDGES=Object.freeze(['first','last','both'] as const);
export type GoalHalfDayEdge=(typeof HALF_DAY_EDGES)[number];
export const PLANNER_KINDS=Object.freeze(['procedure','model'] as const);
export type PlannerKind=(typeof PLANNER_KINDS)[number];

/** The goal as stored (app.ai_agent_run_goal.goal): real record ids, server side only. */
export type StoredGoal=Readonly<{intent:GoalIntent;employmentId:string;leaveTypeId?:string;leaveRequestId?:string;
 startDate?:string;endDate?:string;durationType?:GoalDurationType;halfDayEdge?:GoalHalfDayEdge}>;

/** The goal as a planner reads it (PlannerInput.goal): handles in place of record ids. */
export type PlannerGoalView=Readonly<{intent:GoalIntent;employment:string;leaveType?:string;leaveRequest?:string;
 startDate?:string;endDate?:string;durationType?:GoalDurationType;halfDayEdge?:GoalHalfDayEdge}>;

/** What a planner may throw. The runner maps each to how the run ends (S7 addendum section 3):
 * PlannerRefused -> the run refused with its code; PlannerUnavailable -> failed `planner_unavailable`;
 * PlannerInvalid -> the step refused `invalid_plan` (two in a row end the run). */
export class PlannerRefused extends Error{
 constructor(readonly code:'planner_unreviewed'|'ai_stopped'|'spend_limit'){super('The planner was refused: '+code);this.name='PlannerRefused';}
}
export class PlannerUnavailable extends Error{
 constructor(){super('The planner is unavailable.');this.name='PlannerUnavailable';}
}
export class PlannerInvalid extends Error{
 constructor(){super('The planner gave no valid step.');this.name='PlannerInvalid';}
}
