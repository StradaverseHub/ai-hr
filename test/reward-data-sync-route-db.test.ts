/** Board fc1ce5ce (migration 8860) — Team Review's Employee Core sync, the Refresh button and the 31 December cut-off,
 * on a real database with fictional people.
 *
 * Three annual reviews of the current reward year: company A's is still being prepared, company B's is released to its
 * Company CEO (a recommendation entered for B0) and company C's is with Group Rewards. After grade changes, a deleted
 * (voided) employment record and nothing else in Employee Core:
 *  - the nightly run updates the reviews at draft (and with the BU CEO) and never one past the BU CEO; a person whose
 *    grade changed after a recommendation is marked for a check (DATA-06), and the record HR deleted leaves the review
 *    with reason "deleted"; every checked review keeps its last check (headcounts for readiness D01);
 *  - "Refresh data" is open to anyone who can view the review, only at draft or the BU CEO, is "already up to date"
 *    within 10 minutes of the last check, keeps one open request per review, and is run by the worker (never in the
 *    request) for that review only, recorded under the person who asked;
 *  - the CTRO corrects a review past the BU CEO with a reason before the final data (as at today); a reason is required
 *    and others are refused;
 *  - the reviewer keeps the recommendation after checking the change ("Checked – keep"); others cannot;
 *  - the application role cannot read the request or check tables, and every reader stays inside its tenant.
 * All names are invented; no pay value is asserted or printed. */
