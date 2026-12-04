/** Board bdaae643 — read budgets for the Organization page's Business Unit screens and commands (ADR 0181 read budgets;
 * docs/SCALE-AND-RELEASE-RULES.md: no per-company loop in a request, reads never take the exclusive Access lock).
 *
 * Measured with the application pool's statement observer (test/helpers/statement-observer.ts):
 *  - the Organization list (app/admin/organization/page.tsx): its statement and transaction counts are the SAME for 3
 *    and for 30 companies — the Business Unit facts, the choices and the waiting-for-my-check banner are one set-based
 *    statement each, whatever the number of companies;
 *  - the check page (app/admin/organization/business-unit-changes/[batchId]/page.tsx) for the checker;
 *  - every command of app/admin/organization/business-unit-actions.ts (previewBusinessUnitChangeAction — also the same
 *    count for 1 and 3 companies —, previewBusinessUnitImportAction, requestBusinessUnitChangeAction,
 *    decideBusinessUnitChangeAction, withdrawBusinessUnitChangeAction, startBusinessUnitRetagAction) and the General
 *    tab's display group card, app/admin/actions.ts setCompanyDisplayGroupAction.
 * Every measurement is printed as one `BU_BUDGET {json}` line.
 *
 * ⚠️ THE BUDGETS BELOW ARE INITIAL CEILINGS, set generously before the first CI measurement. Tighten each one to the
 * measured value from the first alpha-focused-checks run (BU_BUDGET lines); after that, budgets only go down.
 * Fictional data only. */
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown}));
vi.mock('next/headers',()=>({
 headers:async()=>new Headers({'x-pathname':'/admin/organization'}),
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
 permanentRedirect:vi.fn((url:string)=>{throw Object.assign(new Error(`NEXT_REDIRECT ${url}`),{digest:`NEXT_REDIRECT;replace;${url}`});}),
 notFound:vi.fn(()=>{throw Object.assign(new Error('NEXT_NOT_FOUND'),{digest:'NEXT_HTTP_ERROR_FALLBACK;404'});})}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));

import type {SessionContext} from '../db/client';
import OrganizationPage from '../app/admin/organization/page';
import BusinessUnitChangePage from '../app/admin/organization/business-unit-changes/[batchId]/page';
import {decideBusinessUnitChangeAction,previewBusinessUnitChangeAction,previewBusinessUnitImportAction,requestBusinessUnitChangeAction,
 startBusinessUnitRetagAction,withdrawBusinessUnitChangeAction} from '../app/admin/organization/business-unit-actions';
import {setCompanyDisplayGroupAction} from '../app/admin/actions';
import {createBusinessUnit} from '../core/admin';
import {businessUnitBatch,businessUnitListFacts,requestBusinessUnitChange} from '../core/company-business-unit';
import {setLabelGlobal} from '../core/system-labels';
import {BUSINESS_UNIT_IMPORT_HEADERS,BUSINESS_UNIT_IMPORT_SHEET} from '../lib/business-unit-import';
import {todayInKualaLumpur} from '../lib/hr-date';
import {buildXlsx} from '../lib/spreadsheet';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {drainBusinessUnitRetag,publishBusinessUnits} from './helpers/company-business-unit-fixture';
import {observeStatements} from './helpers/statement-observer';

type Key='listPage'|'batchPage'|'previewBusinessUnitChangeAction'|'previewBusinessUnitImportAction'|'requestBusinessUnitChangeAction'
 |'decideBusinessUnitChangeAction'|'withdrawBusinessUnitChangeAction'|'startBusinessUnitRetagAction'|'setCompanyDisplayGroupAction';
/** Initial ceilings (transactions, statements) — see the header: tighten to the first CI measurement. */
const BUDGETS:Record<Key,{transactions:number;statements:number}>={
 listPage:{transactions:12,statements:60},
 batchPage:{transactions:4,statements:16},
 previewBusinessUnitChangeAction:{transactions:3,statements:8},
 previewBusinessUnitImportAction:{transactions:3,statements:8},
 requestBusinessUnitChangeAction:{transactions:8,statements:80},
 decideBusinessUnitChangeAction:{transactions:10,statements:120},
 withdrawBusinessUnitChangeAction:{transactions:3,statements:10},
 startBusinessUnitRetagAction:{transactions:6,statements:60},
 setCompanyDisplayGroupAction:{transactions:4,statements:30},
};

