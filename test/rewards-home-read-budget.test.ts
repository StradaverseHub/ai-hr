/** ADR 0181 read budget for board 2a0572ae (Reward Desk v42 Home; docs/architecture/FUTURE-BUILD-CONTRACT.md "Database
 * read cost", rules 6 and 7; docs/SCALE-AND-RELEASE-RULES.md rule 2): app/rewards/page.tsx.
 *
 * On the fictional 71-company / 1,000-employment group fixture (test/helpers/ai-centre-scale-fixture.ts), one annual
 * review per company (six business units, every stage of the route, a reward calendar per company and one entry per
 * active employment) is written as the owner. The Home is rendered as one server render (real modules; session,
 * cookies and translations mocked at the Next.js edge only) and the read itself is called directly, and their
 * statements and transactions are counted with observeStatements. It proves:
 *  - the read is set-based: rewardHome costs the same statements for 71 companies as for one, and never runs a
 *    statement per review (no review projection, role or capability read per unit);
 *  - budget: no measurement exceeds BUDGETS (transactions, statements). Budgets only go down; raising one needs an
 *    ADR note (docs/adr/2026-11-30-reward-desk-home.md);
 *  - no wider: a company-by-company seat holder over all 71 companies costs no more than over one company;
 *  - nonempty: the measured renders carry every review in scope, in business-unit order.
 * Every measurement is printed as one `RD42_HOME_BUDGET {json}` line. All names are invented. */
import {createElement} from 'react';
import {sql} from 'drizzle-orm';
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
import RewardsPage from '../app/rewards/page';
import {rewardHome} from '../packs/rewards/home';
import {saveRewardDashboardPreference} from '../packs/rewards/service';
import {defaultPolicy} from '../packs/rewards/model';
import {todayInKualaLumpur} from '../lib/hr-date';
import {addHrDays} from '../lib/today/audience';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {observeStatements} from './helpers/statement-observer';
import {serverTreeSnapshot} from './helpers/server-tree-snapshot';

type Key='page'|'read';
/** Recorded budgets: the largest (transactions, statements) over every persona and scope below. Budgets only go down;
 * raising one needs an ADR note. */
const BUDGETS:Record<Key,{transactions:number;statements:number}>={
 page:{transactions:12,statements:40},
 read:{transactions:1,statements:6},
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
   source:{employmentId:e.id,personId:e.personId,grade:'12',basicCents:500000},facts:{reviewed:true,confidentiality:i%9===0?'bg':'standard'},recommendation:{}}));
  for(let i=0;i<entries.length;i+=500)await tx.insert(schema.rewardEntry).values(entries.slice(i,i+500) as never);
  await tx.insert(schema.rewardCalendar).values(fixture.companyIds.map(companyId=>({tenantId:b.tenantId,cycleId:cycle.id,companyId,updatedBy:group.userId!,
   buDue:addHrDays(today,1),returnedDue:addHrDays(today,-2),bgDue:addHrDays(today,3),grDue:today,ctroDue:addHrDays(today,10),ecDue:addHrDays(today,-1),payrollDue:addHrDays(today,20)})));
  // Seats: Group Rewards for the whole group; the multi-company persona is BU CEO company by company; the single-company
  // persona is the PBP of one company.
  await tx.execute(sql`insert into reward_group_role_grant(tenant_id,user_id,role,active,revision) values(${b.tenantId}::uuid,${group.userId!}::uuid,'gr',true,1)`);
  await tx.insert(schema.rewardMember).values(rows.map(r=>({tenantId:b.tenantId,unitId:r.id,userId:fixture.personas.multi.userId!,role:'bg' as const})));
  await tx.insert(schema.rewardMember).values({tenantId:b.tenantId,unitId:unitOf.get(fixture.singleCompanyId)!,userId:fixture.personas.single.userId!,role:'pbp'});
 });
 await owner.db.execute(sql`analyze public.reward_unit, public.reward_entry, public.reward_member, public.reward_calendar, public.reward_cycle, public.business_unit`);
},300_000);
afterAll(async()=>{console.log('RD42_HOME_BUDGET_SUMMARY '+JSON.stringify(measured));await closeAll();});

