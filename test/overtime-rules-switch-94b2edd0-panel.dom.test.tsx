/** Board 94b2edd0 — the switch-over panel (app/admin/attendance/schedule/overtime-rules-switch.tsx) as rendered: the approved
 * picture's table and button, the way a difference is accepted, what keeps the button off, and all six languages. The
 * server decides everything again; here its answers are the actions' values. All names are invented. */
import React from 'react';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import viMessages from '../messages/vi.json';
import zh from '../messages/zh.json';

const calls=vi.hoisted(()=>({start:vi.fn(),accept:vi.fn(),change:vi.fn(),redraw:vi.fn(),watch:vi.fn()}));
vi.mock('next/navigation',async importOriginal=>({...await importOriginal<typeof import('next/navigation')>(),useRouter:()=>({refresh:vi.fn(),push:vi.fn(),replace:vi.fn()})}));
vi.mock('../lib/action-navigation',async importOriginal=>({...await importOriginal<typeof import('../lib/action-navigation')>(),redrawPageKeepingFrame:calls.redraw}));
vi.mock('../components/bulk-job-watch',()=>({BulkJobWatch:({running}:{running:boolean})=>{calls.watch(running);return null;}}));
vi.mock('../app/admin/attendance/schedule/overtime-switch-actions',()=>({startOvertimeRulesCheckAction:calls.start,acceptOvertimeRulesDifferencesAction:calls.accept,switchOvertimeRulesAction:calls.change}));
import {OvertimeRulesSwitch} from '../app/admin/attendance/schedule/overtime-rules-switch';
import type {OvertimeRulesSwitchView} from '../packs/attendance/service';

const catalogues={en,ms,ta,th,vi:viMessages,zh},LOCALES=Object.keys(catalogues) as (keyof typeof catalogues)[];
const words=en.overtimeRulesSwitch;
const COMPANY='00000000-0000-4000-8000-000000000001',CHECK='00000000-0000-4000-8000-000000000002';
type Report=NonNullable<OvertimeRulesSwitchView['report']>;
type Row=Report['rows'][number];
const row=(over:Partial<Row>={}):Row=>({employmentId:'employee-1',name:'Fictional Aina',code:'F001',paidMinutes:570,proposedMinutes:570,differs:false,daysUnavailable:0,amount:'same',
 paidMinorUnits:17_100,proposedMinorUnits:17_100,days:[],accepted:null,...over});
const different=row({employmentId:'employee-2',name:'Fictional Badrul',code:'F002',proposedMinutes:555,differs:true,amount:'different',proposedMinorUnits:16_650,
 days:[{date:'2029-10-02',paidMinutes:570,proposedMinutes:555,amount:'different'}]});
const unmatched=row({employmentId:'employee-3',name:'Fictional Chong',code:'F003',paidMinutes:60,proposedMinutes:0,differs:true,daysUnavailable:1,amount:'unavailable',paidMinorUnits:null,proposedMinorUnits:null,
 days:[{date:'2029-11-05',paidMinutes:60,proposedMinutes:null,amount:'unavailable',reason:'noPattern'}]});
const report=(over:Partial<Report>={}):Report=>({id:CHECK,effectiveFrom:'2030-02-01',months:['2029-11','2029-10','2029-09'],createdAt:'2029-12-10T04:00:00.000Z',current:true,employees:1,differing:0,open:0,days:12,rows:[row()],
 plan:{version:1,daysOutside:0,groups:[{ruleId:'g1',name:'Office Hours',revisionId:'r1',rules:{beforeShift:false,afterShift:true,splitAtMidnight:true,offsetLateness:false,showLatenessExceptionAfterOffset:false,rounding:{mode:'down',step:15}},
  patterns:[{patternId:'p1',versionId:'v1',name:'Fictional OT 1.5',dayClasses:['normal'],state:'same',copy:false}]}]},...over});
const view=(over:Partial<OvertimeRulesSwitchView>={}):OvertimeRulesSwitchView=>({company:{id:COMPANY,name:'Fictional Alpha Sdn Bhd',currency:'MYR'},minorScale:2,minimumDate:'2029-12-12',suggestedDate:'2030-01-01',
 switchedFrom:null,groups:1,job:null,report:null,...over});
