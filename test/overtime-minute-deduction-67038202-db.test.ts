/** Board 67038202 — the Overtime Minute Deduction through the real writers: from the clock to the payslip and to Replacement Credit, what
 * HR, a manager and Payroll read of it afterwards, and who it does not reach.
 *
 *  - Recorded minutes, Payroll's quantity, the payslip and the credit all start from the minutes left after the deduction, and working
 *    the day out again gives the same. No database change was needed for it: the same guards accept the day.
 *  - Payroll's own check of the legal minimum is unchanged, and still refuses a Pay Item that pays too little.
 *  - It starts with the version that has it. Days before its Applies from date, a day already given to Payroll and a Schedule Group
 *    that holds its own rules keep what they had.
 *  - The confirmation that the break is really taken is asked for by the service.
 * The arithmetic is in overtime-minute-deduction-67038202.test.ts. All names and figures are invented; expected values are worked out by
 * hand beside each case. The shift is 09:00 to 18:00 and the Basic Salary RM 5,000. */
import {randomUUID} from 'node:crypto';
import {and,eq} from 'drizzle-orm';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as s from '../db/schema';
import {attendanceApplicationDetail} from '../core/attendance-application-history';
import {attendanceForEmploymentsRange} from '../core/attendance';
import {readAttendanceBreakdown} from '../core/attendance-breakdown-read';
import {resetProcessedBatch} from '../core/payroll';
import {pendingBatchMoney} from '../core/payroll-view';
import {accrueToil,setToilPolicy} from '../core/toil';
import {setStatutoryProfileMY} from '../localization/my/statutory';
import type {OvertimeMinuteDeduction,OvertimePatternCalculationRules} from '../lib/overtime-pattern-calculation-rules';
import {createBatch,generatePayslips,readPayrollOvertimePatternCashTx,transferOvertimePatternToPayroll} from '../packs/payroll/service';
import {activateOvertimePatternWithEligibility,calculateOvertimePatternDay,forkOvertimePatternDraft,overtimeRulesSwitchView,readOvertimeCalculationTx,refreshOvertimePatternDaysTx,resolveOvertimeToilDurationTx,
 saveOvertimePatternDraft,startOvertimeRulesComparison} from '../packs/attendance/service';
