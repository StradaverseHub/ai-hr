/** ADR 0181 read budgets for board 939767d3 (docs/SCALE-AND-RELEASE-RULES.md rules 2 and 3): HR > Replacement Credit
 * (app/admin/leave-config/leave-credit/page.tsx) and the two actions its browser calls, readReplacementCreditHistoryAction and
 * searchReplacementCreditEmployeesAction.
 *
 * Each is measured with 3 employees and with the fictional group of 71 companies and 5,000 employments, every one of them with
 * credits and a history: about 15,000 credits and 25,000 movements. It proves:
 *  - budget: no measurement exceeds BUDGETS (transactions, statements). Budgets only go down (ADR 0181);
 *  - THE SAME NUMBER OF STATEMENTS AT BOTH SIZES, for the group's administrator, for one granted all 71 companies one by one, and
 *    for the administrator of one company; filtered or not; on the first page and on the last;
 *  - the page never reads the ledger as a whole, nor every employee;
 *  - the answers are right: the counts are the administrator's own.
 * Every measurement is printed as one `RC939_BUDGET {json}` line and the plans of the slowest statements as `RC939_PLAN {json}`.
 * All names are invented. */
import {createElement,type ReactNode} from 'react';
import {renderToReadableStream} from 'react-dom/server';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown}));
vi.mock('next/headers',()=>({
 headers:async()=>new Headers({'x-pathname':'/admin/leave-config/leave-credit'}),
 cookies:async()=>({get:()=>undefined,getAll:()=>[],has:()=>false}),
}));
vi.mock('next/navigation',async importOriginal=>({...await importOriginal<typeof import('next/navigation')>(),
 redirect:vi.fn((url:string)=>{throw Object.assign(new Error(`NEXT_REDIRECT ${url}`),{digest:`NEXT_REDIRECT;replace;${url}`});}),
 useRouter:()=>({push:vi.fn(),replace:vi.fn(),refresh:vi.fn(),back:vi.fn(),prefetch:vi.fn()}),usePathname:()=>'/admin/leave-config/leave-credit',useSearchParams:()=>new URLSearchParams()}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));
vi.mock('next-intl/server',async()=>{
 const {createTranslator}=await import('next-intl'),messages=(await import('../messages/en.json')).default;
 return {getLocale:async()=>'en',getTranslations:async(namespace:string)=>createTranslator({locale:'en',messages,namespace:namespace as never})};
});

