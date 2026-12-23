/** Board 0bf0b3f9 follow-up (commit 025c62fc0a): after migration 10360 a company-scoped HR administrator no longer reads
 * the person row of someone employed only in another company of the group, so two screens name such actors through the
 * names-only app.actor_display_names (core/actor-display-names.ts):
 *  - claimRecordFacts names a claim's decider from the login on the claim's latest decision event;
 *  - listStaff names Lifecycle module staff.
 *
 * Fixture, all fictional, one tenant with companies C1 (the base company) and C2:
 *  - P1 employed in C1 with an Employee login (the claimant);
 *  - D, a group-wide HR administrator employed only in C2 (the claim decider);
 *  - S, employed only in C2, with an Employee login (named Lifecycle staff, group-wide and for C2);
 *  - H1, an HR administrator scoped to C1 (the reader); A, the group administrator who configures staff.
 * Everything is read as the restricted application role through withTenant; row security is not mocked. Every expected
 * name comes from an independent owner read. */
import {randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import {closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {createCompany,createDepartment} from '../core/admin';
import {hireEmployee} from '../core/org';
import {claimRecordFacts,createClaimType,decideClaim,submitClaimWithAttachment} from '../core/claims';
import {listStaff,setStaff} from '../core/lifecycle-config';
import {todayInKualaLumpur} from '../lib/hr-date';

const HIRED='2024-01-02';
const TODAY=todayInKualaLumpur();
const addDays=(iso:string,n:number)=>new Date(Date.parse(`${iso}T00:00:00Z`)+n*86_400_000).toISOString().slice(0,10);
let b:Base,c2:string,c2dept:string,typeId:string;
let A:SessionContext,H1:SessionContext,E:SessionContext,D:SessionContext;
let p1:{personId:string;employmentId:string},d:{personId:string;employmentId:string},s:{personId:string;employmentId:string};
let sUser:string;

async function hire(name:string,companyId:string,departmentId:string){
 return hireEmployee(A,{person:{fullName:name,primaryEmail:`${name.toLowerCase().replace(/\s+/g,'.')}.${randomUUID().slice(0,8)}@actors.test`},
  companyId,departmentId,employmentType:'full_time',hiredOn:HIRED});
}
async function login(personId:string,role:'employee'|'hr_admin',companyId:string|null):Promise<SessionContext>{
 const userId=await createAppUser(b.tenantId,personId,role);
 if(role==='hr_admin')await owner.db.execute(sql`update public.role_assignment set company_id=${companyId}::uuid where app_user_id=${userId}::uuid and role='hr_admin'`);
 return {...await entitledCtx(b,[role]),userId,personId,roles:[role],grants:[{role,companyId}]};
}
const fullName=async(personId:string)=>{
 const [row]=await owner.client<{n:string}[]>`select full_name as n from person where id=${personId}::uuid`;
 expect(row?.n,'owner reads the expected name').toBeTruthy();
 return row.n;
};
const personRowsSeenBy=(ctx:SessionContext,personId:string)=>withTenant(ctx,async tx=>(await tx.execute(sql`select 1 from person where id=${personId}::uuid`)).length);

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 // Both modules on for the whole tenant BEFORE any context resolves its entitlements.
 await setModule(b.tenantId,'claims','active');
 await setModule(b.tenantId,'lifecycle','active');
 A={...await entitledCtx(b),grants:[{role:'hr_admin',companyId:null}]};
 c2=(await createCompany(A,{legalName:'Fictional Actors Second Sdn Bhd',country:'MY',currency:'MYR'})).id;
 c2dept=(await createDepartment(A,{companyId:c2,name:'Fictional Actors Operations'})).id;
 p1=await hire('Actors Claimant One',b.companyId,b.deptA);
 E=await login(p1.personId,'employee',null);
 d=await hire('Actors Second Company Approver',c2,c2dept);
 D=await login(d.personId,'hr_admin',null);
 s=await hire('Actors Second Company Agent',c2,c2dept);
 sUser=await createAppUser(b.tenantId,s.personId,'employee');
 const h1=await hire('Actors C1 Administrator',b.companyId,b.deptB);
 H1=await login(h1.personId,'hr_admin',b.companyId);
 typeId=(await createClaimType(A,{code:'ACTMEAL',name:'Fictional Actor Meals',defaultTaxable:false,requiresReceipt:false})).id;
 // The fixture holds: D and S are employed only in C2; P1 only in C1 (independent owner read).
 const rows=await owner.client<{p:string;c:string}[]>`select person_id::text as p,company_id::text as c from employment
  where person_id = any(${[p1.personId,d.personId,s.personId]}::uuid[]) order by 1,2`;
 expect(rows.map(r=>[r.p,r.c]).sort()).toEqual([[p1.personId,b.companyId],[d.personId,c2],[s.personId,c2]].sort());
},300_000);
afterAll(closeAll);

