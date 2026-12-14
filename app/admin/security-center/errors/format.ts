import {HR_LOCAL_TZ} from '@/lib/hr-date';

/** A record's time on the tenant's local (Kuala Lumpur) clock, in the viewer's language. */
export function formatErrorTime(at: Date, locale: string): string {
  return new Intl.DateTimeFormat(locale, {timeZone: HR_LOCAL_TZ, dateStyle: 'medium', timeStyle: 'medium'}).format(at);
}

/** "app/admin/leave/actions.ts#saveLeaveType" → "Save leave type": the action's own export name, in words. */
export function actionInWords(action: string | null): string | null {
  const name = action?.split('#')[1];
  if (!name || name === 'inline' || !/^[A-Za-z][A-Za-z0-9]*$/.test(name)) return null;
  const words = name.replace(/Action$/, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
