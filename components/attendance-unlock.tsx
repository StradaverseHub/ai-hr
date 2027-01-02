'use client';

/**
 * Board 77cc26d7, step 2 — Unlock Attendance: the employees, the dates and the reason. Used for ticked employees of the list, for one
 * employee, and for one date. All of it happens or nothing: a closed payroll on one of the dates refuses the whole, and the dates are named.
 */
import {useId, useRef, useState} from 'react';
import {useTranslations} from 'next-intl';
import {unlockAttendanceAction} from '@/app/attendance/payroll-results/close-actions';
import {ErrorBanner, btnGhost, btnPrimary, inputCls} from '@/components/ui';
import {DateField} from '@/components/ui/date-field';
import {SteadyButton} from '@/components/ui/steady-button';
import {CLOSE_REMARK_MAX, type CloseFailure} from '@/lib/attendance-close';
import {closeFailureText} from '@/lib/attendance-close-text';
import type {AttendancePaySay} from '@/lib/attendance-pay-text';
import {formatDmy} from '@/lib/date-display';

type Said = {done: {employees: number; days: number; allowances: number; nothingToUnlock: number}} | {code: CloseFailure; dates: readonly string[]; error?: string};
const NAMES = 5;
/** `closed`: the closed dates, where the caller knows them. `date`: only this date, so there is nothing to choose. */
export function AttendanceUnlock({people, range, closed, date, leave, changed}: {
  people: readonly {id: string; name: string; code?: string | null}[]; range?: {from: string; to: string} | null; closed?: readonly string[]; date?: string; /** Without it there is no Cancel: the form stands in another window. */ leave?: () => void; changed: () => void;
}) {
  const say = useTranslations('attendance.closing'), t = say as unknown as AttendancePaySay, id = useId();
  const [from, setFrom] = useState(date ?? range?.from ?? closed?.[0] ?? ''), [to, setTo] = useState(date ?? range?.to ?? closed?.at(-1) ?? ''), [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false), [said, setSaid] = useState<Said | null>(null), working = useRef(false);
  const done = said && 'done' in said ? said.done : null, known = closed?.filter((day) => day >= from && day <= to).length ?? (date ? 1 : null);
  const missing = !from || !to || to < from ? 'range' : known === 0 ? 'nothing' : !reason.trim() ? 'reason' : null;
  const send = async () => {
    if (working.current) return;
    if (missing) {setSaid({code: missing, dates: []}); return;}
    working.current = true; setBusy(true); setSaid(null);
    const answer = await unlockAttendanceAction({employmentIds: people.map((one) => one.id), from, to, reason: reason.trim()}).catch(() => ({ok: false, code: 'lost', dates: []}) as const);
    working.current = false; setBusy(false);
    setSaid(answer.ok ? {done: answer} : answer);
    if (answer.ok) changed();
  };
  const field = 'block space-y-1', name = 'text-xs font-medium text-muted-foreground';
  return (
    <div className="space-y-4 pt-3 text-sm" data-unlock-form={done ? 'done' : said ? 'refused' : busy ? 'busy' : 'open'}>
      {!date && <div><p className={name}>{t(people.length > 1 ? 'unlock.employees' : 'unlock.employee')}</p>
        <p>{people.slice(0, NAMES).map((one) => !one.code ? one.name : people.length > 1 ? `${one.name} (${one.code})` : `${one.name}, ${one.code}`).join(', ')}{people.length > NAMES && ` ${t('unlock.more', {count: people.length - NAMES})}`}</p></div>}
      {done ? <div role="status" className="space-y-1" data-unlock-done="">
        <p className="font-medium">{t('unlock.done', {days: done.days, employees: done.employees})}</p>
        {done.allowances > 0 && <p>{t('unlock.allowances', {count: done.allowances})}</p>}
        {done.nothingToUnlock > 0 && <p>{t('unlock.nothing', {count: done.nothingToUnlock})}</p>}
      </div> : <>
        {!date && <div className="grid grid-cols-2 gap-3">
          <label className={field}><span className={name}>{t('unlock.from')}</span><DateField value={from} onChange={(event) => setFrom(event.target.value)} className={`${inputCls} w-full`} label={t('unlock.from')} required /></label>
          <label className={field}><span className={name}>{t('unlock.to')}</span><DateField value={to} onChange={(event) => setTo(event.target.value)} className={`${inputCls} w-full`} label={t('unlock.to')} required /></label>
        </div>}
        <label className={field}><span className={name}>{t('unlock.reason')}</span>
          <textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={2} maxLength={CLOSE_REMARK_MAX} required aria-describedby={`${id}-note`} {...(date ? {} : {'data-first-focus': ''})} className={`${inputCls} h-auto w-full`} /></label>
        <p id={`${id}-note`} className="text-xs text-muted-foreground">{t('unlock.note')}</p>
        {said && 'code' in said && <div role="alert" className="space-y-2 text-destructive" data-unlock-refused={said.code}><p>{closeFailureText(said.code, t, said.dates)}</p>{said.error && <ErrorBanner message={said.error} />}</div>}
      </>}
      <div className="flex flex-wrap justify-end gap-2">
        {leave && <button type="button" className={btnGhost} onClick={leave}>{t(done ? 'window.leave' : 'window.cancel')}</button>}
        {!done && <SteadyButton busy={busy} kind="processing" className={btnPrimary} onClick={() => void send()} aria-label={date ? t('unlock.oneDate', {date: formatDmy(date)}) : undefined}>{known === null ? t('button.unlock') : t('unlock.submit', {count: known})}</SteadyButton>}
      </div>
    </div>
  );
}
