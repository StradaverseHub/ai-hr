/**
 * Board cd72cebb Stage 2 — a waiting auto plan never outlives the rules it was filed under. A plan is bound to the employer and the
 * dated Overtime Setting of its date when it is filed; payroll refuses an approved plan bound to other rules, and a plan older
 * than a Schedule Group's first setting keeps its date on the older calculation. So the job files the waiting plans again as soon
 * as the setting or the employer of the date changes, a save of the setting (or the switch-over of the company's overtime rules,
 * board 94b2edd0) starts that run at once, and a plan an approver has already acted on is left and listed for HR, who withdraw it
 * on its application; the date is then filed again. A plan that was not out of date stays withdrawn.
 *
 * Real PostgreSQL, workflows, worker ticks and clockings. A setting starts the day after it is saved and only accepts a future
 * start by the database clock, so dates are counted from the real today, and the process clock moves ahead for a later save
 * (onDay). All names are invented.
 */
import {randomUUID} from 'node:crypto';
import {and,eq,inArray} from 'drizzle-orm';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {cancelAttendanceApplication,decideAttendanceCorrection} from '../core/attendance';
import {assignDefaultShift,createShift} from '../core/roster';
import {OvertimeRulesSwitchRefused,ensureStandardRule,overtimeRulesSwitchView,startOvertimeRulesComparison,switchOvertimeRules} from '../packs/attendance/service';
import {recordedAttendanceGroupPolicyTx} from '../packs/attendance/policy-selection';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,setModule,type Base} from './harness';
import {configureAttendanceSubmissionFixtures} from './helpers/attendance-submission-fixture';
import {autoPlansOf,datesOf,drain,employeeCtx,groupAdmin,hireOn,participantApprover,planOn,reportsTo,runNightly,seedAutoPreplannedBase,switchOn,type Approver} from './helpers/auto-preplanned-fixture';
import {activePattern,clockOnSetting,countedOvertime,dayFromToday as day,onDay,ownRulesSetting,saveOvertimeSetting,transferableMinutes} from './helpers/auto-preplanned-setting-fixture';
import {finishJob} from './helpers/overtime-rules-fixture';

let b:Base,ctx:SessionContext;
beforeAll(migrateTestDb);
afterAll(closeAll);
const start=async(levels:1|2=1)=>{await resetDb();b=await seedAutoPreplannedBase({levels});await setModule(b.tenantId,'typed_pay_components',null);ctx=groupAdmin(b);};
beforeEach(()=>start());
afterEach(()=>{vi.useRealTimers();});

/** Tomorrow to the last day of the first window: every one is a working day of the seven-day shift. */
const AHEAD=Array.from({length:14},(_,index)=>index+1);
const from=(offset:number)=>AHEAD.filter(at=>at>=offset).map(day);
/** A 09:00 to 18:00 shift every day of the week, in the standard Schedule Group. */
async function weekShift(){
 const ruleId=(await ensureStandardRule(ctx)).id;
 const shift=await createShift(adminCtx(b),{code:'RF_'+randomUUID().slice(0,6),name:'Fictional 09:00 to 18:00',startTime:'09:00',endTime:'18:00',breakMinutes:0,weeklyPattern:[1,2,3,4,5,6,7],ruleId});
 return {ruleId,shiftId:shift.id};
}
async function workerOn(shiftId:string,name:string){
 const hired=await hireOn(b,null,{name});
 await assignDefaultShift(adminCtx(b),{employmentId:hired.employmentId,shiftId});
 return hired;
}
const plan=(shiftId:string)=>switchOn(ctx,shiftId,'18:00','20:00',day(1));
const approve=({ctx:reviewer,...slot}:Approver,correctionId:string)=>decideAttendanceCorrection(reviewer,{correctionId,decision:'approved',expectedStageIndex:0,...slot});
/** Which employer and which dated setting each application is bound to (the immutable record payroll checks). */
const boundTo=async(ids:string[])=>new Map((await owner.db.select().from(schema.attendancePolicyRequestContract).where(inArray(schema.attendancePolicyRequestContract.correctionId,ids)))
 .map(row=>[row.attendanceDate,{companyId:row.companyId,revisionId:(row.policyBinding as {revisionId?:string}|null)?.revisionId??null}]));
