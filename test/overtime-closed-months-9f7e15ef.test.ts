/** Board 9f7e15ef, stage 2 — app.overtime_closed_pay_months (migration 10640): who it answers, and which payslips count.
 *
 *  - WHO. It answers only for an employment the caller can already see. It asks that with the set forms (the companies the
 *    caller administers, 7760; the employments they are related to, 7240), so every reader is held here against a written
 *    list AND against app.can_see_employment, the rule of one employment, for every employee of the fixture. Every
 *    employee has a payslip in a closed run, so an empty answer is always a refusal and never a lack of payroll.
 *  - WHAT COUNTS. A month counts while a closed run holds a payslip of the employee that is still in force. A copy that an
 *    import left behind does not count after the import is reverted, and a reset run has none.
 * Real services on the migrated database. Every name, code and figure is invented. */
import {and,eq,sql} from 'drizzle-orm';
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as s from '../db/schema';
import {hireEmployee} from '../core/org';
import {setCompensation} from '../core/comp';
import {seedPayrollCycleCatalog} from '../core/payroll-cycle';
import {closeBatch,confirmPayrollHistoryUpload,createBatch,generatePayslips,previewPayrollHistoryRevert,previewPayrollHistoryUpload,resetProcessedBatch,
 revertPayrollHistoryUpload} from '../packs/payroll/service';
import {setStatutoryProfileMY} from '../localization/my/statutory';
import {MY_STATUTORY_VERSION} from '../localization/my/statutory-tables';
import {PAYROLL_HISTORY_HEADERS} from '../lib/payroll-history-import-schema';
import {toCsv} from '../lib/csv';
import {adminCtx,closeAll,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,setSetting} from './harness';
import {outsideApproverFixture,type OutsideApproverFixture,type Person} from './helpers/outside-approver-fixture';

beforeAll(migrateTestDb);
afterAll(closeAll);

const months=(ctx:SessionContext,employmentId:string,from:string,to=from)=>withTenant(ctx,async tx=>(await tx.execute<{pay_period:string}>(sql`select pay_period
 from app.overtime_closed_pay_months(${employmentId}::uuid,${from}::date,${to}::date) order by 1`)).map(row=>row.pay_period));

