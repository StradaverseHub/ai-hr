/** Board 274894d1 — the list of the page "Replacement public holidays", the history of a case, and what the page's two actions answer to a
 * post, whoever sends it and whatever it carries. Real database. Dates: 08 Nov 2026 and 14 Mar 2027 are Sundays. */
import {randomUUID} from 'node:crypto';
import {eq} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {runBulkJobTick} from '../core/bulk-job-worker';
import {adjustReplacementHoliday} from '../core/holiday-replacements';
import {replacementCaseHistory,replacementCasesPage,type ReplacementCaseQuery} from '../core/replacement-holiday-cases';
import {replacementEffectJobHandler} from '../core/replacement-holiday-effect-job';
import {replacementRuleView} from '../core/replacement-holiday-rule';
import {setCompensation} from '../core/comp';
import {setRestDay} from '../core/roster';
import {formatDmy} from '../lib/date-display';
import {checkIn,checkOut} from '../packs/attendance/service';
import {createBatch,generatePayslips} from '../packs/payroll/service';
import {sweepReplacementHolidayQueue} from '../scripts/replacement-holiday-sweep';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {companyAdmin,employeeSession,publicHoliday,replacementBase,revisionCount,rosteredEmployee,saveRule,secondCompany,storedCases,weekShift} from './helpers/replacement-holiday-fixture';
import {MONTH_END,NEXT_YEAR,YEAR,daysAfter,on} from './helpers/replacement-holiday-dates';

let session:SessionContext;
vi.mock('../lib/session',async original=>({...(await original<typeof import('../lib/session')>()),getSession:async()=>session}));
vi.mock('next-intl/server',async()=>{
 const {createTranslator}=await import('next-intl'),{default:messages}=await import('../messages/en.json');
 return {getLocale:async()=>'en',getTranslations:async(namespace?:string)=>createTranslator({locale:'en',messages:messages as never,namespace:namespace as never})};
});
import {adjustReplacementAction,saveReplacementPolicyAction} from '../app/admin/holidays/replacements/actions';

let b:Base,admin:SessionContext,shiftId:string;
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{await resetDb();b=await seedBase();session=admin=adminCtx(b);await replacementBase(b);shiftId=await weekShift(b);});

const ALL={size:25 as const,limit:25,last:false,exactCount:false};
const page=(query:Partial<ReplacementCaseQuery>={},at:Partial<Parameters<typeof replacementCasesPage>[2]>={},who=admin)=>replacementCasesPage(who,{companyIds:null,...query},{...ALL,...at});
const names=async(...asked:Parameters<typeof page>)=>(await page(...asked)).rows.map(row=>row.name);
const person=(name:string,code:string,over:object={})=>rosteredEmployee(b,{shiftId,name,code,...over});
const leaveType=async()=>(await owner.db.insert(schema.leaveType).values({tenantId:b.tenantId,name:'Fictional Annual Leave',code:'FXAL',counting:'working_days'}).returning())[0].id;
const leave=async(employmentId:string,leaveTypeId:string,startDate:string,endDate:string,status:'approved'|'pending')=>(await owner.db.insert(schema.leaveRequest).values({tenantId:b.tenantId,employmentId,leaveTypeId,startDate,endDate,days:'1',status}).returning())[0].id;
const form=(values:Record<string,string>)=>{const data=new FormData();for(const [key,value] of Object.entries(values))data.set(key,value);return data;};
const ISO=/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;

/** Four results in two companies, in the order of the list. */
async function fourCases(){
 const other=await secondCompany(b);
 const aina=await person('Fictional Aina','FX-0001'),badrul=await person('Fictional Badrul','FX-0002'),chandra=await person('Fictional Chandra','FX-0003'),dahlia=await person('Fictional Dahlia','FX-0004',other);
 await publicHoliday(b,on('2026-11-08'),'Deepavali');
 await owner.db.insert(schema.holiday).values({tenantId:b.tenantId,country:'MY',companyId:other.companyId,holidayDate:on('2027-03-14'),name:'Hari Raya Aidilfitri',tentative:true});
 await setRestDay(admin,{employmentId:badrul.employmentId,shiftDate:on('2026-11-09')});
 await checkIn(admin,{employmentId:chandra.employmentId,date:on('2026-11-09'),time:'09:00'});await checkOut(admin,{employmentId:chandra.employmentId,date:on('2026-11-09'),time:'18:00'});
 await saveRule(b);
 return {aina,badrul,chandra,dahlia,other};
}
const check=async()=>expect(await sweepReplacementHolidayQueue(owner)).toMatchObject({failed:0});

