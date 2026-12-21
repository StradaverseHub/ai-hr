/** AI-native rebuild, phase 2 slice P2-4 — the Compliance team's read of one company's deadlines, on the real employment,
 * review and statutory stores, as fixture logins on fictional data.
 *
 *  1. Probations that end within 30 days with no decision for that end date are listed soonest first with where their
 *     review stands; a decided one, a later one and an ended employment are not.
 *  2. Passports that expire within 90 days are listed, an expired one marked; a later one is not.
 *  3. No name, record id or passport detail is offered, and the dates are held, not sent as written.
 *  4. Only an administrator who may view that company's employee records may read it (owner, 21 Dec 2026): an employee,
 *     and an administrator of another company, are refused. */
import {randomUUID} from 'node:crypto';
import {eq} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import * as schema from '../db/schema';
import type {SessionContext} from '../db/client';
import {hireEmployee} from '../core/org';
import {grantAssistant} from '../core/assistant-grant';
import {invokeRead,revealInProduct,toolByName,type ToolContract} from '../core/tool-contract';
import {todayInKualaLumpur} from '../lib/hr-date';
import {addHrDays} from '../lib/today/audience';
import '../packs/register-tools';
import {adminCtx,closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';

let b:Base;
const today=todayInKualaLumpur(),day=(n:number)=>addHrDays(today,n);
const group=()=>({...adminCtx(b),grants:[{role:'hr_admin' as const,companyId:null}]}) as SessionContext;
const contract=():ToolContract=>{const found=toolByName('employees.compliance_deadlines');if(!found)throw Error('not registered');return found;};
type Hired={employmentId:string;personId:string};
async function hire(name:string,probationEndDate:string|null,passport:string|null):Promise<Hired>{
 const hired=await hireEmployee(group(),{person:{fullName:name,primaryEmail:randomUUID()+'@fixture.test'},companyId:b.companyId,departmentId:b.deptA,
  employmentType:'full_time',hiredOn:'2026-01-01'});
 const employmentId=hired.employmentId as string;
 await owner.db.update(schema.employment).set({probationEndDate,provisionalEndOn:null}).where(eq(schema.employment.id,employmentId));
 if(passport){
  const [has]=await owner.db.select({id:schema.employeeStatutoryMy.personId}).from(schema.employeeStatutoryMy).where(eq(schema.employeeStatutoryMy.personId,hired.personId));
  if(has)await owner.db.update(schema.employeeStatutoryMy).set({passportExpiryDate:passport,passportNumber:'FICTIONAL-PASSPORT-'+name.length}).where(eq(schema.employeeStatutoryMy.personId,hired.personId));
  else await owner.db.insert(schema.employeeStatutoryMy).values({tenantId:b.tenantId,personId:hired.personId,passportExpiryDate:passport,passportNumber:'FICTIONAL-PASSPORT-'+name.length});
 }
 return {employmentId,personId:hired.personId};
}
/** A confirmed login of its own (the contract's caller check), with the grants given. */
async function login(name:string,role:'employee'|'hr_admin',companyId:string|null):Promise<SessionContext>{
 const hired=await hireEmployee(group(),{person:{fullName:name,primaryEmail:randomUUID()+'@fixture.test'},companyId:b.companyId,departmentId:b.deptA,
  employmentType:'part_time',hiredOn:'2020-01-01'});
 const userId=await createAppUser(b.tenantId,hired.personId,role);
 await grantAssistant(group(),{appUserId:userId});
 return {...await entitledCtx(b,[role]),userId,personId:hired.personId,roles:[role],grants:[{role,companyId}]} as SessionContext;
}
const review=(of:Hired,endDate:string,over:Partial<typeof schema.employmentReview.$inferInsert>)=>owner.db.insert(schema.employmentReview)
 .values({tenantId:b.tenantId,employmentId:of.employmentId,personId:of.personId,reviewType:'probation',endDate,dueDate:addHrDays(endDate,-30),...over});
async function read(ctx:SessionContext,companyId=b.companyId){return invokeRead(contract(),ctx,{companyId});}

beforeAll(async()=>{vi.stubEnv('AI_CONFIG_SECRET','fictional-compliance-contract-storage-passphrase-12345');await migrateTestDb();},120_000);
afterAll(async()=>{vi.unstubAllEnvs();await closeAll();});
beforeEach(async()=>{await resetDb();b=await seedBase();await setModule(b.tenantId,'assistant','active');},120_000);

describe('one company\'s deadlines',()=>{
 it('lists undecided probations and expiring passports as dates and stages only, soonest first',async()=>{
  const soon=await hire('Fictional Soon Probation',day(10),day(20));
  const overdue=await hire('Fictional Overdue Probation',day(-3),day(-1));
  const decided=await hire('Fictional Decided Probation',day(5),day(400));
  await hire('Fictional Later Probation',day(60),null);
  const ended=await hire('Fictional Ended Probation',day(7),day(30));
  await owner.db.update(schema.employment).set({terminatedOn:day(-1)}).where(eq(schema.employment.id,ended.employmentId));
  await review(overdue,day(-3),{status:'pending_manager'});
  await review(decided,day(5),{status:'completed',decision:'confirm',decidedAt:new Date()});
  // A review for an earlier end date says nothing about the current one.
  await review(soon,day(-200),{status:'completed',decision:'extend',decidedAt:new Date()});

  const result=await read(await login('Fictional Group Administrator','hr_admin',null));
  if(!result.ok)throw Error('refused: '+JSON.stringify(result.refusal));
  const product=revealInProduct(result.output.value) as {today:string;probations:unknown[];passports:unknown[];moreProbations:boolean;morePassports:boolean};
  expect(product.today).toBe(today);
  expect(product.probations).toEqual([{endsOn:day(-3),overdue:true,stage:'with_manager'},{endsOn:day(10),overdue:false,stage:'none'}]);
  expect(product.passports).toEqual([{expiresOn:day(-1),expired:true},{expiresOn:day(20),expired:false}]);
  expect([product.moreProbations,product.morePassports]).toEqual([false,false]);

  const sent=JSON.stringify(result.output.value);
  for(const secret of ['Fictional','FICTIONAL-PASSPORT',soon.employmentId,overdue.personId,day(10),day(20)])expect(sent,secret).not.toContain(secret);
  expect(sent).toContain('with_manager');
 });

 it('is refused to an employee and to an administrator of another company',async()=>{
  await hire('Fictional Soon Probation',day(10),day(20));
  const [other]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'Fictional Other Sdn Bhd'}).returning({id:schema.company.id});
  const employee=await login('Fictional Employee','employee',null);
  const elsewhere=await login('Fictional Other Administrator','hr_admin',other.id);
  for(const [who,ctx] of [['employee',employee],['other company',elsewhere]] as const){
   const result=await read(ctx);
   expect(result.ok,who).toBe(false);
   if(!result.ok)expect(result.refusal,who).toMatchObject({kind:'owner_refused',code:'subject_not_authorised'});
  }
  // A company that does not exist is refused the same way, not answered as empty.
  const missing=await read(await login('Fictional Group Administrator','hr_admin',null),randomUUID());
  expect(missing.ok).toBe(false);
  if(!missing.ok)expect(missing.refusal).toMatchObject({kind:'owner_refused',code:'subject_not_authorised'});
 });
});
