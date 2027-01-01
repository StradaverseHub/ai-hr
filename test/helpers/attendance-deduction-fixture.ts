/** Board 9f9e4adb — the shared fictional setup of the Late In, Early Out and Absent payroll deduction tests.
 *
 * MAY 2026, a month that is over on every day a test can run: 21 working days from Friday the 1st to Friday the 29th, Mondays on
 * the 4th, 11th, 18th and 25th. The shift is 09:00 to 18:00 without a break, Monday to Friday, so a full day is 540 minutes and a
 * half day 270 (13:30). Late and early days are clocked through the real check-in and check-out; other days are plain records.
 * The fictional Pay Items are RM 0.50 a minute and RM 100.00 a day, so an amount can be checked by eye.
 *
 * A setting starts today or later (the service and the database both say so), so one that applied to a past month is written by
 * the owner connection with triggers off (`savedSetting`). The service itself is tested in
 * test/attendance-deduction-setting-9f9e4adb-db.test.ts. All names are invented. */
import {randomUUID} from 'node:crypto';
import {and,asc,eq} from 'drizzle-orm';
import type {SessionContext} from '../../db/client';
import * as s from '../../db/schema';
import {hireEmployee} from '../../core/org';
import {assignDefaultShift,createShift} from '../../core/roster';
import {setCompensation} from '../../core/comp';
import {createAttendanceRule} from '../../core/attendance-rule';
import {savePayFormula} from '../../core/pay-formula';
import {setStatutoryProfileMY} from '../../localization/my/statutory';
import {checkIn,checkOut} from '../../core/attendance';
import {createBatch,createPayComponent,generatePayslips} from '../../packs/payroll/service';
import type {AttendanceDeductionMethod} from '../../lib/attendance-deduction';
import type {RoundingMethod} from '../../lib/pay-item-rounding';
import {entitledCtx,owner,resetDb,seedBase,setModule,setSetting,type Base} from '../harness';

export const PERIOD='2026-05';
export const may=(day:number)=>`2026-05-${String(day).padStart(2,'0')}`;
export type Deductions={b:Base;ctx:SessionContext};

export async function deductionBase():Promise<Deductions>{
 await resetDb();const b=await seedBase();
 for(const code of ['attendance','payroll','typed_pay_components'])await setModule(b.tenantId,code,'active');
 await setSetting(b.tenantId,'payroll.individual_txn_pay_enabled',true);
 // A Formula ID is worked out in the company's one regular payroll cycle.
 await regularCycle(b.tenantId,b.companyId);
 return {b,ctx:await entitledCtx(b)};
}
export const regularCycle=(tenantId:string,companyId:string)=>owner.db.insert(s.payrollCycle).values({tenantId,companyId,name:'Fictional monthly',code:'MONTHLY',runType:'regular'});

/** A deduction Pay Item priced by a Formula ID on the quantity it is given, unless another rule is asked for. */
export async function deductionItem(f:Deductions,p:{code:string;name?:string;source?:string;rule?:s.PayRule|null;kind?:'deduction'|'allowance';roundingMethod?:RoundingMethod;appliedCompanyIds?:string[]}):Promise<string>{
 const name=p.name??`Fictional ${p.code}`;let rule=p.rule;
 if(rule===undefined){const formulaId=`${p.code}_F`;await savePayFormula(f.ctx,{formulaId,description:'Fictional deduction formula',method:'write',source:p.source??'Return {#Input} * 0.5'});rule={kind:'formula_builder',formulaId,dependencies:[]};}
 return (await createPayComponent(f.ctx,{code:p.code,name,label:name,kind:p.kind??'deduction',includedInEpf:false,includedInSocsoEis:false,includedInPcb:false,includedInHrdfBase:false,isNonPayable:false,prorates:false,
  roundingMethod:p.roundingMethod??'none',rule,...(p.appliedCompanyIds?{appliedCompanyIds:p.appliedCompanyIds}:{})})).id;
}
/** RM 0.50 for each minute. */
export const minutesItem=(f:Deductions,code='LATE')=>deductionItem(f,{code,name:'Fictional Late and Early Out'});
/** RM 100.00 for each day. */
export const daysItem=(f:Deductions,code='ABSD')=>deductionItem(f,{code,name:'Fictional Absent',rule:{kind:'per_day',rate:100}});

