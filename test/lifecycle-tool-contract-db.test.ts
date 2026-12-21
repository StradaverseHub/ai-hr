/** AI-native rebuild, phase 3 slice P3-1 — the Lifecycle reads, on a real On/Off Boarding (V9) case, as real fixture
 * logins on fictional data.
 *
 *  1. The leaver reads their own offboarding as where it stands, the last working day and their own task; the task
 *     assigned to someone else is not theirs. No name, employee number, case number or date leaves unheld.
 *  2. The person a task is assigned to reads it on the leaver's case, with who the case is about held.
 *  3. A colleague with no case and no assignment, and a login of another tenant, read nothing.
 *  4. The tool session offers both reads only while On/Off Boarding is active, and the model's reply carries no held
 *     value. */
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import type {SessionContext} from '../db/client';
import {hireEmployee} from '../core/org';
import {grantAssistant} from '../core/assistant-grant';
import {openToolSession,readTool} from '../core/tool-catalogue';
import {invokeRead,revealInProduct,toolByName,type ToolContract} from '../core/tool-contract';
import {todayInKualaLumpur} from '../lib/hr-date';
import {addHrDays} from '../lib/today/audience';
import {v9CaseDetail,v9Command,v9CreateOffboarding,v9SaveConfig,v9Setup,v9Workspace} from '../packs/lifecycle/service';
import {adminCtx,closeAll,createAppUser,entitledCtx,migrateTestDb,resetDb,seedBase,setModule,type Base} from './harness';

type Login={employmentId:string;personId:string;userId:string;ctx:SessionContext};
const LEAVER='Fictional Lifecycle Leaver';
let b:Base,admin:SessionContext,leaver:Login,desk:Login,colleague:Login;
let caseId:string,caseNumber:string,employeeNo:string,lastDay:string;
const group=(base:Base)=>({...adminCtx(base),grants:[{role:'hr_admin' as const,companyId:null}]}) as SessionContext;

async function login(base:Base,name:string):Promise<Login>{
 const hired=await hireEmployee(group(base),{person:{fullName:name,primaryEmail:randomUUID()+'@fixture.test'},companyId:base.companyId,departmentId:base.deptA,
  employmentType:'full_time',hiredOn:'2020-01-01'});
 const userId=await createAppUser(base.tenantId,hired.personId,'employee');
 await grantAssistant(group(base),{appUserId:userId});
 return {employmentId:hired.employmentId as string,personId:hired.personId,userId,
  ctx:{...await entitledCtx(base,['employee']),userId,personId:hired.personId,roles:['employee'],grants:[{role:'employee',companyId:null}]} as SessionContext};
}
const contract=(name:string):ToolContract=>{const found=toolByName(name);if(!found)throw Error('no contract named '+name);return found;};
async function read(who:Login,name:string){
 const result=await invokeRead(contract(name),who.ctx,{});
 if(!result.ok)throw Error(name+' was refused: '+JSON.stringify(result.refusal));
 return {product:revealInProduct(result.output.value),sent:JSON.stringify(result.output.value)};
}

beforeAll(async()=>{vi.stubEnv('AI_CONFIG_SECRET','fictional-lifecycle-contract-storage-passphrase-12345');await migrateTestDb();},120_000);
afterAll(async()=>{vi.unstubAllEnvs();await closeAll();});
beforeEach(async()=>{
 await resetDb();
 b=await seedBase();
 await setModule(b.tenantId,'assistant','active');
 await setModule(b.tenantId,'lifecycle','active');
 admin=await entitledCtx(b);
 leaver=await login(b,LEAVER);
 desk=await login(b,'Fictional Lifecycle Desk');
 colleague=await login(b,'Fictional Lifecycle Colleague');
 await v9Setup(admin);
 // One offboarding checklist: a task for the leaver, and one for the desk team that HR assigns to its one member.
 const config=(await v9Workspace(admin)).config!;
 const team=config.groups.find(entry=>entry.name==='Group Tech')!;
 team.members=[desk.userId];
 config.checklists=[...config.checklists.filter(checklist=>checklist.module==='onb'),{id:'fixture-exit',name:'Fictional exit',module:'off',rules:{},tasks:[
  {id:'handover',name:'Fictional handover note',by:'employee',group:null,mode:'manual',opens:null,due:0,required:true,documentTemplate:null,documentAction:'completed'},
  {id:'desk',name:'Fictional desk clearance',by:'group',group:team.id,mode:'manual',opens:null,due:0,required:true,documentTemplate:null,documentAction:'completed'}]}];
 for(const workflow of config.workflows)workflow.status='draft';
 await v9SaveConfig(admin,config.revision,config);
 // The last working day three HR days ago: both tasks are due then, and still open.
 const today=todayInKualaLumpur();
 lastDay=addHrDays(today,-3);
 caseId=await v9CreateOffboarding(admin,{employmentId:leaver.employmentId,type:'Resignation',noticeDate:addHrDays(today,-33),lastDay});
 await v9Command(admin,caseId,1,{type:'submit'});
 const submitted=(await v9CaseDetail(admin,caseId)).case;
 await v9Command(admin,caseId,submitted.revision,{type:'assign',id:'desk',userId:desk.userId});
 caseNumber=submitted.number;employeeNo=submitted.facts.employeeNo;
},120_000);

