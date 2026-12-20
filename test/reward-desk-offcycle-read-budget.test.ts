/** ADR 0181 read budgets for board 606b13aa (Reward Desk v42 Off-Cycle, stage 3 of efe64e48; docs/architecture/
 * FUTURE-BUILD-CONTRACT.md "Database read cost", rule 6):
 *  - app/rewards/offcycle/page.tsx: the Off-Cycle page, read set-based by packs/rewards/offcycle-desk.ts (a fixed number of
 *    statements; the off-cycle engine runs in memory), so 71 companies cost no more than one;
 *  - app/rewards/offcycle/actions.ts#previewOffcycleAction and #listOffcycleCandidatesAction: the raise sheet's live figures and
 *    its person list, one statement each whatever the company size.
 * The fixture is the Home read budget's (71 companies, 1,000 employments) with the year-end cycle closed: every company's
 * annual review posted with a frozen remainder, the off-cycle year open, and per company one ad hoc request at a stage of
 * the route and one mid-year set with recommendations. Seats: Group Rewards for the whole group; the company-by-company
 * persona holds the Company CEO and BU CEO seats on every review (app.reward_roles answers BU CEO); the single-company persona is the PBP of one company.
 * Each page is rendered as one server render (real modules; session, cookies and translations mocked at the Next.js edge
 * only) and counted with observeStatements. Every measurement is printed as one `RD42_OFFCYCLE_BUDGET {json}` line.
 * All names are invented. */