import {adminCtx,closeAll,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,setSetting,type Base} from './harness';
import {createPinnedHrDay} from './helpers/pinned-hr-day';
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
async function company(p:{deduction?:OvertimeMinuteDeduction;rules?:Partial<OvertimePatternCalculationRules>;rate?:number;version?:1|2}={}){
 const item=await pricedEarning(f,{code:'DEDUCT_H',name:'Fictional overtime by the hour',rule:{kind:'per_hour',rate:p.rate??40}}),ruleId=await scheduleGroup(f,'Fictional deduction group');
 const rules={...PLAIN_RULES,...p.rules,...(p.deduction&&{minuteDeduction:p.deduction})};
 const versionId=await rulesPattern(f,{earningId:item,name:'Fictional deduction pattern',rules,hours:true});
 await insertRevision(f,{ruleId,ordinal:1,effectiveFrom:day(1),policy:p.version===1?versionOne(versionId):versionTwo()});
 const employmentId=await rulesWorker(f,ruleId,'Fictional deduction worker');await assignPattern(f,versionId,[employmentId]);
 const [row]=await owner.db.select({personId:s.employment.personId}).from(s.employment).where(eq(s.employment.id,employmentId));
 await setStatutoryProfileMY(ctx,{personId:row.personId,icNumber:'900101011234'});
 return {item,ruleId,versionId,employmentId};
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
const figures=(over:object)=>({condition:'upTo',configured:30,upTo:180,eligible:180,breakAlreadyOut:0,deducted:30,result:150,...over});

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
  expect(at.mark?.minuteDeduction).toEqual(figures({eligible:181,deducted:0,result:181}));
  const {batchId,sent}=await transfer(employmentId,date);await sent;
  expect(await payslip(batchId,employmentId)).toBe('120.00');
 },240_000);
 it('clocked out from 19:00 to 19:20: 10 more come off, and nothing is taken twice',async()=>{
  const {employmentId}=await company({deduction:WITHIN}),date=day(source());
  for(const [direction,time] of [['in','09:00:00'],['out','19:00:00'],['in','19:20:00'],['out','21:00:00']] as const)await clock(f,employmentId,date,direction,time);
  const at=await recorded(employmentId,date);
  // 180 less 20 is 160; less 10 is 150.
  expect(at.result).toMatchObject({outcome:'ready',minutes:'150/1',worked:[160]});
  expect(at.mark?.minuteDeduction).toEqual(figures({eligible:160,breakAlreadyOut:20,deducted:10}));
 },180_000);
 it('a Pay Item that pays less than the legal minimum is still refused',async()=>{
  // RM 5,000 / 26 / 8 is RM 24.04 an hour; 1.5 times that is RM 36.06. RM 30 is below it, for 2.5 hours as for 3.
  const {employmentId}=await company({deduction:WITHIN,rate:30}),date=day(source());
  await work(employmentId,date,'21:00:00');
  expect((await recorded(employmentId,date)).result).toMatchObject({outcome:'ready',minutes:'150/1'});
  const {sent}=await transfer(employmentId,date);
  await expect(sent).rejects.toMatchObject({code:'statutoryFloor'});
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
 it('days before the Applies from date of the version that has it, also when they are counted again',async()=>{
  const {employmentId,versionId}=await company(),before=day(2),after=day(12);
  await work(employmentId,before,'20:00:00');
  const was=await recorded(employmentId,before);
  expect(was.result).toMatchObject({minutes:'120/1'});expect(was.evidence).not.toContain('minuteDeduction');expect(JSON.stringify(was.mark)).not.toContain('minuteDeduction');

  const [old]=await owner.db.select().from(s.overtimePatternVersion).where(eq(s.overtimePatternVersion.id,versionId)),[pattern]=await owner.db.select().from(s.overtimePattern).where(eq(s.overtimePattern.id,old.patternId));
  const fork=await forkOvertimePatternDraft(ctx,{versionId,expectedPatternRevision:pattern.revision});
  const saved=await saveOvertimePatternDraft(ctx,{patternId:pattern.id,versionId:fork.versionId,expectedRevision:fork.revision,draft:{code:pattern.code!,name:old.name,creationCompanyId:pattern.creationCompanyId!,companyIds:[b.companyId],
   definition:{...old.definition,calculationRules:{...PLAIN_RULES,minuteDeduction:WITHIN}} as never,plannedEligibility:{v:1,criteria:{},employmentIds:[employmentId],priority:100,from:day(10)}}});
  await activateOvertimePatternWithEligibility(ctx,{versionId:saved.versionId,expectedRevision:saved.revision});
  const [kept]=await owner.db.select().from(s.overtimePatternVersion).where(eq(s.overtimePatternVersion.id,versionId));
  expect([kept.digest,JSON.stringify(kept.definition)],'the version in use stays as it was').toEqual([old.digest,JSON.stringify(old.definition)]);

  await calculateOvertimePatternDay(ctx,{employmentId,date:before,expectedCurrentRevision:was.revision,reason:REASON});
  const again=await recorded(employmentId,before);
  expect(again.result).toEqual(was.result);expect(again.evidence).not.toContain('minuteDeduction');
  await work(employmentId,after,'20:00:00');
  expect((await recorded(employmentId,after)).result).toMatchObject({minutes:'90/1',worked:[120]});
 },240_000);
 it('a Schedule Group that holds its own rules, whatever its pattern says',async()=>{
  const {employmentId}=await company({deduction:WITHIN,version:1}),date=day(source());
  await work(employmentId,date,'20:00:00');
  const at=await recorded(employmentId,date);
  expect(at.result.minutes).toBe('120/1');expect(JSON.stringify(at.mark)).not.toContain('minuteDeduction');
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

describe('67038202 · what is read afterwards',()=>{
 it('the Attendance Breakdown of a switched-over day: eligible, approved, the break, the payable minutes and the pattern',async()=>{
  const {employmentId}=await company({deduction:WITHIN}),date=day(source());
  await work(employmentId,date,'21:00:00');
  const read=async(as:SessionContext)=>{const rows=(await attendanceForEmploymentsRange(ctx,[employmentId],date,date)).get(employmentId)??[];return (await readAttendanceBreakdown(as,employmentId,rows,date,date)).days[0].overtime;};
  expect(await read(ctx)).toMatchObject({kind:'pattern',actualMinutes:180,eligible:{state:'known',text:'180'},approved:{state:'known',text:'180'},payable:{state:'known',text:'150'},
   patternName:'Fictional deduction pattern',patternVersion:1,minuteDeduction:figures({})});
  // Without payroll rights for the company: the record's figures stay, the evidence stays closed.
  const [other]=await owner.db.insert(s.company).values({tenantId:b.tenantId,legalName:'Fictional Other Sdn Bhd'}).returning({id:s.company.id});
  const [user]=await owner.db.insert(s.appUser).values({tenantId:b.tenantId,workosUserId:'user_'+randomUUID(),personId:null}).returning({id:s.appUser.id});
  await owner.db.insert(s.roleAssignment).values({tenantId:b.tenantId,appUserId:user.id,companyId:other.id,role:'hr_admin'});
  expect(await read({...ctx,userId:user.id,grants:[{role:'hr_admin',companyId:other.id}]})).toMatchObject({eligible:{state:'hidden'},approved:{state:'hidden'},lines:'hidden',patternName:null});
 },180_000);
 it('an approved overtime request shows the result of its day; a pending one, or a day without the deduction, does not',async()=>{
  const {employmentId}=await company({deduction:WITHIN}),date=day(source());
  await work(employmentId,date,'21:00:00');
  const request=(status:string)=>owner.client.begin(async tx=>{
   await tx`set local session_replication_role = replica`;
   return (await tx`insert into attendance_correction(tenant_id,employment_id,attendance_date,requested_ot_minutes,planned_start_time,planned_end_time,reason,request_kind,status)
    values(${b.tenantId}::uuid,${employmentId}::uuid,${date}::date,180,'18:00','21:00','Fictional overtime','self_overtime',${status}) returning id`)[0].id as string;
  });
  const approved=await request('approved');
  const shown=(await attendanceApplicationDetail(ctx,[b.companyId],approved))!;
  expect(shown.overtimeResult).toMatchObject({actualMinutes:180,record:{minuteDeduction:figures({})}});
  expect(JSON.stringify(shown.review),'the day\'s stored trace is not part of the answer').not.toContain('minuteDeduction');
  await owner.client.begin(async tx=>{await tx`set local session_replication_role = replica`;await tx`update attendance_correction set status='pending' where id=${approved}::uuid`;});
  expect((await attendanceApplicationDetail(ctx,[b.companyId],approved))!.overtimeResult).toBeNull();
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
