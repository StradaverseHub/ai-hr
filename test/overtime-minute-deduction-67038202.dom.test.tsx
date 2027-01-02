/** Board 67038202 — the Overtime Minute Deduction where people read it after the editor: the payable minutes with their reason, the three
 * figures of a decided request, the approver's card, Payroll's pending overtime, the check before a switch-over, and the Attendance
 * Breakdown with its file. A day without the deduction reads exactly as it did. Step 3 of the editor is in
 * overtime-pattern-workspace.dom.test.tsx; the pages themselves are in overtime-minute-deduction-67038202-rendered.test.ts. */
import React from 'react';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,render,screen} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import en from '../messages/en.json';

vi.mock('next-intl/server',async()=>{
 const {createTranslator}=await import('next-intl'),messages=(await import('../messages/en.json')).default;
 return{getTranslations:async(namespace?:string)=>createTranslator({locale:'en',messages:messages as never,namespace:namespace as never}),getLocale:async()=>'en'};
});
vi.mock('next/navigation',()=>({useRouter:()=>({push:()=>undefined,refresh:()=>undefined,replace:()=>undefined}),usePathname:()=>'/approvals',useSearchParams:()=>new URLSearchParams()}));
vi.mock('../app/approvals/actions',()=>({bulkDecideAction:vi.fn(),selectPendingClaimsAction:vi.fn()}));
vi.mock('../components/shell-approval-facts',()=>({useShellApprovalFacts:()=>undefined}));
vi.mock('../components/ui/toast-trigger',()=>({useActionFeedbackToast:()=>()=>false}));
vi.mock('../components/bulk-job-watch',()=>({BulkJobWatch:()=>null}));
vi.mock('../app/admin/attendance/schedule/overtime-switch-actions',()=>({startOvertimeRulesCheckAction:vi.fn(),acceptOvertimeRulesDifferencesAction:vi.fn(),acceptOvertimeRulesGroupsAction:vi.fn(),switchOvertimeRulesAction:vi.fn()}));

import {OvertimeRulesSwitch} from '../app/admin/attendance/schedule/overtime-rules-switch';
import {BulkSelectionProvider} from '../app/approvals/bulk-selection';
import {OvertimeApplicationCard} from '../app/approvals/overtime-application-card';
import {PendingOvertimeCashDetails} from '../app/payroll/[batchId]/pending-overtime';
import {FormulaOvertimeDuration,OvertimeDeductionResult} from '../components/formula-overtime-record';
import type {AttendanceRangeRow} from '../core/attendance';
import {assembleAttendanceBreakdown,type BreakdownFacts} from '../core/attendance-breakdown-read';
import {breakdownDailyCells,breakdownDailyHeaders} from '../core/attendance-breakdown-sheet';
import type {OvertimeDeductionFigures} from '../lib/overtime-minute-deduction';
import type {FormulaOvertimeRecord} from '../lib/overtime-records';
import type {OvertimeRulesSwitchView} from '../packs/attendance/service';
import type {PendingOvertimeCashEvidence} from '../packs/payroll/service';

const figures=(over:Partial<OvertimeDeductionFigures>={}):OvertimeDeductionFigures=>({condition:'upTo',configured:30,upTo:180,actual:180,eligible:180,breakAlreadyOut:0,deducted:30,result:150,...over});
const record=(minutes:string,minuteDeduction?:OvertimeDeductionFigures):FormulaOvertimeRecord=>({status:'ready',cashStatus:'ready',reason:null,payableExact:{unit:'minutes',numerator:minutes,denominator:'1'},sourceId:'source',calculationId:'calculation',
 versionId:'version',...(minuteDeduction&&{minuteDeduction})});
const show=(node:React.ReactNode)=>render(<NextIntlClientProvider locale="en" messages={en} timeZone="Asia/Kuala_Lumpur">{node}</NextIntlClientProvider>).container;
afterEach(cleanup);

