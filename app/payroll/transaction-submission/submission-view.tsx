import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { SUBMISSION_LINES_PAGE, currencyMark, isOpenSubmission, isTransferable, submissionTone } from '@/lib/payroll-txn-submission-model';
import { BulkJobWatch } from '@/components/bulk-job-watch';
import { formatDmy, formatDmyTime } from '@/lib/date-display';
import { Badge, Card, tableWrapCls, tbodyCls, theadCls } from '@/components/ui';
import type { SubmissionDetail } from '@/packs/payroll/service';
import { RemoveRowButton } from './submission-client';

/** Whether anything can still happen to it: a partly transferred submission whose remaining rows were closed is finished. */
export const stillOpen = (x: Pick<SubmissionDetail, 'status' | 'restClosedAt' | 'purged'>) => isOpenSubmission(x.status) && !x.restClosedAt && !x.purged;

/**
 * Boards 6e7d2d2f and aa66fa72 — what the submitter's page (/payroll/my-transaction-submission/[submissionId]) and HR's review page
 * (/payroll/transaction-submission/[submissionId]) both show of one submission: its state, its rows a page at a time, its
 * files and its history. Server-rendered from the ONE read (getSubmission); no read of its own.
 */

/** Status, late mark and whether the payroll still takes transactions, beside the page title: for HR the cycle they chose, for its
 *  submitter (and while none is chosen) the month. */
export async function SubmissionBadges({ x, own = false }: { x: SubmissionDetail; own?: boolean }) {
  const t = await getTranslations('payroll.transactionSubmission');
  // A payroll that was processed but not closed still takes transactions; only HR is told it was processed.
  const state = x.periodState === 'processed' && !x.reviewer ? 'open' : x.periodState;
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Badge variant={submissionTone(x.status, own)}>{t(`status.${x.status}` as never)}</Badge>
      {x.restClosedAt && <Badge data-rest-closed>{t('restClosed')}</Badge>}
      {x.late && <Badge variant="warning" data-submission-late>{t('late')}</Badge>}
      {state && stillOpen(x) && (
        <Badge variant={state === 'open' || state === 'processed' ? 'success' : 'danger'} data-period-state={state}>{t(`period.${state}` as never)}</Badge>
      )}
    </span>
  );
}

export async function SubmissionNotices({ x }: { x: SubmissionDetail }) {
  const t = await getTranslations('payroll.transactionSubmission');
  const job = x.importJob;
  const importing = job?.running === true;
  const open = stillOpen(x);
  return (
    <>
      {open && x.periodState !== null && !x.monthOpen && (
        <Card role="alert" className="border-destructive/50 p-4 text-sm text-destructive" data-period-closed>{t('error.periodClosed')}</Card>
      )}
      {open && x.periodState === 'cycleEnded' && <Card role="alert" className="border-destructive/50 p-4 text-sm text-destructive" data-cycle-ended>{t('error.cycle')}</Card>}
      {x.late && x.cutoffOn && <p className="text-sm text-muted-foreground">{t('lateHint', { date: formatDmy(x.cutoffOn) })}</p>}
      {x.duplicates > 0 && <Card className="p-3 text-sm" data-submission-duplicates>{t('duplicatesFound', { count: x.duplicates })}</Card>}
      {job && (
        <Card className="space-y-2 p-4 text-sm" data-submission-import-job={job.state}>
          <BulkJobWatch running={importing} />
          {importing
            ? <p role="status">{job.stepsTotal > 0 ? t('importProgress', { done: job.stepsDone, total: job.stepsTotal }) : t('importPreparing')}</p>
            : job.state === 'completed'
              ? <p role="status">{t('importFinished', { added: Number(job.counters.added ?? 0), refused: Number(job.counters.refused ?? 0) + Number(job.counters.refusedLater ?? 0) })}</p>
              : <p role="status" className="text-destructive">{t('importStopped')}</p>}
          {!importing && job.errorsTotal > job.errors.length && <p className="text-xs text-muted-foreground">{t('importErrorsKept', { kept: job.errors.length, total: job.errorsTotal })}</p>}
        </Card>
      )}
      {x.decisionReason && (x.status === 'returned' || x.status === 'rejected') && (
        <Card className="border-amber-300 p-4 text-sm"><strong>{t(x.status === 'returned' ? 'returnedReason' : 'rejectedReason')}</strong> {x.decisionReason}</Card>
      )}
      {x.description && <p className="text-sm">{x.description}</p>}
    </>
  );
}

