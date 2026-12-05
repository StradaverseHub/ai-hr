/** ADR 0181 read budgets for boards e19d105a, 112d05a0 and 5cbc73b6 (docs/architecture/FUTURE-BUILD-CONTRACT.md
 * "Database read cost"; docs/SCALE-AND-RELEASE-RULES.md rules 2 and 3):
 *  - app/admin/rewards/data-centre/page.tsx — the Data check tab is one statement for the cycle (app.reward_data_check);
 *    the Data sets tab adds the Matrices read and (36a2e10b + a40dcebd) the YER Branch card; (182c7136) the What changed
 *    tab adds one statement for its keyset page (app.reward_data_changes) and, after the final data, the "Refresh 31 Dec
 *    data" preview of the review picked;
 *  - app/admin/rewards/matrices/page.tsx (the Merit tab, and the Branch factors tab with the Branch performance rating
 *    table of boards 36a2e10b + a40dcebd) and app/admin/rewards/matrices/branch-ratings/page.tsx (now read only);
 *  - every server action of the three pages: certifyDataCheckAction, decideCaseAction, saveSalaryStructureAction,
 *    uploadSalaryStructureAction, applyDataCorrectionAction (182c7136; board 88e26a6f removed the cycle refresh actions),
 *    saveMeritMatrixAction, saveBonusMonthsAction, saveBranchFactorsAction; the Branch performance rating table's
 *    saveBranchRatingRowsAction, copyBranchRatingsAction, previewBranchRatingUploadAction and saveBranchRatingUploadAction;
 *    and Data Centre's YER Branch saveYerRowAction, copyYerAction, previewYerUploadAction and saveYerUploadAction.
 * On the fictional 71-company / 1,000-employment group fixture (test/helpers/ai-centre-scale-fixture.ts) a 2026 cycle holds
 * one annual review for each staffed company with an entry for every employment, and a 2025 cycle one review of one
 * company. Pages are rendered once as server trees and actions called as the browser calls them (session and
 * translations mocked at the Next.js edge only). It proves:
 *  - budget: no measurement exceeds BUDGETS; budgets only go down (raising one needs an ADR note in
 *    docs/adr/2026-11-30-reward-desk-data-centre-matrices.md);
 *  - no per-company or per-row loop: the Data check for 60 companies costs exactly the statements of one company;
 *  - the read is right at scale: people and blocker counts equal values computed here from the fixture rows.
 * Each measurement prints one `RD42DC_BUDGET {json}` line. All names are invented. */
