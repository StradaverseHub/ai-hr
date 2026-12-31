/**
 * The pinned HR day must agree with the real (database) Kuala Lumpur day for the whole case.
 *
 * Alpha-staging gates 48086953319 and 48099498881 failed "replays a genuine activated sessionCharge"
 * (test/attendance-policy-storage-pricing.test.ts) at 16:01 UTC: the case pinned 2026-12-08 at 23:59:5x KL,
 * PostgreSQL rolled to 2026-12-09 mid-case, and its revision guard refused effective_from = day(1) =
 * 2026-12-09 with "Activate attendance policies on an explicit future date". No database here: the real
 * clock is injected, and "the database day" is todayInKualaLumpur() of that real clock.
 */
import {afterEach,describe,expect,it} from 'vitest';
import {todayInKualaLumpur} from '../lib/hr-date';
import {addCalendarDays} from '../lib/hr-date-calendar';
import {createPinnedHrDay,msBeforeSafeHrDayStart} from './helpers/pinned-hr-day';

/** A fake real clock that only moves when the helper sleeps. */
function realClockAt(iso:string){
 let t=Date.parse(iso);const sleeps:number[]=[];
 return {now:()=>new Date(t),sleep:async(ms:number)=>{sleeps.push(ms);t+=ms;},sleeps,at:()=>t};
}

const hrDay=createPinnedHrDay();
afterEach(()=>hrDay.release());

describe('pinned HR day across Kuala Lumpur midnight',()=>{
 it('pins immediately just after Kuala Lumpur midnight (16:30 UTC)',async()=>{
  const clock=realClockAt('2026-12-08T16:30:00Z');
  expect(await hrDay.pin(clock)).toBe('2026-12-09');
  expect(clock.sleeps).toEqual([]);
  expect(todayInKualaLumpur()).toBe('2026-12-09');
  expect(hrDay.day(1)).toBe('2026-12-10');
 });

 it('waits past midnight when a case could still be running at it (15:59:30 UTC)',async()=>{
  const clock=realClockAt('2026-12-08T15:59:30Z');
  // Before the fix this pinned 2026-12-08, so day(1) became the database's own today mid-case.
  expect(await hrDay.pin(clock)).toBe('2026-12-09');
  expect(clock.sleeps).toEqual([31_000]);
  expect(new Date(clock.at()).toISOString()).toBe('2026-12-08T16:00:01.000Z');
  expect(todayInKualaLumpur()).toBe('2026-12-09');
 });

 it('does not wait while the whole case budget fits before midnight (15:58 UTC)',async()=>{
  const clock=realClockAt('2026-12-08T15:58:00Z');
  expect(await hrDay.pin(clock)).toBe('2026-12-08');
  expect(clock.sleeps).toEqual([]);
 });

 it('scales the guard window to the longest case timeout',()=>{
  const at=new Date('2026-12-08T15:58:00Z');
  expect(msBeforeSafeHrDayStart(at,60_000)).toBe(0);
  expect(msBeforeSafeHrDayStart(at,120_000)).toBe(121_000);
  expect(createPinnedHrDay({longestCaseTimeoutMs:90_000}).hookTimeoutMs).toBeGreaterThan(120_000+30_000);
 });

 it('keeps the database day equal to the pinned day for every start time across midnight',async()=>{
  const budgetMs=60_000; // default hook + case timeouts
  for(let start=Date.parse('2026-12-08T15:57:00Z');start<=Date.parse('2026-12-08T16:03:00Z');start+=5_000){
   const clock=realClockAt(new Date(start).toISOString());
   const pinned=await hrDay.pin(clock);
   const caseStart=clock.at(),caseEnd=caseStart+budgetMs-1;
   expect(todayInKualaLumpur(new Date(caseStart)),new Date(start).toISOString()).toBe(pinned);
   expect(todayInKualaLumpur(new Date(caseEnd)),new Date(start).toISOString()).toBe(pinned);
   // The fixture's "future" policy date stays strictly after the database day for the whole case.
   expect(hrDay.day(1)>todayInKualaLumpur(new Date(caseEnd))).toBe(true);
   expect(hrDay.day(1)).toBe(addCalendarDays(pinned,1));
   hrDay.release();
  }
 });
});
