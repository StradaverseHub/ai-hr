/**
 * Board cd72cebb (review, item 1) — when overtime days hold a payroll run, processing and closing name the employees and
 * dates, for every cause of the hold, with a limit and "and N more", and say which remedy fits which day. What holds a run is unchanged: the same days, inside
 * each employee's own overtime cut-off, with the same refusal code. Real PostgreSQL; all names are invented.
 */
import {randomUUID} from 'node:crypto';
import {eq} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {setCompensation} from '../core/comp';
import {hireEmployee} from '../core/org';
import {assignPolicy,closeBatch,createBatch,createPolicy,generatePayslips,readPayrollOvertimeCoverageTx} from '../packs/payroll/service';
import {createTranslator} from 'next-intl';
import {OVERTIME_HELD_ADDRESS_CHARS,OVERTIME_HELD_REMEDIES,OVERTIME_HELD_SHOWN,isOvertimeHeld,overtimeHeldAddressText,overtimeHeldMessage,overtimeHeldNames,overtimeHeldOf,overtimeHeldText,type OvertimeHeldDay,type OvertimeHeldRemedy,type OvertimeHeldSay} from '../lib/overtime-held';
import {closeAll,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';

let b:Base,ctx:SessionContext;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async()=>{await resetDb();b=await seedBase();ctx=await entitledCtx(b);await setModule(b.tenantId,'attendance','active');await setModule(b.tenantId,'payroll','active');});

const PERIOD='2026-05';
async function paid(name:string,code:string){
 const {employmentId}=await hireEmployee(ctx,{person:{fullName:name,primaryEmail:`${randomUUID()}@fixture.invalid`},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:'2025-01-01'});
 await owner.db.update(schema.employment).set({employeeCode:code}).where(eq(schema.employment.id,employmentId));
 await setCompensation(ctx,{employmentId,basicSalary:4000,monthlyAllowance:0,effectiveFrom:'2025-01-01'});
 return employmentId;
}
/** The mark the Attendance owner leaves on a day whose overtime it could not settle, whatever the cause. */
async function hold(employmentId:string,dates:string[]){
 await owner.db.insert(schema.attendance).values(dates.map(attendanceDate=>({tenantId:b.tenantId,employmentId,attendanceDate,status:'present' as const,
  calcTrace:{overtimePattern:{status:'refused',reason:'sourceUnavailable'}} as never})));
}
const refusal=async(run:Promise<unknown>)=>{
 const error=await run.then(()=>null,(e:unknown)=>e);
 if(!(error instanceof Error))throw new Error('expected a refusal');
 return error;
};