const personaCtx=(persona:Persona):SessionContext=>({...fixture.personas[persona]});
async function measure<T>(key:Key,label:string,persona:Persona,scope:'all'|'one',work:()=>Promise<T>){
 state.session=personaCtx(persona);
 state.cookies=scope==='one'?{company_scope:fixture.singleCompanyId}:{};
 const observed=await observeStatements(work);
 const row={key,label,persona,scope,transactions:observed.transactions,statements:observed.statements.length,ms:Math.round(observed.ms)};
 console.log('RD42_HOME_BUDGET '+JSON.stringify(row));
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
const render=(sp:Record<string,string>={})=>serverTreeSnapshot(createElement(RewardsPage,{searchParams:Promise.resolve(sp)}));

describe('2a0572ae: Reward Desk Home at group scale',()=>{
 it('reads every review in one set-based pass whatever the number of companies',async()=>{
  const all=[...fixture.companyIds],one=[fixture.singleCompanyId];
  state.session=personaCtx('group');await rewardHome(personaCtx('group'),all);
  const wide=await measure('read','all','group','all',()=>rewardHome(personaCtx('group'),all));
  const narrow=await measure('read','one','group','all',()=>rewardHome(personaCtx('group'),one));
  expect(wide.row.statements).toBe(narrow.row.statements);
  // Group Rewards sees every review, in business-unit order, waiting where the review is at its step.
  expect(wide.result.rows).toHaveLength(fixture.companyIds.length);
  expect(wide.result.wholeGroup).toBe(true);
  const labels=wide.result.rows.map(r=>r.businessUnit);expect(labels).toEqual([...labels].sort((x,y)=>x.localeCompare(y)));
  expect(wide.result.waiting).toBe(units.filter(u=>u.status==='gr').length);
  expect(wide.result.approved).toBe(units.filter(u=>u.status==='approved'||u.status==='posted').length);
  // Every active employment of a company with a review is counted for Group Rewards (no own record in these companies).
  const [count]=await owner.db.execute<{n:number}>(sql`select count(*)::int as n from reward_entry where tenant_id=${b.tenantId}::uuid`);
  expect(wide.result.rows.reduce((n,r)=>n+(r.headcount??0),0)).toBe(Number(count.n));
  expect(Number(count.n)).toBeGreaterThan(0);
  const multi=await measure('read','all','multi','all',()=>rewardHome(personaCtx('multi'),all));
  expect(multi.row.statements).toBe(wide.row.statements);
  expect(multi.result.rows).toHaveLength(fixture.companyIds.length);
  expect(multi.result.waiting).toBe(units.filter(u=>u.status==='bg').length);
 },300_000);

 it('renders the Home within its budget for every persona, no wider for 71 companies than for one',async()=>{
  state.session=personaCtx('group');state.cookies={};await render();
  const group=await measure('page','year-end','group','all',()=>render());
  const text=JSON.stringify(group.result);
  // Board 7662ab33 / ADR 2026-11-30-reward-desk-cycle-readiness decision 6: Reward Desk shows the Business Unit's code.
  expect(text).toContain('SCALE-BU-0');expect(text).toContain('Fictional Operating 64 Sdn Bhd');
  await measure('page','business-unit','group','all',()=>render({bu:'00000000-0000-4000-8000-000000000000'}));
  const multiAll=await measure('page','year-end','multi','all',()=>render()),multiOne=await measure('page','year-end','multi','one',()=>render());
  noWider(multiAll,multiOne);
  await measure('page','year-end','single','all',()=>render());
  // The Off-cycle side (no off-cycle year is open in this fixture) and the old review-list links.
  for(const persona of ['group','multi'] as const)await saveRewardDashboardPreference(personaCtx(persona),[...fixture.companyIds],{version:2,kind:'offcycle',period:'monthly',businessUnit:'',companies:[]});
  await measure('page','off-cycle','group','all',()=>render());
  await measure('page','off-cycle','multi','all',()=>render());
  const redirected=await measure('page','redirect','group','all',()=>render({stage:'bg'}).catch((error:unknown)=>String((error as {digest?:string}).digest)));
  // Board ab2ec873: All reviews is gone; the old list filters open Approvals › List.
  expect(redirected.result).toBe('NEXT_REDIRECT;replace;/rewards/approvals?view=list&stage=bg');
 },300_000);

 it('never takes a write on page load',async()=>{
  state.session=personaCtx('group');state.cookies={};
  const observed=await observeStatements(()=>render());
  expect(observed.statements.filter(s=>/^\s*(insert|update|delete)\b/i.test(s.sql)||/pg_advisory_xact_lock\(/i.test(s.sql)).map(s=>s.sql.slice(0,120))).toEqual([]);
 },300_000);
});
