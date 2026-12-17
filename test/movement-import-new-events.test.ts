/**
 * Board 0fa3eb53 steps 2 and 3, against the real database: a "New events" (version 5) row takes its company from its
 * Employee ID (unknown or out-of-scope refused), Direct Superior is resolved from the superior's Employee ID at check,
 * the template reads only the companies HR picked (with no per-person superior list), and the check shows each
 * movement's Payroll effect from the writer's own deltas. Fictional tenant, companies and people.
 */
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {and,eq,isNull} from 'drizzle-orm';
import * as schema from '../db/schema';
import {hireEmployee} from '../core/org';
import {setCompensation} from '../core/comp';
import {createMovementEvent,movementCurrentState} from '../core/movement';
import {rehireEmployment} from '../core/rehire';
import {commitMovementImport,movementImportCatalog,movementImportTemplateData,previewMovementImport} from '../core/movement-import';
import {todayInKualaLumpur} from '../lib/hr-date';
import type {MovementImportPreview,MovementImportRecord} from '../lib/movement-import-contract';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';

let b:Base;
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{await resetDb();b=await seedBase();});
const ctx=()=>adminCtx(b);
const day=(offset:number)=>new Date(Date.parse(todayInKualaLumpur()+'T00:00:00Z')+offset*86400000).toISOString().slice(0,10);
async function hire(code:string,base=b){
 const e=await hireEmployee(adminCtx(base),{person:{fullName:'Fictional '+code,primaryEmail:randomUUID()+'@fixture.test'},companyId:base.companyId,departmentId:base.deptA,employmentType:'full_time',hiredOn:day(-100),employeeCode:code});
 return e.employmentId as string;
}
/** A version 5 record as lib/movement-import-rows.ts reads it: no Company ID, the company comes from the Employee ID. */
const fresh=(row:number,code:string,cells:MovementImportRecord['cells'],extra:Partial<MovementImportRecord>={}):MovementImportRecord=>({row,employeeCode:code,companyCode:'',companyFromEmployee:true,cells,errors:[],importVersion:2,source:{sheet:'Movements',row},sourceRows:[row],before:{},...extra});
const check=(records:MovementImportRecord[])=>previewMovementImport(ctx(),{csv:'',records,sourceHash:'fictional-new-events'});
const confirm=(records:MovementImportRecord[],p:MovementImportPreview)=>commitMovementImport(ctx(),{csv:'',records,sourceHash:'fictional-new-events',selection:p.selection,inputHash:p.inputHash,fingerprints:Object.fromEntries(p.employees.filter(e=>e.fingerprint).map(e=>[e.key??e.employeeCode,e.fingerprint!])),acknowledgeExcluded:true});
const rowOf=(p:MovementImportPreview,code:string)=>p.employees.find(e=>e.employeeCode===code)!.rows[0];

