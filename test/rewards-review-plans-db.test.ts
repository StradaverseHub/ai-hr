/** Approved 0c0d8710: native year/company ownership, current authority, and exact set-based grid counts. */
import {randomUUID} from 'node:crypto';
import {beforeAll,beforeEach,afterAll,it,expect} from 'vitest';
import {sql} from 'drizzle-orm';
import {adminCtx,entitledCtx,createAppUser,setModule,owner,migrateTestDb,resetDb,seedBase,closeAll,type Base} from './harness';
import {withTenant,type SessionContext} from '../db/client';
import {businessUnit,company,department,employment,person,reportingLine,roleAssignment} from '../db/schema';
import {hireEmployee} from '../core/org';
import {setCompensation} from '../core/comp';
import {createRewardUnit} from '../packs/rewards/service';
import {setRewardMember} from './rewards-access-fixture';
import {setupChecker,setupCompanyStructureFixture,setupRewardLibrariesFixture,confirmFixturePat,ensureFixtureWholeGroupGroupRewards} from './rewards-setup-fixture';
import {changeCompanyRegistrationClassification} from '../core/company-registration-readiness';
import {defaultPolicy} from '../packs/rewards/model';
import {rewardReviewPlans,previewRewardYear,createRewardYear,previewRewardPlanGrid,refreshRewardPlanGridReview,saveRewardPlanGrid,rewardPlanBulkEdits,enqueueRewardPlanReviews,type RewardPlanGridEdit} from '../packs/rewards/review-plans';
import {rewardPlanReviewsJobHandler} from '../packs/rewards/review-plans-job';
import {publishBusinessUnits,publishLegacyGroupStructureMapping} from './helpers/company-business-unit-fixture';
import {todayInKualaLumpur} from '../lib/hr-date';
import {keepCarriedRewardsAdmin} from './helpers/rewards-owner';
let b:Base,bu:string;
const reason='Approved annual configuration for fictional companies';
const settings={effectiveFrom:'2027-01-01',joinedBefore:'2026-10-01',confirmedBy:'2026-12-31',activeAsOf:'2026-12-31',blockedFrom:'2026-10-01',blockedTo:'2026-12-31',snapshotDate:'2026-01-01'};
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{await resetDb();b=await seedBase();await setModule(b.tenantId,'rewards','active');await setupChecker(adminCtx(b));await keepCarriedRewardsAdmin(adminCtx(b));
 // 5785648f: a review can only be created while an eligible whole-group Group Rewards exists.
 await ensureFixtureWholeGroupGroupRewards(b.tenantId);const[u]=await owner.db.insert(businessUnit).values({tenantId:b.tenantId,companyId:b.companyId,code:'PLAN',name:'Plan Business Unit',label:'Plan Business Unit'}).returning();bu=u.id;await setupCompanyStructureFixture(adminCtx(b),[{companyId:b.companyId,businessUnitId:bu}],settings.snapshotDate);});
