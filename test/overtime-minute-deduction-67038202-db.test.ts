/** Board 67038202 — the Overtime Minute Deduction through the real writers: from the clock to the payslip and to Replacement Credit, what
 * HR, a manager and Payroll read of it afterwards, and who it does not reach.
 *
 *  - Recorded minutes, Payroll's quantity, the payslip and the credit all start from the minutes left after the deduction, and working
 *    the day out again gives the same. No database change was needed for it: the same guards accept the day.
 *  - Payroll's own check of the legal minimum is unchanged, and still refuses a Pay Item that pays too little.
 *  - It starts with the version that has it. Days before its Applies from date, a day already given to Payroll and a Schedule Group
 *    that holds its own rules keep what they had.
 *  - The confirmation that the break is really taken is asked for by the service.
 *  - Actual overtime means what it means on a day that is not switched over, with the same clocks on both.
 * The arithmetic is in overtime-minute-deduction-67038202.test.ts. All names and figures are invented; expected values are worked out by
 * hand beside each case. The shift is 09:00 to 18:00 and the Basic Salary RM 5,000, unless a case says otherwise. */
import {randomUUID} from 'node:crypto';
import {and,eq} from 'drizzle-orm';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as s from '../db/schema';
import {attendanceApplicationDetail} from '../core/attendance-application-history';
import {attendanceForEmploymentsRange,listAttendanceCorrections,requestAttendanceCorrection} from '../core/attendance';
import {readAttendanceBreakdown} from '../core/attendance-breakdown-read';
import {scheduleAttendanceClockPolicy} from '../core/attendance-clock-policy';
import {createAttendanceRule} from '../core/attendance-rule';
import {setReportingLine} from '../core/org';
import {resetProcessedBatch} from '../core/payroll';
import {pendingBatchMoney} from '../core/payroll-view';
import {assignDefaultShift,createShift} from '../core/roster';
import {accrueToil,setToilPolicy} from '../core/toil';
import {setStatutoryProfileMY} from '../localization/my/statutory';
import type {OvertimeCalculationRoundingStep,OvertimeMinuteDeduction,OvertimePatternCalculationRules} from '../lib/overtime-pattern-calculation-rules';
import {createBatch,generatePayslips,readPayrollOvertimePatternCashTx,transferOvertimePatternToPayroll} from '../packs/payroll/service';
import {activateOvertimePatternWithEligibility,calculateOvertimePatternDay,forkOvertimePatternDraft,overtimeRulesSwitchView,ownOvertimeRecords,readOvertimeCalculationTx,refreshOvertimePatternDaysTx,resolveOvertimeToilDurationTx,
 saveOvertimePatternDraft,startOvertimeRulesComparison} from '../packs/attendance/service';
import {recordedAttendanceGroupPolicyTx} from '../packs/attendance/policy-selection';
import {adminCtx,closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,setSetting,type Base} from './harness';
import {configureAttendanceSubmissionFixtures} from './helpers/attendance-submission-fixture';
import {employeeCtx,hireOn,participantApprover} from './helpers/auto-preplanned-fixture';
import {approveBy} from './helpers/auto-preplanned-journey';
import {createPinnedHrDay} from './helpers/pinned-hr-day';
import {ownRestDay} from './helpers/overtime-limit-fixture';
import {PLAIN_RULES,assignPattern,clock,closeMonth,finishJob,insertRevision,moveTo,overtimeEarning,pricedEarning,rulesPattern,rulesWorker,scheduleGroup,versionOne,versionTwo,type FixtureScope} from './helpers/overtime-rules-fixture';

