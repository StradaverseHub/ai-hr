/** Board 94b2edd0, steps 3 and 4 — the switch-over check and the switch, on real clocks, closed pay months and the real
 * background worker (core/overtime-rules-switch.ts, core/overtime-rules-comparison-job.ts, migration 10440).
 *
 *  - Pattern rules that equal the group's: three closed months, no difference in minutes or money, and nothing of attendance,
 *    overtime or payroll is written. The switch then starts on its date; earlier days keep their calculation.
 *  - Pattern rules that differ: the report shows the paid and the proposed minutes and money of independent arithmetic, and the
 *    switch waits until the difference is accepted with a reason.
 *  - An employee no pattern matches is a difference with its reason, never "no overtime". What an unready pattern, a quantity or
 *    an uncompared day does to the check is in overtime-rules-switch-94b2edd0-proof-db.test.ts.
 *  - The switch is refused for a past or present date, before a setting that is still to start, and once anything the check
 *    read has changed: a group's setting, a pattern's Eligibility, a closed month closed again.
 *  - A company without closed months, or on Manual only, still switches through an (empty) check.
 *  - An administrator of another company is refused at every step, by the owner and through a forged post to each action.
 * 08:13 to 02:17 on 09:00–18:00 leaves 47 minutes before the shift, 360 to midnight and 137 after it; the fixture pays 30 sen
 * a minute. All names are invented. */
import {randomUUID} from 'node:crypto';
import {and,eq,sql} from 'drizzle-orm';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown}));
vi.mock('next/headers',()=>({headers:async()=>new Headers({'x-pathname':'/admin/attendance/schedule'}),cookies:async()=>({get:()=>undefined,getAll:()=>[],has:()=>false})}));
vi.mock('next/navigation',async importOriginal=>({...await importOriginal<typeof import('next/navigation')>(),
 redirect:vi.fn((url:string)=>{throw Object.assign(new Error(`NEXT_REDIRECT ${url}`),{digest:`NEXT_REDIRECT;replace;${url}`});})}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));

import {withTenant,type SessionContext} from '../db/client';
import * as s from '../db/schema';
import {acceptOvertimeRulesDifferencesAction,acceptOvertimeRulesGroupsAction,startOvertimeRulesCheckAction,switchOvertimeRulesAction} from '../app/admin/attendance/schedule/overtime-switch-actions';
import {OvertimeRulesSwitchRefused,acceptOvertimeRulesDifferences,acceptOvertimeRulesGroups,overtimeRulesSwitchView,startOvertimeRulesComparison,switchOvertimeRules} from '../packs/attendance/service';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {createPinnedHrDay} from './helpers/pinned-hr-day';
import {PLAIN_RULES,assignPattern,attendanceAndPayDigest,clockDay,closeMonth,finishJob,insertRevision,moveTo,overtimeEarning,rulesPattern,rulesWorker,scheduleGroup,storedDay,
 versionOne,versionTwo,type FixtureOvertime,type FixtureScope} from './helpers/overtime-rules-fixture';

