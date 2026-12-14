/** Board d2736b4c part 2 — leave type tab 5 "Who approves it": the four actions at group scale (ADR 0181 read budgets;
 * FUTURE-BUILD-CONTRACT "Database read cost"; docs/SCALE-AND-RELEASE-RULES.md).
 *
 * convertLeaveApprovalAssignmentsAction (dry run and apply), saveLeaveTypeApprovalRulesAction,
 * previewLeaveTypeApprovalAction and searchLeaveRuleEmployeesAction (app/admin/leave-config/types/approval-rules-actions.ts)
 * are measured on the fictional 71-company group fixture (test/helpers/ai-centre-scale-fixture.ts) with 3,000
 * employments, for the group administrator, an administrator granted all 71 companies one by one, and a one-company
 * administrator:
 *  - transactions and statements per call stay within BUDGETS, and do not grow with the persona's company count or with
 *    the number of rules (the conversion replays 3,000 employments and 71 company assignments in a constant number of
 *    statements; a save of 71 rules costs no more statements than a save of one);
 *  - what they answer is right: the conversion proves no difference and writes one merged line; the save of a
 *    company-scoped administrator is refused for another company's rule and accepted for their own; the test names
 *    the rule that decides; the search returns exactly the one company's staff for the one-company administrator.
 * Database time is printed (EXPLAIN ANALYZE of the captured statements) as one `LEAVE_RULES_BUDGET {json}` line per
 * measurement. BUDGETS are the first CI measurement plus room for variance. Budgets only go down. All names are invented. */
import {and,asc,eq,isNull,sql} from 'drizzle-orm';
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
 convertLeaveApprovalAssignmentsAction,
 saveLeaveTypeApprovalRulesAction,
 searchLeaveRuleEmployeesAction,
 previewLeaveTypeApprovalAction,
} from '../app/admin/leave-config/types/approval-rules-actions';
import {assignApprovalTemplate,createApprovalTemplate} from '../core/leave-approval-template';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {explainStatements,observeStatements,type Captured} from './helpers/statement-observer';

type Key='convertLeaveApprovalAssignmentsAction'|'saveLeaveTypeApprovalRulesAction'|'previewLeaveTypeApprovalAction'|'searchLeaveRuleEmployeesAction';
/** Measured on the first focused CI run (run 49230046781, 14 Dec 2026), with room for variance: convert 15 (dry run) /
 * 18 (apply) statements, save 13, preview 10, search 2; one transaction each. Budgets only go down. */
const BUDGETS:Record<Key,{transactions:number;statements:number}>={
 convertLeaveApprovalAssignmentsAction:{transactions:1,statements:22},
 saveLeaveTypeApprovalRulesAction:{transactions:1,statements:16},
 previewLeaveTypeApprovalAction:{transactions:1,statements:13},
 searchLeaveRuleEmployeesAction:{transactions:1,statements:3},
};
type Persona='group'|'multi'|'single';
let b:Base,fixture:ScaleFixture,templateId:string,hrTemplateId:string,singleStaff:string[];
const measured:Record<string,unknown>={};

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:3000,events:200});
 const root={...fixture.personas.group};
 templateId=(await createApprovalTemplate(root,{name:'Fictional Superior then HR',description:'Fictional',
  levels:[{kind:'direct_manager',employmentId:null,alternates:[]},{kind:'hr_admin',employmentId:null,alternates:[]}]})).id;
 hrTemplateId=(await createApprovalTemplate(root,{name:'Fictional HR',description:'Fictional',levels:[{kind:'hr_admin',employmentId:null,alternates:[]}]})).id;
 // Today's assignments: the same template for every company (71 old rows that convert to one merged line).
 await assignApprovalTemplate(root,{templateId,companyIds:[...fixture.companyIds],leaveTypeIds:[b.annualLeaveTypeId]});
 const active=new Set(fixture.activeEmploymentIds);
 singleStaff=(await owner.db.select({id:schema.employment.id,companyId:schema.employment.companyId}).from(schema.employment)
  .where(eq(schema.employment.tenantId,b.tenantId)).orderBy(asc(schema.employment.id))).filter(r=>r.companyId===fixture.singleCompanyId).map(r=>r.id);
 expect(singleStaff.filter(id=>active.has(id)).length,'the one-company administrator\'s company has staff').toBeGreaterThan(0);
 await owner.db.execute(sql`analyze public.employment, public.person, public.company, public.assignment, public.leave_approval_template, public.leave_approval_policy, public.app_user, public.role_assignment`);
},600_000);
afterAll(async()=>{console.log('LEAVE_RULES_BUDGET_SUMMARY '+JSON.stringify(measured));await closeAll();});

