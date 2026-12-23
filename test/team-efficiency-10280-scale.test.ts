/** AI-native rebuild P1-7 at group scale (ADR 0181 read budgets and access-rule timing; migration 10280,
 * db/migrations/10280_ai_team_efficiency.sql) on the fictional 71-company / 1,000-employment group fixture (buildScaleFixture),
 * with a year of loop records over every company: a Pre-salary run each company each day, 20 follow-ups each company each
 * month closed by people, and the Salary and Audit loops' runs.
 *
 *  - The efficiency page (app/control-tower/teams/efficiency/page.tsx), rendered as one server render for a holder of
 *    Workforce insights over all 71 companies, stays within BUDGET, for each range.
 *  - The counts equal an independent owner query of the same records, for each kind of work.
 *  - RULE TEXT: 10280 adds one new table with new rules (the tenant, and app.access_capability_allowed asked once per
 *    statement as an InitPlan) and changes no existing table, rule or function, so the new text is timed alone with
 *    EXPLAIN ANALYZE (explainStatements) on the page's real statements, with the reader's own aggregate over a year of
 *    records. Every plan is printed as one `POLICY_TIMING_10280 {json}` line. All names are invented. */
import {createElement} from 'react';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown}));
vi.mock('next/headers',()=>({headers:async()=>new Headers({'x-pathname':'/control-tower/teams/efficiency'}),cookies:async()=>({get:()=>undefined,getAll:()=>[],has:()=>false})}));
vi.mock('next-intl/server',()=>{
 const translator=(namespace?:string)=>{
  const t=(key:string,values?:Record<string,unknown>)=>`${namespace?namespace+'.':''}${key}${values?JSON.stringify(values):''}`;
  return Object.assign(t,{rich:t,markup:t,raw:(key:string)=>key,has:()=>true});
 };
 return {getLocale:async()=>'en',getTranslations:async(arg?:string|{namespace?:string})=>translator(typeof arg==='string'?arg:arg?.namespace),
  getFormatter:async()=>({dateTime:(value:Date)=>new Date(value).toISOString(),number:(value:number)=>String(value),list:(items:string[])=>items.join(', ')})};
});
vi.mock('next/navigation',async importOriginal=>({...await importOriginal<typeof import('next/navigation')>(),
 redirect:vi.fn((url:string)=>{throw Object.assign(new Error(`NEXT_REDIRECT ${url}`),{digest:`NEXT_REDIRECT;replace;${url}`});})}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));

import type {SessionContext} from '../db/client';
import EfficiencyPage from '../app/control-tower/teams/efficiency/page';
import {EFFICIENCY_RANGES,efficiencyRange,readTeamEfficiency} from '../core/teams/efficiency';
import {instantFromKualaLumpurLocal} from '../lib/hr-date';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {explainStatements,observeStatements} from './helpers/statement-observer';
import {serverTreeSnapshot} from './helpers/server-tree-snapshot';

/** The ceiling this page was built to, as measured. Only goes down; raising it needs an ADR note. */
const BUDGET={transactions:2,statements:10};
/** Ceilings for one statement (ms on the CI runner, EXPLAIN ANALYZE overhead included), as the 10180 evidence uses. */
const LIMITS={executionMs:400,planningMs:400};
let b:Base,fixture:ScaleFixture,holder:SessionContext;

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 holder={...fixture.personas.group};
 await owner.client`insert into access_user_override(tenant_id,user_id,capability_id,effect) values(${b.tenantId}::uuid,${holder.userId!}::uuid,'ai.workforce_insights','allow')`;
 const sponsor=holder.userId!;
 await owner.client.begin(async tx=>{
  await tx`set local session_replication_role = replica`;
  // A year of daily Pre-salary runs on every company, and a run of the Salary and Audit loops each company each month.
  await tx`insert into teras_loop_run(tenant_id,run_id,worker_id,company_id,status,sponsor_user_id,loop_version,started_at,finished_at,checks,reads)
   select ${b.tenantId}::uuid,gen_random_uuid(),'loop_payroll_inputs',c,'ran',${sponsor}::uuid,'fixture:1',now()-make_interval(days=>d),now()-make_interval(days=>d)+interval '4 seconds','[]','[]'
   from unnest(${fixture.companyIds}::uuid[]) c cross join generate_series(0,364) d`;
  await tx`insert into teras_loop_run(tenant_id,run_id,worker_id,company_id,status,sponsor_user_id,loop_version,started_at,finished_at,checks,reads)
   select ${b.tenantId}::uuid,gen_random_uuid(),w,c,'ran',${sponsor}::uuid,'fixture:1',now()-make_interval(days=>m*30),now()-make_interval(days=>m*30)+interval '9 seconds','[]','[]'
   from unnest(${fixture.companyIds}::uuid[]) c cross join generate_series(0,11) m cross join unnest(array['loop_salary_payroll','loop_payroll_audit']) w`;
  // 20 follow-ups per company per month, closed by people; every tenth one changed.
  await tx`insert into teras_loop_case(tenant_id,worker_id,company_id,subject_key,recipient,state,close_reason,resolution,first_opened_at,opened_at,checked_at,closed_at,opened_run_id,checked_run_id)
   select ${b.tenantId}::uuid,'loop_payroll_inputs',c,'item:'||gen_random_uuid(),'payroll','closed','done',case when n%10=0 then 'changed' else 'as_prepared' end,
    now()-make_interval(days=>m*30+2),now()-make_interval(days=>m*30+2),now()-make_interval(days=>m*30+2),now()-make_interval(days=>m*30,hours=>n),gen_random_uuid(),gen_random_uuid()
   from unnest(${fixture.companyIds}::uuid[]) c cross join generate_series(0,11) m cross join generate_series(1,20) n`;
 });
 await owner.client`analyze public.teras_loop_run, public.teras_loop_case, public.teras_loop_action, public.payroll_batch, public.ai_team_standard_time, public.access_user_override`;
},600_000);
afterAll(closeAll);

