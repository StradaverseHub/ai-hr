/** ADR 0181 read budgets for board 343ae9cf, Reward Desk › Configuration › Cycle readiness
 * (docs/architecture/FUTURE-BUILD-CONTRACT.md "Database read cost", rules 6 and 7; docs/SCALE-AND-RELEASE-RULES.md
 * rules 2 and 3):
 *  - app/admin/rewards/cycle-readiness/page.tsx — the whole page (cycles, open stamp, sign-offs and the 17 live checks)
 *    in one statement for the cycle;
 *  - actions.ts signReadinessItemAction (tick) and openRewardCycleAction (Open the cycle anyway, with a reason);
 *  - the Home card export rewardCycleReadinessCard, the same single read;
 *  - boards 3d3b46d4 + 7662ab33: the Companies tab (?tab=companies, one statement for every company's nine checks) and
 *    openCompaniesAction (Open to Company CEO for every chosen company in one command), each the same for 60 companies
 *    as for one.
 *
 * On the fictional 71-company / 1,000-employment group fixture (test/helpers/ai-centre-scale-fixture.ts) a 2026
 * year-end cycle holds one annual review for each of the 60 staffed companies, an entry for every employment, seats,
 * calendars, budget inputs and PAT; a 2025 cycle holds one review of one company. The page is rendered as one server
 * render and each action is called as the browser calls it (real modules; session and translations mocked at the
 * Next.js edge only), and statements and transactions are counted with observeStatements. It proves:
 *  - budget: no measurement exceeds BUDGETS (transactions, statements). Budgets only go down; raising one needs an ADR
 *    note (docs/adr/2026-11-30-reward-desk-cycle-readiness.md);
 *  - no per-company or per-row loop: the 60-company cycle costs exactly the statements of the one-company cycle;
 *  - the read is right at scale: the review, company and missing-rating counts equal values computed here from the
 *    fixture rows (nonempty), and the Home card agrees with the page.
 * Every measurement is printed as one `RD343_BUDGET {json}` line. All names are invented. */
import {randomUUID} from 'node:crypto';
import {createElement} from 'react';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown}));
vi.mock('next/headers',()=>({
 headers:async()=>new Headers({'x-pathname':'/admin/rewards/cycle-readiness'}),
 cookies:async()=>({get:()=>undefined,getAll:()=>[],has:()=>false}),
}));
vi.mock('next-intl/server',()=>{
 const translator=(namespace?:string)=>{
  const t=(key:string,values?:Record<string,unknown>)=>`${namespace?namespace+'.':''}${key}${values?JSON.stringify(values):''}`;
  return Object.assign(t,{rich:t,markup:t,raw:(key:string)=>key,has:()=>true});
 };
 return {getLocale:async()=>'en',getTranslations:async(arg?:string|{namespace?:string})=>translator(typeof arg==='string'?arg:arg?.namespace)};
});
vi.mock('next/cache',async importOriginal=>({...await importOriginal<typeof import('next/cache')>(),revalidatePath:vi.fn(),revalidateTag:vi.fn()}));
vi.mock('next/navigation',async importOriginal=>({...await importOriginal<typeof import('next/navigation')>(),
 redirect:vi.fn((url:string)=>{throw Object.assign(new Error(`NEXT_REDIRECT ${url}`),{digest:`NEXT_REDIRECT;replace;${url}`});}),
 notFound:vi.fn(()=>{throw Object.assign(new Error('NEXT_NOT_FOUND'),{digest:'NEXT_HTTP_ERROR_FALLBACK;404'});})}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));

