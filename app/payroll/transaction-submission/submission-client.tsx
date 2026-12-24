'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { inAppHref, redrawPageKeepingFrame } from '@/lib/action-navigation';
import { formatDmy, formatDmyTime } from '@/lib/date-display';
import { ATTACHMENT_ACCEPT, PAY_PERIOD_RE, REGULAR_PAYROLL, SUBMISSION_IMPORT_JOB_MAX_CSV_BYTES, isLateSubmission, submissionCutoffDate, type AfterCutoff,
  type PayItemEntry } from '@/lib/payroll-txn-submission-model';
import { ActionNavigateForm } from '@/components/action-navigate-form';
import { inputCls } from '@/components/ui';
import { Button } from '@/components/ui/button';
import { createSubmissionAction, submissionAttachmentAction, submissionEditAction, submissionLookupAction, submissionReviewAction,
  type SubmissionActionResult } from './actions';

/**
 * Boards 6e7d2d2f and aa66fa72 — the islands of Payroll > My Payroll Transaction Submission (create, edit, submit) and Payroll >
 * Transaction Submission (review). They hold no figures of their own: every row is validated and stored by the server
 * (core/payroll-txn-submission.ts), and after each change the page below the app frame is drawn again
 * (redrawPageKeepingFrame) so the table shows what the server saved.
 */
type PayItem = { id: string; code: string; name: string; entry: PayItemEntry };
type Employee = { employmentId: string; employeeCode: string | null; name: string; employedInPeriod: boolean };
type PeriodState = 'open' | 'processed' | 'processing' | 'closed';
export type PeriodChoices = { cycles: { id: string; name: string; state: PeriodState }[]; regular: PeriodState; offersRegular: boolean };
/** A saved row as its editor opens it. */
export type EditedLine = { id: string; lineNo: number; employmentId: string; employeeCode: string | null; employeeName: string; componentId: string; txnDate: string;
  unit: string | null; quantity: string | null; amount: string | null; remarks: string | null };
const accepts = (state: PeriodState | undefined) => state === 'open' || state === 'processed';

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

/** Until when a configuration takes a new submission for a payroll month. It keeps its place when there is nothing to say. */
function SubmitBy({ config, payPeriod, today }: { config: ConfigChoice | undefined; payPeriod: string; today: string }) {
  const t = useTranslations('payroll.transactionSubmission');
  const cutoffOn = submissionCutoffDate(payPeriod, config?.cutoffDay ?? null);
  const late = isLateSubmission(today, cutoffOn);
  if (!config || !cutoffOn) return <p className="min-h-8 text-xs text-muted-foreground" />;
  if (!late) return <p className="min-h-8 text-xs text-muted-foreground" data-submit-by={cutoffOn}>{t('submitBy', { date: formatDmy(cutoffOn) })}</p>;
  return config.afterCutoff === 'refuse'
    ? <p role="alert" className="min-h-8 text-xs text-destructive" data-submit-by={cutoffOn} data-cutoff-passed>{t('submitByPassed', { date: formatDmy(cutoffOn) })}</p>
    : <p className="min-h-8 text-xs text-muted-foreground" data-submit-by={cutoffOn}>{t('submitByLate', { date: formatDmy(cutoffOn) })}</p>;
}
/** A first submission for that month would be refused today. */
const takesNoMore = (config: ConfigChoice | undefined, payPeriod: string, today: string): boolean =>
  config?.afterCutoff === 'refuse' && isLateSubmission(today, submissionCutoffDate(payPeriod, config.cutoffDay));

