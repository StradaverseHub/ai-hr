/** Board 274894d1 — scripts/recheck-replacement-holidays-before-start.ts: the one-time request for the check of the employees whose cases an
 * earlier build left under "HR decides", although no version of a rule covers the date. It queues them and does nothing else; the minute
 * runner settles the cases. Real database; all names are invented. */
import {eq} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import * as schema from '../db/schema';
import {adjustReplacementHoliday,reconcileReplacementHolidays} from '../core/holiday-replacements';
import {recheckReplacementHolidaysBeforeStart} from '../scripts/recheck-replacement-holidays-before-start';
import {sweepReplacementHolidayQueue} from '../scripts/replacement-holiday-sweep';
import {closeAll,migrateTestDb,owner,resetDb} from './harness';
import {AFTER,BEFORE,EARLY,FROM,NO_COMPANY,NO_SCHEDULE,asStored,brief,earlierCases,forgetCompany,leftOpen,recordedEmployee,records,scheduleUnknown,transferred,type EarlierCases} from './helpers/replacement-holiday-before-start';
import {publicHoliday,rosteredEmployee,secondCompany,storedCases,storedVersion} from './helpers/replacement-holiday-fixture';

let f:EarlierCases;
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{await resetDb();f=await earlierCases();});

describe('the script that asks for the check of the cases an earlier build left open',()=>{
 const queue=async(tenantId?:string)=>new Map((await owner.db.select().from(schema.replacementHolidayQueue).where(tenantId?eq(schema.replacementHolidayQueue.tenantId,tenantId):undefined)).map(row=>[row.employmentId,row]));
 /** Everybody was checked and is asked about again far in the future, as the minute runner leaves them. */
 const settled=()=>owner.db.update(schema.replacementHolidayQueue).set({requestedAt:new Date('2099-01-01T00:00:00Z'),claimedAt:null,claimedGeneration:null,lastError:null,reconciledAt:new Date(),individual:false});
 const rowCounts=async()=>(await owner.client`select (select count(*)::int from replacement_holiday) as cases,(select count(*)::int from replacement_holiday_revision) as revisions,(select count(*)::int from domain_event) as events`)[0];
 const recheck=(apply=false)=>recheckReplacementHolidaysBeforeStart(owner,{apply});

 it('counts, queues exactly those employees once, and nobody again: not while they wait, and not after the runner',async()=>{
  // Paid first, while nobody else is in the company.
  const paid=await recordedEmployee(f,'Fictional Badrul');await forgetCompany(paid);
  const own=await secondCompany(f.b,'Fictional Gamma Sdn Bhd');await storedVersion(f.b,{companyId:own.companyId,effectiveFrom:'2026-09-01'});
  const schedule=await scheduleUnknown(f,'Fictional Aina'),[here,there,third]=[await publicHoliday(f.b,EARLY,'Fictional Early'),await publicHoliday(f.b,EARLY,'Fictional Early',f.other.companyId),await publicHoliday(f.b,EARLY,'Fictional Early',own.companyId)];
  await leftOpen(paid,here,NO_COMPANY);await leftOpen(schedule,there,NO_SCHEDULE);
  // These stay with HR: the company of that time is missing and another one had a rule; the company itself had one.
  const between=(await rosteredEmployee(f.b,{shiftId:f.shiftId,name:'Fictional Chandra'})).employmentId;await transferred(f,between,'2026-09-15',FROM,own);await leftOpen(between,here,NO_COMPANY);
  const covered=await scheduleUnknown(f,'Fictional Dahlia',own);await leftOpen(covered,third,NO_SCHEDULE);
  // HR decided one, one was given under the company's rule, one waits for HR after the start, and one left before the day.
  const decided=await scheduleUnknown(f,'Fictional Esah');await leftOpen(decided,there,NO_SCHEDULE);await adjustReplacementHoliday(f.ctx,{allocationId:(await storedCases(decided))[0].id,date:null,reason:'Fictional: agreed with the employee.'});
  const given=(await rosteredEmployee(f.b,{shiftId:f.shiftId,name:'Fictional Farid',companyId:own.companyId,departmentId:own.departmentId})).employmentId;await reconcileReplacementHolidays(f.ctx,given);
  const later=await scheduleUnknown(f,'Fictional Guna');await leftOpen(later,await publicHoliday(f.b,AFTER,'Fictional Later',f.other.companyId),NO_SCHEDULE);
  const left=await scheduleUnknown(f,'Fictional Hana');await leftOpen(left,there,NO_SCHEDULE);await asStored(tx=>tx.update(schema.employment).set({terminatedOn:'2026-09-30'}).where(eq(schema.employment.id,left)));
  const kept={[between]:[[EARLY,'review',null,NO_COMPANY]],[covered]:[[EARLY,'review',null,NO_SCHEDULE]],[decided]:[[EARLY,'not_required',null,'manual_adjustment']],[given]:[[EARLY,'allocated','2026-10-05','public_holiday_on_rest']],[later]:[[AFTER,'review',null,NO_SCHEDULE]],[left]:[[EARLY,'review',null,NO_SCHEDULE]]};
  for(const [id,expected] of Object.entries(kept))expect(await brief(id)).toEqual(expected);
  // Another organisation, in which a version that is switched off covers the date.
  const g=await earlierCases();await storedVersion(g.b,{effectiveFrom:'2026-09-01',confirmed:false});
  const foreign=await scheduleUnknown(g,'Fictional Aina');await leftOpen(foreign,await publicHoliday(g.b,EARLY,'Fictional Early',g.other.companyId),NO_SCHEDULE);

  await settled();const before=await queue(),rows=await rowCounts(),paidRecords=await records(f.b.tenantId);
  const found={organisations:2,failed:0,undecided:6,settling:2,employees:2};
  expect(await recheck()).toEqual({apply:false,...found,waiting:0,queued:0});
  expect(await queue()).toEqual(before);expect(await rowCounts()).toEqual(rows);

  const started=Date.now();expect(await recheck(true)).toEqual({apply:true,...found,waiting:0,queued:2});
  const after=await queue(),asked=[...after.keys()].filter(id=>JSON.stringify(after.get(id))!==JSON.stringify(before.get(id)));
  expect(asked.sort()).toEqual([paid,schedule].sort());expect(await rowCounts()).toEqual(rows);expect(await queue(g.b.tenantId)).toEqual(new Map([...before].filter(([,row])=>row.tenantId===g.b.tenantId)));
  for(const id of asked){const {requestedAt,generation,...rest}=after.get(id)!,was=before.get(id)!;expect(requestedAt.getTime()).toBeLessThan(started+60_000);expect(generation).toBe(was.generation+1);expect({...was,...rest}).toEqual(was);}

  // While they wait, while the runner has them, and while a failure waits for its next try.
  for(const state of [{lastError:null},{claimedAt:new Date()},{claimedAt:null,requestedAt:new Date(Date.now()+15*60_000),lastError:'Fictional failure'}]){
   for(const id of asked)await owner.db.update(schema.replacementHolidayQueue).set(state).where(eq(schema.replacementHolidayQueue.employmentId,id));
   const waiting=await queue();expect(await recheck()).toEqual({apply:false,...found,waiting:2,queued:0});expect(await recheck(true)).toEqual({apply:true,...found,waiting:2,queued:0});expect(await queue()).toEqual(waiting);
  }

  for(const id of asked)await owner.db.update(schema.replacementHolidayQueue).set({requestedAt:new Date(Date.now()-1000),claimedAt:null,lastError:null}).where(eq(schema.replacementHolidayQueue.employmentId,id));
  expect(await sweepReplacementHolidayQueue(owner)).toMatchObject({processed:2,failed:0});
  for(const id of asked)expect((await brief(id))[0]).toEqual([EARLY,'review',null,BEFORE]);
  for(const [id,expected] of Object.entries({...kept,[foreign]:[[EARLY,'review',null,NO_SCHEDULE]]}))expect(await brief(id)).toEqual(expected);
  expect(await records(f.b.tenantId)).toEqual(paidRecords);
  const done=await queue(),nobody={organisations:2,failed:0,undecided:4,settling:0,employees:0,waiting:0,queued:0};
  expect(await recheck(true)).toEqual({apply:true,...nobody});expect(await queue()).toEqual(done);
 },120_000);
});
