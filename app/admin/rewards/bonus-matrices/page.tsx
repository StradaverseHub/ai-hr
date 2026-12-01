import {redirect} from 'next/navigation';
import {RewardLibraryPage} from '../libraries/page-content';
/** Board 5cbc73b6 — a plain link opens the new Matrices page; the library versions, copy, compare and
 *  reconciliation views stay here (any other parameter, or view=versions). */
export default async function Page({searchParams}:{searchParams:Promise<{year?:string;version?:string;copy?:string;compare?:string;error?:string;next?:string;legacy?:string;view?:string}>}){
 const p=await searchParams;
 if(!Object.keys(p).some(key=>key!=='year'))redirect(`/admin/rewards/matrices${p.year?`?year=${encodeURIComponent(p.year)}`:''}`);
 const {view:_view,...params}=p;
 return <RewardLibraryPage kind="bonus" params={params}/>;
}
