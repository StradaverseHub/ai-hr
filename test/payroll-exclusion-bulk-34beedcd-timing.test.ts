/** ADR 0181 read budgets for board 34beedcd, Payroll Exclusion's "+ Add Employee" window (add many at once), on the
 * fictional 71-company group fixture (buildScaleFixture, test/helpers/ai-centre-scale-fixture.ts) plus 1,000 more
 * fictional employees of one company, so a Review and an Exclude can be measured at the window's maximum of 2,000.
 * The six server actions of app/payroll/exclusion/actions.ts are called as the browser calls them (session, company
 * switcher cookie and translations mocked at the Next.js edge only):
 *   payrollExclusionCandidatesAction, payrollExclusionCandidateIdsAction, payrollExclusionMatchingAction,
 *   payrollExclusionFilterOptionsAction, reviewPayrollExclusionBulkAction, confirmPayrollExclusionBulkAction.
 * It proves:
 *  - budget: no measurement exceeds BUDGETS. Budgets only go down; raising one needs an ADR note;
 *  - no per-company loop: "All companies" costs no more than one company, 71 grants no more than one;
 *  - no per-employee loop: Review and Exclude of 2,000 employees cost the same statements as of 5, and the time each
 *    takes at 2,000 is printed (the owner chose saving in the request over a background job on this evidence);
 *  - the reads are real: the first candidate page equals an independent owner query, in order; Exclude writes exactly
 *    the reviewed ready employees.
 * Every measurement is printed as one `EXCLUSION_BULK_BUDGET {json}` line. All names are invented. */
import {randomUUID} from 'node:crypto';
import {and,eq,inArray,isNull,sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown,cookies:{} as Record<string,string>}));
vi.mock('next/headers',()=>({
 headers:async()=>new Headers({'x-pathname':'/payroll/exclusion'}),
 cookies:async()=>({get:(name:string)=>name in state.cookies?{name,value:state.cookies[name]}:undefined,
  getAll:()=>Object.entries(state.cookies).map(([name,value])=>({name,value})),has:(name:string)=>name in state.cookies}),
}));
vi.mock('next-intl/server',()=>{
 const translator=(namespace?:string)=>{
  const t=(key:string,values?:Record<string,unknown>)=>`${namespace?namespace+'.':''}${key}${values?JSON.stringify(values):''}`;
  return Object.assign(t,{rich:t,markup:t,raw:(key:string)=>key,has:()=>true});
 };
 return {getLocale:async()=>'en',getTranslations:async(arg?:string|{namespace?:string})=>translator(typeof arg==='string'?arg:arg?.namespace)};
});
vi.mock('next/cache',async importOriginal=>({...await importOriginal<typeof import('next/cache')>(),revalidatePath:vi.fn(),revalidateTag:vi.fn()}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));

import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {
 confirmPayrollExclusionBulkAction,
 payrollExclusionCandidateIdsAction,
 payrollExclusionCandidatesAction,
 payrollExclusionFilterOptionsAction,
 payrollExclusionMatchingAction,
 reviewPayrollExclusionBulkAction,
} from '../app/payroll/exclusion/actions';
import {todayInKualaLumpur} from '../lib/hr-date';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {observeStatements} from './helpers/statement-observer';

type Key='payrollExclusionCandidatesAction'|'payrollExclusionCandidateIdsAction'|'payrollExclusionMatchingAction'
 |'payrollExclusionFilterOptionsAction'|'reviewPayrollExclusionBulkAction'|'confirmPayrollExclusionBulkAction';
/** Recorded budgets: the largest (transactions, statements) measured over every persona, scope and size below. Budgets
 * only go down; raising one needs an ADR note. Recorded from alpha-focused-checks run 49964945326 on this branch: every
 * action 2 transactions; candidates 10 statements (11 only on the cold first call, hence the warm-up), every match 9,
 * still-matches 9, filter choices 13, Review 11 and Exclude 18 at both 5 and 2,000 employees. */