async function createYear(){const input={year:2026,settings};const preview=await previewRewardYear(adminCtx(b),input);return createRewardYear(adminCtx(b),input,preview.digest,reason);}
const toEdit=(r:Awaited<ReturnType<typeof rewardReviewPlans>>['rows'][number]):RewardPlanGridEdit=>({companyId:r.companyId,expectedRevision:r.revision,planType:r.planType,reason:r.reason,salaryVersionId:r.salaryVersionId,bonusVersionId:r.bonusVersionId,salaryReviewed:r.salarySuggestion.reviewed,bonusReviewed:r.bonusSuggestion.reviewed,branchAcknowledged:r.branchAcknowledged});
it('creates one draft including an incomplete choice, refuses duplicate years and stale edits, and audits the human actor',async()=>{
 await owner.db.execute(sql`insert into reward_company_exclusion(tenant_id,company_id,year,reason,created_by,award_type)values(${b.tenantId}::uuid,${b.companyId}::uuid,2026,'Existing uploaded participation must be retained',${b.adminUserId}::uuid,'uploaded')`);
 expect(await createYear()).toEqual({year:2026,created:1});
 const view=await rewardReviewPlans(adminCtx(b),{year:2026});expect(view.rows.map(r=>[r.companyId,r.status,r.headcount])).toEqual([[b.companyId,'draft',0]]);expect(view.coverage).toMatchObject({total:1,ready:0,missingSalary:1,missingBonus:1,missingPat:1});expect(view.rows[0].planType).toBe('uploaded');
 await expect(createYear()).rejects.toThrow(/already exists/);
 const edit={...toEdit(view.rows[0]),planType:'no_awards' as const,reason:'This legal entity has no awards this year'};const raw={year:2026,edits:[edit]},preview=await previewRewardPlanGrid(adminCtx(b),raw);await saveRewardPlanGrid(adminCtx(b),raw,preview.digest,reason);
 await expect(saveRewardPlanGrid(adminCtx(b),raw,preview.digest,reason)).rejects.toThrow(/changed/);
 const beforeRefresh=await rewardReviewPlans(adminCtx(b),{year:2026}),refreshed=await refreshRewardPlanGridReview(adminCtx(b),raw);expect(refreshed.input).toEqual({...raw,edits:[{...edit,expectedRevision:beforeRefresh.rows[0].revision}]});expect((await rewardReviewPlans(adminCtx(b),{year:2026})).rows).toEqual(beforeRefresh.rows);
 const stored=await owner.db.execute<{plan_type:string;award_type:string}>(sql`select p.plan_type,e.award_type from reward_plan_year_company p join reward_company_exclusion e on e.tenant_id=p.tenant_id and e.company_id=p.company_id and e.year=p.year and e.ended_at is null where p.tenant_id=${b.tenantId}::uuid`);expect(stored).toEqual([{plan_type:'no_awards',award_type:'no_awards'}]);
 const events=await owner.db.execute<{actor_id:string;event_type:string}>(sql`select actor_id,event_type from domain_event where tenant_id=${b.tenantId}::uuid and event_type in('reward-plan.created','reward-plan.changed') order by sequence`);expect(events).toEqual([{actor_id:b.adminUserId,event_type:'reward-plan.created'},{actor_id:b.adminUserId,event_type:'reward-plan.changed'}]);
});
it('activates reviewed choices only with PAT, queues company work, and the worker resumes without duplicating reviews',async()=>{
 const libraries=await setupRewardLibrariesFixture(adminCtx(b),2026);await createYear();
 const view=await rewardReviewPlans(adminCtx(b),{year:2026}),edit={...toEdit(view.rows[0]),salaryVersionId:libraries.salary,bonusVersionId:libraries.bonus,salaryReviewed:true,bonusReviewed:true};
 let raw={year:2026,edits:[edit]},preview=await previewRewardPlanGrid(adminCtx(b),raw);await saveRewardPlanGrid(adminCtx(b),raw,preview.digest,reason);
 expect((await rewardReviewPlans(adminCtx(b),{year:2026})).rows[0].status).toBe('draft');
 await confirmFixturePat(adminCtx(b),b.companyId,2026,{targetCents:1000,forecastCents:null,actualCents:0,targetMonthsBp:20000});
 const fresh=await rewardReviewPlans(adminCtx(b),{year:2026});raw={year:2026,edits:[{...edit,expectedRevision:fresh.rows[0].revision}]};preview=await previewRewardPlanGrid(adminCtx(b),raw);await saveRewardPlanGrid(adminCtx(b),raw,preview.digest,reason);
 expect((await rewardReviewPlans(adminCtx(b),{year:2026})).coverage.ready).toBe(1);
 const queued=await enqueueRewardPlanReviews(adminCtx(b),{year:2026});expect(queued.jobId).toMatch(/^[a-f0-9-]{36}$/);
 const apply=()=>withTenant(adminCtx(b),tx=>rewardPlanReviewsJobHandler.applyStepTx(tx,adminCtx(b),{} as never,{seq:0,kind:'company',row_num:1,payload:{companyId:b.companyId,year:2026}},new Map()));
 await apply();await apply();expect((await owner.db.execute<{n:number}>(sql`select count(*)::int as n from reward_company_year_review where tenant_id=${b.tenantId}::uuid and year=2026`))[0].n).toBe(1);
 // The grid-created review is completed exactly once: governance row, digest and one reward-unit.created stamp.
 const [done]=await owner.db.execute<{governance:number;digest:string|null;created:number;basis:number}>(sql`select (select count(*)::int from reward_governance g where g.unit_id=r.unit_id) as governance,u.policy->>'unitGovernanceDigest' as digest,
  (select count(*)::int from domain_event e where e.tenant_id=r.tenant_id and e.aggregate_id=r.unit_id and e.event_type='reward-unit.created') as created,(select count(*)::int from reward_pat_basis p where p.unit_id=r.unit_id) as basis
  from reward_company_year_review r join reward_unit u on u.id=r.unit_id where r.tenant_id=${b.tenantId}::uuid and r.year=2026`);
 expect(done.governance).toBe(1);expect(done.digest).toMatch(/^[0-9a-f]{64}$/);expect(done.created).toBe(1);expect(done.basis).toBe(1);
 expect(await rewardPlanBulkEdits(adminCtx(b),{year:2026,operation:'accept-suggestions'})).toEqual([]);
},90_000);
it('admits scoped HR only to their rows, refuses a new year and raw cross-company writes, and keeps EC view only',async()=>{
 await createYear();const[p]=await owner.db.insert(person).values({tenantId:b.tenantId,fullName:'Fictional scoped HR',primaryEmail:randomUUID()+'@review-plans.test'}).returning();const userId=await createAppUser(b.tenantId,p.id,'employee');await owner.db.insert(roleAssignment).values({tenantId:b.tenantId,appUserId:userId,companyId:b.companyId,role:'hr_admin'});const scoped:SessionContext={...adminCtx(b),userId,personId:p.id,roles:['hr_admin'],grants:[{role:'hr_admin',companyId:b.companyId}]};await keepCarriedRewardsAdmin(scoped);
 const view=await rewardReviewPlans(scoped,{year:2026});expect(view.rows.map(r=>r.companyId)).toEqual([b.companyId]);expect(view.canCreateYear).toBe(false);expect(view.rows[0].canEdit).toBe(true);
 await expect(previewRewardYear(scoped,{year:2027,settings})).rejects.toThrow(/Whole-group/);
 const [other]=await owner.db.insert(company).values({tenantId:b.tenantId,legalName:'Outside scoped HR'}).returning();
 await expect(withTenant(scoped,tx=>tx.execute(sql`insert into reward_plan_year_company(tenant_id,year,company_id)values(app.current_tenant_id(),2026,${other.id}::uuid)`))).rejects.toThrow();
 const[ecPerson]=await owner.db.insert(person).values({tenantId:b.tenantId,fullName:'Fictional EC',primaryEmail:randomUUID()+'@review-plans.test'}).returning();await owner.db.insert(employment).values({tenantId:b.tenantId,companyId:b.companyId,personId:ecPerson.id,hiredOn:'2024-01-01',employeeCode:'EC-PLAN'});const ecUser=await createAppUser(b.tenantId,ecPerson.id,'employee');await owner.db.execute(sql`insert into reward_group_role_grant(tenant_id,user_id,role,active,revision)values(${b.tenantId}::uuid,${ecUser}::uuid,'ec',true,1)`);
 const ec:SessionContext={...adminCtx(b),userId:ecUser,personId:ecPerson.id,roles:['employee'],grants:[{role:'employee',companyId:null}]};const ecView=await rewardReviewPlans(ec,{year:2026});expect(ecView.canEdit).toBe(false);expect(ecView.rows.every(r=>!r.canEdit)).toBe(true);
});
it('reads seventy companies and a thousand employments with independent ordered counts and company filtering',async()=>{
 // At least three times the observed legacy fixture duration; hosted setup publishes one real group mapping.
 const extra=await owner.db.insert(company).values(Array.from({length:69},(_,i)=>({tenantId:b.tenantId,legalName:`Fictional legal employer ${String(i).padStart(2,'0')}`}))).returning();
 const units=await owner.db.insert(businessUnit).values(extra.map((c,i)=>({tenantId:b.tenantId,companyId:c.id,code:`BU${i}`,name:`Business Unit ${String(i).padStart(2,'0')}`}))).returning();
 await setupCompanyStructureFixture(adminCtx(b),extra.map((c,i)=>({companyId:c.id,businessUnitId:units[i].id})),settings.snapshotDate);
 const ids=[b.companyId,...extra.map(c=>c.id)],people=Array.from({length:1000},(_,i)=>({id:randomUUID(),companyId:ids[i%ids.length],name:`Fictional scale person ${i}`,email:randomUUID()+'@review-plans-scale.test',code:`RP${i}`}));
 await owner.db.execute(sql`insert into person(id,tenant_id,full_name,primary_email)select x.id,${b.tenantId}::uuid,x.name,x.email from jsonb_to_recordset(${JSON.stringify(people)}::jsonb)x(id uuid,name text,email text)`);
 await owner.db.execute(sql`insert into employment(tenant_id,person_id,company_id,employee_code,hired_on)select ${b.tenantId}::uuid,x.id,x."companyId",x.code,'2024-01-01'::date from jsonb_to_recordset(${JSON.stringify(people)}::jsonb)x(id uuid,"companyId" uuid,code text)`);
 const createStarted=performance.now();expect(await createYear()).toEqual({year:2026,created:70});const createMs=performance.now()-createStarted;
 const readStarted=performance.now(),view=await rewardReviewPlans(adminCtx(b),{year:2026}),readMs=performance.now()-readStarted;expect(view.rows).toHaveLength(70);expect(view.coverage.total).toBe(70);expect(view.rows.reduce((n,r)=>n+r.headcount,0)).toBe(1000);
 const expectedCounts=new Map(ids.map(id=>[id,people.filter(p=>p.companyId===id).length]));expect(view.rows.map(r=>[r.companyId,r.headcount])).toEqual(view.rows.map(r=>[r.companyId,expectedCounts.get(r.companyId)]));
 const filtered=await rewardReviewPlans(adminCtx(b),{year:2026,filters:{businessUnitId:bu}});expect(filtered.rows.map(r=>r.companyId)).toEqual([b.companyId]);expect(filtered.coverage.total).toBe(1);expect(filtered.rows[0].headcount).toBe(15);
 expect(view.rows.map(r=>[r.businessUnit??'',r.company,r.companyId])).toEqual([...view.rows].sort((a,b)=>(a.businessUnit??'').localeCompare(b.businessUnit??'')||a.company.localeCompare(b.company)||a.companyId.localeCompare(b.companyId)).map(r=>[r.businessUnit??'',r.company,r.companyId]));
 const edits=view.rows.map(r=>({...toEdit(r),reason:'Measured set-based configuration update'})),input={year:2026,edits},preview=await previewRewardPlanGrid(adminCtx(b),input),saveStarted=performance.now();await saveRewardPlanGrid(adminCtx(b),input,preview.digest,reason);const saveMs=performance.now()-saveStarted;
 console.info(JSON.stringify({measurement:'reward-review-plans-70-company-1000-employment',companies:70,employments:1000,createMs,saveMs,readMs,coverage:view.coverage.total,headcount:view.rows.reduce((n,r)=>n+r.headcount,0)}));

},180_000);
it('holds the worker Access lock shared so ordinary protected reads overlap a paused bulk chunk',async()=>{
 let ready!:()=>void,release!:()=>void;const acquired=new Promise<void>(r=>ready=r),continueWork=new Promise<void>(r=>release=r);
 const worker=withTenant(adminCtx(b),async tx=>{await rewardPlanReviewsJobHandler.beginChunkTx!(tx,adminCtx(b),{} as never);ready();await continueWork;});
 await acquired;
 try{const ordinary=await withTenant(adminCtx(b),async tx=>{await tx.execute(sql`select app.access_workforce_write_lock()`);return(await tx.execute<{n:number}>(sql`select count(*)::int as n from company where tenant_id=app.current_tenant_id()`))[0].n;});expect(ordinary).toBeGreaterThan(0);}finally{release();await worker;}
},15_000);
it('consumes company-change nominations once and refuses a forged native rebind lease',async()=>{
 await createYear();const[next]=await owner.db.insert(company).values({tenantId:b.tenantId,legalName:'Fictional newly eligible employer'}).returning();const[unit]=await owner.db.insert(businessUnit).values({tenantId:b.tenantId,companyId:next.id,code:'NEXT',name:'New employer BU'}).returning();
 await setupCompanyStructureFixture(adminCtx(b),[{companyId:next.id,businessUnitId:unit.id}],'2026-01-01');
 for(let i=0;i<4;i++)await owner.client.begin(tx=>tx`select app.reward_review_plan_company_tick()`);
 const rows=await owner.db.execute<{company_id:string;plan_version_id:string|null}>(sql`select company_id,plan_version_id from reward_plan_year_company where tenant_id=${b.tenantId}::uuid and year=2026 order by company_id`);expect(rows).toHaveLength(2);expect(rows.find(r=>r.company_id===next.id)?.plan_version_id).toBeNull();
 const events=await owner.db.execute<{payload:{companyId:string;year:number}}>(sql`select payload from domain_event where tenant_id=${b.tenantId}::uuid and event_type='reward-plan.company-added'`);expect(events.map(e=>[e.payload.companyId,e.payload.year])).toEqual([[next.id,2026]]);
 await withTenant(adminCtx(b),async tx=>{await tx.execute(sql`select set_config('app.reward_review_plan_writing',txid_current()::text,true)`);const[r]=await tx.execute<{allowed:boolean}>(sql`select app.reward_review_plan_writing() as allowed`);expect(r.allowed).toBe(false);});
 await expect(withTenant(adminCtx(b),tx=>tx.execute(sql`insert into app.reward_review_plan_write_lease values(app.current_tenant_id(),txid_current())`))).rejects.toThrow();
},90_000);