let b:Base,admin:SessionContext,checker:SessionContext,unitA:string,unitB:string;
const companies:string[]=[];
const measured:Record<string,unknown>={};
const today=()=>todayInKualaLumpur();

async function globalUnit(code:string,name:string){const row=await createBusinessUnit(adminCtx(b),{companyId:b.companyId,code,name});await setLabelGlobal(adminCtx(b),{kind:'business_unit',labelId:row.id,isGlobal:true});return row.id;}
async function addCompanies(count:number,prefix:string){
 const rows=await owner.client<{id:string}[]>`insert into company(tenant_id,legal_name,company_label)
  select ${b.tenantId}::uuid,${prefix}||' Fictional Sdn Bhd '||g,${prefix}||g from generate_series(1,${count}) g returning id`;
 return rows.map(row=>row.id);
}
/** Run `work` as `who`, capture its statements, print one BU_BUDGET line and hold it to the budget. */
async function measure<T>(key:Key,label:string,who:SessionContext,work:()=>Promise<T>){
 state.session=who;
 const observed=await observeStatements(work);
 const row={key,label,transactions:observed.transactions,statements:observed.statements.length,ms:Math.round(observed.ms)};
 console.log('BU_BUDGET '+JSON.stringify(row));
 measured[`${key}|${label}`]=row;
 expect(row.transactions,`${key} ${label} transactions`).toBeGreaterThan(0);
 expect(row.transactions,`${key} ${label} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
 expect(row.statements,`${key} ${label} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
 return {...observed,row};
}
/** A redirecting action throws NEXT_REDIRECT; return where it went. */
async function redirected(work:()=>Promise<unknown>){
 try{await work();}catch(error){const digest=(error as {digest?:string}).digest??'';if(digest.startsWith('NEXT_REDIRECT;'))return digest.split(';')[2];throw error;}
 throw new Error('The action did not redirect.');
}
const form=(fields:Record<string,string>)=>{const data=new FormData();for(const [k,v] of Object.entries(fields))data.set(k,v);return data;};

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 admin=adminCtx(b);
 checker={...adminCtx(b),userId:await createAppUser(b.tenantId,null,'hr_admin')};
 unitA=await globalUnit('FIC-A','Fictional Unit Alpha');unitB=await globalUnit('FIC-B','Fictional Unit Beta');
 await owner.client`update company set company_label='FIC0' where id=${b.companyId}::uuid`;
 companies.push(b.companyId,...await addCompanies(2,'FIC'));
 // Business Units switched on: the first change covers every active company (the legacy footprint).
 await publishBusinessUnits(admin,checker,{effectiveOn:'2024-01-01',changes:companies.map(companyId=>({companyId,businessUnitId:unitA}))});
},600_000);
afterAll(async()=>{console.log('BU_BUDGET_SUMMARY '+JSON.stringify(measured));await closeAll();});

describe('bdaae643: the Organization list reads Business Units set-based',()=>{
 it('costs the same statements for 3 and for 30 companies, with a change waiting for the checker',async()=>{
  const waiting=await requestBusinessUnitChange(admin,{lines:[{companyId:companies[1],businessUnitId:unitB,effectiveOn:'2090-01-01'}],reason:'Fictional waiting change',source:'single'});
  const render=()=>OrganizationPage({searchParams:Promise.resolve({})});
  state.session=checker;await render();
  const three=await measure('listPage','3 companies',checker,render);
  await addCompanies(27,'FICX');
  expect((await businessUnitListFacts(admin,companies)).size).toBe(3);
  const thirty=await measure('listPage','30 companies',checker,render);
  expect(thirty.row.statements,'statements do not grow with the number of companies').toBe(three.row.statements);
  expect(thirty.row.transactions,'transactions do not grow with the number of companies').toBe(three.row.transactions);
  // The filters narrow the same reads: no extra statement for ?unmapped=1 or ?bu=.
  const unmapped=await measure('listPage','unmapped only',checker,()=>OrganizationPage({searchParams:Promise.resolve({unmapped:'1'})}));
  expect(unmapped.row.statements).toBe(three.row.statements);
  // The check page for the checker.
  const page=await measure('batchPage','checker',checker,()=>BusinessUnitChangePage({params:Promise.resolve({batchId:waiting}),searchParams:Promise.resolve({})}));
  expect(page.result).toBeTruthy();
  expect((await businessUnitBatch(checker,waiting))?.canDecide).toBe(true);
  // The doer withdraws it.
  const withdrawn=await measure('withdrawBusinessUnitChangeAction','doer',admin,()=>redirected(()=>withdrawBusinessUnitChangeAction(form({batchId:waiting}))));
  expect(withdrawn.result).toContain('done=withdrawn');
 },300_000);
});

