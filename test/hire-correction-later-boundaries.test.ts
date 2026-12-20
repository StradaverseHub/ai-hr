/**
 * Board 7266d016 — Correct Hire Details must not change the Company (or a placement field) a LATER record set for
 * itself. Owner decision at plan review, 4 Dec 2026 (narrows board 4604dccc r4): a deliberately set later value stops
 * the hire correction; only an inherited value carries it.
 *
 * The reproduction is the lifted-and-reapplied correction boundary: a dated correction sets a later Company, then an
 * earlier-dated movement is recorded, which lifts that boundary and puts it back
 * (employment.information.boundary.reapplied). Before this fix the put-back version wore an information-correction
 * origin and the hire correction walked through it, overwriting the later Company and today's Company.
 * Fictional tenant, companies and people only.
 */
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {and,asc,eq,isNull} from 'drizzle-orm';
import * as schema from '../db/schema';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {hireEmployee} from '../core/org';
import {createMovementEvent} from '../core/movement';
import {previewInformationCorrection,correctInformation} from '../core/information-correction';
import {correctHireDetails,hireCorrectionView} from '../core/hire-correction';
import {INFORMATION_BOUNDARY_REAPPLIED_EVENT} from '../core/movement-history';
import type {InformationChanges} from '../lib/information-correction';

let b:Base;let beta:string;let gamma:string;let deptC:string;let p2:string;
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{
 await resetDb();b=await seedBase();
 await owner.db.update(schema.company).set({companyLabel:'ALPHA',country:'MY'}).where(eq(schema.company.id,b.companyId));
 [beta,gamma]=await Promise.all(['Beta','Gamma'].map(async name=>(await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:name+' Fictional Later Sdn Bhd',companyLabel:name.toUpperCase(),country:'MY'}).returning({id:schema.company.id}))[0].id));
 deptC=(await owner.db.insert(schema.department).values({tenantId:b.tenantId,companyId:b.companyId,name:'Fictional Logistics'}).returning({id:schema.department.id}))[0].id;
 p2=(await owner.db.insert(schema.position).values({tenantId:b.tenantId,companyId:b.companyId,title:'Fictional Senior Executive'}).returning({id:schema.position.id}))[0].id;
 for(const [labelKind,labelId] of [['department',b.deptA],['department',b.deptB],['department',deptC],['position',b.positionId],['position',p2]] as const)
  await owner.db.insert(schema.labelCompanyAssignment).values([beta,gamma].map(companyId=>({tenantId:b.tenantId,labelKind,labelId,companyId})));
});

const HIRED='2025-07-01',EARLIER_MOVE='2025-10-01',LATER='2026-03-01';
const REASON='Fictional correction of the original hire';
const ctx=()=>adminCtx(b);
async function hire(code:string,hiredOn=HIRED){
 const e=await hireEmployee(ctx(),{person:{fullName:'Fictional '+code,primaryEmail:`${randomUUID().slice(0,8)}@fixture.test`},employeeCode:code,companyId:b.companyId,departmentId:b.deptA,positionId:b.positionId,employmentType:'full_time',hiredOn});
 return e.employmentId as string;
}
async function correct(id:string,changes:InformationChanges,effectiveOn:string){
 const review=await previewInformationCorrection(ctx(),{employmentId:id,changes,reason:'Fictional dated correction',effectiveOn});
 await correctInformation(ctx(),{employmentId:id,changes,reason:'Fictional dated correction',fingerprint:review.fingerprint,method:'manual',effectiveOn});
}
const versions=async(id:string)=>(await owner.db.select({id:schema.assignment.id,validFrom:schema.assignment.validFrom,companyId:schema.assignment.companyId,departmentId:schema.assignment.departmentId,employmentType:schema.assignment.employmentType}).from(schema.assignment).where(and(eq(schema.assignment.employmentId,id),isNull(schema.assignment.supersededAt))).orderBy(asc(schema.assignment.validFrom)));
const companyOf=async(id:string)=>(await owner.db.select({companyId:schema.employment.companyId}).from(schema.employment).where(eq(schema.employment.id,id)))[0].companyId;
const reappliedOf=async(id:string)=>(await owner.db.select({payload:schema.domainEvent.payload}).from(schema.domainEvent).where(and(eq(schema.domainEvent.subjectEmploymentId,id),eq(schema.domainEvent.eventType,INFORMATION_BOUNDARY_REAPPLIED_EVENT)))).map(r=>r.payload);
const correctHireCompany=(id:string,companyId:string)=>correctHireDetails(ctx(),{employmentId:id,changes:{},hireInformation:{companyId},reason:REASON});

/** Hire (Alpha) → a dated correction sets Beta from 1 Mar 2026 → a Transfer dated 1 Oct 2025 is recorded afterwards,
 * which lifts the 1 Mar boundary and puts it back. */
