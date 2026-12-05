/** AI v2 W1 — the capability catalogue cannot go stale silently. A new registry action, import owner, import surface or
 * destination that the catalogue has not classified fails here; so does an import whose declared access is not the guard
 * its own page uses. Also the semantic declaration of product_capabilities and the pure tool result. Reads source and
 * registries only; no database. */
import {existsSync,readFileSync,readdirSync} from 'node:fs';
import {dirname,join,relative} from 'node:path';
import {describe,expect,it} from 'vitest';
import {AGENT_ACTIONS} from '../lib/ai/agent-action-registry';
import {LINKABLE_PAGES,productDestinations} from '../lib/product-context/destinations';
import {MODULE_CATALOG} from '../packs/catalog';
import {ACTION_PURPOSE,SUGGESTABLE_ACTIONS} from '../core/product-context/actions';
import {DECIDER_ACTORS,DECIDER_WORK,IMPORT_OWNERS,IMPORT_PAGES,IMPORT_SUPPORT_FILES,MAX_CAPABILITY_ENTRIES,MODULE_AREA,MODULE_WORK,PREPARED_ACTIONS,PRODUCT_CAPABILITIES_SPEC,areaOf,
 capabilitiesInput,capabilitiesResult,searchWords,type CatalogueEntry} from '../core/product-context/capability-catalogue';
import {PACK_TASK_KINDS,RECRUITMENT_TASK_KINDS} from '../lib/assigned-work';
import {CAPABILITY_KINDS,CATALOGUE_ENTITIES,CATALOGUE_READS} from '../core/semantic-model/entities-catalogue';
import {SEMANTIC_ACTIONS} from '../core/semantic-model/entities';
import {describeRead,terasEntities,terasEntity} from '../core/semantic-model/generate';
import type {SemanticField} from '../core/semantic-model/types';
import {registeredWorkers} from '../core/agent-registry/workers';

const root=process.cwd(),read=(file:string)=>readFileSync(join(root,file),'utf8');
function files(dir:string):string[]{const path=join(root,dir);if(!existsSync(path))return[];
 return readdirSync(path,{withFileTypes:true}).flatMap(entry=>entry.isDirectory()?files(join(dir,entry.name)):[join(dir,entry.name)]);}
const exportsName=(file:string,name:string)=>new RegExp(`export\\s+(?:async\\s+)?(?:function|const)\\s+${name}\\b`).test(read(file));

describe('registry actions',()=>{
 it('classifies every registry action exactly once: an action entry, an import, or an automatic reminder',()=>{
  const imports=new Set(IMPORT_OWNERS.flatMap(row=>row.action?[row.action]:[])),suggestable=new Set<string>(SUGGESTABLE_ACTIONS.map(row=>row.id));
  const classified=AGENT_ACTIONS.map(action=>{
   if(imports.has(action.id))return[action.id,'import'];
   if(action.policy.tier==='automatic'||action.permission.actor==='agent_principal')return[action.id,'reminder'];
   return[action.id,suggestable.has(action.id)?'action':'unclassified'];
  });
  expect(classified.filter(([,kind])=>kind==='unclassified')).toEqual([]);
  // Every import action is a suggestable registry action, so it is offered by the same per-caller owner.
  for(const id of imports)expect(suggestable.has(id),id).toBe(true);
  // Every action entry has its plain title, and every registry module has an area.
  for(const action of SUGGESTABLE_ACTIONS){expect(ACTION_PURPOSE[action.id],action.id).toMatch(/^[A-Z].{8,}\.$/);expect(MODULE_AREA[action.module],action.module).toBeDefined();}
  for(const module of MODULE_CATALOG.map(row=>row.code))expect(MODULE_AREA[module],module).toBeDefined();
 });
 it('prepares exactly the actions the semantic model declares a proposal preparer for, each a registry action',()=>{
  expect([...PREPARED_ACTIONS].sort()).toEqual(SEMANTIC_ACTIONS.filter(action=>action.proposal!==null).map(action=>action.id).sort());
  expect([...PREPARED_ACTIONS].sort()).toEqual(['approvals.attendance.decide','approvals.claim.decide','approvals.leave.decide','attendance.correction.request','attendance.overtime.request','claims.cancel','claims.submit',
   'ess.profile.request','leave.apply','leave.cancel','toil.replacement.request']);
  for(const id of PREPARED_ACTIONS)expect(SUGGESTABLE_ACTIONS.some(action=>action.id===id),id).toBe(true);
 });
});

