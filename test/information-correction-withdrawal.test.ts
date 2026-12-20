/**
 * Board f3d30999 — Delete (withdrawal) and Edit of an Information-Only Correction (ADR-0163 and ADR 2026-11-15
 * amendments). A withdrawal is a compensating operation behind the movement delete permission: the correction event is
 * never changed, a withdrawal event is appended, and each field the correction set is written again from what the
 * remaining history gives from its Effective Date, through the owners a correction uses. An Edit is a new correction
 * that names the one it edits; Employment History shows the chain as one line. Dates derive from the HR date owner.
 * Fictional tenant, companies and people only.
 */
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {and,asc,eq,isNull} from 'drizzle-orm';
import * as schema from '../db/schema';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {hireEmployee} from '../core/org';
import {movementHistoryWithTypes} from '../core/movement';
import {previewInformationCorrection,correctInformation,previewInformationCorrectionWithdrawal,withdrawInformationCorrection,informationCorrectionHistory,INFORMATION_CORRECTED_EVENT} from '../core/information-correction';
import {INFORMATION_CORRECTION_WITHDRAWN_EVENT} from '../lib/information-correction-withdrawal';
import {WorkforceAccessError} from '../core/workforce-access';
import {todayInKualaLumpur} from '../lib/hr-date';
import type {InformationChanges} from '../lib/information-correction';

const addDays=(day:string,n:number)=>new Date(Date.UTC(Number(day.slice(0,4)),Number(day.slice(5,7))-1,Number(day.slice(8,10))+n)).toISOString().slice(0,10);
const TODAY=todayInKualaLumpur(),HIRED=addDays(TODAY,-700),EARLY=addDays(TODAY,-400),E1=addDays(TODAY,-300);

let b:Base;let beta:string;let deptC:string;let units:string[];
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{
 await resetDb();b=await seedBase();
 beta=(await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'Beta Fictional Sdn Bhd',companyLabel:'BETA',country:'MY'}).returning({id:schema.company.id}))[0].id;
 await owner.db.update(schema.company).set({country:'MY'}).where(eq(schema.company.id,b.companyId));
 deptC=(await owner.db.insert(schema.department).values({tenantId:b.tenantId,companyId:b.companyId,name:'Fictional Logistics'}).returning({id:schema.department.id}))[0].id;
 for(const [labelKind,labelId] of [['department',b.deptA],['department',b.deptB],['department',deptC],['position',b.positionId]] as const)
  await owner.db.insert(schema.labelCompanyAssignment).values({tenantId:b.tenantId,labelKind,labelId,companyId:beta});
 const suffix=randomUUID().slice(0,4).toUpperCase();
 units=(await owner.db.insert(schema.businessUnit).values(['CHPG','CHCE','CHXX'].map(code=>({tenantId:b.tenantId,companyId:b.companyId,code:code+suffix,name:'Fictional unit '+code}))).returning({id:schema.businessUnit.id})).map(r=>r.id);
 await owner.db.insert(schema.profileOption).values([{tenantId:b.tenantId,category:'branch',value:'NORTH',label:'North'},{tenantId:b.tenantId,category:'branch',value:'SOUTH',label:'South'}]);
});

const ctx=()=>adminCtx(b);
async function hire(code:string,extra:{businessUnitId?:string}={}){
 const e=await hireEmployee(ctx(),{person:{fullName:'Fictional '+code,primaryEmail:`${randomUUID().slice(0,8)}@fixture.test`},employeeCode:code,companyId:b.companyId,departmentId:b.deptA,positionId:b.positionId,employmentType:'full_time',hiredOn:HIRED,...extra});
 return e.employmentId as string;
}
async function correct(id:string,changes:InformationChanges,effectiveOn:string,extra:{method?:'manual'|'excel';editsEventId?:string;acknowledgeClosedPayroll?:boolean}={}){
 const method=extra.method??'manual';
 const input={employmentId:id,changes,reason:'Fictional correction',effectiveOn,...(extra.editsEventId?{editsEventId:extra.editsEventId}:{})};
 const review=await previewInformationCorrection(ctx(),input,{extended:method==='excel'});
 await correctInformation(ctx(),{...input,fingerprint:review.fingerprint,method,...(extra.acknowledgeClosedPayroll?{acknowledgeClosedPayroll:true}:{})});
 return (await corrections(id)).at(-1)!;
}
const corrections=(id:string)=>owner.db.select().from(schema.domainEvent).where(and(eq(schema.domainEvent.subjectEmploymentId,id),eq(schema.domainEvent.eventType,INFORMATION_CORRECTED_EVENT))).orderBy(asc(schema.domainEvent.sequence));
const withdrawals=(id:string)=>owner.db.select().from(schema.domainEvent).where(and(eq(schema.domainEvent.subjectEmploymentId,id),eq(schema.domainEvent.eventType,INFORMATION_CORRECTION_WITHDRAWN_EVENT))).orderBy(asc(schema.domainEvent.sequence));
const versions=async(id:string)=>(await owner.db.select({validFrom:schema.assignment.validFrom,validTo:schema.assignment.validTo,companyId:schema.assignment.companyId,departmentId:schema.assignment.departmentId,businessUnitId:schema.assignment.businessUnitId}).from(schema.assignment).where(and(eq(schema.assignment.employmentId,id),isNull(schema.assignment.supersededAt))).orderBy(asc(schema.assignment.validFrom)));
const employment=async(id:string)=>(await owner.db.select().from(schema.employment).where(eq(schema.employment.id,id)))[0];
const liveLines=async(id:string)=>(await owner.db.select({validFrom:schema.reportingLine.validFrom,validTo:schema.reportingLine.validTo,manager:schema.reportingLine.managerEmploymentId}).from(schema.reportingLine).where(and(eq(schema.reportingLine.subordinateEmploymentId,id),eq(schema.reportingLine.lineType,'administrative'),isNull(schema.reportingLine.supersededAt))).orderBy(asc(schema.reportingLine.validFrom))).filter(l=>l.validTo===null||l.validTo>l.validFrom);
const withdraw=(id:string,eventId:string,reason='Fictional: created by mistake for the wrong employee')=>withdrawInformationCorrection(ctx(),{employmentId:id,eventId,reason});