let b:Base,ctx:SessionContext,f:FixtureScope,otherCompany:string,otherAdmin:SessionContext;
const hrDay=createPinnedHrDay(),day=hrDay.day;
/** Four clocked days in four different months, checked on day 130 for a switch on day 140. */
const WORKED=[2,33,64,95],CHECKED=130,SWITCH=140;
beforeAll(migrateTestDb);afterAll(closeAll);afterEach(()=>hrDay.release());
beforeEach(async()=>{
 hrDay.pin();await resetDb();b=await seedBase();await setModule(b.tenantId,'attendance','active');
 ctx={...adminCtx(b),grants:[{role:'hr_admin',companyId:null}]};f={b,ctx,day};
 otherCompany=(await owner.db.insert(s.company).values({tenantId:b.tenantId,legalName:'Fictional Other Sdn Bhd'}).returning({id:s.company.id}))[0].id;
 const [user]=await owner.db.insert(s.appUser).values({tenantId:b.tenantId,workosUserId:'user_'+randomUUID(),personId:null}).returning({id:s.appUser.id});
 await owner.db.insert(s.roleAssignment).values({tenantId:b.tenantId,appUserId:user.id,companyId:otherCompany,role:'hr_admin'});
 otherAdmin={...adminCtx(b),userId:user.id,grants:[{role:'hr_admin',companyId:otherCompany}]};
 state.session=undefined;
});
const refusal=async(work:Promise<unknown>)=>{try{await work;}catch(error){return error instanceof OvertimeRulesSwitchRefused?error.code:'other: '+(error as Error).message;}return 'not refused';};
const databaseRefuses=(work:Promise<unknown>,message:RegExp)=>expect(work).rejects.toSatisfy((error:unknown)=>{for(let at:unknown=error;at instanceof Error;at=at.cause)if(message.test(at.message))return true;return false;});
/** One worker of one group, on a pattern whose Calculation Rules may differ from the group's own. */
async function company(p:{own:FixtureOvertime;rules:Parameters<typeof rulesPattern>[1]['rules'];worked?:number[];assign?:boolean}){
 const earningId=await overtimeEarning(f),ruleId=await scheduleGroup(f,'Fictional office hours');
 const versionId=await rulesPattern(f,{earningId,name:'Fictional office pattern',rules:p.rules});
 const revisionId=await insertRevision(f,{ruleId,ordinal:1,effectiveFrom:day(1),policy:versionOne(versionId,p.own)});
 const employmentId=await rulesWorker(f,ruleId,'Fictional office worker');
 if(p.assign!==false)await assignPattern(f,versionId,[employmentId]);
 for(const offset of p.worked??WORKED)await clockDay(f,employmentId,'early',day(offset),day(offset+1));
 return {earningId,ruleId,versionId,revisionId,employmentId};
}
const periods=(offsets:readonly number[])=>[...new Set(offsets.map(offset=>day(offset).slice(0,7)))];
async function check(offset=SWITCH,as:SessionContext=ctx){
 const {jobId}=await startOvertimeRulesComparison(as,{companyId:b.companyId,effectiveFrom:day(offset)});
 const job=await finishJob(jobId);expect(job,job.error??'').toMatchObject({state:'completed',error:null});
 const view=await overtimeRulesSwitchView(as,b.companyId);if(!view.report)throw Error('Expected a finished check');
 return {view,report:view.report,job};
}
const SPLIT:FixtureOvertime={beforeShift:true,splitAtMidnight:true,rounding:{mode:'up',step:30}};
const revisions=(ruleId:string)=>owner.db.select().from(s.attendanceGroupPolicyRevision).where(eq(s.attendanceGroupPolicyRevision.ruleId,ruleId)).orderBy(s.attendanceGroupPolicyRevision.ordinal);