describe('the list',()=>{
 it('shows for each public holiday on a rest day which day was given, what is open, and why',async()=>{
  await fourCases();await check();
  const {rows,total,...ends}=await page();
  expect(ends).toEqual({hasPrev:false,hasNext:false,anchorFound:true});expect(total).toEqual({count:4,capped:false});
  expect(rows.map(row=>[row.name,row.code,row.sourceDate,row.sourceName,row.replacementDate,row.proposedDate,row.result,row.reason,row.skipped])).toEqual([
   ['Fictional Aina','FX-0001',on('2026-11-08'),'Deepavali',on('2026-11-09'),null,'assigned','public_holiday_on_rest',[]],
   ['Fictional Badrul','FX-0002',on('2026-11-08'),'Deepavali',on('2026-11-10'),null,'assigned','public_holiday_on_rest',[{date:on('2026-11-09'),kind:'rest'}]],
   ['Fictional Chandra','FX-0003',on('2026-11-08'),'Deepavali',null,on('2026-11-09'),'hr','recorded_attendance',[]],
   ['Fictional Dahlia','FX-0004',on('2027-03-14'),'Hari Raya Aidilfitri',null,null,'waiting','source_unconfirmed',[]]]);
  for(const row of rows){expect(row.at).toMatch(ISO);expect(row).toMatchObject({manual:false,manualReason:null,movedTo:null,ruleOff:false,leave:[]});}
  // The moment a day was given stays the same when a later check changes nothing; an open case shows its last check.
  await owner.client`update replacement_holiday_queue set requested_at=now()`;await check();
  const again=(await page()).rows;expect(again.slice(0,2).map(row=>row.at)).toEqual(rows.slice(0,2).map(row=>row.at));expect(again[2].at>rows[2].at).toBe(true);
 });
 it('searches by name and Employee ID, and filters by company, result and year',async()=>{
  const {other}=await fourCases();await check();
  expect(await names({search:'BADR'})).toEqual(['Fictional Badrul']);expect(await names({search:'fx-0003'})).toEqual(['Fictional Chandra']);
  // Signs that mean something in a pattern are letters like any other here.
  expect(await names({search:'%'})).toEqual([]);expect(await names({search:"'; --"})).toEqual([]);
  expect(await names({companyIds:[other.companyId]})).toEqual(['Fictional Dahlia']);
  for(const [result,found] of [['assigned',['Fictional Aina','Fictional Badrul']],['hr',['Fictional Chandra']],['waiting',['Fictional Dahlia']],['none',[]],['leave',[]]] as const)expect(await names({result}),result).toEqual(found);
  expect(await names({year:NEXT_YEAR})).toEqual(['Fictional Dahlia']);expect(await names({year:YEAR,result:'assigned',search:'aina'})).toEqual(['Fictional Aina']);
  expect((await page({result:'assigned'})).total).toEqual({count:2,capped:false});
 });
 it('goes forward, back and to the end without a row twice or left out',async()=>{
  await fourCases();await check();const two={limit:2};
  const first=await page({},two),ids=(await page()).rows.map(row=>row.id);
  expect([first.rows.map(row=>row.id),first.hasPrev,first.hasNext,first.total.count]).toEqual([ids.slice(0,2),false,true,4]);
  const second=await page({},{...two,after:ids[1]});expect([second.rows.map(row=>row.id),second.hasPrev,second.hasNext]).toEqual([ids.slice(2),true,false]);
  const back=await page({},{...two,before:ids[2]});expect([back.rows.map(row=>row.id),back.hasPrev,back.hasNext]).toEqual([ids.slice(0,2),false,true]);
  const last=await page({},{limit:3,last:true});expect([last.rows.map(row=>row.id),last.hasPrev,last.hasNext]).toEqual([ids.slice(1),true,false]);
  // The row of the address is gone: the list starts again and says so.
  const lost=await page({},{...two,after:randomUUID()});expect([lost.rows.map(row=>row.id),lost.anchorFound]).toEqual([ids.slice(0,2),false]);
 });
 it('gives an administrator of one company its employees only, and nobody else anything',async()=>{
  const {aina,other}=await fourCases();await check();
  const there=await companyAdmin(b,other.companyId),own=await employeeSession(b,aina),[case1]=await storedCases(aina.employmentId);
  expect(await names({},{},there)).toEqual(['Fictional Dahlia']);
  // The company of the address, or the search, opens nothing: the employees are those of the caller.
  expect(await names({companyIds:[b.companyId]},{},there)).toEqual([]);expect(await names({search:'aina'},{},there)).toEqual([]);
  expect((await page({},{},there)).total.count).toBe(1);
  expect(await names({},{},own)).toEqual([]);expect(await names({},{},{...admin,roles:['manager'],grants:[{role:'manager',companyId:null}]})).toEqual([]);
  const stranger=adminCtx(await seedBase());expect(await names({},{},stranger)).toEqual([]);
  for(const who of [there,own,stranger])expect(await replacementCaseHistory(who,case1.id)).toBeNull();
  expect(await replacementCaseHistory(admin,randomUUID())).toBeNull();expect((await replacementCaseHistory(admin,case1.id))!.entries).toHaveLength(1);
 });
 it('marks leave that was sent before the day was given, approved or waiting, and not leave sent after it',async()=>{
  const type=await leaveType(),[aina,badrul,chandra,dahlia]=[await person('Fictional Aina','FX-0001'),await person('Fictional Badrul','FX-0002'),await person('Fictional Chandra','FX-0003'),await person('Fictional Dahlia','FX-0004')];
  await publicHoliday(b,on('2026-11-08'));
  const approved=await leave(aina.employmentId,type,on('2026-11-09'),on('2026-11-11'),'approved'),pending=await leave(badrul.employmentId,type,on('2026-11-09'),on('2026-11-09'),'pending');
  await leave(chandra.employmentId,type,on('2026-11-10'),on('2026-11-11'),'approved');
  await saveRule(b);await check();await leave(dahlia.employmentId,type,on('2026-11-09'),on('2026-11-09'),'pending');
  const rows=(await page()).rows;
  expect(rows.map(row=>[row.name,row.replacementDate,row.result,row.leave])).toEqual([
   ['Fictional Aina',on('2026-11-09'),'assigned',[{requestId:approved,status:'approved',from:on('2026-11-09'),to:on('2026-11-11')}]],
   ['Fictional Badrul',on('2026-11-09'),'assigned',[{requestId:pending,status:'pending',from:on('2026-11-09'),to:on('2026-11-09')}]],
   ['Fictional Chandra',on('2026-11-09'),'assigned',[]],['Fictional Dahlia',on('2026-11-09'),'assigned',[]]]);
  expect(await names({result:'leave'})).toEqual(['Fictional Aina','Fictional Badrul']);
  // The system changes neither request (D5).
  expect((await owner.db.select().from(schema.leaveRequest).where(eq(schema.leaveRequest.id,approved)))[0]).toMatchObject({status:'approved',days:'1.00'});
 });
 it('after the rule is switched off an assigned day stays assigned and says why; a new case waits',async()=>{
  const aina=await person('Fictional Aina','FX-0001');await publicHoliday(b,on('2026-11-08'));await saveRule(b);await check();
  await saveRule(b,{effectiveFrom:on('2026-11-01'),confirmed:false});await publicHoliday(b,on('2026-12-06'),'Fictional Later');await check();
  expect((await page()).rows.map(row=>[row.sourceDate,row.result,row.replacementDate,row.reason,row.ruleOff])).toEqual([
   [on('2026-11-08'),'assigned',on('2026-11-09'),'public_holiday_on_rest',true],[on('2026-12-06'),'waiting',null,'policy_unconfirmed',false]]);
  expect(await names({result:'hr'})).toEqual([]);
  // A decision HR took itself is not the rule's.
  const [stays]=await storedCases(aina.employmentId);await adjustReplacementHoliday(admin,{allocationId:stays.id,date:on('2026-11-12'),reason:'Agreed with the shop, fictional.'});
  expect((await page()).rows[0]).toMatchObject({result:'assigned',replacementDate:on('2026-11-12'),manual:true,manualReason:'Agreed with the shop, fictional.',ruleOff:false});
 });
 it('a given day that no calendar counts any more is HR’s to decide, not assigned',async()=>{
  const aina=await person('Fictional Aina','FX-0001');await publicHoliday(b,on('2026-11-08'));await saveRule(b);await check();
  await owner.client.begin(async tx=>{await tx`set local session_replication_role = replica`;await tx`update employment set terminated_on=${on('2026-11-08')} where id=${aina.employmentId}::uuid`;});
  expect((await page()).rows[0]).toMatchObject({result:'hr',replacementDate:on('2026-11-09'),reason:'outside_tenure'});
 });
});

