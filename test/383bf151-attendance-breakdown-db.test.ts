/** Board 383bf151 — the Attendance Breakdown review reads what Payroll uses, never recomputes, hides money without payroll
 * rights and stays bounded. Real canonical overtime source -> calculation -> transfer -> payslip, and a real attendance
 * allowance transfer. Every person, company and figure is invented; expected values come from the fixtures, not from the
 * reader. */
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {and,eq} from 'drizzle-orm';
import {randomUUID} from 'node:crypto';
import {adminCtx,closeAll,harnessSnapshot,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,setSetting,type Base} from './harness';
import {withTenant,type SessionContext,type Tx} from '../db/client';
import * as s from '../db/schema';
import type {PayRule} from '../db/schema';
import {hireEmployee} from '../core/org';
import {setCompensation} from '../core/comp';
import {setStatutoryProfileMY} from '../localization/my/statutory';
import {requirePackFor} from '../localization/registry';
import {createBatch,createPayComponent,prefillOvertimeFromAttendance,generatePayslips,seedPayComponentCatalog,transferOvertimePatternToPayroll} from '../packs/payroll/service';
import {attendanceForEmploymentsRange,checkIn,checkOut,setAttendancePolicy,saveOvertimePatternDraft,validateOvertimePatternActivation,activateOvertimePattern,saveOvertimePatternAssignment,createOvertimeCalculationOwner,canonicalOvertimeInputTx,readOvertimeCalculationTx,createAllowancePolicy,emptyAllowanceRules,evaluateAllowancesForPeriod,transferAllowancesToBatch} from '../packs/attendance/service';
import {todayInKualaLumpur} from '../lib/hr-date';
import {blankOvertimePattern} from '../lib/overtime-pattern-editor-scope';
import {withOvertimeDayTypes} from '../lib/overtime-pattern-guided';
import {overtimeSettingsToDefinition} from '../lib/overtime-pattern-settings';
import {monthDates} from '../lib/roster-month';
import {assembleAttendanceBreakdown,readAttendanceBreakdown,readAttendanceBreakdownFactsTx} from '../core/attendance-breakdown-read';

let b:Base;const day=()=>todayInKualaLumpur();
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{await resetDb();b=await seedBase();await setModule(b.tenantId,'attendance','active');await setModule(b.tenantId,'payroll','active');await setModule(b.tenantId,'typed_pay_components',null);await setSetting(b.tenantId,'payroll.individual_txn_pay_enabled',false);});
afterEach(()=>vi.useRealTimers());

/** 09:00-19:00 under a 09:00-17:00 policy: a range table posts the whole 600 recorded minutes as 10 hours to a Pay Item
 * priced at 40.00 an hour, so Payroll pays 400.00 (the 948d1662 fixture). */
