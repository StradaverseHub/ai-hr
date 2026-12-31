/** Board d8f83691 — Leave > Settings > Approval Workflow at group scale (ADR 0181 read budgets; FUTURE-BUILD-CONTRACT
 * "Database read cost"; docs/SCALE-AND-RELEASE-RULES.md rules 2 and 3).
 *
 * The page read each company's escalation settings in a transaction of its own, so a group of 71 companies paid 71
 * more reads than a single company. That loop left with Approval Escalation Settings. On the fictional 71-company group
 * fixture (test/helpers/ai-centre-scale-fixture.ts), with an assignment in every company, the page is rendered for the
 * group administrator, an administrator granted all 71 companies one by one, and a one-company administrator, before
 * and after the one-time conversion to priority rules:
 *  - transactions and statements stay within BUDGETS and do not grow with the number of companies;
 *  - no statement reads the escalation settings;
 *  - what it renders is right: before the conversion each administrator's Assignment Template lists exactly their own
 *    companies' assignments; after it, the section and its reads are gone.
 * Every measurement is printed as one `D8F83691_BUDGET {json}` line. All names are invented. */
import {createElement} from 'react';
import {eq,sql} from 'drizzle-orm';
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
 redirect:vi.fn((url:string)=>{throw Object.assign(new Error(`NEXT_REDIRECT ${url}`),{digest:`NEXT_REDIRECT;replace;${url}`});})}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));

import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import LeaveConfigApprovalChainsPage from '../app/admin/leave-config/approval-chains/page';
import {createLeaveApprovalRule} from '../core/leave-approval-policy';
import {convertLeaveApprovalRules} from '../core/leave-approval-rules';
import {assignApprovalTemplate} from '../core/leave-approval-template';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import { createStoredTemplate } from './helpers/older-approval-sources';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {observeStatements} from './helpers/statement-observer';
import {serverTreeSnapshot} from './helpers/server-tree-snapshot';

type State='assignments'|'converted';
type Persona='group'|'multi'|'single';
const PERSONAS:Persona[]=['group','multi','single'];
/** Budgets only go down; raising one needs an ADR note (ADR 0181). The CI runner measured 18 transactions and 37
 * statements before the conversion, 10 and 21 after it, the same for all three administrators; the statements carry a
 * margin of three. */
const BUDGETS:Record<State,{transactions:number;statements:number}>={
 assignments:{transactions:18,statements:40},
 converted:{transactions:10,statements:24},
};
let b:Base,fixture:ScaleFixture;
const measured:Record<string,{transactions:number;statements:number}>={};
// The driver's own array-type lookup, sent once on each connection the pool newly opens: connection set-up, not work.
const driverSetUp=(text:string)=>/^\s*select b\.oid, b\.typarray\s+from pg_catalog\.pg_type\b/i.test(text);

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 const root=adminCtx(b);
 const templateId=(await createStoredTemplate(root,{name:'Fictional Superior then HR',description:null,
  levels:[{kind:'direct_manager',employmentId:null,alternates:[]},{kind:'hr_admin',employmentId:null,alternates:[]}]})).id;
 await assignApprovalTemplate(root,{templateId,companyIds:[...fixture.companyIds],leaveTypeIds:[b.annualLeaveTypeId]});
 // One rule narrowed by position in the one-company administrator's company, so every persona's page also draws the
 // read-only list and pays for its labels.
 const [position]=await owner.db.insert(schema.position).values({tenantId:b.tenantId,companyId:fixture.singleCompanyId,title:'Fictional Supervisor'}).returning({id:schema.position.id});
 await createLeaveApprovalRule(root,{companyId:fixture.singleCompanyId,leaveTypeId:b.annualLeaveTypeId,positionId:position.id,templateId,levels:[]});
 // Every company still has escalation stored as on: the page must neither read nor show it.
 await owner.db.update(schema.company).set({escalationEnabled:true,escalateAfterDays:3}).where(eq(schema.company.tenantId,b.tenantId));
 await owner.db.execute(sql`analyze public.employment, public.company, public.leave_approval_template, public.leave_approval_policy, public.position`);
},600_000);
afterAll(async()=>{console.log('D8F83691_BUDGET_SUMMARY '+JSON.stringify(measured));await closeAll();});

