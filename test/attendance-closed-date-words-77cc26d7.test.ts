/** Board 77cc26d7, step 2 — the short sentence for somebody who meets a closed date: in six languages, with at most three dates, and never with the
 * name of an administrator. It is given only for the refusal because attendance is closed, and the app prints it alone in every language. The real
 * actions, pages and phone routes are in attendance-closed-date-77cc26d7-db. */
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {JsxEmit,ModuleKind,transpileModule} from 'typescript';
import {describe,expect,it} from 'vitest';
import {z} from 'zod';
import {AttendanceClosedError,closedAttendanceRefusal,isAttendanceClosedRefusal} from '../core/attendance-close-guard';
import {attendanceClosedText} from '../lib/attendance-close-text';
import {parseDatabaseErrorRef} from '../lib/database-error-token';
import {mobileTranslator} from '../lib/mobile-api/server-text';
import {AttendanceCommandRefusal,AttendanceCorrectionResult,AttendanceWithdrawResult,OvertimePlanResult} from '../lib/mobile-api/v2/attendance';
import {TaskDecisionResult} from '../lib/mobile-api/v2/tasks';
import {publicErrorMessage} from '../lib/public-error';

const LOCALES=['en','ms','zh','ta','th','vi'] as const;
/** As postgres.js gives it, inside the error of the query builder. */
const fromDatabase=(code:string,constraint_name?:string)=>Object.assign(new Error('Failed query: update "attendance" set "late_minutes" = $1'),{cause:Object.assign(new Error('attendance is closed'),{name:'PostgresError',code,severity:'ERROR',constraint_name})});

describe('77cc26d7 · the words for a closed date',()=>{
 it('say what is closed and who can help, in six languages that differ',async()=>{
  const seen=new Map<string,Set<string>>();
  for(const locale of LOCALES){
   const t=await mobileTranslator(locale,'attendance');
   for(const [name,dates] of [['none',[]],['one',['2026-05-06']]] as const)for(const own of [true,false]){
    const text=attendanceClosedText(t,dates,own),key=`${name} ${own}`;expect(text,`${locale} ${key}`).not.toMatch(/[{}]|closedDate/);expect(text.length,`${locale} ${key}`).toBeLessThanOrEqual(150);
    expect(text.includes('06-May-2026'),`${locale} ${key}`).toBe(name==='one');seen.set(key,(seen.get(key)??new Set()).add(text));
   }
  }
  expect([...seen].map(([key,texts])=>[key,texts.size])).toEqual([['none true',6],['none false',6],['one true',6],['one false',6]]);
  const en=await mobileTranslator('en','attendance');
  expect(attendanceClosedText(en,[],true)).toBe('HR has closed attendance for this date. Ask HR if something needs to change.');
  expect(attendanceClosedText(en,[],false)).toBe('Attendance is closed for this date. An administrator must unlock it first.');
 });

 it('names three dates, and counts the rest',async()=>{
  const t=await mobileTranslator('en','attendance'),dates=['2026-05-04','2026-05-05','2026-05-06','2026-05-07','2026-05-08'];
  expect(attendanceClosedText(t,dates.slice(0,3),false)).toBe('Attendance is closed for 04-May-2026, 05-May-2026, 06-May-2026. An administrator must unlock it first.');
  expect(attendanceClosedText(t,dates,true)).toBe('HR has closed attendance for 04-May-2026, 05-May-2026, 06-May-2026 and 2 more. Ask HR if something needs to change.');
 });
});

describe('77cc26d7 · which error is a closed date',()=>{
 it('the service with its dates, the database without them, and nothing else',()=>{
  expect(closedAttendanceRefusal(new AttendanceClosedError(['2026-05-06']))).toEqual(['2026-05-06']);
  expect(closedAttendanceRefusal(fromDatabase('23514','attendance_closed'))).toEqual([]);expect(isAttendanceClosedRefusal(fromDatabase('23514','attendance_closed'))).toBe(true);
  // The guard's own refusal of a transaction that could not see a close is a fault of the program, and another CHECK is not this one.
  for(const other of [fromDatabase('25001','attendance_closed'),fromDatabase('23514','attendance_check'),fromDatabase('23514'),new Error('Attendance is closed for 06-May-2026'),null])expect(isAttendanceClosedRefusal(other)).toBe(false);
 });

 it('where a screen has no words of its own, the database refusal still says what to do, and shows no SQL',()=>{
  const text=publicErrorMessage(fromDatabase('23514','attendance_closed'));
  expect(text).toMatch(/^Attendance is closed for one of these dates, so nothing was saved\. An administrator must unlock it first\. Reference DB-RAC-[0-9A-F]{6}\. Error ID ERR-[0-9A-Z]{4}-[0-9A-Z]{4}\.$/);expect(parseDatabaseErrorRef(text)).toMatchObject({kind:'rule',reason:'attendanceClosed'});
 });
});

