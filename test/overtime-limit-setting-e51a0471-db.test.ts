/** Board e51a0471 — Schedule Group › Overtime › Limitation of Overtime Work, saved through its own form post.
 *
 *  - The list offers the pay items that can price overtime hours and are taxed and contributed on as overtime; one that fits
 *    only some of the companies, or was archived after it was saved, is shown and cannot be chosen. The save asks the same owner.
 *  - A save writes the maximum in minutes and the item from tomorrow; without the tick it writes neither, whatever was typed.
 *  - Another administrator, an employee or a signed-out post writes nothing, and an administrator of one company never reaches,
 *    or names, another one. All names are invented. */
import {randomUUID} from 'node:crypto';
import {eq} from 'drizzle-orm';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown}));
vi.mock('next/headers',()=>({headers:async()=>new Headers({'x-pathname':'/admin/attendance/schedule'}),cookies:async()=>({get:()=>undefined,getAll:()=>[],has:()=>false,set:()=>undefined})}));
vi.mock('next/cache',async importOriginal=>({...await importOriginal<typeof import('next/cache')>(),revalidatePath:vi.fn()}));
vi.mock('next/navigation',async importOriginal=>({...await importOriginal<typeof import('next/navigation')>(),
 redirect:vi.fn((url:string)=>{throw Object.assign(new Error(`NEXT_REDIRECT ${url}`),{digest:`NEXT_REDIRECT;replace;${url};303;`});})}));
vi.mock('next-intl/server',async importOriginal=>({...await importOriginal<typeof import('next-intl/server')>(),getTranslations:async()=>(key:string,values?:Record<string,unknown>)=>values?key+' '+JSON.stringify(values):key}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));

import type {SessionContext} from '../db/client';
import * as s from '../db/schema';
import {createAttendanceRuleAction} from '../app/admin/attendance-policy/rule-actions';
import {saveScheduleGroupOvertimeSettingAction} from '../app/admin/attendance/schedule/actions';
import {scheduleAttendanceGroupPolicy} from '../core/attendance-group-policy';
import {deletePayComponent} from '../core/pay-components';
import {scheduleGroupOvertimeSetting} from '../packs/attendance/service';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {createPinnedHrDay} from './helpers/pinned-hr-day';
import {PLAIN_RULES,assignPattern,insertRevision,moveTo,pricedEarning,rulesPattern,rulesWorker,scheduleGroup,versionOne,type FixtureScope} from './helpers/overtime-rules-fixture';
import {byHour,limitOf,settingPolicy} from './helpers/overtime-limit-fixture';

let b:Base,ctx:SessionContext,f:FixtureScope,beta:string,betaAdmin:SessionContext,normal:string,excess:string;
const hrDay=createPinnedHrDay(),day=hrDay.day;
beforeAll(migrateTestDb);afterAll(closeAll);afterEach(()=>hrDay.release());
beforeEach(async()=>{
 hrDay.pin();await resetDb();b=await seedBase();await setModule(b.tenantId,'attendance','active');
 ctx={...adminCtx(b),grants:[{role:'hr_admin',companyId:null}]};f={b,ctx,day};
 [{id:beta}]=await owner.db.insert(s.company).values({tenantId:b.tenantId,legalName:'Fictional Beta Sdn Bhd'}).returning({id:s.company.id});
 const [user]=await owner.db.insert(s.appUser).values({tenantId:b.tenantId,workosUserId:'user_'+randomUUID(),personId:null}).returning({id:s.appUser.id});
 await owner.db.insert(s.roleAssignment).values({tenantId:b.tenantId,appUserId:user.id,companyId:beta,role:'hr_admin'});
 betaAdmin={...adminCtx(b),userId:user.id,grants:[{role:'hr_admin',companyId:beta}]};
 normal=await pricedEarning(f,{code:'OTN',name:'Fictional Normal Overtime',rule:{kind:'per_hour',rate:40}});
 excess=await pricedEarning(f,{code:'OTX',name:'Fictional OT Excess Allowance',rule:{kind:'per_hour',rate:25}});
 state.session=ctx;
});
const view=(ruleId:string|null,as=ctx)=>scheduleGroupOvertimeSetting(as,{ruleId});
const answer=async(work:Promise<unknown>)=>{try{await work;}catch(error){const url=/^NEXT_REDIRECT (\S+)$/.exec((error as Error).message)?.[1];if(url)return new URL(url,'http://fixture.invalid').searchParams;throw error;}throw Error('Expected a redirect');};
const fields=(token:string,extra:Record<string,string>)=>{const fd=new FormData();for(const [key,value] of Object.entries({otSettingEditor:'1',otSettingToken:token,otApproval:'manual',otAutoMethod:'actual',...extra}))fd.set(key,value);return fd;};
const LIMIT=()=>({otMonthlyLimit:'on',otMonthlyLimitHours:'104',otExcessPayItem:excess});
const post=async(ruleId:string,extra:Record<string,string>,as=ctx)=>answer(saveScheduleGroupOvertimeSettingAction(fields((await view(ruleId,as)).token,{ruleId,...extra})));
const stored=async(ruleId:string)=>(await owner.db.select().from(s.attendanceGroupPolicyRevision).where(eq(s.attendanceGroupPolicyRevision.ruleId,ruleId)).orderBy(s.attendanceGroupPolicyRevision.ordinal));
const names=(rows:readonly {code:string;fits:boolean}[])=>rows.map(row=>row.code+(row.fits?'':' (cannot be chosen)'));

