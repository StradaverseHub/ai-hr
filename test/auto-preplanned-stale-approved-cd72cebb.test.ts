/**
 * Board cd72cebb Stage 2 — an APPROVED auto plan that went out of date, from the held payroll run to the payslip. Payroll refuses
 * an approved plan made under an earlier Overtime Setting or employer (packs/attendance/policy-plan-input.ts), so its day is
 * refused and holds the run. HR withdraws the plan, and:
 *
 *  - while the plan's start is still ahead the date gets a new plan for approval at once, and the overtime is paid when it is approved;
 *  - for a date that has passed the overtime is not paid until a new overtime request is approved; the screens say so before HR
 *    withdraws, and that request really pays, once;
 *  - the day is counted again whatever setting the plan was filed under, so the withdrawal alone frees the run;
 *  - every such plan of a past date stays listed until the payroll month that pays its overtime is closed;
 *  - the refusal says, for each day, which of the three remedies fits it.
 *
 * Everyone works 09:00 to 18:00 and clocks out at 19:30; the plan is 18:00 to 20:00. RM 12 an hour × 1.5, so the 90 minutes are
 * RM 27.00. Real PostgreSQL, workflows, worker ticks, clockings and payslips. A setting only accepts a future start by the database
 * clock, so dates are counted from the real today and the process clock moves ahead. A clock-in is recorded while its date is not
 * the process clock's today: the database takes the personnel facts of a day on its own today only. All names are invented.
 */
import {and,eq} from 'drizzle-orm';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {OvertimeBackdateNotAllowedError,cancelPlannedOvertime} from '../core/attendance';
import {attendanceApplicationDetail} from '../core/attendance-application-history';
import {createMovementEvent,editMovementEvent,movementHistory} from '../core/movement';
import {closeAll,migrateTestDb,owner,type Base} from './harness';
import {lockDates,openDates} from './helpers/attendance-close-fixture';
import {autoPlansOf,clockAt,drain,employeeCtx,planOn,runNightly,switchOff,switchOn,type Approver} from './helpers/auto-preplanned-fixture';
import {PAID,approveBy,closedRunOf,journeyBase,journeySteps,markOf,moveTo,payableWorker,requestOvertime,weekShiftIn} from './helpers/auto-preplanned-journey';
import {countedOvertime,dayFromToday as day,onDay,saveOvertimeSetting,transferableMinutes} from './helpers/auto-preplanned-setting-fixture';

let at:Awaited<ReturnType<typeof journeyBase>>,b:Base,ctx:SessionContext,approver:Approver,ruleId:string,shiftId:string,next:(typeof at)['next'],steps:ReturnType<typeof journeySteps>;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async()=>{at=await journeyBase();({b,ctx,approver,ruleId,shiftId,next}=at);steps=journeySteps(at);});
afterEach(()=>{vi.useRealTimers();});

const intersect:typeof steps.intersect=over=>steps.intersect(over),clock:typeof steps.clock=(...p)=>steps.clock(...p),clocked:typeof steps.clocked=(...p)=>steps.clocked(...p);
const withdraw:typeof steps.withdraw=(...p)=>steps.withdraw(...p),runOf:typeof steps.runOf=(...p)=>steps.runOf(...p),heldBy:typeof steps.heldBy=(...p)=>steps.heldBy(...p),paid:typeof steps.paid=(...p)=>steps.paid(...p);
const live=async(employmentId:string,date:string)=>(await autoPlansOf(employmentId)).filter(row=>row.attendanceDate===date&&row.status!=='cancelled');
/** What the application's page says before HR withdraws the plan. */
async function effectOf(correctionId:string){
 const companies=await owner.db.select({id:schema.company.id}).from(schema.company).where(eq(schema.company.tenantId,b.tenantId)),detail=await attendanceApplicationDetail(ctx,companies.map(row=>row.id),correctionId);
 if(!detail)throw new Error('expected the application');
 return detail.planWithdrawal;
}
/** An employee whose auto plan of `date` is approved, on the shift with the plan 18:00 to 20:00. */
async function withApprovedPlan(name:string,date:string){
 const who=await payableWorker(b,ctx,shiftId,name);
 await switchOn(ctx,shiftId,'18:00','20:00',day(1));await drain(b);
 const plan=planOn(await autoPlansOf(who.employmentId),date,'pending');await approveBy(approver,plan.id);
 return {who,plan};
}