describe('the payable minutes of a day',()=>{
 it('show hours and minutes with the reason in place of the general label',()=>{
  const at=show(<FormulaOvertimeDuration record={record('150',figures())} showReference={false}/>);
  expect(at).toHaveTextContent('2h 30m3h 00m less 30 minutes for a break');expect(at).not.toHaveTextContent(en.attendance.overtimeRecords.formula);
  cleanup();
  expect(show(<FormulaOvertimeDuration record={record('180',figures({eligible:181,deducted:0,result:181}))} showReference={false}/>)).toHaveTextContent('3h 00mNo break deducted: more than 180 minutes');
  cleanup();
  expect(show(<FormulaOvertimeDuration record={record('150',figures({eligible:160,breakAlreadyOut:20,deducted:10}))} showReference={false}/>)).toHaveTextContent('2h 30m2h 40m less 10 minutes for a break (20 were already taken off)');
  cleanup();
  // 180 minutes worked and 120 approved: the sentence starts from the 120 the break was taken from.
  expect(show(<FormulaOvertimeDuration record={record('90',figures({eligible:120,result:90}))} showReference={false}/>)).toHaveTextContent('1h 30m2h 00m less 30 minutes for a break');
 });
 it('stay as they were on a day without the deduction',()=>{
  const at=show(<FormulaOvertimeDuration record={record('150')} showReference={false}/>);
  expect(at).toHaveTextContent(en.attendance.overtimeRecords.minutes.replace('{value}','150')+en.attendance.overtimeRecords.formula);
 });
});

describe('a decided overtime request',()=>{
 it('has the three figures of its day, and nothing when there was no deduction',()=>{
  const at=show(<OvertimeDeductionResult record={record('150',figures())}/>);
  expect([...at.querySelectorAll('dt')].map((dt,i)=>[dt.textContent,at.querySelectorAll('dd')[i].textContent])).toEqual([['Actual overtime','3h 00m'],['Overtime Minute Deduction','30 minutes'],['Payable overtime','2h 30m3h 00m less 30 minutes for a break']]);
  cleanup();
  // 180 minutes worked, 120 approved: 120 less 30 is 90. The time worked stays 180, and the sentence starts from the 120.
  const less=show(<OvertimeDeductionResult record={record('90',figures({actual:180,eligible:120,result:90}))}/>);
  expect([...less.querySelectorAll('dd')].map(dd=>dd.textContent)).toEqual(['3h 00m','30 minutes','1h 30m2h 00m less 30 minutes for a break']);
  cleanup();
  const over=show(<OvertimeDeductionResult record={record('181',figures({actual:181,eligible:181,deducted:0,result:181}))}/>);
  expect([...over.querySelectorAll('dd')].map(dd=>dd.textContent),'the reason once').toEqual(['3h 01m','No break deducted: more than 180 minutes','3h 01m']);
  cleanup();
  expect(show(<OvertimeDeductionResult record={record('180')}/>)).toBeEmptyDOMElement();
 });
});

describe('the approver\'s card for several dates',()=>{
 type Row=Parameters<typeof OvertimeApplicationCard>[0]['rows'][number];
 const row=(id:string,attendanceDate:string,over:Record<string,unknown>={})=>({id,attendanceDate,overtimeApplicationId:'application-1',personId:'person-1',employmentId:'employment-1',employee:'Fictional Applicant',employeeCode:'FX-001',
  reason:'Fictional month end',status:'pending',requestedOtMinutes:120,plannedStartTime:'18:00:00',plannedEndTime:'20:00:00',systemOtMinutes:null,hasAttachment:false,canDecide:true,workflow:null,createdAt:new Date('2027-01-05T03:00:00Z'),...over}) as unknown as Row;
 const draw=async(rows:Row[])=>{const card=await OvertimeApplicationCard({rows,dayTypes:new Map(),decidable:()=>true,own:false});
  return show(<BulkSelectionProvider rows={rows.map(r=>({id:r.id,type:'attendance' as const,category:'overtime' as const}))}>{card}</BulkSelectionProvider>);};
 it('says the rule on the dates that have one, and that the result comes after approval',async()=>{
  const at=await draw([row('a','2027-01-11',{minuteDeduction:{condition:'upTo',minutes:30,upToMinutes:180,breakConfirmed:true}}),row('b','2027-01-12')]);
  expect(screen.getByRole('columnheader',{name:'Overtime Minute Deduction'})).toBeInTheDocument();
  expect(at.querySelector('[data-application-date="2027-01-11"] [data-application-deduction]')).toHaveTextContent('30 minutes, up to 180 minutes a dayThe result is worked out after approval.');
  expect(at.querySelectorAll('[data-application-deduction]')).toHaveLength(1);
  // Every line has as many cells as the heading.
  expect([...at.querySelectorAll('tbody tr')].map(tr=>tr.querySelectorAll('td, th').length)).toEqual([...at.querySelectorAll('tbody tr')].map(()=>at.querySelectorAll('thead th, thead td').length));
 });
 it('has no such column when no date has the rule',async()=>{
  await draw([row('a','2027-01-11'),row('b','2027-01-12')]);
  expect(screen.queryByRole('columnheader',{name:'Overtime Minute Deduction'})).toBeNull();
 });
});

