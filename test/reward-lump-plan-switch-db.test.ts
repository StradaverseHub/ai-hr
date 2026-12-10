/** Board 251eb59b rev 2 (Rewards › Team Review, Lump sum plans) on the real owner and database, with the fictional
 * seven-user group of test/helpers/reward-desk-v42-fixture.ts (A returned to its Company CEO, B with the BU CEO, C approved
 * for payroll, D with Group Rewards):
 *  - Group Rewards and the CTRO switch a plan's lump sum; the Company CEO and the BU CEO cannot (refused by the service,
 *    and the review view tells the screen who may);
 *  - refused once approved, on a stale revision, and for a value that is not a plan or on / off;
 *  - each switch is one Activity › Configuration row (who, when, plan, on / off) and one review event, in the same
 *    transaction as the change; the switch stays in the review's policy and the review's figures follow it;
 *  - after submission the switch re-pins the submitted inputs, so the BU CEO can still approve.
 * All names are invented. */
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {and,desc,eq,sql} from 'drizzle-orm';
import * as schema from '../db/schema';
import {decideRewardUnit,getRewardUnit,setRewardLumpPlan} from '../packs/rewards/service';
import {rewardActivity} from '../packs/rewards/team-review';
import {deskSummary} from '../app/rewards/[unitId]/desk/desk-model';
import {closeAll,migrateTestDb,owner} from './harness';
import {buildRewardDeskV42Fixture,type RewardDeskFixture,type RewardDeskKey} from './helpers/reward-desk-v42-fixture';

let f:RewardDeskFixture;
const revision=async(key:RewardDeskKey)=>(await getRewardUnit(f.admin,f.units[key].id)).unit.revision;
const changes=async(key:RewardDeskKey)=>owner.db.execute<{area:string;action:string;reason:string;actor_id:string;company_ids:string[];summary:{lines:{key:string;label:string;before:string;after:string}[]}}>(
 sql`select area,action,reason,actor_id,company_ids,summary from reward_config_change where item_id=${f.units[key].id}::uuid and action='lump-plan' order by at,id`);
const events=async(key:RewardDeskKey)=>owner.db.select().from(schema.domainEvent).where(and(eq(schema.domainEvent.aggregateId,f.units[key].id),eq(schema.domainEvent.eventType,'reward-unit.lump-plan-updated'))).orderBy(desc(schema.domainEvent.occurredAt));

beforeAll(async()=>{await migrateTestDb();f=await buildRewardDeskV42Fixture();},300_000);
afterAll(async()=>{await closeAll();});

