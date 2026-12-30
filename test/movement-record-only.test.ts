/**
 * Board ba3d0460 — a movement event that changes nothing may be saved as a RECORD ONLY, explicitly. The movement owner
 * appends one employment.movement.recorded event with no changes and never calls the assignment, compensation,
 * reporting-line, payment-method or confirmation writers. Without the explicit flag the old refusal stands; Entity
 * Transfer and Contract Renewal never take it. A future record-only event passes the due sweep as a no-op; Roll Back,
 * Edit and a back-dated change around it treat it as touching no fields. Import no-change rows are record-only
 * candidates with a Check file warning. The first employment's first row is First Hired; a rehired period's reads
 * Rehired. Fictional tenant, company and people.
 */
import {randomUUID} from 'node:crypto';
import {asc,eq} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import * as s from '../db/schema';
import {hireEmployee} from '../core/org';
import {setCompensation} from '../core/comp';
import {createMovementEvent,editMovementEvent,movementCurrentState,movementDetail,movementHistory,movementPayrollEffect,reverseMovementEvent} from '../core/movement';
import {sweepDueMovements} from '../core/movement-apply';
import {commitMovementImport,previewMovementImport,MOVEMENT_RECORD_ONLY_WARNING} from '../core/movement-import';
import {rehireEmployment} from '../core/rehire';
import {toCsv} from '../lib/csv';
import {todayInKualaLumpur} from '../lib/hr-date';
import {movementFormChangesNothing,type MovementRecordOnlyCurrent} from '../lib/movement-record-only';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';

let b:Base;
beforeAll(migrateTestDb);beforeEach(async()=>{await resetDb();b=await seedBase();});afterAll(closeAll);
const day=(offset:number)=>new Date(Date.parse(todayInKualaLumpur()+'T00:00:00Z')+offset*86400000).toISOString().slice(0,10);
const ctx=()=>adminCtx(b);
async function hire(code=`RO-${randomUUID().slice(0,6)}`,hiredOn=day(-90)){
 const e=await hireEmployee(ctx(),{person:{fullName:'Fictional '+code,primaryEmail:randomUUID()+'@fixture.test'},employeeCode:code,companyId:b.companyId,departmentId:b.deptA,positionId:b.positionId,employmentType:'full_time',hiredOn});
 await setCompensation(ctx(),{employmentId:e.employmentId,basicSalary:3000,effectiveFrom:hiredOn});
 return e.employmentId as string;
}
/** Everything a movement writer owns. A record-only event must leave all of it exactly as it was. */
const owned=async(id:string)=>({
 employment:await owner.db.select().from(s.employment).where(eq(s.employment.id,id)),
 assignments:await owner.db.select().from(s.assignment).where(eq(s.assignment.employmentId,id)).orderBy(asc(s.assignment.id)),
 compensation:await owner.db.select().from(s.compensation).where(eq(s.compensation.employmentId,id)).orderBy(asc(s.compensation.id)),
 reportingLines:await owner.db.select().from(s.reportingLine).where(eq(s.reportingLine.subordinateEmploymentId,id)).orderBy(asc(s.reportingLine.id)),
 leave:await owner.db.select().from(s.leaveLedger).where(eq(s.leaveLedger.employmentId,id)).orderBy(asc(s.leaveLedger.id)),
});
const events=(id:string)=>owner.db.select().from(s.domainEvent).where(eq(s.domainEvent.subjectEmploymentId,id)).orderBy(asc(s.domainEvent.sequence));

