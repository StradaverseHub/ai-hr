/** Board cd72cebb — what happens to a day after its approved overtime plan went out of date: the shared steps of the journey
 * suites, all through the real services. All names are invented. */
import {randomUUID} from 'node:crypto';
import {and,eq} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../../db/client';
import * as schema from '../../db/schema';
import {decideAttendanceCorrection,requestAttendanceCorrection} from '../../core/attendance';
import {saveAttendanceWorkflow,setAttendanceWorkflowEnabled} from '../../core/attendance-workflow';
import {setCompensation} from '../../core/comp';
import {transferEmploymentCompanyTx} from '../../core/org';
import {assignDefaultShift,createShift} from '../../core/roster';
import {setStatutoryProfileMY} from '../../localization/my/statutory';
import {readOvertimeCalculationTx} from '../../packs/attendance/service';
import {createBatch,generatePayslips,resetProcessedBatch,transferOvertimePatternToPayroll} from '../../packs/payroll/service';
import {adminCtx,createAppUser,owner,type Base} from '../harness';
import {employeeCtx,groupAdmin,hireOn,type Approver} from './auto-preplanned-fixture';
import {dayFromToday} from './auto-preplanned-setting-fixture';

/** A 09:00 to 18:00 shift every day of the week, in the given Schedule Group. */
export async function weekShiftIn(b:Base,ruleId?:string){
 const code='JR_'+randomUUID().slice(0,6);
 return (await createShift(adminCtx(b),{code,name:`Fictional 09:00 to 18:00 ${code}`,startTime:'09:00',endTime:'18:00',breakMinutes:0,weeklyPattern:[1,2,3,4,5,6,7],...(ruleId?{ruleId}:{})})).id;
}
let icNumbers=1000;
/** Someone Payroll can pay: RM 5,000 a month. */
export async function payableWorker(b:Base,ctx:SessionContext,shiftId:string,name:string,departmentId?:string){
 const hired=await hireOn(b,null,{name,...(departmentId?{departmentId}:{})});
 await assignDefaultShift(adminCtx(b),{employmentId:hired.employmentId,shiftId});
 await setCompensation(ctx,{employmentId:hired.employmentId,basicSalary:5000,monthlyAllowance:0,effectiveFrom:'2024-01-01'});
 await setStatutoryProfileMY(ctx,{personId:hired.personId,icNumber:`90010101${++icNumbers}`});
 return hired;
}
/** Payroll processes a whole company, so everyone else in it (the approvers) needs a salary too. */
export async function payEveryoneElse(b:Base,ctx:SessionContext){
 const rows=await owner.client<{id:string}[]>`select e.id from employment e where e.tenant_id=${b.tenantId}::uuid and not exists(select 1 from compensation c where c.employment_id=e.id) order by e.id`;
 for(const {id} of rows)await setCompensation(ctx,{employmentId:id,basicSalary:3000,monthlyAllowance:0,effectiveFrom:'2024-01-01'});
}
/** A second company of the customer, with one department and its own one-level participant workflow for overtime. */
export async function secondCompany(b:Base,name='Fictional Next Employer Sdn Bhd'){
 const [company]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:name}).returning();
 const department=async(title:string)=>(await owner.db.insert(schema.department).values({tenantId:b.tenantId,companyId:company.id,name:title}).returning())[0].id;
 const departmentId=await department('Fictional Next Department'),reviewers=await department('Fictional Next Reviewers');
 const reviewer=await hireOn(b,null,{name:'Fictional Next Approver',companyId:company.id,departmentId:reviewers}),userId=await createAppUser(b.tenantId,reviewer.personId,'hr_admin');
 await saveAttendanceWorkflow(adminCtx(b),{companyId:company.id,routingVersion:3,code:'NEXT',name:'Fictional next review',applicationType:'self_overtime',
  priority:1,criteria:{departmentIds:[departmentId]},active:true,stages:[{name:'Review',mode:'sequential',source:{kind:'specific_employee',employmentIds:[reviewer.employmentId]},hrAlternative:false}]});
 await setAttendanceWorkflowEnabled(adminCtx(b),company.id,'self_overtime',true);
 return {companyId:company.id,departmentId,approver:{ctx:{...groupAdmin(b),userId,personId:reviewer.personId},expectedParticipantSlot:'0:0'} satisfies Approver};
}
/** Moves an employee to another company from a date, through the one transfer writer. The date may have passed. */
export const moveTo=(ctx:SessionContext,employmentId:string,to:{companyId:string;departmentId:string},effectiveDate:string)=>
 withTenant(ctx,tx=>transferEmploymentCompanyTx(tx,ctx,{employmentId,newCompanyId:to.companyId,effectiveDate,
  placement:{departmentId:to.departmentId,positionId:null,businessUnitId:null,locationId:null,managerEmploymentId:null},movement:{type:'entityTransfer',groupId:randomUUID()}}));

export const approveBy=({ctx,...slot}:Approver,correctionId:string)=>decideAttendanceCorrection(ctx,{correctionId,decision:'approved',expectedStageIndex:0,...slot});
export const rejectBy=({ctx,...slot}:Approver,correctionId:string)=>decideAttendanceCorrection(ctx,{correctionId,decision:'rejected',rejectReason:'Not needed',expectedStageIndex:0,...slot});
/** The employee's own overtime request, 18:00 to 20:00. */
export async function requestOvertime(b:Base,who:{employmentId:string;personId:string},date:string){
 return (await requestAttendanceCorrection(await employeeCtx(b,who.personId),{employmentId:who.employmentId,date,requestedOtMinutes:120,plannedStartTime:'18:00',plannedEndTime:'20:00',reason:'My own request'})).correctionId;
}
/** What Attendance recorded for the day: refused holds the payroll run, recorded does not. */
export async function markOf(employmentId:string,date:string):Promise<string|null>{
 const [row]=await owner.db.select({trace:schema.attendance.calcTrace}).from(schema.attendance).where(and(eq(schema.attendance.employmentId,employmentId),eq(schema.attendance.attendanceDate,date)));
 return (row?.trace as {overtimePattern?:{status?:string}}|null)?.overtimePattern?.status??null;
}
/** Processes one run for the date's month and returns the employee's overtime pay. A counted day is first put on the run, as Payroll does;
 *  a run already processed goes back to a draft for it. */
export async function overtimePaid(ctx:SessionContext,p:{companyId:string;employmentId:string;date:string;batchId?:string}){
 const batchId=p.batchId??(await createBatch(ctx,{companyId:p.companyId,payPeriod:p.date.slice(0,7)})).batchId,day={employmentId:p.employmentId,date:p.date};
 const [run]=await owner.db.select({status:schema.payrollBatch.status}).from(schema.payrollBatch).where(eq(schema.payrollBatch.id,batchId));
 if(run.status==='processed')await resetProcessedBatch(ctx,{batchId,reason:'Fictional journey'});
 const read=await withTenant(ctx,tx=>readOvertimeCalculationTx(tx,ctx,day));
 if(read?.calculation?.transferable&&Number(read.calculation.payableNumerator)>0)
  await transferOvertimePatternToPayroll(ctx,{...day,expectedCalculationId:read.calculation.id,expectedSourceRevision:read.source.revision,batchId,reason:'Fictional journey'});
 await generatePayslips(ctx,{batchId});
 const [slip]=await owner.db.select().from(schema.payslip).where(and(eq(schema.payslip.batchId,batchId),eq(schema.payslip.employmentId,p.employmentId)));
 return slip?.overtimePay??null;
}
export {dayFromToday};
