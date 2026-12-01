import {redirect} from 'next/navigation';

/** Board ab2ec873 (Reward Desk v42): the Review Set-up list became Cycle readiness, one checklist for the cycle. Old links
 *  and bookmarks open Cycle readiness, which decides who may see it (Group Rewards; everyone else is refused there). Each
 *  company's own set-up page (/admin/rewards/review-setup/[unitId]) still opens from that company's form. */
export default async function ReviewSetupRedirect(){
 redirect('/admin/rewards/cycle-readiness');
}
