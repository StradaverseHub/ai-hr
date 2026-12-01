/** Board ab2ec873 (Reward Desk v42 menu): Off-Cycle, Activity, Data Centre, Eligibility & dates and Budget follow their own
 * rows in Reward Desk › Access, on the real database and the fictional seven-user group of
 * test/helpers/reward-desk-v42-fixture.ts.
 *  - with the default rows every v42 seat keeps what it had (the PBP keeps its Data check, CTRO and the Executive Chairman
 *    keep reading Eligibility & dates);
 *  - a row switched to "—" for a role removes the menu line and the page list entry (the page guard) and the page's own
 *    read refuses, in the statement it already runs: Off-Cycle and Budget answer "not allowed", Activity "not allowed",
 *    Data Centre nothing, Eligibility & dates "not allowed" while Organisation & route stays open, and a save from
 *    Eligibility & dates is refused;
 *  - a row narrows only the roles it governs: Group Rewards' rows leave the PBP, CTRO, Company CEO and Payroll unchanged.
 * Saved cells are written as the owner (the grid's own commands are covered by test/rewards-role-permission-grid-db.test.ts).
 * All names are invented. */
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {sql} from 'drizzle-orm';
import type {SessionContext} from '../db/client';
import {rewardMenuDestinations,rewardNavigation} from '../packs/rewards/access-policy';
import {rewardOffcycleDesk} from '../packs/rewards/offcycle-desk';
import {rewardActivity,rewardApprovalsV42} from '../packs/rewards/team-review';
import {rewardCycleDataCheck} from '../packs/rewards/data-check';
import {RewardOrgError,rewardCycleSettingsDefaults,rewardOrganisation,saveRewardCycleSettings} from '../packs/rewards/organisation';
import {rewardBudget} from '../packs/rewards/budget';
import {closeAll,migrateTestDb,owner} from './harness';
import {buildRewardDeskV42Fixture,type RewardDeskFixture} from './helpers/reward-desk-v42-fixture';

let f:RewardDeskFixture,companies:string[];
beforeAll(async()=>{await migrateTestDb();f=await buildRewardDeskV42Fixture();companies=Object.values(f.units).map(u=>u.companyId);},600_000);
afterAll(closeAll);

const narrow=async(role:string,capabilities:string[])=>{
 for(const capability of capabilities)await owner.db.execute(sql`insert into reward_role_permission(tenant_id,role,capability,level,allowed,changed_by,reason)
  values(${f.b.tenantId}::uuid,${role},${capability},'none',false,${f.admin.userId!}::uuid,'Fictional narrowing for the Reward Desk menu rows check')`);
};
const PAGES=['/rewards/offcycle','/rewards/activity','/admin/rewards/data-centre','/admin/rewards/eligibility','/rewards/budget'] as const;
async function pages(ctx:SessionContext){
 const [nav,menu,offcycle,activity,dataCheck,eligibility,organisation,budget]=await Promise.all([rewardNavigation(ctx),rewardMenuDestinations(ctx),
  rewardOffcycleDesk(ctx,companies),rewardActivity(ctx,{}),rewardCycleDataCheck(ctx),rewardOrganisation(ctx,null,'eligibility'),rewardOrganisation(ctx,null),
  rewardBudget(ctx,companies)]);
 return {nav,menu,read:{offcycle:offcycle.allowed,activity:activity.allowed,dataCentre:dataCheck!==null,eligibility:eligibility.allowed,organisation:organisation.allowed,budget:budget.allowed}};
}