it('captures an existing mapped company becoming eligible and creates its open-year draft from that exact committed event',async()=>{
 await changeCompanyRegistrationClassification(adminCtx(b),{companyId:b.companyId,entityKind:'legal_entity',isTestEntity:true,expectedRevision:0});
 const input={year:2026,settings},preview=await previewRewardYear(adminCtx(b),input);expect(await createRewardYear(adminCtx(b),input,preview.digest,reason)).toEqual({year:2026,created:0});
 for(let i=0;i<4;i++)await owner.client.begin(tx=>tx`select app.reward_review_plan_company_tick()`);
 expect((await rewardReviewPlans(adminCtx(b),{year:2026})).rows).toEqual([]);
 await changeCompanyRegistrationClassification(adminCtx(b),{companyId:b.companyId,entityKind:'legal_entity',isTestEntity:false,expectedRevision:1});
 const[event]=await owner.db.execute<{id:string}>(sql`select id from domain_event where tenant_id=${b.tenantId}::uuid and event_type='company.registration-classification.changed' and payload->'after'->>'isTestEntity'='false' order by sequence desc limit 1`);
 expect(event).toBeTruthy();expect(await owner.db.execute(sql`select event_id from app.reward_review_plan_company_outbox where event_id=${event.id}::uuid`)).toHaveLength(1);
 for(let i=0;i<3;i++)await owner.client.begin(tx=>tx`select app.reward_review_plan_company_tick()`);
 const view=await rewardReviewPlans(adminCtx(b),{year:2026});expect(view.rows.map(r=>[r.companyId,r.status])).toEqual([[b.companyId,'draft']]);
 const notices=await owner.db.execute<{payload:{sourceEventId:string;companyId:string;year:number}}>(sql`select payload from domain_event where tenant_id=${b.tenantId}::uuid and event_type='reward-plan.company-added'`);expect(notices.map(n=>[n.payload.sourceEventId,n.payload.companyId,n.payload.year])).toEqual([[event.id,b.companyId,2026]]);
},90_000);

