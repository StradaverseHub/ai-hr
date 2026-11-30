/** ADR 0181 read budgets for board f25224d0 (Reward Desk v42 menu; docs/architecture/FUTURE-BUILD-CONTRACT.md "Database
 * read cost", rule 6) and board efe64e48 stage 4:
 *  - app/rewards/budget/page.tsx, Budget in Quick actions: the v42 Budget page (stage 4), read set-based by
 *    packs/rewards/budget.ts (a fixed number of statements; the engine runs in memory), so 71 companies cost no more than
 *    one (docs/adr/2026-11-30-reward-desk-offcycle-analytics-budget.md). It replaced the interim reader (rewardDashboard),
 *    which cost 2,328 statements at 71 companies.
 *  - app/rewards/analytics/page.tsx, the v42 Analytics page (stage 4): its figures come from the existing analytics owner,
 *    which still projects each review in view (packs/rewards/analytics.ts). The cost is recorded, not claimed flat.
 *  - app/rewards/offcycle/page.tsx, the Off-Cycle menu line: the existing off-cycle view (rewardOffcycleDashboard).
 * The fixture is the Home read budget's (test/rewards-home-read-budget.test.ts): 71 companies, 1,000 employments, one
 * annual review per company at every stage, calendars and seats.
 *
 * Each page is rendered as one server render (real modules; session, cookies and translations mocked at the Next.js edge
 * only) and its statements and transactions are counted with observeStatements. It proves the recorded budgets (budgets
 * only go down; raising one needs an ADR note), that Off-Cycle is no wider for 71 companies than for one, and that neither
 * page writes on load.
 * Every measurement is printed as one `RD42_INTERIM_BUDGET {json}` line. All names are invented. */
