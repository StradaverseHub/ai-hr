/**
 * The leave fixture days (./helpers/leave-year-days) hold on every date a suite can run on: every day of this leave
 * year and the next, each passed as "today", weekends and the year's last days included. The sweep starts from the
 * HR date owner's today, so it names no date of its own.
 */
import {describe,expect,it} from 'vitest';
import {todayInKualaLumpur} from '../lib/hr-date';
import {addCalendarDays,calendarDaysBetween,isoWeekdayOf} from '../lib/hr-date-calendar';
import {giveBackWeekdays,leaveYearOf,leaveYearWeekdays,ledgerYears,weekdayFrom} from './helpers/leave-year-days';

const first=`${leaveYearOf(todayInKualaLumpur())}-01-01`;
const sweep=Array.from({length:calendarDaysBetween(first,`${Number(first.slice(0,4))+2}-01-01`)},(_,index)=>addCalendarDays(first,index));
const isWeekday=(day:string)=>isoWeekdayOf(day)<=5;

describe('leave fixture days on every date',()=>{
 it('sweeps two whole leave years, weekends and year ends included',()=>{
  expect(sweep.length).toBeGreaterThanOrEqual(730);
  expect(sweep.filter(day=>day.endsWith('-12-31'))).toHaveLength(2);
  expect(new Set(sweep.map(isoWeekdayOf))).toEqual(new Set([1,2,3,4,5,6,7]));
 });

 it('gives the largest fixture (36) distinct weekdays of today\'s leave year, ahead first, never today or an excepted day',()=>{
  for(const today of sweep){
   const giveBack=giveBackWeekdays(3,today),days=leaveYearWeekdays(36,{today,except:giveBack});
   expect(new Set(days).size,today).toBe(36);
   expect(days.every(day=>isWeekday(day)&&leaveYearOf(day)===leaveYearOf(today)&&day!==today&&!giveBack.includes(day)),today).toBe(true);
   // The days after today come first, nearest first; then the days before it, nearest first.
   const ahead=days.filter(day=>day>today),behind=days.filter(day=>day<today);
   expect(days,today).toEqual([...ahead,...behind]);
   expect(ahead,today).toEqual([...ahead].sort());
   expect(behind,today).toEqual([...behind].sort().reverse());
  }
 });

 it('gives back only weekdays strictly after today, consecutive, and books a later leave year only at the year\'s end',()=>{
  for(const today of sweep){
   const giveBack=giveBackWeekdays(3,today);
   expect(giveBack[0],today).toBe(weekdayFrom(today,1));
   expect(giveBack.every((day,index)=>isWeekday(day)&&day>today&&(index===0||day===weekdayFrom(giveBack[index-1],1))),today).toBe(true);
   // A give-back day is in a later leave year only in the year's last week.
   if(giveBack.some(day=>leaveYearOf(day)>leaveYearOf(today)))expect(today.slice(5),today).toMatch(/^12-(2[4-9]|3[01])$/);
  }
 });

 it('opens a balance in each leave year the days touch: today\'s from today, a later one from its first day',()=>{
  const today=todayInKualaLumpur(),later=`${Number(leaveYearOf(today))+1}-01-05`;
  expect(ledgerYears([today,today,later],today)).toEqual([{year:leaveYearOf(today),effectiveOn:today},{year:leaveYearOf(later),effectiveOn:`${leaveYearOf(later)}-01-01`}]);
 });
});
