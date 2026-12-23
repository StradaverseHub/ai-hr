/** Board 94b2edd0 — which Overtime Pattern gives a version-2 Schedule Group its calculation rules on one attendance day.
 *
 * The canonical execution context (core/attendance.ts) calls this once per day, after it has resolved the employee's
 * dated company, schedule and calendar. One statement reads every assignment that could apply on the block's dates, with
 * each version's Eligibility day types and saved Calculation Rules; the pure owner (policy-pattern-rules.ts) then applies
 * the shared rank and priority rules. The rules are the ones of the date the work STARTS (HR question 1); a later
 * calendar date of a block that splits at midnight only names the pattern that prices it.
 *
 * Nothing is guessed: a missing company, calendar, pattern, day type list or rule set comes back unavailable, and the
 * day's overtime stays held while its clocks are still recorded. No minutes, money or approval here. */
import {and,asc,eq,gt,isNull,lte,or,sql} from 'drizzle-orm';
import type {SessionContext,Tx} from '../../db/client';
import {assignment} from '../../db/schema';
import type {AttendancePolicyPatternBinding,AttendancePolicyPatternUnavailable} from '../../lib/attendance-group-policy';
import type {PolicyCalendarProof} from '../../lib/attendance-policy-calendar';
import {OVERTIME_LIMITS,OvertimePatternError,type OvertimeAssignmentTarget,type OvertimeFact,type OvertimeFacts,type OvertimePattern} from '../../lib/overtime-pattern-model';
import {overtimeDate,overtimeUuid} from '../../lib/overtime-pattern-schema';
import {ATTENDANCE_POLICY_PATTERN_DAY_TYPE,resolveAttendancePolicyPattern,type PolicyPatternCandidate,type PolicyPatternResolution} from './policy-pattern-rules';
import {readOvertimePersonnelContextTx} from './overtime-patterns';

/** Fields captured with the day's first clock-in. A day without that capture leaves them unknown, exactly as the
 * canonical overtime reader does, so an Eligibility on them refuses instead of using today's profile. */
const CAPTURED_FIELDS=['gradeId','orgDivision','orgBranch','orgRegion','orgLine','orgSection','orgTeam','orgBase','employmentCategory'] as const;
const ASSIGNMENT_FIELDS=['companyId','departmentId','businessUnitId','positionId','employmentType'] as const;

export type AttendancePolicyPatternSubject={
 employmentId:string;date:string;companyId:string;ruleId:string;shiftId:string|null;
 /** The block's calendar, source date first; at most three dates. */
 calendar:readonly PolicyCalendarProof[];
 /** The switch-over check only: read Eligibility and rules as configured on this date instead of each calendar date, so
  * recorded days can be recalculated with patterns that start later. Never set by the calculation. */
 configurationDate?:string;
};
type CandidateRow={on_date:string;id:string;version_id:string;priority:number;valid_from:string;valid_to:string|null;target:OvertimeAssignmentTarget;companies:string[]|null;
 eligibility:OvertimePattern['eligibility'];rules:OvertimePattern['calculationRules']|null};

