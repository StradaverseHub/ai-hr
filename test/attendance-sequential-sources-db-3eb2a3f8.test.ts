// Board 3eb2a3f8 (migration 10340): Sequential approval by approver source, on the database owner. A v4 level with
// sequentialSources runs its sources one by one; the mode is the condition within each source. Levels without the key
// (including stored Sequential Approval levels) keep their previous rules. All people, companies and dates are fictional.
import {randomUUID} from 'node:crypto';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {asc,eq,sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {hireEmployee,setReportingLine} from '../core/org';
import {checkIn,checkOut,requestAttendanceCorrection,decideAttendanceCorrection} from '../core/attendance';
import {saveAttendanceWorkflow,ownAttendanceSubmissionRoute} from '../core/attendance-workflow';
import {attendanceOnBehalfPending} from '../core/attendance-on-behalf-pending';
import {sweepAttendanceWorkflowEscalations} from '../core/attendance-workflow-escalation';
import {attendanceV4EditorLevels,type AttendanceV4WorkflowInput,type AttendanceV4Level} from '../lib/attendance-workflow-v4';
import {adminCtx,createAppUser,owner,closeAll,migrateTestDb,resetDb,seedBase,type Base} from './harness';
import {createDatabaseHrDay} from './helpers/database-hr-day';
import {addDaysIso} from '../core/leave-escalation';

let base:Base;
const hrDay=createDatabaseHrDay({pinNode:false,longestCaseMs:120_000});
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async context=>{await hrDay.pin(context);},hrDay.hookTimeoutMs);afterEach(()=>hrDay.release());
beforeEach(async()=>{await resetDb();base=await seedBase();});

