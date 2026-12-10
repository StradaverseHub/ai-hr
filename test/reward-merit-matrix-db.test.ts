/** Board e87723c4 (owner plan rev 1, 2 December 2026) on a real database with fictional data, migration 8130:
 *  - versions: Save as draft keeps one working copy (edited under its lock, a stale page refused), Save and make active
 *    supersedes the previous version, Discard removes the draft; one active version per reward year;
 *  - binding through the real creation path (createPreparingRewardUnit → app.reward_config_create_planned_unit): a new
 *    review takes the year's active version, the review's settings show it read-only, Team Review pre-fills merit %
 *    from it (talent rating × the person's own range position), a draft review not yet released follows each newly
 *    activated version, a released review keeps its version (locked) and the version history counts it;
 *  - a review created while the year has no version keeps its own matrix and is never moved;
 *  - the application role cannot move a binding; tenants are isolated;
 *  - rights: the full set-up admins (group administrator, whole-group CTRO) save; a company-scoped HR Admin and an
 *    employee are refused and cannot read the matrices; every save writes an Activity row;
 *  - catch-up: a STAR below CR 0.90 is flagged CATCHUP-01 with no catch-up amount; a review recorded as released before
 *    the change (reward_catch_up_legacy) keeps the special-pool catch-up. */
