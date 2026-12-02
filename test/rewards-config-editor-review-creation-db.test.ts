/** Board 9f987772: CTRO and HR Admin create unit reviews from an active plan (migration 7710,
 * docs/adr/2026-11-12-rewards-direct-configuration.md, owner decisions of 13 and 30 November 2026).
 * - They create from the Review Plans grid without a seat; the review is the one Group Rewards would create.
 * - They are refused a review that covers their own pay (the PERSON, every login), and one no Group Rewards person can
 *   reach, in the grid row, the worker step and the SQL creator; the application role cannot forge the creator.
 * - They follow their reviews in Review Set-up, view only, never seeing entries; Group Rewards are told once per run.
 * - Narrowing the plan page to "—" removes the page, the create step and the creator; Group Rewards are unchanged.
 * - The SQL path runs under a restricted (NOSUPERUSER, NOBYPASSRLS) owner, as on an installation.
 * Fictional tenants only. */
import {randomUUID} from 'node:crypto';
import {beforeAll,beforeEach,afterAll,it,expect} from 'vitest';
import {sql} from 'drizzle-orm';
import {adminCtx,createAppUser,setModule,owner,migrateTestDb,resetDb,seedBase,closeAll,type Base} from './harness';
import {withTenant,type SessionContext} from '../db/client';
import {businessUnit,company,department,employment,roleAssignment} from '../db/schema';
import {hireEmployee} from '../core/org';
import {setCompensation} from '../core/comp';
import {runBulkJobTick} from '../core/bulk-job-worker';
import {setupChecker,setupCompanyStructureFixture,setupRewardLibrariesFixture,confirmFixturePat} from './rewards-setup-fixture';
import {rewardReviewPlans,previewRewardYear,createRewardYear,previewRewardPlanGrid,saveRewardPlanGrid,enqueueRewardPlanReviews,type RewardPlanGridEdit} from '../packs/rewards/review-plans';
import {rewardPlanReviewsJobHandler} from '../packs/rewards/review-plans-job';
import {getRewardCreatorSetup,getRewardUnit} from '../packs/rewards/service';
import {rewardCycleCompanies} from '../packs/rewards/readiness';
import {rewardNavigation} from '../packs/rewards/access-policy';
import {saveRewardPatBatch} from '../packs/rewards/pat-inputs';

type Actor=SessionContext&{userId:string;personId:string};
let b:Base,bu:string,hq:{companyId:string;deptId:string};
const YEAR=2026,reason='Approved annual configuration for fictional companies';
const settings={effectiveFrom:'2027-01-01',joinedBefore:'2026-10-01',confirmedBy:'2026-12-31',activeAsOf:'2026-12-31',blockedFrom:'2026-10-01',blockedTo:'2026-12-31',snapshotDate:'2026-01-01'};
const pat={targetCents:100000,forecastCents:null,actualCents:120000,targetMonthsBp:20000};
const handlers=[{...rewardPlanReviewsJobHandler,chunkBudgetMs:1}];
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{
 await resetDb();b=await seedBase();await setModule(b.tenantId,'rewards','active');await setupChecker(adminCtx(b));
 const[u]=await owner.db.insert(businessUnit).values({tenantId:b.tenantId,companyId:b.companyId,code:'PLAN',name:'Plan Business Unit',label:'Plan Business Unit'}).returning();bu=u.id;
 await setupCompanyStructureFixture(adminCtx(b),[{companyId:b.companyId,businessUnitId:bu}],settings.snapshotDate);
 // Administrators work in an unmapped head office, so no plan company's roster contains them unless a test says so.
 const[office]=await owner.db.insert(company).values({tenantId:b.tenantId,legalName:'Fictional head office'}).returning();
 const[dept]=await owner.db.insert(department).values({tenantId:b.tenantId,companyId:office.id,name:'Head office'}).returning();
 hq={companyId:office.id,deptId:dept.id};
});