async function laterCompanyReapplied(code:string){
 const id=await hire(code);
 await correct(id,{companyId:beta},LATER);
 await createMovementEvent(ctx(),{employmentId:id,kind:'transfer',effectiveDate:EARLIER_MOVE,departmentId:b.deptB,remarks:'Fictional earlier-dated transfer'});
 expect((await versions(id)).map(v=>[v.validFrom,v.companyId,v.departmentId])).toEqual([[HIRED,b.companyId,b.deptA],[EARLIER_MOVE,b.companyId,b.deptB],[LATER,beta,b.deptB]]);
 expect(await reappliedOf(id)).toEqual([expect.objectContaining({movementDate:EARLIER_MOVE,boundaries:[expect.objectContaining({date:LATER,fields:['companyId']})]})]);
 expect(await companyOf(id)).toBe(beta);
 return id;
}

describe('7266d016 — a later Company put back after an earlier-dated movement',()=>{
 it('Correct Hire Details changes the hire and the record that inherited it, never the later Company or today\'s Company',async()=>{
  const id=await laterCompanyReapplied('LB-REPRO');
  await correctHireCompany(id,gamma);
  // The Transfer only inherited Alpha, so it takes the correction; the 1 Mar record set Beta itself and keeps it.
  expect((await versions(id)).map(v=>[v.validFrom,v.companyId,v.departmentId])).toEqual([[HIRED,gamma,b.deptA],[EARLIER_MOVE,gamma,b.deptB],[LATER,beta,b.deptB]]);
  expect(await companyOf(id)).toBe(beta);
 });
 it('Department: a put-back department boundary stops the hire correction; the movement that inherited it takes it',async()=>{
  const id=await hire('LB-DEPT');
  await correct(id,{departmentId:deptC},LATER);
  await createMovementEvent(ctx(),{employmentId:id,kind:'promotion',effectiveDate:EARLIER_MOVE,positionId:p2,remarks:'Fictional earlier-dated promotion'});
  expect(await reappliedOf(id)).toEqual([expect.objectContaining({boundaries:[expect.objectContaining({date:LATER,fields:['departmentId']})]})]);
  const view=(await hireCorrectionView(ctx(),id)).fields.find(f=>f.field==='departmentId')!;
  expect(view.carriesInto.map(r=>r.effectiveDate)).toEqual([EARLIER_MOVE]);
  expect(view.stoppedBy?.effectiveDate).toBe(LATER);
  expect(view.reachesCurrent).toBe(false);
  await correctHireDetails(ctx(),{employmentId:id,changes:{departmentId:b.deptB},reason:REASON});
  expect((await versions(id)).map(v=>[v.validFrom,v.departmentId])).toEqual([[HIRED,b.deptB],[EARLIER_MOVE,b.deptB],[LATER,deptC]]);
 });
 it('already overwritten: a further hire correction leaves the damaged record alone, and one dated correction restores it',async()=>{
  const id=await laterCompanyReapplied('LB-DAMAGED');
  // The state the defect left: every record and today's Company were moved to Gamma by an earlier hire correction.
  // (Written directly: the fixed service can no longer produce it. The 1 Mar record keeps its put-back origin.)
  for(const v of await versions(id))await owner.db.update(schema.assignment).set({companyId:gamma}).where(eq(schema.assignment.id,v.id));
  await owner.db.update(schema.employment).set({companyId:gamma}).where(eq(schema.employment.id,id));
  await correctHireCompany(id,b.companyId);
  expect((await versions(id)).map(v=>[v.validFrom,v.companyId])).toEqual([[HIRED,b.companyId],[EARLIER_MOVE,b.companyId],[LATER,gamma]]);
  expect(await companyOf(id)).toBe(gamma);
  // One re-correction of the later record puts the intended Company back, and today's Company follows it.
  await correct(id,{companyId:beta},LATER);
  expect((await versions(id)).map(v=>[v.validFrom,v.companyId])).toEqual([[HIRED,b.companyId],[EARLIER_MOVE,b.companyId],[LATER,beta]]);
  expect(await companyOf(id)).toBe(beta);
  // A later hire correction does not overwrite it again.
  await correctHireCompany(id,gamma);
  expect((await versions(id)).map(v=>[v.validFrom,v.companyId])).toEqual([[HIRED,gamma],[EARLIER_MOVE,gamma],[LATER,beta]]);
  expect(await companyOf(id)).toBe(beta);
 });
});

