/** ADR 0181 read budgets (docs/architecture/FUTURE-BUILD-CONTRACT.md, "Database read cost", rules 3, 4, 6 and 7;
 * docs/SCALE-AND-RELEASE-RULES.md rules 2 and 3) for board e742b5d2:
 *  - app/payroll/configuration/epf/page.tsx, Payroll Settings ▸ Statutory Configuration ▸ EPF, with its new EPF
 *    Contribution Rounding Method card;
 *  - app/payroll/configuration/actions.ts setEpfRoundingAction, the card's Save.
 *
 * On the fictional 71-company / 1,000-employment group fixture (test/helpers/ai-centre-scale-fixture.ts), the page is
 * rendered as one server render (test/helpers/server-tree-snapshot.ts) and the action is called as the browser's
 * frame-keeping form calls it (the real modules; session, company switcher cookie and translations mocked at the
 * Next.js edge only). Statements and transactions are counted with observeStatements. Personas: the group
 * administrator at "All companies" and at one company (company switcher), an administrator granted all 71 companies
 * one by one, and a company-scoped administrator of one company. It proves:
 *  - budget: no measurement exceeds BUDGETS. Budgets only go down; raising one needs an ADR note (ADR 0181 or the
 *    ADR-0158 addendum of 30 November 2026);
 *  - no per-company loop: "All companies" costs no more statements than one company, and 71 company grants no more
 *    than one company's grant (the card's companies are one statement with one uuid[] parameter);
 *  - the reads are real: the card's company options equal an independent owner query of the Malaysian companies the
 *    persona administers in scope, in name order, and the selected company's radio shows its stored method;
 *  - the save writes only that company's method, refuses a company the persona does not administer, and keeps the
 *    frame (it returns where to go; no revalidatePath, no redirect).
 * Every measurement is printed as one `EPF_ROUNDING_BUDGET {json}` line. All names are invented. */
