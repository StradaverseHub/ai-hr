/** ADR 0181 read budgets and access-rule timing for board 6c833a14, Payroll Exclusion (migration 8210,
 * db/migrations/8210_payroll_exclusion.sql), on the fictional 71-company / 1,000-employment group fixture
 * (buildScaleFixture, test/helpers/ai-centre-scale-fixture.ts) with ~500 exclusions across the staffed companies:
 *  - app/payroll/exclusion/page.tsx, rendered as one server render (test/helpers/server-tree-snapshot.ts);
 *  - app/payroll/exclusion/actions.ts savePayrollExclusionAction (Add and Edit), removePayrollExclusionAction and
 *    payrollExclusionFactsAction, called as the browser calls them (session, company switcher cookie and translations
 *    mocked at the Next.js edge only).
 * Statements and transactions are counted with observeStatements for four personas (group administrator at "All
 * companies" and at one company, an administrator granted all 71 companies one by one, a company-scoped administrator).
 * It proves:
 *  - budget: no measurement exceeds BUDGETS. Budgets only go down; raising one needs an ADR note;
 *  - no per-company or per-row loop: "All companies" costs no more than one company, 71 grants no more than one;
 *  - the reads are real: the list's first page equals an independent owner query of the same population, in order;
 *  - OLD RULE TEXT: none. 8210 creates a new table with new policies (read / insert / update for a payroll administrator
 *    of the row's company, app.payroll_admin_company_ids() asked once per statement as an InitPlan) and changes no
 *    existing table, policy or function, so the new text is timed alone with EXPLAIN ANALYZE (explainStatements) on the
 *    page's real statements and held to absolute bounds; no node over payroll_exclusion loops more than once.
 * Every measurement is printed as one `EXCLUSION_BUDGET {json}` line and every plan as `POLICY_TIMING_8210 {json}`.
 * All names are invented. */