describe('ba3d0460 — saving a no-change movement event as a record only',()=>{
 it('refuses a no-change event without the flag, and records it alone with the flag, writing nothing else',async()=>{
  const id=await hire(),before=await owned(id),ledger=await events(id);
  const input={employmentId:id,kind:'transfer',departmentId:b.deptA,effectiveDate:day(-10),remarks:'Fictional annual review'};
  await expect(createMovementEvent(ctx(),input)).rejects.toThrow(/would not change anything/);
  expect(await events(id)).toEqual(ledger);

  const result=await createMovementEvent(ctx(),{...input,recordOnly:true});
  expect(result).toMatchObject({recordOnly:true});
  expect(await owned(id)).toEqual(before);
  const appended=(await events(id)).slice(ledger.length);
  expect(appended.map(e=>e.eventType)).toEqual(['employment.movement.recorded']);
  expect(appended[0]!.payload).toMatchObject({type:'transfer',effectiveDate:day(-10),recordOnly:true,fields:[],changes:[],remarks:'Fictional annual review'});

  const row=(await movementHistory(ctx(),id)).find(r=>r.kind==='transfer');
  expect(row).toMatchObject({recordOnly:true,status:'applied',effectiveDate:day(-10),remarks:'Fictional annual review',canEdit:true,canReverse:true});
  const detail=await movementDetail(ctx(),id,row!.id);
  expect(detail?.row).toMatchObject({recordOnly:true});
 });

 it.each([
  ['increment',{basicSalary:3000}],
  ['orgAssignmentChange',{departmentId:'deptA'}],
  ['employmentTypeChange',{employmentType:'full_time'}],
 ] as const)('records a no-change %s only with the flag',async(kind,values)=>{
  const id=await hire(),before=await owned(id);
  const input={employmentId:id,kind,effectiveDate:day(-5),...('departmentId' in values?{departmentId:b.deptA}:values)};
  await expect(createMovementEvent(ctx(),input)).rejects.toThrow(/would not change anything/);
  await createMovementEvent(ctx(),{...input,recordOnly:true});
  expect(await owned(id)).toEqual(before);
  expect((await movementHistory(ctx(),id)).find(r=>r.kind===kind)).toMatchObject({recordOnly:true,status:'applied'});
 });

 it('honours the flag only when nothing differs: a real change is an ordinary movement',async()=>{
  const id=await hire();
  await createMovementEvent(ctx(),{employmentId:id,kind:'transfer',effectiveDate:day(-5),departmentId:b.deptB,recordOnly:true});
  expect((await movementCurrentState(ctx(),id)).departmentId).toBe(b.deptB);
  expect((await movementHistory(ctx(),id)).find(r=>r.kind==='transfer')?.recordOnly).toBeUndefined();
 });

 it('takes a changed Rate for a change, to the cent, exactly where the form does',async()=>{
  const id=await hire();
  await setCompensation(ctx(),{employmentId:id,basicSalary:3000,rateAmount:1500,effectiveFrom:day(-60)});
  const cur=await movementCurrentState(ctx(),id);
  expect(cur).toMatchObject({basicSalary:'3000.00',rateAmount:'1500.00'});
  const input={employmentId:id,kind:'transfer' as const,departmentId:b.deptA,effectiveDate:day(-5)};
  for(const [typed,nothing] of [['1500',true],['1,500.00',true],['1500.004',true],['',true],['1500.01',false],['160',false],['abc',false],['0',false]] as const){
   // As the save action reads the box: a blank one keeps the current rate. null = refused, which is no "nothing differs".
   const effect=movementPayrollEffect({...input,rateAmount:typed===''?undefined:Number(typed.replace(/,/g,''))},cur);
   expect(effect!==null&&effect.basicSalary===undefined,`the service, Rate "${typed}"`).toBe(nothing);
   const posted:Record<string,string>={departmentId:b.deptA,rateAmount:typed};
   expect(movementFormChangesNothing(name=>posted[name]??null,cur as MovementRecordOnlyCurrent,'transfer',input.effectiveDate),`the form, Rate "${typed}"`).toBe(nothing);
  }
  await expect(createMovementEvent(ctx(),{...input,rateAmount:1500})).rejects.toThrow(/would not change anything/);
  // Changing only the Rate is an ordinary movement: a new salary record with the same salary, and no record only.
  await createMovementEvent(ctx(),{...input,rateAmount:1600});
  expect(await movementCurrentState(ctx(),id)).toMatchObject({basicSalary:'3000.00',rateAmount:'1600.00',departmentId:b.deptA});
  expect((await movementHistory(ctx(),id)).find(r=>r.kind==='transfer')?.recordOnly).toBeUndefined();
 });

 it('never records Entity Transfer as a record only',async()=>{
  const id=await hire(),ledger=await events(id);
  await expect(createMovementEvent(ctx(),{employmentId:id,kind:'entityTransfer',effectiveDate:day(-5),companyId:b.companyId,departmentId:b.deptA,recordOnly:true})).rejects.toThrow();
  expect(await events(id)).toEqual(ledger);
 });

 it('refuses a record only outside the employment',async()=>{
  const id=await hire(undefined,day(-30));
  await expect(createMovementEvent(ctx(),{employmentId:id,kind:'transfer',effectiveDate:day(-40),departmentId:b.deptA,recordOnly:true})).rejects.toThrow();
  expect((await movementHistory(ctx(),id)).some(r=>r.kind==='transfer')).toBe(false);
 });

 it('schedules a future record only, and the due sweep marks it applied as a no-op',async()=>{
  const id=await hire(),before=await owned(id),effectiveDate=day(7);
  await createMovementEvent(ctx(),{employmentId:id,kind:'transfer',effectiveDate,departmentId:b.deptA,recordOnly:true,remarks:'Fictional planned review'});
  expect((await movementHistory(ctx(),id)).find(r=>r.kind==='transfer')).toMatchObject({status:'pending',recordOnly:true});
  const [scheduled]=(await events(id)).filter(e=>e.eventType==='employment.movement.scheduled');
  expect(scheduled!.payload).toMatchObject({recordOnly:true,fields:[],input:{}});
  expect(await sweepDueMovements(ctx(),{today:effectiveDate})).toMatchObject({applied:0,noop:1,failed:0});
  expect((await movementHistory(ctx(),id)).find(r=>r.kind==='transfer')).toMatchObject({status:'applied',recordOnly:true});
  expect(await owned(id)).toEqual(before);
  const [applied]=(await events(id)).filter(e=>e.eventType==='employment.movement.applied');
  expect(applied!.payload).toMatchObject({changes:[]});
 });

 it('lets a back-dated change pass a record only, and rolls the record only back without touching anything',async()=>{
  const id=await hire();
  await createMovementEvent(ctx(),{employmentId:id,kind:'transfer',effectiveDate:day(-10),departmentId:b.deptA,recordOnly:true,remarks:'Fictional review'});
  await createMovementEvent(ctx(),{employmentId:id,kind:'transfer',effectiveDate:day(-20),departmentId:b.deptB,remarks:'Fictional back-dated move'});
  expect((await movementCurrentState(ctx(),id)).departmentId).toBe(b.deptB);
  const record=(await movementHistory(ctx(),id)).find(r=>r.recordOnly)!;
  expect(record).toMatchObject({status:'applied',effectiveDate:day(-10)});
  expect(record.reversed).toBeFalsy();

  const before=await owned(id);
  await reverseMovementEvent(ctx(),{employmentId:id,movementId:record.id,reason:'Fictional review keyed twice'});
  expect((await movementHistory(ctx(),id)).find(r=>r.id===record.id)?.reversed).toBeTruthy();
  expect(await owned(id)).toEqual(before);
 });

 it('edits a record only as a record only, and refuses an edit that changes nothing at all',async()=>{
  const id=await hire(),before=await owned(id);
  await createMovementEvent(ctx(),{employmentId:id,kind:'transfer',effectiveDate:day(-10),departmentId:b.deptA,recordOnly:true,remarks:'Fictional review'});
  const original=(await movementHistory(ctx(),id)).find(r=>r.recordOnly)!;
  const edit={employmentId:id,movementId:original.id,kind:'transfer' as const,effectiveDate:day(-10),departmentId:b.deptA,recordOnly:true,reason:'Fictional remark fix'};
  await expect(editMovementEvent(ctx(),{...edit,remarks:'Fictional review'})).rejects.toThrow(/would not change anything/);
  await editMovementEvent(ctx(),{...edit,remarks:'Fictional review, corrected'});
  const rows=await movementHistory(ctx(),id);
  expect(rows.find(r=>r.id===original.id)?.reversed).toBeTruthy();
  expect(rows.find(r=>r.recordOnly&&!r.reversed)).toMatchObject({remarks:'Fictional review, corrected',effectiveDate:day(-10)});
  expect(await owned(id)).toEqual(before);
 });

 it('turns a record only into an ordinary movement when the edit now changes a value',async()=>{
  const id=await hire();
  await createMovementEvent(ctx(),{employmentId:id,kind:'transfer',effectiveDate:day(-10),departmentId:b.deptA,recordOnly:true});
  const original=(await movementHistory(ctx(),id)).find(r=>r.recordOnly)!;
  await editMovementEvent(ctx(),{employmentId:id,movementId:original.id,kind:'transfer',effectiveDate:day(-10),departmentId:b.deptB,reason:'Fictional real move'});
  expect((await movementCurrentState(ctx(),id)).departmentId).toBe(b.deptB);
  expect((await movementHistory(ctx(),id)).find(r=>r.kind==='transfer'&&!r.reversed)?.recordOnly).toBeUndefined();
 });
});

