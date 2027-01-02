/** Board 77cc26d7 — what attendance gives to Payroll (attendancePayResultsTx) against what Payroll then pays, route by route.
 *
 * EXPECTED FIGURES ARE COUNTED BY HAND from the clock times, never read from the reader. MAY 2026 is the month of the shared
 * deduction setup: 09:00 to 18:00 without a break, Monday to Friday, RM 0.50 for a late or early minute and RM 100.00 for an absent
 * day. Older overtime is priced by Payroll where it does not pay by Pay Item: RM 3,120 a month is RM 120 a day and RM 15 an hour, so
 * RM 22.50 an overtime hour.
 * Days of an Overtime Pattern cannot lie in the past, so those tests pin the calendar and work on the days just ahead (RM 40.00 an
 * hour). All names are invented. */
import {eq,sql} from 'drizzle-orm';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as s from '../db/schema';
import {createMovementEvent} from '../core/movement';
import {prefillShiftDifferentialFromRoster} from '../core/payroll';
import {seedPayComponentCatalog} from '../core/pay-components';
import {setPayrollConfig} from '../core/payroll-config';
import {assignShift,setEmploymentScheduleGroup} from '../core/roster';
import {attendancePayDates,attendancePayTotals,type AttendancePayResult} from '../lib/attendance-pay-results';
import {attendancePayForDates,attendancePayResultsTx,attendancePayUnsentCompanies,attendancePayUnsentTx,createAllowancePolicy,emptyAllowanceRules,evaluateAllowancesForPeriod,transferAllowancesToBatch} from '../packs/attendance/service';
import {assignPolicy,closeBatch,createPolicy,generatePayslips,prefillOvertimeFromAttendance} from '../packs/payroll/service';
import {closeAll,entitledCtx,harnessSnapshot,migrateTestDb,owner,setModule,setSetting} from './harness';
import {PERIOD,approvedLeave,clocked,daysItem,deductionBase,group,lines,may,minutesItem,openRun,present,processed,savedSetting,secondCompany,slip,worker,type Deductions} from './helpers/attendance-deduction-fixture';
import {hourPattern,limitGroup,limitOf,limitWorker,openCutOffPeriod,overtimeDay,payslipOf,sendDays} from './helpers/overtime-limit-fixture';
import {PLAIN_RULES,assignPattern,clock,insertRevision,moveTo,overtimeEarning,pricedEarning,rulesPattern,versionTwo,type FixtureScope} from './helpers/overtime-rules-fixture';
import {createPinnedHrDay} from './helpers/pinned-hr-day';

let f:Deductions,late:string,days:string;
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{f=await deductionBase();late=await minutesItem(f);days=await daysItem(f);},120_000);

const read=(ids:string|readonly string[],p:{month?:string;companyIds?:readonly string[];ctx?:SessionContext;from?:string;to?:string}={})=>withTenant(p.ctx??f.ctx,tx=>attendancePayResultsTx(tx,p.ctx??f.ctx,
 {employmentIds:typeof ids==='string'?[ids]:ids,companyIds:p.companyIds??[f.b.companyId],payMonths:[p.month??PERIOD],...(p.from?{from:p.from}:{}),...(p.to?{to:p.to}:{})}));
