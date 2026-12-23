/**
 * Board cd72cebb — a day whose clock times are missing, were entered or corrected by HR, or came from a clocking file. Under a
 * dated Overtime Setting the overtime calculation reads captured clockings only (ADR-0134), so such a day holds the payroll run.
 * Each piece of advice the refusal gives is followed here, and the day is then free; what does not free it is not advised:
 *
 *  - a clock-out the employee still makes frees the day;
 *  - the employee's own complete clockings, put back as the Restore button does, free it and are paid;
 *  - without clock times, approved unclocked work frees it and is paid, where the setting pays Actual Hours and allows it and overtime was
 *    worked; Intersect and Approved Overtime accept the work and still cannot count it, and Manual refuses it, so the text names the method;
 *  - adding, correcting or importing a clock time, or saving the day again, does not free it.
 *
 * Everyone works 09:00 to 18:00 at RM 12 an hour × 1.5. Real PostgreSQL, settings, clockings, requests and payslips. All names are invented.
 */
import {and,eq,sql} from 'drizzle-orm';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {checkIn,checkOut,requestAttendanceCorrection} from '../core/attendance';
import {attendanceClockData} from '../core/attendance-clock-data';
import {commitClockingImport} from '../core/attendance-clocking-import';
import {canSubmitUnclockedAttendanceWork} from '../packs/attendance/service';
import {BUILTIN_MAPPING_ID} from '../lib/clocking-file';
import {overtimeHeldMessage} from '../lib/overtime-held';
import {closeAll,migrateTestDb,owner,type Base} from './harness';
import type {Approver} from './helpers/auto-preplanned-fixture';
import {PAID,approveBy,journeyBase,journeySteps,markOf,payableWorker} from './helpers/auto-preplanned-journey';
import {clockOnSetting,dayFromToday as day,onDay} from './helpers/auto-preplanned-setting-fixture';

let b:Base,ctx:SessionContext,approver:Approver,shiftId:string,steps:ReturnType<typeof journeySteps>;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async()=>{const at=await journeyBase();({b,ctx,approver,shiftId}=at);steps=journeySteps(at);});
afterEach(()=>{vi.useRealTimers();});

type Entry={id?:string;punchAt:string;direction:'in'|'out'};
/** HR changes the clock data of the day on its page, and it is approved. */
async function changeClocks(employmentId:string,date:string,entries:(rows:Awaited<ReturnType<typeof attendanceClockData>>['rows'])=>Entry[]){
 const {baseline,rows}=await attendanceClockData(ctx,employmentId,date);
 const {correctionId}=await requestAttendanceCorrection(ctx,{employmentId,date,reason:'Fictional gate log',clockChanges:{version:1,baseline,entries:entries(rows)}});
 await approveBy({ctx},correctionId);
}
const typed=(...times:[string,string]):Entry[]=>[{punchAt:times[0],direction:'in'},{punchAt:times[1],direction:'out'}];

