import {redirect} from 'next/navigation';
import {RewardLibraryPage} from '../libraries/page-content';
/** Board e19d105a — a plain link opens the new Data Centre salary structure; the library versions, copy, compare and
 *  reconciliation views stay here (any other parameter, or view=versions). */
export default async function Page({searchParams}:{searchParams:Promise<{year?:string;version?:string;copy?:string;compare?:string;error?:string;next?:string;legacy?:string;view?:string}>}){
 const p=await searchParams;
 if(!Object.keys(p).some(key=>key!=='year'))redirect(`/admin/rewards/data-centre?${new URLSearchParams({tab:'up',panel:'structure'})}#dc-structure`);
 const {view:_view,...params}=p;
 return <RewardLibraryPage kind="salary" params={params}/>;
}
