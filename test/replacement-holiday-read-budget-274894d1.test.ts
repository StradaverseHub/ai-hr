/** Board 274894d1 — what the page "Replacement public holidays" and its two actions cost the database at group size (ADR 0181 read
 *  budgets; docs/SCALE-AND-RELEASE-RULES.md): 71 companies, 5,000 employments and 10,000 cases, for the group administrator, one granted
 *  every company one by one, and one of a single company. The number of statements follows neither the companies, the employees nor the
 *  size of the page. Every measurement is printed as `REPLACEMENT_BUDGET_274894D1 {json}`. */
import {createElement} from 'react';
import {afterAll,beforeAll,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown}));
vi.mock('next/headers',()=>({headers:async()=>new Headers({'x-pathname':'/admin/holidays/replacements'}),cookies:async()=>({get:()=>undefined,getAll:()=>[],has:()=>false})}));
vi.mock('next-intl/server',()=>{
 const translator=()=>{const t=(key:string,values?:Record<string,unknown>)=>`${key}${values?JSON.stringify(values,(_k,v)=>typeof v==='function'?undefined:v):''}`;return Object.assign(t,{rich:t,markup:t,raw:(key:string)=>key,has:()=>true});};
 return{getLocale:async()=>'en',getTranslations:async()=>translator()};
});
vi.mock('../lib/session',async original=>({...(await original<typeof import('../lib/session')>()),getSession:async()=>state.session}));

import type {SessionContext} from '../db/client';
import ReplacementHolidayPage from '../app/admin/holidays/replacements/page';
import {adjustReplacementAction,saveReplacementPolicyAction} from '../app/admin/holidays/replacements/actions';
import {replacementCasesPage} from '../core/replacement-holiday-cases';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {saveRule,scaleAssignments,weekShift} from './helpers/replacement-holiday-fixture';
import {YEAR,on} from './helpers/replacement-holiday-dates';
import {explainStatements,observeStatements,type Captured,type ExplainedStatement} from './helpers/statement-observer';
import {serverTreeSnapshot} from './helpers/server-tree-snapshot';

/** Budgets only go down; raising one needs an ADR note (ADR 0181). `history` also reads the history of one case. */
const PAGE={list:{transactions:4,statements:15},search:{transactions:4,statements:15},history:{transactions:5,statements:17}};
const ACTION={effect:{transactions:1,statements:6},stay:{transactions:1,statements:4},save:{transactions:1,statements:11},adjust:{transactions:1,statements:39},waive:{transactions:1,statements:17},release:{transactions:1,statements:14}};
/** Pages one opening reads (the same on any runner) and its time, each statement at the best of three. */
const DB_PAGES=120_000,DB_MS=600;
let b:Base,fixture:ScaleFixture;
const DAYS=[on('2026-08-30'),on('2026-11-08')];

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();fixture=await buildScaleFixture(b,{employments:5000,events:200});
 const shiftId=await weekShift(b);await saveRule(b);
 await owner.client.begin(async tx=>{
  await tx`set local session_replication_role = replica`;
  await scaleAssignments(tx,b.tenantId);
  await tx`update employment set default_shift_id = ${shiftId}::uuid where tenant_id = ${b.tenantId}::uuid`;
  for(const day of DAYS)await tx`insert into holiday (tenant_id, country, company_id, holiday_date, name) values (${b.tenantId}::uuid, 'MY', ${b.companyId}::uuid, ${day}, 'Fictional Holiday')`;
  await tx`insert into replacement_holiday (tenant_id, employment_id, company_id, source_holiday_id, source_date, source_name, policy_id, input_digest, status, replacement_date, reason)
   select e.tenant_id, e.id, e.company_id, h.id, h.holiday_date, h.name, (select p.id from replacement_holiday_policy p where p.tenant_id = e.tenant_id limit 1), 'fixture', 'allocated', h.holiday_date + 1, 'public_holiday_on_rest'
   from employment e join holiday h on h.company_id = ${b.companyId}::uuid and h.tenant_id = e.tenant_id where e.tenant_id = ${b.tenantId}::uuid on conflict do nothing`;
  await tx`insert into replacement_holiday_revision (tenant_id, allocation_id, employment_id, company_id, snapshot, created_by)
   select r.tenant_id, r.id, r.employment_id, r.company_id, jsonb_build_object('before', null, 'after', jsonb_build_object('sourceDate', r.source_date, 'sourceName', r.source_name, 'replacementDate', r.replacement_date, 'status', r.status, 'reason', r.reason, 'manual', false)), 'system' from replacement_holiday r where r.tenant_id = ${b.tenantId}::uuid`;
  await tx`insert into replacement_holiday_queue (tenant_id, employment_id) select tenant_id, id from employment where tenant_id = ${b.tenantId}::uuid on conflict do nothing`;
  await tx`update replacement_holiday_queue set reconciled_at = now() where tenant_id = ${b.tenantId}::uuid`;
 });
 await owner.client.unsafe('analyze');
},600_000);
afterAll(closeAll);

