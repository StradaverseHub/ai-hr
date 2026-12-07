/** Board bdaae643 revision 2 — read budgets for the restored Group structure commands (ADR 0181 read budgets;
 * docs/SCALE-AND-RELEASE-RULES.md: no per-company loop in a request, reads never take the exclusive Access lock).
 *
 * Measured with the application pool's statement observer (test/helpers/statement-observer.ts):
 *  - prepareOrganisationAction: the first dated mapping, prepared for 3 and for 30 companies (the same counts: the
 *    whole proposal is one SQL owner call);
 *  - decideOrganisationAction: the independent checker approves the exact digest (from <ActionNavigateForm>);
 *  - setCompanyParentAction: the company settings' Parent company, for a group administrator, and the refusal for an
 *    administrator of an unrelated company (the 2126 company policy; nothing changes).
 * processOrganisationAction is not measured here: its publication projects every employee of the frozen run inside the
 * request (the 2126 design this revision restores), so one fixed budget would hide that it grows with the run. It stays
 * on the unbudgeted list as before 8230 (open item in the board report).
 * Every measurement is printed as one `GS_BUDGET {json}` line. Budgets only go down.
 * Fictional data only. */
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown}));
vi.mock('next/headers',()=>({
 headers:async()=>new Headers({'x-pathname':'/admin/organization/organisation-tagging'}),
 cookies:async()=>({get:()=>undefined,getAll:()=>[],has:()=>false}),
}));
vi.mock('next-intl/server',()=>{
 const translator=(namespace?:string)=>{
  const t=(key:string,values?:Record<string,unknown>)=>`${namespace?namespace+'.':''}${key}${values?JSON.stringify(values):''}`;
  return Object.assign(t,{rich:t,markup:t,raw:(key:string)=>key,has:()=>true});
 };
 return {getLocale:async()=>'en',getTranslations:async(arg?:string|{namespace?:string})=>translator(typeof arg==='string'?arg:arg?.namespace),
  getFormatter:async()=>({dateTime:(value:Date)=>new Date(value).toISOString(),number:(value:number)=>String(value),list:(values:string[])=>values.join(', ')})};
});
vi.mock('next/cache',async importOriginal=>({...await importOriginal<typeof import('next/cache')>(),revalidatePath:vi.fn(),revalidateTag:vi.fn()}));
vi.mock('next/navigation',async importOriginal=>({...await importOriginal<typeof import('next/navigation')>(),
 redirect:vi.fn((url:string)=>{throw Object.assign(new Error(`NEXT_REDIRECT ${url}`),{digest:`NEXT_REDIRECT;replace;${url}`});}),
 notFound:vi.fn(()=>{throw Object.assign(new Error('NEXT_NOT_FOUND'),{digest:'NEXT_HTTP_ERROR_FALLBACK;404'});})}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));

import {eq} from 'drizzle-orm';
import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {decideOrganisationAction,prepareOrganisationAction} from '../app/admin/organization/organisation-tagging-actions';
import {setCompanyParentAction} from '../app/admin/actions';
import {createBusinessUnit} from '../core/admin';
import {companyOrganisationRunReport} from '../core/company-organisation';
import {hireEmployee} from '../core/org';
import {setLabelGlobal} from '../core/system-labels';
import {ACTION_NAVIGATION_FIELD} from '../lib/action-navigation';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {observeStatements} from './helpers/statement-observer';

type Key='prepareOrganisationAction'|'decideOrganisationAction'|'setCompanyParentAction'|'setCompanyParentActionRefused';
/** Budgets (transactions, statements): the values measured by alpha-focused-checks run 47742725885 (GS_BUDGET lines;
 * prepare reads the same 2 / 4 for 3 and for 30 companies). Budgets only go down. */
const BUDGETS:Record<Key,{transactions:number;statements:number}>={
 prepareOrganisationAction:{transactions:2,statements:4},
 decideOrganisationAction:{transactions:4,statements:8},
 setCompanyParentAction:{transactions:1,statements:7},
 setCompanyParentActionRefused:{transactions:1,statements:6},
};

let b:Base,admin:SessionContext,checker:SessionContext,unit:string;
const measured:Record<string,unknown>={};

async function addCompanies(count:number,prefix:string){
 const rows=await owner.db.insert(schema.company).values(Array.from({length:count},(_,i)=>({tenantId:b.tenantId,legalName:`${prefix} Fictional ${i+1} Sdn Bhd`}))).returning({id:schema.company.id});
 return rows.map(row=>row.id);
}
async function measure<T>(key:string,session:SessionContext,work:()=>Promise<T>){
 state.session=session;
 const {result,statements,transactions}=await observeStatements(()=>work().then(value=>({value,thrown:null as unknown}),(thrown:unknown)=>({value:null,thrown})));
 const row={key,transactions,statements:statements.length};
 console.log('GS_BUDGET '+JSON.stringify(row));measured[key]=row;
 return {...row,...result};
}
const redirectOf=(thrown:unknown)=>{const digest=(thrown as {digest?:string})?.digest??'';return digest.startsWith('NEXT_REDIRECT')?digest.split(';')[2]:null;};
function prepareForm(companyIds:readonly string[]){
 const form=new FormData();form.set('kind','mapping');form.set('effectiveOn','2024-01-01');
 for(const id of companyIds){form.append('companyId',id);form.set(`bu:${id}`,unit);form.set(`parent:${id}`,'');}
 return form;
}

