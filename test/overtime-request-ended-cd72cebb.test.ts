/**
 * Board cd72cebb Stage 2 — an overtime request that waits on a day already worked makes the day's overtime refused, and the payroll
 * run is held. Until now only an approval freed it: after a rejection, HR's withdrawal or the employee's own the day stayed refused
 * with nothing left to decide. Ending the request now counts the day again (core/attendance.ts, endedRequestAttemptTx), for an auto
 * plan and for a request the employee filed alike. The decision itself never depends on it: a closed payroll month, a refused
 * calculation or an approver who may not correct the attendance leaves the day as it is.
 *
 * Everyone works 09:00 to 18:00 and clocks out at 19:30; a request is 18:00 to 20:00, so the 90 minutes are RM 27.00. Real
 * PostgreSQL, workflows, clockings and payslips; only a refusal of the calculation is simulated. All names are invented.
 */
import {eq} from 'drizzle-orm';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {cancelPlannedOvertime} from '../core/attendance';
import {confirmAssignedAttendanceSourceTx,prepareAssignedAttendanceSourceTx} from '../core/assistant-actions/assigned-decision-sources';
import {createMovementEvent,movementHistory,reverseMovementEvent} from '../core/movement';
import {ASSIGNED_ATTENDANCE_DECISION_ACTION} from '../lib/assistant-actions/assigned-decision-contract';
import {OvertimeOwnerError} from '../packs/attendance/overtime-patterns';
import {generatePayslips} from '../packs/payroll/service';
import {closeAll,migrateTestDb,owner,type Base} from './harness';
import {autoPlansOf,drain,employeeCtx,participantApprover,planOn,reportsTo,switchOn,type Approver} from './helpers/auto-preplanned-fixture';
import {PAID,approveBy,closedRunOf,journeyBase,journeySteps,markOf,payEveryoneElse,payableWorker,rejectBy,requestOvertime,weekShiftIn} from './helpers/auto-preplanned-journey';
import {dayFromToday as day,onDay} from './helpers/auto-preplanned-setting-fixture';

const count=vi.hoisted(()=>({refuse:null as (()=>Error)|null,calls:0}));
vi.mock('../packs/attendance/overtime-calculation',async original=>{
 const real=await original<typeof import('../packs/attendance/overtime-calculation')>();
 return {...real,refreshOvertimePatternDayTx:async(...p:Parameters<typeof real.refreshOvertimePatternDayTx>)=>{
  if(!count.refuse)return real.refreshOvertimePatternDayTx(...p);
  count.calls++;throw count.refuse();
 }};
});

let b:Base,ctx:SessionContext,approver:Approver,ruleId:string,shiftId:string,next:Awaited<ReturnType<typeof journeyBase>>['next'],steps:ReturnType<typeof journeySteps>;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async()=>{const at=await journeyBase();({b,ctx,approver,ruleId,shiftId,next}=at);steps=journeySteps(at);});
afterEach(()=>{vi.useRealTimers();count.refuse=null;count.calls=0;});

const intersect:typeof steps.intersect=over=>steps.intersect(over),clocked:typeof steps.clocked=(...p)=>steps.clocked(...p),saveDay:typeof steps.saveDay=(...p)=>steps.saveDay(...p);
const withdraw:typeof steps.withdraw=(...p)=>steps.withdraw(...p),runOf:typeof steps.runOf=(...p)=>steps.runOf(...p),heldBy:typeof steps.heldBy=(...p)=>steps.heldBy(...p),paid:typeof steps.paid=(...p)=>steps.paid(...p);
const statusOf=async(id:string)=>(await owner.db.select({status:schema.attendanceCorrection.status}).from(schema.attendanceCorrection).where(eq(schema.attendanceCorrection.id,id)))[0].status;