const BUDGETS:Record<Key,{transactions:number;statements:number}>={
 payrollExclusionCandidatesAction:{transactions:2,statements:10},
 payrollExclusionCandidateIdsAction:{transactions:2,statements:9},
 payrollExclusionMatchingAction:{transactions:2,statements:9},
 payrollExclusionFilterOptionsAction:{transactions:2,statements:13},
 reviewPayrollExclusionBulkAction:{transactions:2,statements:11},
 confirmPayrollExclusionBulkAction:{transactions:2,statements:18},
};
/** Wall-clock ceilings at 2,000 employees on the CI runner: generous, they catch a per-row cost, not jitter. */
const MS_AT_MAX={review:15_000,confirm:30_000};
type Persona='group'|'multi'|'single';
type Scope='all'|'one';
let b:Base,fixture:ScaleFixture,companyId:string;
const fresh:string[]=[];
const measured:Record<string,{transactions:number;statements:number;ms:number}>={};
const today=todayInKualaLumpur();
const from=`${today.slice(0,7)}-01`;

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 await setModule(b.tenantId,'payroll','active');
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 companyId=fixture.singleCompanyId;
 // 1,000 more fictional employees of the single administrator's company, hired well before any date used here.
 const people=await owner.db.insert(schema.person).values(Array.from({length:1000},(_,i)=>({tenantId:b.tenantId,fullName:`Fictional Bulk Exclusion ${String(i).padStart(4,'0')}`,
  primaryEmail:`bulk-exclusion-${i}-${randomUUID().slice(0,8)}@fixture.test`}))).returning({id:schema.person.id});
 for(let i=0;i<people.length;i+=500)fresh.push(...(await owner.db.insert(schema.employment).values(people.slice(i,i+500).map((p,j)=>({tenantId:b.tenantId,personId:p.id,companyId,
  employeeCode:`FX-BLK-${String(i+j).padStart(4,'0')}`,hiredOn:'2022-01-01'}))).returning({id:schema.employment.id})).map(r=>r.id));
 await owner.db.execute(sql`analyze public.payroll_exclusion, public.employment, public.person, public.company, public.assignment, public.domain_event`);
},300_000);
afterAll(async()=>{console.log('EXCLUSION_BULK_BUDGET_SUMMARY '+JSON.stringify(measured));await closeAll();});