/** The payroll cycles of a company and month, asked again when either changes. */
function usePeriodChoices(companyId: string, payPeriod: string, initial: PeriodChoices | null) {
  const [choices, setChoices] = useState<PeriodChoices | null>(initial);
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
function CycleField({ choices, loading, value, onChange }: { choices: PeriodChoices | null; loading: boolean; value: string; onChange: (id: string) => void }) {
  const t = useTranslations('payroll.transactionSubmission');
  const options = cycleOptions(choices, t('regularPayroll'));
  const state = stateOf(choices, value);
  return (
    <div className="space-y-1 text-sm">
      <label className="block space-y-1">
        <span>{t('payCycle')}</span>
        {choices && !choices.cycles.length
          ? <select name="payrollCycleId" className={inputCls} value="" disabled><option value="">{t('regularPayroll')}</option></select>
          : (
            <select name="payrollCycleId" className={inputCls} value={options.some((c) => c.id === value) ? value : ''} required disabled={loading || !choices} onChange={(e) => onChange(e.target.value)}>
              <option value="">{t('choose')}</option>
              {options.map((c) => <option key={c.id} value={c.id}>{accepts(c.state) ? c.name : `${c.name} (${t(`period.${c.state}` as never)})`}</option>)}
            </select>
          )}
      </label>
      {state && (accepts(state)
        ? <p className="text-xs text-muted-foreground" data-period-state={state}>{t('periodAccepts')}</p>
        : <p role="alert" className="text-xs text-destructive" data-period-state={state}>{t('error.periodClosed')}</p>)}
    </div>
  );
}
/** What can be chosen: the company's cycles, led by its regular payroll when it has cycles but none for that. */
const cycleOptions = (choices: PeriodChoices | null, regular = ''): PeriodChoices['cycles'] => (!choices?.cycles.length ? []
  : [...(choices.offersRegular ? [{ id: REGULAR_PAYROLL, name: regular, state: choices.regular }] : []), ...choices.cycles]);
const stateOf = (choices: PeriodChoices | null, cycleId: string): PeriodState | undefined =>
  (choices && !choices.cycles.length ? choices.regular : cycleOptions(choices).find((c) => c.id === cycleId)?.state);
/** The cycle a form shows: the one picked while it can be chosen, else the only one there is. */
const cycleShown = (choices: PeriodChoices | null, picked: string): string => {
  const options = cycleOptions(choices);
  return options.some((c) => c.id === picked) ? picked : options.length === 1 ? options[0].id : '';
};
const canUse = (choices: PeriodChoices | null, cycleId: string) => accepts(stateOf(choices, cycleId));

/** Create submission: one configuration (chosen when the caller has several), a company of it, payroll month and payroll cycle,
 *  and what it is for. Opens the new draft. */
export function NewSubmissionForm({ configs, companies: named, companyId: firstCompany, payPeriod: firstPeriod, today, choices: firstChoices }: {
  configs: (ConfigChoice & { companyIds: string[] })[]; companies: { id: string; name: string }[];
  /** The company `choices` was read for: the first one of the first configuration. */
  companyId: string; payPeriod: string; today: string; choices: PeriodChoices | null;
}) {
  const t = useTranslations('payroll.transactionSubmission');
  const [configId, setConfigId] = useState(configs[0]?.id ?? '');
  const config = configs.find((c) => c.id === configId);
  const companiesOf = (c: { companyIds: string[] } | undefined) => named.filter((x) => c?.companyIds.includes(x.id));
  const companies = companiesOf(config);
  const [pickedCompany, setCompanyId] = useState(firstCompany);
  const companyId = companies.some((c) => c.id === pickedCompany) ? pickedCompany : companies[0]?.id ?? '';
  const [payPeriod, setPayPeriod] = useState(firstPeriod);
  const [picked, setPicked] = useState('');
  const { choices, loading } = usePeriodChoices(companyId, payPeriod, firstChoices);
  const cycleId = cycleShown(choices, picked);
  return (
    <ActionNavigateForm action={createSubmissionAction} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5" data-new-submission>
      <div className="space-y-1 text-sm">
        <label className="block space-y-1">
          <span>{t('configuration')}</span>
          {configs.length > 1
            ? (
              <select name="configId" className={inputCls} required value={configId} onChange={(e) => setConfigId(e.target.value)}>
                {configs.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            )
            : <input className={inputCls} value={config?.name ?? ''} readOnly disabled />}
        </label>
        {configs.length === 1 && <input type="hidden" name="configId" value={configId} />}
        <SubmitBy config={config} payPeriod={payPeriod} today={today} />
      </div>
      <label className="space-y-1 text-sm">
        <span>{t('company')}</span>
        <select name="companyId" className={inputCls} required value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
          {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label>
      <label className="space-y-1 text-sm">
        <span>{t('payMonth')}</span>
        <input type="month" name="payPeriod" className={inputCls} required value={payPeriod} onChange={(e) => setPayPeriod(e.target.value)} />
      </label>
      <CycleField choices={choices} loading={loading} value={cycleId} onChange={setPicked} />
      <label className="space-y-1 text-sm">
        <span>{t('descriptionLabel')}</span>
        <input name="description" className={inputCls} maxLength={500} />
      </label>
      <div className="sm:col-span-2 lg:col-span-5"><Button type="submit" disabled={loading || !canUse(choices, cycleId) || takesNoMore(config, payPeriod, today)}>{t('createDraft')}</Button></div>
    </ActionNavigateForm>
  );
}

/** The draft's configuration, payroll month, cycle and description. Its rows stay as they are and are checked again when it is
 *  sent. Without a configuration (it was started before submissions had one, or that one no longer gives access) one is chosen here. */
export function HeaderEditor({ id, version, company, companyId, configs, configId: savedConfig, payPeriod: savedPeriod, cycleId: savedCycle, description: savedDescription, choices: firstChoices,
  importing, today }: {
  id: string; version: number; company: string; companyId: string; configs: ConfigChoice[]; configId: string | null; payPeriod: string; cycleId: string | null; description: string | null;
  choices: PeriodChoices | null; importing: boolean;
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
    <fieldset className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5" disabled={pending || importing} data-header-editor>
      <div className="space-y-1 text-sm">
        <label className="block space-y-1"><span>{t('configuration')}</span>
          <select className={inputCls} required value={configId} onChange={(e) => setConfigId(e.target.value)} data-header-config>
            {!savedConfig && <option value="">{t('choose')}</option>}
            {configs.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select></label>
        {today && <SubmitBy config={configs.find((c) => c.id === configId)} payPeriod={payPeriod} today={today} />}
      </div>
      <label className="space-y-1 text-sm"><span>{t('company')}</span><input className={inputCls} value={company} readOnly disabled /></label>
      <label className="space-y-1 text-sm"><span>{t('payMonth')}</span>
        <input type="month" className={inputCls} required value={payPeriod} onChange={(e) => setPayPeriod(e.target.value)} /></label>
      <CycleField choices={choices} loading={loading} value={cycleId} onChange={setPicked} />
      <label className="space-y-1 text-sm"><span>{t('descriptionLabel')}</span>
        <input className={inputCls} maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} /></label>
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

/** One row: the employee, the Pay Item and what it takes. Adds a row, or saves the one being edited. */
function RowForm({ id, version, configId, companyId, payPeriod, payItems, line, doneHref, onMessage }: {
  id: string; version: number; configId: string; companyId: string; payPeriod: string; payItems: PayItem[]; line: EditedLine | null; doneHref: string; onMessage: (m: string | null) => void;
}) {
  const t = useTranslations('payroll.transactionSubmission');
  const router = useRouter();
  const refusal = useRefusal();
  const [pending, start] = useTransition();
  const [term, setTerm] = useState('');
  const saved: Employee | null = line ? { employmentId: line.employmentId, employeeCode: line.employeeCode, name: line.employeeName, employedInPeriod: true } : null;
  const [found, setFound] = useState<Employee[]>(saved ? [saved] : []);
  const [employee, setEmployee] = useState<Employee | null>(saved);
  const [componentId, setComponentId] = useState(line ? (payItems.some((p) => p.id === line.componentId) ? line.componentId : '') : payItems[0]?.id ?? '');
  const [txnDate, setTxnDate] = useState(line?.txnDate ?? `${payPeriod}-01`);
  const [quantity, setQuantity] = useState(line?.quantity ?? '');
  const [amount, setAmount] = useState(line?.amount ?? '');
  const [remarks, setRemarks] = useState(line?.remarks ?? '');
  const item = payItems.find((p) => p.id === componentId);
  const search = () => start(async () => {
    if (term.trim().length < 2) return;
    const r = await submissionLookupAction({ kind: 'employees', configId, companyId, payPeriod, term });
    setFound(r.ok ? r.employees ?? [] : []);
    if (!r.ok) onMessage(t(`error.${r.code}` as never));
    else if (!r.employees?.length) onMessage(t('noEmployeeFound'));
  });
  const save = () => start(async () => {
    if (!employee) { onMessage(t('problem.employee')); return; }
    if (!item) { onMessage(t('problem.payItem')); return; }
    const values = { employmentId: employee.employmentId, componentId, txnDate,
      unit: item.entry.mode === 'quantity' ? item.entry.unit : item.entry.mode === 'amount' && quantity ? line?.unit ?? 'qty' : null,
      quantity: item.entry.mode === 'none' ? null : quantity || null, amount: item.entry.mode === 'amount' ? amount || null : null, remarks: remarks || null };
    const r = line ? await submissionEditAction({ op: 'updateLine', id, expectedVersion: version, lineId: line.id, line: values })
      : await submissionEditAction({ op: 'addLine', id, expectedVersion: version, line: values });
    const refused = refusal(r);
    const dup = r.ok && r.duplicates ? ` ${t('duplicatesFound', { count: r.duplicates })}` : '';
    onMessage(refused ?? `${t(line ? 'rowSaved' : 'lineAdded')}${dup}`);
    if (refused) return;
    if (line) { router.replace(doneHref, { scroll: false }); return; }
    setQuantity(''); setAmount(''); setRemarks('');
    redrawPageKeepingFrame(router);
  });
  return (
    <fieldset id="row-editor" className="grid scroll-mt-24 gap-3 rounded-md border border-border p-3 md:grid-cols-3" disabled={pending} data-row-editor={line ? 'edit' : 'add'}>
      <legend className="px-1 text-sm font-medium">{line ? t('editRowTitle', { row: line.lineNo }) : t('addLine')}</legend>
      <label className="space-y-1 text-sm md:col-span-3">
        <span>{t('employee')}</span>
        <span className="flex gap-2">
          <input className={inputCls} value={term} onChange={(e) => setTerm(e.target.value)} placeholder={t('employeeSearch')} maxLength={100}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); search(); } }} />
          <Button type="button" variant="outline" onClick={search}>{t('search')}</Button>
        </span>
        <span className="block text-xs text-muted-foreground">{t('employeeHelp')}</span>
        {found.length > 0 && (
          <select className={inputCls} aria-label={t('employee')} value={employee?.employmentId ?? ''} onChange={(e) => setEmployee(found.find((f) => f.employmentId === e.target.value) ?? null)}>
            <option value="">{t('choose')}</option>
            {found.map((f) => <option key={f.employmentId} value={f.employmentId} disabled={!f.employedInPeriod}>
              {f.employeeCode ?? '—'} · {f.name}{f.employedInPeriod ? '' : ` (${t('problem.employeeNotEmployed')})`}</option>)}
          </select>
        )}
      </label>
      <label className="space-y-1 text-sm">
        <span>{t('payItem')}</span>
        <select className={inputCls} value={componentId} onChange={(e) => setComponentId(e.target.value)}>
          {!item && <option value="">{t('choose')}</option>}
          {payItems.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}
        </select>
      </label>
      <label className="space-y-1 text-sm">
        <span>{t('effectiveDate')}</span>
        <input type="date" className={inputCls} value={txnDate} onChange={(e) => setTxnDate(e.target.value)} />
      </label>
      {item && item.entry.mode !== 'none' && (
        <label className="space-y-1 text-sm">
          <span>{item.entry.mode === 'quantity' ? t(`unit.${item.entry.unit}` as never) : t('quantityOptional')}</span>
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
      <div className="flex items-end gap-2">
        <Button type="button" onClick={save}>{t(line ? 'saveRow' : 'add')}</Button>
        {line && <Button type="button" variant="outline" onClick={() => router.replace(doneHref, { scroll: false })}>{t('cancel')}</Button>}
      </div>
    </fieldset>
  );
}

/** The submitter's editor of a draft or returned submission: add or change a row, import the template, attach files, Submit. */
export function SubmissionEditor({ id, version, configId, companyId, payPeriod, payItems, hasRows, canRemoveAttachments, attachments, editing = null, viewHref, canSubmit = true, importing = false, importErrors: jobErrors = [] }: {
  id: string; version: number; configId: string; companyId: string; payPeriod: string; payItems: PayItem[]; hasRows: boolean;
  canRemoveAttachments: boolean; attachments: { id: string; fileName: string }[];
  /** The row being changed (?edit=), and the page's address without it. */
  editing?: EditedLine | null; viewHref: string;
  /** False when it cannot be sent as it stands (the payroll or its configuration takes no more, or it holds a Pay Item or an
   *  employee the configuration does not). */
  canSubmit?: boolean;
  /** A background import of a large file is running (the page follows it); its refused rows once it finished. */
  importing?: boolean; importErrors?: { rowNumber: number; employeeCode: string; payItem: string; problems: string[] }[];
}) {
  const t = useTranslations('payroll.transactionSubmission');
  const router = useRouter();
  const refusal = useRefusal();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [ownErrors, setImportErrors] = useState<{ rowNumber: number; employeeCode: string; payItem: string; problems: string[] }[] | null>(null);
  const importErrors = ownErrors ?? jobErrors;
  const done = (r: SubmissionActionResult, ok?: string) => {
    const refused = refusal(r);
    setMessage(refused ?? ok ?? null);
    if (!refused) redrawPageKeepingFrame(router);
    return !refused;
  };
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
      {message && <p role="status" className="whitespace-pre-line rounded-md border border-border bg-muted/40 px-3 py-2 text-sm" data-editor-message>{message}</p>}
      <RowForm key={editing?.id ?? `add-${configId}-${payPeriod}`} id={id} version={version} configId={configId} companyId={companyId} payPeriod={payPeriod} payItems={payItems} line={editing} doneHref={viewHref} onMessage={setMessage} />

      <fieldset className="space-y-2 rounded-md border border-border p-3" disabled={pending || importing}>
        <legend className="px-1 text-sm font-medium">{t('importTitle')}</legend>
        <p className="text-sm text-muted-foreground">{t('importHelp')}</p>
        <div className="flex flex-wrap items-center gap-3">
          <a className="text-sm text-primary hover:underline" href={`/payroll/transaction-submission/template?config=${configId}&company=${companyId}`}>{t('downloadTemplate')}</a>
          <input type="file" accept=".xlsx,.xls,.csv" aria-label={t('importTitle')}
            onChange={(e) => { const f = e.target.files?.[0]; if (f) importFile(f); e.target.value = ''; }} />
        </div>
        {importErrors.length > 0 && (
          <div className="space-y-2" data-import-errors>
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
        <Button type="button" disabled={pending || importing || !canSubmit} onClick={() => start(async () => { done(await submissionEditAction({ op: 'submit', id, expectedVersion: version }), t('submitted')); })}>
          {t('submit')}
        </Button>
        {hasRows && (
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
