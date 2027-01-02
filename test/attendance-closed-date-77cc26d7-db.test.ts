/** Board 77cc26d7, step 2 — what people read who meet a date that HR has closed, on a real database with real rights and the real actions, pages
 * and phone routes:
 *
 *  - the employee, on the web and in the app: that HR closed the date, and to ask HR;
 *  - HR and an approver, on the web and in the app: that an administrator has to unlock it first;
 *  - in each of the six languages, with the date, and never with the name of an administrator;
 *  - where the database itself refuses, because the date was closed while the service was working: the same words, without an SQL text.
 * That each of these ways is refused and changes nothing is proven in attendance-close-paths-77cc26d7-db. MAY 2026, as in the other tests of this
 * item. All names are invented. */
import {randomUUID} from 'node:crypto';
import {createElement,type ReactNode} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {NextIntlClientProvider} from 'next-intl';
import {and,eq} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown,locale:'en'}));
vi.mock('../lib/session',async importOriginal=>({...(await importOriginal<typeof import('../lib/session')>()),getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session,getMobileSession:async()=>state.session}));
vi.mock('next/cache',async importOriginal=>({...await importOriginal<typeof import('next/cache')>(),revalidatePath:vi.fn(),revalidateTag:vi.fn()}));
vi.mock('next/navigation',async importOriginal=>({...await importOriginal<typeof import('next/navigation')>(),
 redirect:vi.fn((url:string)=>{throw new Error(`NEXT_REDIRECT ${url}`);}),notFound:vi.fn(()=>{throw new Error('NEXT_NOT_FOUND');}),
 useRouter:()=>({push:()=>undefined,replace:()=>undefined,refresh:()=>undefined,prefetch:()=>undefined}),usePathname:()=>'/attendance',useSearchParams:()=>new URLSearchParams()}));
vi.mock('next/headers',()=>({headers:async()=>new Headers({'x-pathname':'/attendance'}),cookies:async()=>({get:()=>undefined,getAll:()=>[],has:()=>false})}));
vi.mock('next-intl/server',async()=>{
 const intl=await import('next-intl'),words=async()=>(await import(`../messages/${state.locale}.json`)).default;
 return {getLocale:async()=>state.locale,getTimeZone:async()=>'Asia/Kuala_Lumpur',getNow:async()=>new Date(),getMessages:words,getFormatter:async()=>intl.createFormatter({locale:state.locale,timeZone:'Asia/Kuala_Lumpur'}),
  getTranslations:async(ns?:string|{namespace?:string})=>intl.createTranslator({locale:state.locale,messages:await words(),namespace:(typeof ns==='string'?ns:ns?.namespace) as never,onError:(error:Error)=>{throw error;}})};
});

import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import {POST as withdrawOnPhone} from '../app/api/mobile/v2/attendance/applications/[id]/withdraw/route';
import {POST as correctOnPhone} from '../app/api/mobile/v2/attendance/corrections/route';
import {POST as overtimeOnPhone} from '../app/api/mobile/v2/attendance/overtime-plans/route';
import {decideCorrectionAction} from '../app/attendance/actions';
import {attendanceHistoryBulkAction} from '../app/attendance/application-history/actions';
import {saveAttendanceClockDataAction,saveAttendanceDayScheduleAction} from '../app/attendance/individual/[date]/actions';
import HrDayPage from '../app/attendance/individual/[date]/page';
import {requestOwnAttendanceDayAction} from '../app/attendance/my-records/[date]/actions';
import MyDayPage from '../app/attendance/my-records/[date]/page';
import {myCancelAttendanceRequest,myRequestCorrection,myRequestOvertime} from '../app/me/actions';
import {requestAttendanceCorrection} from '../core/attendance';
import {clockFingerprint} from '../core/attendance-punch-change';
import {decideTaskV2} from '../core/mobile-approvals';
import type {SessionContext} from '../db/client';
import * as s from '../db/schema';
import {attendanceClosedMessage} from '../lib/attendance-closed-message';
import {parseDatabaseErrorRef} from '../lib/database-error-token';
import {publicErrorMessage} from '../lib/public-error';
import {attendanceDayEditor} from '../packs/attendance/day-adjustment';
import {attendanceApplicationDetail} from '../packs/attendance/service';
import {closeAll,migrateTestDb,owner} from './harness';
import {lockDates,openDates,personWith} from './helpers/attendance-close-fixture';
import {clocked,deductionBase,may,worker,type Deductions,type Hired} from './helpers/attendance-deduction-fixture';
import {configureAttendanceSubmissionFixtures} from './helpers/attendance-submission-fixture';
import {resolveServerTree} from './helpers/server-tree';

const WORDS={en,ms,zh,ta,th,vi:vi_},LOCALES=Object.keys(WORDS) as (keyof typeof WORDS)[];
/** DATE has clock times; on ASKED the employee's request waits. */
const DATE=may(6),ASKED=may(7),SHOWN={[DATE]:'06-May-2026',[ASKED]:'07-May-2026'} as Record<string,string>;
const own=(date:string,locale:keyof typeof WORDS='en')=>WORDS[locale].attendance.closedDate.ownDates.replace('{dates}',SHOWN[date]);
const hrs=(date:string,locale:keyof typeof WORDS='en')=>WORDS[locale].attendance.closedDate.hrDates.replace('{dates}',SHOWN[date]);
let f:Deductions,who:Hired,id:string,me:SessionContext,hr:SessionContext,/** HR of the company, who is a person: only a person can decide. */approver:SessionContext,waiting:string;

