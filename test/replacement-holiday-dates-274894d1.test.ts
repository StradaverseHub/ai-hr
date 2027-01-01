/** Board 274894d1 — the written dates of the replacement public holiday tests stay valid in every later year: a rule may start on RULE_START,
 * weekdays and months are the written ones, and nothing moves while the written dates are still good. */
import {expect,it} from 'vitest';
import {daysAfter,replacementDates} from './helpers/replacement-holiday-dates';

const weekday=(date:string)=>new Date(date+'T00:00:00Z').getUTCDay();
it('nothing moves in 2026 and 2027',()=>{
 for(const today of ['2026-12-31','2027-01-01','2027-12-31']){
  const dates=replacementDates(today);
  expect({...dates,on:dates.on('2026-11-08')},today).toEqual({on:'2026-11-08',RULE_START:'2026-01-01',YEAR:'2026',NEXT_YEAR:'2027',MONTH_END:'2026-05-31'});
 }
});
it('from 2028 on a rule may start on the moved date, and weekday, month and year keep their meaning',()=>{
 expect(replacementDates('2028-01-01').on('2026-11-08')).toBe('2027-11-14');
 for(let year=2028;year<=2060;year++)for(const today of [`${year}-01-01`,`${year}-12-31`]){
  const {on,RULE_START,YEAR,NEXT_YEAR,MONTH_END}=replacementDates(today);
  expect(RULE_START>=`${year-1}-01-01`&&RULE_START<=`${year-1}-01-07`,`${today}: ${RULE_START}`).toBe(true);expect([YEAR,NEXT_YEAR]).toEqual([String(year-1),String(year)]);
  expect([weekday(MONTH_END),daysAfter(MONTH_END,1).slice(8),MONTH_END.slice(0,4)],MONTH_END).toEqual([0,'01',YEAR]);
  // The dates whose month or year a test names.
  for(const written of ['2026-11-08','2026-12-06','2026-12-15','2026-12-25','2027-01-03','2027-01-04','2027-01-15','2027-03-14','2027-05-03','2027-11-08','2027-11-15','2027-11-24']){
   const moved=on(written);expect(weekday(moved),moved).toBe(weekday(written));
   expect(moved.slice(0,7),`${written} on ${today}`).toBe(`${written.startsWith('2026')?YEAR:NEXT_YEAR}${written.slice(4,7)}`);
  }
 }
});
