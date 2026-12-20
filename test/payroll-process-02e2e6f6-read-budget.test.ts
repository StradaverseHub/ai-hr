/**
 * 02e2e6f6 — ADR 0181 read budgets (docs/architecture/FUTURE-BUILD-CONTRACT.md, "Database read cost") for the pages
 * this item adds or changes on Payroll > Payroll Process:
 *  - the Payroll Process list (app/payroll/page.tsx): the Unlock and Revert row actions are resolved for the whole page
 *    in its one row-action read, and the combined "By Import" row is grouped in memory from the one list read;
 *  - the Unlock screen (app/payroll/[batchId]/unlock/page.tsx): one preview read;
 *  - the combined row's View (app/payroll/history-import/group/[batchId]/page.tsx): one bounded group read;
 *  - 2c3ed4c6: the list now combines a month's AIHR run and its imports into one row (in memory over the same one list
 *    read) and links the row to the month view (app/payroll/month/[batchId]/page.tsx): one read of the month's runs and
 *    one keyset page of its employees, whatever the number of imports or employees.
 *
 * Each page function runs as the request runs it (the real module; the session, scope, cookies and translator mocked
 * at the Next.js edge only), and its statements and transactions are counted with observeStatements
 * (test/helpers/statement-observer.ts). It proves, for each:
 *  - budget: no measurement exceeds the recorded BUDGETS (transactions, statements). Budgets only go down;
 *  - no per-row or per-import loop: five imports combined into one row, and a closed run of more employees, cost
 *    exactly what two imports and fewer employees cost;
 *  - the measurement is real: each page renders what the fixture holds, read back independently.
 * Every measurement is printed as one `PAGE_BUDGET {json}` line. All names, codes and figures are invented.
 */
import {randomUUID} from 'node:crypto';
import {eq} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import type {SessionContext} from '../db/client';

const {scope}=vi.hoisted(()=>({scope:{s:null as unknown as SessionContext,scopeIds:[] as string[]}}));
vi.mock('next/navigation',async orig=>({...(await orig<typeof import('next/navigation')>()),
 notFound:()=>{throw new Error('notFound() — the fixture is wrong, not the assertion');},
 redirect:(u:string)=>{throw new Error(`redirect(${u})`);}}));
vi.mock('next/headers',async orig=>({...(await orig<typeof import('next/headers')>()),headers:async()=>new Headers(),cookies:async()=>({get:()=>undefined,getAll:()=>[],has:()=>false})}));
vi.mock('next/cache',async orig=>({...(await orig<typeof import('next/cache')>()),revalidatePath:()=>undefined,revalidateTag:()=>undefined}));
vi.mock('next-intl/server',()=>{
 const translator=(namespace?:string)=>{
  const t=(key:string,values?:Record<string,unknown>)=>`${namespace?namespace+'.':''}${key}${values?JSON.stringify(Object.fromEntries(Object.entries(values).filter(([,v])=>typeof v!=='function'))):''}`;
  return Object.assign(t,{rich:t,markup:t,raw:(key:string)=>key,has:()=>true});
 };
 return {getLocale:async()=>'en',getTranslations:async(arg?:string|{namespace?:string})=>translator(typeof arg==='string'?arg:arg?.namespace),
  getFormatter:async()=>({dateTime:(value:unknown)=>new Date(value as string).toISOString(),number:(value:unknown)=>String(value)})};
});
vi.mock('@/lib/scope',async orig=>({...(await orig<typeof import('../lib/scope')>()),scopedAdmin:async()=>({s:scope.s,scopeIds:scope.scopeIds})}));
vi.mock('@/lib/authz',async orig=>({...(await orig<typeof import('../lib/authz')>()),requireAdmin:async()=>scope.s,requireModule:async()=>scope.s}));
vi.mock('@/lib/session',async orig=>({...(await orig<typeof import('../lib/session')>()),getSession:async()=>scope.s}));

