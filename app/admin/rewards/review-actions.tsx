import Link from 'next/link';
import { Ban, CalendarClock, Eye, Pencil, RotateCcw, Trash2 } from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';
import { Button } from '@/components/ui';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { deleteRewardAction } from '@/app/rewards/actions';
import { cancelRewardAction } from './actions';
/** The facts the row actions read (the review list's row, or Approvals › List's row since board ab2ec873). */
type Review = { id: string; status: string; canConfigure: boolean; deletionReason: string | null; canCancel: boolean; revision: number;
  cycle: string; company: string; unit: string; cancellation: { on: string; reason: string; by: string | null } | null };
const ROUTE = ['draft', 'bg', 'gr', 'ctro', 'ec', 'approved'];
/**
 * Each row offers only what its stage allows (62e743ed); the services remain the authority. Unused draft: View,
 * Edit, Delete. Draft in use or on the approval route: View, Edit (Group Rewards' draft settings) or Edit deadlines,
 * Cancel review. Posted, rejected or cancelled: View only.
 */
export async function RewardReviewActions({ review: r }: { review: Review }) {
    const t = await getTranslations('rewardsDeletion'), tc = await getTranslations('rewardsConfig'), locale = await getLocale();
    const live = ROUTE.includes(r.status), deletable = r.status === 'draft' && !r.deletionReason;
    const subtitle = `${r.cycle} · ${r.company} / ${r.unit}`;
    const day = (iso: string) => new Intl.DateTimeFormat(locale, { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`));
    return <div className="space-y-1"><div className="flex flex-wrap items-center gap-1">
  <Button asChild variant="ghost" size="sm"><Link href={`/admin/rewards/${r.id}?mode=view`}><Eye aria-hidden className="size-4"/>{t('view')}</Link></Button>
  {live && (r.canConfigure
    ? <Button asChild variant="ghost" size="sm"><Link href={`/admin/rewards/${r.id}`}><Pencil aria-hidden className="size-4"/>{t('edit')}</Link></Button>
    : <Button asChild variant="ghost" size="sm"><Link href={`/admin/rewards/${r.id}#calendar`}><CalendarClock aria-hidden className="size-4"/>{tc('actions.editDeadlines')}</Link></Button>)}
  {deletable && <form action={deleteRewardAction}><input type="hidden" name="unitId" value={r.id}/><input type="hidden" name="revision" value={r.revision}/><input type="hidden" name="confirmation" value={r.id}/>
   <ConfirmSubmit variant="ghost" size="sm" className="text-destructive" title={t('confirmTitle')} subtitle={subtitle} description={t('confirmHelp')} reasonField={{ name: 'reason', label: tc('actions.reason'), required: true }} confirmLabel={t('delete')} confirmVariant="destructive"><Trash2 aria-hidden className="size-4"/>{t('delete')}</ConfirmSubmit>
  </form>}
  {!deletable && r.canCancel && <RewardCancelReview unitId={r.id} revision={r.revision} subtitle={subtitle}/>}
 </div>{r.cancellation && <p className="max-w-xs text-xs text-muted-foreground">{r.cancellation.by ? tc('actions.cancelledBy', { date: day(r.cancellation.on), name: r.cancellation.by, reason: r.cancellation.reason }) : tc('actions.cancelledOn', { date: day(r.cancellation.on), reason: r.cancellation.reason })}</p>}</div>;
}

/**
 * 6ea6a6fc: Cancel review with a required reason, for the review's header, Approvals and the data check of reviews whose
 * plan was removed. Shown only where cancelRewardReview's decider holds (canCancel); the service still decides. from
 * 'review' sends an error back to the review itself.
 */
export async function RewardCancelReview({ unitId, revision, subtitle, from = 'approvals', size = 'sm', variant = 'ghost' }: { unitId: string; revision: number; subtitle: string;
  from?: 'approvals' | 'review' | 'archived'; size?: 'sm' | 'default'; variant?: 'ghost' | 'outline' }) {
    const tc = await getTranslations('rewardsConfig');
    return <form action={cancelRewardAction} data-testid="reward-cancel-review"><input type="hidden" name="unitId" value={unitId}/><input type="hidden" name="revision" value={revision}/><input type="hidden" name="from" value={from}/>
   <ConfirmSubmit variant={variant} size={size} className="text-destructive" title={tc('actions.cancelTitle')} subtitle={subtitle} description={tc('actions.cancelHelp')} reasonField={{ name: 'reason', label: tc('actions.reason'), required: true }} confirmLabel={tc('actions.cancel')} cancelLabel={tc('actions.keep')} confirmVariant="destructive"><Ban aria-hidden className="size-4"/>{tc('actions.cancel')}</ConfirmSubmit>
  </form>;
}

/** 6ea6a6fc: Restore a cancelled review with a required reason (Approvals › Archived reviews). restoreRewardReview decides. */
export async function RewardRestoreReview({ unitId, revision, subtitle }: { unitId: string; revision: number; subtitle: string }) {
    const tc = await getTranslations('rewardsConfig');
    return <form action={cancelRewardAction} data-testid="reward-restore-review"><input type="hidden" name="unitId" value={unitId}/><input type="hidden" name="revision" value={revision}/><input type="hidden" name="intent" value="restore"/>
   <ConfirmSubmit variant="ghost" size="sm" title={tc('actions.restoreTitle')} subtitle={subtitle} description={tc('actions.restoreHelp')} reasonField={{ name: 'reason', label: tc('actions.reason'), required: true }} confirmLabel={tc('actions.restore')} cancelLabel={tc('actions.keepCancelled')} confirmVariant="default"><RotateCcw aria-hidden className="size-4"/>{tc('actions.restore')}</ConfirmSubmit>
  </form>;
}
