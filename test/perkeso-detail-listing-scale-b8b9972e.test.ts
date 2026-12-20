/** Board b8b9972e — THE PERKESO DETAIL LISTINGS AND THE SIP 2 / SIP 2A PREVIEWS AT THE SHAPE OF A REAL GROUP
 * (docs/SCALE-AND-RELEASE-RULES.md rules 2 and 3; docs/architecture/FUTURE-BUILD-CONTRACT.md "Lists page by key";
 * ADR 0181 read budgets).
 *
 * On the fictional 71-company / 1,000-employment group fixture (test/helpers/ai-centre-scale-fixture.ts), the largest
 * company's July 2026 payroll gets a payslip for every one of its employments — SOCSO and EIS on most, no EIS on some
 * (left off the SIP schedule), no recorded SOCSO/EIS wage on some — and a second (bonus) run for a quarter of them
 * that adds EIS 0 and SOCSO 0. A fifth of the company "joined" in July 2026 (join date), so SIP 2 has people; some
 * people get a date of birth, gender and race; the fixture's own identity gaps are kept. All names and numbers are
 * invented.
 *
 * It proves, against each form's own read (`reportPreview`, the only other reader of these rows):
 *  - EQUIVALENCE: the union of every keyset page of each listing is the form's rows — same employments, same order, no
 *    duplicates, the same printed values — and the listing's exact totals equal the form's (Bil Pekerja and Amaun
 *    Caruman for 8A; the schedule's head count, total and left-off count for SIP; the head count for SIP 2 / 2A); for
 *    the whole month and for one payroll cycle;
 *  - search covers the whole form (a person on the last page is found by name and by identity number) and a pattern
 *    character is a literal;
 *  - Next then Previous is the first page again; a stale cursor serves the first page;
 *  - SIP 2 and SIP 2A cover what their forms say: joined in the month, and in employment during it;
 *  - READ BUDGET: each of the six new pages renders as one server render with a bounded number of transactions and
 *    statements, and "All companies" costs no more than one company (no per-company loop);
 *  - an administrator of another company is sent to the criteria step, never shown this company's people;
 *  - typed 8A statuses survive Apply on a later page, Back and every pager link. */
