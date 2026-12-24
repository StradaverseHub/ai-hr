import {describe,expect,it} from 'vitest';
import {createTranslator,type AbstractIntlMessages} from 'next-intl';
import {reportingLineBlockerKind,type ReportingLineBlocker,type ReportingLineSetEvent} from '../core/reporting-line-blocker';
import {ReportingLineAfterTerminationError} from '../core/org';
import {movementWriterRefusalCode} from '../core/movement-import';
import {movementImportIssueText} from '../lib/movement-import-issues';
import {reportingLineBlockedLink,reportingLineBlockedMessage,withReportingLineBlockedLink,REPORTING_LINE_BLOCKERS_NAMED,type BlockedReportingLine} from '../lib/reporting-line-blocked-message';
import {movementRowAnchor,splitMovementRecordMarker,splitMovementRefusalLink,withMovementRecordMarker} from '../lib/assignment-blocked-message';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi from '../messages/vi.json';
import zh from '../messages/zh.json';
import {typedCatalogues} from './helpers/message-catalogues';

/** Board 2f9404ea — the pure parts of the named reporting-line refusal: what created a line, the sentence in every
 *  locale, the link marker and the Movement import code. Fictional ids and names; the database read is proven in
 *  termination-reporting-line-blocker.test.ts. */
type Translate=(key:string,values?:Record<string,string>)=>string;
const translator=(locale:string,messages:unknown)=>createTranslator({locale,messages:messages as AbstractIntlMessages,namespace:'people.detail'} as Parameters<typeof createTranslator>[0]) as unknown as Translate;
const DMY:Record<string,string>={'2026-11-13':'13-Nov-2026','2026-11-16':'16-Nov-2026','2026-11-18':'18-Nov-2026','2026-11-20':'20-Nov-2026'};
const dmy=(d:string)=>DMY[d]??d;
const SUBORDINATE='5d1b2c3a-4e5f-4a6b-8c7d-9e0f1a2b3c4d',ROW='7a8b9c0d-1e2f-4a3b-9c4d-5e6f7a8b9c0d';
const reports=(over:Partial<BlockedReportingLine>={}):ReportingLineBlocker=>({lineId:'fixture-line-reports',role:'reports',kind:'hire',effectiveDate:'2026-11-16',otherEmploymentId:SUBORDINATE,
 otherCode:'FX0101',otherName:'SAMPLE JOINER',otherVisible:true,movementId:null,...over});
const own=(over:Partial<BlockedReportingLine>={}):ReportingLineBlocker=>({lineId:'fixture-line-own',role:'own',kind:'directSuperiorChange',effectiveDate:'2026-11-18',otherEmploymentId:null,
 otherCode:null,otherName:null,otherVisible:true,movementId:ROW,...over});
const hidden=reports({otherEmploymentId:null,otherCode:null,otherName:null,otherVisible:false,effectiveDate:'2026-11-20'});

let seq=0;
const set=(aggregateId:string,payload:unknown):ReportingLineSetEvent=>({id:`ev-${++seq}`,aggregateId,payload,sequence:seq});

describe('what created a blocking line',()=>{
 it('reads the Movement tag on the line’s own set event, never a recorded or corrected date',()=>{
  expect(reportingLineBlockerKind('2026-11-16','2026-11-16',[set('l1',{validFrom:'2026-11-16',movement:{type:'hired',groupId:'g',secondary:true}})]).kind).toBe('hire');
  // A Changed Direct Superior on the hire date is still a Changed Direct Superior, not the hire.
  expect(reportingLineBlockerKind('2026-01-15','2026-01-15',[set('l2',{validFrom:'2026-01-15',movement:{type:'reportingLineChange',groupId:'g2'}})]).kind).toBe('directSuperiorChange');
  // The employee import writes an untagged set on the hire date.
  expect(reportingLineBlockerKind('2026-11-16','2026-11-16',[set('l3',{validFrom:'2026-11-16'})]).kind).toBe('hire');
  // An untagged set on any other date, or no set event at all (a hire, period or information correction re-inserted it).
  expect(reportingLineBlockerKind('2026-11-18','2026-11-16',[set('l4',{validFrom:'2026-11-18'})]).kind).toBe('correction');
  expect(reportingLineBlockerKind('2026-11-16','2026-11-16',[]).kind).toBe('correction');
 });
});