async function hire(name:string,companyId=hq.companyId,departmentId=hq.deptId,personId?:string){
 const h=await hireEmployee(adminCtx(b),{person:personId?{id:personId}:{fullName:name,primaryEmail:randomUUID()+'@editor-creation.test'},companyId,departmentId,employmentType:'full_time',hiredOn:'2024-01-01',employeeCode:'EC-'+randomUUID().slice(0,8)});
 await setCompensation(adminCtx(b),{employmentId:h.employmentId,basicSalary:5000,effectiveFrom:'2024-01-01'});
 const[e]=await owner.db.select({personId:employment.personId}).from(employment).where(sql`${employment.id}=${h.employmentId}::uuid`);
 return{employmentId:h.employmentId,personId:e.personId};
}
const actorFor=async(personId:string,roles:string[]=['employee'],grants:SessionContext['grants']=[{role:'employee',companyId:null}]):Promise<Actor>=>({...adminCtx(b),userId:await createAppUser(b.tenantId,personId,'employee'),personId,roles,grants});
const groupGrant=(userId:string,role:'gr'|'ctro')=>owner.db.execute(sql`insert into reward_group_role_grant(tenant_id,user_id,role,active,revision) values(${b.tenantId}::uuid,${userId}::uuid,${role},true,1)`);
/** A CTRO by a whole-group grant or by a group-level setup grant (the two CTRO configuration-editor sources). */
async function ctro(source:'group'|'setup'='group',personId?:string){
 const a=await actorFor(personId??(await hire('Fictional CTRO')).personId);
 if(source==='group')await groupGrant(a.userId,'ctro');
 else await owner.db.execute(sql`insert into reward_setup_grant(tenant_id,user_id,role,valid_from,created_by,reason) values(${b.tenantId}::uuid,${a.userId}::uuid,'ctro','2000-01-01',${b.adminUserId}::uuid,'Fictional CTRO configuration editor')`);
 return a;
}
async function hrAdmin(companyId:string|null){
 const p=await hire('Fictional HR Admin '+(companyId?'scoped':'group'));
 const a=await actorFor(p.personId,['employee','hr_admin'],[{role:'employee',companyId:null},{role:'hr_admin',companyId}]);
 await owner.db.insert(roleAssignment).values({tenantId:b.tenantId,appUserId:a.userId,companyId,role:'hr_admin'});
 return a;
}
/** An eligible whole-group Group Rewards holder: the person who can reach a review created without a seat. */
async function groupRewards(){const a=await actorFor((await hire('Fictional Group Rewards')).personId);await groupGrant(a.userId,'gr');return a;}
async function planCompany(name:string,code:string){
 const[c]=await owner.db.insert(company).values({tenantId:b.tenantId,legalName:name}).returning();
 const[unit]=await owner.db.insert(businessUnit).values({tenantId:b.tenantId,companyId:c.id,code,name:name+' unit',label:name+' unit'}).returning();
 const[dept]=await owner.db.insert(department).values({tenantId:b.tenantId,companyId:c.id,name:name+' department'}).returning();
 await setupCompanyStructureFixture(adminCtx(b),[{companyId:c.id,businessUnitId:unit.id}],settings.snapshotDate);
 return{companyId:c.id,businessUnitId:unit.id,deptId:dept.id};
}
/** The year's plans, every listed company ready (libraries reviewed, PAT confirmed), saved by Group Rewards. */
async function readyYear(companyIds:string[],planType:'standard'|'uploaded'='standard'){
 const libraries=await setupRewardLibrariesFixture(adminCtx(b),YEAR);
 const input={year:YEAR,settings},yearPreview=await previewRewardYear(adminCtx(b),input);await createRewardYear(adminCtx(b),input,yearPreview.digest,reason);
 for(const id of companyIds)await confirmFixturePat(adminCtx(b),id,YEAR,pat);
 const rows=(await rewardReviewPlans(adminCtx(b),{year:YEAR})).rows.filter(r=>companyIds.includes(r.companyId));
 const edits:RewardPlanGridEdit[]=rows.map(r=>({companyId:r.companyId,expectedRevision:r.revision,planType,reason:'',salaryVersionId:libraries.salary,bonusVersionId:libraries.bonus,salaryReviewed:true,bonusReviewed:true,branchAcknowledged:false}));
 const raw={year:YEAR,edits},preview=await previewRewardPlanGrid(adminCtx(b),raw);await saveRewardPlanGrid(adminCtx(b),raw,preview.digest,reason);
 const ready=(await rewardReviewPlans(adminCtx(b),{year:YEAR})).rows.filter(r=>companyIds.includes(r.companyId));
 expect(ready.map(r=>r.status)).toEqual(companyIds.map(()=>'ready'));
 return libraries;
}
async function runJob(ctx:SessionContext,companyIds?:string[]){
 const {jobId}=await enqueueRewardPlanReviews(ctx,{year:YEAR,companyIds});
 for(let i=0;i<400;i++){
  const[row]=await owner.client<{state:string}[]>`select state from bulk_job where id=${jobId}::uuid`;
  if(['completed','failed','cancelled'].includes(row.state))break;
  if(!await runBulkJobTick(owner.client,{handlers}))await new Promise(resolve=>setTimeout(resolve,20));
 }
 const[job]=await owner.client<{state:string;result:{created:number;skipped:number;failed:number}|null;errors:{message:string}[]}[]>`select state,result,errors from bulk_job where id=${jobId}::uuid`;
 return{jobId,...job};
}
const stepOf=(ctx:SessionContext,companyId:string)=>withTenant(ctx,tx=>rewardPlanReviewsJobHandler.applyStepTx(tx,ctx,{} as never,{seq:0,kind:'company',row_num:1,payload:{companyId,year:YEAR}},new Map()));
const unitOf=async(companyId:string)=>(await owner.db.execute<{unit_id:string}>(sql`select unit_id from reward_company_year_review where tenant_id=${b.tenantId}::uuid and company_id=${companyId}::uuid and year=${YEAR}`))[0]?.unit_id;
const leases=async()=>(await owner.db.execute<{n:number}>(sql`select count(*)::int as n from app.reward_config_creation_lease`))[0].n;
const UUID=/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g,SHA=/\b[0-9a-f]{64}\b/g;
/** Ids, digests and the fixture's employee codes (random per hire, stored upper-case) differ by construction between two
 * companies' reviews; everything else the creator and the completion write must be identical. */