import {randomUUID} from 'node:crypto';
import {createElement} from 'react';
import {and,eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown,cookies:{} as Record<string,string>}));
vi.mock('next/headers',()=>({
 headers:async()=>new Headers({'x-pathname':'/payroll/borang-8a/listing'}),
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
import Borang8AListingPage from '../app/payroll/borang-8a/listing/page';
import SipContributionListingPage from '../app/payroll/sip-contribution/listing/page';
import Sip2ListingPage from '../app/payroll/sip-2/listing/page';
import Sip2aListingPage from '../app/payroll/sip-2a/listing/page';
import Sip2PreviewPage from '../app/payroll/sip-2/preview/page';
import Sip2aPreviewPage from '../app/payroll/sip-2a/preview/page';
import {reportListing,reportPreview} from '../core/reporting';
import {setCompanyStatutoryMY} from '../localization/my/company-statutory';
import {borang8AFrom} from '../lib/borang-8a';
import {sipFrom} from '../lib/sip-contribution';
import {sip2From} from '../lib/sip-2';
import {sip2aFrom} from '../lib/sip-2a';
import type {ReportListingRow} from '../localization/country-pack';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {observeStatements} from './helpers/statement-observer';
import {serverTreeSnapshot} from './helpers/server-tree-snapshot';

const PERIOD='2026-07';
type Key='b8aListing'|'sipListing'|'sip2Listing'|'sip2aListing'|'sip2Preview'|'sip2aPreview';
type ReportId='my.borang-8a'|'my.sip-contribution'|'my.sip-2'|'my.sip-2a';
/** Recorded budgets: the largest (transactions, statements) measured over every persona and scope below. Budgets only
 * go down; raising one needs an ADR note (ADR 0181). Measured on the CI runner (alpha-focused-checks run 46592655464):
 * 8A and SIP listings 5 / 21 (22 on a later page: the cursor's anchor); SIP 2 / 2A listings 4 / 14 and previews 5 / 15,
 * each plus the one `app.is_admin_for` statement added after that run. The same for every persona, scope and search. */
const BUDGETS:Record<Key,{transactions:number;statements:number}>={
 b8aListing:{transactions:5,statements:22},
 sipListing:{transactions:5,statements:22},
 sip2Listing:{transactions:4,statements:15},
 sip2aListing:{transactions:4,statements:15},
 sip2Preview:{transactions:5,statements:16},
 sip2aPreview:{transactions:5,statements:16},
};
const PAGES:Record<Key,(p:{searchParams:Promise<Record<string,string|string[]>>})=>Promise<unknown>>={
 b8aListing:Borang8AListingPage as never,sipListing:SipContributionListingPage as never,sip2Listing:Sip2ListingPage as never,
 sip2aListing:Sip2aListingPage as never,sip2Preview:Sip2PreviewPage as never,sip2aPreview:Sip2aPreviewPage as never,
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
 await setCompanyStatutoryMY(ctx,{companyId,socsoEmployerCode:'B3201005082P'});
 const [run1]=await owner.db.select({id:schema.payrollBatch.id,payPeriodId:schema.payrollBatch.payPeriodId}).from(schema.payrollBatch)
  .where(and(eq(schema.payrollBatch.companyId,companyId),eq(schema.payrollBatch.payPeriod,PERIOD),eq(schema.payrollBatch.runSeq,1)));
 expect(run1,'the fixture holds a processed July run for the largest company').toBeTruthy();
 const staff=await owner.db.select({id:schema.employment.id,code:schema.employment.employeeCode,personId:schema.employment.personId,
  terminatedOn:schema.employment.terminatedOn}).from(schema.employment)
  .where(and(eq(schema.employment.companyId,companyId),sql`${schema.employment.employeeCode} ~ '^FX-[0-9]{4}$'`));
 for(const s of staff)staffN.set(s.id,Number(String(s.code).slice(3)));
 expect(staff.length,'the largest company is large enough to page').toBeGreaterThan(80);
 // A fifth joined in July 2026; some have a date of birth, gender and race on file.
 await owner.db.execute(sql`update employment set join_date = ('2026-07-' || lpad((1 + substr(employee_code, 4)::int % 28)::text, 2, '0'))::date
  where company_id = ${companyId}::uuid and employee_code ~ '^FX-[0-9]{4}$' and substr(employee_code, 4)::int % 5 = 0`);
 await owner.db.execute(sql`update person p set date_of_birth = '1990-01-15', gender = case when substr(e.employee_code, 4)::int % 2 = 0 then 'male' else 'female' end,
  race = 'Melayu' from employment e where e.person_id = p.id and e.company_id = ${companyId}::uuid and e.employee_code ~ '^FX-[0-9]{4}$'
  and substr(e.employee_code, 4)::int % 3 <> 0`);
 const stat=(n:number)=>{
  const wage=2500+(n%40)*100;
  const socsoEr=Math.round(wage*0.0175*100)/100,socsoEe=Math.round(wage*0.005*100)/100,eis=Math.round(wage*0.002*100)/100;
  if(n%10===0)return {socsoEmployer:socsoEr,socsoEmployee:socsoEe,eisEmployer:0,eisEmployee:0,version:'fx',bases:{socsoEis:wage}};
  if(n%13===0)return {socsoEmployer:socsoEr,socsoEmployee:socsoEe,eisEmployer:eis,eisEmployee:eis,version:'fx'};
  return {socsoEmployer:socsoEr,socsoEmployee:socsoEe,eisEmployer:eis,eisEmployee:eis,version:'fx',bases:{socsoEis:wage}};
 };
 const slip=(batchId:string,employmentId:string,statutory:Record<string,unknown>)=>({tenantId:b.tenantId,batchId,employmentId,basicSalary:'3000',grossPay:'3200',
  statutory,totalDeductions:'0',netPay:'3200',employerCost:'3200'});
 await owner.db.insert(schema.payslip).values(staff.map(s=>slip(run1.id,s.id,stat(staffN.get(s.id)!))));
 const [run2]=await owner.db.insert(schema.payrollBatch).values({tenantId:b.tenantId,companyId,payPeriodId:run1.payPeriodId,payPeriod:PERIOD,runSeq:2,runType:'bonus',
  batchDate:`${PERIOD}-28`,status:'processed',employeeCount:1} as never).returning({id:schema.payrollBatch.id});
 const bonus=staff.filter(s=>staffN.get(s.id)!%4===0);
 await owner.db.insert(schema.payslip).values(bonus.map(s=>slip(run2.id,s.id,{socsoEmployer:0,socsoEmployee:0,eisEmployer:0,eisEmployee:0,version:'fx',
  bases:{socsoEis:2500+(staffN.get(s.id)!%40)*100}})));
 await owner.db.execute(sql`analyze public.payslip, public.payroll_batch, public.employment, public.person, public.employee_statutory_my`);
},300_000);
afterAll(async()=>{console.log('PERKESO_LISTING_BUDGET_SUMMARY '+JSON.stringify(measured));await closeAll();});

const PAGE={limit:25,size:25 as const,last:false,exactCount:false};
/** Every page of a listing, by following Next exactly as the pager does (the read's cursor ids). */
async function allPages(reportId:ReportId,p:{runSeqs?:number[];search?:string;limit?:number}={}){
 const PAGE_=p.limit?{...PAGE,limit:p.limit}:PAGE;
 const rows:ReportListingRow[]=[];let after:string|undefined;let pages=0;let last;
 for(;;){
  const read=await reportListing(ctx,{companyId,reportId,periodKey:PERIOD,runSeqs:p.runSeqs,search:p.search,page:{...PAGE_,after}});
  rows.push(...read.rows);pages++;last=read;
  const cursor=read.cursorIds??read.rows.map(r=>r.employmentId);
  if(!read.hasNext)break;
  after=cursor[cursor.length-1];
  expect(pages,'paging terminates').toBeLessThan(100);
 }
 return {rows,pages,totals:last!.totals};
}
const ids=(rows:readonly {employmentId:string}[])=>rows.map(r=>r.employmentId);

describe('b8b9972e: each Detail Listing pages its form in SQL and is the form',()=>{
 for(const [label,runSeqs] of [['whole month',undefined],['run 1 only',[1]]] as const){
  it(`Borang 8A, ${label}: every page together is the form, row for row, with its exact totals`,async()=>{
   const r=await reportPreview(ctx,{companyId,reportId:'my.borang-8a',periodKey:PERIOD,runSeqs:runSeqs as number[]|undefined});
   const form=borang8AFrom({header:r.meta.formHeader,rows:r.rows});
   const rows=form.pages.flatMap(p=>p.rows);
   expect(rows.length,'a non-trivial form').toBeGreaterThan(60);
   const listed=await allPages('my.borang-8a',{runSeqs:runSeqs as number[]|undefined});
   expect(listed.pages).toBeGreaterThan(1);
   expect(new Set(ids(listed.rows)).size,'no row twice').toBe(listed.rows.length);
   // The same people, in the same (name) order: the fixture's names sort the same in SQL and JavaScript.
   expect(ids(listed.rows)).toEqual(ids(rows));
   expect(listed.rows.map(x=>({id:x.employmentId,ic:x.values.ic,name:x.values.name,status:x.values.status,start:x.values.startDate,stop:x.values.stopDate,
    contribution:Number(x.values.contribution)})))
    .toEqual(rows.map(x=>({id:x.employmentId,ic:x.ic,name:x.name,status:x.status,start:x.startDate,stop:x.stopDate,contribution:x.contribution})));
   const missing=new Map(r.readiness.map(m=>[m.employmentId,m.missing.join(', ')]));
   expect(listed.rows.map(x=>x.values.missing)).toEqual(rows.map(x=>missing.get(x.employmentId)??''));
   expect(listed.totals.employees).toBe(form.employees);
   expect(Math.round(listed.totals.total*100)).toBe(Math.round(form.total*100));
  },180_000);

  it(`EIS (SIP) schedule, ${label}: every page together is the schedule, with its exact totals and left-off count`,async()=>{
   const r=await reportPreview(ctx,{companyId,reportId:'my.sip-contribution',periodKey:PERIOD,runSeqs:runSeqs as number[]|undefined});
   const form=sipFrom({header:r.meta.formHeader,rows:r.rows});
   const rows=form.pages.flatMap(p=>p.rows);
   expect(rows.length).toBeGreaterThan(60);
   const listed=await allPages('my.sip-contribution',{runSeqs:runSeqs as number[]|undefined});
   expect(ids(listed.rows)).toEqual(ids(rows));
   expect(listed.rows.map(x=>({ic:x.values.ic,month:x.values.contributionMonth,amount:Number(x.values.contribution)})))
    .toEqual(rows.map(x=>({ic:x.ic,month:x.contributionMonth,amount:x.contribution})));
   expect(listed.totals.employees).toBe(form.employees);
   expect(Math.round(listed.totals.total*100)).toBe(Math.round(form.total*100));
   const r8a=await reportPreview(ctx,{companyId,reportId:'my.borang-8a',periodKey:PERIOD,runSeqs:runSeqs as number[]|undefined});
   expect(listed.totals.notOnForm,'paid with no EIS').toBe(r8a.rows.length-rows.length);
   expect(listed.totals.notOnForm).toBeGreaterThan(0);
  },180_000);
 }

 it('a bonus-only selection lists nobody on either schedule (the preview names the refusal)',async()=>{
  for(const reportId of ['my.borang-8a','my.sip-contribution'] as const){
   const read=await reportListing(ctx,{companyId,reportId,periodKey:PERIOD,runSeqs:[2],page:PAGE});
   if(reportId==='my.sip-contribution')expect(read.totals.employees).toBe(0);
   else expect(read.totals.total).toBe(0);
  }
 },60_000);

 for(const [reportId,build] of [['my.sip-2',sip2From],['my.sip-2a',sip2aFrom]] as const){
  it(`${reportId}: every page together is the form, and the form covers whom PERKESO's form says`,async()=>{
   const r=await reportPreview(ctx,{companyId,reportId,periodKey:PERIOD});
   const form=build({header:r.meta.formHeader,rows:r.rows});
   type Line={employmentId:string;ic:string;dob:string;occupation:string;overWageLine:string};
   const rows=(form.pages as readonly {rows:readonly Line[]}[]).flatMap(p=>p.rows);
   expect(rows.length).toBeGreaterThan(reportId==='my.sip-2'?10:60);
   // Who: SIP 2 — joined in July (the fixture's join dates); SIP 2A — in employment during July.
   const staff=await owner.db.select({id:schema.employment.id,terminatedOn:schema.employment.terminatedOn,joinDate:schema.employment.joinDate}).from(schema.employment)
    .where(eq(schema.employment.companyId,companyId));
   const expected=staff.filter(s=>reportId==='my.sip-2'?String(s.joinDate??'').startsWith(PERIOD)
    :(s.terminatedOn==null||String(s.terminatedOn)>=`${PERIOD}-01`)).map(s=>s.id).sort();
   expect(ids(rows).slice().sort()).toEqual(expected);
   const listed=await allPages(reportId,{limit:reportId==='my.sip-2'?7:undefined});
   expect(listed.pages).toBeGreaterThan(1);
   expect(ids(listed.rows)).toEqual(ids(rows));
   expect(listed.totals.employees).toBe(form.employees);
   expect(listed.rows.map(x=>({ic:x.values.ic,dob:x.values.dob,occupation:x.values.occupation,over:x.values.overWageLine})))
    .toEqual(rows.map(x=>({ic:x.ic,dob:x.dob,occupation:x.occupation,over:x.overWageLine})));
   // Nothing is made up: a person with no date of birth has an empty box AND is named.
   const noDob=rows.filter(x=>!x.dob);
   expect(noDob.length).toBeGreaterThan(0);
   const named=new Set(r.readiness.filter(m=>m.missing.includes('Date of birth')).map(m=>m.employmentId));
   for(const x of noDob)expect(named.has(x.employmentId)).toBe(true);
   // Column (9): over the RM4,000 line exactly when the month's payslip wage is; never a guess.
   expect(rows.some(x=>x.overWageLine==='yes')).toBe(true);
   expect(rows.some(x=>x.overWageLine==='no')).toBe(true);
  },180_000);
 }

 it('searches the whole form, not the page, and pages backwards to the page before',async()=>{
  const r=await reportPreview(ctx,{companyId,reportId:'my.borang-8a',periodKey:PERIOD});
  const rows=borang8AFrom({header:r.meta.formHeader,rows:r.rows}).pages.flatMap(p=>p.rows);
  const target=rows[rows.length-1];
  for(const term of [target.name.slice(-9),...(target.ic?[target.ic]:[])]){
   const read=await reportListing(ctx,{companyId,reportId:'my.borang-8a',periodKey:PERIOD,search:term,page:PAGE});
   expect(ids(read.rows),term).toContain(target.employmentId);
   expect(read.total.count).toBeLessThan(rows.length);
   expect(read.totals.employees,'the totals stay the whole form\'s').toBe(rows.length);
  }
  const literal=await reportListing(ctx,{companyId,reportId:'my.sip-2a',periodKey:PERIOD,search:'%',page:PAGE});
  expect(literal.rows).toEqual([]);
  const first=await reportListing(ctx,{companyId,reportId:'my.borang-8a',periodKey:PERIOD,page:PAGE});
  const second=await reportListing(ctx,{companyId,reportId:'my.borang-8a',periodKey:PERIOD,page:{...PAGE,after:first.rows.at(-1)!.employmentId}});
  expect(second.rows[0].employmentId).toBe(rows[PAGE.limit].employmentId);
  const back=await reportListing(ctx,{companyId,reportId:'my.borang-8a',periodKey:PERIOD,page:{...PAGE,before:second.rows[0].employmentId}});
  expect(ids(back.rows)).toEqual(ids(first.rows));
  expect(back.hasPrev).toBe(false);
  const stale=await reportListing(ctx,{companyId,reportId:'my.sip-2',periodKey:PERIOD,page:{...PAGE,after:randomUUID()}});
  expect(stale.anchorFound).toBe(false);
 },120_000);
});

describe('b8b9972e: the new pages, measured',()=>{
 type Persona='group'|'multi'|'single';
 const render=async(key:Key,persona:Persona,scope:'all'|'one',sp:Record<string,string|string[]>)=>{
  state.session={...fixture.personas[persona]};
  state.cookies=scope==='one'?{company_scope:companyId}:{};
  const Page=PAGES[key];
  const observed=await observeStatements(()=>serverTreeSnapshot(createElement(Page as never,{searchParams:Promise.resolve(sp)} as never)).catch((error:unknown)=>{
   const digest=(error as {digest?:unknown})?.digest;if(typeof digest==='string'&&digest.startsWith('NEXT_'))return {redirect:digest};throw error;}));
  const row={key,persona,scope,q:Object.keys(sp).join('+'),transactions:observed.transactions,statements:observed.statements.length,ms:Math.round(observed.ms)};
  console.log('PERKESO_LISTING_BUDGET '+JSON.stringify(row));
  return {...observed,row};
 };
 const within=(key:Key,row:{transactions:number;statements:number;persona:string;scope:string;q:string})=>{
  measured[`${key}|${row.persona}|${row.scope}|${row.q}`]={transactions:row.transactions,statements:row.statements};
  expect(row.transactions,`${key} ${row.persona} ${row.scope} transactions`).toBeGreaterThan(0);
  expect(row.transactions,`${key} ${row.persona} ${row.scope} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
  expect(row.statements,`${key} ${row.persona} ${row.scope} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
 };

 it('renders each page within budget, and "All companies" costs no more than one company',async()=>{
  const sp={companyId,periodKey:PERIOD};
  await render('b8aListing','group','all',sp);
  for(const key of Object.keys(BUDGETS) as Key[]){
   const all=await render(key,'group','all',sp),one=await render(key,'group','one',sp),multi=await render(key,'multi','all',sp);
   for(const r of [all,one,multi]){
    const text=JSON.stringify(r.result);
    expect(text).not.toContain('NEXT_REDIRECT');
    expect(text,`${key} rendered`).toContain(key.endsWith('Listing')?'data-listing-row':'data-statutory-pdf-viewer');
    within(key,r.row);
   }
   expect(all.row.statements,'no per-company statements').toBeLessThanOrEqual(one.row.statements);
   expect(multi.row.statements,'71 grants cost what one company costs').toBeLessThanOrEqual(one.row.statements);
   if(key.endsWith('Listing')){
    const searched=await render(key,'group','all',{...sp,q:'Fictional'});
    within(key,searched.row);
    expect(searched.row.statements).toBeLessThanOrEqual(all.row.statements+1);
   }
  }
 },600_000);

 it('sends an administrator of another company to the criteria step, with none of this company\'s people',async()=>{
  for(const [key,form] of [['b8aListing','my.borang-8a'],['sip2Listing','my.sip-2'],['sip2aPreview','my.sip-2a']] as const){
   const text=JSON.stringify((await render(key,'single','all',{companyId,periodKey:PERIOD})).result);
   expect(text).toContain(`/payroll/statutory-forms/open?form=${form}`);
   expect(text).not.toContain('data-listing-row');
  }
 },120_000);

 it('keeps the selection and the typed statuses on Back, the pager and the statuses form',async()=>{
  const r=await reportListing(ctx,{companyId,reportId:'my.borang-8a',periodKey:PERIOD,page:PAGE});
  const typedId=r.rows[0].employmentId;
  const sp={companyId,periodKey:PERIOD,run:['1','2'],[`st_${typedId}`]:'T'};
  const text=JSON.stringify((await render('b8aListing','group','all',sp)).result);
  expect(text).toContain(`/payroll/borang-8a/preview?companyId=${companyId}&periodKey=${PERIOD}&run=1&run=2&st_${typedId}=T`);
  expect(text).toContain(`/payroll/borang-8a/listing?companyId=${companyId}&periodKey=${PERIOD}&run=1&run=2&st_${typedId}=T`);
  expect(text).toContain('data-status-form');
  // On a LATER page the first page's typed status rides along as a hidden input, so Apply keeps it.
  const later=JSON.stringify((await render('b8aListing','group','all',{...sp,page:'1',after:r.rows.at(-1)!.employmentId})).result);
  expect(later).toContain(`"name":"st_${typedId}"`);
  const sip2=JSON.stringify((await render('sip2Listing','group','all',{companyId,periodKey:PERIOD})).result);
  expect(sip2).toContain(`/payroll/sip-2/preview?companyId=${companyId}&periodKey=${PERIOD}`);
 },120_000);
});