import {randomUUID} from 'node:crypto';
import {createElement} from 'react';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown}));
vi.mock('next/headers',()=>({
 headers:async()=>new Headers({'x-pathname':'/admin/rewards/data-centre'}),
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
import DataCentrePage from '../app/admin/rewards/data-centre/page';
import MatricesPage from '../app/admin/rewards/matrices/page';
import BranchRatingsPage from '../app/admin/rewards/matrices/branch-ratings/page';
import {applyDataCorrectionAction,certifyDataCheckAction,decideCaseAction,saveSalaryStructureAction,uploadSalaryStructureAction} from '../app/admin/rewards/data-centre/actions';
import {saveBonusMonthsAction,saveBranchFactorsAction,saveMeritMatrixAction} from '../app/admin/rewards/matrices/actions';
import {copyBranchRatingsAction,previewBranchRatingUploadAction,saveBranchRatingRowsAction,saveBranchRatingUploadAction} from '../app/admin/rewards/matrices/branch-rating-actions';
import {copyYerAction,previewYerUploadAction,saveYerRowAction,saveYerUploadAction} from '../app/admin/rewards/data-centre/yer-actions';
import {rewardCycleDataCheck} from '../packs/rewards/data-check';
import {ACTION_NAVIGATION_FIELD} from '../lib/action-navigation';
import {hireEmployee} from '../core/org';
import {defaultPolicy,emptyFacts,emptyRecommendation} from '../packs/rewards/model';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture} from './helpers/ai-centre-scale-fixture';
import {observeStatements} from './helpers/statement-observer';
import {serverTreeSnapshot} from './helpers/server-tree-snapshot';

type Key='checkPage'|'setsPage'|'changesPage'|'matricesPage'|'branchRatingsPage'|'applyDataCorrectionAction'|'certifyDataCheckAction'|'decideCaseAction'
 |'saveSalaryStructureAction'|'uploadSalaryStructureAction'|'saveMeritMatrixAction'|'saveBonusMonthsAction'|'saveBranchFactorsAction'
 |'matricesBranchTab'|'saveBranchRatingRowsAction'|'copyBranchRatingsAction'|'previewBranchRatingUploadAction'|'saveBranchRatingUploadAction'
 |'saveYerRowAction'|'copyYerAction'|'previewYerUploadAction'|'saveYerUploadAction';
/** Recorded budgets: ceilings this change was built to; the CI runner's measured values are printed (RD42DC_BUDGET).
 *  Budgets only go down. The Data check itself is one statement; the rest is the session and module gate. */
const BUDGETS:Record<Key,{transactions:number;statements:number}>={
 // The pages read the scoped session first (the standard admin guard, lib/scope.ts): one more transaction each.
 checkPage:{transactions:2,statements:6},
 // 36a2e10b + a40dcebd: the Data sets tab also reads the YER Branch card (one keyset page) within its budget.
 setsPage:{transactions:5,statements:16},
 // 182c7136: the check tab's reads plus one What changed statement; with a correction preview, that review's read.
 changesPage:{transactions:4,statements:40},
 matricesPage:{transactions:2,statements:7},
 branchRatingsPage:{transactions:2,statements:42},
 // 182c7136: one transaction (authorize, plan, record and finish one review).
 applyDataCorrectionAction:{transactions:1,statements:40},
 certifyDataCheckAction:{transactions:1,statements:8},
 decideCaseAction:{transactions:1,statements:40},
 saveSalaryStructureAction:{transactions:1,statements:16},
 uploadSalaryStructureAction:{transactions:2,statements:20},
 saveMeritMatrixAction:{transactions:1,statements:16},
 saveBonusMonthsAction:{transactions:4,statements:60},
 saveBranchFactorsAction:{transactions:4,statements:60},
 // 36a2e10b + a40dcebd (new): the rating table on the Branch factors tab is one more read; each save is one transaction
 // of set-up statements and one definer call, plus the Activity record (and the job, when an open review is reached).
 matricesBranchTab:{transactions:3,statements:10},
 saveBranchRatingRowsAction:{transactions:1,statements:16},
 copyBranchRatingsAction:{transactions:1,statements:16},
 previewBranchRatingUploadAction:{transactions:1,statements:6},
 saveBranchRatingUploadAction:{transactions:2,statements:22},
 saveYerRowAction:{transactions:1,statements:16},
 copyYerAction:{transactions:1,statements:16},
 previewYerUploadAction:{transactions:1,statements:6},
 saveYerUploadAction:{transactions:2,statements:22},
};
let b:Base,gr:SessionContext,bigCycle:string,smallCycle:string,people=0,blockedPeople=0,branchUnit:string,firstEntry:{id:string;unitId:string};
const measured:Record<string,{transactions:number;statements:number}>={};

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();await setModule(b.tenantId,'rewards','active');
 const fixture=await buildScaleFixture(b,{employments:1000,events:200});
 const hired=await hireEmployee(adminCtx(b),{person:{fullName:'Fictional scale Group Rewards lead',primaryEmail:randomUUID()+'@data-centre-scale.test'},companyId:b.companyId,departmentId:b.deptA,
  employmentType:'full_time',employeeCode:'DCS-'+randomUUID().slice(0,6),hiredOn:'2024-01-01'});
 const userId=await createAppUser(b.tenantId,hired.personId,'employee');
 gr={...fixture.personas.group,userId,personId:hired.personId,roles:['employee'],grants:[{role:'employee',companyId:null}]};
 const employments=await owner.db.execute<{id:string;person_id:string;company_id:string}>(sql`select id,person_id,company_id from employment where tenant_id=${b.tenantId}::uuid and employee_code like 'FX-%' order by employee_code`);
 expect(employments.length).toBeGreaterThanOrEqual(1000);
 const companies=[...new Set(employments.map(e=>e.company_id))];
 expect(companies.length).toBeGreaterThanOrEqual(60);
 await owner.db.transaction(async tx=>{
  await tx.execute(sql`set local session_replication_role=replica`);
  await tx.execute(sql`insert into reward_setup_grant(tenant_id,user_id,role,valid_from,created_by,reason) values(${b.tenantId}::uuid,${userId}::uuid,'gr','2000-01-01',${b.adminUserId}::uuid,'Fictional whole-group Group Rewards editor')`);
  const units=await tx.insert(schema.businessUnit).values(companies.map((companyId,i)=>({tenantId:b.tenantId,companyId,code:`DCS-${i}`,name:`Fictional scale unit ${i}`}))).returning({id:schema.businessUnit.id,companyId:schema.businessUnit.companyId});
  const [big]=await tx.insert(schema.rewardCycle).values({tenantId:b.tenantId,name:'Fictional 2026 scale data check',year:2026,createdBy:userId}).returning();bigCycle=big.id;
  const [small]=await tx.insert(schema.rewardCycle).values({tenantId:b.tenantId,name:'Fictional 2025 single-company data check',year:2025,createdBy:userId}).returning();smallCycle=small.id;
  const reviews=await tx.insert(schema.rewardUnit).values([
   ...units.map((u,i)=>({tenantId:b.tenantId,cycleId:bigCycle,companyId:u.companyId!,businessUnitId:u.id,snapshotDate:'2026-10-31',createdBy:userId,
    policy:{...defaultPolicy(2026),ranges:{'12':[300000,400000,500000] as [number,number,number]},...(i===0?{bonusStructure:'branch' as const,branchFactors:{Sales:[0,3000,5000,6500,8000] as [number,number,number,number,number]}}:{})}})),
   {tenantId:b.tenantId,cycleId:smallCycle,companyId:units[0].companyId!,businessUnitId:units[0].id,policy:defaultPolicy(2025),snapshotDate:'2025-10-31',createdBy:userId}]).returning({id:schema.rewardUnit.id,companyId:schema.rewardUnit.companyId,cycleId:schema.rewardUnit.cycleId});
  const bigUnit=new Map(reviews.filter(r=>r.cycleId===bigCycle).map(r=>[r.companyId,r.id])),smallUnit=reviews.find(r=>r.cycleId===smallCycle)!.id;
  branchUnit=bigUnit.get(units[0].companyId!)!;
  await tx.insert(schema.rewardMember).values(reviews.map(r=>({tenantId:b.tenantId,unitId:r.id,userId,role:'gr' as const})));
  // Every seventh person has an undecided PIP case: the independent expectation for the blocker count.
  const rows=employments.map((e,i)=>{const pip=i%7===0;people++;return{tenantId:b.tenantId,unitId:bigUnit.get(e.company_id)!,employmentId:e.id,
   source:{employmentId:e.id,personId:e.person_id,compensationId:randomUUID(),employeeCode:'FX',name:'Fictional',grade:'12',gradeId:null,basicCents:450000,currency:'MYR',payMode:'monthly',
    hiredOn:'2022-01-01',confirmedOn:'2022-04-01',notice:false,lastPayChange:null,confirmationPayChange:false,performanceReviewId:null,performanceRating:null} as never,
   facts:{...emptyFacts(),talent:'STAR' as const,performance:'ME' as const,reviewed:true,pipCase:pip,segment:'Sales',branch:'Fictional Ipoh'},recommendation:emptyRecommendation()};});
  for(let i=0;i<rows.length;i+=250)await tx.insert(schema.rewardEntry).values(rows.slice(i,i+250));
  await tx.insert(schema.rewardEntry).values({tenantId:b.tenantId,unitId:smallUnit,employmentId:employments[0].id,source:rows[0].source,facts:{...rows[0].facts,pipCase:false},recommendation:emptyRecommendation()});
  await tx.insert(schema.rewardGovernance).values(reviews.map(r=>({tenantId:b.tenantId,unitId:r.id,state:{version:1,inputs:{targetCents:100000000,forecastCents:90000000,actualCents:null,targetMonthsBp:20000,multiplierBp:10000,branchRatings:{}},
   selection:null,exemption:null,awards:{},previousPools:null,preparation:{version:1,state:'preparing',expectedRelease:null,steps:{}}} as never})));
 });
 const [first]=await owner.db.execute<{id:string;unit_id:string}>(sql`select x.id,x.unit_id from reward_entry x join reward_unit u on u.id=x.unit_id where u.cycle_id=${bigCycle}::uuid and (x.facts->>'pipCase')::boolean order by x.id limit 1`);
 firstEntry={id:first.id,unitId:first.unit_id};
 await owner.db.execute(sql`analyze public.reward_entry, public.reward_unit, public.reward_member, public.employment, public.assignment, public.app_user`);
 // At least every seventh person is blocked (the undecided PIP case) — computed here from the rows written.
 blockedPeople=Math.ceil(people/7);
},300_000);
afterAll(async()=>{console.log('RD42DC_BUDGET_SUMMARY '+JSON.stringify(measured));await closeAll();});

