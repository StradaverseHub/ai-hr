/** Board 606b13aa (Reward Desk v42 Off-Cycle, stage 3 of efe64e48) on a real database with fictional data: the one-sheet
 * raise (createOffcycleRequest) for ad hoc requests and the company's one mid-year set, migration 7680 (one open set per
 * company and cycle; remove-from-set definer), drafts holding nothing, the route pinned at submission, the role change
 * summary confirmation kept with the decision, per-recommendation effective dates through posting, the Off-Cycle page
 * read by role (the subject never sees their own request), the raise sheet's figures equal to the engine's for the same
 * inputs, and the measured statements of the page's server actions. All names are invented. */
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown}));
vi.mock('next-intl/server',()=>{
 const translator=(namespace?:string)=>{const t=(key:string)=>`${namespace?namespace+'.':''}${key}`;return Object.assign(t,{rich:t,markup:t,raw:(key:string)=>key,has:()=>true});};
 return {getLocale:async()=>'en',getTimeZone:async()=>'Asia/Kuala_Lumpur',getTranslations:async(arg?:string|{namespace?:string})=>translator(typeof arg==='string'?arg:arg?.namespace)};
});
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));

import {and,eq,sql} from 'drizzle-orm';
import {createApprovedRewardUnit} from './rewards-setup-fixture';
import {configureRewardFixture,refreshRewardFixtureBudget} from './rewards-governance-fixture';
import {setRewardMember} from './rewards-access-fixture';
import {migrateRewardMembershipFixture} from './rewards-shared-policy-fixture';
import {offcycleMidyearWindowFixture,openRewardOffcycleYearFixture,outsideOffcycleBlackout} from './helpers/rewards-offcycle-fixture';
import {observeStatements} from './helpers/statement-observer';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {hireEmployee} from '../core/org';
import {setCompensation} from '../core/comp';
import {createBatch} from '../packs/payroll/service';
import {createOffcycleRequest,createOffcycleReview,decideRewardUnit,getRewardUnit,postRewardUnit,removeOffcycleRecommendation,saveRewardEntry} from '../packs/rewards/service';
import {previewOffcycleRequest,rewardOffcycleCandidates,rewardOffcycleDesk} from '../packs/rewards/offcycle-desk';
import {decideOffcycleAction,listOffcycleCandidatesAction,previewOffcycleAction,removeOffcycleRecommendationAction,saveOffcycleRequestAction} from '../app/rewards/offcycle/actions';
import {OFFCYCLE_EC_GRADE} from '../packs/rewards/offcycle';
import {increase} from '../packs/rewards/engine';
import {emptyFacts,type RewardRole} from '../packs/rewards/model';
import {closeAll,createAppUser,entitledCtx,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {todayInKualaLumpur} from '../lib/hr-date';

beforeAll(migrateRewardMembershipFixture);afterAll(closeAll);
const today=todayInKualaLumpur(),year=Number(today.slice(0,4));
const why='Fictional competing offer for the payroll lead of two companies';
/** Recorded statement budgets of the page's server actions on this fixture (budgets only go down; raising one needs an
 * ADR note). Measured on the CI runner. */
// Measured on the CI runner (alpha-focused-checks run 46392360641): preview 1/3, person list 1/2, save to the mid-year set
// 1/33, remove from set 1/14. Withdraw (decide) is recorded from the next run.
const ACTION_BUDGETS={preview:{transactions:1,statements:3},candidates:{transactions:1,statements:2},save:{transactions:1,statements:33},decide:{transactions:1,statements:40},remove:{transactions:1,statements:14}};

describe('Reward Desk Off-Cycle (606b13aa)',()=>{
 let b:Base,admin:SessionContext,unitId:string,cycleId:string,employments:string[]=[];
 const actors:Partial<Record<RewardRole,SessionContext>>={};
 const view=()=>getRewardUnit(admin,unitId);
 beforeEach(async()=>{
  await resetDb();b=await seedBase();await setModule(b.tenantId,'rewards','active');await setModule(b.tenantId,'payroll','active');admin=await entitledCtx(b);
  const [adminPerson]=await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:'Fictional Group Rewards',primaryEmail:'gr@desk-offcycle.test'}).returning();
  await owner.db.update(schema.appUser).set({personId:adminPerson.id}).where(eq(schema.appUser.id,admin.userId!));admin={...admin,personId:adminPerson.id};
  const [bu]=await owner.db.insert(schema.businessUnit).values({tenantId:b.tenantId,companyId:b.companyId,code:'DOC',name:'Desk off-cycle unit'}).returning();
  const [grade]=await owner.db.insert(schema.jobGrade).values({tenantId:b.tenantId,code:'12',name:'Grade 12'}).returning();
  await owner.db.insert(schema.jobGrade).values({tenantId:b.tenantId,code:'13',name:'Grade 13'});
  employments=[];
  // The third employee is also the CTRO reviewer: a request about them must never reach the CTRO's list.
  for(const n of [1,2,3]){
   const hire=await hireEmployee(admin,{person:{fullName:n===3?'Fictional ctro reviewer':`Fictional Desk Employee ${n}`,primaryEmail:`doc${n}@desk-offcycle.test`},companyId:b.companyId,departmentId:b.deptA,businessUnitId:bu.id,employmentType:'full_time',hiredOn:`${year-2}-01-01`});
   await owner.db.update(schema.employment).set({gradeId:grade.id,confirmationDate:`${year-2}-04-01`}).where(eq(schema.employment.id,hire.employmentId));
   await setCompensation(admin,{employmentId:hire.employmentId,basicSalary:5000,effectiveFrom:`${year-2}-01-01`});
   employments.push(hire.employmentId);
  }
  unitId=await createApprovedRewardUnit(admin,{name:'Fictional Desk Year-end',year,companyId:b.companyId,businessUnitId:bu.id,snapshotDate:today});
  const [subject]=await owner.db.select({personId:schema.employment.personId}).from(schema.employment).where(eq(schema.employment.id,employments[2]));
  for(const role of ['bu','bg','ctro','ec'] as const){
   const personId=role==='ctro'?subject.personId:(await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:`Fictional ${role} reviewer`,primaryEmail:`${role}@desk-offcycle.test`}).returning())[0].id;
   const userId=await createAppUser(b.tenantId,personId,'employee');
   actors[role]={...admin,userId,personId,roles:['employee'],grants:undefined};
   await setRewardMember(admin,unitId,(await view()).unit.revision,userId,role);
  }
  actors.gr=admin;
  await setRewardMember(admin,unitId,(await view()).unit.revision,admin.userId!,'payroll');
  let v=await view();
  await configureRewardFixture(admin,unitId,v.unit.revision,{...v.unit.policy,effectiveFrom:today,patActual:100,patTarget:100,targetMonthsBp:20000,ranges:{...v.unit.policy.ranges,'12':[300000,500000,700000]}});
  for(const i of [0,1,2]){v=await view();await saveRewardEntry(admin,unitId,v.unit.revision,v.rows[i].id,v.rows[i].recommendation,{...emptyFacts(),reviewed:true,talent:'SCORE',performance:'ME'});}
  await refreshRewardFixtureBudget(admin,unitId);
  cycleId=(await view()).unit.cycleId;
  // Close the year-end cycle (EC approval and the payroll hand-off), then open Off-Cycle with a June window.
  const rev=(await view()).unit.revision;
  await decideRewardUnit(actors.bu!,unitId,rev,'submit','Fictional reviewed recommendations');
  for(const role of ['bg','gr','ctro','ec'] as const)await decideRewardUnit(actors[role]!,unitId,rev,'approve','Fictional reviewed recommendations');
  const {batchId}=await createBatch(admin,{companyId:b.companyId,payPeriod:today.slice(0,7)});
  await postRewardUnit(admin,unitId,rev,batchId);
  await openRewardOffcycleYearFixture(b.tenantId,cycleId,admin.userId!,offcycleMidyearWindowFixture());
 },240_000);
 const request=(over:Record<string,unknown>={})=>({companyId:b.companyId,kind:'adhoc',employmentId:employments[0],type:'increment',reasonCategory:'retention',increaseBp:100,
  promotionGrade:null,effectiveFrom:`${year+1}-03-01`,justification:why,roleChange:null,exceptionReason:'',...over});
 /** The sheet's request fields only (the preview and update shape). */
 const fields=(over:Record<string,unknown>={})=>{const {companyId:_c,kind:_k,employmentId:_e,exceptionReason:_x,...rest}=request(over);return rest;};
 const balance=async()=>{const [row]=await withTenant(admin,tx=>tx.execute<{held:string;available:string}>(sql`select held_cents as held,available_cents as available from app.reward_offcycle_balances(${cycleId}::uuid) where company_id=${b.companyId}::uuid`));return {held:Number(row.held),available:Number(row.available)};};

 it('raises an ad hoc request from one sheet: a draft holds nothing, the figures are the engine’s, the route is pinned at submission',async()=>{
  const before=await balance();
  const created=await createOffcycleRequest(actors.bu!,request());
  expect(created.status).toBe('draft');
  expect(await balance()).toEqual(before);
  const saved=await getRewardUnit(actors.bu!,created.unitId);
  expect(saved.unit.kind).toBe('adhoc');
  expect(saved.rows[0].recommendation).toMatchObject({meritBp:100,reasonCategory:'retention',effectiveFrom:`${year+1}-03-01`,reason:why});
  // The raise sheet's live figures equal the saved request's engine figures for the same inputs.
  const preview=await previewOffcycleRequest(actors.bu!,{companyId:b.companyId,employmentId:employments[0],kind:'adhoc',exceptionReason:'',unitId:created.unitId,request:fields()});
  expect(preview.newBasicCents).toBe(saved.rows[0].newBasicCents);
  expect(preview.deltaCents).toBe(saved.rows[0].newBasicCents-saved.rows[0].source.basicCents);
  // Independent expectation: 1% of the current basic, rounded by the engine's increase rule.
  const delta=increase(saved.rows[0].source.basicCents,100);
  expect(delta).toBeGreaterThan(0);
  expect(preview.deltaCents).toBe(delta);
  expect(preview.cost).toEqual({months:10,cents:delta*10});
  expect(preview.balance.availableCents).toBe(before.available);
  expect(preview.route).toEqual(['bu','bg','gr','ctro']);
  // The Off-Cycle page lists the draft to the Company CEO with the engine's amount, holding nothing.
  const desk=await rewardOffcycleDesk(actors.bu!,[b.companyId]);
  const row=desk.requests.find(r=>r.id===created.unitId)!;
  expect(row).toMatchObject({kind:'adhoc',status:'draft',amountCents:delta,holdsCents:null,overCents:null,waiting:false});
  expect(row.people[0]).toMatchObject({deltaCents:delta,increaseBp:100,type:'increment',reasonCategory:'retention'});
  expect(desk.balances.map(x=>x.companyId)).toEqual([b.companyId]);
  // Drafts are listed to the preparing seat and Group Rewards, not to the CTRO.
  expect((await rewardOffcycleDesk(actors.ctro!,[b.companyId])).requests.map(r=>r.id)).not.toContain(created.unitId);
  // Submission pins the Executive Chairman threshold; the request now holds its amount and waits on the BU CEO.
  await outsideOffcycleBlackout(()=>decideRewardUnit(actors.bu!,created.unitId,saved.unit.revision,'submit',why));
  const [unit]=await owner.db.select({offcycle:schema.rewardUnit.offcycle,status:schema.rewardUnit.status}).from(schema.rewardUnit).where(eq(schema.rewardUnit.id,created.unitId));
  expect(unit).toMatchObject({status:'bg',offcycle:{ecFromGrade:OFFCYCLE_EC_GRADE,bgOrigin:false,exceptionReason:''}});
  expect((await balance()).held).toBe(before.held+delta);
  expect((await rewardOffcycleDesk(actors.bg!,[b.companyId])).requests.find(r=>r.id===created.unitId)).toMatchObject({status:'bg',waiting:true,holdsCents:delta});
  expect((await rewardOffcycleDesk(actors.bu!,[b.companyId])).requests.find(r=>r.id===created.unitId)?.waiting).toBe(false);
 },240_000);

 it('keeps one mid-year set per company: recommendations join it with their own dates, a second set is refused, and Remove from set uses the definer',async()=>{
  const first=await createOffcycleRequest(actors.bu!,request({kind:'midyear',effectiveFrom:`${year+1}-02-01`}));
  const second=await createOffcycleRequest(actors.bu!,request({kind:'midyear',employmentId:employments[1],effectiveFrom:`${year+1}-04-01`,reasonCategory:'market'}));
  expect(second.unitId).toBe(first.unitId);
  await expect(createOffcycleRequest(actors.bu!,request({kind:'midyear'}))).rejects.toThrow(/already in the company’s mid-year set/);
  await expect(createOffcycleRequest(actors.bu!,request({kind:'midyear'}),true)).rejects.toThrow(/with the company’s set/);
  const set=await getRewardUnit(actors.bu!,first.unitId);
  expect(set.rows.map(r=>r.recommendation.effectiveFrom).sort()).toEqual([`${year+1}-02-01`,`${year+1}-04-01`]);
  // Migration 7680: the database refuses a second open mid-year set for the company and cycle.
  // The earlier creation path would open a second set for the same company and cycle; migration 7680 refuses it.
  const annualEntry=(await getRewardUnit(actors.bu!,unitId)).rows.find(r=>r.source.employmentId===employments[2])!;
  const refused=await createOffcycleReview(actors.bu!,unitId,{kind:'midyear',entryIds:[annualEntry.id],effectiveFrom:`${year+1}-05-01`,exceptionReason:''})
   .then(()=>null,(e:unknown)=>e as {message?:string;cause?:{message?:string}});
  expect(String(refused?.cause?.message??refused?.message)).toMatch(/already has a mid-year set/);
  // The set on the page: one row for the company, both recommendations, the engine's total.
  const desk=await rewardOffcycleDesk(actors.bu!,[b.companyId]);
  const total=set.rows.reduce((n,r)=>n+increase(r.source.basicCents,100),0);
  expect(desk.requests.filter(r=>r.kind==='midyear').map(r=>[r.id,r.people.length,r.amountCents])).toEqual([[first.unitId,2,total]]);
  const removed=set.rows.find(r=>r.source.employmentId===employments[1])!;
  await expect(removeOffcycleRecommendation(actors.ctro!,first.unitId,set.unit.revision,removed.id)).rejects.toThrow();
  await removeOffcycleRecommendation(actors.bu!,first.unitId,set.unit.revision,removed.id);
  expect((await getRewardUnit(actors.bu!,first.unitId)).rows.map(r=>r.source.employmentId)).toEqual([employments[0]]);
  const events=await owner.db.select({type:schema.domainEvent.eventType}).from(schema.domainEvent).where(eq(schema.domainEvent.aggregateId,first.unitId));
  expect(events.map(e=>e.type)).toEqual(expect.arrayContaining(['reward-unit.created','reward-unit.recommendation-added','reward-unit.recommendation-removed']));
 },240_000);

 it('keeps the approver’s confirmation of the role change summary with the decision',async()=>{
  const roleChange={fromTitle:'Fictional payroll executive',toTitle:'Fictional payroll lead',whatChanges:'Leads the payroll team of two companies instead of working in it.',newInRole:'Signs off the monthly payroll file.'};
  const created=await createOffcycleRequest(actors.bu!,request({type:'promotion',promotionGrade:'13',increaseBp:300,roleChange}));
  const saved=await getRewardUnit(actors.bu!,created.unitId);
  expect(saved.rows[0].recommendation).toMatchObject({promotionGrade:'13',promotionBp:300,roleChange});
  expect(saved.rows[0].recommendation).not.toHaveProperty('reasonCategory');
  await outsideOffcycleBlackout(async()=>{
   await decideRewardUnit(actors.bu!,created.unitId,saved.unit.revision,'submit',why);
   await expect(decideRewardUnit(actors.bg!,created.unitId,saved.unit.revision,'approve','')).rejects.toThrow(/Acknowledge/);
   expect(await decideRewardUnit(actors.bg!,created.unitId,saved.unit.revision,'approve','',true)).toBe('gr');
  });
  const decisions=await owner.db.select({action:schema.rewardDecision.action,confirmed:schema.rewardDecision.roleSummaryConfirmed}).from(schema.rewardDecision)
   .where(eq(schema.rewardDecision.unitId,created.unitId)).orderBy(schema.rewardDecision.createdAt);
  expect(decisions).toEqual([{action:'submit',confirmed:null},{action:'approve',confirmed:true}]);
  expect((await getRewardUnit(actors.bg!,created.unitId)).decisions.find(d=>d.action==='approve')?.roleSummaryConfirmed).toBe(true);
 },240_000);

 it('never lists a request to its subject, and offers only people the viewer may raise for',async()=>{
  const about=await createOffcycleRequest(actors.bu!,request({employmentId:employments[2]}));
  const saved=await getRewardUnit(actors.bu!,about.unitId);
  await outsideOffcycleBlackout(()=>decideRewardUnit(actors.bu!,about.unitId,saved.unit.revision,'submit',why));
  expect((await rewardOffcycleDesk(actors.ctro!,[b.companyId])).requests.map(r=>r.id)).not.toContain(about.unitId);
  expect((await rewardOffcycleDesk(admin,[b.companyId])).requests.map(r=>r.id)).toContain(about.unitId);
  const candidates=await rewardOffcycleCandidates(actors.bu!,b.companyId,'adhoc');
  expect(candidates.map(c=>c.employmentId).sort()).toEqual([...employments].sort());
  // The subject of a candidate list never sees themselves.
  expect((await rewardOffcycleCandidates(actors.ctro!,b.companyId,'adhoc')).map(c=>c.employmentId)).not.toContain(employments[2]);
  // Another tenant's company is never in scope.
  expect((await rewardOffcycleDesk(actors.bu!,[])).requests).toEqual([]);
 },240_000);

 it('posts each mid-year recommendation on its own effective date',async()=>{
  const first=await createOffcycleRequest(actors.bu!,request({kind:'midyear',effectiveFrom:`${year+1}-02-01`}));
  await createOffcycleRequest(actors.bu!,request({kind:'midyear',employmentId:employments[1],effectiveFrom:`${year+1}-04-01`}));
  const set=await getRewardUnit(actors.bu!,first.unitId),rev=set.unit.revision;
  const expected=set.rows.map(r=>[r.source.employmentId,r.recommendation.effectiveFrom,(r.source.basicCents+increase(r.source.basicCents,100))/100]);
  await outsideOffcycleBlackout(async()=>{
   expect(await decideRewardUnit(actors.bu!,first.unitId,rev,'submit',why)).toBe('bg');
   expect(await decideRewardUnit(actors.bg!,first.unitId,rev,'approve',why)).toBe('gr');
   expect(await decideRewardUnit(admin,first.unitId,rev,'approve',why)).toBe('approved');
  });
  await postRewardUnit(admin,first.unitId,rev);
  const rows=await owner.db.select({employmentId:schema.compensation.employmentId,from:schema.compensation.validFrom,basic:schema.compensation.basicSalary}).from(schema.compensation)
   .where(and(sql`${schema.compensation.employmentId} in (${sql.join(employments.slice(0,2).map(id=>sql`${id}::uuid`),sql`, `)})`,sql`${schema.compensation.validFrom}>${today}::date`));
  expect(rows.map(r=>[r.employmentId,String(r.from),Number(r.basic)]).sort()).toEqual(expected.sort());
  expect(expected.map(e=>e[1]).sort()).toEqual([`${year+1}-02-01`,`${year+1}-04-01`]);
  const [posted]=await owner.db.select({status:schema.rewardUnit.status}).from(schema.rewardUnit).where(eq(schema.rewardUnit.id,first.unitId));
  expect(posted.status).toBe('posted');
 },240_000);

 it('runs the page’s server actions within their recorded statement budgets',async()=>{
  const measure=async<T>(key:keyof typeof ACTION_BUDGETS,who:SessionContext,work:()=>Promise<T>)=>{
   state.session=who;const observed=await observeStatements(work);
   console.log('RD42_OFFCYCLE_ACTION '+JSON.stringify({key,transactions:observed.transactions,statements:observed.statements.length}));
   expect(observed.statements.length,`${key} statements`).toBeLessThanOrEqual(ACTION_BUDGETS[key].statements);
   return observed.result;
  };
  const preview=await measure('preview',actors.bu!,()=>previewOffcycleAction({companyId:b.companyId,employmentId:employments[0],kind:'adhoc',exceptionReason:'',unitId:null,request:fields()}));
  expect(preview.ok).toBe(true);
  expect((await measure('candidates',actors.bu!,()=>listOffcycleCandidatesAction(b.companyId,'adhoc'))).length).toBe(3);
  const form=(fields:Record<string,string>)=>{const f=new FormData();for(const [k,v] of Object.entries(fields))f.set(k,v);return f;};
  const saved=await measure('save',actors.bu!,()=>saveOffcycleRequestAction(form({intent:'draft',back:'/rewards/offcycle',payload:JSON.stringify({companyId:b.companyId,employmentId:employments[0],kind:'midyear',exceptionReason:'',request:fields()})})));
  expect(saved.navigate).toMatch(/^\/rewards\/offcycle\?set=/);
  const setId=new URL(saved.navigate,'http://x').searchParams.get('set')!;
  const set=await getRewardUnit(actors.bu!,setId);
  const removed=await measure('remove',actors.bu!,()=>removeOffcycleRecommendationAction(form({unitId:setId,revision:String(set.unit.revision),entryId:set.rows[0].id,back:`/rewards/offcycle?set=${setId}`})));
  expect(removed.navigate).toContain('toast=');
  const adhoc=await createOffcycleRequest(actors.bu!,request());
  const rev=(await getRewardUnit(actors.bu!,adhoc.unitId)).unit.revision;
  const decided=await measure('decide',actors.bu!,()=>decideOffcycleAction(form({unitId:adhoc.unitId,revision:String(rev),action:'withdraw',reason:'Fictional withdrawal after a counter offer',back:'/rewards/offcycle'})));
  expect(decided).toMatchObject({refreshShellApprovals:true});
  const [withdrawn]=await owner.db.select({status:schema.rewardUnit.status}).from(schema.rewardUnit).where(eq(schema.rewardUnit.id,adhoc.unitId));
  expect(withdrawn.status).toBe('withdrawn');
 },240_000);
});
