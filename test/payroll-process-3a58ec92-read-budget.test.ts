/** ADR 0181 read budget and rendered company scope for Payroll Process (app/payroll/process/page.tsx), board 3a58ec92,
 * on the fictional 71-company / 1,000-employment group fixture (buildScaleFixture, test/helpers/ai-centre-scale-fixture.ts)
 * with six payroll cycles per company. The page is rendered as one server render (test/helpers/server-tree-snapshot.ts)
 * with the session, company switcher cookie and translations mocked at the Next.js edge only.
 *
 * The fixture's company-scoped administrator (`single`) is exactly the reported pattern: hr_admin of one operating company
 * and employed at the group company, where they now also hold a payslip. It proves:
 *  - budget: no measurement exceeds BUDGETS. Budgets only go down; raising one needs an ADR note;
 *  - no per-company loop: "All companies" (71) costs no more than one company (the cycle catalogue is one set-based read);
 *  - the company list, the cycle catalogue and the existing runs hold only companies the persona administers payroll
 *    for: the company-scoped administrator sees their role company and never the company they work at;
 *  - a refused request shows the one generic message, and resuming the employer's run (visible through their own
 *    payslip) is refused and recorded in the payroll access log, naming nothing about it.
 * Every measurement is printed as one `PAYROLL_PROCESS_BUDGET {json}` line. All names are invented. */
