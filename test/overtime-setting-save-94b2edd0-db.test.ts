/** Board 94b2edd0 — Schedule Group › Overtime after the switch-over: which companies one save reaches, and when it starts
 * (core/attendance-overtime-setting.ts), on the real database guard of migration 10420.
 *
 *  - A save starts tomorrow for every company of the administrator that uses the group. It never replaces, or jumps past, a
 *    change that is already scheduled, and it never touches a company of another administrator.
 *  - A company that still holds its own calculation rules is shown as saved and never written; the database refuses the same.
 *  - A group with no saved setting starts in the new form at once: there is nothing to compare.
 *  - The page names the companies that no Overtime Pattern with Calculation Rules could serve.
 *  - A page opened before this change, or a crafted post, that still sends a calculation rule writes nothing.
 * All names are invented. */
import {randomUUID} from 'node:crypto';
import {eq} from 'drizzle-orm';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown}));
vi.mock('next/headers',()=>({headers:async()=>new Headers({'x-pathname':'/admin/attendance/schedule'}),cookies:async()=>({get:()=>undefined,getAll:()=>[],has:()=>false,set:()=>undefined})}));
vi.mock('next/cache',async importOriginal=>({...await importOriginal<typeof import('next/cache')>(),revalidatePath:vi.fn()}));
vi.mock('next/navigation',async importOriginal=>({...await importOriginal<typeof import('next/navigation')>(),
 redirect:vi.fn((url:string)=>{throw Object.assign(new Error(`NEXT_REDIRECT ${url}`),{digest:`NEXT_REDIRECT;replace;${url};303;`});})}));
vi.mock('next-intl/server',async importOriginal=>({...await importOriginal<typeof import('next-intl/server')>(),getTranslations:async()=>(key:string)=>key}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));

import type {SessionContext} from '../db/client';
import * as s from '../db/schema';
import {saveScheduleGroupOvertimeSettingAction} from '../app/admin/attendance/schedule/actions';
import {defaultScheduleOvertimeSetting,type ScheduleOvertimeSetting} from '../lib/schedule-overtime-setting';
import {saveScheduleGroupOvertimeSetting,scheduleGroupOvertimeSetting} from '../packs/attendance/service';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {createPinnedHrDay} from './helpers/pinned-hr-day';
import {PLAIN_RULES,assignPattern,insertRevision,moveTo,overtimeEarning,rulesPattern,rulesWorker,scheduleGroup,versionOne,versionTwo,type FixtureScope} from './helpers/overtime-rules-fixture';

let b:Base,ctx:SessionContext,f:FixtureScope,beta:string,gamma:string,betaAdmin:SessionContext;
const hrDay=createPinnedHrDay(),day=hrDay.day;
beforeAll(migrateTestDb);afterAll(closeAll);afterEach(()=>hrDay.release());
beforeEach(async()=>{
 hrDay.pin();await resetDb();b=await seedBase();await setModule(b.tenantId,'attendance','active');
 ctx={...adminCtx(b),grants:[{role:'hr_admin',companyId:null}]};f={b,ctx,day};
 [beta,gamma]=(await owner.db.insert(s.company).values(['Beta','Gamma'].map(name=>({tenantId:b.tenantId,legalName:`Fictional ${name} Sdn Bhd`}))).returning({id:s.company.id})).map(row=>row.id);
 const [user]=await owner.db.insert(s.appUser).values({tenantId:b.tenantId,workosUserId:'user_'+randomUUID(),personId:null}).returning({id:s.appUser.id});
 await owner.db.insert(s.roleAssignment).values({tenantId:b.tenantId,appUserId:user.id,companyId:beta,role:'hr_admin'});
 betaAdmin={...adminCtx(b),userId:user.id,grants:[{role:'hr_admin',companyId:beta}]};
 state.session=undefined;
});
const base=defaultScheduleOvertimeSetting('manual');
const SETTING:ScheduleOvertimeSetting={...base,allowBackdatedWithoutClock:true,backdateControl:true,backdateDays:7,days:{...base.days,rest:{minimumMinutes:30,maximumMinutes:240}}};
const view=(ruleId:string,as=ctx)=>scheduleGroupOvertimeSetting(as,{ruleId});
async function save(ruleId:string,setting=SETTING,as=ctx){return saveScheduleGroupOvertimeSetting(as,{ruleId,setting,expectedToken:(await view(ruleId,as)).token,reason:'Fictional setting'});}
const stored=async(ruleId:string)=>(await owner.db.select().from(s.attendanceGroupPolicyRevision).where(eq(s.attendanceGroupPolicyRevision.ruleId,ruleId)))
 .map(row=>[row.companyId,row.ordinal,row.effectiveFrom,row.policy.version] as const).sort((x,y)=>x[0]<y[0]?-1:x[0]>y[0]?1:x[1]-y[1]);
