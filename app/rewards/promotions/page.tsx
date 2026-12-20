import {redirect} from 'next/navigation';

/** Board ab2ec873 (Reward Desk v42): Promotion nominations is no longer its own page. Its address opens the Promotions view
 *  of Approvals with the same company, year and page; that view refuses anyone who could not open Promotion nominations, so
 *  nothing leaks through here. */
export default async function RewardPromotionsRedirect({searchParams}:{searchParams:Promise<{company?:string;year?:string;page?:string}>}){
 const p=await searchParams;
 const keep=(value:unknown,pattern:RegExp)=>typeof value==='string'&&pattern.test(value)?value:null;
 const pairs:[string,string|null][]=[['view','promotions'],['company',keep(p.company,/^[0-9a-f-]{36}$/i)],['year',keep(p.year,/^20[0-9]{2}$/)],['page',keep(p.page,/^\d{1,5}$/)]];
 redirect(`/rewards/approvals?${new URLSearchParams(pairs.filter((pair):pair is [string,string]=>pair[1]!==null))}`);
}
