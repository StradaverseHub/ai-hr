'use server';
/** The Grade H staff member's own page. A refusal comes back as words, so the page keeps what was typed. */
import { revalidatePath } from 'next/cache';
import { getLocale } from 'next-intl/server';
import { requireModule } from '@/lib/authz';
import { publicErrorMessage } from '@/lib/public-error';
import { scopedSession } from '@/lib/scope';
import {
  acknowledgeGradehSelf, askGradehSelf, gradehSelfAckSchema, gradehSelfPreviewSchema, gradehSelfSaveSchema, previewGradehSelf, saveGradehSelf,
} from '@/packs/performance/onehr/gradeh-self-service';

type Said = { error?: string };
async function run(work: (s: Awaited<ReturnType<typeof scopedSession>>['s']) => Promise<void>): Promise<Said> {
  await requireModule('performance');
  const { s } = await scopedSession();
  try {
    await work(s);
    return {};
  } catch (error) {
    return { error: publicErrorMessage(error) };
  }
}

export async function saveGradehSelfAction(input: unknown): Promise<Said> {
  const parsed = gradehSelfSaveSchema.safeParse(input);
  if (!parsed.success) return { error: 'Not saved.' };
  const said = await run((s) => saveGradehSelf(s, parsed.data));
  // A draft redraws nothing: the page holds what was typed.
  if (!said.error && parsed.data.send) revalidatePath('/me/performance', 'layout');
  return said;
}

export async function previewGradehSelfAction(input: unknown) {
  await requireModule('performance');
  const { s } = await scopedSession();
  const parsed = gradehSelfPreviewSchema.safeParse(input);
  // A figure half typed is not an error yet: the figure simply does not show.
  return parsed.success ? previewGradehSelf(s, parsed.data).catch(() => null) : null;
}

export async function ackGradehSelfAction(input: unknown): Promise<Said> {
  const parsed = gradehSelfAckSchema.safeParse(input);
  if (!parsed.success) return { error: 'Not recorded.' };
  const said = await run((s) => acknowledgeGradehSelf(s, parsed.data));
  if (!said.error) revalidatePath('/me/performance', 'layout');
  return said;
}

export async function askGradehSelfAction(message: unknown): Promise<{ answer: string | null } | null> {
  await requireModule('performance');
  const { s } = await scopedSession();
  return typeof message === 'string' ? askGradehSelf(s, message.slice(0, 300), await getLocale()).catch(() => null) : null;
}
