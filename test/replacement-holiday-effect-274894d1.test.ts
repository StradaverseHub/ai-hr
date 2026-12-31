/** Board 274894d1, stage 3 — the effect of a rule before it is saved, and saving it only with that effect.
 *  - Both ways to choose the rest days, per year, from one job that writes nothing and locks nothing.
 *  - When a rule is already on: what the new choice takes back and moves, not only what it gives.
 *  - The save is refused without the effect of the very same choice, against the rules as they are now, by the same person, today.
 *  - A company's own rule, the way back to the rule for all companies, and switching off, which only says how many days stay.
 * Dates: in November 2026 the 7th is a Saturday and the 8th a Sunday. */
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {BULK_JOB_HANDLERS} from '../core/bulk-job-handlers';
import {runBulkJobTick} from '../core/bulk-job-worker';
import {bulkJobLaneOf} from '../core/bulk-job-lanes';
import {REPLACEMENT_EFFECT_JOB,replacementEffectJobHandler} from '../core/replacement-holiday-effect-job';
import {ReplacementRuleRefused,replacementDaysThatStay,replacementRuleView,saveReplacementRule,startReplacementEffect,type ReplacementRuleRefusal} from '../core/replacement-holiday-rule';
import {setRestDay} from '../core/roster';
import {BULK_JOB_NOTICES} from '../lib/bulk-job';
import {EMPTY_EFFECT_YEAR,effectHeadlineYear,type ReplacementRuleChoice} from '../lib/replacement-holiday-rule';
import {checkIn,checkOut} from '../packs/attendance/service';
import {sweepReplacementHolidayQueue} from '../scripts/replacement-holiday-sweep';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {companyAdmin,employeeSession,publicHoliday,replacementBase,rosteredEmployee,saveRule,secondCompany,storedCases,weekShift} from './helpers/replacement-holiday-fixture';
import {NEXT_YEAR,RULE_START,YEAR,on} from './helpers/replacement-holiday-dates';

let b:Base,ctx:SessionContext;
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{await resetDb();b=await seedBase();ctx=adminCtx(b);await replacementBase(b);});

async function finish(id:string){
 for(let i=0;i<500;i++){
  const [row]=await owner.client<{state:string;error:string|null}[]>`select state,error from bulk_job where id=${id}::uuid`;
  if(['completed','failed','cancelled'].includes(row.state))return row;
  if(!await runBulkJobTick(owner.client,{handlers:[replacementEffectJobHandler]}))await new Promise(resolve=>setTimeout(resolve,20));
 }
 throw new Error('effect job did not finish');
}
const all=(over:Partial<ReplacementRuleChoice>={}):ReplacementRuleChoice=>({companyId:null,action:'on',effectiveFrom:RULE_START,...over});
async function effect(choice:ReplacementRuleChoice,who=ctx){const {jobId}=await startReplacementEffect(who,choice);expect(await finish(jobId)).toEqual({state:'completed',error:null});return {jobId,view:(await replacementRuleView(who))!};}
const refusal=(work:Promise<unknown>):Promise<ReplacementRuleRefusal|'saved'>=>work.then(()=>'saved' as const,(error:unknown)=>{if(error instanceof ReplacementRuleRefused)return error.reason;throw error;});
const written=async()=>(await owner.client`select (select count(*) from replacement_holiday)::int as cases,(select count(*) from replacement_holiday_policy)::int as rules,(select count(*) from replacement_holiday_revision)::int as revisions,
 (select count(*) from domain_event where event_type like 'holiday.replacement%')::int as events`)[0];
const year=(over:Partial<typeof EMPTY_EFFECT_YEAR>)=>({...EMPTY_EFFECT_YEAR,...over});

