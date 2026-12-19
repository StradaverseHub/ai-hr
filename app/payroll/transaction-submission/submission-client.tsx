'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import { ATTACHMENT_ACCEPT, SUBMISSION_IMPORT_JOB_MAX_CSV_BYTES, type PayItemEntry } from '@/lib/payroll-txn-submission-model';
import { inputCls } from '@/components/ui';
import { Button } from '@/components/ui/button';
import { submissionAttachmentAction, submissionEditAction, submissionLookupAction, submissionReviewAction, submissionSettingsAction,
  type SubmissionActionResult } from './actions';

/**
 * Board 6e7d2d2f — the islands of Payroll › Transaction Submission. They hold no figures of their own: every row is
 * validated and stored by the server (core/payroll-txn-submission.ts), and after each change the page below the app
 * frame is drawn again (redrawPageKeepingFrame) so the table shows what the server saved.
 */
type PayItem = { id: string; code: string; name: string; entry: PayItemEntry };
type Employee = { employmentId: string; employeeCode: string | null; name: string; employedInPeriod: boolean };

function useRefusal() {
  const t = useTranslations('payroll.transactionSubmission');
  return (r: SubmissionActionResult | { ok: false; code: string }) => {
    if (r.ok) return null;
    const problems = 'problems' in r && r.problems?.length ? ` ${r.problems.map((p) => t(`problem.${p}` as never)).join(' ')}` : '';
    const columns = 'columns' in r && r.columns?.length ? ` (${r.columns.join(', ')})` : '';
    return `${t(`error.${r.code}` as never)}${columns}${problems}`;
  };
}