import {createElement} from 'react';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown,cookies:{} as Record<string,string>}));
vi.mock('next/headers',()=>({
 headers:async()=>new Headers({'x-pathname':'/rewards/offcycle'}),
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
import RewardOffcyclePage from '../app/rewards/offcycle/page';
import {listOffcycleCandidatesAction,previewOffcycleAction} from '../app/rewards/offcycle/actions';
import {rewardOffcycleDesk} from '../packs/rewards/offcycle-desk';
import {randomUUID} from 'node:crypto';
import {defaultPolicy,emptyFacts,emptyRecommendation} from '../packs/rewards/model';
import {todayInKualaLumpur} from '../lib/hr-date';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {observeStatements} from './helpers/statement-observer';
import {serverTreeSnapshot} from './helpers/server-tree-snapshot';

type Key='page'|'preview'|'candidates';
/** Recorded budgets: the largest (transactions, statements) over every persona and scope below. Budgets only go down;
 * raising one needs an ADR note. First recorded from the CI runner (see the ADR). */
const BUDGETS:Record<Key,{transactions:number;statements:number}>={
 // Measured on the CI runner (alpha-focused-checks run 46385903228): every persona 3 transactions and 8 statements, the
 // same for 71 companies as for one. Lowered from 4 and 11 by board c0085e6b: Group Rewards' off-cycle settings read
 // left this page for Configuration › Eligibility & dates (read there in that page's one statement).
 page:{transactions:3,statements:8},
 // The raise sheet: 1 transaction; 3 statements for the figures, 2 for the person list.
 preview:{transactions:1,statements:3},
 candidates:{transactions:1,statements:2},
};
type Persona='group'|'multi'|'single';
const ADHOC=['draft','bg','gr','ctro','approved'] as const;
let b:Base,fixture:ScaleFixture;
const measured:Record<string,{transactions:number;statements:number}>={};
const today=todayInKualaLumpur(),year=Number(today.slice(0,4));
let previewEmployment='',raiseCompany='';
const directReports:{employmentId:string;companyId:string}[]=[];

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 await setModule(b.tenantId,'rewards','active');
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 const group=fixture.personas.group;
 // Fixture rows are written as the owner with triggers off, as test/reward-desk-interim-pages-read-budget.test.ts does.
 await owner.db.transaction(async tx=>{
  await tx.execute(sql`set local session_replication_role=replica`);
  const [cycle]=await tx.insert(schema.rewardCycle).values({tenantId:b.tenantId,name:`Fictional Scale Cycle ${year}`,year,createdBy:group.userId!}).returning({id:schema.rewardCycle.id});
  const bus=await tx.insert(schema.businessUnit).values(Array.from({length:6},(_,i)=>({tenantId:b.tenantId,companyId:b.companyId,code:`SCALE-OC-${i}`,
   name:`Fictional Scale BU ${String.fromCharCode(65+i)}`,label:`Fictional Scale BU ${String.fromCharCode(65+i)}`,isGlobal:true}))).returning({id:schema.businessUnit.id});
  const policy={...defaultPolicy(year),year,effectiveFrom:`${year}-01-01`};
  const annual=await tx.insert(schema.rewardUnit).values(fixture.companyIds.map((companyId,i)=>({tenantId:b.tenantId,cycleId:cycle.id,companyId,businessUnitId:bus[i%6].id,
   policy,status:'posted',snapshotDate:today,createdBy:group.userId!,kind:'annual' as const,fundingCents:{standard:1_000_000,h:0}} as typeof schema.rewardUnit.$inferInsert)))
   .returning({id:schema.rewardUnit.id,companyId:schema.rewardUnit.companyId,businessUnitId:schema.rewardUnit.businessUnitId});
  await tx.execute(sql`update public.reward_unit set preparation_required=false where tenant_id=${b.tenantId}::uuid and cycle_id=${cycle.id}::uuid`);
  await tx.execute(sql`insert into reward_offcycle_year(tenant_id,cycle_id,opened_by,updated_by,midyear_from,midyear_to) values(${b.tenantId}::uuid,${cycle.id}::uuid,${group.userId!}::uuid,${group.userId!}::uuid,${`${year+1}-06-01`}::date,${`${year+1}-06-30`}::date)`);
  const annualOf=new Map(annual.map(r=>[r.companyId,r]));
  const employments=[...await tx.execute<{id:string;personId:string;companyId:string}>(sql`select id,person_id as "personId",company_id as "companyId" from employment
   where tenant_id=${b.tenantId}::uuid and id=any(string_to_array(${fixture.activeEmploymentIds.join(',')},',')::uuid[]) order by id`)].filter(e=>annualOf.has(e.companyId));
  const source=(e:{id:string;personId:string})=>({employmentId:e.id,personId:e.personId,compensationId:randomUUID(),employeeCode:'FX',name:'Fictional',grade:'12',gradeId:null,basicCents:500000,currency:'MYR',payMode:'monthly',
   hiredOn:'2022-01-01',confirmedOn:'2022-04-01',notice:false,lastPayChange:null,confirmationPayChange:false,performanceReviewId:null,performanceRating:null});
  const facts={...emptyFacts(),reviewed:true,talent:'SCORE' as const,performance:'ME' as const};
  // Every fifth person is a BU CEO direct report (bg-confidential): the only people a viewer who is just BU CEO raises for.
  const annualEntries=employments.map((e,i)=>{if(i%5===0)directReports.push({employmentId:e.id,companyId:e.companyId});
   return {tenantId:b.tenantId,unitId:annualOf.get(e.companyId)!.id,employmentId:e.id,source:source(e),facts:i%5===0?{...facts,confidentiality:'bg' as const}:facts,recommendation:emptyRecommendation()};});
  for(let i=0;i<annualEntries.length;i+=500)await tx.insert(schema.rewardEntry).values(annualEntries.slice(i,i+500) as never);
  previewEmployment=employments.find(e=>e.companyId===fixture.singleCompanyId)?.id??employments[0].id;
  // Per company: one ad hoc request at a stage of the route and one mid-year set with up to three recommendations.
  const byCompany=new Map<string,typeof employments>();for(const e of employments)byCompany.set(e.companyId,[...(byCompany.get(e.companyId)??[]),e]);
  const offcycle:{unitId:string;companyId:string;people:typeof employments;kind:'adhoc'|'midyear'}[]=[];
  let n=0;
  for(const [companyId,people] of byCompany){
   const parent=annualOf.get(companyId)!;
   const make=async(kind:'adhoc'|'midyear',status:string,list:typeof employments)=>{
    const [unit]=await tx.insert(schema.rewardUnit).values({tenantId:b.tenantId,cycleId:cycle.id,companyId,businessUnitId:parent.businessUnitId,kind,parentUnitId:parent.id,
     policy:{...policy,effectiveFrom:`${year+1}-03-01`},status,snapshotDate:today,createdBy:group.userId!,offcycle:{exceptionReason:'',bgOrigin:false},
     reservedCents:{standard:status==='draft'?0:5000*list.length,h:0}} as typeof schema.rewardUnit.$inferInsert).returning({id:schema.rewardUnit.id});
    await tx.insert(schema.rewardEntry).values(list.map(e=>({tenantId:b.tenantId,unitId:unit.id,employmentId:e.id,source:source(e),facts,
     recommendation:{...emptyRecommendation(),meritBp:100,reason:'Fictional retention case',reasonCategory:'retention' as const,effectiveFrom:`${year+1}-03-01`}})) as never);
    offcycle.push({unitId:unit.id,companyId,people:list,kind});
   };
   // The stages rotate in employment-id order, which is random; the single-company persona (a view-only PBP, who is never
   // shown drafts) must find its own company's request, so that company's request is always at the BU CEO step.
   await make('adhoc',companyId===fixture.singleCompanyId?'bg':ADHOC[n++%ADHOC.length],people.slice(0,1));
   if(people.length>1)await make('midyear','draft',people.slice(1,4));
  }
  await tx.execute(sql`insert into reward_group_role_grant(tenant_id,user_id,role,active,revision) values(${b.tenantId}::uuid,${group.userId!}::uuid,'gr',true,1)`);
  const seat=(unitId:string,userId:string,role:'bu'|'bg'|'pbp')=>({tenantId:b.tenantId,unitId,userId,role});
  const allUnits=[...annual.map(u=>({unitId:u.id,companyId:u.companyId})),...offcycle];
  await tx.insert(schema.rewardMember).values(allUnits.flatMap(u=>[seat(u.unitId,fixture.personas.multi.userId!,'bu'),seat(u.unitId,fixture.personas.multi.userId!,'bg')]));
  await tx.insert(schema.rewardMember).values(allUnits.filter(u=>u.companyId===fixture.singleCompanyId).map(u=>seat(u.unitId,fixture.personas.single.userId!,'pbp')));
 });
 await owner.db.execute(sql`analyze public.reward_unit, public.reward_entry, public.reward_member, public.reward_cycle, public.reward_offcycle_year, public.business_unit`);
},300_000);
afterAll(async()=>{console.log('RD42_OFFCYCLE_BUDGET_SUMMARY '+JSON.stringify(measured));await closeAll();});

const personaCtx=(persona:Persona):SessionContext=>({...fixture.personas[persona]});
async function measure<T>(key:Key,persona:Persona,scope:'all'|'one',work:()=>Promise<T>){
 state.session=personaCtx(persona);
 state.cookies=scope==='one'?{company_scope:fixture.singleCompanyId}:{};
 const observed=await observeStatements(work);
 const row={key,persona,scope,transactions:observed.transactions,statements:observed.statements.length,ms:Math.round(observed.ms)};
 console.log('RD42_OFFCYCLE_BUDGET '+JSON.stringify(row));
 measured[`${key}|${persona}|${scope}`]={transactions:row.transactions,statements:row.statements};
 expect(row.transactions,`${key} ${persona} ${scope} transactions`).toBeGreaterThan(0);
 expect(row.transactions,`${key} ${persona} ${scope} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
 expect(row.statements,`${key} ${persona} ${scope} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
 return {...observed,row};
}
const page=()=>serverTreeSnapshot(createElement(RewardOffcyclePage as never,{searchParams:Promise.resolve({})} as never));

describe('606b13aa: Reward Desk Off-Cycle at group scale',()=>{
 it('reads every company in scope with ordered, non-empty results',async()=>{
  const desk=await rewardOffcycleDesk(personaCtx('multi'),fixture.companyIds);
  expect(desk.cycle).not.toBeNull();
  // app.reward_offcycle_balances lists the companies the viewer may read; every one of them carries its ad hoc request.
  expect(desk.balances.length).toBeGreaterThan(1);
  expect(desk.balances.map(x=>x.company)).toEqual(desk.balances.map(x=>x.company).toSorted((l,r)=>l.localeCompare(r)));
  const adhoc=desk.requests.filter(r=>r.kind==='adhoc');
  const balanceCompanies=new Set(desk.balances.map(x=>x.companyId));
  expect(adhoc.length).toBeGreaterThan(1);
  expect(adhoc.every(r=>balanceCompanies.has(r.companyId))).toBe(true);
  expect(new Set(adhoc.map(r=>r.companyId)).size).toBe(adhoc.length);
  raiseCompany=adhoc[0].companyId;
  expect(desk.requests.every(r=>r.amountCents>0)).toBe(true);
  // The BU CEO is waiting on every ad hoc request at the BU CEO step.
  expect(desk.requests.filter(r=>r.waiting).every(r=>r.status==='bg')).toBe(true);
  const single=await rewardOffcycleDesk(personaCtx('single'),fixture.companyIds);
  expect(new Set(single.requests.map(r=>r.companyId))).toEqual(new Set([fixture.singleCompanyId]));
  // The PBP is view only: nothing waits on them, and drafts are not listed to them.
  expect(single.requests.some(r=>r.waiting||r.status==='draft')).toBe(false);
 },300_000);
 it('renders Off-Cycle within its budget, no wider for 71 companies than for one',async()=>{
  state.session=personaCtx('group');state.cookies={};await page();
  await measure('page','group','all',page);
  const all=await measure('page','multi','all',page);
  const one=await measure('page','multi','one',page);
  expect(all.row.statements).toBeLessThanOrEqual(one.row.statements);
  expect(all.row.transactions).toBeLessThanOrEqual(one.row.transactions);
  await measure('page','single','all',page);
  expect(JSON.stringify(all.result).length).toBeGreaterThan(0);
 },300_000);
 it('works out the raise sheet’s figures and its person list in one statement each',async()=>{
  const desk=await rewardOffcycleDesk(personaCtx('multi'),fixture.companyIds);
  // The company-by-company persona is the BU CEO (the reviews' Company CEO seat is not combined with it), so the raise
  // sheet offers BU CEO direct reports only.
  const readable=new Set(desk.balances.map(x=>x.companyId));
  const report=directReports.find(r=>readable.has(r.companyId))!;
  const company=report?.companyId??raiseCompany,person=report?.employmentId??previewEmployment;
  const preview=await measure('preview','multi','all',()=>previewOffcycleAction({companyId:company,employmentId:person,kind:'adhoc',exceptionReason:'',unitId:null,
   request:{type:'increment',reasonCategory:'retention',increaseBp:100,promotionGrade:null,effectiveFrom:`${year}-03-01`,justification:'Fictional retention case',roleChange:null}}));
  expect(preview.result.ok).toBe(true);
  const candidates=await measure('candidates','multi','all',()=>listOffcycleCandidatesAction(company,'adhoc'));
  expect(candidates.result.length).toBeGreaterThan(0);
  expect(candidates.result.map(c=>c.employmentId)).toContain(person);
 },300_000);
 it('never takes a write on page load',async()=>{
  state.session=personaCtx('multi');state.cookies={};
  const observed=await observeStatements(page);
  expect(observed.statements.filter(s=>/^\s*(insert|update|delete)\b/i.test(s.sql)||/pg_advisory_xact_lock\(/i.test(s.sql)).map(s=>s.sql.slice(0,120))).toEqual([]);
 },300_000);
});
