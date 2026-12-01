/** Board efe64e48, option C (owner, 1 December 2026: "Until C"; docs/adr/2026-11-30-reward-desk-team-review.md decision 9).
 *
 * The Reward Desk lists (the old Approvals board rewardApprovalsBoard, All reviews listRewardReviewStatus and the v42
 * Approvals page rewardApprovalsV42) read the engine inputs of every listed review set-based
 * (service.ts reviewFinancialProjectionsTx). This file proves, on a real database with fictional data:
 *  1. parity: for every persona, the set-based board rows and list summaries equal the per-review path (the review page's
 *     own projection and reviewListSummaryTx) field for field, over annual reviews at every stage of the route with
 *     configured budgets, standard / BU CEO / Executive plan confidentiality, an own-person PBP, a posted review and
 *     off-cycle requests against it (company funding and off-cycle limits); refusals are the same errors;
 *  2. the statement count of each list is the same for N and 2N reviews (docs/SCALE-AND-RELEASE-RULES.md rule 2).
 * All names are invented. */
import {randomUUID} from 'node:crypto';
import {eq} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import type {SessionContext} from '../db/client';
import * as s from '../db/schema';
import {withRewardsTenant} from '../core/module-gate';
import {hireEmployee} from '../core/org';
import {setCompensation} from '../core/comp';
import {createBatch} from '../packs/payroll/service';
import {createOffcycleReview,decideRewardUnit,getRewardUnit,listRewardReviewStatus,postRewardUnit,rewardApprovalsBoard,
 rewardPerReviewParityReference,reviewListSummariesTx,reviewListSummaryTx,saveRewardEntry} from '../packs/rewards/service';
import {rewardApprovalsV42} from '../packs/rewards/team-review';
import {emptyFacts,type RewardRole} from '../packs/rewards/model';
import {todayInKualaLumpur} from '../lib/hr-date';
import {setRewardMember} from './rewards-access-fixture';
import {configureRewardFixture,refreshRewardFixtureBudget} from './rewards-governance-fixture';
import {createApprovedRewardUnit} from './rewards-setup-fixture';
import {migrateRewardMembershipFixture} from './rewards-shared-policy-fixture';
import {openRewardOffcycleYearFixture,outsideOffcycleBlackout} from './helpers/rewards-offcycle-fixture';
import {observeStatements} from './helpers/statement-observer';
import {closeAll,createAppUser,entitledCtx,owner,resetDb,seedBase,setModule,type Base} from './harness';

const today=todayInKualaLumpur(),year=Number(today.slice(0,4));
const why='Fictional reviewed recommendations for parity';
const STAGES=['draft','bg','gr','ctro','ec','approved'] as const;
let b:Base,admin:SessionContext;
const actors:Partial<Record<RewardRole,SessionContext>>={};
let pbp:SessionContext,seatless:SessionContext;
/** First set: one review per route stage (N), second set: as many again (2N) in other companies. */
const first:{companyId:string;unitId:string}[]=[],second:{companyId:string;unitId:string}[]=[];
let postedUnit='',postedCompany='',offcycleIds:string[]=[];
let serial=0;