describe('a held payroll run says who and when',()=>{
 it('processing names each employee and date, and a day outside the employee\'s own cut-off holds nothing',async()=>{
  const [first,second,other]=[await paid('Fictional Held One','HELD01'),await paid('Fictional Held Two','HELD02'),await paid('Fictional Own Cut-off','HELD03')];
  await hold(first,[`${PERIOD}-12`,`${PERIOD}-04`]);
  await hold(second,[`${PERIOD}-12`]);
  // This employee's policy cuts overtime off on the 20th, so 25 May belongs to the next run.
  const policy=await createPolicy(ctx,{companyId:b.companyId,name:'Fictional early cut-off',policyType:'monthly',config:{cutOff:{mode:'custom',anchorDay:20}}});
  await assignPolicy(ctx,{employmentId:other,policyId:policy.id});
  await hold(other,[`${PERIOD}-25`]);
  const batch=await createBatch(ctx,{companyId:b.companyId,payPeriod:PERIOD});
  const error=await refusal(generatePayslips(ctx,{batchId:batch.batchId}));
  expect(error).toMatchObject({name:'OvertimePayrollError',code:'unavailable'});
  expect(overtimeHeldOf(error)).toEqual({more:0,days:[
   {employeeName:'Fictional Held One',employeeCode:'HELD01',date:`${PERIOD}-04`,remedies:['clock']},
   {employeeName:'Fictional Held One',employeeCode:'HELD01',date:`${PERIOD}-12`,remedies:['clock']},
   {employeeName:'Fictional Held Two',employeeCode:'HELD02',date:`${PERIOD}-12`,remedies:['clock']}]});
  // These days have no clock times at all, so the one remedy that fits is said, and no other.
  expect(error.message).toBe('Payroll cannot use the overtime of 3 days yet. The clock times are missing, were entered by HR or came from a file: Fictional Held One (HELD01) 04-May-2026, Fictional Held One (HELD01) 12-May-2026, Fictional Held Two (HELD02) 12-May-2026. The overtime calculation cannot use them yet. If the day is still being worked, wait for the clock-out. If the employee’s own clock times were complete, restore them. Otherwise, if at least 1 minute of overtime was worked and that day’s Overtime Setting pays Actual Hours and still allows backdated overtime without clocking, remove the clock times and use Record unclocked work. Then try again.');
  expect((await owner.db.select().from(schema.payslip).where(eq(schema.payslip.batchId,batch.batchId)))).toHaveLength(0);
 });

 it('closing names them too, with a limit and "and N more", and leaves the run open',async()=>{
  const employmentId=await paid('Fictional Late Hold','HELD09');
  const batch=await createBatch(ctx,{companyId:b.companyId,payPeriod:PERIOD});
  await generatePayslips(ctx,{batchId:batch.batchId});
  const dates=Array.from({length:OVERTIME_HELD_SHOWN+3},(_,i)=>`${PERIOD}-${String(i+1).padStart(2,'0')}`);
  await hold(employmentId,dates);
  const error=await refusal(closeBatch(ctx,{batchId:batch.batchId}));
  expect(error).toMatchObject({name:'OvertimePayrollError',code:'unavailable'});
  expect(overtimeHeldOf(error)).toMatchObject({more:3});
  expect(overtimeHeldOf(error)!.days.map(d=>d.date)).toEqual(dates.slice(0,OVERTIME_HELD_SHOWN));
  expect(error.message).toContain('Fictional Late Hold (HELD09) 10-May-2026.');
  expect(error.message).toContain('For 3 more days: decide any waiting overtime request, or withdraw any approved overtime plan made under an earlier Overtime Setting or company. If neither applies and the clock times are the employee’s own, open the day in Attendance Records and save it with a reason: that counts it again.');
  expect(error.message).not.toContain('11-May-2026');
  expect((await owner.db.select({status:schema.payrollBatch.status}).from(schema.payrollBatch).where(eq(schema.payrollBatch.id,batch.batchId)))[0].status).toBe('processed');
 });

 it('reading coverage without refusing still returns every held day, and names nobody to a reader without payroll authority',async()=>{
  const employmentId=await paid('Fictional Reader Case','HELD20');
  await hold(employmentId,[`${PERIOD}-06`]);
  const p={companyId:b.companyId,from:`${PERIOD}-01`,to:`${PERIOD}-31`,employmentIds:[employmentId],payPeriod:PERIOD};
  expect((await withTenant(ctx,tx=>readPayrollOvertimeCoverageTx(tx,ctx,{...p,refuseUnresolved:'collect'}))).held).toEqual([{employmentId,date:`${PERIOD}-06`}]);
  const [user]=await owner.db.insert(schema.appUser).values({tenantId:b.tenantId,workosUserId:randomUUID()}).returning({id:schema.appUser.id});
  await owner.db.insert(schema.roleAssignment).values({tenantId:b.tenantId,appUserId:user.id,companyId:b.companyId,role:'employee'});
  const outsider:SessionContext={tenantId:b.tenantId,userId:user.id,grants:[{role:'employee',companyId:b.companyId}],entitlements:ctx.entitlements};
  const error=await refusal(withTenant(outsider,tx=>readPayrollOvertimeCoverageTx(tx,outsider,{...p,refuseUnresolved:true})));
  expect(error).toMatchObject({code:'permission'});
  expect(error.message).not.toContain('Fictional');
 });
});

