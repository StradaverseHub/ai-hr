/** Board b0cdd1da — the automatic overtime plans meet OT Claimable Condition like any request: a refused date is not filed and stands in
 * the run's result; a plan already filed stays, because nothing judges a filed request again. Real worker ticks on a real database, the
 * calendar pinned to Monday 01-Feb-2027. All names are invented. */
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import type {SessionContext} from '../db/client';
import {closeAll,migrateTestDb,resetDb,type Base} from './harness';
import {MONDAY,WORKING_DAYS,applicationsOf,clockAt,datesOf,drain,groupAdmin,hireOn,runNightly,seedAutoPreplannedBase,shiftOf,switchOn} from './helpers/auto-preplanned-fixture';
import {decisions,template} from './helpers/overtime-claim-fixture';
import {setOvertimeClaimTemplateActive} from '../packs/attendance/service';

let b:Base,ctx:SessionContext;
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{await resetDb();clockAt(MONDAY);b=await seedAutoPreplannedBase();ctx=groupAdmin(b);});
afterEach(()=>{vi.useRealTimers();});

describe('automatic plans',()=>{
 it('files nothing for an employee who is not entitled, says so in the run result, and files for the others with their record',async()=>{
  const shiftId=await shiftOf(b,{code:'DAY'}),other=await hireOn(b,shiftId,{departmentId:b.deptB}),refused=await hireOn(b,shiftId);
  const {versionId}=await template(ctx,{entitlement:'pay',criteria:{departmentIds:[b.deptB]}});
  await template(ctx,{entitlement:'none',name:'Fictional secret name',criteria:{departmentIds:[b.deptA]}});
  await switchOn(ctx,shiftId);
  const run=await drain(b);
  expect(await applicationsOf(refused.employmentId)).toEqual([]);
  expect(datesOf(await applicationsOf(other.employmentId))).toEqual(WORKING_DAYS);
  expect((await decisions(other.employmentId)).map(row=>[row.workedDate,row.versionId,row.result])).toEqual(WORKING_DAYS.map(date=>[date,versionId,'allowed']));
  expect(run.result).toMatchObject({created:WORKING_DAYS.length,refused:WORKING_DAYS.length,failed:0});
  const said=JSON.stringify(run.result.refusals);
  expect(said).toContain('OT Claimable Condition does not allow Overtime Pay for this employee on this date.');
  expect(said).not.toContain('secret');
 },240_000);
 it('keeps the plans it filed before the template was switched on',async()=>{
  const shiftId=await shiftOf(b),worker=await hireOn(b,shiftId);
  const {id,versionId}=await template(ctx,{entitlement:'none',active:false});
  await switchOn(ctx,shiftId);await drain(b);
  const before=(await applicationsOf(worker.employmentId)).map(row=>[row.id,row.status]);
  expect(before).toHaveLength(WORKING_DAYS.length);
  await setOvertimeClaimTemplateActive(ctx,{id,versionId,active:true});
  const run=await runNightly(b,ctx);
  expect(run.result).toMatchObject({created:0,withdrawn:0});
  expect((await applicationsOf(worker.employmentId)).map(row=>[row.id,row.status])).toEqual(before);
 },240_000);
});
