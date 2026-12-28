/** Board d2736b4c — Leave Settings > Approval Workflow: the template pages and the template Preview at group scale
 * (ADR 0181 read budgets; FUTURE-BUILD-CONTRACT "Database read cost"; docs/SCALE-AND-RELEASE-RULES.md).
 *
 * The Add, Copy, Edit and View pages (app/admin/leave-config/approval-chains/new, [id], [id]/edit) and
 * previewApprovalTemplateAction (app/admin/leave-approval/actions.ts) are measured on the fictional 71-company group
 * fixture (test/helpers/ai-centre-scale-fixture.ts) with 3,000 employments, for the group administrator, an
 * administrator granted all 71 companies one by one, and a one-company administrator:
 *  - transactions and statements per page and per Preview stay within BUDGETS, and do not grow with the persona's
 *    company count (the group administrator costs no more statements than the one-company administrator);
 *  - the pages read no approval chain per employee and no per-company loop (the statement count is constant);
 *  - what they render is right: the form receives the stored template (Edit), a prefilled unsaved copy (Copy) or the
 *    one-level default (Add), and an employee list equal to an independent scoped read; the Preview names the
 *    employee's own direct superior for a Direct Superior level and refuses an employee outside a one-company
 *    administrator's scope (non-vacuous: that employee is previewed successfully by the group administrator).
 * Database time is printed (EXPLAIN ANALYZE of the captured statements) as one `LEAVE_TEMPLATE_BUDGET {json}` line per
 * measurement.
 *
 * BUDGETS are set for the first CI measurement and are to be lowered to the measured values (with room for variance)
 * once a focused run has printed them. Budgets only go down; raising one needs an ADR note. All names are invented. */
import {randomUUID} from 'node:crypto';
import {createElement} from 'react';
import {asc,eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown,cookies:{} as Record<string,string>}));
vi.mock('next/headers',()=>({
 headers:async()=>new Headers({'x-pathname':'/admin/leave-config/approval-chains'}),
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
import NewLeaveApprovalTemplatePage from '../app/admin/leave-config/approval-chains/new/page';
import EditLeaveApprovalTemplatePage from '../app/admin/leave-config/approval-chains/[id]/edit/page';
import LeaveApprovalTemplatePage from '../app/admin/leave-config/approval-chains/[id]/page';
import {previewApprovalTemplateAction} from '../app/admin/leave-approval/actions';
import {hireEmployee} from '../core/org';
import {readEmployeePicks} from '../core/employee-selection';
import {createApprovalTemplate} from '../core/leave-approval-template';
import {listEmployeePickOptions} from '../core/read';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {explainStatements,observeStatements,type Captured} from './helpers/statement-observer';
import {serverTreeSnapshot} from './helpers/server-tree-snapshot';

type Key='newPage'|'editPage'|'viewPage'|'previewApprovalTemplateAction';
/** First-measurement budgets (see the header): to be lowered to the CI values. */
const BUDGETS:Record<Key,{transactions:number;statements:number}>={
 newPage:{transactions:10,statements:40},
 editPage:{transactions:10,statements:40},
 viewPage:{transactions:10,statements:40},
 previewApprovalTemplateAction:{transactions:4,statements:20},
};
type Persona='group'|'multi'|'single';
let b:Base,fixture:ScaleFixture,templateId:string,namedApprover:string,subject:string,subjectManager:string,outsider:string;
const measured:Record<string,unknown>={};

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:3000,events:200});
 const root=adminCtx(b);
 namedApprover=(await hireEmployee(root,{person:{fullName:'Fictional Approver Dahlia',primaryEmail:`${randomUUID()}@fixture.test`},
  companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:'2020-01-01'})).employmentId;
 templateId=(await createApprovalTemplate(root,{name:'Fictional Superior then Named',description:'Fictional',
  levels:[{kind:'direct_manager',employmentId:null,alternates:[]},{kind:'specific_employee',employmentId:namedApprover,alternates:[]}],
  cc:[{kind:'direct_manager'},{kind:'specific_employee',employmentId:namedApprover}]})).id;
 // A fixture employee in the one-company administrator's company with a current administrative manager, and an
 // active employee outside that company (for the refusal).
 const active=new Set(fixture.activeEmploymentIds);
 const rows=await owner.db.select({id:schema.employment.id,companyId:schema.employment.companyId}).from(schema.employment)
  .where(eq(schema.employment.tenantId,b.tenantId)).orderBy(asc(schema.employment.id));
 const inSingle=rows.filter(r=>active.has(r.id)&&r.companyId===fixture.singleCompanyId).map(r=>r.id);
 expect(inSingle.length,'the one-company administrator\'s company has staff').toBeGreaterThanOrEqual(2);
 outsider=rows.find(r=>active.has(r.id)&&r.companyId!==fixture.singleCompanyId)!.id;
 const [line]=Array.from(await owner.db.execute<{subject:string;manager:string}>(sql`select r.subordinate_employment_id as subject,r.manager_employment_id as manager
  from reporting_line r where r.subordinate_employment_id=any(${`{${inSingle.join(',')}}`}::uuid[]) and r.line_type='administrative'
  and r.valid_from<=current_date and (r.valid_to is null or r.valid_to>current_date) order by r.subordinate_employment_id limit 1`));
 if(line){subject=line.subject;subjectManager=line.manager;}
 else{
  // The fixture draws no reporting line there: give the first of its staff the second as administrative manager.
  [subject,subjectManager]=inSingle;
  await owner.db.insert(schema.reportingLine).values({tenantId:b.tenantId,subordinateEmploymentId:subject,managerEmploymentId:subjectManager,
   lineType:'administrative',validFrom:'2020-01-01'});
 }
 await owner.db.execute(sql`analyze public.employment, public.person, public.company, public.leave_approval_template, public.leave_approval_policy, public.reporting_line, public.app_user, public.role_assignment`);
},600_000);
afterAll(async()=>{console.log('LEAVE_TEMPLATE_BUDGET_SUMMARY '+JSON.stringify(measured));await closeAll();});