describe('94b2edd0 · pattern rules that say what the group says',()=>{
 it('three closed months show no difference and write nothing; the switch starts on its date and the days before it stay as they are',async()=>{
  const {ruleId,versionId,revisionId,employmentId}=await company({own:SPLIT,rules:{...PLAIN_RULES,beforeShift:true,splitAtMidnight:true,rounding:{mode:'up',step:30}}});
  expect(periods(WORKED)).toHaveLength(4);
  for(const period of periods(WORKED))await closeMonth(f,period,[employmentId]);
  // A Manual group the company has stopped using moves with the rest.
  const retired=await scheduleGroup(f,'Fictional retired group');
  await insertRevision(f,{ruleId:retired,ordinal:1,effectiveFrom:day(1),policy:versionOne(null,{enabled:false,approval:'manual'})});
  await owner.db.update(s.attendanceRule).set({status:'inactive'}).where(eq(s.attendanceRule.id,retired));
  moveTo(f,CHECKED);
  const before=await attendanceAndPayDigest(),opened=await overtimeRulesSwitchView(ctx,b.companyId);
  expect(opened).toMatchObject({switchedFrom:null,groups:2,job:null,report:null,minimumDate:day(CHECKED+1)});
  const {view,report,job}=await check();
  expect(await attendanceAndPayDigest(),'the check is read-only').toEqual(before);
  expect(job.stepsTotal,'one employee, three months').toBe(3);
  expect(report).toMatchObject({current:true,effectiveFrom:day(SWITCH),listed:1,employees:1,differing:0,open:0,days:3,notCompared:{}});
  // The oldest of the four closed months is outside the last three.
  expect([...report.months].sort()).toEqual(periods(WORKED).sort().slice(1));
  // 407 and 137 minutes, each rounded up to 30: 420 + 150 a day, at 30 sen a minute.
  expect(report.rows).toEqual([expect.objectContaining({employmentId,paidMinutes:3*570,proposedMinutes:3*570,differs:false,daysUnavailable:0,amount:'same',
   paidMinorUnits:3*17_100,proposedMinorUnits:3*17_100,days:[],accepted:null,daysCompared:3,notCompared:{},quantities:[]})]);
  expect(report.groups).toMatchObject([{ruleId,revisionId,state:'ready',accepted:null,patterns:[{state:'same',copy:false}]}]);
  expect(view.suggestedDate).toBe(day(SWITCH));

  expect(await switchOvertimeRules(ctx,{companyId:b.companyId,comparisonId:report.id})).toEqual({effectiveFrom:day(SWITCH),groups:2});
  const rows=await revisions(ruleId);
  expect(rows.map(row=>[row.ordinal,row.effectiveFrom,row.policy.version])).toEqual([[1,day(1),1],[2,day(SWITCH),2]]);
  expect(rows[1].policy.overtime).not.toHaveProperty('beforeShift');expect(rows[1].policy.overtime).not.toHaveProperty('rounding');
  expect((await revisions(retired)).map(row=>row.policy.version)).toEqual([1,2]);
  const events=await owner.db.select().from(s.domainEvent).where(and(eq(s.domainEvent.tenantId,b.tenantId),eq(s.domainEvent.eventType,'overtime-rules.switched')));
  expect(events.map(row=>row.payload)).toEqual([{companyId:b.companyId,effectiveFrom:day(SWITCH),groups:[ruleId,retired].sort()}]);
  expect(await refusal(switchOvertimeRules(ctx,{companyId:b.companyId,comparisonId:report.id}))).toBe('alreadySwitched');
  expect(await refusal(startOvertimeRulesComparison(ctx,{companyId:b.companyId,effectiveFrom:day(SWITCH+1)}))).toBe('alreadySwitched');
  expect(await overtimeRulesSwitchView(ctx,b.companyId)).toMatchObject({switchedFrom:day(SWITCH),groups:0});

  // The days already worked keep their calculation, the day before the switch still follows the group, the day itself the pattern.
  const {attendance_group_policy_revision:_moved,...kept}=before;void _moved;
  expect(await attendanceAndPayDigest()).toMatchObject(kept);
  await clockDay(f,employmentId,'early',day(SWITCH-2),day(SWITCH-1));await clockDay(f,employmentId,'early',day(SWITCH),day(SWITCH+1));
  const last=await storedDay(f,employmentId,day(SWITCH-2),day(SWITCH-1)),first=await storedDay(f,employmentId,day(SWITCH),day(SWITCH+1));
  expect(last.evidence.attendanceGroupPolicy).not.toHaveProperty('pattern');
  expect(first.evidence.attendanceGroupPolicy).toMatchObject({pattern:{storedVersion:2,state:'known',patternVersionId:versionId}});
  expect(first.result).toEqual(last.result);
  expect(first.result).toMatchObject({outcome:'ready',minutes:'570'});
 },300_000);
});

