/** Board 77cc26d7 — what Attendance Payroll Results says, in six languages, from results written out by hand: every text exists and takes
 * its values, totals are added as Payroll adds them, and a figure that cannot be given is a reason, never an empty cell or a zero. */
import {readFileSync} from 'node:fs';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createTranslator,NextIntlClientProvider} from 'next-intl';
import {describe,expect,it,vi} from 'vitest';

// Step 2: the unlock form stands in the panel of a date; its action needs a server and is not called here.
vi.mock('../app/attendance/payroll-results/close-actions',()=>({unlockAttendanceAction:vi.fn()}));

import {AttendancePayDates} from '../app/attendance/payroll-results/[employmentId]/dates-table';
import {AttendancePayTable} from '../app/attendance/payroll-results/list-table';
import {attendancePayFilterOf} from '../app/attendance/payroll-results/filters';
import {AttendancePayLines} from '../components/attendance-pay-lines';
import {OvertimeNotSent} from '../components/overtime-not-sent';
import {locales} from '../i18n/config';
import {messagesForLocale} from '../i18n/catalogs';
import {attendancePayDates,attendancePayTotals} from '../lib/attendance-pay-results';
import {ATTENDANCE_PAY_TEXT_KEYS,payMinutesAsHours,payPostingText,paySourceText,type AttendancePaySay} from '../lib/attendance-pay-text';
import {COMPANY_A,FACTS,FULL,HIDDEN,REFUSED,ROWS,UNDEDUCTED,result} from './helpers/attendance-pay-data';

const SOURCES=['app/attendance/payroll-results/page.tsx','app/attendance/payroll-results/list-table.tsx','app/attendance/payroll-results/[employmentId]/page.tsx','app/attendance/payroll-results/[employmentId]/dates-table.tsx',
 'components/attendance-pay-figures.tsx','components/attendance-pay-lines.tsx','core/attendance-pay-export.ts','lib/attendance-pay-text.ts'].map(path=>readFileSync(new URL('../'+path,import.meta.url),'utf8'));
