'use client';

import { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import { formatDmy } from '@/lib/date-display';
import { periodAcceptsTransactions } from '@/lib/payroll-collecting-run';
import { TXN_UNITS } from '@/lib/payroll-transaction-units';
import { ATTACHMENT_ACCEPT, PAY_PERIOD_RE, REGULAR_PAYROLL, SUBMISSION_EMPLOYEES_PAGE, SUBMISSION_IMPORT_JOB_MAX_CSV_BYTES, SUBMISSION_REMARKS_MAX, currencyMark, cycleOptions,
  cycleShown, cycleState } from '@/lib/payroll-txn-submission-model';
import type { EntryHeader, EntryLine, EntryState, ListedEmployee, OfferedPayItem, SubmissionEntry } from '@/packs/payroll/service';
import { Card, inputCls, tableWrapCls, tbodyCls, theadCls } from '@/components/ui';
import { Button } from '@/components/ui/button';
import { Combobox } from '@/components/ui/combobox';
import { submissionAttachmentAction, submissionEditAction, submissionLookupAction, type SubmissionActionResult } from '../transaction-submission/actions';
import { SubmitBy, takesNoMore, useRefusal, type ConfigChoice } from '../transaction-submission/submission-client';

/**
 * Board aa66fa72, stage 2 — Payroll > Management Transaction Submission: entering transactions. It looks like Individual
 * Transaction (the employees on the left, the chosen one's transactions and "Add new transaction" on the right), but shares only
 * presentational parts with it: that workspace and its actions write payroll, and nothing here may. What is saved here is a row of
 * a submission, which HR reviews (core/payroll-txn-submission.ts); test/payroll-txn-submission-entry-aa66fa72.test.ts proves it.
 *
 * THE FORM HOLDS STILL. The form is always there, greyed out until a row is added or changed. A field a Pay Item does not take is
 * greyed out in its place. The employee list and the table scroll inside frames of a fixed height, and every message has a place
 * kept for it; what can grow (the refused rows of a file, attachments) stands below everything else.
 *
 * What was saved comes back with the save itself, so the page is not drawn again while someone types. Row numbers, totals and
 * permission are the server's.
 */
const BASE = '/payroll/my-transaction-submission';
type Attachment = { id: string; fileName: string };
type ImportError = { rowNumber: number; employeeCode: string; payItem: string; problems: string[] };
/** The row in the form, as typed. `lineId` is null for a new one. */
type RowForm = { lineId: string | null; lineNo: number | null; componentId: string; txnDate: string; unit: string; quantity: string; amount: string; remarks: string };
const same = (a: RowForm | null, b: RowForm | null) => JSON.stringify(a) === JSON.stringify(b);
const money = (v: string) => Number(v).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export type WorkspaceScope = { configId: string; companyId: string; company: string; currency: string; payPeriod: string; payItems: OfferedPayItem[] };
/** Where a new row goes: the submission of this page, or whatever draft is open for what was chosen above; null while it cannot
 *  be added anywhere. */
export type WorkspaceTarget = { id: string } | { header: EntryHeader } | null;

/** The employees, the chosen employee's transactions with their form, and the foot with Submit to HR. */
export function SubmissionWorkspace({ scope, target, employees: firstEmployees, state: firstState, attachments: firstFiles, edit = null, viewHref, canAdd, canSubmit, canRemoveFiles, importing: jobRunning = false,
  importErrors: jobErrors = [], onState, dirtyRef }: {
  scope: WorkspaceScope; target: WorkspaceTarget; employees: ListedEmployee[]; state: EntryState | null; attachments: Attachment[];
  /** A saved row to open for a change (?edit=) with its employee, and the page's address without it. */
  edit?: { employee: ListedEmployee; line: EntryLine } | null; viewHref?: string;
  canAdd: boolean; canSubmit: boolean; canRemoveFiles: boolean;
  /** A large file is being added in the background, and once it finished the rows it refused. */
  importing?: boolean; importErrors?: ImportError[];
  /** Told after each save, and with null once it was sent. */
  onState?: (state: EntryState | null) => void;
  /** Whether a row is typed but not saved, for whoever would take this away. */
  dirtyRef?: { current: boolean };
}) {
  const t = useTranslations('payroll.transactionSubmission');
  const router = useRouter();
  const refusal = useRefusal();
  const ids = useId();
  const bound = !!target && 'id' in target;
  const [state, setState] = useState(firstState);
  const [found, setFound] = useState(firstEmployees);
  const [term, setTerm] = useState('');
  /** The employments each page before this one ended with, and how many employees came before this page. */
  const [passed, setPassed] = useState<string[]>([]);
  const [chosen, setChosen] = useState<ListedEmployee | null>(edit?.employee ?? null);
  const [lines, setLines] = useState<EntryLine[]>(edit ? [edit.line] : []);
  const [lineCount, setLineCount] = useState(lines.length);
  const [reading, setReading] = useState(false);
  const opened = (line: EntryLine): RowForm => ({ lineId: line.id, lineNo: line.lineNo, componentId: scope.payItems.some((p) => p.id === line.componentId) ? line.componentId : '', txnDate: line.txnDate,
    unit: line.unit ?? 'amount', quantity: line.quantity ?? '', amount: line.amount ?? '', remarks: line.remarks ?? '' });
  const [form, setForm] = useState<RowForm | null>(edit ? opened(edit.line) : null);
  const [clean, setClean] = useState<RowForm | null>(form);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);
  /** What is said below the foot: about the submission, a file or an import. */
  const [below, setBelow] = useState<{ text: string; bad: boolean; link?: { href: string; text: string } } | null>(null);
  const [files, setFiles] = useState(firstFiles);
  const [ownErrors, setImportErrors] = useState<ImportError[] | null>(null);
  const [pending, setPending] = useState(false);
  /** A large file was handed over from here; the submission's own page follows it. */
  const [queued, setQueued] = useState(false);
  const importing = jobRunning || queued;
  const busy = useRef(false), listAsked = useRef(0), rowsAsked = useRef(0), searchTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const latest = useRef(state), chosenId = useRef(chosen?.employmentId ?? null), valueField = useRef<HTMLInputElement>(null), quantityField = useRef<HTMLInputElement>(null);
  const importErrors = ownErrors ?? jobErrors;
  const dirty = form !== null && !same(form, clean);
  useEffect(() => { if (dirtyRef) dirtyRef.current = dirty; }, [dirty, dirtyRef]);

  const item = form ? scope.payItems.find((p) => p.id === form.componentId) : undefined;
  const mode = item?.entry.mode;
  const mark = currencyMark(scope.currency);
  /** Where the keyboard goes once a save has finished: never to a place that was just greyed out. */
  const [focusNext, setFocusNext] = useState<'add' | 'item' | 'value' | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (pending || !focusNext) return;
    setFocusNext(null);
    const next = focusNext === 'add' ? addButton.current : focusNext === 'item' ? document.getElementById(`${ids}-item`) : [valueField.current, quantityField.current].find((x) => x && !x.disabled);
    next?.focus({ preventScroll: true });
  }, [pending, focusNext, ids]);
  const shownEmployees = found.slice(0, SUBMISSION_EMPLOYEES_PAGE), hasNext = found.length > SUBMISSION_EMPLOYEES_PAGE;
  /** The row for another Pay Item: what that one does not take is emptied. */
  const forItem = (row: RowForm, componentId: string): RowForm => {
    const entry = scope.payItems.find((p) => p.id === componentId)?.entry;
    return { ...row, componentId, unit: entry?.mode === 'quantity' ? entry.unit : 'amount', quantity: entry?.mode === 'quantity' ? row.quantity : '', amount: entry && entry.mode !== 'amount' ? '' : row.amount };
  };
  const newRow = (): RowForm => forItem({ lineId: null, lineNo: null, componentId: '', txnDate: `${scope.payPeriod}-01`, unit: 'amount', quantity: '', amount: '', remarks: '' }, scope.payItems.length === 1 ? scope.payItems[0].id : '');
  const open = (row: RowForm | null) => { setForm(row); setClean(row); };
  /** Whether a typed row may be given up. */
  const mayLeave = () => !dirty || window.confirm(t('leaveRow'));

  /** Show what a save or a read answered. An answer older than what is shown is not taken. */
  const show = (next: EntryState) => {
    const now = latest.current;
    if (now && now.id === next.id && now.version > next.version) return;
    latest.current = next;
    setState(next);
    onState?.(next);
    if (next.employmentId) {
      setFound((list) => list.map((e) => (e.employmentId === next.employmentId ? { ...e, rows: next.lineCount } : e)));
      if (next.employmentId === chosenId.current) { setLines(next.lines); setLineCount(next.lineCount); }
    }
  };
  /** One thing at a time: a second press while the first is being saved does nothing. `say` is where a failure is told. */
  const run = async (work: () => Promise<void>, say: (said: { text: string; bad: boolean }) => void = setBelow) => {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    try { await work(); } catch { say({ text: t('error.unexpected'), bad: true }); } finally { busy.current = false; setPending(false); }
  };

  const readEmployees = async (asked: string, before: string[]) => {
    const turn = ++listAsked.current;
    const r = await submissionLookupAction({ kind: 'employees', configId: scope.configId, companyId: scope.companyId, payPeriod: scope.payPeriod, term: asked, after: before.at(-1) ?? null, submissionId: latest.current?.id ?? null })
      .catch(() => ({ ok: false as const, code: 'unexpected' }));
    if (turn !== listAsked.current) return;
    if (!r.ok) { setBelow({ text: t(`error.${r.code}` as never), bad: true }); return; }
    setFound(r.employees ?? []);
    setPassed(before);
  };
  /** Two characters search; fewer show the list from its start. */
  const wanted = (typed: string) => (typed.trim().length >= 2 ? typed.trim() : '');
  const search = (typed: string) => {
    if (wanted(typed) !== wanted(term)) {
      clearTimeout(searchTimer.current);
      searchTimer.current = setTimeout(() => { void readEmployees(wanted(typed), []); }, 300);
    }
    setTerm(typed);
  };
  useEffect(() => () => clearTimeout(searchTimer.current), []);

  const readRows = async (id: string, employmentId: string) => {
    const turn = ++rowsAsked.current;
    setReading(true);
    const r = await submissionLookupAction({ kind: 'rows', id, employmentId }).catch(() => ({ ok: false as const, code: 'unexpected' }));
    if (turn !== rowsAsked.current) return;
    setReading(false);
    if (r.ok && r.state) show(r.state);
    else if (!r.ok) setBelow({ text: t(`error.${r.code}` as never), bad: true });
  };
  // Opened on one row (?edit=), from the start or by its Edit link in the table of all rows: its employee's other rows are
  // read with it.
  const editId = edit?.line.id ?? null;
  useEffect(() => {
    if (!edit || !latest.current || !mayLeave()) return;
    chosenId.current = edit.employee.employmentId;
    setChosen(edit.employee);
    setLines([edit.line]);
    setLineCount(1);
    setNote(null);
    open(opened(edit.line));
    setFocusNext('value');
    document.getElementById('row-editor')?.scrollIntoView({ block: 'nearest' });
    void readRows(latest.current.id, edit.employee.employmentId);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each row that is opened
  }, [editId]);
  // On the submission's own page something else changed it (its details, or a row removed from the table): follow the page.
  useEffect(() => {
    if (!bound || !firstState || !latest.current || firstState.version <= latest.current.version) return;
    latest.current = firstState;
    setState(firstState);
    if (!wanted(term) && !passed.length) setFound(firstEmployees); else void readEmployees(wanted(term), passed);
    if (chosenId.current) void readRows(firstState.id, chosenId.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each version the page brings
  }, [firstState?.version]);
  /** After a change on the submission's own page the rest of that page is drawn again, without the row that was open. */
  const redraw = () => {
    if (!bound) return;
    if (editId && viewHref) router.replace(viewHref, { scroll: false }); else redrawPageKeepingFrame(router);
  };

  const choose = (e: ListedEmployee) => {
    if (e.employmentId === chosen?.employmentId || busy.current || !mayLeave()) return;
    chosenId.current = e.employmentId;
    rowsAsked.current++;
    setReading(false);
    setChosen(e);
    setLines([]);
    setLineCount(0);
    setNote(null);
    // A form that is open for a new row stays open for the next employee; one that was changing a row closes.
    open(form && !form.lineId && canAdd ? newRow() : null);
    if (latest.current && e.rows > 0) void readRows(latest.current.id, e.employmentId);
  };
  const changeItem = (componentId: string) => setForm((f) => f && forItem(f, componentId));
  const changeUnit = (unit: string) => setForm((f) => f && { ...f, unit, quantity: unit === 'amount' ? '' : f.quantity });

  const refused = (r: SubmissionActionResult): boolean => {
    if (r.ok) return false;
    // Changed in another window meanwhile: the rows are shown as they are now, and what is typed stays.
    const changed = r.code === 'stale' && latest.current && chosenId.current;
    setNote({ text: changed ? t('changedElsewhere') : refusal(r) ?? '', bad: true });
    if (changed && latest.current && chosenId.current) void readRows(latest.current.id, chosenId.current);
    return true;
  };
  const save = (another: boolean) => run(async () => {
    if (!form || !chosen || (!form.lineId && !target)) return;
    if (!item) { setNote({ text: t('problem.payItem'), bad: true }); return; }
    // An input type other than Amount counts something, so it needs the count.
    if (mode === 'amount' && form.unit !== 'amount' && !form.quantity.trim()) { setNote({ text: `${t('error.lines')} ${t('problem.quantity')}`, bad: true }); return; }
    const line = { employmentId: chosen.employmentId, componentId: item.id, txnDate: form.txnDate, unit: mode === 'none' || form.unit === 'amount' ? null : form.unit,
      quantity: mode === 'none' || form.unit === 'amount' ? null : form.quantity || null, amount: mode === 'amount' ? form.amount || null : null, remarks: form.remarks || null };
    setNote({ text: t('saving'), bad: false });
    const now = latest.current;
    const r = form.lineId
      ? now && await submissionEditAction({ op: 'updateLine', id: now.id, expectedVersion: now.version, lineId: form.lineId, line })
      : target && await submissionEditAction('id' in target ? { op: 'addLine', id: target.id, expectedVersion: now?.version ?? 0, line } : { op: 'addLine', header: target.header, line });
    if (!r) { setNote(null); return; }
    if (refused(r) || !r.ok) return;
    const started = r.started === true && !bound;
    // The open draft it went into may be another one than the page showed (that one was sent from another window).
    if (r.state) { if (now && now.id !== r.state.id) forget(); show(r.state); }
    const said = form.lineId ? t('rowSaved') : started && r.state ? t('draftStarted', { reference: r.state.reference }) : t('lineAdded');
    setNote({ text: r.duplicates ? `${said} ${t('duplicatesFound', { count: r.duplicates })}` : said, bad: false });
    setBelow(null);
    // The next row starts from the Pay Item and date of this one.
    open(another ? { ...form, lineId: null, lineNo: null, quantity: '', amount: '', remarks: '' } : null);
    setFocusNext(another ? 'value' : 'add');
    redraw();
  }, setNote);
  const remove = (line: EntryLine) => run(async () => {
    const now = latest.current;
    if (!now || !chosen) return;
    const r = await submissionEditAction({ op: 'removeLines', id: now.id, expectedVersion: now.version, lineIds: [line.id], employmentId: chosen.employmentId });
    if (refused(r) || !r.ok) return;
    if (r.state) show(r.state);
    if (form?.lineId === line.id) open(null);
    setFocusNext('add');
    setNote({ text: t('rowRemoved', { row: line.lineNo }), bad: false });
    redraw();
  }, setNote);

  /** The submission shown is not the one being filled any more: nobody has rows in the next one yet. */
  const forget = () => {
    setQueued(false);
    latest.current = null;
    setState(null);
    setFiles([]);
    setLines([]);
    setLineCount(0);
    setFound((list) => list.map((e) => (e.rows ? { ...e, rows: 0 } : e)));
  };
  const submit = () => run(async () => {
    const now = latest.current;
    if (!now || (dirty && !window.confirm(t('submitWithoutRow')))) return;
    setBelow({ text: t('saving'), bad: false });
    const r = await submissionEditAction({ op: 'submit', id: now.id, expectedVersion: now.version });
    if (!r.ok) { setBelow({ text: refusal(r) ?? '', bad: true }); return; }
    open(null);
    setNote(null);
    setBelow({ text: t(r.late ? 'sentLate' : 'sent', { reference: now.reference }), bad: false, link: { href: `${BASE}/${now.id}`, text: t('openSubmission', { reference: now.reference }) } });
    if (bound) { redraw(); return; }
    forget();
    onState?.(null);
  });
  const attach = (file: File) => run(async () => {
    const now = latest.current;
    if (!now) return;
    setBelow({ text: t('saving'), bad: false });
    const body = new FormData();
    body.set('id', now.id);
    body.set('file', file);
    const r = await submissionAttachmentAction(body);
    if (!r.ok) { setBelow({ text: refusal(r) ?? '', bad: true }); return; }
    const added = r.attachment;
    if (added) setFiles((list) => [...list, added]);
    setBelow({ text: t('attached'), bad: false });
    redraw();
  });
  const removeFile = (file: Attachment) => run(async () => {
    const now = latest.current;
    if (!now) return;
    const r = await submissionEditAction({ op: 'removeAttachment', id: now.id, attachmentId: file.id });
    if (!r.ok) { setBelow({ text: refusal(r) ?? '', bad: true }); return; }
    setFiles((list) => list.filter((f) => f.id !== file.id));
    setBelow(null);
    redraw();
  });
  const importFile = (file: File) => run(async () => {
    if (!target) return;
    setBelow({ text: t('saving'), bad: false });
    const { workbookToCsvText } = await import('@/lib/spreadsheet');
    const csvText = await workbookToCsvText(await file.arrayBuffer());
    if (csvText.length > SUBMISSION_IMPORT_JOB_MAX_CSV_BYTES) { setBelow({ text: t('error.tooManyRows'), bad: true }); return; }
    const now = latest.current, who = chosenId.current ?? undefined;
    // The file's rows go in as they are; a row that is typed but not saved stays in the form.
    const r = await submissionEditAction('id' in target ? { op: 'import', id: target.id, expectedVersion: now?.version ?? 0, csvText, employmentId: who } : { op: 'import', header: target.header, csvText, employmentId: who });
    setImportErrors(r.ok ? r.errors ?? [] : []);
    if (!r.ok) { setBelow({ text: refusal(r) ?? '', bad: true }); return; }
    if (r.state) { if (now && now.id !== r.state.id) forget(); show(r.state); }
    const result = `${t('imported', { added: r.added ?? 0, refused: r.errors?.length ?? 0 })}${r.duplicates ? ` ${t('duplicatesFound', { count: r.duplicates })}` : ''}`;
    // More than 2,000 rows are added in the background; the submission's own page follows it.
    const follow = r.jobId && !bound && r.state ? r.state : null;
    if (follow) setQueued(true);
    setBelow({ text: !r.jobId ? result : t(follow ? 'importQueuedOpen' : 'importQueued'), bad: false,
      ...(follow ? { link: { href: `${BASE}/${follow.id}`, text: t('openSubmission', { reference: follow.reference }) } } : {}) });
    redraw();
    void readEmployees(wanted(term), passed);
  });
  const downloadErrors = () => {
    const quote = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const csv = [[t('errorsFile.row'), t('errorsFile.employeeId'), t('errorsFile.payItem'), t('errorsFile.reason')].map(quote).join(','),
      ...importErrors.map((e) => [String(e.rowNumber), e.employeeCode, e.payItem, e.problems.map((p) => t(`problem.${p}` as never)).join(' ')].map(quote).join(','))].join('\r\n');
    const url = URL.createObjectURL(new Blob([`\ufeff${csv}`], { type: 'text/csv;charset=utf-8' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: 'transaction-submission-errors.csv' });
    a.click();
    URL.revokeObjectURL(url);
  };

  const offset = passed.length * SUBMISSION_EMPLOYEES_PAGE, onePage = !passed.length && !hasNext;
  const hint = mode && mode !== 'amount' ? t('pricedByPayItem') : null;
  const link = 'text-sm text-primary hover:underline disabled:text-muted-foreground disabled:no-underline disabled:opacity-60';
  const pick = (accept: string, label: string, disabled: boolean, take: (file: File) => void, key: string) => (
    <label className={`${link} ${disabled ? 'pointer-events-none text-muted-foreground opacity-60' : 'cursor-pointer'} focus-within:underline`} data-pick-file={key}>
      {label}
      <input type="file" className="sr-only" accept={accept} disabled={disabled} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) take(f); }} />
    </label>
  );
  const fieldLabel = (text: string, required: boolean) => <span className="text-xs font-medium text-muted-foreground">{text}<span aria-hidden className={`ml-0.5 text-destructive ${required ? '' : 'invisible'}`}>*</span></span>;

  return (
    <div className="space-y-4" data-submission-workspace>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,19rem)_minmax(0,1fr)]">
        <Card className="flex min-w-0 flex-col gap-2 p-3" data-employee-panel>
          <input type="search" className={inputCls} value={term} maxLength={100} placeholder={t('employeeSearch')} aria-label={t('employeeSearch')} disabled={!scope.configId} onChange={(e) => search(e.target.value)} />
          <ul className="h-56 divide-y divide-border overflow-y-auto rounded-md border border-border lg:h-auto lg:min-h-0 lg:flex-1 lg:basis-0" data-employee-list>
            {shownEmployees.map((e) => {
              const active = e.employmentId === chosen?.employmentId, why = e.self ? t('employeeSelf') : e.employedInPeriod ? null : t('employeeNotEmployed');
              return (
                <li key={e.employmentId}>
                  <button type="button" className={`block w-full px-3 py-2 text-left text-sm disabled:opacity-60 ${active ? 'bg-primary/10' : 'hover:bg-accent'}`} aria-current={active ? 'true' : undefined} disabled={!!why}
                    data-employee={e.employmentId} onClick={() => choose(e)}>
                    <span className="block truncate font-medium" title={e.name}>{e.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">{[e.employeeCode ?? '—', e.rows ? t('rowsTitle', { count: e.rows }) : null, why].filter(Boolean).join(' · ')}</span>
                  </button>
                </li>
              );
            })}
            {!shownEmployees.length && <li className="px-3 py-2 text-sm text-muted-foreground">{t(!scope.configId ? 'chooseFirst' : 'noEmployeeFound')}</li>}
          </ul>
          <div className="flex h-8 items-center justify-between gap-2 text-xs text-muted-foreground" data-employee-count>
            <span className="truncate">{!shownEmployees.length ? '' : !onePage ? t('employeesPage', { from: offset + 1, to: offset + shownEmployees.length })
              : t(wanted(term) ? 'employeesFound' : 'employeesEligible', { count: shownEmployees.length })}</span>
            <span className="flex shrink-0 gap-2">
              <Button type="button" variant="outline" size="sm" className={onePage ? 'invisible' : undefined} disabled={!passed.length} onClick={() => void readEmployees(wanted(term), passed.slice(0, -1))}>{t('previousPage')}</Button>
              <Button type="button" variant="outline" size="sm" className={onePage ? 'invisible' : undefined} disabled={!hasNext} onClick={() => void readEmployees(wanted(term), [...passed, shownEmployees[shownEmployees.length - 1].employmentId])}>{t('nextPage')}</Button>
            </span>
          </div>
        </Card>

        <Card className="min-w-0 space-y-3 p-3" data-row-panel>
          <div className="grid grid-cols-1 items-center gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
            <div className="h-11 min-w-0" data-chosen-employee={chosen?.employmentId ?? ''}>
              <p className={`truncate ${chosen ? 'font-semibold' : 'text-muted-foreground'}`} title={chosen?.name}>{chosen ? chosen.name : t('chooseEmployee')}</p>
              <p className="truncate text-xs text-muted-foreground">{chosen ? `${chosen.employeeCode ?? '—'} · ${scope.company}` : ' '}</p>
            </div>
            <Button ref={addButton} type="button" variant="outline" disabled={!chosen || !canAdd || pending} data-add-row onClick={() => { if (!mayLeave()) return; open(newRow()); setNote(null); setFocusNext(scope.payItems.length === 1 ? 'value' : 'item'); }}>{t('addNew')}</Button>
          </div>
          <div className={`${tableWrapCls} h-52 overflow-y-auto`} data-entry-rows aria-busy={reading}>
            {/* Close columns of a fixed width: beside the employees all of them are in sight, and no row that is added widens one. */}
            <table className="w-full min-w-[42rem] table-fixed text-[0.8125rem] [&_th]:px-2! [&_td]:px-2!" data-wrap-headings>
              <colgroup><col /><col className="w-[6.25rem]" /><col className="w-[4.75rem]" /><col className="w-[4.25rem]" /><col className="w-[5.75rem]" /><col className="w-[6rem]" /><col className="w-[7.25rem]" /></colgroup>
              <thead className={`${theadCls} sticky top-0 z-[1] bg-muted`}>
                <tr>
                  <th className="px-2 py-2">{t('payItem')}</th><th className="px-2 py-2">{t('effectiveDate')}</th><th className="px-2 py-2">{t('inputType')}</th><th className="px-2 py-2 text-right">{t('quantity')}</th>
                  <th className="px-2 py-2 text-right">{t('amountIn', { currency: mark })}</th><th className="px-2 py-2">{t('remarks')}</th><th className="px-2 py-2">{t('actionColumn')}</th>
                </tr>
              </thead>
              <tbody className={tbodyCls}>
                {lines.map((l) => (
                  <tr key={l.id} data-entry-line={l.id} aria-current={form?.lineId === l.id ? 'true' : undefined} className={form?.lineId === l.id ? 'bg-accent/50' : undefined}>
                    <td className="break-words px-2 py-1.5">{l.payItemName}<span className="block text-xs text-muted-foreground">{l.payItemCode}</span></td>
                    <td className="whitespace-nowrap px-2 py-1.5 tabular-nums">{formatDmy(l.txnDate)}</td>
                    <td className="px-2 py-1.5">{l.unit ? t(`unit.${l.unit}` as never) : l.amount != null ? t('unit.amount') : '—'}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{l.quantity ?? '—'}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{l.amount == null ? t('pricedByPayItemShort') : money(l.amount)}</td>
                    <td className="break-words px-2 py-1.5">{l.remarks ?? '—'}</td>
                    <td className="px-2 py-1.5">
                      <button type="button" className={link} disabled={pending} aria-label={t('editRowTitle', { row: l.lineNo })} data-entry-edit onClick={() => { if (!mayLeave()) return; open(opened(l)); setNote(null); setFocusNext('value'); }}>{t('editRow')}</button>{' · '}
                      <button type="button" className={link} disabled={pending} aria-label={t('removeRowLabel', { row: l.lineNo })} data-entry-remove onClick={() => void remove(l)}>{t('removeRow')}</button>
                    </td>
                  </tr>
                ))}
                {(!lines.length || lineCount > lines.length) && (
                  <tr><td colSpan={7} className="px-2 py-3 text-muted-foreground">{lines.length ? reading ? t('loadingRows') : t('rowsShown', { shown: lines.length, total: lineCount }) : reading ? t('loadingRows') : chosen ? t('noRowsYet') : ''}</td></tr>
                )}
              </tbody>
            </table>
          </div>

          <fieldset id="row-editor" className={`min-w-0 scroll-mt-24 space-y-3 rounded-md border border-border p-3 ${form ? '' : 'opacity-60'}`} disabled={!form} data-row-editor={!form ? 'closed' : form.lineId ? 'edit' : 'add'} aria-busy={pending}>
            <p className="text-sm font-medium">{form?.lineId ? t('editRowTitle', { row: form.lineNo ?? 0 }) : t('newRowTitle')}</p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              <div className="flex min-w-0 flex-col gap-1.5">
                <label htmlFor={`${ids}-item`} className="flex">{fieldLabel(t('payItem'), true)}</label>
                <Combobox controlled id={`${ids}-item`} data-entry-item="" value={form?.componentId ?? ''} onValueChange={changeItem} disabled={!form} clearable={false} placeholder={t('choose')} searchPlaceholder={t('settings.payItemsSearch')}
                  noResultsLabel={t('settings.noPayItemFound')} legacySuffix="" options={scope.payItems.map((p) => ({ value: p.id, label: `${p.code} · ${p.name}` }))} />
              </div>
              <label className="flex min-w-0 flex-col gap-1.5">{fieldLabel(t('effectiveDate'), true)}
                <input type="date" className={inputCls} value={form?.txnDate ?? ''} readOnly={pending} onChange={(e) => setForm((f) => f && { ...f, txnDate: e.target.value })} data-entry-date /></label>
              <label className="flex min-w-0 flex-col gap-1.5">{fieldLabel(t('inputType'), false)}
                <select className={inputCls} value={!form ? 'amount' : mode === 'none' ? '' : form.unit} disabled={mode !== 'amount'} onChange={(e) => changeUnit(e.target.value)} data-entry-unit>
                  {mode === 'none' && <option value="">—</option>}
                  {TXN_UNITS.map((u) => <option key={u} value={u}>{t(`unit.${u}` as never)}</option>)}
                </select></label>
              <label className="flex min-w-0 flex-col gap-1.5">{fieldLabel(t('quantity'), mode === 'quantity' || (mode === 'amount' && form?.unit !== 'amount'))}
                <input ref={quantityField} inputMode="decimal" className={inputCls} value={form?.quantity ?? ''} readOnly={pending} disabled={!item || mode === 'none' || (mode === 'amount' && form?.unit === 'amount')}
                  onChange={(e) => setForm((f) => f && { ...f, quantity: e.target.value })} data-entry-quantity /></label>
              <label className="flex min-w-0 flex-col gap-1.5">{fieldLabel(t('amountIn', { currency: mark }), !item || mode === 'amount')}
                <input ref={valueField} inputMode="decimal" className={inputCls} value={form?.amount ?? ''} readOnly={pending} disabled={!!item && mode !== 'amount'} onChange={(e) => setForm((f) => f && { ...f, amount: e.target.value })} data-entry-amount /></label>
              <label className="flex min-w-0 flex-col gap-1.5">{fieldLabel(t('remarks'), false)}
                <input className={inputCls} value={form?.remarks ?? ''} maxLength={SUBMISSION_REMARKS_MAX} readOnly={pending} onChange={(e) => setForm((f) => f && { ...f, remarks: e.target.value })} data-entry-remarks /></label>
            </div>
            <p role={note?.bad ? 'alert' : 'status'} className={`h-14 overflow-y-auto text-sm sm:h-10 ${note?.bad ? 'text-destructive' : 'text-muted-foreground'}`} data-row-message>{note?.text ?? hint}</p>
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="outline" disabled={pending} onClick={() => { if (!mayLeave()) return; open(null); setNote(null); setFocusNext('add'); if (editId) redraw(); }} data-row-cancel>{t('cancel')}</Button>
              <Button type="button" variant="outline" onClick={() => void save(true)} data-row-save-another>{t('saveAnother')}</Button>
              <Button type="button" onClick={() => void save(false)} data-row-save>{t('save')}</Button>
            </div>
          </fieldset>
        </Card>
      </div>

      <div className="space-y-3 border-t border-border pt-4" data-submission-foot>
        <div className="grid grid-cols-1 items-center gap-x-5 gap-y-3 lg:grid-cols-[minmax(0,1fr)_auto_auto]">
          <p className="h-10 overflow-y-auto text-sm" data-submission-total={state?.rows ?? 0}><strong className="font-semibold">{t('thisSubmission')}</strong>{' '}
            {t('submissionTotal', { employees: state?.employees ?? 0, rows: state?.rows ?? 0, total: `${mark} ${money(state?.total ?? '0')}` })}{state && state.pricedRows > 0 ? ` ${t('pricedRows', { count: state.pricedRows })}` : ''}</p>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            {pick(ATTACHMENT_ACCEPT, t('attachFile'), !state || pending, (f) => void attach(f), 'attachment')}
            {pick('.xlsx,.xls,.csv', t('importTitle'), !target || !canAdd || importing || pending, (f) => void importFile(f), 'import')}
            {scope.configId ? <a className={link} href={`/payroll/transaction-submission/template?config=${scope.configId}&company=${scope.companyId}`}>{t('downloadTemplate')}</a>
              : <span className={`${link} pointer-events-none opacity-60`}>{t('downloadTemplate')}</span>}
          </div>
          <Button type="button" className="justify-self-start lg:justify-self-end" disabled={!state?.rows || !canSubmit || importing || pending} onClick={() => void submit()} data-submit-to-hr>{t('submit')}</Button>
        </div>
        {/* What was answered has its place here, so that saying it moves nothing; only a list of refused rows is longer. */}
        <div className="min-h-[6.25rem] sm:min-h-[3.75rem] lg:min-h-10" data-submission-answer>
          {below && <p role={below.bad ? 'alert' : 'status'} className={`whitespace-pre-line rounded-md border px-3 py-2 text-sm ${below.bad ? 'border-destructive/50 text-destructive' : 'border-border bg-muted/40'}`} data-submission-message>{below.text}
            {below.link && <>{' '}<Link className="text-primary hover:underline" href={below.link.href}>{below.link.text}</Link></>}</p>}
        </div>
        <dl className="space-y-1 text-xs text-muted-foreground">
          {(['import', 'attach'] as const).map((what) => <div key={what}><dt className="inline font-medium">{t(what === 'import' ? 'importTitle' : 'attachFile')}:</dt>{' '}<dd className="inline">{t(what === 'import' ? 'importHelp' : 'attachmentHelp')}</dd></div>)}
        </dl>
        {importErrors.length > 0 && (
          <div className="space-y-2 text-sm" data-import-errors>
            <p>{t('importErrors', { count: importErrors.length })}</p>
            <Button type="button" variant="outline" onClick={downloadErrors}>{t('downloadErrors')}</Button>
            <ul className="max-h-48 overflow-auto text-xs">
              {importErrors.slice(0, 50).map((e) => <li key={e.rowNumber}>{t('importErrorRow', { row: e.rowNumber, employee: e.employeeCode || '—', payItem: e.payItem || '—' })}{' '}{e.problems.map((p) => t(`problem.${p}` as never)).join(' ')}</li>)}
            </ul>
          </div>
        )}
        {files.length > 0 && (
          <ul className="space-y-1 text-sm" data-entry-files>
            {files.map((f) => <li key={f.id} className="flex min-w-0 flex-wrap items-center gap-x-3"><a className="min-w-0 break-all text-primary hover:underline" href={`/payroll/transaction-submission/attachments/${f.id}`}>{f.fileName}</a>
              {canRemoveFiles && <button type="button" className={link} disabled={pending} aria-label={t('removeFile', { name: f.fileName })} onClick={() => void removeFile(f)}>{t('removeRow')}</button>}</li>)}
          </ul>
        )}
      </div>
    </div>
  );
}

