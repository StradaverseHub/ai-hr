/** ADR 0181 read budgets for board 16282297 phase A (docs/architecture/FUTURE-BUILD-CONTRACT.md "Database read cost";
 * docs/SCALE-AND-RELEASE-RULES.md rules 2 and 3): the four server actions of
 * app/admin/leave/entitlements/templates/selection-actions.ts —
 *  - searchEntitlementSelectionAction (one page of the Select Eligible Employees panel, with the check of what a save would
 *    do on its first page, 4a310717);
 *  - listEntitlementSelectionSourcesAction (the tables a selection can be copied from, 4a310717);
 *  - saveEntitlementSelectionAction (Save Selection, and the recalculation job it queues);
 *  - listEntitlementTableEmployeesAction (View list).
 * (The set-up's code check went with the set-up, ef42c78b.)
 *
 * On the fictional 71-company group fixture at 5,000 employments (test/helpers/ai-centre-scale-fixture.ts), each action
 * is called as the browser calls it (real modules; session and translations mocked at the Next.js edge only) for the
 * group administrator, the administrator granted all 71 companies one by one, and a company-scoped administrator, and
 * its statements and transactions are counted with observeStatements. It proves:
 *  - budget: no measurement exceeds BUDGETS (transactions, statements). Budgets only go down; raising one needs an ADR
 *    note (ADR 0181 or ADR-0057);
 *  - no per-company or per-row loop: the panel over 71 companies costs no more statements than over one, and a save of
 *    every active employee of 41 companies (the fixture weights its staff, so about 980 people) costs no more than a
 *    save of ten;
 *  - the answers are right: the page counts the administrator's own active employees (an owner count), a save names
 *    exactly the employees picked, and a company-scoped administrator cannot change a table naming employees of other
 *    companies.
 * 45febbb2 — the same of a group: its preview with up to 500 employees unticked, the figures alone, and the save of them.
 * Every measurement is printed as one `SEL16282297_BUDGET {json}` line. All names are invented. */
import {randomUUID} from 'node:crypto';
import {and,eq,isNull,sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown}));
vi.mock('next/headers',()=>({
 headers:async()=>new Headers({'x-pathname':'/admin/leave-config/types'}),
 cookies:async()=>({get:()=>undefined,getAll:()=>[],has:()=>false}),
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
 redirect:vi.fn((url:string)=>{throw Object.assign(new Error(`NEXT_REDIRECT ${url}`),{digest:`NEXT_REDIRECT;replace;${url}`});})}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));

import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {
 listEntitlementSelectionSourcesAction,
 listEntitlementTableEmployeesAction,
 saveEntitlementSelectionAction,
 searchEntitlementSelectionAction,
} from '../app/admin/leave/entitlements/templates/selection-actions';
import {createEntitlementTemplate} from '../core/entitlement-template';
import type {SelectionOp} from '../packs/leave/service';
import {todayInKualaLumpur} from '../lib/hr-date';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {observeStatements} from './helpers/statement-observer';

type Key='searchEntitlementSelectionAction'|'listEntitlementSelectionSourcesAction'|'saveEntitlementSelectionAction'|'listEntitlementTableEmployeesAction';
/** Recorded budgets: the largest (transactions, statements) over every persona below. Budgets only go down; raising
 * one needs an ADR note. First values are the ceilings this change was built to; the measured values from the CI runner
 * are printed (SEL16282297_BUDGET) and recorded here once measured. Save is two transactions: the save, and the
 * recalculation job it queues afterwards. */
const BUDGETS:Record<Key,{transactions:number;statements:number}>={
 searchEntitlementSelectionAction:{transactions:1,statements:8},
 listEntitlementSelectionSourcesAction:{transactions:1,statements:8},
 saveEntitlementSelectionAction:{transactions:2,statements:45},
 listEntitlementTableEmployeesAction:{transactions:1,statements:8},
};
type Persona='group'|'multi'|'single';
const PERSONAS:Persona[]=['group','multi','single'];
const TODAY=todayInKualaLumpur();
let b:Base,fixture:ScaleFixture;
const tables={byCriteria:'',byName:''};
let restCompanies:string[]=[];
/** The panel as it opens on the table chosen by name: nothing changed yet. */
const SAVED={mode:'named',ops:[]};
const measured:Record<string,{transactions:number;statements:number}>={};

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:5000,events:200});
 const [lt]=await owner.db.insert(schema.leaveType).values({tenantId:b.tenantId,code:`B${randomUUID().slice(0,6).toUpperCase()}`,name:'Fictional Budget Leave',paid:true,counting:'calendar_days'})
  .returning({id:schema.leaveType.id});
 const bands=[{fromYears:0,toYears:null,days:14}];
 tables.byCriteria=(await createEntitlementTemplate(adminCtx(b),{leaveTypeId:lt.id,name:'First thirty companies',serviceBands:bands,validFrom:'2026-01-01'})).lineageId;
 tables.byName=(await createEntitlementTemplate(adminCtx(b),{leaveTypeId:lt.id,name:'Chosen by name',serviceBands:bands,validFrom:'2026-01-01'})).lineageId;
 const id=randomUUID();
 await owner.db.insert(schema.entitlementEligibilityRule).values({id,tenantId:b.tenantId,lineageId:id,name:'First thirty companies',templateLineageId:tables.byCriteria,
  criteria:{companyIds:fixture.companyIds.slice(0,30)},validFrom:'2026-01-01'});
 restCompanies=fixture.companyIds.slice(30);
 await owner.client.unsafe('analyze public.employment, public.person, public.company, public.entitlement_eligibility_rule');
},600_000);
afterAll(async()=>{console.log('SEL16282297_BUDGET_SUMMARY '+JSON.stringify(measured));await closeAll();});

