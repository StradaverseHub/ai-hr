'use client';

/**
 * Board 77cc26d7, step 2 — one date that was closed: what happened to it since, and the form that unlocks it for who may do that. The history
 * is read when the date is opened. It stands at the end of its window, so what comes late moves nothing that is being read.
 */
import {useCallback, useEffect, useState} from 'react';
import {useRouter} from 'next/navigation';
import {useLocale, useTranslations} from 'next-intl';
import {AttendanceUnlock} from '@/components/attendance-unlock';
import {btnGhost} from '@/components/ui';
import {Drawer} from '@/components/ui/drawer';
import {redrawPageKeepingFrame} from '@/lib/action-navigation';
import type {CloseHistoryEntry} from '@/lib/attendance-close';
import {closeHistoryText} from '@/lib/attendance-close-text';
import type {AttendancePaySay} from '@/lib/attendance-pay-text';

type Props = {employmentId: string; name: string; date: string; /** The date is closed now. */ closed: boolean; mayUnlock: boolean};
export function AttendanceCloseDetails({employmentId, name, date, closed, mayUnlock}: Props) {
  const say = useTranslations('attendance.closing'), pay = useTranslations('attendance.payResults'), t = say as unknown as AttendancePaySay, locale = useLocale(), router = useRouter();
  const [read, setRead] = useState(0), [answer, setAnswer] = useState<{key: string; entries: CloseHistoryEntry[] | null} | null>(null);
  // Decided when the date is opened: after unlocking, the form says what it did and stays where it is.
  const [offers] = useState(closed && mayUnlock), key = `${employmentId}|${date}|${read}`;
  useEffect(() => {
    const request = new AbortController(), {signal} = request;
    fetch(`/attendance/payroll-results/history?${new URLSearchParams({employee: employmentId, date})}`, {cache: 'no-store', signal})
      .then(async (response) => {if (!response.ok) throw new Error(String(response.status)); return (await response.json() as {entries: CloseHistoryEntry[]}).entries;})
      .catch(() => null).then((entries) => {if (!signal.aborted) setAnswer({key, entries});});
    return () => request.abort();
  }, [key, employmentId, date]);
  const again = useCallback(() => setRead((was) => was + 1), []), changed = useCallback(() => {again(); redrawPageKeepingFrame(router);}, [again, router]);
  const entries = answer?.entries ?? null, failed = answer?.key === key && !answer.entries;
  const words = {t, say: pay as unknown as AttendancePaySay, locale}, leaveName = (leave: {name: string; i18n: Record<string, {name: string}> | null}) => (locale !== 'en' && leave.i18n?.[locale]?.name) || leave.name;
  return (
    <div className="space-y-4">
      <section className="min-h-32 space-y-2" aria-busy={!answer} data-close-history={entries ? entries.length : failed ? 'failed' : 'loading'}>
        <h3 className="text-sm font-medium">{t('history.title')}</h3>
        {failed ? <p role="alert" className="text-sm">{t('history.failed')} <button type="button" className="text-primary hover:underline" onClick={again}>{t('window.retry')}</button></p>
          : !entries ? <p role="status" className="text-sm text-muted-foreground">{t('history.loading')}</p>
          : !entries.length ? <p className="text-sm text-muted-foreground">{t('history.empty')}</p>
          : <ol className="space-y-2 border-l border-border pl-4">{entries.map((entry, at) => {
            const {title, at: when, lines} = closeHistoryText(entry, words, leaveName);
            return <li key={at} className="text-sm"><p className="font-medium">{title}</p><p className="text-xs text-muted-foreground">{when}</p>{lines.map((line) => <p key={line} className="break-words text-muted-foreground">{line}</p>)}</li>;
          })}</ol>}
      </section>
      {offers && <section className="border-t border-border pt-4" data-close-unlock=""><h3 className="text-sm font-medium">{t('button.unlock')}</h3><AttendanceUnlock people={[{id: employmentId, name}]} date={date} changed={changed} /></section>}
    </div>
  );
}

/** The same in a side panel, for a screen that shows the whole day. */
export function AttendanceCloseDetailsButton({title, ...date}: Props & {title: string}) {
  const t = useTranslations('attendance.closing'), [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)} className={`${btnGhost} h-8`}>{t(date.closed && date.mayUnlock ? 'button.historyUnlock' : 'history.title')}</button>
      <Drawer open={open} onOpenChange={setOpen} title={title}><AttendanceCloseDetails {...date} /></Drawer>
    </>
  );
}