import {NextIntlClientProvider} from 'next-intl';
import en from '../messages/en.json';
import type {SessionContext} from '../db/client';
import LeaveCreditPage from '../app/admin/leave-config/leave-credit/page';
import {readReplacementCreditHistoryAction,searchReplacementCreditEmployeesAction} from '../app/admin/leave-config/leave-credit/actions';
import {closeAll,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {historyPerson,replacementTypes} from './helpers/replacement-credit-history-fixture';
import {explainStatements,observeStatements,type Captured} from './helpers/statement-observer';

/** Largest (transactions, statements) allowed: the page with everything on it, one page of the history, one search. */
const BUDGETS={page:{transactions:12,statements:40},history:{transactions:2,statements:7},search:{transactions:2,statements:7}} as const;
type Key=keyof typeof BUDGETS;
type Persona='small'|'group'|'multi'|'single';
let b:Base,fixture:ScaleFixture;
const sessions={} as Record<Persona,SessionContext>;
const measured:{key:Key;label:string;persona:Persona;statements:number;transactions:number}[]=[];

/** Three credits for every employee who has none: one used in part, one expired, one reversed; each line with the event that wrote it. */
async function giveCredits(typeId:string){
 await owner.db.execute(sql`
  with plan as materialized (
    select e.id as employment_id,n,gen_random_uuid() as lot,gen_random_uuid() as entry,gen_random_uuid() as second,
        date '2026-01-05'+((abs(hashtext(e.id::text))%300)+n) as worked,timestamptz '2026-11-01 01:00:00Z'+(abs(hashtext(e.id::text||n))%2000000)*interval '1 second' as at
      from employment e cross join generate_series(0,2) n
     where e.tenant_id=${b.tenantId}::uuid and not exists (select 1 from toil_accrual a where a.employment_id=e.id)
  ),line as (
    insert into leave_ledger (id,tenant_id,employment_id,leave_type_id,entry_type,days,effective_on,created_at)
    select entry,${b.tenantId}::uuid,employment_id,${typeId}::uuid,'accrual'::leave_entry_type,1::numeric,worked,at from plan
    union all select second,${b.tenantId}::uuid,employment_id,${typeId}::uuid,'debit'::leave_entry_type,case n when 0 then -.5 else -1 end,worked+30,at+interval '1 day' from plan where n<>1 or employment_id::text<'8'
  ),said as (
    insert into domain_event (tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,subject_employment_id,payload,occurred_at)
    select ${b.tenantId}::uuid,'toil-accrual',lot,'toil.accrued','user',${b.adminUserId}::uuid,employment_id,'{}'::jsonb,at from plan
  )
  insert into toil_accrual (id,tenant_id,employment_id,worked_date,expires_on,ot_minutes,accrual_basis,days_credited,days_taken,status,source,worked_day_kind,note,ledger_entry_id,settled_ledger_entry_id,reversal_ledger_entry_id,created_at)
  select lot,${b.tenantId}::uuid,employment_id,worked,worked+case n when 1 then 20 else 900 end,0,'hours_worked',1,case n when 0 then .5 else 0 end,
      (case n when 0 then 'active' when 1 then case when employment_id::text<'8' then 'lapsed' else 'active' end else 'reversed' end)::toil_accrual_status,'hr_manual_grant','rest_day','Fictional duty',entry,
      case when n=1 and employment_id::text<'8' then second end,case n when 2 then second end,at
    from plan`);
 await owner.client.unsafe('analyze public.leave_ledger, public.toil_accrual, public.domain_event, public.employment, public.person, public.company');
}

const show=async(params:Record<string,string>={})=>{
 const node=(await LeaveCreditPage({searchParams:Promise.resolve(params)})) as ReactNode;
 const stream=await renderToReadableStream(createElement(NextIntlClientProvider,{locale:'en',timeZone:'Asia/Kuala_Lumpur',messages:en as never,children:node}),{onError:error=>{throw error;}});
 await stream.allReady;
 return new Response(stream).text();
};
async function measure<T>(key:Key,label:string,persona:Persona,work:()=>Promise<T>):Promise<{result:T;statements:Captured[]}>{
 state.session={...sessions[persona]};
 const observed=await observeStatements(work),row={key,label,persona,transactions:observed.transactions,statements:observed.statements.length};
 console.log('RC939_BUDGET '+JSON.stringify({...row,ms:Math.round(observed.ms)}));
 expect(row.transactions,`${label} ${persona}: the counter works`).toBeGreaterThan(0);
 expect(row.transactions,`${label} ${persona} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
 expect(row.statements,`${label} ${persona} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
 measured.push(row);
 return {result:observed.result,statements:observed.statements};
}
const EVERYTHING={employee:'',movement:'',from:'',to:'',page:1} as const;
const history=async(asked:Partial<Parameters<typeof readReplacementCreditHistoryAction>[0]>={})=>{
 const answer=await readReplacementCreditHistoryAction({...EVERYTHING,...asked});
 if(!answer.ok)throw new Error(`expected lines, got: ${answer.error}`);
 return answer.value;
};
const search=async(text:string)=>{
 const answer=await searchReplacementCreditEmployeesAction(text);
 if(!answer.ok)throw new Error(`expected employees, got: ${answer.error}`);
 return answer.value;
};

/** Everything a browser asks for, in the same order for every administrator. */
async function everything(persona:Persona){
 // The first page a server answers also reads what it then keeps in memory; that is no cost of this page's.
 state.session={...sessions[persona]};
 await show();
 const whole=await measure('page','page',persona,()=>show());
 const last=await measure('page','page, last',persona,()=>show({page:'999999'}));
 const filtered=await measure('page','page, status and dates',persona,()=>show({status:'expired',from:'2026-01-01',to:'2026-12-01'}));
 for(const {result} of [whole,last,filtered])expect(result.match(/data-testid="earned-leave-credits"/g),'the list is there').toHaveLength(1);
 const first=await measure('history','history',persona,()=>history());
 await measure('history','history, last page',persona,()=>history({page:999_999}));
 await measure('history','history, one movement',persona,()=>history({movement:'reversed',from:'2026-02-01',to:'2026-12-31'}));
 const who=await measure('search','search',persona,()=>search('FX-'));
 const one=who.result.rows[0];
 await measure('page','page, one employee',persona,()=>show({employee:one.id}));
 await measure('history','history, one employee',persona,()=>history({employee:one.id}));
 return {whole,filtered,first,who};
}

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();await setModule(b.tenantId,'toil','active');
},600_000);
afterAll(closeAll);