describe('Delete a dated correction',()=>{
 it('a Business Unit correction: the prior unit returns from its date, the event is appended and the original is unchanged',async()=>{
  const id=await hire('WD-BU',{businessUnitId:units[0]});
  const c=await correct(id,{businessUnitId:units[1]},E1);
  expect((await versions(id)).map(v=>[v.validFrom,v.validTo,v.businessUnitId])).toEqual([[HIRED,E1,units[0]],[E1,null,units[1]]]);
  const review=await previewInformationCorrectionWithdrawal(ctx(),{employmentId:id,eventId:c.id});
  expect(review).toMatchObject({eventId:c.id,sequence:c.sequence,effectiveOn:E1,reason:'Fictional correction',restoredCorrections:[],closedPayrollPeriods:[],chain:[c.sequence]});
  expect(review.rows).toEqual([{field:'businessUnitId',now:'Fictional unit CHCE',after:'Fictional unit CHPG',kept:false}]);
  // The review is read-only.
  expect((await versions(id)).map(v=>v.businessUnitId)).toEqual([units[0],units[1]]);
  await withdraw(id,c.id);
  // The boundary the correction created goes: the record is as if it had never been saved.
  expect((await versions(id)).map(v=>[v.validFrom,v.validTo,v.businessUnitId])).toEqual([[HIRED,null,units[0]]]);
  expect(await corrections(id)).toEqual([c]);
  const [w]=await withdrawals(id);
  expect(w.payload).toMatchObject({withdrawnEventId:c.id,withdrawnSequence:c.sequence,withdrawnSequences:[c.sequence],withdrawnEventIds:[c.id],effectiveOn:E1,
   reason:'Fictional: created by mistake for the wrong employee',fields:['businessUnitId'],before:{businessUnitId:units[1]},after:{businessUnitId:units[0]},merged:expect.any(Object)});
  expect(w.actorId).toBe(b.adminUserId);
  // A second delete of the same correction is refused.
  await expect(withdraw(id,c.id)).rejects.toThrow(/already been deleted/);
  // Employment History: the line leaves the list and is kept as a hidden Deleted line with who, when and why.
  const {recordChanges}=await movementHistoryWithTypes(ctx(),id,{includeRecordChanges:true});
  expect(recordChanges.filter(r=>!r.reversed)).toEqual([]);
  const [deleted]=recordChanges;
  expect(deleted).toMatchObject({effectiveDate:E1,status:'reversed',canEdit:false,canReverse:false,reversed:{reason:'Fictional: created by mistake for the wrong employee'}});
  expect(deleted.recordChange.withdrawn).toMatchObject({actorId:b.adminUserId,reason:'Fictional: created by mistake for the wrong employee'});
  // The correction history keeps it, marked deleted.
  const [entry]=await informationCorrectionHistory(ctx(),id);
  expect(entry).toMatchObject({id:c.id,block:'withdrawn',withdrawn:{reason:'Fictional: created by mistake for the wrong employee'}});
 });

 it('a Company correction: the employment row and the dated company return',async()=>{
  const id=await hire('WD-CO');
  const c=await correct(id,{companyId:beta},E1);
  expect((await employment(id)).companyId).toBe(beta);
  await withdraw(id,c.id);
  expect((await employment(id)).companyId).toBe(b.companyId);
  expect((await versions(id)).map(v=>[v.validFrom,v.validTo,v.companyId])).toEqual([[HIRED,null,b.companyId]]);
 });

 it('withdrawing the later-saved of two corrections of one field lets the earlier one control again',async()=>{
  const id=await hire('WD-TWO');
  const first=await correct(id,{departmentId:b.deptB},E1);
  const later=await correct(id,{departmentId:deptC},EARLY);
  expect((await versions(id)).map(v=>[v.validFrom,v.departmentId])).toEqual([[HIRED,b.deptA],[EARLY,deptC],[E1,deptC]]);
  const review=await previewInformationCorrectionWithdrawal(ctx(),{employmentId:id,eventId:later.id});
  expect(review.restoredCorrections).toEqual([expect.objectContaining({sequence:first.sequence,effectiveOn:E1,fields:['departmentId']})]);
  await withdraw(id,later.id);
  expect((await versions(id)).map(v=>[v.validFrom,v.validTo,v.departmentId])).toEqual([[HIRED,E1,b.deptA],[E1,null,b.deptB]]);
  // The earlier correction is the live line again; the withdrawn one only under Show corrected entries.
  const {recordChanges}=await movementHistoryWithTypes(ctx(),id,{includeRecordChanges:true});
  expect(recordChanges.filter(r=>!r.reversed).map(r=>[r.effectiveDate,r.recordChange.eventId,r.canReverse])).toEqual([[E1,first.id,true]]);
 });

 it('a Direct Superior and Branch correction: the reporting line and the label return, and the earlier correction applies again',async()=>{
  const id=await hire('WD-SUP'),first=await hire('WD-M1'),second=await hire('WD-M2');
  const earlier=await correct(id,{managerEmploymentId:first,orgBranch:'NORTH'},EARLY,{method:'excel'});
  const c=await correct(id,{managerEmploymentId:second,orgBranch:'SOUTH'},E1,{method:'excel'});
  expect((await employment(id)).orgBranch).toBe('SOUTH');
  expect((await liveLines(id)).map(l=>[l.validFrom,l.validTo,l.manager])).toEqual([[EARLY,E1,first],[E1,null,second]]);
  const review=await previewInformationCorrectionWithdrawal(ctx(),{employmentId:id,eventId:c.id});
  expect(review.rows.map(r=>[r.field,r.kept])).toEqual([['orgBranch',false],['managerEmploymentId',false]]);
  expect(review.restoredCorrections.map(r=>r.sequence)).toEqual([earlier.sequence]);
  await withdraw(id,c.id);
  expect((await employment(id)).orgBranch).toBe('NORTH');
  expect((await liveLines(id)).map(l=>[l.validFrom,l.validTo,l.manager])).toEqual([[EARLY,null,first]]);
 });
});

