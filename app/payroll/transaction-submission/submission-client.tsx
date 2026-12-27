'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { inAppHref, redrawPageKeepingFrame } from '@/lib/action-navigation';
import { formatDmy, formatDmyTime } from '@/lib/date-display';
import { periodAcceptsTransactions } from '@/lib/payroll-collecting-run';
import { PAY_PERIOD_RE, REGULAR_PAYROLL, cycleOptions, cycleShown, isLateSubmission, submissionCutoffDate, type AfterCutoff,
  type SubmissionPeriodChoices } from '@/lib/payroll-txn-submission-model';
import { inputCls } from '@/components/ui';
import { Button } from '@/components/ui/button';
import { submissionEditAction, submissionLookupAction, submissionReviewAction, type SubmissionActionResult } from './actions';

/**
 * Boards 6e7d2d2f and aa66fa72 — the islands of one submission: its submitter's details, rows and withdrawal, and HR's review
 * and transfer. Entering rows is the workspace's (my-transaction-submission/submission-workspace.tsx), which shares the
 * refusals and the cut-off line with them. They hold no figures of their own: every row is validated and stored by the server
 * (core/payroll-txn-submission.ts), and after each change the page below the app frame is drawn again
 * (redrawPageKeepingFrame) so the table shows what the server saved.
 */
/** One of the caller's configurations, as far as its submitter knows it. */
export type ConfigChoice = { id: string; name: string; cutoffDay: number | null; afterCutoff: AfterCutoff };

/** A refusal in words: its code, then the rows' problems and the file's missing columns when it has them. A submission that was
 *  not sent names each row that stopped it, one to a line. */
export function useRefusal() {
  const t = useTranslations('payroll.transactionSubmission');
  return (r: SubmissionActionResult | { ok: false; code: string }) => {
    if (r.ok) return null;
    const words = (problems: readonly string[]) => problems.map((p) => t(`problem.${p}` as never)).join(' ');
    if ('rows' in r && r.rows?.length) {
      return [t('rowsBlocked'), ...r.rows.map((x) => t('rowBlocked', { row: x.lineNo, employee: [x.employeeCode, x.employeeName].filter(Boolean).join(' '), problems: words(x.problems) }))].join('\n');
    }
    if ('cutoffOn' in r && r.cutoffOn) return t('cutoffPassed', { date: formatDmy(r.cutoffOn) });
    const problems = 'problems' in r && r.problems?.length ? ` ${words(r.problems)}` : '';
    const columns = 'columns' in r && r.columns?.length ? ` (${r.columns.join(', ')})` : '';
    return `${t(`error.${r.code}` as never)}${columns}${problems}`;
  };
}

/** Until when a configuration takes a new submission for a payroll month. The form it stands in keeps its place. */
export function SubmitBy({ config, payPeriod, today }: { config: ConfigChoice | undefined; payPeriod: string; today: string }) {
  const t = useTranslations('payroll.transactionSubmission');
  const cutoffOn = submissionCutoffDate(payPeriod, config?.cutoffDay ?? null);
  if (!config || !cutoffOn) return null;
  const date = formatDmy(cutoffOn);
  if (!isLateSubmission(today, cutoffOn)) return <p className="text-muted-foreground" data-submit-by={cutoffOn}>{t('submitBy', { date })}</p>;
  return config.afterCutoff === 'refuse'
    ? <p role="alert" className="text-destructive" data-submit-by={cutoffOn} data-cutoff-passed>{t('submitByPassed', { date })}</p>
    : <p className="text-muted-foreground" data-submit-by={cutoffOn}>{t('submitByLate', { date })}</p>;
}
/** A first submission for that month would be refused today. */
export const takesNoMore = (config: ConfigChoice | undefined, payPeriod: string, today: string): boolean =>
  config?.afterCutoff === 'refuse' && isLateSubmission(today, submissionCutoffDate(payPeriod, config.cutoffDay));

/** Whether any payroll of a company's month still takes transactions, asked again when either changes; null while it is not known. */
function useMonthOpen(companyId: string, payPeriod: string, initial: boolean) {
  const [open, setOpen] = useState<boolean | null>(initial);
  const [loading, start] = useTransition();
  const shown = useRef(`${companyId}|${payPeriod}`);
  useEffect(() => {
    const wanted = `${companyId}|${payPeriod}`;
    if (shown.current === wanted) return;
    shown.current = wanted;
    if (!companyId || !PAY_PERIOD_RE.test(payPeriod)) { setOpen(null); return; }
    start(async () => {
      const r = await submissionLookupAction({ kind: 'month', companyId, payPeriod });
      if (shown.current === wanted) setOpen(r.ok ? r.monthOpen ?? null : null);
    });
  }, [companyId, payPeriod]);
  return { open, loading };
}

