/** Board 27025296 — the Organisation & route Companies grid against the database (migration 8870,
 * packs/rewards/organisation.ts saveRewardOrgGrid), on the v42 fixture (test/helpers/reward-desk-v42-fixture.ts: four
 * companies, each in its own Business Unit, reviews returned to the Company CEO (A), with the BU CEO (B), approved (C)
 * and with Group Rewards (D)). Fictional data only. It proves:
 *  - a company with no Business Unit is listed (not under Not listed), with the Standard matrix and no recorded structure;
 *  - one save carries a Company CEO, a BU CEO, PAT in ringgit and sen and a bonus structure, all or nothing, with one
 *    preparation change-log row holding the seat and structure lines (PAT in the PAT owner's own row);
 *  - a stale cell refuses the whole save ("changed"), nothing of it is written;
 *  - the editor cannot name themselves, a leaver is refused, a company outside the year's list is refused, and the CTRO
 *    and the Executive Chairman (viewers) are refused;
 *  - a company with a live review keeps its bonus library's structure ("structure");
 *  - a PPCH company without YER Branch rows or rated branches is flagged in Cycle readiness (D05);
 *  - a PAT change reaching a review on its approval route comes back for confirmation with a reason first;
 *  - the new table is closed to the application role. */
import {randomUUID} from 'node:crypto';
import {eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {rewardCycleReadiness} from '../packs/rewards/readiness';
import {RewardOrgError,rewardOrganisation,saveRewardOrgGrid,type RewardOrgCompany} from '../packs/rewards/organisation';
import {closeAll,migrateTestDb,owner} from './harness';
import {buildRewardDeskV42Fixture,type RewardDeskFixture} from './helpers/reward-desk-v42-fixture';

let f:RewardDeskFixture,gr:SessionContext,cycleId:string,year:number,tenant:string,companyE:string;
const value=async(ctx:SessionContext=gr)=>(await rewardOrganisation(ctx,cycleId)).value!;
const row=async(companyId:string):Promise<RewardOrgCompany>=>(await value()).companies.find(c=>c.companyId===companyId)!;
const prepRows=async()=>owner.db.execute<{summary:{lines:{key:string;label:string;before:string|null;after:string|null}[]}}>(
 sql`select summary from reward_config_change where tenant_id=${tenant}::uuid and area='preparation' and item_id=${cycleId}::uuid order by at,id`);
const employee=async(prefix:string)=>(await owner.db.execute<{id:string;person_id:string}>(sql`select e.id,e.person_id from employment e join person p on p.id=e.person_id
 where e.tenant_id=${tenant}::uuid and p.full_name like ${`Fictional Home Employee ${prefix}%`} order by p.full_name limit 1`))[0];
const empty={seats:[],structures:[],pat:[]};
async function refused(work:Promise<unknown>,code:RewardOrgError['code']){
 const error=await work.then(()=>null,(e:unknown)=>e);
 expect(error,`expected ${code}`).toBeInstanceOf(RewardOrgError);expect((error as RewardOrgError).code).toBe(code);
}

beforeAll(async()=>{
 await migrateTestDb();f=await buildRewardDeskV42Fixture();gr=f.admin;tenant=f.b.tenantId;
 const [unit]=await owner.db.select({cycleId:schema.rewardUnit.cycleId}).from(schema.rewardUnit).where(eq(schema.rewardUnit.id,f.units.A.id));cycleId=unit.cycleId;
 const [cycle]=await owner.db.select({year:schema.rewardCycle.year}).from(schema.rewardCycle).where(eq(schema.rewardCycle.id,cycleId));year=cycle.year;
 // A fifth company with no Business Unit and no review yet.
 const [e]=await owner.db.insert(schema.company).values({tenantId:tenant,legalName:'Fictional Home Company 05'}).returning();companyE=e.id;
},300_000);
afterAll(async()=>{await closeAll();});

describe('27025296 the list',()=>{
 it('lists a company with no Business Unit on the Standard matrix, with seat revisions, and keeps it out of Not listed',async()=>{
  const v=await value();
  const e=v.companies.find(c=>c.companyId===companyE);
  expect(e,'company E listed').toBeDefined();
  expect(e!.businessUnitId).toBeNull();expect(e!.unitId).toBeNull();
  expect(e!.bonusStructure).toBe('standard');expect(e!.structureRevision).toBe(0);
  expect(v.notListed.map(n=>n.companyId)).not.toContain(companyE);
  expect(v.companies.map(c=>c.companyId)).toEqual(expect.arrayContaining((['A','B','C','D'] as const).map(k=>f.units[k].companyId)));
  // The new owner table is closed to the application role; only the definers reach it.
  const error=await withTenant(gr,tx=>tx.execute(sql`select 1 from public.reward_company_bonus_structure limit 1`)).then(()=>null,(err:unknown)=>err);
  expect(String((error as {cause?:{code?:string}})?.cause?.code??(error as {code?:string})?.code)).toBe('42501');
 });
});

describe('27025296 one save',()=>{
 it('saves a Company CEO, a BU CEO, PAT in sen and a structure together, with one preparation row',async()=>{
  const A=await row(f.units.A.companyId),E=await row(companyE),b0=await employee('B0'),d0=await employee('D0');
  const before=(await prepRows()).length;
  const r=await saveRewardOrgGrid(gr,{cycleId,year,
   seats:[{seat:'bu',scopeId:A.companyId,employmentId:b0.id,expected:A.seats.bu?.revision??null},{seat:'bg',scopeId:f.units.A.businessUnitId,employmentId:d0.id,expected:A.seats.bg?.revision??null}],
   structures:[{companyId:companyE,structure:'branch',expectedRevision:E.structureRevision??0}],
   pat:[{companyId:A.companyId,expectedRevision:A.patRevision,targetCents:850_000_000,achievedCents:810_645_000,forecastCents:null,targetMonthsBp:20000}]});
  expect(r).toEqual({saved:true,changed:4});
  const rows=await prepRows();expect(rows.length).toBe(before+1);
  const lines=rows[rows.length-1].summary.lines;
  expect(lines.map(l=>l.key).sort()).toEqual([`bg:${f.units.A.businessUnitId}`,`bu:${A.companyId}`,`structure:${companyE}`].sort());
  expect(lines.find(l=>l.key===`structure:${companyE}`)).toMatchObject({before:'Standard matrix',after:'PPCH structure'});
  expect(lines.find(l=>l.key===`bu:${A.companyId}`)!.after).toMatch(/^Fictional Home Employee B0/);
  const a=await row(A.companyId),e=await row(companyE);
  expect(a.seats.bu?.employmentId).toBe(b0.id);expect(a.seats.bg?.employmentId).toBe(d0.id);expect(a.seats.bu?.revision).toMatch(/^\d+$/);
  expect(a.pat?.inputs).toMatchObject({targetCents:850_000_000,actualCents:810_645_000});
  expect(e.bonusStructure).toBe('branch');expect(e.structureRevision).toBe(1);
  // A second save of the same values changes nothing and writes no row.
  const again=await saveRewardOrgGrid(gr,{cycleId,year,...empty,seats:[{seat:'bu',scopeId:A.companyId,employmentId:b0.id,expected:a.seats.bu!.revision!}]});
  expect(again).toEqual({saved:true,changed:0});expect((await prepRows()).length).toBe(before+1);
 },180_000);

 it('refuses the whole save when one cell is stale',async()=>{
  const A=await row(f.units.A.companyId),c0=await employee('C0'),before=(await prepRows()).length;
  // The structure was saved at revision 1: an editor still holding revision 0 is stale, and the valid seat with it is not written.
  await refused(saveRewardOrgGrid(gr,{cycleId,year,pat:[],seats:[{seat:'bu',scopeId:A.companyId,employmentId:c0.id,expected:A.seats.bu!.revision!}],
   structures:[{companyId:companyE,structure:'standard',expectedRevision:0}]}),'changed');
  await refused(saveRewardOrgGrid(gr,{cycleId,year,...empty,seats:[{seat:'bu',scopeId:A.companyId,employmentId:c0.id,expected:null}]}),'changed');
  expect((await row(A.companyId)).seats.bu?.employmentId).toBe(A.seats.bu!.employmentId);
  expect((await row(companyE)).bonusStructure).toBe('branch');expect((await prepRows()).length).toBe(before);
 });

 it('refuses the editor naming themselves, a leaver, a company outside the list and the viewers',async()=>{
  const B=await row(f.units.B.companyId),d0=await employee('D0');
  // The Group Rewards officer's own person, through an employment of theirs.
  const [own]=await owner.db.execute<{person_id:string}>(sql`select person_id from app_user where id=${gr.userId}::uuid`);
  await owner.db.execute(sql`update app_user set person_id=${d0.person_id}::uuid where id=${gr.userId}::uuid`);
  try{
   await refused(saveRewardOrgGrid(gr,{cycleId,year,...empty,seats:[{seat:'bu',scopeId:B.companyId,employmentId:d0.id,expected:B.seats.bu?.revision??null}]}),'self');
  }finally{await owner.db.execute(sql`update app_user set person_id=${own.person_id}::uuid where id=${gr.userId}::uuid`);}
  const leaver=await employee('C0');
  await owner.db.execute(sql`update employment set terminated_on=current_date-10 where id=${leaver.id}::uuid`);
  await refused(saveRewardOrgGrid(gr,{cycleId,year,...empty,seats:[{seat:'bu',scopeId:B.companyId,employmentId:leaver.id,expected:B.seats.bu?.revision??null}]}),'inactive');
  await refused(saveRewardOrgGrid(gr,{cycleId,year,...empty,structures:[{companyId:randomUUID(),structure:'branch',expectedRevision:0}]}),'invalid');
  await refused(saveRewardOrgGrid(gr,{cycleId,year,...empty,seats:[{seat:'bu',scopeId:randomUUID(),employmentId:null,expected:null}]}),'invalid');
  for(const p of ['ctro','ec'] as const)
   await refused(saveRewardOrgGrid(f.who[p],{cycleId,year,...empty,structures:[{companyId:companyE,structure:'standard',expectedRevision:1}]}),'forbidden');
  await refused(saveRewardOrgGrid(gr,{cycleId,year,...empty}),'invalid');
  expect((await row(B.companyId)).seats.bu).toEqual(B.seats.bu);expect((await row(companyE)).structureRevision).toBe(1);
 });

 it('keeps a company with a live review on its bonus library\'s structure',async()=>{
  const D=await row(f.units.D.companyId);
  expect(D.reviewStructure??'standard').toBe('standard');
  await refused(saveRewardOrgGrid(gr,{cycleId,year,...empty,structures:[{companyId:D.companyId,structure:'branch',expectedRevision:D.structureRevision??0}]}),'structure');
  expect((await row(D.companyId)).bonusStructure).toBe('standard');
 });
});

describe('27025296 readiness and PAT confirmation',()=>{
 it('flags the PPCH company without YER Branch rows or rated branches in D05',async()=>{
  const readiness=(await rewardCycleReadiness(gr,cycleId)).value!;
  expect(readiness.checks.D05.status).toBe('issue');
  expect(readiness.checks.D05.messages).toEqual(expect.arrayContaining([{key:'D05.ppchMissing',values:{count:1}}]));
 });

 it('asks for a reason before a PAT change reaches a review on its approval route',async()=>{
  const D=await row(f.units.D.companyId);
  const payload={cycleId,year,seats:[],structures:[],pat:[{companyId:D.companyId,expectedRevision:D.patRevision,targetCents:2_000_000_050,achievedCents:2_140_000_025,forecastCents:null,targetMonthsBp:20000}]};
  const first=await saveRewardOrgGrid(gr,payload);
  expect('review' in first).toBe(true);
  const review=(first as {review:{digest:string;affected:{stage:string}[]}}).review;
  expect(review.affected.length).toBeGreaterThan(0);expect(review.affected.every(a=>a.stage!=='draft')).toBe(true);
  expect((await row(D.companyId)).pat?.inputs.targetCents??null).not.toBe(2_000_000_050);
  await refused(saveRewardOrgGrid(gr,{...payload,summaryDigest:review.digest,reason:'short'}),'invalid');
  expect(await saveRewardOrgGrid(gr,{...payload,summaryDigest:review.digest,reason:'Fictional 9+3 results confirmed by Finance'})).toEqual({saved:true,changed:1});
  expect((await row(D.companyId)).pat?.inputs).toMatchObject({targetCents:2_000_000_050,actualCents:2_140_000_025});
 },120_000);
});