describe('the named refusal',()=>{
 it('names one record with whose line it is, what created it and its Effective Date',()=>{
  const t=translator('en',en);
  expect(reportingLineBlockedMessage([reports()],'2026-11-13',t,dmy))
   .toBe('The termination date 13-Nov-2026 is before 16-Nov-2026, when employee FX0101 SAMPLE JOINER starts reporting to this employee (set when they were hired). Correct that record first, or use a termination date on or after 16-Nov-2026, then record the termination again.');
  expect(reportingLineBlockedMessage([own()],'2026-11-13',t,dmy))
   .toBe('The termination date 13-Nov-2026 is before 18-Nov-2026, when this employee’s own Direct Superior changes (Changed Direct Superior movement). Correct that record first, or use a termination date on or after 18-Nov-2026, then record the termination again.');
 });
 it('lists several records earliest first, as given, and counts the rest',()=>{
  const t=translator('en',en);
  const text=reportingLineBlockedMessage([reports(),own(),hidden],'2026-11-13',t,dmy);
  expect(text).toBe('The termination date 13-Nov-2026 is before 3 reporting lines that start later: 16-Nov-2026, when employee FX0101 SAMPLE JOINER starts reporting to this employee (set when they were hired); 18-Nov-2026, when this employee’s own Direct Superior changes (Changed Direct Superior movement); 20-Nov-2026, when an employee in a company you do not manage starts reporting to this employee. Correct those records first, or check the termination date, then record the termination again.');
  const many=Array.from({length:REPORTING_LINE_BLOCKERS_NAMED+2},(_,i)=>reports({otherCode:`FX01${i}`}));
  expect(reportingLineBlockedMessage(many,'2026-11-13',t,dmy,40)).toContain(' and 35 more.');
  expect(reportingLineBlockedMessage([],'2026-11-13',t,dmy)).toBe('');
 });
 it('never names an employee the actor may not view',()=>{
  for(const [locale,messages] of Object.entries(typedCatalogues({en,ms,ta,th,vi,zh}))){
   const text=reportingLineBlockedMessage([hidden],'2026-11-13',translator(locale,messages),dmy);
   expect(text,locale).toContain('20-Nov-2026');
   expect(text,locale).toContain('13-Nov-2026');
   expect(text,locale).not.toContain('FX0101');
   expect(text,locale).not.toContain('SAMPLE JOINER');
   expect(text,locale).toContain(messages.people.detail.reportingLineBlocked.reportsHidden);
  }
 });
 it('says every kind in every locale, with both dates and the employee',()=>{
  for(const [locale,messages] of Object.entries(typedCatalogues({en,ms,ta,th,vi,zh}))){
   const t=translator(locale,messages),m=messages.people.detail.reportingLineBlocked;
   for(const kind of ['hire','directSuperiorChange','correction'] as const){
    const r=reportingLineBlockedMessage([reports({kind})],'2026-11-13',t,dmy),o=reportingLineBlockedMessage([own({kind})],'2026-11-13',t,dmy);
    for(const [text,start] of [[r,'16-Nov-2026'],[o,'18-Nov-2026']]){expect(text,`${locale} ${kind}`).toContain('13-Nov-2026');expect(text,`${locale} ${kind}`).toContain(start);expect(text,`${locale} ${kind}`).not.toMatch(/[{}]/);}
    expect(r,`${locale} ${kind}`).toContain('FX0101 SAMPLE JOINER');
    expect(o,`${locale} ${kind}`).toContain(m.source[kind]);
   }
   expect(m.openRecord.length,locale).toBeGreaterThan(0);
  }
 });
});

