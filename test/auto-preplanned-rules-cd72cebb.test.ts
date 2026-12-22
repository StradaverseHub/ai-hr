/** Board cd72cebb — Auto Pre-Planned Overtime: the pure rules (lib/auto-preplanned-overtime.ts). Which setting applies on a
 * date, and the one decision the background job takes for one employee and one day. No database. */
import {describe,expect,it} from 'vitest';
import {AUTO_PREPLANNED_HORIZON_DAYS,AUTO_PREPLANNED_WITHDRAWALS,autoOvertimeOn,autoPlanAction,autoPreplannedReason,autoPreplannedWithdrawalCause,autoPreplannedWithdrawalReason,
 isAutoPreplannedRunResult,mayWaitSideBySide,type AutoOvertimeRevision,type AutoPlanDay,type AutoPlanRow} from '../lib/auto-preplanned-overtime';

const DAY='00000000-0000-4000-8000-00000000000a',NIGHT='00000000-0000-4000-8000-00000000000b';
const on=(revision:number,effectiveFrom:string,startTime='16:00',endTime='19:00'):AutoOvertimeRevision=>({revision,effectiveFrom,enabled:true,startTime,endTime});
const off=(revision:number,effectiveFrom:string):AutoOvertimeRevision=>({revision,effectiveFrom,enabled:false,startTime:null,endTime:null});
const day=(over:Partial<AutoPlanDay>={}):AutoPlanDay=>({proven:true,working:true,employed:true,onLeave:false,shiftId:DAY,setting:on(1,'2027-02-01'),...over});
const auto=(over:Partial<AutoPlanRow>={}):AutoPlanRow=>({id:'auto',autoShiftId:DAY,status:'pending',overtimeOnly:true,overtime:true,startTime:'16:00',endTime:'19:00',cancellationReason:null,...over});
const own=(over:Partial<AutoPlanRow>={}):AutoPlanRow=>auto({id:'own',autoShiftId:null,...over});
const NONE={kind:'none'};

describe('the setting in force on a date',()=>{
 it('is the highest revision that has started, so a later save wins from its own date onwards only',()=>{
  const rows=[on(1,'2027-02-01'),on(2,'2027-02-10','17:00','20:00'),off(3,'2027-02-20')];
  expect(autoOvertimeOn(rows,'2027-01-31')).toBeNull();
  expect(autoOvertimeOn(rows,'2027-02-09')?.startTime).toBe('16:00');
  expect(autoOvertimeOn(rows,'2027-02-10')?.startTime).toBe('17:00');
  expect(autoOvertimeOn(rows,'2027-02-20')?.enabled).toBe(false);
 });
 it('a later save with an earlier start replaces what was planned after it',()=>{
  const rows=[on(1,'2027-02-20'),off(2,'2027-02-05')];
  expect(autoOvertimeOn(rows,'2027-02-25')?.enabled).toBe(false);
 });
});