describe('after a change of the Overtime Setting',()=>{
 it('a date still ahead: the run is held, HR withdraws the plan, a new one is filed at once, and its approval is paid',async()=>{
  await intersect();
  const date=day(4),{who,plan}=await withApprovedPlan('Fictional Ahead',date);
  onDay(2);await intersect();
  expect((await drain(b)).result).toMatchObject({outdated:1,outdatedPlans:[{id:plan.id,date,cause:'settingChanged',approved:true}]});
  // The morning of the day itself: clocked in, and Payroll is processed.
  await clock(who.employmentId,date,'in');onDay(4);
  const batch=await runOf(date);
  expect(await heldBy(batch)).toEqual([['Fictional Ahead',date,['withdraw','clock']]]);
  expect(await effectOf(plan.id)).toEqual({outcome:'filedAgain',tooOld:null});
  await withdraw(plan.id);
  // This date, and the two days the next fourteen have gained since the job last ran.
  expect((await drain(b)).result).toMatchObject({trigger:'rules',created:3,refused:0,outdated:0});
  const again=planOn(await live(who.employmentId,date),date,'pending');
  expect(again.id).not.toBe(plan.id);
  // It is a plan like any other: it waits for its approver, and only its approval is paid.
  clockAt(date,'20:00');await clock(who.employmentId,date,'out');
  expect(await heldBy(batch)).toEqual([['Fictional Ahead',date,['decide']]]);
  await approveBy(approver,again.id);
  expect(transferableMinutes(await countedOvertime(ctx,who.employmentId,date))).toBe(90);
  expect(await paid(who,date,batch)).toBe(PAID);
 },300_000);

 it('a date that has passed: listed until HR withdraws it, then nothing is paid until a new overtime request is approved, which is paid once',async()=>{
  await intersect();
  const date=day(4),{who,plan}=await withApprovedPlan('Fictional Past',date);
  onDay(2);await intersect();await drain(b);await clocked(who.employmentId,date);
  onDay(6);
  const batch=await runOf(date);
  expect(await heldBy(batch)).toEqual([['Fictional Past',date,['withdraw']]]);
  expect((await runNightly(b,ctx)).result.outdatedPlans).toEqual([{id:plan.id,code:expect.anything(),date,cause:'settingChanged',approved:true}]);
  // Said before HR withdraws; the date is not filed again, and the run is free but pays none of it.
  expect(await effectOf(plan.id)).toEqual({outcome:'newRequest',tooOld:null});
  await withdraw(plan.id);
  expect(await live(who.employmentId,date)).toEqual([]);
  expect((await runNightly(b,ctx)).result).toMatchObject({outdated:0,outdatedPlans:[]});
  expect(await live(who.employmentId,date),'a time that has passed is not planned').toEqual([]);
  expect(await heldBy(batch)).toBeNull();
  expect(await paid(who,date,batch)).toBe('0.00');
  // The way that is left.
  await approveBy(approver,await requestOvertime(b,who,date));
  expect(transferableMinutes(await countedOvertime(ctx,who.employmentId,date))).toBe(90);
  expect(await paid(who,date,batch)).toBe(PAID);
 },300_000);

 it('a date Overtime Backdate Control already refuses: said with the limit and the earliest date, and a longer limit opens it the next day',async()=>{
  await intersect({backdateDays:3});
  const date=day(4),{who,plan}=await withApprovedPlan('Fictional Late',date);
  onDay(2);await intersect({backdateDays:3});await drain(b);await clocked(who.employmentId,date);
  onDay(7);expect(await effectOf(plan.id)).toEqual({outcome:'newRequest',tooOld:null});
  onDay(8);expect(await effectOf(plan.id)).toEqual({outcome:'newRequest',tooOld:{limitDays:3,earliestDate:day(5)}});
  await withdraw(plan.id);
  await expect(requestOvertime(b,who,date)).rejects.toBeInstanceOf(OvertimeBackdateNotAllowedError);
  const batch=await runOf(date);
  expect(await heldBy(batch)).toBeNull();expect(await paid(who,date,batch)).toBe('0.00');
  // The limit in force on the day a request is submitted decides, so HR can lengthen it. That is a new setting from the next day.
  await intersect({backdateDays:30});await drain(b);
  await expect(requestOvertime(b,who,date)).rejects.toBeInstanceOf(OvertimeBackdateNotAllowedError);
  onDay(9);await approveBy(approver,await requestOvertime(b,who,date));
  expect(await paid(who,date,batch)).toBe(PAID);
 },300_000);

 it('a plan that is not out of date stays withdrawn, and one that was is filed again with its own times when Auto Pre-Planned is switched off',async()=>{
  await intersect();
  const {who,plan}=await withApprovedPlan('Fictional Switched Off',day(9));
  onDay(1);await intersect();await switchOff(ctx,shiftId,day(3));await drain(b);
  await withdraw(plan.id,'auto-preplanned:timeChanged');await drain(b);
  expect(planOn(await live(who.employmentId,day(9)),day(9),'pending')).toMatchObject({plannedStartTime:'18:00:00',plannedEndTime:'20:00:00'});
  const again=planOn(await live(who.employmentId,day(9)),day(9));
  await approveBy(approver,again.id);await withdraw(again.id,'auto-preplanned:settingChanged');await runNightly(b,ctx);
  expect(await live(who.employmentId,day(9)),'the new plan was not out of date').toEqual([]);
 },300_000);

 it('withdrawn by the employee, an outdated approved plan of a date ahead is filed again by the next run',async()=>{
  await intersect();
  const {who,plan}=await withApprovedPlan('Fictional Own Withdrawal',day(6));
  onDay(2);await intersect();await drain(b);
  await cancelPlannedOvertime(await employeeCtx(b,who.personId),{correctionId:plan.id});
  expect((await runNightly(b,ctx)).result).toMatchObject({created:expect.any(Number),outdated:0});
  expect(await live(who.employmentId,day(6))).toMatchObject([{status:'pending'}]);
 },300_000);
});

