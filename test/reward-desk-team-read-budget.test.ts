/** ADR 0181 read budgets for boards 6cf6ad1c, efe64e48 and f156ce40 (Reward Desk v42 stage 2; docs/architecture/
 * FUTURE-BUILD-CONTRACT.md "Database read cost", rules 6 and 7; docs/SCALE-AND-RELEASE-RULES.md rule 2):
 *  - app/rewards/[unitId]/page.tsx, the Team Review company form: one review's projection (the engine), the People facts
 *    (app.reward_team_people, one statement) and the company tabs (the Home read, two statements). No wider for a viewer of
 *    71 companies than for a viewer of one.
 *  - app/rewards/approvals/page.tsx: set-based stage, due, headcount and route-done reads, plus the engine's figures for
 *    every listed review read set-based by option C (service.ts reviewListSummariesTx). No wider for 61 listed reviews
 *    than for one (docs/adr/2026-11-30-reward-desk-team-review.md decision 9; owner, 1 December 2026: "Until C").
 *  - app/rewards/activity/page.tsx: one page, the capped counts and the scope choices (three statements), no wider.
 *  - app/admin/rewards/change-log/page.tsx: a redirect to Activity, no read.
 *  - app/rewards/[unitId]/team/team-actions.ts: decideTeamAction, saveTeamCell, searchSuccessorsAction, (182c7136)
 *    acceptDataUpdateAction, (251eb59b rev 2) lumpPlanAction and (fc1ce5ce) requestDataRefreshAction,
 *    dataRefreshStatusAction, confirmDataChangeAction and applyTeamDataCorrectionAction.
 * The fixture is the stage 1 interim pages' (test/reward-desk-interim-pages-read-budget.test.ts): 71 companies, 1,000
 * employments, one annual review per company at every stage, calendars and seats, written as the owner with triggers off.
 * Every measurement is printed as one `RD42_TEAM_BUDGET {json}` line. All names are invented. */
import {createElement} from 'react';
import {randomUUID} from 'node:crypto';
import {asc,eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown,cookies:{} as Record<string,string>}));
vi.mock('next/headers',()=>({
 headers:async()=>new Headers({'x-pathname':'/rewards'}),
 cookies:async()=>({get:(name:string)=>name in state.cookies?{name,value:state.cookies[name]}:undefined,
  getAll:()=>Object.entries(state.cookies).map(([name,value])=>({name,value})),has:(name:string)=>name in state.cookies}),
}));
vi.mock('next-intl/server',()=>{
 const translator=(namespace?:string)=>{
  const t=(key:string,values?:Record<string,unknown>)=>`${namespace?namespace+'.':''}${key}${values?JSON.stringify(values):''}`;
  return Object.assign(t,{rich:t,markup:t,raw:(key:string)=>key,has:()=>true});
 };
 return {getLocale:async()=>'en',getTimeZone:async()=>'Asia/Kuala_Lumpur',getTranslations:async(arg?:string|{namespace?:string})=>translator(typeof arg==='string'?arg:arg?.namespace)};
});
vi.mock('next/cache',async importOriginal=>({...await importOriginal<typeof import('next/cache')>(),revalidatePath:vi.fn(),revalidateTag:vi.fn()}));
vi.mock('next/navigation',async importOriginal=>({...await importOriginal<typeof import('next/navigation')>(),
 redirect:vi.fn((url:string)=>{throw Object.assign(new Error(`NEXT_REDIRECT ${url}`),{digest:`NEXT_REDIRECT;replace;${url}`});}),
 notFound:vi.fn(()=>{throw Object.assign(new Error('NEXT_NOT_FOUND'),{digest:'NEXT_HTTP_ERROR_FALLBACK;404'});})}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));