let b:Base,ctx:SessionContext,f:FixtureScope;
const hrDay=createPinnedHrDay(),day=hrDay.day,REASON='Fictional deduction day';
const WITHIN:OvertimeMinuteDeduction={condition:'upTo',minutes:30,upToMinutes:180,breakConfirmed:true};
beforeAll(migrateTestDb);afterAll(closeAll);afterEach(()=>hrDay.release());
beforeEach(async()=>{
 hrDay.pin();await resetDb();b=await seedBase();
 await setModule(b.tenantId,'attendance','active');await setModule(b.tenantId,'payroll','active');await setModule(b.tenantId,'toil','active');await setModule(b.tenantId,'typed_pay_components',null);
 await setSetting(b.tenantId,'payroll.individual_txn_pay_enabled',false);await setSetting(b.tenantId,'payroll.reset_enabled',true);
 ctx=await entitledCtx(b);f={b,ctx,day};
});
/** The first day after the setting starts whose next day is in the same pay month. */
const source=()=>[2,3,4].find(at=>day(at).slice(0,7)===day(at+1).slice(0,7))!;
/** One group on Auto from tomorrow, a pattern that pays by the hour at `rate`, and one worker. */
async function company(p:{deduction?:OvertimeMinuteDeduction;rules?:Partial<OvertimePatternCalculationRules>;rate?:number;version?:1|2;/** Of a working day. */maximum?:number;
 /** What happens before the setting is saved. */first?:(who:{employmentId:string;personId:string})=>Promise<void>}={}){
 const item=await pricedEarning(f,{code:'DEDUCT_H',name:'Fictional overtime by the hour',rule:{kind:'per_hour',rate:p.rate??40}}),ruleId=await scheduleGroup(f,'Fictional deduction group');
 const rules={...PLAIN_RULES,...p.rules,...(p.deduction&&{minuteDeduction:p.deduction})};
 const versionId=await rulesPattern(f,{earningId:item,name:'Fictional deduction pattern',rules,hours:true});
 const policy=p.version===1?versionOne(versionId):versionTwo();if(p.maximum!==undefined)policy.overtime.days.normal.maximumMinutes=p.maximum;
 const start=()=>insertRevision(f,{ruleId,ordinal:1,effectiveFrom:day(1),policy});if(!p.first)await start();
 const employmentId=await rulesWorker(f,ruleId,'Fictional deduction worker');await assignPattern(f,versionId,[employmentId]);
 const [row]=await owner.db.select({personId:s.employment.personId}).from(s.employment).where(eq(s.employment.id,employmentId));
 if(p.first){await p.first({employmentId,personId:row.personId});await start();}
 await setStatutoryProfileMY(ctx,{personId:row.personId,icNumber:'900101011234'});
 return {item,ruleId,versionId,employmentId,personId:row.personId};
}
async function work(employmentId:string,date:string,until:string){await clock(f,employmentId,date,'in','09:00:00');await clock(f,employmentId,date,'out',until);}
const attendanceOf=async(employmentId:string,date:string)=>(await owner.db.select().from(s.attendance).where(and(eq(s.attendance.employmentId,employmentId),eq(s.attendance.attendanceDate,date))))[0];
async function recorded(employmentId:string,date:string){
 const read=await withTenant(ctx,tx=>readOvertimeCalculationTx(tx,ctx,{employmentId,date}));if(!read?.calculation)throw Error('Expected a recorded calculation');
 const lines=await owner.db.select().from(s.attendanceOvertimeLine).where(eq(s.attendanceOvertimeLine.calculationId,read.calculation.id));
 const parts=await owner.db.select().from(s.attendanceOvertimePolicyPart).where(eq(s.attendanceOvertimePolicyPart.calculationId,read.calculation.id));
 const [evidence]=await owner.db.select().from(s.attendanceOvertimeCalculationEvidence).where(eq(s.attendanceOvertimeCalculationEvidence.calculationId,read.calculation.id));
 const mark=((await attendanceOf(employmentId,date)).calcTrace as {overtimePattern?:{minuteDeduction?:unknown}}).overtimePattern;
 return {id:read.calculation.id,revision:read.source.revision,evidence:JSON.stringify(evidence.evidence),mark,
  result:{outcome:read.calculation.outcome,transferable:read.calculation.transferable,minutes:read.calculation.payableNumerator+'/'+read.calculation.payableDenominator,worked:parts.map(part=>part.rawMinutes),
   lines:lines.map(line=>[line.quantityUnit,line.quantityNumerator+'/'+line.quantityDenominator,line.amountMinorUnits])}};
}
const transfer=async(employmentId:string,date:string)=>{
 const at=await recorded(employmentId,date),batch=await createBatch(ctx,{companyId:b.companyId,payPeriod:date.slice(0,7)});
 return {batchId:batch.batchId,sent:transferOvertimePatternToPayroll(ctx,{employmentId,date,expectedCalculationId:at.id,expectedSourceRevision:at.revision,batchId:batch.batchId,reason:REASON})};
};
const payslip=async(batchId:string,employmentId:string)=>{await generatePayslips(ctx,{batchId});return (await owner.db.select().from(s.payslip).where(and(eq(s.payslip.batchId,batchId),eq(s.payslip.employmentId,employmentId))))[0].overtimePay;};
/** A new manager of this employee, signed in: they see the employee's days and have no payroll rights. */
const managerOf=async(employmentId:string)=>{
 const manager=await hireOn(b,null,{name:'Fictional Manager'});
 await setReportingLine(adminCtx(b),{subordinateEmploymentId:employmentId,managerEmploymentId:manager.employmentId,lineType:'administrative',validFrom:day(-100)});
 return employeeCtx(b,manager.personId,'manager');
};
/** The employee's own overtime request, 18:00 to 21:00. */
const ask=async(as:SessionContext,employmentId:string,date:string)=>(await requestAttendanceCorrection(as,{employmentId,date,requestedOtMinutes:180,plannedStartTime:'18:00',plannedEndTime:'21:00',reason:'Fictional overtime',requestKind:'self_overtime'})).correctionId;
const figures=(over:object)=>({condition:'upTo',configured:30,upTo:180,actual:180,eligible:180,breakAlreadyOut:0,deducted:30,result:150,...over});

