/**
 * Can a STAND-IN (the active delegate of an employee's Direct Superior) give the FINAL decision on leave?
 *
 * Every other delegate test for leave ends its chain at HR on purpose (test/delegation-global.test.ts,
 * test/hierarchy-visibility.test.ts 8a), so the stand-in only ever ADVANCES a request. This file covers the last
 * decision: a one-level Direct Superior chain (which is also the default when a company configures nothing), a longer
 * chain whose last level is the Direct Superior, and an employee's cancellation of approved leave.
 *
 * The stand-in works in another department and has a report of their own: the same approval level as the superior
 * (the R51 rule), with no other route to seeing the employee. The controls decide the same request, on the same
 * balance, as the Direct Superior and as a stand-in who sees the employee anyway, so a refusal of the outside
 * stand-in is about the stand-in and not about the fixture. Fictional people only; real database and row security.
 *
 * Seven of these cases failed until migration 10430 (docs/adr/2026-12-22-leave-stand-in-final-decision.md); its limits are
 * in test/leave-stand-in-turn.test.ts.
 */
import {randomUUID} from 'node:crypto';
import {and,eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as s from '../db/schema';
import {hireEmployee,setReportingLine} from '../core/org';
import {listPendingTasks} from '../core/approvals-inbox';
import {decideLeave,decideLeaveCancellation,decideLeaveDates,requestLeave,requestLeaveCancellation,setLeaveApprovalPolicy} from '../packs/leave/service';
import {todayInKualaLumpur} from '../lib/hr-date';
import {adminCtx,closeAll,createAppUser,harnessSnapshot,ledgerBalance,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {giveBackWeekdays} from './helpers/leave-year-days';

const OPENING=20;
let b:Base;
beforeAll(migrateTestDb);
beforeEach(async()=>{await resetDb();b=await seedBase();});
afterAll(closeAll);

type Worker={employmentId:string;personId:string;ctx:SessionContext};
async function worker(name:string,departmentId:string,role:'employee'|'manager'='employee'):Promise<Worker>{
 const hired=await hireEmployee(adminCtx(b),{person:{fullName:`Fictional ${name}`,primaryEmail:`${randomUUID()}@example.test`},companyId:b.companyId,departmentId,employmentType:'full_time',hiredOn:'2024-01-01'});
 return {employmentId:hired.employmentId,personId:hired.personId,
  ctx:{tenantId:b.tenantId,userId:await createAppUser(b.tenantId,hired.personId,role),personId:hired.personId,roles:[role],entitlements:harnessSnapshot(b.tenantId)}};
}
const line=(subordinate:Worker,manager:Worker,lineType:'administrative'|'delegate')=>setReportingLine(adminCtx(b),{
 subordinateEmploymentId:subordinate.employmentId,managerEmploymentId:manager.employmentId,lineType,validFrom:'2024-01-01',validTo:null});

/** An employee with 20 days, their Direct Superior, and the superior's current stand-in from another department. */
async function team(levels:string[]=['direct_manager']){
 const employee=await worker('employee',b.deptA),superior=await worker('superior',b.deptA,'manager');
 const standIn=await worker('stand-in',b.deptB,'manager'),standInReport=await worker('stand-in report',b.deptB);
 await line(employee,superior,'administrative');await line(standInReport,standIn,'administrative');
 await line(superior,standIn,'delegate');
 await setLeaveApprovalPolicy(adminCtx(b),{companyId:b.companyId,levels});
 await owner.db.insert(s.leaveLedger).values({tenantId:b.tenantId,employmentId:employee.employmentId,leaveTypeId:b.annualLeaveTypeId,
  entryType:'accrual',days:OPENING.toFixed(2),effectiveOn:`${todayInKualaLumpur().slice(0,4)}-01-01`});
 return {employee,superior,standIn};
}
/** The administrator books it, so a date in the next leave year (the last days of December) is not refused. */
async function application(employee:Worker,days:readonly string[],leaveTypeId=b.annualLeaveTypeId){
 return (await requestLeave(adminCtx(b),{employmentId:employee.employmentId,leaveTypeId,startDate:days[0],endDate:days[days.length-1]})).leaveRequestId;
}
const requestRow=async(id:string)=>(await owner.db.select().from(s.leaveRequest).where(eq(s.leaveRequest.id,id)))[0];
const debits=(id:string)=>owner.db.select({days:s.leaveLedger.days}).from(s.leaveLedger).where(and(eq(s.leaveLedger.sourceRequestId,id),eq(s.leaveLedger.entryType,'debit')));
const balance=(employee:Worker)=>ledgerBalance(employee.employmentId,b.annualLeaveTypeId);
const tasks=async(ctx:SessionContext,kind:'leave'|'leaveCancellation')=>(await listPendingTasks(ctx,undefined,{attendance:false,claims:false,performance:false,rewards:false,probation:false}))
 .filter(row=>row.kind===kind).map(row=>row.id);
/** What the database itself answers for the stand-in about this employee. */
const standing=(ctx:SessionContext,employee:Worker)=>withTenant(ctx,async tx=>(await tx.execute<{sees:boolean;leave:boolean;cancellation:boolean;ledger:number}>(sql`
 select app.can_see_employment(${employee.employmentId}::uuid) as sees,
  app.can_decide_via_delegation(${employee.employmentId}::uuid,'leave','leave.application') as leave,
  app.can_decide_via_delegation(${employee.employmentId}::uuid,'leave','leave.cancellation') as cancellation,
  (select count(*)::int from public.leave_ledger l where l.employment_id=${employee.employmentId}::uuid) as ledger`))[0]);

describe('fixture and controls',()=>{
 it('the stand-in may decide leave and cancellations for the employee, and gains no other view of them',async()=>{
  const {employee,standIn}=await team();
  expect(await standing(standIn.ctx,employee)).toEqual({sees:false,leave:true,cancellation:true,ledger:0});
  expect(await balance(employee)).toBe(OPENING);
 });
 it('the Direct Superior gives the final approval on the same balance',async()=>{
  const {employee,superior}=await team(),id=await application(employee,giveBackWeekdays(1));
  expect(await decideLeave(superior.ctx,{leaveRequestId:id,decision:'approved'})).toMatchObject({status:'approved'});
  expect(await debits(id)).toEqual([{days:'-1.00'}]);expect(await balance(employee)).toBe(OPENING-1);
 });
 it('a stand-in who already sees the employee (the superior\'s own superior) gives the final approval',async()=>{
  const employee=await worker('employee',b.deptA),superior=await worker('superior',b.deptA,'manager'),top=await worker('top',b.deptB,'manager');
  await line(employee,superior,'administrative');await line(superior,top,'administrative');await line(superior,top,'delegate');
  await setLeaveApprovalPolicy(adminCtx(b),{companyId:b.companyId,levels:['direct_manager']});
  await owner.db.insert(s.leaveLedger).values({tenantId:b.tenantId,employmentId:employee.employmentId,leaveTypeId:b.annualLeaveTypeId,entryType:'accrual',days:OPENING.toFixed(2),effectiveOn:`${todayInKualaLumpur().slice(0,4)}-01-01`});
  expect(await standing(top.ctx,employee)).toMatchObject({sees:true,leave:true});
  const id=await application(employee,giveBackWeekdays(1));
  expect(await decideLeave(top.ctx,{leaveRequestId:id,decision:'approved'})).toMatchObject({status:'approved'});
  expect(await balance(employee)).toBe(OPENING-1);
 });
});

describe('the stand-in gives the FINAL decision on a leave request',()=>{
 it('is offered the request in their own approvals',async()=>{
  const {employee,standIn}=await team(),id=await application(employee,giveBackWeekdays(1));
  expect(await tasks(standIn.ctx,'leave')).toEqual([id]);
 });
 it('approves on a one-level Direct Superior chain: the leave is approved once and one day is debited',async()=>{
  const {employee,standIn}=await team(),id=await application(employee,giveBackWeekdays(1));
  expect(await decideLeave(standIn.ctx,{leaveRequestId:id,decision:'approved'})).toMatchObject({status:'approved'});
  expect(await requestRow(id)).toMatchObject({status:'approved',decidedActingMode:'delegate',decidedByUserId:standIn.ctx.userId});
  expect(await debits(id)).toEqual([{days:'-1.00'}]);expect(await balance(employee)).toBe(OPENING-1);
 });
 it('approves as the LAST level of a longer chain (HR first, then the Direct Superior)',async()=>{
  const {employee,standIn}=await team(['hr_admin','direct_manager']),id=await application(employee,giveBackWeekdays(1));
  expect(await decideLeave(adminCtx(b),{leaveRequestId:id,decision:'approved'})).toMatchObject({status:'pending',advancedTo:'direct_manager'});
  expect(await decideLeave(standIn.ctx,{leaveRequestId:id,decision:'approved'})).toMatchObject({status:'approved'});
  expect(await debits(id)).toEqual([{days:'-1.00'}]);expect(await balance(employee)).toBe(OPENING-1);
 });
 it('approves a type whose balance may go below zero, where the balance check alone cannot refuse it',async()=>{
  // Separates the two suspected refusals. With a floor of 5 days an unreadable balance (0) still covers one day, so
  // this case reaches the ledger INSERT whatever the balance read answers.
  const {employee,standIn}=await team();
  await owner.db.update(s.leaveType).set({allowNegativeBalance:true,maxNegativeBalance:'5'}).where(eq(s.leaveType.id,b.annualLeaveTypeId));
  const id=await application(employee,giveBackWeekdays(1));
  expect(await decideLeave(standIn.ctx,{leaveRequestId:id,decision:'approved'})).toMatchObject({status:'approved'});
  expect(await debits(id)).toEqual([{days:'-1.00'}]);expect(await balance(employee)).toBe(OPENING-1);
 });
 it.each([['the Direct Superior (control)','superior'],['the stand-in','standIn']] as const)('decides a multi-day request date by date in one submit, as %s',async(_name,who)=>{
  const t=await team();
  await owner.db.update(s.leaveType).set({counting:'working_days',perDateApproval:true}).where(eq(s.leaveType.id,b.annualLeaveTypeId));
  const days=giveBackWeekdays(2),id=await application(t.employee,days);
  expect(await decideLeaveDates(t[who].ctx,{leaveRequestId:id,decisions:[{leaveDate:days[0],decision:'approved'},{leaveDate:days[1],decision:'rejected',rejectReason:'Fictional stocktake'}]})).toMatchObject({status:'approved'});
  expect(await debits(id)).toEqual([{days:'-1.00'}]);expect(await balance(t.employee)).toBe(OPENING-1);
 });
 it('rejects on a one-level chain, and nothing is debited',async()=>{
  const {employee,standIn}=await team(),id=await application(employee,giveBackWeekdays(1));
  expect(await decideLeave(standIn.ctx,{leaveRequestId:id,decision:'rejected',rejectReason:'Fictional clash with a stocktake'})).toMatchObject({status:'rejected'});
  expect(await requestRow(id)).toMatchObject({status:'rejected',decidedActingMode:'delegate'});
  expect(await debits(id)).toEqual([]);expect(await balance(employee)).toBe(OPENING);
 });
});

describe('the stand-in decides the cancellation of approved leave',()=>{
 /** Two approved days (approved by the Direct Superior), and the employee asks to give the first one back. */
 async function cancellation(){
  const t=await team(),days=giveBackWeekdays(2),id=await application(t.employee,days);
  const charged=Number((await requestRow(id)).days);
  await decideLeave(t.superior.ctx,{leaveRequestId:id,decision:'approved'});
  expect(await balance(t.employee)).toBe(OPENING-charged);
  const asked=await requestLeaveCancellation(t.employee.ctx,{leaveRequestId:id,cancelDates:[days[0]],today:todayInKualaLumpur(),reason:'Fictional change of plan'});
  expect(asked).toMatchObject({status:'pending',requestedDays:1});
  return {...t,charged,cancellationRequestId:asked.cancellationRequestId};
 }
 const cancellationRow=async(id:string)=>(await owner.db.select({status:s.leaveCancellationRequest.status}).from(s.leaveCancellationRequest).where(eq(s.leaveCancellationRequest.id,id)))[0];

 it('control: the Direct Superior is offered it, approves it, and one day comes back',async()=>{
  const c=await cancellation();
  expect(await tasks(c.superior.ctx,'leaveCancellation')).toEqual([c.cancellationRequestId]);
  expect(await decideLeaveCancellation(c.superior.ctx,{cancellationRequestId:c.cancellationRequestId,decision:'approved'})).toMatchObject({status:'approved',restoredDays:1});
  expect(await balance(c.employee)).toBe(OPENING-c.charged+1);
 });
 it('is offered the cancellation in their own approvals',async()=>{
  const c=await cancellation();
  expect(await tasks(c.standIn.ctx,'leaveCancellation')).toEqual([c.cancellationRequestId]);
 });
 it('approves it: one day comes back',async()=>{
  const c=await cancellation();
  expect(await decideLeaveCancellation(c.standIn.ctx,{cancellationRequestId:c.cancellationRequestId,decision:'approved'})).toMatchObject({status:'approved',restoredDays:1});
  expect(await cancellationRow(c.cancellationRequestId)).toEqual({status:'approved'});
  expect(await balance(c.employee)).toBe(OPENING-c.charged+1);
 });
 it('rejects it: the leave stays approved and the balance is unchanged',async()=>{
  const c=await cancellation();
  expect(await decideLeaveCancellation(c.standIn.ctx,{cancellationRequestId:c.cancellationRequestId,decision:'rejected'})).toMatchObject({status:'rejected'});
  expect(await cancellationRow(c.cancellationRequestId)).toEqual({status:'rejected'});
  expect(await balance(c.employee)).toBe(OPENING-c.charged);
 });
});
