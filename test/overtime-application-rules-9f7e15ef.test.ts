/** Board 9f7e15ef, stage 2 — the rules one overtime application for several dates is made of (lib/overtime-application.ts):
 * what each date is answered, what starts ticked, which times a date gets, what a window runs into on the next date, and what
 * a form may post. Pure; the database half is test/overtime-application-9f7e15ef.test.ts. */
import {describe,expect,it} from 'vitest';
import {
 OVERTIME_APPLICATION_MAX_DATES,overtimeApplicationDates,overtimeDateCheck,overtimeDateSeen,overtimeDateSelectable,overtimeDateTickedAtFirst,
 overtimeOverlap,overtimeStartPrefill,overtimeTimesFor,parseOvertimeApplicationDates,positionedOvertime,
 type OvertimeApplicationRow,type OvertimeDateFacts,
} from '../lib/overtime-application';

const FREE:OvertimeDateFacts={kind:'workday',onLeave:false,waiting:null,approved:false,counted:false,creditRequested:false,creditGiven:false,tooLate:false,claim:null};
const row=(date:string,over:Partial<OvertimeApplicationRow>={}):OvertimeApplicationRow=>({date,kind:'workday',shiftCode:'DAY',shiftName:'Day',shiftStart:'08:30',shiftEnd:'17:30',
 onLeave:false,check:{state:'available'},existing:null,backdate:null,payrollClosed:false,nextShiftStart:1440+510,nextPlanStart:null,seen:'',...over});

describe('the answer for one date',()=>{
 it('a working day passes; a rest day, an off day, a holiday and a full day of leave are shown but not ticked',()=>{
  expect(overtimeDateCheck(FREE)).toEqual({state:'available'});
  expect(overtimeDateCheck({...FREE,kind:'rest_day'})).toEqual({state:'optional',reason:'restDay'});
  expect(overtimeDateCheck({...FREE,kind:'off_day'})).toEqual({state:'optional',reason:'offDay'});
  expect(overtimeDateCheck({...FREE,kind:'holiday'})).toEqual({state:'optional',reason:'holiday'});
  expect(overtimeDateCheck({...FREE,onLeave:true})).toEqual({state:'optional',reason:'leave'});
  // Leave on a rest day or a holiday still says leave: that is the reason that belongs to the person.
  expect(overtimeDateCheck({...FREE,kind:'holiday',onLeave:true})).toEqual({state:'optional',reason:'leave'});
 });
 it('every refusal of the single request closes the date, before the day type is looked at',()=>{
  const closed:[Partial<OvertimeDateFacts>,string][]=[[{kind:null},'notEmployed'],[{approved:true},'overtimeApproved'],[{counted:true},'overtimeCounted'],
   [{creditRequested:true},'creditRequested'],[{creditGiven:true},'creditGiven'],[{waiting:'overtime'},'overtimeWaiting'],[{waiting:'other'},'requestWaiting'],[{tooLate:true},'tooLate'],
   // b0cdd1da: what OT Claimable Condition says of the date, after today's own checks.
   [{claim:'none'},'notClaimable'],[{claim:'leaveOnly'},'leaveOnly'],[{claim:'none',tooLate:true},'tooLate'],
   // 77cc26d7: HR closed the attendance of the date. It comes before an approved plan, which one date alone could still add to.
   [{attendanceClosed:true},'attendanceClosed'],[{attendanceClosed:true,approved:true},'attendanceClosed'],[{attendanceClosed:true,tooLate:true},'attendanceClosed']];
  for(const [facts,reason] of closed){
   expect(overtimeDateCheck({...FREE,...facts}),reason).toEqual({state:'blocked',reason});
   if(facts.kind!==null)expect(overtimeDateCheck({...FREE,...facts,kind:'rest_day',onLeave:true}),`${reason} on leave`).toEqual({state:'blocked',reason});
  }
 });
 it('several dates: only a day that passes starts ticked and a blocked one can never be ticked',()=>{
  const free=row('2026-06-01'),rest=row('2026-06-07',{check:{state:'optional',reason:'restDay'}}),approved=row('2026-06-02',{check:{state:'blocked',reason:'overtimeApproved'}}),waiting=row('2026-06-03',{check:{state:'blocked',reason:'overtimeWaiting'}});
  expect([free,rest,approved,waiting].map(r=>overtimeDateTickedAtFirst(r,false))).toEqual([true,false,false,false]);
  expect([free,rest,approved,waiting].map(r=>overtimeDateSelectable(r,false))).toEqual([true,true,false,false]);
 });
 it('one date alone keeps the single application: ticked whatever the day is, and an approved plan leaves the decision to the request',()=>{
  const rest=row('2026-06-07',{check:{state:'optional',reason:'restDay'}}),approved=row('2026-06-02',{check:{state:'blocked',reason:'overtimeApproved'}}),waiting=row('2026-06-03',{check:{state:'blocked',reason:'overtimeWaiting'}});
  expect([rest,approved,waiting].map(r=>overtimeDateTickedAtFirst(r,true))).toEqual([true,true,false]);
 });
 it('what the person saw changes with the day type, the shift, its hours and leave, and with nothing else',()=>{
  const base=row('2026-06-01'),seen=overtimeDateSeen(base);
  for(const over of [{kind:'rest_day' as const},{shiftCode:'LATE'},{shiftStart:'09:00'},{shiftEnd:'18:00'},{onLeave:true}])expect(overtimeDateSeen({...base,...over})).not.toBe(seen);
  expect(overtimeDateSeen({...base,date:'2026-06-02',payrollClosed:true,shiftName:'Renamed'} as OvertimeApplicationRow)).toBe(seen);
 });
});