const as=(ctx:SessionContext,locale='en')=>{state.session=ctx;state.locale=locale;};
const form=(fields:Record<string,string>)=>{const data=new FormData();for(const [key,value] of Object.entries(fields))data.set(key,value);return data;};
/** Where the action sends the browser. */
async function sentTo(work:Promise<unknown>):Promise<URL>{
 const answer=await work.then(value=>({value}),(error:Error)=>({error}));
 if(!('error' in answer)||!answer.error.message.startsWith('NEXT_REDIRECT '))throw Error(`not sent anywhere: ${'error' in answer?answer.error.stack:JSON.stringify(answer.value)}`);
 return new URL(answer.error.message.slice('NEXT_REDIRECT '.length),'http://x');
}
const refusal=async(work:Promise<unknown>,key='error')=>(await sentTo(work)).searchParams.get(key);
const page=async(node:Promise<ReactNode>)=>{const html=renderToStaticMarkup(createElement(NextIntlClientProvider,{locale:state.locale,messages:WORDS[state.locale as 'en'],timeZone:'Asia/Kuala_Lumpur'} as never,await resolveServerTree(await node)));return html.replace(/<[^>]+>/g,' ').replace(/&#x27;/g,"'").replace(/&amp;/g,'&').replace(/\s+/g,' ');};
const phone=async(route:(request:Request)=>Promise<Response>,path:string,locale:string,body:Record<string,unknown>)=>{
 const answer=await route(new Request(`https://hr.example.com/api/mobile/v2/attendance${path}`,{method:'POST',headers:{'content-type':'application/json','accept-language':locale},body:JSON.stringify({requestId:randomUUID(),...body})}));
 return {status:answer.status,body:await answer.json() as Record<string,unknown>};
};
const punches=()=>owner.db.select().from(s.attendancePunch).where(and(eq(s.attendancePunch.employmentId,id),eq(s.attendancePunch.attendanceDate,DATE))).orderBy(s.attendancePunch.punchAt);

beforeAll(async()=>{
 await migrateTestDb();f=await deductionBase();await configureAttendanceSubmissionFixtures(f.b);
 who=await worker(f,{ruleId:null,name:'Fictional subject'});id=who.employmentId;me=await personWith(f,'employee',[null],who.personId);hr=await personWith(f,'hr_admin',[f.b.companyId]);
 await clocked(f,id,DATE,'09:00','18:00');
 waiting=(await requestAttendanceCorrection(me,{employmentId:id,date:ASKED,checkIn:'09:00',checkOut:'18:00',reason:'Fictional missed clocking'})).correctionId;
 await lockDates(f,id,[DATE,ASKED]);
 approver=await personWith(f,'hr_admin',[f.b.companyId],(await worker(f,{ruleId:null,name:'Fictional approver'})).personId);
},240_000);
beforeEach(()=>{as(me);});
afterAll(closeAll);

describe('77cc26d7 · the employee meets a closed date',()=>{
 it('a correction, overtime and a withdrawal on the web, in six languages',async()=>{
  for(const locale of LOCALES){
   as(me,locale);
   expect(await refusal(myRequestCorrection(form({date:DATE,checkIn:'09:00',checkOut:'18:30',reason:'Fictional reason',section:'incomplete'}))),locale).toBe(own(DATE,locale));
   expect(await refusal(myRequestOvertime(form({date:DATE,plannedStart:'18:00',plannedEnd:'19:00',reason:'Fictional reason'}))),locale).toBe(own(DATE,locale));
   expect(await refusal(myCancelAttendanceRequest(form({correctionId:waiting}))),locale).toBe(own(ASKED,locale));
  }
  expect(own(DATE)).toBe('HR has closed attendance for 06-May-2026. Ask HR if something needs to change.');
 },240_000);

 it('their own day page says it',async()=>{
  const sent=await sentTo(requestOwnAttendanceDayAction(form({date:DATE,checkIn:'09:00',checkOut:'18:30',reason:'Fictional reason'})));expect(sent.pathname).toBe(`/attendance/my-records/${DATE}`);expect(sent.searchParams.get('correctionError')).toBe('closedDate.own');
  for(const locale of ['en','ta'] as const){as(me,locale);expect(await page(MyDayPage({params:Promise.resolve({date:DATE}),searchParams:Promise.resolve({correctionError:'closedDate.own'})})),locale).toContain(WORDS[locale].attendance.closedDate.own);}
 },240_000);

 it('the app says it in its own language: a correction, overtime and a withdrawal',async()=>{
  for(const locale of LOCALES){
   const said=(date:string)=>({status:200,body:{outcome:'refused',code:'invalid',message:own(date,locale),localized:true}});
   expect(await phone(correctOnPhone,'/corrections',locale,{date:DATE,checkIn:'09:00',checkOut:'18:30',reason:'Fictional reason'}),locale).toEqual(said(DATE));
   expect(await phone(overtimeOnPhone,'/overtime-plans',locale,{date:DATE,plannedStart:'18:00',plannedEnd:'19:00',reason:'Fictional reason'}),locale).toEqual(said(DATE));
   expect(await phone(withdrawOnPhone,`/applications/${waiting}/withdraw`,locale,{}),locale).toEqual(said(ASKED));
  }
 },240_000);
});

describe('77cc26d7 · HR and an approver meet a closed date',()=>{
 it('the day page: clock times and another shift',async()=>{
  as(hr);
  const rows=await punches(),sent=await sentTo(saveAttendanceClockDataAction(form({employmentId:id,date:DATE,reason:'Fictional reason',clockChanges:JSON.stringify({version:1,baseline:clockFingerprint(rows),entries:[{punchAt:'09:00',direction:'in'},{punchAt:'18:30',direction:'out'}]})})));
  expect([sent.pathname,sent.searchParams.get('error')]).toEqual([`/attendance/individual/${DATE}`,'closedDate.hr']);
  for(const locale of ['en','th'] as const){
   as(hr,locale);expect(await page(HrDayPage({params:Promise.resolve({date:DATE}),searchParams:Promise.resolve({emp:id,error:'closedDate.hr'})})),locale).toContain(WORDS[locale].attendance.closedDate.hr);
   const day=form({employmentId:id,date:DATE,kind:'schedule',shiftId:who.shiftId,dayKind:'off_day',reason:'Fictional reason',confirmPayrollRecalculation:'on',baseline:(await attendanceDayEditor(hr,id,DATE))!.baseline});
   expect(await saveAttendanceDayScheduleAction(day),locale).toEqual({ok:false,message:hrs(DATE,locale)});
  }
  expect(hrs(DATE)).toBe('Attendance is closed for 06-May-2026. An administrator must unlock it first.');
 },240_000);

 it('a request that still waits on a closed date: decided alone, and with others in one go',async()=>{
  const detail=(await attendanceApplicationDetail(approver,[f.b.companyId],waiting))!;expect(detail.canDecide).toBe(true);
  for(const locale of LOCALES){
   as(approver,locale);
   expect(await refusal(decideCorrectionAction(form({correctionId:waiting,decision:'approved',workflowStage:String(detail.workflow?.currentStage??'')}))),locale).toBe(hrs(ASKED,locale));
   expect(await attendanceHistoryBulkAction({items:[{id:waiting,stage:detail.workflow?.currentStage??null,participantSlot:detail.workflow?.currentParticipantSlot??null}],decision:'approved',reason:''}),locale).toEqual([{id:waiting,status:'failed',message:hrs(ASKED,locale)}]);
  }
 },240_000);

 it('an approver with the app, in the language of the app',async()=>{
  const detail=(await attendanceApplicationDetail(approver,[f.b.companyId],waiting))!,expected={stageIndex:detail.workflow?.currentStage??null,participantSlot:detail.workflow?.currentParticipantSlot??null};
  for(const locale of ['en','zh'] as const)
   expect(await decideTaskV2(approver,'attendance',waiting,{requestId:randomUUID(),decision:'approve',expected} as Parameters<typeof decideTaskV2>[3],locale),locale).toEqual({outcome:'refused',code:'decision_refused',message:hrs(ASKED,locale),localized:true});
 },240_000);
});

describe('77cc26d7 · the database itself refuses',()=>{
 it('for a date closed while the service was working: the same words, and a reference instead of an SQL text',async()=>{
  const error:unknown=await owner.db.update(s.attendance).set({lateMinutes:1}).where(and(eq(s.attendance.employmentId,id),eq(s.attendance.attendanceDate,DATE))).then(()=>null,one=>one);expect(error).not.toBeNull();
  for(const locale of LOCALES){state.locale=locale;expect(await attendanceClosedMessage(error,true),locale).toBe(WORDS[locale].attendance.closedDate.own);expect(await attendanceClosedMessage(error,false),locale).toBe(WORDS[locale].attendance.closedDate.hr);}
  const text=publicErrorMessage(error);expect(parseDatabaseErrorRef(text)).toMatchObject({kind:'rule',reason:'attendanceClosed'});expect(text).toMatch(/^Attendance is closed for one of these dates, so nothing was saved\. An administrator must unlock it first\. Reference DB-RAC-/);expect(text).not.toMatch(/update|attendance_closed|late_minutes/i);
  expect(await attendanceClosedMessage(new Error('Fictional other refusal'),true)).toBeNull();
 },120_000);

 it('once the date is unlocked, the same correction is sent',async()=>{
  await openDates(id);const sent=await sentTo(myRequestCorrection(form({date:DATE,checkIn:'09:00',checkOut:'18:30',reason:'Fictional reason',section:'incomplete'})));expect(sent.searchParams.get('error')).toBeNull();expect(sent.searchParams.get('toast')).toBe('Attendance request submitted');
 },120_000);
});
