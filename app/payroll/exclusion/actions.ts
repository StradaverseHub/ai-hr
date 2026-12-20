'use server';

import { getLocale, getTranslations } from 'next-intl/server';
import { scopedAdmin } from '@/lib/scope';
import { isModuleEnabledOrFalse } from '@/core/entitlements';
import {
  addPayrollExclusion,
  confirmPayrollExclusionBulk,
  editPayrollExclusion,
  listPayrollExclusionCandidates,
  payrollExclusionCandidateIds,
  payrollExclusionCandidatesMatching,
  payrollExclusionEmployeeFacts,
  payrollExclusionFilterOptions,
  removePayrollExclusion,
  reviewPayrollExclusionBulk,
  type ClosedRunNotice,
  type PayrollExclusionBulkReview,
  type PayrollExclusionCandidateFilter,
  type PayrollExclusionCandidatePage,
  type PayrollExclusionCandidateRow,
  type PayrollExclusionEmployeeFacts,
  type PayrollExclusionFilterOptions,
} from '@/packs/payroll/service';
import { payrollExclusionErrorKey, payrollExclusionFormValues } from '@/lib/payroll-exclusion-form';
import { PAYROLL_EXCLUSION_BULK_FILTER_KEYS, PAYROLL_EXCLUSION_BULK_MAX, type PayrollExclusionBulkFilterKey } from '@/lib/payroll-exclusion-bulk';
import { inAppHref } from '@/lib/action-navigation';
import { publicErrorMessage } from '@/lib/public-error';
import { formatDmy } from '@/lib/date-display';
import { formatPayPeriodMonth } from '@/lib/hr-date';

/**
 * Board 6c833a14 — the Payroll > Payroll Exclusion pop-ups' save, remove and employee facts (exclusion-dialog.tsx).
 *
 * VALUE-RETURNING (the CP38 Deduction pop-up's shape, app/payroll/transactions/cp38/actions.ts): a refusal answers with
 * its sentence so the pop-up stays open; success answers with the list address to open (ADR 0181 decision 4: no
 * revalidatePath, refresh or redirect). Every write goes through the ONE owner, core/payroll-exclusion.ts, through the
 * payroll pack, with the screen's company-switcher scope: the service refuses a company outside that scope, one the
 * caller does not administer for payroll, and a caller without payroll.exclusion.add / .edit / .remove. The Payroll
 * module must be on. When closed payrolls already paid the employee for a month the change touches, the success
 * toast says so: closed payrolls are never changed.
 */
export type PayrollExclusionDialogResult = { ok: true; navigate: string } | { ok: false; message: string };

const PAGE = '/payroll/exclusion';

function listAddress(formData: FormData, toast: string): string {
  const raw = inAppHref(formData.get('returnTo'));
  const base = raw && (raw === PAGE || raw.startsWith(`${PAGE}?`)) ? raw : PAGE;
  const url = new URL(base, 'http://in-app.invalid');
  url.searchParams.set('toast', toast);
  return `${url.pathname}?${url.searchParams.toString()}`;
}

async function payrollAdmin() {
  const { s, scopeIds } = await scopedAdmin();
  return isModuleEnabledOrFalse(s, 'payroll') ? { s, scopeIds } : null;
}

type Translate = Awaited<ReturnType<typeof getTranslations>>;
function refused(t: Translate, locale: string, e: unknown): PayrollExclusionDialogResult {
  const { key, args } = payrollExclusionErrorKey(e);
  if (!key) return { ok: false, message: publicErrorMessage(e) };
  return {
    ok: false,
    message: t(`error.${key}`, {
      from: args.from ? formatDmy(args.from) : '',
      to: args.to ? formatDmy(args.to) : t('untilRemoved'),
      period: args.period ? formatPayPeriodMonth(args.period, locale) : '',
    }),
  };
}

