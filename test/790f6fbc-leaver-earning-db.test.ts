/**
 * Board 790f6fbc: DOES MONTHLY EARNING STOP AT AN EMPLOYEE'S LAST WORKING DAY?
 *
 * The approved plan left this open and asked for a test before anything was built. The answer, measured here on
 * the engines as they were before the month field existed: NO. `accrueEarnedLeave` takes everyone employed at any
 * time in the as-at date's year, and the monthly branch of `earnedToDateFor` counts months up to the as-at date;
 * neither looks at the last working day (only `earned_yearly_end` and the a2c first year do). Someone who left on
 * 30 June is therefore still given July and every later month, by Generate Entitlement and by the automatic run.
 *
 * This file RECORDS that behaviour; it does not approve it. The fault belongs to the shared calculation and needs its
 * own board item. When that item lands, the figures marked TODAY below change, and this file is where it is seen.
 */
import {randomUUID} from 'node:crypto';
import {and,asc,eq} from 'drizzle-orm';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import * as schema from '../db/schema';
import {hireEmployee} from '../core/org';
import {accrueEarnedLeave} from '../core/leave';
import {previewLeaveGeneration,runLeaveGeneration} from '../core/leave-generation';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,seedEntitlement,type Base} from './harness';

let b:Base;
beforeAll(migrateTestDb);
beforeEach(async()=>{
 await resetDb();b=await seedBase();
 vi.setSystemTime(new Date('2026-11-16T12:00:00+08:00'));
 await owner.db.update(schema.leaveType).set({accrualMethod:'earned_monthly'}).where(eq(schema.leaveType.id,b.annualLeaveTypeId));
 await seedEntitlement(adminCtx(b),{leaveTypeId:b.annualLeaveTypeId,annualDays:12,validFrom:'2024-01-01'});
});
afterEach(()=>{vi.useRealTimers();});
afterAll(closeAll);

const hire=async(name:string,terminatedOn:string|null)=>{
 const {employmentId}=await hireEmployee(adminCtx(b),{person:{fullName:name,primaryEmail:`lv_${randomUUID().slice(0,8)}@t.local`},
  companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:'2023-01-02',gradeId:null,grantLeaveTypes:[]});
 if(terminatedOn)await owner.db.update(schema.employment).set({terminatedOn}).where(eq(schema.employment.id,employmentId));
 return employmentId;
};
const rowsOf=async(employmentId:string)=>(await owner.db.select({days:schema.leaveLedger.days,on:schema.leaveLedger.effectiveOn,type:schema.leaveLedger.entryType}).from(schema.leaveLedger)
 .where(and(eq(schema.leaveLedger.employmentId,employmentId),eq(schema.leaveLedger.leaveTypeId,b.annualLeaveTypeId))).orderBy(asc(schema.leaveLedger.effectiveOn))).map(r=>({...r,days:Number(r.days)}));

describe('a leaver and monthly earning, in the shared calculation as it is today',()=>{
 it('Generate Entitlement, with no month chosen, gives a June leaver every month up to today',async()=>{
  const stayer=await hire('Stayer',null),june=await hire('June Leaver','2026-06-30'),before=await hire('Left Last Year','2025-12-31');
  const preview=await previewLeaveGeneration(adminCtx(b),{year:2026,targetMode:'criteria',criteria:{}});
  const run=await runLeaveGeneration(adminCtx(b),{year:2026,targetMode:'criteria',criteria:{}});
  expect(run.accrual?.asOf).toBe('2026-11-16');
  expect(preview.accrual).toEqual(run.accrual);
  // 12 days a year, one a month: January to November is 11.
  expect(await rowsOf(stayer)).toEqual([{days:11,on:'2026-11-16',type:'accrual'}]);
  // TODAY: the same 11, not the 6 earned up to 30 June. July to November were given after the last working day.
  expect(await rowsOf(june)).toEqual([{days:11,on:'2026-11-16',type:'accrual'}]);
  // Someone who left before the year is given nothing.
  expect(await rowsOf(before)).toEqual([]);
 });

 it('the automatic monthly run adds July to a June leaver who already holds January to June',async()=>{
  const june=await hire('June Leaver','2026-06-30');
  await accrueEarnedLeave(adminCtx(b),{asOf:'2026-06-30'});
  expect(await rowsOf(june)).toEqual([{days:6,on:'2026-06-30',type:'accrual'}]);
  const july=await accrueEarnedLeave(adminCtx(b),{asOf:'2026-07-01'});
  // TODAY: one more day, dated the day after they left.
  expect(july.granted).toBe(1);
  expect(await rowsOf(june)).toEqual([{days:6,on:'2026-06-30',type:'accrual'},{days:1,on:'2026-07-01',type:'accrual'}]);
 });
});