describe('Reward Desk pages follow their Access rows (board ab2ec873)',()=>{
 it('keeps every seat on its pages with the default rows',async()=>{
  const gr=await pages(f.who.gr);
  for(const href of PAGES)expect(gr.nav,href).toContain(href);
  for(const href of ['/rewards/offcycle','/rewards/activity','/admin/rewards/data-centre','/admin/rewards/eligibility','/rewards/budget','/rewards/history-upload'])expect(gr.menu,href).toContain(href);
  expect(gr.read).toEqual({offcycle:true,activity:true,dataCentre:true,eligibility:true,organisation:true,budget:true});
  // The PBP: Off-Cycle, Activity, Budget and its Data check (its seat), no Eligibility & dates.
  const pbp=await pages(f.who.pbp);
  expect(pbp.read).toEqual({offcycle:true,activity:true,dataCentre:true,eligibility:false,organisation:false,budget:true});
  // CTRO reads Organisation & route and Eligibility & dates.
  const ctro=await pages(f.who.ctro);
  expect(ctro.read).toMatchObject({offcycle:true,activity:true,eligibility:true,organisation:true,budget:true});
  // Company CEO: Off-Cycle only of the five.
  const ceo=await pages(f.who.ceoA);
  expect(ceo.read).toEqual({offcycle:true,activity:false,dataCentre:false,eligibility:false,organisation:false,budget:false});
  expect(ceo.nav).toContain('/rewards/offcycle');expect(ceo.nav).not.toContain('/rewards/budget');
  const payroll=await pages(f.who.payroll);
  expect(payroll.read.activity).toBe(true);expect(payroll.read.budget).toBe(false);
  expect((await rewardApprovalsV42(f.who.gr,companies)).promotions).toBe(true);
  expect((await rewardApprovalsV42(f.who.ceoA,companies)).promotions).toBe(false);
 },300_000);

 it('removes the lines and refuses the pages when Group Rewards\' rows are switched off, leaving other roles unchanged',async()=>{
  await narrow('gr',['offcycle.view','activity.view','datacentre.view','eligibility.manage','budget.view']);
  const gr=await pages(f.who.gr);
  for(const href of [...PAGES,'/rewards/history-upload'])expect(gr.menu,href).not.toContain(href);
  for(const href of PAGES)expect(gr.nav,href).not.toContain(href);
  expect(gr.nav).toContain('/admin/rewards/organisation');expect(gr.menu).toContain('/admin/rewards/organisation');
  expect(gr.read).toEqual({offcycle:false,activity:false,dataCentre:false,eligibility:false,organisation:true,budget:false});
  // A save from Eligibility & dates is refused by the same row (nothing written).
  const org=(await rewardOrganisation(f.who.gr,null)).value!,d=rewardCycleSettingsDefaults(org.cycle.year);
  // Valid settings (as test/reward-organisation-eligibility-db.test.ts saves them), so only the row can refuse.
  const settings={...org.settings,due:d.due,caseDecisionBy:d.caseDecisionBy,offcycleBlockedFrom:d.offcycleBlockedFrom,offcycleBlockedTo:d.offcycleBlockedTo};
  const error=await saveRewardCycleSettings(f.who.gr,{cycleId:org.cycle.id,expectedRevision:org.revision,settings,source:'dates'}).then(()=>null,e=>e);
  expect(error).toBeInstanceOf(RewardOrgError);expect((error as RewardOrgError).code).toBe('forbidden');
  expect((await rewardOrganisation(f.who.gr,null)).value!.revision).toBe(org.revision);
  // Rows governed by other roles are untouched: the PBP keeps its Data check and Budget, CTRO Eligibility & dates.
  expect((await pages(f.who.pbp)).read).toMatchObject({dataCentre:true,budget:true,offcycle:true,activity:true});
  expect((await pages(f.who.ctro)).read).toMatchObject({eligibility:true,budget:true,offcycle:true,activity:true});
  expect((await pages(f.who.ceoA)).read.offcycle).toBe(true);
 },300_000);

 it('narrows other seats through their own cells: Payroll loses Activity, the PBP Budget and Off-Cycle, the Company CEO Off-Cycle',async()=>{
  await narrow('payroll',['activity.view']);
  await narrow('pbp',['budget.view','offcycle.view']);
  await narrow('bu',['offcycle.view']);
  const payroll=await pages(f.who.payroll);
  expect(payroll.read.activity).toBe(false);expect(payroll.menu).not.toContain('/rewards/activity');
  const pbp=await pages(f.who.pbp);
  expect(pbp.read).toMatchObject({budget:false,offcycle:false,dataCentre:true,activity:true});
  expect(pbp.menu).not.toContain('/rewards/budget');expect(pbp.menu).not.toContain('/rewards/offcycle');
  const ceo=await pages(f.who.ceoA);
  expect(ceo.read.offcycle).toBe(false);expect(ceo.menu).not.toContain('/rewards/offcycle');expect(ceo.menu).toContain('/rewards/analytics');
 },300_000);
});
