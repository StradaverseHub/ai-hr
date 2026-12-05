/** Real approved configuration fixture; never used by production or as a policy bypass. */
import {randomUUID} from 'node:crypto';
import {and,eq,sql} from 'drizzle-orm';
import {person,appUser,roleAssignment,jobGrade,company,employment,department,assignment} from '../../db/schema';
import type {Db,SessionContext} from '../../db/client';
import {ARCHITECTURE_GRADES,architectureGrade} from '../../packs/job-architecture/model';
import {saveRewardLibrary,submitRewardLibrary,confirmRewardLibrary} from '../../packs/rewards/libraries';
import {proposeRewardPat,confirmRewardPat} from '../../packs/rewards/pat-inputs';
import type postgres from 'postgres';
import {decideBusinessUnitChange,requestBusinessUnitChange,startBusinessUnitRetag} from '../../core/company-business-unit';
import {companyBusinessUnitRetagJobHandler} from '../../core/company-business-unit-retag-job';
import {runBulkJobTick} from '../../core/bulk-job-worker';
import {withTenant} from '../../db/client';
import {defaultPolicy,type RewardPolicy} from '../../packs/rewards/model';
import {saveRewardSetupPlan,submitRewardSetupPlan,approveRewardSetupPlan,rewardSetupPlan,saveRewardPlanConfiguration} from '../../packs/rewards/plan-configuration';
import type {PlannedRewardUnitInput} from '../../packs/rewards/service';
export function approvedRewardFixtures(owner:{db:Db;client?:postgres.Sql}) {
/** Board 5785648f (migration 8090): a review can only be created while an active, eligible whole-group Group Rewards
 * holder exists, and creating it seats nobody. Only where that creator is installed (an older prefix in an upgrade test
 * keeps its own behaviour), fixtures keep one fictional whole-group Group Rewards holder per tenant. Their employment is
 * in an archived fictional company, so no review roster, company list or Review Plans grid includes them. */
async function wholeGroupCreatorInstalled(){
 const [row]=await owner.db.execute<{installed:boolean}>(sql`select coalesce(position('5785648f' in pg_get_functiondef(to_regprocedure('app.reward_config_create_planned_unit(uuid,uuid,uuid)')))>0,false) as installed`);
 return !!row?.installed;
}
async function ensureFixtureWholeGroupGroupRewards(tenantId:string){
 if(!await wholeGroupCreatorInstalled())return;
 const marker='Fictional whole-group Group Rewards';
 const [existing]=await owner.db.execute<{ok:boolean}>(sql`select exists(select 1 from reward_group_role_grant g join app_user u on u.id=g.user_id and u.tenant_id=g.tenant_id join person p on p.id=u.person_id and p.tenant_id=u.tenant_id where g.tenant_id=${tenantId}::uuid and g.role='gr' and g.active and p.full_name=${marker}) as ok`);
 if(existing?.ok)return;
 const [office]=await owner.db.insert(company).values({tenantId,legalName:'Fictional group rewards office '+randomUUID().slice(0,8),archivedAt:new Date()}).returning({id:company.id});
 const [p]=await owner.db.insert(person).values({tenantId,fullName:marker,primaryEmail:randomUUID()+'@reward-group.test'}).returning({id:person.id});
 const [job]=await owner.db.insert(employment).values({tenantId,personId:p.id,companyId:office.id,hiredOn:'2000-01-01',employeeCode:'GR-'+randomUUID().slice(0,8)}).returning({id:employment.id});
 // A complete People record (an assignment from the hire date), so no Group structure or People check sees a gap.
 const [dept]=await owner.db.insert(department).values({tenantId,companyId:office.id,name:'Fictional group rewards office'}).returning({id:department.id});
 await owner.db.transaction(async tx=>{
  // The assignment guard admits a tenant-bound write only.
  await tx.execute(sql`select set_config('app.tenant_id',${tenantId},true)`);
  await tx.insert(assignment).values({tenantId,employmentId:job.id,companyId:office.id,departmentId:dept.id,employmentType:'full_time',validFrom:'2000-01-01'});
 });
 const [u]=await owner.db.insert(appUser).values({tenantId,personId:p.id,workosUserId:randomUUID()}).returning({id:appUser.id});
 await owner.db.execute(sql`insert into reward_group_role_grant(tenant_id,user_id,role,active,revision) values(${tenantId}::uuid,${u.id}::uuid,'gr',true,1)`);
}
async function ensureFixtureSetupGrant(ctx:SessionContext,createdBy=ctx.userId){
 if(!ctx.userId||!createdBy)throw new Error('A real fixture setup actor is required.');
 await owner.db.execute(sql`insert into reward_setup_grant(tenant_id,user_id,company_id,role,valid_from,created_by,reason)
  select ${ctx.tenantId}::uuid,${ctx.userId}::uuid,null,'gr','2000-01-01',${createdBy}::uuid,'Explicit fictional setup authority'
  where not exists(select 1 from reward_setup_grant where tenant_id=${ctx.tenantId}::uuid and user_id=${ctx.userId}::uuid and company_id is null and role='gr' and active and valid_from<='2000-01-01' and valid_to is null)`);
}
async function setupChecker(ctx:SessionContext){
 const [maker]=await owner.db.select({personId:appUser.personId}).from(appUser).where(eq(appUser.id,ctx.userId!));
 if(!maker)throw new Error('A real fixture maker account is required.');
 if(!maker.personId){const [p]=await owner.db.insert(person).values({tenantId:ctx.tenantId,fullName:'Fictional Rewards setup maker',primaryEmail:randomUUID()+'@reward-setup.test'}).returning();await owner.db.update(appUser).set({personId:p.id}).where(eq(appUser.id,ctx.userId!));}
const[p]=await owner.db.insert(person).values({tenantId:ctx.tenantId,fullName:'Independent Rewards setup checker',primaryEmail:randomUUID()+'@reward-setup.test'}).returning();const[u]=await owner.db.insert(appUser).values({tenantId:ctx.tenantId,personId:p.id,workosUserId:randomUUID()}).returning();await owner.db.insert(roleAssignment).values({tenantId:ctx.tenantId,appUserId:u.id,role:'hr_admin',companyId:null});const checker={...ctx,userId:u.id,personId:p.id,roles:['hr_admin'],grants:[{role:'hr_admin',companyId:null}]};await ensureFixtureSetupGrant(ctx);await ensureFixtureSetupGrant(checker,ctx.userId);return checker;}
async function setupGrades(ctx:SessionContext){const current=await owner.db.select().from(jobGrade).where(eq(jobGrade.tenantId,ctx.tenantId));const rows=[];for(const grade of ARCHITECTURE_GRADES){let row=current.find(g=>architectureGrade(g.code)===grade&&!g.archivedAt);if(!row)[row]=await owner.db.insert(jobGrade).values({tenantId:ctx.tenantId,code:grade,name:'Setup grade '+grade,rank:grade==='H'?0:Number(grade)}).returning();rows.push({gradeId:row.id,grade});}return rows;}
/** Publish real independently checked company tags before constructing any approved Rewards plan.
 * Tests that deliberately remove Workforce authority call this during their authorized setup phase. */
async function setupCompanyStructureFixture(ctx:SessionContext,targets:{companyId:string;businessUnitId:string}[],effectiveOn:string,checker?:SessionContext){
 const reviewer=checker??await setupChecker(ctx);
 const changes:{companyId:string;businessUnitId:string;parentCompanyId:string|null}[]=[];
 for(const target of targets){
  const [current]=await withTenant(ctx,tx=>tx.execute<{tags:{status:string;businessUnitId:string|null}|null}>(sql`select app.reward_company_structure(${target.companyId}::uuid,${effectiveOn}::date) as tags`));
  if(current?.tags?.status==='ready'){
   if(current.tags.businessUnitId!==target.businessUnitId)throw new Error('A checked fixture company already belongs to another Business unit.');
   continue;
  }
  const [c]=await owner.db.select({parentCompanyId:company.parentCompanyId}).from(company).where(and(eq(company.id,target.companyId),eq(company.tenantId,ctx.tenantId)));
  if(!c)throw new Error('Fixture company is unavailable.');
  changes.push({...target,parentCompanyId:c.parentCompanyId});
 }
 if(!changes.length)return;
 // Board bdaae643: a company's Business Unit is set on the Organization page (core/company-business-unit.ts). Before
 // Business Units are switched on, a first change must name every active company; the removed Group structure page
 // instead published the companies it was not given without a Business Unit. The fixture keeps that historical shape:
 // the owner records the kept "no Business Unit" mapping for the other active companies (fictional history), then the
 // targets go through the real doer/checker change and its background re-tag.
 const [managed]=await owner.db.execute<{on:boolean}>(sql`select exists(select 1 from company_organisation_run where tenant_id=${ctx.tenantId}::uuid and state='published' and kind<>'retag') as on`);
 if(!managed?.on){
  const others=await owner.db.execute<{id:string;parent:string|null}>(sql`select c.id,c.parent_company_id as parent from company c where c.tenant_id=${ctx.tenantId}::uuid and c.archived_at is null
   and not (c.id = any(${`{${changes.map(c=>c.companyId).join(',')}}`}::uuid[])) order by c.id`);
  if(others.length){
   const ids=others.map(o=>o.id),mapping=Object.fromEntries(others.map(o=>[o.id,{companyId:o.id,businessUnitId:null,parentCompanyId:o.parent}]));
   const [run]=await owner.db.execute<{id:string}>(sql`insert into company_organisation_run(tenant_id,kind,effective_on,state,company_ids,authority_company_ids,mapping,source_epoch,digest,requested_by,checked_by,checked_at,published_at)
    values(${ctx.tenantId}::uuid,'mapping',${effectiveOn}::date,'published',${`{${ids.join(',')}}`}::uuid[],${`{${ids.join(',')}}`}::uuid[],${JSON.stringify(mapping)}::jsonb,0,'fictional-kept-group-structure',${ctx.userId}::uuid,${reviewer.userId}::uuid,now(),now()) returning id`);
   for(const o of others)await owner.db.execute(sql`insert into company_organisation_mapping(run_id,tenant_id,company_id,business_unit_id,parent_company_id,business_group_id) values(${run.id}::uuid,${ctx.tenantId}::uuid,${o.id}::uuid,null,${o.parent}::uuid,null)`);
  }
 }
 const batchId=await requestBusinessUnitChange(ctx,{lines:changes.map(c=>({companyId:c.companyId,businessUnitId:c.businessUnitId,effectiveOn})),reason:'Fictional company Business Units for an approved Rewards plan',source:changes.length>1?'bulk':'single'});
 const decision=await decideBusinessUnitChange(reviewer,{batchId,approve:true,reason:'Independent review of fictional company Business Units'});
 if(decision.published.length!==changes.length)throw new Error('Fixture company Business Units did not publish: '+JSON.stringify(decision));
 if(decision.retag==='owed')await startBusinessUnitRetag(ctx,batchId);
 const client=owner.client??(owner.db as unknown as {$client:postgres.Sql}).$client;
 for(let tick=0;;tick++){
  if(tick>2000)throw new Error('Fixture Business Unit re-tag did not finish');
  if(await runBulkJobTick(client,{handlers:[companyBusinessUnitRetagJobHandler]}))continue;
  const [open]=await owner.db.execute<{n:number}>(sql`select count(*)::int as n from bulk_job where tenant_id=${ctx.tenantId}::uuid and kind='company_business_unit_retag' and state not in('completed','failed','cancelled')`);
  if(!Number(open?.n))break;
  await new Promise(resolve=>setTimeout(resolve,20));
 }
}
/** Record fictional company PAT through independent doer/checker approval. */
async function confirmFixturePat(ctx:SessionContext,companyId:string,year:number,inputs:{targetCents:number|null;forecastCents:number|null;actualCents:number|null;targetMonthsBp:number},checker?:SessionContext){
 const reviewer=checker??await setupChecker(ctx);
 const [prior]=await owner.db.execute<{revision:number}>(sql`select coalesce(max(revision),0)::int as revision from reward_pat_version where tenant_id=${ctx.tenantId}::uuid and company_id=${companyId}::uuid and year=${year}`);
 const id=await proposeRewardPat(ctx,{companyId,year,expectedRevision:prior.revision,inputs,reason:'Independently reviewed fictional company PAT'});
 await confirmRewardPat(reviewer,id);
 return id;
}
/** Valid independent library records shared by plan-admission and review fixtures. */
async function setupRewardLibrariesFixture(ctx:SessionContext,year:number,basePolicy:RewardPolicy=defaultPolicy(year),reviewer?:SessionContext){
 const checker=reviewer??await setupChecker(ctx),grades=await setupGrades(ctx),why='Reviewed fixture configuration';
 const policy:RewardPolicy={...basePolicy,ranges:{...basePolicy.ranges},bonusMatrix:{...basePolicy.bonusMatrix}};
 for(const {grade} of grades){
  if(grade==='23')delete policy.ranges[grade];
  else policy.ranges[grade]??=grade==='12'?[300000,500000,700000]:[100000,500000,1000000];
  policy.bonusMatrix[grade]??=[0,10000,20000,25000,30000];
 }
 const salary=await saveRewardLibrary(ctx,{libraryId:null,versionId:null,expectedLock:0,name:'Fixture Salary '+randomUUID(),year:year,tags:[],groupDefault:false,previousLibraryId:null,data:{kind:'salary',rows:grades.map(g=>{const band=policy.ranges[g.grade]??[100000,500000,1000000];return {...g,minimumCents:g.grade==='23'?null:band[0],midpointCents:g.grade==='23'?null:band[1],maximumCents:g.grade==='23'?null:band[2]};})},reason:why});
 await submitRewardLibrary(ctx,salary,1);await confirmRewardLibrary(checker,salary,2);
 const bonus=await saveRewardLibrary(ctx,{libraryId:null,versionId:null,expectedLock:0,name:'Fixture Bonus '+randomUUID(),year:year,tags:[],groupDefault:false,previousLibraryId:null,data:{kind:'bonus',type:policy.bonusStructure,rows:grades.map(g=>({...g,months:policy.bonusMatrix[g.grade]??[0,10000,20000,25000,30000]})),segments:Object.entries(policy.branchFactors).map(([name,factors])=>({name,factors}))},reason:why});
 await submitRewardLibrary(ctx,bonus,1);await confirmRewardLibrary(checker,bonus,2);
 return {policy,salary,bonus};
}
/** Existing versions are retained exactly; no replacement policy is invented for provenance tests. */
async function createApprovedRewardUnit(ctx:SessionContext,raw:PlannedRewardUnitInput,fixturePolicy?:RewardPolicy,fixtureTargets?:{companyId:string;businessUnitId:string}[]){
 const {createRewardUnit}=await import('../../packs/rewards/service');
 const plan=await createApprovedRewardPlan(ctx,raw,fixturePolicy,fixtureTargets);
 await ensureFixtureWholeGroupGroupRewards(ctx.tenantId);
 const id=await createRewardUnit(ctx,{...raw,name:plan.name,cycleId:undefined,approvedPlanVersionId:plan.versionId});
 // Existing regressions were written for the old set-up, where the creator held the review's Group Rewards seat. Since
 // 5785648f creation seats nobody; the fixture records that old-set-up seat itself, as other historical fixtures do.
 if(await wholeGroupCreatorInstalled()&&ctx.userId)await owner.db.execute(sql`insert into reward_member(tenant_id,unit_id,user_id,role,valid_from) values(${ctx.tenantId}::uuid,${id}::uuid,${ctx.userId}::uuid,'gr',timezone('Asia/Kuala_Lumpur',now())::date) on conflict do nothing`);
 return id;
}
/** The independently approved shared plan (and its checked company structure, libraries and PAT) that
 * createApprovedRewardUnit creates one review from; plan-level review creation tests use it directly. */
async function createApprovedRewardPlan(ctx:SessionContext,raw:PlannedRewardUnitInput,fixturePolicy?:RewardPolicy,fixtureTargets?:{companyId:string;businessUnitId:string}[]):Promise<{versionId:string;name:string}>{
 await ensureFixtureSetupGrant(ctx);
 await ensureFixtureWholeGroupGroupRewards(ctx.tenantId);
 const existing=raw.sharedPolicyVersionId?await rewardSetupPlan(ctx,raw.sharedPolicyVersionId):null;
 if(existing?.setup?.state==='approved')return {versionId:existing.source.versionId,name:existing.setup.cycleName};
 const checker=await setupChecker(ctx),why='Reviewed fixture configuration';
 const name=raw.name||'Approved fixture '+randomUUID().slice(0,8);
 const targets=existing?.source.targets??fixtureTargets??[{companyId:raw.companyId,businessUnitId:raw.businessUnitId}];
 await setupCompanyStructureFixture(ctx,targets,raw.snapshotDate,checker);
 const {policy,salary,bonus}=await setupRewardLibrariesFixture(ctx,raw.year,fixturePolicy??existing?.source.policy??defaultPolicy(raw.year),checker);
 const fixturePat=fixturePolicy??defaultPolicy(raw.year);
 for(const target of targets){
  const [prior]=await owner.db.execute<{confirmed:boolean}>(sql`select exists(select 1 from reward_pat_version where tenant_id=${ctx.tenantId}::uuid and company_id=${target.companyId}::uuid and year=${raw.year} and state='confirmed') as confirmed`);
  if(!prior.confirmed)await confirmFixturePat(ctx,target.companyId,raw.year,{targetCents:fixturePat.patTarget,forecastCents:null,actualCents:fixturePat.patActual,targetMonthsBp:fixturePat.targetMonthsBp},checker);
 }
 const version=existing?.source??await saveRewardPlanConfiguration(ctx,{groupId:null,expectedRevision:0,name,policy,targets});
 const revision=await saveRewardSetupPlan(ctx,{versionId:version.versionId,expectedRevision:existing?.setup?.revision??0,cycleName:name,snapshotDate:raw.snapshotDate,bindings:targets.map(t=>({...t,salaryVersionId:salary,bonusVersionId:bonus,branchAcknowledged:policy.bonusStructure==='branch'})),reason:why});
 await submitRewardSetupPlan(ctx,version.versionId,revision);await approveRewardSetupPlan(checker,version.versionId,revision+1);
 return {versionId:version.versionId,name};
}
 return {setupChecker,setupGrades,setupCompanyStructureFixture,confirmFixturePat,setupRewardLibrariesFixture,createApprovedRewardUnit,createApprovedRewardPlan,ensureFixtureWholeGroupGroupRewards};
}
