'use server';

import { getTranslations } from 'next-intl/server';
import { AutoOvertimeSettingRefused, saveShiftAutoOvertime } from '@/core/attendance-auto-overtime';
import type { ActionNavigation } from '@/lib/action-navigation';
import { publicErrorMessage } from '@/lib/public-error';
import { getSession } from '@/lib/session';

/**
 * Board cd72cebb — section 5 of the shift page, "Auto Pre-Planned Overtime". The service checks the permission and every
 * value again; this action only reads the form and says where to go (lib/action-navigation.ts: the form is an
 * ActionNavigateForm, so nothing is revalidated or redirected here). Plans are made by the background job, never here.
 */
export async function saveShiftAutoOvertimeAction(formData: FormData): Promise<ActionNavigation> {
  const s = await getSession();
  const text = (key: string) => String(formData.get(key) ?? '').trim();
  const shiftId = text('shiftId'), enabled = text('enabled') === '1';
  // The posted id only ever becomes one path segment.
  const page = `/admin/attendance/${encodeURIComponent(shiftId)}`;
  const t = await getTranslations('admin.autoOvertime');
  const at = (key: 'toast' | 'error', message: string): ActionNavigation => ({ navigate: `${page}?${key}=${encodeURIComponent(message)}#auto-overtime` });
  try {
    const saved = await saveShiftAutoOvertime(s, {
      shiftId, enabled, startTime: enabled ? text('startTime') : null, endTime: enabled ? text('endTime') : null, effectiveFrom: text('effectiveFrom') });
    return at('toast', enabled ? t(saved.queued ? 'savedQueued' : 'savedOn') : t('savedOff'));
  } catch (error) {
    return at('error', error instanceof AutoOvertimeSettingRefused ? t(`refused.${error.code}`) : publicErrorMessage(error));
  }
}
