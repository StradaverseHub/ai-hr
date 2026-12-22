/**
 * Board cd72cebb Stage 2 — a waiting auto plan never outlives the rules it was filed under. A plan is bound to the employer and the
 * dated Overtime Setting of its date when it is filed; payroll refuses an approved plan bound to other rules, and a plan older
 * than a Schedule Group's first setting keeps its date on the older calculation. So the job files the waiting plans again as soon
 * as the setting or the employer of the date changes, a save of the setting starts that run at once, and a plan an approver has
 * already acted on is left and listed for HR, who withdraw it on its application.
 *
 * Real PostgreSQL, workflows, worker ticks and clockings. The Overtime Setting only accepts a future start by the database clock,
 * so dates are counted from today through the HR date owner. All names are invented.
 */
import {randomUUID} from 'node:crypto';
import {and,eq,inArray} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {cancelAttendanceApplication,decideAttendanceCorrection} from '../core/attendance';
import {assignDefaultShift,createShift} from '../core/roster';
import {ensureStandardRule} from '../packs/attendance/service';
import {recordedAttendanceGroupPolicyTx} from '../packs/attendance/policy-selection';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,setModule,type Base} from './harness';
import {configureAttendanceSubmissionFixtures} from './helpers/attendance-submission-fixture';
import {autoPlansOf,datesOf,drain,employeeCtx,groupAdmin,hireOn,participantApprover,planOn,reportsTo,runNightly,seedAutoPreplannedBase,switchOn,type Approver} from './helpers/auto-preplanned-fixture';
import {activePattern,clockOnSetting,countedOvertime,dayFromToday as day,saveOvertimeSetting,transferableMinutes} from './helpers/auto-preplanned-setting-fixture';

let b:Base,ctx:SessionContext;
beforeAll(migrateTestDb);
afterAll(closeAll);
const start=async(levels:1|2=1)=>{await resetDb();b=await seedAutoPreplannedBase({levels});await setModule(b.tenantId,'typed_pay_components',null);ctx=groupAdmin(b);};
beforeEach(()=>start());

