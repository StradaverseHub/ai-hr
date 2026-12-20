/** AI-native rebuild P1-4 — AI Centre › Operations › Teams at group scale (ADR 0181 read budgets;
 * docs/SCALE-AND-RELEASE-RULES.md rule 2). The page (app/control-tower/teams/page.tsx) is rendered as a server render runs
 * it, on the fictional 71-company group fixture, for the group administrator, an administrator granted every company one by
 * one, and a one-company administrator. Its transactions and statements stay within BUDGET and do not grow with the number
 * of companies. All names are invented. */
import {createElement} from 'react';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown}));
vi.mock('next/headers',()=>({headers:async()=>new Headers({'x-pathname':'/control-tower/teams'}),cookies:async()=>({get:()=>undefined,getAll:()=>[],has:()=>false})}));
vi.mock('next-intl/server',()=>{
 const translator=(namespace?:string)=>{
  const t=(key:string,values?:Record<string,unknown>)=>`${namespace?namespace+'.':''}${key}${values?JSON.stringify(values):''}`;
  return Object.assign(t,{rich:t,markup:t,raw:(key:string)=>key,has:()=>true});
 };
 return {getLocale:async()=>'en',getTranslations:async(arg?:string|{namespace?:string})=>translator(typeof arg==='string'?arg:arg?.namespace),
  getFormatter:async()=>({dateTime:(value:Date)=>new Date(value).toISOString(),number:(value:number)=>String(value)})};
});
vi.mock('next/navigation',async importOriginal=>({...await importOriginal<typeof import('next/navigation')>(),
 redirect:vi.fn((url:string)=>{throw Object.assign(new Error(`NEXT_REDIRECT ${url}`),{digest:`NEXT_REDIRECT;replace;${url}`});})}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));

import TeamsPage from '../app/control-tower/teams/page';
import {closeAll,entitledCtx,migrateTestDb,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {observeStatements} from './helpers/statement-observer';
import {serverTreeSnapshot} from './helpers/server-tree-snapshot';

/** The ceiling this page was built to: one Payroll cycle overview and one Audit loop summary. Only goes down. */
const BUDGET={transactions:4,statements:60};
let b:Base,fixture:ScaleFixture;
beforeAll(async()=>{await migrateTestDb();await resetDb();b=await seedBase();await setModule(b.tenantId,'payroll','active');fixture=await buildScaleFixture(b,{employments:2000,events:200});},600_000);
afterAll(closeAll);
const render=()=>serverTreeSnapshot(createElement(TeamsPage,{searchParams:Promise.resolve({})}));

describe('the Teams page at group scale',()=>{
 it('stays within budget, and costs no more for 71 companies than for one',async()=>{
  const counts:Record<string,{transactions:number;statements:number}>={};
  for(const persona of ['group','multi','single'] as const){
   state.session={...fixture.personas[persona]};
   const run=await observeStatements(render);
   counts[persona]={transactions:run.transactions,statements:run.statements.length};
   expect(JSON.stringify(run.result),persona).toContain('aiCentre.teams.stage.approval');
  }
  console.log('PAYROLL_TEAM_PAGE_BUDGET '+JSON.stringify(counts));
  for(const [persona,row] of Object.entries(counts)){
   expect(row.transactions,persona).toBeGreaterThan(0);
   expect(row.transactions,persona).toBeLessThanOrEqual(BUDGET.transactions);
   expect(row.statements,persona).toBeLessThanOrEqual(BUDGET.statements);
  }
  expect(counts.group.statements).toBeLessThanOrEqual(counts.single.statements);
  expect(counts.multi.statements).toBeLessThanOrEqual(counts.single.statements);
 },600_000);
 it('sends away a person who is not an administrator',async()=>{
  state.session={...await entitledCtx(b,['employee']),roles:['employee'],grants:[{role:'employee',companyId:null}]};
  await expect(render()).rejects.toThrow(/NEXT_REDIRECT/);
 },120_000);
});
