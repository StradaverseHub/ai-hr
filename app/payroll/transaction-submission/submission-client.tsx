'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { inAppHref, redrawPageKeepingFrame } from '@/lib/action-navigation';
import { formatDmy, formatDmyTime } from '@/lib/date-display';
import { periodAcceptsTransactions } from '@/lib/payroll-collecting-run';
import { PAY_PERIOD_RE, REGULAR_PAYROLL, cycleOptions, cycleShown, cycleState, isLateSubmission, submissionCutoffDate, type AfterCutoff,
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

/** Until when a configuration takes a new submission for a payroll month: a line of its own under the fields, which keeps its
 *  place (`className`) when there is nothing to say. */
export function SubmitBy({ config, payPeriod, today, className: place = 'min-h-8 text-xs sm:col-span-2 sm:min-h-4 lg:col-span-5' }: { config: ConfigChoice | undefined; payPeriod: string; today: string; className?: string }) {
  const t = useTranslations('payroll.transactionSubmission');
  const cutoffOn = submissionCutoffDate(payPeriod, config?.cutoffDay ?? null);
  if (!config || !cutoffOn) return <p className={place} />;
  const date = formatDmy(cutoffOn);
  if (!isLateSubmission(today, cutoffOn)) return <p className={`${place} text-muted-foreground`} data-submit-by={cutoffOn}>{t('submitBy', { date })}</p>;
  return config.afterCutoff === 'refuse'
    ? <p role="alert" className={`${place} text-destructive`} data-submit-by={cutoffOn} data-cutoff-passed>{t('submitByPassed', { date })}</p>
    : <p className={`${place} text-muted-foreground`} data-submit-by={cutoffOn}>{t('submitByLate', { date })}</p>;
}
/** A first submission for that month would be refused today. */
export const takesNoMore = (config: ConfigChoice | undefined, payPeriod: string, today: string): boolean =>
  config?.afterCutoff === 'refuse' && isLateSubmission(today, submissionCutoffDate(payPeriod, config.cutoffDay));

/** The payroll cycles of a company and month, asked again when either changes. */
function usePeriodChoices(companyId: string, payPeriod: string, initial: SubmissionPeriodChoices | null) {
  const [choices, setChoices] = useState<SubmissionPeriodChoices | null>(initial);
  const [loading, start] = useTransition();
  const shown = useRef(initial ? `${companyId}|${payPeriod}` : '');
  useEffect(() => {
    const wanted = `${companyId}|${payPeriod}`;
    if (shown.current === wanted) return;
    shown.current = wanted;
    if (!companyId || !PAY_PERIOD_RE.test(payPeriod)) { setChoices(null); return; }
    start(async () => {
      const r = await submissionLookupAction({ kind: 'periods', companyId, payPeriod });
      if (shown.current === wanted) setChoices(r.ok ? r.periods ?? null : null);
    });
  }, [companyId, payPeriod]);
  return { choices, loading };
}

/** Payroll cycle, with whether that payroll still takes transactions said below it. */
function CycleField({ choices, loading, value, onChange }: { choices: SubmissionPeriodChoices | null; loading: boolean; value: string; onChange: (id: string) => void }) {
  const t = useTranslations('payroll.transactionSubmission');
  const options = cycleOptions(choices, t('regularPayroll'));
  const state = cycleState(choices, value);
  return (
    <div className="space-y-1 text-sm">
      <label className="block space-y-1">
        <span>{t('payCycle')}</span>
        {choices && !choices.cycles.length
          ? <select name="payrollCycleId" className={inputCls} value="" disabled><option value="">{t('regularPayroll')}</option></select>
          : (
            <select name="payrollCycleId" className={inputCls} value={options.some((c) => c.id === value) ? value : ''} required disabled={loading || !choices} onChange={(e) => onChange(e.target.value)}>
              <option value="">{t('choose')}</option>
              {options.map((c) => <option key={c.id} value={c.id}>{periodAcceptsTransactions(c.state) ? c.name : `${c.name} (${t(`period.${c.state}` as never)})`}</option>)}
            </select>
          )}
      </label>
      {state && (periodAcceptsTransactions(state)
        ? <p className="text-xs text-muted-foreground" data-period-state={state}>{t('periodAccepts')}</p>
        : <p role="alert" className="text-xs text-destructive" data-period-state={state}>{t('error.periodClosed')}</p>)}
    </div>
  );
}
const canUse = (choices: SubmissionPeriodChoices | null, cycleId: string) => { const state = cycleState(choices, cycleId); return state !== undefined && periodAcceptsTransactions(state); };

/** The draft's configuration, payroll month, cycle and description. Its rows stay as they are and are checked again when it is
 *  sent. Without a configuration (it was started before submissions had one, or that one no longer gives access) one is chosen here. */
export function HeaderEditor({ id, version, company, companyId, configs, configId: savedConfig, payPeriod: savedPeriod, cycleId: savedCycle, description: savedDescription, choices: firstChoices,
  importing, today }: {
  id: string; version: number; company: string; companyId: string; configs: ConfigChoice[]; configId: string | null; payPeriod: string; cycleId: string | null; description: string | null;
  choices: SubmissionPeriodChoices | null; importing: boolean;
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
  const [picked, setPicked] = useState(savedCycle ?? REGULAR_PAYROLL);
  const [description, setDescription] = useState(savedDescription ?? '');
  const { choices, loading } = usePeriodChoices(companyId, payPeriod, firstChoices);
  const cycleId = cycleShown(choices, picked);
  const changed = configId !== (savedConfig ?? '') || payPeriod !== savedPeriod || (cycleId || REGULAR_PAYROLL) !== (savedCycle ?? REGULAR_PAYROLL) || description !== (savedDescription ?? '');
  return (
    <fieldset className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5" disabled={pending || importing} data-header-editor>
      <label className="space-y-1 text-sm"><span>{t('configuration')}</span>
        <select className={inputCls} required value={configId} onChange={(e) => setConfigId(e.target.value)} data-header-config>
          {!savedConfig && <option value="">{t('choose')}</option>}
          {configs.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select></label>
      <label className="space-y-1 text-sm"><span>{t('company')}</span><input className={inputCls} value={company} readOnly disabled /></label>
      <label className="space-y-1 text-sm"><span>{t('payMonth')}</span>
        <input type="month" className={inputCls} required value={payPeriod} onChange={(e) => setPayPeriod(e.target.value)} /></label>
      <CycleField choices={choices} loading={loading} value={cycleId} onChange={setPicked} />
      <label className="space-y-1 text-sm"><span>{t('descriptionLabel')}</span>
        <input className={inputCls} maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} /></label>
      {today && <SubmitBy config={configs.find((c) => c.id === configId)} payPeriod={payPeriod} today={today} />}
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2 lg:col-span-5">
        <Button type="button" variant="outline" disabled={!changed || !configId || loading || !canUse(choices, cycleId)} onClick={() => start(async () => {
          const r = await submissionEditAction({ op: 'header', id, expectedVersion: version, configId, payPeriod, payrollCycleId: cycleId || null, description });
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

/** A payroll administrator's decisions on one submission. Confirm only while its payroll takes transactions. One that is with
 *  its submitter for correction can only be rejected (the submitter may have left). */
export function ReviewPanel({ id, version, status, periodOpen }: { id: string; version: number; status: string; periodOpen: boolean }) {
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
              <Button type="button" disabled={pending || !periodOpen} onClick={() => act('confirm', t('confirmed'))}>{t('confirm')}</Button>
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

/** Send to Individual Transaction: every row is checked first and what was found is shown; then a payroll administrator
 *  transfers all the rows, or knowingly only the valid ones. Nothing transferred yet: it can still be returned. Some rows
 *  transferred: the rest can be closed with a reason. */
export function TransferPanel({ id, version, periodOpen, company, payMonth, cycle, check, checkRunning, transferRunning, openRows, transferredRows }: {
  id: string; version: number; periodOpen: boolean; company: string; payMonth: string; cycle: string | null; check: CheckView | null; checkRunning: boolean; transferRunning: boolean;
  openRows: number; transferredRows: number;
}) {
  const t = useTranslations('payroll.transactionSubmission');
  const router = useRouter();
  const refusal = useRefusal();
  const [pending, start] = useTransition();
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const act = (input: { op: 'check' | 'return' | 'closeRest' } | { op: 'transfer'; checkId: string; validOnly: boolean }, ok: string | null) => start(async () => {
    const r = await submissionReviewAction({ ...input, id, expectedVersion: version, reason: reason.trim() || undefined });
    const refused = refusal(r);
    setMessage(refused ?? ok);
    if (!refused) { setReason(''); redrawPageKeepingFrame(router); }
  });
  const money = (v: string) => Number(v).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const busy = checkRunning || transferRunning;
  // Every row went through, but the transfer stopped before that was recorded: the next press records it.
  const unrecorded = !busy && openRows === 0 && transferredRows > 0;
  const found = !busy && check?.finished ? check : null;
  const facts = found ? [['company', company], ['payMonth', payMonth], ['payCycle', cycle ?? t('regularPayroll')], ['employees', String(found.employees)], ['rows', String(found.rows)],
    ['total', money(found.total)]] as const : [];
  return (
    <div className="space-y-4" data-transfer-panel>
      <h2 className="text-base font-semibold">{t('sendTitle')}</h2>
      {message && <p role="status" className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm">{message}</p>}
      {checkRunning && <p role="status" className="text-sm" data-check-running>{t('checkProgress', { done: check?.rows ?? 0, total: openRows })}</p>}
      {transferRunning && <p role="status" className="text-sm" data-transfer-running>{t('transferProgress')}</p>}
      {!busy && !found && <p className="text-sm text-muted-foreground">{t(unrecorded ? 'outcomeMissing' : check ? 'checkUnfinished' : 'checkIntro')}</p>}
      {found && (
        <div className="space-y-3" data-check-result>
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
          {found.checkedBy && found.checkedAt && <p className="text-xs text-muted-foreground">{t('checkedBy', { name: found.checkedBy, at: formatDmyTime(found.checkedAt) })}</p>}
        </div>
      )}
      {!busy && (
        <div className="flex flex-wrap gap-2">
          {found && found.valid.rows > 0 && (
            <Button type="button" disabled={pending || !periodOpen} data-transfer={found.invalid.rows ? 'valid' : 'all'} onClick={() => {
              if (window.confirm(t(found.invalid.rows ? 'transferValidConfirm' : 'transferConfirm', { left: found.invalid.rows }))) act({ op: 'transfer', checkId: found.id, validOnly: found.invalid.rows > 0 }, null);
            }}>{t(found.invalid.rows ? 'transferValid' : 'transferAll', { count: found.valid.rows })}</Button>
          )}
          <Button type="button" variant={found ? 'outline' : undefined} disabled={pending || !(periodOpen || unrecorded)} data-check={unrecorded ? 'record' : 'check'} onClick={() => act({ op: 'check' }, null)}>
            {t(unrecorded ? 'recordOutcome' : found ? 'checkAgain' : 'checkBefore')}</Button>
        </div>
      )}
      {!busy && !unrecorded && (
        <div className="space-y-2 border-t border-border pt-3">
          <label className="block space-y-1 text-sm">
            <span>{t(transferredRows ? 'closeReason' : 'returnReason')}</span>
            <textarea className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} rows={2} />
          </label>
          {transferredRows > 0
            ? <Button type="button" variant="outline" disabled={pending || !reason.trim()} data-close-rest onClick={() => {
                if (window.confirm(t('closeRestConfirm', { count: openRows }))) act({ op: 'closeRest' }, t('restClosedDone')); }}>{t('closeRest', { count: openRows })}</Button>
            : <Button type="button" variant="outline" disabled={pending || !reason.trim()} data-return onClick={() => act({ op: 'return' }, t('returned'))}>{t('return')}</Button>}
        </div>
      )}
    </div>
  );
}
