/** Board 94b2edd0 — the stored shapes of the check HR reads before a company takes its overtime rules from Overtime
 * Patterns (tables of migration 10420). Data only: no minutes or money are worked out here. */
import type {AttendancePolicyDayClass} from './attendance-group-policy';
import type {OvertimePatternCalculationRules} from './overtime-pattern-calculation-rules';

/** One Overtime Pattern a Schedule Group uses today, and whether its own Calculation Rules already say what the group's do.
 * `copy`: another Schedule Group uses the same pattern with different rules, so this group needs its own copy. */
export type OvertimeRulesPlanPattern={patternId:string;versionId:string;name:string;dayClasses:AttendancePolicyDayClass[];
 state:'same'|'different'|'missing';copy:boolean};
export type OvertimeRulesPlanGroup={ruleId:string;name:string;revisionId:string;rules:OvertimePatternCalculationRules;patterns:OvertimeRulesPlanPattern[]};
/** The Schedule Groups of the company whose overtime is calculated automatically, as the check found them. */
export type OvertimeRulesPlan={version:1;groups:OvertimeRulesPlanGroup[]};
/** One attendance day that would not come out the same. `reason` is set when the day could not be worked out again. */
export type OvertimeRulesComparedDay={date:string;paidMinutes:number;proposedMinutes:number|null;amount:'same'|'different'|'unavailable';reason?:string};
