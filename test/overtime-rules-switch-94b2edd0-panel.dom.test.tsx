/** Board 94b2edd0 — the switch-over panel (app/admin/attendance/schedule/overtime-rules-switch.tsx) as rendered: the approved
 * picture's table and button, the way a difference is accepted, what keeps the button off (also when nothing was compared),
 * what is said of days and amounts the check does not know, and all six languages. The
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

const calls=vi.hoisted(()=>({start:vi.fn(),accept:vi.fn(),groups:vi.fn(),change:vi.fn(),redraw:vi.fn(),watch:vi.fn()}));
vi.mock('next/navigation',async importOriginal=>({...await importOriginal<typeof import('next/navigation')>(),useRouter:()=>({refresh:vi.fn(),push:vi.fn(),replace:vi.fn()})}));
vi.mock('../lib/action-navigation',async importOriginal=>({...await importOriginal<typeof import('../lib/action-navigation')>(),redrawPageKeepingFrame:calls.redraw}));
vi.mock('../components/bulk-job-watch',()=>({BulkJobWatch:({running}:{running:boolean})=>{calls.watch(running);return null;}}));
vi.mock('../app/admin/attendance/schedule/overtime-switch-actions',()=>({startOvertimeRulesCheckAction:calls.start,acceptOvertimeRulesDifferencesAction:calls.accept,acceptOvertimeRulesGroupsAction:calls.groups,switchOvertimeRulesAction:calls.change}));
import {OvertimeRulesSwitch} from '../app/admin/attendance/schedule/overtime-rules-switch';
import type {OvertimeRulesSwitchView} from '../packs/attendance/service';

const catalogues={en,ms,ta,th,vi:viMessages,zh},LOCALES=Object.keys(catalogues) as (keyof typeof catalogues)[];
const words=en.overtimeRulesSwitch;
const COMPANY='00000000-0000-4000-8000-000000000001',CHECK='00000000-0000-4000-8000-000000000002';
type Report=NonNullable<OvertimeRulesSwitchView['report']>;
type Row=Report['rows'][number];
const row=(over:Partial<Row>={}):Row=>({employmentId:'employee-1',name:'Fictional Aina',code:'F001',paidMinutes:570,proposedMinutes:570,differs:false,daysUnavailable:0,amount:'same',
 paidMinorUnits:17_100,proposedMinorUnits:17_100,days:[],accepted:null,daysCompared:12,notCompared:{},quantities:[],...over});
const different=row({employmentId:'employee-2',name:'Fictional Badrul',code:'F002',proposedMinutes:555,differs:true,amount:'different',proposedMinorUnits:16_650,
 days:[{date:'2029-10-02',paidMinutes:570,proposedMinutes:555,amount:'different'}]});
const unmatched=row({employmentId:'employee-3',name:'Fictional Chong',code:'F003',paidMinutes:60,proposedMinutes:0,differs:true,daysUnavailable:1,amount:'unavailable',paidMinorUnits:null,proposedMinorUnits:null,
 daysCompared:0,notCompared:{noPattern:1},days:[{date:'2029-11-05',paidMinutes:60,proposedMinutes:null,amount:'unavailable',reason:'noPattern'}]});
const report=(over:Partial<Report>={}):Report=>({id:CHECK,effectiveFrom:'2030-02-01',months:['2029-11','2029-10','2029-09'],createdAt:'2029-12-10T04:00:00.000Z',current:true,listed:1,employees:1,differing:0,open:0,days:12,notCompared:{},rows:[row()],
 groups:[{ruleId:'g1',name:'Office Hours',revisionId:'r1',rules:{beforeShift:false,afterShift:true,splitAtMidnight:true,offsetLateness:false,showLatenessExceptionAfterOffset:false,rounding:{mode:'down',step:15}},
  patterns:[{patternId:'p1',versionId:'v1',name:'Fictional OT 1.5',dayClasses:['normal'],state:'same',copy:false}],state:'ready',accepted:null}],...over});
/** A group whose pattern is not ready, and one whose pattern has other rules and no compared day. */
const unready=(name:string,ruleId='g2'):Report['groups'][number]=>({...report().groups[0],ruleId,name,state:'missing',patterns:[{...report().groups[0].patterns[0],patternId:'p9',name:'Fictional unready pattern',state:'missing'}]});
const unproved=(name:string,accepted:string|null=null,ruleId='g3'):Report['groups'][number]=>({...report().groups[0],ruleId,name,state:'unproved',accepted,patterns:[{...report().groups[0].patterns[0],state:'different'}]});
const nothing={months:[],listed:0,employees:0,days:0,rows:[]};
const view=(over:Partial<OvertimeRulesSwitchView>={}):OvertimeRulesSwitchView=>({company:{id:COMPANY,name:'Fictional Alpha Sdn Bhd',currency:'MYR'},minorScale:2,minimumDate:'2029-12-12',suggestedDate:'2030-01-01',
 switchedFrom:null,groups:1,job:null,report:null,...over});