import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import TeamReviewRoute from '../app/rewards/[unitId]/page';
import ApprovalsRoute from '../app/rewards/approvals/page';
import ActivityRoute from '../app/rewards/activity/page';
import ChangeLogRoute from '../app/admin/rewards/change-log/page';
import {acceptDataUpdateAction,applyTeamDataCorrectionAction,confirmDataChangeAction,dataRefreshStatusAction,decideTeamAction,lumpPlanAction,requestDataRefreshAction,saveTeamCell,searchSuccessorsAction} from '../app/rewards/[unitId]/team/team-actions';
import {ACTION_NAVIGATION_FIELD} from '../lib/action-navigation';
import {defaultPolicy,emptyFacts,emptyRecommendation,type RewardEntry} from '../packs/rewards/model';
import {previewRewardDataCorrection,rewardReviewDigest} from '../packs/rewards/service';
import {todayInKualaLumpur} from '../lib/hr-date';
import {addHrDays} from '../lib/today/audience';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {observeStatements} from './helpers/statement-observer';
import {serverTreeSnapshot} from './helpers/server-tree-snapshot';

type Key='team'|'approvals'|'approvalsList'|'promotions'|'archived'|'activity'|'changeLog'|'decide'|'cell'|'successors'|'accept'|'lumpPlan'|'syncRequest'|'syncStatus'|'dataCheck'|'dataCorrect';
/** Recorded budgets: the largest (transactions, statements) over every persona and scope below. Budgets only go down;
 * raising one needs an ADR note (docs/adr/2026-11-30-reward-desk-team-review.md). */
