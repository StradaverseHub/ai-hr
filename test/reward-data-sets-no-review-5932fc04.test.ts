/** Board 5932fc04 plan revision 2 — Rewards › Data Centre with no annual review running (migration 9070). Real database
 *  fixtures, fictional people only. The installation's only annual review is withdrawn, as on staging on 7 December:
 *  - the Data check read is still NULL (the cause: app.reward_data_check needs a live annual review), but the Data sets
 *    read (app.reward_data_sets) admits Group Rewards for this year and the 2 previous years, clamping anything else;
 *  - the salary structure uploads, saves and versions for a reward year with no review, through the existing writers;
 *  - a PBP's access is unchanged: nothing while the review is withdrawn, their own Data check once it is live again, and
 *    never the Data sets read; an employee with no Rewards role gets neither;
 *  - the page renders the three tabs (Data sets, Data check, IR / ER cases): Data sets with the year selector and the
 *    salary structure, and Data check with "No annual review is running for [year]" and the create-review link. */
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
vi.mock('next/navigation',async importOriginal=>({...await importOriginal<typeof import('next/navigation')>(),
 redirect:vi.fn((url:string)=>{throw Object.assign(new Error(`NEXT_REDIRECT ${url}`),{digest:`NEXT_REDIRECT;replace;${url}`});}),
 notFound:vi.fn(()=>{throw Object.assign(new Error('NEXT_NOT_FOUND'),{digest:'NEXT_HTTP_ERROR_FALLBACK;404'});})}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));

import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {hireEmployee} from '../core/org';
import {todayInKualaLumpur} from '../lib/hr-date';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {defaultPolicy,emptyFacts,emptyRecommendation} from '../packs/rewards/model';
import {rewardCycleDataCheck,rewardDataCentre} from '../packs/rewards/data-check';
import {rewardMatricesView,uploadRewardSalaryStructure} from '../packs/rewards/libraries';
import DataCentrePage from '../app/admin/rewards/data-centre/page';
import {serverTreeSnapshot} from './helpers/server-tree-snapshot';

type Actor={userId:string;personId:string;employmentId:string;ctx:SessionContext};
let b:Base,gr:Actor,pbp:Actor,outsider:Actor,unitId:string,companyB:string;
// Derived through the repository's HR date owner, not the machine clock.
const thisYear=Number(todayInKualaLumpur().slice(0,4));
const raw=<T,>(fn:(tx:Parameters<Parameters<typeof owner.db.transaction>[0]>[0])=>Promise<T>)=>owner.db.transaction(async tx=>{
 await tx.execute(sql`set local session_replication_role=replica`);await tx.execute(sql`select set_config('app.tenant_id',${b.tenantId},true)`);return fn(tx);});
async function actor(name:string):Promise<Actor>{
 const hired=await hireEmployee(adminCtx(b),{person:{fullName:name,primaryEmail:randomUUID()+'@data-sets.test'},companyId:b.companyId,departmentId:b.deptA,costCenterId:b.costCenterId,
  employmentType:'full_time',employeeCode:'DS-'+randomUUID().slice(0,8),hiredOn:'2024-01-01'});
 const userId=await createAppUser(b.tenantId,hired.personId,'employee');
 return{userId,personId:hired.personId,employmentId:hired.employmentId,ctx:{...adminCtx(b),userId,personId:hired.personId,roles:['employee'],grants:[{role:'employee',companyId:null}]}};
}
const setStatus=(status:'withdrawn'|'draft')=>raw(tx=>tx.execute(sql`update reward_unit set status=${status} where id=${unitId}::uuid`));
const render=(session:SessionContext,sp:Record<string,string>)=>{state.session=session;return serverTreeSnapshot(createElement(DataCentrePage,{searchParams:Promise.resolve(sp)})).then(tree=>JSON.stringify(tree));};