describe('0bf0b3f9 follow-up: claim deciders from another company are named for a company-scoped administrator',()=>{
 it('names the C2-only decider of an approved and a rejected claim, leaves an undecided claim unnamed, and opens no person row',async()=>{
  const file=(incurredOn:string)=>submitClaimWithAttachment(E,{employmentId:p1.employmentId,claimTypeId:typeId,amount:25,incurredOn},null);
  const {id:approved}=await file(addDays(TODAY,-3));
  const {id:rejected}=await file(addDays(TODAY,-4));
  const {id:pending}=await file(addDays(TODAY,-5));
  // The real decide path, by the C2-only group administrator, naming their own (C2) employment as the decider.
  await decideClaim(D,{claimRequestId:approved,decision:'approve',deciderEmploymentId:d.employmentId});
  await decideClaim(D,{claimRequestId:rejected,decision:'reject',rejectReason:'Fictional duplicate receipt',deciderEmploymentId:d.employmentId});

  // Independent owner reads: the decisions were stamped with D's employment, and D's login is on the decision events.
  const stamped=await owner.client<{id:string;status:string;by:string|null}[]>`select id::text,status,decided_by_employment_id::text as by
   from claim_request where id = any(${[approved,rejected,pending]}::uuid[]) order by id`;
  expect(Object.fromEntries(stamped.map(r=>[r.id,[r.status,r.by]]))).toEqual({
   [approved]:['approved',d.employmentId],[rejected]:['rejected',d.employmentId],[pending]:['pending',null]});
  const events=await owner.client<{id:string;t:string;a:string}[]>`select aggregate_id::text as id,event_type as t,actor_id::text as a from domain_event
   where aggregate_type='claim-request' and aggregate_id = any(${[approved,rejected]}::uuid[]) and event_type in ('claim-request.approved','claim-request.rejected')`;
  expect(events.map(e=>[e.id,e.t,e.a]).sort()).toEqual([[approved,'claim-request.approved',D.userId],[rejected,'claim-request.rejected',D.userId]].sort());
  const expected=await fullName(d.personId);

  // The C1 administrator reads all three claims and names the decider of both decided ones.
  const facts=await claimRecordFacts(H1,[approved,rejected,pending]);
  expect([...facts.keys()].sort()).toEqual([approved,rejected,pending].sort());
  expect(facts.get(approved)!.decidedByName).toBe(expected);
  expect(facts.get(rejected)!.decidedByName).toBe(expected);
  expect(facts.get(rejected)!.rejectReason).toBe('Fictional duplicate receipt');
  expect(facts.get(pending)!.decidedByName,'an undecided claim has no decider').toBeNull();

  // Naming is all it grants: the C1 administrator still cannot read the decider's person row (non-vacuous: the decider
  // can read it, and the C1 administrator can read the claimant's).
  expect(await personRowsSeenBy(H1,d.personId)).toBe(0);
  expect(await personRowsSeenBy(D,d.personId)).toBe(1);
  expect(await personRowsSeenBy(H1,p1.personId)).toBe(1);
 });
});

describe('0bf0b3f9 follow-up: Lifecycle module staff from another company are named for a company-scoped administrator',()=>{
 it('listStaff shows the C2-only staff member\'s real name (group-wide and C2 rows), never "User", and opens no person row',async()=>{
  // The group administrator configures S as group-wide agent and as C2 manager (a C1 administrator may configure neither).
  await setStaff(A,{userId:sUser,companyId:null,level:'agent'});
  await setStaff(A,{userId:sUser,companyId:c2,level:'manager'});
  const stored=await owner.client<{c:string|null;l:string}[]>`select company_id::text as c,level as l from lc_staff where user_id=${sUser}::uuid order by level`;
  expect(stored).toEqual([{c:null,l:'agent'},{c:c2,l:'manager'}]);
  const expected=await fullName(s.personId);

  // lc_staff_read admits any administrator of the tenant (app.is_admin()), and lc_level(null) is 3 for one, so the C1
  // administrator sees both of S's rows on the staff screen; before the follow-up they read "User".
  const rows=(await listStaff(H1)).filter(r=>r.userId===sUser);
  expect(rows.map(r=>[r.companyId,r.level,r.name]).sort()).toEqual([[null,'agent',expected],[c2,'manager',expected]].sort());
  expect(rows.every(r=>r.name!=='User')).toBe(true);

  // Still no person row for the C1 administrator (non-vacuous: the group administrator reads it).
  expect(await personRowsSeenBy(H1,s.personId)).toBe(0);
  expect(await personRowsSeenBy(A,s.personId)).toBe(1);
 });
});
