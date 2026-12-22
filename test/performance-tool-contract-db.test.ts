/** AI-native rebuild, phase 4 slice P4-1 — the Performance reads, on real goals and real check-ins, as real fixture logins
 * on fictional data.
 *
 *  1. The employee reads their own goals (performance.own_goals), newest first, as where each stands, its cycle, its due
 *     date and whether it is past due; and their own check-ins (performance.own_check_ins) as the day and where each
 *     stands. No goal title, cycle name, description, measure, target, weight, progress, note, name, date or record id
 *     leaves unheld, and a planner on an open turn still reads no goal title or cycle name.
 *  2. Nobody reads another person's goals or check-ins through them: not a colleague, not the manager who may see the
 *     report's goals and runs the report's check-ins, not a login of another tenant. A context that borrows the
 *     employee's person record is refused before the owner is reached.
 *  3. The tool session offers both reads only while Performance is active, they take no input, and the model's reply
 *     carries no held value. */
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import type {SessionContext} from '../db/client';
import {hireEmployee,setReportingLine} from '../core/org';
import {grantAssistant} from '../core/assistant-grant';
import {DisclosureLedger} from '../core/harness/disclosure';
import {discloseFixedReply,openToolSession,readTool} from '../core/tool-catalogue';
import {invokeRead,revealInProduct,toolByName,type ToolContract} from '../core/tool-contract';
import {todayInKualaLumpur} from '../lib/hr-date';
import {addHrDays} from '../lib/today/audience';
import {cancelCheckIn,completeCheckIn,createCycle,createGoal,openCycle,scheduleCheckIn,updateGoalProgress} from '../packs/performance/service';
import {adminCtx,closeAll,createAppUser,entitledCtx,migrateTestDb,resetDb,seedBase,setModule,type Base} from './harness';
import {openDisclosure} from './helpers/turn-disclosure';

type Role='employee'|'manager';
type Login={employmentId:string;personId:string;userId:string;ctx:SessionContext};
const SENTINEL='P41SENTINEL';
const CYCLE='Fictional Review Cycle '+SENTINEL,GOAL_LATE='Fictional Late Goal '+SENTINEL,GOAL_DONE='Fictional Done Goal '+SENTINEL;
const COLLEAGUE_GOAL='Fictional Colleague Goal '+SENTINEL,MANAGER='Fictional Performance Manager';
const READS=['performance.own_check_ins','performance.own_goals'];
let b:Base,employee:Login,manager:Login,colleague:Login;
let today:string,lateDue:string,doneDue:string,upcoming:string,held:string,dropped:string,ids:string[];
const group=(base:Base)=>({...adminCtx(base),grants:[{role:'hr_admin' as const,companyId:null}]}) as SessionContext;

async function login(base:Base,name:string,role:Role='employee'):Promise<Login>{
 const hired=await hireEmployee(group(base),{person:{fullName:name,primaryEmail:randomUUID()+'@fixture.test'},companyId:base.companyId,departmentId:base.deptA,
  employmentType:'full_time',hiredOn:'2020-01-01'});
 const userId=await createAppUser(base.tenantId,hired.personId,role);
 await grantAssistant(group(base),{appUserId:userId});
 return {employmentId:hired.employmentId as string,personId:hired.personId,userId,
  ctx:{...await entitledCtx(base,[role]),userId,personId:hired.personId,roles:[role],grants:[{role,companyId:null}]} as SessionContext};
}
const contract=(name:string):ToolContract=>{const found=toolByName(name);if(!found)throw Error('no contract named '+name);return found;};
async function read(who:Login|{ctx:SessionContext},name:string){
 const result=await invokeRead(contract(name),who.ctx,{});
 if(!result.ok)throw Error(name+' was refused: '+JSON.stringify(result.refusal));
 return {product:revealInProduct(result.output.value),sent:JSON.stringify(result.output.value)};
}

