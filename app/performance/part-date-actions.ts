'use server';
import { revalidatePath } from 'next/cache';
import { getSession } from '@/lib/session';
import { publicErrorMessage } from '@/lib/public-error';
import { previewPartDates, savePartDates, type PartDatesChange, type PartDatesEffect } from '@/packs/performance/onehr/cycle-window-service';
import { revalidateAssessmentWorkspace } from './onehr/workspace-revalidation';

export async function previewPartDatesAction(change: PartDatesChange): Promise<{ effect?: PartDatesEffect; error?: string }> {
  const session = await getSession();
  try { return { effect: await previewPartDates(session, change) }; }
  catch (error) { return { error: publicErrorMessage(error) }; }
}

export async function savePartDatesAction(change: PartDatesChange, reason: string): Promise<{ error?: string }> {
  const session = await getSession();
  try { await savePartDates(session, change, reason); }
  catch (error) { return { error: publicErrorMessage(error) }; }
  revalidatePath(`/performance/${change.cycleId}`, 'layout');
  revalidateAssessmentWorkspace();
  return {};
}
