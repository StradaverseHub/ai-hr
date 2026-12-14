import Link from 'next/link';
import {getTranslations} from 'next-intl/server';
import {Card} from '@/components/ui';

/** Board 5932fc04 rev 2: the Data check when no annual review is running for the viewer (every review withdrawn, or none
 *  created yet). The Data check is built from the running reviews, so it says so and links to Review Plans, where the
 *  year's annual reviews are created; the link is shown to the Data check's actors (Cycle readiness). */
export async function NoReviewCheck({year,canCreate}:{year:number;canCreate:boolean}){
 const t=await getTranslations('rewardDataCentre');
 return<Card className="space-y-2 p-5">
  <h2 className="font-semibold">{t('noReview.title',{year})}</h2>
  <p className="text-sm text-muted-foreground">{t('noReview.body')}</p>
  {canCreate&&<Link href={`/admin/rewards/review-plans?year=${year}`} className="inline-flex text-sm font-semibold text-primary hover:underline">{t('noReview.create',{year})} ›</Link>}
 </Card>;
}
