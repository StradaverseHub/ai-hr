/** Board b0cdd1da — OT Claimable Condition at every door that asks for overtime, on a real database: the web form with one date and
 * with several, Request On Behalf by HR and by a superior, the mobile app, the assistant's reviewed path and its tool, and HR's
 * attestation on the day screen. (The automatic plans: overtime-claim-auto-plans; Replacement Credit: overtime-claim-replacement.)
 *
 *  - without a template, and with only an inactive one, every door files as before; the record says that none matched;
 *  - Not Entitled and Replacement Leave Only are refused at each door in its own words, and nothing is saved;
 *  - Replacement Leave Only files for an employee the overtime law may protect, and the record says so (D3);
 *  - a request keeps the version that decided it; nobody writes a record for a request that is not their own transaction's. */
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createTranslator} from 'next-intl';
import {eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as s from '../db/schema';
import {requestOwnOvertimePlanV2} from '../core/mobile-attendance';
import {ACTION_NAVIGATION_FIELD} from '../lib/action-navigation';
import {formatDmy} from '../lib/date-display';
import {pgSqlState} from '../lib/db-error';
import {REQUEST_CORRECTION_STEPS} from '../packs/attendance/changes';
import {attendanceCorrectionPreparedDigest,overtimeApplicationPreview,prepareAttendanceCorrectionRequestTx,requestAttendanceCorrection,requestAttendanceCorrectionTx,saveOvertimeClaimTemplate} from '../packs/attendance/service';
import {grantAssistant} from '../core/assistant-grant';
import {adminCtx,closeAll,entitledCtx,migrateTestDb,owner,resetDb,setModule,type Base} from './harness';
import {createAttendancePolicyStorageFixtures} from './attendance-policy-storage-fixture';
import {seedAttendanceSubmissionBase} from './helpers/attendance-submission-fixture';
import {actor,corrections,day,reports,shifts,worker,type Actor} from './helpers/overtime-application-fixture';
import {decisions,salary,template} from './helpers/overtime-claim-fixture';

const state=vi.hoisted(()=>({session:null as unknown,admin:null as unknown,scopeIds:[] as string[]}));
vi.mock('../lib/session',async original=>({...(await original<typeof import('../lib/session')>()),getSession:async()=>state.session}));
vi.mock('../lib/scope',()=>({scopedAdmin:async()=>({s:state.admin,scopeIds:state.scopeIds})}));
vi.mock('next/cache',()=>({revalidatePath:vi.fn(()=>undefined),revalidateTag:vi.fn(()=>undefined)}));
vi.mock('next/navigation',()=>({redirect:(path:string):never=>{throw new Error(`NEXT_REDIRECT:${path}`);},notFound:vi.fn(()=>undefined)}));
vi.mock('next-intl/server',async()=>{
 const {createTranslator:make}=await import('next-intl'),{readFileSync:read}=await import('node:fs'),{fileURLToPath}=await import('node:url');
 const messages=JSON.parse(read(fileURLToPath(new URL('../messages/en.json',import.meta.url)),'utf8'));
 return{getLocale:async()=>'en',getTranslations:async(ns:string|{namespace?:string})=>make({locale:'en',messages,namespace:(typeof ns==='string'?ns:ns?.namespace) as never,onError:e=>{throw e;}})};
});
const {myRequestOvertime}=await import('../app/me/actions');
const {submitUnclockedAttendanceWorkAction}=await import('../app/attendance/individual/[date]/actions');

const words=(locale:'en'|'ms',key:string,date?:string)=>createTranslator({locale,messages:JSON.parse(readFileSync(new URL(`../messages/${locale}.json`,import.meta.url),'utf8')),namespace:'overtimeClaim.apply' as never})(key as never,(date?{date:formatDmy(date)}:{}) as never) as string;
const NONE='You are not eligible to apply for Overtime Pay or Replacement Leave. Please contact your HR Administrator for assistance.';
const REASON='Fictional stock count';

let b:Base,admin:SessionContext,me:Actor,hr:Actor,superior:Actor,kit:Awaited<ReturnType<typeof shifts>>;
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{
 await resetDb();b=await seedAttendanceSubmissionBase();await setModule(b.tenantId,'attendance','active');admin=adminCtx(b);kit=await shifts(b);
 me=await worker(b,'Fictional applicant',kit.day.id);hr=await actor(b,'Fictional HR',{role:'hr_admin'});
 // Two levels up: neither the salary nor its absence is readable to this person.
 const direct=await actor(b,'Fictional direct superior',{role:'manager'});superior=await actor(b,'Fictional indirect superior',{role:'manager'});
 await reports(b,me,direct);await reports(b,direct,superior);
 state.session=me.ctx;state.admin=admin;state.scopeIds=[b.companyId];
});

