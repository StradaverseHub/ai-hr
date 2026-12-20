/** Board 343ae9cf — Reward Desk › Configuration › Cycle readiness against the database (migration 7630 and
 * packs/rewards/readiness.ts). Fictional tenant data only.
 *
 * The fixture is a 2026 year-end cycle with two companies, each with one annual review, written directly (owner, with
 * triggers off, so each live check's source can be set to exactly one gap): Company CEO, BU CEO and PBP seats held by
 * employed users, CTRO and EC whole-group roles, ordered calendars, a confirmed PAT, budget inputs and complete entries.
 * It proves:
 *  - every one of the 17 live checks reads "in place" on the clean fixture, and turns into its issue, alone, with an
 *    independently known count, when exactly its source has a gap; the tiles' dates come from the calendar and the
 *    expected release;
 *  - a Group Rewards tick and untick each write one sign-off change, one append-only history row and one change-log row
 *    (shown on Configuration › Change log), and a repeated tick writes nothing;
 *  - nobody else can view, tick, open or read the tables (CTRO, a Company CEO seat, the raw definers and the tables);
 *  - Open the cycle refuses without a reason while items are open, opens with one (logged), refuses a second opening,
 *    and opens without a reason once all 34 are signed off;
 *  - the release gate refuses an unopened cycle and admits an opened one, or one with a review already released;
 *  - the Home card reads the same figures, and is null for everyone else. */
