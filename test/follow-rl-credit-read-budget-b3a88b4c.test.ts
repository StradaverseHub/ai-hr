/** ADR 0181 read budgets for board b3a88b4c, "Follow RL Credit" (docs/SCALE-AND-RELEASE-RULES.md rules 2 and 3):
 *  - checkFollowReplacementCreditAction (app/admin/leave-config/types/leave-type-check-actions.ts), what the confirmation
 *    asks before the box is ticked, over every employee the administrator may read;
 *  - Replacement Leave's Leave Policy tab and its Employee Assignment tab, with the box ticked;
 *  - who may see Replacement Leave, for one employee and for a hundred.
 *
 * On the fictional 71-company group fixture (test/helpers/ai-centre-scale-fixture.ts, 2,000 employments), as the browser calls
 * them (real modules; session and translations mocked at the Next.js edge only), for the group administrator, the
 * administrator granted all 71 companies one by one, and a company-scoped administrator. It proves: nothing exceeds BUDGETS;
 * 71 companies cost no more statements than one, so nothing is read per company or per employee; no exclusive access lock; the
 * numbers stay inside the companies the administrator manages; and a forged call from an employee is turned away before
 * anything is read. Every measurement is printed as one `FOLLOWRLB3A88B4C_BUDGET {json}` line. All names are invented. */
import {eq} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown}));
vi.mock('next/headers',()=>({
 headers:async()=>new Headers({'x-pathname':'/admin/leave-config/types'}),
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
 redirect:vi.fn((url:string)=>{throw Object.assign(new Error(`NEXT_REDIRECT ${url}`),{digest:`NEXT_REDIRECT;replace;${url}`,url});})}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));

import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import LeaveConfigTypesPage from '../app/admin/leave-config/types/page';
import EntitlementTablesPage from '../app/admin/leave-config/entitlement-tables/page';
import {LEAVE_POLICY_VIEW} from '../app/admin/leave-config/types/leave-configuration-view';
import {checkFollowReplacementCreditAction} from '../app/admin/leave-config/types/leave-type-check-actions';
import {eligibleLeaveTypeIdsFor} from '../core/read';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {serverTreeSnapshot} from './helpers/server-tree-snapshot';
import {observeStatements} from './helpers/statement-observer';

type Key='check'|'policyScreen'|'tablesScreen'|'audience';
/** Recorded budgets: the largest (transactions, statements) over every persona below. Budgets only go down; raising one
 * needs an ADR note (ADR 0181 or ADR-0057). */
const BUDGETS:Record<Key,{transactions:number;statements:number}>={
 check:{transactions:1,statements:7},
 // ef42c78b: the leave type's Replacement Credit settings are read once for the header, the page and the links at its foot
 // (25 / 57 from 26 / 63), and Employee Assignment's list is on the Entitlement Table step (20 / 49; the tab had 21 / 52).
 // e0a606e2: the leave type page no longer reads the AI name mark (one transaction of two statements): 24 / 55.
 // ea12f4c1: nor the organisation choices of the removed "Who is eligible" (measured after it, with what earlier items saved:
 // 7 / 18), nor the companies, which only Application Rules reads (one transaction of two statements); measured in CI run 52363613178.
 // d5444f97: Leave Policy shows the pay items and reads what the removed Payroll Impact step read for them, one tenant transaction of two
 // statements (docs/adr/2026-12-18-leave-configuration-tabs.md); measured in CI run 52826334409.
 policyScreen:{transactions:7,statements:18},
 tablesScreen:{transactions:20,statements:49},
 audience:{transactions:1,statements:5},
};
type Persona='group'|'multi'|'single';
const PERSONAS:Persona[]=['group','multi','single'];
let b:Base,fixture:ScaleFixture,member:SessionContext,rl:string;
const measured:Record<string,{transactions:number;statements:number}>={};
const driverSetUp=(text:string)=>/^\s*select b\.oid, b\.typarray\s+from pg_catalog\.pg_type\b/i.test(text);

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 await setModule(b.tenantId,'toil','active');
 fixture=await buildScaleFixture(b,{employments:2000,events:200});
 member={...adminCtx(b),roles:['employee'],grants:[{role:'employee',companyId:null}]};
 [{id:rl}]=await owner.db.insert(schema.leaveType).values({tenantId:b.tenantId,code:'REPLACEMENT',name:'Replacement Leave',paid:true,role:'replacement',counting:'working_days'}).returning({id:schema.leaveType.id});
 // Every company uses Replacement Credit and selects everyone (the older settings with no choice of their own).
 await owner.db.insert(schema.toilPolicy).values(fixture.companyIds.map(companyId=>({tenantId:b.tenantId,companyId,enabled:true,employeeRequestEnabled:true})) as never);
 await owner.client.unsafe('analyze public.employment, public.person, public.company, public.leave_type, public.leave_request, public.leave_ledger, public.toil_policy');
},600_000);
afterAll(async()=>{console.log('FOLLOWRLB3A88B4C_BUDGET_SUMMARY '+JSON.stringify(measured));await closeAll();});

