/** Board 274894d1 — the dates of the replacement public holiday tests. They are written for 2026 and 2027: 08 Nov 2026 is a Sunday.
 *
 * A rule may start on 1 January of last year at the earliest, so 01 Jan 2026 is a valid start until the end of 2027. From 2028 on every
 * written date moves on by whole weeks, as few as bring the start back into last year: its weekday stays, and it lands within a week of the
 * same date of the later year. Until then nothing moves. A case about the end of a month or of a year cannot move like that; it takes
 * MONTH_END, or a date made from YEAR. "Today" comes from the HR date owner. */
import {ALWAYS_ON_FROM,addHolidayDays} from '../../lib/holiday-replacement';
import {todayInKualaLumpur} from '../../lib/hr-date';

export function replacementDates(today:string){
 const lastYear=Number(today.slice(0,4))-1,weeks=Math.max(0,Math.ceil((Date.parse(`${lastYear}-01-01`)-Date.parse('2026-01-01'))/604_800_000));
 const on=(date:string)=>addHolidayDays(date,7*weeks),RULE_START=on('2026-01-01'),YEAR=RULE_START.slice(0,4),NEXT_YEAR=String(Number(YEAR)+1);
 // Every year has a month from February to September that ends on a Sunday; in 2026 it is May.
 const MONTH_END=[2,3,4,5,6,7,8,9].map(month=>new Date(Date.UTC(Number(YEAR),month,0))).find(day=>day.getUTCDay()===0)!.toISOString().slice(0,10);
 return {on,RULE_START,YEAR,NEXT_YEAR,MONTH_END};
}
/** `on`: a written date, as it stands or moved. MONTH_END: a Sunday that is the last day of its month (31 May 2026). */
export const {on,RULE_START,YEAR,NEXT_YEAR,MONTH_END}=replacementDates(todayInKualaLumpur());
export const daysAfter=addHolidayDays;
/** From when the rule is always on for an organisation that is set up today: 1 November 2026, or 1 January of last year once that is later. */
export const ALWAYS_ON=[ALWAYS_ON_FROM,`${Number(todayInKualaLumpur().slice(0,4))-1}-01-01`].sort()[1];
