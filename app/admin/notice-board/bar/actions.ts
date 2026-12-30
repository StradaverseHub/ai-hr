'use server';

import { revalidatePath } from 'next/cache';
import { notFound, redirect } from 'next/navigation';
import { withTenant } from '@/db/client';
import type { SessionContext, Tx } from '@/db/client';
import { getSession } from '@/lib/session';
import { loadAccess } from '@/packs/performance/onehr/access-store';
import { checkAnnouncement, checkClosureNotice } from '@/packs/performance/onehr/notice-bar';
import { endBar, loadBar, saveBar, type BarWrite } from '@/packs/performance/onehr/notice-bar-store';
import { storedTextRefusal } from '@/packs/performance/onehr/source-screen';

const PAGE = '/admin/notice-board/bar';
const STALE = 'This page was out of date. Check it and try again.';
const OVERLAP = 'Another notice is posted for that time. Change or cancel that one first.';

/** Runs one change for the super admin alone; a string back is the reason it was refused. */
async function change(run: (tx: Tx, session: SessionContext) => Promise<string | null>): Promise<never> {
  const session = await getSession();
  if (!session) notFound();
  let refused: string | null;
  try {
    refused = await withTenant(session, async (tx) => {
      if (!(await loadAccess(tx, session)).isSuper) notFound();
      return run(tx, session);
    });
  } catch (error) {
    const cause = (error as { cause?: { message?: string } }).cause?.message ?? (error as Error).message;
    if (!cause?.includes('onehr_bar.overlap')) throw error;
    refused = OVERLAP;
  }
  revalidatePath('/', 'layout');
  redirect(refused ? `${PAGE}?error=${encodeURIComponent(refused)}` : PAGE);
}

export async function saveOneHrBar(form: FormData): Promise<void> {
  const text = (name: string) => String(form.get(name) ?? '');
  const id = text('id') || null;
  const seen = Number(text('seen')) || 0;
  await change(async (tx, session) => {
    const now = new Date();
    let write: BarWrite;
    if (text('bar') === 'work') {
      const others = (await loadBar(tx, true)).notices.filter((n) => n.id !== id);
      const checked = checkClosureNotice({
        kind: text('kind'), date: text('date'), time: text('time'),
        downtimeMinutes: Number(text('downtime')), closes: form.get('closes') === '1',
      }, others, now);
      if (!checked.ok) return checked.error;
      write = { bar: 'work', notice: checked.value };
    } else {
      const checked = checkAnnouncement({
        headline: text('headline'), message: text('message'),
        startDate: text('startDate'), startTime: text('startTime'), endDate: text('endDate'), endTime: text('endTime'),
        everyone: text('audience') === 'everyone',
        roles: form.getAll('roles').map(String), places: form.getAll('places').map(String),
      }, now);
      if (!checked.ok) return checked.error;
      if (storedTextRefusal(checked.value.headline) || storedTextRefusal(checked.value.message))
        return 'Those words cannot be saved. Reword the headline or message.';
      write = { bar: 'announce', announcement: checked.value };
    }
    return (await saveBar(tx, session, id, seen, write)) ? null : STALE;
  });
}

export async function endOneHrBar(form: FormData): Promise<void> {
  const id = String(form.get('id') ?? '');
  const seen = Number(form.get('seen')) || 0;
  await change(async (tx, session) => ((await endBar(tx, session, id, seen)) ? null : STALE));
}
