import React from 'react';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {afterEach,describe,expect,it} from 'vitest';
import {cleanup,render,screen} from '@testing-library/react';
import {createTranslator} from 'next-intl';
import {AttendanceDayTypeFields} from '../components/attendance-day-parts';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import zh from '../messages/zh.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi from '../messages/vi.json';
afterEach(cleanup);
type Texts=React.ComponentProps<typeof AttendanceDayTypeFields>['texts'];
const textsOf=(locale:string,messages:Pick<typeof en,'dayType'>)=>createTranslator({locale,messages,namespace:'dayType'}) as unknown as Texts;
const TEXTS=textsOf('en',en),day={attendanceId:'a1',shiftCode:'DAY'},kindOf=(kind:keyof typeof en.attendance.dayEdit.kind)=>en.attendance.dayEdit.kind[kind];
/** What the screen says, label by label. */
const fields=(container:HTMLElement)=>[...container.children].map(field=>[...field.children].map(part=>part.textContent));
describe('read-only Day Type uses the authorized day classification independently of attendance status',()=>{
 it.each(Object.entries({en,ms,zh,ta,th,vi}))('shows a worked rest day as Rest Day in %s',(locale,messages)=>{
  render(<AttendanceDayTypeFields texts={textsOf(locale,messages)} day={{...day,dayType:'rest_day'}} format={kind=>messages.attendance.dayEdit.kind[kind]}/>);
  expect(screen.getByText(messages.attendance.dayEdit.kind.rest_day)).toBeVisible();expect(screen.queryByText(messages.attendance.statusPresent)).toBeNull();
 });
 it('preserves the authorized admin override and leaves absent classification Unknown',()=>{
  const {rerender}=render(<AttendanceDayTypeFields texts={TEXTS} day={{...day,dayType:'rest_day'}} format={()=>{throw Error('Must preserve override');}} override="Recorded leave"/>);
  expect(screen.getByText('Recorded leave')).toBeVisible();rerender(<AttendanceDayTypeFields texts={TEXTS} day={{...day,dayType:null}} format={()=>{throw Error('Must not invent classification');}}/>);expect(screen.getByText('—')).toBeVisible();
 });
 // 274894d1: 08 Nov 2026 is a rest day and a public holiday with its replacement on 09 Nov.
 it('names the day type used and the other one of the date, for reference only',()=>{
  const {container,rerender}=render(<AttendanceDayTypeFields texts={TEXTS} day={{...day,dayType:'rest_day',dayUse:{used:'rest_day',also:{kind:'public_holiday',movedTo:'2026-11-09'}}}} format={kindOf}/>);
  expect(fields(container)).toEqual([['Day type used','Rest day'],['Also on this date','Public holiday, moved to 09-Nov-2026 (for reference only)']]);
  rerender(<AttendanceDayTypeFields texts={TEXTS} day={{...day,dayType:'holiday',dayUse:{used:'replacement_holiday',also:{kind:'workday'}}}} format={kindOf}/>);
  expect(fields(container)).toEqual([['Day type used','Replacement public holiday'],['Also on this date','Working day, DAY (for reference only)']]);
  rerender(<AttendanceDayTypeFields texts={TEXTS} day={{...day,dayType:'workday'}} format={kindOf}/>);
  expect(fields(container),'an ordinary date has one day type').toEqual([['Day type used',en.attendance.dayEdit.kind.workday]]);
 });
 it('a recorded day keeps the day type it was recorded with when the calendar says another one since (D4)',()=>{
  const {container,rerender}=render(<AttendanceDayTypeFields texts={TEXTS} day={{...day,dayType:'holiday'}} scheduled="rest_day" format={kindOf}/>);
  expect(fields(container)[0][1]).toBe(en.attendance.dayEdit.kind.holiday);
  rerender(<AttendanceDayTypeFields texts={TEXTS} day={{...day,attendanceId:null,dayType:'holiday'}} scheduled="rest_day" format={kindOf}/>);
  expect(fields(container)[0][1],'a date without attendance follows the calendar').toBe(en.attendance.dayEdit.kind.rest_day);
 });
 it('wires manager classification directly from the existing range row without enabling admin reads',()=>{
  const page=readFileSync(resolve(process.cwd(),'app/attendance/individual/[date]/page.tsx'),'utf8');
  expect(page).toContain("<AttendanceDayTypeFields texts={await getTranslations('dayType')} day={row} scheduled={dayEditor?.schedule.dayKind}");
  expect(page).toContain('admin?attendanceDayEditor');expect(page).not.toMatch(/AttendanceDayTypeFields[^\n]*statusText\[status\]/);
 });
});