describe('the effect',()=>{
 it('counts employees and days for both choices of rest day, per year, and writes nothing',async()=>{
  // Five days a week: Saturday and Sunday are rest days. Six days a week: only Sunday.
  const five=await weekShift(b,[1,2,3,4,5]),six=await weekShift(b);
  for(const shiftId of [five,five,six])await rosteredEmployee(b,{shiftId});
  await publicHoliday(b,on('2026-11-07'));await publicHoliday(b,on('2026-11-08'));await publicHoliday(b,on('2027-05-01'));await publicHoliday(b,on('2027-05-03'));
  await owner.client`delete from replacement_holiday_queue`;
  const before=await written(),{view}=await effect(all());
  expect(view.effect).toMatchObject({active:false,state:'completed',percent:100,employees:3,current:true,choice:all()});
  expect(view.effect!.result!.modes).toEqual({
   // 2026: the Saturday for two employees and the Sunday for all three. 2027: 1 May is a Saturday; 3 May a Monday that is worked.
   scheduled_rest:{[YEAR]:year({employees:3,days:5,given:5}),[NEXT_YEAR]:year({employees:2,days:2,given:2})},
   last_weekly_rest:{[YEAR]:year({employees:3,days:3,given:3})},
  });
  expect(effectHeadlineYear(view.effect!.result!.modes,`${YEAR}-12-31`)).toBe(NEXT_YEAR);expect(effectHeadlineYear(view.effect!.result!.modes,`${NEXT_YEAR}-01-05`)).toBe(NEXT_YEAR);
  expect(await written()).toEqual(before);expect((await owner.client`select count(*)::int as n from replacement_holiday_queue`)[0].n).toBe(0);
 });
 it('says what stays with HR, and on which new days somebody has leave',async()=>{
  const shiftId=await weekShift(b),[held,away]=[await rosteredEmployee(b,{shiftId}),await rosteredEmployee(b,{shiftId})];await publicHoliday(b,on('2026-11-08'));
  await checkIn(ctx,{employmentId:held.employmentId,date:on('2026-11-09'),time:'09:00'});await checkOut(ctx,{employmentId:held.employmentId,date:on('2026-11-09'),time:'18:00'});
  const [type]=await owner.db.insert(schema.leaveType).values({tenantId:b.tenantId,name:'Fictional Annual Leave',code:'FXAL',counting:'working_days'}).returning();
  await owner.db.insert(schema.leaveRequest).values({tenantId:b.tenantId,employmentId:away.employmentId,leaveTypeId:type.id,startDate:on('2026-11-09'),endDate:on('2026-11-10'),days:'2',status:'approved'});
  const {view}=await effect(all());
  expect(view.effect!.result!.modes.scheduled_rest![YEAR]).toEqual(year({employees:1,days:1,given:1,review:1,leave:1}));
 });
 it('when a rule is on: names what the new choice takes back and moves',async()=>{
  const five=await rosteredEmployee(b,{shiftId:await weekShift(b,[1,2,3,4,5])});await publicHoliday(b,on('2026-11-07'));await publicHoliday(b,on('2026-11-08'));
  await saveRule(b);await sweepReplacementHolidayQueue(owner);
  expect((await storedCases(five.employmentId)).map(row=>row.replacementDate)).toEqual([on('2026-11-09'),on('2026-11-10')]);
  const {view}=await effect(all({effectiveFrom:on('2026-02-01')}));
  // Every rest day again: nothing changes. Only the last one: the Saturday's day goes, and the Sunday's comes a day earlier.
  expect(view.effect!.result!.modes.scheduled_rest![YEAR]).toEqual(year({employees:1,days:2}));
  expect(view.effect!.result!.modes.last_weekly_rest![YEAR]).toEqual(year({employees:1,days:1,moved:1,takenBack:1}));
 });
 it('leaves out the companies with a rule of their own, and works for one company alone',async()=>{
  const other=await secondCompany(b),shiftId=await weekShift(b);await rosteredEmployee(b,{shiftId});await rosteredEmployee(b,{shiftId,...other});
  await publicHoliday(b,on('2026-11-08'));await publicHoliday(b,on('2026-11-08'),'Fictional Holiday',other.companyId);
  await saveRule(b,{companyId:other.companyId,confirmed:false});
  expect((await effect(all())).view.effect!.result!.modes.scheduled_rest![YEAR]).toEqual(year({employees:1,days:1,given:1}));
  const own=await effect(all({companyId:other.companyId,effectiveFrom:on('2026-02-01')}),await companyAdmin(b,other.companyId));
  expect(own.view.effect!.employees).toBe(1);expect(own.view.effect!.result!.modes.scheduled_rest![YEAR]).toEqual(year({employees:1,days:1,given:1}));
  expect(own.view.mayEditAll).toBe(false);
 });
 it('is a known kind of the background service: handler, lane and notice',()=>{
  expect(BULK_JOB_HANDLERS.filter(handler=>handler.kind===REPLACEMENT_EFFECT_JOB)).toEqual([replacementEffectJobHandler]);
  expect(bulkJobLaneOf(REPLACEMENT_EFFECT_JOB)).toBe('default');expect(BULK_JOB_NOTICES[REPLACEMENT_EFFECT_JOB]).toEqual({messages:'replacementHolidayEffect',linkPath:'/admin/holidays/replacements'});
 });
});