describe('New events rows: the company comes from the Employee ID (0fa3eb53 step 2)',()=>{
 it('derives the company, checks and imports; an unknown or another tenant’s Employee ID is refused by name',async()=>{
  const id=await hire('NE-0001');
  const foreign=await seedBase();await hire('NE-FOREIGN',foreign);
  const records=[fresh(2,'NE-0001',{kind:'transfer',effectiveDate:day(-1),departmentId:b.deptB,remarks:'Moved to another department'}),fresh(3,'NE-0404',{kind:'transfer',effectiveDate:day(-1),departmentId:b.deptB}),fresh(4,'NE-FOREIGN',{kind:'transfer',effectiveDate:day(-1),departmentId:b.deptB})];
  const p=await check(records);
  const found=p.employees.find(e=>e.employeeCode==='NE-0001')!;
  expect(found).toMatchObject({companyId:b.companyId,employmentId:id,key:`${b.companyId}|NE-0001`});expect(found.rows[0]).toMatchObject({status:'valid',errors:[]});
  for(const code of ['NE-0404','NE-FOREIGN']){expect(rowOf(p,code).status).toBe('invalid');expect(rowOf(p,code).errors).toContain('employee_company_unknown');}
  const result=await confirm(records,p);expect(result.imported).toBe(1);
  expect((await movementCurrentState(ctx(),id)).departmentId).toBe(b.deptB);
 });

 it('resolves Direct Superior from the superior’s Employee ID and refuses an unknown or out-of-scope one at check',async()=>{
  const id=await hire('NE-SUB');const superior=await hire('NE-SUPERIOR');
  const foreign=await seedBase();await hire('NE-ELSEWHERE',foreign);
  const line=(code:string)=>[fresh(2,'NE-SUB',{kind:'reportingLineChange',effectiveDate:day(-1),managerEmploymentId:code})];
  for(const code of ['NE-NOBODY','NE-ELSEWHERE']){
   const refused=await check(line(code));
   expect(refused.employees[0].rows[0].status).toBe('invalid');expect(refused.employees[0].rows[0].errors.join(' ')).toContain('unknown_reference:managerEmploymentId');
  }
  const accepted=await check(line('NE-SUPERIOR'));expect(accepted.employees[0].rows[0]).toMatchObject({status:'valid',errors:[]});
  expect((await confirm(line('NE-SUPERIOR'),accepted)).imported).toBe(1);
  expect((await movementCurrentState(ctx(),id)).managerEmploymentId).toBe(superior);
 });
});

describe('the template reads only the picked companies, with no per-person superior list (0fa3eb53 step 2)',()=>{
 it('returns the picked companies with the same lists as the per-company catalogue, and refuses one it may not import for',async()=>{
  await hire('NE-MANAGER');
  const [beta]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'Beta Fictional Sdn Bhd',country:'MY'}).returning({id:schema.company.id});
  await owner.db.insert(schema.labelCompanyAssignment).values({tenantId:b.tenantId,labelKind:'department',labelId:b.deptA,companyId:beta.id});
  const all=await movementImportTemplateData(ctx());
  expect(all.companies.map(c=>c.companyId).sort()).toEqual([b.companyId,beta.id].sort());
  const picked=await movementImportTemplateData(ctx(),{companyIds:[beta.id]});
  expect(picked.companies.map(c=>c.companyId)).toEqual([beta.id]);expect(picked.tooMany).toEqual([]);
  expect((await movementImportCatalog(ctx(),b.companyId)).fields.managerEmploymentId?.length).toBeGreaterThan(0);
  for(const company of all.companies){
   const single=await movementImportCatalog(ctx(),company.companyId);
   // The set-wise template read gives each company exactly what its own catalogue lists, superiors excepted.
   expect(company.catalog.fields.managerEmploymentId).toEqual([]);
   for(const field of ['departmentId','positionId','businessUnitId','locationId','gradeId'] as const)expect(company.catalog.fields[field],field).toEqual(single.fields[field]);
  }
  expect(all.companies.find(c=>c.companyId===beta.id)!.catalog.fields.departmentId!.map(o=>o.value)).toContain(b.deptA);
  const foreign=await seedBase();
  await expect(movementImportTemplateData(ctx(),{companyIds:[foreign.companyId]})).rejects.toThrow('company_not_available');
  await expect(movementImportTemplateData(ctx(),{companyIds:['not-a-company']})).rejects.toThrow('company_not_available');
 });
});

