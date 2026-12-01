/** Board 6bffcfc9 — THE BORANG A / BBCD DETAIL LISTING AT THE SHAPE OF A REAL GROUP (docs/SCALE-AND-RELEASE-RULES.md rules
 * 2 and 3; docs/architecture/FUTURE-BUILD-CONTRACT.md "Lists page by key"; ADR 0181 read budgets).
 *
 * On the fictional 71-company / 1,000-employment group fixture (test/helpers/ai-centre-scale-fixture.ts), the largest
 * company's July 2026 payroll gets payslips for every one of its employments — EPF on most, none on some (left off the
 * form), no recorded wage basis on some, and a second (bonus) run for a quarter of them, an eighth of whom it charges
 * on a different EPF wage (the month's runs then disagree). The fixture's own statutory gaps (no member number, an
 * `EPF…` member number the upload file cannot carry, no IC, a blank IC) are kept, and every third person is given a
 * digits-only member number so some rows are Ready. All names and numbers are invented.
 *
 * It proves, against the form's own read (`reportPreview` → `borangAFrom`, the previous and only reader of these rows):
 *  - EQUIVALENCE: the union of every keyset page of the listing equals the form's rows — the same employments, in the
 *    same order, with the same Employee ID, member number, identity number, wage, employer and employee figures — and
 *    the listing's exact totals equal the form's Bil Pekerja and its employer and employee totals; for the whole month
 *    and for one payroll cycle (run 2);
 *  - the quick filters partition the form exactly as the preview's validation panel does (Must fix / Check / Ready from
 *    kwspValidationRows over the loader's own lists), and "Not on this form" is exactly the read's `leftOff`, even when
 *    the SQL candidates are a superset (multi-run month) and pages come back short;
 *  - search covers the whole selection (a row on the last page is found by Employee ID, member number and name);
 *  - paging backwards returns the page before;
 *  - READ BUDGET: the two listing pages render as one server render each with a bounded number of transactions and
 *    statements, and "All companies" costs no more than one company (no per-company loop);
 *  - an administrator of another company is sent to the criteria step, never shown this company's people. */
