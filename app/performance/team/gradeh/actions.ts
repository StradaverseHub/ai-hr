'use server';
/** Saves one step of the manager's Grade H draft. A refusal comes back as words, so the page keeps what was typed. */
import { revalidatePath } from 'next/cache';
import { requireModule } from '@/lib/authz';
import { publicErrorMessage } from '@/lib/public-error';
import { scopedSession } from '@/lib/scope';
import { ackGradehInPerson, gradehAckSchema, gradehSaveSchema, gradehSubmitSchema, saveGradehDraft, submitGradehAppraisal } from '@/packs/performance/onehr/gradeh-appraisal-service';

export type SaveGradehResult = { version: number; error?: undefined } | { error: string; version?: undefined };

export async function saveGradehAction(input: unknown): Promise<SaveGradehResult> {
  await requireModule('performance');
  const { s } = await scopedSession();
  const parsed = gradehSaveSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Not saved.' };
  try {
    const { version } = await saveGradehDraft(s, parsed.data);
    revalidatePath('/performance/team/gradeh', 'layout');
    return { version };
  } catch (error) {
    return { error: publicErrorMessage(error) };
  }
}

export async function submitGradehAction(input: unknown): Promise<{ error?: string }> {
  await requireModule('performance');
  const { s } = await scopedSession();
  const parsed = gradehSubmitSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Not submitted.' };
  try {
    await submitGradehAppraisal(s, parsed.data);
    revalidatePath('/performance/team/gradeh', 'layout');
    return {};
  } catch (error) {
    return { error: publicErrorMessage(error) };
  }
}

export async function ackGradehAction(input: unknown): Promise<{ error?: string }> {
  await requireModule('performance');
  const { s } = await scopedSession();
  const parsed = gradehAckSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Not recorded.' };
  try {
    await ackGradehInPerson(s, parsed.data);
    revalidatePath('/performance/team/gradeh', 'layout');
    return {};
  } catch (error) {
    return { error: publicErrorMessage(error) };
  }
}
