'use server';

import { getTranslations } from 'next-intl/server';
import { BULK_JOB_ALREADY_RUNNING, BulkJobError } from '@/core/bulk-job';
import { ShiftWindowRetirementRefused, acceptShiftWindowDifferences, endShiftWindows, startShiftWindowComparison } from '@/core/shift-ot-window-retirement';
import type { ActionNavigation } from '@/lib/action-navigation';
import { formatDmy } from '@/lib/date-display';
import { publicErrorMessage } from '@/lib/public-error';
import { getSession } from '@/lib/session';

/**
 * Board cd72cebb — a shift's overtime windows: run the check, accept its differences, choose the date they stop applying.
 * The service (core/shift-ot-window-retirement.ts) checks the permission and every value again; these actions only read the
 * form and say where to go (lib/action-navigation.ts), so nothing is revalidated or redirected here.
 */
const text = (formData: FormData, key: string) => String(formData.get(key) ?? '').trim();
const words = () => getTranslations('admin.shiftWindows');

async function answer(formData: FormData, work: (t: Awaited<ReturnType<typeof words>>, shiftId: string) => Promise<string>): Promise<ActionNavigation> {
  const shiftId = text(formData, 'shiftId'), t = await words();
  // The posted id only ever becomes one path segment.
  const at = (key: 'toast' | 'error', message: string): ActionNavigation => ({ navigate: `/admin/attendance/${encodeURIComponent(shiftId)}/overtime-windows?${key}=${encodeURIComponent(message)}` });
  try {
    return at('toast', await work(t, shiftId));
  } catch (error) {
    if (error instanceof ShiftWindowRetirementRefused) return at('error', t(`refused.${error.code}`));
    if (error instanceof BulkJobError && error.message === BULK_JOB_ALREADY_RUNNING) return at('error', t('refused.running'));
    return at('error', publicErrorMessage(error));
  }
}

export async function startShiftWindowCheckAction(formData: FormData): Promise<ActionNavigation> {
  const s = await getSession();
  return answer(formData, async (t, shiftId) => {
    await startShiftWindowComparison(s, { shiftId });
    return t('started');
  });
}

export async function acceptShiftWindowDifferencesAction(formData: FormData): Promise<ActionNavigation> {
  const s = await getSession();
  return answer(formData, async (t, shiftId) => {
    // "All listed employees" posts the ids the page listed, so a difference the person never saw is never accepted.
    const employmentIds = formData.getAll(text(formData, 'allListed') === '1' ? 'listedId' : 'employmentId').map(String);
    const { accepted } = await acceptShiftWindowDifferences(s, { shiftId, comparisonId: text(formData, 'comparisonId'), employmentIds, reason: text(formData, 'reason') });
    return t('acceptedToast', { count: accepted });
  });
}

export async function endShiftWindowsAction(formData: FormData): Promise<ActionNavigation> {
  const s = await getSession();
  return answer(formData, async (t, shiftId) => {
    const { retiredFrom } = await endShiftWindows(s, { shiftId, comparisonId: text(formData, 'comparisonId'), retiredFrom: text(formData, 'retiredFrom') });
    return t('endedToast', { date: formatDmy(retiredFrom) });
  });
}
