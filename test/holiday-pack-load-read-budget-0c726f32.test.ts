/** Board 0c726f32 — System Configuration > Holiday › Load Malaysia public holidays: its server actions at group
 * scale (ADR 0181 read budgets; FUTURE-BUILD-CONTRACT "Database read cost"; docs/SCALE-AND-RELEASE-RULES.md).
 *
 * previewHolidayPackAction, startHolidayPackLoadAction and stopHolidayPackLoadAction (app/admin/holidays/pack-load-actions.ts) are measured on the
 * fictional 71-company group fixture (test/helpers/ai-centre-scale-fixture.ts) with 3,000 employments, for the group
 * administrator, an administrator granted all 71 companies one by one, and a one-company administrator:
 *  - transactions and statements stay within BUDGETS and do not grow with the persona's company count (the authority
 *    check is one company read plus one country read; the classification is one holiday read for the year's dates);
 *  - the preview is right: every published row is "to add" on an empty calendar, and a row already present under the
 *    same name is "already there" (independent expected counts from the published arrays);
 *  - start queues exactly one holiday_pack_load job and writes no holiday in the request;
 *  - stop records the request on that one job and reads it back.
 * Database time is printed as `HOLIDAY_PACK_BUDGET {json}` lines.
 *
 * BUDGETS are set for the first CI measurement and are to be lowered to the measured values (with room for variance)
 * once a focused run has printed them. Budgets only go down; raising one needs an ADR note. All names are invented. */
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown}));
vi.mock('next/headers',()=>({headers:async()=>new Headers({'x-pathname':'/admin/holidays'}),
 cookies:async()=>({get:()=>undefined,getAll:()=>[],has:()=>false})}));
vi.mock('next/cache',async importOriginal=>({...await importOriginal<typeof import('next/cache')>(),revalidatePath:vi.fn(),revalidateTag:vi.fn()}));
vi.mock('next/navigation',async importOriginal=>({...await importOriginal<typeof import('next/navigation')>(),
 redirect:vi.fn((url:string)=>{throw Object.assign(new Error(`NEXT_REDIRECT ${url}`),{digest:`NEXT_REDIRECT;replace;${url}`});})}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));

import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {previewHolidayPackAction,startHolidayPackLoadAction,stopHolidayPackLoadAction} from '../app/admin/holidays/pack-load-actions';
import {MY_HOLIDAYS_2027,MY_STATE_HOLIDAYS_2027} from '../localization/my/holidays';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {explainStatements,observeStatements} from './helpers/statement-observer';

type Key='previewHolidayPackAction'|'startHolidayPackLoadAction'|'stopHolidayPackLoadAction';
/** Measured on CI (71-company fixture, every persona): preview 1 transaction / 5 statements and start 1 / 6 since the company
 * read shares the caller's transaction (20 Dec 2026; 2 / 6 and 2 / 7 before). Budgets only go down. */
const BUDGETS:Record<Key,{transactions:number;statements:number}>={
 previewHolidayPackAction:{transactions:1,statements:5},
 startHolidayPackLoadAction:{transactions:1,statements:6},
 stopHolidayPackLoadAction:{transactions:1,statements:3},
};
type Persona='group'|'multi'|'single';
const PUBLISHED=MY_HOLIDAYS_2027.length+MY_STATE_HOLIDAYS_2027.length;
let b:Base,fixture:ScaleFixture;
const measured:Record<string,unknown>={};

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:3000,events:200});
},600_000);
afterAll(async()=>{console.log('HOLIDAY_PACK_BUDGET_SUMMARY '+JSON.stringify(measured));await closeAll();});

async function measure<T>(key:Key,persona:Persona,work:()=>Promise<T>){
 state.session={...fixture.personas[persona]} as SessionContext;
 const observed=await observeStatements(work);
 let dbMs=0;
 for(const e of await explainStatements(observed.statements))if(e.executionMs!==null)dbMs+=e.executionMs+(e.planningMs??0);
 const row={key,persona,transactions:observed.transactions,statements:observed.statements.length,ms:Math.round(observed.ms),dbMs:Math.round(dbMs*100)/100};
 console.log('HOLIDAY_PACK_BUDGET '+JSON.stringify(row));
 measured[`${key}|${persona}`]=row;
 expect(row.transactions,`${key} ${persona} transactions`).toBeGreaterThan(0);
 expect(row.transactions,`${key} ${persona} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
 expect(row.statements,`${key} ${persona} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
 return {...observed,row};
}

describe('0c726f32: Load Malaysia public holidays at group scale',()=>{
 it('previews within budget for every persona, with the same statement count',async()=>{
  const runs=[] as Awaited<ReturnType<typeof measure>>[];
  // Warm the connection first: the driver's one-time array-type lookup (pg_type) must not be counted against
  // whichever persona happens to run first.
  state.session={...fixture.personas.single} as SessionContext;await previewHolidayPackAction(2027);
  for(const persona of ['group','multi','single'] as const){
   const run=await measure('previewHolidayPackAction',persona,()=>previewHolidayPackAction(2027));
   const r=run.result as Awaited<ReturnType<typeof previewHolidayPackAction>>;
   expect(r.ok).toBe(true);
   if(r.ok)expect([r.preview.add.length,r.preview.already.length,r.preview.clashes.length]).toEqual([PUBLISHED,0,0]);
   runs.push(run);
  }
  expect(runs[0].row.statements,'statements do not grow with scope').toBeLessThanOrEqual(runs[2].row.statements);
  expect(runs[1].row.statements,'statements do not grow with scope').toBeLessThanOrEqual(runs[2].row.statements);
  // Non-vacuous classification: one published row already present under its own name is "already there".
  const first=MY_HOLIDAYS_2027[0];
  await owner.db.insert(schema.holiday).values({tenantId:b.tenantId,country:'MY',state:null,holidayDate:first.date,name:first.name});
  state.session={...fixture.personas.single};
  const again=await previewHolidayPackAction(2027);
  expect(again.ok&&[again.preview.add.length,again.preview.already.length]).toEqual([PUBLISHED-1,1]);
 },600_000);

 it('queues one load within budget and writes no holiday in the request',async()=>{
  const before=await owner.client<{n:string}[]>`select count(*) as n from holiday where tenant_id=${b.tenantId}::uuid`;
  for(const persona of ['group','single'] as const){
   const run=await measure('startHolidayPackLoadAction',persona,()=>startHolidayPackLoadAction(2027,[]));
   const r=run.result as Awaited<ReturnType<typeof startHolidayPackLoadAction>>;
   expect(r.ok).toBe(true);
   if(!r.ok)continue;
   const jobs=await owner.client<{kind:string;state:string}[]>`select kind,state from bulk_job where id=${r.jobId}::uuid`;
   expect(jobs).toEqual([{kind:'holiday_pack_load',state:'queued'}]);
   const stopped=await measure('stopHolidayPackLoadAction',persona,()=>stopHolidayPackLoadAction(r.jobId));
   expect(stopped.result).toEqual({ok:true});
   const [asked]=await owner.client<{stop:boolean}[]>`select cancel_requested_at is not null as stop from bulk_job where id=${r.jobId}::uuid`;
   expect(asked.stop).toBe(true);
   // One load per tenant at a time: clear this one so the next persona's admission is measured too.
   await owner.client`delete from bulk_job where id=${r.jobId}::uuid`;
  }
  const after=await owner.client<{n:string}[]>`select count(*) as n from holiday where tenant_id=${b.tenantId}::uuid`;
  expect(after[0].n).toBe(before[0].n);
 },600_000);
});
