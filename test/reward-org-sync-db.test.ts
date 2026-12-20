/** Board 3ce28eef — Organisation & route keeps companies and Business Units in sync with the organisation structure
 * (migration 8170, packs/rewards/organisation.ts), on the v42 fixture (test/helpers/reward-desk-v42-fixture.ts: four
 * companies, each in its own Business Unit, all four reviews in one cycle: A Draft (returned), B with the BU CEO, C
 * approved, D with Group Rewards). The changes run through the real kernel path: an organisation event enqueues the
 * Review Plans company outbox and app.reward_review_plan_company_tick runs the sync. Fictional data only. It proves:
 *  - one cycle per reward year, recorded when the year starts, with a silent baseline (no change rows);
 *  - one change row and one batch notice per change: a new company under a new Business Unit (listed with no review,
 *    flagged New), a rename, a move, an archived company (dropped from the list; 27025296 no longer shows it under Not listed);
 *  - a Draft review follows a move at once (new Business Unit, BU CEO access re-projected); a review past Draft keeps
 *    its Business Unit until Group Rewards applies or keeps the move with a reason; a decided change cannot be decided
 *    again; only Group Rewards decides or marks reviewed;
 *  - a move dated next month waits (the outbox item is not due) and shows as "Moves to … on …";
 *  - a named person who left or changed position is flagged;
 *  - the tables and the owner functions are closed to the application role; another tenant is never touched;
 *  - the year-cycle merge: dry run lists, a sign-off refuses, apply moves the review and the re-check finds nothing. */