/** Tomorrow to the last day of the window: every one is a working day of the seven-day shift. */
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
  const {ruleId,shiftId}=await weekShift(),approver=await participantApprover(b),worker=await workerOn(shiftId,'Fictional Refiled'),versionId=await activePattern(b,ctx);
  const first=await saveOvertimeSetting(b,ctx,{ruleId,versionId,effectiveFrom:day(1),over:{autoMethod:'intersect'}});
  expect(await jobs(),'nothing is planned yet, so the save queues nothing').toHaveLength(0);
  await plan(shiftId);await drain(b);
  const before=await autoPlansOf(worker.employmentId);
  expect(datesOf(before,'pending')).toEqual(from(1));
  expect(new Set([...(await boundTo(before.map(row=>row.id))).values()].map(row=>row.revisionId))).toEqual(new Set([first]));
  const stale=planOn(before,day(5));
  await approve(approver,stale.id);

  const second=await saveOvertimeSetting(b,ctx,{ruleId,versionId,effectiveFrom:day(3),over:{autoMethod:'intersect',roundingMode:'none'}});
  expect((await jobs()).at(-1)).toMatchObject({state:'queued',input:{trigger:'rules'},by:b.adminUserId});
  const run=await drain(b);
  expect(run.result).toMatchObject({trigger:'rules',withdrawn:11,created:11,refused:0,failed:0,outdated:1,news:true});
  expect(run.result.outdatedPlans).toEqual([expect.objectContaining({id:stale.id,date:day(5),cause:'settingChanged',approved:true})]);
  const after=await autoPlansOf(worker.employmentId),waiting=after.filter(row=>row.status==='pending');
  expect(datesOf(waiting)).toEqual(from(1).filter(date=>date!==day(5)));
  expect(after.filter(row=>row.status==='cancelled').every(row=>row.cancellationReason==='auto-preplanned:settingChanged')).toBe(true);
  const bound=await boundTo(waiting.map(row=>row.id));
  for(const date of datesOf(waiting))expect(bound.get(date)?.revisionId,date).toBe(date<day(3)?first:second);
  // Before the start date nothing changed, so the same applications wait.
  for(const offset of [1,2])expect(planOn(after,day(offset)).id).toBe(planOn(before,day(offset)).id);

  // What the approver now approves is counted: 09:00 to 19:30 worked, 18:00 to 20:00 planned, Intersect.
  await approve(approver,planOn(after,day(3),'pending').id);
  await clockOnSetting(b,ctx,worker.employmentId,day(3),'in','09:00:00');await clockOnSetting(b,ctx,worker.employmentId,day(3),'out','19:30:00');
  expect(transferableMinutes(await countedOvertime(ctx,worker.employmentId,day(3)))).toBe(90);

  // A run repeated changes nothing and still lists the approved plan; HR withdraws it on its application, and it stays withdrawn.
  expect((await runNightly(b,ctx)).result).toMatchObject({withdrawn:0,created:0,outdated:1,news:false});
  await cancelAttendanceApplication(ctx,{correctionId:stale.id,kind:'withdrawn',reason:'Filed under the earlier Overtime Setting'});
  expect((await runNightly(b,ctx)).result).toMatchObject({withdrawn:0,created:0,outdated:0,outdatedPlans:[]});
  expect(planOn(await autoPlansOf(worker.employmentId),day(5))).toMatchObject({id:stale.id,status:'cancelled',cancellationReason:'Filed under the earlier Overtime Setting'});
 },300_000);

 it('a waiting plan older than the first setting no longer keeps its date on the older calculation; an approved one does, and is listed',async()=>{
  const {ruleId,shiftId}=await weekShift(),approver=await participantApprover(b);
  const waiting=await workerOn(shiftId,'Fictional Waiting'),decided=await workerOn(shiftId,'Fictional Decided');
  await plan(shiftId);await drain(b);
  const early=await autoPlansOf(decided.employmentId);
  expect(new Set([...(await boundTo(early.map(row=>row.id))).values()].map(row=>row.revisionId)),'no setting yet').toEqual(new Set([null]));
  await approve(approver,planOn(early,day(3)).id);

  const versionId=await activePattern(b,ctx),revision=await saveOvertimeSetting(b,ctx,{ruleId,versionId,effectiveFrom:day(2),over:{autoMethod:'intersect'}});
  const run=await drain(b);
  // Days 2 to 14 for two people, less the approved one.
  expect(run.result).toMatchObject({trigger:'rules',withdrawn:25,created:25,outdated:1});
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
  await saveOvertimeSetting(b,ctx,{ruleId,versionId:null,effectiveFrom:day(3),over:{approval:'manual'}});
  const run=await drain(b);
  expect(run.result).toMatchObject({kept:1,withdrawn:11,created:11,outdated:1});
  expect(run.result.outdatedPlans).toEqual([expect.objectContaining({id:half.id,cause:'settingChanged',approved:false})]);
  expect(planOn(await autoPlansOf(worker.employmentId),day(4))).toMatchObject({id:half.id,status:'pending'});
 },300_000);

 it('saved by an administrator of one company, the run is the group-wide administrator\'s; with nobody left to run it, the save still succeeds',async()=>{
  const {ruleId,shiftId}=await weekShift(),worker=await workerOn(shiftId,'Fictional Scoped');
  await plan(shiftId);await drain(b);
  const userId=await createAppUser(b.tenantId,null,'hr_admin');
  await owner.db.update(schema.roleAssignment).set({companyId:b.companyId}).where(eq(schema.roleAssignment.appUserId,userId));
  const scoped:SessionContext={...adminCtx(b),userId,grants:[{role:'hr_admin',companyId:b.companyId}]};
  const revision=await saveOvertimeSetting(b,scoped,{ruleId,versionId:null,effectiveFrom:day(2),over:{approval:'manual'}});
  expect((await jobs()).at(-1)).toMatchObject({state:'queued',input:{trigger:'rules'},by:b.adminUserId});
  expect((await drain(b)).result).toMatchObject({withdrawn:13,created:13});
  expect((await boundTo([planOn(await autoPlansOf(worker.employmentId),day(6),'pending').id])).get(day(6))?.revisionId).toBe(revision);
  const count=(await jobs()).length;
  await owner.db.delete(schema.roleAssignment).where(eq(schema.roleAssignment.appUserId,b.adminUserId));
  expect(await saveOvertimeSetting(b,scoped,{ruleId,versionId:null,effectiveFrom:day(5),over:{approval:'manual'}})).toEqual(expect.any(String));
  expect(await jobs()).toHaveLength(count);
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
 },300_000);
});
