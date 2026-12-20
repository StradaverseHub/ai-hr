/** Boards 182c7136 + 88e26a6f — the Rewards nightly employee-data sync, the second native worker system kind (owner
 * decision 4 December 2026; migration 8270), on a real database with fictional people.
 *
 * Two annual reviews of the current reward year are created through the real creator: company A's is still being
 * prepared (an unreleased draft), company B's is open to its Company CEO. After a grade change and a new joiner in
 * Employee Core, the worker's own tick runs the admitted job through the kernel (held owner steps, one review a step):
 *  - one admission per tenant, year and Kuala Lumpur day from 02:00, never before; a failed night is re-admitted an hour
 *    after it ended, up to four attempts;
 *  - the review being prepared is updated (prior sources kept, revision and data date moved, the system named on the
 *    review's event and in Activity) and an untouched person is not changed (the SQL roster equals the creator's);
 *  - the opened review keeps its data on a nightly run; the final run updates it at its step, keeping its facts marked
 *    "Changed in 31 Dec data", and its approver must accept the update before approving (then may approve);
 *  - the first run after 31 December takes the final data as at 31 December and the year becomes final;
 *  - a late "Refresh 31 Dec data" by whole-group Group Rewards on a review approved for payroll changes nothing and lists
 *    the difference (What changed), in the person's transaction with their reason in Activity;
 *  - a night's first failed attempt raises one failure notice; a legacy year is only one ended over a year before install;
 *  - the application role reads the status line and the years' states, and cannot admit, forge or read the runs;
 *  - the review export opens with the reward year and its "Data as at"; saved cycle settings take only 31 December of
 *    the cycle's year (the CHECK and the year trigger);
 *  - the reads stay inside their tenant.
 * All names are invented; no pay value is asserted or printed. */
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {eq,sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {hireEmployee} from '../core/org';
import {setCompensation} from '../core/comp';
import {runBulkJobTick} from '../core/bulk-job-worker';
import {enqueueBulkJobTx} from '../core/bulk-job';
import {rewardDataSyncJobHandler} from '../packs/rewards/data-sync-job';
import {rewardHome} from '../packs/rewards/home';
import {acceptRewardDataUpdate,applyRewardDataCorrection,decideRewardUnit,exportRewardReview,previewRewardDataCorrection} from '../packs/rewards/service';
import {rewardCycleSettingsDefaults} from '../packs/rewards/organisation-model';
import {pgSqlState} from '../lib/db-error';
import {todayInKualaLumpur} from '../lib/hr-date';
import {addHrDays} from '../lib/today/audience';
import {createApprovedRewardUnit,createPreparingRewardUnit} from './rewards-setup-fixture';
import {adminCtx,closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';

const today=todayInKualaLumpur(),year=Number(today.slice(0,4));
const kl=(day:string,time='02:30')=>`${day}T${time}:00+08:00`;
let b:Base,admin:SessionContext,gr:SessionContext,grade13:string,cycleId:string;
const units={A:'',B:''},staff:{A:string[];B:string[]}={A:[],B:[]};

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
const run=async(job:string)=>(await owner.client<{id:string;mode:string;as_of:string;kl_day:string;attempt:number;state:string;reviews:number;changed_reviews:number;changed_records:number;failed_reviews:number;pending_reviews:number;actor_kind:string}[]>`
 select id,mode,as_of::text,kl_day::text,attempt,state,reviews,changed_reviews,changed_records,failed_reviews,pending_reviews,actor_kind from reward_data_sync_run where job_id=${job}::uuid`)[0];
const unitRow=async(id:string)=>(await owner.client<{revision:number;snapshot:string;approved_digest:string|null}[]>`select revision,snapshot_date::text as snapshot,approved_digest from reward_unit where id=${id}::uuid`)[0];
const entries=async(id:string)=>owner.client<{id:string;employment_id:string;source:Record<string,unknown>}[]>`select id,employment_id::text,source from reward_entry where unit_id=${id}::uuid order by employment_id`;
const code=async(fn:()=>Promise<unknown>)=>{try{await fn();return 'ok';}catch(error){return pgSqlState(error)??String(error);}};

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();await setModule(b.tenantId,'rewards','active');admin=await entitledCtx(b);
 const [g12]=await owner.db.insert(schema.jobGrade).values({tenantId:b.tenantId,code:'12',name:'Fictional grade 12'}).returning();
 const [g13]=await owner.db.insert(schema.jobGrade).values({tenantId:b.tenantId,code:'13',name:'Fictional grade 13'}).returning();grade13=g13.id;
 const companies:Record<'A'|'B',{companyId:string;departmentId:string;businessUnitId:string}>={} as never;
 for(const key of ['A','B'] as const){
  let companyId=b.companyId,departmentId=b.deptA;
  if(key==='B'){const [c]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'Fictional Sync Company B'}).returning();companyId=c.id;
   const [d]=await owner.db.insert(schema.department).values({tenantId:b.tenantId,companyId,name:'Fictional sync department B'}).returning();departmentId=d.id;}
  else await owner.db.update(schema.company).set({legalName:'Fictional Sync Company A'}).where(eq(schema.company.id,companyId));
  const [bu]=await owner.db.insert(schema.businessUnit).values({tenantId:b.tenantId,companyId,code:`SYNC-${key}`,name:`Fictional sync unit ${key}`,label:`Fictional sync unit ${key}`}).returning();
  companies[key]={companyId,departmentId,businessUnitId:bu.id};
 }
 const hire=async(key:'A'|'B',label:string)=>{
  const c=companies[key];
  const h=await hireEmployee(admin,{person:{fullName:`Fictional sync employee ${label}`,primaryEmail:`${randomUUID()}@reward-sync.test`},companyId:c.companyId,departmentId:c.departmentId,businessUnitId:c.businessUnitId,
   employmentType:'full_time',hiredOn:`${year-2}-01-01`});
  await owner.db.update(schema.employment).set({gradeId:g12.id,confirmationDate:`${year-2}-04-01`}).where(eq(schema.employment.id,h.employmentId));
  await setCompensation(admin,{employmentId:h.employmentId,basicSalary:5000,effectiveFrom:`${year-2}-01-01`});
  staff[key].push(h.employmentId);return h.employmentId;
 };
 for(const key of ['A','B'] as const)for(let i=0;i<2;i++)await hire(key,`${key}${i}`);
 const targets=(['A','B'] as const).map(k=>({companyId:companies[k].companyId,businessUnitId:companies[k].businessUnitId}));
 units.A=await createPreparingRewardUnit(admin,{name:`Fictional Sync Cycle ${year}`,year,companyId:companies.A.companyId,businessUnitId:companies.A.businessUnitId,snapshotDate:today},undefined,targets);
 const [a]=await owner.db.select({version:schema.rewardUnit.policyGroupVersionId,cycleId:schema.rewardUnit.cycleId}).from(schema.rewardUnit).where(eq(schema.rewardUnit.id,units.A));cycleId=a.cycleId;
 units.B=await createApprovedRewardUnit(admin,{name:`Fictional Sync Cycle ${year}`,year,companyId:companies.B.companyId,businessUnitId:companies.B.businessUnitId,snapshotDate:today,sharedPolicyVersionId:a.version!});
 // Employee Core moves on: A0 is promoted to grade 13 and a new person joins company A; B0 is promoted too (B is open).
 await owner.db.update(schema.employment).set({gradeId:g13.id}).where(eq(schema.employment.id,staff.A[0]));
 await owner.db.update(schema.employment).set({gradeId:g13.id}).where(eq(schema.employment.id,staff.B[0]));
 await hire('A','A-joiner');
 // A whole-group Group Rewards lead (fictional), who later also holds B's BU CEO seat to accept the final update.
 // Employed by a third company with no review, so no roster includes them.
 const [hq]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'Fictional Sync Holding'}).returning();
 const [hqDept]=await owner.db.insert(schema.department).values({tenantId:b.tenantId,companyId:hq.id,name:'Fictional sync rewards team'}).returning();
 const lead=await hireEmployee(admin,{person:{fullName:'Fictional sync Group Rewards lead',primaryEmail:`${randomUUID()}@reward-sync.test`},companyId:hq.id,departmentId:hqDept.id,
  employmentType:'full_time',hiredOn:`${year-3}-01-01`});
 const userId=await createAppUser(b.tenantId,lead.personId,'employee');
 gr={...adminCtx(b),userId,personId:lead.personId,roles:['employee'],grants:[{role:'employee',companyId:null}]};
 await owner.db.execute(sql`insert into reward_setup_grant(tenant_id,user_id,role,valid_from,created_by,reason) values(${b.tenantId}::uuid,${userId}::uuid,'gr','2000-01-01',${b.adminUserId}::uuid,'Fictional whole-group Group Rewards editor')`);
 await owner.db.execute(sql`insert into reward_group_role_grant(tenant_id,user_id,role,active,revision) values(${b.tenantId}::uuid,${userId}::uuid,'gr',true,1)`);
},600_000);
afterAll(closeAll);

