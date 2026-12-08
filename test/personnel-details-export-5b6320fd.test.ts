/** Board 5b6320fd — Personnel › Export › "All Employee Details" as a background job (core/personnel-details-export.ts,
 * migration 8730), on the fictional Personnel scale fixture (test/performance/personnel-scale-fixture.ts) widened to
 * 74 companies and about 1,480 employments. Every read runs as ai_hr_app under row security; the job runs through the
 * real kernel tick (runBulkJobTick) under the requester's captured session. It proves:
 *  - equivalence: the background file has the synchronous download's sheet, headings, column order and every cell
 *    (value and type), for the group HR administrator and for a scoped manager, unfiltered and filtered;
 *  - scale: one row per listed employee, each employee exactly once, every company of the scope present;
 *  - scope: the scoped manager's file holds only the companies their Workforce view reaches (never the explicitly denied
 *    descendant, never the other companies);
 *  - access revoked between queueing and running stops the job with the plain reason, and stores nothing;
 *  - only the requester downloads: another user with the same company access is refused, and an expired file is gone;
 *  - read budgets (ADR 0181): the Prepared exports page, the start action and the poll, measured with observeStatements;
 *    "All companies" costs no more statements than one company. Measurements print as `PERSONNEL_EXPORT_BUDGET {json}`.
 * All names are invented. */
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown,cookies:{} as Record<string,string>}));
vi.mock('../lib/session',async importOriginal=>({...(await importOriginal<typeof import('../lib/session')>()),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));
vi.mock('next/cache',async importOriginal=>({...await importOriginal<typeof import('next/cache')>(),revalidatePath:vi.fn(),revalidateTag:vi.fn()}));
vi.mock('next/navigation',async importOriginal=>({...await importOriginal<typeof import('next/navigation')>(),
 redirect:vi.fn((url:string)=>{throw Object.assign(new Error(`NEXT_REDIRECT ${url}`),{digest:`NEXT_REDIRECT;replace;${url}`});}),
 notFound:vi.fn(()=>{throw Object.assign(new Error('NEXT_NOT_FOUND'),{digest:'NEXT_HTTP_ERROR_FALLBACK;404'});})}));
vi.mock('next/headers',()=>({
 headers:async()=>new Headers({'x-pathname':'/admin/personnel/exports'}),
 cookies:async()=>({get:(name:string)=>name in state.cookies?{name,value:state.cookies[name]}:undefined,
  getAll:()=>Object.entries(state.cookies).map(([name,value])=>({name,value})),has:(name:string)=>name in state.cookies}),
}));
vi.mock('next-intl/server',async()=>{
 const {createTranslator}=await import('next-intl');
 const {readFileSync}=await import('node:fs');
 const {fileURLToPath}=await import('node:url');
 const messages=JSON.parse(readFileSync(fileURLToPath(new URL('../messages/en.json',import.meta.url)),'utf8'));
 const translator=(ns?:string|{namespace?:string})=>createTranslator({locale:'en',messages,
  namespace:(typeof ns==='string'?ns:ns?.namespace) as never,onError:()=>{}});
 return {getLocale:async()=>'en',getTranslations:async(ns?:string|{namespace?:string})=>translator(ns),
  getFormatter:async()=>({dateTime:(value:Date)=>value.toISOString(),number:(value:number)=>String(value)})};
});

import {randomUUID} from 'node:crypto';
import * as XLSX from 'xlsx';
import type {SessionContext} from '../db/client';
import {runBulkJobTick} from '../core/bulk-job-worker';
import {
 listPersonnelDetailsExports,PERSONNEL_DETAILS_EXPORT_FAILURE,personnelDetailsExportJobHandler,
 personnelDetailsExportReceipt,readPersonnelDetailsExportPart,
} from '../core/personnel-details-export';
import {startPersonnelDetailsExportAction} from '../app/admin/personnel/export-actions';
import {GET as exportPersonnel} from '../app/admin/personnel/export/route';
import PersonnelExportsPage from '../app/admin/personnel/exports/page';
import {GET as downloadExport} from '../app/admin/personnel/exports/[id]/route';
import {GET as exportsPreparing} from '../app/admin/personnel/exports/preparing/route';
import {closeAll,migrateTestDb,owner} from './harness';
import {observeStatements} from './helpers/statement-observer';
import {restoreWorkforceCapabilityCatalogue,seedPersonnelScaleFixture,type PersonnelScaleFixture} from './performance/personnel-scale-fixture';

type Key='page'|'startPersonnelDetailsExportAction'|'preparing';
/** Recorded budgets (transactions, statements): the largest measured over every persona and scope below. Budgets only
 * go down; raising one needs an ADR note (ADR 0181). */
const BUDGETS:Record<Key,{transactions:number;statements:number}>={
 page:{transactions:3,statements:16},
 startPersonnelDetailsExportAction:{transactions:3,statements:24},
 preparing:{transactions:3,statements:16},
};
const measured:Record<string,{transactions:number;statements:number}>={};
const EXTRA_COMPANIES=70,PER_EXTRA_COMPANY=4;

let f:PersonnelScaleFixture;
let extraCompanyIds:string[]=[];

beforeAll(async()=>{
 await migrateTestDb();
 f=await seedPersonnelScaleFixture(1200);
 // 70 more fictional companies of the group, each with a few employments (no assignment history: the listing resolves
 // today's company), so the group administrator's scope is 74 companies.
 const t=f.base.tenantId,prefix=randomUUID().slice(0,24);
 extraCompanyIds=(await owner.client<{id:string}[]>`insert into company(tenant_id,legal_name,company_label)
  select ${t}::uuid,'Fictional Branch '||lpad(n::text,3,'0'),'FB'||lpad(n::text,3,'0') from generate_series(1,${EXTRA_COMPANIES}::int) n
  returning id`).map(row=>row.id);
 await owner.client.unsafe(`insert into person(id,tenant_id,full_name,primary_email)
  select ('${prefix}'||lpad(n::text,12,'0'))::uuid,$1::uuid,'Fictional Branch Person '||n,'fictional.branch.'||n||'@example.invalid'
  from generate_series(1,$2::int) n`,[t,EXTRA_COMPANIES*PER_EXTRA_COMPANY]);
 await owner.client.unsafe(`insert into employment(tenant_id,person_id,company_id,employee_code,hired_on)
  select $1::uuid,('${prefix}'||lpad(n::text,12,'0'))::uuid,($3::uuid[])[1+(n-1)/${PER_EXTRA_COMPANY}],'FZ'||lpad(n::text,6,'0'),date '2022-02-01' + n
  from generate_series(1,$2::int) n`,[t,EXTRA_COMPANIES*PER_EXTRA_COMPANY,extraCompanyIds]);
 await owner.client.unsafe('analyze public.company, public.person, public.employment');
},900_000);
afterAll(async()=>{
 console.log('PERSONNEL_EXPORT_BUDGET_SUMMARY '+JSON.stringify(measured));
 try{await restoreWorkforceCapabilityCatalogue();}finally{await closeAll();}
},120_000);

function as(ctx:SessionContext,scope:readonly string[]=[]){state.session=ctx;state.cookies=scope.length?{company_scope:scope.join(',')}:{};}
async function start(params=''){
 const form=new FormData();form.set('params',params);
 const href=await startPersonnelDetailsExportAction(form);
 const id=/^\/admin\/personnel\/exports\?job=([0-9a-f-]{36})$/.exec(href)?.[1];
 expect(id,href).toBeTruthy();
 return id!;
}
async function jobRow(id:string){
 const [row]=await owner.client<{state:string;error:string|null;result:unknown;company_ids:string[];created_by:string}[]>`
  select state,error,result,company_ids,created_by from bulk_job where id=${id}::uuid`;
 return row;
}
async function run(id:string){
 let row=await jobRow(id);
 for(let i=0;i<40&&!['completed','failed','cancelled'].includes(row.state);i++){
  await runBulkJobTick(owner.client,{handlers:[personnelDetailsExportJobHandler]});
  row=await jobRow(id);
 }
 return row;
}
async function download(id:string){
 const response=await downloadExport(new Request(`http://x/admin/personnel/exports/${id}`),{params:Promise.resolve({id})});
 return {status:response.status,bytes:response.status===200?Buffer.from(await response.arrayBuffer()):null,
  disposition:response.headers.get('Content-Disposition'),type:response.headers.get('Content-Type'),length:response.headers.get('Content-Length')};
}
async function synchronous(params=''){
 const query=new URLSearchParams(params);query.set('mode','all');
 const response=await exportPersonnel(new Request('http://x/admin/personnel/export?'+query));
 expect(response.status).toBe(200);
 return {bytes:Buffer.from(await response.arrayBuffer()),disposition:response.headers.get('Content-Disposition'),type:response.headers.get('Content-Type')};
}
/** Every cell of the first sheet as [type, value, number format of a number cell]: the content, not the bytes (the two
 * files are written by different writers). */
function sheet(bytes:Buffer){
 const book=XLSX.read(bytes,{type:'buffer',cellNF:true});
 const name=book.SheetNames[0],ws=book.Sheets[name];
 const range=XLSX.utils.decode_range(ws['!ref']??'A1');
 const rows:unknown[][]=[];
 for(let r=range.s.r;r<=range.e.r;r++){
  const row:unknown[]=[];
  for(let c=range.s.c;c<=range.e.c;c++){
   const cell=ws[XLSX.utils.encode_cell({r,c})] as XLSX.CellObject|undefined;
   row.push(!cell?null:[cell.t,cell.v,cell.t==='n'&&cell.z&&/[dmy]/i.test(String(cell.z))?'date':null]);
  }
  while(row.length&&row[row.length-1]===null)row.pop();
  rows.push(row);
 }
 return {sheets:book.SheetNames,name,rows};
}
const column=(rows:unknown[][],heading:string)=>{
 const index=(rows[0] as [string,string][]).findIndex(cell=>cell?.[1]===heading);
 expect(index,heading).toBeGreaterThanOrEqual(0);
 return rows.slice(1).map(row=>(row[index] as [string,unknown]|null)?.[1]??null);
};
function expectSameFile(label:string,background:ReturnType<typeof sheet>,direct:ReturnType<typeof sheet>){
 expect(background.sheets,label+' sheets').toEqual(['Personnel']);
 expect(direct.sheets,label+' direct sheets').toEqual(['Personnel']);
 expect(background.rows[0],label+' headings in order').toEqual(direct.rows[0]);
 expect(background.rows.length,label+' rows').toBe(direct.rows.length);
 const differing=background.rows.flatMap((row,index)=>JSON.stringify(row)===JSON.stringify(direct.rows[index])?[]:[{index,background:row,direct:direct.rows[index]}]).slice(0,3);
 expect(differing,label+' cells').toEqual([]);
}
async function companyNames(ids:readonly string[]){
 return (await owner.client<{name:string}[]>`select coalesce(company_label,legal_name) as name from company where id=any(${ids as string[]}::uuid[])`).map(row=>row.name);
}
async function measure<T>(key:Key,label:string,work:()=>Promise<T>){
 const observed=await observeStatements(work);
 const row={key,label,transactions:observed.transactions,statements:observed.statements.length,ms:Math.round(observed.ms)};
 console.log('PERSONNEL_EXPORT_BUDGET '+JSON.stringify(row));
 measured[`${key}|${label}`]={transactions:row.transactions,statements:row.statements};
 expect(row.transactions,`${key} ${label} transactions`).toBeGreaterThan(0);
 expect(row.transactions,`${key} ${label} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
 expect(row.statements,`${key} ${label} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
 return {...observed,row};
}

describe('5b6320fd Personnel All Employee Details background export',()=>{
 it('prepares the synchronous file for every employee of 74 companies, each exactly once, and only its requester downloads it',async()=>{
  as(f.admin);
  const {result:id}=await measure('startPersonnelDetailsExportAction','all companies',()=>start());
  const done=await run(id);
  expect(done.state,done.error??'').toBe('completed');
  const receipt=personnelDetailsExportReceipt(done.result);
  const file=await download(id);
  expect(file.status).toBe(200);
  expect(file.type).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  expect(Number(file.length)).toBe(receipt.bytes);
  expect(file.bytes!.length).toBe(receipt.bytes);
  const direct=await synchronous();
  expect(file.disposition).toBe(direct.disposition);
  const background=sheet(file.bytes!),reference=sheet(direct.bytes);
  expectSameFile('admin/all',background,reference);
  // Scale: one row per listed employee, each once (code and company together identify an employment here).
  expect(receipt.rows).toBe(background.rows.length-1);
  expect(receipt.rows).toBeGreaterThan(1000);
  const [population]=await owner.client<{count:number}[]>`select count(*)::int as count from employment
   where tenant_id=${f.base.tenantId}::uuid and voided_at is null`;
  expect(receipt.rows).toBe(population.count);
  const codes=column(background.rows,'Employee ID'),companies=column(background.rows,'Company');
  const pairs=codes.map((code,index)=>`${String(code)}|${String(companies[index])}`);
  expect(new Set(pairs).size).toBe(pairs.length);
  expect(new Set(companies).size).toBeGreaterThanOrEqual(74);
  for(const name of await companyNames(extraCompanyIds))expect(companies).toContain(name);
  // The detail columns are there (the reason for this file), with dates as real dates.
  expect(background.rows[0].length).toBeGreaterThan(16);

  // Only its requester: the scoped manager reaches some of its companies but did not start it.
  as(f.manager);
  expect((await download(id)).status).toBe(404);
  await expect(readPersonnelDetailsExportPart(f.manager,id,0)).rejects.toThrow('Export unavailable.');
  expect(await listPersonnelDetailsExports(f.manager,f.managerVisibleCompanies)).toEqual([]);

  // Prepared exports shows it to the requester, with its row count and Download.
  as(f.admin);
  const listed=await listPersonnelDetailsExports(f.admin,[...Object.values(f.companies),...extraCompanyIds]);
  expect(listed.map(item=>[item.id,item.state,item.rows])).toEqual([[id,'completed',receipt.rows]]);
  const page=await measure('page','all companies',()=>PersonnelExportsPage({searchParams:Promise.resolve({job:id})}));
  expect(JSON.stringify(page.result)).toContain(`/admin/personnel/exports/${id}`);
  const poll=await measure('preparing','all companies',()=>exportsPreparing());
  expect(await poll.result.json()).toEqual({preparing:false});

  // A day later the file is gone.
  await owner.client`update app.personnel_details_export_part set expires_at=now()-interval '1 second' where job_id=${id}::uuid`;
  expect((await download(id)).status).toBe(404);
 },900_000);

 it('keeps the screen\'s filters and the selected company scope, and costs no more statements for all companies than for one',async()=>{
  const params=new URLSearchParams({companies:f.companies.b,bucket:'active'}).toString();
  as(f.admin);
  const id=await start(params);
  expect((await run(id)).state).toBe('completed');
  const filtered=sheet((await download(id)).bytes!);
  expectSameFile('admin/filtered',filtered,sheet((await synchronous(params)).bytes));
  expect(new Set(column(filtered.rows,'Company'))).toEqual(new Set(await companyNames([f.companies.b])));

  // One company selected in the company switcher: the job's companies are that selection.
  as(f.admin,[f.companies.d]);
  const one=await measure('startPersonnelDetailsExportAction','one company',()=>start());
  expect((await jobRow(one.result)).company_ids).toEqual([f.companies.d]);
  expect((await run(one.result)).state).toBe('completed');
  expectSameFile('admin/one company',sheet((await download(one.result)).bytes!),sheet((await synchronous()).bytes));
  const onePage=await measure('page','one company',()=>PersonnelExportsPage({searchParams:Promise.resolve({})}));
  // Only its requester: the scoped manager's Workforce view reaches company D, but they did not start this file.
  as(f.manager);
  expect((await download(one.result)).status).toBe(404);
  await expect(readPersonnelDetailsExportPart(f.manager,one.result,0)).rejects.toThrow('Export unavailable.');
  as(f.admin,[f.companies.d]);
  expect((await download(one.result)).status).toBe(200);
  as(f.admin);
  const allPage=await measure('page','all companies, three exports',()=>PersonnelExportsPage({searchParams:Promise.resolve({})}));
  expect(allPage.row.statements).toBeLessThanOrEqual(onePage.row.statements);
  expect(allPage.row.transactions).toBeLessThanOrEqual(onePage.row.transactions);
 },900_000);

 it('gives the scoped manager only the companies their Workforce view reaches',async()=>{
  as(f.manager);
  const id=await start();
  const job=await jobRow(id);
  expect([...job.company_ids].sort()).toEqual(f.managerVisibleCompanies);
  const done=await run(id);
  expect(done.state,done.error??'').toBe('completed');
  const file=sheet((await download(id)).bytes!);
  expectSameFile('manager/all',file,sheet((await synchronous()).bytes));
  const companies=new Set(column(file.rows,'Company'));
  expect(companies).toEqual(new Set(await companyNames(f.managerVisibleCompanies)));
  for(const name of await companyNames([f.companies.a,f.companies.c,...extraCompanyIds]))expect(companies.has(name),name).toBe(false);
  const [visible]=await owner.client<{count:number}[]>`select count(*)::int as count from employment
   where tenant_id=${f.base.tenantId}::uuid and voided_at is null and company_id=any(${f.managerVisibleCompanies}::uuid[])`;
  expect(file.rows.length-1).toBe(visible.count);
  // A company switcher pick the manager may not see (the denied descendant) falls back to what they may see.
  as(f.manager,[f.companies.c]);
  const stale=await start();
  expect([...(await jobRow(stale)).company_ids].sort()).toEqual(f.managerVisibleCompanies);
  expect((await run(stale)).state).toBe('completed');
 },900_000);

 it('stops with a plain reason, storing nothing, when access is revoked between queueing and running',async()=>{
  as(f.manager);
  const id=await start();
  await owner.client`insert into access_user_override(tenant_id,user_id,capability_id,company_id,effect)
   values(${f.base.tenantId}::uuid,${f.manager.userId!}::uuid,'workforce.view',${f.companies.d}::uuid,'deny')`;
  try{
   const done=await run(id);
   expect(done.state).toBe('failed');
   expect(done.error).toBe(PERSONNEL_DETAILS_EXPORT_FAILURE.access);
   const [parts]=await owner.client<{count:number}[]>`select count(*)::int as count from app.personnel_details_export_part where job_id=${id}::uuid`;
   expect(parts.count).toBe(0);
   expect((await download(id)).status).toBe(404);
  }finally{
   await owner.client`delete from access_user_override where tenant_id=${f.base.tenantId}::uuid and user_id=${f.manager.userId!}::uuid
    and capability_id='workforce.view' and company_id=${f.companies.d}::uuid`;
  }
 },900_000);

 it('refuses a part write outside a finalizing job and an empty filter result with its reason',async()=>{
  as(f.admin);
  const id=await start(new URLSearchParams({q:'no-such-fictional-person-'+randomUUID()}).toString());
  const done=await run(id);
  expect(done.state).toBe('failed');
  expect(done.error).toBe(PERSONNEL_DETAILS_EXPORT_FAILURE.empty);
  const {withTenant}=await import('../db/client');
  const {sql}=await import('drizzle-orm');
  await expect(withTenant(f.admin,tx=>tx.execute(sql`select app.personnel_details_export_store(${id}::uuid,0,decode('00','hex'))`))).rejects.toThrow();
 },300_000);
});
