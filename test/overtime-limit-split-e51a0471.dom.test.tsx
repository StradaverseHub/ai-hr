/** Board e51a0471 — how Payroll shows an employee's overtime split at the monthly limit: the approved picture (120 hours, a
 * maximum of 104, 8 hours on a rest day), drawn from the record the payslip keeps, in the six languages. The figures are
 * those of the picture; nothing on the screen works anything out. */
import React from 'react';
import {afterEach,describe,expect,it} from 'vitest';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import zh from '../messages/zh.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi from '../messages/vi.json';
import {PendingMoneyStatus,PendingOvertimeLimits} from '../app/payroll/[batchId]/pending-overtime';
import {OvertimeLimitSplit} from '../components/overtime-limit-split';
import type {OvertimeMonthlyLimitEvidence} from '../lib/overtime-monthly-limit';

const catalogues={en,ms,zh,ta,th,vi},draw=(node:React.ReactNode,locale:keyof typeof catalogues='en')=>render(<NextIntlClientProvider locale={locale} messages={catalogues[locale]} onError={error=>{throw error;}}>{node}</NextIntlClientProvider>);
afterEach(cleanup);
const h=(hours:number)=>({numerator:String(hours*60),denominator:'1'}),NORMAL={id:'normal',code:'OTN',name:'Normal Overtime'},EXCESS={id:'excess',code:'OTX',name:'OT Excess Allowance'};
const LIMIT:OvertimeMonthlyLimitEvidence={v:1,maximumMinutes:6240,excessItem:EXCESS,revisionId:'revision',ruleId:'rule',window:{from:'2026-11-26',to:'2026-12-25'},countedFrom:'2026-11-26',earlier:null,
 worked:h(120),within:h(104),above:h(16),withinItems:[NORMAL],notCounted:[{dayClass:'rest',minutes:h(8),items:[NORMAL]}],
 days:[{date:'2026-12-18',worked:h(4),total:h(102),within:h(4),above:h(0)},{date:'2026-12-21',worked:h(6),total:h(108),within:h(2),above:h(4)},
  {date:'2026-12-22',worked:h(6),total:h(114),within:h(0),above:h(6)},{date:'2026-12-23',worked:h(6),total:h(120),within:h(0),above:h(6)}]};
const cells=(table:HTMLElement)=>within(table).getAllByRole('row').map(row=>[...row.querySelectorAll('th,td')].map(cell=>cell.textContent));

describe('e51a0471 · the split as Payroll shows it',()=>{
 it('is the approved picture: within, above, worked, the rest day apart, and the day that crosses marked',()=>{
  const {container}=draw(<OvertimeLimitSplit limit={LIMIT}/>);
  const [totals,days]=screen.getAllByRole('table');
  expect(cells(totals).slice(1)).toEqual([[en.payroll.overtimeLimit.within,'104.00','Normal Overtime'],[en.payroll.overtimeLimit.above,'16.00','OT Excess Allowance'],[en.payroll.overtimeLimit.worked,'120.00',''],
   [`${en.payroll.overtimeLimit.day.rest} ${en.payroll.overtimeLimit.notCounted}`,'8.00','Normal Overtime']]);
  expect(cells(days).slice(1)).toEqual([['18-Dec-2026','4.00','102.00','4.00','0.00'],['21-Dec-2026','6.00','108.00','2.00','4.00'],['22-Dec-2026','6.00','114.00','0.00','6.00'],['23-Dec-2026','6.00','120.00','0.00','6.00']]);
  const marked=container.querySelectorAll('[data-ot-limit-crossing]');expect(marked).toHaveLength(1);expect(marked[0]).toHaveTextContent('21-Dec-2026');
  expect(container).toHaveTextContent('26-Nov-2026');expect(container).toHaveTextContent('25-Dec-2026');
 });
 it('says what an earlier run used and from which day a later start counts, and only then',()=>{
  const {container,rerender}=draw(<OvertimeLimitSplit limit={LIMIT}/>);expect(container).not.toHaveTextContent('earlier payroll run');expect(container).not.toHaveTextContent('05-Dec-2026');
  rerender(<NextIntlClientProvider locale="en" messages={en}><OvertimeLimitSplit limit={{...LIMIT,countedFrom:'2026-12-05',earlier:{minutes:h(6),payPeriods:['2026-11']}}}/></NextIntlClientProvider>);
  expect(container).toHaveTextContent('05-Dec-2026');expect(container).toHaveTextContent('6.00');expect(container).toHaveTextContent('2026-11');
 });
 it('has no crossing day where the overtime stays within the maximum',()=>{
  const {container}=draw(<OvertimeLimitSplit limit={{...LIMIT,worked:h(102),within:h(102),above:h(0),days:[LIMIT.days[0]],notCounted:[]}}/>);
  expect(container.querySelectorAll('[data-ot-limit-crossing]')).toHaveLength(0);expect(container).not.toHaveTextContent('21-Dec-2026');
 });
 it.each(Object.keys(catalogues) as (keyof typeof catalogues)[])('the draft run lists the employees above the maximum, closed until asked for, in %s',locale=>{
  const text=catalogues[locale].payroll.overtimeLimit;
  const {container}=draw(<PendingOvertimeLimits rows={[{employmentId:'one',employeeName:'Fictional Worker',employeeCode:'F-01',limit:LIMIT}]}/>,locale);
  expect(screen.getByRole('heading',{name:text.draftTitle})).toBeVisible();
  const summary=container.querySelector('summary')!;expect(summary).toHaveTextContent('F-01 Fictional Worker');expect(summary).toHaveTextContent('104.00');expect(summary).toHaveTextContent('16.00');
  expect(screen.queryByRole('table')).toBeNull();
  const details=container.querySelector('details')!;details.open=true;fireEvent(details,new Event('toggle'));
  expect(cells(screen.getAllByRole('table')[0]).slice(1,4).map(row=>row.slice(0,2))).toEqual([[text.within,'104.00'],[text.above,'16.00'],[text.worked,'120.00']]);
 });
 it.each(Object.keys(catalogues) as (keyof typeof catalogues)[])('a pay item that cannot take the hours is named on the draft run, never an empty run, in %s',locale=>{
  draw(<PendingMoneyStatus hasLines={false} review={{status:'unavailable',code:'mapping',limit:{reason:'item',item:'OTX · OT Excess Allowance'}}}/>,locale);
  expect(screen.getByRole('alert')).toHaveTextContent('OTX · OT Excess Allowance');expect(screen.getByRole('alert')).not.toHaveTextContent(catalogues[locale].overtimePatterns.errors.mapping);
  expect(screen.queryByText(catalogues[locale].payroll.batch.pendingMoney.empty)).toBeNull();
 });
});