describe('who is answered',()=>{
 const MONTH='2026-03',DAY='2026-03-10';
 let f:OutsideApproverFixture,people:Record<'nurul'|'manager'|'head'|'colleague'|'daniel',Person>,readers:Record<string,SessionContext>;
 const scoped=(who:Person,role:'hr_admin'|'payroll_partner',companyId:string|null):SessionContext=>({...who.ctx,roles:[role],grants:[{role,companyId}]});
 const withRole=async(name:string,role:'hr_admin'|'payroll_partner',companyId:string|null)=>{
  const who=await f.hire(name,'employee','second');
  await owner.db.update(s.roleAssignment).set({role,companyId}).where(eq(s.roleAssignment.appUserId,who.ctx.userId!));
  return scoped(who,role,companyId);
 };
 beforeAll(async()=>{
  await resetDb();f=await outsideApproverFixture();
  const [parent]=await owner.db.insert(s.company).values({tenantId:f.b.tenantId,legalName:'Contoh Holdings Bhd'}).returning({id:s.company.id});
  await owner.db.update(s.company).set({parentCompanyId:parent.id}).where(eq(s.company.id,f.b.companyId));
  const head=await f.hire('Fictional Head','manager'),colleague=await f.hire('Fictional Colleague');
  await f.line(f.manager,head);
  // Somebody with a report heads their own department (0121): one manager works in the employee's department, one in another.
  const elsewhere={...f.b,deptA:f.b.deptB},inDepartment=await f.hire('Fictional Department Manager','manager'),other=await f.hire('Fictional Other Manager','manager','first',elsewhere);
  await f.line(await f.hire('Fictional Assistant','employee','first',elsewhere),inDepartment);await f.line(colleague,other);
  people={nurul:f.nurul,manager:f.manager,head,colleague,daniel:f.daniel};
  // Everybody was paid in the closed month, each by their own company.
  for(const [companyId,paid] of [[f.b.companyId,[f.nurul,f.manager,head,colleague]],[f.secondCompanyId,[f.daniel]]] as const){
   const [period]=await owner.db.insert(s.payPeriod).values({tenantId:f.b.tenantId,companyId,period:MONTH,status:'closed'}).returning();
   const [batch]=await owner.db.insert(s.payrollBatch).values({tenantId:f.b.tenantId,companyId,payPeriodId:period.id,payPeriod:MONTH,batchDate:`${MONTH}-25`,status:'closed'}).returning();
   for(const who of paid)await owner.db.insert(s.payslip).values({tenantId:f.b.tenantId,batchId:batch.id,employmentId:who.employmentId,basicSalary:'6000',grossPay:'6400',totalDeductions:'900',netPay:'5500',employerCost:'7100',statutory:{}});
  }
  const standIn=await f.hire('Fictional Stand-in','employee','second');await f.coverFor(f.manager,standIn);
  const left=await withRole('Fictional Former HR','hr_admin',null);
  await owner.db.update(s.appUser).set({archivedAt:new Date()}).where(eq(s.appUser.id,left.userId!));
  readers={
   'the employee':f.nurul.ctx,'the manager':f.manager.ctx,'the manager\'s manager':head.ctx,'a manager in the employee\'s department':inDepartment.ctx,
   'HR of the employee\'s company':await withRole('Fictional HR One','hr_admin',f.b.companyId),
   'HR of its parent company':await withRole('Fictional HR Parent','hr_admin',parent.id),
   'HR of the group':f.hr,
   'a colleague':colleague.ctx,'a manager in another department':other.ctx,'an employee of another company':f.daniel.ctx,
   'HR of another company':await withRole('Fictional HR Two','hr_admin',f.secondCompanyId),
   'the manager\'s stand-in':standIn.ctx,
   'a Payroll partner of the company':await withRole('Fictional Payroll Partner','payroll_partner',f.b.companyId),
   'an administrator of another customer':adminCtx(await seedBase()),
   'HR whose login was closed':left,
   'an employee who claims the HR role':scoped(colleague,'hr_admin',null),
  };
 },300_000);

 it('the employee, the managers above them or over their department and HR of their company read the month; nobody else reads anything',async()=>{
  const answered:string[]=[],refused:string[]=[];
  for(const [name,ctx] of Object.entries(readers)){
   const rows=await months(ctx,people.nurul.employmentId,DAY);
   expect([[],[MONTH]],name).toContainEqual(rows);
   (rows.length?answered:refused).push(name);
  }
  expect(answered).toEqual(['the employee','the manager','the manager\'s manager','a manager in the employee\'s department','HR of the employee\'s company','HR of its parent company','HR of the group']);
  expect(refused).toEqual(['a colleague','a manager in another department','an employee of another company','HR of another company','the manager\'s stand-in',
   'a Payroll partner of the company','an administrator of another customer','HR whose login was closed','an employee who claims the HR role']);
 },120_000);

 it('for every reader and every employee the answer is the one app.can_see_employment gives a current login',async()=>{
  const seen={yes:0,no:0};
  for(const [name,ctx] of Object.entries(readers))for(const [who,person] of Object.entries(people)){
   const [rule]=await withTenant(ctx,tx=>tx.execute<{sees:boolean}>(sql`select app.principal_snapshot_current() and app.can_see_employment(${person.employmentId}::uuid) as sees`));
   expect(await months(ctx,person.employmentId,DAY),`${name}, ${who}`).toEqual(rule.sees?[MONTH]:[]);
   seen[rule.sees?'yes':'no']++;
  }
  // Both answers are really compared: HR of the group alone sees all five.
  expect(seen.yes).toBeGreaterThanOrEqual(15);expect(seen.no).toBeGreaterThanOrEqual(40);
 },120_000);

 it('an employment that does not exist, no employment and a month far from the dates give nothing',async()=>{
  expect(await months(f.hr,randomUUID(),DAY)).toEqual([]);
  expect(await withTenant(f.hr,async tx=>[...await tx.execute(sql`select * from app.overtime_closed_pay_months(null,${DAY}::date,${DAY}::date)`)])).toEqual([]);
  expect(await months(f.hr,people.nurul.employmentId,'2026-07-10')).toEqual([]);
 },60_000);
});