/** The draft's configuration, payroll month and description. Its rows stay as they are and are checked again when it is
 *  sent. Without a configuration (it was started before submissions had one, or that one no longer gives access) one is chosen here. */
export function HeaderEditor({ id, version, company, companyId, configs, configId: savedConfig, payPeriod: savedPeriod, monthOpen: firstOpen, description: savedDescription, importing, today }: {
  id: string; version: number; company: string; companyId: string; configs: ConfigChoice[]; configId: string | null; payPeriod: string; monthOpen: boolean; description: string | null;
  importing: boolean;
  /** The HR date while it was never sent, so its cut-off day applies; null for one HR returned. */
  today: string | null;
}) {
  const t = useTranslations('payroll.transactionSubmission');
  const router = useRouter();
  const refusal = useRefusal();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [configId, setConfigId] = useState(savedConfig ?? '');
  const [payPeriod, setPayPeriod] = useState(savedPeriod);
  const [description, setDescription] = useState(savedDescription ?? '');
  const { open, loading } = useMonthOpen(companyId, payPeriod, firstOpen);
  const changed = configId !== (savedConfig ?? '') || payPeriod !== savedPeriod || description !== (savedDescription ?? '');
  return (
    <fieldset className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4" disabled={pending || importing} data-header-editor>
      <label className="space-y-1 text-sm"><span>{t('configuration')}</span>
        <select className={inputCls} required value={configId} onChange={(e) => setConfigId(e.target.value)} data-header-config>
          {!savedConfig && <option value="">{t('choose')}</option>}
          {configs.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select></label>
      <label className="space-y-1 text-sm"><span>{t('company')}</span><input className={inputCls} value={company} readOnly disabled /></label>
      <label className="space-y-1 text-sm"><span>{t('payMonth')}</span>
        <input type="month" className={inputCls} required value={payPeriod} onChange={(e) => setPayPeriod(e.target.value)} /></label>
      <label className="space-y-1 text-sm"><span>{t('descriptionLabel')}</span>
        <input className={inputCls} maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} /></label>
      {/* That the month takes no more, or until when: a place that is kept, whatever stands in it. */}
      <div className="h-[4.5rem] overflow-y-auto text-xs sm:col-span-2 sm:h-9 lg:col-span-4" data-header-status>
        {open === false ? <p role="alert" className="text-destructive" data-month-closed>{t('error.periodClosed')}</p>
          : today && <SubmitBy config={configs.find((c) => c.id === configId)} payPeriod={payPeriod} today={today} />}
      </div>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2 lg:col-span-4">
        <Button type="button" variant="outline" disabled={!changed || !configId || loading || open !== true} onClick={() => start(async () => {
          const r = await submissionEditAction({ op: 'header', id, expectedVersion: version, configId, payPeriod, description });
          const refused = refusal(r);
          setMessage(refused ?? t('saved'));
          if (!refused) redrawPageKeepingFrame(router);
        })}>{t('saveHeader')}</Button>
        {message && <span role="status" className="text-sm">{message}</span>}
      </div>
    </fieldset>
  );
}

/** Remove the ticked rows of the table of all rows, whichever employees they are for. */
export function RemoveSelectedButton({ id, version }: { id: string; version: number }) {
  const t = useTranslations('payroll.transactionSubmission');
  const router = useRouter();
  const refusal = useRefusal();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  return (
    <span className="inline-flex flex-wrap items-center gap-3">
      <Button type="button" variant="outline" disabled={pending} data-remove-selected onClick={() => start(async () => {
        const checked = [...document.querySelectorAll<HTMLInputElement>('input[data-line-select]:checked')].map((i) => i.value);
        if (!checked.length) { setMessage(t('selectRows')); return; }
        const refused = refusal(await submissionEditAction({ op: 'removeLines', id, expectedVersion: version, lineIds: checked }));
        setMessage(refused);
        if (!refused) redrawPageKeepingFrame(router);
      })}>{t('removeSelected')}</Button>
      {message && <span role="status" className="text-sm">{message}</span>}
    </span>
  );
}

