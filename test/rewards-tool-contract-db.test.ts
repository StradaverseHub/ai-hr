/** AI-native rebuild, phase 4 slice P4-2 — the Rewards read, on a real annual reward review waiting at the BG CEO step,
 * as real fixture logins on fictional data.
 *
 *  1. The BG CEO seat holder reads the review waiting at their step (rewards.reviews_waiting): the kind, the step, the
 *     business unit, the cycle, the company and the step's calendar due date, overdue by the HR date. The business unit,
 *     cycle, company and date leave held; no record id, pay figure, budget or typed reason leaves at all.
 *  2. The people the review does not wait for read nothing: the BU CEO who submitted it, the CTRO and the Executive
 *     Chairman whose steps come later, the Rewards administrator, a manager with no seat and a login of another tenant.
 *     A context that claims a role its login does not hold is refused before the owner is reached.
 *  3. The tool session offers the read to a manager only while Rewards is active, never to an employee's menu, and the
 *     model's reply carries no held value and takes no input. */
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {eq,sql} from 'drizzle-orm';
import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {hireEmployee} from '../core/org';
import {setCompensation} from '../core/comp';
import {grantAssistant} from '../core/assistant-grant';
import {openToolSession,readTool} from '../core/tool-catalogue';
import {invokeRead,revealInProduct,toolByName,type ToolContract} from '../core/tool-contract';
import {todayInKualaLumpur} from '../lib/hr-date';
import {addHrDays} from '../lib/today/audience';
import {decideRewardUnit,getRewardUnit,saveRewardEntry} from '../packs/rewards/service';
import {emptyFacts} from '../packs/rewards/model';
import {adminCtx,closeAll,createAppUser,entitledCtx,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {createApprovedRewardUnit} from './rewards-setup-fixture';
import {migrateRewardMembershipFixture} from './rewards-shared-policy-fixture';
import {configureRewardFixture,refreshRewardFixtureBudget} from './rewards-governance-fixture';
import {setRewardMember} from './rewards-access-fixture';
import {keepCarriedRewardsAdmin} from './helpers/rewards-owner';

type Role='employee'|'manager';
type Login={employmentId:string;personId:string;userId:string;ctx:SessionContext};
const today=todayInKualaLumpur(),year=Number(today.slice(0,4));
const UNIT='Fictional Rewards Tool Unit',CYCLE='Fictional Annual Compensation Review',SALARY=5000;
let b:Base,admin:SessionContext,unitId:string,buId:string,companyName:string,cycleName:string,bgDue:string;
const seats:Partial<Record<'bu'|'bg'|'ctro'|'ec',Login>>={};
const group=(base:Base)=>({...adminCtx(base),grants:[{role:'hr_admin' as const,companyId:null}]}) as SessionContext;

/** An employed person in the review's business unit with a login of the given role. */
async function login(base:Base,name:string,role:Role,businessUnitId?:string):Promise<Login>{
 const hired=await hireEmployee(group(base),{person:{fullName:name,primaryEmail:randomUUID()+'@rewards-tools.test'},companyId:base.companyId,departmentId:base.deptA,
  ...(businessUnitId?{businessUnitId}:{}),employmentType:'full_time',hiredOn:`${year-2}-01-01`});
 const userId=await createAppUser(base.tenantId,hired.personId,role);
 await grantAssistant(group(base),{appUserId:userId});
 return {employmentId:hired.employmentId as string,personId:hired.personId,userId,
  ctx:{...await entitledCtx(base,[role]),userId,personId:hired.personId,roles:[role],grants:[{role,companyId:null}]} as SessionContext};
}
const contract=(name:string):ToolContract=>{const found=toolByName(name);if(!found)throw Error('no contract named '+name);return found;};
type Waiting={reviews:Record<string,unknown>[];waiting:number};
async function read(ctx:SessionContext){
 const result=await invokeRead(contract('rewards.reviews_waiting'),ctx,{});
 if(!result.ok)throw Error('rewards.reviews_waiting was refused: '+JSON.stringify(result.refusal));
 return {product:revealInProduct(result.output.value) as Waiting,sent:JSON.stringify(result.output.value)};
}
const view=()=>getRewardUnit(admin,unitId);

beforeAll(async()=>{vi.stubEnv('AI_CONFIG_SECRET','fictional-rewards-contract-storage-passphrase-12345');await migrateRewardMembershipFixture();},600_000);
afterAll(async()=>{vi.unstubAllEnvs();await closeAll();});
beforeEach(async()=>{
 await resetDb();b=await seedBase();
 await setModule(b.tenantId,'assistant','active');await setModule(b.tenantId,'rewards','active');
 admin=await entitledCtx(b);
 const [adminPerson]=await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:'Fictional Rewards administrator',primaryEmail:randomUUID()+'@rewards-tools.test'}).returning();
 await owner.db.update(schema.appUser).set({personId:adminPerson.id}).where(eq(schema.appUser.id,admin.userId!));
 admin={...admin,personId:adminPerson.id};
 await keepCarriedRewardsAdmin(admin);
 await grantAssistant(group(b),{appUserId:admin.userId!});
 const [bu]=await owner.db.insert(schema.businessUnit).values({tenantId:b.tenantId,companyId:b.companyId,code:'RT',name:UNIT}).returning();buId=bu.id;
 const [grade]=await owner.db.insert(schema.jobGrade).values({tenantId:b.tenantId,code:'12',name:'Grade 12'}).returning();
 for(const n of [1,2]){
  const hire=await hireEmployee(admin,{person:{fullName:`Fictional Reviewed Employee ${n}`,primaryEmail:randomUUID()+'@rewards-tools.test'},companyId:b.companyId,departmentId:b.deptA,
   businessUnitId:buId,employmentType:'full_time',hiredOn:`${year-2}-01-01`});
  await owner.db.update(schema.employment).set({gradeId:grade.id,confirmationDate:`${year-2}-04-01`}).where(eq(schema.employment.id,hire.employmentId));
  await setCompensation(admin,{employmentId:hire.employmentId,basicSalary:SALARY,effectiveFrom:`${year-2}-01-01`});
 }
 unitId=await createApprovedRewardUnit(admin,{name:CYCLE,year,companyId:b.companyId,businessUnitId:buId,snapshotDate:today});
 // Every approval step is held, as a submission needs. The BU CEO and the CTRO are employees; the BG CEO and the
 // Executive Chairman are managers, so that their menu has Approvals.
 for(const [role,as] of [['bu','employee'],['bg','manager'],['ctro','employee'],['ec','manager']] as const){
  seats[role]=await login(b,`Fictional ${role} approver`,as,buId);
  await setRewardMember(admin,unitId,(await view()).unit.revision,seats[role]!.userId,role);
 }
 await setRewardMember(admin,unitId,(await view()).unit.revision,admin.userId!,'payroll');
 // Verify both employees and submit to the BG CEO.
 let v=await view();
 await configureRewardFixture(admin,unitId,v.unit.revision,{...v.unit.policy,effectiveFrom:today,patActual:100,patTarget:100,ranges:{'12':[300000,500000,700000]}});
 for(const i of [0,1]){v=await view();await saveRewardEntry(admin,unitId,v.unit.revision,v.rows[i].id,v.rows[i].recommendation,{...emptyFacts(),reviewed:true,talent:'SCORE',performance:'ME'});}
 await refreshRewardFixtureBudget(admin,unitId);
 expect(await decideRewardUnit(seats.bu!.ctx,unitId,(await view()).unit.revision,'submit','Fictional reviewed recommendations')).toBe('bg');
 // The company's reward calendar: the BG CEO step was due two HR days ago.
 bgDue=addHrDays(today,-2);
 const [unit]=await owner.db.execute<{cycleId:string;cycle:string}>(sql`select u.cycle_id::text as "cycleId",c.name as cycle from reward_unit u
  join reward_cycle c on c.id=u.cycle_id and c.tenant_id=u.tenant_id where u.id=${unitId}::uuid`);
 cycleName=unit.cycle;
 // A fixture row written by the owner connection, as test/reward-cycle-readiness.test.ts writes its calendar.
 await owner.db.transaction(async tx=>{
  await tx.execute(sql`set local session_replication_role=replica`);
  await tx.delete(schema.rewardCalendar).where(sql`${schema.rewardCalendar.cycleId}=${unit.cycleId}::uuid and ${schema.rewardCalendar.companyId}=${b.companyId}::uuid`);
  await tx.insert(schema.rewardCalendar).values({tenantId:b.tenantId,cycleId:unit.cycleId,companyId:b.companyId,bgDue,updatedBy:admin.userId!});
 });
 const [company]=await owner.db.select({name:schema.company.legalName}).from(schema.company).where(eq(schema.company.id,b.companyId));
 companyName=company.name;
},600_000);