describe('the range',()=>{
 it('14 dates are one application and 15 are not',()=>{
  expect(OVERTIME_APPLICATION_MAX_DATES).toBe(14);
  const fourteen=overtimeApplicationDates('2026-02-20','2026-03-05');
  expect(fourteen).toHaveLength(14);
  expect(fourteen?.slice(8,10)).toEqual(['2026-02-28','2026-03-01']);
  expect(overtimeApplicationDates('2026-02-20','2026-03-06')).toBeNull();
  expect(overtimeApplicationDates('2026-02-20','2026-02-20')).toEqual(['2026-02-20']);
 });
 it('refuses a last date before the first, a date that does not exist and a very long range without walking it',()=>{
  expect(overtimeApplicationDates('2026-06-02','2026-06-01')).toBeNull();
  expect(overtimeApplicationDates('2026-02-29','2026-03-01')).toBeNull();
  expect(overtimeApplicationDates('0001-01-01','9999-12-31')).toBeNull();
 });
});

describe('the times of a date',()=>{
 const day=row('2026-06-01'),late=row('2026-06-02',{shiftEnd:'19:30'}),rest=row('2026-06-07',{kind:'rest_day',shiftEnd:null,check:{state:'optional',reason:'restDay'}});
 it('the start above the table is the first ticked working day\'s shift end',()=>{
  expect(overtimeStartPrefill([rest,late,day])).toBe('19:30');
  expect(overtimeStartPrefill([row('2026-06-01',{check:{state:'blocked',reason:'tooLate'}}),late])).toBe('19:30');
  // Nothing starts ticked: the first working day still gives a start. No working day at all gives none.
  expect(overtimeStartPrefill([row('2026-06-01',{check:{state:'blocked',reason:'tooLate'}}),rest])).toBe('17:30');
  expect(overtimeStartPrefill([rest])).toBe('');
 });
 it('an untouched start follows each date\'s own shift and keeps the chosen number of hours',()=>{
  const typed={start:null,end:'20:00'};
  expect(overtimeTimesFor(day,typed,'17:30')).toEqual({start:'17:30',end:'20:00'});
  expect(overtimeTimesFor(late,typed,'17:30')).toEqual({start:'19:30',end:'22:00'});
  expect(overtimeTimesFor(rest,typed,'17:30')).toEqual({start:'17:30',end:'20:00'});
  expect(overtimeTimesFor(row('2026-06-03',{shiftEnd:'23:00'}),typed,'17:30')).toEqual({start:'23:00',end:'01:30'});
 });
 it('a typed start is used for every date, and a change on the date itself wins',()=>{
  const typed={start:'18:00',end:'20:00'};
  expect(overtimeTimesFor(late,typed,'17:30')).toEqual({start:'18:00',end:'20:00'});
  expect(overtimeTimesFor(late,typed,'17:30',{end:'21:15'})).toEqual({start:'18:00',end:'21:15'});
  expect(overtimeTimesFor(late,typed,'17:30',{start:'20:00'})).toEqual({start:'20:00',end:'22:00'});
  expect(overtimeTimesFor(late,{start:null,end:''},'17:30')).toEqual({start:'19:30',end:''});
 });
 it('an end before the start is the next day; hours after a night shift belong to the morning after',()=>{
  expect(positionedOvertime({start:'22:00',end:'02:00'},{start:'08:30',end:'17:30'})).toEqual({from:1320,to:1560});
  expect(positionedOvertime({start:'07:00',end:'09:00'},{start:'22:00',end:'07:00'})).toEqual({from:1440+420,to:1440+540});
  expect(positionedOvertime({start:'20:00',end:'22:00'},{start:'22:00',end:'07:00'})).toEqual({from:1200,to:1320});
  expect(positionedOvertime({start:'20:00',end:'20:00'},{start:null,end:null})).toBeNull();
  expect(positionedOvertime({start:'',end:'20:00'},{start:null,end:null})).toBeNull();
 });
});