describe('saving the rule',()=>{
 it('needs the effect of the same choice, against the rules as they are now, by the same person',async()=>{
  const e=await rosteredEmployee(b,{shiftId:await weekShift(b)});await publicHoliday(b,on('2026-11-08'));
  const {jobId}=await effect(all());
  expect(await refusal(saveReplacementRule(ctx,{...all(),restMode:'scheduled_rest'}))).toBe('effect');
  expect(await refusal(saveReplacementRule(ctx,{...all(),restMode:'scheduled_rest',jobId:'00000000-0000-4000-8000-000000000001'}))).toBe('effect');
  expect(await refusal(saveReplacementRule(ctx,{...all({effectiveFrom:on('2026-02-01')}),restMode:'scheduled_rest',jobId}))).toBe('effect');
  expect(await refusal(saveReplacementRule(ctx,{...all({companyId:b.companyId}),restMode:'scheduled_rest',jobId}))).toBe('effect');
  expect(await refusal(saveReplacementRule(await companyAdmin(b,b.companyId),{...all({companyId:b.companyId}),restMode:'scheduled_rest',jobId}))).toBe('effect');
  // More than a day old: rosters and holidays have changed since.
  await owner.client`update bulk_job set finished_at=now()-interval '25 hours' where id=${jobId}::uuid`;
  expect(await refusal(saveReplacementRule(ctx,{...all(),restMode:'scheduled_rest',jobId}))).toBe('effect');
  await owner.client`update bulk_job set finished_at=now() where id=${jobId}::uuid`;
  expect(await written()).toMatchObject({rules:0,cases:0});
  expect(await refusal(saveReplacementRule(ctx,{...all(),restMode:'scheduled_rest',jobId}))).toBe('saved');
  await sweepReplacementHolidayQueue(owner);expect((await storedCases(e.employmentId)).map(row=>row.replacementDate)).toEqual([on('2026-11-09')]);
  const view=(await replacementRuleView(ctx))!;
  expect(view).toMatchObject({mayEditAll:true,organisation:{current:{effectiveFrom:RULE_START,confirmed:true,restMode:'scheduled_rest'},next:null},own:[],effect:{current:false},progress:{failed:0,attention:[]}});
  expect(view.progress.checked).toBe(view.progress.employees);expect(view.progress.employees).toBeGreaterThan(0);
  // The same effect does not save a second rule, and a saved version is never overwritten.
  expect(await refusal(saveReplacementRule(ctx,{...all(),restMode:'last_weekly_rest',jobId}))).toBe('laterThanSaved');
 });
 it('an effect worked out before another rule was saved is out of date',async()=>{
  const {jobId}=await effect(all());await saveRule(b,{companyId:b.companyId});
  expect((await replacementRuleView(ctx))!.effect).toMatchObject({current:false});
  expect(await refusal(saveReplacementRule(ctx,{...all(),restMode:'scheduled_rest',jobId}))).toBe('effect');
 });
 it('refuses who may not set it, and dates out of range',async()=>{
  const e=await rosteredEmployee(b,{shiftId:await weekShift(b)}),company=await companyAdmin(b,b.companyId),other=await secondCompany(b);
  for(const who of [await employeeSession(b,e),{...ctx,roles:['manager'],grants:[{role:'manager',companyId:null}]} as SessionContext]){
   expect(await refusal(startReplacementEffect(who,all()))).toBe('notAllowed');expect(await refusal(saveReplacementRule(who,all({action:'off'})))).toBe('notAllowed');
   expect(await replacementRuleView(who)).toBeNull();
  }
  for(const choice of [all(),all({companyId:other.companyId})]){
   expect(await refusal(startReplacementEffect(company,choice))).toBe('notAllowed');expect(await refusal(saveReplacementRule(company,{...choice,action:'off'}))).toBe('notAllowed');
   expect(await refusal(replacementDaysThatStay(company,{companyId:choice.companyId,from:on('2026-11-01')}))).toBe('notAllowed');
  }
  for(const effectiveFrom of ['2024-12-31','2099-01-01',`${YEAR}-02-30`,''])expect(await refusal(startReplacementEffect(ctx,all({effectiveFrom})))).toBe('date');
  expect(await refusal(startReplacementEffect(ctx,all({action:'follow'})))).toBe('companyOnly');expect(await refusal(startReplacementEffect(ctx,all({action:'off'})))).toBe('effect');
 });
 it('switches off from a date: says how many days stay, keeps them, and gives nothing new',async()=>{
  const shiftId=await weekShift(b,[1,2,3,4,5,6,7]),other=await secondCompany(b),e=await rosteredEmployee(b,{shiftId});await rosteredEmployee(b,{shiftId,...other});
  expect(await refusal(saveReplacementRule(ctx,all({action:'off'})))).toBe('nothingToSwitchOff');
  for(const date of [on('2026-10-04'),on('2026-11-08'),on('2026-12-06')]){await publicHoliday(b,date);await publicHoliday(b,date,'Fictional Holiday',other.companyId);}
  for(const {id} of await owner.db.select({id:schema.employment.id}).from(schema.employment))for(const shiftDate of [on('2026-10-04'),on('2026-11-08')])await setRestDay(ctx,{employmentId:id,shiftDate});
  await saveRule(b);await saveRule(b,{companyId:other.companyId});await sweepReplacementHolidayQueue(owner);
  const perCompany=(await owner.client`select company_id,count(*)::int as n from replacement_holiday where status='allocated' and source_date>=${on('2026-11-01')} group by 1`),count=(id:string)=>Number(perCompany.find(row=>row.company_id===id)?.n??0);
  expect(count(b.companyId)).toBeGreaterThan(0);expect(count(other.companyId)).toBe(1);
  // The rule for all companies does not reach the company with its own.
  expect(await replacementDaysThatStay(ctx,{companyId:null,from:on('2026-11-01')})).toBe(count(b.companyId));
  expect(await replacementDaysThatStay(ctx,{companyId:other.companyId,from:on('2026-11-01')})).toBe(1);
  const before=await storedCases(e.employmentId);
  await saveReplacementRule(ctx,all({action:'off',effectiveFrom:on('2026-11-01')}));
  await setRestDay(ctx,{employmentId:e.employmentId,shiftDate:on('2026-12-06')});await sweepReplacementHolidayQueue(owner);
  const after=await storedCases(e.employmentId);expect(after.slice(0,2)).toEqual(before);
  expect(after[2]).toMatchObject({sourceDate:on('2026-12-06'),status:'review',replacementDate:null,reason:'policy_unconfirmed'});
  expect((await replacementRuleView(ctx))!).toMatchObject({organisation:{current:{confirmed:false,effectiveFrom:on('2026-11-01')}},own:[{companyId:other.companyId,state:{current:{confirmed:true}}}]});
 });
 it('gives a company the way back to the rule for all companies, with its effect',async()=>{
  const e=await rosteredEmployee(b,{shiftId:await weekShift(b)});await publicHoliday(b,on('2026-11-08'));await saveRule(b);await saveRule(b,{companyId:b.companyId,confirmed:false});await sweepReplacementHolidayQueue(owner);
  expect((await replacementRuleView(ctx))!.own).toMatchObject([{companyId:b.companyId,state:{current:{confirmed:false}}}]);
  const back=all({companyId:b.companyId,action:'follow',effectiveFrom:on('2026-02-01')}),{jobId,view}=await effect(back);
  expect(view.effect!.result!.modes).toEqual({follow:{[YEAR]:year({employees:1,days:1,given:1})}});
  await saveReplacementRule(ctx,{...back,jobId});await sweepReplacementHolidayQueue(owner);
  expect((await storedCases(e.employmentId)).map(row=>row.replacementDate)).toEqual([on('2026-11-09')]);
  expect((await replacementRuleView(ctx))!.own).toEqual([]);
 });
});
