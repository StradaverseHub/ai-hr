'use server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getSession } from '@/lib/session';
import { publicErrorMessage } from '@/lib/public-error';
import { CheckinRefused } from '@/packs/performance/onehr/idp27-checkin-model';
import { writeIdp27Feedback } from '@/packs/performance/onehr/idp27-feedback-service';

// Errors come back as values, never a redirect, so the words on the page stay.
export type Idp27FeedbackReply = { revision: number; error?: string };

const key = z.object({
  employmentId: z.uuid(), q: z.number().int().min(1).max(4), revision: z.number().int().min(0), submit: z.boolean(),
});

export async function writeIdp27FeedbackAction(
  employmentId: string, q: number, revision: number, text: string, submit: boolean,
): Promise<Idp27FeedbackReply> {
  const session = await getSession();
  try {
    const k = key.parse({ employmentId, q, revision, submit });
    const done = await writeIdp27Feedback(session, k.employmentId, k.q, k.revision, text, k.submit);
    revalidatePath('/performance/team/checkin27');
    return { revision: done.revision };
  } catch (e) { return { revision, error: e instanceof CheckinRefused ? e.message : publicErrorMessage(e) }; }
}