/** The saved / removed sentence, plus the read-only notice of closed payrolls that already paid the employee. */
function doneToast(t: Translate, locale: string, key: 'saved' | 'removed', closedRuns: readonly ClosedRunNotice[]): string {
  if (closedRuns.length === 0) return t(key);
  const periods = [...new Set(closedRuns.map((r) => r.payPeriod))].map((p) => formatPayPeriodMonth(p, locale)).join(', ');
  return `${t(key)} ${t('closedNotice', { count: closedRuns.length, periods })}`;
}

/** Add (no `id`) or Edit (with `id`) one exclusion. */
export async function savePayrollExclusionAction(formData: FormData): Promise<PayrollExclusionDialogResult> {
  const [t, locale] = await Promise.all([getTranslations('payroll.exclusion'), getLocale()]);
  const scoped = await payrollAdmin();
  if (!scoped) return { ok: false, message: t('error.outOfScope') };
  const v = payrollExclusionFormValues(formData);
  try {
    if (v.id) {
      const done = await editPayrollExclusion(scoped.s, { id: v.id, from: v.from, to: v.to, reason: v.reason, companyIds: scoped.scopeIds });
      return { ok: true, navigate: listAddress(formData, doneToast(t, locale, 'saved', done.closedRuns)) };
    }
    if (!v.companyId) return { ok: false, message: t('error.companyRequired') };
    if (!v.employmentId) return { ok: false, message: t('error.employeeRequired') };
    const done = await addPayrollExclusion(scoped.s, {
      companyId: v.companyId, employmentId: v.employmentId, from: v.from, to: v.to, reason: v.reason, companyIds: scoped.scopeIds,
    });
    return { ok: true, navigate: listAddress(formData, doneToast(t, locale, 'saved', done.closedRuns)) };
  } catch (e) {
    return refused(t, locale, e);
  }
}

/** Remove one exclusion from the list (soft: it stays under Removed with who and why). */
export async function removePayrollExclusionAction(formData: FormData): Promise<PayrollExclusionDialogResult> {
  const [t, locale] = await Promise.all([getTranslations('payroll.exclusion'), getLocale()]);
  const scoped = await payrollAdmin();
  if (!scoped) return { ok: false, message: t('error.outOfScope') };
  const reason = String(formData.get('removeReason') ?? '').trim().slice(0, 500);
  try {
    const done = await removePayrollExclusion(scoped.s, {
      id: String(formData.get('id') ?? '').trim(), reason: reason || null, companyIds: scoped.scopeIds,
    });
    return { ok: true, navigate: listAddress(formData, doneToast(t, locale, 'removed', done.closedRuns)) };
  } catch (e) {
    return refused(t, locale, e);
  }
}

/**
 * The Add dialog's facts for the chosen employee: department, position, basic salary and which payroll items would wait
 * (booleans only). Null when the employee is not readable for the company in the screen's scope.
 */
export async function payrollExclusionFactsAction(input: { employmentId: string; companyId: string; from?: string | null }): Promise<PayrollExclusionEmployeeFacts | null> {
  const scoped = await payrollAdmin();
  if (!scoped || !input || typeof input.employmentId !== 'string' || typeof input.companyId !== 'string') return null;
  return payrollExclusionEmployeeFacts(scoped.s, {
    employmentId: input.employmentId,
    companyId: input.companyId,
    from: typeof input.from === 'string' ? input.from : null,
    companyIds: scoped.scopeIds,
  });
}

// ── Board 34beedcd — the Add Employee window (many at once) ─────────────────────────────────────────────────────
//
// Read actions answer `{ ok: false, message }` rather than throwing, so the window shows the sentence in place. Every
// one re-derives the allowed companies on the server (the switcher scope, payroll administration and
// payroll.exclusion.add), whatever the browser sent.

const isId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const idList = (v: unknown, max: number): string[] => (Array.isArray(v) ? [...new Set(v.filter(isId))].slice(0, max + 1) : []);

