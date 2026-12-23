/** Board 94b2edd0, step 1 — pins today's minutes for a company that is NOT switched, across every combination of Before
 * Shift, After Shift, Split at Midnight, Offset by Lateness and nine rounding choices (288 cells), through the owners
 * Attendance, Payroll and TOIL call: the schedule window owner, then the duration owner. Written before any calculation
 * change in this item; no later commit may alter a number here. */
import {describe,expect,it} from 'vitest';
import {attendancePolicySchedulePlacement,type PolicySchedulePlacementInput} from '../core/attendance-policy-schedule';
import {ATTENDANCE_POLICY_DAY_CLASSES,validateAttendanceGroupPolicy,type AttendanceGroupPolicy,type AttendancePolicyDayClass} from '../lib/attendance-group-policy';
import {intersectAttendancePolicyIntervals} from '../lib/attendance-policy-intervals';
import type {PolicyCalendarProof} from '../lib/attendance-policy-calendar';
import {attendancePolicyLatenessAfterOffset,deriveAttendancePolicyDurationProposal,type PolicyDurationProposalInput} from '../packs/attendance/policy-duration';
import {PINNED_DAYS,PINNED_ROUNDING,pinnedCases,type PinnedCase} from './helpers/overtime-rules-pinned-grid';

const companyId='00000000-0000-4000-8000-000000000002',pattern='00000000-0000-4000-8000-000000000001';
const SOURCE='2026-11-10',NEXT='2026-11-11';
const calendar=(date:string,dayClass:AttendancePolicyDayClass='normal'):PolicyCalendarProof=>({state:'known',date,companyId,dayClass,
 moneyDay:dayClass==='normal'||dayClass==='off'?'workday':dayClass==='rest'?'rest_day':'holiday',references:['fictional-calendar:'+date]});
const shift:PolicySchedulePlacementInput={start:'09:00',end:'18:00',crossesMidnight:false,dailyCutoffMinutes:null,durationOnly:false,flexiDuration:false,
 dayType:'workday',breakMinutes:0,breakPeriods:null,flexibleBreakMinutes:null,otWindows:null,includeGraceInLateness:false,includeGraceInEarlyOut:false};
function policy(rules:PinnedCase['rules'],over:Partial<AttendanceGroupPolicy['overtime']>={}):AttendanceGroupPolicy{
 return validateAttendanceGroupPolicy({version:1,clock:{pairing:'auto',minimumIntervalMinutes:0,lateGraceMinutes:0,earlyGraceMinutes:0,skipLatenessIfIncomplete:false},
  overtime:{enabled:true,...rules,allowBackdatedWithoutClock:false,approval:'auto',autoMethod:'actual',
   days:Object.fromEntries(ATTENDANCE_POLICY_DAY_CLASSES.map(key=>[key,{minimumMinutes:0,maximumMinutes:null,patternVersionId:pattern}])),...over}},4320);
}
function input(stored:AttendanceGroupPolicy,day:keyof typeof PINNED_DAYS,over:Partial<PolicyDurationProposalInput>={}):PolicyDurationProposalInput{
 const placement=attendancePolicySchedulePlacement(shift,stored);
 if(placement.state!=='known')throw Error('Expected a known placement, got '+placement.reason);
 const worked=PINNED_DAYS[day].worked;
 return {sourceDate:SOURCE,companyId,periodMinutes:4320,policy:stored,workedIntervals:worked,
  eligibleActualIntervals:intersectAttendancePolicyIntervals(worked,placement.eligibilityWindows,4320),eligiblePlannedIntervals:null,unpaidIntervals:[],
  lateOffsetIntervals:PINNED_DAYS[day].late,calendar:[calendar(SOURCE),calendar(NEXT)],method:stored.overtime.autoMethod,approval:'policyAuto',
  allocationByClass:Object.fromEntries(ATTENDANCE_POLICY_DAY_CLASSES.map(key=>[key,'earliest'])) as PolicyDurationProposalInput['allocationByClass'],...over};
}
function calculated(value:PolicyDurationProposalInput){
 const result=deriveAttendancePolicyDurationProposal(value);
 if(result.status!=='calculated')throw Error('Expected a calculated proposal, got '+JSON.stringify(result));
 return result;
}
const cell=(result:ReturnType<typeof calculated>,split:boolean)=>{
 const on=(date:string)=>{const row=result.classes.find(entry=>entry.calendarDate===date);return row?String(row.payableMinutes):'-';};
 return split?on(SOURCE)+'/'+on(NEXT):on(SOURCE);
};

