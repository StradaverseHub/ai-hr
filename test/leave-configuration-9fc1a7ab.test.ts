/** Board 9fc1a7ab (Stage 1) — Leave > Settings > Leave Configuration: the Leave Policy and Entitlement Table steps,
 * the checks behind activation, the archive pre-check and "Duplicate as new leave type", at group scale (ADR 0181 read budgets;
 * FUTURE-BUILD-CONTRACT "Database read cost"; docs/SCALE-AND-RELEASE-RULES.md).
 *
 * On the fictional 71-company group fixture (test/helpers/ai-centre-scale-fixture.ts), for the group administrator,
 * an administrator granted all 71 companies one by one, and a one-company administrator:
 *  - the two pages and the duplicate action stay within BUDGETS, which do not grow with the persona's companies;
 *  - the answer for one employee under every leave type (`employeeAssignmentOverviewFor`, asked by the Entitlement Table step
 *    since ef42c78b folded Employee Assignment into it) answers what the engine answers (`explainEntitlementEligibilityFor` and the
 *    resolver) for a criteria-matched employee and an employee no rule selects, and its "covered" count matches an
 *    independent read of the fixture;
 *  - an employee outside a one-company administrator's companies is not looked up (non-vacuous: the group
 *    administrator sees them), and a signed-in employee is refused both pages;
 *  - a blocking check refuses activation through the existing archive/restore service, and the
 *    activation goes through once it is fixed;
 *  - a duplicate copies the settings and the running tables, starts inactive, and copies no balance, no assignment
 *    rule and no application; an inactive type is not in the apply menu;
 *  - the old addresses redirect to the new tabs.
 * BUDGETS are first-measurement ceilings, to be pinned to the CI measurements. All names are invented. */
import {randomUUID} from 'node:crypto';
import {createElement,isValidElement} from 'react';
import {and,eq,inArray,isNull} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown,cookies:{} as Record<string,string>,path:'/admin/leave-config/policy'}));
vi.mock('next/headers',()=>({
 headers:async()=>new Headers({'x-pathname':state.path}),
 cookies:async()=>({get:(name:string)=>name in state.cookies?{name,value:state.cookies[name]}:undefined,
  getAll:()=>Object.entries(state.cookies).map(([name,value])=>({name,value})),has:(name:string)=>name in state.cookies}),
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

import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import LeavePolicyPage from '../app/admin/leave-config/policy/page';
import LeaveTypesPage from '../app/admin/leave-config/types/page';
import {LeaveTypeList} from '../app/admin/leave-config/types/leave-type-list';
import {LeaveTypeListScreen} from '../app/admin/leave-config/types/leave-type-list-screen';
import LeaveConfigAssignmentPage from '../app/admin/leave-config/assignment/page';
import {readEmployeeTablesAction} from '../app/admin/leave-config/entitlement-tables/coverage-actions';
import LeaveConfigEntitlementTablesPage from '../app/admin/leave-config/entitlement-tables/page';
import {duplicateLeaveTypeAction} from '../app/admin/actions';
import {archiveLeaveType,createLeaveType,duplicateLeaveType,leaveTypeArchiveCheck} from '../core/admin';
import {employeeAssignmentOverviewFor,listEligibleLeaveTypesFor} from '../core/read';
import {createEligibilityRule,createEntitlementTemplate,explainEntitlementEligibilityFor} from '../core/entitlement-template';
import {todayInKualaLumpur} from '../lib/hr-date';
import {closeAll,entitledCtx,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {explainStatements,observeStatements,type Captured} from './helpers/statement-observer';
import {serverTreeSnapshot} from './helpers/server-tree-snapshot';

/** Ceilings from the first CI measurement (group persona: policy 22 transactions / 47 statements, assignment 18 / 45,
 * assignment look-up 19 / 52, duplicate 1 / 14; the same for all three personas), with a small statement margin. The page counts are the Leave Type page's own reads (the policy tab draws it)
 * plus the shared Leave Configuration header and map; none grows with the persona's companies (asserted below).
 * Merged with batch10c: the Leave Type page reads each type's minimum days and whether it has applications in one
 * more statement (0a9934e0 `listLeaveTypeApplicationRules`), measured at policy 23 / 49 in CI run 50336591164.
 * a32e894e revision 4: Employee Assignment with a leave type in the address draws that leave type's own header, which is
 * one more small read (the leave type by its id, also the browser title), measured at 19 / 51 in CI run 51256687730.
 * ef42c78b: Employee Assignment is a redirect. What it showed is on the Entitlement Table step, measured at 18 / 41 (Employee
 * Assignment had 19 / 51); the look-up is an action of its own, 2 / 9, asked only when somebody is looked up. CI run 51944160745.
 * 4a310717: Leave Policy draws no table and no review, so it reads neither: measured at 8 / 16 (it was 23 / 49) in CI run 52214604230.
 * e0a606e2: the leave type page no longer reads the AI name mark (one transaction of two statements): policy 7 / 14. */
const BUDGETS={policy:{transactions:7,statements:14},tables:{transactions:18,statements:43},
 lookup:{transactions:2,statements:11},duplicate:{transactions:1,statements:16}};
type Persona='group'|'multi'|'single';
let b:Base,fixture:ScaleFixture;
let typeId:string,inSingle:string,outsider:string,t1Lineage:string;
const measured:Record<string,unknown>={};
const today=todayInKualaLumpur();

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:3000,events:200});
 const active=new Set(fixture.activeEmploymentIds);
 const rows=await owner.db.select({id:schema.employment.id,companyId:schema.employment.companyId}).from(schema.employment)
  .where(eq(schema.employment.tenantId,b.tenantId));
 inSingle=rows.find(r=>active.has(r.id)&&r.companyId===fixture.singleCompanyId)!.id;
 outsider=rows.find(r=>active.has(r.id)&&r.companyId!==fixture.singleCompanyId)!.id;
 // A leave type with two tables: a criteria rule sends the one-company administrator's company to Table A; nobody is
 // sent to Table B and there is no default, so everyone else is reached by no table.
 const ctx=fixture.personas.group;
 const created=await createLeaveType(ctx,{counting:'calendar_days',code:'FICT_POLICY_9FC',name:'Fictional Policy Leave 9fc',category:'operational',active:true}) as {id:string};
 typeId=created.id;
 const tA=await createEntitlementTemplate(ctx,{leaveTypeId:typeId,name:'Fictional Table A',serviceBands:[{fromYears:0,toYears:null,days:12}],validFrom:'2020-01-01'});
 await createEntitlementTemplate(ctx,{leaveTypeId:typeId,name:'Fictional Table B',serviceBands:[{fromYears:0,toYears:null,days:7}],validFrom:'2020-01-01'});
 t1Lineage=tA.lineageId;
 await createEligibilityRule(ctx,{name:'Fictional Single Company Rule',templateLineageId:t1Lineage,criteria:{companyIds:[fixture.singleCompanyId]},validFrom:'2020-01-01'});
 // A balance on the source, so "never copies balances" is not vacuous.
 await owner.db.insert(schema.leaveLedger).values({tenantId:b.tenantId,employmentId:inSingle,leaveTypeId:typeId,entryType:'adjustment',days:'2',effectiveOn:today});
},600_000);
afterAll(async()=>{console.log('LEAVE_CONFIGURATION_BUDGET_SUMMARY '+JSON.stringify(measured));await closeAll();});

