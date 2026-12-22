/** AI-native rebuild, phase 3 slice P3-4 — Recruitment › Approvals as a tool on the module's staff row, on real requisitions
 * and a real offer, as real fixture logins on fictional data.
 *
 *  1. An approver reads the steps waiting for them (recruitment.my_approvals): a requisition as its title, how many people
 *     it is for and the step it is at; an offer as its step only. A step that has moved on to the next approver is no
 *     longer theirs; it is the next approver's. No requisition number, record id, company, candidate, job, amount or
 *     typed comment leaves unheld.
 *  2. An HR administrator is allowed and reads nothing that is not waiting for them; an employee with no step reads none.
 *     A login of another tenant reads none of this tenant's steps.
 *  3. The tool session: the Recruitment row's own rule decides who is offered the read. The approver is (their approval
 *     step puts the row in their menu), an employee on no job team, interview or step is not and is answered as if the
 *     tool did not exist, and the HR administrator is by grant. It takes no input, and the model's reply carries no held
 *     value. */
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import type {SessionContext} from '../db/client';
import {jobGrade} from '../db/schema';
import {hireEmployee} from '../core/org';
import {grantAssistant} from '../core/assistant-grant';
import {openToolSession,readTool} from '../core/tool-catalogue';
import {invokeRead,revealInProduct,toolByName,type ToolContract} from '../core/tool-contract';
import {
 addApplication,createJob,createRequisition,decideOffer,decideRequisition,moveApplication,offerSettings,recruitmentSettings,saveApprovalFlow,saveOffer,submitOffer,
 submitRequisition,type MyApprovals,
} from '../packs/recruitment/service';
import {MY_APPROVALS_MAX,approvalsWaiting} from '../packs/recruitment/tools';
import {adminCtx,closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';

type Role='employee'|'hr_admin';
type Login={personId:string;userId:string;ctx:SessionContext};
const NAME='recruitment.my_approvals';
const ANALYSTS='Fictional Approval Analysts',DESIGNERS='Fictional Approval Designers';
const CANDIDATE='Fictional Offer Candidate',JOB='Fictional Offer Role',SALARY='6123.45',LOCATION='Fictional Approval Location';
let b:Base,admin:SessionContext,approver:Login,second:Login,bystander:Login,hr:Login;
let requisitionIds:string[],requisitionNumbers:string[],offerId:string,applicationId:string,jobId:string,jobNumber:string;
const group=(base:Base)=>({...adminCtx(base),grants:[{role:'hr_admin' as const,companyId:null}]}) as SessionContext;

async function login(base:Base,name:string,role:Role='employee'):Promise<Login>{
 const hired=await hireEmployee(group(base),{person:{fullName:name,primaryEmail:randomUUID()+'@fixture.test'},companyId:base.companyId,departmentId:base.deptA,
  employmentType:'full_time',hiredOn:'2020-01-01'});
 const userId=await createAppUser(base.tenantId,hired.personId,role);
 await grantAssistant(group(base),{appUserId:userId});
 return {personId:hired.personId,userId,
  ctx:{...await entitledCtx(base,[role]),userId,personId:hired.personId,roles:[role],grants:[{role,companyId:null}]} as SessionContext};
}
const contract=(name:string):ToolContract=>{const found=toolByName(name);if(!found)throw Error('no contract named '+name);return found;};
async function read(who:Login){
 const result=await invokeRead(contract(NAME),who.ctx,{});
 if(!result.ok)throw Error(NAME+' was refused: '+JSON.stringify(result.refusal));
 return {product:revealInProduct(result.output.value),sent:JSON.stringify(result.output.value)};
}
const requisition=(title:string,vacancies:string)=>createRequisition(admin,{companyId:b.companyId,title,vacancies,workLocation:LOCATION,
 employmentType:'full_time',recruitmentType:'budgeted'});
const NOTHING={requisitions:[],moreRequisitions:false,offers:[],moreOffers:false};

beforeAll(async()=>{vi.stubEnv('AI_CONFIG_SECRET','fictional-recruitment-approvals-storage-passphrase-12345');await migrateTestDb();},120_000);
afterAll(async()=>{vi.unstubAllEnvs();await closeAll();});
beforeEach(async()=>{
 await resetDb();
 b=await seedBase();
 await setModule(b.tenantId,'assistant','active');
 await setModule(b.tenantId,'recruitment','active');
 admin={...(await entitledCtx(b)),grants:[{role:'hr_admin',companyId:null}]} as SessionContext;
 const [{id:gradeId}]=await owner.db.insert(jobGrade).values({tenantId:b.tenantId,code:'FG1',name:'Fictional grade 1',rank:1}).returning({id:jobGrade.id});
 approver=await login(b,'Fictional First Approver');
 second=await login(b,'Fictional Second Approver');
 bystander=await login(b,'Fictional Approval Bystander');
 hr=await login(b,'Fictional Approval Administrator','hr_admin');
 // Two requisitions, each with two approval steps: the first approver, then the second.
 await saveApprovalFlow(admin,b.companyId,'requisition',[approver.userId,second.userId]);
 const analysts=await requisition(ANALYSTS,'3'),designers=await requisition(DESIGNERS,'1');
 requisitionIds=[analysts.id,designers.id];requisitionNumbers=[analysts.reqNumber,designers.reqNumber];
 for(const id of requisitionIds)expect(await submitRequisition(admin,id)).toBe('pending');
 // The first approver approves the designers' step, so it waits for the second approver now.
 expect(await decideRequisition(approver.ctx,designers.id,'approve','Fictional approval comment')).toBe('pending');
 // One offer, waiting for the first approver: a candidate at Interview on a job, with a salary.
 await saveApprovalFlow(admin,b.companyId,'offer',[approver.userId]);
 ({id:jobId,jobNumber}=await createJob(admin,{companyId:b.companyId,title:JOB,jobGradeIds:[gradeId],workLocation:LOCATION,recruitmentType:'budgeted',
  employmentType:'full_time'}));
 ({applicationId}=await addApplication(admin,{jobId,fullName:CANDIDATE,email:'offer.p34@fixture.test'}));
 await moveApplication(admin,applicationId,(await recruitmentSettings(admin,b.companyId)).stages.find(stage=>stage.name==='Interview')!.id);
 const fields=(await offerSettings(admin,b.companyId)).fields;
 const field=(label:string)=>fields.find(entry=>entry.label===label)!.id;
 ({id:offerId}=await saveOffer(admin,applicationId,{[field('Job offered')]:{text:JOB},[field('Department')]:{text:'Fictional Department'},
  [field('Commencement date')]:{text:'2026-12-01'},[field('Basic salary')]:{amount:SALARY,currency:'MYR'}}));
 expect(await submitOffer(admin,offerId)).toBe('pending');
},120_000);

/** Everything that must never leave unheld. */
const held=()=>[ANALYSTS,DESIGNERS,CANDIDATE,JOB,SALARY,LOCATION,'offer.p34','Fictional Department','Fictional approval comment','Fictional grade 1',
 b.companyId,offerId,applicationId,jobId,jobNumber,...requisitionIds,...requisitionNumbers];

describe('the approval steps waiting for the caller',()=>{
 it('reads the approver\'s own steps as the step and, for a requisition, its title and size, with nothing else unheld',async()=>{
  const mine=await read(approver);
  expect(mine.product).toEqual({requisitions:[{title:ANALYSTS,vacancies:3,step:1,steps:2}],moreRequisitions:false,
   offers:[{step:1,steps:1}],moreOffers:false});
  for(const value of held())expect(mine.sent,value).not.toContain(value);
  // The designers' requisition moved on to its second step: it is the second approver's now, and only theirs.
  const theirs=await read(second);
  expect(theirs.product).toEqual({requisitions:[{title:DESIGNERS,vacancies:1,step:2,steps:2}],moreRequisitions:false,offers:[],moreOffers:false});
  for(const value of held())expect(theirs.sent,value).not.toContain(value);
 });

 it('answers an HR administrator and an employee with no step with nothing, and another tenant with nothing of this one',async()=>{
  expect((await read(hr)).product).toEqual(NOTHING);
  expect((await read(bystander)).product).toEqual(NOTHING);
  const foreignBase=await seedBase();
  await setModule(foreignBase.tenantId,'assistant','active');
  await setModule(foreignBase.tenantId,'recruitment','active');
  for(const who of [await login(foreignBase,'Fictional Other Tenant Employee'),await login(foreignBase,'Fictional Other Tenant Administrator','hr_admin')]){
   const {product,sent}=await read(who);
   expect(product).toEqual(NOTHING);
   for(const value of held())expect(sent,value).not.toContain(value);
  }
 });

 it('lists at most fifty of each, and says when there are more',()=>{
  const many=(count:number)=>Array.from({length:count},(_,index)=>index);
  const mine:MyApprovals={requisitions:many(MY_APPROVALS_MAX+1).map(index=>({id:randomUUID(),reqNumber:'HC'+String(index).padStart(6,'0'),
   title:'Fictional requisition '+index,companyId:randomUUID(),vacancies:1,position:1,steps:1})),
   offers:many(MY_APPROVALS_MAX).map(()=>({offerId:randomUUID(),companyId:randomUUID(),round:1,position:1,steps:2}))};
  const listed=approvalsWaiting(mine);
  expect(listed.requisitions).toHaveLength(MY_APPROVALS_MAX);
  expect(listed.moreRequisitions).toBe(true);
  expect(listed.offers).toHaveLength(MY_APPROVALS_MAX);
  expect(listed.moreOffers).toBe(false);
  expect(listed.requisitions[0]).toEqual({title:'Fictional requisition 0',vacancies:1,step:1,steps:1});
  expect(JSON.stringify(listed)).not.toMatch(/HC0000|companyId|offerId|round/);
 });
});

describe('the tool session',()=>{
 it('offers the read by the Recruitment row\'s own rule, takes no input, and the model\'s reply holds every personal value',async()=>{
  const offered=async(who:Login)=>(await openToolSession(who.ctx,{companyId:b.companyId})).tools.map(entry=>entry.name).filter(name=>name===NAME);
  // The approver by their step, the HR administrator by grant; the bystander is on no job team, interview or step.
  expect(await offered(approver)).toEqual([NAME]);
  expect(await offered(second)).toEqual([NAME]);
  expect(await offered(hr)).toEqual([NAME]);
  expect(await offered(bystander)).toEqual([]);

  const session=await openToolSession(approver.ctx,{companyId:b.companyId});
  const reply=await readTool(session,{name:NAME,input:{}});
  expect(reply).toMatchObject({ok:true,tool:'read',name:NAME});
  for(const value of held())expect(JSON.stringify(reply),value).not.toContain(value);
  // The model may not pass anything: the read takes no input.
  expect(await readTool(session,{name:NAME,input:{requisitionId:requisitionIds[0]}})).toMatchObject({ok:false,refusal:{kind:'invalid_input'}});

  // Not offered: answered exactly as a name that does not exist.
  const theirs=await openToolSession(bystander.ctx,{companyId:b.companyId});
  expect(await readTool(theirs,{name:NAME,input:{}})).toEqual(await readTool(theirs,{name:'recruitment.no_such_read',input:{}}));
  expect(await readTool(theirs,{name:NAME,input:{}})).toEqual({ok:false,tool:'read',refusal:{kind:'unknown_tool'}});

  // Once the approver has decided both, nothing waits for them and they are on no job team or interview: the Recruitment
  // row leaves their menu, and the tool with it. The second approver, whose steps now wait, keeps it.
  expect(await decideRequisition(approver.ctx,requisitionIds[0],'approve')).toBe('pending');
  expect(await decideOffer(approver.ctx,offerId,'approve')).toBe('approved');
  expect((await read(approver)).product).toEqual(NOTHING);
  expect(await offered(approver)).toEqual([]);
  expect(await offered(second)).toEqual([NAME]);
  const waiting=(await read(second)).product as ReturnType<typeof approvalsWaiting>;
  expect(waiting.requisitions).toHaveLength(2);
  expect(waiting.requisitions).toEqual(expect.arrayContaining([{title:ANALYSTS,vacancies:3,step:2,steps:2},{title:DESIGNERS,vacancies:1,step:2,steps:2}]));
  expect(waiting.offers).toEqual([]);
  // Recruitment switched off: nobody is offered it, the administrator included.
  await setModule(b.tenantId,'recruitment','disabled');
  const off=await openToolSession({...hr.ctx,entitlements:(await entitledCtx(b,['hr_admin'])).entitlements},{companyId:b.companyId});
  expect(off.tools.map(entry=>entry.name).filter(name=>name.startsWith('recruitment.'))).toEqual([]);
 });
});
