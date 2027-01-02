/** Board 274894d1 — a public holiday before the date from which public holidays move needs no decision of HR, also when nobody can say
 * what the schedule or the company of that time was. An earlier build left such cases under "HR decides"; each is settled when its
 * employee is checked again. What had a rule on that date, and what HR decided, stays. Real database. */
import {eq} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import * as schema from '../db/schema';
import {adjustReplacementHoliday,reconcileReplacementHolidays} from '../core/holiday-replacements';
import {replacementCaseHistory,replacementCasesPage} from '../core/replacement-holiday-cases';
import type {ReplacementResultFilter} from '../lib/replacement-holiday-list';
import {closeAll,migrateTestDb,owner,resetDb} from './harness';
import {AFTER,BEFORE,EARLY,FROM,NO_COMPANY,NO_SCHEDULE,asStored,brief,earlierCases,forgetCompany,leftOpen,recordedEmployee,records,scheduleUnknown,transferred,type EarlierCases} from './helpers/replacement-holiday-before-start';
import {publicHoliday,revisionCount,rosteredEmployee,storedCases,storedVersion} from './helpers/replacement-holiday-fixture';

let f:EarlierCases;
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{await resetDb();f=await earlierCases();});
const check=(employmentId:string)=>reconcileReplacementHolidays(f.ctx,employmentId);
const listed=async(result?:ReplacementResultFilter)=>(await replacementCasesPage(f.ctx,{companyIds:null,result},{size:25,limit:25,last:false,exactCount:false})).rows.map(row=>[row.name,row.sourceDate,row.result,row.reason]);

describe('before the start, and the schedule or the company of that time is not known',()=>{
 it('the case says Not required; the public holiday of the same employee after the start is still HR\u2019s',async()=>{
  const schedule=await scheduleUnknown(f,'Fictional Aina'),company=(await rosteredEmployee(f.b,{shiftId:f.shiftId,name:'Fictional Badrul'})).employmentId;await forgetCompany(company);
  for(const [id,companyId,reason] of [[schedule,f.other.companyId,NO_SCHEDULE],[company,f.b.companyId,NO_COMPANY]] as const){
   const early=await publicHoliday(f.b,EARLY,'Fictional Early',companyId);await publicHoliday(f.b,AFTER,'Fictional Later',companyId);await leftOpen(id,early,reason);
  }
  await check(schedule);await check(company);
  const none=[['Fictional Aina',EARLY,'none',BEFORE],['Fictional Badrul',EARLY,'none',BEFORE]],hr=[['Fictional Aina',AFTER,'hr',NO_SCHEDULE],['Fictional Badrul',AFTER,'hr',NO_COMPANY]];
  expect(await listed()).toEqual([...none,...hr]);expect(await listed('none')).toEqual(none);expect(await listed('hr')).toEqual(hr);expect(await listed('waiting')).toEqual([]);
 });
 it('the history keeps what the case said before; attendance, leave and pay are not touched; checked again, nothing is written',async()=>{
  const employmentId=await recordedEmployee(f);await forgetCompany(employmentId);await leftOpen(employmentId,await publicHoliday(f.b,EARLY),NO_COMPANY);
  const [{id}]=await storedCases(employmentId),before=await records(f.b.tenantId);
  expect(await check(employmentId)).toMatchObject({changed:1});
  expect((await replacementCaseHistory(f.ctx,id))!.entries.map(entry=>[entry.sourceDate,entry.from,entry.to,entry.result,entry.reason])).toEqual([[EARLY,null,null,'none',BEFORE]]);
  const [revision]=await owner.db.select().from(schema.replacementHolidayRevision).where(eq(schema.replacementHolidayRevision.allocationId,id));
  expect(revision.snapshot).toMatchObject({before:{status:'review',reason:NO_COMPANY},after:{status:'review',reason:BEFORE}});
  expect(await check(employmentId)).toMatchObject({changed:0});expect(await revisionCount(employmentId)).toBe(1);
  expect(await records(f.b.tenantId)).toEqual(before);
 },60_000);
});

describe('what had a rule on that date, and what HR decided, stays',()=>{
 it.each([['the organisation\u2019s, switched on',false,true],['the organisation\u2019s, switched off',false,false],['the company\u2019s own, switched on',true,true]] as const)('a version from 1 October (%s): HR decides, as before',async(_,own,confirmed)=>{
  await storedVersion(f.b,{effectiveFrom:'2026-10-01',confirmed,companyId:own?f.other.companyId:null});
  const employmentId=await scheduleUnknown(f);await leftOpen(employmentId,await publicHoliday(f.b,EARLY,'Fictional Early',f.other.companyId),NO_SCHEDULE);
  await check(employmentId);expect(await listed()).toEqual([['Fictional Employee',EARLY,'hr',NO_SCHEDULE]]);
 });
 it('a day that was given under the earlier rule',async()=>{
  await storedVersion(f.b,{effectiveFrom:'2026-10-01'});const {employmentId}=await rosteredEmployee(f.b,{shiftId:f.shiftId});await publicHoliday(f.b,EARLY);
  for(let n=0;n<2;n++){await check(employmentId);expect(await brief(employmentId)).toEqual([[EARLY,'allocated','2026-10-05','public_holiday_on_rest']]);}
 });
 it('HR\u2019s decision on a date that no version covers',async()=>{
  const employmentId=await scheduleUnknown(f);await leftOpen(employmentId,await publicHoliday(f.b,EARLY,'Fictional Early',f.other.companyId),NO_SCHEDULE);
  await adjustReplacementHoliday(f.ctx,{allocationId:(await storedCases(employmentId))[0].id,date:null,reason:'Fictional: agreed with the employee.'});
  await check(employmentId);expect(await brief(employmentId)).toEqual([[EARLY,'not_required',null,'manual_adjustment']]);
 });
 it('the company of that time is missing: HR decides when a company the employee was in had a rule of its own, and not otherwise',async()=>{
  const {employmentId}=await rosteredEmployee(f.b,{shiftId:f.shiftId});await transferred(f,employmentId,'2026-09-15',FROM);
  await leftOpen(employmentId,await publicHoliday(f.b,EARLY),NO_COMPANY);
  await storedVersion(f.b,{companyId:f.other.companyId,effectiveFrom:'2026-09-01'});await check(employmentId);
  expect(await listed()).toEqual([['Fictional Employee',EARLY,'hr',NO_COMPANY]]);
  await asStored(tx=>tx.delete(schema.replacementHolidayPolicy).where(eq(schema.replacementHolidayPolicy.companyId,f.other.companyId)));await check(employmentId);
  expect(await listed()).toEqual([['Fictional Employee',EARLY,'none',BEFORE]]);
 });
});
