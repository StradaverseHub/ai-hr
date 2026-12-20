/** Board 4f76a39f on the real review owner and database (fictional group of test/helpers/reward-desk-v42-fixture.ts):
 *  - a value typed equal to the calculated one is stored as "no change" (null), so the cell keeps following the calculation
 *    and shows no Reset; a different value is stored and shown as an override;
 *  - a person whose grade has no salary range gets no increase, raises DATA-03 only, and an increase cannot be saved for them.
 * All names are invented. */
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {asc,eq,sql} from 'drizzle-orm';
import * as schema from '../db/schema';
import {getRewardUnit,saveRewardEntryCell} from '../packs/rewards/service';
import {deskRow} from '../app/rewards/[unitId]/desk/desk-model';
import {closeAll,migrateTestDb,owner} from './harness';
import {buildRewardDeskV42Fixture,type RewardDeskFixture} from './helpers/reward-desk-v42-fixture';

let f:RewardDeskFixture;
const unitId=()=>f.units.A.id;
const revision=async()=>(await getRewardUnit(f.admin,unitId())).unit.revision;
const stored=async(entryId:string)=>{const [row]=await owner.db.select({recommendation:schema.rewardEntry.recommendation}).from(schema.rewardEntry).where(eq(schema.rewardEntry.id,entryId));return row.recommendation as {meritBp:number|null;specialBp:number|null};};
let target='';

beforeAll(async()=>{
 await migrateTestDb();
 f=await buildRewardDeskV42Fixture();
 // Company A is back with its Company CEO (draft). Its first standard record is the one the Company CEO edits here.
 const rows=await owner.db.select().from(schema.rewardEntry).where(eq(schema.rewardEntry.unitId,unitId())).orderBy(asc(schema.rewardEntry.id));
 const visible=(await getRewardUnit(f.who.ceoA,unitId())).rows.map(r=>r.id);
 target=rows.find(r=>visible.includes(r.id)&&(r.source as {personId:string}).personId!==f.who.pbp.personId)!.id;
},600_000);
afterAll(async()=>{await closeAll();});

describe('4f76a39f Reset only on a changed value',()=>{
 it('stores a typed value equal to the calculated merit as no change, and a different one as an override',async()=>{
  const before=(await getRewardUnit(f.who.ceoA,unitId())).rows.find(r=>r.id===target)!;
  expect(before.rangeMissing).toBe(false);
  expect(before.suggestedMeritBp).toBeGreaterThan(0);
  await saveRewardEntryCell(f.who.ceoA,unitId(),await revision(),target,'meritBp',String(before.suggestedMeritBp/100));
  expect((await stored(target)).meritBp).toBeNull();
  let v=await getRewardUnit(f.who.ceoA,unitId());
  expect(deskRow(v,v.rows.find(r=>r.id===target)!,v.flags).overrides.meritBp).toBe(false);
  expect(v.flags.some(flag=>flag.entryId===target&&flag.code==='POOL-05')).toBe(false);
  await saveRewardEntryCell(f.who.ceoA,unitId(),await revision(),target,'meritBp',String((before.suggestedMeritBp+100)/100));
  expect((await stored(target)).meritBp).toBe(before.suggestedMeritBp+100);
  v=await getRewardUnit(f.who.ceoA,unitId());
  expect(deskRow(v,v.rows.find(r=>r.id===target)!,v.flags).overrides.meritBp).toBe(true);
  // Back to the calculated figure: no change again.
  await saveRewardEntryCell(f.who.ceoA,unitId(),await revision(),target,'meritBp',String(before.suggestedMeritBp/100));
  expect((await stored(target)).meritBp).toBeNull();
 },180_000);
});

describe('4f76a39f no salary range, no increase',()=>{
 it('works out no increase for a grade without a range, flags DATA-03 only and refuses an increase for that person',async()=>{
  const used=(await getRewardUnit(f.admin,unitId())).budgets.standard.used;
  // A grade with no salary range in this review, written to the snapshot as the owner with triggers off.
  await owner.db.transaction(async tx=>{
   await tx.execute(sql`set local session_replication_role=replica`);
   await tx.execute(sql`update reward_entry set source=source||'{"grade":"ZQ"}'::jsonb where id=${target}::uuid`);
  });
  const v=await getRewardUnit(f.who.ceoA,unitId());
  const row=v.rows.find(r=>r.id===target)!;
  expect(row).toMatchObject({rangeMissing:true,meritCents:0,promotionCents:0,specialCents:0});
  expect(row.newBasicCents).toBe(row.source.basicCents);
  const codes=v.flags.filter(flag=>flag.entryId===target).map(flag=>flag.code);
  expect(codes).toContain('DATA-03');
  expect(codes).not.toContain('POOL-05');
  expect(v.flags.some(flag=>flag.code==='POOL-03')).toBe(false);
  const desk=deskRow(v,row,v.flags);
  expect(desk.rangeMissing).toBe(true);expect(desk.editable.increase).toBe(false);
  // The person's increase left the pools; nothing else changed.
  const after=(await getRewardUnit(f.admin,unitId())).budgets.standard.used;
  expect(after[0]).toBeLessThan(used[0]);
  await expect(saveRewardEntryCell(f.who.ceoA,unitId(),await revision(),target,'meritBp','5')).rejects.toThrow(/salary range/);
  await expect(saveRewardEntryCell(f.who.ceoA,unitId(),await revision(),target,'specialBp','1')).rejects.toThrow(/salary range/);
 },180_000);
});
