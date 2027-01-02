/** Board 77cc26d7, step 2 — migration 11230 asks the row rule of attendance_overtime_source once for a statement and not twice for a row.
 * The SAME PEOPLE SEE THE SAME ROWS: every person below reads the table under the new rule, the old rule of 0551 is put back, and they read it
 * again. The sets are compared row by row, and with what the person should see, so that two rules that are wrong alike do not pass.
 *
 * The rows, one for each case: an employee of the first company, a colleague, the employee's manager, who is in another department, somebody
 * in a second company, somebody who moved there and whose record still names the first company, somebody who has left, another customer, and a
 * record with NO attendance row for its date, where only the payroll half of the rule can answer. There is no AI role in the database: the AI reads as the person who asks,
 * in the same application role, so it is covered by every person here. All names are invented. */
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as s from '../db/schema';
import {closeAll,entitledCtx,migrateTestDb,owner,seedBase} from './harness';
import {personWith} from './helpers/attendance-close-fixture';
import {deductionBase,may,present,secondCompany,worker,type Deductions} from './helpers/attendance-deduction-fixture';

/** As 0551 has it, word for word. */
const OLD="tenant_id=app.current_tenant_id() AND(app.overtime_attendance_visible(tenant_id,employment_id,attendance_date) OR app.can_admin_payroll_for(company_id))";
const DATE=may(6),NO_RECORD=may(7);
type Who='employee'|'colleague'|'manager'|'top manager'|'second company'|'moved'|'left'|'other customer'|'no attendance row'|'no attendance row, second company';
let f:Deductions,stranger:SessionContext;
const source=new Map<Who,string>(),people:[string,SessionContext,Who[]][]=[];
const names=(ids:readonly string[])=>ids.map(id=>[...source].find(([,value])=>value===id)?.[0]??id).sort();

beforeAll(async()=>{
 await migrateTestDb();f=await deductionBase();const second=await secondCompany(f),elsewhere=await seedBase();stranger=await entitledCtx(elsewhere);
 const hire=(name:string,over:Partial<Parameters<typeof worker>[1]>={})=>worker(f,{ruleId:null,name:`Fictional ${name}`,...over});
 const employee=await hire('employee'),colleague=await hire('colleague'),manager=await hire('manager',{departmentId:f.b.deptB}),top=await hire('top manager'),there=await hire('second company',{companyId:second.companyId,departmentId:second.departmentId}),moved=await hire('moved'),left=await hire('left');
 await owner.db.insert(s.reportingLine).values([[employee,manager],[colleague,manager],[manager,top]].map(([below,above])=>({tenantId:f.b.tenantId,subordinateEmploymentId:below.employmentId,managerEmploymentId:above.employmentId,lineType:'administrative' as const,validFrom:'2026-01-01',reason:'Fictional line'})));
 for(const one of [employee,colleague,manager,top,there,moved,left])await present(f,one.employmentId,{from:DATE,to:DATE});
 const [far]=await owner.db.insert(s.person).values({tenantId:elsewhere.tenantId,fullName:'Fictional stranger',primaryEmail:'stranger@fixture.invalid'}).returning({id:s.person.id});
 const [farEmployment]=await owner.db.insert(s.employment).values({tenantId:elsewhere.tenantId,personId:far.id,companyId:elsewhere.companyId,hiredOn:'2026-01-01'}).returning({id:s.employment.id});
 await owner.db.insert(s.attendance).values({tenantId:elsewhere.tenantId,employmentId:farEmployment.id,attendanceDate:DATE,status:'present',dayType:'workday',workedMinutes:540,lateMinutes:0,earlyOutMinutes:0});
 // The records themselves. Their own rules ask for a worked out day, which has nothing to do with who may see them.
 await owner.client.begin(async tx=>{
  await tx`set local session_replication_role = replica`;
  await tx`update employment set company_id=${second.companyId}::uuid where id=${moved.employmentId}::uuid`;
  await tx`update employment set terminated_on=${may(31)}::date where id=${left.employmentId}::uuid`;
  const add=async(who:Who,tenantId:string,companyId:string,employmentId:string,date:string)=>{
   const [row]=await tx<{id:string}[]>`insert into attendance_overtime_source(tenant_id,company_id,employment_id,attendance_id,attendance_date)
    values(${tenantId}::uuid,${companyId}::uuid,${employmentId}::uuid,coalesce((select id from attendance where employment_id=${employmentId}::uuid and attendance_date=${date}::date),gen_random_uuid()),${date}::date) returning id`;source.set(who,row.id);
  };
  const first=f.b.companyId;
  for(const [who,one] of [['employee',employee],['colleague',colleague],['manager',manager],['top manager',top],['moved',moved],['left',left]] as const)await add(who,f.b.tenantId,first,one.employmentId,DATE);
  await add('second company',f.b.tenantId,second.companyId,there.employmentId,DATE);await add('other customer',elsewhere.tenantId,elsewhere.companyId,farEmployment.id,DATE);
  await add('no attendance row',f.b.tenantId,first,employee.employmentId,NO_RECORD);await add('no attendance row, second company',f.b.tenantId,second.companyId,there.employmentId,NO_RECORD);
 });
 const mine:Who[]=['employee','colleague','manager','top manager','left','moved','no attendance row'],theirs:Who[]=['second company','no attendance row, second company'],all=[...mine,...theirs];
 const add=(name:string,ctx:SessionContext,sees:Who[])=>people.push([name,ctx,sees]);
 // An employee without a record of the day does not see the worked out overtime of it: only payroll administrators do.
 add('the employee',await personWith(f,'employee',[null],employee.personId),['employee']);
 add('the manager',await personWith(f,'manager',[null],manager.personId),['manager','employee','colleague']);
 // Whoever has somebody reporting to them also sees their own department (app.heads_department_of), here with the one who left and the one who moved.
 add("the manager's manager",await personWith(f,'manager',[null],top.personId),['top manager','manager','employee','colleague','left','moved']);
 // The record of the one who moved names the first company; their attendance is seen by the company they work at now.
 add('HR Admin of the first company',await personWith(f,'hr_admin',[f.b.companyId]),mine);
 add('HR Admin of the second company',await personWith(f,'hr_admin',[second.companyId]),[...theirs,'moved']);
 add('payroll partner of the first company',await personWith(f,'payroll_partner',[f.b.companyId]),mine);
 add('payroll partner of the second company',await personWith(f,'payroll_partner',[second.companyId]),[...theirs,'moved']);
 add('payroll partner of every company',await personWith(f,'payroll_partner'),all);
 add('HR Admin of every company',f.ctx,all);add('Super Admin',await personWith(f,'super_admin'),all);
 add('HR Admin of both companies, one by one',await personWith(f,'hr_admin',[f.b.companyId,second.companyId]),all);
 add('HR Admin here who also manages there',await personWith(f,'hr_admin',[second.companyId],manager.personId),[...theirs,'moved','manager','employee','colleague']);
 add('a login with no employee and no role of payroll',await personWith(f,'employee'),[]);
 add('HR Admin of another customer',stranger,['other customer']);
},240_000);
afterAll(closeAll);