import {randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {hireEmployee} from '../core/org';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {defaultPolicy,emptyFacts,emptyRecommendation} from '../packs/rewards/model';
import {rewardCycleSettingsDefaults} from '../packs/rewards/organisation-model';
import {REWARD_READINESS_CODES,REWARD_READINESS_LIVE,RewardReadinessError,openRewardCompanies,openRewardCycle,rewardCycleCompanies,rewardCycleReadiness,rewardCycleReadinessCard,signRewardReadinessItem} from '../packs/rewards/readiness';
import {keepCarriedRewardsAdmin} from './helpers/rewards-owner';

type Actor={userId:string;personId:string;employmentId:string;ctx:SessionContext};
let b:Base,gr:Actor,ctro:Actor,ec:Actor,cycleId:string,unitA:string,unitB:string,companyB:string;
const seats:Record<string,Actor>={};const staff:{unitId:string;actor:Actor}[]=[];
const year=2026,snapshot='2026-10-31';

/** Fixture writes and gap injections: owner, tenant set, triggers off. */
const raw=<T,>(fn:(tx:Parameters<Parameters<typeof owner.db.transaction>[0]>[0])=>Promise<T>)=>owner.db.transaction(async tx=>{
 await tx.execute(sql`set local session_replication_role=replica`);await tx.execute(sql`select set_config('app.tenant_id',${b.tenantId},true)`);return fn(tx);});
async function actor(name:string):Promise<Actor>{
 const hired=await hireEmployee(adminCtx(b),{person:{fullName:name,primaryEmail:randomUUID()+'@readiness.test'},companyId:b.companyId,departmentId:b.deptA,costCenterId:b.costCenterId,
  employmentType:'full_time',employeeCode:'RD-'+randomUUID().slice(0,8),hiredOn:'2024-01-01'});
 const userId=await createAppUser(b.tenantId,hired.personId,'employee');
 await owner.db.execute(sql`update employment set org_branch='Kuala Lumpur',confirmation_date='2024-04-01' where id=${hired.employmentId}::uuid`);
 return{userId,personId:hired.personId,employmentId:hired.employmentId,ctx:{...adminCtx(b),userId,personId:hired.personId,roles:['employee'],grants:[{role:'employee',companyId:null}]}};
}
const source=(a:Actor,grade='12')=>({employmentId:a.employmentId,personId:a.personId,compensationId:randomUUID(),employeeCode:'RD',name:'Fictional reviewee',grade,gradeId:null,
 basicCents:450000,currency:'MYR',payMode:'monthly',hiredOn:'2024-01-01',confirmedOn:'2024-04-01',notice:false,lastPayChange:null,confirmationPayChange:false,performanceReviewId:null,performanceRating:null});
const inputs={targetCents:100000000,forecastCents:90000000,actualCents:null,targetMonthsBp:20000,multiplierBp:10000,branchRatings:{}};
const governance=(extra:Record<string,unknown>={})=>({version:1,inputs,selection:null,exemption:null,awards:{},previousPools:null,...extra});

async function build(){
 await resetDb();b=await seedBase();await setModule(b.tenantId,'rewards','active');staff.length=0;
 gr=await actor('Fictional Group Rewards lead');ctro=await actor('Fictional CTRO');ec=await actor('Fictional Executive Chairman');
 for(const key of ['buA','bgA','pbpA','buB','bgB','pbpB'])seats[key]=await actor(`Fictional seat ${key}`);
 const people=[await actor('Fictional reviewee 1'),await actor('Fictional reviewee 2'),await actor('Fictional reviewee 3'),await actor('Fictional reviewee 4')];
 await raw(async tx=>{
  await tx.execute(sql`insert into reward_setup_grant(tenant_id,user_id,role,valid_from,created_by,reason) values(${b.tenantId}::uuid,${gr.userId}::uuid,'gr','2000-01-01',${b.adminUserId}::uuid,'Fictional whole-group Group Rewards editor')`);
  await tx.execute(sql`insert into reward_group_role_grant(tenant_id,user_id,role,active,revision) values(${b.tenantId}::uuid,${ctro.userId}::uuid,'ctro',true,1),(${b.tenantId}::uuid,${ec.userId}::uuid,'ec',true,1)`);
  const [company]=await tx.insert(schema.company).values({tenantId:b.tenantId,legalName:'Fictional Second Sdn Bhd'}).returning();companyB=company.id;
  const [buA]=await tx.insert(schema.businessUnit).values({tenantId:b.tenantId,companyId:b.companyId,code:'RD-A',name:'Fictional unit A'}).returning();
  const [buB]=await tx.insert(schema.businessUnit).values({tenantId:b.tenantId,companyId:companyB,code:'RD-B',name:'Fictional unit B'}).returning();
  const [cycle]=await tx.insert(schema.rewardCycle).values({tenantId:b.tenantId,name:'Fictional 2026 year-end',year,createdBy:gr.userId}).returning();cycleId=cycle.id;
  const policy={...defaultPolicy(year),ranges:{'12':[300000,400000,500000] as [number,number,number]}};
  const units=await tx.insert(schema.rewardUnit).values([{tenantId:b.tenantId,cycleId,companyId:b.companyId,businessUnitId:buA.id,policy,snapshotDate:snapshot,createdBy:gr.userId},
   {tenantId:b.tenantId,cycleId,companyId:companyB,businessUnitId:buB.id,policy,snapshotDate:snapshot,createdBy:gr.userId}]).returning({id:schema.rewardUnit.id});
  unitA=units[0].id;unitB=units[1].id;
  await tx.insert(schema.rewardMember).values([['buA','bu',unitA],['bgA','bg',unitA],['pbpA','pbp',unitA],['buB','bu',unitB],['bgB','bg',unitB],['pbpB','pbp',unitB]]
   .map(([key,role,unitId])=>({tenantId:b.tenantId,unitId,userId:seats[key].userId,role:role as 'bu'})));
  for(const companyId of [b.companyId,companyB])await tx.insert(schema.rewardCalendar).values({tenantId:b.tenantId,cycleId,companyId,buDue:'2026-12-11',bgDue:'2026-12-18',grDue:'2027-01-05',
   ctroDue:'2027-01-12',ecDue:'2027-01-19',payrollDue:'2027-01-25',caseDue:'2026-12-10',updatedBy:gr.userId});
  people.forEach((p,i)=>staff.push({unitId:i<2?unitA:unitB,actor:p}));
  await tx.insert(schema.rewardEntry).values(staff.map(s=>({tenantId:b.tenantId,unitId:s.unitId,employmentId:s.actor.employmentId,source:source(s.actor) as never,
   facts:{...emptyFacts(),talent:'STAR' as const,performance:'ME' as const,reviewed:true},recommendation:emptyRecommendation()})));
  await tx.insert(schema.rewardGovernance).values([unitA,unitB].map(unitId=>({tenantId:b.tenantId,unitId,state:governance() as never})));
  for(const companyId of [b.companyId,companyB])await tx.execute(sql`insert into reward_pat_version(tenant_id,company_id,year,revision,inputs,state,created_by,created_by_person_id,confirmed_by,confirmed_by_person_id,confirmed_at,reason)
   values(${b.tenantId}::uuid,${companyId}::uuid,${year},1,${JSON.stringify({targetCents:100000000,forecastCents:90000000,actualCents:null,targetMonthsBp:20000})}::jsonb,'confirmed',
   ${ctro.userId}::uuid,${ctro.personId}::uuid,${gr.userId}::uuid,${gr.personId}::uuid,now(),'Fictional confirmed PAT for readiness')`);
 });
}
const read=async(ctx:SessionContext=gr.ctx)=>{const r=await rewardCycleReadiness(ctx,cycleId);expect(r.allowed).toBe(true);return r.value!;};
// e19d105a: D07 now reads the Data check owner (blockers and certification, migration 7970); test/reward-data-centre.test.ts
// covers it, so the one-gap-at-a-time checks here leave it out.
const issues=async()=>Object.entries((await read()).checks).filter(([code,c])=>c.status==='issue'&&code!=='D07'&&code!=='D01').map(([code,c])=>[code,c.count]);
const entrySet=(unitId:string,path:string,value:unknown,which=0)=>raw(tx=>tx.execute(sql`update reward_entry set ${sql.raw(path.split('.')[0])}=jsonb_set(${sql.raw(path.split('.')[0])},${`{${path.split('.')[1]}}`}::text[],${JSON.stringify(value)}::jsonb)
 where id=(select id from reward_entry where unit_id=${unitId}::uuid order by employment_id offset ${which} limit 1)`));
const policySet=(unitId:string,key:string,value:unknown)=>raw(tx=>tx.execute(sql`update reward_unit set policy=jsonb_set(policy,${`{${key}}`}::text[],${JSON.stringify(value)}::jsonb) where id=${unitId}::uuid`));
const stateSet=(unitId:string,state:unknown)=>raw(tx=>tx.execute(sql`update reward_governance set state=${JSON.stringify(state)}::jsonb where unit_id=${unitId}::uuid`));
const log=()=>owner.db.execute<{area:string;action:string;actor_id:string;item_id:string;item_label:string;reason:string;summary:{lines:{key:string;before:string|null;after:string|null}[]}}>(sql`select area,action,actor_id,item_id,item_label,reason,summary from reward_config_change where tenant_id=${b.tenantId}::uuid order by at,id`);
const history=()=>owner.db.execute<{item_code:string|null;action:string;actor_id:string;reason:string|null;open_items:number|null}>(sql`select item_code,action,actor_id,reason,open_items from reward_cycle_readiness_history where tenant_id=${b.tenantId}::uuid order by at,id`);

beforeAll(migrateTestDb);afterAll(closeAll);

describe('343ae9cf Cycle readiness live checks',()=>{
 beforeAll(build,180_000);
 it('reads every live check from its own source, one gap at a time',async()=>{
  const clean=await read();
  expect(clean.cycle).toMatchObject({id:cycleId,name:'Fictional 2026 year-end',year,openedAt:null,releasedReview:false});
  expect([clean.companies,clean.reviews,clean.companyCeoDue,clean.windowOpens]).toEqual([2,2,'2026-12-11',null]);
  expect(Object.keys(clean.checks).sort()).toEqual([...REWARD_READINESS_LIVE].sort());
  // c0d8f827: a check with nothing to count is Not applicable (no PPCH company, no exemption, no nomination), not in place.
  expect(Object.entries(clean.checks).filter(([,c])=>c.status==='na').map(([code])=>code).sort()).toEqual(['B06','D05','D06','M05']);
  expect(Object.entries(clean.checks).filter(([code,c])=>c.status!=='ok'&&c.status!=='na'&&code!=='D07'&&code!=='D01')).toEqual([]);
  expect(clean.checks.D07.status).toBe('issue');
  // fc1ce5ce: no sync run has checked either review yet, so D01 lists both (D01 is covered in reward-data-sync-route-db).
  expect(clean.checks.D01).toMatchObject({status:'issue',count:2,total:2});
  // c0d8f827: every result says what it counted (both companies, all four eligible people, both reviews).
  expect(clean.checks.C01.messages).toEqual([{key:'C01.okOf',values:{total:2,date:'2027-01-25'}}]);
  expect(clean.checks.C02.messages).toEqual([{key:'C02.okOf',values:{total:2,date:'2026-12-10'}}]);
  expect(clean.checks.B02.messages).toEqual([{key:'B02.okOf',values:{total:2}}]);
  expect(clean.checks.D03.messages).toEqual([{key:'D03.okOf',values:{total:4,year:2026}}]);
  expect(clean.checks.E01.messages).toEqual([{key:'E01.okOf',values:{total:2}}]);
  expect(clean.checks.D05.messages).toEqual([{key:'D05.na'}]);
  expect([clean.reviewedCompanies,clean.ratingsYear]).toEqual([2,2026]);
  // Six seat holders and the CTRO and EC whole-group holders are active users.
  expect(clean.checks.C04.messages).toEqual([{key:'C04.ok',values:{count:8}}]);
  expect(clean.summary).toEqual({total:34,signedOff:0,open:34,liveIssues:2});

  const gap=async(code:string,count:number,apply:()=>Promise<unknown>,undo:()=>Promise<unknown>)=>{await apply();expect(await issues(),code).toEqual([[code,count]]);await undo();expect(await issues(),code+' restored').toEqual([]);};
  await gap('C01',1,()=>raw(tx=>tx.execute(sql`update reward_calendar set gr_due='2026-12-17' where company_id=${companyB}::uuid`)),()=>raw(tx=>tx.execute(sql`update reward_calendar set gr_due='2027-01-05'`)));
  await gap('C02',2,()=>raw(tx=>tx.execute(sql`update reward_calendar set case_due='2026-12-11'`)),()=>raw(tx=>tx.execute(sql`update reward_calendar set case_due='2026-12-10'`)));
  await gap('C04',1,()=>raw(tx=>tx.execute(sql`update reward_group_role_grant set active=false where role='ec'`)),()=>raw(tx=>tx.execute(sql`update reward_group_role_grant set active=true`)));
  // A PBP seat that starts only in 2030 is not held today.
  await gap('O02',1,()=>raw(tx=>tx.execute(sql`update reward_member set valid_from='2030-01-01' where role='pbp' and unit_id=${unitB}::uuid`)),
   ()=>raw(tx=>tx.execute(sql`update reward_member set valid_from='2020-01-01' where role='pbp' and unit_id=${unitB}::uuid`)));
  // A Company CEO seat whose login was archived: the review has no CEO user (C04) and no Company CEO picked from active users (O02).
  await raw(tx=>tx.execute(sql`update app_user set archived_at=now() where id=${seats.buA.userId}::uuid`));
  expect(await issues()).toEqual([['C04',1],['O02',1]]);
  await raw(tx=>tx.execute(sql`update app_user set archived_at=null where id=${seats.buA.userId}::uuid`));
  await entrySet(unitA,'facts.seniorPlan',true);
  expect((await read()).checks.O04).toEqual({status:'ok',count:0,total:1,messages:[{key:'O04.ok',values:{count:1}}]});
  await gap('O04',1,()=>entrySet(unitA,'source.notice',true),()=>entrySet(unitA,'source.notice',false));
  await entrySet(unitA,'facts.seniorPlan',false);
  await gap('D02',1,()=>raw(tx=>tx.execute(sql`update assignment set cost_center_id=null where employment_id=${staff[3].actor.employmentId}::uuid`)),
   ()=>raw(tx=>tx.execute(sql`update assignment set cost_center_id=${b.costCenterId}::uuid where employment_id=${staff[3].actor.employmentId}::uuid`)));
  await gap('D02',1,()=>entrySet(unitB,'source.hiredOn',null),()=>entrySet(unitB,'source.hiredOn','2024-01-01'));
  await gap('D03',1,()=>entrySet(unitB,'facts.performance',null,1),()=>entrySet(unitB,'facts.performance','ME',1));
  // Branch structure: both unit A entries are eligible PPCH staff without a YER Branch or segment (D05). 36a2e10b + a40dcebd:
  // the review's own branch and segment no longer count; Data Centre's YER Branch (reward_yer_branch) and the Matrices
  // Branch performance rating table (reward_branch_rating) do. A rated YER Branch with people clears both; unrating it is M05.
  await gap('D05',2,()=>policySet(unitA,'bonusStructure','branch'),()=>policySet(unitA,'bonusStructure','standard'));
  await policySet(unitA,'bonusStructure','branch');
  await entrySet(unitA,'facts.segment','Sales',0);await entrySet(unitA,'facts.segment','Sales',1);
  expect(await issues(),'a review segment alone no longer clears D05').toEqual([['D05',2]]);
  const branchId=randomUUID();
  await raw(async tx=>{
   await tx.execute(sql`insert into reward_branch_rating(id,tenant_id,reward_year,code,name,company_id,rating) values(${branchId}::uuid,${b.tenantId}::uuid,${year},'IPH','Fictional Ipoh',${b.companyId}::uuid,'ME')`);
   await tx.execute(sql`insert into reward_yer_branch(tenant_id,employment_id,reward_year,branch_rating_id,segment,source)
    select ${b.tenantId}::uuid,e.employment_id,${year},${branchId}::uuid,'Sales','edited' from reward_entry e where e.unit_id=${unitA}::uuid`);
  });
  expect(await issues(),'YER Branch and a rating in place').toEqual([]);
  await gap('M05',1,()=>raw(tx=>tx.execute(sql`update reward_branch_rating set rating=null where id=${branchId}::uuid`)),
   ()=>raw(tx=>tx.execute(sql`update reward_branch_rating set rating='ME' where id=${branchId}::uuid`)));
  await gap('D05',1,()=>raw(tx=>tx.execute(sql`update reward_yer_branch set segment=null where employment_id=${staff[0].actor.employmentId}::uuid`)),
   ()=>raw(tx=>tx.execute(sql`update reward_yer_branch set segment='Sales' where employment_id=${staff[0].actor.employmentId}::uuid`)));
  // An archived YER Branch is no YER Branch.
  await gap('D05',2,()=>raw(tx=>tx.execute(sql`update reward_branch_rating set archived_at=now() where id=${branchId}::uuid`)),
   ()=>raw(tx=>tx.execute(sql`update reward_branch_rating set archived_at=null where id=${branchId}::uuid`)));
  await raw(async tx=>{await tx.execute(sql`delete from reward_yer_branch where tenant_id=${b.tenantId}::uuid`);await tx.execute(sql`delete from reward_branch_rating where tenant_id=${b.tenantId}::uuid`);});
  await policySet(unitA,'bonusStructure','standard');
  await gap('D06',1,()=>entrySet(unitB,'recommendation.promotionGrade','13'),()=>entrySet(unitB,'recommendation.reason','Fictional business case of more than thirty characters'));
  // e19d105a: an undecided PIP case is a Data check blocker, counted by D07.
  const d07=async()=>(await read()).checks.D07;const blockersBefore=(await d07()).count??0;
  await entrySet(unitA,'facts.pipCase',true);expect((await d07()).count).toBe(blockersBefore+1);await entrySet(unitA,'facts.pipCase',false);
  await gap('M01',1,()=>entrySet(unitB,'source.grade','15'),()=>entrySet(unitB,'source.grade','12'));
  await gap('B02',1,()=>raw(tx=>tx.execute(sql`update reward_pat_version set inputs=jsonb_set(inputs,'{forecastCents}','null') where company_id=${companyB}::uuid`)),
   ()=>raw(tx=>tx.execute(sql`update reward_pat_version set inputs=jsonb_set(inputs,'{actualCents}','95000000') where company_id=${companyB}::uuid`)));
  await gap('B06',1,()=>stateSet(unitB,governance({exemption:{reason:'',proposedBy:gr.userId,confirmedBy:null,confirmedAt:null}})),
   ()=>stateSet(unitB,governance({exemption:{reason:'Fictional exemption agreed with the CTRO',proposedBy:gr.userId,confirmedBy:ctro.userId,confirmedAt:'2026-11-01T00:00:00Z'}})));
  await gap('E01',1,()=>policySet(unitA,'joinedBefore','2025-10-01'),()=>policySet(unitA,'joinedBefore','2026-10-01'));
  await gap('E02',1,()=>policySet(unitB,'blockedFrom','2027-01-01'),()=>policySet(unitB,'blockedFrom','2026-10-01'));
  await gap('G01',1,()=>stateSet(unitA,governance({inputs:{...inputs,targetCents:null,forecastCents:null}})),()=>stateSet(unitA,governance()));
  // c0d8f827: the Window opens tile reads the window opening date saved in Eligibility & dates, never the retired
  // Review Set-up expected release.
  await stateSet(unitB,governance({preparation:{version:1,state:'preparing',expectedRelease:'2026-11-02',steps:{}}}));
  expect((await read()).windowOpens).toBeNull();
  await raw(tx=>tx.execute(sql`insert into reward_cycle_setting(tenant_id,cycle_id,settings,updated_by)
   values(${b.tenantId}::uuid,${cycleId}::uuid,${JSON.stringify({...rewardCycleSettingsDefaults(year),windowOpens:'2026-11-02'})}::jsonb,${gr.userId}::uuid)`));
  const windowed=await read();
  expect(windowed.windowOpens).toBe('2026-11-02');expect(windowed.checks.C01.status).toBe('ok');
  await stateSet(unitB,governance());
 },180_000);
 // 8410 restates app.reward_cycle_readiness after 8290 restated it (release controller, 5 December 2026): one read must
 // carry 8290's D05 / M05 (YER Branch values and the rating table) and 8410's D04 (the IR / ER case list) together, and
 // the change-log area check must keep 8290's branch_rating and yer_branch beside 8410's er_case.
 it('keeps 8290 D05 / M05 and 8410 D04 in the one installed readiness read',async()=>{
  expect(await issues(),'clean fixture').toEqual([]);
  expect((await read()).checks.D04).toMatchObject({status:'ok',count:0,total:0});
  const branchId=randomUUID();
  await policySet(unitA,'bonusStructure','branch');
  await raw(async tx=>{
   await tx.execute(sql`insert into reward_branch_rating(id,tenant_id,reward_year,code,name,company_id,rating) values(${branchId}::uuid,${b.tenantId}::uuid,${year},'TPG','Fictional Taiping',${b.companyId}::uuid,null)`);
   await tx.execute(sql`insert into reward_yer_branch(tenant_id,employment_id,reward_year,branch_rating_id,segment,source)
    values(${b.tenantId}::uuid,${staff[0].actor.employmentId}::uuid,${year},${branchId}::uuid,'Sales','edited')`);
   await tx.execute(sql`insert into reward_er_case(tenant_id,employment_id,company_id,reward_year,case_ref,recorded_on,source)
    values(${b.tenantId}::uuid,${staff[2].actor.employmentId}::uuid,${companyB}::uuid,${year},'IR-RD-1','2026-11-02','manual'),
     (${b.tenantId}::uuid,${staff[3].actor.employmentId}::uuid,${companyB}::uuid,${year},'IR-RD-2','2026-11-03','manual'),
     (${b.tenantId}::uuid,${staff[3].actor.employmentId}::uuid,${companyB}::uuid,${year-1},'IR-RD-0','2025-11-03','manual')`);
  });
  try{
   // staff[1] has no YER Branch (D05 1); the one YER Branch with people is unrated (M05 1 of 1); two people of 2026 have an
   // active case and the 2025 case is another year (D04 total 2, both recorded before the cycle's 10 December decision date).
   const r=await read();
   expect(await issues()).toEqual([['D05',1],['M05',1]]);
   expect(r.checks.D05).toMatchObject({status:'issue',count:1});
   expect(r.checks.M05).toMatchObject({status:'issue',count:1,total:1});
   expect(r.checks.D04).toMatchObject({status:'ok',count:0,total:2});
   // 6035dd7a (8590): a person with no Data Centre YER Branch takes the live row of their company named by the Branch on
   // their employee record (code, any case); with a Data Centre segment that clears D05, and M05 counts them on that row.
   await raw(async tx=>{await tx.execute(sql`update employment set org_branch=' tpg ' where id=${staff[1].actor.employmentId}::uuid`);
    await tx.execute(sql`insert into reward_yer_branch(tenant_id,employment_id,reward_year,branch_rating_id,segment,source)
     values(${b.tenantId}::uuid,${staff[1].actor.employmentId}::uuid,${year},null,'Non-sales','edited')`);});
   expect(await issues(),'the employee record names the branch').toEqual([['M05',1]]);
   expect((await read()).checks.M05).toMatchObject({count:1,total:1});
   // Without a segment the record's branch alone does not clear D05.
   await raw(tx=>tx.execute(sql`delete from reward_yer_branch where employment_id=${staff[1].actor.employmentId}::uuid`));
   expect(await issues()).toEqual([['D05',1],['M05',1]]);
   await raw(tx=>tx.execute(sql`update employment set org_branch='Kuala Lumpur' where id=${staff[1].actor.employmentId}::uuid`));
   await raw(tx=>tx.execute(sql`update reward_er_case set status='closed',closed_at=now(),closed_reason='Fictional case closed after review' where case_ref='IR-RD-2'`));
   expect((await read()).checks.D04).toMatchObject({total:1});
   // One recorded after the decision date is D04's issue, beside 8290's two.
   await raw(tx=>tx.execute(sql`update reward_er_case set recorded_on='2026-12-20' where case_ref='IR-RD-1'`));
   expect(await issues()).toEqual([['D04',1],['D05',1],['M05',1]]);
   const [area]=await owner.db.execute<{def:string}>(sql`select pg_get_constraintdef(oid) as def from pg_constraint where conname='reward_config_change_area_check'`);
   for(const value of ['salary','bonus','pat','plan','shared','exemption','senior','upload','preparation','access','role_permission','group_role','limit','offcycle','branch_rating','yer_branch','er_case'])
    expect(area.def,value).toContain(`'${value}'::text`);
  }finally{
   await raw(async tx=>{await tx.execute(sql`delete from reward_er_case where tenant_id=${b.tenantId}::uuid`);
    await tx.execute(sql`delete from reward_yer_branch where tenant_id=${b.tenantId}::uuid`);await tx.execute(sql`delete from reward_branch_rating where tenant_id=${b.tenantId}::uuid`);});
   await policySet(unitA,'bonusStructure','standard');
  }
  expect(await issues(),'restored').toEqual([]);
 });
});

describe('343ae9cf sign-off, authority, opening and the release gate',()=>{
 beforeEach(build,180_000);
 it('logs each tick and untick once and shows who signed off',async()=>{
  expect(await signRewardReadinessItem(gr.ctx,{cycleId,code:'C01',signed:true})).toEqual({changed:true});
  expect(await signRewardReadinessItem(gr.ctx,{cycleId,code:'C01',signed:true})).toEqual({changed:false});
  const signed=await read();
  expect(signed.signoffs.C01.byName).toBe('Fictional Group Rewards lead');expect(signed.summary).toMatchObject({signedOff:1,open:33});
  expect(await rewardCycleReadinessCard(gr.ctx)).toEqual({href:'/admin/rewards/cycle-readiness',signedOff:1,total:34,liveIssues:2,open:33}); // D07: not certified (e19d105a); D01: no review checked against Employee Core yet (fc1ce5ce)
  expect(await signRewardReadinessItem(gr.ctx,{cycleId,code:'C01',signed:false})).toEqual({changed:true});
  expect((await read()).signoffs).toEqual({});
  expect((await history()).map(h=>[h.item_code,h.action,h.actor_id])).toEqual([['C01','signed-off',gr.userId],['C01','sign-off-removed',gr.userId]]);
  const rows=await log();
  expect(rows.map(r=>[r.area,r.action,r.actor_id,r.item_id])).toEqual([['preparation','saved',gr.userId,cycleId],['preparation','changed',gr.userId,cycleId]]);
  expect(rows[0].item_label).toBe('Cycle readiness · Fictional 2026 year-end · C01 Confirm the year-end approval route dates');
  expect(rows[0].summary.lines).toEqual([{key:'C01',label:'C01 Confirm the year-end approval route dates',before:'Open',after:'Signed off'}]);
  expect(rows[1].reason).toBe('Cycle readiness: C01 sign-off removed.');
  await expect(signRewardReadinessItem(gr.ctx,{cycleId,code:'Z99',signed:true})).rejects.toBeInstanceOf(RewardReadinessError);
 },60_000);
 it('refuses everyone but the set-up roles, through the service and the database',async()=>{
  // Board 44c00a5d (8070): the whole-group CTRO holds full set-up rights, so Cycle readiness opens for it.
  expect((await rewardCycleReadiness(ctro.ctx,cycleId)).allowed).toBe(true);
  expect(await rewardCycleReadinessCard(ctro.ctx)).not.toBeNull();
  for(const other of [ec,seats.buA]){
   expect(await rewardCycleReadiness(other.ctx,cycleId)).toEqual({allowed:false,value:null});
   expect(await rewardCycleReadinessCard(other.ctx)).toBeNull();
   await expect(signRewardReadinessItem(other.ctx,{cycleId,code:'C01',signed:true})).rejects.toMatchObject({code:'forbidden'});
   await expect(openRewardCycle(other.ctx,{cycleId,reason:'Fictional attempt to open without authority'})).rejects.toMatchObject({code:'forbidden'});
   expect((await withTenant(other.ctx,tx=>tx.execute<{v:unknown}>(sql`select app.reward_cycle_readiness(${cycleId}::uuid,'2026-11-30'::date) as v`)))[0].v).toBeNull();
   await expect(withTenant(other.ctx,tx=>tx.execute(sql`select app.reward_cycle_readiness_sign(${cycleId}::uuid,'C01',true)`))).rejects.toMatchObject({cause:{code:'42501'}});
  }
  // The application role reaches the tables only through the definers, even as Group Rewards.
  await expect(withTenant(gr.ctx,tx=>tx.execute(sql`select * from reward_cycle_readiness_signoff`))).rejects.toMatchObject({cause:{code:'42501'}});
  await expect(withTenant(gr.ctx,tx=>tx.execute(sql`insert into reward_cycle_readiness_history(tenant_id,cycle_id,action,actor_id) values(app.current_tenant_id(),${cycleId}::uuid,'opened',app.current_user_id())`))).rejects.toMatchObject({cause:{code:'42501'}});
  expect(await history()).toEqual([]);expect(await log()).toEqual([]);
 },60_000);
 it('opens the cycle once: a reason while items are open, none when all 34 are signed off',async()=>{
  await signRewardReadinessItem(gr.ctx,{cycleId,code:'C01',signed:true});
  await expect(openRewardCycle(gr.ctx,{cycleId})).rejects.toMatchObject({code:'reason'});
  await expect(openRewardCycle(gr.ctx,{cycleId,reason:'too short'})).rejects.toMatchObject({code:'reason'});
  await expect(withTenant(gr.ctx,tx=>tx.execute(sql`select app.reward_cycle_open(${cycleId}::uuid,ARRAY['C01','C02']::text[],null)`))).rejects.toMatchObject({cause:{code:'23514'}});
  expect(await openRewardCycle(gr.ctx,{cycleId,reason:'Fictional board approved opening before every sign-off'})).toEqual({openItems:33});
  const [cycle]=await owner.db.execute<{opened_at:string|null;opened_by:string;open_reason:string}>(sql`select opened_at,opened_by,open_reason from reward_cycle where id=${cycleId}::uuid`);
  expect(cycle.opened_at).not.toBeNull();expect([cycle.opened_by,cycle.open_reason]).toEqual([gr.userId,'Fictional board approved opening before every sign-off']);
  const opened=await read();expect(opened.cycle.openedByName).toBe('Fictional Group Rewards lead');expect(opened.open).toBe(true);
  await expect(openRewardCycle(gr.ctx,{cycleId,reason:'Fictional second opening attempt'})).rejects.toMatchObject({code:'opened'});
  expect((await history()).filter(h=>h.action==='opened')).toEqual([{item_code:null,action:'opened',actor_id:gr.userId,reason:'Fictional board approved opening before every sign-off',open_items:33}]);
  expect((await log()).filter(r=>r.action==='released').map(r=>[r.area,r.reason])).toEqual([['preparation','Fictional board approved opening before every sign-off']]);
  // A second cycle with every item signed off opens without a reason.
  const [second]=await raw(tx=>tx.insert(schema.rewardCycle).values({tenantId:b.tenantId,name:'Fictional 2027 year-end',year:2027,createdBy:gr.userId}).returning());
  for(const code of REWARD_READINESS_CODES)await signRewardReadinessItem(gr.ctx,{cycleId:second.id,code,signed:true});
  expect(await openRewardCycle(gr.ctx,{cycleId:second.id})).toEqual({openItems:0});
  expect((await owner.db.execute<{open_reason:string|null}>(sql`select open_reason from reward_cycle where id=${second.id}::uuid`))[0].open_reason).toBeNull();
 },120_000);
 it('gates the first-stage release on the open cycle, admitting a cycle with a review already released',async()=>{
  const admitted=async()=>(await withTenant(gr.ctx,tx=>tx.execute<{v:boolean}>(sql`select app.reward_cycle_release_admitted(${unitA}::uuid) as v`)))[0].v;
  expect(await admitted()).toBe(false);
  await raw(tx=>tx.execute(sql`update reward_unit set status='bg' where id=${unitB}::uuid`));expect(await admitted()).toBe(true);
  await raw(tx=>tx.execute(sql`update reward_unit set status='draft' where id=${unitB}::uuid`));expect(await admitted()).toBe(false);
  await stateSet(unitB,governance({preparation:{version:1,state:'released',expectedRelease:'2026-11-02',steps:{}}}));expect(await admitted()).toBe(true);
  expect((await read()).cycle.releasedReview).toBe(true);
  await stateSet(unitB,governance());expect(await admitted()).toBe(false);
  // 7662ab33: a draft review from before checked preparation is not released, so it no longer admits the cycle.
  await raw(tx=>tx.execute(sql`update reward_unit set preparation_required=false where id=${unitB}::uuid`));expect(await admitted()).toBe(false);
  expect((await read()).cycle.releasedReview).toBe(false);
  await raw(tx=>tx.execute(sql`update reward_unit set preparation_required=true where id=${unitB}::uuid`));expect(await admitted()).toBe(false);
  // A deleted review never admits; opening the cycle does.
  await raw(tx=>tx.execute(sql`update reward_unit set status='bg',deleted_at=now(),deleted_by=${gr.ctx.userId!}::uuid where id=${unitB}::uuid`));expect(await admitted()).toBe(false);
  await openRewardCycle(gr.ctx,{cycleId,reason:'Fictional opening for the release gate'});expect(await admitted()).toBe(true);
 },60_000);
});

/* Boards 3d3b46d4 + 7662ab33: Cycle readiness › Companies and Open to Company CEO (migration 8010). */
let payroll:Actor;
/** Everything the nine checks need for unit A: Review Plans choices, a Payroll seat on both reviews, no people on unit A
 *  (so it has no data blocker) and a certification of the current data. Unit B keeps its people. */
async function makeReady(){
 payroll=await actor('Fictional payroll handler');
 await raw(async tx=>{
  for(const companyId of [b.companyId,companyB])await tx.execute(sql`insert into reward_plan_year_company(tenant_id,year,company_id,salary_version_id,bonus_version_id,salary_reviewed,bonus_reviewed)
   values(${b.tenantId}::uuid,${year},${companyId}::uuid,gen_random_uuid(),gen_random_uuid(),true,true)`);
  await tx.insert(schema.rewardMember).values([unitA,unitB].map(unitId=>({tenantId:b.tenantId,unitId,userId:payroll.userId,role:'payroll' as 'bu'})));
  await tx.execute(sql`delete from reward_entry where unit_id=${unitA}::uuid`);
 });
 await certify();
}
const certify=()=>raw(tx=>tx.execute(sql`insert into reward_data_certification(tenant_id,cycle_id,certified_by,certified_by_person_id,data_digest,companies,people)
 values(${b.tenantId}::uuid,${cycleId}::uuid,${gr.userId}::uuid,${gr.personId}::uuid,app.reward_data_digest(${cycleId}::uuid),2,2)`));
const blockersOf=async(unitId:string)=>Number((await raw(tx=>tx.execute<{n:number}>(sql`select count(*)::int as n from app.reward_data_issues(ARRAY[${unitId}::uuid])`)))[0].n);
const companies=async(ctx:SessionContext=gr.ctx)=>{const r=await rewardCycleCompanies(ctx,cycleId);expect(r.allowed).toBe(true);return r.value!;};
/** The checked preparation gate every Company CEO reader uses (app.reward_preparation_released): tracked and released. */
const released=async(unitId:string)=>(await owner.db.execute<{v:boolean}>(sql`select u.preparation_required and coalesce(g.state->'preparation'->>'state'='released',false) as v
 from reward_unit u left join reward_governance g on g.unit_id=u.id where u.id=${unitId}::uuid`))[0].v;
const rowOf=async(unitId:string,ctx?:SessionContext)=>(await companies(ctx)).rows.find(r=>r.unitId===unitId)!;
async function staffActor(name:string,role:'hr_admin'|'employee',companyId:string|null=null){
 const a=await actor(name);
 if(role==='hr_admin')await owner.db.execute(sql`insert into role_assignment(tenant_id,app_user_id,role,company_id) values(${b.tenantId}::uuid,${a.userId}::uuid,'hr_admin',${companyId}::uuid)`);
 const ctx={...a.ctx,roles:[role,'employee'],grants:[{role,companyId},{role:'employee',companyId:null}]} as SessionContext;
 // 6b85f06a (9010): the HR Admin (Rewards) grant the carry-over keeps for a Security Center HR Admin.
 await keepCarriedRewardsAdmin(ctx);
 return{...a,ctx};
}

describe('3d3b46d4 Companies: per-company checks from the one owner',()=>{
 beforeAll(build,180_000);
 it('reads nine checks per company, each failing alone, and the Checklist counts agree',async()=>{
  const raw0=await companies();
  expect(raw0.checklist).toBe(true);expect(raw0.cycle).toEqual({id:cycleId,name:'Fictional 2026 year-end',year,open:false});
  expect(raw0.rows.map(r=>[r.company,r.businessUnitCode,r.businessUnitName,r.planType,r.snapshotDate,r.opened]).sort()).toEqual([
   ['Fictional Second Sdn Bhd','RD-B','Fictional unit B','standard',snapshot,false],[raw0.rows.find(r=>r.unitId===unitA)!.company,'RD-A','Fictional unit A','standard',snapshot,false]].sort());
  // Before Review Plans, a Payroll seat and a certified data check, every company fails those checks.
  for(const row of raw0.rows){expect(row.failing).toEqual(expect.arrayContaining(['salaryStructure','bonusMatrix','approvalRoles','dataCertified']));expect(row.missingRoles).toEqual(['payroll']);}
  await makeReady();
  const blockersB=await blockersOf(unitB);
  expect((await rowOf(unitA)).failing).toEqual([]);
  expect((await rowOf(unitB)).failing).toEqual(blockersB>0?['dataBlockers']:[]);expect((await rowOf(unitB)).dataBlockers).toBe(blockersB);
  const gap=async(check:string,apply:()=>Promise<unknown>,undo:()=>Promise<unknown>,extra?:(row:Awaited<ReturnType<typeof rowOf>>)=>void)=>{
   await apply();const row=await rowOf(unitA);expect(row.failing,check).toEqual([check]);extra?.(row);await undo();expect((await rowOf(unitA)).failing,check+' restored').toEqual([]);};
  await gap('pat',()=>raw(tx=>tx.execute(sql`update reward_pat_version set inputs=inputs-'targetCents' where company_id=${b.companyId}::uuid`)),
   ()=>raw(tx=>tx.execute(sql`update reward_pat_version set inputs=inputs||'{"targetCents":100000000}'::jsonb where company_id=${b.companyId}::uuid`)));
  await gap('salaryStructure',()=>raw(tx=>tx.execute(sql`update reward_plan_year_company set salary_reviewed=false where company_id=${b.companyId}::uuid`)),
   ()=>raw(tx=>tx.execute(sql`update reward_plan_year_company set salary_reviewed=true where company_id=${b.companyId}::uuid`)));
  await gap('bonusMatrix',()=>raw(tx=>tx.execute(sql`update reward_plan_year_company set bonus_version_id=null where company_id=${b.companyId}::uuid`)),
   ()=>raw(tx=>tx.execute(sql`update reward_plan_year_company set bonus_version_id=gen_random_uuid() where company_id=${b.companyId}::uuid`)));
  for(const [check,role] of [['companyCeo','bu'],['buCeo','bg'],['pbp','pbp']] as const)
   await gap(check,()=>raw(tx=>tx.execute(sql`update reward_member set valid_from='2030-01-01' where role=${role} and unit_id=${unitA}::uuid`)),
    ()=>raw(tx=>tx.execute(sql`update reward_member set valid_from='2020-01-01' where role=${role} and unit_id=${unitA}::uuid`)));
  // A Payroll seat that starts only in 2030 is not held today.
  await gap('approvalRoles',()=>raw(tx=>tx.execute(sql`update reward_member set valid_from='2030-01-01' where role='payroll' and unit_id=${unitA}::uuid`)),
   ()=>raw(tx=>tx.execute(sql`update reward_member set valid_from='2020-01-01' where role='payroll' and unit_id=${unitA}::uuid`)),row=>expect(row.missingRoles).toEqual(['payroll']));
  // A whole-group Executive Chairman grant covers every review; without it both miss the role.
  await raw(tx=>tx.execute(sql`update reward_group_role_grant set active=false where role='ec'`));
  for(const unitId of [unitA,unitB]){const row=await rowOf(unitId);expect(row.failing).toContain('approvalRoles');expect(row.missingRoles).toEqual(['ec']);}
  await raw(tx=>tx.execute(sql`update reward_group_role_grant set active=true`));
  await gap('dataCertified',()=>raw(tx=>tx.execute(sql`update reward_data_certification set cleared_at=now(),cleared_reason='refresh' where cycle_id=${cycleId}::uuid`)),certify);
  // The Checklist's B02 and O02 are the counts of companies failing PAT and a named seat (one owner).
  await raw(tx=>tx.execute(sql`update reward_pat_version set inputs=jsonb_set(inputs,'{forecastCents}','null') where company_id=${companyB}::uuid`));
  await raw(tx=>tx.execute(sql`update reward_member set valid_from='2030-01-01' where role='pbp'`));
  const [checklist,rows]=[await read(),(await companies()).rows];
  expect(checklist.checks.B02.count).toBe(rows.filter(r=>r.failing.includes('pat')).length);expect(checklist.checks.B02.count).toBe(1);
  expect(checklist.checks.O02.count).toBe(rows.filter(r=>r.failing.some(c=>c==='companyCeo'||c==='buCeo'||c==='pbp')).length);expect(checklist.checks.O02.count).toBe(2);
 },180_000);
});

describe('3d3b46d4 + 7662ab33 Open to Company CEO',()=>{
 beforeEach(async()=>{await build();await makeReady();},180_000);
 it('opens a Ready company straight away and a failing one only with a reason, recorded and reaching the Company CEO',async()=>{
  // Company B also misses its PAT, so it certainly has a failing check.
  await raw(tx=>tx.execute(sql`update reward_pat_version set inputs=jsonb_set(inputs,'{forecastCents}','null') where company_id=${companyB}::uuid`));
  await expect(openRewardCompanies(gr.ctx,{cycleId,unitIds:[unitA]})).rejects.toMatchObject({code:'cycleClosed'});
  await openRewardCycle(gr.ctx,{cycleId,reason:'Fictional opening of the cycle for the Companies tab'});
  expect((await companies()).cycle.open).toBe(true);
  const first=await openRewardCompanies(gr.ctx,{cycleId,unitIds:[unitA,unitB]});
  expect(first.opened).toBe(1);
  expect(Object.fromEntries(first.outcomes.map(o=>[o.unitId,o.outcome]))).toEqual({[unitA]:'opened',[unitB]:'reason-required'});
  expect(first.outcomes.find(o=>o.unitId===unitB)!.failing).toContain('pat');
  expect([await released(unitA),await released(unitB)]).toEqual([true,false]);
  const a=await rowOf(unitA);expect([a.opened,a.openedByName,a.openReason,a.canOpen]).toEqual([true,'Fictional Group Rewards lead',null,false]);expect(a.openedAt).not.toBeNull();
  await expect(openRewardCompanies(gr.ctx,{cycleId,unitIds:[unitB],reason:'too short'})).rejects.toMatchObject({code:'reason'});
  const second=await openRewardCompanies(gr.ctx,{cycleId,unitIds:[unitA,unitB],reason:'Fictional PAT follows; the board agreed to open now'});
  expect(Object.fromEntries(second.outcomes.map(o=>[o.unitId,o.outcome]))).toEqual({[unitA]:'already-open',[unitB]:'opened'});
  const bRow=await rowOf(unitB);expect([bRow.opened,bRow.openReason]).toEqual([true,'Fictional PAT follows; the board agreed to open now']);
  const openings=await owner.db.execute<{unit_id:string;opened_by:string;reason:string|null;failing:string[]}>(sql`select unit_id::text,opened_by::text,reason,failing from reward_company_opening where tenant_id=${b.tenantId}::uuid order by opened_at,id`);
  expect(openings.map(o=>[o.unit_id,o.opened_by,o.reason])).toEqual([[unitA,gr.userId,null],[unitB,gr.userId,'Fictional PAT follows; the board agreed to open now']]);
  expect(openings[0].failing).toEqual([]);expect(openings[1].failing).toContain('pat');
  const activity=(await log()).filter(r=>r.item_label.startsWith('Open to Company CEO'));
  expect(activity.map(r=>[r.area,r.action,r.actor_id,r.item_id,r.reason])).toEqual([
   ['preparation','released',gr.userId,cycleId,'Opened to the Company CEO with every readiness check passing.'],
   ['preparation','released',gr.userId,cycleId,'Fictional PAT follows; the board agreed to open now']]);
  expect(activity[1].summary.lines.map(l=>[l.key,l.after])).toEqual([[unitB,'Opened to Company CEO']]);
  expect(activity[1].summary.lines[0].before).toMatch(/^Not ready: .*PAT/);
  const events=await owner.db.execute<{aggregate_id:string}>(sql`select aggregate_id::text from domain_event where tenant_id=${b.tenantId}::uuid and event_type='reward-unit.preparation-released' order by sequence`);
  expect(events.map(e=>e.aggregate_id)).toEqual([unitA,unitB]);
 },120_000);
 it('lets Group Rewards, CTRO and HR Admin open what they configure, and no one else',async()=>{
  await openRewardCycle(gr.ctx,{cycleId,reason:'Fictional opening of the cycle for the Companies tab'});
  const hrA=await staffActor('Fictional HR Admin of company A','hr_admin',b.companyId);
  const hrAll=await staffActor('Fictional HR Admin of the group','hr_admin');
  // A Company CEO and a PBP are neither on the Companies tab nor able to open.
  for(const other of [seats.buA,seats.pbpA]){
   expect(await rewardCycleCompanies(other.ctx,cycleId)).toEqual({allowed:false,checklist:false,value:null});
   await expect(openRewardCompanies(other.ctx,{cycleId,unitIds:[unitA]})).rejects.toMatchObject({code:'forbidden'});
  }
  // A company HR Admin sees and opens only their company, and the whole request is refused for another.
  const scoped=await companies(hrA.ctx);expect(scoped.checklist).toBe(false);expect(scoped.rows.map(r=>r.unitId)).toEqual([unitA]);
  await expect(openRewardCompanies(hrA.ctx,{cycleId,unitIds:[unitA,unitB]})).rejects.toMatchObject({code:'forbidden'});
  await expect(openRewardCompanies(hrA.ctx,{cycleId,unitIds:[randomUUID()]})).rejects.toMatchObject({code:'forbidden'});
  expect((await openRewardCompanies(hrA.ctx,{cycleId,unitIds:[unitA]})).opened).toBe(1);
  expect((await rowOf(unitA)).openedByName).toBe('Fictional HR Admin of company A');
  expect((await companies(hrAll.ctx)).rows.map(r=>r.unitId).sort()).toEqual([unitA,unitB].sort());
  expect((await openRewardCompanies(ctro.ctx,{cycleId,unitIds:[unitB],reason:'Fictional CTRO opening with known gaps'})).opened).toBe(1);
  expect((await rowOf(unitB)).openedByName).toBe('Fictional CTRO');
  // The application role reaches the opening record only through the definers.
  await expect(withTenant(gr.ctx,tx=>tx.execute(sql`select * from reward_company_opening`))).rejects.toMatchObject({cause:{code:'42501'}});
 },120_000);
 it('shows a draft review from before tracking from its checks and one past draft as Opened, Not recorded (7662ab33)',async()=>{
  await raw(tx=>tx.execute(sql`update reward_unit set preparation_required=false where id=${unitA}::uuid`));
  const draft=await rowOf(unitA);expect([draft.opened,draft.failing,draft.openedAt]).toEqual([false,[],null]);
  await raw(tx=>tx.execute(sql`update reward_unit set status='bg' where id=${unitA}::uuid`));
  const routed=await rowOf(unitA);expect([routed.opened,routed.openedAt,routed.openedByName,routed.canOpen]).toEqual([true,null,null,false]);
  // A legacy draft opened from Companies becomes a tracked review.
  await raw(tx=>tx.execute(sql`update reward_unit set status='draft' where id=${unitA}::uuid`));
  await openRewardCycle(gr.ctx,{cycleId,reason:'Fictional opening of the cycle for the Companies tab'});
  expect((await openRewardCompanies(gr.ctx,{cycleId,unitIds:[unitA]})).opened).toBe(1);
  expect((await owner.db.execute<{p:boolean}>(sql`select preparation_required as p from reward_unit where id=${unitA}::uuid`))[0].p).toBe(true);
  expect(await released(unitA)).toBe(true);
 },120_000);
});