function show(value:OvertimeRulesSwitchView,locale:keyof typeof catalogues='en'){
 const errors:unknown[]=[];
 render(<NextIntlClientProvider locale={locale} messages={catalogues[locale]} onError={error=>errors.push(error)}><OvertimeRulesSwitch view={value} closeHref="/admin/attendance/schedule/g1"/></NextIntlClientProvider>);
 return errors;
}
const button=(name:string|RegExp)=>screen.getByRole('button',{name});
beforeEach(()=>{for(const call of Object.values(calls))call.mockReset();for(const call of [calls.start,calls.accept,calls.change])call.mockResolvedValue({ok:true});});
afterEach(cleanup);

describe('94b2edd0 · the check',()=>{
 it('runs for the chosen date and draws the page again below the frame',async()=>{
  expect(show(view())).toEqual([]);
  expect(screen.queryByRole('button',{name:/^Switch from/})).toBeNull();
  fireEvent.click(button(words.run));
  await waitFor(()=>expect(calls.start).toHaveBeenCalledWith(COMPANY,'2030-01-01'));
  await waitFor(()=>expect(calls.redraw).toHaveBeenCalledTimes(1));
 });
 it('follows a running check and offers no second one; a stopped one says why',()=>{
  show(view({job:{id:'j',state:'running',active:true,stepsDone:3,stepsTotal:8,error:null}} as Partial<OvertimeRulesSwitchView>));
  expect(calls.watch).toHaveBeenLastCalledWith(true);
  expect(screen.getByRole('status')).toHaveTextContent('3 of 8');
  expect(button(words.run)).toBeDisabled();
  cleanup();
  show(view({job:{id:'j',state:'failed',active:false,stepsDone:3,stepsTotal:8,error:'Fictional cause.'}} as Partial<OvertimeRulesSwitchView>));
  expect(screen.getByRole('alert')).toHaveTextContent('Fictional cause.');
  expect(button(words.run)).toBeEnabled();
 });
 it('shows a refusal in words and still draws the page again',async()=>{
  calls.start.mockResolvedValue({ok:false,code:'laterSetting',error:''});
  show(view());fireEvent.click(button(words.run));
  expect(await screen.findByText(words.refused.laterSetting)).toBeVisible();
  expect(calls.redraw).toHaveBeenCalledTimes(1);
 });
});

describe('94b2edd0 · the report',()=>{
 it('shows minutes paid, minutes with the pattern’s rules, the difference and the amount for each employee',()=>{
  expect(show(view({report:report({employees:3,differing:2,open:2,rows:[different,unmatched,row()]})}))).toEqual([]);
  expect(screen.getByText(/Nov-2029, Oct-2029, Sep-2029/)).toBeVisible();
  const cells=(name:string)=>within(screen.getByRole('row',{name:new RegExp(name)})).getAllByRole('cell').slice(1).map(cell=>cell.textContent);
  expect(cells('F001')).toEqual(['570','570','0',words.amountSame,words.noDifference]);
  expect(cells('F002').slice(0,3)).toEqual(['570','555','-15']);
  expect(cells('F002')[3]).toMatch(/171\.00.*166\.50/);
  expect(cells('F002')[4]).toBe(words.reasonNeeded);
  expect(cells('F003')).toEqual(['60','0','-60',words.amountUnknown,words.reasonNeeded]);
  expect(screen.getByText('02-Oct-2029: 570 minutes paid, 555 with the pattern’s rules.')).toBeInTheDocument();
  expect(screen.getByText(new RegExp('05-Nov-2029: 60 minutes paid.*'+words.unavailable.noPattern.replace('.','\\.')))).toBeInTheDocument();
  expect(button('Switch from 01-Feb-2030')).toBeDisabled();
  expect(screen.getByText(words.switchHint)).toBeVisible();
 });
 it('accepts the chosen employees with one reason',async()=>{
  show(view({report:report({employees:3,differing:2,open:2,rows:[different,unmatched,row()]})}));
  expect(screen.getAllByRole('checkbox'),'only what still differs').toHaveLength(2);
  expect(button('Accept 0 differences')).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox',{name:'Choose Fictional Badrul'}));
  expect(button('Accept 1 difference'),'a reason is needed').toBeDisabled();
  fireEvent.change(screen.getByLabelText(words.reasonLabel),{target:{value:'Fictional rounding agreed'}});
  fireEvent.click(button('Accept 1 difference'));
  await waitFor(()=>expect(calls.accept).toHaveBeenCalledWith(COMPANY,CHECK,['employee-2'],'Fictional rounding agreed'));
  await waitFor(()=>expect(calls.redraw).toHaveBeenCalled());
 });
 it('switches only after a second confirmation, once nothing is open',async()=>{
  show(view({report:report({differing:1,open:0,rows:[{...different,accepted:'Fictional rounding agreed'}]})}));
  expect(screen.getByText('Accepted: Fictional rounding agreed')).toBeVisible();
  fireEvent.click(button('Switch from 01-Feb-2030'));
  expect(calls.change).not.toHaveBeenCalled();
  expect(screen.getByRole('group',{name:words.confirmTitle})).toHaveTextContent('This cannot be undone.');
  fireEvent.click(button(words.cancel));fireEvent.click(button('Switch from 01-Feb-2030'));
  fireEvent.click(button('Yes, switch from 01-Feb-2030'));
  await waitFor(()=>expect(calls.change).toHaveBeenCalledWith(COMPANY,CHECK));
 });
 it('keeps the button off for a report made before a later change, and offers a new check',()=>{
  show(view({report:report({current:false})}));
  expect(screen.getByRole('note')).toHaveTextContent(words.stale);
  expect(button('Switch from 01-Feb-2030')).toBeDisabled();expect(button(words.runAgain)).toBeEnabled();
 });
 it('lists what each group needs from its patterns, open when something is to do',()=>{
  const base=report().plan.groups[0];
  show(view({report:report({plan:{version:1,daysOutside:4,groups:[base,{...base,ruleId:'g2',name:'Night Shift',patterns:[{...base.patterns[0],copy:true},{...base.patterns[0],patternId:'p2',name:'Fictional rest day',state:'missing'}]}]}})}));
  expect(screen.getByText(words.planTitle).closest('details')).toHaveAttribute('open');
  expect(screen.getAllByText(/Rounding: Down to 15 minutes/)).toHaveLength(2);
  expect(screen.getByText(words.patternSame,{exact:false})).toBeVisible();expect(screen.getByText(words.patternCopy,{exact:false})).toBeVisible();expect(screen.getByText(words.patternMissing,{exact:false})).toBeVisible();
  expect(screen.getByText(/^4 days in these months/)).toBeVisible();
 });
});

