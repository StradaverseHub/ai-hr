'use server';
/** Email screen actions. The email service re-checks the super admin on every write; nothing here sends. */
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { withTenant } from '@/db/client';
import { getSession } from '@/lib/session';
import { saveCopyManager, saveEmailWaves, saveProgressSchedule } from '@/packs/performance/onehr/email-schedule';
import { cancelQueued, saveEmailWords, setEmailSwitch } from '@/packs/performance/onehr/email-service';

const PATH = '/performance/emails';
/** The signed-in session, which must be a person's: writes record who made them. */
async function actor() {
  const s = await getSession();
  const userId = s.userId;
  if (!userId) throw new Error('Sign in to change the email settings.');
  return { s, userId };
}
const kindOf = (form: FormData) => z.string().min(1).max(60).parse(form.get('kind'));

export async function setEmailSwitchAction(form: FormData) {
  const { s, userId } = await actor();
  await withTenant(s, (tx) => setEmailSwitch(tx, s.tenantId, userId, kindOf(form), form.get('on') === '1'));
  revalidatePath(PATH);
}

export async function saveCopyManagerAction(input: { on: boolean; was: boolean }): Promise<{ done: true } | { error: string }> {
  const parsed = z.object({ on: z.boolean(), was: z.boolean() }).parse(input);
  try {
    const { s } = await actor();
    await withTenant(s, (tx) => saveCopyManager(tx, s, parsed.on, parsed.was));
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'That did not save.' };
  }
  revalidatePath(PATH);
  return { done: true };
}

export async function saveEmailWordsAction(form: FormData) {
  const { s, userId } = await actor();
  const kind = kindOf(form);
  const errors = await withTenant(s, (tx) => saveEmailWords(tx, s.tenantId, userId, kind, Object.fromEntries(form)));
  revalidatePath(PATH);
  redirect(`${PATH}?${new URLSearchParams({ kind, ...(errors.length ? { error: errors.join(' ') } : { saved: '1' }) })}`);
}

async function saveWith(save: typeof saveEmailWaves, form: FormData) {
  const { s, userId } = await actor();
  const error = await withTenant(s, (tx) => save(tx, s.tenantId, userId, Object.fromEntries(form)));
  revalidatePath(PATH);
  redirect(`${PATH}?${new URLSearchParams(error ? { error } : { saved: '1' })}`);
}
export async function saveEmailWavesAction(form: FormData) {
  await saveWith(saveEmailWaves, form);
}
export async function saveProgressScheduleAction(form: FormData) {
  await saveWith(saveProgressSchedule, form);
}

export async function cancelQueuedAction(form: FormData) {
  const s = await getSession();
  await withTenant(s, (tx) => cancelQueued(tx, s.tenantId, z.string().uuid().parse(form.get('id'))));
  revalidatePath(PATH);
}
