/** Board 94b2edd0 — which closed pay month a day belongs to (core/payroll-closed-runs.ts closedBatchesCoveringAttendanceDates).
 *
 * 1. A customer can close overtime and attendance on different days of the month. The caller says which of the two it asks
 *    about; asked for overtime, the answer is the window Payroll pays overtime by (resolveEmploymentOvertimeWindowTx), for a
 *    company cut-off and for an employee whose payroll policy has its own. Without a choice it stays the attendance cut-off.
 * 2. Only the payslips of the employees asked about are read, and no statement is sent per employee: one person of a
 *    company costs one person's payslips, however many others the same runs paid. The number of statements is compared from
 *    two people on, because the second one's own payroll policy is read once, for one such employee or for many. Counted, not timed. All names are invented. */
import {eq} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {client,withTenant,type SessionContext} from '../db/client';
import * as s from '../db/schema';
import {closedBatchesCoveringAttendanceDates,createPolicy,resolveEmploymentOvertimeWindowTx} from '../packs/payroll/service';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {isIdentityStatement,observeStatements,type Captured} from './helpers/statement-observer';

const PERIODS=['2026-02','2026-03','2026-04'],PEOPLE=12;
/** The driver's own type lookup, once per new connection of the pool. */
const DRIVER_SET_UP=/^\s*select b\.oid, b\.typarray\s+from pg_catalog\.pg_type\b/i;
let b:Base,ctx:SessionContext,people:string[],batches:Map<string,string>;
beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();await setModule(b.tenantId,'payroll','active');ctx=adminCtx(b);
 const persons=await owner.db.insert(s.person).values(Array.from({length:PEOPLE},(_,i)=>({tenantId:b.tenantId,fullName:'Fictional paid person '+i,primaryEmail:`paid-${i}@fixture.invalid`}))).returning({id:s.person.id});
 people=(await owner.db.insert(s.employment).values(persons.map((row,i)=>({tenantId:b.tenantId,personId:row.id,companyId:b.companyId,employeeCode:'PAID-'+i,hiredOn:'2025-01-01'}))).returning({id:s.employment.id})).map(row=>row.id);
 batches=new Map();
 for(const period of PERIODS){
  const [at]=await owner.db.insert(s.payPeriod).values({tenantId:b.tenantId,companyId:b.companyId,period,status:'closed'}).returning({id:s.payPeriod.id});
  const [batch]=await owner.db.insert(s.payrollBatch).values({tenantId:b.tenantId,companyId:b.companyId,payPeriodId:at.id,payPeriod:period,batchDate:period+'-25',status:'closed',closedAt:new Date()}).returning({id:s.payrollBatch.id});
  await owner.db.insert(s.payslip).values(people.map(employmentId=>({tenantId:b.tenantId,batchId:batch.id,employmentId,basicSalary:'5000.00',grossPay:'5000.00',netPay:'5000.00',totalDeductions:'0.00',employerCost:'5000.00',statutory:{fixture:'fictional closed run'}})));
  batches.set(batch.id,period);
 }
 // Attendance closes on the 15th, overtime on the 20th; one employee's payroll policy closes overtime on the 10th.
 const cutOff={attendanceCutOffDay:16,overtimeCutOffDay:21};
 await owner.db.insert(s.companyPayrollConfig).values({tenantId:b.tenantId,companyId:b.companyId,...cutOff}).onConflictDoUpdate({target:s.companyPayrollConfig.companyId,set:cutOff});
 const policy=await createPolicy(ctx,{companyId:b.companyId,name:'Fictional own cut-off',policyType:'monthly',config:{cutOff:{mode:'custom',anchorDay:26,perType:{overtime:11,attendance:6}}}});
 await owner.db.update(s.employment).set({payrollPolicyId:policy.id}).where(eq(s.employment.id,people[1]));
},300_000);
afterAll(closeAll);

/** Employment → date → the closed pay months it falls in. */
async function monthsOf(entries:{employmentId:string;date:string}[],cutOff?:'attendance'|'overtime'){
 const found=await withTenant(ctx,tx=>closedBatchesCoveringAttendanceDates(tx,{companyId:b.companyId,entries,...(cutOff?{cutOff}:{})}));
 return entries.map(entry=>[people.indexOf(entry.employmentId),entry.date,found.filter(batch=>batch.entries.some(row=>row.employmentId===entry.employmentId&&row.date===entry.date)).map(batch=>batch.payPeriod)]);
}