export async function attendancePolicyPatternBindingTx(tx:Tx,ctx:SessionContext,p:AttendancePolicyPatternSubject):Promise<AttendancePolicyPatternBinding>{
 overtimeUuid(p.employmentId,'employmentId');overtimeUuid(p.companyId,'companyId');overtimeUuid(p.ruleId,'ruleId');overtimeDate(p.date,'attendanceDate');
 if(p.configurationDate)overtimeDate(p.configurationDate,'configurationDate');
 if(p.calendar.length>3)throw Error('Choose at most three policy calendar dates.');
 const unavailable=(detail:AttendancePolicyPatternUnavailable):AttendancePolicyPatternBinding=>({storedVersion:2,state:'unavailable',reason:'patternRulesUnavailable',detail});
 const calendar=p.calendar.filter((row):row is Extract<PolicyCalendarProof,{state:'known'}>=>row.state==='known'&&row.companyId===p.companyId);
 const source=calendar.find(row=>row.date===p.date);
 if(!source)return unavailable('calendarUnavailable');
 const on=(date:string)=>p.configurationDate??date,onDates=[...new Set(calendar.map(row=>on(row.date)))];
 const assigned=await tx.select({id:assignment.id,companyId:assignment.companyId,departmentId:assignment.departmentId,businessUnitId:assignment.businessUnitId,
   positionId:assignment.positionId,employmentType:assignment.employmentType}).from(assignment)
  .where(and(eq(assignment.tenantId,ctx.tenantId),eq(assignment.employmentId,p.employmentId),isNull(assignment.supersededAt),lte(assignment.validFrom,p.date),
   or(isNull(assignment.validTo),gt(assignment.validTo,p.date)))).orderBy(asc(assignment.validFrom),asc(assignment.id)).limit(2);
 if(assigned.length!==1||assigned[0].companyId!==p.companyId)return unavailable('subjectUnavailable');
 const captured=await readOvertimePersonnelContextTx(tx,ctx,{employmentId:p.employmentId,date:p.date});
 const rows=Array.from(await tx.execute<CandidateRow>(sql`select to_char(d.on_date,'YYYY-MM-DD') as on_date,a.id,a.version_id,a.priority,to_char(a.valid_from,'YYYY-MM-DD') as valid_from,
   to_char(a.valid_to,'YYYY-MM-DD') as valid_to,a.target,v.definition->'eligibility' as eligibility,v.definition->'calculationRules' as rules,
   (select array_agg(co.company_id::text order by co.company_id) from overtime_pattern_version_company co where co.version_id=a.version_id) as companies
  from (select value::date as on_date from jsonb_array_elements_text(${JSON.stringify(onDates)}::jsonb)) d
  join overtime_pattern_assignment a on a.tenant_id=${ctx.tenantId}::uuid and a.superseded_at is null and a.valid_from<=d.on_date and (a.valid_to is null or a.valid_to>d.on_date)
  join overtime_pattern_version v on v.id=a.version_id join overtime_pattern pat on pat.id=v.pattern_id and pat.archived_at is null
  where exists(select 1 from overtime_pattern_version_company co where co.version_id=a.version_id and co.company_id=${p.companyId}::uuid)
   and (select st.state from overtime_pattern_version_state st where st.version_id=v.id and st.effective_from<=d.on_date order by st.effective_from desc,st.sequence desc limit 1)='active'
  order by d.on_date,a.id limit ${onDates.length*OVERTIME_LIMITS.candidates+1}`));
 const person=assigned[0],known=<T>(value:T,reference:string):OvertimeFact<T>=>({state:'known',value,provenance:{owner:'personnel',reference,asOf:p.date,basis:'effectiveDated'}});
 const schedule=<T>(value:T,field:string):OvertimeFact<T>=>({state:'known',value,provenance:{owner:'attendance',reference:p.employmentId+':'+field,asOf:p.date,basis:'recorded'}});
 const facts:OvertimeFacts={};
 for(const field of CAPTURED_FIELDS)facts[field]=captured?.facts[field]??{state:'unknown',reason:'recordedPersonnelContextUnavailable'};
 for(const field of ASSIGNMENT_FIELDS)facts[field]=known(person[field],person.id+':'+field);
 facts.employmentId=known(p.employmentId,person.id+':employmentId');
 facts.shiftId=schedule(p.shiftId,'shiftId');facts.scheduleGroupId=schedule(p.ruleId,'scheduleGroupId');
 const resolve=(row:typeof calendar[number]):PolicyPatternResolution|'limit'=>{
  const applicable=rows.filter(item=>item.on_date===on(row.date));
  if(applicable.length>OVERTIME_LIMITS.candidates)return 'limit';
  const candidates:PolicyPatternCandidate[]=applicable.map(item=>({assignmentId:item.id,patternVersionId:item.version_id,priority:Number(item.priority),from:item.valid_from,to:item.valid_to,
   companyIds:item.companies??[],target:item.target,definition:{eligibility:item.eligibility,...(item.rules?{calculationRules:item.rules}:{})}}));
  try{return resolveAttendancePolicyPattern({candidates,facts:{...facts,dayType:schedule(ATTENDANCE_POLICY_PATTERN_DAY_TYPE[row.dayClass],'dayType')},date:on(row.date),dayClass:row.dayClass});}
  // A stored definition that no longer parses refuses this day's overtime; it never reaches the caller as a fault.
  catch(error){if(error instanceof OvertimePatternError)return {status:'refused',reason:'calculationRulesMissing',issues:[error.issue]};throw error;}
 };
 const chosen=resolve(source);
 if(chosen==='limit')return unavailable('limit');
 if(chosen.status==='none')return unavailable('none');
 if(chosen.status==='refused')return unavailable(chosen.reason);
 const dates:Extract<AttendancePolicyPatternBinding,{state:'known'}>['dates']=[];
 // Without a midnight split the whole block keeps its start date, so only that date is priced.
 for(const row of chosen.rules.splitAtMidnight?calendar:[source]){
  const found=row===source?chosen:resolve(row);
  // An unresolved later date is left out: the formula reader then has no binding for it and any overtime there refuses.
  if(found!=='limit'&&found.status==='selected')dates.push({date:row.date,dayClass:row.dayClass,assignmentId:found.assignmentId,patternVersionId:found.patternVersionId});
 }
 return {storedVersion:2,state:'known',sourceDate:p.date,assignmentId:chosen.assignmentId,patternVersionId:chosen.patternVersionId,rules:chosen.rules,dates};
}
