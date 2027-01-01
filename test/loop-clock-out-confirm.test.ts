/** AI v2 W8 — Confirm on Today's missed clock-out card (core/loops/clock-out-confirm.ts), on fictional data over the real
 * owners: the loop opens the case, the person picks their own reason and presses Confirm, and the slice 1 attendance
 * correction is sent for the existing approval with that reason. Refused, writing nothing: no explicit Confirm, no
 * reason, someone else's case, a day changed since the card, a loop switched off, a second Confirm. The correction is for
 * the case's own employment: someone serving notice, or with two employments, corrects the day the case is about. Next request
 * cookies/locale/cache are framework seams; identity SQL, row-level security, custody and attendance effects are real.
 * Expected values are written out from the fixture. */
import {randomUUID} from 'node:crypto';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {and,eq} from 'drizzle-orm';
const browser=vi.hoisted(()=>({selected:undefined as string|undefined}));
vi.mock('next/headers',()=>({cookies:async()=>({get:(name:string)=>name==='dev_user'&&browser.selected?{value:browser.selected}:undefined}),headers:async()=>new Headers()}));
vi.mock('next-intl/server',()=>({getLocale:async()=>'en'}));
vi.mock('next/cache',()=>({revalidatePath:()=>undefined}));
vi.mock('../lib/workos',()=>({currentWorkosSession:async()=>null}));
import * as schema from '../db/schema';
import {terasLoopCase} from '../db/teras-schema';
import {withTenant,type SessionContext} from '../db/client';
import {getBrowserCommandSession} from '../lib/session';
import {grantAssistant} from '../core/assistant-grant';
import {hireEmployee} from '../core/org';
import {createCompany,createDepartment} from '../core/admin';
import {todayInKualaLumpur} from '../lib/hr-date';
import {checkIn,checkOut} from '../packs/attendance/service';
import {assignDefaultShift,createShift} from '../core/roster';
import {ensureAgentPrincipal} from '../core/agent-principal';
import {setWorkerSwitch} from '../core/agent-registry/controls';
import {runLoop} from '../core/loops/run';
import {confirmMissedClockOut} from '../core/loops/clock-out-confirm';
import {clockOutReasonText} from '../lib/today/clock-out-reasons';
import {adminCtx,closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,setModule,type Base} from './harness';
import {lockDates,openDates} from './helpers/attendance-close-fixture';
import {configureAttendanceSubmissionFixtures,seedAttendanceSubmissionBase} from './helpers/attendance-submission-fixture';

type Person={uid:string;employmentId:string;personId:string};
let base:Base,worker:Person,colleague:Person,group:SessionContext,worked:string,shiftId:string,principalId:string;
/** HR calendar days from the repository's HR date owner (Asia/Kuala_Lumpur), then plain date arithmetic. */
function calendarDate(offset:number){const value=new Date(todayInKualaLumpur()+'T12:00:00Z');value.setUTCDate(value.getUTCDate()+offset);return value.toISOString().slice(0,10);}
async function hire(name:string,role:'employee'|'hr_admin'='employee'):Promise<Person>{
 const hired=await hireEmployee(adminCtx(base),{person:{fullName:name,primaryEmail:randomUUID()+'@fixture.test'},companyId:base.companyId,departmentId:base.deptA,employmentType:'full_time',hiredOn:'2024-01-01'});
 const uid=await createAppUser(base.tenantId,hired.personId,role);await grantAssistant(adminCtx(base),{appUserId:uid});
 return{uid,employmentId:hired.employmentId,personId:hired.personId};
}
beforeAll(migrateTestDb);afterAll(closeAll);afterEach(()=>vi.unstubAllEnvs());
beforeEach(async()=>{
 vi.stubEnv('AUTH_PROVIDER','workos');vi.stubEnv('NODE_ENV','test');vi.stubEnv('ALLOW_DEMO_SESSION','false');
 vi.stubEnv('AI_CONFIG_SECRET','fictional-clock-out-card-custody-key-1234');
 vi.stubEnv('TERAS_PROPOSAL_SECRET','fictional-proposal-signing-secret-0123456789abcdef');
 await resetDb();base=await seedAttendanceSubmissionBase();
 for(const module of ['assistant','attendance'])await setModule(base.tenantId,module,'active');
 const admin=await hire('Fictional Group Administrator','hr_admin');
 group={...await entitledCtx(base,['hr_admin']),userId:admin.uid,personId:admin.personId,roles:['hr_admin'],grants:[{role:'hr_admin',companyId:null}]};
 worker=await hire('Fictional Card Clocker');colleague=await hire('Fictional Card Colleague');
 // Every day is a working day, so the fixture does not depend on today's weekday.
 shiftId=(await createShift(adminCtx(base),{name:'Fictional Day',code:`DAY${randomUUID().slice(0,4)}`,startTime:'09:00',endTime:'18:00',breakMinutes:60,weeklyPattern:[1,2,3,4,5,6,7]})).id;
 await assignDefaultShift(adminCtx(base),{employmentId:worker.employmentId,shiftId});
 worked=calendarDate(-2);
 await checkIn(adminCtx(base),{employmentId:worker.employmentId,date:worked,time:'09:02',manual:true});
 await setWorkerSwitch(group,{workerId:'loop_missed_clock_outs',enabled:true});
 principalId=await ensureAgentPrincipal(owner.db,base.tenantId);
 expect(await rerun()).toMatchObject({status:'ran'});
 browser.selected=worker.uid;vi.stubEnv('DEV_USER_ID',base.adminUserId);
});
const caller=()=>getBrowserCommandSession();
const rerun=async()=>runLoop('loop_missed_clock_outs',{tenantId:base.tenantId,principalId,entitlements:(await entitledCtx(base)).entitlements!,today:todayInKualaLumpur()});
const caseId=async()=>{
 const rows=await withTenant(group,tx=>tx.select({id:terasLoopCase.id,facts:terasLoopCase.facts,state:terasLoopCase.state}).from(terasLoopCase)
  .where(and(eq(terasLoopCase.workerId,'loop_missed_clock_outs'),eq(terasLoopCase.subjectKey,`clockout:${worker.employmentId}:${worked}`))));
 expect(rows).toHaveLength(1);expect(rows[0]).toMatchObject({state:'open',facts:{date:worked,checkIn:'09:02',proposedCheckOut:'18:00'}});
 return rows[0].id;
};
const requests=()=>owner.db.select().from(schema.attendanceCorrection).where(eq(schema.attendanceCorrection.tenantId,base.tenantId));
const LABELS={forgot:'Forgot to clock out',device:'Device problem'};