async function one(id:string,p:Parameters<typeof read>[1]={}):Promise<AttendancePayResult>{const found=await read(id,p);expect(found).toHaveLength(1);return found[0];}
/** Kind, date, Pay Item, quantity and unit of every line, in the order of the reader. */
const facts=(result:AttendancePayResult)=>result.lines.map(line=>[line.category,line.date,line.payItem?.code??line.payItemState,line.quantity,line.unit]);
const postings=(result:AttendancePayResult)=>[...new Set(result.lines.map(line=>line.posting.state==='sent'?`${line.posting.payMonth}${line.posting.final?' closed':''}`:line.posting.state))];
const withSetting=async(name:string,p:Partial<Parameters<typeof savedSetting>[1]>={})=>{const ruleId=await group(f,name);await savedSetting(f,{ruleId,from:may(1),minutes:late,absent:days,...p});return ruleId;};
/** Older overtime: a worked day whose attendance record itself holds the overtime minutes, without an Overtime Pattern. */
const olderOvertime=(employmentId:string,date:string,otMinutes:number)=>owner.db.insert(s.attendance).values({tenantId:f.b.tenantId,employmentId,attendanceDate:date,status:'present',dayType:'workday',workedMinutes:540+otMinutes,otMinutes,lateMinutes:0,earlyOutMinutes:0});
const salary=(employmentId:string,basicSalary:string)=>owner.db.update(s.compensation).set({basicSalary}).where(eq(s.compensation.employmentId,employmentId));
/** Payroll as it was before Pay Items: basic pay, allowance and one overtime amount from attendance. */
const withoutPayItems=async()=>{await setModule(f.b.tenantId,'typed_pay_components',null);await setSetting(f.b.tenantId,'payroll.individual_txn_pay_enabled',false);f.ctx=await entitledCtx(f.b);};
const olderNotes=(result:AttendancePayResult)=>result.notes.map(note=>note.kind).filter(kind=>kind.startsWith('older'));
/** An HR Admin whose role was given for these companies only. */
async function adminOf(companyIds:readonly string[],role:'hr_admin'|'payroll_partner'='hr_admin',personId:string|null=null):Promise<SessionContext>{
 const [user]=await owner.db.insert(s.appUser).values({tenantId:f.b.tenantId,workosUserId:`user_${crypto.randomUUID()}`,personId} as never).returning({id:s.appUser.id}),grants=companyIds.map(companyId=>({role,companyId}));
 await owner.db.insert(s.roleAssignment).values(grants.map(grant=>({tenantId:f.b.tenantId,appUserId:user.id,...grant})) as never);
 return {tenantId:f.b.tenantId,userId:user.id,...(personId?{personId}:{}),grants,roles:[role],entitlements:harnessSnapshot(f.b.tenantId)} as unknown as SessionContext;
}

describe('77cc26d7 · Late In, Early Out and Absent equal the payroll lines',()=>{
 it('10 late and 15 early, then 20 late, and one day absent: 45 minutes and 1 day, before the payroll, in it and after it is closed',async()=>{
  const id=(await worker(f,{ruleId:await withSetting('Fictional both'),name:'Fictional late'})).employmentId;
  await clocked(f,id,may(4),'09:10','17:45');await clocked(f,id,may(5),'09:20','18:00');await present(f,id,{except:[may(4),may(5),may(6)]});
  const expected=[['late_early',may(4),'LATE','25','minutes'],['late_early',may(5),'LATE','20','minutes'],['absent',may(6),'ABSD','1','days']];
  const before=await one(id),totals=attendancePayTotals(before);
  expect(facts(before)).toEqual(expected);expect(postings(before)).toEqual(['at_processing']);
  // Payroll prices the total once, so the page shows minutes and days and no ringgit.
  expect(before.lines.map(line=>line.amount)).toEqual([{state:'priced_at_payroll'},{state:'priced_at_payroll'},{state:'priced_at_payroll'}]);
  expect(before.lines.every(line=>line.effect==='deduction')).toBe(true);
  // Late In and Early Out are shown apart although they share one Pay Item and one line.
  expect(before.recordedDays).toEqual([{date:may(4),lateIn:10,earlyOut:15,absent:false},{date:may(5),lateIn:20,earlyOut:0,absent:false},{date:may(6),lateIn:0,earlyOut:0,absent:true}]);
  expect(totals).toMatchObject({lateIn:30,earlyOut:15,deducted:45,absentDays:1,absentDeduction:'pay_item',absentDeducted:1,overtimeDays:0,allowances:null,other:[]});
  expect(before.refusals).toEqual([]);expect(before.notes).toEqual([]);

  const run=await processed(f);
  expect((await lines(id,run)).map(line=>[line.kind,line.item,line.quantity,line.amount,line.days])).toEqual([['absent','ABSD','1.00','100.00',[[may(6),1]]],['late_early','LATE','45.00','22.50',[[may(4),25],[may(5),20]]]]);
  const after=await one(id);expect(facts(after)).toEqual(expected);expect(postings(after)).toEqual([PERIOD]);

  await closeBatch(f.ctx,{batchId:run});
  // A closed payroll keeps what it deducted, whatever attendance says afterwards.
  await owner.db.update(s.attendance).set({lateMinutes:3}).where(sql`${s.attendance.employmentId}=${id}::uuid and ${s.attendance.attendanceDate}=${may(5)}::date`);
  const closed=await one(id);expect(facts(closed)).toEqual(expected);expect(postings(closed)).toEqual([`${PERIOD} closed`]);
  expect(closed.recordedDays.find(day=>day.date===may(5))?.lateIn).toBe(3);
  // The daily table reads the same lines for the same date.
  const daily=attendancePayDates(await attendancePayForDates(f.ctx,{employmentId:id,companyIds:[f.b.companyId],from:may(4),to:may(4)}),{from:may(4),to:may(4)});
  expect(daily.map(day=>[day.date,day.lines.map(line=>line.quantity)])).toEqual([[may(4),['25']]]);
 },180_000);

 it('a night shift belongs to the day it starts: in at 22:20 and out at 05:45 is 20 late and 15 early on the 29th',async()=>{
  const id=(await worker(f,{ruleId:await withSetting('Fictional nights',{absent:null}),name:'Fictional night',shift:{startTime:'22:00',endTime:'06:00'}})).employmentId;
  await clocked(f,id,may(29),'22:20','05:45');
  const result=await one(id);expect(facts(result)).toEqual([['late_early',may(29),'LATE','35','minutes']]);
  expect(result.recordedDays.filter(day=>day.lateIn||day.earlyOut)).toEqual([{date:may(29),lateIn:20,earlyOut:15,absent:false}]);
  await processed(f);expect((await lines(id)).map(line=>[line.quantity,line.days])).toEqual([['35.00',[[may(29),35]]]]);
 },120_000);

 it('a Payroll Policy that deducts absent days from basic pay is the only deduction of those days, and its days are the payslip\'s',async()=>{
  const id=(await worker(f,{ruleId:await withSetting('Fictional policy group'),name:'Fictional policy absence'})).employmentId;
  const {id:policyId}=await createPolicy(f.ctx,{companyId:f.b.companyId,name:'Fictional absence policy',policyType:'monthly',config:{leave:{deductAbsentDays:true}}});await assignPolicy(f.ctx,{employmentId:id,policyId});
  await present(f,id,{except:[may(6),may(7)]});
  const expected=[['absent',may(6),'policy','1','days'],['absent',may(7),'policy','1','days']];
  const before=await one(id);expect(facts(before)).toEqual(expected);expect(before.periods.leave).toEqual({start:may(1),end:may(31)});
  const run=await processed(f);
  expect(((await slip(run,id)).statutory as {absent?:{days:number}}).absent?.days).toBe(2);expect(await lines(id,run)).toEqual([]);
  const after=await one(id);expect(facts(after)).toEqual(expected);expect(postings(after)).toEqual([PERIOD]);
  expect(attendancePayTotals(after)).toMatchObject({absentDays:2,absentDeduction:'policy',absentDeducted:2});
 },120_000);
});