describe('Payroll effect in the check (0fa3eb53 step 3)',()=>{
 it('shows the Basic Salary and Payment Method a movement sets and from when, none for a non-pay change, and history-only for Record history',async()=>{
  const pay=await hire('NE-PAY');await setCompensation(ctx(),{employmentId:pay,effectiveFrom:day(-80),basicSalary:3000});
  const line=await hire('NE-LINE');await hire('NE-BOSS');
  await hire('NE-HIST');
  const records=[
   fresh(2,'NE-PAY',{kind:'salaryAdjustment',effectiveDate:day(-1),basicSalary:'3500',paymentMethod:'cheque',remarks:'Annual review'}),
   fresh(3,'NE-LINE',{kind:'reportingLineChange',effectiveDate:day(-1),managerEmploymentId:'NE-BOSS'}),
   fresh(4,'NE-HIST',{kind:'blacklist',effectiveDate:day(-30),employmentType:'full_time'},{requestedHistory:true,before:{employmentType:'part_time'}}),
  ];
  const p=await check(records);
  expect(rowOf(p,'NE-PAY')).toMatchObject({status:'valid',payrollEffect:{from:day(-1),basicSalary:'3500',paymentMethod:'cheque'}});
  expect(rowOf(p,'NE-LINE')).toMatchObject({status:'valid',payrollEffect:{from:day(-1)}});
  expect(rowOf(p,'NE-LINE').payrollEffect).not.toHaveProperty('basicSalary');expect(rowOf(p,'NE-LINE').payrollEffect).not.toHaveProperty('paymentMethod');
  expect(rowOf(p,'NE-HIST')).toMatchObject({status:'valid',payrollEffect:{historyOnly:true}});
  // The check wrote nothing; the confirmed import reaches Basic Salary from the shown date and keeps the shown effect.
  expect((await movementCurrentState(ctx(),pay)).basicSalary).toBe('3000.00');
  const result=await confirm(records,p);expect(result.imported).toBe(3);
  expect(result.employees.find(e=>e.employeeCode==='NE-PAY')!.rows[0]).toMatchObject({status:'imported',payrollEffect:{from:day(-1),basicSalary:'3500'}});
  const salaries=await owner.db.select({amount:schema.compensation.basicSalary}).from(schema.compensation).where(and(eq(schema.compensation.employmentId,pay),eq(schema.compensation.validFrom,day(-1)),isNull(schema.compensation.supersededAt)));
  expect(salaries).toEqual([{amount:'3500.00'}]);
 });

 it('dates a back-dated insert from its own Effective Date, before a later movement',async()=>{
  const id=await hire('NE-BACK');await setCompensation(ctx(),{employmentId:id,effectiveFrom:day(-80),basicSalary:3000});
  await createMovementEvent(ctx(),{employmentId:id,kind:'transfer',effectiveDate:day(-5),departmentId:b.deptB,remarks:'Later transfer'});
  const p=await check([fresh(2,'NE-BACK',{kind:'salaryAdjustment',effectiveDate:day(-10),basicSalary:'3200',remarks:'Back-dated raise'})]);
  expect(p.employees[0].rows[0]).toMatchObject({status:'valid',payrollEffect:{from:day(-10),basicSalary:'3200'}});
 });
});