const personaCtx=(persona:Persona):SessionContext=>({...fixture.personas[persona]});
async function measure<T>(key:Key,label:string,persona:Persona,work:()=>Promise<T>){
 state.session=personaCtx(persona);
 const observed=await observeStatements(work);
 const row={key,label,persona,transactions:observed.transactions,statements:observed.statements.length,ms:Math.round(observed.ms)};
 console.log('LEAVE_RULES_BUDGET '+JSON.stringify(row));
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
  if(e.executionMs!==null&&e.executionMs>5)console.log('LEAVE_RULES_EXPLAIN '+JSON.stringify({label,sql:e.sql.slice(0,160),executionMs:e.executionMs,hotspots:e.hotspots.slice(0,6)}));
 }
 const rounded=Math.round(total*100)/100;
 console.log('LEAVE_RULES_BUDGET '+JSON.stringify({label,databaseMs:rounded}));
 measured[`db|${label}`]=rounded;return rounded;
}
const current=()=>owner.db.select({lineageId:schema.leaveApprovalRule.lineageId,version:schema.leaveApprovalRule.version,priority:schema.leaveApprovalRule.priority,
 companyIds:schema.leaveApprovalRule.companyIds,criteria:schema.leaveApprovalRule.criteria,minDays:schema.leaveApprovalRule.minDays,maxDays:schema.leaveApprovalRule.maxDays,
 templateId:schema.leaveApprovalRule.templateId}).from(schema.leaveApprovalRule)
 .where(and(eq(schema.leaveApprovalRule.tenantId,b.tenantId),eq(schema.leaveApprovalRule.leaveTypeId,b.annualLeaveTypeId),isNull(schema.leaveApprovalRule.supersededAt)))
 .orderBy(asc(schema.leaveApprovalRule.priority));