/** Every app file that serves an import: its import (whose access its guard must admit) or why it is not one. */
type Surface=string|readonly string[]|Readonly<{support:string}>;
const support=(why:string):Surface=>({support:why});
/** The imports a surface serves; none for support. */
const servedBy=(value:Surface):readonly string[]=>typeof value==='string'?[value]:'support' in value?[]:value;
const PERSONNEL_PAGE=['employee_records','employee_profile','employee_movement','bank_statutory','employee_family','employee_qualifications','employee_emergency_contacts','cost_allocation','information_correction'];
const SURFACES:Readonly<Record<string,Surface>>={
 'app/admin/attendance/shift-import/route.ts':'shift_definitions',
 'app/admin/attendance/shift-import/template/route.ts':'shift_definitions',
 'app/admin/card-assignment/import/route.ts':'clocking_cards',
 'app/admin/leave-config/bf-import/actions.ts':'leave_brought_forward',
 'app/admin/leave-config/bf-import/page.tsx':'leave_brought_forward',
 'app/admin/leave-config/data-import/page.tsx':['leave_history','leave_brought_forward'],
 'app/admin/leave-config/history-import/actions.ts':'leave_history',
 'app/admin/leave-config/history-import/page.tsx':'leave_history',
 'app/admin/leave-config/import/page.tsx':'leave_balances',
 'app/admin/leave/import/actions.ts':'leave_balances',
 'app/admin/leave/import/page.tsx':support('Redirect to the leave balance import page.'),
 // Recruitment slice 16: the candidate import is admitted per company by the recruitment service (administrators and the company's
 // recruiters), not by an admin guard, and is deliberately not an AI Centre import owner (the AI Centre recruitment read stays counts only).
 'app/recruitment/actions.ts':support('Recruitment server actions; the candidate import actions call the recruitment service, which admits operators per company.'),
 'app/recruitment/candidates/import/page.tsx':support('Recruitment candidate import page (slice 16); the recruitment service admits operators per company.'),
 'app/recruitment/candidates/import/template/route.ts':support('Recruitment candidate import template download (slice 16); no data, operators per company.'),
 // Board bdaae643: the Organization page's Excel import previews rows and sends one doer/checker Business Unit change; it is
 // not an AI Centre import owner (no AI action or purpose was added).
 'app/admin/organization/business-unit-actions.ts':support('Organization page Business Unit change commands; Import from Excel only previews rows and sends a doer/checker change through core/company-business-unit.ts, whose SQL admits the doer and the checker.'),
 'app/admin/pay-components/import/route.ts':'pay_codes',
 'app/admin/personnel/import/actions.ts':'employee_records',
 'app/admin/personnel/import/assistance-actions.ts':support('Header-mapping assistance of the employee import; its owner re-checks the caller.'),
 'app/admin/leave/import/jobs/[jobId]/route.ts':'leave_balances',
 'app/admin/leave/import/jobs/route.ts':'leave_balances',
 'app/admin/personnel/import/bank-statutory/jobs/[jobId]/errors/route.ts':'bank_statutory',
 'app/admin/personnel/import/bank-statutory/jobs/[jobId]/error-log/route.ts':'bank_statutory',
 'app/admin/personnel/import/bank-statutory/jobs/[jobId]/problems/route.ts':'bank_statutory',
 'app/admin/personnel/import/bank-statutory/jobs/[jobId]/route.ts':'bank_statutory',
 'app/admin/personnel/import/bank-statutory/jobs/route.ts':'bank_statutory',
 'app/admin/personnel/import/bank-statutory/upload/route.ts':'bank_statutory',
 'app/admin/personnel/import/cost-allocation-actions.ts':'cost_allocation',
 'app/admin/personnel/import/cost-allocation/upload/route.ts':'cost_allocation',
 'app/admin/personnel/import/employee/upload/route.ts':'employee_records',
 'app/admin/personnel/import/history/[attemptId]/page.tsx':support('Shared personnel import history and revert.'),
 'app/admin/personnel/import/history/[attemptId]/error-report/route.ts':support('Shared personnel import history and revert.'),
 'app/admin/personnel/import/history/[attemptId]/error-log/route.ts':support('Error Log download of an Import History entry (board d3ba1e9f); each kind\'s source keeps its page\'s visibility.'),
 'app/admin/personnel/import/history/[attemptId]/source/route.ts':support('Shared personnel import history and revert.'),
 'app/admin/personnel/import/history/actions.ts':support('Shared personnel import history and revert.'),
 'app/admin/personnel/import/history/employee-import-error-report.tsx':support('Shared personnel import history views.'),
 'app/admin/personnel/import/history/import-history-views.tsx':support('Shared personnel import history views.'),
 'app/admin/personnel/import/history/page.tsx':support('Shared personnel import history and revert.'),
 'app/admin/personnel/import/history/revert-jobs/[jobId]/route.ts':support('Shared personnel import history and revert.'),
 'app/admin/personnel/import/history/runs/[runId]/page.tsx':support('Import Log of a section import run (summary and rows not saved).'),
 'app/admin/personnel/import/information-correction-template/route.ts':'information_correction',
 'app/admin/personnel/import/movement/checks/[jobId]/route.ts':'employee_movement',
 'app/admin/personnel/import/movement/checks/route.ts':'employee_movement',
 'app/admin/personnel/import/movement/jobs/[jobId]/route.ts':'employee_movement',
 'app/admin/personnel/import/movement/jobs/route.ts':'employee_movement',
 'app/admin/personnel/import/movement/route.ts':'employee_movement',
 'app/admin/personnel/import/page.tsx':PERSONNEL_PAGE,
 'app/admin/personnel/import/employee/jobs/[jobId]/route.ts':'employee_records',
 'app/admin/personnel/import/employee/jobs/route.ts':'employee_records',
 'app/admin/personnel/import/section/jobs/[jobId]/route.ts':['employee_profile','employee_family','employee_qualifications','employee_emergency_contacts'],
 'app/admin/personnel/import/section/jobs/route.ts':['employee_profile','employee_family','employee_qualifications','employee_emergency_contacts'],
 'app/admin/rewards/libraries/actions.ts':support('Previews a workbook for a Rewards setup manager. Saving, activation and restore use the native library owner.'),
 'app/admin/rewards/pat-inputs/actions.ts':support('Company-scoped PAT grid edits, uploads and last-year targets save through the native owner in one batch with a reason.'),
 'app/admin/settings/system-labels/import-actions.ts':'system_labels',
 'app/admin/settings/system-labels/import/jobs/[jobId]/route.ts':'system_labels',
 'app/admin/settings/system-labels/import/jobs/[jobId]/errors/route.ts':'system_labels',
 'app/admin/settings/system-labels/import/jobs/route.ts':'system_labels',
 'app/admin/settings/system-labels/import/route.ts':'system_labels',
 'app/assistant/file-import-actions.ts':support('AI Centre file preparation (core/assistant-import.ts); it imports nothing.'),
 'app/assistant/import-privacy-actions.ts':support('AI Centre import privacy controls.'),
 // AI v2 slice 3 (issue 16b): Confirm on an import prepared in chat; core/chat-import/confirm.ts admits it by the catalogue's own
 // guard for that import (an HR administrator, isAdmin) and commits through the import's own owner.
 'app/assistant/chat-import-actions.ts':support('AI Centre chat import Confirm through each import\'s own owner (core/chat-import/confirm.ts).'),
 'app/assistant/launcher-actions.ts':support('AI Centre chat command; chatImportOfferedAction only says whether Ask offers the paperclip.'),
 'app/attendance/import/actions.ts':'attendance_clockings',
 'app/attendance/import/jobs/[jobId]/route.ts':'attendance_clockings',
 'app/attendance/import/jobs/route.ts':'attendance_clockings',
 'app/attendance/import/logs/[runId]/page.tsx':'attendance_clockings',
 'app/attendance/import/logs/page.tsx':'attendance_clockings',
 'app/attendance/import/page.tsx':'attendance_clockings',
 'app/lifecycle/actions.ts':support('Lifecycle server actions; the onboarding owner checks the staff level itself (asserted below).'),
 'app/lifecycle/onboarding/import/page.tsx':'onboarding_new_hires',
 'app/lifecycle/onboarding/import/template/route.ts':support('A blank onboarding template; it holds no data.'),
 'app/payroll/[batchId]/import-actions.ts':'run_pay_components',
 'app/payroll/history-import/job/route.ts':'payroll_history',
 'app/payroll/history-import/logs/[attemptId]/page.tsx':'payroll_history',
 'app/payroll/history-import/logs/[attemptId]/report/route.ts':'payroll_history',
 'app/payroll/history-import/logs/[attemptId]/source/route.ts':'payroll_history',
 'app/payroll/history-import/logs/page.tsx':'payroll_history',
 'app/payroll/history-import/page.tsx':'payroll_history',
 'app/payroll/history-import/records/page.tsx':'payroll_history',
 'app/payroll/history-import/records/[recordId]/page.tsx':'payroll_history',
 // 02e2e6f6 — one company, period and pay cycle of imported history (the Payroll Process "By Import" row's View and Revert).
 'app/payroll/history-import/group/[batchId]/page.tsx':'payroll_history',
 'app/payroll/history-import/upload/route.ts':'payroll_history',
 'app/payroll/transactions/import-components/page.tsx':'run_pay_components',
 'app/payroll/transactions/import-excel/actions.ts':'fixed_transactions',
 'app/payroll/transactions/import-excel/fixed-actions.ts':'fixed_transactions',
 'app/payroll/transactions/fixed/imports/page.tsx':'fixed_transactions',
 'app/payroll/transactions/fixed/imports/[id]/page.tsx':'fixed_transactions',
 'app/payroll/transactions/fixed/imports/[id]/errors/route.ts':'fixed_transactions',
 'app/payroll/transactions/import-excel/individual-actions.ts':'individual_transactions',
 'app/payroll/transactions/individual/imports/[attemptId]/page.tsx':'individual_transactions',
 'app/payroll/transactions/individual/imports/[attemptId]/errors/route.ts':'individual_transactions',
 'app/payroll/transactions/individual/imports/[attemptId]/result-rows.tsx':support('Shared payroll preview and result table.'),
 'app/payroll/transactions/individual/imports/batches/[jobId]/page.tsx':'individual_transactions',
 'app/payroll/transactions/individual/imports/batches/[jobId]/workbook/route.ts':'individual_transactions',
 'app/payroll/transactions/individual/imports/page.tsx':'individual_transactions',
 'app/payroll/transactions/tp3/import-actions.ts':support('Form TP3 Excel import actions (board 5084d02e): check, follow and confirm on the TP3 import job; each row is saved by the TP3 owner, admitted per company.'),
 'app/payroll/transactions/tp3/imports/page.tsx':support('Form TP3 Import Log (board 5084d02e): imports of the companies the viewer administers.'),
 'app/payroll/transactions/tp3/imports/[id]/page.tsx':support('One Form TP3 import\'s row results (board 5084d02e).'),
 'app/payroll/transactions/tp3/imports/[id]/errors/route.ts':support('A Form TP3 import\'s row problems as CSV (board 5084d02e); no amounts.'),
 'app/performance/onehr-actions.ts':support('Record-scoped KPI and panel imports inside one OneHR cycle, admitted per cycle; not listed.'),
 'app/rewards/history-upload/actions.ts':support('Earlier reward history upload is admitted by the native Rewards service using effective Group Rewards and group/company setup authority; it is not a coarse-role AI Centre import owner.'),
 'app/rewards/actions.ts':support('Record-scoped facts import inside one rewards unit, admitted per unit; not listed.'),
 'app/roster/import/actions.ts':'shift_roster',
 'app/roster/import/page.tsx':'shift_roster',
};
/** The guard each access names, as the page and server action source spells it. */
const GUARD:Readonly<Record<string,RegExp>>={admin:/\b(?:requireAdmin|scopedAdmin)\(|\bisAdmin\(/,lifecycle_agent:/\blifecycleSession\(\s*LEVEL\.agent\s*\)/};
/** A page's source with every layout above it, below app/. */
function pageSource(path:string):string{
 const dir=join(root,'app',path),page=join(dir,'page.tsx');if(!existsSync(page))return'';
 let source=readFileSync(page,'utf8');for(let at=dir;at!==join(root,'app')&&at.startsWith(join(root,'app'));at=dirname(at)){const layout=join(at,'layout.tsx');if(existsSync(layout))source+=readFileSync(layout,'utf8');}
 return source;
}

describe('import owners',()=>{
 it('classifies every import-named core and pack file as an import owner or as support',()=>{
  const named=[...files('core'),...files('packs')].filter(file=>/\.ts$/.test(file)&&!/\.test\.ts$/.test(file)&&/import/i.test(file.split('/').pop()!)).sort();
  const owners=new Set(IMPORT_OWNERS.map(row=>row.owner.split('#')[0]));
  expect(named.filter(file=>!owners.has(file)&&!IMPORT_SUPPORT_FILES[file]),'unclassified import files').toEqual([]);
  for(const file of Object.keys(IMPORT_SUPPORT_FILES)){expect(existsSync(join(root,file)),file).toBe(true);expect(owners.has(file),file+' is an owner and support').toBe(false);}
  for(const row of IMPORT_OWNERS){const [file,name]=row.owner.split('#');expect(existsSync(join(root,file)),row.owner).toBe(true);expect(exportsName(file,name),row.owner).toBe(true);}
 });
 it('classifies every app import surface, and each serves real imports',()=>{
  const surfaces=files('app').filter(file=>/\.tsx?$/.test(file)&&((/^(page|route)\.tsx?$/.test(file.split('/').pop()!)&&file.split('/').slice(1,-1).some(part=>/import/i.test(part)))
   ||/export\s+async\s+function\s+\w*[Ii]mport\w*/.test(read(file)))).sort();
  expect(surfaces).toEqual(Object.keys(SURFACES).sort());
  const known=new Set(IMPORT_OWNERS.map(row=>row.id));
  for(const [file,value] of Object.entries(SURFACES))for(const id of servedBy(value))expect(known.has(id),file+' -> '+id).toBe(true);
  // Every import owner is served by at least one classified surface or its own page.
  for(const row of IMPORT_OWNERS)expect(Object.values(SURFACES).some(value=>servedBy(value).includes(row.id))||existsSync(join(root,'app',row.page.split('?')[0],'page.tsx')),row.id).toBe(true);
 });
 it('admits each import by the guard its own page and server actions use, and gates it by the page\'s module',()=>{
  for(const row of IMPORT_OWNERS){
   const path=row.page.split(/[?#]/)[0],source=pageSource(path);
   expect(source.length,row.id+' page '+path).toBeGreaterThan(0);
   expect(source,row.id+' page guard').toMatch(GUARD[row.access]);
   const gated=source.match(/\bmoduleLayout\(\s*'([a-z_-]+)'\s*\)|\brequireModule\(\s*'([a-z_-]+)'\s*\)/);
   const pageModule=gated?(gated[1]??gated[2]):GUARD.lifecycle_agent.test(source)?'lifecycle':null;
   // The catalogue may be stricter than the page (a module the page leaves to its service), never looser.
   if(pageModule!==null)expect(row.module,row.id+' module').toBe(pageModule);
   if(row.template!==null)expect(existsSync(join(root,'app',row.template,'route.ts')),row.id+' template '+row.template).toBe(true);
  }
  for(const [file,value] of Object.entries(SURFACES))
   for(const id of servedBy(value)){const row=IMPORT_OWNERS.find(item=>item.id===id)!;expect(read(file),file+' guard for '+id).toMatch(GUARD[row.access]);}
  // The onboarding owner refuses anyone below the lifecycle staff level, whichever action calls it.
  expect(read('core/lifecycle-cases.ts')).toMatch(/requireLevel\(tx,\s*p\.companyId,\s*LEVEL\.agent,\s*'only staff create onboarding cases'\)/);
 });
 it('gives each import a unique id and a distinct plain title',()=>{
  expect(new Set(IMPORT_OWNERS.map(row=>row.id)).size).toBe(IMPORT_OWNERS.length);
  expect(new Set(IMPORT_OWNERS.map(row=>row.title)).size).toBe(IMPORT_OWNERS.length);
  for(const row of IMPORT_OWNERS)expect(row.title,row.id).toMatch(/^(Import|Upload) [a-z]/);
  // Import-only pages are listed as imports; none of them is a destination page again.
  expect([...IMPORT_PAGES].sort()).toEqual(['/admin/leave-config/data-import','/admin/leave-config/import','/admin/personnel/import','/attendance/import',
   '/lifecycle/onboarding/import','/payroll/history-import','/payroll/transactions/import-components','/roster/import']);
 });
});

/** Destinations the catalogue never lists as a page, each with why. Any other destination must be placeable. */
const NOT_A_PAGE:Readonly<Record<string,string>>={
 '/assistant':'AI Centre itself: the person is already in it, and it is never a link target.',
 '/mobile-preview':'An administrator\'s device preview, never a link target.',
};
/** Areas whose destinations are not linkable pages yet, each with why. Release merge of main 848c7be36 (coordinator,
 * 3 November 2026): these lifecycle pages stay unlinkable, as before the merge, until they have their semantic, guide
 * and corpus entries (the definition of done; core/improvement/definition-of-done-gaps.ts is not grown for them). Remove
 * an area here when its pages become linkable: the test below fails while any of its pages is already a linkable page. */
const NOT_YET_LINKABLE:Readonly<Record<string,string>>={
 '/lifecycle/probation':'Main\'s Probation Confirmation pages: unlinkable until their semantic, guide and corpus entries exist.',
 '/lifecycle/contracts':'Main\'s Contract Management pages: unlinkable until their semantic, guide and corpus entries exist.',
 '/automation':'The shared HR Automation builders (ADR 2026-11-15-probation-shared-automation): unlinkable until their semantic, guide and corpus entries exist.',
};
const pendingArea=(path:string)=>Object.keys(NOT_YET_LINKABLE).find(area=>path===area||path.startsWith(area+'/'));
describe('destinations',()=>{
 it('classifies every destination as a page, a report, an import, a database-decided workspace or a named exception',()=>{
  const linkable=new Set(LINKABLE_PAGES.map(([path])=>path));
  const classified=productDestinations().map(row=>{const path=row.href.split(/[?#]/)[0]||'/';
   const kind=row.source==='lifecycle_v9'?'v9':path==='/reports'||path.startsWith('/reports/')?'report':IMPORT_PAGES.has(path)?'import':linkable.has(path)?'page':NOT_A_PAGE[path]?'exception':pendingArea(path)?'pending':'unclassified';
   return{href:row.href,kind,area:areaOf(row.module,path)};});
  expect(classified.filter(row=>row.kind==='unclassified')).toEqual([]);
  for(const path of Object.keys(NOT_A_PAGE))expect(classified.some(row=>row.href===path),path+' is still a destination').toBe(true);
  // Each pending area still has destinations, and none of its pages has become linkable while it is listed.
  for(const area of Object.keys(NOT_YET_LINKABLE)){
   expect(classified.some(row=>row.kind==='pending'&&pendingArea(row.href.split(/[?#]/)[0])===area),area+' still has a pending destination').toBe(true);
   expect([...linkable].filter(path=>pendingArea(path)===area),area+' has linkable pages: remove it from NOT_YET_LINKABLE').toEqual([]);
  }
  // Every listed page has a plain area; only the home page and Feedback are general.
  expect(classified.filter(row=>row.kind==='page'&&row.area==='general').map(row=>row.href).sort()).toEqual(['/','/feedback']);
 });
});

const walk=(fields:readonly SemanticField[]):SemanticField[]=>fields.flatMap(field=>[field,...(field.of?walk(field.of):[])]);
describe('the semantic declaration',()=>{
 it('declares product_capability with every field full, and the conversation worker reads it',()=>{
  const entity=terasEntity('product_capability');
  expect(terasEntities().filter(row=>row.id==='product_capability')).toHaveLength(1);
  expect(entity).toBe(CATALOGUE_ENTITIES[0]);
  expect(walk(entity.fields).map(field=>field.disclosure)).toEqual(walk(entity.fields).map(()=>'full'));
  expect(walk(entity.fields).map(field=>field.name)).toEqual(['entries','id','kind','mode','area','title','page','template','action','areas','area','actions','imports','reports','pages','examples']);
  expect(registeredWorkers().find(worker=>worker.id==='conversation')?.readScope).toContain('product_capability');
  for(const anchor of entity.owners){const [file,name]=anchor.split('#');expect(existsSync(join(root,file)),anchor).toBe(true);expect(exportsName(file,name),anchor).toBe(true);}
  expect(existsSync(join(root,'app',entity.page,'page.tsx')),entity.page).toBe(true);
 });
 it('generates the tool spec from the declaration, with both filters optional',()=>{
  const declared=CATALOGUE_READS[0];
  expect(PRODUCT_CAPABILITIES_SPEC.name).toBe('product_capabilities');
  expect(PRODUCT_CAPABILITIES_SPEC.description).toBe(describeRead(declared,CATALOGUE_ENTITIES[0]));
  expect(PRODUCT_CAPABILITIES_SPEC.description).toMatch(/never guessed/);
  expect(PRODUCT_CAPABILITIES_SPEC.inputSchema).toEqual({type:'object',additionalProperties:false,required:[],properties:{
   kind:{type:'string',enum:['action','import','report','page'],description:'Only this kind.'},
   area:{type:'string',maxLength:60,description:'Words for the area or subject, such as payroll history or leave; matched against titles and areas.'}}});
 });
});

// ── The tool result, pure, over a fictional catalogue ──
const entry=(id:string,kind:CatalogueEntry['kind'],area:CatalogueEntry['area'],title:string,mode:CatalogueEntry['mode']='open'):CatalogueEntry=>({id,kind,mode,area,title});
const FIXTURE:readonly CatalogueEntry[]=[
 entry('leave.apply','action','leave','Apply for leave for yourself.','prepare'),
 entry('claims.submit','action','claims','Submit your own expense claim draft for approval.'),
 entry('import:payroll_history','import','payroll','Import payroll history (past payslips from a previous system)'),
 entry('import:leave_history','import','leave','Import leave history (leave already taken) from a previous system'),
 entry('import:employee_records','import','people','Import new employees with every detail from a spreadsheet'),
 entry('report:payroll_register','report','payroll','Payroll register'),
 entry('page:/leave/details','page','leave','Leave details'),
];
describe('the product_capabilities result',()=>{
 it('summarises areas with counts and examples, and lists what can be prepared, with no filter',()=>{
  const result=capabilitiesResult(FIXTURE,{});
  expect(result).toMatchObject({ok:true,returnedRows:1,totalRows:1});if(!result.ok)return;
  expect(result.entries.map(row=>row.id)).toEqual(['leave.apply']);
  expect(result.areas).toEqual([
   {area:'people',actions:0,imports:1,reports:0,pages:0,examples:['Import new employees with every detail from a spreadsheet']},
   {area:'leave',actions:1,imports:1,reports:0,pages:1,examples:['Apply for leave for yourself.','Import leave history (leave already taken) from a previous system','Leave details']},
   {area:'claims',actions:1,imports:0,reports:0,pages:0,examples:['Submit your own expense claim draft for approval.']},
   {area:'payroll',actions:0,imports:1,reports:1,pages:0,examples:['Import payroll history (past payslips from a previous system)','Payroll register']},
  ]);
 });
 it('filters by kind and by area words, every word first and then any word',()=>{
  const ids=(input:Parameters<typeof capabilitiesResult>[1])=>{const result=capabilitiesResult(FIXTURE,input);return result.ok?result.entries.map(row=>row.id):null;};
  expect(ids({kind:'import'})).toEqual(['import:payroll_history','import:leave_history','import:employee_records']);
  expect(ids({kind:'import',area:'payroll history'})).toEqual(['import:payroll_history']);
  expect(ids({area:'history'})).toEqual(['import:payroll_history','import:leave_history']);
  // No entry has both words: any of them.
  expect(ids({kind:'import',area:'payroll employees'})).toEqual(['import:payroll_history','import:employee_records']);
  // Nothing matches: the whole kind, never a false "not available".
  const miss=capabilitiesResult(FIXTURE,{kind:'import',area:'导入工资'});
  expect(miss.ok&&miss.entries.length).toBe(3);expect(miss.ok&&miss.note).toMatch(/Never say something is unavailable/);
  const missAll=capabilitiesResult(FIXTURE,{area:'zzz unknown'});expect(missAll.ok&&missAll.areas?.length).toBe(4);
  // A kind the person has none of says so.
  const none=capabilitiesResult(FIXTURE.filter(row=>row.kind!=='import'),{kind:'import'});
  expect(none).toMatchObject({ok:true,entries:[],totalRows:0});expect(none.ok&&none.note).toMatch(/nothing of this kind/);
 });
 it('caps the entries it returns and says more exist',()=>{
  const many=Array.from({length:MAX_CAPABILITY_ENTRIES+5},(_,index)=>entry('page:/p'+index,'page','settings','Page '+index));
  const result=capabilitiesResult(many,{kind:'page'});
  expect(result).toMatchObject({ok:true,returnedRows:MAX_CAPABILITY_ENTRIES,totalRows:MAX_CAPABILITY_ENTRIES+5,truncated:true});
  expect(result.ok&&result.note).toMatch(/More match than are listed/);
 });
 it('accepts only the declared input, and turns words into search words',()=>{
  expect(capabilitiesInput({})).toEqual({});expect(capabilitiesInput({kind:null,area:null})).toEqual({});
  expect(capabilitiesInput({kind:'import',area:' payroll '})).toEqual({kind:'import',area:' payroll '});
  for(const bad of [null,[],'import',{kind:'everything'},{area:7},{area:'x'.repeat(61)},{other:true}])expect(capabilitiesInput(bad),JSON.stringify(bad)).toBeNull();
  expect(searchWords('Help me import the payroll data, please')).toEqual(['import','payroll']);
  expect(searchWords('导入 工资')).toEqual(['导入','工资']);
  expect(CAPABILITY_KINDS).toEqual(['action','import','report','page']);
 });
});

// After spec v20's run 41641279562 (emp-what-1): a deciding action is listed to a caller without team access only while the
// approvals inbox assigns them work of its kind. A new deciding action with no inbox kind would silently never be listed
// to an assigned approver, so every one must be mapped.
describe('deciding actions are mapped to the inbox work that makes them the caller\'s',()=>{
 it('names the per-item actor classes, and maps every suggestable action of those classes to inbox kinds',()=>{
  expect([...DECIDER_ACTORS].sort()).toEqual(['assigned_approver','performance_decider']);
  const deciding=SUGGESTABLE_ACTIONS.filter(action=>DECIDER_ACTORS.has(action.permission.actor));
  expect(deciding.map(action=>action.id)).toEqual(expect.arrayContaining(['approvals.leave.decide','approvals.claim.decide','approvals.attendance.decide','approvals.toil.decide']));
  for(const action of deciding)expect((DECIDER_WORK[action.id]??MODULE_WORK[action.module]??[]).length,action.id).toBeGreaterThan(0);
  expect(DECIDER_WORK).toEqual({'approvals.leave.decide':['leave'],'approvals.claim.decide':['claim'],'approvals.attendance.decide':['attendance'],'approvals.toil.decide':['replacementLeave']});
  // Every pack task kind belongs to the module that owns it, and no kind is invented.
  // Recruitment and Contract tasks belong to their native screens, without suggestable deciding actions.
  // Account for the exact Contract owners instead of widening the AI's Lifecycle work mapping.
  const nativeContractWork={
   contractApproval:['core/contract-shared-tasks.ts','contractSharedWorkPage'],
   contractLetter:['core/contract-shared-tasks.ts','contractSharedWorkPage'],
   contractPosting:['core/contract-shared-postings.ts','contractSharedPostingWorkPage'],
   contractPay:['core/contract-shared-postings.ts','contractSharedPostingWorkPage'],
  } as const;
  for(const [kind,[file,owner]] of Object.entries(nativeContractWork)){
   expect(PACK_TASK_KINDS).toContain(kind);
   expect(exportsName(file,owner),`${kind} has its native owner`).toBe(true);
   expect(Object.values(MODULE_WORK).flat()).not.toContain(kind);
   expect(Object.values(DECIDER_WORK).flat()).not.toContain(kind);
  }
  expect(SUGGESTABLE_ACTIONS.filter(action=>/^packs\/contracts\/|^core\/contract-/.test(action.service)
   ||action.screen.entryPoints.some(entry=>entry.startsWith('app/lifecycle/contracts/')))).toEqual([]);
  const nativeOnlyKinds=new Set<string>([...RECRUITMENT_TASK_KINDS,...Object.keys(nativeContractWork)]);
  expect([...MODULE_WORK.performance,...MODULE_WORK.rewards,...MODULE_WORK.lifecycle].sort()).toEqual(PACK_TASK_KINDS.filter(k=>!nativeOnlyKinds.has(k)).sort());
  expect(Object.keys(MODULE_WORK).sort()).toEqual(['lifecycle','performance','rewards']);
  // Own, administrator, lifecycle staff and automatic classes are not per-item deciders.
  for(const actor of ['self','hr_admin','tenant_admin','payroll_admin','rewards_admin','workforce_maintainer','lifecycle_staff','agent_principal'])
   expect(DECIDER_ACTORS.has(actor),actor).toBe(false);
 });
});
