/**
 * Board 87938611 — every Information corrected event is edited and deleted from the Movement tab (ADR-0163 and ADR
 * 2026-11-15 amendments). A Group Join Date correction's delete puts back the earlier Group Join Date, Join Date and
 * the start of the dated history in one transaction with its audit event, or names the record that keeps it (a
 * movement, another correction or closed payroll before the restored start). A correction that only lined the history
 * up to an unchanged Group Join Date is edited and deleted like any other and keeps that alignment. Once deleted, the
 * correction no longer blocks a movement dated between the two dates. Dates derive from the HR date owner; fictional
 * tenant, companies and people only.
 */
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {and,asc,eq,isNull} from 'drizzle-orm';
import * as schema from '../db/schema';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {hireEmployee} from '../core/org';
import {createMovementEvent,reverseMovementEvent} from '../core/movement';
import {previewInformationCorrection,correctInformation,previewInformationCorrectionWithdrawal,withdrawInformationCorrection,informationCorrectionHistory,InformationWithdrawalDependentError,INFORMATION_CORRECTED_EVENT} from '../core/information-correction';
import {INFORMATION_CORRECTION_WITHDRAWN_EVENT} from '../lib/information-correction-withdrawal';
import {WorkforceAccessError} from '../core/workforce-access';
import {todayInKualaLumpur} from '../lib/hr-date';
import type {InformationChanges} from '../lib/information-correction';

const addDays=(day:string,n:number)=>new Date(Date.UTC(Number(day.slice(0,4)),Number(day.slice(5,7))-1,Number(day.slice(8,10))+n)).toISOString().slice(0,10);
const TODAY=todayInKualaLumpur(),EARLIER=addDays(TODAY,-900),HIRED=addDays(TODAY,-700),LATER=addDays(TODAY,-500),LATER2=addDays(TODAY,-520),E1=addDays(TODAY,-300);

let b:Base;let grades:{id:string;name:string}[];let units:string[];
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{
 await resetDb();b=await seedBase();
 grades=await owner.db.insert(schema.jobGrade).values([{tenantId:b.tenantId,code:'G4',name:'Fictional G4'},{tenantId:b.tenantId,code:'G5',name:'Fictional G5'}]).returning({id:schema.jobGrade.id,name:schema.jobGrade.name});
 const suffix=randomUUID().slice(0,4).toUpperCase();
 units=(await owner.db.insert(schema.businessUnit).values(['INFRA','BUILD','PLANT'].map(code=>({tenantId:b.tenantId,companyId:b.companyId,code:code+suffix,name:'Fictional unit '+code}))).returning({id:schema.businessUnit.id})).map(r=>r.id);
});

const ctx=()=>adminCtx(b);
async function hire(code:string,extra:{businessUnitId?:string}={}){
 const e=await hireEmployee(ctx(),{person:{fullName:'Fictional '+code,primaryEmail:`${randomUUID().slice(0,8)}@fixture.test`},employeeCode:code,companyId:b.companyId,departmentId:b.deptA,positionId:b.positionId,employmentType:'full_time',hiredOn:HIRED,gradeId:grades[0].id,...extra});
 return e.employmentId as string;
}
async function correct(id:string,changes:InformationChanges,effectiveOn:string,extra:{method?:'manual'|'excel';editsEventId?:string}={}){
 const method=extra.method??'manual';
 const input={employmentId:id,changes,reason:'Fictional import',effectiveOn,...(extra.editsEventId?{editsEventId:extra.editsEventId}:{})};
 const review=await previewInformationCorrection(ctx(),input,{extended:method==='excel'});
 await correctInformation(ctx(),{...input,fingerprint:review.fingerprint,method});
 return (await corrections(id)).at(-1)!;
}
const corrections=(id:string)=>owner.db.select().from(schema.domainEvent).where(and(eq(schema.domainEvent.subjectEmploymentId,id),eq(schema.domainEvent.eventType,INFORMATION_CORRECTED_EVENT))).orderBy(asc(schema.domainEvent.sequence));
const withdrawals=(id:string)=>owner.db.select().from(schema.domainEvent).where(and(eq(schema.domainEvent.subjectEmploymentId,id),eq(schema.domainEvent.eventType,INFORMATION_CORRECTION_WITHDRAWN_EVENT))).orderBy(asc(schema.domainEvent.sequence));
const versions=async(id:string)=>(await owner.db.select({validFrom:schema.assignment.validFrom,validTo:schema.assignment.validTo,departmentId:schema.assignment.departmentId,businessUnitId:schema.assignment.businessUnitId}).from(schema.assignment).where(and(eq(schema.assignment.employmentId,id),isNull(schema.assignment.supersededAt))).orderBy(asc(schema.assignment.validFrom)));
const employment=async(id:string)=>(await owner.db.select({hiredOn:schema.employment.hiredOn,joinDate:schema.employment.joinDate,gradeId:schema.employment.gradeId}).from(schema.employment).where(eq(schema.employment.id,id)))[0];
const withdraw=(id:string,eventId:string,reason='Fictional: imported with the wrong Group Join Date')=>withdrawInformationCorrection(ctx(),{employmentId:id,eventId,reason});
const refusal=(promise:Promise<unknown>)=>promise.then(()=>null,(e:unknown)=>e as InformationWithdrawalDependentError);
const transfer=(id:string,effectiveDate:string)=>createMovementEvent(ctx(),{employmentId:id,kind:'transfer',effectiveDate,departmentId:b.deptB,remarks:'Fictional transfer'});

