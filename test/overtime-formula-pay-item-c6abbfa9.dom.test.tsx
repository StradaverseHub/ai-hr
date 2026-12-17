/** Board c6abbfa9 — the Overtime Settings table offers a Pay Formula Builder (Formula ID) Pay Item without the "no rate"
 * warning, says how each range is posted to it, and keeps the warning only for an item with neither a rate nor a Formula
 * ID. Rendered with the real catalogues; every item is fictional. */
import React,{useState} from 'react';
import {afterEach,describe,expect,it} from 'vitest';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import viMessages from '../messages/vi.json';
import zh from '../messages/zh.json';
import {OvertimeSettingsPostingPreview,OvertimeSettingsTable} from '../components/overtime-patterns/overtime-settings';
import type {OvertimeSettings} from '../lib/overtime-pattern-settings';
import type {OvertimePatternSetup} from '../packs/attendance/service';

const companyId='00000000-0000-4000-8000-000000000001';
const formulaEarning='00000000-0000-4000-8000-0000000000f1',hourlyEarning='00000000-0000-4000-8000-0000000000f2',noRateEarning='00000000-0000-4000-8000-0000000000f3';
const payItems:OvertimePatternSetup['payItems']=[
 {id:formulaEarning,label:'OT1 · Overtime by formula',pricedBy:'formula',overtimeCategory:true,appliedCompanyIds:null},
 {id:hourlyEarning,label:'OT15 · Overtime 1.5',pricedBy:'hours',overtimeCategory:true,appliedCompanyIds:null},
 {id:noRateEarning,label:'OVERTIME · Overtime',pricedBy:null,overtimeCategory:true,appliedCompanyIds:null},
];
const catalogues={en,ms,ta,th,vi:viMessages,zh};
const start:OvertimeSettings={rows:[{from:'0',to:'',rounding:'none',roundTo:'',unit:'minutes',earningItemId:formulaEarning,remark:''}],dayHours:''};
function Screen() {
 const [value,setValue]=useState(start);
 return <>
  <OvertimeSettingsTable value={value} onChange={setValue} payItems={payItems} companyIds={[companyId]}/>
  <OvertimeSettingsPostingPreview value={value} payItems={payItems} dayTypes={[{id:'workday',label:'Workday'}]} includedDayTypes={['workday']}/>
 </>;
}
function wrap(locale:keyof typeof catalogues='en') {return render(<NextIntlClientProvider locale={locale} messages={catalogues[locale]}><Screen/></NextIntlClientProvider>);}
const table=en.overtimePatterns.settingsTable;
const field=(key:keyof typeof table.aria)=>screen.getByLabelText(table.aria[key].replace('{row}','1'));
const notice=()=>document.querySelector('[data-row-notice="1"]')?.textContent??null;
afterEach(cleanup);

describe('Overtime Settings with a Formula ID Pay Item (board c6abbfa9)',()=>{
 it('offers the Formula ID item as calculated by formula, with the posting note and no "no rate" warning',()=>{
  wrap();
  const options=within(field('payItem') as HTMLElement).getAllByRole('option').map(option=>option.textContent);
  expect(options).toEqual([table.choosePayItem,'OT1 · Overtime by formula (calculated by formula)','OT15 · Overtime 1.5 (per hour)','OVERTIME · Overtime (no rate set)']);
  expect(field('payItem')).toHaveValue(formulaEarning);
  expect(notice()).toBe("Posted to OT1 · Overtime by formula as minutes; OT1 · Overtime by formula's formula works out the amount.");
  expect(screen.queryByText(/has no hourly or daily rate/)).toBeNull();
  // Nothing is converted, so a Minute range needs no hours in one day.
  expect(screen.queryByText(table.dayHours)).toBeNull();
  expect(screen.queryByText(table.problems.dayHours)).toBeNull();
 });
 it('names the Convert Unit the formula receives, and asks for the hours in one day only for Days',()=>{
  wrap();
  fireEvent.change(field('unit'),{target:{value:'hours'}});
  expect(notice()).toBe("Posted to OT1 · Overtime by formula as hours; OT1 · Overtime by formula's formula works out the amount.");
  expect(screen.queryByText(table.dayHours)).toBeNull();
  fireEvent.change(field('unit'),{target:{value:'days'}});
  expect(notice()).toBe("Posted to OT1 · Overtime by formula as days; OT1 · Overtime by formula's formula works out the amount.");
  expect(screen.getByText(table.dayHours)).toBeVisible();
 });
 it('previews 90 minutes posted as 90 minutes to the Formula ID item, with no converted figure',()=>{
  wrap();
  const posting=table.posting;
  fireEvent.change(screen.getByLabelText(posting.minutes),{target:{value:'90'}});
  const result=screen.getByRole('status');
  expect(within(result).getByText(`90 ${table.units.minutes}`)).toBeInTheDocument();
  expect(within(result).queryByText(posting.postedAs)).toBeNull();
  expect(within(result).getByText('OT1 · Overtime by formula')).toBeInTheDocument();
 });
 it('keeps the converted note for a rate item and the warning, now naming a Formula ID, for an item with neither',()=>{
  wrap();
  fireEvent.change(field('unit'),{target:{value:'days'}});
  fireEvent.change(field('payItem'),{target:{value:hourlyEarning}});
  expect(notice()).toBe(table.rowNotice.convertNeedsDayHours.replace('{item}','OT15 · Overtime 1.5').replace('{unit}',table.units.hours));
  fireEvent.change(field('payItem'),{target:{value:noRateEarning}});
  expect(notice()).toBe('OVERTIME · Overtime has no hourly or daily rate and no Formula ID that Payroll can use, so Payroll cannot work out this overtime. Set its rate or Formula ID under Payroll > Pay Items, or choose another Pay Item.');
 });
 it.each(['ms','ta','th','vi','zh'] as const)('shows the posting note and the formula label in %s',locale=>{
  wrap(locale);
  const words=catalogues[locale].overtimePatterns.settingsTable;
  expect(notice()).toBe(words.rowNotice.formulaMinutes.split('{item}').join('OT1 · Overtime by formula'));
  const select=screen.getByLabelText(words.aria.payItem.replace('{row}','1')) as HTMLElement;
  expect(within(select).getByRole('option',{name:words.payItemOption.replace('{item}','OT1 · Overtime by formula').replace('{pricing}',words.pricedBy.formula)})).toBeInTheDocument();
 });
});