const post=(fields:Record<string,string>)=>{const fd=new FormData();for(const [k,v] of Object.entries(fields))fd.set(k,v);return fd;};
/** What a door answers: the refusal's own words, or null when the request is filed. */
type Door=(dates:string[])=>Promise<string|null>;
const single=(sender:Actor):Door=>async([date])=>{
 state.session=sender.ctx;
 try{await myRequestOvertime(post({date,plannedStart:'17:30',plannedEnd:'19:30',reason:REASON,...(sender===me?{}:{onBehalfOf:me.employmentId})}));}
 catch(error){const url=/^NEXT_REDIRECT:(.*)$/.exec((error as Error).message)?.[1];if(!url)throw error;return new URL(url,'https://example.invalid').searchParams.get('error');}
 throw new Error('No redirect');
};
const several=(sender:Actor):Door=>async dates=>{
 state.session=sender.ctx;const from=dates[0],to=dates.at(-1)!,onBehalf=sender!==me;
 const rows=await overtimeApplicationPreview(sender.ctx,{employmentId:me.employmentId,onBehalf,from,to});
 const answer=await myRequestOvertime(post({[ACTION_NAVIGATION_FIELD]:'client',date:from,dateTo:to,plannedStart:'17:30',plannedEnd:'19:30',reason:REASON,...(onBehalf?{onBehalfOf:me.employmentId}:{}),
  dates:JSON.stringify(dates.map(date=>({date,start:'17:30',end:'19:30',seen:rows!.find(row=>row.date===date)!.seen})))}));
 return answer&&'error' in answer?answer.error??'':null;
};
const mobile=(locale:'en'|'ms'):Door=>async([date])=>{
 const answer=await requestOwnOvertimePlanV2(me.ctx,me.employmentId,{requestId:randomUUID(),date,plannedStart:'17:30',plannedEnd:'19:30',reason:REASON},locale);
 if(answer.outcome==='submitted')return null;
 // The sentence is in the language of the app, and says so: without `localized` an app that is not in English prints only its general one (77cc26d7).
 expect(answer.localized,answer.message).toBe(true);return `${answer.code}: ${answer.message}`;
};
const native=(date:string)=>({employmentId:me.employmentId,date,plannedStartTime:'17:30',plannedEndTime:'19:30',requestedOtMinutes:120,reason:REASON,requestKind:'self_overtime' as const});
/** The assistant's own-request card: prepared, reviewed, confirmed. */
const reviewed:Door=async([date])=>{
 try{
  const expectedDigest=await withTenant(me.ctx,async tx=>attendanceCorrectionPreparedDigest(me.ctx,await prepareAttendanceCorrectionRequestTx(tx,me.ctx,native(date))));
  await withTenant(me.ctx,tx=>requestAttendanceCorrectionTx(tx,me.ctx,native(date),{expectedDigest}));return null;
 }catch(error){return (error as Error).name;}
};
const plain=[['the web form, one date',()=>single(me)],['the web form, several dates',()=>several(me)],['the mobile app',()=>mobile('en')],['the assistant',()=>reviewed],
 ['HR on behalf, one date',()=>single(hr)],['HR on behalf, several dates',()=>several(hr)],['an indirect superior on behalf, one date',()=>single(superior)],['an indirect superior on behalf, several dates',()=>several(superior)]] as const;
/** Two dates of its own for each door, so that no door meets what another one filed. */
const datesOf=(index:number)=>[day(20+index*3),day(21+index*3)];
const filed=async()=>(await corrections(me.employmentId)).map(row=>row.attendanceDate);

