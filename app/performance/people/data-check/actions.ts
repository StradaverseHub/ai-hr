'use server';
/** Clear panels. Who may, and which places, are decided in the service. */
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { requireOnehrAdminAccess } from '@/lib/authz';
import { getSession } from '@/lib/session';
import { publicErrorMessage } from '@/lib/public-error';
import * as perf from '@/packs/performance/service';

export async function clearPanels(form: FormData) {
  await requireOnehrAdminAccess();
  const t = await getTranslations('onehr.dataCheck');
  let to: string;
  try {
    const cleared = await perf.clearEmptyPanelPlaces(await getSession(), String(form.get('shown') ?? ''), t('clearReason'));
    revalidatePath('/performance/people/data-check');
    to = `?cleared=${cleared}`;
  } catch (error) {
    to = `?error=${encodeURIComponent(publicErrorMessage(error))}`;
  }
  redirect(`/performance/people/data-check${to}`);
}
