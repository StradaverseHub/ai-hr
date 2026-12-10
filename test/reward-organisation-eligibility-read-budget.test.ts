/** ADR 0181 read budgets for boards ae15b9d4 (Organisation & route) and 08405a0f (Eligibility & dates)
 * (docs/architecture/FUTURE-BUILD-CONTRACT.md "Database read cost", rules 6 and 7; docs/SCALE-AND-RELEASE-RULES.md
 * rules 2 and 3):
 *  - app/admin/rewards/organisation/page.tsx and app/admin/rewards/eligibility/page.tsx — each page in one statement for
 *    the cycle (app.reward_org_route);
 *  - organisation/actions.ts setOrgSeatAction, searchOrgEmployeesAction, moveRouteDueAction, setEcGradeAction and
 *    savePatAction (PAT through the PAT Inputs owner), and eligibility/actions.ts saveEligibilityDateAction and
 *    resetEligibilityAction;
 *  - board 3ce28eef: organisation/actions.ts markOrgChangesReviewedAction and decideOrgChangeAction (the year's list
 *    replaces the cycle's reviews in the page read, still one statement);
 *  - board 27025296: organisation/actions.ts saveOrgGridAction (the Companies grid's one save, set-wise: many companies
 *    cost the statements of one).
 *
 * On the fictional 71-company / 1,000-employment group fixture (test/helpers/ai-centre-scale-fixture.ts) a 2026
 * year-end cycle holds one annual review for each of the 60 staffed companies with seats and calendars; a 2025 cycle
 * holds one review of one company. Pages are rendered as one server render and actions are called as the browser calls
 * them (real modules; session and translations mocked at the Next.js edge only); statements and transactions are counted
 * with observeStatements. It proves:
 *  - budget: no measurement exceeds BUDGETS (transactions, statements); budgets only go down;
 *  - no per-company loop: the 60-company cycle costs exactly the statements of the one-company cycle, for the pages and
 *    for a settings save that moves 60 calendars and re-projects 60 reviews;
 *  - the read is right at scale: 60 companies, and a settings save reaches every open review (counted independently).
 * Every measurement is printed as one `RDORG_BUDGET {json}` line. All names are invented. */
import {randomUUID} from 'node:crypto';
import {createElement} from 'react';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown}));
vi.mock('next/headers',()=>({
 headers:async()=>new Headers({'x-pathname':'/admin/rewards/organisation'}),
 cookies:async()=>({get:()=>undefined,getAll:()=>[],has:()=>false}),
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
 redirect:vi.fn((url:string)=>{throw Object.assign(new Error(`NEXT_REDIRECT ${url}`),{digest:`NEXT_REDIRECT;replace;${url}`});}),
 notFound:vi.fn(()=>{throw Object.assign(new Error('NEXT_NOT_FOUND'),{digest:'NEXT_HTTP_ERROR_FALLBACK;404'});})}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));

import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import OrganisationPage from '../app/admin/rewards/organisation/page';
import EligibilityPage from '../app/admin/rewards/eligibility/page';
import {copyTimelineAction,decideOrgChangeAction,deleteTimelineItemAction,markOrgChangesReviewedAction,markTimelineItemDoneAction,moveRouteDueAction,reorderTimelineAction,saveOrgGridAction,savePatAction,saveTimelineItemAction,searchOrgEmployeesAction,setEcGradeAction,setOrgSeatAction} from '../app/admin/rewards/organisation/actions';
import {GET as timelineExport} from '../app/admin/rewards/organisation/timeline/export/route';
import {resetEligibilityAction,saveEligibilityDateAction} from '../app/admin/rewards/eligibility/actions';
import {rewardCycleSettingsDefaults,rewardOrganisation} from '../packs/rewards/organisation';
import {ACTION_NAVIGATION_FIELD} from '../lib/action-navigation';
import {hireEmployee} from '../core/org';
import {defaultPolicy,emptyFacts,emptyRecommendation} from '../packs/rewards/model';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {observeStatements} from './helpers/statement-observer';
import {serverTreeSnapshot} from './helpers/server-tree-snapshot';

type Key='organisationPage'|'eligibilityPage'|'setOrgSeatAction'|'markOrgChangesReviewedAction'|'decideOrgChangeAction'|'searchOrgEmployeesAction'|'moveRouteDueAction'|'setEcGradeAction'|'savePatAction'|'saveEligibilityDateAction'|'resetEligibilityAction'|'saveOrgGridAction'
 |'saveTimelineItemAction'|'markTimelineItemDoneAction'|'reorderTimelineAction'|'deleteTimelineItemAction'|'copyTimelineAction'|'timelineExport';