beforeAll(async()=>{vi.stubEnv('AI_CONFIG_SECRET','fictional-performance-contract-storage-passphrase-12345');await migrateTestDb();},120_000);
afterAll(async()=>{vi.unstubAllEnvs();await closeAll();});
beforeEach(async()=>{
 await resetDb();
 b=await seedBase();
 await setModule(b.tenantId,'assistant','active');
 await setModule(b.tenantId,'performance','active');
 employee=await login(b,'Fictional Performance Employee');
 manager=await login(b,MANAGER,'manager');
 colleague=await login(b,'Fictional Performance Colleague');
 await setReportingLine(adminCtx(b),{subordinateEmploymentId:employee.employmentId,managerEmploymentId:manager.employmentId,lineType:'administrative',validFrom:'2020-01-01'});
 // One open standard cycle, so the employee has a review in it and may see its name.
 const {cycleId}=await createCycle(adminCtx(b),{name:CYCLE,companyId:b.companyId,periodStart:'2026-01-01',periodEnd:'2026-12-31',assessmentWorkflow:false});
 await openCycle(adminCtx(b),{cycleId});
 today=todayInKualaLumpur();
 lateDue=addHrDays(today,-5);doneDue=addHrDays(today,-2);upcoming=addHrDays(today,7);held=addHrDays(today,-7);dropped=addHrDays(today,-14);
 // The employee's own goals: one in the cycle, still active after its due date; then one outside any cycle, achieved.
 const late=await createGoal(employee.ctx,{employmentId:employee.employmentId,cycleId,title:GOAL_LATE,description:'Fictional description '+SENTINEL,
  metric:'Fictional measure '+SENTINEL,target:'Fictional target '+SENTINEL,weight:37,dueOn:lateDue});
 const done=await createGoal(employee.ctx,{employmentId:employee.employmentId,title:GOAL_DONE,dueOn:doneDue});
 await updateGoalProgress(employee.ctx,{goalId:done.id,progress:83,status:'achieved'});
 const other=await createGoal(colleague.ctx,{employmentId:colleague.employmentId,title:COLLEAGUE_GOAL});
 // The manager's check-ins with the employee: one to come, one held (with notes), one cancelled.
 const next=await scheduleCheckIn(manager.ctx,{subjectEmploymentId:employee.employmentId,scheduledOn:upcoming,notes:'Fictional agenda '+SENTINEL});
 const past=await scheduleCheckIn(manager.ctx,{subjectEmploymentId:employee.employmentId,scheduledOn:held});
 await completeCheckIn(manager.ctx,{checkinId:past.id,notes:'Fictional notes '+SENTINEL});
 const off=await scheduleCheckIn(manager.ctx,{subjectEmploymentId:employee.employmentId,scheduledOn:dropped});
 await cancelCheckIn(manager.ctx,{checkinId:off.id});
 ids=[cycleId,late.id,done.id,other.id,next.id,past.id,off.id,employee.employmentId,manager.employmentId,colleague.employmentId];
},120_000);

/** Everything that must never leave unheld, whichever read sends it. */
const unheld=()=>[SENTINEL,CYCLE,GOAL_LATE,GOAL_DONE,COLLEAGUE_GOAL,MANAGER,'Fictional description','Fictional measure','Fictional target',
 'Fictional agenda','Fictional notes',lateDue,doneDue,upcoming,held,dropped,...ids];
/** Keys a read must never carry, at any depth. */
const FORBIDDEN_KEYS=['description','metric','target','weight','progress','notes','manager','subject','id','employmentId','cycleId',
 'overallRating','finalScore','abcClass','selfRating','managerRating'];
const NO_GOALS={goals:[],moreGoals:false},NO_CHECK_INS={checkIns:[],moreCheckIns:false};