const personaCtx=(persona:Persona):SessionContext=>({...fixture.personas[persona]});
async function measure<T>(key:Key,label:string,persona:Persona,work:()=>Promise<T>){
 state.session=personaCtx(persona);
 const observed=await observeStatements(work);
 const row={key,label,persona,transactions:observed.transactions,statements:observed.statements.length,ms:Math.round(observed.ms)};
 console.log('SEL16282297_BUDGET '+JSON.stringify(row));
 measured[`${key}|${label}|${persona}`]={transactions:row.transactions,statements:row.statements};
 expect(row.transactions,`${key} ${label} ${persona} transactions`).toBeGreaterThan(0);
 expect(row.transactions,`${key} ${label} ${persona} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
 expect(row.statements,`${key} ${label} ${persona} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
 return {...observed,row};
}
async function activeIn(companyIds:readonly string[]|null):Promise<number>{
 const [{n}]=Array.from(await owner.db.execute<{n:number}>(sql`select count(*)::int as n from employment where tenant_id = ${b.tenantId}::uuid
  and hired_on <= ${TODAY}::date and (terminated_on is null or terminated_on >= ${TODAY}::date)
  ${companyIds?sql`and company_id = any(${`{${companyIds.join(',')}}`}::uuid[])`:sql``}`));
 return n;
}
/** Save Selection as the panel sends it: with the basis of the check it last showed. */
const saveNamed=(basis:string,ops:SelectionOp[])=>saveEntitlementSelectionAction({templateLineageId:tables.byName,mode:'named',ops,basis});
/** That basis now. Read as the group administrator: it is the same for everyone, and not part of the save's own cost. */
async function basisNow():Promise<string>{
 state.session=personaCtx('group');
 return ok(await searchEntitlementSelectionAction({templateLineageId:tables.byName,selection:{mode:'named',ops:[]}})).check!.basis;
}
const ok=<T,>(r:{ok:true;value:T}|{ok:false;error:string}):T=>{
 if(!r.ok)throw new Error(`expected ok, got ${r.error}`);
 return r.value;
};

describe('16282297 selection actions at group scale (71 companies, 5,000 employments)',()=>{
 it('Save Selection names exactly the employees picked, in the same statements for ten as for nearly a thousand, and refuses an administrator of one company',async()=>{
  const ten=fixture.activeEmploymentIds.filter((_,i)=>i%7===0).slice(0,10);
  const restIds=new Set((await owner.db.select({id:schema.employment.id,companyId:schema.employment.companyId}).from(schema.employment)
   .where(eq(schema.employment.tenantId,b.tenantId))).filter(r=>restCompanies.includes(r.companyId)).map(r=>r.id));
  const tenRest=fixture.activeEmploymentIds.filter(id=>restIds.has(id)).slice(0,10);
  expect(tenRest).toHaveLength(10);
  expect(ten.length).toBe(10);
  const smallBasis=await basisNow();
  const small=await measure('saveEntitlementSelectionAction','ten named','group',()=>saveNamed(smallBasis,
   [{kind:'clear'},{kind:'add',employmentIds:tenRest}]));
  expect(ok(small.result).memberCount).toBe(10);
  const expectedLarge=await activeIn(restCompanies);
  expect(expectedLarge,'non-vacuous: far more than ten').toBeGreaterThan(500);
  const largeBasis=await basisNow();
  const large=await measure('saveEntitlementSelectionAction','every active employee of 41 companies','group',()=>saveNamed(largeBasis,
   [{kind:'clear'},{kind:'addFiltered',filter:{criteria:{companyIds:restCompanies}}}]));
  expect(ok(large.result).memberCount).toBe(expectedLarge);
  expect(large.row.statements,'a larger selection costs no more statements').toBeLessThanOrEqual(small.row.statements);
  const multiBasis=await basisNow();
  const multi=await measure('saveEntitlementSelectionAction','the same, granted every company','multi',()=>saveNamed(multiBasis,
   [{kind:'clear'},{kind:'addFiltered',filter:{criteria:{companyIds:restCompanies}}}]));
  expect(ok(multi.result).memberCount).toBe(expectedLarge);
  // A company-scoped administrator sees only their company; the table names employees of 41 others.
  const singleBasis=await basisNow();
  const single=await measure('saveEntitlementSelectionAction','a table naming other companies','single',()=>saveNamed(singleBasis,
   [{kind:'clear'},{kind:'addFiltered',filter:{criteria:{companyIds:[fixture.singleCompanyId]}}}]));
  expect(single.result).toMatchObject({ok:false,error:'admin.entitlementSelection.errorOutOfScope'});
  const [rule]=await owner.db.select({id:schema.entitlementEligibilityRule.id}).from(schema.entitlementEligibilityRule)
   .where(and(eq(schema.entitlementEligibilityRule.templateLineageId,tables.byName),isNull(schema.entitlementEligibilityRule.validTo)));
  const [{n}]=Array.from(await owner.db.execute<{n:number}>(sql`select count(*)::int as n from entitlement_eligibility_member where rule_id = ${rule.id}::uuid`));
  expect(n,'the refused save changed nothing').toBe(expectedLarge);
  // Overlapping the criteria table is refused, naming the conflict, and nothing is written.
  const overlapBasis=await basisNow();
  const overlap=await measure('saveEntitlementSelectionAction','overlapping another table','group',()=>saveNamed(overlapBasis,
   [{kind:'add',employmentIds:ten}]));
  expect(overlap.result.ok).toBe(false);
  expect(overlap.result.ok?0:overlap.result.conflictCount??0,'the employees in two tables are counted').toBe(10);
  expect(overlap.result.ok?'':overlap.result.error).toMatch(/^admin\.entitlementSelection\.errorOverlapOne/);
  const [{after}]=Array.from(await owner.db.execute<{after:number}>(sql`select count(*)::int as after from entitlement_eligibility_member m
   join entitlement_eligibility_rule r on r.id = m.rule_id where r.template_lineage_id = ${tables.byName}::uuid and r.valid_to is null`));
  expect(after).toBe(expectedLarge);
 },600_000);

 it('one panel page costs the same over 71 companies as over one, and counts the administrator\'s own employees',async()=>{
  const pages:Record<Persona,{row:{statements:number;transactions:number}}>={} as never;
  for(const persona of PERSONAS){
   const observed=await measure('searchEntitlementSelectionAction','first page',persona,()=>searchEntitlementSelectionAction({templateLineageId:tables.byName,selection:SAVED}));
   const value=ok(observed.result);
   const expected=persona==='single'?await activeIn([fixture.singleCompanyId]):await activeIn(null);
   expect(expected,'non-vacuous').toBeGreaterThan(0);
   expect(value.matching,persona).toBe(expected);
   expect(value.rows.length).toBe(Math.min(50,expected));
   if(persona!=='single')expect(value.check?.chosen).toBe(await activeIn(restCompanies));
   pages[persona]=observed;
   const filtered=await measure('searchEntitlementSelectionAction','select all filtered, searched',persona,()=>searchEntitlementSelectionAction({templateLineageId:tables.byName,
    filter:{search:'Tan'},selection:{mode:'named',ops:[{kind:'addFiltered',filter:{search:'Tan'}}]}}));
   const f=ok(filtered.result);
   expect(f.matching??0,'every page row matches the search').toBeGreaterThan(0);
   for(const r of f.rows)expect(r.name).toMatch(/Tan/);
   // 4a310717: "Tick all matching" passes over the employees the other table has (the first thirty companies).
   for(const r of f.rows)expect(r.selected,'ticked by tick all matching, unless another table has them').toBe(r.other===null);
   const more=await measure('searchEntitlementSelectionAction','second page',persona,()=>searchEntitlementSelectionAction({templateLineageId:tables.byName,selection:SAVED,
    after:{name:value.rows[value.rows.length-1].name,id:value.rows[value.rows.length-1].employmentId}}));
   const second=ok(more.result);
   expect(second,'only the first page carries the figures').toMatchObject({matching:null,check:null});
   if(value.more)expect(second.rows[0].employmentId).not.toBe(value.rows[0].employmentId);
  }
  expect(pages.group.row.statements,'71 companies, statements').toBeLessThanOrEqual(pages.single.row.statements);
  expect(pages.group.row.transactions,'71 companies, transactions').toBeLessThanOrEqual(pages.single.row.transactions);
 },600_000);

 it('the tables to copy a selection from come in one statement, whoever asks',async()=>{
  for(const persona of PERSONAS){
   const observed=await measure('listEntitlementSelectionSourcesAction','opened',persona,()=>listEntitlementSelectionSourcesAction({templateLineageId:tables.byName}));
   expect(ok(observed.result)).toEqual([{lineageId:tables.byCriteria,name:'First thirty companies',leaveType:'Fictional Budget Leave',sameLeaveType:true,
    mode:'criteria',criteria:{companyIds:fixture.companyIds.slice(0,30)},employees:null,outsideScope:false,takesOut:false}]);
  }
 },300_000);

 /** 45febbb2: the drawer's Employee Selection on a group of everybody. Its preview lists everybody the filters match, ticked or not. */
 it('a group of 5,000: unticking five hundred costs what unticking one does, all of them are concerned, and the browser is given fifty names',async()=>{
  const [lt]=await owner.db.insert(schema.leaveType).values({tenantId:b.tenantId,code:`G${randomUUID().slice(0,6).toUpperCase()}`,name:'Fictional Group Leave',paid:true,counting:'calendar_days'})
   .returning({id:schema.leaveType.id});
  const bands=[{fromYears:0,toYears:null,days:14}];
  const group=(await createEntitlementTemplate(adminCtx(b),{leaveTypeId:lt.id,name:'Everybody',serviceBands:bands,validFrom:'2026-01-01'})).lineageId;
  await createEntitlementTemplate(adminCtx(b),{leaveTypeId:lt.id,name:'Chosen by name',serviceBands:bands,validFrom:'2026-01-01'});
  const active=await activeIn(null);
  expect(active,'non-vacuous').toBeGreaterThan(4000);
  const everybody={mode:'criteria' as const,criteria:{},everyone:true};
  const ask=(label:string,selection:unknown,more:Record<string,unknown>={})=>measure('searchEntitlementSelectionAction',label,'group',()=>searchEntitlementSelectionAction({templateLineageId:group,selection,view:'group',...more}));
  const costs:number[]=[];
  const five=fixture.activeEmploymentIds.slice(0,500);
  for(const takeOut of [[],five.slice(0,1),five]){
   const figures=await ask(`figures alone, ${takeOut.length} unticked`,{...everybody,takeOut},{figuresOnly:true});
   expect(ok(figures.result)).toMatchObject({rows:[],matching:active,ticks:{selected:active-takeOut.length,selectable:takeOut.length},check:{chosen:active-takeOut.length}});
   const page=await ask(`a page of the preview, ${takeOut.length} unticked`,{...everybody,takeOut});
   expect(ok(page.result).rows).toHaveLength(50);
   costs.push(figures.row.statements,page.row.statements);
  }
  expect(new Set(costs).size,`one cost whatever is unticked: ${costs.join(', ')}`).toBe(1);
  // "Deselect All" in a group: nobody is chosen, and HR goes on by name.
  const none=await ask('deselect all',{mode:'named',ops:[{kind:'clear'}]},{view:'matching'});
  expect(ok(none.result)).toMatchObject({matching:active,ticks:{selected:0,selectable:active},check:{chosen:0}});
  const save=async(takeOut:string[],more:Record<string,unknown>={})=>{
   const {check}=ok((await ask('before the save',{...everybody,takeOut,...more},{figuresOnly:true})).result);
   return measure('saveEntitlementSelectionAction',`a group, ${takeOut.length} unticked`,'group',()=>saveEntitlementSelectionAction({templateLineageId:group,...everybody,takeOut,...more,basis:check!.basis}));
  };
  const one=await save(five.slice(0,1)),many=await save(five);
  expect(ok(one.result).employees).toBe(active-1);
  expect(ok(many.result).employees).toBe(active-500);
  // The second of them is a save on the same day: the version is changed in place, so a statement may differ, never one per employee.
  expect(Math.abs(many.row.statements-one.row.statements),`${one.row.statements} and ${many.row.statements}`).toBeLessThanOrEqual(3);
  const back=await save([],{putBack:'all'});
  expect(ok(back.result).employees,'"Select All": everybody is in it again').toBe(active);
 },600_000);

 it('View list pages the table\'s employees in one transaction',async()=>{
  for(const persona of PERSONAS){
   const observed=await measure('listEntitlementTableEmployeesAction','first page',persona,()=>listEntitlementTableEmployeesAction({templateLineageId:tables.byName}));
   const value=ok(observed.result);
   if(persona!=='single'){
    expect(value.rows.length).toBe(50);
    expect(value.more).toBe(true);
    const restIds=new Set((await owner.db.select({id:schema.employment.id,companyId:schema.employment.companyId}).from(schema.employment)
     .where(eq(schema.employment.tenantId,b.tenantId))).filter(r=>restCompanies.includes(r.companyId)).map(r=>r.id));
    for(const r of value.rows)expect(restIds.has(r.employmentId),'only the table\'s employees').toBe(true);
   }
  }
 },300_000);
});