describe('e51a0471 · the saved limit',()=>{
 it('is off until it is ticked, starts tomorrow, and writes no key when it is unticked again',async()=>{
  const ruleId=await scheduleGroup(f,'Fictional office hours');
  expect((await view(ruleId)).saved).toBeNull();
  // The boxes hold their values while the limit is off: nothing of them is saved.
  expect((await post(ruleId,{otMonthlyLimitHours:'104',otExcessPayItem:excess})).get('error')).toBeNull();
  const rows=await stored(ruleId);expect(rows).toHaveLength(2);
  for(const row of rows){expect(row.effectiveFrom).toBe(day(1));expect(JSON.stringify(row.policy)).not.toContain('monthlyLimit');expect(row.policy).toEqual({...settingPolicy(),overtime:{...settingPolicy().overtime,enabled:false,approval:'manual'}});}

  moveTo(f,1);
  expect((await post(ruleId,{...LIMIT(),otMonthlyLimitHours:'104.25'})).get('error')).toBeNull();
  // 104.25 hours are 6,255 minutes.
  const limited=(await stored(ruleId)).filter(row=>row.ordinal===2);
  expect(limited.map(row=>[row.effectiveFrom,row.policy.overtime.monthlyLimit])).toEqual([[day(2),{maximumMinutes:6255,excessPayItemId:excess}],[day(2),{maximumMinutes:6255,excessPayItemId:excess}]]);
  expect((await view(ruleId)).saved?.setting.monthlyLimit).toEqual({maximumMinutes:6255,excessPayItemId:excess});

  moveTo(f,2);
  expect((await post(ruleId,{otMonthlyLimitHours:'104.25',otExcessPayItem:excess})).get('error')).toBeNull();
  const last=(await stored(ruleId)).filter(row=>row.ordinal===3);expect(last).toHaveLength(2);
  for(const row of last)expect(Object.keys(row.policy.overtime)).not.toContain('monthlyLimit');
  // What was saved before stays as it was: the history is only added to.
  expect((await stored(ruleId)).filter(row=>row.ordinal===2)).toEqual(limited);
 },180_000);
 it('is refused, and nothing is saved, without a figure, with one that is not hours of a month, or without a pay item',async()=>{
  const ruleId=await scheduleGroup(f,'Fictional office hours');
  for(const hours of ['','0','-1','104.123','745','1e2'])expect((await post(ruleId,{...LIMIT(),otMonthlyLimitHours:hours})).get('error'),`"${hours}"`).toContain('maximum overtime hours');
  for(const item of ['','not-an-id'])expect((await post(ruleId,{...LIMIT(),otExcessPayItem:item})).get('error'),`"${item}"`).toContain('Choose the pay item');
  expect((await post(ruleId,{...LIMIT(),otExcessPayItem:randomUUID()})).get('error'),'an item nobody can read').toContain('limitItemRefused');
  expect(await stored(ruleId)).toEqual([]);
 },180_000);
 it('goes with a new Schedule Group, or neither is saved',async()=>{
  const add=async(name:string,extra:Record<string,string>)=>answer(createAttendanceRuleAction(fields((await view(null)).token,{name,...extra})));
  expect((await add('Fictional refused group',{...LIMIT(),otExcessPayItem:randomUUID()})).get('error')).toContain('limitItemRefused');
  expect(await owner.db.$count(s.attendanceRule,eq(s.attendanceRule.name,'Fictional refused group'))).toBe(0);
  expect((await add('Fictional new group',LIMIT())).get('error')).toBeNull();
  const [group]=await owner.db.select({id:s.attendanceRule.id}).from(s.attendanceRule).where(eq(s.attendanceRule.name,'Fictional new group'));
  expect((await stored(group.id)).map(row=>row.policy.overtime.monthlyLimit)).toEqual([{maximumMinutes:6240,excessPayItemId:excess},{maximumMinutes:6240,excessPayItemId:excess}]);
 },180_000);
});