import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import CycleReadinessPage from '../app/admin/rewards/cycle-readiness/page';
import {signReadinessItemAction,openRewardCycleAction,openCompaniesAction} from '../app/admin/rewards/cycle-readiness/actions';
import {rewardCycleCompanies,rewardCycleReadiness,rewardCycleReadinessCard} from '../packs/rewards/readiness';
import {ACTION_NAVIGATION_FIELD} from '../lib/action-navigation';
import {hireEmployee} from '../core/org';
import {defaultPolicy,emptyFacts,emptyRecommendation} from '../packs/rewards/model';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {observeStatements} from './helpers/statement-observer';
import {serverTreeSnapshot} from './helpers/server-tree-snapshot';

type Key='page'|'card'|'signReadinessItemAction'|'openRewardCycleAction'|'companies'|'openCompaniesAction';
/** Recorded budgets: the largest (transactions, statements) measured. Budgets only go down; raising one needs an ADR note.
 * First values are the ceilings this change was built to; the CI runner's measured values are printed (RD343_BUDGET). */
const BUDGETS:Record<Key,{transactions:number;statements:number}>={
 page:{transactions:1,statements:4},
 card:{transactions:1,statements:4},
 signReadinessItemAction:{transactions:1,statements:10},
 openRewardCycleAction:{transactions:1,statements:10},
 companies:{transactions:1,statements:4},
 openCompaniesAction:{transactions:1,statements:12},
};
let b:Base,fixture:ScaleFixture,gr:SessionContext,bigCycle:string,smallCycle:string,expectedMissing=0,staffedCompanies=0,eligible=0;
const measured:Record<string,{transactions:number;statements:number}>={};

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();await setModule(b.tenantId,'rewards','active');
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 const hired=await hireEmployee(adminCtx(b),{person:{fullName:'Fictional scale Group Rewards lead',primaryEmail:randomUUID()+'@readiness-scale.test'},companyId:b.companyId,departmentId:b.deptA,
  employmentType:'full_time',employeeCode:'RDS-'+randomUUID().slice(0,6),hiredOn:'2024-01-01'});
 const userId=await createAppUser(b.tenantId,hired.personId,'employee');
 gr={...fixture.personas.group,userId,personId:hired.personId,roles:['employee'],grants:[{role:'employee',companyId:null}]};
 const employments=await owner.db.execute<{id:string;person_id:string;company_id:string}>(sql`select id,person_id,company_id from employment where tenant_id=${b.tenantId}::uuid and employee_code like 'FX-%' order by employee_code`);
 expect(employments.length).toBeGreaterThanOrEqual(1000);eligible=employments.length;
 const companies=[...new Set(employments.map(e=>e.company_id))];staffedCompanies=companies.length;
 expect(staffedCompanies).toBeGreaterThanOrEqual(60);
 await owner.db.transaction(async tx=>{
  await tx.execute(sql`set local session_replication_role=replica`);
  await tx.execute(sql`insert into reward_setup_grant(tenant_id,user_id,role,valid_from,created_by,reason) values(${b.tenantId}::uuid,${userId}::uuid,'gr','2000-01-01',${b.adminUserId}::uuid,'Fictional whole-group Group Rewards editor')`);
  const units=await tx.insert(schema.businessUnit).values(companies.map((companyId,i)=>({tenantId:b.tenantId,companyId,code:`RDS-${i}`,name:`Fictional scale unit ${i}`}))).returning({id:schema.businessUnit.id,companyId:schema.businessUnit.companyId});
  const [big]=await tx.insert(schema.rewardCycle).values({tenantId:b.tenantId,name:'Fictional 2026 scale year-end',year:2026,createdBy:userId}).returning();bigCycle=big.id;
  const [small]=await tx.insert(schema.rewardCycle).values({tenantId:b.tenantId,name:'Fictional 2025 single-company year-end',year:2025,createdBy:userId}).returning();smallCycle=small.id;
  const reviews=await tx.insert(schema.rewardUnit).values([
   ...units.map(u=>({tenantId:b.tenantId,cycleId:bigCycle,companyId:u.companyId!,businessUnitId:u.id,policy:{...defaultPolicy(2026),ranges:{'12':[300000,400000,500000] as [number,number,number]}},snapshotDate:'2026-10-31',createdBy:userId})),
   {tenantId:b.tenantId,cycleId:smallCycle,companyId:units[0].companyId!,businessUnitId:units[0].id,policy:defaultPolicy(2025),snapshotDate:'2025-10-31',createdBy:userId}]).returning({id:schema.rewardUnit.id,companyId:schema.rewardUnit.companyId,cycleId:schema.rewardUnit.cycleId});
  const bigUnit=new Map(reviews.filter(r=>r.cycleId===bigCycle).map(r=>[r.companyId,r.id])),smallUnit=reviews.find(r=>r.cycleId===smallCycle)!.id;
  await tx.insert(schema.rewardMember).values(reviews.flatMap(r=>(['bu','bg','pbp'] as const).map(role=>({tenantId:b.tenantId,unitId:r.id,userId,role}))));
  await tx.insert(schema.rewardCalendar).values([...companies.map(companyId=>({companyId,cycleId:bigCycle})),{companyId:companies[0],cycleId:smallCycle}].map(c=>({tenantId:b.tenantId,...c,
   buDue:'2026-12-11',bgDue:'2026-12-18',grDue:'2027-01-05',ctroDue:'2027-01-12',ecDue:'2027-01-19',payrollDue:'2027-01-25',caseDue:'2026-12-10',updatedBy:userId})));
  // Every tenth person has no talent rating: the independent expectation for D03.
  const rows=employments.map((e,i)=>{const missing=i%10===0;if(missing)expectedMissing++;return{tenantId:b.tenantId,unitId:bigUnit.get(e.company_id)!,employmentId:e.id,
   source:{employmentId:e.id,personId:e.person_id,compensationId:randomUUID(),employeeCode:'FX',name:'Fictional',grade:'12',gradeId:null,basicCents:450000,currency:'MYR',payMode:'monthly',
    hiredOn:'2022-01-01',confirmedOn:'2022-04-01',notice:false,lastPayChange:null,confirmationPayChange:false,performanceReviewId:null,performanceRating:null} as never,
   facts:{...emptyFacts(),talent:missing?null:'STAR' as const,performance:'ME' as const,reviewed:true},recommendation:emptyRecommendation()};});
  for(let i=0;i<rows.length;i+=250)await tx.insert(schema.rewardEntry).values(rows.slice(i,i+250));
  await tx.insert(schema.rewardEntry).values({tenantId:b.tenantId,unitId:smallUnit,employmentId:employments[0].id,source:rows[0].source,facts:{...rows[0].facts,talent:'STAR'},recommendation:emptyRecommendation()});
  await tx.insert(schema.rewardGovernance).values(reviews.map(r=>({tenantId:b.tenantId,unitId:r.id,state:{version:1,inputs:{targetCents:100000000,forecastCents:90000000,actualCents:null,targetMonthsBp:20000,multiplierBp:10000,branchRatings:{}},
   selection:null,exemption:null,awards:{},previousPools:null} as never})));
 });
 await owner.db.execute(sql`analyze public.reward_entry, public.reward_unit, public.reward_member, public.employment, public.assignment, public.app_user`);
},300_000);
afterAll(async()=>{console.log('RD343_BUDGET_SUMMARY '+JSON.stringify(measured));await closeAll();});