type Role='employee'|'manager'|'hr_admin';
type Actor=Awaited<ReturnType<typeof actor>>;
async function actor(name:string,options:{role?:Role;roleCompanyId?:string|null}={}){
 const hired=await hireEmployee(adminCtx(base),{person:{fullName:name,primaryEmail:`${randomUUID()}@example.invalid`},companyId:base.companyId,departmentId:base.deptB,employmentType:'full_time',hiredOn:'2020-01-01'});
 const role=options.role??'employee',roleCompanyId=options.roleCompanyId===undefined?null:options.roleCompanyId;
 const userId=await createAppUser(base.tenantId,hired.personId,role);
 if(roleCompanyId)await owner.db.update(schema.roleAssignment).set({companyId:roleCompanyId}).where(eq(schema.roleAssignment.appUserId,userId));
 const ctx:SessionContext={...adminCtx(base),userId,personId:hired.personId,roles:[role],grants:[{role,companyId:roleCompanyId}]};
 return{...hired,ctx,userId};
}
const reports=(subordinate:Actor,manager:Actor)=>setReportingLine(adminCtx(base),{subordinateEmploymentId:subordinate.employmentId,managerEmploymentId:manager.employmentId,lineType:'administrative',validFrom:'2020-01-01'});
const superior=(depth:number):AttendanceV4Level['sources'][number]=>({kind:'direct_manager',depth});
const named=(...people:Actor[]):AttendanceV4Level['sources'][number]=>({kind:'specific_employee',employmentIds:people.map(p=>p.employmentId)});
const level=(sources:AttendanceV4Level['sources'],patch:Partial<AttendanceV4Level>={}):AttendanceV4Level=>({name:'Level 1',mode:'any_one',sources,hrAlternative:false,...patch});
const bySource=(sources:AttendanceV4Level['sources'],mode:'any_one'|'all_required',patch:Partial<AttendanceV4Level>={})=>level(sources,{mode,sequentialSources:true,...patch});
function workflow(employees:Actor[],stages:AttendanceV4Level[],applicationType:'irregularity'|'self_overtime'='irregularity'):AttendanceV4WorkflowInput{
 return{companyId:base.companyId,applicationType,routingVersion:4,code:'SQS_'+randomUUID().slice(0,8),name:'Fictional 3eb2a3f8 workflow',priority:100,active:true,criteria:{employeeIds:employees.map(e=>e.employmentId)},stages:stages.map((stage,index)=>({...stage,name:`Level ${index+1}`})),cc:[]};
}
async function submit(applicant:Actor){
 const date=hrDay.today(),root=adminCtx(base);
 await checkIn(root,{employmentId:applicant.employmentId,date,time:'08:00',manual:true});await checkOut(root,{employmentId:applicant.employmentId,date,time:'17:00',manual:true});
 return (await requestAttendanceCorrection(applicant.ctx,{employmentId:applicant.employmentId,date,checkIn:'09:00',checkOut:'18:00',reason:'Fictional 3eb2a3f8 verification'})).correctionId;
}
/** A Self Overtime plan for a future day (two of them never collide on one date). */
const plan=async(applicant:Actor,daysAhead:number)=>(await requestAttendanceCorrection(applicant.ctx,{employmentId:applicant.employmentId,date:addDaysIso(hrDay.today(),daysAhead),requestedOtMinutes:60,requestKind:'self_overtime',reason:'Fictional 3eb2a3f8 overtime'})).correctionId;
const requestOf=async(correctionId:string)=>(await owner.db.select().from(schema.attendanceWorkflowRequest).where(eq(schema.attendanceWorkflowRequest.correctionId,correctionId)))[0];
const statusOf=async(correctionId:string)=>(await owner.db.select({status:schema.attendanceCorrection.status}).from(schema.attendanceCorrection).where(eq(schema.attendanceCorrection.id,correctionId)))[0]?.status;
const decide=(who:Actor,correctionId:string,stage:number,slot:string,decision:'approved'|'rejected'='approved')=>decideAttendanceCorrection(who.ctx,{correctionId,decision,expectedStageIndex:stage,expectedParticipantSlot:slot,...(decision==='rejected'?{rejectReason:'Fictional rejection'}:{})});
const decideFor=(by:Actor,designated:Actor,id:string,stage:number,slot:string)=>decideAttendanceCorrection(by.ctx,{correctionId:id,decision:'approved',expectedStageIndex:stage,expectedParticipantSlot:slot,onBehalfOfEmploymentId:designated.employmentId});
/** The slot this person may decide now, by the database owner (null when it is not their turn). */
const slotOf=async(who:Actor,correctionId:string)=>{
 const [row]=await withTenant(who.ctx,tx=>tx.execute<{slot:{slot:string}|null}>(sql`select app.attendance_workflow_v3_decision_slot(${correctionId}::uuid) as slot`));
 return row?.slot?.slot??null;
};
/** Who a chase notification would go to now (0817 app.attendance_chase_outstanding over the outstanding owner). */
const chased=async(correctionId:string)=>(await withTenant(adminCtx(base),tx=>tx.execute<{participant_slot:string}>(sql`select participant_slot from app.attendance_chase_outstanding(${correctionId}::uuid) order by participant_slot`))).map(r=>r.participant_slot);
const resolveAs=(who:Actor,subject:Actor,stages:unknown)=>withTenant(who.ctx,async tx=>(await tx.execute<{result:{ok:boolean;stages?:Record<string,unknown>[];problem?:{code:string;levelIndex:number}}}>(sql`select app.attendance_workflow_resolve_v4(${subject.employmentId}::uuid,${JSON.stringify(stages)}::jsonb,'[]'::jsonb) as result`))[0].result);

