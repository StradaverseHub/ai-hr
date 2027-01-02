'use client';
import { useRef, useState } from 'react';
import { useLocale } from 'next-intl';
import { SkipForward, Undo2 } from 'lucide-react';
import { Button, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import type { CalendarEntry, EmailCalendar } from '@/packs/performance/onehr/email-calendar';
import type { DayEmail } from '@/packs/performance/onehr/email-day';
import { DATED_EMAILS, addDays, weekdayOf } from '@/packs/performance/onehr/email-days';
import { emailDayAction, emailDayListAction, restoreEmailAction, skipEmailAction } from './email-calendar-actions';
import { EmailDayDrawer, type ListState } from './email-day-drawer';

type Labels = Record<'previous' | 'next' | 'reminder' | 'lp' | 'bga' | 'off' | 'queued' | 'count' | 'none'
  | 'skip' | 'restore' | 'skipped' | 'reason' | 'skipTitle' | 'skipConfirm' | 'restoreTitle' | 'restoreConfirm'
  | 'gradeh' | 'gh_lp_hod' | 'gh_lp_buceo' | 'dayTitle' | 'skipCount' | 'listFailed', string>;

/** One month, Monday first, days outside it blank. The month's counts leave out what is off. */
export function EmailCalendarMonth({ cycleId, calendar, labels }: { cycleId: string; calendar: EmailCalendar; labels: Labels }) {
  const locale = useLocale();
  const [month, setMonth] = useState(calendar.today.slice(0, 7));
  const [error, setError] = useState('');
  const [picked, setPicked] = useState<{ day: string; emails?: DayEmail[] } | null>(null);
  const [lists, setLists] = useState<Record<string, ListState>>({});
  /** Lists asked for, by day and email, so that opening one again does not start it twice. */
  const asked = useRef(new Map<string, 'loading' | 'done'>());
  const load = async (day: string) => {
    setPicked((now) => (now?.day === day ? now : { day }));
    const result = await emailDayAction(cycleId, day);
    setError('error' in result ? (result.error ?? '') : '');
    setPicked((now) => (now?.day === day && 'emails' in result ? { day, emails: result.emails } : now));
  };
  const loadList = async (day: string, x: DayEmail) => {
    const key = `${day}|${x.email}`;
    if (asked.current.has(key)) return;
    asked.current.set(key, 'loading');
    setLists((now) => ({ ...now, [key]: 'loading' }));
    const result = await emailDayListAction(cycleId, day, x.email).catch(() => ({ error: labels.listFailed }));
    const state: ListState = 'list' in result ? { list: result.list! } : { error: result.error || labels.listFailed };
    // A list that failed may be asked for again.
    if ('error' in state) asked.current.delete(key);
    else asked.current.set(key, 'done');
    setLists((now) => ({ ...now, [key]: state }));
  };
  /** What has arrived is dropped, so that the next look is worked out afresh; what is still on its way is kept. */
  const forget = () => {
    for (const [key, state] of asked.current) if (state === 'done') asked.current.delete(key);
    setLists((now) => Object.fromEntries(Object.entries(now).filter(([key]) => asked.current.has(key))));
  };
  const close = () => { forget(); setPicked(null); setError(''); };
  const first = `${month}-01`;
  const shift = (n: number) => addDays(first, n < 0 ? -1 : 31).slice(0, 7);
  const days: string[] = [];
  for (let d = addDays(first, -weekdayOf(first)); d.slice(0, 7) <= month || weekdayOf(d) !== 0; d = addDays(d, 1)) days.push(d);
  const weeks = Array.from({ length: days.length / 7 }, (_, i) => days.slice(i * 7, i * 7 + 7));
  const name = (day: string, o: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, { ...o, timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
  const inMonth = days.filter((d) => d.startsWith(month)).flatMap((d) => calendar.days[d] ?? []);
  const counts = DATED_EMAILS.map((e) => [e, inMonth.filter((x) => x.email === e && x.state !== 'off' && x.state !== 'skipped').length] as const)
    // A Grade H email is counted only in a month that has it.
    .filter(([e]) => !(e === 'gradeh' || e.startsWith('gh_')) || inMonth.some((x) => x.email === e));
  const line = (x: CalendarEntry) => [x.time, x.state === 'off' ? labels.off : null,
    x.state === 'skipped' ? labels.skipped : null,
    x.state === 'went' ? labels.queued.replace('{count}', String(x.n)) : null].filter(Boolean).join(' · ');

  const fill = (words: string, x: CalendarEntry, day: string) =>
    words.replace('{name}', labels[x.email]).replace('{day}', name(day, { day: 'numeric', month: 'short', year: 'numeric' }));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <b className="min-w-32">{name(first, { month: 'long', year: 'numeric' })}</b>
        {counts.map(([e, n]) => <span key={e}>{labels.count.replace('{name}', labels[e]).replace('{count}', String(n))}</span>)}
      </div>
      {error && !picked && <p role="alert" className="text-sm text-destructive">{error}</p>}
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
                        <button type="button" className="block w-full rounded-md text-left hover:bg-muted/50" aria-pressed={picked?.day === d}
                          onClick={() => load(d)}>
                          <span className={d === calendar.today ? 'font-bold underline' : 'text-muted-foreground'}>{Number(d.slice(8))}</span>
                          {(calendar.days[d] ?? []).map((x) => (
                            <span key={x.email} className={`mt-1 block text-xs ${x.state === 'off' || x.state === 'skipped' ? 'text-muted-foreground' : ''}`}>
                              <span className="block font-medium">{labels[x.email]}</span>
                              <span className="block text-muted-foreground">{line(x)}</span>
                            </span>
                          ))}
                        </button>
                      </>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {picked && (() => {
        const { day, emails } = picked;
        const step = (n: number) => {
          const to = addDays(day, n);
          return to.slice(0, 7) < calendar.from.slice(0, 7) || to.slice(0, 7) > calendar.to.slice(0, 7) ? undefined
            : () => { forget(); setMonth(to.slice(0, 7)); load(to); };
        };
        return (
          <EmailDayDrawer key={day} error={error} names={labels} line={line} emails={emails} onClose={close}
            title={labels.dayTitle.replace('{day}', name(day, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }))
              .replace('{count}', String((calendar.days[day] ?? []).length))}
            lists={Object.fromEntries((emails ?? []).map((x) => [x.email, lists[`${day}|${x.email}`]]))}
            onOpenList={(x) => loadList(day, x)} onStep={{ previous: step(-1), next: step(1) }}
            skipControl={(x) => x.open && x.state !== 'went' && (
              <form className="flex justify-end" action={async (form) => {
                const result = x.skip ? await restoreEmailAction(x.skip.id)
                  : await skipEmailAction({ email: x.email, day, reason: String(form.get('reason') ?? '') });
                if ('error' in result) setError(result.error);
                else { forget(); await load(day); }
              }}>
                <ConfirmSubmit size="sm" variant="outline" className="h-8 w-24 gap-1" disableWhilePending
                  title={fill(x.skip ? labels.restoreTitle : labels.skipTitle, x, day)}
                  description={x.skip ? labels.restoreConfirm
                    : [x.people === null ? null : labels.skipCount.replace('{count}', String(x.people)), labels.skipConfirm].filter(Boolean).join(' ')}
                  confirmLabel={x.skip ? labels.restore : labels.skip} confirmVariant="default"
                  reasonField={x.skip ? undefined : { name: 'reason', label: labels.reason, required: true }}>
                  {x.skip ? <Undo2 className="size-3.5" aria-hidden /> : <SkipForward className="size-3.5" aria-hidden />}
                  {x.skip ? labels.restore : labels.skip}
                </ConfirmSubmit>
              </form>
            )} />
        );
      })()}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" disabled={month <= calendar.from.slice(0, 7)} onClick={() => setMonth(shift(-1))}>{labels.previous}</Button>
        <Button type="button" variant="outline" disabled={month >= calendar.to.slice(0, 7)} onClick={() => setMonth(shift(1))}>{labels.next}</Button>
      </div>
    </div>
  );
}