describe('94b2edd0 · pattern rules that differ',()=>{
 it('shows both minutes and both amounts, and the switch waits for a reason',async()=>{
  const {employmentId}=await company({own:SPLIT,rules:{...PLAIN_RULES,beforeShift:true,splitAtMidnight:true,rounding:{mode:'down',step:15}},worked:[2]});
  await closeMonth(f,day(2).slice(0,7),[employmentId]);moveTo(f,CHECKED);
  const before=await attendanceAndPayDigest(),{report}=await check();
  expect(await attendanceAndPayDigest()).toEqual(before);
  expect(report).toMatchObject({employees:1,differing:1,open:1,days:1,groups:[{state:'ready',patterns:[{state:'different',copy:false}]}]});
  // Paid 420 + 150; with the pattern's rules 405 + 135. RM 171.00 against RM 162.00.
  expect(report.rows).toEqual([expect.objectContaining({employmentId,paidMinutes:570,proposedMinutes:540,differs:true,daysUnavailable:0,amount:'different',
   paidMinorUnits:17_100,proposedMinorUnits:16_200,accepted:null,days:[{date:day(2),paidMinutes:570,proposedMinutes:540,amount:'different'}]})]);

  const go=()=>switchOvertimeRules(ctx,{companyId:b.companyId,comparisonId:report.id});
  const accept=(employmentIds:string[],reason:string)=>acceptOvertimeRulesDifferences(ctx,{companyId:b.companyId,comparisonId:report.id,employmentIds,reason});
  expect(await refusal(go())).toBe('differences');
  // The database holds the same line for a row written past the service.
  await databaseRefuses(withTenant(ctx,tx=>tx.insert(s.overtimeRulesSwitch).values({tenantId:b.tenantId,companyId:b.companyId,comparisonId:report.id,effectiveFrom:day(SWITCH),switchedByUserId:ctx.userId!})),
   /Every difference must be zero or accepted with a reason/);
  expect(await refusal(accept([employmentId],'  '))).toBe('reason');
  expect(await refusal(accept([employmentId],'x'.repeat(501)))).toBe('reason');
  expect(await refusal(accept([],'Fictional reason'))).toBe('choice');
  expect(await refusal(accept([employmentId,randomUUID()],'Fictional reason'))).toBe('choice');
  expect((await overtimeRulesSwitchView(ctx,b.companyId)).report?.open,'nothing was accepted by the refusals').toBe(1);
  expect(await accept([employmentId],' Fictional new rounding agreed ')).toEqual({accepted:1});
  expect((await overtimeRulesSwitchView(ctx,b.companyId)).report).toMatchObject({differing:1,open:0,current:true,rows:[{accepted:'Fictional new rounding agreed'}]});
  expect(await go()).toEqual({effectiveFrom:day(SWITCH),groups:1});
  const {attendance_group_policy_revision:_moved,...kept}=before;void _moved;
  expect(await attendanceAndPayDigest(),'an accepted difference changes no paid day').toMatchObject(kept);
 },240_000);
 it('a paid day of an employee no pattern matches is a difference with its reason; it is not a compared day',async()=>{
  const {ruleId,versionId,employmentId}=await company({own:SPLIT,rules:{...PLAIN_RULES,beforeShift:true,splitAtMidnight:true,rounding:{mode:'up',step:30}},worked:[2],assign:false});
  // The pattern itself is ready: a colleague who never clocked has it.
  await assignPattern(f,versionId,[await rulesWorker(f,ruleId,'Fictional second worker')]);
  await closeMonth(f,day(2).slice(0,7),[employmentId]);moveTo(f,CHECKED);
  const {report}=await check();
  expect(report).toMatchObject({listed:1,employees:0,days:0,notCompared:{noPattern:1},groups:[{state:'ready',patterns:[{state:'same'}]}]});
  expect(report.rows).toEqual([expect.objectContaining({paidMinutes:570,proposedMinutes:0,differs:true,daysUnavailable:1,amount:'unavailable',paidMinorUnits:null,proposedMinorUnits:null,
   days:[{date:day(2),paidMinutes:570,proposedMinutes:null,amount:'unavailable',reason:'noPattern'}]})]);
  expect(await refusal(switchOvertimeRules(ctx,{companyId:b.companyId,comparisonId:report.id}))).toBe('differences');
 },180_000);
});

