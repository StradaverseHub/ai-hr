/**
 * 0daeb440 — THE WORDS FOR A LEAVE SETTING THAT COULD NOT BE SAVED BECAUSE THE SETTINGS WERE IN USE, for every screen that saves
 * one. "Leave source is unavailable; review it again." is the lock's own sentence and is never shown there.
 *
 * Server code only (the actions files import it).
 */
import { getTranslations } from 'next-intl/server';
import { LeaveDependencyUnavailable } from '@/core/leave-dependency-lock';
import { readLeaveSettingsBusy } from '@/core/leave-settings-busy';
import { leaveBusyWork, type LeaveSettingsBusy } from '@/lib/leave-settings-busy';
import { getSession } from '@/lib/session';

/** What the settings are busy with, when that is why `e` was thrown; null for any other error. */
export async function leaveSettingsBusy(e: unknown): Promise<LeaveSettingsBusy | null> {
  if (!(e instanceof LeaveDependencyUnavailable) || e.reason !== 'busy') return null;
  const s = await getSession();
  try {
    return await readLeaveSettingsBusy(s);
  } catch (error) {
    // The refusal stands without the figures.
    console.error('reading what keeps the leave settings busy failed:', error);
    return { work: 'other' };
  }
}

/** What happened and what to do next, for a page's message. */
export async function leaveBusyText(busy: LeaveSettingsBusy): Promise<string> {
  const t = await getTranslations('admin.leaveSettingsBusy');
  return t('refused', { work: leaveBusyWork(t, busy) });
}

/** The refusal of a leave settings lock in words; null for any other error. */
export async function leaveLockRefusalText(e: unknown): Promise<string | null> {
  if (!(e instanceof LeaveDependencyUnavailable)) return null;
  const busy = await leaveSettingsBusy(e);
  return busy ? leaveBusyText(busy) : (await getTranslations('admin.leaveSettingsBusy'))('changed');
}

/** The same as an Error, for the helpers that show an error's message (`fail`, `failEntitlements`, `publicErrorMessage`). Any other
 *  error comes back as it is. */
export async function leaveLockRefusal(e: unknown): Promise<unknown> {
  const text = await leaveLockRefusalText(e);
  return text === null ? e : new Error(text);
}