describe('Delete a Group Join Date correction',()=>{
 it('an Excel Grade, Group Join Date and Join Date correction: the earlier dates, grade and history start come back',async()=>{
  const id=await hire('GJ-LATER');
  const c=await correct(id,{gradeId:grades[1].id,hiredOn:LATER,joinDate:LATER},LATER,{method:'excel'});
  expect(c.payload).toMatchObject({method:'excel',fields:['hiredOn','joinDate','gradeId'],alignedStart:{from:HIRED,to:LATER}});
  expect(await employment(id)).toEqual({hiredOn:LATER,joinDate:LATER,gradeId:grades[1].id});
  expect((await versions(id)).map(v=>v.validFrom)).toEqual([LATER]);
  // Edit and Delete are offered: no reason is given for withholding them.
  expect((await informationCorrectionHistory(ctx(),id)).find(e=>e.id===c.id)).toMatchObject({block:null,withdrawn:null});
  // Before the delete, a movement dated between the two dates is refused (it is before the Group Join Date).
  await expect(transfer(id,addDays(HIRED,30))).rejects.toThrow();
  const review=await previewInformationCorrectionWithdrawal(ctx(),{employmentId:id,eventId:c.id});
  expect(review.rows).toEqual([
   {field:'hiredOn',now:LATER,after:HIRED,kept:false,date:true},
   {field:'joinDate',now:LATER,after:HIRED,kept:false,date:true},
   {field:'gradeId',now:'Fictional G5',after:'Fictional G4',kept:false},
   {field:'historyStart',now:LATER,after:HIRED,kept:false,date:true},
  ]);
  // The review is read-only.
  expect(await employment(id)).toEqual({hiredOn:LATER,joinDate:LATER,gradeId:grades[1].id});
  await withdraw(id,c.id);
  expect(await employment(id)).toEqual({hiredOn:HIRED,joinDate:HIRED,gradeId:grades[0].id});
  expect((await versions(id)).map(v=>[v.validFrom,v.validTo])).toEqual([[HIRED,null]]);
  expect(await corrections(id)).toEqual([c]);
  const [w]=await withdrawals(id);
  expect(w.actorId).toBe(b.adminUserId);
  expect(w.payload).toMatchObject({withdrawnEventIds:[c.id],reason:'Fictional: imported with the wrong Group Join Date',fields:['hiredOn','joinDate','gradeId'],
   before:{hiredOn:LATER,joinDate:LATER,gradeId:grades[1].id},after:{hiredOn:HIRED,joinDate:HIRED,gradeId:grades[0].id},
   groupJoinDate:{before:LATER,after:HIRED},historyStart:{before:LATER,after:HIRED},alignedStart:{from:LATER,to:HIRED},assignment:[expect.any(Object)]});
  // The deleted correction no longer affects date checks: a movement dated between the two dates is recorded.
  await transfer(id,addDays(HIRED,30));
  expect((await versions(id)).map(v=>[v.validFrom,v.departmentId])).toEqual([[HIRED,b.deptA],[addDays(HIRED,30),b.deptB]]);
 });

 it('an edited Group Join Date correction: Edit re-aligns, the edited version is not deleted alone, Delete removes the chain',async()=>{
  const id=await hire('GJ-EDIT');
  const first=await correct(id,{hiredOn:LATER,joinDate:LATER},LATER);
  const edit=await correct(id,{hiredOn:LATER2,joinDate:LATER2},LATER,{editsEventId:first.id});
  expect(edit.payload).toMatchObject({editsSequence:first.sequence,alignedStart:{from:LATER,to:LATER2}});
  expect((await versions(id)).map(v=>v.validFrom)).toEqual([LATER2]);
  await expect(withdraw(id,first.id)).rejects.toThrow(/was edited/);
  const review=await previewInformationCorrectionWithdrawal(ctx(),{employmentId:id,eventId:edit.id});
  expect(review.chain).toEqual([edit.sequence,first.sequence]);
  expect(review.rows.filter(r=>r.field==='hiredOn'||r.field==='historyStart').map(r=>[r.field,r.now,r.after])).toEqual([['hiredOn',LATER2,HIRED],['historyStart',LATER2,HIRED]]);
  await withdraw(id,edit.id);
  expect(await employment(id)).toMatchObject({hiredOn:HIRED,joinDate:HIRED});
  expect((await versions(id)).map(v=>v.validFrom)).toEqual([HIRED]);
 });

 it('a correction saved later that changed the Group Join Date again is named',async()=>{
  const id=await hire('GJ-AGAIN');
  const first=await correct(id,{hiredOn:LATER,joinDate:LATER},LATER);
  const again=await correct(id,{hiredOn:LATER2,joinDate:LATER2},LATER2);
  const error=await refusal(previewInformationCorrectionWithdrawal(ctx(),{employmentId:id,eventId:first.id}));
  expect(error).toBeInstanceOf(InformationWithdrawalDependentError);
  expect(error!.dependent.record).toEqual({kind:'correction',id:again.id,date:LATER2,fields:['hiredOn','joinDate']});
  await expect(withdraw(id,first.id)).rejects.toBeInstanceOf(InformationWithdrawalDependentError);
  expect(await withdrawals(id)).toEqual([]);
 });
});

