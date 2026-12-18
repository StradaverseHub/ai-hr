/** Board 2b4ef17c — Payroll Policies: Create and Edit on their own pages, the list with a compact search row
 * (ADR 0181 read budgets for the two new pages; FUTURE-BUILD-CONTRACT "Database read cost").
 *
 * Rendered as a server render runs the pages, against the real test database, for a group administrator:
 *  - Create (new/page.tsx) hands the SAME nine-step wizard a create form over the companies in the current scope;
 *  - Edit ([id]/edit/page.tsx) loads the chosen policy by its id and prefills the wizard from the stored row;
 *    a malformed id, an unknown id, and a policy whose company is outside the current company scope are "not found";
 *    someone who is not an administrator is sent away before anything is read;
 *  - the list links Create and Edit to those pages, forwards the old ?new=1 / ?edit=<id> addresses, no longer
 *    renders the wizard, and searches/filters exactly as before (name, code, description; type; status);
 *  - a refused Create/Edit save RETURNS its message and writes nothing (the page keeps the typed form); a successful
 *    one returns to the list with the confirmation; Edit updates the chosen row only and never inserts;
 *  - transactions and statements of both pages stay within BUDGETS (printed as POLICY_PAGES_BUDGET lines).
 * All names are invented. */
import {randomUUID} from 'node:crypto';
import {eq} from 'drizzle-orm';
import {isValidElement,type ReactNode} from 'react';
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown,cookies:{} as Record<string,string>}));
vi.mock('next/headers',()=>({
 headers:async()=>new Headers({'x-pathname':'/admin/payroll-policy'}),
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
import PayrollPolicyPage from '../app/admin/payroll-policy/page';
import NewPayrollPolicyPage from '../app/admin/payroll-policy/new/page';
import EditPayrollPolicyPage from '../app/admin/payroll-policy/[id]/edit/page';
import {createPolicyAction,updatePolicyAction} from '../app/admin/payroll-policy/actions';
import {PolicyWizard} from '../app/admin/payroll-policy/policy-wizard';
import {SectionHeader} from '../components/ui';
import {createPolicy,getPolicy,listPolicies} from '../core/payroll-policy';
import {closeAll,entitledCtx,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {observeStatements} from './helpers/statement-observer';

type Key='newPage'|'editPage';
/** Budgets (transactions, statements). Budgets only go down. Measured on the CI runner (alpha-focused-checks run
 * 50229938163): Create 3 transactions and 6 statements, Edit 4 and 8 (the policy read by id is one more). */
const BUDGETS:Record<Key,{transactions:number;statements:number}>={
 newPage:{transactions:3,statements:6},
 editPage:{transactions:4,statements:8},
};

let b:Base,admin:SessionContext,companyB:string;
let monthly:string,daily:string,other:string;

beforeAll(migrateTestDb);
beforeEach(async()=>{
 await resetDb();b=await seedBase();
 [{id:companyB}]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'Fictional Branch Sdn Bhd'}).returning({id:schema.company.id});
 admin={...(await entitledCtx(b)),grants:[{role:'hr_admin',companyId:null}]};
 state.session=admin;state.cookies={};
 monthly=(await createPolicy(admin,{companyId:b.companyId,name:'Fictional Standard Monthly',code:'FIC-MTH',description:'Head office',policyType:'monthly',
  config:{negativeNet:'set_zero'} as schema.PayrollPolicyConfig})).id;
 daily=(await createPolicy(admin,{companyId:b.companyId,name:'Fictional Site Daily',code:'FIC-DAY',policyType:'daily',payRule:{kind:'per_day',rate:120},status:'draft'})).id;
 other=(await createPolicy(admin,{companyId:companyB,name:'Fictional Branch Monthly',policyType:'monthly'})).id;
});
afterAll(closeAll);

async function measure<T>(key:Key,work:()=>Promise<T>){
 const {result,statements,transactions}=await observeStatements(work);
 console.log('POLICY_PAGES_BUDGET '+JSON.stringify({key,transactions,statements:statements.length}));
 expect(transactions,`${key} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
 expect(statements.length,`${key} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
 return result;
}

/** Every React element in a server page's returned tree (props.children walked; components are not called). */
function elements(node:ReactNode,out:{type:unknown;props:Record<string,unknown>}[]=[]){
 if(Array.isArray(node)){for(const child of node)elements(child,out);return out;}
 if(!isValidElement(node))return out;
 const el=node as unknown as {type:unknown;props:Record<string,unknown>};
 out.push(el);
 for(const value of Object.values(el.props))if(Array.isArray(value)||isValidElement(value))elements(value as ReactNode,out);
 return out;
}
const wizardOf=(tree:ReactNode)=>elements(tree).filter(el=>el.type===PolicyWizard).map(el=>el.props);
const hrefs=(tree:ReactNode)=>elements(tree).map(el=>el.props.href).filter((h):h is string=>typeof h==='string');
const backOf=(tree:ReactNode)=>(elements(tree).find(el=>el.props.back)?.props.back as {href?:string}|undefined)?.href;
const listCount=(tree:ReactNode)=>elements(tree).find(el=>el.type===SectionHeader)?.props.count;
const thrown=async(work:()=>Promise<unknown>)=>{try{await work();}catch(e){return (e as Error).message;}return 'no throw';};
const editPage=(id:string)=>EditPayrollPolicyPage({params:Promise.resolve({id})});
const list=(sp:Record<string,string>={})=>PayrollPolicyPage({searchParams:Promise.resolve(sp)});
const form=(fields:Record<string,string>)=>{const fd=new FormData();for(const [k,v] of Object.entries(fields))fd.set(k,v);return fd;};
const policyCount=async()=>(await owner.db.select({id:schema.payrollPolicy.id}).from(schema.payrollPolicy).where(eq(schema.payrollPolicy.tenantId,b.tenantId))).length;

describe('2b4ef17c — Create page',()=>{
 it('renders the wizard in create mode over the companies in scope, within its read budget',async()=>{
  const tree=await measure('newPage',()=>NewPayrollPolicyPage());
  const [wizard]=wizardOf(tree);
  expect(wizard,'the Create page renders the policy wizard').toBeDefined();
  expect(wizard.mode).toBe('create');
  expect(wizard.editing).toBeNull();
  expect((wizard.companies as {id:string}[]).map(c=>c.id).sort()).toEqual([b.companyId,companyB].sort());
  expect(wizard.cancelHref).toBe('/admin/payroll-policy');
  expect(backOf(tree)).toBe('/admin/payroll-policy');
 });
 it('offers only the companies in the current company scope',async()=>{
  state.cookies.company_scope=companyB;
  const [wizard]=wizardOf(await NewPayrollPolicyPage());
  expect((wizard.companies as {id:string}[]).map(c=>c.id)).toEqual([companyB]);
 });
 it('sends someone who is not an administrator away before reading anything',async()=>{
  state.session={...admin,roles:['employee'],grants:[]};
  expect(await thrown(()=>NewPayrollPolicyPage())).toBe('NEXT_REDIRECT /');
 });
});

describe('2b4ef17c — Edit page',()=>{
 it('loads the chosen policy by id and prefills the wizard from the stored row, within its read budget',async()=>{
  const tree=await measure('editPage',()=>editPage(daily));
  const [wizard]=wizardOf(tree);
  expect(wizard.mode).toBe('edit');
  expect(backOf(tree)).toBe('/admin/payroll-policy');
  const stored=await getPolicy(admin,daily);
  expect(stored?.name).toBe('Fictional Site Daily');
  expect(wizard.editing).toEqual({id:daily,name:stored!.name,code:'FIC-DAY',description:null,policyType:'daily',status:'draft',
   payRule:stored!.payRule,config:stored!.config??null});
  expect((wizard.editing as {payRule:{rate:number}}).payRule.rate).toBe(120);
  // A second policy opens with its own values (not the first one's).
  const [second]=wizardOf(await editPage(monthly));
  expect((second.editing as {name:string;config:unknown}).name).toBe('Fictional Standard Monthly');
  expect((second.editing as {config:{negativeNet?:string}}).config.negativeNet).toBe('set_zero');
 });
 it('is not found for a malformed id, an unknown id, and a policy outside the current company scope',async()=>{
  expect(await thrown(()=>editPage('not-a-policy'))).toBe('NEXT_NOT_FOUND');
  expect(await thrown(()=>editPage(randomUUID()))).toBe('NEXT_NOT_FOUND');
  state.cookies.company_scope=companyB;
  expect(await thrown(()=>editPage(monthly))).toBe('NEXT_NOT_FOUND');
  // Non-vacuous: the same administrator sees it with that company in scope.
  expect(wizardOf(await editPage(other))).toHaveLength(1);
 });
 it('sends someone who is not an administrator away',async()=>{
  state.session={...admin,roles:['employee'],grants:[]};
  expect(await thrown(()=>editPage(monthly))).toBe('NEXT_REDIRECT /');
 });
});

describe('2b4ef17c — the list',()=>{
 it('links Create and Edit to their own pages and no longer renders the wizard',async()=>{
  const tree=await list();
  expect(wizardOf(tree)).toEqual([]);
  const links=hrefs(tree);
  expect(links).toContain('/admin/payroll-policy/new');
  for(const id of [monthly,daily,other])expect(links).toContain(`/admin/payroll-policy/${id}/edit`);
  expect(links.some(h=>h.includes('?edit=')||h.includes('?new='))).toBe(false);
 });
 it('forwards the old ?new=1 and ?edit=<id> addresses to the new pages',async()=>{
  expect(await thrown(()=>list({new:'1'}))).toBe('NEXT_REDIRECT /admin/payroll-policy/new');
  expect(await thrown(()=>list({edit:monthly}))).toBe(`NEXT_REDIRECT /admin/payroll-policy/${monthly}/edit`);
 });
 it('searches and filters exactly as before: name, code and description; type; status',async()=>{
  expect(listCount(await list())).toBe(3);
  expect(listCount(await list({q:'fic-day'}))).toBe(1); // code
  expect(listCount(await list({q:'head office'}))).toBe(1); // description
  expect(listCount(await list({q:'monthly'}))).toBe(2); // name
  expect(listCount(await list({type:'daily'}))).toBe(1);
  expect(listCount(await list({status:'draft'}))).toBe(1);
  expect(listCount(await list({q:'monthly',status:'draft'}))).toBe(0);
 });
});

describe('2b4ef17c — saving from the Create / Edit pages',()=>{
 it('a refused create returns its message and writes nothing',async()=>{
  const before=await policyCount();
  const result=await createPolicyAction(null,form({companyId:b.companyId,name:'Fictional Standard Monthly',policyType:'monthly',intent:'save'}));
  expect(result).toEqual({ok:false,error:'payrollPolicy.errors.duplicateName'});
  expect(await policyCount()).toBe(before);
 });
 it('a successful create returns to the list with the confirmation and adds exactly one policy',async()=>{
  const before=await policyCount();
  expect(await thrown(()=>createPolicyAction(null,form({companyId:companyB,name:'Fictional New Hourly',policyType:'hourly',hourlyRate:'25',intent:'save'}))))
   .toBe(`NEXT_REDIRECT /admin/payroll-policy?toast=${encodeURIComponent('payrollPolicy.toasts.saved')}`);
  expect(await policyCount()).toBe(before+1);
  expect((await listPolicies(admin)).some(p=>p.name==='Fictional New Hourly'&&p.companyId===companyB)).toBe(true);
 });
 it('an edit updates the chosen policy only, never inserts, and returns to the list',async()=>{
  const before=await listPolicies(admin);
  expect(await thrown(()=>updatePolicyAction(null,form({id:monthly,name:'Fictional Renamed Monthly',code:'FIC-MTH',policyType:'monthly',status:'active',intent:'save'}))))
   .toBe(`NEXT_REDIRECT /admin/payroll-policy?toast=${encodeURIComponent('payrollPolicy.toasts.saved')}`);
  const after=await listPolicies(admin);
  expect(after).toHaveLength(before.length);
  expect(after.find(p=>p.id===monthly)?.name).toBe('Fictional Renamed Monthly');
  for(const id of [daily,other]){
   const was=before.find(p=>p.id===id)!,now=after.find(p=>p.id===id)!;
   expect({name:now.name,code:now.code,status:now.status,config:now.config,payRule:now.payRule,updatedAt:now.updatedAt})
    .toEqual({name:was.name,code:was.code,status:was.status,config:was.config,payRule:was.payRule,updatedAt:was.updatedAt});
  }
 });
 it('a refused edit returns its message and leaves the stored policy unchanged',async()=>{
  const was=await getPolicy(admin,monthly);
  const result=await updatePolicyAction(null,form({id:monthly,name:'Fictional Site Daily',policyType:'monthly',intent:'save'}));
  expect(result).toEqual({ok:false,error:'payrollPolicy.errors.duplicateName'});
  expect((await getPolicy(admin,monthly))?.name).toBe(was?.name);
 });
});