describe('the withdrawal counts the day again, whatever setting the plan was filed under',()=>{
 it.each([
  ['Manual',{approval:'manual'}],
  ['Actual Hours',{autoMethod:'actual'}],
  ['no Overtime Setting yet',null],
 ] as const)('%s: the withdrawal alone frees the day, and a new request is paid',async(_,first)=>{
  if(first)await saveOvertimeSetting(b,ctx,{ruleId,over:first});
  const date=day(4),{who,plan}=await withApprovedPlan('Fictional Recounted',date);
  onDay(2);await intersect();await drain(b);await clocked(who.employmentId,date);
  onDay(5);await withdraw(plan.id);
  expect(await markOf(who.employmentId,date),'worked out again under the setting of the day').toBe('recorded');
  expect(transferableMinutes(await countedOvertime(ctx,who.employmentId,date)),'no approved request is left').toBe(0);
  const batch=await runOf(date);
  expect(await heldBy(batch)).toBeNull();
  expect(await paid(who,date,batch)).toBe('0.00');
  await approveBy(approver,await requestOvertime(b,who,date));
  expect(await paid(who,date,batch)).toBe(PAID);
 },300_000);

 it('a company without an Overtime Setting: the day falls back to what it was without the plan',async()=>{
  const date=day(4),{who,plan}=await withApprovedPlan('Fictional Plain Company',date),colleague=await payableWorker(b,ctx,await weekShiftIn(b,ruleId),'Fictional No Plan');
  await clocked(who.employmentId,date);await clocked(colleague.employmentId,date);
  const minutes=async(employmentId:string)=>(await owner.db.select({ot:schema.attendance.otMinutes,mark:schema.attendance.calcTrace}).from(schema.attendance).where(and(eq(schema.attendance.employmentId,employmentId),eq(schema.attendance.attendanceDate,date))))[0];
  onDay(5);
  expect(await effectOf(plan.id),'its overtime does not wait for a request').toBeNull();
  await withdraw(plan.id);
  expect((await minutes(who.employmentId)).ot).toBe((await minutes(colleague.employmentId)).ot);
  expect(await heldBy(await runOf(date))).toBeNull();
 },300_000);
});

