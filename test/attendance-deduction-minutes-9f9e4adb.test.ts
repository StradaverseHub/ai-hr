/** Board 9f9e4adb — the arithmetic of one day, and which saved setting decides a date. Pure: no database, no clock.
 *
 * The shift is 09:00 (540) to 18:00 (1080). Without a break a full day is 540 minutes and a half day 270; with a break from 13:00
 * to 14:00 a full day is 480 and a half day 240. Every expected figure is worked out by hand in the test's own words. */
import {describe,expect,it} from 'vitest';
import {countDeductionMinutes,type DeductionLeavePiece,type DeductionMinutesDay} from '../packs/attendance/deduction-minutes';
import {AttendanceDeductionError,AttendanceLineReadOnlyError,attendanceDeductionNotCounted,attendanceDeductionRefusalOf,attendanceDeductionRefusalText,attendanceDeductionSettingOn,attendanceLineKind,isAttendanceDeductionRefusal,
 standingDeductionSettings,type AttendanceDeductionDay,type AttendanceDeductionSetting} from '../lib/attendance-deduction';

type Trace=NonNullable<DeductionMinutesDay['trace']>;
type Shape={inAt?:number;outAt?:number;grace?:number;include?:boolean;start?:number;end?:number;full?:number;/** The working minutes of this day, where it is shorter than a full one. */own?:number;breaks?:{start:string;end:string;paid?:boolean;flexible?:boolean;flexibleMinutes?:number}[];breakMinutes?:number;flexibleBreak?:number};
/** What attendance recorded for a clocked day, and the late and early minutes it worked out from it. */
function recorded(p:Shape):Pick<DeductionMinutesDay,'lateIn'|'earlyOut'|'trace'>{
 const start=p.start??540,end=p.end??1080,grace=p.grace??0,include=p.include??false,late=p.inAt===undefined?0:p.inAt-start,early=p.outAt===undefined?0:end-p.outAt;
 const over=(minutes:number)=>minutes<=grace?0:include?minutes:minutes-grace;
 return {lateIn:over(late),earlyOut:over(early),trace:{
  lateness:{checkInAbs:p.inAt??start,startAbs:start,graceMinutes:grace,includeGrace:include},earlyOut:{checkOutAbs:p.outAt??end,endAbs:end,graceMinutes:grace,includeGrace:include},
  schedule:{startAbs:start,endAbs:end,fullDayNormalMinutes:p.full??540,scheduledMinutes:p.own??p.full??540,normalMinutesOverride:null,breakMinutes:p.breakMinutes??0},
  formulaSchedule:{breakPeriods:p.breaks??null,flexibleBreakMinutes:p.flexibleBreak??null}} as unknown as Trace};
}
const day=(p:Shape,over:Partial<DeductionMinutesDay>={}):DeductionMinutesDay=>({...recorded(p),leave:[],overtimeOffset:0,exempted:false,...over});
const AM:DeductionLeavePiece={session:'AM',days:0.5,minutes:null},PM:DeductionLeavePiece={session:'PM',days:0.5,minutes:null},hours=(minutes:number):DeductionLeavePiece=>({session:'hourly',days:0.25,minutes});
const counted=(d:DeductionMinutesDay,method:Parameters<typeof countDeductionMinutes>[1]='late_in_early_out')=>{const result=countDeductionMinutes(d,method);return result.state==='counted'?result.counted:result.reason;};
const LUNCH={full:480,breakMinutes:60,breaks:[{start:'13:00',end:'14:00'}]};