describe('which payslips count',()=>{
 // The bundled income tax assessment year, so a run may be calculated next to imported history.
 const year=Number(MY_STATUTORY_VERSION.slice(0,4)),january=`${year}-01`,date=`${january}-10`;
 it('an open run, a reverted import and a reset run do not close the month; an import and a closed run do',async()=>{
  await resetDb();const b=await seedBase();
  await setModule(b.tenantId,'payroll','active');await setModule(b.tenantId,'typed_pay_components','active');await setModule(b.tenantId,'multi_cycle_payroll','active');
  await setSetting(b.tenantId,'payroll.reset_enabled',true);const ctx=await entitledCtx(b);
  await owner.db.update(s.company).set({companyLabel:'000AC'}).where(eq(s.company.id,b.companyId));
  await seedPayrollCycleCatalog(ctx,b.companyId);
  await owner.db.insert(s.payComponent).values({tenantId:b.tenantId,code:'BASIC',name:'Basic salary',kind:'allowance',displayCategory:'basic',includedInPcb:true,pcbRemunerationType:'normal',pcbExemptionCode:'PCB_TAXABLE'});
  const {employmentId,personId}=await hireEmployee(ctx,{person:{fullName:'Fictional Closed Month',primaryEmail:'closed-month@fixture.test'},companyId:b.companyId,departmentId:b.deptA,
   employmentType:'full_time',employeeCode:'0101',hiredOn:`${year-1}-01-01`});
  await setCompensation(ctx,{employmentId,basicSalary:4000,effectiveFrom:`${year-1}-01-01`});
  await setStatutoryProfileMY(ctx,{personId,icNumber:'850404020000',taxCategory:1,numChildren:0});
  /** The payslips closed runs hold for the month, and whether each is still in force by the rule of one payslip. */
  const held=async()=>{
   const rows=await owner.db.select({id:s.payslip.id}).from(s.payslip).innerJoin(s.payrollBatch,eq(s.payrollBatch.id,s.payslip.batchId))
    .where(and(eq(s.payslip.employmentId,employmentId),eq(s.payrollBatch.payPeriod,january),eq(s.payrollBatch.status,'closed')));
   const force:boolean[]=[];
   for(const row of rows)force.push((await withTenant(ctx,tx=>tx.execute<{e:boolean}>(sql`select app.payroll_history_effective(${row.id}::uuid) as e`)))[0].e);
   return force.sort();
  };

  const {batchId}=await createBatch(ctx,{companyId:b.companyId,payPeriod:january});await generatePayslips(ctx,{batchId});
  expect(await months(ctx,employmentId,date),'an open run').toEqual([]);

  const lines=[['BASIC','5000.00'],['EEEPF','0.00'],['EESOCSO','0.00'],['EEEIS','0.00'],['PCB','0.00']].map(([code,amount])=>['0101',january,'ME',code,'000AC',amount]);
  const upload=await previewPayrollHistoryUpload(ctx,{name:'fictional-closed-month.csv',operationKey:randomUUID(),content:Buffer.from(toCsv([Array.from(PAYROLL_HISTORY_HEADERS),...lines])),
   maintenance:{version:1,mode:'replace',reason:'Fictional correction of an open month'}});
  expect(upload.plan.counts.invalid,JSON.stringify(upload.plan.rows.map(row=>row.reasons))).toBe(0);
  await confirmPayrollHistoryUpload(ctx,{attemptId:upload.attemptId,previewHash:upload.plan.previewHash,confirmReplacement:true,acknowledgeWarnings:true});
  expect(await held()).toContain(true);
  expect(await months(ctx,employmentId,date),'imported').toEqual([january]);

  const revert=await previewPayrollHistoryRevert(ctx,upload.attemptId);
  await revertPayrollHistoryUpload(ctx,upload.attemptId,revert.previewHash,{acknowledgeWarnings:true});
  // Not vacuous: closed runs still hold copies for this month, and none of them is in force.
  const copies=await held();expect(copies.length).toBeGreaterThan(0);expect(copies).not.toContain(true);
  expect(await months(ctx,employmentId,date),'reverted').toEqual([]);

  await resetProcessedBatch(ctx,{batchId,reason:'Fictional reset'});
  expect(await months(ctx,employmentId,date),'reset').toEqual([]);

  await generatePayslips(ctx,{batchId});await closeBatch(ctx,{batchId});
  expect(await held()).toContain(true);
  expect(await months(ctx,employmentId,date),'closed').toEqual([january]);
 },300_000);
});