describe('the caller\'s own case',()=>{
 it('reads the leaver\'s offboarding as where it stands, the last working day and their own task, with nothing personal unheld',async()=>{
  const {product,sent}=await read(leaver,'lifecycle.own_case');
  expect(product).toEqual([expect.objectContaining({module:'offboarding',state:'submitted',joinDate:null,lastDay,documents:[],equipment:[],
   tasks:[{name:'Fictional handover note',status:'todo',dueOn:lastDay,overdue:true,required:true}]})]);
  // The desk's task is assigned to someone else: it is not the leaver's to do.
  expect(JSON.stringify(product)).not.toContain('Fictional desk clearance');
  for(const hidden of [LEAVER,caseId,caseNumber,employeeNo,lastDay,'Fictional handover note'])expect(sent,hidden).not.toContain(hidden);
  expect(employeeNo.length).toBeGreaterThan(0);
 });

 it('reads nothing for a caller with no case of their own',async()=>{
  for(const who of [desk,colleague])expect((await read(who,'lifecycle.own_case')).product,who.userId).toEqual([]);
 });
});

describe('the work assigned to the caller',()=>{
 it('reads the desk\'s task on the leaver\'s case, with who it is about held',async()=>{
  const {product,sent}=await read(desk,'lifecycle.assigned_work');
  expect(product).toEqual({more:false,cases:[expect.objectContaining({module:'offboarding',state:'submitted',employee:LEAVER,joinDate:null,lastDay,
   tasks:[{name:'Fictional desk clearance',status:'todo',dueOn:lastDay,overdue:true}]})]});
  expect(JSON.stringify(product)).not.toContain('Fictional handover note');
  for(const hidden of [LEAVER,caseId,caseNumber,employeeNo,lastDay,'Fictional desk clearance'])expect(sent,hidden).not.toContain(hidden);
 });

 it('reads nothing for the leaver, a colleague with no assignment, or a login of another tenant',async()=>{
  for(const who of [leaver,colleague])expect((await read(who,'lifecycle.assigned_work')).product,who.userId).toEqual({cases:[],more:false});
  const foreignBase=await seedBase();
  await setModule(foreignBase.tenantId,'assistant','active');
  await setModule(foreignBase.tenantId,'lifecycle','active');
  const foreign=await login(foreignBase,'Fictional Other Tenant Employee');
  expect((await read(foreign,'lifecycle.own_case')).product).toEqual([]);
  expect((await read(foreign,'lifecycle.assigned_work')).product).toEqual({cases:[],more:false});
 });
});

describe('the tool session',()=>{
 it('offers both reads while On/Off Boarding is active, and the model\'s reply holds every personal value',async()=>{
  const session=await openToolSession(leaver.ctx,{companyId:b.companyId});
  expect(session.tools.map(entry=>entry.name).filter(name=>name.startsWith('lifecycle.'))).toEqual(['lifecycle.assigned_work','lifecycle.own_case']);
  const reply=await readTool(session,{name:'lifecycle.own_case',input:{}});
  expect(reply).toMatchObject({ok:true,tool:'read',name:'lifecycle.own_case'});
  for(const hidden of [LEAVER,caseId,caseNumber,employeeNo,lastDay,'Fictional handover note'])expect(JSON.stringify(reply),hidden).not.toContain(hidden);
  // The model may not pass anything: the reads take no input.
  expect(await readTool(session,{name:'lifecycle.own_case',input:{employmentId:leaver.employmentId}})).toMatchObject({ok:false,refusal:{kind:'invalid_input'}});

  await setModule(b.tenantId,'lifecycle','disabled');
  const off=await openToolSession({...leaver.ctx,...await entitledCtx(b,['employee']),userId:leaver.userId,personId:leaver.personId,roles:['employee']},{companyId:b.companyId});
  expect(off.tools.map(entry=>entry.name).filter(name=>name.startsWith('lifecycle.'))).toEqual([]);
 });
});