import * as schema from '../db/schema';
import PayrollListPage from '../app/payroll/page';
import UnlockPayrollPage from '../app/payroll/[batchId]/unlock/page';
import PayrollHistoryImportGroupPage from '../app/payroll/history-import/group/[batchId]/page';
import PayrollMonthPage from '../app/payroll/month/[batchId]/page';
import {previewPayrollHistoryUpload,confirmPayrollHistoryUpload,createBatch,generatePayslips,closeBatch} from '../packs/payroll/service';
import {hireEmployee} from '../core/org';
import {setCompensation} from '../core/comp';
import {setStatutoryProfileMY} from '../localization/my/statutory';
import {seedPayrollCycleCatalog} from '../core/payroll-cycle';
import {PAYROLL_HISTORY_HEADERS} from '../lib/payroll-history-import-schema';
import {toCsv} from '../lib/csv';
import {todayInKualaLumpur} from '../lib/hr-date';
import {closeAll,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,setSetting,type Base} from './harness';
import {observeStatements} from './helpers/statement-observer';

type Budgeted='listPage'|'unlockPage'|'groupPage'|'monthPage';
/** Recorded budgets: the largest (transactions, statements) measured below. Budgets only go down; raising one needs an
 * ADR note (docs/adr/0181-database-read-cost-architecture.md). */
const BUDGETS:Record<Budgeted,{transactions:number;statements:number}>={
 // CI run 47393364794 measured listPage 5/18, unlockPage 1/8, groupPage 1/9 (two imports); small headroom kept.
 listPage:{transactions:5,statements:20},
 unlockPage:{transactions:1,statements:10},
 groupPage:{transactions:1,statements:10},
 // 2c3ed4c6 — new: the month view's one transaction (runs, one employee page, importer names, revert permission). CI run
 // 49979142208 measured monthPage 1/7 (two and five imports) and 1/6 (closed run, no importer names); small headroom kept.
 monthPage:{transactions:1,statements:8},
};
let b:Base,ctx:SessionContext;
const year=Number(todayInKualaLumpur().slice(0,4))-2,importPeriod=`${year}-01`,closedPeriod=`${year}-03`;
const measured:Record<string,{transactions:number;statements:number}>={};
const codes=Array.from({length:8},(_,i)=>`RB${String(i+1).padStart(2,'0')}`);
const rows=(employee:string,amount:string)=>[
 [employee,importPeriod,'ME','BASIC','000AC',amount],[employee,importPeriod,'ME','EEEPF','000AC','0.00'],
 [employee,importPeriod,'ME','EESOCSO','000AC','0.00'],[employee,importPeriod,'ME','EEEIS','000AC','0.00'],[employee,importPeriod,'ME','PCB','000AC','0.00'],
];
async function importFile(name:string,employees:string[],amount:string){
 const preview=await previewPayrollHistoryUpload(ctx,{name,content:Buffer.from(toCsv([Array.from(PAYROLL_HISTORY_HEADERS),...employees.flatMap(code=>rows(code,amount))])),operationKey:randomUUID()});
 expect(preview.plan.counts.invalid,name).toBe(0);
 await confirmPayrollHistoryUpload(ctx,{attemptId:preview.attemptId,previewHash:preview.plan.previewHash,confirmReplacement:true,acknowledgeWarnings:true});
 return preview.attemptId;
}
const importRuns=async()=>(await owner.db.select().from(schema.payrollBatch).where(eq(schema.payrollBatch.tenantId,b.tenantId))).filter(run=>run.historyImportAttemptId);