describe('every door',()=>{
 it.each([['no template',false],['one that is switched off',true]] as const)('%s: files as before, and the record says that nothing matched',async(_name,inactive)=>{
  if(inactive)await template(admin,{active:false});
  const expected:string[]=[];
  for(const [index,[name,door]] of plain.entries()){
   const dates=name.endsWith('several dates')?datesOf(index):datesOf(index).slice(0,1);expected.push(...dates);
   expect(await door()(dates),name).toBeNull();
  }
  expect(await filed()).toEqual(expected);
  const rows=await decisions(me.employmentId),requests=await corrections(me.employmentId);
  expect(rows.map(row=>row.attendanceCorrectionId).sort()).toEqual(requests.map(row=>row.id).sort());
  expect(new Set(rows.map(row=>JSON.stringify([row.versionId,row.entitlement,row.result,row.shiftId,row.scheduleGroupId])))).toEqual(new Set([JSON.stringify([null,'both','allowed',null,null])]));
 },240_000);

 it('Not Entitled is refused in the words of each door, and nothing is saved',async()=>{
  await template(admin,{entitlement:'none',name:'Fictional secret name',salaryFrom:'1000'});await salary(b,me,9000);
  expect(words('en','none')).toBe(NONE);
  const behalf=words('en','noneBehalf');expect(behalf).toMatch(/^This employee is not eligible/);
  const answers:Record<string,string|null>={};
  for(const [index,[name,door]] of plain.entries())answers[name]=await door()(name.endsWith('several dates')?datesOf(index):datesOf(index).slice(0,1));
  answers['the mobile app in Malay']=await mobile('ms')([day(80)]);
  for(const answer of Object.values(answers))expect(answer).not.toMatch(/Fictional secret|1,?000/);
  expect(answers).toMatchObject({'the web form, one date':NONE,'the mobile app':`invalid: ${NONE}`,'the mobile app in Malay':`invalid: ${words('ms','none')}`,'the assistant':'OvertimeClaimNotAllowedError',
   'HR on behalf, one date':behalf,'an indirect superior on behalf, one date':behalf});
  for(const name of ['the web form, several dates','HR on behalf, several dates','an indirect superior on behalf, several dates'])expect(answers[name],name).toBeTruthy();
  expect(await filed()).toEqual([]);expect(await decisions(me.employmentId)).toEqual([]);
 },240_000);

 it('Replacement Leave Only sends an employee above the limit to My Leave, and files for one the law may protect',async()=>{
  const {versionId}=await template(admin,{entitlement:'leave'});await salary(b,me,9000,'2020-01-01');
  const [date]=datesOf(0);
  expect(await single(me)([date])).toBe(words('en','leaveOnly',date));
  expect(await single(superior)([date])).toBe(words('en','leaveOnlyBehalf',date));
  expect(await mobile('en')([date])).toBe(`invalid: ${words('en','leaveOnly',date)}`);
  expect(await filed()).toEqual([]);
  await owner.db.delete(s.compensation).where(eq(s.compensation.employmentId,me.employmentId));
  for(const [index,[name,door]] of plain.entries())expect(await door()(name.endsWith('several dates')?datesOf(index):datesOf(index).slice(0,1)),name).toBeNull();
  const rows=await decisions(me.employmentId);
  expect(rows).toHaveLength((await filed()).length);
  expect(new Set(rows.map(row=>JSON.stringify([row.versionId,row.entitlement,row.result])))).toEqual(new Set([JSON.stringify([versionId,'leave','pay_kept'])]));
 },240_000);

 it('Overtime Pay Only files overtime, and an older request keeps its version after the template changes',async()=>{
  const {id,versionId,input}=await template(admin,{entitlement:'pay'});
  expect(await single(me)([day(20)])).toBeNull();
  await saveOvertimeClaimTemplate(admin,{template:{id,versionId,active:true},input:{...input,entitlement:'both'}});
  expect(await single(me)([day(21)])).toBeNull();
  const rows=await decisions(me.employmentId);
  expect(rows.map(row=>[row.workedDate,row.entitlement,row.versionId===versionId])).toEqual([[day(20),'pay',true],[day(21),'both',false]]);
 },60_000);

 it('the form\'s table says which date cannot be claimed, and only the others are filed',async()=>{
  const night=await kit.make('NIGHT','20:00','23:00');
  await template(admin,{entitlement:'none',shiftIds:[night.id]});
  await owner.db.insert(s.rosterAssignment).values({tenantId:b.tenantId,employmentId:me.employmentId,shiftDate:day(21),shiftId:night.id,isRestDay:false});
  const rows=await overtimeApplicationPreview(me.ctx,{employmentId:me.employmentId,onBehalf:false,from:day(20),to:day(22)});
  expect(rows!.map(row=>row.check)).toEqual([{state:'available'},{state:'blocked',reason:'notClaimable'},{state:'available'}]);
  expect(await several(me)([day(20),day(21),day(22)]),'a posted date that is not claimable').toBeTruthy();
  expect(await filed()).toEqual([]);
  state.session=me.ctx;
  const answer=await myRequestOvertime(post({[ACTION_NAVIGATION_FIELD]:'client',date:day(20),dateTo:day(22),plannedStart:'17:30',plannedEnd:'19:30',reason:REASON,
   dates:JSON.stringify([day(20),day(22)].map(date=>({date,start:'17:30',end:'19:30',seen:rows!.find(row=>row.date===date)!.seen})))}));
  expect(answer&&'navigate' in answer).toBe(true);
  expect(await filed()).toEqual([day(20),day(22)]);
 },60_000);

 it('the assistant\'s tool is told only that it may not be claimed',async()=>{
  await setModule(b.tenantId,'assistant','active');await grantAssistant({...admin,grants:[{role:'hr_admin',companyId:null}]},{appUserId:me.userId});
  const asked:SessionContext={...me.ctx,entitlements:(await entitledCtx(b)).entitlements};
  const preview=(date:string)=>withTenant(asked,tx=>REQUEST_CORRECTION_STEPS.preview(tx,asked,{employmentId:me.employmentId,date,kind:'self_overtime',plannedStart:'17:30',plannedEnd:'19:30',reason:REASON}));
  expect(await preview(day(20))).toMatchObject({allowed:true});
  await template(admin,{entitlement:'none',name:'Fictional secret name'});
  const refused=await preview(day(20));
  expect(refused).toMatchObject({allowed:false});expect(JSON.stringify(refused)).toContain('overtime_not_claimable');expect(JSON.stringify(refused)).not.toContain('secret');
 },60_000);

 it('a correction of clock times is not an overtime request and is not checked',async()=>{
  await template(admin,{entitlement:'none'});
  await requestAttendanceCorrection(me.ctx,{employmentId:me.employmentId,date:day(-3),checkIn:'08:30',checkOut:'17:30',reason:REASON});
  expect(await filed()).toEqual([day(-3)]);expect(await decisions(me.employmentId)).toEqual([]);
 },60_000);
});

