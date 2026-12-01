import Link from 'next/link';
import {notFound,redirect} from 'next/navigation';
import {getTranslations} from 'next-intl/server';
import {scopedSession} from '@/lib/scope';
import {requireModule} from '@/lib/authz';
import {PageHeader} from '@/components/ui';
import {rewardHistoryUploadCompanies,latestRewardPersonHistoryImport} from '@/packs/rewards/service';
import {RewardHistoryUploadEditor} from './upload-editor';

/** Board e19d105a — the history upload for years before AIHR now lives in Data Centre › Data sets (Ratings and reward
 *  history); a plain link opens it there. ?view=page keeps this page for a company-level uploader. */
export default async function RewardHistoryUploadPage({searchParams}:{searchParams:Promise<{view?:string}>}){
 if((await searchParams).view!=='page')redirect('/admin/rewards/data-centre?tab=up&panel=history#dc-ratings');
 await requireModule('rewards');const{s}=await scopedSession(),companies=await rewardHistoryUploadCompanies(s);
 if(!companies.length)notFound();const t=await getTranslations('rewardsPersonHistoryUpload');
 return <div className="space-y-5">
  <Link href="/rewards" className="text-sm text-primary underline underline-offset-4">{t('back')}</Link>
  <PageHeader title={t('title')} description={t('description')}/>
  <RewardHistoryUploadEditor companies={companies} initialProgress={await latestRewardPersonHistoryImport(s)}/>
 </div>;
}