/** The submitter's editor of a draft or returned submission: add a row, import the template, attach files, Submit. */
export function SubmissionEditor({ id, version, companyId, payPeriod, payItems, lineIds, canRemoveAttachments, attachments, importing = false, importErrors: jobErrors = [] }: {
  id: string; version: number; companyId: string; payPeriod: string; payItems: PayItem[]; lineIds: string[];
  canRemoveAttachments: boolean; attachments: { id: string; fileName: string }[];
  /** A background import of a large file is running (the page follows it); its refused rows once it finished. */
  importing?: boolean; importErrors?: { rowNumber: number; employeeCode: string; payItem: string; problems: string[] }[];
}) {
  const t = useTranslations('payroll.transactionSubmission');
  const router = useRouter();
  const refusal = useRefusal();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [term, setTerm] = useState('');
  const [found, setFound] = useState<Employee[]>([]);
  const [employee, setEmployee] = useState<Employee | null>(null);
  const [componentId, setComponentId] = useState(payItems[0]?.id ?? '');
  const [txnDate, setTxnDate] = useState(`${payPeriod}-01`);
  const [quantity, setQuantity] = useState('');
  const [amount, setAmount] = useState('');
  const [remarks, setRemarks] = useState('');
  const [ownErrors, setImportErrors] = useState<{ rowNumber: number; employeeCode: string; payItem: string; problems: string[] }[] | null>(null);
  const importErrors = ownErrors ?? jobErrors;
  const item = payItems.find((p) => p.id === componentId);
  const done = (r: SubmissionActionResult, ok?: string) => {
    const refused = refusal(r);
    setMessage(refused ?? ok ?? null);
    if (!refused) redrawPageKeepingFrame(router);
    return !refused;
  };

  const search = () => start(async () => {
    if (term.trim().length < 2) return;
    const r = await submissionLookupAction({ kind: 'employees', companyId, payPeriod, term });
    setFound(r.ok ? r.employees ?? [] : []);
    if (!r.ok) setMessage(t(`error.${r.code}` as never));
  });
  const addLine = () => start(async () => {
    if (!employee || !item) { setMessage(t('problem.employee')); return; }
    const r = await submissionEditAction({ op: 'addLine', id, expectedVersion: version, line: {
      employmentId: employee.employmentId, componentId, txnDate,
      unit: item.entry.mode === 'quantity' ? item.entry.unit : quantity ? 'qty' : null,
      quantity: item.entry.mode === 'none' ? null : quantity || null, amount: item.entry.mode === 'amount' ? amount || null : null, remarks: remarks || null } });
    const dup = r.ok && r.duplicates ? ` ${t('duplicatesFound', { count: r.duplicates })}` : '';
    if (done(r, `${t('lineAdded')}${dup}`)) { setQuantity(''); setAmount(''); setRemarks(''); }
  });
  const importFile = (file: File) => start(async () => {
    const { workbookToCsvText } = await import('@/lib/spreadsheet');
    const csvText = await workbookToCsvText(await file.arrayBuffer());
    if (csvText.length > SUBMISSION_IMPORT_JOB_MAX_CSV_BYTES) { setMessage(t('error.tooManyRows')); return; }
    const r = await submissionEditAction({ op: 'import', id, expectedVersion: version, csvText });
    setImportErrors(r.ok ? r.errors ?? [] : []);
    // A file of more than 2,000 rows is added in the background: the page shows its progress until it finishes.
    done(r, r.ok ? (r.jobId ? t('importQueued') : `${t('imported', { added: r.added ?? 0, refused: r.errors?.length ?? 0 })}${r.duplicates ? ` ${t('duplicatesFound', { count: r.duplicates })}` : ''}`) : undefined);
  });
  const downloadErrors = () => {
    const quote = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const csv = [[t('errorsFile.row'), t('errorsFile.employeeId'), t('errorsFile.payItem'), t('errorsFile.reason')].map(quote).join(','),
      ...importErrors.map((e) => [String(e.rowNumber), e.employeeCode, e.payItem, e.problems.map((p) => t(`problem.${p}` as never)).join(' ')].map(quote).join(','))].join('\r\n');
    const url = URL.createObjectURL(new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: 'transaction-submission-errors.csv' });
    a.click();
    URL.revokeObjectURL(url);
  };
  const attach = (file: File) => start(async () => {
    const form = new FormData();
    form.set('id', id);
    form.set('file', file);
    done(await submissionAttachmentAction(form), t('attached'));
  });

  return (
    <div className="space-y-4" data-submission-editor>
      {message && <p role="status" className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm">{message}</p>}
      <fieldset className="grid gap-3 rounded-md border border-border p-3 md:grid-cols-3" disabled={pending}>
        <legend className="px-1 text-sm font-medium">{t('addLine')}</legend>
        <label className="space-y-1 text-sm md:col-span-3">
          <span>{t('employee')}</span>
          <span className="flex gap-2">
            <input className={inputCls} value={term} onChange={(e) => setTerm(e.target.value)} placeholder={t('employeeSearch')} maxLength={100}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); search(); } }} />
            <Button type="button" variant="outline" onClick={search}>{t('search')}</Button>
          </span>
          {found.length > 0 && (
            <select className={inputCls} value={employee?.employmentId ?? ''} onChange={(e) => setEmployee(found.find((f) => f.employmentId === e.target.value) ?? null)}>
              <option value="">{t('choose')}</option>
              {found.map((f) => <option key={f.employmentId} value={f.employmentId} disabled={!f.employedInPeriod}>
                {f.employeeCode ?? '—'} · {f.name}{f.employedInPeriod ? '' : ` (${t('problem.employeeNotEmployed')})`}</option>)}
            </select>
          )}
        </label>
        <label className="space-y-1 text-sm">
          <span>{t('payItem')}</span>
          <select className={inputCls} value={componentId} onChange={(e) => setComponentId(e.target.value)}>
            {payItems.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span>{t('effectiveDate')}</span>
          <input type="date" className={inputCls} value={txnDate} onChange={(e) => setTxnDate(e.target.value)} />
        </label>
        {item?.entry.mode !== 'none' && (
          <label className="space-y-1 text-sm">
            <span>{item?.entry.mode === 'quantity' ? t(`unit.${item.entry.unit}` as never) : t('quantityOptional')}</span>
            <input inputMode="decimal" className={inputCls} value={quantity} onChange={(e) => setQuantity(e.target.value)} />
          </label>
        )}
        {item?.entry.mode === 'amount' && (
          <label className="space-y-1 text-sm">
            <span>{t('amount')}</span>
            <input inputMode="decimal" className={inputCls} value={amount} onChange={(e) => setAmount(e.target.value)} />
          </label>
        )}
        {item && item.entry.mode !== 'amount' && <p className="text-xs text-muted-foreground md:col-span-3">{t('pricedByPayItem')}</p>}
        <label className="space-y-1 text-sm md:col-span-2">
          <span>{t('remarks')}</span>
          <input className={inputCls} value={remarks} onChange={(e) => setRemarks(e.target.value)} maxLength={500} />
        </label>
        <div className="flex items-end"><Button type="button" onClick={addLine}>{t('add')}</Button></div>
      </fieldset>

      <fieldset className="space-y-2 rounded-md border border-border p-3" disabled={pending || importing}>
        <legend className="px-1 text-sm font-medium">{t('importTitle')}</legend>
        <p className="text-sm text-muted-foreground">{t('importHelp')}</p>
        <div className="flex flex-wrap items-center gap-3">
          <a className="text-sm text-primary hover:underline" href={`/payroll/transaction-submission/template?company=${companyId}`}>{t('downloadTemplate')}</a>
          <input type="file" accept=".xlsx,.xls,.csv" aria-label={t('importTitle')}
            onChange={(e) => { const f = e.target.files?.[0]; if (f) importFile(f); e.target.value = ''; }} />
        </div>
        {importErrors.length > 0 && (
          <div className="space-y-2">
            <p className="text-sm">{t('importErrors', { count: importErrors.length })}</p>
            <Button type="button" variant="outline" onClick={downloadErrors}>{t('downloadErrors')}</Button>
            <ul className="max-h-48 overflow-auto text-xs">
              {importErrors.slice(0, 50).map((e) => <li key={e.rowNumber}>{t('importErrorRow', { row: e.rowNumber, employee: e.employeeCode || '—', payItem: e.payItem || '—' })}{' '}
                {e.problems.map((p) => t(`problem.${p}` as never)).join(' ')}</li>)}
            </ul>
          </div>
        )}
      </fieldset>

      <fieldset className="space-y-2 rounded-md border border-border p-3" disabled={pending}>
        <legend className="px-1 text-sm font-medium">{t('attachments')}</legend>
        <input type="file" accept={ATTACHMENT_ACCEPT} aria-label={t('attachments')}
          onChange={(e) => { const f = e.target.files?.[0]; if (f) attach(f); e.target.value = ''; }} />
        <p className="text-xs text-muted-foreground">{t('attachmentHelp')}</p>
        {canRemoveAttachments && attachments.map((a) => (
          <Button key={a.id} type="button" variant="outline" size="sm"
            onClick={() => start(async () => { done(await submissionEditAction({ op: 'removeAttachment', id, attachmentId: a.id })); })}>
            {t('removeFile', { name: a.fileName })}
          </Button>
        ))}
      </fieldset>

      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={pending || importing} onClick={() => start(async () => { done(await submissionEditAction({ op: 'submit', id, expectedVersion: version }), t('submitted')); })}>
          {t('submit')}
        </Button>
        {lineIds.length > 0 && (
          <Button type="button" variant="outline" disabled={pending || importing}
            onClick={() => start(async () => {
              const checked = [...document.querySelectorAll<HTMLInputElement>('input[data-line-select]:checked')].map((i) => i.value);
              if (!checked.length) { setMessage(t('selectRows')); return; }
              done(await submissionEditAction({ op: 'removeLines', id, expectedVersion: version, lineIds: checked }));
            })}>
            {t('removeSelected')}
          </Button>
        )}
      </div>
    </div>
  );
}