describe('e51a0471 · which pay items fit',()=>{
 it('offers what the save accepts: priced by hours or days, taxed and contributed on as overtime, in use, in every company',async()=>{
  const ruleId=await scheduleGroup(f,'Fictional office hours'),change=(id:string,set:Partial<typeof s.payComponent.$inferInsert>)=>owner.db.update(s.payComponent).set(set).where(eq(s.payComponent.id,id));
  const item=async(code:string,set:Partial<typeof s.payComponent.$inferInsert>)=>{const id=await pricedEarning(f,{code,name:'Fictional '+code,rule:{kind:'per_hour',rate:30}});await change(id,set);return id;};
  const day200=await pricedEarning(f,{code:'DAYS',name:'Fictional by the day',rule:{kind:'per_day',rate:200}});
  // As the Pay Items screen saves every taxed item: with the tax code that exempts nothing.
  const taxed=await item('TAXED',{pcbRemunerationType:'additional',pcbExemptionCode:'PCB_TAXABLE'});
  const [overtime]=await owner.db.select().from(s.payComponent).where(eq(s.payComponent.id,normal));
  const refused={
   NOEPF:await item('NOEPF',{includedInEpf:!overtime.includedInEpf}),NOSOC:await item('NOSOC',{includedInSocsoEis:!overtime.includedInSocsoEis}),NOPCB:await item('NOPCB',{includedInPcb:!overtime.includedInPcb}),
   EXEMPT:await item('EXEMPT',{pcbRemunerationType:'additional',pcbExemptionCode:'PCB_PERQUISITE'}),
   FIXED:await item('FIXED',{rule:{kind:'fixed'}}),ARCHIVED:await item('ARCHIVED',{archivedAt:new Date()}),
   ACMEONLY:await pricedEarning(f,{code:'ACMEONLY',name:'Fictional ACMEONLY',rule:{kind:'per_hour',rate:30},appliedCompanyIds:[b.companyId]}),
  };
  const offered=(await view(ruleId)).excessPayItems.filter(row=>['OTN','OTX','DAYS','TAXED',...Object.keys(refused)].includes(row.code));
  expect(names(offered)).toEqual(['ACMEONLY (cannot be chosen)','DAYS','OTN','OTX','TAXED']);
  for(const [code,id] of Object.entries(refused)){
   const error=(await post(ruleId,{...LIMIT(),otExcessPayItem:id})).get('error');
   expect(error,code).toMatch(/^limitItemRefused /);expect(error,code).toContain(`${code} · Fictional ${code}`);
   // The item of one company is refused for the other one only.
   expect(error,code).toContain(code==='ACMEONLY'?'{"item":"ACMEONLY · Fictional ACMEONLY","names":"Fictional Beta Sdn Bhd"}':'Acme Sdn Bhd, Fictional Beta Sdn Bhd');
  }
  expect(await stored(ruleId)).toEqual([]);
  // Without a pattern in use there is no length of a day to ask for; the item by the day is accepted.
  expect((await post(ruleId,{...LIMIT(),otExcessPayItem:day200})).get('error')).toBeNull();
  const other=await scheduleGroup(f,'Fictional taxed group');expect((await post(other,{...LIMIT(),otExcessPayItem:taxed})).get('error')).toBeNull();
  expect((await stored(other)).map(row=>row.policy.overtime.monthlyLimit?.excessPayItemId)).toEqual([taxed,taxed]);
  // Beta's administrator chooses for Beta alone, so an item of the other company is not a choice at all.
  expect(names((await view(ruleId,betaAdmin)).excessPayItems)).not.toContain('ACMEONLY');
 },240_000);
 it('an item by the day needs the length of a day in the Overtime Pattern of each company',async()=>{
  const ruleId=await scheduleGroup(f,'Fictional office hours'),other=await scheduleGroup(f,'Fictional other group'),byDay=await pricedEarning(f,{code:'DAYS',name:'Fictional by the day',rule:{kind:'per_day',rate:200}});
  const worker=await rulesWorker(f,ruleId,'Fictional Acme worker'),colleague=await rulesWorker(f,other,'Fictional other worker');
  const pattern=async(name:string,dayHours:string,employmentId:string)=>assignPattern(f,await rulesPattern(f,{earningId:'',name,rules:PLAIN_RULES,ranges:{rows:[byHour(normal)],dayHours}}),[employmentId]);
  const auto={...LIMIT(),otApproval:'auto',otExcessPayItem:byDay};
  await pattern('Fictional pattern with a day length','8',worker);
  expect((await post(ruleId,auto)).get('error')).toBeNull();
  await pattern('Fictional pattern without a day length','',colleague);
  expect((await post(other,auto)).get('error')).toBe('limitItemDayLength '+JSON.stringify({item:'DAYS · Fictional by the day',names:'Acme Sdn Bhd'}));expect(await stored(other)).toEqual([]);
  // By the hour the same patterns are enough.
  expect((await post(other,{...auto,otExcessPayItem:excess})).get('error')).toBeNull();
 },240_000);
 it('a saved item that was archived since stays named and cannot be chosen again; one that a limit uses cannot be deleted',async()=>{
  const ruleId=await scheduleGroup(f,'Fictional office hours');expect((await post(ruleId,LIMIT())).get('error')).toBeNull();
  await owner.db.update(s.payComponent).set({archivedAt:new Date()}).where(eq(s.payComponent.id,excess));moveTo(f,1);
  const shown=await view(ruleId);
  expect(shown.saved?.setting.monthlyLimit?.excessPayItemId).toBe(excess);expect(names(shown.excessPayItems.filter(row=>row.id===excess))).toEqual(['OTX (cannot be chosen)']);
  expect((await post(ruleId,LIMIT())).get('error')).toContain('limitItemRefused');
  await expect(deletePayComponent(ctx,excess)).rejects.toMatchObject({name:'PayComponentInUseError'});
  expect(await owner.db.$count(s.payComponent,eq(s.payComponent.id,excess))).toBe(1);
  const spare=await pricedEarning(f,{code:'SPARE',name:'Fictional spare item',rule:{kind:'per_hour',rate:30}});
  await deletePayComponent(ctx,spare);expect(await owner.db.$count(s.payComponent,eq(s.payComponent.id,spare))).toBe(0);
 },180_000);
});

