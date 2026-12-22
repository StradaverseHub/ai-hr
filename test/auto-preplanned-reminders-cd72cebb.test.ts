/**
 * Board cd72cebb (review, item 4) — an auto plan waiting for a decision is not a clock correction. An employee who forgot to
 * clock out is still told so, and still reminded before the payroll cut-off, while the plan for the same day waits; a clock
 * correction already sent still answers the day. The approver is looked up once per employee, however many of the
 * employee's plans wait. Real PostgreSQL, workflows, clockings and worker ticks; all names are invented.
 */
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import type {SessionContext} from '../db/client';

const lookups=vi.hoisted(()=>({calls:[] as string[]}));
vi.mock('../core/notifications',async original=>{
 const real=await original<typeof import('../core/notifications')>();
 return {...real,approverEmploymentsForKind:(...args:Parameters<typeof real.approverEmploymentsForKind>)=>{lookups.calls.push(`${args[1]}:${args[2]}`);return real.approverEmploymentsForKind(...args);}};
});

import {checkIn,requestAttendanceCorrection} from '../core/attendance';
import {pendingForCutOff} from '../core/loops/cut-off-reminders';
import {clockOutKey,detectMissedClockOuts} from '../core/loops/missed-clock-outs';
import {adminCtx,closeAll,migrateTestDb,resetDb,type Base} from './harness';
import {autoPlansOf,clockAt,datesOf,drain,groupAdmin,hireOn,MONDAY,reportsTo,seedAutoPreplannedBase,shiftOf,switchOn,WORKING_DAYS} from './helpers/auto-preplanned-fixture';

let b:Base,ctx:SessionContext;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async()=>{clockAt(MONDAY);await resetDb();b=await seedAutoPreplannedBase();ctx=groupAdmin(b);lookups.calls=[];});
afterEach(()=>{vi.useRealTimers();});

/** Three people planned on Monday: one forgot to clock out, one forgot and has already sent the correction, one is the manager. */
async function forgotten(){
 const shift=await shiftOf(b),manager=await hireOn(b,null,{name:'Fictional Manager'});
 const [forgot,corrected]=[await hireOn(b,shift,{name:'Fictional Forgot'}),await hireOn(b,shift,{name:'Fictional Corrected'})];
 await reportsTo(b,forgot.employmentId,manager.employmentId);
 await switchOn(ctx,shift);
 await drain(b);
 // Tuesday: Monday's clock-in is recorded for a day that has passed, because the database takes "today" from its own clock.
 clockAt('2027-02-02');
 for(const who of [forgot,corrected])await checkIn(adminCtx(b),{employmentId:who.employmentId,date:MONDAY,time:'08:00'});
 await requestAttendanceCorrection(adminCtx(b),{employmentId:corrected.employmentId,date:MONDAY,checkIn:'08:00',checkOut:'16:00',reason:'Forgot to clock out',requestKind:'incomplete_entry'});
 for(const who of [forgot,corrected])expect(datesOf(await autoPlansOf(who.employmentId),'pending')).toEqual(WORKING_DAYS);
 return {forgot,corrected,manager};
}

describe('a waiting auto plan never stands in for a clock correction',()=>{
 it('the missed clock-out card opens for the employee, and stays away from the one who already sent the correction',async()=>{
  const {forgot,corrected}=await forgotten();
  const {observations}=await detectMissedClockOuts(ctx,{companyIds:[b.companyId],today:'2027-02-02',tracked:[]});
  expect(observations.filter(row=>row.subjectKey===clockOutKey(forgot.employmentId,MONDAY))).toMatchObject([{state:'open',recipient:'employee',facts:{date:MONDAY,checkIn:'08:00',proposedCheckOut:'16:00'}}]);
  expect(observations.filter(row=>row.employmentId===corrected.employmentId)).toEqual([]);
 });

 it('the cut-off reminder counts the forgotten clocking, and looks the approver up once for eleven waiting plans',async()=>{
  const {forgot,corrected,manager}=await forgotten();
  const month={start:MONDAY,end:'2027-02-28'};
  lookups.calls=[];
  const counts=await pendingForCutOff(ctx,{companyId:b.companyId,today:'2027-02-02',types:['attendance'],windows:{salary:month,attendance:month,overtime:month,claim:month,leave:month}});
  expect(counts.get(forgot.employmentId)).toEqual({own:1,approvals:0});
  expect(counts.get(corrected.employmentId)?.own??0).toBe(0);
  expect(counts.get(manager.employmentId)?.approvals,'every waiting plan still counts').toBe(WORKING_DAYS.length);
  expect(lookups.calls.filter(call=>call===`${forgot.employmentId}:direct_manager`),'one lookup for the employee').toHaveLength(1);
 });
});
