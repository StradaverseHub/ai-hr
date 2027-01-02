/** 274894d1 — why a replacement public holiday was given, moved, taken back or left open, in the words of the screens. Browser-safe.
 *  The keys live in the `replacementHoliday` texts; every reason the planner or HR's own decision can store has one. */
import {formatDmy} from './date-display';
import {REPLACEMENT_BEFORE_START,type SkippedReplacementDay} from './holiday-replacement';

export const REPLACEMENT_REASON_KEYS={
 public_holiday_on_rest:'reasonRest',[REPLACEMENT_BEFORE_START]:'reasonPolicy',jurisdiction_unclear:'reasonJurisdiction',source_unconfirmed:'reasonSource',source_collision_unclear:'reasonCollision',
 company_coverage_unknown:'reasonCoverage',assignment_missing:'reasonCoverage',assignment_ambiguous:'reasonCoverage',employment_unavailable:'reasonCoverage',assignment_company_changed:'reasonCompany',
 employment_company_changed:'reasonCompany',historical_schedule_policy_unknown:'reasonHistoricalSchedule',outside_tenure:'reasonTenure',unknown_schedule:'reasonSchedule',unknown_weekly_rest:'reasonSchedule',
 search_exhausted:'reasonExhausted',payroll_protected:'reasonPayroll',recorded_attendance:'reasonAttendance',source_no_longer_applicable:'reasonSourceChanged',source_date_changed:'reasonSourceDate',
 manual_adjustment:'manual',manual_retained:'manual',manual_waived:'manual',automatic_released:'automatic',original_working_day:'reasonWork',original_off_day:'reasonOff',not_designated_weekly_rest:'reasonNotRest',
} as const;
type ReasonKey=(typeof REPLACEMENT_REASON_KEYS)[keyof typeof REPLACEMENT_REASON_KEYS]|'reasonReview'|'reasonAttendanceOn';
/** The translator of `replacementHoliday`, on the server or in the browser. */
export type ReplacementReasonTexts=(key:ReasonKey,values?:Record<string,string>)=>string;

/** Attendance on the day the system would give is named: with no day given yet, that one day is what holds it back. */
export function replacementReasonText(t:ReplacementReasonTexts,row:{reason:string;/** The day that stands. */kept:string|null;proposed:string|null}):string{
 if(row.reason==='recorded_attendance'&&row.proposed&&!row.kept)return t('reasonAttendanceOn',{date:formatDmy(row.proposed)});
 return t((REPLACEMENT_REASON_KEYS as Record<string,ReasonKey>)[row.reason]??'reasonReview');
}

/** Message keys (`roster.replacement`) for a day the search passed over. */
export const REPLACEMENT_SKIP_KEYS={holiday:'skip.holiday',replacement:'skip.replacement',rest:'skip.rest',off:'skip.off',half:'skip.half'} as const satisfies Record<SkippedReplacementDay['kind'],string>;
export const REPLACEMENT_SKIPPED_KEYS={holiday:'skipped.holiday',replacement:'skipped.replacement',rest:'skipped.rest',off:'skipped.off',half:'skipped.half'} as const satisfies Record<SkippedReplacementDay['kind'],string>;
type SkippedTexts=(key:(typeof REPLACEMENT_SKIPPED_KEYS)[SkippedReplacementDay['kind']]|'skippedMore',values:Record<string,string|number>)=>string;
/** "09-Nov-2026 is a public holiday, 10-Nov-2026 is a rest day": the first days in words, the rest as a number. */
export function skippedDaysText(t:SkippedTexts,skipped:readonly SkippedReplacementDay[],most=3):string{
 const shown=skipped.length>most+1?skipped.slice(0,most):skipped;
 return [...shown.map(day=>t(REPLACEMENT_SKIPPED_KEYS[day.kind],{date:formatDmy(day.date)})),...(shown.length<skipped.length?[t('skippedMore',{count:skipped.length-shown.length})]:[])].join(', ');
}