describe('after a move to another company',()=>{
 it('backdated: the past date is held by the former company\'s plan, and is paid by the new company after a new request',async()=>{
  await intersect();
  const date=day(4),{who,plan}=await withApprovedPlan('Fictional Mover',date);
  onDay(5);await moveTo(ctx,who.employmentId,next,day(3));await clocked(who.employmentId,date);
  const batch=await runOf(date,next.companyId);
  expect(await heldBy(batch)).toEqual([['Fictional Mover',date,['withdraw']]]);
  expect((await runNightly(b,ctx)).result.outdatedPlans).toEqual([{id:plan.id,code:expect.anything(),date,cause:'companyChanged',approved:true}]);
  expect(await effectOf(plan.id)).toEqual({outcome:'newRequest',tooOld:null});
  await withdraw(plan.id);
  expect(await heldBy(batch)).toBeNull();
  expect(await paid(who,date,batch,next.companyId)).toBe('0.00');
  await approveBy(next.approver,await requestOvertime(b,who,date));
  expect(await paid(who,date,batch,next.companyId)).toBe(PAID);
 },300_000);

 it('clocked before the backdated transfer was entered: both runs say to change the transfer, no step that is refused, and that step frees the day',async()=>{
  await intersect();
  // Both companies employ this person in the date's payroll month whichever transfer date stands: from two days before the date
  // (a day at the former company before the first transfer) to the day after it (a day at the new one after the later transfer).
  const n=[4,5,6,7].find(offset=>day(offset-2).slice(0,7)===day(offset+1).slice(0,7))!;
  const date=day(n),{who,plan}=await withApprovedPlan('Fictional Clocked Before',date);
  onDay(2);await intersect();await drain(b);await clocked(who.employmentId,date);
  onDay(n+1);
  const transfer={employmentId:who.employmentId,kind:'entityTransfer',companyId:next.companyId,departmentId:next.departmentId};
  await createMovementEvent(ctx,{...transfer,effectiveDate:day(n-1)});
  const runs=[await runOf(date),await runOf(date,next.companyId)];
  const held=[['Fictional Clocked Before',date,['moved']]];
  expect({former:await heldBy(runs[0]),next:await heldBy(runs[1])}).toEqual({former:held,next:held});
  expect(await effectOf(plan.id)).toEqual({outcome:'movedAway',tooOld:null});
  // The steps named for other days are refused for this one (0551), which is why none of them is named.
  await expect(withdraw(plan.id)).rejects.toMatchObject({code:'stale'});
  await expect(steps.saveDay(who.employmentId,date)).rejects.toMatchObject({code:'stale'});
  // HR changes the date of the transfer to the day after. The day belongs to the former company again, and is freed like any other.
  const moved=(await movementHistory(ctx,who.employmentId)).find(row=>row.kind==='entityTransfer')!;
  await editMovementEvent(ctx,{...transfer,movementId:moved.id,effectiveDate:day(n+1),reason:'Fictional later date'});
  expect(await heldBy(runs[0])).toEqual([['Fictional Clocked Before',date,['withdraw']]]);
  expect(await effectOf(plan.id)).toEqual({outcome:'newRequest',tooOld:null});
  await withdraw(plan.id);await approveBy(next.approver,await requestOvertime(b,who,date));
  expect(await paid(who,date,runs[0])).toBe(PAID);
  expect(await heldBy(runs[1])).toBeNull();
  const [slip]=await owner.db.select({overtime:schema.payslip.overtimePay}).from(schema.payslip).where(and(eq(schema.payslip.batchId,runs[1]),eq(schema.payslip.employmentId,who.employmentId)));
  expect(slip.overtime,'the new company pays its own days and none of this overtime').toBe('0.00');
 },300_000);
});