const visible=(ctx:SessionContext)=>withTenant(ctx,async tx=>Array.from(await tx.execute<{id:string}>(sql`select id::text as id from attendance_overtime_source order by id`),row=>row.id));
/** The tables whose own rules ask this one: whoever sees the source sees them. */
const dependants=(ctx:SessionContext)=>withTenant(ctx,async tx=>Array.from(await tx.execute<{id:string}>(sql`select source_id::text as id from attendance_overtime_calculation order by 1`),row=>row.id));
const rule=async()=>(await owner.client<{qual:string;check:string;cmd:string;roles:string}[]>`select qual,with_check as check,cmd,roles::text as roles from pg_policies where tablename='attendance_overtime_source' and policyname='overtime_source_subject'`)[0];

it('everybody sees the same records of overtime under the old rule and under the new one',async()=>{
 // One worked out day for each record, for the rules that ask this one.
 await owner.client.begin(async tx=>{await tx`set local session_replication_role = replica`;
  await tx`insert into attendance_overtime_calculation(tenant_id,company_id,source_id,ordinal,input_digest,approval_digest,reference_digest,outcome,currency,minor_scale,duration_outcome,approval_status,transferable,reason)
   select tenant_id,company_id,id,1,repeat('a',64),repeat('b',64),repeat('c',64),'refused','MYR',2,'refused','unknown',false,'Fictional refusal' from attendance_overtime_source`;
 });
 const now=await rule(),seen=new Map<string,string[]>(),under=new Map<string,string[]>();
 // One rule for reading and for writing, for every command and every role, as before.
 expect(now.check).toBe(now.qual);expect(now.cmd).toBe('ALL');expect(now.roles).toBe('{public}');expect(now.qual).toContain('payroll_admin_company_ids');expect(now.qual).not.toMatch(/overtime_attendance_visible|can_admin_payroll_for/);
 for(const [name,ctx,sees] of people){
  const ids=await visible(ctx);seen.set(name,ids);under.set(name,await dependants(ctx));expect(names(ids),name).toEqual([...sees].sort());expect(names(under.get(name)!),`${name}: the worked out days`).toEqual([...sees].sort());
 }
 await owner.client.unsafe(`alter policy overtime_source_subject on attendance_overtime_source using(${OLD}) with check(${OLD})`);
 try{
  expect((await rule()).qual).toContain('overtime_attendance_visible');
  for(const [name,ctx] of people){expect(names(await visible(ctx)),`${name}, old rule`).toEqual(names(seen.get(name)!));expect(names(await dependants(ctx)),`${name}, old rule: the worked out days`).toEqual(names(under.get(name)!));}
 }finally{await owner.client.unsafe(`alter policy overtime_source_subject on attendance_overtime_source using(${now.qual}) with check(${now.check})`);}
 expect(await rule()).toEqual(now);
},240_000);

it('nobody writes a record for a company or a person that they may not read',async()=>{
 const write=(ctx:SessionContext,who:Who)=>withTenant(ctx,async tx=>Array.from(await tx.execute<{id:string}>(sql`update attendance_overtime_source set revision=revision where id=${source.get(who)!}::uuid returning id`)).length);
 const other=people.find(([name])=>name==='HR Admin of the second company')![1],payroll=people.find(([name])=>name==='payroll partner of the first company')![1];
 expect(await write(other,'employee')).toBe(0);expect(await write(payroll,'second company')).toBe(0);expect(await write(stranger,'employee')).toBe(0);
});
