'use server';
import { revalidatePath } from 'next/cache';
import { getSession } from '@/lib/session';
import { emailDay } from '@/packs/performance/onehr/email-day';
import { emailDayList } from '@/packs/performance/onehr/email-day-list';
import type { DatedEmail } from '@/packs/performance/onehr/email-days';
import * as perf from '@/packs/performance/service';

type Result = { done: true } | { error: string };
async function run(write: () => Promise<void>): Promise<Result> {
  try {
    await write();
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'That did not save.' };
  }
  revalidatePath('/performance', 'layout');
  return { done: true };
}

/** The super admin's alone: the writer refuses anyone else. */
export async function skipEmailAction(input: Parameters<typeof perf.skipEmail>[1]): Promise<Result> {
  return run(async () => perf.skipEmail(await getSession(), input));
}

export async function restoreEmailAction(id: string): Promise<Result> {
  return run(async () => perf.restoreEmail(await getSession(), id));
}

/** The super admin's alone: the writer refuses anyone else. */
export async function saveTimingAction(input: Parameters<typeof perf.saveReminderTiming>[1]): Promise<Result> {
  return run(async () => perf.saveReminderTiming(await getSession(), input));
}

/** Counts for one day of the calendar: the super admin's alone. */
export async function emailDayAction(cycleId: string, day: string) {
  try {
    return { emails: await emailDay(await getSession(), cycleId, day) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'That day could not be read.' };
  }
}

/** The people on one email of one day: the super admin's alone. */
export async function emailDayListAction(cycleId: string, day: string, email: DatedEmail) {
  try {
    return { list: await emailDayList(await getSession(), cycleId, day, email) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'That list could not be read.' };
  }
}