function canonical(value:unknown){const seen=new Map<string,string>();return JSON.parse(JSON.stringify(value).replace(SHA,'<sha256>').replace(UUID,id=>{if(!seen.has(id))seen.set(id,'<id'+seen.size+'>');return seen.get(id)!;}).replace(/"EC-[0-9a-f]{8}"/gi,'"<code>"'));}
async function reviewSnapshot(unitId:string){
 const [unit]=await owner.db.execute<{policy:Record<string,unknown>;status:string;snapshot:string;preparation:boolean}>(sql`select policy,status,snapshot_date::text as snapshot,preparation_required as preparation from reward_unit where id=${unitId}::uuid`);
 const entries=await owner.db.execute<{source:{name:string}&Record<string,unknown>;facts:Record<string,unknown>;recommendation:Record<string,unknown>}>(sql`select source,facts,recommendation from reward_entry where unit_id=${unitId}::uuid order by source->>'name'`);
 const governance=await owner.db.execute<{state:Record<string,unknown>}>(sql`select state from reward_governance where unit_id=${unitId}::uuid`);
 const projection=await owner.db.execute(sql`select snapshot from reward_governance_public where unit_id=${unitId}::uuid`);
 const basis=await owner.db.execute(sql`select engine_basis,standard_payroll,h_payroll from reward_pat_basis where unit_id=${unitId}::uuid`);
 const setup=await owner.db.execute(sql`select plan_version_id is not null as plan,salary_version_id,bonus_version_id from reward_unit_setup where unit_id=${unitId}::uuid`);
 const created=await owner.db.execute<{payload:Record<string,unknown>}>(sql`select payload from domain_event where aggregate_id=${unitId}::uuid and event_type='reward-unit.created'`);
 return{unit,entries,governance,projection,basis,setup,created:created.map(e=>({...e.payload,cycleId:undefined}))};
}
const members=(unitId:string)=>owner.db.execute<{user_id:string;role:string}>(sql`select user_id,role from reward_member where unit_id=${unitId}::uuid order by role,user_id`);

it('lets a whole-group CTRO create from the grid without a seat: the review equals a Group Rewards one, set-up waits for Group Rewards, told once',async()=>{
 const gr=await groupRewards(),c=await ctro('group'),second=await planCompany('Fictional second employer','SECOND'),third=await planCompany('Fictional third employer','THIRD');
 for(const [prefix,target] of [['A',{companyId:b.companyId,deptId:b.deptA}],['B',second],['C',third]] as const)await hire('Plain person '+prefix.toLowerCase(),target.companyId,target.deptId);
 await readyYear([b.companyId,second.companyId,third.companyId]);
 const view=await rewardReviewPlans(c,{year:YEAR});expect(view.canCreateReviews).toBe(true);
 expect(view.rows.filter(r=>r.status==='ready').map(r=>r.companyId).sort()).toEqual([b.companyId,second.companyId,third.companyId].sort());
 // Group Rewards create the third company's review; the CTRO creates the other two in one run. Since 5785648f nobody is seated.
 expect((await runJob(adminCtx(b),[third.companyId])).state).toBe('completed');
 const job=await runJob(c,[b.companyId,second.companyId]);expect(job).toMatchObject({state:'completed',result:{created:2,skipped:0,failed:0}});
 const [unitA,unitB,unitGr]=[await unitOf(b.companyId),await unitOf(second.companyId),await unitOf(third.companyId)];
 expect(await members(unitA)).toEqual([]);expect(await members(unitB)).toEqual([]);
 expect(await members(unitGr)).toEqual([]);
 const [creator]=await owner.db.execute<{created_by:string;kind:string;status:string}>(sql`select created_by,kind,status from reward_unit where id=${unitA}::uuid`);
 expect(creator).toEqual({created_by:c.userId,kind:'annual',status:'draft'});
 expect(await leases()).toBe(0);
 // The same completion as a Group Rewards review: entries, governance, projection, basis, binding and stamp.
 const a=await reviewSnapshot(unitA),g=await reviewSnapshot(unitGr);
 expect(a.entries.map(e=>e.source.name)).toEqual(['Plain person a']);expect(a.governance).toHaveLength(1);expect(a.projection).toHaveLength(1);expect(a.basis).toHaveLength(1);expect(a.created).toHaveLength(1);
 expect(a.governance[0].state).toMatchObject({inputs:{targetCents:100000,actualCents:120000,targetMonthsBp:20000},selection:{proposedBy:c.userId}});
 expect(a.unit.policy.unitGovernanceDigest).toMatch(/^[0-9a-f]{64}$/);
 const strip=(s:Awaited<ReturnType<typeof reviewSnapshot>>)=>({...s,entries:s.entries.map(e=>({...e,source:{...e.source,name:'<name>'}})),
  governance:s.governance.map(x=>({...x,state:{...x.state,selection:{...(x.state.selection as object),proposedBy:'<actor>'}}})),unit:{...s.unit,policy:{...s.unit.policy,unitGovernanceDigest:'<digest>'}}});
 expect(canonical(strip(a))).toEqual(canonical(strip(g)));
 // One change-log row and one notice for the run, naming both companies; none for the Group Rewards run.
 const changes=await owner.db.execute<{action:string;company_ids:string[];actor_id:string}>(sql`select action,company_ids,actor_id from reward_config_change where tenant_id=${b.tenantId}::uuid and area='plan' and action='reviews-created'`);
 expect(changes).toHaveLength(1);expect([...changes[0].company_ids].sort()).toEqual([b.companyId,second.companyId].sort());expect(changes[0].actor_id).toBe(c.userId);
 const notices=await owner.db.execute<{payload:{action:string;actorName:string|null}}>(sql`select payload from domain_event where tenant_id=${b.tenantId}::uuid and event_type='rewards-config.changed' and payload->>'action'='reviews-created'`);
 expect(notices.map(n=>n.payload.action)).toEqual(['reviews-created']);
 // A rerun of finalize does not tell anyone twice.
 const[jobRow]=await owner.client<{plan:{noticeRecorded?:boolean}}[]>`select plan from bulk_job where id=${job.jobId}::uuid`;expect(jobRow.plan.noticeRecorded).toBe(true);
 // Boards 3d3b46d4 + 7662ab33: the Review Set-up list became Cycle readiness › Companies. A CTRO configures every
 // company, so this creator sees all three reviews there (not yet opened), without the Group Rewards Checklist. The
 // seatless creator view is checked with the company-scoped HR Admin below.
 // Each run creates its own cycle, so read the tab for each review's cycle.
 const cycleIds=[...new Set((await owner.db.execute<{id:string}>(sql`select cycle_id::text as id from reward_unit where id in(${unitA}::uuid,${unitB}::uuid,${unitGr}::uuid)`)).map(r=>r.id))];
 const reads=await Promise.all(cycleIds.map(id=>rewardCycleCompanies(c,id)));
 if(reads.some(r=>!r.allowed||!r.value))throw Error('The creator must see Cycle readiness › Companies');
 const list={checklist:reads.some(r=>r.checklist),rows:reads.flatMap(r=>r.value!.rows)};
 expect(list.checklist).toBe(false);expect(list.rows.map(r=>r.unitId).sort()).toEqual([unitA,unitB,unitGr].sort());expect(list.rows.every(r=>!r.opened)).toBe(true);
 const detail=await getRewardCreatorSetup(c,unitA);expect(detail).toMatchObject({unitId:unitA,released:false,steps:{},expectedRelease:null});
 const serialized=JSON.stringify([list,detail]);expect(serialized).not.toMatch(/Plain person/);
 for(const e of await owner.db.execute<{id:string;employment_id:string}>(sql`select id,employment_id from reward_entry where unit_id in(${unitA}::uuid,${unitB}::uuid)`)){expect(serialized).not.toContain(e.id);expect(serialized).not.toContain(e.employment_id);}
 expect(await getRewardCreatorSetup(c,unitGr)).toBeNull();
 expect(await rewardNavigation(c)).toEqual(expect.arrayContaining(['/admin/rewards/review-plans','/admin/rewards/review-setup']));
 // Group Rewards reach the review through their whole-group grant.
 const grReads=await Promise.all(cycleIds.map(id=>rewardCycleCompanies(gr,id)));if(grReads.some(r=>!r.value))throw Error('Group Rewards must see Cycle readiness › Companies');
 expect(grReads.flatMap(r=>r.value!.rows.map(row=>row.unitId))).toEqual(expect.arrayContaining([unitA,unitB]));
},240_000);

