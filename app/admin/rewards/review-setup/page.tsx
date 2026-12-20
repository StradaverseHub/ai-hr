import {redirect} from 'next/navigation';

/** Board ab2ec873 (Reward Desk v42): the Review Set-up list became Cycle readiness. Board 3d3b46d4: its per-company rows
 *  are Cycle readiness › Companies, so old links and bookmarks open that tab, which decides who may see it. */
export default async function ReviewSetupRedirect(){
 redirect('/admin/rewards/cycle-readiness?tab=companies');
}