import {createPreparingRewardUnit} from './rewards-setup-fixture';
import {sql,eq} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {migrateRewardMembershipFixture} from './rewards-shared-policy-fixture';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {hireEmployee} from '../core/org';
import {setCompensation} from '../core/comp';
import {getRewardConfiguration,getRewardUnit} from '../packs/rewards/service';
import {rewardMatricesView,saveRewardMeritMatrix,RewardMatrixError} from '../packs/rewards/libraries';
import {DEFAULT_MERIT_MATRIX,MERIT_POSITIONS,type MeritMatrix} from '../packs/rewards/matrices-model';
import {closeAll,createAppUser,entitledCtx,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {todayInKualaLumpur} from '../lib/hr-date';
import {keepCarriedRewardsAdmin} from './helpers/rewards-owner';

beforeAll(migrateRewardMembershipFixture);afterAll(closeAll);
const today=todayInKualaLumpur(),year=Number(today.slice(0,4));
const reason='Fictional merit matrix agreed by Group Rewards';
const M1:MeritMatrix={...DEFAULT_MERIT_MATRIX,SCORE:[650,500,350]};
const M2:MeritMatrix={...DEFAULT_MERIT_MATRIX,SCORE:[700,550,400]};
const M3:MeritMatrix={...DEFAULT_MERIT_MATRIX,SCORE:[750,600,450]};
const posIndex=(p:string)=>MERIT_POSITIONS.indexOf(p as typeof MERIT_POSITIONS[number]);

describe('e87723c4 merit matrix versions and review binding',()=>{
 let b:Base,admin:SessionContext,bu:string;
 const people:{employmentId:string;basic:number}[]=[];
 const boundVersion=async(unitId:string)=>(await owner.db.execute<{v:string|null}>(sql`select merit_version_id::text as v from reward_unit where id=${unitId}::uuid`))[0].v;
 const versionIds=async()=>Object.fromEntries((await owner.db.execute<{revision:number;id:string;state:string}>(sql`select revision,id::text as id,state from reward_matrix_version where tenant_id=${b.tenantId}::uuid and kind='merit' and year=${year} order by revision`)).map(r=>[r.revision,{id:r.id,state:r.state}]));
 const setTalent=(unitId:string,talent:string)=>owner.db.execute(sql`update reward_entry set facts=facts||jsonb_build_object('talent',${talent}::text,'reviewed',true,'performance','ME') where unit_id=${unitId}::uuid`);
 const release=(unitId:string)=>owner.db.execute(sql`update reward_unit set preparation_required=false where id=${unitId}::uuid`);
 /** Each person's pre-filled merit % against the matrix cell for their own range position (independent lookup). */
 async function prefill(unitId:string,matrix:MeritMatrix,talent:keyof MeritMatrix){
  const v=await getRewardUnit(admin,unitId);
  expect(v.rows.length).toBe(people.length);
  for(const row of v.rows)expect(row.suggestedMeritBp,`${row.source.name} ${row.rangePosition}`).toBe(matrix[talent][posIndex(row.rangePosition)]);
  return v;
 }
 beforeEach(async()=>{
  await resetDb();b=await seedBase();await setModule(b.tenantId,'rewards','active');admin=await entitledCtx(b);people.length=0;
  const [adminPerson]=await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:'Fictional Group Rewards editor',primaryEmail:'editor@merit-matrix.test'}).returning();
  await owner.db.update(schema.appUser).set({personId:adminPerson.id}).where(eq(schema.appUser.id,admin.userId!));admin={...admin,personId:adminPerson.id};
  await keepCarriedRewardsAdmin(admin); // 6b85f06a (8890): the administrator acts as the kept HR Admin (Rewards)
  const [unit]=await owner.db.insert(schema.businessUnit).values({tenantId:b.tenantId,companyId:b.companyId,code:'MM',name:'Merit matrix unit'}).returning();bu=unit.id;
  const [grade]=await owner.db.insert(schema.jobGrade).values({tenantId:b.tenantId,code:'12',name:'Grade 12'}).returning();
  // RM 4,000 is below CR 0.90 of the fixture's grade 12 midpoint (RM 5,000); RM 5,000 is at it.
  for(const [n,basic] of [[1,5000],[2,4000]] as const){
   const hire=await hireEmployee(admin,{person:{fullName:`Fictional Merit Employee ${n}`,primaryEmail:`merit${n}@merit-matrix.test`},companyId:b.companyId,departmentId:b.deptA,businessUnitId:bu,employmentType:'full_time',hiredOn:`${year-2}-01-01`});
   await owner.db.update(schema.employment).set({gradeId:grade.id,confirmationDate:`${year-2}-04-01`}).where(eq(schema.employment.id,hire.employmentId));
   await setCompensation(admin,{employmentId:hire.employmentId,basicSalary:basic,effectiveFrom:`${year-2}-01-01`});
   people.push({employmentId:hire.employmentId,basic});
  }
 });
 const create=()=>createPreparingRewardUnit(admin,{name:'Fictional Merit Review',year,companyId:b.companyId,businessUnitId:bu,snapshotDate:today});

 it('binds a new review to the active version, follows activations while unreleased, and keeps the version once released',async()=>{
  // Version 1 active before the review exists.
  expect(await saveRewardMeritMatrix(admin,{year,matrix:M1,mode:'active',reason})).toMatchObject({revision:1,state:'active',moved:0});
  const unitId=await create();
  const v1=(await versionIds())[1];
  expect(await boundVersion(unitId)).toBe(v1.id);
  await setTalent(unitId,'SCORE');
  await prefill(unitId,M1,'SCORE');
  const settings=await getRewardConfiguration(admin,unitId);
  expect(settings.meritBinding).toEqual({versionId:v1.id,year,revision:1,state:'active'});
  expect(settings.unit.policy.meritMatrix).toEqual(M1);

  // Save as draft: version 2 is a working copy; nothing moves.
  expect(await saveRewardMeritMatrix(admin,{year,matrix:M3,mode:'draft',reason})).toMatchObject({revision:2,state:'draft'});
  let view=(await rewardMatricesView(admin,year))!;
  expect(view.meritDraft).toMatchObject({revision:2,state:'draft',lock:0,matrix:M3});
  expect(view.merit).toMatchObject({revision:1,matrix:M1});
  expect(await boundVersion(unitId)).toBe(v1.id);
  // The page names the draft and its lock: a stale lock or a page that did not show the draft is refused.
  await expect(saveRewardMeritMatrix(admin,{year,matrix:M2,mode:'draft',reason,draftId:view.meritDraft!.id,lock:5})).rejects.toMatchObject({code:'changed'});
  await expect(saveRewardMeritMatrix(admin,{year,matrix:M2,mode:'active',reason})).rejects.toBeInstanceOf(RewardMatrixError);
  expect(await saveRewardMeritMatrix(admin,{year,matrix:M2,mode:'draft',reason,draftId:view.meritDraft!.id,lock:0})).toMatchObject({revision:2,state:'draft'});
  view=(await rewardMatricesView(admin,year))!;expect(view.meritDraft).toMatchObject({revision:2,lock:1,matrix:M2});

  // Make the draft active: version 1 is superseded and the unreleased draft review follows version 2.
  expect(await saveRewardMeritMatrix(admin,{year,matrix:M2,mode:'active',reason,draftId:view.meritDraft!.id,lock:1})).toMatchObject({revision:2,state:'active',moved:1,kept:0});
  const ids=await versionIds();
  expect(Object.values(ids).map(v=>v.state)).toEqual(['superseded','active']);
  expect(await boundVersion(unitId)).toBe(ids[2].id);
  await prefill(unitId,M2,'SCORE');

  // Release the review: the next activation leaves it on version 2 (locked), counted in the history.
  await release(unitId);
  expect(await saveRewardMeritMatrix(admin,{year,matrix:M3,mode:'active',reason})).toMatchObject({revision:3,state:'active',moved:0,kept:1});
  expect(await boundVersion(unitId)).toBe(ids[2].id);
  await prefill(unitId,M2,'SCORE');
  view=(await rewardMatricesView(admin,year))!;
  expect(view.merit).toMatchObject({revision:3,matrix:M3,isDefault:false});
  expect(view.meritVersions.map(v=>[v.revision,v.state,v.reviews,v.released])).toEqual([[3,'active',0,0],[2,'superseded',1,1],[1,'superseded',0,0]]);
  expect((await versionIds())[3].state).toBe('active');

  // The application role cannot move a binding, even for Group Rewards.
  const v3=(await versionIds())[3].id;
  // The database error is the query's cause (drizzle wraps it); its text names Matrices.
  const moved=await withTenant(admin,tx=>tx.execute(sql`update reward_unit set merit_version_id=${v3}::uuid where id=${unitId}::uuid`)).then(()=>null,(error:unknown)=>error as {cause?:{message?:string;code?:string}});
  expect(moved?.cause).toMatchObject({code:'42501',message:expect.stringMatching(/Matrices/)});
  expect(await boundVersion(unitId)).toBe(ids[2].id);
  // Settings keep the stored policy matrix when saved; the version owns the merit %.
  expect((await getRewardConfiguration(admin,unitId)).meritBinding).toMatchObject({revision:2});

  // Discard: a new draft, then removed.
  await saveRewardMeritMatrix(admin,{year,matrix:M1,mode:'draft',reason});
  const draft=(await rewardMatricesView(admin,year))!.meritDraft!;
  expect(await saveRewardMeritMatrix(admin,{year,matrix:null,mode:'discard',reason,draftId:draft.id,lock:draft.lock})).toMatchObject({state:'discarded'});
  view=(await rewardMatricesView(admin,year))!;expect(view.meritDraft).toBeNull();expect(view.meritVersions.map(v=>v.revision)).toEqual([3,2,1]);

  // Activity: one change-log row per save, with the cells before and after.
  const log=await owner.db.execute<{action:string;item_label:string;summary:{lines:{key:string;before:string|null;after:string|null}[]}}>(sql`select action,item_label,summary from reward_config_change where tenant_id=${b.tenantId}::uuid and area='bonus' and item_label like 'Merit matrix %' order by at,id`);
  // The fixture's library saves also log area 'bonus'; the merit rows are the "Merit matrix …" items.
  expect(log.map(r=>r.action)).toEqual(['activated','drafted','drafted','activated','activated','drafted','draft-discarded']);
  expect(log[3].summary.lines).toEqual(expect.arrayContaining([{key:'SCORE:below',label:'SCORE Below Min',before:'6.5%',after:'7.0%'},{key:'superseded',label:'Version 1',before:'Active',after:'Superseded'}]));
 },240_000);

 it('keeps a review created while the year had no version on its own matrix, and never moves it',async()=>{
  const unitId=await create();
  expect(await boundVersion(unitId)).toBeNull();
  await setTalent(unitId,'SCORE');
  const own=(await getRewardConfiguration(admin,unitId)).unit.policy.meritMatrix;
  await prefill(unitId,own,'SCORE');
  expect(await saveRewardMeritMatrix(admin,{year,matrix:M1,mode:'active',reason})).toMatchObject({revision:1,moved:0});
  expect(await boundVersion(unitId)).toBeNull();
  await prefill(unitId,own,'SCORE');
  expect((await getRewardConfiguration(admin,unitId)).meritBinding).toBeNull();
 },240_000);

 it('flags STAR below CR 0.90 without a catch-up amount; a review released before the change keeps the catch-up',async()=>{
  await saveRewardMeritMatrix(admin,{year,matrix:M1,mode:'active',reason});
  const unitId=await create();
  await setTalent(unitId,'STAR');
  let v=await getRewardUnit(admin,unitId);
  const low=v.rows.find(r=>r.source.basicCents===400000)!,mid=v.rows.find(r=>r.source.basicCents===500000)!;
  expect(v.flags.filter(f=>f.code==='CATCHUP-01').map(f=>[f.entryId,f.severity])).toEqual([[low.id,'review']]);
  expect([low.suggestedSpecialCents,low.specialCents,mid.specialCents]).toEqual([0,0,0]);
  // Recorded at migration time for reviews already released; inserted here for this review.
  await owner.db.execute(sql`insert into reward_catch_up_legacy(unit_id,tenant_id) values(${unitId}::uuid,${b.tenantId}::uuid)`);
  v=await getRewardUnit(admin,unitId);
  const legacy=v.rows.find(r=>r.source.basicCents===400000)!;
  expect(v.flags.some(f=>f.code==='CATCHUP-01')).toBe(false);
  expect(legacy.suggestedSpecialCents).toBeGreaterThan(0);expect(legacy.specialCents).toBe(legacy.suggestedSpecialCents);
 },240_000);

 it('lets the full set-up admins save, refuses company-scoped roles and employees, and isolates tenants',async()=>{
  // Each actor is an employee (group-role eligibility needs a live employment); hired into the plain department.
  const person=async(name:string)=>{const hire=await hireEmployee(admin,{person:{fullName:name,primaryEmail:`${name.replace(/\W+/g,'.')}@merit-matrix.test`},companyId:b.companyId,departmentId:b.deptA,businessUnitId:bu,employmentType:'full_time',hiredOn:`${year-2}-01-01`});
   const userId=await createAppUser(b.tenantId,hire.personId,'employee');return{...admin,userId,personId:hire.personId,roles:['employee'],grants:[{role:'employee',companyId:null}]} as SessionContext;};
  const ctro=await person('Fictional whole group CTRO');
  await owner.db.execute(sql`insert into reward_group_role_grant(tenant_id,user_id,role,active,revision) values(${b.tenantId}::uuid,${ctro.userId}::uuid,'ctro',true,1)`);
  const scoped={...await person('Fictional scoped HR Admin'),roles:['employee','hr_admin'],grants:[{role:'employee',companyId:null},{role:'hr_admin',companyId:b.companyId}]} as SessionContext;
  await owner.db.insert(schema.roleAssignment).values({tenantId:b.tenantId,appUserId:scoped.userId!,companyId:b.companyId,role:'hr_admin'});
  await keepCarriedRewardsAdmin(scoped); // 6b85f06a: HR Admin (Rewards) for the company
  const employee=await person('Fictional employee');
  expect((await rewardMatricesView(ctro,year))?.canManage.merit).toBe(true);
  expect(await saveRewardMeritMatrix(ctro,{year,matrix:M1,mode:'active',reason})).toMatchObject({revision:1,state:'active'});
  // Outside the page's audience the view read is refused (7970/5580: the grade choices check), or returns nothing.
  const viewOf=(who:SessionContext)=>rewardMatricesView(who,year).catch(()=>null);
  for(const who of [scoped,employee]){
   expect((await viewOf(who))?.canManage.merit??false).toBe(false);
   await expect(saveRewardMeritMatrix(who,{year,matrix:M2,mode:'active',reason})).rejects.toMatchObject({code:'forbidden'});
  }
  expect(await viewOf(employee)).toBeNull();
  const [row]=await owner.db.execute<{actor_id:string;action:string}>(sql`select actor_id::text as actor_id,action from reward_config_change where tenant_id=${b.tenantId}::uuid and area='bonus' and item_label like 'Merit matrix %'`);
  expect(row).toEqual({actor_id:ctro.userId,action:'activated'});
  // Another tenant sees none of it, and cannot read this tenant's review binding.
  const unitId=await create();
  const other=await seedBase();await setModule(other.tenantId,'rewards','active');const otherAdmin=await entitledCtx(other);
  await keepCarriedRewardsAdmin(otherAdmin); // 6b85f06a (8890): the other tenant's administrator holds its own HR Admin (Rewards) grant
  const otherView=await rewardMatricesView(otherAdmin,year);
  expect(otherView?.meritVersions??[]).toEqual([]);expect(otherView?.merit.isDefault??true).toBe(true);
  const [leak]=await withTenant(otherAdmin,tx=>tx.execute<{v:unknown}>(sql`select app.reward_unit_merit(${unitId}::uuid) as v`));
  expect(leak.v).toBeNull();
 },240_000);
});
