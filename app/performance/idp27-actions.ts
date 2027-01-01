'use server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getSession } from '@/lib/session';
import { publicErrorMessage } from '@/lib/public-error';
import { PlanRefused } from '@/packs/performance/onehr/idp27-plan-model';
import { saveIdp27Plan, submitIdp27Plan } from '@/packs/performance/onehr/idp27-plan-service';
import { draftIdp27Plan, type DraftReply } from '@/packs/performance/onehr/idp27-draft-service';

// Errors come back as values, never a redirect, so the words on the page stay.
export type Idp27Reply = { revision: number; error?: string };

const key = z.object({ cycleId: z.uuid(), employmentId: z.uuid(), revision: z.number().int().min(0) });
const words = (e: unknown) => e instanceof PlanRefused ? e.message : publicErrorMessage(e);

export async function saveIdp27Action(
  cycleId: string, employmentId: string, revision: number, plan: unknown,
): Promise<Idp27Reply> {
  const session = await getSession();
  try {
    const k = key.parse({ cycleId, employmentId, revision });
    const saved = await saveIdp27Plan(session, k.cycleId, k.employmentId, k.revision, plan);
    revalidatePath('/performance/team/plan27');
    return { revision: saved.revision };
  } catch (e) { return { revision, error: words(e) }; }
}

/** Keeps what is on the page, then makes it final. A refused second step leaves it a saved draft. */
export async function shareIdp27Action(
  cycleId: string, employmentId: string, revision: number, plan: unknown,
): Promise<Idp27Reply> {
  const saved = await saveIdp27Action(cycleId, employmentId, revision, plan);
  if (saved.error) return saved;
  const session = await getSession();
  try {
    const done = await submitIdp27Plan(session, cycleId, employmentId, saved.revision);
    revalidatePath('/performance/team/plan27');
    return { revision: done.revision };
  } catch (e) { return { revision: saved.revision, error: words(e) }; }
}

/** Words for the form only: nothing is stored. */
export async function draftIdp27Action(cycleId: string, employmentId: string): Promise<DraftReply> {
  const session = await getSession();
  try {
    const k = key.omit({ revision: true }).parse({ cycleId, employmentId });
    return await draftIdp27Plan(session, k.cycleId, k.employmentId);
  } catch (e) { return { error: words(e) }; }
}
