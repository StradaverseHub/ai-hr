/** Employee Today's week (core/employee-today-reads.ts readOwnWeek) reads its approved leave and holiday calendar from ONE
 * calendar window statement (attendanceEmploymentRangePage `calendarWindow`, core/calendar-window-inputs.ts), so the week
 * across 31 December costs no more statements than any other week (owner decision, 1 December 2026: "Fix the read" — the
 * Home route read budget failed at 53 > 51 statements for the week of Monday 28 December 2026). The live holiday owner
 * reads per calendar year, which is what made that week dearer.
 *
 * Proves, on fixed, explicit weeks (no dependence on the real or a faked clock):
 *  - identical rows: the window path returns exactly the live owners' page for a week across the year end and a mid-year
 *    week, with the holiday and the full-day leave classified independently (a half-day leave is not an absence);
 *  - flat cost: the Today week across the year end sends exactly as many statements as the mid-year week, and never more
 *    than the live read of the same week. All names are invented. */
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import * as s from '../db/schema';
import type {SessionContext} from '../db/client';
import {hireEmployee} from '../core/org';
import {attendanceEmploymentRangePage} from '../packs/attendance/service';
import {readOwnWeek} from '../core/employee-today-reads';
import {parsePageQuery} from '../lib/pagination';
import {observeStatements} from './helpers/statement-observer';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';

/** Two symmetric Monday-to-Sunday weeks: two worked days, one full-day leave, one half-day leave and one holiday each. */
const WEEKS={
 yearEnd:{from:'2026-12-28',to:'2027-01-03',today:'2027-01-02',worked:['2026-12-28','2026-12-31'],leave:'2026-12-29',half:'2026-12-30',holiday:'2027-01-01'},
 midYear:{from:'2026-07-06',to:'2026-07-12',today:'2026-07-08',worked:['2026-07-06','2026-07-09'],leave:'2026-07-07',half:'2026-07-08',holiday:'2026-07-10'},
} as const;
let b:Base,ctx:SessionContext,employmentId:string;

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();ctx=adminCtx(b);
 ({employmentId}=await hireEmployee(ctx,{person:{fullName:'Fictional Today week',primaryEmail:randomUUID()+'@today-week.test'},companyId:b.companyId,
  departmentId:b.deptA,employmentType:'full_time',hiredOn:'2020-01-01'}));
 for(const week of Object.values(WEEKS)){
  await owner.db.insert(s.attendance).values(week.worked.map(attendanceDate=>({id:randomUUID(),tenantId:b.tenantId,employmentId,attendanceDate,
   checkInAt:'08:00',checkOutAt:'17:00',status:'present' as const,dayType:'workday' as const,workedMinutes:480,otMinutes:0})));
  await owner.db.insert(s.holiday).values({tenantId:b.tenantId,country:'MY',holidayDate:week.holiday,name:'Fictional holiday '+week.holiday});
  await owner.db.insert(s.leaveRequest).values([
   {tenantId:b.tenantId,employmentId,leaveTypeId:b.annualLeaveTypeId,startDate:week.leave,endDate:week.leave,days:'1',status:'approved' as const},
   {tenantId:b.tenantId,employmentId,leaveTypeId:b.annualLeaveTypeId,startDate:week.half,endDate:week.half,days:'0.5',durationType:'half_day_pm',status:'approved' as const},
  ]);
 }
});
afterAll(closeAll);

const page=(week:(typeof WEEKS)[keyof typeof WEEKS],calendarWindow:boolean)=>
 attendanceEmploymentRangePage(ctx,employmentId,week.from,week.to,parsePageQuery({page:'0',size:'25'}),{calendarWindow});

describe('Employee Today week on the calendar window',()=>{
 for(const [name,week] of Object.entries(WEEKS)){
  it(`returns the live owners' rows for the ${name} week`,async()=>{
   const live=await page(week,false),windowed=await page(week,true);
   expect(live.dayPage.map(row=>row.date)).toHaveLength(7);
   expect(windowed.dayPage).toEqual(live.dayPage);
   expect({total:windowed.total,pgState:windowed.pgState}).toEqual({total:live.total,pgState:live.pgState});
   const context=new Map(windowed.dayPage.map(row=>[row.date,row.context]));
   expect(context.get(week.holiday)).toBe('holiday');
   expect(context.get(week.leave)).toBe('on_leave');
   expect(context.get(week.half)).not.toBe('on_leave');
   expect(windowed.dayPage.filter(row=>row.workedMinutes===480).map(row=>row.date)).toEqual([...week.worked]);
  });
 }

 it('costs the year-end week exactly what a mid-year week costs, and never more than the live read',async()=>{
  const today=async(week:(typeof WEEKS)[keyof typeof WEEKS])=>{
   const {result,statements}=await observeStatements(()=>readOwnWeek(ctx,employmentId,week.today));
   expect(result.map(row=>row.date)).toEqual(Array.from({length:7},(_,i)=>new Date(Date.parse(week.from+'T00:00:00Z')+i*86400000).toISOString().slice(0,10)));
   return statements.length;
  };
  const yearEnd=await today(WEEKS.yearEnd),midYear=await today(WEEKS.midYear);
  const live=(await observeStatements(()=>page(WEEKS.yearEnd,false))).statements.length;
  console.log('TODAY_WEEK_STATEMENTS '+JSON.stringify({yearEnd,midYear,liveYearEnd:live}));
  expect(yearEnd).toBeGreaterThan(0);
  expect(yearEnd).toBe(midYear);
  expect(yearEnd).toBeLessThanOrEqual(live);
 });
});
