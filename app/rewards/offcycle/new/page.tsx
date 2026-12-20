import {redirect} from 'next/navigation';

/** Board 606b13aa: the raise sheet opens in place on Off-Cycle; the earlier "choose a review" page sends people there. */
export default async function NewOffcycleRequestPage({searchParams}:{searchParams:Promise<{kind?:string}>}){
 const sp=await searchParams;
 redirect(`/rewards/offcycle?new=${sp.kind==='midyear'?'midyear':'adhoc'}`);
}