describe('7266d016 — a standalone dated correction: set stops, inherited carries',()=>{
 it('a correction that set the later Company keeps it (board 4604dccc r4 walked through it)',async()=>{
  const id=await hire('LB-SET-CO');
  await correct(id,{companyId:beta},LATER);
  await correctHireCompany(id,gamma);
  expect((await versions(id)).map(v=>[v.validFrom,v.companyId])).toEqual([[HIRED,gamma],[LATER,beta]]);
  expect(await companyOf(id)).toBe(beta);
 });
 it('a correction that set only Employment Type still takes the hire Company and Department',async()=>{
  const id=await hire('LB-INHERIT');
  await correct(id,{employmentType:'part_time'},LATER);
  await correctHireCompany(id,gamma);
  expect((await versions(id)).map(v=>[v.validFrom,v.companyId,v.employmentType])).toEqual([[HIRED,gamma,'full_time'],[LATER,gamma,'part_time']]);
  expect(await companyOf(id)).toBe(gamma);
  await correctHireDetails(ctx(),{employmentId:id,changes:{departmentId:deptC},reason:REASON});
  expect((await versions(id)).map(v=>[v.validFrom,v.departmentId])).toEqual([[HIRED,deptC],[LATER,deptC]]);
 });
 it('a prior Correct Hire Details is superseded: the second correction reaches every record the first one did',async()=>{
  const id=await hire('LB-TWICE');
  await createMovementEvent(ctx(),{employmentId:id,kind:'promotion',effectiveDate:EARLIER_MOVE,positionId:p2,remarks:'Fictional promotion'});
  await correctHireCompany(id,beta);
  expect((await versions(id)).map(v=>[v.validFrom,v.companyId])).toEqual([[HIRED,beta],[EARLIER_MOVE,beta]]);
  await correctHireCompany(id,gamma);
  expect((await versions(id)).map(v=>[v.validFrom,v.companyId])).toEqual([[HIRED,gamma],[EARLIER_MOVE,gamma]]);
  expect(await companyOf(id)).toBe(gamma);
 });
});

describe('7266d016 — an Entity Transfer dated on the first day of the dated history (the reported shape)',()=>{
 it('the hire correction changes the hire\'s own zero-length record; the transfer keeps its destination and today\'s Company is unchanged',async()=>{
  const START='2026-03-01',EARLIER_JOIN='2025-07-01';
  const id=await hire('LB-ANCHOR',START);
  // Company X→Y from the first day of the history.
  await correct(id,{companyId:beta},START);
  // The record's joining dates were later moved back without moving the start of the dated history (an older
  // correction did this); written directly, as the current writer aligns the history instead.
  await owner.db.update(schema.employment).set({hiredOn:EARLIER_JOIN,joinDate:EARLIER_JOIN}).where(eq(schema.employment.id,id));
  await createMovementEvent(ctx(),{employmentId:id,kind:'entityTransfer',effectiveDate:START,companyId:b.companyId,remarks:'Fictional entity transfer back'});
  const zeroLength=(v:{validFrom:string;validTo:string|null})=>v.validTo===v.validFrom;
  const shape=async()=>(await owner.db.select({validFrom:schema.assignment.validFrom,validTo:schema.assignment.validTo,companyId:schema.assignment.companyId,departmentId:schema.assignment.departmentId}).from(schema.assignment).where(and(eq(schema.assignment.employmentId,id),isNull(schema.assignment.supersededAt))).orderBy(asc(schema.assignment.validFrom),asc(schema.assignment.validTo)));
  // The transfer closed the hire's own record to zero length on its first day.
  expect((await shape()).map(v=>[v.validFrom,v.validTo,v.companyId])).toEqual([[START,START,beta],[START,null,b.companyId]]);
  expect(await companyOf(id)).toBe(b.companyId);
  // The form shows the hire's Company (Y), not the transfer's destination.
  const view=await hireCorrectionView(ctx(),id);
  expect(view.companyId).toBe(beta);
  // Before the fix the transfer's version was taken as the hire, so this rewrote the transfer's destination and today's Company.
  await correctHireCompany(id,gamma);
  const after=await shape();
  expect(after.map(v=>[v.validFrom,v.validTo,v.companyId])).toEqual([[START,START,gamma],[START,null,b.companyId]]);
  expect(zeroLength(after[0])).toBe(true);
  expect(await companyOf(id)).toBe(b.companyId);
  // An assignment field the transfer only inherited still carries into it.
  await correctHireDetails(ctx(),{employmentId:id,changes:{departmentId:deptC},reason:REASON});
  expect((await shape()).map(v=>[v.validTo,v.companyId,v.departmentId])).toEqual([[START,gamma,deptC],[null,b.companyId,deptC]]);
 });
});

describe('7266d016 — an Entity Transfer corrected on its own date keeps its Company',()=>{
 it('the hire correction stops at the Entity Transfer, before and after the transfer\'s own correction',async()=>{
  const id=await hire('LB-ENTITY');
  await createMovementEvent(ctx(),{employmentId:id,kind:'entityTransfer',effectiveDate:LATER,companyId:beta,remarks:'Fictional entity transfer'});
  await correct(id,{departmentId:deptC},LATER);
  await correctHireCompany(id,gamma);
  expect((await versions(id)).map(v=>[v.validFrom,v.companyId,v.departmentId])).toEqual([[HIRED,gamma,b.deptA],[LATER,beta,deptC]]);
  expect(await companyOf(id)).toBe(beta);
 });
});
