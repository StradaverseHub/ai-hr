/** Board cd72cebb — Auto Pre-Planned Overtime: the pure rules (lib/auto-preplanned-overtime.ts). Which setting applies on a
 * date, and the one decision the background job takes for one employee and one day. No database. */
import {describe,expect,it} from 'vitest';
import {AUTO_PREPLANNED_HORIZON_DAYS,AUTO_PREPLANNED_WITHDRAWALS,autoOvertimeOn,autoPlanAction,autoPreplannedCause,autoPreplannedReason,autoPreplannedWithdrawalCause,autoPreplannedWithdrawalReason,
 isAutoPreplannedRunResult,mayWaitSideBySide,outdatedPlanLeft,type AutoOvertimeRevision,type AutoPlanDay,type AutoPlanRow} from '../lib/auto-preplanned-overtime';

const DAY='00000000-0000-4000-8000-00000000000a',NIGHT='00000000-0000-4000-8000-00000000000b';
const on=(revision:number,effectiveFrom:string,startTime='16:00',endTime='19:00'):AutoOvertimeRevision=>({revision,effectiveFrom,enabled:true,startTime,endTime});
const off=(revision:number,effectiveFrom:string):AutoOvertimeRevision=>({revision,effectiveFrom,enabled:false,startTime:null,endTime:null});
const HERE='00000000-0000-4000-8000-0000000000c1',THERE='00000000-0000-4000-8000-0000000000c2',RULES={companyId:HERE,revisionId:'rev-1'};
const day=(over:Partial<AutoPlanDay>={}):AutoPlanDay=>({proven:true,working:true,employed:true,onLeave:false,shiftId:DAY,setting:on(1,'2027-02-01'),rules:RULES,...over});
const auto=(over:Partial<AutoPlanRow>={}):AutoPlanRow=>({id:'auto',autoShiftId:DAY,status:'pending',overtimeOnly:true,overtime:true,startTime:'16:00',endTime:'19:00',cancellationReason:null,outdatedWhenWithdrawn:false,filedUnder:RULES,...over});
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

describe('after a person withdrew an approved plan that was out of date',()=>{
 const gone=(over:Partial<AutoPlanRow>={})=>auto({status:'cancelled',cancellationReason:'Out of date',outdatedWhenWithdrawn:true,filedUnder:{companyId:HERE,revisionId:'rev-0'},...over});
 it('files the date again while its start is still ahead, whatever reason the person typed',()=>{
  for(const cancellationReason of ['Out of date',null,'auto-preplanned:timeChanged'])
   expect(autoPlanAction(day(),[gone({cancellationReason})]),String(cancellationReason)).toEqual({kind:'create',shiftId:DAY,startTime:'16:00',endTime:'19:00',minutes:180});
  expect(autoPlanAction(day(),[gone()],()=>false),'its start has passed').toEqual(NONE);
 });
 it('with the setting switched off since, files the times that plan had; not on another shift',()=>{
  const facts=day({setting:off(2,'2027-02-01')});
  expect(autoPlanAction(facts,[gone({startTime:'16:30',endTime:'18:00'})])).toEqual({kind:'create',shiftId:DAY,startTime:'16:30',endTime:'18:00',minutes:90});
  expect(autoPlanAction({...facts,shiftId:NIGHT},[gone()])).toEqual(NONE);
 });
 it('not beside the employee\'s own plan, nor on a date they are not due to work',()=>{
  expect(autoPlanAction(day(),[gone(),own()])).toEqual(NONE);
  for(const facts of [day({working:false}),day({onLeave:true}),day({employed:false}),day({proven:false})])expect(autoPlanAction(facts,[gone()])).toEqual(NONE);
 });
 it('and not once a person withdraws the new plan too, which was not out of date',()=>{
  expect(autoPlanAction(day(),[gone(),auto({id:'second',status:'cancelled',cancellationReason:'Not needed'})])).toEqual(NONE);
  expect(autoPlanAction(day(),[gone(),auto({id:'second',status:'rejected'})])).toEqual(NONE);
 });
});

