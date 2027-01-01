/** Board 274894d1 — the replacement public holiday rule for every company. Since revision 2 it is always on, from 1 November 2026 and for
 * every rest day: no version that was saved earlier switches it off, changes it or keeps a company out of it. Versions still decide the
 * public holidays before that date. Also: who the table takes a version from and shows it to, what HR may still decide on a day that
 * payroll or attendance holds, and that an employee whose answer is the same is never written again.
 * Dates: 04 Oct, 08 Nov and 06 Dec 2026 are Sundays. */
import {randomUUID} from 'node:crypto';
import {eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {withTenant} from '../db/client';
import * as schema from '../db/schema';
import {createHoliday,deleteHoliday,updateHoliday} from '../core/admin';
import {adjustReplacementHoliday,earliestReplacementRuleStart,reconcileReplacementHolidays,ReplacementAdjustmentRefused} from '../core/holiday-replacements';
import {openReplacementPlannerTx,replacementRowsTx,type ReplacementPlan} from '../core/holiday-replacement-plan';
import {holidayDatesFor} from '../core/holidays';
import {assignShift,createShift,setRestDay} from '../core/roster';
import {rosterCellDays} from '../core/roster-replacement-holidays';
import {setCompensation} from '../core/comp';
import {sweepReplacementHolidayQueue} from '../scripts/replacement-holiday-sweep';
import {checkIn,checkOut} from '../packs/attendance/service';
import {createBatch,generatePayslips} from '../packs/payroll/service';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {alwaysOn,companyAdmin,employeeSession,holidayEventCount,publicHoliday,replacementBase,revisionCount,rosteredEmployee,ruleInput,saveRule,secondCompany,storedCases,storedVersion,weekShift,workingPolicy} from './helpers/replacement-holiday-fixture';
import {ALWAYS_ON,MONTH_END,NEXT_YEAR,RULE_START,YEAR,daysAfter,on} from './helpers/replacement-holiday-dates';
import {observeStatements} from './helpers/statement-observer';

let b:Base;
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{await resetDb();b=await seedBase();await replacementBase(b);});
const reconcile=(employmentId:string)=>reconcileReplacementHolidays(adminCtx(b),employmentId);
const brief=async(employmentId:string)=>(await storedCases(employmentId)).map(row=>[row.sourceDate,row.status,row.replacementDate,row.reason]);
const planOf=(employmentId:string)=>withTenant(adminCtx(b),async tx=>(await (await openReplacementPlannerTx(tx,{employmentIds:[employmentId]})).plan()).get(employmentId)!);
const planned=(plan:ReplacementPlan)=>plan.outcomes.map(o=>[o.source.id,o.values.sourceDate,o.values.status,o.values.replacementDate,o.values.proposedDate,o.values.reason,o.values.policyId]);
const stored=async(employmentId:string)=>(await storedCases(employmentId)).map(row=>[row.sourceHolidayId,row.sourceDate,row.status,row.replacementDate,row.proposedDate,row.reason,row.policyId]);
const message=async(work:Promise<unknown>)=>work.then(()=>'saved',(error:Error&{cause?:Error})=>`${error.message} ${error.cause?.message??''}`);
const code=async(work:Promise<unknown>)=>work.then(()=>'saved',(error:{code?:string;cause?:{code?:string}})=>error.code??error.cause?.code);

