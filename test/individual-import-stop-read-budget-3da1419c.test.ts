/** ADR 0181 read budget (docs/architecture/FUTURE-BUILD-CONTRACT.md, "Database read cost") for Stop Import on the
 * Individual Transaction Import Log (board 3da1419c): the server action cancelIndividualImportAction
 * (app/payroll/transactions/import-excel/individual-actions.ts).
 *
 * The action is called as the request runs it (the real module; only the session and the translator are mocked at the
 * Next.js edge) on the fictional 71-company / 1,000-employment group fixture (test/helpers/ai-centre-scale-fixture.ts),
 * for a batch over every company and one over a single company. Statements and transactions are counted with
 * observeStatements (test/helpers/statement-observer.ts). It proves:
 *  - budget: no measurement exceeds the recorded BUDGETS (transactions, statements). Budgets only go down;
 *  - no per-company loop: the stop of a batch over 71 companies costs no more statements than one over one company;
 *  - the measurement is real: the first call records the request once (with its time and requester), a second is
 *    answered "already" and changes nothing;
 *  - only the creator: another administrator's request is refused and records nothing.
 * Every measurement is printed as one `ACTION_BUDGET {json}` line. All names are invented. */
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown,cookies:{} as Record<string,string>}));
vi.mock('next/headers',()=>({
 headers:async()=>new Headers(),
 cookies:async()=>({get:(name:string)=>name in state.cookies?{name,value:state.cookies[name]}:undefined,
  getAll:()=>Object.entries(state.cookies).map(([name,value])=>({name,value})),has:(name:string)=>name in state.cookies}),
}));
vi.mock('next/cache',async importOriginal=>({...await importOriginal<typeof import('next/cache')>(),revalidatePath:vi.fn(),revalidateTag:vi.fn()}));
vi.mock('next/navigation',async importOriginal=>({...await importOriginal<typeof import('next/navigation')>(),
 notFound:vi.fn(()=>{throw new Error('NEXT_NOT_FOUND');}),
 redirect:vi.fn((url:string)=>{throw Object.assign(new Error(`NEXT_REDIRECT ${url}`),{digest:`NEXT_REDIRECT;replace;${url}`});})}));
vi.mock('next-intl/server',()=>{
 const translator=(namespace?:string)=>{
  const t=(key:string,values?:Record<string,unknown>)=>`${namespace?namespace+'.':''}${key}${values?JSON.stringify(values):''}`;
  return Object.assign(t,{rich:t,markup:t,raw:(key:string)=>key,has:()=>true});
 };
 return {getLocale:async()=>'en',getTranslations:async(arg?:string|{namespace?:string})=>translator(typeof arg==='string'?arg:arg?.namespace),
  getFormatter:async()=>({dateTime:(value:unknown)=>new Date(value as string).toISOString(),number:(value:unknown)=>String(value)})};
});
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));

import type {SessionContext} from '../db/client';
import {scopedAdmin} from '../lib/scope';
import {submitIndividualImportJob} from '../core/individual-import-job';
import {cancelIndividualImportAction} from '../app/payroll/transactions/import-excel/individual-actions';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {observeStatements} from './helpers/statement-observer';

type Budgeted='cancelIndividualImportAction';
/** Recorded budgets (transactions, statements). Initial ceilings for the first CI measurement: the session's admin scope
 * read, then one tenant transaction (the batch's row-secured read, the stop-request definer, the audit event). Budgets
 * only go down; raising one needs an ADR note (docs/adr/0181-database-read-cost-architecture.md). */
const BUDGETS:Record<Budgeted,{transactions:number;statements:number}>={
 cancelIndividualImportAction:{transactions:3,statements:12},
};
let b:Base,fixture:ScaleFixture;
const measured:Record<string,{transactions:number;statements:number}>={};
beforeAll(async()=>{await migrateTestDb();await resetDb();b=await seedBase();fixture=await buildScaleFixture(b,{employments:1000,events:2000});},300_000);
afterAll(async()=>{console.log('ACTION_BUDGET_SUMMARY '+JSON.stringify(measured));await closeAll();});

function use(persona:'group'|'multi'|'single',scope:'all'|'one'){state.session={...fixture.personas[persona]};state.cookies=scope==='one'?{company_scope:fixture.singleCompanyId}:{};}
async function measure<T>(what:Budgeted,label:string,work:()=>Promise<T>){
 const observed=await observeStatements(work);
 const row={action:what,persona:'group',scope:label,transactions:observed.transactions,statements:observed.statements.length,ms:Math.round(observed.ms)};
 console.log('ACTION_BUDGET '+JSON.stringify(row));
 measured[`${what}|${label}`]={transactions:row.transactions,statements:row.statements};
 expect(observed.transactions,`${what} transactions`).toBeGreaterThan(0);
 expect(observed.transactions,`${what} transactions`).toBeLessThanOrEqual(BUDGETS[what].transactions);
 expect(observed.statements.length,`${what} statements`).toBeLessThanOrEqual(BUDGETS[what].statements);
 return observed;
}
/** A queued batch of the group administrator's, over the companies of the current scope (never run by a worker). */
async function queued(scope:'all'|'one'){
 use('group',scope);
 const {s,scopeIds}=await scopedAdmin();
 const id=randomUUID();
 await submitIndividualImportJob(s as SessionContext,{id,name:'fictional-stop.xlsx',content:Buffer.from(`fictional workbook ${id}`),scopeIds});
 return {id,companies:scopeIds.length};
}
const request=async(id:string)=>(await owner.client<{cancel_requested_at:Date|null;cancel_requested_by:string|null;state:string}[]>`
 select cancel_requested_at,cancel_requested_by,state from payroll_individual_import_job where id=${id}::uuid`)[0];

describe('3da1419c: Stop Import at group scale',()=>{
 it('records a stop in a bounded number of reads, for the batch\'s creator only',async()=>{
  const wide=await queued('all'),narrow=await queued('one');
  expect(wide.companies).toBeGreaterThan(50);expect(narrow.companies).toBe(1);
  const groupUser=(fixture.personas.group as SessionContext).userId;
  // Another administrator (every company too) is refused, and nothing is recorded.
  use('multi','all');
  expect(await cancelIndividualImportAction(wide.id)).toEqual({ok:false,error:'importAccessDenied'});
  expect(await request(wide.id)).toMatchObject({cancel_requested_at:null,cancel_requested_by:null,state:'pending'});
  // Warm process-level caches once, unmeasured, on a third batch.
  const warm=await queued('all');use('group','all');await cancelIndividualImportAction(warm.id);

  use('group','all');
  const all=await measure('cancelIndividualImportAction','all',()=>cancelIndividualImportAction(wide.id));
  expect(all.result).toEqual({ok:true,data:'requested'});
  expect(await request(wide.id)).toMatchObject({cancel_requested_by:groupUser,state:'pending'});
  const firstAt=(await request(wide.id)).cancel_requested_at;
  expect(firstAt).not.toBeNull();
  const again=await measure('cancelIndividualImportAction','all-again',()=>cancelIndividualImportAction(wide.id));
  expect(again.result).toEqual({ok:true,data:'already'});
  expect((await request(wide.id)).cancel_requested_at).toEqual(firstAt);

  use('group','one');
  const one=await measure('cancelIndividualImportAction','one',()=>cancelIndividualImportAction(narrow.id));
  expect(one.result).toEqual({ok:true,data:'requested'});
  // No per-company work: 71 companies cost no more statements than one.
  expect(all.statements.length).toBeLessThanOrEqual(one.statements.length);
 },600_000);
});
