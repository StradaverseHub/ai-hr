'use client';

/**
 * Board 34beedcd — Payroll Exclusion's "+ Add Employee" window: add many employees at once.
 *
 * Pick: Companies (only those this session may add exclusions for), optional "+ Add filter" over the Employee Profile's
 * own choice fields (choices limited to the chosen companies), and a name / Employee ID search. Results come 25 a page
 * with tick boxes; "Select all results" ticks every match (at most PAYROLL_EXCLUSION_BULK_MAX). The selection is kept
 * across searches and pages, listed under Selected, and marked "No longer matches the filters" when a filter change
 * leaves someone out (they stay selected until removed). Taking a company away drops its employees, with a notice.
 * One Effective From / To / Reason applies to everyone.
 *
 * Review: the server checks each selected employee with today's rules and returns who is ready, who cannot be excluded
 * and why, and how many ready employees have something that would wait. Exclude saves the ready ones together; if
 * anything changed since the Review, nothing is saved and the fresh Review is shown.
 *
 * Every read is a server action that re-derives the allowed companies (core/payroll-exclusion-bulk.ts); the browser's
 * choices only narrow them.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Button, Field, inputCls } from '@/components/ui';
import { DateField } from '@/components/ui/date-field';
import { MultiSelectPopover } from '@/components/ui/multi-select-popover';
import {
  PAYROLL_EXCLUSION_BULK_FILTER_KEYS,
  PAYROLL_EXCLUSION_BULK_MAX,
  type PayrollExclusionBulkFilterKey,
} from '@/lib/payroll-exclusion-bulk';
import type { PayrollExclusionCandidatePage, PayrollExclusionCandidateRow, PayrollExclusionFilterOptions } from '@/packs/payroll/service';
import {
  confirmPayrollExclusionBulkAction,
  payrollExclusionCandidateIdsAction,
  payrollExclusionCandidatesAction,
  payrollExclusionFilterOptionsAction,
  payrollExclusionMatchingAction,
  reviewPayrollExclusionBulkAction,
  type PayrollExclusionBulkReviewView,
} from './actions';
import { Shell, exclusionIsPartial, type ExclusionDialogLabels } from './exclusion-dialog';

type Criteria = Partial<Record<PayrollExclusionBulkFilterKey, string[]>>;
type Cursor = { after?: string; before?: string };

/** The Employee Profile field name each filter is shown under (people.*: the profile's own wording). */
const FILTER_LABEL_KEY: Record<PayrollExclusionBulkFilterKey, string> = {
  businessUnitIds: 'detail.employmentInfo.businessUnit',
  departmentIds: 'detail.employmentInfo.department',
  positionIds: 'detail.employmentInfo.position',
  gradeIds: 'detail.employmentInfo.jobGrade',
  employmentTypes: 'detail.employmentInfo.employmentType',
  orgDivision: 'detail.employmentInfo.division',
  orgBranch: 'detail.employmentInfo.branch',
  orgRegion: 'detail.employmentInfo.region',
  orgLine: 'detail.employmentInfo.line',
  orgSection: 'detail.employmentInfo.section',
  orgTeam: 'detail.employmentInfo.team',
  orgBase: 'detail.employmentInfo.base',
  employmentCategory: 'detail.employmentInfo.category',
  nationalities: 'detail.nationality',
};

export function ExclusionBulkAddButton({ companies, defaultCompanyIds, defaultFrom, returnTo, labels }: {
  /** The companies this session may add exclusions for (payroll administration and payroll.exclusion.add). */
  companies: readonly { id: string; name: string }[];
  defaultCompanyIds: readonly string[];
  defaultFrom: string;
  returnTo: string;
  labels: ExclusionDialogLabels;
}) {
  const t = useTranslations('payroll.exclusion');
  const [open, setOpen] = useState(false);
  const dirty = useRef<() => boolean>(() => false);
  return (
    <Shell
      open={open}
      onOpenChange={setOpen}
      title={t('bulk.title')}
      closeLabel={labels.close}
      dirty={dirty}
      discard={labels.discard}
      wide
      trigger={<Button data-exclusion-add="">{t('add')}</Button>}
    >
      {(requestClose) => (
        <BulkAdd
          companies={companies}
          defaultCompanyIds={defaultCompanyIds}
          defaultFrom={defaultFrom}
          returnTo={returnTo}
          labels={labels}
          dirty={dirty}
          onCancel={requestClose}
          onDone={() => setOpen(false)}
        />
      )}
    </Shell>
  );
}

