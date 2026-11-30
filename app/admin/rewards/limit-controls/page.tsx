import {redirect} from 'next/navigation';

/** Board ce856fee: Limit Controls is replaced by Reward Desk › Configuration › Budgets & limits (v42). Old links and
 * bookmarks open the new page for the same reward year. Budget-limit exemptions moved to Configuration › Exemptions. */
export default async function LimitControlsRedirect({searchParams}:{searchParams:Promise<{year?:string}>}){
 const p=await searchParams,year=Number(p.year);
 redirect(Number.isInteger(year)&&year>=2000&&year<=2200?`/admin/rewards/budgets-limits?year=${year}`:'/admin/rewards/budgets-limits');
}
