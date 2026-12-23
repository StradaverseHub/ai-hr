/** AI-native rebuild, phase 2 slice P2-2 — the Employees profile contracts and the two changes, on the real profile and
 * document stores, as real fixture logins on fictional data.
 *
 *  1. The caller's own profile is read as which details are filled in, never their values.
 *  2. The caller's own change requests are read as which fields each one names and where it stands, never the values.
 *  3. The requests that wait for the caller are read as who asked and when.
 *  4. Rejecting a request runs only through the checkpoint, with the person's own reason: the model cannot give one, a
 *     confirm without one is refused, the record is untouched, and a request decided on the page meanwhile is refused.
 *  5. A document's details change only through the checkpoint, with the person's own words; the file is untouched. */
import {randomUUID} from 'node:crypto';
import {and,eq} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import * as schema from '../db/schema';
import type {SessionContext} from '../db/client';
import {hireEmployee} from '../core/org';
import {grantAssistant} from '../core/assistant-grant';
import {confirmContractChange} from '../core/checkpoint/contract-path';
import {openToolSession,runTool,type FixedToolReply} from '../core/tool-catalogue';
import {invokeRead,revealHeld,revealInProduct,toolByName,type HeldValue,type ToolContract} from '../core/tool-contract';
import {addEmployeeDocument,decideProfileChange} from '../packs/employees/service';
import {adminCtx,closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';

type Role='employee'|'hr_admin';
type Login={employmentId:string;personId:string;userId:string;ctx:SessionContext};
const PRIVATE='Fictional private requested name';
const PDF=Buffer.from('%PDF-1.4 fictional employee document body');
let b:Base,hr:Login,employee:Login;
const group=()=>({...adminCtx(b),grants:[{role:'hr_admin' as const,companyId:null}]}) as SessionContext;

async function login(name:string,role:Role):Promise<Login>{
 const hired=await hireEmployee(group(),{person:{fullName:name,primaryEmail:randomUUID()+'@fixture.test'},companyId:b.companyId,departmentId:b.deptA,
  employmentType:'full_time',hiredOn:'2020-01-01'});
 const userId=await createAppUser(b.tenantId,hired.personId,role);
 await grantAssistant(group(),{appUserId:userId});
 return {employmentId:hired.employmentId as string,personId:hired.personId,userId,
  ctx:{...await entitledCtx(b,[role]),userId,personId:hired.personId,roles:[role],grants:[{role,companyId:null}]} as SessionContext};
}
const contract=(name:string):ToolContract=>{const found=toolByName(name);if(!found)throw Error('no contract named '+name);return found;};
async function read(who:Login,name:string){
 const result=await invokeRead(contract(name),who.ctx,{});
 if(!result.ok)throw Error(name+' was refused: '+JSON.stringify(result.refusal));
 return {product:revealInProduct(result.output.value),sent:JSON.stringify(result.output.value)};
}
const sessionOf=(who:Login)=>openToolSession(who.ctx,{companyId:b.companyId,run:{runId:randomUUID()}});
const run=async(who:Login,name:string,input:Record<string,unknown>)=>runTool(await sessionOf(who),{name,input});
const cardOf=(reply:FixedToolReply):string=>{
 if(!reply.ok||reply.tool!=='run')throw Error('expected a card, got '+JSON.stringify(reply));
 return revealHeld(reply.card as HeldValue) as string;
};
const confirm=(who:Login,name:string,card:string,human:Record<string,unknown>={})=>confirmContractChange(who.ctx,contract(name),card,randomUUID(),human);
async function request(of:Login){
 const proposed={v:2,fields:[{fieldId:'profile.personal_details.preferredname',before:null,value:PRIVATE}],registers:[]};
 const [row]=await owner.db.insert(schema.profileChangeRequest).values({tenantId:b.tenantId,employmentId:of.employmentId,personId:of.personId,proposed})
  .returning({id:schema.profileChangeRequest.id});
 return row.id;
}
const requestRow=async(id:string)=>(await owner.db.select({status:schema.profileChangeRequest.status,reason:schema.profileChangeRequest.decisionReason})
 .from(schema.profileChangeRequest).where(eq(schema.profileChangeRequest.id,id)))[0];
const documentRow=async(id:string)=>(await owner.db.select({title:schema.employeeDocument.title,category:schema.employeeDocument.category,
 description:schema.employeeDocument.description,fileName:schema.employeeDocument.fileName}).from(schema.employeeDocument).where(eq(schema.employeeDocument.id,id)))[0];
const personRow=async(personId:string)=>(await owner.db.select().from(schema.person).where(and(eq(schema.person.id,personId),eq(schema.person.tenantId,b.tenantId))))[0];

beforeAll(async()=>{vi.stubEnv('AI_CONFIG_SECRET','fictional-employees-contract-storage-passphrase-12345');await migrateTestDb();},120_000);
afterAll(async()=>{vi.unstubAllEnvs();await closeAll();});
beforeEach(async()=>{
 await resetDb();
 b=await seedBase();
 await setModule(b.tenantId,'assistant','active');
 hr=await login('Fictional Personnel Administrator','hr_admin');
 employee=await login('Fictional Profile Owner','employee');
},120_000);

describe('the profile reads',()=>{
 it('reads the caller\'s own profile as which details are filled in, never their values',async()=>{
  await owner.db.update(schema.person).set({phone:'+60 12-000 0000'}).where(eq(schema.person.id,employee.personId));
  const {product,sent}=await read(employee,'employees.own_profile_gaps');
  const filled=Object.fromEntries((product as {detail:string;filled:boolean}[]).map(row=>[row.detail,row.filled]));
  expect(filled).toMatchObject({workEmail:true,phone:true,emergencyContact:false,bankAccount:false});
  const email=(await personRow(employee.personId)).primaryEmail as string;
  for(const value of [email,'+60 12-000 0000','Fictional Profile Owner'])expect(sent,value).not.toContain(value);
 });

 it('reads the caller\'s own requests as the fields they name and where they stand, never the values',async()=>{
  const id=await request(employee);
  const {product,sent}=await read(employee,'employees.own_profile_requests');
  expect(product).toEqual([expect.objectContaining({status:'pending',fields:[{field:'profile.personal_details.preferredname'}]})]);
  for(const hidden of [PRIVATE,id])expect(sent,hidden).not.toContain(hidden);
  // Another person's request is not the caller's.
  expect((await read(hr,'employees.own_profile_requests')).product).toEqual([]);
 });

 it('reads the requests that wait for the caller as who asked and when',async()=>{
  const id=await request(employee);
  const {product,sent}=await read(hr,'employees.profile_requests_to_decide');
  expect(product).toMatchObject({waiting:1,requests:[{employee:'Fictional Profile Owner'}]});
  for(const hidden of [PRIVATE,id])expect(sent,hidden).not.toContain(hidden);
  // Nothing waits for the employee who asked.
  expect((await read(employee,'employees.profile_requests_to_decide')).product).toMatchObject({waiting:0,requests:[]});
 });
});

describe('the Employees changes, through the checkpoint',()=>{
 it('rejects a request only with the person\'s own reason, and changes nothing in the record',async()=>{
  const id=await request(employee),before=await personRow(employee.personId);
  // The model may not give the reason.
  expect(await run(hr,'employees.reject_profile_request',{profileRequestId:id,reason:'Model reason'})).toMatchObject({ok:false,refusal:{kind:'invalid_input'}});
  const reply=await run(hr,'employees.reject_profile_request',{profileRequestId:id});
  expect(reply).toMatchObject({ok:true,tool:'run',answer:'ask_me',changed:false});
  const card=cardOf(reply);
  await expect(confirm(hr,'employees.reject_profile_request',card)).rejects.toMatchObject({code:'malformed'});
  expect(await requestRow(id)).toEqual({status:'pending',reason:null});
  expect(await confirm(hr,'employees.reject_profile_request',card,{reason:'  Fictional reason: please attach the form.  '})).toMatchObject({outcome:'committed',
   record:{receiptKind:'profile_change_request_rejected',receiptTargetId:id,subjectEmploymentId:employee.employmentId}});
  expect(await requestRow(id)).toEqual({status:'rejected',reason:'Fictional reason: please attach the form.'});
  expect(await personRow(employee.personId)).toEqual(before);
 });

 it('refuses the employee\'s own request and one decided on the page while the card was open',async()=>{
  const id=await request(employee);
  expect(await run(employee,'employees.reject_profile_request',{profileRequestId:id})).not.toMatchObject({answer:'ask_me'});
  const card=cardOf(await run(hr,'employees.reject_profile_request',{profileRequestId:id}));
  await decideProfileChange(hr.ctx,{requestId:id,decision:'rejected',reason:'Fictional page reason'});
  expect(await confirm(hr,'employees.reject_profile_request',card,{reason:'Fictional late reason'})).toMatchObject({outcome:'refused',recorded:true});
  expect(await requestRow(id)).toEqual({status:'rejected',reason:'Fictional page reason'});
 });

 it('changes a document\'s details only with the person\'s own words, and leaves the file alone',async()=>{
  const {id}=await addEmployeeDocument(group(),{employmentId:employee.employmentId,title:'Fictional signed offer',category:'Contract',
   description:'Fictional typed note',fileName:'fictional-offer.pdf',mimeType:'application/pdf',content:PDF});
  expect(await run(hr,'employees.update_document_details',{documentId:id,title:'Model title'})).toMatchObject({ok:false,refusal:{kind:'invalid_input'}});
  const card=cardOf(await run(hr,'employees.update_document_details',{documentId:id}));
  await expect(confirm(hr,'employees.update_document_details',card)).rejects.toMatchObject({code:'malformed'});
  expect(await confirm(hr,'employees.update_document_details',card,{title:'Fictional renamed offer'})).toMatchObject({outcome:'committed',
   record:{receiptKind:'employee_document_details_changed',receiptTargetId:id,subjectEmploymentId:employee.employmentId}});
  // A category or description the person left out stays as it was.
  expect(await documentRow(id)).toEqual({title:'Fictional renamed offer',category:'Contract',description:'Fictional typed note',fileName:'fictional-offer.pdf'});
  // An employee is not offered the change.
  expect(await run(employee,'employees.update_document_details',{documentId:id})).not.toMatchObject({answer:'ask_me'});
 });
});
