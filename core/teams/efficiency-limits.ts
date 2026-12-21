/** AI-native rebuild P1-7 — the team efficiency page's kinds of work and the longest standard time, as plain values.
 *
 * Kept apart from ./efficiency.ts, which reads and writes through the database client, so that the page's browser
 * component (app/control-tower/teams/efficiency/standard-time.tsx) can share them without pulling the database client
 * into the browser bundle. No imports. */

/** Who does a kind of work: agents, people, or both. `person_only` work is never offered to an agent. */
export type WorkShape='agent'|'person'|'both'|'person_only';
export const PAYROLL_WORK=Object.freeze([
 {kind:'pre_salary_checks',shape:'agent'},
 {kind:'pre_salary_follow_up',shape:'person'},
 {kind:'clock_out_fixes',shape:'both'},
 {kind:'draft_runs',shape:'agent'},
 {kind:'salary_checks',shape:'agent'},
 {kind:'salary_follow_up',shape:'person'},
 {kind:'payroll_close',shape:'person_only'},
 {kind:'audit_checks',shape:'agent'},
] as const satisfies readonly {kind:string;shape:WorkShape}[]);
export type WorkKind=(typeof PAYROLL_WORK)[number]['kind'];
export const isWorkKind=(value:unknown):value is WorkKind=>PAYROLL_WORK.some(work=>work.kind===value);
/** The longest standard time a person may set, in minutes. */
export const MAX_STANDARD_MINUTES=480;