beforeAll(async()=>{
 await migrateRewardMembershipFixture();await resetDb();b=await seedBase();
 await setModule(b.tenantId,'rewards','active');await setModule(b.tenantId,'payroll','active');
 const person=async(label:string)=>(await owner.db.insert(s.person).values({tenantId:b.tenantId,fullName:'Fictional '+label,primaryEmail:randomUUID()+'@example.invalid'}).returning())[0];
 const adminPerson=await person('Group Rewards operator');await owner.db.update(s.appUser).set({personId:adminPerson.id}).where(eq(s.appUser.id,b.adminUserId));
 admin={...await entitledCtx(b),personId:adminPerson.id};actors.gr=admin;
 const account=async(label:string,personId?:string,role:Parameters<typeof createAppUser>[2]='employee')=>{
  const id=personId??(await person(label)).id,userId=await createAppUser(b.tenantId,id,role);
  return {...admin,userId,personId:id,roles:[role],grants:[{role,companyId:null}]} satisfies SessionContext;
 };
 for(const role of ['bg','ctro','ec','payroll'] as const)actors[role]=await account(role+' reviewer',undefined,role==='payroll'?'hr_admin':'employee');
 // A Company CEO seat needs a current assignment in the review's company and business unit, so each review has its own
 // Company CEO (the access fixture gives a new CEO login that employment). The first review's CEO is the bu persona.
 const ceoOf=new Map<string,SessionContext>();
 seatless=await account('seatless HR',undefined,'hr_admin');
 const [grade]=await owner.db.insert(s.jobGrade).values({tenantId:b.tenantId,code:'12',name:'Fictional grade 12'}).returning();
 const revision=async(id:string)=>(await getRewardUnit(admin,id)).unit.revision;
 // One company, business unit and three employees (standard, BU CEO confidential and Executive plan) per review.
 const company=async(label:string)=>{
  const [co]=await owner.db.insert(s.company).values({tenantId:b.tenantId,legalName:'Fictional parity company '+label}).returning();
  const [dept]=await owner.db.insert(s.department).values({tenantId:b.tenantId,companyId:co.id,name:'Fictional department '+label}).returning();
  const [bu]=await owner.db.insert(s.businessUnit).values({tenantId:b.tenantId,companyId:co.id,code:'PAR-'+label,name:'Fictional unit '+label}).returning();
  const people=[];
  for(const salary of [5000,7000,9100]){
   const hired=await hireEmployee(admin,{person:{fullName:'Fictional parity employee '+serial++,primaryEmail:randomUUID()+'@example.invalid'},companyId:co.id,departmentId:dept.id,businessUnitId:bu.id,employmentType:'full_time',hiredOn:`${year-2}-01-01`});
   await owner.db.update(s.employment).set({gradeId:grade.id,confirmationDate:`${year-2}-04-01`}).where(eq(s.employment.id,hired.employmentId));
   await setCompensation(admin,{employmentId:hired.employmentId,basicSalary:salary,effectiveFrom:`${year-2}-01-01`});people.push(hired);
  }
  return {companyId:co.id,businessUnitId:bu.id,people};
 };
 const review=async(label:string,cycle:string,pbpSeat:boolean,existing?:Awaited<ReturnType<typeof company>>)=>{
  const c=existing??await company(label);
  // The fixture names the approved plan after the cycle, and plan names are unique: one name per review.
  const unitId=await createApprovedRewardUnit(admin,{name:`${cycle} ${label}`,year,companyId:c.companyId,businessUnitId:c.businessUnitId,snapshotDate:today});
  const ceo=await account('Company CEO '+label);ceoOf.set(unitId,ceo);actors.bu??=ceo;
  await setRewardMember(admin,unitId,await revision(unitId),ceo.userId!,'bu');
  for(const role of ['bg','ctro','ec','payroll'] as const)await setRewardMember(admin,unitId,await revision(unitId),actors[role]!.userId!,role);
  await setRewardMember(admin,unitId,await revision(unitId),admin.userId!,'payroll');
  if(pbpSeat)await setRewardMember(admin,unitId,await revision(unitId),pbp.userId!,'pbp');
  let detail=await getRewardUnit(admin,unitId);
  await configureRewardFixture(admin,unitId,detail.unit.revision,{...detail.unit.policy,effectiveFrom:today,patActual:100,patTarget:100,targetMonthsBp:20000,ranges:{'12':[300000,500000,700000]}});
  detail=await getRewardUnit(admin,unitId);
  for(const row of detail.rows){
   const index=c.people.findIndex(p=>p.employmentId===row.source.employmentId);
   await saveRewardEntry(admin,unitId,await revision(unitId),row.id,{...row.recommendation,meritBp:300+index*100,reason:'Fictional merit for the parity fixture'},{...emptyFacts(),reviewed:true,talent:'SCORE',performance:'ME',confidentiality:(['standard','bg','ec'] as const)[index]});
  }
  await refreshRewardFixtureBudget(admin,unitId);
  return {...c,unitId};
 };
 // The PBP is one of the first company's employees: their own record must never reach them (own-person exclusion).
 const own=await company('A0');
 pbp=await account('own-person PBP',own.people[0].personId);
 const move=async(unitId:string,stage:typeof STAGES[number])=>{
  if(stage==='draft')return;
  const rev=await revision(unitId);
  expect(await decideRewardUnit(ceoOf.get(unitId)!,unitId,rev,'submit',why)).toBe('bg');
  for(const [role,next] of [['bg','gr'],['gr','ctro'],['ctro','ec'],['ec','approved']] as const){
   if(STAGES.indexOf(stage)<STAGES.indexOf(next))break;
   expect(await decideRewardUnit(actors[role]!,unitId,rev,'approve',why)).toBe(next);
  }
 };
 // Every review is configured before any is submitted: a submission consumes the year's salary and bonus libraries,
 // after which a policy save is refused.
 for(const i of STAGES.keys())first.push(await review('A'+i,'Fictional parity cycle',true,i===0?own:undefined));
 for(const i of STAGES.keys())second.push(await review('B'+i,'Fictional parity cycle',i%2===0));
 const posted=await review('P','Fictional parity off-cycle source',true);
 for(const [i,stage] of STAGES.entries()){await move(first[i].unitId,stage);await move(second[i].unitId,stage);}
 // The posted review, then an off-cycle request against it: company funding and off-cycle limits.
 await move(posted.unitId,'approved');
 const {batchId}=await createBatch(admin,{companyId:posted.companyId,payPeriod:today.slice(0,7)});
 await postRewardUnit(admin,posted.unitId,await revision(posted.unitId),batchId);postedUnit=posted.unitId;postedCompany=posted.companyId;
 await openRewardOffcycleYearFixture(b.tenantId,(await getRewardUnit(admin,posted.unitId)).unit.cycleId,admin.userId!);
 // The Company CEO raises one ad-hoc request for the standard record and submits it (outside the blackout).
 const postedCeo=ceoOf.get(posted.unitId)!;
 const entry=(await getRewardUnit(postedCeo,posted.unitId)).rows.find(r=>r.facts.confidentiality==='standard')!;
 const id=await createOffcycleReview(postedCeo,posted.unitId,{kind:'adhoc',entryIds:[entry.id],effectiveFrom:`${year+1}-02-01`,exceptionReason:''});
 const v=await getRewardUnit(postedCeo,id);
 await saveRewardEntry(postedCeo,id,v.unit.revision,v.rows[0].id,{...v.rows[0].recommendation,meritBp:200,reason:'Fictional expanded responsibilities'});
 await outsideOffcycleBlackout(async()=>decideRewardUnit(postedCeo,id,(await getRewardUnit(postedCeo,id)).unit.revision,'submit','Fictional reviewed request'));
 offcycleIds=[id];
},900_000);
afterAll(closeAll);