async function overtimeFixture(){
 vi.setSystemTime(new Date(`${day()}T12:00:00+08:00`));
 const ctx=await entitledCtx(b);
 const e=await hireEmployee(ctx,{person:{fullName:'=Fictional breakdown worker',primaryEmail:'fictional-breakdown@example.test'},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:'2024-01-01'});
 await setCompensation(ctx,{employmentId:e.employmentId,basicSalary:3000,monthlyAllowance:0,effectiveFrom:'2024-01-01'});
 await setStatutoryProfileMY(ctx,{personId:e.personId,icNumber:'900101011234'});
 await setAttendancePolicy(ctx,{companyId:b.companyId,workStart:'09:00',workEnd:'17:00',breakMinutes:0,lateAfter:'09:00',halfDayBefore:'13:00',workingDays:[1,2,3,4,5,6,7]});
 await checkIn(ctx,{employmentId:e.employmentId,date:day(),time:'09:00'});await checkOut(ctx,{employmentId:e.employmentId,date:day(),time:'19:00'});
 const batch=await createBatch(ctx,{companyId:b.companyId,payPeriod:day().slice(0,7)});await prefillOvertimeFromAttendance(ctx,{batchId:batch.batchId});
 const pack=requirePackFor('MY'),seed=pack.payComponents.defaults.find(x=>x.code===pack.payComponents.backfillCodes.overtime)!;
 const code='OTQ_'+randomUUID().slice(0,8);
 const item=await createPayComponent(ctx,{...seed,code,name:'Fictional overtime by quantity',label:'Fictional overtime by quantity',prorates:false,rule:{kind:'per_hour',rate:40} as PayRule,displayCategory:'overtime'});
 const definition=overtimeSettingsToDefinition(withOvertimeDayTypes(blankOvertimePattern({code:'MYR',minorScale:2}),['workday','off_day','rest_day','holiday']),{rows:[
  {from:'0',to:'59',rounding:'down',roundTo:'60',unit:'hours',earningItemId:item.id,remark:'Under an hour is not paid'},
  {from:'60',to:'',rounding:'down',roundTo:'30',unit:'hours',earningItemId:item.id,remark:''},
 ],dayHours:''});
 const saved=await saveOvertimePatternDraft(ctx,{draft:{code:'OTR_'+randomUUID().slice(0,8),creationCompanyId:b.companyId,companyIds:[b.companyId],name:'Fictional breakdown ranges',description:'Fictional',definition}});
 const validation=await validateOvertimePatternActivation(ctx,{versionId:saved.versionId,expectedRevision:saved.revision});expect(validation.issues).toEqual([]);
 await activateOvertimePattern(ctx,{versionId:saved.versionId,expectedRevision:saved.revision,validationDigest:validation.validationDigest!,effectiveFrom:day()});
 await saveOvertimePatternAssignment(ctx,{versionId:saved.versionId,target:{type:'individual',employmentIds:[e.employmentId]},priority:1,from:day(),to:null});
 const api=createOvertimeCalculationOwner(canonicalOvertimeInputTx);
 const calculation=await withTenant(ctx,async tx=>{const prepared=await api.prepareTx(tx,ctx,{employmentId:e.employmentId,date:day()});const read=await readOvertimeCalculationTx(tx,ctx,{employmentId:e.employmentId,date:day()});return api.recordTx(tx,ctx,{prepared,expectedCurrentRevision:read!.source.revision});});
 if(calculation.status!=='recorded')throw new Error('The fixture must record a calculation');
 return {ctx,e,batch,item:{...item,code},calculation};
}
async function project(ctx:SessionContext,employmentId:string,from:string,to:string){
 const rows=(await attendanceForEmploymentsRange(ctx,[employmentId],from,to)).get(employmentId)??[];
 return readAttendanceBreakdown(ctx,employmentId,rows,from,to);
}

describe('383bf151 · pattern overtime reconciles with Payroll Transaction Entry and the payslip',()=>{
 it('shows the stored Pay Item, 10 hours and the payroll month; Payroll prices the same 10 hours at 40.00 = 400.00',async()=>{
  const f=await overtimeFixture();
  const before=await project(f.ctx,f.e.employmentId,day(),day());
  const ot=before.days[0].overtime;
  expect(ot.kind).toBe('pattern');
  if(ot.kind!=='pattern')return;
  expect(ot.payable).toEqual({state:'known',text:'600'});
  expect(ot.lines).not.toBe('hidden');
  expect(ot.lines).toEqual([{payItemCode:f.item.code.toUpperCase(),payItemName:'Fictional overtime by quantity',quantity:{value:'10',unit:'hours'},amount:{state:'priced_at_payroll'}}]);
  expect(ot.posting).toEqual({state:'not_sent'});
  // Transfer and pay exactly as Payroll does; the review must now name the run, and the run must have used 10 hours.
  const transfer=await transferOvertimePatternToPayroll(f.ctx,{employmentId:f.e.employmentId,date:day(),expectedCalculationId:f.calculation.calculationId,expectedSourceRevision:f.calculation.revision,batchId:f.batch.batchId,reason:'Fictional verified transfer'});
  expect(transfer.status).toBe('transferred');
  await generatePayslips(f.ctx,{batchId:f.batch.batchId});
  const [slip]=await owner.db.select().from(s.payslip).where(eq(s.payslip.batchId,f.batch.batchId));
  expect(slip.overtimePay).toBe('400.00');
  const after=await project(f.ctx,f.e.employmentId,day(),day());
  const posted=after.days[0].overtime;
  if(posted.kind!=='pattern')throw new Error('pattern day expected');
  expect(posted.posting).toEqual({state:'sent',payMonth:day().slice(0,7),final:false});
  // Payroll Transaction Entry (the batch component input) carries the same Pay Item the review names.
  const inputs=await owner.db.select().from(s.payrollBatchComponent).where(and(eq(s.payrollBatchComponent.batchId,f.batch.batchId),eq(s.payrollBatchComponent.componentId,f.item.id)));
  expect(inputs.length).toBeGreaterThan(0);
  expect(posted.lines!=='hidden'&&posted.lines[0].payItemCode).toBe(f.item.code.toUpperCase());
  // The review never recomputed: the attendance row and the calculation are untouched.
  expect(after.days[0].row.otMinutes).toBe(before.days[0].row.otMinutes);
 });

 it('absence: the processed payslip\'s own absent stamp is the figure, for its month',async()=>{
  const f=await overtimeFixture();
  await generatePayslips(f.ctx,{batchId:f.batch.batchId});
  const [slip]=await owner.db.select().from(s.payslip).where(eq(s.payslip.batchId,f.batch.batchId));
  await owner.db.update(s.payslip).set({statutory:{...(slip.statutory as object),absent:{days:2,amount:184.62}}}).where(eq(s.payslip.id,slip.id));
  await owner.db.update(s.payrollBatch).set({status:'processed'}).where(eq(s.payrollBatch.id,f.batch.batchId));
  const review=await project(f.ctx,f.e.employmentId,day(),day());
  const absence=review.periods.filter(p=>p.kind==='absence');
  expect(absence).toEqual([expect.objectContaining({quantity:{value:'2',unit:'days'},amount:{state:'shown',amount:'184.62'},posting:{state:'sent',payMonth:day().slice(0,7),final:false}})]);
  await owner.db.update(s.payrollBatch).set({status:'closed'}).where(eq(s.payrollBatch.id,f.batch.batchId));
  const closed=await project(f.ctx,f.e.employmentId,day(),day());
  expect(closed.periods.find(p=>p.kind==='absence')?.posting).toEqual({state:'sent',payMonth:day().slice(0,7),final:true});
 });
});

