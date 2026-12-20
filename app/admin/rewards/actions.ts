'use server';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { getSession } from '@/lib/session';
import { publicErrorMessage } from '@/lib/public-error';
import { cancelRewardReview, restoreRewardReview } from '@/packs/rewards/service';

const str = (f: FormData, key: string) => String(f.get(key) ?? '').trim();

/** 62e743ed, 6ea6a6fc: cancel a review before Approved, or (intent=restore) restore a cancelled one, with a written
 *  reason. cancelRewardReview / restoreRewardReview decide; this only relays. An error goes back where the action was
 *  offered (the review's header, Approvals, or Archived reviews). */
export async function cancelRewardAction(f: FormData) {
  const restore = str(f, 'intent') === 'restore', unitId = str(f, 'unitId'), from = restore ? 'archived' : str(f, 'from');
  const back = from === 'review' && /^[0-9a-f-]{36}$/i.test(unitId) ? `/rewards/${unitId}?` : from === 'archived' ? '/rewards/approvals?view=archived&' : '/rewards/approvals?view=list&';
  try { await (restore ? restoreRewardReview : cancelRewardReview)(await getSession(), unitId, Number(str(f, 'revision')), str(f, 'reason')); }
  catch (error) { redirect(`${back}error=${encodeURIComponent(publicErrorMessage(error))}`); }
  revalidatePath('/rewards', 'layout'); revalidatePath('/admin/rewards', 'layout'); redirect(`/rewards/approvals?view=archived&${restore ? 'restored' : 'cancelled'}=1`);
}