/** The browser's filter, narrowed to known keys and bounded sizes. */
function filterOf(input: unknown): PayrollExclusionCandidateFilter {
  const o = (input && typeof input === 'object' ? input : {}) as { companyIds?: unknown; criteria?: unknown; q?: unknown };
  const raw = (o.criteria && typeof o.criteria === 'object' ? o.criteria : {}) as Record<string, unknown>;
  const criteria: Partial<Record<PayrollExclusionBulkFilterKey, string[]>> = {};
  for (const key of PAYROLL_EXCLUSION_BULK_FILTER_KEYS) {
    const vals = raw[key];
    if (Array.isArray(vals)) criteria[key] = vals.filter((v): v is string => typeof v === 'string' && v.length > 0 && v.length <= 200).slice(0, 500);
  }
  return { companyIds: idList(o.companyIds, 500), criteria, q: typeof o.q === 'string' ? o.q.slice(0, 100) : '' };
}

export type PayrollExclusionReadResult<T> = { ok: true; value: T } | { ok: false; message: string };

async function readWith<T>(work: (scoped: { s: Awaited<ReturnType<typeof scopedAdmin>>['s']; scopeIds: string[] }) => Promise<T>): Promise<PayrollExclusionReadResult<T>> {
  const [t, locale] = await Promise.all([getTranslations('payroll.exclusion'), getLocale()]);
  const scoped = await payrollAdmin();
  if (!scoped) return { ok: false, message: t('error.outOfScope') };
  try {
    return { ok: true, value: await work(scoped) };
  } catch (e) {
    if ((e as { name?: unknown })?.name === 'PayrollExclusionBulkTooManyError') {
      return { ok: false, message: t('bulk.tooMany', { max: PAYROLL_EXCLUSION_BULK_MAX }) };
    }
    return refused(t, locale, e) as { ok: false; message: string };
  }
}

/** One page of candidates for the chosen companies, filters and search. */
export async function payrollExclusionCandidatesAction(input: unknown): Promise<PayrollExclusionReadResult<PayrollExclusionCandidatePage>> {
  const o = (input && typeof input === 'object' ? input : {}) as { after?: unknown; before?: unknown };
  return readWith(({ s, scopeIds }) => listPayrollExclusionCandidates(s, {
    ...filterOf(input), scopeIds, after: isId(o.after) ? o.after : undefined, before: isId(o.before) ? o.before : undefined,
  }));
}

/** "Select all results": every match (with the facts the Selected list shows), refused above the maximum. */
export async function payrollExclusionCandidateIdsAction(input: unknown): Promise<PayrollExclusionReadResult<PayrollExclusionCandidateRow[]>> {
  return readWith(({ s, scopeIds }) => payrollExclusionCandidateIds(s, { ...filterOf(input), scopeIds }));
}

/** Of the selected employees, those the companies and filters still match ("No longer matches the filters"). */
export async function payrollExclusionMatchingAction(input: unknown): Promise<PayrollExclusionReadResult<string[]>> {
  const o = (input && typeof input === 'object' ? input : {}) as { employmentIds?: unknown };
  return readWith(({ s, scopeIds }) => payrollExclusionCandidatesMatching(s, { ...filterOf(input), scopeIds, employmentIds: idList(o.employmentIds, PAYROLL_EXCLUSION_BULK_MAX) }));
}

/** Each filter's choices for the chosen companies. */
export async function payrollExclusionFilterOptionsAction(input: unknown): Promise<PayrollExclusionReadResult<PayrollExclusionFilterOptions>> {
  return readWith(({ s, scopeIds }) => payrollExclusionFilterOptions(s, { companyIds: filterOf(input).companyIds, scopeIds }));
}

