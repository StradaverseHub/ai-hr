/** Board 2a0572ae (Reward Desk v42 Home, stage 1): packs/rewards/home.ts on a real database with fictional data.
 *
 * Four annual reviews in four companies, each in its own business unit, taken through the real route to four stages
 * (returned to the Company CEO, with the BU CEO, with Group Rewards, approved for payroll), with a calendar per
 * company and seats for every role: Company CEO (bu), BU CEO (bg), Group Rewards (gr), CTRO, Executive Chairman (ec),
 * PBP and Payroll. For each persona it checks the rows and their order, the stage labels, the due chips, the waiting
 * flags, the business-unit filter, Payroll's approved-only rule, that nothing waits on the PBP, that a Company CEO
 * never sees another company, and that every headcount equals the people count the existing All reviews list
 * (listRewardReviewStatus) shows the same viewer. All names are invented. */
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {eq,sql} from 'drizzle-orm';
import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {hireEmployee} from '../core/org';
import {setCompensation} from '../core/comp';
import {decideRewardUnit,getRewardUnit,listRewardReviewStatus,saveRewardEntry} from '../packs/rewards/service';
import {rewardHome} from '../packs/rewards/home';
import {rewardHomeDue,type RewardHome} from '../packs/rewards/home-model';
import {defaultPolicy,emptyFacts,type RewardRole} from '../packs/rewards/model';
import {createPinnedHrDay} from './helpers/pinned-hr-day';
import {addHrDays} from '../lib/today/audience';
import {createApprovedRewardUnit} from './rewards-setup-fixture';
import {configureRewardFixture,refreshRewardFixtureBudget} from './rewards-governance-fixture';
import {setRewardMember} from './rewards-access-fixture';
import {migrateRewardMembershipFixture} from './rewards-shared-policy-fixture';
import {closeAll,createAppUser,entitledCtx,owner,resetDb,seedBase,setModule,type Base} from './harness';

// One HR day for the shared fixture and every read of it, from the HR date owner (test/helpers/pinned-hr-day.ts): Home
// reads todayInKualaLumpur() when called, so a day captured at module load is a day behind it after Kuala Lumpur midnight.
const hrDay=createPinnedHrDay();
let today:string,year:number;
const reason='Fictional reviewed recommendations for the Home test';
type Key='A'|'B'|'C'|'D';
type Persona='ceoA'|'ceoB'|'ceoC'|'ceoD'|'buCeo'|'buCeo2'|'gr'|'ctro'|'ec'|'pbp'|'payroll';

let b:Base,admin:SessionContext;
const units={} as Record<Key,{id:string;companyId:string;company:string;businessUnitId:string;label:string}>;
const who={} as Record<Persona,SessionContext>;
let allCompanies:string[]=[];

beforeAll(async()=>{
 today=hrDay.pin();year=Number(today.slice(0,4));
 await migrateRewardMembershipFixture();
 await resetDb();b=await seedBase();await setModule(b.tenantId,'rewards','active');
 admin=await entitledCtx(b);
 const person=async(label:string)=>(await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:`Fictional ${label}`,primaryEmail:`${randomUUID()}@reward-home.test`}).returning())[0];
 const adminPerson=await person('Group Rewards officer');
 await owner.db.update(schema.appUser).set({personId:adminPerson.id}).where(eq(schema.appUser.id,admin.userId!));admin={...admin,personId:adminPerson.id};
 const account=async(label:string,personId?:string):Promise<SessionContext>=>{
  const id=personId??(await person(label)).id,userId=await createAppUser(b.tenantId,id,'employee');
  return {...admin,userId,personId:id,roles:['employee'],grants:[{role:'employee',companyId:null}]};
 };
 const [grade]=await owner.db.insert(schema.jobGrade).values({tenantId:b.tenantId,code:'12',name:'Fictional grade 12'}).returning();
 const hire=async(label:string,companyId:string,departmentId:string,businessUnitId:string)=>{
  const h=await hireEmployee(admin,{person:{fullName:`Fictional Home Employee ${label}`,primaryEmail:`${randomUUID()}@reward-home.test`},companyId,departmentId,businessUnitId,employmentType:'full_time',hiredOn:`${year-2}-01-01`});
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
  // 7662ab33: Reward Desk shows the Business Unit's code (HOME-A), not its short label.
  units[key]={id:'',companyId,company:names[key],businessUnitId:bu.id,label:bu.code};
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
},600_000);
afterAll(async()=>{hrDay.release();await closeAll();});