const firstCompanies=()=>first.map(r=>r.companyId);
const allCompanies=()=>[...first,...second].map(r=>r.companyId);
/** Every company of the fixture, the posted review's (with its off-cycle request) included. */
const everyCompany=()=>[...allCompanies(),postedCompany];
const personas=()=>({gr:admin,bu:actors.bu!,bg:actors.bg!,ctro:actors.ctro!,ec:actors.ec!,payroll:actors.payroll!,pbp,seatless});
const summariesOf=(who:SessionContext,ids:string[])=>withRewardsTenant(who,tx=>reviewListSummariesTx(tx,who,ids));
const perReviewSummaries=(who:SessionContext,ids:string[])=>withRewardsTenant(who,async tx=>{
 const out=new Map<string,Awaited<ReturnType<typeof reviewListSummaryTx>>>();
 for(const id of ids)out.set(id,await reviewListSummaryTx(tx,who,id));
 return out;
});

describe('efe64e48 option C: set-based Reward Desk reader',()=>{
 it('gives the old Approvals board the per-review rows field for field, for every persona',async()=>{
  const companies=everyCompany();
  let compared=0;
  for(const [name,who] of Object.entries(personas())){
   const batched=await rewardApprovalsBoard(who,companies);
   const reference=(await rewardPerReviewParityReference(who,companies,[])).board;
   expect(batched,name).toEqual(reference);
   compared+=batched.length;
  }
  // Nonempty and wide: Group Rewards sees every review on the route, off-cycle requests included.
  const gr=await rewardApprovalsBoard(admin,companies);
  expect(gr.length).toBeGreaterThanOrEqual(first.length+second.length);
  expect(gr.some(row=>row.kind==='adhoc'&&row.status==='bg')).toBe(true);
  expect(gr.some(row=>(row.salary?.increaseCents??0)>0)).toBe(true);
  expect(compared).toBeGreaterThan(gr.length);
 },600_000);

 it('gives the list summaries the per-review figures field for field, and the same refusals',async()=>{
  const ids=[...first,...second].map(r=>r.unitId).concat(offcycleIds,[postedUnit]);
  for(const [name,who] of Object.entries(personas())){
   const seated=(await listRewardReviewStatus(who,everyCompany())).rows.filter(row=>row.roles.length>0).map(row=>row.id);
   const mine=ids.filter(id=>seated.includes(id));
   if(!mine.length)continue;
   expect(await summariesOf(who,mine),name).toEqual(await perReviewSummaries(who,mine));
  }
  // Independent figures: Group Rewards' pooled increase on the first draft review is the saved merit of its visible pooled rows.
  const draft=first[0].unitId,detail=await getRewardUnit(admin,draft);
  const expected=detail.rows.filter(r=>r.plan==='standard'||r.plan==='h').reduce((n,r)=>n+r.newBasicCents-r.source.basicCents,0);
  expect(expected).toBeGreaterThan(0);
  expect((await summariesOf(admin,[draft])).get(draft)?.summary.salary?.increaseCents).toBe(expected);
  // A review on which the viewer holds no seat is refused with the per-review error, whatever its place in the list.
  const refusal=(work:Promise<unknown>)=>work.then(()=>'allowed',(error:unknown)=>(error as Error).message);
  const pbpless=second.find((_,i)=>i%2===1)!.unitId,pbpSeat=first[0].unitId;
  expect(await refusal(summariesOf(pbp,[pbpSeat,pbpless]))).toBe(await refusal(perReviewSummaries(pbp,[pbpSeat,pbpless])));
  expect(await refusal(summariesOf(pbp,[pbpSeat,pbpless]))).not.toBe('allowed');
 },600_000);

 it('lists All reviews and the v42 Approvals figures from the same summaries',async()=>{
  for(const who of [admin,actors.bg!,pbp]){
   const list=await listRewardReviewStatus(who,everyCompany());
   const seated=list.rows.filter(row=>row.roles.length>0&&row.people!==null);
   const reference=await perReviewSummaries(who,seated.map(row=>row.id));
   for(const row of seated){
    const r=reference.get(row.id)!;
    expect({people:row.people,salary:row.salary,bonus:row.bonus,blocking:row.blocking,exceptions:row.exceptions,waiting:row.waiting,verified:row.verified})
     .toEqual({people:r.summary.people,salary:r.summary.salary,bonus:r.summary.bonus,blocking:r.summary.blocking,exceptions:r.summary.exceptions,waiting:r.summary.waiting,verified:r.verified});
   }
   const v42=await rewardApprovalsV42(who,everyCompany());
   const withFigures=v42.rows.filter(row=>row.figures);
   const fig=await perReviewSummaries(who,withFigures.map(row=>row.id));
   for(const row of withFigures){
    const r=fig.get(row.id)!;
    expect(row.figures).toMatchObject({people:r.summary.people,increaseCents:r.summary.salary?.increaseCents??0,bonusCents:r.summary.bonus?.totalCents??0,
     exceptions:r.summary.exceptions,blocking:r.summary.blocking,salaryOver:!!r.summary.salary?.overLimit,bonusOver:!!r.summary.bonus?.overLimit});
   }
   if(who===admin)expect(withFigures.length).toBeGreaterThanOrEqual(first.length);
  }
 },600_000);

 it('reads N and 2N reviews with the same number of statements',async()=>{
  const count=async(work:()=>Promise<unknown>)=>(await observeStatements(work)).statements.length;
  const n=firstCompanies(),twoN=allCompanies();
  const measured:Record<string,{n:number;twoN:number}>={};
  for(const [name,work] of [
   ['board',(ids:string[])=>rewardApprovalsBoard(admin,ids)],
   ['allReviews',(ids:string[])=>listRewardReviewStatus(admin,ids)],
   ['v42',(ids:string[])=>rewardApprovalsV42(admin,ids)],
  ] as const){
   await work(n);
   measured[name]={n:await count(()=>work(n)),twoN:await count(()=>work(twoN))};
  }
  console.log('RD42_OPTION_C_STATEMENTS '+JSON.stringify({reviews:{n:first.length,twoN:first.length+second.length},measured}));
  for(const [name,m] of Object.entries(measured)){
   expect(m.twoN,name).toBe(m.n);
   expect(m.n,name).toBeLessThan(first.length*10);
  }
 },300_000);
});