describe('ending a request that waited on a day already worked',()=>{
 /** A worker on the Auto Pre-Planned shift with a waiting auto plan, and one on a plain shift with a request of their own; both have worked the day. */
 async function twoWaiting(date:string,p:{departmentId?:string;beforeWork?:()=>Promise<unknown>;offset?:number}={}){
  const {departmentId,offset=2}=p;
  const planned=await payableWorker(b,ctx,shiftId,'Fictional A Auto Plan',departmentId),asked=await payableWorker(b,ctx,await weekShiftIn(b,ruleId),'Fictional B Own Request',departmentId);
  await switchOn(ctx,shiftId,'18:00','20:00',day(1));await drain(b);
  const waiting=[{who:planned,id:planOn(await autoPlansOf(planned.employmentId),date,'pending').id},{who:asked,id:await requestOvertime(b,asked,date)}];
  onDay(offset-1);await p.beforeWork?.();for(const {who} of waiting)await clocked(who.employmentId,date);
  onDay(offset+1);return waiting;
 }
 const marks=(waiting:{who:{employmentId:string}}[],date:string)=>Promise.all(waiting.map(({who})=>markOf(who.employmentId,date)));
 const enders:[string,(id:string,who:{personId:string})=>Promise<unknown>][]=[
  ['rejected by an HR administrator',id=>rejectBy(approver,id)],
  ['withdrawn by HR',id=>withdraw(id)],
  ['withdrawn by the employee',async(id,who)=>cancelPlannedOvertime(await employeeCtx(b,who.personId),{correctionId:id})],
 ];
 it.each(enders)('%s: the run is free and pays none of it, and a new request is paid',async(_,end)=>{
  await intersect();
  const date=day(2),waiting=await twoWaiting(date),batch=await runOf(date);
  expect(await heldBy(batch)).toEqual([['Fictional A Auto Plan',date,['decide']],['Fictional B Own Request',date,['decide']]]);
  for(const {who,id} of waiting)await end(id,who);
  expect(await marks(waiting,date)).toEqual(['recorded','recorded']);
  expect(await heldBy(batch)).toBeNull();
  for(const {who} of waiting){
   expect(await paid(who,date,batch)).toBe('0.00');
   await approveBy(approver,await requestOvertime(b,who,date));
   expect(await paid(who,date,batch)).toBe(PAID);
  }
 },300_000);

 // The assistant decides inside its own transaction and accepts the decision only when the event was written by that transaction
 // itself. Counting the day again uses a savepoint, which must not move the event into a sub-transaction.
 it('rejected through the assistant: its receipt names the rejection, and the run is free',async()=>{
  await intersect();
  const date=day(2),waiting=await twoWaiting(date),batch=await runOf(date);
  for(const {who,id} of waiting){
   const human={action:ASSIGNED_ATTENDANCE_DECISION_ACTION,contractVersion:1 as const,employmentId:who.employmentId,subjectId:id,decision:'rejected' as const,note:'Fictional refusal'};
   const done=await withTenant(approver.ctx,async tx=>{
    const {reviewedDigest}=await prepareAssignedAttendanceSourceTx(tx,approver.ctx,human);
    return confirmAssignedAttendanceSourceTx(tx,approver.ctx,human,reviewedDigest);
   });
   expect(done.receipt).toMatchObject({subjectId:id,decision:'rejected',recorded:'final',currentStatus:'rejected'});
  }
  expect(await marks(waiting,date)).toEqual(['recorded','recorded']);
  expect(await heldBy(batch)).toBeNull();
 },300_000);

 it('rejected by an approver without an HR role: counted when they manage the employee; otherwise the day waits, and HR counts it by saving the day',async()=>{
  await intersect();
  const department=(await owner.db.insert(schema.department).values({tenantId:b.tenantId,companyId:b.companyId,name:'Fictional Plainly Approved'}).returning())[0].id;
  const plain=await participantApprover(b,{code:'PLAIN',departmentId:department}),[me]=await owner.db.select({id:schema.employment.id}).from(schema.employment).where(eq(schema.employment.personId,plain.ctx.personId!));
  await payEveryoneElse(b,ctx);
  const date=day(2),waiting=await twoWaiting(date,{departmentId:department}),[managed,other]=waiting;
  await reportsTo(b,managed.who.employmentId,me.id);
  await rejectBy(plain,managed.id);expect(await markOf(managed.who.employmentId,date)).toBe('recorded');
  // The rejection itself never depends on it.
  await rejectBy(plain,other.id);
  expect(await statusOf(other.id)).toBe('rejected');
  expect(await markOf(other.who.employmentId,date)).toBe('refused');
  const batch=await runOf(date);
  expect(await heldBy(batch),'no remedy is known, so the run names them all and this one').toEqual([['Fictional B Own Request',date,undefined]]);
  await saveDay(other.who.employmentId,date);
  expect(await markOf(other.who.employmentId,date)).toBe('recorded');
  expect(await heldBy(batch)).toBeNull();
  expect(await paid(other.who,date,batch)).toBe('0.00');
 },300_000);

 it('a day whose payroll month is closed stays as it is, and the decision still succeeds',async()=>{
  await intersect();
  const date=day(2),waiting=await twoWaiting(date),batch=await closedRunOf(b,date,waiting.map(({who})=>who.employmentId));
  await rejectBy(approver,waiting[0].id);await cancelPlannedOvertime(await employeeCtx(b,waiting[1].who.personId),{correctionId:waiting[1].id});
  expect(await Promise.all(waiting.map(({id})=>statusOf(id)))).toEqual(['rejected','cancelled']);
  expect(await marks(waiting,date)).toEqual(['refused','refused']);
  expect((await owner.db.select({at:schema.payrollBatch.needsRecalcAt}).from(schema.payrollBatch).where(eq(schema.payrollBatch.id,batch)))[0].at).toBeNull();
 },300_000);

 // The run below is the earlier company's. Moved on the 1st of a month, nobody would have a day with it in that month, and the run
 // would rightly hold nothing; so the day after is used then.
 it('a day clocked under the earlier company, before a backdated transfer was entered, stays as it is until the transfer is rolled back',async()=>{
  await intersect();
  const offset=day(2).endsWith('-01')?3:2,date=day(offset),waiting=await twoWaiting(date,{offset});
  for(const {who} of waiting)await createMovementEvent(ctx,{employmentId:who.employmentId,kind:'entityTransfer',effectiveDate:date,companyId:next.companyId,departmentId:next.departmentId});
  await rejectBy(approver,waiting[0].id);await withdraw(waiting[1].id);
  expect(await Promise.all(waiting.map(({id})=>statusOf(id)))).toEqual(['rejected','cancelled']);
  expect(await marks(waiting,date)).toEqual(['refused','refused']);
  const batch=await runOf(date);
  expect(await heldBy(batch)).toEqual([['Fictional A Auto Plan',date,['moved']],['Fictional B Own Request',date,['moved']]]);
  for(const {who} of waiting){
   const moved=(await movementHistory(ctx,who.employmentId)).find(row=>row.kind==='entityTransfer')!;
   await reverseMovementEvent(ctx,{employmentId:who.employmentId,movementId:moved.id,reason:'Fictional wrong transfer'});
   await saveDay(who.employmentId,date);
  }
  expect(await marks(waiting,date)).toEqual(['recorded','recorded']);
  expect(await heldBy(batch)).toBeNull();
 },300_000);

 it.each([
  ['the overtime calculation',()=>new OvertimeOwnerError('stale','Fictional refusal')],
  ['the database',()=>Object.assign(new Error('Fictional failed query'),{cause:Object.assign(new Error('Fictional row access'),{code:'42501'})})],
 ] as const)('counting the day is refused by %s: the rejection and both withdrawals still succeed, and leave the day as it was',async(_,refusal)=>{
  await intersect();
  const date=day(2),waiting=await twoWaiting(date),third=await payableWorker(b,ctx,shiftId,'Fictional C Own Withdrawal');
  onDay(1);const own={who:third,id:await requestOvertime(b,third,date)};await clocked(third.employmentId,date);onDay(3);
  count.refuse=refusal;count.calls=0;
  await rejectBy(approver,waiting[0].id);await withdraw(waiting[1].id);await cancelPlannedOvertime(await employeeCtx(b,third.personId),{correctionId:own.id});
  expect(count.calls,'each of them did try').toBe(3);
  const all=[...waiting,own];
  expect(await Promise.all(all.map(({id})=>statusOf(id)))).toEqual(['rejected','cancelled','cancelled']);
  expect(await marks(all,date)).toEqual(['refused','refused','refused']);
  // Once the reason is gone, HR counts the day by saving it.
  count.refuse=null;
  for(const {who} of all)await saveDay(who.employmentId,date);
  expect(await marks(all,date)).toEqual(['recorded','recorded','recorded']);
 },300_000);

 it('any other failure still fails the decision, and the request keeps waiting',async()=>{
  await intersect();
  const date=day(2),[planned]=await twoWaiting(date);
  count.refuse=()=>Object.assign(new Error('Fictional failed query'),{cause:Object.assign(new Error('Fictional deadlock'),{code:'40P01'})});
  await expect(rejectBy(approver,planned.id)).rejects.toThrow('Fictional failed query');
  expect(await statusOf(planned.id)).toBe('pending');
 },300_000);

 it('a run already processed is marked for recalculation by a rejection',async()=>{
  await intersect();
  const date=day(2);let batch='';
  const [planned]=await twoWaiting(date,{beforeWork:async()=>{batch=await runOf(date);await generatePayslips(ctx,{batchId:batch});}});
  await owner.db.update(schema.payrollBatch).set({needsRecalcAt:null,recalcEmploymentIds:null}).where(eq(schema.payrollBatch.id,batch));
  await rejectBy(approver,planned.id);
  expect(await markOf(planned.who.employmentId,date)).toBe('recorded');
  const [run]=await owner.db.select({at:schema.payrollBatch.needsRecalcAt,who:schema.payrollBatch.recalcEmploymentIds}).from(schema.payrollBatch).where(eq(schema.payrollBatch.id,batch));
  expect(run.at).not.toBeNull();expect(run.who).toEqual([planned.who.employmentId]);
 },300_000);
});
