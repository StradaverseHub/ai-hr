/** Board 77cc26d7, step 2 — who may close attendance, who may unlock it, and who may read what was stored.
 *
 * Two companies of one customer and another customer. Every question is asked through the real service and, where it is the database that
 * answers, once more as a direct statement in the application role. May 2026, as in the other tests of this item. All names are invented. */
import {eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as s from '../db/schema';
import {pgErrorDetail,pgSqlState} from '../lib/db-error';
import {AttendanceCloseRefused,attendanceCloseAccess,attendanceCloseHistory,attendanceCloseStates,readAttendanceCloseCheck,startAttendanceClose,startAttendanceCloseCheck,stopAttendanceClose,storedCloseDays,unlockAttendance} from '../packs/attendance/service';
import {closeAll,entitledCtx,migrateTestDb,owner,seedBase} from './harness';
import {NOTHING_WAITS,checkClose,closeNow,jobToEnd,lockDates,openDates,personWith,statesOf,storedRows,type CloseRole} from './helpers/attendance-close-fixture';
import {clocked,daysItem,deductionBase,group,may,minutesItem,present,savedSetting,secondCompany,worker,type Deductions,type Hired} from './helpers/attendance-deduction-fixture';

const WEEK={from:may(4),to:may(8)},TABLES=['attendance_close','attendance_close_result','attendance_close_line','attendance_close_allowance','attendance_close_event'] as const;
let f:Deductions,second:string,first:Hired,other:Hired;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async()=>{
 f=await deductionBase();const company=await secondCompany(f);second=company.companyId;
 const ruleId=await group(f,'Fictional access');await savedSetting(f,{ruleId,from:may(1),minutes:await minutesItem(f),absent:await daysItem(f)});
 first=await worker(f,{ruleId,name:'Fictional first'});other=await worker(f,{ruleId,name:'Fictional second',companyId:second,departmentId:company.departmentId});
 for(const one of [first,other]){await clocked(f,one.employmentId,may(4),'09:10','18:00');await present(f,one.employmentId,{from:may(5),to:may(8)});}
},120_000);

const refusal=(reason:string)=>expect.objectContaining({name:'AttendanceCloseRefused',reason});
const check=(ctx:SessionContext,...companyIds:string[])=>startAttendanceCloseCheck(ctx,{companyIds,...WEEK});
const grant=(permissionKey:'attendance.close'|'attendance.unlock',role:CloseRole,allowed:boolean,companyId:string|null)=>owner.db.insert(s.payrollPermissionGrant).values({tenantId:f.b.tenantId,permissionKey,role,allowed,companyId});
const sorted=(...ids:string[])=>[...ids].sort();
/** What the application role reads of each table for this person, as company ids. */
const reads=(ctx:SessionContext)=>withTenant(ctx,async tx=>Object.fromEntries(await Promise.all(TABLES.map(async table=>[table,(await tx.execute<{id:string}>(sql`select distinct company_id::text as id from ${sql.identifier(table)} order by 1`)).map(row=>row.id)]))));
const both=()=>({companyIds:[f.b.companyId,second],...WEEK});

