/**
 * Board 790f6fbc: DOES MONTHLY EARNING STOP AT AN EMPLOYEE'S LAST WORKING DAY?
 *
 * The approved plan left this open and asked for a test before anything was built. Measured on the engines as they were
 * before the month field existed, the answer depends on how the employee gets their entitlement table:
 *
 *  - AN ELIGIBILITY RULE GIVES IT: earning stops. A rule covers only people employed on the as-at date
 *    (`resolveOrgCriteriaTargets`), so after the last working day no table is found and nothing is added. That is also true
 *    of days they had earned and were not given yet: a run made after they left adds none of them.
 *  - THE LEAVE TYPE HAS ONE TABLE AND NO RULE: earning does NOT stop. That table applies without asking whether the person is
 *    still employed (r193 fault 3), `accrueEarnedLeave` takes everyone employed at any time in the year, and the monthly
 *    branch of `earnedToDateFor` counts months to the as-at date. Someone who left on 30 June is still given July.
 *
 * This file RECORDS both; it does not approve them. They belong to the shared calculation and need their own board item.
 * When that lands, the figures marked TODAY change, and this file is where it is seen.
 */
import {randomUUID} from 'node:crypto';
import {and,asc,eq} from 'drizzle-orm';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import * as schema from '../db/schema';
import {hireEmployee} from '../core/org';
import {accrueEarnedLeave} from '../core/leave';
import {createEntitlementTemplate} from '../core/entitlement-template';
import {previewLeaveGeneration,runLeaveGeneration} from '../core/leave-generation';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,seedEntitlement,type Base} from './harness';

let b:Base;
beforeAll(migrateTestDb);
beforeEach(async()=>{
 await resetDb();b=await seedBase();
 vi.setSystemTime(new Date('2026-11-16T12:00:00+08:00'));
 await owner.db.update(schema.leaveType).set({accrualMethod:'earned_monthly'}).where(eq(schema.leaveType.id,b.annualLeaveTypeId));
});
afterEach(()=>{vi.useRealTimers();});
afterAll(closeAll);

/** 12 days a year, so one a month. */
const byRule=()=>seedEntitlement(adminCtx(b),{leaveTypeId:b.annualLeaveTypeId,annualDays:12,validFrom:'2024-01-01'});
const bySoleTable=()=>createEntitlementTemplate(adminCtx(b),{leaveTypeId:b.annualLeaveTypeId,name:'Only table',serviceBands:[{fromYears:0,toYears:null,days:12}],validFrom:'2024-01-01'});
const hire=async(name:string,terminatedOn:string|null)=>{
 const {employmentId}=await hireEmployee(adminCtx(b),{person:{fullName:name,primaryEmail:`lv_${randomUUID().slice(0,8)}@t.local`},
  companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:'2023-01-02',gradeId:null,grantLeaveTypes:[]});
 if(terminatedOn)await owner.db.update(schema.employment).set({terminatedOn}).where(eq(schema.employment.id,employmentId));
 return employmentId;
};
const rowsOf=async(employmentId:string)=>(await owner.db.select({days:schema.leaveLedger.days,on:schema.leaveLedger.effectiveOn,type:schema.leaveLedger.entryType}).from(schema.leaveLedger)
 .where(and(eq(schema.leaveLedger.employmentId,employmentId),eq(schema.leaveLedger.leaveTypeId,b.annualLeaveTypeId))).orderBy(asc(schema.leaveLedger.effectiveOn))).map(r=>({...r,days:Number(r.days)}));
const everyone={year:2026,targetMode:'criteria',criteria:{}} as const;

describe('a leaver and monthly earning, in the shared calculation as it is today',()=>{
 it('where an eligibility rule gives the table, nothing is earned after the last working day',async()=>{
  await byRule();
  const june=await hire('June Leaver','2026-06-30');
  await accrueEarnedLeave(adminCtx(b),{asOf:'2026-06-30'});
  expect(await rowsOf(june)).toEqual([{days:6,on:'2026-06-30',type:'accrual'}]);
  expect((await accrueEarnedLeave(adminCtx(b),{asOf:'2026-07-01'})).granted).toBe(0);
  expect((await accrueEarnedLeave(adminCtx(b),{asOf:'2026-11-16'})).granted).toBe(0);
  expect(await rowsOf(june)).toEqual([{days:6,on:'2026-06-30',type:'accrual'}]);
 });

 it('and days earned before they left, but not given by then, are not given by Generate Entitlement afterwards',async()=>{
  await byRule();
  const stayer=await hire('Stayer',null),june=await hire('June Leaver','2026-06-30');
  const preview=await previewLeaveGeneration(adminCtx(b),everyone);
  const run=await runLeaveGeneration(adminCtx(b),everyone);
  expect(run.accrual).toMatchObject({asOf:'2026-11-16',posted:1,days:11});
  expect(preview.accrual).toEqual(run.accrual);
  expect(await rowsOf(stayer)).toEqual([{days:11,on:'2026-11-16',type:'accrual'}]);
  // TODAY: none, although six months were worked.
  expect(await rowsOf(june)).toEqual([]);
 });

 it('where the leave type has one table and no rule, a June leaver is given every month up to today',async()=>{
  await bySoleTable();
  const stayer=await hire('Stayer',null),june=await hire('June Leaver','2026-06-30'),before=await hire('Left Last Year','2025-12-31');
  await runLeaveGeneration(adminCtx(b),everyone);
  expect(await rowsOf(stayer)).toEqual([{days:11,on:'2026-11-16',type:'accrual'}]);
  // TODAY: 11, not the 6 earned up to 30 June.
  expect(await rowsOf(june)).toEqual([{days:11,on:'2026-11-16',type:'accrual'}]);
  expect(await rowsOf(before)).toEqual([]);
 });

 it('and the automatic monthly run gives that June leaver July as well',async()=>{
  await bySoleTable();
  const june=await hire('June Leaver','2026-06-30');
  await accrueEarnedLeave(adminCtx(b),{asOf:'2026-06-30'});
  // TODAY: one more day, dated the day after they left.
  expect((await accrueEarnedLeave(adminCtx(b),{asOf:'2026-07-01'})).granted).toBe(1);
  expect(await rowsOf(june)).toEqual([{days:6,on:'2026-06-30',type:'accrual'},{days:1,on:'2026-07-01',type:'accrual'}]);
 });
});