import {randomUUID} from 'node:crypto';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {eq,sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {hireEmployee} from '../core/org';
import {setCompensation} from '../core/comp';
import {runBulkJobTick} from '../core/bulk-job-worker';
import {rewardDataSyncJobHandler} from '../packs/rewards/data-sync-job';
import {applyRewardDataCorrection,confirmRewardDataChange,previewRewardDataCorrection,requestRewardDataRefresh,rewardDataRefreshStatus} from '../packs/rewards/service';
import {rewardReviewSyncLine} from '../packs/rewards/data-sync-model';
import {rewardDataChangeUnchecked,type RewardFacts} from '../packs/rewards/model';
import {pgSqlState} from '../lib/db-error';
import {todayInKualaLumpur} from '../lib/hr-date';
import {createApprovedRewardUnit,createPreparingRewardUnit} from './rewards-setup-fixture';
import {adminCtx,closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {createDatabaseHrDay} from './helpers/database-hr-day';

const today=todayInKualaLumpur(),year=Number(today.slice(0,4));
// The correction's as_of is PostgreSQL's own day when it applies, after a preview that reads the Node day: a case runs on
// one database HR day (test/helpers/database-hr-day.ts; the fixture is shared, so no fixture hook runs after the fence).
const hrDay=createDatabaseHrDay({pinNode:false,longestCaseMs:300_000,fixtureHooks:0});
let caseDay:string;
beforeEach(async context=>{caseDay=await hrDay.pin(context);},hrDay.hookTimeoutMs);afterEach(()=>hrDay.release());
const kl=(day:string,time='02:30')=>`${day}T${time}:00+08:00`;
type Key='A'|'B'|'C';
let b:Base,admin:SessionContext,gr:SessionContext,ctro:SessionContext,grSeatB:SessionContext,outsider:SessionContext,grade13:string,cycleId:string;
const units:Record<Key,string>={A:'',B:'',C:''},staff:Record<Key,string[]>={A:[],B:[],C:[]};

async function admit(at:string):Promise<string|null>{
 return owner.client.begin(async tx=>{await tx`select set_config('app.user_id','',true)`;return (await tx<{id:string|null}[]>`select app.reward_data_sync_admit(${at}::timestamptz) as id`)[0].id;});
}
async function finish(job:string){
 for(let n=0;n<200;n++){
  const [row]=await owner.client<{state:string;error:string|null}[]>`select state,error from bulk_job where id=${job}::uuid`;
  if(row.state==='failed')throw new Error(`Rewards data sync failed: ${row.error}`);
  if(row.state==='completed')return;
  if(!await runBulkJobTick(owner.client,{handlers:[rewardDataSyncJobHandler]}))await new Promise(resolve=>setTimeout(resolve,20));
 }
 throw new Error('Rewards data sync did not finish');
}
const run=async(job:string)=>(await owner.client<{id:string;mode:string;as_of:string;state:string;changed_reviews:number;unit_id:string|null;requested_by:string|null;actor_kind:string}[]>`
 select id,mode,as_of::text,state,changed_reviews,unit_id::text,requested_by::text,actor_kind from reward_data_sync_run where job_id=${job}::uuid`)[0];
const unitRow=async(id:string)=>(await owner.client<{revision:number;snapshot:string;status:string}[]>`select revision,snapshot_date::text as snapshot,status from reward_unit where id=${id}::uuid`)[0];
const entry=async(unit:string,employment:string)=>(await owner.client<{id:string;source:Record<string,unknown>;facts:RewardFacts}[]>`select id,source,facts from reward_entry where unit_id=${unit}::uuid and employment_id=${employment}::uuid`)[0];
const check=async(unit:string)=>(await owner.client<{mode:string;outcome:string;roster_count:number|null;review_count:number}[]>`select mode,outcome,roster_count,review_count from reward_unit_data_check where unit_id=${unit}::uuid`)[0];
const code=async(fn:()=>Promise<unknown>)=>{try{await fn();return 'ok';}catch(error){return pgSqlState(error)??String((error as Error).message??error);}};
const olderCheck=(unit:string)=>owner.client`update reward_unit_data_check set checked_at=now()-interval '1 hour' where unit_id=${unit}::uuid`;
const setStatus=(unit:string,status:string)=>owner.db.transaction(async tx=>{await tx.execute(sql`set local session_replication_role=replica`);await tx.execute(sql`update reward_unit set status=${status} where id=${unit}::uuid`);});

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();await setModule(b.tenantId,'rewards','active');admin=await entitledCtx(b);
 const [g12]=await owner.db.insert(schema.jobGrade).values({tenantId:b.tenantId,code:'12',name:'Fictional grade 12'}).returning();
 const [g13]=await owner.db.insert(schema.jobGrade).values({tenantId:b.tenantId,code:'13',name:'Fictional grade 13'}).returning();grade13=g13.id;
 const companies={} as Record<Key,{companyId:string;departmentId:string;businessUnitId:string}>;
 for(const key of ['A','B','C'] as const){
  let companyId=b.companyId,departmentId=b.deptA;
  if(key!=='A'){const [c]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:`Fictional Route Company ${key}`}).returning();companyId=c.id;
   const [d]=await owner.db.insert(schema.department).values({tenantId:b.tenantId,companyId,name:`Fictional route department ${key}`}).returning();departmentId=d.id;}
  else await owner.db.update(schema.company).set({legalName:'Fictional Route Company A'}).where(eq(schema.company.id,companyId));
  const [bu]=await owner.db.insert(schema.businessUnit).values({tenantId:b.tenantId,companyId,code:`ROUTE-${key}`,name:`Fictional route unit ${key}`,label:`Fictional route unit ${key}`}).returning();
  companies[key]={companyId,departmentId,businessUnitId:bu.id};
 }
 for(const key of ['A','B','C'] as const)for(let i=0;i<2;i++){
  const c=companies[key];
  const h=await hireEmployee(admin,{person:{fullName:`Fictional route employee ${key}${i}`,primaryEmail:`${randomUUID()}@reward-route.test`},companyId:c.companyId,departmentId:c.departmentId,businessUnitId:c.businessUnitId,
   employmentType:'full_time',hiredOn:`${year-2}-01-01`});
  await owner.db.update(schema.employment).set({gradeId:g12.id,confirmationDate:`${year-2}-04-01`}).where(eq(schema.employment.id,h.employmentId));
  await setCompensation(admin,{employmentId:h.employmentId,basicSalary:5000,effectiveFrom:`${year-2}-01-01`});
  staff[key].push(h.employmentId);
 }
 const targets=(['A','B','C'] as const).map(k=>({companyId:companies[k].companyId,businessUnitId:companies[k].businessUnitId}));
 units.A=await createPreparingRewardUnit(admin,{name:`Fictional Route Cycle ${year}`,year,companyId:companies.A.companyId,businessUnitId:companies.A.businessUnitId,snapshotDate:today},undefined,targets);
 const [a]=await owner.db.select({version:schema.rewardUnit.policyGroupVersionId,cycleId:schema.rewardUnit.cycleId}).from(schema.rewardUnit).where(eq(schema.rewardUnit.id,units.A));cycleId=a.cycleId;
 for(const key of ['B','C'] as const)units[key]=await createApprovedRewardUnit(admin,{name:`Fictional Route Cycle ${year}`,year,companyId:companies[key].companyId,businessUnitId:companies[key].businessUnitId,snapshotDate:today,sharedPolicyVersionId:a.version!});
 await setStatus(units.C,'gr');
 // B0 has a recommendation entered before Employee Core changes.
 await owner.client`update reward_entry set recommendation=jsonb_set(recommendation,'{meritBp}','300'::jsonb) where unit_id=${units.B}::uuid and employment_id=${staff.B[0]}::uuid`;
 // Employee Core moves on: A0, B0 and C0 are promoted; HR deletes A1's employment record (an import void).
 for(const key of ['A','B','C'] as const)await owner.db.update(schema.employment).set({gradeId:g13.id}).where(eq(schema.employment.id,staff[key][0]));
 await owner.db.execute(sql`update employment set voided_at=now(),voided_by=${b.adminUserId}::uuid,void_reason='Fictional import void',voided_import_attempt_id=${randomUUID()}::uuid,voided_employee_code=employee_code,employee_code=null where id=${staff.A[1]}::uuid and tenant_id=${b.tenantId}::uuid`);
 // People outside every review: the whole-group Group Rewards lead, C's CTRO and an employee with no Rewards role.
 const [hq]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'Fictional Route Holding'}).returning();
 const [hqDept]=await owner.db.insert(schema.department).values({tenantId:b.tenantId,companyId:hq.id,name:'Fictional route rewards team'}).returning();
 const person=async(label:string)=>{
  const h=await hireEmployee(admin,{person:{fullName:`Fictional route ${label}`,primaryEmail:`${randomUUID()}@reward-route.test`},companyId:hq.id,departmentId:hqDept.id,employmentType:'full_time',hiredOn:`${year-3}-01-01`});
  const userId=await createAppUser(b.tenantId,h.personId,'employee');
  return {...adminCtx(b),userId,personId:h.personId,roles:['employee'],grants:[{role:'employee',companyId:null}]} as SessionContext;
 };
 gr=await person('Group Rewards lead');ctro=await person('CTRO');grSeatB=await person('Group Rewards reviewer of B');outsider=await person('employee');
 await owner.db.execute(sql`insert into reward_setup_grant(tenant_id,user_id,role,valid_from,created_by,reason) values(${b.tenantId}::uuid,${gr.userId}::uuid,'gr','2000-01-01',${b.adminUserId}::uuid,'Fictional whole-group Group Rewards editor')`);
 await owner.db.execute(sql`insert into reward_group_role_grant(tenant_id,user_id,role,active,revision) values(${b.tenantId}::uuid,${gr.userId}::uuid,'gr',true,1)`);
 await owner.db.execute(sql`insert into reward_member(tenant_id,unit_id,user_id,role) values(${b.tenantId}::uuid,${units.C}::uuid,${ctro.userId}::uuid,'ctro')`);
 // B's own Group Rewards seat (a reviewer of this review only, not whole-group Group Rewards).
 await owner.db.execute(sql`insert into reward_member(tenant_id,unit_id,user_id,role) values(${b.tenantId}::uuid,${units.B}::uuid,${grSeatB.userId}::uuid,'gr')`);
},600_000);
afterAll(closeAll);