describe('e51a0471 · who may save it',()=>{
 it('a forged post writes nothing, and an administrator of one company writes that company only',async()=>{
  const ruleId=await scheduleGroup(f,'Fictional shared group'),token=(await view(ruleId)).token,form=()=>fields(token,{ruleId,...LIMIT()});
  for(const session of [{...ctx,userId:betaAdmin.userId,roles:['employee'],grants:[{role:'employee',companyId:null}]},null]){
   state.session=session;await expect(saveScheduleGroupOvertimeSettingAction(form())).rejects.toThrow();
  }
  // The page of the group administrator, posted by Beta's: it covers companies that are not theirs.
  state.session=betaAdmin;expect((await answer(saveScheduleGroupOvertimeSettingAction(form()))).get('error')).toContain('changed since this page opened');
  expect(await stored(ruleId)).toEqual([]);
  expect((await post(ruleId,LIMIT(),betaAdmin)).get('error')).toBeNull();
  expect((await stored(ruleId)).map(row=>[row.companyId,row.policy.overtime.monthlyLimit?.maximumMinutes])).toEqual([[beta,6240]]);
 },180_000);
 it('a company that still holds its own calculation rules cannot have a limit until it is switched over',async()=>{
  const ruleId=await scheduleGroup(f,'Fictional older group');
  await insertRevision(f,{ruleId,ordinal:1,effectiveFrom:day(1),policy:versionOne(null,{enabled:false,approval:'manual'})});
  expect((await post(ruleId,LIMIT())).get('error')).toContain('Switch a company over');
  // Nor can one be written into its older form.
  const older=versionOne(null,{enabled:false,approval:'manual'});
  await expect(scheduleAttendanceGroupPolicy(ctx,{companyId:b.companyId,ruleId,expectedOrdinal:1,effectiveFrom:day(2),reason:'Fictional setting',policy:{...older,overtime:{...older.overtime,...limitOf(104,excess)}}})).rejects.toThrow('Set the monthly overtime maximum in the Overtime Setting');
  expect(await stored(ruleId)).toHaveLength(1);
 },180_000);
});
