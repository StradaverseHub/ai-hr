'use server';

import { getLocale, getTranslations } from 'next-intl/server';
import { scopedAdmin } from '@/lib/scope';
import { isModuleEnabledOrFalse } from '@/core/entitlements';
import {
  addPayrollExclusion,
  editPayrollExclusion,
  payrollExclusionEmployeeFacts,
  removePayrollExclusion,
  type ClosedRunNotice,
  type PayrollExclusionEmployeeFacts,
} from '@/packs/payroll/service';
import { payrollExclusionErrorKey, payrollExclusionFormValues } from '@/lib/payroll-exclusion-form';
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
