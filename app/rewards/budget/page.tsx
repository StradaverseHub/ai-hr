import {getTranslations} from 'next-intl/server';
import {scopedSession,getScopeIds} from '@/lib/scope';
import {requireModule} from '@/lib/authz';
import {rewardVisibleCompanies} from '@/packs/rewards/access-policy';
import {rewardDashboard,getRewardDashboardPreference} from '@/packs/rewards/service';
import {PageHeader} from '@/components/ui';
import {RewardsDashboard} from '../dashboard';

/** Board f25224d0 / efe64e48: Reward Desk Budget, opened from Quick actions (Ctrl/Cmd + K), never a menu line. Until the
 * v42 Budget page is built (the Analytics and Budget stage) it shows the year-end pool and bonus budget figures that the
 * earlier landing page carried, with the same reader, filters and visibility. */
export default async function RewardBudgetPage(){
 await requireModule('rewards');const {s}=await scopedSession();
 const companies=await rewardVisibleCompanies(s),allowedIds=companies.map(c=>c.id),scopeIds=companies.some(c=>c.wholeGroup)?allowedIds:await getScopeIds(allowedIds);
 const [preference,nav]=await Promise.all([getRewardDashboardPreference(s),getTranslations('nav')]);
 const value=await rewardDashboard(s,scopeIds,preference);
 return <div className="w-full space-y-5"><PageHeader title={nav('rewardDeskBudget')} description={nav('rewardDeskBudgetSubtitle')}/>
  <RewardsDashboard value={value}/></div>;
}