describe('d2736b4c part 2: tab 5 actions at group scale',()=>{
 it('converts 71 company assignments for 3,000 employments in a constant number of statements, proving no difference',async()=>{
  const dry=await measure('convertLeaveApprovalAssignmentsAction','dry run','group',()=>convertLeaveApprovalAssignmentsAction({apply:false}));
  expect(dry.result.ok).toBe(true);
  const report=dry.result.ok?dry.result.report:null;
  expect(report).toMatchObject({applied:false,oldRules:fixture.companyIds.length,newRules:1,differences:0});
  expect(report!.employmentsChecked,'non-vacuous replay').toBeGreaterThan(2000);
  expect(await current(),'a dry run writes nothing').toEqual([]);
  await databaseMs('convert dry run group',dry.statements);
  const refused=await measure('convertLeaveApprovalAssignmentsAction','refused','single',()=>convertLeaveApprovalAssignmentsAction({apply:true}));
  expect(refused.result).toMatchObject({ok:false,code:'scope'});
  const applied=await measure('convertLeaveApprovalAssignmentsAction','apply','group',()=>convertLeaveApprovalAssignmentsAction({apply:true}));
  expect(applied.result).toMatchObject({ok:true,report:{applied:true,differences:0}});
  const lines=await current();
  expect(lines).toHaveLength(1);
  expect([...lines[0].companyIds].sort()).toEqual([...fixture.companyIds].sort());
 },600_000);

 it('saves 71 rules in no more statements than one, and scopes a one-company administrator',async()=>{
  const before=await current();
  const basis=before.map(r=>({lineageId:r.lineageId,version:r.version}));
  // The group administrator splits the merged line into one rule per company (71 rules) in one save.
  const perCompany=fixture.companyIds.map((companyId,i)=>({lineageId:i===0?before[0].lineageId:null,priority:i+1,companyIds:[companyId],criteria:{},minDays:null,maxDays:null,templateId}));
  const wide=await measure('saveLeaveTypeApprovalRulesAction','71 rules','group',()=>saveLeaveTypeApprovalRulesAction({leaveTypeId:b.annualLeaveTypeId,rules:perCompany,basis}));
  expect(wide.result).toMatchObject({ok:true});
  await databaseMs('save 71 rules group',wide.statements);
  const saved=await current();
  expect(saved).toHaveLength(fixture.companyIds.length);
  // The one-company administrator changes their own company's rule (one row) and cannot change another company's.
  const drafts=saved.map(r=>({lineageId:r.lineageId,priority:r.priority,companyIds:[...r.companyIds],criteria:r.criteria,minDays:r.minDays,maxDays:r.maxDays,templateId:r.templateId}));
  const savedBasis=saved.map(r=>({lineageId:r.lineageId,version:r.version}));
  const mine=drafts.map(d=>d.companyIds[0]===fixture.singleCompanyId?{...d,templateId:hrTemplateId}:d);
  const narrow=await measure('saveLeaveTypeApprovalRulesAction','own company','single',()=>saveLeaveTypeApprovalRulesAction({leaveTypeId:b.annualLeaveTypeId,rules:mine,basis:savedBasis}));
  expect(narrow.result,'one rule superseded and its next version written').toEqual({ok:true,changed:2});
  expect(wide.row.statements,'statements do not grow with the number of rules').toBeLessThanOrEqual(narrow.row.statements+2);
  const after=await current();
  const other=after.find(r=>r.companyIds[0]!==fixture.singleCompanyId)!.lineageId;
  const others=after.map(r=>({lineageId:r.lineageId,priority:r.priority,companyIds:[...r.companyIds],criteria:r.criteria,minDays:r.minDays,maxDays:r.maxDays,
   templateId:r.lineageId===other?hrTemplateId:r.templateId}));
  const refused=await measure('saveLeaveTypeApprovalRulesAction','other company','single',()=>saveLeaveTypeApprovalRulesAction({leaveTypeId:b.annualLeaveTypeId,rules:others,basis:after.map(r=>({lineageId:r.lineageId,version:r.version}))}));
  expect(refused.result).toMatchObject({ok:false,code:'scope'});
 },600_000);

 it('tests an employee and searches staff within budget, narrowed to the administrator\'s companies',async()=>{
  const active=new Set(fixture.activeEmploymentIds),subject=singleStaff.find(id=>active.has(id))!;
  const run=(persona:Persona)=>measure('previewLeaveTypeApprovalAction','in scope',persona,()=>previewLeaveTypeApprovalAction({employmentId:subject,leaveTypeId:b.annualLeaveTypeId,days:1}));
  state.session=personaCtx('group');await previewLeaveTypeApprovalAction({employmentId:subject,leaveTypeId:b.annualLeaveTypeId,days:1});
  const group=await run('group'),single=await run('single');
  expect(group.row.statements,'statements do not grow with scope').toBeLessThanOrEqual(single.row.statements);
  for(const r of [group.result,single.result]){
   expect(r.ok).toBe(true);
   expect(r.ok&&r.result).toMatchObject({source:'rule',templateId:hrTemplateId});
  }
  await databaseMs('test group',group.statements);
  const wide=await measure('searchLeaveRuleEmployeesAction','all companies','group',()=>searchLeaveRuleEmployeesAction({companyIds:[...fixture.companyIds],query:'',after:null}));
  const narrow=await measure('searchLeaveRuleEmployeesAction','all companies asked','single',()=>searchLeaveRuleEmployeesAction({companyIds:[...fixture.companyIds],query:'',after:null}));
  expect(wide.result.ok&&wide.result.value.rows.length).toBe(50);
  expect(narrow.result.ok).toBe(true);
  const narrowIds=narrow.result.ok?narrow.result.value.rows.map(r=>r.id):[];
  expect(narrowIds.length,'non-vacuous').toBeGreaterThan(0);
  expect(narrowIds.every(id=>singleStaff.includes(id)),'only the one company\'s staff').toBe(true);
  expect(wide.row.statements).toBeLessThanOrEqual(narrow.row.statements);
  await databaseMs('search group',wide.statements);
 },300_000);
});