describe('67038202 · from the clock to the payslip',()=>{
 it('18:00 to 21:00 is 180 minutes, 150 count: 2.5 hours at RM 40 pay RM 100.00, and every recount agrees',async()=>{
  const {employmentId}=await company({deduction:WITHIN}),date=day(source());
  await work(employmentId,date,'21:00:00');
  const first=await recorded(employmentId,date);
  expect(first.result).toEqual({outcome:'ready',transferable:true,minutes:'150/1',worked:[180],lines:[['hours','5/2','0']]});
  expect(first.mark?.minuteDeduction).toEqual(figures({}));
  await calculateOvertimePatternDay(ctx,{employmentId,date,expectedCurrentRevision:first.revision,reason:REASON});
  await withTenant(ctx,tx=>refreshOvertimePatternDaysTx(tx,ctx,[{employmentId,date,reason:REASON}]));
  const again=await recorded(employmentId,date);
  expect([again.result,again.mark?.minuteDeduction]).toEqual([first.result,first.mark?.minuteDeduction]);

  const {batchId,sent}=await transfer(employmentId,date);
  expect((await sent).status).toBe('transferred');
  // The run's details, before it is processed: the amount, and the break taken off with the minutes left.
  const pending=(await pendingBatchMoney(ctx,{batchId})).lines.filter(line=>line.overtimeCash);
  expect(pending.map(line=>[line.overtimeCash!.amountMinorUnits,line.overtimeCash!.minuteDeduction])).toEqual([['10000',{figures:figures({}),payableMinutes:150}]]);
  expect(await payslip(batchId,employmentId)).toBe('100.00');
  // A day that Payroll holds is not worked out again.
  await expect(calculateOvertimePatternDay(ctx,{employmentId,date,expectedCurrentRevision:again.revision,reason:REASON})).rejects.toMatchObject({code:'conflict'});
  await resetProcessedBatch(ctx,{batchId,reason:REASON});
  expect(await payslip(batchId,employmentId),'the open run, worked out again').toBe('100.00');
 },240_000);
 it('one minute more than the limit: 181 minutes stay, and round down to 180, RM 120.00',async()=>{
  const {employmentId}=await company({deduction:WITHIN,rules:{rounding:{mode:'down',step:15}}}),date=day(source());
  await work(employmentId,date,'21:01:00');
  const at=await recorded(employmentId,date);
  expect(at.result).toMatchObject({outcome:'ready',minutes:'180/1',worked:[181],lines:[['hours','3/1','0']]});
  expect(at.mark?.minuteDeduction).toEqual(figures({actual:181,eligible:181,deducted:0,result:181}));
  const {batchId,sent}=await transfer(employmentId,date);await sent;
  expect(await payslip(batchId,employmentId)).toBe('120.00');
 },240_000);
 it('clocked out from 19:00 to 19:20: 10 more come off, and nothing is taken twice',async()=>{
  const {employmentId}=await company({deduction:WITHIN}),date=day(source());
  for(const [direction,time] of [['in','09:00:00'],['out','19:00:00'],['in','19:20:00'],['out','21:00:00']] as const)await clock(f,employmentId,date,direction,time);
  const at=await recorded(employmentId,date);
  // 180 less 20 is 160; less 10 is 150.
  expect(at.result).toMatchObject({outcome:'ready',minutes:'150/1',worked:[160]});
  expect(at.mark?.minuteDeduction).toEqual(figures({actual:160,eligible:160,breakAlreadyOut:20,deducted:10}));
 },180_000);
 /** The minimum is asked up to a Basic Salary of RM 4,000. RM 3,000 / 26 / 8 is RM 14.42 an hour and 1.5 times that RM 21.63: RM 54.09
  * for the 2.5 hours left. For the 3 hours before the break it would be RM 64.90. */
 const lowPaid=async(rate:number)=>{
  const {employmentId}=await company({deduction:WITHIN,rate}),date=day(source());
  await owner.db.update(s.compensation).set({basicSalary:'3000.00'}).where(eq(s.compensation.employmentId,employmentId));
  await work(employmentId,date,'21:00:00');
  expect((await recorded(employmentId,date)).result).toMatchObject({outcome:'ready',minutes:'150/1'});
  return {employmentId,...await transfer(employmentId,date)};
 };
 it('a Pay Item that pays less than the legal minimum is still refused: RM 18 an hour, RM 45.00',async()=>{
  await expect((await lowPaid(18)).sent).rejects.toMatchObject({code:'statutoryFloor'});
 },180_000);
 it('the legal minimum is asked of the minutes left after the break: RM 22 an hour, RM 55.00, is enough',async()=>{
  const {batchId,employmentId,sent}=await lowPaid(22);
  expect((await sent).status).toBe('transferred');expect(await payslip(batchId,employmentId)).toBe('55.00');
 },180_000);
});