describe('383bf151 · money only with payroll rights for that company',()=>{
 it('an administrator scoped to another company reads no amounts for this one; the owning company admin does',async()=>{
  const f=await overtimeFixture();
  const [{id:otherCompany}]=await owner.db.insert(s.company).values({tenantId:b.tenantId,legalName:'Fictional Other Sdn Bhd'} as never).returning({id:s.company.id});
  const [user]=await owner.db.insert(s.appUser).values({tenantId:b.tenantId,workosUserId:`user_${randomUUID()}`} as never).returning({id:s.appUser.id});
  const grants=[{role:'hr_admin' as const,companyId:otherCompany}];
  await owner.db.insert(s.roleAssignment).values(grants.map(g=>({tenantId:b.tenantId,appUserId:user.id,role:g.role,companyId:g.companyId})) as never);
  const scoped={tenantId:b.tenantId,userId:user.id,grants,roles:['hr_admin'],entitlements:harnessSnapshot(b.tenantId)} as unknown as SessionContext;
  const rows=(await attendanceForEmploymentsRange(f.ctx,[f.e.employmentId],day(),day())).get(f.e.employmentId)!;
  const days=new Map([[f.e.employmentId,rows]]);
  const facts=await withTenant(scoped,tx=>readAttendanceBreakdownFactsTx(tx,days,day(),day()));
  expect(facts.amountVisible.get(b.companyId)??false).toBe(false);
  const masked=assembleAttendanceBreakdown(days,facts,day(),day());
  const ot=masked.days[0].overtime;
  expect(ot.kind==='pattern'?ot.lines:'hidden').toBe('hidden');
  const own=await withTenant(f.ctx,tx=>readAttendanceBreakdownFactsTx(tx,days,day(),day()));
  expect(own.amountVisible.get(b.companyId)).toBe(true);
 });
});

