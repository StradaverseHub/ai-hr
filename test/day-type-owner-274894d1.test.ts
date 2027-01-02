/** Board 274894d1, revision 2 — one function decides which day type of a date counts (lib/day-type.ts), and nobody keeps an order of
 * their own.
 *
 * First the function itself: every kind of scheduled day against every state of the calendar, written out. Then the source: the files that
 * ask it, those that test a date against the public holidays for another reason, and those that carry an answer over into another set of
 * names. A new file, or one more place in a listed file, fails here with what to do. */
import {readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {describe,expect,it} from 'vitest';
import {allHolidayDates,decideDay,dayUseOf,holidayDaysFrom,holidayOnDay,recordedDayType,scheduledDayOf,type HolidayOnDay} from '../lib/day-type';

const none:HolidayOnDay={original:false,movedTo:null,replacementFor:null};
const ph:HolidayOnDay={...none,original:true},moved:HolidayOnDay={...ph,movedTo:'2026-11-09'},rph:HolidayOnDay={...none,replacementFor:'2026-11-08'};

describe('the day type that counts',()=>{
 it.each([
  // scheduled, calendar, counts, recorded and paid as, also true of the date
  ['work',none,'workday','workday',null],
  ['rest',none,'rest_day','rest_day',null],
  ['off',none,'off_day','workday',null],
  // 08 Nov 2026: a rest day and a public holiday that was moved to 09 Nov. The rest day counts.
  ['rest',moved,'rest_day','rest_day',{kind:'public_holiday',movedTo:'2026-11-09'}],
  // D2: without a date the public holiday counts.
  ['rest',ph,'public_holiday','holiday',{kind:'rest_day'}],
  // 09 Nov 2026: the replacement public holiday on a working day.
  ['work',rph,'replacement_holiday','holiday',{kind:'workday'}],
  ['work',ph,'public_holiday','holiday',{kind:'workday'}],
  // D3: a public holiday on an off day stays one.
  ['off',ph,'public_holiday','holiday',{kind:'off_day'}],
  // A day that stands although the roster changed since: a replacement on what is a rest day or an off day now, and a public holiday
  // that was moved but is worked now.
  ['rest',rph,'replacement_holiday','holiday',{kind:'rest_day'}],
  ['off',rph,'replacement_holiday','holiday',{kind:'off_day'}],
  ['work',moved,'public_holiday','holiday',{kind:'workday'}],
  ['off',moved,'public_holiday','holiday',{kind:'off_day'}],
  // One date that is both: its own public holiday comes first, unless it was moved away.
  ['work',{...ph,replacementFor:'2026-11-07'},'public_holiday','holiday',{kind:'workday'}],
  ['rest',{...moved,replacementFor:'2026-11-07'},'replacement_holiday','holiday',{kind:'rest_day'}],
 ] as const)('%s day, %o: %s',(scheduled,holiday,used,dayType,also)=>{
  const day=decideDay(scheduled,holiday);
  expect(day).toEqual({used,dayType,also});
  expect(recordedDayType(used)).toBe(dayType);
  expect(dayUseOf(day)).toEqual(also?{dayUse:{used,also}}:{});
 });
 it('takes a half day as a working day',()=>{
  expect((['full','half','off','rest'] as const).map(scheduledDayOf)).toEqual(['work','work','off','rest']);
 });
 it('reads the moved date for the very public holiday, and only while it stands on its date',()=>{
  const window={startDate:'2026-11-01',endDate:'2026-11-30'};
  const days=holidayDaysFrom([{id:'deepavali',date:'2026-11-08'},{id:'late',date:'2026-11-29'},{id:'state',date:'2026-11-15'},{id:'company',date:'2026-11-15'}],[
   {sourceHolidayId:'deepavali',sourceDate:'2026-11-08',replacementDate:'2026-11-09'},
   // Given in the next month: the public holiday has moved, and the day itself is outside the window.
   {sourceHolidayId:'late',sourceDate:'2026-11-29',replacementDate:'2026-12-01'},
   // Two public holidays on one date and only one of them has its day: the date keeps the other.
   {sourceHolidayId:'state',sourceDate:'2026-11-15',replacementDate:'2026-11-16'},
   // HR moved this one since; the day it was given still counts, its old date says nothing.
   {sourceHolidayId:'gone',sourceDate:'2026-11-22',replacementDate:'2026-11-23'},
  ],window);
  expect([...days.originals].sort()).toEqual(['2026-11-08','2026-11-15','2026-11-29']);
  expect([...days.movedTo]).toEqual([['2026-11-08','2026-11-09'],['2026-11-29','2026-12-01']]);
  expect([...days.replacementFor]).toEqual([['2026-11-09','2026-11-08'],['2026-11-16','2026-11-15'],['2026-11-23','2026-11-22']]);
  expect(holidayOnDay(days,'2026-11-08')).toEqual({original:true,movedTo:'2026-11-09',replacementFor:null});
  expect(holidayOnDay(days,'2026-11-10')).toEqual(none);
  // What no leave is taken on and nobody is absent on: both dates, as before.
  expect([...allHolidayDates(days)].sort()).toEqual(['2026-11-08','2026-11-09','2026-11-15','2026-11-16','2026-11-23','2026-11-29']);
 });
});

const ROOTS=['app','components','core','lib','packs','scripts','localization','mobile'],OWNER='lib/day-type.ts';
function sources(dir:string):string[]{
 return readdirSync(dir,{withFileTypes:true}).flatMap(entry=>entry.name==='node_modules'||entry.name.startsWith('.')?[]
  :entry.isDirectory()?sources(join(dir,entry.name)):/\.tsx?$/.test(entry.name)&&!/\.(test|d)\.tsx?$/.test(entry.name)?[join(dir,entry.name)]:[]);
}
const code=(text:string)=>text.replace(/\/\*[\s\S]*?\*\//g,'').replace(/^\s*\/\/.*$/gm,'');
/** Asks the owner. */
const ASKS=/\bdecideDay\(/g;
/** Tests a date against the public holidays. */
const TESTS_A_HOLIDAY=/\b(?:\w*[hH]olidays?(?:Dates|Days|ByEmp)?|originals|replacementFor|movedTo)(?:\.get\([^()]*\))?[?!]?\.(?:has|get)\(/g;
/** Answers "it is a public holiday" from a condition: what an order of one's own looks like. */
const NAMES_A_HOLIDAY=/\?\s*\(?'(?:holiday|publicHoliday|replacementHoliday|public_holiday|replacement_holiday)'/g;
const counts=(pattern:RegExp,files:ReadonlyMap<string,string>)=>Object.fromEntries([...files].map(([file,text])=>[file,text.match(pattern)?.length??0] as const).filter(([,n])=>n>0).sort(([a],[b])=>a<b?-1:1));

/** Where a date is tested against the public holidays, and how often. Whoever takes a day off the working days asks for both dates, or for the
 *  original public holidays only where a paid replacement day may cost nobody a day of pay. */
const TESTED:Record<string,number>={
 // Absence: nobody is absent on either date.
 'core/absence-days.ts':1,
 // The holidays of an employee handed to the owner, and to a memo of the schedule.
 'core/attendance.ts':2,'core/holidays.ts':1,'core/roster.ts':2,
 // Recorded days that a change of calendar, or a moved public holiday, can make different.
 'core/holiday-calendar-assignment.ts':2,'core/holiday-replacements.ts':1,
 // The search for the next working day.
 'core/holiday-replacement-plan.ts':1,'lib/holiday-replacement.ts':1,
 // Leave: no day of leave on either date. One of the six only hands an employee's own dates to that count, when the days of several
 // applications are counted at once (a57a182b, chargedLeaveDatesTx).
 'core/leave.ts':6,'core/leave-history-import.ts':1,
 // Days of pay: original public holidays only.
 'core/payroll.ts':2,'lib/payroll-basic.ts':1,'lib/payroll-proration.ts':1,
 // Working days of a probation, a resignation and a recruitment stage, and the load of the public holidays themselves.
 'core/probation.ts':1,'core/resignation-journey.ts':3,'packs/recruitment/data.ts':1,'packs/recruitment/waiting-model.ts':1,'packs/recruitment/waiting-store.ts':1,
 'packs/recruitment/waiting.ts':3,'localization/my/provision.ts':1,
};
/** Where an answer that was given already is put into the words of another part of the system, and how often. */
const NAMED:Record<string,number>={
 // The stored day type of a recorded day, or the schedule's.
 'core/attendance-allowance-context.ts':1,'core/attendance-breakdown-read.ts':1,'core/payroll-overtime-pattern.ts':1,'packs/attendance/overtime-toil.ts':2,'lib/toil-dated-credit.ts':1,
 // HR's correction of a date (1, 3, 4), the schedule's day type for a policy, a clock and Replacement Credit (2, 6, 7, 8), and which of
 // the two holidays a holiday is (5).
 'core/attendance.ts':8,
 // The label of a date in the leave form, where both dates take no leave.
 'core/leave.ts':1,
};

describe('nobody else decides it',()=>{
 const files=new Map(ROOTS.flatMap(sources).filter(file=>file!==OWNER).map(file=>[file,code(readFileSync(file,'utf8'))]));
 const how=(what:string)=>`${what} Ask lib/day-type.ts (decideDay over core/holidays.ts holidayDaysFor, or the schedule that already did) instead of an order of your own. If the place does not decide a day type, list it here and say why.`;
 it('finds the files it reads',()=>{expect(files.size).toBeGreaterThan(1500);expect(files.has('core/attendance.ts')).toBe(true);});
 it('is asked by these files',()=>{
  expect(counts(ASKS,files),how('The callers changed.')).toEqual({
   // The schedule of a day (every source: roster, weekly pattern, rotation, company days, Full Flexi), the overlay for an unrostered day,
   // and the overtime calendar. Overtime Patterns, Apply Overtime, the day and month detail, the breakdown, overtime approval, Payroll
   // Transaction Entry and Replacement Credit read the schedule or the recorded day.
   'core/attendance.ts':3,
   // What a recorded day is compared with.
   'core/holiday-replacements.ts':1,
   // The two dates of a case in the list and its history.
   'lib/replacement-holiday-list.ts':2,
   // The roster grid, My Roster on web and phone.
   'lib/roster-month.ts':1,
  });
  expect(counts(/\brosterDayUse\(/g,files)).toEqual({'components/roster-grid.tsx':1,'core/roster.ts':1,'lib/roster-month.ts':1});
 });
 it('only these test a date against the public holidays, none of them for a day type',()=>{
  expect(counts(TESTS_A_HOLIDAY,files),how('A date is tested against the public holidays in another place.')).toEqual(TESTED);
 });
 it('only these carry an answer over into other names',()=>{
  expect(counts(NAMES_A_HOLIDAY,files),how('A day is called a public holiday in another place.')).toEqual(NAMED);
 });
 it('would notice the old order',()=>{
  const copy=new Map([['core/copy.ts',"const dayType = holidays.has(date) ? 'holiday' : roster.isRestDay ? 'rest_day' : 'workday';"]]);
  expect(counts(TESTS_A_HOLIDAY,copy)).toEqual({'core/copy.ts':1});expect(counts(NAMES_A_HOLIDAY,copy)).toEqual({'core/copy.ts':1});
 });
});