describe('94b2edd0 · nothing to do',()=>{
 it('says when the company is switched over, or holds no rules of its own',()=>{
  show(view({switchedFrom:'2030-02-01',groups:0,report:report({current:false})}));
  expect(screen.getByTestId('overtime-rules-switched')).toHaveTextContent('Fictional Alpha Sdn Bhd takes its overtime calculation rules from Overtime Patterns from 01-Feb-2030.');
  expect(screen.queryAllByRole('button')).toEqual([]);
  cleanup();
  show(view({groups:0}));
  expect(screen.getByText(words.refused.nothingToSwitch)).toBeVisible();expect(screen.queryAllByRole('button')).toEqual([]);
 });
});

describe('94b2edd0 · six languages',()=>{
 it.each(LOCALES)('%s renders the report, the plan and the confirmation',locale=>{
  const base=report().plan.groups[0],local=catalogues[locale].overtimeRulesSwitch;
  expect(show(view({job:{id:'j',state:'failed',active:false,stepsDone:0,stepsTotal:0,error:'x'},report:report({employees:3,differing:2,open:2,rows:[different,unmatched,row()],
   plan:{version:1,daysOutside:1,groups:[{...base,patterns:[{...base.patterns[0],state:'different'},{...base.patterns[0],patternId:'p2',copy:true}]}]}})} as Partial<OvertimeRulesSwitchView>),locale)).toEqual([]);
  for(const label of [local.title,local.minutesPaid,local.minutesProposed,local.switchHint,local.nothingChanges])expect(screen.getAllByText(label).length).toBeGreaterThan(0);
  cleanup();
  expect(show(view({report:report({months:[],employees:0,days:0,rows:[]})}),locale)).toEqual([]);
  fireEvent.click(screen.getByRole('button',{name:local.switch.replace('{date}','01-Feb-2030')}));
  expect(screen.getByRole('group',{name:local.confirmTitle})).toBeVisible();
  if(locale!=='en'){
   for(const key of ['title','intro','run','stale','switchHint','confirmText','nothingChanges'] as const)expect(local[key],key).not.toBe(words[key]);
   for(const key of Object.keys(words.refused) as (keyof typeof words.refused)[])expect(local.refused[key],key).not.toBe(words.refused[key]);
   for(const key of Object.keys(words.unavailable) as (keyof typeof words.unavailable)[])expect(local.unavailable[key],key).not.toBe(words.unavailable[key]);
  }
 });
});