beforeAll(migrateTestDb);afterAll(closeAll);
beforeAll(async()=>{
 await resetDb();b=await seedBase();await setModule(b.tenantId,'rewards','active');
 gr=await actor('Fictional Group Rewards lead');pbp=await actor('Fictional PBP');outsider=await actor('Fictional employee');
 const staff=[await actor('Fictional Nadia One'),await actor('Fictional Kumar Two')];
 await raw(async tx=>{
  await tx.execute(sql`insert into reward_setup_grant(tenant_id,user_id,role,valid_from,created_by,reason) values(${b.tenantId}::uuid,${gr.userId}::uuid,'gr','2000-01-01',${b.adminUserId}::uuid,'Fictional whole-group Group Rewards editor')`);
  // The whole-group Group Rewards role on Access › Users (reward_group_role_grant), which also opens IR / ER cases.
  await tx.execute(sql`insert into reward_group_role_grant(tenant_id,user_id,role,active,revision) values(${b.tenantId}::uuid,${gr.userId}::uuid,'gr',true,1)`);
  const [company]=await tx.insert(schema.company).values({tenantId:b.tenantId,legalName:'Fictional Data Sets Sdn Bhd'}).returning();companyB=company.id;
  const [bu]=await tx.insert(schema.businessUnit).values({tenantId:b.tenantId,companyId:b.companyId,code:'DS-A',name:'Fictional data sets unit'}).returning();
  const [cycle]=await tx.insert(schema.rewardCycle).values({tenantId:b.tenantId,name:`Fictional ${thisYear} annual`,year:thisYear,createdBy:gr.userId}).returning();
  const [unit]=await tx.insert(schema.rewardUnit).values({tenantId:b.tenantId,cycleId:cycle.id,companyId:b.companyId,businessUnitId:bu.id,policy:defaultPolicy(thisYear),
   snapshotDate:`${thisYear}-10-31`,createdBy:gr.userId}).returning({id:schema.rewardUnit.id});unitId=unit.id;
  // A review already open to its PBP (a legacy release), so the PBP's Data check has rows while it is live.
  await tx.execute(sql`update reward_unit set preparation_required=false where id=${unitId}::uuid`);
  await tx.insert(schema.rewardMember).values([{unitId,userId:gr.userId,role:'gr' as const},{unitId,userId:pbp.userId,role:'pbp' as const}].map(m=>({tenantId:b.tenantId,...m})));
  await tx.insert(schema.rewardEntry).values(staff.map((s,i)=>({tenantId:b.tenantId,unitId,employmentId:s.employmentId,
   source:{employmentId:s.employmentId,personId:s.personId,compensationId:randomUUID(),employeeCode:'DS',name:`Fictional person ${i}`,grade:'12',gradeId:null,basicCents:450000,currency:'MYR',
    payMode:'monthly',hiredOn:'2024-01-01',confirmedOn:'2024-04-01',notice:false,lastPayChange:null,confirmationPayChange:false,performanceReviewId:null,performanceRating:null} as never,
   // One person rated, one not: the independent expectation for the ratings count.
   facts:{...emptyFacts(),...(i===0?{talent:'STAR' as const,performance:'ME' as const}:{}),reviewed:true,confidentiality:'standard' as const},recommendation:emptyRecommendation()})));
 });
 // The installation's only annual review is withdrawn (cancelled), as on staging on 7 December 2026.
 await setStatus('withdrawn');
},240_000);

