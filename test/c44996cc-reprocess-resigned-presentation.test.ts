/**
 * c44996cc — "No payroll – Resigned": an employee who resigned before the payroll month is a valid outcome with its own
 * counter, its month and effective Resignation Date, never a failure and never the batch "Processing stopped" banner.
 * Rendered through the real catalogues in all six locales (same server-component harness as
 * test/c3258a72-reprocess-outcome-summary.test.ts). Pure: recorded outcome shapes only, nothing recalculated.
 */
import fs from 'node:fs';
import path from 'node:path';
import { cloneElement, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTranslator } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ locale: 'en' }));
vi.mock('next-intl/server', () => ({
  getLocale: async () => state.locale,
  getTranslations: async (namespace: string) => createTranslator({ locale: state.locale, namespace,
    messages: JSON.parse(fs.readFileSync(path.resolve(__dirname, `../messages/${state.locale}.json`), 'utf8')) }),
}));
import {
  PostEmploymentTransactionError, RemovePayslipTaxHistorySourceError, decodeReprocessEmployeeOutcomes, isTaxCorrectionPayslipReference, reprocessRunErrorCode,
  type ReprocessEmployeeOutcome,
} from '../core/payroll';
import { ReprocessOutcomePanel, ReprocessOutcomeRemarks, ReprocessOutcomeStatus } from '../app/payroll/[batchId]/reprocess/outcomes';
import { isNoPayrollResigned, isNoPayrollResignedPending, reprocessOutcomeStatusKey } from '../lib/payroll-reprocess-outcome-label';
import { formatCalendarDayLong, formatPayPeriodMonth } from '../lib/hr-date';

const LOCALES = ['en', 'ms', 'ta', 'th', 'vi', 'zh'];
const msgs = (locale: string) =>
  JSON.parse(fs.readFileSync(path.resolve(__dirname, `../messages/${locale}.json`), 'utf8')).payroll.batch;
const run = { companyId: '22222222-2222-4222-8222-222222222222', payPeriod: '2026-11', runType: 'regular' };
const at = '2026-11-30T10:00:00.000Z';
const slipId = '44444444-4444-4444-8444-444444444444';
const historyId = '77777777-7777-4777-8777-777777777777';
const resigned = (employmentId: string, over: Partial<ReprocessEmployeeOutcome> = {}): ReprocessEmployeeOutcome => ({
  employmentId, name: `Fictional ${employmentId.slice(0, 4)}`, employeeCode: 'IDB011', status: 'excluded', reasonCode: 'RESIGNED_BEFORE_PERIOD',
  validationCode: 'employment_not_in_period', validationDetails: [{ gap: 'RESIGNED_BEFORE_PERIOD', date: '2026-10-31' }],
  resultRetained: false, payslipId: null, versionBefore: 1, versionAfter: null, historyId, at, ...over,
});
const pending = (employmentId: string, validationCode = 'employment_not_in_period') => resigned(employmentId, {
  status: 'not_eligible', validationCode, resultRetained: true, payslipId: slipId, versionBefore: 1, versionAfter: 1, historyId: null,
});
const done: ReprocessEmployeeOutcome = { ...resigned('33333333-3333-4333-8333-333333333333'), status: 'reprocessed', reasonCode: null,
  validationCode: undefined, validationDetails: undefined, payslipId: '88888888-8888-4888-8888-888888888888', versionAfter: 2,
  classification: 'recalculated' };
const left1 = resigned('11111111-1111-4111-8111-111111111111');
const left2 = resigned('55555555-5555-4555-8555-555555555555');
const kept = pending('66666666-6666-4666-8666-666666666666');