const ids=(rows:readonly {id:string}[])=>rows.map(row=>row.id).sort();

describe('94b2edd0 · which companies a save reaches',()=>{
 it('writes the companies that use the group, from tomorrow, and leaves a scheduled change and a company with its own rules as they are',async()=>{
  const ruleId=await scheduleGroup(f,'Fictional office hours');
  // The base company holds its own rules, Beta has a change that starts in ten days, Gamma has the new form in force.
  await insertRevision(f,{ruleId,ordinal:1,effectiveFrom:day(1),policy:versionOne(null,{enabled:false,approval:'manual',beforeShift:true,rounding:{mode:'up',step:15}})});
  await insertRevision(f,{ruleId,ordinal:1,effectiveFrom:day(1),policy:versionTwo({enabled:false,approval:'manual'}),companyId:gamma});
  await insertRevision(f,{ruleId,ordinal:1,effectiveFrom:day(10),policy:versionTwo({enabled:false,approval:'manual'}),companyId:beta});
  moveTo(f,3);
  const opened=await view(ruleId);
  expect(ids(opened.companies)).toEqual([beta,gamma].sort());
  expect(opened).toMatchObject({startsOn:day(4),scheduled:[{id:beta,effectiveFrom:day(10)}]});
  expect(opened.own).toEqual([expect.objectContaining({rules:{beforeShift:true,afterShift:true,splitAtMidnight:false,offsetLateness:false,showLatenessExceptionAfterOffset:false,rounding:{mode:'up',step:15}},
   companies:[{id:b.companyId,name:'Acme Sdn Bhd',effectiveFrom:day(1)}]})]);

  const saved=await save(ruleId);
  expect(saved).toMatchObject({effectiveFrom:day(4),scheduled:[{id:beta,effectiveFrom:day(10)}],revisions:[{companyId:gamma,ordinal:2}]});
  expect(saved.revisions).toHaveLength(1);
  const after=await stored(ruleId);
  expect(after).toEqual([[b.companyId,1,day(1),1],[beta,1,day(10),2],[gamma,1,day(1),2],[gamma,2,day(4),2]].sort((x,y)=>x[0]<y[0]?-1:x[0]>y[0]?1:Number(x[1])-Number(y[1])));

  // Both companies now wait for a scheduled change: nothing more to save until one starts.
  await expect(save(ruleId,base)).rejects.toThrow('already scheduled');
  expect(await stored(ruleId)).toEqual(after);
  moveTo(f,4);
  expect((await save(ruleId,base)).revisions.map(row=>[row.companyId,row.ordinal])).toEqual([[gamma,3]]);
  moveTo(f,10);
  expect((await save(ruleId)).revisions.map(row=>row.companyId)).toEqual([beta,gamma].sort());
  // The database holds the same line for the company that is not switched over.
  await expect(insertRevision(f,{ruleId,ordinal:2,effectiveFrom:day(12),policy:versionTwo({enabled:false,approval:'manual'})})).rejects.toThrow();
  expect((await stored(ruleId)).filter(row=>row[0]===b.companyId)).toEqual([[b.companyId,1,day(1),1]]);
 },180_000);
 it('refuses a save while every company still holds its own rules',async()=>{
  const ruleId=await scheduleGroup(f,'Fictional night shift');
  await insertRevision(f,{ruleId,ordinal:1,effectiveFrom:day(1),policy:versionOne(null,{enabled:false,approval:'manual'})});
  await expect(save(ruleId)).rejects.toThrow('Switch a company over before changing its Overtime Setting');
  expect(await stored(ruleId)).toEqual([[b.companyId,1,day(1),1]]);
 },120_000);
 it('covers the companies whose employees are in the group, and only those the person administers',async()=>{
  const ruleId=await scheduleGroup(f,'Fictional warehouse');
  expect((await view(ruleId)).companies,'nobody uses it yet').toHaveLength(3);
  const [department]=await owner.db.insert(s.department).values({tenantId:b.tenantId,companyId:beta,name:'Fictional Beta department'}).returning({id:s.department.id});
  await rulesWorker(f,ruleId,'Fictional warehouse worker',{companyId:beta,departmentId:department.id});
  expect(ids((await view(ruleId)).companies)).toEqual([beta]);
  await insertRevision(f,{ruleId,ordinal:1,effectiveFrom:day(1),policy:versionTwo({enabled:false,approval:'manual'}),companyId:gamma});
  moveTo(f,2);
  expect(ids((await view(ruleId)).companies)).toEqual([beta,gamma].sort());
  // Beta's own administrator neither sees nor writes Gamma.
  const theirs=await view(ruleId,betaAdmin);
  expect(ids(theirs.companies)).toEqual([beta]);expect(theirs.saved).toBeNull();
  expect((await save(ruleId,SETTING,betaAdmin)).revisions.map(row=>row.companyId)).toEqual([beta]);
  expect((await stored(ruleId)).map(row=>row[0])).toEqual([beta,gamma].sort());
 },180_000);
 it('names the companies no pattern with Calculation Rules could serve',async()=>{
  const ruleId=await scheduleGroup(f,'Fictional support desk'),earningId=await overtimeEarning(f);
  const worker=await rulesWorker(f,await scheduleGroup(f,'Fictional other group'),'Fictional support worker');
  const without=async()=>ids((await view(ruleId)).withoutPattern);
  const ruleless=await rulesPattern(f,{earningId,name:'Fictional pattern without rules',rules:null});await assignPattern(f,ruleless,[worker]);
  expect(await without(),'a pattern without its Calculation Rules serves nobody').toEqual([b.companyId,beta,gamma].sort());
  const ready=await rulesPattern(f,{earningId,name:'Fictional pattern with rules',rules:PLAIN_RULES});
  expect(await without(),'nor does one that is not assigned').toEqual([b.companyId,beta,gamma].sort());
  await assignPattern(f,ready,[worker],{priority:200});
  expect(await without()).toEqual([beta,gamma].sort());
 },180_000);
});