describe('closed payroll',()=>{
 it('is a notice, as for a deleted movement: the issued payslip and its preserved snapshot stay as they are',async()=>{
  const id=await hire('WD-PAY');
  const period=addDays(E1,40).slice(0,7);
  const [pp]=await owner.db.insert(schema.payPeriod).values({tenantId:b.tenantId,companyId:b.companyId,period,status:'open'}).returning({id:schema.payPeriod.id});
  const [batch]=await owner.db.insert(schema.payrollBatch).values({tenantId:b.tenantId,companyId:b.companyId,payPeriodId:pp.id,payPeriod:period,runSeq:1,runType:'regular',batchDate:period+'-28',status:'closed'}).returning({id:schema.payrollBatch.id});
  await owner.db.insert(schema.payslip).values({tenantId:b.tenantId,batchId:batch.id,employmentId:id,basicSalary:'4000.00',grossPay:'4000.00',totalDeductions:'500.00',netPay:'3500.00',employerCost:'4500.00',statutory:{}});
  const c=await correct(id,{departmentId:b.deptB},E1,{acknowledgeClosedPayroll:true});
  const snapshot=await owner.db.select().from(schema.informationPayslipSnapshot).where(eq(schema.informationPayslipSnapshot.employmentId,id));
  expect(snapshot).toHaveLength(1);
  const review=await previewInformationCorrectionWithdrawal(ctx(),{employmentId:id,eventId:c.id});
  expect(review.closedPayrollPeriods).toEqual([period]);
  await withdraw(id,c.id);
  expect((await versions(id)).map(v=>v.departmentId)).toEqual([b.deptA]);
  expect(await owner.db.select().from(schema.informationPayslipSnapshot).where(eq(schema.informationPayslipSnapshot.employmentId,id))).toEqual(snapshot);
  expect((await owner.db.select({net:schema.payslip.netPay,gross:schema.payslip.grossPay}).from(schema.payslip).where(eq(schema.payslip.employmentId,id)))[0]).toEqual({net:'3500.00',gross:'4000.00'});
  expect((await withdrawals(id))[0].payload).toMatchObject({closedPayrollPeriods:[period],snapshotCount:1});
 });
});

