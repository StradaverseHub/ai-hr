/** Board 6035dd7a (migration 8590, packs/rewards/branch-ratings.ts) on a real database with fictional data: the Branch
 * performance rating table's Headcount counts the active employees of the row's company whose YER Branch is the row,
 * where a person's YER Branch is their Data Centre value, else the live row of their own company named by the Branch on
 * their employee record (code, else System Labels value):
 *  - Data Centre wins over the employee record; untagged people and the reconciliation (tagged + untagged = total);
 *  - the count date: 31 December (Final), or the given day before then (Provisional); a leaver after the count date still
 *    counts; a transfer follows the assignment's company on the count date; a Data Centre value naming another company's
 *    branch is counted on neither side (cross-company);
 *  - Bonus-eligible: the people in their company's branch-factor review passing its basics without an IR / ER case; null
 *    for a company without a review;
 *  - the side panel's names follow the Data Centre YER Branch list (maintainers all, a PBP their released review's people,
 *    anyone else the numbers only); invalid requests are refused; another tenant sees nothing;
 *  - Activity records each branch's headcount before and after a Data Centre change; the review prices and the YER
 *    Branch list resolves an employee-record-only person the same way the table counts them;
 *  - 8490 + 8510: a voided employment (a reverted import) is counted nowhere and listed in no panel. */
import {randomUUID} from 'node:crypto';
import {sql,eq} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {createPreparingRewardUnit} from './rewards-setup-fixture';
import {migrateRewardMembershipFixture} from './rewards-shared-policy-fixture';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {hireEmployee} from '../core/org';
import {setCompensation} from '../core/comp';
import {defaultPolicy} from '../packs/rewards/model';
import {getRewardUnit,rewardBranchHeadcountPeople,rewardBranchRatingsView,rewardYerBranchView,saveRewardBranchRatings,saveRewardYerBranches,
 type RewardBranchHeadcountPage,type RewardBranchRatingsView} from '../packs/rewards/service';
