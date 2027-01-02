/** Board 77cc26d7, step 2 — what the screens say about closing attendance, in six languages, from states written out by hand: the status of a
 * period and of one date, what waits, and what a period that is not over counts. */
import {readFileSync} from 'node:fs';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createTranslator,NextIntlClientProvider} from 'next-intl';
import {describe,expect,it,vi} from 'vitest';

// The unlock form stands in the panel of a date; its action needs a server and is not called here.
vi.mock('../app/attendance/payroll-results/close-actions',()=>({unlockAttendanceAction:vi.fn()}));

import {AttendancePayDates} from '../app/attendance/payroll-results/[employmentId]/dates-table';
import {AttendancePayTable} from '../app/attendance/payroll-results/list-table';
import {AttendanceCloseStatus} from '../components/attendance-close-status';
import {AttendancePayDay} from '../components/attendance-pay-lines';
import {locales} from '../i18n/config';
import {messagesForLocale} from '../i18n/catalogs';
import type {AttendanceCloseState,CloseDifference,CloseHistoryEntry} from '../lib/attendance-close';
import {CLOSE_STATE_TEXT_KEYS,closeFailureText,closeHistoryText,closeOpenItemLines,closeStateLines} from '../lib/attendance-close-text';
import {attendancePayDates,attendancePayNoDate} from '../lib/attendance-pay-results';
import type {AttendancePaySay} from '../lib/attendance-pay-text';
import {FACTS,FULL,ROWS,closeState} from './helpers/attendance-pay-data';

const SOURCES=['app/attendance/payroll-results/page.tsx','app/attendance/payroll-results/list-table.tsx','app/attendance/payroll-results/status-counts.tsx','app/attendance/payroll-results/[employmentId]/page.tsx',
 'app/attendance/payroll-results/[employmentId]/dates-table.tsx','components/attendance-pay-lines.tsx','app/attendance/payroll-results/close-ticks.tsx','app/attendance/payroll-results/closing.tsx','app/attendance/payroll-results/close-window.tsx',
 'app/attendance/payroll-results/[employmentId]/unlock-button.tsx','components/attendance-unlock.tsx','components/attendance-close-details.tsx'].map(path=>readFileSync(new URL('../'+path,import.meta.url),'utf8'));