const home=(p:Persona,options:{businessUnit?:string|null}={},companies=allCompanies)=>rewardHome(who[p],companies,options);
const keysOf=(h:RewardHome)=>h.rows.map(row=>(Object.keys(units) as Key[]).find(k=>units[k].id===row.id));
/** Independent expectation: the All reviews list's people count for the same viewer and review. */
async function sameHeadcountAsReviewList(p:Persona,h:RewardHome){
 const list=await listRewardReviewStatus(who[p],allCompanies);
 for(const row of h.rows){
  const listed=list.rows.find(r=>r.id===row.id);
  expect(listed,`${p} sees ${row.company} on All reviews`).toBeDefined();
  expect(row.headcount,`${p} ${row.company} headcount`).toBe(listed!.people);
 }
}

describe('Reward Desk Home by role (2a0572ae)',()=>{
 it('Group Rewards sees every company in business-unit order, with v42 stages, due chips and its own step waiting',async()=>{
  const h=await home('gr');
  expect(keysOf(h)).toEqual(['A','B','C','D']);
  expect(h.rows.map(r=>[r.company,r.businessUnit,r.stage])).toEqual([
   [units.A.company,units.A.label,'returned'],[units.B.company,units.B.label,'bg'],[units.C.company,units.C.label,'approved'],[units.D.company,units.D.label,'gr']]);
  expect(h.rows.map(r=>r.due)).toEqual([addHrDays(today,-3),addHrDays(today,1),addHrDays(today,20),today]);
  expect(h.rows.map(r=>rewardHomeDue(r.due,h.today))).toEqual([
   {date:addHrDays(today,-3),days:-3,wording:'overdue',tone:'block'},{date:addHrDays(today,1),days:1,wording:'tomorrow',tone:'warn'},
   {date:addHrDays(today,20),days:20,wording:'in',tone:'mute'},{date:today,days:0,wording:'today',tone:'warn'}]);
  expect(h.rows.map(r=>r.waiting)).toEqual([false,false,false,true]);
  // Board 3ce28eef (8170): the year's reviews share the year's one cycle, "Rewards YYYY" as Review Plans started it.
  expect(h).toMatchObject({waiting:1,approved:1,today,cycle:{year,names:[`Rewards ${year}`]},snapshot:today,offcycleWaiting:[]});
  // 182c7136: the reward years in view, the year's data state (provisional before the 31 December data is taken) and each row's data date.
  expect(h).toMatchObject({years:[year],yearData:{state:'provisional',finalAt:null}});
  expect(h.rows.map(r=>r.dataDate)).toEqual([today,today,today,today]);
  expect(h.roles[0]).toBe('gr');
  // The confirmed exemption is Group Rewards' to see (reward_governance), as on the review itself.
  expect(h.rows.map(r=>r.exempt)).toEqual([false,false,true,false]);
  expect(h.rows.map(r=>r.headcount)).toEqual([3,1,1,1]);
  expect(h.businessUnits.map(bu=>[bu.label,bu.companies])).toEqual((['A','B','C','D'] as Key[]).map(k=>[units[k].label,1]));
  await sameHeadcountAsReviewList('gr',h);
 },120_000);

 it('filters to the picked business unit on the server and ignores a foreign one',async()=>{
  const picked=await home('gr',{businessUnit:units.B.businessUnitId});
  expect(keysOf(picked)).toEqual(['B']);expect(picked).toMatchObject({businessUnit:units.B.businessUnitId,waiting:0,approved:0});
  // The role line keeps the whole scope.
  expect(picked.scope.map(s=>s.company)).toEqual((['A','B','C','D'] as Key[]).map(k=>units[k].company));
  expect(picked.businessUnits).toHaveLength(4);
  const foreign=await home('gr',{businessUnit:randomUUID()});
  expect(foreign.businessUnit).toBeNull();expect(keysOf(foreign)).toEqual(['A','B','C','D']);
 },120_000);

 it('a Company CEO sees only their own company, never another, and the returned review waits on them',async()=>{
  const a=await home('ceoA');
  expect(keysOf(a)).toEqual(['A']);
  expect(a.rows[0]).toMatchObject({stage:'returned',waiting:true,headcount:2,exempt:false,roles:['bu']});
  expect(a).toMatchObject({roles:['bu'],waiting:1,approved:0});
  await sameHeadcountAsReviewList('ceoA',a);
  const bHome=await home('ceoB');
  expect(keysOf(bHome)).toEqual(['B']);expect(bHome.rows[0]).toMatchObject({stage:'bg',waiting:false});
  // Even when every company is asked for.
  for(const p of ['ceoA','ceoB','ceoC','ceoD'] as const)expect((await home(p)).rows).toHaveLength(1);
 },120_000);

 it('a BU CEO sees the companies of their business units and the review at their step',async()=>{
  const h=await home('buCeo');
  expect(keysOf(h)).toEqual(['A','B']);
  expect(h.rows.map(r=>[r.stage,r.waiting,r.headcount])).toEqual([['returned',false,3],['bg',true,1]]);
  expect(h).toMatchObject({roles:['bg'],waiting:1});
  await sameHeadcountAsReviewList('buCeo',h);
  const second=await home('buCeo2');
  expect(keysOf(second)).toEqual(['C','D']);expect(second.waiting).toBe(0);
 },120_000);

 it('the CTRO and the Executive Chairman see every company with nothing at their step yet',async()=>{
  for(const p of ['ctro','ec'] as const){
   const h=await home(p);
   expect(keysOf(h)).toEqual(['A','B','C','D']);
   expect(h).toMatchObject({roles:[p],waiting:0,approved:1});
   expect(h.rows.map(r=>r.exempt)).toEqual([false,false,false,false]);
   await sameHeadcountAsReviewList(p,h);
  }
 },120_000);

 it('nothing waits on the PBP, who never sees their own record',async()=>{
  const h=await home('pbp');
  expect(keysOf(h)).toEqual(['A','B']);
  expect(h.rows.map(r=>[r.waiting,r.headcount])).toEqual([[false,1],[false,1]]);
  expect(h).toMatchObject({roles:['pbp'],waiting:0});
  await sameHeadcountAsReviewList('pbp',h);
 },120_000);

 it('Payroll sees only packs approved for payroll, with the payroll date (agreed exception to v42)',async()=>{
  const h=await home('payroll');
  expect(keysOf(h)).toEqual(['C']);
  expect(h.rows[0]).toMatchObject({stage:'approved',due:addHrDays(today,20),payrollDue:addHrDays(today,20),waiting:false});
  expect(h).toMatchObject({roles:['payroll'],waiting:0,approved:1});
  await sameHeadcountAsReviewList('payroll',h);
 },120_000);

 it('returns nothing without a company scope, outside the tenant or without a seat',async()=>{
  expect(await home('gr',{},[])).toMatchObject({rows:[],cycle:null,roles:[]});
  expect((await home('gr',{},['not-a-uuid'])).rows).toEqual([]);
  const foreign=await seedBase();await setModule(foreign.tenantId,'rewards','active');
  expect((await rewardHome(await entitledCtx(foreign),allCompanies)).rows).toEqual([]);
  const seatless={...admin,userId:await createAppUser(b.tenantId,null,'hr_admin'),personId:undefined,roles:['hr_admin']};
  expect((await rewardHome(seatless,allCompanies)).rows).toEqual([]);
 },120_000);
});