/** A Review as the window shows it: refusals already worded. */
export type PayrollExclusionBulkReviewView = {
  readyIds: string[];
  refused: { employmentId: string; employeeCode: string | null; name: string; message: string }[];
  warnings: PayrollExclusionBulkReview['warnings'];
};
type BulkInput = { employmentIds: string[]; from: string; to: string | null; reason: string };
function bulkInputOf(input: unknown): BulkInput {
  const o = (input && typeof input === 'object' ? input : {}) as { employmentIds?: unknown; from?: unknown; to?: unknown; reason?: unknown };
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  return { employmentIds: idList(o.employmentIds, PAYROLL_EXCLUSION_BULK_MAX), from: text(o.from), to: text(o.to) || null, reason: text(o.reason) };
}
function reviewView(t: Translate, locale: string, review: PayrollExclusionBulkReview): PayrollExclusionBulkReviewView {
  return {
    readyIds: review.readyIds,
    warnings: review.warnings,
    refused: review.refused.map((r) => ({
      employmentId: r.employmentId,
      employeeCode: r.employeeCode,
      name: r.name,
      message: t(`error.${r.key}`, {
        from: r.args.from ? formatDmy(r.args.from) : '',
        to: r.args.to ? formatDmy(r.args.to) : t('untilRemoved'),
        period: r.args.period ? formatPayPeriodMonth(r.args.period, locale) : '',
      }),
    })),
  };
}

/** Review: check every selected employee with today's rules. Nothing is written. */
export async function reviewPayrollExclusionBulkAction(input: unknown): Promise<PayrollExclusionReadResult<PayrollExclusionBulkReviewView>> {
  const [t, locale] = await Promise.all([getTranslations('payroll.exclusion'), getLocale()]);
  const v = bulkInputOf(input);
  if (v.employmentIds.length === 0) return { ok: false, message: t('bulk.noneSelected') };
  const result = await readWith(({ s, scopeIds }) => reviewPayrollExclusionBulk(s, { ...v, scopeIds }));
  return result.ok ? { ok: true, value: reviewView(t, locale, result.value) } : result;
}

export type PayrollExclusionBulkSaveResult =
  | { ok: true; navigate: string }
  | { ok: false; message: string; review?: PayrollExclusionBulkReviewView };

/**
 * Exclude: save the reviewed ready employees together, or nothing. When anything changed since the Review, nothing is
 * saved and the fresh review comes back with the reason, so the window shows it in place.
 */
export async function confirmPayrollExclusionBulkAction(input: unknown): Promise<PayrollExclusionBulkSaveResult> {
  const [t, locale] = await Promise.all([getTranslations('payroll.exclusion'), getLocale()]);
  const scoped = await payrollAdmin();
  if (!scoped) return { ok: false, message: t('error.outOfScope') };
  const v = bulkInputOf(input);
  const o = (input && typeof input === 'object' ? input : {}) as { readyIds?: unknown; returnTo?: unknown };
  const readyIds = idList(o.readyIds, PAYROLL_EXCLUSION_BULK_MAX);
  if (v.employmentIds.length === 0 || readyIds.length === 0) return { ok: false, message: t('bulk.noneSelected') };
  try {
    const done = await confirmPayrollExclusionBulk(scoped.s, { ...v, readyIds, scopeIds: scoped.scopeIds });
    if (!done.ok) return { ok: false, message: t('bulk.changed'), review: reviewView(t, locale, done.changed) };
    const fd = new FormData();
    if (typeof o.returnTo === 'string') fd.set('returnTo', o.returnTo);
    const saved = t('bulk.saved', { count: done.created });
    const toast = done.closedRunCount === 0
      ? saved
      : `${saved} ${t('bulk.closedNotice', { count: done.closedRunCount, periods: [...new Set(done.closedRuns.map((r) => r.payPeriod))].map((p) => formatPayPeriodMonth(p, locale)).join(', ') })}`;
    return { ok: true, navigate: listAddress(fd, toast) };
  } catch (e) {
    const name = (e as { name?: unknown })?.name;
    if (name === 'PayrollExclusionBulkChangedSaveError') return { ok: false, message: t('bulk.changed') };
    if (name === 'PayrollExclusionBulkTooManyError') return { ok: false, message: t('bulk.tooMany', { max: PAYROLL_EXCLUSION_BULK_MAX }) };
    if (name === 'PayrollExclusionBulkEmptyError') return { ok: false, message: t('bulk.noneSelected') };
    return refused(t, locale, e);
  }
}