function show(value:OvertimeRulesSwitchView,locale:keyof typeof catalogues='en'){
 const errors:unknown[]=[];
 render(<NextIntlClientProvider locale={locale} messages={catalogues[locale]} onError={error=>errors.push(error)}><OvertimeRulesSwitch view={value} closeHref="/admin/attendance/schedule/g1"/></NextIntlClientProvider>);
 return errors;
}
const button=(name:string|RegExp)=>screen.getByRole('button',{name});
beforeEach(()=>{for(const call of Object.values(calls))call.mockReset();for(const call of [calls.start,calls.accept,calls.groups,calls.change])call.mockResolvedValue({ok:true});});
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
  expect(show(view({report:report({listed:3,employees:2,differing:2,open:2,rows:[different,unmatched,row()]})}))).toEqual([]);
  expect(screen.getByText(/Nov-2029, Oct-2029, Sep-2029/)).toBeVisible();
  const cells=(name:string)=>within(screen.getByRole('row',{name:new RegExp(name)})).getAllByRole('cell').slice(1).map(cell=>cell.textContent);
  expect(cells('F001')).toEqual(['570','570','0',words.amountSame,words.noDifference]);
  expect(cells('F002').slice(0,3)).toEqual(['570','555','-15']);
  expect(cells('F002')[3]).toMatch(/171\.00.*166\.50/);
  expect(cells('F002')[4]).toBe(words.reasonNeeded);
  expect(cells('F003')).toEqual(['60','0','-60',words.amountUnknown,words.reasonNeeded]);
  expect(screen.getByText('2 employees have a difference. 2 employees compared. Showing 3 of 3.')).toBeVisible();
  expect(screen.getByText('02-Oct-2029: 570 minutes paid, 555 with the pattern’s rules.')).toBeInTheDocument();
  expect(screen.getByText(new RegExp('05-Nov-2029: 60 minutes paid.*'+words.unavailable.noPattern.replace('.','\\.')))).toBeInTheDocument();
  expect(button('Switch from 01-Feb-2030')).toBeDisabled();
  expect(screen.getByText(words.switchHint)).toBeVisible();
 });
 it('accepts the chosen employees with one reason',async()=>{
  show(view({report:report({listed:3,employees:2,differing:2,open:2,rows:[different,unmatched,row()]})}));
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
  const base=report().groups[0];
  show(view({report:report({groups:[base,{...base,ruleId:'g2',name:'Night Shift',state:'missing',patterns:[{...base.patterns[0],copy:true},{...base.patterns[0],patternId:'p2',name:'Fictional rest day',state:'missing'}]}]})}));
  expect(screen.getByText(words.planTitle).closest('details')).toHaveAttribute('open');
  expect(screen.getAllByText(/Rounding: Down to 15 minutes/)).toHaveLength(2);
  expect(screen.getByText(words.patternSame,{exact:false})).toBeVisible();expect(screen.getByText(words.patternCopy,{exact:false})).toBeVisible();expect(screen.getByText(words.patternMissing,{exact:false})).toBeVisible();
 });
 it('says how many days were not compared and why, for all and for each employee; they are never "no difference"',()=>{
  const part=row({employmentId:'employee-4',name:'Fictional Devi',code:'F004',daysCompared:2,notCompared:{manualThen:3}}),none=row({employmentId:'employee-5',name:'Fictional Esah',code:'F005',paidMinutes:0,proposedMinutes:0,
   paidMinorUnits:0,proposedMinorUnits:0,daysCompared:0,notCompared:{noSetting:1}});
  show(view({report:report({listed:3,employees:2,days:14,notCompared:{noSetting:1,manualThen:3},rows:[row(),part,none]})}));
  const left=within(screen.getByTestId('overtime-rules-not-compared'));
  expect(left.getByText('4 days in these months were not compared:')).toBeVisible();
  expect(left.getAllByRole('listitem').map(item=>item.textContent)).toEqual(['1 day: '+words.unavailable.noSetting,'3 days: '+words.unavailable.manualThen]);
  const cells=(name:string)=>within(screen.getByRole('row',{name:new RegExp(name)})).getAllByRole('cell').slice(3).map(cell=>cell.textContent);
  expect(cells('F001')).toEqual(['0',words.amountSame,words.noDifference]);
  expect(cells('F004')).toEqual(['0',words.amountSame,words.noDifferenceCompared]);
  expect(cells('F005')).toEqual(['0',words.notCompared,words.notCompared]);
  // Nothing was paid for them, so they do not hold up the switch.
  expect(button('Switch from 01-Feb-2030')).toBeEnabled();
 });
 it('shows overtime that Payroll prices from a quantity as both quantities, never as "the same total" or an amount',()=>{
  const hours=row({employmentId:'employee-6',name:'Fictional Farid',code:'F006',paidMinutes:120,proposedMinutes:90,differs:true,amount:'different',paidMinorUnits:null,proposedMinorUnits:null,
   quantities:[{name:'Fictional hourly overtime',unit:'hours',paid:2,proposed:1.5},{name:null,unit:'days',paid:1,proposed:0}]});
  show(view({report:report({differing:1,open:1,rows:[hours]})}));
  const amount=within(screen.getByRole('row',{name:/F006/})).getAllByRole('cell')[4];
  expect([...amount.querySelectorAll('p')].map(line=>line.textContent)).toEqual(['Fictional hourly overtime: 2 hours paid, 1.5 with pattern rules',words.quantityUnnamed+': 1 days paid, 0 with pattern rules',words.pricedInPayroll]);
  expect(screen.queryByText(words.amountSplit)).toBeNull();
 });
 it('a month with a day that has no amount is not shown as quantities, 0 or "the same total"',()=>{
  const unknown=row({employmentId:'employee-6',code:'F006',paidMinutes:120,proposedMinutes:120,differs:true,amount:'unavailable',paidMinorUnits:null,proposedMinorUnits:null,
   quantities:[{name:'Fictional hourly overtime',unit:'hours',paid:2,proposed:2}]});
  show(view({report:report({differing:1,open:1,rows:[unknown]})}));
  expect(within(screen.getByRole('row',{name:/F006/})).getAllByRole('cell')[4].textContent).toBe(words.amountUnknown);
 });
 it('overtime that was recorded without an amount shows the quantity with the pattern rules, and says that the paid one is not worked out',()=>{
  const unpaid=row({employmentId:'employee-6',code:'F006',paidMinutes:120,proposedMinutes:90,differs:true,amount:'unavailable',paidMinorUnits:null,proposedMinorUnits:null,
   quantities:[{name:'Fictional hourly overtime',unit:'hours',paid:null,proposed:1.5}]});
  show(view({report:report({differing:1,open:1,rows:[unpaid]})}));
  const amount=within(screen.getByRole('row',{name:/F006/})).getAllByRole('cell')[4];
  expect([...amount.querySelectorAll('p')].map(line=>line.textContent)).toEqual(['Fictional hourly overtime: paid not worked out for every day, 1.5 hours with pattern rules',words.pricedInPayroll]);
  expect(button('Switch from 01-Feb-2030')).toBeDisabled();
 });
});

