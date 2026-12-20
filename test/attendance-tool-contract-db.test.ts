/** AI-native rebuild, phase 1 — the Attendance contracts on the real attendance service, as real fixture users on
 * fictional data.
 *
 *  1. A request for a correction or for overtime is prepared with nothing written, needs the person's own reason, goes to
 *     their approver at confirm, and records no clock time.
 *  2. Cancelling is for the person's own waiting request only, and not for an overtime plan.
 *  3. A decision needs the person's decision, and a rejection their reason; nobody decides their own request.
 *  4. The reads: own requests for the person only; the administration reads hold names; the team read is counts. */
import {randomUUID} from 'node:crypto';
import {eq} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import * as schema from '../db/schema';
import type {SessionContext} from '../db/client';
import {hireEmployee,setReportingLine} from '../core/org';
import {grantAssistant} from '../core/assistant-grant';
import {confirmContractChange} from '../core/checkpoint/contract-path';
import {openToolSession,runTool,type FixedToolReply} from '../core/tool-catalogue';
import {invokeRead,revealHeld,revealInProduct,toolByName,type HeldValue,type ToolContract} from '../core/tool-contract';
import {todayInKualaLumpur} from '../lib/hr-date';
import {requestAttendanceCorrection} from '../packs/attendance/service';
import {seedAttendanceSubmissionBase} from './helpers/attendance-submission-fixture';
import {adminCtx,closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,setModule,type Base} from './harness';

type Role='employee'|'manager'|'hr_admin';
type Login={employmentId:string;personId:string;userId:string;ctx:SessionContext};
let b:Base,hr:Login,boss:Login,worker:Login,colleague:Login;
const group=()=>({...adminCtx(b),grants:[{role:'hr_admin' as const,companyId:null}]});
const HIRED='2020-01-01';
/** HR calendar days from the repository's HR date owner. */
function calendarDate(offset:number){const value=new Date(todayInKualaLumpur()+'T12:00:00Z');value.setUTCDate(value.getUTCDate()+offset);return value.toISOString().slice(0,10);}

async function login(name:string,role:Role,departmentId:string):Promise<Login>{
 const hired=await hireEmployee(group(),{person:{fullName:name,primaryEmail:randomUUID()+'@fixture.test'},companyId:b.companyId,departmentId,employmentType:'full_time',hiredOn:HIRED});
 const userId=await createAppUser(b.tenantId,hired.personId,role);
 await grantAssistant(group(),{appUserId:userId});
 return {employmentId:hired.employmentId,personId:hired.personId,userId,
  ctx:{...await entitledCtx(b,[role]),userId,personId:hired.personId,roles:[role],grants:[{role,companyId:null}]} as SessionContext};
}
const contract=(name:string):ToolContract=>{const found=toolByName(name);if(!found)throw Error('no contract named '+name);return found;};
const run=async(who:Login,name:string,input:Record<string,unknown>)=>runTool(await openToolSession(who.ctx,{companyId:b.companyId,run:{runId:randomUUID()}}),{name,input});
const cardOf=(reply:FixedToolReply):string=>{
 if(!reply.ok||reply.tool!=='run')throw Error('expected a card, got '+JSON.stringify(reply));
 return revealHeld(reply.card as HeldValue) as string;
};
const confirm=(who:Login,name:string,card:string,human:Record<string,unknown>={})=>confirmContractChange(who.ctx,contract(name),card,randomUUID(),human);
const requests=()=>owner.db.select({id:schema.attendanceCorrection.id,status:schema.attendanceCorrection.status,reason:schema.attendanceCorrection.reason,
 employmentId:schema.attendanceCorrection.employmentId}).from(schema.attendanceCorrection).where(eq(schema.attendanceCorrection.tenantId,b.tenantId));
const statusOf=async(id:string)=>(await requests()).find(row=>row.id===id)?.status;
const clockedDays=async()=>(await owner.db.select({id:schema.attendance.id}).from(schema.attendance).where(eq(schema.attendance.tenantId,b.tenantId))).length;
const yesterday=()=>calendarDate(-1);
const correction=(who:Login)=>requestAttendanceCorrection(who.ctx,{employmentId:who.employmentId,date:yesterday(),checkIn:'09:00',checkOut:'18:00',reason:'Fictional forgotten clock',requestKind:'incomplete_entry'});
const overtime=(who:Login,days=7)=>requestAttendanceCorrection(who.ctx,{employmentId:who.employmentId,date:calendarDate(days),plannedStartTime:'18:00',plannedEndTime:'19:00',
 requestedOtMinutes:60,reason:'Fictional release work',requestKind:'self_overtime'});