/** Recorded budgets: the largest (transactions, statements) measured. Budgets only go down; raising one needs an ADR note.
 * Set to the values measured on the CI runner (run 46376582531, RDORG_BUDGET lines). */
const BUDGETS:Record<Key,{transactions:number;statements:number}>={
 // The pages read the scoped session first (the standard admin guard, lib/scope.ts): one more transaction each.
 organisationPage:{transactions:2,statements:4},
 eligibilityPage:{transactions:2,statements:4},
 setOrgSeatAction:{transactions:1,statements:5},
 searchOrgEmployeesAction:{transactions:1,statements:2},
 moveRouteDueAction:{transactions:1,statements:5},
 setEcGradeAction:{transactions:1,statements:5},
 saveEligibilityDateAction:{transactions:1,statements:5},
 resetEligibilityAction:{transactions:1,statements:5},
 // PAT goes through the PAT Inputs owner: its preview and its save are separate transactions (pat-inputs.ts).
 savePatAction:{transactions:2,statements:35},
 // 3ce28eef: mark organisation changes reviewed and Apply / Keep (one definer call, then the change-log row and notice).
 markOrgChangesReviewedAction:{transactions:1,statements:5},
 decideOrgChangeAction:{transactions:1,statements:5},
 // 27025296: the grid save without PAT: one definer call (set-wise over every cell), then the change-log row.
 saveOrgGridAction:{transactions:1,statements:5},
 // Board 0015f666: the cycle timeline (one definer call with the cycle name, one change-log row; copy also saves the
 // step dates through the settings owner); the download is the page read.
 saveTimelineItemAction:{transactions:1,statements:5},markTimelineItemDoneAction:{transactions:1,statements:5},reorderTimelineAction:{transactions:1,statements:5},
 deleteTimelineItemAction:{transactions:1,statements:5},copyTimelineAction:{transactions:1,statements:6},timelineExport:{transactions:2,statements:4},
};
let b:Base,fixture:ScaleFixture,gr:SessionContext,bigCycle:string,smallCycle:string,companies:string[]=[],employment='';
const measured:Record<string,{transactions:number;statements:number}>={};

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();await setModule(b.tenantId,'rewards','active');
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 const hired=await hireEmployee(adminCtx(b),{person:{fullName:'Fictional scale Group Rewards lead',primaryEmail:randomUUID()+'@org-scale.test'},companyId:b.companyId,departmentId:b.deptA,
  employmentType:'full_time',employeeCode:'RDO-'+randomUUID().slice(0,6),hiredOn:'2024-01-01'});
 employment=hired.employmentId;
 const userId=await createAppUser(b.tenantId,hired.personId,'employee');
 gr={...fixture.personas.group,userId,personId:hired.personId,roles:['employee'],grants:[{role:'employee',companyId:null}]};
 const employments=await owner.db.execute<{id:string;person_id:string;company_id:string}>(sql`select id,person_id,company_id from employment where tenant_id=${b.tenantId}::uuid and employee_code like 'FX-%' order by employee_code`);
 expect(employments.length).toBeGreaterThanOrEqual(1000);
 companies=[...new Set(employments.map(e=>e.company_id))];
 expect(companies.length).toBeGreaterThanOrEqual(60);
 await owner.db.transaction(async tx=>{
  await tx.execute(sql`set local session_replication_role=replica`);
  await tx.execute(sql`insert into reward_setup_grant(tenant_id,user_id,role,valid_from,created_by,reason) values(${b.tenantId}::uuid,${userId}::uuid,'gr','2000-01-01',${b.adminUserId}::uuid,'Fictional whole-group Group Rewards editor')`);
  const units=await tx.insert(schema.businessUnit).values(companies.map((companyId,i)=>({tenantId:b.tenantId,companyId,code:`RDO-${i}`,name:`Fictional scale unit ${i}`}))).returning({id:schema.businessUnit.id,companyId:schema.businessUnit.companyId});
  const [big]=await tx.insert(schema.rewardCycle).values({tenantId:b.tenantId,name:'Fictional 2026 scale year-end',year:2026,createdBy:userId}).returning();bigCycle=big.id;
  const [small]=await tx.insert(schema.rewardCycle).values({tenantId:b.tenantId,name:'Fictional 2025 single-company year-end',year:2025,createdBy:userId}).returning();smallCycle=small.id;
  const reviews=await tx.insert(schema.rewardUnit).values([
   ...units.map(u=>({tenantId:b.tenantId,cycleId:bigCycle,companyId:u.companyId!,businessUnitId:u.id,policy:{...defaultPolicy(2026),ranges:{'12':[300000,400000,500000] as [number,number,number]}},snapshotDate:'2026-10-31',createdBy:userId})),
   {tenantId:b.tenantId,cycleId:smallCycle,companyId:units[0].companyId!,businessUnitId:units[0].id,policy:defaultPolicy(2025),snapshotDate:'2025-10-31',createdBy:userId}]).returning({id:schema.rewardUnit.id,companyId:schema.rewardUnit.companyId,cycleId:schema.rewardUnit.cycleId});
  const bigUnit=new Map(reviews.filter(r=>r.cycleId===bigCycle).map(r=>[r.companyId,r.id]));
  await tx.insert(schema.rewardMember).values(reviews.flatMap(r=>(['bu','bg','pbp'] as const).map(role=>({tenantId:b.tenantId,unitId:r.id,userId,role}))));
  await tx.insert(schema.rewardCalendar).values([...companies.map(companyId=>({companyId,cycleId:bigCycle})),{companyId:companies[0],cycleId:smallCycle}].map(c=>({tenantId:b.tenantId,...c,
   buDue:'2026-12-11',bgDue:'2026-12-18',grDue:'2027-01-05',ctroDue:'2027-01-12',ecDue:'2027-01-19',payrollDue:'2027-01-25',caseDue:'2026-12-10',updatedBy:userId})));
  const rows=employments.map(e=>({tenantId:b.tenantId,unitId:bigUnit.get(e.company_id)!,employmentId:e.id,
   source:{employmentId:e.id,personId:e.person_id,compensationId:randomUUID(),employeeCode:'FX',name:'Fictional',grade:'12',gradeId:null,basicCents:450000,currency:'MYR',payMode:'monthly',
    hiredOn:'2022-01-01',confirmedOn:'2022-04-01',notice:false,lastPayChange:null,confirmationPayChange:false,performanceReviewId:null,performanceRating:null} as never,
   facts:{...emptyFacts(),talent:'STAR' as const,performance:'ME' as const,reviewed:true},recommendation:emptyRecommendation()}));
  for(let i=0;i<rows.length;i+=250)await tx.insert(schema.rewardEntry).values(rows.slice(i,i+250));
 });
 await owner.db.execute(sql`analyze public.reward_entry, public.reward_unit, public.reward_member, public.reward_calendar, public.employment, public.person, public.app_user`);
},300_000);
afterAll(async()=>{console.log('RDORG_BUDGET_SUMMARY '+JSON.stringify(measured));await closeAll();});