describe('94b2edd0 · minutes of an unswitched company, pinned before the calculation changes',()=>{
 const cases=pinnedCases();
 it('covers every rule combination on both days',()=>{
  expect(cases).toHaveLength(2*16*PINNED_ROUNDING.length);
  expect(new Set(cases.map(row=>JSON.stringify([row.day,row.rules]))).size).toBe(cases.length);
 });
 it.each(['early','late'] as const)('%s day: every cell of the grid',day=>{
  const actual=cases.filter(row=>row.day===day).map(row=>({flags:row.flags,rounding:row.rounding,minutes:cell(calculated(input(policy(row.rules),day)),row.rules.splitAtMidnight)}));
  expect(actual).toEqual(cases.filter(row=>row.day===day).map(row=>({flags:row.flags,rounding:row.rounding,minutes:row.expected})));
 });
 it('the total is the sum of the dates, whatever the rounding',()=>{
  for(const row of cases){const result=calculated(input(policy(row.rules),row.day));
   const expected=row.expected.split('/').reduce((sum,part)=>sum+(part==='-'?0:Number(part)),0);
   expect(result.payableMinutes,row.day+' '+row.flags+' '+JSON.stringify(row.rounding)).toBe(expected);}
 });
 const all={beforeShift:true,afterShift:true,splitAtMidnight:true,offsetLateness:true,rounding:{mode:'down',step:15}} as const;
 it('Show Lateness Exception After Offset reports the lateness the offset could not absorb',()=>{
  // 23 late against a day that worked no overtime before midnight and 10 minutes after it (00:00–00:10): 13 remain.
  const stored=policy({...all,rounding:{mode:'none',step:null}},{showLatenessExceptionAfterOffset:true});
  const short=input(stored,'late',{workedIntervals:[{from:563,to:1080},{from:1440,to:1450}],eligibleActualIntervals:[{from:1440,to:1450}]});
  expect(attendancePolicyLatenessAfterOffset(stored,calculated(short))).toEqual({lateMinutes:23,offsetMinutes:10,remainingMinutes:13});
  expect(attendancePolicyLatenessAfterOffset(stored,calculated(input(stored,'late')))).toEqual({lateMinutes:23,offsetMinutes:23,remainingMinutes:0});
  expect(attendancePolicyLatenessAfterOffset(policy(all),calculated(input(policy(all),'late')))).toBeNull();
 });
 it('the per-day-type minimum and maximum apply to each date\'s own day type',()=>{
  // Next date is a rest day needing 140 minutes (137 worked: none); the normal date is capped at 300, rounded up to 45s, capped again.
  const stored=policy({...all,offsetLateness:false,rounding:{mode:'up',step:45}},{days:{...policy(all).overtime.days,
   normal:{minimumMinutes:0,maximumMinutes:300,patternVersionId:pattern},rest:{minimumMinutes:140,maximumMinutes:null,patternVersionId:pattern}}});
  const result=calculated(input(stored,'early',{calendar:[calendar(SOURCE),calendar(NEXT,'rest')]}));
  expect(result.classes.map(row=>[row.calendarDate,row.dayClass,row.payableMinutes])).toEqual([[SOURCE,'normal',300],[NEXT,'rest',0]]);
 });
 it('Intersect and Approved Overtime keep their minutes: approved 18:00–20:00, worked to 02:17',()=>{
  for(const autoMethod of ['intersect','preApproved'] as const){
   const stored=policy(all,{autoMethod});
   // 120 approved minutes, 23 late minutes off the earliest, 97 rounded down to 90.
   expect(calculated(input(stored,'late',{eligiblePlannedIntervals:[{from:1080,to:1200}]})).payableMinutes,autoMethod).toBe(90);
  }
 });
 it('Manual pays nothing by itself and the stored revision validates to the same bytes',()=>{
  const stored=policy(all,{enabled:false,approval:'manual'}),bytes=JSON.stringify(stored);
  expect(calculated(input(stored,'early',{approval:'approved'})).payableMinutes).toBe(0);
  expect(JSON.stringify(validateAttendanceGroupPolicy(JSON.parse(bytes),4320))).toBe(bytes);
  expect(Object.keys(stored.overtime)).toEqual(['enabled','beforeShift','afterShift','allowBackdatedWithoutClock','splitAtMidnight','offsetLateness','approval','autoMethod','rounding','days']);
 });
});