async function measure<T>(key:Key,label:string,work:()=>Promise<T>){
 state.session=gr;
 const observed=await observeStatements(()=>work().catch((error:unknown)=>{
  const digest=(error as {digest?:unknown})?.digest;if(typeof digest==='string'&&digest.startsWith('NEXT_'))return {redirect:digest} as T;throw error;}));
 const row={key,label,transactions:observed.transactions,statements:observed.statements.length,ms:Math.round(observed.ms)};
 console.log('RD343_BUDGET '+JSON.stringify(row));
 measured[`${key}|${label}`]={transactions:row.transactions,statements:row.statements};
 expect(row.transactions,`${key} ${label} transactions`).toBeGreaterThan(0);
 expect(row.transactions,`${key} ${label} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
 expect(row.statements,`${key} ${label} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
 return{...observed,row};
}
const form=(fields:Record<string,string>)=>{const data=new FormData();for(const [k,v] of Object.entries(fields))data.set(k,v);data.set(ACTION_NAVIGATION_FIELD,'client');return data;};

describe('343ae9cf Cycle readiness at group scale',()=>{
 it('reads the whole cycle in one statement, the same for 60 companies as for one, with the right counts',async()=>{
  state.session=gr;
  const render=(cycle:string)=>serverTreeSnapshot(createElement(CycleReadinessPage,{searchParams:Promise.resolve({cycle})}));
  await render(bigCycle);
  const wide=await measure('page','60 companies',()=>render(bigCycle)),narrow=await measure('page','1 company',()=>render(smallCycle));
  expect(wide.row.statements).toBe(narrow.row.statements);expect(wide.row.transactions).toBe(narrow.row.transactions);
  const text=JSON.stringify(wide.result);
  expect(text).toContain('rewardReadiness.title');expect(text).toContain('rewardReadiness.items.G04.task');
  const card=await measure('card','home',()=>rewardCycleReadinessCard(gr));
  const page=(await rewardCycleReadiness(gr,bigCycle)).value!;
  expect(expectedMissing).toBeGreaterThan(0);
  // 27025296: the cycle lists every company Organisation & route lists, including the tenant's companies without a review
  // (no Business Unit yet); the reviews are the 60 staffed companies'.
  const listed=(await rewardCycleCompanies(gr,bigCycle)).value!.rows;
  expect(page.reviews).toBe(staffedCompanies);expect(page.companies).toBe(listed.length);
  expect(listed.filter(r=>r.unitId)).toHaveLength(staffedCompanies);
  // c0d8f827: "x of n" — every staffed employment is eligible (confirmed long before the cut-off, none on notice).
  expect(page.checks.D03).toEqual({status:'issue',count:expectedMissing,total:eligible,messages:[{key:'D03.issueOf',values:{count:expectedMissing,total:eligible,year:2026}},
   // 27025296: the listed companies without a review are named as not covered.
   {key:'coverage',values:{companies:listed.length,reviewed:staffedCompanies}}]});
  expect(page.reviewedCompanies).toBe(staffedCompanies);
  // 27025296: C01 also counts the listed companies without a review; they have no route dates of their own yet.
  expect(page.checks.C01).toMatchObject({status:'issue',count:listed.length-staffedCompanies});expect(page.checks.D07.status).toBe('issue');
  expect(card.result).toEqual({href:'/admin/rewards/cycle-readiness',signedOff:0,total:34,liveIssues:page.summary.liveIssues,open:34});
  // The default cycle is the latest year's.
  expect((await rewardCycleReadiness(gr,null)).value!.cycle.id).toBe(bigCycle);
 },300_000);

 it('ticks and opens the cycle in a bounded number of statements',async()=>{
  const tick=await measure('signReadinessItemAction','tick',()=>signReadinessItemAction(form({cycleId:bigCycle,code:'D07',signed:'1',filter:'open'})));
  // A fresh `v` on every save makes the client fetch the page again (an anchor-only change would not).
  expect((tick.result as {navigate:string}).navigate).toMatch(new RegExp(`^/admin/rewards/cycle-readiness\\?cycle=${bigCycle}&filter=open&v=[0-9a-z]+#rd-D07$`));
  const untick=await measure('signReadinessItemAction','untick',()=>signReadinessItemAction(form({cycleId:bigCycle,code:'D07',signed:'0',filter:'all'})));
  expect((untick.result as {navigate:string}).navigate).toMatch(new RegExp(`^/admin/rewards/cycle-readiness\\?cycle=${bigCycle}&v=[0-9a-z]+#rd-D07$`));
  expect((untick.result as {navigate:string}).navigate).not.toBe((tick.result as {navigate:string}).navigate);
  const refused=await measure('openRewardCycleAction','no reason',()=>openRewardCycleAction(form({cycleId:bigCycle,filter:'all',reason:''})));
  expect((refused.result as {navigate:string}).navigate).toContain('error=');
  const opened=await measure('openRewardCycleAction','anyway',()=>openRewardCycleAction(form({cycleId:bigCycle,filter:'all',reason:'Fictional scale opening with items still open'})));
  expect((opened.result as {navigate:string}).navigate).toContain('toast=');
  expect((await rewardCycleReadiness(gr,bigCycle)).value!.cycle.openReason).toBe('Fictional scale opening with items still open');
 },120_000);
});

describe('3d3b46d4 Cycle readiness › Companies at group scale',()=>{
 it('reads every company in one statement and opens every chosen company in one bounded command, the same for 60 as for one',async()=>{
  state.session=gr;
  const render=(cycle:string)=>serverTreeSnapshot(createElement(CycleReadinessPage,{searchParams:Promise.resolve({cycle,tab:'companies'})}));
  await render(bigCycle);
  const wide=await measure('companies','60 companies',()=>render(bigCycle)),narrow=await measure('companies','1 company',()=>render(smallCycle));
  expect(wide.row.statements).toBe(narrow.row.statements);expect(wide.row.transactions).toBe(narrow.row.transactions);
  const rows=(await rewardCycleCompanies(gr,bigCycle)).value!.rows;
  // 27025296: the 60 reviewed companies, and the tenant's listed companies without a review (never openable).
  expect(rows.filter(r=>r.unitId)).toHaveLength(staffedCompanies);
  expect(rows.filter(r=>!r.unitId).every(r=>!r.opened)).toBe(true);
  // Every review lacks Review Plans choices and a certified data check, so none is Ready (independent of the fixture's people).
  expect(rows.filter(r=>r.unitId).every(r=>!r.opened&&r.failing.includes('salaryStructure')&&r.failing.includes('dataCertified'))).toBe(true);
  await owner.db.execute(sql`update reward_cycle set opened_at=coalesce(opened_at,now()),opened_by=coalesce(opened_by,${gr.userId}::uuid) where id in (${bigCycle}::uuid,${smallCycle}::uuid)`);
  const smallUnits=(await rewardCycleCompanies(gr,smallCycle)).value!.rows.flatMap(r=>r.unitId?[r.unitId]:[]);
  const one=await measure('openCompaniesAction','1 company',()=>openCompaniesAction({cycleId:smallCycle,unitIds:smallUnits,reason:'Fictional scale opening of one company'}));
  const all=await measure('openCompaniesAction','60 companies',()=>openCompaniesAction({cycleId:bigCycle,unitIds:rows.flatMap(r=>r.unitId?[r.unitId]:[]),reason:'Fictional scale opening of every company'}));
  expect(all.row.statements).toBe(one.row.statements);
  expect(one.result).toMatchObject({ok:true,opened:1,refused:[]});expect(all.result).toMatchObject({ok:true,opened:staffedCompanies,refused:[]});
  expect((await rewardCycleCompanies(gr,bigCycle)).value!.rows.filter(r=>r.unitId).every(r=>r.opened&&r.openReason==='Fictional scale opening of every company')).toBe(true);
  const [counted]=await owner.db.execute<{openings:number;activity:number}>(sql`select (select count(*)::int from reward_company_opening where cycle_id=${bigCycle}::uuid) as openings,
   (select count(*)::int from reward_config_change where item_id=${bigCycle}::uuid and action='released' and item_label like 'Open to Company CEO%') as activity`);
  expect(counted).toEqual({openings:staffedCompanies,activity:1});
 },300_000);
});