it('limits a company-scoped HR Admin to their companies, and lets a setup-grant CTRO and a group HR Admin create',async()=>{
 await groupRewards();const second=await planCompany('Fictional scoped-out employer','OUT');
 await hire('Plain person scoped',b.companyId,b.deptA);await hire('Plain person out',second.companyId,second.deptId);
 await readyYear([b.companyId,second.companyId]);
 const scoped=await hrAdmin(b.companyId);
 const view=await rewardReviewPlans(scoped,{year:YEAR});expect(view.rows.map(r=>r.companyId)).toEqual([b.companyId]);expect(view.canCreateReviews).toBe(true);
 // A company outside their scope is not even selected, and the SQL creator refuses it directly.
 expect(await runJob(scoped,[b.companyId,second.companyId])).toMatchObject({state:'completed',result:{created:1}});
 const scopedUnit=await unitOf(b.companyId);expect(scopedUnit).toBeTruthy();expect(await unitOf(second.companyId)).toBeUndefined();
 expect(await members(scopedUnit)).toEqual([]);
 // With no place on the review, the creator follows it in Cycle readiness › Companies (their company only) and the
 // creator view: unit-level progress, never the people; the review itself does not open for them.
 const list=(await rewardCycleCompanies(scoped)).value;if(!list)throw Error('The creator must see Cycle readiness › Companies');
 expect(list.checklist).toBe(false);expect(list.rows.map(r=>r.unitId)).toEqual([scopedUnit]);
 const detail=await getRewardCreatorSetup(scoped,scopedUnit);expect(detail).toMatchObject({unitId:scopedUnit,released:false,steps:{},expectedRelease:null});
 const serialized=JSON.stringify([list,detail]);expect(serialized).not.toMatch(/Plain person/);
 for(const e of await owner.db.execute<{id:string;employment_id:string}>(sql`select id,employment_id from reward_entry where unit_id=${scopedUnit}::uuid`)){expect(serialized).not.toContain(e.id);expect(serialized).not.toContain(e.employment_id);}
 await expect(getRewardUnit(scoped,scopedUnit)).rejects.toThrow();
 await withTenant(adminCtx(b),tx=>tx.execute(sql`select app.reward_review_plan_activate(${YEAR},${second.companyId}::uuid)`));
 const[plan]=await owner.db.execute<{version:string}>(sql`select plan_version_id as version from reward_plan_company where tenant_id=${b.tenantId}::uuid and company_id=${second.companyId}::uuid and year=${YEAR}`);
 await expect(withTenant(scoped,tx=>tx.execute(sql`select app.reward_config_create_planned_unit(${plan.version}::uuid,${second.companyId}::uuid,${second.businessUnitId}::uuid)`))).rejects.toMatchObject({cause:{code:'42501'}});
 const setupCtro=await ctro('setup');expect(await runJob(setupCtro,[second.companyId])).toMatchObject({state:'completed',result:{created:1}});
 expect(await members(await unitOf(second.companyId))).toEqual([]);
 const groupHr=await hrAdmin(null);expect((await rewardReviewPlans(groupHr,{year:YEAR})).canCreateReviews).toBe(true);
},240_000);