describe('withdrawing',()=>{
 it.each([
  ['shiftChanged',day({shiftId:NIGHT,setting:null})],
  ['dayChanged',day({working:false})],
  ['onLeave',day({onLeave:true})],
  ['notEmployed',day({employed:false,working:false})],
 ] as const)('gives the cause %s',(cause,facts)=>{
  expect(autoPlanAction(facts,[auto()])).toEqual({kind:'withdraw',id:'auto',cause});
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

describe('replacing',()=>{
 const later=day({setting:on(2,'2027-02-01','17:00','20:00')}),earlier=day({setting:on(2,'2027-02-01','14:00','15:00')});
 it('files a changed time in one move',()=>{
  expect(autoPlanAction(later,[auto()])).toEqual({kind:'replace',id:'auto',cause:'timeChanged',shiftId:DAY,startTime:'17:00',endTime:'20:00',minutes:180});
 });
 it('on the day itself never leaves the date without a plan: a new start that has passed keeps the old plan',()=>{
  const at=(now:string)=>(start:string)=>start>now;
  expect(autoPlanAction(earlier,[auto()],at('13:00'))).toMatchObject({kind:'replace',startTime:'14:00'});
  expect(autoPlanAction(earlier,[auto()],at('14:30')),'14:00 has passed, 16:00 is still to come').toEqual(NONE);
  expect(autoPlanAction(later,[auto()],at('16:30')),'the old plan has started').toEqual(NONE);
  expect(autoPlanAction(day(),[],at('16:30')),'no plan is made for a time that has passed').toEqual(NONE);
 });
 it.each([
  ['settingChanged',{companyId:HERE,revisionId:'rev-2'}],
  ['settingChanged',{companyId:HERE,revisionId:null}],
  ['companyChanged',{companyId:THERE,revisionId:'rev-1'}],
 ] as const)('files again a waiting plan bound to other rules: %s',(cause,rules)=>{
  expect(autoPlanAction(day({rules}),[auto()])).toEqual({kind:'replace',id:'auto',cause,shiftId:DAY,startTime:'16:00',endTime:'19:00',minutes:180});
 });
 it('files again a plan made before the first setting, and leaves one whose rules cannot be told',()=>{
  const before=auto({filedUnder:{companyId:HERE,revisionId:null}});
  expect(autoPlanAction(day(),[before])).toMatchObject({kind:'replace',cause:'settingChanged'});
  expect(autoPlanAction(day({rules:null}),[before])).toEqual(NONE);
  expect(autoPlanAction(day(),[auto({filedUnder:null})])).toEqual(NONE);
 });
 it('a shift that was switched off since keeps its plans: one that is out of date is filed again with its own times',()=>{
  const facts=day({setting:off(2,'2027-02-01'),rules:{companyId:HERE,revisionId:'rev-2'}});
  expect(autoPlanAction(facts,[auto({startTime:'16:30',endTime:'18:00'})])).toEqual({kind:'replace',id:'auto',cause:'settingChanged',shiftId:DAY,startTime:'16:30',endTime:'18:00',minutes:90});
 });
 it('leaves a decided plan to HR and says which ones are out of date',()=>{
  const facts=day({rules:{companyId:HERE,revisionId:'rev-2'}}),ahead=()=>true;
  expect(autoPlanAction(facts,[auto({status:'approved'})])).toEqual(NONE);
  expect(outdatedPlanLeft(facts,[auto({status:'approved'})],ahead)).toMatchObject({id:'auto',outdated:'settingChanged'});
  expect(outdatedPlanLeft(day({rules:{companyId:THERE,revisionId:'rev-1'}}),[auto({status:'approved'})],ahead)).toMatchObject({outdated:'companyChanged'});
  expect(outdatedPlanLeft(facts,[auto()],ahead),'still waiting: the job files it again itself').toBeNull();
  expect(outdatedPlanLeft(facts,[auto()],()=>false),'its time has come').toMatchObject({outdated:'settingChanged',status:'pending'});
  expect(outdatedPlanLeft(facts,[auto({status:'rejected'})],ahead)).toBeNull();
  expect(outdatedPlanLeft(day(),[auto({status:'approved'})],ahead)).toBeNull();
  expect(outdatedPlanLeft(facts,[own({status:'approved'})],ahead)).toBeNull();
 });
});

describe('what counts as the same problem from one night to the next',()=>{
 it('is the employee and the words, not a date, a reference or an Error ID',()=>{
  const first=autoPreplannedCause('one','The payroll for 04-Feb-2027 is closed. Error ID ERR-9F2C');
  expect(autoPreplannedCause('one','The payroll for 05-Feb-2027 is closed. Error ID ERR-77AB')).toBe(first);
  expect(autoPreplannedCause('two','The payroll for 04-Feb-2027 is closed.')).not.toBe(first);
  expect(autoPreplannedCause('one','No approval workflow applies.')).not.toBe(first);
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
