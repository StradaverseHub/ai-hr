'use server';

import { getTranslations } from 'next-intl/server';
import { BULK_JOB_ALREADY_RUNNING, BulkJobError } from '@/core/bulk-job';
import { replaceShiftOtWindows, type ShiftOtWindowInput } from '@/core/roster';
import { ShiftWindowRetirementRefused, acceptShiftWindowCompanies, acceptShiftWindowDifferences, endShiftWindows, startShiftWindowComparison } from '@/core/shift-ot-window-retirement';
import type { ActionNavigation } from '@/lib/action-navigation';
import { requireAdmin } from '@/lib/authz';
import { formatDmy } from '@/lib/date-display';
import { publicErrorMessage } from '@/lib/public-error';

/**
 * Board cd72cebb — a shift's overtime windows: change them on the shift page while they have no end date, run the check, accept
 * what it leaves open, choose the date they stop applying. The services (core/roster.ts, core/shift-ot-window-retirement.ts)
 * check the permission and every value again, and all but the first need more than requireAdmin() asks (mayEndShiftWindows).
 * These actions only read the form and say where to go (lib/action-navigation.ts), so nothing is revalidated or redirected here.
 */
const text = (formData: FormData, key: string) => String(formData.get(key) ?? '').trim();
const words = () => getTranslations('admin.shiftWindows');

async function answer(formData: FormData, work: (t: Awaited<ReturnType<typeof words>>, shiftId: string) => Promise<string>, screen: 'check' | 'shift' = 'check'): Promise<ActionNavigation> {
  const shiftId = text(formData, 'shiftId'), t = await words();
  // The posted id only ever becomes one path segment.
  const at = (key: 'toast' | 'error', message: string): ActionNavigation => {
    const shift = `/admin/attendance/${encodeURIComponent(shiftId)}`, query = `?${key}=${encodeURIComponent(message)}`;
    return { navigate: screen === 'shift' ? `${shift}${query}#overtime-windows` : `${shift}/overtime-windows${query}` };
  };
  try {
    return at('toast', await work(t, shiftId));
  } catch (error) {
    if (error instanceof ShiftWindowRetirementRefused) return at('error', t(`refused.${error.code}`));
    if (error instanceof BulkJobError && error.message === BULK_JOB_ALREADY_RUNNING) return at('error', t('refused.running'));
    return at('error', publicErrorMessage(error));
  }
}

/** The posted grid. Null when it cannot be read, so a damaged form never looks like an empty grid. */
function postedWindows(raw: string): ShiftOtWindowInput[] | null {
  let rows: unknown;
  try { rows = JSON.parse(raw); } catch { return null; }
  if (!Array.isArray(rows) || !rows.every((row): row is Record<string, unknown> => !!row && typeof row === 'object' && 'startTime' in row && 'endTime' in row)) return null;
  const time = (value: unknown) => (/^\d{2}:\d{2}$/.test(String(value)) ? `${String(value)}:00` : String(value));
  const number = (value: unknown) => (value == null || value === '' || Number.isNaN(Number(value)) ? null : Number(value));
  return rows.map((row) => ({
    id: row.id == null ? undefined : String(row.id), label: row.label == null ? null : String(row.label), startTime: time(row.startTime), endTime: time(row.endTime), endNextDay: row.endNextDay === true,
    minMinutes: number(row.minMinutes), maxMinutes: number(row.maxMinutes), adjustAfterMinutes: number(row.adjustAfterMinutes), adjustDeltaMinutes: number(row.adjustDeltaMinutes),
  }));
}

/** Section 6 of the shift page. */
export async function saveShiftWindowsAction(formData: FormData): Promise<ActionNavigation> {
  const s = await requireAdmin();
  return answer(formData, async (t, shiftId) => {
    const windows = postedWindows(text(formData, 'otWindows'));
    if (!windows) throw new Error('The overtime windows could not be read. Reopen the editor.');
    await replaceShiftOtWindows(s, { shiftId, windows });
    return t('windowsSaved');
  }, 'shift');
}

export async function startShiftWindowCheckAction(formData: FormData): Promise<ActionNavigation> {
  const s = await requireAdmin();
  return answer(formData, async (t, shiftId) => {
    await startShiftWindowComparison(s, { shiftId });
    return t('started');
  });
}

export async function acceptShiftWindowDifferencesAction(formData: FormData): Promise<ActionNavigation> {
  const s = await requireAdmin();
  return answer(formData, async (t, shiftId) => {
    // "All listed employees" posts the ids the page listed, so a difference the person never saw is never accepted.
    const employmentIds = formData.getAll(text(formData, 'allListed') === '1' ? 'listedId' : 'employmentId').map(String);
    const { accepted } = await acceptShiftWindowDifferences(s, { shiftId, comparisonId: text(formData, 'comparisonId'), employmentIds, reason: text(formData, 'reason') });
    return t('acceptedToast', { count: accepted });
  });
}

export async function acceptShiftWindowCompaniesAction(formData: FormData): Promise<ActionNavigation> {
  const s = await requireAdmin();
  return answer(formData, async (t, shiftId) => {
    const { accepted } = await acceptShiftWindowCompanies(s, { shiftId, comparisonId: text(formData, 'comparisonId'), companyIds: formData.getAll('companyId').map(String), reason: text(formData, 'reason') });
    return t('companiesAcceptedToast', { count: accepted });
  });
}

export async function endShiftWindowsAction(formData: FormData): Promise<ActionNavigation> {
  const s = await requireAdmin();
  return answer(formData, async (t, shiftId) => {
    const { retiredFrom } = await endShiftWindows(s, { shiftId, comparisonId: text(formData, 'comparisonId'), retiredFrom: text(formData, 'retiredFrom') });
    return t('endedToast', { date: formatDmy(retiredFrom) });
  });
}