describe('clock times the overtime calculation cannot use',()=>{
 it.each([['Auto, Actual Hours',{autoMethod:'actual'},PAID],['Manual',{approval:'manual',autoMethod:'actual'},'0.00']] as const)('%s: a corrected day is held, saving it again does not help, and the restored own clockings free it',async(_,over,paid)=>{
  await steps.intersect(over);
  const who=await payableWorker(b,ctx,shiftId,'Fictional Corrected'),date=day(2);
  await steps.clocked(who.employmentId,date);onDay(4);
  expect(await markOf(who.employmentId,date)).toBe('recorded');
  const batch=await steps.runOf(date);
  await changeClocks(who.employmentId,date,()=>typed('09:00','18:45'));
  expect(await steps.heldBy(batch)).toEqual([['Fictional Corrected',date,['clock']]]);
  await steps.saveDay(who.employmentId,date);
  expect(await steps.heldBy(batch)).toEqual([['Fictional Corrected',date,['clock']]]);
  // What the Restore button of the day's raw clock data posts: the removed clockings, by their own id and unchanged.
  await changeClocks(who.employmentId,date,rows=>rows.filter(row=>row.voidedAt&&row.captureId).map(({id,punchAt,direction})=>({id,punchAt,direction})));
  expect(await markOf(who.employmentId,date)).toBe('recorded');
  expect(await steps.heldBy(batch)).toBeNull();
  expect(await steps.paid(who,date,batch)).toBe(paid);
 },300_000);

 it('names every such day, with or without overtime; the clock-out the employee still makes frees theirs',async()=>{
  await steps.intersect({autoMethod:'actual'});
  const date=day(2),[added,entered,filed,plain,open]=[await payableWorker(b,ctx,shiftId,'Fictional A Added'),await payableWorker(b,ctx,shiftId,'Fictional B Entered'),
   await payableWorker(b,ctx,shiftId,'Fictional C Filed'),await payableWorker(b,ctx,shiftId,'Fictional D No Overtime'),await payableWorker(b,ctx,shiftId,'Fictional E Still Working')];
  await steps.clock(added.employmentId,date,'in');await steps.clocked(plain.employmentId,date);await steps.clock(open.employmentId,date,'in');
  onDay(4);
  await changeClocks(added.employmentId,date,rows=>[...rows.map(({id,punchAt,direction})=>({id,punchAt,direction})),{punchAt:'19:00',direction:'out'}]);
  await checkIn(ctx,{employmentId:entered.employmentId,date,time:'09:00'});await checkOut(ctx,{employmentId:entered.employmentId,date,time:'19:00'});
  await owner.db.update(schema.employment).set({cardId:'FICTIONAL-7'}).where(eq(schema.employment.id,filed.employmentId));
  const text=`staff,time\nFICTIONAL-7,${date} 09:00\nFICTIONAL-7,${date} 19:00`;
  expect(await commitClockingImport(ctx,{mappingId:BUILTIN_MAPPING_ID,text,fileName:'fictional.csv',fileBytes:Buffer.byteLength(text)})).toMatchObject({status:'successful',imported:2});
  await changeClocks(plain.employmentId,date,()=>typed('09:00','17:30'));
  const batch=await steps.runOf(date),held=[['Fictional A Added',date,['clock']],['Fictional B Entered',date,['clock']],['Fictional C Filed',date,['clock']],['Fictional D No Overtime',date,['clock']]];
  expect(await steps.heldBy(batch)).toEqual([...held,['Fictional E Still Working',date,['clock']]]);
  await steps.clock(open.employmentId,date,'out');
  expect(await markOf(open.employmentId,date)).toBe('recorded');
  expect(await steps.heldBy(batch)).toEqual(held);
 },300_000);

 /** Unclocked work must be over by the database clock, so its day is yesterday. A setting and a pattern only start in the future: this
  *  puts back the start of ones the real services just saved, as if they had been in force. Fixture only, not a way to backdate them. */
 async function inForceSinceBefore(){
  await owner.db.transaction(async tx=>{
   await tx.execute(sql`set local session_replication_role=replica`);
   const mine=await tx.update(schema.attendanceGroupPolicyRevision).set({effectiveFrom:day(-2)}).where(and(eq(schema.attendanceGroupPolicyRevision.tenantId,b.tenantId),eq(schema.attendanceGroupPolicyRevision.effectiveFrom,day(1)))).returning();
   const states=await tx.update(schema.overtimePatternVersionState).set({effectiveFrom:day(-3)}).where(eq(schema.overtimePatternVersionState.tenantId,b.tenantId)).returning();
   const eligible=await tx.update(schema.overtimePatternAssignment).set({validFrom:day(-3)}).where(eq(schema.overtimePatternAssignment.tenantId,b.tenantId)).returning();
   expect([mine.length>0,states.length>0,eligible.length>0]).toEqual([true,true,true]);
  });
 }
 const YESTERDAY=day(-1),at=(time:string)=>Date.parse(`${YESTERDAY}T${time}:00+08:00`);
 /** HR records the day's actual work, 09:00 to 18:45, with the overtime from 18:00. */
 const recordWork=(employmentId:string,minutes=45)=>requestAttendanceCorrection(ctx,{employmentId,date:YESTERDAY,reason:'Fictional forgotten clock-out',requestedOtMinutes:minutes,
  unclockedWork:{completeWorkedDay:true,intervals:[{fromEpochMillisecond:at('09:00'),toEpochMillisecond:at('18:45')}],...(minutes?{requestedIntervals:[{fromEpochMillisecond:at('18:00'),toEpochMillisecond:at('18:45')}]}:{})}});

 it('Actual Hours: a forgotten clock-out is not freed by adding it; without clock times, approved unclocked work frees the day and is paid',async()=>{
  await steps.intersect({autoMethod:'actual',allowBackdatedWithoutClock:true});await inForceSinceBefore();
  const who=await payableWorker(b,ctx,shiftId,'Fictional Forgot'),held=(remedy:string)=>[['Fictional Forgot',YESTERDAY,[remedy]]];
  await clockOnSetting(b,ctx,who.employmentId,YESTERDAY,'in','09:00:00');
  const batch=await steps.runOf(YESTERDAY);
  expect(await steps.heldBy(batch)).toEqual(held('clock'));
  await changeClocks(who.employmentId,YESTERDAY,rows=>[...rows.map(({id,punchAt,direction})=>({id,punchAt,direction})),{punchAt:'18:45',direction:'out'}]);
  expect(await steps.heldBy(batch)).toEqual(held('clock'));
  expect(await canSubmitUnclockedAttendanceWork(ctx,who.employmentId,YESTERDAY),'not while the day has clock times').toBe(false);
  await changeClocks(who.employmentId,YESTERDAY,()=>[]);
  expect(await steps.heldBy(batch)).toEqual(held('clock'));
  expect(await canSubmitUnclockedAttendanceWork(ctx,who.employmentId,YESTERDAY)).toBe(true);
  await expect(recordWork(who.employmentId,0)).rejects.toThrow();
  const {correctionId}=await recordWork(who.employmentId);
  expect(await steps.heldBy(batch),'it waits for its approver').toEqual(held('decide'));
  await approveBy(approver,correctionId);
  expect(await markOf(who.employmentId,YESTERDAY)).toBe('recorded');
  expect(await steps.heldBy(batch)).toBeNull();
  // 45 minutes at RM 18 an hour.
  expect(await steps.paid(who,YESTERDAY,batch)).toBe('13.50');
 },300_000);

 it.each(['intersect','preApproved'] as const)('%s: approved unclocked work leaves the day held, so the text does not send HR there',async autoMethod=>{
  await steps.intersect({autoMethod,allowBackdatedWithoutClock:true});await inForceSinceBefore();
  const who=await payableWorker(b,ctx,shiftId,'Fictional Planned Method');
  await clockOnSetting(b,ctx,who.employmentId,YESTERDAY,'in','09:00:00');
  await changeClocks(who.employmentId,YESTERDAY,()=>[]);
  const {correctionId}=await recordWork(who.employmentId);await approveBy(approver,correctionId);
  expect(await markOf(who.employmentId,YESTERDAY)).toBe('refused');
  expect(overtimeHeldMessage({more:0,days:[{employeeName:'Fictional Planned Method',employeeCode:null,date:YESTERDAY,remedies:['clock']}]})).toContain('that day’s Overtime Setting pays Actual Hours and still allows');
 },300_000);

 it.each([['Auto without that box',{autoMethod:'actual'}],['Manual with that box',{approval:'manual',autoMethod:'actual',allowBackdatedWithoutClock:true}]] as const)('%s refuses the unclocked work, as the text says',async(_,over)=>{
  await steps.intersect(over);await inForceSinceBefore();
  const who=await payableWorker(b,ctx,shiftId,'Fictional Not Allowed');
  await clockOnSetting(b,ctx,who.employmentId,YESTERDAY,'in','09:00:00');
  await changeClocks(who.employmentId,YESTERDAY,()=>[]);
  expect(await canSubmitUnclockedAttendanceWork(ctx,who.employmentId,YESTERDAY)).toBe(false);
  await expect(recordWork(who.employmentId)).rejects.toThrow('does not permit unclocked overtime');
 },300_000);
});