describe('Payroll and the check before a switch-over',()=>{
 it('the pending overtime of a run names the break taken off its day',()=>{
  const evidence:PendingOvertimeCashEvidence={sourceId:'source',calculationId:'calculation',sourceRevision:1,settlementId:'settlement',lineId:'line',earningItemId:'item',date:'2026-10-15',currency:'MYR',minorScale:2,amountMinorUnits:'10000'};
  const at=show(<PendingOvertimeCashDetails evidence={{...evidence,minuteDeduction:{figures:figures(),payableMinutes:150}}}/>);
  expect(at.querySelector('[data-overtime-deduction]')).toHaveTextContent('Overtime Minute Deduction: 3h 00m less 30 minutes for a break');
  cleanup();
  expect(show(<PendingOvertimeCashDetails evidence={evidence}/>).querySelector('[data-overtime-deduction]')).toBeNull();
 });
 it('a day that differs says how many minutes were taken off for a break; another reason does not',()=>{
  const rules={beforeShift:false,afterShift:true,splitAtMidnight:false,offsetLateness:false,showLatenessExceptionAfterOffset:false,rounding:{mode:'none' as const,step:null}};
  const view:OvertimeRulesSwitchView={company:{id:'00000000-0000-4000-8000-000000000001',name:'Fictional Alpha Sdn Bhd',currency:'MYR'},minorScale:2,minimumDate:'2029-12-12',suggestedDate:'2030-01-01',switchedFrom:null,groups:1,job:null,
   report:{id:'00000000-0000-4000-8000-000000000002',effectiveFrom:'2030-02-01',months:['2029-10'],createdAt:'2029-12-10T04:00:00.000Z',current:true,listed:1,employees:1,differing:1,open:1,days:12,notCompared:{},
    rows:[{employmentId:'employee-1',name:'Fictional Aina',code:'F001',paidMinutes:240,proposedMinutes:195,differs:true,daysUnavailable:0,amount:'different',paidMinorUnits:7200,proposedMinorUnits:5850,accepted:null,daysCompared:12,notCompared:{},quantities:[],
     days:[{date:'2029-10-02',paidMinutes:120,proposedMinutes:90,amount:'different',minutesDeducted:30},{date:'2029-10-03',paidMinutes:120,proposedMinutes:105,amount:'different'}]}],
    groups:[{ruleId:'g1',name:'Office Hours',revisionId:'r1',rules,patterns:[{patternId:'p1',versionId:'v1',name:'Fictional OT',dayClasses:['normal'],state:'different',copy:false}],state:'ready',accepted:null}]}};
  const at=show(<OvertimeRulesSwitch view={view} closeHref="/admin/attendance/schedule/g1"/>);
  // The lines of the days start with their date; the group's own line does not.
  const days=[...at.querySelectorAll('details li')].map(li=>li.textContent).filter(text=>/^\d{2}-/.test(text??''));
  expect(days).toEqual(['02-Oct-2029: 120 minutes paid, 90 with the pattern’s rules. 30 minutes are taken off for a break.','03-Oct-2029: 120 minutes paid, 105 with the pattern’s rules.']);
 });
});