const WRITTEN=[...new Set(SOURCES.flatMap(source=>[...source.matchAll(/\btClose\('([a-zA-Z_.]+)'/g),...source.matchAll(/\bclose\('([a-zA-Z_.]+)'/g),...source.matchAll(/'((?:button|ticks|window|unlock|history|item|failure)\.[a-zA-Z_.]+)'/g)].map(found=>found[1])))];
/** The keys that a window puts together from a part of it. */
const PARTS=[...['ready','waiting','clock','other','closed'].map(one=>`window.line.${one}`),...['waiting','clock','other'].map(one=>`window.show.${one}`),...['attendance','setting'].map(one=>`window.left.${one}`),...['slow','many','failed','loading','title'].map(one=>`counts.${one}`)];
const VALUES={count:2,date:'01-Jun-2026',closed:29,days:31,max:10_000,period:'01-May-2026 to 31-May-2026',companies:'Contoh Retail Sdn Bhd',from:'2.00',to:'3.00',done:1,total:2,employees:2,name:'Nurul Aina binti Contoh',reason:'x',remark:'x',leave:'x',by:'x',what:'x',item:'x',dates:'04-May-2026'};
/** Every key of the closing texts. */
const keysOf=(part:unknown,path=''):string[]=>typeof part==='string'?[path.slice(1)]:Object.entries(part as Record<string,unknown>).flatMap(([key,value])=>keysOf(value,`${path}.${key}`));
const say=(messages:unknown,locale:string)=>createTranslator({locale,messages:messages as never,namespace:'attendance.closing' as never,onError:(error:Error)=>{throw error;}}) as unknown as AttendancePaySay;
const render=(messages:unknown,locale:string,element:unknown,props:Record<string,unknown>)=>renderToStaticMarkup(createElement(NextIntlClientProvider,{locale,messages,timeZone:'Asia/Kuala_Lumpur',onError:(error:Error)=>{throw error;}} as never,createElement(element as never,props as never)));
const words=(html:string)=>html.replace(/<[^>]+>/g,' ').replace(/&#x27;/g,"'").replace(/\s+/g,' ').trim();

describe('77cc26d7 · the closing status in six languages',()=>{
 it.each(locales)('%s: every text exists, takes its values and is in its own words',async locale=>{
  expect(WRITTEN.length).toBeGreaterThan(3);
  const messages=await messagesForLocale(locale),t=say(messages,locale),en=say(await messagesForLocale('en'),'en');
  const all=keysOf((messages as unknown as {attendance:{closing:unknown}}).attendance.closing);expect([...WRITTEN,...CLOSE_STATE_TEXT_KEYS,...PARTS].filter(key=>!all.includes(key))).toEqual([]);
  for(const key of all){
   const text=t(key,VALUES);expect(text.trim(),key).not.toBe('');expect(text,key).not.toMatch(/\[\[|\{/);if(locale!=='en')expect(text,key).not.toBe(en(key,VALUES));
  }
  for(const html of [render(messages,locale,AttendancePayTable,{rows:ROWS,showCompany:true}),render(messages,locale,AttendancePayDates,{employmentId:'e1',name:'Nurul Aina binti Contoh',dates:attendancePayDates([FULL]),facts:FACTS,states:new Map([['2026-05-04',closeState({status:'pending',days:1,missingClock:1,waiting:1})]])})])
   expect(words(html)).not.toMatch(/closing\.|payResults\.|\[\[/);
 });
});

describe('77cc26d7 · what stands below the status',()=>{
 const PERIOD='2026-05-31',lines=async(state:AttendanceCloseState|null,to?:string)=>closeStateLines(state,say(await messagesForLocale('en'),'en'),to).map(line=>line.warn?`! ${line.text}`:line.text);
 it('a period: what waits, by its kind; the day it was closed; how many dates were unlocked or are still open',async()=>{
  expect(await lines(closeState(),PERIOD)).toEqual([]);
  expect(await lines(closeState({status:'pending',waiting:4,overtimeRequests:1,otherRequests:2,offline:1,missingClock:2}),PERIOD)).toEqual(['1 overtime request waiting','2 attendance requests waiting','1 date has an offline clocking to check','2 dates without a clock in or clock out']);
  expect(await lines(closeState({status:'closed',closed:31,closedOn:'2026-06-01'}),PERIOD)).toEqual(['01-Jun-2026']);
  expect(await lines(closeState({status:'unlocked',closed:30,unlocked:1,closedOn:'2026-06-01'}),PERIOD)).toEqual(['1 date','30 of 31 dates closed']);
  expect(await lines(closeState({status:'closed',closed:31,closedOn:'2026-06-01',leaveChanged:2}),PERIOD)).toEqual(['01-Jun-2026','! Leave changed after closing on 2 dates']);
  expect(await lines(closeState({status:'open',closed:10}),PERIOD)).toEqual(['10 of 31 dates closed']);
 });
 it('a period that is not over says up to which date it counts, and one that has not begun says so',async()=>{
  expect(await lines(closeState({status:'closed',days:20,closed:20,closedOn:'2026-05-21',until:'2026-05-20'}),PERIOD)).toEqual(['21-May-2026','Dates up to 20-May-2026']);
  expect(await lines(closeState({days:20,until:'2026-05-20'}),PERIOD)).toEqual(['Dates up to 20-May-2026']);
  expect(await lines(closeState({days:0,until:null}),PERIOD)).toEqual(['No date is over yet']);
  expect(await lines(closeState({closing:31}),PERIOD)).toEqual(['Being closed now']);
  expect(await lines(null,PERIOD)).toEqual([]);
 });
 it('one date needs no number of dates',async()=>{
  const one=(over:Partial<AttendanceCloseState>)=>lines(closeState({days:1,until:'2026-05-04',...over}));
  expect(await one({status:'pending',waiting:1,overtimeRequests:1})).toEqual(['1 overtime request waiting']);expect(await one({status:'pending',waiting:1,missingClock:1})).toEqual(['Clock in or clock out is missing']);
  expect(await one({status:'pending',waiting:1,offline:1})).toEqual(['An offline clocking waits to be checked']);expect(await one({status:'unlocked',unlocked:1})).toEqual([]);
  expect(await one({status:'closed',closed:1,closedOn:'2026-06-01',leaveChanged:1})).toEqual(['01-Jun-2026','! Leave changed after closing']);
 });
});

describe('77cc26d7 · what the windows say',()=>{
 const english=async()=>{const messages=await messagesForLocale('en');return {t:say(messages,'en'),pay:createTranslator({locale:'en',messages:messages as never,namespace:'attendance.payResults' as never}) as unknown as AttendancePaySay};};
 it('a closed payroll names the dates, the first ten of them',async()=>{
  const {t}=await english(),days=Array.from({length:12},(_,at)=>`2026-05-${String(at+1).padStart(2,'0')}`);
  expect(closeFailureText('payroll_closed',t,['2026-05-04','2026-05-05'])).toBe('Payroll is closed for 04-May-2026, 05-May-2026. Unlock that payroll first.');
  expect(closeFailureText('payroll_closed',t,days)).toMatch(/01-May-2026, .*10-May-2026 \(\+2\)\. Unlock that payroll first\.$/);
 });
 it('what keeps an employee open: each thing once with its dates in order; what belongs to no date has none',async()=>{
  const {t}=await english();
  expect(closeOpenItemLines([{kind:'request_waiting',date:'2026-05-06',overtime:true},{kind:'missing_clock',date:'2026-05-07',side:'out'},{kind:'request_waiting',date:'2026-05-05',overtime:true},{kind:'request_waiting',date:'2026-05-05',overtime:false},
   {kind:'offline_waiting',date:'2026-05-08'},{kind:'no_figure',date:null,reason:'payHidden'}],t)).toEqual([{text:'Overtime request waiting',dates:['2026-05-05','2026-05-06']},{text:'No clock out',dates:['2026-05-07']},
   {text:'Attendance request waiting',dates:['2026-05-05']},{text:'Offline clocking waiting to be checked',dates:['2026-05-08']},{text:'You do not have payroll access for this employee',dates:[]}]);
 });
 it('the history of a date as the approved plan writes it: who closed it, who unlocked it and why, and what the next closing changed',async()=>{
  const {t,pay}=await english(),words={t,say:pay,locale:'en'},by='Fictional HR',at='2026-06-01T02:05:00Z',read=(entry:CloseHistoryEntry)=>{const {title,lines}=closeHistoryText(entry,words,leave=>leave.name);return [title,...lines];};
  const closed=(changes:CloseDifference[]|null,over:Partial<Extract<CloseHistoryEntry,{kind:'closed'}>>={}):CloseHistoryEntry=>({kind:'closed',at,by,revision:1,missingClock:null,remark:null,changes,...over});
  expect(closeHistoryText(closed(null),words,leave=>leave.name).at).toMatch(/^01-Jun-2026/);
  expect(read(closed(null))).toEqual(['Closed by Fictional HR']);expect(read(closed([]))).toEqual(['Closed by Fictional HR','Nothing changed since it was closed before.']);
  expect(read(closed(null,{missingClock:'out',remark:'The gate was open'}))).toEqual(['Closed by Fictional HR','Missing clock out accepted: The gate was open']);
  expect(read({kind:'unlocked',at,by:null,revision:1,reason:'Overtime was approved late'})).toEqual(['Unlocked by an administrator','Reason: Overtime was approved late']);
  expect(read(closed([{kind:'overtime',from:'2.00',to:'3.00'},{kind:'late_in',from:10,to:0},{kind:'absent',from:true,to:false},{kind:'payroll',from:'included',to:'excluded'}]))).toEqual(['Closed by Fictional HR','Changed: overtime from 2.00 to 3.00 hours',
   'Changed: Late In from 10 to 0 minutes','Changed: no longer absent','Changed: now excluded from Payroll']);
  expect(read({kind:'leave_changed',at,by,revision:1,action:'replacement',leave:{name:'Annual Leave',i18n:null},replacedBy:{name:'Sick Leave',i18n:null}})).toEqual(['Leave changed after closing, by Fictional HR','Annual Leave was replaced by Sick Leave.']);
  expect(read({kind:'leave_changed',at,by,revision:1,action:'approval',leave:null,replacedBy:null})[1]).toBe('Your access does not include this leave.');
 });
});

describe('77cc26d7 · where the status stands',()=>{
 it('beside the figures of the list, in the line of a date, and among the facts of the opened date',async()=>{
  const messages=await messagesForLocale('en'),list=render(messages,'en',AttendancePayTable,{rows:ROWS,showCompany:true});
  const cell=(id:string)=>words(/<td[^>]*data-pay-status[^>]*>([\s\S]*?)<\/td>/.exec(list.split('<tbody').find(part=>part.includes(`data-pay-row="${id}"`))!)![1]);
  expect([cell('e1'),cell('e2'),cell('e3')]).toEqual(['Pending Closing 1 overtime request waiting','Unlocked 2 dates 1 attendance request waiting 1 date has an offline clocking to check 1 date without a clock in or clock out 29 of 31 dates closed Leave changed after closing on 1 date','Closed 01-Jun-2026 Dates up to 15-May-2026']);
  const state=closeState({status:'closed',days:1,closed:1,closedOn:'2026-06-01'}),dates=[...attendancePayDates([FULL]),attendancePayNoDate('2026-05-20')];
  const table=render(messages,'en',AttendancePayDates,{employmentId:'e1',name:'Nurul Aina binti Contoh',dates,facts:FACTS,states:new Map([['2026-05-04',state],['2026-05-20',closeState({status:'unlocked',days:1,unlocked:1})]])});
  const last=(date:string)=>words([...table.split('<tr').find(part=>part.includes(`data-pay-date="${date}"`))!.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].at(-1)![1]);
  expect([last('2026-05-04'),last('2026-05-05'),last('2026-05-20')]).toEqual(['Closed 01-Jun-2026','-','Unlocked']);
  expect(words(render(messages,'en',AttendancePayDay,{day:dates[0],facts:FACTS.get('2026-05-04'),state}))).toContain('Attendance Status Closed 01-Jun-2026 Approved overtime');
  expect(words(render(messages,'en',AttendancePayDay,{day:attendancePayNoDate('2026-05-20'),facts:null,state:null}))).toContain('Attendance Status - Approved overtime - There is no result for Payroll on this date.');
  // The colours of the approved picture: grey, amber, blue and red.
  const tone=(status:string)=>/[\s"]bg-([a-z]+)/.exec(render(messages,'en',AttendanceCloseStatus,{state:closeState({status:status as 'open'})}))![1];
  expect(['open','pending','closed','unlocked'].map(tone)).toEqual(['secondary','amber','blue','red']);
 });
});
