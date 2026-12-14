/** Board c0d8f827 — Cycle readiness reads the whole reward year (migration 8190, packs/rewards/readiness.ts). Fictional
 * tenant data only.
 *
 * The fixture is a published Group structure of 72 companies, each in its own business unit, so all 72 are Review Plans
 * members for 2026. Half of them (36) have a 2026 annual review, split over two 2026 cycles (the way each Review Plans
 * run used to make its own cycle, before board 3ce28eef's one cycle per year and its merge); the other 36 have none. The
 * second 2026 run is recorded as the year's cycle (reward_year_cycle, 8170). A 2025 cycle holds one review and has no
 * recorded row. Independently of the code, the
 * fixture chooses which companies have confirmed PAT, which reviews have their three named people seated, which companies
 * without a review have them on Organisation & route, and which reviewed people lack a talent rating. It proves:
 *  - one entry per reward year, the year's cycle as 8170 owns it (app.reward_year_cycle_of: the recorded row, else the
 *    earliest cycle of the year with a review), whichever 2026 cycle is asked for;
 *  - every count is over the 72 companies (or the 36 reviews or their 36 people) and equals the sum over the Companies
 *    tab rows; companies without a review are listed as "Review not created", never openable here; reviews held in the
 *    other 2026 cycle are listed but opened from their own cycle;
 *  - the staff checks say they covered 36 of 72 companies; with no PPCH company D05 and M05 are Not applicable;
 *  - D03 names the performance year saved in Eligibility & dates; route dates come from the cycle settings for a company
 *    without its own calendar; a Company CEO due date on or before the window opening date is counted;
 *  - the window opening date stays optional and before the Company CEO due date in the database and the service;
 *  - another tenant's cycles and companies never appear, and the picker helper and 8170's year list are closed to the
 *    application role;
 *  - the Checklist and the Companies tab cost the same statements for 72 companies as for one review. */
