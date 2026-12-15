/**
 * The leave fixture days (./helpers/leave-year-days) hold on every date a suite can run on: every day of this leave
 * year and the next, each passed as "today", weekends and the year's last days included. The sweep starts from the
 * HR date owner's today, so it names no date of its own.
 */
import {describe,expect,it} from 'vitest';
import {todayInKualaLumpur} from '../lib/hr-date';
import {addCalendarDays,calendarDaysBetween,isoWeekdayOf} from '../lib/hr-date-calendar';
import {bookableWeek,bookableWeekdays,giveBackWeekdays,leaveYearOf,leaveYearWeekdays,ledgerYears,weekdayFrom} from './helpers/leave-year-days';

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

 it('books a person\'s own days in today\'s leave year: ahead first, then today, then behind; today or later first',()=>{
  for(const today of sweep){
   const year=leaveYearOf(today),days=bookableWeekdays(36,{today});
   expect(new Set(days).size,today).toBe(36);
   expect(days.every(day=>isWeekday(day)&&leaveYearOf(day)===year),today).toBe(true);
   const ahead=days.filter(day=>day>today),onToday=days.filter(day=>day===today),behind=days.filter(day=>day<today);
   expect(days,today).toEqual([...ahead,...onToday,...behind]);
   expect(ahead,today).toEqual([...ahead].sort());
   expect(behind,today).toEqual([...behind].sort().reverse());
   // Today is offered once the year's later weekdays run out, and only on a weekday.
   expect(onToday.length,today).toBe(isWeekday(today)&&ahead.length<36?1:0);
   // The first day is the next weekday whenever the year has one after today (as the old "next weekday" fixtures
   // had), else today when it is a weekday.
   const left=sweep.filter(day=>day>=today&&leaveYearOf(day)===year&&isWeekday(day));
   if(left.length)expect(days[0],today).toBe(left.find(day=>day>today)??today);
   expect(bookableWeekdays(3,{today,except:[days[0]]}),today).toEqual(days.slice(1,4));
  }
 });

 it('books only days from today when asked, and refuses when the leave year has too few left',()=>{
  for(const today of sweep){
   const left=sweep.filter(day=>day>=today&&leaveYearOf(day)===leaveYearOf(today)&&isWeekday(day)).length;
   for(const count of [1,2]){
    if(left>=count)expect(bookableWeekdays(count,{today,fromToday:true}).every(day=>day>=today),today).toBe(true);
    else expect(()=>bookableWeekdays(count,{today,fromToday:true}),today).toThrow('remain in its leave year');
   }
  }
  // A year that ends on a weekend leaves no weekday from its last Saturday: the first such year from today's.
  let year=Number(leaveYearOf(todayInKualaLumpur()));
  while(isoWeekdayOf(`${year}-12-31`)!==7)year++;
  const saturday=`${year}-12-30`;
  expect(isoWeekdayOf(saturday)).toBe(6);
  expect(()=>bookableWeekdays(1,{today:saturday,fromToday:true})).toThrow('remain in its leave year');
  expect(bookableWeekdays(1,{today:saturday})).toEqual([weekdayFrom(saturday,-1)]);
 });

 it('books a Monday-based week of today\'s leave year: the first one after today, else the latest from today back',()=>{
  for(const today of sweep){
   const year=leaveYearOf(today),nextMonday=addCalendarDays(today,8-isoWeekdayOf(today));
   for(const length of [3,4]){
    const days=bookableWeek(length,{today});
    // Adjacent calendar days from a Monday, so no weekend inside, all in today's leave year.
    expect(days.map(isoWeekdayOf),today).toEqual([1,2,3,4].slice(0,length));
    expect(days.every((day,index)=>index===0||day===addCalendarDays(days[index-1],1)),today).toBe(true);
    expect(days.every(day=>leaveYearOf(day)===year),today).toBe(true);
    // Next week when it lies in the leave year; otherwise this week or an earlier one, never a later one.
    if(leaveYearOf(addCalendarDays(nextMonday,length-1))===year)expect(days[0],today).toBe(nextMonday);
    else expect(days[0]<=today,today).toBe(true);
    // A day to keep clear moves the week; the week found never holds it.
    const clear=bookableWeek(length,{today,except:[days[1]]});
    expect(clear.includes(days[1]),today).toBe(false);
    expect(clear.every(day=>leaveYearOf(day)===year)&&isoWeekdayOf(clear[0])===1,today).toBe(true);
   }
  }
  expect(()=>bookableWeek(6)).toThrow('1 to 5 weekdays');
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