describe('the sentence',()=>{
 const held=(name:string,date:string,remedies?:OvertimeHeldRemedy[]):OvertimeHeldDay=>({employeeName:name,employeeCode:null,date,...(remedies?{remedies}:{})});
 it('counts one day, falls back to the code alone, names every remedy when the cause is not known, and still reads when nobody can be named',()=>{
  expect(overtimeHeldMessage({days:[{employeeName:'HELD30',employeeCode:'HELD30',date:'2026-05-01'}],more:0}))
   .toBe('Payroll cannot use the overtime of 1 day yet. For HELD30 01-May-2026: decide any waiting overtime request, or withdraw any approved overtime plan made under an earlier Overtime Setting or company. If neither applies and the clock times are the employee’s own, open the day in Attendance Records and save it with a reason: that counts it again. Then try again.');
  expect(overtimeHeldNames({days:[{employeeName:'Fictional Codeless',employeeCode:null,date:'2026-05-01'}]})).toBe('Fictional Codeless 01-May-2026');
  expect(overtimeHeldMessage({days:[],more:2})).toContain('the overtime of 2 days yet. For 2 more days: decide');
 });
 it('says each remedy with the days it fits, a day with two causes under both',()=>{
  const text=overtimeHeldMessage({more:0,days:[held('Fictional Waiting','2026-05-01',['decide']),held('Fictional Outdated','2026-05-02',['withdraw']),held('Fictional Both','2026-05-03',['withdraw','clock']),held('Fictional Unknown','2026-05-04')]});
  expect(text).toBe('Payroll cannot use the overtime of 4 days yet. Decide the waiting overtime request: Fictional Waiting 01-May-2026. '
   +'Withdraw the approved overtime plan made under an earlier Overtime Setting or company: Fictional Outdated 02-May-2026, Fictional Both 03-May-2026. Its overtime is then paid only after a new overtime request is approved. '
   +'The clock times are missing, were entered by HR or came from a file: Fictional Both 03-May-2026. The overtime calculation cannot use them yet. If the day is still being worked, wait for the clock-out. If the employee’s own clock times were complete, restore them. Otherwise, if at least 1 minute of overtime was worked and that day’s Overtime Setting pays Actual Hours and still allows backdated overtime without clocking, remove the clock times and use Record unclocked work. For Fictional Unknown 04-May-2026: decide any waiting overtime request, or withdraw any approved overtime plan made under an earlier Overtime Setting or company. If neither applies and the clock times are the employee’s own, open the day in Attendance Records and save it with a reason: that counts it again. Then try again.');
 });
 it('says of a day longer than the last range of its pattern what frees it, and what a changed pattern does not do',()=>{
  expect(overtimeHeldMessage({more:0,days:[held('Fictional Long Day','2026-05-06',['range'])]})).toBe('Payroll cannot use the overtime of 1 day yet. The overtime is longer than the last range of the Overtime Pattern: Fictional Long Day 06-May-2026. '
   +'If the approved overtime is wrong, withdraw it and approve a new request. In Overtime Patterns, leave the last “To” blank so that later days are counted; a changed pattern starts today at the earliest and does not change an earlier day. Then try again.');
 });
 it('says of a day clocked under the earlier company only what still frees it: the transfer itself',()=>{
  expect(overtimeHeldMessage({more:0,days:[held('Fictional Moved','2026-05-05',['moved'])]})).toBe('Payroll cannot use the overtime of 1 day yet. In Employment History, change the transfer’s Effective Date to a later day, or roll the transfer back: Fictional Moved 05-May-2026. '
   +'This attendance was recorded under the earlier company, and Payroll cannot use its overtime while the transfer starts on or before that date. Then try again.');
 });
 it('refuses a stored day whose remedy is not one of ours',()=>{
  expect(isOvertimeHeld({days:[held('Fictional','2026-05-01',['withdraw'])],more:0})).toBe(true);
  expect(isOvertimeHeld({days:[{...held('Fictional','2026-05-01'),remedies:['pay']}],more:0})).toBe(false);
 });

 const LOCALES=['en','ms','zh','ta','th','vi'] as const;
 it.each(LOCALES)('%s: the close and the process text say each remedy with its days, and leave no placeholder',async locale=>{
  const t=createTranslator({locale,messages:(await import(`../messages/${locale}.json`)).default,namespace:'payroll.overtimeHeld'}),say:OvertimeHeldSay=(key,values)=>t(key,values);
  const days=[held('Fictional Waiting','2026-05-01',['decide']),held('Fictional Outdated','2026-05-02',['withdraw']),held('Fictional Missing','2026-05-03',['clock']),held('Fictional Moved','2026-05-05',['moved']),held('Fictional Long Day','2026-05-06',['range']),held('Fictional Unknown','2026-05-04')];
  for(const doing of ['close','process'] as const){
   const text=overtimeHeldText({days,more:7},doing,say);
   for(const key of OVERTIME_HELD_REMEDIES)expect(text,key).toContain(t(key,{names:overtimeHeldNames({days:days.filter(d=>d.remedies?.[0]===key)})}));
   expect(text).toContain(t(doing,{n:13}));expect(text).toContain('Fictional Unknown 04-May-2026'+t('andMore',{n:7}));
   expect(text).not.toMatch(/[{}]|payroll\.overtimeHeld/);
  }
 });
 it.each(LOCALES)('%s: the close refusal fits a web address however long the names are, and counts the days it leaves out',async locale=>{
  const t=createTranslator({locale,messages:(await import(`../messages/${locale}.json`)).default,namespace:'payroll.overtimeHeld'}),say:OvertimeHeldSay=(key,values)=>t(key,values);
  const days=Array.from({length:OVERTIME_HELD_SHOWN},(_,i)=>held('名'.repeat(110)+i,`2026-05-${String(i+1).padStart(2,'0')}`,[OVERTIME_HELD_REMEDIES[i%OVERTIME_HELD_REMEDIES.length]]));
  const text=overtimeHeldAddressText({days,more:5},'close',say);
  expect(encodeURIComponent(text).length).toBeLessThanOrEqual(OVERTIME_HELD_ADDRESS_CHARS);
  expect(text).toContain(t('close',{n:OVERTIME_HELD_SHOWN+5}));
  // One day with an ordinary name keeps its own remedy, whichever it is.
  for(const remedy of OVERTIME_HELD_REMEDIES){
   const short=[held('Fictional Short','2026-05-01',[remedy])];
   expect(overtimeHeldAddressText({days:short,more:0},'close',say),remedy).toBe(overtimeHeldText({days:short,more:0},'close',say));
  }
 });
});