describe('Team Review Employee Core sync, Refresh and the 31 December cut-off (fc1ce5ce)',()=>{
 it('updates reviews at draft each night, never one past the BU CEO, marks checks and records the deleted record',async()=>{
  const beforeC=await unitRow(units.C),recommendedFacts=(await entry(units.B,staff.B[0])).facts;
  expect(beforeC.status).toBe('gr');
  const job=await admit(kl(today));expect(job).toBeTruthy();
  await finish(job!);
  expect(await run(job!)).toMatchObject({mode:'nightly',as_of:today,state:'done',changed_reviews:2,actor_kind:'system'});
  // A (being prepared): the promotion is applied and the deleted record leaves with reason "deleted".
  expect((await entry(units.A,staff.A[0])).source).toMatchObject({grade:'13',gradeId:grade13});
  expect((await entry(units.A,staff.A[1])).source).toMatchObject({leftReason:'deleted',leftOn:today});
  // B (released, at draft): the new source with the earlier facts, marked "Data changed since recommendation".
  const changed=await entry(units.B,staff.B[0]);
  expect(changed.source).toMatchObject({grade:'13'});
  const {dataUpdate,...kept}=changed.facts;
  expect(dataUpdate).toMatchObject({categories:['grade'],recommended:true});
  expect(rewardDataChangeUnchecked(changed.facts)).toBe(true);
  const {dataUpdate:_was,...keptBefore}=recommendedFacts;void _was;
  expect(kept).toEqual(keptBefore);
  // The second person of B had no recommendation: nothing to check.
  expect(rewardDataChangeUnchecked((await entry(units.B,staff.B[1])).facts)).toBe(false);
  // C (with Group Rewards) is untouched and has no check.
  expect(await unitRow(units.C)).toEqual(beforeC);
  expect(await check(units.C)).toBeUndefined();
  // The checked reviews keep their last check with matching headcounts (the deleted person counts for neither).
  expect(await check(units.A)).toEqual({mode:'nightly',outcome:'applied',roster_count:1,review_count:1});
  expect(await check(units.B)).toEqual({mode:'nightly',outcome:'applied',roster_count:2,review_count:2});
  // Readiness D01: C has never been checked against Employee Core.
  const [d01]=await withTenant(gr,tx=>tx.execute<{v:{d01:number;d01Total:number}}>(sql`select app.reward_cycle_headcount_check(${cycleId}::uuid) as v`));
  expect(d01.v).toEqual({d01:1,d01Total:3});
  // Without the readiness authority the count is empty.
  const [none]=await withTenant(outsider,tx=>tx.execute<{v:{d01:number;d01Total:number}}>(sql`select app.reward_cycle_headcount_check(${cycleId}::uuid) as v`));
  expect(none.v).toEqual({d01:0,d01Total:0});
 },300_000);

 it('lets the reviewer keep a recommendation after checking the change, and nobody else',async()=>{
  const target=await entry(units.B,staff.B[0]),before=await unitRow(units.B);
  await expect(confirmRewardDataChange(outsider,units.B,before.revision,target.id)).rejects.toThrow();
  await expect(confirmRewardDataChange(grSeatB,units.B,before.revision,(await entry(units.B,staff.B[1])).id)).rejects.toThrow(/no data change to check/);
  await expect(confirmRewardDataChange(grSeatB,units.B,before.revision+5,target.id)).rejects.toThrow();
  // Whole-group Group Rewards does not edit a draft's figures (its write policy): refused, nothing written.
  await expect(confirmRewardDataChange(gr,units.B,before.revision,target.id)).rejects.toThrow(/Only the reviewer at this step/);
  expect(await unitRow(units.B)).toEqual(before);
  const done=await confirmRewardDataChange(grSeatB,units.B,before.revision,target.id);
  expect(done.revision).toBe(before.revision+1);
  const after=await entry(units.B,staff.B[0]);
  expect(after.facts.dataUpdate).toMatchObject({checkedHow:'kept',checkedBy:grSeatB.userId});
  expect(rewardDataChangeUnchecked(after.facts)).toBe(false);
  expect(await owner.client`select 1 from domain_event where aggregate_id=${units.B}::uuid and event_type='reward-unit.data-change-checked'`).toHaveLength(1);
  // Checked once: there is nothing left to check.
  await expect(confirmRewardDataChange(grSeatB,units.B,done.revision,target.id)).rejects.toThrow(/no data change to check/);
 },120_000);

 it('takes "Refresh data" only for a viewer of a review at draft or the BU CEO, one open request per review',async()=>{
  // Not a viewer, or a review past the BU CEO: refused.
  await expect(requestRewardDataRefresh(outsider,units.B)).rejects.toThrow();
  await expect(requestRewardDataRefresh(gr,units.C)).rejects.toThrow(/past the BU CEO/);
  // Checked by the nightly run moments ago: already up to date, nothing queued.
  expect(await requestRewardDataRefresh(gr,units.B)).toMatchObject({state:'fresh'});
  expect(await owner.client`select 1 from reward_data_sync_request where unit_id=${units.B}::uuid`).toHaveLength(0);
  await olderCheck(units.B);
  const first=await requestRewardDataRefresh(gr,units.B);
  expect(first).toMatchObject({state:'pending'});
  expect(await requestRewardDataRefresh(gr,units.B)).toEqual(first);
  expect(await owner.client`select 1 from reward_data_sync_request where unit_id=${units.B}::uuid`).toHaveLength(1);
  // The sync line shows the update as on its way, with the request action for this viewer.
  const state=await rewardDataRefreshStatus(gr,units.B);
  expect(state).toMatchObject({year,yearState:'provisional',inScope:true,request:{state:'pending'}});
  expect(rewardReviewSyncLine(state)).toMatchObject({status:'provisional',refresh:'request',busy:true,failed:false});
  // Someone who cannot view the review reads nothing (no row, or the Rewards refusal).
  expect(await rewardDataRefreshStatus(outsider,units.B).catch(()=>null)).toBeNull();
  // The application role cannot read or write the request and check tables.
  expect(await code(()=>withTenant(admin,tx=>tx.execute(sql`select id from reward_data_sync_request limit 1`)))).toBe('42501');
  expect(await code(()=>withTenant(admin,tx=>tx.execute(sql`select unit_id from reward_unit_data_check limit 1`)))).toBe('42501');
  expect(await code(()=>withTenant(admin,tx=>tx.execute(sql`insert into reward_data_sync_request(tenant_id,unit_id,cycle_id,year,requested_by) values(${b.tenantId}::uuid,${units.A}::uuid,${cycleId}::uuid,${year},${gr.userId}::uuid)`)))).toBe('42501');
 });

 it('runs the requested update in the worker for that review only, at any hour, recorded under the person who asked',async()=>{
  // Employee Core changes again: B1 is promoted and someone joins A (nobody asked for A, so it waits for the night).
  await owner.db.update(schema.employment).set({gradeId:grade13}).where(eq(schema.employment.id,staff.B[1]));
  const beforeA=await unitRow(units.A),beforeB=await unitRow(units.B);
  await hireEmployee(admin,{person:{fullName:'Fictional route joiner A',primaryEmail:`${randomUUID()}@reward-route.test`},companyId:b.companyId,departmentId:b.deptA,
   businessUnitId:(await owner.client<{business_unit_id:string}[]>`select business_unit_id from reward_unit where id=${units.A}::uuid`)[0].business_unit_id,employmentType:'full_time',hiredOn:`${year-1}-01-01`});
  // Before 02:00 no nightly run is admitted, but a request is.
  const job=await admit(kl(today,'01:00'));expect(job).toBeTruthy();
  expect(await owner.client`select state from reward_data_sync_request where unit_id=${units.B}::uuid`).toEqual([{state:'running'}]);
  expect(await admit(kl(today,'01:01'))).toBeNull();
  await finish(job!);
  expect(await run(job!)).toMatchObject({mode:'request',as_of:today,state:'done',changed_reviews:1,unit_id:units.B,requested_by:gr.userId,actor_kind:'system'});
  expect((await entry(units.B,staff.B[1])).source).toMatchObject({grade:'13'});
  expect((await unitRow(units.B)).revision).toBe(beforeB.revision+1);
  expect(await unitRow(units.A)).toEqual(beforeA);
  expect(await owner.client`select state from reward_data_sync_request where unit_id=${units.B}::uuid`).toEqual([{state:'done'}]);
  const [activity]=await owner.client<{actor_kind:string;actor_id:string;subject_unit_id:string;reason:string}[]>`select actor_kind,actor_id::text,subject_unit_id::text,reason from reward_config_change where tenant_id=${b.tenantId}::uuid and action='data-request'`;
  expect(activity).toMatchObject({actor_kind:'user',actor_id:gr.userId,subject_unit_id:units.B});
  expect(activity.reason).toContain(today);
  expect(await check(units.B)).toMatchObject({mode:'request',outcome:'applied'});
  // The request is not the night's run: the status line of the Data Centre still reads the nightly run.
  const [s]=await withTenant(admin,tx=>tx.execute<{v:{lastSynced:{mode:string}}}>(sql`select app.reward_data_sync_status(${cycleId}::uuid) as v`));
  expect(s.v.lastSynced).toMatchObject({mode:'nightly'});
  const line=rewardReviewSyncLine(await rewardDataRefreshStatus(gr,units.B));
  expect(line).toMatchObject({busy:false,failed:false,refresh:'request',asOf:today});
 },300_000);

 it('lets the CTRO correct a review past the BU CEO with a reason before the final data, and refuses others',async()=>{
  const before=await unitRow(units.C);
  // The outsider and a reasonless correction are refused by the owner function itself.
  expect(await code(()=>withTenant(outsider,tx=>tx.execute(sql`select app.reward_data_correction_begin(${units.C}::uuid,'Fictional reason for a correction')`)))).toBe('42501');
  await expect(previewRewardDataCorrection(outsider,units.C)).rejects.toThrow(/Only Group Rewards, the CTRO or HR Admin/);
  expect(await code(()=>withTenant(ctro,tx=>tx.execute(sql`select app.reward_data_correction_begin(${units.C}::uuid,'')`)))).toBe('22023');
  // The CTRO's sync line offers the correction, not a request.
  expect(rewardReviewSyncLine(await rewardDataRefreshStatus(ctro,units.C))).toMatchObject({refresh:'correct',busy:false});
  const preview=await previewRewardDataCorrection(ctro,units.C);
  expect(preview).toMatchObject({stage:'route',asOf:caseDay,counts:expect.objectContaining({grade:1})});
  await expect(applyRewardDataCorrection(ctro,units.C,before.revision,preview.digest,'short')).rejects.toThrow(/at least 10 characters/);
  const result=await applyRewardDataCorrection(ctro,units.C,before.revision,preview.digest,'Fictional promotion recorded late in Employee Core');
  expect(result).toMatchObject({stage:'route',applied:true,changed:1});
  expect((await entry(units.C,staff.C[0])).source).toMatchObject({grade:'13'});
  expect(await unitRow(units.C)).toMatchObject({revision:before.revision+1,status:'gr'});
  const [correction]=await owner.client<{actor_kind:string;actor_id:string;as_of:string}[]>`select actor_kind,actor_id::text,as_of::text from reward_data_sync_run where mode='correction' and unit_id=${units.C}::uuid`;
  expect(correction).toEqual({actor_kind:'user',actor_id:ctro.userId,as_of:caseDay});
  // Readiness D01: every review is now checked with matching headcounts.
  const [d01]=await withTenant(gr,tx=>tx.execute<{v:{d01:number;d01Total:number}}>(sql`select app.reward_cycle_headcount_check(${cycleId}::uuid) as v`));
  expect(d01.v).toEqual({d01:0,d01Total:3});
 },300_000);

 it('keeps the readers and the request inside the tenant',async()=>{
  const other=randomUUID();
  const read=await owner.client.begin(async tx=>{await tx`set local role ai_hr_app`;await tx`select set_config('app.tenant_id',${other},true),set_config('app.user_id',${gr.userId!},true)`;
   return (await tx<{state:unknown;headcount:unknown}[]>`select app.reward_unit_sync_state(${units.B}::uuid) as state,app.reward_cycle_headcount_check(${cycleId}::uuid) as headcount`)[0];});
  expect(read).toEqual({state:null,headcount:{d01:0,d01Total:0}});
  expect(await code(()=>owner.client.begin(async tx=>{await tx`set local role ai_hr_app`;await tx`select set_config('app.tenant_id',${other},true),set_config('app.user_id',${gr.userId!},true)`;
   await tx`select app.reward_data_sync_request(${units.B}::uuid)`;}))).toBe('42501');
 });
});
