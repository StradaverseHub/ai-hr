/** Board b0cdd1da — OT Claimable Condition: which template decides for an employee and a date, on a real database under row security.
 *
 *  - HR's order decides; an inactive or deleted template is skipped; no match leaves both allowed;
 *  - the company, the filters, the shift, the Schedule Group and the salary are those of the overtime date, and all must match;
 *  - both ends of a salary range are inside; no salary on record and another currency never match a range;
 *  - D3: Replacement Leave Only keeps Overtime Pay for whoever the overtime law may protect, whoever asks;
 *  - it fails closed: somebody who may not ask, and records that cannot be read, get an error and never "both allowed";
 *  - nobody but HR reads a template, a range or a decision, and the salary reader answers for a saved version in force only. */
import {randomUUID} from 'node:crypto';
import {and,eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as s from '../db/schema';
import {assignShift,setRestDay} from '../core/roster';
import {OvertimeClaimUnavailableError} from '../lib/overtime-claim';
import {pgSqlState} from '../lib/db-error';
import {countryPacks} from '../localization/registry';
import {deleteOvertimeClaimTemplate,ensureStandardRule,moveOvertimeClaimTemplate,setOvertimeClaimTemplateActive} from '../packs/attendance/service';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,setModule,type Base} from './harness';
import {seedAttendanceSubmissionBase} from './helpers/attendance-submission-fixture';
import {actor,day,reports,shifts,worker,type Actor} from './helpers/overtime-application-fixture';
import {claimsOf,entitlementOf,otherCompany,salary,template} from './helpers/overtime-claim-fixture';

let b:Base,hr:SessionContext,me:Actor,kit:Awaited<ReturnType<typeof shifts>>;
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{await resetDb();b=await seedAttendanceSubmissionBase();await setModule(b.tenantId,'attendance','active');hr=adminCtx(b);kit=await shifts(b);me=await worker(b,'Fictional claimant',kit.day.id);});
const DATE=day(10);
const mine=(date=DATE)=>entitlementOf(me.ctx,me.employmentId,date);

describe('the order',()=>{
 it('without a template both may be claimed, and an inactive one changes nothing',async()=>{
  const free={entitlement:'both',payKept:false,versionId:null,shiftId:null,scheduleGroupId:null};
  expect((await claimsOf(me.ctx,me.employmentId,DATE)).get(DATE)).toEqual(free);
  await template(hr,{active:false});
  expect((await claimsOf(me.ctx,me.employmentId,DATE)).get(DATE)).toEqual(free);
 },60_000);
 it('the first active template that matches decides: moved, switched off and deleted ones follow at once',async()=>{
  const first=await template(hr,{entitlement:'none'}),second=await template(hr,{entitlement:'pay'});
  expect(await mine()).toBe('none');
  await moveOvertimeClaimTemplate(hr,{id:second.id,neighbourId:first.id,up:true});
  expect((await claimsOf(me.ctx,me.employmentId,DATE)).get(DATE)).toMatchObject({entitlement:'pay',versionId:second.versionId});
  await setOvertimeClaimTemplateActive(hr,{...second,active:false});
  expect(await mine()).toBe('none');
  await deleteOvertimeClaimTemplate(hr,first);
  expect(await mine()).toBe('both');
 },60_000);
 it('every chosen condition must match; the next template is asked when one does not',async()=>{
  const both=await template(hr,{entitlement:'none',criteria:{departmentIds:[b.deptA],employmentTypes:['part_time']}});
  await template(hr,{entitlement:'pay',criteria:{departmentIds:[b.deptA]}});
  expect(await mine()).toBe('pay');
  await owner.db.update(s.assignment).set({employmentType:'part_time'}).where(eq(s.assignment.employmentId,me.employmentId));
  expect((await claimsOf(me.ctx,me.employmentId,DATE)).get(DATE)).toMatchObject({entitlement:'none',versionId:both.versionId});
  const elsewhere=await worker(b,'Fictional other department',kit.day.id,{departmentId:b.deptB});
  expect(await entitlementOf(elsewhere.ctx,elsewhere.employmentId,DATE)).toBe('both');
 },60_000);
});