import {randomUUID} from 'node:crypto';
import {eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {RewardOrgError,decideRewardOrgChange,markRewardOrgChangesReviewed,rewardOrganisation,searchRewardOrgEmployees,setRewardOrgSeat} from '../packs/rewards/organisation';
import {companyOrganisationRunReport,decideCompanyOrganisationRun,prepareCompanyOrganisationRun,processCompanyOrganisationRun} from '../core/company-organisation';
import {approvedRewardFixtures} from '../scripts/fixtures/reward-approved';
import {todayInKualaLumpur} from '../lib/hr-date';
import {closeAll,migrateTestDb,owner} from './harness';
import {buildRewardDeskV42Fixture,type RewardDeskFixture} from './helpers/reward-desk-v42-fixture';

let f:RewardDeskFixture,gr:SessionContext,checker:SessionContext,cycleId:string,year:number,tenant:string;
const today=todayInKualaLumpur();
const addDays=(iso:string,n:number)=>new Date(Date.parse(`${iso}T00:00:00Z`)+n*86_400_000).toISOString().slice(0,10);
const company={E:'',X:'',buE:''};
const asTenant=<T,>(work:(tx:Parameters<Parameters<typeof owner.db.transaction>[0]>[0])=>Promise<T>)=>owner.db.transaction(async tx=>{
 await tx.execute(sql`select set_config('app.tenant_id',${tenant},true)`);return work(tx);});
const event=(type:string,aggregate:string)=>asTenant(tx=>tx.execute(sql`insert into domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,payload)
 values(${tenant}::uuid,'company',${aggregate}::uuid,${type},'system','{}'::jsonb)`));
async function drain(){
 for(let i=0;i<400;i++){const [row]=await owner.db.execute<{n:number}>(sql`select app.reward_review_plan_company_tick() as n`);if(!Number(row.n)){
  const [left]=await owner.db.execute<{n:number}>(sql`select count(*)::int as n from app.reward_review_plan_company_outbox where tenant_id=${tenant}::uuid and not_before<=now()`);
  if(!Number(left.n))return;}}
 throw new Error('The company outbox did not drain');
}
async function publish(changes:{companyId:string;businessUnitId:string}[],effectiveOn:string){
 // Every fixture company is a top-level legal entity (no parent company).
 const id=await prepareCompanyOrganisationRun(gr,{kind:'mapping',companyIds:changes.map(c=>c.companyId),effectiveOn,changes:changes.map(c=>({...c,parentCompanyId:null}))});
 const {run}=await companyOrganisationRunReport(checker,id);
 await decideCompanyOrganisationRun(checker,{id,digest:run.digest,approve:true,reason:'Independent review of fictional company structure'});
 let result=await processCompanyOrganisationRun(gr,id);
 for(let step=0;result.state==='staging'&&step<100;step++)result=await processCompanyOrganisationRun(gr,id);
 expect(result.state).toBe('published');
}
const changesOf=async(companyId:string)=>owner.db.execute<{id:string;kind:string;unit_follow:string|null;decision:string|null;reviewed_at:string|null;before:Record<string,string>|null;after:Record<string,string>;source:string}>(
 sql`select id,kind,unit_follow,decision,reviewed_at,before,after,source from reward_org_change where tenant_id=${tenant}::uuid and company_id=${companyId}::uuid order by detected_at,id`);
const unitBu=async(unitId:string)=>(await owner.db.select({bu:schema.rewardUnit.businessUnitId}).from(schema.rewardUnit).where(eq(schema.rewardUnit.id,unitId)))[0].bu;
const value=async(ctx:SessionContext=gr)=>(await rewardOrganisation(ctx,cycleId)).value!;
const notices=async()=>Number((await asTenant(tx=>tx.execute<{n:number}>(sql`select count(*)::int as n from domain_event where tenant_id=${tenant}::uuid and event_type='rewards-config.changed' and payload->>'action'='org-changes'`)))[0].n);
async function refused(work:Promise<unknown>,code:RewardOrgError['code']){
 const error=await work.then(()=>null,(e:unknown)=>e);
 expect(error,`expected ${code}`).toBeInstanceOf(RewardOrgError);expect((error as RewardOrgError).code).toBe(code);
}

beforeAll(async()=>{
 await migrateTestDb();f=await buildRewardDeskV42Fixture();gr=f.admin;tenant=f.b.tenantId;
 checker=await approvedRewardFixtures(owner).setupChecker(gr);
 const [unit]=await owner.db.select({cycleId:schema.rewardUnit.cycleId}).from(schema.rewardUnit).where(eq(schema.rewardUnit.id,f.units.A.id));cycleId=unit.cycleId;
 const [cycle]=await owner.db.select({year:schema.rewardCycle.year}).from(schema.rewardCycle).where(eq(schema.rewardCycle.id,cycleId));year=cycle.year;
 await drain();
 // The fixture's approved plans started the reward year in Review Plans before its companies and reviews existed, so
 // the first view recorded then predates them; record the baseline afresh now that the fixture is complete (the
 // backfill and the reward year trigger do the same through app.reward_org_seen_seed).
 await asTenant(async tx=>{
  await tx.execute(sql`insert into reward_plan_year(tenant_id,year,settings,created_by,created_by_person_id)
   values(${tenant}::uuid,${year},${JSON.stringify({snapshotDate:today})}::jsonb,${gr.userId}::uuid,${gr.personId??null}::uuid) on conflict do nothing`);
  await tx.execute(sql`delete from reward_org_change where tenant_id=${tenant}::uuid`);
  await tx.execute(sql`delete from reward_org_seen where tenant_id=${tenant}::uuid`);
  await tx.execute(sql`select app.reward_org_seen_seed(${year})`);
 });
},300_000);
afterAll(async()=>{await closeAll();});

describe('3ce28eef one list and one cycle per reward year',()=>{
 it('records the year cycle and a silent baseline when the year starts',async()=>{
  const [row]=await owner.db.execute<{cycle_id:string}>(sql`select cycle_id from reward_year_cycle where tenant_id=${tenant}::uuid and year=${year}`);
  expect(row.cycle_id).toBe(cycleId);
  const [seen]=await owner.db.execute<{n:number;companies:number}>(sql`select (select count(*)::int from reward_org_seen where tenant_id=${tenant}::uuid and year=${year}) as n,
   (select count(*)::int from company where tenant_id=${tenant}::uuid) as companies`);
  expect(seen.n).toBe(seen.companies);
  expect((await owner.db.execute(sql`select 1 from reward_org_change where tenant_id=${tenant}::uuid`)).length).toBe(0);
  const v=await value();
  expect(v.year).toBe(year);expect(v.cycles.map(c=>c.id)).toEqual([cycleId]);
  expect(v.companies.map(c=>c.company)).toEqual(['A','B','C','D'].map(k=>f.units[k as 'A'].company));
  expect(v.companies.every(c=>c.unitId)).toBe(true);expect(v.changes.total).toBe(0);
 });

 it('lists a new company under its new Business Unit, with no review yet, flagged New, with one notice',async()=>{
  const before=await notices();
  const [e]=await asTenant(tx=>tx.insert(schema.company).values({tenantId:tenant,legalName:'Fictional Home Company 05'}).returning());company.E=e.id;
  const [bu]=await owner.withTenant(gr,tx=>tx.insert(schema.businessUnit).values({tenantId:tenant,companyId:e.id,code:'HOME-E',name:'Fictional BU Epsilon',label:'Fictional BU Epsilon',isGlobal:true}).returning());company.buE=bu.id;
  await publish([{companyId:e.id,businessUnitId:bu.id}],today);await drain();
  const rows=await changesOf(e.id);
  expect(rows.map(r=>[r.kind,r.source,r.after.businessUnit])).toEqual([['new','group_structure','Fictional BU Epsilon']]);
  expect(await notices()).toBe(before+1);
  const [log]=await asTenant(tx=>tx.execute<{actor_kind:string;changed_count:number}>(sql`select actor_kind,changed_count from reward_config_change where tenant_id=${tenant}::uuid and action='org-changes' order by at desc limit 1`));
  expect(log).toEqual({actor_kind:'system',changed_count:1});
  const v=await value(),row=v.companies.find(c=>c.companyId===e.id)!;
  expect(row.unitId).toBeNull();expect(row.businessUnit).toBe('Fictional BU Epsilon');expect(row.flags!.map(x=>x.kind)).toEqual(['new']);
  expect(v.businessUnits).toBe(5);expect(v.changes.counts).toEqual({new:1});expect(v.changes.total).toBe(1);
  // A second run with nothing new writes nothing.
  await event('company.updated',e.id);await drain();expect((await changesOf(e.id)).length).toBe(1);expect(await notices()).toBe(before+1);
 },180_000);

 it('flags a rename, keeping the old name in the change',async()=>{
  await asTenant(tx=>tx.update(schema.company).set({legalName:'Fictional Home Company 05 Renamed'}).where(eq(schema.company.id,company.E)));
  await event('company.updated',company.E);await drain();
  const renamed=(await changesOf(company.E)).find(r=>r.kind==='renamed')!;
  expect(renamed.before).toEqual({company:'Fictional Home Company 05'});expect(renamed.source).toBe('company');
  expect((await value()).companies.find(c=>c.companyId===company.E)!.company).toBe('Fictional Home Company 05 Renamed');
 });

 it('moves a Draft review with the structure, and holds reviews past Draft for Group Rewards',async()=>{
  const [x]=await owner.withTenant(gr,tx=>tx.insert(schema.businessUnit).values({tenantId:tenant,companyId:f.units.A.companyId,code:'HOME-X',name:'Fictional BU Omega',label:'Fictional BU Omega',isGlobal:true}).returning());company.X=x.id;
  await publish(['A','B','D'].map(k=>({companyId:f.units[k as 'A'].companyId,businessUnitId:x.id})),today);await drain();
  const follow=async(k:'A'|'B'|'D')=>(await changesOf(f.units[k].companyId)).filter(r=>r.kind==='moved').map(r=>[r.unit_follow,r.before?.businessUnit,r.after.businessUnit]);
  expect(await follow('A')).toEqual([['moved',f.units.A.label,'Fictional BU Omega']]);
  expect(await follow('B')).toEqual([['after_release',f.units.B.label,'Fictional BU Omega']]);
  expect(await follow('D')).toEqual([['after_release',f.units.D.label,'Fictional BU Omega']]);
  expect(await unitBu(f.units.A.id)).toBe(x.id);
  expect(await unitBu(f.units.B.id)).toBe(f.units.B.businessUnitId);expect(await unitBu(f.units.D.id)).toBe(f.units.D.businessUnitId);
  const v=await value(),row=(k:'A'|'B')=>v.companies.find(c=>c.companyId===f.units[k].companyId)!;
  expect(row('A').businessUnitId).toBe(x.id);expect(row('A').flags!.map(r=>r.kind)).toEqual(['moved']);
  expect(row('B').businessUnitId).toBe(f.units.B.businessUnitId);expect(row('B').coreBusinessUnitId).toBe(x.id);
  expect(row('B').flags!.find(r=>r.kind==='moved')!.pending).toBe(true);
  expect(v.changes.pending).toBe(2);
 },180_000);

 it('lets only Group Rewards apply or keep a move for a review past Draft, with a reason, once',async()=>{
  const pending=async(k:'B'|'D')=>(await changesOf(f.units[k].companyId)).find(r=>r.kind==='moved')!.id;
  const d=await pending('D'),b=await pending('B');
  await refused(decideRewardOrgChange(f.who.ctro,{changeId:d,decision:'apply',reason:'Fictional CTRO tries to apply'}),'forbidden');
  await refused(decideRewardOrgChange(gr,{changeId:d,decision:'apply',reason:'short'}),'invalid');
  expect(await decideRewardOrgChange(gr,{changeId:d,decision:'apply',reason:'Fictional restructure confirmed for this review'})).toEqual({decision:'apply',moved:true});
  expect(await unitBu(f.units.D.id)).toBe(company.X);
  await refused(decideRewardOrgChange(gr,{changeId:d,decision:'keep',reason:'Fictional second decision attempt'}),'changed');
  expect(await decideRewardOrgChange(gr,{changeId:b,decision:'keep',reason:'Fictional keep the released structure'})).toEqual({decision:'keep',moved:false});
  expect(await unitBu(f.units.B.id)).toBe(f.units.B.businessUnitId);
  const [log]=await asTenant(tx=>tx.execute<{n:number}>(sql`select count(*)::int as n from reward_config_change where tenant_id=${tenant}::uuid and action in('org-applied','org-kept') and actor_kind='user'`));
  expect(log.n).toBe(2);
  expect((await value()).changes.pending).toBe(0);
 },120_000);

 it('waits for a move dated next month and shows it as coming',async()=>{
  const next=addDays(today,30);
  await publish([{companyId:f.units.C.companyId,businessUnitId:company.X}],next);await drain();
  expect((await changesOf(f.units.C.companyId)).filter(r=>r.kind==='moved')).toEqual([]);
  const row=(await value()).companies.find(c=>c.companyId===f.units.C.companyId)!;
  expect(row.next).toEqual({businessUnitId:company.X,businessUnit:'Fictional BU Omega',effectiveOn:next});
  const [due]=await owner.db.execute<{n:number}>(sql`select count(*)::int as n from app.reward_review_plan_company_outbox where tenant_id=${tenant}::uuid and not_before>now()`);
  expect(due.n).toBeGreaterThanOrEqual(1);
 },180_000);

 it('drops an archived company from the list with a not-listed change, never withdrawing anything',async()=>{
  await asTenant(tx=>tx.update(schema.company).set({archivedAt:new Date()}).where(eq(schema.company.id,company.E)));
  await event('company.archived',company.E);await drain();
  const gone=(await changesOf(company.E)).find(r=>r.kind==='not_listed')!;
  expect(gone.after.reason).toBe('archived');
  const v=await value();
  expect(v.companies.some(c=>c.companyId===company.E)).toBe(false);
  // 27025296: archived, grouping and test records are no longer shown under Not listed (only currency and disposition).
  expect(v.notListed.some(n=>n.companyId===company.E)).toBe(false);
 });

 it('flags a named person who left or changed position',async()=>{
  const people=await searchRewardOrgEmployees(gr,'Fictional Home Employee');
  const b0=people.find(p=>p.company===f.units.B.company)!,c0=people.find(p=>p.company===f.units.C.company)!;
  await setRewardOrgSeat(gr,{cycleId,seat:'pbp',scopeId:f.units.B.companyId,employmentId:b0.employmentId});
  await setRewardOrgSeat(gr,{cycleId,seat:'pbp',scopeId:f.units.C.companyId,employmentId:c0.employmentId});
  await asTenant(tx=>tx.update(schema.employment).set({resignationDate:addDays(today,-1)}).where(eq(schema.employment.id,b0.employmentId)));
  await asTenant(tx=>tx.execute(sql`update reward_org_seat set updated_at='2000-01-01' where tenant_id=${tenant}::uuid and cycle_id=${cycleId}::uuid and seat='pbp' and scope_id=${f.units.C.companyId}::uuid`));
  const v=await value(),seat=(k:'B'|'C')=>v.companies.find(c=>c.companyId===f.units[k].companyId)!.seats.pbp!;
  expect(seat('B')).toMatchObject({active:false});expect(seat('C')).toMatchObject({active:true,moved:true});
 });

 it('marks the changes reviewed for the whole team, Group Rewards only',async()=>{
  await refused(markRewardOrgChangesReviewed(f.who.ctro,{year,ids:null}),'forbidden');
  const open=(await value()).changes.total;expect(open).toBeGreaterThan(0);
  expect(await markRewardOrgChangesReviewed(gr,{year,ids:null})).toEqual({count:open});
  expect((await value()).changes.total).toBe(0);
  expect(await markRewardOrgChangesReviewed(gr,{year,ids:null})).toEqual({count:0});
 });

 it('keeps the tables and the owner steps closed to the application role and never touches another tenant',async()=>{
  for(const statement of ['select 1 from public.reward_org_change limit 1','select 1 from public.reward_org_seen limit 1','select 1 from public.reward_year_cycle limit 1',
   `select app.reward_org_sync('${tenant}'::uuid,null,100)`,`select app.reward_year_cycle_merge(${year},false)`,`select * from app.reward_year_companies(${year},current_date)`]){
   const error=await withTenant(gr,tx=>tx.execute(sql.raw(statement))).then(()=>null,(e:unknown)=>e);
   expect(String((error as {cause?:{code?:string}})?.cause?.code??(error as {code?:string})?.code),statement).toBe('42501');
  }
  const [other]=await asTenant(tx=>tx.execute<{n:number}>(sql`select app.reward_org_sync(${randomUUID()}::uuid,null,100) as n`));
  expect(Number(other.n)).toBe(0);
 });

 it('brings a second cycle of the year into the year cycle only after its conflicts are cleared',async()=>{
  const [second]=await asTenant(tx=>tx.insert(schema.rewardCycle).values({tenantId:tenant,name:'Fictional older per-company cycle',year,createdBy:gr.userId!}).returning());
  const [stray]=await asTenant(async tx=>{
   await tx.execute(sql`set local session_replication_role=replica`);
   return tx.insert(schema.rewardUnit).values({tenantId:tenant,cycleId:second.id,companyId:company.E,businessUnitId:company.buE,policy:{year} as never,snapshotDate:today,createdBy:gr.userId!}).returning();
  });
  await asTenant(tx=>tx.execute(sql`insert into reward_cycle_readiness_signoff(tenant_id,cycle_id,item_code,signed_off_by) values(${tenant}::uuid,${second.id}::uuid,'O01',${gr.userId}::uuid)`));
  const merge=async(apply:boolean)=>(await asTenant(tx=>tx.execute<{plan:{keep:string;others:string[];refusals:{reason:string}[];applied:boolean;units?:number}}>(sql`select app.reward_year_cycle_merge(${year},${apply}) as plan`)))[0].plan;
  const dry=await merge(false);
  expect(dry.keep).toBe(cycleId);expect(dry.others).toEqual([second.id]);expect(dry.refusals.map(r=>r.reason)).toEqual(['signoff']);
  expect((await merge(true)).applied).toBe(false);
  await asTenant(tx=>tx.execute(sql`delete from reward_cycle_readiness_signoff where tenant_id=${tenant}::uuid and cycle_id=${second.id}::uuid`));
  const applied=await merge(true);
  expect(applied).toMatchObject({applied:true,units:1,keep:cycleId});
  const [moved]=await owner.db.select({cycleId:schema.rewardUnit.cycleId}).from(schema.rewardUnit).where(eq(schema.rewardUnit.id,stray.id));
  expect(moved.cycleId).toBe(cycleId);
  expect(await merge(false)).toMatchObject({others:[],refusals:[]});
 },120_000);
});