import {randomUUID} from 'node:crypto';
import {createElement} from 'react';
import {and,eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown,cookies:{} as Record<string,string>}));
vi.mock('next/headers',()=>({
 headers:async()=>new Headers({'x-pathname':'/payroll/borang-a/listing'}),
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
import BorangAListingPage from '../app/payroll/borang-a/listing/page';
import BorangBbcdListingPage from '../app/payroll/borang-bbcd/listing/page';
import {reportListing,reportPreview} from '../core/reporting';
import {setCompanyStatutoryMY} from '../localization/my/company-statutory';
import {borangAFrom} from '../lib/borang-a';
import {borangAFileReadiness} from '../lib/kwsp-borang-a-file';
import {kwspValidationRows} from '../lib/kwsp-validation';
import type {ReportListingRow} from '../localization/country-pack';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {observeStatements} from './helpers/statement-observer';
import {serverTreeSnapshot} from './helpers/server-tree-snapshot';

const PERIOD='2026-07';
type Key='borangA'|'bbcd';
/** Recorded budgets: the largest (transactions, statements) measured over every persona and scope below. Budgets only
 * go down; raising one needs an ADR note (ADR 0181). */
const BUDGETS:Record<Key,{transactions:number;statements:number}>={
 // Measured on the CI runner (alpha-focused-checks run 46579967128), the same for every persona, scope, filter and
 // search: 5 transactions and 17 statements (an out-of-scope administrator: 2 and 5, redirected before any read).
 borangA:{transactions:5,statements:17},
 bbcd:{transactions:5,statements:17},
};
let b:Base,fixture:ScaleFixture,companyId:string,ctx:SessionContext;
const measured:Record<string,{transactions:number;statements:number}>={};
const staffN=new Map<string,number>();

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 await setModule(b.tenantId,'payroll','active');
 await setModule(b.tenantId,'multi_cycle_payroll','active');
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 companyId=b.companyId;
 ctx=adminCtx(b);
 await setCompanyStatutoryMY(ctx,{companyId,epfEmployerNo:'019632261'});
 const [run1]=await owner.db.select({id:schema.payrollBatch.id,payPeriodId:schema.payrollBatch.payPeriodId}).from(schema.payrollBatch)
  .where(and(eq(schema.payrollBatch.companyId,companyId),eq(schema.payrollBatch.payPeriod,PERIOD),eq(schema.payrollBatch.runSeq,1)));
 expect(run1,'the fixture holds a processed July run for the largest company').toBeTruthy();
 const staff=await owner.db.select({id:schema.employment.id,code:schema.employment.employeeCode,personId:schema.employment.personId}).from(schema.employment)
  .where(and(eq(schema.employment.companyId,companyId),sql`${schema.employment.employeeCode} ~ '^FX-[0-9]{4}$'`));
 for(const s of staff)staffN.set(s.id,Number(String(s.code).slice(3)));
 expect(staff.length,'the largest company is large enough to page').toBeGreaterThan(80);
 // Every third person gets a member number the upload file can carry, so some rows are Ready.
 await owner.db.execute(sql`update employee_statutory_my s set epf_number = lpad((10000000 + substr(e.employee_code, 4)::int)::text, 8, '0')
  from employment e where e.person_id = s.person_id and e.company_id = ${companyId}::uuid and e.employee_code ~ '^FX-[0-9]{4}$'
  and substr(e.employee_code, 4)::int % 3 = 0`);
 const stat=(n:number,extra:Record<string,unknown>={})=>{
  const wage=2500+(n%40)*100;
  if(n%10===0)return {epfEmployer:0,epfEmployee:0,version:'fx',bases:{epf:wage,epfAdditional:0},...extra};
  const er=Math.round(wage*0.13),ee=Math.round(wage*0.11);
  if(n%13===0)return {epfEmployer:er,epfEmployee:ee,version:'fx',...extra};
  return {epfEmployer:er,epfEmployee:ee,version:'fx',bases:{epf:wage,epfAdditional:0},...extra};
 };
 const slip=(batchId:string,employmentId:string,statutory:Record<string,unknown>)=>({tenantId:b.tenantId,batchId,employmentId,basicSalary:'3000',grossPay:'3200',
  statutory,totalDeductions:'0',netPay:'3200',employerCost:'3200'});
 await owner.db.insert(schema.payslip).values(staff.map(s=>slip(run1.id,s.id,stat(staffN.get(s.id)!))));
 const [run2]=await owner.db.insert(schema.payrollBatch).values({tenantId:b.tenantId,companyId,payPeriodId:run1.payPeriodId,payPeriod:PERIOD,runSeq:2,runType:'bonus',
  batchDate:`${PERIOD}-28`,status:'processed',employeeCount:1} as never).returning({id:schema.payrollBatch.id});
 const bonus=staff.filter(s=>staffN.get(s.id)!%4===0&&staffN.get(s.id)!%10!==0);
 await owner.db.insert(schema.payslip).values(bonus.map(s=>{const n=staffN.get(s.id)!,wage=2500+(n%40)*100;
  return slip(run2.id,s.id,{epfEmployer:130,epfEmployee:110,version:'fx',bases:{epf:n%8===0?wage+100:wage,epfAdditional:1000}});}));
 await owner.db.execute(sql`analyze public.payslip, public.payroll_batch, public.employment, public.person, public.employee_statutory_my`);
},300_000);
afterAll(async()=>{console.log('KWSP_LISTING_BUDGET_SUMMARY '+JSON.stringify(measured));await closeAll();});

const PAGE={limit:25,size:25 as const,last:false,exactCount:false};
type Status='all'|'error'|'warning'|'ready'|'off';
/** Every page of the listing, by following Next exactly as the pager does (the read's cursor ids). */
async function allPages(p:{runSeqs?:number[];status?:Status;search?:string;limit?:number}){
 const PAGE_=p.limit?{...PAGE,limit:p.limit}:PAGE;
 const rows:ReportListingRow[]=[];let after:string|undefined;let pages=0;let short=0;let last;
 for(;;){
  const read=await reportListing(ctx,{companyId,reportId:'my.borang-a',periodKey:PERIOD,runSeqs:p.runSeqs,status:p.status,search:p.search,page:{...PAGE_,after}});
  rows.push(...read.rows);pages++;last=read;
  if(read.rows.length<PAGE_.limit&&read.hasNext)short++;
  const cursor=read.cursorIds??read.rows.map(r=>r.employmentId);
  if(!read.hasNext)break;
  after=cursor[cursor.length-1];
  expect(pages,'paging terminates').toBeLessThan(100);
 }
 return {rows,pages,short,totals:last!.totals};
}
/** The form, through its own read: rows in printed order, totals, and the preview's validation partition. */
async function theForm(runSeqs?:number[]){
 const r=await reportPreview(ctx,{companyId,reportId:'my.borang-a',periodKey:PERIOD,runSeqs});
 const form=borangAFrom({header:r.meta.formHeader,rows:r.rows});
 const rows=form.pages.flatMap(p=>p.rows);
 const v=kwspValidationRows({companyId,missing:r.readiness.map(m=>({...m,staffNo:m.staffNo??'',gaps:m.gaps??[]})),headerMissing:[],
  fileReadiness:borangAFileReadiness({employerRef:form.employerRef,rows:rows.map(x=>({...x,ic:x.icNumber}))}),leftOff:r.meta.leftOff,rows});
 const level=new Map<string,Status>(rows.map(x=>[x.employmentId,'ready']));
 for(const i of v.issues)if(i.employmentId)level.set(i.employmentId,i.level==='error'?'error':level.get(i.employmentId)==='error'?'error':'warning');
 return {r,form,rows,level,leftOff:r.meta.leftOff??[]};
}

describe('6bffcfc9: the Detail Listing pages the form in SQL and is the form',()=>{
 for(const [label,runSeqs] of [['whole month',undefined],['run 2 only',[2]]] as const){
  it(`${label}: every page together is the form, row for row, with the form's exact totals`,async()=>{
   const f=await theForm(runSeqs as number[]|undefined);
   expect(f.rows.length,'a non-trivial form').toBeGreaterThan(runSeqs?10:60);
   // Run 2 alone is ~20 people: five a page, so it pages too.
   const listed=await allPages({runSeqs:runSeqs as number[]|undefined,limit:runSeqs?5:undefined});
   expect(listed.pages).toBeGreaterThan(1);
   expect(listed.rows.map(x=>x.employmentId)).toEqual(f.rows.map(x=>x.employmentId));
   expect(new Set(listed.rows.map(x=>x.employmentId)).size,'no row twice').toBe(listed.rows.length);
   expect(listed.rows.map(x=>({id:x.employmentId,staffNo:x.staffNo,name:x.name,memberNo:x.values.memberNo,ic:x.values.ic,wage:x.values.wage,
    wageRecorded:x.values.wageRecorded==='yes',employer:x.values.employer,employee:x.values.employee})))
    .toEqual(f.rows.map(x=>({id:x.employmentId,staffNo:x.staffNo,name:x.name,memberNo:x.memberNo,ic:x.ic,wage:x.wage,wageRecorded:x.wageRecorded,
     employer:x.employer,employee:x.employee})));
   expect(listed.totals.employees).toBe(f.form.employees);
   expect(Math.round(listed.totals.employer*100)).toBe(Math.round(f.form.totalEmployer*100));
   expect(Math.round(listed.totals.employee*100)).toBe(Math.round(f.form.totalEmployee*100));
   expect(Math.round(listed.totals.total*100)).toBe(Math.round(f.form.totalContribution*100));
   expect(listed.totals.notOnForm).toBe(f.leftOff.length);
  },120_000);

  it(`${label}: the quick filters partition the form exactly as the validation panel does`,async()=>{
   const f=await theForm(runSeqs as number[]|undefined);
   for(const status of ['error','warning','ready'] as const){
    const listed=await allPages({runSeqs:runSeqs as number[]|undefined,status,limit:runSeqs?5:undefined});
    const expected=f.rows.filter(x=>f.level.get(x.employmentId)===status).map(x=>x.employmentId);
    expect(listed.rows.map(x=>x.employmentId),status).toEqual(expected);
    expect(listed.rows.every(x=>x.level===status),status).toBe(true);
    console.log('KWSP_LISTING_FILTER '+JSON.stringify({label,status,rows:listed.rows.length,pages:listed.pages,shortPages:listed.short}));
   }
   const off=await allPages({runSeqs:runSeqs as number[]|undefined,status:'off'});
   expect(off.rows.map(x=>x.employmentId).sort()).toEqual(f.leftOff.map(x=>x.employmentId).sort());
   expect(off.rows.every(x=>x.level==='off'&&Number(x.values.employer)===0&&Number(x.values.employee)===0)).toBe(true);
   if(!runSeqs){
    // The fixture really exercises all four statuses and both wage gaps.
    expect(f.rows.some(x=>f.level.get(x.employmentId)==='ready')).toBe(true);
    expect(f.rows.some(x=>f.level.get(x.employmentId)==='warning')).toBe(true);
    expect(f.r.readiness.some(m=>m.gaps?.some(g=>g.code==='epf_wage_inconsistent'))).toBe(true);
    expect(f.r.readiness.some(m=>m.gaps?.some(g=>g.code==='epf_wage_not_recorded'))).toBe(true);
    expect(f.leftOff.length).toBeGreaterThan(0);
   }
  },180_000);
 }

 it('searches the whole selection, not the page, and pages backwards to the page before',async()=>{
  const f=await theForm();
  const target=f.rows[f.rows.length-1];
  for(const term of [target.staffNo,target.name.slice(-9)]){
   const read=await reportListing(ctx,{companyId,reportId:'my.borang-a',periodKey:PERIOD,search:term,page:PAGE});
   expect(read.rows.map(x=>x.employmentId),term).toContain(target.employmentId);
   expect(read.total.count).toBeLessThan(f.rows.length);
  }
  const withMember=f.rows.filter(x=>/^\d+$/.test(x.memberNo)).at(-1)!;
  const byMember=await reportListing(ctx,{companyId,reportId:'my.borang-a',periodKey:PERIOD,search:withMember.memberNo,page:PAGE});
  expect(byMember.rows.map(x=>x.employmentId)).toContain(withMember.employmentId);
  // A pattern character is a literal, not a wildcard.
  const literal=await reportListing(ctx,{companyId,reportId:'my.borang-a',periodKey:PERIOD,search:'%',page:PAGE});
  expect(literal.rows).toEqual([]);
  // Next, then Previous, is the first page again.
  const first=await reportListing(ctx,{companyId,reportId:'my.borang-a',periodKey:PERIOD,page:PAGE});
  const second=await reportListing(ctx,{companyId,reportId:'my.borang-a',periodKey:PERIOD,page:{...PAGE,after:first.rows.at(-1)!.employmentId}});
  expect(second.rows[0].employmentId).toBe(f.rows[PAGE.limit].employmentId);
  const back=await reportListing(ctx,{companyId,reportId:'my.borang-a',periodKey:PERIOD,page:{...PAGE,before:second.rows[0].employmentId}});
  expect(back.rows.map(x=>x.employmentId)).toEqual(first.rows.map(x=>x.employmentId));
  expect(back.hasPrev).toBe(false);
  // A cursor that is not in the selection serves the first page.
  const stale=await reportListing(ctx,{companyId,reportId:'my.borang-a',periodKey:PERIOD,page:{...PAGE,after:randomUUID()}});
  expect(stale.anchorFound).toBe(false);
  expect(stale.rows.map(x=>x.employmentId)).toEqual(first.rows.map(x=>x.employmentId));
 },120_000);
});

describe('6bffcfc9: the listing pages, measured',()=>{
 type Persona='group'|'multi'|'single';
 const render=async(key:Key,persona:Persona,scope:'all'|'one',sp:Record<string,string|string[]>)=>{
  state.session={...fixture.personas[persona]};
  state.cookies=scope==='one'?{company_scope:companyId}:{};
  const Page=key==='borangA'?BorangAListingPage:BorangBbcdListingPage;
  const observed=await observeStatements(()=>serverTreeSnapshot(createElement(Page,{searchParams:Promise.resolve(sp)})).catch((error:unknown)=>{
   const digest=(error as {digest?:unknown})?.digest;if(typeof digest==='string'&&digest.startsWith('NEXT_'))return {redirect:digest};throw error;}));
  const row={key,persona,scope,q:Object.keys(sp).join('+'),transactions:observed.transactions,statements:observed.statements.length,ms:Math.round(observed.ms)};
  console.log('KWSP_LISTING_BUDGET '+JSON.stringify(row));
  return {...observed,row};
 };
 const within=(key:Key,row:{transactions:number;statements:number;persona:string;scope:string;q:string})=>{
  measured[`${key}|${row.persona}|${row.scope}|${row.q}`]={transactions:row.transactions,statements:row.statements};
  expect(row.transactions,`${key} ${row.persona} ${row.scope} transactions`).toBeGreaterThan(0);
  expect(row.transactions,`${key} ${row.persona} ${row.scope} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
  expect(row.statements,`${key} ${row.persona} ${row.scope} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
 };

 it('renders one keyset page of each listing within budget, and "All companies" costs no more than one company',async()=>{
  const sp={companyId,periodKey:PERIOD};
  // One unmeasured render first: process-level caches fill once.
  await render('borangA','group','all',sp);
  for(const key of ['borangA','bbcd'] as const){
   const all=await render(key,'group','all',sp),one=await render(key,'group','one',sp),multi=await render(key,'multi','all',sp);
   for(const r of [all,one,multi]){
    expect(JSON.stringify(r.result),`${key} ${r.row.persona} rendered rows`).toContain('data-listing-row');
    expect(JSON.stringify(r.result)).not.toContain('NEXT_REDIRECT');
    within(key,r.row);
   }
   expect(all.row.statements,'no per-company statements').toBeLessThanOrEqual(one.row.statements);
   expect(multi.row.statements,'71 grants cost what one company costs').toBeLessThanOrEqual(one.row.statements);
   // A filter, a search and a later page are the same statements, not more.
   const filtered=await render(key,'group','all',{...sp,status:'error',q:'Fictional'});
   within(key,filtered.row);
   expect(filtered.row.statements).toBeLessThanOrEqual(all.row.statements+1);
  }
 },300_000);

 it('sends an administrator of another company to the criteria step, with none of this company\'s people',async()=>{
  const r=await render('borangA','single','all',{companyId,periodKey:PERIOD});
  const text=JSON.stringify(r.result);
  expect(text).toContain('/payroll/statutory-forms/open?form=my.borang-a');
  expect(text).not.toContain('data-listing-row');
 },120_000);

 it('keeps the selection on Back and on every pager link',async()=>{
  const sp={companyId,periodKey:PERIOD,run:['1','2'],epfPeriod:'2026-09',code:'ABC'};
  const r=await render('borangA','group','all',sp);
  const text=JSON.stringify(r.result);
  expect(text).toContain(`/payroll/borang-a/preview?companyId=${companyId}&periodKey=${PERIOD}&run=1&run=2&epfPeriod=2026-09&code=ABC`);
  expect(text).toContain(`/payroll/borang-a/listing?companyId=${companyId}&periodKey=${PERIOD}&run=1&run=2&epfPeriod=2026-09&code=ABC`);
  const bbcd=JSON.stringify((await render('bbcd','group','all',sp)).result);
  expect(bbcd).toContain(`/payroll/borang-bbcd/preview?companyId=${companyId}&periodKey=${PERIOD}&run=1&run=2&epfPeriod=2026-09&code=ABC`);
 },120_000);
});