describe('5932fc04 rev 2: Data Centre with only a withdrawn annual review',()=>{
 it('keeps the Data check empty but admits Group Rewards to the year-scoped Data sets read',async()=>{
  expect(await rewardCycleDataCheck(gr.ctx)).toBeNull();
  const {check,sets}=await rewardDataCentre(gr.ctx);
  expect(check).toBeNull();
  expect(sets).toEqual({year:thisYear,years:[thisYear,thisYear-1,thisYear-2],canAct:true,erCases:true,reviews:0,companies:0,people:0,rated:0});
 });
 it('reads this year and the 2 previous years, and clamps any other year to this year',async()=>{
  for(const [asked,expected] of [[thisYear-1,thisYear-1],[thisYear-2,thisYear-2],[thisYear-3,thisYear],[thisYear+1,thisYear],[null,thisYear]] as const)
   expect((await rewardDataCentre(gr.ctx,{year:asked}))?.sets?.year,String(asked)).toBe(expected);
 });
 it('uploads and versions the salary structure for a reward year with no review',async()=>{
  const csv=(min:string)=>['BU or company (blank = group),Job Grade,Range Minimum (RM),Range Midpoint (RM),Range Maximum (RM)',`Fictional Data Sets Sdn Bhd,JG 12,${min},4100,5200`].join('\n');
  const first=await uploadRewardSalaryStructure(gr.ctx,{year:thisYear,csv:csv('3100'),reason:'Fictional agreed company range before the review'});
  expect(first).toMatchObject({saved:true,overrides:1});
  const second=await uploadRewardSalaryStructure(gr.ctx,{year:thisYear,csv:csv('3200'),reason:'Fictional corrected company range before the review'});
  expect(second).toMatchObject({saved:true,overrides:1});
  const view=(await rewardMatricesView(gr.ctx,thisYear))!;
  const override=view.overrides.find(o=>o.scopeKind==='company'&&o.scopeId===companyB)!;
  expect(override.data?.rows['12']).toEqual({minimumCents:320000,midpointCents:410000,maximumCents:520000});
  expect(override.revision).toBe(2);
  // The previous year's structure is a separate version line; nothing was written to it.
  expect((await rewardMatricesView(gr.ctx,thisYear-1))!.overrides).toEqual([]);
  const [versions]=await owner.db.execute<{n:number}>(sql`select count(*)::int as n from reward_matrix_version where tenant_id=${b.tenantId}::uuid and kind='salary_override' and year=${thisYear}`);
  expect(versions.n).toBe(2);
 });
 it('leaves PBP access unchanged and gives an employee with no Rewards role nothing',async()=>{
  expect(await rewardDataCentre(pbp.ctx)).toEqual({check:null,sets:null});
  expect(await rewardDataCentre(outsider.ctx)).toEqual({check:null,sets:null});
  await setStatus('draft');
  try{
   const asPbp=await rewardDataCentre(pbp.ctx);
   expect(asPbp.sets).toBeNull();
   expect(asPbp.check?.canAct).toBe(false);
   expect(asPbp.check?.rows.map(r=>r.name).sort()).toEqual(['Fictional person 0','Fictional person 1']);
   const asGr=await rewardDataCentre(gr.ctx);
   expect(asGr.check?.cycleId).toBeTruthy();
   expect(asGr.sets).toMatchObject({year:thisYear,reviews:1,companies:1,people:2,rated:1});
   expect(await rewardDataCentre(outsider.ctx)).toEqual({check:null,sets:null});
  }finally{await setStatus('withdrawn');}
 });
 it('renders Data sets, Data check and IR / ER cases with no review running',async()=>{
  const sets=await render(gr.ctx,{});
  for(const tab of ['rewardDataCentre.tabs.sets','rewardDataCentre.tabs.check','rewardDataCentre.tabs.cases'])expect(sets,tab).toContain(tab);
  expect(sets).not.toContain('rewardDataCentre.tabs.changes');
  expect(sets).not.toContain('rewardDataCentre.noAccess');
  // The year selector (this year and the 2 previous years) and the salary structure upload for that year.
  expect(sets).toContain('dc-year');
  for(const y of [thisYear,thisYear-1,thisYear-2])expect(sets).toContain(`"value":"${y}"`);
  expect(sets).toContain('rewardDataCentre.structure.title');
  expect(sets).toContain('rewardDataCentre.structure.upload');
  expect(sets).toContain(`rewardDataCentre.sets.ratings.noReview{\\"year\\":${thisYear}}`);
  const previous=await render(gr.ctx,{tab:'up',year:String(thisYear-1)});
  expect(previous).toContain(`template?format=xlsx&year=${thisYear-1}`);
  const check=await render(gr.ctx,{tab:'check'});
  expect(check).toContain(`rewardDataCentre.noReview.title{\\"year\\":${thisYear}}`);
  expect(check).toContain(`/admin/rewards/review-plans?year=${thisYear}`);
  const cases=await render(gr.ctx,{tab:'cases'});
  expect(cases).toContain('rewardDataCentre.tabs.sets');
  expect(cases).toContain('rewardDataCentre.tabs.check');
  // A PBP with only a withdrawn review still has no Data Centre, as before.
  expect(await render(pbp.ctx,{})).toContain('rewardDataCentre.noAccess');
 },120_000);
});
