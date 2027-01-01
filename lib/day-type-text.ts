/** 274894d1, revision 2 — the two day types of a date in words: the one that counts, and the other one that is true of the date and
 *  changes nothing. The keys live in the `dayType` texts. Browser-safe; what counts is lib/day-type.ts's answer. */
import {formatDmy} from './date-display';
import type {DayAlso,DayUse,DayUsed} from './day-type';

type Key=`kinds.${DayUsed}`|'movedTo'|'withShift'|'reference';
/** The translator of `dayType`, on the server or in the browser. */
export type DayTypeTexts=(key:Key,values?:Record<string,string>)=>string;
/** "Rest day", "Replacement public holiday". */
export const dayUsedText=(t:DayTypeTexts,used:DayUsed)=>t(`kinds.${used}`);
/** "Public holiday, moved to 09-Nov-2026", "Working day, DAY". */
export function dayAlsoText(t:DayTypeTexts,also:DayAlso,shift?:string|null):string{
 if(also.kind==='public_holiday')return t('movedTo',{date:formatDmy(also.movedTo)});
 const day=t(`kinds.${also.kind}`);
 return also.kind==='workday'&&shift?t('withShift',{day,shift}):day;
}
/** The same, and that it changes nothing. Null when the date has one day type only. */
export const dayReferenceText=(t:DayTypeTexts,use:DayUse|undefined|null,shift?:string|null):string|null=>use?t('reference',{text:dayAlsoText(t,use.also,shift)}):null;
