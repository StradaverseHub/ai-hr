import {redirect} from 'next/navigation';
import {rewardReviewsRedirect} from '@/packs/rewards/review-list-model';
import type {RewardReviewFilters} from '@/packs/rewards/review-list-model';

/** Board ab2ec873 (Reward Desk v42): All reviews repeated the Approvals board and is removed. Old links and bookmarks open
 *  Approvals in List view with their filters; Approvals decides what the viewer may see, so nothing leaks through here. */
export default async function RewardsAllReviewsRedirect({searchParams}:{searchParams:Promise<RewardReviewFilters&{error?:string;deleted?:string;deletionError?:string;cancelled?:string}>}){
 redirect(rewardReviewsRedirect(await searchParams));
}
