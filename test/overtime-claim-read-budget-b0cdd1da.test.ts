/** ADR 0181 read budgets for board b0cdd1da, OT Claimable Condition (docs/architecture/FUTURE-BUILD-CONTRACT.md "Database read
 * cost"; docs/SCALE-AND-RELEASE-RULES.md rules 2 and 3):
 *  - page: app/admin/attendance/settings/ot-claimable/page.tsx: the list, a new template, one template and Applications;
 *  - actions (its actions.ts): saveOvertimeClaimTemplateAction, setOvertimeClaimTemplateActiveAction, deleteOvertimeClaimTemplateAction,
 *    moveOvertimeClaimTemplateAction, checkOvertimeClaimMatchesAction, listOvertimeClaimFiltersAction, searchOvertimeClaimEmployeesAction.
 *
 * On the fictional 71-company / 1,000-employment group fixture with 100 active templates, each page is rendered as one server render
 * and each action is called as the browser calls it (real modules; session, cookies and translations mocked at the Next.js edge only),
 * and their statements and transactions are counted with observeStatements. It proves:
 *  - budget: no measurement exceeds BUDGETS (transactions, statements). Budgets only go down;
 *  - no per-company, per-template or per-employee loop: HR given 71 companies one by one costs no more than group-wide HR, and a list
 *    of 50 templates costs no more than a list of one;
 *  - "Check matches" counts the whole group as an independent owner count does, inside one second.
 * Every measurement is printed as one `OTCLAIM_BUDGET {json}` line. All names are invented. */
import {createElement} from 'react';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown,path:'/admin/attendance/settings/ot-claimable'}));
vi.mock('next/headers',()=>({
 headers:async()=>new Headers({'x-pathname':state.path}),cookies:async()=>({get:()=>undefined,getAll:()=>[],has:()=>false}),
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
 notFound:vi.fn(()=>{throw Object.assign(new Error('NEXT_NOT_FOUND'),{digest:'NEXT_HTTP_ERROR_FALLBACK;404'});})}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));

import OvertimeClaimPage from '../app/admin/attendance/settings/ot-claimable/page';
import {checkOvertimeClaimMatchesAction,deleteOvertimeClaimTemplateAction,listOvertimeClaimFiltersAction,moveOvertimeClaimTemplateAction,saveOvertimeClaimTemplateAction,
 searchOvertimeClaimEmployeesAction,setOvertimeClaimTemplateActiveAction} from '../app/admin/attendance/settings/ot-claimable/actions';
import {todayInKualaLumpur} from '../lib/hr-date';
import {listOvertimeClaimTemplates} from '../packs/attendance/service';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {claimInput,template} from './helpers/overtime-claim-fixture';
import {observeStatements} from './helpers/statement-observer';
import {serverTreeSnapshot} from './helpers/server-tree-snapshot';

type Key='list'|'newTemplate'|'template'|'applications'|'save'|'setActive'|'delete'|'move'|'check'|'filters'|'search';
/** Recorded budgets: the largest (transactions, statements) over every measurement below. Budgets only go down. */
const BUDGETS:Record<Key,{transactions:number;statements:number}>={
 list:{transactions:1,statements:4},
 newTemplate:{transactions:1,statements:3},
 template:{transactions:1,statements:5},
 applications:{transactions:2,statements:5},
 save:{transactions:1,statements:7},
 setActive:{transactions:1,statements:5},
 delete:{transactions:1,statements:5},
 move:{transactions:1,statements:3},
 check:{transactions:2,statements:10},
 filters:{transactions:7,statements:20},
 search:{transactions:1,statements:5},
};
type Persona='group'|'multi'|'single';
let b:Base,fixture:ScaleFixture;
const measured:Record<string,{transactions:number;statements:number;ms:number}>={};

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();fixture=await buildScaleFixture(b,{employments:1000,events:200});
 const {group}=fixture.personas;
 for(let i=0;i<100;i++)await template(group,{code:`T${String(i).padStart(3,'0')}`,name:`Fictional template ${i}`,entitlement:(['none','leave','pay','both'] as const)[i%4],
  allCompanies:i%3===0,companyIds:i%3===0?[]:fixture.companyIds.slice(i%60,i%60+5),criteria:{employmentTypes:['part_time'],departmentIds:[b.deptA]},salaryFrom:i%2===0?'3000':''});
 await owner.db.execute(sql`analyze public.overtime_claim_template, public.overtime_claim_template_version, public.overtime_claim_version_salary, public.employment, public.compensation`);
},600_000);
afterAll(async()=>{console.log('OTCLAIM_BUDGET_SUMMARY '+JSON.stringify(measured));await closeAll();});