describe('67038202 · Replacement Credit',()=>{
 const credit=async(deduction:OvertimeMinuteDeduction|undefined)=>{
  const {employmentId}=await company({deduction}),date=day(source());
  await setToilPolicy(ctx,{companyId:b.companyId,enabled:true,accrualBasis:'hours_worked',expiryDays:90,onExpiry:'convert_to_pay',allowFirstScheduleEligible:false,autoAccrueOnApproval:false,
   carryForwardAtYearEnd:false,employeeRequestEnabled:true,extendedHoursEnabled:true,extendedHalfDayMinutes:150,extendedFullDayMinutes:300,extendedBreakMinutes:30});
  await work(employmentId,date,'21:00:00');
  const duration=await withTenant(ctx,tx=>resolveOvertimeToilDurationTx(tx,ctx,{employmentId,date}));
  await accrueToil(ctx,{employmentId,workedDate:date});
  const [row]=await owner.db.select().from(s.toilAccrual).where(eq(s.toilAccrual.employmentId,employmentId));
  return {duration,credit:[row.daysCredited,row.status]};
 };
 /** Half a day starts at exactly 150 minutes: with two breaks of 30 taken off, 120 would be left and nothing credited. */
 it('a Break after shift end of 30 and a deduction of 30 are one break: 150 minutes, half a day',async()=>{
  const at=await credit(WITHIN);
  expect(at.duration).toMatchObject({kind:'formula',minutes:150,breakTaken:30});expect(at.credit).toEqual(['0.50','active']);
 },180_000);
 it('without the deduction the same day is credited as before: 180 less the 30 of the credit\'s own break',async()=>{
  const at=await credit(undefined);
  expect(at.duration).toMatchObject({kind:'formula',minutes:180});expect(Object.hasOwn(at.duration!,'breakTaken')).toBe(false);expect(at.credit).toEqual(['0.50','active']);
 },180_000);
});

describe('67038202 · who it does not reach',()=>{
 it('days before the Applies from date of the version that has it, also when they are counted again; from that date on it reaches them, also one already applied for',async()=>{
  const {employmentId,personId,versionId}=await company(),before=day(2),after=day(12),asked=day(13);
  await configureAttendanceSubmissionFixtures(b);const approver=await participantApprover(b),id=await ask(await employeeCtx(b,personId),employmentId,asked);
  await work(employmentId,before,'20:00:00');
  const was=await recorded(employmentId,before);
  expect(was.result).toMatchObject({minutes:'120/1'});expect(was.evidence).not.toContain('"minuteDeduction"');expect(JSON.stringify(was.mark)).not.toContain('"minuteDeduction"');

  const [old]=await owner.db.select().from(s.overtimePatternVersion).where(eq(s.overtimePatternVersion.id,versionId)),[pattern]=await owner.db.select().from(s.overtimePattern).where(eq(s.overtimePattern.id,old.patternId));
  const fork=await forkOvertimePatternDraft(ctx,{versionId,expectedPatternRevision:pattern.revision});
  const saved=await saveOvertimePatternDraft(ctx,{patternId:pattern.id,versionId:fork.versionId,expectedRevision:fork.revision,draft:{code:pattern.code!,name:old.name,creationCompanyId:pattern.creationCompanyId!,companyIds:[b.companyId],
   definition:{...old.definition,calculationRules:{...PLAIN_RULES,minuteDeduction:WITHIN}} as never,plannedEligibility:{v:1,criteria:{},employmentIds:[employmentId],priority:100,from:day(10)}}});
  await activateOvertimePatternWithEligibility(ctx,{versionId:saved.versionId,expectedRevision:saved.revision});
  const [kept]=await owner.db.select().from(s.overtimePatternVersion).where(eq(s.overtimePatternVersion.id,versionId));
  expect([kept.digest,JSON.stringify(kept.definition)],'the version in use stays as it was').toEqual([old.digest,JSON.stringify(old.definition)]);

  await calculateOvertimePatternDay(ctx,{employmentId,date:before,expectedCurrentRevision:was.revision,reason:REASON});
  const again=await recorded(employmentId,before);
  expect(again.result).toEqual(was.result);expect(again.evidence).not.toContain('"minuteDeduction"');
  await work(employmentId,after,'20:00:00');
  expect((await recorded(employmentId,after)).result).toMatchObject({minutes:'90/1',worked:[120]});
  // The group took its rules from the pattern when the request was filed, so the version in force on the day decides, not the one of the day it was filed.
  await work(employmentId,asked,'20:00:00');
  expect(await listAttendanceCorrections(approver.ctx,{requestId:id})).toMatchObject([{id,status:'pending',systemOtMinutes:120,minuteDeduction:WITHIN}]);
  expect((await approveBy(approver,id)).status).toBe('approved');
  expect((await recorded(employmentId,asked)).result).toMatchObject({minutes:'90/1',worked:[120]});
 },240_000);
 it('a Schedule Group that holds its own rules, whatever its pattern says',async()=>{
  const {employmentId}=await company({deduction:WITHIN,version:1}),date=day(source());
  await work(employmentId,date,'20:00:00');
  const at=await recorded(employmentId,date);
  expect(at.result.minutes).toBe('120/1');expect(JSON.stringify(at.mark)).not.toContain('"minuteDeduction"');
 },180_000);
 it('the check before a switch-over names it: 120 minutes paid, 90 with the pattern, 30 taken off for a break',async()=>{
  const earningId=await overtimeEarning(f),ruleId=await scheduleGroup(f,'Fictional group to switch');
  const versionId=await rulesPattern(f,{earningId,name:'Fictional pattern to switch to',rules:{...PLAIN_RULES,minuteDeduction:WITHIN}});
  await insertRevision(f,{ruleId,ordinal:1,effectiveFrom:day(1),policy:versionOne(versionId)});
  const employmentId=await rulesWorker(f,ruleId,'Fictional worker to switch');await assignPattern(f,versionId,[employmentId]);
  await work(employmentId,day(2),'20:00:00');
  await closeMonth(f,day(2).slice(0,7),[employmentId]);moveTo(f,130);
  const {jobId}=await startOvertimeRulesComparison(ctx,{companyId:b.companyId,effectiveFrom:day(140)}),job=await finishJob(jobId);
  expect(job,job.error??'').toMatchObject({state:'completed'});
  const report=(await overtimeRulesSwitchView(ctx,b.companyId)).report!;
  expect(report.groups).toMatchObject([{ruleId,patterns:[{state:'different'}]}]);
  // 30 sen a minute: RM 36.00 paid and RM 27.00 with the pattern.
  expect(report.rows).toEqual([expect.objectContaining({employmentId,paidMinutes:120,proposedMinutes:90,paidMinorUnits:3600,proposedMinorUnits:2700,
   days:[expect.objectContaining({date:day(2),paidMinutes:120,proposedMinutes:90,amount:'different',minutesDeducted:30})]})]);
 },240_000);
});