describe('77cc26d7 · who may close and who may unlock',()=>{
 it('an HR Admin role closes only in the companies it was given for, and unlocking starts with the Super Admin',async()=>{
  const here=await personWith(f,'hr_admin',[f.b.companyId]),top=await personWith(f,'super_admin');
  expect(await attendanceCloseAccess(f.ctx)).toEqual({close:sorted(f.b.companyId,second),unlock:[]});
  expect(await attendanceCloseAccess(here)).toEqual({close:[f.b.companyId],unlock:[]});
  // A Super Admin role is always for the whole customer (role_assignment_super_admin_group_wide).
  expect(await attendanceCloseAccess(top)).toEqual({close:sorted(f.b.companyId,second),unlock:sorted(f.b.companyId,second)});
  for(const role of ['payroll_partner','manager','employee'] as const){
   const person=await personWith(f,role);expect(await attendanceCloseAccess(person),role).toEqual({close:[],unlock:[]});
   await expect(check(person,f.b.companyId),role).rejects.toThrow(AttendanceCloseRefused);
  }
  // One company that is not theirs refuses the whole question, and nothing was started.
  for(const companies of [[second],[f.b.companyId,second]])await expect(check(here,...companies)).rejects.toEqual(refusal('permission'));
  expect(await owner.db.select().from(s.bulkJob)).toEqual([]);
  expect((await checkClose(here,{companyIds:[f.b.companyId],...WEEK})).rows.map(row=>row.employmentId)).toEqual([first.employmentId]);
 },240_000);

 it('each company can change both permissions; a permission without an HR administrator role there gives nothing',async()=>{
  await grant('attendance.close','hr_admin',false,second);await grant('attendance.unlock','hr_admin',true,second);
  expect(await attendanceCloseAccess(f.ctx)).toEqual({close:[f.b.companyId],unlock:[second]});await expect(check(f.ctx,second)).rejects.toEqual(refusal('permission'));
  // The rows are written by HR administrators only, in the database too. So the answer is no before the work and not after it.
  for(const role of ['manager','payroll_partner'] as const)for(const key of ['attendance.close','attendance.unlock'] as const)await grant(key,role,true,null);
  for(const role of ['manager','payroll_partner'] as const)expect(await attendanceCloseAccess(await personWith(f,role)),role).toEqual({close:[],unlock:[]});
  // As for every other permission: rows take the place of the standard answer for all roles, and those of the whole customer apply where a
  // company has none of its own. So with a row for managers alone nobody may close at the first company, until HR administrators get one too.
  expect(await attendanceCloseAccess(f.ctx)).toEqual({close:[],unlock:[second]});
  for(const key of ['attendance.close','attendance.unlock'] as const)await grant(key,'hr_admin',true,null);
  expect(await attendanceCloseAccess(f.ctx)).toEqual({close:[f.b.companyId],unlock:sorted(f.b.companyId,second)});
 },240_000);

 it('unlocking asks for the permission in the company of every chosen date, and one that is missing leaves all of them closed',async()=>{
  await closeNow(f.ctx,both());const closed=await storedRows(f.b.tenantId),ids=[first.employmentId,other.employmentId],ask=(ctx:SessionContext,employmentIds:string[])=>unlockAttendance(ctx,{employmentIds,...WEEK,reason:'Fictional reason'});
  await expect(ask(f.ctx,ids)).rejects.toEqual(refusal('permission'));
  const here=await personWith(f,'hr_admin',[f.b.companyId]);await grant('attendance.unlock','hr_admin',true,f.b.companyId);
  // The dates of the other company are not readable here: they are left out of what is unlocked, never unlocked on the way.
  expect(await storedRows(f.b.tenantId)).toEqual(closed);await expect(ask(here,[other.employmentId])).rejects.toEqual(refusal('nothing'));
  expect(await ask(here,ids)).toMatchObject({employees:1,days:5,nothingToUnlock:1});
  expect((await attendanceCloseStates(f.ctx,{employmentIds:ids,...WEEK})).get(other.employmentId)).toMatchObject({status:'closed',closed:5});
  // An HR administrator of both with the permission in one of them only.
  await closeNow(f.ctx,both());const again=await storedRows(f.b.tenantId);
  await expect(ask(f.ctx,ids)).rejects.toEqual(refusal('permission'));expect(await storedRows(f.b.tenantId)).toEqual(again);
  for(const reason of ['','   '])await expect(unlockAttendance(here,{employmentIds:[first.employmentId],...WEEK,reason})).rejects.toEqual(refusal('reason'));
  expect(await ask(f.ctx,[first.employmentId])).toMatchObject({employees:1,days:5});
  // The Super Admin keeps the right where the company has no answer of its own.
  expect(await ask(await personWith(f,'super_admin'),[other.employmentId])).toMatchObject({employees:1,days:5});
 },300_000);

 it('only the person who ran a check may read it, close from it or stop it',async()=>{
  const found=await checkClose(f.ctx,both()),colleague=await personWith(f,'hr_admin');expect(found.rows).toHaveLength(2);
  const kept=(ctx:SessionContext)=>withTenant(ctx,tx=>tx.execute(sql`select 1 from attendance_close_check`));
  expect(await kept(f.ctx)).toHaveLength(2);expect(await kept(colleague)).toHaveLength(0);
  await expect(readAttendanceCloseCheck(colleague,{checkId:found.checkId})).rejects.toThrow();
  await expect(startAttendanceClose(colleague,{checkId:found.checkId})).rejects.toEqual(refusal('check_expired'));await expect(stopAttendanceClose(colleague,found.checkId)).rejects.toThrow();
  expect(await statesOf(f.b.tenantId)).toEqual({});
 },240_000);

 it('a role taken away while the close runs ends it, and every date can be changed again',async()=>{
  const here=await personWith(f,'hr_admin',[f.b.companyId]),found=await checkClose(here,{companyIds:[f.b.companyId],...WEEK}),{jobId}=await startAttendanceClose(here,{checkId:found.checkId});
  let taken=false;
  const end=await jobToEnd(jobId,async()=>{if(!taken&&(await statesOf(f.b.tenantId)).closing){taken=true;await owner.db.delete(s.roleAssignment).where(eq(s.roleAssignment.appUserId,here.userId!));}});
  expect(taken).toBe(true);expect(end).toMatchObject({state:'failed',codes:['permission']});expect(await statesOf(f.b.tenantId)).toEqual({open:5});expect((await storedRows(f.b.tenantId)).attendance_close_result).toEqual([]);
  expect(await owner.db.update(s.attendance).set({lateMinutes:1}).where(eq(s.attendance.employmentId,first.employmentId)).returning({id:s.attendance.id})).toHaveLength(5);
 },240_000);
});