const personaCtx=(persona:Persona):SessionContext=>({...fixture.personas[persona]});
const render=()=>serverTreeSnapshot(createElement(LeaveConfigApprovalChainsPage,{searchParams:Promise.resolve({})}));
async function measure(key:State,persona:Persona){
 state.session=personaCtx(persona);state.cookies={};
 const observed=await observeStatements(render);
 const statements=observed.statements.filter(s=>!driverSetUp(s.sql));
 const row={transactions:observed.transactions,statements:statements.length};
 console.log('D8F83691_BUDGET '+JSON.stringify({key,persona,...row,ms:Math.round(observed.ms)}));
 measured[`${key}|${persona}`]=row;
 expect(row.transactions,`${key} ${persona} transactions`).toBeGreaterThan(0);
 expect(row.transactions,`${key} ${persona} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
 expect(row.statements,`${key} ${persona} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
 expect(statements.filter(s=>/escalat/i.test(s.sql)).map(s=>s.sql.slice(0,120)),`${key} ${persona}: no escalation read`).toEqual([]);
 return {tree:observed.result,row};
}
/** The props of the page's client islands of one name. */
function islands(tree:unknown,type:string):Record<string,unknown>[]{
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
type AssignmentProps={assignments:{companyId:string}[]};
const byCompany=(props:AssignmentProps)=>[...new Set(props.assignments.map(a=>a.companyId))].sort();

describe('d8f83691: the Approval Workflow page at group scale',()=>{
 it('costs a group of 71 companies no more than one company, before and after the conversion',async()=>{
  expect(fixture.companyIds.length).toBe(71);
  state.session=personaCtx('group');await render(); // the first render in a worker also pays module and catalogue costs
  const run=async(key:State)=>{
   const out={} as Record<Persona,Awaited<ReturnType<typeof measure>>>;
   for(const persona of PERSONAS)out[persona]=await measure(key,persona);
   for(const persona of ['group','multi'] as const){
    expect(out[persona].row.transactions,`${key} ${persona}: transactions do not grow with companies`).toBeLessThanOrEqual(out.single.row.transactions);
    expect(out[persona].row.statements,`${key} ${persona}: statements do not grow with companies`).toBeLessThanOrEqual(out.single.row.statements);
   }
   return out;
  };
  const before=await run('assignments');
  const every=[...fixture.companyIds].sort();
  for(const [persona,want] of [['group',every],['multi',every],['single',[fixture.singleCompanyId]]] as const){
   const found=islands(before[persona].tree,'ApprovalAssignmentManager') as unknown as AssignmentProps[];
   expect(found,`${persona} sees Assignment Template`).toHaveLength(1);
   expect(byCompany(found[0]),`${persona} sees their own companies' assignments`).toEqual(want);
   expect(JSON.stringify(before[persona].tree)).toContain('approval-rule-scopes');
  }

  expect(await convertLeaveApprovalRules(adminCtx(b),{apply:true})).toMatchObject({applied:true,differences:0});
  const after=await run('converted');
  for(const persona of PERSONAS){
   expect(islands(after[persona].tree,'ApprovalAssignmentManager')).toEqual([]);
   expect(JSON.stringify(after[persona].tree)).not.toContain('approval-rule-scopes');
   expect(JSON.stringify(after[persona].tree),'the templates are still listed').toContain('Fictional Superior then HR');
   expect(after[persona].row.transactions,'the read-only list is not read after the conversion').toBeLessThan(before[persona].row.transactions);
  }
 },600_000);
});