describe('the rule for every company',()=>{
 it('starts on a past date and gives the two examples of the request their dates',async()=>{
  const first=await rosteredEmployee(b,{shiftId:await weekShift(b)}),second=await rosteredEmployee(b,{shiftId:await weekShift(b)});
  // Example 1: the public holiday of 08 Nov 2026 (Sunday, a rest day) moves to 09 Nov 2026.
  await publicHoliday(b,on('2026-11-08'),'Deepavali');await saveRule(b);
  await reconcile(first.employmentId);
  expect(await brief(first.employmentId)).toEqual([[on('2026-11-08'),'allocated',on('2026-11-09'),'public_holiday_on_rest']]);
  // Example 2: 08 and 09 Nov 2026 are public holidays, 10 Nov is a rest day, 11 Nov is worked.
  await publicHoliday(b,on('2026-11-09'),'Fictional second day');await setRestDay(adminCtx(b),{employmentId:second.employmentId,shiftDate:on('2026-11-10')});
  await reconcile(second.employmentId);
  expect(await brief(second.employmentId)).toEqual([[on('2026-11-08'),'allocated',on('2026-11-11'),'public_holiday_on_rest']]);
  expect((await planOf(second.employmentId)).outcomes[0].skipped).toEqual([{date:on('2026-11-09'),kind:'holiday'},{date:on('2026-11-10'),kind:'rest'}]);
  expect(await withTenant(adminCtx(b),tx=>holidayDatesFor(tx,{employmentId:second.employmentId,startDate:on('2026-11-08'),endDate:on('2026-11-12')}))).toEqual(new Set([on('2026-11-08'),on('2026-11-09'),on('2026-11-11')]));
  // The first employee's day is a public holiday now: the replacement moves on by one.
  await reconcile(first.employmentId);
  expect(await brief(first.employmentId)).toEqual([[on('2026-11-08'),'allocated',on('2026-11-10'),'public_holiday_on_rest']]);
 });
 it('names the days it passed over, and why',async()=>{
  const e=await rosteredEmployee(b,{shiftId:await weekShift(b)});await publicHoliday(b,on('2026-11-08'));await publicHoliday(b,on('2026-11-09'));
  await setRestDay(adminCtx(b),{employmentId:e.employmentId,shiftDate:on('2026-11-10')});await saveRule(b);
  const [outcome]=(await planOf(e.employmentId)).outcomes;
  expect(outcome).toMatchObject({changed:true,values:{replacementDate:on('2026-11-11')},skipped:[{date:on('2026-11-09'),kind:'holiday'},{date:on('2026-11-10'),kind:'rest'}]});
 });
 it('can start on 1 January of last year and not a day earlier; one switched-on and one switched-off version for a date',async()=>{
  const first=earliestReplacementRuleStart(),before=`${Number(first.slice(0,4))-1}-12-31`;
  expect(await message(saveRule(b,{effectiveFrom:before}))).toContain('cannot start before 1 January of last year');
  await saveRule(b,{effectiveFrom:first});
  // UNIQUE does not compare empty companies, the index of 11200 does.
  expect(await code(saveRule(b,{effectiveFrom:first}))).toBe('23505');
  expect(await code(saveRule(b,{effectiveFrom:first,confirmed:false}))).toBe('saved');
  expect(await code(saveRule(b,{effectiveFrom:first,confirmed:false}))).toBe('23505');
 });
 it('is taken from an administrator of every company only; a company administrator reads it, an employee does not',async()=>{
  const scoped=await companyAdmin(b,b.companyId),e=await rosteredEmployee(b,{shiftId:await weekShift(b)}),employee=await employeeSession(b,e);
  for(const who of [scoped,employee])expect(await code(withTenant(who,tx=>tx.insert(schema.replacementHolidayPolicy).values({...ruleInput(),tenantId:b.tenantId,createdBy:'forged'})))).toBe('42501');
  await saveRule(b);
  const read=(who:Parameters<typeof withTenant>[0])=>withTenant(who,async tx=>(await tx.select().from(schema.replacementHolidayPolicy)).map(row=>row.companyId));
  expect(await read(scoped)).toEqual([null]);
  expect(await read(employee)).toEqual([]);
  expect(await read(adminCtx(await seedBase()))).toEqual([]);
 });
 it('is there for a new organisation from the start, once, and leaves an earlier start alone',async()=>{
  const versions=async(tenantId:string)=>(await owner.db.select().from(schema.replacementHolidayPolicy).where(eq(schema.replacementHolidayPolicy.tenantId,tenantId))).map(row=>[row.companyId,row.effectiveFrom,row.confirmed,row.restMode,row.halfEligible,row.searchDays]);
  const fresh=await seedBase();
  await alwaysOn(fresh.tenantId);await alwaysOn(fresh.tenantId);
  expect(await versions(fresh.tenantId)).toEqual([[null,ALWAYS_ON,true,'scheduled_rest',true,366]]);
  await saveRule(b);await alwaysOn(b.tenantId);
  expect(await versions(b.tenantId)).toEqual([[null,RULE_START,true,'scheduled_rest',true,366]]);
 });
 it('reaches a company that is created later, also one that has a rule of its own',async()=>{
  await saveRule(b);
  const later=await secondCompany(b),shiftId=await weekShift(b,[1,2,3,4,5]);
  const there=await rosteredEmployee(b,{shiftId,...later});
  for(const date of [on('2026-11-07'),on('2026-11-08')])await publicHoliday(b,date,'Fictional weekend',later.companyId);
  // Saturday and Sunday are rest days: both holidays move, one after the other.
  const both=[[on('2026-11-07'),'allocated',on('2026-11-09'),'public_holiday_on_rest'],[on('2026-11-08'),'allocated',on('2026-11-10'),'public_holiday_on_rest']];
  await reconcile(there.employmentId);expect(await brief(there.employmentId)).toEqual(both);
  // Its own rule, for the last rest day of the week only, was saved before the rule was always on. Nor does one that is switched off count.
  await saveRule(b,{companyId:later.companyId,restMode:'last_weekly_rest'});await saveRule(b,{companyId:later.companyId,effectiveFrom:on('2026-11-02'),confirmed:false});
  expect(await reconcile(there.employmentId)).toMatchObject({changed:0});expect(await brief(there.employmentId)).toEqual(both);
 });
 it('leaves the public holidays before 1 November 2026 to the versions that were saved for them',async()=>{
  const own=await secondCompany(b),off=await secondCompany(b,'Fictional Gamma Sdn Bhd'),shiftId=await weekShift(b,[1,2,3,4,5]);
  await storedVersion(b,{effectiveFrom:'2026-01-01'});
  // One company counted the last rest day of the week only; another had the rule switched off and followed the organisation from September.
  await storedVersion(b,{companyId:own.companyId,effectiveFrom:'2026-01-01',restMode:'last_weekly_rest'});
  await storedVersion(b,{companyId:off.companyId,effectiveFrom:'2026-01-01',confirmed:false});await storedVersion(b,{companyId:off.companyId,effectiveFrom:'2026-09-01',confirmed:false,followsOrganisation:true});
  const [there,stopped]=[await rosteredEmployee(b,{shiftId,...own}),await rosteredEmployee(b,{shiftId,...off})];
  for(const date of ['2026-08-30','2026-10-03','2026-10-04','2026-11-07','2026-11-08'])for(const {companyId} of [own,off])await publicHoliday(b,date,'Fictional weekend',companyId);
  await reconcile(there.employmentId);await reconcile(stopped.employmentId);
  // Its rule gave nothing for the Saturday of October.
  expect(await brief(there.employmentId)).toEqual([['2026-08-30','allocated','2026-08-31','public_holiday_on_rest'],['2026-10-04','allocated','2026-10-05','public_holiday_on_rest'],
   ['2026-11-07','allocated','2026-11-09','public_holiday_on_rest'],['2026-11-08','allocated','2026-11-10','public_holiday_on_rest']]);
  expect(await brief(stopped.employmentId)).toEqual([['2026-08-30','review',null,'policy_unconfirmed'],
   ['2026-10-03','allocated','2026-10-05','public_holiday_on_rest'],['2026-10-04','allocated','2026-10-06','public_holiday_on_rest'],
   ['2026-11-07','allocated','2026-11-09','public_holiday_on_rest'],['2026-11-08','allocated','2026-11-10','public_holiday_on_rest']]);
 });
 it('follows a public holiday that HR adds, moves to another date, and removes',async()=>{
  await saveRule(b);const e=await rosteredEmployee(b,{shiftId:await weekShift(b)}),admin=adminCtx(b);
  // The minute check does this from the queue that the change itself fills.
  const check=async()=>{const pass=await sweepReplacementHolidayQueue(owner);expect(pass.failed).toBe(0);expect(pass.processed).toBeGreaterThan(0);return brief(e.employmentId);};
  await check();
  const added=await createHoliday(admin,{country:'MY',holidayDate:on('2026-11-08'),name:'Fictional Added'});
  expect(await check()).toEqual([[on('2026-11-08'),'allocated',on('2026-11-09'),'public_holiday_on_rest']]);
  await updateHoliday(admin,{id:added.id,holidayDate:on('2026-11-15')});
  expect(await check()).toEqual([[on('2026-11-15'),'allocated',on('2026-11-16'),'public_holiday_on_rest']]);
  // The case and its history point at the public holiday: Remove is refused. Out of the employee's calendar, the day is taken back.
  expect(await code(deleteHoliday(admin,{id:added.id}))).toBe('23503');
  await updateHoliday(admin,{id:added.id,state:'Sabah'});
  expect(await check()).toEqual([[on('2026-11-15'),'not_required',null,'source_no_longer_applicable']]);
  await updateHoliday(admin,{id:added.id,state:null});
  expect(await check()).toEqual([[on('2026-11-15'),'allocated',on('2026-11-16'),'public_holiday_on_rest']]);
  // Inactive or tentative again: HR decides, and the day stays until then.
  await updateHoliday(admin,{id:added.id,active:false});
  expect(await check()).toEqual([[on('2026-11-15'),'review',on('2026-11-16'),'source_unconfirmed']]);
 });
 it('is not changed and not switched off by a version that was saved for 1 November 2026 or later',async()=>{
  await saveRule(b);const e=await rosteredEmployee(b,{shiftId:await weekShift(b,[1,2,3,4,5])});
  for(const date of [on('2026-11-07'),on('2026-11-08'),on('2026-12-05')])await publicHoliday(b,date);
  const given=[[on('2026-11-07'),'allocated',on('2026-11-09'),'public_holiday_on_rest'],[on('2026-11-08'),'allocated',on('2026-11-10'),'public_holiday_on_rest'],[on('2026-12-05'),'allocated',on('2026-12-07'),'public_holiday_on_rest']];
  await reconcile(e.employmentId);expect(await brief(e.employmentId)).toEqual(given);
  await saveRule(b,{effectiveFrom:on('2026-11-01'),restMode:'last_weekly_rest',halfEligible:false,searchDays:1});await saveRule(b,{effectiveFrom:on('2026-12-01'),confirmed:false});
  expect(planned(await planOf(e.employmentId)).map(row=>row.slice(1,4))).toEqual(given.map(row=>row.slice(0,3)));
  await reconcile(e.employmentId);expect(await brief(e.employmentId)).toEqual(given);
 });
 it('creates no case for a public holiday before its start in a year that is over',async()=>{
  const e=await rosteredEmployee(b,{shiftId:await weekShift(b),hiredOn:'2024-01-01'}),sunday=(from:string)=>{let date=from;while(new Date(date+'T00:00:00Z').getUTCDay())date=daysAfter(date,1);return date;};
  const thisYear=`${Number(earliestReplacementRuleStart().slice(0,4))+1}-06-01`,[early,first,current]=[sunday(daysAfter(ALWAYS_ON,-20)),sunday(daysAfter(ALWAYS_ON,20)),sunday(thisYear)];
  for(const date of [early,first,current])await publicHoliday(b,date);
  // An organisation without any version, which no installation has: this year and next only, and HR is asked.
  await reconcile(e.employmentId);
  expect(await brief(e.employmentId)).toEqual([[current,'review',null,'policy_unconfirmed']]);
  await alwaysOn(b.tenantId);await reconcile(e.employmentId);
  expect(await brief(e.employmentId)).toEqual([[first,'allocated',daysAfter(first,1),'public_holiday_on_rest'],[current,'allocated',daysAfter(current,1),'public_holiday_on_rest']]);
 });
});