async function databaseCost(label:string,statements:readonly Captured[]){
 const measure=async()=>{const plans=await explainStatements(statements);expect(plans.filter(e=>e.error&&e.error!=='not a read'),label).toEqual([]);return plans;};
 const took=(e:ExplainedStatement)=>(e.executionMs??0)+(e.planningMs??0);
 let best=await measure();
 for(let i=0;i<2;i+=1){const again=await measure();best=best.map((e,at)=>took(again[at])<took(e)?again[at]:e);}
 for(const e of best)if((e.executionMs??0)>20)console.log('REPLACEMENT_EXPLAIN_274894D1 '+JSON.stringify({label,sql:e.sql.replace(/\s+/g,' ').slice(0,140),executionMs:e.executionMs,planningMs:e.planningMs,buffers:e.buffers,hotspots:e.hotspots.slice(0,4)}));
 return{ms:Math.round(best.reduce((sum,e)=>sum+took(e),0)),pages:best.reduce((sum,e)=>sum+(e.buffers??0),0)};
}
const PERSONAS=['group','multi','single'] as const;

it('the page costs the same few statements for one company and for all of them, for 25 rows and for 100, and stays inside its time',async()=>{
 const counts:Record<string,number[]>={list:[],search:[],history:[]};
 for(const persona of PERSONAS){
  const who=fixture.personas[persona] as SessionContext;state.session=who;
  const own=await replacementCasesPage(who,{companyIds:null},{size:25,limit:25,last:false,exactCount:true});
  expect(own.rows).toHaveLength(25);if(persona!=='single')expect(own.total.count).toBeGreaterThan(9_000);
  for(const [step,query] of [['list',{}],['search',{q:own.rows[3].code!,result:'assigned',year:YEAR,size:'100'}],['history',{history:own.rows[0].id}]] as const){
   const render=()=>serverTreeSnapshot(createElement(ReplacementHolidayPage,{searchParams:Promise.resolve({...query} as Record<string,string>)}));
   await render();
   const observed=await observeStatements(render),{ms,pages}=await databaseCost(`${persona} ${step}`,observed.statements);
   console.log('REPLACEMENT_BUDGET_274894D1 '+JSON.stringify({persona,step,cases:own.total.count,transactions:observed.transactions,statements:observed.statements.length,wallMs:Math.round(observed.ms),databaseMs:ms,databasePages:pages}));
   expect(JSON.stringify(observed.result),`${persona} ${step}`).toContain(own.rows[step==='search'?3:0].id);
   expect(observed.transactions,`${persona} ${step} transactions`).toBeGreaterThan(0);expect(observed.transactions,`${persona} ${step} transactions`).toBeLessThanOrEqual(PAGE[step].transactions);
   expect(observed.statements.length,`${persona} ${step} statements`).toBeLessThanOrEqual(PAGE[step].statements);
   expect(pages,`${persona} ${step} pages read`).toBeLessThan(DB_PAGES);expect(ms,`${persona} ${step} database time`).toBeLessThan(DB_MS);
   counts[step].push(observed.statements.length);
  }
 }
 // Whoever asks: the administrator of 71 companies pays no more statements than the one of a single company.
 for(const [step,[group,multi,single]] of Object.entries(counts)){expect(multi,step).toBe(single);expect(group,step).toBeLessThanOrEqual(single);}
},600_000);

it('each action costs a fixed number of statements, whatever the size of the organisation',async()=>{
 const form=(values:Record<string,string>)=>{const data=new FormData();for(const [key,value] of Object.entries(values))data.set(key,value);return data;};
 const measure=async(step:keyof typeof ACTION,persona:string,post:()=>Promise<{ok:boolean}>)=>{
  const observed=await observeStatements(post);
  console.log('REPLACEMENT_BUDGET_274894D1 '+JSON.stringify({persona,step,reply:observed.result,transactions:observed.transactions,statements:observed.statements.length,wallMs:Math.round(observed.ms)}));
  expect(observed.result,`${persona} ${step}`).toMatchObject({ok:true});
  expect(observed.statements.length,`${persona} ${step} statements`).toBeGreaterThan(0);
  expect(observed.transactions,`${persona} ${step} transactions`).toBeLessThanOrEqual(ACTION[step].transactions);expect(observed.statements.length,`${persona} ${step} statements`).toBeLessThanOrEqual(ACTION[step].statements);
  return observed.statements.length;
 };
 const rule=(over:Record<string,string>)=>()=>saveReplacementPolicyAction(form({companyId:'',action:'off',effectiveFrom:on('2027-01-01'),restMode:'',jobId:'',...over}));
 for(const persona of PERSONAS){
  const who=fixture.personas[persona] as SessionContext;state.session=who;
  const companyId=persona==='group'?'':fixture.singleCompanyId;
  await measure('stay',persona,rule({intent:'stay',companyId,effectiveFrom:on('2026-02-01')}));
  const [row]=(await replacementCasesPage(who,{companyIds:[fixture.singleCompanyId]},{size:25,limit:25,last:false,exactCount:false})).rows;
  const decide=(intent:string,date:string)=>()=>adjustReplacementAction(form({intent,allocationId:row.id,date,reason:`Fictional decision of ${persona}.`}));
  await measure('adjust',persona,decide('adjust',on('2026-09-03')));await measure('waive',persona,decide('waive',''));await measure('release',persona,decide('release',''));
 }
 state.session=fixture.personas.group;
 await measure('effect','group',rule({intent:'effect',action:'on',restMode:'scheduled_rest'}));
 await measure('save','group',rule({intent:'save'}));
},600_000);