describe('77cc26d7 · the dates a payroll month counts',()=>{
 it('two cut-off periods in one company: overtime from the 16th, attendance from the 21st, every day in one month only',async()=>{
  await setPayrollConfig(f.ctx,{companyId:f.b.companyId,overtimeCutOffDay:16,attendanceCutOffDay:21});
  const id=(await worker(f,{ruleId:await withSetting('Fictional cut-offs',{from:'2026-04-01',absent:null}),name:'Fictional cut-offs'})).employmentId;await salary(id,'3120.00');
  for(const [date,inAt] of [['2026-04-20','09:01'],['2026-04-21','09:02'],[may(20),'09:04'],[may(21),'09:08']])await clocked(f,id,date,inAt,'18:00');
  // The day before the overtime period, its first and last day, and the day after it.
  for(const [date,minutes] of [['2026-04-15',60],['2026-04-16',40],[may(15),80],[may(16),90]] as const)await olderOvertime(id,date,minutes);
  const result=await one(id),next=await one(id,{month:'2026-06'});
  expect(result.periods).toEqual({overtime:{start:'2026-04-16',end:may(15)},attendance:{start:'2026-04-21',end:may(20)},leave:null});
  expect(facts(result)).toEqual([['overtime','2026-04-16','none','40','minutes'],['late_early','2026-04-21','LATE','2','minutes'],['overtime',may(15),'none','80','minutes'],['late_early',may(20),'LATE','4','minutes']]);
  expect(facts(next)).toEqual([['overtime',may(16),'none','90','minutes'],['late_early',may(21),'LATE','8','minutes']]);
  // The overtime that Payroll's own prefill takes for each month: 120 minutes are 2 hours at 22.50, then 1.5 hours. And the minutes
  // it deducts: 6, then 8.
  for(const [month,overtime,lateMinutes] of [[PERIOD,'45.00','6.00'],['2026-06','33.75','8.00']] as const){
   const run=await openRun(f,{period:month});await prefillOvertimeFromAttendance(f.ctx,{batchId:run});await generatePayslips(f.ctx,{batchId:run});
   const [taken]=await owner.db.select({amount:s.payrollInput.overtimeAmount}).from(s.payrollInput).where(sql`${s.payrollInput.batchId}=${run}::uuid and ${s.payrollInput.employmentId}=${id}::uuid`);
   expect(taken.amount).toBe(overtime);expect((await lines(id,run)).map(line=>line.quantity)).toEqual([lateMinutes]);
  }
  for(const month of [PERIOD,'2026-06']){const result=await one(id,{month});expect(postings({...result,lines:result.lines.filter(line=>line.category==='late_early')})).toEqual([month]);}
  // Dates chosen on the page narrow the period and never leave it.
  expect(facts(await one(id,{from:may(1),to:may(31)})).map(line=>line[1])).toEqual([may(15),may(20)]);
 },240_000);

 it('a leaver: nothing after the last day, and a day after the cut-off of the leaving month is named, because no later payroll includes them',async()=>{
  const ruleId=await withSetting('Fictional leavers'),early=(await worker(f,{ruleId,name:'Fictional early leaver',terminatedOn:may(8)})).employmentId;
  await clocked(f,early,may(7),'09:10','18:00');await present(f,early,{to:may(8),except:[may(6),may(7)]});
  await owner.db.insert(s.attendance).values({tenantId:f.b.tenantId,employmentId:early,attendanceDate:may(11),status:'present',dayType:'workday',workedMinutes:500,lateMinutes:30});
  expect(facts(await one(early))).toEqual([['absent',may(6),'ABSD','1','days'],['late_early',may(7),'LATE','10','minutes']]);
  const run=await processed(f);expect((await lines(early,run)).map(line=>[line.kind,line.days])).toEqual([['absent',[[may(6),1]]],['late_early',[[may(7),10]]]]);
  expect(await read(early,{month:'2026-06'})).toEqual([]);

  await setPayrollConfig(f.ctx,{companyId:f.b.companyId,overtimeCutOffDay:16,attendanceCutOffDay:16});
  const after=(await worker(f,{ruleId:await withSetting('Fictional later leavers',{absent:null}),name:'Fictional later leaver',terminatedOn:may(20)})).employmentId;
  await clocked(f,after,may(14),'09:05','18:00');await clocked(f,after,may(18),'09:25','18:00');
  const result=await one(after);
  expect(facts(result)).toEqual([['late_early',may(14),'LATE','5','minutes']]);expect(result.notes).toContainEqual({kind:'leaverAfterPeriod',date:may(16)});
  // The 18th is a June day, and the June payroll has no payslip for them.
  expect(await read(after,{month:'2026-06'})).toEqual([]);
  const june=await processed(f,{period:'2026-06'});expect((await owner.db.select({id:s.payslip.employmentId}).from(s.payslip).where(eq(s.payslip.batchId,june))).map(row=>row.id)).not.toContain(after);
 },240_000);

 it('somebody who moved company on the 11th has one result for each company, each with its own days',async()=>{
  const other=await secondCompany(f),ruleId=await withSetting('Fictional transfer'),id=(await worker(f,{ruleId,name:'Fictional transfer'})).employmentId;
  await clocked(f,id,may(4),'09:10','18:00');await clocked(f,id,may(12),'09:20','18:00');await present(f,id,{except:[may(4),may(5),may(12),may(13)]});
  await createMovementEvent(f.ctx,{employmentId:id,kind:'entityTransfer',effectiveDate:may(11),companyId:other.companyId,departmentId:other.departmentId});await setEmploymentScheduleGroup(f.ctx,{employmentId:id,attendanceRuleId:ruleId});
  const both=await read(id,{companyIds:[f.b.companyId,other.companyId]}),of=(companyId:string)=>both.find(row=>row.companyId===companyId)!;expect(both).toHaveLength(2);
  const first=[['late_early',may(4),'LATE','10','minutes'],['absent',may(5),'ABSD','1','days']],second=[['late_early',may(12),'LATE','20','minutes'],['absent',may(13),'ABSD','1','days']];
  expect(facts(of(f.b.companyId))).toEqual(first);expect(facts(of(other.companyId))).toEqual(second);
  const runs=[await processed(f),await processed(f,{companyId:other.companyId})];
  expect(await Promise.all(runs.map(async run=>(await lines(id,run)).map(line=>[line.kind,line.days])))).toEqual([[['absent',[[may(5),1]]],['late_early',[[may(4),10]]]],[['absent',[[may(13),1]]],['late_early',[[may(12),20]]]]]);
  // An HR Admin of the new company only reads that company's result, and no amount of the other one.
  const scoped=await adminOf([other.companyId]),seen=await read(id,{ctx:scoped,companyIds:[f.b.companyId,other.companyId]});
  const own=seen.find(row=>row.companyId===other.companyId)!,former=seen.filter(row=>row.companyId!==other.companyId);
  expect(own.amountsVisible).toBe(true);expect(facts(own)).toEqual(second);
  expect(former.every(row=>!row.amountsVisible&&row.lines.every(line=>line.payItem===null))).toBe(true);
 },240_000);
});