describe('a day before 1 November 2026 whose rule was switched off later',()=>{
 it('stays as it is, and HR can still change it; one that is no longer a working day is HR\'s to decide',async()=>{
  const version=await storedVersion(b,{effectiveFrom:'2026-01-01'}),e=await rosteredEmployee(b,{shiftId:await weekShift(b)});
  for(const date of ['2026-10-04','2026-10-11'])await publicHoliday(b,date);
  await reconcile(e.employmentId);
  const before=await storedCases(e.employmentId),revisions=await revisionCount(e.employmentId);
  expect(before.map(row=>[row.replacementDate,row.policyId])).toEqual([['2026-10-05',version.id],['2026-10-12',version.id]]);
  await storedVersion(b,{effectiveFrom:'2026-10-01',confirmed:false});
  const events=await holidayEventCount(b.tenantId);
  expect(await reconcile(e.employmentId)).toMatchObject({changed:0,review:0});
  expect(await storedCases(e.employmentId)).toEqual(before);expect(await revisionCount(e.employmentId)).toBe(revisions);expect(await holidayEventCount(b.tenantId)).toBe(events);
  await adjustReplacementHoliday(adminCtx(b),{allocationId:before[0].id,date:'2026-10-06',reason:'Fictional decision after the rule was switched off.'});
  await setRestDay(adminCtx(b),{employmentId:e.employmentId,shiftDate:'2026-10-12'});await reconcile(e.employmentId);
  expect((await storedCases(e.employmentId)).map(row=>[row.status,row.replacementDate,row.manual,row.reason])).toEqual([['allocated','2026-10-06',true,'manual_adjustment'],['review','2026-10-12',false,'policy_unconfirmed']]);
 });
});