import {adminCtx,closeAll,createAppUser,entitledCtx,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {todayInKualaLumpur} from '../lib/hr-date';

beforeAll(migrateRewardMembershipFixture);afterAll(closeAll);
const today=todayInKualaLumpur(),year=Number(today.slice(0,4));
const reason='Fictional branch list agreed with the Company CEO';
const factors={Sales:[0,8000,10000,12000,14000],'Non-sales':[0,9000,10000,11000,12000],'Non-exec':[0,9000,10000,11000,12000]} as Record<string,[number,number,number,number,number]>;
const replica=(fn:(tx:Parameters<Parameters<typeof owner.db.transaction>[0]>[0])=>Promise<unknown>)=>owner.db.transaction(async tx=>{await tx.execute(sql`set local session_replication_role=replica`);await fn(tx);});

describe('6035dd7a Branch performance rating headcount from employee records',()=>{
 let b:Base,admin:SessionContext,bu:string,unitId:string,gradeId:string;
 const people:string[]=[];
 const hire=async(name:string,orgBranch:string|null):Promise<string>=>{
  const hired=await hireEmployee(admin,{person:{fullName:name,primaryEmail:`${Math.random().toString(36).slice(2)}@branch-headcount.test`},companyId:b.companyId,departmentId:b.deptA,
   businessUnitId:bu,employmentType:'full_time',hiredOn:`${year-2}-01-01`});
  await owner.db.update(schema.employment).set({gradeId,confirmationDate:`${year-2}-04-01`,orgBranch}).where(eq(schema.employment.id,hired.employmentId));
  return hired.employmentId;
 };
 const seat=async(name:string,role:'pbp'|'bu'|null):Promise<SessionContext>=>{
  const hired=await hireEmployee(admin,{person:{fullName:name,primaryEmail:`${role??'staff'}-${Math.random().toString(36).slice(2)}@branch-headcount.test`},companyId:b.companyId,
   departmentId:b.deptA,employmentType:'full_time',hiredOn:`${year-2}-01-01`});
  const userId=await createAppUser(b.tenantId,hired.personId,'employee');
  if(role)await owner.db.insert(schema.rewardMember).values({tenantId:b.tenantId,unitId,userId,role});
  return{...adminCtx(b),userId,personId:hired.personId,roles:['employee'],grants:[{role:'employee',companyId:null}]};
 };
 const row=(code:string,rating:string|null,extra:Record<string,unknown>={})=>({id:null,revision:null,code,name:`Fictional ${code}`,companyId:b.companyId,systemLabelId:null,rating,
  suppliedByPersonId:null,note:null,archive:false,...extra});
 const branches=async(y=year,day=today)=>{const v=(await rewardBranchRatingsView(admin,y,day))!;return{view:v,by:Object.fromEntries(v.rows.map(r=>[r.code,r]))};};
 const panel=async(ctx:SessionContext,raw:Record<string,unknown>,day=today)=>rewardBranchHeadcountPeople(ctx,{year,...raw},day);
 const who=(page:RewardBranchHeadcountPage|null)=>page!.rows.map(r=>r.employmentId);
 // A second company (the base seed has one) and a person moved into it on a date, with triggers off for these fixture
 // rows only: the dated assignment's company is the employment-company owner's answer for any day.
 const secondCompany=async(name:string)=>(await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:name}).returning())[0].id;
 const transfer=async(employmentId:string,companyId:string,on:string)=>replica(async tx=>{
  await tx.execute(sql`update assignment set valid_to=${on}::date where employment_id=${employmentId}::uuid and superseded_at is null and valid_to is null`);
  await tx.execute(sql`insert into assignment(tenant_id,employment_id,department_id,position_id,cost_center_id,employment_type,company_id,valid_from,valid_to)
   select tenant_id,employment_id,department_id,position_id,cost_center_id,employment_type,${companyId}::uuid,${on}::date,null from assignment
   where employment_id=${employmentId}::uuid and superseded_at is null and valid_to=${on}::date`);
 });
 // A person who has always belonged to the second company.
 const always=async(employmentId:string,companyId:string)=>replica(async tx=>{
  await tx.execute(sql`update assignment set company_id=${companyId}::uuid where employment_id=${employmentId}::uuid`);
  await tx.execute(sql`update employment set company_id=${companyId}::uuid where id=${employmentId}::uuid`);
 });

 beforeEach(async()=>{
  await resetDb();b=await seedBase();await setModule(b.tenantId,'rewards','active');admin=await entitledCtx(b);people.length=0;
  const [adminPerson]=await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:'Fictional Group Rewards editor',primaryEmail:'editor@branch-headcount.test'}).returning();
  await owner.db.update(schema.appUser).set({personId:adminPerson.id}).where(eq(schema.appUser.id,admin.userId!));admin={...admin,personId:adminPerson.id};
  const [unit]=await owner.db.insert(schema.businessUnit).values({tenantId:b.tenantId,companyId:b.companyId,code:'HC',name:'Fictional headcount unit'}).returning();bu=unit.id;
  const [grade]=await owner.db.insert(schema.jobGrade).values({tenantId:b.tenantId,code:'12',name:'Grade 12'}).returning();gradeId=grade.id;
  for(const n of [1,2,3]){
   const id=await hire(`Fictional Branch Employee ${n}`,null);
   await setCompensation(admin,{employmentId:id,basicSalary:5000,effectiveFrom:`${year-2}-01-01`});people.push(id);
  }
  unitId=await createPreparingRewardUnit(admin,{name:'Fictional Headcount Review',year,companyId:b.companyId,businessUnitId:bu,snapshotDate:today},
   {...defaultPolicy(year),bonusStructure:'branch',branchFactors:factors,ranges:{'12':[300000,500000,700000]}});
  await owner.db.execute(sql`update reward_entry set facts=facts||'{"talent":"STAR","performance":"ME","reviewed":true}'::jsonb where unit_id=${unitId}::uuid`);
 },180_000);

 it('counts the row\'s company by the employee record, Data Centre first, with untagged people, the reconciliation and Activity',async()=>{
  const [label]=await owner.db.insert(schema.profileOption).values({tenantId:b.tenantId,category:'branch',value:'Fictional Ipoh Label',label:'Fictional Ipoh'}).returning();
  await saveRewardBranchRatings(admin,{year,source:'edited',reason,rows:[row('KLG','ME'),row('IPH','AE',{systemLabelId:label.id}),row('BTW',null)]});
  await owner.db.execute(sql`update employment set org_branch=case id when ${people[0]}::uuid then 'KLG' when ${people[1]}::uuid then ' klg ' else null end where id in (${people[0]}::uuid,${people[1]}::uuid,${people[2]}::uuid)`);
  // Not in the review (hired into the company after it was built): one named by the System Labels value, one by a
  // Branch no live row has.
  const late=await hire('Fictional Late Joiner',' fictional ipoh label'),stray=await hire('Fictional Stray Employee','Fictional Nowhere');
  let {view,by}=await branches();
  expect([by.KLG.headcount,by.IPH.headcount,by.BTW.headcount]).toEqual([2,1,0]);
  // Bonus-eligible: the review's two KLG people pass its basics; the late joiner is not in the review.
  expect([by.KLG.bonusEligible,by.IPH.bonusEligible,by.BTW.bonusEligible]).toEqual([2,0,0]);
  expect(view.checks).toMatchObject({unrated:1,unratedWithStaff:0,empty:1});
  expect(view.count).toEqual({refDate:today,finalOn:`${year}-12-31`,provisional:today<`${year}-12-31`,total:5,untagged:2,crossCompany:0,tagged:3,fromRecord:3,companies:1});
  expect(view.count!.tagged+view.count!.untagged).toBe(view.count!.total);

  // The side panel: who a headcount counts, with grade, segment, eligible and why not, and where the branch came from.
  const klg=await panel(admin,{kind:'branch',branchId:by.KLG.id});
  expect(klg).toMatchObject({kind:'branch',branchId:by.KLG.id,refDate:today,canManage:true,total:2,more:false,branch:{code:'KLG'}});
  expect(klg!.rows.map(r=>[r.name,r.grade,r.segment,r.eligible,r.reason,r.source])).toEqual([
   ['Fictional Branch Employee 1','12',null,true,null,'employee_record'],['Fictional Branch Employee 2','12',null,true,null,'employee_record']]);
  expect(who(await panel(admin,{kind:'branch',branchId:by.KLG.id,after:klg!.rows[0].key}))).toEqual([people[1]]);
  const untagged=await panel(admin,{kind:'untagged'});
  expect(untagged!.rows.map(r=>[r.employmentId,r.eligible,r.reason,r.source])).toEqual([[people[2],true,null,null],[stray,false,'not_in_review',null]]);
  expect(who(await panel(admin,{kind:'branch',branchId:by.IPH.id}))).toEqual([late]);

  // Data Centre wins: one KLG person moves to IPH; the late joiner keeps the record's IPH with a Data Centre segment.
  expect(await saveRewardYerBranches(admin,{year,source:'edited',rows:[{employmentId:people[1],branchId:by.IPH.id,segment:'Sales'},{employmentId:late,branchId:null,segment:'Non-sales'}]}))
   .toMatchObject({added:2});
  ({view,by}=await branches());
  expect([by.KLG.headcount,by.IPH.headcount,by.BTW.headcount]).toEqual([1,2,0]);
  expect(view.count).toMatchObject({total:5,untagged:2,tagged:3,fromRecord:2,crossCompany:0});
  const iph=await panel(admin,{kind:'branch',branchId:by.IPH.id});
  expect(iph!.rows.map(r=>[r.employmentId,r.segment,r.source,r.eligible,r.reason])).toEqual([[people[1],'Sales','datacentre',true,null],[late,'Non-sales','employee_record',false,'not_in_review']]);
  // Activity: the headcount of each branch the change moved, before and after.
  const [change]=await owner.db.execute<{summary:{lines:{key:string;label:string;before:string|null;after:string|null}[]}}>(sql`select summary from reward_config_change
   where tenant_id=${b.tenantId}::uuid and area='yer_branch'`);
  expect(change.summary.lines.filter(l=>l.key.startsWith('headcount:')).sort((x,y)=>x.label.localeCompare(y.label))).toEqual([
   {key:`headcount:${by.IPH.id}`,label:'Headcount · IPH · Fictional IPH',before:'1',after:'2'},
   {key:`headcount:${by.KLG.id}`,label:'Headcount · KLG · Fictional KLG',before:'2',after:'1'}]);
  expect(change.summary.lines.filter(l=>!l.key.startsWith('headcount:')).map(l=>l.key).sort()).toEqual([people[1],late].sort());

  // Invalid requests are refused, in the service and in the database.
  await expect(panel(admin,{kind:'branch'})).rejects.toThrow();
  await expect(panel(admin,{kind:'untagged',branchId:by.KLG.id})).rejects.toThrow();
  await expect(panel(admin,{kind:'everyone'})).rejects.toThrow();
  await expect(withTenant(admin,tx=>tx.execute(sql`select app.reward_branch_headcount_people(${year},${today}::date,'everyone',null,null,50)`))
   .catch((error:{cause?:{code?:string}})=>{throw error.cause??error;})).rejects.toMatchObject({code:'22023'});
  // The application role reaches the internal readers only through the granted ones.
  await expect(withTenant(admin,tx=>tx.execute(sql`select count(*) from app.reward_branch_people(${year},${today}::date)`))
   .catch((error:{cause?:{code?:string}})=>{throw error.cause??error;})).rejects.toMatchObject({code:'42501'});

  // Another tenant sees none of it, even with this tenant's branch id.
  const other=await seedBase();await setModule(other.tenantId,'rewards','active');const otherAdmin=await entitledCtx(other);
  const otherView=await rewardBranchRatingsView(otherAdmin,year,today);
  expect(otherView?.rows??[]).toEqual([]);expect(otherView?.count?.total??0).toBe(0);
  const otherPanel=await panel(otherAdmin,{kind:'branch',branchId:by.KLG.id});
  expect(otherPanel?.rows??[]).toEqual([]);expect(otherPanel?.branch??null).toBeNull();
 },180_000);

 it('counts as at 31 December or the given day before then, keeps a later leaver, follows a transfer\'s date and flags another company\'s branch',async()=>{
  await saveRewardBranchRatings(admin,{year:year-1,source:'edited',reason,rows:[row('KLG','ME')]});
  await saveRewardBranchRatings(admin,{year,source:'edited',reason,rows:[row('KLG','ME')]});
  await owner.db.execute(sql`update employment set org_branch='KLG' where id in (${people[0]}::uuid,${people[1]}::uuid,${people[2]}::uuid)`);
  // people[1] leaves in January of this year (after last year's count date); people[2] left in the middle of last year.
  await replica(async tx=>{
   await tx.execute(sql`update employment set resignation_date=${`${year}-01-10`}::date,last_working_date=${`${year}-01-15`}::date where id=${people[1]}::uuid`);
   await tx.execute(sql`update employment set terminated_on=${`${year-1}-06-30`}::date where id=${people[2]}::uuid`);
  });
  const prev=await branches(year-1);
  expect(prev.view.count).toMatchObject({refDate:`${year-1}-12-31`,finalOn:`${year-1}-12-31`,provisional:false,total:2,untagged:0,tagged:2});
  // Last year has no branch-factor review: Bonus-eligible is not known.
  expect([prev.by.KLG.headcount,prev.by.KLG.bonusEligible]).toEqual([2,null]);
  const march=`${year}-03-01`,after=`${year+1}-01-05`;
  let mid=await branches(year,march);
  expect(mid.view.count).toMatchObject({refDate:march,provisional:true,total:1});expect(mid.by.KLG.headcount).toBe(1);

  // people[0] moves to a second company (with its own live row) on 1 July: before then KLG counts them; on 31 December
  // they belong to the second company, whose rows do not match their Branch, so they are untagged there.
  const second=await secondCompany('Fictional Second Branch Sdn Bhd');
  await saveRewardBranchRatings(admin,{year,source:'edited',reason,rows:[row('PNG','ME',{companyId:second})]});
  await transfer(people[0],second,`${year}-07-01`);
  mid=await branches(year,march);
  expect([mid.by.KLG.headcount,mid.by.PNG.headcount,mid.view.count!.companies]).toEqual([1,0,1]);
  let fin=await branches(year,after);
  expect(fin.view.count).toMatchObject({refDate:`${year}-12-31`,provisional:false,total:1,untagged:1,tagged:0,crossCompany:0,companies:1});
  expect([fin.by.KLG.headcount,fin.by.PNG.headcount]).toEqual([0,0]);
  // A Data Centre value naming the first company's KLG is another company's branch on the count date: counted on
  // neither side, so the reconciliation differs and the panel lists them.
  await saveRewardYerBranches(admin,{year,source:'edited',rows:[{employmentId:people[0],branchId:fin.by.KLG.id,segment:'Sales'}]});
  fin=await branches(year,after);
  expect(fin.view.count).toMatchObject({total:1,untagged:0,tagged:0,crossCompany:1});
  expect(fin.view.count!.tagged+fin.view.count!.untagged).not.toBe(fin.view.count!.total);
  const cross=await panel(admin,{kind:'cross'},after);
  expect(cross!.rows.map(r=>[r.employmentId,r.branchCode,r.company,r.source])).toEqual([[people[0],'KLG','Fictional Second Branch Sdn Bhd','datacentre']]);
  expect(cross).toMatchObject({refDate:`${year}-12-31`,provisional:false});
  // In March they were still in the first company: the same value is KLG's.
  mid=await branches(year,march);
  expect([mid.by.KLG.headcount,mid.view.count!.crossCompany]).toEqual([1,0]);
 },180_000);

 it('shows names only to those who may see the YER Branch list: a PBP their released review\'s people, others the numbers',async()=>{
  await saveRewardBranchRatings(admin,{year,source:'edited',reason,rows:[row('KLG','ME')]});
  await owner.db.execute(sql`update employment set org_branch='KLG' where id in (${people[0]}::uuid,${people[1]}::uuid,${people[2]}::uuid)`);
  const late=await hire('Fictional Late Joiner','KLG');
  const pbp=await seat('Fictional PBP','pbp');
  const {by}=await branches();
  expect(by.KLG.headcount).toBe(4);
  // Preparing: the PBP seat is not yet in the review's audience.
  expect(await panel(pbp,{kind:'branch',branchId:by.KLG.id})).toBeNull();
  // Released to the Company CEO; the third person is not yet validated (the Data check's rule).
  await owner.db.execute(sql`update reward_unit set preparation_required=false where id=${unitId}::uuid`);
  await owner.db.execute(sql`update reward_entry set facts=facts||'{"reviewed":false}'::jsonb where unit_id=${unitId}::uuid and employment_id=${people[2]}::uuid`);
  const seen=await panel(pbp,{kind:'branch',branchId:by.KLG.id});
  expect(seen).toMatchObject({canManage:false,total:2});
  expect(who(seen).sort()).toEqual([people[0],people[1]].sort());
  expect(who(seen)).not.toContain(late);
  expect((await panel(pbp,{kind:'untagged'}))!.rows).toEqual([]);
  // The maintainer sees all four.
  expect(who(await panel(admin,{kind:'branch',branchId:by.KLG.id})).sort()).toEqual([people[0],people[1],people[2],late].sort());
  // A Matrices viewer reads the table but no names; a Company CEO seat holder and an employee read neither.
  const viewer=await seat('Fictional CTRO set-up viewer',null);
  await owner.db.execute(sql`insert into reward_setup_grant(tenant_id,user_id,role,valid_from,created_by,reason)
   values(${b.tenantId}::uuid,${viewer.userId}::uuid,'ctro','2000-01-01',${b.adminUserId}::uuid,'Fictional CTRO set-up grant who views the Matrices')`);
  const viewerView:RewardBranchRatingsView|null=await rewardBranchRatingsView(viewer,year,today);
  expect(viewerView!.rows.find(r=>r.code==='KLG')!.headcount).toBe(4);
  expect(await panel(viewer,{kind:'branch',branchId:by.KLG.id})).toBeNull();
  for(const ctx of [await seat('Fictional Company CEO','bu'),await seat('Fictional employee',null)]){
   expect(await rewardBranchRatingsView(ctx,year,today)).toBeNull();
   expect(await panel(ctx,{kind:'branch',branchId:by.KLG.id})).toBeNull();
  }
 },180_000);

 it('prices and lists an employee-record-only person on the branch the table counts, and explains who is not bonus-eligible',async()=>{
  await saveRewardBranchRatings(admin,{year,source:'edited',reason,rows:[row('KLG','AE'),row('IPH','ME')]});
  let {by}=await branches();
  await owner.db.execute(sql`update employment set org_branch='klg' where id=${people[0]}::uuid`);
  await saveRewardYerBranches(admin,{year,source:'edited',rows:[{employmentId:people[0],branchId:null,segment:'Sales'},{employmentId:people[1],branchId:by.IPH.id,segment:'Non-sales'}]});
  const unit=await getRewardUnit(admin,unitId);
  const rows=Object.fromEntries(people.map(id=>[id,unit.rows.find(r=>r.source.employmentId===id)!]));
  // KLG is AE and the Data Centre segment is Sales: the Sales factor at AE; IPH is ME for Non-sales; the third person has
  // neither a Data Centre value nor a Branch on their record: nil and blocked.
  expect([rows[people[0]].suggestedMultiplierBp,rows[people[1]].suggestedMultiplierBp,rows[people[2]].suggestedMultiplierBp]).toEqual([12000,10000,0]);
  expect(unit.flags.filter(f=>f.code==='PPCH-01').map(f=>f.entryId)).toEqual([rows[people[2]].id]);
  // The YER Branch list shows the record's branch as the default, does not call it missing and filters by it.
  const yer=(await rewardYerBranchView(admin,year))!;
  const first=yer.rows.find(r=>r.employmentId===people[0])!;
  expect([first.branchId,first.defaultBranchId,first.defaultBranchCode,first.segment]).toEqual([null,by.KLG.id,'KLG','Sales']);
  expect([yer.total,yer.missing]).toEqual([3,1]);
  expect((await rewardYerBranchView(admin,year,{branch:by.KLG.id}))!.rows.map(r=>r.employmentId)).toEqual([people[0]]);

  // An active IR / ER case takes a person out of Bonus-eligible, with the reason.
  await owner.db.execute(sql`insert into reward_er_case(tenant_id,employment_id,company_id,reward_year,case_ref,recorded_on,source)
   values(${b.tenantId}::uuid,${people[1]}::uuid,${b.companyId}::uuid,${year},'IR-HC-1',${`${year}-11-02`}::date,'manual')`);
  // A company with a live row but no branch-factor review: headcount counted, Bonus-eligible not known.
  const second=await secondCompany('Fictional Sabah Trading Sdn Bhd');
  await saveRewardBranchRatings(admin,{year,source:'edited',reason,rows:[row('SBH','ME',{companyId:second})]});
  const sabah=await hire('Fictional Sabah Employee','SBH');
  await always(sabah,second);
  ({by}=await branches());
  expect([by.KLG.headcount,by.KLG.bonusEligible,by.IPH.headcount,by.IPH.bonusEligible,by.SBH.headcount,by.SBH.bonusEligible]).toEqual([1,1,1,0,1,null]);
  expect((await panel(admin,{kind:'branch',branchId:by.IPH.id}))!.rows.map(r=>[r.eligible,r.reason])).toEqual([[false,'er_case']]);
  expect((await panel(admin,{kind:'branch',branchId:by.SBH.id}))!.rows.map(r=>[r.employmentId,r.eligible,r.reason,r.company])).toEqual([[sabah,null,'no_review','Fictional Sabah Trading Sdn Bhd']]);
 },180_000);
 it('counts a voided employment nowhere: not in a branch, not untagged, not in any panel',async()=>{
  await saveRewardBranchRatings(admin,{year,source:'edited',reason,rows:[row('KLG','ME')]});
  await owner.db.execute(sql`update employment set org_branch='KLG' where id=${people[0]}::uuid`);
  const kept=await hire('Fictional Kept Employee','KLG'),voided=await hire('Fictional Reverted Import','KLG'),voidedUntagged=await hire('Fictional Reverted Untagged',null);
  let {view,by}=await branches();
  expect([by.KLG.headcount,view.count!.total,view.count!.untagged]).toEqual([3,6,3]);
  // As an employee-import revert does it: final, with the employee code moved aside.
  for(const id of [voided,voidedUntagged])await owner.client`update employment set voided_at=now(),voided_by=${b.adminUserId}::uuid,void_reason='Fictional reverted import',
   voided_import_attempt_id=${randomUUID()}::uuid,voided_employee_code=employee_code,employee_code=null where id=${id}::uuid`;
  ({view,by}=await branches());
  expect([by.KLG.headcount,view.count!.total,view.count!.untagged,view.count!.tagged]).toEqual([2,4,2,2]);
  expect(who(await panel(admin,{kind:'branch',branchId:by.KLG.id})).sort()).toEqual([people[0],kept].sort());
  expect(who(await panel(admin,{kind:'untagged'}))).not.toContain(voidedUntagged);
  expect((await rewardYerBranchView(admin,year))!.rows.map(r=>r.employmentId)).not.toContain(voided);
 },180_000);
});