describe('77cc26d7 · amounts that HR sends, and overtime that Payroll prices',()=>{
 it('older overtime: 2 hours and 1 hour are the 67.50 on the payslip; above the wage limit Payroll pays none, and the result says so',async()=>{
  await withoutPayItems();
  const id=(await worker(f,{ruleId:null,name:'Fictional older overtime'})).employmentId,above=(await worker(f,{ruleId:null,name:'Fictional above the limit'})).employmentId;await salary(id,'3120.00');
  for(const who of [id,above]){await olderOvertime(who,may(4),120);await olderOvertime(who,may(5),60);}
  const expected=[['overtime',may(4),'payroll','120','minutes'],['overtime',may(5),'payroll','60','minutes']],before=await one(id);
  expect(facts(before)).toEqual(expected);expect(before.lines.map(line=>line.amount)).toEqual([{state:'priced_at_payroll'},{state:'priced_at_payroll'}]);expect(postings(before)).toEqual(['at_processing']);
  expect(attendancePayTotals(before)).toMatchObject({overtime:{numerator:'180',denominator:'1'},overtimeDays:2,overtimeAtPayroll:true,unsentDays:0});
  const run=await openRun(f);await prefillOvertimeFromAttendance(f.ctx,{batchId:run});await generatePayslips(f.ctx,{batchId:run});
  expect([(await slip(run,id)).overtimePay,(await slip(run,above)).overtimePay]).toEqual(['67.50','0.00']);
  const after=await one(id),none=await one(above);
  expect(postings(after)).toEqual([PERIOD]);expect(olderNotes(after)).toEqual([]);expect(olderNotes(none)).toEqual(['olderOvertimeNotPaid']);expect(postings(none)).toEqual(['at_processing']);
  await closeBatch(f.ctx,{batchId:run});expect(postings(await one(above))).toEqual(['not_sent']);expect(postings(await one(id))).toEqual([`${PERIOD} closed`]);
 },180_000);

 it('older overtime where Payroll pays by Pay Item: the payslip has none of it, so the result says that it is not paid, before and after',async()=>{
  const id=(await worker(f,{ruleId:null,name:'Fictional older overtime'})).employmentId;await salary(id,'3120.00');await olderOvertime(id,may(4),120);
  const says=(result:AttendancePayResult)=>{expect(facts(result)).toEqual([['overtime',may(4),'none','120','minutes']]);expect(result.lines[0].amount).toEqual({state:'not_paid'});expect(postings(result)).toEqual(['not_sent']);
   expect(olderNotes(result)).toEqual(['olderOvertimeNoItem']);expect(attendancePayTotals(result)).toMatchObject({overtime:{numerator:'120',denominator:'1'},overtimeAtPayroll:false,overtimeNotPaid:true});};
  says(await one(id));const run=await openRun(f);await prefillOvertimeFromAttendance(f.ctx,{batchId:run});await generatePayslips(f.ctx,{batchId:run});
  expect((await slip(run,id)).overtimePay).toBe('0.00');says(await one(id));
  // The run was made by Pay Item; switching that off afterwards does not change what it paid.
  await withoutPayItems();says(await one(id));
 },180_000);

 it('shift premium: two shifts of 7 h 55 at RM 1.25 an hour are 19.79, rounded once as Payroll does, not 9.90 twice',async()=>{
  await seedPayComponentCatalog(f.ctx);
  const {employmentId:id,shiftId}=await worker(f,{ruleId:null,name:'Fictional premium',shift:{differential:{kind:'flat_hourly',value:1.25}}});
  for(const date of [may(4),may(5)]){await assignShift(f.ctx,{employmentId:id,shiftDate:date,shiftId});await clocked(f,id,date,'09:00','16:55');}
  const before=await one(id);
  expect(before.lines.map(line=>[line.category,line.date,line.payItem?.code,line.amount,line.posting.state])).toEqual([[ 'shift_premium',may(4),'SHIFT_DIFFERENTIAL',{state:'shown',amount:'9.90'},'not_sent'],['shift_premium',may(5),'SHIFT_DIFFERENTIAL',{state:'shown',amount:'9.90'},'not_sent']]);
  expect(attendancePayTotals(before).other).toMatchObject([{category:'shift_premium',effect:'earning',amount:{state:'shown',amount:'19.79'}}]);
  const run=await openRun(f);await prefillShiftDifferentialFromRoster(f.ctx,{batchId:run});
  const [held]=await owner.db.select({amount:s.payrollBatchComponent.amount}).from(s.payrollBatchComponent).innerJoin(s.payComponent,eq(s.payComponent.id,s.payrollBatchComponent.componentId)).where(sql`${s.payrollBatchComponent.batchId}=${run}::uuid and ${s.payComponent.code}='SHIFT_DIFFERENTIAL'`);
  expect(held.amount).toBe('19.79');expect(postings(await one(id))).toEqual([PERIOD]);
  // Another amount in the payroll is not this one.
  await owner.db.update(s.payrollBatchComponent).set({amount:'19.80'}).where(eq(s.payrollBatchComponent.batchId,run));expect(postings(await one(id))).toEqual(['not_sent']);
  // The employee's manager, who is HR in another company only, sees the shifts and not the payroll: nothing says whether it was sent.
  const manager=await worker(f,{ruleId:null,name:'Fictional manager'}),elsewhere=await secondCompany(f);
  await owner.db.insert(s.reportingLine).values({tenantId:f.b.tenantId,subordinateEmploymentId:id,managerEmploymentId:manager.employmentId,lineType:'administrative',validFrom:'2026-01-01',reason:'Fictional line'});
  const seen=await one(id,{ctx:await adminOf([elsewhere.companyId],'hr_admin',manager.personId)});
  expect(seen.lines.map(line=>[line.category,line.date,line.payItem,line.amount,line.posting])).toEqual([may(4),may(5)].map(date=>['shift_premium',date,null,{state:'hidden'},{state:'no_access'}]));
 },180_000);

 it('an allowance: not calculated yet before the transfer, then 0.10 for each of two days, the 0.20 Payroll holds',async()=>{
  await seedPayComponentCatalog(f.ctx);const [component]=await owner.db.select().from(s.payComponent).where(eq(s.payComponent.code,'ATTENDANCE'));
  const id=(await worker(f,{ruleId:null,name:'Fictional allowance'})).employmentId;for(const date of [may(4),may(5)])await clocked(f,id,date,'09:00','18:00');
  const rules=emptyAllowanceRules();rules.attendance.criteria=[{field:'attendanceDays',operator:'gte',value:'1',unit:'days'}];
  const {id:policyId}=await createAllowancePolicy(f.ctx,{companyId:f.b.companyId,code:'FICTDAILY',name:'Fictional daily allowance',amount:'0.10',payComponentId:component.id,effectiveFrom:'2026-01-01',method:'daily',rules});
  const before=await one(id);expect(before.lines).toEqual([]);expect(before.notes).toEqual([{kind:'allowanceNotCalculated'}]);expect(attendancePayTotals(before).allowances).toBeNull();
  const run=await openRun(f),preview=await evaluateAllowancesForPeriod(f.ctx,{policyId,month:PERIOD,batchId:run});await transferAllowancesToBatch(f.ctx,{policyId,batchId:run,expectedDigest:preview.inputDigest});
  const after=await one(id);
  expect(after.lines.map(line=>[line.category,line.date,line.payItem?.code,line.amount,line.posting])).toEqual([may(4),may(5)].map(date=>['allowance',date,'ATTENDANCE',{state:'shown',amount:'0.10'},{state:'sent',payMonth:PERIOD,final:false}]));
  expect(attendancePayTotals(after).allowances).toEqual({state:'shown',amount:'0.20'});expect(after.notes).toEqual([]);
  const [held]=await owner.db.select({amount:s.payrollBatchComponent.amount}).from(s.payrollBatchComponent).where(eq(s.payrollBatchComponent.batchId,run));expect(held.amount).toBe('0.20');
 },180_000);
});