const personaCtx=(persona:Persona):SessionContext=>({...fixture.personas[persona]});
const renderPolicy=(sp:Record<string,string>)=>serverTreeSnapshot(createElement(LeavePolicyPage,{searchParams:Promise.resolve(sp)}));
/** 10581fd1 — a step of one leave type: a view of the leave type's one page. */
const renderStep=(view:'policy'|'tables',sp:Record<string,string>={})=>serverTreeSnapshot(createElement(LeaveTypesPage,{searchParams:Promise.resolve({view,leaveType:typeId,...sp})}));
/** Where a page of its own sends an older address on, in the browser. */
const sentOnBy=(page:unknown)=>leaves(page,n=>typeof (n.props as Record<string,unknown>).to==='string').map(props=>props.to);
/** What the list hands one leave type's controls, as it is (a snapshot drops booleans): the notes the Duplicate prompt shows. */
async function duplicatePrompt(ctx:SessionContext,leaveTypeId:string){
 state.session=ctx;
 const screen=elementOf(await LeaveTypesPage({searchParams:Promise.resolve({duplicate:leaveTypeId})}),LeaveTypeListScreen)!;
 expect(screen,'an older duplicate link opens the list').toBeTruthy();
 const list=elementOf(await LeaveTypeListScreen(screen),LeaveTypeList)!;
 expect(list.duplicateNow,'with that leave type\'s prompt open').toBe(leaveTypeId);
 return list.rows.find(row=>row.id===leaveTypeId)!;
}
function elementOf<P>(node:unknown,type:(props:P)=>unknown):P|null{
 if(Array.isArray(node)){for(const child of node){const found=elementOf(child,type);if(found)return found;}return null;}
 if(!isValidElement(node))return null;
 return node.type===type?node.props as P:elementOf((node.props as {children?:unknown}).children,type);
}
const renderTables=(sp:Record<string,string>)=>serverTreeSnapshot(createElement(LeaveConfigEntitlementTablesPage,{searchParams:Promise.resolve(sp)}));
/** An Employee Assignment address: where it opens now. */
const forwarded=(sp:Record<string,string>)=>redirectOf(async()=>LeaveConfigAssignmentPage({searchParams:Promise.resolve(sp)}));
async function measure(label:string,persona:Persona,run:()=>Promise<unknown>,budget:keyof typeof BUDGETS){
 state.session=personaCtx(persona);state.cookies={};
 const observed=await observeStatements(run);
 const row={label,persona,transactions:observed.transactions,statements:observed.statements.length,ms:Math.round(observed.ms)};
 console.log('LEAVE_CONFIGURATION_BUDGET '+JSON.stringify(row));
 measured[`${label}|${persona}`]=row;
 expect(row.transactions,`${label} ${persona} transactions`).toBeGreaterThan(0);
 expect(row.transactions,`${label} ${persona} transactions`).toBeLessThanOrEqual(BUDGETS[budget].transactions);
 expect(row.statements,`${label} ${persona} statements`).toBeLessThanOrEqual(BUDGETS[budget].statements);
 return {...observed,row};
}
async function databaseMs(label:string,statements:readonly Captured[]){
 let total=0;
 for(const e of await explainStatements(statements)){
  if(e.executionMs!==null)total+=e.executionMs+(e.planningMs??0);
  if(e.executionMs!==null&&e.executionMs>5)console.log('LEAVE_CONFIGURATION_EXPLAIN '+JSON.stringify({label,sql:e.sql.slice(0,160),executionMs:e.executionMs}));
 }
 measured[`db|${label}`]=Math.round(total*100)/100;
}
function leaves(tree:unknown,match:(node:Record<string,unknown>)=>boolean):Record<string,unknown>[]{
 const out:Record<string,unknown>[]=[];
 const walk=(node:unknown)=>{
  if(node===null||typeof node!=='object')return;
  if(Array.isArray(node)){node.forEach(walk);return;}
  const n=node as Record<string,unknown>;
  if(n.props&&match(n)){out.push(n.props as Record<string,unknown>);}
  Object.values(n).forEach(walk);
 };
 walk(tree);return out;
}
const byTestId=(tree:unknown,id:string)=>leaves(tree,n=>(n.props as Record<string,unknown>)['data-testid']===id);
const noWider=(wide:{row:{statements:number}},narrow:{row:{statements:number}})=>expect(wide.row.statements,'statements do not grow with scope').toBeLessThanOrEqual(narrow.row.statements);
const redirectOf=async(run:()=>Promise<unknown>)=>{
 try{await run();}catch(e){const m=/NEXT_REDIRECT (.*)$/.exec(String((e as Error).message));if(m)return m[1];throw e;}
 throw new Error('expected a redirect');
};

