/** ADR 0181 read budgets for boards 864b2f2d and ae9af453 (docs/SCALE-AND-RELEASE-RULES.md rules 2 and 3): the two server
 * actions of app/admin/leave-config/employee-picker-actions.ts,
 *  - searchEmployeePicksAction (one page of the employee picker, its count, and "Select all matching");
 *  - readPastedEmployeesAction (who a pasted list names).
 *
 * On the fictional 71-company group fixture at 5,000 employments (test/helpers/ai-centre-scale-fixture.ts), each is called as
 * the browser calls it, for the group administrator, the administrator granted all 71 companies one by one, and an
 * administrator of one company. It proves:
 *  - budget: no measurement exceeds BUDGETS (transactions, statements). Budgets only go down (ADR 0181);
 *  - no per-company or per-row loop: 71 companies cost no more statements than one, and a paste of 1,000 no more than a paste
 *    of one;
 *  - the answers are right: the count is the administrator's own, and a scoped administrator sees no one else's employee.
 * Every measurement is printed as one `PICK864B_BUDGET {json}` line. All names are invented. */
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown}));
vi.mock('next/headers',()=>({
 headers:async()=>new Headers({'x-pathname':'/admin/leave-config/adjustments/new'}),
 cookies:async()=>({get:()=>undefined,getAll:()=>[],has:()=>false}),
}));
vi.mock('next/navigation',async importOriginal=>({...await importOriginal<typeof import('next/navigation')>(),
 redirect:vi.fn((url:string)=>{throw Object.assign(new Error(`NEXT_REDIRECT ${url}`),{digest:`NEXT_REDIRECT;replace;${url}`});})}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));

import type {SessionContext} from '../db/client';
import {readPastedEmployeesAction,searchEmployeePicksAction} from '../app/admin/leave-config/employee-picker-actions';
import {listEmployeePickOptions} from '../core/read';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {observeStatements} from './helpers/statement-observer';

/** Largest (transactions, statements) allowed for one call: the session settings, then two reads or one. */
const BUDGETS={
 searchEmployeePicksAction:{transactions:1,statements:6},
 readPastedEmployeesAction:{transactions:1,statements:5},
} as const;
type Persona='group'|'multi'|'single';
const PERSONAS:Persona[]=['group','multi','single'];
let b:Base,fixture:ScaleFixture;

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:5000,events:200});
 await owner.client.unsafe('analyze public.employment, public.person, public.company, public.assignment');
},600_000);
afterAll(closeAll);

async function measure<T>(key:keyof typeof BUDGETS,label:string,persona:Persona,work:()=>Promise<{ok:true;value:T}|{ok:false;error:string}>){
 state.session={...fixture.personas[persona]} satisfies SessionContext;
 const observed=await observeStatements(work);
 const row={key,label,persona,transactions:observed.transactions,statements:observed.statements.length,ms:Math.round(observed.ms)};
 console.log('PICK864B_BUDGET '+JSON.stringify(row));
 expect(row.transactions,`${label} ${persona} transactions`).toBeGreaterThan(0);
 expect(row.transactions,`${label} ${persona} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
 expect(row.statements,`${label} ${persona} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
 if(!observed.result.ok)throw new Error(`expected ok, got ${observed.result.error}`);
 return {value:observed.result.value,row};
}
/** Who the save resolves a pasted list against, by the read it uses (core/read.ts), not by the one under test. */
async function pickable(persona:Persona):Promise<Set<string>>{
 return new Set((await listEmployeePickOptions({...fixture.personas[persona]})).map(e=>e.id));
}

describe('employee picker at group scale (71 companies, 5,000 employments)',()=>{
 it('a page costs the same over 71 companies as over one, and counts the administrator\'s own employees',async()=>{
  const statements:Partial<Record<Persona,number>>={};
  for(const persona of PERSONAS){
   const may=await pickable(persona),expected=may.size;
   expect(expected,'non-vacuous').toBeGreaterThan(20);
   const first=await measure('searchEmployeePicksAction','first page',persona,()=>searchEmployeePicksAction({search:'',after:null}));
   statements[persona]=first.row.statements;
   expect(first.value.rows).toHaveLength(20);
   expect(first.value.total).toEqual(expected>1000?{count:1000,capped:true}:{count:expected,capped:false});
   const next=await measure('searchEmployeePicksAction','next page',persona,()=>searchEmployeePicksAction({search:'',after:first.value.next}));
   expect(next.value.rows[0].id).not.toBe(first.value.rows[0].id);
   const all=await measure('searchEmployeePicksAction','select all matching',persona,()=>searchEmployeePicksAction({search:'Tan',after:null,all:true}));
   expect(all.value.rows.length,'non-vacuous').toBeGreaterThan(0);
   for(const r of all.value.rows)expect(r.name).toMatch(/tan/i);
   for(const r of [...first.value.rows,...next.value.rows,...all.value.rows])expect(may.has(r.id),'someone the save would accept').toBe(true);
   if(persona!=='single')continue;
   // The administrator's own employment is in the group company, and row security shows a person their own record.
   const elsewhere=Array.from(await owner.db.execute<{person_id:string}>(sql`select person_id from employment
    where id in (select jsonb_array_elements_text(${JSON.stringify([...may])}::jsonb)::uuid) and company_id<>${fixture.singleCompanyId}::uuid`));
   expect(elsewhere.map(r=>r.person_id),'nobody of another company but themselves').toEqual([fixture.personas.single.personId]);
  }
  expect(statements.group).toBeLessThanOrEqual(statements.single!);
  expect(statements.multi).toBeLessThanOrEqual(statements.single!);
 },600_000);

 it('a paste of a thousand costs no more statements than a paste of one',async()=>{
  const coded=Array.from(await owner.db.execute<{id:string;code:string}>(sql`select e.id,e.employee_code as code from employment e join company c on c.id=e.company_id
   where e.tenant_id=${b.tenantId}::uuid and c.archived_at is null and e.employee_code is not null order by e.id limit 1000`));
  expect(coded,'non-vacuous').toHaveLength(1000);
  for(const persona of PERSONAS){
   const one=await measure('readPastedEmployeesAction','one',persona,()=>readPastedEmployeesAction({pasted:coded[0].code}));
   const many=await measure('readPastedEmployeesAction','a thousand',persona,()=>readPastedEmployeesAction({pasted:coded.map(c=>c.code).join('\n')}));
   expect(many.row.statements).toBeLessThanOrEqual(one.row.statements);
   if(persona!=='single'){expect(many.value.unmatched).toEqual([]);expect(new Set(many.value.ids)).toEqual(new Set(coded.map(c=>c.id)));}
  }
 },600_000);
});
