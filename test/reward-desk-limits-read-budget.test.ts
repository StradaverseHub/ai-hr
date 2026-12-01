/** ADR 0181 read budgets for boards ce856fee, efe64e48 and f156ce40 (Reward Desk v42 stage 2;
 * docs/architecture/FUTURE-BUILD-CONTRACT.md "Database read cost", rule 6):
 *  - app/admin/rewards/budgets-limits/page.tsx and its preview and save actions;
 *  - app/admin/rewards/exemptions/page.tsx and its preview and save actions;
 *  - app/rewards/rules/page.tsx;
 *  - app/admin/rewards/approval-matrix/page.tsx.
 * The fixture is the Home read budget's (test/rewards-home-read-budget.test.ts): 71 companies, 1,000 employments, one
 * annual review per company at every stage, calendars and seats. Each page is rendered as one server render (real
 * modules; session, cookies and translations mocked at the Next.js edge only) and each action is called as the browser
 * calls it; statements and transactions are counted with observeStatements. Every page and action is one bounded read
 * whatever the number of companies: the 71-company group costs no more than the one-company PBP. No page writes on load.
 * Every measurement is printed as one `RD42_LIMITS_BUDGET {json}` line. All names are invented. */
import {createElement} from 'react';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown,cookies:{} as Record<string,string>}));
vi.mock('next/headers',()=>({
 headers:async()=>new Headers({'x-pathname':'/admin/rewards/budgets-limits'}),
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
import BudgetsLimitsPage from '../app/admin/rewards/budgets-limits/page';
import ExemptionsPage from '../app/admin/rewards/exemptions/page';
import RewardRulesPage from '../app/rewards/rules/page';
import ApprovalMatrixPage from '../app/admin/rewards/approval-matrix/page';
import {previewBudgetsAction,saveBudgetsAction} from '../app/admin/rewards/budgets-limits/actions';
import {previewExemptionAction,saveExemptionAction} from '../app/admin/rewards/exemptions/actions';
import {randomUUID} from 'node:crypto';
import {defaultPolicy,emptyFacts,emptyRecommendation} from '../packs/rewards/model';
import {todayInKualaLumpur} from '../lib/hr-date';
import {addHrDays} from '../lib/today/audience';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {observeStatements} from './helpers/statement-observer';
import {serverTreeSnapshot} from './helpers/server-tree-snapshot';

type Key='budgets'|'exemptions'|'rules'|'matrix'|'budgetsPreview'|'budgetsSave'|'exemptionPreview'|'exemptionSave';
/** Recorded budgets: the largest (transactions, statements) over every persona and scope below. Budgets only go down;
 * raising one needs an ADR note. */
const BUDGETS:Record<Key,{transactions:number;statements:number}>={
 // Measured on the CI runner (alpha-focused-checks runs 46377787633 and 46379936765): the 71-company group; Rules
 // costs the same for the group and for a one-company PBP.
 budgets:{transactions:2,statements:9},
 exemptions:{transactions:2,statements:5},
 rules:{transactions:2,statements:5},
 // 7830 (f156ce40): the page also reads its own Role permissions row (one more transaction and two statements, run
 // 46384724413); recorded in docs/adr/2026-11-30-reward-desk-limits-rules-access.md decision 9.
 matrix:{transactions:4,statements:14},
 budgetsPreview:{transactions:1,statements:5},
 budgetsSave:{transactions:1,statements:10},
 exemptionPreview:{transactions:1,statements:4},
 exemptionSave:{transactions:1,statements:10},
};
type Persona='group'|'single';
const STAGES=['draft','bg','gr','ctro','ec','approved','posted'] as const;
let b:Base,fixture:ScaleFixture,cycleId='';
const units:{id:string;companyId:string;status:string}[]=[];
const measured:Record<string,{transactions:number;statements:number}>={};
const today=todayInKualaLumpur(),year=Number(today.slice(0,4));

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 await setModule(b.tenantId,'rewards','active');
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 const group=fixture.personas.group;
 // Fixture rows are written as the owner with triggers off, as test/reward-desk-interim-pages-read-budget.test.ts does.
 await owner.db.transaction(async tx=>{
  await tx.execute(sql`set local session_replication_role=replica`);
  const [cycle]=await tx.insert(schema.rewardCycle).values({tenantId:b.tenantId,name:`Fictional Scale Cycle ${year}`,year,createdBy:group.userId!}).returning({id:schema.rewardCycle.id});
  cycleId=cycle.id;
  const bus=await tx.insert(schema.businessUnit).values(Array.from({length:6},(_,i)=>({tenantId:b.tenantId,companyId:b.companyId,code:`SCALE-BU-${i}`,
   name:`Fictional Scale BU ${String.fromCharCode(65+i)}`,label:`Fictional Scale BU ${String.fromCharCode(65+i)}`,isGlobal:true}))).returning({id:schema.businessUnit.id});
  const policy={...defaultPolicy(year),year};
  const rows=await tx.insert(schema.rewardUnit).values(fixture.companyIds.map((companyId,i)=>({tenantId:b.tenantId,cycleId:cycle.id,companyId,businessUnitId:bus[i%6].id,
   policy,status:STAGES[i%STAGES.length],snapshotDate:today,createdBy:group.userId!,kind:'annual' as const} as typeof schema.rewardUnit.$inferInsert)))
   .returning({id:schema.rewardUnit.id,companyId:schema.rewardUnit.companyId,status:schema.rewardUnit.status});
  await tx.execute(sql`update public.reward_unit set preparation_required=false where tenant_id=${b.tenantId}::uuid and cycle_id=${cycle.id}::uuid`);
  units.push(...rows);
  const unitOf=new Map(rows.map(r=>[r.companyId,r.id]));
  const employments=await tx.execute<{id:string;personId:string;companyId:string}>(sql`select id,person_id as "personId",company_id as "companyId" from employment
   where tenant_id=${b.tenantId}::uuid and id=any(string_to_array(${fixture.activeEmploymentIds.join(',')},',')::uuid[])`);
  const entries=[...employments].filter(e=>unitOf.has(e.companyId)).map(e=>({tenantId:b.tenantId,unitId:unitOf.get(e.companyId)!,employmentId:e.id,
   source:{employmentId:e.id,personId:e.personId,compensationId:randomUUID(),employeeCode:'FX',name:'Fictional',grade:'12',gradeId:null,basicCents:500000,currency:'MYR',payMode:'monthly',
    hiredOn:'2022-01-01',confirmedOn:'2022-04-01',notice:false,lastPayChange:null,confirmationPayChange:false,performanceReviewId:null,performanceRating:null},
   facts:{...emptyFacts(),reviewed:true,talent:'SCORE' as const,performance:'ME' as const},recommendation:emptyRecommendation()}));
  for(let i=0;i<entries.length;i+=500)await tx.insert(schema.rewardEntry).values(entries.slice(i,i+500) as never);
  await tx.insert(schema.rewardCalendar).values(fixture.companyIds.map(companyId=>({tenantId:b.tenantId,cycleId:cycle.id,companyId,updatedBy:group.userId!,
   buDue:addHrDays(today,1),returnedDue:addHrDays(today,-2),bgDue:addHrDays(today,3),grDue:today,ctroDue:addHrDays(today,10),ecDue:addHrDays(today,-1),payrollDue:addHrDays(today,20)})));
  // Group Rewards for the whole group; the single-company persona is the PBP of one company.
  await tx.execute(sql`insert into reward_group_role_grant(tenant_id,user_id,role,active,revision) values(${b.tenantId}::uuid,${group.userId!}::uuid,'gr',true,1)`);
  await tx.insert(schema.rewardMember).values({tenantId:b.tenantId,unitId:unitOf.get(fixture.singleCompanyId)!,userId:fixture.personas.single.userId!,role:'pbp'});
  // Half the companies already exempt, so the page lists many rows.
  await tx.insert(schema.rewardBudgetExemption).values(fixture.companyIds.filter((_,i)=>i%2===0).map(companyId=>({tenantId:b.tenantId,cycleId:cycle.id,companyId,active:true,
   reason:'Fictional exemption agreed with the CTRO',revision:1,changedBy:group.userId!})));
 });
 await owner.db.execute(sql`analyze public.reward_unit, public.reward_entry, public.reward_member, public.reward_calendar, public.reward_cycle, public.business_unit, public.reward_budget_exemption`);
},300_000);
afterAll(async()=>{console.log('RD42_LIMITS_BUDGET_SUMMARY '+JSON.stringify(measured));await closeAll();});

const personaCtx=(persona:Persona):SessionContext=>({...fixture.personas[persona]});
async function measure<T>(key:Key,persona:Persona,work:()=>Promise<T>){
 state.session=personaCtx(persona);state.cookies={};
 const observed=await observeStatements(work);
 const row={key,persona,transactions:observed.transactions,statements:observed.statements.length,ms:Math.round(observed.ms)};
 console.log('RD42_LIMITS_BUDGET '+JSON.stringify(row));
 measured[`${key}|${persona}`]={transactions:row.transactions,statements:row.statements};
 expect(row.transactions,`${key} ${persona} transactions`).toBeGreaterThan(0);
 expect(row.transactions,`${key} ${persona} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
 expect(row.statements,`${key} ${persona} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
 return {...observed,row};
}
const page=(component:(props:never)=>unknown,props:Record<string,unknown>)=>()=>serverTreeSnapshot(createElement(component as never,props as never));
const search=(value:Record<string,string>={})=>({searchParams:Promise.resolve(value)});

describe('Reward Desk Budgets & limits, Exemptions, Rules and Approval Matrix at group scale',()=>{
 it('renders each page within its budget, the group no wider than one company',async()=>{
  state.session=personaCtx('group');await page(BudgetsLimitsPage,search())();
  const budgets=await measure('budgets','group',page(BudgetsLimitsPage,search({year:String(year)})));
  expect(JSON.stringify(budgets.result)).toContain('rewardDeskBudgets.description');
  const exemptions=await measure('exemptions','group',page(ExemptionsPage,search({cycle:cycleId})));
  expect(JSON.stringify(exemptions.result)).toContain('rewardDeskExemptions.heading{\\"count\\":36,\\"total\\":71}');
  const rulesGroup=await measure('rules','group',page(RewardRulesPage,search()));
  const rulesOne=await measure('rules','single',page(RewardRulesPage,search()));
  expect(JSON.stringify(rulesOne.result)).toContain('rewardDeskRules.rows.merit.title');
  expect(rulesGroup.row.statements).toBeLessThanOrEqual(rulesOne.row.statements+2);
  await measure('matrix','group',page(ApprovalMatrixPage,{}));
 },300_000);
 it('previews and saves Budgets & limits and an exemption within their budgets',async()=>{
  const input={year,expectedRevision:0,mode:'save' as const,changes:{'pool.standard.merit':600}};
  const preview=await measure('budgetsPreview','group',()=>previewBudgetsAction(input));
  expect(preview.result.error).toBe('');
  const saved=await measure('budgetsSave','group',()=>saveBudgetsAction(input,'Fictional pools agreed for the scale test',preview.result.review!.digest));
  expect(saved.result).toEqual({ok:true,revision:1});
  const companyId=fixture.companyIds[1];
  const exemption={cycleId,companyId,active:true,reason:'Fictional exemption for the scale test',expectedRevision:0};
  const exemptionPreview=await measure('exemptionPreview','group',()=>previewExemptionAction(exemption));
  expect(exemptionPreview.result.error).toBe('');
  const exemptionSaved=await measure('exemptionSave','group',()=>saveExemptionAction(exemption,exemption.reason,exemptionPreview.result.review!.digest));
  expect(exemptionSaved.result).toEqual({ok:true,revision:1});
 },300_000);
 it('never takes a write on page load',async()=>{
  state.session=personaCtx('group');state.cookies={};
  for(const work of [page(BudgetsLimitsPage,search()),page(ExemptionsPage,search()),page(RewardRulesPage,search()),page(ApprovalMatrixPage,{})]){
   const observed=await observeStatements(work);
   expect(observed.statements.filter(s=>/^\s*(insert|update|delete)\b/i.test(s.sql)||/pg_advisory_xact_lock\(/i.test(s.sql)).map(s=>s.sql.slice(0,120))).toEqual([]);
  }
 },300_000);
});