it('refuses a review covering the creator\'s own pay in the grid, the worker and the SQL creator, for every login of the person',async()=>{
 await groupRewards();const own=await hire('Fictional CTRO with own pay',b.companyId,b.deptA);
 const c=await ctro('group',own.personId),again=await ctro('group',own.personId);expect(again.userId).not.toBe(c.userId);
 await readyYear([b.companyId]);
 expect((await rewardReviewPlans(c,{year:YEAR})).rows[0].status).toBe('own-pay');
 expect((await rewardReviewPlans(again,{year:YEAR})).rows[0].status).toBe('own-pay');
 expect((await rewardReviewPlans(adminCtx(b),{year:YEAR})).rows[0].status).toBe('ready');
 await expect(enqueueRewardPlanReviews(c,{year:YEAR})).rejects.toThrow(/No selected plans are ready/);
 expect(await stepOf(c,b.companyId)).toMatchObject({result:{skipped:'own-pay'}});
 await expect(withTenant(c,tx=>tx.execute(sql`select app.reward_review_plan_activate(${YEAR},${b.companyId}::uuid)`))).rejects.toMatchObject({cause:{message:expect.stringMatching(/Current ready plan required/)}});
 // The SQL creator re-checks at creation: Group Rewards make the plan active, the CTRO's second login still may not create it.
 await withTenant(adminCtx(b),tx=>tx.execute(sql`select app.reward_review_plan_activate(${YEAR},${b.companyId}::uuid)`));
 const[plan]=await owner.db.execute<{version:string}>(sql`select plan_version_id as version from reward_plan_company where tenant_id=${b.tenantId}::uuid and company_id=${b.companyId}::uuid and year=${YEAR}`);
 for(const login of [c,again])await expect(withTenant(login,tx=>tx.execute(sql`select app.reward_config_create_planned_unit(${plan.version}::uuid,${b.companyId}::uuid,${bu}::uuid)`)))
  .rejects.toMatchObject({cause:{code:'42501',message:expect.stringMatching(/Includes your own pay - another administrator must create this review/)}});
 expect(await unitOf(b.companyId)).toBeUndefined();expect(await leases()).toBe(0);
 // The application role cannot forge the creator: no lease write, and a forged creating flag is refused by the guard.
 await expect(withTenant(c,tx=>tx.execute(sql`insert into app.reward_config_creation_lease(tenant_id,xact_id,actor_id,company_id,group_id,unit_id,seated) values(app.current_tenant_id(),txid_current(),app.current_user_id(),${b.companyId}::uuid,${randomUUID()}::uuid,${randomUUID()}::uuid,false)`))).rejects.toThrow();
 for(const fn of ['app.reward_config_creation_company()','app.reward_config_created_unit(uuid)','app.reward_config_onehr_source(uuid,uuid,integer)'])
  expect((await owner.client<{e:boolean}[]>`select has_function_privilege('ai_hr_app',${fn},'EXECUTE') as e`)[0].e,fn).toBe(false);
 await expect(withTenant(c,tx=>tx.execute(sql`select app.reward_config_created_unit_source(${randomUUID()}::uuid)`))).rejects.toMatchObject({cause:{code:'42501'}});
 // Group Rewards still create it, seated, although it includes the CTRO.
 expect(await runJob(adminCtx(b),[b.companyId])).toMatchObject({state:'completed',result:{created:1}});
 // A forged creating flag reads false for the application role, and the annual-admission guard refuses a raw copy.
 const[real]=await owner.db.execute<{cycle_id:string;policy:unknown;snapshot:string}>(sql`select cycle_id,policy,snapshot_date::text as snapshot from reward_unit where id=${await unitOf(b.companyId)}::uuid`);
 await expect(withTenant(again,async tx=>{
  await tx.execute(sql`select set_config('app.reward_config_creating',txid_current()::text,true)`);
  const[flag]=await tx.execute<{creating:boolean}>(sql`select app.reward_config_creating() as creating`);expect(flag.creating).toBe(false);
  await tx.execute(sql`insert into reward_unit(tenant_id,cycle_id,company_id,business_unit_id,policy,policy_group_version_id,snapshot_date,created_by)
   values(app.current_tenant_id(),${real.cycle_id}::uuid,${b.companyId}::uuid,${bu}::uuid,${JSON.stringify(real.policy)}::jsonb,${plan.version}::uuid,${real.snapshot}::date,app.current_user_id())`);
 })).rejects.toMatchObject({cause:{code:'42501',message:expect.stringMatching(/Use approved Rewards annual admission/)}});
},240_000);