describe('9f9e4adb · the minutes of a day',()=>{
 it('15 late and 20 early: 15, 20 or 35, as the method says',()=>{
  const both=day({inAt:555,outAt:1060});
  expect([counted(both,'late_in'),counted(both,'early_out'),counted(both)]).toEqual([15,20,35]);
 });
 it('uses the minutes after the grace, as attendance recorded them',()=>{
  // 15 late and 20 early with 10 minutes of grace: 5 + 10, or all of 35 when the group counts the grace too.
  expect(counted(day({inAt:555,outAt:1060,grace:10}))).toBe(15);
  expect(counted(day({inAt:555,outAt:1060,grace:10,include:true}))).toBe(35);
  expect(counted(day({inAt:548,outAt:1072,grace:10}))).toBe(0);
 });
 it('an exempted day counts nothing, whatever else is on it, even leave of an unknown length',()=>{
  const result=countDeductionMinutes(day({inAt:600},{exempted:true,leave:null,overtimeOffset:null}),'late_in');
  expect(result).toEqual({state:'counted',counted:0,leaveMinutes:0,leaveSession:null,overtimeOffset:0,exempted:true});
 });
 it('a day without a trace still counts its own minutes when there is no leave on it',()=>{
  expect(counted({lateIn:12,earlyOut:null,trace:null,leave:[],overtimeOffset:0,exempted:false})).toBe(12);
 });
});