const jobs=()=>owner.client<{by:string;state:string;input:Record<string,unknown>}[]>`select created_by::text as by,state,input from bulk_job where tenant_id=${b.tenantId}::uuid and kind='auto_preplanned_overtime' order by created_at`;

describe('a changed Overtime Setting',()=>{
 it('starts a run at once: waiting plans from its start date are filed again under it, approved ones are listed for HR, and what is approved then is paid',async()=>{
  const {ruleId,shiftId}=await weekShift(),approver=await participantApprover(b),worker=await workerOn(shiftId,'Fictional Refiled');
  await activePattern(b,ctx);
  const first=await saveOvertimeSetting(b,ctx,{ruleId,over:{autoMethod:'intersect'}});
  expect(await jobs(),'nothing is planned yet, so the save queues nothing').toHaveLength(0);
  await plan(shiftId);await drain(b);
  const before=await autoPlansOf(worker.employmentId);
  expect(datesOf(before,'pending')).toEqual(from(1));
  expect(new Set([...(await boundTo(before.map(row=>row.id))).values()].map(row=>row.revisionId))).toEqual(new Set([first]));
  const stale=planOn(before,day(5));
  await approve(approver,stale.id);

  // Two days on, the next setting starts on the third day, and the window reaches two days further.
  onDay(2);
  const second=await saveOvertimeSetting(b,ctx,{ruleId,over:{autoMethod:'intersect',backdateControl:true,backdateDays:30}});
  expect((await jobs()).at(-1)).toMatchObject({state:'queued',input:{trigger:'rules'},by:b.adminUserId});
  const run=await drain(b);
  expect(run.result).toMatchObject({trigger:'rules',withdrawn:11,created:13,refused:0,failed:0,outdated:1,news:true});
  expect(run.result.outdatedPlans).toEqual([expect.objectContaining({id:stale.id,date:day(5),cause:'settingChanged',approved:true})]);
  const after=await autoPlansOf(worker.employmentId),waiting=after.filter(row=>row.status==='pending');
  expect(datesOf(waiting)).toEqual([...from(1).filter(date=>date!==day(5)),day(15),day(16)]);
  expect(after.filter(row=>row.status==='cancelled').every(row=>row.cancellationReason==='auto-preplanned:settingChanged')).toBe(true);
  const bound=await boundTo(waiting.map(row=>row.id));
  for(const date of datesOf(waiting))expect(bound.get(date)?.revisionId,date).toBe(date<day(3)?first:second);
  // Before the start date nothing changed, so the same applications wait.
  for(const offset of [1,2])expect(planOn(after,day(offset)).id).toBe(planOn(before,day(offset)).id);

  // What the approver now approves is counted: 09:00 to 19:30 worked, 18:00 to 20:00 planned, Intersect.
  await approve(approver,planOn(after,day(3),'pending').id);
  await clockOnSetting(b,ctx,worker.employmentId,day(3),'in','09:00:00');await clockOnSetting(b,ctx,worker.employmentId,day(3),'out','19:30:00');
  expect(transferableMinutes(await countedOvertime(ctx,worker.employmentId,day(3)))).toBe(90);

  // A run repeated changes nothing and still lists the approved plan. HR withdraws it on its application, and the date is filed
  // again at once under the present setting, whatever reason HR typed.
  expect((await runNightly(b,ctx)).result).toMatchObject({withdrawn:0,created:0,outdated:1,news:false});
  await cancelAttendanceApplication(ctx,{correctionId:stale.id,kind:'withdrawn',reason:'auto-preplanned:timeChanged'});
  expect((await jobs()).at(-1)).toMatchObject({state:'queued',input:{trigger:'rules'},by:b.adminUserId});
  expect((await drain(b)).result).toMatchObject({trigger:'rules',withdrawn:0,created:1,refused:0,outdated:0,outdatedPlans:[]});
  const again=planOn(await autoPlansOf(worker.employmentId),day(5),'pending');
  expect((await boundTo([again.id])).get(day(5))?.revisionId).toBe(second);

  // The new plan is not out of date. Withdrawn by a person, approved or still waiting, it is never filed again, even when the
  // reason they type is the one the job writes itself.
  await approve(approver,again.id);
  const queued=(await jobs()).length;
  await cancelAttendanceApplication(ctx,{correctionId:again.id,kind:'withdrawn',reason:'auto-preplanned:settingChanged'});
  await cancelAttendanceApplication(ctx,{correctionId:planOn(await autoPlansOf(worker.employmentId),day(6),'pending').id,kind:'withdrawn',reason:'auto-preplanned:settingChanged'});
  expect(await jobs(),'nothing to file, so no run is started').toHaveLength(queued);
  expect((await runNightly(b,ctx)).result).toMatchObject({withdrawn:0,created:0,outdated:0,outdatedPlans:[]});
  for(const offset of [5,6])expect((await autoPlansOf(worker.employmentId)).filter(row=>row.attendanceDate===day(offset)&&row.status!=='cancelled'),day(offset)).toEqual([]);
 },300_000);

 it('a waiting plan older than the first setting no longer keeps its date on the older calculation; an approved one does, and is listed',async()=>{
  const {ruleId,shiftId}=await weekShift(),approver=await participantApprover(b);
  const waiting=await workerOn(shiftId,'Fictional Waiting'),decided=await workerOn(shiftId,'Fictional Decided');
  await plan(shiftId);await drain(b);
  const early=await autoPlansOf(decided.employmentId);
  expect(new Set([...(await boundTo(early.map(row=>row.id))).values()].map(row=>row.revisionId)),'no setting yet').toEqual(new Set([null]));
  await approve(approver,planOn(early,day(3)).id);

  await activePattern(b,ctx);
  const revision=await saveOvertimeSetting(b,ctx,{ruleId,over:{autoMethod:'intersect'}});
  const run=await drain(b);
  // Days 1 to 14 for two people, less the approved one.
  expect(run.result).toMatchObject({trigger:'rules',withdrawn:27,created:27,outdated:1});
  expect(run.result.outdatedPlans).toEqual([expect.objectContaining({id:planOn(early,day(3)).id,cause:'settingChanged',approved:true})]);
  const now=planOn(await autoPlansOf(waiting.employmentId),day(3),'pending');
  expect((await boundTo([now.id])).get(day(3))?.revisionId).toBe(revision);
  await approve(approver,now.id);
  for(const who of [waiting,decided]){await clockOnSetting(b,ctx,who.employmentId,day(3),'in','09:00:00');await clockOnSetting(b,ctx,who.employmentId,day(3),'out','19:30:00');}
  const countedBy=(employmentId:string)=>withTenant(ctx,async tx=>(await recordedAttendanceGroupPolicyTx(tx,ctx,{employmentId,date:day(3)})).state);
  expect(await countedBy(waiting.employmentId),'refiled: the new setting').toBe('policy');
  expect(transferableMinutes(await countedOvertime(ctx,waiting.employmentId,day(3)))).toBe(90);
  expect(await countedBy(decided.employmentId),'approved before it: the older calculation, until HR withdraws the plan').toBe('legacyApplication');
 },300_000);

 it('a plan whose first level has approved is kept and listed as waiting',async()=>{
  await start(2);
  const {ruleId,shiftId}=await weekShift(),manager=await hireOn(b,null,{name:'Fictional Manager'}),worker=await workerOn(shiftId,'Fictional Half Approved');
  await reportsTo(b,worker.employmentId,manager.employmentId);
  const managerCtx=await employeeCtx(b,manager.personId,'manager');
  await plan(shiftId);await drain(b);
  const half=planOn(await autoPlansOf(worker.employmentId),day(4));
  await decideAttendanceCorrection(managerCtx,{correctionId:half.id,decision:'approved',expectedStageIndex:0});
  await saveOvertimeSetting(b,ctx,{ruleId,over:{approval:'manual'}});
  const run=await drain(b);
  expect(run.result).toMatchObject({kept:1,withdrawn:13,created:13,outdated:1});
  expect(run.result.outdatedPlans).toEqual([expect.objectContaining({id:half.id,cause:'settingChanged',approved:false})]);
  expect(planOn(await autoPlansOf(worker.employmentId),day(4))).toMatchObject({id:half.id,status:'pending'});
 },300_000);

 it('saved by an administrator of one company, the run is the group-wide administrator\'s; with nobody left to run it, the save still succeeds',async()=>{
  const {ruleId,shiftId}=await weekShift(),worker=await workerOn(shiftId,'Fictional Scoped');
  await plan(shiftId);await drain(b);
  const userId=await createAppUser(b.tenantId,null,'hr_admin');
  await owner.db.update(schema.roleAssignment).set({companyId:b.companyId}).where(eq(schema.roleAssignment.appUserId,userId));
  const scoped:SessionContext={...adminCtx(b),userId,grants:[{role:'hr_admin',companyId:b.companyId}]};
  const revision=await saveOvertimeSetting(b,scoped,{ruleId,over:{approval:'manual'}});
  expect((await jobs()).at(-1)).toMatchObject({state:'queued',input:{trigger:'rules'},by:b.adminUserId});
  expect((await drain(b)).result).toMatchObject({withdrawn:14,created:14});
  expect((await boundTo([planOn(await autoPlansOf(worker.employmentId),day(6),'pending').id])).get(day(6))?.revisionId).toBe(revision);
  const count=(await jobs()).length;
  await owner.db.delete(schema.roleAssignment).where(eq(schema.roleAssignment.appUserId,b.adminUserId));
  onDay(1);
  expect(await saveOvertimeSetting(b,scoped,{ruleId,over:{approval:'manual'}})).toEqual(expect.any(String));
  expect(await jobs()).toHaveLength(count);
 },300_000);
});