describe('94b2edd0 · nothing was compared',()=>{
 it('a group without a ready pattern keeps the button off and is named; "you can switch" is not said',()=>{
  expect(show(view({report:report({...nothing,groups:[unready('Office Hours'),unready('Night Shift','g4')]})}))).toEqual([]);
  expect(screen.getByRole('alert')).toHaveTextContent('You cannot switch over yet. No active Overtime Pattern with Calculation Rules on 01-Feb-2030 for: Office Hours, Night Shift.');
  expect(screen.queryByText(words.nothingOpen,{exact:false})).toBeNull();
  expect(button('Switch from 01-Feb-2030')).toBeDisabled();
  expect(screen.queryByText(words.groupsTitle),'a reason cannot settle it').toBeNull();
 });
 it('a group with other rules needs its own reason before the button works',async()=>{
  show(view({report:report({...nothing,groups:[unproved('Office Hours'),unproved('Night Shift',null,'g4')]})}));
  expect(screen.queryByText(words.nothingOpen,{exact:false})).toBeNull();
  expect(button('Switch from 01-Feb-2030')).toBeDisabled();
  expect(screen.getAllByText(words.groupUnproved)).toHaveLength(2);
  expect(button('Accept 0 Schedule Groups')).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox',{name:'Night Shift'}));
  expect(button('Accept 1 Schedule Group'),'a reason is needed').toBeDisabled();
  fireEvent.change(screen.getByLabelText(words.groupReasonLabel),{target:{value:'Fictional new rounding agreed'}});
  fireEvent.click(button('Accept 1 Schedule Group'));
  await waitFor(()=>expect(calls.groups).toHaveBeenCalledWith(COMPANY,CHECK,['g4'],'Fictional new rounding agreed'));
  await waitFor(()=>expect(calls.redraw).toHaveBeenCalled());
  cleanup();
  // Once accepted, the reason is shown and the switch is open.
  show(view({report:report({...nothing,groups:[unproved('Office Hours','Fictional new rounding agreed')]})}));
  expect(screen.getByText('Accepted: Fictional new rounding agreed')).toBeInTheDocument();
  expect(screen.queryByText(words.groupsTitle)).toBeNull();expect(button('Switch from 01-Feb-2030')).toBeEnabled();
 });
 it('with every pattern ready, or on Manual only, it says that nothing holds up the switch',()=>{
  for(const groups of [report().groups,[]]){
   show(view({report:report({...nothing,groups})}));
   expect(screen.getByText(words.nothingOpen,{exact:false})).toBeVisible();expect(button('Switch from 01-Feb-2030')).toBeEnabled();
   cleanup();
  }
  // Closed months without one comparable day are not "no closed month".
  show(view({report:report({...nothing,months:['2029-11'],notCompared:{manualThen:2}})}));
  expect(screen.getByText(/Nov-2029 · No day of these months could be compared\./)).toBeVisible();
 });
 it('the confirmation says which groups move and which stay',()=>{
  show(view({report:report()}));fireEvent.click(button('Switch from 01-Feb-2030'));
  const text=screen.getByRole('group',{name:words.confirmTitle});
  expect(text).toHaveTextContent('Groups on Manual stay on Manual, and groups without a saved setting keep the older overtime calculation.');
  expect(text).not.toHaveTextContent('every Schedule Group');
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
  const base=report().groups[0],local=catalogues[locale].overtimeRulesSwitch;
  const left={noSetting:1,manualThen:2,noPattern:1,patternConflict:1,rulesMissing:1,dayChanged:1,notPriced:1,notRecalculated:1};
  const quantities=(['minutes','hours','days'] as const).map(unit=>({name:unit==='days'?null:'Fictional item',unit,paid:2,proposed:1.5})),unpaid=quantities.map(item=>({...item,paid:null}));
  expect(show(view({job:{id:'j',state:'failed',active:false,stepsDone:0,stepsTotal:0,error:'x'},report:report({listed:4,employees:3,differing:2,open:2,notCompared:left,
   rows:[different,unmatched,row({notCompared:{manualThen:2}}),row({employmentId:'employee-7',name:null,code:null,daysCompared:0,notCompared:left,quantities:[]}),row({employmentId:'employee-8',name:null,code:'F008',quantities}),row({employmentId:'employee-9',name:null,code:'F009',differs:true,amount:'unavailable',quantities:unpaid})],
   groups:[{...base,patterns:[{...base.patterns[0],state:'different'},{...base.patterns[0],patternId:'p2',copy:true}]},unready('A'),unproved('B'),unproved('C','Fictional reason','g5'),{...unready('D','g6'),patterns:[]}]})} as Partial<OvertimeRulesSwitchView>),locale)).toEqual([]);
  for(const label of [local.title,local.minutesPaid,local.minutesProposed,local.switchHint,local.nothingChanges,local.groupsTitle,local.groupsHint,local.groupReasonLabel,local.groupUnproved,local.groupNoPattern,local.pricedInPayroll,local.notCompared,local.noDifferenceCompared])
   expect(screen.getAllByText(label).length).toBeGreaterThan(0);
  cleanup();
  expect(show(view({report:report(nothing)}),locale)).toEqual([]);
  expect(screen.getByText(local.nothingOpen,{exact:false})).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:local.switch.replace('{date}','01-Feb-2030')}));
  expect(screen.getByRole('group',{name:local.confirmTitle})).toBeVisible();
  if(locale!=='en'){
   for(const key of ['title','intro','run','stale','switchHint','confirmText','nothingChanges','nothingCompared','nothingOpen','notComparedTitle','groupsMissing','groupNoPattern','groupUnproved','groupsTitle','groupsHint','groupReasonLabel',
    'acceptGroups','quantityHours','quantityMinutesUnpaid','quantityHoursUnpaid','quantityDaysUnpaid','pricedInPayroll','notCompared','noDifferenceCompared'] as const)expect(local[key],key).not.toBe(words[key]);
   for(const key of Object.keys(words.refused) as (keyof typeof words.refused)[])expect(local.refused[key],key).not.toBe(words.refused[key]);
   for(const key of Object.keys(words.unavailable) as (keyof typeof words.unavailable)[])expect(local.unavailable[key],key).not.toBe(words.unavailable[key]);
  }
 });
});