export type Grace={late?:number;early?:number;/** The minutes inside the grace count once it is passed. */include?:boolean};
export async function group(f:Deductions,name:string,grace:Grace={}):Promise<string>{
 return (await createAttendanceRule(f.ctx,{name,description:null,status:'active',lateGracePeriodMinutes:grace.late??0,lateAfterMinutes:0,lateDeductMinutes:0,includeGraceInLateness:grace.include??false,
  earlyGracePeriodMinutes:grace.early??0,earlyAfterMinutes:0,earlyDeductMinutes:0,includeGraceInEarlyOut:grace.include??false,applyToEarlyOt:false,applyDeductions:false,otRows:[]})).id;
}
export type SavedSetting={ruleId:string;from:string;savedOn?:string;minutes?:string|null;method?:AttendanceDeductionMethod;absent?:string|null};
/** One saved setting of a group, with any day it was saved on. */
export async function savedSetting(f:Deductions,p:SavedSetting):Promise<string>{
 const minutes=p.minutes??null,id=randomUUID();
 await owner.client.begin(async sql=>{
  await sql`set local session_replication_role = replica`;
  await sql`insert into attendance_deduction_revision(id,tenant_id,rule_id,ordinal,effective_from,saved_on,minutes_component_id,minutes_method,absent_component_id,created_by)
   select ${id}::uuid,${f.b.tenantId}::uuid,${p.ruleId}::uuid,coalesce(max(ordinal),0)+1,${p.from}::date,${p.savedOn??p.from}::date,${minutes}::uuid,${minutes?p.method??'late_in_early_out':null},${p.absent??null}::uuid,${f.b.adminUserId}::uuid
   from attendance_deduction_revision where rule_id=${p.ruleId}::uuid`;
 });
 return id;
}

let serial=0;
export type Worker={ruleId:string|null;name:string;companyId?:string;departmentId?:string;hiredOn?:string;terminatedOn?:string;payMode?:'hourly'|'daily';shift?:Partial<Parameters<typeof createShift>[1]>};
export type Hired={employmentId:string;personId:string;shiftId:string};
export async function worker(f:Deductions,p:Worker):Promise<Hired>{
 const hiredOn=p.hiredOn??'2026-01-01',n=++serial;
 const hired=await hireEmployee(f.ctx,{person:{fullName:p.name,primaryEmail:randomUUID()+'@fixture.invalid'},companyId:p.companyId??f.b.companyId,departmentId:p.departmentId??f.b.deptA,employmentType:'full_time',hiredOn});
 const shift=await createShift(f.ctx,{code:'DEDUCT_'+n,name:'Fictional shift '+n,startTime:'09:00',endTime:'18:00',breakMinutes:0,weeklyPattern:[1,2,3,4,5],ruleId:p.ruleId,...p.shift});
 await assignDefaultShift(f.ctx,{employmentId:hired.employmentId,shiftId:shift.id});
 await setCompensation(f.ctx,{employmentId:hired.employmentId,basicSalary:5000,monthlyAllowance:0,effectiveFrom:hiredOn,
  ...(p.payMode==='hourly'?{payMode:'hourly',rateAmount:25}:p.payMode==='daily'?{payMode:'daily',rateAmount:200}:{})});
 await setStatutoryProfileMY(f.ctx,{personId:hired.personId,icNumber:'90010101'+String(1000+n)});
 if(p.terminatedOn)await owner.db.update(s.employment).set({terminatedOn:p.terminatedOn}).where(eq(s.employment.id,hired.employmentId));
 return {employmentId:hired.employmentId,personId:hired.personId,shiftId:shift.id};
}
/** A real clocked day. `out` may be missing: a day that is still open. */
export async function clocked(f:Deductions,employmentId:string,date:string,inAt:string,out?:string){
 await checkIn(f.ctx,{employmentId,date,time:inAt});if(out)await checkOut(f.ctx,{employmentId,date,time:out});
}
/** Plain records of full days worked on every weekday from `from` to `to`, but not on the `except` dates. */
export async function present(f:Deductions,employmentId:string,p:{from?:string;to?:string;except?:readonly string[]}={}){
 const dates:string[]=[];
 for(let at=Date.parse((p.from??may(1))+'T00:00:00Z');at<=Date.parse((p.to??may(31))+'T00:00:00Z');at+=86_400_000){const date=new Date(at);
  if(![0,6].includes(date.getUTCDay())&&!p.except?.includes(date.toISOString().slice(0,10)))dates.push(date.toISOString().slice(0,10));}
 if(dates.length)await owner.db.insert(s.attendance).values(dates.map(attendanceDate=>({tenantId:f.b.tenantId,employmentId,attendanceDate,status:'present' as const,dayType:'workday' as const,workedMinutes:540,lateMinutes:0,earlyOutMinutes:0}))).onConflictDoNothing();
}
const leaveTypes=new Map<string,string>();
/** Approved leave as it is on file. */
export async function approvedLeave(f:Deductions,employmentId:string,p:{from:string;to?:string;type:'full_day'|'half_day_am'|'half_day_pm'|'hourly';days?:string;fromTime?:string;toTime?:string;hours?:string;paid?:boolean;
 /** Charged by the rule that a half-day shift costs a full day (c3d7050f). */halfShiftFull?:boolean}):Promise<string>{
 const code=p.paid===false?'UNPAID_F':'PAID_F',key=f.b.tenantId+code;
 if(!leaveTypes.has(key))leaveTypes.set(key,(await owner.db.insert(s.leaveType).values({tenantId:f.b.tenantId,code,name:`Fictional ${p.paid===false?'unpaid':'paid'} leave`,paid:p.paid!==false}).returning({id:s.leaveType.id}))[0].id);
 return (await owner.db.insert(s.leaveRequest).values({tenantId:f.b.tenantId,employmentId,leaveTypeId:leaveTypes.get(key)!,startDate:p.from,endDate:p.to??p.from,days:p.days??(p.type==='full_day'?'1':p.type==='hourly'?'0.25':'0.5'),
  durationType:p.type,status:'approved',...(p.fromTime?{fromTime:p.fromTime,toTime:p.toTime}:{}),...(p.hours?{hours:p.hours}:{}),...(p.halfShiftFull===undefined?{}:{halfShiftFullDeduction:p.halfShiftFull})}).returning({id:s.leaveRequest.id}))[0].id;
}

