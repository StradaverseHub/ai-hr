/** Boards 36a2e10b (Branch performance rating table) and a40dcebd (YER Branch and bonus segment in Data Centre) on a
 * real database with fictional data, migration 8290 and packs/rewards/branch-ratings.ts:
 *  - rights: the maintainers (Group Rewards, CTRO and HR Admin for the whole group, and the group administrator) read
 *    and save both tables; a PBP seat holder and a Matrices viewer read the rating table only; a PBP reads the YER
 *    Branch of the people of their own released reviews' companies (the Data check's visibility rule), read only; a
 *    Company CEO seat holder and an employee read neither; the application role cannot read the tables directly;
 *    another tenant sees none of it;
 *  - one owner per fact: the review prices each person from the table's rating of their Data Centre YER Branch and
 *    their Data Centre segment (UA is nil, no rating or no YER Branch is nil and blocks PPCH-01); the stored entries keep
 *    their own branch and segment;
 *  - saves: a stale row is refused (changed), a second live code is refused (duplicate), every save writes Activity;
 *    a change that reaches a review already open to its Company CEO needs a reason and queues one recalculation job,
 *    which marks the review changed (its revision moves on) and appends its approver notice; a change that would move an
 *    approved or posted review is refused (locked); Copy takes the previous year's list without ratings;
 *  - the one-off backfill (the migration's own block, run again here) copies an open review's branch names, ratings and
 *    segments into the tables; an approved review is recorded as legacy and keeps its own values. */
import {readFileSync} from 'node:fs';
import {sql,eq} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {createPreparingRewardUnit} from './rewards-setup-fixture';
import {migrateRewardMembershipFixture} from './rewards-shared-policy-fixture';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {hireEmployee} from '../core/org';
import {setCompensation} from '../core/comp';
import {runBulkJobTick} from '../core/bulk-job-worker';
import {defaultPolicy} from '../packs/rewards/model';
import {copyRewardBranchRatings,copyRewardYerBranches,getRewardUnit,importRewardFacts,rewardBranchRatingsView,rewardYerTemplate,rewardBranchRecalcJobHandler,rewardYerBranchView,saveRewardBranchRatings,saveRewardYerBranches,
 RewardBranchError} from '../packs/rewards/service';
