/**
 * Board a1412a3d — payroll history for an Employee ID kept on Rehired: each imported month lands on the employment
 * period that covers it (core/payroll-history-import.ts, chooseEmployeeCodePeriodForRange), never on whichever row
 * was read first. Fictional tenant, company and person.
 */
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {asc,eq} from 'drizzle-orm';
import * as schema from '../db/schema';
import {hireEmployee} from '../core/org';
import {createMovementEvent} from '../core/movement';
import {rehireEmployment} from '../core/rehire';
import {seedPayrollCycleCatalog} from '../core/payroll-cycle';
import {commitPayrollHistoryImport,validatePayrollHistoryImport} from '../core/payroll-history-import';
import {PAYROLL_HISTORY_HEADERS} from '../lib/payroll-history-import-schema';
import {parseCsvRecords} from '../lib/csv';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';

let b:Base;
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{
 await resetDb();b=await seedBase();
 await owner.db.update(schema.company).set({companyLabel:'ACME'}).where(eq(schema.company.id,b.companyId));
 await seedPayrollCycleCatalog(adminCtx(b),b.companyId);
 await owner.db.insert(schema.payComponent).values([
  {tenantId:b.tenantId,code:'BASIC',name:'Basic salary',kind:'allowance',displayCategory:'basic'},
  {tenantId:b.tenantId,code:'ALLOWANCE',name:'Fixed allowance',kind:'allowance',displayCategory:'allowance'},
 ]);
});

const file=(...lines:string[])=>parseCsvRecords([PAYROLL_HISTORY_HEADERS.join(','),...lines].join('\n')).records;
const month=(code:string,period:string)=>[
 ['BASIC','5000.00'],['ALLOWANCE','300.00'],['EEEPF','583.00'],['EESOCSO','24.75'],['EEEIS','9.90'],['PCB','150.00'],['EREPF','689.00'],['ERSOCSO','86.65'],['EREIS','9.90'],
].map(([item,amount])=>[code,period,'ME',item,'ACME',amount].join(','));

describe('payroll history for a kept Employee ID',()=>{
 it('puts each month on the period that covers it; a month both periods touch is refused',async()=>{
  const ctx=adminCtx(b);
  const old=await hireEmployee(ctx,{person:{fullName:'Fictional PH 0067',primaryEmail:'ph-0067@hist.test'},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',employeeCode:'PH-0067',hiredOn:'2023-01-02'});
  await createMovementEvent(ctx,{employmentId:old.employmentId,kind:'termination',effectiveDate:'2024-06-28',endDate:'2024-06-28',terminationReasonCode:'resignation',resignationDate:'2024-06-28'});
  const current=await rehireEmployment(ctx,{fromEmploymentId:old.employmentId,effectiveDate:'2024-09-02',employeeIdMode:'keep',employeeCode:null,companyId:b.companyId,
   departmentId:b.deptA,positionId:b.positionId,employmentType:'full_time',basicSalary:5000,currency:'MYR',remarks:'Fictional returning employee'});
  expect(current.employeeCode).toBe('PH-0067');

  const records=file(...month('PH-0067','202403'),...month('PH-0067','202410'));
  const dry=await validatePayrollHistoryImport(ctx,{companyId:b.companyId,records});
  expect(dry.issues.filter(i=>i.type==='Invalid Employee No')).toEqual([]);
  expect(dry.months.map(m=>[m.period,m.ok])).toEqual([['2024-03',true],['2024-10',true]]);
  const result=await commitPayrollHistoryImport(ctx,{companyId:b.companyId,records});
  expect(result.importedMonths).toBe(2);
  const slips=await owner.db.select({period:schema.payrollBatch.payPeriod,employmentId:schema.payslip.employmentId}).from(schema.payslip)
   .innerJoin(schema.payrollBatch,eq(schema.payrollBatch.id,schema.payslip.batchId)).orderBy(asc(schema.payrollBatch.payPeriod));
  expect(slips).toEqual([{period:'2024-03',employmentId:old.employmentId},{period:'2024-10',employmentId:current.employmentId}]);
 });

 it('refuses a month that both periods overlap instead of choosing one',async()=>{
  const ctx=adminCtx(b);
  const old=await hireEmployee(ctx,{person:{fullName:'Fictional PH 0068',primaryEmail:'ph-0068@hist.test'},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',employeeCode:'PH-0068',hiredOn:'2023-01-02'});
  await createMovementEvent(ctx,{employmentId:old.employmentId,kind:'termination',effectiveDate:'2024-06-07',endDate:'2024-06-07',terminationReasonCode:'resignation',resignationDate:'2024-06-07'});
  await rehireEmployment(ctx,{fromEmploymentId:old.employmentId,effectiveDate:'2024-06-24',employeeIdMode:'keep',employeeCode:null,companyId:b.companyId,
   departmentId:b.deptA,positionId:b.positionId,employmentType:'full_time',basicSalary:5000,currency:'MYR',remarks:'Fictional returning employee'});
  const dry=await validatePayrollHistoryImport(ctx,{companyId:b.companyId,records:file(...month('PH-0068','202406'))});
  expect(dry.months.map(m=>m.ok)).toEqual([false]);
  expect(dry.issues.some(i=>i.type==='Invalid Employee No')).toBe(true);
  expect(await owner.db.select().from(schema.payslip)).toHaveLength(0);
 });
});
