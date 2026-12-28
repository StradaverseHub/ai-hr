/** Board 9f9e4adb — Attendance > Settings > Schedule > Attendance: Payroll Deduction, Absent Deduction and the start date, saved
 * through the section's own form post. The database compares the day of a save with its own calendar, so the days here are read
 * from the HR date owner when they are used and nothing is pinned. All names are invented. */
import {randomUUID} from 'node:crypto';
import {and,asc,eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown}));
vi.mock('next/headers',()=>({headers:async()=>new Headers({'x-pathname':'/admin/attendance/schedule'}),cookies:async()=>({get:()=>undefined,getAll:()=>[],has:()=>false,set:()=>undefined})}));
vi.mock('next/cache',async importOriginal=>({...await importOriginal<typeof import('next/cache')>(),revalidatePath:vi.fn()}));
vi.mock('next/navigation',async importOriginal=>({...await importOriginal<typeof import('next/navigation')>(),
 redirect:vi.fn((url:string)=>{throw Object.assign(new Error(`NEXT_REDIRECT ${url}`),{digest:`NEXT_REDIRECT;replace;${url};303;`});})}));
vi.mock('next-intl/server',async importOriginal=>({...await importOriginal<typeof import('next-intl/server')>(),getTranslations:async()=>(key:string,values?:Record<string,unknown>)=>values?key+' '+JSON.stringify(values):key}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));

import {withTenant,type SessionContext} from '../db/client';
import * as s from '../db/schema';
import {saveScheduleGroupAttendanceAction} from '../app/admin/attendance/schedule/actions';
import {addCalendarDays} from '../lib/hr-date-calendar';
import {addCalendarMonths,todayInKualaLumpur} from '../lib/hr-date';
import {PayComponentInUseError,archivePayComponent,deletePayComponent} from '../core/pay-components';
import {attendanceDeductionSettings} from '../packs/attendance/service';
import {closeAll,createAppUser,entitledCtx,migrateTestDb,owner,setSetting} from './harness';
import {daysItem,deductionBase,deductionItem,group,minutesItem,type Deductions} from './helpers/attendance-deduction-fixture';

let f:Deductions,late:string,days:string,ruleId:string;
const day=(offset:number)=>addCalendarDays(todayInKualaLumpur(),offset);
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{f=await deductionBase();late=await minutesItem(f);days=await daysItem(f);ruleId=await group(f,'Fictional office hours',{late:5});state.session=f.ctx;},120_000);

const view=(as:SessionContext=f.ctx)=>attendanceDeductionSettings(as,ruleId);
const stored=()=>owner.db.select().from(s.attendanceDeductionRevision).where(eq(s.attendanceDeductionRevision.ruleId,ruleId)).orderBy(asc(s.attendanceDeductionRevision.ordinal));
const rule=async()=>(await owner.db.select().from(s.attendanceRule).where(eq(s.attendanceRule.id,ruleId)))[0];
type Form={payrollDeductionItem?:string;payrollDeductionMethod?:string;payrollDeductionAbsent?:string;payrollDeductionAbsentItem?:string;payrollDeductionFrom?:string;payrollDeductionRevision?:string};
/** Posts the section and answers with the message of a refusal, or null when it was saved. */
async function post(form:Form,over:Record<string,string>={}):Promise<string|null>{
 const fd=new FormData();for(const [key,value] of Object.entries({ruleId,payrollDeductionEditor:'1',payrollDeductionRevision:(await view()).latest?.id??'',payrollDeductionItem:'',payrollDeductionMethod:'',payrollDeductionAbsentItem:'',payrollDeductionFrom:day(0),...form,...over}))fd.set(key,value);
 try{await saveScheduleGroupAttendanceAction(fd);}catch(error){const url=/^NEXT_REDIRECT (\S+)$/.exec((error as Error).message)?.[1];if(url)return new URL(url,'http://fixture.invalid').searchParams.get('error');throw error;}
 return null;
}
const both=(from=day(0)):Form=>({payrollDeductionItem:late,payrollDeductionMethod:'late_in_early_out',payrollDeductionAbsent:'on',payrollDeductionAbsentItem:days,payrollDeductionFrom:from});

