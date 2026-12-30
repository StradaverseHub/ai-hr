'use server';

import { revalidatePath } from 'next/cache';
import { withTenant } from '@/db/client';
import { getSession } from '@/lib/session';
import { hideBar, loadBar } from '@/packs/performance/onehr/notice-bar-store';
import { mayHideNotice } from '@/packs/performance/onehr/notice-bar';

/** "Got it": closes a planned-work notice for this person only, while it may still be closed. */
export async function hideOneHrNotice(form: FormData): Promise<void> {
  const session = await getSession();
  if (!session) return;
  const id = String(form.get('id') ?? '');
  await withTenant(session, async (tx) => {
    const notice = (await loadBar(tx)).notices.find((n) => n.id === id);
    if (notice && mayHideNotice(notice, new Date())) await hideBar(tx, id);
  });
  revalidatePath('/', 'layout');
}