describe('94b2edd0 · what a check authorises',()=>{
 it('nothing once a setting, an Eligibility or a closed month changed, nor once its date has come',async()=>{
  const {ruleId,versionId,employmentId}=await company({own:{},rules:PLAIN_RULES,worked:[2]});
  const batchId=await closeMonth(f,day(2).slice(0,7),[employmentId]);moveTo(f,CHECKED);
  const stale=async(change:()=>Promise<unknown>)=>{
   const {report}=await check();expect(report).toMatchObject({current:true,open:0});
   await change();
   expect((await overtimeRulesSwitchView(ctx,b.companyId)).report?.current).toBe(false);
   expect(await refusal(switchOvertimeRules(ctx,{companyId:b.companyId,comparisonId:report.id}))).toBe('changed');
  };
  await stale(()=>assignPattern(f,versionId,[employmentId],{priority:200,from:day(CHECKED+1)}));
  // Reopened and closed again, through the same unlock the payroll service uses.
  await stale(()=>owner.db.transaction(async tx=>{
   await tx.execute(sql`select set_config('app.unlock_batch',${batchId},true)`);
   await tx.update(s.payrollBatch).set({status:'draft',closedAt:null}).where(eq(s.payrollBatch.id,batchId));
   await tx.update(s.payrollBatch).set({status:'closed',closedAt:new Date()}).where(eq(s.payrollBatch.id,batchId));
  }));
  await stale(()=>insertRevision(f,{ruleId,ordinal:2,effectiveFrom:day(CHECKED+2),policy:versionOne(versionId,{rounding:{mode:'up',step:15}})}));
  expect(await revisions(ruleId)).toHaveLength(2);

  // A setting that is still to start is never passed over.
  expect(await refusal(startOvertimeRulesComparison(ctx,{companyId:b.companyId,effectiveFrom:day(CHECKED+2)}))).toBe('laterSetting');
  for(const effectiveFrom of [day(CHECKED),day(CHECKED-1),'2027-02-30',''])
   expect(await refusal(startOvertimeRulesComparison(ctx,{companyId:b.companyId,effectiveFrom})),effectiveFrom).toBe('futureDate');
  const {report}=await check();
  moveTo(f,SWITCH);
  expect((await overtimeRulesSwitchView(ctx,b.companyId)).report?.current).toBe(false);
  expect(await refusal(switchOvertimeRules(ctx,{companyId:b.companyId,comparisonId:report.id}))).toBe('futureDate');
  expect(await refusal(switchOvertimeRules(ctx,{companyId:b.companyId,comparisonId:randomUUID()}))).toBe('notFinished');
  expect((await revisions(ruleId)).every(row=>row.policy.version===1)).toBe(true);
 },240_000);
 it('a company on Manual with no closed month switches through an empty check; one that already holds the new form has nothing to switch',async()=>{
  const manual=await scheduleGroup(f,'Fictional manual group');
  await insertRevision(f,{ruleId:manual,ordinal:1,effectiveFrom:day(1),policy:versionOne(null,{enabled:false,approval:'manual'})});
  await insertRevision(f,{ruleId:manual,ordinal:1,effectiveFrom:day(1),policy:versionTwo({enabled:false,approval:'manual'}),companyId:otherCompany});
  expect(await refusal(startOvertimeRulesComparison(ctx,{companyId:otherCompany,effectiveFrom:day(SWITCH)}))).toBe('nothingToSwitch');
  const {report,job}=await check();
  expect(job.stepsTotal).toBe(0);
  expect(report).toMatchObject({months:[],listed:0,employees:0,differing:0,open:0,days:0,rows:[],current:true,groups:[],notCompared:{}});
  expect(await switchOvertimeRules(ctx,{companyId:b.companyId,comparisonId:report.id})).toEqual({effectiveFrom:day(SWITCH),groups:1});
 },120_000);
});

