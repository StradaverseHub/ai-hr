/** Board 274894d1, stage 2 — the question before a roster change is saved, and both saved together. One employee's days (the grid's cell and
 * the Edit screen) in one transaction; many employees through the background roster job, with one list and one confirm.
 *  - Nothing is written before Confirm: no roster row, no case, no event; the date that is asked about is the date that is stored.
 *  - A change of the answer between the two posts asks again; a second identical post writes nothing.
 *  - The digest is no permission: forged employees, dates and digests are refused or asked about like a first post.
 *  - A roster day away from every public holiday costs one more statement than before.
 * Dates: 08 Nov 2026 is a Sunday. */
import {eq} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {runBulkJobTick,type BulkJobHandler} from '../core/bulk-job-worker';
import {reconcileReplacementHolidays} from '../core/holiday-replacements';
import {setRestDay} from '../core/roster';
import {enqueueRosterAssignJob,enqueueRosterCopyJob,enqueueRosterGenerateJob,enqueueRosterImportJob,readRosterBulkJob} from '../core/roster-bulk-job';
import {rosterBulkJobHandler} from '../core/roster-bulk-worker';
import {NO_REPLACEMENT_CHANGE,RosterReplacementConfirmationNeeded,saveEmployeeRosterDays,type RosterSaveAnswer} from '../core/roster-replacement-holidays';
import type {RosterReplacementQuestion} from '../lib/roster-replacement';
import {checkIn,checkOut} from '../packs/attendance/service';
import {sweepReplacementHolidayQueue} from '../scripts/replacement-holiday-sweep';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {companyAdmin,employeeSession,publicHoliday,replacementBase,revisionCount,rosteredEmployee,saveRule,secondCompany,storedCases,weekShift} from './helpers/replacement-holiday-fixture';
import {on} from './helpers/replacement-holiday-dates';
import {observeStatements} from './helpers/statement-observer';

let b:Base,ctx:SessionContext;
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{await resetDb();b=await seedBase();ctx=adminCtx(b);await replacementBase(b);});

const SEVEN=[1,2,3,4,5,6,7];
const events=async()=>Number((await owner.client`select count(*)::int as n from domain_event where tenant_id=${b.tenantId}::uuid`)[0].n);
const cells=async(employmentId:string)=>(await owner.db.select().from(schema.rosterAssignment).where(eq(schema.rosterAssignment.employmentId,employmentId))).map(row=>[row.shiftDate,row.isRestDay?'rest':row.shiftId]).sort();
const brief=async(employmentId:string)=>(await storedCases(employmentId)).map(row=>[row.sourceDate,row.status,row.replacementDate]);
const everything=async(employmentId:string)=>({cells:await cells(employmentId),cases:await storedCases(employmentId),revisions:await revisionCount(employmentId),events:await events()});
const press=(employmentId:string,date:string,brush:string,confirmed?:string|null,who=ctx)=>saveEmployeeRosterDays(who,{employmentId,shiftDates:[date],brush,confirmed});
function asked(answer:RosterSaveAnswer):RosterReplacementQuestion{expect(answer.kind).toBe('confirm');return (answer as {question:RosterReplacementQuestion}).question;}
const lines=(question:RosterReplacementQuestion)=>[...question.rows,...question.notes].map(row=>[row.kind,row.holidayDate,row.from,row.to??row.proposed]);