describe('bdaae643: the Business Unit commands',()=>{
 it('previews 1 and 3 companies with the same statements, and an uploaded template in one preview',async()=>{
  const lines=(ids:readonly string[])=>ids.map(companyId=>({companyId,businessUnitId:unitB,effectiveOn:today()}));
  const one=await measure('previewBusinessUnitChangeAction','1 company',admin,()=>previewBusinessUnitChangeAction({lines:lines(companies.slice(0,1))}));
  const three=await measure('previewBusinessUnitChangeAction','3 companies',admin,()=>previewBusinessUnitChangeAction({lines:lines(companies)}));
  expect(one.result).toMatchObject({ok:true});expect(three.result).toMatchObject({ok:true});
  expect(three.row.statements).toBe(one.row.statements);
  const bytes=await buildXlsx([...BUSINESS_UNIT_IMPORT_HEADERS],[['FIC0','Fictional','FIC-B',today()],['FIC1','Fictional','FIC-B','2027-02-30'],['NOPE','Fictional','FIC-B',today()]],{sheetName:BUSINESS_UNIT_IMPORT_SHEET,textColumns:[0,2,3]});
  const file=new File([Buffer.from(bytes)],'business-units.xlsx',{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
  const data=new FormData();data.set('file',file);
  const imported=await measure('previewBusinessUnitImportAction','3 rows',admin,()=>previewBusinessUnitImportAction(data));
  expect(imported.result).toMatchObject({ok:true});
  const statuses=(imported.result as {ok:true;lines:{row:number;status:string}[]}).lines.map(line=>[line.row,line.status]);
  expect(statuses).toEqual([[2,'change'],[3,'invalid-date'],[4,'unknown-company']]);
 },300_000);

 it('requests, confirms, starts the tagging again and saves the display group within budget',async()=>{
  const requested=await measure('requestBusinessUnitChangeAction','1 company',admin,()=>requestBusinessUnitChangeAction({lines:[{companyId:companies[2],businessUnitId:unitB,effectiveOn:today()}],reason:'Fictional move to Beta',source:'single'}));
  expect(requested.result).toMatchObject({ok:true});
  const batchId=(requested.result as {ok:true;batchId:string}).batchId;
  const decided=await measure('decideBusinessUnitChangeAction','HR checker confirms',checker,()=>redirected(()=>decideBusinessUnitChangeAction(form({batchId,decision:'confirm',note:'Checked the fictional change'}))));
  expect(decided.result).toContain('done=confirmed');
  await drainBusinessUnitRetag();
  const restarted=await measure('startBusinessUnitRetagAction','HR Admin',admin,()=>redirected(()=>startBusinessUnitRetagAction(form({batchId}))));
  expect(restarted.result).toContain('done=started');
  await drainBusinessUnitRetag();
  const [{parent}]=await owner.client<{parent:string|null}[]>`select parent_company_id::text as parent from company where id=${companies[2]}::uuid`;
  const saved=await measure('setCompanyDisplayGroupAction','no display group',admin,()=>redirected(()=>setCompanyDisplayGroupAction(form({companyId:companies[2],displayGroupingMethod:'none',parentCompanyId:randomUUID()}))));
  expect(saved.result).toContain(`/admin/organization/${companies[2]}`);
  const [{parent:after}]=await owner.client<{parent:string|null}[]>`select parent_company_id::text as parent from company where id=${companies[2]}::uuid`;
  expect(after,'the posted parent is ignored').toBe(parent);
 },300_000);
});
