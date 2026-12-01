import {getTranslations} from 'next-intl/server';
import {scopedSession,getScopeIds} from '@/lib/scope';
import {requireModule} from '@/lib/authz';
import {rewardVisibleCompanies} from '@/packs/rewards/access-policy';
import {rewardOffcycleDashboard} from '@/packs/rewards/service';
import {PageHeader} from '@/components/ui';
import {RewardsOffcycleDashboard} from '../offcycle-dashboard';

/** Board f25224d0 / efe64e48: the Reward Desk Off-Cycle menu line. Until the v42 Off-Cycle page (reviews list, new mid-year
 * recommendation, new ad hoc request) is built in its stage, it opens the existing off-cycle view: each company's balance,
 * the viewer's requests and the raise actions, with the same reader and visibility. */
export default async function RewardOffcyclePage(){
 await requireModule('rewards');const {s}=await scopedSession();
 const companies=await rewardVisibleCompanies(s),allowedIds=companies.map(c=>c.id),scopeIds=companies.some(c=>c.wholeGroup)?allowedIds:await getScopeIds(allowedIds);
 const [value,nav]=await Promise.all([rewardOffcycleDashboard(s,scopeIds),getTranslations('nav')]);
 return <div className="w-full space-y-5"><PageHeader title={nav('rewardDeskOffCycle')} description={nav('rewardDeskOffCycleSubtitle')}/>
  <RewardsOffcycleDashboard value={value}/></div>;
}