describe('resolution: the key is frozen only when set, and refused where it has no meaning',()=>{
 it('freezes sequentialSources with each approver\'s source; an untouched level resolves exactly as before',async()=>{
  const applicant=await actor('Fictional resolver applicant'),boss=await actor('Fictional resolver superior'),x=await actor('Fictional resolver X'),y=await actor('Fictional resolver Y');
  await reports(applicant,boss);
  const sources=[named(x,y),superior(1)];
  const plain=await resolveAs(applicant,applicant,[level(sources,{mode:'all_required'})]);
  const keyed=await resolveAs(applicant,applicant,[bySource(sources,'all_required')]);
  expect(plain.ok).toBe(true);expect(keyed.ok).toBe(true);
  expect(plain.stages![0]).not.toHaveProperty('sequentialSources');
  expect(keyed.stages![0].sequentialSources).toBe(true);
  // The key is the only difference: same approvers, slots and sources, in the same order.
  const {sequentialSources:_k,...rest}=keyed.stages![0];
  expect(rest).toEqual(plain.stages![0]);
  expect((keyed.stages![0].approvers as {slot:string;sourceIndex:number;employmentId:string}[]).map(a=>[a.slot,a.sourceIndex,a.employmentId]))
   .toEqual([['0:0',0,x.employmentId],['0:1',0,y.employmentId],['0:2',1,boss.employmentId]]);
 });
 it('refuses the key with Sequential Approval, with one source and with a value other than true',async()=>{
  const applicant=await actor('Fictional refusal applicant'),x=await actor('Fictional refusal X'),y=await actor('Fictional refusal Y');
  expect((await resolveAs(applicant,applicant,[bySource([named(x),named(y)],'all_required',{mode:'sequential'})])).problem).toMatchObject({code:'invalid_mode',levelIndex:0});
  expect((await resolveAs(applicant,applicant,[bySource([named(x,y)],'any_one')])).problem).toMatchObject({code:'invalid_source',levelIndex:0});
  expect((await resolveAs(applicant,applicant,[{...level([named(x),named(y)]),sequentialSources:false}])).problem).toMatchObject({code:'invalid_level',levelIndex:0});
  await expect(saveAttendanceWorkflow(adminCtx(base),workflow([applicant],[bySource([named(x)],'any_one')]))).rejects.toThrow();
 });
 it('still refuses self-approval and the same person twice in a by-source level',async()=>{
  const applicant=await actor('Fictional self applicant'),boss=await actor('Fictional duplicate superior'),x=await actor('Fictional duplicate X');
  await reports(applicant,boss);
  expect((await resolveAs(applicant,applicant,[bySource([named(x),named(applicant)],'any_one')])).problem?.code).toBe('self_approval');
  expect((await resolveAs(applicant,applicant,[bySource([superior(1),named(boss)],'any_one')])).problem?.code).toMatch(/^duplicate_(employment|person)$/);
 });
});