describe('77cc26d7 · who may read what was stored',()=>{
 it('payroll administrators read their companies; the employee, the manager and another customer read nothing of it',async()=>{
  // A closed month that says everything a close can store, in both companies.
  await closeNow(f.ctx,both());await unlockAttendance(await personWith(f,'super_admin'),{employmentIds:[first.employmentId,other.employmentId],from:may(8),to:may(8),reason:'Fictional reason'});
  const withLines=['attendance_close','attendance_close_event','attendance_close_line','attendance_close_result'];
  const expected=(...ids:string[])=>Object.fromEntries(TABLES.map(table=>[table,withLines.includes(table)?sorted(...ids):[]]));
  const ids=[first.employmentId,other.employmentId],daysFor=async(ctx:SessionContext)=>[...new Set((await storedCloseDays(ctx,{employmentIds:ids,...WEEK})).map(day=>day.employmentId))].sort();
  expect(await reads(f.ctx)).toEqual(expected(f.b.companyId,second));expect(await daysFor(f.ctx)).toEqual(sorted(...ids));
  for(const role of ['hr_admin','payroll_partner'] as const){
   const here=await personWith(f,role,[f.b.companyId]);expect(await reads(here),role).toEqual(expected(f.b.companyId));expect(await daysFor(here),role).toEqual([first.employmentId]);
   expect(await attendanceCloseHistory(here,{employmentId:other.employmentId,date:may(8)}),role).toEqual([]);
   expect((await attendanceCloseHistory(here,{employmentId:first.employmentId,date:may(8)})).map(entry=>entry.kind),role).toEqual(['closed','unlocked']);
  }
  // The manager of the first employee, and that employee.
  const boss=await worker(f,{ruleId:null,name:'Fictional manager'});
  await owner.db.insert(s.reportingLine).values({tenantId:f.b.tenantId,subordinateEmploymentId:first.employmentId,managerEmploymentId:boss.employmentId,lineType:'administrative',validFrom:'2026-01-01',reason:'Fictional line'});
  const manager=await personWith(f,'manager',[null],boss.personId),self=await personWith(f,'employee',[null],first.personId);
  for(const [name,person] of [['manager',manager],['employee',self]] as const){
   expect(await reads(person),name).toEqual(expected());expect(await daysFor(person),name).toEqual([]);expect(await attendanceCloseHistory(person,{employmentId:first.employmentId,date:may(8)}),name).toEqual([]);
   // That a date is closed is no secret: whoever sees the employee is told so, and never told that a closed date is open. Who unlocked one is, and when it was closed.
   expect(Object.fromEntries(await attendanceCloseStates(person,{employmentIds:ids,from:may(4),to:may(7)})),name).toEqual({[first.employmentId]:{employmentId:first.employmentId,status:'closed',days:4,closed:4,unlocked:0,closing:0,...NOTHING_WAITS,closedOn:null,until:may(7)}});
   expect((await attendanceCloseStates(person,{employmentIds:ids,...WEEK})).get(first.employmentId),name).toMatchObject({status:'open',days:5,closed:4,unlocked:0});
  }
  const elsewhere=await seedBase(),stranger=await entitledCtx(elsewhere);
  expect(await reads(stranger)).toEqual(expected());expect(await daysFor(stranger)).toEqual([]);expect(await attendanceCloseStates(stranger,{employmentIds:ids,...WEEK})).toEqual(new Map());
  expect(await withTenant(stranger,tx=>tx.execute(sql`select * from app.attendance_closed_days(${`{${ids.join(',')}}`}::uuid[],${may(1)}::date,${may(31)}::date)`))).toHaveLength(0);
 },300_000);

 it('a date closed by the former company counts as closed for the new one as well',async()=>{
  await owner.client.begin(async tx=>{await tx`set local session_replication_role = replica`;await tx`update employment set company_id=${second}::uuid where id=${first.employmentId}::uuid`;});await lockDates(f,first.employmentId,[may(5)]);
  // As it was before the transfer: the date before belongs to the first company.
  await owner.client.begin(async tx=>{await tx`set local session_replication_role = replica`;await tx`insert into attendance_close(tenant_id,employment_id,attendance_date,company_id,state,revision,job_id,closed_by,closed_at)
    select tenant_id,employment_id,${may(4)}::date,${f.b.companyId}::uuid,state,revision,job_id,closed_by,closed_at from attendance_close where employment_id=${first.employmentId}::uuid`;});
  const now=await personWith(f,'hr_admin',[second]);expect((await attendanceCloseStates(now,{employmentIds:[first.employmentId],from:may(4),to:may(5)})).get(first.employmentId)).toMatchObject({status:'closed',days:2,closed:2});
  await openDates(first.employmentId);expect((await attendanceCloseStates(now,{employmentIds:[first.employmentId],from:may(4),to:may(5)})).get(first.employmentId)).toMatchObject({status:'unlocked',closed:0,unlocked:1});
 },120_000);
});