/** Withdraw, for the submitter before review starts. */
export function WithdrawButton({ id, version }: { id: string; version: number }) {
  const t = useTranslations('payroll.transactionSubmission');
  const router = useRouter();
  const refusal = useRefusal();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  return (
    <span className="inline-flex items-center gap-2">
      <Button type="button" variant="outline" disabled={pending} onClick={() => {
        if (!window.confirm(t('withdrawConfirm'))) return;
        start(async () => {
          const r = await submissionEditAction({ op: 'withdraw', id, expectedVersion: version });
          const refused = refusal(r);
          setMessage(refused);
          if (!refused) redrawPageKeepingFrame(router);
        });
      }}>{t('withdraw')}</Button>
      {message && <span role="status" className="text-sm">{message}</span>}
    </span>
  );
}

/** A reviewer's decisions on one submission. */
export function ReviewPanel({ id, version, status, canConfirm, canTransfer }: {
  id: string; version: number; status: string; canConfirm: boolean; canTransfer: boolean;
}) {
  const t = useTranslations('payroll.transactionSubmission');
  const router = useRouter();
  const refusal = useRefusal();
  const [pending, start] = useTransition();
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const act = (op: 'start' | 'return' | 'reject' | 'confirm' | 'transfer', ok: string) => start(async () => {
    const r = await submissionReviewAction({ op, id, expectedVersion: version, reason: reason || undefined });
    const refused = refusal(r);
    setMessage(refused ?? ok);
    if (!refused) redrawPageKeepingFrame(router);
  });
  return (
    <div className="space-y-3" data-review-panel>
      {message && <p role="status" className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm">{message}</p>}
      {(status === 'submitted' || status === 'resubmitted') && <Button type="button" disabled={pending} onClick={() => act('start', t('reviewStarted'))}>{t('startReview')}</Button>}
      {status === 'in_review' && (
        <div className="space-y-2">
          <label className="block space-y-1 text-sm">
            <span>{t('reason')}</span>
            <textarea className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} rows={3} />
          </label>
          <div className="flex flex-wrap gap-2">
            {canConfirm && <Button type="button" disabled={pending} onClick={() => act('confirm', t('confirmed'))}>{t('confirm')}</Button>}
            <Button type="button" variant="outline" disabled={pending || !reason.trim()} onClick={() => act('return', t('returned'))}>{t('return')}</Button>
            <Button type="button" variant="outline" disabled={pending || !reason.trim()} onClick={() => { if (window.confirm(t('rejectConfirm'))) act('reject', t('rejected')); }}>{t('reject')}</Button>
          </div>
          {!canConfirm && <p className="text-xs text-muted-foreground">{t('selfConfirmHint')}</p>}
        </div>
      )}
      {(status === 'confirmed' || status === 'partly_transferred') && (
        canTransfer
          ? <Button type="button" disabled={pending} onClick={() => { if (window.confirm(t('transferConfirm'))) act('transfer', t('transferStarted')); }}>{t('transfer')}</Button>
          : <p className="text-sm text-muted-foreground">{t('transferNeedsPayrollAdmin')}</p>
      )}
    </div>
  );
}

