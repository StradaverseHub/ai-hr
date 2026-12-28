/** Board 9f9e4adb — the deductions of a large run (ADR 0181 read budgets; docs/SCALE-AND-RELEASE-RULES.md).
 *
 * One company of 1,000 employees with a month of attendance and approved leave each. The writer of the lines is measured on all of
 * them and on 10 of them, inside a transaction that is taken back:
 *  - reading the days of 1,000 employees costs the statements of 10, within BUDGET: nothing is read per employee or per day;
 *  - a run of 1,000 where 10 have something to deduct costs what a run of those 10 costs;
 *  - each line is priced through the Pay Item's own owner, as every calculated line of the ledger is, within PER_LINE statements;
 *  - processing again when nothing changed writes nothing, for as many employees as one pass of the processing job takes.
 * Measurements are printed as `DEDUCTION_BUDGET {json}`. Everything is invented. */
import {randomUUID} from 'node:crypto';
import {eq} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {withTenant,type Tx} from '../db/client';
import * as s from '../db/schema';
import {payrollProcessGroupMax} from '../core/payroll-processing-job';
import {attendanceDeductionDaysTx} from '../packs/attendance/service';
import {writeAttendanceDeductionLinesTx,type AttendanceDeductionRunEmployee} from '../packs/payroll/attendance-deduction';
import {closeAll,migrateTestDb,owner} from './harness';
import {PERIOD,daysItem,deductionBase,group,may,minutesItem,openRun,savedSetting,worker,type Deductions} from './helpers/attendance-deduction-fixture';
import {observeStatements} from './helpers/statement-observer';

/** Statements, the transaction's own identity statement not counted: reading the days, a run without a line, and a run with lines
 * besides their pricing. PER_LINE is the mean of a Formula ID line and a line at a rate for each day, both in the owners that price a
 * keyed transaction. Only go down. */
const BUDGET={days:39,none:43,lines:62},PER_LINE=24,EMPLOYEES=1000,LATE_DAYS=[4,11,18,25];
let f:Deductions,late:string,batch:{id:string;companyId:string;payPeriod:string};
const employees:string[]=[],punctual:string[]=[];
class TakenBack extends Error{}
const chunk=<T,>(rows:T[],size=500)=>Array.from({length:Math.ceil(rows.length/size)},(_,index)=>rows.slice(index*size,(index+1)*size));

/** `count` employees like the template: the same shift, salary and month. The late ones are late on four Mondays and absent on the 6th. */
async function people(template:{employmentId:string;shiftId:string},count:number,label:string,isLate:boolean){
 const rows=Array.from({length:count},(_,index)=>({index,person:randomUUID(),employment:randomUUID()})),{tenantId,companyId,deptA}=f.b;
 for(const part of chunk(rows)){
  await owner.db.insert(s.person).values(part.map(row=>({id:row.person,tenantId,fullName:`Fictional ${label} ${String(row.index).padStart(4,'0')}`,primaryEmail:`${label}-${row.index}@fixture.invalid`})));
  await owner.db.insert(s.employment).values(part.map(row=>({id:row.employment,tenantId,personId:row.person,companyId,employeeCode:`${label}-${String(row.index).padStart(4,'0')}`,hiredOn:'2026-01-01',shiftType:'fixed' as const,defaultShiftId:template.shiftId})));
  await owner.db.insert(s.assignment).values(part.map(row=>({tenantId,employmentId:row.employment,companyId,departmentId:deptA,employmentType:'full_time' as const,validFrom:'2026-01-01'})));
  await owner.db.insert(s.compensation).values(part.map(row=>({tenantId,employmentId:row.employment,basicSalary:'5000.00',validFrom:'2026-01-01'})));
 }
 const absences=isLate?[6]:[],lateDays=isLate?LATE_DAYS:[];
 await owner.client.unsafe(`insert into attendance(tenant_id,employment_id,attendance_date,status,day_type,worked_minutes,late_minutes,early_out_minutes,calc_trace)
  select e.tenant_id,e.id,d::date,'present','workday',540,case when extract(day from d)=any($2::int[]) then 15 else 0 end,0,t.calc_trace
  from employment e cross join generate_series(date '2026-05-01',date '2026-05-31',interval '1 day') d cross join (select calc_trace from attendance where employment_id=$1::uuid and attendance_date=date '2026-05-04') t
  where e.employee_code like $3 and extract(isodow from d)<6 and not extract(day from d)=any($4::int[])`,[template.employmentId,lateDays,label+'-%',absences]);
 return rows.map(row=>row.employment).sort();
}
beforeAll(async()=>{
 await migrateTestDb();f=await deductionBase();late=await minutesItem(f);
 const ruleId=await group(f,'Fictional group');await savedSetting(f,{ruleId,from:may(1),minutes:late,absent:await daysItem(f)});
 const template=await worker(f,{ruleId,name:'Fictional template'});const {checkIn,checkOut}=await import('../core/attendance');
 await checkIn(f.ctx,{employmentId:template.employmentId,date:may(4),time:'09:15'});await checkOut(f.ctx,{employmentId:template.employmentId,date:may(4),time:'18:00'});
 employees.push(...await people(template,EMPLOYEES,'LATE',true));punctual.push(...await people(template,EMPLOYEES,'FINE',false));
 // Approved leave of everybody, on a day that is not late.
 const [type]=await owner.db.insert(s.leaveType).values({tenantId:f.b.tenantId,code:'BUDGET',name:'Fictional leave',paid:true}).returning({id:s.leaveType.id});
 for(const part of chunk([...employees,...punctual]))await owner.db.insert(s.leaveRequest).values(part.map(employmentId=>({tenantId:f.b.tenantId,employmentId,leaveTypeId:type.id,startDate:may(20),endDate:may(20),days:'0.5',durationType:'half_day_am' as const,status:'approved' as const})));
 await owner.client.unsafe('analyze attendance, employment, leave_request, assignment, compensation, person');
 batch={id:await openRun(f),companyId:f.b.companyId,payPeriod:PERIOD};
},600_000);
afterAll(closeAll);