describe('what HR is shown',()=>{
 it('says for each held day which remedy fits it',async()=>{
  await intersect();
  const date=day(4),[waiting,stale,unfinished,fine]=[await payableWorker(b,ctx,shiftId,'Fictional A Waiting'),await payableWorker(b,ctx,shiftId,'Fictional B Outdated'),
   await payableWorker(b,ctx,shiftId,'Fictional C Unfinished'),await payableWorker(b,ctx,await weekShiftIn(b,ruleId),'Fictional D Fine')];
  await switchOn(ctx,shiftId,'18:00','20:00',day(1));await drain(b);
  for(const who of [stale,unfinished])await approveBy(approver,planOn(await autoPlansOf(who.employmentId),date).id);
  onDay(2);await intersect();await drain(b);
  // The plan of the first is waiting and was filed again; of the third the old one is withdrawn and the new one approved.
  await withdraw(planOn(await live(unfinished.employmentId,date),date).id);await drain(b);
  await approveBy(approver,planOn(await live(unfinished.employmentId,date),date,'pending').id);
  for(const who of [waiting,stale,fine])await clocked(who.employmentId,date);
  await clock(unfinished.employmentId,date,'in');
  onDay(5);
  expect(await heldBy(await runOf(date))).toEqual([['Fictional A Waiting',date,['decide']],['Fictional B Outdated',date,['withdraw']],['Fictional C Unfinished',date,['clock']]]);
 },300_000);

 it('lists outdated approved plans of past dates until the payroll month that pays their overtime is closed, with the total beyond the twenty named',async()=>{
  await intersect();
  const people=[await payableWorker(b,ctx,shiftId,'Fictional First'),await payableWorker(b,ctx,shiftId,'Fictional Second')],dates=Array.from({length:12},(_,index)=>day(index+3));
  await switchOn(ctx,shiftId,'18:00','20:00',day(1));await drain(b);
  const mine=async()=>(await Promise.all(people.map(who=>autoPlansOf(who.employmentId)))).flat();
  for(const plan of (await mine()).filter(row=>dates.includes(row.attendanceDate)))await approveBy(approver,plan.id);
  onDay(2);await intersect();await drain(b);
  onDay(20);
  const listed=async()=>(await runNightly(b,ctx)).result,first=await listed();
  expect(first).toMatchObject({outdated:24});expect(first.outdatedPlans).toHaveLength(20);
  expect(first.outdatedPlans.map(row=>row.date)).toEqual(dates.flatMap(date=>[date,date]).slice(0,20));
  expect(first.outdatedPlans.every(row=>row.approved&&row.cause==='settingChanged')).toBe(true);
  // One is withdrawn; then the month of the first date is closed for both.
  await withdraw(planOn((await mine()).filter(row=>row.employmentId===people[0].employmentId&&row.status==='approved'),dates[11]).id);
  expect((await listed()).outdated).toBe(23);
  // 77cc26d7: a date whose attendance HR closed keeps its plan, as one behind a closed payroll does, and is listed again once it is open.
  await lockDates({b,ctx},people[1].employmentId,[dates[5]]);expect((await listed()).outdated).toBe(22);await openDates(people[1].employmentId);expect((await listed()).outdated).toBe(23);
  const month=dates[0].slice(0,7);await closedRunOf(b,dates[0],people.map(who=>who.employmentId));
  const after=await listed(),open=(await mine()).filter(row=>row.status==='approved'&&row.attendanceDate.slice(0,7)!==month);
  expect(after.outdated).toBe(open.length);
  expect(after.outdatedPlans).toHaveLength(Math.min(20,open.length));
  expect(after.outdatedPlans.filter(row=>!open.some(plan=>plan.id===row.id)),'none of the closed month').toEqual([]);
 },480_000);
});