import {randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {hireEmployee} from '../core/org';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {defaultPolicy,emptyFacts,emptyRecommendation} from '../packs/rewards/model';
import {rewardCycleCompanies,rewardCycleReadiness} from '../packs/rewards/readiness';
import {RewardOrgError,saveRewardCycleSettings} from '../packs/rewards/organisation';
import {rewardCycleSettingsDefaults} from '../packs/rewards/organisation-model';
import {setupCompanyStructureFixture} from './rewards-setup-fixture';
import {observeStatements} from './helpers/statement-observer';

type Actor={userId:string;personId:string;employmentId:string;ctx:SessionContext};
type Company={companyId:string;businessUnitId:string;review:'old'|'new'|null;unitId:string|null;pat:boolean;seated:boolean;missingTalent:boolean};
const year=2026,COMPANIES=72;
let b:Base,gr:Actor,cycleOld:string,cycleNew:string,cycle2025:string;
const companies:Company[]=[];

const raw=<T,>(fn:(tx:Parameters<Parameters<typeof owner.db.transaction>[0]>[0])=>Promise<T>)=>owner.db.transaction(async tx=>{
 await tx.execute(sql`set local session_replication_role=replica`);await tx.execute(sql`select set_config('app.tenant_id',${b.tenantId},true)`);return fn(tx);});
async function hire(name:string){
 const h=await hireEmployee(adminCtx(b),{person:{fullName:name,primaryEmail:randomUUID()+'@readiness-year.test'},companyId:b.companyId,departmentId:b.deptA,costCenterId:b.costCenterId,
  employmentType:'full_time',employeeCode:'RY-'+randomUUID().slice(0,8),hiredOn:'2024-01-01'});
 await owner.db.execute(sql`update employment set org_branch='Fictional Kuala Lumpur',confirmation_date='2024-04-01' where id=${h.employmentId}::uuid`);
 return h;
}
const source=(employmentId:string,personId:string)=>({employmentId,personId,compensationId:randomUUID(),employeeCode:'RY',name:'Fictional reviewee',grade:'12',gradeId:null,
 basicCents:450000,currency:'MYR',payMode:'monthly',hiredOn:'2024-01-01',confirmedOn:'2024-04-01',notice:false,lastPayChange:null,confirmationPayChange:false,performanceReviewId:null,performanceRating:null});
const read=async(cycleId:string|null=cycleNew)=>{const r=await rewardCycleReadiness(gr.ctx,cycleId);expect(r.allowed).toBe(true);return r.value!;};
const tab=async(cycleId:string|null=cycleNew)=>{const r=await rewardCycleCompanies(gr.ctx,cycleId);expect(r.allowed).toBe(true);return r.value!;};
const settingsRow=(settings:unknown)=>raw(tx=>tx.execute(sql`insert into reward_cycle_setting(tenant_id,cycle_id,settings,updated_by) values(${b.tenantId}::uuid,${cycleNew}::uuid,${JSON.stringify(settings)}::jsonb,${gr.userId}::uuid)
 on conflict(tenant_id,cycle_id) do update set settings=excluded.settings,revision=reward_cycle_setting.revision+1`));
const errorCode=(e:unknown)=>String((e as {cause?:{code?:string}})?.cause?.code??(e as {code?:string})?.code);

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();await setModule(b.tenantId,'rewards','active');
 const lead=await hire('Fictional Group Rewards lead'),userId=await createAppUser(b.tenantId,lead.personId,'employee');
 gr={userId,personId:lead.personId,employmentId:lead.employmentId,ctx:{...adminCtx(b),userId,personId:lead.personId,roles:['employee'],grants:[{role:'employee',companyId:null}]}};
 await owner.db.execute(sql`insert into reward_setup_grant(tenant_id,user_id,role,valid_from,created_by,reason) values(${b.tenantId}::uuid,${userId}::uuid,'gr','2000-01-01',${b.adminUserId}::uuid,'Fictional whole-group Group Rewards editor')`);
 await owner.db.execute(sql`insert into reward_group_role_grant(tenant_id,user_id,role,active,revision) values(${b.tenantId}::uuid,${userId}::uuid,'gr',true,1)`);
 // 72 companies: the seed company and 71 more, each in its own business unit, published as the Group structure.
 const ids=[b.companyId];
 const made=await owner.db.insert(schema.company).values(Array.from({length:COMPANIES-1},(_,i)=>({tenantId:b.tenantId,legalName:`Fictional Year Company ${String(i+2).padStart(2,'0')}`}))).returning({id:schema.company.id});
 ids.push(...made.map(c=>c.id));
 const units=await owner.db.insert(schema.businessUnit).values(ids.map((companyId,i)=>({tenantId:b.tenantId,companyId,code:`RY-${i}`,name:`Fictional year unit ${i}`}))).returning({id:schema.businessUnit.id,companyId:schema.businessUnit.companyId});
 const unitOf=new Map(units.map(u=>[u.companyId,u.id]));
 await setupCompanyStructureFixture(adminCtx(b),ids.map(companyId=>({companyId,businessUnitId:unitOf.get(companyId)!})),'2026-01-01');
 ids.forEach((companyId,i)=>companies.push({companyId,businessUnitId:unitOf.get(companyId)!,review:i<18?'old':i<36?'new':null,unitId:null,
  pat:i%3===0,seated:i<36?i%2===0:i%4===0,missingTalent:i<36&&i%4===1}));
 const people:Awaited<ReturnType<typeof hire>>[]=[];for(let i=0;i<36;i++)people.push(await hire(`Fictional year reviewee ${i}`));
 await raw(async tx=>{
  const [old]=await tx.insert(schema.rewardCycle).values({tenantId:b.tenantId,name:'Fictional 2026 first run',year,createdBy:userId,createdAt:new Date('2026-09-01T00:00:00Z')}).returning();cycleOld=old.id;
  const [fresh]=await tx.insert(schema.rewardCycle).values({tenantId:b.tenantId,name:'Fictional 2026 second run',year,createdBy:userId,createdAt:new Date('2026-10-01T00:00:00Z')}).returning();cycleNew=fresh.id;
  const [prior]=await tx.insert(schema.rewardCycle).values({tenantId:b.tenantId,name:'Fictional 2025 year-end',year:2025,createdBy:userId,createdAt:new Date('2025-09-01T00:00:00Z')}).returning();cycle2025=prior.id;
  const policy={...defaultPolicy(year),ranges:{'12':[300000,400000,500000] as [number,number,number]}};
  const reviewed=companies.filter(c=>c.review);
  const rows=await tx.insert(schema.rewardUnit).values([...reviewed.map(c=>({tenantId:b.tenantId,cycleId:c.review==='old'?cycleOld:cycleNew,companyId:c.companyId,businessUnitId:c.businessUnitId,
   policy,snapshotDate:'2026-10-31',createdBy:userId})),
   {tenantId:b.tenantId,cycleId:cycle2025,companyId:companies[0].companyId,businessUnitId:companies[0].businessUnitId,policy:defaultPolicy(2025),snapshotDate:'2025-10-31',createdBy:userId}])
   .returning({id:schema.rewardUnit.id,companyId:schema.rewardUnit.companyId,cycleId:schema.rewardUnit.cycleId});
  for(const r of rows)if(r.cycleId!==cycle2025)companies.find(c=>c.companyId===r.companyId)!.unitId=r.id;
  // 8170: the second 2026 run is the year's recorded cycle (its earlier run waits for the merge).
  await tx.execute(sql`insert into reward_year_cycle(tenant_id,year,cycle_id) values(${b.tenantId}::uuid,${year},${cycleNew}::uuid)`);
  const unit2025=rows.find(r=>r.cycleId===cycle2025)!.id;
  await tx.insert(schema.rewardMember).values(reviewed.filter(c=>c.seated).flatMap(c=>(['bu','bg','pbp'] as const).map(role=>({tenantId:b.tenantId,unitId:c.unitId!,userId,role}))));
  await tx.execute(sql`insert into reward_org_seat(tenant_id,cycle_id,seat,scope_id,employment_id,updated_by)
   select ${b.tenantId}::uuid,${cycleNew}::uuid,s.seat,s.scope_id,${gr.employmentId}::uuid,${userId}::uuid from jsonb_to_recordset(${JSON.stringify(companies.filter(c=>!c.review&&c.seated)
    .flatMap(c=>[{seat:'bu',scope_id:c.companyId},{seat:'bg',scope_id:c.businessUnitId}]))}::jsonb) s(seat text,scope_id uuid)`);
  // 27025296: a company without a review gets its PBP in Access › Users (an active PBP scope grant of the cycle).
  await tx.execute(sql`insert into reward_scope_grant(tenant_id,cycle_id,user_id,role,company_ids,valid_from,reason,updated_by)
   values(${b.tenantId}::uuid,${cycleNew}::uuid,${userId}::uuid,'pbp',${`{${companies.filter(c=>!c.review&&c.seated).map(c=>c.companyId).join(',')}}`}::uuid[],'2000-01-01',
    'Fictional PBP for the companies without a review',${userId}::uuid)`);
  await tx.insert(schema.rewardEntry).values([...reviewed.map((c,i)=>({tenantId:b.tenantId,unitId:c.unitId!,employmentId:people[i].employmentId,source:source(people[i].employmentId,people[i].personId) as never,
   facts:{...emptyFacts(),talent:c.missingTalent?null:'STAR' as const,performance:'ME' as const,reviewed:true},recommendation:emptyRecommendation()})),
   {tenantId:b.tenantId,unitId:unit2025,employmentId:people[0].employmentId,source:source(people[0].employmentId,people[0].personId) as never,
    facts:{...emptyFacts(),talent:'STAR' as const,performance:'ME' as const,reviewed:true},recommendation:emptyRecommendation()}]);
  for(const c of companies.filter(c=>c.pat))await tx.execute(sql`insert into reward_pat_version(tenant_id,company_id,year,revision,inputs,state,created_by,created_by_person_id,confirmed_by,confirmed_by_person_id,confirmed_at,reason)
   values(${b.tenantId}::uuid,${c.companyId}::uuid,${year},1,${JSON.stringify({targetCents:100000000,forecastCents:90000000,actualCents:null,targetMonthsBp:20000})}::jsonb,'confirmed',
   ${userId}::uuid,${gr.personId}::uuid,${userId}::uuid,${gr.personId}::uuid,now(),'Fictional confirmed PAT for the reward year')`);
 });
 expect(companies.filter(c=>c.review)).toHaveLength(36);expect(companies.filter(c=>c.unitId)).toHaveLength(36);
},600_000);
afterAll(closeAll);