import {randomUUID} from 'node:crypto';
import {createElement} from 'react';
import {and,eq,isNull,sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown,cookies:{} as Record<string,string>}));
vi.mock('next/headers',()=>({
 headers:async()=>new Headers({'x-pathname':'/payroll/exclusion'}),
 cookies:async()=>({get:(name:string)=>name in state.cookies?{name,value:state.cookies[name]}:undefined,
  getAll:()=>Object.entries(state.cookies).map(([name,value])=>({name,value})),has:(name:string)=>name in state.cookies}),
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
import PayrollExclusionPage from '../app/payroll/exclusion/page';
import {payrollExclusionFactsAction,removePayrollExclusionAction,savePayrollExclusionAction} from '../app/payroll/exclusion/actions';
import {todayInKualaLumpur} from '../lib/hr-date';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {explainStatements,observeStatements} from './helpers/statement-observer';
import {serverTreeSnapshot} from './helpers/server-tree-snapshot';

type Key='page'|'savePayrollExclusionAction'|'removePayrollExclusionAction'|'payrollExclusionFactsAction';
/** Recorded budgets: the largest (transactions, statements) measured over every persona and scope below. Budgets only
 * go down; raising one needs an ADR note. First recorded from alpha-focused-checks on this branch (see the PR). */
// Review round (still unmerged): the page's +1 transaction / +5 statements is the row-action permission read
// (payrollExclusionActionsAllowed, three statements whatever the number of companies); save and remove each lost one
// statement when the run mark became one own-company read.
// Board 34beedcd: the page's +1 statement is the payroll-administration set read once in payrollExclusionActionsAllowed
// (the Add Employee window is offered only for companies this session administers for payroll AND may add for, and the
// row actions follow the same rule as their writers); it is one statement whatever the number of companies.
const BUDGETS:Record<Key,{transactions:number;statements:number}>={
 page:{transactions:6,statements:20},
 savePayrollExclusionAction:{transactions:2,statements:18},
 removePayrollExclusionAction:{transactions:2,statements:17},
 payrollExclusionFactsAction:{transactions:2,statements:5},
};
/** Ceilings for one statement reading payroll_exclusion (ms on the CI runner, EXPLAIN ANALYZE overhead included). */
const PLAN_LIMITS={executionMs:400,planningMs:400};
type Persona='group'|'multi'|'single';
type Scope='all'|'one';
let b:Base,fixture:ScaleFixture,companyId:string;
const fresh:string[]=[];
const measured:Record<string,{transactions:number;statements:number}>={};
const today=todayInKualaLumpur();

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 await setModule(b.tenantId,'payroll','active');
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 companyId=fixture.singleCompanyId;
 // ~500 exclusions on distinct employments across the staffed companies: open, ended and removed.
 const staff=await owner.db.select({id:schema.employment.id,companyId:schema.employment.companyId}).from(schema.employment)
  .where(eq(schema.employment.tenantId,b.tenantId)).orderBy(schema.employment.id);
 const rows=staff.filter((_,i)=>i%2===0).map((e,i)=>({tenantId:b.tenantId,companyId:e.companyId,employmentId:e.id,
  effectiveFrom:`2026-${String(1+i%11).padStart(2,'0')}-01`,effectiveTo:i%4===0?'2026-06-30':null,reason:`Fictional exclusion ${i}`,
  createdBy:b.adminUserId,updatedBy:b.adminUserId,...(i%9===0?{removedAt:new Date(),removedBy:b.adminUserId,removeReason:'Fictional removal'}:{})}))
  .filter(r=>r.effectiveTo===null||r.effectiveTo>=r.effectiveFrom);
 for(let i=0;i<rows.length;i+=500)await owner.db.insert(schema.payrollExclusion).values(rows.slice(i,i+500));
 // Twenty fresh fictional employees of the single administrator's company, so each action measurement starts clean.
 const people=await owner.db.insert(schema.person).values(Array.from({length:20},(_,i)=>({tenantId:b.tenantId,fullName:`Fictional Exclusion Budget ${i}`,
  primaryEmail:`exclusion-budget-${i}-${randomUUID().slice(0,8)}@fixture.test`}))).returning({id:schema.person.id});
 fresh.push(...(await owner.db.insert(schema.employment).values(people.map((p,i)=>({tenantId:b.tenantId,personId:p.id,companyId,
  employeeCode:`FX-EXC-${String(i).padStart(2,'0')}`,hiredOn:'2022-01-01'}))).returning({id:schema.employment.id})).map(r=>r.id));
 await owner.db.execute(sql`analyze public.payroll_exclusion, public.employment, public.person, public.company, public.domain_event`);
},300_000);
afterAll(async()=>{console.log('EXCLUSION_BUDGET_SUMMARY '+JSON.stringify(measured));await closeAll();});

const personaCtx=(persona:Persona):SessionContext=>({...fixture.personas[persona]});
async function measure<T>(key:Key,label:string,persona:Persona,scope:Scope,work:()=>Promise<T>){
 state.session=personaCtx(persona);
 state.cookies=scope==='one'?{company_scope:companyId}:{};
 const observed=await observeStatements(()=>work().catch((error:unknown)=>{
  const digest=(error as {digest?:unknown})?.digest;if(typeof digest==='string'&&digest.startsWith('NEXT_'))return {redirect:digest} as T;throw error;}));
 const row={key,label,persona,scope,transactions:observed.transactions,statements:observed.statements.length,ms:Math.round(observed.ms)};
 console.log('EXCLUSION_BUDGET '+JSON.stringify(row));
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
/** The Active tab's population, independently: live rows in force today or later, newest Effective From first. */
async function expectedActive(companyIds:readonly string[]){
 const rows=await owner.db.execute<{id:string}>(sql`select x.id from payroll_exclusion x where x.tenant_id=${b.tenantId}::uuid
  and x.company_id = any(${'{'+companyIds.join(',')+'}'}::uuid[]) and x.removed_at is null
  and (x.effective_to is null or x.effective_to >= ${today}::date) order by x.effective_from desc, x.id desc`);
 return Array.from(rows).map(r=>r.id);
}
function renderedRowIds(tree:unknown):string[]{
 const out:string[]=[];
 const walk=(node:unknown)=>{
  if(node===null||typeof node!=='object')return;
  if(Array.isArray(node)){node.forEach(walk);return;}
  const n=node as Record<string,unknown>;
  if(n.type==='ExclusionRowActions'&&n.props){out.push(((n.props as {record:{id:string}}).record).id);return;}
  Object.values(n).forEach(walk);
 };
 walk(tree);return out;
}

describe('6c833a14: the Payroll Exclusion page at group scale',()=>{
 it('renders one keyset page, bounded counts and history, the same rows as an independent query, without a per-company cost',async()=>{
  const render=(persona:Persona,scope:Scope,sp:Record<string,string>={})=>measure('page',Object.keys(sp).join('+')||'list',persona,scope,
   ()=>serverTreeSnapshot(createElement(PayrollExclusionPage,{searchParams:Promise.resolve(sp)})));
  state.session=personaCtx('group');state.cookies={};await serverTreeSnapshot(createElement(PayrollExclusionPage,{searchParams:Promise.resolve({})}));
  const groupAll=await render('group','all'),groupOne=await render('group','one'),multiAll=await render('multi','all'),single=await render('single','all');
  noWider(groupAll,groupOne);
  noWider(multiAll,single);
  const all=await expectedActive(fixture.companyIds),one=await expectedActive([companyId]);
  expect(all.length).toBeGreaterThan(200);
  expect(one.length).toBeGreaterThan(0);
  expect(renderedRowIds(groupAll.result)).toEqual(all.slice(0,25));
  expect(renderedRowIds(multiAll.result)).toEqual(all.slice(0,25));
  expect(renderedRowIds(groupOne.result)).toEqual(one.slice(0,25));
  expect(renderedRowIds(single.result)).toEqual(one.slice(0,25));
  // Every status, a search and the run page's month filter stay inside the same budget.
  await render('group','all',{status:'all',q:'Fictional',period:'2026-06'});
  await render('group','all',{status:'removed'});

  // Migration 8210: the read rule on the page's real statements, "All companies", one company and a scoped administrator.
  for(const [label,observed] of [['all',groupAll],['one',groupOne],['single',single]] as const){
   const explained=await explainStatements(observed.statements);
   const reads=explained.filter(e=>/payroll_exclusion/.test(e.sql));
   expect(reads.length,`${label} reads payroll_exclusion`).toBeGreaterThan(0);
   for(const e of reads){
    console.log('POLICY_TIMING_8210 '+JSON.stringify({migration:'8210',label,sql:e.sql.slice(0,160),executionMs:e.executionMs,planningMs:e.planningMs,hotspots:e.hotspots.slice(0,4)}));
    expect(e.error,`${label}: ${e.sql.slice(0,80)}`).toBeUndefined();
    expect(e.executionMs??0,`${label}: execution ms`).toBeLessThanOrEqual(PLAN_LIMITS.executionMs);
    expect(e.planningMs??0,`${label}: planning ms`).toBeLessThanOrEqual(PLAN_LIMITS.planningMs);
    // The policy's company set is asked once per statement (an InitPlan), never once per row.
    const perRow=e.hotspots.filter(h=>h.relation==='payroll_exclusion'&&h.loops>1);
    expect(perRow,`${label}: payroll_exclusion scanned once per statement`).toEqual([]);
   }
  }
 },300_000);
});

describe('6c833a14: the Payroll Exclusion writers at group scale',()=>{
 let next=0;
 const take=()=>{const id=fresh[next++];expect(id,'enough fresh employees').toBeTruthy();return id;};
 const form=(values:Record<string,string>)=>{const f=new FormData();for(const [k,v] of Object.entries(values))f.set(k,v);return f;};
 const scopes:{persona:Persona;scope:Scope}[]=[{persona:'group',scope:'all'},{persona:'group',scope:'one'},{persona:'multi',scope:'all'},{persona:'single',scope:'all'}];
 const live=(employmentId:string)=>owner.db.select({id:schema.payrollExclusion.id,effectiveTo:schema.payrollExclusion.effectiveTo}).from(schema.payrollExclusion)
  .where(and(eq(schema.payrollExclusion.employmentId,employmentId),isNull(schema.payrollExclusion.removedAt)));

 it('adds, edits, removes and reads facts in a bounded number of reads for every scope, and refuses outside the scope',async()=>{
  state.session=personaCtx('group');state.cookies={};
  expect(await savePayrollExclusionAction(form({companyId,employmentId:take(),from:'2026-01-01',reason:'Warm-up'}))).toMatchObject({ok:true});
  const sets:Record<string,Record<string,Awaited<ReturnType<typeof measure>>>>={add:{},edit:{},remove:{},facts:{}};
  for(const {persona,scope} of scopes){
   const k=`${persona}|${scope}`;
   const subject=take();
   sets.facts[k]=await measure('payrollExclusionFactsAction','facts',persona,scope,()=>payrollExclusionFactsAction({employmentId:subject,companyId,from:'2026-03-01'}));
   expect(sets.facts[k].result,k).toMatchObject({employmentId:subject,warnings:{loan:false,cp38:false,zakat:false,fixedItem:false,claim:false}});
   sets.add[k]=await measure('savePayrollExclusionAction','add',persona,scope,()=>savePayrollExclusionAction(form({companyId,employmentId:subject,
    from:'2026-03-01',to:'2026-05-31',reason:'Fictional secondment',returnTo:'/payroll/exclusion?status=all'})));
   expect(sets.add[k].result,k).toEqual({ok:true,navigate:expect.stringMatching(/^\/payroll\/exclusion\?status=all&toast=/)});
   const [added]=await live(subject);
   expect(added).toMatchObject({effectiveTo:'2026-05-31'});
   sets.edit[k]=await measure('savePayrollExclusionAction','edit',persona,scope,()=>savePayrollExclusionAction(form({id:added.id,from:'2026-03-01',to:'',reason:'Extended'})));
   expect(sets.edit[k].result,k).toMatchObject({ok:true});
   expect((await live(subject))[0]).toMatchObject({effectiveTo:null});
   sets.remove[k]=await measure('removePayrollExclusionAction','remove',persona,scope,()=>removePayrollExclusionAction(form({id:added.id,removeReason:'Back'})));
   expect(sets.remove[k].result,k).toMatchObject({ok:true});
   expect(await live(subject)).toEqual([]);
  }
  for(const set of Object.values(sets)){
   noWider(set['group|all'],set['group|one']);
   noWider(set['multi|all'],set['single|all']);
  }
  // Outside the single administrator's company: refused, nothing written.
  const [outside]=await owner.db.select({id:schema.payrollExclusion.id,companyId:schema.payrollExclusion.companyId}).from(schema.payrollExclusion)
   .where(and(sql`${schema.payrollExclusion.companyId}<>${companyId}::uuid`,isNull(schema.payrollExclusion.removedAt))).limit(1);
  state.session=personaCtx('single');state.cookies={};
  expect(await removePayrollExclusionAction(form({id:outside.id}))).toMatchObject({ok:false});
  expect(await savePayrollExclusionAction(form({id:outside.id,from:'2026-01-01',reason:'Hack'}))).toMatchObject({ok:false});
  state.session=personaCtx('group');state.cookies={company_scope:companyId};
  expect(await removePayrollExclusionAction(form({id:outside.id}))).toMatchObject({ok:false,message:expect.stringContaining('payroll.exclusion.error.outOfScope')});
  expect((await owner.db.select().from(schema.payrollExclusion).where(eq(schema.payrollExclusion.id,outside.id)))[0].removedAt).toBeNull();
 },300_000);
});