const back=(work:(tx:Tx)=>Promise<unknown>)=>withTenant(f.ctx,async tx=>{await work(tx);throw new TakenBack();}).catch(error=>{if(!(error instanceof TakenBack))throw error;});
const cost=async(work:(tx:Tx)=>Promise<unknown>)=>{const seen=await observeStatements(()=>back(work));return {statements:seen.statements.length-seen.transactions,ms:Math.round(seen.ms),captured:seen.statements};};
const span=[{from:may(1),to:may(31)}],run=(ids:readonly string[])=>({batch,employees:ids.map((employmentId):AttendanceDeductionRunEmployee=>({employmentId,hiredOn:'2026-01-01',terminatedOn:null,currentCompanyId:batch.companyId,payMode:'monthly'})),
 windows:new Map(ids.map(id=>[id,{start:may(1),end:may(31)}]))});
const print=(value:Record<string,unknown>)=>console.log('DEDUCTION_BUDGET '+JSON.stringify(value));

describe('9f9e4adb · a large run',()=>{
 it('the days of 1,000 late employees cost the statements of 10',async()=>{
  let counted:unknown[]=[];const read=(ids:readonly string[])=>cost(async tx=>{const totals=await attendanceDeductionDaysTx(tx,f.ctx,{people:ids.map(employmentId=>({employmentId,spans:span,absent:true}))});counted=totals.map(total=>total.days.map(day=>[day.date,day.counted]));});
  const few=await read(employees.slice(0,10));expect(counted).toHaveLength(20);const all=await read(employees);
  print({case:'days',few:few.statements,all:all.statements,fewMs:few.ms,allMs:all.ms});
  expect(counted).toHaveLength(2*EMPLOYEES);expect(new Set(counted.map(days=>JSON.stringify(days)))).toEqual(new Set([JSON.stringify(LATE_DAYS.map(day=>[may(day),15])),JSON.stringify([[may(6),1]])]));
  expect(all.statements).toBe(few.statements);expect(all.statements).toBeLessThanOrEqual(BUDGET.days);
 },240_000);

 it('the cost of the writer follows the lines it writes, not the employees of the run',async()=>{
  const ten=employees.slice(0,10),alone=await cost(tx=>writeAttendanceDeductionLinesTx(tx,f.ctx,run(ten))),among=await cost(tx=>writeAttendanceDeductionLinesTx(tx,f.ctx,run([...ten,...punctual]))),none=await cost(tx=>writeAttendanceDeductionLinesTx(tx,f.ctx,run(punctual)));
  const half=await cost(tx=>writeAttendanceDeductionLinesTx(tx,f.ctx,run(ten.slice(0,5)))),line=(alone.statements-half.statements)/10;
  print({case:'writer',alone:alone.statements,among1010:among.statements,none1000:none.statements,perLine:line,aloneMs:alone.ms,amongMs:among.ms,noneMs:none.ms});
  expect(among.statements).toBe(alone.statements);expect(line).toBeLessThanOrEqual(PER_LINE);expect(none.statements).toBeLessThanOrEqual(BUDGET.none);expect(alone.statements-20*line).toBeLessThanOrEqual(BUDGET.lines);
 },240_000);

 it('the employees of the largest processing pass are written in one pass, and again without a change',async()=>{
  const pass=employees.slice(0,payrollProcessGroupMax());expect(pass.length).toBeGreaterThanOrEqual(200);
  await withTenant(f.ctx,tx=>writeAttendanceDeductionLinesTx(tx,f.ctx,run(pass)));
  const stored=()=>owner.db.select({id:s.payrollIndividualTxn.id,amount:s.payrollIndividualTxn.amount,quantity:s.payrollIndividualTxn.quantity,updatedAt:s.payrollIndividualTxn.updatedAt}).from(s.payrollIndividualTxn).where(eq(s.payrollIndividualTxn.source,'attendance')).orderBy(s.payrollIndividualTxn.id);
  const first=await stored();expect(first).toHaveLength(2*pass.length);expect(new Set(first.map(row=>row.quantity+' = '+row.amount))).toEqual(new Set(['60.00 = 30.00','1.00 = 100.00']));
  expect(await owner.db.$count(s.payrollAttendanceDeductionDay)).toBe(5*pass.length);
  const repeated=await cost(tx=>writeAttendanceDeductionLinesTx(tx,f.ctx,run(pass)));print({case:'again',statements:repeated.statements,ms:repeated.ms});
  expect(repeated.captured.filter(one=>/^(insert|update|delete)/i.test(one.sql.trim())&&/payroll_/.test(one.sql))).toEqual([]);expect(await stored()).toEqual(first);
 },400_000);
});