describe('77cc26d7 · the database keeps the rows, whoever asks',()=>{
 it('no stored result can be changed or removed, and nobody writes for a company or a person that is not theirs',async()=>{
  await closeNow(f.ctx,both());const closed=await storedRows(f.b.tenantId),here=await personWith(f,'hr_admin',[f.b.companyId]),payroll=await personWith(f,'payroll_partner');
  const failure=async(ctx:SessionContext,statement:ReturnType<typeof sql>)=>{try{await withTenant(ctx,tx=>tx.execute(statement));return null;}catch(error){return {code:pgSqlState(error),constraint:pgErrorDetail(error)?.constraint??null};}};
  // No grant at all.
  for(const table of TABLES)expect(await failure(f.ctx,sql`delete from ${sql.identifier(table)}`),`delete ${table}`).toMatchObject({code:'42501'});
  for(const statement of [sql`update attendance_close_result set late_in=0`,sql`update attendance_close_line set quantity='1'`,sql`update attendance_close_event set reason='x'`,sql`update attendance_close_allowance set amount=1`])expect(await failure(f.ctx,statement)).toMatchObject({code:'42501'});
  // A state that no close and no unlock makes.
  for(const statement of [sql`update attendance_close set state='open'`,sql`update attendance_close set revision=revision+1`,sql`update attendance_close set attendance_date=attendance_date+30`,sql`update attendance_close set state='unlocked'`])
   expect(await failure(f.ctx,statement)).toMatchObject({code:'23514',constraint:'attendance_close_transition'});
  const row=(companyId:string,employmentId:string,date:string)=>sql`insert into attendance_close(tenant_id,employment_id,attendance_date,company_id,state,job_id) values(${f.b.tenantId}::uuid,${employmentId}::uuid,${date}::date,${companyId}::uuid,'closing',gen_random_uuid())`;
  expect(await failure(here,row(second,other.employmentId,may(20)))).toMatchObject({code:'42501'});expect(await failure(payroll,row(f.b.companyId,first.employmentId,may(20)))).toMatchObject({code:'42501'});
  // A close says who made it, and a note of changed leave is written by the one function that checks it.
  const event=(kind:string,actor:string)=>sql`insert into attendance_close_event(tenant_id,employment_id,attendance_date,company_id,kind,revision,job_id,reason,actor_user_id) select tenant_id,employment_id,attendance_date,company_id,${kind},revision,job_id,'Fictional',${actor}::uuid from attendance_close limit 1`;
  expect(await failure(f.ctx,event('unlocked',here.userId!))).toMatchObject({code:'42501'});expect(await failure(f.ctx,event('leave_changed',f.b.adminUserId))).toMatchObject({code:expect.stringMatching(/^(42501|23514)$/)});
  // A person who may not write changes nothing and is told nothing.
  expect(await withTenant(here,tx=>tx.execute(sql`update attendance_close set state='unlocked',unlock_reason='x',unlocked_by=${here.userId!}::uuid where company_id=${second}::uuid returning 1`))).toHaveLength(0);
  expect(await withTenant(payroll,tx=>tx.execute(sql`update attendance_close set state='unlocked',unlock_reason='x',unlocked_by=${payroll.userId!}::uuid returning 1`))).toHaveLength(0);
  expect(await storedRows(f.b.tenantId)).toEqual(closed);
 },240_000);
});