describe('9fc1a7ab: Leave Configuration at group scale',()=>{
 it('the Leave Policy tab renders within budget for every persona, and shows no review',async()=>{
  // a32e894e revision 4 — the tab belongs to one leave type; without one the address is the list, which has no steps.
  state.session=personaCtx('group');await renderStep('policy');
  const runs=[] as Awaited<ReturnType<typeof measure>>[];
  for(const persona of ['group','multi','single'] as const)runs.push(await measure('policy',persona,()=>renderStep('policy'),'policy'));
  noWider(runs[0],runs[2]);noWider(runs[1],runs[2]);
  await databaseMs('policy group',runs[0].statements);
  expect(byTestId(runs[0].result,'leave-type-header'),'the leave type is drawn').toHaveLength(1);
  expect(byTestId(runs[0].result,'leave-policy-review'),'4a310717: not on Leave Policy').toHaveLength(0);
  // 565e61c4 — nor anywhere else: a saved address of that page opens Basic Information.
  expect(await redirectOf(()=>serverTreeSnapshot(createElement(LeaveTypesPage,{searchParams:Promise.resolve({view:'review',leaveType:typeId})})))).toBe(`/admin/leave-config/types?leaveType=${typeId}`);
 },600_000);

 it('the Entitlement Table step renders within budget, and the look-up equals the engine for a matched and an unmatched employee',async()=>{
  // Drawn once before it is measured: it is the first page here to ask for many reads at once, and the connections it opens
  // ask the server for its types (the policy page did that while it still read the tables).
  state.session=personaCtx('group');await renderStep('tables');
  const runs=[] as Awaited<ReturnType<typeof measure>>[];
  for(const persona of ['group','multi','single'] as const)runs.push(await measure('tables',persona,()=>renderStep('tables'),'tables'));
  noWider(runs[0],runs[2]);
  await databaseMs('tables group',runs[0].statements);
  const lookup=await measure('lookup','group',()=>readEmployeeTablesAction({employmentId:inSingle}),'lookup');
  const looked=lookup.result as Awaited<ReturnType<typeof readEmployeeTablesAction>>;
  expect(looked.ok&&looked.value?.employee.id).toBe(inSingle);
  expect(looked.ok&&looked.value?.rows).toEqual(await employeeAssignmentOverviewFor(personaCtx('group'),{employmentId:inSingle,asOf:today}));
  const ctx=personaCtx('group');
  for(const employmentId of [inSingle,outsider]){
   const overview=(await employeeAssignmentOverviewFor(ctx,{employmentId,asOf:today}))!;
   const row=overview.find(r=>r.leaveTypeId===typeId)!;
   expect(row,'the test type is listed').toBeTruthy();
   const explained=await explainEntitlementEligibilityFor(ctx,{employmentId,leaveTypeId:typeId,asOf:today});
   expect(row.tableName).toBe(explained.winner?.templateName??null);
   expect(row.ruleName).toBe(explained.winner?.ruleName??null);
   expect(row.hasTables).toBe(true);
   // Every other active leave type: the same answer as the single-type explanation.
   for(const other of overview.filter(r=>r.leaveTypeId!==typeId).slice(0,4)){
    const e=await explainEntitlementEligibilityFor(ctx,{employmentId,leaveTypeId:other.leaveTypeId,asOf:today});
    expect(other.tableLineageId,other.leaveTypeName).toBe(e.winner?.templateLineageId??null);
   }
  }
  // Independent expected values: the criteria rule reaches the one-company administrator's company only.
  const matched=(await employeeAssignmentOverviewFor(ctx,{employmentId:inSingle,asOf:today}))!.find(r=>r.leaveTypeId===typeId)!;
  expect(matched).toMatchObject({tableName:'Fictional Table A',via:'rule',ruleName:'Fictional Single Company Rule'});
  const unmatched=(await employeeAssignmentOverviewFor(ctx,{employmentId:outsider,asOf:today}))!.find(r=>r.leaveTypeId===typeId)!;
  expect(unmatched).toMatchObject({tableName:null,via:null});
 },600_000);

 it('does not look up an employee outside a one-company administrator\'s companies; refuses a non-administrator',async()=>{
  state.session=personaCtx('group');
  expect(await readEmployeeTablesAction({employmentId:outsider})).toMatchObject({ok:true,value:{employee:{id:outsider}}});
  expect(await employeeAssignmentOverviewFor(personaCtx('single'),{employmentId:outsider,asOf:today})).toBeNull();
  state.session=personaCtx('single');
  expect(await readEmployeeTablesAction({employmentId:outsider}),'not a word about somebody of another company').toEqual({ok:true,value:null});
  const [emp]=await owner.db.select({personId:schema.employment.personId}).from(schema.employment).where(eq(schema.employment.id,inSingle));
  state.session={...(await entitledCtx(b,['employee'])),personId:emp.personId,roles:['employee'],grants:[{role:'employee',companyId:null}]};
  expect(await redirectOf(()=>renderTables({})),'requireAdmin sends a non-administrator home').toBe('/');
  expect(await redirectOf(()=>renderTables({leaveType:typeId})),'and does not send the address on for them').toBe('/');
  for(const view of ['policy','tables'] as const)expect(await redirectOf(()=>renderStep(view)),view).toBe('/');
  expect(await redirectOf(()=>readEmployeeTablesAction({employmentId:inSingle}))).toBe('/');
  expect(await redirectOf(()=>renderPolicy({}))).toBe('/');
  expect(await redirectOf(()=>renderPolicy({leaveType:typeId}))).toBe('/');
 },300_000);

 // a32e894e revision 4: the question shows the waiting applications only, so that is all it reads.
 it('the Make inactive question counts the applications still waiting, against an independent read',async()=>{
  const ask=()=>leaveTypeArchiveCheck(personaCtx('group'),{leaveTypeId:typeId});
  const waiting=(await owner.db.select({id:schema.leaveRequest.id}).from(schema.leaveRequest).where(and(eq(schema.leaveRequest.leaveTypeId,typeId),eq(schema.leaveRequest.status,'pending')))).length;
  const [name]=await owner.db.select({name:schema.leaveType.name}).from(schema.leaveType).where(eq(schema.leaveType.id,typeId));
  expect(await ask()).toEqual({leaveTypeId:typeId,name:name.name,archived:false,pendingApplications:waiting});
  const [request]=await owner.db.insert(schema.leaveRequest).values({tenantId:b.tenantId,employmentId:inSingle,leaveTypeId:typeId,startDate:today,endDate:today,days:'1.00',status:'pending'}).returning({id:schema.leaveRequest.id});
  expect((await ask())!.pendingApplications).toBe(waiting+1);
  await owner.db.delete(schema.leaveRequest).where(eq(schema.leaveRequest.id,request.id));
 },300_000);

 it('activation is refused while a blocking check is open, and goes through once fixed',async()=>{
  const ctx=personaCtx('group');
  const created=await createLeaveType(ctx,{counting:'calendar_days',code:'FICT_ROUND_9FC',name:'Fictional Rounding Leave 9fc',category:'operational',active:false}) as {id:string};
  // A custom entitlement rounding table the editor's own validator rejects (an event cycle with no days per event is
  // the other blocking check, but leave_type_event_quota_check already makes it unstorable).
  await owner.db.update(schema.leaveType).set({entitlementRoundingMethod:'custom',entitlementRoundingBands:[{from:'0.50',to:'0.20',roundTo:'up'}]}).where(eq(schema.leaveType.id,created.id));
  await expect(archiveLeaveType(ctx,{id:created.id,archived:false})).rejects.toThrow(/cannot be made active yet/);
  const [still]=await owner.db.select({archivedAt:schema.leaveType.archivedAt}).from(schema.leaveType).where(eq(schema.leaveType.id,created.id));
  expect(still.archivedAt,'refused: still inactive').not.toBeNull();
  await owner.db.update(schema.leaveType).set({entitlementRoundingMethod:'up',entitlementRoundingBands:null}).where(eq(schema.leaveType.id,created.id));
  await archiveLeaveType(ctx,{id:created.id,archived:false});
  const [now]=await owner.db.select({archivedAt:schema.leaveType.archivedAt}).from(schema.leaveType).where(eq(schema.leaveType.id,created.id));
  expect(now.archivedAt).toBeNull();
 },300_000);

 it('activation is refused while Maximum consecutive leave is below the Minimum days per application (0a9934e0)',async()=>{
  const ctx=personaCtx('group');
  const created=await createLeaveType(ctx,{counting:'calendar_days',code:'FICT_MIN_9FC',name:'Fictional Minimum Leave 9fc',category:'operational',active:false}) as {id:string};
  // updateLeaveType refuses to save this pair; written directly, as a row could have reached it before the rule.
  await owner.db.update(schema.leaveType).set({minDaysPerApplication:'3.00',maxConsecutiveDays:'2.00',maxConsecutiveUnit:'calendar_days'}).where(eq(schema.leaveType.id,created.id));
  await expect(archiveLeaveType(ctx,{id:created.id,archived:false})).rejects.toThrow(/cannot be less than “Minimum days per application”/);
  const [still]=await owner.db.select({archivedAt:schema.leaveType.archivedAt}).from(schema.leaveType).where(eq(schema.leaveType.id,created.id));
  expect(still.archivedAt,'refused: still inactive').not.toBeNull();
  // Equal figures are what the save allows, so activation goes through.
  await owner.db.update(schema.leaveType).set({maxConsecutiveDays:'3.00'}).where(eq(schema.leaveType.id,created.id));
  await archiveLeaveType(ctx,{id:created.id,archived:false});
  const [now]=await owner.db.select({archivedAt:schema.leaveType.archivedAt}).from(schema.leaveType).where(eq(schema.leaveType.id,created.id));
  expect(now.archivedAt).toBeNull();
 },300_000);

 it('duplicate copies settings and running tables, starts inactive, and copies no balance, rule or application',async()=>{
  const fd=new FormData();
  fd.set('sourceId',typeId);fd.set('code','FICT_COPY_9FC');fd.set('name','Fictional Policy Leave 9fc (copy)');
  // 0a9934e0 (migration 10170) — the Step 1 minimum and its message are leave type settings too: set on the source so
  // their copy is not vacuous, and cleared again after.
  const [prior]=await owner.db.select({customMessages:schema.leaveType.customMessages}).from(schema.leaveType).where(eq(schema.leaveType.id,typeId));
  await owner.db.update(schema.leaveType).set({minDaysPerApplication:'1.50',customMessages:{...((prior.customMessages as Record<string,string>|null)??{}),minDaysPerApplication:'Fictional minimum message'}}).where(eq(schema.leaveType.id,typeId));
  let target='';
  const run=await measure('duplicate','group',async()=>{const done=await duplicateLeaveTypeAction(fd);if(!done.ok||!done.navigate)throw new Error('expected an address to open');target=done.navigate;},'duplicate');
  expect(run.row.transactions).toBeGreaterThan(0);
  expect(target).toMatch(/^\/admin\/leave-config\/types\?view=policy&/);
  const [copy]=await owner.db.select().from(schema.leaveType).where(and(eq(schema.leaveType.tenantId,b.tenantId),eq(schema.leaveType.code,'FICT_COPY_9FC')));
  const [source]=await owner.db.select().from(schema.leaveType).where(eq(schema.leaveType.id,typeId));
  expect(copy.archivedAt,'starts inactive').not.toBeNull();
  // a32e894e revision 4 — it answers with the copy's own screen, named in the address, and the dialog goes there.
  expect(new URL(target,'http://app.test').searchParams.get('leaveType')).toBe(copy.id);
  expect(copy.role).toBeNull();
  for(const k of ['paid','counting','accrualMethod','durations','requiresDocument','eligibility','yearCycleOverride','category','minDaysPerApplication','customMessages'] as const)
   expect(copy[k],k).toEqual(source[k]);
  expect(copy.minDaysPerApplication).toBe('1.50');
  expect((copy.customMessages as Record<string,string>|null)?.minDaysPerApplication).toBe('Fictional minimum message');
  await owner.db.update(schema.leaveType).set({minDaysPerApplication:null,customMessages:prior.customMessages}).where(eq(schema.leaveType.id,typeId));
  const tables=await owner.db.select({name:schema.entitlementTemplate.name,lineageId:schema.entitlementTemplate.lineageId,serviceBands:schema.entitlementTemplate.serviceBands})
   .from(schema.entitlementTemplate).where(eq(schema.entitlementTemplate.leaveTypeId,copy.id));
  expect(tables.map(t=>t.name).sort()).toEqual(['Fictional Table A','Fictional Table B']);
  expect(tables.find(t=>t.name==='Fictional Table A')!.serviceBands).toEqual([{fromYears:0,toYears:null,days:12}]);
  expect(tables.some(t=>t.lineageId===t1Lineage),'new lineages, not the source\'s').toBe(false);
  const rules=await owner.db.select({id:schema.entitlementEligibilityRule.id}).from(schema.entitlementEligibilityRule)
   .where(inArray(schema.entitlementEligibilityRule.templateLineageId,tables.map(t=>t.lineageId)));
  expect(rules).toHaveLength(0);
  const sourceLedger=await owner.db.select({id:schema.leaveLedger.id}).from(schema.leaveLedger).where(eq(schema.leaveLedger.leaveTypeId,typeId));
  expect(sourceLedger.length,'the source has a balance').toBeGreaterThan(0);
  expect(await owner.db.select({id:schema.leaveLedger.id}).from(schema.leaveLedger).where(eq(schema.leaveLedger.leaveTypeId,copy.id))).toHaveLength(0);
  expect(await owner.db.select({id:schema.leaveRequest.id}).from(schema.leaveRequest).where(eq(schema.leaveRequest.leaveTypeId,copy.id))).toHaveLength(0);
  // Inactive: not offered in the apply menu (the source, active, is the non-vacuous side of the same read).
  const menu=await listEligibleLeaveTypesFor(personaCtx('group'),inSingle);
  expect(menu.map(t=>t.id)).toContain(typeId);
  expect(menu.map(t=>t.id)).not.toContain(copy.id);
  // A duplicate code is refused and creates nothing.
  const again=new FormData();again.set('sourceId',typeId);again.set('code','FICT_COPY_9FC');again.set('name','Fictional Another Copy 9fc');
  state.session=personaCtx('group');
  expect(await duplicateLeaveTypeAction(again)).toMatchObject({ok:false,error:expect.stringMatching(/\S/)});
  expect(await owner.db.select({id:schema.leaveType.id}).from(schema.leaveType)
   .where(and(eq(schema.leaveType.tenantId,b.tenantId),eq(schema.leaveType.name,'Fictional Another Copy 9fc'),isNull(schema.leaveType.archivedAt)))).toHaveLength(0);
 },300_000);

 it('old addresses redirect to the new tabs',async()=>{
  state.session=personaCtx('group');
  const tpl=(await owner.db.select({lineageId:schema.entitlementTemplate.lineageId}).from(schema.entitlementTemplate).where(eq(schema.entitlementTemplate.leaveTypeId,typeId)))[0].lineageId;
  const types=(sp:Record<string,string>)=>serverTreeSnapshot(createElement(LeaveTypesPage,{searchParams:Promise.resolve(sp)}));
  const step=`/admin/leave-config/types?view=tables&leaveType=${typeId}`;
  expect(await redirectOf(()=>types({editTemplate:tpl}))).toBe(`/admin/leave-config/entitlement-tables?table=${tpl}#table-${tpl}`);
  // 4a310717 — a benefit scheme is its table's employee selection now; an id that is no scheme opens the step itself.
  const rule=(await owner.db.select({lineageId:schema.entitlementEligibilityRule.lineageId}).from(schema.entitlementEligibilityRule).where(eq(schema.entitlementEligibilityRule.templateLineageId,t1Lineage)))[0].lineageId;
  expect(await redirectOf(()=>types({editRule:rule}))).toBe(`${step}&table=${t1Lineage}#select-${t1Lineage}`);
  expect(await redirectOf(()=>types({editRule:tpl}))).toBe('/admin/leave-config/entitlement-tables');
  // ef42c78b — an explain address, on either page, opens the same employee, on the same day, on Entitlement Table.
  const asked={explainQ:'Fictional',explainEmployment:inSingle,explainAsOf:'2026-02-28'};
  const answer=`/admin/leave-config/entitlement-tables?employee=${inSingle}&q=Fictional&asOf=2026-02-28`;
  expect(await redirectOf(()=>renderTables(asked))).toBe(answer);
  expect(await forwarded(asked)).toBe(answer);
  expect(await forwarded({...asked,explainLeaveType:typeId})).toBe(`${step}&employee=${inSingle}&q=Fictional&asOf=2026-02-28`);
  const sentOn=await observeStatements(()=>forwarded({leaveType:typeId}));
  expect(sentOn.result).toBe(step);
  expect([sentOn.transactions,sentOn.statements.length],'the old address reads nothing').toEqual([0,0]);
  // 10581fd1 — the two steps that had a page of their own: the address is sent on in the browser, which keeps its `#part`.
  for(const [draw,sp,to] of [
   [renderTables,{leaveType:typeId,editTemplate:tpl},`${step}&editTemplate=${tpl}`],
   [renderPolicy,{leaveType:typeId,openStep:'earning'},`/admin/leave-config/types?view=policy&leaveType=${typeId}&openStep=earning`],
  ] as const){
   const old=await observeStatements(()=>draw(sp as unknown as Record<string,string>));
   expect(sentOnBy(old.result)).toEqual([to]);
   expect([old.transactions,old.statements.length],to).toEqual([0,0]);
  }
  // The address it opens is drawn there, not sent on.
  const drawn=new URL(answer,'http://app.test').searchParams;
  expect(byTestId(await renderTables(Object.fromEntries(drawn)),'show-uncovered-employees')).toHaveLength(1);
 },300_000);
});