describe('the reason is the person\'s own choice',()=>{
 it('is the label of the option they picked, or what they typed for Other, and nothing else',()=>{
  expect(clockOutReasonText('forgot',undefined,LABELS)).toBe('Forgot to clock out');
  expect(clockOutReasonText('device','ignored',LABELS)).toBe('Device problem');
  expect(clockOutReasonText('other','  Left early   for a clinic visit ',LABELS)).toBe('Left early for a clinic visit');
  for(const [choice,other] of [[null,undefined],['other',''],['other','   '],['other','x'.repeat(501)],['approve',undefined],['other',42]] as const)
   expect(clockOutReasonText(choice,other,LABELS),JSON.stringify([choice,other])).toBeNull();
 });
});

describe('Confirm on the missed clock-out card',()=>{
 it('sends the correction with the person\'s reason for the existing approval, only on an explicit Confirm',async()=>{
  const id=await caseId();
  for(const confirm of [undefined,false,'true',1])expect(await confirmMissedClockOut(await caller(),{caseId:id,reason:'Forgot to clock out',confirm})).toEqual({kind:'refused',reason:'not_confirmed'});
  expect(await confirmMissedClockOut(await caller(),{caseId:id,reason:null,confirm:true})).toEqual({kind:'refused',reason:'invalid'});
  expect(await requests()).toHaveLength(0);
  expect(await confirmMissedClockOut(await caller(),{caseId:id,reason:'Forgot to clock out',confirm:true})).toEqual({kind:'submitted'});
  const rows=await requests();
  expect(rows.map(row=>({employment:row.employmentId,date:row.attendanceDate,in:row.proposedCheckIn,out:row.proposedCheckOut,status:row.status,reason:row.reason})))
   .toEqual([{employment:worker.employmentId,date:worked,in:'09:02:00',out:'18:00:00',status:'pending',reason:'Forgot to clock out'}]);
  // A request for the approver, not a clock change: the day on record is untouched until it is approved.
  const [day]=await owner.db.select({out:schema.attendance.checkOutAt}).from(schema.attendance).where(and(eq(schema.attendance.employmentId,worker.employmentId),eq(schema.attendance.attendanceDate,worked)));
  expect(day.out).toBeNull();
  // A second Confirm sends nothing more: a correction for the day is already waiting, and the answer says so.
  expect(await confirmMissedClockOut(await caller(),{caseId:id,reason:'Device problem',confirm:true})).toEqual({kind:'refused',reason:'pending'});
  expect(await requests()).toHaveLength(1);
 });
 it('77cc26d7: sends nothing for a day whose attendance HR closed since the card, and the card works again once it is unlocked',async()=>{
  const id=await caseId();await lockDates({b:base,ctx:adminCtx(base)},worker.employmentId,[worked]);
  expect(await confirmMissedClockOut(await caller(),{caseId:id,reason:'Forgot to clock out',confirm:true})).toMatchObject({kind:'refused'});expect(await requests()).toHaveLength(0);
  await openDates(worker.employmentId);expect(await confirmMissedClockOut(await caller(),{caseId:id,reason:'Forgot to clock out',confirm:true})).toEqual({kind:'submitted'});
 },120_000);
 it('refuses someone else\'s case, a day changed since the card and a loop switched off, writing nothing',async()=>{
  const id=await caseId();
  browser.selected=colleague.uid;
  expect(await confirmMissedClockOut(await caller(),{caseId:id,reason:'Forgot to clock out',confirm:true})).toEqual({kind:'refused',reason:'unavailable'});
  expect(await confirmMissedClockOut(await caller(),{caseId:randomUUID(),reason:'Forgot to clock out',confirm:true})).toEqual({kind:'refused',reason:'unavailable'});
  expect(await confirmMissedClockOut(await caller(),{caseId:'not-a-case',reason:'Forgot to clock out',confirm:true})).toEqual({kind:'refused',reason:'invalid'});
  browser.selected=worker.uid;
  await setWorkerSwitch(group,{workerId:'loop_missed_clock_outs',enabled:false});
  expect(await confirmMissedClockOut(await caller(),{caseId:id,reason:'Forgot to clock out',confirm:true})).toEqual({kind:'refused',reason:'retired'});
  await setWorkerSwitch(group,{workerId:'loop_missed_clock_outs',enabled:true});
  // The clock-out is now on record at another time: the card no longer shows the day as it is, so nothing is sent.
  await checkOut(adminCtx(base),{employmentId:worker.employmentId,date:worked,time:'19:10',manual:true});
  expect(await confirmMissedClockOut(await caller(),{caseId:id,reason:'Forgot to clock out',confirm:true})).toEqual({kind:'refused',reason:'changed'});
  expect(await requests()).toHaveLength(0);
 });
});