describe('HR > Replacement Credit at 3 and at 5,000 employees',()=>{
 it('the same statements at both sizes, for every administrator, and never one for each employee or company',async()=>{
  const {replacement}=await replacementTypes(b);
  for(const n of [1,2,3])await historyPerson(b,b.companyId,`Fictional Small ${n}`,`FX-S${n}`);
  await giveCredits(replacement);
  sessions.small=await entitledCtx(b);
  const small=await everything('small');
  expect(small.first.result.matched,'non-vacuous').toBeGreaterThan(6);

  fixture=await buildScaleFixture(b,{employments:5000,events:200});
  await giveCredits(replacement);
  Object.assign(sessions,fixture.personas);
  const [{lines,credits}]=Array.from(await owner.db.execute<{lines:number;credits:number}>(sql`select (select count(*)::int from leave_ledger) as lines,(select count(*)::int from toil_accrual) as credits`));
  expect(lines).toBeGreaterThan(20_000);expect(credits).toBeGreaterThan(15_000);
  for(const persona of ['group','multi','single'] as const){
   const large=await everything(persona);
   const [expected]=Array.from(await owner.db.execute<{lines:number;credits:number;expired:number}>(sql`select count(*)::int as lines,
      (select count(*)::int from toil_accrual a join employment e on e.id=a.employment_id where ${persona==='single'?sql`e.company_id=${fixture.singleCompanyId}::uuid`:sql`true`}) as credits,
      (select count(*)::int from toil_accrual a join employment e on e.id=a.employment_id where a.worked_date between '2026-01-01' and '2026-12-01'
        and (a.status='lapsed' or (a.status='active' and a.expires_on<(now() at time zone 'Asia/Kuala_Lumpur')::date)) and ${persona==='single'?sql`e.company_id=${fixture.singleCompanyId}::uuid`:sql`true`}) as expired
     from leave_ledger l join employment e on e.id=l.employment_id where ${persona==='single'?sql`e.company_id=${fixture.singleCompanyId}::uuid`:sql`true`}`));
   expect(large.first.result.matched,`${persona}: the movements of their own companies`).toBe(expected.lines);
   expect(large.first.result.rows).toHaveLength(50);
   expect(large.whole.result,`${persona}: the credits of their own companies`).toContain(`1 to 50 of ${expected.credits.toLocaleString('en')}`);
   expect(large.filtered.result).toContain(`1 to 50 of ${expected.expired.toLocaleString('en')}`);
   expect(large.who.result.rows).toHaveLength(20);expect(large.who.result.more).toBe(true);
   // What the page asked the ledger for is about the credits of one page, by their own id.
   for(const {sql:text} of large.whole.statements.filter(s=>/\bleave_ledger\b/i.test(s.sql)))expect(text,'the page does not read the ledger as a whole').not.toMatch(/from\s+"?leave_ledger|join\s+leave_ledger\s+l\s/i);
   for(const [what,statements] of [['page',large.whole.statements],['page, status and dates',large.filtered.statements],['history',large.first.statements],['search',large.who.statements]] as const){
    const plans=(await explainStatements(statements,60)).filter(p=>p.executionMs!==null||p.error).sort((x,y)=>(y.executionMs??0)-(x.executionMs??0)).slice(0,what.startsWith('page')?3:1);
    for(const {hotspots,sql:text,...plan} of plans)console.log('RC939_PLAN '+JSON.stringify({persona,what,...plan,sql:text.slice(0,60),
      nodes:hotspots.filter(h=>h.relation||h.totalMs>5).slice(0,30).map(h=>`${h.node}${h.relation?` ${h.relation}`:''}: ${h.totalMs} ms, ${h.rows} x ${h.loops}${h.removed?`, ${h.removed} left out`:''}`)}));
   }
  }
  const counts=new Map<string,Set<string>>();
  for(const row of measured){const key=`${row.key}: ${row.label}`;counts.set(key,(counts.get(key)??new Set()).add(`${row.transactions}/${row.statements}`));}
  for(const [what,seen] of counts)expect([...seen],`${what}: one number of statements at both sizes, for every administrator`).toHaveLength(1);
 },900_000);
});