beforeAll(async()=>{await migrateTestDb();},600_000);
afterAll(async()=>{console.log('GS_BUDGET_SUMMARY '+JSON.stringify(measured));await closeAll();});

describe('bdaae643 revision 2: restored Group structure command read budgets',()=>{
 it('prepares a first dated mapping in the same statements for 3 and for 30 companies',async()=>{
  const counts:{transactions:number;statements:number}[]=[];
  for(const total of [3,30]){
   await resetDb();b=await seedBase();admin=adminCtx(b);
   const row=await createBusinessUnit(admin,{companyId:b.companyId,code:'FIC-GS',name:'Fictional Group structure unit'});
   await setLabelGlobal(admin,{kind:'business_unit',labelId:row.id,isGlobal:true});unit=row.id;
   const ids=[b.companyId,...await addCompanies(total-1,`Budget${total}`)];
   await hireEmployee(admin,{person:{fullName:'Fictional Budget Employee',primaryEmail:`budget-${total}@group-structure.test`},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:'2024-01-01'});
   const out=await measure(`prepareOrganisationAction:${total}`,admin,()=>prepareOrganisationAction(prepareForm(ids)));
   // The action opens the frozen proposal for its checker.
   expect(redirectOf(out.thrown)).toMatch(/^\/admin\/organization\/organisation-tagging\?runId=[0-9a-f-]{36}$/);
   counts.push({transactions:out.transactions,statements:out.statements});
  }
  expect(counts[1]).toEqual(counts[0]);
  expect(counts[0].transactions).toBeLessThanOrEqual(BUDGETS.prepareOrganisationAction.transactions);
  expect(counts[0].statements).toBeLessThanOrEqual(BUDGETS.prepareOrganisationAction.statements);
 },600_000);

 it('approves the exact digest for the checker and returns the run address',async()=>{
  await resetDb();b=await seedBase();admin=adminCtx(b);checker={...adminCtx(b),userId:await createAppUser(b.tenantId,null,'hr_admin')};
  const row=await createBusinessUnit(admin,{companyId:b.companyId,code:'FIC-GS',name:'Fictional Group structure unit'});
  await setLabelGlobal(admin,{kind:'business_unit',labelId:row.id,isGlobal:true});unit=row.id;
  await hireEmployee(admin,{person:{fullName:'Fictional Budget Checker Case',primaryEmail:'budget-decide@group-structure.test'},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:'2024-01-01'});
  state.session=admin;
  const prepared=await prepareOrganisationAction(prepareForm([b.companyId])).then(()=>null,(thrown:unknown)=>redirectOf(thrown));
  const runId=new URL(prepared!,'http://in-app.invalid').searchParams.get('runId')!;
  const {run}=await companyOrganisationRunReport(checker,runId);
  const form=new FormData();form.set('runId',runId);form.set('digest',run.digest);form.set('decision','approve');form.set('reason','Checked the fictional dated mapping');
  form.set(ACTION_NAVIGATION_FIELD,'client');
  const out=await measure('decideOrganisationAction',checker,()=>decideOrganisationAction(form));
  expect(out.thrown).toBeNull();
  expect(out.value).toEqual({navigate:`/admin/organization/organisation-tagging?runId=${runId}`});
  expect((await companyOrganisationRunReport(admin,runId)).run.state).toBe('approved');
  expect(out.transactions).toBeLessThanOrEqual(BUDGETS.decideOrganisationAction.transactions);
  expect(out.statements).toBeLessThanOrEqual(BUDGETS.decideOrganisationAction.statements);
 },300_000);

 it('sets a parent company for a group administrator and refuses an unrelated company administrator',async()=>{
  await resetDb();b=await seedBase();admin=adminCtx(b);
  const [child,outside]=await addCompanies(2,'Parent');
  const outsideUser=await createAppUser(b.tenantId,null,'hr_admin');
  await owner.db.update(schema.roleAssignment).set({companyId:outside}).where(eq(schema.roleAssignment.appUserId,outsideUser));
  const outsideHr:SessionContext={...adminCtx(b),userId:outsideUser,grants:[{role:'hr_admin',companyId:outside}]};
  const parentOf=async()=>(await owner.db.select({parent:schema.company.parentCompanyId}).from(schema.company).where(eq(schema.company.id,child)))[0].parent;
  const form=()=>{const f=new FormData();f.set('companyId',child);f.set('parentCompanyId',b.companyId);f.set('tab','general');return f;};

  const refused=await measure('setCompanyParentActionRefused',outsideHr,()=>setCompanyParentAction(form()));
  expect(redirectOf(refused.thrown)).toMatch(new RegExp(`^/admin/organization/${child}\\?error=`));
  expect(await parentOf()).toBeNull();

  const saved=await measure('setCompanyParentAction',admin,()=>setCompanyParentAction(form()));
  expect(redirectOf(saved.thrown)).toMatch(new RegExp(`^/admin/organization/${child}\\?toast=`));
  expect(await parentOf()).toBe(b.companyId);
  for(const [key,out] of [['setCompanyParentAction',saved],['setCompanyParentActionRefused',refused]] as const){
   expect(out.transactions,key).toBeLessThanOrEqual(BUDGETS[key].transactions);
   expect(out.statements,key).toBeLessThanOrEqual(BUDGETS[key].statements);
  }
 },300_000);
});