describe('runtime: sources one by one',()=>{
 async function routed(mode:'any_one'|'all_required'){
  const applicant=await actor('Fictional matrix applicant'),boss=await actor('Fictional matrix superior'),x=await actor('Fictional HR executive X'),y=await actor('Fictional HR executive Y'),z=await actor('Fictional department head Z');
  const hr=await actor('Fictional final HR',{role:'hr_admin'});
  await reports(applicant,boss);
  await saveAttendanceWorkflow(adminCtx(base),workflow([applicant],[bySource([named(x,y),superior(1),named(z)],mode),level([named(hr)])]));
  const id=await submit(applicant);
  return {applicant,boss,x,y,z,hr,id,request:await requestOf(id)};
 }
 it('any one approver per source: only the active source may act and is chased; the level ends after the last source',async()=>{
  const f=await routed('any_one');
  expect(f.request.stages[0]).toMatchObject({mode:'any_one',sequentialSources:true});
  // The panel before Submit names the first source only.
  expect(await ownAttendanceSubmissionRoute(f.applicant.ctx,f.applicant.employmentId,'irregularity')).toMatchObject({available:true,firstApprovers:[{name:'Fictional HR executive X'},{name:'Fictional HR executive Y'}]});
  expect(await chased(f.id)).toEqual(['0:0','0:1']);
  expect([await slotOf(f.x,f.id),await slotOf(f.y,f.id),await slotOf(f.boss,f.id),await slotOf(f.z,f.id)]).toEqual(['0:0','0:1',null,null]);
  await expect(decide(f.boss,f.id,0,'0:2')).rejects.toThrow();
  await decide(f.y,f.id,0,'0:1');
  // Source 1 is done by one approval: X may no longer act, the superior is now asked.
  expect((await requestOf(f.id)).currentStage).toBe(0);
  expect([await slotOf(f.x,f.id),await slotOf(f.boss,f.id),await slotOf(f.z,f.id)]).toEqual([null,'0:2',null]);
  expect(await chased(f.id)).toEqual(['0:2']);
  await expect(decide(f.x,f.id,0,'0:0')).rejects.toThrow();
  await decide(f.boss,f.id,0,'0:2');
  expect(await chased(f.id)).toEqual(['0:3']);
  await decide(f.z,f.id,0,'0:3');
  expect((await requestOf(f.id)).currentStage).toBe(1);
  await decide(f.hr,f.id,1,'1:0');
  expect(await statusOf(f.id)).toBe('approved');
 });
 it('everyone per source: a source waits for all its people, in any order, before the next one',async()=>{
  const f=await routed('all_required');
  expect(await chased(f.id)).toEqual(['0:0','0:1']);
  await decide(f.y,f.id,0,'0:1');
  expect([await slotOf(f.x,f.id),await slotOf(f.boss,f.id)]).toEqual(['0:0',null]);
  await decide(f.x,f.id,0,'0:0');
  expect(await chased(f.id)).toEqual(['0:2']);
  await decide(f.boss,f.id,0,'0:2');
  await decide(f.z,f.id,0,'0:3');
  expect((await requestOf(f.id)).currentStage).toBe(1);
 });
 it('a rejection in a later source ends the request',async()=>{
  const f=await routed('any_one');
  await decide(f.x,f.id,0,'0:0');
  await decide(f.boss,f.id,0,'0:2','rejected');
  expect(await statusOf(f.id)).toBe('rejected');
  expect(await slotOf(f.z,f.id)).toBeNull();
 });
 it('a superior source skipped at submission is passed over',async()=>{
  const applicant=await actor('Fictional short-chain applicant'),boss=await actor('Fictional only superior'),x=await actor('Fictional skip X'),z=await actor('Fictional skip Z'),hr=await actor('Fictional skip HR',{role:'hr_admin'});
  await reports(applicant,boss);
  await saveAttendanceWorkflow(adminCtx(base),workflow([applicant],[bySource([named(x),superior(2),named(z)],'any_one'),level([named(hr)])]));
  const id=await submit(applicant),request=await requestOf(id);
  expect(request.stages[0].approvers.map(a=>[a.employmentId,a.sourceIndex])).toEqual([[x.employmentId,0],[z.employmentId,1]]);
  await decide(x,id,0,'0:0');
  expect(await slotOf(z,id)).toBe('0:1');
  await decide(z,id,0,'0:1');
  expect((await requestOf(id)).currentStage).toBe(1);
 });
 it('a delegate and Approve On Behalf follow the turn',async()=>{
  const f=await routed('any_one');
  const stand=await actor('Fictional delegate',{role:'manager'}),own=await actor('Fictional delegate report');
  // The stand-in must hold Z's approval level (R51): give both one direct report.
  const zOwn=await actor('Fictional Z report');
  await reports(own,stand);
  await reports(zOwn,f.z);
  await setReportingLine(adminCtx(base),{subordinateEmploymentId:f.z.employmentId,managerEmploymentId:stand.employmentId,lineType:'delegate',validFrom:'2020-01-01',validTo:null,reason:'Fictional cover',scopes:[{module:'attendance',taskType:'attendance.correction'}]});
  const hr=await actor('Fictional acting HR',{role:'hr_admin',roleCompanyId:base.companyId});
  // Source 3 (Z) is not active yet: neither Z's delegate nor HR on Z's behalf may act.
  expect(await slotOf(stand,f.id)).toBeNull();
  expect((await attendanceOnBehalfPending(hr.ctx,{filters:{},open:f.z.employmentId}))?.opened).toBeNull();
  await expect(decideFor(hr,f.z,f.id,0,'0:3')).rejects.toThrow();
  await decideFor(hr,f.x,f.id,0,'0:0');
  await decide(f.boss,f.id,0,'0:2');
  // Now it is Z's source: the delegate may act for Z.
  expect(await slotOf(stand,f.id)).toBe('0:3');
  await decide(stand,f.id,0,'0:3');
  expect((await requestOf(f.id)).currentStage).toBe(1);
 });
 it('escalation is per level: the period runs out while source 1 is pending and the request moves on',async()=>{
  const applicant=await actor('Fictional escalation applicant'),x=await actor('Fictional escalation X'),y=await actor('Fictional escalation Y'),hr=await actor('Fictional escalation HR',{role:'hr_admin'});
  await saveAttendanceWorkflow(adminCtx(base),workflow([applicant],[bySource([named(x),named(y)],'all_required',{escalateAfterDays:3}),level([named(hr)])]));
  const id=await submit(applicant),request=await requestOf(id);
  await owner.client.begin(async tx=>{await tx`set local session_replication_role = replica`;
   await tx`update attendance_workflow_request set escalate_on=escalate_on-4,stage_reached_at=stage_reached_at-make_interval(days=>4) where id=${request.id}::uuid and escalate_on is not null`;});
  expect(await sweepAttendanceWorkflowEscalations({...adminCtx(base),userId:undefined},{})).toMatchObject({escalated:1});
  expect((await requestOf(id)).currentStage).toBe(1);
  const [row]=await owner.db.select().from(schema.attendanceWorkflowEscalation).where(eq(schema.attendanceWorkflowEscalation.requestId,request.id)).orderBy(asc(schema.attendanceWorkflowEscalation.stageIndex));
  expect(row).toMatchObject({stageIndex:0,nextStageIndex:1,partialDecisions:[]});
  expect(await slotOf(y,id)).toBeNull();
  await decide(hr,id,1,'1:0');
  expect(await statusOf(id)).toBe('approved');
 });
});

