/** 274894d1, revision 2 — THE day type of one date. One function decides it, for every screen, rate and count.
 *
 * Two things can be true of one date: what the schedule says (a working day, a rest day, an off day) and what the calendar says (a
 * public holiday, a replacement public holiday). Only one of them counts. The other one is shown beside it and changes nothing.
 *
 * Callers bring the scheduled day from the schedule owner and the holidays of the date from core/holidays.ts (holidayDaysFor and its
 * siblings). They never put "holiday before rest day" in an order of their own: test/day-type-owner-274894d1.test.ts lists who asks and
 * fails when a copy appears. HR's own correction of a date (attendance_day_adjustment) is taken by the schedule owner and wins over this.
 *
 * Browser-safe: no import. */

/** What the schedule says about a date. A half day is a working day. */
export type ScheduledDay='work'|'rest'|'off';
/** The same, from the four kinds a working week states. */
export const scheduledDayOf=(kind:'full'|'half'|'off'|'rest'):ScheduledDay=>kind==='full'||kind==='half'?'work':kind;
/** What the calendar says about a date, for one employee. */
export type HolidayOnDay={
 /** A public holiday of the calendar falls on the date. */
 original:boolean;
 /** The replacement date every public holiday on the date was given; null while one of them has none. */
 movedTo:string|null;
 /** The date of the public holiday this date replaces; null when it replaces none. */
 replacementFor:string|null;
};
/** The day type that counts. */
export type DayUsed='workday'|'rest_day'|'off_day'|'public_holiday'|'replacement_holiday';
/** What is also true of the date, and changes nothing. */
export type DayAlso={kind:'workday'|'rest_day'|'off_day'}|{kind:'public_holiday';movedTo:string};
export type DayUse={used:DayUsed;also:DayAlso};
export type DayDecision={
 used:DayUsed;
 /** The day type attendance records and payroll pays: an off day is paid as a working day without normal hours. */
 dayType:'workday'|'rest_day'|'holiday';
 /** Null when the calendar says nothing about the date. */
 also:DayAlso|null;
};

const SCHEDULED={work:'workday',rest:'rest_day',off:'off_day'} as const satisfies Record<ScheduledDay,DayUsed>;
const RECORDED={workday:'workday',rest_day:'rest_day',off_day:'workday',public_holiday:'holiday',replacement_holiday:'holiday'} as const satisfies Record<DayUsed,DayDecision['dayType']>;

/** Which day type counts.
 *   rest day and public holiday, with its replacement date    the rest day; the public holiday is paid on the other date
 *   rest day and public holiday, without one                  the public holiday, so that nobody loses it
 *   working day or off day and public holiday                 the public holiday
 *   replacement public holiday                                the replacement public holiday
 *   otherwise                                                 what the schedule says */
export function decideDay(scheduled:ScheduledDay,holiday:HolidayOnDay):DayDecision{
 const own=SCHEDULED[scheduled],moved=scheduled==='rest'?holiday.movedTo:null;
 const as=(used:DayUsed,also:DayAlso|null):DayDecision=>({used,dayType:RECORDED[used],also});
 if(holiday.original&&!moved)return as('public_holiday',{kind:own});
 if(holiday.replacementFor)return as('replacement_holiday',{kind:own});
 return as(own,holiday.original&&moved?{kind:'public_holiday',movedTo:moved}:null);
}
/** The day type attendance records for the one that counts. */
export const recordedDayType=(used:DayUsed)=>RECORDED[used];
/** The two day types, to keep with a day that has both. */
export const dayUseOf=(decision:DayDecision):{dayUse?:DayUse}=>decision.also?{dayUse:{used:decision.used,also:decision.also}}:{};

/** The holidays of one employee over a window of dates, as `decideDay` needs them. */
export type HolidayDays={originals:ReadonlySet<string>;/** Public holiday date → its replacement date. */movedTo:ReadonlyMap<string,string>;/** Replacement date → public holiday date. */replacementFor:ReadonlyMap<string,string>};
export const NO_HOLIDAY_DAYS:HolidayDays={originals:new Set(),movedTo:new Map(),replacementFor:new Map()};
export const holidayOnDay=(days:HolidayDays,date:string):HolidayOnDay=>({original:days.originals.has(date),movedTo:days.movedTo.get(date)??null,replacementFor:days.replacementFor.get(date)??null});
/** Every date that is a public holiday or a replacement public holiday, whatever counts on it: no leave is taken on either, and nobody
 *  is absent on either. */
export const allHolidayDates=(days:HolidayDays):Set<string>=>new Set([...days.originals,...days.replacementFor.keys()]);
/** The calendar's public holidays and the employee's retained replacements, together. A public holiday has moved when the very holiday
 *  was given a date while it stood on this one: a date with another public holiday that has none, or a holiday HR moved since, has not. */
export function holidayDaysFrom(originals:readonly {id:string;date:string}[],moves:readonly {sourceHolidayId:string;sourceDate:string;replacementDate:string}[],window:{startDate:string;endDate:string}):HolidayDays{
 const given=new Map(moves.map(move=>[move.sourceHolidayId+'|'+move.sourceDate,move.replacementDate]));
 const movedTo=new Map<string,string>(),waiting=new Set<string>();
 for(const {id,date} of originals){const to=given.get(id+'|'+date);if(!to)waiting.add(date);else if(!movedTo.has(date)||to<movedTo.get(date)!)movedTo.set(date,to);}
 for(const date of waiting)movedTo.delete(date);
 return {originals:new Set(originals.map(row=>row.date)),movedTo,
  replacementFor:new Map(moves.filter(move=>move.replacementDate>=window.startDate&&move.replacementDate<=window.endDate).map(move=>[move.replacementDate,move.sourceDate]))};
}