beforeAll(async()=>{vi.stubEnv('AI_CONFIG_SECRET','fictional-attendance-contract-storage-passphrase-12345');await migrateTestDb();},120_000);
afterAll(async()=>{vi.unstubAllEnvs();await closeAll();});
beforeEach(async()=>{
 await resetDb();
 b=await seedAttendanceSubmissionBase();
 for(const code of ['assistant','attendance'])await setModule(b.tenantId,code,'active');
 hr=await login('Fictional Attendance Administrator','hr_admin',b.deptB);
 boss=await login('Fictional Attendance Lead','manager',b.deptB);
 worker=await login('Fictional Attendance Worker','employee',b.deptA);
 colleague=await login('Fictional Attendance Colleague','employee',b.deptB);
 await setReportingLine(group(),{subordinateEmploymentId:worker.employmentId,managerEmploymentId:boss.employmentId,lineType:'administrative',validFrom:HIRED});
},120_000);

describe('asking for a correction or overtime',()=>{
 const REQUEST='attendance.request_correction';
 it('sends the request at confirm with the person\'s own reason, and records no clock time',async()=>{
  const input={employmentId:worker.employmentId,date:yesterday(),kind:'incomplete_entry',checkIn:'09:00',checkOut:'18:00'};
  expect(await run(worker,REQUEST,{...input,reason:'Fictional reason the model wrote'})).toMatchObject({ok:false,refusal:{kind:'invalid_input'}});
  const reply=await run(worker,REQUEST,input);
  expect(reply).toMatchObject({ok:true,answer:'ask_me',changed:false});
  expect(await requests()).toEqual([]);
  const card=cardOf(reply);
  await expect(confirm(worker,REQUEST,card)).rejects.toMatchObject({code:'malformed'});
  expect(await confirm(worker,REQUEST,card,{reason:'Fictional forgotten clock'})).toMatchObject({outcome:'committed',record:{receiptKind:'attendance_request_submitted'}});
  expect(await requests()).toMatchObject([{status:'pending',reason:'Fictional forgotten clock',employmentId:worker.employmentId}]);
  expect(await clockedDays()).toBe(0);
 });

 it('plans overtime from its start and end',async()=>{
  const reply=await run(worker,REQUEST,{employmentId:worker.employmentId,date:calendarDate(7),kind:'self_overtime',plannedStart:'18:00',plannedEnd:'19:30'});
  expect(await confirm(worker,REQUEST,cardOf(reply),{reason:'Fictional release work'})).toMatchObject({outcome:'committed'});
  const [row]=await owner.db.select({minutes:schema.attendanceCorrection.requestedOtMinutes}).from(schema.attendanceCorrection).where(eq(schema.attendanceCorrection.tenantId,b.tenantId));
  expect(row.minutes).toBe(90);
 });

 it('refuses another person\'s employment, times that do not fit, and a day that already waits',async()=>{
  const ask=(who:Login,input:Record<string,unknown>)=>run(who,REQUEST,{date:yesterday(),kind:'incomplete_entry',checkIn:'09:00',checkOut:'18:00',...input});
  expect(await ask(colleague,{employmentId:worker.employmentId})).not.toMatchObject({answer:'ask_me'});
  expect(await ask(hr,{employmentId:worker.employmentId})).not.toMatchObject({answer:'ask_me'});
  expect(await ask(worker,{employmentId:worker.employmentId,kind:'self_overtime'})).not.toMatchObject({answer:'ask_me'});
  await correction(worker);
  expect(await ask(worker,{employmentId:worker.employmentId})).not.toMatchObject({answer:'ask_me'});
  expect(await requests()).toHaveLength(1);
 });
});