describe('the case\'s own employment',()=>{
 const sent=async()=>(await requests()).map(row=>({employment:row.employmentId,date:row.attendanceDate,in:row.proposedCheckIn,out:row.proposedCheckOut,status:row.status}));
 it('someone serving notice (a termination date ahead) corrects the day the case is about',async()=>{
  const id=await caseId();
  await owner.db.update(schema.employment).set({terminatedOn:calendarDate(30)}).where(eq(schema.employment.id,worker.employmentId));
  expect(await confirmMissedClockOut(await caller(),{caseId:id,reason:'Forgot to clock out',confirm:true})).toEqual({kind:'submitted'});
  expect(await sent()).toEqual([{employment:worker.employmentId,date:worked,in:'09:02:00',out:'18:00:00',status:'pending'}]);
 });
 it('someone with two employments corrects the one the case is about, never their earliest',async()=>{
  const company=await createCompany(adminCtx(base),{legalName:'Fictional Second Clocking Company',country:'MY',currency:'MYR'});
  await configureAttendanceSubmissionFixtures(base,[company.id]);
  const department=await createDepartment(adminCtx(base),{companyId:company.id,name:'Fictional Second Clocking Department'});
  // A later second employment of the same person, with its own clock-in on the same day.
  const second=await hireEmployee(adminCtx(base),{person:{id:worker.personId},companyId:company.id,departmentId:department.id,employmentType:'full_time',hiredOn:'2024-06-01'});
  await assignDefaultShift(adminCtx(base),{employmentId:second.employmentId,shiftId});
  await checkIn(adminCtx(base),{employmentId:second.employmentId,date:worked,time:'08:30',manual:true});
  expect(await rerun()).toMatchObject({status:'ran'});
  const [row]=await withTenant(group,tx=>tx.select({id:terasLoopCase.id,facts:terasLoopCase.facts}).from(terasLoopCase)
   .where(and(eq(terasLoopCase.workerId,'loop_missed_clock_outs'),eq(terasLoopCase.subjectKey,`clockout:${second.employmentId}:${worked}`))));
  expect(row.facts).toMatchObject({date:worked,checkIn:'08:30',proposedCheckOut:'18:00'});
  expect(await confirmMissedClockOut(await caller(),{caseId:row.id,reason:'Device problem',confirm:true})).toEqual({kind:'submitted'});
  expect(await sent()).toEqual([{employment:second.employmentId,date:worked,in:'08:30:00',out:'18:00:00',status:'pending'}]);
  // The first employment's own case is still its own: confirmed, it corrects that employment's day.
  expect(await confirmMissedClockOut(await caller(),{caseId:await caseId(),reason:'Forgot to clock out',confirm:true})).toEqual({kind:'submitted'});
  expect((await sent()).map(item=>[item.employment,item.in]).sort()).toEqual([[second.employmentId,'08:30:00'],[worker.employmentId,'09:02:00']].sort());
 });
});
