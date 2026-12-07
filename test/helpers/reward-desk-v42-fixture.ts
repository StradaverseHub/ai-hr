/** Board f25224d0 / 2a0572ae / 343ae9cf (Reward Desk v42 stage 1): a fictional group with the seven v42 users.
 * Four annual reviews in four companies and business units, taken through the real route to four stages (returned to
 * the Company CEO, with the BU CEO, approved for payroll, with Group Rewards), a calendar per company and seats for
 * Company CEO (bu), BU CEO (bg), Group Rewards (gr), CTRO, Executive Chairman (ec), PBP and Payroll. Same data as
 * test/rewards-home-db.test.ts, packaged for the rendered checks. All names are invented. */
import {randomUUID} from 'node:crypto';
import {expect} from 'vitest';
import {eq,sql} from 'drizzle-orm';
import type {SessionContext} from '../../db/client';
import * as schema from '../../db/schema';
import {hireEmployee} from '../../core/org';
import {setCompensation} from '../../core/comp';
import {decideRewardUnit,getRewardUnit,saveRewardEntry} from '../../packs/rewards/service';
import {defaultPolicy,emptyFacts,type RewardRole} from '../../packs/rewards/model';
import {todayInKualaLumpur} from '../../lib/hr-date';
import {addHrDays} from '../../lib/today/audience';
import {createApprovedRewardUnit} from '../rewards-setup-fixture';
import {configureRewardFixture,refreshRewardFixtureBudget} from '../rewards-governance-fixture';
import {setRewardMember} from '../rewards-access-fixture';
import {migrateRewardMembershipFixture} from '../rewards-shared-policy-fixture';
import {createAppUser,entitledCtx,owner,resetDb,seedBase,setModule,type Base} from '../harness';
import {grantRewardsWholeGroup} from './rewards-owner';

export type RewardDeskKey='A'|'B'|'C'|'D';
export type RewardDeskPersona='ceoA'|'ceoB'|'ceoC'|'ceoD'|'buCeo'|'buCeo2'|'gr'|'ctro'|'ec'|'pbp'|'payroll';
export type RewardDeskFixture={b:Base;admin:SessionContext;units:Record<RewardDeskKey,{id:string;companyId:string;company:string;businessUnitId:string;label:string}>;
 who:Record<RewardDeskPersona,SessionContext>};