describe('the Attendance Breakdown of a switched-over day',()=>{
 const EMPLOYEE='00000000-0000-4000-8000-000000000001',COMPANY='00000000-0000-4000-8000-0000000000c1',DATE='2026-03-02';
 const t=(key:string)=>key,headers=breakdownDailyHeaders(t);
 const day=(over:{visible?:boolean;deduction?:OvertimeDeductionFigures;evidence?:Partial<BreakdownFacts['evidence'][number]>})=>{
  const row={date:DATE,attendanceId:'a1',checkInAt:'09:00:00',checkOutAt:'21:00:00',status:'present',dayType:'normal',workedMinutes:720,otMinutes:null,employeeCode:'FIC001',name:'Fictional Worker',shiftCode:'DAY',scheduledMinutes:540,shiftStart:'09:00',shiftEnd:'18:00',
   calcTrace:null,context:null,formulaOvertime:record('150',over.deduction)} as unknown as AttendanceRangeRow;
  const pattern={employmentId:EMPLOYEE,date:DATE,companyId:COMPANY,sourceId:'s1',transferable:true,calculationId:'k1',outcome:'ready',durationOutcome:'ready',approvalStatus:'approved',payableNumerator:'150',payableDenominator:'1',currency:'MYR',minorScale:2,
   patternName:null,patternVersion:null,settlementMode:null,batchPeriod:null,batchStatus:null} as unknown as BreakdownFacts['patterns'][number];
  const facts:BreakdownFacts={companyOf:new Map([[EMPLOYEE,COMPANY]]),amountVisible:new Map([[COMPANY,over.visible??true]]),patterns:[pattern],
   evidence:over.visible===false?[]:[{calculationId:'k1',raw:null,eligible:null,approved:null,policy:{eligible:180,approved:180,patternName:'Fictional pattern',patternVersion:2},...over.evidence}],
   lines:[],allowances:[],formulas:[],deducting:new Set(),payslips:[]};
  return assembleAttendanceBreakdown(new Map([[EMPLOYEE,[row]]]),facts,DATE,DATE).days[0];
 };
 const cells=(value:ReturnType<typeof day>)=>Object.fromEntries(['otActual','otEligible','otApproved','otDeduction','otPayable','otPattern'].map(key=>[key,breakdownDailyCells(value,t,'s')[headers.indexOf('col.'+key)]]));
 it('has the eligible and approved minutes, the break and the pattern, in the file as on the page',()=>{
  const value=day({deduction:figures()});
  expect(value.overtime).toMatchObject({actualMinutes:180,eligible:{state:'known',text:'180'},approved:{state:'known',text:'180'},payable:{state:'known',text:'150'},patternName:'Fictional pattern',patternVersion:2,minuteDeduction:figures()});
  expect(cells(value)).toMatchObject({otActual:180,otEligible:180,otApproved:180,otDeduction:30,otPayable:150});
  expect(headers.slice(headers.indexOf('col.otApproved'),headers.indexOf('col.otPayable')+1)).toEqual(['col.otApproved','col.otDeduction','col.otPayable']);
  expect(breakdownDailyCells(value,t,'s')).toHaveLength(headers.length);
 });
 it('a day without the deduction has a dash, and minutes that are not whole stay "not recorded"',()=>{
  expect(cells(day({}))).toMatchObject({otActual:null,otDeduction:'-'});
  expect(day({evidence:{policy:{eligible:'180',approved:-1,patternName:null,patternVersion:null}}}).overtime).toMatchObject({eligible:{state:'not_recorded'},approved:{state:'not_recorded'}});
 });
 it('without payroll rights the evidence stays closed: eligible, approved and the pattern',()=>{
  const value=day({visible:false,deduction:figures()});
  expect(value.overtime).toMatchObject({actualMinutes:180,eligible:{state:'hidden'},approved:{state:'hidden'},lines:'hidden',patternName:null,payable:{state:'known',text:'150'}});
 });
});
