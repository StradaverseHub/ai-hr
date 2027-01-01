import { getTranslations } from 'next-intl/server';
import { Card, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import { getSession } from '@/lib/session';
import { emailCalendar } from '@/packs/performance/onehr/email-calendar';
import { timingStamp } from '@/packs/performance/onehr/email-timing';
import { EmailCalendarMonth } from './email-calendar-month';
import { EmailTimingForm } from './email-timing-form';

const keys = ['previous', 'next', 'gradeh', 'gh_lp_hod', 'gh_lp_buceo', 'held', 'reminder', 'lp', 'bga', 'off', 'queued', 'count', 'none',
  'skip', 'restore', 'skipped', 'reason', 'skipTitle', 'skipConfirm', 'restoreTitle', 'restoreConfirm',
  'dayTitle', 'dayHelp', 'loading', 'would', 'optedOut', 'noEmail', 'skipCount'] as const;
const eventKeys = ['events', 'eventName', 'eventWhen', 'eventState', 'on', 'off'] as const;
const timingKeys = ['timing', 'sendTime', 'daysBefore', 'daysHelp', 'every', 'everyFrom', 'everyTo', 'everyHelp', 'bgaSendTime',
  'save', 'saveTitle', 'saveConfirm'] as const;

/** The super admin's alone: the loader refuses anyone else. */
export async function EmailCalendarCard({ cycleId }: { cycleId: string }) {
  const t = await getTranslations('onehr');
  const calendar = await emailCalendar(await getSession(), cycleId);
  const labels = Object.fromEntries(keys.map((k) => [k, t.raw(`emailCalendar.${k}`) as string])) as Record<typeof keys[number], string>;
  const words = Object.fromEntries(timingKeys.map((k) => [k, t.raw(`emailCalendar.${k}`) as string])) as Record<typeof timingKeys[number], string>;
  const { timing } = calendar;
  const head = Object.fromEntries(eventKeys.map((k) => [k, t(`emailCalendar.${k}`)])) as Record<typeof eventKeys[number], string>;
  return (
    <Card className="space-y-3 p-5">
      <h2 id="email-calendar" className="font-semibold">{t('emailCalendar.title')}</h2>
      <p className="text-sm text-muted-foreground">{t('emailCalendar.help')}</p>
      <EmailCalendarMonth cycleId={cycleId} calendar={calendar} labels={labels} />
      <div className="space-y-2 border-t pt-3">
        <h3 className="text-sm font-semibold">{head.events}</h3>
        <div className={`${tableWrapCls} max-h-72 overflow-y-auto`}>
          <table className="w-full text-sm">
            <thead className={theadCls}>
              <tr><th className={thCls}>{head.eventName}</th><th className={thCls}>{head.eventWhen}</th><th className={thCls}>{head.eventState}</th></tr>
            </thead>
            <tbody className={tbodyCls}>
              {calendar.events.map((e) => (
                <tr key={e.kind}>
                  <td className="px-3 py-2 font-medium">{e.title}</td>
                  <td className="px-3 py-2 text-muted-foreground">{e.when}</td>
                  <td className="px-3 py-2">{e.on ? head.on : head.off}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <EmailTimingForm key={timingStamp(timing)} was={timingStamp(timing)} labels={words} saved={{ sendTime: timing.sendTime,
        daysBefore: timing.daysBefore.join(', '), everyDays: String(timing.everyDays), everyFrom: timing.everyFrom,
        everyTo: timing.everyTo, bgaSendTime: timing.bgaSendTime }} />
    </Card>
  );
}