describe('9f9e4adb · minutes that approved leave covers',()=>{
 it('a morning off moves the time the employee was due to 13:30; only what is after it is late',()=>{
  // In at 13:50, 290 minutes after 09:00. The morning covers 270 of them.
  const result=countDeductionMinutes(day({inAt:830},{leave:[AM]}),'late_in');
  expect(result).toMatchObject({counted:20,leaveMinutes:270,leaveSession:'AM'});
  expect(counted(day({inAt:800},{leave:[AM]}))).toBe(0);
 });
 it('a morning off before the break ends when the break ends, so nobody is late during it',()=>{
  // Half of 480 minutes ends at 13:00; the break runs to 14:00. In at 14:05 is 5 minutes late.
  expect(counted(day({...LUNCH,inAt:845},{leave:[AM]}))).toBe(5);
  expect(counted(day({...LUNCH,inAt:830},{leave:[AM]}))).toBe(0);
 });
 it('a morning off with a break that has no place gives the employee that break too',()=>{
  // Half a day is 240 minutes to 13:00, and the 60 minutes of break may follow it: due at 14:00.
  expect(counted(day({full:480,breakMinutes:60,inAt:850},{leave:[AM]}))).toBe(10);
  expect(counted(day({full:480,flexibleBreak:60,inAt:850},{leave:[AM]}))).toBe(10);
 });
 it('an afternoon off moves the time they could leave to 13:30, and says nothing about the morning',()=>{
  // In 15 late, out at 13:10: 290 early, 270 of them covered.
  const d=day({inAt:555,outAt:790},{leave:[PM]});
  expect(countDeductionMinutes(d,'late_in_early_out')).toMatchObject({counted:35,leaveMinutes:270,leaveSession:'PM'});
  expect([counted(d,'late_in'),counted(d,'early_out')]).toEqual([15,20]);
 });
 it('leaving before a morning off has ended counts from its end: the working afternoon, and no minute of the leave',()=>{
  // In at 09:00 and out at 12:00: 360 early, and 90 of them, to 13:30, are leave.
  const d=day({inAt:540,outAt:720},{leave:[AM]});
  expect(countDeductionMinutes(d,'late_in_early_out')).toEqual({state:'counted',counted:270,leaveMinutes:90,leaveSession:'AM',overtimeOffset:0,exempted:false});
  expect([counted(d,'late_in'),counted(d,'early_out')]).toEqual([0,270]);
  // In at 10:00 as well: the 60 late minutes are leave too.
  expect(countDeductionMinutes(day({inAt:600,outAt:720},{leave:[AM]}),'late_in_early_out')).toMatchObject({counted:270,leaveMinutes:150});
 });
 it('coming in after an afternoon off has started counts to its start: the working morning, and no minute of the leave',()=>{
  // In at 14:00: 300 late, and 30 of them, from 13:30, are leave.
  const d=day({inAt:840,outAt:1080},{leave:[PM]});
  expect(countDeductionMinutes(d,'late_in_early_out')).toEqual({state:'counted',counted:270,leaveMinutes:30,leaveSession:'PM',overtimeOffset:0,exempted:false});
  expect([counted(d,'late_in'),counted(d,'early_out')]).toEqual([270,0]);
  // Out at 15:00 as well: the 180 early minutes are leave too.
  expect(countDeductionMinutes(day({inAt:840,outAt:900},{leave:[PM]}),'late_in_early_out')).toMatchObject({counted:270,leaveMinutes:210});
  // Late minutes that overtime took come off what the leave did not cover.
  expect(countDeductionMinutes(day({inAt:840},{leave:[PM],overtimeOffset:20}),'late_in')).toMatchObject({counted:250,leaveMinutes:30,overtimeOffset:20});
 });
 it('late and early on the half that was worked both count, each by its own method',()=>{
  // A morning off, 13:50 to 17:40; an afternoon off, 09:20 to 13:10. Each is 20 late and 20 early.
  for(const [shape,piece] of [[{inAt:830,outAt:1060},AM],[{inAt:560,outAt:790},PM]] as const){
   const d=day(shape,{leave:[piece]});
   expect([counted(d,'late_in'),counted(d,'early_out')]).toEqual([20,20]);expect(countDeductionMinutes(d,'late_in_early_out')).toMatchObject({counted:40,leaveMinutes:270});
  }
 });
 it('the grace is applied once, to the minutes that remain after the half',()=>{
  // 270 minutes remain either way: 260 after 10 minutes of grace, or all 270 when the grace counts.
  for(const [shape,piece] of [[{inAt:540,outAt:720},AM],[{inAt:840,outAt:1080},PM]] as const){
   expect(counted(day({...shape,grace:10},{leave:[piece]}))).toBe(260);
   expect(counted(day({...shape,grace:10,include:true},{leave:[piece]}))).toBe(270);
  }
 });
 it('with a break between the halves, or one without a place, the other half is its 240 working minutes',()=>{
  // Half of 480 minutes ends at 13:00 and the break at 14:00. The afternoon off starts at 14:00 and the break before it at 13:00.
  const flexible=[{full:480,breakMinutes:60},{full:480,flexibleBreak:60},{full:480,breakMinutes:60,breaks:[{start:'12:00',end:'14:00',flexible:true,flexibleMinutes:60}]}];
  for(const shift of [LUNCH,...flexible]){
   // Out at 12:00, and at 13:20, still before 14:00.
   for(const outAt of [720,800])expect(counted(day({...shift,inAt:540,outAt},{leave:[AM]}))).toBe(240);
   // In at 14:30, and at 13:40, already after 13:00.
   for(const inAt of [870,820])expect(counted(day({...shift,inAt,outAt:1080},{leave:[PM]}))).toBe(240);
  }
 });
 it('a break inside the time that remains is counted as attendance counts it on any day',()=>{
  // 08:00 to 17:00 with a break from 13:00 to 14:00: a morning off ends at 12:00. Out at 11:00 counts as out at 12:00, 300 minutes
  // with the break, which is what somebody without leave who leaves at 12:00 has.
  const early={...LUNCH,start:480,end:1020,inAt:480};
  expect(counted(day({...early,outAt:720}))).toBe(300);
  for(const outAt of [660,720])expect(counted(day({...early,outAt},{leave:[AM]}))).toBe(300);
  // The working morning, 08:00 to 12:00, has no break in it.
  expect(counted(day({...early,inAt:840,outAt:1020},{leave:[PM]}))).toBe(240);
 });
 it('the grace of the group is applied to the later start too',()=>{
  // Due at 13:30 with 10 minutes of grace. In at 13:50 is 10 minutes late, or 20 when the grace counts.
  expect(counted(day({inAt:830,grace:10},{leave:[AM]}))).toBe(10);
  expect(counted(day({inAt:830,grace:10,include:true},{leave:[AM]}))).toBe(20);
 });
 it('hourly leave covers Late In first, then Early Out with what is left, and never more than there was',()=>{
  // 60 minutes late and 30 early. Of 75 minutes of leave 60 cover Late In and 15 Early Out.
  const d=(minutes:number)=>day({inAt:600,outAt:1050},{leave:[hours(minutes)]});
  expect(countDeductionMinutes(d(75),'late_in_early_out')).toMatchObject({counted:15,leaveMinutes:75,leaveSession:'hourly'});
  expect(countDeductionMinutes(d(300),'late_in_early_out')).toMatchObject({counted:0,leaveMinutes:90});
  expect(countDeductionMinutes(d(20),'late_in_early_out')).toMatchObject({counted:70,leaveMinutes:20});
 });
 it('with Early Out Only, hourly leave is used for Early Out',()=>{
  expect(counted(day({inAt:600,outAt:1050},{leave:[hours(20)]}),'early_out')).toBe(10);
 });
 it('hourly leave does not run through an unpaid break',()=>{
  // In at 14:30 on the 13:00 break: 270 minutes of work were missed. 240 minutes of leave end at 14:00, after the break.
  expect(counted(day({...LUNCH,inAt:870},{leave:[hours(240)]}))).toBe(30);
 });
 it('a morning off and hourly leave together cover both',()=>{
  // Due at 13:30 after the morning, at 14:00 after 30 minutes more. In at 14:10.
  const result=countDeductionMinutes(day({inAt:850},{leave:[AM,hours(30)]}),'late_in');
  expect(result).toMatchObject({counted:10,leaveMinutes:300,leaveSession:'several'});
 });
 it('full-day leave covers the whole day',()=>{
  expect(countDeductionMinutes(day({inAt:600,outAt:700},{leave:[{session:'full_day',days:1,minutes:null}]}),'late_in_early_out')).toMatchObject({counted:0,leaveMinutes:440,leaveSession:'full_day'});
 });
 it('on a half working day half-day leave is as long as the day: whichever half was taken, coming late and leaving early are both covered',()=>{
  // 09:00 to 13:30, 270 of the 540 minutes of a full day. In at 10:00 and out at 12:00: 60 late and 90 early.
  const half={end:810,own:270,inAt:600,outAt:720};
  expect(counted(day(half))).toBe(150);
  for(const [piece,leaveSession] of [[AM,'AM'],[PM,'PM']] as const)
   expect(countDeductionMinutes(day(half,{leave:[piece]}),'late_in_early_out')).toEqual({state:'counted',counted:0,leaveMinutes:150,leaveSession,overtimeOffset:0,exempted:false});
  // With a break from 13:00 to 14:00 the half day is 240 of 480 minutes.
  for(const piece of [AM,PM])expect(counted(day({...LUNCH,...half,own:240},{leave:[piece]}))).toBe(0);
  // Late minutes that leave covers need no answer about overtime.
  expect(counted(day(half,{leave:[PM],overtimeOffset:null}),'late_in')).toBe(0);
 });
 it('on a half working day full-day leave covers the day whether it was charged as half a day or as one, and hourly leave covers its hours',()=>{
  const half={end:810,own:270,inAt:600,outAt:720};
  for(const days of [0.5,1])expect(counted(day(half,{leave:[{session:'full_day',days,minutes:null}]}))).toBe(0);
  // 100 minutes: the 60 late ones and 40 of the 90 early ones.
  expect(countDeductionMinutes(day(half,{leave:[hours(100)]}),'late_in_early_out')).toMatchObject({counted:50,leaveMinutes:100});
 });
 it('on a full day a half still covers its own half only',()=>{
  expect(counted(day({inAt:600,outAt:1050},{leave:[PM]}),'late_in')).toBe(60);expect(counted(day({inAt:830,outAt:1050},{leave:[AM]}),'early_out')).toBe(30);
 });
 it('a night shift is measured across midnight',()=>{
  // 22:00 to 06:00 with a break from 02:00 to 03:00: 420 minutes, half of them end at 01:30. In at 01:40.
  const night={start:1320,end:1800,full:420,breakMinutes:60,breaks:[{start:'02:00',end:'03:00'}]};
  expect(counted(day({...night,inAt:1540},{leave:[AM]}))).toBe(10);
  // The second half is the 180 minutes after the break and 30 before it, so it begins at 01:30 too. Out at 01:20.
  expect(counted(day({...night,outAt:1520},{leave:[PM]}))).toBe(10);
  // Out at 23:30 in the half that is leave: from 01:30 to 06:00, 270 with the break. In at 03:20 in it: from 22:00 to 01:30, 210.
  expect(counted(day({...night,inAt:1320,outAt:1410},{leave:[AM]}))).toBe(270);
  expect(counted(day({...night,inAt:1640,outAt:1800},{leave:[PM]}))).toBe(210);
 });
 it('refuses to guess: leave of an unknown length, hours without a length, or a day that says nothing of its shift',()=>{
  expect(counted(day({inAt:600},{leave:null}))).toBe('leaveUnknown');
  expect(counted(day({inAt:600},{leave:[{session:'hourly',days:0.25,minutes:null}]}))).toBe('leaveUnknown');
  expect(counted({...day({inAt:600},{leave:[AM]}),trace:null})).toBe('leaveUnknown');
  expect(counted(day({inAt:600,full:0},{leave:[AM]}))).toBe('leaveUnknown');
  // Without a late or early minute there is nothing to cover, so nothing is refused.
  expect(counted(day({},{leave:null}))).toBe(0);
 });
});