it('refuses when no Group Rewards person can reach the review, in the grid and in the SQL creator',async()=>{
 const c=await ctro('group');await hire('Plain person unreached',b.companyId,b.deptA);await readyYear([b.companyId]);
 expect((await rewardReviewPlans(c,{year:YEAR})).rows[0].status).toBe('no-group-rewards');
 expect(await stepOf(c,b.companyId)).toMatchObject({result:{skipped:'no-group-rewards'}});
 await withTenant(adminCtx(b),tx=>tx.execute(sql`select app.reward_review_plan_activate(${YEAR},${b.companyId}::uuid)`));
 const[plan]=await owner.db.execute<{version:string}>(sql`select plan_version_id as version from reward_plan_company where tenant_id=${b.tenantId}::uuid and company_id=${b.companyId}::uuid and year=${YEAR}`);
 await expect(withTenant(c,tx=>tx.execute(sql`select app.reward_config_create_planned_unit(${plan.version}::uuid,${b.companyId}::uuid,${bu}::uuid)`)))
  .rejects.toMatchObject({cause:{message:expect.stringMatching(/No Group Rewards person can reach this review/)}});
 // 5785648f: Group Rewards set-up authority no longer seats its creator, so it is refused too.
 await expect(withTenant(adminCtx(b),tx=>tx.execute(sql`select app.reward_config_create_planned_unit(${plan.version}::uuid,${b.companyId}::uuid,${bu}::uuid)`)))
  .rejects.toMatchObject({cause:{message:expect.stringMatching(/No Group Rewards person can reach this review/)}});
 expect(await leases()).toBe(0);
 await groupRewards();expect((await rewardReviewPlans(c,{year:YEAR})).rows[0].status).toBe('ready');
},240_000);

const narrow=(level:'view'|'none')=>owner.db.execute(sql`insert into reward_role_permission(tenant_id,role,capability,allowed,level,changed_by,reason)
 values(${b.tenantId}::uuid,'ctro','plans.manage',${level!=='none'},${level},${b.adminUserId}::uuid,'Fictional narrowing of the plan page')`);
it('keeps the plan page view only for CTRO at View only, without the create step',async()=>{
 await groupRewards();const c=await ctro('group');await hire('Plain person viewing',b.companyId,b.deptA);await readyYear([b.companyId]);
 await narrow('view');
 const view=await rewardReviewPlans(c,{year:YEAR});expect(view.canCreateReviews).toBe(false);expect(view.rows[0]).toMatchObject({canEdit:false,status:'ready'});
 await expect(enqueueRewardPlanReviews(c,{year:YEAR})).rejects.toThrow(/authority/);
 await expect(stepOf(c,b.companyId)).rejects.toThrow(/creation authority/);
},240_000);

it('removes the page, the create step and the creator when the plan page is narrowed to — for CTRO',async()=>{
 await groupRewards();const c=await ctro('group');await hire('Plain person narrowed',b.companyId,b.deptA);await readyYear([b.companyId]);
 await narrow('none');
 await expect(rewardReviewPlans(c,{year:YEAR})).rejects.toThrow(/not available/);
 await expect(enqueueRewardPlanReviews(c,{year:YEAR})).rejects.toThrow();
 expect(await rewardNavigation(c)).not.toContain('/admin/rewards/review-plans');
 // At — the company's row is hidden from the CTRO (the plan population needs the page), so the worker step stops on the
 // missing row before its authority check; the SQL creator below still refuses on authority.
 await expect(stepOf(c,b.companyId)).rejects.toThrow(/Company is no longer available/);
 await withTenant(adminCtx(b),tx=>tx.execute(sql`select app.reward_review_plan_activate(${YEAR},${b.companyId}::uuid)`));
 const[plan]=await owner.db.execute<{version:string}>(sql`select plan_version_id as version from reward_plan_company where tenant_id=${b.tenantId}::uuid and company_id=${b.companyId}::uuid and year=${YEAR}`);
 await expect(withTenant(c,tx=>tx.execute(sql`select app.reward_config_create_planned_unit(${plan.version}::uuid,${b.companyId}::uuid,${bu}::uuid)`))).rejects.toMatchObject({cause:{code:'42501'}});
},240_000);

it('marks an uploaded-awards company as Group Rewards only for a CTRO, in the grid row and the worker skip',async()=>{
 await groupRewards();const c=await ctro('group');await hire('Plain person uploaded',b.companyId,b.deptA);await readyYear([b.companyId],'uploaded');
 expect((await rewardReviewPlans(adminCtx(b),{year:YEAR})).rows[0]).toMatchObject({planType:'uploaded',status:'ready'});
 expect((await rewardReviewPlans(c,{year:YEAR})).rows[0]).toMatchObject({planType:'uploaded',status:'uploaded-group-rewards',canEdit:true});
 await expect(enqueueRewardPlanReviews(c,{year:YEAR})).rejects.toThrow(/No selected plans are ready/);
 expect(await stepOf(c,b.companyId)).toMatchObject({result:{skipped:'uploaded-group-rewards'}});
 expect(await unitOf(b.companyId)).toBeUndefined();expect(await leases()).toBe(0);
},240_000);

it('5785648f: Group Rewards set-up authority creates without a seat and may create the review that includes themselves',async()=>{
 const[admin]=await owner.db.execute<{person_id:string}>(sql`select person_id from app_user where id=${b.adminUserId}::uuid`);
 const self=await hire('',b.companyId,b.deptA,admin.person_id);await groupRewards();await readyYear([b.companyId]);
 expect((await rewardReviewPlans(adminCtx(b),{year:YEAR})).rows[0].status).toBe('ready');
 expect(await runJob(adminCtx(b))).toMatchObject({state:'completed',result:{created:1}});
 const unit=await unitOf(b.companyId);expect(await members(unit)).toEqual([]);
 expect((await owner.db.execute(sql`select 1 from reward_entry where unit_id=${unit}::uuid and employment_id=${self.employmentId}::uuid`))).toHaveLength(1);
 expect(await owner.db.execute(sql`select 1 from reward_config_change where tenant_id=${b.tenantId}::uuid and action='reviews-created'`)).toHaveLength(0);
},240_000);