async function measure<T>(key:Key,label:string,work:()=>Promise<T>){
 state.session=gr;
 const observed=await observeStatements(()=>work().catch((error:unknown)=>{
  const digest=(error as {digest?:unknown})?.digest;if(typeof digest==='string'&&digest.startsWith('NEXT_'))return {redirect:digest} as T;throw error;}));
 const row={key,label,transactions:observed.transactions,statements:observed.statements.length,ms:Math.round(observed.ms)};
 console.log('RD42DC_BUDGET '+JSON.stringify(row));
 measured[`${key}|${label}`]={transactions:row.transactions,statements:row.statements};
 expect(row.transactions,`${key} ${label} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
 expect(row.statements,`${key} ${label} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
 return{...observed,row};
}
const form=(fields:Record<string,string>)=>{const data=new FormData();for(const [k,v] of Object.entries(fields))data.set(k,v);data.set(ACTION_NAVIGATION_FIELD,'client');return data;};

describe('e19d105a / 112d05a0 / 5cbc73b6 Data Centre and Matrices at group scale',()=>{
 it('reads the Data check for 60 companies in the statements of one, with the right counts',async()=>{
  const render=(sp:Record<string,string>)=>serverTreeSnapshot(createElement(DataCentrePage,{searchParams:Promise.resolve(sp)}));
  state.session=gr;await render({tab:'check',cycle:bigCycle});
  const wide=await measure('checkPage','60 companies',()=>render({tab:'check',cycle:bigCycle})),narrow=await measure('checkPage','1 company',()=>render({tab:'check',cycle:smallCycle}));
  expect(wide.row.statements).toBe(narrow.row.statements);expect(wide.row.transactions).toBe(narrow.row.transactions);
  expect(JSON.stringify(wide.result)).toContain('rewardDataCentre.tiles.blockers');
  state.session=gr;
  const data=(await rewardCycleDataCheck(gr,{cycleId:bigCycle}))!;
  expect(data.tiles.people).toBe(people);expect(data.tiles.blockerPeople).toBeGreaterThanOrEqual(blockedPeople);
  expect(data.cases.total).toBe(Math.ceil(people/7));expect(data.rows).toHaveLength(data.pageSize);
  expect(JSON.stringify(data)).not.toContain('450000');
  await measure('setsPage','data sets',()=>render({tab:'up',cycle:bigCycle}));
  // 182c7136: What changed, the same for 60 companies as for one (one keyset statement).
  const changes=await measure('changesPage','60 companies',()=>render({tab:'changes',cycle:bigCycle,by:'person'}));
  const one=await measure('changesPage','1 company',()=>render({tab:'changes',cycle:smallCycle,by:'person'}));
  expect(changes.row.statements).toBe(one.row.statements);
  expect(JSON.stringify(changes.result)).toContain('rewardDataCentre.tabs.changes');
 },300_000);
 it('measures the Matrices, the Branch rating table and every save',async()=>{
  await measure('matricesPage','2026',()=>serverTreeSnapshot(createElement(MatricesPage,{searchParams:Promise.resolve({year:'2026'})})));
  await measure('branchRatingsPage','branch review',()=>serverTreeSnapshot(createElement(BranchRatingsPage,{searchParams:Promise.resolve({unit:branchUnit})})));
  const back='/admin/rewards/data-centre?tab=check';
  const digest=(await rewardCycleDataCheck(gr,{cycleId:bigCycle}))!.digest!;
  await measure('certifyDataCheckAction','refused with blockers',()=>certifyDataCheckAction(form({back,cycleId:bigCycle,digest})));
  const [rev]=await owner.db.execute<{revision:number}>(sql`select revision from reward_unit where id=${firstEntry.unitId}::uuid`);
  await measure('decideCaseAction','PIP stands',()=>decideCaseAction(form({back,unitId:firstEntry.unitId,entryId:firstEntry.id,revision:String(rev.revision),outcome:'pip:confirm',
   reason:'Fictional decision agreed with the PBP',pbpName:'Fictional PBP'})));
  const ranges=Object.fromEntries(['H','12','13','14','15','16','17','18','19','20','21','22'].flatMap((g,i)=>[[`${g}.min`,String(2000+i*1000)],[`${g}.mid`,String(2500+i*1000)],[`${g}.max`,String(2900+i*1000)]]));
  await measure('saveSalaryStructureAction','group structure',()=>saveSalaryStructureAction(form({back,year:'2026',scope:'',reason:'Fictional agreed group structure',...ranges})));
  const file=new File(['BU or company (blank = group),Job Grade,Range Minimum (RM),Range Midpoint (RM),Range Maximum (RM)\nFictional Unknown Sdn Bhd,14,1,2,3\n'],'structure.csv',{type:'text/csv'});
  await measure('uploadSalaryStructureAction','rejected file',()=>{const data=form({back,year:'2026',reason:'Fictional structure upload'});data.set('file',file);return uploadSalaryStructureAction(data);});
  const merit=Object.fromEntries(['SSTAR','STAR','SCORE','IMPRO','PIP'].flatMap(t=>[0,1,2].map(i=>[`${t}.${i}`,'1'])));
  await measure('saveMeritMatrixAction','save',()=>saveMeritMatrixAction(form({year:'2026',reason:'Fictional agreed merit matrix',reset:'0',...merit})));
  await measure('saveBonusMonthsAction','reset',()=>saveBonusMonthsAction(form({year:'2026',reason:'Fictional reset of the bonus matrix',reset:'1'})));
  await measure('saveBranchFactorsAction','reset',()=>saveBranchFactorsAction(form({year:'2026',reason:'Fictional reset of the branch factors',reset:'1'})));
  // 36a2e10b + a40dcebd: the Branch performance rating table and Data Centre's YER Branch, at group scale.
  const [{company_id:branchCompany}]=await owner.db.execute<{company_id:string}>(sql`select company_id from reward_unit where id=${branchUnit}::uuid`);
  await measure('matricesBranchTab','empty table',()=>serverTreeSnapshot(createElement(MatricesPage,{searchParams:Promise.resolve({year:'2026',tab:'branch'})})));
  const ok=<T,>(r:{ok:true;value:T}|{ok:false;error:string})=>{expect(r).toMatchObject({ok:true});return (r as {value:T}).value;};
  ok((await measure('copyBranchRatingsAction','nothing to copy',()=>copyBranchRatingsAction(2026,'Fictional copy of last year\'s branches'))).result);
  ok((await measure('saveBranchRatingRowsAction','add one branch',()=>saveBranchRatingRowsAction(2026,[{id:null,revision:null,code:'IPH',name:'Fictional Ipoh',companyId:branchCompany,
   systemLabelId:null,rating:'ME',suppliedByPersonId:null,note:null,archive:false}],'Fictional branch rating from the PBP'))).result);
  const ratingCsv=['YER Branch code,YER Branch name,Company,Rating,Note',`IPH,Fictional Ipoh,${branchCompany},AE,`,
   ...Array.from({length:200},(_,i)=>`F${i},Fictional branch ${i},${branchCompany},${i%2?'ME':''},`)].join('\n');
  const ratingPreview=ok((await measure('previewBranchRatingUploadAction','201 rows',()=>previewBranchRatingUploadAction(2026,ratingCsv))).result);
  expect([ratingPreview.add.length,ratingPreview.update.length,ratingPreview.rejected.length]).toEqual([200,1,0]);
  expect(ok((await measure('saveBranchRatingUploadAction','201 rows',()=>saveBranchRatingUploadAction(2026,ratingCsv,'Fictional branch list from the PBP'))).result)).toMatchObject({changed:201});
  await measure('matricesBranchTab','201 branches',()=>serverTreeSnapshot(createElement(MatricesPage,{searchParams:Promise.resolve({year:'2026',tab:'branch'})})));
  const [{id:ipoh}]=await owner.db.execute<{id:string}>(sql`select id from reward_branch_rating where tenant_id=${b.tenantId}::uuid and reward_year=2026 and code='IPH'`);
  const staffRows=await owner.db.execute<{employment_id:string;employee_code:string;company_id:string}>(sql`select x.employment_id,m.employee_code,m.company_id from reward_entry x join employment m on m.id=x.employment_id
   join reward_unit u on u.id=x.unit_id where u.cycle_id=${bigCycle}::uuid order by m.employee_code`);
  const inBranch=staffRows.filter(r=>r.company_id===branchCompany);
  expect(inBranch.length).toBeGreaterThan(1);
  const saved=(await measure('saveYerRowAction','one person',()=>saveYerRowAction(form({back:'/admin/rewards/data-centre?tab=up',year:'2026',employmentId:inBranch[0].employment_id,branchId:ipoh,segment:'Sales'})))).result;
  expect(JSON.stringify(saved)).toContain('toast=');expect(JSON.stringify(saved)).not.toContain('error=');
  expect((await owner.db.execute(sql`select 1 from reward_yer_branch where employment_id=${inBranch[0].employment_id}::uuid and reward_year=2026 and branch_rating_id=${ipoh}::uuid`)).length).toBe(1);
  // Every 2026 person in one file: the people outside the branch-factor company are rejected, all in one read.
  const yerCsv=['Employee ID,Name,Company,HR branch,YER Branch,Bonus segment',...staffRows.map(r=>`${r.employee_code},Fictional,,,IPH · Fictional Ipoh,Non-sales`)].join('\n');
  const yerPreview=ok((await measure('previewYerUploadAction',`${staffRows.length} rows`,()=>previewYerUploadAction(2026,yerCsv))).result);
  expect(yerPreview.add.length+yerPreview.update.length).toBe(inBranch.length);
  expect(yerPreview.rejected.length).toBe(staffRows.length-inBranch.length);
  expect(ok((await measure('saveYerUploadAction',`${staffRows.length} rows`,()=>saveYerUploadAction(2026,yerCsv,''))).result)).toMatchObject({added:inBranch.length-1,updated:1});
  await measure('copyYerAction','nothing to copy',()=>copyYerAction(form({back:'/admin/rewards/data-centre?tab=up',year:'2026',reason:''})));
  await measure('setsPage','YER Branch assigned',()=>serverTreeSnapshot(createElement(DataCentrePage,{searchParams:Promise.resolve({tab:'up',cycle:bigCycle})})));
  // 182c7136: once the 2026 data is final, What changed with the correction preview of one review, and its apply (a
  // stale preview token is refused after the same reads).
  await owner.db.execute(sql`insert into reward_year_data(tenant_id,year,state,final_as_of,final_at) values(${b.tenantId}::uuid,2026,'final','2026-12-31',now())
   on conflict(tenant_id,year) do update set state='final',final_as_of='2026-12-31',final_at=now()`);
  await measure('changesPage','with a correction preview',()=>serverTreeSnapshot(createElement(DataCentrePage,{searchParams:Promise.resolve({tab:'changes',cycle:bigCycle,panel:'correct',unit:firstEntry.unitId})})));
  const [unitRev]=await owner.db.execute<{revision:number}>(sql`select revision from reward_unit where id=${firstEntry.unitId}::uuid`);
  await measure('applyDataCorrectionAction','stale preview',()=>applyDataCorrectionAction(form({back:'/admin/rewards/data-centre?tab=changes',unitId:firstEntry.unitId,revision:String(unitRev.revision),
   digest:'0'.repeat(64),reason:'Fictional late correction of a record'})));
 },300_000);
});
