import {sql} from 'drizzle-orm';
import {owner} from './harness';
import {approvedRewardFixtures} from '../scripts/fixtures/reward-approved';
import {keepCarriedRewardsAdmin} from './helpers/rewards-owner';

const fixtures=approvedRewardFixtures(owner);
export const {setupChecker,setupGrades,setupCompanyStructureFixture,confirmFixturePat,setupRewardLibrariesFixture,ensureFixtureWholeGroupGroupRewards}=fixtures;
/** Board 6b85f06a (8610): Security Center roles give no Rewards access. A fixture acting as a Security Center
 * administrator acts as the HR Admin (Rewards) the 8610 carry-over would have kept (test/helpers/rewards-owner.ts). */
export async function createApprovedRewardPlan(...args:Parameters<typeof fixtures.createApprovedRewardPlan>){
 await keepCarriedRewardsAdmin(args[0]);
 return fixtures.createApprovedRewardPlan(...args);
}
/** New review admission tests use the real application default and must complete checked preparation. */
export async function createPreparingRewardUnit(...args:Parameters<typeof fixtures.createApprovedRewardUnit>){
 await keepCarriedRewardsAdmin(args[0]);
 return fixtures.createApprovedRewardUnit(...args);
}
/** Existing Rewards regressions exercise the explicitly retained historical workflow. Only the test
 * owner may give these fixtures the legacy-unrecorded marker. Production creation remains checked. */
export async function createApprovedRewardUnit(...args:Parameters<typeof fixtures.createApprovedRewardUnit>){
 await keepCarriedRewardsAdmin(args[0]);
 const id=await fixtures.createApprovedRewardUnit(...args);
 await owner.db.execute(sql`update public.reward_unit set preparation_required=false where id=${id}::uuid and tenant_id=${args[0].tenantId}::uuid`);
 return id;
}