type Choice = { configId: string; companyId: string; payPeriod: string; cycle: string };
/** Everything read for one choice, kept with it: while another one is being read, this stays on the screen, greyed out. */
type Shown = { choice: Choice; entry: SubmissionEntry; turn: number };

/**
 * Enter Transactions: the four choices at the top and the workspace for them. A choice is not saved: it says which draft the next
 * row goes into. The open draft for the same choices is continued; after it was sent, the next saved row starts a new one.
 */
export function EnterTransactions({ configs, companies, today, choice: firstChoice, entry: firstEntry }: {
  configs: (ConfigChoice & { companyIds: string[] })[]; companies: { id: string; name: string; currency: string }[]; today: string; choice: Choice; entry: SubmissionEntry | null;
}) {
  const t = useTranslations('payroll.transactionSubmission');
  const [choice, setChoice] = useState<Choice>({ ...firstChoice, cycle: firstEntry?.cycle ?? '' });
  const [shown, setShown] = useState<Shown | null>(firstEntry && { choice, entry: firstEntry, turn: 0 });
  const [draft, setDraft] = useState<{ id: string; reference: string } | null>(firstEntry?.draft ?? null);
  /** Another choice is being read. */
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const asked = useRef(0), dirty = useRef(false);

  const config = configs.find((c) => c.id === choice.configId), offered = companies.filter((c) => config?.companyIds.includes(c.id));
  const whole = (c: Choice) => !!c.configId && !!c.companyId && PAY_PERIOD_RE.test(c.payPeriod);
  const choose = async (change: Partial<Choice>) => {
    if (dirty.current && !window.confirm(t('leaveRow'))) return;
    const next = { ...choice, ...change };
    // The company stays when the other configuration has it too; the only one there is is chosen.
    const has = configs.find((c) => c.id === next.configId)?.companyIds ?? [];
    if (!has.includes(next.companyId)) next.companyId = has.length === 1 ? has[0] : '';
    setChoice(next);
    setError(null);
    const turn = ++asked.current;
    if (!whole(next)) { setReading(false); return; }
    setReading(true);
    const r = await submissionLookupAction({ kind: 'entry', configId: next.configId, companyId: next.companyId, payPeriod: next.payPeriod, cycle: next.cycle }).catch(() => ({ ok: false as const, code: 'unexpected' }));
    if (turn !== asked.current) return;
    setReading(false);
    if (!r.ok || !r.entry) { setError(t(`error.${r.ok ? 'unexpected' : r.code}` as never)); return; }
    const settled = { ...next, cycle: r.entry.cycle ?? '' };
    dirty.current = false;
    setChoice(settled);
    setShown({ choice: settled, entry: r.entry, turn });
    setDraft(r.entry.draft);
    // The address follows, so that the page opens on the same choices again.
    window.history.replaceState(null, '', `${BASE}?${new URLSearchParams({ config: settled.configId, company: settled.companyId, month: settled.payPeriod, ...(settled.cycle ? { cycle: settled.cycle } : {}) })}`);
  };

  const entry = shown?.entry ?? null, at = shown?.choice ?? null;
  const current = !!at && !reading && !error && at.configId === choice.configId && at.companyId === choice.companyId && at.payPeriod === choice.payPeriod && at.cycle === choice.cycle;
  const choices = entry?.choices ?? null, cycles = cycleOptions(choices, t('regularPayroll')), cycle = cycleShown(choices, choice.cycle);
  const state = current ? cycleState(choices, cycle) : undefined, closed = state !== undefined && !periodAcceptsTransactions(state);
  const late = takesNoMore(config, choice.payPeriod, today);
  const company = companies.find((c) => c.id === at?.companyId);
  // A draft that is there can still be changed; a new one is not started for a payroll or a month that takes no more.
  const canAdd = current && !!at.cycle && (!!draft || (!closed && !late));
  const place = 'space-y-1 text-sm';
  return (
    <div className="space-y-4" data-enter-transactions>
      <Card className="space-y-2 p-4" data-entry-header>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className={place}><span>{t('configuration')}</span>
            <select className={inputCls} value={choice.configId} disabled={configs.length === 1} onChange={(e) => void choose({ configId: e.target.value })} data-entry-config>
              {!choice.configId && <option value="">{t('choose')}</option>}
              {configs.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select></label>
          <label className={place}><span>{t('company')}</span>
            <select className={inputCls} value={choice.companyId} disabled={!config || (offered.length === 1 && !!choice.companyId)} onChange={(e) => void choose({ companyId: e.target.value })} data-entry-company>
              {!choice.companyId && <option value="">{t('choose')}</option>}
              {offered.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select></label>
          <label className={place}><span>{t('payMonthYear')}</span>
            <input type="month" className={inputCls} required value={choice.payPeriod} onChange={(e) => void choose({ payPeriod: e.target.value })} data-entry-month /></label>
          <label className={place}><span>{t('payCycle')}</span>
            <select className={inputCls} value={cycles.length ? cycle : REGULAR_PAYROLL} disabled={cycles.length < 2} onChange={(e) => void choose({ cycle: e.target.value })} data-entry-cycle>
              {!cycles.length && <option value={REGULAR_PAYROLL}>{choices ? t('regularPayroll') : t('choose')}</option>}
              {cycles.length > 0 && !cycle && <option value="">{t('choose')}</option>}
              {cycles.map((c) => <option key={c.id} value={c.id}>{periodAcceptsTransactions(c.state) ? c.name : `${c.name} (${t(`period.${c.state}` as never)})`}</option>)}
            </select></label>
        </div>
        {/* Until when, and which draft: a place that is kept, whatever stands in it. */}
        <div className="flex h-[4.5rem] flex-wrap content-start gap-x-2 overflow-y-auto text-xs sm:h-12 lg:h-9" data-entry-status>
          {error ? <p role="alert" className="text-destructive">{error}</p>
            : closed ? <p role="alert" className="text-destructive" data-period-state={state}>{t('error.periodClosed')}</p>
              : <SubmitBy config={config} payPeriod={choice.payPeriod} today={today} className="" />}
          {!current ? <p className="text-muted-foreground">{whole(choice) ? reading ? t('loadingRows') : '' : t('chooseFirst')}</p>
            : draft ? <p className="text-muted-foreground" data-open-draft={draft.id}>{t.rich('draftOpen', { reference: draft.reference, link: (text) => <Link className="text-primary hover:underline" href={`${BASE}/${draft.id}`}>{text}</Link> })}
              {entry?.draft?.importing && entry.draft.id === draft.id ? ` ${t('error.importRunning')}` : ''}</p>
              : !at.cycle ? <p className="text-muted-foreground">{t('error.cycleRequired')}</p>
                : entry?.returned ? <p className="text-muted-foreground" data-returned={entry.returned.id}>{t.rich('returnedOpen', { reference: entry.returned.reference, link: (text) => <Link className="text-primary hover:underline" href={`${BASE}/${entry.returned?.id}`}>{text}</Link> })}</p>
                  : <p className="text-muted-foreground">{t('draftNone')}</p>}
        </div>
      </Card>
      <div className={current ? undefined : 'pointer-events-none opacity-60'} aria-busy={reading} inert={!current && !!shown}>
        <SubmissionWorkspace key={shown?.turn ?? 'none'}
          scope={at && entry ? { configId: at.configId, companyId: at.companyId, company: company?.name ?? '', currency: company?.currency ?? 'MYR', payPeriod: at.payPeriod, payItems: entry.payItems }
            : { configId: '', companyId: '', company: '', currency: companies[0]?.currency ?? 'MYR', payPeriod: choice.payPeriod, payItems: [] }}
          target={current && at.cycle ? { header: { configId: at.configId, companyId: at.companyId, payPeriod: at.payPeriod, payrollCycleId: at.cycle } } : null}
          employees={entry?.employees ?? []} state={entry?.draft ?? null} attachments={entry?.draft?.attachments ?? []} canAdd={canAdd} canSubmit={!closed && !late} canRemoveFiles
          importing={!!entry?.draft?.importing && entry.draft.id === draft?.id}
          onState={setDraft} dirtyRef={dirty} />
      </div>
    </div>
  );
}
