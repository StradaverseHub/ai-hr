import {notFound,redirect} from 'next/navigation';
import {requireModule} from '@/lib/authz';
import {scopedSession} from '@/lib/scope';
import {rewardDataCheckUnitTarget} from '@/packs/rewards/data-check';

/** Board e19d105a — the per-review Data check is replaced by the cycle-wide Data check in Data Centre; an old link opens
 *  it on the review's cycle and company (efe64e48 page map). */
export default async function RewardsDataCheckPage({params}:{params:Promise<{unitId:string}>}){
 await requireModule('rewards');
 const {s}=await scopedSession(),{unitId}=await params;
 const target=await rewardDataCheckUnitTarget(s,unitId);
 if(!target)notFound();
 redirect(`/admin/rewards/data-centre?${new URLSearchParams({tab:'check',cycle:target.cycleId,company:target.companyId})}`);
}