describe('67038202 · the service asks for the confirmation, and only its own administrator may save',()=>{
 it('refuses a deduction without it, or unfinished, in a draft; and a caller of another company or organisation',async()=>{
  const {versionId}=await company({deduction:WITHIN}),[version]=await owner.db.select().from(s.overtimePatternVersion).where(eq(s.overtimePatternVersion.id,versionId));
  const save=(minuteDeduction:unknown,as:SessionContext=ctx)=>saveOvertimePatternDraft(as,{draft:{code:'DEDUCT_'+randomUUID().slice(0,8),name:'Fictional second pattern',creationCompanyId:b.companyId,companyIds:[b.companyId],
   definition:{...version.definition,calculationRules:{...PLAIN_RULES,minuteDeduction}} as never}});
  const count=()=>owner.db.$count(s.overtimePatternVersion),had=await count();
  const {breakConfirmed:_tick,...unconfirmed}=WITHIN;
  for(const wrong of [unconfirmed,{...WITHIN,breakConfirmed:false}])await expect(save(wrong)).rejects.toThrow('Confirm that employees take these minutes as a break and do not work them.');
  for(const wrong of [{...WITHIN,minutes:0},{condition:'upTo',minutes:30,breakConfirmed:true},{...WITHIN,condition:'sometimes'},null])await expect(save(wrong)).rejects.toThrow();
  const [other]=await owner.db.insert(s.company).values({tenantId:b.tenantId,legalName:'Fictional Other Sdn Bhd'}).returning({id:s.company.id});
  const [user]=await owner.db.insert(s.appUser).values({tenantId:b.tenantId,workosUserId:'user_'+randomUUID(),personId:null}).returning({id:s.appUser.id});
  await owner.db.insert(s.roleAssignment).values({tenantId:b.tenantId,appUserId:user.id,companyId:other.id,role:'hr_admin'});
  await expect(save(WITHIN,{...ctx,userId:user.id,grants:[{role:'hr_admin',companyId:other.id}]})).rejects.toMatchObject({name:'OvertimeOwnerError'});
  const foreign=await seedBase();await setModule(foreign.tenantId,'attendance','active');
  await expect(save(WITHIN,adminCtx(foreign))).rejects.toThrow();
  expect(await count()).toBe(had);
  await save(WITHIN);expect(await count()).toBe(had+1);
 },180_000);
});

/** The same clocks for two people: one in a Schedule Group without an Overtime Setting, where the day keeps `ot_minutes`, and one in a
 * switched-over group with the deduction, where the day's figures keep `actual`. [direction, time, on the next day]. */