/** 2c3ed4c6 — the rows the month view hands its employee table (a client component the page does not render here). */
type MonthRow={code:string;name:string;source:string;status:string};
function monthRows(node:unknown):MonthRow[]|null{
 if(node==null||typeof node!=='object')return null;
 if(Array.isArray(node)){for(const child of node){const found=monthRows(child);if(found)return found;}return null;}
 const props=(node as {props?:Record<string,unknown>}).props;
 if(!props)return null;
 if(Array.isArray(props.rows)&&'revert' in props)return props.rows as MonthRow[];
 return monthRows(props.children);
}
function collectText(node:unknown,out:string[]=[]):string[]{
 if(node==null||typeof node==='boolean')return out;
 if(typeof node==='string'||typeof node==='number'){out.push(String(node));return out;}
 if(Array.isArray(node)){for(const child of node)collectText(child,out);return out;}
 if(typeof node==='object'&&'props' in (node as object)){const props=(node as {props?:Record<string,unknown>}).props??{};
  for(const [key,value] of Object.entries(props))if(key==='children'||key==='label'||key==='title'||key==='description'||key==='href')collectText(value,out);}
 return out;
}
async function measure<T>(what:Budgeted,label:string,work:()=>Promise<T>){
 const observed=await observeStatements(work);
 const row={page:what,label,transactions:observed.transactions,statements:observed.statements.length,ms:Math.round(observed.ms)};
 console.log('PAGE_BUDGET '+JSON.stringify(row));
 measured[`${what}|${label}`]={transactions:row.transactions,statements:row.statements};
 expect(observed.transactions,`${what}|${label} transactions`).toBeGreaterThan(0);
 expect(observed.transactions,`${what}|${label} transactions`).toBeLessThanOrEqual(BUDGETS[what].transactions);
 expect(observed.statements.length,`${what}|${label} statements`).toBeLessThanOrEqual(BUDGETS[what].statements);
 return observed;
}

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 await setModule(b.tenantId,'payroll','active');
 await owner.db.insert(schema.roleAssignment).values([{tenantId:b.tenantId,appUserId:b.adminUserId,companyId:null,role:'super_admin'}]);
 await setSetting(b.tenantId,'payroll.unlock_enabled',true);
 ctx=await entitledCtx(b,['hr_admin','super_admin']);
 scope.s=ctx;scope.scopeIds=[b.companyId];
 await owner.db.update(schema.company).set({companyLabel:'000AC'}).where(eq(schema.company.id,b.companyId));
 await seedPayrollCycleCatalog(ctx,b.companyId);
 await owner.db.insert(schema.payComponent).values({tenantId:b.tenantId,code:'BASIC',name:'Basic salary',kind:'allowance',displayCategory:'basic'});
 for(const [i,code] of codes.entries()){
  const e=await hireEmployee(ctx,{person:{fullName:`Fictional Budget Person ${code}`,primaryEmail:`budget-${code.toLowerCase()}@fixture.test`},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',employeeCode:code,hiredOn:`${year-1}-01-01`});
  await setCompensation(ctx,{employmentId:e.employmentId,basicSalary:4000+i*10,effectiveFrom:`${year-1}-01-01`});
  await setStatutoryProfileMY(ctx,{personId:e.personId,icNumber:`8504040${String(10000+i).slice(-5)}`,taxCategory:1,numChildren:0});
 }
},300_000);
afterAll(async()=>{console.log('PAGE_BUDGET_SUMMARY '+JSON.stringify(measured));await closeAll();});