const BUDGETS:Record<Key,{transactions:number;statements:number}>={
 // 182c7136: accepting the 31 Dec update is one transaction; with nothing to accept it is refused at its first read.
 accept:{transactions:1,statements:12},
 // Measured on the CI runner (alpha-focused-checks run 46378445468, 71 companies / 1,000 employments):
 // the form 7 transactions and 46 statements for every persona and scope, 8 and 49 with the person card open.
 team:{transactions:8,statements:49},
 // Approvals: before option C, 4 transactions and 34 statements for one company's PBP, 1,474 for 61 listed reviews
 // (alpha-focused-checks run 46378445468: 10 + 24 per review). Option C reads the engine inputs of every listed review in a
 // fixed number of statements, so the count no longer grows with the reviews. Measured on the CI runner
 // (alpha-focused-checks run 46748541891): 4 transactions and 14 statements for Group Rewards, the BU CEO of every company
 // and one company's PBP alike (61 listed reviews with figures against one); 3.3 s, 21.4 s and 0.3 s, against 7.9 s,
 // 45.1 s and 0.4 s before option C.
 approvals:{transactions:4,statements:14},
 // Board ab2ec873: Approvals › List adds one transaction of two set-based statements (the cycles in scope, then one page
 // of the reviews off the route with the Group Rewards row-action facts for the board's rows), whatever the number of
 // reviews; the rows off the route carry stage and headcount only (no engine figures). Measured on the CI runner
 // (alpha-focused-checks run 46577573513, before option C): Group Rewards 5 transactions and 1,477 statements with or
 // without the reviews off the route (the board's 1,474 plus the transaction's tenant setting and the two reads). With
 // option C (run 46748541891): 5 transactions and 17 statements for every persona, with or without the reviews off the route.
 approvalsList:{transactions:5,statements:17},
 // Board ab2ec873: Approvals › Promotions (the former Promotion nominations page): the scope, one paged nominations read
 // (eight reviews a page through each review's own projection) and, for a viewer with no nominating company, the page
 // facts that refuse it. Measured on the CI runner (run 46579896882): Group Rewards 3 transactions and 256 statements;
 // a refused PBP 4 and 8.
 promotions:{transactions:4,statements:256},
 // Board 6ea6a6fc: Approvals › Archived reviews: the scope, then one transaction with one set-based statement
 // (app.reward_review_archive: the cancelled reviews and the data check, at most 200 of each) whatever the number of
 // companies; a viewer outside Group Rewards, CTRO and EC gets the refusal from the same read. First ceiling.
 archived:{transactions:4,statements:10},
 // Activity: 2 transactions and 8 statements for every persona, filtered or not.
 activity:{transactions:2,statements:8},
 changeLog:{transactions:0,statements:0},
 decide:{transactions:1,statements:30},
 cell:{transactions:1,statements:59},
 successors:{transactions:1,statements:3},
 // 251eb59b rev 2: switching a plan's lump sum is one transaction (authority, the change, its change-log row and event),
 // whatever the number of companies or people. Measured on the CI runner (alpha-focused-checks run 47897475466): 1 and 18.
 lumpPlan:{transactions:1,statements:18},
 // fc1ce5ce (migration 8560), first ceilings: "Refresh data" is one owner statement that only queues the request (the
 // update itself runs in the worker); the status poll is one statement; "Checked – keep recommendation" is one review's
 // read and one entry write; the correction is one review's plan (its roster in one statement) and the record, whatever
 // the number of companies.
 // Measured on the CI runner (alpha-focused-checks run 47923110346, 71 companies / 1,000 employments): the request 1 and
 // 2, the poll 1 and 2, the Group Rewards correction of a review approved for payroll 1 and 16 (38 differences listed);
 // "keep" 1 and 14 there for a draft seat (now measured for the BU CEO at their step, which also re-pins the inputs).
 syncRequest:{transactions:1,statements:2},
 syncStatus:{transactions:1,statements:2},
 dataCheck:{transactions:1,statements:20},
 dataCorrect:{transactions:1,statements:16},
};
type Persona='group'|'multi'|'single';
const STAGES=['draft','bg','gr','ctro','ec','approved','posted'] as const;
let b:Base,fixture:ScaleFixture;
const units:{id:string;companyId:string;status:string}[]=[];
const measured:Record<string,{transactions:number;statements:number}>={};
const today=todayInKualaLumpur(),year=Number(today.slice(0,4));

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 await setModule(b.tenantId,'rewards','active');
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 const group=fixture.personas.group;
 await owner.db.transaction(async tx=>{
  await tx.execute(sql`set local session_replication_role=replica`);
  const [cycle]=await tx.insert(schema.rewardCycle).values({tenantId:b.tenantId,name:`Fictional Scale Cycle ${year}`,year,createdBy:group.userId!}).returning({id:schema.rewardCycle.id});
  const bus=await tx.insert(schema.businessUnit).values(Array.from({length:6},(_,i)=>({tenantId:b.tenantId,companyId:b.companyId,code:`SCALE-BU-${i}`,
   name:`Fictional Scale BU ${String.fromCharCode(65+i)}`,label:`Fictional Scale BU ${String.fromCharCode(65+i)}`,isGlobal:true}))).returning({id:schema.businessUnit.id});
  const policy={...defaultPolicy(year),year,ranges:{'12':[300000,500000,700000] as [number,number,number]}};
  const rows=await tx.insert(schema.rewardUnit).values(fixture.companyIds.map((companyId,i)=>({tenantId:b.tenantId,cycleId:cycle.id,companyId,businessUnitId:bus[i%6].id,
   policy,status:STAGES[i%STAGES.length],snapshotDate:today,createdBy:group.userId!,kind:'annual' as const} as typeof schema.rewardUnit.$inferInsert)))
   .returning({id:schema.rewardUnit.id,companyId:schema.rewardUnit.companyId,status:schema.rewardUnit.status});
  await tx.execute(sql`update public.reward_unit set preparation_required=false where tenant_id=${b.tenantId}::uuid and cycle_id=${cycle.id}::uuid`);
  units.push(...rows);
  const unitOf=new Map(rows.map(r=>[r.companyId,r.id]));
  const employments=await tx.execute<{id:string;personId:string;companyId:string}>(sql`select id,person_id as "personId",company_id as "companyId" from employment
   where tenant_id=${b.tenantId}::uuid and id=any(string_to_array(${fixture.activeEmploymentIds.join(',')},',')::uuid[])`);
  const entries=[...employments].filter(e=>unitOf.has(e.companyId)).map((e,i)=>({tenantId:b.tenantId,unitId:unitOf.get(e.companyId)!,employmentId:e.id,
   source:{employmentId:e.id,personId:e.personId,compensationId:randomUUID(),employeeCode:'FX',name:`Fictional ${i}`,grade:'12',gradeId:null,basicCents:500000,currency:'MYR',payMode:'monthly',
    hiredOn:'2022-01-01',confirmedOn:'2022-04-01',notice:false,lastPayChange:null,confirmationPayChange:false,performanceReviewId:null,performanceRating:null},
   facts:{...emptyFacts(),reviewed:true,talent:'SCORE' as const,performance:'ME' as const,confidentiality:i%9===0?'bg' as const:'standard' as const},recommendation:emptyRecommendation()}));
  for(let i=0;i<entries.length;i+=500)await tx.insert(schema.rewardEntry).values(entries.slice(i,i+500) as never);
  await tx.insert(schema.rewardCalendar).values(fixture.companyIds.map(companyId=>({tenantId:b.tenantId,cycleId:cycle.id,companyId,updatedBy:group.userId!,
   buDue:addHrDays(today,1),returnedDue:addHrDays(today,-2),bgDue:addHrDays(today,3),grDue:today,ctroDue:addHrDays(today,10),ecDue:addHrDays(today,-1),payrollDue:addHrDays(today,20)})));
  await tx.execute(sql`insert into reward_group_role_grant(tenant_id,user_id,role,active,revision) values(${b.tenantId}::uuid,${group.userId!}::uuid,'gr',true,1)`);
  await tx.insert(schema.rewardMember).values(rows.map(r=>({tenantId:b.tenantId,unitId:r.id,userId:fixture.personas.multi.userId!,role:'bg' as const})));
  await tx.insert(schema.rewardMember).values({tenantId:b.tenantId,unitId:unitOf.get(fixture.singleCompanyId)!,userId:fixture.personas.single.userId!,role:'pbp'});
  // Activity source rows: one forward decision per review, written as the owner (the route itself is exercised by the
  // behaviour tests in test/reward-desk-team-db.test.ts).
  await tx.insert(schema.rewardDecision).values(rows.filter(r=>r.status!=='draft').map(r=>({tenantId:b.tenantId,unitId:r.id,actorId:group.userId!,revision:1,action:'submit',fromStage:'draft',toStage:'bg',reason:'',digest:'x'})));
 });
 await owner.db.execute(sql`analyze public.reward_unit, public.reward_entry, public.reward_member, public.reward_calendar, public.reward_cycle, public.business_unit, public.reward_decision`);
},300_000);
afterAll(async()=>{console.log('RD42_TEAM_BUDGET_SUMMARY '+JSON.stringify(measured));await closeAll();});