describe('cancelling an own request',()=>{
 const CANCEL='attendance.cancel_own_request';
 it('cancels the person\'s own waiting request, and refuses anyone else\'s and an overtime plan',async()=>{
  const {correctionId}=await correction(worker),plan=await overtime(worker);
  for(const [who,requestId] of [[colleague,correctionId],[boss,correctionId],[worker,plan.correctionId]] as const)
   expect(await run(who,CANCEL,{requestId})).not.toMatchObject({answer:'ask_me'});
  const card=cardOf(await run(worker,CANCEL,{requestId:correctionId}));
  expect(await statusOf(correctionId)).toBe('pending');
  expect(await confirm(worker,CANCEL,card)).toMatchObject({outcome:'committed',record:{receiptKind:'attendance_request_cancelled',receiptTargetId:correctionId}});
  expect([await statusOf(correctionId),await statusOf(plan.correctionId)]).toEqual(['cancelled','pending']);
 });
});

describe('deciding a request',()=>{
 const DECIDE='attendance.decide_request';
 it('takes the person\'s decision and, for a rejection, their reason',async()=>{
  const first=await overtime(worker,7),second=await overtime(worker,8);
  expect(await run(hr,DECIDE,{requestId:first.correctionId,decision:'approved'})).toMatchObject({ok:false,refusal:{kind:'invalid_input'}});
  const approve=cardOf(await run(hr,DECIDE,{requestId:first.correctionId})),reject=cardOf(await run(hr,DECIDE,{requestId:second.correctionId}));
  await expect(confirm(hr,DECIDE,approve)).rejects.toMatchObject({code:'malformed'});
  await expect(confirm(hr,DECIDE,reject,{decision:'rejected'})).rejects.toMatchObject({code:'malformed'});
  expect(await confirm(hr,DECIDE,approve,{decision:'approved'})).toMatchObject({outcome:'committed',record:{receiptKind:'attendance_request_decided'}});
  expect(await confirm(hr,DECIDE,reject,{decision:'rejected',rejectReason:'Fictional reason: not needed'})).toMatchObject({outcome:'committed'});
  expect([await statusOf(first.correctionId),await statusOf(second.correctionId)]).toEqual(['approved','rejected']);
 });
 it('never lets a person decide their own, or a request that is not theirs to decide',async()=>{
  const own=await overtime(hr),theirs=await overtime(worker);
  expect(await run(hr,DECIDE,{requestId:own.correctionId})).not.toMatchObject({answer:'ask_me'});
  const stranger=await login('Fictional Attendance Other Lead','manager',b.deptB);
  expect(await run(stranger,DECIDE,{requestId:theirs.correctionId})).not.toMatchObject({answer:'ask_me'});
 });
});

describe('the Attendance reads',()=>{
 const read=async(who:Login,name:string,input:Record<string,unknown>={})=>{
  const result=await invokeRead(contract(name),who.ctx,input);
  if(!result.ok)throw Error(name+' was refused: '+JSON.stringify(result.refusal));
  return {product:revealInProduct(result.output.value) as Record<string,unknown>,sent:JSON.stringify(result.output.value)};
 };
 it('gives a person their own requests only, without the reason they typed',async()=>{
  const mine=await correction(worker);
  const {product,sent}=await read(worker,'attendance.own_requests',{employmentId:worker.employmentId});
  expect(product).toMatchObject([{id:mine.correctionId,status:'pending',requestKind:'incomplete_entry'}]);
  for(const hidden of [mine.correctionId,'Fictional forgotten clock'])expect(sent).not.toContain(hidden);
  for(const who of [colleague,boss,hr])
   expect(await invokeRead(contract('attendance.own_requests'),who.ctx,{employmentId:worker.employmentId})).toMatchObject({ok:false,refusal:{code:'subject_not_authorised'}});
 });
 it('gives an administrator what still waits and the month, with names held, and a lead their team\'s counts',async()=>{
  await correction(worker);
  const waiting=await read(hr,'attendance.applications',{companyIds:[b.companyId],status:'pending'});
  expect(waiting.product).toMatchObject({total:1,hasNext:false,requests:[{employee:'Fictional Attendance Worker',status:'pending'}]});
  expect(waiting.sent).not.toContain('Fictional Attendance Worker');
  const month=await read(hr,'attendance.month_summary',{month:yesterday().slice(0,7),companyIds:[b.companyId]});
  expect((month.product.employees as {name:string}[]).map(row=>row.name)).toContain('Fictional Attendance Worker');
  expect(month.sent).not.toContain('Fictional Attendance Worker');
  expect((await read(boss,'attendance.team_today')).product).toMatchObject({present:0,late:0,halfDay:0,absent:0});
 });
});