describe('a case that did not change is never written again',()=>{
 it('keeps a row written by the previous build, whatever it put in its digest and its rule',async()=>{
  await saveRule(b);const shiftId=await weekShift(b),e=await rosteredEmployee(b,{shiftId});
  await publicHoliday(b,on('2026-11-08'));await publicHoliday(b,on('2026-12-06'));await owner.db.insert(schema.holiday).values({tenantId:b.tenantId,country:'MY',companyId:b.companyId,holidayDate:on('2026-12-13'),name:'Fictional tentative',tentative:true});
  await reconcile(e.employmentId);
  // The previous build hashed the whole rule row, the calendar and every schedule day of the year into input_digest.
  await owner.client`update replacement_holiday set input_digest='previous-build-digest' where employment_id=${e.employmentId}::uuid`;
  const before=await storedCases(e.employmentId),revisions=await revisionCount(e.employmentId),events=await holidayEventCount(b.tenantId);
  expect(before.map(row=>row.reason)).toEqual(['public_holiday_on_rest','public_holiday_on_rest','source_unconfirmed']);
  await owner.client`update replacement_holiday_queue set requested_at=now()-interval '1 minute',claimed_at=null`;
  expect(await sweepReplacementHolidayQueue(owner)).toMatchObject({processed:1,changed:0,failed:0});
  expect(await reconcile(e.employmentId)).toMatchObject({changed:0});
  expect(await storedCases(e.employmentId)).toEqual(before);expect(await revisionCount(e.employmentId)).toBe(revisions);expect(await holidayEventCount(b.tenantId)).toBe(events);
 });
 it('gives a holiday that was tentative its day once HR confirms it, also on another date',async()=>{
  await saveRule(b);const e=await rosteredEmployee(b,{shiftId:await weekShift(b)});
  const [tentative]=await owner.db.insert(schema.holiday).values({tenantId:b.tenantId,country:'MY',companyId:b.companyId,holidayDate:on('2026-11-08'),name:'Fictional tentative',tentative:true}).returning();
  await reconcile(e.employmentId);expect(await brief(e.employmentId)).toEqual([[on('2026-11-08'),'review',null,'source_unconfirmed']]);
  await owner.db.update(schema.holiday).set({holidayDate:on('2026-11-15'),tentative:false}).where(eq(schema.holiday.id,tentative.id));
  await reconcile(e.employmentId);expect(await brief(e.employmentId)).toEqual([[on('2026-11-15'),'allocated',on('2026-11-16'),'public_holiday_on_rest']]);
  await owner.db.update(schema.holiday).set({holidayDate:on('2026-11-22')}).where(eq(schema.holiday.id,tentative.id));
  await reconcile(e.employmentId);expect(await brief(e.employmentId)).toEqual([[on('2026-11-22'),'allocated',on('2026-11-23'),'public_holiday_on_rest']]);
  await owner.db.update(schema.holiday).set({holidayDate:on('2026-11-24')}).where(eq(schema.holiday.id,tentative.id));
  await reconcile(e.employmentId);expect((await brief(e.employmentId))[0].slice(1)).toEqual(['not_required',null,'original_working_day']);
 });
});