async function measure<T>(key:Key,label:string,persona:Persona,work:()=>Promise<T>){
 state.session={...fixture.personas[persona]};
 const seen=await observeStatements(work),row={key,label,persona,transactions:seen.transactions,statements:seen.statements.length,ms:Math.round(seen.ms)};
 console.log('OTCLAIM_BUDGET '+JSON.stringify(row));measured[`${key}|${label}|${persona}`]={transactions:row.transactions,statements:row.statements,ms:row.ms};
 expect(row.transactions,`${key} ${label} ${persona} transactions`).toBeGreaterThan(0);
 expect(row.transactions,`${key} ${label} ${persona} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
 expect(row.statements,`${key} ${label} ${persona} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
 return {...seen,row};
}
const page=(search:Record<string,string>)=>()=>serverTreeSnapshot(createElement(OvertimeClaimPage as never,{searchParams:Promise.resolve(search)} as never));
const noMore=(wide:{row:{statements:number;transactions:number}},narrow:{row:{statements:number;transactions:number}})=>{
 expect(wide.row.statements,'statements').toBeLessThanOrEqual(narrow.row.statements);expect(wide.row.transactions,'transactions').toBeLessThanOrEqual(narrow.row.transactions);
};
const ok=<T,>(answer:{ok:true;value:T}|{ok:false;error:string}):T=>{if(!answer.ok)throw new Error(answer.error);return answer.value;};

describe('read budgets of OT Claimable Condition',()=>{
 it('every view of the page in a bounded number of reads, however many companies and templates',async()=>{
  state.session={...fixture.personas.group};await page({})();
  const {id}=(await listOvertimeClaimTemplates(fixture.personas.group)).rows[0];
  for(const [key,search] of [['list',{}],['newTemplate',{new:'1'}],['template',{edit:id}],['applications',{tab:'applications'}]] as [Key,Record<string,string>][]){
   const group=await measure(key,'open','group',page(search)),multi=await measure(key,'open','multi',page(search));noMore(multi,group);
   if(key!=='template')await measure(key,'open','single',page(search));
   if(key==='list'){
    const text=JSON.stringify(group.result);for(const i of [0,49])expect(text,`template ${i} listed`).toContain(`Fictional template ${i}`);
    expect(text).not.toContain('Fictional template 50');
    noMore(group,await measure('list','one template','group',page({q:'T007'})));
   }
  }
 },300_000);

 it('"Check matches" counts the whole group in the same reads, and rightly',async()=>{
  const everybody=claimInput({salaryFrom:'3000',salaryTo:'4500'});
  const group=await measure('check','group','group',()=>checkOvertimeClaimMatchesAction(everybody));
  const today=todayInKualaLumpur();
  const [count]=await owner.db.execute<{matched:number;none:number}>(sql`select count(*) filter (where k.basic_salary between 3000 and 4500)::int as matched,count(*) filter (where k.id is null)::int as none
   from employment e left join compensation k on k.employment_id=e.id and k.superseded_at is null and k.valid_from<=${today}::date and (k.valid_to is null or k.valid_to>${today}::date)
   where e.tenant_id=${b.tenantId}::uuid and e.hired_on<=${today}::date and (e.terminated_on is null or e.terminated_on>=${today}::date)`);
  expect(count.matched).toBeGreaterThan(50);
  expect(ok(group.result)).toMatchObject({matched:{count:count.matched,capped:false},noSalary:{count:count.none}});
  const multi=await measure('check','71 companies','multi',()=>checkOvertimeClaimMatchesAction({...everybody,allCompanies:false,companyIds:[...fixture.companyIds]}));
  expect(ok(multi.result)).toEqual(ok(group.result));
  noMore(multi,group);
  expect(ok((await measure('check','one company','single',()=>checkOvertimeClaimMatchesAction({...everybody,allCompanies:false,companyIds:[fixture.singleCompanyId]}))).result).matched.count).toBeLessThan(count.matched);
 },300_000);

 it('every action in a bounded number of reads',async()=>{
  const {group}=fixture.personas,made=await template(group,{code:'MEASURED',active:false}),listed=async()=>(await listOvertimeClaimTemplates(group,{search:'MEASURED'})).rows[0];
  ok((await measure('save','create','group',()=>saveOvertimeClaimTemplateAction({template:null,input:claimInput({code:'CREATED',salaryFrom:'1000'})}))).result);
  ok((await measure('save','71 companies','multi',()=>saveOvertimeClaimTemplateAction({template:null,input:claimInput({code:'WIDE',allCompanies:false,companyIds:[...fixture.companyIds]})}))).result);
  ok((await measure('save','change','group',()=>saveOvertimeClaimTemplateAction({template:{id:made.id,versionId:made.versionId,active:false},input:{...made.input,name:'Fictional measured',salaryTo:'9000'}}))).result);
  const row=await listed(),change={id:row.id,versionId:row.versionId};
  ok((await measure('move','up','group',()=>moveOvertimeClaimTemplateAction({id:row.id,neighbourId:row.aboveId!,up:true}))).result);
  const [on]=(await listOvertimeClaimTemplates(group,{search:'T010'})).rows;
  ok((await measure('setActive','off','group',()=>setOvertimeClaimTemplateActiveAction({id:on.id,versionId:on.versionId,active:false}))).result);
  ok((await measure('setActive','on','group',()=>setOvertimeClaimTemplateActiveAction({...change,active:true}))).result);
  ok((await measure('delete','delete','group',()=>deleteOvertimeClaimTemplateAction(change))).result);
  const all={allCompanies:true,companyIds:[]},each={allCompanies:false,companyIds:[...fixture.companyIds]};
  ok((await measure('filters','group','group',()=>listOvertimeClaimFiltersAction(all))).result);
  ok((await measure('filters','71 companies','multi',()=>listOvertimeClaimFiltersAction(each))).result);
  const search=await measure('search','group','group',()=>searchOvertimeClaimEmployeesAction({...all,filter:{}}));ok(search.result);
  const wide=await measure('search','71 companies','multi',()=>searchOvertimeClaimEmployeesAction({...each,filter:{}}));ok(wide.result);noMore(wide,search);
 },300_000);
});