describe('251eb59b rev 2: switching a plan\'s lump sum',()=>{
 it('tells each viewer whether they may switch, from the review read itself',async()=>{
  expect(deskSummary(await getRewardUnit(f.who.gr,f.units.A.id)).canSwitchLumpPlans).toBe(true);
  expect(deskSummary(await getRewardUnit(f.who.ctro,f.units.A.id)).canSwitchLumpPlans).toBe(true);
  expect(deskSummary(await getRewardUnit(f.who.ceoA,f.units.A.id)).canSwitchLumpPlans).toBe(false);
  expect(deskSummary(await getRewardUnit(f.who.buCeo,f.units.B.id)).canSwitchLumpPlans).toBe(false);
  // Approved for payroll: nobody switches any more.
  expect(deskSummary(await getRewardUnit(f.who.gr,f.units.C.id)).canSwitchLumpPlans).toBe(false);
  expect(deskSummary(await getRewardUnit(f.who.gr,f.units.A.id)).lumpPlans).toEqual({standard:true,h:true});
 },120_000);

 it('refuses the Company CEO and the BU CEO, an approved review, a stale revision and bad input, and changes nothing',async()=>{
  await expect(setRewardLumpPlan(f.who.ceoA,f.units.A.id,await revision('A'),{plan:'h',on:false})).rejects.toThrow(/Only Group Rewards, the CTRO or HR Admin/);
  await expect(setRewardLumpPlan(f.who.buCeo,f.units.B.id,await revision('B'),{plan:'h',on:false})).rejects.toThrow(/Only Group Rewards, the CTRO or HR Admin/);
  await expect(setRewardLumpPlan(f.who.gr,f.units.C.id,await revision('C'),{plan:'h',on:false})).rejects.toThrow(/until the review is approved/);
  await expect(setRewardLumpPlan(f.who.gr,f.units.A.id,(await revision('A'))-1,{plan:'h',on:false})).rejects.toThrow(/changed in another session/);
  await expect(setRewardLumpPlan(f.who.gr,f.units.A.id,await revision('A'),{plan:'ec',on:false} as never)).rejects.toThrow();
  await expect(setRewardLumpPlan(f.who.gr,f.units.A.id,await revision('A'),{plan:'h',on:'off'} as never)).rejects.toThrow();
  for(const key of ['A','B','C'] as const){expect(await changes(key)).toHaveLength(0);expect(await events(key)).toHaveLength(0);}
  expect((await getRewardUnit(f.admin,f.units.A.id)).unit.policy.lumpPlans).toBeUndefined();
 },120_000);

 it('switches a plan off and on again for Group Rewards, recording who, when, which plan and on or off',async()=>{
  const before=await revision('A');
  expect(await setRewardLumpPlan(f.who.gr,f.units.A.id,before,{plan:'h',on:false})).toEqual({changed:true,revision:before+1});
  let v=await getRewardUnit(f.admin,f.units.A.id);
  expect(v.unit.revision).toBe(before+1);expect(v.unit.policy.lumpPlans).toEqual({h:false});
  expect(deskSummary(v).lumpPlans).toEqual({standard:true,h:false});
  // The review's figures follow the switch: nobody on JG H qualifies for a lump sum.
  expect(v.rows.filter(row=>row.plan==='h').every(row=>!row.lumpEligible&&row.lumpCents===0)).toBe(true);
  // Switching to the state it already has changes nothing.
  expect(await setRewardLumpPlan(f.who.gr,f.units.A.id,before+1,{plan:'h',on:false})).toEqual({changed:false,revision:before+1});
  expect(await setRewardLumpPlan(f.who.gr,f.units.A.id,before+1,{plan:'h',on:true})).toEqual({changed:true,revision:before+2});
  v=await getRewardUnit(f.admin,f.units.A.id);expect(v.unit.policy.lumpPlans).toEqual({h:true});
  const rows=await changes('A');
  expect(rows.map(row=>[row.area,row.action,row.reason,row.actor_id,row.summary.lines])).toEqual([
   ['plan','lump-plan','JG H plan lump sum switched off.',f.who.gr.userId,[{key:'lump.h',label:'Lump sum · JG H plan',before:'On',after:'Off'}]],
   ['plan','lump-plan','JG H plan lump sum switched on.',f.who.gr.userId,[{key:'lump.h',label:'Lump sum · JG H plan',before:'Off',after:'On'}]],
  ]);
  expect(rows[0].company_ids).toEqual([f.units.A.companyId]);
  expect((await events('A')).map(e=>e.payload)).toEqual([
   expect.objectContaining({plan:'h',before:false,after:true,revision:before+2,stage:'draft'}),expect.objectContaining({plan:'h',before:true,after:false,revision:before+1,stage:'draft'}),
  ]);
  // Activity › Configuration shows the switch to Group Rewards with the plan and the before / after.
  const activity=await rewardActivity(f.who.gr,{kind:'configuration'});
  const lines=activity.rows.filter(row=>row.subjectName?.startsWith('Lump sum ·')).map(row=>row.config?.lines);
  expect(lines).toContainEqual([{label:'Lump sum · JG H plan',before:'On',after:'Off'}]);
  expect(lines).toContainEqual([{label:'Lump sum · JG H plan',before:'Off',after:'On'}]);
 },120_000);

 it('lets the CTRO switch after submission and re-pins the submitted inputs so the BU CEO can still approve',async()=>{
  const before=await revision('B');
  await setRewardLumpPlan(f.who.ctro,f.units.B.id,before,{plan:'standard',on:false});
  const v=await getRewardUnit(f.admin,f.units.B.id);
  expect(v.unit.status).toBe('bg');expect(v.unit.policy.lumpPlans).toEqual({standard:false});
  const [row]=await changes('B');
  expect(row).toMatchObject({action:'lump-plan',actor_id:f.who.ctro.userId,reason:'Standard plan lump sum switched off.'});
  expect(await decideRewardUnit(f.who.buCeo,f.units.B.id,await revision('B'),'approve','Fictional reason recorded for the lump-sum plan check')).toBe('gr');
 },120_000);
});
