/** Board b0cdd1da — OT Claimable Condition and Replacement Credit, on a real database: Overtime Pay Only and Not Entitled close the
 * employee's own request, for each worked date and in what My Leave offers; the company's settings still decide after it; HR's own
 * Add Replacement Credit is not checked; the record keeps the version for each worked date. All names are invented. */
import {eq} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import type {SessionContext} from '../db/client';
import * as s from '../db/schema';
import {replacementLeaveOfferV2} from '../core/mobile-attendance';
import {ReplacementRequestNotEligibleError,replacementRequestAvailability,submitReplacementLeaveRequest} from '../core/replacement-request';
import {grantLeaveCredit,setToilPolicy,type ToilPolicyInput} from '../core/toil';
import {closeAll,entitledCtx,migrateTestDb,owner,resetDb,setModule,type Base} from './harness';
import {seedAttendanceSubmissionBase} from './helpers/attendance-submission-fixture';
import {day,shifts,worker,type Actor} from './helpers/overtime-application-fixture';
import {decisions,salary,template} from './helpers/overtime-claim-fixture';
import {recordWorkedHours} from './helpers/replacement-credit-claims';

const TODAY=day(0),WORKED=day(-6),LATER=day(-4);
let b:Base,hr:SessionContext,me:Actor,mine:SessionContext;
const policy=(over:Partial<ToilPolicyInput>={}):ToilPolicyInput=>({companyId:b.companyId,enabled:true,accrualBasis:'hours_worked',expiryDays:90,onExpiry:'convert_to_pay',allowFirstScheduleEligible:false,
 autoAccrueOnApproval:false,carryForwardAtYearEnd:false,employeeRequestEnabled:true,...over});
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{
 await resetDb();b=await seedAttendanceSubmissionBase();await setModule(b.tenantId,'attendance','active');await setModule(b.tenantId,'toil','active');
 hr=await entitledCtx(b);me=await worker(b,'Fictional credit applicant',(await shifts(b)).day.id);await salary(b,me,9000);
 mine={...me.ctx,entitlements:hr.entitlements};
 await setToilPolicy(hr,policy());
 await owner.db.insert(s.rosterAssignment).values([WORKED,LATER].map(shiftDate=>({tenantId:b.tenantId,employmentId:me.employmentId,shiftDate,shiftId:null,isRestDay:true})));
 await recordWorkedHours(hr,me.employmentId,[{workedDate:WORKED,days:1},{workedDate:LATER,days:1}]);
});
const ask=(...dates:string[])=>submitReplacementLeaveRequest(mine,{employmentId:me.employmentId,unit:'day',lines:dates.map(workedDate=>({workedDate,days:1})),today:TODAY});
const requests=()=>owner.db.select().from(s.replacementLeaveRequest).where(eq(s.replacementLeaveRequest.employmentId,me.employmentId));

describe('the employee\'s own request',()=>{
 it('without a template it is filed as before, with one record for each worked date',async()=>{
  expect(await replacementRequestAvailability(mine,me.employmentId,TODAY)).toMatchObject({allowed:true});
  const {requestId}=await ask(WORKED,LATER);
  expect((await decisions(me.employmentId)).map(row=>[row.workedDate,row.replacementRequestId,row.versionId,row.entitlement,row.result])).toEqual([WORKED,LATER].map(date=>[date,requestId,null,'both','allowed']));
 },60_000);
 it.each(['pay','none'] as const)('%s: not offered, refused when it is sent all the same, and nothing is saved',async entitlement=>{
  await template(hr,{entitlement,name:'Fictional secret name'});
  const offer=await replacementRequestAvailability(mine,me.employmentId,TODAY);
  expect(offer).toMatchObject({allowed:false,reason:'not_claimable'});expect(JSON.stringify(offer)).not.toContain('secret');
  // Installed apps read their list of reasons strictly: they get one they know.
  expect(await replacementLeaveOfferV2(mine,me.employmentId,'en')).toMatchObject({allowed:false,reason:'not_eligible'});
  await expect(ask(WORKED)).rejects.toBeInstanceOf(ReplacementRequestNotEligibleError);
  expect(await requests()).toEqual([]);expect(await decisions(me.employmentId)).toEqual([]);
 },60_000);
 it('one worked date that may not be claimed refuses the whole request',async()=>{
  const {versionId}=await template(hr,{entitlement:'none',salaryFrom:'10000'});
  await salary(b,me,12000,LATER);
  await expect(ask(WORKED,LATER)).rejects.toBeInstanceOf(ReplacementRequestNotEligibleError);
  expect(await requests()).toEqual([]);
  await ask(WORKED);
  expect((await decisions(me.employmentId)).map(row=>[row.workedDate,row.versionId])).toEqual([[WORKED,null]]);
  expect(versionId).toBeTruthy();
 },60_000);
 it('Replacement Leave Only allows it and is recorded; it does not switch on what the company switched off',async()=>{
  const {versionId}=await template(hr,{entitlement:'leave'});
  await ask(WORKED);
  expect((await decisions(me.employmentId)).map(row=>[row.versionId,row.entitlement,row.result])).toEqual([[versionId,'leave','allowed']]);
  await setToilPolicy(hr,policy({employeeRequestEnabled:false}));
  expect(await replacementRequestAvailability(mine,me.employmentId,TODAY)).toMatchObject({allowed:false,reason:'employee_requests_off'});
  await expect(ask(LATER)).rejects.toThrow();
 },60_000);
 it('the overtime law check still decides after it',async()=>{
  await template(hr,{entitlement:'both'});await salary(b,me,2000,day(-1));
  expect(await replacementRequestAvailability(mine,me.employmentId,TODAY)).toMatchObject({allowed:false,reason:'first_schedule_protected'});
 },60_000);
 it('HR\'s own Add Replacement Credit is not checked: it records what HR decided',async()=>{
  await template(hr,{entitlement:'none'});
  await expect(ask(WORKED)).rejects.toBeInstanceOf(ReplacementRequestNotEligibleError);
  await grantLeaveCredit(hr,{employmentId:me.employmentId,workedDate:WORKED,days:1,reason:'Fictional rest day worked',today:TODAY});
  const credits=await owner.db.select().from(s.toilAccrual).where(eq(s.toilAccrual.employmentId,me.employmentId));
  expect(credits.map(row=>row.workedDate)).toEqual([WORKED]);
  expect(await decisions(me.employmentId)).toEqual([]);
 },60_000);
});