const personaCtx=(persona:Persona):SessionContext=>({...fixture.personas[persona]});
async function measure<T>(key:Key,persona:Persona,work:()=>Promise<T>,label=''){
 state.session=personaCtx(persona);
 const observed=await observeStatements(work);
 const sent=observed.statements.filter(s=>!driverSetUp(s.sql));
 const row={key,label,persona,transactions:observed.transactions,statements:sent.length,ms:Math.round(observed.ms)};
 console.log('FOLLOWRLB3A88B4C_BUDGET '+JSON.stringify(row));
 measured[`${key}|${label}|${persona}`]={transactions:row.transactions,statements:row.statements};
 expect(row.transactions,`${key} ${persona} transactions`).toBeGreaterThan(0);
 expect.soft(row.transactions,`${key} ${persona} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
 expect.soft(row.statements,`${key} ${persona} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
 expect(sent.filter(s=>/pg_advisory_xact_lock\(/.test(s.sql)),`${key}: no exclusive lock`).toEqual([]);
 return {...observed,row};
}
const follow=(on:boolean)=>owner.db.update(schema.leaveType).set({followReplacementCredit:on}).where(eq(schema.leaveType.id,rl));
async function landing(run:()=>Promise<unknown>):Promise<string>{
 try{await run();}catch(e){const url=(e as {url?:string}).url;if(url)return url;throw e;}
 throw new Error('expected a redirect');
}

describe('b3a88b4c at group scale (71 companies, 2,000 employments)',()=>{
 it('the confirmation counts every employee the administrator manages, in one transaction and the same statements for 71 companies as for one',async()=>{
  const eligible:Record<Persona,number>={} as never,companies:Record<Persona,number>={} as never,cost:Record<Persona,number>={} as never;
  for(const persona of PERSONAS){
   const seen=await measure('check',persona,()=>checkFollowReplacementCreditAction(rl));
   if(!seen.result.ok)throw new Error(seen.result.error);
   ({eligible:eligible[persona],eligibleCompanies:companies[persona]}=seen.result.counts);
   cost[persona]=seen.row.statements;
   expect(seen.result.counts).toMatchObject({keeping:0,otherDays:0,leaving:0});
  }
  expect(companies.group).toBeGreaterThan(50);
  expect(companies.single,'one company, and no other company\'s number').toBe(1);
  expect(eligible.multi).toBe(eligible.group);
  expect(eligible.single).toBeGreaterThan(0);
  expect(eligible.single).toBeLessThan(eligible.group/10);
  expect(cost.group).toBeLessThanOrEqual(cost.single);
  expect((await owner.db.select({on:schema.leaveType.followReplacementCredit}).from(schema.leaveType).where(eq(schema.leaveType.id,rl)))[0].on,'asking saves nothing').toBe(false);
 },300_000);

 it('Replacement Leave\'s Leave Policy and Entitlement Table steps, ticked: 71 companies cost no more than one',async()=>{
  await follow(true);
  const screens={
   policyScreen:()=>LeaveConfigTypesPage({searchParams:Promise.resolve({leaveType:rl,[LEAVE_POLICY_VIEW]:true})}).then(node=>serverTreeSnapshot(node)),
   tablesScreen:()=>EntitlementTablesPage({searchParams:Promise.resolve({leaveType:rl})}).then(node=>serverTreeSnapshot(node)),
  } as const;
  for(const key of ['policyScreen','tablesScreen'] as const){
   const cost:Record<Persona,number>={} as never;
   for(const persona of PERSONAS){
    const seen=await measure(key,persona,screens[key]);
    cost[persona]=seen.row.statements;
    expect(JSON.stringify(seen.result),`${key}: the screen of this board item`).toContain(key==='policyScreen'?'"configurationHref"':'"ReplacementCreditAssignment"');
   }
   expect(cost.group,`${key}: 71 companies cost no more than one`).toBeLessThanOrEqual(cost.single);
  }
 },600_000);

 it('who may see it: a hundred employees cost what one does',async()=>{
  await follow(true);
  const ids=fixture.activeEmploymentIds.slice(0,100);
  const one=await measure('audience','group',()=>eligibleLeaveTypeIdsFor(personaCtx('group'),ids.slice(0,1)),'one');
  const many=await measure('audience','group',()=>eligibleLeaveTypeIdsFor(personaCtx('group'),ids),'a hundred');
  expect(Object.values(many.result).filter(types=>types.includes(rl)).length).toBe(100);
  expect(many.row.statements).toBe(one.row.statements);
 },300_000);

 it('a forged call from an employee is turned away before anything is read, and an unknown leave type is answered plainly',async()=>{
  state.session={...member};
  const seen=await observeStatements(()=>landing(()=>checkFollowReplacementCreditAction(rl)));
  expect(seen.result).toBe('/');
  expect(seen.statements.filter(s=>/leave_type|toil_policy|toil_accrual/i.test(s.sql))).toEqual([]);
  state.session=personaCtx('group');
  expect(await checkFollowReplacementCreditAction('not-an-id')).toEqual({ok:false,error:'admin.leaveTypeList.reason.gone'});
  expect(await checkFollowReplacementCreditAction(b.annualLeaveTypeId)).toMatchObject({ok:false,error:expect.stringContaining('not_replacement_leave')});
 },300_000);
});
