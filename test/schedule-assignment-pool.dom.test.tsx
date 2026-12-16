import React from 'react';
import {afterEach,describe,expect,it} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import messages from '../messages/en.json';
import {EmployeeShiftFields} from '../components/employee-shift-fields';
import {choiceLabels,choiceValue,isSearchableChoice,pickOption} from './helpers/choice-select';
afterEach(cleanup);
describe('effective-dated assignment choices',()=>{
 it('offers the effective pool and keeps an invalid saved source visibly disabled',()=>{
  render(<NextIntlClientProvider locale="en" messages={messages}><EmployeeShiftFields defaultType="fixed" defaultShiftId="old" defaultEffectiveFrom="2026-10-15" shifts={[{id:'old',label:'Old shift'},{id:'next',label:'Next shift'},{id:'archived',label:'Archived',archived:true}]} allowedPool={{baseShiftIds:['old'],versions:[{effectiveFrom:'2026-10-16',allowedShiftIds:['next','archived']}]}}/></NextIntlClientProvider>);
  expect(screen.getByRole('option',{name:'Old shift'})).not.toBeDisabled();
  expect(screen.queryByRole('option',{name:'Next shift'})).toBeNull();
  fireEvent.change(document.querySelector('[name="effectiveFrom"]')!,{target:{value:'2026-10-16'}});
  expect(screen.getByRole('option',{name:'Old shift'})).toBeDisabled();
  expect(screen.getByRole('option',{name:'Next shift'})).not.toBeDisabled();
  expect(screen.queryByRole('option',{name:'Archived'})).toBeNull();
  fireEvent.change(document.querySelector('[name="shiftId"]')!,{target:{value:'next'}});
  expect(screen.queryByRole('option',{name:'Old shift'})).toBeNull();
  expect((document.querySelector('[name="shiftId"]') as HTMLSelectElement).value).toBe('next');
 });
 /** 9d152a92 — the 5-choice rule counts the shifts a person can pick: a saved shift that left the pool is still
  *  shown (disabled) so the save keeps it, but it is not a choice, so four allowed shifts stay a plain select. */
 it.each([[4,false],[5,true]] as const)('%i allowed shifts beside a disabled saved one: searchable %s',(count,searchable)=>{
  const pool=['a','b','c','d','e'].slice(0,count);
  const shifts=[{id:'old',label:'Old shift'},...pool.map(id=>({id,label:'Fictional shift '+id.toUpperCase()}))];
  render(<NextIntlClientProvider locale="en" messages={messages}><EmployeeShiftFields defaultType="fixed" defaultShiftId="old" defaultEffectiveFrom="2026-10-15" shifts={shifts} allowedPool={{baseShiftIds:pool,versions:[]}}/></NextIntlClientProvider>);
  expect(isSearchableChoice('shiftId')).toBe(searchable);
  expect(choiceValue('shiftId')).toBe('old');
  expect(choiceLabels('shiftId')).toEqual([messages.people.detail.defaultShiftChoose,'Old shift',...pool.map(id=>'Fictional shift '+id.toUpperCase())]);
  pickOption('shiftId','Fictional shift C');
  expect(choiceValue('shiftId')).toBe('c');
  expect(choiceLabels('shiftId')).not.toContain('Old shift');
 });
});
