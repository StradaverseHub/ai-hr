import { getTranslations } from 'next-intl/server';
import { Card } from '@/components/ui';
import { getSession } from '@/lib/session';
import { emailCalendar } from '@/packs/performance/onehr/email-calendar';
import { EmailCalendarMonth } from './email-calendar-month';

const keys = ['previous', 'next', 'reminder', 'lp', 'bga', 'off', 'queued', 'count', 'none',
  'skip', 'restore', 'skipped', 'reason', 'skipTitle', 'skipConfirm', 'restoreTitle', 'restoreConfirm'] as const;

/** The super admin's alone: the loader refuses anyone else. */
export async function EmailCalendarCard({ cycleId }: { cycleId: string }) {
  const t = await getTranslations('onehr');
  const calendar = await emailCalendar(await getSession(), cycleId);
  const labels = Object.fromEntries(keys.map((k) => [k, t.raw(`emailCalendar.${k}`) as string])) as Record<typeof keys[number], string>;
  return (
    <Card className="space-y-3 p-5">
      <h2 id="email-calendar" className="font-semibold">{t('emailCalendar.title')}</h2>
      <p className="text-sm text-muted-foreground">{t('emailCalendar.help')}</p>
      <EmailCalendarMonth calendar={calendar} labels={labels} />
    </Card>
  );
}