export function BulkAdd({ companies, defaultCompanyIds, defaultFrom, returnTo, labels, dirty, onCancel, onDone }: {
  companies: readonly { id: string; name: string }[];
  defaultCompanyIds: readonly string[];
  defaultFrom: string;
  returnTo: string;
  labels: ExclusionDialogLabels;
  dirty: { current: () => boolean };
  onCancel: () => void;
  onDone: () => void;
}) {
  const t = useTranslations('payroll.exclusion');
  const tp = useTranslations('people');
  const router = useRouter();

  // ── Who to look at ──
  const [companyIds, setCompanyIds] = useState<Set<string>>(() => new Set(defaultCompanyIds.filter((id) => companies.some((c) => c.id === id))));
  const [filterKeys, setFilterKeys] = useState<PayrollExclusionBulkFilterKey[]>([]);
  const [criteria, setCriteria] = useState<Criteria>({});
  const [options, setOptions] = useState<PayrollExclusionFilterOptions | null>(null);
  const [qInput, setQInput] = useState('');
  const [q, setQ] = useState('');
  // Results, a page cursor and the "still matches" set are each kept with the signature they were read for, so a
  // change of companies, filters or search shows nothing stale and restarts at the first page without an extra read.
  const [cursorFor, setCursorFor] = useState<{ sig: string; cursor: Cursor }>({ sig: '', cursor: {} });
  const [pageFor, setPageFor] = useState<{ sig: string; page: PayrollExclusionCandidatePage | null } | null>(null);

  // ── Who is selected ──
  const [selected, setSelected] = useState<Map<string, PayrollExclusionCandidateRow>>(() => new Map());
  const [matchingFor, setMatchingFor] = useState<{ sig: string; ids: Set<string> } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // ── One window for all, then Review / Exclude ──
  const [from, setFrom] = useState(defaultFrom);
  const [to, setTo] = useState('');
  const [reason, setReason] = useState('');
  const [reviewFor, setReviewFor] = useState<{ sig: string; view: PayrollExclusionBulkReviewView } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState<'review' | 'save' | 'all' | null>(null);

  useEffect(() => {
    dirty.current = () => selected.size > 0 || reason.trim().length > 0;
    return () => {
      dirty.current = () => false;
    };
  }, [dirty, selected, reason]);

  const companyList = useMemo(() => [...companyIds].sort(), [companyIds]);
  const activeCriteria = useMemo(() => {
    const out: Criteria = {};
    for (const key of filterKeys) if (criteria[key]?.length) out[key] = criteria[key];
    return out;
  }, [filterKeys, criteria]);
  const filterKey = JSON.stringify([companyList, activeCriteria]);
  const searchKey = JSON.stringify([filterKey, q]);
  const cursor = cursorFor.sig === searchKey ? cursorFor.cursor : {};
  const pageKey = JSON.stringify([searchKey, cursor]);
  const page = companyList.length > 0 && pageFor?.sig === pageKey ? pageFor.page : null;
  const loading = companyList.length > 0 && pageFor?.sig !== pageKey;
  const selectedKey = [...selected.keys()].sort().join(',');
  const matching = matchingFor?.sig === JSON.stringify([filterKey, selectedKey]) ? matchingFor.ids : null;
  // Any change to who or what is being excluded makes an earlier Review stale.
  const reviewKey = JSON.stringify([selectedKey, from, to, reason]);
  const review = reviewFor?.sig === reviewKey ? reviewFor.view : null;
  const setReview = (view: PayrollExclusionBulkReviewView | null) => setReviewFor(view ? { sig: reviewKey, view } : null);
  const setCursor = (c: Cursor) => setCursorFor({ sig: searchKey, cursor: c });

  // The search applies a moment after typing stops.
  useEffect(() => {
    const id = setTimeout(() => setQ(qInput.trim()), 300);
    return () => clearTimeout(id);
  }, [qInput]);

  // Filter choices for the chosen companies; a chosen value no longer offered is dropped.
  useEffect(() => {
    if (companyList.length === 0) return;
    let active = true;
    void payrollExclusionFilterOptionsAction({ companyIds: companyList }).then((r) => {
      if (!active) return;
      if (!r.ok) {
        setMessage(r.message);
        return;
      }
      setOptions(r.value);
      setCriteria((prev) => {
        const next: Criteria = {};
        for (const [k, vals] of Object.entries(prev) as [PayrollExclusionBulkFilterKey, string[]][]) {
          const offered = new Set(r.value[k].map((o) => o.value));
          next[k] = vals.filter((v) => offered.has(v));
        }
        return next;
      });
    });
    return () => {
      active = false;
    };
  }, [companyList]);

  // The page of results.
  useEffect(() => {
    if (companyList.length === 0) return;
    let active = true;
    const sig = pageKey;
    void payrollExclusionCandidatesAction({ companyIds: companyList, criteria: activeCriteria, q, ...cursor })
      .then((r) => {
        if (!active) return;
        setPageFor({ sig, page: r.ok ? r.value : null });
        if (!r.ok) setMessage(r.message);
      })
      .catch(() => {
        if (!active) return;
        setPageFor({ sig, page: null });
        setMessage(t('employeeLoadFailed'));
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageKey]);

  // Which selected employees the companies and filters still match (the search is not a rule about them).
  useEffect(() => {
    if (selected.size === 0 || companyList.length === 0) return;
    let active = true;
    const sig = JSON.stringify([filterKey, selectedKey]);
    void payrollExclusionMatchingAction({ companyIds: companyList, criteria: activeCriteria, employmentIds: [...selected.keys()] }).then((r) => {
      if (active && r.ok) setMatchingFor({ sig, ids: new Set(r.value) });
    });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterKey, selectedKey]);

  const chooseCompanies = (next: Set<string>) => {
    const dropped = [...selected.values()].filter((r) => !next.has(r.companyId));
    if (dropped.length) {
      setSelected((prev) => {
        const m = new Map(prev);
        for (const r of dropped) m.delete(r.employmentId);
        return m;
      });
      setNotice(t('bulk.companyDropped', { count: dropped.length }));
    } else setNotice(null);
    setCompanyIds(next);
  };
  const addRows = (rows: readonly PayrollExclusionCandidateRow[]) => {
    const fresh = rows.filter((r) => !selected.has(r.employmentId));
    if (selected.size + fresh.length > PAYROLL_EXCLUSION_BULK_MAX) {
      setMessage(t('bulk.tooMany', { max: PAYROLL_EXCLUSION_BULK_MAX }));
      return;
    }
    setMessage(null);
    setSelected((prev) => {
      const m = new Map(prev);
      for (const r of fresh) m.set(r.employmentId, r);
      return m;
    });
  };
  const removeIds = (ids: readonly string[]) =>
    setSelected((prev) => {
      const m = new Map(prev);
      for (const id of ids) m.delete(id);
      return m;
    });
  const selectAllResults = async () => {
    setBusy('all');
    try {
      const r = await payrollExclusionCandidateIdsAction({ companyIds: companyList, criteria: activeCriteria, q });
      if (r.ok) addRows(r.value);
      else setMessage(r.message);
    } finally {
      setBusy(null);
    }
  };
  const runReview = async () => {
    setBusy('review');
    setMessage(null);
    try {
      const r = await reviewPayrollExclusionBulkAction({ employmentIds: [...selected.keys()], from, to, reason });
      if (r.ok) setReview(r.value);
      else setMessage(r.message);
    } finally {
      setBusy(null);
    }
  };
  const runExclude = async () => {
    if (!review) return;
    setBusy('save');
    setMessage(null);
    try {
      const r = await confirmPayrollExclusionBulkAction({ employmentIds: [...selected.keys()], readyIds: review.readyIds, from, to, reason, returnTo });
      if (r.ok) {
        dirty.current = () => false;
        onDone();
        router.push(r.navigate);
        return;
      }
      setMessage(r.message);
      if (r.review) setReview(r.review);
    } finally {
      setBusy(null);
    }
  };

  const rows = page?.rows ?? [];
  const pageAllTicked = rows.length > 0 && rows.every((r) => selected.has(r.employmentId));
  const multiLabels = {
    searchPlaceholder: t('bulk.optionSearch'),
    selectAllLabel: t('bulk.optionSelectAll'),
    clearAllLabel: t('bulk.optionClearAll'),
    selectedCount: (n: number) => t('bulk.optionSelected', { count: n }),
  };
  const filterName = (k: PayrollExclusionBulkFilterKey) => tp(FILTER_LABEL_KEY[k]);
  const optionName = (k: PayrollExclusionBulkFilterKey, value: string, label: string) =>
    k === 'employmentTypes' ? tp(`wizard.employmentType.${value}`) : label;
  const unusedFilters = PAYROLL_EXCLUSION_BULK_FILTER_KEYS.filter((k) => !filterKeys.includes(k));
  const canReview = selected.size > 0 && from !== '' && reason.trim() !== '' && busy === null;

  return (
    <div className="space-y-4" data-exclusion-bulk="">
      {message && (
        <p role="alert" className="rounded-md bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:bg-rose-500/10 dark:text-rose-300">
          {message}
        </p>
      )}
      {notice && (
        <p role="status" className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-200" data-exclusion-bulk-notice="">
          {notice}
        </p>
      )}

      {review ? (
        <ReviewPanel review={review} t={t} />
      ) : (
        <>
          {/* ── Find employees ── */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <MultiSelectPopover
              label={labels.company}
              allLabel={t('bulk.companiesChoose')}
              options={companies.map((c) => ({ id: c.id, name: c.name }))}
              selected={companyIds}
              onChange={chooseCompanies}
              {...multiLabels}
            />
            <Field label={t('bulk.searchLabel')} className="md:col-span-2">
              <input
                type="search"
                value={qInput}
                onChange={(e) => setQInput(e.target.value)}
                placeholder={t('searchPlaceholder')}
                className={inputCls}
                disabled={companyList.length === 0}
                data-exclusion-bulk-search=""
              />
            </Field>
          </div>
          {companyList.length > 0 && (
            <div className="flex flex-wrap items-end gap-3" data-exclusion-bulk-filters="">
              {filterKeys.map((k) => (
                <div key={k} className="flex items-end gap-1" data-exclusion-bulk-filter={k}>
                  <MultiSelectPopover
                    label={filterName(k)}
                    allLabel={t('bulk.optionAny')}
                    options={(options?.[k] ?? []).map((o) => ({ id: o.value, name: optionName(k, o.value, o.label) }))}
                    selected={new Set(criteria[k] ?? [])}
                    onChange={(next) => setCriteria((prev) => ({ ...prev, [k]: [...next] }))}
                    {...multiLabels}
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-label={t('bulk.removeFilter', { name: filterName(k) })}
                    onClick={() => {
                      setFilterKeys((prev) => prev.filter((x) => x !== k));
                      setCriteria((prev) => ({ ...prev, [k]: [] }));
                    }}
                  >
                    ×
                  </Button>
                </div>
              ))}
              {unusedFilters.length > 0 && (
                <select
                  aria-label={t('bulk.addFilter')}
                  value=""
                  onChange={(e) => {
                    const k = e.target.value as PayrollExclusionBulkFilterKey;
                    if (k) setFilterKeys((prev) => [...prev, k]);
                  }}
                  className={`${inputCls} w-auto`}
                  data-exclusion-bulk-add-filter=""
                >
                  <option value="">{t('bulk.addFilter')}</option>
                  {unusedFilters.map((k) => (
                    <option key={k} value={k}>
                      {filterName(k)}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

          {/* ── Results ── */}
          {companyList.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('bulk.chooseCompanyFirst')}</p>
          ) : (
            <div className="rounded-md border border-border" data-exclusion-bulk-results="">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2 text-xs">
                <span aria-live="polite" data-exclusion-bulk-total="">
                  {loading ? t('employeeLoading') : page ? (page.total.capped ? t('bulk.totalCapped', { count: page.total.count }) : t('bulk.total', { count: page.total.count })) : ''}
                </span>
                <span className="flex gap-2">
                  <Button type="button" size="sm" variant="outline" onClick={selectAllResults} disabled={busy !== null || !page || page.total.count === 0} data-exclusion-bulk-select-all="">
                    {t('bulk.selectAllResults')}
                  </Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => setSelected(new Map())} disabled={selected.size === 0} data-exclusion-bulk-clear="">
                    {t('bulk.clearSelection')}
                  </Button>
                </span>
              </div>
              <table className="w-full text-sm">
                <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="w-8 px-3 py-2">
                      <input
                        type="checkbox"
                        aria-label={t('bulk.selectPage')}
                        checked={pageAllTicked}
                        disabled={rows.length === 0}
                        onChange={() => (pageAllTicked ? removeIds(rows.map((r) => r.employmentId)) : addRows(rows))}
                      />
                    </th>
                    <th className="px-3 py-2">{t('colName')}</th>
                    <th className="px-3 py-2">{t('colEmployeeId')}</th>
                    <th className="px-3 py-2">{labels.company}</th>
                    <th className="px-3 py-2">{t('colDepartment')}</th>
                    <th className="px-3 py-2">{t('colPosition')}</th>
                  </tr>
                </thead>
                <tbody>
                  {!loading && rows.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-3 py-4 text-center text-muted-foreground">
                        {t('bulk.none')}
                      </td>
                    </tr>
                  )}
                  {rows.map((r) => (
                    <tr key={r.employmentId} className="border-t border-border" data-exclusion-bulk-row={r.employmentId}>
                      <td className="px-3 py-2">
                        <input
                          type="checkbox"
                          aria-label={t('bulk.selectRow', { name: r.name })}
                          checked={selected.has(r.employmentId)}
                          onChange={() => (selected.has(r.employmentId) ? removeIds([r.employmentId]) : addRows([r]))}
                        />
                      </td>
                      <td className="px-3 py-2">{r.name}</td>
                      <td className="px-3 py-2 font-mono text-xs">{r.employeeCode ?? '—'}</td>
                      <td className="px-3 py-2">{r.company}</td>
                      <td className="px-3 py-2">{r.department ?? '—'}</td>
                      <td className="px-3 py-2">{r.position ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="flex justify-end gap-2 border-t border-border px-3 py-2">
                <Button type="button" size="sm" variant="outline" disabled={loading || !page?.hasPrev || rows.length === 0} onClick={() => setCursor({ before: rows[0].employmentId })}>
                  {t('bulk.previous')}
                </Button>
                <Button type="button" size="sm" variant="outline" disabled={loading || !page?.hasNext || rows.length === 0} onClick={() => setCursor({ after: rows[rows.length - 1].employmentId })}>
                  {t('bulk.next')}
                </Button>
              </div>
            </div>
          )}

          {/* ── Selected ── */}
          <details className="rounded-md border border-border" open={selected.size > 0 && selected.size <= 50} data-exclusion-bulk-selected="">
            <summary className="cursor-pointer px-3 py-2 text-sm font-medium" aria-live="polite">
              {t('bulk.selectedCount', { count: selected.size })}
            </summary>
            <ul className="max-h-56 divide-y divide-border overflow-y-auto">
              {[...selected.values()].map((r) => (
                <li key={r.employmentId} className="flex items-center justify-between gap-2 px-3 py-1.5 text-sm" data-exclusion-bulk-selected-row={r.employmentId}>
                  <span>
                    <span className="font-mono text-xs text-muted-foreground">{r.employeeCode ?? '—'}</span> {r.name}
                    <span className="text-xs text-muted-foreground"> · {r.company}</span>
                    {matching && !matching.has(r.employmentId) && (
                      <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-900 dark:bg-amber-500/15 dark:text-amber-200" data-exclusion-bulk-stale="">
                        {t('bulk.noLongerMatches')}
                      </span>
                    )}
                  </span>
                  <Button type="button" size="sm" variant="ghost" aria-label={t('bulk.removeSelected', { name: r.name })} onClick={() => removeIds([r.employmentId])}>
                    ×
                  </Button>
                </li>
              ))}
            </ul>
          </details>
        </>
      )}

      {/* ── The one window for everyone ── */}
      <fieldset className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2" disabled={review !== null || busy !== null}>
        <legend className="mb-1 text-xs text-muted-foreground sm:col-span-2">{t('bulk.sameForAll')}</legend>
        <Field label={labels.from} required>
          <DateField name="from" required value={from} onChange={(e) => setFrom(e.target.value)} className={inputCls} label={labels.from} />
        </Field>
        <Field label={labels.to}>
          <DateField name="to" value={to} onChange={(e) => setTo(e.target.value)} className={inputCls} label={labels.to} />
          <span className="text-xs text-muted-foreground">{labels.toHint}</span>
        </Field>
        {exclusionIsPartial(from, to || null) && (
          <p className="rounded-md bg-sky-50 px-3 py-2 text-xs text-sky-900 dark:bg-sky-500/10 dark:text-sky-200 sm:col-span-2">{labels.partialHint}</p>
        )}
        <Field label={labels.reason} required className="sm:col-span-2">
          <textarea name="reason" required maxLength={500} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={labels.reasonPlaceholder} className={inputCls} />
        </Field>
      </fieldset>

      <div className="flex justify-end gap-2">
        {review ? (
          <>
            <Button type="button" variant="outline" onClick={() => setReview(null)} disabled={busy !== null} data-exclusion-bulk-back="">
              {t('bulk.back')}
            </Button>
            <Button type="button" onClick={runExclude} disabled={busy !== null || review.readyIds.length === 0} data-exclusion-bulk-exclude="">
              {busy === 'save' ? labels.saving : t('bulk.exclude', { count: review.readyIds.length })}
            </Button>
          </>
        ) : (
          <>
            <Button type="button" variant="outline" onClick={onCancel} disabled={busy !== null} data-exclusion-cancel="">
              {labels.cancel}
            </Button>
            <Button type="button" onClick={runReview} disabled={!canReview} data-exclusion-bulk-review="">
              {busy === 'review' ? t('bulk.reviewing') : t('bulk.review')}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

function ReviewPanel({ review, t }: { review: PayrollExclusionBulkReviewView; t: ReturnType<typeof useTranslations> }) {
  const warnings = (['loan', 'claim', 'cp38', 'zakat', 'fixedItem'] as const).filter((k) => review.warnings[k] > 0);
  return (
    <div className="space-y-3" data-exclusion-bulk-review-panel="">
      <p className="text-sm font-medium" data-exclusion-bulk-ready={review.readyIds.length}>
        {t('bulk.readyCount', { count: review.readyIds.length })}
      </p>
      {review.refused.length > 0 && (
        <div className="rounded-md border border-rose-200 dark:border-rose-500/30" data-exclusion-bulk-refused={review.refused.length}>
          <p className="border-b border-rose-200 px-3 py-2 text-sm font-medium text-rose-800 dark:border-rose-500/30 dark:text-rose-200">
            {t('bulk.refusedTitle', { count: review.refused.length })}
          </p>
          <ul className="max-h-56 divide-y divide-border overflow-y-auto">
            {review.refused.map((r) => (
              <li key={r.employmentId} className="px-3 py-1.5 text-sm">
                <span className="font-mono text-xs text-muted-foreground">{r.employeeCode ?? '—'}</span> {r.name || '—'}
                <span className="block text-xs text-muted-foreground">{r.message}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {warnings.length > 0 && (
        <div className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-200" data-exclusion-bulk-warnings="">
          <p className="font-medium">{t('bulk.warningsTitle')}</p>
          <ul className="mt-1 list-disc pl-4">
            {warnings.map((k) => (
              <li key={k}>{t(`bulk.warn.${k}`, { count: review.warnings[k] })}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
