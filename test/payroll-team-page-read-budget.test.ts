/** AI-native rebuild P1-4 — AI Centre › Operations › Teams at group scale (ADR 0181 read budgets;
 * docs/SCALE-AND-RELEASE-RULES.md rule 2). The page (app/control-tower/teams/page.tsx) is rendered as a server render runs
 * it, on the fictional 71-company group fixture, for the group administrator, an administrator granted every company one by
 * one, and a one-company administrator. Its transactions and statements stay within BUDGET, and no statement repeats with the
 * number of companies. A persona with past payroll runs sends a few more than one with none: the past months' unlock
 * counts are read only where there are runs. With a customer's own teams switched on (P4-3, AIHR_OWN_TEAMS_COMPANIES), the
 * administrator's company context and the teams are read once each more, whatever the number of teams. All names are
 * invented. */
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
  getFormatter:async()=>({dateTime:(value:Date)=>new Date(value).toISOString(),number:(value:number)=>String(value),list:(value:readonly string[])=>[...value].join(', ')})};
});
vi.mock('next/navigation',async importOriginal=>({...await importOriginal<typeof import('next/navigation')>(),
 redirect:vi.fn((url:string)=>{throw Object.assign(new Error(`NEXT_REDIRECT ${url}`),{digest:`NEXT_REDIRECT;replace;${url}`});})}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));

import TeamsPage from '../app/control-tower/teams/page';
import {sql} from 'drizzle-orm';
import {closeAll,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {observeStatements} from './helpers/statement-observer';
import {serverTreeSnapshot} from './helpers/server-tree-snapshot';

/** The ceiling this page was built to, as measured: one Payroll cycle overview, one Audit loop summary, the team's settings
 * (P1-6: one transaction, its dial and its members) and, since the Loops list became part of Teams (owner, 27 December 2026),
 * one read of every loop's switch, last run and figures, which that page made before. Only goes down. */
const BUDGET={transactions:4,statements:53};
/** With own teams on (P4-3): the administrator's company context (the frame's cached read on a real page) and the teams. */
const OWN_TEAMS_BUDGET={transactions:6,statements:55};
/** No statement is sent once per company: the overview repeats one at most once per loop or month it shows. */
const MAX_REPEATS=8;
let b:Base,fixture:ScaleFixture;
beforeAll(async()=>{await migrateTestDb();await resetDb();b=await seedBase();await setModule(b.tenantId,'payroll','active');fixture=await buildScaleFixture(b,{employments:2000,events:200});},600_000);
const SETTING=process.env.AIHR_OWN_TEAMS_COMPANIES;
afterAll(async()=>{if(SETTING===undefined)delete process.env.AIHR_OWN_TEAMS_COMPANIES;else process.env.AIHR_OWN_TEAMS_COMPANIES=SETTING;await closeAll();});
const render=()=>serverTreeSnapshot(createElement(TeamsPage,{searchParams:Promise.resolve({})}));

describe('the Teams page at group scale',()=>{
 it('stays within budget for 71 companies and for one, and repeats no statement per company',async()=>{
  const counts:Record<string,{transactions:number;statements:number;repeats:number}>={};
  for(const persona of ['group','multi','single'] as const){
   state.session={...fixture.personas[persona]};
   const run=await observeStatements(render);
   const times=new Map<string,number>();
   for(const {sql} of run.statements)times.set(sql,(times.get(sql)??0)+1);
   counts[persona]={transactions:run.transactions,statements:run.statements.length,repeats:Math.max(...times.values())};
   expect(JSON.stringify(run.result),persona).toContain('aiCentre.teams.stage.approval');
  }
  console.log('PAYROLL_TEAM_PAGE_BUDGET '+JSON.stringify(counts));
  for(const [persona,row] of Object.entries(counts)){
   expect(row.transactions,persona).toBeGreaterThan(0);
   expect(row.transactions,persona).toBeLessThanOrEqual(BUDGET.transactions);
   expect(row.statements,persona).toBeLessThanOrEqual(BUDGET.statements);
   expect(row.repeats,persona+': one statement repeated').toBeLessThanOrEqual(MAX_REPEATS);
  }
  expect(fixture.companyIds.length).toBeGreaterThan(MAX_REPEATS*5);
 },600_000);
 it('reads a customer\'s own teams once more when switched on, whatever their number (P4-3)',async()=>{
  delete process.env.AIHR_OWN_TEAMS_COMPANIES;
  const group=fixture.personas.group.userId!;
  for(let n=0;n<20;n++)await owner.db.execute(sql`insert into ai_own_team(tenant_id,name,job,loops,dial,created_by_user_id,changed_by_user_id)
   values(${b.tenantId}::uuid,${'Fictional own team '+String(n).padStart(2,'0')},'A fictional team','{payroll.salary,compliance.deadlines}'::text[],'suggest',${group}::uuid,${group}::uuid)`);
  process.env.AIHR_OWN_TEAMS_COMPANIES=[...new Set([fixture.companyIds[0],fixture.singleCompanyId])].join(',');
  const counts:Record<string,{transactions:number;statements:number}>={};
  for(const persona of ['group','multi','single'] as const){
   state.session={...fixture.personas[persona]};
   const run=await observeStatements(render);
   counts[persona]={transactions:run.transactions,statements:run.statements.length};
   const text=JSON.stringify(run.result);
   // A group administrator sees every team; the others are on none.
   expect(text.includes('Fictional own team 19'),persona).toBe(persona==='group');
   expect(run.statements.filter(row=>/from public\.ai_own_team/.test(row.sql)),persona).toHaveLength(1);
  }
  console.log('PAYROLL_TEAM_PAGE_OWN_TEAMS_BUDGET '+JSON.stringify(counts));
  for(const [persona,row] of Object.entries(counts)){
   expect(row.transactions,persona).toBeLessThanOrEqual(OWN_TEAMS_BUDGET.transactions);
   expect(row.statements,persona).toBeLessThanOrEqual(OWN_TEAMS_BUDGET.statements);
  }
  delete process.env.AIHR_OWN_TEAMS_COMPANIES;
 },600_000);
 it('sends away a person who is not an administrator',async()=>{
  state.session={...await entitledCtx(b,['employee']),roles:['employee'],grants:[{role:'employee',companyId:null}]};
  await expect(render()).rejects.toThrow(/NEXT_REDIRECT/);
 },120_000);
});