describe('one employee',()=>{
 it('asks before a rest day on a public holiday, and Confirm saves both with the date that was shown',async()=>{
  await saveRule(b);const e=await rosteredEmployee(b,{shiftId:await weekShift(b,SEVEN),name:'Fictional Aina',code:'FX-1'}),id=e.employmentId;await publicHoliday(b,on('2026-11-08'),'Deepavali');
  const before=await everything(id);
  const question=asked(await press(id,on('2026-11-08'),'rest'));
  expect(question.rows).toEqual([{employmentId:id,name:'Fictional Aina',code:'FX-1',holidayId:expect.any(String),holidayName:'Deepavali',holidayDate:on('2026-11-08'),kind:'assign',from:null,to:on('2026-11-09'),proposed:null,reason:'public_holiday_on_rest',skipped:[]}]);
  expect(question.notes).toEqual([]);expect(await everything(id),'nothing before Confirm').toEqual(before);
  expect((await press(id,on('2026-11-08'),'rest',question.digest)).kind).toBe('saved');
  expect(await cells(id)).toEqual([[on('2026-11-08'),'rest']]);
  const [row]=await storedCases(id);expect(row).toMatchObject({status:'allocated',replacementDate:question.rows[0].to,sourceName:'Deepavali'});
  // The same press again (a double click, a repeated post) writes nothing.
  const after=await everything(id);
  expect((await press(id,on('2026-11-08'),'rest',question.digest)).kind).toBe('saved');expect(await everything(id)).toEqual(after);
  // The minute check afterwards finds everything as it should be.
  expect(await sweepReplacementHolidayQueue(owner)).toMatchObject({processed:1,changed:0,failed:0});
  expect(await reconcileReplacementHolidays(ctx,id)).toMatchObject({changed:0});
  expect(await everything(id)).toEqual(after);
 });
 it('names the days it passed over: a second public holiday and a rest day',async()=>{
  await saveRule(b);const id=(await rosteredEmployee(b,{shiftId:await weekShift(b,SEVEN)})).employmentId;await publicHoliday(b,on('2026-11-08'));await publicHoliday(b,on('2026-11-09'));
  await setRestDay(ctx,{employmentId:id,shiftDate:on('2026-11-10')});
  const question=asked(await press(id,on('2026-11-08'),'rest'));
  expect(question.rows[0]).toMatchObject({to:on('2026-11-11'),skipped:[{date:on('2026-11-09'),kind:'holiday'},{date:on('2026-11-10'),kind:'rest'}]});
  await press(id,on('2026-11-08'),'rest',question.digest);expect(await brief(id)).toEqual([[on('2026-11-08'),'allocated',on('2026-11-11')]]);
 });
 it('asks when a rest day falls on a replacement public holiday, when it goes again, and when the public holiday is worked after all',async()=>{
  await saveRule(b);const shiftId=await weekShift(b,SEVEN),id=(await rosteredEmployee(b,{shiftId})).employmentId;await publicHoliday(b,on('2026-11-08'));
  await press(id,on('2026-11-08'),'rest',asked(await press(id,on('2026-11-08'),'rest')).digest);
  const moved=asked(await press(id,on('2026-11-09'),'rest'));expect(lines(moved)).toEqual([['move',on('2026-11-08'),on('2026-11-09'),on('2026-11-10')]]);
  await press(id,on('2026-11-09'),'rest',moved.digest);expect(await brief(id)).toEqual([[on('2026-11-08'),'allocated',on('2026-11-10')]]);
  const back=asked(await press(id,on('2026-11-09'),'clear'));expect(lines(back)).toEqual([['move',on('2026-11-08'),on('2026-11-10'),on('2026-11-09')]]);
  await press(id,on('2026-11-09'),'clear',back.digest);expect(await brief(id)).toEqual([[on('2026-11-08'),'allocated',on('2026-11-09')]]);
  const taken=asked(await press(id,on('2026-11-08'),shiftId));expect(lines(taken)).toEqual([['takeBack',on('2026-11-08'),on('2026-11-09'),null]]);
  await press(id,on('2026-11-08'),shiftId,taken.digest);expect(await brief(id)).toEqual([[on('2026-11-08'),'not_required',null]]);
 });
 it('asks again when the answer changed between the two posts, and saves nothing until then',async()=>{
  await saveRule(b);const id=(await rosteredEmployee(b,{shiftId:await weekShift(b,SEVEN)})).employmentId;const holiday=await publicHoliday(b,on('2026-11-08'));
  const first=asked(await press(id,on('2026-11-08'),'rest'));await publicHoliday(b,on('2026-11-09'));
  const before=await everything(id),second=asked(await press(id,on('2026-11-08'),'rest',first.digest));
  expect(second).toMatchObject({changed:true});expect(lines(second)).toEqual([['assign',on('2026-11-08'),null,on('2026-11-10')]]);expect(await everything(id)).toEqual(before);
  // The holiday is gone altogether: that is said too, instead of saving what nobody confirmed.
  await owner.client`delete from holiday where id=${holiday.id}::uuid`;
  const third=asked(await press(id,on('2026-11-08'),'rest',second.digest));expect(third).toMatchObject({changed:true,rows:[]});expect(await everything(id)).toEqual(before);
  expect((await press(id,on('2026-11-08'),'rest',third.digest)).kind).toBe('saved');expect(await cells(id)).toEqual([[on('2026-11-08'),'rest']]);
 });
 it('two HR users press Confirm at the same time: written once',async()=>{
  await saveRule(b);const id=(await rosteredEmployee(b,{shiftId:await weekShift(b,SEVEN)})).employmentId;await publicHoliday(b,on('2026-11-08'));
  const {digest}=asked(await press(id,on('2026-11-08'),'rest'));
  const answers=await Promise.all([press(id,on('2026-11-08'),'rest',digest),press(id,on('2026-11-08'),'rest',digest)]);
  expect(answers.map(answer=>answer.kind)).toEqual(['saved','saved']);expect(await revisionCount(id)).toBe(1);
  expect(Number((await owner.client`select count(*)::int as n from domain_event where event_type='roster.rest-day.set'`)[0].n)).toBe(1);
 });
 // A case is opened for this year and later. In January the roster of the year before is still corrected: the reason is said, and no case is opened.
 it.each([[on('2026-12-15'),[[on('2026-11-08'),'review',null]]],[on('2027-01-15'),[]]] as const)('does not hold the rest day back when no rule is on, and says why, on %s',async(today,stored)=>{
  const id=(await rosteredEmployee(b,{shiftId:await weekShift(b,SEVEN)})).employmentId;await publicHoliday(b,on('2026-11-08'));
  vi.useFakeTimers({toFake:['Date'],now:new Date(today+'T04:00:00Z')});
  try{
   expect(await press(id,on('2026-11-08'),'rest')).toMatchObject({kind:'saved',rows:[],notes:[{kind:'review',holidayDate:on('2026-11-08'),to:null,reason:'policy_unconfirmed'}]});
   expect(await cells(id)).toEqual([[on('2026-11-08'),'rest']]);expect(await brief(id)).toEqual(stored);
   // Pressed again: nothing new to say.
   expect(await press(id,on('2026-11-08'),'rest')).toMatchObject({kind:'saved',notes:[]});
  }finally{vi.useRealTimers();}
 });
 it('does not hold the rest day back when payroll or attendance holds the day, or when the holiday is tentative',async()=>{
  await publicHoliday(b,on('2026-11-08'));
  await saveRule(b);const other=(await rosteredEmployee(b,{shiftId:await weekShift(b,SEVEN)})).employmentId;
  await checkIn(ctx,{employmentId:other,date:on('2026-11-09'),time:'09:00'});await checkOut(ctx,{employmentId:other,date:on('2026-11-09'),time:'18:00'});
  expect(await press(other,on('2026-11-08'),'rest')).toMatchObject({kind:'saved',notes:[{kind:'review',proposed:on('2026-11-09'),to:null,reason:'recorded_attendance'}]});
  await owner.db.insert(schema.holiday).values({tenantId:b.tenantId,country:'MY',companyId:b.companyId,holidayDate:on('2026-12-13'),name:'Fictional tentative',tentative:true});
  expect(await press(other,on('2026-12-13'),'rest')).toMatchObject({kind:'saved',notes:[{kind:'review',reason:'source_unconfirmed'}]});
 });
 it('does not ask about what the minute check would settle anyway',async()=>{
  const id=(await rosteredEmployee(b,{shiftId:await weekShift(b)})).employmentId;await publicHoliday(b,on('2026-11-08'));await saveRule(b);
  // 08 Nov is a rest day already and the check has not reached this employee. The day pressed has nothing to do with it.
  expect(await press(id,on('2026-11-11'),'rest')).toEqual({kind:'saved',rows:[],notes:[]});
  expect(await brief(id)).toEqual([]);
  await sweepReplacementHolidayQueue(owner);expect(await brief(id)).toEqual([[on('2026-11-08'),'allocated',on('2026-11-09')]]);
 });
 it('only asks when it is asked to, and answers a past date with an empty question',async()=>{
  await saveRule(b);const id=(await rosteredEmployee(b,{shiftId:await weekShift(b,SEVEN)})).employmentId;await publicHoliday(b,on('2026-11-08'));
  const plain=await saveEmployeeRosterDays(ctx,{employmentId:id,shiftDates:[on('2026-10-14')],brush:'rest',ask:true});
  expect(asked(plain)).toEqual({rows:[],notes:[],digest:NO_REPLACEMENT_CHANGE,employees:1});expect(await cells(id)).toEqual([]);
  expect((await press(id,on('2026-10-14'),'rest',NO_REPLACEMENT_CHANGE)).kind).toBe('saved');
  expect(asked(await saveEmployeeRosterDays(ctx,{employmentId:id,shiftDates:[on('2026-11-08')],brush:'rest',ask:true})).rows).toHaveLength(1);
  expect(await cells(id)).toEqual([[on('2026-10-14'),'rest']]);
 });
 it('the Edit screen saves all ticked dates and their replacement public holidays, or none of them',async()=>{
  await saveRule(b);const id=(await rosteredEmployee(b,{shiftId:await weekShift(b,SEVEN)})).employmentId;await publicHoliday(b,on('2026-11-08'));await publicHoliday(b,on('2026-11-15'));
  const dates=[on('2026-11-08'),on('2026-11-15'),on('2026-11-16')],save=(confirmed?:string)=>saveEmployeeRosterDays(ctx,{employmentId:id,shiftDates:dates,brush:'rest',confirmed});
  const question=asked(await save());expect(lines(question)).toEqual([['assign',on('2026-11-08'),null,on('2026-11-09')],['assign',on('2026-11-15'),null,on('2026-11-17')]]);expect(await cells(id)).toEqual([]);
  expect((await save(question.digest)).kind).toBe('saved');expect(await cells(id)).toEqual(dates.map(date=>[date,'rest']));
  expect(await brief(id)).toEqual([[on('2026-11-08'),'allocated',on('2026-11-09')],[on('2026-11-15'),'allocated',on('2026-11-17')]]);
 });
 it('refuses everybody who does not administer the employee, whatever they post',async()=>{
  await saveRule(b);const other=await secondCompany(b),shiftId=await weekShift(b,SEVEN),e=await rosteredEmployee(b,{shiftId}),id=e.employmentId;await publicHoliday(b,on('2026-11-08'));
  const {digest}=asked(await press(id,on('2026-11-08'),'rest')),before=await everything(id),foreign=await companyAdmin(b,other.companyId);
  for(const confirmed of [undefined,digest])await expect(press(id,on('2026-11-08'),'rest',confirmed,foreign)).rejects.toThrow('unavailable in your company scope');
  await expect(press(id,on('2026-11-08'),'rest',digest,await employeeSession(b,e))).rejects.toThrow();
  await expect(press(id,on('2026-11-08'),'rest',digest,{...ctx,roles:['manager'],grants:[{role:'manager',companyId:null}]})).rejects.toThrow();
  // A digest of another date, or an invented one, is an answer to another question.
  await publicHoliday(b,on('2026-11-22'));
  expect(asked(await press(id,on('2026-11-22'),'rest',digest))).toMatchObject({changed:true,rows:[{holidayDate:on('2026-11-22')}]});
  expect(asked(await press(id,on('2026-11-08'),'rest','0'.repeat(64)))).toMatchObject({changed:true});
  expect(await cells(id)).toEqual(before.cells);expect(await storedCases(id)).toEqual(before.cases);
 });
 it('a day away from every public holiday costs one statement more than the plain writer',async()=>{
  await saveRule(b);const id=(await rosteredEmployee(b,{shiftId:await weekShift(b,SEVEN)})).employmentId;await publicHoliday(b,on('2026-11-08'));
  const plain=await observeStatements(()=>setRestDay(ctx,{employmentId:id,shiftDate:on('2026-11-18')})),saved=await observeStatements(()=>press(id,on('2026-11-19'),'rest'));
  expect(saved.statements.length).toBe(plain.statements.length+1);
  const question=await observeStatements(()=>press(id,on('2026-11-08'),'rest')),confirmed=await observeStatements(()=>press(id,on('2026-11-08'),'rest',asked(question.result).digest));
  console.log('ROSTER_PRESS_274894D1 '+JSON.stringify({plain:{statements:plain.statements.length,ms:Math.round(plain.ms)},awayFromHolidays:{statements:saved.statements.length,ms:Math.round(saved.ms)},
   question:{statements:question.statements.length,ms:Math.round(question.ms)},confirm:{statements:confirmed.statements.length,ms:Math.round(confirmed.ms)}}));
  expect(question.statements.map(s=>s.sql).join('\n')).not.toMatch(/for (update|share)|pg_advisory|insert into|update /i);
 });
});

