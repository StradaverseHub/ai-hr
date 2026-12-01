/** Board 7662ab33 — the guarded data correction in migration 7930, run again here against fictional fixtures. The
 * migration names one staging review and its tenant; this test places a fixture review at that id in the test tenant
 * (the tenant literal is swapped for the test tenant's) and proves:
 *  - the correction moves the single-review 2025 cycle to 2026, renames it, makes the review tracked, keeps its entry,
 *    moves its revision on and writes one system Activity row with the reason;
 *  - a rerun changes nothing (already corrected);
 *  - a review that is not a draft, or whose cycle holds another review, is left exactly as it was;
 *  - an installation without the review changes nothing. Fictional data only. */
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import * as schema from '../db/schema';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {defaultPolicy,emptyFacts,emptyRecommendation} from '../packs/rewards/model';

const TARGET='d6c2c3f0-3780-49e2-a6ba-177834d2dd0c',STAGING_TENANT='11111111-1111-1111-1111-111111111111';
const MIGRATION=readFileSync('db/migrations/7930_reward_review_7662ab33_correction.sql','utf8');
let b:Base,cycleId:string;
const run=()=>owner.db.execute(sql.raw(MIGRATION.split(STAGING_TENANT).join(b.tenantId)));
const raw=<T,>(fn:(tx:Parameters<Parameters<typeof owner.db.transaction>[0]>[0])=>Promise<T>)=>owner.db.transaction(async tx=>{
 await tx.execute(sql`set local session_replication_role=replica`);await tx.execute(sql`select set_config('app.tenant_id',${b.tenantId},true)`);return fn(tx);});
const state=async()=>{
 const [row]=await owner.db.execute<{year:number;name:string;policy_year:string;prepared:boolean;revision:number;status:string;entries:number}>(sql`select c.year,c.name,u.policy->>'year' as policy_year,
  u.preparation_required as prepared,u.revision,u.status,(select count(*)::int from reward_entry e where e.unit_id=u.id) as entries
  from reward_unit u join reward_cycle c on c.id=u.cycle_id where u.id=${TARGET}::uuid`);
 return row;
};
const activity=()=>owner.db.execute<{area:string;action:string;actor_kind:string;item_id:string;company_ids:string[];reason:string}>(sql`select area,action,actor_kind,item_id::text,company_ids,reason
 from reward_config_change where tenant_id=${b.tenantId}::uuid and action='corrected'`);

async function build(){
 await resetDb();b=await seedBase();await setModule(b.tenantId,'rewards','active');
 await raw(async tx=>{
  const [bu]=await tx.insert(schema.businessUnit).values({tenantId:b.tenantId,companyId:b.companyId,code:'CHCE-FX',name:'Fictional construction unit',label:'GCHCE-FX'}).returning();
  const [cycle]=await tx.insert(schema.rewardCycle).values({tenantId:b.tenantId,name:'2025 Annual Compensation Review',year:2025,createdBy:b.adminUserId}).returning();cycleId=cycle.id;
  await tx.insert(schema.rewardUnit).values({id:TARGET,tenantId:b.tenantId,cycleId,companyId:b.companyId,businessUnitId:bu.id,policy:defaultPolicy(2025),snapshotDate:'2026-11-04',
   createdBy:b.adminUserId});
  await tx.execute(sql`update reward_unit set preparation_required=false where id=${TARGET}::uuid`);
  // Replica mode skips the foreign-key triggers, so the entry needs no real employment.
  const employmentId=randomUUID();
  await tx.insert(schema.rewardEntry).values({tenantId:b.tenantId,unitId:TARGET,employmentId,source:{employmentId,name:'Fictional reviewee'} as never,
   facts:emptyFacts(),recommendation:emptyRecommendation()});
 });
}

beforeAll(migrateTestDb);afterAll(closeAll);

describe('7662ab33 review correction (migration 7930)',()=>{
 beforeEach(build,120_000);
 it('corrects the review once, keeps its entry and logs the reason; a rerun changes nothing',async()=>{
  const before=await state();
  expect(before).toEqual({year:2025,name:'2025 Annual Compensation Review',policy_year:'2025',prepared:false,revision:before.revision,status:'draft',entries:1});
  await run();
  expect(await state()).toEqual({year:2026,name:'2026 Annual Compensation Review',policy_year:'2026',prepared:true,revision:before.revision+1,status:'draft',entries:1});
  const rows=await activity();
  expect(rows.map(r=>[r.area,r.action,r.actor_kind,r.item_id,r.company_ids])).toEqual([['preparation','corrected','system',TARGET,[b.companyId]]]);
  expect(rows[0].reason).toContain('Board 7662ab33');
  await run();
  expect(await state()).toEqual({year:2026,name:'2026 Annual Compensation Review',policy_year:'2026',prepared:true,revision:before.revision+1,status:'draft',entries:1});
  expect(await activity()).toHaveLength(1);
  // Row security is forced again on the tables the preconditions read.
  const forced=await owner.db.execute<{relname:string;f:boolean}>(sql`select relname,relforcerowsecurity as f from pg_class where relname in('reward_governance','reward_uploaded_review','reward_company_year_review') order by relname`);
  expect(forced.map(r=>r.f)).toEqual([true,true,true]);
 },60_000);
 it('leaves a review that is not a draft, or whose cycle holds another review, exactly as it was',async()=>{
  await raw(tx=>tx.execute(sql`update reward_unit set status='bg' where id=${TARGET}::uuid`));
  const routed=await state();await run();expect(await state()).toEqual(routed);expect(await activity()).toEqual([]);
  await raw(tx=>tx.execute(sql`update reward_unit set status='draft' where id=${TARGET}::uuid`));
  // One annual review per company and Business Unit in a cycle: the other review is for another Business Unit.
  await raw(async tx=>{
   const [other]=await tx.insert(schema.businessUnit).values({tenantId:b.tenantId,companyId:b.companyId,code:'OTHER-FX',name:'Fictional other unit'}).returning();
   await tx.insert(schema.rewardUnit).values({tenantId:b.tenantId,cycleId,companyId:b.companyId,businessUnitId:other.id,policy:defaultPolicy(2025),snapshotDate:'2026-11-04',createdBy:b.adminUserId});
  });
  const shared=await state();await run();expect(await state()).toEqual(shared);expect(await activity()).toEqual([]);
 },60_000);
 it('changes nothing on an installation without the review',async()=>{
  await raw(tx=>tx.execute(sql`delete from reward_entry where unit_id=${TARGET}::uuid`));
  await raw(tx=>tx.execute(sql`delete from reward_unit where id=${TARGET}::uuid`));
  const cycles=()=>owner.db.execute(sql`select id,year,name from reward_cycle where tenant_id=${b.tenantId}::uuid order by id`);
  const before=await cycles();await run();expect(await cycles()).toEqual(before);expect(await activity()).toEqual([]);
 },60_000);
});