describe('stored Sequential Approval levels are unchanged until the workflow is re-saved',()=>{
 it('runs one person at a time; after re-saving the opened (split) form the same applicant gets the same order',async()=>{
  const applicant=await actor('Fictional stored applicant'),x=await actor('Fictional stored X'),y=await actor('Fictional stored Y'),z=await actor('Fictional stored Z'),hr=await actor('Fictional stored HR',{role:'hr_admin'});
  const stored=[level([named(x,y),named(z)],{mode:'sequential'}),level([named(hr)])];
  const saved=await saveAttendanceWorkflow(adminCtx(base),workflow([applicant],stored,'self_overtime'));
  const before=await plan(applicant,1);
  expect((await requestOf(before)).stages[0]).not.toHaveProperty('sequentialSources');
  expect([await slotOf(x,before),await slotOf(y,before),await slotOf(z,before)]).toEqual(['0:0',null,null]);
  await decide(x,before,0,'0:0');
  expect([await slotOf(y,before),await slotOf(z,before)]).toEqual(['0:1',null]);
  // HR opens and saves the workflow: the level becomes Everyone needs to approve, sources one by one, split per person.
  const opened=attendanceV4EditorLevels(stored);
  expect(opened.levels[0]).toMatchObject({mode:'all_required',sequentialSources:true,sources:[named(x),named(y),named(z)]});
  await saveAttendanceWorkflow(adminCtx(base),{...workflow([applicant],opened.levels,'self_overtime'),code:saved.code,expectedVersion:1},saved.lineageId);
  // The request already submitted keeps its frozen route and its one-at-a-time order.
  expect([await slotOf(y,before),await slotOf(z,before)]).toEqual(['0:1',null]);
  const after=await plan(applicant,2);
  expect((await requestOf(after)).stages[0]).toMatchObject({mode:'all_required',sequentialSources:true});
  const order:string[]=[];
  for(const who of [x,y,z]){
   for(const candidate of [x,y,z])if(await slotOf(candidate,after))order.push(candidate.employmentId);
   await decide(who,after,0,(await slotOf(who,after))!);
  }
  expect(order).toEqual([x.employmentId,y.employmentId,z.employmentId]);
  expect((await requestOf(after)).currentStage).toBe(1);
 });
});