describe('the records of the overtime date',()=>{
 it('a transfer between companies inside the range: each date follows the company and the department of that date',async()=>{
  const second=await otherCompany(b),from=day(12);
  // First in the list, so that a department counted on the day it ended would decide the day of the transfer.
  await template(hr,{entitlement:'pay',criteria:{departmentIds:[b.deptA]}});
  await template(hr,{entitlement:'none',allCompanies:false,companyIds:[second.companyId]});
  // The transfer as the dated record holds it: closed for the first company, open for the second from that day.
  const [open]=await owner.db.update(s.assignment).set({validTo:from}).where(and(eq(s.assignment.employmentId,me.employmentId),sql`${s.assignment.validTo} is null`)).returning();
  await owner.db.insert(s.assignment).values({tenantId:b.tenantId,employmentId:me.employmentId,companyId:second.companyId,departmentId:second.departmentId,employmentType:'full_time',validFrom:from});
  await owner.db.update(s.employment).set({companyId:second.companyId}).where(eq(s.employment.id,me.employmentId));
  expect(open.companyId).toBe(b.companyId);
  const claims=await claimsOf(me.ctx,me.employmentId,day(11),day(12),day(13));
  expect([day(11),day(12),day(13)].map(date=>claims.get(date)?.entitlement)).toEqual(['pay','none','none']);
 },60_000);
 it('the shift of the date decides, the usual shift on a rest day, and the Schedule Group is the employee\'s own or the shift\'s',async()=>{
  await ensureStandardRule(hr);
  const [group]=await withTenant(hr,tx=>tx.insert(s.attendanceRule).values({tenantId:b.tenantId,name:'Fictional night group'}).returning());
  await withTenant(hr,tx=>tx.update(s.attendanceRule).set({dutyRosterControl:true}));
  const night=await kit.make('NIGHT','20:00','23:00',{ruleId:group.id});
  await template(hr,{entitlement:'none',shiftIds:[night.id]});
  await template(hr,{entitlement:'pay',scheduleGroupIds:[group.id]});
  await assignShift(hr,{employmentId:me.employmentId,shiftDate:day(11),shiftId:night.id});
  await setRestDay(hr,{employmentId:me.employmentId,shiftDate:day(12)});
  const claims=await claimsOf(me.ctx,me.employmentId,DATE,day(11),day(12));
  expect(claims.get(DATE)).toMatchObject({entitlement:'both',shiftId:kit.day.id});
  expect(claims.get(day(11))).toMatchObject({entitlement:'none',shiftId:night.id,scheduleGroupId:group.id});
  expect(claims.get(day(12)),'a rest day follows the usual shift').toMatchObject({entitlement:'both',shiftId:kit.day.id});
  await owner.db.update(s.employment).set({attendanceRuleId:group.id}).where(eq(s.employment.id,me.employmentId));
  const grouped=await claimsOf(me.ctx,me.employmentId,DATE,day(12));
  expect([DATE,day(12)].map(date=>grouped.get(date)?.entitlement)).toEqual(['pay','pay']);
 },60_000);
});

describe('the salary range',()=>{
 const range=(from:string,to:string,more={})=>template(hr,{entitlement:'none',salaryFrom:from,salaryTo:to,...more});
 it('includes both ends to the sen, and leaves out who is one sen outside',async()=>{
  await range('3,500.00','5000');
  const people=await Promise.all([3499.99,3500,5000,5000.01].map(async amount=>{const who=await worker(b,`Fictional paid ${amount}`,kit.day.id);await salary(b,who,amount);return who;}));
  const answers:unknown[]=[];
  for(const who of people)answers.push(await entitlementOf(who.ctx,who.employmentId,DATE));
  expect(answers).toEqual(['both','none','none','both']);
 },60_000);
 it('reads the salary of the date, without allowances; no salary and another currency never match',async()=>{
  await range('5000','');
  expect(await mine(),'no salary on record').toBe('both');
  await salary(b,me,4800,'2020-01-01',{monthlyAllowance:900});
  expect(await mine(),'the allowance is not counted').toBe('both');
  await salary(b,me,5200,day(11));
  const claims=await claimsOf(me.ctx,me.employmentId,DATE,day(11));
  expect([DATE,day(11)].map(date=>claims.get(date)?.entitlement)).toEqual(['both','none']);
  const abroad=await worker(b,'Fictional paid in dollars',kit.day.id);
  await salary(b,abroad,9000,'2020-01-01',{currency:'SGD'});
  expect(await entitlementOf(abroad.ctx,abroad.employmentId,DATE)).toBe('both');
 },60_000);
 it('compares daily and hourly paid employees by the monthly amount that is kept',async()=>{
  await range('2600','2600');
  const daily=await worker(b,'Fictional daily paid',kit.day.id),hourly=await worker(b,'Fictional hourly paid',kit.day.id);
  await salary(b,daily,2600,'2020-01-01',{payMode:'daily',rateAmount:100});
  await salary(b,hourly,2599.99,'2020-01-01',{payMode:'hourly',rateAmount:12.5});
  expect([await entitlementOf(daily.ctx,daily.employmentId,DATE),await entitlementOf(hourly.ctx,hourly.employmentId,DATE)]).toEqual(['none','both']);
 },60_000);
});