it('the history names every date, who decided it and why, newest first',async()=>{
 const aina=await person('Fictional Aina','FX-0001');await publicHoliday(b,on('2026-11-08'),'Deepavali');await saveRule(b);await check();
 await setRestDay(admin,{employmentId:aina.employmentId,shiftDate:on('2026-11-09')});await check();
 const [row]=await storedCases(aina.employmentId),hr=await companyAdmin(b,b.companyId);
 await adjustReplacementHoliday(hr,{allocationId:row.id,date:on('2026-11-12'),reason:'The shop is closed, fictional.'});
 const history=(await replacementCaseHistory(admin,row.id))!;
 expect(history).toMatchObject({id:row.id,name:'Fictional Aina',code:'FX-0001',sourceDate:on('2026-11-08'),sourceName:'Deepavali'});
 expect(history.entries.map(({from,to,by,reason,manual,manualReason,skipped,result})=>({from,to,by,reason,manual,manualReason,skipped,result}))).toEqual([
  {from:on('2026-11-10'),to:on('2026-11-12'),by:'Fictional Company HR',reason:'manual_adjustment',manual:true,manualReason:'The shop is closed, fictional.',skipped:[],result:'assigned'},
  {from:on('2026-11-09'),to:on('2026-11-10'),by:null,reason:'public_holiday_on_rest',manual:false,manualReason:null,skipped:[{date:on('2026-11-09'),kind:'rest'}],result:'assigned'},
  {from:null,to:on('2026-11-09'),by:null,reason:'public_holiday_on_rest',manual:false,manualReason:null,skipped:[],result:'assigned'}]);
});