describe('67038202 · Actual overtime means what it means on a day that is not switched over',()=>{
 type Clocks=readonly (readonly ['in'|'out',string,true?])[];
 type Breaks=NonNullable<Parameters<typeof createShift>[1]['breakPeriods']>;
 type Setup={clocks:Clocks;rules?:Partial<OvertimePatternCalculationRules>;breaks?:Breaks;off?:'restDay'|'publicHoliday';/** The older group's own clock setting: clock-ins and clock-outs in pairs. */pairs?:boolean;maximum?:number;roundDownTo?:OvertimeCalculationRoundingStep};
 const TO_NINE:Clocks=[['in','09:00:00'],['out','21:00:00']],LUNCH={start:'13:00',end:'14:00'};
 const bothRoutes=async(p:Setup)=>{
  const older=(await createAttendanceRule(ctx,{name:'Fictional older group',description:null,status:'active',lateGracePeriodMinutes:0,lateAfterMinutes:0,lateDeductMinutes:0,includeGraceInLateness:false,
   earlyGracePeriodMinutes:0,earlyAfterMinutes:0,earlyDeductMinutes:0,includeGraceInEarlyOut:false,applyToEarlyOt:p.rules?.beforeShift??false,applyDeductions:false,
   otRows:p.roundDownTo?[{fromMinutes:0,toMinutes:0,ratePattern:'flat',rate:1.5,roundingMode:'down',roundToMinutes:p.roundDownTo}]:[]} as never)).id;
  if(p.pairs)await scheduleAttendanceClockPolicy(ctx,{companyId:b.companyId,ruleId:older,expectedOrdinal:0,effectiveFrom:day(1),reason:REASON,
   policy:{pairing:{normal:'auto',rest:'auto',off:'auto',publicHoliday:'auto'},minimumIntervalMinutes:0}});
  const before=await rulesWorker(f,older,'Fictional older worker'),{ruleId,employmentId:switched}=await company({deduction:WITHIN,maximum:p.maximum,
   rules:{...p.rules,...(p.roundDownTo?{rounding:{mode:'down' as const,step:p.roundDownTo}}:{})}}),date=day(source());
  if(p.off==='publicHoliday')await owner.db.insert(s.holiday).values({tenantId:b.tenantId,country:'MY',companyId:b.companyId,holidayDate:date,name:'Fictional public holiday'});
  for(const [employmentId,group] of [[before,older],[switched,ruleId]] as const){
   if(p.breaks||p.maximum!==undefined&&group===older)await assignDefaultShift(ctx,{employmentId,shiftId:(await createShift(ctx,{code:'ROUTE_'+randomUUID().slice(0,8),name:'Fictional shift with breaks '+group.slice(0,8),startTime:'09:00',endTime:'18:00',
    breakMinutes:0,...(p.breaks?{breakPeriods:p.breaks}:{}),weeklyPattern:[1,2,3,4,5,6,7],ruleId:group,...(p.maximum!==undefined&&group===older?{otRule:{eligible:true,dailyCapMinutes:p.maximum}}:{})})).id});
   // A rest day has no shift of its own: its hours lie on the company's working day, 09:00 to 18:00 without a break.
   if(p.off==='restDay')await ownRestDay(f,group,employmentId,date);
   for(const [direction,time,next] of p.clocks)await clock(f,employmentId,date,direction,time,next?day(source()+1):date);
  }
  const at=await recorded(switched,date);
  expect((await attendanceOf(switched,date)).otMinutes,'a switched-over day has no number of its own there').toBeNull();
  return {older:(await attendanceOf(before,date)).otMinutes,figures:at.mark?.minuteDeduction as {actual:number;eligible:number;deducted:number},payable:at.result.minutes};
 };
 it.each<[string,number,Setup]>([
  ['after the shift, 18:00 to 21:00',180,{clocks:TO_NINE}],
  ['before and after it, 08:00 to 09:00 and 18:00 to 20:00',180,{clocks:[['in','08:00:00'],['out','20:00:00']],rules:{beforeShift:true}}],
  ['clocked out from 19:00 to 19:20, where both read the clocks in pairs',160,{clocks:[['in','09:00:00'],['out','19:00:00'],['in','19:20:00'],['out','21:00:00']],pairs:true}],
  ['a break of the shift from 18:00 to 18:20',160,{clocks:TO_NINE,breaks:[LUNCH,{start:'18:00',end:'18:20',breakType:'after_shift'}]}],
  ['a rest day from 09:00 to 20:00',660,{clocks:[['in','09:00:00'],['out','20:00:00']],off:'restDay'}],
  ['a rest day, clocked out from 16:00 to 16:20',640,{clocks:[['in','09:00:00'],['out','16:00:00'],['in','16:20:00'],['out','20:00:00']],off:'restDay',pairs:true}],
  ['a public holiday from 09:00 to 20:00, less the lunch of the shift',600,{clocks:[['in','09:00:00'],['out','20:00:00']],breaks:[LUNCH],off:'publicHoliday'}],
  ['18:00 to 02:00, split at midnight',480,{clocks:[['in','09:00:00'],['out','02:00:00',true]],rules:{splitAtMidnight:true}}],
 ])('the same number: %s is %i',async(_name,minutes,setup)=>{
  const at=await bothRoutes(setup);
  expect([at.older,at.figures.actual]).toEqual([minutes,minutes]);
 },240_000);
 /** docs/adr/2027-01-02-overtime-minute-deduction.md: these differences are meant. */
 it('differs where the older group has no clock setting: it counts from the first clock-in to the last clock-out, 180, and never reads the 20 minutes outside',async()=>{
  const at=await bothRoutes({clocks:[['in','09:00:00'],['out','19:00:00'],['in','19:20:00'],['out','21:00:00']]});
  expect([at.older,at.figures.actual]).toEqual([180,160]);
 },240_000);
 it('differs where a limit applies: 200 worked with a maximum of 120 is kept as 120 there; here the 200 stay beside the 120 and the 90 paid',async()=>{
  const at=await bothRoutes({clocks:[['in','09:00:00'],['out','21:20:00']],maximum:120});
  expect([at.older,at.figures.actual,at.figures.eligible,at.figures.deducted,at.payable]).toEqual([120,200,120,30,'90/1']);
 },240_000);
 it('differs where the minutes are rounded: 199 down to 180 there; here the 199 stay beside the 180 paid',async()=>{
  const at=await bothRoutes({clocks:[['in','09:00:00'],['out','21:19:00']],roundDownTo:30});
  expect([at.older,at.figures.actual,at.figures.eligible,at.figures.deducted,at.payable]).toEqual([180,199,199,0,'180/1']);
 },240_000);
});