describe('a company switched over to the rules of its Overtime Patterns (94b2edd0)',()=>{
 /** The real check, run by the real worker. The group's own rules and its pattern's say the same, so nothing waits to be accepted. */
 async function checkedFor(effectiveFrom:string){
  const {jobId}=await startOvertimeRulesComparison(ctx,{companyId:b.companyId,effectiveFrom}),job=await finishJob(jobId);
  expect(job,job.error??'').toMatchObject({state:'completed',error:null});
  const {report}=await overtimeRulesSwitchView(ctx,b.companyId);
  if(!report)throw new Error('Expected a finished check');
  expect(report).toMatchObject({current:true,open:0});
  return report.id;
 }
 it('starts a run at once: the waiting plans from its start date are filed again under the new setting, and what is approved then is paid',async()=>{
  const {ruleId,shiftId}=await weekShift(),approver=await participantApprover(b),worker=await workerOn(shiftId,'Fictional Switched'),versionId=await activePattern(b,ctx);
  const own=await ownRulesSetting(b,ctx,{ruleId,versionId,effectiveFrom:day(1),over:{autoMethod:'intersect'}});
  await plan(shiftId);await drain(b);
  const before=await autoPlansOf(worker.employmentId);
  expect(new Set([...(await boundTo(before.map(row=>row.id))).values()].map(row=>row.revisionId))).toEqual(new Set([own]));
  await approve(approver,planOn(before,day(5)).id);
  const comparisonId=await checkedFor(day(3)),planned=(await jobs()).length;

  // A refused switch starts nothing.
  await expect(switchOvertimeRules(ctx,{companyId:b.companyId,comparisonId:randomUUID()})).rejects.toBeInstanceOf(OvertimeRulesSwitchRefused);
  expect(await jobs()).toHaveLength(planned);
  expect(await switchOvertimeRules(ctx,{companyId:b.companyId,comparisonId})).toMatchObject({effectiveFrom:day(3)});
  expect(await jobs()).toHaveLength(planned+1);
  expect((await jobs()).at(-1)).toMatchObject({state:'queued',input:{trigger:'rules'},by:b.adminUserId});

  const [switched]=await owner.db.select().from(schema.attendanceGroupPolicyRevision).where(and(eq(schema.attendanceGroupPolicyRevision.ruleId,ruleId),eq(schema.attendanceGroupPolicyRevision.ordinal,2)));
  expect(switched).toMatchObject({companyId:b.companyId,effectiveFrom:day(3)});expect(switched.policy.version).toBe(2);
  const run=await drain(b);
  expect(run.result).toMatchObject({trigger:'rules',withdrawn:11,created:11,refused:0,failed:0,outdated:1});
  expect(run.result.outdatedPlans).toEqual([expect.objectContaining({id:planOn(before,day(5)).id,date:day(5),cause:'settingChanged',approved:true})]);
  const after=await autoPlansOf(worker.employmentId),waiting=after.filter(row=>row.status==='pending'),bound=await boundTo(waiting.map(row=>row.id));
  expect(datesOf(waiting)).toEqual(from(1).filter(date=>date!==day(5)));
  for(const date of datesOf(waiting))expect(bound.get(date)?.revisionId,date).toBe(date<day(3)?own:switched.id);

  await approve(approver,planOn(after,day(4),'pending').id);
  await clockOnSetting(b,ctx,worker.employmentId,day(4),'in','09:00:00');await clockOnSetting(b,ctx,worker.employmentId,day(4),'out','19:30:00');
  expect(transferableMinutes(await countedOvertime(ctx,worker.employmentId,day(4))),'by the pattern: 18:00 to 19:30').toBe(90);
 },300_000);

 it('with no auto plan to file again, the switch queues nothing',async()=>{
  const {ruleId,shiftId}=await weekShift(),versionId=await activePattern(b,ctx);
  await workerOn(shiftId,'Fictional Unplanned');
  await ownRulesSetting(b,ctx,{ruleId,versionId,effectiveFrom:day(1),over:{}});
  expect(await switchOvertimeRules(ctx,{companyId:b.companyId,comparisonId:await checkedFor(day(3))})).toMatchObject({effectiveFrom:day(3)});
  expect(await jobs()).toHaveLength(0);
 },300_000);
});