describe('94b2edd0 · who may switch a company over',()=>{
 it('an administrator of another company is refused at every step, also by a forged post; that company\'s own administrator is not',async()=>{
  const {ruleId,employmentId}=await company({own:SPLIT,rules:{...PLAIN_RULES,beforeShift:true,splitAtMidnight:true},worked:[2]});
  await closeMonth(f,day(2).slice(0,7),[employmentId]);moveTo(f,CHECKED);
  const {report}=await check();expect(report.open).toBe(1);
  const target={companyId:b.companyId,comparisonId:report.id};
  expect(await refusal(overtimeRulesSwitchView(otherAdmin,b.companyId))).toBe('outside');
  expect(await refusal(startOvertimeRulesComparison(otherAdmin,{companyId:b.companyId,effectiveFrom:day(SWITCH)}))).toBe('outside');
  expect(await refusal(acceptOvertimeRulesDifferences(otherAdmin,{...target,employmentIds:[employmentId],reason:'Fictional forged reason'}))).toBe('outside');
  expect(await refusal(acceptOvertimeRulesGroups(otherAdmin,{...target,ruleIds:[ruleId],reason:'Fictional forged reason'}))).toBe('outside');
  expect(await refusal(switchOvertimeRules(otherAdmin,target))).toBe('outside');
  // Their own company with this company's report: the report is not theirs.
  expect(await refusal(acceptOvertimeRulesDifferences(otherAdmin,{companyId:otherCompany,comparisonId:report.id,employmentIds:[employmentId],reason:'Fictional forged reason'}))).toBe('notFinished');
  expect(await refusal(switchOvertimeRules(otherAdmin,{companyId:otherCompany,comparisonId:report.id}))).toBe('notFinished');
  for(const id of ['','not-a-company',randomUUID()])expect(await refusal(overtimeRulesSwitchView(ctx,id)),id).toBe('outside');

  // The same, posted to the actions with the other administrator's session.
  state.session=otherAdmin;
  const outside={ok:false,code:'outside',error:''};
  expect(await startOvertimeRulesCheckAction(b.companyId,day(SWITCH))).toEqual(outside);
  expect(await acceptOvertimeRulesDifferencesAction(b.companyId,report.id,[employmentId],'Fictional forged reason')).toEqual(outside);
  expect(await acceptOvertimeRulesGroupsAction(b.companyId,report.id,[ruleId],'Fictional forged reason')).toEqual(outside);
  expect(await switchOvertimeRulesAction(b.companyId,report.id)).toEqual(outside);
  // An employee, and nobody, never reach the owner.
  for(const session of [{...ctx,userId:otherAdmin.userId,roles:['employee'],grants:[{role:'employee',companyId:null}]},null]){
   state.session=session;
   for(const post of [()=>startOvertimeRulesCheckAction(b.companyId,day(SWITCH)),()=>acceptOvertimeRulesDifferencesAction(b.companyId,report.id,[employmentId],'Fictional'),
    ()=>acceptOvertimeRulesGroupsAction(b.companyId,report.id,[ruleId],'Fictional'),()=>switchOvertimeRulesAction(b.companyId,report.id)])
    await expect(post()).rejects.toThrow();
  }
  // Rows written straight to the tables meet the same rule in the database.
  await databaseRefuses(withTenant(otherAdmin,tx=>tx.insert(s.overtimeRulesComparisonAcceptance).values({comparisonId:report.id,employmentId,tenantId:b.tenantId,companyId:b.companyId,
   reason:'Fictional forged reason',acceptedByUserId:otherAdmin.userId!})),/./);
  expect(await withTenant(otherAdmin,tx=>tx.select().from(s.overtimeRulesComparison))).toEqual([]);
  expect((await overtimeRulesSwitchView(ctx,b.companyId)).report?.open).toBe(1);
  expect(await owner.db.select().from(s.overtimeRulesSwitch)).toEqual([]);

  // The company's own administrator, through the same actions.
  state.session=ctx;
  expect(await switchOvertimeRulesAction(b.companyId,report.id)).toEqual({ok:false,code:'differences',error:''});
  expect(await acceptOvertimeRulesDifferencesAction(b.companyId,report.id,[employmentId],'Fictional agreed change')).toEqual({ok:true});
  expect(await switchOvertimeRulesAction(b.companyId,report.id)).toEqual({ok:true});
  expect((await owner.db.select().from(s.overtimeRulesSwitch)).map(row=>[row.companyId,row.effectiveFrom])).toEqual([[b.companyId,day(SWITCH)]]);
 },240_000);
});