describe('a record before the restored start is named, never overwritten',()=>{
 it('a movement dated before it: named with its id, and the delete goes through once it is rolled back',async()=>{
  const id=await hire('GJ-MOVE');
  const c=await correct(id,{hiredOn:EARLIER,joinDate:EARLIER},EARLIER);
  expect(c.payload).toMatchObject({alignedStart:{from:HIRED,to:EARLIER}});
  const MOVED=addDays(EARLIER,30);
  await transfer(id,MOVED);
  const error=await refusal(previewInformationCorrectionWithdrawal(ctx(),{employmentId:id,eventId:c.id}));
  expect(error).toBeInstanceOf(InformationWithdrawalDependentError);
  expect(error!.dependent).toMatchObject({start:HIRED,groupJoinDate:HIRED,record:{kind:'movement',code:'transfer',date:MOVED,id:expect.any(String)}});
  expect(error!.message).toContain(MOVED);
  await expect(withdraw(id,c.id)).rejects.toBeInstanceOf(InformationWithdrawalDependentError);
  // Nothing changed.
  expect(await employment(id)).toMatchObject({hiredOn:EARLIER,joinDate:EARLIER});
  expect(await withdrawals(id)).toEqual([]);
  const movementId=(error!.dependent.record as {id:string}).id;
  await reverseMovementEvent(ctx(),{employmentId:id,movementId,reason:'Fictional: recorded against the wrong date'});
  await withdraw(id,c.id);
  expect(await employment(id)).toMatchObject({hiredOn:HIRED,joinDate:HIRED});
  expect((await versions(id)).map(v=>[v.validFrom,v.departmentId])).toEqual([[HIRED,b.deptA]]);
 });

 it('another correction dated before it is named',async()=>{
  const id=await hire('GJ-CORR');
  const c=await correct(id,{hiredOn:EARLIER,joinDate:EARLIER},EARLIER);
  const dept=await correct(id,{departmentId:b.deptB},addDays(EARLIER,10));
  const error=await refusal(previewInformationCorrectionWithdrawal(ctx(),{employmentId:id,eventId:c.id}));
  expect(error!.dependent.record).toEqual({kind:'correction',id:dept.id,date:addDays(EARLIER,10),fields:['departmentId']});
 });

 it('closed payroll for a month before it is named and stays as issued',async()=>{
  const id=await hire('GJ-PAY');
  const c=await correct(id,{hiredOn:EARLIER,joinDate:EARLIER},EARLIER);
  const period=addDays(EARLIER,40).slice(0,7);
  const [pp]=await owner.db.insert(schema.payPeriod).values({tenantId:b.tenantId,companyId:b.companyId,period,status:'open'}).returning({id:schema.payPeriod.id});
  const [batch]=await owner.db.insert(schema.payrollBatch).values({tenantId:b.tenantId,companyId:b.companyId,payPeriodId:pp.id,payPeriod:period,runSeq:1,runType:'regular',batchDate:period+'-28',status:'closed'}).returning({id:schema.payrollBatch.id});
  await owner.db.insert(schema.payslip).values({tenantId:b.tenantId,batchId:batch.id,employmentId:id,basicSalary:'4000.00',grossPay:'4000.00',totalDeductions:'500.00',netPay:'3500.00',employerCost:'4500.00',statutory:{}});
  const error=await refusal(previewInformationCorrectionWithdrawal(ctx(),{employmentId:id,eventId:c.id}));
  expect(error!.dependent.record).toEqual({kind:'payroll',periods:[period]});
  expect(await employment(id)).toMatchObject({hiredOn:EARLIER});
 });
});