describe('9f9e4adb · the setting',()=>{
 it('ships off: nothing is saved, and a post without a Pay Item and without the tick writes nothing',async()=>{
  expect(await view()).toMatchObject({latest:null,history:[],payable:true});
  // The item stays in its box while the box is not ticked. It is not saved.
  expect(await post({payrollDeductionAbsentItem:days,payrollDeductionMethod:'late_in'})).toBeNull();expect(await stored()).toEqual([]);
 },120_000);

 it('saves both deductions with one start date and shows them again; the rest of the section is saved with it',async()=>{
  expect(await post(both(day(3)),{lateGracePeriodMinutes:'12'})).toBeNull();
  expect(await stored()).toMatchObject([{ordinal:1,effectiveFrom:day(3),savedOn:day(0),minutesComponentId:late,minutesMethod:'late_in_early_out',absentComponentId:days,createdBy:f.b.adminUserId}]);
  expect((await rule()).lateGracePeriodMinutes).toBe(12);
  expect((await view()).latest).toMatchObject({effectiveFrom:day(3),state:'scheduled',method:'late_in_early_out',minutes:{code:'LATE',name:'Fictional Late and Early Out',problem:null},absent:{code:'ABSD',problem:null}});
  // Nothing about the price of an item reaches the attendance screen.
  expect(JSON.stringify(await view())).not.toMatch(/"rule"|rate|formula|Input/i);
  const [event]=await owner.db.select().from(s.domainEvent).where(and(eq(s.domainEvent.tenantId,f.b.tenantId),eq(s.domainEvent.eventType,'attendance-rule.payroll-deduction.saved')));
  expect(event).toMatchObject({aggregateType:'attendance-rule',aggregateId:ruleId,payload:{before:null,after:{effectiveFrom:day(3),minutesPayItemId:late,method:'late_in_early_out',absentPayItemId:days}}});
 },120_000);

 it('a later save replaces one that has not started, keeps the history, and can take the deduction away',async()=>{
  expect(await post(both(day(10)))).toBeNull();expect(await post({payrollDeductionItem:late,payrollDeductionMethod:'late_in',payrollDeductionFrom:day(4)})).toBeNull();
  expect((await view()).history.map(row=>[row.effectiveFrom,row.state,row.method,row.absent?.code??null])).toEqual([[day(4),'scheduled','late_in',null],[day(10),'replaced','late_in_early_out','ABSD']]);
  expect(await post({payrollDeductionFrom:day(0)})).toBeNull();
  expect((await stored()).map(row=>[row.ordinal,row.minutesComponentId,row.absentComponentId])).toEqual([[1,late,days],[2,late,null],[3,null,null]]);
  expect((await view()).history.map(row=>row.state)).toEqual(['current','replaced','replaced']);
 },120_000);

 it('saving the section again without a change writes nothing, also when the date in the form is in the past',async()=>{
  expect(await post(both(day(0)))).toBeNull();expect(await post({...both(day(-40))},{lateGracePeriodMinutes:'7'})).toBeNull();
  expect(await stored()).toHaveLength(1);expect((await rule()).lateGracePeriodMinutes).toBe(7);
 },120_000);

 it('refuses a start date before today, one that is no date, and one more than 24 months ahead; and saves nothing of the section',async()=>{
  const wrong:[string,string][]=[[day(-1),'datePast'],['','dateInvalid'],['2026-02-31','dateInvalid'],[addCalendarDays(addCalendarMonths(day(0),24),1),'dateInvalid']];
  for(const [from,message] of wrong)expect([from,await post(both(from),{lateGracePeriodMinutes:'30'})]).toEqual([from,message]);
  expect(await stored()).toEqual([]);expect((await rule()).lateGracePeriodMinutes).toBe(5);
 },120_000);

 it('asks for a method with an item, and for an item with the tick',async()=>{
  expect(await post({payrollDeductionItem:late})).toBe('method');expect(await post({payrollDeductionItem:late,payrollDeductionMethod:'double'})).toBe('method');
  expect(await post({payrollDeductionAbsent:'on'})).toBe('absentRequired');expect(await stored()).toEqual([]);
 },120_000);

 it('a form opened before somebody else saved is refused',async()=>{
  expect(await post(both())).toBeNull();
  expect(await post({payrollDeductionItem:late,payrollDeductionMethod:'late_in',payrollDeductionRevision:''})).toBe('changed');expect(await stored()).toHaveLength(1);
 },120_000);
});