describe('383bf151 · attendance allowance reconciles with the payroll batch component',()=>{
 it('two qualifying daily periods of 0.10 each are the 0.20 Payroll holds, counted on the worked days',async()=>{
  const a=adminCtx(b);
  const year=Number(day().slice(0,4))-1,month=`${year}-08`;
  const worked=monthDates(month).filter(d=>{const w=new Date(`${d}T00:00:00Z`).getUTCDay();return w>0&&w<6;}).slice(0,2);
  await setAttendancePolicy(a,{companyId:b.companyId,workStart:'09:00',workEnd:'18:00',breakMinutes:60,lateAfter:'09:15',halfDayBefore:'13:00',workingDays:[1,2,3,4,5]});
  const {employmentId}=await hireEmployee(a,{person:{fullName:'Fictional allowance worker',primaryEmail:`${randomUUID()}@allowance.test`},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:`${year}-01-01`});
  for(const date of worked){await checkIn(a,{employmentId,date,time:'09:00:00'});await checkOut(a,{employmentId,date,time:'18:00:00'});}
  await seedPayComponentCatalog(a);
  const [component]=await owner.db.select().from(s.payComponent).where(and(eq(s.payComponent.tenantId,b.tenantId),eq(s.payComponent.code,'ATTENDANCE')));
  await setModule(b.tenantId,'typed_pay_components','active');
  const ctx=await entitledCtx(b);
  const rules=emptyAllowanceRules();rules.attendance.criteria=[{field:'attendanceDays',operator:'gte',value:'1',unit:'days'}];
  const {id}=await createAllowancePolicy(a,{companyId:b.companyId,code:'FICTDAILY',name:'Fictional daily allowance',amount:'0.10',payComponentId:component.id,effectiveFrom:`${year}-01-01`,method:'daily',rules});
  const {batchId}=await createBatch(a,{companyId:b.companyId,payPeriod:month});
  const preview=await evaluateAllowancesForPeriod(ctx,{policyId:id,month,batchId});
  await transferAllowancesToBatch(ctx,{policyId:id,batchId,expectedDigest:preview.inputDigest});
  const [input]=await owner.db.select().from(s.payrollBatchComponent).where(and(eq(s.payrollBatchComponent.batchId,batchId),eq(s.payrollBatchComponent.employmentId,employmentId),eq(s.payrollBatchComponent.componentId,component.id)));
  expect(input.amount).toBe('0.20');
  const review=await project(ctx,employmentId,`${month}-01`,monthDates(month).at(-1)!);
  const allowance=review.periods.filter(p=>p.kind==='allowance'&&p.qualified);
  expect(allowance.map(p=>p.periodFrom)).toEqual(worked);
  expect(allowance.every(p=>p.amount.state==='shown'&&p.amount.amount==='0.10'&&p.payItemCode==='ATTENDANCE'&&p.posting.state==='sent'&&p.posting.payMonth===month)).toBe(true);
  // Independent total: 2 x 0.10 = 0.20, the batch component Payroll holds.
  expect(allowance.length*10).toBe(Math.round(Number(input.amount)*100));
  expect(review.days.filter(d=>d.allowances.some(x=>x.counted)).map(d=>d.date)).toEqual(worked);
 });
});

describe('383bf151 · bounded reads, no lock',()=>{
 it('reads a fixed number of statements whatever the number of employees and days',async()=>{
  const f=await overtimeFixture();
  const extra:string[]=[];
  for(let i=0;i<3;i++)extra.push((await hireEmployee(f.ctx,{person:{fullName:`Fictional bounded ${i}`,primaryEmail:`${randomUUID()}@bounded.test`},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:'2024-01-01'})).employmentId);
  const from=day().slice(0,8)+'01';
  const count=async(ids:string[],to:string)=>{
   const days=await attendanceForEmploymentsRange(f.ctx,ids,from,to);
   let statements=0;
   await withTenant(f.ctx,async tx=>{
    const counted=new Proxy(tx,{get(target,prop,receiver){const v=Reflect.get(target,prop,receiver);if((prop==='execute'||prop==='select')&&typeof v==='function')return (...args:unknown[])=>{statements++;return (v as (...a:unknown[])=>unknown).apply(target,args);};return typeof v==='function'?v.bind(target):v;}}) as Tx;
    await readAttendanceBreakdownFactsTx(counted,days,from,to);
    // A read: it holds no row or table lock of its own.
    const locks=await tx.execute<{n:number}>(`select count(*)::int as n from pg_locks where pid=pg_backend_pid() and mode in ('AccessExclusiveLock','ExclusiveLock','RowExclusiveLock','ShareRowExclusiveLock') and locktype='relation'` as never);
    expect(Number((locks as unknown as {n:number}[])[0].n)).toBe(0);
   },{readOnlySnapshot:true});
   return statements;
  };
  const one=await count([f.e.employmentId],day());
  const four=await count([f.e.employmentId,...extra],day());
  expect(one).toBeLessThanOrEqual(12);
  expect(four).toBe(one);
 });
});
