/** Board 274894d1 (D5 and change 8) — a replacement public holiday is a public holiday to leave and to overtime, under the rule for every
 * company. The original public holiday of a colleague is the independent expected value: whatever it gives, the replacement gives too.
 * Leave that was sent before the day was given keeps the days it was sent with. Dates: 08 Nov 2026 is a Sunday. */
import {randomUUID} from 'node:crypto';
import {and,eq} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {LeaveNoDaysInRangeError,decideLeave,previewLeaveDeduction,requestLeave} from '../core/leave';
import {setLeaveApprovalPolicy} from '../core/leave-approval-policy';
import {checkIn,checkOut} from '../packs/attendance/service';
import {replacementCasesPage} from '../core/replacement-holiday-cases';
import {sweepReplacementHolidayQueue} from '../scripts/replacement-holiday-sweep';
import {adminCtx,closeAll,ledgerBalance,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {publicHoliday,replacementBase,rosteredEmployee,saveRule,storedCases,weekShift} from './helpers/replacement-holiday-fixture';
import {on} from './helpers/replacement-holiday-dates';

/** Thursday: a public holiday on a working day, for the employee the replacement is compared with. */
const ORDINARY=on('2026-11-12'),REPLACEMENT=on('2026-11-09');
let b:Base,admin:SessionContext,aina:{employmentId:string},badrul:{employmentId:string};
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{
 await resetDb();b=await seedBase();admin=adminCtx(b);await replacementBase(b);
 await setLeaveApprovalPolicy(admin,{companyId:b.companyId,levels:['direct_manager']});
 const shiftId=await weekShift(b);
 aina=await rosteredEmployee(b,{shiftId,name:'Fictional Aina',code:'FX-0001'});badrul=await rosteredEmployee(b,{shiftId,name:'Fictional Badrul',code:'FX-0002'});
 await publicHoliday(b,on('2026-11-08'),'Deepavali');await publicHoliday(b,ORDINARY,'Fictional Thursday');
});
const give=async()=>{
 await saveRule(b);expect(await sweepReplacementHolidayQueue(owner)).toMatchObject({failed:0});
 expect((await storedCases(aina.employmentId)).map(row=>[row.sourceDate,row.replacementDate])).toEqual([[on('2026-11-08'),REPLACEMENT]]);
};
async function leaveType(over:Partial<typeof schema.leaveType.$inferInsert>={}){
 return (await owner.db.insert(schema.leaveType).values({tenantId:b.tenantId,code:`FX_${randomUUID().slice(0,6).toUpperCase()}`,name:'Fictional Annual Leave',paid:true,counting:'working_days',allowNegativeBalance:true,maxNegativeBalance:'30',...over}).returning())[0].id;
}
const ask=(employmentId:string,leaveTypeId:string,startDate:string,endDate=startDate)=>requestLeave(admin,{employmentId,leaveTypeId,startDate,endDate});

describe('leave on the replacement public holiday',()=>{
 it('alone is refused as on any public holiday, and inside a longer leave it costs nothing',async()=>{
  const type=await leaveType();await give();
  await expect(ask(aina.employmentId,type,ORDINARY)).rejects.toBeInstanceOf(LeaveNoDaysInRangeError);
  await expect(ask(aina.employmentId,type,REPLACEMENT)).rejects.toBeInstanceOf(LeaveNoDaysInRangeError);
  expect(await owner.db.select().from(schema.leaveRequest)).toHaveLength(0);
  // Monday to Wednesday with the Monday free, and Wednesday to Friday with the Thursday free: two days each.
  const span=[on('2026-11-09'),on('2026-11-11')] as const,ordinary=[on('2026-11-11'),on('2026-11-13')] as const;
  expect((await previewLeaveDeduction(admin,{employmentId:aina.employmentId,leaveTypeId:type,startDate:span[0],endDate:span[1]})).days).toBe(2);
  expect((await ask(aina.employmentId,type,...span)).days).toBe(2);
  expect((await ask(badrul.employmentId,type,...ordinary)).days).toBe(2);
 });
 it('counts for a leave type that counts public holidays, as the original does',async()=>{
  const type=await leaveType({dayTypeInclusion:{offDay:false,restDay:false,publicHoliday:true,companyHoliday:false,shutdownDay:false}});await give();
  expect((await ask(aina.employmentId,type,on('2026-11-09'),on('2026-11-11'))).days).toBe(3);expect((await ask(badrul.employmentId,type,on('2026-11-11'),on('2026-11-13'))).days).toBe(3);
 });
 it('sent before the day was given keeps its days, also when it is approved afterwards, and the list says so',async()=>{
  const type=await leaveType(),request=await ask(aina.employmentId,type,on('2026-11-09'),on('2026-11-11'));expect(request.days).toBe(3);
  await give();
  const marked=async()=>(await replacementCasesPage(admin,{companyIds:null},{size:25,limit:25,last:false,exactCount:false})).rows.find(row=>row.employmentId===aina.employmentId)!.leave;
  expect(await marked()).toEqual([{requestId:request.leaveRequestId,status:'pending',from:on('2026-11-09'),to:on('2026-11-11')}]);
  await decideLeave(admin,{leaveRequestId:request.leaveRequestId,decision:'approved'});
  expect(await ledgerBalance(aina.employmentId,type)).toBe(-3);
  expect(await marked()).toEqual([{requestId:request.leaveRequestId,status:'approved',from:on('2026-11-09'),to:on('2026-11-11')}]);
  expect((await owner.db.select().from(schema.leaveRequest).where(eq(schema.leaveRequest.id,request.leaveRequestId)))[0]).toMatchObject({status:'approved',days:'3.00'});
 });
});
it('work on the replacement public holiday is holiday overtime, minute for minute as on the original kind',async()=>{
 await give();
 const day=async(employmentId:string,date:string)=>{
  await checkIn(admin,{employmentId,date,time:'09:00'});await checkOut(admin,{employmentId,date,time:'19:00'});
  const [{dayType,workedMinutes,otMinutes,ot15Minutes,ot20Minutes,ot30Minutes}]=await owner.db.select().from(schema.attendance).where(and(eq(schema.attendance.employmentId,employmentId),eq(schema.attendance.attendanceDate,date)));
  return {dayType,workedMinutes,otMinutes,ot15Minutes,ot20Minutes,ot30Minutes};
 };
 const replaced=await day(aina.employmentId,REPLACEMENT);
 expect(replaced).toMatchObject({dayType:'holiday',ot30Minutes:540});expect(replaced).toEqual(await day(badrul.employmentId,ORDINARY));
 expect((await day(aina.employmentId,on('2026-11-16'))).dayType).not.toBe('holiday');
});
