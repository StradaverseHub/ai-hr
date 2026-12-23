/** Board 24f1f0c9 (Stage 1) — which Overtime Pattern, and therefore which Step 3 Calculation Rules, a version-2 group
 * policy uses for one attendance day. Pure and DB-free: the canonical Attendance reader supplies the dated assignment
 * candidates (the same rows resolveOvertimePattern already reads), each with its version's Day Types Included and saved
 * calculationRules, plus the recorded facts of the day (facts.scheduleGroupId is the attendance day's resolved schedule
 * rule: the employee's group, else the shift's rule, else Standard; unknown when no schedule was recorded).
 *
 * Today's version-1 Schedule Group setting names one pattern per day class. The version-2 equivalent is found through
 * assignment targets (a Schedule Group condition; the plain Eligibility criterion is held until Stage 2, see ADR-0134)
 * and Day Types Included: candidates whose pattern does not include the
 * day's type are set aside first, then the shared resolver applies its rank and priority rules unchanged (named
 * employees outrank groups; higher priority wins; an equal winner or an unknown that could win refuses).
 *
 * HR question 1 (proposed answer, built): a block that crosses midnight uses the rules of the pattern resolved for the
 * day the block starts; callers pass the source day's class. Nothing here calculates minutes or money. */
import {resolveOvertimePattern} from '../../lib/overtime-pattern-evaluate';
import type {OvertimeCandidate,OvertimeFacts,OvertimeIssue,OvertimePattern} from '../../lib/overtime-pattern-model';
import {overtimeDayTypes} from '../../lib/overtime-pattern-guided';
import {parseOvertimePatternCalculationRules,type OvertimePatternCalculationRules} from '../../lib/overtime-pattern-calculation-rules';
import type {AttendancePolicyDayClass} from '../../lib/attendance-group-policy';
import type {PolicyPatternRules} from './policy-duration';

/** The pattern Day Types Included value for a policy day class (same mapping as packs/attendance/overtime-toil.ts). */
export const ATTENDANCE_POLICY_PATTERN_DAY_TYPE:Record<AttendancePolicyDayClass,'workday'|'off_day'|'rest_day'|'holiday'>={
 normal:'workday',off:'off_day',rest:'rest_day',publicHoliday:'holiday',replacementHoliday:'holiday'};

export type PolicyPatternCandidate=OvertimeCandidate&{definition:Pick<OvertimePattern,'eligibility'|'calculationRules'>};
export type PolicyPatternResolution=
 |{status:'selected';assignmentId:string;patternVersionId:string;rules:OvertimePatternCalculationRules;patternRules:PolicyPatternRules}
 |{status:'none'}
 |{status:'refused';reason:'dayTypesUnknown'|'calculationRulesMissing'|'assignment';issues:OvertimeIssue[]};

export function resolveAttendancePolicyPattern(p:{candidates:readonly PolicyPatternCandidate[];facts:OvertimeFacts;date:string;dayClass:AttendancePolicyDayClass}):PolicyPatternResolution{
 const dayType=ATTENDANCE_POLICY_PATTERN_DAY_TYPE[p.dayClass];
 if(!dayType)return {status:'refused',reason:'dayTypesUnknown',issues:[{code:'invalid',path:'dayClass',severity:'error',detail:'Unsupported day classification.'}]};
 const included:OvertimeCandidate[]=[],unreadable=new Set<string>();
 for(const {definition,...candidate} of p.candidates){
  const e=definition.eligibility,types=overtimeDayTypes(e);
  if(e.type==='constant'&&!e.value)continue;
  const everyDay=e.type==='constant'&&e.value||e.type==='group'&&e.logic==='and'&&e.children.length===0;
  // An advanced eligibility whose day types cannot be read could include this day: it stays a candidate, so it still
  // refuses below when it wins or ties, but one for other employees (or a lower priority) does not stop this employee.
  if(types===null&&!everyDay)unreadable.add(candidate.assignmentId);
  if(types===null||types.includes(dayType))included.push(candidate);
 }
 const resolved=resolveOvertimePattern(included,p.facts,p.date);
 if(resolved.status==='none')return {status:'none'};
 if(resolved.status==='refused')return {status:'refused',reason:'assignment',issues:resolved.issues};
 if(unreadable.has(resolved.assignmentId))
  return {status:'refused',reason:'dayTypesUnknown',issues:[{code:'unknown',path:'eligibility',severity:'error',detail:'The selected pattern\'s day types cannot be read.'}]};
 const chosen=p.candidates.find(row=>row.assignmentId===resolved.assignmentId&&row.patternVersionId===resolved.patternVersionId);
 if(!chosen?.definition.calculationRules)return {status:'refused',reason:'calculationRulesMissing',issues:[{code:'invalid',path:'calculationRules',severity:'error',detail:'The selected Overtime Pattern has no Calculation Rules.'}]};
 const rules=parseOvertimePatternCalculationRules(chosen.definition.calculationRules);
 return {status:'selected',assignmentId:resolved.assignmentId,patternVersionId:resolved.patternVersionId,rules,
  patternRules:{rules,patternVersionIds:{[p.dayClass]:resolved.patternVersionId}}};
}