/** The keys written out in the sources: say('x') and t('x'). */
const WRITTEN=[...new Set(SOURCES.flatMap(source=>[...source.matchAll(/\b(?:say|t)\('([a-zA-Z_.]+)'/g)].map(found=>found[1])))];
const VALUES={name:'Aina',date:'04-May-2026',month:'May 2026',from:'01-May-2026',to:'31-May-2026',period:'01-May-2026 to 31-May-2026',hours:'2.00',count:2,in:'09:10',out:'17:45',start:'09:00',end:'18:00',shift:'N1',dayType:'Working day'};
/** The words a text has of its own, without the values put into it: a text of values only reads the same in every language. */
const ownWords=(text:string)=>Object.values(VALUES).map(String).sort((a,b)=>b.length-a.length).reduce((rest,value)=>rest.replaceAll(value,' '),text).match(/[A-Za-z]{2,}/g)??[];
const render=(messages:unknown,locale:string,element:unknown,props:Record<string,unknown>)=>renderToStaticMarkup(createElement(NextIntlClientProvider,{locale,messages,timeZone:'Asia/Kuala_Lumpur',onError:(error:Error)=>{throw error;}} as never,createElement(element as never,props as never)));
const words=(html:string)=>html.replace(/<[^>]+>/g,' ').replace(/&#x27;/g,"'").replace(/\s+/g,' ').trim();

describe('77cc26d7 · every text in six languages',()=>{
 it.each(locales)('%s: each key that the code names exists and takes its values, in its own words',async locale=>{
  expect(WRITTEN.length).toBeGreaterThan(40);
  const messages=await messagesForLocale(locale),english=await messagesForLocale('en');
  const say=(from:unknown,language:string)=>createTranslator({locale:language,messages:from as never,namespace:'attendance.payResults' as never,onError:(error:Error)=>{throw error;}}) as unknown as AttendancePaySay;
  const t=say(messages,locale),en=say(english,'en');
  for(const key of [...new Set([...WRITTEN,...ATTENDANCE_PAY_TEXT_KEYS])]){const text=t(key,VALUES);expect(text.trim(),key).not.toBe('');expect(text,key).not.toMatch(/\[\[|\{/);if(locale!=='en'&&ownWords(en(key,VALUES)).length>3)expect(text,key).not.toBe(en(key,VALUES));}
  // The screens themselves, with every state, and both warnings.
  for(const html of [render(messages,locale,AttendancePayTable,{rows:ROWS,showCompany:true}),...[FULL,REFUSED,HIDDEN,UNDEDUCTED].flatMap(result=>attendancePayDates([result]).map(day=>render(messages,locale,AttendancePayLines,{day}))),
   render(messages,locale,OvertimeNotSent,{rows:null}),render(messages,locale,OvertimeNotSent,{rows:[{companyId:COMPANY_A,company:'Contoh Retail',employees:2,days:3,href:'/x'}],closing:true})])expect(words(html)).not.toMatch(/payResults\.|\[\[/);
 });
});

describe('77cc26d7 · totals, dates and reasons',()=>{
 it('adds the days as Payroll does: premium rounded once, late and early apart with one deduction, approved and waiting overtime apart',()=>{
  // 9.895833 twice is 19.791666, so 19.79, although each day reads 9.90. 2 h and 30 min approved; 1 h 30 waiting.
  expect(attendancePayTotals(FULL)).toEqual({overtime:{numerator:'150',denominator:'1'},overtimeDays:2,overtimeAtPayroll:false,overtimeNotPaid:false,waiting:{numerator:'90',denominator:'1'},waitingDays:1,unsentDays:1,allowances:{state:'shown',amount:'112.50'},
   lateIn:10,earlyOut:15,deducted:25,absentDays:1,absentDeduction:'pay_item',absentDeducted:1,other:[{category:'shift_premium',code:'SHIFT_DIFFERENTIAL',name:'Shift differential',effect:'earning',amount:{state:'shown',amount:'19.79'}}]});
  expect(attendancePayDates([FULL]).map(day=>[day.date,day.lines.map(line=>line.key),day.within.map(line=>line.key)])).toEqual([['2026-05-04',['ot1','late','al1','pr'],['al2']],['2026-05-05',['ot2','pr2'],['al2']],['2026-05-06',['abs'],[]],['2026-05-07',[],[]]]);
  expect(attendancePayDates([FULL],{from:'2026-05-05',to:'2026-05-05'}).map(day=>day.date)).toEqual(['2026-05-05']);
  expect([payMinutesAsHours('150'),payMinutesAsHours('100/3'),payMinutesAsHours('475')]).toEqual(['2.50','0.56','7.92']);
 });

 it('the list says what was recorded and why the rest cannot be given, and shows hidden amounts as hidden',async()=>{
  const messages=await messagesForLocale('en'),html=render(messages,'en',AttendancePayTable,{rows:ROWS,showCompany:true}),row=(id:string)=>words('<tbody'+html.split('<tbody').find(part=>part.includes(`data-pay-row="${id}"`)));
  expect(row('e1')).toContain('2.50 hours 1 date not sent to Payroll 1.50 hours waiting for approval RM 112.50 Late In: 10 minutes Early Out: 15 minutes 25 minutes deducted 1 day 1 day deducted RM 19.79 Shift premium');
  expect(row('e2')).toContain('1 date cannot be worked out Not calculated yet Late In: 45 minutes 1 date cannot be worked out');
  expect(row('e2')).toContain('The approved leave on 11-May-2026 does not say how much of the day it covers');expect(row('e2')).toContain('The dates from 16-May-2026 belong to the next payroll month');
  // No invented figure beside a reason.
  expect(row('e2')).not.toMatch(/0\.00 hours|0 minutes|RM 0\.00|Not deducted/);
  expect(row('e3')).toContain('2.50 hours Priced by Payroll Amount hidden');expect(row('e3')).not.toMatch(/RM \d/);
  // The same overtime where Payroll pays by Pay Item: not "Priced by Payroll", because nothing prices it.
  const unpaid={...HIDDEN,lines:HIDDEN.lines.map(line=>({...line,payItemState:'none' as const,amount:{state:'not_paid' as const}})),notes:[{kind:'olderOvertimeNoItem' as const}]};
  const said=words(render(messages,'en',AttendancePayTable,{rows:[{...ROWS.find(one=>one.employmentId==='e3')!,results:[{...ROWS.find(one=>one.employmentId==='e3')!.results[0],result:unpaid}]}],showCompany:true}));
  expect(said).toContain('2.50 hours Not paid by Payroll');expect(said).not.toContain('Priced by Payroll');expect(said).toContain('This overtime has no Overtime Pattern, so it has no Pay Item and Payroll does not pay it.');
  // Different cut-off periods are both shown, on the row that has them.
  expect(row('e3')).toContain('Overtime: 16-Apr-2026 to 15-May-2026 Attendance: 21-Apr-2026 to 20-May-2026');
  // Nothing of the later steps.
  expect(words(html)).not.toMatch(/Retrieve/);
 });

 it('one date: each line with its Pay Item, quantity, unit and where it comes from',async()=>{
  const messages=await messagesForLocale('en'),[day]=attendancePayDates([FULL]),text=words(render(messages,'en',AttendancePayLines,{day,clock:{in:'22:10',out:'05:45',start:'22:00',end:'06:00'}}));
  expect(text).toContain('Overtime Normal Overtime OT1.5 Quantity 2.00 Priced by Payroll Hours Overtime approved on 03-May-2026 Overtime Pattern: Weekday overtime In the payroll of May 2026, not closed yet');
  expect(text).toContain('Late In and Early Out Late In and Early Out Deduction LATE Quantity 25 Minutes 10 minutes late: clocked in at 22:10, the shift starts at 22:00 15 minutes early: clocked out at 05:45, the shift ends at 06:00 Payroll reads it when it is processed');
  expect(text).toContain('Attendance Allowance ATTEND Amount RM 100.00 - Attendance Allowance, 2 days 01-May-2026 to 31-May-2026 Not sent to Payroll');
  const say=createTranslator({locale:'en',messages:messages as never,namespace:'attendance.payResults' as never}) as unknown as AttendancePaySay;
  // A reader without payroll rights: sent, without the month of the run, or that only the payroll can tell.
  expect(([{state:'sent',payMonth:'2026-05',final:true},{state:'not_sent'},{state:'sent_unseen'},{state:'no_access'}] as const).map(posting=>payPostingText(posting,{t:say,locale:'en'}))).toEqual(['In the closed payroll of May 2026','Not sent to Payroll','Sent to Payroll','No payroll access']);
  // Without clock times the minutes stand alone; an older overtime line has no pattern to name.
  expect(paySourceText(FULL.lines[1],{t:say})).toEqual(['Late In: 10 minutes','Early Out: 15 minutes']);expect(paySourceText(HIDDEN.lines[0],{t:say})).toEqual(['Overtime recorded in attendance']);
 });
});

describe('77cc26d7 · a date says the same in the list and when it is opened',()=>{
 const LATE={date:'2026-05-11',lateIn:20,earlyOut:0,absent:false},ABSENT={date:'2026-05-12',lateIn:0,earlyOut:0,absent:true},EARLY={date:'2026-05-14',lateIn:0,earlyOut:25,absent:false};
 const panels=async(one:typeof FULL)=>{const messages=await messagesForLocale('en');return new Map(attendancePayDates([one]).map(day=>[day.date,render(messages,'en',AttendancePayLines,{day})]));};
 it('whatever a cell of the list says about a date has its line, its words or its reason in the panel of that date',async()=>{
  const messages=await messagesForLocale('en'),CELLS=['overtime','allowances','lateEarly','absent','other'] as const;
  const LINES={overtime:/data-pay-line="overtime"|data-pay-overtime-state|data-pay-refusal/,allowances:/data-pay-line="allowance"/,lateEarly:/data-pay-line="late_early"/,absent:/data-pay-line="absent"/,other:/data-pay-line="(shift_premium|allowance|formula)"/};
  const hourly=result({recordedDays:[LATE,ABSENT,EARLY],notes:[{kind:'hourly'}]}),closedOut=result({recordedDays:[LATE,ABSENT,EARLY],amountsVisible:false,refusals:[{reason:'payHidden',date:null}]});
  let looked=0;
  for(const one of [FULL,REFUSED,HIDDEN,UNDEDUCTED,hourly,closedOut]){
   const list=render(messages,'en',AttendancePayDates,{employmentId:'e1',name:'Nurul Aina binti Contoh',dates:attendancePayDates([one]),facts:FACTS,states:new Map()}),panel=await panels(one);
   for(const [date,opened] of panel){
    const cells=[...list.split('<tr').find(part=>part.includes(`data-pay-date="${date}"`))!.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].slice(3).map(cell=>words(cell[1]));expect(cells).toHaveLength(CELLS.length+1);
    expect(words(opened),date).not.toContain('There is no result for Payroll on this date.');
    for(const [at,only] of CELLS.entries())if(cells[at]!=='-'){looked++;expect(LINES[only].test(opened)||words(opened).includes(cells[at]),`${one.employmentId} ${date} ${only}: "${cells[at]}" against "${words(opened)}"`).toBe(true);}
   }
  }
  expect(looked).toBeGreaterThan(20);
 });

 it('an absence, late minutes and early minutes that are not deducted stand in the panel in the words of the list, with the reason where there is one',async()=>{
  const shown=await panels(UNDEDUCTED);
  expect(words(shown.get('2026-05-11')!)).toBe('Late In and Early Out Late In: 20 minutes Not deducted');
  expect(words(shown.get('2026-05-12')!)).toBe('Absent 1 day Not deducted');
  expect(words(shown.get('2026-05-13')!)).toBe('Absent 1 day Not deducted 13-May-2026 was already deducted in the payroll of April 2026.');
  expect(words(shown.get('2026-05-14')!)).toBe('Late In and Early Out Early Out: 25 minutes Not deducted');
  // Both share one cell of the list, and one place in the panel.
  expect(words(shown.get('2026-05-15')!)).toBe('Late In and Early Out Late In: 10 minutes Early Out: 30 minutes Not deducted');
  // The remark of the month stands beside each date it explains. Who is paid by the day loses the day, and not the minutes.
  const hourly='Paid by the hour: the hours worked are basic pay, so late, early and absent time is not deducted here.',daily='Paid by the day: an absent day is not paid, so it is not deducted again.';
  const paid=async(kind:'hourly'|'daily')=>[...(await panels(result({recordedDays:[LATE,ABSENT,EARLY],notes:[{kind}]}))).values()].map(words);
  expect(await paid('hourly')).toEqual([`Late In and Early Out Late In: 20 minutes Not deducted ${hourly}`,`Absent 1 day Not deducted ${hourly}`,`Late In and Early Out Early Out: 25 minutes Not deducted ${hourly}`]);
  expect(await paid('daily')).toEqual(['Late In and Early Out Late In: 20 minutes Not deducted',`Absent 1 day Not deducted ${daily}`,'Late In and Early Out Early Out: 25 minutes Not deducted']);
 });

 it('where it cannot be known whether it is deducted, the panel gives the reason and never says "Not deducted"',async()=>{
  const unclear=words((await panels(REFUSED)).get('2026-05-11')!);
  expect(unclear).toContain('The approved leave on 11-May-2026 does not say how much of the day it covers');expect(unclear).toContain('Late In: 45 minutes 1 date cannot be worked out');expect(unclear).not.toContain('Not deducted');
  // The reason of the whole month, also on the two attendance screens, which have no remarks of the month beside them.
  const blocked=[...(await panels(result({recordedDays:[LATE,ABSENT,EARLY],refusals:[{reason:'payHidden',date:null}]}))).values()].map(words);
  expect(blocked).toHaveLength(3);for(const text of blocked){expect(text).toContain('You do not have payroll access for this employee, so the deductions cannot be worked out.');expect(text).toContain('Cannot be worked out');expect(text).not.toContain('Not deducted');}
  // A day with its deduction line says it once, in the table.
  expect((await panels(FULL)).get('2026-05-06')).not.toContain('data-pay-undeducted');
 });
});

describe('77cc26d7 · the address of the page',()=>{
 const other='33333333-3333-4333-8333-333333333333';
 it('never widens: an unknown company, month, department or date is left out, and the dates only narrow',()=>{
  expect(attendancePayFilterOf({month:'2026-05',company:COMPANY_A,q:'  aina ',from:'2026-05-04',to:'2026-05-08',show:'unsent'},[COMPANY_A,other])).toMatchObject({inverted:false,companyId:COMPANY_A,
   filter:{companyIds:[COMPANY_A],payMonth:'2026-05',q:'aina',from:'2026-05-04',to:'2026-05-08',unsentOnly:true},params:{month:'2026-05',company:COMPANY_A,q:'aina',from:'2026-05-04',to:'2026-05-08',show:'unsent'}});
  const wrong=attendancePayFilterOf({month:'2026-13',company:COMPANY_A,department:"' or 1=1",from:'2026-02-30',show:'everything',status:'closing'},[other]);
  expect(wrong.filter.companyIds).toEqual([other]);expect(wrong.companyId).toBeUndefined();expect(wrong.params).toEqual({});expect(Object.keys(wrong.filter).sort()).toEqual(['companyIds','payMonth']);
  expect(attendancePayFilterOf({month:'2026-05',status:'pending'},[other])).toMatchObject({filter:{status:'pending'},params:{status:'pending'}});
  const inverted=attendancePayFilterOf({month:'2026-05',from:'2026-05-08',to:'2026-05-04'},[other]);expect(inverted.inverted).toBe(true);expect(inverted.filter).not.toHaveProperty('from');
 });
});
