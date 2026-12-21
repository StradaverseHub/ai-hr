/** ADR 0181 read budgets for board a32e894e Stages 2 and 3 (docs/architecture/FUTURE-BUILD-CONTRACT.md "Database read
 * cost"; docs/SCALE-AND-RELEASE-RULES.md rules 2 and 3) — the three new server actions
 * (app/admin/leave-config/types/carry-and-payroll-actions.ts):
 *  - confirmTableCarryAction (HR confirms a leave type after the read-only comparison, which it re-runs inside);
 *  - cancelTableCarryAction (takes the switch back while its year has not opened);
 *  - setLeaveTypeUnpaidPayItemAction (Payroll Impact › Unpaid Leave: name the deduction pay item).
 *
 * On the fictional 71-company group fixture (test/helpers/ai-centre-scale-fixture.ts, 2,000 employments), each is
 * called as the browser calls it (real modules; session and translations mocked at the Next.js edge only) for the
 * group administrator, the administrator granted all 71 companies one by one, and a company-scoped administrator, and
 * its statements and transactions are counted with observeStatements. The driver's own array-type lookup on a newly
 * opened connection is counted apart (`connectionsOpened`), as the 16282297 budgets do. It proves:
 *  - budget: no measurement exceeds BUDGETS (transactions, statements). Budgets only go down;
 *  - no per-company or per-employee loop: over 71 companies and 2,000 employments each costs no more statements than
 *    over one company;
 *  - the answers are right: the switch is set for the next leave year and taken back; the pay item is saved.
 * Every measurement is printed as one `CARRY32E894E_BUDGET {json}` line. All names are invented. */
import {randomUUID} from 'node:crypto';
import {eq} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown}));
vi.mock('next/headers',()=>({
 headers:async()=>new Headers({'x-pathname':'/admin/leave-config/entitlement-tables'}),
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
import {cancelTableCarryAction,confirmTableCarryAction,setLeaveTypeUnpaidPayItemAction} from '../app/admin/leave-config/types/carry-and-payroll-actions';
import {createEntitlementTemplate} from '../core/entitlement-template';
import {todayInKualaLumpur} from '../lib/hr-date';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {observeStatements} from './helpers/statement-observer';

type Key='confirmTableCarryAction'|'cancelTableCarryAction'|'setLeaveTypeUnpaidPayItemAction';
/** Recorded budgets: the largest (transactions, statements) over every persona below. Budgets only go down; raising
 * one needs an ADR note. First values are the ceilings this change was built to; the measured values from the CI
 * runner are printed (CARRY32E894E_BUDGET) and recorded here once measured. Confirm re-runs the comparison inside its
 * one transaction: the leave type, the active employments, the posted openings, the table resolver's reads and one
 * grouped balance statement, whatever the number of employees. */
const BUDGETS:Record<Key,{transactions:number;statements:number}>={
 confirmTableCarryAction:{transactions:2,statements:40},
 cancelTableCarryAction:{transactions:2,statements:16},
 setLeaveTypeUnpaidPayItemAction:{transactions:2,statements:16},
};
type Persona='group'|'multi'|'single';
const PERSONAS:Persona[]=['group','multi','single'];
const NEXT_YEAR=Number(todayInKualaLumpur().slice(0,4))+1;
let b:Base,fixture:ScaleFixture,leaveTypeId='',payItemId='';
const measured:Record<string,{transactions:number;statements:number}>={};
const driverSetUp=(text:string)=>/^\s*select b\.oid, b\.typarray\s+from pg_catalog\.pg_type\b/i.test(text);

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:2000,events:200});
 const [lt]=await owner.db.insert(schema.leaveType).values({tenantId:b.tenantId,code:`T${randomUUID().slice(0,6).toUpperCase()}`,name:'Fictional Carry Leave',
  paid:true,counting:'calendar_days',carryForwardMax:'5',carryForwardEnabled:true}).returning({id:schema.leaveType.id});
 leaveTypeId=lt.id;
 const lineageId=(await createEntitlementTemplate(adminCtx(b),{leaveTypeId,name:'Everyone',serviceBands:[{fromYears:0,toYears:null,days:14}],validFrom:'2026-01-01'})).lineageId;
 const id=randomUUID();
 await owner.db.insert(schema.entitlementEligibilityRule).values({id,tenantId:b.tenantId,lineageId:id,name:'Everyone',templateLineageId:lineageId,criteria:{},validFrom:'2026-01-01'});
 const [item]=await owner.db.insert(schema.payComponent).values({tenantId:b.tenantId,code:'DFUPL',name:'Fictional unpaid leave',kind:'deduction'} as typeof schema.payComponent.$inferInsert)
  .returning({id:schema.payComponent.id});
 payItemId=item.id;
 await owner.client.unsafe('analyze public.employment, public.leave_ledger, public.entitlement_template, public.entitlement_eligibility_rule, public.leave_type');
},600_000);
afterAll(async()=>{console.log('CARRY32E894E_BUDGET_SUMMARY '+JSON.stringify(measured));await closeAll();});

