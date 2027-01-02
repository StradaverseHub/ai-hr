/** Board 77cc26d7, step 2 — Close Attendance without a database: what a close stores of a date, what keeps an employee open, the status of
 * a range and the difference between two closes. Every expected value is written by hand. */
import {describe,expect,it} from 'vitest';
import {acceptedClocks,blockingItems,closeCheckGroup,closeDifferences,closePeriodOf,closeRangeProblem,closeStatus,closedDaysOf,onlyMissingClocks,type ClosedDay,type ClosedLine,type CloseOpenItem} from '../lib/attendance-close';
import {decidePayrollPermission} from '../lib/payroll-permissions';
import {FULL,HIDDEN,REFUSED,result} from './helpers/attendance-pay-data';

describe('the range of a close',()=>{
 const today='2026-06-10';
 it('is 1 to 31 days that are over',()=>{
  expect(closeRangeProblem('2026-05-01','2026-05-31',today)).toBeNull();expect(closeRangeProblem('2026-06-09','2026-06-09',today)).toBeNull();
  expect(closeRangeProblem('2026-05-10','2026-06-09',today)).toBeNull();
  expect(closeRangeProblem('2026-05-09','2026-06-09',today)).toMatch(/31/);
  expect(closeRangeProblem('2026-06-10','2026-06-10',today)).toMatch(/after the date is over/);expect(closeRangeProblem('2026-06-09','2026-06-10',today)).toMatch(/after the date is over/);
  expect(closeRangeProblem('2026-05-02','2026-05-01',today)).toMatch(/before the first/);
  for(const bad of ['','2026-02-30','yesterday',"2026-05-01'"])expect(closeRangeProblem(bad,'2026-05-31',today),bad).toBe('Choose the first and the last date.');
 });
});

describe('the dates the page offers to close',()=>{
 const today='2026-06-10',month={start:'2026-05-01',end:'2026-05-31'},period=(p:Partial<Parameters<typeof closePeriodOf>[0]>)=>closePeriodOf({overtime:month,attendance:month,...p},today);
 it('are the cut-off periods of overtime and attendance, inside the dates HR chose, up to yesterday',()=>{
  expect(period({})).toEqual({from:'2026-05-01',to:'2026-05-31'});
  expect(period({overtime:{start:'2026-04-26',end:'2026-05-25'},attendance:{start:'2026-04-26',end:'2026-05-25'}})).toEqual({from:'2026-04-26',to:'2026-05-25'});
  expect(period({from:'2026-05-04',to:'2026-05-08'})).toEqual({from:'2026-05-04',to:'2026-05-08'});expect(period({from:'2026-05-20'})).toEqual({from:'2026-05-20',to:'2026-05-31'});
  // A period that is not over: up to yesterday.
  const june={start:'2026-06-01',end:'2026-06-30'};expect(period({overtime:june,attendance:june})).toEqual({from:'2026-06-01',to:'2026-06-09'});
 });
 it('or the reason why there are none',()=>{
  const july={start:'2026-07-01',end:'2026-07-31'};expect(period({overtime:july,attendance:july})).toEqual({problem:'not_over',from:'2026-07-01'});
  // Two cut-offs make one range that is too long: HR chooses a part of it.
  const apart={overtime:{start:'2026-04-16',end:'2026-05-15'},attendance:{start:'2026-04-26',end:'2026-05-25'}};
  expect(period(apart)).toEqual({problem:'too_long',from:'2026-04-16',to:'2026-05-25',days:40});expect(period({...apart,from:'2026-04-26'})).toEqual({from:'2026-04-26',to:'2026-05-25'});
  // Companies with different periods: only dates that HR chose, both of them.
  for(const one of [{attendance:null},{overtime:null},{attendance:null,from:'2026-05-04'}])expect(period(one)).toEqual({problem:'companies_differ'});
  expect(period({overtime:null,from:'2026-05-04',to:'2026-05-08'})).toEqual({from:'2026-05-04',to:'2026-05-08'});
 });
});