/** Remove one row of a draft or returned submission. */
export function RemoveRowButton({ id, version, lineId, lineNo }: { id: string; version: number; lineId: string; lineNo: number }) {
  const t = useTranslations('payroll.transactionSubmission');
  const router = useRouter();
  const refusal = useRefusal();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  return (
    <>
      <button type="button" className="text-primary hover:underline disabled:opacity-50" disabled={pending} aria-label={t('removeRowLabel', { row: lineNo })}
        onClick={() => start(async () => {
          const refused = refusal(await submissionEditAction({ op: 'removeLines', id, expectedVersion: version, lineIds: [lineId] }));
          setMessage(refused);
          if (!refused) redrawPageKeepingFrame(router);
        })}>{t('removeRow')}</button>
      {message && <span role="status" className="ml-1 text-destructive">{message}</span>}
    </>
  );
}

/** For the submitter: discard a draft, or withdraw what was sent before review starts. Back to the submitter's list. */
export function WithdrawButton({ id, version, draft }: { id: string; version: number; draft: boolean }) {
  const t = useTranslations('payroll.transactionSubmission');
  const router = useRouter();
  const refusal = useRefusal();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  return (
    <span className="inline-flex items-center gap-2">
      <Button type="button" variant="outline" disabled={pending} data-withdraw={draft ? 'draft' : 'sent'} onClick={() => {
        if (!window.confirm(t(draft ? 'discardConfirm' : 'withdrawConfirm'))) return;
        start(async () => {
          const r = await submissionEditAction({ op: 'withdraw', id, expectedVersion: version });
          const refused = refusal(r);
          setMessage(refused);
          const next = r.ok ? inAppHref(r.navigate) : null;
          if (next) router.push(next);
        });
      }}>{t(draft ? 'discardDraft' : 'withdraw')}</Button>
      {message && <span role="status" className="text-sm">{message}</span>}
    </span>
  );
}

/** A payroll administrator's decisions on one submission. Confirm only while a payroll of the month takes transactions. One that is with
 *  its submitter for correction can only be rejected (the submitter may have left). */