it('retains company year choices through a bounded administrator-only boolean even when setup rows are hidden',async()=>{
 await createYear();
 const adminUser=await createAppUser(b.tenantId,null,'hr_admin'),employeeUser=await createAppUser(b.tenantId,null,'employee');
 const genericAdmin:SessionContext={...adminCtx(b),userId:adminUser,personId:null,roles:['hr_admin'],grants:[{role:'hr_admin',companyId:null}]};
 const employee:SessionContext={...adminCtx(b),userId:employeeUser,personId:null,roles:['employee'],grants:[{role:'employee',companyId:null}]};
 // Board 44c00a5d (8070): HR Admin's plan row is always Full (locked), so the setup rows are hidden here by a read-only
 // View as session instead of a narrowed cell (written as the owner, triggers off, as a fixture).
 await owner.db.transaction(async tx=>{await tx.execute(sql`set local session_replication_role=replica`);
  await tx.execute(sql`insert into reward_access_view_session(tenant_id,viewer_id,target_id)values(${b.tenantId}::uuid,${adminUser}::uuid,${employeeUser}::uuid)`);});
 const foreign=await seedBase();
 await owner.db.execute(sql`insert into reward_plan_year(tenant_id,year,settings)values(${foreign.tenantId}::uuid,2026,'{}'::jsonb)`);
 await owner.db.execute(sql`insert into reward_plan_year_company(tenant_id,year,company_id)values(${foreign.tenantId}::uuid,2026,${foreign.companyId}::uuid)`);
 const read=(ctx:SessionContext,id:string)=>withTenant(ctx,async tx=>(await tx.execute<{used:boolean}>(sql`select app.reward_plan_company_in_use(${id}::uuid) as used`))[0].used);
 expect(await withTenant(genericAdmin,tx=>tx.execute(sql`select company_id from reward_plan_year_company where tenant_id=app.current_tenant_id()`))).toEqual([]);
 expect(await read(genericAdmin,b.companyId)).toBe(true);expect(await read(employee,b.companyId)).toBe(false);
 expect(await read(genericAdmin,foreign.companyId)).toBe(false);expect(await read(genericAdmin,randomUUID())).toBe(false);
 expect(await withTenant(genericAdmin,tx=>tx.execute(sql`select current_user as caller`))).toEqual([{caller:'ai_hr_app'}]);
 const [helper]=await owner.db.execute<{app:boolean;public:boolean}>(sql`select has_function_privilege('ai_hr_app','app.reward_plan_company_in_use(uuid)','EXECUTE') as app,exists(select 1 from aclexplode(p.proacl)a where a.grantee=0) as public from pg_proc p where p.oid='app.reward_plan_company_in_use(uuid)'::regprocedure`);
 expect(helper).toEqual({app:true,public:false});
});