describe('ba3d0460 — Movement import rows that change nothing',()=>{
 it('checks the row as a record only with a warning, and the commit records it alone',async()=>{
  const id=await hire('RO-IMPORT'),before=await owned(id),c=ctx();
  const csv=toCsv([['employee_code','event_type','effective_date','department_id','remarks'],['RO-IMPORT','transfer',day(-3),b.deptA,'Fictional imported review']]);
  const preview=await previewMovementImport(c,{companyId:b.companyId,csv});
  expect(preview.valid).toBe(1);
  expect(preview.employees[0]!.rows[0]!.warnings).toContain(MOVEMENT_RECORD_ONLY_WARNING);
  expect(await owned(id)).toEqual(before);
  const result=await commitMovementImport(c,{companyId:b.companyId,csv,selection:preview.selection,inputHash:preview.inputHash,
   fingerprints:Object.fromEntries(preview.employees.map(row=>[row.employeeCode,row.fingerprint!])),acknowledgeExcluded:false});
  expect(result.imported).toBe(1);
  expect((await movementHistory(c,id)).find(r=>r.kind==='transfer')).toMatchObject({recordOnly:true,status:'applied',remarks:'Fictional imported review'});
  expect(await owned(id)).toEqual(before);
 });
});

describe('ba3d0460 — First Hired and Rehired',()=>{
 it('marks the hire row of a rehired period, never the first employment',async()=>{
  const first=await hire('RO-FIRST',day(-400));
  await createMovementEvent(ctx(),{employmentId:first,kind:'termination',effectiveDate:day(-30),endDate:day(-30),terminationReasonCode:'resignation',resignationDate:day(-30)});
  const rehired=await rehireEmployment(ctx(),{fromEmploymentId:first,effectiveDate:day(-5),employeeIdMode:'manual',employeeCode:'RO-RETURN',companyId:b.companyId,
   departmentId:b.deptB,positionId:b.positionId,employmentType:'full_time',basicSalary:5200,currency:'MYR',remarks:'Fictional returning employee'});
  const firstHire=(await movementHistory(ctx(),first)).find(r=>r.kind==='hired');
  expect(firstHire).toBeDefined();
  expect(firstHire!.rehiredPeriod).toBeUndefined();
  const period=await movementHistory(ctx(),rehired.employmentId);
  expect(period.find(r=>r.kind==='hired')).toMatchObject({rehiredPeriod:true});
  expect(period.some(r=>r.kind==='rehire')).toBe(true);
 });
});
