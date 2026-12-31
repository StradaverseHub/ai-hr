'use client';
import { useState } from 'react';
import { useLocale } from 'next-intl';
import { Button, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import type { CalendarEntry, EmailCalendar } from '@/packs/performance/onehr/email-calendar';
import { DATED_EMAILS, addDays, weekdayOf } from '@/packs/performance/onehr/email-days';

type Labels = Record<'previous' | 'next' | 'reminder' | 'lp' | 'bga' | 'off' | 'queued' | 'count' | 'none', string>;

/** One month, Monday first, days outside it blank. The month's counts leave out what is off. */
export function EmailCalendarMonth({ calendar, labels }: { calendar: EmailCalendar; labels: Labels }) {
  const locale = useLocale();
  const [month, setMonth] = useState(calendar.today.slice(0, 7));
  const first = `${month}-01`;
  const shift = (n: number) => addDays(first, n < 0 ? -1 : 31).slice(0, 7);
  const days: string[] = [];
  for (let d = addDays(first, -weekdayOf(first)); d.slice(0, 7) <= month || weekdayOf(d) !== 0; d = addDays(d, 1)) days.push(d);
  const weeks = Array.from({ length: days.length / 7 }, (_, i) => days.slice(i * 7, i * 7 + 7));
  const name = (day: string, o: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, { ...o, timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
  const inMonth = days.filter((d) => d.startsWith(month)).flatMap((d) => calendar.days[d] ?? []);
  const counts = DATED_EMAILS.map((e) => [e, inMonth.filter((x) => x.email === e && x.state !== 'off').length] as const);
  const line = (x: CalendarEntry) => [x.time, x.state === 'off' ? labels.off : null,
    x.state === 'went' ? labels.queued.replace('{count}', String(x.n)) : null].filter(Boolean).join(' · ');

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <b className="min-w-32">{name(first, { month: 'long', year: 'numeric' })}</b>
        {counts.map(([e, n]) => <span key={e}>{labels.count.replace('{name}', labels[e]).replace('{count}', String(n))}</span>)}
      </div>
      {!inMonth.length && <p className="text-sm text-muted-foreground">{labels.none}</p>}
      <div className={tableWrapCls}>
        <table className="w-full min-w-[44rem] table-fixed text-sm">
          <thead className={theadCls}>
            <tr>{weeks[0]!.map((d) => <th key={d} className={thCls}>{name(d, { weekday: 'short' })}</th>)}</tr>
          </thead>
          <tbody className={tbodyCls}>
            {weeks.map((w) => (
              <tr key={w[0]}>
                {w.map((d) => (
                  <td key={d} className="h-20 px-3 py-2 align-top">
                    {d.startsWith(month) && (
                      <>
                        <span className={d === calendar.today ? 'font-bold underline' : 'text-muted-foreground'}>{Number(d.slice(8))}</span>
                        {(calendar.days[d] ?? []).map((x) => (
                          <div key={x.email} className={`mt-1 text-xs ${x.state === 'off' ? 'text-muted-foreground' : ''}`}>
                            <span className="block font-medium">{labels[x.email]}</span>
                            <span className="block text-muted-foreground">{line(x)}</span>
                          </div>
                        ))}
                      </>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" disabled={month <= calendar.from.slice(0, 7)} onClick={() => setMonth(shift(-1))}>{labels.previous}</Button>
        <Button type="button" variant="outline" disabled={month >= calendar.to.slice(0, 7)} onClick={() => setMonth(shift(1))}>{labels.next}</Button>
      </div>
    </div>
  );
}