/** Grid completion (found during 9f987772): the Review Plans job and createRewardUnitTx complete a review identically. */
const UUID=/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g,SHA=/\b[0-9a-f]{64}\b/g;
/** Ids differ between the two companies' reviews by construction; each is replaced by its first-appearance position. */
function canonical(value:unknown){const seen=new Map<string,string>();return JSON.parse(JSON.stringify(value).replace(SHA,'<sha256>').replace(UUID,id=>{if(!seen.has(id))seen.set(id,'<id'+seen.size+'>');return seen.get(id)!;}).replace(/"[AB]-(PLAIN|ECREP)"/g,'"X-$1"'));}
async function reviewSnapshot(unitId:string){
 const [unit]=await owner.db.execute<{policy:Record<string,unknown>;status:string;snapshot:string;preparation:boolean;revision:number}>(sql`select policy,status,snapshot_date::text as snapshot,preparation_required as preparation,revision from reward_unit where id=${unitId}::uuid`);
 const entries=await owner.db.execute<{source:{name:string}&Record<string,unknown>;facts:Record<string,unknown>;recommendation:Record<string,unknown>}>(sql`select source,facts,recommendation from reward_entry where unit_id=${unitId}::uuid order by source->>'name'`);
 const governance=await owner.db.execute<{state:unknown}>(sql`select state from reward_governance where unit_id=${unitId}::uuid`);
 const projection=await owner.db.execute<{snapshot:unknown}>(sql`select snapshot from reward_governance_public where unit_id=${unitId}::uuid`);
 const basis=await owner.db.execute(sql`select engine_basis,standard_payroll,h_payroll from reward_pat_basis where unit_id=${unitId}::uuid`);
 const created=await owner.db.execute<{payload:unknown;actor_id:string}>(sql`select payload,actor_id from domain_event where aggregate_id=${unitId}::uuid and event_type='reward-unit.created' order by sequence`);
 return {unit,entries,governance,projection,basis,created};
}
it('completes a grid-created review exactly as createRewardUnitTx does, and both take EC floors from the reporting line',async()=>{
 const admin=await entitledCtx(b),A=b.companyId;
 const[other]=await owner.db.insert(company).values({tenantId:b.tenantId,legalName:'Fictional grid employer'}).returning(),B=other.id;
 const[buB]=await owner.db.insert(businessUnit).values({tenantId:b.tenantId,companyId:B,code:'GRID',name:'Grid Business Unit',label:'Grid Business Unit'}).returning();
 await setupCompanyStructureFixture(adminCtx(b),[{companyId:B,businessUnitId:buB.id}],settings.snapshotDate);
 // The chairman works in a third, unmapped company, so neither review's roster contains them.
 const[outside]=await owner.db.insert(company).values({tenantId:b.tenantId,legalName:'Fictional chairman office'}).returning();
 const[deptB]=await owner.db.insert(department).values({tenantId:b.tenantId,companyId:B,name:'Grid department'}).returning();
 const[deptC]=await owner.db.insert(department).values({tenantId:b.tenantId,companyId:outside.id,name:'Chairman office'}).returning();
 const hire=async(companyId:string,departmentId:string,code:string,fullName:string)=>{
  const h=await hireEmployee(admin,{person:{fullName,primaryEmail:randomUUID()+'@grid-completion.test'},companyId,departmentId,employmentType:'full_time',hiredOn:'2024-01-01',employeeCode:code});
  await setCompensation(admin,{employmentId:h.employmentId,basicSalary:5000,effectiveFrom:'2024-01-01'});
  const[e]=await owner.db.select({personId:employment.personId}).from(employment).where(sql`${employment.id}=${h.employmentId}::uuid`);return{employmentId:h.employmentId,personId:e.personId};
 };
 const chairman=await hire(outside.id,deptC.id,'C-CHAIR','Fictional chairman');
 const reports:Record<string,string>={};
 for(const [prefix,companyId,departmentId] of [['A',A,b.deptA],['B',B,deptB.id]] as const){
  await hire(companyId,departmentId,prefix+'-PLAIN','Plain person');
  const ec=await hire(companyId,departmentId,prefix+'-ECREP','EC report');reports[prefix]=ec.employmentId;
  await owner.db.insert(reportingLine).values({tenantId:b.tenantId,subordinateEmploymentId:ec.employmentId,managerEmploymentId:chairman.employmentId,lineType:'administrative',validFrom:'2024-01-01'});
 }
 const libraries=await setupRewardLibrariesFixture(adminCtx(b),2026);await createYear();
 const pat={targetCents:100000,forecastCents:null,actualCents:120000,targetMonthsBp:20000};
 await confirmFixturePat(adminCtx(b),A,2026,pat);await confirmFixturePat(adminCtx(b),B,2026,pat);
 const view=await rewardReviewPlans(adminCtx(b),{year:2026}),rows=view.rows.filter(r=>r.companyId===A||r.companyId===B);expect(rows.map(r=>r.companyId).sort()).toEqual([A,B].sort());
 const raw={year:2026,edits:rows.map(r=>({...toEdit(r),salaryVersionId:libraries.salary,bonusVersionId:libraries.bonus,salaryReviewed:true,bonusReviewed:true}))},preview=await previewRewardPlanGrid(adminCtx(b),raw);await saveRewardPlanGrid(adminCtx(b),raw,preview.digest,reason);
 const ready=(await rewardReviewPlans(adminCtx(b),{year:2026})).rows.filter(r=>r.companyId===A||r.companyId===B);expect(ready.map(r=>r.status)).toEqual(['ready','ready']);
 // Company A through createRewardUnitTx (the plan made active first, as the job does), company B through the grid job.
 await withTenant(adminCtx(b),tx=>tx.execute(sql`select app.reward_review_plan_activate(2026,${A}::uuid)`));
 const [planA]=await owner.db.execute<{version:string;cycle:string}>(sql`select c.plan_version_id as version,s.cycle_name as cycle from reward_plan_company c join reward_plan_setup s on s.tenant_id=c.tenant_id and s.version_id=c.plan_version_id where c.tenant_id=${b.tenantId}::uuid and c.company_id=${A}::uuid and c.year=2026`);
 const unitA=await createRewardUnit(adminCtx(b),{name:planA.cycle,year:2026,companyId:A,businessUnitId:bu,snapshotDate:settings.snapshotDate,approvedPlanVersionId:planA.version});
 await enqueueRewardPlanReviews(adminCtx(b),{year:2026,companyIds:[B]});
 const outcome=await withTenant(adminCtx(b),tx=>rewardPlanReviewsJobHandler.applyStepTx(tx,adminCtx(b),{} as never,{seq:0,kind:'company',row_num:1,payload:{companyId:B,year:2026}},new Map()));
 const unitB=String((outcome as {result?:{unitId?:string}}).result?.unitId);expect(unitB).toMatch(/^[a-f0-9-]{36}$/);expect(unitB).not.toBe(unitA);
 const a=await reviewSnapshot(unitA),g=await reviewSnapshot(unitB);
 // Independent expectations first, so an empty pair of snapshots cannot compare equal.
 expect(g.entries.map(e=>e.source.name)).toEqual(['EC report','Plain person']);expect(g.governance).toHaveLength(1);expect(g.projection).toHaveLength(1);expect(g.basis).toHaveLength(1);
 expect(g.created).toHaveLength(1);expect(g.created[0]).toMatchObject({actor_id:b.adminUserId,payload:{employeeCount:2,sharedPolicyVersionId:expect.any(String),patVersionId:expect.any(String)}});
 expect(g.unit.policy.unitGovernanceDigest).toMatch(/^[0-9a-f]{64}$/);expect(g.unit.policy.unitGovernanceDigest).toBe(a.unit.policy.unitGovernanceDigest);
 expect(g.governance[0].state).toMatchObject({inputs:{targetCents:100000,actualCents:120000,targetMonthsBp:20000,branchRatings:{}},selection:{employmentIds:[],proposedBy:b.adminUserId,confirmedBy:null}});
 expect(g.governance[0].state).toEqual(a.governance[0].state);
 // No BG or EC seat exists on a new review, so neither path finds a floor at creation.
 expect(g.entries.map(e=>[e.source.name,e.facts.confidentiality,e.source.confidentialityFloor??null])).toEqual([['EC report','standard',null],['Plain person','standard',null]]);
 expect(canonical(g)).toEqual(canonical(a));
 // Seating the chairman as EC through the native access command floors their direct report in both reviews alike.
 const chairUser=await createAppUser(b.tenantId,chairman.personId,'employee');
 for(const unitId of [unitA,unitB])await setRewardMember(adminCtx(b),unitId,(await reviewSnapshot(unitId)).unit.revision,chairUser,'ec');
 const af=await reviewSnapshot(unitA),gf=await reviewSnapshot(unitB);
 for(const [snapshot,prefix] of [[af,'A'],[gf,'B']] as const)expect(snapshot.entries.map(e=>[e.source.name,e.facts.confidentiality,e.source.confidentialityFloor??null,(e.source.confidentialityReason as {managerEmploymentId?:string}|undefined)?.managerEmploymentId??null])).toEqual([['EC report','ec','ec',chairman.employmentId],['Plain person','standard',null,null]]);
 expect(reports.A).not.toBe(reports.B);
 expect(canonical(gf.entries)).toEqual(canonical(af.entries));
},240_000);

