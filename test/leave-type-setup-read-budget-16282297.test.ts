/** ADR 0181 read budgets for board 16282297 phase B (docs/architecture/FUTURE-BUILD-CONTRACT.md "Database read cost";
 * docs/SCALE-AND-RELEASE-RULES.md rules 2 and 3): the new leave type's set-up —
 *  - completeLeaveTypeSetupAction (app/admin/leave-config/types/setup/actions.ts: Complete, refused or accepted);
 *  - listLeaveTypeUncoveredEmployeesAction (the Review's "View list" of the employees in no table);
 *  - each step drawn by the leave type screen (`?setup=<id>&step=basic|tables|review`; the screen itself stays on
 *    unbudgeted-routes.json, so the steps are measured here and not registered as its budget).
 *
 * On the fictional 71-company group fixture (test/helpers/ai-centre-scale-fixture.ts, 2,000 employments), each is
 * called as the browser calls it (real modules; session and translations mocked at the Next.js edge only) for the
 * group administrator, the administrator granted all 71 companies one by one, and a company-scoped administrator, and
 * its statements and transactions are counted with observeStatements. The driver's own array-type lookup, which
 * postgres.js sends once on each connection the pool newly opens, is connection set-up and not part of the work: it is
 * counted apart (`connectionsOpened`), as test/tool-catalogue-db.test.ts and test/ai-centre-scale-equivalence.test.ts
 * do, because whether it appears depends on the pool (the first ten-read step opens connections), not on the work. It
 * proves:
 *  - budget: no measurement exceeds BUDGETS (transactions, statements). Budgets only go down; raising one needs an ADR
 *    note (ADR 0181 or ADR-0057);
 *  - no per-company or per-row loop: every measurement over 71 companies costs no more statements than over one;
 *  - the answers are right: Complete is refused while anybody is in two tables and accepted when nobody is, and the
 *    list of employees in no table holds exactly the administrator's active employees outside the table's companies.
 * Every measurement is printed as one `SETUP16282297_BUDGET {json}` line. All names are invented. */
import {randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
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
import {completeLeaveTypeSetupAction} from '../app/admin/leave-config/types/setup/actions';
import {listLeaveTypeUncoveredEmployeesAction} from '../app/admin/leave/entitlements/templates/selection-actions';
import LeaveConfigTypesPage from '../app/admin/leave-config/types/page';
import {createEntitlementTemplate} from '../core/entitlement-template';
import {todayInKualaLumpur} from '../lib/hr-date';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {serverTreeSnapshot} from './helpers/server-tree-snapshot';
import {observeStatements} from './helpers/statement-observer';

type Key='completeLeaveTypeSetupAction'|'listLeaveTypeUncoveredEmployeesAction'|'setupStepBasic'|'setupStepTables'|'setupStepReview';
/** Recorded budgets: the largest (transactions, statements) over every persona below. Budgets only go down; raising
 * one needs an ADR note. First values are the ceilings this change was built to; the measured values from the CI runner
 * are printed (SETUP16282297_BUDGET) and recorded here once measured. The Tables and Review steps read the selection
 * panel's filter vocabulary (companies, departments, grades, positions, cost centres, business units, profile options,
 * locations), one transaction each, beside the type's tables and its one overlap statement. */
const BUDGETS:Record<Key,{transactions:number;statements:number}>={
 completeLeaveTypeSetupAction:{transactions:1,statements:6},
 listLeaveTypeUncoveredEmployeesAction:{transactions:1,statements:4},
 setupStepBasic:{transactions:1,statements:3},
 setupStepTables:{transactions:12,statements:40},
 setupStepReview:{transactions:12,statements:40},
};
type Persona='group'|'multi'|'single';
const PERSONAS:Persona[]=['group','multi','single'];
const TODAY=todayInKualaLumpur();
const BANDS=[{fromYears:0,toYears:null,days:14}];
let b:Base,fixture:ScaleFixture;
const types={clean:'',overlap:'',partial:''};
let firstThirty:string[]=[];
const measured:Record<string,{transactions:number;statements:number}>={};
// The driver's own array-type lookup, sent once on each connection the pool newly opens (test/tool-catalogue-db.test.ts).
const driverSetUp=(text:string)=>/^\s*select b\.oid, b\.typarray\s+from pg_catalog\.pg_type\b/i.test(text);

async function newType(name:string){
 const [lt]=await owner.db.insert(schema.leaveType).values({tenantId:b.tenantId,code:`S${randomUUID().slice(0,6).toUpperCase()}`,name,paid:true,counting:'calendar_days'})
  .returning({id:schema.leaveType.id});
 return lt.id;
}
async function tableWithRule(leaveTypeId:string,name:string,criteria:Record<string,unknown>){
 const lineageId=(await createEntitlementTemplate(adminCtx(b),{leaveTypeId,name,serviceBands:BANDS,validFrom:'2026-01-01'})).lineageId;
 const id=randomUUID();
 await owner.db.insert(schema.entitlementEligibilityRule).values({id,tenantId:b.tenantId,lineageId:id,name,templateLineageId:lineageId,criteria,validFrom:'2026-01-01'});
 return lineageId;
}

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:2000,events:200});
 firstThirty=fixture.companyIds.slice(0,30);
 // Clean: one table for everyone. Overlap: everyone, and the company-scoped administrator's company again.
 // Partial: the first thirty companies only, so the rest are in no table.
 types.clean=await newType('Fictional Clean Leave');
 await tableWithRule(types.clean,'Everyone',{});
 types.overlap=await newType('Fictional Overlap Leave');
 await tableWithRule(types.overlap,'Everyone',{});
 await tableWithRule(types.overlap,'One company again',{companyIds:[fixture.singleCompanyId]});
 types.partial=await newType('Fictional Partial Leave');
 await tableWithRule(types.partial,'First thirty companies',{companyIds:firstThirty});
 await owner.client.unsafe('analyze public.employment, public.person, public.company, public.entitlement_template, public.entitlement_eligibility_rule');
},600_000);
afterAll(async()=>{console.log('SETUP16282297_BUDGET_SUMMARY '+JSON.stringify(measured));await closeAll();});