it('reads seventy ready companies for a CTRO with the own-pay row marked, in the Group Rewards order and counts',async()=>{
 // At least three times the observed 70-company Review Plans fixture duration (rewards-review-plans-db).
 await groupRewards();
 const extra=await owner.db.insert(company).values(Array.from({length:69},(_,i)=>({tenantId:b.tenantId,legalName:`Fictional scale employer ${String(i).padStart(2,'0')}`}))).returning();
 const units=await owner.db.insert(businessUnit).values(extra.map((c,i)=>({tenantId:b.tenantId,companyId:c.id,code:`SCALE${i}`,name:`Scale Unit ${String(i).padStart(2,'0')}`}))).returning();
 await setupCompanyStructureFixture(adminCtx(b),extra.map((c,i)=>({companyId:c.id,businessUnitId:units[i].id})),settings.snapshotDate);
 const ids=[b.companyId,...extra.map(c=>c.id)],people=Array.from({length:1000},(_,i)=>({id:randomUUID(),companyId:ids[i%ids.length],name:`Fictional scale person ${i}`,email:randomUUID()+'@editor-scale.test',code:`ES${i}`}));
 await owner.db.execute(sql`insert into person(id,tenant_id,full_name,primary_email)select x.id,${b.tenantId}::uuid,x.name,x.email from jsonb_to_recordset(${JSON.stringify(people)}::jsonb)x(id uuid,name text,email text)`);
 await owner.db.execute(sql`insert into employment(tenant_id,person_id,company_id,employee_code,hired_on)select ${b.tenantId}::uuid,x.id,x."companyId",x.code,'2024-01-01'::date from jsonb_to_recordset(${JSON.stringify(people)}::jsonb)x(id uuid,"companyId" uuid,code text)`);
 const own=await hire('Fictional scale CTRO',extra[7].id,(await owner.db.insert(department).values({tenantId:b.tenantId,companyId:extra[7].id,name:'Scale department'}).returning())[0].id);
 const c=await ctro('group',own.personId);
 const libraries=await setupRewardLibrariesFixture(adminCtx(b),YEAR);
 const input={year:YEAR,settings},yearPreview=await previewRewardYear(adminCtx(b),input);await createRewardYear(adminCtx(b),input,yearPreview.digest,reason);
 await saveRewardPatBatch(adminCtx(b),{year:YEAR,mode:'active',reason:'Fictional scale PAT for seventy companies',rows:ids.map(companyId=>({companyId,expectedRevision:0,inputs:pat}))});
 const draft=(await rewardReviewPlans(adminCtx(b),{year:YEAR})).rows;expect(draft).toHaveLength(70);
 const edits=draft.map(r=>({companyId:r.companyId,expectedRevision:r.revision,planType:'standard' as const,reason:'',salaryVersionId:libraries.salary,bonusVersionId:libraries.bonus,salaryReviewed:true,bonusReviewed:true,branchAcknowledged:false}));
 const raw={year:YEAR,edits},preview=await previewRewardPlanGrid(adminCtx(b),raw);await saveRewardPlanGrid(adminCtx(b),raw,preview.digest,reason);
 const grStarted=performance.now(),grView=await rewardReviewPlans(adminCtx(b),{year:YEAR}),grMs=performance.now()-grStarted;
 const started=performance.now(),view=await rewardReviewPlans(c,{year:YEAR}),ctroMs=performance.now()-started;
 const scoped=await rewardReviewPlans(c,{year:YEAR,filters:{businessUnitId:units[7].id}});
 expect(grView.rows.map(r=>r.status)).toEqual(grView.rows.map(()=>'ready'));
 expect(view.rows.map(r=>[r.companyId,r.headcount,r.canEdit])).toEqual(grView.rows.map(r=>[r.companyId,r.headcount,true]));
 expect(view.rows.map(r=>[r.companyId,r.status])).toEqual(grView.rows.map(r=>[r.companyId,r.companyId===extra[7].id?'own-pay':'ready']));
 expect(view.coverage).toMatchObject({total:70,ready:69});expect(grView.coverage).toMatchObject({total:70,ready:70});
 expect(scoped.rows.map(r=>[r.companyId,r.status])).toEqual([[extra[7].id,'own-pay']]);
 console.info(JSON.stringify({measurement:'reward-review-plans-ctro-70-company-1000-employment',companies:70,employments:1001,groupRewardsMs:grMs,ctroMs}));
},360_000);

/** On an installation the owner-owned definers run as the restricted ai_hr_owner (NOSUPERUSER, NOBYPASSRLS), and every
 * forced table they read or write applies its policies to them; CI builds the database as a superuser, which bypasses
 * both. This case gives the migration owner's tables and functions to ai_hr_owner inside one transaction, creates a
 * CTRO review through the worker step as the application role, checks the result and rolls everything back. */