describe('c0d8f827 the whole reward year',()=>{
 it('opens one entry per reward year on the year\'s cycle (app.reward_year_cycle_of), whichever 2026 cycle is asked for',async()=>{
  const fromOld=await read(cycleOld),fromNew=await read(cycleNew),latest=await read(null);
  expect([fromOld.cycle.id,fromNew.cycle.id,latest.cycle.id]).toEqual([cycleNew,cycleNew,cycleNew]);
  expect(fromNew.cycles.map(c=>[c.id,c.year])).toEqual([[cycleNew,2026],[cycle2025,2025]]);
  expect((await read(cycle2025)).cycle.id).toBe(cycle2025);
  expect((await tab(cycleOld)).cycle.id).toBe(cycleNew);
  // The same cycle Organisation & route and Eligibility & dates open (the one owner, 8170).
  const owned=async()=>(await raw(tx=>tx.execute<{c:string}>(sql`select app.reward_year_cycle_of(${year}) as c`)))[0].c;
  expect(await owned()).toBe(cycleNew);
  // Without the recorded row the owner falls back to the year's earliest cycle with a review, and so does the page.
  await raw(tx=>tx.execute(sql`delete from reward_year_cycle where tenant_id=${b.tenantId}::uuid and year=${year}`));
  try{
   expect(await owned()).toBe(cycleOld);
   expect([(await read(cycleNew)).cycle.id,(await tab(null)).cycle.id]).toEqual([cycleOld,cycleOld]);
  }finally{
   await raw(tx=>tx.execute(sql`insert into reward_year_cycle(tenant_id,year,cycle_id) values(${b.tenantId}::uuid,${year},${cycleNew}::uuid)`));
  }
  expect((await read(null)).cycle.id).toBe(cycleNew);
 },120_000);

 it('counts over every company of the year, and every count equals the Companies tab rows',async()=>{
  const page=await read(),rows=(await tab()).rows;
  const reviewed=companies.filter(c=>c.review),noReview=companies.filter(c=>!c.review);
  expect([page.companies,page.reviews,page.reviewedCompanies]).toEqual([COMPANIES,36,36]);
  // Companies tab: all 72, the 36 without a review as rows with no review, never openable here.
  expect(rows).toHaveLength(COMPANIES);
  expect(rows.filter(r=>r.unitId===null).map(r=>r.companyId).sort()).toEqual(noReview.map(c=>c.companyId).sort());
  expect(rows.filter(r=>r.unitId!==null).map(r=>r.unitId).sort()).toEqual(reviewed.map(c=>c.unitId).sort());
  expect(rows.filter(r=>r.unitId===null).every(r=>!r.canOpen&&!r.opened&&r.snapshotDate===null)).toBe(true);
  // A review held in the first 2026 run is listed but opened from its own cycle.
  const canOpen=new Map(rows.filter(r=>r.unitId).map(r=>[r.unitId,r.canOpen]));
  expect(reviewed.filter(c=>c.review==='old').every(c=>canOpen.get(c.unitId)===false)).toBe(true);
  expect(reviewed.filter(c=>c.review==='new').every(c=>canOpen.get(c.unitId)===true)).toBe(true);
  // PAT: independently known, and the same as the rows.
  const noPat=companies.filter(c=>!c.pat).length;
  expect(noPat).toBeGreaterThan(0);
  expect(page.checks.B02).toMatchObject({status:'issue',count:noPat,total:COMPANIES});
  expect(rows.filter(r=>r.failing.includes('pat')).length).toBe(noPat);
  // Named people: a review's seats, or Organisation & route's for a company without one.
  const unseated=companies.filter(c=>!c.seated).length;
  expect(page.checks.O02).toMatchObject({status:'issue',count:unseated,total:COMPANIES});
  expect(rows.filter(r=>r.failing.some(f=>f==='companyCeo'||f==='buCeo'||f==='pbp')).length).toBe(unseated);
  const seatedWithout=noReview.find(c=>c.seated)!,row=rows.find(r=>r.companyId===seatedWithout.companyId)!;
  expect(row.failing.filter(f=>['companyCeo','buCeo','pbp'].includes(f))).toEqual([]);
  // A company without a review lists only the checks that need no review.
  expect(rows.filter(r=>r.unitId===null).every(r=>r.failing.every(f=>['pat','salaryStructure','bonusMatrix','companyCeo','buCeo','pbp'].includes(f)))).toBe(true);
  // C04 counts reviews (beside the whole-group roles nobody holds); E01 and E02 count reviews.
  expect(page.checks.C04.total).toBe(36);
  expect(page.checks.C04.messages[0]).toEqual({key:'C04.issueOf',values:{count:reviewed.filter(c=>!c.seated).length,total:36}});
  expect(page.checks.E01).toMatchObject({status:'ok',total:36});
 },120_000);

 it('says how many companies the staff checks covered, and is Not applicable with no PPCH company',async()=>{
  const page=await read();
  const missing=companies.filter(c=>c.missingTalent).length;
  expect(missing).toBeGreaterThan(0);
  const coverage={key:'coverage',values:{reviewed:36,companies:COMPANIES}};
  expect(page.checks.D03).toEqual({status:'issue',count:missing,total:36,messages:[{key:'D03.issueOf',values:{count:missing,total:36,year:2026}},coverage]});
  expect(page.checks.D02.total).toBe(36);expect(page.checks.D02.messages.at(-1)).toEqual(coverage);
  expect(page.checks.D05).toEqual({status:'na',count:0,total:0,messages:[{key:'D05.na'},coverage]});
  expect(page.checks.M05).toEqual({status:'na',count:0,total:0,messages:[{key:'M05.na'}]});
  expect(page.summary.liveIssues).toBe(Object.values(page.checks).filter(c=>c.status==='issue').length);
 },120_000);

 it('reads the performance year, the route dates and the window opening date from Eligibility & dates',async()=>{
  // Nothing saved: no route dates for companies without their own calendar, so C01 counts all 72; the ratings year is the reward year.
  const before=await read();
  expect(before.checks.C01).toMatchObject({status:'issue',count:COMPANIES,total:COMPANIES});
  expect([before.windowOpens,before.ratingsYear]).toEqual([null,2026]);
  const d=rewardCycleSettingsDefaults(year);
  await settingsRow({...d,performanceYearFrom:'2025-01-01',performanceYearTo:'2025-12-31',windowOpens:'2026-11-02'});
  const saved=await read();
  expect([saved.windowOpens,saved.ratingsYear,saved.companyCeoDue]).toEqual(['2026-11-02',2025,d.due.bu]);
  expect(saved.checks.D03.messages[0].values?.year).toBe(2025);
  expect(saved.checks.C01).toEqual({status:'ok',count:0,total:COMPANIES,messages:[{key:'C01.okOf',values:{total:COMPANIES,date:d.due.payroll}}]});
  expect(saved.checks.C02).toMatchObject({status:'ok',total:COMPANIES});
  // One company's own calendar (in the first 2026 run, where its review is) has its Company CEO date before the window.
  await raw(tx=>tx.insert(schema.rewardCalendar).values({tenantId:b.tenantId,cycleId:cycleOld,companyId:companies[0].companyId,buDue:'2026-11-01',bgDue:'2026-12-18',grDue:'2027-01-05',
   ctroDue:'2027-01-12',ecDue:'2027-01-19',payrollDue:'2027-01-25',caseDue:'2026-10-30',updatedBy:gr.userId}));
  const early=await read();
  expect(early.checks.C01).toEqual({status:'issue',count:1,total:COMPANIES,messages:[{key:'C01.early',values:{count:1,date:'2026-11-02'}}]});
  expect(early.companyCeoDue).toBe('2026-11-01');expect(early.checks.C02.status).toBe('ok');
  await raw(tx=>tx.execute(sql`delete from reward_calendar where cycle_id=${cycleOld}::uuid and company_id=${companies[0].companyId}::uuid`));
 },120_000);

 it('keeps the window opening date optional and before the Company CEO due date',async()=>{
  const d=rewardCycleSettingsDefaults(year);
  const valid=async(s:unknown)=>(await owner.db.execute<{v:boolean}>(sql`select app.reward_cycle_setting_valid(${JSON.stringify(s)}::jsonb) as v`))[0].v;
  expect(await valid(d)).toBe(true);expect(await valid({...d,windowOpens:null})).toBe(true);expect(await valid({...d,windowOpens:'2026-11-02'})).toBe(true);
  expect(await valid({...d,windowOpens:d.due.bu})).toBe(false);expect(await valid({...d,windowOpens:'2027-01-01'})).toBe(false);expect(await valid({...d,windowOpens:'2 Nov'})).toBe(false);
  // The table refuses a stored window on or after the Company CEO date.
  expect(errorCode(await settingsRow({...d,windowOpens:d.due.bu}).then(()=>null,(e:unknown)=>e))).toBe('23514');
  // The service refuses it before saving, names the field, and saves a valid one.
  const [row]=await owner.db.execute<{revision:number}>(sql`select revision from reward_cycle_setting where cycle_id=${cycleNew}::uuid`);
  const refused=await saveRewardCycleSettings(gr.ctx,{cycleId:cycleNew,expectedRevision:row.revision,settings:{...d,windowOpens:'2026-12-20'},source:'route'}).then(()=>null,(e:unknown)=>e);
  expect(refused).toBeInstanceOf(RewardOrgError);expect((refused as RewardOrgError).issues).toEqual([{field:'windowOpens',key:'windowAfterBu',values:{date:d.due.bu}}]);
  const ok=await saveRewardCycleSettings(gr.ctx,{cycleId:cycleNew,expectedRevision:row.revision,settings:{...d,windowOpens:'2026-11-16'},source:'route'});
  expect(ok.revision).toBe(row.revision+1);
  expect((await read()).windowOpens).toBe('2026-11-16');
 },120_000);

 it('never shows another tenant\'s cycles or companies, and keeps the helpers internal',async()=>{
  const other=await seedBase();await setModule(other.tenantId,'rewards','active');
  const [foreign]=await owner.db.transaction(async tx=>{
   await tx.execute(sql`set local session_replication_role=replica`);
   const [c]=await tx.insert(schema.rewardCycle).values({tenantId:other.tenantId,name:'Fictional other tenant 2027',year:2027,createdBy:other.adminUserId}).returning();
   const [bu]=await tx.insert(schema.businessUnit).values({tenantId:other.tenantId,companyId:other.companyId,code:'OT-1',name:'Fictional other unit'}).returning();
   await tx.insert(schema.rewardUnit).values({tenantId:other.tenantId,cycleId:c.id,companyId:other.companyId,businessUnitId:bu.id,policy:defaultPolicy(2027),snapshotDate:'2027-10-31',createdBy:other.adminUserId});
   return [c];
  });
  const page=await read(foreign.id);
  expect(page.cycle.id).toBe(cycleNew);expect(page.cycles.map(c=>c.id)).not.toContain(foreign.id);expect(page.companies).toBe(COMPANIES);
  expect((await tab(foreign.id)).rows.map(r=>r.companyId)).not.toContain(other.companyId);
  for(const call of [sql`select app.reward_readiness_cycles(${cycleNew}::uuid)`,sql`select * from app.reward_year_companies(2026,'2026-12-01'::date)`]){
   const e=await withTenant(gr.ctx,tx=>tx.execute(call)).then(()=>null,(err:unknown)=>err);
   expect(errorCode(e)).toBe('42501');
  }
 },180_000);

 it('costs the same statements for 72 companies as for one review',async()=>{
  const wide=await observeStatements(()=>read(cycleNew)),narrow=await observeStatements(()=>read(cycle2025));
  expect(wide.statements.length).toBeGreaterThan(0);
  expect(wide.statements.length).toBe(narrow.statements.length);expect(wide.transactions).toBe(narrow.transactions);
  const wideTab=await observeStatements(()=>tab(cycleNew)),narrowTab=await observeStatements(()=>tab(cycle2025));
  expect(wideTab.statements.length).toBe(narrowTab.statements.length);expect(wideTab.transactions).toBe(narrowTab.transactions);
  expect(wideTab.result.rows).toHaveLength(COMPANIES);
 },120_000);
});