describe('9f9e4adb · late minutes already taken from overtime',()=>{
 it('are not counted again; Early Out is not touched',()=>{
  expect(countDeductionMinutes(day({inAt:563,outAt:1060},{overtimeOffset:23}),'late_in_early_out')).toMatchObject({counted:20,overtimeOffset:23});
  expect(countDeductionMinutes(day({inAt:570},{overtimeOffset:10}),'late_in')).toMatchObject({counted:20,overtimeOffset:10});
 });
 it('never take more than was late, and part of a minute counts for the employee',()=>{
  expect(countDeductionMinutes(day({inAt:550},{overtimeOffset:45}),'late_in')).toMatchObject({counted:0,overtimeOffset:10});
  expect(countDeductionMinutes(day({inAt:570},{overtimeOffset:10.2}),'late_in')).toMatchObject({counted:19,overtimeOffset:11});
 });
 it('after a morning off on the same day, are taken from the minutes the leave did not cover',()=>{
  // In at 13:50: 290 late, 270 covered, 20 left, and all 20 already taken from the evening's overtime.
  expect(countDeductionMinutes(day({inAt:830},{leave:[AM],overtimeOffset:20}),'late_in')).toMatchObject({counted:0,leaveMinutes:270,overtimeOffset:20});
  expect(countDeductionMinutes(day({inAt:830},{leave:[AM],overtimeOffset:5}),'late_in')).toMatchObject({counted:15,overtimeOffset:5});
 });
 it('that are not known stop a late day, and only a late day',()=>{
  expect(counted(day({inAt:570},{overtimeOffset:null}))).toBe('overtimeUnsettled');
  expect(counted(day({outAt:1060},{overtimeOffset:null}))).toBe(20);
  expect(counted(day({inAt:570,outAt:1060},{overtimeOffset:null}),'early_out')).toBe(20);
 });
});