describe('94b2edd0 · the form post',()=>{
 const post=(ruleId:string,token:string,extra:Record<string,string>={})=>{const fd=new FormData();
  for(const [key,value] of Object.entries({ruleId,otSettingEditor:'1',otSettingToken:token,otApproval:'manual',otBackdateControl:'on',otBackdateDays:'5',otMaximum_rest:'240',...extra}))fd.set(key,value);return fd;};
 it('saves the kept fields; one moved field, a stale token, another scope or no administrator writes nothing',async()=>{
  const ruleId=await scheduleGroup(f,'Fictional office hours');
  state.session=ctx;
  const token=(await view(ruleId)).token;
  const moved:Record<string,string>[]=[{otRoundingMode:'up',otRoundingStep:'15'},{otBeforeShift:'on'},{otPattern_normal:randomUUID()},{otEffectiveFrom:day(1)},{otScope:'all'}];
  for(const extra of moved)
   await expect(saveScheduleGroupOvertimeSettingAction(post(ruleId,token,extra)),Object.keys(extra)[0]).rejects.toThrow(/NEXT_REDIRECT/);
  await expect(saveScheduleGroupOvertimeSettingAction(post(ruleId,'0'.repeat(64)))).rejects.toThrow(/NEXT_REDIRECT/);
  // Another administrator's page: the token covers other companies.
  state.session=betaAdmin;
  await expect(saveScheduleGroupOvertimeSettingAction(post(ruleId,token))).rejects.toThrow(/NEXT_REDIRECT/);
  for(const session of [{...ctx,userId:betaAdmin.userId,roles:['employee'],grants:[{role:'employee',companyId:null}]},null]){
   state.session=session;await expect(saveScheduleGroupOvertimeSettingAction(post(ruleId,token))).rejects.toThrow();
  }
  expect(await stored(ruleId)).toEqual([]);
  state.session=ctx;
  await expect(saveScheduleGroupOvertimeSettingAction(post(ruleId,token))).rejects.toThrow(/NEXT_REDIRECT/);
  expect(await stored(ruleId)).toEqual([b.companyId,beta,gamma].sort().map(id=>[id,1,day(1),2]));
  const [row]=await owner.db.select().from(s.attendanceGroupPolicyRevision).where(eq(s.attendanceGroupPolicyRevision.ruleId,ruleId)).limit(1);
  expect(row.policy.overtime).toEqual({...versionTwo().overtime,enabled:false,approval:'manual',backdateLimitDays:5,days:{...base.days,rest:{minimumMinutes:0,maximumMinutes:240}}});
 },180_000);
});