const personaCtx=(persona:Persona):SessionContext=>({...fixture.personas[persona]});
async function measure<T>(key:Key,label:string,persona:Persona,work:()=>Promise<T>){
 state.session=personaCtx(persona);state.cookies={};
 const observed=await observeStatements(work);
 const row={key,label,persona,transactions:observed.transactions,statements:observed.statements.length,ms:Math.round(observed.ms)};
 console.log('LEAVE_TEMPLATE_BUDGET '+JSON.stringify(row));
 measured[`${key}|${label}|${persona}`]=row;
 expect(row.transactions,`${key} ${label} ${persona} transactions`).toBeGreaterThan(0);
 expect(row.transactions,`${key} ${label} ${persona} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
 expect(row.statements,`${key} ${label} ${persona} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
 return {...observed,row};
}
async function databaseMs(label:string,statements:readonly Captured[]){
 let total=0;
 for(const e of await explainStatements(statements)){
  if(e.executionMs!==null)total+=e.executionMs+(e.planningMs??0);
  if(e.executionMs!==null&&e.executionMs>5)console.log('LEAVE_TEMPLATE_EXPLAIN '+JSON.stringify({label,sql:e.sql.slice(0,160),executionMs:e.executionMs,hotspots:e.hotspots.slice(0,6)}));
 }
 const rounded=Math.round(total*100)/100;
 console.log('LEAVE_TEMPLATE_BUDGET '+JSON.stringify({label,databaseMs:rounded}));
 measured[`db|${label}`]=rounded;return rounded;
}
/** Client islands of a rendered page, with their props, by component name. */
function leaves(tree:unknown,type:string):Record<string,unknown>[]{
 const out:Record<string,unknown>[]=[];
 const walk=(node:unknown)=>{
  if(node===null||typeof node!=='object')return;
  if(Array.isArray(node)){node.forEach(walk);return;}
  const n=node as Record<string,unknown>;
  if(n.type===type&&n.props){out.push(n.props as Record<string,unknown>);return;}
  Object.values(n).forEach(walk);
 };
 walk(tree);return out;
}
type FormProps={templateId:string|null;initial:{name:string;levels:unknown[];cc:unknown[]};people:{id:string;name:string;left?:boolean}[]};
const formOf=(tree:unknown)=>{const found=leaves(tree,'ApprovalTemplateForm');expect(found).toHaveLength(1);return found[0] as unknown as FormProps;};
const noWider=(wide:{row:{statements:number}},narrow:{row:{statements:number}})=>expect(wide.row.statements,'statements do not grow with scope').toBeLessThanOrEqual(narrow.row.statements);

describe('d2736b4c: Add, Copy, Edit and View approval template at group scale',()=>{
 it('render within budget, with the stored template and only the people it names',async()=>{
  const edit=(persona:Persona)=>measure('editPage','edit',persona,()=>serverTreeSnapshot(createElement(EditLeaveApprovalTemplatePage,{params:Promise.resolve({id:templateId})})));
  // Warm-up: the first render in a worker also pays module and catalogue costs.
  state.session=personaCtx('group');await serverTreeSnapshot(createElement(EditLeaveApprovalTemplatePage,{params:Promise.resolve({id:templateId})}));
  const group=await edit('group'),multi=await edit('multi'),single=await edit('single');
  noWider(group,single);noWider(multi,single);
  const groupForm=formOf(group.result);
  expect(groupForm.templateId).toBe(templateId);
  expect(groupForm.initial.name).toBe('Fictional Superior then Named');
  expect(groupForm.initial.cc).toEqual([{kind:'direct_manager'},{kind:'specific_employee',employmentId:namedApprover}]);
  // bf9cab9e: a group of thousands is searched on the server. The page carries the one named person, where this
  // administrator may read them, and nobody else.
  const readable=async(persona:Persona)=>(await listEmployeePickOptions(personaCtx(persona))).map(e=>e.id);
  const everybody=await readable('group');
  expect(everybody.length,'the group is non-vacuous').toBeGreaterThan(1000);
  expect(everybody).toContain(namedApprover);
  expect(groupForm.people).toEqual([expect.objectContaining({id:namedApprover,name:'Fictional Approver Dahlia'})]);
  // The snapshot writes every true and false as null, so whether they have left is asked of the read itself.
  expect(await readEmployeePicks(personaCtx('group'),[namedApprover])).toEqual([expect.objectContaining({id:namedApprover,left:false})]);
  expect(formOf(single.result).people.map(e=>e.id)).toEqual((await readable('single')).filter(id=>id===namedApprover));
  await databaseMs('editPage group',group.statements);

  const create=await measure('newPage','create','group',()=>serverTreeSnapshot(createElement(NewLeaveApprovalTemplatePage,{searchParams:Promise.resolve({})})));
  expect(formOf(create.result).templateId).toBeNull();
  expect(formOf(create.result).people,'a new template names nobody').toEqual([]);
  expect(formOf(create.result).initial.levels).toEqual([{kind:'direct_manager',employmentId:null,alternates:[]}]);
  const copy=await measure('newPage','copy','group',()=>serverTreeSnapshot(createElement(NewLeaveApprovalTemplatePage,{searchParams:Promise.resolve({copyFrom:templateId})})));
  expect(formOf(copy.result).templateId,'a copy is saved as a new template').toBeNull();
  expect(formOf(copy.result).initial.cc).toEqual(groupForm.initial.cc);
  await measure('newPage','create','single',()=>serverTreeSnapshot(createElement(NewLeaveApprovalTemplatePage,{searchParams:Promise.resolve({})})));

  const view=await measure('viewPage','view','group',()=>serverTreeSnapshot(createElement(LeaveApprovalTemplatePage,{params:Promise.resolve({id:templateId}),searchParams:Promise.resolve({})})));
  expect(JSON.stringify(view.result)).toContain('Fictional Approver Dahlia');
  expect(leaves(view.result,'TemplatePreviewPanel')).toHaveLength(1);
  await measure('viewPage','view','single',()=>serverTreeSnapshot(createElement(LeaveApprovalTemplatePage,{params:Promise.resolve({id:templateId}),searchParams:Promise.resolve({})})));
  await databaseMs('viewPage group',view.statements);
 },600_000);
});

describe('d2736b4c: the template Preview at group scale',()=>{
 it('resolves the draft for one employee within budget, and refuses an employee outside the scope',async()=>{
  const levels=[{kind:'direct_manager',employmentId:null,alternates:[]}],cc=[{kind:'direct_manager'}];
  const run=(persona:Persona,employmentId:string)=>measure('previewApprovalTemplateAction',employmentId===subject?'in-scope':'outside',persona,
   ()=>previewApprovalTemplateAction({employmentId,levels,cc}));
  state.session=personaCtx('group');await previewApprovalTemplateAction({employmentId:subject,levels,cc});
  const group=await run('group',subject),single=await run('single',subject);
  noWider(group,single);
  for(const r of [group.result,single.result]){
   expect(r.ok).toBe(true);
   const preview=r.ok?r.preview:null;
   expect(preview?.levels[0]?.approvers[0]?.person?.employmentId,'the level goes to the employee\'s own superior').toBe(subjectManager);
   expect(preview?.cc.map(c=>c.person.employmentId)).toEqual([subjectManager]);
  }
  await databaseMs('preview group',group.statements);
  // Non-vacuous refusal: the outsider is previewed for the group administrator, and not for the one-company one.
  const wide=await run('group',outsider);
  expect(wide.result.ok&&wide.result.preview!==null).toBe(true);
  const narrow=await run('single',outsider);
  expect(narrow.result).toEqual({ok:true,preview:null});
 },300_000);
});
