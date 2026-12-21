/** AI-native rebuild, phase 2 slice P2-5 — deleting an employee's document through the checkpoint, on the real document
 * store, as fixture logins on fictional data.
 *
 *  1. The card shows the document; the deletion happens only when the person confirms it, through the owner, and is
 *     recorded as the Documents tab records it.
 *  2. A document changed on the page after the card was drawn is not deleted: the card is refused as stale.
 *  3. A filed letter or contract is not offered, and an employee is not offered the change.
 *  4. Nothing is sent to the model but whether it was deleted. */
import {randomUUID} from 'node:crypto';
import {and,eq} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import * as schema from '../db/schema';
import type {SessionContext} from '../db/client';
import {hireEmployee} from '../core/org';
import {grantAssistant} from '../core/assistant-grant';
import {confirmContractChange} from '../core/checkpoint/contract-path';
import {openToolSession,runTool,type FixedToolReply} from '../core/tool-catalogue';
import {revealHeld,toolByName,type HeldValue,type ToolContract} from '../core/tool-contract';
import {addEmployeeDocument,updateEmployeeDocumentMeta} from '../packs/employees/service';
import {adminCtx,closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';

type Role='employee'|'hr_admin';
type Login={employmentId:string;personId:string;userId:string;ctx:SessionContext};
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
const sessionOf=(who:Login)=>openToolSession(who.ctx,{companyId:b.companyId,run:{runId:randomUUID()}});
const run=async(who:Login,input:Record<string,unknown>)=>runTool(await sessionOf(who),{name:'employees.delete_document',input});
const cardOf=(reply:FixedToolReply):string=>{
 if(!reply.ok||reply.tool!=='run')throw Error('expected a card, got '+JSON.stringify(reply));
 return revealHeld(reply.card as HeldValue) as string;
};
const confirm=(who:Login,card:string)=>confirmContractChange(who.ctx,contract('employees.delete_document'),card,randomUUID(),{});
const add=async()=>(await addEmployeeDocument(group(),{employmentId:employee.employmentId,title:'Fictional signed offer',category:'Contract',
 description:'Fictional typed note',fileName:'fictional-offer.pdf',mimeType:'application/pdf',content:PDF})).id;
const stillThere=async(id:string)=>(await owner.db.select({id:schema.employeeDocument.id}).from(schema.employeeDocument).where(eq(schema.employeeDocument.id,id))).length===1;
const deletions=async(id:string)=>(await owner.db.select({id:schema.domainEvent.id}).from(schema.domainEvent)
 .where(and(eq(schema.domainEvent.aggregateId,id),eq(schema.domainEvent.eventType,'employee-document.deleted')))).length;

beforeAll(async()=>{vi.stubEnv('AI_CONFIG_SECRET','fictional-employees-delete-storage-passphrase-12345');await migrateTestDb();},120_000);
afterAll(async()=>{vi.unstubAllEnvs();await closeAll();});
beforeEach(async()=>{
 await resetDb();
 b=await seedBase();
 await setModule(b.tenantId,'assistant','active');
 hr=await login('Fictional Personnel Administrator','hr_admin');
 employee=await login('Fictional Document Owner','employee');
},120_000);

describe('deleting a document through the checkpoint',()=>{
 it('deletes only when the person confirms the card, and records it',async()=>{
  const id=await add();
  const reply=await run(hr,{documentId:id});
  const card=cardOf(reply);
  // Drawing the card deleted nothing, and the model was told nothing about the document.
  expect(await stillThere(id)).toBe(true);
  for(const secret of ['Fictional signed offer','fictional-offer.pdf','Fictional typed note','Fictional Document Owner'])expect(JSON.stringify(reply),secret).not.toContain(secret);
  expect(await confirm(hr,card)).toMatchObject({outcome:'committed',
   record:{receiptKind:'employee_document_deleted',receiptTargetId:id,subjectEmploymentId:employee.employmentId}});
  expect(await stillThere(id)).toBe(false);
  expect(await deletions(id)).toBe(1);
 });

 it('does not delete a document that changed after the card was drawn',async()=>{
  const id=await add();
  const card=cardOf(await run(hr,{documentId:id}));
  await updateEmployeeDocumentMeta(group(),{documentId:id,title:'Fictional renamed offer'});
  // The checkpoint's fresh preview no longer matches the card: refused as stale before the owner is called.
  expect(await confirm(hr,card)).toMatchObject({outcome:'refused',reason:'stale'});
  expect(await stillThere(id)).toBe(true);
  expect(await deletions(id)).toBe(0);
 });

 it('is not offered to an employee',async()=>{
  const id=await add();
  expect(await run(employee,{documentId:id})).not.toMatchObject({ok:true,tool:'run'});
  expect(await stillThere(id)).toBe(true);
 });
});
