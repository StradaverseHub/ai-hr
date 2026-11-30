'use server';
/** Board 5cbc73b6 — save the branch ratings of one branch-factor review (Group Rewards, the review's governance inputs,
 * with a reason). Keeps the app frame (ADR 0181). */
import {redirect} from 'next/navigation';
import {getTranslations} from 'next-intl/server';
import {getBrowserCommandSession} from '@/lib/session';
import {requestsClientNavigation,type ActionNavigation} from '@/lib/action-navigation';
import {saveRewardBranchRatings,RewardError} from '@/packs/rewards/service';

export async function saveBranchRatingsAction(data:FormData):Promise<ActionNavigation>{
 const unitId=String(data.get('unitId')??''),href=(extra:Record<string,string>)=>`/admin/rewards/matrices/branch-ratings?${new URLSearchParams({unit:unitId,...extra})}`;
 const go=(to:string):ActionNavigation=>{if(requestsClientNavigation(data))return{navigate:to};redirect(to);};
 const t=await getTranslations('rewardMatrices');
 const ratings=Object.fromEntries([...data.entries()].filter(([k])=>k.startsWith('branch.')).map(([k,v])=>[k.slice(7),String(v)]));
 try{await saveRewardBranchRatings(await getBrowserCommandSession(),unitId,Number(data.get('revision')),ratings,String(data.get('reason')??''));}
 catch(error){if(!(error instanceof RewardError))console.error('Branch ratings save failed',error);return go(href({error:error instanceof RewardError?error.message:t('errors.failed')}));}
 return go(href({toast:t('toast.saved')}));
}