import {createElement} from 'react';
import {and,asc,eq,isNull,sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown,cookies:{} as Record<string,string>}));
vi.mock('next/headers',()=>({
 headers:async()=>new Headers({'x-pathname':'/payroll/process'}),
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
import PayrollProcessPage from '../app/payroll/process/page';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {observeStatements} from './helpers/statement-observer';
import {serverTreeSnapshot} from './helpers/server-tree-snapshot';

/** Recorded budgets: the largest (transactions, statements) measured over every persona and scope below. Budgets only go
 * down; raising one needs an ADR note. `page` was first recorded by alpha-focused-checks run 47776150150 (11 / 23 for
 * every persona, scope and the refused message); `resumeRefused` (reads the run, records the refusal, skips the
 * catalogues) is first measured on this branch and then recorded. */
const BUDGETS={page:{transactions:11,statements:23},resumeRefused:{transactions:14,statements:60}};
type BudgetKey=keyof typeof BUDGETS;
type Persona='group'|'multi'|'single';
type Scope='all'|'one';
let b:Base,fixture:ScaleFixture,employerRun:string;
const measured:Record<string,{transactions:number;statements:number}>={};

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 await setModule(b.tenantId,'payroll','active');
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 await owner.db.insert(schema.payrollCycle).values(fixture.companyIds.flatMap(companyId=>[
  {tenantId:b.tenantId,companyId,name:'Fictional Monthly',code:'FM',runType:'regular' as const},
  {tenantId:b.tenantId,companyId,name:'Fictional Bonus',code:'FB',runType:'bonus' as const},
  {tenantId:b.tenantId,companyId,name:'Fictional Mid-Month',code:'FMM',runType:'off_cycle' as const},
 ]));
 // The company-scoped administrator is employed at the group company and is paid in one of its runs.
 const [own]=await owner.db.select({id:schema.employment.id}).from(schema.employment).where(eq(schema.employment.personId,fixture.personas.single.personId!));
 const [run]=await owner.db.select({id:schema.payrollBatch.id}).from(schema.payrollBatch)
  .where(and(eq(schema.payrollBatch.tenantId,b.tenantId),eq(schema.payrollBatch.companyId,b.companyId))).orderBy(asc(schema.payrollBatch.payPeriod)).limit(1);
 employerRun=run.id;
 await owner.db.insert(schema.payslip).values({tenantId:b.tenantId,batchId:run.id,employmentId:own.id,basicSalary:'3000.00',grossPay:'3000.00',statutory:{},
  totalDeductions:'0.00',netPay:'3000.00',employerCost:'3000.00'});
 await owner.db.execute(sql`analyze public.payroll_cycle, public.payroll_batch, public.payslip, public.company`);
},300_000);
afterAll(async()=>{console.log('PAYROLL_PROCESS_BUDGET_SUMMARY '+JSON.stringify(measured));await closeAll();});

const personaCtx=(persona:Persona):SessionContext=>({...fixture.personas[persona]});
async function render(label:string,persona:Persona,scope:Scope,sp:Record<string,string>={},key:BudgetKey='page'){
 state.session=personaCtx(persona);
 state.cookies=scope==='one'?{company_scope:fixture.singleCompanyId}:{};
 const observed=await observeStatements(()=>serverTreeSnapshot(createElement(PayrollProcessPage,{searchParams:Promise.resolve(sp)})));
 const row={key,label,persona,scope,transactions:observed.transactions,statements:observed.statements.length,ms:Math.round(observed.ms)};
 console.log('PAYROLL_PROCESS_BUDGET '+JSON.stringify(row));
 measured[`${key}|${label}|${persona}|${scope}`]={transactions:row.transactions,statements:row.statements};
 expect(row.transactions,`${label} ${persona} ${scope} transactions`).toBeGreaterThan(0);
 expect(row.transactions,`${label} ${persona} ${scope} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
 expect(row.statements,`${label} ${persona} ${scope} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
 return {...observed,row};
}
/** The text a rendered subtree shows: its strings and its elements' children (class names and other props excluded). */
function text(node:unknown):string[]{
 if(typeof node==='string')return [node];
 if(Array.isArray(node))return node.flatMap(text);
 if(node===null||typeof node!=='object')return [];
 const n=node as Record<string,unknown>;
 return [...text(n.rendered),...text(((n.props??{}) as Record<string,unknown>).children)];
}
/** The Wizard's props (a client component, so a leaf with its props) and the text of every error banner that rendered
 * one (a server-rendered component, so its rendered output; an empty banner renders nothing). */
function read(tree:unknown){
 let wizard:Record<string,unknown>|null=null;const banners:string[]=[];
 const walk=(node:unknown)=>{
  if(node===null||typeof node!=='object')return;
  if(Array.isArray(node)){node.forEach(walk);return;}
  const n=node as Record<string,unknown>;const props=(n.props??{}) as Record<string,unknown>;
  if(n.type==='Wizard')wizard=props;
  if(n.type==='ErrorBanner'){const message=typeof props.message==='string'?props.message:text(n.rendered).join('');if(message)banners.push(message);}
  Object.values(n).forEach(walk);
 };
 walk(tree);
 return {wizard:wizard as {companies:{id:string}[];cyclesByCompany:Record<string,{id:string}[]>;existingRuns:{companyId:string}[]}|null,banners};
}
/** Active cycles per company, independently. */
async function cyclesOf(companyIds:readonly string[]){
 const rows=await owner.db.select({id:schema.payrollCycle.id,companyId:schema.payrollCycle.companyId}).from(schema.payrollCycle)
  .where(and(eq(schema.payrollCycle.tenantId,b.tenantId),isNull(schema.payrollCycle.archivedAt))).orderBy(asc(schema.payrollCycle.sortOrder),asc(schema.payrollCycle.name),asc(schema.payrollCycle.id));
 return Object.fromEntries(companyIds.map(id=>[id,rows.filter(r=>r.companyId===id).map(r=>({id:r.id}))]));
}
const refusals=(userId:string)=>owner.db.select({payload:schema.domainEvent.payload}).from(schema.domainEvent)
 .where(and(eq(schema.domainEvent.tenantId,b.tenantId),eq(schema.domainEvent.eventType,'payroll-data.accessed'),eq(schema.domainEvent.actorId,userId),
  sql`${schema.domainEvent.payload}->>'action' = 'refused'`)).orderBy(asc(schema.domainEvent.sequence));

describe('board 3a58ec92: Payroll Process at group scale',()=>{
 it('renders only payroll-administered companies and their cycles, in a bounded number of reads',async()=>{
  // One unmeasured render first: process-level caches fill once.
  state.session=personaCtx('group');state.cookies={};await serverTreeSnapshot(createElement(PayrollProcessPage,{searchParams:Promise.resolve({})}));
  const groupAll=await render('default','group','all'),groupOne=await render('default','group','one');
  const multiAll=await render('default','multi','all'),single=await render('default','single','all');
  expect(groupAll.row.statements,'71 companies cost no more statements than one').toBeLessThanOrEqual(groupOne.row.statements);
  expect(groupAll.row.transactions,'71 companies cost no more transactions than one').toBeLessThanOrEqual(groupOne.row.transactions);

  for(const [label,observed,companyIds] of [['group all',groupAll,fixture.companyIds],['multi all',multiAll,fixture.companyIds],
   ['group one',groupOne,[fixture.singleCompanyId]],['single',single,[fixture.singleCompanyId]]] as const){
   const {wizard,banners}=read(observed.result);
   expect(wizard,label).not.toBeNull();
   expect(banners,label).toEqual([]);
   expect(wizard!.companies.map(c=>c.id).sort(),label).toEqual([...companyIds].sort());
   const cycleIds=Object.fromEntries(Object.entries(wizard!.cyclesByCompany).map(([companyId,cycles])=>[companyId,cycles.map(c=>({id:c.id}))]));
   expect(cycleIds,label).toEqual(await cyclesOf(companyIds));
   expect(Object.values(cycleIds).flat().length,`${label} non-vacuous`).toBeGreaterThan(0);
   expect(wizard!.existingRuns.every(r=>companyIds.includes(r.companyId)),label).toBe(true);
  }
  // The reported pattern: employed at the group company, administering one operating company.
  const {wizard}=read(single.result);
  expect(wizard!.companies.map(c=>c.id)).not.toContain(b.companyId);
  expect(Object.keys(wizard!.cyclesByCompany)).toEqual([fixture.singleCompanyId]);
  // Non-vacuous: the group administrator's runs include the group company's processed runs.
  expect(read(groupAll.result).wizard!.existingRuns.some(r=>r.companyId===b.companyId)).toBe(true);
 },300_000);

 it('shows the one generic message for a refused request, and refuses and records resuming the employer\'s run',async()=>{
  const denied=await render('denied','single','all',{denied:'company'});
  expect(read(denied.result).banners).toEqual(['payroll.process.reason.NOT_AUTHORIZED']);
  const userId=fixture.personas.single.userId!;
  expect(await refusals(userId)).toEqual([]);
  const resumed=await render('resume employer run','single','all',{resume:employerRun},'resumeRefused');
  const {wizard,banners}=read(resumed.result);
  expect(wizard).toBeNull();
  expect(banners).toEqual(['payroll.process.reason.NOT_AUTHORIZED']);
  expect(await refusals(userId)).toEqual([{payload:{surface:'payroll_process',action:'refused',companyId:b.companyId,batchId:employerRun}}]);
  // The group administrator, who administers the employer's payroll, is sent to the processed run's own screen, as before.
  state.session=personaCtx('group');state.cookies={};
  await expect(serverTreeSnapshot(createElement(PayrollProcessPage,{searchParams:Promise.resolve({resume:employerRun})})))
   .rejects.toMatchObject({digest:`NEXT_REDIRECT;replace;/payroll/${employerRun}`});
 },300_000);
});