const included=()=>'included' as const;
describe('what a date gives to the close',()=>{
 const dates=['2026-05-04','2026-05-05','2026-05-06','2026-05-08'];
 it('keeps the reader\'s own lines without allowances, the recorded day, and a date with nothing as a full answer',()=>{
  const {days,open}=closedDaysOf({dates,results:[{...FULL,overtimeDays:FULL.overtimeDays.filter(day=>day.state==='counted')}],payrollOf:included,recorded:()=>null});
  expect(open).toEqual([]);
  expect(days.map(day=>[day.date,day.lateIn,day.earlyOut,day.absent,day.lines.map(line=>line.key)])).toEqual([['2026-05-04',10,15,false,['ot1','late','pr']],['2026-05-05',0,0,false,['ot2','pr2']],['2026-05-06',0,0,true,['abs']],['2026-05-08',0,0,false,[]]]);
  expect(days[0].overtime).toEqual([{kind:'pattern',minutes:{numerator:'120',denominator:'1'},state:'counted'}]);
  // The line is the reader's line, field by field, with the payroll month it belongs to; where it was sent is not part of the result.
  const line=FULL.lines.find(one=>one.key==='late')!,kept=days[0].lines[1];
  expect(kept).toEqual({key:'late',category:'late_early',payMonth:'2026-05',payItem:line.payItem,payItemState:'known',effect:'deduction',inputType:'quantity',quantity:'25',unit:'minutes',amount:line.amount,source:line.source});
  expect(days[0].lines[2].unrounded).toBe(9.895833);
 });
 it('overtime that waits, overtime that was refused and a figure the reader may not see keep the employee open',()=>{
  const waiting=closedDaysOf({dates:['2026-05-07'],results:[FULL],payrollOf:included,recorded:()=>null});
  expect(waiting.open).toEqual([{kind:'overtime_waiting',date:'2026-05-07'}]);expect(waiting.days[0].overtime).toEqual([]);
  const refused=closedDaysOf({dates:['2026-05-11','2026-05-12'],results:[REFUSED],payrollOf:included,recorded:()=>null});
  expect(refused.open).toEqual([{kind:'no_figure',date:'2026-05-11',reason:'leaveUnknown'},{kind:'no_figure',date:'2026-05-12',reason:'overtimeRefused'}]);
  // A refusal of another date is not about the dates that are asked.
  expect(closedDaysOf({dates:['2026-05-13'],results:[REFUSED],payrollOf:included,recorded:()=>null}).open).toEqual([]);
  const hidden=closedDaysOf({dates:['2026-05-08'],results:[HIDDEN],payrollOf:included,recorded:()=>null});
  expect(hidden.open).toEqual([{kind:'no_figure',date:null,reason:'payHidden'}]);expect(hidden.days[0].lines.every(line=>line.category!=='overtime'||line.payItemState==='payroll')).toBe(true);
 });
 it('a date Payroll does not read takes what was recorded from the day itself; one that no month takes is an open item',()=>{
  const recorded=(date:string)=>({date,lateIn:7,earlyOut:0,absent:false}),none=result({recordedDays:[],overtimeDays:[],lines:[]});
  expect(closedDaysOf({dates:['2026-05-20'],results:[none],payrollOf:()=>'excluded',recorded})).toEqual({open:[],days:[{date:'2026-05-20',lateIn:7,earlyOut:0,absent:false,overtime:[],payroll:'excluded',lines:[]}]});
  expect(closedDaysOf({dates:['2026-05-20'],results:[],payrollOf:()=>'left',recorded}).days[0].payroll).toBe('left');
  expect(closedDaysOf({dates:['2026-05-20'],results:[none],payrollOf:()=>null,recorded}).open).toEqual([{kind:'no_payroll_month',date:'2026-05-20'}]);
  // Read by Payroll: what the reader recorded, not the other source.
  expect(closedDaysOf({dates:['2026-05-20'],results:[none],payrollOf:included,recorded}).days[0].lateIn).toBe(0);
 });
});