describe('a post of HR’s decision',()=>{
 const post=(allocationId:string,over:Record<string,string>={})=>adjustReplacementAction(form({intent:'adjust',allocationId,date:on('2026-11-12'),reason:'Agreed with the shop, fictional.',...over}));
 it('is refused for everybody who does not administer the employee, and says nothing about the case',async()=>{
  const {aina,other}=await fourCases();await check();const [row]=await storedCases(aina.employmentId);
  for(const [who,said] of [[await companyAdmin(b,other.companyId),'This case is no longer available to you. Close this window and look at the list again.'],[await employeeSession(b,aina),'Only an HR administrator can adjust replacement public holidays.'],
   [{...admin,roles:['manager'],grants:[{role:'manager',companyId:null}]},'Only an HR administrator can adjust replacement public holidays.'],[adminCtx(await seedBase()),'This case is no longer available to you. Close this window and look at the list again.']] as [SessionContext,string][]){
   session=who;for(const intent of ['adjust','waive','release'])expect(await post(row.id,{intent}),intent).toEqual({ok:false,message:said});
  }
  expect((await storedCases(aina.employmentId))[0]).toEqual(row);
 });
 it('checks every value again, and names the day and the next step',async()=>{
  const {aina,badrul,chandra}=await fourCases();await publicHoliday(b,on('2026-11-11'),'Fictional Midweek');await check();
  const [given]=await storedCases(aina.employmentId),[held]=await storedCases(chandra.employmentId),refused=async(reply:ReturnType<typeof post>)=>{const answer=await reply;return answer.ok?'saved':answer.message;};
  expect(await refused(post(given.id,{date:''}))).toBe('Choose the date of the replacement public holiday.');expect(await refused(post(given.id,{date:`${YEAR}-02-30`}))).toBe('Choose the date of the replacement public holiday.');
  expect(await refused(post(given.id,{intent:'something'}))).toBe('Choose the date of the replacement public holiday.');expect(await refused(post(given.id,{reason:' x '}))).toBe('Write a reason of 3 to 2,000 characters.');
  expect(await refused(post(given.id,{date:on('2026-11-07')}))).toBe('Choose a day after the public holiday and within the employment period.');
  expect(await refused(post(given.id,{date:on('2026-11-15')}))).toBe(`${formatDmy(on('2026-11-15'))} is not a working day of this employee. Choose a working day.`);
  expect(await refused(post(given.id,{date:on('2026-11-11')}))).toBe(`${formatDmy(on('2026-11-11'))} is already a public holiday. Choose another day.`);
  expect(await refused(post(randomUUID()))).toContain('no longer available');expect(await refused(post('not-an-id'))).not.toMatch(/uuid|syntax|query/i);
  expect(await post(held.id,{date:on('2026-11-09')})).toEqual({ok:false,message:`Attendance is already recorded on ${formatDmy(on('2026-11-09'))}. Correct the type of that day in Attendance first, then come back to this case.`,
   link:{href:`/attendance/individual/${on('2026-11-09')}?emp=${chandra.employmentId}`,label:`Open attendance on ${formatDmy(on('2026-11-09'))}`}});
  expect([(await storedCases(aina.employmentId))[0],(await storedCases(chandra.employmentId))[0]]).toEqual([given,held]);
  // What is allowed: another day, none, and the rule again. The same post twice writes once.
  const before=await revisionCount(badrul.employmentId),[row]=await storedCases(badrul.employmentId);
  expect(await post(row.id)).toEqual({ok:true});expect(await post(row.id)).toEqual({ok:true});expect(await revisionCount(badrul.employmentId)).toBe(before+1);
  expect(await post(row.id,{intent:'waive',date:''})).toEqual({ok:true});expect((await page({search:'badrul'})).rows[0]).toMatchObject({result:'none',replacementDate:null,manual:true});
  expect(await post(row.id,{intent:'release',date:''})).toEqual({ok:true});await check();expect((await page({search:'badrul'})).rows[0]).toMatchObject({result:'assigned',replacementDate:on('2026-11-10'),manual:false});
 });
 it('leaves a day alone that a processed payroll already paid, and says so',async()=>{
  const paid=daysAfter(MONTH_END,1),e=await person('Fictional Paid','FX-0009');await publicHoliday(b,MONTH_END);await setCompensation(admin,{employmentId:e.employmentId,basicSalary:4000,monthlyAllowance:0,effectiveFrom:'2025-01-01'});
  await saveRule(b);await check();const [row]=await storedCases(e.employmentId);expect(row.replacementDate).toBe(paid);
  const {batchId}=await createBatch(admin,{companyId:b.companyId,payPeriod:paid.slice(0,7)});await generatePayslips(admin,{batchId});
  const refused:Record<string,string>[]=[{date:daysAfter(paid,30)},{intent:'waive',date:''}];
  for(const over of refused)expect(await post(row.id,over)).toEqual({ok:false,message:`Payroll is already processed for ${formatDmy(paid)}, the replacement public holiday that was given, so this day stays. Correct a difference in pay in a later pay period.`});
  expect((await storedCases(e.employmentId))[0]).toEqual(row);
 });
});