it('creates a CTRO review under the restricted owner, as on an installation',async()=>{
 await groupRewards();const c=await ctro('group');await hire('Plain person restricted',b.companyId,b.deptA);await readyYear([b.companyId]);
 const rollback=new Error('rollback-restricted-owner');let verified=false;
 try{await owner.withTenant(c,async tx=>{
  const[role]=await tx.execute<{rolsuper:boolean;rolbypassrls:boolean}>(sql`select rolsuper,rolbypassrls from pg_roles where rolname='ai_hr_owner'`);
  expect(role).toEqual({rolsuper:false,rolbypassrls:false});
  await tx.execute(sql.raw(`DO $restricted$ DECLARE r record; me name:=current_user; BEGIN
   EXECUTE 'GRANT USAGE,CREATE ON SCHEMA public,app TO ai_hr_owner';
   -- The installation DBA prerequisite (deploy/runner-control/rewards-deletion-role-prerequisite.sql, verified by
   -- deploy/deploy.sh before activation): app.reward_setup_allowed is owned by ai_hr_reward_setup_reader, and the owner
   -- definers (the 5620 creator, and since 7710 the Review Plans rows and the worker's authority) call it as ai_hr_owner.
   EXECUTE 'GRANT EXECUTE ON FUNCTION app.reward_setup_allowed(uuid,text) TO ai_hr_owner';
   -- Grants a migration made to the migration owner (for example 3701's EXECUTE on the organisation source readers to
   -- the native owner of app.company_org_mapping_at) went to ai_hr_owner on an installation; here they went to the
   -- superuser that built the database, so they follow the ownership to ai_hr_owner.
   FOR r IN SELECT DISTINCT p.oid::regprocedure AS fn FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace CROSS JOIN LATERAL aclexplode(p.proacl) a
    WHERE n.nspname IN('public','app') AND pg_get_userbyid(p.proowner)<>me AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname=me) AND a.privilege_type='EXECUTE' LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO ai_hr_owner',r.fn);
   END LOOP;
   FOR r IN SELECT DISTINCT c.oid::regclass AS rel,c.relkind,a.privilege_type AS priv FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL aclexplode(c.relacl) a
    WHERE n.nspname IN('public','app') AND pg_get_userbyid(c.relowner)<>me AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname=me) LOOP
    EXECUTE format('GRANT %s ON %s %s TO ai_hr_owner',r.priv,CASE r.relkind WHEN 'S' THEN 'SEQUENCE' ELSE 'TABLE' END,r.rel);
   END LOOP;
   -- As test/employee-home-sharing-restricted-owner: the staged-row predicate reads this table inside owner definers.
   IF to_regclass('app.import_attempt_release') IS NOT NULL THEN EXECUTE 'GRANT SELECT ON app.import_attempt_release TO ai_hr_owner'; END IF;
   FOR r IN SELECT c.oid::regclass AS rel,c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname IN('public','app') AND c.relkind IN('r','p','v','m') AND pg_get_userbyid(c.relowner)=me
     AND NOT EXISTS(SELECT 1 FROM pg_depend d WHERE d.classid='pg_class'::regclass AND d.objid=c.oid AND d.deptype='e') LOOP
    EXECUTE format('ALTER %s %s OWNER TO ai_hr_owner',CASE r.relkind WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW' ELSE 'TABLE' END,r.rel);
   END LOOP;
   FOR r IN SELECT p.oid::regprocedure AS fn,p.prokind FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname IN('public','app') AND pg_get_userbyid(p.proowner)=me
     AND NOT EXISTS(SELECT 1 FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e') LOOP
    EXECUTE format('ALTER %s %s OWNER TO ai_hr_owner',CASE r.prokind WHEN 'p' THEN 'PROCEDURE' WHEN 'a' THEN 'AGGREGATE' ELSE 'FUNCTION' END,r.fn);
   END LOOP;
  END $restricted$`));
  const[owned]=await tx.execute<{owner:string;force:boolean}>(sql`select pg_get_userbyid(relowner)::text as owner,relforcerowsecurity as force from pg_class where oid='public.reward_governance'::regclass`);
  expect(owned).toEqual({owner:'ai_hr_owner',force:true});
  const[fn]=await tx.execute<{owner:string}>(sql`select pg_get_userbyid(proowner)::text as owner from pg_proc where oid='app.reward_config_created_unit_complete(uuid,jsonb,jsonb,text,jsonb,bigint,bigint)'::regprocedure`);expect(fn.owner).toBe('ai_hr_owner');
  await tx.execute(sql`SET LOCAL ROLE ai_hr_app`);
  const outcome=await rewardPlanReviewsJobHandler.applyStepTx(tx,c,{} as never,{seq:0,kind:'company',row_num:1,payload:{companyId:b.companyId,year:YEAR}},new Map());
  expect(outcome).toMatchObject({counters:{created:1}});
  await tx.execute(sql`RESET ROLE`);
  const[unit]=await tx.execute<{id:string;governance:number;basis:number;members:number;entries:number;leases:number}>(sql`select u.id,
   (select count(*)::int from reward_governance g where g.unit_id=u.id) as governance,(select count(*)::int from reward_pat_basis p where p.unit_id=u.id) as basis,
   (select count(*)::int from reward_member m where m.unit_id=u.id) as members,(select count(*)::int from reward_entry e where e.unit_id=u.id) as entries,
   (select count(*)::int from app.reward_config_creation_lease) as leases
   from reward_unit u join reward_company_year_review r on r.unit_id=u.id where r.company_id=${b.companyId}::uuid and r.year=${YEAR}`);
  expect(unit).toMatchObject({governance:1,basis:1,members:0,entries:1,leases:0});
  verified=true;throw rollback;
 });}catch(error){if(error!==rollback)throw error;}
 expect(verified).toBe(true);expect(await unitOf(b.companyId)).toBeUndefined();
},240_000);