describe('Replacement Leave Only and the overtime law (D3)',()=>{
 const kept=async(ctx=me.ctx,date=DATE)=>(await claimsOf(ctx,me.employmentId,date)).get(date)?.payKept;
 beforeEach(async()=>{await template(hr,{entitlement:'leave'});});
 it('keeps the pay with no salary, at the limit, and when only the allowance is missing to pass it; takes it above the limit',async()=>{
  expect(await kept(),'no salary on record').toBe(true);
  await salary(b,me,4000);
  expect(await kept(),'exactly the limit').toBe(true);
  await salary(b,me,3900,day(-20),{monthlyAllowance:100.01});
  expect(await kept(),'wages above the limit').toBe(false);
 },60_000);
 it('both the salary of the date and the current one must be above the limit',async()=>{
  await salary(b,me,3000);await salary(b,me,6000,day(20));
  expect(await kept(),'the date still has the low salary').toBe(true);
  expect(await kept(me.ctx,day(20))).toBe(false);
 },60_000);
 it('a salary in another currency keeps the pay whatever its number, on the date or now; only ringgit above the limit takes it',async()=>{
  const later=day(20);
  for(const [name,rows,expected] of [
   ['foreign, number below the limit',[[3000,'2020-01-01','THB']],true],['foreign, number above the limit',[[20_000,'2020-01-01','THB']],true],
   ['ringgit at the limit',[[4000,'2020-01-01','MYR']],true],['ringgit above the limit',[[4000.01,'2020-01-01','MYR']],false],
   ['ringgit on the date, foreign now',[[9000,'2020-01-01','MYR'],[20_000,later,'THB']],true],['foreign on the date, ringgit now',[[20_000,'2020-01-01','THB'],[9000,later,'MYR']],true],
  ] as [string,[number,string,string][],boolean][]){
   const who=await worker(b,`Fictional ${name}`,kit.day.id);
   for(const [amount,from,currency] of rows)await salary(b,who,amount,from,{currency});
   expect((await claimsOf(who.ctx,who.employmentId,DATE)).get(DATE)?.payKept,name).toBe(expected);
  }
  // The limit is the law's. A Malaysian company kept in another currency does not turn it into that currency.
  await owner.db.update(s.company).set({currency:'THB'}).where(eq(s.company.id,b.companyId));
  const abroad=await worker(b,'Fictional company in another currency',kit.day.id);await salary(b,abroad,20_000,'2020-01-01',{currency:'THB'});
  expect((await claimsOf(abroad.ctx,abroad.employmentId,DATE)).get(DATE)?.payKept).toBe(true);
  expect(countryPacks().map(pack=>pack.payroll.overtimeCeilingCurrency),'10780 knows the ceilings of these packs').toEqual(['MYR']);
 },120_000);
 it('a figure that is not a limit published for Malaysia keeps the pay, so asking with one tells nothing',async()=>{
  await salary(b,me,9000);
  const asked=()=>withTenant(me.ctx,async tx=>Array.from(await tx.execute<{keeps:boolean}>(sql`select k.keeps from app.overtime_claim_keeps_pay(${me.employmentId}::uuid,array[100]::numeric[],array[${DATE}]::date[]) k`)));
  const publish=(country:string)=>owner.db.insert(s.statutoryComponentOverride).values({tenantId:b.tenantId,country,body:'ot',version:`fictional-${country}`,effectiveFrom:'2020-01-01',data:{wageCeiling:100}});
  expect(await asked(),'published nowhere').toEqual([{keeps:true}]);
  await publish('SG');expect(await asked(),'published for another country').toEqual([{keeps:true}]);
  await publish('MY');expect(await asked(),'published for Malaysia').toEqual([{keeps:false}]);
 },60_000);
 it('gives HR, the superior and an indirect superior the employee\'s own answer, for a protected and an unprotected employee',async()=>{
  const direct=await actor(b,'Fictional superior',{role:'manager'}),indirect=await actor(b,'Fictional superior above',{role:'manager'});
  await reports(b,me,direct);await reports(b,direct,indirect);
  for(const [amount,expected] of [[2000,true],[9000,false]] as const){
   await salary(b,me,amount,amount===2000?'2020-01-01':day(-5));
   expect([await kept(),await kept(hr),await kept(direct.ctx),await kept(indirect.ctx)],String(amount)).toEqual([expected,expected,expected,expected]);
  }
 },60_000);
});