import {adminCtx,closeAll,createAppUser,entitledCtx,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {todayInKualaLumpur} from '../lib/hr-date';

beforeAll(migrateRewardMembershipFixture);afterAll(closeAll);
const today=todayInKualaLumpur(),year=Number(today.slice(0,4));
const reason='Fictional ratings agreed with the Company CEO';
const factors={Sales:[0,8000,10000,12000,14000],'Non-sales':[0,9000,10000,11000,12000],'Non-exec':[0,9000,10000,11000,12000]} as Record<string,[number,number,number,number,number]>;

describe('36a2e10b + a40dcebd Branch performance rating table and YER Branch',()=>{
 let b:Base,admin:SessionContext,bu:string,unitId:string;
 const people:string[]=[];
 const seat=async(name:string,role:'pbp'|'bu'|null):Promise<SessionContext>=>{
  const hired=await hireEmployee(admin,{person:{fullName:name,primaryEmail:`${role??'staff'}-${people.length}-${Math.random().toString(36).slice(2)}@branch-ratings.test`},companyId:b.companyId,
   departmentId:b.deptA,employmentType:'full_time',hiredOn:`${year-2}-01-01`});
  const userId=await createAppUser(b.tenantId,hired.personId,'employee');
  if(role)await owner.db.insert(schema.rewardMember).values({tenantId:b.tenantId,unitId,userId,role});
  return{...adminCtx(b),userId,personId:hired.personId,roles:['employee'],grants:[{role:'employee',companyId:null}]};
 };
 const row=(code:string,rating:string|null,extra:Record<string,unknown>={})=>({id:null,revision:null,code,name:`Fictional ${code}`,companyId:b.companyId,systemLabelId:null,rating,
  suppliedByPersonId:null,note:null,archive:false,...extra});
 const priced=async()=>{const v=await getRewardUnit(admin,unitId);return Object.fromEntries(people.map(id=>[id,v.rows.find(r=>r.source.employmentId===id)!]));};
 const unitRevision=async()=>(await owner.db.execute<{revision:number}>(sql`select revision from reward_unit where id=${unitId}::uuid`))[0].revision;
 async function settle(jobId:string){
  for(let tick=0;tick<200;tick++){
   const [job]=await owner.db.execute<{state:string;result:unknown}>(sql`select state,result from bulk_job where id=${jobId}::uuid`);
   if(['completed','failed','cancelled'].includes(job.state))return job;
   if(!await runBulkJobTick(owner.client,{handlers:[rewardBranchRecalcJobHandler]}))await new Promise(r=>setTimeout(r,30));
  }
  throw new Error('the recalculation job did not finish');
 }

 beforeEach(async()=>{
  await resetDb();b=await seedBase();await setModule(b.tenantId,'rewards','active');admin=await entitledCtx(b);people.length=0;
  const [adminPerson]=await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:'Fictional Group Rewards editor',primaryEmail:'editor@branch-ratings.test'}).returning();
  await owner.db.update(schema.appUser).set({personId:adminPerson.id}).where(eq(schema.appUser.id,admin.userId!));admin={...admin,personId:adminPerson.id};
  const [unit]=await owner.db.insert(schema.businessUnit).values({tenantId:b.tenantId,companyId:b.companyId,code:'BR',name:'Fictional branch unit'}).returning();bu=unit.id;
  const [grade]=await owner.db.insert(schema.jobGrade).values({tenantId:b.tenantId,code:'12',name:'Grade 12'}).returning();
  for(const n of [1,2,3]){
   const hire=await hireEmployee(admin,{person:{fullName:`Fictional Branch Employee ${n}`,primaryEmail:`branch${n}@branch-ratings.test`},companyId:b.companyId,departmentId:b.deptA,businessUnitId:bu,
    employmentType:'full_time',hiredOn:`${year-2}-01-01`});
   await owner.db.update(schema.employment).set({gradeId:grade.id,confirmationDate:`${year-2}-04-01`}).where(eq(schema.employment.id,hire.employmentId));
   await setCompensation(admin,{employmentId:hire.employmentId,basicSalary:5000,effectiveFrom:`${year-2}-01-01`});
   people.push(hire.employmentId);
  }
  unitId=await createPreparingRewardUnit(admin,{name:'Fictional Branch Review',year,companyId:b.companyId,businessUnitId:bu,snapshotDate:today},
   {...defaultPolicy(year),bonusStructure:'branch',branchFactors:factors,ranges:{'12':[300000,500000,700000]}});
  // The review's own values (the old per-review table) differ from the tables on purpose.
  await owner.db.execute(sql`update reward_entry set facts=facts||'{"talent":"STAR","performance":"ME","reviewed":true,"branch":"Old review branch","segment":"Non-exec"}'::jsonb where unit_id=${unitId}::uuid`);
 },180_000);

 it('lets maintainers edit, PBPs read the rating table only, and nobody else or another tenant see either table',async()=>{
  expect(await saveRewardBranchRatings(admin,{year,source:'edited',reason,rows:[row('KLG','ME'),row('IPH',null)]})).toMatchObject({changed:2,jobId:null});
  const view=(await rewardBranchRatingsView(admin,year))!;
  expect(view.canManage).toBe(true);
  expect(view.rows.map(r=>[r.code,r.rating,r.headcount])).toEqual([['IPH',null,0],['KLG','ME',0]]);
  expect(view.checks).toMatchObject({unrated:1,unratedWithStaff:0,missing:0,empty:2});
  const [activity]=await owner.db.execute<{area:string;action:string;reason:string}>(sql`select area,action,reason from reward_config_change where tenant_id=${b.tenantId}::uuid and area='branch_rating'`);
  expect(activity).toEqual({area:'branch_rating',action:'saved',reason});
  expect((await rewardYerBranchView(admin,year))!.total).toBe(3);

  const pbp=await seat('Fictional PBP','pbp');
  const pbpView=(await rewardBranchRatingsView(pbp,year))!;
  expect(pbpView.canManage).toBe(false);expect(pbpView.rows.map(r=>r.code)).toEqual(['IPH','KLG']);
  await expect(saveRewardBranchRatings(pbp,{year,source:'edited',reason,rows:[row('SAL','AE')]})).rejects.toMatchObject({code:'forbidden'});
  // The review is still preparing, so the PBP seat is not yet in its audience: no YER Branch rows.
  expect(await rewardYerBranchView(pbp,year)).toBeNull();
  await expect(saveRewardYerBranches(pbp,{year,source:'edited',reason,rows:[{employmentId:people[0],branchId:null,segment:'Sales'}]})).rejects.toBeInstanceOf(RewardBranchError);

  const ceo=await seat('Fictional Company CEO','bu');
  expect(await rewardBranchRatingsView(ceo,year)).toBeNull();
  await expect(saveRewardBranchRatings(ceo,{year,source:'edited',reason,rows:[row('SAL','AE')]})).rejects.toMatchObject({code:'forbidden'});
  const staff=await seat('Fictional employee',null);
  expect(await rewardBranchRatingsView(staff,year)).toBeNull();expect(await rewardYerBranchView(staff,year)).toBeNull();

  // The application role reaches the tables only through the 8290 definers.
  for(const table of ['reward_branch_rating','reward_yer_branch','reward_branch_legacy'])
   await expect(withTenant(admin,tx=>tx.execute(sql.raw(`select count(*) from public.${table}`))).catch((error:{cause?:{code?:string}})=>{throw error.cause??error;}),table)
    .rejects.toMatchObject({code:'42501'});

  const other=await seedBase();await setModule(other.tenantId,'rewards','active');const otherAdmin=await entitledCtx(other);
  expect((await rewardBranchRatingsView(otherAdmin,year))?.rows??[]).toEqual([]);
  expect((await rewardYerBranchView(otherAdmin,year))?.total??0).toBe(0);
 },180_000);

 it('lets Group Rewards, CTRO and HR Admin for the whole group edit both tables, and refuses a PBP, a Matrices viewer and an employee',async()=>{
  const holder=async(name:string,role:'gr'|'ctro'|'hr_admin')=>{const a=await seat(name,null);
   await owner.db.execute(sql`insert into reward_group_role_grant(tenant_id,user_id,role,active,revision) values(${b.tenantId}::uuid,${a.userId}::uuid,${role},true,1)`);return a;};
  const editors={gr:await holder('Fictional Group Rewards','gr'),ctro:await holder('Fictional CTRO','ctro'),hr_admin:await holder('Fictional Rewards HR Admin','hr_admin')};
  for(const [role,ctx] of Object.entries(editors)){
   const code=`E${role.slice(0,3).toUpperCase()}`;
   expect(await saveRewardBranchRatings(ctx,{year,source:'edited',reason,rows:[row(code,'ME')]}),role).toMatchObject({changed:1});
   const view=(await rewardBranchRatingsView(ctx,year))!;
   expect(view.canManage,role).toBe(true);
   const mine=view.rows.find(r=>r.code===code)!;
   const yer=(await rewardYerBranchView(ctx,year))!;
   // 6035dd7a (8590): the list covers every active employee of a company with a live branch row, so the three
   // editors (hired into the same company) are in it beside the review's three people.
   expect(yer.canManage,role).toBe(true);expect(yer.total,role).toBe(6);
   expect(await saveRewardYerBranches(ctx,{year,source:'edited',reason,rows:[{employmentId:people[0],branchId:mine.id,segment:'Sales',revision:yer.rows.find(r=>r.employmentId===people[0])!.revision}]}),role)
    .toMatchObject({updated:expect.any(Number)});
  }
  // A Matrices viewer (7970 / 5580): a CTRO set-up grant reads the Matrices but is not a group role grant, so it does
  // not maintain them.
  const viewer=await seat('Fictional CTRO set-up viewer (Matrices viewer)',null);
  await owner.db.execute(sql`insert into reward_setup_grant(tenant_id,user_id,role,valid_from,created_by,reason)
   values(${b.tenantId}::uuid,${viewer.userId}::uuid,'ctro','2000-01-01',${b.adminUserId}::uuid,'Fictional CTRO set-up grant who views the Matrices')`);
  const pbp=await seat('Fictional PBP','pbp'),staff=await seat('Fictional employee',null);
  const viewerView=await rewardBranchRatingsView(viewer,year);
  expect(viewerView).not.toBeNull();expect(viewerView!.canManage).toBe(false);
  for(const [who,ctx] of [['pbp',pbp],['viewer',viewer],['employee',staff]] as const){
   await expect(saveRewardBranchRatings(ctx,{year,source:'edited',reason,rows:[row('NOPE','AE')]}),who).rejects.toMatchObject({code:'forbidden'});
   await expect(copyRewardBranchRatings(ctx,{year,reason}),who).rejects.toMatchObject({code:'forbidden'});
   await expect(saveRewardYerBranches(ctx,{year,source:'edited',reason,rows:[{employmentId:people[1],branchId:null,segment:'Sales'}]}),who).rejects.toMatchObject({code:'forbidden'});
   await expect(copyRewardYerBranches(ctx,{year,reason}),who).rejects.toMatchObject({code:'forbidden'});
   await expect(rewardYerTemplate(ctx,year),who).rejects.toMatchObject({code:'forbidden'});
  }
  expect((await rewardBranchRatingsView(admin,year))!.rows.map(r=>r.code)).toEqual(['ECTR','EGR','EHR_']);
 },180_000);

 it('lets a PBP read the YER Branch of their own released reviews\' companies only, read only, under the Data check\'s rule',async()=>{
  await saveRewardBranchRatings(admin,{year,source:'edited',reason,rows:[row('KLG','ME')]});
  const klg=(await rewardBranchRatingsView(admin,year))!.rows[0];
  await saveRewardYerBranches(admin,{year,source:'edited',reason,rows:people.map(employmentId=>({employmentId,branchId:klg.id,segment:'Sales'}))});
  // A second company's branch-factor review of the same year, with one person; the PBP holds no seat on it.
  const [secondCompany]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'Fictional Second Hardware Sdn Bhd'}).returning();
  const [secondBu]=await owner.db.insert(schema.businessUnit).values({tenantId:b.tenantId,companyId:secondCompany.id,code:'BR2',name:'Fictional second branch unit'}).returning();
  const [first]=await owner.db.select().from(schema.rewardUnit).where(eq(schema.rewardUnit.id,unitId));
  // Written directly with triggers off for this fixture row only (the review-creation guards need a creating session).
  const second=await owner.db.transaction(async tx=>{await tx.execute(sql`set local session_replication_role=replica`);
   const [row]=await tx.insert(schema.rewardUnit).values({tenantId:b.tenantId,cycleId:first.cycleId,companyId:secondCompany.id,businessUnitId:secondBu.id,policy:first.policy,
    snapshotDate:first.snapshotDate,createdBy:admin.userId!}).returning();
   await tx.execute(sql`update reward_unit set preparation_required=false where id=${row.id}::uuid`);return row;});
  const outsider=await hireEmployee(admin,{person:{fullName:'Fictional Second Company Employee',primaryEmail:'second@branch-ratings.test'},companyId:b.companyId,departmentId:b.deptA,
   employmentType:'full_time',hiredOn:`${year-2}-01-01`});
  // The outsider belongs to the second company (moved there with triggers off for this fixture only; the second
  // company has no department of its own in the base seed) and is the second review's one person.
  await owner.db.transaction(async tx=>{await tx.execute(sql`set local session_replication_role=replica`);
   await tx.execute(sql`update employment set company_id=${secondCompany.id}::uuid where id=${outsider.employmentId}::uuid`);
   await tx.execute(sql`insert into reward_entry(tenant_id,unit_id,employment_id,source,facts,recommendation)
    select tenant_id,${second.id}::uuid,${outsider.employmentId}::uuid,source||jsonb_build_object('employmentId',${outsider.employmentId}::text,'personId',${outsider.personId}::text,'companyId',${secondCompany.id}::text),facts,recommendation
    from reward_entry where unit_id=${unitId}::uuid and employment_id=${people[0]}::uuid`);});
  expect((await rewardYerBranchView(admin,year))!.total).toBe(4);

  // Released to the Company CEO: the PBP seat on the first review is in its audience.
  await owner.db.execute(sql`update reward_unit set preparation_required=false where id=${unitId}::uuid`);
  // The Data check's rule: only validated people; the third person is not yet reviewed.
  await owner.db.execute(sql`update reward_entry set facts=facts||'{"reviewed":false}'::jsonb where unit_id=${unitId}::uuid and employment_id=${people[2]}::uuid`);
  const pbp=await seat('Fictional PBP of the first company','pbp');
  const view=(await rewardYerBranchView(pbp,year))!;
  expect(view.canManage).toBe(false);
  expect(view.total).toBe(2);expect(view.missing).toBe(0);
  expect(view.rows.map(r=>r.employmentId).sort()).toEqual([people[0],people[1]].sort());
  expect(view.companies.map(c=>c.id)).toEqual([b.companyId]);
  expect(view.previous.values).toBe(0);
  expect((await rewardYerBranchView(pbp,year,{company:secondCompany.id}))!.rows).toEqual([]);
  expect((await rewardYerBranchView(pbp,year,{q:'Second Company'}))!.rows).toEqual([]);
  await expect(saveRewardYerBranches(pbp,{year,source:'edited',reason,rows:[{employmentId:people[0],branchId:null,segment:'Non-exec'}]})).rejects.toMatchObject({code:'forbidden'});
  await expect(rewardYerTemplate(pbp,year)).rejects.toMatchObject({code:'forbidden'});

  // A PBP seated only on the second company's review sees only its person.
  const secondSeat=await seat('Fictional PBP of the second company',null);
  await owner.db.insert(schema.rewardMember).values({tenantId:b.tenantId,unitId:second.id,userId:secondSeat.userId!,role:'pbp'});
  const secondView=(await rewardYerBranchView(secondSeat,year))!;
  expect(secondView.rows.map(r=>[r.employmentId,r.companyId])).toEqual([[outsider.employmentId,secondCompany.id]]);
  // A plain employee and a Company CEO seat holder still read nothing.
  expect(await rewardYerBranchView(await seat('Fictional Company CEO','bu'),year)).toBeNull();
  expect(await rewardYerBranchView(await seat('Fictional employee',null),year)).toBeNull();
 },180_000);

 it('prices the review from the table and Data Centre, never from its own branch values, and refuses stale or duplicate rows',async()=>{
  await saveRewardBranchRatings(admin,{year,source:'edited',reason,rows:[row('KLG','AE'),row('BTW','UA'),row('IPH',null)]});
  const ids=Object.fromEntries((await rewardBranchRatingsView(admin,year))!.rows.map(r=>[r.code,r]));
  expect(await saveRewardYerBranches(admin,{year,source:'edited',rows:[{employmentId:people[0],branchId:ids.KLG.id,segment:'Sales'},{employmentId:people[1],branchId:ids.BTW.id,segment:'Non-sales'}]}))
   .toMatchObject({added:2,updated:0,jobId:null});
  let rows=await priced();
  // KLG is AE: the Sales factor at AE; BTW is UA: nil; the third person has no YER Branch: nil and blocked.
  expect(rows[people[0]].suggestedMultiplierBp).toBe(12000);
  expect(rows[people[1]].suggestedMultiplierBp).toBe(0);
  expect(rows[people[2]].suggestedMultiplierBp).toBe(0);
  const flags=(await getRewardUnit(admin,unitId)).flags.filter(f=>f.code==='PPCH-01').map(f=>f.entryId);
  expect(flags).toEqual([rows[people[2]].id]);
  // The stored entries keep the review's own values (one owner: the tables).
  const stored=await owner.db.execute<{branch:string;segment:string}>(sql`select facts->>'branch' as branch,facts->>'segment' as segment from reward_entry where unit_id=${unitId}::uuid`);
  expect(stored.every(s=>s.branch==='Old review branch'&&s.segment==='Non-exec')).toBe(true);
  const yer=(await rewardYerBranchView(admin,year))!;
  expect([yer.total,yer.missing]).toEqual([3,1]);
  expect((await rewardYerBranchView(admin,year,{missing:true}))!.rows.map(r=>r.employmentId)).toEqual([people[2]]);
  expect((await rewardBranchRatingsView(admin,year))!.checks).toMatchObject({unrated:1,unratedWithStaff:0,empty:1});

  // A rating change prices the next read; a stale row and a second live code are refused.
  await saveRewardBranchRatings(admin,{year,source:'edited',reason,rows:[{...row('KLG','ME'),id:ids.KLG.id,revision:ids.KLG.revision,name:ids.KLG.name}]});
  rows=await priced();expect(rows[people[0]].suggestedMultiplierBp).toBe(10000);
  await expect(saveRewardBranchRatings(admin,{year,source:'edited',reason,rows:[{...row('KLG','OU'),id:ids.KLG.id,revision:ids.KLG.revision}]})).rejects.toMatchObject({code:'changed'});
  await expect(saveRewardBranchRatings(admin,{year,source:'edited',reason,rows:[row('klg','OU')]})).rejects.toMatchObject({code:'duplicate'});
  // Archiving a branch people still use: the people are missing again and the table says so.
  const klg=(await rewardBranchRatingsView(admin,year))!.rows.find(r=>r.code==='KLG')!;
  await saveRewardBranchRatings(admin,{year,source:'edited',reason,rows:[{...row('KLG','ME'),id:klg.id,revision:klg.revision,name:klg.name,archive:true}]});
  expect((await rewardBranchRatingsView(admin,year))!.checks.missing).toBe(1);
  expect((await priced())[people[0]].suggestedMultiplierBp).toBe(0);
  // While the review prices from the tables, its facts file cannot change them either (a review that does not keeps
  // owning its own: rewards-unit-preparation's stale-view refusal).
  const [own]=await owner.db.execute<{facts:import('../packs/rewards/model').RewardFacts}>(sql`select facts from reward_entry where unit_id=${unitId}::uuid and employment_id=${people[0]}::uuid`);
  await importRewardFacts(admin,unitId,await unitRevision(),[{employmentId:people[0],facts:{...own.facts,branch:'Imported branch',segment:'Sales',reviewed:false}}]);
  const [imported]=await owner.db.execute<{branch:string;segment:string;reviewed:boolean}>(sql`select facts->>'branch' as branch,facts->>'segment' as segment,(facts->>'reviewed')::boolean as reviewed
   from reward_entry where unit_id=${unitId}::uuid and employment_id=${people[0]}::uuid`);
  expect(imported).toEqual({branch:'Old review branch',segment:'Non-exec',reviewed:false});
 },180_000);

 it('needs a reason once the review is open, recalculates and tells its approver, and refuses to move a final review',async()=>{
  await saveRewardBranchRatings(admin,{year,source:'edited',reason,rows:[row('KLG','ME')]});
  const klg=(await rewardBranchRatingsView(admin,year))!.rows[0];
  await saveRewardYerBranches(admin,{year,source:'edited',rows:people.map(employmentId=>({employmentId,branchId:klg.id,segment:'Sales'}))});
  // Released to the Company CEO: the review is open.
  await owner.db.execute(sql`update reward_unit set preparation_required=false where id=${unitId}::uuid`);
  await expect(saveRewardYerBranches(admin,{year,source:'edited',rows:[{employmentId:people[0],branchId:klg.id,segment:'Non-sales',revision:1}]})).rejects.toMatchObject({code:'reason'});
  const before=await unitRevision();
  const saved=await saveRewardBranchRatings(admin,{year,source:'edited',reason:'Fictional 9+3 results moved the branch up',rows:[{...row('KLG','AE'),id:klg.id,revision:klg.revision,name:klg.name}]});
  expect(saved.jobId).toBeTruthy();
  const job=await settle(saved.jobId!);
  expect(job).toMatchObject({state:'completed',result:{year,area:'branch_rating',reviews:1,marked:1,skipped:0,failed:0}});
  expect(await unitRevision()).toBe(before+1);
  const events=await owner.db.execute<{payload:Record<string,unknown>}>(sql`select payload from domain_event where aggregate_id=${unitId}::uuid and event_type='reward-unit.branch-inputs-changed'`);
  expect(events.map(e=>e.payload)).toEqual([{year,area:'branch_rating',revision:before+1,privateHistory:true}]);
  expect(JSON.stringify(events)).not.toMatch(/AE|KLG|Sales/);
  // Approved: its figures are final; a change reaching it is refused and nothing is saved.
  await owner.db.execute(sql`update reward_unit set status='approved' where id=${unitId}::uuid`);
  const now=(await rewardBranchRatingsView(admin,year))!.rows[0];
  await expect(saveRewardBranchRatings(admin,{year,source:'edited',reason,rows:[{...row('KLG','OU'),id:now.id,revision:now.revision,name:now.name}]})).rejects.toMatchObject({code:'locked'});
  await expect(saveRewardYerBranches(admin,{year,source:'edited',reason,rows:[{employmentId:people[0],branchId:klg.id,segment:'Non-exec',revision:1}]})).rejects.toMatchObject({code:'locked'});
  expect((await rewardBranchRatingsView(admin,year))!.rows[0].rating).toBe('AE');
 },180_000);

 it('copies the previous year\'s list without ratings and skips codes the year already has',async()=>{
  await saveRewardBranchRatings(admin,{year:year-1,source:'edited',reason,rows:[row('KLG','OU'),row('SAL','BE',{note:'Fictional note'})]});
  await saveRewardBranchRatings(admin,{year,source:'edited',reason,rows:[row('KLG','ME')]});
  expect(await copyRewardBranchRatings(admin,{year,reason:'Fictional copy of last year\'s branches'})).toEqual({added:1});
  expect((await rewardBranchRatingsView(admin,year))!.rows.map(r=>[r.code,r.rating,r.note])).toEqual([['KLG','ME',null],['SAL',null,null]]);
  await expect(copyRewardBranchRatings(admin,{year,reason:'short'})).rejects.toThrow();
 },180_000);

 it('copies last year\'s YER Branch by code onto people the year has no value for, once (a second copy adds nothing)',async()=>{
  await saveRewardBranchRatings(admin,{year:year-1,source:'edited',reason,rows:[row('KLG','OU'),row('SAL','BE')]});
  await saveRewardBranchRatings(admin,{year,source:'edited',reason,rows:[row('KLG','ME'),row('SAL','AE')]});
  const prev=Object.fromEntries((await rewardBranchRatingsView(admin,year-1))!.rows.map(r=>[r.code,r.id]));
  // Last year's values are written directly: last year has no branch-factor review, so its population is empty.
  for(const [i,code,segment] of [[0,'KLG','Sales'],[1,'SAL','Non-sales'],[2,'SAL','Non-exec']] as const)
   await owner.db.execute(sql`insert into reward_yer_branch(tenant_id,employment_id,reward_year,branch_rating_id,segment,source,updated_by)
    values(${b.tenantId}::uuid,${people[i]}::uuid,${year-1},${prev[code]}::uuid,${segment},'edited',${admin.userId}::uuid)`);
  const klg=(await rewardBranchRatingsView(admin,year))!.rows.find(r=>r.code==='KLG')!;
  await saveRewardYerBranches(admin,{year,source:'edited',reason,rows:[{employmentId:people[0],branchId:klg.id,segment:'Non-exec',revision:null}]});
  const first=await copyRewardYerBranches(admin,{year,reason:'Fictional copy of last year\'s YER Branch'});
  expect(first.copied).toBe(2);
  const view=(await rewardYerBranchView(admin,year))!;
  const by=Object.fromEntries(view.rows.map(r=>[r.employmentId,[r.branchCode,r.segment,r.source]]));
  expect([by[people[0]],by[people[1]],by[people[2]]]).toEqual([['KLG','Non-exec','edited'],['SAL','Non-sales','copied'],['SAL','Non-exec','copied']]);
  expect(view.missing).toBe(0);
  expect(await copyRewardYerBranches(admin,{year,reason:'Fictional copy of last year\'s YER Branch'})).toEqual({copied:0,jobId:null});
  expect((await rewardYerBranchView(admin,year))!.rows.map(r=>[r.employmentId,r.revision])).toEqual(view.rows.map(r=>[r.employmentId,r.revision]));
 },180_000);

 it('backfills an open review once and records an approved one as legacy (the migration\'s own block)',async()=>{
  const migration=readFileSync('db/migrations/8290_reward_branch_ratings.sql','utf8');
  const start=migration.indexOf('ALTER TABLE public.reward_governance NO FORCE ROW LEVEL SECURITY;'),end=migration.indexOf('ALTER TABLE public.reward_governance FORCE ROW LEVEL SECURITY;');
  const legacy=migration.slice(migration.indexOf('INSERT INTO public.reward_branch_legacy'),migration.indexOf('--> statement-breakpoint',migration.indexOf('INSERT INTO public.reward_branch_legacy')));
  expect(start).toBeGreaterThan(0);expect(end).toBeGreaterThan(start);expect(legacy).toContain("u.status IN('approved','posted')");
  const block=migration.slice(start,end).split('--> statement-breakpoint').map(s=>s.trim()).filter(Boolean);
  expect(block).toHaveLength(2);
  await owner.db.execute(sql`update reward_entry set facts=facts||'{"branch":"Fictional Ipoh","segment":"Sales"}'::jsonb where unit_id=${unitId}::uuid`);
  await owner.db.execute(sql`update reward_governance set state=jsonb_set(state,'{inputs,branchRatings}','{"Fictional Ipoh":"AE"}'::jsonb) where unit_id=${unitId}::uuid`);
  await owner.db.transaction(async tx=>{for(const statement of block)await tx.execute(sql.raw(statement));await tx.execute(sql.raw('ALTER TABLE public.reward_governance FORCE ROW LEVEL SECURITY'));});
  const view=(await rewardBranchRatingsView(admin,year))!;
  expect(view.rows.map(r=>[r.code,r.name,r.rating,r.headcount])).toEqual([['Fictional Ipoh','Fictional Ipoh','AE',3]]);
  const values=await owner.db.execute<{source:string;segment:string}>(sql`select source,segment from reward_yer_branch where tenant_id=${b.tenantId}::uuid`);
  expect(values.map(v=>[v.source,v.segment])).toEqual([['backfill','Sales'],['backfill','Sales'],['backfill','Sales']]);
  expect((await priced())[people[0]].suggestedMultiplierBp).toBe(12000);
  // An approved review is recorded as legacy: it keeps its own values and no change reaches it.
  await owner.db.execute(sql`update reward_unit set preparation_required=false where id=${unitId}::uuid`);
  await owner.db.execute(sql`update reward_unit set status='approved' where id=${unitId}::uuid`);
  await owner.db.execute(sql.raw(legacy));
  expect((await owner.db.execute(sql`select 1 from reward_branch_legacy where unit_id=${unitId}::uuid`)).length).toBe(1);
  const ipoh=view.rows[0];
  expect(await saveRewardBranchRatings(admin,{year,source:'edited',reason,rows:[{...row('Fictional Ipoh','OU'),id:ipoh.id,revision:ipoh.revision,name:ipoh.name}]})).toMatchObject({changed:1,jobId:null});
 },180_000);
});