import {createElement} from 'react';
import {asc,eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown,cookies:{} as Record<string,string>}));
vi.mock('next/headers',()=>({
 headers:async()=>new Headers({'x-pathname':'/payroll/configuration/epf'}),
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
const cache=vi.hoisted(()=>({revalidatePath:vi.fn(),revalidateTag:vi.fn()}));
vi.mock('next/cache',async importOriginal=>({...await importOriginal<typeof import('next/cache')>(),...cache}));
vi.mock('next/navigation',async importOriginal=>({...await importOriginal<typeof import('next/navigation')>(),
 redirect:vi.fn((url:string)=>{throw Object.assign(new Error(`NEXT_REDIRECT ${url}`),{digest:`NEXT_REDIRECT;replace;${url}`});}),
 notFound:vi.fn(()=>{throw Object.assign(new Error('NEXT_NOT_FOUND'),{digest:'NEXT_HTTP_ERROR_FALLBACK;404'});})}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));

import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import EpfConfigPage from '../app/payroll/configuration/epf/page';
import {setEpfRoundingAction} from '../app/payroll/configuration/actions';
import {ACTION_NAVIGATION_FIELD} from '../lib/action-navigation';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {observeStatements} from './helpers/statement-observer';
import {serverTreeSnapshot} from './helpers/server-tree-snapshot';

type Key='page'|'setEpfRoundingAction';
/** Recorded budgets: the largest (transactions, statements) measured over every persona and scope below. Budgets only
 * go down; raising one needs an ADR note. Measured on the CI runner (alpha-focused-checks run 46377097311), the same
 * for every persona, scope and ?company: the page is 6 transactions and 15 statements (the card adds one statement);
 * the save is 1 and 5 (admin/country check, the row, the write, the audit event). */
const BUDGETS:Record<Key,{transactions:number;statements:number}>={
 page:{transactions:6,statements:15},
 setEpfRoundingAction:{transactions:1,statements:5},
};
type Persona='group'|'multi'|'single';
type Scope='all'|'one';
let b:Base,fixture:ScaleFixture,companyId:string;
const measured:Record<string,{transactions:number;statements:number}>={};

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 await setModule(b.tenantId,'payroll','active');
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 companyId=fixture.singleCompanyId;
 // A third of the group's companies have chosen a method already (stored both ways); the rest never chose (NULL).
 await owner.db.insert(schema.companyStatutoryMy).values(fixture.companyIds.filter((_,i)=>i%3===0).map((id,i)=>({tenantId:b.tenantId,companyId:id,
  epfRateRounding:i%2===0?'next_ringgit':'table'})));
 await owner.db.execute(sql`analyze public.company, public.company_statutory_my`);
},300_000);
afterAll(async()=>{console.log('EPF_ROUNDING_BUDGET_SUMMARY '+JSON.stringify(measured));await closeAll();});

const personaCtx=(persona:Persona):SessionContext=>({...fixture.personas[persona]});
async function measure<T>(key:Key,label:string,persona:Persona,scope:Scope,work:()=>Promise<T>){
 state.session=personaCtx(persona);
 state.cookies=scope==='one'?{company_scope:companyId}:{};
 const observed=await observeStatements(()=>work().catch((error:unknown)=>{
  const digest=(error as {digest?:unknown})?.digest;if(typeof digest==='string'&&digest.startsWith('NEXT_'))return {redirect:digest} as T;throw error;}));
 const row={key,label,persona,scope,transactions:observed.transactions,statements:observed.statements.length,ms:Math.round(observed.ms)};
 console.log('EPF_ROUNDING_BUDGET '+JSON.stringify(row));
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
/** The card's companies, independently: Malaysian companies among `ids`, by legal name, with the stored method. */
async function expectedCompanies(ids:readonly string[]){
 const rows=await owner.db.select({id:schema.company.id,name:schema.company.legalName,rounding:schema.companyStatutoryMy.epfRateRounding})
  .from(schema.company).leftJoin(schema.companyStatutoryMy,eq(schema.companyStatutoryMy.companyId,schema.company.id))
  .where(sql`${schema.company.id} = any(${'{'+ids.join(',')+'}'}::uuid[]) and upper(${schema.company.country})='MY'`)
  .orderBy(asc(schema.company.legalName),asc(schema.company.id));
 return rows.map(r=>({id:r.id,name:r.name,rounding:r.rounding==='next_ringgit'?'next_ringgit':'table'}));
}
/** The rounding card's picker options, hidden company id and checked radio, read off the rendered tree. */
function card(tree:unknown){
 let options:{value:string;label:string}[]|null=null,company:string|null=null,checked:string|null=null;
 const walk=(node:unknown)=>{
  if(node===null||typeof node!=='object')return;
  if(Array.isArray(node)){node.forEach(walk);return;}
  const n=node as Record<string,unknown>;const props=(n.props??{}) as Record<string,unknown>;
  if(n.type==='CompanyFilterSelect'&&props.id==='epf-rounding-company')options=(props.options as {value:string;label:string}[]).map(o=>({value:o.value,label:o.label}));
  if(n.type==='input'&&props.name==='companyId')company=String(props.value);
  // Booleans do not survive the snapshot, so the card names the saved method on its fieldset.
  if(n.type==='fieldset'&&typeof props['data-saved-method']==='string')checked=String(props['data-saved-method']);
  Object.values(n).forEach(walk);
 };
 walk(tree);return {options,company,checked};
}
const stored=async(id:string)=>(await owner.db.select({v:schema.companyStatutoryMy.epfRateRounding}).from(schema.companyStatutoryMy)
 .where(eq(schema.companyStatutoryMy.companyId,id)))[0]?.v??null;
const form=(values:Record<string,string>)=>{const f=new FormData();for(const [k,v] of Object.entries(values))f.set(k,v);f.set(ACTION_NAVIGATION_FIELD,'client');return f;};

describe('e742b5d2: the EPF settings page at group scale',()=>{
 it('renders the rounding card from one read, the same companies as an independent query, without a per-company cost',async()=>{
  const render=(persona:Persona,scope:Scope,sp:Record<string,string>={})=>measure('page',Object.keys(sp).join('+')||'default',persona,scope,
   ()=>serverTreeSnapshot(createElement(EpfConfigPage,{searchParams:Promise.resolve(sp)})));
  // One unmeasured render first: process-level caches fill once.
  state.session=personaCtx('group');state.cookies={};await serverTreeSnapshot(createElement(EpfConfigPage,{searchParams:Promise.resolve({})}));
  const groupAll=await render('group','all'),groupOne=await render('group','one'),multiAll=await render('multi','all'),single=await render('single','all');
  noWider(groupAll,groupOne);
  noWider(multiAll,single);

  const all=await expectedCompanies(fixture.companyIds),one=await expectedCompanies([companyId]);
  expect(all.length).toBe(71);
  expect(all.some(c=>c.rounding==='next_ringgit')&&all.some(c=>c.rounding==='table')).toBe(true);
  // Several companies: a picker in name order, the first selected, its stored method checked.
  for(const observed of [groupAll,multiAll]){
   const c=card(observed.result);
   expect(c.options).toEqual(all.map(x=>({value:x.id,label:x.name})));
   expect(c.company).toBe(all[0].id);
   expect(c.checked).toBe(all[0].rounding);
  }
  // One company (switcher, or a single-company administrator): no picker, that company.
  for(const observed of [groupOne,single]){
   const c=card(observed.result);
   expect(c.options).toBeNull();
   expect(c.company).toBe(companyId);
   expect(c.checked).toBe(one[0].rounding);
  }
  // ?company picks another company the persona administers; one the persona does not falls back to its own.
  const picked=all.find(x=>x.rounding==='next_ringgit')!;
  const chosen=await render('group','all',{company:picked.id});
  expect(card(chosen.result)).toMatchObject({company:picked.id,checked:'next_ringgit'});
  const elsewhere=await render('single','all',{company:picked.id===companyId?all[0].id:picked.id});
  expect(card(elsewhere.result).company).toBe(companyId);
 },300_000);
});

describe('e742b5d2: the rounding-method save at group scale',()=>{
 it('writes one company in a bounded number of reads for every scope, keeps the frame, and refuses another company',async()=>{
  const scopes:{persona:Persona;scope:Scope}[]=[{persona:'group',scope:'all'},{persona:'group',scope:'one'},{persona:'multi',scope:'all'},{persona:'single',scope:'all'}];
  // One unmeasured save first.
  state.session=personaCtx('group');state.cookies={};
  await setEpfRoundingAction(form({companyId,epfRateRounding:'table'}));
  const saves:Record<string,Awaited<ReturnType<typeof measure>>>={};
  let value:'table'|'next_ringgit'='table';
  for(const {persona,scope} of scopes){
   value=value==='table'?'next_ringgit':'table';
   const k=`${persona}|${scope}`;
   saves[k]=await measure('setEpfRoundingAction','save',persona,scope,()=>setEpfRoundingAction(form({companyId,epfRateRounding:value})));
   expect(saves[k].result,k).toEqual({navigate:`/payroll/configuration/epf?company=${companyId}&toast=${encodeURIComponent('payroll.config.epfRoundingSaved')}`});
   expect(await stored(companyId),k).toBe(value);
  }
  noWider(saves['group|all'],saves['group|one']);
  noWider(saves['multi|all'],saves['single|all']);
  expect(cache.revalidatePath).not.toHaveBeenCalled();

  // Another company: the single-company administrator is refused and nothing is written.
  const other=fixture.companyIds.find(id=>id!==companyId)!;
  const before=await stored(other);
  state.session=personaCtx('single');state.cookies={};
  expect(await setEpfRoundingAction(form({companyId:other,epfRateRounding:before==='next_ringgit'?'table':'next_ringgit'})))
   .toEqual({navigate:`/payroll/configuration/epf?company=${other}&error=${encodeURIComponent('payroll.config.epfRoundingErrorForbidden')}`});
  expect(await stored(other)).toBe(before);
  // An unknown method is refused before any write.
  state.session=personaCtx('group');
  expect(await setEpfRoundingAction(form({companyId,epfRateRounding:'nearest'})))
   .toEqual({navigate:`/payroll/configuration/epf?company=${companyId}&error=${encodeURIComponent('payroll.config.epfRoundingErrorInvalid')}`});
  expect(await stored(companyId)).toBe(value);
 },300_000);
});