describe('02e2e6f6 and 2c3ed4c6 — Payroll Process list, Unlock screen, combined By Import view and month view read budgets',()=>{
 it('reads each page in a bounded number of statements, whatever the number of imports combined or employees paid',async()=>{
  // The closed run is processed before the imports: a later month calculated over imported history needs the import's
  // tax projection reviewed first, which is not what this test measures.
  const closed=await createBatch(ctx,{companyId:b.companyId,payPeriod:closedPeriod});
  await generatePayslips(ctx,{batchId:closed.batchId});await closeBatch(ctx,{batchId:closed.batchId});
  // Two imports of the same company, period and cycle, overlapping on one employee.
  await importFile('first.csv',codes.slice(0,3),'5000.00');
  await importFile('second.csv',codes.slice(2,4),'5100.00');
  const listParams={searchParams:Promise.resolve({year:String(year),m:'all'})};
  // One unmeasured render first: process-level caches fill once.
  await PayrollListPage({searchParams:Promise.resolve({year:String(year),m:'all'})});

  const runsTwo=await importRuns();expect(runsTwo).toHaveLength(2);
  const listTwo=await measure('listPage','two imports',()=>PayrollListPage(listParams));
  const textTwo=collectText(listTwo.result).join(' ');
  expect(textTwo).toContain('payroll.list.importsCombined{"n":2}');
  // 2c3ed4c6 — the row's View opens the month view.
  expect(textTwo).toContain('/payroll/month/');
  expect(textTwo).toContain(`/payroll/${closed.batchId}/unlock`);
  const groupAnchor=runsTwo[0].id;
  const groupTwo=await measure('groupPage','two imports',()=>PayrollHistoryImportGroupPage({params:Promise.resolve({batchId:groupAnchor}),searchParams:Promise.resolve({})}));
  expect(collectText(groupTwo.result).join(' ')).toContain('Fictional Budget Person RB04');
  const monthTwo=await measure('monthPage','two imports',()=>PayrollMonthPage({params:Promise.resolve({batchId:groupAnchor}),searchParams:Promise.resolve({})}));
  // Every employee once: the four imported, and the rest of the month's regular population not yet processed.
  expect(monthRows(monthTwo.result)?.map(row=>[row.code,row.source,row.status])).toEqual([
   ...codes.slice(0,4).map(code=>[code,'import','imported']),...codes.slice(4).map(code=>[code,'system','not_processed'])]);
  const unlockFew=await measure('unlockPage','closed run',()=>UnlockPayrollPage({params:Promise.resolve({batchId:closed.batchId}),searchParams:Promise.resolve({})}));
  expect(collectText(unlockFew.result).join(' ')).toContain('payroll.batch.unlockTitle');

  // Three more imports join the same row: the reads do not grow with them.
  await importFile('third.csv',codes.slice(4,5),'5200.00');
  await importFile('fourth.csv',codes.slice(5,7),'5300.00');
  // The fifth overlaps the first on one employee only. (An import every one of whose employees a later import replaced
  // holds no effective result and is not listed, so it would not join the row.)
  await importFile('fifth.csv',[codes[7],codes[0]],'5400.00');
  expect(await importRuns()).toHaveLength(5);
  const listFive=await measure('listPage','five imports',()=>PayrollListPage({searchParams:Promise.resolve({year:String(year),m:'all'})}));
  expect(collectText(listFive.result).join(' ')).toContain('payroll.list.importsCombined{"n":5}');
  const groupFive=await measure('groupPage','five imports',()=>PayrollHistoryImportGroupPage({params:Promise.resolve({batchId:groupAnchor}),searchParams:Promise.resolve({})}));
  const groupText=collectText(groupFive.result).join(' ');
  for(const code of codes)expect(groupText).toContain(`Fictional Budget Person ${code}`);
  expect(listFive.statements.length).toBe(listTwo.statements.length);
  expect(listFive.transactions).toBe(listTwo.transactions);
  expect(groupFive.statements.length).toBe(groupTwo.statements.length);
  expect(groupFive.transactions).toBe(groupTwo.transactions);
  const monthFive=await measure('monthPage','five imports',()=>PayrollMonthPage({params:Promise.resolve({batchId:groupAnchor}),searchParams:Promise.resolve({})}));
  expect(monthRows(monthFive.result)?.map(row=>row.code)).toEqual(codes);
  expect(monthFive.statements.length).toBe(monthTwo.statements.length);
  expect(monthFive.transactions).toBe(monthTwo.transactions);
  // The month of the closed AIHR run (eight employees, no import) reads the same way; with no import there are no
  // importer names to look up, so it never costs more.
  const monthClosed=await measure('monthPage','closed run',()=>PayrollMonthPage({params:Promise.resolve({batchId:closed.batchId}),searchParams:Promise.resolve({})}));
  expect(monthRows(monthClosed.result)?.map(row=>[row.code,row.source,row.status])).toEqual(codes.map(code=>[code,'system','closed']));
  // The run has no configured cycle, so its label is the run type's, read from payroll.list where the six catalogues
  // carry it (test/payroll-run-type-label-namespace.test.ts); the translator here echoes namespace.key.
  expect(collectText(monthClosed.result).join(' ')).toContain('payroll.list.runType.regular');
  expect(monthClosed.transactions).toBe(monthTwo.transactions);
  expect(monthClosed.statements.length).toBeLessThanOrEqual(monthTwo.statements.length);
  const unlockAgain=await measure('unlockPage','closed run again',()=>UnlockPayrollPage({params:Promise.resolve({batchId:closed.batchId}),searchParams:Promise.resolve({})}));
  expect(unlockAgain.statements.length).toBe(unlockFew.statements.length);
 },300_000);
});
