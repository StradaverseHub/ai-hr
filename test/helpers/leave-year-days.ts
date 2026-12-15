/**
 * Leave fixture days derived through the HR date owner (lib/hr-date.ts for today, lib/hr-date-calendar.ts for the
 * arithmetic), so a leave suite cannot break on the calendar date it runs on. Nothing here names a date.
 *
 * A suite's leave year is the HR calendar year of today. An ordinary employee may apply only up to that year
 * (core/leave.ts LeaveYearNotOpenError; an administrator's override is the one way past it), and these fixtures set
 * no backdating limit, so every weekday of the leave year can be applied for, before today as well as after it. The
 * owner gives back only dates strictly after today (core/leave.ts cancelDateRefusal), and the chat offers to cancel
 * only leave that ends after today, so a give-back day is the one kind that must lie ahead; in the leave year's last
 * days it lies in the next leave year, so an administrator books it.
 */
import {todayInKualaLumpur} from '../../lib/hr-date';
import {addCalendarDays,isoWeekdayOf} from '../../lib/hr-date-calendar';

/** The leave year (yyyy) of an HR calendar day. */
export const leaveYearOf=(day:string):string=>day.slice(0,4);

/** The nearest weekday (Monday to Friday) strictly after (`step` 1) or before (`step` -1) a calendar day. */
export function weekdayFrom(day:string,step:1|-1):string{
 let next=addCalendarDays(day,step);
 while(isoWeekdayOf(next)>5)next=addCalendarDays(next,step);
 return next;
}

/**
 * `count` distinct weekdays of today's leave year, none of them today or in `except`: the weekdays after today first,
 * nearest first, then those before today, nearest first. A leave year has over 250 weekdays, so a fixture's count
 * fits on any date.
 */
export function leaveYearWeekdays(count:number,{today=todayInKualaLumpur(),except=[]}:{today?:string;except?:readonly string[]}={}):string[]{
 const year=leaveYearOf(today),days:string[]=[];
 for(let day=weekdayFrom(today,1);days.length<count&&leaveYearOf(day)===year;day=weekdayFrom(day,1))if(!except.includes(day))days.push(day);
 for(let day=weekdayFrom(today,-1);days.length<count;day=weekdayFrom(day,-1)){
  if(leaveYearOf(day)!==year)throw new Error(`The leave year of ${today} has fewer than ${count} weekdays.`);
  if(!except.includes(day))days.push(day);
 }
 return days;
}

/**
 * `count` distinct weekdays of today's leave year for a person's own applications, none in `except`: the weekdays
 * after today first, nearest first, then today when it is a weekday, then those before today, nearest first. The first
 * day is today or later whenever today's leave year has a weekday left, so a suite keeps the future day it had, and on
 * the year's last weekday it gets that day itself rather than the next leave year's first.
 *
 * `fromToday` is for an application that must not start before today: the old own-leave candidate refuses one
 * (core/assistant-actions/own-leave-candidate.ts), and the decision recommender calls one unusual. It never returns a
 * day before today, and throws when today's leave year has fewer than `count` weekdays from today, as in the last days
 * of a year that ends on a weekend, instead of returning a day the suite would be refused.
 */
export function bookableWeekdays(count:number,{today=todayInKualaLumpur(),except=[],fromToday=false}:{today?:string;except?:readonly string[];fromToday?:boolean}={}):string[]{
 const year=leaveYearOf(today),days:string[]=[],take=(day:string)=>{if(!except.includes(day))days.push(day);};
 for(let day=weekdayFrom(today,1);days.length<count&&leaveYearOf(day)===year;day=weekdayFrom(day,1))take(day);
 if(days.length<count&&isoWeekdayOf(today)<=5)take(today);
 if(days.length<count&&fromToday)throw new Error(`Only ${days.length} weekday(s) from ${today} remain in its leave year; the suite needs ${count}.`);
 for(let day=weekdayFrom(today,-1);days.length<count;day=weekdayFrom(day,-1)){
  if(leaveYearOf(day)!==year)throw new Error(`The leave year of ${today} has fewer than ${count} weekdays.`);
  take(day);
 }
 return days;
}

/**
 * `length` (1 to 5) adjacent weekdays from a Monday, for a person's own application over several days with no weekend
 * inside it: the first such week after today that lies in today's leave year with none of its days in `except`, else
 * the latest one that starts on or before today (in the leave year's last weeks, when the weeks ahead are next year's).
 */
export function bookableWeek(length:number,{today=todayInKualaLumpur(),except=[]}:{today?:string;except?:readonly string[]}={}):string[]{
 if(!Number.isInteger(length)||length<1||length>5)throw new Error(`A week has 1 to 5 weekdays, not ${length}.`);
 const year=leaveYearOf(today),week=(monday:string)=>Array.from({length},(_,index)=>addCalendarDays(monday,index));
 const fits=(days:string[])=>days.every(day=>leaveYearOf(day)===year&&!except.includes(day));
 let monday=addCalendarDays(today,8-isoWeekdayOf(today));
 for(;leaveYearOf(monday)===year;monday=addCalendarDays(monday,7))if(fits(week(monday)))return week(monday);
 for(monday=addCalendarDays(today,1-isoWeekdayOf(today));leaveYearOf(addCalendarDays(monday,4))>=year;monday=addCalendarDays(monday,-7))if(fits(week(monday)))return week(monday);
 throw new Error(`The leave year of ${today} has no week of ${length} weekdays clear of ${except.join(', ')}.`);
}

/** The first `count` weekdays after today: days a person can still give back. They may lie in the next leave year. */
export function giveBackWeekdays(count:number,today:string=todayInKualaLumpur()):string[]{
 const days=[weekdayFrom(today,1)];
 while(days.length<count)days.push(weekdayFrom(days[days.length-1],1));
 return days;
}

/** The leave years a fixture's days touch, each with the day its opening balance takes effect: today for today's
 * leave year (as these suites always have), the year's first day for a later one. */
export function ledgerYears(days:readonly string[],today:string=todayInKualaLumpur()):{year:string;effectiveOn:string}[]{
 return [...new Set(days.map(leaveYearOf))].map(year=>({year,effectiveOn:year===leaveYearOf(today)?today:`${year}-01-01`}));
}