describe('Rewards nightly employee-data sync (182c7136 + 88e26a6f)',()=>{
 it('admits nothing before 02:00 Kuala Lumpur and refuses the application role everything but the readers',async()=>{
  expect(await admit(kl(today,'01:59'))).toBeNull();
  expect(await code(()=>withTenant(admin,tx=>tx.execute(sql`select app.reward_data_sync_admit()`)))).toBe('42501');
  expect(await code(()=>withTenant(admin,tx=>tx.execute(sql`select id from reward_data_sync_run limit 1`)))).toBe('42501');
  expect(await code(()=>withTenant(admin,tx=>tx.execute(sql`insert into reward_data_sync_run(tenant_id,year,cycle_id,mode,as_of,kl_day) values(${b.tenantId}::uuid,${year},${cycleId}::uuid,'nightly',${today}::date,${today}::date)`)))).toBe('42501');
  await expect(withTenant(admin,tx=>enqueueBulkJobTx(tx,admin,{kind:'reward_data_sync',input:{runId:randomUUID()}}))).rejects.toBeTruthy();
  // A forged system row without its run is refused by the admission trigger.
  expect(await code(()=>owner.client.begin(async tx=>{await tx`select set_config('app.tenant_id',${b.tenantId},true),set_config('app.user_id','',true)`;
   const id=randomUUID();await tx`insert into bulk_job(id,tenant_id,kind,created_by,context,operation_key,exclusive_key,input) values(${id}::uuid,${b.tenantId}::uuid,'reward_data_sync',null,'{}'::jsonb,${randomUUID()}::uuid,'native',jsonb_build_object('runId',${randomUUID()}::text))`;}))).toBe('42501');
  // Nothing has run yet: the status line is provisional with no run.
  const [s]=await withTenant(admin,tx=>tx.execute<{v:{year:number;state:string;latest:unknown;lastSynced:unknown}}>(sql`select app.reward_data_sync_status(${cycleId}::uuid) as v`));
  expect(s.v).toMatchObject({year,state:'provisional',latest:null,lastSynced:null});
 });

 it('updates the review being prepared as the system, keeps the opened one, and admits once per Kuala Lumpur day',async()=>{
  // fc1ce5ce (8860): the nightly run now also updates reviews with the Company CEO or the BU CEO (covered in
  // reward-data-sync-route-db.test.ts); B is put with Group Rewards here, which no nightly run touches (the final run
  // below moves it to the BU CEO).
  await owner.db.transaction(async tx=>{await tx.execute(sql`set local session_replication_role=replica`);await tx.execute(sql`update reward_unit set status='gr' where id=${units.B}::uuid`);});
  const before={A:await unitRow(units.A),B:await unitRow(units.B)},priorA=await entries(units.A),priorB=await entries(units.B);
  expect(priorA.map(e=>e.employment_id).sort()).toEqual(staff.A.slice(0,2).sort());
  const job=await admit(kl(today));expect(job).toBeTruthy();
  expect(await admit(kl(today,'02:45'))).toBeNull();
  await finish(job!);
  const r=await run(job!);
  expect(r).toMatchObject({mode:'nightly',as_of:today,kl_day:today,attempt:1,state:'done',reviews:1,changed_reviews:1,failed_reviews:0,pending_reviews:0,actor_kind:'system'});
  const [jobRow]=await owner.client<{created_by:string|null;context:unknown}[]>`select created_by,context from bulk_job where id=${job}::uuid`;
  expect(jobRow).toEqual({created_by:null,context:{tenantId:b.tenantId,roles:[]}});
  // A: the promoted person and the joiner change; the untouched person does not (SQL roster = creator's source).
  const [update]=await owner.client<{outcome:string;changed_people:number;counts:Record<string,number>;applied:boolean}[]>`select outcome,changed_people,counts,applied from reward_unit_data_update where run_id=${r.id}::uuid and unit_id=${units.A}::uuid`;
  const afterA=await entries(units.A);
  const untouched=staff.A[1],was=priorA.find(e=>e.employment_id===untouched)!.source,now=afterA.find(e=>e.employment_id===untouched)!.source;
  const differing=[...new Set([...Object.keys(was),...Object.keys(now)])].filter(k=>JSON.stringify(was[k])!==JSON.stringify(now[k]));
  expect(differing,'source keys the SQL roster writes differently from the creator').toEqual([]);
  expect(update).toMatchObject({outcome:'applied',changed_people:2,applied:true});
  expect(update.counts).toMatchObject({joined:1,grade:1});
  expect(afterA.map(e=>e.employment_id).sort()).toEqual(staff.A.slice().sort());
  expect(afterA.find(e=>e.employment_id===staff.A[0])!.source).toMatchObject({grade:'13',gradeId:grade13});
  const kept=await owner.client<{employment_id:string;prior_source:{grade:string}|null;categories:string[];applied:boolean}[]>`select employment_id::text,prior_source,categories,applied from reward_entry_source_prior where run_id=${r.id}::uuid order by prior_source is null,employment_id`;
  // Every changed person's earlier source is kept (none for the joiner), with what changed.
  expect(kept).toEqual([{employment_id:staff.A[0],prior_source:expect.objectContaining({grade:'12'}),categories:['grade'],applied:true},
   {employment_id:staff.A[2],prior_source:null,categories:['joined'],applied:true}]);
  const afterUnitA=await unitRow(units.A);
  expect(afterUnitA).toMatchObject({revision:before.A.revision+1,snapshot:today,approved_digest:null});
  const events=await owner.client<{actor_type:string;actor_id:string|null;payload:{runId:string;changed:number}}[]>`select actor_type,actor_id,payload from domain_event where aggregate_id=${units.A}::uuid and event_type='reward-unit.sources-refreshed'`;
  expect(events).toEqual([{actor_type:'system',actor_id:null,payload:expect.objectContaining({runId:r.id,changed:2})}]);
  const [activity]=await owner.client<{action:string;actor_kind:string;changed_count:number;summary:{lines:{label:string;after:string}[]}}[]>`select action,actor_kind,changed_count,summary from reward_config_change where tenant_id=${b.tenantId}::uuid and area='preparation' and action='data-sync'`;
  expect(activity).toMatchObject({action:'data-sync',actor_kind:'system',changed_count:2});
  expect(activity.summary.lines).toEqual([{key:units.A,label:'Fictional Sync Company A',before:'',after:'2 changed'}]);
  // B is with Group Rewards: a nightly run never touches it.
  expect(await unitRow(units.B)).toEqual(before.B);expect(await entries(units.B)).toEqual(priorB);
  // The application reads the status line (through the Data check's statement) and the year's state.
  const [s]=await withTenant(admin,tx=>tx.execute<{v:{state:string;latest:{state:string;attempt:number};lastSynced:{asOf:string;changedRecords:number;failedReviews:number;mode:string}}}>(sql`select app.reward_data_sync_status(${cycleId}::uuid) as v`));
  expect(s.v).toMatchObject({state:'provisional',latest:{state:'done',attempt:1},lastSynced:{asOf:today,changedRecords:2,failedReviews:0,mode:'nightly'}});
  const [states]=await withTenant(admin,tx=>tx.execute<{v:Record<string,unknown>}>(sql`select app.reward_year_data_states() as v`));
  expect(states.v).toEqual({});
 },300_000);

 it('re-admits a failed night an hour after it ended, up to the fourth attempt',async()=>{
  const next=addHrDays(today,1);
  if(next.slice(0,4)!==String(year))return;
  const fail=async(job:string,at:string)=>owner.db.transaction(async tx=>{await tx.execute(sql`set local session_replication_role=replica`);
   await tx.execute(sql`update bulk_job set state='failed',finished_at=${at}::timestamptz,lease_token=null,lease_expires_at=null where id=${job}::uuid`);});
  let at=kl(next),job=await admit(at);expect(job).toBeTruthy();
  for(let attempt=1;attempt<=4;attempt++){
   expect((await run(job!)).attempt).toBe(attempt);
   await fail(job!,at);
   expect(await admit(new Date(Date.parse(at)+30*60_000).toISOString())).toBeNull();
   at=new Date(Date.parse(at)+61*60_000).toISOString();job=await admit(at);
   if(attempt<4)expect(job).toBeTruthy();else expect(job).toBeNull();
  }
  // The status line reads the failed fourth attempt as still failing (attempt 4, failed).
  const [s]=await withTenant(admin,tx=>tx.execute<{v:{latest:{state:string;attempt:number;klDay:string}}}>(sql`select app.reward_data_sync_status(${cycleId}::uuid) as v`));
  expect(s.v.latest).toMatchObject({state:'failed',attempt:4,klDay:next});
 },120_000);

 it('takes the final data as at 31 December in the first run after it, updating the opened review at its step for its approver to accept',async()=>{
  // B is with its BU CEO (the Group Rewards lead holds that seat): the final data updates it there.
  await owner.db.transaction(async tx=>{await tx.execute(sql`set local session_replication_role=replica`);
   await tx.execute(sql`update reward_unit set status='bg' where id=${units.B}::uuid`);
   await tx.execute(sql`insert into reward_member(tenant_id,unit_id,user_id,role) values(${b.tenantId}::uuid,${units.B}::uuid,${gr.userId}::uuid,'bg')`);});
  const before={B:await unitRow(units.B)},priorB=await entries(units.B);
  const [factsBefore]=await owner.client<{facts:Record<string,unknown>}[]>`select facts from reward_entry where unit_id=${units.B}::uuid and employment_id=${staff.B[0]}::uuid`;
  const job=await admit(kl(`${year+1}-01-01`));expect(job).toBeTruthy();
  await finish(job!);
  const r=await run(job!);
  expect(r).toMatchObject({mode:'final',as_of:`${year}-12-31`,kl_day:`${year+1}-01-01`,state:'done',reviews:2,changed_reviews:1,changed_records:1,pending_reviews:0});
  const [update]=await owner.client<{outcome:string;applied:boolean;changed_people:number;stage_at_apply:string;needs_accept:boolean;revision_after:number}[]>`select outcome,applied,changed_people,stage_at_apply,needs_accept,revision_after from reward_unit_data_update where run_id=${r.id}::uuid and unit_id=${units.B}::uuid`;
  expect(update).toEqual({outcome:'applied',applied:true,changed_people:1,stage_at_apply:'bg',needs_accept:true,revision_after:before.B.revision+1});
  // B keeps its step and approval pin; the promoted person takes the new source, keeps their facts and is marked.
  const afterB=await unitRow(units.B);
  expect(afterB).toEqual({revision:before.B.revision+1,snapshot:`${year}-12-31`,approved_digest:before.B.approved_digest});
  const changed=(await entries(units.B)).find(e=>e.employment_id===staff.B[0])!;
  expect(changed.source).toMatchObject({grade:'13',gradeId:grade13});
  const [facts]=await owner.client<{facts:Record<string,unknown>}[]>`select facts from reward_entry where id=${changed.id}::uuid`;
  const {dataUpdate,...kept}=facts.facts;
  expect(dataUpdate).toEqual({runId:r.id,asOf:`${year}-12-31`,categories:['grade']});
  expect(kept).toEqual(factsBefore.facts);
  expect(await entries(units.B).then(list=>list.filter(e=>e.employment_id!==staff.B[0]))).toEqual(priorB.filter(e=>e.employment_id!==staff.B[0]));
  const notices=await owner.client<{payload:{changed:number;acceptRequired:boolean;stage:string}}[]>`select payload from domain_event where aggregate_id=${units.B}::uuid and event_type='reward-unit.data-updated'`;
  expect(notices).toEqual([{payload:expect.objectContaining({changed:1,acceptRequired:true,stage:'bg'})}]);
  const summary=await owner.client<{payload:{changedReviews:number;pendingReviews:number}}[]>`select payload from domain_event where aggregate_id=${r.id}::uuid and event_type='reward-data.final-taken'`;
  expect(summary).toEqual([{payload:expect.objectContaining({year,changedReviews:1,pendingReviews:0})}]);
  expect((await unitRow(units.A)).snapshot).toBe(`${year}-12-31`);
  const [data]=await owner.client<{state:string;final_as_of:string;final_run_id:string}[]>`select state,final_as_of::text,final_run_id from reward_year_data where tenant_id=${b.tenantId}::uuid and year=${year}`;
  expect(data).toEqual({state:'final',final_as_of:`${year}-12-31`,final_run_id:r.id});
  expect(await owner.client`select 1 from reward_config_change where tenant_id=${b.tenantId}::uuid and action='data-final' and actor_kind='system'`).toHaveLength(1);
  // fc1ce5ce (8860): a final year is admitted again only as the nightly catch-up (as at 31 December) while a review is
  // still at draft or with the BU CEO (A, B); it changes nothing here.
  const catchup=await admit(kl(`${year+1}-01-02`));expect(catchup).toBeTruthy();
  expect(await admit(kl(`${year+1}-01-02`,'03:00'))).toBeNull();
  await finish(catchup!);
  expect(await run(catchup!)).toMatchObject({mode:'catchup',as_of:`${year}-12-31`,state:'done',changed_reviews:0});
  const [s]=await withTenant(admin,tx=>tx.execute<{v:{state:string;finalAt:string|null}}>(sql`select app.reward_data_sync_status(${cycleId}::uuid) as v`));
  expect(s.v.state).toBe('final');expect(s.v.finalAt).toBeTruthy();
  const [states]=await withTenant(admin,tx=>tx.execute<{v:Record<string,{state:string}>}>(sql`select app.reward_year_data_states() as v`));
  expect(states.v[String(year)]).toMatchObject({state:'final'});
  // Home reads the year's state and the review's flag in its existing statement.
  const home=await rewardHome(admin,[b.companyId]);
  if(home.cycle)expect(home.yearData).toMatchObject({state:'final'});
  const [flags]=await withTenant(gr,tx=>tx.execute<{v:Record<string,{changed:number;pendingAccept:boolean}>}>(sql`select app.reward_data_update_flags(array[${units.B}::uuid]) as v`));
  expect(flags.v[units.B]).toMatchObject({changed:1,pendingAccept:true});
  // The approver cannot approve before accepting; accepting is theirs alone, pins the updated inputs and is recorded.
  await expect(decideRewardUnit(gr,units.B,afterB.revision,'approve','')).rejects.toThrow(/Accept the 31 Dec update first/);
  await expect(acceptRewardDataUpdate(admin,units.B,afterB.revision)).rejects.toThrow();
  await acceptRewardDataUpdate(gr,units.B,afterB.revision);
  const [accepted]=await owner.client<{accepted_by:string;approved_digest:string|null}[]>`select d.accepted_by::text,u.approved_digest from reward_unit_data_update d join reward_unit u on u.id=d.unit_id where d.run_id=${r.id}::uuid and d.unit_id=${units.B}::uuid`;
  expect(accepted.accepted_by).toBe(gr.userId);expect(accepted.approved_digest).toBeTruthy();
  expect(await owner.client`select 1 from domain_event where aggregate_id=${units.B}::uuid and event_type='reward-unit.data-update-accepted'`).toHaveLength(1);
  const [pending]=await withTenant(gr,tx=>tx.execute<{v:boolean}>(sql`select app.reward_data_update_pending(${units.B}::uuid) as v`));
  expect(pending.v).toBe(false);
  const approved=await decideRewardUnit(gr,units.B,afterB.revision,'approve','').then(()=>'approved',(error:unknown)=>String((error as Error).message));
  expect(approved).not.toMatch(/Accept the 31 Dec update/);
  // What changed, by company, for Group Rewards.
  const [changes]=await withTenant(gr,tx=>tx.execute<{v:{total:number;rows:{unitId:string;outcome:string;changed:number;needsAccept:boolean}[]}}>(sql`select app.reward_data_changes(${cycleId}::uuid,'company','all',${r.id}::uuid,null,50) as v`));
  expect(changes.v.rows).toEqual([expect.objectContaining({unitId:units.B,outcome:'applied',changed:1,needsAccept:true})]);
  expect(changes.v.total).toBe(1);
 },300_000);

 it('lets Group Rewards refresh a review approved for payroll with a reason, changing nothing and listing the difference',async()=>{
  await owner.db.transaction(async tx=>{await tx.execute(sql`set local session_replication_role=replica`);await tx.execute(sql`update reward_unit set status='approved' where id=${units.A}::uuid`);});
  await owner.db.update(schema.employment).set({gradeId:grade13}).where(eq(schema.employment.id,staff.A[1]));
  const before=await unitRow(units.A),prior=await entries(units.A);
  // Never without a reason (whole-group Group Rewards only: app.reward_data_correction_begin authorizes first).
  const preview=await previewRewardDataCorrection(gr,units.A);
  expect(preview).toMatchObject({stage:'settled',asOf:`${year}-12-31`,counts:expect.objectContaining({grade:1})});
  expect(preview.people.map(p=>p.employmentId)).toEqual([staff.A[1]]);
  await expect(applyRewardDataCorrection(gr,units.A,before.revision,preview.digest,'short')).rejects.toThrow(/at least 10 characters/);
  const result=await applyRewardDataCorrection(gr,units.A,before.revision,preview.digest,'Fictional grade fixed late in Employee Core');
  expect(result).toMatchObject({stage:'settled',applied:false,changed:1});
  expect(await unitRow(units.A)).toEqual(before);expect(await entries(units.A)).toEqual(prior);
  const [correction]=await owner.client<{id:string;actor_kind:string;actor_id:string;state:string;pending_reviews:number}[]>`select id,actor_kind,actor_id::text,state,pending_reviews from reward_data_sync_run where mode='correction' and unit_id=${units.A}::uuid`;
  expect(correction).toMatchObject({actor_kind:'user',actor_id:gr.userId,state:'done',pending_reviews:1});
  const [activity]=await owner.client<{actor_kind:string;actor_id:string;reason:string;subject_unit_id:string}[]>`select actor_kind,actor_id::text,reason,subject_unit_id::text from reward_config_change where action='data-refresh' and tenant_id=${b.tenantId}::uuid`;
  expect(activity).toEqual({actor_kind:'user',actor_id:gr.userId,reason:'Fictional grade fixed late in Employee Core',subject_unit_id:units.A});
  const [listed]=await withTenant(gr,tx=>tx.execute<{v:{rows:{employeeCode:string;categories:string[];applied:boolean}[];more:boolean}}>(sql`select app.reward_data_changes(${cycleId}::uuid,'person','pending',${correction.id}::uuid,null,50) as v`));
  expect(listed.v.rows).toHaveLength(1);expect(listed.v.rows[0]).toMatchObject({categories:['grade'],applied:false});expect(listed.v.more).toBe(false);
  // The definer refuses a correction without a reason even when called directly.
  expect(await code(()=>withTenant(gr,tx=>tx.execute(sql`select app.reward_data_correction_begin(${units.A}::uuid,'')`)))).toBe('22023');
 },300_000);

 it('raises one failure notice per night and marks legacy only years that ended over a year before install',async()=>{
  const nights=await owner.client<{n:number}[]>`select count(*)::int as n from domain_event where tenant_id=${b.tenantId}::uuid and event_type='reward-data.sync-failed'`;
  const failedNights=await owner.client<{n:number}[]>`select count(distinct kl_day)::int as n from reward_data_sync_run r join bulk_job j on j.id=r.job_id where r.tenant_id=${b.tenantId}::uuid and j.state='failed'`;
  expect(nights[0].n).toBe(failedNights[0].n);
  // Every failed night here is the first one (no night before it failed), so no notice says "still failing".
  const still=await owner.client<{s:string|null}[]>`select payload->>'stillFailing' as s from domain_event where tenant_id=${b.tenantId}::uuid and event_type='reward-data.sync-failed'`;
  expect(still).toHaveLength(failedNights[0].n);expect(still.every(r=>r.s==='false')).toBe(true);
  const legacy=async(at:string)=>(await owner.client<{y:number}[]>`select app.reward_year_data_legacy_before(${at}::timestamptz) as y`)[0].y;
  // Installed on 5 January 2027: 2026 still gets its first-run-after-31-December final; 2025 and earlier are legacy.
  expect(await legacy('2027-01-05T09:00:00+08:00')).toBe(2026);
  expect(await legacy('2026-12-05T09:00:00+08:00')).toBe(2025);
  expect(await legacy('2026-12-31T23:30:00+08:00')).toBe(2025);
  expect(await code(()=>withTenant(admin,tx=>tx.execute(sql`select app.reward_year_data_legacy_before(now())`)))).toBe('42501');
 });

 it('heads the review export with its reward year and final 31 December data, and fixes saved settings at 31 December of the cycle year',async()=>{
  const v=await exportRewardReview(gr,units.B);
  expect(v.dataAsAt).toEqual({year,date:`${year}-12-31`,state:'final',using:null});
  expect((await exportRewardReview(gr,units.B,'template')).dataAsAt).toBeNull();
  // Eligibility & dates (8270): the CHECK takes only a 31 December, the trigger only the cycle's own year.
  const [cycle]=await owner.client<{year:number}[]>`select year from reward_cycle where id=${cycleId}::uuid`;
  const settings=rewardCycleSettingsDefaults(cycle.year);
  expect(settings.snapshotDate).toBe(`${cycle.year}-12-31`);
  const valid=async(x:unknown)=>(await owner.client<{v:boolean}[]>`select app.reward_cycle_setting_valid(${JSON.stringify(x)}::jsonb) as v`)[0].v;
  expect(await valid(settings)).toBe(true);
  expect(await valid({...settings,snapshotDate:`${cycle.year}-11-30`})).toBe(false);
  const insert=(x:unknown)=>code(()=>owner.client`insert into reward_cycle_setting(tenant_id,cycle_id,settings,updated_by) values(${b.tenantId}::uuid,${cycleId}::uuid,${JSON.stringify(x)}::jsonb,${gr.userId!}::uuid)`);
  expect(await insert({...settings,snapshotDate:`${cycle.year-1}-12-31`})).toBe('23514');
  expect(await insert(settings)).toBe('ok');
  expect(await code(()=>owner.client`update reward_cycle_setting set settings=jsonb_set(settings,'{snapshotDate}',to_jsonb(${`${cycle.year+1}-12-31`}::text)) where cycle_id=${cycleId}::uuid`)).toBe('23514');
  await owner.client`delete from reward_cycle_setting where cycle_id=${cycleId}::uuid`;
 });

 it('keeps the readers inside the tenant',async()=>{
  const other=randomUUID();
  const read=await owner.client.begin(async tx=>{await tx`select set_config('app.tenant_id',${other},true),set_config('app.user_id',${admin.userId!},true)`;
   return (await tx<{status:unknown;states:unknown}[]>`select app.reward_data_sync_status(${cycleId}::uuid) as status,app.reward_year_data_states() as states`)[0];});
  expect(read).toEqual({status:null,states:{}});
 });
});