export const openRun=async(f:Deductions,p:{companyId?:string;period?:string}={})=>(await createBatch(f.ctx,{companyId:p.companyId??f.b.companyId,payPeriod:p.period??PERIOD})).batchId;
export async function processed(f:Deductions,p:{companyId?:string;period?:string}={}):Promise<string>{const batchId=await openRun(f,p);await generatePayslips(f.ctx,{batchId});return batchId;}
/** The payroll processed again for these employees, as Reprocess does it. */
export const again=(f:Deductions,batchId:string,employmentIds:string[])=>generatePayslips(f.ctx,{batchId,reprocessSubset:{employmentIds,reason:'Fictional second processing'}});
export async function slip(batchId:string,employmentId:string){
 const [row]=await owner.db.select().from(s.payslip).where(and(eq(s.payslip.batchId,batchId),eq(s.payslip.employmentId,employmentId)));if(!row)throw Error('Expected a payslip');return row;
}
export type LineFacts={kind:string;item:string;quantity:string;unit:string|null;amount:string;date:string;days:[string,number][]};
/** The attendance lines of an employee: what they say, and the counted minutes (or day) of every date behind them. */
export async function lines(employmentId:string,batchId?:string):Promise<LineFacts[]>{
 const rows=await owner.db.select({id:s.payrollIndividualTxn.id,ref:s.payrollIndividualTxn.sourceRef,item:s.payComponent.code,quantity:s.payrollIndividualTxn.quantity,unit:s.payrollIndividualTxn.unit,amount:s.payrollIndividualTxn.amount,date:s.payrollIndividualTxn.txnDate})
  .from(s.payrollIndividualTxn).leftJoin(s.payComponent,eq(s.payComponent.id,s.payrollIndividualTxn.componentId))
  .where(and(eq(s.payrollIndividualTxn.employmentId,employmentId),eq(s.payrollIndividualTxn.source,'attendance'),batchId?eq(s.payrollIndividualTxn.batchId,batchId):undefined))
  .orderBy(asc(s.payrollIndividualTxn.payPeriod),asc(s.payrollIndividualTxn.sourceRef),asc(s.payComponent.code));
 return Promise.all(rows.map(async row=>({kind:String(row.ref).replace('deduction:',''),item:row.item!,quantity:row.quantity!,unit:row.unit,amount:row.amount,date:row.date!,
  days:(await owner.db.select({date:s.payrollAttendanceDeductionDay.attendanceDate,counted:s.payrollAttendanceDeductionDay.counted}).from(s.payrollAttendanceDeductionDay).where(eq(s.payrollAttendanceDeductionDay.txnId,row.id))
   .orderBy(asc(s.payrollAttendanceDeductionDay.attendanceDate))).map((day):[string,number]=>[day.date,day.counted])})));
}
export const dayRow=async(employmentId:string,date:string,kind:'late_early'|'absent'='late_early')=>(await owner.db.select().from(s.payrollAttendanceDeductionDay)
 .where(and(eq(s.payrollAttendanceDeductionDay.employmentId,employmentId),eq(s.payrollAttendanceDeductionDay.attendanceDate,date),eq(s.payrollAttendanceDeductionDay.kind,kind))))[0];
/** Sen, so that two figures can be compared exactly. */
export const sen=(value:string|number)=>Math.round(Number(value)*100);
/** The group's Exception Setting, on from a past day. The screen can only schedule it for tomorrow. */
export const exempted=(f:Deductions,ruleId:string,from:string)=>owner.client.begin(async sql=>{
 await sql`set local session_replication_role = replica`;
 await sql`insert into attendance_exception_revision(tenant_id,rule_id,enabled,effective_from,created_by) values(${f.b.tenantId}::uuid,${ruleId}::uuid,true,${from}::date,'fixture')`;
});
/** Another fictional company with its own regular payroll cycle. */
export async function secondCompany(f:Deductions,legalName='Fictional Second Company'):Promise<{companyId:string;departmentId:string}>{
 const [company]=await owner.db.insert(s.company).values({tenantId:f.b.tenantId,legalName}).returning({id:s.company.id});
 const [department]=await owner.db.insert(s.department).values({tenantId:f.b.tenantId,companyId:company.id,name:'Fictional department'}).returning({id:s.department.id});
 await regularCycle(f.b.tenantId,company.id);return {companyId:company.id,departmentId:department.id};
}