async function measure<T>(key:Key,label:string,work:()=>Promise<T>){
 state.session=gr;
 const observed=await observeStatements(()=>work().catch((error:unknown)=>{
  const digest=(error as {digest?:unknown})?.digest;if(typeof digest==='string'&&digest.startsWith('NEXT_'))return {redirect:digest} as T;throw error;}));
 const row={key,label,transactions:observed.transactions,statements:observed.statements.length,ms:Math.round(observed.ms)};
 console.log('RDORG_BUDGET '+JSON.stringify(row));
 measured[`${key}|${label}`]={transactions:row.transactions,statements:row.statements};
 expect(row.transactions,`${key} ${label} transactions`).toBeGreaterThan(0);
 expect(row.transactions,`${key} ${label} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
 expect(row.statements,`${key} ${label} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
 return{...observed,row};
}
const form=(fields:Record<string,string>)=>{const data=new FormData();for(const [k,v] of Object.entries(fields))data.set(k,v);data.set(ACTION_NAVIGATION_FIELD,'client');return data;};
const navigate=(result:unknown)=>(result as {navigate:string}).navigate;

describe('ae15b9d4 / 08405a0f at group scale',()=>{
 it('reads each page in one statement, the same for 60 companies as for one',async()=>{
  state.session=gr;
  const org=(cycle:string)=>serverTreeSnapshot(createElement(OrganisationPage,{searchParams:Promise.resolve({cycle})}));
  const dates=(cycle:string)=>serverTreeSnapshot(createElement(EligibilityPage,{searchParams:Promise.resolve({cycle})}));
  await org(bigCycle);
  const wide=await measure('organisationPage','60 companies',()=>org(bigCycle)),narrow=await measure('organisationPage','1 company',()=>org(smallCycle));
  expect(wide.row.statements).toBe(narrow.row.statements);
  expect(JSON.stringify(wide.result)).toContain('rewardOrganisation.route.title');
  const dw=await measure('eligibilityPage','60 companies',()=>dates(bigCycle)),dn=await measure('eligibilityPage','1 company',()=>dates(smallCycle));
  expect(dw.row.statements).toBe(dn.row.statements);
  expect(JSON.stringify(dw.result)).toContain('rewardEligibility.labels.joinedBefore');
  // c0085e6b: the Off-cycle section is read in the same statement (60 year-end reviews in progress, none posted).
  expect(JSON.stringify(dw.result)).toContain('"type":"OffcycleSection"');
  expect((await rewardOrganisation(gr,bigCycle,'eligibility')).value!.offcycle).toMatchObject({readiness:{total:companies.length,posted:0,inProgress:companies.length},balances:[],totalCents:0,canEdit:true,canOpen:false});
  const v=(await rewardOrganisation(gr,bigCycle)).value!;
  // 27025296: every listed company, with or without a Business Unit; the 60 with one are all there.
  expect(v.companies.length).toBeGreaterThanOrEqual(companies.length);expect(v.businessUnits).toBe(companies.length);
  expect(companies.every(id=>v.companies.some(c=>c.companyId===id&&c.businessUnitId))).toBe(true);
 },300_000);

 it('saves settings for 60 companies in the statements of one, reaching every open review',async()=>{
  const settings=(cycle:string)=>JSON.stringify(rewardCycleSettingsDefaults(cycle===bigCycle?2026:2025));
  const wide=await measure('resetEligibilityAction','60 companies',()=>resetEligibilityAction(form({cycleId:bigCycle,revision:'0',year:'2026',grade:'22'})));
  const narrow=await measure('resetEligibilityAction','1 company',()=>resetEligibilityAction(form({cycleId:smallCycle,revision:'0',year:'2025',grade:'22'})));
  expect(navigate(wide.result)).toContain('toast=');expect(wide.row.statements).toBe(narrow.row.statements);
  const date=await measure('saveEligibilityDateAction','60 reviews re-projected',()=>saveEligibilityDateAction(form({cycleId:bigCycle,revision:'1',settings:settings(bigCycle),field:'confirmationPayChangeFrom',value:'2026-11-01'})));
  expect(navigate(date.result)).toContain('toast=');
  const projected=Number((await owner.db.execute<{n:number}>(sql`select count(*)::int as n from reward_unit where tenant_id=${b.tenantId}::uuid and cycle_id=${bigCycle}::uuid and policy->>'confirmationPayChangeFrom'='2026-11-01'`))[0].n);
  expect(projected).toBe(companies.length);
  // A failed check is refused before any database work.
  state.session=gr;
  const refused=await saveEligibilityDateAction(form({cycleId:bigCycle,revision:'2',settings:JSON.stringify({...rewardCycleSettingsDefaults(2026),confirmationPayChangeFrom:'2026-11-01'}),field:'caseDecisionBy',value:'2026-12-20'}));
  expect(navigate(refused)).toContain('issue=caseAfterBu');
  const current=(await rewardOrganisation(gr,bigCycle)).value!;
  // 0015f666: a step's start and end from the timeline island (it answers with a value).
  const move=await measure('moveRouteDueAction','cycle payroll date',()=>moveRouteDueAction({cycleId:bigCycle,companyId:null,expectedRevision:current.revision,step:'payroll',start:null,end:'2027-01-27',settings:current.settings}));
  expect(move.result).toEqual({ok:true});
  const grade=await measure('setEcGradeAction','JG 21',()=>setEcGradeAction(form({cycleId:bigCycle,revision:String(current.revision+1),settings:JSON.stringify({...current.settings,due:{...current.settings.due,payroll:'2027-01-27'}}),grade:'21'})));
  expect(navigate(grade.result)).not.toContain('error=');
  expect((await rewardOrganisation(gr,bigCycle)).value!.settings.offcycleEcGrade).toBe(21);
 },300_000);

 it('names a seat, searches and saves PAT in a bounded number of statements',async()=>{
  const seat=await measure('setOrgSeatAction','pbp',()=>setOrgSeatAction(form({cycleId:bigCycle,companyId:companies[1],seat:'pbp',scopeId:companies[1],employmentId:employment})));
  expect(navigate(seat.result)).not.toContain('error=');
  const found=await measure('searchOrgEmployeesAction','name',()=>searchOrgEmployeesAction('fictional scale group'));
  expect((found.result as {employmentId:string}[]).map(r=>r.employmentId)).toContain(employment);
  // Without an approved plan for the company the PAT owner refuses; the cost of the refusal and of a save are both bounded by its own budget.
  const pat=await measure('savePatAction','one company',()=>savePatAction(form({cycleId:bigCycle,companyId:companies[1],year:'2026',revision:'0',target:'48000000',achieved:'45600000',forecast:'',targetMonthsBp:'20000'})));
  expect(navigate(pat.result)).toMatch(/^\/admin\/rewards\/organisation\?/);
 },120_000);
 it('3ce28eef: marks organisation changes reviewed and decides one in a bounded number of statements',async()=>{
  const none=await measure('markOrgChangesReviewedAction','nothing to mark',()=>markOrgChangesReviewedAction(form({cycleId:bigCycle,year:'2026'})));
  expect(navigate(none.result)).toMatch(/^\/admin\/rewards\/organisation\?/);expect(navigate(none.result)).not.toContain('error=');
  const unknown=await measure('decideOrgChangeAction','unknown change refused',()=>decideOrgChangeAction(form({cycleId:bigCycle,companyId:companies[1],changeId:randomUUID(),decision:'keep',reason:'Fictional reason to keep the released review'})));
  expect(navigate(unknown.result)).toContain('error=');
 },120_000);
 it('27025296: saves the grid for many companies in the statements of one',async()=>{
  const v=(await rewardOrganisation(gr,bigCycle)).value!;
  // Listed companies with no Business Unit and no review: their bonus structure can be set here.
  const free=v.companies.filter(c=>!c.unitId&&!c.businessUnitId).map(c=>c.companyId);
  expect(free.length).toBeGreaterThanOrEqual(3);
  const save=(ids:string[])=>saveOrgGridAction({cycleId:bigCycle,year:2026,seats:[],pat:[],structures:ids.map(companyId=>({companyId,structure:'branch',expectedRevision:0}))});
  const one=await measure('saveOrgGridAction','1 company',()=>save(free.slice(0,1)));
  const many=await measure('saveOrgGridAction',`${free.length-1} companies`,()=>save(free.slice(1)));
  expect(one.result).toEqual({saved:true,changed:1});expect(many.result).toEqual({saved:true,changed:free.length-1});
  expect(many.row.statements).toBe(one.row.statements);
  const after=(await rewardOrganisation(gr,bigCycle)).value!;
  expect(after.companies.filter(c=>free.includes(c.companyId)).every(c=>c.bonusStructure==='branch'&&c.structureRevision===1)).toBe(true);
  // A stale revision refuses, at no more cost.
  const stale=await measure('saveOrgGridAction','stale refused',()=>save(free.slice(0,1)));
  expect(stale.result).toHaveProperty('error');
 },120_000);
 it('0015f666: copies, adds, marks done, reorders and deletes timeline items, and downloads the timeline, in a bounded number of statements',async()=>{
  // Copy from last year first (the 2025 cycle is the previous reward year; the 2026 cycle has no items yet).
  const copy=await measure('copyTimelineAction','previous year onto 60 companies',()=>copyTimelineAction({cycleId:bigCycle}));
  expect(copy.result).toEqual({ok:true});
  const add=(name:string)=>saveTimelineItemAction({cycleId:bigCycle,id:null,expectedRevision:0,item:{kind:'activity',name,ownerRole:'gr',start:'2026-12-01',end:'2026-12-09',applies:{all:true},note:null}});
  const added=await measure('saveTimelineItemAction','add an activity',()=>add('Fictional calibration close'));
  expect(added.result).toEqual({ok:true});
  await add('Fictional PAT sign-off');
  const items=(await rewardOrganisation(gr,bigCycle)).value!.timeline!.items.filter(i=>i.kind!=='step');
  expect(items.map(i=>i.name)).toEqual(['Fictional calibration close','Fictional PAT sign-off']);
  const done=await measure('markTimelineItemDoneAction','mark done',()=>markTimelineItemDoneAction({cycleId:bigCycle,id:items[0].id,expectedRevision:items[0].revision,done:true}));
  expect(done.result).toEqual({ok:true});
  const order=[items[1].id,'step:bu','step:bg','step:gr','step:ctro','step:ec','step:payroll',items[0].id];
  const moved=await measure('reorderTimelineAction','8 rows',()=>reorderTimelineAction({cycleId:bigCycle,order}));
  expect(moved.result).toEqual({ok:true});
  const gone=await measure('deleteTimelineItemAction','delete',()=>deleteTimelineItemAction({cycleId:bigCycle,id:items[1].id,expectedRevision:items[1].revision+1}));
  expect(gone.result).toEqual({ok:true});
  for(const format of ['pdf','xlsx'] as const){
   const file=await measure('timelineExport',format,()=>timelineExport(new Request(`http://local.test/admin/rewards/organisation/timeline/export?cycle=${bigCycle}&format=${format}`)));
   const response=file.result as Response;
   expect(response.status).toBe(200);expect(response.headers.get('Content-Type')).toContain(format==='pdf'?'application/pdf':'spreadsheetml');
   expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(500);
  }
 },120_000);
});