describe('77cc26d7 · the app',()=>{
 /** The app's own function, with the device's language; what it only draws with is left out. */
 const refusalText=(locale:string)=>{
  const output={exports:{} as {attendanceRefusalText:(refusal:Record<string,unknown>)=>string}},stub:unknown=new Proxy(function(){},{get:(_target,key)=>key===Symbol.toPrimitive?()=>'':stub,apply:()=>stub});
  runInNewContext(transpileModule(readFileSync('mobile/lib/attendance-applications.tsx','utf8'),{compilerOptions:{module:ModuleKind.CommonJS,jsx:JsxEmit.ReactJSX}}).outputText,
   {module:output,exports:output.exports,require:(id:string)=>id==='./i18n'?{appLocale:()=>locale,t:(key:string)=>`[${key}]`}:stub});
  return output.exports.attendanceRefusalText;
 };
 /** What an app reads that was installed before `localized`: the same two shapes, written out as the releases carry them (28 Oct and 9 Nov 2026 for
  * attendance). Only the commands that an app sends are read strictly; an answer never was. */
 const installed={
  attendance:z.object({outcome:z.literal('refused'),code:z.enum(['not_found','module_off','request_conflict','future','pending_exists','payroll_closed','workflow_unavailable','invalid','not_withdrawable']),message:z.string().max(4000).optional(),
   workflowReason:z.enum(['noMatch','tie','unresolved','routeChanged']).optional()}),
  task:z.object({outcome:z.literal('refused'),code:z.enum(['not_found','stale_step','decision_refused']),message:z.string().max(4000).optional()}),
 };
 it('an app from before this release takes the answer with the new field for what it is, and not for a broken one',()=>{
  expect(Object.keys(AttendanceCommandRefusal.shape).filter(field=>field!=='localized').sort()).toEqual(Object.keys(installed.attendance.shape).sort());
  const unionOf=z.discriminatedUnion as unknown as (key:string,options:readonly z.ZodType[])=>z.ZodType;
  for(const [name,now] of Object.entries({AttendanceCorrectionResult,AttendanceWithdrawResult,OvertimePlanResult})){
   const answer={outcome:'refused',code:'invalid',message:'HR telah menutup kehadiran bagi 06-May-2026.',localized:true};
   expect(now.parse(answer),name).toEqual(answer);
   const before=unionOf('outcome',[now.options[0],installed.attendance]).safeParse(answer);expect(before.success,name).toBe(true);
   expect(before.data,name).toEqual({outcome:'refused',code:'invalid',message:answer.message});
   // The next addition is as safe: today's app reads an answer with a field that it does not know.
   expect(now.safeParse({...answer,laterField:'fictional'}).success,name).toBe(true);
  }
  const task={outcome:'refused',code:'decision_refused',message:'Kehadiran bagi 06-May-2026 telah ditutup.',localized:true};
  expect(TaskDecisionResult.parse(task)).toEqual(task);expect(installed.task.parse(task)).toEqual({outcome:'refused',code:'decision_refused',message:task.message});
 });

 it('prints a sentence in the reader\'s language alone, and an English one only in English',()=>{
  const said='Majikan anda telah menutup kehadiran.';
  for(const locale of LOCALES)expect(refusalText(locale)({outcome:'refused',code:'invalid',message:said,localized:true}),locale).toBe(said);
  const english={outcome:'refused',code:'invalid',message:'Fictional sentence.'};
  expect(refusalText('en')(english)).toBe('[attRefusalInvalid] Fictional sentence.');expect(refusalText('ms')(english)).toBe('[attRefusalInvalid]');
 });
});
