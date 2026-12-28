/** ADR 0181 read budget for board ea12f4c1, Entitlement Type (docs/SCALE-AND-RELEASE-RULES.md rules 2 and 3):
 *  - checkNoBalanceAction (app/admin/leave-config/types/leave-type-check-actions.ts), what Basic Information asks when HR
 *    chooses No Balance: how many employees still have a balance, over every employee the administrator may read;
 *  - Basic Information and Application Rules of a No Balance leave type with saved conditions.
 *
 * On the fictional 71-company group fixture (test/helpers/ai-centre-scale-fixture.ts, 2,000 employments), as the browser calls
 * them (real modules; session and translations mocked at the Next.js edge only), for the group administrator, the
 * administrator granted all 71 companies one by one, and a company-scoped administrator. It proves: nothing exceeds BUDGETS;
 * 71 companies cost no more statements than one, so nothing is read per company or per employee; no exclusive access lock; the
 * number stays inside the companies the administrator manages; and a forged call from an employee is turned away before
 * anything is read. Every measurement is printed as one `NOBALANCEEA12F4C1_BUDGET {json}` line. All names are invented. */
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
import {checkNoBalanceAction} from '../app/admin/leave-config/types/leave-type-check-actions';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {serverTreeSnapshot} from './helpers/server-tree-snapshot';
import {observeStatements} from './helpers/statement-observer';

type Key='check'|'basicInformation'|'applicationRules';
/** Recorded budgets: the largest (transactions, statements) over every persona below. Budgets only go down; raising one
 * needs an ADR note (ADR 0181 or ADR-0057). */
const BUDGETS:Record<Key,{transactions:number;statements:number}>={
 check:{transactions:1,statements:4},
 // The saved conditions name their choices from the account's own lists: one read (1 / 2) more than Basic Information without
 // conditions, typeScreen of the a32e894e budgets (6 / 12).
 basicInformation:{transactions:7,statements:14},
 applicationRules:{transactions:6,statements:12},
};
type Persona='group'|'multi'|'single';
const PERSONAS:Persona[]=['group','multi','single'];
let b:Base,fixture:ScaleFixture,member:SessionContext,held:string,unpaid:string;
const measured:Record<string,{transactions:number;statements:number}>={};
const driverSetUp=(text:string)=>/^\s*select b\.oid, b\.typarray\s+from pg_catalog\.pg_type\b/i.test(text);

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:2000,events:200});
 member={...adminCtx(b),roles:['employee'],grants:[{role:'employee',companyId:null}]};
 const type=async(code:string,name:string,over:Partial<typeof schema.leaveType.$inferInsert>)=>(await owner.db.insert(schema.leaveType)
  .values({tenantId:b.tenantId,code,name,paid:false,counting:'working_days',...over}).returning({id:schema.leaveType.id}))[0]!.id;
 held=await type('FIC_STUDY','Fictional Study Leave',{});
 unpaid=await type('FIC_UNPAID','Fictional Unpaid Leave',{entitlementType:'none',eligibility:{gender:['female'],maritalStatus:['married']} as never});
 // Every employee has a balance of the first, so the count is the number of employees the administrator manages.
 await owner.db.insert(schema.leaveLedger).values(fixture.activeEmploymentIds.map(employmentId=>({tenantId:b.tenantId,employmentId,leaveTypeId:held,entryType:'accrual' as const,days:'2.00',effectiveOn:'2026-01-01'})));
 await owner.client.unsafe('analyze public.employment, public.person, public.company, public.leave_type, public.leave_request, public.leave_ledger');
},600_000);
afterAll(async()=>{console.log('NOBALANCEEA12F4C1_BUDGET_SUMMARY '+JSON.stringify(measured));await closeAll();});