describe('creating',()=>{
 it('plans a working day on the shift; an end earlier than the start is the next day',()=>{
  expect(autoPlanAction(day(),[])).toEqual({kind:'create',shiftId:DAY,startTime:'16:00',endTime:'19:00',minutes:180});
  expect(autoPlanAction(day({setting:on(1,'2027-02-01','22:00','02:00')}),[])).toMatchObject({kind:'create',minutes:240});
 });
 it.each([
  ['a rest day, off day or holiday',day({working:false})],
  ['approved full-day leave',day({onLeave:true})],
  ['a date outside employment',day({employed:false,working:false})],
  ['an unknown employer',day({proven:false})],
  ['a day without a shift',day({shiftId:null,setting:null})],
  ['a shift without the setting',day({setting:null})],
  ['a setting that is off',day({setting:off(2,'2027-02-01')})],
 ])('makes no plan on %s',(_,facts)=>{expect(autoPlanAction(facts,[])).toEqual(NONE);});
 it('never plans over the employee\'s own plan, whatever its status except withdrawn',()=>{
  for(const status of ['pending','approved','rejected'] as const)expect(autoPlanAction(day(),[own({status})]),status).toEqual(NONE);
  expect(autoPlanAction(day(),[own({status:'cancelled',cancellationReason:'Changed my mind'})])).toMatchObject({kind:'create'});
 });
 it('plans beside a clock correction, waiting or decided, and waits for a correction that asks for overtime itself',()=>{
  const correction=(over:Partial<AutoPlanRow>={})=>own({overtimeOnly:false,overtime:false,startTime:null,endTime:null,...over});
  for(const status of ['pending','approved','rejected'] as const)expect(autoPlanAction(day(),[correction({status})]),status).toMatchObject({kind:'create'});
  expect(autoPlanAction(day(),[correction({overtime:true})])).toEqual(NONE);
  expect(autoPlanAction(day(),[correction({overtime:true,status:'approved'})])).toMatchObject({kind:'create'});
 });
 it('two requests wait side by side only when one is an auto plan and the other asks for no overtime',()=>{
  const plan={auto:true,overtime:true},ownPlan={auto:false,overtime:true},clock={auto:false,overtime:false};
  expect([mayWaitSideBySide(plan,clock),mayWaitSideBySide(clock,plan)]).toEqual([true,true]);
  for(const [a,z] of [[plan,plan],[plan,ownPlan],[ownPlan,plan],[ownPlan,clock],[clock,ownPlan],[clock,clock],[ownPlan,ownPlan]] as const)expect(mayWaitSideBySide(a,z)).toBe(false);
 });
 it('never files again a date a person withdrew or rejected, and does after its own withdrawal',()=>{
  expect(autoPlanAction(day(),[auto({status:'cancelled',cancellationReason:null})])).toEqual(NONE);
  expect(autoPlanAction(day(),[auto({status:'cancelled',cancellationReason:'Not needed'})])).toEqual(NONE);
  expect(autoPlanAction(day(),[auto({status:'rejected'})])).toEqual(NONE);
  for(const cause of AUTO_PREPLANNED_WITHDRAWALS)
   expect(autoPlanAction(day(),[auto({status:'cancelled',cancellationReason:autoPreplannedWithdrawalReason(cause)})]),cause).toMatchObject({kind:'create'});
 });
});

describe('withdrawing',()=>{
 it.each([
  ['timeChanged',day({setting:on(2,'2027-02-01','17:00','20:00')})],
  ['shiftChanged',day({shiftId:NIGHT,setting:null})],
  ['dayChanged',day({working:false})],
  ['onLeave',day({onLeave:true})],
  ['notEmployed',day({employed:false,working:false})],
 ] as const)('gives the cause %s',(cause,facts)=>{
  expect(autoPlanAction(facts,[auto()])).toEqual({kind:'withdraw',id:'auto',cause,startTime:'16:00'});
 });
 it('keeps approved and rejected plans, plans of a setting that was switched off, and everything when the employer is unknown',()=>{
  const changed=day({shiftId:NIGHT,setting:null,working:false,onLeave:true});
  expect(autoPlanAction(changed,[auto({status:'approved'})])).toEqual(NONE);
  expect(autoPlanAction(changed,[auto({status:'rejected'})])).toEqual(NONE);
  expect(autoPlanAction(day({setting:off(2,'2027-02-01')}),[auto()])).toEqual(NONE);
  expect(autoPlanAction(day({setting:null}),[auto()])).toEqual(NONE);
  expect(autoPlanAction(day({proven:false,employed:false,working:false}),[auto()])).toEqual(NONE);
 });
 it('leaves a plan that already matches alone, and never touches the employee\'s own',()=>{
  expect(autoPlanAction(day(),[auto()])).toEqual(NONE);
  expect(autoPlanAction(day({working:false}),[own()])).toEqual(NONE);
 });
});

describe('stored words',()=>{
 it('recognises only its own withdrawal reasons',()=>{
  expect(autoPreplannedWithdrawalCause('auto-preplanned:timeChanged')).toBe('timeChanged');
  expect(autoPreplannedWithdrawalCause('auto-preplanned:somethingElse')).toBeNull();
  expect(autoPreplannedWithdrawalCause('Changed my mind')).toBeNull();
  expect(autoPreplannedWithdrawalCause(null)).toBeNull();
 });
 it('names the shift in the plan\'s reason and keeps the 14-day window',()=>{
  expect(autoPreplannedReason('DAY ','Day shift')).toBe('Auto pre-planned overtime (DAY)');
  expect(autoPreplannedReason(null,'Day shift')).toBe('Auto pre-planned overtime (Day shift)');
  expect(AUTO_PREPLANNED_HORIZON_DAYS).toBe(14);
  expect(isAutoPreplannedRunResult(null)).toBe(false);
  expect(isAutoPreplannedRunResult({from:'2027-02-01',created:3,refusals:[]})).toBe(true);
 });
});