const personaCtx=(persona:Persona):SessionContext=>({...fixture.personas[persona]});
/** The address a redirecting action went to (redirect() throws in Next.js, and in the mock above). */
async function landing(run:()=>Promise<unknown>):Promise<URL>{
 try{await run();}catch(e){const url=(e as {url?:string}).url;if(url)return new URL(url,'http://setup.test');throw e;}
 throw new Error('the action did not redirect');
}
async function measure<T>(key:Key,label:string,persona:Persona,work:()=>Promise<T>){
 state.session=personaCtx(persona);
 const observed=await observeStatements(work);
 const sent=observed.statements.filter(s=>!driverSetUp(s.sql));
 const row={key,label,persona,transactions:observed.transactions,statements:sent.length,connectionsOpened:observed.statements.length-sent.length,ms:Math.round(observed.ms)};
 console.log('SETUP16282297_BUDGET '+JSON.stringify(row));
 measured[`${key}|${label}|${persona}`]={transactions:row.transactions,statements:row.statements};
 expect(row.transactions,`${key} ${label} ${persona} transactions`).toBeGreaterThan(0);
 expect(row.transactions,`${key} ${label} ${persona} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
 expect(row.statements,`${key} ${label} ${persona} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
 return {...observed,row,texts:sent.map(s=>statementText(s.sql))};
}
/** One statement's text, whitespace folded and cut, to name a difference between two personas' statements. */
const statementText=(text:string)=>text.replace(/\s+/g,' ').trim().slice(0,160);
/** The statements `a` sent beyond `b`'s (as multisets of text): what a larger count than another persona's consists of. */
function beyond(a:readonly string[],b:readonly string[]):string[]{
 const left=new Map<string,number>();for(const x of b)left.set(x,(left.get(x)??0)+1);
 return a.filter(x=>{const n=left.get(x)??0;if(n>0){left.set(x,n-1);return false;}return true;});
}
const fd=(fields:Record<string,string>)=>{const f=new FormData();for(const [k,v] of Object.entries(fields))f.set(k,v);return f;};
async function activeOutside(companyIds:readonly string[],within:readonly string[]|null):Promise<Set<string>>{
 const rows=Array.from(await owner.db.execute<{id:string}>(sql`select id from employment where tenant_id = ${b.tenantId}::uuid
  and hired_on <= ${TODAY}::date and (terminated_on is null or terminated_on >= ${TODAY}::date)
  and not (company_id = any(${`{${companyIds.join(',')}}`}::uuid[]))
  ${within?sql`and company_id = any(${`{${within.join(',')}}`}::uuid[])`:sql``}`));
 return new Set(rows.map(r=>r.id));
}

describe('16282297 phase B set-up at group scale (71 companies, 2,000 employments)',()=>{
 it('Complete is refused while anybody is in two tables and accepted when nobody is, in one transaction for every administrator',async()=>{
  const refused:Record<Persona,number>={} as never,accepted:Record<Persona,number>={} as never;
  for(const persona of PERSONAS){
   const no=await measure('completeLeaveTypeSetupAction','refused: the company in two tables',persona,()=>landing(()=>completeLeaveTypeSetupAction(fd({leaveTypeId:types.overlap}))));
   expect(no.result.searchParams.get('setup'),persona).toBe(types.overlap);
   expect(no.result.searchParams.get('step')).toBe('review');
   expect(no.result.searchParams.get('error')).toMatch(/^admin\.leaveTypeSetup\.completeRefusedOverlap/);
   refused[persona]=no.row.statements;
   const yes=await measure('completeLeaveTypeSetupAction','accepted',persona,()=>landing(()=>completeLeaveTypeSetupAction(fd({leaveTypeId:types.clean}))));
   expect(yes.result.searchParams.get('error'),persona).toBeNull();
   expect(yes.result.searchParams.get('leaveType')).toBe(types.clean);
   accepted[persona]=yes.row.statements;
  }
  expect(refused.group,'71 companies cost no more than one').toBeLessThanOrEqual(refused.single);
  expect(accepted.group,'71 companies cost no more than one').toBeLessThanOrEqual(accepted.single);
 },600_000);

 it('the employees in no table are the administrator\'s own active employees outside the table\'s companies, a page in one transaction',async()=>{
  const statements:Record<Persona,number>={} as never;
  for(const persona of PERSONAS){
   const observed=await measure('listLeaveTypeUncoveredEmployeesAction','first page',persona,()=>listLeaveTypeUncoveredEmployeesAction({leaveTypeId:types.partial}));
   if(!observed.result.ok)throw new Error(`expected ok, got ${observed.result.error}`);
   const {rows,more}=observed.result.value;
   const expected=await activeOutside(firstThirty,persona==='single'?[fixture.singleCompanyId]:null);
   if(persona!=='single'){
    expect(expected.size,'non-vacuous').toBeGreaterThan(50);
    expect(rows.length).toBe(50);
    expect(more).toBe(true);
   }else expect(rows.length).toBe(Math.min(50,expected.size));
   for(const r of rows)expect(expected.has(r.employmentId),`${persona}: in no table and in the administrator's scope`).toBe(true);
   statements[persona]=observed.row.statements;
  }
  expect(statements.group,'71 companies cost no more than one').toBeLessThanOrEqual(statements.single);
 },300_000);

 it('each set-up step costs the same over 71 companies as over one',async()=>{
  const steps=[['setupStepBasic','basic'],['setupStepTables','tables'],['setupStepReview','review']] as const;
  for(const [key,step] of steps){
   const statements:Record<Persona,number>={} as never,texts:Record<Persona,string[]>={} as never;
   for(const persona of PERSONAS){
    const observed=await measure(key,step,persona,async()=>
     JSON.stringify(await serverTreeSnapshot(await LeaveConfigTypesPage({searchParams:Promise.resolve({setup:types.overlap,step})}))));
    expect(observed.result,`${step} ${persona}`).toContain('"data-testid":"leave-type-setup"');
    expect(observed.result).toContain('"data-testid":"setup-step-bar"');
    statements[persona]=observed.row.statements;texts[persona]=observed.texts;
   }
   expect(statements.group,`${step}: 71 companies cost no more than one; beyond the single company's: ${JSON.stringify(beyond(texts.group,texts.single))}`)
    .toBeLessThanOrEqual(statements.single);
  }
 },600_000);
});