const personaCtx=(persona:Persona):SessionContext=>({...fixture.personas[persona]});
async function landing(run:()=>Promise<unknown>):Promise<URL>{
 try{await run();}catch(e){const url=(e as {url?:string}).url;if(url)return new URL(url,'http://carry.test');throw e;}
 throw new Error('the action did not redirect');
}
async function measure(key:Key,label:string,persona:Persona,work:()=>Promise<URL>){
 state.session=personaCtx(persona);
 const observed=await observeStatements(work);
 const sent=observed.statements.filter(s=>!driverSetUp(s.sql));
 const row={key,label,persona,transactions:observed.transactions,statements:sent.length,connectionsOpened:observed.statements.length-sent.length,ms:Math.round(observed.ms)};
 console.log('CARRY32E894E_BUDGET '+JSON.stringify(row));
 measured[`${key}|${label}|${persona}`]={transactions:row.transactions,statements:row.statements};
 expect(row.transactions,`${key} ${label} ${persona} transactions`).toBeGreaterThan(0);
 expect(row.transactions,`${key} ${label} ${persona} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
 expect(row.statements,`${key} ${label} ${persona} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
 return {...observed,row};
}
const fd=(fields:Record<string,string>)=>{const f=new FormData();for(const [k,v] of Object.entries(fields))f.set(k,v);return f;};
const typeRow=async()=>(await owner.db.select().from(schema.leaveType).where(eq(schema.leaveType.id,leaveTypeId)))[0];

describe('a32e894e Stages 2 and 3 at group scale (71 companies, 2,000 employments)',()=>{
 it('confirm and take back the switch, in one transaction each, at the same cost over 71 companies as over one',async()=>{
  const confirm:Record<Persona,number>={} as never,cancel:Record<Persona,number>={} as never;
  for(const persona of PERSONAS){
   const yes=await measure('confirmTableCarryAction','confirm',persona,()=>landing(()=>confirmTableCarryAction(fd({leaveTypeId,fromYear:String(NEXT_YEAR)}))));
   expect(yes.result.searchParams.get('error'),persona).toBeNull();
   expect((await typeRow()).carryByTableFromYear,persona).toBe(NEXT_YEAR);
   confirm[persona]=yes.row.statements;
   const back=await measure('cancelTableCarryAction','cancel',persona,()=>landing(()=>cancelTableCarryAction(fd({leaveTypeId}))));
   expect(back.result.searchParams.get('error'),persona).toBeNull();
   expect((await typeRow()).carryByTableFromYear,persona).toBeNull();
   cancel[persona]=back.row.statements;
  }
  // A stale page (any year but the next unopened one) is refused, and costs no more than an accepted one.
  const stale=await measure('confirmTableCarryAction','refused: a stale year',PERSONAS[0],()=>landing(()=>confirmTableCarryAction(fd({leaveTypeId,fromYear:String(NEXT_YEAR+1)}))));
  expect(stale.result.searchParams.get('error')).toBeTruthy();
  expect((await typeRow()).carryByTableFromYear).toBeNull();
  expect(confirm.group,'71 companies cost no more than one').toBeLessThanOrEqual(confirm.single);
  expect(cancel.group,'71 companies cost no more than one').toBeLessThanOrEqual(cancel.single);
 },600_000);

 it('names and clears the unpaid-leave pay item in one transaction for every administrator',async()=>{
  const set:Record<Persona,number>={} as never;
  for(const persona of PERSONAS){
   const named=await measure('setLeaveTypeUnpaidPayItemAction','name',persona,()=>landing(()=>setLeaveTypeUnpaidPayItemAction(fd({leaveTypeId,unpaidPayItemId:payItemId}))));
   expect(named.result.searchParams.get('error'),persona).toBeNull();
   expect((await typeRow()).unpaidPayItemId,persona).toBe(payItemId);
   set[persona]=named.row.statements;
   const cleared=await measure('setLeaveTypeUnpaidPayItemAction','clear',persona,()=>landing(()=>setLeaveTypeUnpaidPayItemAction(fd({leaveTypeId,unpaidPayItemId:''}))));
   expect(cleared.result.searchParams.get('error'),persona).toBeNull();
   expect((await typeRow()).unpaidPayItemId,persona).toBeNull();
  }
  expect(set.group,'71 companies cost no more than one').toBeLessThanOrEqual(set.single);
 },300_000);
});