const NOTHING={reviews:[],waiting:0};
/** Everything that must never leave unheld, and the pay figures that must never leave at all. */
const held=()=>[unitId,UNIT,CYCLE,cycleName,companyName,bgDue];
const PAY=[String(SALARY),'500000','300000','700000','Fictional reviewed recommendations','Fictional Reviewed Employee'];

describe('the reviews waiting at the caller\'s step',()=>{
 it('reads the review waiting for the BG CEO as its kind, step, names and due date, with nothing about pay',async()=>{
  const {product,sent}=await read(seats.bg!.ctx);
  expect(product).toEqual({waiting:1,reviews:[{kind:'annual',stage:'bg',businessUnit:UNIT,cycle:cycleName,company:companyName,dueOn:bgDue,overdue:true}]});
  expect(cycleName.length).toBeGreaterThan(0);
  expect(Object.keys(product.reviews[0]).sort()).toEqual(['businessUnit','company','cycle','dueOn','kind','overdue','stage']);
  // The model sees the step and the kind as written; the names and the date only as held values.
  expect(sent).toContain('"stage":"bg"');
  expect(sent).toContain('"overdue":true');
  for(const hidden of held())expect(sent,hidden).not.toContain(hidden);
  // No pay figure, person or typed reason leaves, held or not: the owner does not read them.
  for(const hidden of PAY)expect(JSON.stringify(product),hidden).not.toContain(hidden);
  expect(JSON.stringify(product)).not.toMatch(/salary|budget|bonus|merit|amount|recommend|reason/i);
 });

 it('reads nothing for the people the review does not wait for, or for another tenant',async()=>{
  // The BU CEO who submitted it, and the CTRO and the Executive Chairman whose steps come later.
  for(const role of ['bu','ctro','ec'] as const)expect((await read(seats[role]!.ctx)).product,role).toEqual(NOTHING);
  // The Rewards administrator holds the payroll hand-off, not this step; a manager with no seat holds nothing.
  expect((await read({...admin,grants:[{role:'hr_admin',companyId:null}]} as SessionContext)).product).toEqual(NOTHING);
  expect((await read((await login(b,'Fictional manager without a seat','manager')).ctx)).product).toEqual(NOTHING);
  const foreignBase=await seedBase();
  await setModule(foreignBase.tenantId,'assistant','active');await setModule(foreignBase.tenantId,'rewards','active');
  expect((await read((await login(foreignBase,'Fictional other tenant manager','manager')).ctx)).product).toEqual(NOTHING);
 });

 it('refuses a context that claims a role its login does not hold, before the owner is reached',async()=>{
  const bu=seats.bu!;
  const claimed={...bu.ctx,roles:['manager'],grants:[{role:'manager',companyId:null}]} as SessionContext;
  expect(await invokeRead(contract('rewards.reviews_waiting'),claimed,{})).toMatchObject({ok:false,refusal:{kind:'caller_not_confirmed'}});
 });
});