describe('many employees, through the background roster job',()=>{
 const handlers:BulkJobHandler[]=[{...rosterBulkJobHandler,chunkBudgetMs:1,maxStepsPerChunk:2}];
 async function run(id:string){
  for(let i=0;i<2000;i++){
   const [row]=await owner.client<{state:string;notified:boolean}[]>`select state,notified_at is not null as notified from bulk_job where id=${id}::uuid`;
   if(['completed','failed','cancelled'].includes(row.state)&&row.notified)return readRosterBulkJob(ctx,id);
   if(!await runBulkJobTick(owner.client,{handlers}))await new Promise(resolve=>setTimeout(resolve,20));
  }
  throw new Error('roster job did not finish');
 }
 const refusal=async(work:Promise<unknown>)=>work.then(()=>{throw new Error('queued without a question');},(error:unknown)=>{if(!(error instanceof RosterReplacementConfirmationNeeded))throw error;return error.question;});
 const jobs=async()=>Number((await owner.client`select count(*)::int as n from bulk_job`)[0].n);
 async function team(n=3,pattern=SEVEN){
  await saveRule(b);const shiftId=await weekShift(b,pattern),people:string[]=[];
  for(let i=0;i<n;i++)people.push((await rosteredEmployee(b,{shiftId,name:`Fictional Worker ${i+1}`,code:`FX-${i+1}`})).employmentId);
  return {shiftId,people};
 }
 it('asks once with everybody in one list, queues nothing before, and settles after the last roster row',async()=>{
  const {people}=await team();await publicHoliday(b,on('2026-11-08'),'Deepavali');await setRestDay(ctx,{employmentId:people[1],shiftDate:on('2026-11-09')});
  await checkIn(ctx,{employmentId:people[2],date:on('2026-11-09'),time:'09:00'});await checkOut(ctx,{employmentId:people[2],date:on('2026-11-09'),time:'18:00'});
  const input={companyId:b.companyId,employmentIds:people,shiftDates:[on('2026-11-08')],brush:'rest'};
  const question=await refusal(enqueueRosterAssignJob(ctx,input));expect(await jobs()).toBe(0);
  expect(question.rows.map(row=>[row.code,row.kind,row.to,row.skipped.map(day=>day.date)])).toEqual([['FX-1','assign',on('2026-11-09'),[]],['FX-2','assign',on('2026-11-10'),[on('2026-11-09')]]]);
  expect(question.notes.map(row=>[row.code,row.proposed,row.reason])).toEqual([['FX-3',on('2026-11-09'),'recorded_attendance']]);
  await refusal(enqueueRosterAssignJob(ctx,{...input,replacement:{confirmed:'forged'}}));expect(await jobs()).toBe(0);
  const job=await run((await enqueueRosterAssignJob(ctx,{...input,replacement:{confirmed:question.digest}})).id);
  expect(job).toMatchObject({state:'completed',replacements:{saved:2,review:1,differing:[],differingTotal:0,later:0}});
  for(const id of people)expect((await cells(id))[0]).toEqual([on('2026-11-08'),'rest']);
  expect([await brief(people[0]),await brief(people[1]),await brief(people[2])]).toEqual([[[on('2026-11-08'),'allocated',on('2026-11-09')]],[[on('2026-11-08'),'allocated',on('2026-11-10')]],[[on('2026-11-08'),'review',null]]]);
 });
 it('saves the date that is right when it runs, and names the employees who got another one than the list said',async()=>{
  const {people}=await team();await publicHoliday(b,on('2026-11-08'));
  const input={companyId:b.companyId,employmentIds:people,shiftDates:[on('2026-11-08')],brush:'rest'},{digest}=await refusal(enqueueRosterAssignJob(ctx,input));
  const queued=await enqueueRosterAssignJob(ctx,{...input,replacement:{confirmed:digest}});
  await setRestDay(ctx,{employmentId:people[1],shiftDate:on('2026-11-09')});
  expect((await run(queued.id)).replacements).toEqual({saved:2,review:0,differing:[{name:'Fictional Worker 2',code:'FX-2',holidayDate:on('2026-11-08'),confirmed:on('2026-11-09'),saved:on('2026-11-10')}],differingTotal:1,later:0});
  expect(await brief(people[1])).toEqual([[on('2026-11-08'),'allocated',on('2026-11-10')]]);
 });
 it('Generate, Copy and Upload ask the same question and save the same dates',async()=>{
  const {shiftId,people}=await team(2);const six=await weekShift(b);await publicHoliday(b,on('2026-11-08'));await publicHoliday(b,on('2026-12-06'));await publicHoliday(b,on('2027-01-03'));
  const generate={companyId:b.companyId,input:{shiftId:six,employmentIds:people,from:on('2026-11-02'),to:on('2026-11-15')}},first=await refusal(enqueueRosterGenerateJob(ctx,generate));
  expect(first.rows.map(row=>[row.code,row.holidayDate,row.to])).toEqual([['FX-1',on('2026-11-08'),on('2026-11-09')],['FX-2',on('2026-11-08'),on('2026-11-09')]]);
  expect((await run((await enqueueRosterGenerateJob(ctx,{...generate,replacement:{confirmed:first.digest}})).id)).replacements).toMatchObject({saved:2,differing:[]});
  const copy={companyId:b.companyId,employmentIds:people,sourceFrom:on('2026-11-02'),sourceTo:on('2026-11-15'),targetFrom:on('2026-11-30')},second=await refusal(enqueueRosterCopyJob(ctx,copy));
  expect(second.rows.map(row=>[row.code,row.holidayDate,row.to])).toEqual([['FX-1',on('2026-12-06'),on('2026-12-07')],['FX-2',on('2026-12-06'),on('2026-12-07')]]);
  expect((await run((await enqueueRosterCopyJob(ctx,{...copy,replacement:{confirmed:second.digest}})).id)).replacements).toMatchObject({saved:2});
  const upload={companyId:b.companyId,month:on('2027-01-03').slice(0,7),fileName:'january.csv',csvText:`employee_no,name,${on('2027-01-03')},${on('2027-01-04')}\nFX-1,x,RD,RD\nFX-2,x,RD,\n`},third=await refusal(enqueueRosterImportJob(ctx,upload));
  expect(third.rows.map(row=>[row.code,row.to])).toEqual([['FX-1',on('2027-01-05')],['FX-2',on('2027-01-04')]]);
  const done=await run((await enqueueRosterImportJob(ctx,{...upload,replacement:{confirmed:third.digest}})).id);
  expect(done).toMatchObject({state:'completed',importResult:{committed:true},replacements:{saved:2}});
  expect(await brief(people[0])).toEqual([[on('2026-11-08'),'allocated',on('2026-11-09')],[on('2026-12-06'),'allocated',on('2026-12-07')],[on('2027-01-03'),'allocated',on('2027-01-05')]]);
  // Working that Sunday after all, for both: taken back in one step.
  const back={companyId:b.companyId,employmentIds:people,shiftDates:[on('2027-01-03')],brush:shiftId},taken=await refusal(enqueueRosterAssignJob(ctx,back));
  expect(taken.rows.map(row=>row.kind)).toEqual(['takeBack','takeBack']);
  await run((await enqueueRosterAssignJob(ctx,{...back,replacement:{confirmed:taken.digest}})).id);
  for(const id of people)expect((await brief(id)).at(-1)).toEqual([on('2027-01-03'),'not_required',null]);
 });
 it('queues without a question, and without extra steps, when no public holiday moves; and refuses a list with a foreign employee',async()=>{
  const {people}=await team(2);await publicHoliday(b,on('2026-11-08'));
  const queued=await enqueueRosterAssignJob(ctx,{companyId:b.companyId,employmentIds:people,shiftDates:[on('2026-10-14'),on('2026-10-15')],brush:'rest'});
  expect((await run(queued.id)).replacements).toBeNull();
  expect(Number((await owner.client`select count(*)::int as n from bulk_job_step where kind='replacements'`)[0].n)).toBe(0);
  const other=await secondCompany(b),foreign=(await rosteredEmployee(b,{shiftId:await weekShift(b,SEVEN),...other})).employmentId;
  await expect(enqueueRosterAssignJob(await companyAdmin(b,b.companyId),{employmentIds:[...people,foreign],shiftDates:[on('2026-11-08')],brush:'rest'})).rejects.toThrow('unavailable in your company scope');
 });
});