describe('a correction that only lined the history up to an unchanged Group Join Date',()=>{
 it('is edited and deleted; the delete reverses its own field and keeps the alignment',async()=>{
  const id=await hire('GJ-BU',{businessUnitId:units[0]});
  // The production shape: the Group Join Date moved without the dated records.
  const PRE=addDays(HIRED,-10);
  await owner.db.update(schema.employment).set({hiredOn:PRE,joinDate:PRE}).where(eq(schema.employment.id,id));
  const c=await correct(id,{businessUnitId:units[1]},E1,{method:'excel'});
  expect(c.payload).toMatchObject({fields:['businessUnitId'],alignedStart:{from:HIRED,to:PRE}});
  expect((await informationCorrectionHistory(ctx(),id)).find(e=>e.id===c.id)).toMatchObject({block:null});
  const edit=await correct(id,{businessUnitId:units[2]},E1,{method:'excel',editsEventId:c.id});
  expect(edit.payload).toMatchObject({editsSequence:c.sequence,fields:['businessUnitId']});
  expect(edit.payload).not.toHaveProperty('alignedStart');
  const review=await previewInformationCorrectionWithdrawal(ctx(),{employmentId:id,eventId:edit.id});
  expect(review.rows.map(r=>r.field)).toEqual(['businessUnitId']);
  await withdraw(id,edit.id);
  expect((await versions(id)).map(v=>[v.validFrom,v.validTo,v.businessUnitId])).toEqual([[PRE,null,units[0]]]);
  expect(await employment(id)).toMatchObject({hiredOn:PRE,joinDate:PRE});
  expect((await withdrawals(id))[0].payload).not.toHaveProperty('groupJoinDate');
 });
});

describe('access',()=>{
 it('keeps the movement delete permission and the tenant boundary for a Group Join Date correction',async()=>{
  const id=await hire('GJ-ACCESS');
  const c=await correct(id,{hiredOn:LATER,joinDate:LATER},LATER);
  const other=await seedBase();
  const forged={...adminCtx(other),roles:['super_admin'],grants:[{role:'super_admin',companyId:null}]};
  await expect(previewInformationCorrectionWithdrawal(forged,{employmentId:id,eventId:c.id})).rejects.toBeInstanceOf(WorkforceAccessError);
  await expect(withdrawInformationCorrection(forged,{employmentId:id,eventId:c.id,reason:'Fictional forbidden delete'})).rejects.toBeInstanceOf(WorkforceAccessError);
  await owner.db.insert(schema.accessUserOverride).values({tenantId:b.tenantId,userId:b.adminUserId,capabilityId:'workforce.movement.delete',companyId:b.companyId,effect:'deny'});
  await expect(withdraw(id,c.id)).rejects.toBeInstanceOf(WorkforceAccessError);
  expect(await withdrawals(id)).toEqual([]);
  expect(await employment(id)).toMatchObject({hiredOn:LATER});
 });
});
