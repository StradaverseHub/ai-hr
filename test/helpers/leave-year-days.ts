/**
 * Leave fixture days derived through the HR date owner (lib/hr-date.ts for today, lib/hr-date-calendar.ts for the
 * arithmetic), so a leave suite cannot break on the calendar date it runs on. Nothing here names a date.
 *
 * A suite's leave year is the HR calendar year of today. An ordinary employee may apply only up to that year
 * (core/leave.ts LeaveYearNotOpenError; an administrator's override is the one way past it), and these fixtures set
 * no backdating limit, so every weekday of the leave year can be applied for, before today as well as after it. The
 * owner gives back only dates strictly after today (core/leave.ts cancelDateRefusal), and the chat offers to cancel
 * only leave that ends after today, so a give-back day is the one kind that must lie ahead; in the leave year's last
 * days it lies in the next leave year.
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