const personaCtx=(persona:Persona):SessionContext=>({...fixture.personas[persona]});
async function measure<T>(key:Key,label:string,persona:Persona,scope:'all'|'one',work:()=>Promise<T>){
 state.session=personaCtx(persona);
 state.cookies=scope==='one'?{company_scope:fixture.singleCompanyId}:{};
 const observed=await observeStatements(work);
 const row={key,label,persona,scope,transactions:observed.transactions,statements:observed.statements.length,ms:Math.round(observed.ms)};
 console.log('RD42_TEAM_BUDGET '+JSON.stringify(row));
 measured[`${key}|${label}|${persona}|${scope}`]={transactions:row.transactions,statements:row.statements};
 expect(row.transactions,`${key} ${label} ${persona} ${scope} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
 expect(row.statements,`${key} ${label} ${persona} ${scope} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
 return {...observed,row};
}
const noWider=(wide:{row:{statements:number;transactions:number}},narrow:{row:{statements:number;transactions:number}})=>{
 expect(wide.row.statements,'statements').toBeLessThanOrEqual(narrow.row.statements);
 expect(wide.row.transactions,'transactions').toBeLessThanOrEqual(narrow.row.transactions);
};
const unitAt=(status:string)=>units.find(u=>u.status===status)!;
const teamPage=(unitId:string,sp:Record<string,string>={})=>serverTreeSnapshot(createElement(TeamReviewRoute,{params:Promise.resolve({unitId}),searchParams:Promise.resolve(sp)}));
const form=(fields:Record<string,string>)=>{const data=new FormData();for(const [k,v] of Object.entries(fields))data.set(k,v);data.set(ACTION_NAVIGATION_FIELD,'client');return data;};

describe('6cf6ad1c / efe64e48 / f156ce40: Reward Desk v42 stage 2 at group scale',()=>{
 it('renders the Team Review form within its budget, no wider for 71 companies than for one',async()=>{
  const unit=unitAt('bg');
  state.session=personaCtx('group');state.cookies={};await teamPage(unit.id);
  const group=await measure('team','form','group','all',()=>teamPage(unit.id));
  expect(JSON.stringify(group.result)).toContain('rewardTeamReview.title');
  const multiAll=await measure('team','form','multi','all',()=>teamPage(unit.id));
  const multiOne=await measure('team','form','multi','one',()=>teamPage(unit.id));
  noWider(multiAll,multiOne);
  // The person card adds the person's history read only.
  const [entry]=await owner.db.select({id:schema.rewardEntry.id}).from(schema.rewardEntry).where(eq(schema.rewardEntry.unitId,unit.id)).orderBy(asc(schema.rewardEntry.id)).limit(1);
  await measure('team','person-card','group','all',()=>teamPage(unit.id,{person:entry.id}));
  await measure('team','form','single','all',()=>teamPage(units.find(u=>u.companyId===fixture.singleCompanyId)!.id));
 },300_000);

 it('renders Approvals within its budget, no wider for 61 listed reviews than for one (option C)',async()=>{
  state.session=personaCtx('group');state.cookies={};await serverTreeSnapshot(createElement(ApprovalsRoute,{searchParams:Promise.resolve({})}));
  const group=await measure('approvals','matrix','group','all',()=>serverTreeSnapshot(createElement(ApprovalsRoute,{searchParams:Promise.resolve({})})));
  expect(JSON.stringify(group.result)).toContain('rewardApprovals.title');
  // Board ab2ec873: the List view also reads the cycles and the Group Rewards row actions (its own budget below).
  await measure('approvalsList','list','group','all',()=>serverTreeSnapshot(createElement(ApprovalsRoute,{searchParams:Promise.resolve({view:'list'})})));
  const multi=await measure('approvals','matrix','multi','all',()=>serverTreeSnapshot(createElement(ApprovalsRoute,{searchParams:Promise.resolve({})})));
  const single=await measure('approvals','matrix','single','all',()=>serverTreeSnapshot(createElement(ApprovalsRoute,{searchParams:Promise.resolve({})})));
  // Option C: the engine's figures for every listed review come from a fixed number of statements, so Group Rewards and the
  // BU CEO of every company (61 listed reviews with figures) cost no more than one company's PBP (one review).
  noWider(group,single);noWider(multi,single);
  console.log('RD42_TEAM_APPROVALS_SET_BASED '+JSON.stringify({group:group.row.statements,multi:multi.row.statements,single:single.row.statements,reviews:units.filter(u=>u.status!=='posted').length}));
 },600_000);

 it('renders Approvals › List with the reviews off the route, and Approvals › Promotions, within their budgets (board ab2ec873)',async()=>{
  const route=(sp:Record<string,string>)=>serverTreeSnapshot(createElement(ApprovalsRoute,{searchParams:Promise.resolve(sp)}));
  state.session=personaCtx('group');state.cookies={};await route({view:'list',others:'1'});
  // Group Rewards: the 71 reviews include ten posted ones, listed off the route with stage and headcount only.
  const group=await measure('approvalsList','others','group','all',()=>route({view:'list',others:'1'}));
  expect(JSON.stringify(group.result)).toContain('rewardApprovals.others.title');
  const multi=await measure('approvalsList','others','multi','all',()=>route({view:'list',others:'1'}));
  const single=await measure('approvalsList','others','single','all',()=>route({view:'list',others:'1'}));
  console.log('RD42_TEAM_APPROVALS_LIST '+JSON.stringify({group:group.row,multi:multi.row,single:single.row}));
  const promotions=await measure('promotions','page','group','all',()=>route({view:'promotions'}));
  expect(JSON.stringify(promotions.result)).toContain('approvals-promotions');
  // A PBP cannot open Promotions: refused, no nominations read beyond the empty company list.
  const refused=await measure('promotions','refused','single','all',()=>route({view:'promotions'}));
  expect(JSON.stringify(refused.result)).toContain('approvals-promotions-refused');
  // Board 6ea6a6fc: Archived reviews for Group Rewards (whole-group grant) and the refusal for one company's PBP.
  const archived=await measure('archived','page','group','all',()=>route({view:'archived'}));
  expect(JSON.stringify(archived.result)).toContain('approvals-archived-list');
  const archivedRefused=await measure('archived','refused','single','all',()=>route({view:'archived'}));
  expect(JSON.stringify(archivedRefused.result)).toContain('approvals-archived-refused');
 },600_000);

 it('renders Activity within its budget, no wider for 71 companies than for one',async()=>{
  const page=(sp:Record<string,string>={})=>serverTreeSnapshot(createElement(ActivityRoute,{searchParams:Promise.resolve(sp)}));
  state.session=personaCtx('group');state.cookies={};await page();
  const group=await measure('activity','page','group','all',()=>page());
  expect(JSON.stringify(group.result)).toContain('rewardActivity.kinds.all');
  await measure('activity','filtered','group','all',()=>page({type:'submission',company:fixture.singleCompanyId}));
  const multi=await measure('activity','page','multi','all',()=>page());
  const single=await measure('activity','page','single','all',()=>page());
  noWider(multi,single);
 },300_000);

 it('redirects the change log without a read',async()=>{
  state.session=personaCtx('group');
  const observed=await measure('changeLog','redirect','group','all',()=>ChangeLogRoute({searchParams:Promise.resolve({area:'bonus'})}).then(()=>'rendered').catch((error:unknown)=>String((error as {digest?:string}).digest)));
  expect(observed.result).toBe('NEXT_REDIRECT;replace;/rewards/activity?type=configuration');
 },60_000);

 it('measures the company form actions',async()=>{
  const gr=unitAt('gr');
  const [entry]=await owner.db.select().from(schema.rewardEntry).where(eq(schema.rewardEntry.unitId,gr.id)).orderBy(asc(schema.rewardEntry.id)).limit(1);
  const found=await measure('successors','search','group','all',()=>searchSuccessorsAction(gr.id,entry.id,'Fictional'));
  expect(found.result.ok).toBe(true);
  // Pin the submitted inputs, as a submission would, so the Group Rewards step may change a figure.
  const [unit]=await owner.db.select().from(schema.rewardUnit).where(eq(schema.rewardUnit.id,gr.id));
  const entries=await owner.db.select().from(schema.rewardEntry).where(eq(schema.rewardEntry.unitId,gr.id)).orderBy(asc(schema.rewardEntry.id));
  await owner.db.update(schema.rewardUnit).set({approvedDigest:rewardReviewDigest(unit,entries as unknown as RewardEntry[])}).where(eq(schema.rewardUnit.id,gr.id));
  const cell=await measure('cell','merit','group','all',()=>saveTeamCell(gr.id,unit.revision,entry.id,'meritBp','4',{},''));
  console.log('RD42_TEAM_CELL_RESULT '+JSON.stringify(cell.result.ok?{ok:true}:cell.result));
  const [after]=await owner.db.select({revision:schema.rewardUnit.revision}).from(schema.rewardUnit).where(eq(schema.rewardUnit.id,gr.id));
  const decided=await measure('decide','return-to-bu-ceo','group','all',()=>decideTeamAction(form({unitId:gr.id,revision:String(after.revision),action:'return',returnTo:'bg',reason:'Fictional return reason for the budget'})));
  expect(decided.result.navigate.startsWith(`/rewards/${gr.id}?`)).toBe(true);
  // 182c7136: no 31 Dec update waits on this review, so accepting it is refused (authorize first, nothing written).
  const [ec]=await owner.db.select({id:schema.rewardUnit.id,revision:schema.rewardUnit.revision}).from(schema.rewardUnit).where(eq(schema.rewardUnit.id,unitAt('ec').id));
  const accepted=await measure('accept','nothing-to-accept','group','all',()=>acceptDataUpdateAction(form({unitId:ec.id,revision:String(ec.revision)})));
  expect(accepted.result.navigate).toContain('error=');
  // 251eb59b rev 2: Group Rewards switches the JG H lump sum off on a draft review.
  const [draft]=await owner.db.select({id:schema.rewardUnit.id,revision:schema.rewardUnit.revision}).from(schema.rewardUnit).where(eq(schema.rewardUnit.id,unitAt('draft').id));
  const switched=await measure('lumpPlan','switch-off','group','all',()=>lumpPlanAction(draft.id,draft.revision,'h',false));
  console.log('RD42_TEAM_LUMP_PLAN_RESULT '+JSON.stringify(switched.result));
  expect(switched.result.ok).toBe(true);
 },300_000);

 it('measures the Employee Core sync actions (fc1ce5ce)',async()=>{
  // "Refresh data" on a review with the BU CEO queues one request; the poll reads its state.
  const bg=unitAt('bg');
  const requested=await measure('syncRequest','request','group','all',()=>requestDataRefreshAction(bg.id));
  console.log('RD42_TEAM_SYNC_REQUEST_RESULT '+JSON.stringify(requested.result));
  expect(requested.result).toMatchObject({ok:true,request:{state:'pending'}});
  const polled=await measure('syncStatus','poll','group','all',()=>dataRefreshStatusAction(bg.id));
  expect(polled.result).toMatchObject({ok:true,line:{busy:true,refresh:'request'}});
  // A person on a review with its BU CEO marked "Data changed since recommendation" (written as the owner, with the
  // submitted inputs pinned as a submission would): the BU CEO of every company keeps the recommendation.
  const [marked]=await owner.db.select({id:schema.rewardEntry.id}).from(schema.rewardEntry).where(eq(schema.rewardEntry.unitId,bg.id)).orderBy(asc(schema.rewardEntry.id)).limit(1);
  await owner.db.execute(sql`update reward_entry set facts=facts||jsonb_build_object('dataUpdate',jsonb_build_object('runId',${randomUUID()}::text,'asOf',${today}::text,'categories',jsonb_build_array('grade'),'recommended',true)) where id=${marked.id}::uuid`);
  const [bgUnit]=await owner.db.select().from(schema.rewardUnit).where(eq(schema.rewardUnit.id,bg.id));
  const bgEntries=await owner.db.select().from(schema.rewardEntry).where(eq(schema.rewardEntry.unitId,bg.id)).orderBy(asc(schema.rewardEntry.id));
  await owner.db.update(schema.rewardUnit).set({approvedDigest:rewardReviewDigest(bgUnit,bgEntries as unknown as RewardEntry[])}).where(eq(schema.rewardUnit.id,bg.id));
  const checked=await measure('dataCheck','keep','multi','all',()=>confirmDataChangeAction(bg.id,bgUnit.revision,marked.id));
  console.log('RD42_TEAM_DATA_CHECK_RESULT '+JSON.stringify(checked.result));
  expect(checked.result.ok).toBe(true);
  // The correction of a review approved for payroll (nothing applied, the differences listed), as previewed.
  const approved=unitAt('approved');
  state.session=personaCtx('group');state.cookies={};
  const preview=await previewRewardDataCorrection(personaCtx('group'),approved.id).catch((error:unknown)=>{console.log('RD42_TEAM_CORRECT_PREVIEW '+String((error as Error).message));return null;});
  const [unit]=await owner.db.select({revision:schema.rewardUnit.revision}).from(schema.rewardUnit).where(eq(schema.rewardUnit.id,approved.id));
  const corrected=await measure('dataCorrect','settled','group','all',()=>applyTeamDataCorrectionAction(form({unitId:approved.id,revision:String(unit.revision),
   digest:preview?.digest??'0'.repeat(64),reason:'Fictional late Employee Core correction for the budget'})));
  console.log('RD42_TEAM_DATA_CORRECT_RESULT '+JSON.stringify(corrected.result));
  expect(corrected.result.navigate.startsWith(`/rewards/${approved.id}?`)).toBe(true);
 },300_000);

 it('never takes a write on page load',async()=>{
  state.session=personaCtx('group');state.cookies={};
  for(const work of [()=>teamPage(unitAt('ec').id),()=>serverTreeSnapshot(createElement(ActivityRoute,{searchParams:Promise.resolve({})}))]){
   const observed=await observeStatements(work);
   expect(observed.statements.filter(s=>/^\s*(insert|update|delete)\b/i.test(s.sql)||/pg_advisory_xact_lock\(/i.test(s.sql)).map(s=>s.sql.slice(0,120))).toEqual([]);
  }
 },300_000);
});