describe('9f9e4adb · which Pay Items',()=>{
 it('offers deduction items that can work out an amount, names the ones that cannot, and refuses every other one by name',async()=>{
  const flat=await deductionItem(f,{code:'FLAT',rule:null}),allowance=await deductionItem(f,{code:'ALLOW',kind:'allowance'}),archived=await minutesItem(f,'OLD'),someCompanies=await deductionItem(f,{code:'SOME',appliedCompanyIds:[f.b.companyId]});
  await archivePayComponent(f.ctx,{id:archived,archived:true});
  const [basic]=await owner.db.insert(s.payComponent).values({tenantId:f.b.tenantId,code:'BASIC',name:'Fictional basic',label:'Fictional basic',kind:'deduction'}).returning({id:s.payComponent.id});
  const [statutory]=await owner.db.insert(s.payComponent).values({tenantId:f.b.tenantId,code:'EPF_EMPLOYEE',name:'Fictional statutory',label:'Fictional statutory',kind:'deduction'}).returning({id:s.payComponent.id});
  const choices=await view();
  expect(choices.minutesItems.map(row=>[row.code,row.limited])).toEqual([['LATE',false],['SOME',true]]);expect(choices.absentItems.map(row=>row.code)).toEqual(['ABSD','LATE','SOME']);
  expect(choices.minutesLeftOut).toEqual(['ABSD · Fictional Absent','FLAT · Fictional FLAT']);expect(choices.absentLeftOut).toEqual(['FLAT · Fictional FLAT']);
  const minutes=(id:string)=>post({payrollDeductionItem:id,payrollDeductionMethod:'late_in'}),absent=(id:string)=>post({payrollDeductionAbsent:'on',payrollDeductionAbsentItem:id});
  expect(await minutes(flat)).toBe('noAmountMinutes {"item":"FLAT · Fictional FLAT"}');expect(await absent(flat)).toBe('noAmountAbsent {"item":"FLAT · Fictional FLAT"}');
  // An item priced by the day has no price for minutes.
  expect(await minutes(days)).toBe('noAmountMinutes {"item":"ABSD · Fictional Absent"}');
  expect(await minutes(allowance)).toBe('notDeduction {"item":"ALLOW · Fictional ALLOW"}');expect(await minutes(archived)).toBe('archived {"item":"OLD · Fictional Late and Early Out"}');
  expect(await minutes(basic.id)).toBe('reserved {"item":"BASIC · Fictional basic"}');expect(await absent(statutory.id)).toBe('reserved {"item":"EPF_EMPLOYEE · Fictional statutory"}');
  expect(await minutes(randomUUID())).toBe('notFound {"item":""}');expect(await minutes('not-an-id')).toBe('notFound {"item":""}');
  expect(await stored()).toEqual([]);expect(await minutes(someCompanies)).toBeNull();
 },180_000);

 it('a Pay Item in a saved setting cannot be deleted',async()=>{
  expect(await post(both())).toBeNull();await expect(deletePayComponent(f.ctx,days)).rejects.toBeInstanceOf(PayComponentInUseError);
  expect(await owner.db.select({id:s.payComponent.id}).from(s.payComponent).where(eq(s.payComponent.id,days))).toEqual([{id:days}]);
 },120_000);

 it('nothing can be switched on where one-off transactions do not reach payslips; what is saved can be taken away',async()=>{
  expect(await post(both())).toBeNull();
  await setSetting(f.b.tenantId,'payroll.individual_txn_pay_enabled',false);f.ctx=await entitledCtx(f.b);state.session=f.ctx;
  expect((await view()).payable).toBe(false);
  expect(await post({payrollDeductionItem:late,payrollDeductionMethod:'late_in'})).toBe('notPayable');expect(await stored()).toHaveLength(1);
  expect(await post({})).toBeNull();expect((await stored()).at(-1)).toMatchObject({minutesComponentId:null,absentComponentId:null});
 },120_000);
});