describe('9f9e4adb · which saved setting decides a date',()=>{
 let ordinal=0;
 const row=(id:string,effectiveFrom:string,savedOn:string,over:Partial<AttendanceDeductionSetting>={}):AttendanceDeductionSetting=>({id,ruleId:'group',ordinal:++ordinal,effectiveFrom,savedOn,minutesComponentId:'item',minutesMethod:'late_in',absentComponentId:null,...over});
 const on=(rows:AttendanceDeductionSetting[],...dates:string[])=>dates.map(date=>attendanceDeductionSettingOn(rows)('group',date)?.id??null);
 it('none before the first starts, and each from its own first day',()=>{
  const rows=[row('a','2026-05-10','2026-05-01'),row('b','2026-06-01','2026-05-20')];
  expect(on(rows,'2026-05-09','2026-05-10','2026-05-31','2026-06-01','2027-01-01')).toEqual([null,'a','a','b','b']);
 });
 it('of several saves for one first day the last one counts',()=>{
  expect(on([row('a','2026-05-10','2026-05-01'),row('b','2026-05-10','2026-05-02')],'2026-05-10')).toEqual(['b']);
  expect(on([row('a','2026-05-10','2026-05-10'),row('b','2026-05-10','2026-05-10')],'2026-05-10')).toEqual(['b']);
 });
 it('a setting that had not started is replaced by a later save, also by one that starts sooner',()=>{
  const rows=[row('a','2026-05-01','2026-05-01'),row('later','2026-07-01','2026-05-05'),row('sooner','2026-06-01','2026-05-20')];
  expect(standingDeductionSettings(rows).map(one=>one.id)).toEqual(['a','sooner']);
  expect(on(rows,'2026-05-31','2026-06-30','2026-07-15')).toEqual(['a','sooner','sooner']);
 });
 it('a day that has passed keeps the setting it had, however often it is changed later',()=>{
  const first=[row('a','2026-05-01','2026-05-01')],changed=[...first,row('b','2026-06-01','2026-06-01'),row('c','2026-06-10','2026-06-10',{minutesComponentId:null,minutesMethod:null})];
  expect(on(first,'2026-05-15')).toEqual(['a']);expect(on(changed,'2026-05-15','2026-06-05','2026-06-10')).toEqual(['a','b','c']);
 });
 it('another group, or no group, has no setting',()=>{
  const settingOn=attendanceDeductionSettingOn([row('a','2026-05-01','2026-05-01')]);
  expect([settingOn('other','2026-05-15'),settingOn(null,'2026-05-15')]).toEqual([null,null]);
 });
});