describe('access',()=>{
 it('needs the movement delete permission for the company, a reason, and stays inside the tenant',async()=>{
  const id=await hire('WD-ACCESS');
  const c=await correct(id,{departmentId:b.deptB},E1);
  await expect(withdrawInformationCorrection(ctx(),{employmentId:id,eventId:c.id,reason:'  '})).rejects.toThrow(/reason is required/);
  const other=await seedBase();
  const forged={...adminCtx(other),roles:['super_admin'],grants:[{role:'super_admin',companyId:null}]};
  await expect(withdrawInformationCorrection(forged,{employmentId:id,eventId:c.id,reason:'Fictional forbidden delete'})).rejects.toBeInstanceOf(WorkforceAccessError);
  await expect(previewInformationCorrectionWithdrawal(forged,{employmentId:id,eventId:c.id})).rejects.toBeInstanceOf(WorkforceAccessError);
  await owner.db.insert(schema.accessUserOverride).values({tenantId:b.tenantId,userId:b.adminUserId,capabilityId:'workforce.movement.delete',companyId:b.companyId,effect:'deny'});
  await expect(withdraw(id,c.id)).rejects.toBeInstanceOf(WorkforceAccessError);
  await expect(previewInformationCorrectionWithdrawal(ctx(),{employmentId:id,eventId:c.id})).rejects.toBeInstanceOf(WorkforceAccessError);
  expect(await withdrawals(id)).toEqual([]);
  expect((await versions(id)).map(v=>v.departmentId)).toEqual([b.deptA,b.deptB]);
 });
 it('refuses a correction of another employee',async()=>{
  const id=await hire('WD-A'),otherId=await hire('WD-B');
  const c=await correct(otherId,{departmentId:b.deptB},E1);
  await expect(withdraw(id,c.id)).rejects.toThrow(/unavailable/);
 });
});

describe('Edit',()=>{
 it('keeps one visible line with the earlier version under View, keeps the Effective Date, and Delete removes the whole chain',async()=>{
  const id=await hire('WD-EDIT');
  const m=await correct(id,{departmentId:b.deptB},E1);
  await expect(previewInformationCorrection(ctx(),{employmentId:id,changes:{departmentId:deptC},reason:'Fictional edit',effectiveOn:EARLY,editsEventId:m.id})).rejects.toThrow(/keeps the Effective Date/);
  const n=await correct(id,{departmentId:deptC},E1,{editsEventId:m.id});
  expect(n.payload).toMatchObject({editsSequence:m.sequence});
  const {recordChanges}=await movementHistoryWithTypes(ctx(),id,{includeRecordChanges:true});
  expect(recordChanges).toHaveLength(1);
  const [line]=recordChanges;
  expect(line).toMatchObject({effectiveDate:E1,canEdit:true,canReverse:true});
  expect(line.recordChange).toMatchObject({eventId:n.id,sequence:n.sequence,fields:['departmentId']});
  expect(line.recordChange.earlier?.map(v=>v.eventId)).toEqual([m.id]);
  // The edited version is no longer edited or deleted on its own.
  await expect(withdraw(id,m.id)).rejects.toThrow(/was edited/);
  const review=await previewInformationCorrectionWithdrawal(ctx(),{employmentId:id,eventId:n.id});
  expect(review.chain).toEqual([n.sequence,m.sequence]);
  await withdraw(id,n.id);
  expect((await versions(id)).map(v=>[v.validFrom,v.validTo,v.departmentId])).toEqual([[HIRED,null,b.deptA]]);
  expect((await withdrawals(id))[0].payload).toMatchObject({withdrawnSequences:[n.sequence,m.sequence],withdrawnEventIds:[n.id,m.id]});
 });
});

describe('concurrency',()=>{
 it('two deletes of the same correction: one wins, the other is refused',async()=>{
  const id=await hire('WD-RACE');
  const c=await correct(id,{departmentId:b.deptB},E1);
  const results=await Promise.allSettled([withdraw(id,c.id,'Fictional first delete'),withdraw(id,c.id,'Fictional second delete')]);
  expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);
  const [refused]=results.filter((r):r is PromiseRejectedResult=>r.status==='rejected');
  expect(String(refused.reason)).toMatch(/already been deleted/);
  expect(await withdrawals(id)).toHaveLength(1);
  expect((await versions(id)).map(v=>v.departmentId)).toEqual([b.deptA]);
 });
});