describe('9fc1a7ab review fixes: the copy never holds what the writers refuse',()=>{
 const bands=[{fromYears:0,toYears:null,days:5}];
 it('54667f1a: an Annual Leave on Monthly Accrual is copied with its earning method, and one that is not in use blocks activation',async()=>{
  const ctx=personaCtx('group');
  const [before]=await owner.db.select({accrualMethod:schema.leaveType.accrualMethod,role:schema.leaveType.role,code:schema.leaveType.code})
   .from(schema.leaveType).where(eq(schema.leaveType.id,b.annualLeaveTypeId));
  await owner.db.update(schema.leaveType).set({accrualMethod:'earned_monthly',accrualUnconfigured:null}).where(eq(schema.leaveType.id,b.annualLeaveTypeId));
  try{
   // The confirmation has nothing to say about it.
   expect(await duplicatePrompt(ctx,b.annualLeaveTypeId)).toMatchObject({id:b.annualLeaveTypeId,earnedNotCopied:false});
   const copy=await duplicateLeaveType(ctx,{sourceId:b.annualLeaveTypeId,code:'FICT_AL_COPY_9FC',name:'Fictional Annual Copy 9fc'});
   expect(copy.earnedMethodNotCopied).toBe(false);
   const [row]=await owner.db.select({accrualMethod:schema.leaveType.accrualMethod,accrualUnconfigured:schema.leaveType.accrualUnconfigured,earningChangedAt:schema.leaveType.earningChangedAt,role:schema.leaveType.role,archivedAt:schema.leaveType.archivedAt})
    .from(schema.leaveType).where(eq(schema.leaveType.id,copy.id));
   expect(row.role).toBeNull();
   expect(row.accrualMethod).toBe('earned_monthly');
   expect(row.accrualUnconfigured).toBeNull();
   expect(row.earningChangedAt,'in use from the copy on').not.toBeNull();
   expect(row.archivedAt).not.toBeNull();
   // An earned method that HR never chose for the type is not in use: activation refuses it.
   await owner.db.update(schema.leaveType).set({earningChangedAt:null}).where(eq(schema.leaveType.id,copy.id));
   await expect(archiveLeaveType(ctx,{id:copy.id,archived:false})).rejects.toThrow(/its Earning Method is not in use, so nobody gets days/);
   await owner.db.update(schema.leaveType).set({accrualMethod:'grant_on_hire_prorated'}).where(eq(schema.leaveType.id,copy.id));
   await archiveLeaveType(ctx,{id:copy.id,archived:false});
   const [after]=await owner.db.select({archivedAt:schema.leaveType.archivedAt}).from(schema.leaveType).where(eq(schema.leaveType.id,copy.id));
   expect(after.archivedAt).toBeNull();
   await owner.db.update(schema.leaveType).set({archivedAt:new Date()}).where(eq(schema.leaveType.id,copy.id));
  }finally{
   await owner.db.update(schema.leaveType).set({accrualMethod:before.accrualMethod}).where(eq(schema.leaveType.id,b.annualLeaveTypeId));
  }
 },300_000);

 it('copies the table version in force today and the scheduled one, with their dates; not the ended one',async()=>{
  const ctx=personaCtx('group');
  const src=await createLeaveType(ctx,{counting:'calendar_days',code:'FICT_VERS_9FC',name:'Fictional Versions Leave 9fc',category:'operational',active:true}) as {id:string};
  const [v1,v2,old]=[randomUUID(),randomUUID(),randomUUID()];
  await owner.db.insert(schema.entitlementTemplate).values([
   {id:v1,tenantId:b.tenantId,lineageId:v1,leaveTypeId:src.id,name:'Fictional Versioned Table',serviceBands:bands,validFrom:'2020-01-01',validTo:'2099-01-01'},
   {id:v2,tenantId:b.tenantId,lineageId:v1,leaveTypeId:src.id,name:'Fictional Versioned Table',serviceBands:[{fromYears:0,toYears:null,days:9}],validFrom:'2099-01-01',validTo:null},
   {id:old,tenantId:b.tenantId,lineageId:old,leaveTypeId:src.id,name:'Fictional Ended Table',serviceBands:bands,validFrom:'2019-01-01',validTo:'2020-01-01'},
  ]);
  const copy=await duplicateLeaveType(ctx,{sourceId:src.id,code:'FICT_VERS_COPY_9FC',name:'Fictional Versions Copy 9fc'});
  expect(copy.tablesCopied).toBe(1);
  const rows=await owner.db.select({id:schema.entitlementTemplate.id,lineageId:schema.entitlementTemplate.lineageId,name:schema.entitlementTemplate.name,
   serviceBands:schema.entitlementTemplate.serviceBands,validFrom:schema.entitlementTemplate.validFrom,validTo:schema.entitlementTemplate.validTo})
   .from(schema.entitlementTemplate).where(eq(schema.entitlementTemplate.leaveTypeId,copy.id)).orderBy(schema.entitlementTemplate.validFrom);
  expect(rows.map(r=>[r.name,r.validFrom,r.validTo])).toEqual([
   ['Fictional Versioned Table','2020-01-01','2099-01-01'],
   ['Fictional Versioned Table','2099-01-01',null],
  ]);
  expect(rows[1].serviceBands).toEqual([{fromYears:0,toYears:null,days:9}]);
  expect(new Set(rows.map(r=>r.lineageId)).size,'one new lineage').toBe(1);
  expect(rows[0].lineageId,'the lineage id is its first version\'s, as createEntitlementTemplate writes it').toBe(rows[0].id);
  expect([v1,v2,old]).not.toContain(rows[0].lineageId);
  const inForce=rows.filter(r=>r.validFrom<=today&&(r.validTo==null||r.validTo>today));
  expect(inForce,'the copy has a table in force today, as the source does').toHaveLength(1);
  // One audit event lists the copies.
  const events=await owner.db.select({payload:schema.domainEvent.payload}).from(schema.domainEvent)
   .where(and(eq(schema.domainEvent.aggregateId,copy.id),eq(schema.domainEvent.eventType,'entitlement-template.copied')));
  expect(events).toHaveLength(1);
  expect((events[0].payload as {copies:unknown[]}).copies).toHaveLength(2);
 },300_000);

 it('a copy that would deduct from an archived leave type is refused; an active shared balance is named in the confirmation',async()=>{
  const ctx=personaCtx('group');
  const lender=await createLeaveType(ctx,{counting:'calendar_days',code:'FICT_LEND_9FC',name:'Fictional Lender Leave 9fc',category:'operational',active:true}) as {id:string};
  const borrower=await createLeaveType(ctx,{counting:'calendar_days',code:'FICT_BORR_9FC',name:'Fictional Borrower Leave 9fc',category:'operational',active:true}) as {id:string};
  await owner.db.update(schema.leaveType).set({balanceSourceTypeId:lender.id}).where(eq(schema.leaveType.id,borrower.id));
  expect(await duplicatePrompt(ctx,borrower.id)).toMatchObject({balanceSourceName:'Fictional Lender Leave 9fc',earnedNotCopied:false});
  await owner.db.update(schema.leaveType).set({archivedAt:new Date()}).where(eq(schema.leaveType.id,lender.id));
  await expect(duplicateLeaveType(ctx,{sourceId:borrower.id,code:'FICT_BORR_COPY_9FC',name:'Fictional Borrower Copy 9fc'}))
   .rejects.toThrow(/takes its balance from Fictional Lender Leave 9fc, which is inactive, so it cannot be duplicated/);
  const fd=new FormData();fd.set('sourceId',borrower.id);fd.set('code','FICT_BORR_COPY_9FC');fd.set('name','Fictional Borrower Copy 9fc');
  expect(await duplicateLeaveTypeAction(fd)).toEqual({ok:false,error:expect.stringMatching(/takes its balance from Fictional Lender Leave 9fc, which is inactive, so it cannot be duplicated/)});
  expect(await owner.db.select({id:schema.leaveType.id}).from(schema.leaveType)
   .where(and(eq(schema.leaveType.tenantId,b.tenantId),eq(schema.leaveType.code,'FICT_BORR_COPY_9FC')))).toHaveLength(0);
 },300_000);

 it('a date that is not a calendar day is reported instead of failing, as Employee Assignment did',async()=>{
  state.session=personaCtx('group');
  const at=async(explainAsOf:string)=>JSON.stringify(await renderStep('tables',Object.fromEntries(new URL(
   await forwarded({leaveType:typeId,explainEmployment:inSingle,explainLeaveType:typeId,explainAsOf}),'http://app.test').searchParams)));
  const bad=await at('2026-13-45');
  expect(bad).toContain('invalidAsOf');
  expect(bad).toContain('2026-13-45');
  // A real day is not reported.
  expect(await at('2026-02-28')).not.toContain('invalidAsOf');
  // The employee is answered as at today instead.
  expect(await readEmployeeTablesAction({employmentId:inSingle,asOf:'2026-13-45'})).toEqual(await readEmployeeTablesAction({employmentId:inSingle}));
 },300_000);
});