export function ReviewPanel({ id, version, status, monthOpen }: { id: string; version: number; status: string; monthOpen: boolean }) {
  const t = useTranslations('payroll.transactionSubmission');
  const router = useRouter();
  const refusal = useRefusal();
  const [pending, start] = useTransition();
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const act = (op: 'start' | 'return' | 'reject' | 'confirm', ok: string) => start(async () => {
    const r = await submissionReviewAction({ op, id, expectedVersion: version, reason: reason || undefined });
    const refused = refusal(r);
    setMessage(refused ?? ok);
    if (!refused) redrawPageKeepingFrame(router);
  });
  return (
    <div className="space-y-3" data-review-panel>
      {message && <p role="status" className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm">{message}</p>}
      {(status === 'submitted' || status === 'resubmitted') && <Button type="button" disabled={pending} onClick={() => act('start', t('reviewStarted'))}>{t('startReview')}</Button>}
      {status === 'returned' && <p className="text-sm text-muted-foreground">{t('returnedHint')}</p>}
      {(status === 'in_review' || status === 'returned') && (
        <div className="space-y-2">
          <label className="block space-y-1 text-sm">
            <span>{t('reason')}</span>
            <textarea className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} rows={3} />
          </label>
          <div className="flex flex-wrap gap-2">
            {status === 'in_review' && <>
              <Button type="button" disabled={pending || !monthOpen} onClick={() => act('confirm', t('confirmed'))}>{t('confirm')}</Button>
              <Button type="button" variant="outline" disabled={pending || !reason.trim()} onClick={() => act('return', t('returned'))}>{t('return')}</Button>
            </>}
            <Button type="button" variant="outline" disabled={pending || !reason.trim()} data-reject onClick={() => { if (window.confirm(t('rejectConfirm'))) act('reject', t('rejected')); }}>{t('reject')}</Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** What the check found, as the server read it (SubmissionCheck). */
type CheckView = { id: string; finished: boolean; checkedBy: string | null; checkedAt: string | null; rows: number; employees: number; total: string; valid: { rows: number; employees: number; total: string };
  invalid: { rows: number; total: string }; problems: { problem: string; rows: number }[]; same: number };

/** Send to Individual Transaction: the payroll cycle is chosen, every row is checked against it and what was found is shown; then
 *  a payroll administrator transfers all the rows, or knowingly only the valid ones. Another cycle can be chosen while rows are
 *  left: what was found is then no longer about it, so it is greyed out and the rows are checked again first. Nothing transferred
 *  yet: it can still be returned. Some rows transferred: the rest can be closed with a reason.
 *
 *  Nothing moves: every line of words has a place of its own height, both buttons are always there (off while they cannot be
 *  used) in two looks of the same size, and what the check found stands last, where its length pushes nothing down. */
export function TransferPanel({ id, version, company, payMonth, choices, savedCycle, cycle, check, checkRunning, transferRunning, openRows, transferredRows }: {
  id: string; version: number; company: string; payMonth: string;
  /** What to choose from, and the choice on the submission: a cycle's id, REGULAR_PAYROLL, or null while none is chosen. */
  choices: SubmissionPeriodChoices; savedCycle: string | null;
  /** What the choice on the submission is called. */
  cycle: string; check: CheckView | null; checkRunning: boolean; transferRunning: boolean; openRows: number; transferredRows: number;
}) {
  const t = useTranslations('payroll.transactionSubmission');
  const router = useRouter();
  const refusal = useRefusal();
  const [pending, start] = useTransition();
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  /** What was picked here; until then the choice on the submission shows. */
  const [picked, setPicked] = useState<string | null>(null);
  const act = (input: { op: 'check'; payrollCycleId?: string } | { op: 'return' | 'closeRest' } | { op: 'transfer'; checkId: string; validOnly: boolean }, ok: string | null) => start(async () => {
    const r = await submissionReviewAction({ ...input, id, expectedVersion: version, reason: reason.trim() || undefined });
    const refused = refusal(r);
    setMessage(refused ?? ok);
    if (!refused) { if (input.op !== 'check') setReason(''); redrawPageKeepingFrame(router); }
  });
  const money = (v: string) => Number(v).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const busy = checkRunning || transferRunning;
  // Every row went through, but the transfer stopped before that was recorded: the next press records it.
  const unrecorded = !busy && openRows === 0 && transferredRows > 0;
  const options = cycleOptions(choices, t('regularPayroll')), shown = cycleShown(choices, picked ?? savedCycle ?? '');
  const state = options.find((c) => c.id === shown)?.state, takes = state !== undefined && periodAcceptsTransactions(state);
  const found = !busy && check?.finished ? check : null, sendable = found && found.valid.rows > 0 ? found : null, changed = shown !== (savedCycle ?? '');
  const facts = found ? [['company', company], ['payMonth', payMonth], ['payCycle', cycle], ['employees', String(found.employees)], ['rows', String(found.rows)],
    ['total', money(found.total)]] as const : [];
  // One height whatever the words, the look and the theme (Atelier's own rule lets a main button grow with them).
  const wide = 'h-9! monolith:h-11! w-full whitespace-normal px-3 py-0! leading-tight lg:mt-6';
  return (
    <div className="space-y-4" data-transfer-panel>
      <h2 className="text-base font-semibold">{t('sendTitle')}</h2>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,20rem)_minmax(0,17rem)_minmax(0,17rem)]" data-send-row>
        <div className="space-y-1 text-sm sm:col-span-2 lg:col-span-1">
          <label className="block space-y-1">
            <span className="block h-5">{t('payCycle')}</span>
            {/* Safari lets the longest name stick out of the field and makes a phone's page wider: kept inside, with room for the focus ring. */}
            <span className="-m-1 block overflow-hidden p-1">
              <select className={inputCls} value={shown} disabled={pending || busy || unrecorded} data-cycle-select onChange={(e) => { setPicked(e.target.value); setMessage(null); }}>
                {!shown && <option value="">{t('choose')}</option>}
                {options.map((c) => <option key={c.id} value={c.id} disabled={!periodAcceptsTransactions(c.state)}>{`${c.name} (${t(`period.${c.state}` as never)})`}</option>)}
              </select>
            </span>
          </label>
          {!unrecorded && <p className={`h-12 overflow-y-auto text-xs sm:h-8 ${shown && !takes ? 'text-destructive' : 'text-muted-foreground'}`} data-cycle-state={state ?? (savedCycle && !shown ? 'cycleEnded' : 'none')}>
            {!shown ? t(savedCycle ? 'error.cycle' : 'cycleHint') : t(takes ? 'periodAccepts' : 'cycleClosed')}</p>}
        </div>
        <Button type="button" className={wide} variant={found && !changed ? 'secondary' : undefined} disabled={pending || busy || !(unrecorded || takes)} data-check={unrecorded ? 'record' : 'check'}
          onClick={() => act(unrecorded ? { op: 'check' } : { op: 'check', payrollCycleId: shown }, null)}>{t(unrecorded ? 'recordOutcome' : found && !changed ? 'checkAgain' : 'checkBefore')}</Button>
        {!unrecorded && <Button type="button" className={wide} disabled={pending || !sendable || changed || !takes} data-transfer={!sendable ? 'off' : sendable.invalid.rows ? 'valid' : 'all'} onClick={() => {
          if (sendable && window.confirm(t(sendable.invalid.rows ? 'transferValidConfirm' : 'transferConfirm', { left: sendable.invalid.rows }))) act({ op: 'transfer', checkId: sendable.id, validOnly: sendable.invalid.rows > 0 }, null);
        }}>{sendable ? t(sendable.invalid.rows ? 'transferValid' : 'transferAll', { count: sendable.valid.rows }) : t('transfer')}</Button>}
      </div>
      <div className="h-20 overflow-y-auto text-sm sm:h-10" data-send-status>
        {message ? <p role="status">{message}</p>
          : checkRunning ? <p role="status" data-check-running>{t('checkProgress', { done: check?.rows ?? 0, total: openRows })}</p>
            : transferRunning ? <p role="status" data-transfer-running>{t('transferProgress')}</p>
              : found && changed ? <p role="status" data-check-again>{t('cycleChangedCheckAgain')}</p>
                : found ? found.checkedBy && found.checkedAt && <p className="text-muted-foreground">{t('checkedBy', { name: found.checkedBy, at: formatDmyTime(found.checkedAt) })}</p>
                  : <p className="text-muted-foreground">{t(unrecorded ? 'outcomeMissing' : check ? 'checkUnfinished' : 'checkIntro')}</p>}
      </div>
      {!unrecorded && (
        <fieldset className="min-w-0 space-y-2 border-t border-border pt-3" disabled={busy} data-send-reason>
          <label className="block space-y-1 text-sm">
            <span>{t(transferredRows ? 'closeReason' : 'returnReason')}</span>
            <textarea className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} rows={2} />
          </label>
          {transferredRows > 0
            ? <Button type="button" variant="outline" disabled={pending || busy || !reason.trim()} data-close-rest onClick={() => {
                if (window.confirm(t('closeRestConfirm', { count: openRows }))) act({ op: 'closeRest' }, t('restClosedDone')); }}>{t('closeRest', { count: openRows })}</Button>
            : <Button type="button" variant="outline" disabled={pending || busy || !reason.trim()} data-return onClick={() => act({ op: 'return' }, t('returned'))}>{t('return')}</Button>}
        </fieldset>
      )}
      {found && (
        <div className={`space-y-3 border-t border-border pt-3 ${changed ? 'opacity-50' : ''}`} data-check-result={changed ? 'old' : 'current'}>
          <dl className="grid gap-3 text-sm sm:grid-cols-3 lg:grid-cols-6" data-check-facts>
            {facts.map(([key, value]) => <div key={key}><dt className="text-xs text-muted-foreground">{t(key)}</dt><dd className="font-medium tabular-nums">{value}</dd></div>)}
          </dl>
          <div role="status" data-check-summary className={`rounded-md border px-3 py-2 text-sm ${found.invalid.rows ? 'border-amber-300' : 'border-border'}`}>
            <p>{t('checkValid', { count: found.valid.rows, total: money(found.valid.total) })}
              {found.invalid.rows > 0 && <> {t('checkInvalid', { count: found.invalid.rows, total: money(found.invalid.total) })}</>} {t('checkNothingSent')}</p>
            {found.problems.length > 0 && <ul className="mt-1 list-disc ps-5" data-check-problems>
              {found.problems.map((p) => <li key={p.problem}>{t(`transferError.${p.problem}` as never)}: {p.rows}</li>)}
            </ul>}
            {found.same > 0 && <p className="mt-1" data-check-same>{t('checkSame', { count: found.same })}</p>}
          </div>
        </div>
      )}
    </div>
  );
}