describe('77cc26d7 · a figure that cannot be given says why',()=>{
 it('leave that does not say how much of the day it covers: that date is named and not counted, and Payroll stops for the same date',async()=>{
  const id=(await worker(f,{ruleId:await withSetting('Fictional unclear',{absent:null}),name:'Fictional unclear leave'})).employmentId;
  await clocked(f,id,may(4),'10:30','18:00');await clocked(f,id,may(5),'09:10','18:00');
  await approvedLeave(f,id,{from:may(4),type:'half_day_am'});await approvedLeave(f,id,{from:may(4),type:'hourly',fromTime:'09:00',toTime:'10:00',hours:'1'});
  const result=await one(id);
  expect(result.refusals).toEqual([{reason:'leaveUnknown',date:may(4)}]);expect(facts(result)).toEqual([['late_early',may(5),'LATE','10','minutes']]);
  // What attendance recorded stays visible beside the reason.
  expect(result.recordedDays.find(day=>day.date===may(4))).toMatchObject({lateIn:90});
  const run=await openRun(f);await expect(generatePayslips(f.ctx,{batchId:run})).rejects.toMatchObject({refusal:{reason:'leaveUnknown',date:may(4)}});
 },120_000);

 it('a reader who cannot see the leave gets the reason, no minutes deducted and no absent day',async()=>{
  const id=(await worker(f,{ruleId:await withSetting('Fictional hidden'),name:'Fictional hidden leave'})).employmentId;
  await clocked(f,id,may(4),'09:15','18:00');await approvedLeave(f,id,{from:may(5),type:'full_day'});
  const partner={...await adminOf([f.b.companyId],'payroll_partner'),entitlements:f.ctx.entitlements} as SessionContext,result=await one(id,{ctx:partner});
  expect(result.refusals).toContainEqual({reason:'leaveHidden',date:null});expect(result.lines).toEqual([]);expect(result.recordedDays.some(day=>day.absent)).toBe(false);
  expect(attendancePayTotals(result)).toMatchObject({deducted:null,absentDays:0,absentDeduction:null});
 },120_000);
});