describe('running into the next date',()=>{
 const day=row('2026-06-01');
 it('says so when the window reaches the next shift, and not when it ends as that shift starts',()=>{
  expect(overtimeOverlap(day,{start:'17:30',end:'08:30'})).toBeNull();
  expect(overtimeOverlap(day,{start:'17:30',end:'08:31'})).toBe('nextShift');
  expect(overtimeOverlap({...day,nextShiftStart:null},{start:'17:30',end:'09:30'})).toBeNull();
 });
 it('says so for an application already filed for the next date, and for the times chosen for it in this form',()=>{
  const open={...day,nextShiftStart:null};
  expect(overtimeOverlap({...open,nextPlanStart:1440+60},{start:'22:00',end:'01:30'})).toBe('nextPlan');
  expect(overtimeOverlap({...open,nextPlanStart:1440+60},{start:'22:00',end:'01:00'})).toBeNull();
  const next={window:{start:'01:00',end:'03:00'},shift:{start:null,end:null}};
  expect(overtimeOverlap(open,{start:'22:00',end:'02:00'},next)).toBe('nextPlan');
  expect(overtimeOverlap(open,{start:'22:00',end:'02:00'})).toBeNull();
 });
});

describe('what a form may post',()=>{
 const one=(date:string,over:Record<string,unknown>={})=>({date,start:'17:30',end:'20:00',seen:'workday|DAY|08:30|17:30|',...over});
 const post=(value:unknown)=>parseOvertimeApplicationDates(JSON.stringify(value));
 it('reads exactly what this form sends',()=>{
  expect(post([one('2026-06-01'),one('2026-06-03')])).toEqual([one('2026-06-01'),one('2026-06-03')]);
 });
 it('refuses anything else: not JSON, no date, twice the same date, out of order, too many, another field, a date that does not exist, dates too far apart',()=>{
  const days=(n:number)=>Array.from({length:n},(_,i)=>one(`2026-06-${String(i+1).padStart(2,'0')}`));
  expect(post(days(14))).toHaveLength(14);
  for(const bad of [[],{},null,'x',[null],['2026-06-01'],[one('2026-06-01'),one('2026-06-01')],[one('2026-06-02'),one('2026-06-01')],days(15),
   [one('2026-06-01',{employmentId:'someone'})],[{date:'2026-06-01',start:'17:30',end:'20:00'}],[one('2026-02-30')],[one('2026-06-01'),one('2026-06-15')],
   [one('2026-06-01',{start:5})],[one('2026-06-01',{seen:'x'.repeat(301)})]])expect(post(bad),JSON.stringify(bad)?.slice(0,80)).toBeNull();
  for(const raw of [undefined,null,'','{','['.repeat(9000),new Blob(['[]'])])expect(parseOvertimeApplicationDates(raw)).toBeNull();
 });
});