export async function buildRewardDeskV42Fixture():Promise<RewardDeskFixture>{
 const today=todayInKualaLumpur(),year=Number(today.slice(0,4));
 const reason='Fictional reviewed recommendations for the Reward Desk v42 checks';
 type Key=RewardDeskKey;type Persona=RewardDeskPersona;
 let b:Base,admin:SessionContext;
 const units={} as RewardDeskFixture['units'];
 const who={} as RewardDeskFixture['who'];
 let allCompanies:string[]=[];
 await migrateRewardMembershipFixture();
 await resetDb();b=await seedBase();await setModule(b.tenantId,'rewards','active');
 admin=await entitledCtx(b);
 const person=async(label:string)=>(await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:`Fictional ${label}`,primaryEmail:`${randomUUID()}@reward-desk-v42.test`}).returning())[0];
 const adminPerson=await person('Group Rewards officer');
 await owner.db.update(schema.appUser).set({personId:adminPerson.id}).where(eq(schema.appUser.id,admin.userId!));admin={...admin,personId:adminPerson.id};
 // Board 6b85f06a (8610): Security Center roles give no Rewards access. The fixture's Group Rewards officer is HR Admin
 // (Rewards) for the whole group, as Access › Users records it (the rights their Security Center role used to give).
 await grantRewardsWholeGroup(b,['hr_admin'],admin.userId!);
 const account=async(label:string,personId?:string):Promise<SessionContext>=>{
  const id=personId??(await person(label)).id,userId=await createAppUser(b.tenantId,id,'employee');
  return {...admin,userId,personId:id,roles:['employee'],grants:[{role:'employee',companyId:null}]};
 };
 const [grade]=await owner.db.insert(schema.jobGrade).values({tenantId:b.tenantId,code:'12',name:'Fictional grade 12'}).returning();
 const hire=async(label:string,companyId:string,departmentId:string,businessUnitId:string)=>{
  const h=await hireEmployee(admin,{person:{fullName:`Fictional Home Employee ${label}`,primaryEmail:`${randomUUID()}@reward-desk-v42.test`},companyId,departmentId,businessUnitId,employmentType:'full_time',hiredOn:`${year-2}-01-01`});
  await owner.db.update(schema.employment).set({gradeId:grade.id,confirmationDate:`${year-2}-04-01`}).where(eq(schema.employment.id,h.employmentId));
  await setCompensation(admin,{employmentId:h.employmentId,basicSalary:5000,effectiveFrom:`${year-2}-01-01`});
  return h;
 };
 // Company A is the seed company; B, C and D are new. Business-unit labels sort A, B, C, D.
 const labels:Record<Key,string>={A:'Fictional BU Alpha',B:'Fictional BU Beta',C:'Fictional BU Delta',D:'Fictional BU Gamma'};
 const names:Record<Key,string>={A:'Fictional Home Company 01',B:'Fictional Home Company 02',C:'Fictional Home Company 03',D:'Fictional Home Company 04'};
 await owner.db.update(schema.company).set({legalName:names.A}).where(eq(schema.company.id,b.companyId));
 const staff:Record<Key,{employmentId:string;personId:string}[]>={A:[],B:[],C:[],D:[]};
 for(const key of ['A','B','C','D'] as Key[]){
  let companyId=b.companyId,departmentId=b.deptA;
  if(key!=='A'){
   const [company]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:names[key]}).returning();companyId=company.id;
   const [department]=await owner.db.insert(schema.department).values({tenantId:b.tenantId,companyId,name:`Fictional department ${key}`}).returning();departmentId=department.id;
  }
  const [bu]=await owner.db.insert(schema.businessUnit).values({tenantId:b.tenantId,companyId,code:`HOME-${key}`,name:labels[key],label:labels[key]}).returning();
  for(let i=0;i<(key==='A'?3:1);i++)staff[key].push(await hire(`${key}${i}`,companyId,departmentId,bu.id));
  units[key]={id:'',companyId,company:names[key],businessUnitId:bu.id,label:labels[key]};
 }
 // One approved plan covers the four companies (plan names are unique per tenant); each company's review is created
 // from it, as test/rewards-access-batch.test.ts does for a shared plan.
 const targets=(['A','B','C','D'] as Key[]).map(k=>({companyId:units[k].companyId,businessUnitId:units[k].businessUnitId}));
 let planVersion:string|undefined;
 for(const key of ['A','B','C','D'] as Key[]){
  const u=units[key];
  u.id=await createApprovedRewardUnit(admin,{name:`Fictional Home Cycle ${year}`,year,companyId:u.companyId,businessUnitId:u.businessUnitId,snapshotDate:today,
   ...(planVersion?{sharedPolicyVersionId:planVersion}:{})},undefined,planVersion?undefined:targets);
  if(!planVersion){const [row]=await owner.db.select({version:schema.rewardUnit.policyGroupVersionId}).from(schema.rewardUnit).where(eq(schema.rewardUnit.id,u.id));planVersion=row.version!;}
 }
 allCompanies=Object.values(units).map(u=>u.companyId);
 // Personas. The PBP is the third employee of company A, so their own record is never counted for them.
 for(const p of ['ceoA','ceoB','ceoC','ceoD','buCeo','buCeo2','ctro','ec','payroll'] as const)who[p]=await account(p);
 who.pbp=await account('pbp',staff.A[2].personId);who.gr=admin;
 const seats:[Key,Persona,RewardRole][]=[
  ['A','ceoA','bu'],['B','ceoB','bu'],['C','ceoC','bu'],['D','ceoD','bu'],
  ['A','buCeo','bg'],['B','buCeo','bg'],['C','buCeo2','bg'],['D','buCeo2','bg'],
  ...(['A','B','C','D'] as Key[]).flatMap(k=>[[k,'ctro','ctro'],[k,'ec','ec']] as [Key,Persona,RewardRole][]),
  ['A','pbp','pbp'],['B','pbp','pbp'],
  // Payroll holds the hand-off seat on every review (submission needs it) and must still see only the approved one.
  ...(['A','B','C','D'] as Key[]).map(k=>[k,'payroll','payroll'] as [Key,Persona,RewardRole]),
 ];
 for(const [key,p,role] of seats)await setRewardMember(admin,units[key].id,(await getRewardUnit(admin,units[key].id)).unit.revision,who[p].userId!,role);
 // A real budget basis and reviewed recommendations; company A's second record is BG-confidential. C is exempt.
 for(const key of ['A','B','C','D'] as Key[]){
  const id=units[key].id;let v=await getRewardUnit(admin,id);
  await configureRewardFixture(admin,id,v.unit.revision,{...defaultPolicy(year),...v.unit.policy,effectiveFrom:today,patActual:100,patTarget:100,targetMonthsBp:20000,
   ranges:{...v.unit.policy.ranges,'12':[300000,500000,700000]},exemptReason:key==='C'?'Fictional budget-cap exemption for the Home test':''});
  v=await getRewardUnit(admin,id);
  for(const row of v.rows){
   const index=staff[key].findIndex(s=>s.employmentId===row.source.employmentId);
   v=await getRewardUnit(admin,id);
   await saveRewardEntry(admin,id,v.unit.revision,row.id,row.recommendation,{...emptyFacts(),reviewed:true,talent:'SCORE',performance:'ME',confidentiality:key==='A'&&index===1?'bg':'standard'});
  }
  await refreshRewardFixtureBudget(admin,id);
 }
 const decide=async(p:Persona,key:Key,action:'submit'|'approve'|'return')=>decideRewardUnit(who[p],units[key].id,(await getRewardUnit(admin,units[key].id)).unit.revision,action,reason);
 expect(await decide('ceoA','A','submit')).toBe('bg');expect(await decide('buCeo','A','return')).toBe('draft');
 expect(await decide('ceoB','B','submit')).toBe('bg');
 expect(await decide('ceoC','C','submit')).toBe('bg');expect(await decide('buCeo2','C','approve')).toBe('gr');
 expect(await decide('gr','C','approve')).toBe('ctro');expect(await decide('ctro','C','approve')).toBe('ec');expect(await decide('ec','C','approve')).toBe('approved');
 expect(await decide('ceoD','D','submit')).toBe('bg');expect(await decide('buCeo2','D','approve')).toBe('gr');
 // One calendar per (cycle, company), relative to today's HR date.
 for(const key of ['A','B','C','D'] as Key[]){
  const [unit]=await owner.db.select({cycleId:schema.rewardUnit.cycleId}).from(schema.rewardUnit).where(eq(schema.rewardUnit.id,units[key].id));
  await owner.db.execute(sql`delete from reward_calendar where tenant_id=${b.tenantId}::uuid and cycle_id=${unit.cycleId}::uuid and company_id=${units[key].companyId}::uuid`);
  await owner.db.insert(schema.rewardCalendar).values({tenantId:b.tenantId,cycleId:unit.cycleId,companyId:units[key].companyId,updatedBy:admin.userId!,
   buDue:addHrDays(today,5),returnedDue:addHrDays(today,-3),bgDue:addHrDays(today,1),grDue:today,ctroDue:addHrDays(today,10),ecDue:addHrDays(today,15),payrollDue:addHrDays(today,20)});
 }

 void allCompanies;
 return {b,admin,units,who};
}