describe('a post of the rule',()=>{
 const post=(over:Record<string,string>={})=>saveReplacementPolicyAction(form({intent:'save',companyId:'',action:'on',effectiveFrom:on('2026-01-01'),restMode:'scheduled_rest',jobId:'',...over}));
 const rules=()=>owner.db.select().from(schema.replacementHolidayPolicy);
 const effect=async()=>{
  expect(await post({intent:'effect'})).toEqual({ok:true});const id=(await replacementRuleView(session))!.effect!.jobId;
  for(let i=0;i<500;i++){const [job]=await owner.client<{state:string}[]>`select state from bulk_job where id=${id}::uuid`;if(job.state==='completed')return id;if(!await runBulkJobTick(owner.client,{handlers:[replacementEffectJobHandler]}))await new Promise(resolve=>setTimeout(resolve,20));}
  throw new Error('effect job did not finish');
 };
 it('saves once, only with the effect of the same choice, and only for an administrator of every company',async()=>{
  const e=await person('Fictional Aina','FX-0001'),other=await secondCompany(b);await publicHoliday(b,on('2026-11-08'));
  const unseen='The effect of these choices is not shown yet, or something changed since. Show the effect, then save.',jobId=await (async()=>{expect(await post()).toEqual({ok:false,message:unseen});return effect();})();
  expect(await post({jobId,effectiveFrom:on('2026-02-01')})).toEqual({ok:false,message:unseen});expect(await post({jobId,restMode:'every_day'})).toEqual({ok:false,message:unseen});expect(await post({jobId,intent:'delete'})).toEqual({ok:false,message:unseen});
  expect(await post({jobId,effectiveFrom:'2024-12-31'})).toMatchObject({ok:false,message:expect.stringMatching(/^Choose a valid start date\. The earliest is 01-Jan-20\d\d\.$/)});expect(await post({action:'follow',jobId})).toMatchObject({ok:false,message:expect.stringContaining('first.')});
  for(const who of [await companyAdmin(b,other.companyId),await employeeSession(b,e),{...admin,roles:['manager'],grants:[{role:'manager',companyId:null}]} as SessionContext]){
   session=who;for(const intent of ['effect','stay','save'])expect(await post({intent,jobId}),intent).toMatchObject({ok:false,message:expect.stringContaining('You cannot change this rule.')});
  }
  expect(await rules()).toEqual([]);session=admin;
  const [first,second]=await Promise.all([post({jobId}),post({jobId})]);
  expect([first,second].filter(reply=>reply.ok)).toHaveLength(1);expect([first,second].find(reply=>!reply.ok)).toEqual({ok:false,message:'A rule with this start date or a later one is already saved. Choose a later date.'});
  expect(await rules()).toHaveLength(1);await check();expect(await names()).toEqual(['Fictional Aina']);
 });
 it('names how many assigned days stay before the rule is switched off, and refuses when none is on',async()=>{
  await person('Fictional Aina','FX-0001');await publicHoliday(b,on('2026-11-08'));await publicHoliday(b,on('2026-12-06'),'Fictional Later');
  expect(await post({action:'off',effectiveFrom:on('2026-12-01')})).toEqual({ok:false,message:'No rule is on from this date, so there is nothing to switch off.'});
  await saveRule(b);await check();
  expect(await post({intent:'stay',action:'off',effectiveFrom:on('2026-11-01')})).toEqual({ok:true,days:2});expect(await post({intent:'stay',action:'off',effectiveFrom:on('2026-12-01')})).toEqual({ok:true,days:1});
  expect(await rules()).toHaveLength(1);
  expect(await post({action:'off',effectiveFrom:on('2026-12-01'),restMode:''})).toEqual({ok:true});await check();
  expect((await page()).rows.map(row=>[row.result,row.ruleOff])).toEqual([['assigned',false],['assigned',true]]);
 });
});