/** Board 347ff415: every company in scope is in the grid or "Companies left out", never both and never neither. */
/** A Business Unit change through the Organization page owner (board bdaae643). A company "losing" its Business Unit
 * is a kept mapping the removed Group structure page published without one (owner fixture): the page cannot write it. */
async function publishStructure(changes:{companyId:string;businessUnitId:string|null}[],effectiveOn:string){
 const ctx=adminCtx(b),checker=await setupChecker(ctx);
 const parents=await owner.db.execute<{id:string;parent:string|null}>(sql`select id,parent_company_id as parent from company where tenant_id=${b.tenantId}::uuid`);
 for(const c of changes.filter(c=>c.businessUnitId===null))await publishLegacyGroupStructureMapping({tenantId:b.tenantId,requestedBy:ctx.userId!,checkedBy:checker.userId!,effectiveOn,companyId:c.companyId,businessUnitId:null,parentCompanyId:parents.find(p=>p.id===c.companyId)?.parent??null});
 const units=changes.filter((c):c is {companyId:string;businessUnitId:string}=>c.businessUnitId!==null);
 if(units.length)await publishBusinessUnits(ctx,checker,{effectiveOn,changes:units,reason:'Independent review of fictional company Business Units'});
}
const newCompany=async(legalName:string,values:{currency?:string;archivedAt?:Date}={})=>(await owner.db.insert(company).values({tenantId:b.tenantId,legalName,...values}).returning())[0].id;
const newUnit=async(companyId:string,code:string)=>(await owner.db.insert(businessUnit).values({tenantId:b.tenantId,companyId,code,name:'Fictional unit '+code,label:'Fictional unit '+code}).returning())[0].id;
const tenantCompanyIds=async()=>(await owner.db.execute<{id:string}>(sql`select id from company where tenant_id=${b.tenantId}::uuid order by id`)).map(r=>r.id);
/** The partition, checked against an independent owner read of the tenant's companies. */
function expectPartition(view:Awaited<ReturnType<typeof rewardReviewPlans>>,all:string[]){
 const grid=view.rows.map(r=>r.companyId),out=view.excludedCompanies.map(c=>c.id);
 expect(all.length).toBeGreaterThan(0);expect(grid.filter(id=>out.includes(id))).toEqual([]);
 expect(view.coverage.total).toBe(grid.length);expect(grid.length+out.length).toBe(all.length);expect([...grid,...out].sort()).toEqual(all);
}
it('places every company exactly once with its reason, follows today\'s structure while the year is open and the snapshot once closed',async()=>{
 const foreign=await seedBase();
 const unplaced=await newCompany('Fictional unplaced employer'),archived=await newCompany('Fictional archived employer',{archivedAt:new Date()}),
  sgd=await newCompany('Fictional Singapore employer',{currency:'SGD'}),demo=await newCompany('Fictional demo employer');
 await changeCompanyRegistrationClassification(adminCtx(b),{companyId:demo,entityKind:'legal_entity',isTestEntity:true,expectedRevision:0});
 expect(await createYear()).toEqual({year:2026,created:1});
 let view=await rewardReviewPlans(adminCtx(b),{year:2026});const all=await tenantCompanyIds();
 expect(view.rows.map(r=>[r.companyId,r.businessUnitId])).toEqual([[b.companyId,bu]]);expectPartition(view,all);
 const reasons=new Map(view.excludedCompanies.map(c=>[c.id,c.reason]));
 expect([unplaced,archived,sgd,demo].map(id=>reasons.get(id))).toEqual(['no_business_unit','archived','currency','test']);
 // Fixable Group structure reasons are listed before company-level ones.
 expect(view.excludedCompanies.findIndex(c=>c.id===unplaced)).toBeLessThan(view.excludedCompanies.findIndex(c=>c.id===archived));
 expect(view.excludedCompanies.map(c=>c.id)).not.toContain(foreign.companyId);expect(view.rows.map(r=>r.companyId)).not.toContain(foreign.companyId);
 // Set up after the year's snapshot date: the open year takes it in on its own, before any outbox tick.
 const today=todayInKualaLumpur(),late=await newCompany('Fictional late employer'),lateUnit=await newUnit(late,'LATE');
 await publishStructure([{companyId:late,businessUnitId:lateUnit}],today);
 view=await rewardReviewPlans(adminCtx(b),{year:2026});
 expect(view.rows.find(r=>r.companyId===late)).toMatchObject({businessUnitId:lateUnit,revision:0,status:'draft'});
 expect(view.businessUnits.map(u=>u.id).sort()).toEqual([bu,lateUnit].sort());expectPartition(view,[...all,late].sort());
 // The outbox tick adds its draft row with the same day's structure; the grid shows that row.
 for(let i=0;i<4;i++)await owner.client.begin(tx=>tx`select app.reward_review_plan_company_tick()`);
 expect((await owner.db.execute(sql`select 1 from reward_plan_year_company where tenant_id=${b.tenantId}::uuid and year=2026 and company_id=${late}::uuid`))).toHaveLength(1);
 expect((await rewardReviewPlans(adminCtx(b),{year:2026})).rows.map(r=>r.companyId)).toContain(late);
 const later=await newCompany('Fictional later employer'),laterUnit=await newUnit(later,'LATER');await publishStructure([{companyId:later,businessUnitId:laterUnit}],today);
 // Closed, the year reads its stored snapshot date: a company it holds stays (no saved Business Unit yet), one it
 // never held is left out with the snapshot-day reason, and the Business Unit filter uses the same day.
 await owner.db.execute(sql`update reward_plan_year set is_open=false where tenant_id=${b.tenantId}::uuid and year=2026`);
 view=await rewardReviewPlans(adminCtx(b),{year:2026});
 expect(view.rows.map(r=>[r.companyId,r.businessUnitId]).sort()).toEqual([[b.companyId,bu],[late,null]].sort());
 expect(view.excludedCompanies.find(c=>c.id===later)?.reason).toBe('no_business_unit');expect(view.businessUnits.map(u=>u.id)).toEqual([bu]);expectPartition(view,await tenantCompanyIds());
 await owner.db.execute(sql`update reward_plan_year set is_open=true where tenant_id=${b.tenantId}::uuid and year=2026`);
 // A held company that loses its Business Unit keeps its row, and its save refuses plainly instead of binding no unit.
 await publishStructure([{companyId:late,businessUnitId:null}],today);
 view=await rewardReviewPlans(adminCtx(b),{year:2026});const held=view.rows.find(r=>r.companyId===late)!;
 expect(held).toMatchObject({businessUnitId:null});expect(view.excludedCompanies.map(c=>c.id)).not.toContain(late);expectPartition(view,await tenantCompanyIds());
 const raw={year:2026,edits:[{...toEdit(held),planType:'no_awards' as const,reason:'Fictional employer has no awards this year'}]},preview=await previewRewardPlanGrid(adminCtx(b),raw);
 // The database refusal is the query error's cause (drizzle wraps it as 'Failed query').
 await expect(saveRewardPlanGrid(adminCtx(b),raw,preview.digest,reason)).rejects.toMatchObject({cause:{code:'22023',message:expect.stringMatching(/Business Unit in the Group structure first/)}});
},180_000);
it('reads an unpublished Group structure as not published yet on a closed year, and keeps the year\'s saved companies',async()=>{
 const unplaced=await newCompany('Fictional unpublished employer');
 const settings2025={effectiveFrom:'2026-01-01',joinedBefore:'2025-10-01',confirmedBy:'2025-12-31',activeAsOf:'2025-12-31',blockedFrom:'2025-10-01',blockedTo:'2025-12-31',snapshotDate:'2025-06-01'};
 const input={year:2025,settings:settings2025},preview=await previewRewardYear(adminCtx(b),input);expect(await createRewardYear(adminCtx(b),input,preview.digest,reason)).toEqual({year:2025,created:1});
 await owner.db.execute(sql`update reward_plan_year set is_open=false where tenant_id=${b.tenantId}::uuid and year=2025`);
 // No structure run is effective on 1 June 2025: every company resolves 'legacy'. The saved company keeps its plan's unit.
 const view=await rewardReviewPlans(adminCtx(b),{year:2025});
 expect(view.rows.map(r=>[r.companyId,r.businessUnitId])).toEqual([[b.companyId,bu]]);
 expect(view.excludedCompanies.find(c=>c.id===unplaced)?.reason).toBe('structure_not_published');expectPartition(view,await tenantCompanyIds());
 // The same company on today's structure is a missing Business Unit.
 expect((await rewardReviewPlans(adminCtx(b),{year:2026})).excludedCompanies.find(c=>c.id===unplaced)?.reason).toBe('no_business_unit');
},90_000);
it('keeps a company with reviews at its review-time Business Unit after it loses its unit in the Group structure',async()=>{
 const held=await newCompany('Fictional held employer'),heldUnit=await newUnit(held,'HELD');await setupCompanyStructureFixture(adminCtx(b),[{companyId:held,businessUnitId:heldUnit}],settings.snapshotDate);
 const libraries=await setupRewardLibrariesFixture(adminCtx(b),2026);expect(await createYear()).toEqual({year:2026,created:2});
 const view=await rewardReviewPlans(adminCtx(b),{year:2026}),row=view.rows.find(r=>r.companyId===b.companyId)!;
 await confirmFixturePat(adminCtx(b),b.companyId,2026,{targetCents:1000,forecastCents:null,actualCents:0,targetMonthsBp:20000});
 const raw={year:2026,edits:[{...toEdit(row),salaryVersionId:libraries.salary,bonusVersionId:libraries.bonus,salaryReviewed:true,bonusReviewed:true}]},preview=await previewRewardPlanGrid(adminCtx(b),raw);await saveRewardPlanGrid(adminCtx(b),raw,preview.digest,reason);
 await enqueueRewardPlanReviews(adminCtx(b),{year:2026,companyIds:[b.companyId]});
 await withTenant(adminCtx(b),tx=>rewardPlanReviewsJobHandler.applyStepTx(tx,adminCtx(b),{} as never,{seq:0,kind:'company',row_num:1,payload:{companyId:b.companyId,year:2026}},new Map()));
 expect((await owner.db.execute(sql`select 1 from reward_company_year_review where tenant_id=${b.tenantId}::uuid and year=2026 and company_id=${b.companyId}::uuid`))).toHaveLength(1);
 await publishStructure([{companyId:b.companyId,businessUnitId:null},{companyId:held,businessUnitId:null}],todayInKualaLumpur());
 const after=await rewardReviewPlans(adminCtx(b),{year:2026});
 expect(after.rows.map(r=>[r.companyId,r.businessUnitId,r.status]).sort()).toEqual([[b.companyId,bu,'reviews-created'],[held,heldUnit,'draft']].sort());
 expect(after.businessUnits.map(u=>u.id).sort()).toEqual([bu,heldUnit].sort());expectPartition(after,await tenantCompanyIds());
},180_000);
it('shows a scoped administrator only their own companies in both lists, never another tenant\'s',async()=>{
 await createYear();const unplaced=await newCompany('Fictional unplaced sister employer');const foreign=await seedBase();
 const[p]=await owner.db.insert(person).values({tenantId:b.tenantId,fullName:'Fictional scoped HR',primaryEmail:randomUUID()+'@review-plans.test'}).returning();const userId=await createAppUser(b.tenantId,p.id,'employee');await owner.db.insert(roleAssignment).values({tenantId:b.tenantId,appUserId:userId,companyId:b.companyId,role:'hr_admin'});
 const scoped:SessionContext={...adminCtx(b),userId,personId:p.id,roles:['hr_admin'],grants:[{role:'hr_admin',companyId:b.companyId}]};await keepCarriedRewardsAdmin(scoped);
 const view=await rewardReviewPlans(scoped,{year:2026});expect(view.rows.map(r=>r.companyId)).toEqual([b.companyId]);expect(view.excludedCompanies).toEqual([]);
 const admin=await rewardReviewPlans(adminCtx(b),{year:2026});expect(admin.excludedCompanies.find(c=>c.id===unplaced)?.reason).toBe('no_business_unit');
 expect([...admin.rows.map(r=>r.companyId),...admin.excludedCompanies.map(c=>c.id)]).not.toContain(foreign.companyId);
 await setModule(foreign.tenantId,'rewards','active');const own=await rewardReviewPlans(adminCtx(foreign),{year:2026});expect([...own.rows.map(r=>r.companyId),...own.excludedCompanies.map(c=>c.id)]).not.toContain(b.companyId);
},90_000);