describe('67038202 · what is read afterwards',()=>{
 const employee=async(personId:string):Promise<SessionContext>=>({...ctx,userId:await createAppUser(b.tenantId,personId,'employee'),personId,roles:['employee'],grants:[]});
 const own=async(as:SessionContext,employmentId:string)=>(await ownOvertimeRecords(as,employmentId,{page:{limit:25,last:false,exactCount:false,size:25}})).rows;
 it('Self Overtime: the minutes worked, and the payable record with its figures',async()=>{
  const {employmentId,personId}=await company({deduction:WITHIN,maximum:120}),date=day(source());
  await work(employmentId,date,'21:00:00');
  // 180 worked, a maximum of 120, less 30.
  expect(await own(await employee(personId),employmentId)).toMatchObject([{date,status:'counted',clockedMinutes:180,payableMinutes:null,
   formulaOvertime:{payableExact:{numerator:'90',denominator:'1'},minuteDeduction:figures({actual:180,eligible:120,result:90})}}]);
 },180_000);
 it('a switched-over day without the deduction keeps its dash for the minutes worked, as before',async()=>{
  const {employmentId,personId}=await company(),date=day(source());
  await work(employmentId,date,'21:00:00');
  const [row]=await own(await employee(personId),employmentId);
  expect(row).toMatchObject({date,clockedMinutes:null,formulaOvertime:{payableExact:{numerator:'180',denominator:'1'}}});expect(Object.hasOwn(row.formulaOvertime!,'minuteDeduction')).toBe(false);
  const rows=(await attendanceForEmploymentsRange(ctx,[employmentId],date,date)).get(employmentId)??[];
  expect((await readAttendanceBreakdown(ctx,employmentId,rows,date,date)).days[0].overtime).toMatchObject({kind:'pattern',actualMinutes:null,minuteDeduction:null});
 },180_000);
 /** The literals are what the build before this setting wrote for such a day: these keys and no other. */
 it('a day stored before this setting existed is read by the pages and by Payroll without an error, and does not count as changed',async()=>{
  const {employmentId,personId}=await company(),date=day(source());
  await work(employmentId,date,'21:00:00');
  const was=await recorded(employmentId,date),keys=(value:object)=>Object.keys(value).sort();
  expect(keys(was.mark!)).toEqual(['calculationId','revision','sourceId','status']);
  const duration=JSON.parse(was.evidence).policyExecutionProposal.duration;
  expect(keys(duration)).toEqual(['authority','classes','intervalBasis','lateOffsetMinutes','parts','payableMinutes','selectionSteps','status']);
  expect(duration.classes.map(keys)).toEqual([['calendarDate','dayClass','eligibleMinutes','payableMinutes','range','steps','unplacedPayableMinutes']]);
  expect(was.evidence).not.toContain('"minuteDeduction"');

  expect(await own(await employee(personId),employmentId)).toMatchObject([{date,status:'counted',formulaOvertime:{status:'ready',payableExact:{numerator:'180',denominator:'1'}}}]);
  const rows=(await attendanceForEmploymentsRange(ctx,[employmentId],date,date)).get(employmentId)??[];
  expect((await readAttendanceBreakdown(ctx,employmentId,rows,date,date)).days[0].overtime).toMatchObject({kind:'pattern',outcome:'ready',
   eligible:{state:'known',text:'180'},approved:{state:'known',text:'180'},payable:{state:'known',text:'180'},minuteDeduction:null});
  // Payroll works the day out again and takes it only where that is exactly what was stored: a day that changed is refused.
  const {batchId,sent}=await transfer(employmentId,date);
  expect((await sent).status).toBe('transferred');
  const [pending]=(await pendingBatchMoney(ctx,{batchId})).lines.filter(line=>line.overtimeCash);
  expect(pending.overtimeCash!.amountMinorUnits).toBe('12000');expect(pending.overtimeCash!.minuteDeduction??null).toBeNull();
  // 3 hours at RM 40.
  expect(await payslip(batchId,employmentId)).toBe('120.00');
  const now=await recorded(employmentId,date);
  expect([now.id,now.revision,now.evidence,now.mark]).toEqual([was.id,was.revision,was.evidence,was.mark]);
 },240_000);
 it('the Attendance Breakdown of a switched-over day: eligible, approved, the break, the payable minutes and the pattern',async()=>{
  const {employmentId}=await company({deduction:WITHIN}),date=day(source());
  await work(employmentId,date,'21:00:00');
  const rowsOf=async(as:SessionContext)=>(await attendanceForEmploymentsRange(as,[employmentId],date,date)).get(employmentId);
  const read=async(as:SessionContext,rows?:Awaited<ReturnType<typeof rowsOf>>)=>(await readAttendanceBreakdown(as,employmentId,rows??(await rowsOf(as))!,date,date)).days[0].overtime;
  expect(await read(ctx)).toMatchObject({kind:'pattern',actualMinutes:180,eligible:{state:'known',text:'180'},approved:{state:'known',text:'180'},payable:{state:'known',text:'150'},
   patternName:'Fictional deduction pattern',patternVersion:1,minuteDeduction:figures({})});
  // Someone who may see the day and has no payroll rights, here their manager: the record's figures stay, the evidence stays closed and says so.
  expect(await read(await managerOf(employmentId))).toMatchObject({kind:'pattern',actualMinutes:180,eligible:{state:'hidden'},approved:{state:'hidden'},payable:{state:'known',text:'150'},lines:'hidden',patternName:null,minuteDeduction:figures({})});
  // An HR administrator of another company is given no day at all. Even with the day in hand the answer is the one of a day without a result.
  const [other]=await owner.db.insert(s.company).values({tenantId:b.tenantId,legalName:'Fictional Other Sdn Bhd'}).returning({id:s.company.id});
  const [user]=await owner.db.insert(s.appUser).values({tenantId:b.tenantId,workosUserId:'user_'+randomUUID(),personId:null}).returning({id:s.appUser.id});
  await owner.db.insert(s.roleAssignment).values({tenantId:b.tenantId,appUserId:user.id,companyId:other.id,role:'hr_admin'});
  const outsider:SessionContext={...ctx,userId:user.id,grants:[{role:'hr_admin',companyId:other.id}]};
  expect(await rowsOf(outsider)).toBeUndefined();
  expect(await read(outsider,await rowsOf(ctx))).toEqual({kind:'not_recorded'});
 },180_000);
 it('an overtime request: who decides it, and the manager, read the minutes worked and the rule; once approved it shows the result of its day',async()=>{
  const {employmentId,personId}=await company({deduction:WITHIN}),date=day(source());
  await configureAttendanceSubmissionFixtures(b);const approver=await participantApprover(b),manager=await managerOf(employmentId),self=await employeeCtx(b,personId);
  await work(employmentId,date,'21:00:00');moveTo(f,source()+1);
  // It waits: 18:00 to 21:00 is 180 minutes worked, worked out as the list is read, and the rule of the day; no result yet.
  const id=await ask(self,employmentId,date);
  for(const reader of [approver.ctx,manager])
   expect(await listAttendanceCorrections(reader,{requestId:id})).toMatchObject([{id,status:'pending',systemOtMinutes:180,minuteDeduction:WITHIN}]);
  expect((await attendanceApplicationDetail(ctx,[b.companyId],id))!.overtimeResult).toBeNull();
  // A date nobody has worked yet has neither: there is no day to read them from.
  const later=await ask(self,employmentId,day(source()+1)),[waiting]=await listAttendanceCorrections(approver.ctx,{requestId:later});
  expect(waiting).toMatchObject({id:later,status:'pending',systemOtMinutes:null});expect(Object.hasOwn(waiting,'minuteDeduction')).toBe(false);

  await approveBy(approver,id);
  const shown=(await attendanceApplicationDetail(ctx,[b.companyId],id))!;
  expect(shown.application.status).toBe('approved');
  expect(shown.overtimeResult).toMatchObject({payableExact:{numerator:'150',denominator:'1'},minuteDeduction:figures({})});
  expect(JSON.stringify(shown.review),'the day\'s stored trace is not part of the answer').not.toContain('minuteDeduction');
  // The decision counted the day again, and took the break off once.
  expect((await recorded(employmentId,date)).result).toMatchObject({outcome:'ready',minutes:'150/1',worked:[180]});
 },240_000);
 it('a request filed before the setting starts is not changed by it: the minutes of the older calculation, no rule, and nothing taken off',async()=>{
  const date=day(source());await configureAttendanceSubmissionFixtures(b);const approver=await participantApprover(b);let id='';
  const {employmentId}=await company({deduction:WITHIN,first:async who=>{id=await ask(await employeeCtx(b,who.personId),who.employmentId,date);}});
  await work(employmentId,date,'21:00:00');
  expect((await withTenant(ctx,tx=>recordedAttendanceGroupPolicyTx(tx,ctx,{employmentId,date}))).state).toBe('legacyApplication');
  const [waiting]=await listAttendanceCorrections(approver.ctx,{requestId:id});
  expect(waiting).toMatchObject({id,status:'pending',systemOtMinutes:180});expect(Object.hasOwn(waiting,'minuteDeduction')).toBe(false);
  const stored=await attendanceOf(employmentId,date);
  expect(stored.otMinutes).toBe(180);expect(JSON.stringify(stored.calcTrace)).not.toContain('minuteDeduction');
  // Nor does the decision bring one.
  expect((await approveBy(approver,id)).status).toBe('approved');
  const decided=await attendanceOf(employmentId,date);
  expect(decided.otMinutes).toBe(180);expect(JSON.stringify(decided.calcTrace)).not.toContain('minuteDeduction');
  expect(JSON.stringify(await attendanceApplicationDetail(ctx,[b.companyId],id))).not.toContain('minuteDeduction');
 },180_000);
});

describe('67038202 · cash read by Payroll',()=>{
 it('carries nothing new for a day without the deduction',async()=>{
  const {employmentId}=await company(),date=day(source());
  await work(employmentId,date,'20:00:00');
  const {batchId,sent}=await transfer(employmentId,date);await sent;
  const cash=await withTenant(ctx,tx=>readPayrollOvertimePatternCashTx(tx,ctx,{batchId}));
  expect(Object.hasOwn(cash,'minuteDeductions')).toBe(false);expect(cash.lines.map(line=>line.amountMinorUnits)).toEqual(['8000']);
 },180_000);
});