describe('9f9e4adb · what the opened line says about a date',()=>{
 const shown=(over:Partial<AttendanceDeductionDay>):AttendanceDeductionDay=>({date:'2026-05-04',lateIn:290,earlyOut:20,leaveMinutes:0,leaveSession:null,overtimeOffset:0,exempted:false,counted:0,method:'late_in_early_out',...over});
 it('what was not counted and what was add up to the late and early minutes',()=>{
  const d=shown({leaveMinutes:270,leaveSession:'AM',overtimeOffset:5,counted:35});
  expect(attendanceDeductionNotCounted(d)).toEqual([{reason:'leave_AM',minutes:270},{reason:'overtime',minutes:5}]);
  expect(attendanceDeductionNotCounted(d).reduce((sum,row)=>sum+row.minutes,d.counted)).toBe(310);
 });
 it('names an exempted employee, and minutes the method does not take',()=>{
  expect(attendanceDeductionNotCounted(shown({exempted:true}))).toEqual([{reason:'exempted',minutes:310}]);
  expect(attendanceDeductionNotCounted(shown({method:'late_in',counted:290}))).toEqual([{reason:'earlyOut',minutes:20}]);
  expect(attendanceDeductionNotCounted(shown({method:'early_out',counted:20}))).toEqual([{reason:'lateIn',minutes:290}]);
 });
});

describe('9f9e4adb · the refusal and the mark of a line',()=>{
 it('only the two marks payroll writes make an attendance line',()=>{
  expect(attendanceLineKind({source:'attendance',sourceRef:'deduction:late_early'})).toBe('late_early');expect(attendanceLineKind({source:'attendance',sourceRef:'deduction:absent'})).toBe('absent');
  for(const row of [{source:'attendance',sourceRef:null},{source:'attendance',sourceRef:'overtime'},{source:'manual',sourceRef:'deduction:absent'},{source:'import',sourceRef:'deduction:late_early'},{}])expect(attendanceLineKind(row)).toBeNull();
 });
 it('names the employee and the item or the date, and survives being stored',()=>{
  const item=new AttendanceDeductionError({reason:'itemUnavailable',employee:'Fictional Person (F-1)',item:'LATE · Fictional Late'}),leave=new AttendanceDeductionError({reason:'leaveUnknown',employee:'Fictional Person (F-1)',date:'2026-05-04'});
  expect(item.message).toContain('Fictional Person (F-1)');expect(item.message).toContain('LATE · Fictional Late');expect(leave.message).toContain('04-May-2026');
  expect(attendanceDeductionRefusalOf(item)).toEqual(item.refusal);expect(attendanceDeductionRefusalOf(new Error('other'))).toBeNull();expect(attendanceDeductionRefusalOf(new AttendanceLineReadOnlyError())).toBeNull();
  expect(isAttendanceDeductionRefusal(JSON.parse(JSON.stringify(leave.refusal)))).toBe(true);
  for(const bad of [null,{},{reason:'itemUnavailable',employee:'x'},{reason:'leaveUnknown',employee:'x',date:'4 May'},{reason:'other',employee:'x',item:'y'}])expect(isAttendanceDeductionRefusal(bad)).toBe(false);
  expect(attendanceDeductionRefusalText(leave.refusal,(key,values)=>key+' '+values.employee+' '+values.date)).toBe('leaveUnknown Fictional Person (F-1) 04-May-2026');
 });
});