describe('the caller\'s own goals and check-ins',()=>{
 it('reads the goals newest first as where each stands, its cycle, its due date and whether it is past due',async()=>{
  const {product,sent}=await read(employee,'performance.own_goals');
  expect(product).toEqual({moreGoals:false,goals:[
   {title:GOAL_DONE,status:'achieved',cycle:null,dueOn:doneDue,overdue:false},
   {title:GOAL_LATE,status:'active',cycle:CYCLE,dueOn:lateDue,overdue:true}]});
  for(const hidden of unheld())expect(sent,hidden).not.toContain(hidden);
  for(const key of FORBIDDEN_KEYS)expect(sent,key).not.toContain('"'+key+'"');
  expect(sent).toContain('achieved');
 });

 it('reads the check-ins latest day first as the day and where each stands, with no notes or names',async()=>{
  const {product,sent}=await read(employee,'performance.own_check_ins');
  expect(product).toEqual({moreCheckIns:false,checkIns:[
   {scheduledOn:upcoming,status:'scheduled'},{scheduledOn:held,status:'completed'},{scheduledOn:dropped,status:'cancelled'}]});
  for(const hidden of unheld())expect(sent,hidden).not.toContain(hidden);
  for(const key of FORBIDDEN_KEYS)expect(sent,key).not.toContain('"'+key+'"');
  expect(sent).toContain('cancelled');
 });

 it('gives a planner on an open turn the statuses and the caller\'s own dates, never a goal title or cycle name',async()=>{
  const session=await openToolSession(employee.ctx,{companyId:b.companyId});
  const reply=await readTool(session,{name:'performance.own_goals',input:{}});
  const done=discloseFixedReply(reply,contract('performance.own_goals').output,new DisclosureLedger('p41'),openDisclosure());
  if(!done.reply.ok)throw Error('refused');
  const planner=done.reply.output as {goals:{title:string;status:string;cycle:string|null;dueOn:string;overdue:boolean}[]};
  expect(planner.goals.map(goal=>[goal.status,goal.dueOn,goal.overdue])).toEqual([['achieved',doneDue,false],['active',lateDue,true]]);
  const text=JSON.stringify(done.reply);
  for(const hidden of [SENTINEL,CYCLE,GOAL_LATE,GOAL_DONE])expect(text,hidden).not.toContain(hidden);
  expect(planner.goals[1].title.length).toBeGreaterThan(0);
  expect(planner.goals[1].cycle).not.toBeNull();
  expect(done.applied.withheld).toEqual(expect.arrayContaining(['goals[0].title','goals[1].title','goals[1].cycle']));
 });
});

describe('someone else',()=>{
 it('reads only their own: a colleague, the manager who runs the employee\'s check-ins, and a login of another tenant',async()=>{
  expect((await read(colleague,'performance.own_goals')).product).toEqual({moreGoals:false,goals:[
   {title:COLLEAGUE_GOAL,status:'active',cycle:null,dueOn:null,overdue:false}]});
  expect((await read(colleague,'performance.own_check_ins')).product).toEqual(NO_CHECK_INS);
  // The manager may see the report's goals on My Team and runs the report's check-ins: neither is the manager's own.
  expect((await read(manager,'performance.own_goals')).product).toEqual(NO_GOALS);
  expect((await read(manager,'performance.own_check_ins')).product).toEqual(NO_CHECK_INS);
  const foreignBase=await seedBase();
  await setModule(foreignBase.tenantId,'assistant','active');
  await setModule(foreignBase.tenantId,'performance','active');
  const foreign=await login(foreignBase,'Fictional Other Tenant Employee');
  expect((await read(foreign,'performance.own_goals')).product).toEqual(NO_GOALS);
  expect((await read(foreign,'performance.own_check_ins')).product).toEqual(NO_CHECK_INS);
 });

 it('refuses a context that borrows the employee\'s person record, before the owner is reached',async()=>{
  const borrowed={...colleague.ctx,personId:employee.personId} as SessionContext;
  for(const name of READS){
   const result=await invokeRead(contract(name),borrowed,{});
   expect(result,name).toMatchObject({ok:false,tool:name,refusal:{kind:'caller_not_confirmed'}});
   for(const hidden of unheld())expect(JSON.stringify(result),name+' '+hidden).not.toContain(hidden);
  }
 });
});

describe('the tool session',()=>{
 it('offers both reads while Performance is active, takes no input, and the model\'s reply holds every personal value',async()=>{
  const session=await openToolSession(employee.ctx,{companyId:b.companyId});
  expect(session.tools.map(entry=>entry.name).filter(name=>name.startsWith('performance.'))).toEqual(READS);
  for(const name of READS){
   const reply=await readTool(session,{name,input:{}});
   expect(reply,name).toMatchObject({ok:true,tool:'read',name});
   for(const hidden of unheld())expect(JSON.stringify(reply),name+' '+hidden).not.toContain(hidden);
   // The model may not pass anything: neither read takes input, so it cannot name another employment.
   expect(await readTool(session,{name,input:{employmentId:colleague.employmentId}}),name).toMatchObject({ok:false,refusal:{kind:'invalid_input'}});
  }

  await setModule(b.tenantId,'performance','disabled');
  // The same login, with the tenant's modules read again after the switch-off.
  const off=await openToolSession({...employee.ctx,entitlements:(await entitledCtx(b,['employee'])).entitlements},{companyId:b.companyId});
  expect(off.tools.map(entry=>entry.name).filter(name=>name.startsWith('performance.'))).toEqual([]);
  for(const name of READS)expect(await readTool(off,{name,input:{}}),name).toEqual({ok:false,tool:'read',refusal:{kind:'unknown_tool'}});
 });
});