describe('77cc26d7 · overtime of an Overtime Pattern',()=>{
 const hrDay=createPinnedHrDay(),day=hrDay.day;let scope:FixtureScope;
 beforeEach(async()=>{hrDay.pin();f=await deductionBase();await setModule(f.b.tenantId,'typed_pay_components',null);await setSetting(f.b.tenantId,'payroll.individual_txn_pay_enabled',false);f.ctx=await entitledCtx(f.b);scope={b:f.b,ctx:f.ctx,day};},120_000);
 afterEach(()=>hrDay.release());

 it('2 hours and 1.5 hours: counted and not sent, then sent one by one, and 140.00 on the payslip; the warning counts the same days',async()=>{
  const normal=await pricedEarning(scope,{code:'OTN',name:'Fictional Normal Overtime',rule:{kind:'per_hour',rate:40}}),period=await openCutOffPeriod(scope),versionId=await hourPattern(scope,{name:'Fictional hours',itemId:normal});
  const excess=await pricedEarning(scope,{code:'OTX',name:'Fictional Excess',rule:{kind:'per_hour',rate:25}}),id=await limitWorker(scope,{ruleId:await limitGroup(scope,{name:'Fictional group',limit:limitOf(104,excess)}),versionId,name:'Fictional pattern worker'});
  const run=await openRun(f,{period:period.period}),[first,second]=[period.on(0),period.on(1)];
  await overtimeDay(scope,id,first,120);await overtimeDay(scope,id,second,90);
  const ask={month:period.period},unsent=async()=>{const rows=await withTenant(f.ctx,tx=>attendancePayUnsentTx(tx,f.ctx,{companyIds:[f.b.companyId],payMonth:period.period}));return [...rows.values()];};
  const before=await one(id,ask);
  expect(facts(before)).toEqual([['overtime',first,'OTN','2','hours'],['overtime',second,'OTN','1.5','hours']]);expect(postings(before)).toEqual(['not_sent']);
  expect(before.periods.overtime).toEqual({start:period.from,end:period.to});
  expect(attendancePayTotals(before)).toMatchObject({overtime:{numerator:'210',denominator:'1'},overtimeDays:2,unsentDays:2,overtimeAtPayroll:false});
  // The company has a monthly maximum: the hours stay whole here, and the result says that Payroll may move some.
  expect(before.notes).toContainEqual({kind:'monthlyLimit'});
  expect(await unsent()).toEqual([{employmentId:id,companyId:f.b.companyId,days:2}]);
  const [{legalName}]=await owner.db.select({legalName:s.company.legalName}).from(s.company).where(eq(s.company.id,f.b.companyId));
  expect(await attendancePayUnsentCompanies(f.ctx,{companyIds:[f.b.companyId],payMonth:period.period})).toEqual([{companyId:f.b.companyId,company:legalName,employees:1,days:2}]);
  expect(await attendancePayUnsentCompanies(f.ctx,{companyIds:[f.b.companyId],payMonth:period.period,employmentIds:[crypto.randomUUID()]})).toEqual([]);

  await sendDays(f.ctx,run,id,[first]);
  const half=await one(id,ask);expect(attendancePayTotals(half).unsentDays).toBe(1);expect(half.lines.map(line=>line.posting.state)).toEqual(['sent','not_sent']);expect(await unsent()).toEqual([{employmentId:id,companyId:f.b.companyId,days:1}]);
  await sendDays(f.ctx,run,id,[second]);expect(await unsent()).toEqual([]);expect(await attendancePayUnsentCompanies(f.ctx,{companyIds:[f.b.companyId],payMonth:period.period})).toEqual([]);
  await generatePayslips(f.ctx,{batchId:run});expect((await payslipOf(run,id)).overtimePay).toBe('140.00');
  const after=await one(id,ask);expect(facts(after)).toEqual(facts(before));expect(postings(after)).toEqual([period.period]);
 },240_000);

 it('a request that still waits: no overtime is counted, no late minutes are deducted, and the date is named, as Payroll stops for it',async()=>{
  await setModule(f.b.tenantId,'typed_pay_components','active');await setSetting(f.b.tenantId,'payroll.individual_txn_pay_enabled',true);f.ctx=await entitledCtx(f.b);scope={b:f.b,ctx:f.ctx,day};
  const minutes=await minutesItem(f),ruleId=await group(f,'Fictional offset group');await insertRevision(scope,{ruleId,ordinal:1,effectiveFrom:day(1),policy:versionTwo({autoMethod:'intersect'})});await savedSetting(f,{ruleId,from:day(1),minutes});
  const versionId=await rulesPattern(scope,{earningId:await overtimeEarning(scope),name:'Fictional offset pattern',rules:{...PLAIN_RULES,offsetLateness:true}});
  const at=[1,2,3].map(day).find(date=>[1,2,3,4,5].includes(new Date(date+'T00:00:00Z').getUTCDay()))!,id=(await worker(f,{ruleId,name:'Fictional waiting request',shift:{weeklyPattern:[1,2,3,4,5,6,7]}})).employmentId;
  await assignPattern(scope,versionId,[id]);await clock(scope,id,at,'in','09:23:00');await clock(scope,id,at,'out','18:40:00');
  const stored=(work:(tx:Parameters<Parameters<typeof owner.db.transaction>[0]>[0])=>Promise<unknown>)=>owner.db.transaction(async tx=>{await tx.execute(sql`set local session_replication_role = replica`);await work(tx);});
  await stored(tx=>tx.insert(s.attendanceCorrection).values({tenantId:f.b.tenantId,employmentId:id,attendanceDate:at,requestedOtMinutes:40,reason:'Fictional overtime',status:'pending'}));moveTo(scope,4);
  const month=at.slice(0,7),waiting=await one(id,{month});
  expect(waiting.refusals).toContainEqual({reason:'overtimeUnsettled',date:at});expect(waiting.lines).toEqual([]);expect(attendancePayTotals(waiting)).toMatchObject({overtimeDays:0,unsentDays:0,lateIn:23,deducted:null});
  const run=await openRun(f,{period:month});await expect(generatePayslips(f.ctx,{batchId:run})).rejects.toMatchObject({refusal:{reason:'overtimeUnsettled',date:at}});
  await stored(tx=>tx.delete(s.attendanceCorrection).where(eq(s.attendanceCorrection.employmentId,id)));
  expect(facts(await one(id,{month}))).toEqual([['late_early',at,'LATE','23','minutes']]);await generatePayslips(f.ctx,{batchId:run});expect((await lines(id)).map(line=>line.days)).toEqual([[[at,23]]]);
 },240_000);
});
