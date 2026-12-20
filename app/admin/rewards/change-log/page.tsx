import {redirect} from 'next/navigation';
import {rewardChangeLogRedirect} from '@/packs/rewards/team-review-model';
import type {ChangeLogParams} from './filters';

/** Board f156ce40 / efe64e48: the Rewards change log is part of Reward Desk › Activity, which lists every configuration and
 * access change (with the same row visibility) beside the review decisions. Old links keep their filters. */
export default async function Page({searchParams}:{searchParams:Promise<ChangeLogParams>}){
 redirect(rewardChangeLogRedirect(await searchParams));
}