describe('HR\'s attestation on the day screen',()=>{
 const {fixture}=createAttendancePolicyStorageFixtures({get b(){return b;},get ctx(){return admin;},day});
 it('meets the same rule and says it about the employee',async()=>{
  const f=await fixture('manual','12','actual',true,undefined,0,false,{mode:'none',step:null},120,'earliest',false,undefined,true);
  await template(admin,{entitlement:'none'});
  const date=day(-1),answer=await submitUnclockedAttendanceWorkAction(post({employmentId:f.employmentId,date,reason:REASON,requestedOtMinutes:'30',completeWorkedDay:'on',workStart:`${date}T09:00`,workEnd:`${date}T10:00`}));
  expect(answer).toEqual({ok:false,message:words('en','noneBehalf')});
  expect(await corrections(f.employmentId)).toEqual([]);
 },180_000);
});

describe('the record',()=>{
 it('cannot be written for a request of another transaction, nor with an answer the version does not give',async()=>{
  const {versionId}=await template(admin,{entitlement:'pay'});
  expect(await single(me)([day(20)])).toBeNull();
  const [request]=await corrections(me.employmentId);
  await owner.db.delete(s.overtimeClaimDecision).where(eq(s.overtimeClaimDecision.employmentId,me.employmentId));
  const write=(entitlement:string)=>withTenant(me.ctx,tx=>tx.execute(sql`insert into overtime_claim_decision(tenant_id,employment_id,attendance_correction_id,worked_date,version_id,entitlement,result)
   values(${b.tenantId}::uuid,${me.employmentId}::uuid,${request.id}::uuid,${day(20)}::date,${versionId}::uuid,${entitlement},'allowed')`)).then(()=>'written',error=>pgSqlState(error));
  expect(await write('pay')).toBe('42501');
  const forged=withTenant(me.ctx,async tx=>{
   await requestAttendanceCorrectionTx(tx,me.ctx,native(day(22)));
   await tx.execute(sql`update overtime_claim_decision set entitlement='both'`);
  }).then(()=>'written',error=>pgSqlState(error));
  expect(await forged,'the application role has no right to change a record').toBe('42501');
 },60_000);
});