describe('the link to the first record',()=>{
 it('opens the own Changed Direct Superior row, the Direct Superior card, or the other employee’s Employment History',()=>{
  expect(reportingLineBlockedLink([own()])).toEqual({kind:'row',id:ROW});
  expect(reportingLineBlockedLink([own({kind:'correction',movementId:null})])).toEqual({kind:'superior'});
  expect(reportingLineBlockedLink([reports(),own()])).toEqual({kind:'employee',id:SUBORDINATE});
  expect(reportingLineBlockedLink([hidden])).toBeNull();
  expect(reportingLineBlockedLink([])).toBeNull();
 });
 it('carries the link through the marker and back, never as text, and leaves the assignment marker as it was',()=>{
  expect(splitMovementRefusalLink(withReportingLineBlockedLink('Named.',[reports()]))).toEqual({text:'Named.',link:{kind:'employee',id:SUBORDINATE}});
  expect(splitMovementRefusalLink(withReportingLineBlockedLink('Named.',[own()]))).toEqual({text:'Named.',link:{kind:'row',id:ROW}});
  expect(splitMovementRefusalLink(withReportingLineBlockedLink('Named.',[own({kind:'correction',movementId:null})]))).toEqual({text:'Named.',link:{kind:'superior'}});
  expect(withReportingLineBlockedLink('Hidden.',[hidden])).toBe('Hidden.');
  // Assignment record markers (board eb01800b) read exactly as before; a reporting-line marker is not one.
  expect(splitMovementRecordMarker(withMovementRecordMarker('Named.',ROW))).toEqual({text:'Named.',versionId:ROW});
  const employeeMarked=withReportingLineBlockedLink('Named.',[reports()]);
  expect(splitMovementRecordMarker(employeeMarked)).toEqual({text:employeeMarked,versionId:null});
  expect(splitMovementRefusalLink('Plain [[direct-superior:'+ROW+']]')).toEqual({text:'Plain [[direct-superior:'+ROW+']]',link:null});
  expect(splitMovementRefusalLink('Plain [[employee-history]]')).toEqual({text:'Plain [[employee-history]]',link:null});
  expect(movementRowAnchor(ROW)).toBe('movement-row-'+ROW);
 });
});

describe('the error and the Movement import',()=>{
 it('keeps the English sentence for logs and imports and names the first record in it',()=>{
  const error=new ReportingLineAfterTerminationError('2026-11-16','2026-11-13',[reports(),own()],2);
  expect(error.name).toBe('ReportingLineAfterTerminationError');
  expect(error.message.startsWith('The date 13-Nov-2026 is before a reporting line for this employee, which starts on 16-Nov-2026. Verify the termination date.')).toBe(true);
  expect(error.message).toContain('The later reporting line is employee FX0101 SAMPLE JOINER starting to report to this employee (set when they were hired), effective 16-Nov-2026. 1 more reporting line also starts after this date.');
  const withheld=new ReportingLineAfterTerminationError('2026-11-20','2026-11-13',[hidden]);
  expect(withheld.message).toContain('an employee in a company you do not manage starting to report to this employee');
  expect(withheld.message).not.toContain('FX0101');
  // An error raised without blockers still reads as before.
  expect(new ReportingLineAfterTerminationError('2026-11-16','2026-11-13').message).toBe('The date 13-Nov-2026 is before a reporting line for this employee, which starts on 16-Nov-2026. Verify the termination date. If it is correct, review and correct the later reporting line before recording the termination.');
 });
 it('gives a termination row in the Movement upload its own code and sentence with the earliest date',()=>{
  const code=movementWriterRefusalCode(new ReportingLineAfterTerminationError('2026-11-16','2026-11-13',[reports()]));
  expect(code).toBe('termination_before_reporting_line:2026-11-16');
  const resolve=(key:string,fallback:string)=>{const v=key.split('.').reduce<unknown>((o,k)=>o&&typeof o==='object'?(o as Record<string,unknown>)[k]:undefined,en);return typeof v==='string'?v:fallback;};
  const text=movementImportIssueText(code!,resolve);
  expect(text).toBe(en.people.import.movement.issues.termination_before_reporting_line.split('%date%').join('16-Nov-2026'));
  expect(text).toContain('16-Nov-2026');
  for(const messages of [ms,ta,th,vi,zh])expect(messages.people.import.movement.issues.termination_before_reporting_line).toContain('%date%');
 });
});