describe('a changed employer',()=>{
 it('files the waiting plans of the dates with the new employer again, and lists the approved one',async()=>{
  const {shiftId}=await weekShift(),worker=await workerOn(shiftId,'Fictional Mover');
  const [next]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'Fictional Next Employer Sdn Bhd'}).returning();
  const [department]=await owner.db.insert(schema.department).values({tenantId:b.tenantId,companyId:next.id,name:'Fictional Next Department'}).returning();
  await configureAttendanceSubmissionFixtures(b,[next.id]);
  await plan(shiftId);await drain(b);
  const before=await autoPlansOf(worker.employmentId),approved=planOn(before,day(9));
  await decideAttendanceCorrection(ctx,{correctionId:approved.id,decision:'approved',expectedStageIndex:0});
  // A dated move from the seventh day on.
  const [present]=await owner.db.select().from(schema.assignment).where(and(eq(schema.assignment.employmentId,worker.employmentId)));
  await owner.db.update(schema.assignment).set({validTo:day(7)}).where(eq(schema.assignment.id,present.id));
  await owner.db.insert(schema.assignment).values({...present,id:randomUUID(),companyId:next.id,departmentId:department.id,validFrom:day(7),validTo:null});

  const run=await runNightly(b,ctx);
  expect(run.result).toMatchObject({withdrawn:7,created:7,refused:0,outdated:1});
  expect(run.result.outdatedPlans).toEqual([expect.objectContaining({id:approved.id,date:day(9),cause:'companyChanged',approved:true})]);
  const after=await autoPlansOf(worker.employmentId),waiting=after.filter(row=>row.status==='pending'),bound=await boundTo(waiting.map(row=>row.id));
  for(const date of datesOf(waiting))expect(bound.get(date)?.companyId,date).toBe(date<day(7)?b.companyId:next.id);
  for(const row of after.filter(row=>row.status==='cancelled'))expect(row.cancellationReason).toBe('auto-preplanned:companyChanged');
  for(const offset of [1,6])expect(planOn(after,day(offset)).id).toBe(planOn(before,day(offset)).id);

  // HR withdraws the approved plan of the former employer: a new one is filed with the employer of the date.
  await cancelAttendanceApplication(ctx,{correctionId:approved.id,kind:'withdrawn',reason:'Moved to another company'});
  expect((await drain(b)).result).toMatchObject({trigger:'rules',withdrawn:0,created:1,refused:0,outdated:0});
  const filed=planOn(await autoPlansOf(worker.employmentId),day(9),'pending');
  expect((await boundTo([filed.id])).get(day(9))).toEqual({companyId:next.id,revisionId:null});
 },300_000);
});