describe('New events rows for a rehired employee who kept the Employee ID (0fa3eb53 with a1412a3d, migration 9690)',()=>{
 /** One person, two periods of one company sharing NE-KEEP: the first ended 30 days ago, the second started 5 days ago. */
 async function kept(){
  const old=await hire('NE-KEEP');
  await createMovementEvent(ctx(),{employmentId:old,kind:'termination',effectiveDate:day(-30),endDate:day(-30),terminationReasonCode:'resignation',resignationDate:day(-30)});
  const rehired=await rehireEmployment(ctx(),{fromEmploymentId:old,effectiveDate:day(-5),employeeIdMode:'keep',employeeCode:null,companyId:b.companyId,departmentId:b.deptB,positionId:b.positionId,employmentType:'full_time',basicSalary:4100,currency:'MYR',remarks:'Fictional returning employee'});
  return {old,current:rehired.employmentId as string};
 }
 const eventsOf=async(id:string)=>(await owner.db.select({id:schema.domainEvent.id}).from(schema.domainEvent).where(eq(schema.domainEvent.subjectEmploymentId,id))).length;

 it('derives the one company from the shared Employee ID and imports into the period the date falls in',async()=>{
  const k=await kept();
  const shared=await owner.db.select({id:schema.employment.id}).from(schema.employment).where(and(eq(schema.employment.tenantId,b.tenantId),eq(schema.employment.employeeCode,'NE-KEEP')));
  expect(shared).toHaveLength(2);
  const oldEvents=await eventsOf(k.old);
  const records=[fresh(2,'NE-KEEP',{kind:'transfer',effectiveDate:day(-1),departmentId:b.deptA,remarks:'Moved back after returning'})];
  const p=await check(records);
  // Two employments, one company: counting employments would call this code ambiguous and refuse the returning
  // employee; the company is the one company, and the date picks the current period.
  expect(p.employees).toHaveLength(1);
  expect(p.employees[0]).toMatchObject({companyId:b.companyId,employmentId:k.current,key:`${b.companyId}|NE-KEEP`});
  expect(p.employees[0].rows[0]).toMatchObject({status:'valid',errors:[]});
  expect((await confirm(records,p)).imported).toBe(1);
  expect((await movementCurrentState(ctx(),k.current)).departmentId).toBe(b.deptA);
  expect(await eventsOf(k.old)).toBe(oldEvents);
 });

 it('a row dated in the earlier period resolves to that period, never the current one',async()=>{
  const k=await kept();
  const p=await check([fresh(2,'NE-KEEP',{kind:'transfer',effectiveDate:day(-60),departmentId:b.deptB,remarks:'Earlier period'})]);
  expect(p.employees.map(e=>[e.companyId,e.employmentId])).toEqual([[b.companyId,k.old]]);
  expect(p.employees[0].rows[0].errors).not.toContain('employee_company_ambiguous');
 });

 it('a kept Employee ID with periods in two companies takes the company of the period its dates fall in; rows in both are refused',async()=>{
  const old=await hire('NE-MOVED');
  await createMovementEvent(ctx(),{employmentId:old,kind:'termination',effectiveDate:day(-30),endDate:day(-30),terminationReasonCode:'resignation',resignationDate:day(-30)});
  const [other]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'Fictional Other Sdn Bhd'}).returning({id:schema.company.id});
  const [joined,moved]=await owner.db.insert(schema.department).values([{tenantId:b.tenantId,companyId:other.id,name:'Fictional Operations'},{tenantId:b.tenantId,companyId:other.id,name:'Fictional Logistics'}]).returning({id:schema.department.id});
  const rehired=await rehireEmployment(ctx(),{fromEmploymentId:old,effectiveDate:day(-5),employeeIdMode:'keep',employeeCode:null,companyId:other.id,departmentId:joined.id,employmentType:'full_time',basicSalary:4100,currency:'MYR',remarks:'Fictional return to another company'});
  const current=rehired.employmentId as string;
  const later=fresh(2,'NE-MOVED',{kind:'transfer',effectiveDate:day(-1),departmentId:moved.id,remarks:'After returning'});
  const earlier=fresh(3,'NE-MOVED',{kind:'transfer',effectiveDate:day(-60),departmentId:b.deptB,remarks:'Earlier period'});
  // Counting companies would refuse this returning employee in both files; each date names one period, and so one company.
  const now=await check([later]);
  expect(now.employees.map(e=>[e.companyId,e.employmentId])).toEqual([[other.id,current]]);
  expect(now.employees[0].rows[0].errors).not.toContain('employee_company_ambiguous');
  const before=await check([earlier]);
  expect(before.employees.map(e=>[e.companyId,e.employmentId])).toEqual([[b.companyId,old]]);
  expect(before.employees[0].rows[0].errors).not.toContain('employee_company_ambiguous');
  // One file whose rows fall in both periods names two companies: refused, never guessed.
  const rows=(await check([later,earlier])).employees.flatMap(e=>e.rows);
  expect(rows).toHaveLength(2);
  for(const row of rows){expect(row.status).toBe('invalid');expect(row.errors).toContain('employee_company_ambiguous');}
 });
});
