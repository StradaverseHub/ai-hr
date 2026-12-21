/** AI-native rebuild, phase 2 slice P2-1 — the Employees read on the real document store, as real fixture logins on
 * fictional data.
 *
 *  1. An administrator reads one employee's documents, newest first: titles and categories are screened labels, and the
 *     typed description, the file name and the file never leave.
 *  2. Reading is not a download: no download is recorded.
 *  3. An employment the caller cannot see is refused rather than answered as "no documents".
 *  4. The read is offered to administrators only: an employee's catalogue does not hold it. */
import {randomUUID} from 'node:crypto';
import {and,eq} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import * as schema from '../db/schema';
import type {SessionContext} from '../db/client';
import {hireEmployee} from '../core/org';
import {invokeRead,revealInProduct,toolByName,type ToolContract} from '../core/tool-contract';
import {callerToolCandidates} from '../core/tool-catalogue';
import {addEmployeeDocument} from '../packs/employees/service';
import {adminCtx,closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';

const PDF=Buffer.from('%PDF-1.4 fictional employee document body');
let b:Base,subject:{employmentId:string;personId:string},employee:SessionContext;
const admin=()=>({...adminCtx(b),grants:[{role:'hr_admin' as const,companyId:null}]}) as SessionContext;
const contract=():ToolContract=>{const found=toolByName('employees.documents');if(!found)throw Error('no Employees contract');return found;};
const downloads=async()=>(await owner.db.select({id:schema.domainEvent.id}).from(schema.domainEvent)
 .where(and(eq(schema.domainEvent.tenantId,b.tenantId),eq(schema.domainEvent.eventType,'employee-document.downloaded')))).length;

beforeAll(async()=>{await migrateTestDb();},120_000);
afterAll(closeAll);
beforeEach(async()=>{
 await resetDb();b=await seedBase();
 const hired=await hireEmployee(admin(),{person:{fullName:'Fictional Document Holder',primaryEmail:randomUUID()+'@fixture.test'},companyId:b.companyId,
  departmentId:b.deptA,employmentType:'full_time',hiredOn:'2020-01-01'});
 subject={employmentId:hired.employmentId as string,personId:hired.personId};
 const userId=await createAppUser(b.tenantId,hired.personId,'employee');
 employee={...await entitledCtx(b,['employee']),userId,personId:hired.personId,roles:['employee'],grants:[{role:'employee',companyId:null}]} as SessionContext;
 await addEmployeeDocument(admin(),{employmentId:subject.employmentId,title:'Fictional signed offer',category:'Contract',description:'Typed note FICTIONAL-SECRET',
  fileName:'fictional-offer.pdf',mimeType:'application/pdf',content:PDF});
 await addEmployeeDocument(admin(),{employmentId:subject.employmentId,title:'Fictional permit copy',category:'Immigration',description:null,
  fileName:'fictional-permit.pdf',mimeType:'application/pdf',content:PDF});
},120_000);

describe('employees.documents',()=>{
 it('lists one employee\'s documents for an administrator, without the typed text, file name or file, and records no download',async()=>{
  const before=await downloads();
  const result=await invokeRead(contract(),admin(),{employmentId:subject.employmentId.toUpperCase()});
  if(!result.ok)throw Error('refused: '+JSON.stringify(result.refusal));
  const rows=revealInProduct(result.output.value) as Record<string,unknown>[];
  expect(rows.map(row=>row.title)).toEqual(['Fictional permit copy','Fictional signed offer']);
  expect(rows.every(row=>row.employmentId===subject.employmentId&&row.mimeType==='application/pdf'&&row.sizeBytes===PDF.byteLength)).toBe(true);
  const sent=JSON.stringify(result.output.value);
  for(const never of ['FICTIONAL-SECRET','fictional-offer.pdf','fictional-permit.pdf','PDF-1.4'])expect(sent,never).not.toContain(never);
  expect(await downloads()).toBe(before);
 });

 it('refuses an employment the caller cannot see rather than answering "no documents"',async()=>{
  expect(await invokeRead(contract(),admin(),{employmentId:randomUUID()})).toMatchObject({ok:false,refusal:{code:'subject_not_authorised'}});
  expect(await invokeRead(contract(),admin(),{employmentId:'not-an-id'})).toMatchObject({ok:false,refusal:{kind:'invalid_input'}});
 });

 it('is offered to administrators only',async()=>{
  const names=(ctx:SessionContext)=>callerToolCandidates(ctx,b.companyId).map(entry=>entry.name);
  expect(names(employee)).not.toContain('employees.documents');
  expect(names(admin())).toContain('employees.documents');
 });
});
