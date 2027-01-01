'use server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getSession } from '@/lib/session';
import { publicErrorMessage } from '@/lib/public-error';
import { CheckinRefused } from '@/packs/performance/onehr/idp27-checkin-model';
import { writeIdp27Checkin } from '@/packs/performance/onehr/idp27-checkin-service';

// Errors come back as values, never a redirect, so the words on the page stay.
export type Idp27CheckinReply = { revision: number; error?: string };

const key = z.object({ cycleId: z.uuid(), q: z.number().int().min(1).max(4), revision: z.number().int().min(0), submit: z.boolean() });

export async function writeIdp27CheckinAction(
  cycleId: string, q: number, revision: number, answers: unknown, submit: boolean,
): Promise<Idp27CheckinReply> {
  const session = await getSession();
  try {
    const k = key.parse({ cycleId, q, revision, submit });
    const done = await writeIdp27Checkin(session, k.cycleId, k.q, k.revision, answers, k.submit);
    revalidatePath('/performance/my/checkin27');
    return { revision: done.revision };
  } catch (e) { return { revision, error: e instanceof CheckinRefused ? e.message : publicErrorMessage(e) }; }
}