async function resolve(node: ReactNode): Promise<ReactNode> {
  if (Array.isArray(node)) return Promise.all(node.map(resolve));
  if (!isValidElement<{ children?: ReactNode }>(node)) return node;
  if (node.type === ReprocessOutcomeStatus || node.type === ReprocessOutcomeRemarks)
    return resolve(await (node.type as (props: unknown) => Promise<ReactNode>)(node.props));
  return cloneElement(node, {}, await resolve(node.props.children));
}
function tile(html: string, label: string): string | null {
  const escaped = label.replaceAll('&', '&amp;').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return html.match(new RegExp(`<dt[^>]*>${escaped}</dt><dd[^>]*>([^<]*)</dd>`))?.[1] ?? null;
}
const render = async (outcomes: ReprocessEmployeeOutcome[], stopped = false) => renderToStaticMarkup((await resolve(await ReprocessOutcomePanel({
  outcomes, history: [], slips: [], run, currency: 'MYR', batchId: run.companyId,
  jobId: '99999999-9999-4999-8999-999999999999', selected: outcomes.length, stopped,
}))) as Parameters<typeof renderToStaticMarkup>[0]);
const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll("'", '&#x27;');

describe('c44996cc No payroll – Resigned', () => {
  it('the label owner maps only a resignation before the month; every other outcome keeps its label', () => {
    expect(reprocessOutcomeStatusKey(left1)).toBe('reprocessOutcomeNoPayrollResigned');
    expect(reprocessOutcomeStatusKey(kept)).toBe('reprocessOutcomeNoPayrollResignedPending');
    expect(reprocessOutcomeStatusKey({ status: 'excluded', reasonCode: 'JOINED_AFTER_PERIOD' })).toBe('reprocessOutcomeStatus.excluded');
    expect(reprocessOutcomeStatusKey({ status: 'not_eligible', reasonCode: 'NOT_WITH_COMPANY_IN_PERIOD' })).toBe('reprocessOutcomeStatus.not_eligible');
    expect(reprocessOutcomeStatusKey({ status: 'validation_failed', reasonCode: 'PAYROLL_CONFIGURATION_INCOMPLETE' })).toBe('reprocessOutcomeStatus.validation_failed');
    expect([isNoPayrollResigned(left1), isNoPayrollResignedPending(left1), isNoPayrollResigned(kept), isNoPayrollResignedPending(kept)])
      .toEqual([true, false, false, true]);
  });

  it('the new per-employee refusals decode as outcomes and are never a run-level stop code', () => {
    const shapes = [kept, pending(kept.employmentId, 'tax_history_source'), pending(kept.employmentId, 'removal_scope')];
    for (const shape of shapes) expect(decodeReprocessEmployeeOutcomes({ outcomes: [shape] }, [shape.employmentId])).toHaveLength(1);
    const post: ReprocessEmployeeOutcome = { ...kept, status: 'validation_failed', reasonCode: 'PAYROLL_CONFIGURATION_INCOMPLETE',
      validationCode: 'post_employment_transaction', validationDetails: [{ gap: 'A post-employment transaction belongs to another Pay Cycle.' }] };
    expect(decodeReprocessEmployeeOutcomes({ outcomes: [post] }, [post.employmentId])).toHaveLength(1);
    // Were either refusal ever to escape a step, it would not read as a recognised run-level code (it is an outcome).
    expect(reprocessRunErrorCode(new RemovePayslipTaxHistorySourceError())).toBe('REPROCESS_STOPPED');
    expect(new PostEmploymentTransactionError('x').name).toBe('PostEmploymentTransactionError');
  });

  it('only a foreign-key refusal from an income-tax correction becomes the named history-source refusal', () => {
    // The shape drizzle throws: its own envelope with the postgres.js error (server field names) on `.cause`.
    const refused = (fields: Record<string, string>) => Object.assign(new Error('Failed query: delete …'), { cause: Object.assign(new Error('refused'), fields) });
    expect(isTaxCorrectionPayslipReference(refused({ code: '23503', table_name: 'payroll_tax_basis_revision', constraint_name: 'payroll_tax_basis_revision_payslip_id_fkey' }))).toBe(true);
    expect(isTaxCorrectionPayslipReference(refused({ code: '23503', constraint_name: 'payroll_tax_basis_replacement_payslip_id_fkey' }))).toBe(true);
    expect(isTaxCorrectionPayslipReference(refused({ code: '23503', table_name: 'payroll_employee_result_history' }))).toBe(false);
    expect(isTaxCorrectionPayslipReference(refused({ code: '23514', table_name: 'payroll_tax_basis_revision' }))).toBe(false);
    expect(isTaxCorrectionPayslipReference(new Error('connection reset'))).toBe(false);
    expect(new RemovePayslipTaxHistorySourceError().name).toBe('RemovePayslipTaxHistorySourceError');
  });

  it('the reporter sentence in English, exactly', async () => {
    state.locale = 'en';
    const html = await render([left1]);
    expect(html).toContain('No payroll transaction for November 2026. Employee resigned effective 31 October 2026.');
    expect(html).toContain('>No payroll – Resigned<');
  });

  it.each(LOCALES)('a fifth counter, the label, the month and date, and no batch banner in %s', async (locale) => {
    state.locale = locale;
    const m = msgs(locale);
    const html = await render([left1, done, left2, kept]);
    expect(html).not.toContain('MISSING_MESSAGE');
    expect([tile(html, m.reprocessTotalSelected), tile(html, m.reprocessTotalReprocessed), tile(html, m.reprocessTotalSkipped),
      tile(html, m.reprocessTotalFailed), tile(html, m.reprocessTotalNoPayrollResigned)]).toEqual(['4', '1', '0', '0', '2']);
    expect(html).toContain(esc(m.reprocessOutcomeNoPayrollResignedPending));
    expect(html).toContain(esc(m.reprocessNoPayrollResignedReason
      .replace('{month}', formatPayPeriodMonth('2026-11', locale)).replace('{date}', formatCalendarDayLong('2026-10-31', locale))));
    // Removed and kept say what happened to the old payslip; the kept one names who can remove it.
    expect(html).toContain(esc(m.reprocessExcludedRemoved));
    expect(html).toContain(esc(m.reprocessNoPayrollResignedApproval));
    expect(html).not.toContain(esc(m.reprocessNotEligibleRemovalOff));
    // Only employee outcomes occurred: no batch stop banner, no failed employee.
    expect(html).not.toContain(esc(m.reprocessStoppedPartial));
    expect(html).not.toContain(esc(m.reprocessFailedEmployee));
  });

  it.each(LOCALES)('a payslip tied to tax evidence or outside the reader\'s payroll says why it is kept in %s', async (locale) => {
    state.locale = locale;
    const m = msgs(locale);
    const tax = pending('11111111-1111-4111-8111-111111111111', 'tax_history_source');
    const scope = pending('55555555-5555-4555-8555-555555555555', 'removal_scope');
    const html = await render([tax, scope]);
    expect(html).toContain(esc(m.reprocessNotEligibleTaxHistorySource));
    expect(html).toContain(esc(m.reprocessNotEligibleRemovalScope));
    expect(tile(html, m.reprocessTotalNoPayrollResigned)).toBe('0');
    expect(tile(html, m.reprocessTotalFailed)).toBe('0');
  });

  it.each(LOCALES)('every new key exists in %s with the same placeholders as English', (locale) => {
    const en = msgs('en'), m = msgs(locale);
    const ph = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((x) => x[1]).sort();
    for (const k of ['reprocessOutcomeNoPayrollResigned', 'reprocessOutcomeNoPayrollResignedPending', 'reprocessTotalNoPayrollResigned',
      'reprocessNoPayrollResignedReason', 'reprocessNoPayrollResignedApproval', 'reprocessNotEligibleTaxHistorySource',
      'reprocessNotEligibleRemovalScope', 'removeTaxHistorySource']) {
      expect(typeof m[k], `${locale}: ${k}`).toBe('string');
      expect(m[k].trim(), `${locale}: ${k}`).not.toBe('');
      expect(ph(m[k]), `${locale}: ${k}`).toEqual(ph(en[k]));
    }
    expect(ph(en.reprocessNoPayrollResignedReason)).toEqual(['date', 'month']);
  });
});