describe('94b2edd0: the closed month of a day, by the attendance or the overtime cut-off',()=>{
 it('follows the cut-off the caller asks for; without a choice, attendance',async()=>{
  const entries=['2026-02-18','2026-03-10','2026-03-18','2026-03-20','2026-03-21'].map(date=>({employmentId:people[0],date}));
  const byAttendance=[[0,'2026-02-18',['2026-03']],[0,'2026-03-10',['2026-03']],[0,'2026-03-18',['2026-04']],[0,'2026-03-20',['2026-04']],[0,'2026-03-21',['2026-04']]];
  expect(await monthsOf(entries)).toEqual(byAttendance);
  expect(await monthsOf(entries,'attendance')).toEqual(byAttendance);
  expect(await monthsOf(entries,'overtime')).toEqual([[0,'2026-02-18',['2026-02']],[0,'2026-03-10',['2026-03']],[0,'2026-03-18',['2026-03']],[0,'2026-03-20',['2026-03']],[0,'2026-03-21',['2026-04']]]);
 });
 it('an employee\'s own payroll policy decides before the company, for each of the two',async()=>{
  const entries=['2026-03-05','2026-03-08','2026-03-10','2026-03-11'].map(date=>({employmentId:people[1],date}));
  expect(await monthsOf(entries)).toEqual([[1,'2026-03-05',['2026-03']],[1,'2026-03-08',['2026-04']],[1,'2026-03-10',['2026-04']],[1,'2026-03-11',['2026-04']]]);
  expect(await monthsOf(entries,'overtime')).toEqual([[1,'2026-03-05',['2026-03']],[1,'2026-03-08',['2026-03']],[1,'2026-03-10',['2026-03']],[1,'2026-03-11',['2026-04']]]);
 });
 it('asked for overtime, every closed month holds exactly the days Payroll pays overtime for in it',async()=>{
  const dates=Array.from({length:120},(_,i)=>new Date(Date.parse('2026-01-01T00:00:00Z')+i*86_400_000).toISOString().slice(0,10));
  const entries=[people[0],people[1]].flatMap(employmentId=>dates.map(date=>({employmentId,date})));
  const found=await withTenant(ctx,tx=>closedBatchesCoveringAttendanceDates(tx,{companyId:b.companyId,entries,cutOff:'overtime'}));
  expect(found.map(batch=>batches.get(batch.batchId))).toEqual(PERIODS);
  for(const batch of found)for(const employmentId of [people[0],people[1]]){
   const paid=await withTenant(ctx,tx=>resolveEmploymentOvertimeWindowTx(tx,{companyId:b.companyId,employmentId,payPeriod:batch.payPeriod}));
   const days=batch.entries.filter(row=>row.employmentId===employmentId).map(row=>row.date).sort();
   expect(days.length).toBeGreaterThanOrEqual(28);
   expect([days[0],days.at(-1)]).toEqual([paid.start,paid.end]);
  }
 });
});

describe('94b2edd0: only the employees asked about are read',()=>{
 /** The payslip rows the application received, by replaying the statement as it was sent. */
 async function payslipRows(statements:readonly Captured[]){
  let rows=0,reads=0;
  await client.begin(async tx=>{
   for(const statement of statements){
    if(isIdentityStatement(statement.sql))await tx.unsafe(statement.sql,statement.params as never[]);
    else if(/from "payroll_history_native_payslip"/.test(statement.sql)){reads++;rows+=(await tx.unsafe(statement.sql,statement.params as never[])).length;}
   }
  });
  return {reads,rows};
 }
 async function ask(count:number){
  const entries=people.slice(0,count).map(employmentId=>({employmentId,date:'2026-03-10'}));
  const run=await observeStatements(()=>withTenant(ctx,tx=>closedBatchesCoveringAttendanceDates(tx,{companyId:b.companyId,entries,cutOff:'overtime'})));
  expect(run.result.flatMap(batch=>batch.employmentIds).sort()).toEqual(people.slice(0,count).sort());
  return {statements:run.statements.filter(statement=>!DRIVER_SET_UP.test(statement.sql)).length,...await payslipRows(run.statements)};
 }
 it('one employee costs that employee\'s payslips; twelve cost twelve, in as many statements as two',async()=>{
  expect(await owner.db.$count(s.payslip,eq(s.payslip.tenantId,b.tenantId))).toBe(PEOPLE*PERIODS.length);
  await ask(1); // the driver's one-time type lookups
  const one=await ask(1),two=await ask(2),all=await ask(PEOPLE);
  // The day lies in the calendar reach of two closed runs, March and April.
  expect(one).toMatchObject({reads:1,rows:2});
  expect(two).toMatchObject({reads:1,rows:4});
  expect(all).toMatchObject({reads:1,rows:2*PEOPLE});
  expect(all.statements).toBe(two.statements);
 });
});