describe('who can be closed, and the status of a range',()=>{
 const missing:CloseOpenItem={kind:'missing_clock',date:'2026-05-05',side:'out'},request:CloseOpenItem={kind:'request_waiting',date:'2026-05-06',overtime:false};
 it('only a missing clocking can be accepted, for its own date and employee and with a remark',()=>{
  const accept=(remark:string,date='2026-05-05',employmentId='e1')=>acceptedClocks([{employmentId,date,remark}]);
  expect(blockingItems('e1',[missing],accept('Left early'))).toEqual([]);expect(blockingItems('e1',[missing],accept('  '))).toEqual([missing]);
  expect(blockingItems('e1',[missing],accept('Left early','2026-05-06'))).toEqual([missing]);expect(blockingItems('e1',[missing],accept('Left early','2026-05-05','e2'))).toEqual([missing]);
  expect(blockingItems('e1',[missing,request],accept('Left early'))).toEqual([request]);expect(blockingItems('e1',[request],accept('Left early','2026-05-06'))).toEqual([request]);
  expect([onlyMissingClocks([]),onlyMissingClocks([missing]),onlyMissingClocks([missing,request])]).toEqual([true,true,false]);
  const figure:CloseOpenItem={kind:'no_figure',date:null,reason:'payHidden'};
  expect([[],[missing],[missing,figure],[missing,figure,request]].map(items=>closeCheckGroup(items as CloseOpenItem[]))).toEqual(['ready','clock','other','waiting']);
 });
 it('Open, Pending Closing, Closed and Unlocked',()=>{
  expect(closeStatus({days:31,closed:31,unlocked:0,waiting:0})).toBe('closed');expect(closeStatus({days:31,closed:30,unlocked:1,waiting:2})).toBe('unlocked');
  expect(closeStatus({days:31,closed:30,unlocked:0,waiting:0})).toBe('open');expect(closeStatus({days:31,closed:30,unlocked:0,waiting:1})).toBe('pending');
  expect(closeStatus({days:31,closed:0,unlocked:0,waiting:0})).toBe('open');expect(closeStatus({days:0,closed:0,unlocked:0,waiting:0})).toBe('open');
 });
 it('closing is for HR Admin and Super Admin, unlocking for Super Admin only, and a company can decide otherwise (D1)',()=>{
  const may=(key:'attendance.close'|'attendance.unlock',role:string,overrides:{role:string;allowed:boolean;companyScoped:boolean}[]=[])=>decidePayrollPermission({key,callerRoles:[role],overrides:overrides as never});
  expect(['hr_admin','super_admin','payroll_partner','manager','employee'].map(role=>[role,may('attendance.close',role),may('attendance.unlock',role)])).toEqual([
   ['hr_admin',true,false],['super_admin',true,true],['payroll_partner',false,false],['manager',false,false],['employee',false,false]]);
  expect(may('attendance.unlock','hr_admin',[{role:'hr_admin',allowed:true,companyScoped:true}])).toBe(true);
  expect(may('attendance.close','hr_admin',[{role:'hr_admin',allowed:true,companyScoped:false},{role:'hr_admin',allowed:false,companyScoped:true}])).toBe(false);
 });
});

describe('what changed between two closes of a date',()=>{
 const line=(over:Partial<ClosedLine>={}):ClosedLine=>({key:'k',category:'overtime',payMonth:'2026-05',payItem:{id:'i-ot',code:'OT1.5',name:'Normal Overtime'},payItemState:'known',effect:'earning',inputType:'quantity',quantity:'2',unit:'hours',amount:{state:'priced_at_payroll'},
  source:{kind:'overtime_pattern',sourceId:'s1',calculationId:'c1',approval:'approved',approvedOn:null,pattern:null},...over});
 const day=(over:Partial<ClosedDay>={}):ClosedDay=>({date:'2026-05-04',lateIn:0,earlyOut:0,absent:false,overtime:[{kind:'pattern',minutes:{numerator:'120',denominator:'1'},state:'counted'}],payroll:'included',lines:[line()],...over});
 it('overtime from 2.00 to 3.00 hours, and the line with it',()=>{
  const after=day({overtime:[{kind:'pattern',minutes:{numerator:'180',denominator:'1'},state:'counted'}],lines:[line({key:'other',quantity:'3',source:{kind:'overtime_pattern',sourceId:'s1',calculationId:'c2',approval:'approved',approvedOn:null,pattern:null}})]});
  const figure=(quantity:string)=>({quantity,unit:'hours',amount:{state:'priced_at_payroll'},payMonth:'2026-05'});
  expect(closeDifferences(day(),after)).toEqual([{kind:'overtime',from:'2.00',to:'3.00'},{kind:'line',category:'overtime',item:'Normal Overtime',from:[figure('2')],to:[figure('3')]}]);
 });
 it('says nothing for the same figures under another calculation, and names late, early, absent, payroll and a line that is gone',()=>{
  expect(closeDifferences(day(),day({lines:[line({key:'again',source:{kind:'overtime_pattern',sourceId:'s1',calculationId:'c9',approval:'notRequired',approvedOn:null,pattern:null}})]}))).toEqual([]);
  // Overtime that does not count is not overtime of the day.
  expect(closeDifferences(day({lines:[]}),day({lines:[],overtime:[{kind:'pattern',minutes:{numerator:'120',denominator:'1'},state:'rejected'}]}))).toEqual([{kind:'overtime',from:'2.00',to:'0.00'}]);
  expect(closeDifferences(day(),day({lateIn:5,earlyOut:3,absent:true,payroll:'excluded',lines:[]}))).toEqual([{kind:'late_in',from:0,to:5},{kind:'early_out',from:0,to:3},{kind:'absent',from:false,to:true},{kind:'payroll',from:'included',to:'excluded'},
   {kind:'line',category:'overtime',item:'Normal Overtime',from:[{quantity:'2',unit:'hours',amount:{state:'priced_at_payroll'},payMonth:'2026-05'}],to:[]}]);
 });
});