const personaCtx=(persona:Persona):SessionContext=>({...fixture.personas[persona]});
async function measure<T>(key:Key,persona:Persona,work:()=>Promise<T>){
 state.session=personaCtx(persona);
 const observed=await observeStatements(work);
 const sent=observed.statements.filter(s=>!driverSetUp(s.sql));
 const row={key,persona,transactions:observed.transactions,statements:sent.length,ms:Math.round(observed.ms)};
 console.log('NOBALANCEEA12F4C1_BUDGET '+JSON.stringify(row));
 measured[`${key}|${persona}`]={transactions:row.transactions,statements:row.statements};
 expect(row.transactions,`${key} ${persona} transactions`).toBeGreaterThan(0);
 expect.soft(row.transactions,`${key} ${persona} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
 expect.soft(row.statements,`${key} ${persona} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
 expect(sent.filter(s=>/pg_advisory_xact_lock\(/.test(s.sql)),`${key}: no exclusive lock`).toEqual([]);
 return {...observed,row};
}
async function landing(run:()=>Promise<unknown>):Promise<string>{
 try{await run();}catch(e){const url=(e as {url?:string}).url;if(url)return url;throw e;}
 throw new Error('expected a redirect');
}

describe('ea12f4c1 at group scale (71 companies, 2,000 employments)',()=>{
 it('the question before No Balance counts every employee the administrator manages, in one transaction and the same statements for 71 companies as for one',async()=>{
  const employees:Record<Persona,number>={} as never,cost:Record<Persona,number>={} as never;
  for(const persona of PERSONAS){
   const seen=await measure('check',persona,()=>checkNoBalanceAction(held));
   if(!seen.result.ok)throw new Error(seen.result.error);
   employees[persona]=seen.result.employees;cost[persona]=seen.row.statements;
  }
  expect(employees.group).toBeGreaterThan(1000);
  expect(employees.multi).toBe(employees.group);
  expect(employees.single,'one company, and no other company\'s number').toBeGreaterThan(0);
  expect(employees.single).toBeLessThan(employees.group/10);
  expect(cost.group).toBeLessThanOrEqual(cost.single);
  expect((await owner.db.select({type:schema.leaveType.entitlementType}).from(schema.leaveType).where(eq(schema.leaveType.id,held)))[0]!.type,'asking saves nothing').toBe('balance');
 },300_000);

 it('Basic Information and Application Rules of a No Balance leave type: 71 companies cost no more than one',async()=>{
  const screens={
   basicInformation:()=>LeaveConfigTypesPage({searchParams:Promise.resolve({leaveType:unpaid})}).then(node=>serverTreeSnapshot(node)),
   applicationRules:()=>LeaveConfigTypesPage({searchParams:Promise.resolve({leaveType:unpaid,view:'application'})}).then(node=>serverTreeSnapshot(node)),
  } as const;
  for(const key of ['basicInformation','applicationRules'] as const){
   const cost:Record<Persona,number>={} as never;
   for(const persona of PERSONAS){
    const seen=await measure(key,persona,screens[key]);
    cost[persona]=seen.row.statements;
    expect(JSON.stringify(seen.result),`${key}: this leave type's screen`).toContain('Fictional Unpaid Leave');
   }
   expect(cost.group,`${key}: 71 companies cost no more than one`).toBeLessThanOrEqual(cost.single);
  }
 },600_000);

 it('a forged call from an employee is turned away before anything is read, and an unknown leave type is answered plainly',async()=>{
  state.session={...member};
  const seen=await observeStatements(()=>landing(()=>checkNoBalanceAction(held)));
  expect(seen.result).toBe('/');
  expect(seen.statements.filter(s=>/leave_type|leave_ledger/i.test(s.sql))).toEqual([]);
  state.session=personaCtx('group');
  expect(await checkNoBalanceAction('not-an-id')).toEqual({ok:false,error:'admin.leaveTypeList.reason.gone'});
  expect(await checkNoBalanceAction(b.annualLeaveTypeId)).toMatchObject({ok:false,error:expect.stringContaining('refused.statutory')});
 },300_000);
});