describe('the tool session',()=>{
 it('offers the read to the manager at the step while Rewards is active, and the model\'s reply holds every value',async()=>{
  const session=await openToolSession(seats.bg!.ctx,{companyId:b.companyId});
  expect(session.tools.map(entry=>entry.name).filter(name=>name.startsWith('rewards.'))).toEqual(['rewards.reviews_waiting']);
  const reply=await readTool(session,{name:'rewards.reviews_waiting',input:{}});
  expect(reply).toMatchObject({ok:true,tool:'read',name:'rewards.reviews_waiting'});
  for(const hidden of [...held(),...PAY])expect(JSON.stringify(reply),hidden).not.toContain(hidden);
  // The model may not pass anything: the companies and the date are the server's.
  expect(await readTool(session,{name:'rewards.reviews_waiting',input:{companyIds:[b.companyId]}})).toMatchObject({ok:false,refusal:{kind:'invalid_input'}});

  // An employee's menu has no Approvals row, so the BU CEO is not offered it.
  const employee=await openToolSession(seats.bu!.ctx,{companyId:b.companyId});
  expect(employee.tools.map(entry=>entry.name).filter(name=>name.startsWith('rewards.'))).toEqual([]);

  await setModule(b.tenantId,'rewards','disabled');
  // The same login, with the tenant's modules read again after the switch-off.
  const off=await openToolSession({...seats.bg!.ctx,entitlements:(await entitledCtx(b,['manager'])).entitlements},{companyId:b.companyId});
  expect(off.tools.map(entry=>entry.name).filter(name=>name.startsWith('rewards.'))).toEqual([]);
 });
});