/** Settings: one company's submitters (with Pay Items) and reviewers. */
export function SettingsEditor({ companyId, payItems, grants, reviewers }: {
  companyId: string; payItems: { id: string; code: string; name: string }[];
  grants: { appUserId: string; name: string; employeeCode: string | null; active: boolean; payItemIds: string[] }[];
  reviewers: { id: string; name: string; employeeCode: string | null }[];
}) {
  const t = useTranslations('payroll.transactionSubmission');
  const router = useRouter();
  const refusal = useRefusal();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [term, setTerm] = useState('');
  const [logins, setLogins] = useState<{ appUserId: string; name: string; employeeCode: string | null }[]>([]);
  const [picked, setPicked] = useState('');
  const [items, setItems] = useState<string[]>([]);
  const done = (r: SubmissionActionResult) => { const refused = refusal(r); setMessage(refused ?? t('saved')); if (!refused) redrawPageKeepingFrame(router); };
  const search = () => start(async () => {
    const r = await submissionLookupAction({ kind: 'logins', companyId, term });
    setLogins(r.ok ? r.logins ?? [] : []);
  });
  const toggle = (id: string) => setItems((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  return (
    <div className="space-y-6" data-settings-editor>
      {message && <p role="status" className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm">{message}</p>}
      <fieldset className="space-y-3 rounded-md border border-border p-3" disabled={pending}>
        <legend className="px-1 text-sm font-medium">{t('settings.pickLogin')}</legend>
        <span className="flex gap-2">
          <input className={inputCls} value={term} onChange={(e) => setTerm(e.target.value)} placeholder={t('employeeSearch')} maxLength={100} />
          <Button type="button" variant="outline" onClick={search}>{t('search')}</Button>
        </span>
        {logins.length > 0 && (
          <select className={inputCls} value={picked} onChange={(e) => {
            setPicked(e.target.value);
            setItems(grants.find((g) => g.appUserId === e.target.value)?.payItemIds ?? []);
          }}>
            <option value="">{t('choose')}</option>
            {logins.map((l) => <option key={l.appUserId} value={l.appUserId}>{l.employeeCode ?? '—'} · {l.name}</option>)}
          </select>
        )}
        <div className="grid gap-1 md:grid-cols-2">
          {payItems.map((p) => (
            <label key={p.id} className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={items.includes(p.id)} onChange={() => toggle(p.id)} /> {p.code} · {p.name}
            </label>
          ))}
        </div>
        {payItems.length === 0 && <p className="text-sm text-muted-foreground">{t('settings.noPayItems')}</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={!picked} onClick={() => start(async () => done(await submissionSettingsAction({ op: 'grant', companyId, appUserId: picked, active: true, componentIds: items })))}>
            {t('settings.saveSubmitter')}
          </Button>
          <Button type="button" variant="outline" disabled={!picked} onClick={() => start(async () => done(await submissionSettingsAction({ op: 'addReviewer', companyId, appUserId: picked })))}>
            {t('settings.addReviewer')}
          </Button>
        </div>
      </fieldset>
      <div className="space-y-2">
        <h3 className="text-sm font-medium">{t('settings.submitters')}</h3>
        {grants.length === 0 && <p className="text-sm text-muted-foreground">{t('settings.none')}</p>}
        <ul className="space-y-1 text-sm">
          {grants.map((g) => (
            <li key={g.appUserId} className="flex flex-wrap items-center gap-2">
              <span>{g.employeeCode ?? '—'} · {g.name} — {g.active ? t('settings.active') : t('settings.inactive')} · {t('settings.payItemCount', { count: g.payItemIds.length })}</span>
              <Button type="button" size="sm" variant="outline" disabled={pending}
                onClick={() => start(async () => done(await submissionSettingsAction({ op: 'grant', companyId, appUserId: g.appUserId, active: !g.active, componentIds: g.payItemIds })))}>
                {g.active ? t('settings.deactivate') : t('settings.activate')}
              </Button>
            </li>
          ))}
        </ul>
      </div>
      <div className="space-y-2">
        <h3 className="text-sm font-medium">{t('settings.reviewers')}</h3>
        {reviewers.length === 0 && <p className="text-sm text-muted-foreground">{t('settings.none')}</p>}
        <ul className="space-y-1 text-sm">
          {reviewers.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-2">
              <span>{r.employeeCode ?? '—'} · {r.name}</span>
              <Button type="button" size="sm" variant="outline" disabled={pending}
                onClick={() => start(async () => done(await submissionSettingsAction({ op: 'removeReviewer', reviewerId: r.id })))}>{t('settings.remove')}</Button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** Settings: the company's optional monthly cut-off day (owner, 19 Dec 2026). Later submissions are accepted, marked Late. */
export function CutoffEditor({ companyId, cutoffDay }: { companyId: string; cutoffDay: number | null }) {
  const t = useTranslations('payroll.transactionSubmission');
  const router = useRouter();
  const refusal = useRefusal();
  const [pending, start] = useTransition();
  const [day, setDay] = useState(cutoffDay == null ? '' : String(cutoffDay));
  const [message, setMessage] = useState<string | null>(null);
  return (
    <fieldset className="space-y-2 rounded-md border border-border p-3" disabled={pending} data-cutoff-editor>
      <legend className="px-1 text-sm font-medium">{t('settings.cutoffTitle')}</legend>
      <p className="text-sm text-muted-foreground">{t('settings.cutoffHelp')}</p>
      {message && <p role="status" className="text-sm">{message}</p>}
      <div className="flex flex-wrap items-end gap-2">
        <label className="space-y-1 text-sm">
          <span>{t('settings.cutoffDay')}</span>
          <input type="number" min={1} max={31} step={1} inputMode="numeric" className={inputCls} value={day} onChange={(e) => setDay(e.target.value)} />
        </label>
        <Button type="button" onClick={() => start(async () => {
          const r = await submissionSettingsAction({ op: 'cutoff', companyId, cutoffDay: day.trim() === '' ? null : Number(day) });
          const refused = refusal(r);
          setMessage(refused ?? t('saved'));
          if (!refused) redrawPageKeepingFrame(router);
        })}>{t('settings.saveCutoff')}</Button>
      </div>
    </fieldset>
  );
}
