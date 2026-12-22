/**
 * Board cd72cebb (review, item 1) — when overtime days hold a payroll run, processing and closing name the employees and
 * dates, for every cause of the hold, with a limit and "and N more". What holds a run is unchanged: the same days, inside
 * each employee's own overtime cut-off, with the same refusal code. Real PostgreSQL; all names are invented.
 */
import {randomUUID} from 'node:crypto';
import {eq} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {setCompensation} from '../core/comp';
import {hireEmployee} from '../core/org';
import {assignPolicy,closeBatch,createBatch,createPolicy,generatePayslips,readPayrollOvertimeCoverageTx} from '../packs/payroll/service';
import {OVERTIME_HELD_SHOWN,overtimeHeldMessage,overtimeHeldNames,overtimeHeldOf} from '../lib/overtime-held';
import {closeAll,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';

let b:Base,ctx:SessionContext;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async()=>{await resetDb();b=await seedBase();ctx=await entitledCtx(b);await setModule(b.tenantId,'attendance','active');await setModule(b.tenantId,'payroll','active');});

const PERIOD='2026-05';
async function paid(name:string,code:string){
 const {employmentId}=await hireEmployee(ctx,{person:{fullName:name,primaryEmail:`${randomUUID()}@fixture.invalid`},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:'2025-01-01'});
 await owner.db.update(schema.employment).set({employeeCode:code}).where(eq(schema.employment.id,employmentId));
 await setCompensation(ctx,{employmentId,basicSalary:4000,monthlyAllowance:0,effectiveFrom:'2025-01-01'});
 return employmentId;
}
/** The mark the Attendance owner leaves on a day whose overtime it could not settle, whatever the cause. */
async function hold(employmentId:string,dates:string[]){
 await owner.db.insert(schema.attendance).values(dates.map(attendanceDate=>({tenantId:b.tenantId,employmentId,attendanceDate,status:'present' as const,
  calcTrace:{overtimePattern:{status:'refused',reason:'sourceUnavailable'}} as never})));
}
const refusal=async(run:Promise<unknown>)=>{
 const error=await run.then(()=>null,(e:unknown)=>e);
 if(!(error instanceof Error))throw new Error('expected a refusal');
 return error;
};

describe('a held payroll run says who and when',()=>{
 it('processing names each employee and date, and a day outside the employee\'s own cut-off holds nothing',async()=>{
  const [first,second,other]=[await paid('Fictional Held One','HELD01'),await paid('Fictional Held Two','HELD02'),await paid('Fictional Own Cut-off','HELD03')];
  await hold(first,[`${PERIOD}-12`,`${PERIOD}-04`]);
  await hold(second,[`${PERIOD}-12`]);
  // This employee's policy cuts overtime off on the 20th, so 25 May belongs to the next run.
  const policy=await createPolicy(ctx,{companyId:b.companyId,name:'Fictional early cut-off',policyType:'monthly',config:{cutOff:{mode:'custom',anchorDay:20}}});
  await assignPolicy(ctx,{employmentId:other,policyId:policy.id});
  await hold(other,[`${PERIOD}-25`]);
  const batch=await createBatch(ctx,{companyId:b.companyId,payPeriod:PERIOD});
  const error=await refusal(generatePayslips(ctx,{batchId:batch.batchId}));
  expect(error).toMatchObject({name:'OvertimePayrollError',code:'unavailable'});
  expect(overtimeHeldOf(error)).toEqual({more:0,days:[
   {employeeName:'Fictional Held One',employeeCode:'HELD01',date:`${PERIOD}-04`},
   {employeeName:'Fictional Held One',employeeCode:'HELD01',date:`${PERIOD}-12`},
   {employeeName:'Fictional Held Two',employeeCode:'HELD02',date:`${PERIOD}-12`}]});
  expect(error.message).toContain('the overtime of 3 days yet: Fictional Held One (HELD01) 04-May-2026, Fictional Held One (HELD01) 12-May-2026, Fictional Held Two (HELD02) 12-May-2026.');
  expect((await owner.db.select().from(schema.payslip).where(eq(schema.payslip.batchId,batch.batchId)))).toHaveLength(0);
 });

 it('closing names them too, with a limit and "and N more", and leaves the run open',async()=>{
  const employmentId=await paid('Fictional Late Hold','HELD09');
  const batch=await createBatch(ctx,{companyId:b.companyId,payPeriod:PERIOD});
  await generatePayslips(ctx,{batchId:batch.batchId});
  const dates=Array.from({length:OVERTIME_HELD_SHOWN+3},(_,i)=>`${PERIOD}-${String(i+1).padStart(2,'0')}`);
  await hold(employmentId,dates);
  const error=await refusal(closeBatch(ctx,{batchId:batch.batchId}));
  expect(error).toMatchObject({name:'OvertimePayrollError',code:'unavailable'});
  expect(overtimeHeldOf(error)).toMatchObject({more:3});
  expect(overtimeHeldOf(error)!.days.map(d=>d.date)).toEqual(dates.slice(0,OVERTIME_HELD_SHOWN));
  expect(error.message).toContain('Fictional Late Hold (HELD09) 10-May-2026 and 3 more.');
  expect(error.message).not.toContain('11-May-2026');
  expect((await owner.db.select({status:schema.payrollBatch.status}).from(schema.payrollBatch).where(eq(schema.payrollBatch.id,batch.batchId)))[0].status).toBe('processed');
 });

 it('reading coverage without refusing still returns every held day, and names nobody to a reader without payroll authority',async()=>{
  const employmentId=await paid('Fictional Reader Case','HELD20');
  await hold(employmentId,[`${PERIOD}-06`]);
  const p={companyId:b.companyId,from:`${PERIOD}-01`,to:`${PERIOD}-31`,employmentIds:[employmentId],payPeriod:PERIOD};
  expect((await withTenant(ctx,tx=>readPayrollOvertimeCoverageTx(tx,ctx,{...p,refuseUnresolved:'collect'}))).held).toEqual([{employmentId,date:`${PERIOD}-06`}]);
  const [user]=await owner.db.insert(schema.appUser).values({tenantId:b.tenantId,workosUserId:randomUUID()}).returning({id:schema.appUser.id});
  await owner.db.insert(schema.roleAssignment).values({tenantId:b.tenantId,appUserId:user.id,companyId:b.companyId,role:'employee'});
  const outsider:SessionContext={tenantId:b.tenantId,userId:user.id,grants:[{role:'employee',companyId:b.companyId}],entitlements:ctx.entitlements};
  const error=await refusal(withTenant(outsider,tx=>readPayrollOvertimeCoverageTx(tx,outsider,{...p,refuseUnresolved:true})));
  expect(error).toMatchObject({code:'permission'});
  expect(error.message).not.toContain('Fictional');
 });
});

describe('the sentence',()=>{
 it('counts one day, falls back to the code alone, and still reads when nobody can be named',()=>{
  expect(overtimeHeldMessage({days:[{employeeName:'HELD30',employeeCode:'HELD30',date:'2026-05-01'}],more:0})).toContain('the overtime of 1 day yet: HELD30 01-May-2026. Decide');
  expect(overtimeHeldNames({days:[{employeeName:'Fictional Codeless',employeeCode:null,date:'2026-05-01'}],more:4})).toBe('Fictional Codeless 01-May-2026');
  expect(overtimeHeldMessage({days:[],more:2})).toContain('the overtime of 2 days yet. Decide');
 });
});