describe('it fails closed',()=>{
 it('a stranger, a colleague and an unrelated manager get an error, with and without a template',async()=>{
  const colleague=await worker(b,'Fictional colleague',kit.day.id),manager=await actor(b,'Fictional unrelated manager',{role:'manager'});
  for(const step of ['no template','a template']){
   if(step==='a template')await template(hr,{entitlement:'both'});
   for(const who of [colleague,manager])await expect(claimsOf(who.ctx,me.employmentId,DATE),`${who.name}, ${step}`).rejects.toBeInstanceOf(OvertimeClaimUnavailableError);
  }
 },60_000);
 it('a date without an employer has no answer once a template is on, and a missing assignment is an error',async()=>{
  const before='2019-12-30';
  await template(hr,{entitlement:'both'});
  expect((await claimsOf(me.ctx,me.employmentId,before)).has(before)).toBe(false);
  await owner.db.delete(s.assignment).where(eq(s.assignment.employmentId,me.employmentId));
  const outcome=await claimsOf(me.ctx,me.employmentId,DATE).then(claims=>claims.get(DATE)??'no answer',error=>error);
  expect(outcome==='no answer'||outcome instanceof OvertimeClaimUnavailableError,String(outcome)).toBe(true);
 },60_000);
});

describe('what the person who applies can find out',()=>{
 const raw=<T extends Record<string,unknown>>(ctx:SessionContext,query:ReturnType<typeof sql>)=>withTenant(ctx,async tx=>Array.from(await tx.execute<T>(query)));
 const state=(work:Promise<unknown>)=>work.then(()=>'answered',error=>pgSqlState(error)??String(error));
 it('no template, version, range or decision is readable to an employee or a manager',async()=>{
  const manager=await actor(b,'Fictional reading manager',{role:'manager'});await reports(b,me,manager);await salary(b,me,9000);
  await template(hr,{entitlement:'pay',salaryFrom:'5000'});
  for(const who of [me,manager])for(const table of ['overtime_claim_template','overtime_claim_template_version','overtime_claim_version_salary','overtime_claim_decision'])
   expect(await raw(who.ctx,sql`select * from ${sql.raw(table)}`),`${who.name} ${table}`).toEqual([]);
  // What the reader hands to a submission carries no name, no code and no figure.
  const [candidate]=await raw(me.ctx,sql`select * from app.overtime_claim_candidates(${me.employmentId}::uuid,${b.companyId}::uuid)`);
  expect(Object.keys(candidate).sort()).toEqual(['criteria','entitlement','has_salary_range','place','schedule_group_ids','shift_ids','version_id']);
 },60_000);
 it('the salary reader answers for a saved version in force only, so trying figures finds nothing',async()=>{
  await salary(b,me,9000);
  const on=await template(hr,{salaryFrom:'5000'}),off=await template(hr,{salaryFrom:'8000',active:false});
  const asked=(id:string)=>raw(me.ctx,sql`select matches from app.overtime_claim_salary_matches(${me.employmentId}::uuid,array[${id}]::uuid[],array[${DATE}]::date[])`);
  expect(await asked(on.versionId)).toEqual([{matches:true}]);
  expect(await asked(off.versionId)).toEqual([]);expect(await asked(randomUUID())).toEqual([]);
  expect(await state(raw(me.ctx,sql`select app.overtime_claim_subject(${me.employmentId}::uuid)`))).toBe('42501');
 },60_000);
 it('nobody asks for a company that was never the employee\'s, nor for another employee',async()=>{
  const second=await otherCompany(b),colleague=await worker(b,'Fictional probed colleague',kit.day.id);
  expect(await state(raw(me.ctx,sql`select * from app.overtime_claim_candidates(${me.employmentId}::uuid,${second.companyId}::uuid)`))).toBe('42501');
  for(const call of [sql`app.overtime_claim_candidates(${colleague.employmentId}::uuid,${b.companyId}::uuid)`,sql`app.overtime_claim_salary_matches(${colleague.employmentId}::uuid,'{}'::uuid[],'{}'::date[])`,
   sql`app.overtime_claim_keeps_pay(${colleague.employmentId}::uuid,array[4000]::numeric[],array[${DATE}]::date[])`])
   expect(await state(raw(me.ctx,sql`select * from ${call}`))).toBe('42501');
 },60_000);
});