const personaCtx=(persona:Persona):SessionContext=>({...fixture.personas[persona]});
async function measure<T>(key:Key,label:string,persona:Persona,scope:Scope,work:()=>Promise<T>){
 state.session=personaCtx(persona);
 state.cookies=scope==='one'?{company_scope:companyId}:{};
 const observed=await observeStatements(work);
 const row={key,label,persona,scope,transactions:observed.transactions,statements:observed.statements.length,ms:Math.round(observed.ms)};
 console.log('EXCLUSION_BULK_BUDGET '+JSON.stringify(row));
 measured[`${key}|${label}|${persona}|${scope}`]={transactions:row.transactions,statements:row.statements,ms:row.ms};
 expect(row.transactions,`${key} ${label} ${persona} ${scope} transactions`).toBeGreaterThan(0);
 expect(row.transactions,`${key} ${label} ${persona} ${scope} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
 expect(row.statements,`${key} ${label} ${persona} ${scope} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
 return {...observed,row};
}
const noWider=(wide:{row:{statements:number;transactions:number}},narrow:{row:{statements:number;transactions:number}})=>{
 expect(wide.row.statements,'statements').toBeLessThanOrEqual(narrow.row.statements);
 expect(wide.row.transactions,'transactions').toBeLessThanOrEqual(narrow.row.transactions);
};
const scopes:{persona:Persona;scope:Scope}[]=[{persona:'group',scope:'all'},{persona:'group',scope:'one'},{persona:'multi',scope:'all'},{persona:'single',scope:'all'}];
const ok=<T,>(r:{ok:boolean;value?:T}):T=>{expect(r).toMatchObject({ok:true});return r.value as T;};

describe('34beedcd: the Add Employee window reads at group scale',()=>{
 it('lists candidates, filter choices, every match and "still matches" in a bounded number of reads for every scope',async()=>{
  // The first page, independently: employees of the company with it today, not voided, by Name then id.
  const expected=Array.from(await owner.db.execute<{id:string}>(sql`select e.id from employment e join person p on p.id=e.person_id
   where e.tenant_id=${b.tenantId}::uuid and e.company_id=${companyId}::uuid and e.voided_at is null and e.hired_on<=${today}::date
    and (e.terminated_on is null or e.terminated_on>=${today}::date) order by p.full_name, e.id limit 25`)).map(r=>r.id);
  expect(expected).toHaveLength(25);
  // Warm the process once (first-call caches), as the 8210 page test does, so every persona is measured alike.
  state.session=personaCtx('group');state.cookies={};await payrollExclusionCandidatesAction({companyIds:[companyId]});
  const sets:Record<string,Record<string,Awaited<ReturnType<typeof measure>>>>={list:{},options:{},ids:{},match:{}};
  for(const {persona,scope} of scopes){
   const k=`${persona}|${scope}`;
   // Every company of the group is asked for; the server narrows to what this persona may add for.
   const asked={companyIds:[...fixture.companyIds]};
   sets.list[k]=await measure('payrollExclusionCandidatesAction','list',persona,scope,()=>payrollExclusionCandidatesAction(asked));
   sets.options[k]=await measure('payrollExclusionFilterOptionsAction','options',persona,scope,()=>payrollExclusionFilterOptionsAction(asked));
   sets.ids[k]=await measure('payrollExclusionCandidateIdsAction','ids',persona,scope,()=>payrollExclusionCandidateIdsAction({companyIds:[companyId]}));
   sets.match[k]=await measure('payrollExclusionMatchingAction','match',persona,scope,()=>payrollExclusionMatchingAction({companyIds:[companyId],employmentIds:fresh.slice(0,2000)}));
   if(persona==='single'||scope==='one'){
    expect(ok(sets.list[k].result as unknown as {ok:boolean;value:{rows:{employmentId:string}[]}}).rows.map(r=>r.employmentId),k).toEqual(expected);
   }
   expect(ok(sets.ids[k].result as unknown as {ok:boolean;value:unknown[]}).length,k).toBeGreaterThanOrEqual(1000);
   expect(ok(sets.match[k].result as unknown as {ok:boolean;value:string[]}),k).toHaveLength(1000);
  }
  // A search and filters stay inside the same budget.
  await measure('payrollExclusionCandidatesAction','search+filters','group','all',()=>payrollExclusionCandidatesAction({companyIds:[...fixture.companyIds],
   q:'FX-BLK-01',criteria:{employmentTypes:['full_time','contract'],orgBranch:['Fictional Nowhere']}}));
  await measure('payrollExclusionCandidatesAction','next','group','all',()=>payrollExclusionCandidatesAction({companyIds:[companyId],after:expected[24]}));
  for(const set of Object.values(sets)){
   noWider(set['group|all'],set['group|one']);
   noWider(set['multi|all'],set['single|all']);
  }
 },300_000);
});

describe('34beedcd: Review and Exclude at the window\'s maximum',()=>{
 const live=(ids:readonly string[])=>owner.db.select({employmentId:schema.payrollExclusion.employmentId}).from(schema.payrollExclusion)
  .where(and(inArray(schema.payrollExclusion.employmentId,[...ids]),isNull(schema.payrollExclusion.removedAt)));
 const input=(ids:readonly string[])=>({employmentIds:[...ids],from,to:'',reason:'Fictional group secondment'});

 it('reviews and saves 5 or 2,000 employees in the same number of statements, for every scope',async()=>{
  const small:Record<string,Awaited<ReturnType<typeof measure>>>={};
  let next=0;
  for(const {persona,scope} of scopes){
   const k=`${persona}|${scope}`;
   const ids=fresh.slice(next,next+=5);
   small[`review|${k}`]=await measure('reviewPayrollExclusionBulkAction','5',persona,scope,()=>reviewPayrollExclusionBulkAction(input(ids)));
   const review=ok(small[`review|${k}`].result as unknown as {ok:boolean;value:{readyIds:string[]}});
   expect(review.readyIds,k).toEqual([...ids].sort());
   small[`confirm|${k}`]=await measure('confirmPayrollExclusionBulkAction','5',persona,scope,()=>confirmPayrollExclusionBulkAction({...input(ids),readyIds:review.readyIds}));
   expect(small[`confirm|${k}`].result,k).toMatchObject({ok:true});
   expect(await live(ids),k).toHaveLength(5);
  }
  for(const step of ['review','confirm']){
   noWider(small[`${step}|group|all`],small[`${step}|group|one`]);
   noWider(small[`${step}|multi|all`],small[`${step}|single|all`]);
  }

  // 2,000: every fresh employee (the 20 just excluded are named as overlapping) and the group's own 1,000 (some already
  // gone: named too), asked by the group administrator at "All companies".
  const max=[...new Set([...fresh,...fixture.employmentIds])];
  expect(max).toHaveLength(2000);
  const rest=fresh.slice(next);
  const review=await measure('reviewPayrollExclusionBulkAction','2000','group','all',()=>reviewPayrollExclusionBulkAction(input(max)));
  const view=ok(review.result as unknown as {ok:boolean;value:{readyIds:string[];refused:{employmentId:string}[]}});
  expect(view.readyIds.length+view.refused.length).toBe(2000);
  expect(view.readyIds.length).toBeGreaterThanOrEqual(rest.length);
  expect(review.row.statements,'Review of 2,000 costs what a Review of 5 costs').toBeLessThanOrEqual(small['review|group|all'].row.statements);
  expect(review.row.ms,'Review of 2,000 ms').toBeLessThanOrEqual(MS_AT_MAX.review);
  const confirm=await measure('confirmPayrollExclusionBulkAction','2000','group','all',()=>confirmPayrollExclusionBulkAction({...input(max),readyIds:view.readyIds}));
  expect(confirm.result).toMatchObject({ok:true});
  expect(confirm.row.statements,'Exclude of 2,000 costs what an Exclude of 5 costs').toBeLessThanOrEqual(small['confirm|group|all'].row.statements);
  expect(confirm.row.ms,'Exclude of 2,000 ms').toBeLessThanOrEqual(MS_AT_MAX.confirm);
  const saved=(await live(view.readyIds)).map(r=>r.employmentId);
  expect(new Set(saved)).toEqual(new Set(view.readyIds));
  const events=await owner.db.select({id:schema.domainEvent.id}).from(schema.domainEvent)
   .where(and(eq(schema.domainEvent.tenantId,b.tenantId),eq(schema.domainEvent.eventType,'payroll-exclusion.created')));
  expect(events.length).toBe(20+view.readyIds.length);
  console.log('EXCLUSION_BULK_AT_MAX '+JSON.stringify({ready:view.readyIds.length,refused:view.refused.length,reviewMs:review.row.ms,confirmMs:confirm.row.ms}));

  // Outside the single administrator's company: the Review refuses by name, Exclude writes nothing.
  const [outside]=Array.from(await owner.db.execute<{id:string}>(sql`select e.id from employment e left join payroll_exclusion x
   on x.employment_id=e.id and x.removed_at is null where e.tenant_id=${b.tenantId}::uuid and e.company_id<>${companyId}::uuid
    and x.id is null order by e.id limit 1`));
  expect(outside,'an employee of another company with no exclusion').toBeTruthy();
  state.session=personaCtx('single');state.cookies={};
  const refused=ok(await reviewPayrollExclusionBulkAction(input([outside.id])) as {ok:boolean;value?:{readyIds:string[];refused:{message:string}[]}});
  expect(refused.readyIds).toEqual([]);
  expect(refused.refused[0].message).toContain('payroll.exclusion.error.outOfScope');
  expect(await confirmPayrollExclusionBulkAction({...input([outside.id]),readyIds:[outside.id]})).toMatchObject({ok:false});
  expect(await live([outside.id])).toEqual([]);
 },600_000);
});