describe('days that attendance or payroll holds, with a rule that starts in the past',()=>{
 // Sundays: the last day of a month, 31 May 2026, whose day is in the pay period after it; 30 August; 08 November. The Mondays after them.
 const PAID=MONTH_END,WORKED=daysAfter(PAID,91),FREE=daysAfter(PAID,161),[PAID_DAY,WORKED_DAY,FREE_DAY]=[PAID,WORKED,FREE].map(date=>daysAfter(date,1));
 async function heldEmployee(status:'processed'|'closed'='processed'){
  const e=await rosteredEmployee(b,{shiftId:await weekShift(b)}),ctx=adminCtx(b);
  for(const date of [PAID,WORKED,FREE])await publicHoliday(b,date);
  await setCompensation(ctx,{employmentId:e.employmentId,basicSalary:4000,monthlyAllowance:0,effectiveFrom:'2025-01-01'});
  await checkIn(ctx,{employmentId:e.employmentId,date:WORKED_DAY,time:'09:00'});await checkOut(ctx,{employmentId:e.employmentId,date:WORKED_DAY,time:'18:00'});
  const {batchId}=await createBatch(ctx,{companyId:b.companyId,payPeriod:PAID_DAY.slice(0,7)});await generatePayslips(ctx,{batchId});
  if(status==='closed')await owner.db.update(schema.payrollBatch).set({status}).where(eq(schema.payrollBatch.id,batchId));
  return {e,batchId};
 }
 const facts=async(employmentId:string)=>({
  attendance:await owner.db.select().from(schema.attendance).where(eq(schema.attendance.employmentId,employmentId)),
  payslips:await owner.db.select().from(schema.payslip).where(eq(schema.payslip.employmentId,employmentId)),
  batches:await owner.db.select().from(schema.payrollBatch).where(eq(schema.payrollBatch.companyId,b.companyId)),
 });
 it.each(['processed','closed'] as const)('the first check changes neither the recorded day nor the %s payroll, and proposes the date',async status=>{
  const {e}=await heldEmployee(status),before=await facts(e.employmentId);
  expect(before.attendance).toHaveLength(1);expect(before.payslips).toHaveLength(1);expect(before.attendance[0].dayType).toBe('workday');
  await saveRule(b);const plan=await planOf(e.employmentId);
  expect(await sweepReplacementHolidayQueue(owner)).toMatchObject({processed:1,changed:3,failed:0});
  expect((await storedCases(e.employmentId)).map(row=>[row.sourceDate,row.status,row.replacementDate,row.proposedDate,row.reason])).toEqual([
   [PAID,'review',null,PAID_DAY,'payroll_protected'],
   [WORKED,'review',null,WORKED_DAY,'recorded_attendance'],
   [FREE,'allocated',FREE_DAY,null,'public_holiday_on_rest']]);
  // The question on screen, which only reads, gave the same three answers.
  expect(planned(plan)).toEqual(await stored(e.employmentId));
  expect(await facts(e.employmentId)).toEqual(before);
  expect(await withTenant(adminCtx(b),tx=>holidayDatesFor(tx,{employmentId:e.employmentId,startDate:PAID,endDate:WORKED_DAY}))).toEqual(new Set([PAID,WORKED]));
 });
 it('the question on screen takes no lock',async()=>{
  const {e}=await heldEmployee();await saveRule(b);
  const observed=await observeStatements(()=>planOf(e.employmentId));
  expect(observed.result.outcomes).toHaveLength(3);
  const all=observed.statements.map(s=>s.sql).join('\n');
  expect(observed.statements.length).toBeGreaterThan(5);
  expect(all).not.toMatch(/for (update|share|no key update|key share)|pg_advisory|lock table|attendance_payroll_protection\(/i);
  expect(all).toContain('attendance_payroll_protection_read');
 });
 it('HR may record that no day is required, may choose a day in a later pay period, and may not choose one that is held',async()=>{
  const {e,batchId}=await heldEmployee(),ctx=adminCtx(b);await saveRule(b);await reconcile(e.employmentId);
  const [paid,worked]=await storedCases(e.employmentId),before=await facts(e.employmentId);
  const refusal=async(work:Promise<unknown>)=>work.then(()=>null,(error:unknown)=>error instanceof ReplacementAdjustmentRefused?[error.reason,error.day]:String(error));
  expect(await refusal(adjustReplacementHoliday(ctx,{allocationId:paid.id,date:PAID_DAY,reason:'Fictional forced choice.'}))).toEqual(['payroll',PAID_DAY]);
  expect(await refusal(adjustReplacementHoliday(ctx,{allocationId:worked.id,date:WORKED_DAY,reason:'Fictional forced choice.'}))).toEqual(['attendance',WORKED_DAY]);
  expect(await storedCases(e.employmentId)).toEqual(expect.arrayContaining([paid,worked]));
  // No date before and none after: nothing of it reaches pay, so a processed run does not stand in the way.
  await adjustReplacementHoliday(ctx,{allocationId:paid.id,date:null,reason:'Paid in lieu, fictional.'});
  await adjustReplacementHoliday(ctx,{allocationId:worked.id,date:daysAfter(FREE,2),reason:'Fictional later day, agreed with the employee.'});
  expect((await storedCases(e.employmentId)).slice(0,2)).toMatchObject([
   {status:'not_required',manual:true,replacementDate:null,manualReason:'Paid in lieu, fictional.'},
   {status:'allocated',manual:true,replacementDate:daysAfter(FREE,2)}]);
  expect(await facts(e.employmentId)).toEqual(before);
  expect((await owner.db.select().from(schema.payrollBatch).where(eq(schema.payrollBatch.id,batchId)))[0].status).toBe('processed');
  // The decisions survive the daily check.
  expect(await reconcile(e.employmentId)).toMatchObject({changed:0});
 });
 it('an administrator of the company adjusts a case under the rule for every company, and nobody outside it does',async()=>{
  await saveRule(b);const e=await rosteredEmployee(b,{shiftId:await weekShift(b)});await publicHoliday(b,on('2026-11-08'));await reconcile(e.employmentId);
  const [row]=await storedCases(e.employmentId),other=await secondCompany(b);
  await expect(adjustReplacementHoliday(await companyAdmin(b,other.companyId),{allocationId:row.id,date:on('2026-11-10'),reason:'Forged from another company.'})).rejects.toThrow();
  await expect(async()=>adjustReplacementHoliday(await employeeSession(b,e),{allocationId:row.id,date:on('2026-11-10'),reason:'Forged by the employee.'})).rejects.toThrow('Only an HR administrator');
  await adjustReplacementHoliday(await companyAdmin(b,b.companyId),{allocationId:row.id,date:on('2026-11-10'),reason:'Fictional company decision.'});
  expect((await storedCases(e.employmentId))[0]).toMatchObject({status:'allocated',manual:true,replacementDate:on('2026-11-10'),policyId:row.policyId});
  // Back to the rule: the change of this one employee goes first in the queue.
  await adjustReplacementHoliday(adminCtx(b),{allocationId:row.id,date:null,reason:'Follow the rule again.',releaseToAutomatic:true});
  expect((await owner.db.select().from(schema.replacementHolidayQueue).where(eq(schema.replacementHolidayQueue.employmentId,e.employmentId)))[0].individual).toBe(true);
  expect(await sweepReplacementHolidayQueue(owner)).toMatchObject({failed:0});
  expect((await storedCases(e.employmentId))[0]).toMatchObject({status:'allocated',manual:false,replacementDate:on('2026-11-09')});
 });
});

describe('the queue behind the first check',()=>{
 const queue=async()=>new Map((await owner.db.select().from(schema.replacementHolidayQueue)).map(row=>[row.employmentId,row]));
 it('counts who was checked since the rule was saved; a company rule queues that company only',async()=>{
  const other=await secondCompany(b),shiftId=await weekShift(b),here=await rosteredEmployee(b,{shiftId}),there=await rosteredEmployee(b,{shiftId,...other});
  const progress=async(ctx=adminCtx(b))=>withTenant(ctx,async tx=>[...await tx.execute(sql`select employees,checked,failed,unsettled,to_json(attention) as attention from app.replacement_holiday_check_progress()`)][0] as {employees:number;checked:number;failed:number;unsettled:number;attention:string[]});
  expect(await sweepReplacementHolidayQueue(owner)).toMatchObject({processed:2,failed:0});
  expect(await progress()).toEqual({employees:2,checked:2,failed:0,unsettled:0,attention:[]});
  await saveRule(b);
  expect(await progress()).toEqual({employees:2,checked:0,failed:0,unsettled:0,attention:[]});
  expect([...(await queue()).values()].map(row=>row.individual)).toEqual([false,false]);
  expect(await progress(await companyAdmin(b,other.companyId))).toMatchObject({employees:1,checked:0});
  expect(await progress(await employeeSession(b,here))).toEqual({employees:0,checked:0,failed:0,unsettled:0,attention:[]});
  await sweepReplacementHolidayQueue(owner);expect(await progress()).toMatchObject({checked:2});
  const before=await queue();
  await saveRule(b,{companyId:other.companyId});
  const after=await queue();
  expect(after.get(here.employmentId)).toEqual(before.get(here.employmentId));
  expect(after.get(there.employmentId)!.generation).toBeGreaterThan(before.get(there.employmentId)!.generation);
  expect(await progress()).toMatchObject({employees:2,checked:1});
 });
 it('serves the change of one employee before the check of everybody, keeps what the time did not allow, and names a failure',async()=>{
  const shiftId=await weekShift(b),people=[];for(let n=0;n<4;n++)people.push(await rosteredEmployee(b,{shiftId}));
  await publicHoliday(b,on('2026-11-08'));await sweepReplacementHolidayQueue(owner);await saveRule(b);
  const last=people[3].employmentId;
  // The three others have waited longer; the roster change of the fourth still goes first.
  await setRestDay(adminCtx(b),{employmentId:last,shiftDate:on('2026-11-09')});
  expect((await queue()).get(last)!.individual).toBe(true);
  expect(await sweepReplacementHolidayQueue(owner,{limitPerTenant:1})).toMatchObject({processed:1,changed:1});
  expect((await storedCases(last))[0].replacementDate).toBe(on('2026-11-10'));expect((await queue()).get(last)).toMatchObject({individual:false,claimedAt:null});
  // The time ends after the first employee of a claim: the others are given back and wait for the next pass.
  let now=0;
  expect(await sweepReplacementHolidayQueue(owner,{budgetMs:3,clock:()=>now++})).toMatchObject({processed:1,changed:1,failed:0});
  expect([...(await queue()).values()].filter(row=>row.claimedAt)).toEqual([]);
  expect(await sweepReplacementHolidayQueue(owner)).toMatchObject({processed:2,changed:2,failed:0});
 });
 it('gives the rows, the list and the progress of administered employees only',async()=>{
  await saveRule(b);const other=await secondCompany(b),shiftId=await weekShift(b),here=await rosteredEmployee(b,{shiftId}),there=await rosteredEmployee(b,{shiftId,...other});
  await publicHoliday(b,on('2026-11-08'));await publicHoliday(b,on('2026-11-08'),'Fictional Beta',other.companyId);await sweepReplacementHolidayQueue(owner);
  const ids=[here.employmentId,there.employmentId],seen=async(ctx:Parameters<typeof withTenant>[0])=>(await withTenant(ctx,tx=>replacementRowsTx(tx,ids))).map(row=>row.employmentId).sort();
  expect(await seen(adminCtx(b))).toEqual([...ids].sort());
  expect(await seen(await companyAdmin(b,other.companyId))).toEqual([there.employmentId]);
  expect(await seen(await employeeSession(b,here))).toEqual([]);
  expect(await seen(adminCtx(await seedBase()))).toEqual([]);
 });
});

describe('roster rows that are not saved yet',()=>{
 it('are read by the same resolver as the stored roster: rest day, another shift, a cleared cell',async()=>{
  await saveRule(b);const ctx=adminCtx(b),shiftId=await weekShift(b),sundays=(await createShift(ctx,{name:'Fictional Sunday',code:randomUUID().slice(0,8),startTime:'09:00',endTime:'18:00',breakMinutes:60})).id;
  const e=await rosteredEmployee(b,{shiftId});await publicHoliday(b,on('2026-11-08'));await reconcile(e.employmentId);
  const id=e.employmentId,ask=async(date:string,change:{kind:'rest'}|{kind:'clear'}|{kind:'shift';shiftId:string})=>withTenant(ctx,async tx=>{
   const planner=await openReplacementPlannerTx(tx,{employmentIds:[id],changes:rosterCellDays([{employmentId:id,date,change}]).changes,rosterDates:new Map([[id,[date]]])});
   return (await planner.plan()).get(id)!.outcomes.map(o=>[o.old?.replacementDate??null,o.values.replacementDate,o.values.status,o.changed]);
  });
  // A rest day on the replacement itself moves it; it is not on a public holiday, and must not be missed.
  expect(await ask(on('2026-11-09'),{kind:'rest'})).toEqual([[on('2026-11-09'),on('2026-11-10'),'allocated',true]]);
  // The holiday is worked: the replacement is taken back.
  expect(await ask(on('2026-11-08'),{kind:'shift',shiftId:sundays})).toEqual([[on('2026-11-09'),null,'not_required',true]]);
  expect(await ask(on('2026-11-12'),{kind:'rest'})).toEqual([]);
  await setRestDay(ctx,{employmentId:id,shiftDate:on('2026-11-09')});await reconcile(id);
  expect((await storedCases(id))[0].replacementDate).toBe(on('2026-11-10'));
  // The rest day goes again: the replacement comes back to the earlier date.
  expect(await ask(on('2026-11-09'),{kind:'clear'})).toEqual([[on('2026-11-10'),on('2026-11-09'),'allocated',true]]);
  await assignShift(ctx,{employmentId:id,shiftDate:on('2026-11-09'),shiftId});await reconcile(id);
  expect((await storedCases(id))[0].replacementDate).toBe(on('2026-11-09'));
 });
 it('two holidays in a row, the end of a month and the last day of service',async()=>{
  await saveRule(b);await workingPolicy(b,b.companyId);
  const e=await rosteredEmployee(b,{shiftId:await weekShift(b,[1,2,3,4,5])}),leaver=await rosteredEmployee(b,{shiftId:await weekShift(b)});
  await publicHoliday(b,on('2027-01-02'));await publicHoliday(b,on('2027-01-03'));await publicHoliday(b,MONTH_END);await publicHoliday(b,on('2026-11-08'));
  await reconcile(e.employmentId);
  // Two rest days, two holidays: two different days. The last day of a month gives the first of the next.
  expect((await brief(e.employmentId)).map(row=>[row[0],row[2]])).toEqual([[MONTH_END,daysAfter(MONTH_END,1)],[on('2026-11-08'),on('2026-11-09')],[on('2027-01-02'),on('2027-01-04')],[on('2027-01-03'),on('2027-01-05')]]);
  await owner.db.update(schema.employment).set({terminatedOn:on('2026-11-08')}).where(eq(schema.employment.id,leaver.employmentId));
  await reconcile(leaver.employmentId);
  expect((await brief(leaver.employmentId)).at(-1)).toEqual([on('2026-11-08'),'review',null,'search_exhausted']);
 });
 it('the turn of the year: 31 December and 1 January are public holidays, 2 January is a rest day',async()=>{
  const e=await rosteredEmployee(b,{shiftId:await weekShift(b,[1,2,3,4,5,6,7])}),newYear=(day:string)=>`${NEXT_YEAR}-01-${day}`;await saveRule(b);
  for(const date of [`${YEAR}-12-31`,newYear('01')])await publicHoliday(b,date);
  for(const shiftDate of [`${YEAR}-12-31`,newYear('02')])await setRestDay(adminCtx(b),{employmentId:e.employmentId,shiftDate});
  await reconcile(e.employmentId);
  expect(await brief(e.employmentId)).toEqual([[`${YEAR}-12-31`,'allocated',newYear('03'),'public_holiday_on_rest']]);
  expect((await planOf(e.employmentId)).outcomes[0].skipped).toEqual([{date:newYear('01'),kind:'holiday'},{date:newYear('02'),kind:'rest'}]);
 });
});
