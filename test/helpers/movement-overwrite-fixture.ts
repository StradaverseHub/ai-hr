/**
 * Board af21d85f — shared fixture of the "Overwrite All Existing Movement Records" tests: two companies of one country,
 * an employee hired into the later one by an earlier import, payroll closed there for January to November 2026, and the
 * file helpers. Fictional companies, people and amounts; the file is the one-row template (version 6).
 */
import {randomUUID} from 'node:crypto';
import {and,asc,eq,isNull} from 'drizzle-orm';
import type {SessionContext} from '../../db/client';
import * as s from '../../db/schema';
import {createCompany,createDepartment,createPosition} from '../../core/admin';
import {hireEmployee} from '../../core/org';
import {setCompensation} from '../../core/comp';
import {movementHistory} from '../../core/movement';
import {confirmMovementUpload,previewMovementUpload} from '../../core/movement-import-history';
import type {MovementImportPreview} from '../../lib/movement-import-contract';
import {owner,type Base} from '../harness';
import {csv,day,line,resolve} from './movement-historical-fixture';

export {day,line,resolve};
/** January to November 2026, the closed months of the reported example. */
export const CLOSED_2026=Array.from({length:11},(_,index)=>`2026-${String(index+1).padStart(2,'0')}`);
export const keysOf=(preview:MovementImportPreview)=>preview.employees.filter(e=>e.fingerprint).map(e=>e.key!);
export const employeeOf=(preview:MovementImportPreview,code:string)=>preview.employees.find(e=>e.employeeCode===code)!;
export const errorsOf=(preview:MovementImportPreview,code:string)=>employeeOf(preview,code).rows.map(row=>[row.eventType,row.status,row.errors]);
export const upload=(ctx:SessionContext,rows:string[][],replaceHistory=true)=>previewMovementUpload(ctx,{name:'overwrite.csv',content:csv(rows),resolve,...(replaceHistory?{replaceHistory:true}:{})});
export const confirm=(ctx:SessionContext,checked:{attemptId:string;previewHash:string;preview:MovementImportPreview},extra:{confirmReplace?:string;acknowledgeClosedPayroll?:boolean;employees?:string[]}={})=>
 confirmMovementUpload(ctx,{attemptId:checked.attemptId,previewHash:checked.previewHash,employees:keysOf(checked.preview),acknowledgeExcluded:true,confirmReplace:'REPLACE',acknowledgeClosedPayroll:true,resolve,...extra});

export const eventsOf=(id:string,type?:string)=>owner.db.select().from(s.domainEvent).where(and(eq(s.domainEvent.subjectEmploymentId,id),...(type?[eq(s.domainEvent.eventType,type)]:[]))).orderBy(asc(s.domainEvent.sequence));
/** The live records as [type, date, company], oldest first. */
export const recordsOf=async(ctx:SessionContext,id:string)=>(await movementHistory(ctx,id)).filter(row=>!row.reversed).sort((x,y)=>x.effectiveDate.localeCompare(y.effectiveDate)).map(row=>[row.kind,row.effectiveDate,row.company]);
export const payslipsOf=(id:string)=>owner.db.select().from(s.payslip).where(eq(s.payslip.employmentId,id)).orderBy(asc(s.payslip.id));
/** Every salary record in force on some day of a closed month, exactly as stored. */
export const closedSalaryRowsOf=async(id:string)=>(await owner.db.select().from(s.compensation).where(and(eq(s.compensation.employmentId,id),isNull(s.compensation.supersededAt))).orderBy(asc(s.compensation.validFrom),asc(s.compensation.id))).filter(row=>row.validFrom<'2026-12-01'&&(!row.validTo||row.validTo>row.validFrom));
export const employmentOf=async(id:string)=>(await owner.db.select().from(s.employment).where(eq(s.employment.id,id)))[0];

export type Overwrite={b:Base;ctx:SessionContext;foods:string;foodsDepartment:string;
 hire:(code:string,p?:{hiredOn?:string;salary?:number;name?:string})=>Promise<string>;
 payrollFor:(ids:string[],period:string,status:'closed'|'processed',salary?:string)=>Promise<string>};
/** Cendana Holdings (HOLD, the seeded company) and Cendana Foods (FOODS), both in Malaysia. */
export async function overwriteFixture(b:Base,ctx:SessionContext):Promise<Overwrite>{
 await owner.db.update(s.company).set({companyLabel:'HOLD',legalName:'Cendana Holdings Sdn Bhd',country:'MY'}).where(eq(s.company.id,b.companyId));
 const foods=(await createCompany(ctx,{legalName:'Cendana Foods Sdn Bhd',country:'MY'})).id as string;
 await owner.db.update(s.company).set({companyLabel:'FOODS'}).where(eq(s.company.id,foods));
 const foodsDepartment=(await createDepartment(ctx,{companyId:foods,name:'Kitchen'})).id as string;await createPosition(ctx,{companyId:foods,title:'Cook'});
 return{b,ctx,foods,foodsDepartment,
  /** An employee of Cendana Holdings as an earlier employee import left them. */
  hire:async(code,{hiredOn='2020-01-01',salary=5000,name}={})=>{
   const id=(await hireEmployee(ctx,{person:{fullName:name??'Fictional '+code,primaryEmail:`${code.toLowerCase()}-${randomUUID().slice(0,6)}@example.test`},companyId:b.companyId,departmentId:b.deptA,positionId:b.positionId,employmentType:'full_time',hiredOn,employeeCode:code})).employmentId as string;
   await setCompensation(ctx,{employmentId:id,basicSalary:salary,effectiveFrom:hiredOn});return id;
  },
  /** One Cendana Holdings payroll run of a month, with a payslip for each of these employees. */
  payrollFor:async(ids,period,status,salary='5000.00')=>{
   const [existing]=await owner.db.select({id:s.payPeriod.id}).from(s.payPeriod).where(and(eq(s.payPeriod.companyId,b.companyId),eq(s.payPeriod.period,period)));
   const payPeriodId=existing?.id??(await owner.db.insert(s.payPeriod).values({tenantId:b.tenantId,companyId:b.companyId,period,status:status==='closed'?'closed':'open'}).returning({id:s.payPeriod.id}))[0].id;
   const [batch]=await owner.db.insert(s.payrollBatch).values({tenantId:b.tenantId,companyId:b.companyId,payPeriodId,payPeriod:period,batchDate:period+'-25',status,...(status==='closed'?{closedAt:new Date(period+'-28T08:00:00Z')}:{})}).returning({id:s.payrollBatch.id});
   for(const employmentId of ids)await owner.db.insert(s.payslip).values({tenantId:b.tenantId,batchId:batch.id,employmentId,basicSalary:salary,grossPay:salary,statutory:{},totalDeductions:'0.00',netPay:salary,employerCost:salary});
   return batch.id;
  }};
}
/** The reported file: First Hired in Cendana Foods at 3,500, Confirmation, Entity Transfer to Cendana Holdings at 5,000.
 * Each company has its own departments and positions, so both rows that name a company name them too. */
export const reportedRows=(code:string,p:{hire?:string;transfer?:string;hired?:Record<string,string>}={})=>[
 line(code,'2018-01-01','First Hired',{'Company':'FOODS','Department':'Kitchen','Position':'Cook','Basic salary':p.hire??'3500',...p.hired}),
 line(code,'2018-06-01','Confirmation'),
 line(code,'2020-01-01','Entity Transfer',{'Company':'HOLD','Department':'Finance','Position':'Executive','Basic salary':p.transfer??'5000'}),
];