const render=(range:string)=>serverTreeSnapshot(createElement(EfficiencyPage,{searchParams:Promise.resolve({range})}));

describe('10280: the team efficiency page at group scale',()=>{
 it('renders every range within budget, on the same counts as an independent query',async()=>{
  const counts:Record<string,{transactions:number;statements:number}>={};
  state.session=holder;await render('this_month');
  for(const range of EFFICIENCY_RANGES){
   const run=await observeStatements(()=>render(range));
   counts[range]={transactions:run.transactions,statements:run.statements.length};
   expect(JSON.stringify(run.result),range).toContain('aiCentre.teams.efficiency.kind.pre_salary_checks.name');
   expect(run.transactions,range).toBeLessThanOrEqual(BUDGET.transactions);
   expect(run.statements.length,range).toBeLessThanOrEqual(BUDGET.statements);
   const {from,to}=efficiencyRange(range);
   const at=(day:string)=>new Date(instantFromKualaLumpurLocal(`${day}T00:00`)!).toISOString();
   const [expected]=await owner.client<{runs:number;seconds:number;salary:number;audit:number;cases:number;kept:number;changed:number;closes:number}[]>`select
    (select count(*)::int from teras_loop_run where tenant_id=${b.tenantId}::uuid and worker_id='loop_payroll_inputs' and status='ran' and started_at>=${at(from)} and started_at<${at(to)}) as runs,
    (select coalesce(sum(extract(epoch from finished_at-started_at)),0)::float8 from teras_loop_run where tenant_id=${b.tenantId}::uuid and worker_id='loop_payroll_inputs' and status='ran' and started_at>=${at(from)} and started_at<${at(to)}) as seconds,
    (select count(*)::int from teras_loop_run where tenant_id=${b.tenantId}::uuid and worker_id='loop_salary_payroll' and status='ran' and started_at>=${at(from)} and started_at<${at(to)}) as salary,
    (select count(*)::int from teras_loop_run where tenant_id=${b.tenantId}::uuid and worker_id='loop_payroll_audit' and status='ran' and started_at>=${at(from)} and started_at<${at(to)}) as audit,
    (select count(*)::int from teras_loop_case where tenant_id=${b.tenantId}::uuid and worker_id='loop_payroll_inputs' and state='closed' and close_reason='done' and closed_at>=${at(from)} and closed_at<${at(to)}) as cases,
    (select count(*)::int from teras_loop_case where tenant_id=${b.tenantId}::uuid and worker_id='loop_payroll_inputs' and resolution='as_prepared' and closed_at>=${at(from)} and closed_at<${at(to)}) as kept,
    (select count(*)::int from teras_loop_case where tenant_id=${b.tenantId}::uuid and worker_id='loop_payroll_inputs' and resolution='changed' and closed_at>=${at(from)} and closed_at<${at(to)}) as changed,
    (select count(*)::int from payroll_batch where tenant_id=${b.tenantId}::uuid and closed_at>=${at(from)} and closed_at<${at(to)}) as closes`;
   expect(expected.runs,range+': the fixture has runs in the range').toBeGreaterThan(0);
   const view=await readTeamEfficiency(holder,'payroll',range);
   if(!view.allowed)throw Error('refused');
   const byKind=Object.fromEntries(view.rows.map(row=>[row.kind,row]));
   expect(byKind.pre_salary_checks,range).toMatchObject({agentItems:expected.runs,agentSeconds:expected.seconds});
   expect(byKind.salary_checks.agentItems,range).toBe(expected.salary);
   expect(byKind.audit_checks.agentItems,range).toBe(expected.audit);
   expect(byKind.pre_salary_follow_up,range).toMatchObject({personItems:expected.cases,personKept:expected.kept,personChanged:expected.changed});
   expect(byKind.payroll_close.personItems,range).toBe(expected.closes);
   // RULE TEXT and the reader's aggregates, on this render's real statements.
   const explained=await explainStatements(run.statements);
   const timed=explained.filter(e=>/ai_team_standard_time|ai_team_efficiency/.test(e.sql));
   expect(timed.length,range+': the standard times and the counts are timed').toBe(2);
   for(const e of timed){
    console.log('POLICY_TIMING_10280 '+JSON.stringify({range,sql:e.sql.slice(0,100),executionMs:e.executionMs,planningMs:e.planningMs,hotspots:e.hotspots.slice(0,4)}));
    expect(e.error,range).toBeUndefined();
    expect(e.executionMs!,range+': execution ms').toBeLessThanOrEqual(LIMITS.executionMs);
    expect(e.planningMs!,range+': planning ms').toBeLessThanOrEqual(LIMITS.planningMs);
    expect(e.hotspots.filter(h=>h.relation==='ai_team_standard_time'&&h.loops>1),range).toEqual([]);
   }
  }
  console.log('TEAM_EFFICIENCY_PAGE_BUDGET '+JSON.stringify(counts));
 },600_000);
 it('shows a group administrator without the permission only the notice',async()=>{
  state.session={...fixture.personas.multi};
  const run=await observeStatements(()=>render('this_month'));
  const text=JSON.stringify(run.result);
  expect(text).toContain('aiCentre.teams.efficiency.restricted');
  expect(text).not.toContain('kind.pre_salary_checks');
 },120_000);
});