/** For its submitter: how far it is, and that it can only be viewed once it is with HR (the server refuses a change as well). */
export async function SubmissionViewOnly({ x }: { x: SubmissionDetail }) {
  const t = await getTranslations('payroll.transactionSubmission');
  const says = x.status === 'submitted' || x.status === 'resubmitted' ? 'viewOnly.sent' : x.status === 'in_review' ? 'viewOnly.inReview' : x.status === 'transferred' ? 'viewOnly.transferred'
    : x.restClosedAt ? 'viewOnly.restClosed' : isTransferable(x.status) ? 'viewOnly.confirmed' : x.status === 'rejected' ? 'viewOnly.rejected' : x.status === 'withdrawn' ? 'viewOnly.withdrawn' : null;
  return says && <Card className="p-4 text-sm" data-view-only={x.status}>{t(says)}</Card>;
}

/** One page of the rows. `own` is how its submitter sees them. With `editable` each can be ticked, changed (?edit=) or removed. */
export async function SubmissionRows({ x, basePath, own = false, editable = false, editing = null }: { x: SubmissionDetail; basePath: string; own?: boolean; editable?: boolean; editing?: string | null }) {
  const t = await getTranslations('payroll.transactionSubmission');
  const money = (v: string | null) => (v == null ? t('pricedByPayItemShort') : Number(v).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const lineHref = (n: number) => `${basePath}/${x.id}${n > 1 ? `?from=${n}` : ''}`;
  const editHref = (id: string) => `${basePath}/${x.id}?${x.lineFrom > 1 ? `from=${x.lineFrom}&` : ''}edit=${id}#row-editor`;
  const duplicates = !own || x.duplicates > 0;
  const firstShown = x.lines[0]?.lineNo ?? 0, lastShown = x.lines[x.lines.length - 1]?.lineNo ?? 0;
  return (
    <section className="space-y-2">
      <h2 className="text-base font-semibold">{t('rowsTitle', { count: x.lineCount })}</h2>
      <div className={tableWrapCls}>
        <table className="w-full text-sm" data-submission-lines>
          <thead className={theadCls}>
            <tr>
              {editable && <th className="px-2 py-2"><span className="sr-only">{t('select')}</span></th>}
              <th className="px-2 py-2">#</th>
              {!own && <th className="px-2 py-2">{t('employeeId')}</th>}
              <th className="px-2 py-2">{t('employee')}</th>
              <th className="px-2 py-2">{t('payItem')}</th>
              <th className="px-2 py-2">{t('effectiveDate')}</th>
              <th className="px-2 py-2">{t('inputType')}</th>
              <th className="px-2 py-2 text-right">{t('quantity')}</th>
              <th className="px-2 py-2 text-right">{own ? t('amountIn', { currency: currencyMark(x.currency) }) : t('amount')}</th>
              <th className="px-2 py-2">{t('remarks')}</th>
              {!editable && <th className="px-2 py-2">{t(own ? 'processing' : x.check ? 'checkColumn' : 'transfer')}</th>}
              {duplicates && <th className="px-2 py-2">{t('duplicatesColumn')}</th>}
              {editable && <th className="px-2 py-2">{t('actionColumn')}</th>}
            </tr>
          </thead>
          <tbody className={tbodyCls}>
            {x.lines.map((l) => (
              <tr key={l.id} data-line-id={l.id} aria-current={editing === l.id ? 'true' : undefined} className={editing === l.id ? 'bg-accent/50' : undefined}>
                {editable && <td className="px-2 py-1"><input type="checkbox" data-line-select value={l.id} aria-label={t('select')} /></td>}
                <td className="px-2 py-1 tabular-nums">{l.lineNo}</td>
                {!own && <td className="px-2 py-1">{l.employeeCode ?? '—'}</td>}
                <td className="px-2 py-1">{own ? [l.employeeCode, l.employeeName].filter(Boolean).join(' ') : l.employeeName}</td>
                <td className="px-2 py-1">{l.payItemCode} · {l.payItemName}</td>
                <td className="px-2 py-1 tabular-nums">{formatDmy(l.txnDate)}</td>
                <td className="px-2 py-1">{l.unit ? t(`unit.${l.unit}` as never) : l.amount != null ? t('unit.amount') : '—'}</td>
                <td className="px-2 py-1 text-right tabular-nums">{l.quantity ?? '—'}</td>
                <td className="px-2 py-1 text-right tabular-nums">{money(l.amount)}{l.amount == null && l.check?.amount != null && <div>{money(l.check.amount)}</div>}
                  {l.check?.problem === 'amountDiffers' && <div className="text-xs text-muted-foreground" data-line-calculated>{t('calculatedAmount', { amount: money(l.check.amount) })}</div>}</td>
                <td className="px-2 py-1">{l.remarks ?? '—'}</td>
                {!editable && <td className="px-2 py-1" data-line-check={l.check ? l.check.problem ?? 'valid' : undefined}>
                  {l.txnId ? (l.txnRemoved ? <span className="text-muted-foreground" data-line-removed>{t('lineRemoved')}</span> : own ? <Badge variant="success">{t('lineTransferred')}</Badge> : t('lineTransferred'))
                    : l.closedReason ? <span data-line-closed>{t('lineClosed')}: {l.closedReason}</span>
                      : l.check && !l.check.problem ? <Badge variant="success">{t('valid')}</Badge>
                        : l.check?.problem ?? l.transferError ? <span className="text-destructive">{t(`transferError.${l.check?.problem ?? l.transferError}` as never)}</span> : '—'}
                  {l.check?.sameTxnId && <div data-line-same><Badge variant="warning">{t('sameTxn')}</Badge></div>}
                </td>}
                {duplicates && <td className="px-2 py-1" data-line-duplicate={l.duplicateOf ? 'yes' : undefined}>
                  {!l.duplicateOf ? '—' : 'reference' in l.duplicateOf
                    ? <span title={t('duplicateOfSubmission', { reference: l.duplicateOf.reference })}><Badge variant="warning">{t('possibleDuplicate')}</Badge>{' '}
                        <a className="text-primary hover:underline" href={`/payroll/transaction-submission/${l.duplicateOf.submissionId}`}>{l.duplicateOf.reference}</a></span>
                    : <span title={t('duplicateOfTxn')}><Badge variant="warning">{t('possibleDuplicate')}</Badge></span>}
                </td>}
                {editable && (
                  <td className="whitespace-nowrap px-2 py-1">
                    <Link prefetch={false} scroll={false} className="text-primary hover:underline" href={editHref(l.id)} data-line-edit>{t('editRow')}</Link>{' · '}
                    <RemoveRowButton id={x.id} version={x.version} lineId={l.id} lineNo={l.lineNo} />
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!x.lines.length && <p className="text-sm text-muted-foreground">{t('noRows')}</p>}
      {x.lineCount > SUBMISSION_LINES_PAGE && (
        <nav className="flex flex-wrap items-center gap-3 text-sm" data-submission-rows-pager>
          <span className="text-muted-foreground">{t('rowsPage', { from: firstShown, to: lastShown, total: x.lineCount })}</span>
          {x.prevLineFrom != null && <a className="text-primary hover:underline" href={lineHref(x.prevLineFrom)}>{t('previousRows')}</a>}
          {x.nextLineFrom != null && <a className="text-primary hover:underline" href={lineHref(x.nextLineFrom)}>{t('nextRows')}</a>}
        </nav>
      )}
    </section>
  );
}

/** Its files and history. The files are left out (`files`) where the workspace above already lists them. */
export async function SubmissionRecord({ x, files = true }: { x: SubmissionDetail; files?: boolean }) {
  const t = await getTranslations('payroll.transactionSubmission');
  return (
    <>
      {files && <section className="space-y-2">
        <h2 className="text-base font-semibold">{t('attachments')}</h2>
        {x.attachments.length ? (
          <ul className="space-y-1 text-sm">
            {x.attachments.map((a) => <li key={a.id}><a className="text-primary hover:underline" href={`/payroll/transaction-submission/attachments/${a.id}`}>{a.fileName}</a>
              <span className="text-muted-foreground"> · {Math.ceil(a.sizeBytes / 1024)} KB · {formatDmyTime(a.uploadedAt)}</span></li>)}
          </ul>
        ) : <p className="text-sm text-muted-foreground">{t('noAttachments')}</p>}
      </section>}
      {x.sentUnder.length > 0 && (
        <section className="space-y-2" data-sent-under>
          <h2 className="text-base font-semibold">{t('sentUnder')}</h2>
          <p className="text-xs text-muted-foreground">{t('sentUnderHelp')}</p>
          <ul className="space-y-1 text-sm">
            {x.sentUnder.map((u, i) => (
              <li key={i}>
                <strong className="font-medium">{u.name}</strong> <span className="text-xs text-muted-foreground">{t('sentUnderRound', { round: u.round })}</span>
                {u.masters.length > 0 && <div className="text-xs text-muted-foreground">{t('settings.masters')}: {u.masters.join(', ')}</div>}
                <div className="text-xs text-muted-foreground">{t('settings.payItemsTitle')}: {u.payItems.join(', ') || '—'}</div>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="space-y-2">
        <h2 className="text-base font-semibold">{t('history')}</h2>
        <ul className="space-y-1 text-sm" data-submission-history>
          {x.history.map((h, i) => <li key={i}>{formatDmyTime(h.at)} · {t(`action.${h.action}` as never, { cycle: h.cycleName ?? t('regularPayroll') } as never)} · {h.actor}{h.reason ? ` — ${h.reason}` : ''}
            {h.action === 'checked' && h.counts ? ` (${t('checkedCounts', { rows: Number(h.counts.rows ?? 0), invalid: Number(h.counts.invalid ?? 0) })})` : ''}</li>)}
        </ul>
        {x.versions.length > 0 && <p className="text-xs text-muted-foreground">{t('versions', { list: x.versions.map((v) => t('versionItem', { round: v.round, rows: v.rows })).join(', ') })}</p>}
      </section>
    </>
  );
}