import {createElement} from 'react';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown,cookies:{} as Record<string,string>}));
vi.mock('next/headers',()=>({
 headers:async()=>new Headers({'x-pathname':'/rewards/budget'}),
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
import RewardBudgetPage from '../app/rewards/budget/page';
import RewardsAnalyticsPage from '../app/rewards/analytics/page';
import RewardOffcyclePage from '../app/rewards/offcycle/page';
import {randomUUID} from 'node:crypto';
import {defaultPolicy,emptyFacts,emptyRecommendation} from '../packs/rewards/model';
import {todayInKualaLumpur} from '../lib/hr-date';
import {addHrDays} from '../lib/today/audience';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {observeStatements} from './helpers/statement-observer';
import {serverTreeSnapshot} from './helpers/server-tree-snapshot';

type Key='budget'|'offcycle'|'analytics';
/** Recorded budgets: the largest (transactions, statements) over every persona and scope below. Budgets only go down;
 * raising one needs an ADR note. */
const BUDGETS:Record<Key,{transactions:number;statements:number}>={
 // Budget (efe64e48 stage 4, set-based): was 5 transactions and 2,328 statements with the interim reader (alpha-focused-checks
 // run 46363585324). Measured on the CI runner (run 46375726089): 3 transactions and 10 statements for every persona and
 // scope, the same for 71 companies as for one.
 budget:{transactions:3,statements:10},
 // Analytics (efe64e48 stage 4): the analytics owner projects each review in view, so the cost follows the reviews in view.
 // Measured on the CI runner (run 46375726089): 4 transactions; 2,269 statements over 71 companies, 40 for one company.
 analytics:{transactions:4,statements:2269},
 // Off-Cycle: 3 and 7 for every persona and scope.
 offcycle:{transactions:3,statements:7},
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
 // Fixture rows are written as the owner with triggers off, as test/reward-cycle-readiness-read-budget.test.ts does: the
 // review admission guards (approved plan binding) are exercised by the Rewards admission tests, not by a read budget.
 await owner.db.transaction(async tx=>{
  await tx.execute(sql`set local session_replication_role=replica`);
  const [cycle]=await tx.insert(schema.rewardCycle).values({tenantId:b.tenantId,name:`Fictional Scale Cycle ${year}`,year,createdBy:group.userId!}).returning({id:schema.rewardCycle.id});
  // Six "All Companies" business units, so any company may use them (app.company_org_bu_usable).
  const bus=await tx.insert(schema.businessUnit).values(Array.from({length:6},(_,i)=>({tenantId:b.tenantId,companyId:b.companyId,code:`SCALE-BU-${i}`,
   name:`Fictional Scale BU ${String.fromCharCode(65+i)}`,label:`Fictional Scale BU ${String.fromCharCode(65+i)}`,isGlobal:true}))).returning({id:schema.businessUnit.id});
  const policy={...defaultPolicy(year),year};
  const rows=await tx.insert(schema.rewardUnit).values(fixture.companyIds.map((companyId,i)=>({tenantId:b.tenantId,cycleId:cycle.id,companyId,businessUnitId:bus[i%6].id,
   policy,status:STAGES[i%STAGES.length],snapshotDate:today,createdBy:group.userId!,kind:'annual' as const} as typeof schema.rewardUnit.$inferInsert)))
   .returning({id:schema.rewardUnit.id,companyId:schema.rewardUnit.companyId,status:schema.rewardUnit.status});
  // Released reviews from the retained historical workflow (as test/rewards-setup-fixture.ts marks them, owner only).
  await tx.execute(sql`update public.reward_unit set preparation_required=false where tenant_id=${b.tenantId}::uuid and cycle_id=${cycle.id}::uuid`);
  units.push(...rows);
  const unitOf=new Map(rows.map(r=>[r.companyId,r.id]));
  const employments=await tx.execute<{id:string;personId:string;companyId:string}>(sql`select id,person_id as "personId",company_id as "companyId" from employment
   where tenant_id=${b.tenantId}::uuid and id=any(string_to_array(${fixture.activeEmploymentIds.join(',')},',')::uuid[])`);
  const entries=[...employments].filter(e=>unitOf.has(e.companyId)).map((e,i)=>({tenantId:b.tenantId,unitId:unitOf.get(e.companyId)!,employmentId:e.id,
   // Complete rows (the budget reader validates them), shaped as test/reward-cycle-readiness-read-budget.test.ts writes them.
   source:{employmentId:e.id,personId:e.personId,compensationId:randomUUID(),employeeCode:'FX',name:'Fictional',grade:'12',gradeId:null,basicCents:500000,currency:'MYR',payMode:'monthly',
    hiredOn:'2022-01-01',confirmedOn:'2022-04-01',notice:false,lastPayChange:null,confirmationPayChange:false,performanceReviewId:null,performanceRating:null},
   facts:{...emptyFacts(),reviewed:true,talent:'SCORE' as const,performance:'ME' as const,confidentiality:i%9===0?'bg' as const:'standard' as const},recommendation:emptyRecommendation()}));
  for(let i=0;i<entries.length;i+=500)await tx.insert(schema.rewardEntry).values(entries.slice(i,i+500) as never);
  await tx.insert(schema.rewardCalendar).values(fixture.companyIds.map(companyId=>({tenantId:b.tenantId,cycleId:cycle.id,companyId,updatedBy:group.userId!,
   buDue:addHrDays(today,1),returnedDue:addHrDays(today,-2),bgDue:addHrDays(today,3),grDue:today,ctroDue:addHrDays(today,10),ecDue:addHrDays(today,-1),payrollDue:addHrDays(today,20)})));
  // Seats: Group Rewards for the whole group; the multi-company persona is BU CEO company by company; the single-company
  // persona is the PBP of one company.
  await tx.execute(sql`insert into reward_group_role_grant(tenant_id,user_id,role,active,revision) values(${b.tenantId}::uuid,${group.userId!}::uuid,'gr',true,1)`);
  await tx.insert(schema.rewardMember).values(rows.map(r=>({tenantId:b.tenantId,unitId:r.id,userId:fixture.personas.multi.userId!,role:'bg' as const})));
  await tx.insert(schema.rewardMember).values({tenantId:b.tenantId,unitId:unitOf.get(fixture.singleCompanyId)!,userId:fixture.personas.single.userId!,role:'pbp'});
  // efe64e48 stage 4: the company-by-company persona also holds the PBP seat on every review, so Budget (a PBP page) can be
  // measured for the same person over 71 companies and over one.
  await tx.insert(schema.rewardMember).values(rows.map(r=>({tenantId:b.tenantId,unitId:r.id,userId:fixture.personas.multi.userId!,role:'pbp' as const})));
 });
 await owner.db.execute(sql`analyze public.reward_unit, public.reward_entry, public.reward_member, public.reward_calendar, public.reward_cycle, public.business_unit`);
},300_000);
afterAll(async()=>{console.log('RD42_INTERIM_BUDGET_SUMMARY '+JSON.stringify(measured));await closeAll();});

const personaCtx=(persona:Persona):SessionContext=>({...fixture.personas[persona]});
async function measure<T>(key:Key,label:string,persona:Persona,scope:'all'|'one',work:()=>Promise<T>){
 state.session=personaCtx(persona);
 state.cookies=scope==='one'?{company_scope:fixture.singleCompanyId}:{};
 const observed=await observeStatements(work);
 const row={key,label,persona,scope,transactions:observed.transactions,statements:observed.statements.length,ms:Math.round(observed.ms)};
 console.log('RD42_INTERIM_BUDGET '+JSON.stringify(row));
 measured[`${key}|${label}|${persona}|${scope}`]={transactions:row.transactions,statements:row.statements};
 expect(row.transactions,`${key} ${label} ${persona} ${scope} transactions`).toBeGreaterThan(0);
 expect(row.transactions,`${key} ${label} ${persona} ${scope} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
 expect(row.statements,`${key} ${label} ${persona} ${scope} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
 return {...observed,row};
}
const noWider=(wide:{row:{statements:number;transactions:number}},narrow:{row:{statements:number;transactions:number}})=>{
 expect(wide.row.statements,'statements').toBeLessThanOrEqual(narrow.row.statements);
 expect(wide.row.transactions,'transactions').toBeLessThanOrEqual(narrow.row.transactions);
};

describe('f25224d0: Reward Desk interim Budget and Off-Cycle pages at group scale',()=>{
 it('renders Budget within its recorded budget for every persona, no wider for 71 companies than for one',async()=>{
  const page=()=>serverTreeSnapshot(createElement(RewardBudgetPage,{searchParams:Promise.resolve({})}));
  state.session=personaCtx('group');state.cookies={};await page();
  const group=await measure('budget','year-end','group','all',page);
  expect(JSON.stringify(group.result)).toContain('budget-salary-table');
  await measure('budget','year-end','group','one',page);
  const all=await measure('budget','year-end','multi','all',page);
  const one=await measure('budget','year-end','multi','one',page);
  noWider(all,one);
  await measure('budget','year-end','single','all',page);
 },300_000);
 it('renders Analytics within its recorded budget',async()=>{
  const page=()=>serverTreeSnapshot(createElement(RewardsAnalyticsPage,{searchParams:Promise.resolve({})}));
  state.session=personaCtx('group');state.cookies={};await page();
  await measure('analytics','salary','group','all',page);
  await measure('analytics','salary','multi','all',page);
  await measure('analytics','salary','multi','one',page);
  await measure('analytics','salary','single','all',page);
 },600_000);
 it('renders Off-Cycle within its budget, no wider for 71 companies than for one',async()=>{
  state.session=personaCtx('group');state.cookies={};await serverTreeSnapshot(createElement(RewardOffcyclePage));
  await measure('offcycle','page','group','all',()=>serverTreeSnapshot(createElement(RewardOffcyclePage)));
  const all=await measure('offcycle','page','multi','all',()=>serverTreeSnapshot(createElement(RewardOffcyclePage)));
  const one=await measure('offcycle','page','multi','one',()=>serverTreeSnapshot(createElement(RewardOffcyclePage)));
  noWider(all,one);
  await measure('offcycle','page','single','all',()=>serverTreeSnapshot(createElement(RewardOffcyclePage)));
 },300_000);
 it('never takes a write on page load',async()=>{
  state.session=personaCtx('group');state.cookies={};
  for(const page of [RewardBudgetPage,RewardOffcyclePage,RewardsAnalyticsPage] as ((props:{searchParams:Promise<Record<string,string>>})=>unknown)[]){
   const observed=await observeStatements(()=>serverTreeSnapshot(createElement(page as never,{searchParams:Promise.resolve({})} as never)));
   expect(observed.statements.filter(s=>/^\s*(insert|update|delete)\b/i.test(s.sql)||/pg_advisory_xact_lock\(/i.test(s.sql)).map(s=>s.sql.slice(0,120))).toEqual([]);
  }
 },300_000);
});