describe('9f9e4adb · who may save it',()=>{
 it('a manager, an employee and somebody signed out write nothing, whatever they post; the form of an administrator is not needed for that',async()=>{
  const before=await rule();
  for(const role of ['manager','employee'] as const){
   const userId=await createAppUser(f.b.tenantId,null,role);state.session={...f.ctx,userId,roles:[role],grants:[{role,companyId:null}]};
   expect(await post(both(),{lateGracePeriodMinutes:'59'})).toBeTruthy();
   // Past the action, the service and the database refuse on their own.
   const as=state.session as SessionContext;
   await expect(withTenant(as,tx=>tx.insert(s.attendanceDeductionRevision).values({tenantId:f.b.tenantId,ruleId,ordinal:1,effectiveFrom:day(0),savedOn:day(0),minutesComponentId:late,minutesMethod:'late_in',createdBy:userId}))).rejects.toThrow();
  }
  expect(await stored()).toEqual([]);expect(await rule()).toEqual(before);
 },120_000);

 it('everybody who may open the group sees the saved setting',async()=>{
  expect(await post(both())).toBeNull();const userId=await createAppUser(f.b.tenantId,null,'manager');
  expect((await view({...f.ctx,userId,roles:['manager'],grants:[{role:'manager',companyId:null}]})).latest).toMatchObject({minutes:{code:'LATE'},absent:{code:'ABSD'}});
 },120_000);

 it('the database keeps the history: no change, no delete, no save dated on another day, and nothing of another tenant',async()=>{
  expect(await post(both(day(2)))).toBeNull();const [row]=await stored();
  const refused=(work:(tx:Parameters<Parameters<typeof withTenant>[1]>[0])=>Promise<unknown>)=>expect(withTenant(f.ctx,work)).rejects.toThrow();
  await refused(tx=>tx.update(s.attendanceDeductionRevision).set({effectiveFrom:day(5)}).where(eq(s.attendanceDeductionRevision.id,row.id)));
  await refused(tx=>tx.delete(s.attendanceDeductionRevision).where(eq(s.attendanceDeductionRevision.id,row.id)));
  const next={tenantId:f.b.tenantId,ruleId,ordinal:2,effectiveFrom:day(0),savedOn:day(0),minutesComponentId:late,minutesMethod:'late_in' as const,createdBy:f.b.adminUserId};
  await refused(tx=>tx.insert(s.attendanceDeductionRevision).values({...next,savedOn:day(-1),effectiveFrom:day(-1)}));
  await refused(tx=>tx.insert(s.attendanceDeductionRevision).values({...next,savedOn:day(1),effectiveFrom:day(1)}));
  await refused(tx=>tx.insert(s.attendanceDeductionRevision).values({...next,ordinal:1}));
  // The owner connection is stopped by the same guard, so no script changes a saved setting either.
  await expect(owner.db.execute(sql`update attendance_deduction_revision set effective_from=saved_on where id=${row.id}::uuid`)).rejects.toThrow();
  const [other]=await owner.db.insert(s.tenant).values({workosOrgId:'org_'+randomUUID(),name:'Fictional other tenant'}).returning({id:s.tenant.id});
  expect(await withTenant({...f.ctx,tenantId:other.id},tx=>tx.select().from(s.attendanceDeductionRevision))).toEqual([]);
  expect(await stored()).toEqual([row]);
 },120_000);
});
